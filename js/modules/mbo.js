// ===== HWM HR - MBO 模块 (Work Plan + 计分 + 协同 + Eisenhower Matrix) =====
// V0.5.75: 从 app.html 独立提取，首次模块拆分
// 
// 依赖（必须在此文件之前加载）：
//   config.js — APP_CONFIG, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_WP_TABLE
//   主程序 — showToast, _showAlert, _showConfirm, supabase, allEmployees, currentUser, USERS
//
// 导出（供后续模块调用）：
//   initWPModule(), renderWPTable(), getISOWeek(), getSubordinates(), _calcWeekScore()
//
// =============================================

// ==============================
// ★ V0.4.91: 中国法定节假日数据 & 工作日计算工具
// ==============================
var CN_HOLIDAYS={
  '2026':{
    holidays:[
      '2026-01-01','2026-01-02','2026-01-03',
      '2026-02-15','2026-02-16','2026-02-17','2026-02-18','2026-02-19','2026-02-20','2026-02-21','2026-02-22','2026-02-23',
      '2026-04-04','2026-04-05','2026-04-06',
      '2026-05-01','2026-05-02','2026-05-03','2026-05-04','2026-05-05',
      '2026-06-19','2026-06-20','2026-06-21',
      '2026-09-25','2026-09-26','2026-09-27',
      '2026-10-01','2026-10-02','2026-10-03','2026-10-04','2026-10-05','2026-10-06','2026-10-07'
    ],
    workdays:['2026-01-04','2026-02-14','2026-02-28','2026-05-09','2026-09-20','2026-10-10']
  }
};
// 为每年建立 Set 加速查找
(function(){for(var y in CN_HOLIDAYS){CN_HOLIDAYS[y]._hSet=new Set(CN_HOLIDAYS[y].holidays);CN_HOLIDAYS[y]._wSet=new Set(CN_HOLIDAYS[y].workdays);}})();

function _isWorkday(dateStr){
  var d=new Date(dateStr+'T00:00:00');
  var day=d.getDay();
  var year=dateStr.slice(0,4);
  var hy=CN_HOLIDAYS[year];
  if(hy&&hy._wSet&&hy._wSet.has(dateStr))return true;
  if(hy&&hy._hSet&&hy._hSet.has(dateStr))return false;
  if(day===0||day===6)return false;
  return true;
}

function _getTodayStr(){
  var d=new Date();
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}

// ★ V0.6.1ct: 计算剩余办结天数
function _calcRemainingDays(plannedDate,actualDate){
  if(actualDate)return'<span style="color:#B0B8C1">0</span>'; // 已填写实际完成日期 → 0（浅灰）
  if(!plannedDate)return'';
  var today=_getTodayStr();
  var pd=new Date(plannedDate+'T00:00:00');
  var td=new Date(today+'T00:00:00');
  var diff=Math.floor((pd-td)/(1000*60*60*24));
  if(diff<0)return'<span style="color:#D64352;font-weight:600">已超'+Math.abs(diff)+'天</span>';
  if(diff===0)return'<span style="color:#FF9500;font-weight:600">今天截止</span>';
  return'<span style="color:#6D9D39">'+diff+'天</span>';
}

// Excel 专用纯文本剩余日：与页面计算口径一致，但不携带任何 HTML 标记。
function _getWPRemainingDaysText(plannedDate,actualDate){
  if(actualDate)return'0';
  if(!plannedDate)return'';
  var today=_getTodayStr();
  var pd=new Date(plannedDate+'T00:00:00');
  var td=new Date(today+'T00:00:00');
  var diff=Math.floor((pd-td)/(1000*60*60*24));
  if(diff<0)return'已超'+Math.abs(diff)+'天';
  if(diff===0)return'今天截止';
  return diff+'天';
}

// ★ V0.4.91e: 计算任务耗时（工作日，排除周末+法定假日）
function _calcTaskDuration(task){
  if(!task||!task.startDate)return null;
  var endDate;
  if(task.status==='暂缓 / 搁置'&&task._pausedAt){
    // 暂缓 / 搁置：锁定为暂停时的工作日数
    endDate=task._pausedAt;
  }else if(task.actualDate){
    // 有实际完成日期：实际耗时
    endDate=task.actualDate;
  }else if(task.plannedDate){
    // 无实际完成日期：按"计划完成日期"显示预计耗时
    endDate=task.plannedDate;
  }else{
    return null;
  }
  // 使用工作日计数（排除周六、周日及法定节假日）
  var wd=_countWorkdays(task.startDate,endDate);
  return wd>=0?wd:0;
}

function _countWorkdays(fromDateExcl,toDateIncl){
  var cnt=0,d=new Date(fromDateExcl+'T00:00:00');
  while(true){
    d.setDate(d.getDate()+1);
    var ds=d.toISOString().slice(0,10);
    if(ds>toDateIncl)break;
    if(_isWorkday(ds))cnt++;
  }
  return cnt;
}

// ★ V0.4.91: 新积分映射表
var _TASK_SCORE_MAP={
  '重要紧急':{onTime:3,overdue:-1.5,notDone:-5},
  '重要不急':{onTime:2,overdue:-1,notDone:-4},
  '日常紧急':{onTime:1.5,overdue:-1,notDone:-3},
  '日常事项':{onTime:1,overdue:-0.5,notDone:-2}
};

// ==============================
// MBO模块 (Work Plan)
// ==============================
var _wpInited=false;
var _wpCurrent={year:null,month:null,week:null,plan:null};
var _wpData={};
var _wpViewingSubordinate=null;
var _wpViewingDeptMember=null;
var _wpViewingShared=null; // ★ V0.5.79b: 被分享查看的人
var _wpViewingMergedUrgent=false; // ★ V0.6.1df: 下属重急事项合并视图
var _wpViewingMergedIndirect=false; // ★ V0.6.1do: 间接下属标记
var _wpEditCell=null;
// 本地编辑保护：在云端确认写入前，后台加载/轮询不得用旧快照覆盖刚输入的内容。
var _wpDirtyPlanVersions={};
// 当前云端加载代次：管理员频繁切换本人/下属/授权视图时，旧请求返回不得覆盖后一次视图的数据。
var _wpLoadGeneration=0;
var _wpLastRenderKey='';
var _wpRevisionMode=false;
// ★ V0.6.1cd: 表头双击排序状态
var _wpSort=null; // {col:'priority'|'startDate'|'plannedDate'|'actualDate'|'status',dir:'asc'|'desc'|null}
// 协同请求不再嵌入周计划 JSON。该缓存仅用于当前视图渲染，云端请求记录始终为权威来源。
var _wpCollabRequests=[];
var _wpCollabLoadGeneration=0;
var _wpCollabCacheKey='';
var _wpCollabViewState={key:'',status:'idle',message:''};
var _wpCollabRealtimeChannel=null;
var _wpCollabRealtimeStatus='idle';
var _wpCollabPollTimer=null;
var _wpCollabFocusBound=false;
var _wpCollabResponsePending={};
var _wpCollabRetryDelays=[1500,4000,10000];
var _wpCollabResumeRunning=false;
var _wpCollabOutboxTimer=null;

// 当前显示的周计划可能属于本人、直属/间接下属或授权同事。协同请求必须按计划归属人取数，不能按当前登录人取数。
function _getWPPlanOwnerUid(plan){
  var name=(plan&&plan.name)||_wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember||(currentUser&&currentUser.name)||'';
  if(currentUser&&currentUser._uid&&currentUser.name===name)return currentUser._uid;
  if(typeof USERS!=='undefined'){
    for(var uid in USERS){
      if(USERS[uid]&&USERS[uid].name===name)return uid;
    }
  }
  return '';
}

// 后台同步可能在用户输入停顿时返回。此时绝不能整表重绘，否则会销毁正在编辑的控件。
var _wpDeferredRenderPlan=null;
var _wpDeferredRenderFlushInstalled=false;
// 动态提示挂载在 document.body，必须脱离表格 DOM 单独回收，避免重绘后残留在屏幕上。
var _wpActiveTooltip=null;

function _clearWPTooltips(){
  if(_wpActiveTooltip&&_wpActiveTooltip.parentNode)_wpActiveTooltip.parentNode.removeChild(_wpActiveTooltip);
  _wpActiveTooltip=null;
  document.querySelectorAll('.wp-tooltip').forEach(function(t){t.remove();});
}

function _showWPTooltip(anchor,text){
  if(!anchor)return;
  _clearWPTooltips();
  var tip=document.createElement('div');
  tip.className='wp-tooltip';
  tip.textContent=text;
  document.body.appendChild(tip);
  _wpActiveTooltip=tip;
  var r=anchor.getBoundingClientRect();
  tip.style.left=Math.max(8,Math.min(window.innerWidth-tip.offsetWidth-8,r.left+r.width/2-tip.offsetWidth/2))+'px';
  tip.style.top=Math.max(8,r.top-tip.offsetHeight-8)+'px';
}

function _wpHasActiveEditor(){
  var root=document.getElementById('wpContent');
  var active=document.activeElement;
  if(!root||!active||!root.contains(active))return false;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)||active.isContentEditable;
}

function _renderWPTableSafely(plan){
  if(!plan)return false;
  if(_ppWeeklyRenderBlocked()){console.log('[PP Guard] _renderWPTableSafely blocked in period mode');return false;}
  if(_wpHasActiveEditor()){
    _wpDeferredRenderPlan=plan;
    return false;
  }
  _wpDeferredRenderPlan=null;
  renderWPTable(plan);
  return true;
}

function _installWPDeferredRenderFlush(){
  if(_wpDeferredRenderFlushInstalled)return;
  _wpDeferredRenderFlushInstalled=true;
  document.addEventListener('focusout',function(e){
    var root=document.getElementById('wpContent');
    if(!root||!root.contains(e.target))return;
    setTimeout(function(){
      if(_wpDeferredRenderPlan&&!_wpHasActiveEditor())_renderWPTableSafely(_wpDeferredRenderPlan);
    },0);
  },true);
}

// 下拉选项
var WP_GOAL_OPTIONS=['重要紧急','重要不急','日常紧急','日常事项'];
var WP_PRIORITY_ORDER={'重要紧急':1,'日常紧急':2,'重要不急':3,'日常事项':4};
var WP_GOAL_COLORS={'重要紧急':'#FF3B30','重要不急':'#4984AC','日常紧急':'#FF9500','日常事项':'#5E7080'};
var WP_STATUS_OPTIONS=['已完成','进行中','延期交付','暂缓 / 搁置','未完成'];
var WP_STATUS_COLORS={'已完成':'#92D050','进行中':'#9FE7E7','延期交付':'#FFCF66','暂缓 / 搁置':'#9ca3af','未完成':'#FF4B4B'};
var WP_PROBLEM_OPTIONS=['无','资源不足','跨部门协调','技术瓶颈','时间紧张','其他原因'];
var WP_NEEDBOSS_OPTIONS=['否','是'];

// ★ V0.6.1cd: 任务排序函数（显示层，不修改存储）
function sortWPTasks(tasks, col, dir){
  if(!dir||!col) return tasks;
  var sorted=tasks.slice();
  var asc=dir==='asc';
  if(col==='priority'){
    sorted.sort(function(a,b){ var va=WP_PRIORITY_ORDER[a.goal]||99, vb=WP_PRIORITY_ORDER[b.goal]||99; return asc?va-vb:vb-va; });
  }else if(col==='startDate'){
    sorted.sort(function(a,b){ var va=a.startDate||'9999-99-99', vb=b.startDate||'9999-99-99'; return asc?va.localeCompare(vb):vb.localeCompare(va); });
  }else if(col==='plannedDate'){
    sorted.sort(function(a,b){ var va=a.plannedDate||'9999-99-99', vb=b.plannedDate||'9999-99-99'; return asc?va.localeCompare(vb):vb.localeCompare(va); });
  }else if(col==='remainingDays'){
    // 剩余办结天数：按计划日期排序（同日期的按数值排）
    sorted.sort(function(a,b){ var va=a.plannedDate||'9999-99-99', vb=b.plannedDate||'9999-99-99'; return asc?va.localeCompare(vb):vb.localeCompare(va); });
  }else if(col==='actualDate'){
    sorted.sort(function(a,b){ var va=a.actualDate||'9999-99-99', vb=b.actualDate||'9999-99-99'; return asc?va.localeCompare(vb):vb.localeCompare(va); });
  }else if(col==='status'){
    sorted.sort(function(a,b){
      var aDone=(a.status==='✓完成'||a.status==='已完成')?1:0;
      var bDone=(b.status==='✓完成'||b.status==='已完成')?1:0;
      if(aDone!==bDone) return asc?aDone-bDone:bDone-aDone;
      var va=WP_PRIORITY_ORDER[a.goal]||99, vb=WP_PRIORITY_ORDER[b.goal]||99;
      return asc?va-vb:vb-va;
    });
  }
  return sorted;
}

// 双击表头切换排序
function toggleWPSort(col){
  if(!_wpSort)_wpSort={};
  if(_wpSort.col===col){
    // 同列：asc→desc→null
    if(_wpSort.dir==='asc') _wpSort.dir='desc';
    else if(_wpSort.dir==='desc') _wpSort.dir=null;
    else _wpSort.dir='asc';
  }else{
    _wpSort.col=col; _wpSort.dir='asc';
  }
  if(_wpCurrent&&_wpCurrent.plan) renderWPTable(_wpCurrent.plan);
  showToast(_wpSort.dir?'排序: '+(_wpSort.dir==='asc'?'↑ 升序':'↓ 降序'):'已恢复原始排序');
}

// 下属映射（动态从 USERS[uid].subordinates 读取，不再硬编码）

// 判断当前用户是否是指定员工（按姓名）的上级
function isBossOf(empName){
  if(!currentUser||!currentUser._uid)return false;
  var uid=currentUser._uid;
  var user=USERS[uid];
  if(!user||!user.subordinates)return false;
  for(var key in user.subordinates){
    var subUser=USERS[key];
    if(subUser&&subUser.name===empName)return true;
  }
  return false;
}

function getWPSubordinates(){
  if(!currentUser||!currentUser._uid)return[];
  return getSubordinates(currentUser._uid);
}

// 判断当前用户是否是指定员工(empName)的上级
function isMySubordinate(empName){
  if(!empName)return false;
  var subs=getWPSubordinates();
  return subs.indexOf(empName)!==-1;
}

// ★ V0.5.79b: 周计划可见性数据
var _wpVisibility={}; // { uid: { sharedTo: [name,...], sharedBy: { name: 'direct'|'peer', ... } } }
var _wpVisibilityKey=function(){return (window.hwmPlans?hwmPlans.sharePrefix('week'):'hwm_wp_visibility_')+(currentUser&&currentUser._uid||'');};

function loadWPVisibility(){
  try{
    var raw=localStorage.getItem(_wpVisibilityKey());
    _wpVisibility=raw?JSON.parse(raw):{};
  }catch(e){_wpVisibility={};}
}
function saveWPVisibility(){
  if(window.hwmPlans)hwmPlans.share('week',_wpVisibility.sharedTo||[]).catch(function(){showToast('周计划共享未同步，请检查人员和网络');});
  localStorage.setItem(_wpVisibilityKey(),JSON.stringify(_wpVisibility));
}
function _syncWPVisibility(){saveWPVisibility();}

// 判断某人授权我看他的周计划
function isSharedToMe(ownerName){
  if(!ownerName||!currentUser||!currentUser.name)return false;
  // 通过 USERS 找到 ownerName 对应的 uid
  var ownerUid=null;
  for(var uid in USERS){
    if(USERS[uid]&&USERS[uid].name===ownerName){ownerUid=uid;break;}
  }
  if(!ownerUid)return false;
  var key=(window.hwmPlans?hwmPlans.sharePrefix('week'):'hwm_wp_visibility_')+ownerUid;
  var raw=localStorage.getItem(key);
  if(!raw)return false;
  try{
    var v=JSON.parse(raw);
    return (v.sharedTo||[]).indexOf(currentUser.name)!==-1;
  }catch(e){return false;}
}

// 获取所有授权我看的人（用于下拉列表）
function getSharedToMeList(){
  if(!currentUser||!currentUser.name)return[];
  var result=[];
  for(var uid in USERS){
    var key=(window.hwmPlans?hwmPlans.sharePrefix('week'):'hwm_wp_visibility_')+uid;
    var raw=localStorage.getItem(key);
    if(!raw)continue;
    try{
      var v=JSON.parse(raw);
      if(v.sharedTo&&v.sharedTo.indexOf(currentUser.name)!==-1){
        result.push({name:USERS[uid].name, uid:uid});
      }
    }catch(e){}
  }
  return result;
}

// ★ 查看共享周计划：反查当前用户的直属上级（遍历用户目录，谁的直接下属含我即为我的直属上级；矩阵管理下可有多个）
function getDirectSuperiors(){
  if(!currentUser||!currentUser.name)return[];
  var myName=currentUser.name;
  var result=[];
  for(var uid in USERS){
    if(!USERS[uid]||USERS[uid].name===myName)continue;
    var detail=getSubordinatesDetail(uid);
    if(detail&&detail[myName]==='direct')result.push(USERS[uid].name);
  }
  return result;
}

// 年度下拉仅保留 2026 年、当前年份和下一年，并按年份去重、升序排列。
function _getWPYearOptions(now){
  var current=(now||new Date()).getFullYear();
  var candidates=[2026,current,current+1];
  var years=[];
  for(var i=0;i<candidates.length;i++){
    if(years.indexOf(candidates[i])===-1)years.push(candidates[i]);
  }
  return years.sort(function(a,b){return a-b;});
}
function initWPYearOptions(){
  var yEl=document.getElementById('wpYear');
  if(!yEl)return;
  var now=new Date();
  var years=_getWPYearOptions(now);
  var selected=parseInt(yEl.value,10);
  if(years.indexOf(selected)===-1)selected=now.getFullYear();
  yEl.innerHTML='';
  for(var i=0;i<years.length;i++){
    var opt=document.createElement('option');
    opt.value=String(years[i]);
    opt.textContent=years[i]+'年';
    yEl.appendChild(opt);
  }
  yEl.value=String(selected);
  syncYearLabel();
}

function initWPModule(){
  try{
    initWPYearOptions();
    _clearWPTooltips();
    _installWPDeferredRenderFlush();
    // ★ j75: 每次进入模块均重置共享查看状态，防止上次浏览残留导致本周任务不持久化
    _wpViewingShared=null;
    _wpViewingDeptMember=null;
    _wpViewingSubordinate=null;
    _wpViewingMergedUrgent=false;
    _wpViewingMergedIndirect=false;
    // 确保 _wpCurrent 始终已初始化（防止跨会话状态丢失）
    if(!_wpCurrent)_wpCurrent={year:null,month:null,week:null,plan:null};
    // ★ 每次进入模块都重新加载当前用户的数据（修复切换用户后数据不刷新的bug）
    loadWPData();
    _startCollabRealtime();
    if(!_wpInited){
      _wpInited=true;
      _wpViewingSubordinate=null;
      _wpRevisionMode=false;
      var now=new Date();
      var yEl=document.getElementById('wpYear');
      var mEl=document.getElementById('wpMonth');
      if(yEl){yEl.value=now.getFullYear();syncYearLabel();}
      if(mEl){mEl.value=now.getMonth()+1;syncMonthLabel();}

      // ★ V0.1.19: 批量修复当前用户所有周计划的脏数据（name/dept/position不匹配）
      try{fixAllPlanDirtyData();}catch(e){console.warn('fixAllPlanDirtyData failed:',e);}
    }
    // 每次进入模块都刷新：信息栏 + 下属选择器 + 计划列表（各自独立容错）
    try{renderWPUserInfo();}catch(e){console.warn('renderWPUserInfo failed:',e);}
    try{renderWPSubSelect();}catch(e){console.warn('renderWPSubSelect failed:',e);}
    // ★ V0.5.79b: 加载可见性 + 分享下拉
    try{loadWPVisibility();renderWPSharedView();}catch(e){console.warn('renderWPSharedView failed:',e);}
    try{onWPMonthChange();}catch(e){console.warn('onWPMonthChange failed:',e);}
    // ★ Tiger 2026-12-29 V0.7.1iq：每次进入周计划默认定位当前日历周（覆盖残留的往年/往月选择）
    // 与 onWPMonthChange「当前月」分支同一口径：getCurrentISOWeek() → isoWeekToMonthWeek，确保映射到当前真实周（此前误用 ceil(date/7)+min(4,…) 截断导致错位）
    if(!_wpViewingSubordinate&&!_wpViewingDeptMember&&!_wpViewingShared){
      var _nowD=new Date();
      var _autoY=_nowD.getFullYear();
      var _autoM=_nowD.getMonth()+1;
      var _currInfo=getCurrentISOWeek();
      var _mapped=isoWeekToMonthWeek(_currInfo.week);
      var _yNow=document.getElementById('wpYear');
      var _mNow=document.getElementById('wpMonth');
      if(_yNow){_yNow.value=_autoY;syncYearLabel();}
      if(_mNow){_mNow.value=_autoM;syncMonthLabel();}
      setTimeout(function(){try{selectWP(_autoY,_mapped.month,_mapped.week);}catch(e){console.warn('auto-selectWP current week failed:',e);}},100);
    }
    // 如果之前已选中周计划，重新渲染表格
    if(_wpCurrent&&_wpCurrent.plan){
      setTimeout(function(){ try{renderWPTable(_wpCurrent.plan);}catch(e){console.warn('renderWPTable failed:',e);} }, 50);
    }
  }catch(e){
    console.error('initWPModule error:',e);
    _showAlert('MBO模块初始化异常：'+e.message+'\n请尝试清除浏览器缓存后刷新页面。');
  }
}

function wpCachePrefix(){return window.hwmPlans?hwmPlans.weekPrefix:'hwm_workplans_';}
function getWPLocalStorageKey(){
  var user=_wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember||(currentUser&&currentUser.name)||getCurrentEmployee().name;
  // console.log('[DEBUG getWPLocalStorageKey] shared='+_wpViewingShared+' sub='+_wpViewingSubordinate+' dept='+_wpViewingDeptMember+' curUser='+(currentUser&&currentUser.name)+' → '+user);
  return wpCachePrefix()+user;
}

// ★ V0.6.1.j52: 周计划删除统一使用同一目标用户，避免“本地删了、云端仍在”
function _wpTargetUser(){
  return _wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember||(currentUser&&currentUser.name)||getCurrentEmployee().name;
}
function _wpIsForcedDeleted(user,weekId){
  var list=window.HWM_FORCED_DELETED_PLANS||[];
  for(var i=0;i<list.length;i++)if(list[i].username===user&&list[i].weekId===weekId)return true;
  return false;
}
function _wpBackupKeys(key){return ['__hwm_backup__'+key,key+'_backup'];}
function _wpRemoveBackups(key){
  var keys=_wpBackupKeys(key);
  for(var i=0;i<keys.length;i++){try{localStorage.removeItem(keys[i]);}catch(e){}}
}
function _wpCanForceDelete(){
  var u=(currentUser&&USERS&&USERS[currentUser.name])||{};
  return u.role==='admin'||u.role==='data_admin'||(currentUser&&(currentUser.role==='admin'||currentUser.role==='data_admin'));
}
async function _wpDeleteCloudPlan(user,weekId){
  if(typeof supabase==='undefined'||!supabase||!supabase.from)return {skipped:true};
  var resp=await supabase.from(SUPABASE_WP_TABLE).delete().eq('username',user).eq('week_id',weekId);
  if(resp.error)throw resp.error;
  return resp;
}

// 清除指定发起方在某周发出的全部协同请求。用于来源周计划删除，避免接收方保留孤儿协同任务。
async function _clearCollabTasksFromSource(fromUid,weekId){
  if(!fromUid||!weekId||typeof supabase==='undefined'||!supabase||!supabase.from)return 0;
  var resp=await supabase.from(SUPABASE_WP_TABLE).select('username,plan_data').eq('week_id',weekId);
  if(resp.error)throw resp.error;
  var cleaned=0;
  for(var i=0;i<(resp.data||[]).length;i++){
    var row=resp.data[i], receiverPlan=row.plan_data;
    if(!receiverPlan||!Array.isArray(receiverPlan.collab_tasks))continue;
    var before=receiverPlan.collab_tasks.length;
    receiverPlan.collab_tasks=receiverPlan.collab_tasks.filter(function(ct){
      return !(ct&&ct.collab_from_uid===fromUid);
    });
    if(receiverPlan.collab_tasks.length===before)continue;
    receiverPlan.updatedAt=new Date().toISOString();
    var saved=await supabase.from(SUPABASE_WP_TABLE).upsert([{username:row.username,week_id:weekId,plan_data:receiverPlan,updated_at:receiverPlan.updatedAt}],{onConflict:'username,week_id'});
    if(saved.error)throw saved.error;
    cleaned+=before-receiverPlan.collab_tasks.length;
  }
  return cleaned;
}

// ★ V0.1.19: 批量修复当前用户所有周计划的脏数据
// 修复场景：跨浏览器登录、UID迁移后 localStorage 中残留其他用户信息
function fixAllPlanDirtyData(){
  var correctName=_wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember||(currentUser&&currentUser.name)||'';
  if(!correctName)return;
  var emp=getViewedUserEmp();
  var correctDept=emp?emp.dept:'';
  var correctPos=emp?emp.position:'';

  var fixed=0;
  var keys=[];
  for(var k in _wpData){if(_wpData.hasOwnProperty(k))keys.push(k);}
  for(var i=0;i<keys.length;i++){
    var plan=_wpData[keys[i]];
    if(!plan||!plan.name)continue;
    var dirty=false;
    if(plan.name!==correctName){plan.name=correctName;dirty=true;}
    if(correctDept&&plan.dept!==correctDept){plan.dept=correctDept;dirty=true;}
    if(correctPos&&plan.position!==correctPos){plan.position=correctPos;dirty=true;}
    if(dirty)fixed++;
  }
  if(fixed>0){
    try{localStorage.setItem(getWPLocalStorageKey(),JSON.stringify(_wpData));}catch(e){}
    console.log('[fixAllPlanDirtyData] 已修复 '+fixed+' 个周计划的脏数据 → '+correctName);
  }
}

// 协同响应状态由接收方回写云端，是独立于任务编辑时间的权威字段。
// 即使发起方本地计划的 updatedAt 更晚，也必须合并该字段，避免“已接受”长期停留在灰色待响应。
function _wpMergeCloudCollabStatuses(localPlan,cloudPlan){
  if(!localPlan||!cloudPlan||!cloudPlan._collab_statuses)return false;
  var cloudStatuses=cloudPlan._collab_statuses;
  var localStatuses=localPlan._collab_statuses||{};
  if(JSON.stringify(localStatuses)===JSON.stringify(cloudStatuses))return false;
  localPlan._collab_statuses=JSON.parse(JSON.stringify(cloudStatuses));
  return true;
}

function loadWPData(){
  // ★ V0.6.1.j74: 每次调用递增代次，异步回调只在代次匹配时生效
  var gen=++_wpLoadGeneration;
  // ① 先读 localStorage（秒出，不卡）
  try{_wpData=JSON.parse(localStorage.getItem(getWPLocalStorageKey())||'{}');}catch(e){_wpData={};}
  // ★ V0.6.1eh/j52: 备份恢复 — 仅恢复未被明确删除的周计划
  var wpKey=getWPLocalStorageKey();
  if(window.hwmPlans){
    const person=_wpTargetUser();
    return hwmPlans.loadWeeks(person).then(function(fresh){
      if(!fresh||gen!==_wpLoadGeneration||getWPLocalStorageKey()!==wpKey||_wpHasActiveEditor())return;
      _wpData=fresh;
      for(const year of new Set(Object.values(fresh).map(p=>p.year)))_saveAnnualScores(person,year,{year,net:0,weeks:{}});
      for(const p of Object.values(fresh))if(p&&p.tasks)_calcWeekScore(JSON.parse(JSON.stringify(p)),person);
      if(_wpCurrent&&_wpCurrent.plan&&_wpCurrent.plan.name===person){
        const latest=getWP(_wpCurrent.year,_wpCurrent.month,_wpCurrent.week);
        if(latest){_wpCurrent.plan=latest;_renderWPTableSafely(latest);}
      }
      if(_wpCurrent&&_wpCurrent.year)renderWPPlanList(_wpCurrent.year,_wpCurrent.month);
    }).catch(function(){showToast('周计划加载失败，请检查网络');});
  }
  if(Object.keys(_wpData).length===0){
    var backup=localStorage.getItem(wpKey+'_backup');
    if(backup){
      try{
        var backupData=JSON.parse(backup);
        var deletedPrefix='hwm_wp_deleted_'+_wpTargetUser()+'_';
        Object.keys(backupData).forEach(function(wk){
          if(localStorage.getItem(deletedPrefix+wk)==='1')delete backupData[wk];
        });
        if(Object.keys(backupData).length>0){
          _wpData=backupData;localStorage.setItem(wpKey,JSON.stringify(backupData));
          console.warn('[WP] 从本地备份恢复了 '+Object.keys(backupData).length+' 周的数据');
          if(typeof showToast==='function')showToast('🔄 从本地备份恢复了周计划数据');
        }
      }catch(e){}
    }
  }
  // ★ j79 BUGFIX: tombstone 删除只在本地无内容时才执行
  // 旧代码无条件删除任何有 tombstone 的周，即使该周刚被用户输入了新内容
  // 这会导致：一旦某周被标记为"已删除"tombstone，后续所有操作都有名无实
  try{
    var deletedPrefix2='hwm_wp_deleted_'+_wpTargetUser()+'_';
    Object.keys(_wpData).forEach(function(wk){
      if(localStorage.getItem(deletedPrefix2+wk)==='1'||_wpIsForcedDeleted(_wpTargetUser(),wk)){
        // ★ j79: 只在本地没有任何内容时才允许 tombstone 生效
        var hasWork=!!(_wpData[wk]&&_wpData[wk].tasks&&_wpData[wk].tasks.some(function(t){return t.work&&t.work.trim();}));
        if(!hasWork){
          delete _wpData[wk];
        } else {
          // ★ 有内容的周不能死 — 清除错误的 tombstone
          try{localStorage.removeItem(deletedPrefix2+wk);}catch(e){}
          console.log('[J79 TOMBSTONE FIX] 清除 '+wk+' 的删除标记 — 该周有工作内容');
        }
      }
    });
    localStorage.setItem(wpKey,JSON.stringify(_wpData));
  }catch(e){}
  // ② 后台从 Supabase 拉取并合并（跨设备数据同步，失败不影响使用）
  // ★ j74: 冻结 user/key 在调用瞬间，防止异步回调时视图状态已变更
  var frozenUser=_wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember||(currentUser&&currentUser.name)||getCurrentEmployee().name;
  if(!frozenUser||typeof frozenUser!=='string'||frozenUser.trim()===''){
    console.warn('HWM: loadWPData aborted - user is empty');
    return;
  }
  var frozenKey=getWPLocalStorageKey();
  // ★ V0.6.5h: 返回 IIFE 的 Promise，让 await loadWPData() 真正等到云端拉取/合并完成
  // 此前 IIFE 是 fire-and-forget，导致 selectWP 在云端数据回填前就用空壳覆盖云端，
  // 上级（如 Tiger）在下属计划上的编辑会被下属首次打开时丢失。
  return (async function(){
    // ★ j74: 世代守卫 — 如果之后又触发了新的 loadWPData()，旧请求直接丢弃
    if(_wpLoadGeneration!==gen)return;
    try{
      var seenNewer=false;
      // 分页拉取所有记录（最多200条/人）
      var allRows=[], from=0, to=999, done=false;
      while(!done){
        var resp=await supabase.from(SUPABASE_WP_TABLE)
          .select('week_id,plan_data',{count:'exact'})
          .eq('username',frozenUser)
          .range(from,to);
        if(resp.error){console.warn('HWM: WP Supabase load failed',resp.error.message);return;}
        if(resp.data)allRows=allRows.concat(resp.data);
        if(!resp.data||resp.data.length<1000)done=true;
        else from+=1000;to+=1000;
      }
      // ★ j74: 世代再检查 — Supabase 网络请求期间可能触发了新加载
      if(_wpLoadGeneration!==gen)return;
      // ★ j74: 云端返回空 → 不主动清空本地数据（可能是网络/RLS/用户名差异等临时问题）
      // 原有 V0.3.117 逻辑过于激进：任何一次空返回都清空全部本地缓存，对人力资源负责人等高权限账号风险极大。
      if(allRows.length===0){
        console.log('[V0.6.1.j74] Cloud returned 0 rows for '+frozenUser+' — keeping local data intact');
        return;
      }
      // 合并：云端最新版本覆盖本地旧版本
      var localData=JSON.parse(localStorage.getItem(frozenKey)||'{}');
      for(var i=0;i<allRows.length;i++){
        var row=allRows[i];
        if(_wpIsForcedDeleted(frozenUser,row.week_id))continue;
        var cloudUpd=row.plan_data.updatedAt||'';
        var localUpd=(localData[row.week_id]&&localData[row.week_id].updatedAt)||'';
        // ★ V0.6.1ge: 判断云端/本地是否有真实工作内容
        var cloudHasWork=!!(row.plan_data.tasks||[]).some(function(t){return t.work&&t.work.trim();});
        var localHasWork=!!(localData[row.week_id]&&(localData[row.week_id].tasks||[]).some(function(t){return t.work&&t.work.trim();}));
        // ★ V0.6.4j: 对称保护 — 本地空壳时云端真内容无条件赢（时间戳/dirty 均不得拦截）。
        // 根因：查看他人计划时 selectWP 会自动生成 updatedAt 较新的空白壳并打 dirty 标记，
        // 旧规则据此永久遮蔽云端真实数据（2026-07-29 钟雅洁 W4 空白事故）。
        if(cloudHasWork&&!localHasWork){
          localData[row.week_id]=row.plan_data;
          seenNewer=true;
          continue;
        }
        // ★ V0.6.5h: dirty TTL — 仅在最近 15s 内的"用户输入"dirty 才阻止云端覆盖。
        // selectWP 完整性检查、_autoCarryTasks、空壳创建等"非用户输入"saveWP 也会打 dirty，
        // 但这些 dirty 不应该永久遮蔽云端上级（如 Tiger）的编辑。脏标记若超过 15s 仍未被
        // 云端确认清除，视为"卡死的本地输入"，仍允许后续云端 merge 覆盖（merge 内部还有
        // cloudUpd > localUpd 的时间戳校验兜底，所以用户输入也不会被旧云端覆盖）。
        var _dirtyTs=_wpDirtyPlanVersions[row.week_id];
        if(_dirtyTs){
          var _dirtyMs=Date.parse(_dirtyTs);
          if(!isNaN(_dirtyMs)&&(Date.now()-_dirtyMs)<15000){
            continue;
          }
          // dirty 已过期，清除并继续走正常合并
          delete _wpDirtyPlanVersions[row.week_id];
        }
        // ★ V0.6.1ge: 云端空壳绝不能覆盖本地有内容的计划
        if(localHasWork&&!cloudHasWork){continue;}
        if(!localData[row.week_id]||cloudUpd>localUpd){
          localData[row.week_id]=row.plan_data;
          seenNewer=true;
        }else if(_wpMergeCloudCollabStatuses(localData[row.week_id],row.plan_data)){
          // 协同响应状态独立云端优先：不覆盖本地任务编辑，只刷新已接受/已拒绝徽章。
          seenNewer=true;
        }
      }
      // ★ j74: 世代再检查 — 合并完成后再次验证
      if(_wpLoadGeneration!==gen)return;
      // ★ j77 关键修复：云端已删除的周计划 → 本地同步删除（但有内容/有更新的本地数据绝不删除）
      // 旧版本会无脑删除所有不在云端的本地 week，导致用户刚输入的"测试测试"被云端空 W4 覆盖后丢失。
      // 新版本：先保留所有 localData 中的 week（无论云端有没有），最后再选择性删除那些：
      //   1. localStorage tombstone 标记存在（明确删除意图）
      //   2. 云端存在但 localHasWork=false 且 cloudHasWork=false（双方都空）
      //   3. 云端不存在但 localHasWork=false 且不在最近的 tombstone 备份中
      var cloudIds={};
      for(var i=0;i<allRows.length;i++){
        if(!_wpIsForcedDeleted(frozenUser,allRows[i].week_id))cloudIds[allRows[i].week_id]=true;
      }
      for(var wk in localData){
        if(!cloudIds[wk]){
          // ★ j77: 仅在本地也明确无内容时删除（防止"刚保存的周计划被云端未同步删了"）
          var wkHasContent=!!(localData[wk].tasks||[]).some(function(t){return t.work&&t.work&&t.work.trim();});
          if(!wkHasContent){
            // 进一步确认：如果是真正的空壳且有 tombstone 才删
            delete localData[wk];seenNewer=true;
            try{localStorage.setItem('hwm_wp_deleted_'+frozenUser+'_'+wk,'1');}catch(e){}
            console.log('[V0.6.1.j77] Removed stale empty cache for',wk);
          } else {
            // ★ j77: 关键保护 — 本地有内容但云端不存在，**不要删除**！等用户后续 save 推上去。
            console.log('[V0.6.1.j77] KEPT local plan with work: '+wk+' (cloud missing)');
          }
        }
      }
      // ★ j77: 第二层防护 — 即使合并时被 cloud 覆盖，也要避免丢失本地 work
      // 重新检查：cloudUpd 严格 > localUpd 才覆盖；相等时优先保留 local（防止时钟偏移导致数据回退）
      try{
        for(var i=0;i<allRows.length;i++){
          var row=allRows[i];
          if(_wpIsForcedDeleted(frozenUser,row.week_id))continue;
          var ld=localData[row.week_id];
          if(!ld)continue;
          var localHasContent=!!(ld.tasks||[]).some(function(t){return t.work&&t.work&&t.work.trim();});
          var cloudHasContent=!!(row.plan_data.tasks||[]).some(function(t){return t.work&&t.work&&t.work.trim();});
          // 如果本地有 work 而云端没有，绝对不覆盖
          if(localHasContent && !cloudHasContent){
            // 已经是 continue 状态，无需操作
            continue;
          }
          // 如果双方都有 work，且 cloudUpd 不严格大于 localUpd，不覆盖
          if(localHasContent && cloudHasContent){
            var cu=row.plan_data.updatedAt||'';
            var lu=ld.updatedAt||'';
            if(cu<=lu){
              // 保留本地
              console.log('[V0.6.1.j77] cloud not newer, keeping local for',row.week_id);
            }
          }
        }
      }catch(e){console.warn('[V0.6.1.j77] second-pass protection error',e.message);}
      // ★ V0.6.1.gi/j52: 多重备份自动恢复，但尊重明确删除标记
      try{
        for(var wk in localData){
          var hasContent=!!(localData[wk].tasks||[]).some(function(t){return t.work&&t.work&&t.work.trim();});
          if(!hasContent && localStorage.getItem('hwm_wp_deleted_'+_wpTargetUser()+'_'+wk)!=='1'){
            var bkKey=frozenKey+'_backup';
            var bkRaw=localStorage.getItem(bkKey)||localStorage.getItem('__hwm_backup__'+frozenKey);
            if(bkRaw){
              try{
                var bkData=JSON.parse(bkRaw);
                if(bkData[wk]&&(bkData[wk].tasks||[]).some(function(t){return t.work&&t.work&&t.work.trim();})){
                  localData[wk]=bkData[wk];
                  console.log('[V0.6.1.gi] 备份恢复：'+wk);
                  seenNewer=true;
                }
              }catch(e){}
            }
          }
        }
      }catch(e){console.warn('[V0.6.1.gi] 备份恢复失败',e.message);}
      // ★ j77: 第三层防护 — 如果 _wpCurrent.plan 引用了某个被合并覆盖的 plan，重新指向
      if(getWPLocalStorageKey()===frozenKey){
        // 检查 _wpCurrent.plan 是否仍然在合并后的 localData 中
        if(_wpCurrent && _wpCurrent.plan && _wpCurrent.year){
          var curId=makeWPId(_wpCurrent.year,_wpCurrent.month||(new Date().getMonth()+1),_wpCurrent.week);
          if(localData[curId] && localData[curId]!==_wpCurrent.plan){
            // 合并后数据与 _wpCurrent.plan 不一致 — 优先用合并后的（包含 latest cloud 状态）
            _wpCurrent.plan=localData[curId];
          }
        }
        _wpData=localData;
        try{if(_wpCurrent&&_wpCurrent.plan){
          var refreshed=getWP(_wpCurrent.year,_wpCurrent.month,_wpCurrent.week);
          if(refreshed)_wpCurrent.plan=refreshed;
          _renderWPTableSafely(_wpCurrent.plan);
        }}catch(e){}
        try{var y=_wpCurrent.year||new Date().getFullYear();var m=_wpCurrent.month||(new Date().getMonth()+1);renderWPPlanList(y,m);}catch(e){}
        try{renderWPUserInfo();}catch(e){}
      }
    }catch(e){console.warn('HWM: WP Supabase sync error (non-critical)',e.message);}
  })();

  // ★ V0.6.1.kb: 周计划页打开时启动云端轮询 — 解决发起方看不到接收方实时响应的问题
  if(typeof _wpPollTimer==='undefined'||!_wpPollTimer){
    _wpPollTimer=setInterval(function(){
      if(typeof supabase==='undefined'||!supabase)return;
      var curKey=getWPLocalStorageKey();
      var user=curKey.replace(/^hwm_workplans_/,'');
      if(!user)return;
      (async function(){
        try{
          var resp=await supabase.from(SUPABASE_WP_TABLE)
            .select('week_id,plan_data')
            .eq('username',user);
          if(resp.error||!resp.data||resp.data.length===0)return;
          var currentKey=getWPLocalStorageKey();
          var localData=JSON.parse(localStorage.getItem(currentKey)||'{}');
          var seenNewer=false;
          for(var i=0;i<resp.data.length;i++){
            var row=resp.data[i];
            if(_wpIsForcedDeleted(user,row.week_id))continue;
            var cloudUpd=row.plan_data.updatedAt||'';
            var localUpd=(localData[row.week_id]&&localData[row.week_id].updatedAt)||'';
            var cloudHasWork=!!(row.plan_data.tasks||[]).some(function(t){return t.work&&t.work.trim();});
            var localHasWork=!!(localData[row.week_id]&&(localData[row.week_id].tasks||[]).some(function(t){return t.work&&t.work.trim();}));
            // ★ V0.6.4j: 对称保护 — 本地空壳时云端真内容无条件赢（同主合并逻辑）。
            if(cloudHasWork&&!localHasWork){
              localData[row.week_id]=row.plan_data;
              seenNewer=true;
              continue;
            }
            // ★ V0.6.5h: dirty TTL — 与主合并一致，过期 dirty 不得永久遮蔽云端更新。
            var _pollDirtyTs=_wpDirtyPlanVersions[row.week_id];
            if(_pollDirtyTs){
              var _pollDirtyMs=Date.parse(_pollDirtyTs);
              if(!isNaN(_pollDirtyMs)&&(Date.now()-_pollDirtyMs)<15000){
                continue;
              }
              delete _wpDirtyPlanVersions[row.week_id];
            }
            if(localHasWork&&!cloudHasWork)continue;
            if(!localData[row.week_id]||cloudUpd>localUpd){
              localData[row.week_id]=row.plan_data;
              seenNewer=true;
            }else if(_wpMergeCloudCollabStatuses(localData[row.week_id],row.plan_data)){
              // 接收方响应只影响协同状态，强制以云端为准，不覆盖发起方尚未保存的任务编辑。
              seenNewer=true;
            }
          }
          if(seenNewer){
            localStorage.setItem(currentKey,JSON.stringify(localData));
            if(getWPLocalStorageKey()===currentKey){
              _wpData=localData;
              try{if(_wpCurrent&&_wpCurrent.plan){
                var refreshed=getWP(_wpCurrent.year,_wpCurrent.month,_wpCurrent.week);
                if(refreshed)_wpCurrent.plan=refreshed;
                _renderWPTableSafely(_wpCurrent.plan);
                if(!_wpHasActiveEditor())showToast('🔄 周计划已从云端同步最新状态');
              }}catch(e){}
            }
          }
        }catch(e){/* 静默,不影响用户使用 */}
      })();
    },30000);
    console.log('[WP Poll] 启动 30s 周期云端轮询');
  }
}

var _wpCloudSaveQueue=Promise.resolve();

function saveWPData(onlyWeekId){
  // ★ j78: onlyWeekId — 只保存指定的周计划到云端，不再批量保存全部100+条。
  // 这消除了"保存时间窗口内 _wpData 被异步加载覆盖"的竞态条件。
  // 例外：commitEditCell / saveWPAndGoHome 等关键路径不传 onlyWeekId 时会兜底全量保存

  // ★ j74: 如果当前正在查看分享视图，拒绝保存
  if(_wpViewingShared){console.log('[DEBUG saveWPData] SKIPPED - _wpViewingShared='+_wpViewingShared);return _wpCloudSaveQueue;}
  var key=getWPLocalStorageKey();
  console.log('[DEBUG saveWPData] key='+key+' dataKeys='+Object.keys(_wpData).length+' onlyWeekId='+(onlyWeekId||'(all)'));
  // ★ V0.6.1eh: 保存前先备份 — 防止数据丢失
  var oldData=localStorage.getItem(key);
  if(oldData){
    // ★ V0.6.1.ia: 备份 key 用 `__hwm_backup_` 前缀，避免被当作用户名
    try{localStorage.setItem('__hwm_backup__'+key,oldData);}catch(e){}
  }
  // 新模型运行后，旧协同副本不得再随整份周计划写回云端或本地缓存。
  for(var cleanId in _wpData){
    _ensureCollabTaskIds(_wpData[cleanId]);
    _stripLegacyCollabFields(_wpData[cleanId]);
  }
  localStorage.setItem(key,JSON.stringify(_wpData));
  // ★ j80: 保存成功后清除对应周的删除标记（防止之前错误设置的 tombstone 导致下次加载时删除）
  try{
    for(var wpId in _wpData){
      var delKey='hwm_wp_deleted_'+_wpTargetUser()+'_'+wpId;
      if(localStorage.getItem(delKey)==='1'){
        var hasWork=_wpData[wpId]&&_wpData[wpId].tasks&&_wpData[wpId].tasks.some(function(t){return t.work&&t.work.trim();});
        if(hasWork){localStorage.removeItem(delKey);console.log('[J80] 清除无效 tombstone: '+delKey);}
      }
    }
  }catch(e){}
  // 异步推送到 Supabase（静默，失败不影响使用）
  // 检查 supabase 客户端是否已初始化
  if(typeof supabase==='undefined'||!supabase||!supabase.from){
    console.warn('HWM: WP Supabase not ready, skip cloud push');
    return _wpCloudSaveQueue;
  }
  // ★ j74: 冻结云端写入用户名在调用瞬间，而非在异步回调中重新读取全局状态
  // 人力资源负责人经常切换下属视图，全局状态可能在异步执行前被 switchToMyWP() 清空
  var frozenUser=_wpViewingSubordinate||_wpViewingDeptMember||(currentUser&&currentUser.name)||getCurrentEmployee().name;
  var frozenOwnerUid=(currentUser&&currentUser._uid)||frozenUser;
  // 防御：user 为空时绝不能保存
  if(!frozenUser||typeof frozenUser!=='string'||frozenUser.trim()===''){
    console.warn('HWM: saveWPData aborted - user is empty');
    return _wpCloudSaveQueue;
  }
  // ★ j74: 同时冻结当前计划引用 — 异步回调中的 _wpCurrent 可能已被 switchToMyWP() 置空
  var frozenCurrent=_wpCurrent&&_wpCurrent.plan&&_wpCurrent.year?{year:_wpCurrent.year,month:_wpCurrent.month||(new Date().getMonth()+1),week:_wpCurrent.week||1,plan:_wpCurrent.plan}:null;
  // ★ j78: 只深拷贝需要保存的周计划，而不是全部 _wpData
  var plans={};
  if(onlyWeekId && _wpData[onlyWeekId]){
    plans[onlyWeekId]=JSON.parse(JSON.stringify(_wpData[onlyWeekId]));
  } else if(!onlyWeekId){
    // 兜底全量保存（来自 commitEditCell / submitWPPlan 等路径）
    plans=JSON.parse(JSON.stringify(_wpData));
  }
  if(window.hwmPlans){
    const target=onlyWeekId||(frozenCurrent?makeWPId(frozenCurrent.year,frozenCurrent.month,frozenCurrent.week):null);
    if(!target||!plans[target])return Promise.resolve(false);
    const api=hwmPlans,doc=plans[target];
    const pending=api.weekSave(frozenUser,target,doc);
    _wpCloudSaveQueue=pending.then(async ok=>{
      if(!ok){showToast('周计划未同步，请核对本机和云端版本');return false;}
      if(api!==window.hwmPlans||_wpDirtyPlanVersions[target]&&_wpDirtyPlanVersions[target]!==doc.updatedAt)return true;
      delete _wpDirtyPlanVersions[target];
      if(frozenUser===currentUser.name&&frozenCurrent&&target===makeWPId(frozenCurrent.year,frozenCurrent.month,frozenCurrent.week))
        await _syncCollabTasksWithRetry(doc,frozenUser,frozenCurrent.year,frozenCurrent.month,frozenCurrent.week,frozenOwnerUid);
      return true;
    }).catch(()=>{showToast('请核对周计划和协同同步状态');return false;});
    return _wpCloudSaveQueue;
  }
  var dirtyVersions={};
  for(var dirtyId in plans)dirtyVersions[dirtyId]=_wpDirtyPlanVersions[dirtyId]||plans[dirtyId].updatedAt||'';
  _wpCloudSaveQueue=_wpCloudSaveQueue.catch(function(){}).then(async function(){
    try{
      // 使用 upsert 模式：只更新/插入当前保存的周计划，不影响其他周计划
      // 这样即使本地缓存不完整，也不会误删云端其他周的数据
      var rows=[], now=new Date().toISOString();
      for(var wpId in plans){
        rows.push({username:frozenUser,week_id:wpId,plan_data:plans[wpId],updated_at:now});
      }
      var cloudSaveSucceeded=true;
      if(rows.length>0){
        var batchSize=50;
        for(var i=0;i<rows.length;i+=batchSize){
          var batch=rows.slice(i,i+batchSize);
          var r=await supabase.from(SUPABASE_WP_TABLE)
            .upsert(batch,{onConflict:'username,week_id'});
          if(r.error){
            cloudSaveSucceeded=false;
            console.error('HWM: WP Supabase upsert batch',i,'failed',r.error.message);
            // ★ V0.7.1go: 错误信息净化——网络异常时网关会返回整段 HTML 错误页，不能直接弹给用户
            var _syncErrMsg=(r.error&&r.error.message)||'';
            if(/<|<\s*html|Not Allowed|fetch failed|Failed to fetch|NetworkError|network/i.test(_syncErrMsg))_syncErrMsg='网络异常';
            showToast('⚠️ 周计划云端同步失败（'+_syncErrMsg+'）：内容已存本机，网络恢复后自动补传');
          }
        }
      }
      console.log('HWM: WP pushed to cloud,',rows.length,'plans for',frozenUser);
      // 仅在云端成功确认且版本未变化时清除保护标记；网络失败必须继续保护本地草稿。
      if(cloudSaveSucceeded){
        for(var savedId in dirtyVersions){
          if(_wpDirtyPlanVersions[savedId]===dirtyVersions[savedId])delete _wpDirtyPlanVersions[savedId];
        }
      }
      // 自动保存成功保持静默，避免输入期间出现遮挡提示或抢占用户注意力。
      // 协同请求纳入当前保存队列并持久重试；失败不会丢失，也不会阻塞本机继续编辑。
      if(!_wpViewingShared&&!_wpViewingSubordinate&&!_wpViewingDeptMember&&frozenCurrent&&frozenCurrent.plan&&frozenCurrent.year){
        await _syncCollabTasksWithRetry(frozenCurrent.plan,frozenUser,frozenCurrent.year,frozenCurrent.month,frozenCurrent.week,frozenOwnerUid);
      }
    }catch(e){
      console.error('HWM: WP Supabase save failed',e.message);
      showToast('⚠️ 云端同步失败: '+e.message,'warning');
    }
  });
  return _wpCloudSaveQueue;
}

function makeWPId(y,m,w){
  return y+'-'+('0'+m).slice(-2)+'-W'+w;
}

function getWP(y,m,w){return _wpData[makeWPId(y,m,w)]||null;}
function saveWP(y,m,w,plan){var id=makeWPId(y,m,w);console.log('[DEBUG saveWP] id='+id+' planName='+(plan&&plan.name)+' task0work="'+(plan&&plan.tasks&&plan.tasks[0]?plan.tasks[0].work.substr(0,20):'')+'"');_wpData[id]=plan;_wpDirtyPlanVersions[id]=(plan&&plan.updatedAt)||new Date().toISOString();return saveWPData(id);}

// 任务编辑采用输入即持久化：不再依赖 blur 或顶部按钮。云端写入由 saveWPData 的串行队列保证顺序。
function _wpPersistTaskInput(cell, value, syncCloud){
  var p=_wpCurrent&&_wpCurrent.plan;
  var field=cell&&cell.dataset&&cell.dataset.field;
  if(!p||!field||field.indexOf('tasks.')!==0||_wpViewingShared){
    // ★ j75 diagnostic: log early-exit reason
    if(field&&field.indexOf('tasks.')===0) console.log('[WP-DIAG] _wpPersistTaskInput SKIP: p='+!!p+' field='+field+' viewingShared='+_wpViewingShared+' viewingSub='+_wpViewingSubordinate);
    return;
  }
  var parts=field.split('.'), ti=parseInt(parts[1]), prop=parts[2];
  if(isNaN(ti)||!prop||!p.tasks||!p.tasks[ti])return;
  if(p.tasks[ti][prop]===value&&!syncCloud)return;
  p.tasks[ti][prop]=value;
  p.updatedAt=new Date().toISOString();
  _calcWeekScore(p);
  var id=makeWPId(p.year,p.month,p.week);
  _wpData[id]=p;
  _wpDirtyPlanVersions[id]=p.updatedAt;
  // 每次输入立即写本地：关闭页面、点击表情或网络抖动都不会丢草稿。
  try{localStorage.setItem(getWPLocalStorageKey(),JSON.stringify(_wpData));}catch(e){}
  if(syncCloud||window.hwmPlans)saveWP(p.year,p.month,p.week,p);
}

function _wpBindLiveTaskPersistence(cell, control){
  if(!cell||!control||!cell.dataset||cell.dataset.field.indexOf('tasks.')!==0){
    return;
  }
  var timer=null;
  control.addEventListener('input',function(){
    _wpPersistTaskInput(cell,control.value,false);
    clearTimeout(timer);
    timer=setTimeout(function(){_wpPersistTaskInput(cell,control.value,true);},350);
  });
  control.addEventListener('change',function(){
    clearTimeout(timer);
    _wpPersistTaskInput(cell,control.value,true);
  });
}
async function deleteWP(y,m,w,force){
  var id=makeWPId(y,m,w), user=_wpTargetUser();
  var sourceUid=(currentUser&&currentUser._uid)||user;
  if(window.hwmPlans){
    if(!await hwmPlans.weekSave(user,id,null)){showToast('周计划未删除，请核对最新版本');return false;}
  }else{
  // 删除来源周计划前先撤回其协同请求；清理失败则中止删除，避免接收方遗留孤儿协同任务。
  if(typeof supabase!=='undefined'&&supabase&&supabase.from){
    try{await _revokeCollabRequestsFromSource(sourceUid,id);}
    catch(e){console.error('[Collab] 删除周计划前撤回协同请求失败:',e.message);if(typeof showToast==='function')showToast('⚠️ 协同任务撤回失败，请重试');return false;}
  }
  // 先删除云端；云端失败时保留本地，避免两端状态不一致
  if(typeof supabase!=='undefined'&&supabase&&supabase.from){
    try{await _wpDeleteCloudPlan(user,id);}
    catch(e){console.error('[WP] 云端删除失败:',e.message);if(typeof showToast==='function')showToast('⚠️ 云端删除失败，请重试');return false;}
  }
  }
  delete _wpData[id];
  try{localStorage.setItem('hwm_wp_deleted_'+user+'_'+id,'1');}catch(e){}
  try{localStorage.setItem(getWPLocalStorageKey(),JSON.stringify(_wpData));}catch(e){}
  _wpRemoveBackups(getWPLocalStorageKey());
  return true;
}

async function forceDeleteViewedWP(){
  if(!_wpCanForceDelete()){_showAlert('只有管理员可以强制删除员工周计划','⚠️ 无权操作',true);return;}
  var p=_wpCurrent&&_wpCurrent.plan;
  if(!p){_showAlert('请先选择要删除的周计划');return;}
  var user=_wpTargetUser(), y=p.year, m=p.month, w=p.week;
  var ok=await _showConfirm('确定强制删除 '+user+' 的 '+y+'年'+m+'月第'+w+'周全部周计划吗？\\n\\n将同时删除云端、本地缓存和备份，删除后不可恢复。','管理员强制删除');
  if(!ok)return;
  var deleted=await deleteWP(y,m,w,true);
  if(!deleted)return;
  _wpCurrent={year:null,month:null,week:null,plan:null};
  showWPEmpty();
  renderWPPlanList(y,m);
  renderWPUserInfo();
  if(typeof showToast==='function')showToast('已强制删除 '+user+' 第'+w+'周全部周计划');
}

// 任务来源标签是渲染提示，不能写回工作正文。旧版 DOM 扫描曾把该标签一并保存，导致每次重进页面重复叠加。
function _stripCarriedFromLabels(value){
  return String(value||'')
    // ★ V0.7.1v: 完整匹配"来源:"（中文+冒号），不是单字"源:"，避免误删
    // ★ V0.7.1ff: 同时匹配无冒号的空格格式（"来源 2026年8月第4周"，V0.7.1fd chip 新格式曾被 DOM 扫描写回正文）
    // 注意：不带 (?:来)? 后缀——连续标签时会吃掉下一个标签的"来"字留下" 源 "残渣
    .replace(/\s*来源[：:]?\s*\d{4}年\d{1,2}月第[1-5]周\s*/g,' ')
    // ★ V0.7.1y: 清理末尾连续"来"字（"来来来"污染）
    .replace(/来{2,}$/,'')
    .replace(/\n[ \t]*\n+/g,'\n')
    .trim();
}
function _sanitizeCarriedTaskText(plan){
  if(!plan||!Array.isArray(plan.tasks))return false;
  var changed=false;
  for(var i=0;i<plan.tasks.length;i++){
    var task=plan.tasks[i];
    if(!task||!task.carriedFrom||typeof task.work!=='string')continue;
    var clean=_stripCarriedFromLabels(task.work);
    if(clean!==task.work){task.work=clean;changed=true;}
  }
  return changed;
}
function _getPrevWeek(y,m,w){
  // 以年度周度网格为准计算紧邻上一周，不能把存在第5周的月份误判为第4周结束。
  if(w>1)return {year:y,month:m,week:w-1};
  if(m>1){
    var prev=_fromAbsWeek(_absWeek(y,m,1)-1);
    return {year:y,month:m-1,week:prev.week};
  }
  return {year:y-1,month:12,week:_fromAbsWeek(52).week};
}
function _autoCarryTasks(plan,y,m,w,manualCarry){
  // 仅对自有计划执行自动顺延（上级查看下属 or 分享查看时不触发）
  if(_wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember)return 0;
  // 防重复：如果已有 carriedFrom 标记的任务，说明已执行过
  if(plan.tasks.some(function(t){return t.carriedFrom;}))return 0;
  var pwk=_getPrevWeek(y,m,w);
  var prevPlan=getWP(pwk.year,pwk.month,pwk.week);
  if(!prevPlan||!prevPlan.tasks)return 0;
  // 自动顺延只在上周已提交小结后执行；用户主动点击“转入上周未结项”时，允许立即复制所选周的紧邻上周任务。
  if(!manualCarry&&!prevPlan.summarySubmittedAt)return 0;
  var carried=[];
  for(var i=0;i<prevPlan.tasks.length;i++){
    var t=prevPlan.tasks[i];
    if(!t.work || !t.work.trim())continue;   // 空任务不转
    if(t.status==='已完成'||t.status==='延期交付')continue;           // 已完成不转
    if(t.collab_from)continue;                // 协同任务不转
    // 去重：同一工作内容只转一次
    var dup=carried.some(function(c){return c.work===t.work;});
    if(dup)continue;
    carried.push({
      work:t.work, goal:t.goal||'', startDate:t.startDate||'', plannedDate:t.plannedDate||'',
      actualDate:'', status:'', supporters:t.supporters||'',
      problems:'', problemType:'', needBoss:'',
      bossFeedback:'', remarks:'', aiSuggestion:'',
      carriedFrom:{year:pwk.year,month:pwk.month,week:pwk.week}
    });
  }
  if(!carried.length)return 0;
  // 去重：避免与本周已有任务重复
  for(var ci=carried.length-1;ci>=0;ci--){
    var dup2=plan.tasks.some(function(t2){return t2.work===carried[ci].work;});
    if(dup2)carried.splice(ci,1);
  }
  if(!carried.length)return 0;
  // 清除末尾的空行，给转入任务腾位置（保留max(2, plan.tasks中已有实际内容数)个空行）
  var keep=2,hasContent=0;
  for(var k=0;k<plan.tasks.length;k++){if(plan.tasks[k].work&&plan.tasks[k].work.trim())hasContent++;}
  keep=Math.max(2,hasContent);
  while(plan.tasks.length>keep&&!plan.tasks[plan.tasks.length-1].work){plan.tasks.pop();}
  // 转入任务插到数组头部（本周新增在下面）
  for(var j=carried.length-1;j>=0;j--){
    plan.tasks.unshift(carried[j]);
  }
  plan.updatedAt=new Date().toISOString();
  saveWP(y,m,w,plan);
  return carried.length;
}

// ★ V0.1.45: 仅上级完成评价后，将未完成任务顺延到下周
// 上级评价时 forceResync=true，先清除旧转入再以上级修正状态重新 copy
function _carryTasksToNextWeek(sourcePlan, forceResync){
  if(!sourcePlan||!sourcePlan.tasks)return;
  // 计算下周
  var y=sourcePlan.year, m=sourcePlan.month, w=sourcePlan.week+1;
  // ★ V0.7.2n：进位按该月实际周数（4/4/5 体系）——此前硬编码 w>4，5周月 W4 的下周会错跳到次月W1而非本月W5
  var _wmax=[4,4,5,4,4,5,4,4,5,4,4,5][m-1]||4;
  if(w>_wmax){w=1;m++;if(m>12){m=1;y++;}}
  var empName=sourcePlan.name;
  var nextPlan=getWP(y,m,w);
  // ★ 如果是上级评价后的修正同步，先清除下周所有旧转入任务
  if(forceResync&&nextPlan){
    nextPlan.tasks=nextPlan.tasks.filter(function(t){return !t.carriedFrom;});
    saveWP(y,m,w,nextPlan);
  }
  // 收集源计划中未完成的任务
  var carried=[];
  for(var i=0;i<sourcePlan.tasks.length;i++){
    var t=sourcePlan.tasks[i];
    if(!t.work||!t.work.trim())continue;
    if(t.status==='✓完成'||t.status==='已完成')continue;
    if(t.collab_from)continue;
    var dup=carried.some(function(c){return c.work===t.work;});
    if(dup)continue;
    carried.push({
      work:t.work, goal:t.goal||'', plannedDate:'',
      actualDate:'', status:'', supporters:t.supporters||'',
      problems:'', problemType:'', needBoss:'',
      bossFeedback:'', remarks:'', aiSuggestion:'',
      carriedFrom:{year:sourcePlan.year,month:sourcePlan.month,week:sourcePlan.week}
    });
  }
  if(!carried.length)return;
  if(!nextPlan){
    // 创建下周空白计划
    nextPlan=createEmptyPlan(y,m,w);
    nextPlan.name=empName||'';
    if(sourcePlan.dept)nextPlan.dept=sourcePlan.dept;
    if(sourcePlan.position)nextPlan.position=sourcePlan.position;
    saveWP(y,m,w,nextPlan);
  }
  // 防重复（首次转入时跳过）
  if(!forceResync&&nextPlan.tasks.some(function(t){return t.carriedFrom;}))return;
  // 去重本周已有
  for(var ci=carried.length-1;ci>=0;ci--){
    if(nextPlan.tasks.some(function(t2){return t2.work===carried[ci].work;}))carried.splice(ci,1);
  }
  if(!carried.length)return;
  // 清空末尾空行
  var keep=2,hasContent=0;
  for(var k=0;k<nextPlan.tasks.length;k++){if(nextPlan.tasks[k].work&&nextPlan.tasks[k].work.trim())hasContent++;}
  keep=Math.max(2,hasContent);
  while(nextPlan.tasks.length>keep&&!nextPlan.tasks[nextPlan.tasks.length-1].work){nextPlan.tasks.pop();}
  // 插入头部
  for(var j=carried.length-1;j>=0;j--){nextPlan.tasks.unshift(carried[j]);}
  nextPlan.updatedAt=new Date().toISOString();
  saveWP(y,m,w,nextPlan);
}

function createEmptyPlan(y,m,w){
  var emp=getViewedUserEmp();
  var tasks=[];
  // ★ V0.1.59: 新建周计划默认1行空表单，通过+按钮逐行添加
  for(var i=0;i<1;i++)tasks.push({seq:i+1,work:'',goal:'',startDate:'',plannedDate:'',actualDate:'',estimatedHours:'',status:'',supporters:'',problems:'',problemType:'',needBoss:'',bossFeedback:'',aiSuggestion:''});
  return {year:y,month:m,week:w,name:emp.name,dept:emp.dept,position:emp.position,tasks:tasks,bossEvaluated:false,bossEvaluatedAt:null,bossEvaluatedBy:'',bossOverallFeedback:'',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
}

function renderWPUserInfo(){
  var div=document.getElementById('wpUserInfo');
  if(!div)return;
  if(_wpViewingShared){
    var sharedName=_wpViewingShared;
    var sharedDept='', sharedPos='';
    if(_wpCurrent&&_wpCurrent.plan){
      sharedDept=_wpCurrent.plan.dept||'';
      sharedPos=_wpCurrent.plan.position||'';
    }
    div.textContent='📖 查看分享：'+sharedName+' | '+sharedDept+' | '+sharedPos;
  }else if(_wpViewingSubordinate){
    var subName=_wpViewingSubordinate;
    var subDept='', subPos='', subMood='';
    if(_wpCurrent&&_wpCurrent.plan){
      subDept=_wpCurrent.plan.dept||'';
      subPos=_wpCurrent.plan.position||'';
      subMood=_wpCurrent.plan.mood||'';
    }
    var moodDot='';
    if(subMood){
      var moodCls={happy:'mood-happy',calm:'mood-calm',tired:'mood-tired',pain:'mood-pain',silent:'mood-silent'}[subMood]||'';
      moodDot=' <span class="wp-mood-dot '+moodCls+'" title="本周状态：'+( {happy:'开心',calm:'还好',tired:'难过',aggrieved:'委屈',pain:'痛苦',silent:'沉默'}[subMood]||'')+'"></span>';
    }
    div.innerHTML='查看直接下属：'+_h(subName)+' | '+_h(subDept)+' | '+_h(subPos)+moodDot;
  }else if(_wpViewingDeptMember){
    var memName=_wpViewingDeptMember;
    var memDept='', memPos='', memMood='';
    if(_wpCurrent&&_wpCurrent.plan){
      memDept=_wpCurrent.plan.dept||'';
      memPos=_wpCurrent.plan.position||'';
      memMood=_wpCurrent.plan.mood||'';
    }
    var moodDot2='';
    if(memMood){
      var moodCls2={happy:'mood-happy',calm:'mood-calm',tired:'mood-tired',pain:'mood-pain',silent:'mood-silent'}[memMood]||'';
      moodDot2=' <span class="wp-mood-dot '+moodCls2+'" title="本周状态：'+( {happy:'开心',calm:'还好',tired:'难过',aggrieved:'委屈',pain:'痛苦',silent:'沉默'}[memMood]||'')+'"></span>';
    }
    div.innerHTML='查看间接下属：'+_h(memName)+' | '+_h(memDept)+' | '+_h(memPos)+moodDot2;
  }else{
    var emp=getCurrentEmployee();
    var displayName=emp.name, displayDept=emp.dept, displayPos=emp.position;
    if(_wpCurrent&&_wpCurrent.plan&&_wpCurrent.plan.name){
      displayName=_wpCurrent.plan.name;
      displayDept=_wpCurrent.plan.dept||emp.dept;
      displayPos=_wpCurrent.plan.position||emp.position;
    }
    div.innerHTML=''; // V0.3.07: 隐藏"当前：姓名|部门|职位"（与下方信息栏重复）
    div.style.display='none';
  }
}


// 递归获取所有间接下属（下属的下属，排除直接下属和当前用户）
function getAllIndirectSubordinates(uid){
  var direct=getSubordinates(uid);
  if(!direct||direct.length===0)return[];
  var allDirect={};
  for(var i=0;i<direct.length;i++)allDirect[direct[i]]=true;
  var indirect=[];
  var seen={};
  // BFS 遍历所有下属的下属
  var queue=direct.slice();
  while(queue.length>0){
    var name=queue.shift();
    if(seen[name])continue;
    seen[name]=true;
    // 通过 name 反查 uid
    var subUid=null;
    for(var id in USERS){if(USERS[id]&&USERS[id].name===name){subUid=id;break;}}
    if(!subUid)continue;
    var subs=getSubordinates(subUid);
    if(subs)for(var i=0;i<subs.length;i++){
      if(allDirect[subs[i]])continue; // 排除直接下属
      if(!seen[subs[i]]){
        seen[subs[i]]=true; // ★ V0.7.1eo: 入队即标记去重（原在出队时标记，被多个下属同时引用的人会重复入队，如宋珊珊出现两次）
        indirect.push(subs[i]);
        queue.push(subs[i]);
      }
    }
  }
  return indirect;
}
function _getWPSubSelectMarkup(){
  return '<div class="wp-sub-select" id="wpSubSelect" style="display:none">'+
    '<div class="wp-custom-select" id="wpSubCustom">'+
      '<div class="wp-custom-trigger" id="wpSubTrigger" onclick="toggleWPSubDropdown()" title="查看直接下属与间接下属的周计划">'+
        '<span id="wpSubTriggerText">查看下属计划</span>'+
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>'+
      '</div>'+
      '<div class="wp-custom-dropdown" id="wpSubDropdown" style="display:none"></div>'+
    '</div>'+
    '<div class="wp-custom-select" id="wpSharedViewCustom" style="display:none">'+
      '<div class="wp-custom-trigger" id="wpSharedViewTrigger" onclick="toggleWPSharedViewDropdown()" title="查看同事共享给我的周计划">'+
        '<span id="wpSharedViewTriggerText">查看共享计划</span>'+
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>'+
      '</div>'+
      '<div class="wp-custom-dropdown" id="wpSharedViewDropdown" style="display:none"></div>'+
    '</div>'+
    '<button class="wp-btn-visibility" onclick="openWPVisibility()" title="管理周计划可见性">共享我的计划</button>'+
    '<button class="wp-btn-myplan" id="wpBtnMyPlan" onclick="switchToMyWP()" title="回到我的计划" style="display:none">回到我的计划</button>'+
  '</div>';
}

function renderWPSubSelect(){
  if(!currentUser||!currentUser._uid)return;
  var div=document.getElementById('wpSubSelect');
  if(!div)return;
  var myName=(currentUser&&currentUser.name)||'';

  // 按系统维护中的关系配置分组；旧数组格式及未标关系人员默认作为直接下属。
  var subDetails=getSubordinatesDetail(currentUser._uid);
  var configuredSubs=getWPSubordinates().filter(function(s){return s!==myName&&!_isResignedByName(s);});
  var subs=[],nonDirect=[];
  for(var i=0;i<configuredSubs.length;i++){
    if(subDetails[configuredSubs[i]]==='indirect')nonDirect.push(configuredSubs[i]);
    else subs.push(configuredSubs[i]);
  }

  // 递归补充更深层级人员，并按姓名去重。
  var deptMembers=getAllIndirectSubordinates(currentUser._uid);
  for(var i=0;i<deptMembers.length;i++){
    if(subs.indexOf(deptMembers[i])<0&&nonDirect.indexOf(deptMembers[i])<0&&deptMembers[i]!==myName&&!_isResignedByName(deptMembers[i]))nonDirect.push(deptMembers[i]);
  }

  // ★ V0.6.1j: 收集授权我阅览其周计划的同事（排除已在上级列表中的）
  var sharedList=getSharedToMeList();
  var sharedNames=[];
  for(var i=0;i<sharedList.length;i++){
    var sName=sharedList[i].name;
    if(subs.indexOf(sName)<0 && nonDirect.indexOf(sName)<0 && sName!==myName && !_isResignedByName(sName)){
      sharedNames.push(sName);
    }
  }

  // 协作入口始终保留“查看共享”和“共享我的周计划”，无下属时只隐藏审阅下属项。
  div.style.display='flex';
  div.style.marginLeft='0';

  // ★ V0.5.80: 合并下属数据（直属+间接）到同一数据源
  _wpSubData.options=[];
  _wpSubData.details={};
  for(var i=0;i<subs.length;i++){
    _wpSubData.options.push({name:subs[i],rel:'direct'});
    _wpSubData.details[subs[i]]='direct';
  }
  for(var i=0;i<nonDirect.length;i++){
    _wpSubData.options.push({name:nonDirect[i],rel:'indirect'});
    _wpSubData.details[nonDirect[i]]='indirect';
  }
  // 共享同事已移至独立"查看共享周计划"下拉，不再并入下属数据源

  // 更新触发器文字
  var triggerText=document.getElementById('wpSubTriggerText');
  if(triggerText){
    if(_wpViewingSubordinate){
      triggerText.textContent=_wpViewingSubordinate;
      _wpSubData.selected=_wpViewingSubordinate;
    }else if(_wpViewingDeptMember){
      triggerText.textContent=_wpViewingDeptMember;
      _wpSubData.selected=_wpViewingDeptMember;
    }else{
      triggerText.textContent='查看下属计划';triggerText.style.color='';
      _wpSubData.selected='';
    }
  }
  // ★ 仅在有下属时显示"审阅下属"下拉；共享同事改由独立"查看共享周计划"下拉承载
  var subCustom=document.getElementById('wpSubCustom');
  if(subCustom)subCustom.style.display=(subs.length>0||nonDirect.length>0)?'':'none';

  // ★ 分组渲染下拉内容
  var dd=document.getElementById('wpSubDropdown');
  if(dd){
    var ddHtml='';
    // ★ V0.6.1do: 先计算分组（避免后面引用未定义的变量）
    var directOpts=_wpSubData.options.filter(function(o){return o.rel==='direct';});
    // 下拉仅按人员关系分组，不再显示重急项入口。
    // 直接下属组
    if(directOpts.length>0){
      ddHtml+='<div style="font-size:13px;color:#6b7280;padding:2px 0 4px">直接下属</div>';
      for(var i=0;i<directOpts.length;i++){
        var o=directOpts[i];
        var isActive=(o.name===_wpViewingSubordinate)?' active':'';
        ddHtml+='<div class="wp-custom-option'+isActive+'" onclick="selectWPSubOption(\''+esc(o.name)+'\',\''+esc(o.name)+'\',\'direct\')"><span style="margin-right:8px;color:#22c55e">●</span>'+esc(o.name)+'</div>';
      }
    }
    // 分隔线 + 间接下属组
    if(nonDirect.length>0){
      if(directOpts.length>0){
        ddHtml+='<div style="border-top:1px solid #e5e7eb;margin:6px 0"></div>';
      }
      ddHtml+='<div style="font-size:13px;color:#6b7280;padding:2px 0 4px">间接下属</div>';
      for(var i=0;i<nonDirect.length;i++){
        var isActive=(nonDirect[i]===_wpViewingDeptMember)?' active':'';
        ddHtml+='<div class="wp-custom-option'+isActive+'" onclick="selectWPSubOption(\''+esc(nonDirect[i])+'\',\''+esc(nonDirect[i])+'\',\'indirect\')"><span style="margin-right:8px;color:#3b82f6">●</span>'+esc(nonDirect[i])+'</div>';
      }
    }
    // 共享同事组已移至独立"查看共享周计划"下拉
    ddHtml+='<div style="height:12px"></div>';
    dd.innerHTML=ddHtml;
  }

  // 仅在查看他人计划或合并视图时显示返回入口。
  var myBtn=document.getElementById('wpBtnMyPlan');
  var viewingOtherPlan=_wpViewingSubordinate||_wpViewingDeptMember||_wpViewingShared||_wpViewingMergedUrgent;
  if(myBtn)myBtn.style.display=viewingOtherPlan?'inline-flex':'none';
  // ★ 同步渲染"查看共享周计划"独立下拉（可见性+触发器+分组内容）
  try{renderWPSharedView();}catch(e){console.warn('renderWPSharedView failed:',e);}
}

function switchToMyWP(){
  _wpViewingSubordinate=null;
  _wpViewingDeptMember=null;
  _wpViewingShared=null;
  _wpViewingMergedUrgent=false;
  _wpViewingMergedIndirect=false;
  _wpRevisionMode=false;
  _wpCurrent={year:null,month:null,week:null,plan:null};
  _wpSubData.selected='';
  _wpCurrent.mergedTasks=null;
  var triggerText=document.getElementById('wpSubTriggerText');
  if(triggerText){triggerText.textContent='查看下属计划';triggerText.style.color='';}
  var sharedViewTriggerText=document.getElementById('wpSharedViewTriggerText');
  if(sharedViewTriggerText)sharedViewTriggerText.textContent='查看共享计划';
  // ★ V0.6.1dg: 清理合并视图的残留 DOM
  var content=document.getElementById('wpContent');
  if(content){
    var sc=content.querySelector('.wp-scroll-area');if(sc)sc.remove();
    var ta=content.querySelector('.wp-table-area');if(ta)ta.remove();
    var emp=content.querySelector('.wp-empty');if(emp)emp.remove();
    var infoBar=content.querySelector('.wp-info-bar');if(infoBar)infoBar.remove();
  }
  loadWPData();
  renderWPUserInfo();
  renderWPSubSelect();
  renderWPSharedView();
  showWPEmpty();
  
  // ★ V0.5.50: 同步计算当前周并选中，避免双重渲染导致的跳动
  var now=new Date();
  var autoY=now.getFullYear();
  var autoM=now.getMonth()+1;
  var yEl=document.getElementById('wpYear');
  var mEl=document.getElementById('wpMonth');
  if(yEl) yEl.value=autoY;
  if(mEl) mEl.value=autoM;
  syncMonthLabel();
  syncYearLabel(); // ★ V0.6.1fk: 同步年份标签（避免 createNewWP 跨年时只改了 label 文字）
  
  var currInfo=getCurrentISOWeek();
  var mapped=isoWeekToMonthWeek(currInfo.week);
  selectWP(autoY, mapped.month, mapped.week);
}

// ★ V0.2.40: 自定义下拉组件 — 替代原生select，小圆角+不遮挡
var _wpSubData={options:[],selected:'',details:{}};
// 当前实际打开的 Portal 节点。工具栏重渲染后不能再用同名 ID 推断旧悬浮节点。
var _wpOpenDropdown=null;
var _wpOpenDropdownTrigger=null;
// ★ V0.3.135: 智能下拉定位 — Portal模式：打开时移到body级别，关闭时归还父级
function _positionDropdown(dd,trigger){
  var GAP=8;
  var PADDING=16;
  var MAX_H=600;
  var rect=trigger.getBoundingClientRect();
  var spaceBelow=window.innerHeight-rect.bottom-GAP;
  if(!dd._originalParent)dd._originalParent=dd.parentNode;
  if(dd.parentNode!==document.body)document.body.appendChild(dd);
  dd.style.left=rect.left+'px';
  dd.style.width=rect.width+'px';
  dd.style.top=(rect.bottom+GAP)+'px';
  dd.style.bottom='auto';
  dd.style.maxHeight=Math.min(Math.max(spaceBelow-PADDING,120),MAX_H)+'px';
  dd._dropDir='down';
  _wpOpenDropdown=dd;
  _wpOpenDropdownTrigger=trigger;
  _bindWPDropdownDismiss(dd,trigger);
}

function _bindWPDropdownDismiss(dd,trigger){
  _unbindWPDropdownDismiss(dd);
  dd._wpDismissClick=function(event){
    if(dd.contains(event.target))return;
    if(trigger&&trigger.contains(event.target))return;
    _closeWPDropdown(dd);
  };
  dd._wpDismissScroll=function(event){
    // 长菜单内部滚动不关闭；页面或其他容器滚动时立即关闭，避免 fixed 菜单悬浮漂移。
    if(event.target===dd||dd.contains(event.target))return;
    _closeWPDropdown(dd);
  };
  dd._wpDismissResize=function(){_closeWPDropdown(dd);};
  dd._wpDismissKeydown=function(event){if(event.key==='Escape')_closeWPDropdown(dd);};
  window.addEventListener('scroll',dd._wpDismissScroll,true);
  window.addEventListener('resize',dd._wpDismissResize);
  document.addEventListener('keydown',dd._wpDismissKeydown);
  // 触发器本身已在处理器中排除，可立即绑定，避免快速外部点击落在定时器生效前。
  document.addEventListener('click',dd._wpDismissClick);
}

function _unbindWPDropdownDismiss(dd){
  if(!dd)return;
  if(dd._wpDismissClick)document.removeEventListener('click',dd._wpDismissClick);
  if(dd._wpDismissScroll)window.removeEventListener('scroll',dd._wpDismissScroll,true);
  if(dd._wpDismissResize)window.removeEventListener('resize',dd._wpDismissResize);
  if(dd._wpDismissKeydown)document.removeEventListener('keydown',dd._wpDismissKeydown);
}

function _closeWPDropdown(dd){
  dd=dd||_wpOpenDropdown;
  if(!dd)return;
  dd.style.display='none';
  // 清理旧版事件，兼容页面内尚存的直接调用。
  document.removeEventListener('click',_wpCloseSubDropdown);
  document.removeEventListener('click',_wpCloseSharedViewDropdown);
  _returnDropdownToParent(dd);
}

function _returnDropdownToParent(dd){
  if(!dd)return;
  _unbindWPDropdownDismiss(dd);
  var originalParent=dd._originalParent;
  if(dd.parentNode===document.body){
    // 原工具栏若已重渲染，旧父节点不再连接文档，直接移除旧悬浮节点，避免同名 ID 残留。
    if(originalParent&&document.documentElement.contains(originalParent))originalParent.appendChild(dd);
    else dd.parentNode.removeChild(dd);
    dd.style.left='';
    dd.style.top='';
    dd.style.bottom='';
    dd.style.width='';
    dd.style.maxHeight='';
  }
  dd._originalParent=null;
  if(_wpOpenDropdown===dd){
    _wpOpenDropdown=null;
    _wpOpenDropdownTrigger=null;
  }
}

function toggleWPSubDropdown(){
  var dd=document.getElementById('wpSubDropdown');
  if(!dd)return;
  var isOpen=dd.style.display==='block'&&(!_wpOpenDropdown||_wpOpenDropdown===dd);
  if(isOpen){_closeWPDropdown(dd);return;}
  _closeWPDropdown();
  var trigger=document.getElementById('wpSubTrigger');
  if(!trigger)return;
  _positionDropdown(dd,trigger);
  dd.style.display='block';
  _setupDropdownScrollHint(dd);
}
function _wpCloseSubDropdown(e){
  var dd=(_wpOpenDropdown&&_wpOpenDropdown.id==='wpSubDropdown')?_wpOpenDropdown:document.getElementById('wpSubDropdown');
  if(!dd)return;
  var trigger=_wpOpenDropdown===dd?_wpOpenDropdownTrigger:document.getElementById('wpSubTrigger');
  if(e&&trigger&&trigger.contains(e.target))return;
  if(e&&dd.contains(e.target))return;
  _closeWPDropdown(dd);
}
function selectWPSubOption(val,name,rel){
  _closeWPDropdown();
  _wpSubData.selected=val;
  var triggerText=document.getElementById('wpSubTriggerText');
  if(triggerText){
    if(!val){triggerText.textContent='查看下属计划';triggerText.style.color='';}
    else{triggerText.textContent=name||val;triggerText.style.color='';}
  }
  // ★ V0.6.1j: 根据 rel 分流到直属、间接或共享处理
  if(rel==='shared'){
    _wpViewingSubordinate=null;
    _wpViewingDeptMember=null;
    _wpViewingShared=val;
    _wpRevisionMode=false;
    _wpCurrent={year:null,month:null,week:null,plan:null};
    loadWPData();
    renderWPUserInfo();
    renderWPSubSelect();
    showWPEmpty();
    onWPMonthChange();
    var yEl=document.getElementById('wpYear');
    var mEl=document.getElementById('wpMonth');
    var autoY=yEl?parseInt(yEl.value):new Date().getFullYear();
    var autoM=mEl?parseInt(mEl.value):(new Date().getMonth()+1);
    // ★ V0.6.1dk: 与年周度网格的"当前周"一致
    var sNow=new Date();
    var sCurrISO=getCurrentISOWeek();
    var sMapped=isoWeekToMonthWeek(sCurrISO.week);
    if(sCurrISO.year!==autoY) sMapped={month:1,week:1};
    setTimeout(function(){ try{selectWP(autoY,sMapped.month,sMapped.week);}catch(e){console.warn('auto-selectWP after shared change failed:',e);} }, 100);
  }else if(rel==='merged-urgent'){
    // ★ V0.6.1do: 直接下属重急项
    var yEl2=document.getElementById('wpYear');
    var mEl2=document.getElementById('wpMonth');
    var yNow=yEl2?parseInt(yEl2.value):(_wpCurrent.year||new Date().getFullYear());
    var mNow=mEl2?parseInt(mEl2.value):(_wpCurrent.month||(new Date().getMonth()+1));
    var wNow=_wpCurrent.week||1;
    _wpViewingSubordinate=null;
    _wpViewingDeptMember=null;
    _wpViewingShared=null;
    _wpViewingMergedUrgent=true;
    _wpViewingMergedIndirect=false;
    _wpRevisionMode=false;
    _wpCurrent={year:yNow,month:mNow,week:wNow,plan:null};
    renderWPUserInfo();
    renderWPSubSelect();
    _renderMergedUrgentView();
  }else if(rel==='merged-urgent-indirect'){
    // ★ V0.6.1do: 间接下属重急项
    var yEl3=document.getElementById('wpYear');
    var mEl3=document.getElementById('wpMonth');
    var yNow3=yEl3?parseInt(yEl3.value):(_wpCurrent.year||new Date().getFullYear());
    var mNow3=mEl3?parseInt(mEl3.value):(_wpCurrent.month||(new Date().getMonth()+1));
    var wNow3=_wpCurrent.week||1;
    _wpViewingSubordinate=null;
    _wpViewingDeptMember=null;
    _wpViewingShared=null;
    _wpViewingMergedUrgent=true;
    _wpViewingMergedIndirect=true;
    _wpRevisionMode=false;
    _wpCurrent={year:yNow3,month:mNow3,week:wNow3,plan:null};
    renderWPUserInfo();
    renderWPSubSelect();
    _renderMergedUrgentView();
  }else if(rel==='indirect'){
    onWPDeptMemberChange(val);
  }else{
    onWPSubordinateChange(val);
  }
}

// ★ 查看共享周计划：独立下拉 — 直属上级★置顶 / 其他同事●，点击查看复用 _wpViewingShared 只读视图
function renderWPSharedView(){
  var custom=document.getElementById('wpSharedViewCustom');
  if(!custom)return;
  var shared=getSharedToMeList();
  var myName=(currentUser&&currentUser.name)||'';
  var superiors=getDirectSuperiors();
  var superiorNames=[],otherNames=[];
  for(var i=0;i<shared.length;i++){
    var nm=shared[i].name;
    if(!nm||nm===myName||_isResignedByName(nm))continue;
    if(superiors.indexOf(nm)>=0)superiorNames.push(nm);
    else otherNames.push(nm);
  }
  var total=superiorNames.length+otherNames.length;
  custom.style.display=''; // ★ 入口始终可见：让所有下属都知道可在此对齐上级/同事周计划
  // 触发器文字：查看共享时显示当前人名，否则显示默认
  var triggerText=document.getElementById('wpSharedViewTriggerText');
  if(triggerText)triggerText.textContent=_wpViewingShared?_wpViewingShared:'查看共享计划';
  // 下拉内容：直属上级组置顶 + 其他同事组
  var dd=document.getElementById('wpSharedViewDropdown');
  if(!dd)return;
  if(total===0){
    dd.innerHTML='<div style="padding:12px 14px;font-size:13px;color:#6b7280;line-height:1.7;max-width:260px">暂无同事分享周计划给你。<br>可联系你的上级或同事，通过「共享我的周计划」授权你查看，便于对齐工作、形成合力。</div>';
    return;
  }
  var html='';
  if(superiorNames.length>0){
    html+='<div style="font-size:13px;color:#6b7280;padding:2px 0 4px">直属上级</div>';
    for(var i=0;i<superiorNames.length;i++){
      var nm=superiorNames[i];
      var isActive=(nm===_wpViewingShared)?' active':'';
      html+='<div class="wp-custom-option'+isActive+'" onclick="selectWPSharedView(\''+esc(nm)+'\')"><span style="margin-right:8px;color:#1B2A4A">★</span>'+esc(nm)+'</div>';
    }
  }
  if(otherNames.length>0){
    if(superiorNames.length>0)html+='<div style="border-top:1px solid #e5e7eb;margin:6px 0"></div>';
    html+='<div style="font-size:13px;color:#6b7280;padding:2px 0 4px">其他同事</div>';
    for(var i=0;i<otherNames.length;i++){
      var nm=otherNames[i];
      var isActive=(nm===_wpViewingShared)?' active':'';
      html+='<div class="wp-custom-option'+isActive+'" onclick="selectWPSharedView(\''+esc(nm)+'\')"><span style="margin-right:8px;color:#f59e0b">●</span>'+esc(nm)+'</div>';
    }
  }
  html+='<div style="height:12px"></div>';
  dd.innerHTML=html;
}
function toggleWPSharedViewDropdown(){
  var dd=document.getElementById('wpSharedViewDropdown');
  if(!dd)return;
  var isOpen=dd.style.display==='block'&&(!_wpOpenDropdown||_wpOpenDropdown===dd);
  if(isOpen){_closeWPDropdown(dd);return;}
  _closeWPDropdown();
  var trigger=document.getElementById('wpSharedViewTrigger');
  if(!trigger)return;
  _positionDropdown(dd,trigger);
  dd.style.display='block';
  _setupDropdownScrollHint(dd);
}
function _wpCloseSharedViewDropdown(e){
  var dd=(_wpOpenDropdown&&_wpOpenDropdown.id==='wpSharedViewDropdown')?_wpOpenDropdown:document.getElementById('wpSharedViewDropdown');
  if(!dd)return;
  var trigger=_wpOpenDropdown===dd?_wpOpenDropdownTrigger:document.getElementById('wpSharedViewTrigger');
  if(e&&trigger&&trigger.contains(e.target))return;
  if(e&&dd.contains(e.target))return;
  _closeWPDropdown(dd);
}
function selectWPSharedView(name){
  _closeWPDropdown();
  _wpViewingSubordinate=null;
  _wpViewingDeptMember=null;
  _wpViewingShared=name;
  _wpRevisionMode=false;
  _wpCurrent={year:null,month:null,week:null,plan:null};
  loadWPData();
  renderWPUserInfo();
  renderWPSubSelect();
  showWPEmpty();
  onWPMonthChange();
  var yEl=document.getElementById('wpYear');
  var mEl=document.getElementById('wpMonth');
  var autoY=yEl?parseInt(yEl.value):new Date().getFullYear();
  var autoM=mEl?parseInt(mEl.value):(new Date().getMonth()+1);
  var sCurrISO=getCurrentISOWeek();
  var sMapped=isoWeekToMonthWeek(sCurrISO.week);
  if(sCurrISO.year!==autoY) sMapped={month:1,week:1};
  setTimeout(function(){ try{selectWP(autoY,sMapped.month,sMapped.week);}catch(e){console.warn('auto-selectWP after shared view failed:',e);} }, 100);
}
window.selectWPSharedView=selectWPSharedView;
window.toggleWPSharedViewDropdown=toggleWPSharedViewDropdown;

// ★ V0.6.1df: 下属重急事项合并视图
async function _renderMergedUrgentView(){
  _closeWPDropdown();
  var myName=(currentUser&&currentUser.name)||'';
  // ★ V0.6.1do: 根据 _wpViewingMergedIndirect 决定收集直接/间接下属
  var subs;
  if(_wpViewingMergedIndirect){
    var directSubs=getWPSubordinates();
    var allSubIds=getAllIndirectSubordinates(currentUser._uid);
    subs=allSubIds.filter(function(name){
      return directSubs.indexOf(name)<0&&name!==myName;
    });
  }else{
    subs=getWPSubordinates().filter(function(s){return s!==myName;});
  }
  if(subs.length===0){
    var content=document.getElementById('wpContent');
    if(content){
      var sc=content.querySelector('.wp-scroll-area');if(sc)sc.remove();
      var ta=content.querySelector('.wp-table-area');if(ta)ta.remove();
      var ib=content.querySelector('.wp-info-bar');if(ib)ib.remove();
      var emp=content.querySelector('.wp-empty');if(emp)emp.remove();
      var emptyDiv=document.createElement('div');
      emptyDiv.className='wp-empty';
      emptyDiv.innerHTML='<div class="wp-empty-title" style="font-size:15px">本周暂无'+( _wpViewingMergedIndirect?'间接':'直接')+'下属重要紧急事项</div><div class="wp-empty-desc">你的'+( _wpViewingMergedIndirect?'间接':'直接')+'下属本周没有标记为"重要紧急"的行动项，团队节奏良好 👍<div style="font-size:12px;color:var(--text-hint);margin-top:4px">No urgent & important items from your '+( _wpViewingMergedIndirect?'indirect':'direct')+' subordinates this week</div></div>';
      content.appendChild(emptyDiv);
    }
    return;
  }

  // 收集所有直接下属当前周的重要紧急事项
  var allTasks=[];
  var now=new Date();now.setHours(0,0,0,0);
  var cy=_wpCurrent.year||now.getFullYear();
  var cm=_wpCurrent.month||(now.getMonth()+1);
  var cw=_wpCurrent.week||getISOWeek(now);

  // ★ V0.6.1dh: 从 Supabase 拉取每个下属的数据（数据可能在云端）
  // 先尝试在内存中聚合所有下属的 data（localStorage + Supabase）
  try{
    if(typeof supabase!=='undefined'&&supabase&&supabase.from){
      var fetchPromises=subs.map(function(sname){
        return supabase.from(SUPABASE_WP_TABLE).select('week_id,plan_data').eq('username',sname)
          .then(function(r){
            if(r.error){console.warn('[merged] Supabase fetch failed for '+sname+':',r.error.message);return;}
            if(r.data&&r.data.length>0){
              var localKey=wpCachePrefix()+sname;
              var local={};
              try{local=JSON.parse(localStorage.getItem(localKey)||'{}');}catch(e){}
              for(var i=0;i<r.data.length;i++){
                var row=r.data[i];
                if(!local[row.week_id]||(row.plan_data.updatedAt||'')>(local[row.week_id].updatedAt||'')){
                  local[row.week_id]=row.plan_data;
                }
              }
              try{localStorage.setItem(localKey,JSON.stringify(local));}catch(e){}
              console.log('[merged] Synced '+r.data.length+' weeks for '+sname);
            }
          }).catch(function(e){console.warn('[merged] Network error for '+sname+':',e);});
      });
      await Promise.all(fetchPromises);
    }
  }catch(e){console.warn('[merged] Supabase batch fetch failed:',e);}

  for(var si=0;si<subs.length;si++){
    var sname=subs[si];
    var sData={};
    try{sData=JSON.parse(localStorage.getItem(wpCachePrefix()+sname)||'{}');}catch(e){}
    var weekId=cy+'-'+(cm<10?'0':'')+cm+'-W'+cw;
    var plan=sData[weekId];
    if(!plan||!plan.tasks)continue;
    for(var ti=0;ti<plan.tasks.length;ti++){
      var t=plan.tasks[ti];
      if(!t.work||!t.work.trim())continue;
      // ★ V0.6.1dk: 优先级实际存储在 goal 字段（值如 '重要紧急'）
      if(t.goal!=='重要紧急')continue;
      var clone=JSON.parse(JSON.stringify(t));
      clone._empName=sname;clone._empId=sname;
      clone._isOverdue=false;clone._daysOverdue=0;
      if(clone.plannedDate){
        var pd=new Date(clone.plannedDate+'T00:00:00');
        clone._isOverdue=(pd<now)&&(!clone.actualDate);
        if(clone._isOverdue)clone._daysOverdue=Math.floor((now-pd)/(1000*60*60*24));
        if(pd.getTime()===now.getTime()&&!clone.actualDate)clone._isDueToday=true;
      }
      allTasks.push(clone);
    }
  }

  if(allTasks.length===0){
    var content=document.getElementById('wpContent');
    if(content){
      var sc=content.querySelector('.wp-scroll-area');if(sc)sc.remove();
      var ta=content.querySelector('.wp-table-area');if(ta)ta.remove();
      var ib=content.querySelector('.wp-info-bar');if(ib)ib.remove();
      var tb=content.querySelector('.wp-toolbar');if(tb)tb.remove();
      var emp=content.querySelector('.wp-empty');if(emp)emp.remove();
      var emptyDiv=document.createElement('div');
      emptyDiv.className='wp-empty';
      emptyDiv.innerHTML='<div class="wp-empty-title" style="font-size:15px">本周暂无'+( _wpViewingMergedIndirect?'间接':'直接')+'下属重要紧急事项</div><div class="wp-empty-desc">你的'+( _wpViewingMergedIndirect?'间接':'直接')+'下属本周没有标记为"重要紧急"的行动项，团队节奏良好 👍<div style="font-size:12px;color:var(--text-hint);margin-top:4px">No urgent & important items from your '+( _wpViewingMergedIndirect?'indirect':'direct')+' subordinates this week</div></div>';
      content.appendChild(emptyDiv);
    }
    return;
  }

  // 排序：逾期>今天截止>未逾期按计划日期
  allTasks.sort(function(a,b){
    if(a._isOverdue&&!b._isOverdue)return -1;
    if(!a._isOverdue&&b._isOverdue)return 1;
    if(a._isOverdue&&b._isOverdue)return b._daysOverdue-a._daysOverdue;
    if(a._isDueToday&&!b._isDueToday)return -1;
    if(!a._isDueToday&&b._isDueToday)return 1;
    var da=a.plannedDate||'9999';var db=b.plannedDate||'9999';
    return da.localeCompare(db);
  });

  // 分层截取：逾期必显，剩余按计划日期
  var overdueItems=[],dueTodayItems=[],normalItems=[];
  for(var i=0;i<allTasks.length;i++){
    if(allTasks[i]._isOverdue)overdueItems.push(allTasks[i]);
    else if(allTasks[i]._isDueToday)dueTodayItems.push(allTasks[i]);
    else normalItems.push(allTasks[i]);
  }
  var merged=[],limit=20;
  for(var i=0;i<overdueItems.length&&merged.length<limit;i++)merged.push(overdueItems[i]);
  for(var i=0;i<dueTodayItems.length&&merged.length<limit;i++)merged.push(dueTodayItems[i]);
  for(var i=0;i<normalItems.length&&merged.length<limit;i++)merged.push(normalItems[i]);

  var content=document.getElementById('wpContent');
  if(!content)return;
  // ★ V0.6.1dp: 只清理 merged-urgent 相关元素，不能误删主视图的 info-bar/toolbar
  var oldSc=content.querySelectorAll('.wp-scroll-area');oldSc.forEach(function(el){el.remove();});
  var oldTa=content.querySelectorAll('.wp-table-area');oldTa.forEach(function(el){el.remove();});
  var oldIb=content.querySelectorAll('.wp-info-bar.merged-urgent');oldIb.forEach(function(el){el.remove();});
  var oldTb=content.querySelectorAll('.wp-toolbar.merged-urgent');oldTb.forEach(function(el){el.remove();});
  // ★ V0.6.1fe: 切视图前清掉之前的 wp-empty，避免与新数据共存
  var oldEmpty=content.querySelectorAll('.wp-empty');oldEmpty.forEach(function(el){el.remove();});

  var weekLabel=cy+'年'+cm+'月 第'+cw+'周';
  var infoBar=document.createElement('div');
  infoBar.className='wp-info-bar merged-urgent';
  var prefixLabel=_wpViewingMergedIndirect?'间接下属重急项':'直接下属重急项';
  // ★ V0.6.1dl: 全部统一 13px 字体 + padding-left 让位侧栏
  infoBar.innerHTML='<strong style="color:'+(_wpViewingMergedIndirect?'#D97706':'#FF3B30')+';font-size:13px">'+( _wpViewingMergedIndirect?'⚡':'⚠️')+' '+prefixLabel+'</strong> '+
    '<span style="color:#475569;font-size:13px">'+weekLabel+'</span> '+
    '<span style="color:#6b7280;font-size:13px">共 <strong>'+merged.length+'</strong> 项，来自 '+subs.length+' 位'+( _wpViewingMergedIndirect?'间接':'直接')+'下属</span>'+
    (allTasks.length>limit?'<span style="color:#D64352;font-size:13px;margin-left:12px">显示前'+limit+'项（共'+allTasks.length+'项）</span>':'')+
    (overdueItems.length>0&&allTasks.length<=limit?'<span style="color:#D64352;font-size:13px;margin-left:12px">其中 <strong>'+overdueItems.length+'</strong> 项已逾期</span>':'');
  content.appendChild(infoBar);

  // 工具栏
  var toolbar=document.createElement('div');
  toolbar.className='wp-toolbar merged-urgent';
  toolbar.id='wpToolbar';
  // ★ V0.6.1do: 工具栏文字统一 13px；导出按钮 margin-left:auto 让其靠右
  toolbar.innerHTML='<span style="color:#3B7DB4;font-weight:600;font-size:13px">📋 合并视图 — 只读模式</span>'+
    '<button class="wp-btn-export" onclick="exportMergedUrgent()" style="margin-left:auto"><span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:block"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span> 导出合并表</button>';
  content.appendChild(toolbar);

  // 表格容器
  var scrollArea=document.createElement('div');
  scrollArea.className='wp-scroll-area';
  var tableWrap=document.createElement('div');
  tableWrap.className='wp-table-wrap';
  var table=document.createElement('table');
  table.className='wp-table merged-urgent';
  table.style.minWidth='1350px';

  // 表头
  var thead=document.createElement('thead');
  var tr=document.createElement('tr');
  var thNum=document.createElement('th');
  thNum.textContent='#';thNum.style.cssText='position:sticky;left:0;z-index:6;background:#E8EAED;border-left:1px solid var(--border);min-width:56px';
  tr.appendChild(thNum);
  var thEmp=document.createElement('th');
  thEmp.textContent='员工';thEmp.style.cssText='position:sticky;left:56px;z-index:6;min-width:70px;background:#E8EAED';
  tr.appendChild(thEmp);
  var thWork=document.createElement('th');
  thWork.textContent='本周事项';thWork.style.cssText='position:sticky;left:126px;z-index:6;min-width:180px;background:#E8EAED';
  tr.appendChild(thWork);
  // ★ V0.6.1fv: 可排序列加 ⇅ 提示图标 + title
  var headers=['优先级','启动日期','计划完成','剩余天数','实际完成','耗时','状态','协同','问题','需要上级','上级建议'];
  var hWids=['80px','80px','80px','80px','80px','56px','56px','80px','56px','56px','120px'];
  var sortableKeys=['priority','startDate','plannedDate','daysLeft',null,null,null,null,null,null,null];
  for(var hi=0;hi<headers.length;hi++){
    var th=document.createElement('th');
    if(sortableKeys[hi]){
      th.innerHTML=headers[hi]+' <span style="opacity:.4;font-size:10px;margin-left:2px">⇅</span>';
      th.ondblclick=function(k){return function(){toggleWPSort(k);};}(sortableKeys[hi]);
      th.title='💡 双击表头切换排序';
      th.style.cssText='cursor:pointer;min-width:'+hWids[hi]+';user-select:none';
    }else{
      th.textContent=headers[hi];th.style.minWidth=hWids[hi];
    }
    tr.appendChild(th);
  }
  thead.appendChild(tr);
  table.appendChild(thead);

  // 数据行
  var tbody=document.createElement('tbody');
  for(var i=0;i<merged.length;i++){
    var t=merged[i];
    var bg=t._isOverdue?'#FFF5F5':t._isDueToday?'#FFF8E1':'#f6f8fc';
    var tr2=document.createElement('tr');
    tr2.style.background=bg;
    // # 列
    var td1=document.createElement('td');
    td1.textContent=(i+1);td1.className='col-num';
    td1.style.cssText='position:sticky;left:0;z-index:2;background:'+bg+';border-left:1px solid var(--border);min-width:56px';
    tr2.appendChild(td1);
    // 员工
    var td2=document.createElement('td');
    td2.textContent=t._empName;
    td2.style.cssText='position:sticky;left:56px;z-index:2;background:'+bg+';min-width:70px;text-align:center;font-weight:500;font-size:11px';
    tr2.appendChild(td2);
    // 事项
    var td3=document.createElement('td');
    td3.textContent=t.work||'';
    td3.style.cssText='position:sticky;left:126px;z-index:2;background:'+bg+';min-width:180px;text-align:left;font-weight:600';
    tr2.appendChild(td3);
    // 优先级
    // 优先级 — ★ V0.6.1dk: 实际字段是 goal，不是 pri
    tr2.innerHTML+='<td style="color:#FF3B30;font-weight:600;min-width:80px;text-align:center;background:'+bg+'">重要紧急</td>';
    // 启动日期
    tr2.innerHTML+='<td style="min-width:80px;text-align:center;background:'+bg+'">'+_h(t.startDate||'')+'</td>';
    // 计划完成
    tr2.innerHTML+='<td style="min-width:80px;text-align:center;background:'+bg+'">'+_h(t.plannedDate||'')+'</td>';
    // 剩余天数
    tr2.innerHTML+='<td style="min-width:80px;text-align:center;background:'+bg+'">'+_calcRemainingDays(t.plannedDate,t.actualDate)+'</td>';
    // 实际完成
    tr2.innerHTML+='<td style="min-width:80px;text-align:center;background:'+bg+'">'+_h(t.actualDate||'')+'</td>';
    // 耗时
    tr2.innerHTML+='<td style="min-width:56px;text-align:center;background:'+bg+'">'+_h(t.estimatedHours||'')+'</td>';
    // 状态
    tr2.innerHTML+='<td style="min-width:56px;text-align:center;background:'+bg+'">'+_h(t.status||'')+'</td>';
    // 协同
    tr2.innerHTML+='<td style="min-width:80px;text-align:center;background:'+bg+'">'+_h((t.supporters||'').replace(/,/g,'、'))+'</td>';
    // 问题
    tr2.innerHTML+='<td style="min-width:56px;text-align:center;font-size:12px;background:'+bg+'">'+(t.problems?t.problems:'-')+'</td>';
    // 需要上级
    tr2.innerHTML+='<td style="min-width:56px;text-align:center;background:'+bg+'">'+_h(t.needBoss||'')+'</td>';
    // 上级建议
    tr2.innerHTML+='<td style="min-width:120px;text-align:left;background:'+bg+'">'+_h(t.bossFeedback||'')+'</td>';
    tbody.appendChild(tr2);
  }
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  scrollArea.appendChild(tableWrap);
  content.appendChild(scrollArea);

  // 存储供导出
  _wpCurrent.mergedTasks=merged;
}

// 部门成员自定义下拉（V0.5.80 已合并到主下拉）
// toggleWPDeptDropdown, _wpCloseDeptDropdown, selectWPDeptOption — removed

// ★ V0.3.134: 下拉滚动提示
function _setupDropdownScrollHint(dd){
  if(!dd)return;
  // 移除已有提示
  var existing=dd.querySelector('.wp-dropdown-scroll-hint');
  if(existing)existing.remove();
  dd.removeEventListener('scroll',dd._scrollHintHandler);
  // 检查是否需要提示
  var needsHint=dd.scrollHeight>dd.clientHeight+2;
  if(!needsHint)return;
  var isUp=(dd._dropDir==='up');
  // 添加提示条（向上弹出时放在顶部，向下时放底部）
  var hint=document.createElement('div');
  hint.className='wp-dropdown-scroll-hint';
  if(isUp){
    hint.innerHTML='<span>▲</span> 向上滚动查看更多';
    hint.style.cssText='position:sticky;top:0;';
    // 插入到最前面
    dd.insertBefore(hint,dd.firstChild);
    // 滚动到顶部隐藏
    dd._scrollHintHandler=function(){
      var atTop=dd.scrollTop<=4;
      var h=dd.querySelector('.wp-dropdown-scroll-hint');
      if(h)h.style.display=atTop?'none':'flex';
    };
  }else{
    hint.innerHTML='<span>▼</span> 向下滚动查看更多';
    dd.appendChild(hint);
    // 滚动到底部隐藏
    dd._scrollHintHandler=function(){
      var atBottom=dd.scrollTop+dd.clientHeight>=dd.scrollHeight-4;
      var h=dd.querySelector('.wp-dropdown-scroll-hint');
      if(h)h.style.display=atBottom?'none':'flex';
    };
  }
  dd.addEventListener('scroll',dd._scrollHintHandler);
}
// selectWPDeptOption removed (V0.5.80: merged into selectWPSubOption with rel param)

function onWPSubordinateChange(val){
  // ★ V0.6.1fc: 从重急合并视图点下属名 → 重置标记，进入该下属正常周行动项
  _wpViewingMergedUrgent=false;
  _wpViewingMergedIndirect=false;
  // ★ V0.6.1fd: 切到直属时清掉部门成员选中状态，避免两个高亮
  _wpViewingDeptMember=null;
  var v=(typeof val==='string')?val:_wpSubData.selected;
  var myName=(currentUser&&currentUser.name)||'';
  // 选中自己 = 切换回自己的周计划
  if(v&&v===myName)v=null;
  _wpViewingSubordinate=v;
  _wpRevisionMode=false;
  _wpCurrent={year:null,month:null,week:null,plan:null};
  loadWPData();
  renderWPUserInfo();
  renderWPSubSelect();
  showWPEmpty();
  onWPMonthChange();
  // ★ V0.1.21: 切换下属后自动选中当前日历对应的周
  var yEl=document.getElementById('wpYear');
  var mEl=document.getElementById('wpMonth');
  var autoY=yEl?parseInt(yEl.value):new Date().getFullYear();
  var autoM=mEl?parseInt(mEl.value):(new Date().getMonth()+1);
  // ★ V0.6.1dk: 与年周度网格的"当前周"一致 — 用 getCurrentISOWeek (内部已 week-1)
  var now=new Date();
  var currISO=getCurrentISOWeek();
  var mapped=isoWeekToMonthWeek(currISO.week);
  // 修正：currISO.week 是相对于所选年份的"内部年周"(4/4/5 体系)
  // 需先确认 autoY/currISO.year 匹配
  if(currISO.year!==autoY){
    // 跨年：取该年第一周对应的内部月周
    mapped={month:1,week:1};
  }
  setTimeout(function(){ try{selectWP(autoY,mapped.month,mapped.week);}catch(e){console.warn('auto-selectWP after subordinate change failed:',e);} }, 100);
}

function onWPYearChange(){onWPMonthChange();}

function onWPMonthChange(){
  var yEl=document.getElementById('wpYear');
  var mEl=document.getElementById('wpMonth');
  var year=yEl?parseInt(yEl.value):new Date().getFullYear();
  var month=mEl?parseInt(mEl.value):(new Date().getMonth()+1);
  syncMonthLabel();
  loadWPData();
  // ★ V0.5.33: 月份切换逻辑优化——当前月→当前周，非当前月→该月第一周
  var now=new Date();
  var currYear=now.getFullYear();
  var currMonth=now.getMonth()+1;
  var targetMonth,targetWeek;
  if(year===currYear && month===currMonth){
    var currInfo=getCurrentISOWeek();
    var mapped=isoWeekToMonthWeek(currInfo.week);
    targetMonth=mapped.month;targetWeek=mapped.week;
  }else{
    var isoWeek=getFirstDayISOWeek(year,month);
    var mapped=isoWeekToMonthWeek(isoWeek);
    targetMonth=mapped.month;targetWeek=mapped.week;
  }
  _wpCurrent={year:year,month:targetMonth,week:targetWeek,plan:null};
  var plan=getWP(year,targetMonth,targetWeek);
  if(plan)_wpCurrent.plan=plan;
  renderWPPlanList(year,month);
  if(_wpCurrent.plan){
    renderWPTable(_wpCurrent.plan);
  }else{
    // ★ Tiger 2026-12-30 V0.7.2n：目标周尚无计划时【同步本地创建】并即时渲染（与 selectWP else 分支同语义，
    //   但不 await 云端——杜绝弱网/代理下 Supabase 挂起导致右侧空白；V0.7.2m 曾走 selectWP 仍受 await 阻塞）。
    //   链：createEmptyPlan → _autoCarryTasks（上周已提交小结才顺延未完成，内部自保存）→ saveWP → renderWPTable。
    var np=createEmptyPlan(year,targetMonth,targetWeek);
    _wpCurrent.plan=np;
    _autoCarryTasks(np,year,targetMonth,targetWeek);
    saveWP(year,targetMonth,targetWeek,np);
    renderWPTable(np);
  }
}

// V0.4.50: 同步月份触发器标签
function syncMonthLabel(){
  var mEl=document.getElementById('wpMonth');
  var lb=document.getElementById('wpMonthLabel');
  if(mEl&&lb)lb.textContent=mEl.options[mEl.selectedIndex]?mEl.options[mEl.selectedIndex].text:(mEl.value+'月');
}

// V0.4.50: 月份自定义下拉面板（替换原生select）
function toggleMonthDropdown(){
  var existing=document.getElementById('__wpMonthDD');
  if(existing){existing.remove();return;}
  var mEl=document.getElementById('wpMonth');
  var trig=document.getElementById('wpMonthTrigger');
  if(!mEl||!trig)return;
  // 创建下拉面板
  var dd=document.createElement('div');
  dd.id='__wpMonthDD';
  dd.className='wp-month-dropdown';
  dd.style.display='grid';
  for(var i=0;i<mEl.options.length;i++){
    (function(opt){
      var odiv=document.createElement('div');
      odiv.className='wp-month-opt'+(opt.selected?' active':'');
      odiv.textContent=opt.text;
      odiv.onclick=function(){
        mEl.value=opt.value;
        syncMonthLabel();
        dd.remove();
        onWPMonthChange();
      };
      dd.appendChild(odiv);
    })(mEl.options[i]);
  }
  document.body.appendChild(dd);
  var cr=trig.getBoundingClientRect();
  dd.style.left=cr.left+'px';
  dd.style.top=(cr.bottom+4)+'px';
  dd.style.width=Math.max(cr.width,140)+'px';
  // 点击外部关闭
  setTimeout(function(){
    document.addEventListener('click',function _c(e){
      if(!dd.contains(e.target)&&e.target!==trig&&!trig.contains(e.target)){
        dd.remove();document.removeEventListener('click',_c);
      }
    });
  },0);
}

// V0.4.52: 年度选择器自定义下拉面板（同月份方案）
function syncYearLabel(){
  var yEl=document.getElementById('wpYear');
  var lb=document.getElementById('wpYearLabel');
  if(yEl&&lb)lb.textContent=yEl.options[yEl.selectedIndex]?yEl.options[yEl.selectedIndex].text:(yEl.value+'年');
}
function toggleYearDropdown(){
  var existing=document.getElementById('__wpYearDD');
  if(existing){existing.remove();return;}
  var yEl=document.getElementById('wpYear');
  var trig=document.getElementById('wpYearTrigger');
  if(!yEl||!trig)return;
  initWPYearOptions();
  var dd=document.createElement('div');
  dd.id='__wpYearDD';
  dd.className='wp-year-dropdown';
  dd.style.display='block';
  for(var i=0;i<yEl.options.length;i++){
    (function(opt){
      var odiv=document.createElement('div');
      odiv.className='wp-year-opt'+(opt.selected?' active':'');
      odiv.textContent=opt.text;
      odiv.onclick=function(){
        yEl.value=opt.value;
        syncYearLabel();
        dd.remove();
        onWPYearChange();
      };
      dd.appendChild(odiv);
    })(yEl.options[i]);
  }
  document.body.appendChild(dd);
  var cr=trig.getBoundingClientRect();
  dd.style.left=cr.left+'px';
  dd.style.top=(cr.bottom+4)+'px';
  dd.style.width=Math.max(cr.width,120)+'px';
  setTimeout(function(){
    document.addEventListener('click',function _c(e){
      if(!dd.contains(e.target)&&e.target!==trig&&!trig.contains(e.target)){
        dd.remove();document.removeEventListener('click',_c);
      }
    });
  },0);
}

function onWPDeptMemberChange(val){
  // ★ V0.6.1fc: 从重急合并视图点部门成员 → 重置标记，进入该成员正常周行动项
  _wpViewingMergedUrgent=false;
  _wpViewingMergedIndirect=false;
  var v=val||'';
  if(!v){switchToMyWP();return;}
  if(!val){switchToMyWP();return;}
  _wpViewingSubordinate=null;
  _wpViewingDeptMember=v;
  _wpRevisionMode=false;
  _wpCurrent={year:null,month:null,week:null,plan:null};
  loadWPData();
  renderWPUserInfo();
  renderWPSubSelect();
  showWPEmpty();
  onWPMonthChange();
  // ★ V0.6.1dk: 与年周度网格的"当前周"一致
  var yEl=document.getElementById('wpYear');
  var mEl=document.getElementById('wpMonth');
  var autoY=yEl?parseInt(yEl.value):new Date().getFullYear();
  var autoM=mEl?parseInt(mEl.value):(new Date().getMonth()+1);
  var dmNow=new Date();
  var dmCurrISO=getCurrentISOWeek();
  var dmMapped=isoWeekToMonthWeek(dmCurrISO.week);
  if(dmCurrISO.year!==autoY) dmMapped={month:1,week:1};
  setTimeout(function(){ try{selectWP(autoY,dmMapped.month,dmMapped.week);}catch(e){console.warn('auto-selectWP after deptMember change failed:',e);} }, 100);
}

function renderWPPlanList(year,month){
  var list=document.getElementById('wpPlanList');
  if(!list)return;
  var html='';
  // ★ Tiger 2026-12-30 V0.7.2m：周次按钮数=该月实际周数（4/4/5 体系，5周月补「第五周」——
  //   此前硬编码4周，12月W5（绝对周52）成为当前周后无法从周次选择进入）
  var weekLabels=['第一周','第二周','第三周','第四周','第五周'];
  var WEEK_CNT=[4,4,5,4,4,5,4,4,5,4,4,5][month-1]||4;
  for(var w=1;w<=WEEK_CNT;w++){
    var plan=getWP(year,month,w);
    var active=(_wpCurrent&&_wpCurrent.year===year&&_wpCurrent.month===month&&_wpCurrent.week===w);
    var taskCount=plan?plan.tasks.filter(function(t){return t.work;}).length:0;
    // 删除入口统一收敛至周行动项页面工具栏，导航仅负责周次切换。
    html+='<div class="wp-sidebar-plan-item'+(active?' active':'')+'" onclick="selectWP('+year+','+month+','+w+')"><div class="week-label">'+weekLabels[w-1]+'</div><div class="task-count">('+taskCount+')</div></div>';
  }
  list.innerHTML=html;
  // ★ V0.4.91s: 同步渲染全年周度导航网格
  renderWPYearGrid(year);
}

// ★ V0.4.91s: 全年53周快速导航网格
function _absWeek(y,m,w){
  var WEEKS=[4,4,5,4,4,5,4,4,5,4,4,5];
  var sum=0;
  for(var i=1;i<m;i++){sum+=WEEKS[i-1];}
  return sum+w;
}
function _fromAbsWeek(aw){
  var WEEKS=[4,4,5,4,4,5,4,4,5,4,4,5];
  // ★ V0.6.1fj: 处理第53周（年网格渲染53周，_fromAbsWeek必须能反向映射）
  if(aw>52)return{month:12,week:aw-47};
  if(aw<1)return{month:1,week:1};
  var month=1, week=aw;
  for(var i=0;i<12;i++){
    if(week<=WEEKS[i]){month=i+1;break;}
    week-=WEEKS[i];
  }
  return{month:month,week:week};
}

// ★ V0.5.8: 获取系统当前日期的ISO周数（用于年周度网格标识当前周）
function getISOWeek(date){
  var d=new Date(Date.UTC(date.getFullYear(),date.getMonth(),date.getDate()));
  d.setUTCDate(d.getUTCDate()+4-(d.getUTCDay()||7));
  var yearStart=new Date(Date.UTC(d.getUTCFullYear(),0,1));
  return Math.ceil(((d-yearStart)/86400000+1)/7);
}
function getCurrentISOWeek(){
  var d=new Date();
  var week=getISOWeek(d);
  var dayOfWeek = d.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  // ★ V0.7.1ct: 周日凌晨 12:00 后自动默认为新的一周
  // 周日(dayOfWeek=0)：当前周 = isoWeek（已进入新一周）
  // 周一~周六(dayOfWeek=1-6)：当前周 = isoWeek-1
  if (dayOfWeek === 0) {
    return {year: d.getFullYear(), week: week};
  }
  return {year: d.getFullYear(), week: Math.max(1, week-1)};
}

// ★ V0.5.21: 月份切换时自动定位到该月1日对应的ISO周
function getFirstDayISOWeek(year,month){
  return getISOWeek(new Date(year,month-1,1));
}
function isoWeekToMonthWeek(isoWeek){
  var WEEKS=[4,4,5,4,4,5,4,4,5,4,4,5];
  var month=1, week=isoWeek;
  for(var i=0;i<12;i++){
    if(week<=WEEKS[i]){month=i+1;break;}
    week-=WEEKS[i];
  }
  if(month>12){month=12;week=Math.min(week,4);}
  return{month:month,week:week};
}

function renderWPYearGrid(year){
  var grid=document.getElementById('wpYearGrid');
  if(!grid)return;grid.style.display='block';
  // 收集全年各周数据状态
  // ★ V0.7.2m：5周月的第5周（如12月W5）也纳入收集，避免年网格漏标 has-data
  var WEEKS_ARR=[4,4,5,4,4,5,4,4,5,4,4,5];
  var dataMap={};
  for(var m=1;m<=12;m++){
    for(var w=1;w<=WEEKS_ARR[m-1];w++){
      var p=getWP(year,m,w);
      if(p && p.tasks.some(function(t){return t.work;})) dataMap[_absWeek(year,m,w)]=true;
    }
  }
  // 当前选中的绝对周号
  var currAbs=null;
  if(_wpCurrent&&_wpCurrent.year===year) currAbs=_absWeek(year,_wpCurrent.month,_wpCurrent.week);
  // ★ V0.5.8: 系统当前周（基于真实日期）
  var nowInfo=getCurrentISOWeek();
  var sysWeek=(nowInfo.year===year)?nowInfo.week:null;
  // 构建网格
  var toggleIcon = _yearGridExpanded ? '▲' : '▼';
  // ★ V0.7.3d：收起动画放缓至 0.9s，配合滑开 3s 自动收起，开合更优雅
  var contentStyle = _yearGridExpanded ? 'transition:max-height 0.9s cubic-bezier(.25,.1,.25,1),opacity 0.9s cubic-bezier(.25,.1,.25,1);overflow:hidden' : 'transition:max-height 0.9s cubic-bezier(.25,.1,.25,1),opacity 0.9s cubic-bezier(.25,.1,.25,1);overflow:hidden;max-height:0;opacity:0';
  // ★ Tiger 2026-12-29：标题改为「年度周选择」（保留年份信息在年度选择器中）
  var html='<div class="wp-year-grid-title" onclick="toggleYearGrid()">年度周选择 <span id="wpYearGridToggle" style="font-size:13px;color:#D9D9D9;cursor:pointer">'+toggleIcon+'</span></div>';
  html+='<div id="wpYearGridContent" style="'+contentStyle+'">';
  html+='<div class="wp-year-grid-grid">';
  for(var i=1;i<=53;i++){
    var cls='wp-yg-cell';
    if(i===currAbs)cls+=' active';
    if(i===sysWeek)cls+=' current-week';
    if(dataMap[i])cls+=' has-data';
    // ★ V0.7.3d：周次格子去掉 title 弹窗提示（Tiger 判定无必要）
    html+='<div class="'+cls+'" data-aw="'+i+'">'+i+'</div>';
  }
  html+='</div>';
  html+='</div>';
  grid.innerHTML=html;
  _bindYearGridAutoCollapse();
  // 绑定点击事件
  setTimeout(function(){
    grid.querySelectorAll('.wp-yg-cell').forEach(function(cell){
      cell.onclick=function(){
        var aw=parseInt(cell.getAttribute('data-aw'));
        var mw=_fromAbsWeek(aw);
        // 切换月份下拉到目标月
        var mEl=document.getElementById('wpMonth');
        if(mEl){mEl.value=mw.month;syncMonthLabel();}
        selectWP(year,mw.month,mw.week);
      };
    });
  },10);
}

async function delWPFromSidebar(y,m,w){
  var p=getWP(y,m,w);
  var myName=(currentUser&&currentUser.name)||'';
  // ★ V0.6.1as: 删除安全机制——已提交/已锁定/已评价时禁止删除
  if(p && (p.submittedAt || p.summarySubmittedAt || (p.frozen && p.frozenBy && p.frozenBy !== myName) || p.bossEvaluated)){
    _showAlert('要删除本周行动项请先解除上级锁定或撤回提交周小结及周计划','⚠️ 无法删除',true);
    return;
  }
  var ok=await _showConfirm('确定删除 '+y+'年'+m+'月第'+w+'周的工作计划吗？\n\n此操作不可撤销。'+'\n\n—\n\n'+'Confirm deletion of Week '+w+', '+m+'/'+y+'?\n\nThis action cannot be undone.','注意 / Attention');
  if(!ok)return;
  deleteWP(y,m,w);
  if(_wpCurrent&&_wpCurrent.year===y&&_wpCurrent.month===m&&_wpCurrent.week===w){
    _wpCurrent={year:null,month:null,week:null,plan:null};
    showWPEmpty();
  }
  renderWPPlanList(y,m);
  renderWPUserInfo();
}

async function selectWP(y,m,w){
  _clearWPTooltips();
  // ★ V0.6.1dn: 退出合并视图时清理残留 DOM
  _wpViewingMergedUrgent=false;
  _wpViewingMergedIndirect=false;
  _wpCurrent.mergedTasks=null;
  var content=document.getElementById('wpContent');
  if(content){
    var oldInfo=content.querySelector('.wp-info-bar.merged-urgent');if(oldInfo)oldInfo.remove();
    var oldToolbar=content.querySelector('.wp-toolbar.merged-urgent');if(oldToolbar)oldToolbar.remove();
  }
  _wpCurrent={year:y,month:m,week:w,plan:null};
  // ★ V0.6.5h: 关键修复 — 等云端合并完成再渲染。
  // 此前 loadWPData 是 fire-and-forget 的 IIFE，导致 getWP() 拿到的是空 _wpData，
  // 立刻进入 else 分支创建空计划并 saveWP() 推上云端，覆盖上级（如 Tiger）在云端已有的编辑。
  // 例如：Tiger 在 钟雅洁 W31 加任务 → 钟雅洁首次打开 W31 → 空壳覆盖云端 → Tiger 的改动丢失。
  // ★ Tiger 2026-12-30 V0.7.2o：云端等待改「按需等待」——本地已有真实工作内容时立即渲染（0 延迟，
  //   解决 V0.7.2n 固定 2.5s 等待造成的「点击反应延迟严重」），云端合并在后台继续、seenNewer 时自动重渲染；
  //   仅当本地无计划或为空壳时才等云端（≤2.5s）——完整保留 V0.6.5h「空壳不得覆盖云端真内容」防覆盖语义
  //   （下属首次打开某周、本地空壳的场景仍先等云端再决定渲染/创建）。
  var _cloudP=loadWPData();
  var plan=getWP(y,m,w);
  var _localHasWork=!!(plan&&plan.tasks&&plan.tasks.some(function(t){return t.work&&String(t.work).trim();}));
  if(!_localHasWork){
    try{
      await Promise.race([_cloudP,new Promise(function(res){setTimeout(res,2500);})]);
    }catch(e){console.warn('[WP] loadWPData wait failed, fallback to local:',e);}
    plan=getWP(y,m,w);
  }
  // ★ 确定当前正在查看的用户名（自己 or 下属 or 分享查看）
  var correctName=_wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember||(currentUser&&currentUser.name)||'';
  // ★ 获取正在查看用户的正确部门/职位（自己 or 下属）
  var emp=getViewedUserEmp();
  var correctDept=emp?emp.dept:'';
  var correctPos=emp?emp.position:'';

  if(plan){
    // ★ 全面修复脏数据：name / dept / position 必须与当前查看用户一致
    var dirty=false;
    if(correctName && plan.name !== correctName){ plan.name = correctName; dirty=true; }
    if(correctDept && plan.dept !== correctDept){ plan.dept = correctDept; dirty=true; }
    if(correctPos && plan.position !== correctPos){ plan.position = correctPos; dirty=true; }
    if(_clearProblemPlaceholderData(plan))dirty=true;
    // 清理旧版保存流程误写进工作正文的来源标签，保留 carriedFrom 作为唯一来源元数据。
    if(_sanitizeCarriedTaskText(plan))dirty=true;
    // ★ V0.1.59: 确保至少1行（旧数据可能只有0行）
    while(plan.tasks.length<1){
      plan.tasks.push({seq:plan.tasks.length+1,work:'',goal:'',startDate:'',plannedDate:'',actualDate:'',estimatedHours:'',status:'',supporters:'',problems:'',problemType:'',needBoss:'',bossFeedback:'',aiSuggestion:''});
      dirty=true;
    }
    if(dirty) saveWP(y,m,w,plan);
    var collabPlanChanged=_ensureCollabTaskIds(plan);
    if(_stripLegacyCollabFields(plan))collabPlanChanged=true;
    if(collabPlanChanged){plan.updatedAt=new Date().toISOString();saveWP(y,m,w,plan);}
    // ★ V0.7.3d：顺带清洗状态字段累积 ●（渲染已剥除显示层，这里根治数据层，随计划选择逐步自愈）
    if(_stripStatusDots(plan)){plan.updatedAt=new Date().toISOString();saveWP(y,m,w,plan);}
    _wpCurrent.plan=plan;
    _loadCollabRequests();
    // ★ V0.5.55: 自动清理旧数据中错误设置的 bossEvaluated（有值但无 bossEvaluatedAt）
    if(plan.bossEvaluated && !plan.bossEvaluatedAt){
      plan.bossEvaluated=false;
      saveWP(y,m,w,plan);
    }
    _autoCarryTasks(plan,y,m,w); // ★ V0.1.87b: 已有计划也尝试顺延(防旧代码空壳+首次部署遗漏)
    _calcWeekScore(plan); // ★ V0.4.91b: 选择周计划时重新计算状态
    renderWPTable(plan);
  }else{
    // ★ 自动创建空白周计划并渲染表单（用户无需手动点「新建周计划」）
    var newPlan=createEmptyPlan(y,m,w);
    if(correctName) newPlan.name = correctName;
    if(correctDept) newPlan.dept = correctDept;
    if(correctPos) newPlan.position = correctPos;
    // ★ V0.6.4j: 审阅下属/分享/部门查看时，空白占位计划仅用于渲染——
    // 禁止写本地缓存、打 dirty 标记、推送云端，防止空壳遮蔽甚至覆盖对方真实计划。
    var _readOnlyView=!!(_wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember);
    if(!_readOnlyView){
      saveWP(y,m,w,newPlan);
      _autoCarryTasks(newPlan,y,m,w); // ★ V0.1.87: 从上周自动顺延未完成任务
    }
    _wpCurrent.plan=newPlan;
    // 接收方首次打开目标周会生成本地空白计划；仍须立即读取独立请求表，不能等待其先创建个人任务。
    _loadCollabRequests();
    renderWPTable(newPlan);
  }
  renderWPPlanList(y,m);
  renderWPUserInfo();
  // ★ V0.5.34: 选择周计划后同步刷新年周度网格高亮
  renderWPYearGrid(y);
}

// 「转入上周未结项」：以用户当前选定的目标周为准，复制其紧邻上一周的未完成任务。
// 该操作是用户主动发起的快捷录入，不能因当前日期或日历导航状态阻断新建、导入或编辑。
async function carryForwardLastWeek(){
  var today=new Date();
  var todayY=today.getFullYear(), todayM=today.getMonth()+1;
  var yEl=document.getElementById('wpYear'), mEl=document.getElementById('wpMonth');
  var selY=(_wpCurrent&&_wpCurrent.year)||(yEl?parseInt(yEl.value):todayY);
  var selM=(_wpCurrent&&_wpCurrent.month)||(mEl?parseInt(mEl.value):todayM);
  var selW=(_wpCurrent&&_wpCurrent.week)||1;

  // ★ 同步下拉框
  if(yEl)yEl.value=String(selY);syncYearLabel();
  if(mEl)mEl.value=String(selM);syncMonthLabel();

  var plan=getWP(selY,selM,selW);
  if(plan){
    _wpCurrent={year:selY,month:selM,week:selW,plan:plan};
    // 仅当本周确有已填写事项时才确认；默认空白行不应阻断新建周计划或一键转入。
    var existingTaskCount=(plan.tasks||[]).filter(function(task){return task&&task.work&&task.work.trim();}).length;
    if(existingTaskCount>0){
      var ok=await _showConfirm('本周已有 '+existingTaskCount+' 项行动项，是否仍然转入上周未结项？\n\n转入的事项将追加到现有列表末尾。','提示');
      if(!ok)return;
    }
  }else{
    plan=createEmptyPlan(selY,selM,selW);
    saveWP(selY,selM,selW,plan);
    _wpCurrent={year:selY,month:selM,week:selW,plan:plan};
  }
  var carriedCount=_autoCarryTasks(plan,selY,selM,selW,true);
  saveWP(selY,selM,selW,plan);
  renderWPPlanList(selY,selM);
  renderWPTable(plan);
  renderWPUserInfo();
  if(typeof renderWPYearGrid==='function')renderWPYearGrid(selY);
  if(carriedCount>0){
    showToast('✅ 已转入上周 '+carriedCount+' 项未结事项');
  }else{
    showToast('本周计划已就绪；上周没有可转入的未完成事项');
  }
}

// ★ V0.6.3b 保留原函数名作为 alias（向后兼容）
function createNewWP(){carryForwardLastWeek();}

function showWPEmpty(){
  if(_ppWeeklyRenderBlocked()){console.log('[PP Guard] showWPEmpty blocked in period mode');return;}
  var content=document.getElementById('wpContent');
  if(!content)return;
  var dd=document.getElementById('wpDefault');
  if(!dd)return;
  var tb=content.querySelector('#wpToolbar');
  var ta=content.querySelector('.wp-table-area');
  var ib=content.querySelector('.wp-info-bar');
  var sb=content.querySelector('.wp-summary-bar');
  var emp=content.querySelector('.wp-empty');
  if(tb)tb.remove();
  if(ta)ta.remove();
  if(ib)ib.remove();
  if(sb)sb.remove();
  if(emp)emp.remove();
  var sc=content.querySelector('.wp-scroll-area');if(sc)sc.remove();
  dd.style.display='flex';
}

// ★ V0.4.46: 状态彩色圆点渲染
// ★ Tiger 2026-12-30 V0.7.3g【状态术语迁移】：统一归一为已完成/进行中/延期交付/暂缓 / 搁置/未完成。
//   兼容旧值——按时完成/逾期完成/暂停中/未做、远古象形值（✓完成等）、前导 ● 字符，全部映射到新术语。
function _normWPStatus(s){
  var v=String(s||'').replace(/^[●\s]+/g,'');
  var map={'✓完成':'已完成','⚙推进中':'进行中','⏸暂停':'延期交付','❌未完成':'未完成',
    '按时完成':'已完成','逾期完成':'延期交付','暂停中':'暂缓 / 搁置','未做':'未完成'};
  return map[v]||v;
}

function _renderStatusDot(status){
  if(!status) return '';
  var s=_normWPStatus(status);
  var c=WP_STATUS_COLORS[s]||'#9ca3af';
  return '<span style="color:'+c+';font-size:10px;margin-right:4px">●</span>'+_h(s);
}

// ★ V0.7.3g：一次性清洗计划任务状态字段——剥除累积 ● + 旧术语归一为新术语（遇脏即写回，数据层自愈）
function _stripStatusDots(plan){
  var changed=false;
  (plan.tasks||[]).forEach(function(t){
    if(t&&typeof t.status==='string'&&t.status){
      var clean=_normWPStatus(t.status);
      if(clean!==t.status){t.status=clean;changed=true;}
    }
  });
  return changed;
}

function renderWPCellValue(plan, fieldKey, originalValue){
  // ★ V0.6.1cf: 修订红色文字已取消 — 上级修改内容后不再以红色标注
  if(plan._revisions&&plan._revisions[fieldKey]&&plan._revisions[fieldKey].value){
    return _h(plan._revisions[fieldKey].value);
  }
  return _h(originalValue||'');
}

function _renderWPPriorityValue(raw, rendered){
  if(!raw)return '';
  var cls=raw==='重要紧急'?'pri-urgent':raw==='重要不急'?'pri-important':raw==='日常紧急'?'pri-daily-urgent':'pri-daily-routine';
  return '<span class="wp-priority-tag '+cls+'"><span class="wp-priority-dot" aria-hidden="true"></span>'+rendered+'</span>';
}

// ★ Tiger 2026-12-30 V0.7.2o【根因修复】：补回 _hWork 定义——该函数原随旧 kpi.js 绩效考核模块定义，
// V0.7.2a（12-29深夜）删除旧 kpi.js 时一并丢失，renderWPTable 渲染含 work 的任务行时
// ReferenceError: _hWork is not defined → 整个周协同表格渲染中断、右侧全白（年/季/月不受影响）。
// 语义与原实现一致：转义 HTML + 压缩连续换行。
function _hWork(v){return _h((v==null?'':String(v)).replace(/\n{2,}/g,'\n'));}

// ★ Tiger 2026-12-30 V0.7.2p【根因修复·第二枚缺失符号】：补回 getCurrentEmployee / getViewedUserEmp 定义——
// 两函数同原随旧 kpi.js 绩效考核模块定义（见 .edgeone/assets/js/modules/kpi.js:132/145），V0.7.2a 删旧 kpi.js
// 时一并丢失。selectWP 在 renderWPTable 之前无保护调用 getViewedUserEmp()（本文件 line ~2351），
// ReferenceError 直接中断整个 selectWP → 右侧表格区域全白。V0.7.2o 只补了 renderWPTable 内的 _hWork，
// 没补到 selectWP 更早处的这枚，故线上症状未解。语义与原实现完全一致。
function getCurrentEmployee(){
  // currentUser 来自 USERS 对象，包含 name/role/dept/position
  var emp = currentUser || {};
  return {
    name: emp.name || '未知',
    dept: emp.dept || '未设置',
    position: emp.position || '未设置',
    supervisor: emp.supervisor || '',
    entryDate: emp.entryDate || ''
  };
}

// ★ 获取当前正在查看的用户（自己/直属下属/部门成员/分享查看），用于周计划模块
function getViewedUserEmp(){
  var targetName = _wpViewingShared || _wpViewingSubordinate || _wpViewingDeptMember || (currentUser&&currentUser.name) || '';
  if(!targetName) return getCurrentEmployee();
  // 先从 USERS 查找
  for(var uid in USERS){
    if(USERS.hasOwnProperty(uid) && USERS[uid].name === targetName){
      var u = USERS[uid];
      return {name: u.name || targetName, dept: u.dept || '', position: u.position || ''};
    }
  }
  // 再从 allEmployees 查找
  if(typeof allEmployees !== 'undefined'){
    for(var i=0; i<allEmployees.length; i++){
      if(allEmployees[i].name === targetName || allEmployees[i]['姓名'] === targetName){
        var e = allEmployees[i];
        return {name: targetName, dept: e.dept || e['部门'] || '', position: e.position || e['岗位'] || ''};
      }
    }
  }
  // 查不到就只返回名字
  return {name: targetName, dept: '', position: ''};
}

// ===== 渲染协同任务独立区域 =====
function _renderCollabTasksSection(plan){
  var weekId=_collabWeekId(plan.year,plan.month,plan.week);
  var planOwnerUid=_getWPPlanOwnerUid(plan);
  var isPlanOwner=!!(currentUser&&currentUser._uid&&currentUser._uid===planOwnerUid);
  var cacheKey=planOwnerUid+'|'+weekId;
  var viewState=_wpCollabViewState.key===cacheKey?_wpCollabViewState.status:'loading';
  var collabTasks=viewState==='ready'?_wpCollabRequests.filter(function(r){
    return r&&r.receiver_uid===planOwnerUid&&r.week_id===weekId&&!r.revoked_at&&r.status!=='revoked';
  }):[];
  var pendingCount=collabTasks.filter(function(r){return r.status==='pending';}).length;
  var html='<section id="collabTaskArea" class="wp-collab-panel" aria-label="任务协同">';
  html+='<div class="wp-collab-panel-head"><span class="wp-collab-panel-title"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>任务协同</span>';
  if(collabTasks.length)html+='<span class="wp-collab-panel-count">'+collabTasks.length+' 项'+(pendingCount?' · '+pendingCount+' 待响应':'')+'</span>';
  html+='</div>';
  if(viewState==='loading'){
    html+='<div class="wp-collab-state" role="status"><span class="wp-collab-state-dot"></span>正在同步协同任务…</div>';
  }else if(viewState==='error'){
    html+='<div class="wp-collab-state wp-collab-state--error" role="alert"><span>协同任务暂时无法加载</span><button type="button" onclick="_loadCollabRequests()">重新加载</button></div>';
  }else if(!collabTasks.length){
    html+='<div class="wp-collab-state wp-collab-state--empty"><span>暂无协同任务</span><small>同事发起的协同请求会在这里显示</small></div>';
  }else{
    html+='<div class="wp-collab-table-scroll"><table class="wp-collab-table"><thead><tr><th>序号</th><th>来自</th><th>协同工作内容</th><th>优先级</th><th>计划完成日期</th><th>协同状态</th><th>操作</th></tr></thead><tbody>';
    for(var i=0;i<collabTasks.length;i++){
      var ct=collabTasks[i],snapshot=ct.task_snapshot||{},pri=snapshot.goal||'';
      var priClass=pri==='重要紧急'?'urgent':pri==='重要不急'?'important':pri==='日常紧急'?'daily-urgent':'routine';
      var st=ct.status||'pending';if(['pending','accepted','rejected'].indexOf(st)<0)st='pending';
      var stText=st==='accepted'?'已接受':st==='rejected'?'已拒绝':'待响应';
      html+='<tr><td>'+(i+1)+'</td><td><span class="wp-collab-owner">'+_h(ct.owner_name||'')+'</span></td><td class="wp-collab-work">'+_h(snapshot.work||'(无任务描述)')+'</td><td>'+(pri?'<span class="wp-collab-priority wp-collab-priority--'+priClass+'">'+_h(pri)+'</span>':'')+'</td><td class="wp-collab-date">'+_h(snapshot.plannedDate||'')+'</td><td><span class="wp-collab-status-badge wp-collab-status--'+st+'" data-status="'+st+'">'+stText+'</span></td><td><div class="wp-collab-actions">';
      if(isPlanOwner){
        if(st==='accepted'||st==='rejected')html+='<button type="button" class="wp-collab-action" onclick="_collabRespond(this)" data-request-id="'+_h(ct.request_id)+'" data-request-version="'+_h(ct.updated_at||'')+'" data-status="pending">'+(st==='accepted'?'撤销接受':'重新考虑')+'</button>';
        else html+='<button type="button" class="wp-collab-action wp-collab-action--accept" onclick="_collabRespond(this)" data-request-id="'+_h(ct.request_id)+'" data-request-version="'+_h(ct.updated_at||'')+'" data-status="accepted">接受</button><button type="button" class="wp-collab-action wp-collab-action--reject" onclick="_collabRespond(this)" data-request-id="'+_h(ct.request_id)+'" data-request-version="'+_h(ct.updated_at||'')+'" data-status="rejected">拒绝</button>';
      }else html+='<span class="wp-collab-readonly">审阅中</span>';
      html+='</div></td></tr>';
    }
    html+='</tbody></table></div>';
  }
  return html+'</section>';
}

// ===== 协同任务系统（第2步：发起方写入 + 接收方读取）=====

// ★ V0.6.1.j84: 通用占位符文字清洗 — 仅清洗"协同人"chip 编辑器污染的 UI 文字
// 之前 j83 包含"无"导致误伤真实数据（如"无资源"→"资源"），已撤掉
var WP_PLACEHOLDER_TEXT = /协同人|⏳|待响应|已接受|已拒绝|✅|❌/gi;
function _cleanPlaceholderText(val){
  if(!val)return '';
  return String(val).replace(WP_PLACEHOLDER_TEXT,'').replace(/^[,，;；、\s]+|[,，;；、\s]+$/g,'').trim();
}

// “填写”是问题列的默认提示，不是用户输入。仅精确匹配时才清空，避免误伤真实内容。
function _normalizeProblemPlaceholder(val){
  return typeof val==='string'&&val.trim()==='填写'?'':val;
}
function _clearProblemPlaceholderData(plan){
  if(!plan||!Array.isArray(plan.tasks))return false;
  var changed=false;
  for(var i=0;i<plan.tasks.length;i++){
    var task=plan.tasks[i];
    if(task&&typeof task.problems==='string'&&task.problems.trim()==='填写'){
      task.problems='';
      changed=true;
    }
    var fieldKey='tasks.'+i+'.problems';
    if(plan._revisions&&plan._revisions[fieldKey]&&typeof plan._revisions[fieldKey].value==='string'&&plan._revisions[fieldKey].value.trim()==='填写'){
      delete plan._revisions[fieldKey];
      changed=true;
    }
  }
  return changed;
}

// 协同人字段只能保存姓名列表，绝不能混入 UI 状态徽章文字（如“尤亚君待响应”）。
// 该类污染会使姓名无法匹配账号，继而把仍有效的协同请求错误撤回。
function _normalizeSupporterName(value){
  var name=String(value||'').trim();
  // 仅移除末尾的协同状态，避免误伤姓名或真实工作内容。
  name=name.replace(/\s*(?:⏳|✅|❌)?\s*(?:待响应|已接受|已拒绝)\s*$/g,'').trim();
  // 空白任务行的“协同人”只是输入占位文字，不是员工姓名，绝不能进入账号校验。
  if(name==='协同人')return '';
  return name;
}
function _normalizeSupportersValue(value){
  if(!value)return '';
  var parts=String(value).split(/[,，;；、]+/).map(function(part){return _normalizeSupporterName(part);}).filter(Boolean);
  var seen={}, result=[];
  for(var i=0;i<parts.length;i++){
    if(!seen[parts[i]]){seen[parts[i]]=true;result.push(parts[i]);}
  }
  return result.join(',');
}
function _supporterAccountsByName(name){
  var matches=[];
  if(typeof USERS==='undefined')return matches;
  for(var uid in USERS){
    if(USERS[uid]&&USERS[uid].name===name)matches.push({uid:uid,name:name,dept:USERS[uid].dept||USERS[uid]._dept||''});
  }
  return matches;
}
// 解析 supporters 字符串为结构化数组；未知或重名账号绝不静默映射到第一位员工。
function _parseSupporters(s){
  if(!s)return [];
  if(Array.isArray(s))return s;
  var parts=_normalizeSupportersValue(s).split(',').map(function(p){return p.trim();}).filter(Boolean);
  var result=[];
  for(var i=0;i<parts.length;i++){
    var p=parts[i],matches=_supporterAccountsByName(p);
    result.push({uid:matches.length===1?matches[0].uid:'',name:p,dept:matches.length===1?matches[0].dept:'',status:'pending',ambiguous:matches.length>1,accountCount:matches.length});
  }
  return result;
}

// 旧嵌套状态渲染，仅保留用于历史代码比对；运行时使用后面的独立请求表实现。
function _legacyRenderSupportersCell(plan,taskIndex,rawSupporters){
  // ★ V0.3.71: 优先使用上级修订值（如有）
  var fieldKey='tasks.'+taskIndex+'.supporters';
  var displayVal=rawSupporters;
  if(plan._revisions&&plan._revisions[fieldKey]&&plan._revisions[fieldKey].value){
    displayVal=plan._revisions[fieldKey].value;
  }
  // ★ j83: 使用通用清洗函数，去除历史脏数据中保存的占位符文字
  displayVal=_cleanPlaceholderText(displayVal);
  if(!displayVal)return '<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">协同人</span>';
  var sups=_parseSupporters(displayVal);
  if(sups.length===0)return '<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">协同人</span>';
  // 检查是否有协同状态信息
  var hasStatuses=plan._collab_statuses&&Object.keys(plan._collab_statuses).length>0;
  // ★ V0.6.1cf: 修订红色文字已取消
  var revPrefix='';
  if(plan._revisions&&plan._revisions[fieldKey]&&plan._revisions[fieldKey].value){
    var rev=plan._revisions[fieldKey];
    revPrefix='<span title="原值：'+_h(rawSupporters||'')+'&#10;修订人：'+_h(rev.by||'')+'&#10;时间：'+_h(rev.at||'')+'">';
  }
  var revSuffix=revPrefix?'</span>':'';
  // ★ V0.3.118: 始终显示协同状态徽章（无状态数据时默认"待响应"）
  var html='<div style="display:flex;flex-direction:column;gap:2px;width:100%">';
  for(var i=0;i<sups.length;i++){
    var s=sups[i];
    var st='pending';
    if(hasStatuses){
      var statusKey=taskIndex+'_'+s.uid;
      st=plan._collab_statuses[statusKey]||'pending';
    }
    var badgeColor='',badgeIcon='',badgeText='';
    if(st==='accepted'){badgeColor='#16a34a';badgeIcon='✅';badgeText='已接受';}
    else if(st==='rejected'){badgeColor='#dc2626';badgeIcon='❌';badgeText='已拒绝';}
    else{badgeColor='#9ca3af';badgeIcon='⏳';badgeText='待响应';}
    // ★ V0.6.1.gn: 姓名左对齐 + 徽章右对齐（flex space-between）
    html+='<div style="display:flex;align-items:center;justify-content:space-between;gap:4px">';
    html+='<span style="font-weight:500;text-align:left">'+_h(s.name)+'</span>';
    html+='<span style="font-size:9px;padding:1px 5px;border-radius:2px;background:'+badgeColor+';color:#fff;font-weight:600;line-height:1.4;white-space:nowrap">'+badgeIcon+' '+badgeText+'</span>';
    html+='</div>';
  }
  html+='</div>';
  return revPrefix+html+revSuffix;
}

// 获取员工档案库（allEmployees 优先，兜底 __PRELOADED_EMPLOYEES__）
function _getEmpDB(){
  if(typeof allEmployees!=='undefined'&&allEmployees&&allEmployees.length>0)return allEmployees;
  if(window.__PRELOADED_EMPLOYEES__&&window.__PRELOADED_EMPLOYEES__.length>0)return window.__PRELOADED_EMPLOYEES__;
  return [];
}

// ★ V0.7.1en: 按姓名判定是否已离职（保守规则：花名册查得到且明确"已离职"/有离职日期 → true；查不到 → false 不隐藏）
function _isResignedByName(name){
  if(!name)return false;
  try{
    var emps=_getEmpDB();
    for(var i=0;i<emps.length;i++){
      var e=emps[i];
      if(!e)continue;
      var n=e.name||e['姓名'];
      if(n===name){
        if(typeof isResigned==='function')return isResigned(e);
        return !!e.resignDate||e.status==='已离职';
      }
    }
  }catch(err){}
  return false;
}

// ★ V0.6.1.gj: 刷新协同人 datalist — 从 allEmployees 动态生成立即可用
function _refreshEmpDatalist(){
  var dl=document.getElementById('empDatalist');
  if(!dl){
    dl=document.createElement('datalist');
    dl.id='empDatalist';
    document.body.appendChild(dl);
  }
  var emps=_getEmpDB();
  if(emps.length===0)return;
  var names=[]; var seen={};
  for(var i=0;i<emps.length;i++){
    var n=emps[i].name||emps[i]['姓名'];
    if(n&&!seen[n]){seen[n]=true;names.push(n);}
  }
  dl.innerHTML=names.map(function(n){return '<option value="'+_h(n)+'">';}).join('');
  console.log('[V0.6.1.gj] empDatalist refreshed: '+names.length+' names');
}

// 生成协同任务的唯一 ID
function _collabReqId(fromUid,weekId,taskSeq,supporterUid){
  return fromUid+'_'+weekId+'_'+taskSeq+'_'+supporterUid;
}

// 生成 week_id（与 makeWPId 格式一致）
function _collabWeekId(year,month,week){return year+'-'+('0'+month).slice(-2)+'-W'+week;}

// ★ 核心函数：发起方保存周计划后，只把含协同人的那一条任务同步到接收方的 collab_tasks[]
// 关键修复：绝不复制整个周计划，只追加一条协同任务到 collab_tasks[]
async function _legacySyncCollabTasks(plan,fromName,year,month,week){
  if(!plan||!plan.tasks||typeof supabase==='undefined'||!supabase)return;
  var weekId=_collabWeekId(year,month,week);
  var fromUid=(currentUser&&currentUser._uid)||fromName;
  var fromDept=(currentUser&&currentUser._dept)||'';
  console.log('[Collab] 开始同步协同任务 from='+fromName+' week='+weekId);

  // 收集当前所有有效的协同请求 ID（用于清理已撤回的）
  var activeReqIds={};

  for(var i=0;i<plan.tasks.length;i++){
    var t=plan.tasks[i];
    if(!t.supporters)continue;
    var sups=_parseSupporters(t.supporters);
    for(var j=0;j<sups.length;j++){
      var s=sups[j];
      // ★ 严格检查：s.uid 必须非空，否则跳过（防止 PostgREST 忽略空值返回全表）
      if(!s.uid||s.uid===fromUid){
        console.log('[Collab] 跳过协同人:',s.name,'(uid为空或为自己)');
        continue;
      }

      var reqId=_collabReqId(fromUid,weekId,i,s.uid);
      activeReqIds[reqId]=true;

      try{
        // ★ 读取接收方的周计划 - 同时查 username 字段用于验证
        var resp=await supabase.from(SUPABASE_WP_TABLE)
          .select('username,week_id,plan_data')
          .eq('username',s.uid)
          .eq('week_id',weekId)
          .limit(1);

        var receiverPlan=null;
        var receiverExists=false;
        if(resp.data&&resp.data.length>0){
          // ★ 验证返回的 username 确实等于 s.uid（防止 PostgREST 空值问题）
          if(resp.data[0].username!==s.uid){
            console.warn('[Collab] username 不匹配! 期望:'+s.uid+' 实际:'+resp.data[0].username+'，跳过');
            continue;
          }
          receiverPlan=resp.data[0].plan_data;
          receiverExists=true;
        }

        // ★ 如果接收方没有这一周的周计划，新建一个空壳（tasks 必须为空数组！）
        if(!receiverPlan||!receiverPlan.tasks||!Array.isArray(receiverPlan.tasks)){
          receiverPlan={
            year:year,
            month:month,
            week:week,
            name:s.name,
            dept:s.dept||'',
            tasks:[],          // ★ 必须空数组，绝不引用发起方的 tasks！
            collab_tasks:[],
            aiAnalysis:'',weekSummary:'',
            createdAt:new Date().toISOString(),
            updatedAt:new Date().toISOString()
          };
          console.log('[Collab] 为 '+s.name+' 自动新建空壳周计划 '+weekId+' (tasks为空)');
        }

        // 确保 collab_tasks 数组存在
        if(!receiverPlan.collab_tasks||!Array.isArray(receiverPlan.collab_tasks)){
          receiverPlan.collab_tasks=[];
        }

        // ★ 查找是否已有此协同任务（按 reqId 匹配）
        var foundIdx=-1;
        for(var k=0;k<receiverPlan.collab_tasks.length;k++){
          if(receiverPlan.collab_tasks[k].collab_req_id===reqId){foundIdx=k;break;}
        }

        // ★ 只构造这一条协同任务（绝不复制整个周计划）
        var collabTask={
          collab_req_id:reqId,
          collab_from_uid:fromUid,
          collab_from:fromName,
          collab_from_dept:fromDept,
          collab_owner_task_seq:i,
          collab_week_id:weekId,
          work:t.work||'',
          goal:t.goal||'',
          plannedDate:t.plannedDate||'',
          actualDate:'',
          status:'pending'
        };

        if(foundIdx>=0){
          // 更新任务内容，但保留接收方已填写的 actualDate 和响应 status
          var existing=receiverPlan.collab_tasks[foundIdx];
          collabTask.actualDate=existing.actualDate||'';
          collabTask.status=existing.status||'pending';
          receiverPlan.collab_tasks[foundIdx]=collabTask;
          console.log('[Collab] 更新 '+s.name+' 的协同任务 (reqId='+reqId+')');
        }else{
          receiverPlan.collab_tasks.push(collabTask);
          console.log('[Collab] 追加1条协同任务到 '+s.name+' 的 '+weekId+' (reqId='+reqId+')');
        }

        // ★ 保存回 Supabase - 只更新这一个周计划
        receiverPlan.updatedAt=new Date().toISOString();
        var upsertResult=await supabase.from(SUPABASE_WP_TABLE)
          .upsert([{username:s.uid,week_id:weekId,plan_data:receiverPlan,updated_at:new Date().toISOString()}],{onConflict:'username,week_id'});

        if(upsertResult.error){
          console.error('[Collab] 保存到 '+s.name+' 失败:',upsertResult.error.message);
        }else{
          console.log('[Collab] ✅ 成功保存协同任务到 '+s.name+' 的 '+weekId);
        }
      }catch(e){
        console.warn('[Collab] syncCollab for',s.name,'failed',e.message);
      }
    }
  }

  // 清理已撤回的协同任务：扫描本周所有接收计划，而非只扫描当前仍在 supporters 里的员工。
  // 否则 A 删除 B 这个协同人后，B 不再出现在当前名单中，旧协同任务就永远无法被清理。
  try{
    var cleanupResp=await supabase.from(SUPABASE_WP_TABLE).select('username,plan_data').eq('week_id',weekId);
    if(cleanupResp.error)throw cleanupResp.error;
    for(var i2=0;i2<(cleanupResp.data||[]).length;i2++){
      var cleanupRow=cleanupResp.data[i2], rp=cleanupRow.plan_data;
      if(!rp||!Array.isArray(rp.collab_tasks))continue;
      var beforeCount=rp.collab_tasks.length;
      rp.collab_tasks=rp.collab_tasks.filter(function(ct){
        return !(ct&&ct.collab_from_uid===fromUid&&ct.collab_req_id&&!activeReqIds[ct.collab_req_id]);
      });
      if(rp.collab_tasks.length===beforeCount)continue;
      rp.updatedAt=new Date().toISOString();
      var cleanupSave=await supabase.from(SUPABASE_WP_TABLE)
        .upsert([{username:cleanupRow.username,week_id:weekId,plan_data:rp,updated_at:rp.updatedAt}],{onConflict:'username,week_id'});
      if(cleanupSave.error)throw cleanupSave.error;
      console.log('[Collab] 已清理 '+(beforeCount-rp.collab_tasks.length)+' 条撤回协同任务，接收方='+cleanupRow.username);
    }
  }catch(e){
    console.warn('[Collab] 清理撤回协同任务失败:',e.message);
  }
  // ★ 初始化发起方自己的 _collab_statuses（在 Supabase 中），供接收方响应时回写
  try{
    var initResp=await supabase.from(SUPABASE_WP_TABLE)
      .select('plan_data')
      .eq('username',fromUid)
      .eq('week_id',weekId)
      .limit(1);
    if(initResp.data&&initResp.data.length>0){
      var initPlan=initResp.data[0].plan_data;
      if(!initPlan._collab_statuses){initPlan._collab_statuses={};}
      var initChanged=false;
      for(var i3=0;i3<plan.tasks.length;i3++){
        var t3=plan.tasks[i3];
        if(!t3.supporters)continue;
        var sups3=_parseSupporters(t3.supporters);
        for(var j3=0;j3<sups3.length;j3++){
          var s3=sups3[j3];
          if(!s3.uid||s3.uid===fromUid)continue;
          var statusKey=i3+'_'+s3.uid;
          if(!initPlan._collab_statuses.hasOwnProperty(statusKey)){
            initPlan._collab_statuses[statusKey]='pending';
            initChanged=true;
          }
        }
      }
      // 清理已不存在的协同人状态
      var activeKeys={};
      for(var i4=0;i4<plan.tasks.length;i4++){
        var t4=plan.tasks[i4];
        if(!t4.supporters)continue;
        var sups4=_parseSupporters(t4.supporters);
        for(var j4=0;j4<sups4.length;j4++){
          var s4=sups4[j4];
          if(!s4.uid||s4.uid===fromUid)continue;
          activeKeys[i4+'_'+s4.uid]=true;
        }
      }
      for(var key in initPlan._collab_statuses){
        if(!activeKeys[key]){delete initPlan._collab_statuses[key];initChanged=true;}
      }
      if(initChanged){
        initPlan.updatedAt=new Date().toISOString();
        await supabase.from(SUPABASE_WP_TABLE)
          .upsert([{username:fromUid,week_id:weekId,plan_data:initPlan,updated_at:new Date().toISOString()}],{onConflict:'username,week_id'});
        console.log('[Collab] 已初始化发起方 _collab_statuses ('+Object.keys(initPlan._collab_statuses).length+' 条)');
      }
    }
  }catch(e){console.warn('[Collab] 初始化 _collab_statuses 失败',e.message);}
  console.log('[Collab] 同步完成，共处理 '+Object.keys(activeReqIds).length+' 个有效协同请求');
}

// 协同响应 wrapper（第2步：更新本地 + 第3步：回写发起方 Supabase）
async function _legacyCollabRespond(btn){
  var parts=(btn.getAttribute('data-args')||'').split('|');
  if(parts.length<3)return;
  var fromUid=parts[0];
  var reqId=parts[1];
  var newStatus=btn.getAttribute('data-status')||'pending';

  if(!_wpCurrent||!_wpCurrent.plan){
    showToast('⚠️ 未找到周计划数据,请稍后再试');
    return;
  }
  if(!_wpCurrent.plan.collab_tasks||!Array.isArray(_wpCurrent.plan.collab_tasks)){
    // ★ 极端边界:collab_tasks 数组被破坏时尝试初始化
    _wpCurrent.plan.collab_tasks=[];
  }
  // ★ V0.6.1.kc: 用 reqId 查找任务,不再依赖 index(防多设备同步后数组顺序变化导致点不到)
  var ct=null;
  var realIdx=-1;
  for(var k=0;k<_wpCurrent.plan.collab_tasks.length;k++){
    if(_wpCurrent.plan.collab_tasks[k]&&_wpCurrent.plan.collab_tasks[k].collab_req_id===reqId){
      ct=_wpCurrent.plan.collab_tasks[k];
      realIdx=k;
      break;
    }
  }
  if(!ct){
    showToast('⚠️ 协同任务不匹配(reqId='+reqId+'),已尝试重新加载...');
    // ★ 自愈:数据被外部清空,主动拉云端最新
    setTimeout(function(){try{loadWPData();}catch(e){}},500);
    return;
  }
  // 更新本地状态
  ct.status=newStatus;
  _wpCurrent.plan.collab_tasks[realIdx]=ct;
  // 保存到 localStorage
  try{saveWPData();}catch(e){console.warn('[Collab] saveWPData failed',e);}
  // 刷新表格（协同区域会重新渲染）
  renderWPTable(_wpCurrent.plan);
  // 提示
  if(newStatus==='accepted')showToast('✅ 已接受协同任务');
  else if(newStatus==='rejected')showToast('❌ 已拒绝协同任务');
  else showToast('⏸ 已标记待定');
  console.log('[Collab] 响应协同任务 reqId='+reqId+' status='+newStatus);

  // ★ 第3步：同步响应状态到 Supabase（发起方加载时自动读取）
  _legacyCollabRespondSyncToCloud(ct,newStatus,fromUid,reqId).catch(function(e){
    console.warn('[Collab] 云端响应同步失败',e.message);
  });
}

// ★ 第3步实现：接收方响应 → 保存到 Supabase → 回写发起方 plan 的 _collab_statuses
async function _legacyCollabRespondSyncToCloud(ct,newStatus,fromUid,reqId){
  if(typeof supabase==='undefined'||!supabase)return;
  var now=new Date().toISOString();
  var myUid=(currentUser&&currentUser._uid)||getCurrentEmployee().name;

  // ① 保存接收方（自己）的周计划到 Supabase
  if(_wpCurrent&&_wpCurrent.plan){
    var wpId=_collabWeekId(_wpCurrent.year,_wpCurrent.month||(new Date().getMonth()+1),_wpCurrent.week||1);
    _wpCurrent.plan.updatedAt=now;
    var selfResult=await supabase.from(SUPABASE_WP_TABLE)
      .upsert([{username:myUid,week_id:wpId,plan_data:_wpCurrent.plan,updated_at:now}],{onConflict:'username,week_id'});
    if(selfResult.error){
      console.error('[Collab] 保存自身周计划失败:',selfResult.error.message);
    }else{
      console.log('[Collab] ✅ 自身周计划已同步到 Supabase');
    }
  }

  // ② 更新发起方的 _collab_statuses（在发起方 plan_data 中）
  //    key 格式: taskSeq_supporterUid → status
  var ownerTaskSeq=ct.collab_owner_task_seq;
  var weekId=ct.collab_week_id||reqId.split('_')[1]||'';
  if(!weekId||!fromUid||ownerTaskSeq===undefined){
    console.warn('[Collab] 缺少回写信息: weekId='+weekId+' fromUid='+fromUid+' taskSeq='+ownerTaskSeq);
    return;
  }

  try{
    // 读取发起方的周计划
    var initResp=await supabase.from(SUPABASE_WP_TABLE)
      .select('plan_data')
      .eq('username',fromUid)
      .eq('week_id',weekId)
      .limit(1);

    if(!initResp.data||initResp.data.length===0){
      console.log('[Collab] 发起方周计划不存在，跳过回写');
      return;
    }
    var initPlan=initResp.data[0].plan_data;
    if(!initPlan){return;}

    // 确保 _collab_statuses 存在
    if(!initPlan._collab_statuses){initPlan._collab_statuses={};}
    var statusKey=ownerTaskSeq+'_'+myUid;
    initPlan._collab_statuses[statusKey]=newStatus;
    initPlan.updatedAt=now;

    // 写回发起方的 Supabase
    var updateResult=await supabase.from(SUPABASE_WP_TABLE)
      .upsert([{username:fromUid,week_id:weekId,plan_data:initPlan,updated_at:now}],{onConflict:'username,week_id'});

    if(updateResult.error){
      console.error('[Collab] 回写发起方失败:',updateResult.error.message);
    }else{
      console.log('[Collab] ✅ 已回写发起方 '+fromUid+' 的 _collab_statuses['+statusKey+']='+newStatus);
    }
  }catch(e){
    console.warn('[Collab] 回写发起方异常:',e.message);
  }
}

// ===== V0.6.4: 独立协同请求模型 =====
// 运行时只以 hwm_collab_requests 为准；旧 collab_tasks/_collab_statuses 仅由 SQL 迁移和保存清理。
function _collabTable(){return window.SUPABASE_COLLAB_TABLE||'hwm_collab_requests';}
function _collabNow(){return new Date().toISOString();}
function _collabNewTaskId(){return 'task_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8);}
function _ensureCollabTaskIds(plan){
  if(!plan||!Array.isArray(plan.tasks))return false;
  var changed=false;
  for(var i=0;i<plan.tasks.length;i++){
    var task=plan.tasks[i];
    if(!task||task.collab_from)continue;
    if(!task.task_id){task.task_id=_collabNewTaskId();changed=true;}
    // 兼容并修复旧渲染回写造成的“姓名+状态”脏值，保证同步器始终能映射到真实账号。
    var normalizedSupporters=_normalizeSupportersValue(task.supporters);
    if((task.supporters||'')!==normalizedSupporters){task.supporters=normalizedSupporters;changed=true;}
  }
  return changed;
}
function _collabRequestId(ownerUid,weekId,taskId,receiverUid){return ownerUid+'|'+weekId+'|'+taskId+'|'+receiverUid;}
function _collabSnapshot(task){return {work:task.work||'',goal:task.goal||'',startDate:task.startDate||'',plannedDate:task.plannedDate||''};}
function _collabStatusFor(ownerUid,weekId,taskId,receiverUid){
  for(var i=0;i<_wpCollabRequests.length;i++){
    var r=_wpCollabRequests[i];
    if(r&&r.owner_uid===ownerUid&&r.week_id===weekId&&r.owner_task_id===taskId&&r.receiver_uid===receiverUid&&!r.revoked_at&&r.status!=='revoked')return r.status||'pending';
  }
  return 'pending';
}
function _stripLegacyCollabFields(plan){
  if(!plan)return false;
  var changed=false;
  if(Object.prototype.hasOwnProperty.call(plan,'collab_tasks')){delete plan.collab_tasks;changed=true;}
  if(Object.prototype.hasOwnProperty.call(plan,'_collab_statuses')){delete plan._collab_statuses;changed=true;}
  return changed;
}
async function _loadCollabRequests(){
  var plan=_wpCurrent&&_wpCurrent.plan;
  var planOwnerUid=_getWPPlanOwnerUid(plan);
  if(!plan||!planOwnerUid||typeof supabase==='undefined'||!supabase||!supabase.from)return;
  var weekId=_collabWeekId(plan.year,plan.month,plan.week), gen=++_wpCollabLoadGeneration;
  var cacheKey=planOwnerUid+'|'+weekId;
  var showLoading=_wpCollabCacheKey!==cacheKey||_wpCollabViewState.status==='error'||_wpCollabViewState.status==='idle';
  if(showLoading){
    _wpCollabViewState={key:cacheKey,status:'loading',message:''};
    if(_wpCurrent&&_wpCurrent.plan===plan)_renderWPTableSafely(plan);
  }
  try{
    // 只查询当前计划归属人的接收记录；本人视图另查自己的发起记录，避免拉取全公司同周数据。
    var inboundPromise=supabase.from(_collabTable()).select('*').eq('week_id',weekId).eq('receiver_uid',planOwnerUid).order('updated_at',{ascending:false});
    var isOwner=!!(currentUser&&currentUser._uid===planOwnerUid);
    var outboundPromise=isOwner?supabase.from(_collabTable()).select('*').eq('week_id',weekId).eq('owner_uid',planOwnerUid).order('updated_at',{ascending:false}):Promise.resolve({data:[],error:null});
    var responses=await Promise.all([inboundPromise,outboundPromise]);
    if(responses[0].error)throw responses[0].error;
    if(responses[1].error)throw responses[1].error;
    if(gen!==_wpCollabLoadGeneration)return;
    var unique={};
    (responses[0].data||[]).concat(responses[1].data||[]).forEach(function(r){if(r&&r.request_id)unique[r.request_id]=r;});
    _wpCollabRequests=Object.keys(unique).map(function(id){return unique[id];});
    _wpCollabCacheKey=cacheKey;
    _wpCollabViewState={key:cacheKey,status:'ready',message:''};
    if(_wpCurrent&&_wpCurrent.plan===plan)_renderWPTableSafely(plan);
  }catch(e){
    if(gen!==_wpCollabLoadGeneration)return;
    _wpCollabRequests=[];
    _wpCollabCacheKey=cacheKey;
    _wpCollabViewState={key:cacheKey,status:'error',message:e.message||'网络异常'};
    if(_wpCurrent&&_wpCurrent.plan===plan)_renderWPTableSafely(plan);
    console.warn('[Collab] 独立请求表读取失败:',e.message);
  }
}
function _startCollabRealtime(){
  if(typeof supabase==='undefined'||!supabase||!supabase.channel)return;
  if(!_wpCollabRealtimeChannel){
    try{
      _wpCollabRealtimeChannel=supabase.channel('hwm-collab-requests-live')
        .on('postgres_changes',{event:'*',schema:'public',table:_collabTable()},function(){_loadCollabRequests();})
        .subscribe(function(status){_wpCollabRealtimeStatus=String(status||'unknown');});
    }catch(e){_wpCollabRealtimeStatus='error';console.warn('[Collab] Realtime 启动失败:',e.message);}
  }
  if(!_wpCollabPollTimer){
    _wpCollabPollTimer=setInterval(function(){if(_wpCurrent&&_wpCurrent.plan)_loadCollabRequests();},30000);
  }
  if(!_wpCollabFocusBound&&typeof document!=='undefined'){
    _wpCollabFocusBound=true;
    document.addEventListener('visibilitychange',function(){if(!document.hidden&&_wpCurrent&&_wpCurrent.plan)_loadCollabRequests();});
    window.addEventListener('focus',function(){if(_wpCurrent&&_wpCurrent.plan)_loadCollabRequests();});
  }
  _resumeCollabOutbox();
}
async function _revokeCollabRequestsFromSource(fromUid,weekId){
  if(!fromUid||!weekId||typeof supabase==='undefined'||!supabase||!supabase.from)return;
  var now=_collabNow();
  var r=await supabase.from(_collabTable()).update({status:'revoked',revoked_at:now,updated_at:now}).eq('owner_uid',fromUid).eq('week_id',weekId).is('revoked_at',null);
  if(r.error)throw r.error;
}
function _collabOutboxKey(ownerUid,weekId){return 'hwm_collab_outbox_'+ownerUid+'_'+weekId;}
function _collabDelay(ms){return new Promise(function(resolve){setTimeout(resolve,ms);});}
function _collabSnapshotDiffers(oldRow,task){
  var before=oldRow&&oldRow.task_snapshot||{},after=_collabSnapshot(task);
  return before.work!==after.work||before.goal!==after.goal||before.startDate!==after.startDate||before.plannedDate!==after.plannedDate;
}
function _scheduleCollabOutboxRetry(){
  if(_wpCollabOutboxTimer)return;
  _wpCollabOutboxTimer=setTimeout(function(){_wpCollabOutboxTimer=null;_resumeCollabOutbox();},60000);
}
async function _syncCollabTasksWithRetry(plan,fromName,year,month,week,ownerUidHint,options){
  if(!plan||!Array.isArray(plan.tasks))return false;
  var ownerUid=ownerUidHint||(currentUser&&currentUser._uid)||fromName;
  if(!ownerUid)return false;
  var weekId=_collabWeekId(year,month,week),outboxKey=_collabOutboxKey(ownerUid,weekId),silent=!!(options&&options.silent);
  _ensureCollabTaskIds(plan);
  var record={ownerUid:ownerUid,fromName:fromName,year:year,month:month,week:week,plan:plan};
  try{localStorage.setItem(outboxKey,JSON.stringify(record));}catch(e){}
  var lastError=null;
  for(var attempt=0;attempt<=_wpCollabRetryDelays.length;attempt++){
    try{
      await _syncCollabTasks(plan,fromName,year,month,week,ownerUid);
      try{localStorage.removeItem(outboxKey);}catch(e){}
      if(!silent&&attempt>0)showToast('协同请求已恢复同步');
      return true;
    }catch(e){lastError=e;if(e&&e.code==='COLLAB_INVALID_SUPPORTER')break;if(attempt<_wpCollabRetryDelays.length)await _collabDelay(_wpCollabRetryDelays[attempt]);}
  }
  if(lastError&&lastError.code==='COLLAB_INVALID_SUPPORTER'){
    try{localStorage.removeItem(outboxKey);}catch(e){}
    if(!silent)showToast(lastError.message);
    return false;
  }
  console.warn('[Collab] 协同请求待重试:',lastError&&lastError.message);
  if(!silent)showToast('协同请求暂未送达，已保存在本机并将自动重试');
  _scheduleCollabOutboxRetry();
  return false;
}
async function _resumeCollabOutbox(){
  if(_wpCollabResumeRunning||typeof localStorage==='undefined'||!currentUser||!currentUser._uid)return;
  _wpCollabResumeRunning=true;
  var prefix='hwm_collab_outbox_'+currentUser._uid+'_',records=[];
  try{
    for(var i=0;i<localStorage.length;i++){
      var key=localStorage.key(i);
      if(key&&key.indexOf(prefix)===0){var raw=localStorage.getItem(key);if(raw)records.push(JSON.parse(raw));}
    }
  }catch(e){console.warn('[Collab] 待发记录读取失败:',e.message);}
  for(var j=0;j<records.length;j++){
    var r=records[j];
    if(r&&r.plan)await _syncCollabTasksWithRetry(r.plan,r.fromName,r.year,r.month,r.week,r.ownerUid,{silent:true});
  }
  _wpCollabResumeRunning=false;
}
// 发起方对账：稳定 task_id 不受插行、删行、拖拽排序影响。内容不变时不重复写入，避免覆盖接收方刚提交的状态。
async function _syncCollabTasks(plan,fromName,year,month,week,ownerUidHint){
  if(!plan||!Array.isArray(plan.tasks)||typeof supabase==='undefined'||!supabase||!supabase.from)return;
  var ownerUid=ownerUidHint||(currentUser&&currentUser._uid)||fromName;
  if(!ownerUid)return;
  var weekId=_collabWeekId(year,month,week), now=_collabNow(), ownerDept=(currentUser&&currentUser._dept)||'';
  var idsChanged=_ensureCollabTaskIds(plan);
  if(idsChanged){plan.updatedAt=now;}
  var desired={},prepared=[],unresolved=[];
  for(var i=0;i<plan.tasks.length;i++){
    var task=plan.tasks[i];
    if(!task||task.collab_from||!task.supporters)continue;
    var supporters=_parseSupporters(task.supporters);
    for(var j=0;j<supporters.length;j++){
      var receiver=supporters[j];
      if(!receiver.uid||receiver.ambiguous){unresolved.push(receiver.name||'未命名');continue;}
      if(receiver.uid===ownerUid)continue;
      var requestId=_collabRequestId(ownerUid,weekId,task.task_id,receiver.uid);
      desired[requestId]=true;
      prepared.push({requestId:requestId,task:task,receiver:receiver});
    }
  }
  if(unresolved.length){
    var uniqueUnresolved=unresolved.filter(function(name,index,list){return list.indexOf(name)===index;});
    var validationError=new Error('无法发起协同：「'+uniqueUnresolved.join('、')+'」没有可用账号或存在重名，请重新选择协同人');
    validationError.code='COLLAB_INVALID_SUPPORTER';throw validationError;
  }
  var existingResp=await supabase.from(_collabTable()).select('*').eq('owner_uid',ownerUid).eq('week_id',weekId);
  if(existingResp.error)throw existingResp.error;
  var existing={};
  for(var e=0;e<(existingResp.data||[]).length;e++)existing[existingResp.data[e].request_id]=existingResp.data[e];
  var newRows=[],updateRows=[];
  for(var p=0;p<prepared.length;p++){
    var item=prepared[p],task=item.task,receiver=item.receiver,old=existing[item.requestId];
    var version=now,oldVersionMs=old&&Date.parse(old.updated_at);
    if(old&&old.updated_at&&!isNaN(oldVersionMs)&&Date.parse(version)<=oldVersionMs)version=new Date(oldVersionMs+1).toISOString();
    var base={request_id:item.requestId,owner_uid:ownerUid,owner_name:fromName,owner_dept:ownerDept,receiver_uid:receiver.uid,receiver_name:receiver.name||'',week_id:weekId,owner_task_id:task.task_id,task_snapshot:_collabSnapshot(task),revoked_at:null,updated_at:version};
    if(!old){
      newRows.push(Object.assign({},base,{status:'pending',responded_at:null,created_at:now}));
      continue;
    }
    var reactivated=!!(old.revoked_at||old.status==='revoked'),contentChanged=_collabSnapshotDiffers(old,task);
    var metaChanged=old.owner_name!==fromName||old.owner_dept!==ownerDept||old.receiver_name!==(receiver.name||'');
    if(!reactivated&&!contentChanged&&!metaChanged)continue;
    var row=Object.assign({},base,{created_at:old.created_at||now});
    if(reactivated||contentChanged){row.status='pending';row.responded_at=null;}
    updateRows.push(row);
  }
  var batches=[newRows,updateRows];
  for(var b=0;b<batches.length;b++){
    if(!batches[b].length)continue;
    var upsert=await supabase.from(_collabTable()).upsert(batches[b],{onConflict:'request_id'});
    if(upsert.error)throw upsert.error;
  }
  var revokeIds=[];
  for(var key in existing){if(!desired[key]&&!existing[key].revoked_at)revokeIds.push(key);}
  if(revokeIds.length){
    var revoked=await supabase.from(_collabTable()).update({status:'revoked',revoked_at:now,updated_at:now}).in('request_id',revokeIds);
    if(revoked.error)throw revoked.error;
  }
  await _loadCollabRequests();
}
// 接收方只修改自己的一条独立请求，并校验所见的 updated_at 版本；内容更新或撤回后不能提交旧响应。
async function _collabRespond(btn){
  var requestId=btn&&btn.getAttribute('data-request-id'), status=btn&&btn.getAttribute('data-status');
  var myUid=(currentUser&&currentUser._uid)||'';
  if(!requestId||!myUid||['pending','accepted','rejected'].indexOf(status)<0||_wpCollabResponsePending[requestId])return;
  var request=null;
  for(var i=0;i<_wpCollabRequests.length;i++){if(_wpCollabRequests[i].request_id===requestId){request=_wpCollabRequests[i];break;}}
  var expectedVersion=(btn.getAttribute('data-request-version')||(request&&request.updated_at)||'');
  if(!expectedVersion){showToast('协同信息尚未加载完成，请刷新后重试');return;}
  _wpCollabResponsePending[requestId]=true;
  var buttons=[];
  if(typeof document!=='undefined'){
    var candidates=document.querySelectorAll('#collabTaskArea button[data-request-id]');
    for(var b=0;b<candidates.length;b++){if(candidates[b].getAttribute('data-request-id')===requestId){candidates[b].disabled=true;buttons.push(candidates[b]);}}
  }
  if(buttons.indexOf(btn)<0){btn.disabled=true;buttons.push(btn);}
  try{
    var now=_collabNow(),expectedMs=Date.parse(expectedVersion);
    if(!isNaN(expectedMs)&&Date.parse(now)<=expectedMs)now=new Date(expectedMs+1).toISOString();
    var query=supabase.from(_collabTable()).update({status:status,responded_at:now,updated_at:now}).eq('request_id',requestId).eq('receiver_uid',myUid).eq('updated_at',expectedVersion).is('revoked_at',null).select('request_id');
    var resp=await query;
    if(resp.error)throw resp.error;
    if(!resp.data||!resp.data.length){showToast('该协同任务已更新或撤回，请按最新内容重新确认');}
    else showToast(status==='accepted'?'已接受协同任务':status==='rejected'?'已拒绝协同任务':'已恢复待响应');
  }catch(e){showToast('协同状态同步失败，请重试');console.warn('[Collab] 响应失败:',e.message);}
  finally{
    await _loadCollabRequests();
    delete _wpCollabResponsePending[requestId];
    for(var j=0;j<buttons.length;j++)buttons[j].disabled=false;
  }
}
function _getTaskSupportersForDisplay(plan,taskIndex,rawSupporters){
  var fieldKey='tasks.'+taskIndex+'.supporters', displayVal=rawSupporters;
  if(plan._revisions&&plan._revisions[fieldKey]&&plan._revisions[fieldKey].value)displayVal=plan._revisions[fieldKey].value;
  displayVal=_cleanPlaceholderText(displayVal);
  return displayVal?_parseSupporters(displayVal):[];
}
function _renderSupportersCell(plan,taskIndex,rawSupporters){
  var supporters=_getTaskSupportersForDisplay(plan,taskIndex,rawSupporters);
  if(!supporters.length)return '<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">协同人</span>';
  var html='<div class="wp-supporter-list">';
  for(var i=0;i<supporters.length;i++){
    var s=supporters[i];
    html+='<div class="wp-supporter-row" data-supporter-index="'+i+'" data-supporter-uid="'+_h(s.uid)+'" title="'+_h(s.name)+'">'+_h(s.name)+'</div>';
  }
  return html+'</div>';
}
function _renderCollabStatusCell(plan,taskIndex,rawSupporters){
  var supporters=_getTaskSupportersForDisplay(plan,taskIndex,rawSupporters);
  if(!supporters.length)return '<span class="wp-collab-status-empty">—</span>';
  var weekId=_collabWeekId(plan.year,plan.month,plan.week), ownerUid=_getWPPlanOwnerUid(plan), task=plan.tasks&&plan.tasks[taskIndex], taskId=task&&task.task_id;
  var html='<div class="wp-collab-status-list">';
  for(var i=0;i<supporters.length;i++){
    var s=supporters[i], rawStatus=taskId?_collabStatusFor(ownerUid,weekId,taskId,s.uid):'pending';
    var st=rawStatus==='accepted'||rawStatus==='rejected'?rawStatus:'pending';
    var text=st==='accepted'?'已接受':st==='rejected'?'已拒绝':'待响应';
    html+='<div class="wp-collab-status-row" data-supporter-index="'+i+'" data-supporter-uid="'+_h(s.uid)+'"><span class="wp-collab-status-badge wp-collab-status--'+st+'" data-status="'+st+'" title="'+_h(s.name)+' '+text+'">'+text+'</span></div>';
  }
  return html+'</div>';
}

// ★ V0.1.49: 渲染任务积分单元格
function _renderTaskScoreCell(plan,taskIdx){
  var tt=plan.tasks[taskIdx];
  if(!tt)return '<td class="col-score" style="text-align:center;font-size:12px;color:#9ca3af">—</td>';

  // ★ V0.4.91: 无实际日期但有计划日期+优先级 → 按计分规则算出pts
  var pts=0;
  if(plan._taskScores&&typeof plan._taskScores[taskIdx]!=='undefined'){
    pts=plan._taskScores[taskIdx]||0;
  }
  // 如果没有taskScore（比如还没调用过_calcWeekScore），回退到显示"—"
  if(!plan._taskScores||plan._taskScores.length<=taskIdx){
    return '<td class="col-score" style="text-align:center;font-size:12px;color:#9ca3af">—</td>';
  }

  if(pts===0&&tt.status==='暂缓 / 搁置'){
    return '<td class="col-score" style="text-align:center;font-size:12px;color:#9ca3af">—</td>';
  }
  if(pts===0&&tt.status==='未完成'&&tt._manualNotDone){
    return '<td class="col-score" style="text-align:center;font-size:12px;color:#9ca3af">0</td>';
  }
  if(pts===0){
    return '<td class="col-score" style="text-align:center;font-size:12px;color:#9ca3af">—</td>';
  }

  var scLabel=pts>0?'+'+pts:''+pts;
  return '<td class="col-score" style="text-align:center;font-size:12px;font-weight:600;color:#2A476A">'+scLabel+'</td>';
}

// ★ V0.1.59: 渲染 # 操作列（序号 + +/- 按钮）
function _renderTaskOpCell(taskIdx,seq,plan){
  var isFrozen=plan.frozen&&!_wpViewingSubordinate&&!_wpViewingDeptMember;
  var isCollab=!!plan.tasks[taskIdx].collab_from;
  var isLast=taskIdx===plan.tasks.length-1;
  var total=plan.tasks.length;

  // 锁定状态：序号前加🔒图标
  if(isFrozen)return '<td class="col-num" style="text-align:center"><span style="display:inline-flex;align-items:center;gap:2px"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="#3B7DB4" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px"><rect x="4" y="11" width="16" height="10" rx="1.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg><span style="font-size:11px;line-height:1">'+seq+'</span></span></td>';

  // ★ Tiger 2026-12-30 V0.7.2z：序号列 +/- 与年/季/月一致——横向排布、仅行悬停时显示（复用全局 .pp-row-ops 规范）
  var opsHtml='';
  // 添加按钮：所有行都显示（总数<15，非协同）
  if(total<15 && !isCollab){
    opsHtml+='<svg onclick="event.stopPropagation();addTaskRow('+taskIdx+')" title="在此后添加一行" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  }
  // total>1 时为删除整行；total=1 时为清空该行所有字段
  if(!isCollab){
    var isOnlyOne=total===1;
    var minusTitle=isOnlyOne?'清空该行所有字段（保留行结构）':'删除此行';
    opsHtml+='<svg onclick="event.stopPropagation();'+(isOnlyOne?'clearTaskRow('+taskIdx+')':'deleteTaskRow('+taskIdx+')')+'" title="'+minusTitle+'" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M5 12h14"/></svg>';
  }

  var dragCls=(!isFrozen&&!isCollab)?' drag-handle':'';
  var html='<span style="font-size:11px;line-height:1">'+seq+'</span>';
  if(opsHtml)html+='<span class="pp-row-ops">'+opsHtml+'</span>';
  return '<td class="col-num'+dragCls+'" style="text-align:center;white-space:nowrap;padding:2px 4px;vertical-align:middle" draggable="true">'+html+'</td>';
}

// ★ V0.5.67: 拖拽排序 — 核心拖拽逻辑
var _wpDragIdx=-1;
function _onWPDragStart(e){
  var cell=e.target.closest('td.col-num.drag-handle');
  if(!cell)return;
  var tr=cell.closest('tr');
  if(!tr)return;
  var idx=parseInt(tr.getAttribute('data-task-idx'));
  if(isNaN(idx))return;
  _wpDragIdx=idx;
  tr.classList.add('wp-row-dragging');
  e.dataTransfer.effectAllowed='move';
  e.dataTransfer.setData('text/plain',''+idx);
}
function _onWPDragEnd(e){
  var trs=document.querySelectorAll('.wp-table tbody tr');
  for(var i=0;i<trs.length;i++)trs[i].classList.remove('wp-row-dragging','wp-row-drag-over');
  _wpDragIdx=-1;
}
function _onWPDragOver(e){
  e.preventDefault();
  e.dataTransfer.dropEffect='move';
  var tr=e.target.closest('tr');
  if(!tr)return;
  var idx=parseInt(tr.getAttribute('data-task-idx'));
  if(isNaN(idx)||idx===_wpDragIdx)return;
  // 清除之前的标记
  var trs=document.querySelectorAll('.wp-table tbody tr.wp-row-drag-over');
  for(var i=0;i<trs.length;i++)trs[i].classList.remove('wp-row-drag-over');
  tr.classList.add('wp-row-drag-over');
}
function _onWPDragLeave(e){
  var tr=e.target.closest('tr');
  if(!tr)return;
  tr.classList.remove('wp-row-drag-over');
}
function _onWPDrop(e){
  e.preventDefault();
  var tr=e.target.closest('tr');
  if(!tr)return _onWPDragEnd(e);
  var toIdx=parseInt(tr.getAttribute('data-task-idx'));
  if(isNaN(toIdx)||toIdx===_wpDragIdx)return _onWPDragEnd(e);
  // 检查目标是否为协作/转入任务行
  var p=_wpCurrent.plan;if(!p)return _onWPDragEnd(e);
  if(toIdx>=0&&toIdx<p.tasks.length&&p.tasks[toIdx]){
    if(p.tasks[toIdx].collab_from){_onWPDragEnd(e);showToast('⚠️ 协作任务位置不可拖拽');return;}
    if(p.tasks[toIdx].carriedFrom){_onWPDragEnd(e);showToast('⚠️ 上周转入任务位置不可拖拽');return;}
  }
  reorderTasks(_wpDragIdx,toIdx);
  _onWPDragEnd(e);
}
function reorderTasks(fromIdx,toIdx){
  var p=_wpCurrent.plan;if(!p)return;
  var tasks=p.tasks;
  if(fromIdx<0||fromIdx>=tasks.length||toIdx<0||toIdx>=tasks.length)return;
  if(tasks[fromIdx]&&tasks[fromIdx].collab_from)return;
  var moved=tasks.splice(fromIdx,1)[0];
  // 调整插入索引：如果 from < to，splice 后 to 已经前移了一位
  var insertAt=fromIdx<toIdx?toIdx:toIdx;
  tasks.splice(insertAt,0,moved);
  for(var i=0;i<tasks.length;i++)tasks[i].seq=i+1;
  saveWP(p.year,p.month,p.week,p);
  renderWPTable(p);
  showToast('✅ 已调整次序');
}
// ★ V0.5.67: 在 renderWPTable 后自动绑定拖拽事件
function _bindWPDragEvents(){
  var tbodies=document.querySelectorAll('.wp-table tbody');
  for(var bi=0;bi<tbodies.length;bi++){
    var tb=tbodies[bi];
    tb.removeEventListener('dragstart',_onWPDragStart);
    tb.removeEventListener('dragend',_onWPDragEnd);
    tb.removeEventListener('dragover',_onWPDragOver);
    tb.removeEventListener('dragleave',_onWPDragLeave);
    tb.removeEventListener('drop',_onWPDrop);
    tb.addEventListener('dragstart',_onWPDragStart);
    tb.addEventListener('dragend',_onWPDragEnd);
    tb.addEventListener('dragover',_onWPDragOver);
    tb.addEventListener('dragleave',_onWPDragLeave);
    tb.addEventListener('drop',_onWPDrop);
  }
}

// ★ V0.1.59: 在指定行后新增一行
function addTaskRow(afterIdx){
  var p=_wpCurrent.plan;if(!p)return;
  // ★ Tiger 2026-12-29：计划已提交锁定（本人视图）时禁止新增行
  if(p.frozen&&!_wpViewingSubordinate&&!_wpViewingDeptMember){showToast('⚠️ 计划已提交锁定，如需调整请先撤回提交或联系上级解除锁定');return;}
  var tasks=p.tasks;
  // ★ V0.1.89: 上限从8改为15，与 _renderTaskOpCell 中的显示逻辑一致
  if(tasks.length>=15){showToast('⚠️ 最多15项工作任务');return;}
  tasks.splice(afterIdx+1,0,{seq:0,work:'',goal:'',plannedDate:'',actualDate:'',estimatedHours:'',status:'',supporters:'',problems:'',problemType:'',needBoss:'',bossFeedback:'',aiSuggestion:''});
  // 重新编号
  for(var i=0;i<tasks.length;i++)tasks[i].seq=i+1;
  saveWP(p.year,p.month,p.week,p);
  renderWPTable(p);
  showToast('✅ 已添加新行');
}

async function deleteTaskRow(idx){
  var p=_wpCurrent.plan;if(!p)return;
  // ★ Tiger 2026-12-29：计划已提交锁定（本人视图）时禁止删除行
  if(p.frozen&&!_wpViewingSubordinate&&!_wpViewingDeptMember){showToast('⚠️ 计划已提交锁定，如需调整请先撤回提交或联系上级解除锁定');return;}
  var tasks=p.tasks;
  if(tasks.length<=1){showToast('⚠️ 至少保留一行工作计划');return;}
  // ★ V0.3.109: 防御性校验 — idx 越界保护
  if(idx<0||idx>=tasks.length){console.error('[deleteTaskRow] invalid idx='+idx+', tasks.length='+tasks.length);showToast('⚠️ 索引越界，无法删除');return;}
  var t=tasks[idx];
  if(!t){console.error('[deleteTaskRow] tasks['+idx+'] is empty/undefined');showToast('⚠️ 目标行为空，无法删除');return;}
  if(t.collab_from){showToast('⚠️ 协同任务不能删除');return;}
  var taskLabel=(t.work||'第'+(idx+1)+'项').substring(0,20);
  var ok=await _showConfirm('确定要删除「'+taskLabel+'」吗？\n\n此操作不可恢复'+'\n\n—\n\n'+'Are you sure you want to delete "'+taskLabel+'"?\n\nThis action cannot be undone.','注意 / Attention');
  if(!ok)return;
  console.log('[deleteTaskRow] removing idx='+idx+' work='+(t.work||''));
  tasks.splice(idx,1);
  // 重新编号
  for(var i=0;i<tasks.length;i++)tasks[i].seq=i+1;
  _calcWeekScore(p);
  saveWP(p.year,p.month,p.week,p);
  renderWPTable(p);
  showToast('🗑 已删除并重新编号');
}

// ★ V0.6.1dv: 清空单行所有字段（保留行结构）
// 用于 total=1 时，无法删除整行时清空内容重新填写
async function clearTaskRow(idx){
  var p=_wpCurrent.plan;if(!p||!p.tasks)return;
  // ★ Tiger 2026-12-29：计划已提交锁定（本人视图）时禁止清空行
  if(p.frozen&&!_wpViewingSubordinate&&!_wpViewingDeptMember){showToast('⚠️ 计划已提交锁定，如需调整请先撤回提交或联系上级解除锁定');return;}
  var tasks=p.tasks;
  if(idx<0||idx>=tasks.length)return;
  var t=tasks[idx];
  if(!t)return;
  if(t.collab_from){showToast('⚠️ 协同任务不能清空');return;}
  var hasContent=t.work||t.goal||t.startDate||t.plannedDate||t.actualDate||
    t.estimatedHours||t.status||t.needBoss||t.problems||t.problemType||
    (t.supporters&&t.supporters.length>0)||t.aiSuggestion||t.bossFeedback;
  // ★ V0.6.1em: 关键修复 — hasContent 必须同时检查 _revisions！renderWPCellValue 实际读的是 _revisions
  if(!hasContent&&p._revisions){
    var _prefix='tasks.'+idx+'.';
    for(var _rk in p._revisions){
      if(_rk.indexOf(_prefix)===0&&p._revisions[_rk]&&p._revisions[_rk].value){hasContent=true;break;}
    }
  }
  if(!hasContent){showToast('该行已经是空行，无需清空');return;}
  var taskLabel=(t.work||'第'+(idx+1)+'项').substring(0,20);
  var ok=await _showConfirm('确定要清空「'+taskLabel+'」的所有内容吗？\n\n行结构和序号将保留。','清空该行 / Clear Row');
  if(!ok)return;
  // ★ V0.6.1el: 最直接方案 — 同时更新数据+DOM+刷新页面
  // 1. 清空数据（所有字段）
  var newTask={seq:1,goal:'',work:'',status:'',needBoss:'',problems:'',
    startDate:'',actualDate:'',supporters:'',plannedDate:'',problemType:'',
    aiSuggestion:'',bossFeedback:'',estimatedHours:'',remarks:''};
  tasks.splice(idx,1,newTask);
  // 2. 清空 _revisions
  if(p._revisions){
    var prefix='tasks.'+idx+'.';
    for(var key in p._revisions){if(key.indexOf(prefix)===0)delete p._revisions[key];}
  }
  p.updatedAt=new Date().toISOString();
  // 3. 同步到 _wpData（保存数据）
  if(_wpCurrent&&_wpCurrent.year){
    var k=makeWPId(_wpCurrent.year,_wpCurrent.month,_wpCurrent.week);
    if(_wpData)_wpData[k]=p;
  }
  // 4. 保存到 localStorage
  saveWP(p.year,p.month,p.week,p);
  renderWPTable(p);
  showToast('✨ 已清空第 '+(idx+1)+' 行所有内容');
}

// 在任务表原表头离开可视区后显示克隆表头，避免纵向浏览时丢失字段语义。
// ★ V0.7.1ez: table-layout:fixed 后，前6列冻结 left 偏移必须等于实际渲染宽度的累计值
// 实测表头各列宽度，注入动态 <style> 覆盖静态写死的 left:56px/236px...（作用域限 .wp-main-table，不影响合并视图）
function _syncWPFrozenColOffsets(table){
  var st=document.getElementById('wpFrozenColStyle');
  if(!st){st=document.createElement('style');st.id='wpFrozenColStyle';document.head.appendChild(st);}
  if(!table||!table.classList||!table.classList.contains('wp-main-table')){return;}
  var headRow=table.querySelector('thead tr');
  if(!headRow){return;}
  var ths=headRow.children;
  var css='';
  var acc=0;
  for(var i=0;i<6&&i<ths.length;i++){
    css+='#workPlanView .wp-main-table th:nth-child('+(i+1)+'),#workPlanView .wp-main-table td:nth-child('+(i+1)+'){left:'+Math.round(acc)+'px}';
    acc+=ths[i].getBoundingClientRect().width;
  }
  st.textContent=css;
}

function _bindWPStickyTableHeader(content){
  if(!content)return;
  if(content._wpStickyHeaderCleanup)content._wpStickyHeaderCleanup();
  var old=document.getElementById('wpStickyTableHeader');
  if(old)old.remove();
  var pageScroll=content.querySelector('.wp-page-scroll');
  var tableScroll=content.querySelector('.wp-table-x-scroll');
  var sourceTable=tableScroll&&tableScroll.querySelector('.wp-table');
  var sourceHead=sourceTable&&sourceTable.querySelector('thead');
  if(!pageScroll||!tableScroll||!sourceTable||!sourceHead)return;

  var sticky=document.createElement('div');
  sticky.id='wpStickyTableHeader';
  sticky.className='wp-sticky-table-header';
  sticky.setAttribute('aria-hidden','true');
  // ★ V0.7.1fd: clone 也加 wp-main-table，使动态冻结列 left 偏移同步生效
  sticky.innerHTML='<div class="wp-table-wrap"><table class="wp-table wp-main-table">'+(sourceTable.querySelector('colgroup')?sourceTable.querySelector('colgroup').outerHTML:'')+'<thead>'+sourceHead.innerHTML+'</thead></table></div>';
  var cloneWrap=sticky.querySelector('.wp-table-wrap');
  var cloneTable=sticky.querySelector('.wp-table');
  content.appendChild(sticky);

  // table-layout:fixed + colgroup 已能保证列宽比例一致；
  // 这里不再逐个 th 同步 px 宽度，避免初始布局未稳定时读到异常大值（如 45565px）导致吸顶条撑爆。

  var ticking=false;
  function sync(){
    ticking=false;
    var datebar=document.getElementById('moduleDatebar_workPlanView');
    var datebarRect=datebar?datebar.getBoundingClientRect():null;
    var wpHeader=document.getElementById('wpHeader');
    var wpHeaderRect=wpHeader?wpHeader.getBoundingClientRect():null;
    var fixedTop=wpHeaderRect?Math.max(0,Math.round(wpHeaderRect.bottom)):(datebarRect?Math.max(0,Math.round(datebarRect.bottom)):102);
    var sourceTableWidth=Math.round(sourceTable.getBoundingClientRect().width);
    cloneWrap.style.width=sourceTableWidth+'px';
    cloneTable.style.width=sourceTableWidth+'px';
    var tableRect=tableScroll.getBoundingClientRect();
    var headRect=sourceHead.getBoundingClientRect();
    var canStick=headRect.top<=fixedTop && tableRect.bottom>fixedTop+headRect.height;
    if(canStick){
      sticky.style.left=Math.round(tableRect.left)+'px';
      sticky.style.top=fixedTop+'px';
      sticky.style.width=Math.round(tableRect.width)+'px';
      sticky.style.height=Math.ceil(headRect.height)+'px';
      sticky.classList.add('is-visible');
      if(Math.abs(sticky.scrollLeft-tableScroll.scrollLeft)>1)sticky.scrollLeft=tableScroll.scrollLeft;
    }else{
      sticky.classList.remove('is-visible');
    }
  }
  function requestSync(){if(!ticking){ticking=true;requestAnimationFrame(sync);}}
  function onTableScroll(){
    if(sticky.scrollLeft!==tableScroll.scrollLeft)sticky.scrollLeft=tableScroll.scrollLeft;
    requestSync();
  }
  // ★ V0.7.1ez: 窗口尺寸变化时重新实测冻结列偏移（fixed 布局列宽随容器变化）
  function onWinResize(){_syncWPFrozenColOffsets(sourceTable);requestSync();}
  pageScroll.addEventListener('scroll',requestSync,{passive:true});
  tableScroll.addEventListener('scroll',onTableScroll,{passive:true});
  window.addEventListener('scroll',requestSync,{passive:true});
  window.addEventListener('resize',onWinResize,{passive:true});
  content._wpStickyHeaderCleanup=function(){
    pageScroll.removeEventListener('scroll',requestSync);
    tableScroll.removeEventListener('scroll',onTableScroll);
    window.removeEventListener('scroll',requestSync);
    window.removeEventListener('resize',onWinResize);
    content._wpStickyHeaderCleanup=null;
  };
  requestSync();
}

function _arrangeWPToolbar(){
  var toolbar=document.getElementById('wpToolbar');
  if(!toolbar||toolbar.querySelector('.wp-toolbar-group'))return;
  toolbar.classList.add('wp-toolbar--workflow');
  var view=document.createElement('div');
  view.className='wp-toolbar-group wp-toolbar-group--view';
  var workflow=document.createElement('div');
  workflow.className='wp-toolbar-group wp-toolbar-group--workflow';
  var tools=document.createElement('div');
  tools.className='wp-toolbar-group wp-toolbar-group--tools';
  var sub=toolbar.querySelector('#wpSubSelect');
  if(sub)view.appendChild(sub);
  var nodes=Array.from(toolbar.children);
  for(var i=0;i<nodes.length;i++){
    var node=nodes[i];
    if(node===sub)continue;
    if(node.id==='wpImportFileInput'){tools.appendChild(node);continue;}
    var action=node.getAttribute('onclick')||'';
    if(/exportCurrentWP|importCurrentWP|deleteCurrentWPPlan|viewBossEval/.test(action)||node.classList.contains('wp-toolbar-divider'))tools.appendChild(node);
    else workflow.appendChild(node);
  }
  // ★ Plan 62 简约统一（Tiger 2026-12-28）：不再渲染步骤数字徽章与连接线，按钮纯文字呈现
  toolbar.appendChild(view);
  toolbar.appendChild(workflow);
  toolbar.appendChild(tools);
}

// ★ Plan 62 周期模式守卫（Tiger 2026-12-28「月度静置自动跳回每周」bug 修复）：
// 非周模式下（年/季/月），周计划渲染路径一律拒绝执行，防止云端轮询合并、
// 异步回调等把周视图覆盖到周期页面上。
function _ppWeeklyRenderBlocked(){
  return typeof _ppState!=='undefined'&&_ppState&&_ppState.mode&&_ppState.mode!=='week';
}

function renderWPTable(plan){
  if(!plan)return;
  if(_ppWeeklyRenderBlocked()){console.log('[PP Guard] renderWPTable blocked in period mode');return;}
  var content=document.getElementById('wpContent');
  if(!content)return;
  // 工具栏重渲染前关闭实际悬浮节点，避免旧 Portal 与同名新节点并存。
  _closeWPDropdown();
  _clearWPTooltips();
  // 页面纵向滚动与表格横向滚动分离，避免用 JS transform 补偿造成顶部区域抖动。
  var _oldPageScroll=content.querySelector('.wp-page-scroll');
  var _oldTableScroll=content.querySelector('.wp-table-x-scroll');
  var _savedScrollTop=_oldPageScroll?_oldPageScroll.scrollTop:0;
  var _savedScrollLeft=_oldTableScroll?_oldTableScroll.scrollLeft:0;
  var dd=document.getElementById('wpDefault');
  var oldPage=content.querySelector('.wp-page-scroll');
  if(oldPage)oldPage.remove();
  var tb=content.querySelector('#wpToolbar');
  var ta=content.querySelector('.wp-table-area');
  var ib=content.querySelector('.wp-info-bar');
  var sb=content.querySelector('.wp-summary-bar');
  var fb=content.querySelector('.wp-feedback-sections');
  var cb=content.querySelector('#collabTaskArea');
  if(tb)tb.remove();if(ta)ta.remove();if(ib)ib.remove();if(sb)sb.remove();if(fb)fb.remove();if(cb)cb.remove();
  var sc=content.querySelector('.wp-scroll-area');if(sc)sc.remove();
  var mp=content.querySelector('#wpTimeMgmtPanel');if(mp)mp.remove();
  if(dd)dd.style.display='none';

  var isManager=(getWPSubordinates().length>0);
  var myName=(currentUser&&currentUser.name)||'';
  if(!plan.year||!plan.month||!plan.week){console.warn('renderWPTable: plan missing year/month/week',plan);return;}
    var weekLabel=plan.year+'年'+plan.month+'月 第'+plan.week+'周';
  var html='';
  html+='<div class="wp-page-scroll">';

  var viewingOtherPlan=_wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember;
  if(viewingOtherPlan){
    html+='<div class="wp-info-bar"><div class="wp-user-context"><span class="wp-info-eyebrow">计划所属员工</span><strong>'+_h(plan.name)+'</strong><span class="wp-user-meta">'+_h(plan.dept)+' · '+_h(plan.position)+'</span></div><span class="wp-week-pill">'+weekLabel+'</span>';
    if(_wpViewingSubordinate)html+='<span style="color:#E8622A;font-weight:500;margin-left:8px">（查看直接下属周计划）</span>';
    else if(_wpViewingDeptMember)html+='<span style="color:#E8622A;font-weight:500;margin-left:8px">（查看间接下属周计划）</span>';
    if(plan.bossEvaluated)html+='<span style="color:#059669;margin-left:8px">✓ 上级已评价</span>';
    html+='</div>';
  }

  html+='<div class="wp-toolbar" id="wpToolbar" style="display:flex;flex-wrap:wrap;gap:8px;padding:8px 0;margin-bottom:4px;border-bottom:1px solid var(--border)">';
  html+=_getWPSubSelectMarkup();
  if(_wpViewingShared){
    // ★ V0.5.79b: 只读模式 — 被授权查看他人周计划
    html+='<span style="color:#3B7DB4;font-weight:600">📖 只读模式 — 您正在查看 '+esc(_wpViewingShared)+' 分享的周计划</span>';
    html+='<button class="wp-btn-export" onclick="exportCurrentWP()" title="导出当前计划为 Excel 文件"><span>导出计划</span></button>';
  }else if(_wpViewingDeptMember){
    // 部门成员视图：审核锁定 + 上级评价（同直接下属）
    // ★ V0.6.1af: 上级锁定按钮只反映上级自己锁定的状态，员工提交锁定不显示为已锁定
    var myName=(currentUser&&currentUser.name)||'';
    var isFrozen = _wpCurrent.plan && _wpCurrent.plan.frozen && _wpCurrent.plan.frozenBy===myName;
    html+='<button class="'+(isFrozen?'wp-btn-freeze':'')+'" onclick="toggleWPFreeze()" title="锁定后下属不能修改本周重点/优先级/计划完成日期">';
    html+=isFrozen?'<span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:4px"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg></span> 解除锁定':'<span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:4px"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span> 锁定周计划';
    html+='</button>';
    // ★ V0.6.1ad: 完成评价 Toggle（部门成员视图）
    if(_wpCurrent.plan && _wpCurrent.plan.bossEvaluated){
      html+='<button onclick="revokeBossEval()" title="撤销已完成的评价，恢复为待评价"><span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:4px"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6.7 2.97L3 13"/></svg></span> 撤销评价</button>';
    }else{
      html+='<button onclick="openBossEval()" title="完成对该下属本周计划的评价"><span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:4px"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></span> 完成评价</button>';
    }
  }else if(_wpViewingSubordinate){
    // 查看下属：审核锁定 + 上级评价编辑（V0.6.1cf: 修订模式已取消，上级修改不再标红）
    // ★ V0.1.23: 锁定周计划 — 上级点击后下属不能修改 本周重点行动项/优先级/计划完成时间
    // ★ V0.6.1af: 上级锁定按钮只反映上级自己锁定的状态
    var myName=(currentUser&&currentUser.name)||'';
    var isFrozen = _wpCurrent.plan && _wpCurrent.plan.frozen && _wpCurrent.plan.frozenBy===myName;
    html+='<button class="'+(isFrozen?'wp-btn-freeze':'')+'" onclick="toggleWPFreeze()" title="锁定后下属不能修改本周重点、优先级、计划完成日期">';
    html+=isFrozen?'<span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:4px"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg></span> 解除锁定':'<span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:4px"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span> 锁定周计划';
    html+='</button>';
    // ★ V0.6.1ad: 完成评价 Toggle（直接下属视图）
    if(_wpCurrent.plan && _wpCurrent.plan.bossEvaluated){
      html+='<button onclick="revokeBossEval()" title="撤销已完成的评价，恢复为待评价"><span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:4px"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6.7 2.97L3 13"/></svg></span> 撤销评价</button>';
    }else{
      html+='<button onclick="openBossEval()" title="完成对该下属本周计划的评价"><span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:4px"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></span> 完成评价</button>';
    }
  }else{
    // 自己的计划：完整编辑功能（去掉新增+转发，左下角已有新建）
    // ★ V0.6.1ad: Toggle 按钮 + 撤回约束逻辑（协同上级锁定/评价）
    //   规则：上级已评价 → 两者皆锁定；上级已锁定 → 撤回周计划锁定；小结已提交 → 必须先撤回小结
    var myName=(currentUser&&currentUser.name)||'';
    var isLockedByBoss=plan.frozen && plan.frozenBy && plan.frozenBy!==myName;
    if(plan.firstSubmittedAt){
      if(plan.bossEvaluated){
        html+='<button disabled class="wp-btn-toggle-locked" title="上级已评价，无法撤回"><span>🔒 计划已提交</span></button>';
      }else if(plan.summarySubmittedAt&&plan.frozen){
        // ★ Tiger 2026-12-29：小结已提交且仍锁定 → 员工不可撤回计划，需上级解除锁定
        html+='<button disabled class="wp-btn-toggle-locked" title="周小结已提交，计划已锁定。如需修改请联系上级解除锁定"><span>🔒 计划已提交</span></button>';
      }else if(isLockedByBoss){
        html+='<button disabled class="wp-btn-toggle-locked" title="上级已锁定周计划，请联系上级解除锁定"><span>🔒 计划已提交</span></button>';
      }else{
        html+='<button onclick="undoWPSubmit()" class="wp-btn-toggle-submitted" title="撤回已提交的计划，恢复为可编辑草稿"><span>撤回计划</span></button>';
      }
    }else{
      html+='<button onclick="submitWPPlan()" class="wp-btn-primary" title="提交本周计划，提交后等待上级审阅"><span>提交计划</span></button>';
    }
    if(plan.summarySubmittedAt){
      // ★ Tiger 2026-12-29：小结提交后员工不可自助撤回，需上级「解除锁定」后方可编辑/重新提交
      if(plan.bossEvaluated){
        html+='<button disabled class="wp-btn-toggle-locked" title="上级已评价，无法修改"><span>🔒 小结已提交</span></button>';
      }else if(plan.frozen){
        html+='<button disabled class="wp-btn-toggle-locked" title="小结已提交并锁定，如需修改请联系上级解除锁定"><span>🔒 小结已提交</span></button>';
      }else{
        // ★ Tiger 2026-12-29 修正：上级解除锁定后小结时间戳仍在，应提供「撤回小结」入口（否则撤回计划被「先撤小结」卡死）
        html+='<button onclick="undoWPWeekSummary()" class="wp-btn-toggle-submitted" title="上级已解除锁定，可撤回小结后修改"><span>撤回小结</span></button>';
      }
    }else{
      html+='<button onclick="submitWPWeekSummary()" class="wp-btn-summary" title="提交本周工作小结"><span>提交小结</span></button>';
    }
    // 工具操作紧跟周小结，保存入口由深蓝页眉统一承载。
    html+='<span class="wp-toolbar-divider" aria-hidden="true"></span>';
    html+='<button class="wp-btn-export wp-btn-import" onclick="importCurrentWP()" title="从本地Excel导入计划"><span>导入计划</span></button>';
    html+='<input type="file" id="wpImportFileInput" accept=".xlsx" style="display:none" onchange="handleCurrentWPImport(this)">';
    html+='<button class="wp-btn-export" onclick="exportCurrentWP()" title="导出当前计划为 Excel 文件"><span>导出计划</span></button>';
    var isDeleteLocked=plan.firstSubmittedAt||plan.summarySubmittedAt||isLockedByBoss||plan.bossEvaluated;
    if(isDeleteLocked){
      html+='<button class="wp-btn-delete wp-btn-disabled" title="如要清空本周计划请先解除上级锁定或撤回提交周小结及周计划" onclick="deleteCurrentWPPlan()"><span> 清空本计划</button>';
    }else{
      html+='<button class="wp-btn-delete" onclick="deleteCurrentWPPlan()" title="清空本周全部行动项（不可恢复）"><span> 清空本计划</button>';
    }
  if(plan.bossEvaluated){
      html+='<button onclick="viewBossEval()" title="查看上级对本周计划的评价详情"><span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:4px"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></span> 查看上级评价</button>';
    }
  }
  // 安全兜底
  if(html.indexOf('<button', html.lastIndexOf('wpToolbar')) < 0){
    html+='<button class="wp-btn-export" onclick="exportCurrentWP()" title="导出当前计划为 Excel 文件"><span>导出计划</span></button>';
  }
  html+='</div>';
  // ★ V0.7.1gs: AI 建议功能已下线（按钮/面板/进度条均移除），aiAssessWP 等函数保留为死代码

  // 填写参考默认收纳，避免规则与统计信息抢占任务首屏。
  html+=_renderTimeManagementPanel(plan);
  if(typeof _renderAnnualPriorityPanel==='function')html+=_renderAnnualPriorityPanel(plan);

  // 合计行仅显示积分合计，沿用原任务积分净额。
  var _taskTotal=0;
  if(plan._taskScores){
    for(var tsi=0;tsi<plan._taskScores.length;tsi++)_taskTotal+=plan._taskScores[tsi]||0;
  }
  var taskScoreDisplay=(_taskTotal>0?'+':'')+_taskTotal;

  // ★ V0.6.1cd: 表头双击排序 — 临时替换plan.tasks为排序副本
  var _wpOrigTasks=null;
  if(_wpSort && _wpSort.col && _wpSort.dir){
    _wpOrigTasks=plan.tasks;
    plan.tasks=sortWPTasks(plan.tasks.slice(),_wpSort.col,_wpSort.dir);
  }

  // ★ V0.1.39: 区分「上周转入」和「本周新增」（移到表格生成前）
  var carriedTasks=[], newTasks=[];
  for(var j=0;j<plan.tasks.length;j++){
    if(plan.tasks[j].carriedFrom)carriedTasks.push(j);
    else newTasks.push(j);
  }

  html+='<div class="wp-table-x-scroll"><div class="wp-table-area"><div class="wp-table-wrap"><table class="wp-table wp-main-table"><colgroup><col style="width:56px"><col style="width:90px"><col style="width:180px"><col style="width:80px"><col style="width:115px"><col style="width:115px"><col style="width:80px"><col style="width:115px"><col style="width:48px"><col style="width:72px"><col style="width:90px"><col style="width:90px"><col style="width:150px"></colgroup><thead><tr>';
  var _sPri='',_sSd='',_sPd='',_sRd='',_sAd='',_sSt='';
  if(_wpSort && _wpSort.col && _wpSort.dir){
    var _arr=_wpSort.dir==='asc'?' ↑':' ↓';
    switch(_wpSort.col){case'priority':_sPri=_arr;break;case'startDate':_sSd=_arr;break;case'plannedDate':_sPd=_arr;break;case'remainingDays':_sRd=_arr;break;case'actualDate':_sAd=_arr;break;case'status':_sSt=_arr;break;}
  }
  html+='<th class="col-num"></th><th class="col-status wp-sortable" ondblclick="toggleWPSort(\'status\')" title="双击排序" style="cursor:pointer">状态'+_sSt+'</th><th class="col-work">重点事项</th>';
  html+='<th class="col-goal wp-sortable" ondblclick="toggleWPSort(\'priority\')" title="💡 双击表头切换排序" style="cursor:pointer">优先级 <span style="opacity:.75;font-size:9px;color:#A0AEB8">⇅</span>'+_sPri+'</th>';
  html+='<th class="col-hours wp-sortable" ondblclick="toggleWPSort(\'startDate\')" title="💡 双击表头切换排序" style="cursor:pointer">启动日 <span style="opacity:.75;font-size:9px;color:#A0AEB8">⇅</span>'+_sSd+'</th>';
  html+='<th class="col-hours wp-sortable" ondblclick="toggleWPSort(\'plannedDate\')" title="💡 双击表头切换排序" style="cursor:pointer">交付日 <span style="opacity:.75;font-size:9px;color:#A0AEB8">⇅</span>'+_sPd+'</th>';
  html+='<th class="col-remaining wp-sortable" ondblclick="toggleWPSort(\'remainingDays\')" title="💡 双击表头切换排序" style="cursor:pointer;min-width:80px">剩余日 <span style="opacity:.75;font-size:9px;color:#A0AEB8">⇅</span>'+_sRd+'</th>';
  html+='<th class="col-hours wp-sortable" ondblclick="toggleWPSort(\'actualDate\')" title="双击排序" style="cursor:pointer">实际完成日'+_sAd+'</th>';
  // ★ V0.7.1eo: "用时(工作日)"列已删除（Tiger 2026-09-02 指令）
  html+='<th class="col-score">积分</th><th class="col-supporters">协同人</th><th class="col-collab-status">协同状态</th><th class="col-remarks">所需支持</th><th class="col-boss" style="white-space:normal;overflow:visible">上级支持与反馈</th>';
  html+='</tr></thead><tbody>';

  var seq=0;

  // 上周转入区块
  if(carriedTasks.length>0){
    html+='<tr class="wp-section-header" style="background:#FAFCFD"><td colspan="13" style="padding:8px 12px;background:#FAFCFD;font-size:12px;font-weight:500;color:#6E8CA0;border-bottom:1px solid #E5EDF2"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;margin-right:4px" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5"/><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/></svg>上周转入（'+carriedTasks.length+'项）</td></tr>';
    for(var ci=0;ci<carriedTasks.length;ci++){
      var jj=carriedTasks[ci]; seq++;
      var tt=plan.tasks[jj];
      var cf=tt.carriedFrom;
      var cfTag=cf?'<div style="font-size:9px;color:#6b7280;background:#F1F4F9;padding:1px 6px;border-radius:2px;display:inline-block;margin-top:2px">来源 '+cf.year+'年'+cf.month+'月第'+cf.week+'周</div>':'';
      // ★ V0.1.88: 转入任务可编辑
      // ★ Tiger 2026-12-29：转入区块同样呈现提交锁定视觉（置灰+禁点）
      var _cFrozenCls=(plan.frozen&&!_wpViewingSubordinate&&!_wpViewingDeptMember?' wp-cell-frozen':'');
      var _cSummaryFrozenCls=(plan.summarySubmittedAt&&plan.frozen&&!_wpViewingSubordinate&&!_wpViewingDeptMember?' wp-cell-frozen':'');
      var edCls=(plan.bossEvaluated?'':' editable');
      var edClick=(plan.bossEvaluated?'':' onclick="startEditCell(this)"');
      html+='<tr style="background:#FFFDF5" data-task-idx="'+jj+'">';
      // ★ V0.1.59: 上周转入的不可删除，只显示序号
      html+='<td class="col-num" style="text-align:center;color:#8B6914">'+seq+'</td>';
      html+='<td class="'+edCls+' col-status'+_cFrozenCls+'" data-field="tasks.'+jj+'.status" data-type="select" data-opts="'+WP_STATUS_OPTIONS.join(',')+'"'+edClick+'>'+(tt.status?_renderStatusDot(tt.status):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">选择</span>')+'</td>';
      html+='<td class="'+edCls+' col-work'+_cFrozenCls+'" data-field="tasks.'+jj+'.work" data-type="textarea"'+edClick+'>'+(tt.work?_hWork(tt.work):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">点击填写</span>')+cfTag+'</td>';
      var __goalRaw=tt.goal||'';
      var __goalVal=renderWPCellValue(plan,'tasks.'+jj+'.goal',tt.goal);
      var __goalPriClass=__goalRaw==='重要紧急'?'pri-urgent':__goalRaw==='重要不急'?'pri-important':__goalRaw==='日常紧急'?'pri-daily-urgent':__goalRaw==='日常事项'?'pri-daily-routine':'';
      html+='<td class="'+edCls+' col-goal '+__goalPriClass+_cFrozenCls+'" data-field="tasks.'+jj+'.goal" data-type="select" data-opts="'+WP_GOAL_OPTIONS.join(',')+'"'+edClick+'>'+(__goalVal?_renderWPPriorityValue(__goalRaw,__goalVal):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">选择</span>')+'</td>';
      var _sd=renderWPCellValue(plan,'tasks.'+jj+'.startDate',tt.startDate||'');
      html+='<td class="'+edCls+' col-hours'+_cFrozenCls+'" data-field="tasks.'+jj+'.startDate" data-type="date"'+edClick+'>'+(_sd?_sd:'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">点击选择日期</span>')+'</td>';
      var _pd=renderWPCellValue(plan,'tasks.'+jj+'.plannedDate',tt.plannedDate||'');
      html+='<td class="'+edCls+' col-hours'+_cFrozenCls+'" data-field="tasks.'+jj+'.plannedDate" data-type="date"'+edClick+'>'+(_pd?_pd:'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">点击选择日期</span>')+'</td>';
      html+='<td class="col-remaining" style="text-align:center;font-size:12px">'+_calcRemainingDays(tt.plannedDate||'',tt.actualDate||'')+'</td>';
      var _ad=renderWPCellValue(plan,'tasks.'+jj+'.actualDate',tt.actualDate||'');
      html+='<td class="'+edCls+' col-hours'+_cSummaryFrozenCls+'" data-field="tasks.'+jj+'.actualDate" data-type="date"'+edClick+'>'+(_ad?_ad:'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">点击选择日期</span>')+'</td>';
      // ★ V0.7.1eo: "用时(工作日)"列已删除
      html+=_renderTaskScoreCell(plan,jj);
      html+='<td class="'+edCls+' col-supporters" data-field="tasks.'+jj+'.supporters" data-type="text"'+edClick+'>'+_renderSupportersCell(plan,jj,tt.supporters)+'</td>';
      html+='<td class="col-collab-status">'+_renderCollabStatusCell(plan,jj,tt.supporters)+'</td>';
      // ★ V0.7.1ew: "问题与挑战"列已删除（Tiger 2026-09-02 指令；problems 数据保留，Excel 导出不变）
      // ★ V0.7.1bz: 问题类型 + 需上级介入 列已删除
      // ★ j83: 清洗 col-remarks 脏数据
      var _cleanRemarks=_cleanPlaceholderText(tt.remarks);
      html+='<td class="'+edCls+' col-remarks" data-field="tasks.'+jj+'.remarks" data-type="textarea"'+edClick+'>'+(_cleanRemarks?(plan._revisions&&plan._revisions['tasks.'+jj+'.remarks']?renderWPCellValue(plan,'tasks.'+jj+'.remarks',_cleanRemarks):_h(_cleanRemarks)):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">所需支持</span>')+'</td>';
      var bossCanEdit=isMySubordinate(plan.name) || !!_wpViewingDeptMember;
      // ★ j83: 清洗 col-bossFeedback 脏数据
      var _cleanBossFb=_cleanPlaceholderText(tt.bossFeedback);
      html+='<td class="col-boss'+(bossCanEdit?' editable':'')+'"'+(bossCanEdit?' data-field="tasks.'+jj+'.bossFeedback" data-type="textarea" onclick="startEditCell(this)"':'')+'>'+(_cleanBossFb?_h(_cleanBossFb):(plan._revisions&&plan._revisions['tasks.'+jj+'.bossFeedback']?renderWPCellValue(plan,'tasks.'+jj+'.bossFeedback',tt.bossFeedback):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">上级建议</span>'))+'</td>';
      html+='</tr>';
    }
  }

  // 本周新增区块（标题行总是渲染）
  // ★ V0.7.1cq: 计算 afterIdx — 在最后一行 carriedTask 后插入；若没 carriedTask 则插入到开头（-1）
  var _addAfterIdx=carriedTasks.length>0?carriedTasks[carriedTasks.length-1]:-1;
  html+='<tr class="wp-section-header" style="background:#FAFCFD"><td colspan="13" style="padding:8px 12px;background:#FAFCFD;font-size:12px;font-weight:500;color:#6E8CA0;border-bottom:1px solid #E5EDF2"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#6E8CA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;margin-right:4px"><path d="M12 5v14M5 12h14"/></svg>本周新增（'+newTasks.length+'项）</td></tr>';
  for(var ni=0;ni<newTasks.length;ni++){
    var j=newTasks[ni]; seq++;
    var t=plan.tasks[j];
    var _frozenCls=(plan.frozen&&!_wpViewingSubordinate&&!_wpViewingDeptMember?' wp-cell-frozen':'');
    // ★ Tiger 2026-12-29：actualDate 冻结跟随「小结提交且仍锁定」（上级解除后放开）
    var _summaryFrozenCls=(plan.summarySubmittedAt&&plan.frozen&&!_wpViewingSubordinate&&!_wpViewingDeptMember?' wp-cell-frozen':'');
    html+='<tr data-task-idx="'+j+'">';
    // ★ V0.1.59: # 列 — +/- 操作按钮
    html+=_renderTaskOpCell(j,seq,plan);
    html+='<td class="editable col-status'+_frozenCls+'" data-field="tasks.'+j+'.status" data-type="select" data-opts="'+WP_STATUS_OPTIONS.join(',')+'" onclick="startEditCell(this)">'+(t.status?_renderStatusDot(t.status):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">选择</span>')+'</td>';
    html+='<td class="editable col-work'+_frozenCls+'" data-field="tasks.'+j+'.work" data-type="textarea" onclick="startEditCell(this)">'+(t.work||plan._revisions&&plan._revisions['tasks.'+j+'.work']?renderWPCellValue(plan,'tasks.'+j+'.work',t.work):(t.work?_hWork(t.work):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">点击填写</span>'))+'</td>';
    var _goalRaw=t.goal||'';
    var _goalVal=renderWPCellValue(plan,'tasks.'+j+'.goal',t.goal);
    var _goalPriClass=_goalRaw==='重要紧急'?'pri-urgent':_goalRaw==='重要不急'?'pri-important':_goalRaw==='日常紧急'?'pri-daily-urgent':_goalRaw==='日常事项'?'pri-daily-routine':'';
    html+='<td class="editable col-goal '+_goalPriClass+_frozenCls+'" data-field="tasks.'+j+'.goal" data-type="select" data-opts="'+WP_GOAL_OPTIONS.join(',')+'" onclick="startEditCell(this)">'+(_goalVal?_renderWPPriorityValue(_goalRaw,_goalVal):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">选择</span>')+'</td>';
    var startDateDisplay=renderWPCellValue(plan,'tasks.'+j+'.startDate',t.startDate||'');
    html+='<td class="editable col-hours'+_frozenCls+'" data-field="tasks.'+j+'.startDate" data-type="date" onclick="startEditCell(this)">'+(startDateDisplay?startDateDisplay:'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">点击选择日期</span>')+'</td>';
    var plannedDateDisplay=renderWPCellValue(plan,'tasks.'+j+'.plannedDate',t.plannedDate||'');
    html+='<td class="editable col-hours'+_frozenCls+'" data-field="tasks.'+j+'.plannedDate" data-type="date" onclick="startEditCell(this)">'+(plannedDateDisplay?plannedDateDisplay:'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">点击选择日期</span>')+'</td>';
    html+='<td class="col-remaining" style="text-align:center;font-size:12px">'+_calcRemainingDays(t.plannedDate||'',t.actualDate||'')+'</td>';
    var actualDateDisplay=renderWPCellValue(plan,'tasks.'+j+'.actualDate',t.actualDate||'');
    // ★ V0.4.91: 自动"未完成"时锁定实际完成日期，显示"—"
    // ★ V0.6.1ac: actualDate 由小结提交控制冻结（非计划提交）
    if(t.status==='未完成'&&!t._manualNotDone){
      html+='<td class="col-hours'+_summaryFrozenCls+'" style="color:#9ca3af;cursor:not-allowed;text-align:center">—</td>';
    }else{
      html+='<td class="editable col-hours'+_summaryFrozenCls+'" data-field="tasks.'+j+'.actualDate" data-type="date" onclick="startEditCell(this)">'+(actualDateDisplay?actualDateDisplay:'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">点击选择日期</span>')+'</td>';
    }
    // ★ V0.7.1eo: "用时(工作日)"列已删除
    html+=_renderTaskScoreCell(plan,j);
    html+='<td class="editable col-supporters" data-field="tasks.'+j+'.supporters" data-type="text" onclick="startEditCell(this)">'+_renderSupportersCell(plan,j,t.supporters)+'</td>';
    html+='<td class="col-collab-status">'+_renderCollabStatusCell(plan,j,t.supporters)+'</td>';
    // ★ V0.7.1ew: "问题与挑战"列已删除（数据保留，Excel 导出不变）
    // ★ V0.7.1bz: 问题类型 + 需上级介入 列已删除
    // ★ V0.3.36: 备注说明(员工自填，新列)
    // ★ j83: 清洗脏数据
    var _cleanNewRemarks=_cleanPlaceholderText(t.remarks);
    html+='<td class="editable col-remarks" data-field="tasks.'+j+'.remarks" data-type="textarea" onclick="startEditCell(this)">'+(_cleanNewRemarks?(plan._revisions&&plan._revisions['tasks.'+j+'.remarks']?renderWPCellValue(plan,'tasks.'+j+'.remarks',_cleanNewRemarks):_h(_cleanNewRemarks)):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">所需支持</span>')+'</td>';
    var bossCanEdit=isMySubordinate(plan.name) || !!_wpViewingDeptMember;
    var _cleanNewBossFb=_cleanPlaceholderText(t.bossFeedback);
    html+='<td class="col-boss'+(bossCanEdit?' editable':'')+'"'+(bossCanEdit?' data-field="tasks.'+j+'.bossFeedback" data-type="textarea" onclick="startEditCell(this)"':'')+'>'+(_cleanNewBossFb?_h(_cleanNewBossFb):(plan._revisions&&plan._revisions['tasks.'+j+'.bossFeedback']?renderWPCellValue(plan,'tasks.'+j+'.bossFeedback',t.bossFeedback):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">上级建议</span>'))+'</td>';
    html+='</tr>';
  }

  // ★ V0.7.1cq: 始终在「本周新增」末尾追加一行空白占位任务行，点击任意单元格触发 addTaskRow
  // ★ Tiger 2026-12-29：计划已提交锁定（本人视图）时不再渲染占位新增行
  var _blankRowLocked=!!(plan.frozen&&!_wpViewingSubordinate&&!_wpViewingDeptMember);
  var _blankAfterIdx=carriedTasks.length>0?carriedTasks[carriedTasks.length-1]:(newTasks.length>0?newTasks[newTasks.length-1]:-1);
  var _blankRowClick='onclick="event.stopPropagation();addTaskRow('+_blankAfterIdx+')"';
  var _blankAddHtml='<tr class="wp-empty-row" style="background:#FAFCFD;cursor:pointer;transition:background .15s" onmouseover="this.style.background=\'#F0F7FC\'" onmouseout="this.style.background=\'#FAFCFD\'" data-empty-task="true">';
  _blankAddHtml+='<td class="col-num" style="text-align:center;color:var(--placeholder)"><button type="button" class="wp-row-action wp-row-action--add" '+_blankRowClick+' title="点击新增任务" aria-label="点击新增任务"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button></td>';
  _blankAddHtml+='<td class="col-status" style="color:var(--placeholder);text-align:center;cursor:pointer" '+_blankRowClick+'>选择</td>';
  _blankAddHtml+='<td class="col-work" style="color:var(--placeholder);font-style:normal;cursor:pointer" '+_blankRowClick+'>点击填写本周事项...</td>';
  _blankAddHtml+='<td class="col-goal" style="color:var(--placeholder);text-align:center;cursor:pointer" '+_blankRowClick+'>选择</td>';
  _blankAddHtml+='<td class="col-hours" style="color:var(--placeholder);text-align:center;cursor:pointer" '+_blankRowClick+'>点击选择日期</td>';
  _blankAddHtml+='<td class="col-hours" style="color:var(--placeholder);text-align:center;cursor:pointer" '+_blankRowClick+'>点击选择日期</td>';
  _blankAddHtml+='<td class="col-remaining" style="color:var(--placeholder);text-align:center">—</td>';
  _blankAddHtml+='<td class="col-hours" style="color:var(--placeholder);text-align:center;cursor:pointer" '+_blankRowClick+'>点击选择日期</td>';
  _blankAddHtml+='<td style="text-align:center;color:var(--placeholder)">—</td>';
  _blankAddHtml+='<td class="col-supporters" style="color:var(--placeholder);cursor:pointer" '+_blankRowClick+'>协同人</td>';
  _blankAddHtml+='<td class="col-collab-status" style="color:var(--placeholder);text-align:center;cursor:pointer" '+_blankRowClick+'>—</td>';
  _blankAddHtml+='<td class="col-remarks" style="color:var(--placeholder);cursor:pointer" '+_blankRowClick+'>所需支持</td>';
  _blankAddHtml+='<td class="col-boss" style="color:var(--placeholder);cursor:pointer" '+_blankRowClick+'>上级建议</td>';
  _blankAddHtml+='</tr>';
  if(!_blankRowLocked)html+=_blankAddHtml;

  html+='<tr class="wp-total-row">';
  html+='<td colspan="3" style="background:#f6f8fc"></td>'; // 序号+状态+任务项
  html+='<td style="background:#f6f8fc"></td>'; // 优先级
  html+='<td style="background:#f6f8fc"></td>'; // 启动日
  html+='<td style="background:#f6f8fc"></td>'; // 交付日
  html+='<td style="background:#f6f8fc"></td>'; // 剩余日
  html+='<td class="wp-total-score-label" style="text-align:right;padding-right:10px;background:#f6f8fc;color:#2A476A">积分合计</td>'; // 实际完成日
  html+='<td class="wp-total-score-value" style="text-align:center;background:#f6f8fc;font-weight:600;font-size:12px;color:#2A476A">'+taskScoreDisplay+'</td>'; // 积分
  html+='<td colspan="2" style="background:#f6f8fc"></td>'; // 协同人+协同状态
  html+='<td style="background:#f6f8fc"></td>'; // 所需支持
  html+='<td style="background:#f6f8fc"></td>'; // 上级阅评
  html+='</tr>';
  html+='</tbody></table></div></div></div>';

  // ===== 协同任务区域（独立表格，来自其他同事的协同请求）=====
  html+=_renderCollabTasksSection(plan);

  // ===== Feedback Sections =====
  html+='<div class="wp-feedback-sections">';
  
  // Section 1: Employee Weekly Summary
  var isEmployee = (currentUser && currentUser.name === plan.name);
  var isSupervisor = (_wpViewingSubordinate || _wpViewingDeptMember);
  var summaryContent = plan.weekSummary || '';
  var summaryUpdatedAt = plan.weekSummaryUpdatedAt || '';
  
  // ★ V0.7.1gs: AI 建议面板已整体移除（历史 plan.aiAnalysis 数据保留，导出 Excel 的 AI 分析建议列不受影响）

  html+='<div class="wp-feedback-section">';
  html+='<div class="wp-feedback-header">';
  html+='<span class="wp-feedback-title"><span style="display:inline-flex;vertical-align:-2px;margin-right:4px;color:#3B7DB4"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg></span>周工作小结</span>';
  html+='<span class="wp-feedback-meta">（必填，员工填写）</span>';
  if(summaryUpdatedAt) html+='<span class="wp-feedback-reviewer">更新于：'+summaryUpdatedAt+'</span>';
  html+='</div>';
  var summaryParts=_parseWPSummaryParts(summaryContent);
  var summaryFields=[
    {key:'achievements',id:'wpSummaryAchievements',label:'成果与收获：做成了什么？',placeholder:'本周主要完成了哪些工作，取得了哪些成果与收获…'},
    {key:'improvements',id:'wpSummaryImprovements',label:'不足与改进：哪里需要精进？',placeholder:'有哪些不足，以及准备如何改进…'},
    {key:'reflections',id:'wpSummaryReflections',label:'习得与感悟：你学到了什么？',placeholder:'本周有哪些新的习得、思考与感悟…'},
    {key:'innovation',id:'wpSummaryInnovation',label:'创新与合理化建议：你有哪些好的创新思考及建议？',placeholder:'有哪些创新做法、流程优化或合理化建议…'}
  ];
  var innovationOpen=_wpSummaryInnovationOpen||!!summaryParts.innovation;
  if(isEmployee){
    html+='<div class="wp-summary-grid'+(innovationOpen?' has-innovation':'')+'">';
    for(var sfi=0;sfi<summaryFields.length;sfi++){
      var sf=summaryFields[sfi];
      if(sf.key==='innovation')continue;
      html+='<div class="wp-summary-field"><label for="'+sf.id+'">'+sf.label+'</label><textarea id="'+sf.id+'" class="wp-summary-input" placeholder="'+sf.placeholder+'" onblur="saveWPSummaryParts()">'+_h(summaryParts[sf.key]||'')+'</textarea></div>';
    }
    html+='<div class="wp-summary-field" id="wpInnovationField" style="display:'+(innovationOpen?'block':'none')+'"><label for="wpSummaryInnovation">创新与合理化建议：你有哪些好的创新思考及建议？</label><textarea id="wpSummaryInnovation" class="wp-summary-input" placeholder="有哪些创新做法、流程优化或合理化建议…" onblur="saveWPSummaryParts()">'+_h(summaryParts.innovation||'')+'</textarea></div>';
    html+='</div>';
    html+='<div class="wp-summary-innovation-toggle"><button type="button" id="wpInnovationToggle" onclick="toggleWPSummaryInnovation()" aria-expanded="'+(innovationOpen?'true':'false')+'">'+(innovationOpen?'− 收起创新与合理化建议':'＋ 添加创新与合理化建议')+'</button></div>';
    // ★ V0.6.1.hd: 心情选择器 — 员工点击选择本周真实感受（最多2种）
    var currentMoods=[];
    if(Array.isArray(plan.moods)) currentMoods=plan.moods;
    else if(typeof plan.mood==='string' && plan.mood) currentMoods=plan.mood.split(',');
    var moods=[{key:'happy',emoji:'😊',label:'开心',cls:'mood-happy'},{key:'calm',emoji:'😌',label:'还好',cls:'mood-calm'},{key:'tired',emoji:'😩',label:'难过',cls:'mood-tired'},{key:'aggrieved',emoji:'😢',label:'委屈',cls:'mood-aggrieved'},{key:'silent',emoji:'😶',label:'沉默',cls:'mood-silent'}];
    html+='<div class="wp-mood-selector"><span class="wp-mood-label">本周状态：</span>';
    for(var mi=0;mi<moods.length;mi++){
      var m=moods[mi];
      var isSel=currentMoods.indexOf(m.key)>=0;
      html+='<span class="wp-mood-emoji '+m.cls+(isSel?' mood-selected':'')+'" data-mood-key="'+m.key+'" data-tip="'+m.label+'" onmousedown="event.preventDefault()" onclick="saveWPMood(\''+m.key+'\',this)" title="'+m.label+'">'+m.emoji+'</span>';
    }
    html+='</div>';
  }else if(summaryContent){
    html+='<div class="wp-summary-grid">';
    for(var sri=0;sri<summaryFields.length;sri++){
      var sr=summaryFields[sri];
      if(sr.key==='innovation'&&!summaryParts.innovation)continue;
      html+='<div class="wp-summary-field"><label>'+sr.label+'</label><div class="wp-summary-input wp-summary-readonly">'+_h(summaryParts[sr.key]||'（未填写）')+'</div></div>';
    }
    html+='</div>';
    // 上级看下属时显示其心情
    var moodRead=plan.mood||'';
    if(moodRead){
      var moodMap={happy:{emoji:'😊',label:'开心'},calm:{emoji:'😌',label:'还好'},tired:{emoji:'😩',label:'难过'},aggrieved:{emoji:'😢',label:'委屈'},pain:{emoji:'😭',label:'痛苦'},silent:{emoji:'😶',label:'沉默'}};
      var md=moodMap[moodRead];
      if(md) html+='<div class="wp-mood-display"><span class="wp-mood-display-emoji">'+md.emoji+'</span> '+md.label+'</div>';
    }
  }else{
    html+='<div class="wp-feedback-empty">员工暂未填写工作小结</div>';
  }
  html+='</div>';
  
  // Section 2: Supervisor Review
  var reviewContent = (plan.supervisorReview&&plan.supervisorReview.content)||'';
  var reviewStrengths = (plan.supervisorReview&&plan.supervisorReview.strengths)||'';
  var reviewExpectations = (plan.supervisorReview&&plan.supervisorReview.expectations)||'';
  // 兼容旧版单栏综合评价：未拆分前保留在左侧，确保历史内容不丢失。
  if(!reviewStrengths&&!reviewExpectations&&reviewContent)reviewStrengths=reviewContent;
  var reviewReviewer = (plan.supervisorReview&&plan.supervisorReview.reviewerName)||'';
  var reviewUpdatedAt = (plan.supervisorReview&&plan.supervisorReview.updatedAt)||'';
  
  html+='<div class="wp-feedback-section">';
  html+='<div class="wp-feedback-header">';
  html+='<span class="wp-feedback-title"><span style="display:inline-flex;vertical-align:-2px;margin-right:4px;color:#3B7DB4"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span>直属主管支持与反馈</span>';
  html+='<span class="wp-feedback-meta">（必填，直属上级填写）</span>';
  if(reviewReviewer) html+='<span class="wp-feedback-reviewer">评价人：'+_h(reviewReviewer)+'</span>';
  else if(isSupervisor&&!isEmployee) html+='<span class="wp-feedback-reviewer">（您可在此填写评价）</span>';
  html+='</div>';
  if(isSupervisor&&!isEmployee){
    html+='<div class="wp-summary-grid wp-supervisor-grid">';
    html+='<div class="wp-summary-field"><label for="wpSupervisorStrengths">亮点与进步：哪些值得肯定？</label><textarea id="wpSupervisorStrengths" class="wp-summary-input" placeholder="本周有哪些突出表现、进步或值得肯定的做法…" onblur="saveWPSupervisorReviewParts()">'+_h(reviewStrengths)+'</textarea></div>';
    html+='<div class="wp-summary-field"><label for="wpSupervisorExpectations">新的期望：如何更进一步？</label><textarea id="wpSupervisorExpectations" class="wp-summary-input" placeholder="对后续工作有哪些新的期望、改进方向或支持建议…" onblur="saveWPSupervisorReviewParts()">'+_h(reviewExpectations)+'</textarea></div>';
    html+='</div>';
    // ★ V0.6.1.hh: 奖牌选择器 — 上级点击选择整体评级
    var currentRating=plan.weeklyRating||'';
    var medals=[{key:'gold',emoji:'🥇',label:'金牌 +2',cls:'rating-gold'},{key:'silver',emoji:'🥈',label:'银牌 +1',cls:'rating-silver'},{key:'bronze',emoji:'🥉',label:'铜牌 0',cls:'rating-bronze'},{key:'warn',emoji:'⚠️',label:'待改进 -1',cls:'rating-warn'},{key:'danger',emoji:'⛔',label:'严重偏离 -2',cls:'rating-danger'}];
    html+='<div class="wp-rating-selector"><span class="wp-rating-label">整体评级：</span>';
    for(var ri=0;ri<medals.length;ri++){
      var md=medals[ri];
      html+='<span class="wp-rating-emoji '+md.cls+(currentRating===md.key?' rating-selected':'')+'" data-tip="'+md.label+'" onclick="saveWPRating(\''+md.key+'\',this)" title="'+md.label+'">'+md.emoji+'</span>';
    }
    html+='</div>';
  }else{
    // 员工查看自己的周计划时也固定显示双栏；未评价不再退回单栏空状态。
    var hasSupervisorReview=!!(reviewContent||reviewStrengths||reviewExpectations);
    var reviewEmptyLabel=hasSupervisorReview?'（未填写）':'暂未评价';
    html+='<div class="wp-summary-grid wp-supervisor-grid">';
    html+='<div class="wp-summary-field"><label>亮点与进步：哪些值得肯定？</label><div class="wp-summary-input wp-summary-readonly">'+_h(reviewStrengths||reviewEmptyLabel)+'</div></div>';
    html+='<div class="wp-summary-field"><label>新的期望：如何更进一步？</label><div class="wp-summary-input wp-summary-readonly">'+_h(reviewExpectations||reviewEmptyLabel)+'</div></div>';
    html+='</div>';
    // 非上级看下属时显示其评级
    var ratingRead=plan.weeklyRating||'';
    if(ratingRead){
      var ratingMap={gold:{emoji:'🥇',label:'金牌（优秀）'},silver:{emoji:'🥈',label:'银牌（良好）'},bronze:{emoji:'🥉',label:'铜牌（合格）'},warn:{emoji:'⚠️',label:'待改进'},danger:{emoji:'⛔',label:'严重偏离'}};
      var rd=ratingMap[ratingRead];
      if(rd) html+='<div class="wp-rating-display"><span class="wp-rating-display-emoji">'+rd.emoji+'</span> '+rd.label+'</div>';
    }
  }
  html+='</div>';
  
  // Section 3: Skip-level Suggestion
  var suggestionContent = (plan.skipLevelSuggestion&&plan.skipLevelSuggestion.content)||'';
  var suggestionReviewer = (plan.skipLevelSuggestion&&plan.skipLevelSuggestion.reviewerName)||'';
  var suggestionUpdatedAt = (plan.skipLevelSuggestion&&plan.skipLevelSuggestion.updatedAt)||'';
  
  html+='<div class="wp-feedback-section">';
  html+='<div class="wp-feedback-header">';
  html+='<span class="wp-feedback-title"><span style="display:inline-flex;vertical-align:-2px;margin-right:4px;color:#3B7DB4"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg></span>隔级主管支持与反馈</span>';
  html+='<span class="wp-feedback-meta">（选填，上级填写）</span>';
  if(suggestionReviewer) html+='<span class="wp-feedback-reviewer">建议人：'+_h(suggestionReviewer)+'</span>';
  else if(isSupervisor&&!isEmployee) html+='<span class="wp-feedback-reviewer">（您可在此填写建议）</span>';
  html+='</div>';
  if(isSupervisor&&!isEmployee){
    html+='<textarea class="wp-feedback-textarea" id="wpSkipLevelSuggestion" placeholder="如有其他建议或评价，请在此填写..." onblur="saveWPFeedback(\'skipLevelSuggestion\',this.value)">'+_h(suggestionContent)+'</textarea>';
  }else if(suggestionContent){
    html+='<div class="wp-feedback-textarea" style="background:var(--card-alt);cursor:default">'+_h(suggestionContent)+'</div>';
  }else{
    html+='<div class="wp-feedback-empty">暂无评价与建议</div>';
  }
  html+='</div>';
  
  html+='</div>';

  html+='</div>'; /* close wp-page-scroll */

  // ★ V0.6.1cd: 恢复排序前的原始plan.tasks
  if(_wpOrigTasks)plan.tasks=_wpOrigTasks;

  content.insertAdjacentHTML('beforeend',html);
  renderWPSubSelect();
  _arrangeWPToolbar();
  _initWPAutoResizeTextareas(content);

  // V0.6.3a: 编辑单元格会重绘周计划表。连续两帧锁定滚动位置，避免旧容器移除后浏览器
  // 滚动锚点与 smooth scroll 介入，造成页面上下跳动或横向回弹。
  var _newPageScroll=content.querySelector('.wp-page-scroll');
  var _newTableScroll=content.querySelector('.wp-table-x-scroll');
  function _restoreWPScrollPosition(){
    if(_newPageScroll)_newPageScroll.scrollTop=_savedScrollTop;
    if(_newTableScroll)_newTableScroll.scrollLeft=_savedScrollLeft;
  }
  _restoreWPScrollPosition();
  requestAnimationFrame(function(){
    _restoreWPScrollPosition();
    requestAnimationFrame(_restoreWPScrollPosition);
  });

  // 周计划表头吸顶：克隆表头，随页面纵滚显示并与任务表横滚同步。
  _bindWPStickyTableHeader(content);

  // ★ V0.5.67: 绑定拖拽事件
  setTimeout(function(){_bindWPDragEvents();},50);

  // ★ V0.6.4e: 动态提示统一由模块级单例管理，表格重绘或视图切换时不会残留在 document.body。
  setTimeout(function(){
    var th=content.querySelector('.dur-tooltip');
    if(!th)return;
    th.addEventListener('mouseenter',function(){
      _showWPTooltip(th,'注意：耗时统计系统已自动剔除周末及法定节假日。\n员工个人事假、病假等因素，由上级通过调整「计划完成时间」平衡。');
    });
    th.addEventListener('mouseleave',_clearWPTooltips);
    th.style.cursor='default';
  },10);

  // ★ V0.6.2d: 取消耗时单元格悬停弹窗（用户反馈无实际意义）
  // ★ V0.7.1ep: wp-grace-tip 宽限期 tooltip 已随"计分规则"卡一并删除（5工作日宽限期说明迁入"评分标准"卡注释）

  // ★ V0.5.0: 艾森豪威尔矩阵圆点点击跳转
  setTimeout(function(){
    content.querySelectorAll('.wp-em-dot').forEach(function(dot){
      dot.addEventListener('click',function(e){
        e.stopPropagation();
        var y=parseInt(dot.getAttribute('data-y'));
        var m=parseInt(dot.getAttribute('data-m'));
        var w=parseInt(dot.getAttribute('data-w'));
        if(!y||!m||!w)return;
        var yEl=document.getElementById('wpYear');
        if(yEl){yEl.value=y;syncYearLabel();}
        var mEl=document.getElementById('wpMonth');
        if(mEl){mEl.value=m;syncMonthLabel();}
        selectWP(y,m,w);
      });
    });
  },10);
  // ★ V0.6.1.gj: 周计划表格渲染完成后，更新协同人输入建议列表
  _refreshEmpDatalist();
}

// ★ V0.1.23: 审核并锁定 — 上级锁定下属周计划的核心三列
// ★ V0.6.1af: 上级锁定按钮独立状态，不直接 toggle 员工的提交锁定
function toggleWPFreeze(){
  if(!_wpCurrent||!_wpCurrent.plan){_showAlert('请先选择一个周计划');return;}
  var plan=_wpCurrent.plan;
  var myName=(currentUser&&currentUser.name)||'';
  if(plan.frozen && plan.frozenBy===myName){
    // 当前是上级自己锁定的，解除
    plan.frozen=false;
    plan.frozenBy=null;
    plan.frozenAt=null;
    showToast('⚠️ 已解除锁定：下属可重新修改');
  }else{
    // 当前未锁定或员工锁定的，上级接管锁定
    plan.frozen=true;
    plan.frozenAt=new Date().toISOString();
    plan.frozenBy=myName;
    showToast('✅ 已锁定：下属不能修改本周重点/优先级/计划完成日期');
  }
  plan.updatedAt=new Date().toISOString();
  saveWP(plan.year,plan.month,plan.week,plan);
  renderWPTable(plan); // 刷新按钮状态和视觉提示
}

// ★ V0.1.23: 判断某个字段是否被锁定（员工查看自己被上级锁定的计划时）
function isFieldFrozen(cell){
  // 锁定保护只对「员工查看自己的计划」生效
  if(_wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember)return false; // 上级/分享查看不受限
  var plan=_wpCurrent?_wpCurrent.plan:null;
  if(!plan)return false;
  var field=cell.dataset.field||'';
  // ★ V0.6.1ac: 双阶段锁定
  //   提交周行动项 → frozen=true → 锁定 work/goal/startDate/plannedDate（4列）
  //   提交周小结 → summarySubmittedAt 存在 → 额外锁定 actualDate
  if(field.indexOf('.actualDate')>0){
    // ★ Tiger 2026-12-29：小结提交且仍处于锁定态（上级未解除）→ actualDate 冻结；上级解除锁定后恢复可编辑
    return !!(plan.summarySubmittedAt && plan.frozen);
  }
  // ★ Tiger 2026-12-29：提交计划后状态列一并锁定（状态交给系统自动推导）
  return !!(plan.frozen) && (field.indexOf('.work')>0||field.indexOf('.goal')>0||field.indexOf('.startDate')>0||field.indexOf('.plannedDate')>0||field.indexOf('.status')>0);
}

// ========== 单元格编辑 ==========
function startEditCell(cell){
  // ★ V0.5.79b: 只读模式（被分享查看）
  if(_wpViewingShared){
    showToast('📖 只读模式 — 您仅能查看此周计划');
    return;
  }
  // ★ V0.5.55: 上级已完成评价，所有人锁定（直属/间接下属均不可修改）
  if(_wpCurrent.plan && _wpCurrent.plan.bossEvaluated){
    showToast('⚠️ 上级已完成评价，无法再修改');
    return;
  }
  // ★ V0.6.1cf: 修订模式已取消，上级查看下属时可编辑所有字段（锁定保护仍生效）
  // ★ V0.3.127: 锁定保护 — 员工查看自己的计划时，锁定的三列（工作内容/优先级/计划完成日期）不可编辑
  if(isFieldFrozen(cell)){showToast('⚠️ 该列已被锁定，无法修改');return;}
  // 查看下属时且修订模式开启：允许编辑所有字段
  if(_wpEditCell&&_wpEditCell!==cell)commitEditCell();
  // ★ V0.4.91: 自动"未完成"时锁定实际完成日期列（手动"未完成"不锁定）
  if(field&&field.indexOf('.actualDate')>=0&&_wpCurrent.plan&&_wpCurrent.plan.tasks){
    var _tfParts=field.split('.');
    if(_tfParts[0]==='tasks'){
      var _tfi=parseInt(_tfParts[1]);
      var _tft=_wpCurrent.plan.tasks[_tfi];
      if(_tft&&_tft.status==='未完成'&&!_tft._manualNotDone){
        showToast('⚠️ 逾期超5个工作日，系统自动判定为"未完成"，实际完成日期已锁定');
        return;
      }
    }
  }
  if(cell.classList.contains('editing'))return;
  var type=cell.dataset.type;
  var field=cell.dataset.field;
  // 如果是修订模式，先读取修订后的值
  // ★ V0.3.103: supporters 字段用原始数据值，避免渲染后的徽章文字(如"⏳ 待响应")污染原始值
  var cur;
  if(field&&field.indexOf('.supporters')>=0&&_wpCurrent.plan&&_wpCurrent.plan.tasks){
    var sfParts=field.split('.');
    cur=(_wpCurrent.plan.tasks[parseInt(sfParts[1])]&&_wpCurrent.plan.tasks[parseInt(sfParts[1])].supporters)||'';
  }else{
    cur=cell.textContent.replace(/来源[：:]?\s*\d{4}年\d{1,2}月第[1-5]周|点击填写|填写|选择|上级建议|备注|需要支持|所需支持|●/g,'').trim();
    // ★ V0.4.46: 旧状态值映射
    var _oldStatusMap={'✓完成':'已完成','⚙推进中':'进行中','⏸暂停':'延期交付','❌未完成':'暂缓 / 搁置'};
    if(_oldStatusMap[cur])cur=_oldStatusMap[cur];
  }
  // ★ V0.6.1cf: 修订值加载已取消，始终使用当前值

  var opts=cell.dataset.opts?cell.dataset.opts.split(','):[];

  cell.classList.add('editing');
  _wpEditCell=cell;

  if(type==='select'){
    var _isStatusField=field&&field.indexOf('.status')>=0;
    if(_isStatusField){
      // V0.4.49: 自定义彩色下拉（原生select无法显示彩色圆点）
      cell.innerHTML='<span style="color:'+((cur&&WP_STATUS_COLORS[cur])||'var(--text-hint)')+';font-size:11px">'+(cur||'--')+'</span>';
      var _dd=document.createElement('div');
      _dd.className='wp-custom-dropdown';
      var _onBody=null;
      _dd.style.cssText='display:block;position:fixed;z-index:9999;padding:6px 4px;border-radius:4px;border:1px solid rgba(200,205,212,.4);background:rgba(252,252,253,.95);backdrop-filter:blur(20px) saturate(1.4);box-shadow:0 4px 6px rgba(0,0,0,.04),0 10px 24px rgba(0,0,0,.08)';
      for(var si=0;si<opts.length;si++){
        (function(opt,clr){
          var _optDiv=document.createElement('div');
          _optDiv.className='wp-custom-option'+(opt===cur?' active':'');
          _optDiv.style.cssText='height:28px;font-size:12px;color:#0F2C4B;border-radius:4px;margin:1px 0;padding:0 10px;cursor:pointer;display:flex;align-items:center';
          _optDiv.innerHTML='<span style="color:'+clr+';margin-right:6px;font-size:12px">●</span>'+opt;
          _optDiv.onclick=function(){
            _dd.style.display='none';if(_dd.parentNode)_dd.parentNode.removeChild(_dd);
            if(_onBody)document.removeEventListener('click',_onBody);
            var _dot=document.createElement('span');_dot.style.color=clr;_dot.style.marginRight='4px';_dot.textContent='●';_dot.style.fontSize='11px';
            cell.innerHTML='';cell.appendChild(_dot);cell.appendChild(document.createTextNode(opt));
            commitEditCell();
          };
          _dd.appendChild(_optDiv);
        })(opts[si],WP_STATUS_COLORS[opts[si]]||'#9ca3af');
      }
      document.body.appendChild(_dd);
      var _cr=cell.getBoundingClientRect();_dd.style.left=(_cr.left-2)+'px';_dd.style.width=Math.max(_cr.width,120)+'px';
      _dd.style.top=(_cr.bottom+4)+'px';_dd.style.maxHeight=Math.min(window.innerHeight-_cr.bottom-8,200)+'px';
      _onBody=function(e){if(!_dd.contains(e.target)&&!cell.contains(e.target)){_dd.style.display='none';if(_dd.parentNode)_dd.parentNode.removeChild(_dd);document.removeEventListener('click',_onBody);cell.classList.remove('editing');_wpEditCell=null;if(_wpCurrent.plan)renderWPTable(_wpCurrent.plan);}};
      setTimeout(function(){document.addEventListener('click',_onBody);},0);
      return;
    }
    // 非状态字段：原生 select
    var _isGoalField=field&&field.indexOf('.goal')>=0;
    if(_isGoalField){
      // V0.4.56: 优先级自定义下拉 — 三色圆点，position:fixed 不遮挡触发器
      var _goalColor=WP_GOAL_COLORS[cur]||'';
      cell.innerHTML='<span style="color:'+(_goalColor||'var(--text-hint)')+';font-size:11px;font-weight:'+(cur?'500':'400')+'">'+(cur||'--')+'</span>';
      var _gdd=document.createElement('div');
      _gdd.className='wp-custom-dropdown';
      _gdd.style.cssText='display:block;position:fixed;z-index:9999;padding:6px 4px;border-radius:4px;border:1px solid rgba(200,205,212,.4);background:rgba(252,252,253,.95);backdrop-filter:blur(20px) saturate(1.4);box-shadow:0 4px 6px rgba(0,0,0,.04),0 10px 24px rgba(0,0,0,.08);min-width:130px';
      for(var gi=0;gi<opts.length;gi++){
        (function(opt,gclr){
          var _gOptDiv=document.createElement('div');
          _gOptDiv.className='wp-custom-option'+(opt===cur?' active':'');
          _gOptDiv.style.cssText='height:28px;font-size:12px;color:#0F2C4B;border-radius:4px;margin:1px 0;padding:0 10px;cursor:pointer;display:flex;align-items:center';
          _gOptDiv.innerHTML='<span style="color:'+gclr+';margin-right:6px;font-size:12px">●</span>'+opt;
          _gOptDiv.onclick=function(){
            _gdd.style.display='none';if(_gdd.parentNode)_gdd.parentNode.removeChild(_gdd);
            cell.innerHTML='<span style="color:'+gclr+';font-size:11px;font-weight:500">'+opt+'</span>';
            cell.classList.remove('editing');_wpEditCell=null;
            // 手动更新 plan 数据并保存
            var _gf=cell.dataset.field;
            if(_gf&&_wpCurrent.plan){var _gp=_gf.split('.');if(_gp[0]==='tasks'){var _gti=parseInt(_gp[1]);if(_wpCurrent.plan.tasks[_gti]){var _t=_wpCurrent.plan.tasks[_gti];_t[_gp[2]]=opt;if(_gp[2]==='status'){if(opt==='未完成'){_t._manualNotDone=true;}else{delete _t._manualNotDone;}if(opt==='暂缓 / 搁置'){_t._pausedAt=_getTodayStr();}else{delete _t._pausedAt;}}_wpCurrent.plan.updatedAt=new Date().toISOString();_calcWeekScore(_wpCurrent.plan);saveWP(_wpCurrent.plan.year,_wpCurrent.plan.month,_wpCurrent.plan.week,_wpCurrent.plan);setTimeout(function(){if(!_wpEditCell&&_wpCurrent.plan)renderWPTable(_wpCurrent.plan);},0);}}}
          };
          _gdd.appendChild(_gOptDiv);
        })(opts[gi],WP_GOAL_COLORS[opts[gi]]||'#9ca3af');
      }
      document.body.appendChild(_gdd);
      var _gcr=cell.getBoundingClientRect();_gdd.style.left=(_gcr.left-2)+'px';_gdd.style.width=Math.max(_gcr.width,130)+'px';
      _gdd.style.top=(_gcr.bottom+4)+'px';_gdd.style.maxHeight=Math.min(window.innerHeight-_gcr.bottom-8,160)+'px';
      setTimeout(function(){document.addEventListener('click',function _onGBody(e){if(!_gdd.contains(e.target)&&!cell.contains(e.target)){_gdd.style.display='none';if(_gdd.parentNode)_gdd.parentNode.removeChild(_gdd);document.removeEventListener('click',_onGBody);cell.classList.remove('editing');_wpEditCell=null;if(_wpCurrent.plan)renderWPTable(_wpCurrent.plan);}});},0);
      return;
    }
    var s='<select class="wp-cell-select" onchange="commitEditCell(this)"><option value="">--</option>';
    for(var i=0;i<opts.length;i++){
      s+='<option value="'+opts[i]+'"'+(opts[i]===cur?' selected':'')+'>'+opts[i]+'</option>';
    }
    s+='</select>';
    cell.innerHTML=s;
    var selEl=cell.querySelector('select');if(selEl){selEl.focus();selEl.addEventListener('blur',function(){commitEditCell(this);});}
  }else if(type==='textarea'){
    cell.innerHTML='<textarea class="wp-cell-textarea" onblur="commitEditCell()">'+_h(cur)+'</textarea>';
    var ta=cell.querySelector('textarea');if(ta){_wpBindLiveTaskPersistence(cell,ta);ta.focus();}
  }else if(type==='number'){
    cell.innerHTML='<input class="wp-cell-input" type="number" step="0.5" min="0" value="'+_h(cur)+'" onblur="commitEditCell()">';
    var inp=cell.querySelector('input');if(inp){_wpBindLiveTaskPersistence(cell,inp);inp.focus();}
  }else if(type==='date'){
    // 计划完成日期：HTML5 原生日历选择器
    var dateVal=cur;
    if(!dateVal&&field){
      var fparts=field.split('.');
      if(fparts[0]==='tasks'&&_wpCurrent.plan&&_wpCurrent.plan.tasks){
        var ti2=parseInt(fparts[1]);
        var t2=_wpCurrent.plan.tasks[ti2];
        if(t2&&t2.plannedDate)dateVal=t2.plannedDate;
      }
    }
    cell.innerHTML='<input class="wp-cell-input" type="date" value="'+_h(dateVal)+'" onblur="commitEditCell()" onchange="commitEditCell(this)">';
    var dEl=cell.querySelector('input');if(dEl){_wpBindLiveTaskPersistence(cell,dEl);dEl.focus();dEl.style.minWidth='120px';}
  }else{
    // ★ V0.6.1.gv: 协同人列 — chip 标签 + 自定义 portal 下拉
    var isSupporters=field&&field.indexOf('.supporters')>=0;
    if(isSupporters){
      cell.innerHTML='<div class="supporter-chip-editor" style="display:flex;flex-wrap:wrap;gap:3px;align-items:center;min-width:0;padding:2px 0"></div>';
      var editor=cell.querySelector('.supporter-chip-editor');
      var names=cur?cur.split(/[,，;；]/).filter(function(x){return x.trim();}):[];
      var seen={};
      for(var nx=0;nx<names.length;nx++){
        var nm=names[nx].trim();
        if(nm&&!seen[nm]){
          seen[nm]=true;
          var chip=document.createElement('span');
          chip.className='supporter-chip';
          chip.style.cssText='display:inline-flex;align-items:center;background:#E8F0FE;color:#1B6EC4;font-size:11px;font-weight:500;padding:2px 6px;border-radius:4px;gap:4px;white-space:nowrap';
          chip.innerHTML='<span>'+_h(nm)+'</span><span class="chip-x" style="cursor:pointer;opacity:.6;font-size:13px;line-height:1" onclick="this.parentNode.remove()">&times;</span>';
          editor.appendChild(chip);
        }
      }
      var inp=document.createElement('input');
      inp.type='text';inp.className='wp-cell-input';
      inp.setAttribute('autocomplete','off');
      inp.style.cssText='flex:1;min-width:40px;border:none;outline:none;font-size:12px;padding:2px 0;background:transparent';
      inp.placeholder='输入姓名后回车';

      // ★ V0.6.1.gv: 自定义下拉（portal 模式 - 挂 body 不被 td 截断）
      var dropdown=document.createElement('div');
      dropdown.className='supporter-dropdown';
      dropdown.style.cssText='display:none;position:fixed;z-index:99999;background:rgba(255,255,255,.8);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid #d1d5db;border-radius:4px;box-shadow:0 4px 12px rgba(0,0,0,.12);max-height:200px;overflow-y:auto;min-width:160px;font-size:12px;line-height:1';
      document.body.appendChild(dropdown);

      function positionDropdown(){
        // ★ V0.6.1.gw: 跟 cell 对齐(不是input),中线与单元格对齐
        var cellRect=cell.getBoundingClientRect();
        dropdown.style.left=cellRect.left+'px';
        dropdown.style.top=(cellRect.bottom+2)+'px';
        dropdown.style.minWidth=cellRect.width+'px';
      }
      function createChipFromInput(inputEl,forcedVal){
        var v=(forcedVal!==undefined?forcedVal:inputEl.value).trim();
        if(!v)return;
        var accounts=_supporterAccountsByName(v);
        if(!accounts.length){showToast('该员工暂无可用周计划账号，无法发起协同');inputEl.value='';return;}
        if(accounts.length>1){showToast('检测到重名账号，请先由管理员区分账号姓名后再发起协同');inputEl.value='';return;}
        if(editor.querySelectorAll('.supporter-chip').length>=2){showToast('最多只能设定 2 名协同人');inputEl.value='';return;}
        var chip2=document.createElement('span');
        chip2.className='supporter-chip';
        chip2.style.cssText='display:inline-flex;align-items:center;background:#E8F0FE;color:#1B6EC4;font-size:11px;font-weight:500;padding:2px 6px;border-radius:4px;gap:4px;white-space:nowrap';
        chip2.innerHTML='<span>'+_h(v)+'</span><span class="chip-x" style="cursor:pointer;opacity:.6;font-size:13px;line-height:1" onclick="this.parentNode.remove()">&times;</span>';
        editor.insertBefore(chip2,inputEl);
        if(forcedVal!==undefined){inputEl.value='';inputEl.focus();}
        else inputEl.value='';
      }
      function showDropdown(q){
        dropdown.innerHTML='';
        var pool=(typeof allEmployees!=='undefined'&&allEmployees&&allEmployees.length>0)?allEmployees:_getEmpDB();
        var hits=[];
        for(var i=0;i<pool.length;i++){
          var e=pool[i];if(!e||!e.name||_supporterAccountsByName(e.name).length!==1)continue;
          if(!q||e.name.indexOf(q)>=0){
            var dup=false;for(var j=0;j<hits.length;j++)if(hits[j].name===e.name){dup=true;break;}
            if(!dup)hits.push(e);
          }
        }
        if(hits.length===0){dropdown.style.display='none';return;}
        for(var k=0;k<Math.min(hits.length,8);k++){
          (function(emp){
            var item=document.createElement('div');
            // ★ Tiger 三个要求:行高1.0 + 12px同输入框 + 背景透白
            item.style.cssText='padding:5px 10px;cursor:pointer;font-size:12px;color:#1f2937;line-height:1;white-space:nowrap';
            item.textContent=emp.name;
            item.onmouseover=function(){item.style.background='rgba(232,240,254,.9)';};
            item.onmouseout=function(){item.style.background='transparent';};
            // ★ 用 mousedown 而非 click + preventDefault，避免 dropdown blur 关闭
            item.onmousedown=function(e){
              e.preventDefault();e.stopPropagation();
              createChipFromInput(inp,emp.name);
              dropdown.style.display='none';
            };
            dropdown.appendChild(item);
          })(hits[k]);
        }
        positionDropdown();
        dropdown.style.display='block';
      }
      // ★ focus 时不主动弹（避免空白显示全部员工）
      inp.addEventListener('focus',function(){if(inp.value)showDropdown(inp.value);});
      inp.addEventListener('input',function(){showDropdown(inp.value);});
      inp.addEventListener('keydown',function(e){
        if(e.key==='Enter'||e.key===','||e.key==='，'){
          e.preventDefault();
          createChipFromInput(inp);
          dropdown.style.display='none';
        }else if(e.key==='Escape'){
          dropdown.style.display='none';
        }
      });
      inp.addEventListener('blur',function(){
        setTimeout(function(){
          dropdown.style.display='none';
          if(dropdown.parentNode)dropdown.parentNode.removeChild(dropdown);
          commitEditCell(inp);
        },200);
      });
      editor.appendChild(inp);
      setTimeout(function(){inp.focus();},30);
    }else{
      cell.innerHTML='<input class="wp-cell-input" type="text" value="'+_h(cur)+'" onblur="commitEditCell()">';
      var inp2=cell.querySelector('input');if(inp2){_wpBindLiveTaskPersistence(cell,inp2);inp2.focus();}
    }
  }
}

async function commitEditCell(el){
  // el: when called from inline handler, receives the input/select/textarea element
  var cell=el?el.closest('td.editing'):_wpEditCell;
  if(!cell)return;
  try{
    var field=cell.dataset.field;
    var input=el||cell.querySelector('input,textarea,select');
    var newVal=input?input.value:'';
    // ★ V0.6.1.gl: 协同人 chip 编辑器 — 从 chips 收集姓名，逗号分隔
    if(field&&field.indexOf('.supporters')>=0){
      var chips=cell.querySelectorAll('.supporter-chip span:first-child');
      var names=[];
      for(var c=0;c<chips.length;c++){
        var n=chips[c].textContent.trim();
        if(n)names.push(n);
      }
      newVal=names.join(',');
    }

    // ★ V0.4.90m: 状态字段自定义下拉无 input，从 cell 文本提取
    if(!newVal && field && field.indexOf('.status')>=0){
      var tc=cell.textContent||'';
      var sMap={'已完成':'已完成','进行中':'进行中','延期交付':'延期交付','暂缓 / 搁置':'暂缓 / 搁置','未完成':'未完成'};
      for(var sk in sMap){if(tc.indexOf(sk)>=0){newVal=sMap[sk];break;}}
    }
    // ★ V0.5.54: 优先级字段自定义下拉无 input，从 cell 文本提取（防御性修复）
    if(!newVal && field && field.indexOf('.goal')>=0){
      var tc2=cell.textContent||'';
      for(var gi=0;gi<WP_GOAL_OPTIONS.length;gi++){if(tc2.indexOf(WP_GOAL_OPTIONS[gi])>=0){newVal=WP_GOAL_OPTIONS[gi];break;}}
    }

    cell.classList.remove('editing');
    _wpEditCell=null;

    // ★ V0.4.91i: 计划完成日期早于启动日期 → 弹窗警告并拒绝保存
    if(field&&field.indexOf('.plannedDate')>=0&&newVal&&_wpCurrent.plan&&_wpCurrent.plan.tasks){
      var _pp=field.split('.');
      if(_pp[0]==='tasks'){
        var _pti=parseInt(_pp[1]);
        var _pt=_wpCurrent.plan.tasks[_pti];
        if(_pt&&_pt.startDate&&newVal<_pt.startDate){
          await _showAlert('你正在输入的"计划完成日期"早于"启动日期"，请确认并重新输入。\n\n—\n\nThe planned completion date you entered is earlier than the start date. Please confirm and re-enter.','⚠️ 日期错误 / Date Error');
          // 恢复旧值并重新渲染
          setTimeout(function(){if(_wpCurrent.plan)renderWPTable(_wpCurrent.plan);},0);
          return;
        }
      }
    }

    console.log('[DEBUG commitEditCell] field='+field+' newVal="'+newVal+'" viewingSub='+_wpViewingSubordinate+' viewingShared='+_wpViewingShared+' planName='+(_wpCurrent.plan&&_wpCurrent.plan.name));
    if(field&&_wpCurrent.plan){
      var parts=field.split('.');
      if(parts[0]==='tasks'){
        var ti=parseInt(parts[1]);
        if(_wpCurrent.plan.tasks[ti]){
          // ★ V0.6.1cf: 修订模式已取消，直接更新字段值
          var oldVal=_wpCurrent.plan.tasks[ti][parts[2]];
          _wpCurrent.plan.tasks[ti][parts[2]]=newVal;
          console.log('[DEBUG commitEditCell] UPDATED tasks['+ti+'].'+parts[2]+': "'+oldVal+'" → "'+newVal+'"');
          // ★ V0.4.91: 自动状态识别（新积分规则+工作日宽限期）
          if(parts[2]==='actualDate' && newVal){
            var tsk=_wpCurrent.plan.tasks[ti];
            var pDate=tsk.plannedDate;
            if(tsk.status==='暂缓 / 搁置'){
              // 保持用户手动状态，不做自动判断
            }else if(tsk.status==='未完成' && tsk._manualNotDone){
              // 手动"未完成"→终止计算时间，但允许填实际日期来恢复
              if(pDate){
                if(newVal<=pDate){
                  tsk.status='已完成';delete tsk._manualNotDone;
                }else{
                  var _ovd=_countWorkdays(pDate,newVal);
                  if(_ovd>5){tsk.status='未完成';delete tsk._manualNotDone;}
                  else{tsk.status='延期交付';delete tsk._manualNotDone;}
                }
              }
            }else if(pDate){
              if(newVal<=pDate){
                tsk.status='已完成';
              }else{
                var _ovd2=_countWorkdays(pDate,newVal);
                if(_ovd2>5){tsk.status='未完成';delete tsk._manualNotDone;}
                else{tsk.status='延期交付';}
              }
            }
          } else if(parts[2]==='actualDate' && !newVal){
            // ★ V0.5.48: 清空实际完成日期 → 状态自动恢复为"进行中"（暂缓 / 搁置保留）
            var tsk=_wpCurrent.plan.tasks[ti];
            if(tsk.status!=='暂缓 / 搁置'){
              tsk.status='进行中';
              delete tsk._manualNotDone;
            }
          }
        }
      }
      _wpCurrent.plan.updatedAt=new Date().toISOString();
      _calcWeekScore(_wpCurrent.plan); // ★ V0.4.91b: 先计算状态再保存
      saveWP(_wpCurrent.plan.year,_wpCurrent.plan.month,_wpCurrent.plan.week,_wpCurrent.plan);
    }
  }catch(e){
    if(cell)cell.classList.remove('editing');
    _wpEditCell=null;
  }
  setTimeout(function(){ if(!_wpEditCell&&_wpCurrent.plan){console.log('[DEBUG commitEditCell] re-rendering — plan tasks[0].work='+(_wpCurrent.plan.tasks[0]&&_wpCurrent.plan.tasks[0].work));renderWPTable(_wpCurrent.plan);} }, 0);
}

// ========== 工具栏操作 ==========
// 将当前页面仍存在的编辑控件强制写回 plan。不能只依赖 blur/_wpEditCell：点击顶部按钮时，浏览器事件顺序可能已清空编辑标记。
function _wpFlushVisibleEdits(){
  var p=_wpCurrent&&_wpCurrent.plan;
  var root=document.getElementById('wpContent');
  if(!p||!p.tasks||!root)return false;
  var changed=false;
  var cells=root.querySelectorAll('td[data-field]');
  for(var i=0;i<cells.length;i++){
    var cell=cells[i], field=cell.dataset.field||'';
    var control=cell.querySelector('input,textarea,select');
    if(!control||field.indexOf('tasks.')!==0)continue;
    var parts=field.split('.'), ti=parseInt(parts[1]), prop=parts[2];
    if(isNaN(ti)||!prop||!p.tasks[ti])continue;
    var value=control.value;
    if(prop==='work')value=_stripCarriedFromLabels(value);
    if(prop==='supporters'){
      var chips=cell.querySelectorAll('.supporter-chip span:first-child');
      if(chips.length){
        var names=[];
        for(var c=0;c<chips.length;c++){var name=chips[c].textContent.trim();if(name)names.push(name);}
        value=names.join(',');
      }
      // 非编辑状态下 td 的 textContent 会包含“待响应”等渲染徽章，不能把它保存回数据层。
      value=_normalizeSupportersValue(value);
    }
    if(p.tasks[ti][prop]!==value){
      p.tasks[ti][prop]=value;
      changed=true;
    }
  }
  if(changed){
    p.updatedAt=new Date().toISOString();
    _calcWeekScore(p);
    _wpData[makeWPId(p.year,p.month,p.week)]=p;
  }
  return changed;
}

// 工具栏“保存并返回首页”必须独立处理：心情操作会保留输入焦点，离开前由 DOM 级兜底提交所有可见编辑值。
async function saveWPAndGoHome(){
  // ★ V0.7.1ch: 立即 goHome + 后台保存 — 用户感知 < 100ms
  // 旧版慢的原因：先等云端 PATCH 1-2s，用户感觉卡 2-3 秒
  try{
    var p=_wpCurrent&&_wpCurrent.plan;
    if(!p||!_wpCurrent.year||_wpViewingShared){
      goHome();
      return;
    }

    // ★ 强制 DOM 扫描 — 直接从页面上所有 td[data-field] 读取可见值
    var root=document.getElementById('wpContent');
    var scannedAny=false;
    if(root&&p.tasks){
      var cells=root.querySelectorAll('td[data-field]');
      for(var ci=0;ci<cells.length;ci++){
        var cell=cells[ci], field=cell.dataset.field||'';
        if(field.indexOf('tasks.')!==0)continue;
        var parts=field.split('.'), ti=parseInt(parts[1]), prop=parts[2];
        if(isNaN(ti)||!prop||!p.tasks[ti])continue;
        var ctrl=cell.querySelector('input,textarea,select');
        var value=ctrl?ctrl.value:cell.textContent.replace(/点击填写|选择|点击选择日期|备注|需要支持|所需支持|上级建议/g,'').trim();
        if(prop==='work')value=_stripCarriedFromLabels(value);
        if(prop==='supporters'){
          var chips=cell.querySelectorAll('.supporter-chip span:first-child');
          if(chips.length){var names=[];for(var cx=0;cx<chips.length;cx++){var n=chips[cx].textContent.trim();if(n)names.push(n);}value=names.join(',');}
          value=_normalizeSupportersValue(value);
        }
        if(value!==p.tasks[ti][prop]){
          p.tasks[ti][prop]=value;
          scannedAny=true;
        }
      }
    }

    // 也提交当前编辑中的 cell（与扫描合并，去除冗余 _wpFlushVisibleEdits 二次扫描）
    if(_wpEditCell){await commitEditCell();}

    p.updatedAt=new Date().toISOString();
    _calcWeekScore(p);
    var id=makeWPId(p.year,p.month,p.week);
    _wpData[id]=p;

    // 先写 localStorage（同步 IO 必须等），再触发跳转
    localStorage.setItem(getWPLocalStorageKey(),JSON.stringify(_wpData));

    if(window.hwmPlans){
      if(await saveWPData(id)){showToast('周计划已同步');goHome();}
      return;
    }
    // ★ V0.7.1ch: 立即跳转，用户感知零延迟
    goHome();

    // 后台异步推云端（不再阻塞用户）
    setTimeout(function(){
      saveWPData(id).then(function(){
        if(typeof showToast==='function'&&scannedAny){
          showToast('💾 周计划已保存到云端','success');
        }
      }).catch(function(e){
        console.error('[WP] 后台云端保存失败:',e);
        if(typeof showToast==='function'){
          showToast('⚠️ 本地已保存，云端同步失败','warning');
        }
      });
    },0);
  }catch(e){
    console.error('[WP] 保存并返回首页失败:',e);
    if(typeof showToast==='function')showToast('⚠️ 周计划保存失败，请重试','warning');
    goHome();
  }
}

// ★ V0.1.35: 「完成提交」按钮 — 记录首次提交时间并保存
async function submitWPPlan(){
  var p=_wpCurrent.plan;if(!p){_showAlert('请先选择一个周计划');return;}
  // ★ V0.6.1bs: 提交前自动删除空行（本周重点行动项为空的任务行）
  if(p.tasks&&p.tasks.length){
    var beforeCount=p.tasks.length;
    p.tasks=p.tasks.filter(function(t){return t.work&&t.work.trim();});
    var removed=beforeCount-p.tasks.length;
    if(removed>0){console.log('[submitWPPlan] 自动删除空行: '+removed+' 行');}
  }
  // ★ Tiger 2026-12-29：文案对齐新锁定模型——提交后任务行锁定，撤回后可改
  var ok=await _showConfirm('确认提交周计划？\n\n提交后将记录提交时间，任务行（状态/任务项/优先级/启动日/交付日）将自动锁定，如需修改请先撤回提交。'+'\n\n—\n\nConfirm submission?\n\nSubmission time will be recorded and task rows will be locked. Withdraw to edit again.','注意 / Attention');
  if(!ok)return;
  p.firstSubmittedAt=new Date().toISOString();
  // ★ V0.1.57: 提交即自动锁定三列（员工自己不能改），等同上级锁定效果
  p.frozen=true;
  p.frozenAt=new Date().toISOString();
  p.frozenBy=(currentUser&&currentUser.name)||'';
  p.updatedAt=new Date().toISOString();
  // ★ V0.6.1cd: 提交后自动按优先级排序
  if(p.tasks&&p.tasks.length>0){
    p.tasks.sort(function(a,b){var va=WP_PRIORITY_ORDER[a.goal]||99,vb=WP_PRIORITY_ORDER[b.goal]||99;return va-vb;});
  }
  saveWP(p.year,p.month,p.week,p);
  _calcWeekScore(p);
  renderWPTable(p);
  showToast('✅ 已提交并锁定，已自动按优先级排序');
}

// ★ V0.1.44: 撤销提交 — 清除提交时间戳+解除锁定，允许员工重新提交
async function undoWPSubmit(){
  var p=_wpCurrent.plan;if(!p){return;}
  // ★ V0.6.1ad: 运行时守卫 — 上级已评价不能撤回
  if(p.bossEvaluated){_showAlert('上级已完成评价，无法撤回周计划。');return;}
  // ★ V0.6.1ad: 运行时守卫 — 需先撤回周小结
  // ★ Tiger 2026-12-29：小结已提交且仍锁定时不可撤回计划（员工不可自助撤小结，需上级解除锁定）
  if(p.summarySubmittedAt&&p.frozen){_showAlert('周小结已提交，计划已锁定。如需修改，请联系上级解除锁定。');return;}
  if(p.summarySubmittedAt){_showAlert('请先撤回周小结，再撤回周计划。');return;}
  // ★ V0.6.1ad: 运行时守卫 — 上级已锁定不能撤回
  var myName=(currentUser&&currentUser.name)||'';
  if(p.frozen && p.frozenBy && p.frozenBy!==myName){_showAlert('上级已锁定周计划，请联系上级解除锁定后再撤回。');return;}
  var ok=await _showConfirm('确认撤销本次提交？\n\n撤销后：\n① 首次提交时间将被清除\n② 锁定将解除，可重新修改\n③ 最终提交时间以最后一次提交为准。'+'\n\n—\n\nConfirm undo?\n\nAfter undo:\n① First submission timestamp will be cleared\n② Locks will be released, allowing re-edit\n③ Final submission time will be based on the last submission.','注意 / Attention');
  if(!ok)return;
  p.firstSubmittedAt=null;
  // ★ V0.1.57: 撤销同时解除锁定（仅限自己提交触发的锁定；不解除上级手动锁定）
  var myName=(currentUser&&currentUser.name)||'';
  if(p.frozen && (!p.frozenBy || p.frozenBy===myName)){
    p.frozen=false;
    p.frozenAt=null;
  }
  p.updatedAt=new Date().toISOString();
  saveWP(p.year,p.month,p.week,p);
  _calcWeekScore(p);
  renderWPTable(p);
  showToast('↩ 已撤销提交并解锁，可重新修改后再提交');
}

// ★ V0.1.41: 员工完成周工作小结（记录小结时间用于考勤积分）+ 锁定三列
async function submitWPWeekSummary(){
  var p=_wpCurrent.plan;if(!p){_showAlert('请先选择一个周计划');return;}
  // 检查是否已填写小结
  if(!p.weekSummary||!p.weekSummary.trim()){
    _showAlert('请先在下方「周工作小结」区域填写本周工作总结后再点击「完成小结」。');
    return;
  }
  // ★ Tiger 2026-12-29：文案对齐新模型——小结提交后整计划锁定，需上级解除锁定
  var confirmed=await _showConfirm('确认完成本周工作小结？<br><br>提交后将记录完成时间用于考勤积分计算，同时整个计划将锁定，如需修改请联系上级解除锁定。<br><br>—<br><br>Confirm completion of this week\'s work summary?<br><br>After submission, the completion time will be recorded for attendance score calculation, and the whole plan will be locked. Contact your manager to unlock for edits.','工作小结确认 / Work Summary Confirmation');
  if(!confirmed)return;
  p.summarySubmittedAt=new Date().toISOString();
  // ★ V0.3.126: 完成小结也锁定三列
  p.frozen=true;
  p.frozenAt=new Date().toISOString();
  p.frozenBy=(currentUser&&currentUser.name)||'';
  p.updatedAt=new Date().toISOString();
  saveWP(p.year,p.month,p.week,p);
  _calcWeekScore(p);
  renderWPTable(p);
  showToast('✅ 工作小结已完成，三列已锁定');
}

// ★ V0.6.1z: 撤回周小结 — 清除小结提交时间戳+解除自锁定
async function undoWPWeekSummary(){
  var p=_wpCurrent.plan;if(!p){return;}
  // ★ V0.6.1aa: 运行时守卫 — 上级已评价不能撤回
  if(p.bossEvaluated){_showAlert('上级已完成评价，无法撤回周小结。');return;}
  // ★ Tiger 2026-12-29：小结提交后员工不可自助撤回，需上级解除锁定
  if(p.summarySubmittedAt&&p.frozen&&!_wpViewingSubordinate&&!_wpViewingDeptMember){_showAlert('周小结已提交并锁定。如需修改，请联系上级解除锁定。');return;}
  var ok=await _showConfirm('确认撤回周工作小结？\n\n撤回后：\n① 小结提交时间将被清除\n② 锁定将解除，可重新修改后再提交。'+'\n\n—\n\nConfirm undo summary?\n\nAfter undo:\n① Summary submission timestamp will be cleared\n② Locks will be released, allowing re-edit and re-submit.','注意 / Attention');
  if(!ok)return;
  p.summarySubmittedAt=null;
  var myName=(currentUser&&currentUser.name)||'';
  if(p.frozen && (!p.frozenBy || p.frozenBy===myName)){
    p.frozen=false;
    p.frozenAt=null;
  }
  p.updatedAt=new Date().toISOString();
  saveWP(p.year,p.month,p.week,p);
  _calcWeekScore(p);
  renderWPTable(p);
  showToast('↩ 周小结已撤回，可重新修改后再提交');
}

// ★ V0.1.35: 计算本周截止时间（周六12:00）
function _getWeekDeadline(year,month,week){
  // 找到本周六的日期
  var jan4=new Date(year,0,4); // ISO周：1月4日所在的周是第1周
  var jan4Day=jan4.getDay()||7; // 周日=7
  var week1Mon=new Date(jan4); week1Mon.setDate(jan4.getDate()-(jan4Day-1));
  var weekFri=new Date(week1Mon); weekFri.setDate(week1Mon.getDate()+(week-1)*7+4); // +4 = 周五
  var sat=new Date(weekFri); sat.setDate(weekFri.getDate()+1); // 周六
  sat.setHours(12,0,0,0);
  return sat;
}

// ★ V0.6.1.iy: 法定节假日豁免 — 提交截止时间恰逢法定节假日即免除扣分
function _isDeadlineHoliday(year,month,week){
  var sat=_getWeekDeadline(year,month,week);
  var dateStr=sat.getFullYear()+'-'+String(sat.getMonth()+1).padStart(2,'0')+'-'+String(sat.getDate()).padStart(2,'0');
  var hy=CN_HOLIDAYS[year];
  if(hy&&hy._hSet&&hy._hSet.has(dateStr))return true;
  return false;
}

// ★ V0.1.35: 判断提交/评价是否按时
// 返回: "on_time" | "late" | "exempted" | "pending"
function _checkSubmissionStatus(plan,type){
  // type: "submit" 或 "review"
  if(type==='submit'){
    if(plan.exempted)return 'exempted';
    if(!plan.firstSubmittedAt)return 'pending';
    var deadline=_getWeekDeadline(plan.year,plan.month,plan.week);
    return new Date(plan.firstSubmittedAt)<=deadline?'on_time':'late';
  }else if(type==='review'){
    if(!plan.bossReviewedAt)return 'pending';
    // 上级评价截止：下周一12:00
    var sat=_getWeekDeadline(plan.year,plan.month,plan.week);
    var mon12=new Date(sat); mon12.setDate(sat.getDate()+2); mon12.setHours(12,0,0,0);
    return new Date(plan.bossReviewedAt)<=mon12?'on_time':'late';
  }
  return 'pending';
}

// ★ V0.6.1ac: 判断周小结是否按时提交
function _checkSummarySubmissionStatus(plan){
  if(plan.exempted)return 'exempted';
  if(!plan.summarySubmittedAt)return 'pending';
  var deadline=_getWeekDeadline(plan.year,plan.month,plan.week);
  return new Date(plan.summarySubmittedAt)<=deadline?'on_time':'late';
}

// ★ V0.1.35: 评分存储 (localStorage: wp_scores_{uid}_{year})
// ★ Plan 62 积分角色周期（Tiger 2026-12-28）：中心级负责人(center_head)只算季度目标计划积分；
// 部门级负责人(dept_manager)只算月度目标计划积分；其他角色（含模块主管/一般职员/专家顾问等）只算周工作计划积分。
// 年度计划对所有角色均不计分。状态推导对所有周期照常执行，仅积分计算与年度聚合按角色门控。
function _scorePeriodForUser(user){
  user=user||currentUser||{};
  var role='';
  try{role=(typeof getUserOrgRole==='function')?getUserOrgRole(user):((user&&user.org_role)||'');}catch(e){role=(user&&user.org_role)||'';}
  if(role==='center_head')return 'quarter';
  if(role==='dept_manager')return 'month';
  return 'week';
}
// 按姓名解析其积分周期（先 USERS，再退 currentUser）
function _scorePeriodForName(name){
  if(name&&typeof USERS!=='undefined'){
    for(var uid in USERS){if(USERS[uid]&&USERS[uid].name===name)return _scorePeriodForUser(USERS[uid]);}
  }
  return _scorePeriodForUser(currentUser||{});
}
// 周视图查看对象（自己/下属/共享）的积分周期
function _scorePeriodForViewedUser(){
  var name='';
  try{name=(typeof getViewedUserEmp==='function'&&getViewedUserEmp())?(getViewedUserEmp().name||''):'';}catch(e){name='';}
  if(!name)name=(currentUser&&currentUser.name)||'';
  return _scorePeriodForName(name);
}
// 年度聚合积分时按角色积分周期取计划源：中心级→季度、部门级→月度、其他→周
function _getPlansForScorePeriod(year){
  var period=_scorePeriodForViewedUser();
  var plans=[];
  if(period==='quarter'){
    if(typeof getPPPlan==='function'){for(var q=1;q<=4;q++){var pq=getPPPlan('quarter',year,q,null);if(pq)plans.push(pq);}}
  }else if(period==='month'){
    if(typeof getPPPlan==='function'){for(var m=1;m<=12;m++){var pm=getPPPlan('month',year,null,m);if(pm)plans.push(pm);}}
  }else{
    if(typeof getWP==='function'){for(var mm=1;mm<=12;mm++){for(var w=1;w<=5;w++){var pw=getWP(year,mm,w);if(pw)plans.push(pw);}}}
  }
  return plans;
}

function _getAnnualScores(uid,year){
  if(!uid||!year)return null;
  try{
    var key=(window.hwmPlans?'wp_scores_v2_'+hwmPlans.viewer+'_':'wp_scores_')+uid+'_'+year;
    var raw=localStorage.getItem(key);
    if(raw){
      var parsed=JSON.parse(raw);
      // ★ V0.6.1x: 如果存在旧格式的 total/deducted 但缺少新分类字段，清除旧数据确保净积分正确
      if(parsed.total!==undefined||parsed.deducted!==undefined){
        var hasNewFields=false;
        for(var wid in parsed.weeks){if(parsed.weeks[wid].onTimeScore!==undefined){hasNewFields=true;break;}}
        if(!hasNewFields){delete parsed.total;delete parsed.deducted;delete parsed.net;}
      }
      return parsed;
    }
  }catch(e){}
  return {year:year,net:0,weeks:{}};
}

function _saveAnnualScores(uid,year,scores){
  if(!uid||!year)return;
  try{
    var key=(window.hwmPlans?'wp_scores_v2_'+hwmPlans.viewer+'_':'wp_scores_')+uid+'_'+year;
    localStorage.setItem(key,JSON.stringify(scores));
  }catch(e){console.warn('_saveAnnualScores failed',e);}
}

// ★ V0.1.35: 计算本周得分
// ★ V0.7.1ep: 试用期豁免（_isScoreTrialPeriod）已随提交积分机制一并删除

function _calcWeekScore(plan,scoreOwner){
  if(!plan||!plan.year)return;
  var uid=scoreOwner||plan.name||getViewedUserEmp().name||(currentUser&&currentUser.name);
  if(!uid)return;
  var year=plan.year;
  var weekId=makeWPId(plan.year,plan.month,plan.week);
  var scores=_getAnnualScores(uid,year);
  if(!scores.weeks)scores.weeks={};

  var subStatus=_checkSubmissionStatus(plan,'submit');
  var sumStatus=_checkSummarySubmissionStatus(plan);
  var revStatus=_checkSubmissionStatus(plan,'review');
  var weekScore=0;
  // ★ 积分角色门控（Tiger 2026-12-28）：仅「周」积分角色计算周任务积分；状态推导不受门控影响
  var _allowWeekScore=_scorePeriodForViewedUser()==='week';

  // ★ 分类统计（用于明细面板）
  var onTimeScore=0,overdueScore=0,notDoneScore=0,reviewScore=0;

  // ★ V0.6.1.iy: 法定节假日豁免 — 周六截止日恰逢法定节假日，提交状态标记为豁免（仅影响统计，不影响积分）
  if(_isDeadlineHoliday(plan.year,plan.month,plan.week))plan.exempted=true;

  // ★ V0.7.1ep: 计划/小结按时提交的积分机制已取消（Tiger 2026-09-02 指令）——仅保留 submittedStatus/summaryStatus 状态记录，供统计面板计数

  // 评价奖励（仅上级已完成时给下属加分）
  if(revStatus==='on_time'&&_allowWeekScore){weekScore+=2;reviewScore=2;}

  // ★ V0.4.91: 任务完成评分（新积分规则+5工作日宽限期+法定节假日排除）
  var taskScore=0;
  var _taskScores=[];
  if(plan.tasks){
    for(var ti=0;ti<plan.tasks.length;ti++){
      var tt=plan.tasks[ti];
      var pts=0;
      // 跳过：空行、协同任务（非责任人）、无优先级、无计划日期
      if(!tt.work||!tt.work.trim()){_taskScores.push(0);continue;}
      if(tt.collab_from){_taskScores.push(0);continue;}
      if(!tt.goal||!tt.plannedDate){_taskScores.push(0);continue;}

      var sc=_TASK_SCORE_MAP[tt.goal];
      if(!sc){_taskScores.push(0);continue;}

      var actualDate=tt.actualDate||'';
      var today=_getTodayStr();

      if(tt.status==='暂缓 / 搁置'){
        // 暂缓 / 搁置 → 0分，不自动判定
        pts=0;
      }else if(tt.status==='未完成' && tt._manualNotDone){
        // 用户手动选择"未完成"→ 终止计算时间，积分=0
        pts=0;
      }else if(actualDate){
        // ★ 有实际完成日期
        if(actualDate<=tt.plannedDate){
          tt.status='已完成'; pts=sc.onTime;
        }else{
          var wdOverdue=_countWorkdays(tt.plannedDate,actualDate);
          if(wdOverdue>5){
            tt.status='未完成'; delete tt._manualNotDone; pts=sc.notDone;
          }else{
            tt.status='延期交付'; pts=sc.overdue;
          }
        }
      }else{
        // ★ 无实际完成日期 → 按今天判定
        if(today<=tt.plannedDate){
          tt.status='进行中'; pts=0;
        }else{
          var wdPassed=_countWorkdays(tt.plannedDate,today);
          if(wdPassed>5){
            tt.status='未完成'; delete tt._manualNotDone; pts=sc.notDone;
          }else{
            tt.status='进行中'; pts=0;
          }
        }
      }
      // ★ 积分角色门控：非「周」积分角色积分清零，但上方状态推导已完成
      if(!_allowWeekScore)pts=0;
      if(tt.status==='已完成')onTimeScore+=pts;
      else if(tt.status==='延期交付')overdueScore+=pts;
      else if(tt.status==='未完成'&&!tt._manualNotDone)notDoneScore+=pts;
      taskScore+=pts;
      _taskScores.push(pts);
    }
  }
  plan._taskScores=_taskScores;
  weekScore+=taskScore;

  // ★ V0.6.1.hh: 上级评级加分（金+2 银+1 铜0 待改-1 严重-2）
  // 奖牌选择即为有效评级；撤销完整评价或再次点击同一奖牌都会清空 weeklyRating，因此空值不会参与积分。
  var ratingScore=0;
  var ratingMap={gold:2, silver:1, bronze:0, warn:-1, danger:-2};
  var effectiveRating=plan.weeklyRating||'';
  if(effectiveRating && ratingMap[effectiveRating]!==undefined && _allowWeekScore){
    ratingScore=ratingMap[effectiveRating];
  }
  weekScore+=ratingScore;

  // 豁免时归零
  if(plan.exempted)weekScore=0;

  // 记录本周（含明细）— ★ V0.7.1ep: 保留 submittedStatus/summaryStatus 供统计；不再记录提交积分字段
  scores.weeks[weekId]={
    submittedStatus:subStatus, summaryStatus:sumStatus, reviewedStatus:revStatus,
    exempted:!!plan.exempted, score:weekScore,
    taskScore:taskScore,
    onTimeScore:onTimeScore, overdueScore:overdueScore,
    notDoneScore:notDoneScore,
    reviewScore:reviewScore,
    ratingScore:ratingScore, weeklyRating:effectiveRating
  };

  // 重新汇总（含明细 + 兼容旧数据）— ★ V0.7.1ep: 提交按时/延迟积分不再计入净积分
  var totalOnTime=0,totalOverdue=0,totalNotDone=0,totalReview=0,totalRating=0,legacyScore=0;
  var medalCounts={gold:0,silver:0,bronze:0,warn:0,danger:0};
  for(var wid in scores.weeks){
    var ws=scores.weeks[wid];
    var hasNewFields=(ws.onTimeScore!==undefined)||(ws.lateSubmitScore!==undefined);
    if(hasNewFields){
      totalOnTime+=ws.onTimeScore||0;
      totalOverdue+=ws.overdueScore||0;
      totalNotDone+=ws.notDoneScore||0;
      totalReview+=ws.reviewScore||0;
      totalRating+=ws.ratingScore||0;
      if(ws.weeklyRating&&medalCounts[ws.weeklyRating]!==undefined)medalCounts[ws.weeklyRating]++;
    }else{
      legacyScore+=ws.score||0;
    }
  }
  scores.totalOnTime=totalOnTime; scores.totalOverdue=totalOverdue;
  scores.totalNotDone=totalNotDone;
  scores.totalReview=totalReview;
  scores.totalRating=totalRating; scores.medalCounts=medalCounts;
  scores.legacyScore=legacyScore;
  // ★ V0.7.1ep: 清除历史提交积分汇总字段（防止旧数据残留显示）
  delete scores.totalLateSubmit; delete scores.totalOnTimeSubmit;
  scores.net=totalOnTime+totalOverdue+totalNotDone+totalReview+totalRating+legacyScore;
  _saveAnnualScores(uid,year,scores);
  return scores;
}

// ★ V0.1.35: 豁免切换（上级操作）
function toggleWPExemption(){
  var p=_wpCurrent.plan;if(!p)return;
  if(!_wpViewingSubordinate&&!_wpViewingDeptMember){
    _showAlert('仅上级可操作豁免');
    return;
  }
  p.exempted=!p.exempted;
  if(p.exempted){p.exemptedAt=new Date().toISOString();p.exemptedBy=currentUser?currentUser.name:'上级';}
  else{p.exemptedAt=null;p.exemptedBy=null;}
  p.updatedAt=new Date().toISOString();
  saveWP(p.year,p.month,p.week,p);
  _calcWeekScore(p);
  // ★ V0.6.1f: 局部更新面板，避免 renderWPTable 全量重建导致布局漂移
  var panel=document.getElementById('wpTimeMgmtPanel');
  if(panel){panel.outerHTML=_renderTimeManagementPanel(p);}
  showToast(p.exempted?'🛡️ 已豁免（本周不积分不扣分）':'⚠️ 已取消豁免（恢复扣分规则）');
}

// ★ V0.5.0: 艾森豪威尔矩阵 — 收集全年任务数据
function _collectYearTasks(year){
  // ★ V0.7.1ff: 同一任务（含上周转入链）只算一次——后周覆盖前周，转入副本天然"最新状态赢"
  // key 用清洗后的正文（去掉"来源"标签污染），否则同一任务因污染文本不同被判为不同任务
  var latest={}; // normalizedWork -> task
  // ★ V0.7.2m：5周月的第5周（如12月W5）任务纳入全年统计，不再漏算
  var WEEKS_ARR=[4,4,5,4,4,5,4,4,5,4,4,5];
  for(var m=1;m<=12;m++){
    for(var w=1;w<=WEEKS_ARR[m-1];w++){
      var plan=getWP(year,m,w);
      if(!plan||!plan.tasks)continue;
      for(var ti=0;ti<plan.tasks.length;ti++){
        var t=plan.tasks[ti];
        if(!t||!t.work)continue;
        var key=_stripCarriedFromLabels(t.work);
        if(!key)continue;
        latest[key]={
          work:key, goal:t.goal||'', status:t.status||'',
          year:year, month:m, week:w,
          startDate:t.startDate||'', actualDate:t.actualDate||''
        };
      }
    }
  }
  var tasks=[];
  for(var k in latest){if(latest.hasOwnProperty(k))tasks.push(latest[k]);}
  return tasks;
}

// ★ V0.7.1eq: 按优先级分类统计本年度（YTD）任务得分 — 供"本年度（YTD）MBO绩效得分"卡使用
// 计分规则与 _calcWeekScore 一致：按时 onTime / 逾期(≤5工作日) overdue / 未完成(>5工作日) notDone；暂缓 / 搁置/手动未完成/进行中=0；豁免周跳过
// ★ V0.7.1er: 同一任务（含上周转入链）年度只计一次分，以其最新一周的状态为准（Tiger 2026-09-02 确认：转入任务未已完成不得重复扣分）
function _calcYTDScoreByCategory(year){
  var today=_getTodayStr();
  // ★ 按角色积分周期取计划源（Tiger 2026-12-28）：中心级负责人聚合季度、部门级负责人聚合月度、其他角色聚合周。
  // 按时间序遍历，后出现的同工作内容任务覆盖先出现的（转入副本在后面的期，天然"最新状态赢"）
  var latest={}; // work -> {goal, pts}
  var periodPlans=_getPlansForScorePeriod(year);
  for(var _ppi=0;_ppi<periodPlans.length;_ppi++){
    var plan=periodPlans[_ppi];
    if(!plan||!plan.tasks||plan.exempted)continue;
      for(var ti=0;ti<plan.tasks.length;ti++){
        var t=plan.tasks[ti];
        if(!t||!t.work||!t.work.trim())continue;
        if(t.collab_from)continue;
        if(!t.goal||!t.plannedDate)continue;
        var sc=_TASK_SCORE_MAP[t.goal];
        if(!sc)continue;
        var pts=0;
        if(t.status==='暂缓 / 搁置'){pts=0;}
        else if(t.status==='未完成'&&t._manualNotDone){pts=0;}
        else if(t.actualDate){
          if(t.actualDate<=t.plannedDate)pts=sc.onTime;
          else pts=(_countWorkdays(t.plannedDate,t.actualDate)>5)?sc.notDone:sc.overdue;
        }else{
          // 无实际完成日期：仅当逾期超5个工作日时判定未完成，否则进行中=0
          if(today>t.plannedDate&&_countWorkdays(t.plannedDate,today)>5)pts=sc.notDone;
        }
        // ★ V0.7.1ff: key 用清洗后的正文，防止"来源"标签污染导致同一任务被判为多个
        var _yKey=_stripCarriedFromLabels(t.work);
        if(!_yKey)continue;
        latest[_yKey]={goal:t.goal,pts:pts};
      }
  }
  var totals={'重要紧急':0,'重要不急':0,'日常紧急':0,'日常事项':0};
  for(var k in latest){
    if(!latest.hasOwnProperty(k))continue;
    var e=latest[k];
    if(totals[e.goal]===undefined)totals[e.goal]=0;
    totals[e.goal]+=e.pts;
  }
  return totals;
}

// ★ V0.5.0: 艾森豪威尔矩阵 — 渲染SVG象限卡片
var _EM_POS_MAP={'重要紧急':{x:'right',y:'top'},'重要不急':{x:'left',y:'top'},'日常紧急':{x:'right',y:'bottom'},'日常事项':{x:'left',y:'bottom'}};

function _renderEisenhowerMatrix(year){
  var tasks=_collectYearTasks(year);
  var html='<div class="wp-card wp-card--matrix">';
  html+='<div class="wp-card-title"><span style="display:inline-flex;align-items:center;gap:6px"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18M3 12h18"/></svg>艾森豪威尔矩阵</span></div>';
  html+='<div>';
  if(tasks.length===0){
    html+='<div style="text-align:center;color:#9ca3af;font-size:11px;padding:40px 0">暂无年度计划数据</div>';
    html+='</div></div>'; return html;
  }
  // 按优先级分四个象限
  var quads={'重要紧急':[],'重要不急':[],'日常紧急':[],'日常事项':[]};
  for(var i=0;i<tasks.length;i++){
    var g=tasks[i].goal||'日常事项';
    if(quads[g])quads[g].push(tasks[i]);
    else quads['日常事项'].push(tasks[i]);
  }
  var n='重要紧急',ni='重要不急',du='日常紧急',dr='日常事项';
  var activeQuads=[n,ni,du,dr].reduce(function(a,v){a[v]=quads[v].length>0;return a;},{});

  // SVG 矩阵（★ V0.7.1ev: 圆点 4→6px、轴标签 9→10px，提升可读性）
  var W=220,H=160,XC=Math.round(W/2),YC=Math.round(H/2),R=6;
  var svg='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:auto">';
  // 十字轴
  svg+='<line x1="'+XC+'" y1="18" x2="'+XC+'" y2="'+(H-14)+'" stroke="#cbd5e1" stroke-width="1"/>';
  svg+='<line x1="14" y1="'+YC+'" x2="'+(W-14)+'" y2="'+YC+'" stroke="#cbd5e1" stroke-width="1"/>';
  // 象限标签
  svg+='<text x="'+XC+'" y="14" text-anchor="middle" fill="#9ca3af" font-size="10" font-family="system-ui">重要</text>';
  svg+='<text x="'+XC+'" y="'+(H-3)+'" text-anchor="middle" fill="#9ca3af" font-size="10" font-family="system-ui">日常</text>';
  svg+='<text x="6" y="'+(YC-4)+'" text-anchor="start" fill="#9ca3af" font-size="10" font-family="system-ui">不紧急</text>';
  svg+='<text x="'+(W-6)+'" y="'+(YC-4)+'" text-anchor="end" fill="#9ca3af" font-size="10" font-family="system-ui">紧急</text>';

  // 每个象限的点位置
  var quadRanges=[{cxL:8,cxR:XC-10,cyT:8,cyB:YC-10,goal:ni},{cxL:XC+10,cxR:W-8,cyT:8,cyB:YC-10,goal:n},{cxL:8,cxR:XC-10,cyT:YC+10,cyB:H-8,goal:dr},{cxL:XC+10,cxR:W-8,cyT:YC+10,cyB:H-8,goal:du}];

  // 预生成每个象限的点位置（网格分布防止重叠）
  for(var qi=0;qi<quadRanges.length;qi++){
    var qr=quadRanges[qi],pts=quads[qr.goal];
    if(!pts.length)continue;
    var cols=Math.min(pts.length, Math.max(3, Math.ceil(Math.sqrt(pts.length))));
    var rows=Math.ceil(pts.length/cols);
    var cw=(qr.cxR-qr.cxL)/cols,rh=(qr.cyB-qr.cyT)/rows;
    for(var pi=0;pi<pts.length;pi++){
      var col=pi%cols,row=Math.floor(pi/cols);
      var cx=Math.round(qr.cxL+cw*(col+.5)),cy=Math.round(qr.cyT+rh*(row+.5));
      // 颜色映射
      var st=pts[pi].status||'进行中';
      var color=WP_STATUS_COLORS[st]||'#9ca3af';
      // 映射旧值
      if(!WP_STATUS_COLORS[st]){
        var mp={'✓完成':'已完成','⚙推进中':'进行中','⏸暂停':'暂缓 / 搁置','❌未完成':'未完成'};
        color=WP_STATUS_COLORS[mp[st]]||'#9ca3af';
      }
      svg+='<circle class="wp-em-dot" cx="'+cx+'" cy="'+cy+'" r="'+R+'" fill="'+color+'" data-y="'+pts[pi].year+'" data-m="'+pts[pi].month+'" data-w="'+pts[pi].week+'" title="'+_h(pts[pi].work)+'\n'+_h(st)+' | '+_h(pts[pi].goal)+'"/>';
    }
  }
  svg+='</svg>';
  // ★ V0.7.1gz：固定小画布 + 右侧四象限摘要，避免矩阵随卡片宽度整体放大
  html+='<div class="wp-em-main"><div class="wp-em-chart">'+svg+'</div>';
  var allQuads=[n,ni,du,dr];
  html+='<div class="wp-em-summary">';
  for(var qi=0;qi<allQuads.length;qi++){
    var _qShort=allQuads[qi].replace('重要紧急','重急').replace('重要不急','重不急').replace('日常紧急','日急').replace('日常事项','日常');
    var _qColor=WP_GOAL_COLORS[allQuads[qi]]||'#9ca3af';
    html+='<div class="wp-em-quad-stat"><span class="wp-em-quad-label"><span style="color:'+_qColor+'">●</span> '+_qShort+'</span><strong class="wp-em-quad-value">'+quads[allQuads[qi]].length+'</strong></div>';
  }
  html+='</div></div>';

  // 图例
  html+='<div class="wp-em-legend" style="justify-content:center">';
  var legColors={'已完成':'#22c55e','进行中':'#9FE7E7','延期交付':'#eab308','未完成':'#D64352','暂缓 / 搁置':'#9ca3af'};
  for(var lk in legColors){
    html+='<span class="wp-em-legend-dot" style="background:'+legColors[lk]+'"></span>'+lk;
  }
  html+='</div>';
  html+='</div>';
  html+='</div>';
  return html;
}

// ★ Tiger 2026-12-28：默认页签改为「积分明细」（任务分布已删除）
var _wpOverviewTab='scores';
function _collectCurrentWeekTasks(plan){
  var tasks=[];
  if(!plan||!plan.tasks)return tasks;
  for(var i=0;i<plan.tasks.length;i++){
    var task=plan.tasks[i];
    if(!task||!task.work)continue;
    var work=_stripCarriedFromLabels(task.work);
    if(!work)continue;
    tasks.push({work:work,goal:task.goal||'',status:task.status||'',year:plan.year,month:plan.month,week:plan.week,startDate:task.startDate||'',actualDate:task.actualDate||''});
  }
  return tasks;
}

function _overviewSubmissionText(status){
  return status==='on_time'?'按时':status==='late'?'延迟':status==='exempted'?'已豁免':'待提交';
}

function setWPOverviewTab(tab){
  // ★ Tiger 2026-12-28：matrix（任务分布）已删除
  if(['scores','rules'].indexOf(tab)<0)return;
  _wpOverviewTab=tab;
  var root=document.getElementById('wpTimeMgmtPanel');
  if(!root)return;
  root.querySelectorAll('[data-overview-tab]').forEach(function(btn){
    var active=btn.getAttribute('data-overview-tab')===tab;
    btn.classList.toggle('active',active);
    btn.setAttribute('aria-selected',active?'true':'false');
  });
  root.querySelectorAll('[data-overview-panel]').forEach(function(panel){
    panel.classList.toggle('active',panel.getAttribute('data-overview-panel')===tab);
  });
}

// ★ 备忘录手动高度记忆（Tiger 2026-12-29：右下角拖动手柄，高度按周期类型持久化）
function _memoHeightKey(el){return 'hwm_memo_h_'+((el&&el.dataset&&el.dataset.mode)||'week');}
function _restoreMemoHeight(el){
  try{
    var v=localStorage.getItem(_memoHeightKey(el));
    if(v&&parseFloat(v)>=64){el.style.height=v;el._userResized=true;el._lastAutoH=parseFloat(v);}
  }catch(e){}
}
// 监听原生拖拽手柄：mouseup 时高度与自动高度不同即视为用户手动设置，持久化
function _bindMemoManualResize(el){
  if(!el||el._memoManualBound)return;
  el._memoManualBound=true;
  el.addEventListener('mouseup',function(){
    var sh=parseFloat(el.style.height);
    if(sh&&Math.abs(sh-(el._lastAutoH||0))>1){
      el._userResized=true;
      el._lastAutoH=sh;
      try{localStorage.setItem(_memoHeightKey(el),Math.round(sh)+'px');}catch(e){}
    }
  });
}
// 周计划多行输入框按内容自动增高：输入、初始渲染和只读切换时均完整显示文字。
function _autoResizeWPTextarea(el){
  if(!el||el.tagName!=='TEXTAREA')return;
  // ★ 手动高度优先（Tiger 2026-12-29）：仅备忘录支持手动拖拽，用户设置过则不再自动增高
  if(el.id==='wpMemoPad'){
    if(!el._memoRestoreChecked){el._memoRestoreChecked=true;_restoreMemoHeight(el);}
    _bindMemoManualResize(el);
    if(el._userResized)return;
  }
  var minHeight=el.id==='wpMemoPad'?64:(el.classList.contains('wp-summary-input')?96:80);
  el.style.height='0px';
  // border-box 下需计入上下边框，否则最后一行仍可能被遮住约 2px。
  var borderHeight=el.offsetHeight-el.clientHeight;
  var autoH=Math.max(minHeight,el.scrollHeight+borderHeight);
  el.style.height=autoH+'px';
  el._lastAutoH=autoH;
  el.style.overflowY=el._userResized?'auto':'hidden';
}
function _initWPAutoResizeTextareas(root){
  var scope=root||document;
  if(!scope||!scope.querySelectorAll)return;
  var fields=scope.querySelectorAll('#wpMemoPad,textarea.wp-summary-input,textarea.wp-feedback-textarea');
  for(var i=0;i<fields.length;i++){
    (function(el){
      if(!el._wpAutoResizeBound){
        el._wpAutoResizeBound=true;
        el.addEventListener('input',function(){_autoResizeWPTextarea(el);});
      }
      _autoResizeWPTextarea(el);
    })(fields[i]);
  }
}

// ★ V0.1.35: 时间管理规则面板 — 摘要驾驶舱，结论常驻、明细分层、规则按需
function _renderTimeManagementPanel(plan){
  if(!plan)return'';
  _calcWeekScore(plan);
  var year=plan.year;
  var _planSubmitText=_overviewSubmissionText(_checkSubmissionStatus(plan,'submit'));
  var _summarySubmitText=_overviewSubmissionText(_checkSummarySubmissionStatus(plan));
  var _ytdCats=_calcYTDScoreByCategory(year);
  var _ytdNet=(_ytdCats['重要紧急']||0)+(_ytdCats['重要不急']||0)+(_ytdCats['日常紧急']||0)+(_ytdCats['日常事项']||0);
  var _overviewTasks=_collectCurrentWeekTasks(plan);
  var _memoVal=plan.memo||'';
  var _memoEditable=!!(currentUser&&currentUser.name&&plan.name===currentUser.name);
  var html='';
  html+='<section class="wp-overview" id="wpTimeMgmtPanel" onmouseenter="_cancelWPOverviewAutoCollapse()" onmouseleave="_scheduleWPOverviewAutoCollapse()" onfocusin="_cancelWPOverviewAutoCollapse()" onfocusout="_scheduleWPOverviewAutoCollapse()">';
  html+='<button type="button" class="wp-overview-toggle" onclick="toggleWPOverview()" aria-expanded="'+(_wpOverviewExpanded?'true':'false')+'"><span class="wp-overview-title">本周概览</span><span class="wp-overview-hint">规则、积分与进度</span><span class="wp-overview-icon" id="wpOverviewIcon">'+(_wpOverviewExpanded?'收起明细 ▲':'展开明细 ▼')+'</span></button>';
  html+='<div class="wp-overview-cockpit">';
  html+='<div class="wp-overview-content" id="wpOverviewContent" style="'+(_wpOverviewExpanded?'max-height:1600px;opacity:1':'max-height:0;opacity:0')+'">';
  html+='<div class="wp-overview-metrics">';
  html+='<div class="wp-overview-metric wp-overview-metric--score"><small>本年度净积分</small><strong>'+(_ytdNet>=0?'+':'')+_ytdNet+'</strong></div>';
  html+='<div class="wp-overview-metric"><small>计划提交</small><strong>'+_planSubmitText+'</strong></div>';
  html+='<div class="wp-overview-metric"><small>小结提交</small><strong>'+_summarySubmitText+'</strong></div>';
  html+='<div class="wp-overview-metric"><small>本周任务</small><strong>'+_overviewTasks.length+' 项</strong></div>';
  html+='</div>';
  html+='<div class="wp-overview-tabs" role="tablist">';
  // ★ Tiger 2026-12-28：删除「任务分布」页签与内容（信息冗余，页面过复杂）
  var tabs=[{key:'scores',label:'积分明细'},{key:'rules',label:'规则说明'}];
  for(var ti=0;ti<tabs.length;ti++){
    var tab=tabs[ti],active=_wpOverviewTab===tab.key;
    html+='<button type="button" role="tab" data-overview-tab="'+tab.key+'" class="'+(active?'active':'')+'" aria-selected="'+(active?'true':'false')+'" onclick="setWPOverviewTab(\''+tab.key+'\')">'+tab.label+'</button>';
  }
  html+='</div>';

  html+='<div class="wp-overview-panel'+(_wpOverviewTab==='scores'?' active':'')+'" data-overview-panel="scores">';
  var _ytdCatNames=['重要紧急','重要不急','日常紧急','日常事项'];
  for(var _yci=0;_yci<_ytdCatNames.length;_yci++){
    var _ycn=_ytdCatNames[_yci],_yv=_ytdCats[_ycn]||0;
    var _ylabel=_ycn+(_ycn==='日常事项'?'得分':'事项得分');
    html+='<div class="wp-overview-score-line"><span><i style="background:'+(WP_GOAL_COLORS[_ycn]||'#9ca3af')+'"></i>'+_ylabel+'</span><strong class="'+(_yv<0?'negative':'positive')+'">'+(_yv>0?'+':'')+_yv+' 分</strong></div>';
  }
  html+='<div class="wp-overview-net"><span>净积分</span><strong>'+(_ytdNet>=0?'+':'')+_ytdNet+'</strong></div>';
  html+='<p class="wp-overview-note">注：同一任务（含上周转入）仅按最新完成状态计一次分，不重复计算</p></div>';

  html+='<div class="wp-overview-panel'+(_wpOverviewTab==='rules'?' active':'')+'" data-overview-panel="rules">';
  html+='<div class="wp-overview-rules-grid"><span>优先级</span><span>按时</span><span>逾期</span><span>未完成</span>';
  html+='<span>重要紧急</span><span>+3</span><span>−1.5</span><span>−5</span>';
  html+='<span>重要不急</span><span>+2</span><span>−1</span><span>−4</span>';
  html+='<span>日常紧急</span><span>+1.5</span><span>−1</span><span>−3</span>';
  html+='<span>日常事项</span><span>+1</span><span>−0.5</span><span>−2</span></div>';
  html+='<p class="wp-overview-note">周工作计划应于每周六 12:00前完成并提交，法定节假日可顺延到节后首工作日中午12:00前。<br>手动选择“暂缓 / 搁置”终止计算，积分=0；逾期未超 5 个工作日为延期交付，超 5 个工作日自动判定未完成。</p></div>';
  // 先关闭可折叠的概览明细，再放小备忘：无论明细展开或收起，小备忘始终可见。
  html+='</div>';
  html+='<div class="wp-overview-memo wp-overview-memo--always"><div class="wp-overview-memo-title">备忘录'+(_memoEditable?'<span>（输入即自动保存）</span>':'')+'</div><textarea id="wpMemoPad" data-mode="week" oninput="wpMemoInput(this)"'+(_memoEditable?'':' readonly')+' placeholder="'+(_memoEditable?'随手记一笔：待办提醒、临时想法、要跟进的小事…':'（本周暂无便签）')+'">'+_h(_memoVal)+'</textarea>';
  html+='</div></div></section>';
  return html;
}

// ★ V0.1.35: 格式化日期时间为简洁显示
function _formatDateTime(isoStr){
  if(!isoStr)return'—';
  var d=new Date(isoStr);
  var pad=function(n){return n<10?'0'+n:n;};
  var days=['日','一','二','三','四','五','六'];
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '
    +pad(d.getHours())+':'+pad(d.getMinutes())+'（周'+days[d.getDay()]+'）';
}

async function deleteCurrentWPPlan(){
  var p=_wpCurrent.plan;if(!p){_showAlert('请先选择一个周计划');return;}
  var myName=(currentUser&&currentUser.name)||'';
  // ★ V0.6.1as: 删除安全机制——已提交/已锁定/已评价时禁止删除
  if(p.firstSubmittedAt || p.summarySubmittedAt || (p.frozen && p.frozenBy && p.frozenBy !== myName) || p.bossEvaluated){
    _showAlert('你的周计划由于你已提交小结或上级已锁定，如需删除请先解除上级锁定，并撤回周小结提交和周计划提交，即可删除。','⚠️ 无法删除',true);
    return;
  }
  var ok=await _showConfirm('你确定要清空 '+p.year+'年'+p.month+'月第'+p.week+'周行动项内容？\n\n如确定，将清除本周行动项中已填写的所有内容。'+'\n\n—\n\nAre you sure you want to clear Week '+p.week+' of '+p.month+'/'+p.year+'?\n\nIf confirmed, all filled content in this week to-do will be permanently removed.','注意 / Attention');
  if(!ok)return;
  // ★ V0.6.1.j59: 删除必须移除真实记录，不能将空壳计划再写回云端；否则备份和跨端同步会导致已删除内容复现。
  var y=p.year, m=p.month, w=p.week;
  var deleted=await deleteWP(y,m,w);
  if(!deleted)return;
  _wpCurrent={year:null,month:null,week:null,plan:null};
  showWPEmpty();
  renderWPPlanList(y,m);
  renderWPUserInfo();
  showToast('🗑 本周行动项已清空');
}

// ===== 周计划 Excel 导入导出统一模板 =====
// ★ Tiger 2026-12-30 V0.7.2z：术语统一——「阅评」全系列改「支持与反馈」（导入侧兼容旧模板，见 _parseWPExcelAOA 归一逻辑）
var WP_EXCEL_TASK_HEADERS=['姓名','部门','岗位','序号','完成状态','任务项','优先级','启动日','交付日','剩余日','实际完成日','积分','协同人','协同状态','所需支持','上级支持与反馈'];
var WP_EXCEL_LABELS={
  achievements:'【员工小结】成果与收获',
  improvements:'【员工小结】不足与改进',
  reflections:'【员工小结】习得与感悟',
  innovation:'【员工小结】创新与合理化建议',
  strengths:'【主管支持与反馈】亮点与进步',
  expectations:'【主管支持与反馈】新的期望',
  skipLevel:'【隔级主管支持与反馈】',
  memo:'【小备忘】'
};
function _getWPExcelCollabStatusText(plan,taskIndex,rawSupporters){
  var supporters=_getTaskSupportersForDisplay(plan,taskIndex,rawSupporters);
  if(!supporters.length)return '—';
  var weekId=_collabWeekId(plan.year,plan.month,plan.week),ownerUid=_getWPPlanOwnerUid(plan);
  var task=plan.tasks&&plan.tasks[taskIndex],taskId=task&&task.task_id;
  var result=[];
  for(var i=0;i<supporters.length;i++){
    var s=supporters[i],raw=taskId?_collabStatusFor(ownerUid,weekId,taskId,s.uid):'pending';
    var text=raw==='accepted'?'已接受':raw==='rejected'?'已拒绝':'待响应';
    result.push(s.name+'（'+text+'）');
  }
  return result.join('、');
}
function _buildWPExcelRows(p){
  _calcWeekScore(p);
  var title=p.name+' '+p.year+'年'+p.month+'月 第'+p.week+'周 工作计划';
  var rows=[[title],WP_EXCEL_TASK_HEADERS.slice()];
  for(var i=0;i<p.tasks.length;i++){
    var t=p.tasks[i]||{};
    var supporters=_getTaskSupportersForDisplay(p,i,t.supporters).map(function(s){return s.name;}).join('、');
    var score=p._taskScores&&typeof p._taskScores[i]!=='undefined'?p._taskScores[i]:'';
    rows.push([
      p.name||'',p.dept||'',p.position||'',i+1,t.status||'',t.work||'',t.goal||'',
      t.startDate||'',t.plannedDate||'',_getWPRemainingDaysText(t.plannedDate||'',t.actualDate||''),
      t.actualDate||'',score,supporters,_getWPExcelCollabStatusText(p,i,t.supporters),t.remarks||'',t.bossFeedback||''
    ]);
  }
  var summary=_parseWPSummaryParts(p.weekSummary||'');
  function sparseRow(values){var row=new Array(WP_EXCEL_TASK_HEADERS.length).fill('');for(var key in values)row[Number(key)]=values[key];return row;}
  rows.push([]);
  // 员工小结四栏，与页面分栏结构一致；每组占四列。
  rows.push(sparseRow({0:WP_EXCEL_LABELS.achievements,4:WP_EXCEL_LABELS.improvements,8:WP_EXCEL_LABELS.reflections,12:WP_EXCEL_LABELS.innovation}));
  rows.push(sparseRow({0:summary.achievements||'',4:summary.improvements||'',8:summary.reflections||'',12:summary.innovation||''}));
  var review=p.supervisorReview||{},strengths=review.strengths||'',expectations=review.expectations||'';
  if(!strengths&&!expectations&&review.content)strengths=review.content;
  rows.push([]);
  // 主管阅评左右两栏，每组占八列。
  rows.push(sparseRow({0:WP_EXCEL_LABELS.strengths,8:WP_EXCEL_LABELS.expectations}));
  rows.push(sparseRow({0:strengths,8:expectations}));
  rows.push([WP_EXCEL_LABELS.skipLevel,(p.skipLevelSuggestion&&p.skipLevelSuggestion.content)||'']);
  rows.push([]);
  rows.push([WP_EXCEL_LABELS.memo,p.memo||'']);
  return rows;
}
// ===== 导出范围选择：当前周 / 指定周 =====
function _getWPExportYears(){
  var current=new Date().getFullYear(),years=[2026,current,current+1,current-1,current-2];
  for(var id in (_wpData||{})){
    var match=id.match(/^(\d{4})-/);if(match)years.push(Number(match[1]));
  }
  var unique=[];for(var i=0;i<years.length;i++)if(unique.indexOf(years[i])<0)unique.push(years[i]);
  return unique.sort(function(a,b){return a-b;});
}
function exportCurrentWP(){
  var p=_wpCurrent.plan;if(!p){_showAlert('请先选择一个周计划');return;}
  closeWPExportDialog();
  var years=_getWPExportYears(),yearOptions='',monthOptions='',weekOptions='';
  for(var yi=0;yi<years.length;yi++)yearOptions+='<option value="'+years[yi]+'"'+(years[yi]===Number(p.year)?' selected':'')+'>'+years[yi]+'年</option>';
  for(var m=1;m<=12;m++)monthOptions+='<option value="'+m+'"'+(m===Number(p.month)?' selected':'')+'>'+m+'月</option>';
  // ★ V0.7.2m：导出周次选项=该月实际周数（5周月含第5周，且默认周不再被钳到4）
  var WEEK_CNT_EXP=[4,4,5,4,4,5,4,4,5,4,4,5][Number(p.month)-1]||4;
  var defaultExportWeek=Math.min(WEEK_CNT_EXP,Math.max(1,Number(p.week)||1));
  for(var w=1;w<=WEEK_CNT_EXP;w++)weekOptions+='<option value="'+w+'"'+(w===defaultExportWeek?' selected':'')+'>第'+w+'周</option>';
  var currentLabel=p.year+'年'+p.month+'月 第'+p.week+'周';
  var html='<div class="_confirm-overlay hwm-dialog-overlay" id="wpExportDialog">'+
    '<div class="_confirm-card hwm-dialog-card wp-export-dialog" role="dialog" aria-modal="true" aria-labelledby="wpExportDialogTitle">'+
    '<div class="_confirm-title hwm-dialog-head" data-eyebrow="导出周计划 · EXPORT"><h2 id="wpExportDialogTitle">选择导出范围</h2><button type="button" class="_confirm-close hwm-dialog-close" onclick="closeWPExportDialog()" aria-label="关闭">×</button></div>'+
    '<div class="modal-body wp-export-body">'+
    '<div class="wp-export-current">当前查看：<strong>'+_h(p.name||'')+'</strong> · '+_h(currentLabel)+'</div>'+
    '<div class="wp-export-scope-options">'+
    '<label class="wp-export-option"><input type="radio" name="wpExportScope" value="current" checked onchange="_setWPExportScope(\'current\')"><span><strong>导出当前周</strong><small>'+_h(currentLabel)+'</small></span></label>'+
    '<label class="wp-export-option"><input type="radio" name="wpExportScope" value="custom" onchange="_setWPExportScope(\'custom\')"><span><strong>导出指定周</strong><small>自行选择需要导出的年月和周次</small></span></label>'+
    '</div>'+
    '<div class="wp-export-week-picker" id="wpExportWeekPicker" style="display:none">'+
    '<select id="wpExportYear" onchange="_setWPExportScope(\'custom\')">'+yearOptions+'</select>'+
    '<select id="wpExportMonth" onchange="_setWPExportScope(\'custom\')">'+monthOptions+'</select>'+
    '<select id="wpExportWeek" onchange="_setWPExportScope(\'custom\')">'+weekOptions+'</select>'+
    '</div>'+
    '<div class="wp-export-note">导出使用最新模板，包含任务、员工小结、主管支持与反馈和小备忘；不会切换当前页面。</div>'+
    '</div>'+
    '<div class="hwm-dialog-footer"><button type="button" class="hwm-dialog-secondary" onclick="closeWPExportDialog()">取消</button><button type="button" class="hwm-dialog-primary" id="wpExportConfirm" onclick="confirmWPExportScope()">开始导出</button></div>'+
    '</div></div>';
  document.body.insertAdjacentHTML('beforeend',html);
  var overlay=document.getElementById('wpExportDialog');
  if(overlay)overlay.addEventListener('click',function(e){if(e.target===overlay)closeWPExportDialog();});
}
function closeWPExportDialog(){var dialog=document.getElementById('wpExportDialog');if(dialog)dialog.remove();}
function _setWPExportScope(scope){
  var radio=document.querySelector('input[name="wpExportScope"][value="'+scope+'"]');if(radio)radio.checked=true;
  var picker=document.getElementById('wpExportWeekPicker');if(picker)picker.style.display=scope==='custom'?'grid':'none';
}
async function confirmWPExportScope(){
  var p=_wpCurrent.plan;if(!p){closeWPExportDialog();_showAlert('请先选择一个周计划');return;}
  var checked=document.querySelector('input[name="wpExportScope"]:checked');
  var scope=checked?checked.value:'current';
  var y=Number(p.year),m=Number(p.month),w=Number(p.week);
  if(scope==='custom'){
    y=Number(document.getElementById('wpExportYear').value);
    m=Number(document.getElementById('wpExportMonth').value);
    w=Number(document.getElementById('wpExportWeek').value);
  }
  var button=document.getElementById('wpExportConfirm');if(button){button.disabled=true;button.textContent='正在读取…';}
  try{
    await _exportWPWeek(y,m,w);
    // 所选周无数据时弹窗保持打开，恢复按钮便于改选其他周；成功导出时弹窗已关闭。
    if(document.getElementById('wpExportDialog')&&button){button.disabled=false;button.textContent='开始导出';}
  }catch(e){_showAlert('导出失败：'+e.message);if(button){button.disabled=false;button.textContent='开始导出';}}
}
async function _exportWPWeek(y,m,w){
  var current=_wpCurrent.plan;
  if(current&&Number(current.year)===Number(y)&&Number(current.month)===Number(m)&&Number(current.week)===Number(w)){
    closeWPExportDialog();_exportWPPlanToExcel(current);return;
  }
  var plan=getWP(y,m,w);
  if(!plan){
    try{
      var raw=localStorage.getItem(getWPLocalStorageKey()),data=raw?JSON.parse(raw):{};
      plan=data[makeWPId(y,m,w)]||null;
    }catch(e){}
  }
  if(!plan){
    // 仅在本地未找到时刷新云端数据；保留当前页面和当前计划引用，不调用 selectWP。
    var currentRef=_wpCurrent;
    try{await loadWPData();_wpCurrent=currentRef;plan=getWP(y,m,w);}catch(e){_wpCurrent=currentRef;}
  }
  if(!plan){_showAlert(y+'年'+m+'月第'+w+'周暂无可导出的周计划，未生成文件。');return;}
  closeWPExportDialog();_exportWPPlanToExcel(plan);
}

function _exportWPPlanToExcel(p){
  if(!p){_showAlert('请先选择一个周计划');return;}
  if(typeof XLSX==='undefined'||typeof XLSX.utils==='undefined'){_showAlert('Excel导出组件未加载完成，请稍后重试');return;}
  try{
    var rows=_buildWPExcelRows(p),hdrs=WP_EXCEL_TASK_HEADERS,taskCount=p.tasks.length;
    var ws=XLSX.utils.aoa_to_sheet(rows);
    ws['!cols']=[{wch:9},{wch:12},{wch:16},{wch:6},{wch:12},{wch:48},{wch:13},{wch:12},{wch:12},{wch:12},{wch:12},{wch:8},{wch:20},{wch:28},{wch:30},{wch:34}];
    ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:hdrs.length-1}}];
    if(taskCount>1){
      for(var mc=0;mc<3;mc++)ws['!merges'].push({s:{r:2,c:mc},e:{r:1+taskCount,c:mc}});
    }
    for(var fr=2+taskCount;fr<rows.length;fr++){
      var first=rows[fr]&&rows[fr][0];
      if(first===WP_EXCEL_LABELS.achievements){
        for(var sr=fr;sr<=fr+1;sr++)for(var sg=0;sg<4;sg++)ws['!merges'].push({s:{r:sr,c:sg*4},e:{r:sr,c:sg*4+3}});
      }else if(first===WP_EXCEL_LABELS.strengths){
        for(var vr=fr;vr<=fr+1;vr++)for(var vg=0;vg<2;vg++)ws['!merges'].push({s:{r:vr,c:vg*8},e:{r:vr,c:vg*8+7}});
      }else if(first===WP_EXCEL_LABELS.skipLevel||first===WP_EXCEL_LABELS.memo){
        ws['!merges'].push({s:{r:fr,c:1},e:{r:fr,c:hdrs.length-1}});
      }
    }
    var titleStyle={font:{bold:true,sz:12,name:'Microsoft YaHei',color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'3B7DB4'}},alignment:{horizontal:'center',vertical:'center',wrapText:true}};
    var headStyle={font:{bold:true,sz:9,name:'Microsoft YaHei',color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'1A3C5E'}},alignment:{horizontal:'center',vertical:'center',wrapText:true},border:{top:{style:'thin',color:{rgb:'D0D0D0'}},bottom:{style:'thin',color:{rgb:'D0D0D0'}},left:{style:'thin',color:{rgb:'D0D0D0'}},right:{style:'thin',color:{rgb:'D0D0D0'}}}};
    ws['!rows']=[{hpx:28},{hpx:30}];
    for(var r=0;r<rows.length;r++){
      var isBlankRow=rows[r].every(function(value){return value===''||value===null||typeof value==='undefined';});
      if(r>=2)ws['!rows'][r]={hpx:isBlankRow?10:(r<2+taskCount?28:((rows[r][0]===WP_EXCEL_LABELS.memo||(r>0&&(rows[r-1][0]===WP_EXCEL_LABELS.achievements||rows[r-1][0]===WP_EXCEL_LABELS.strengths)))?64:34))};
      for(var c=0;c<hdrs.length;c++){
        var ref=XLSX.utils.encode_cell({r:r,c:c});
        // 空白单元格也补入样式，确保有效区域边框连续完整。
        if(!ws[ref])ws[ref]={t:'s',v:''};
        if(r===0){ws[ref].s=Object.assign({},titleStyle,{border:headStyle.border});continue;}
        if(r===1){ws[ref].s=headStyle;continue;}
        var isTask=r>=2&&r<2+taskCount;
        var isFeedbackLabel=!isTask&&Object.keys(WP_EXCEL_LABELS).some(function(k){return ws[ref].v===WP_EXCEL_LABELS[k];});
        ws[ref].s={
          font:{sz:9,name:'Microsoft YaHei',bold:isFeedbackLabel},
          fill:{fgColor:{rgb:isFeedbackLabel?'F0F5F8':(isTask&&(r%2===0)?'F5F8FC':'FFFFFF')}},
          alignment:{horizontal:isTask&&[5,13,14,15].indexOf(c)<0?'center':'left',vertical:isTask||isFeedbackLabel?'center':'top',wrapText:true},
          border:headStyle.border
        };
      }
    }
    ws['!freeze']={xSplit:0,ySplit:2};
    var wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb,ws,p.year+'-'+p.month+'-'+p.week);
    XLSX.writeFile(wb,'周工作计划_'+p.name+'_'+p.year+'_'+p.month+'_W'+p.week+'.xlsx');
  }catch(e){_showAlert('导出失败：'+e.message+'\n\n如果反复出现此错误请联系管理员');}
}

// ===== 本地 Excel 导入 =====
function _getCurrentWPImportError(){
  var p=_wpCurrent.plan;
  if(!p)return '请先选择一个周计划';
  if(_wpViewingShared||_wpViewingSubordinate||_wpViewingDeptMember||!currentUser||currentUser.name!==p.name)return '只能导入本人当前的周计划';
  if(p.firstSubmittedAt||p.summarySubmittedAt||p.frozen||p.bossEvaluated)return '当前周已提交、已锁定或上级已评价，请先撤回提交或解除锁定后再导入';
  return '';
}
function importCurrentWP(){
  var error=_getCurrentWPImportError();if(error){_showAlert(error);return;}
  if(typeof XLSX==='undefined'||typeof XLSX.utils==='undefined'){_showAlert('Excel导入组件未加载完成，请稍后重试');return;}
  var input=document.getElementById('wpImportFileInput');
  if(input){input.value='';input.click();}
}
function _wpExcelCellText(value){return value===undefined||value===null?'':String(value).trim();}
function _wpExcelDate(value,field,rowNo){
  var text=_wpExcelCellText(value);if(!text)return '';
  var match=text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if(!match)throw new Error('第'+rowNo+'行「'+field+'」日期格式不正确，请使用 YYYY-MM-DD');
  return match[1]+'-'+String(match[2]).padStart(2,'0')+'-'+String(match[3]).padStart(2,'0');
}
function _parseWPExcelAOA(aoa,p){
  // ★ V0.7.2z：兼容旧导出模板——导入前把旧「阅评」字样归一为新「支持与反馈」术语（先具体后通用，避免嵌套误替换）
  aoa=(aoa||[]).map(function(row){
    return (row||[]).map(function(c){
      if(typeof c!=='string')return c;
      return c.replace(/直属主管阅评/g,'直属主管支持与反馈').replace(/隔级主管阅评/g,'隔级主管支持与反馈').replace(/上级阅评/g,'上级支持与反馈').replace(/主管阅评/g,'主管支持与反馈');
    });
  });
  if(!Array.isArray(aoa)||aoa.length<2)throw new Error('文件内容为空，请使用系统最新导出的周计划');
  var title=_wpExcelCellText(aoa[0]&&aoa[0][0]);
  var meta=title.match(/^(.+?)\s+(\d{4})年(\d{1,2})月\s*第(\d{1,2})周\s*工作计划$/);
  if(!meta)throw new Error('文件标题无法识别，请先在本系统重新导出周计划再编辑');
  if(meta[1]!==p.name)throw new Error('文件属于「'+meta[1]+'」，与当前员工「'+p.name+'」不一致');
  if(Number(meta[2])!==Number(p.year)||Number(meta[3])!==Number(p.month)||Number(meta[4])!==Number(p.week))throw new Error('文件周次为'+meta[2]+'年'+meta[3]+'月第'+meta[4]+'周，与当前周不一致');
  var headers=(aoa[1]||[]).map(_wpExcelCellText);
  for(var h=0;h<WP_EXCEL_TASK_HEADERS.length;h++)if(headers.indexOf(WP_EXCEL_TASK_HEADERS[h])<0)throw new Error('缺少「'+WP_EXCEL_TASK_HEADERS[h]+'」列，请使用系统最新导出模板');
  function col(name){return headers.indexOf(name);}
  var tasks=[],feedback={},seenLabels={},inFeedback=false;
  for(var r=2;r<aoa.length;r++){
    var row=aoa[r]||[],label=_wpExcelCellText(row[0]);
    if(label===WP_EXCEL_LABELS.achievements&&_wpExcelCellText(row[4])===WP_EXCEL_LABELS.improvements){
      inFeedback=true;
      seenLabels[WP_EXCEL_LABELS.achievements]=true;seenLabels[WP_EXCEL_LABELS.improvements]=true;seenLabels[WP_EXCEL_LABELS.reflections]=true;seenLabels[WP_EXCEL_LABELS.innovation]=true;
      var summaryValues=aoa[r+1]||[];
      feedback[WP_EXCEL_LABELS.achievements]=_wpExcelCellText(summaryValues[0]);
      feedback[WP_EXCEL_LABELS.improvements]=_wpExcelCellText(summaryValues[4]);
      feedback[WP_EXCEL_LABELS.reflections]=_wpExcelCellText(summaryValues[8]);
      feedback[WP_EXCEL_LABELS.innovation]=_wpExcelCellText(summaryValues[12]);
      r++;continue;
    }
    if(label===WP_EXCEL_LABELS.strengths){inFeedback=true;seenLabels[label]=true;if(_wpExcelCellText(row[8])===WP_EXCEL_LABELS.expectations){seenLabels[WP_EXCEL_LABELS.expectations]=true;r++;}continue;}
    if(label.charAt(0)==='【'){inFeedback=true;seenLabels[label]=true;feedback[label]=_wpExcelCellText(row[1]);continue;}
    if(inFeedback)continue;
    var hasContent=false;
    for(var rc=0;rc<row.length;rc++)if(_wpExcelCellText(row[rc])){hasContent=true;break;}
    if(!hasContent)continue;
    var rowNo=r+1,status=_wpExcelCellText(row[col('完成状态')]),goal=_wpExcelCellText(row[col('优先级')]);
    // ★ V0.7.3g：兼容旧导出模板——旧状态值（按时完成/逾期完成/暂停中/未做）导入时归一为新术语再校验
    status=_normWPStatus(status);
    if(status&&WP_STATUS_OPTIONS.indexOf(status)<0)throw new Error('第'+rowNo+'行完成状态「'+status+'」不在系统选项中');
    if(goal&&WP_GOAL_OPTIONS.indexOf(goal)<0)throw new Error('第'+rowNo+'行优先级「'+goal+'」不在系统选项中');
    tasks.push({
      seq:tasks.length+1,_sourceSeq:_wpExcelCellText(row[col('序号')])||String(tasks.length+1),
      status:status,work:_wpExcelCellText(row[col('任务项')]),goal:goal,
      startDate:_wpExcelDate(row[col('启动日')],'启动日',rowNo),
      plannedDate:_wpExcelDate(row[col('交付日')],'交付日',rowNo),
      actualDate:_wpExcelDate(row[col('实际完成日')],'实际完成日',rowNo),
      supporters:_wpExcelCellText(row[col('协同人')]),remarks:_wpExcelCellText(row[col('所需支持')])
    });
    if(tasks.length>200)throw new Error('任务超过200项，请分周整理后再导入');
  }
  var labelKeys=Object.keys(WP_EXCEL_LABELS);
  for(var lk=0;lk<labelKeys.length;lk++){
    var requiredLabel=WP_EXCEL_LABELS[labelKeys[lk]];
    if(!seenLabels[requiredLabel])throw new Error('缺少「'+requiredLabel+'」区域，请使用系统最新导出模板');
  }
  return {
    tasks:tasks,
    weekSummary:_composeWPSummaryParts({achievements:feedback[WP_EXCEL_LABELS.achievements]||'',improvements:feedback[WP_EXCEL_LABELS.improvements]||'',reflections:feedback[WP_EXCEL_LABELS.reflections]||'',innovation:feedback[WP_EXCEL_LABELS.innovation]||''}),
    memo:feedback[WP_EXCEL_LABELS.memo]||''
  };
}
function _mergeWPImportedTasks(currentTasks,importedTasks){
  var bySeq={};
  for(var i=0;i<currentTasks.length;i++){var old=currentTasks[i],key=String(old.seq||i+1);if(!bySeq[key])bySeq[key]=old;}
  return importedTasks.map(function(item,index){
    var base=bySeq[String(item._sourceSeq)]||null;
    var merged=base?Object.assign({},base):{work:'',goal:'',startDate:'',plannedDate:'',actualDate:'',estimatedHours:'',status:'',supporters:'',problems:'',problemType:'',needBoss:'',bossFeedback:'',aiSuggestion:'',remarks:''};
    var fields=['status','work','goal','startDate','plannedDate','actualDate','supporters','remarks'];
    for(var f=0;f<fields.length;f++)merged[fields[f]]=item[fields[f]]||'';
    merged.seq=index+1;
    merged.bossFeedback=base?(base.bossFeedback||''):'';
    return merged;
  });
}
async function handleCurrentWPImport(input){
  var file=input&&input.files&&input.files[0];if(!file)return;
  try{
    var permissionError=_getCurrentWPImportError();if(permissionError)throw new Error(permissionError);
    if(!/\.xlsx$/i.test(file.name||''))throw new Error('请选择系统导出的 .xlsx 文件');
    if(file.size>10*1024*1024)throw new Error('文件超过10MB，请使用系统导出的周计划文件');
    var buffer=await new Promise(function(resolve,reject){var reader=new FileReader();reader.onload=function(){resolve(reader.result);};reader.onerror=function(){reject(new Error('无法读取本地文件'));};reader.readAsArrayBuffer(file);});
    var wb=XLSX.read(new Uint8Array(buffer),{type:'array'});
    var ws=wb.Sheets[wb.SheetNames[0]];
    if(!ws)throw new Error('文件中没有可读取的工作表');
    var aoa=XLSX.utils.sheet_to_json(ws,{header:1,defval:'',raw:false});
    var p=_wpCurrent.plan,parsed=_parseWPExcelAOA(aoa,p);
    var confirmed=await _showConfirm('将用「'+file.name+'」替换当前周的 '+parsed.tasks.length+' 项任务、员工小结和小备忘。\n\n主管支持与反馈、隔级主管支持与反馈和每项任务的上级支持与反馈均保留系统原值；剩余日、积分与协同状态由系统重新计算。\n\n是否继续导入？','确认导入周计划');
    if(!confirmed)return;
    p.tasks=_mergeWPImportedTasks(p.tasks||[],parsed.tasks);
    p.weekSummary=parsed.weekSummary;
    p.memo=parsed.memo;
    var now=new Date();
    p.weekSummaryUpdatedAt=parsed.weekSummary?now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0')+' '+String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0')+':'+String(now.getSeconds()).padStart(2,'0'):'';
    p.updatedAt=now.toISOString();
    _wpSummaryInnovationOpen=!!_parseWPSummaryParts(parsed.weekSummary).innovation;
    _calcWeekScore(p);
    saveWP(p.year,p.month,p.week,p);
    renderWPTable(p);
    showToast('已导入 '+parsed.tasks.length+' 项任务、员工小结和小备忘');
  }catch(e){_showAlert('导入失败：'+(e&&e.message?e.message:'文件无法识别'));}
  finally{try{input.value='';}catch(e){}}
}

function _exportCurrentWPLegacy(){
  var p=_wpCurrent.plan;if(!p){_showAlert('请先选择一个周计划');return;}
  
  // 检查 XLSX 是否可用
  if(typeof XLSX==='undefined'||typeof XLSX.utils==='undefined'){
    _showAlert('Excel导出库未加载完成，请稍后重试');return;
  }

  try{
    // ===== 样式预设（参照"工作周记（AI辅助分析版）"）=====
    var S_TITLE={font:{bold:true,sz:10,name:'Arial Narrow',color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'5B9BD5'}},alignment:{horizontal:'center',vertical:'center',wrapText:true}};
    var S_TH={font:{bold:true,sz:9,name:'Arial Narrow',color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'1A3C5E'}},alignment:{horizontal:'center',vertical:'center',wrapText:true},border:{top:{style:'thin',color:{rgb:'D0D0D0'}},bottom:{style:'thin',color:{rgb:'D0D0D0'}},left:{style:'thin',color:{rgb:'D0D0D0'}},right:{style:'thin',color:{rgb:'D0D0D0'}}}};
    var S_TH_AI={font:{bold:true,sz:9,name:'Arial Narrow',color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'002060'}},alignment:{horizontal:'center',vertical:'center',wrapText:true},border:{top:{style:'thin',color:{rgb:'D0D0D0'}},bottom:{style:'thin',color:{rgb:'D0D0D0'}},left:{style:'thin',color:{rgb:'D0D0D0'}},right:{style:'thin',color:{rgb:'D0D0D0'}}}};
    var BDR={border:{top:{style:'thin',color:{rgb:'D0D0D0'}},bottom:{style:'thin',color:{rgb:'D0D0D0'}},left:{style:'thin',color:{rgb:'D0D0D0'}},right:{style:'thin',color:{rgb:'D0D0D0'}}}};
    var S_TD={font:{sz:9,name:'Arial Narrow'},border:BDR.border};
    var S_TD_ALT={font:{sz:9,name:'Arial Narrow'},fill:{fgColor:{rgb:'F5F8FC'}},border:BDR.border};
    var S_TD_CN={font:{sz:9,name:'Microsoft YaHei'},border:BDR.border};
    var S_TD_CN_ALT={font:{sz:9,name:'Microsoft YaHei'},fill:{fgColor:{rgb:'F5F8FC'}},border:BDR.border};
    // AI列样式 - 浅黄底（未完成）/ 浅绿底（已完成）
    var S_TD_AI={font:{sz:9,name:'Microsoft YaHei'},fill:{fgColor:{rgb:'FFF2CC'}},border:BDR.border};
    var S_TD_AI_ALT={font:{sz:9,name:'Microsoft YaHei'},fill:{fgColor:{rgb:'FFF8E6'}},border:BDR.border};
    var S_TD_AI_G={font:{sz:9,name:'Microsoft YaHei'},fill:{fgColor:{rgb:'E2EFDA'}},border:BDR.border};
    var S_TD_AI_G_ALT={font:{sz:9,name:'Microsoft YaHei'},fill:{fgColor:{rgb:'EBF4EA'}},border:BDR.border};
    var NO_BDR={border:{top:{style:'none'},bottom:{style:'none'},left:{style:'none'},right:{style:'none'}}};
    var AL_C={alignment:{horizontal:'center',vertical:'center',wrapText:true}};
    var AL_L={alignment:{horizontal:'left',vertical:'center',wrapText:true}};
    var AL_LT={alignment:{horizontal:'left',vertical:'top',wrapText:true}};

    var title=p.name+' '+p.year+'年'+p.month+'月 第'+p.week+'周 工作计划';
    var hdrs=['姓名','部门','岗位','序号','本周重点行动项','优先级','启动日期','计划完成日期','实际完成日期','耗时','完成状态','协同人','遇到的问题/挑战','问题类型','是否需要上级介入','直属主管支持与反馈','AI分析建议'];
    
    // 构建数据行
    var rows=[[title], hdrs];
    for(var i=0;i<p.tasks.length;i++){
      var t=p.tasks[i]||{};
      var _dur=_calcTaskDuration(t);
      rows.push([
        p.name||'', p.dept||'', p.position||'',
        t.seq||'', t.work||'', t.goal||'',
        t.startDate||'', t.plannedDate||'', t.actualDate||'',
        _dur?_dur+'天':'',
        t.status||'', t.supporters||'',
        t.problems||'', t.problemType||'',
        t.needBoss||'', t.bossFeedback||'',
        t.aiSuggestion||''
      ]);
    }

    // 添加评价反馈区域
    rows.push([]);
    rows.push(['📝 一周工作小结', (p.weekSummary||'员工暂未填写')]);
    rows.push([]);
    rows.push(['⭐ 一周工作评价', ((p.supervisorReview&&p.supervisorReview.content)||'领导暂未评价')]);
    if(p.supervisorReview&&p.supervisorReview.reviewerName) rows[rows.length-1].push('评价人：'+p.supervisorReview.reviewerName);
    rows.push([]);
    rows.push(['💡 一周工作评价与建议', ((p.skipLevelSuggestion&&p.skipLevelSuggestion.content)||'暂无')]);
    if(p.skipLevelSuggestion&&p.skipLevelSuggestion.reviewerName) rows[rows.length-1].push('建议人：'+p.skipLevelSuggestion.reviewerName);
    
    var ws=XLSX.utils.aoa_to_sheet(rows);

    // 列宽（参照参考文件）
    ws['!cols']=[
      {wch:9},{wch:8},{wch:10},{wch:6},
      {wch:48},{wch:13},{wch:12},{wch:12},{wch:12},{wch:8},
      {wch:15},{wch:19},{wch:26},{wch:13},{wch:13},
      {wch:34},{wch:78}
    ];

    // 合并单元格：标题行跨所有列
    ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:16}}];
    // 合并姓名、部门、岗位列（如果有数据）
    if(p.tasks.length>1){
      ws['!merges'].push({s:{r:2,c:0},e:{r:1+p.tasks.length,c:0}});
      ws['!merges'].push({s:{r:2,c:1},e:{r:1+p.tasks.length,c:1}});
      ws['!merges'].push({s:{r:2,c:2},e:{r:1+p.tasks.length,c:2}});
    }
    // 行高
    ws['!rows']=[{hpx:22},{hpx:26}];
    for(var ri=2;ri<rows.length;ri++) ws['!rows'][ri]={hpx:16};

    // 安全设置单元格样式的辅助函数
    function safeStyle(ref, styleObj){
      if(!ref || !ws[ref]) return false;
      try{ ws[ref].s=styleObj; return true; }catch(e){ return false; }
    }

    // 标题行样式 (A1)
    safeStyle('A1',S_TITLE);

    // 表头行样式 (Row 2 = Row index 1)
    for(var hc=0;hc<hdrs.length;hc++){
      var ref=XLSX.utils.encode_cell({r:1,c:hc});
      // AI分析建议列表头用深蓝 #002060 (第17列, index 16)
      safeStyle(ref,hc===16?Object.assign({},S_TH_AI,AL_C):Object.assign({},S_TH,AL_C));
    }

    // 数据行样式
    for(var i=0;i<p.tasks.length;i++){
      var t=p.tasks[i]||{},r=i+2,isAlt=(i%2===0);
      var greenAI=(t.status&&(t.status.indexOf('完成')>=0));
      
      for(var dc=0;dc<17;dc++){
        var cr=XLSX.utils.encode_cell({r:r,c:dc});
        var style;
        
        if(dc===16){
          // AI分析建议列 (第17列, index 16)
          if(greenAI) style=isAlt?S_TD_AI_G_ALT:S_TD_AI_G;
          else style=isAlt?S_TD_AI_ALT:S_TD_AI;
          style=Object.assign({},style,AL_LT);
        }else if([0,1,2,3,6,7,10,11,12].indexOf(dc)>=0){
          // 数字/短文本列：居中
          style=Object.assign({},isAlt?S_TD_ALT:S_TD,AL_C);
        }else{
          // 长文本列：左对齐
          style=Object.assign({},isAlt?S_TD_CN_ALT:S_TD_CN,AL_L);
        }
        safeStyle(cr,style);
      }
    }

    // V0.5.90: 汇总行和空行无边框（取消底部多余线条）
    var summaryStart=2+p.tasks.length;
    for(var sr=summaryStart;sr<rows.length;sr++){
      for(var sc=0;sc<17;sc++){
        var srRef=XLSX.utils.encode_cell({r:sr,c:sc});
        safeStyle(srRef,NO_BDR);
      }
    }

    // 设置打印区域和锁定表头
    ws['!freeze']={xSplit:0,ySplit:2};  // 锁定前两行(标题+表头)

    var wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb,ws,p.year+'-'+p.month+'-'+p.week);
    XLSX.writeFile(wb,'周工作计划_'+p.name+'_'+p.year+'_'+p.month+'_W'+p.week+'.xlsx');
  }catch(e){_showAlert('导出失败：'+e.message+'\n\n如果反复出现此错误请联系管理员');}
}

// ★ V0.6.1df: 导出下属重急事项合并表
function exportMergedUrgent(){
  var merged=_wpCurrent.mergedTasks;
  if(!merged||merged.length===0){_showAlert('暂无数据可导出');return;}
  try{
    var rows=[['#','员工','本周重点行动项','优先级','启动日期','计划完成','剩余天数','实际完成','耗时','状态','协同','问题','需要上级','上级建议']];
    for(var i=0;i<merged.length;i++){
      var t=merged[i];
      var remaining='';
      if(t.actualDate)remaining='0';
      else if(t.plannedDate){
        var now=new Date();now.setHours(0,0,0,0);
        var pd=new Date(t.plannedDate+'T00:00:00');
        var diff=Math.floor((pd-now)/(1000*60*60*24));
        remaining=diff<0?'已超'+Math.abs(diff)+'天':diff===0?'今天截止':diff+'天';
      }
      rows.push([i+1,t._empName,t.work||'','重要紧急',t.startDate||'',t.plannedDate||'',remaining,t.actualDate||'',t.estimatedHours||'','',(t.supporters||'').replace(/,/g,'、'),t.problems||'',t.needBoss||'',t.bossFeedback||'']);
    }
    var ws=XLSX.utils.aoa_to_sheet(rows);
    ws['!cols']=[{wch:5},{wch:10},{wch:48},{wch:10},{wch:12},{wch:12},{wch:10},{wch:12},{wch:8},{wch:8},{wch:15},{wch:8},{wch:8},{wch:20}];
    var wb=XLSX.utils.book_new();
    var cy=_wpCurrent.year||new Date().getFullYear();
    var cm=_wpCurrent.month||(new Date().getMonth()+1);
    var cw=_wpCurrent.week||1;
    XLSX.utils.book_append_sheet(wb,ws,'下属重急事项_'+cy+'_'+cm+'_W'+cw);
    XLSX.writeFile(wb,'下属重急事项_'+cy+'_'+cm+'_W'+cw+'.xlsx');
  }catch(e){_showAlert('导出失败：'+e.message);}
}

function emailToSuperior(){
  var p=_wpCurrent.plan;if(!p){_showAlert('请先选择一个周计划');return;}
  var emp=getCurrentEmployee();
  var subj=encodeURIComponent('周工作计划 - '+emp.name+' '+p.year+'年'+p.month+'月第'+p.week+'周');
  var body='上级您好，以下是本周工作计划：%0D%0A%0D%0A';
  for(var i=0;i<p.tasks.length;i++){
    var t=p.tasks[i];if(!t.work)continue;
    body+=encodeURIComponent((i+1)+'. '+t.work+' ['+(t.goal||'')+'] '+t.status+(t.plannedDate?(' 计划:'+t.plannedDate):'')+(t.actualDate?(' 完成:'+t.actualDate):''))+'%0D%0A';
  }
  body+=encodeURIComponent('%0D%0A请审阅，谢谢！');
  window.open('mailto:?subject='+subj+'&body='+body);
}

// ========== 查看上级评价（只读，下属用）==========
function viewBossEval(){
  var p=_wpCurrent.plan;if(!p){_showAlert('请先选择一个周计划');return;}

  var m=document.getElementById('wpEvalModal');
  if(m)m.remove();

  var html='<div class="wp-eval-modal show" id="wpEvalModal"><div class="wp-eval-card">';
  html+='<div class="wp-eval-header"><h3>📋 上级评价 - '+_h(p.name)+'</h3><button class="wp-eval-close" onclick="closeBossEval()">✕</button></div>';
  html+='<div class="wp-eval-body" style="font-size:13px">';
  html+='<p style="color:var(--text-hint);margin-bottom:12px">「'+_h(p.name)+'」的「'+p.year+'年'+p.month+'月第'+p.week+'周」计划 - 上级评价</p>';
  if(p.bossEvaluatedBy)html+='<p style="color:var(--text-hint);margin-bottom:14px">评价人：'+_h(p.bossEvaluatedBy)+' | 评价时间：'+_h((p.bossEvaluatedAt||'').substring(0,10))+'</p>';
  html+='<div class="wp-eval-row"><label>综合评价</label><div style="padding:10px 12px;background:var(--bg);border-radius:4px;min-height:60px;white-space:pre-wrap;font-size:13px;line-height:1.6">'+_h(p.bossOverallFeedback||'（无）')+'</div></div>';
  html+='<div class="wp-eval-row"><label style="margin-top:14px">各事项评价</label>';
  for(var i=0;i<p.tasks.length;i++){
    var t=p.tasks[i];if(!t.work)continue;
    html+='<div style="margin-bottom:10px"><div style="font-weight:500;margin-bottom:3px;line-height:1.4">'+(i+1)+'. '+_h(t.work)+'</div>';
    html+='<div style="padding:8px 12px;background:var(--bg);border-radius:4px;min-height:36px;white-space:pre-wrap;font-size:13px;line-height:1.6">'+(t.bossFeedback?_h(t.bossFeedback):'<span style="color:var(--placeholder);font-style:normal;pointer-events:none;user-select:none">（无）</span>')+'</div></div>';
  }
  html+='</div>';
  html+='<div class="wp-eval-actions"><button class="wp-eval-submit" onclick="closeBossEval()">关闭</button></div>';
  html+='</div></div>';
  document.body.insertAdjacentHTML('beforeend',html);
  var mm=document.getElementById('wpEvalModal');
  mm.onclick=function(e){if(e.target===mm)closeBossEval();};
}

// ========== 上级评价 ==========
function openBossEval(){
  var p=_wpCurrent.plan;if(!p){_showAlert('请先选择一个周计划');return;}
  var sub=_wpViewingSubordinate||_wpViewingDeptMember;
  if(!sub){_showAlert('请先从顶部选择下属查看其周计划，再填写评价');return;}

  var m=document.getElementById('wpEvalModal');
  if(m)m.remove();

  var html='<div class="wp-eval-modal show" id="wpEvalModal"><div class="wp-eval-card">';
  html+='<div class="wp-eval-header"><h3>⭐ 上级评价 - '+sub+'</h3><div class="wp-eval-header-actions"><button class="wp-eval-cancel" onclick="closeBossEval()">取消</button><button class="wp-eval-submit" onclick="submitBossEval()">提交评价</button></div><button class="wp-eval-close" onclick="closeBossEval()">✕</button></div>';
  html+='<div class="wp-eval-body" style="font-size:13px">';
  html+='<p style="color:var(--text-hint);margin-bottom:14px">为「'+sub+'」的「'+p.year+'年'+p.month+'月第'+p.week+'周」计划填写评价</p>';
  html+='<div class="wp-eval-row"><label>综合评价</label><textarea id="wpBossOverall" style="min-height:60px">'+_h(p.bossOverallFeedback||'')+'</textarea></div>';
  html+='<div class="wp-eval-row"><label style="margin-top:14px">各事项评价</label>';
  for(var i=0;i<p.tasks.length;i++){
    var t=p.tasks[i];if(!t.work)continue;
    html+='<div style="margin-bottom:10px"><div style="font-weight:500;margin-bottom:3px;line-height:1.4">'+(i+1)+'. '+_h(t.work)+'</div>';
    html+='<textarea id="wpBossTask_'+i+'" style="min-height:36px">'+_h(t.bossFeedback||'')+'</textarea></div>';
  }
  html+='</div>';
  html+='</div></div>';
  document.body.insertAdjacentHTML('beforeend',html);
  var mm=document.getElementById('wpEvalModal');
  mm.onclick=function(e){if(e.target===mm)closeBossEval();};
}

function closeBossEval(){
  var m=document.getElementById('wpEvalModal');if(m)m.remove();
}

function submitBossEval(){
  var p=_wpCurrent.plan;if(!p)return;
  p.bossOverallFeedback=document.getElementById('wpBossOverall').value;
  for(var i=0;i<p.tasks.length;i++){
    var el=document.getElementById('wpBossTask_'+i);
    if(el)p.tasks[i].bossFeedback=el.value;
  }
  p.bossEvaluated=true;
  p.bossEvaluatedAt=new Date().toISOString();
  p.bossEvaluatedBy=currentUser?currentUser.name:'上级';
  // ★ V0.1.35: 记录上级完成评价时间（用于管理规则面板判断是否按时）
  p.bossReviewedAt=new Date().toISOString();
  p.updatedAt=new Date().toISOString();
  saveWP(p.year,p.month,p.week,p);
  _calcWeekScore(p); // ★ V0.1.49: 上级评价后重新计算任务得分
  // ★ V0.1.43: 上级评价完成后，以上级修正的状态重新同步下周转入任务
  _carryTasksToNextWeek(p, true);
  closeBossEval();
  renderWPTable(p);
}

// ★ V0.5.55: 撤销评价 — 上级可重新修订评价
async function revokeBossEval(){
  var p=_wpCurrent.plan;if(!p)return;
  var confirmed=await _showConfirm('撤销后该下属周计划将恢复为可编辑状态。','确认撤销评价？');
  if(!confirmed)return;
  p.bossEvaluated=false;
  p.bossEvaluatedAt=null;
  p.bossEvaluatedBy='';
  // 撤销评价即撤销其整体评级：历史测试/误点奖牌不应进入积分、数据中心或评价明细。
  p.weeklyRating='';
  p.updatedAt=new Date().toISOString();
  saveWP(p.year,p.month,p.week,p);
  renderWPTable(p);
  showToast('↩️ 已撤销评价，该下属周计划恢复可编辑');
}

var _wpSummaryInnovationOpen=false;
function _parseWPSummaryParts(text){
  var parts={achievements:'',improvements:'',reflections:'',innovation:''};
  if(!text)return parts;
  var regex=/【(主要成果与收获|存在不足与值得改进之处|主要习得与感悟|创新与合理化建议)】/g;
  var matches=[],match;
  while((match=regex.exec(text))!==null){matches.push({label:match[1],start:match.index,end:regex.lastIndex});}
  if(!matches.length){parts.achievements=text;return parts;}
  var keyByLabel={'主要成果与收获':'achievements','存在不足与值得改进之处':'improvements','主要习得与感悟':'reflections','创新与合理化建议':'innovation'};
  for(var i=0;i<matches.length;i++){
    var current=matches[i],nextStart=i+1<matches.length?matches[i+1].start:text.length;
    parts[keyByLabel[current.label]]=text.slice(current.end,nextStart).trim();
  }
  return parts;
}

function _composeWPSummaryParts(parts){
  var definitions=[['achievements','主要成果与收获'],['improvements','存在不足与值得改进之处'],['reflections','主要习得与感悟'],['innovation','创新与合理化建议']];
  var chunks=[];
  for(var i=0;i<definitions.length;i++){
    var key=definitions[i][0],label=definitions[i][1],value=(parts[key]||'').trim();
    if(value)chunks.push('【'+label+'】\n'+value);
  }
  return chunks.join('\n\n');
}

function saveWPSummaryParts(){
  var innovation=document.getElementById('wpSummaryInnovation');
  saveWPFeedback('weekSummary',_composeWPSummaryParts({
    achievements:document.getElementById('wpSummaryAchievements').value,
    improvements:document.getElementById('wpSummaryImprovements').value,
    reflections:document.getElementById('wpSummaryReflections').value,
    innovation:innovation?innovation.value:''
  }));
}

function toggleWPSummaryInnovation(){
  var field=document.getElementById('wpInnovationField');
  var grid=document.querySelector('.wp-summary-grid');
  var button=document.getElementById('wpInnovationToggle');
  if(!field||!grid||!button)return;
  _wpSummaryInnovationOpen=!_wpSummaryInnovationOpen;
  field.style.display=_wpSummaryInnovationOpen?'block':'none';
  grid.classList.toggle('has-innovation',_wpSummaryInnovationOpen);
  button.textContent=_wpSummaryInnovationOpen?'− 收起创新与合理化建议':'＋ 添加创新与合理化建议';
  button.setAttribute('aria-expanded',_wpSummaryInnovationOpen?'true':'false');
  if(_wpSummaryInnovationOpen){var input=document.getElementById('wpSummaryInnovation');if(input){_autoResizeWPTextarea(input);input.focus();}}
}

// 直属主管双栏阅评：结构化保存，同时合成旧 content 字段供历史统计与导出继续使用。
function _composeWPSupervisorReviewContent(strengths,expectations){
  var parts=[];
  if(strengths)parts.push('【亮点与进步】\n'+strengths);
  if(expectations)parts.push('【新的期望】\n'+expectations);
  return parts.join('\n\n');
}
function saveWPSupervisorReviewParts(){
  var p=_wpCurrent.plan;
  if(!p)return;
  var strengthsEl=document.getElementById('wpSupervisorStrengths');
  var expectationsEl=document.getElementById('wpSupervisorExpectations');
  var strengths=(strengthsEl?strengthsEl.value:'').replace(/^\s+|\s+$/g,'');
  var expectations=(expectationsEl?expectationsEl.value:'').replace(/^\s+|\s+$/g,'');
  if(!p.supervisorReview)p.supervisorReview={};
  p.supervisorReview.strengths=strengths;
  p.supervisorReview.expectations=expectations;
  saveWPFeedback('supervisorReview',_composeWPSupervisorReviewContent(strengths,expectations));
}

// ========== 周计划评价反馈保存 ==========
function saveWPFeedback(field, value) {
  var p = _wpCurrent.plan;
  if (!p) return;
  
  if (field === 'weekSummary') {
    p.weekSummary = value;
    var now = new Date();
    p.weekSummaryUpdatedAt = now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0')+' '+String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0')+':'+String(now.getSeconds()).padStart(2,'0');
  } else if (field === 'supervisorReview') {
    if (!p.supervisorReview) p.supervisorReview = {};
    p.supervisorReview.content = value;
    p.supervisorReview.reviewerName = (currentUser && currentUser.name) || '未知';
    p.supervisorReview.updatedAt = new Date().toISOString().split('T')[0];
  } else if (field === 'skipLevelSuggestion') {
    if (!p.skipLevelSuggestion) p.skipLevelSuggestion = {};
    p.skipLevelSuggestion.content = value;
    p.skipLevelSuggestion.reviewerName = (currentUser && currentUser.name) || '未知';
    p.skipLevelSuggestion.updatedAt = new Date().toISOString().split('T')[0];
  } else if (field === 'memo') {
    // ★ V0.7.1et: 随手记内容（存本周计划内，随 saveWP 云端同步）
    p.memo = value;
  }
  
  p.updatedAt = new Date().toISOString();
  saveWP(p.year, p.month, p.week, p);
}

// ★ V0.7.1et: 随手记输入 — 600ms 防抖实时保存（输入停顿后自动落盘+云端同步）
var _wpMemoTimer=null;
function wpMemoInput(el){
  if(_wpMemoTimer)clearTimeout(_wpMemoTimer);
  _wpMemoTimer=setTimeout(function(){
    saveWPFeedback('memo', el.value);
  },600);
}

// ★ V0.6.1.hd / iq: 保存本周心情 — 最多选 2 种，点击同一表情可取消
function saveWPMood(mood, el) {
  // 表情按下时已阻止焦点转移，保留正在编辑的任务单元格，避免触发其重绘流程。
  var p = _wpCurrent.plan;
  if (!p) return;
  // 读取当前心情列表（兼容旧版单值字段）
  var moodList = [];
  if (Array.isArray(p.moods)) moodList = p.moods.slice();
  else if (typeof p.mood === 'string' && p.mood) moodList = p.mood.split(',');
  // 判断是否已选
  var idx = moodList.indexOf(mood);
  if (idx >= 0) {
    // 取消该心情
    moodList.splice(idx, 1);
  } else {
    // 最多 2 种；满了就提示
    if (moodList.length >= 2) {
      showToast('最多可选 2 种状态，请先取消一个', 'warning');
      return;
    }
    moodList.push(mood);
  }
  p.moods = moodList;
  p.mood = moodList.join(','); // 兼容旧字段
  p.updatedAt = new Date().toISOString();
  saveWP(p.year, p.month, p.week, p);
  // 刷新当前视图的 emoji 高亮
  var section = el.closest('.wp-feedback-section');
  if (section) {
    var allEmojis = section.querySelectorAll('.wp-mood-emoji');
    for (var i = 0; i < allEmojis.length; i++) {
      var key = allEmojis[i].getAttribute('data-mood-key');
      allEmojis[i].classList.toggle('mood-selected', moodList.indexOf(key) >= 0);
    }
  }
  // 选中态已在 DOM 中更新；此处不重绘周计划，避免重建滚动容器造成页面跳动。
  showToast(moodList.length > 0 ? ('💬 已选 ' + moodList.length + ' 种状态') : '💬 状态已清除', 'info');
}

// ★ V0.6.1.hh: 保存上级评级（奖牌）
function saveWPRating(rating, el) {
  var p = _wpCurrent.plan;
  if (!p) return;
  if (p.weeklyRating === rating) {
    p.weeklyRating = '';
    // 取消奖牌时同步清空评级元数据，避免旧时间戳让后续统计误判为有效评价。
    p.bossEvaluatedBy = '';
    p.bossEvaluatedAt = null;
  } else {
    p.weeklyRating = rating;
    // ★ V0.6.1.ht: 记录评分人 + 评分时间（用于数据中心「我评出的奖牌」统计）
    if (currentUser && currentUser.name) {
      p.bossEvaluatedBy = currentUser.name;
      p.bossEvaluatedAt = new Date().toISOString();
    }
  }
  p.updatedAt = new Date().toISOString();
  // ★ V0.6.1.j88: 修复奖牌点击导致页面上下滚动 — 改为就地更新 DOM，不再重渲染整表
  // j70 之前已为心情表情做过类似修复；这里奖牌的 setTimeout → selectWP() 仍会触发 renderWPTable()
  // 重建整张表格，导致浏览器重新计算滚动锚点，视觉上"页面上下抖一次"。
  _calcWeekScore(p);
  saveWP(p.year, p.month, p.week, p);
  // 就地更新奖牌的 selected 状态
  try {
    var container = el && el.parentNode;
    if (container) {
      var allEmojis = container.querySelectorAll('.wp-rating-emoji');
      for (var i = 0; i < allEmojis.length; i++) {
        var emojiKey = allEmojis[i].getAttribute('data-tip') || '';
        // 通过 onclick 的 rating 参数对比更安全：直接用 _wpCurrent.plan.weeklyRating
        var selected = (_wpCurrent.plan.weeklyRating && (
          (allEmojis[i].classList.contains('rating-gold') && _wpCurrent.plan.weeklyRating === 'gold') ||
          (allEmojis[i].classList.contains('rating-silver') && _wpCurrent.plan.weeklyRating === 'silver') ||
          (allEmojis[i].classList.contains('rating-bronze') && _wpCurrent.plan.weeklyRating === 'bronze') ||
          (allEmojis[i].classList.contains('rating-warn') && _wpCurrent.plan.weeklyRating === 'warn') ||
          (allEmojis[i].classList.contains('rating-danger') && _wpCurrent.plan.weeklyRating === 'danger')
        ));
        allEmojis[i].classList.toggle('rating-selected', !!selected);
      }
    }
  } catch (e) {}
  showToast(p.weeklyRating ? '🏅 评级已记录' : '🏅 评级已清除', 'info');
}

// ========== 从云端恢复周计划数据 ==========
// 强制从 Supabase 拉取所有周计划并保存到 localStorage
async function restoreWPFromCloud() {
  var name = _wpViewingSubordinate || _wpViewingDeptMember || (_uid || (currentUser && currentUser.name) || '');
  if (!name) {
    showToast('⚠️ 无法识别当前用户，请先登录', 'warning');
    return;
  }
  
  showToast('⏳ 正在从云端恢复数据...', 'info');
  
  try {
    if (typeof supabase === 'undefined' || !supabase || !supabase.from) {
      showToast('⚠️ Supabase 未初始化，无法从云端恢复', 'warning');
      return;
    }
    
    // 从 Supabase 拉取所有数据
    var allRows = [], from = 0, done = false;
    while (!done) {
      var resp = await supabase
        .from('hwm_workplans')
        .select('week_id,plan_data')
        .eq('username', name)
        .range(from, from + 999);
      if (resp.error) {
        console.error('HWM: restoreWPFromCloud failed', resp.error);
        showToast('⚠️ 从云端拉取数据失败: ' + resp.error.message, 'warning');
        return;
      }
      if (resp.data) allRows = allRows.concat(resp.data);
      if (!resp.data || resp.data.length < 1000) done = true;
      else from += 1000;
    }
    
    if (allRows.length === 0) {
      showToast('ℹ️ 云端没有找到你的周计划数据', 'info');
      return;
    }
    
    // 保存到 localStorage
    var key = wpCachePrefix() + name;
    var data = {};
    allRows.forEach(function(row) {
      if (!row.plan_data) return;
      var pid = row.week_id || '';
      var p = row.plan_data;
      if (!p.year || !p.month || !p.week) return;
      if (!data[p.year]) data[p.year] = {};
      if (!data[p.year][p.month]) data[p.year][p.month] = {};
      data[p.year][p.month][p.week] = p;
    });
    
    localStorage.setItem(key, JSON.stringify(data));
    
    // 重新加载数据到内存
    loadWPData();
    
    showToast('✅ 成功从云端恢复 ' + allRows.length + ' 条周计划数据！', 'success');
    
    // 刷新界面
    var y = _wpCurrent.year, m = _wpCurrent.month, w = _wpCurrent.week;
    if (y && m && w) {
      var p = getWP(y, m, w);
      if (p) renderWPTable(p);
    }
    
  } catch (e) {
    console.error('HWM: restoreWPFromCloud exception', e);
    showToast('⚠️ 恢复失败: ' + e.message, 'warning');
  }
}

// ========== AI 辅助评估（增强版，含历史数据分析）==========

// 从历史数据加载员工所有周计划
// 加载员工历史周计划（localStorage + Supabase 云端）
async function loadWPHistory(name) {
  var key = wpCachePrefix() + name;
  
  // ① 先读 localStorage（快）
  var plans = [];
  try {
    var raw = localStorage.getItem(key);
    if (raw) {
      var data = JSON.parse(raw);
      for (var year in data) {
        for (var month in data[year]) {
          for (var week in data[year][month]) {
            plans.push(data[year][month][week]);
          }
        }
      }
    }
  } catch (e) {}

  // ② 再从 Supabase 拉取（跨设备同步，失败不影响）
  if (typeof supabase !== 'undefined' && supabase && supabase.from) {
    try {
      var seen = {};
      plans.forEach(function(p) {
        if (p && p.year && p.month && p.week) {
          seen[p.year + '-' + p.month + '-' + p.week] = true;
        }
      });

      var allRows = [], from = 0, done = false;
      while (!done) {
        var resp = await supabase
          .from('hwm_workplans')
          .select('week_id,plan_data')
          .eq('username', name)
          .range(from, from + 999);
        if (resp.error) break;
        if (resp.data) allRows = allRows.concat(resp.data);
        if (!resp.data || resp.data.length < 1000) done = true;
        else from += 1000;
      }

      allRows.forEach(function(row) {
        if (!row.plan_data) return;
        var pid = row.week_id || '';
        if (seen[pid]) return;  // 已存在，跳过
        seen[pid] = true;
        plans.push(row.plan_data);
      });
    } catch (e) {
      console.warn('HWM: loadWPHistory Supabase fetch failed', e.message);
    }
  }

  return plans;
}

// 构建任务-工时数据库（按任务名索引）
function buildTaskDB(plans) {
  var taskDB = {};
  plans.forEach(function(p) {
    if (!p.tasks) return;
    p.tasks.forEach(function(t) {
      if (!t.work) return;
      var key = t.work.trim().replace(/\s+/g, '');
      if (!taskDB[key]) taskDB[key] = [];
      taskDB[key].push({
        year: p.year, month: p.month, week: p.week,
        est: parseFloat(t.estimatedHours) || 0,
        act: parseFloat(t.actualHours) || 0,
        status: t.status || ''
      });
    });
  });
  return taskDB;
}

// 查找相似任务（精确匹配 + 包含匹配）
function findSimilarTasks(workKey, taskDB) {
  var results = [];
  var normalizedKey = workKey.trim().replace(/\s+/g, '');
  if (taskDB[normalizedKey]) {
    results = results.concat(taskDB[normalizedKey]);
  }
  for (var key in taskDB) {
    if (key !== normalizedKey) {
      if (key.indexOf(normalizedKey) >= 0 || normalizedKey.indexOf(key) >= 0) {
        results = results.concat(taskDB[key]);
      }
    }
  }
  return results;
}

// 计算平均值
function calcAverage(arr) {
  if (arr.length === 0) return 0;
  var sum = 0;
  for (var i = 0; i < arr.length; i++) sum += arr[i];
  return sum / arr.length;
}

// 增强版 AI 评估（异步，加载历史数据）
// ★ V0.3.36: AI 综合分析折叠/展开
var _aiExpanded = false;
var _wpOverviewExpanded = false;
var _wpOverviewAutoCollapseTimer = null;
function toggleWPOverview(forceState){
  _wpOverviewExpanded=typeof forceState==='boolean'?forceState:!_wpOverviewExpanded;
  var content=document.getElementById('wpOverviewContent');
  var icon=document.getElementById('wpOverviewIcon');
  var toggle=document.querySelector('#wpTimeMgmtPanel .wp-overview-toggle');
  if(!content)return;
  if(_wpOverviewExpanded){
    content.style.maxHeight=content.scrollHeight+'px';
    content.style.opacity='1';
  }else{
    content.style.maxHeight=content.scrollHeight+'px';
    requestAnimationFrame(function(){content.style.maxHeight='0';content.style.opacity='0';});
  }
  if(icon)icon.textContent=_wpOverviewExpanded?'收起明细 ▲':'展开明细 ▼';
  if(toggle)toggle.setAttribute('aria-expanded',_wpOverviewExpanded?'true':'false');
  if(!_wpOverviewExpanded)_cancelWPOverviewAutoCollapse();
}
function _cancelWPOverviewAutoCollapse(){
  if(_wpOverviewAutoCollapseTimer){clearTimeout(_wpOverviewAutoCollapseTimer);_wpOverviewAutoCollapseTimer=null;}
}
function _scheduleWPOverviewAutoCollapse(){
  _cancelWPOverviewAutoCollapse();
  if(!_wpOverviewExpanded||!window.matchMedia||!window.matchMedia('(hover:hover)').matches)return;
  _wpOverviewAutoCollapseTimer=setTimeout(function(){
    var panel=document.getElementById('wpTimeMgmtPanel');
    if(!panel||panel.matches(':hover')||panel.contains(document.activeElement))return;
    toggleWPOverview(false);
  },5000);
}
function toggleAIAnalysis(){
  _aiExpanded = !_aiExpanded;
  var el = document.getElementById('aiAnalysisContent');
  var icon = document.getElementById('aiToggleIcon');
  var text = document.getElementById('aiToggleText');
  var section = document.getElementById('aiFeedbackSection');
  if(!el) return;
  if(_aiExpanded){
    section.classList.remove('ai-section-collapsed');
    el.style.maxHeight = '450px';
    el.style.opacity = '1';
    el.style.padding = '12px 16px';
    el.style.marginTop = '0';
    el.style.overflow = 'auto';
    icon.textContent = '▲';
    text.textContent = '收起';
  }else{
    section.classList.add('ai-section-collapsed');
    el.style.maxHeight = '0';
    el.style.opacity = '0';
    el.style.paddingTop = '0';
    el.style.paddingBottom = '0';
    el.style.marginTop = '-8px';
    icon.textContent = '▼';
    text.textContent = '展开';
  }
}
// ★ Tiger 2026-12-30 V0.7.3a：年度周选择默认收起；鼠标悬停网格区域自动展开，
// 滑开 1 秒后自动收起，重新滑入取消倒计时（点击标题仍可手动开合）。
var _yearGridExpanded = false;
var _ygCollapseTimer = null;

function toggleYearGrid(){
  _yearGridExpanded = !_yearGridExpanded;
  if(_yearGridExpanded){
    _expandYearGrid();
  }else{
    _collapseYearGrid();
  }
}

function _expandYearGrid(){
  _yearGridExpanded = true;
  var el = document.getElementById('wpYearGridContent');
  var btn = document.getElementById('wpYearGridToggle');
  if(el){ el.style.maxHeight = '300px'; el.style.opacity = '1'; }
  if(btn) btn.textContent = '▲';
}

function _collapseYearGrid(){
  _yearGridExpanded = false;
  var el = document.getElementById('wpYearGridContent');
  var btn = document.getElementById('wpYearGridToggle');
  if(el){ el.style.maxHeight = '0'; el.style.opacity = '0'; }
  if(btn) btn.textContent = '▼';
}

// 悬停展开 + 滑开 1s 自动收起（容器常驻，innerHTML 重绘不影响监听）
function _bindYearGridAutoCollapse(){
  var grid = document.getElementById('wpYearGrid');
  if(!grid || grid._ygAutoBound) return;
  grid._ygAutoBound = true;
  grid.addEventListener('mouseenter', function(){
    if(_ygCollapseTimer){ clearTimeout(_ygCollapseTimer); _ygCollapseTimer = null; }
    if(!_yearGridExpanded) _expandYearGrid();
  });
  grid.addEventListener('mouseleave', function(){
    if(!_yearGridExpanded) return;
    if(_ygCollapseTimer) clearTimeout(_ygCollapseTimer);
    // ★ V0.7.3d：滑开 3 秒后自动缓慢收起（原 1 秒）
    _ygCollapseTimer = setTimeout(function(){
      _ygCollapseTimer = null;
      if(_yearGridExpanded) _collapseYearGrid();
    }, 3000);
  });
}

async function aiAssessWP() {
  var p = _wpCurrent.plan;
  if (!p) { _showAlert('请先选择一个周计划'); return; }

  var btn = document.getElementById('wpAiAssessBtn');
  var prog = document.getElementById('wpAiProgress');
  var s1=document.getElementById('wpAiStep1'), s2=document.getElementById('wpAiStep2'), s3=document.getElementById('wpAiStep3');

  // ★ V0.6.3b: 优雅动效 — 按钮变深蓝 + 三步进度条
  if (btn) { btn.classList.add('wp-btn-ai--running'); btn.innerHTML = '<span style="font-size:14px;font-weight:700">AI</span><span>分析</span>'; }
  if (prog) prog.classList.add('wp-ai-progress--visible');
  if (s1) s1.classList.add('wp-ai-progress-step--active');

  try {
    var history = await loadWPHistory(p.name);
    if (s1) { s1.classList.remove('wp-ai-progress-step--active'); s1.querySelector('.wp-ai-step-dot').style.animation='none'; }
    if (s2) s2.classList.add('wp-ai-progress-step--active');

    var analysis = [];
    var todayStr = new Date().toISOString().slice(0, 10);

    // === 整体数据统计 ===
    var validTasks = [], completed = 0, inProgress = 0, overdue = 0;
    var problemCount = 0, needBossCount = 0, paused = 0;
    for (var i = 0; i < p.tasks.length; i++) {
      var t = p.tasks[i];
      if (!t || !t.work || !t.work.trim()) continue;
      validTasks.push(t);
      if (t.status === '已完成' || t.status === '延期交付') completed++;
      else if (t.status === '⚙推进中' || t.status === '进行中') inProgress++;
      else if (t.status === '⏸暂停' || t.status === '已逾期') paused++;
      if (t.plannedDate && t.plannedDate < todayStr && t.status !== '已完成' && t.status !== '延期交付') overdue++;
      if (t.problems && t.problems.trim()) problemCount++;
      if (t.needBoss === '是') needBossCount++;
    }

    var total = validTasks.length;
    if (total === 0) {
      analysis.push('📋 本周暂无有效工作任务，请先添加任务后再生成分析。');
    } else {
      // 📊 整体概览
      analysis.push('【📊 整体概览】');
      var compRate = total > 0 ? Math.round(completed / total * 100) : 0;
      analysis.push('本周共 ' + total + ' 项任务：已完成 ' + completed + ' 项(' + compRate + '%)，进行中 ' + inProgress + '  项，已逾期 ' + paused + ' 项。');
      if (overdue > 0) analysis.push('⚠️ 有 ' + overdue + ' 项任务已逾期，建议优先处理。');
      if (completed === total && total > 0) analysis.push('🎉 所有任务均已完成，表现优秀！');

      // 🔝 优先级分布
      analysis.push('');
      analysis.push('【🔝 优先级分布】');
      var priStats = {};
      for (var i = 0; i < validTasks.length; i++) {
        var pri = validTasks[i].goal || '未标记';
        priStats[pri] = (priStats[pri] || 0) + 1;
      }
      for (var pri in priStats) analysis.push(pri + '：' + priStats[pri] + ' 项');
      if (!priStats['重要紧急'] || priStats['重要紧急'] === 0) {
        analysis.push('✅ 无"重要紧急"任务，当前节奏可控。');
      } else if (priStats['重要紧急'] >= 3) {
        analysis.push('⚡ "重要紧急"任务较多(' + priStats['重要紧急'] + '项)，建议评估规划前瞻性。');
      }

      // 🔥 困难分析
      if (problemCount > 0) {
        analysis.push('');
        analysis.push('【🔥 困难与风险】');
        var problemTypes = {};
        for (var i = 0; i < validTasks.length; i++) {
          if (validTasks[i].problems && validTasks[i].problems.trim()) {
            var pt = validTasks[i].problemType || '其他';
            problemTypes[pt] = (problemTypes[pt] || 0) + 1;
          }
        }
        for (var pt in problemTypes) analysis.push(pt + '：' + problemTypes[pt] + ' 项');
        var s3 = problemCount >= total * 0.5 ? '，困难覆盖范围较大，建议与上级集中讨论' : '';
        analysis.push('共 ' + problemCount + '/' + total + ' 项任务涉及困难/问题（' + Math.round(problemCount/total*100) + '%）' + s3);
      }

      // 🕐 逾期预警
      if (overdue > 0) {
        analysis.push('');
        analysis.push('【🕐 逾期预警】');
        for (var i = 0; i < validTasks.length; i++) {
          var ti = validTasks[i];
          if (ti.plannedDate && ti.plannedDate < todayStr && ti.status !== '已完成' && ti.status !== '延期交付') {
            analysis.push('🔴「' + ti.work + '」计划 ' + ti.plannedDate + ' 完成，已逾期。');
          }
        }
      }

      // 🔔 需上级关注
      if (needBossCount > 0) {
        analysis.push('');
        analysis.push('【🔔 需上级关注】');
        analysis.push('共 ' + needBossCount + ' 项任务标记"需上级介入"（' + Math.round(needBossCount/total*100) + '%）');
        if (needBossCount/total >= 0.5) analysis.push('建议主动与上级预约沟通讨论优先级和资源。');
      }

      // 📈 历史对比
      // ★ V0.6.3b: 进入第3步 — 生成建议
      if (s2) s2.classList.remove('wp-ai-progress-step--active');
      if (s3) s3.classList.add('wp-ai-progress-step--active');
      // ★ V0.6.2c: 排序取最近 8 周 + 仅保留有效字段的项，避免脏数据造成「过去 N 千周」误显示
      var validHistory = history.filter(function(hw){return hw && hw.year && hw.week;})
        .sort(function(a,b){return (b.year*100+(+b.week||0)) - (a.year*100+(+a.week||0));})
        .slice(0,8);
      if (validHistory.length > 0) {
        analysis.push('');
        analysis.push('【📈 历史对比】');
        var histComp = 0, histTotal = 0;
        for (var i = 0; i < validHistory.length; i++) {
          var hw = validHistory[i];
          if (hw && hw.tasks) {
            for (var j = 0; j < hw.tasks.length; j++) {
              if (hw.tasks[j].work && hw.tasks[j].work.trim()) { histTotal++; if (hw.tasks[j].status === '已完成' || hw.tasks[j].status === '延期交付') histComp++; }
            }
          }
        }
        if (histTotal > 0) {
          var histRate = Math.round(histComp / histTotal * 100);
          analysis.push('过去 ' + validHistory.length + ' 周平均完成率：' + histRate + '%（' + histComp + '/' + histTotal + '项）');
          if (compRate < histRate - 20) analysis.push('⚠️ 本周完成率明显低于历史平均，需关注。');
        }
      }
    }

    p.aiAnalysis = analysis.map(function(line){
      var t=line.trim();
      if(!t) return '';
      if(t.startsWith('【')) return line;
      return '  \u25CF ' + line;
    }).join('\n');
    p.updatedAt = new Date().toISOString();
    saveWP(p.year, p.month, p.week, p);

    // ★ V0.6.3b: 隐藏进度条，恢复按钮状态，结果淡入
    if (s3) { s2 && s2.classList.remove('wp-ai-progress-step--active'); s3.classList.add('wp-ai-progress-step--active'); }
    setTimeout(function(){
      if (prog) prog.classList.remove('wp-ai-progress--visible');
      if (btn) { btn.classList.remove('wp-btn-ai--running'); btn.innerHTML = '<span style="font-size:14px;font-weight:700">AI</span><span>建议</span>'; }
    }, 400);

    renderWPTable(p);
    // 给 AI 结果区域加 fade-in 类
    setTimeout(function(){
      var fb=document.querySelector('.wp-feedback-box');
      if(fb) fb.classList.add('wp-feedback-box--ai-fadein');
    }, 100);

    _showAlert('AI 建议已生成，请查看下方「AI 建议」区域。');
  } catch (e) {
    console.error('[AI] 分析失败:', e);
    if (prog) prog.classList.remove('wp-ai-progress--visible');
    if (btn) { btn.classList.remove('wp-btn-ai--running'); btn.innerHTML = '<span style="font-size:14px;font-weight:700">AI</span><span>建议</span>'; }
    _showAlert('AI 分析失败：' + (e.message || '未知错误'));
  }
}

// ★ V0.5.79b: 周计划可见性管理函数
var _wpVisTab='grant'; // grant | received

function openWPVisibility(){
  loadWPVisibility();
  document.getElementById('wpVisibilityModal').style.display='flex';
  _wpVisTab='grant';
  renderWPVisTabs();
  renderWPVisGrantList();
}
function closeWPVisibility(){
  document.getElementById('wpVisibilityModal').style.display='none';
}
function switchWPVisTab(tab){
  _wpVisTab=tab;
  renderWPVisTabs();
  if(tab==='grant')renderWPVisGrantList();
  else renderWPVisReceivedList();
}
function renderWPVisTabs(){
  var t1=document.getElementById('wpVisTab1'), t2=document.getElementById('wpVisTab2');
  var g=document.getElementById('wpVisGrantPanel'), r=document.getElementById('wpVisReceivedPanel');
  if(t1){t1.style.cssText=_wpVisTab==='grant'?'flex:1;background:#3B7DB4;color:#fff':'flex:1;background:#CBD5E1;color:#475569';}
  if(t2){t2.style.cssText=_wpVisTab==='received'?'flex:1;background:#3B7DB4;color:#fff':'flex:1;background:#CBD5E1;color:#475569';}
  if(g)g.style.display=_wpVisTab==='grant'?'':'none';
  if(r)r.style.display=_wpVisTab==='received'?'':'none';
}

function renderWPVisGrantList(){
  var list=document.getElementById('wpVisGrantList');
  if(!list)return;
  var myName=currentUser.name;
  var sharedTo=_wpVisibility.sharedTo||[];
  if(sharedTo.length===0){list.innerHTML='<div style="text-align:center;padding:20px;color:#797973;font-size:13px">暂未授权任何同事</div>';return;}
  var html='';
  for(var i=0;i<sharedTo.length;i++){
    html+='<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;margin-bottom:4px;background:#fff;border:1px solid var(--border);border-radius:4px">'+
      '<span style="font-size:13px">'+esc(sharedTo[i])+'</span>'+
      '<button class="btn btn-sm" onclick="wpVisRevoke(\''+esc(sharedTo[i])+'\')" style="background:#fef2f2;color:#dc2626;padding:4px 10px;font-size:11px">移除</button>'+
      '</div>';
  }
  list.innerHTML=html;
}

function renderWPVisReceivedList(){
  var list=document.getElementById('wpVisReceivedList');
  if(!list)return;
  var shared=getSharedToMeList();
  if(shared.length===0){list.innerHTML='<div style="text-align:center;padding:40px;color:#797973">暂无授权</div>';return;}
  var html='';
  for(var i=0;i<shared.length;i++){
    var s=shared[i];
    html+='<div style="padding:10px 12px;margin-bottom:4px;background:#F0F5FF;border:1px solid #D0DDF5;border-radius:4px;font-size:13px">'+
      '📖 <strong>'+esc(s.name)+'</strong> 授权您阅览其周计划</div>';
  }
  list.innerHTML=html;
}

function wpVisSearchMember(){
  var q=(document.getElementById('wpVisSearch')||{}).value||'';
  var results=document.getElementById('wpVisSearchResults');
  if(!results)return;
  if(q.length<1){results.innerHTML='';return;}
  var matches=[];
  for(var i=0;i<allEmployees.length;i++){
    var e=allEmployees[i];
    if(!e.name||e.name===currentUser.name)continue;
    if(e.name.indexOf(q)>=0||(e.empId||'').indexOf(q)>=0){
      // check if already in sharedTo
      var already=(_wpVisibility.sharedTo||[]).indexOf(e.name)>=0;
      matches.push({name:e.name,dept:e.dept,already:already});
    }
    if(matches.length>=8)break;
  }
  if(matches.length===0){results.innerHTML='<div style="padding:8px;color:#797973;font-size:12px">未找到匹配同事</div>';return;}
  var html='';
  for(var i=0;i<matches.length;i++){
    var m=matches[i];
    html+='<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;margin-bottom:4px;background:#fff;border:1px solid var(--border);border-radius:4px;cursor:pointer;'+(m.already?'opacity:.5':'')+'" onclick="'+(m.already?'':'wpVisGrant(\''+esc(m.name)+'\')')+'">'+
      '<div><span style="font-size:13px">'+esc(m.name)+'</span><span style="font-size:11px;color:#797973;margin-left:8px">'+esc(m.dept||'')+'</span></div>'+
      '<span style="font-size:11px;color:'+(m.already?'#9ca3af':'#3B7DB4')+'">'+(m.already?'已授权':'＋ 授权阅览')+'</span>'+
      '</div>';
  }
  results.innerHTML=html;
}

function wpVisGrant(name){
  if(!_wpVisibility.sharedTo)_wpVisibility.sharedTo=[];
  if(_wpVisibility.sharedTo.indexOf(name)<0)_wpVisibility.sharedTo.push(name);
  saveWPVisibility();
  renderWPVisGrantList();
  document.getElementById('wpVisSearch').value='';
  wpVisSearchMember();
  // 重新渲染顶栏下拉
  renderWPSharedView();
  showToast('已授权 '+name+' 查看您的周计划');
}

function wpVisRevoke(name){
  if(!_wpVisibility.sharedTo)return;
  var idx=_wpVisibility.sharedTo.indexOf(name);
  if(idx>=0)_wpVisibility.sharedTo.splice(idx,1);
  saveWPVisibility();
  renderWPVisGrantList();
  renderWPSharedView();
  showToast('已取消 '+name+' 的查看权限');
}

// 渲染"分享给我的"下拉
function renderWPSharedSelect(){
  var shared=getSharedToMeList();
  var div=document.getElementById('wpSharedCustom');
  if(!div)return;
  if(shared.length===0){div.style.display='none';if(_wpViewingShared){switchToMyWP();}return;}
  div.style.display='';
  if(_wpViewingShared){
    var triggerText=document.getElementById('wpSharedTriggerText');
    if(triggerText)triggerText.textContent='📖 '+_wpViewingShared;
  }
  var dd=document.getElementById('wpSharedDropdown');
  if(dd){
    var html='';
    for(var i=0;i<shared.length;i++){
      var s=shared[i];
      var isActive=(s.name===_wpViewingShared)?' active':'';
      html+='<div class="wp-custom-option'+isActive+'" onclick="selectWPSharedOption(\''+esc(s.name)+'\')">📖 '+esc(s.name)+'</div>';
    }
    dd.innerHTML=html;
  }
}
function toggleWPSharedDropdown(){
  var dd=document.getElementById('wpSharedDropdown');
  if(!dd)return;
  dd.style.display=(dd.style.display==='block'?'none':'block');
}
function selectWPSharedOption(name){
  _wpViewingSubordinate=null;
  _wpViewingDeptMember=null;
  _wpViewingShared=name;
  var triggerText=document.getElementById('wpSharedTriggerText');
  if(triggerText)triggerText.textContent='📖 '+name;
  loadWPData();
  renderWPSubSelect();
  renderWPSharedView();
  renderWPUserInfo();
  // 切换到当前年月
  var nowD=new Date();
  selectWP(nowD.getFullYear(),nowD.getMonth()+1,1);
}
window.selectWPSharedOption=selectWPSharedOption;
window.toggleWPSort=toggleWPSort;

// ★ 判断当前查看模式是否为只读（被分享查看）
function isWPReadOnly(){
  return !!_wpViewingShared;
}

// ===== 系统维护模块 =====
