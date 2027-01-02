// ===== HWM HR - 协同中心 =====
// V0.7.2h：协同任务聚合视图。左侧年/季/月/周切换（复用月度协同左侧导航结构），右侧「我发起的协同/我收到的协同」两按钮 + 协同任务工作表。
// 协同任务自动从该员工年/季/月/周计划中抓取（supporters 非空的任务）：
//   我发出的协同 = 任务负责人是我、协同人含他人（我发起、请他人协同），发起人=我；
//   我收到的协同 = 任务负责人是他人、协同人含我（他人发起、请我协同），发起人=任务负责人。
// 「阶段性进展」支持在协同中心补充填写（按登录账号保存，不回写、不影响年/季/月/周任务内容）。
// 入口：loadKPIModule()（enterModule('kpi') 调用，保留签名）。原合理化建议实现见 git 历史。
// ============================================================

// ★ Tiger 2026-12-30 V0.7.2k：新增 statusFilter/priorityFilter（按钮右侧筛选下拉）；年份不跨年（自然年度分割）
var _collabState = { period: 'month', direction: 'sent', year: new Date().getFullYear(), statusFilter: '', priorityFilter: '' };
var _collabTaskMap = {}; // 当前渲染任务注册表（key→task），供协同事项点击跳转定位
var _COLLAB_EXTRA_KEY = 'hwm_collab_extra_v1'; // 协同中心补充字段专属存储，不影响原任务

function _collabIcon(name, size) {
  var s = size || 16;
  var p = {
    bulb: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z"/>',
    back: '<path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/>'
  }[name] || '';
  return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px">' + p + '</svg>';
}
function _collabEsc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function _collabPeriodLabel(mode) { return mode === 'year' ? '年度' : mode === 'quarter' ? '季度' : mode === 'month' ? '月度' : '每周'; }
var _collabCloudNotes={},_collabInbox=[],_collabLoad=0;
function _collabExtra() {
  if(window.hwmPlans)return Object.fromEntries(Object.entries(_collabCloudNotes).map(([k,v])=>[k,v[0]]));
  try { return JSON.parse(localStorage.getItem(_COLLAB_EXTRA_KEY) || '{}'); } catch (e) { return {}; } }
function _collabExtraSave(map) { try { localStorage.setItem(_COLLAB_EXTRA_KEY, JSON.stringify(map)); } catch (e) { } }

// ---- 入口 ----
function loadKPIModule() {
  var view = document.getElementById('kpiView');
  if (!view) return;
  _collabRenderShell(view);
  _collabRefresh();
  if(window.hwmPlans)refreshCloudCollaboration();

}

// ---- 骨架：页眉 + 左侧导航 + 右侧（按钮+表格）----
function _collabRenderShell(view) {
  _collabEnsureCss();
  _collabBindDoc();
  // ★ Tiger 2026-12-30 V0.7.2k：协同任务不跨年、以自然年度为分割——年份范围=当前年～当前年+1
  // （如进入 2027 年后仅可选 2027/2028，2026 年的协同任务不再显示）
  var curY = new Date().getFullYear();
  if (_collabState.year < curY || _collabState.year > curY + 1) _collabState.year = curY;

  var html = '<div style="display:flex;flex-direction:column;height:100%;background:var(--bg)">';
  // ★ Tiger 2026-12-30 V0.7.2l：补日期行——与目标管理一致（V0.7.1gx renderModuleDateBars 注入的 bar 会被本函数 innerHTML 重写清掉，
  //   故由本骨架自渲染；复用同 id/module-datebar class，外部注入器见到已存在只更新文本、不会重复插入）
  var _dbUser = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : null;
  var _dbLabel = (typeof formatDateBarLabel === 'function') ? formatDateBarLabel(new Date(), _dbUser) : '';
  if (_dbLabel) html += '<div id="moduleDatebar_kpiView" class="module-datebar">' + _collabEsc(_dbLabel) + '</div>';
  // 页眉
  // ★ Tiger 2026-12-30 V0.7.2q：页头与月度工作协同完全同款（header/pm-header/wp-header + header-inner +
  //   wp-header-title 线性图标结构），删除英文副标题 Collaboration Center；返回按钮统一 pm-btn-ghost 风格。
  html += '<div class="header pm-header wp-header" id="collabHeader" style="flex-shrink:0;position:relative;z-index:2">';
  html += '<div class="header-inner">';
  html += '<h1 class="wp-header-title"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>协同中心</h1>';
  html += '<button onclick="goHome()" class="pm-btn-ghost wp-header-save"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:2px"><path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/></svg>返回首页</button>';
  html += '</div></div>';
  // 主体
  html += '<div style="display:flex;flex:1;overflow:hidden">';
  // 左侧功能区（引用月度协同左侧导航结构）
  html += '<div class="wp-sidebar" style="width:220px;flex-shrink:0;background:var(--card);border-right:1px solid var(--border);padding:14px 12px;overflow-y:auto;display:flex;flex-direction:column">';
  html += '<div class="wp-sidebar-label" style="font-size:14px;color:#526B82;font-weight:600;letter-spacing:.5px">导航</div>';
  html += '<div style="font-size:12px;color:#8AA0B4;margin:6px 0 8px">选择协同周期：</div>';
  html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">';
  ['year', 'quarter', 'month', 'week'].forEach(function (m) {
    var on = _collabState.period === m;
    html += '<div onclick="_collabSelectPeriod(\'' + m + '\')" style="padding:8px 6px;text-align:center;border:1px solid ' + (on ? '#3B7DB4' : '#E2E8F0') + ';border-radius:4px;background:' + (on ? '#EAF3FB' : '#fff') + ';color:' + (on ? '#1D4E79' : '#40566B') + ';font-size:13px;cursor:pointer;font-weight:' + (on ? '600' : '400') + '">' + _collabPeriodLabel(m) + '</div>';
  });
  html += '</div>';
  // 年度选择器（★ V0.7.2q：改自定义毛玻璃下拉——面板与触发器左右对齐、底色统一半透明毛玻璃）
  html += '<div style="margin-top:16px;font-size:12px;color:#526B82;font-weight:600">年度</div>';
  html += '<div style="margin-top:6px">' + _collabCustomSelect('year', _collabYearOpts(curY), _collabState.year, _collabState.year + '年', true) + '</div>';
  // ★ Tiger 2026-12-30 V0.7.2z：按钮改「进入目标管理」并下移到侧边栏底部；配色与周协同「进入协同中心」统一为轻盈青绿 tint 族（.wp-btn-collab）
  html += '<button onclick="enterModule(\'workplan\')" title="进入目标计划管理页面" class="wp-btn-collab" style="margin-top:auto;flex-shrink:0">进入目标管理</button>';
  html += '</div>';
  // 右侧
  html += '<div style="flex:1;overflow-y:auto;padding:18px 20px">';
  // 上面两个按钮：我发起的协同、我收到的协同
  // ★ Tiger 2026-12-30 V0.7.2k：按钮右侧增加筛选区——年份/状态/优先级三个下拉（▼字符小三角统一规范）+ 重置按钮
  html += '<div style="display:flex;gap:10px;margin-bottom:14px;align-items:center;flex-wrap:wrap">';
  html += '<button onclick="_collabSelectDir(\'sent\')" style="' + _collabDirBtnStyle('sent') + '">我发起的协同</button>';
  html += '<button onclick="_collabSelectDir(\'received\')" style="' + _collabDirBtnStyle('received') + '">我收到的协同</button>';
  html += '<span style="width:1px;height:20px;background:#DDE5EC;margin:0 4px;flex-shrink:0"></span>';
  // ★ Tiger 2026-12-30 V0.7.2r：删筛选栏年份下拉——与左侧导航年度选择器重复，保留侧栏单一人机入口
  // ★ Tiger 2026-12-30 V0.7.2s：筛选栏三按钮统一宽度——以最宽的「全部优先级」自然宽度为基准（110px）
  var stArr = [{ v: '', label: '全部状态' }];
  ['进行中', '已完成', '延期交付', '暂缓 / 搁置', '未完成'].forEach(function (s) { stArr.push({ v: s, label: s }); });
  html += _collabCustomSelect('status', stArr, _collabState.statusFilter, _collabState.statusFilter || '全部状态', false, 110);
  var prArr = [{ v: '', label: '全部优先级' }];
  ['重要紧急', '重要不急', '日常紧急', '日常事项'].forEach(function (s) { prArr.push({ v: s, label: s }); });
  html += _collabCustomSelect('priority', prArr, _collabState.priorityFilter, _collabState.priorityFilter || '全部优先级', false, 110);
  html += '<button onclick="_collabResetFilters()" title="清除状态与优先级筛选" style="width:110px;padding:7px 0;border:1px solid #D1D5DB;border-radius:4px;background:#fff;color:#6B7A8D;font-size:12px;cursor:pointer;transition:all .15s;text-align:center">重置</button>';
  html += '</div>';
  // 协同任务工作表容器
  html += '<div id="collabTableWrap"><div style="padding:30px;text-align:center;color:#9ca3af;font-size:12px">加载中…</div></div>';
  html += '</div></div></div>';
  view.innerHTML = html;
}

function _collabDirBtnStyle(dir) {
  var on = _collabState.direction === dir;
  return 'padding:8px 18px;border-radius:4px;font-size:12px;cursor:pointer;font-weight:500;border:1px solid ' + (on ? '#3B7DB4' : '#D1D5DB') + ';background:' + (on ? '#3B7DB4' : '#fff') + ';color:' + (on ? '#fff' : '#40566B') + ';transition:all .15s';
}

// ---- 自定义下拉（★ Tiger 2026-12-30 V0.7.2q：原生 select 的 macOS 系统弹层位置不可控、底色不可改，
//   导致「对齐方式不对、左右不对齐」；改为按钮触发+自定义面板——面板与触发器左右对齐（top:100% left:0 width:100%），
//   底色统一为带透明度的毛玻璃（backdrop-filter blur + rgba 白））----
var _collabCssDone = false;
function _collabEnsureCss() {
  if (_collabCssDone) return;
  _collabCssDone = true;
  var st = document.createElement('style');
  st.textContent =
    '.collab-panel{position:absolute;top:calc(100% + 5px);left:0;width:100%;z-index:1000;padding:4px 0;' +
    'background:rgba(255,255,255,.66);backdrop-filter:blur(14px) saturate(1.2);-webkit-backdrop-filter:blur(14px) saturate(1.2);' +
    'border:1px solid rgba(255,255,255,.55);border-radius:6px;box-shadow:0 8px 24px rgba(10,30,60,.16);overflow-x:hidden}' +
    '.collab-opt{display:flex;align-items:center;gap:4px;padding:8px 10px;font-size:13px;color:#40566B;cursor:pointer;white-space:nowrap;line-height:1.4;transition:background .12s}' +
    '.collab-opt:hover{background:rgba(59,125,180,.14)}' +
    '.collab-opt.sel{color:#1D4E79;font-weight:600;background:rgba(59,125,180,.10)}' +
    '.collab-opt .tick{width:12px;flex-shrink:0;color:#3B7DB4;font-weight:600}';
  document.head.appendChild(st);
}
var _collabDocBound = false;
function _collabBindDoc() {
  if (_collabDocBound) return;
  _collabDocBound = true;
  document.addEventListener('click', _collabClosePanels);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') _collabClosePanels(); });
}
function _collabYearOpts(curY) {
  return [{ v: curY, label: curY + '年' }, { v: curY + 1, label: (curY + 1) + '年' }];
}
function _collabCustomSelect(kind, opts, curVal, label, fullWidth, fixedW) {
  // 触发器沿用「▼字符小三角」统一规范视觉；面板 = 下拉内容，与触发器左右对齐
  // ★ V0.7.2s：fixedW 固定触发器宽度——筛选栏按钮统一宽度（以「全部优先级」为基准）
  var panel = '<div class="collab-panel" id="collabPanel_' + kind + '" style="display:none">';
  opts.forEach(function (it) {
    var sel = String(it.v) === String(curVal);
    panel += '<div class="collab-opt' + (sel ? ' sel' : '') + '" onclick="_collabPick(event,\'' + kind + '\',\'' + String(it.v).replace(/'/g, "\\'") + '\')"><span class="tick">' + (sel ? '✓' : '') + '</span>' + _collabEsc(it.label) + '</div>';
  });
  panel += '</div>';
  return '<span class="collab-select" style="position:relative;flex-shrink:0' + (fullWidth ? ';display:block' : ';display:inline-block') + '">'
    + '<button type="button" onclick="_collabToggle(event,\'' + kind + '\')" style="position:relative;appearance:none;-webkit-appearance:none;padding:7px 32px 7px 10px;border:1px solid #D1D5DB;border-radius:4px;font-size:12px;background:#fff;color:#40566B;cursor:pointer;outline:none;line-height:1.4;white-space:nowrap;text-align:left' + (fullWidth ? ';width:100%' : '') + (fixedW ? ';width:' + fixedW + 'px' : '') + '">' + _collabEsc(label) + '<span class="sys-select-arrow" aria-hidden="true">▼</span></button>'
    + panel
    + '</span>';
}
function _collabToggle(e, kind) {
  e.stopPropagation();
  var p = document.getElementById('collabPanel_' + kind);
  var willOpen = p && p.style.display !== 'block';
  _collabClosePanels();
  if (willOpen) p.style.display = 'block';
}
function _collabClosePanels() {
  var ps = document.querySelectorAll('.collab-panel');
  for (var i = 0; i < ps.length; i++) ps[i].style.display = 'none';
}
function _collabPick(e, kind, v) {
  e.stopPropagation();
  _collabClosePanels();
  if (kind === 'year') { _collabYearChange(v); } else { _collabFilterChange(kind, v); }
}
function _collabFilterChange(kind, v) {
  if (kind === 'year') { _collabState.year = parseInt(v, 10) || new Date().getFullYear(); _collabRenderShell(document.getElementById('kpiView')); _collabRefresh(); return; }
  if (kind === 'status') _collabState.statusFilter = v || '';
  if (kind === 'priority') _collabState.priorityFilter = v || '';
  _collabRefresh();
}
function _collabResetFilters() {
  _collabState.statusFilter = '';
  _collabState.priorityFilter = '';
  _collabRenderShell(document.getElementById('kpiView'));
  _collabRefresh();
}

function _collabSelectPeriod(mode) { _collabState.period = mode; _collabRenderShell(document.getElementById('kpiView')); _collabRefresh(); }
function _collabSelectDir(dir) { _collabState.direction = dir; _collabRenderShell(document.getElementById('kpiView')); _collabRefresh(); }
// ★ V0.7.2k：左侧年份与筛选区年份下拉同源同步（任一变更新都重渲染骨架）
function _collabYearChange(y) { _collabState.year = parseInt(y, 10); _collabRenderShell(document.getElementById('kpiView')); _collabRefresh(); }

// ---- 抓取协同任务 ----
function _collabRefresh() { _collabRenderTable(_collabCollectTasks()); }

async function refreshCloudCollaboration(){
  const order=++_collabLoad,user=hwmPlans.viewer;
  const [notes,rows]=await Promise.all([HwmSession.notes(),supabase.from(_collabTable()).select('*').eq('receiver_uid',user).is('revoked_at',null)]);
  if(!window.hwmPlans||hwmPlans.viewer!==user||order!==_collabLoad)return;
  if(notes.error||rows.error){showToast('协同进展加载失败，请重试');return;}
  _collabCloudNotes=notes.data||{};_collabInbox=rows.data||[];
  if(!document.querySelector('#collabTableWrap input:focus'))_collabRefresh();
}
function _collabIncoming(){
  return _collabInbox.flatMap(row=>{
    const k=row.week_id||'',m=/^Y(\d{4})(?:([QM])(\d+))?$/.exec(k),w=/^(\d{4})-(\d{2})-W(\d+)$/.exec(k);
    if((!m&&!w)||row.status==='revoked')return [];
    const year=Number((m||w)[1]),quarter=m&&m[2]==='Q'?Number(m[3]):0;
    const month=w?Number(w[2]):m&&m[2]==='M'?Number(m[3]):0,week=w?Number(w[3]):0;
    const period=week?'week':quarter?'quarter':month?'month':'year';
    if(year!==_collabState.year||period!==_collabState.period)return [];
    const t=row.task_snapshot||{},label=week?month+'月W'+week:quarter?'Q'+quarter:month?month+'月':year+'年度';
    return [{key:encodeURIComponent('in|'+row.request_id).replace(/'/g,'%27'),period,year,quarter,month,week,periodLabel:label,
      status:row.status==='accepted'?'已接受':row.status==='rejected'?'已拒绝':'待确认',work:t.work||'',owner:row.owner_name,initiator:row.owner_name,
      goal:t.goal||'',startDate:t.startDate||'',plannedDate:t.plannedDate||'',actualDate:'',progress:'',remarks:'',inbound:true}];
  });
}

function _collabAllOwnerNames() {
  var names = {};
  var emps = (typeof allEmployees !== 'undefined' && allEmployees) ? allEmployees : [];
  emps.forEach(function (e) { if (e && e.name && (typeof isActive !== 'function' || isActive(e))) names[e.name] = true; });
  names[cmCurrentName()] = true; // 确保自己在列
  return Object.keys(names);
}

function _collabCollectTasks() {
  var myName = cmCurrentName();
  var received=window.hwmPlans&&_collabState.direction!=='sent';
  var owners=received?[]:window.hwmPlans?[myName]:_collabAllOwnerNames();
  var out=received?_collabIncoming():[];
  owners.forEach(function (owner) {
    var plans = _collabOwnerPlans(owner);
    plans.forEach(function (p) {
      var plan = p.plan;
      (plan.tasks || []).forEach(function (t, ti) {
        var sup = (t.supporters || '').trim();
        if (!sup) return; // 无协同人跳过
        var supList = sup.split(/[,，、;；\s]+/).filter(function (s) { return s; });
        var ownerIsMe = (owner === myName);
        var hasMe = supList.indexOf(myName) >= 0;
        var hasOther = false;
        for (var i = 0; i < supList.length; i++) { if (supList[i] !== myName) { hasOther = true; break; } }
        var include = false, initiator = '';
        if (_collabState.direction === 'sent') {
          if (ownerIsMe && hasOther) { include = true; initiator = myName; } // 我发出：我发起，他人协同，发起人=我
        } else {
          if (!ownerIsMe && hasMe) { include = true; initiator = owner; }      // 我收到：他人发起，我协同，发起人=负责人
        }
        if (!include) return;
        out.push({
          key: window.hwmPlans?encodeURIComponent(['out',p.period,p.year,p.label,t.task_id||ti].join('|')).replace(/'/g,'%27'):_collabState.direction + '|' + owner + '|' + p.label + '|' + (t.work || ''),
          owner: owner,                  // ★ V0.7.2k：任务归属人（跳转定位用）
          period: p.period,              // ★ V0.7.2k：来源周期（year/quarter/month/week）
          year: p.year, quarter: p.quarter || 0, month: p.month || 0, week: p.week || 0, // ★ 跳转定位参数
          periodLabel: p.label,
          // ★ V0.7.3g：状态术语归一——他人/云端计划里可能仍是旧值，采集时统一映射为新术语
          status: (typeof _normWPStatus === 'function' ? _normWPStatus(t.status || '') : (t.status || '')),
          work: t.work || '',
          initiator: initiator,
          goal: t.goal || '',
          startDate: t.startDate || '',
          plannedDate: t.plannedDate || '',
          actualDate: t.actualDate || '',
          progress: t.score || '',
          remarks: t.remarks || '',
          // ★ V0.7.3b：「我发起的协同」表换协同人列+加协同状态列——带原始协同人串、他人名单、计划引用与任务序号
          supportersRaw: sup,
          supportersOthers: supList.filter(function (s) { return s !== myName; }),
          planRef: plan,
          taskIndex: ti
        });
      });
    });
  });
  // ★ Tiger 2026-12-30 V0.7.2k：状态/优先级筛选（按钮右侧下拉）
  var sf = _collabState.statusFilter, pf = _collabState.priorityFilter;
  if (sf) out = out.filter(function (t) { return t.status === sf; });
  if (pf) out = out.filter(function (t) { return t.goal === pf; });
  return out;
}

function _collabOwnerPlans(owner) {
  var period = _collabState.period, year = _collabState.year;
  var plans = [];
  // ★ V0.7.2k：包装对象携带周期定位参数（period/year/quarter/month/week），供协同事项点击跳转到来源计划页
  if (period === 'year') {
    var p = getPPPlan('year', year, 0, 0, owner);
    if (p) plans.push({ plan: p, label: year + '年度', period: 'year', year: year });
  } else if (period === 'quarter') {
    for (var q = 1; q <= 4; q++) { var p = getPPPlan('quarter', year, q, 0, owner); if (p) plans.push({ plan: p, label: 'Q' + q, period: 'quarter', year: year, quarter: q }); }
  } else if (period === 'month') {
    for (var m = 1; m <= 12; m++) { var p = getPPPlan('month', year, 0, m, owner); if (p) plans.push({ plan: p, label: m + '月', period: 'month', year: year, month: m }); }
  } else if (period === 'week') {
    // 周计划：直接读 localStorage (window.hwmPlans?hwmPlans.weekPrefix:'hwm_workplans_')+owner，避免 loadWPData 覆盖当前用户 _wpData
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem((window.hwmPlans?hwmPlans.weekPrefix:'hwm_workplans_') + owner) || '{}'); } catch (e) { raw = {}; }
    for (var id in raw) {
      var wp = raw[id];
      if (wp && wp.year === year && wp.tasks && wp.tasks.length) plans.push({ plan: wp, label: (wp.month || '') + '月W' + (wp.week || ''), period: 'week', year: year, month: wp.month || 0, week: wp.week || 0 });
    }
  }
  return plans;
}

// ---- 渲染协同任务工作表（标题严格按 Tiger 配置）----
function _collabRenderTable(tasks) {
  var wrap = document.getElementById('collabTableWrap');
  if (!wrap) return;
  var dirLabel = _collabState.direction === 'sent' ? '我发起的协同' : '我收到的协同';
  var periodLabel = _collabPeriodLabel(_collabState.period);
  // ★ V0.7.2k：注册任务表供协同事项点击跳转
  _collabTaskMap = {};
  for (var ri = 0; ri < tasks.length; ri++) _collabTaskMap[tasks[ri].key] = tasks[ri];
  // ★ V0.7.2k：当前生效筛选条件提示
  var chips = [];
  if (_collabState.statusFilter) chips.push('状态：' + _collabState.statusFilter);
  if (_collabState.priorityFilter) chips.push('优先级：' + _collabState.priorityFilter);
  var chipHtml = chips.length ? ' <span style="color:#8AA0B4;font-weight:400">（筛选：' + chips.join(' · ') + '）</span>' : '';
  if (!tasks.length) {
    var emptyTip = chips.length
      ? periodLabel + '「' + dirLabel + '」在当前筛选条件下暂无协同任务'
      : periodLabel + '「' + dirLabel + '」暂无协同任务';
    wrap.innerHTML = '<div style="padding:48px 20px;text-align:center;color:#9ca3af"><div style="opacity:.4;margin-bottom:8px">' + _collabIcon('bulb', 36) + '</div><div style="font-size:12px">' + emptyTip + '</div></div>';
    return;
  }
  var extra = _collabExtra();
  var html = '<div style="background:var(--card);border:1px solid var(--border);border-radius:6px;overflow:hidden">';
  html += '<div style="padding:10px 14px;border-bottom:1px solid var(--border);font-size:12px;color:#40566B"><strong>' + dirLabel + '</strong> · ' + periodLabel + '（' + _collabState.year + '年）· 共 ' + tasks.length + ' 项' + chipHtml + '</div>';
  // ★ Tiger 2026-12-30 V0.7.3b：「我发起的协同」表——不要发起人列，改为协同人列，右侧加协同状态列（同步计划页徽章）；
  //   「我收到的协同」表保持原样（发起人列不变）。
  var isSent = (_collabState.direction === 'sent');
  // ★ Tiger 2026-12-30 V0.7.3f：正文统一 12px（与周工作协同 .wp-table 一致，原 13px 大一号）
  html += '<div style="overflow-x:auto"><table style="width:100%;table-layout:fixed;border-collapse:collapse;font-size:12px">';
  var colsDef = isSent
    ? '<col style="width:44px"><col style="width:92px"><col style="width:90px"><col><col style="width:110px"><col style="width:110px"><col style="width:92px"><col style="width:92px"><col style="width:92px"><col style="width:160px"><col style="width:120px">'
    : '<col style="width:44px"><col style="width:92px"><col style="width:90px"><col><col style="width:82px"><col style="width:98px"><col style="width:98px"><col style="width:98px"><col style="width:200px"><col style="width:150px">';
  html += '<colgroup>' + colsDef + '</colgroup>';
  html += '<thead style="position:sticky;top:0;z-index:2;box-shadow:0 1px 0 var(--border)"><tr style="background:#F5F8FA">'
    + '<th style="padding:9px 8px;text-align:center">序号</th>'
    + '<th style="padding:9px 8px;text-align:left">优先级</th>'
    + '<th style="padding:9px 8px;text-align:left">状态</th>'
    + '<th style="padding:9px 8px;text-align:left">协同事项</th>'
    + (isSent
      ? '<th style="padding:9px 8px;text-align:left">协同人</th><th style="padding:9px 8px;text-align:left">协同状态</th>'
      : '<th style="padding:9px 8px;text-align:left">发起人</th>')
    + '<th style="padding:9px 8px;text-align:left">启动日期</th>'
    + '<th style="padding:9px 8px;text-align:left">交付日期</th>'
    + '<th style="padding:9px 8px;text-align:left">实际完成日</th>'
    + '<th style="padding:9px 8px;text-align:left">阶段性进展</th>'
    + '<th style="padding:9px 8px;text-align:left">所需支持</th>'
    + '</tr></thead><tbody>';
  for (var i = 0; i < tasks.length; i++) {
    var t = tasks[i];
    var bg = i % 2 ? '#FAFBFC' : '#fff';
    var prog = (extra[t.key] !== undefined && extra[t.key] !== '') ? extra[t.key] : (t.progress || '');
    html += '<tr style="background:' + bg + ';border-bottom:1px solid #F0F2F5">';
    html += '<td style="padding:8px;text-align:center;color:#6B7280">' + (i + 1) + '</td>';
    // ★ Tiger 2026-12-30 V0.7.2j：优先级移到「序号」与「状态」之间（徽章风格）
    html += '<td style="padding:8px">' + (t.goal ? _renderWPPriorityValue(t.goal, t.goal) : '<span style="color:var(--text-hint)">—</span>') + '</td>';
    // 状态（圆点风格，列已加宽防折行）
    html += '<td style="padding:8px">' + (t.status ? _renderStatusDot(t.status) : '<span style="color:var(--text-hint)">—</span>') + '</td>';
    // ★ Tiger 2026-12-30 V0.7.2k：协同事项可点击——直接跳转到该任务所在的具体目标计划页面（链接式呈现）
    html += '<td style="padding:8px;cursor:pointer" title="点击跳转到该任务所在的目标计划页面" onclick="_collabJumpTask(\'' + t.key.replace(/'/g, "\\'") + '\')">'
      + '<div style="font-size:12px;color:#2F6FA8;font-weight:500;text-decoration:underline;text-decoration-color:rgba(47,111,168,.3);text-underline-offset:2px">' + _collabEsc(t.work || '—') + '</div>'
      + '<div style="font-size:10px;color:#9ca3af;margin-top:2px">' + _collabEsc(t.periodLabel) + '</div></td>';
    if (isSent) {
      // ★ V0.7.3b：协同人（他人名单）+ 协同状态（周计划用 mbo 徽章、期计划用 pp 徽章，与计划页同源）
      html += '<td style="padding:8px;color:#2F6FA8;font-weight:500">' + _collabEsc((t.supportersOthers || []).join('、') || '—') + '</td>';
      var statusCell = (t.period === 'week')
        ? _renderCollabStatusCell(t.planRef, t.taskIndex, t.supportersRaw)
        : _ppRenderCollabStatusCell(t.planRef, t.taskIndex, t.supportersRaw);
      html += '<td style="padding:8px">' + statusCell + '</td>';
    } else {
      html += '<td style="padding:8px;color:#2F6FA8;font-weight:500">' + _collabEsc(t.initiator || '—') + '</td>';
    }
    html += '<td style="padding:8px">' + _collabEsc(t.startDate || '—') + '</td>';
    html += '<td style="padding:8px">' + _collabEsc(t.plannedDate || '—') + '</td>';
    html += '<td style="padding:8px">' + _collabEsc(t.actualDate || '—') + '</td>';
    // ★ Tiger 2026-12-30 V0.7.2j：阶段性进展文字较多时自动折行（white-space:normal + word-break + overflow-wrap）
    html += '<td style="padding:8px;cursor:pointer;white-space:normal;word-break:break-all;overflow-wrap:anywhere;line-height:1.5" title="点击补充阶段性进展（仅保存于协同中心，不影响原任务）" onclick="_collabEditProgress(\'' + t.key.replace(/'/g, "\\'") + '\',this)" data-v="' + _collabEsc(prog) + '">' + (prog ? _collabEsc(prog) : '<span style="color:var(--placeholder);font-style:normal">点击补充</span>') + '</td>';
    html += '<td style="padding:8px">' + _collabEsc(t.remarks || '—') + '</td>';
    html += '</tr>';
  }
  html += '</tbody></table></div></div>';
  wrap.innerHTML = html;
}

// ---- 阶段性进展补充编辑（按登录账号保存，不回写原任务）----
// ★ Tiger 2026-12-30 V0.7.2i：改为表格内直接输入（内联编辑，替代原生 prompt 弹窗——与程序内联编辑风格一致、更协调；回车/失焦保存，Esc 取消）
function _collabEditProgress(key, cell) {
  if (!cell) return;
  var cur = _collabExtra()[key] || cell.getAttribute('data-v') || '';
  cell.onclick = null;
  cell.style.cursor = 'text';
  // ★ V0.7.3f：编辑输入框字号继承表格（正文统一 12px）
  cell.innerHTML = '<input type="text" value="' + String(cur).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') + '" placeholder="填写阶段性进展…" style="width:100%;box-sizing:border-box;padding:3px 6px;border:1px solid #3B7DB4;border-radius:3px;font-size:inherit;font-family:inherit;outline:none;box-shadow:0 0 0 2px rgba(59,125,180,.15)">';
  var inp = cell.querySelector('input');
  inp.focus();
  inp.select();
  var done = false;
  async function commit(save) {
    if (done) return;
    done = true;
    var extra = _collabExtra();
    extra[key] = save ? inp.value.trim() : cur;
    if(window.hwmPlans){
      if(save){
        const actual=await HwmSession.saveNote(key,extra[key],_collabCloudNotes[key]?.[1]||0);
        if(actual)_collabCloudNotes[key]=[extra[key],actual];
        else{showToast('协同进展未覆盖，已保留本机副本，请重新核对');return refreshCloudCollaboration();}
      }
    }else _collabExtraSave(extra);
    _collabRefresh();
  }
  inp.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Enter') commit(true);
    else if (e.key === 'Escape') { e.preventDefault(); done=true; _collabRefresh(); }
  });
  inp.addEventListener('blur', function () { commit(true); });
}

// ---- 协同事项点击跳转：定位到该任务所在的具体目标计划页面 ----
// ★ Tiger 2026-12-30 V0.7.2k：按任务来源周期（year/quarter/month/week + 年/季/月/周参数）深链进入目标计划对应页。
//   自己发起的任务 → 进入自己的计划页；收到的他人任务 → 进入发起人的计划页
//   （直属下属走「下属查看」既有审阅通道；非下属走「共享查看」只读通道，不写云端、不污染对方数据）。
function _collabJumpTask(key) {
  var t = (_collabTaskMap || {})[key];
  if (!t) return;
  var me = cmCurrentName();
  if(t.inbound&&!isMySubordinate(t.owner)){showToast('仅展示发给你的协同事项，原计划由发起人管理');return;}
  var owner = t.owner || me;
  var viewing = (owner && owner !== me) ? owner : null;
  var isSub = false;
  try { isSub = !!(viewing && typeof isMySubordinate === 'function' && isMySubordinate(owner)); } catch (e) { isSub = false; }
  if (t.period === 'week') {
    // 周计划：先进模块（默认定位当前周），再覆盖定位到该任务所在 年/月/周
    enterModule('workplan', { mode: 'week' });
    setTimeout(function () {
      try {
        if (viewing) {
          if (isSub) { _wpViewingShared = null; _wpViewingSubordinate = owner; }
          else { _wpViewingSubordinate = null; _wpViewingShared = owner; }
          if (typeof renderWPUserInfo === 'function') renderWPUserInfo();
          if (typeof renderWPSubSelect === 'function') renderWPSubSelect();
        }
        var yEl = document.getElementById('wpYear'), mEl = document.getElementById('wpMonth');
        if (yEl && t.year) yEl.value = String(t.year);
        if (mEl && t.month) mEl.value = String(t.month);
        if (typeof selectWP === 'function' && t.year && t.month && t.week) selectWP(t.year, t.month, t.week);
        else if (typeof onWPMonthChange === 'function') onWPMonthChange();
      } catch (e) { console.warn('[Collab] jump to week plan failed:', e); }
    }, 350);
    return;
  }
  // 年/季/月计划：深链直达对应周期页
  var opts = { mode: t.period, year: t.year };
  if (t.period === 'quarter') opts.quarter = t.quarter;
  if (t.period === 'month') opts.month = t.month;
  enterModule('workplan', opts);
  if (viewing) {
    setTimeout(function () {
      try {
        if (isSub) { _ppState.viewingSub = owner; _ppState.viewingShared = null; }
        else { _ppState.viewingShared = owner; _ppState.viewingSub = null; }
        _ppState.plan = null;
        if (typeof ppRenderView === 'function') ppRenderView();
      } catch (e) { console.warn('[Collab] jump viewing failed:', e); }
    }, 300);
  }
}
