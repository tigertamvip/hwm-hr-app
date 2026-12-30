// ===== HWM HR - 系统维护模块 (System Maintenance) =====
// V0.5.77: 从 app.html 独立提取
//
// 依赖: config.js, 主程序 (USERS, currentUser, supabase, HWM_MODULES)
// 导出: sysInitModule(), sysRenderUserTable(), sysCloseModal()
//
// =============================================

var _sysEditingUid=null;
var _sysEditingSubs={};
var ORG_ROLE_OPTIONS=[
  {value:'chairman',label:'董事长'},
  {value:'general_manager',label:'总经理'},
  {value:'center_head',label:'中心级负责人'},
  {value:'dept_manager',label:'部门经理'},
  {value:'module_manager',label:'模块主管'},
  {value:'staff',label:'一般职员'},
  {value:'advisor',label:'专家顾问'},
  {value:'external_partner',label:'外部合作伙伴'}
];
function getUserOrgRole(user){
  if(user&&user.org_role)return user.org_role;
  var position=user&&user.position||'';
  if(/董事长/.test(position))return 'chairman';
  if(/总经理/.test(position))return 'general_manager';
  if(user&&user.role==='center_head')return 'center_head';
  if(/经理|主管|总监|负责人/.test(position))return 'dept_manager';
  return 'staff';
}
function getRosterOrgRole(employee,existingUser){
  var position=String(employee&&employee.position||'').trim();
  if(/董事长/.test(position))return 'chairman';
  if(/总经理/.test(position))return 'general_manager';
  if(/中心级负责人|中心负责人/.test(position))return 'center_head';
  if(existingUser&&(existingUser.org_role==='center_head'||existingUser.role==='center_head'))return 'center_head';
  if(/专家顾问/.test(position))return 'advisor';
  if(/外部合作伙伴/.test(position))return 'external_partner';
  if(/模块主管/.test(position))return 'module_manager';
  if(/经理|主管|总监|负责人/.test(position))return 'dept_manager';
  return 'staff';
}
// V0.7.1ia：员工档案保存后，自动同步既有系统用户的组织信息。
// 只更新 center/dept/position/org_role；不创建账号，不改变密码、权限、系统角色或上下级关系。
function syncUserOrgFromEmployee(employee){
  if(!employee||!String(employee.name||'').trim())return {status:'invalid',uid:null};
  if(typeof USERS==='undefined'||!USERS)return {status:'not_ready',uid:null};
  var employeeName=String(employee.name).trim();
  var uid=null;
  if(USERS[employeeName])uid=employeeName;
  if(!uid){
    for(var key in USERS){
      if(!USERS.hasOwnProperty(key))continue;
      if(USERS[key]&&String(USERS[key].name||'').trim()===employeeName){uid=key;break;}
    }
  }
  if(!uid)return {status:'not_found',uid:null};

  var existing=USERS[uid];
  var nextCenter=String(employee.center||'').trim();
  var nextDept=String(employee.dept||'').trim();
  var nextPosition=String(employee.position||'').trim();
  var nextOrgRole=getRosterOrgRole(employee,existing);
  var changed=String(existing.center||'').trim()!==nextCenter||
    String(existing.dept||'').trim()!==nextDept||
    String(existing.position||'').trim()!==nextPosition||
    getUserOrgRole(existing)!==nextOrgRole;
  if(!changed)return {status:'unchanged',uid:uid,user:existing};

  var nextUser=Object.assign({},existing);
  nextUser.center=nextCenter;
  nextUser.dept=nextDept;
  nextUser.position=nextPosition;
  nextUser.org_role=nextOrgRole;
  USERS[uid]=nextUser;

  // 当前登录人修改自己的档案时，同步会话，避免各页面继续使用旧组织身份。
  if(typeof currentUser!=='undefined'&&currentUser&&currentUser._uid===uid){
    currentUser.center=nextCenter;
    currentUser.dept=nextDept;
    currentUser.position=nextPosition;
    currentUser.org_role=nextOrgRole;
    try{
      sessionStorage.setItem(AUTH_ORG_CENTER_KEY,nextCenter);
      sessionStorage.setItem(AUTH_DEPT_KEY,nextDept);
      sessionStorage.setItem(AUTH_ORG_ROLE_KEY,nextOrgRole);
    }catch(e){
      if(window.__HWM_AUTH){
        window.__HWM_AUTH.orgCenter=nextCenter;
        window.__HWM_AUTH.dept=nextDept;
        window.__HWM_AUTH.orgRole=nextOrgRole;
      }
    }
  }

  // 系统维护已打开时立即刷新列表；编辑同一用户时同步弹窗，避免旧表单覆盖新值。
  var maintenanceView=document.getElementById('sysMaintenanceView');
  if(maintenanceView&&maintenanceView.style.display!=='none')sysRenderUserTable();
  if(_sysEditingUid===uid){
    ensureSysCenterOption(nextCenter);
    ensureSysDeptOption(nextDept);
    document.getElementById('sysFormPosition').value=nextPosition;
    document.getElementById('sysFormRole').value=nextOrgRole;
  }

  saveUserSettings();
  return {status:'updated',uid:uid,user:nextUser};
}

function isRosterWorkerExcluded(employee){
  var center=String(employee&&employee.center||'').trim();
  var position=String(employee&&employee.position||'').trim();
  // ★ Tiger 2026-12-29 V0.7.1im：优先按用户手动勾选的排除岗位（精确匹配，含「未填岗位」空值）
  if(typeof _rosterExcludedPositions!=='undefined'&&_rosterExcludedPositions!==null){
    return _rosterExcludedPositions.indexOf(position)>=0;
  }
  // 兜底：原常量规则（未经过岗位选择弹窗时）
  var workerPositions=(typeof ROSTER_WORKER_POSITIONS!=='undefined'&&ROSTER_WORKER_POSITIONS)?ROSTER_WORKER_POSITIONS:['检验员'];
  for(var w=0;w<workerPositions.length;w++)if(position.indexOf(workerPositions[w])>=0)return true;
  if(center!=='制造中心')return false;
  var genericPositions=(typeof MANUFACTURING_WORKER_POSITIONS!=='undefined'&&MANUFACTURING_WORKER_POSITIONS)?MANUFACTURING_WORKER_POSITIONS:['员工','生产员工','一线员工'];
  if(genericPositions.indexOf(position)>=0)return true;
  var keywords=(typeof SKIP_POSITIONS!=='undefined'&&SKIP_POSITIONS)?SKIP_POSITIONS:[];
  for(var i=0;i<keywords.length;i++)if(position.indexOf(keywords[i])>=0)return true;
  return false;
}
// ★ Tiger 2026-12-29 V0.7.1in：排除岗位清理保护——管理员与默认名单用户绝不因岗位排除被删
function _isProtectedFromPurge(name,user){
  if(!user)return false;
  if(user.role==='admin')return true;
  if(typeof _DEFAULT_USERS!=='undefined'&&_DEFAULT_USERS){
    for(var k in _DEFAULT_USERS){if(_DEFAULT_USERS.hasOwnProperty(k)&&(_DEFAULT_USERS[k].name===name||k===name))return true;}
  }
  return false;
}
// ★ Tiger 2026-12-29 V0.7.1in：目标管理整合——年度/季度/月度/周四个权限位视为一个整体「目标管理」
// ★ Tiger 2026-12-30 V0.7.2x：'kpi' 键移出目标管理聚合——专管协同中心；目标管理聚合=季/月/周三周期权限
var HWM_TARGET_MODS=['quarterly','monthly','mbo'];
function getOrgRoleLabel(value){
  for(var i=0;i<ORG_ROLE_OPTIONS.length;i++)if(ORG_ROLE_OPTIONS[i].value===value)return ORG_ROLE_OPTIONS[i].label;
  return '一般职员';
}
function _sysHasOptionValue(id,value){
  var el=document.getElementById(id);if(!el||!value)return false;
  for(var i=0;i<el.options.length;i++)if(el.options[i].value===value)return true;
  return false;
}
function ensureSysOrgOption(id,value){
  var el=document.getElementById(id);if(!el)return;
  value=String(value||'').trim();
  if(value&&!_sysHasOptionValue(id,value)){
    var option=document.createElement('option');option.value=value;option.textContent=value;option.setAttribute('data-legacy','true');el.appendChild(option);
  }
  el.value=value;
}
function ensureSysDeptOption(dept){ensureSysOrgOption('sysFormDept',dept);}
function ensureSysCenterOption(center){ensureSysOrgOption('sysFormCenter',center);}
function getUserOrgUnits(user){
  var u=user||{};
  var legacyDept=String(u.dept||'').trim();
  var rosterCenter=getRosterCenterForName(u.name)||'';
  var rosterDept=getRosterDeptForName(u.name)||'';
  var center=rosterCenter||String(u.center||'').trim();
  var isLegacyCenter=legacyDept&&(_sysHasOptionValue('sysFormCenter',legacyDept)||u.role==='center_head'||u.org_role==='center_head');
  if(!center&&isLegacyCenter)center=legacyDept;
  var dept=rosterDept||legacyDept;
  return {center:center,dept:dept};
}

function sysInitModule(){
  console.log('HWM: sysInitModule called, currentUser:',currentUser?currentUser.name:'null','USERS keys:',typeof USERS==='undefined'?'UNDEFINED':Object.keys(USERS).length);
  // ★ 防御：如果 USERS 未初始化或为空，强制重新加载
  if(typeof USERS==='undefined'||!USERS||Object.keys(USERS).length===0){
    console.warn('HWM: USERS is empty/undefined, re-initializing...');
    try{USERS=loadUserSettings();}catch(e){console.error('HWM: USERS reinit failed',e);}
    if(!USERS||Object.keys(USERS).length===0){
      // 最终兜底：直接从 _DEFAULT_USERS 拷贝
      USERS=JSON.parse(JSON.stringify(_DEFAULT_USERS));
      console.log('HWM: USERS fallback to _DEFAULT_USERS, keys:',Object.keys(USERS).length);
    }
  }
  var el=document.getElementById('sysHeaderUser');
  if(el&&currentUser)el.textContent='当前管理员：'+currentUser.name;
  sysRenderUserTable();
  // ★ V0.6.1.j49: 初始化邮件通知开关按钮状态
  _initEmailToggleStatus();
}

function sysRenderUserTable(){
  var tbody=document.getElementById('sysUserTableBody');
  if(!tbody){console.warn('HWM: sysUserTableBody not found');return;}
  var uids=Object.keys(USERS);
  // ★ V0.6.1eo: 应用筛选
  uids=applySysFilterToUids(uids);
  console.log('HWM: sysRenderUserTable rendering',uids.length,'users (filtered)');
  var countEl=document.getElementById('sysUserCount');
  if(countEl)countEl.textContent=Object.keys(USERS).length;
  var filterCountEl=document.getElementById('sysFilterCount');
  if(filterCountEl)filterCountEl.textContent=uids.length;
  // ★ 空数据兜底显示
  if(uids.length===0){
    tbody.innerHTML='<tr><td colspan="16" style="padding:40px 20px;color:var(--text-hint);font-size:13px;text-align:center">没有匹配的用户</td></tr>';
    return;
  }
  var html='';
  for(var i=0;i<uids.length;i++){
    var uid=uids[i],u=USERS[uid];
    var perms=u.permissions||_defaultPerms(u.role);
    // 中心与部门分别取值，旧账号由统一兼容函数解析
    var orgUnits=getUserOrgUnits(u);
    var rosterCenter=orgUnits.center;
    var rosterDept=orgUnits.dept;
    html+='<tr>';
    html+='<td class="sys-col-center" style="font-size:12px;color:var(--text-secondary);text-align:left;white-space:nowrap">'+_h(rosterCenter||'-')+'</td>';
    html+='<td class="sys-col-dept" style="font-size:12px;color:var(--text-secondary);text-align:left;white-space:nowrap">'+_h(rosterDept||'-')+'</td>';
    html+='<td class="sys-col-name sys-td-left"><strong>'+_h(u.name)+'</strong></td>';
    html+='<td class="sys-col-position sys-td-left" style="font-size:12px;color:var(--text-secondary)"><div>'+_h(u.position)+'</div><span class="sys-org-role-chip">'+getOrgRoleLabel(getUserOrgRole(u))+'</span></td>';
    // ★ Tiger 2026-12-29 V0.7.1in：岗位列——与员工信息(花名册)的岗位一致；花名册无此人时回退系统内 position
    var rosterPos=(typeof getRosterLookup==='function')?(getRosterLookup()[u.name]||{}).position:'';
    html+='<td class="sys-col-post sys-td-left" style="font-size:12px;color:var(--text-secondary)">'+_h(rosterPos||u.position||'-')+'</td>';
    html+='<td class="sys-col-uid" style="font-family:monospace;font-size:12px">'+_h(uid)+'</td>';
    html+='<td class="sys-col-action" style="width:70px"><button class="sys-action-btn" onclick="sysOpenEditUser(\''+uid+'\')">编辑</button></td>';
    // 下属列
    var subs=u.subordinates||{};
    var subCount=Object.keys(subs).length;
    var subLabel='—';
    if(subCount>0){
      var dC=0,iC=0;
      for(var sk in subs){if(subs[sk]==='direct')dC++;else iC++;}
      subLabel='<span style="font-size:11px">'+dC+'直/'+iC+'间</span>';
    }
    html+='<td class="sys-col-sub" style="text-align:center">'+subLabel+'</td>';
    // ★ Email 开启列
    html+='<td class="sys-col-email" style="text-align:left;padding-left:10px">'+_renderEmailCell(uid,u)+'</td>';
    for(var j=0;j<HWM_MODULES.length;j++){
      var mod=HWM_MODULES[j];
      // ★ V0.7.1in：目标管理整合——年度/季度/月度/周聚合为一列「目标管理」，仅在首个目标位渲染一次
      if(HWM_TARGET_MODS.indexOf(mod)>=0){
        if(mod===HWM_TARGET_MODS[0]){
          var allOn=HWM_TARGET_MODS.every(function(k){return perms[k]===true;});
          html+='<td><span class="sys-perm-toggle '+(allOn?'sys-perm-yes':'sys-perm-no')+'" onclick="sysToggleTargetPerm(\''+uid+'\')" title="目标管理（年度/季度/月度/周）：'+(allOn?'已授权':'未授权')+'">'+(allOn?'✓':'—')+'</span></td>';
        }
        continue;
      }
      var on=!!perms[mod];
      var cellCls=(typeof HWM_LIVE_MODULES!=='undefined'&&!HWM_LIVE_MODULES[mod])?'sys-perm-offline':'';
      html+='<td class="'+cellCls+'"><span class="sys-perm-toggle '+(on?'sys-perm-yes':'sys-perm-no')+'" onclick="sysTogglePerm(\''+uid+'\',\''+mod+'\')" title="'+(cellCls?'该模块尚未上线':(on?'已授权':'未授权'))+'">'+(on?'✓':'—')+'</span></td>';
    }
    html+='</tr>';
  }
  tbody.innerHTML=html;
  // ★ V0.6.1.gi: 渲染后立即 + 100ms 再算一次（确保 DOM 完全渲染）
  _recalcSysFixedColumns();
  setTimeout(_recalcSysFixedColumns,100);
}

// 测量并应用固定列的 left 值（实际宽度更可靠）
function _recalcSysFixedColumns(){
  var table=document.getElementById('sysUserTable');
  if(!table)return;
  var ths=table.querySelectorAll('thead th');
  if(ths.length<7)return;
  var fixedClasses=['sys-col-center','sys-col-dept','sys-col-name','sys-col-position','sys-col-post','sys-col-uid','sys-col-action','sys-col-sub','sys-col-email'];
  var cumulative=0;
  for(var i=0;i<fixedClasses.length;i++){
    var cls=fixedClasses[i];
    var w=80;
    for(var h=0;h<ths.length;h++){
      if(ths[h].classList.contains(cls)){w=ths[h].offsetWidth;break;}
    }
    // 同步表头
    var ths2=table.querySelectorAll('thead th.'+cls);
    for(var k=0;k<ths2.length;k++)ths2[k].style.left=cumulative+'px';
    // 同步所有 tbody td
    var allTds=table.querySelectorAll('tbody td.'+cls);
    for(var t=0;t<allTds.length;t++)allTds[t].style.left=cumulative+'px';
    cumulative+=w;
  }
}

function sysTogglePerm(uid,mod){
  var u=USERS[uid];
  if(!u||!u.permissions)return;
  u.permissions[mod]=!u.permissions[mod];
  saveUserSettings();
  if(currentUser&&currentUser._uid===uid&&mod==='maintenance'&&!u.permissions[mod]){
    _showAlert('⚠️ 您已关闭自己的系统维护权限，保存后将无法再进入此模块。');
  }
  sysRenderUserTable();
}
// ★ V0.7.1in：目标管理整合开关——统一切换年度/季度/月度/周四个权限位
function sysToggleTargetPerm(uid){
  var u=USERS[uid];
  if(!u||!u.permissions)return;
  var allOn=HWM_TARGET_MODS.every(function(k){return u.permissions[k]===true;});
  var next=!allOn;
  HWM_TARGET_MODS.forEach(function(k){u.permissions[k]=next;});
  saveUserSettings();
  if(typeof syncAllToCloud==='function')syncAllToCloud();
  sysRenderUserTable();
}

// ===== 姓名自动搜索 + 联动填入 =====
var _sysNameMatches=[];
var _sysNameSelIdx=-1;

function sysNameAutocomplete(input){
  var val=input.value.trim();
  var dd=document.getElementById('sysNameDropdown');
  if(!val){dd.style.display='none';_sysNameMatches=[];return;}
  var emps=(typeof allEmployees!=='undefined'&&allEmployees&&allEmployees.length>0)?allEmployees:(window.__PRELOADED_EMPLOYEES__||[]);
  var matches=[];
  var seen={};
  for(var i=0;i<emps.length&&matches.length<20;i++){
    var e=emps[i];
    if(!e.name)continue;
    if(typeof isActive==='function'&&!isActive(e))continue;
    if(e.name.indexOf(val)>=0&&!seen[e.name]){
      seen[e.name]=1;
      matches.push(e);
    }
  }
  _sysNameMatches=matches;
  _sysNameSelIdx=-1;
  if(matches.length===0){dd.style.display='none';return;}
  var html='';
  for(var i=0;i<matches.length;i++){
    var m=matches[i];
    html+='<div onmousedown="event.preventDefault();sysSelectName('+i+')" style="padding:6px 10px;cursor:pointer;border-bottom:1px solid #f0f0f0;font-size:13px" onmouseover="this.style.background=\'#f0f4ff\'" onmouseout="this.style.background=\'#fff\'">';
    html+='<strong>'+_h(m.name)+'</strong>';
    if(m.center)html+=' <span style="color:var(--text-hint);font-size:12px">'+_h(m.center)+'</span>';
    if(m.dept)html+=' <span style="color:var(--text-hint);font-size:12px">'+_h(m.dept)+'</span>';
    if(m.position)html+=' <span style="color:var(--text-hint);font-size:12px">'+_h(m.position)+'</span>';
    html+='</div>';
  }
  dd.innerHTML=html;
  dd.style.display='block';
}

function sysNameKeydown(e){
  var dd=document.getElementById('sysNameDropdown');
  if(dd.style.display==='none'||_sysNameMatches.length===0)return;
  if(e.key==='ArrowDown'){
    e.preventDefault();
    _sysNameSelIdx=Math.min(_sysNameSelIdx+1,_sysNameMatches.length-1);
    sysHighlightNameItem();
  }else if(e.key==='ArrowUp'){
    e.preventDefault();
    _sysNameSelIdx=Math.max(_sysNameSelIdx-1,0);
    sysHighlightNameItem();
  }else if(e.key==='Enter'){
    e.preventDefault();
    if(_sysNameSelIdx>=0)sysSelectName(_sysNameSelIdx);
    else if(_sysNameMatches.length===1)sysSelectName(0);
  }else if(e.key==='Escape'){
    dd.style.display='none';
  }
}

function sysHighlightNameItem(){
  var dd=document.getElementById('sysNameDropdown');
  var items=dd.children;
  for(var i=0;i<items.length;i++){
    items[i].style.background = (i===_sysNameSelIdx)?'#e6f0ff':'#fff';
  }
  if(_sysNameSelIdx>=0&&items[_sysNameSelIdx]){
    items[_sysNameSelIdx].scrollIntoView({block:'nearest'});
  }
}

function sysSelectName(idx){
  var m=_sysNameMatches[idx];
  if(!m)return;
  document.getElementById('sysFormName').value=m.name||'';
  var posEl=document.getElementById('sysFormPosition');
  var centerEl=document.getElementById('sysFormCenter');
  var deptEl=document.getElementById('sysFormDept');
  if(m.position){
    posEl.value=m.position;
    posEl.readOnly=true;
    posEl.style.background='#f5f5f5';
    posEl.style.color='var(--text-hint)';
  }
  var orgUnits=getUserOrgUnits(m);
  ensureSysCenterOption(orgUnits.center);
  ensureSysDeptOption(orgUnits.dept);
  centerEl.style.background='#f5f5f5';
  centerEl.style.color='var(--text-hint)';
  deptEl.style.background='#f5f5f5';
  deptEl.style.color='var(--text-hint)';
  document.getElementById('sysNameDropdown').style.display='none';
  // 自动联动登录用户名：始终用真实中文姓名作为登录用户名
  var uidEl=document.getElementById('sysFormUid');
  if(uidEl&&!uidEl.disabled){
    uidEl.value=m.name||'';
    uidEl.focus();
  }
}

function sysCloseNameDropdown(){
  setTimeout(function(){
    var dd=document.getElementById('sysNameDropdown');
    if(dd)dd.style.display='none';
  },150);
}

function sysResetNameFields(){
  var posEl=document.getElementById('sysFormPosition');
  var centerEl=document.getElementById('sysFormCenter');
  var deptEl=document.getElementById('sysFormDept');
  posEl.readOnly=false;
  posEl.style.background='';
  posEl.style.color='';
  centerEl.style.background='';
  centerEl.style.color='';
  deptEl.readOnly=false;
  deptEl.style.background='';
  deptEl.style.color='';
}

function sysOpenAddUser(){
  try{
    _sysEditingUid=null;
    sysResetNameFields();
    document.getElementById('sysModalTitle').textContent='新增用户';
    document.getElementById('sysEditUid').value='';
    document.getElementById('sysFormName').value='';
    document.getElementById('sysFormPosition').value='';
    document.getElementById('sysFormUid').value='';
    document.getElementById('sysFormUid').disabled=false;
    document.getElementById('sysFormPwd').value='';
    document.getElementById('sysFormCenter').value='';
    document.getElementById('sysFormDept').value='';
    document.getElementById('sysFormRole').value='staff';
    document.getElementById('sysDeleteUserBtn').style.display='none';
    sysBuildPermGrid({mbo:true}); // ★ V0.6.1fl: 新用户默认仅开通「当周行动」
    document.getElementById('sysUserModal').style.display='flex';
  }catch(e){
    console.error('HWM: sysOpenAddUser error:',e);
    _showAlert('打开新增用户失败：'+e.message);
  }
}

function sysOpenEditUser(uid){
  try{
    _sysEditingUid=uid;
    sysResetNameFields();
    var u=USERS[uid];
    if(!u){console.warn('HWM: sysOpenEditUser - user not found:',uid);return;}
    document.getElementById('sysModalTitle').textContent='编辑用户 — '+u.name;
    document.getElementById('sysEditUid').value=uid;
    document.getElementById('sysFormName').value=u.name||'';
    document.getElementById('sysFormPosition').value=u.position||'';
    document.getElementById('sysFormUid').value=uid;
    // 编辑模式下也允许修改登录用户名（方便改名为真实姓名）
    document.getElementById('sysFormUid').disabled=false;
    document.getElementById('sysFormPwd').value=u.pwd||'';
    var orgUnits=getUserOrgUnits(u);
    ensureSysCenterOption(orgUnits.center);
    ensureSysDeptOption(orgUnits.dept);
    document.getElementById('sysFormRole').value=getUserOrgRole(u);
    document.getElementById('sysDeleteUserBtn').style.display='inline-block';
    sysBuildPermGrid(u.permissions||{});
    // 更新下属信息提示
    var info=document.getElementById('sysSubInfo');
    var subs=u.subordinates||{};
    var dC=0,iC=0;
    var subNames=Object.keys(subs).sort();
    for(var sk=0;sk<subNames.length;sk++){if(subs[subNames[sk]]==='direct')dC++;else iC++;}
    if(info) info.textContent=(dC+iC)>0?(dC+' 直属 / '+iC+' 间接'):'—';
    // 更新下属预览列表
    var preview=document.getElementById('sysSubPreview');
    if(preview){
      if(subNames.length===0){
        preview.innerHTML='<span style="color:#aaa">暂无下属</span>';
      }else{
        var phtml='';
        for(var si=0;si<subNames.length;si++){
          var sn=subNames[si],sr=subs[sn];
          var badge=sr==='direct'?'<span style="display:inline-block;background:#dcfce7;color:#166534;padding:1px 6px;border-radius:2px;font-size:11px;margin-left:4px">直属</span>':'<span style="display:inline-block;background:#dbeafe;color:#1e40af;padding:1px 6px;border-radius:2px;font-size:11px;margin-left:4px">间接</span>';
          phtml+='<span style="display:inline-block;background:#f1f5f9;padding:2px 8px;border-radius:4px;margin:2px 4px 2px 0">'+_h(sn)+badge+'</span>';
        }
        preview.innerHTML=phtml;
      }
    }
    var modal=document.getElementById('sysUserModal');
    if(modal){
      console.log('HWM: showing sysUserModal for',uid,'parent:',modal.parentElement?.id||'body');
      modal.style.display='flex';
    }
  }catch(e){
    console.error('HWM: sysOpenEditUser error:',e);
    _showAlert('编辑用户失败：'+e.message);
  }
}

function sysBuildPermGrid(perms){
  var grid=document.getElementById('sysPermGrid');
  if(!grid)return;
  var html='';
  for(var i=0;i<HWM_MODULES.length;i++){
    var mod=HWM_MODULES[i];
    // ★ V0.7.1in：目标管理整合——年度/季度/月度/周聚合为一项「目标管理」
    if(HWM_TARGET_MODS.indexOf(mod)>=0){
      if(mod===HWM_TARGET_MODS[0]){
        var allOn=HWM_TARGET_MODS.every(function(k){return perms[k]===true;});
        html+='<div class="sys-perm-item '+(allOn?'on':'off')+'" onclick="sysFlipPermItem(this,\'__target__\')" data-mod="__target__">';
        html+='<span class="sys-perm-icon">'+(allOn?'✓':'✕')+'</span>';
        html+='<span class="sys-perm-label">目标管理</span>';
        html+='</div>';
      }
      continue;
    }
    var on=perms[mod]===true; // ★ V0.6.1fm: 显式 true 才算开启（修复未定义字段也变 ✓ 的 BUG）
    html+='<div class="sys-perm-item '+(on?'on':'off')+'" onclick="sysFlipPermItem(this,\''+mod+'\')" data-mod="'+mod+'">';
    html+='<span class="sys-perm-icon">'+(on?'✓':'✕')+'</span>';
    html+='<span class="sys-perm-label">'+HWM_MODULE_LABELS[mod]+'</span>';
    html+='</div>';
  }
  grid.innerHTML=html;
}

function sysFlipPermItem(el,mod){
  el.classList.toggle('on');el.classList.toggle('off');
  var icon=el.querySelector('.sys-perm-icon');
  icon.textContent=el.classList.contains('on')?'✓':'✕';
}

function sysSaveUser(){
  var editingUid=_sysEditingUid;
  var uid=document.getElementById('sysFormUid').value.trim();
  var name=document.getElementById('sysFormName').value.trim();
  var position=document.getElementById('sysFormPosition').value.trim();
  var pwd=document.getElementById('sysFormPwd').value.trim();
  var center=document.getElementById('sysFormCenter').value.trim();
  var dept=document.getElementById('sysFormDept').value.trim();
  var orgRole=document.getElementById('sysFormRole').value||'staff';
  var oldU=(editingUid&&USERS[editingUid])||USERS[uid]||{};
  if(!uid){_showAlert('请输入登录用户名');return;}
  if(!name){_showAlert('请输入姓名');return;}
  if(!position){_showAlert('请输入职务');return;}
  if(!pwd){_showAlert('请输入登录密码');return;}
  if(!editingUid&&USERS[uid]){_showAlert('用户名 "'+uid+'" 已存在，请换一个');return;}
  if(editingUid&&editingUid!==uid){
    if(USERS[uid]){_showAlert('用户名 "'+uid+'" 已存在');return;}
    delete USERS[editingUid];
  }
  var items=document.querySelectorAll('#sysPermGrid .sys-perm-item');
  var perms={};
  for(var i=0;i<items.length;i++){
    var dm=items[i].dataset.mod,on=items[i].classList.contains('on');
    // ★ V0.7.1in：目标管理聚合项展开为年度/季度/月度/周四个权限位
    if(dm==='__target__'){for(var t=0;t<HWM_TARGET_MODS.length;t++)perms[HWM_TARGET_MODS[t]]=on;}
    else perms[dm]=on;
  }
  USERS[uid]={pwd:pwd,name:name,role:oldU.role||'staff',org_role:orgRole,center:center,dept:dept,position:position,centerKeyword:oldU.centerKeyword||'',permissions:perms,reports:oldU.reports||_defaultReports(),subordinates:oldU.subordinates||_sysEditingSubs||{}};
  saveUserSettings();
  sysCloseModal();
  sysRenderUserTable();
  if(currentUser&&(editingUid===currentUser._uid||(!editingUid&&uid===currentUser._uid))){
    currentUser.name=name;currentUser.position=position;currentUser.center=center;currentUser.dept=dept;currentUser.org_role=orgRole;
    try{
      sessionStorage.setItem(AUTH_USER_KEY,name);
      sessionStorage.setItem(AUTH_DEPT_KEY,dept);
      sessionStorage.setItem(AUTH_ORG_CENTER_KEY,center);
      sessionStorage.setItem(AUTH_ORG_ROLE_KEY,orgRole);
    }catch(e){
      if(window.__HWM_AUTH){window.__HWM_AUTH.user=name;window.__HWM_AUTH.dept=dept;window.__HWM_AUTH.orgCenter=center;window.__HWM_AUTH.orgRole=orgRole;}
    }
  }
}

async function sysDeleteUser(){
  if(!_sysEditingUid)return;
  var uName=USERS[_sysEditingUid]?.name||_sysEditingUid;
  var ok=await _showConfirm('⚠️ 确定要删除用户「'+uName+'」吗？此操作不可恢复！<br><br>Are you sure you want to delete user "'+uName+'"? This action cannot be undone.');
  if(!ok)return;
  var deletedUid=_sysEditingUid;
  delete USERS[deletedUid];
  // ★ V0.7.1en: 级联清除所有上级下属列表中对该用户的引用（通用机制）
  if(typeof removeSubordinateRefs==='function')removeSubordinateRefs(uName);
  saveUserSettings();
  // ★ 同步从 Supabase 删除该用户（防止其他设备拉取到已删除的用户）
  (async function(){
    try{
      var resp=await supabase.from(SUPABASE_USERS_TABLE).delete().eq('uid',deletedUid);
      if(resp.error)console.warn('HWM: Cloud delete user failed',resp.error.message);
      else console.log('HWM: User deleted from cloud:',deletedUid);
    }catch(e){console.warn('HWM: Cloud delete user error',e.message);}
  })();
  sysCloseModal();
  sysRenderUserTable();
}

// ===== 下属管理面板 =====
function sysOpenSubPanel(){
  if(!_sysEditingUid)return;
  var u=USERS[_sysEditingUid];
  if(!u)return;
  // 确保 sysSubPanel 在 body 顶层（防止因 HTML 解析错误被放入 appView 导致 position:fixed 失效）
  var panel=document.getElementById('sysSubPanel');
  if(panel.parentElement!==document.body){
    document.body.appendChild(panel);
  }
  document.getElementById('sysSubPanelTitle').textContent='设置下属 — '+u.name;
  _sysEditingSubs=JSON.parse(JSON.stringify(u.subordinates||{}));
  // ★ V0.7.1ip：填充中心下拉（数据源自员工信息），再级联填充部门下拉
  var centerSel=document.getElementById('sysSubCenterFilter');
  if(centerSel){
    var centers=sysGetAllCenters();
    centerSel.innerHTML='<option value="">全部中心</option>';
    for(var ci=0;ci<centers.length;ci++){
      centerSel.innerHTML+='<option value="'+_h(centers[ci])+'">'+_h(centers[ci])+'</option>';
    }
    centerSel.value='';
  }
  // 填充部门下拉（初始为全部中心的部门）
  _sysSubRenderDeptOptions('');
  document.getElementById('sysSubSearch').value='';
  sysRenderSubList();
  document.getElementById('sysSubPanel').style.setProperty('display','flex','important');
}

function sysCloseSubPanel(){
  document.getElementById('sysSubPanel').style.display='none';
  _sysEditingSubs={};
}

// ★ Tiger 2026-12-29 V0.7.1ip：中心/部门筛选数据源统一为员工信息(花名册)在职员工，移除 USERS 混入（避免冗余/过时部门），随花名册自动适配
function _sysSubRosterActive(){
  var emps=(typeof allEmployees!=='undefined'&&allEmployees&&allEmployees.length>0)?allEmployees:(window.__PRELOADED_EMPLOYEES__||[]);
  var out=[];
  for(var i=0;i<emps.length;i++){var e=emps[i];if(e&&e.name&&(typeof isActive!=='function'||isActive(e)))out.push(e);}
  return out;
}
function sysGetAllCenters(){
  var centers={};
  var emps=_sysSubRosterActive();
  for(var i=0;i<emps.length;i++){var c=String(emps[i].center||'').trim();if(c)centers[c]=1;}
  return Object.keys(centers).sort();
}
function sysGetAllDepts(center){
  var depts={};
  var emps=_sysSubRosterActive();
  for(var i=0;i<emps.length;i++){
    var e=emps[i];
    if(center&&String(e.center||'').trim()!==center)continue;
    var d=String(e.dept||'').trim();
    if(d)depts[d]=1;
  }
  return Object.keys(depts).sort();
}
// 中心变化 → 重建部门下拉（仅保留该中心实际部门）→ 重渲染列表
function sysSubCenterChange(){
  var center=document.getElementById('sysSubCenterFilter').value;
  _sysSubRenderDeptOptions(center);
  sysRenderSubList();
}
function _sysSubRenderDeptOptions(center){
  var deptSel=document.getElementById('sysSubDeptFilter');
  if(!deptSel)return;
  var depts=sysGetAllDepts(center);
  var cur=deptSel.value;
  deptSel.innerHTML='<option value="">全部部门</option>';
  for(var i=0;i<depts.length;i++){deptSel.innerHTML+='<option value="'+_h(depts[i])+'">'+_h(depts[i])+'</option>';}
  deptSel.value=(cur&&depts.indexOf(cur)>=0)?cur:'';
}

function sysGetFilteredEmps(){
  var centerEl=document.getElementById('sysSubCenterFilter');
  var center=centerEl?centerEl.value:'';
  var dept=document.getElementById('sysSubDeptFilter').value;
  var search=(document.getElementById('sysSubSearch').value||'').toLowerCase();
  var emps=(typeof allEmployees!=='undefined'&&allEmployees&&allEmployees.length>0)?allEmployees:(window.__PRELOADED_EMPLOYEES__||[]);
  var result=[];
  var seen={};
  // 先加员工信息中的
  for(var i=0;i<emps.length;i++){
    var e=emps[i];
    if(!e.name||!isActive(e))continue;
    if(center&&String(e.center||'').trim()!==center)continue;
    if(dept&&e.dept!==dept)continue;
    if(search&&e.name.toLowerCase().indexOf(search)<0)continue;
    seen[e.name]=1;
    result.push({name:e.name,dept:e.dept,position:e.position,center:e.center});
  }
  // 再加 USERS 中有但不在员工信息中的（保留合法账号，但同样受中心/部门过滤）
  for(var k in USERS){
    if(!USERS.hasOwnProperty(k))continue;
    var u=USERS[k];
    if(!u.name||seen[u.name])continue;
    if(center&&String(u.center||'').trim()!==center)continue;
    if(dept&&u.dept!==dept)continue;
    if(search&&u.name.toLowerCase().indexOf(search)<0)continue;
    result.push({name:u.name,dept:u.dept,position:u.position,center:u.center});
  }
  return result;
}

function sysRenderSubList(){
  var emps=sysGetFilteredEmps();
  var u=USERS[_sysEditingUid];
  var myName=u?u.name:'';
  var html='<div style="min-width:100%"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr style="background:#F7F8FA;border-bottom:2px solid var(--border)">';
  html+='<th style="padding:10px 12px;text-align:left;font-weight:600">姓名</th>';
  html+='<th style="padding:10px 12px;text-align:left;font-weight:600">部门</th>';
  html+='<th style="padding:10px 12px;text-align:left;font-weight:600">职务</th>';
  html+='<th style="padding:10px 12px;text-align:center;font-weight:600;width:100px">关系</th>';
  // ★ V0.5.79b: WP可见性
  html+='<th style="padding:10px 12px;text-align:center;font-weight:600;font-size:11px">可看我的<br>周计划</th>';
  html+='</tr></thead><tbody>';
  var direct=0,indirect=0;
  // ★ 加载该用户的可见性
  var visKey='hwm_wp_visibility_'+_sysEditingUid;
  var visRaw=localStorage.getItem(visKey);
  var visData=visRaw?JSON.parse(visRaw):{};
  var sharedTo=visData.sharedTo||[];
  for(var i=0;i<emps.length;i++){
    var e=emps[i];
    if(e.name===myName)continue;
    var rel=_sysEditingSubs[e.name]||'none';
    if(rel==='direct')direct++;else if(rel==='indirect')indirect++;
    var bg=i%2?'#FAFBFC':'white';
    var wpShared=sharedTo.indexOf(e.name)>=0;
    html+='<tr style="background:'+bg+';border-bottom:1px solid var(--border-light, #eee)">';
    html+='<td style="padding:6px 10px;font-weight:500">'+_h(e.name)+'</td>';
    html+='<td style="padding:6px 10px;color:#797973">'+_h(e.dept)+'</td>';
    html+='<td style="padding:6px 10px;color:#797973">'+_h(e.position)+'</td>';
    html+='<td style="padding:5px 10px;text-align:center"><div class="sys-rel-group" data-name="'+_h(e.name)+'">';
    ['none','direct','indirect'].forEach(function(value){
      var label=value==='direct'?'直属':value==='indirect'?'间接':'无';
      html+='<button type="button" class="sys-rel-option sys-rel-'+value+(rel===value?' is-active':'')+'" data-value="'+value+'" onclick="sysToggleSubRel(\''+_h(e.name)+'\',\''+value+'\')">'+label+'</button>';
    });
    html+='</div></td>';
    // WP可见性复选框
    html+='<td style="padding:6px 10px;text-align:center"><input type="checkbox" '+(wpShared?'checked':'')+' onchange="sysToggleWPShared(\''+_h(e.name)+'\',this.checked)" style="cursor:pointer;accent-color:#3B7DB4;width:16px;height:16px"></td>';
    html+='</tr>';
  }
  if(emps.length===0)html+='<tr><td colspan="4" style="padding:30px;text-align:center;color:#797973">无匹配员工</td></tr>';
  html+='</tbody></table></div>';
  document.getElementById('sysSubList').innerHTML=html;
  document.getElementById('sysSubStats').innerHTML='<span class="sys-sub-stat"><strong>'+emps.length+'</strong> 人</span><span class="sys-sub-stat">直属 <strong>'+direct+'</strong></span><span class="sys-sub-stat">间接 <strong>'+indirect+'</strong></span>';
}

function sysToggleSubRel(name,rel){
  if(rel==='none')delete _sysEditingSubs[name];
  else _sysEditingSubs[name]=rel;
  sysRenderSubList();
}

// ★ V0.5.79b: 切换WP周计划可见性
function sysToggleWPShared(name,checked){
  var key='hwm_wp_visibility_'+_sysEditingUid;
  var raw=localStorage.getItem(key);
  var data=raw?JSON.parse(raw):{};
  if(!data.sharedTo)data.sharedTo=[];
  var idx=data.sharedTo.indexOf(name);
  if(checked&&idx<0)data.sharedTo.push(name);
  else if(!checked&&idx>=0)data.sharedTo.splice(idx,1);
  localStorage.setItem(key,JSON.stringify(data));
}

function sysSaveSubs(){
  if(!_sysEditingUid)return;
  var u=USERS[_sysEditingUid];
  if(!u)return;
  u.subordinates=_sysEditingSubs;
  saveUserSettings();
  // 更新信息提示 + 预览列表
  var info=document.getElementById('sysSubInfo');
  var direct=0,indirect=0;
  var subNames=Object.keys(_sysEditingSubs).sort();
  for(var k=0;k<subNames.length;k++){if(_sysEditingSubs[subNames[k]]==='direct')direct++;else indirect++;}
  if(info) info.textContent=direct+' 直属 / '+indirect+' 间接';
  var preview=document.getElementById('sysSubPreview');
  if(preview){
    if(subNames.length===0){
      preview.innerHTML='<span style="color:#aaa">暂无下属</span>';
    }else{
      var phtml='';
      for(var si=0;si<subNames.length;si++){
        var sn=subNames[si],sr=_sysEditingSubs[sn];
        var badge=sr==='direct'?'<span style="display:inline-block;background:#dcfce7;color:#166534;padding:1px 6px;border-radius:2px;font-size:11px;margin-left:4px">直属</span>':'<span style="display:inline-block;background:#dbeafe;color:#1e40af;padding:1px 6px;border-radius:2px;font-size:11px;margin-left:4px">间接</span>';
        phtml+='<span style="display:inline-block;background:#f1f5f9;padding:2px 8px;border-radius:4px;margin:2px 4px 2px 0">'+_h(sn)+badge+'</span>';
      }
      preview.innerHTML=phtml;
    }
  }
  sysCloseSubPanel();
  sysRenderUserTable();
  _showAlert('下属关系已保存！');
}

// 获取某用户的所有下属姓名列表（用于 MBO/KPI）
function getSubordinates(uid){
  if(!uid)return [];
  var u=USERS[uid];
  if(!u||!u.subordinates)return [];
  if(Array.isArray(u.subordinates)) return u.subordinates;
  return Object.keys(u.subordinates);
}

// 获取某用户的下属详情（含关系类型）
function getSubordinatesDetail(uid){
  if(!uid)return {};
  var u=USERS[uid];
  if(!u||!u.subordinates)return {};
  if(Array.isArray(u.subordinates)){
    var obj={};
    for(var i=0;i<u.subordinates.length;i++) obj[u.subordinates[i]]='direct';
    return obj;
  }
  return JSON.parse(JSON.stringify(u.subordinates));
}

function sysCloseModal(){
  document.getElementById('sysUserModal').style.display='none';
  _sysEditingUid=null;
}

// ★ V0.6.1ex: 从员工信息导入 — 两阶段预览确认，透明安全
// 阶段0：弹出「岗位排除选择」，由用户勾选无需使用本程序、不导入系统用户的岗位
// 阶段1：扫描员工信息 → 过滤用户勾选排除岗位/非在职 → 对比差异 → 展示预览
// 阶段2：用户确认后才执行新增/删除
// ★ Tiger 2026-12-29：syncMode 同步范围——'both' 新增+离职+更新（默认）、'add' 仅新增、'remove' 仅离职
// ★ Tiger 2026-12-29 V0.7.1im：排除岗位由用户每次手动勾选（非写死），列出花名册实际全部岗位（带在职人数）供选择
// 默认勾选项（可被用户改选）：常见一线作业类岗位
var ROSTER_EXCLUDE_DEFAULTS=['工人','检验员','质检员','生产组长','质检组长','检验组长','组长'];
var ROSTER_EXCLUDE_LS_KEY='roster_exclude_positions_v1';
// 运行时用户勾选的排除岗位集合（精确匹配 position）；null 表示尚未选择（走原常量逻辑）
var _rosterExcludedPositions=null;
function _rosterLoadExcludedPositions(){
  try{var raw=localStorage.getItem(ROSTER_EXCLUDE_LS_KEY);if(!raw)return null;var arr=JSON.parse(raw);return Array.isArray(arr)?arr:null;}catch(_e){return null;}
}
function _rosterSaveExcludedPositions(arr){
  try{localStorage.setItem(ROSTER_EXCLUDE_LS_KEY,JSON.stringify(arr||[]));}catch(_e){}
}
function sysRosterSync(syncMode){
  syncMode=syncMode||'both';
  var emps=(typeof allEmployees!=='undefined'&&allEmployees)?allEmployees:[];
  if(emps.length===0){_showAlert('暂无团队人才数据，请先到"人才团队"导入花名册','提示');return;}
  // 弹「岗位排除选择」，确认后执行扫描
  _promptRosterExcludePositions(emps,function(selected){
    _rosterExcludedPositions=selected;
    _rosterSaveExcludedPositions(selected);
    _sysRosterSyncScan(syncMode);
  });
}
// 收集花名册中全部在职员工的岗位分布（含各岗位在职人数），供用户勾选排除项
function _promptRosterExcludePositions(emps,onConfirm){
  var posCount={};
  for(var i=0;i<emps.length;i++){
    var e=emps[i];if(!e||!e.name)continue;
    if(typeof isResigned==='function'?isResigned(e):((e.status||'')==='已离职'))continue;
    var p=String(e.position||'').trim();
    if(!p)p='（未填岗位）';
    posCount[p]=(posCount[p]||0)+1;
  }
  var positions=Object.keys(posCount).sort(function(a,b){return posCount[b]-posCount[a];});
  // 上次勾选或默认勾选
  var prev=_rosterLoadExcludedPositions();
  if(!prev){prev=ROSTER_EXCLUDE_DEFAULTS.filter(function(d){return positions.indexOf(d)>=0;});}
  var checkedSet={};for(var c=0;c<prev.length;c++)checkedSet[prev[c]]=true;

  var html='<div class="_confirm-card" style="max-width:600px">';
  html+='<div class="_confirm-title" style="padding:18px 24px 12px">选择无需使用本程序的岗位</div>';
  html+='<div class="_confirm-body" style="padding:0 24px 12px;line-height:1.6">';
  html+='<div style="font-size:12px;color:#6b7280;margin-bottom:10px">请勾选<strong style="color:#B4453C">无需使用本程序、不导入系统维护用户名单</strong>的岗位（如花名册中的一线作业岗位）。已勾选 '+prev.length+' 项，可在下方改选。</div>';
  html+='<div id="_rosterPosList" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:4px;padding:8px 12px;max-height:280px;overflow-y:auto">';
  for(var j=0;j<positions.length;j++){
    var pos=positions[j],cnt=posCount[pos];
    var ck=checkedSet[pos]?' checked':'';
    html+='<label style="display:flex;align-items:center;gap:8px;padding:4px 0;font-size:13px;cursor:pointer;border-bottom:1px dashed #eef2f6">'+
      '<input type="checkbox" class="_rosterPosCk" value="'+esc(pos)+'"'+ck+' style="width:15px;height:15px;accent-color:#1967d2;cursor:pointer">'+
      '<span style="flex:1;color:#0F2C4B">'+esc(pos)+'</span>'+
      '<span style="color:#9ca3af;font-size:12px">'+cnt+' 人</span></label>';
  }
  html+='</div>';
  html+='<div style="display:flex;gap:12px;margin-top:10px;font-size:12px">';
  html+='<button type="button" id="_rosterPosAll" style="background:none;border:none;color:#1967d2;cursor:pointer;padding:0">全选</button>';
  html+='<button type="button" id="_rosterPosNone" style="background:none;border:none;color:#1967d2;cursor:pointer;padding:0">全不选</button>';
  html+='</div>';
  html+='</div>';
  html+='<div class="_confirm-actions" style="padding:0 24px 18px">';
  html+='<button class="_confirm-btn-cancel" id="_rosterPosCancel">取消</button>';
  html+='<button class="_confirm-btn-ok" id="_rosterPosOk">确认并扫描</button>';
  html+='</div></div>';

  var overlay=document.createElement('div');
  overlay.className='_confirm-overlay';
  overlay.innerHTML=html;
  overlay.addEventListener('click',function(ev){if(ev.target===overlay)overlay.remove();});
  document.body.appendChild(overlay);
  overlay.querySelector('#_rosterPosAll').onclick=function(){var cks=overlay.querySelectorAll('._rosterPosCk');for(var k=0;k<cks.length;k++)cks[k].checked=true;};
  overlay.querySelector('#_rosterPosNone').onclick=function(){var cks=overlay.querySelectorAll('._rosterPosCk');for(var k=0;k<cks.length;k++)cks[k].checked=false;};
  overlay.querySelector('#_rosterPosCancel').onclick=function(){overlay.remove();};
  overlay.querySelector('#_rosterPosOk').onclick=function(){
    var cks=overlay.querySelectorAll('._rosterPosCk');
    var selected=[];
    for(var k=0;k<cks.length;k++){if(cks[k].checked){var v=cks[k].value;selected.push(v==='（未填岗位）'?'':v);}}
    overlay.remove();
    if(typeof onConfirm==='function')onConfirm(selected);
  };
}
function _sysRosterSyncScan(syncMode){
  syncMode=syncMode||'both';
  var emps=(typeof allEmployees!=='undefined'&&allEmployees)?allEmployees:[];
  var skipStatus=(typeof SKIP_STATUS!=='undefined'&&SKIP_STATUS)?SKIP_STATUS:[];
  var activeStatus=(typeof ACTIVE_STATUS!=='undefined'&&ACTIVE_STATUS)?ACTIVE_STATUS:[];
  var toAdd=[];
  var toUpdate=[];
  var toRemove=[];
  var toPurge=[];   // ★ V0.7.1in：被勾选排除岗位且已在系统用户中的在职员工（待清理）
  var toOrphan=[];  // ★ V0.7.1io：USERS 中有、但花名册已不存在的用户（历史遗留，待清理）
  var skipped=[];   // 制造中心生产工人及检验员及其他非在职状态
  var rosterNames={}; // 符合导入条件的在职员工
  var allRosterNames={}; // ★ V0.7.1io：花名册全部名字（含在职/离职），用于反向校验
  var userCount=Object.keys(USERS).length;

  for(var i=0;i<emps.length;i++){
    var e=emps[i];if(!e||!e.name)continue;
    allRosterNames[e.name]=true;
    var status=(e.status||'').trim();
    // 状态过滤：已离职 → 记录到清理列表（如果 USERS 中有同名用户）
    // ★ Tiger 2026-12-29 修正：优先 HR 统一口径 isResigned（resignDate 或 status='已离职'），否则「离职删用户」因 skipStatus 为空永不生效
    var isResignedEmp=false;
    if(typeof isResigned==='function'){isResignedEmp=isResigned(e);}
    else{for(var rs=0;rs<skipStatus.length;rs++){if(status===skipStatus[rs]||status.indexOf(skipStatus[rs])>=0){isResignedEmp=true;break;}}}
    if(isResignedEmp){
      if(USERS[e.name])toRemove.push(e.name);
      continue;
    }
    // 状态必须是白名单才走后续逻辑
    if(activeStatus.length>0){
      var isActive=false;
      for(var as=0;as<activeStatus.length;as++){if(status===activeStatus[as]){isActive=true;break;}}
      if(!isActive){skipped.push(e);continue;}
    }
    // 仅制造中心生产工人及检验员不导入，其他在职岗位全部保留
    // ★ Tiger 2026-12-29 V0.7.1in：被勾选排除岗位的在职员工，若已在系统用户中，一并清理删除
    if(isRosterWorkerExcluded(e)){
      skipped.push(e);
      if(USERS[e.name]&&!_isProtectedFromPurge(e.name,USERS[e.name]))toPurge.push(e.name);
      continue;
    }
    // 符合导入条件的在职员工：记录名字
    rosterNames[e.name]=true;
    var existing=USERS[e.name];
    if(!existing){
      toAdd.push(e);
    }else{
      var nextOrgRole=getRosterOrgRole(e,existing);
      if(String(existing.center||'')!==String(e.center||'')||
         String(existing.dept||'')!==String(e.dept||'')||
         String(existing.position||'')!==String(e.position||'')||
         getUserOrgRole(existing)!==nextOrgRole){
        toUpdate.push({employee:e,orgRole:nextOrgRole});
      }
    }
  }

  // ★ 关键安全设计：只清理"花名册中标记为离职"的用户 + "花名册外"的用户，不碰其他 USERS
  // ★ V0.7.1io：花名册外用户清理——USERS 中有、但花名册已不存在的用户（历史遗留脏数据，如许文静/韩晓宇/郑海峰）
  // 保护：管理员与默认名单用户绝不清理（_isProtectedFromPurge）
  // ★ V0.7.1is 修复：toOrphan 存 uid（USERS 键），判定 name/uid 双查——此前存 name，SYXF 用户 name 带后缀与键不一致导致 delete 失败
  for(var uid in USERS){
    if(!USERS.hasOwnProperty(uid))continue;
    var uu=USERS[uid];
    var nm=(uu&&uu.name)||uid;
    if(allRosterNames[nm]||allRosterNames[uid])continue;  // 花名册中存在（按姓名或用户名）→ 保留
    if(_isProtectedFromPurge(nm,uu))continue;    // 管理员/默认用户 → 保护
    toOrphan.push(uid);
  }
  // ★ Tiger 2026-12-29：按同步范围过滤——仅新增时不删不更新组织信息；仅离职时不增不更新
  if(syncMode==='add'){toRemove=[];toUpdate=[];toPurge=[];toOrphan=[];}
  else if(syncMode==='remove'){toAdd=[];toUpdate=[];}

  if(toAdd.length===0&&toUpdate.length===0&&toRemove.length===0&&toPurge.length===0&&toOrphan.length===0){
    _showAlert('符合导入条件的在职员工均已在系统列表中，组织信息无需更新','从员工信息导入');
    return;
  }

  // ★ 安全阈值：新增过多时强制确认
  if(toAdd.length>30){
    _showConfirm('⚠️ 本次将新增 '+toAdd.length+' 个用户（超过30人安全阈值）\n\n符合导入条件的在职员工 '+(Object.keys(rosterNames).length)+' 人，现有用户 '+userCount+' 人\n\n是否继续？','新增安全确认').then(function(ok){
      if(!ok)return;
      showRosterSyncDialog(toAdd,toRemove,skipped,emps.length,userCount,toUpdate,toPurge,toOrphan);
    });
    return;
  }

  showRosterSyncDialog(toAdd,toRemove,skipped,emps.length,userCount,toUpdate,toPurge,toOrphan);
}

function showRosterSyncDialog(toAdd,toRemove,skipped,empTotal,userTotal,toUpdate,toPurge,toOrphan){
  toUpdate=toUpdate||[];
  toPurge=toPurge||[];
  toOrphan=toOrphan||[];
  var unchanged=Math.max(0,userTotal-toRemove.length-toUpdate.length-toPurge.length-toOrphan.length);
  var html='<div class="_confirm-card" style="max-width:580px">';
  html+='<div class="_confirm-title" style="padding:18px 24px 12px">从员工信息导入</div>';
  html+='<div class="_confirm-body" style="padding:0 24px 12px;line-height:1.6">';
  html+='<div style="font-size:12px;color:#6b7280;margin-bottom:12px">员工信息 '+empTotal+' 人 → 现有 '+userTotal+' 个系统用户</div>';

  // 新增
  if(toAdd.length>0){
    html+='<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><span style="color:#2563EB;font-size:16px">➕</span><strong style="color:#2563EB">新增 '+toAdd.length+' 人</strong><span style="color:#9ca3af;font-size:11px">（年度/季度/月度/周计划默认开放，其他权限需单独授权）</span></div>';
    html+='<div style="background:#eff6ff;border-radius:4px;padding:6px 10px;margin-bottom:10px;max-height:140px;overflow-y:auto">';
    for(var a=0;a<toAdd.length;a++){
      var ae=toAdd[a];
      html+='<div style="font-size:12px;padding:2px 0"><strong>'+esc(ae.name)+'</strong>';
      if(ae.dept)html+=' <span style="color:#6b7280">'+esc(ae.dept)+'</span>';
      if(ae.position)html+=' <span style="color:#9ca3af">· '+esc(ae.position)+'</span>';
      html+='</div>';
    }
    html+='</div>';
  }

  // 既有用户组织信息更新
  if(toUpdate.length>0){
    html+='<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><strong style="color:#2F648F">更新组织信息 '+toUpdate.length+' 人</strong><span style="color:#9ca3af;font-size:11px">（保留密码、系统权限与下属关系）</span></div>';
    html+='<div style="background:#f4f7fa;border-radius:4px;padding:6px 10px;margin-bottom:10px;max-height:160px;overflow-y:auto">';
    for(var u=0;u<toUpdate.length;u++){
      var update=toUpdate[u],emp=update.employee;
      html+='<div style="font-size:12px;padding:2px 0"><strong>'+esc(emp.name)+'</strong>';
      html+=' <span style="color:#6b7280">'+esc(emp.center||'-')+' / '+esc(emp.dept||'-')+' / '+esc(emp.position||'-')+' / '+esc(getOrgRoleLabel(update.orgRole))+'</span></div>';
    }
    html+='</div>';
  }

  // 离职清理
  if(toRemove.length>0){
    html+='<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><span style="color:#D64352;font-size:16px">🗑</span><strong style="color:#D64352">离职清理 '+toRemove.length+' 人</strong></div>';
    html+='<div style="background:#fef2f2;border-radius:4px;padding:6px 10px;margin-bottom:10px;font-size:12px">';
    for(var r=0;r<toRemove.length;r++){html+=esc(toRemove[r])+(r<toRemove.length-1?'、':'');}
    html+='</div>';
  }

  // ★ V0.7.1in：排除岗位清理（被勾选排除岗位、但已在系统用户中的在职员工）
  if(toPurge.length>0){
    html+='<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><span style="color:#D64352;font-size:16px">🗑</span><strong style="color:#D64352">排除岗位清理 '+toPurge.length+' 人</strong><span style="color:#9ca3af;font-size:11px">（已勾选无需使用本程序的岗位）</span></div>';
    html+='<div style="background:#fef2f2;border-radius:4px;padding:6px 10px;margin-bottom:10px;font-size:12px">';
    for(var pr=0;pr<toPurge.length;pr++){html+=esc(toPurge[pr])+(pr<toPurge.length-1?'、':'');}
    html+='</div>';
  }

  // ★ V0.7.1io：花名册外用户清理（USERS 中有、但花名册已不存在的用户）
  if(toOrphan.length>0){
    html+='<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><span style="color:#D64352;font-size:16px">🗑</span><strong style="color:#D64352">花名册外用户清理 '+toOrphan.length+' 人</strong><span style="color:#9ca3af;font-size:11px">（系统用户中存在、但花名册已无此人）</span></div>';
    html+='<div style="background:#fef2f2;border-radius:4px;padding:6px 10px;margin-bottom:10px;font-size:12px">';
    for(var or2=0;or2<toOrphan.length;or2++){var onm=(USERS[toOrphan[or2]]&&USERS[toOrphan[or2]].name)||toOrphan[or2];html+=esc(onm)+(or2<toOrphan.length-1?'、':'');}
    html+='</div>';
  }

  // 不变
  html+='<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><span style="color:#6b7280;font-size:14px">✓</span><strong style="color:#6b7280">不变 '+unchanged+' 人</strong></div>';

  // 已过滤
  if(skipped.length>0){
    html+='<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;margin-top:8px"><span style="color:#9ca3af;font-size:14px">⏭</span><strong style="color:#9ca3af">已过滤 '+skipped.length+' 人</strong><span style="color:#9ca3af;font-size:11px">（已勾选排除岗位/非在职状态）</span></div>';
  }

  html+='</div>';
  html+='<div class="_confirm-actions" style="padding:0 24px 18px">';
  html+='<button class="_confirm-btn-cancel" onclick="document.getElementById(\'_sysSyncOverlay\').remove()">取消</button>';
  html+='<button class="_confirm-btn-ok" onclick="sysDoRosterSync()">确认导入</button>';
  html+='</div></div>';

  var overlay=document.createElement('div');
  overlay.id='_sysSyncOverlay';
  overlay.className='_confirm-overlay';
  overlay.innerHTML=html;
  overlay._toAdd=toAdd;
  overlay._toUpdate=toUpdate;
  overlay._toRemove=toRemove;
  overlay._toPurge=toPurge;
  overlay._toOrphan=toOrphan;
  overlay.addEventListener('click',function(e){if(e.target===overlay)overlay.remove();});
  document.body.appendChild(overlay);
}

function sysDoRosterSync(){
  var overlay=document.getElementById('_sysSyncOverlay');
  if(!overlay)return;
  var toAdd=overlay._toAdd||[];
  var toUpdate=overlay._toUpdate||[];
  var toRemove=overlay._toRemove||[];
  var toPurge=overlay._toPurge||[];
  var toOrphan=overlay._toOrphan||[];
  var added=0;
  for(var i=0;i<toAdd.length;i++){
    var ae=toAdd[i];
    if(USERS[ae.name])continue;
    USERS[ae.name]={pwd:'1234',name:ae.name,role:'staff',org_role:getRosterOrgRole(ae,null),center:ae.center||'',dept:ae.dept||'',position:ae.position||'',centerKeyword:'',permissions:{hr:false,editHr:false,mbo:true,kpi:true,monthly:true,quarterly:true,talent:false,learning:false,payroll:false,ideas:false,policies:false,maintenance:false,decision:false,dashboard:false,rd:false},subordinates:{},reports:{boss:'',supervisor:'',subordinates:[]}};
    added++;
  }
  var updated=0;
  for(var u=0;u<toUpdate.length;u++){
    var update=toUpdate[u],emp=update.employee,existing=USERS[emp.name];
    if(!existing)continue;
    var nextUser=Object.assign({},existing);
    nextUser.center=emp.center||'';
    nextUser.dept=emp.dept||'';
    nextUser.position=emp.position||'';
    nextUser.org_role=update.orgRole;
    USERS[emp.name]=nextUser;
    updated++;
  }
  var removed=0;
  for(var j=0;j<toRemove.length;j++){
    if(USERS[toRemove[j]]){delete USERS[toRemove[j]];removed++;}
    // ★ V0.7.1en: 级联清除所有上级下属列表中对该离职用户的引用（通用机制）
    if(typeof removeSubordinateRefs==='function')removeSubordinateRefs(toRemove[j]);
  }
  // ★ V0.7.1in: 排除岗位清理（同离职清理的级联引用清除）
  var purged=0;
  var _cloudPurgeIds=[]; // ★ V0.7.3h：收集被清理 uid，级联删云端行（否则启动时云端合并无条件复活）
  for(var pj=0;pj<toPurge.length;pj++){
    if(USERS[toPurge[pj]]){delete USERS[toPurge[pj]];purged++;_cloudPurgeIds.push(toPurge[pj]);}
    if(typeof removeSubordinateRefs==='function')removeSubordinateRefs(toPurge[pj]);
  }
  // ★ V0.7.1io: 花名册外用户清理（USERS 中有、花名册已无此人）
  // ★ V0.7.1is 修复：按 uid 删除 USERS，按 name 级联清下属引用（removeSubordinateRefs 以姓名为键）
  var orphanned=0;
  for(var oj=0;oj<toOrphan.length;oj++){
    var ouid=toOrphan[oj];
    var oname=(USERS[ouid]&&USERS[ouid].name)||ouid;
    if(USERS[ouid]){delete USERS[ouid];orphanned++;_cloudPurgeIds.push(ouid);}
    if(typeof removeSubordinateRefs==='function')removeSubordinateRefs(oname);
  }
  // ★ Tiger 2026-12-30 V0.7.3h：排除/花名册外清理级联删云端行——根因修复「升级后排除用户复活」
  if(_cloudPurgeIds.length>0&&typeof supabase!=='undefined'&&supabase&&supabase.from){
    _cloudPurgeIds.forEach(function(puid){
      (async function(){
        try{
          var resp=await supabase.from(SUPABASE_USERS_TABLE).delete().eq('uid',puid);
          if(resp.error)console.warn('HWM: Cloud purge delete failed',puid,resp.error.message);
        }catch(e){console.warn('HWM: Cloud purge delete error',e.message);}
      })();
    });
  }
  if(added>0||updated>0||removed>0||purged>0||orphanned>0){
    saveUserSettings();if(typeof syncAllToCloud==='function')syncAllToCloud();sysRenderUserTable();
    var msg='';
    if(added>0)msg+='✅ 新增 '+added+' 个用户';
    if(updated>0)msg+=(msg?'，':'')+'更新 '+updated+' 个用户组织信息';
    if(removed>0)msg+=(msg?'，':'')+'🗑 清理 '+removed+' 个离职用户';
    if(purged>0)msg+=(msg?'，':'')+'🗑 清理 '+purged+' 个排除岗位用户';
    if(orphanned>0)msg+=(msg?'，':'')+'🗑 清理 '+orphanned+' 个花名册外用户';
    _showAlert(msg,'从员工信息导入完成');
  }
  overlay.remove();
}

// ★ V0.6.1ey: 清理未授权用户 — 删除所有权限全为false且不在默认名单中的用户
function sysCleanUnauthorized(){
  var toClean=[];
  // 建立默认名单姓名集合
  var defaultNames={};
  for(var dk in _DEFAULT_USERS){if(_DEFAULT_USERS.hasOwnProperty(dk)){defaultNames[_DEFAULT_USERS[dk].name]=true;defaultNames[dk]=true;}}
  var _ALL_MODULES=['hr','editHr','mbo','kpi','talent','learning','payroll','ideas','policies','maintenance','decision','dashboard','rd'];
  for(var uid in USERS){
    if(!USERS.hasOwnProperty(uid))continue;
    var u=USERS[uid];
    // 保护默认用户
    if(defaultNames[uid]||defaultNames[u.name])continue;
    // 检查是否有任何权限为 true
    var anyOn=false;
    for(var m=0;m<_ALL_MODULES.length;m++){
      if(u.permissions&&u.permissions[_ALL_MODULES[m]]===true){anyOn=true;break;}
    }
    if(!anyOn)toClean.push(uid);
  }
  if(toClean.length===0){_showAlert('没有可清理的未授权用户','🧹 清理未授权');return;}
  var html='<div class="_confirm-card" style="max-width:560px">';
  html+='<div class="_confirm-title" style="padding:18px 24px 12px">🧹 清理未授权用户</div>';
  html+='<div class="_confirm-body" style="padding:0 24px 12px;line-height:1.6">';
  html+='<div style="font-size:12px;color:#6b7280;margin-bottom:8px">以下 '+toClean.length+' 个用户没有任何模块权限，且不在默认名单中：</div>';
  html+='<div style="background:#fef2f2;border-radius:4px;padding:6px 10px;margin-bottom:6px;max-height:180px;overflow-y:auto;font-size:12px">';
  for(var c=0;c<toClean.length;c++){
    var cu=USERS[toClean[c]];
    html+=esc(toClean[c])+(cu&&cu.dept?' <span style="color:#9ca3af">'+esc(cu.dept)+'</span>':'')+(c<toClean.length-1?'<br>':'');
  }
  html+='</div>';
  html+='<div style="font-size:11px;color:#9ca3af">已保护的默认用户及其他有权限的用户不会被删除</div>';
  html+='</div>';
  html+='<div class="_confirm-actions" style="padding:0 24px 18px">';
  html+='<button class="_confirm-btn-cancel" onclick="document.getElementById(\'_sysCleanOverlay\').remove()">取消</button>';
  html+='<button class="_confirm-btn-ok" onclick="sysDoCleanUnauthorized()">确认清理 ('+toClean.length+')</button>';
  html+='</div></div>';
  var overlay=document.createElement('div');
  overlay.id='_sysCleanOverlay';
  overlay.className='_confirm-overlay';
  overlay.innerHTML=html;
  overlay._toClean=toClean;
  overlay.addEventListener('click',function(e){if(e.target===overlay)overlay.remove();});
  document.body.appendChild(overlay);
}

function sysDoCleanUnauthorized(){
  var overlay=document.getElementById('_sysCleanOverlay');
  if(!overlay)return;
  var toClean=overlay._toClean||[];
  var removed=0;
  for(var i=0;i<toClean.length;i++){if(USERS[toClean[i]]){delete USERS[toClean[i]];removed++;}}
  if(removed>0){
    saveUserSettings();if(typeof syncAllToCloud==='function')syncAllToCloud();sysRenderUserTable();
    _showAlert('✅ 已清理 '+removed+' 个未授权用户（默认用户及有权限的用户已保留）','清理完成');
  }
  overlay.remove();
}


// ★ V0.6.1et: 系统维护筛选 — 表头中心/部门 + 搜索框
var _sysHeaderFilter={center:'',dept:''};
function applySysFilterToUids(uids){
  var searchEl=document.getElementById('sysFilterSearch');
  var search=searchEl?(searchEl.value||'').trim().toLowerCase():'';
  var center=_sysHeaderFilter.center;
  var dept=_sysHeaderFilter.dept;
  return uids.filter(function(uid){
    var u=USERS[uid]||{};
    if(search){
      var name=(u.name||'').toLowerCase();
      if(name.indexOf(search)<0&&uid.toLowerCase().indexOf(search)<0)return false;
    }
    var orgUnits=getUserOrgUnits(u);
    if(center&&orgUnits.center!==center)return false;
    if(dept&&orgUnits.dept!==dept)return false;
    return true;
  });
}

function clearSysFilter(){
  var s=document.getElementById('sysFilterSearch');if(s)s.value='';
  _sysHeaderFilter={center:'',dept:''};
  applySysFilter();
}


function applySysFilter(){
  if(typeof sysRenderUserTable==="function")sysRenderUserTable();
}

// ★ V0.6.1et: 表头点击筛选 — 中心/部门二选一
function toggleSysHeaderFilter(type){
  var existing=document.querySelector(".sys-header-dd");
  if(existing){existing.remove();document.removeEventListener("click",_cshdd);return;}
  var values={};
  var uids=Object.keys(USERS);
  for(var i=0;i<uids.length;i++){
    var u=USERS[uids[i]];
    var orgUnits=getUserOrgUnits(u);
    var val=type==="center"?orgUnits.center:orgUnits.dept;
    if(val)values[val]=true;
  }
  var dd=document.createElement("div");
  dd.className="sys-header-dd";
  dd.style.cssText="position:fixed;z-index:9999;background:rgba(252,252,253,.92);backdrop-filter:blur(20px);border:1px solid rgba(200,205,212,.4);border-radius:4px;box-shadow:0 4px 6px rgba(0,0,0,.04),0 10px 24px rgba(0,0,0,.08);padding:4px;max-height:300px;overflow-y:auto;min-width:160px";
  var allItem=document.createElement("div");
  var allSel=(_sysHeaderFilter[type]==="");
  allItem.style.cssText="padding:8px 10px;cursor:pointer;border-radius:4px;font-size:13px;background:"+(allSel?"#EEF2FF":"");
  allItem.innerHTML=(allSel?"<span style=\"color:#3B7DB4\">✓ </span>":"")+"全部";
  allItem.onclick=function(e){e.stopPropagation();_sysHeaderFilter[type]="";dd.remove();applySysFilter();};
  dd.appendChild(allItem);
  Object.keys(values).sort().forEach(function(v){
    var isSel=(_sysHeaderFilter[type]===v);
    var item=document.createElement("div");
    item.style.cssText="padding:8px 10px;cursor:pointer;border-radius:4px;font-size:13px;background:"+(isSel?"#EEF2FF":"");
    item.onmouseover=function(){this.style.background="#F5F5F5"};
    item.onmouseout=function(){this.style.background='"'+(isSel?"#EEF2FF":"")+'"'};
    item.innerHTML=(isSel?"<span style=\"color:#3B7DB4\">✓</span>":"")+"<span style=\"overflow:hidden;text-overflow:ellipsis;white-space:nowrap\">"+v+"</span>";
    item.onclick=function(e){e.stopPropagation();_sysHeaderFilter[type]=v;dd.remove();applySysFilter();};
    dd.appendChild(item);
  });
  var th=null;
  var allThs=document.querySelectorAll(".sys-user-table th");
  var colIdx=(type==="center")?0:1;
  if(allThs[colIdx])th=allThs[colIdx];
  if(th){
    var rect=th.getBoundingClientRect();
    dd.style.left=rect.left+"px";
    dd.style.top=(rect.bottom+2)+"px";
    dd.style.minWidth=Math.max(rect.width,160)+"px";
  }
  document.body.appendChild(dd);
  _cshdd=function(e){if(!dd.contains(e.target)){dd.remove();document.removeEventListener("click",_cshdd);}};
  setTimeout(function(){document.addEventListener("click",_cshdd);},0);
}
var _cshdd=null;


// ★ V0.6.1eu: 修复缺失的函数（之前文件截断时被删除）
var _rosterCache=null;
function getRosterLookup(){
  if(_rosterCache)return _rosterCache;
  var map={};
  if(typeof allEmployees!=='undefined'&&allEmployees){
    for(var i=0;i<allEmployees.length;i++){
      var e=allEmployees[i];
      if(e&&e.name){
        var c=String(e.center||'').trim(),d=String(e.dept||'').trim();
        if(!c&&d){var m=d.match(/^([^/]+)/);if(m)c=m[1];}
        map[e.name]={center:c,dept:d,email:e.email||''};
      }
    }
  }
  _rosterCache=map;
  return map;
}
function getRosterCenterForName(name){
  var r=getRosterLookup();
  return r[name]?r[name].center:'';
}
function getRosterDeptForName(name){
  var r=getRosterLookup();
  return r[name]?r[name].dept:'';
}

// ★ V0.6.2: 获取员工邮箱
function getRosterEmailForName(name){
  var r=getRosterLookup();
  return r[name]?r[name].email||'':'';
}

// ★ V0.6.2: 读取全局邮件开关（优先 Supabase，回退 localStorage）
function _getEmailGlobalEnabled(){
  var saved=localStorage.getItem('__hwm_email_toggle__');
  return saved!=='false';
}

// ★ V0.6.2: 渲染 Email 列单元格
function _renderEmailCell(uid,u){
  if(!_getEmailGlobalEnabled()){
    return '<span style="font-size:11px;color:var(--text-hint);font-style:italic;opacity:.6">⏸ 全局已关闭</span>';
  }
  var email=getRosterEmailForName(u.name);
  var checked=u.emailEnabled? 'checked':'';
  var hint=email?'<span style="font-size:10px;color:var(--text-success)">'+_h(email)+'</span>':'<span style="font-size:10px;color:var(--text-hint)">无邮箱</span>';
  return '<label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer" onclick="event.stopPropagation()"><input type="checkbox" '+checked+' onchange="sysToggleEmailUser(\''+uid+'\')">'+hint+'</label>';
}

// ★ V0.6.2: Email 操作权限检查（有 maintenance 模块权限即可操作）
function _canManageEmail(){
  if(!currentUser||!currentUser.name)return false;
  var u=USERS[currentUser.name];
  return u&&u.permissions&&u.permissions.maintenance===true;
}

// ★ V0.6.2: 切换单个用户的邮件通知
function sysToggleEmailUser(uid){
  var u=USERS[uid];
  if(!u)return;
  if(!_canManageEmail()){_showAlert('需要系统维护权限才能操作');return;}
  u.emailEnabled=!u.emailEnabled;
  saveUserSettings();
  sysRenderUserTable();
}

// ★ V0.6.2: 批量开启所有用户邮件通知
async function sysBulkEmailEnable(){
  if(!_canManageEmail()){await _showAlert('需要系统维护权限才能操作','',true);return;}
  if(!await _showConfirm('确认要为所有授权用户开启邮件通知吗？','批量开启邮件通知'))return;
  var cnt=0;
  for(var k in USERS){if(USERS.hasOwnProperty(k)){USERS[k].emailEnabled=true;cnt++;}}
  saveUserSettings();
  sysRenderUserTable();
  showToast('已为 '+cnt+' 位用户开启邮件通知');
}

// ★ V0.6.2: 批量关闭所有用户邮件通知
async function sysBulkEmailDisable(){
  if(!_canManageEmail()){await _showAlert('需要系统维护权限才能操作','',true);return;}
  if(!await _showConfirm('确认要关闭所有授权用户的邮件通知吗？','批量关闭邮件通知'))return;
  var cnt=0;
  for(var k in USERS){if(USERS.hasOwnProperty(k)){USERS[k].emailEnabled=false;cnt++;}}
  saveUserSettings();
  sysRenderUserTable();
  showToast('已关闭 '+cnt+' 位用户的邮件通知');
}

// ★ V0.6.2: 控制批量按钮的显示隐藏
function _refreshBulkEmailBtns(enabled){
  var wrap=document.getElementById('sysBulkEmailBtns');
  if(wrap)wrap.style.display=enabled?'inline-flex':'none';
}

// ★ V0.6.1.j49: 邮件通知总开关 — 一键关闭/开启所有定时邮件
var _EMAIL_TOGGLE_LOADING=false;
async function sysToggleEmailNotifications(){
  if(_EMAIL_TOGGLE_LOADING){return;}
  var btn=document.getElementById('sysEmailToggle');
  if(!btn)return;
  
  // 读当前状态
  _EMAIL_TOGGLE_LOADING=true;
  btn.disabled=true;
  btn.textContent='⏳ 切换中…';
  
  try{
    var supabase=window.supabaseClient||(typeof supabase!=='undefined'?supabase:null);
    if(!supabase){
      // fallback: 读 localStorage
      var saved=localStorage.getItem('__hwm_email_toggle__');
      var cur=saved==='false'?false:true;
      var nw=!cur;
      localStorage.setItem('__hwm_email_toggle__',String(nw));
      _updateEmailToggleBtn(nw);
      showToast(nw?'🔔 邮件通知已开启':'🔕 邮件通知已关闭');
      return;
    }
    
    // 读 Supabase 当前值
    var {data:row}=await supabase.from('hwm_settings').select('value').eq('key','email_notifications').single();
    var cur=(row&&row.value&&row.value.enabled!==false)?true:false;
    var nw=!cur;
    var reason='';

    // 二次确认
    var confirmMsg=nw?
      '确认要开启邮件自动预警通知功能吗？':
      '确认要关闭邮件自动预警通知功能吗？';
    if(!await _showConfirm(confirmMsg,nw?'开启邮件通知':'关闭邮件通知')){
      _updateEmailToggleBtn(cur);
      showToast('已取消');
      _EMAIL_TOGGLE_LOADING=false;
      btn.disabled=false;
      return;
    }
    reason=cur?'临时关闭':'开启通知';
    
    // 写 Supabase
    var adminName=(currentUser&&currentUser.name)||'系统管理员';
    await supabase.from('hwm_settings').upsert({
      key:'email_notifications',
      value:{enabled:nw,reason:reason,by:adminName,at:new Date().toISOString()},
      updated_at:new Date().toISOString()
    });
    
    _updateEmailToggleBtn(nw);
    showToast(nw?'🔔 邮件通知已开启':'🔕 邮件通知已关闭');
  }catch(e){
    console.error('[EmailToggle] 切换失败',e);
    showToast('⚠️ 切换失败: '+e.message);
  }
  _EMAIL_TOGGLE_LOADING=false;
  btn.disabled=false;
}

function _updateEmailToggleBtn(enabled){
  var btn=document.getElementById('sysEmailToggle');
  if(!btn)return;
  var dot=document.getElementById('sysEmailStatusDot');
  if(dot){
    dot.className=enabled?'sys-status-dot sys-status-dot--on':'sys-status-dot sys-status-dot--off';
  }
  btn.title=enabled?'邮件通知已开启，点击关闭':'邮件通知已关闭，点击开启';
  _refreshBulkEmailBtns(enabled);
}

// ★ V0.6.1.j49: 页面加载时同步按钮状态
async function _initEmailToggleStatus(){
  var btn=document.getElementById('sysEmailToggle');
  if(!btn)return;
  try{
    var supabase=window.supabaseClient||(typeof supabase!=='undefined'?supabase:null);
    if(supabase){
      var {data:row}=await supabase.from('hwm_settings').select('value').eq('key','email_notifications').single();
      if(row&&row.value&&row.value.enabled===false){
        _updateEmailToggleBtn(false);
      }else{
        _updateEmailToggleBtn(true);
      }
    }else{
      // fallback localStorage
      var saved=localStorage.getItem('__hwm_email_toggle__');
      _updateEmailToggleBtn(saved!=='false');
    }
  }catch(e){
    _updateEmailToggleBtn(true); // 默认开启
  }
}

// ★ V0.6.1.kd: AI 邮箱配置 (SMTP) — 存储 SMTP 配置供 Edge Functions 发送邮件
var _EMAIL_CONFIG_KEY='__hwm_email_config__';

function sysGetEmailConfig(){
  try{return JSON.parse(localStorage.getItem(_EMAIL_CONFIG_KEY)||'{}');}catch(e){return{};}
}
function sysSaveEmailConfig(){
  var cfg={
    smtpHost:(document.getElementById('ecSmtpHost').value||'').trim(),
    smtpPort:parseInt(document.getElementById('ecSmtpPort').value)||465,
    smtpSsl:document.getElementById('ecSmtpSsl').value==='true',
    smtpUser:(document.getElementById('ecSmtpUser').value||'').trim(),
    smtpPass:document.getElementById('ecSmtpPass').value||'',
    senderName:(document.getElementById('ecSenderName').value||'').trim()||'MBO+AI 目标计划管理系统',
    updatedAt:new Date().toISOString()
  };
  // 基础校验
  if(!cfg.smtpHost){_showAlert('请填写 SMTP 服务器地址','配置不完整');return;}
  if(!cfg.smtpPort||cfg.smtpPort<1||cfg.smtpPort>65535){_showAlert('SMTP 端口必须在 1-65535 之间','配置不合法');return;}
  if(!cfg.smtpUser){_showAlert('请填写邮箱账号','配置不完整');return;}
  if(!cfg.smtpPass){_showAlert('请填写 SMTP 授权码','配置不完整');return;}
  try{localStorage.setItem(_EMAIL_CONFIG_KEY,JSON.stringify(cfg));}catch(e){_showAlert('保存失败:'+e.message,'错误');return;}
  console.log('[EmailConfig] ✅ 已保存 SMTP 配置 →',cfg.smtpHost+':'+cfg.smtpPort+' user='+cfg.smtpUser);
  _showAlert('AI 邮箱配置已保存!\\n\\n下次周一 8:30 周报推送和每日 8:00 到期预警将自动启用。','保存成功');
  sysCloseEmailConfigModal();
}
function sysOpenEmailConfig(){
  var cfg=sysGetEmailConfig();
  document.getElementById('ecSmtpHost').value=cfg.smtpHost||'smtp.mxhichina.com';
  document.getElementById('ecSmtpPort').value=cfg.smtpPort||465;
  document.getElementById('ecSmtpSsl').value=(cfg.smtpSsl===false)?'false':'true';
  document.getElementById('ecSmtpUser').value=cfg.smtpUser||'';
  document.getElementById('ecSmtpPass').value=cfg.smtpPass||'';
  document.getElementById('ecSenderName').value=cfg.senderName||'MBO+AI 目标计划管理系统';
  document.getElementById('sysEmailConfigModal').style.display='flex';
}
function sysCloseEmailConfigModal(){
  document.getElementById('sysEmailConfigModal').style.display='none';
}
