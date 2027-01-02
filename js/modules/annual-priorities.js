// ===== 公司与部门年度三件大事：唯一记录、负责人编辑、员工只读 =====
var _apState={key:'',status:'idle',expanded:false,company:null,department:null,companyOwnerUid:'',departmentOwnerUid:'',dirty:{company:false,department:false},saveStatus:{company:'',department:''},hasUpdate:false,error:''};
var _apLoadGeneration=0,_apRealtimeChannel=null,_apPollTimer=null,_apFocusBound=false,_apSaveTimers={},_apSaveSequence={company:0,department:0},_apOutboxTimer=null,_apResumeRunning=false;
var AP_RETRY_DELAYS=[1500,4000,10000];
function _apTable(){return window.SUPABASE_ANNUAL_PRIORITIES_TABLE||'hwm_annual_priorities';}
function _apEsc(value){return typeof _h==='function'?_h(value==null?'':value):String(value==null?'':value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function _apUid(){return currentUser&&currentUser._uid||'';}
function _apConfig(){return window.APP_CONFIG&&window.APP_CONFIG.priorityOwners||{};}
function _apDeptForPlan(plan){var emp=typeof getViewedUserEmp==='function'?getViewedUserEmp():null;return String((emp&&emp.dept)||plan.dept||(currentUser&&currentUser.dept)||'').trim();}
function _apNow(){return new Date();}
function _apYearForPlan(plan){
  // ★ Tiger 2026-12-31 V0.7.3i【取年修正】：年度目标对齐年=用户定位年（plan.year），默认当前日历年；
  //   用户手动查看历史/未来年份时如实显示所选年。删除原 Dec31「规划年+1」特判——该特判在 12-31 把
  //   定位 2026 的面板错跳为 2027 三件大事（公司卡片出现 2027 草稿串台）。
  var now=_apNow(),calendarYear=now.getFullYear(),planYear=parseInt(plan&&plan.year,10)||calendarYear;
  return planYear;
}
function _apViewKey(plan){var year=_apYearForPlan(plan);return (plan&&plan.name||'')+'|'+year+'|'+_apDeptForPlan(plan||{})+'|'+_apResolveDepartmentHead(plan||{});}
function _apCurrentPlan(){
  if(typeof _ppState!=='undefined' && _ppState.mode==='quarter' && _ppState.plan) return _ppState.plan;
  return typeof _wpCurrent!=='undefined'&&_wpCurrent&&_wpCurrent.plan?_wpCurrent.plan:null;
}
function _apOwnerName(uid){return uid&&typeof USERS!=='undefined'&&USERS[uid]?USERS[uid].name||'':'';}
function _apValidConfiguredUid(uid){return !!(uid&&typeof USERS!=='undefined'&&USERS[uid]);}
function _apResolveGeneralManager(){
  var configured=_apConfig().generalManagerUid;
  if(_apValidConfiguredUid(configured))return configured;
  if(typeof USERS==='undefined')return '';
  var preferred=[],exact=[];
  for(var uid in USERS){
    var u=USERS[uid];if(!u||u.position!=='总经理')continue;
    exact.push(uid);if(u.dept==='总经办')preferred.push(uid);
  }
  if(preferred.length===1)return preferred[0];
  if(preferred.length>1)return '';
  return exact.length===1?exact[0]:'';
}
function _apEmployeeUidForPlan(plan){
  if(typeof _getWPPlanOwnerUid==='function'){var uid=_getWPPlanOwnerUid(plan);if(uid)return uid;}
  if(typeof USERS==='undefined')return '';
  for(var uid in USERS){if(USERS[uid]&&USERS[uid].name===plan.name)return uid;}
  return '';
}
function _apUidByName(name){if(typeof USERS==='undefined')return '';var found='',count=0;for(var uid in USERS){if(USERS[uid]&&USERS[uid].name===name){found=uid;count++;}}return count===1?found:'';}
function _apDirectParentMap(){
  var parents={};
  if(typeof USERS==='undefined')return parents;
  for(var managerUid in USERS){
    var detail=typeof getSubordinatesDetail==='function'?getSubordinatesDetail(managerUid):(USERS[managerUid].subordinates||{});
    if(Array.isArray(detail)){var list={};detail.forEach(function(name){list[name]='direct';});detail=list;}
    for(var childName in detail){
      if(detail[childName]!=='direct')continue;
      var childUid=_apUidByName(childName);if(!childUid)continue;
      if(!parents[childUid])parents[childUid]=[];
      parents[childUid].push(managerUid);
    }
  }
  return parents;
}
function _apIsCenterHead(uid){return !!(uid&&typeof USERS!=='undefined'&&USERS[uid]&&(USERS[uid].org_role==='center_head'||USERS[uid].role==='center_head'));}
function _apCenterHeadForEmployee(uid,dept){
  if(!uid||!dept)return '';
  if(_apIsCenterHead(uid)&&USERS[uid].dept===dept)return uid;
  var parents=_apDirectParentMap(),queue=[uid],visited={},found={};
  while(queue.length){
    var current=queue.shift();if(visited[current])continue;visited[current]=true;
    if(_apIsCenterHead(current)&&USERS[current].dept===dept){found[current]=true;continue;}
    var directParents=(parents[current]||[]).filter(function(parentUid){return USERS[parentUid]&&USERS[parentUid].dept===dept;});
    directParents.forEach(function(parentUid){if(!visited[parentUid])queue.push(parentUid);});
  }
  var centerIds=Object.keys(found);return centerIds.length===1?centerIds[0]:'';
}
function _apResolveDepartmentHead(plan){
  var dept=_apDeptForPlan(plan);if(!dept)return '';
  var configured=_apConfig().departmentHeads&&_apConfig().departmentHeads[dept];
  if(_apValidConfiguredUid(configured))return configured;
  return _apCenterHeadForEmployee(_apEmployeeUidForPlan(plan),dept);
}
function _apDepartmentScopeKey(plan){var owner=_apState.departmentOwnerUid||_apResolveDepartmentHead(plan);return owner||'unassigned:'+_apDeptForPlan(plan);}
function _apEmptyRecord(scope,scopeKey,year,ownerUid){return{scope:scope,scope_key:scopeKey,year:year,items:['','',''],owner_uid:ownerUid||'',owner_name:_apOwnerName(ownerUid),version:0,updated_by:'',updated_at:null};}
function _apNormalizeRecord(row,scope,scopeKey,year,ownerUid){
  var empty=_apEmptyRecord(scope,scopeKey,year,ownerUid);
  if(!row)return empty;
  var items=Array.isArray(row.items)?row.items:[];
  empty.items=[String(items[0]||''),String(items[1]||''),String(items[2]||'')];
  empty.owner_uid=row.owner_uid||ownerUid||'';
  empty.owner_name=_apOwnerName(empty.owner_uid)||row.owner_name||'';
  empty.version=parseInt(row.version,10)||0;
  empty.updated_by=row.updated_by||'';
  empty.updated_at=row.updated_at||null;
  return empty;
}
function _apExpandedKey(year){return 'hwm_annual_priorities_open_'+_apUid()+'_'+year;}
function _apReadExpanded(year){try{return localStorage.getItem(_apExpandedKey(year))==='1';}catch(e){return false;}}
function _apWriteExpanded(year,value){try{localStorage.setItem(_apExpandedKey(year),value?'1':'0');}catch(e){}}
function _apIsOwnPlan(plan){return !!(currentUser&&currentUser.name&&plan&&currentUser.name===plan.name);}
function _apCanEdit(scope,plan){
  if(!_apIsOwnPlan(plan))return false;
  var uid=_apUid();if(!uid)return false;
  if(scope==='company')return uid===_apState.companyOwnerUid;
  return uid===_apState.departmentOwnerUid&&_apIsCenterHead(uid);
}
function _apStartSync(){
  if(typeof supabase==='undefined'||!supabase)return;
  if(!_apRealtimeChannel&&supabase.channel){
    try{
      _apRealtimeChannel=supabase.channel('hwm-annual-priorities-live').on('postgres_changes',{event:'*',schema:'public',table:_apTable()},function(){var plan=_apCurrentPlan();if(plan)_loadAnnualPriorities(plan,{silent:true});}).subscribe();
    }catch(e){console.warn('[AnnualPriorities] Realtime 启动失败:',e.message);}
  }
  if(!_apPollTimer)_apPollTimer=setInterval(function(){var plan=_apCurrentPlan();if(plan)_loadAnnualPriorities(plan,{silent:true});},60000);
  if(!_apFocusBound&&typeof document!=='undefined'){
    _apFocusBound=true;
    document.addEventListener('visibilitychange',function(){if(!document.hidden){var plan=_apCurrentPlan();if(plan)_loadAnnualPriorities(plan,{silent:true});}});
    window.addEventListener('focus',function(){var plan=_apCurrentPlan();if(plan)_loadAnnualPriorities(plan,{silent:true});});
  }
  _apResumeOutbox();
}
async function _apQuery(scope,scopeKey,year){
  var resp=await supabase.from(_apTable()).select('*').eq('scope',scope).eq('scope_key',scopeKey).eq('year',year).limit(1);
  if(resp.error)throw resp.error;
  return resp.data&&resp.data[0]?resp.data[0]:null;
}
async function _loadAnnualPriorities(plan,options){
  if(!plan||!plan.year||typeof supabase==='undefined'||!supabase||!supabase.from)return;
  var key=_apViewKey(plan),silent=!!(options&&options.silent),gen=++_apLoadGeneration,dept=_apDeptForPlan(plan),departmentScopeKey=_apDepartmentScopeKey(plan),year=_apYearForPlan(plan);
  if(!silent||_apState.key!==key){
    _apState.key=key;
    _apState.expanded=_apReadExpanded(year);
    _apState.status='loading';_apState.error='';_apState.hasUpdate=false;
    _apState.companyOwnerUid=_apResolveGeneralManager();
    _apState.departmentOwnerUid=_apResolveDepartmentHead(plan);
    _apState.company=_apEmptyRecord('company','global',year,_apState.companyOwnerUid);
    _apState.department=_apEmptyRecord('department',departmentScopeKey,year,_apState.departmentOwnerUid);
    _apRefreshPanel();
  }
  _apStartSync();
  try{
    var requests=[_apQuery('company','global',year)];
    if(_apState.departmentOwnerUid)requests.push(_apQuery('department',departmentScopeKey,year));
    var rows=await Promise.all(requests);
    if(gen!==_apLoadGeneration)return;
    var previousCompanyVersion=_apState.company&&_apState.company.version||0;
    var previousDepartmentVersion=_apState.department&&_apState.department.version||0;
    _apState.company=_apNormalizeRecord(rows[0],'company','global',year,_apState.companyOwnerUid);
    _apState.department=_apNormalizeRecord(_apState.departmentOwnerUid?rows[1]:null,'department',departmentScopeKey,year,_apState.departmentOwnerUid);
    _apState.status='ready';_apState.error='';
    if(silent&&(_apState.company.version>previousCompanyVersion||_apState.department.version>previousDepartmentVersion))_apState.hasUpdate=true;
    _apRefreshPanel();
  }catch(e){
    if(gen!==_apLoadGeneration)return;
    _apState.status='error';_apState.error=e.message||'网络异常';
    _apRefreshPanel();
    console.warn('[AnnualPriorities] 读取失败:',e.message);
  }
}
function _apFormatTime(value){
  if(!value)return '';
  var d=new Date(value);if(isNaN(d.getTime()))return '';
  var pad=function(n){return n<10?'0'+n:n;};
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes());
}
function _apSourceText(record,ownerUid){
  var owner=_apOwnerName(ownerUid)||record.owner_name||'负责人';
  var time=_apFormatTime(record.updated_at);
  return '来自'+owner+(time?' · '+time+' 更新':'');
}
function _apRenderItems(scope,record,plan){
  var editable=_apCanEdit(scope,plan);
  var published=editable&&_apIsPublished(scope,record),html='';
  if(editable&&!published){
    for(var i=0;i<3;i++)html+='<div class="ap-edit-item"><span>'+(i+1)+'.</span><textarea rows="2" maxlength="300" placeholder="填写第 '+(i+1)+' 件大事" data-scope="'+scope+'" data-index="'+i+'" oninput="_apOnInput(this)">'+_apEsc(record.items[i]||'')+'</textarea></div>';
    html+='<div class="ap-save-line"><span id="apSaveStatus_'+scope+'">'+_apEsc(_apState.saveStatus[scope]||'输入停止后自动同步')+'</span></div>';
    return html;
  }
  var hasItems=record.items.some(function(item){return String(item||'').trim();});
  if(!hasItems){
    var year=_apYearForPlan(plan);
    var emptyText=scope==='company'?'待总经理确定'+year+'年度三件大事':(!_apDeptForPlan(plan)?'当前员工未设置部门':(!_apState.departmentOwnerUid?'暂未设置一级部门负责人（center_head），请在系统维护中配置':'待中心负责人确定'+year+'年度三件大事'));
    html+='<div class="ap-empty">'+_apEsc(emptyText)+'</div>';
  }else{
    // ★ 发布态与阅悉视图同款紧凑只读条目
    html+=_apRenderReadItems(record);
  }
  return html;
}
// ---------- ★ 发布/编制锁定机制（Tiger 2026-12-28） ----------
// 总经理（公司卡）与所有中心级部门负责人（部门卡）同机制：
// 编辑完成后点「发布」→ 卡片转为与总经理侧一致的紧凑只读风格；
// 再点「编制」→ 恢复编辑态。发布状态按 scope+scope_key+year 本地持久化。
function _apPublishKey(scope,record){return 'hwm_ap_publish_'+scope+'_'+record.scope_key+'_'+record.year;}
function _apIsPublished(scope,record){try{return localStorage.getItem(_apPublishKey(scope,record))==='1';}catch(e){return false;}}
function _apSetPublished(scope,record,val){try{if(val)localStorage.setItem(_apPublishKey(scope,record),'1');else localStorage.removeItem(_apPublishKey(scope,record));}catch(e){}}
async function _apPublish(scope){
  var record=_apState[scope];if(!record)return;
  var plan=_apCurrentPlan();
  if(!_apCanEdit(scope,plan)){if(typeof showToast==='function')showToast('仅对应负责人可发布');return;}
  var hasItems=record.items.some(function(item){return String(item||'').trim();});
  if(!hasItems){if(typeof showToast==='function')showToast('请先填写年度三件大事，再发布');return;}
  // ★ 先落盘再发布：清防抖并 await 同步完成，避免随后轮询/可见性重载把未保存内容重置为空
  if(_apSaveTimers[scope]){clearTimeout(_apSaveTimers[scope]);_apSaveTimers[scope]=null;}
  await _apSave(scope);
  _apSetPublished(scope,record,true);
  if(typeof showToast==='function')showToast('✅ 已发布');
  _apRefreshPanel();
}
function _apUnpublish(scope){
  var record=_apState[scope];if(!record)return;
  var plan=_apCurrentPlan();
  if(!_apCanEdit(scope,plan)){if(typeof showToast==='function')showToast('仅对应负责人可编制');return;}
  _apSetPublished(scope,record,false);
  _apRefreshPanel();
}
// 紧凑只读条目（发布态与阅悉视图共用）
function _apRenderReadItems(record){
  var html='';
  for(var j=0;j<3;j++){
    var text=String(record.items[j]||'').trim();if(!text)continue;
    html+='<div class="ap-read-item"><span>'+(j+1)+'.</span><div>'+_apEsc(text)+'</div></div>';
  }
  return html;
}
function _apRenderCard(scope,title,record,plan){
  var editable=_apCanEdit(scope,plan);
  var published=editable&&_apIsPublished(scope,record);
  var badge=editable?(published?'已发布':'可编辑'):'阅悉';
  var actionBtn=editable?(published?'<button type="button" class="ap-head-btn" onclick="_apUnpublish(\''+scope+'\')" title="重新编辑年度重点">编制</button>':'<button type="button" class="ap-head-btn" onclick="_apPublish(\''+scope+'\')" title="发布年度重点，发布后转为只读展示">发布</button>'):'';
  return '<section class="ap-card"><div class="ap-card-head"><h3>'+_apEsc(title)+'</h3><span class="ap-head-actions"><span>'+badge+'</span>'+actionBtn+'</span></div><div class="ap-source">'+_apEsc(_apSourceText(record,scope==='company'?_apState.companyOwnerUid:_apState.departmentOwnerUid))+'</div>'+_apRenderItems(scope,record,plan)+'</section>';
}
function _renderAnnualPriorityPanel(plan){
  if(!plan)return '';
  var key=_apViewKey(plan);
  if(_apState.key!==key){_apState.key=key;_apState.status='loading';setTimeout(function(){_loadAnnualPriorities(plan);},0);}
  var expanded=_apState.expanded,status=_apState.status,year=_apYearForPlan(plan);
  var html='<section class="ap-panel" id="annualPriorityPanel" data-view-key="'+_apEsc(key)+'">';
  html+='<button type="button" class="ap-toggle" onclick="toggleAnnualPriorities()" aria-expanded="'+(expanded?'true':'false')+'"><span class="ap-title"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/></svg>'+ (plan.mode==='quarter'?'年度目标承接':'年度目标对齐') +'</span><span class="ap-subtitle">公司与部门三件大事 · '+year+'</span>';
  if(_apState.hasUpdate)html+='<span class="ap-update-dot" title="年度重点有更新"></span>';
  html+='<span class="ap-toggle-icon">'+(expanded?'收起明细 ▲':'展开明细 ▼')+'</span></button>';
  if(expanded){
    html+='<div class="ap-body">';
    if(status==='loading')html+='<div class="ap-state">正在同步年度重点…</div>';
    else if(status==='error')html+='<div class="ap-state ap-state--error"><span>年度重点暂时无法同步</span><button type="button" onclick="_apRetryLoad()">重新加载</button></div>';
    else html+='<div class="ap-grid">'+_apRenderCard('company','公司本年度三件大事',_apState.company,plan)+_apRenderCard('department','部门本年度三件大事',_apState.department,plan)+'</div>';
    html+='</div>';
  }
  return html+'</section>';
}
function _apRefreshPanel(){
  if(typeof document==='undefined')return;
  var panel=document.getElementById('annualPriorityPanel'),plan=_apCurrentPlan();
  if(!panel||!plan)return;
  var active=document.activeElement;
  if(active&&panel.contains(active)&&active.tagName==='TEXTAREA')return;
  panel.outerHTML=_renderAnnualPriorityPanel(plan);
}
function toggleAnnualPriorities(){
  var plan=_apCurrentPlan();if(!plan)return;
  _apState.expanded=!_apState.expanded;_apState.hasUpdate=false;
  _apWriteExpanded(_apYearForPlan(plan),_apState.expanded);
  _apRefreshPanel();
  if(_apState.expanded&&_apState.status==='idle')_loadAnnualPriorities(plan);
}
function _apRetryLoad(){var plan=_apCurrentPlan();if(plan)_loadAnnualPriorities(plan);}
function _apSetSaveStatus(scope,text){
  _apState.saveStatus[scope]=text;
  if(typeof document!=='undefined'){var el=document.getElementById('apSaveStatus_'+scope);if(el)el.textContent=text;}
}
function _apOnInput(el){
  var scope=el.getAttribute('data-scope'),index=parseInt(el.getAttribute('data-index'),10),record=_apState[scope];
  if(!record||isNaN(index)||index<0||index>2)return;
  record.items[index]=el.value;_apState.dirty[scope]=true;_apSaveSequence[scope]++;
  _apSetSaveStatus(scope,'等待自动同步…');
  if(_apSaveTimers[scope])clearTimeout(_apSaveTimers[scope]);
  _apSaveTimers[scope]=setTimeout(function(){_apSave(scope);},800);
}
function _apOutboxKey(payload){return 'hwm_ap_outbox_'+_apUid()+'_'+payload.scope+'_'+payload.scope_key+'_'+payload.year;}
function _apDelay(ms){return new Promise(function(resolve){setTimeout(resolve,ms);});}
function _apScheduleOutbox(){if(_apOutboxTimer)return;_apOutboxTimer=setTimeout(function(){_apOutboxTimer=null;_apResumeOutbox();},60000);}
async function _apPersistPayload(payload,expectedVersion){
  var resp;
  if(expectedVersion===0){
    resp=await supabase.from(_apTable()).insert(payload).select('version');
  }else{
    resp=await supabase.from(_apTable()).update(payload).eq('scope',payload.scope).eq('scope_key',payload.scope_key).eq('year',payload.year).eq('version',expectedVersion).select('version');
  }
  if(resp.error){var error=resp.error;if(error.code==='23505')error.code='AP_CONFLICT';throw error;}
  if(!resp.data||!resp.data.length){var conflict=new Error('年度重点已被其他修改更新');conflict.code='AP_CONFLICT';throw conflict;}
  return resp.data[0];
}
async function _apSave(scope){
  var record=_apState[scope],plan=_apCurrentPlan();
  if(!record||!plan||!_apCanEdit(scope,plan))return;
  var expectedVersion=record.version||0,sequence=_apSaveSequence[scope],payload={scope:record.scope,scope_key:record.scope_key,year:record.year,items:record.items.slice(0,3),owner_uid:_apUid(),version:expectedVersion+1,updated_by:_apUid(),updated_at:new Date().toISOString()};
  var outboxKey=_apOutboxKey(payload);
  try{localStorage.setItem(outboxKey,JSON.stringify({payload:payload,expectedVersion:expectedVersion}));}catch(e){}
  for(var attempt=0;attempt<=AP_RETRY_DELAYS.length;attempt++){
    try{
      _apSetSaveStatus(scope,attempt?'正在重试同步…':'正在同步…');
      await _apPersistPayload(payload,expectedVersion);
      try{localStorage.removeItem(outboxKey);}catch(e){}
      record.version=payload.version;record.updated_by=_apUid();record.updated_at=payload.updated_at;
      _apState.dirty[scope]=sequence!==_apSaveSequence[scope];
      _apSetSaveStatus(scope,_apState.dirty[scope]?'已同步，仍有新输入待保存':'已同步 · '+_apFormatTime(payload.updated_at));
      if(!_apState.dirty[scope])_apRefreshPanel();
      return;
    }catch(e){
      if(e&&(e.code==='42501'||e.status===401||e.status===403)){
        try{localStorage.removeItem(outboxKey);}catch(err){}
        _apSetSaveStatus(scope,'仅对应负责人可编辑');
        showToast('只有总经理或对应部门负责人可以修改年度重点');
        return;
      }
      if(e&&e.code==='AP_CONFLICT'){
        try{localStorage.removeItem(outboxKey);}catch(err){}
        _apSetSaveStatus(scope,'内容已被更新，请核对');
        showToast('年度重点已被其他修改更新，已为你重新加载');
        await _loadAnnualPriorities(plan,{silent:true});
        return;
      }
      if(attempt<AP_RETRY_DELAYS.length)await _apDelay(AP_RETRY_DELAYS[attempt]);
    }
  }
  _apSetSaveStatus(scope,'暂未同步，将自动重试');
  showToast('年度重点暂未同步，已保存在本机并将自动重试');
  _apScheduleOutbox();
}
async function _apResumeOutbox(){
  if(_apResumeRunning||typeof localStorage==='undefined'||!_apUid())return;
  _apResumeRunning=true;
  try{
    var prefix='hwm_ap_outbox_'+_apUid()+'_',records=[];
    try{
      for(var i=0;i<localStorage.length;i++){
        var key=localStorage.key(i);if(key&&key.indexOf(prefix)===0){var raw=localStorage.getItem(key);if(raw)records.push({key:key,data:JSON.parse(raw)});}
      }
    }catch(e){return;}
    for(var j=0;j<records.length;j++){
      var item=records[j],payload=item.data.payload;
      try{
        await _apPersistPayload(payload,item.data.expectedVersion);
        localStorage.removeItem(item.key);
        var plan=_apCurrentPlan();if(plan)_loadAnnualPriorities(plan,{silent:true});
      }catch(e){
        if(e&&e.code==='AP_CONFLICT'){localStorage.removeItem(item.key);continue;}
        _apScheduleOutbox();
      }
    }
  }finally{_apResumeRunning=false;}
}
