// ===== Plan 62 · 统一目标计划时间定位 — 周期计划引擎（年/季/月） =====
// M1 年度完整实现；季度/月度占位（feature flag），M2/M3 逐期落地。
// 设计原则：
//   1) 周计划（mbo.js）逻辑、功能、数据零改动；本模块独立文件、独立命名空间存储。
//   2) 工具栏「同文异指」（Tiger 2026-12-28 决策）：按钮文案四期统一，
//      功能按当前页周期上下文自动匹配。
//   3) 角色关系、权限、审阅/共享/提交等核心机制与周计划语义一致。

// ---------- 常量与状态 ----------
var PP_MODES = { year: '年度', quarter: '季度', month: '月度', week: '每周' };
var PP_MODE_EN = { year: 'Annual To-Do', quarter: 'Quarterly To-Do', month: 'Monthly To-Do', week: 'Weekly To-Do' };
// ★ 特性开关：季度/月度在各自里程碑（M2/M3）启用
var _PP_ENABLED_MODES = { year: true, quarter: true, month: true, week: true };
// 状态：mode 周期模式；year/quarter/month 定位；plan 当前计划；viewingSub 审阅下属；viewingShared 共享查看
var _ppState = { mode: 'week', year: new Date().getFullYear(), quarter: 1, month: new Date().getMonth() + 1, plan: null, viewingSub: null, viewingShared: null, editCell: null };
var _ppData = {}; // { ppId: plan } — 与 mbo.js 的 _wpData 完全隔离
var _PP_STATUS_OPTIONS = (typeof WP_STATUS_OPTIONS !== 'undefined') ? WP_STATUS_OPTIONS : ['进行中', '已完成', '延期交付', '暂缓 / 搁置', '未完成'];
var _PP_GOAL_OPTIONS = (typeof WP_GOAL_OPTIONS !== 'undefined') ? WP_GOAL_OPTIONS : ['重要紧急', '重要不急', '日常紧急', '日常事项'];
// ★ Tiger 2026-12-31 V0.7.3j：年度工作目标表单重构——优先级改四类（高/中/低/待定），
// 新增「关联经营指标 / 预期成果及完成标准 / 当前进度」三列，列名与顺序按 Tiger 定版。
// 仅年度模式生效，季度/月度表单与选项保持不变。
// ★ V0.7.3k：Tiger 验收反馈——「目标关联类型」整列删除（含导出表头）；goalType 字段保留在数据模型中做存量兼容，不再渲染。
var _PP_YEAR_GOAL_OPTIONS = ['高', '中', '低', '待定'];
var _PP_YEAR_BIZ_METRIC_OPTIONS = ['营业收入', '利润提升', '客户满意', '成本控制', '技术创新', '品质提升', '团队能力', '风险防控', '营运合规', '文化建设'];
var _PP_YEAR_EXCEL_HEADERS = ['姓名', '部门', '岗位', '序号', '状态', '重点工作', '优先级', '关联经营指标', '预期成果及完成标准', '开始时间', '计划完成时间', '协同人', '协同状态', '上级建议与反馈', '当前进度'];

// ---------- 存储键（独立命名空间，周数据物理隔离） ----------
function _ppUserName() { return (currentUser && currentUser.name) || ''; }
function _ppViewName() { return _ppState.viewingSub || _ppState.viewingShared || _ppUserName(); }
function _ppStorageKey(mode, name) { if(window.hwmPlans)return hwmPlans.storageKey(mode,name || _ppUserName()); return 'hwm_plan_' + mode + '_' + (name || _ppUserName()); }
function _ppBackupKey(key) { return '__hwm_backup__' + key; }
function makePPId(mode, y, q, m) {
  if (mode === 'year') return 'Y' + y;
  if (mode === 'quarter') return 'Y' + y + 'Q' + q;
  if (mode === 'month') return 'Y' + y + 'M' + m;
  return '';
}
function _ppDeletedKey(name, mode, id) { if(window.hwmPlans)return hwmPlans.storageKey(mode,name)+'_deleted_'+id; return 'hwm_plan_' + mode + '_deleted_' + name + '_' + id; }

// 季度的各视图共用同一份任务。年度工作只读取，不改动年度表单。
var _ppQuarterView = 'results';
var _ppQuarterToolsOpen = false;
function ppToggleQuarterTools(button) {
  _ppQuarterToolsOpen = !_ppQuarterToolsOpen;
  button.setAttribute('aria-expanded', String(_ppQuarterToolsOpen));
}
var _PP_Q_GOALS = ['高', '中', '低', '待定'];
var _PP_Q_SCORE_KEYS = { '高': '重要紧急', '中': '重要不急', '低': '日常紧急' };
function _ppQuarterDates(year, q) {
  var month = (q - 1) * 3 + 1;
  return { startDate: year + '-' + String(month).padStart(2, '0') + '-01',
    plannedDate: year + '-' + ['03-31','06-30','09-30','12-31'][q - 1] };
}
function _ppQuarterSources(plan) {
  if (plan.name !== _ppUserName() || (typeof hasPermission === 'function' && !hasPermission('mbo'))) return [];
  var annual = getPPPlan('year', plan.year, null, null, plan.name);
  return ((annual && annual.tasks) || []).filter(function (t) {
    return t && !t.collab_from && (t.work || '').trim();
  });
}
function _ppQuarterSource(t, sources) {
  if (t.annualId) return sources.find(function (a) { return a.task_id === t.annualId; });
  if (!t.annualWork) return null;
  var matches = sources.filter(function (a) { return a.work === t.annualWork; });
  return matches.length === 1 ? matches[0] : null;
}
function _ppQuarterPointPlan(plan) {
  return typeof _scorePeriodForName === 'function' && _scorePeriodForName(plan.name) === 'quarter';
}
function ppQuarterSwitch(view) {
  if (_ppState.mode !== 'quarter' || view === _ppQuarterView) return;
  _ppQuarterView = view;
  ppRenderView();
}
function _ppQuarterHead(plan) {
  var period = _ppQuarterDates(plan.year, plan.quarter);
  var html = '<div class="pp-q-heading"><div class="pp-q-caption"><strong>' +
    plan.year + '年' + _PP_QUARTER_LABELS[plan.quarter - 1] + '重点工作与关键成果</strong><span>' +
    period.startDate.slice(5).replace('-', '.') + ' – ' + period.plannedDate.slice(5).replace('-', '.') +
    '</span>' + QuarterReview.button(plan) + '</div><div class="pp-q-tabs" role="group" aria-label="季度表单视图">';
  var views = {results:'目标与成果',indicators:'指标对照',months:'月度分解',support:'时间与协同'};
  Object.keys(views).forEach(function (view) {
    if (view === 'months' && !QuarterMonths.available(plan)) return;
    html += '<button type="button" aria-pressed="' + (view === _ppQuarterView) +
      '" onclick="ppQuarterSwitch(\'' + view + '\')">' + views[view] + '</button>';
  });
  var add = QuarterReview.own(plan) && !_ppEditingLocked(plan) ?
    '<button class="q5-add" type="button" onclick="QuarterPage.add()">＋ 新增</button>' : '';
  return html + '</div>' + add + '</div>';
}
function _ppQuarterColumns(plan) {
  var cols = [['序号',54],['状态',88],['重点工作',168],['优先级',76]];
  if (_ppQuarterView === 'results') {
    return cols.concat([['关联年度重点工作',165],['季度预期成果及验收标准',225],['当前进度及实际成果',215],['计划完成时间',115]]);
  }
  if (_ppQuarterView === 'months') return cols.concat(QuarterMonths.months(plan).map(function (m) { return [m + '月',200]; }));
  if (_ppQuarterView === 'indicators') return cols.concat(QuarterIndicators.columns(plan));
  cols.push(['启动时间',104],['计划完成时间',104],['实际完成时间',104]);
  if (_ppQuarterPointPlan(plan)) cols.push(['积分',46]);
  return cols.concat([['协同人',78],['协同状态',85],['所需支持',130],['上级建议与反馈',135]]);
}
function _ppQuarterCells(plan, idx, sources, editable, bossEditable, overviewRow, monthEntries) {
  var t = plan.tasks[idx];
  function cell(field, label, cls, type, content, canEdit) {
    var edit = canEdit == null ? editable : canEdit;
    var value = content || _h(t[field] || '') || '<span class="pp-q-empty">' + label + '</span>';
    var options = field === 'goal' ? ' data-opts="' + _PP_Q_GOALS.join(',') + '"' : '';
    return '<td class="' + cls + (edit ? ' editable' : '') + '" data-field="tasks.' + idx + '.' + field +
      '" data-type="' + type + '"' + options + (edit ? ' onclick="ppStartEditCell(this)"' : '') + '>' + value + '</td>';
  }
  var goal = _ppNormalizeYearGoal(t.goal);
  var html = cell('goal', '选择', 'col-goal', 'select', _ppRenderYearGoalValue(goal));
  if (_ppQuarterView === 'months') return html + QuarterMonths.cells(plan, idx, monthEntries, editable);
  if (_ppQuarterView === 'results' || _ppQuarterView === 'indicators') {
    var src = _ppQuarterSource(t, sources);
    var link = src ? '<span class="pp-q-linked">' + _h(src.work) + '</span>' :
      t.annualWork ? _h(t.annualWork) + (editable ? '<small>请核对年度关联</small>' : '') : '';
    if (src && src.bizMetric) link += '<small>' + _h(src.bizMetric) + '</small>';
    html += cell('annualWork', editable ? '选择年度工作' : '—', 'pp-q-annual', 'select', link);
    if (_ppQuarterView === 'indicators') return html + QuarterIndicators.cells(plan, idx, src, overviewRow, editable);
    html += cell('expectResult', '填写本季验收标准', 'pp-q-text', 'textarea');
    var progress = t.progressText ? _h(t.progressText) :
      '<span class="pp-q-empty">' + (editable ? '更新进度或成果' : '—') + '</span>';
    if (overviewRow) progress += QuarterOverview.indicator(overviewRow, idx, editable);
    html += cell('progressText', '', 'pp-q-text', 'textarea', progress);
    var due = t.actualDate ? '完成于 ' + _h(t.actualDate.slice(5)) :
      ((t.plannedDate > _getTodayStr() ? '剩余 ' : '') + _calcRemainingDays(t.plannedDate, ''));
    var date = t.plannedDate ? _h(t.plannedDate) + '<small>' + due + '</small>' : '';
    return html + cell('plannedDate', '选择日期', 'col-hours', 'date', date);
  }
  html += cell('startDate', '选择日期', 'col-hours', 'date') +
    cell('plannedDate', '选择日期', 'col-hours', 'date') +
    cell('actualDate', '选择日期', 'col-hours', 'date');
  if (_ppQuarterPointPlan(plan)) html += _renderTaskScoreCell(plan, idx);
  html += cell('supporters', '添加协同人', 'col-supporters', 'supporters', _renderSupportersCell(plan, idx, t.supporters));
  html += '<td class="col-collab-status">' + _ppRenderCollabStatusCell(plan, idx, t.supporters) + '</td>';
  return html + cell('remarks', editable ? '填写支持需求' : '—', 'pp-q-text', 'textarea') +
    cell('bossFeedback', bossEditable ? '填写建议' : '—', 'pp-q-text', 'textarea', '', bossEditable);
}

// ---------- 数据层 ----------
function _ppBlankTask(seq) {
  return { seq: seq || 0, work: '', goal: '', startDate: '', plannedDate: '', actualDate: '', estimatedHours: '', status: '', supporters: '', problems: '', problemType: '', remarks: '', needBoss: '', bossFeedback: '', aiSuggestion: '', score: '', goalType: '', bizMetric: '', expectResult: '', progressText: '' };
}
function _ppLoadAll(mode, name) {
  var key = _ppStorageKey(mode, name);
  var data = {};
  try { data = JSON.parse(localStorage.getItem(key) || '{}'); } catch (e) { data = {}; }
  if (!window.hwmPlans && !Object.keys(data).length) {
    try {
      var backup = localStorage.getItem(_ppBackupKey(key));
      if (backup) {
        var bd = JSON.parse(backup);
        for (var id in bd) { if (localStorage.getItem(_ppDeletedKey(name, mode, id)) !== '1') data[id] = bd[id]; }
        if (Object.keys(data).length) localStorage.setItem(key, JSON.stringify(data));
      }
    } catch (e) {}
  }
  return data;
}
// 快照只跟随内存中的对象，不写入导出文件。拒绝用过期页面覆盖另一个窗口已保存的计划。
var _ppReadVersions = new WeakMap();
function _ppSaveError(message) {
  if (typeof showToast === 'function') showToast(message);
  return false;
}
function getPPPlan(mode, y, q, m, name) {
  var data = _ppLoadAll(mode, name || _ppViewName());
  var plan = data[makePPId(mode, y, q, m)] || null;
  if (plan && typeof plan === 'object') _ppReadVersions.set(plan,JSON.stringify(plan));
  // ★ V0.7.3g：状态术语归一——读入时统一映射旧值（按时完成/逾期完成/暂停中/未做）为新术语，下次保存自然写回
  if (plan && plan.tasks && typeof _normWPStatus === 'function') {
    plan.tasks.forEach(function (t) { if (t && typeof t.status === 'string' && t.status) t.status = _normWPStatus(t.status); });
  }
  return plan;
}
function savePPPlan(plan, options) {
  if (!plan || !plan.mode || !Array.isArray(plan.tasks)) return false;
  var name = plan.name || _ppUserName();
  var id = makePPId(plan.mode, plan.year, plan.quarter, plan.month);
  var key = _ppStorageKey(plan.mode, name), old, data;
  if (!name || !id) return false;
  try {
    old = localStorage.getItem(key);
    data = JSON.parse(old || '{}');
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error();
  } catch (e) {return _ppSaveError('无法读取原计划，已停止保存以保留原件');}
  var before = data[id] || null;
  if (_ppReadVersions.has(plan) && _ppReadVersions.get(plan)!==JSON.stringify(before))
    return _ppSaveError('此计划在其他窗口有更新，请保留输入并刷新后再保存');
  if (typeof _ensureCollabTaskIds === 'function') _ensureCollabTaskIds(plan);
  if (typeof _ppCalcScore === 'function') _ppCalcScore(plan);
  var previousTime = plan.updatedAt;
  plan.updatedAt = new Date().toISOString();
  data[id] = plan;
  try {
    if (old) localStorage.setItem(_ppBackupKey(key), old);
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {
    plan.updatedAt = previousTime;
    return _ppSaveError('未能保存，请保留输入并检查本机可用空间');
  }
  _ppReadVersions.set(plan,JSON.stringify(plan));
  // 有实质内容时清除误置的删除标记
  try {
    var delKey = _ppDeletedKey(name, plan.mode, id);
    var hasWork = plan.tasks && plan.tasks.some(function (t) { return t.work && t.work.trim(); });
    if (localStorage.getItem(delKey) === '1' && hasWork) localStorage.removeItem(delKey);
  } catch (e) {}
  if (plan.name === _ppUserName()) _ppData[id] = plan;
  var delta=null;
  if (!(options && options.skipCollab) && name === _ppUserName()) {
    var changes = _ppCollabDelta(before,plan);
    if(changes.edited.size||changes.removed.size)delta=changes;
  }
  if(window.hwmPlans){
    if(!(options&&options.localOnly)&&!hwmPlans.save(plan,false,delta))return _ppSaveError('计划未同步，请保留输入并核对原件');
  }else if(delta)_ppQueueCollabSync(plan,delta);
  return true;
}
function _ppEnsurePlan(mode, y, q, m) {
  var id = makePPId(mode, y, q, m);
  var plan = getPPPlan(mode, y, q, m);
  var viewingName = _ppViewName();
  if (plan) {
    var dirty = false;
    if (viewingName && plan.name !== viewingName) { plan.name = viewingName; dirty = true; }
    var emp = _ppGetViewedEmp(viewingName);
    if (emp && plan.dept !== (emp.dept || '')) { plan.dept = emp.dept || ''; dirty = true; }
    if (emp && plan.position !== (emp.position || '')) { plan.position = emp.position || ''; dirty = true; }
    while (plan.tasks.length < 1) { plan.tasks.push(_ppBlankTask(plan.tasks.length + 1)); dirty = true; }
    // ★ V0.7.4j（Tiger 2027-01-01）：年度计划开始时间/计划完成时间默认当年 1月1日/12月31日（空值才补，用户可自行修改；新建/加行/导入行渲染时统一生效）
    if (mode === 'year') {
      var ydS = y + '-01-01', ydE = y + '-12-31';
      for (var di = 0; di < plan.tasks.length; di++) {
        var dt = plan.tasks[di];
        if (!dt) continue;
        if (!dt.startDate) { dt.startDate = ydS; dirty = true; }
        if (!dt.plannedDate) { dt.plannedDate = ydE; dirty = true; }
      }
    }
    // ★ 协同 task_id 补齐（与周计划 _ensureCollabTaskIds 同机制）
    if (typeof _ensureCollabTaskIds === 'function' && _ensureCollabTaskIds(plan)) dirty = true;
    // ★ 自动状态推导（与周计划同机制，打开视图即按当前日期重算状态）
    if (typeof _ppCalcScore === 'function') _ppCalcScore(plan);
    if (dirty && !(_ppState.viewingSub || _ppState.viewingShared) && plan.name === _ppUserName())
      savePPPlan(plan,{skipCollab:true,localOnly:true});
    return plan;
  }
  plan = _ppNewPlan(mode,y,q,m,viewingName);
  if (!_ppState.viewingSub && !_ppState.viewingShared) savePPPlan(plan,{skipCollab:true,localOnly:true});
  return plan;
}
function _ppNewPlan(mode,y,q,m,viewingName) {
  var emp2 = _ppGetViewedEmp(viewingName);
  var plan = {
    mode: mode, year: y, quarter: q || null, month: m || null,
    name: viewingName, dept: (emp2 && emp2.dept) || '', position: (emp2 && emp2.position) || '',
    tasks: [_ppBlankTask(1)], memo: '', summary: '', achievements: '', improvements: '', reflections: '', innovation: '', strengths: '', expectations: '',
    submittedAt: null, summarySubmittedAt: null, bossEvaluated: false, bossEvaluatedAt: '', bossName: '',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  // ★ V0.7.4j：新建年度计划的首行同样带默认全年起止
  if (mode === 'year') { plan.tasks[0].startDate = y + '-01-01'; plan.tasks[0].plannedDate = y + '-12-31'; }
  if (mode === 'quarter') Object.assign(plan.tasks[0], _ppQuarterDates(y, q));
  _ppReadVersions.set(plan,'null');
  return plan;
}
// 查看对象的部门/职位（自己或下属/共享对象）
function _ppGetViewedEmp(name) {
  if (typeof getViewedUserEmp === 'function' && (name === _ppUserName() || name === '')) {
    try { var e = getViewedUserEmp(); if (e) return e; } catch (e) {}
  }
  if (typeof allEmployees !== 'undefined' && Array.isArray(allEmployees)) {
    for (var i = 0; i < allEmployees.length; i++) { if (allEmployees[i] && allEmployees[i].name === name) return allEmployees[i]; }
  }
  if (typeof USERS !== 'undefined') {
    for (var uid in USERS) { if (USERS[uid] && USERS[uid].name === name) return { dept: USERS[uid].dept || '', position: USERS[uid].position || '' }; }
  }
  return null;
}

// ---------- 周期文本 ----------
function _ppPeriodLabel(plan) {
  if (!plan) return '';
  if (plan.mode === 'year') return plan.year + '年';
  if (plan.mode === 'quarter') return plan.year + '年 第' + plan.quarter + '季度';
  if (plan.mode === 'month') return plan.year + '年 ' + plan.month + '月';
  return '';
}
function _ppPrevPeriodLabel(mode) { return mode === 'year' ? '上年' : mode === 'quarter' ? '上季' : mode === 'month' ? '上月' : '上周'; }
function _ppCarryBtnText(mode) { return '转入' + _ppPrevPeriodLabel(mode) + '未结项目'; }

// ---------- 颗粒度导航 ----------
function togglePPModeList() {
  var list = document.getElementById('ppModeList');
  if (!list) return;
  list.style.display = list.style.display === 'none' ? 'flex' : 'none';
}
function _ppSyncModeNav() {
  var items = document.querySelectorAll('#ppModeList .pp-mode-cell');
  items.forEach(function (item) {
    var m = item.getAttribute('data-mode');
    item.classList.toggle('active', m === _ppState.mode);
  });
}
function setPeriodMode(mode, opts) {
  opts = opts || {};
  if (!_PP_ENABLED_MODES[mode]) {
    if (typeof showToast === 'function') showToast('⚠️ ' + (PP_MODES[mode] || '') + '计划建设中，敬请期待');
    return;
  }
  // 权限守卫：年/周沿用 mbo；季度 quarterly（M2）；月度 monthly（M3）
  var permKey = mode === 'week' ? 'mbo' : mode === 'quarter' ? 'quarterly' : mode === 'month' ? 'monthly' : 'mbo';
  if (typeof hasPermission === 'function' && !hasPermission(permKey)) {
    if (typeof _showAlert === 'function') _showAlert('未获授权使用的模块，如需授权，请联络系统管理员。<br><br>Module not authorized. Please contact system administrator for access.', '提示', 2000);
    return;
  }
  _closePPDropdowns();
  _ppState.mode = mode;
  if (mode === 'quarter') _ppQuarterView = 'results';
  _ppState.viewingSub = null; _ppState.viewingShared = null;
  if (opts.year) _ppState.year = parseInt(opts.year, 10);
  if (opts.quarter) _ppState.quarter = parseInt(opts.quarter, 10);
  if (opts.month) _ppState.month = parseInt(opts.month, 10);
  // 定位器显隐
  var show = function (id, vis) { var el = document.getElementById(id); if (el) el.style.display = vis; };
  show('wpLocatorWeek', mode === 'week' ? '' : 'none');
  show('ppLocatorYear', mode === 'year' ? '' : 'none');
  show('ppLocatorQuarter', mode === 'quarter' ? '' : 'none');
  show('ppLocatorMonth', mode === 'month' ? '' : 'none');
  // ★ V0.7.2v：底部操作区转入按钮与定位器同源显隐（按当前模式显示对应一个）
  show('ppCarryYear', mode === 'year' ? '' : 'none');
  show('ppCarryQuarter', mode === 'quarter' ? '' : 'none');
  show('ppCarryMonth', mode === 'month' ? '' : 'none');
  show('ppCarryWeek', mode === 'week' ? '' : 'none');
  _ppSyncModeNav();
  _ppSyncHeaderTitle();
  if (mode === 'week') {
    // 还原周计划默认视图（调用 mbo.js 既有流程，行为与进入模块一致）
    try {
      if (typeof renderWPUserInfo === 'function') renderWPUserInfo();
      if (typeof renderWPSubSelect === 'function') renderWPSubSelect();
      if (typeof renderWPSharedView === 'function') renderWPSharedView();
      if (typeof showWPEmpty === 'function') showWPEmpty();
      if (typeof onWPMonthChange === 'function') onWPMonthChange();
    } catch (e) { console.warn('[PP] restore week view failed:', e); }
    return;
  }
  if (mode === 'year') { _ppSyncYearLocator(); ppRenderView(); }
  if (mode === 'quarter') {
    // 默认定位到当前季度
    if (!opts.quarter) _ppState.quarter = Math.max(1, Math.min(4, Math.ceil((new Date().getMonth() + 1) / 3)));
    _ppSyncQuarterLocator();
    ppRenderView();
  }
  if (mode === 'month') {
    // 默认定位到当前月份
    if (!opts.month) _ppState.month = new Date().getMonth() + 1;
    _ppSyncMonthLocator();
    ppRenderView();
  }
}
function _ppSyncHeaderTitle() {
  var t = document.querySelector('#wpHeader .wp-header-title');
  if (!t) return;
  var svg = t.querySelector('svg');
  // ★ Tiger 2027-01-01 V0.7.4h：页头标题再改名——年度工作规划/季度工作目标/月度工作计划/一周工作备忘（仅页头标题，PP_MODES 动态文案不受影响）
  var label = _ppState.mode === 'week' ? '一周工作备忘' : _ppState.mode === 'year' ? '年度工作规划' : _ppState.mode === 'quarter' ? '季度工作目标' : '月度工作计划';
  if (svg) { t.innerHTML = ''; t.appendChild(svg); t.insertAdjacentText('beforeend', label); }
  else t.textContent = label;
}

// ---------- 年度定位器 ----------
function initPPYearOptions() {
  var sel = document.getElementById('ppYear');
  if (!sel) return;
  var cur = new Date().getFullYear();
  var years = [];
  // ★ Tiger 2026-12-28：年度选项=当前年与当前年+1（2026/2027；次年自动顺延为 2027/2028，以此类推）
  for (var y = cur; y <= cur + 1; y++) years.push(y);
  var html = '';
  for (var i = 0; i < years.length; i++) html += '<option value="' + years[i] + '"' + (years[i] === _ppState.year ? ' selected' : '') + '>' + years[i] + '年</option>';
  sel.innerHTML = html;
}
function _ppSyncYearLocator() {
  initPPYearOptions();
  var lb = document.getElementById('ppYearLabel');
  if (lb) lb.textContent = _ppState.year + '年';
  var quick = document.getElementById('ppYearQuick');
  if (quick) {
    var sel = document.getElementById('ppYear');
    var html = '';
    for (var i = 0; i < sel.options.length; i++) {
      var y = parseInt(sel.options[i].value, 10);
      html += '<div class="pp-quick-year-item' + (y === _ppState.year ? ' active' : '') + '" onclick="ppQuickYear(' + y + ')">' + y + '</div>';
    }
    quick.innerHTML = html;
  }
}

// ---------- 季度定位器 ----------
var _PP_QUARTER_LABELS = ['一季度', '二季度', '三季度', '四季度'];
function initPPQYearOptions() {
  var sel = document.getElementById('ppQYear');
  if (!sel) return;
  var cur = new Date().getFullYear();
  var html = '';
  var years = new Set([cur - 1, cur, cur + 1, _ppState.year]);
  Object.keys(_ppLoadAll('quarter', _ppViewName())).forEach(function (k) {
    var m = /^Y(\d{4})Q[1-4]$/.exec(k);
    if (m) years.add(Number(m[1]));
  });
  Array.from(years).sort().forEach(function (y) {
    html += '<option value="' + y + '"' + (y === _ppState.year ? ' selected' : '') + '>' + y + '年</option>';
  });
  sel.innerHTML = html;
}
function _ppQuarterTaskCount(y, q) {
  var plan = getPPPlan('quarter', y, q, null);
  if (!plan || !plan.tasks) return 0;
  return plan.tasks.filter(function (t) { return t.work && t.work.trim(); }).length;
}
function _ppSyncQuarterLocator() {
  initPPQYearOptions();
  var lb = document.getElementById('ppQYearLabel');
  if (lb) lb.textContent = _ppState.year + '年';
  var grid = document.getElementById('ppQuadGrid');
  if (grid) {
    var html = '';
    for (var q = 1; q <= 4; q++) {
      var cnt = _ppQuarterTaskCount(_ppState.year, q);
      html += '<div class="pp-grid-cell' + (q === _ppState.quarter ? ' active' : '') + '" data-q="' + q + '" onclick="ppSelectQuarter(' + q + ')"><div>' + _PP_QUARTER_LABELS[q - 1] + '</div><div class="pp-grid-count">(' + cnt + ')</div></div>';
    }
    grid.innerHTML = html;
  }
}
function ppSelectQuarter(q) {
  _ppState.quarter = q;
  _ppSyncQuarterLocator();
  ppRenderView();
}
// ---------- 月度定位器 ----------
function initPPMYearOptions() {
  var sel = document.getElementById('ppMYear');
  if (!sel) return;
  var cur = new Date().getFullYear();
  var html = '';
  for (var y = cur; y <= cur + 1; y++) html += '<option value="' + y + '"' + (y === _ppState.year ? ' selected' : '') + '>' + y + '年</option>';
  sel.innerHTML = html;
}
function _ppSyncMonthLocator() {
  initPPMYearOptions();
  var lb = document.getElementById('ppMYearLabel');
  if (lb) lb.textContent = _ppState.year + '年';
  var grid = document.getElementById('ppMonthGrid');
  if (grid) {
    var html = '';
    for (var m = 1; m <= 12; m++) {
      html += '<div class="pp-grid-cell' + (m === _ppState.month ? ' active' : '') + '" data-m="' + m + '" onclick="ppSelectMonth(' + m + ')">' + m + '</div>';
    }
    grid.innerHTML = html;
  }
}
function ppSelectMonth(m) {
  _ppState.month = m;
  _ppSyncMonthLocator();
  ppRenderView();
}
function togglePPMYearDropdown() {
  var existing = document.getElementById('__ppMYearDD');
  if (existing) { existing.remove(); return; }
  var yEl = document.getElementById('ppMYear');
  var trig = document.getElementById('ppMYearTrigger');
  if (!yEl || !trig) return;
  initPPMYearOptions();
  var dd = document.createElement('div');
  dd.id = '__ppMYearDD';
  dd.className = 'wp-year-dropdown';
  dd.style.display = 'block';
  for (var i = 0; i < yEl.options.length; i++) {
    (function (opt) {
      var odiv = document.createElement('div');
      odiv.className = 'wp-year-opt' + (opt.selected ? ' active' : '');
      odiv.textContent = opt.text;
      odiv.onclick = function () {
        _ppState.year = parseInt(opt.value, 10);
        _ppSyncMonthLocator();
        dd.remove();
        ppRenderView();
      };
      dd.appendChild(odiv);
    })(yEl.options[i]);
  }
  document.body.appendChild(dd);
  var cr = trig.getBoundingClientRect();
  dd.style.left = cr.left + 'px';
  dd.style.top = (cr.bottom + 4) + 'px';
  dd.style.width = Math.max(cr.width, 120) + 'px';
  setTimeout(function () {
    document.addEventListener('click', function _c(e) {
      if (!dd.contains(e.target) && e.target !== trig && !trig.contains(e.target)) {
        dd.remove(); document.removeEventListener('click', _c);
      }
    });
  }, 0);
}

function togglePPQYearDropdown() {
  var existing = document.getElementById('__ppQYearDD');
  if (existing) { existing.remove(); return; }
  var yEl = document.getElementById('ppQYear');
  var trig = document.getElementById('ppQYearTrigger');
  if (!yEl || !trig) return;
  initPPQYearOptions();
  var dd = document.createElement('div');
  dd.id = '__ppQYearDD';
  dd.className = 'wp-year-dropdown';
  dd.style.display = 'block';
  for (var i = 0; i < yEl.options.length; i++) {
    (function (opt) {
      var odiv = document.createElement('div');
      odiv.className = 'wp-year-opt' + (opt.selected ? ' active' : '');
      odiv.textContent = opt.text;
      odiv.onclick = function () {
        _ppState.year = parseInt(opt.value, 10);
        _ppSyncQuarterLocator();
        dd.remove();
        ppRenderView();
      };
      dd.appendChild(odiv);
    })(yEl.options[i]);
  }
  document.body.appendChild(dd);
  var cr = trig.getBoundingClientRect();
  dd.style.left = cr.left + 'px';
  dd.style.top = (cr.bottom + 4) + 'px';
  dd.style.width = Math.max(cr.width, 120) + 'px';
  setTimeout(function () {
    document.addEventListener('click', function _c(e) {
      if (!dd.contains(e.target) && e.target !== trig && !trig.contains(e.target)) {
        dd.remove(); document.removeEventListener('click', _c);
      }
    });
  }, 0);
}
function ppQuickYear(y) {
  _ppState.year = y;
  _ppSyncYearLocator();
  ppRenderView();
}
function togglePPYearDropdown() {
  var existing = document.getElementById('__ppYearDD');
  if (existing) { existing.remove(); return; }
  var yEl = document.getElementById('ppYear');
  var trig = document.getElementById('ppYearTrigger');
  if (!yEl || !trig) return;
  initPPYearOptions();
  var dd = document.createElement('div');
  dd.id = '__ppYearDD';
  dd.className = 'wp-year-dropdown';
  dd.style.display = 'block';
  for (var i = 0; i < yEl.options.length; i++) {
    (function (opt) {
      var odiv = document.createElement('div');
      odiv.className = 'wp-year-opt' + (opt.selected ? ' active' : '');
      odiv.textContent = opt.text;
      odiv.onclick = function () {
        _ppState.year = parseInt(opt.value, 10);
        _ppSyncYearLocator();
        dd.remove();
        ppRenderView();
      };
      dd.appendChild(odiv);
    })(yEl.options[i]);
  }
  document.body.appendChild(dd);
  var cr = trig.getBoundingClientRect();
  dd.style.left = cr.left + 'px';
  dd.style.top = (cr.bottom + 4) + 'px';
  dd.style.width = Math.max(cr.width, 120) + 'px';
  setTimeout(function () {
    document.addEventListener('click', function _c(e) {
      if (!dd.contains(e.target) && e.target !== trig && !trig.contains(e.target)) {
        dd.remove(); document.removeEventListener('click', _c);
      }
    });
  }, 0);
}

// ---------- 下拉通用 ----------
function _closePPDropdowns() {
  ['__ppYearDD', '__ppSubDD', '__ppSharedDD'].forEach(function (id) {
    var dd = document.getElementById(id); if (dd) dd.remove();
  });
}

// ---------- 视图渲染 ----------
// ★ V0.7.4f（Tiger 2027-01-01）：输入保护——团队面板输入框（发展计划/资源/风险）聚焦期间，一切重绘延迟登记，失焦后补一次；根治「保存→协同同步→重绘→失焦→再保存」每秒打断输入的循环
var _ppRenderPending = false;
function _ppTeamInputFocused() {
  var ae = (typeof document !== 'undefined') ? document.activeElement : null;
  return !!(ae && ae.classList && (ae.classList.contains('pp-team-devplan') || ae.classList.contains('pp-res-input') || ae.classList.contains('pp-risk-input') || ae.classList.contains('pp-biz-input') || ae.classList.contains('pp-biz-subtitle-input')));
}
function _ppTeamFlushRender() {
  setTimeout(function () {
    if (_ppTeamInputFocused()) return; // 焦点移到面板内另一输入框，继续等待
    if (_ppRenderPending) { _ppRenderPending = false; ppRenderView(); }
  }, 150);
}
function ppRenderView() {
  if (_ppTeamInputFocused()) { _ppRenderPending = true; return; }
  _ppRenderPending = false;
  // ★ V0.7.3k：重绘前关闭可能残留的下拉面板（body 级节点，防止孤儿面板）
  if (typeof _ppCloseSelectPanel === 'function') _ppCloseSelectPanel(true);
  if (typeof ppBizTipHide === 'function') ppBizTipHide(); // V0.7.4：释义面板同步清理
  if (typeof ppBizGuideHideNow === 'function') ppBizGuideHideNow(); // V0.7.4b：参考库面板同步清理
  var mode = _ppState.mode;
  if (mode === 'week') return;
  var plan = _ppEnsurePlan(mode, _ppState.year, _ppState.quarter, _ppState.month);
  _ppState.plan = plan;
  var content = document.getElementById('wpContent');
  if (!content) return;
  var previousPage = content.querySelector('.wp-page-scroll');
  var previousTable = content.querySelector('.pp-q-scroll');
  var qKey = mode === 'quarter' ? JSON.stringify([plan.name, plan.year, plan.quarter]) : '';
  var sameQuarter = qKey && previousPage && previousPage.dataset.quarter === qKey;
  var qState = sameQuarter && QuarterPage.capture(previousPage);
  var scrollY = sameQuarter ? previousPage.scrollTop : 0;
  var scrollX = sameQuarter && previousTable && previousPage.dataset.section === _ppQuarterView ? previousTable.scrollLeft : 0;
  var dd = document.getElementById('wpDefault'); if (dd) dd.style.display = 'none';
  content.innerHTML = '';
  var scroll = document.createElement('div');
  scroll.className = 'wp-page-scroll';
  if (qKey) {
    scroll.dataset.quarter = qKey;
    scroll.dataset.section = _ppQuarterView;
    _ppSyncQuarterLocator();
  }
  if (qKey && _ppQuarterView === 'months' && !QuarterMonths.available(plan)) _ppQuarterView = 'results';
  if (qKey && !_ppState.viewingShared) {
    QuarterIndicators.load(plan);
  }
  if (plan.mode === 'year' && currentUser && _ppExecRole(plan).ownerOK && _ppBizViewerOK(currentUser._uid) &&
      (_ppBizState.year !== plan.year || _ppBizState.viewer !== currentUser._uid)) _ppBizLoad(plan.year);
  scroll.innerHTML = _ppBuildHTML(plan);
  if (qKey) {
    var cols = _ppQuarterColumns(plan);
    scroll.querySelectorAll('.pp-q-table tr[data-task-idx]').forEach(function (row) {
      Array.from(row.cells).forEach(function (cell, i) {
        cell.dataset.label = cols[i][0];
      });
    });
  }
  content.appendChild(scroll);
  if (qKey) {
    QuarterPage.restore(scroll,qState);
    QuarterReview.bind(scroll,plan);
  }
  _ppRenderSubDD(); _ppRenderSharedDD();
  // 备忘录按文字多少自适应高度（复用周计划同款逻辑）
  var memoPad = document.getElementById('wpMemoPad');
  if (memoPad) memoPad._ppOwner = plan;
  if (memoPad && typeof _autoResizeWPTextarea === 'function') {
    var fold = memoPad.closest('#q5Memo');
    if (fold) fold.ontoggle = function () { if (fold.open) _autoResizeWPTextarea(memoPad); };
    if (!fold || fold.open) _autoResizeWPTextarea(memoPad);
  }
  if (sameQuarter) {
    scroll.scrollTop = scrollY;
    var qTable = scroll.querySelector('.pp-q-scroll');
    if (qTable) qTable.scrollLeft = scrollX;
  }
  // ★ 协同加载：视图归属人或周期变化时触发一次（ready 后同 key 不重复加载，防循环）
  try {
    var ck = _getWPPlanOwnerUid(plan) + '|' + _ppCollabPeriodId(plan);
    if (_ppCollabViewState.key !== ck || _ppCollabViewState.status === 'error') _ppLoadCollabRequests();
  } catch (e) {}
  if (typeof _apRefreshPanel === 'function') { try { _apRefreshPanel(); } catch (e) {} }
  // ★ V0.7.3o：驾驶舱/经营业绩的异步数据加载（对齐地图 + 经营数据，授权后按年/部门缓存命中跳过）
  try {
    if (plan.mode === 'year' && typeof _ppExecRole === 'function') {
      var execRole = _ppExecRole(plan);
      if (execRole.show) {
        if (typeof _ppAlignFetch === 'function') _ppAlignFetch(plan);
      }
    }
  } catch (e) {}
}

function _ppBuildHTML(plan) {
  var html = '';
  var viewingName = _ppState.viewingSub || _ppState.viewingShared || null;
  // 信息条（审阅下属 / 共享查看）
  if (viewingName) {
    html += '<div class="wp-info-bar"><div class="wp-user-context"><span class="wp-info-eyebrow">计划所属员工</span><strong>' + _h(plan.name) + '</strong><span class="wp-user-meta">' + _h(plan.dept) + ' · ' + _h(plan.position) + '</span></div><span class="wp-week-pill">' + _ppPeriodLabel(plan) + '</span>';
    if (_ppState.viewingSub) html += '<span style="color:#E8622A;font-weight:500;margin-left:8px">（查看下属' + PP_MODES[plan.mode] + '计划）</span>';
    if (plan.bossEvaluated) html += '<span style="color:#059669;margin-left:8px">✓ 上级已评价</span>';
    html += '</div>';
  }
  // 工具栏（同文异指：文案四期统一，功能绑定当前周期）
  html += '<div class="wp-toolbar wp-toolbar--workflow" id="wpToolbar" style="display:flex;flex-wrap:wrap;gap:8px;padding:8px 0;margin-bottom:4px;border-bottom:1px solid var(--border)">';
  html += '<div class="wp-toolbar-group wp-toolbar-group--view">';
  html += '<div class="wp-custom-select" id="ppSubCustom" style="' + (getWPSubordinates().length ? '' : 'display:none') + '"><div class="wp-custom-trigger" id="ppSubTrigger" onclick="togglePPSubDropdown()" title="查看直接下属与间接下属的' + PP_MODES[plan.mode] + '计划"><span id="ppSubTriggerText">查看下属计划</span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg></div><div class="wp-custom-dropdown" id="ppSubDropdown" style="display:none"></div></div>';
  html += '<div class="wp-custom-select" id="ppSharedCustom"><div class="wp-custom-trigger" id="ppSharedTrigger" onclick="togglePPSharedDropdown()" title="查看同事共享给我的' + PP_MODES[plan.mode] + '计划"><span id="ppSharedTriggerText">查看共享计划</span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg></div><div class="wp-custom-dropdown" id="ppSharedDropdown" style="display:none"></div></div>';
  html += '<button class="wp-btn-visibility" onclick="openPPVisibility()" title="管理' + PP_MODES[plan.mode] + '计划可见性">共享我的计划</button>';
  html += '</div>';
  html += '<div class="wp-toolbar-group wp-toolbar-group--workflow">';
  if (plan.mode === 'quarter') {
    var more = '<button type="button" class="pp-q-more" aria-expanded="' + _ppQuarterToolsOpen +
      '" onclick="ppToggleQuarterTools(this)">计划操作' +
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 6l5 5 5-5"/></svg></button>';
    html = more + html;
  }
  var isSharedReadonly = !!_ppState.viewingShared;
  var isSubView = !!_ppState.viewingSub;
  if (isSharedReadonly) {
    html += '<span style="color:#3B7DB4;font-weight:600">📖 只读模式 — 您正在查看 ' + _h(_ppState.viewingShared) + ' 分享的' + PP_MODES[plan.mode] + '计划</span>';
  } else if (isSubView) {
    html += plan.mode === 'quarter' ? QuarterReview.supervisorAction(plan) : '<button class="wp-btn-primary" onclick="ppBossEvaluate()" title="对该下属本期计划完成上级评价"><span>上级评价</span></button>';
    html += '</div>';
    html += '<div class="wp-toolbar-group wp-toolbar-group--tools">';
    html += '<button class="wp-btn-export" onclick="ppExportPlan()" title="导出当前' + PP_MODES[plan.mode] + '计划为 Excel 文件"><span>导出计划</span></button>';
  } else {
    // ★ 与周计划同款简约按钮（Tiger 2026-12-28）：撤回/锁定状态变体一致，无步骤徽章
    var planSubmitted = !!plan.submittedAt;
    var summarySubmitted = !!plan.summarySubmittedAt;
    if (planSubmitted) {
      if (plan.bossEvaluated) html += '<button disabled class="wp-btn-toggle-locked" title="上级已评价，无法撤回"><span>🔒 计划已提交</span></button>';
      else html += '<button onclick="submitPPPlan()" class="wp-btn-toggle-submitted" title="撤回已提交的计划，恢复为可编辑草稿"><span>撤回计划</span></button>';
    } else {
      html += '<button onclick="submitPPPlan()" class="wp-btn-primary" title="提交本期计划，提交后等待上级审阅"><span>提交计划</span></button>';
    }
    if (summarySubmitted) {
      if (plan.bossEvaluated) html += '<button disabled class="wp-btn-toggle-locked" title="上级已评价，无法撤回"><span>🔒 小结已提交</span></button>';
      else html += '<button onclick="submitPPSummary()" class="wp-btn-toggle-submitted" title="撤回已提交的小结，恢复为可编辑草稿"><span>撤回小结</span></button>';
    } else {
      html += '<button onclick="submitPPSummary()" class="wp-btn-summary" title="提交本期工作小结"><span>提交小结</span></button>';
    }
    html += '<input type="file" id="ppImportFileInput" accept=".xlsx" style="display:none" onchange="handlePPImport(this)">';
    html += '</div>';
    html += '<div class="wp-toolbar-group wp-toolbar-group--tools">';
    if (plan.mode === 'quarter') html += '<details class="q5-more"><summary>更多操作</summary><div>';
    html += '<button class="wp-btn-export wp-btn-import" onclick="ppImportPlan()" title="从本地Excel导入' + PP_MODES[plan.mode] + '计划"><span>导入计划</span></button>';
    html += '<button class="wp-btn-export" onclick="ppExportPlan()" title="导出当前' + PP_MODES[plan.mode] + '计划为 Excel 文件"><span>导出计划</span></button>';
    html += '<button class="wp-btn-delete" onclick="ppClearPlan()" title="清空本期全部行动项（不可恢复）"><span>清空本计划</span></button>';
    if (plan.mode === 'quarter') html += '</div></details>';
  }
  html += '</div>';
  html += '</div>';
  // ★ V0.7.3o：中心负责人驾驶舱（功能区）→ 经营业绩区（保密数据），Tiger 2026-12-31 定稿；双闸门函数内部自行判定，未授权返回空串
  html += _ppRenderCockpitSection(plan);
  html += _ppRenderBizSection(plan);
  var memoEditable = !viewingName && !_ppEditingLocked(plan);
  var memo = '<div class="wp-overview-memo wp-overview-memo--always wp-overview-memo--' + plan.mode + '"><div class="wp-overview-memo-title">备忘录' + (memoEditable ? '<span>（输入即自动保存）</span>' : '') + '</div><textarea id="wpMemoPad" data-mode="' + plan.mode + '" oninput="ppMemoInput(this)"' + (memoEditable ? '' : ' readonly') + ' placeholder="' + (memoEditable ? '随手记一笔：待办提醒、临时想法、要跟进的小事…' : '（本期暂无便签）') + '">' + _h(plan.memo || '') + '</textarea></div>';
  var align = typeof _renderAnnualPriorityPanel === 'function' ? _renderAnnualPriorityPanel(plan) : '';
  var overview = plan.mode === 'quarter' && QuarterOverview.measure(plan);
  if (overview) {
    html += QuarterOverview.overview(overview) + '<div class="q5-reference">' + align + QuarterBusiness.panel(plan) +
      '<details id="q5Memo" class="q5-fold"><summary><b>备忘录</b><span>' + (plan.memo ? '有记录' : '') +
      '</span></summary>' + memo + '</details></div>';
  } else html += memo + align;
  html += _ppBuildTable(plan,overview);
  // ★ 任务协同面板（周计划同款引擎移植，Tiger 2026-12-28 方案A）
  html += _ppRenderCollabTasksSection(plan);
  if (overview) html += QuarterReview.panel(plan);
  // ★ V0.7.3m「我的团队 / 资源与风险」面板（仅年度计划、归属人有下属时渲染，Tiger 2026-12-31 定稿）
  html += _ppRenderTeamPanel(plan);
  return html;
}

// ---------- 协同引擎（移植周计划，Tiger 方案A） ----------
// 周期标识作为协同 weekId 等价物（如 Y2027Q2 / Y2027M8 / Y2027）
function _ppCollabPeriodId(plan) { return makePPId(plan.mode, plan.year, plan.quarter, plan.month); }
var _ppCollabViewState = { key: '', status: 'idle', message: '' };
var _ppCollabLoadGeneration = 0;
var _ppCollabJobs = new Map();
function _ppCollabDelta(before,plan) {
  var edited = new Set(), removed = new Set(), owner = _getWPPlanOwnerUid(plan);
  var old = (before && before.tasks) || [], period = _ppCollabPeriodId(plan);
  function relevant(t) {return t && !t.collab_from && t.task_id && t.supporters;}
  plan.tasks.filter(relevant).forEach(function (t) {
    var last = old.find(function (a) {return a.task_id === t.task_id;});
    if (!last || last.supporters !== t.supporters || JSON.stringify(_collabSnapshot(t)) !== JSON.stringify(_collabSnapshot(last))) edited.add(t.task_id);
  });
  old.filter(relevant).forEach(function (t) {
    var next = plan.tasks.find(function (a) {return a.task_id === t.task_id;});
    if (next && next.supporters === t.supporters) return;
    _parseSupporters(t.supporters).forEach(function (rec) {
      if (rec.uid && !rec.ambiguous) removed.add(_collabRequestId(owner,period,t.task_id,rec.uid));
    });
  });
  return {edited:edited,removed:removed};
}

// 协同状态徽章（待响应/已接受/已拒绝），与周计划完全同款
function _ppRenderCollabStatusCell(plan, taskIndex, rawSupporters) {
  var supporters = _getTaskSupportersForDisplay(plan, taskIndex, rawSupporters);
  if (!supporters.length) return '<span class="wp-collab-status-empty">—</span>';
  var periodId = _ppCollabPeriodId(plan), ownerUid = _getWPPlanOwnerUid(plan), task = plan.tasks && plan.tasks[taskIndex], taskId = task && task.task_id;
  var html = '<div class="wp-collab-status-list">';
  for (var i = 0; i < supporters.length; i++) {
    var s = supporters[i], rawStatus = taskId ? _collabStatusFor(ownerUid, periodId, taskId, s.uid) : 'pending';
    var st = rawStatus === 'accepted' || rawStatus === 'rejected' ? rawStatus : 'pending';
    var text = st === 'accepted' ? '已接受' : st === 'rejected' ? '已拒绝' : '待响应';
    html += '<div class="wp-collab-status-row" data-supporter-index="' + i + '" data-supporter-uid="' + _h(s.uid) + '"><span class="wp-collab-status-badge wp-collab-status--' + st + '" data-status="' + st + '" title="' + _h(s.name) + ' ' + text + '">' + text + '</span></div>';
  }
  return html + '</div>';
}

// 任务协同面板（接收方响应区），镜像周计划 _renderCollabTasksSection
function _ppRenderCollabTasksSection(plan) {
  var periodId = _ppCollabPeriodId(plan);
  var planOwnerUid = _getWPPlanOwnerUid(plan);
  var isPlanOwner = !!(currentUser && currentUser._uid && currentUser._uid === planOwnerUid);
  var cacheKey = planOwnerUid + '|' + periodId;
  var viewState = _ppCollabViewState.key === cacheKey ? _ppCollabViewState.status : 'loading';
  var collabTasks = viewState === 'ready' ? _wpCollabRequests.filter(function (r) {
    return r && r.receiver_uid === planOwnerUid && r.week_id === periodId && !r.revoked_at && r.status !== 'revoked';
  }) : [];
  var pendingCount = collabTasks.filter(function (r) { return r.status === 'pending'; }).length;
  var html = '<section id="collabTaskArea" class="wp-collab-panel" aria-label="任务协同">';
  html += '<div class="wp-collab-panel-head"><span class="wp-collab-panel-title"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>任务协同</span>';
  if (collabTasks.length) html += '<span class="wp-collab-panel-count">' + collabTasks.length + ' 项' + (pendingCount ? ' · ' + pendingCount + ' 待响应' : '') + '</span>';
  html += '</div>';
  if (viewState === 'loading') {
    html += '<div class="wp-collab-state" role="status"><span class="wp-collab-state-dot"></span>正在同步协同任务…</div>';
  } else if (viewState === 'error') {
    html += '<div class="wp-collab-state wp-collab-state--error" role="alert"><span>协同任务暂时无法加载</span><button type="button" onclick="_ppLoadCollabRequests()">重新加载</button></div>';
  } else if (!collabTasks.length) {
    html += '<div class="wp-collab-state wp-collab-state--empty"><span>暂无协同任务</span><small>同事发起的协同请求会在这里显示</small></div>';
  } else {
    html += '<div class="wp-collab-table-scroll"><table class="wp-collab-table"><thead><tr><th>序号</th><th>来自</th><th>协同工作内容</th><th>优先级</th><th>计划完成日期</th><th>协同状态</th><th>操作</th></tr></thead><tbody>';
    for (var i = 0; i < collabTasks.length; i++) {
      var ct = collabTasks[i], snapshot = ct.task_snapshot || {}, pri = snapshot.goal || '';
      var priClass = pri === '重要紧急' ? 'urgent' : pri === '重要不急' ? 'important' : pri === '日常紧急' ? 'daily-urgent' : 'routine';
      var st = ct.status || 'pending'; if (['pending', 'accepted', 'rejected'].indexOf(st) < 0) st = 'pending';
      var stText = st === 'accepted' ? '已接受' : st === 'rejected' ? '已拒绝' : '待响应';
      html += '<tr><td>' + (i + 1) + '</td><td><span class="wp-collab-owner">' + _h(ct.owner_name || '') + '</span></td><td class="wp-collab-work">' + _h(snapshot.work || '(无任务描述)') + '</td><td>' + (pri ? '<span class="wp-collab-priority wp-collab-priority--' + priClass + '">' + _h(pri) + '</span>' : '') + '</td><td class="wp-collab-date">' + _h(snapshot.plannedDate || '') + '</td><td><span class="wp-collab-status-badge wp-collab-status--' + st + '" data-status="' + st + '">' + stText + '</span></td><td><div class="wp-collab-actions">';
      if (isPlanOwner) {
        if (st === 'accepted' || st === 'rejected') html += '<button type="button" class="wp-collab-action" onclick="_collabRespond(this)" data-request-id="' + _h(ct.request_id) + '" data-request-version="' + _h(ct.updated_at || '') + '" data-status="pending">' + (st === 'accepted' ? '撤销接受' : '重新考虑') + '</button>';
        else html += '<button type="button" class="wp-collab-action wp-collab-action--accept" onclick="_collabRespond(this)" data-request-id="' + _h(ct.request_id) + '" data-request-version="' + _h(ct.updated_at || '') + '" data-status="accepted">接受</button><button type="button" class="wp-collab-action wp-collab-action--reject" onclick="_collabRespond(this)" data-request-id="' + _h(ct.request_id) + '" data-request-version="' + _h(ct.updated_at || '') + '" data-status="rejected">拒绝</button>';
      } else html += '<span class="wp-collab-readonly">审阅中</span>';
      html += '</div></td></tr>';
    }
    html += '</tbody></table></div>';
  }
  return html + '</section>';
}

// 加载协同请求（接收方 inbound + 本人发起 outbound），镜像周计划 _loadCollabRequests
async function _ppLoadCollabRequests() {
  var plan = _ppState.plan;
  var planOwnerUid = plan && _getWPPlanOwnerUid(plan);
  if (!plan || !planOwnerUid || typeof supabase === 'undefined' || !supabase || !supabase.from) return;
  var periodId = _ppCollabPeriodId(plan), gen = ++_ppCollabLoadGeneration;
  var cacheKey = planOwnerUid + '|' + periodId;
  _ppCollabViewState = { key: cacheKey, status: 'loading', message: '' };
  try {
    var inboundPromise = supabase.from(_collabTable()).select('*').eq('week_id', periodId).eq('receiver_uid', planOwnerUid).order('updated_at', { ascending: false });
    var isOwner = !!(currentUser && currentUser._uid === planOwnerUid);
    var outboundPromise = isOwner ? supabase.from(_collabTable()).select('*').eq('week_id', periodId).eq('owner_uid', planOwnerUid).order('updated_at', { ascending: false }) : Promise.resolve({ data: [], error: null });
    var responses = await Promise.all([inboundPromise, outboundPromise]);
    if (responses[0].error) throw responses[0].error;
    if (responses[1].error) throw responses[1].error;
    if (gen !== _ppCollabLoadGeneration) return;
    var unique = {};
    (responses[0].data || []).concat(responses[1].data || []).forEach(function (r) { if (r && r.request_id) unique[r.request_id] = r; });
    _wpCollabRequests = _wpCollabRequests.filter(function (r) { return !(r && r.week_id === periodId); }).concat(Object.keys(unique).map(function (k) { return unique[k]; }));
    _ppCollabViewState = { key: cacheKey, status: 'ready', message: '' };
  } catch (e) {
    _ppCollabViewState = { key: cacheKey, status: 'error', message: e && e.message };
  }
  // 编辑中的单元格不被协同回调重绘销毁（与周计划 deferred render 同意图）
  if (_ppState.plan === plan && !_ppState.editCell) ppRenderView();
}

// 发起方同步：按协同人生成/更新/撤回协同请求，镜像周计划 _syncCollabTasks
async function _ppSyncCollabTasks(plan,delta) {
  if (!plan || !Array.isArray(plan.tasks) || typeof supabase === 'undefined' || !supabase || !supabase.from) return;
  var ownerUid = _getWPPlanOwnerUid(plan);
  if (!ownerUid || !currentUser || currentUser._uid !== ownerUid || plan.name !== _ppUserName()) return;
  var fromName = plan.name || '';
  var periodId = _ppCollabPeriodId(plan), now = _collabNow(), ownerDept = (currentUser && currentUser._dept) || plan.dept || '';
  _ensureCollabTaskIds(plan);
  var desired = {}, prepared = [], unresolved = [];
  for (var i = 0; i < plan.tasks.length; i++) {
    var task = plan.tasks[i];
    if (!task || task.collab_from || !task.supporters) continue;
    var supporters = _parseSupporters(task.supporters);
    for (var j = 0; j < supporters.length; j++) {
      var receiver = supporters[j];
      if (!receiver.uid || receiver.ambiguous) { unresolved.push(receiver.name || '未命名'); continue; }
      if (receiver.uid === ownerUid) continue;
      var requestId = _collabRequestId(ownerUid, periodId, task.task_id, receiver.uid);
      desired[requestId] = true;
      prepared.push({ requestId: requestId, task: task, receiver: receiver });
    }
  }
  if (unresolved.length) {
    var uniqueUnresolved = unresolved.filter(function (name, index, list) { return list.indexOf(name) === index; });
    var validationError = new Error('无法发起协同：「' + uniqueUnresolved.join('、') + '」没有可用账号或存在重名，请重新选择协同人');
    validationError.code = 'COLLAB_INVALID_SUPPORTER';
    throw validationError;
  }
  var job = _ppCollabJobs.get(ownerUid+'|'+periodId);
  if (!delta && job) delta=job.delta;
  var existingResp = await supabase.from(_collabTable()).select('*').eq('owner_uid', ownerUid).eq('week_id', periodId);
  if (existingResp.error) throw existingResp.error;
  if (!currentUser || ownerUid !== currentUser._uid) return;
  var existing = {};
  for (var e = 0; e < (existingResp.data || []).length; e++) existing[existingResp.data[e].request_id] = existingResp.data[e];
  var newRows = [], updateRows = [];
  for (var p = 0; p < prepared.length; p++) {
    var item = prepared[p], task2 = item.task, receiver2 = item.receiver, old = existing[item.requestId];
    if (delta && !delta.edited.has(task2.task_id)) continue;
    var version = now, oldVersionMs = old && Date.parse(old.updated_at);
    if (old && old.updated_at && !isNaN(oldVersionMs) && Date.parse(version) <= oldVersionMs) version = new Date(oldVersionMs + 1).toISOString();
    var base = { request_id: item.requestId, owner_uid: ownerUid, owner_name: fromName, owner_dept: ownerDept, receiver_uid: receiver2.uid, receiver_name: receiver2.name || '', week_id: periodId, owner_task_id: task2.task_id, task_snapshot: _collabSnapshot(task2), revoked_at: null, updated_at: version };
    if (!old) { newRows.push(Object.assign({}, base, { status: 'pending', responded_at: null, created_at: now })); continue; }
    var reactivated = !!(old.revoked_at || old.status === 'revoked'), contentChanged = _collabSnapshotDiffers(old, task2);
    var metaChanged = old.owner_name !== fromName || old.owner_dept !== ownerDept || old.receiver_name !== (receiver2.name || '');
    if (!reactivated && !contentChanged && !metaChanged) continue;
    var row = Object.assign({}, base, { created_at: old.created_at || now });
    if (reactivated || contentChanged) { row.status = 'pending'; row.responded_at = null; }
    updateRows.push(row);
  }
  var batches = [newRows, updateRows];
  for (var b = 0; b < batches.length; b++) {
    if (!batches[b].length) continue;
    var upsert = await supabase.from(_collabTable()).upsert(batches[b], { onConflict: 'request_id' });
    if (upsert.error) throw upsert.error;
  }
  var revokeIds = [];
  for (var key in existing) { if (delta && delta.removed.has(key) && !desired[key] && !existing[key].revoked_at) revokeIds.push(key); }
  if (revokeIds.length) {
    var revoked = await supabase.from(_collabTable()).update({ status: 'revoked', revoked_at: now, updated_at: now }).in('request_id', revokeIds);
    if (revoked.error) throw revoked.error;
  }
  await _ppLoadCollabRequests();
}

// 同一人的不同周期独立排队。只撤回本机明确移除的关联，不按缺失行推断删除。
function _ppQueueCollabSync(plan,delta) {
  var owner=_getWPPlanOwnerUid(plan), key=owner+'|'+_ppCollabPeriodId(plan);
  var job=_ppCollabJobs.get(key);
  if (job) {
    clearTimeout(job.timer);
    job.delta.edited.forEach(function (id) {delta.edited.add(id);});
    job.delta.removed.forEach(function (id) {delta.removed.add(id);});
  }
  var snapshot=JSON.parse(JSON.stringify(plan));
  job={delta:delta};
  _ppCollabJobs.set(key,job);
  job.timer=setTimeout(function () {
    _ppCollabJobs.delete(key);
    if (!currentUser || owner!==currentUser._uid) return;
    _ppSyncCollabTasks(snapshot,delta).catch(function (e) {
      if (typeof showToast === 'function') showToast(e && e.code==='COLLAB_INVALID_SUPPORTER' ? e.message : '协同未同步，请检查网络后重试');
    });
  },600);
}

// ---------- 表格 ----------
function _ppTaskScore(t) {
  if (t.score !== undefined && t.score !== '' && t.score !== null) return String(t.score);
  return '—';
}
function _ppCollabText(t) {
  if (!t.supporters || !String(t.supporters).trim()) return '—';
  return '协同中';
}
// ★ V0.7.3j 年度优先级：新四类值（高/中/低/待定）按色阶映射既有 pri-* 样式；旧值（重要紧急等）兼容显示
function _ppYearGoalClass(raw) {
  if (raw === '高') return 'pri-urgent';
  if (raw === '中') return 'pri-important';
  if (raw === '低') return 'pri-daily-urgent';
  if (raw === '待定') return 'pri-daily-routine';
  if (raw === '重要紧急') return 'pri-urgent';
  if (raw === '重要不急') return 'pri-important';
  if (raw === '日常紧急') return 'pri-daily-urgent';
  if (raw === '日常事项') return 'pri-daily-routine';
  return '';
}
function _ppRenderYearGoalValue(raw) {
  if (!raw) return '';
  var cls = _ppYearGoalClass(raw) || 'pri-daily-routine';
  return '<span class="wp-priority-tag ' + cls + '"><span class="wp-priority-dot" aria-hidden="true"></span>' + _h(raw) + '</span>';
}
function _ppBuildTable(plan,summary) {
  var carried = [], fresh = [];
  for (var j = 0; j < plan.tasks.length; j++) {
    if (plan.tasks[j].carriedFrom) carried.push(j); else fresh.push(j);
  }
  var prevLabel = _ppPrevPeriodLabel(plan.mode);
  var curLabel = plan.mode === 'year' ? '本年' : plan.mode === 'quarter' ? '本季' : '本月';
  var lockAll = _ppEditingLocked(plan);
  var bossCanEdit = !_ppState.viewingShared && (isMySubordinate(plan.name) || !_ppState.viewingSub);
  // ★ Tiger 2026-12-31 V0.7.3k：年度表单列序定版——
  // 序号/状态/重点工作/优先级(高中低待定)/关联经营指标/预期成果及完成标准/开始时间/计划完成时间/协同人/协同状态/上级建议与反馈/当前进度（共12列，目标关联类型已删）。
  // 季度/月度保持原列结构（启动日/交付日/剩余日/实际完成日/积分/上级支持与反馈）不变。
  var _isYearMode = plan.mode === 'year';
  var isQ = plan.mode === 'quarter';
  var overview = isQ && (summary || QuarterOverview.measure(plan));
  var filtering = isQ && overview.filter !== 'all';
  // 过滤后仍沿用完整表格的序号，转入任务在前。
  var originalOrder = filtering && carried.concat(fresh);
  if (filtering) {
    var matches = function (idx) { return overview.rows[idx] && overview.rows[idx][overview.filter]; };
    carried = carried.filter(matches);
    fresh = fresh.filter(matches);
  }
  var qCols = isQ && _ppQuarterColumns(plan);
  var qSources = isQ && _ppQuarterSources(plan);
  var monthEntries = isQ && (_ppQuarterView === 'months' || _ppQuarterView === 'results') && QuarterMonths.snapshot(plan);
  var inlineMonths = isQ && _ppQuarterView === 'results' && monthEntries.length;
  var _colCount = isQ ? qCols.length : _isYearMode ? 12 : 13;
  var _colgroupYear = '<colgroup><col style="width:56px"><col style="width:90px"><col style="width:180px"><col style="width:80px"><col style="width:120px"><col style="width:180px"><col style="width:115px"><col style="width:115px"><col style="width:72px"><col style="width:90px"><col style="width:150px"><col style="width:150px"></colgroup>';
  var _colgroupOther = '<colgroup><col style="width:56px"><col style="width:90px"><col style="width:180px"><col style="width:80px"><col style="width:115px"><col style="width:115px"><col style="width:80px"><col style="width:115px"><col style="width:48px"><col style="width:72px"><col style="width:90px"><col style="width:90px"><col style="width:150px"></colgroup>';
  var html = '<div class="wp-table-x-scroll"><div class="wp-table-area"><div class="wp-table-wrap"><table class="wp-table wp-main-table pp-table">' + (_isYearMode ? _colgroupYear : _colgroupOther) + '<thead><tr>';
  var _workColLabel = plan.mode === 'month' ? '关键事项' : '重点工作';
  html += '<th class="col-num"></th><th class="col-status">状态</th>' +
    (_isYearMode
      ? '<th class="col-work">' + _workColLabel + '</th><th class="col-goal">优先级</th><th class="col-bizmetric">关联经营指标</th><th class="col-expect">预期成果及完成标准</th><th class="col-hours">开始时间</th><th class="col-hours">计划完成时间</th><th class="col-supporters">协同人</th><th class="col-collab-status">协同状态</th><th class="col-remarks">上级建议与反馈</th><th class="col-progress">当前进度</th>'
      : '<th class="col-work">' + _workColLabel + '</th><th class="col-goal">优先级</th><th class="col-hours">启动日</th><th class="col-hours">交付日</th><th class="col-remaining" style="min-width:80px">剩余日</th><th class="col-hours">实际完成日</th>' +
        '<th class="col-score">积分</th><th class="col-supporters">协同人</th><th class="col-collab-status">协同状态</th><th class="col-remarks">所需支持</th><th class="col-boss" style="white-space:normal;overflow:visible">上级支持与反馈</th>');
  if (isQ) {
    var width = qCols.reduce(function (sum, c) { return sum + c[1]; }, 0);
    html = _ppQuarterHead(plan) +
      (_ppQuarterView === 'indicators' ? QuarterIndicators.status(plan) : '') + '<div class="wp-table-x-scroll pp-q-scroll"><div class="wp-table-area"><div class="wp-table-wrap">' +
      '<table class="wp-table wp-main-table pp-table pp-q-table" style="min-width:' + width + 'px"><colgroup>' +
      qCols.map(function (c) { return '<col style="width:' + (100 * c[1] / width) + '%">'; }).join('') + '</colgroup><thead><tr>' +
      qCols.map(function (c) {
        var help = c[0] === '季度预期成果及验收标准' ?
          '<button class="q5-example" type="button" title="查看验收标准示例" aria-label="查看验收标准示例" onclick="QuarterPage.examples()">?</button>' : '';
        return '<th scope="col">' + c[0] + help + '</th>';
      }).join('');
  }
  html += '</tr></thead><tbody>';
  var seq = 0;
  var rowRender = function (jj, isCarried) {
    var tt = plan.tasks[jj];
    var editable = !lockAll && !_ppState.viewingShared && !_ppState.viewingSub;
    var edCls = editable ? ' editable' : '';
    var edClick = editable ? ' onclick="ppStartEditCell(this)"' : '';
    var cf = tt.carriedFrom;
    var cfText = '';
    if (isCarried && cf) {
      if (cf.quarter) cfText = '来源 ' + cf.year + '年第' + cf.quarter + '季度';
      else if (cf.month) cfText = '来源 ' + cf.year + '年' + cf.month + '月';
      else cfText = '来源 ' + cf.year + '年';
    }
    var workTitle = inlineMonths && QuarterPage.title(tt,jj,editable);
    var cfTag = cfText ? '<div style="font-size:9px;color:#6b7280;background:#F1F4F9;padding:1px 6px;border-radius:2px;display:inline-block;margin-top:2px">' + cfText + '</div>' : '';
    if (isQ) cfTag += QuarterOverview.flags(overview.rows[jj]);
    if (plan.mode === 'month' && tt.quarterSource) cfTag += QuarterMonths.returnButton(plan,tt);
    var r = '<tr' + (isCarried ? ' style="background:#FFFDF5"' : '') + ' data-task-idx="' + jj + '">';
    r += '<td class="col-num" style="text-align:center">' + (filtering ? originalOrder.indexOf(jj) + 1 : ++seq) + '<span class="pp-row-ops">' + (!filtering && editable ? '<svg onclick="ppInsertRow(' + jj + ')" title="在下方插入行" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>' : '') + (editable && !isCarried && plan.tasks.length > 1 ? '<svg onclick="ppDeleteRow(' + jj + ')" title="删除本行" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M5 12h14"/></svg>' : '') + '</span></td>';
    r += '<td class="' + edCls + ' col-status" data-field="tasks.' + jj + '.status" data-type="select" data-opts="' + _PP_STATUS_OPTIONS.join(',') + '"' + edClick + '>' + (tt.status ? _renderStatusDot(tt.status) : '<span style="color:var(--placeholder);font-style:normal">选择</span>') + '</td>';
    r += '<td class="' + edCls + ' col-work" data-field="tasks.' + jj + '.work" data-type="textarea"' + edClick + '>' + (workTitle || (tt.work ? _h(tt.work) : '<span style="color:var(--placeholder);font-style:normal">点击填写</span>')) + cfTag + '</td>';
    var goalRaw = tt.goal || '';
    if (isQ) {
      var canReview = !!_ppState.viewingSub && bossCanEdit && !plan.bossEvaluated;
      return r + _ppQuarterCells(plan, jj, qSources, editable, canReview, overview.rows[jj], monthEntries) + '</tr>' +
        (workTitle ? QuarterPage.sub(plan,jj,monthEntries,editable,_colCount) : '');
    }
    if (_isYearMode) {
      // ★ V0.7.3k 年度列序：优先级(高/中/低/待定) → 关联经营指标 → 预期成果及完成标准 → 开始/计划完成时间 → 协同 → 上级建议与反馈 → 当前进度
      var goalPriClassY = _ppYearGoalClass(goalRaw);
      r += '<td class="' + edCls + ' col-goal ' + goalPriClassY + '" data-field="tasks.' + jj + '.goal" data-type="select" data-opts="' + _PP_YEAR_GOAL_OPTIONS.join(',') + '"' + edClick + '>' + (goalRaw ? _ppRenderYearGoalValue(goalRaw) : '<span style="color:var(--placeholder);font-style:normal">选择</span>') + '</td>';
      var bmRaw = tt.bizMetric || '';
      r += '<td class="' + edCls + ' col-bizmetric" data-field="tasks.' + jj + '.bizMetric" data-type="select" data-opts="' + _PP_YEAR_BIZ_METRIC_OPTIONS.join(',') + '"' + edClick + '>' + (bmRaw ? _h(bmRaw) : '<span style="color:var(--placeholder);font-style:normal">选择</span>') + '</td>';
      r += '<td class="' + edCls + ' col-expect" data-field="tasks.' + jj + '.expectResult" data-type="textarea"' + edClick + '>' + (tt.expectResult ? _h(tt.expectResult) : '<span style="color:var(--placeholder);font-style:normal">点击填写</span>') + '</td>';
      r += '<td class="' + edCls + ' col-hours" data-field="tasks.' + jj + '.startDate" data-type="date"' + edClick + '>' + (tt.startDate ? _h(tt.startDate) : '<span style="color:var(--placeholder);font-style:normal">点击选择日期</span>') + '</td>';
      r += '<td class="' + edCls + ' col-hours" data-field="tasks.' + jj + '.plannedDate" data-type="date"' + edClick + '>' + (tt.plannedDate ? _h(tt.plannedDate) : '<span style="color:var(--placeholder);font-style:normal">点击选择日期</span>') + '</td>';
      r += '<td class="' + edCls + ' col-supporters" data-field="tasks.' + jj + '.supporters" data-type="supporters"' + edClick + '>' + _renderSupportersCell(plan, jj, tt.supporters) + '</td>';
      r += '<td class="col-collab-status">' + _ppRenderCollabStatusCell(plan, jj, tt.supporters) + '</td>';
      r += '<td class="' + edCls + ' col-remarks" data-field="tasks.' + jj + '.remarks" data-type="textarea"' + edClick + '>' + (tt.remarks ? _h(tt.remarks) : '<span style="color:var(--placeholder);font-style:normal">上级建议与反馈</span>') + '</td>';
      r += '<td class="' + edCls + ' col-progress" data-field="tasks.' + jj + '.progressText" data-type="textarea"' + edClick + '>' + (tt.progressText ? _h(tt.progressText) : '<span style="color:var(--placeholder);font-style:normal">点击填写</span>') + '</td>';
    } else {
      var goalPriClass = goalRaw === '重要紧急' ? 'pri-urgent' : goalRaw === '重要不急' ? 'pri-important' : goalRaw === '日常紧急' ? 'pri-daily-urgent' : goalRaw === '日常事项' ? 'pri-daily-routine' : '';
      r += '<td class="' + edCls + ' col-goal ' + goalPriClass + '" data-field="tasks.' + jj + '.goal" data-type="select" data-opts="' + _PP_GOAL_OPTIONS.join(',') + '"' + edClick + '>' + (goalRaw ? _renderWPPriorityValue(goalRaw, goalRaw) : '<span style="color:var(--placeholder);font-style:normal">选择</span>') + '</td>';
      r += '<td class="' + edCls + ' col-hours" data-field="tasks.' + jj + '.startDate" data-type="date"' + edClick + '>' + (tt.startDate ? _h(tt.startDate) : '<span style="color:var(--placeholder);font-style:normal">点击选择日期</span>') + '</td>';
      r += '<td class="' + edCls + ' col-hours" data-field="tasks.' + jj + '.plannedDate" data-type="date"' + edClick + '>' + (tt.plannedDate ? _h(tt.plannedDate) : '<span style="color:var(--placeholder);font-style:normal">点击选择日期</span>') + '</td>';
      r += '<td class="col-remaining" style="text-align:center;font-size:12px">' + _calcRemainingDays(tt.plannedDate || '', tt.actualDate || '') + '</td>';
      r += '<td class="' + edCls + ' col-hours" data-field="tasks.' + jj + '.actualDate" data-type="date"' + edClick + '>' + (tt.actualDate ? _h(tt.actualDate) : '<span style="color:var(--placeholder);font-style:normal">点击选择日期</span>') + '</td>';
      r += _renderTaskScoreCell(plan, jj);
      r += '<td class="' + edCls + ' col-supporters" data-field="tasks.' + jj + '.supporters" data-type="supporters"' + edClick + '>' + _renderSupportersCell(plan, jj, tt.supporters) + '</td>';
      r += '<td class="col-collab-status">' + _ppRenderCollabStatusCell(plan, jj, tt.supporters) + '</td>';
      r += '<td class="' + edCls + ' col-remarks" data-field="tasks.' + jj + '.remarks" data-type="textarea"' + edClick + '>' + (tt.remarks ? _h(tt.remarks) : '<span style="color:var(--placeholder);font-style:normal">所需支持</span>') + '</td>';
      var bossEditable = bossCanEdit && !lockAll;
      r += '<td class="col-boss' + (bossEditable ? ' editable' : '') + '"' + (bossEditable ? ' data-field="tasks.' + jj + '.bossFeedback" data-type="textarea" onclick="ppStartEditCell(this)"' : '') + '>' + (tt.bossFeedback ? _h(tt.bossFeedback) : '<span style="color:var(--placeholder);font-style:normal">上级建议</span>') + '</td>';
    }
    r += '</tr>';
    return r;
  };
  if (carried.length > 0) {
    html += '<tr class="wp-section-header" style="background:#FAFCFD"><td colspan="' + _colCount + '" style="padding:8px 12px;background:#FAFCFD;font-size:12px;font-weight:500;color:#6E8CA0;border-bottom:1px solid #E5EDF2">' + prevLabel + '转入（' + carried.length + '项）</td></tr>';
    for (var ci = 0; ci < carried.length; ci++) html += rowRender(carried[ci], true);
  }
  // ★ Tiger 2026-12-31 V0.7.3k：删除「本年/本季/本月新增（N项）」分组行——任务直接连续排布，更简洁
  for (var ni = 0; ni < fresh.length; ni++) html += rowRender(fresh[ni], false);
  if (filtering && !carried.length && !fresh.length) {
    html += '<tr class="qo-no-results"><td colspan="' + _colCount + '">当前筛选下暂无工作</td></tr>';
  }
  // 筛选中不显示新增入口，避免插入行后空白任务被隐藏。
  if (!filtering && !lockAll && !_ppState.viewingShared && !_ppState.viewingSub) {
    html += '<tr class="pp-blank-row" style="cursor:pointer" onclick="ppInsertRow(' + (plan.tasks.length - 1) + ')"><td class="col-num" style="text-align:center;color:#9ca3af">+</td><td colspan="' + (_colCount - 1) + '" style="color:#9ca3af;font-size:12px;font-style:normal">点击添加一行…</td></tr>';
  }
  html += '</tbody></table></div></div></div>';
  return html;
}

// ---------- 行操作 ----------
function ppInsertRow(afterIdx) {
  var plan = _ppState.plan; if (!plan) return;
  if (plan.tasks.length >= 15) { if (typeof showToast === 'function') showToast('⚠️ 最多15项工作任务'); return; }
  plan.tasks.splice(afterIdx + 1, 0, _ppBlankTask(0));
  if (plan.mode === 'quarter') Object.assign(plan.tasks[afterIdx + 1], _ppQuarterDates(plan.year, plan.quarter));
  for (var i = 0; i < plan.tasks.length; i++) plan.tasks[i].seq = i + 1;
  if (!savePPPlan(plan)) return;
  ppRenderView();
  if (typeof showToast === 'function') showToast('✅ 已添加新行');
}
async function ppDeleteRow(idx) {
  var plan = _ppState.plan; if (!plan) return;
  if (plan.tasks.length <= 1) { if (typeof showToast === 'function') showToast('⚠️ 至少保留一行工作计划'); return; }
  var t = plan.tasks[idx];
  if (!t) return;
  if (t.carriedFrom) { if (typeof showToast === 'function') showToast('⚠️ ' + _ppPrevPeriodLabel(plan.mode) + '转入任务不可删除'); return; }
  var label = (t.work || '第' + (idx + 1) + '项').substring(0, 20);
  var ok = await _showConfirm('确定要删除「' + label + '」吗？\n\n此操作不可恢复\n\n—\n\nDelete "' + label + '"? This cannot be undone.', '注意 / Attention');
  if (!ok) return;
  plan.tasks.splice(idx, 1);
  for (var i = 0; i < plan.tasks.length; i++) plan.tasks[i].seq = i + 1;
  if (!savePPPlan(plan)) return;
  ppRenderView();
}

// ---------- 单元格编辑引擎（周期计划自带，不触碰 mbo.js 编辑路径） ----------
function _ppEditingLocked(plan) {
  return !!(plan && plan.summarySubmittedAt) || !!(plan && plan.bossEvaluated && !_ppState.viewingSub);
}
function _ppSetField(plan, field, val) {
  var parts = field.split('.');
  if (parts[0] === 'tasks') {
    var idx = parseInt(parts[1], 10);
    if (plan.tasks[idx]) plan.tasks[idx][parts[2]] = val;
  } else {
    plan[field] = val;
  }
}
// ★ Tiger 2026-12-31 V0.7.3k：自定义单元格下拉面板（替代原生 select 弹窗）——
// 浅色高透明毛玻璃底、左右边缘与触发单元格严格对齐（width=cellRect.width + box-sizing:border-box，
// 遵循下拉面板对齐强制规则）；V0.7.3l 起默认在单元格下方展开（底部空间不足才向上翻）；勾选标记用线性 SVG 图标。
var _ppSelectPanelCtl = null;
function _ppCloseSelectPanel(commit) {
  if (!_ppSelectPanelCtl) return;
  var ctl = _ppSelectPanelCtl;
  _ppSelectPanelCtl = null;
  document.removeEventListener('mousedown', ctl.onDocDown, true);
  document.removeEventListener('keydown', ctl.onKey, true);
  window.removeEventListener('resize', ctl.onWin);
  if (ctl.onScroll) window.removeEventListener('scroll', ctl.onScroll, true);
  if (ctl.panel.parentNode) ctl.panel.parentNode.removeChild(ctl.panel);
  if (!commit) {
    // 取消语义：恢复单元格原始展示，不落值
    ctl.cell.classList.remove('editing');
    _ppState.editCell = null;
    setTimeout(function () { if (!_ppState.editCell) ppRenderView(); }, 0);
  }
}
function _ppOpenSelectPanel(cell, input, curVal) {
  var annual = cell.classList.contains('pp-q-annual');
  var sources = annual ? _ppQuarterSources(_ppState.plan) : [];
  var row = annual && _ppState.plan.tasks[Number(cell.dataset.field.split('.')[1])];
  var associated = row && _ppQuarterSource(row, sources);
  var opts = (cell.dataset.opts || '').split(',');
  // 单元格内保持当前值可见（编辑态）
  var disp = document.createElement('div');
  disp.style.cssText = 'font-size:12px;color:#1f2937;padding:2px 0';
  disp.textContent = (associated && associated.work) || curVal || '—';
  cell.appendChild(disp);
  var panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;z-index:99999;box-sizing:border-box;background:rgba(255,255,255,.4);backdrop-filter:blur(18px) saturate(1.25);-webkit-backdrop-filter:blur(18px) saturate(1.25);border:1px solid rgba(209,213,219,.95);border-radius:4px;box-shadow:0 6px 20px rgba(23,50,77,.14);max-height:216px;overflow-y:auto;padding:4px 0;font-size:12px;line-height:1';
  var checkSvg = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;margin-right:6px"><path d="M20 6L9 17l-5-5"/></svg>';
  function onDocDown(e) {
    if (panel.contains(e.target) || cell.contains(e.target)) return;
    _ppCloseSelectPanel(false);
  }
  function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); _ppCloseSelectPanel(false); } }
  function onWin() { _ppCloseSelectPanel(false); }
  // ★ V0.7.3w：页面滚动时关闭弹层（fixed 定位脱离锚点的修复；面板自身滚动除外）
  function onScroll(e) { if (e && e.target && panel.contains(e.target)) return; _ppCloseSelectPanel(false); }
  function addItem(val, label, source) {
    var item = document.createElement('div');
    var sel = annual ? (source ? associated === source : !curVal) : val === curVal;
    item.style.cssText = 'padding:7px 10px;cursor:pointer;color:' + (sel ? '#1B6EC4' : '#374151') + ';font-weight:' + (sel ? '600' : '400') + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
    item.innerHTML = (sel ? checkSvg : '<span style="display:inline-block;width:12px;margin-right:6px"></span>') + _h(label);
    if (annual) {
      item.style.whiteSpace = 'normal';
      item.style.lineHeight = '1.5';
      item.style.overflowWrap = 'anywhere';
      if (source && source.expectResult) item.title = source.expectResult;
    }
    item.onmouseover = function () { item.style.background = 'rgba(232,240,254,.85)'; };
    item.onmouseout = function () { item.style.background = 'transparent'; };
    item.onmousedown = function (e) {
      e.preventDefault(); e.stopPropagation();
      input.value = val;
      if (annual) input.dataset.annualId = (source && source.task_id) || '';
      _ppCloseSelectPanel(true);
      ppCommitEditCell(input);
    };
    panel.appendChild(item);
  }
  if (annual) {
    addItem('', curVal ? '取消关联' : '不关联年度工作');
    sources.forEach(function (source) { addItem(source.work, source.work, source); });
    if (!sources.length) {
      var hint = document.createElement('div');
      hint.style.cssText = 'padding:6px 10px;line-height:1.5;color:#6e8295';
      hint.textContent = '该年度暂无重点工作，可先填写季度目标。';
      panel.appendChild(hint);
    }
  } else {
    addItem('', '—');
    for (var i = 0; i < opts.length; i++) addItem(opts[i], opts[i]);
  }
  panel.style.width = cell.getBoundingClientRect().width + 'px';
  document.body.appendChild(panel);
  // ★ V0.7.3l：定位左右与单元格对齐，默认在单元格下方展开，底部空间不足才向上翻
  var rect = cell.getBoundingClientRect();
  var ph = Math.min(panel.offsetHeight || 216, 216);
  var topDown = rect.bottom + 2;
  var topUp = rect.top - ph - 2;
  var fitsDown = (topDown + ph) <= (window.innerHeight - 4);
  panel.style.left = rect.left + 'px';
  panel.style.width = rect.width + 'px';
  panel.style.top = ((fitsDown || topUp < 4) ? topDown : topUp) + 'px';
  setTimeout(function () {
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onWin);
    window.addEventListener('scroll', onScroll, true);
  }, 0);
  _ppSelectPanelCtl = { panel: panel, cell: cell, onDocDown: onDocDown, onKey: onKey, onWin: onWin, onScroll: onScroll };
}
function ppStartEditCell(cell) {
  var plan = _ppState.plan; if (!plan) return;
  cell._editingPlan = plan;
  var isQReview = plan.mode === 'quarter' && _ppState.viewingSub && !plan.bossEvaluated &&
    isMySubordinate(plan.name) && /\.bossFeedback$/.test(cell.dataset.field);
  if (_ppEditingLocked(plan) && !isQReview) { _showAlert('本期小结已提交，如需修改请先撤回提交小结。', '提示', 2000); return; }
  if (_ppState.editCell && _ppState.editCell !== cell) ppCommitEditCell();
  if (cell.classList.contains('editing')) return;
  var field = cell.dataset.field, type = cell.dataset.type || 'text';
  var parts = field.split('.');
  var curVal = '';
  if (parts[0] === 'tasks') { var idx = parseInt(parts[1], 10); curVal = plan.tasks[idx] ? (plan.tasks[idx][parts[2]] || '') : ''; }
  else curVal = plan[field] || '';
  if (plan.mode === 'quarter' && parts[2] === 'goal') curVal = _ppNormalizeYearGoal(curVal);
  cell.classList.add('editing');
  _ppState.editCell = cell;
  var input;
  if (type === 'textarea') {
    input = document.createElement('textarea');
    input.value = curVal; input.rows = 2;
  } else if (type === 'select') {
    // ★ V0.7.3k：原生 select 弹窗无法定制样式，改用隐藏 input + 自定义毛玻璃面板（见 _ppOpenSelectPanel）
    input = document.createElement('input');
    input.type = 'hidden';
    input.value = curVal;
  } else if (type === 'date') {
    input = document.createElement('input'); input.type = 'date'; input.value = curVal;
  } else {
    input = document.createElement('input'); input.type = 'text'; input.value = curVal;
  }
  input.style.width = '100%';
  cell.innerHTML = '';
  cell.appendChild(input);
  input.focus();
  // ★ 协同人 chips 编辑器（移植周计划，Tiger 方案A）
  if (type === 'supporters') {
    cell.innerHTML = '<div class="supporter-chip-editor" style="display:flex;flex-wrap:wrap;gap:3px;align-items:center;min-width:0;padding:2px 0"></div>';
    var editor = cell.querySelector('.supporter-chip-editor');
    var names = curVal ? curVal.split(/[,，;；]/).filter(function (x) { return x.trim(); }) : [];
    var seen = {};
    for (var nx = 0; nx < names.length; nx++) {
      var nm = names[nx].trim();
      if (nm && !seen[nm]) {
        seen[nm] = true;
        var chip = document.createElement('span');
        chip.className = 'supporter-chip';
        chip.style.cssText = 'display:inline-flex;align-items:center;background:#E8F0FE;color:#1B6EC4;font-size:11px;font-weight:500;padding:2px 6px;border-radius:4px;gap:4px;white-space:nowrap';
        chip.innerHTML = '<span>' + _h(nm) + '</span><span class="chip-x" style="cursor:pointer;opacity:.6;font-size:13px;line-height:1" onclick="this.parentNode.remove()">&times;</span>';
        editor.appendChild(chip);
      }
    }
    var inp = document.createElement('input');
    inp.type = 'text';
    inp.setAttribute('autocomplete', 'off');
    inp.style.cssText = 'flex:1;min-width:40px;border:none;outline:none;font-size:12px;padding:2px 0;background:transparent';
    inp.placeholder = '输入姓名后回车';
    var dropdown = document.createElement('div');
    dropdown.style.cssText = 'display:none;position:fixed;z-index:99999;background:rgba(255,255,255,.8);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid #d1d5db;border-radius:4px;box-shadow:0 4px 12px rgba(0,0,0,.12);max-height:200px;overflow-y:auto;min-width:160px;font-size:12px;line-height:1';
    document.body.appendChild(dropdown);
    function positionPpDropdown() {
      var cellRect = cell.getBoundingClientRect();
      dropdown.style.left = cellRect.left + 'px';
      dropdown.style.top = (cellRect.bottom + 2) + 'px';
      dropdown.style.minWidth = cellRect.width + 'px';
    }
    function createPpChipFromInput(inputEl, forcedVal) {
      var v = (forcedVal !== undefined ? forcedVal : inputEl.value).trim();
      if (!v) return;
      var accounts = _supporterAccountsByName(v);
      if (!accounts.length) { if (typeof showToast === 'function') showToast('该员工暂无可用账号，无法发起协同'); inputEl.value = ''; return; }
      if (accounts.length > 1) { if (typeof showToast === 'function') showToast('检测到重名账号，请先由管理员区分账号姓名后再发起协同'); inputEl.value = ''; return; }
      if (editor.querySelectorAll('.supporter-chip').length >= 2) { if (typeof showToast === 'function') showToast('最多只能设定 2 名协同人'); inputEl.value = ''; return; }
      var chip2 = document.createElement('span');
      chip2.className = 'supporter-chip';
      chip2.style.cssText = 'display:inline-flex;align-items:center;background:#E8F0FE;color:#1B6EC4;font-size:11px;font-weight:500;padding:2px 6px;border-radius:4px;gap:4px;white-space:nowrap';
      chip2.innerHTML = '<span>' + _h(v) + '</span><span class="chip-x" style="cursor:pointer;opacity:.6;font-size:13px;line-height:1" onclick="this.parentNode.remove()">&times;</span>';
      editor.insertBefore(chip2, inputEl);
      inputEl.value = '';
      if (forcedVal !== undefined) inputEl.focus();
    }
    function showPpDropdown(q) {
      dropdown.innerHTML = '';
      var pool = (typeof allEmployees !== 'undefined' && allEmployees && allEmployees.length > 0) ? allEmployees : (typeof _getEmpDB === 'function' ? _getEmpDB() : []);
      var hits = [];
      for (var i = 0; i < pool.length; i++) {
        var e = pool[i];
        if (!e || !e.name || _supporterAccountsByName(e.name).length !== 1) continue;
        if (!q || e.name.indexOf(q) >= 0) {
          var dup = false;
          for (var j = 0; j < hits.length; j++) if (hits[j].name === e.name) { dup = true; break; }
          if (!dup) hits.push(e);
        }
      }
      if (hits.length === 0) { dropdown.style.display = 'none'; return; }
      for (var k = 0; k < Math.min(hits.length, 8); k++) {
        (function (emp) {
          var item = document.createElement('div');
          item.style.cssText = 'padding:5px 10px;cursor:pointer;font-size:12px;color:#1f2937;line-height:1;white-space:nowrap';
          item.textContent = emp.name;
          item.onmouseover = function () { item.style.background = 'rgba(232,240,254,.9)'; };
          item.onmouseout = function () { item.style.background = 'transparent'; };
          item.onmousedown = function (e) {
            e.preventDefault(); e.stopPropagation();
            createPpChipFromInput(inp, emp.name);
            dropdown.style.display = 'none';
          };
          dropdown.appendChild(item);
        })(hits[k]);
      }
      positionPpDropdown();
      dropdown.style.display = 'block';
    }
    inp.addEventListener('focus', function () { if (inp.value) showPpDropdown(inp.value); });
    inp.addEventListener('input', function () { showPpDropdown(inp.value); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
        e.preventDefault();
        createPpChipFromInput(inp);
        dropdown.style.display = 'none';
      } else if (e.key === 'Escape') {
        dropdown.style.display = 'none';
      }
    });
    inp.addEventListener('blur', function () {
      setTimeout(function () {
        dropdown.style.display = 'none';
        if (dropdown.parentNode) dropdown.parentNode.removeChild(dropdown);
        ppCommitEditCell(inp);
      }, 200);
    });
    editor.appendChild(inp);
    input = inp;
    // 协同人编辑器自管提交时机（blur 延迟 200ms），不走通用 handler
    return;
  }
  // ★ V0.7.3k：下拉类单元格打开自定义面板，提交时机=点选项，不走通用 blur/onchange handler
  if (type === 'select') {
    _ppOpenSelectPanel(cell, input, curVal);
    return;
  }
  input.onblur = function () { ppCommitEditCell(input); };
  input.onkeydown = function (e) { if (e.key === 'Enter' && type !== 'textarea') { e.preventDefault(); ppCommitEditCell(input); } else if (e.key === 'Escape') { cell.classList.remove('editing'); _ppState.editCell = null; ppRenderView(); } };
}
async function ppCommitEditCell(el) {
  var cell = el ? el.closest('td.editing') : _ppState.editCell;
  if (!cell) return;
  var plan = _ppState.plan; if (!plan) return;
  if (cell._editingPlan && cell._editingPlan !== plan) {
    if (_ppState.editCell === cell) _ppState.editCell = null;
    return;
  }
  var field = cell.dataset.field;
  var input = el || cell.querySelector('input,textarea,select');
  var newVal = input ? input.value : '';
  // ★ 协同人 chips 编辑器：从 chips 收集姓名，逗号分隔（与周计划同机制）
  if (field && field.indexOf('.supporters') >= 0) {
    var chips = cell.querySelectorAll('.supporter-chip span:first-child');
    var names = [];
    for (var c = 0; c < chips.length; c++) {
      var n = chips[c].textContent.trim();
      if (n) names.push(n);
    }
    newVal = names.join(',');
  }
  cell.classList.remove('editing');
  _ppState.editCell = null;
  // 计划完成日期早于启动日 → 拒绝保存
  if (field && field.indexOf('.plannedDate') >= 0 && newVal) {
    var parts = field.split('.');
    if (parts[0] === 'tasks') {
      var idx = parseInt(parts[1], 10);
      var t = plan.tasks[idx];
      if (t && t.startDate && newVal < t.startDate) {
        await _showAlert('你正在输入的"计划完成日期"早于"启动日期"，请确认并重新输入。\n\n—\n\nThe planned completion date is earlier than the start date.', '⚠️ 日期错误 / Date Error');
        setTimeout(function () { ppRenderView(); }, 0);
        return;
      }
    }
  }
  if (plan.mode === 'quarter' && field && field.indexOf('tasks.') === 0) {
    var task = plan.tasks[Number(field.split('.')[1])];
    if (!task) return;
    if (field.endsWith('.annualWork')) {
      // 更换年度工作时不把旧工作的公司指标移到新工作上，保留本季数值。
      if ((task.annualId || '') !== (input.dataset.annualId || '') ||
          (!task.annualId && task.annualWork !== newVal)) delete task.quarterIndicator;
      task.annualId = input.dataset.annualId || '';
      if (!(task.work || '').trim() && newVal) task.work = newVal;
    }
    if (field.endsWith('.startDate') && task.plannedDate && newVal > task.plannedDate) {
      _showAlert('启动时间不能晚于计划完成时间。', '日期错误', 2000);
      ppRenderView();
      return;
    }
    if (field.endsWith('.status')) {
      task._manualNotDone = newVal === '未完成';
      if (newVal === '已完成' && !task.actualDate) task.actualDate = _getTodayStr();
      if (newVal === '进行中') task.actualDate = '';
    }
  }
  _ppSetField(plan, field, newVal);
  if (!savePPPlan(plan)) return;
  setTimeout(function () { if (!_ppState.editCell) ppRenderView(); }, 0);
}

// 备忘录只保存到输入框所属的原计划。不能让跨周期切换吞掉最后一次输入。
function ppMemoInput(el) {
  var owner = _ppState.plan;
  if (!owner || el !== document.getElementById('wpMemoPad') || el._ppOwner !== owner ||
      _ppState.viewingSub || _ppState.viewingShared || _ppEditingLocked(owner) || owner.name !== _ppUserName()) return;
  if (typeof _autoResizeWPTextarea === 'function') _autoResizeWPTextarea(el);
  owner.memo = el.value;
  if (!savePPPlan(owner,{skipCollab:true})) return;
  var hint = document.querySelector('#q5Memo summary span');
  if (hint) hint.textContent = owner.memo.trim() ? '有记录' : '';
}
// ---------- 提交计划 / 提交小结（状态机与周计划语义一致） ----------
async function submitPPPlan() {
  var plan = _ppState.plan; if (!plan) return;
  var unchanged = QuarterReview.guard(plan);
  if (plan.mode === 'quarter' && (!QuarterReview.own(plan) || _ppEditingLocked(plan))) {
    showToast(plan.bossEvaluated ? '上级已评价，计划已锁定' : '请先撤回季度小结');
    return;
  }
  if (plan.submittedAt) {
    var okW = await _showConfirm('已提交' + PP_MODES[plan.mode] + '计划（' + plan.submittedAt.slice(0, 16).replace('T', ' ') + '）。\n撤回后可继续编辑，确认撤回吗？\n\n—\n\nWithdraw the submission?', '注意 / Attention');
    if (!okW || !unchanged()) return;
    plan.submittedAt = null;
    if (!savePPPlan(plan)) return; ppRenderView();
    if (typeof showToast === 'function') showToast('已撤回提交');
    return;
  }
  var ok = await _showConfirm('确认提交' + PP_MODES[plan.mode] + '计划？\n\n提交后将记录提交时间，可随时继续编辑。\n\n—\n\nConfirm submission? Submission time will be recorded. You can continue editing at any time.', '注意 / Attention');
  if (!ok || !unchanged()) return;
  plan.submittedAt = new Date().toISOString();
  if (!savePPPlan(plan)) return; ppRenderView();
  if (typeof showToast === 'function') showToast('✅ ' + PP_MODES[plan.mode] + '计划已提交');
}
async function submitPPSummary() {
  var plan = _ppState.plan; if (!plan) return;
  var unchanged = QuarterReview.guard(plan);
  if (plan.mode === 'quarter' && (!QuarterReview.own(plan) || plan.bossEvaluated)) return;
  if (plan.mode === 'quarter' && QuarterReview.pending(plan)) {
    QuarterReview.open();
    showToast('请核对修改后在复盘栏提交小结');
    return;
  }
  if (plan.summarySubmittedAt) {
    var okW = await _showConfirm('已提交' + PP_MODES[plan.mode] + '小结（' + plan.summarySubmittedAt.slice(0, 16).replace('T', ' ') + '）。\n撤回后可继续编辑任务与小结，确认撤回吗？\n\n—\n\nWithdraw the summary submission?', '注意 / Attention');
    if (!okW || !unchanged()) return;
    plan.summarySubmittedAt = null;
    if (!savePPPlan(plan)) return; ppRenderView();
    if (typeof showToast === 'function') showToast('已撤回小结提交');
    return;
  }
  if (!plan.submittedAt) { _showAlert('请先提交' + PP_MODES[plan.mode] + '计划，再提交小结。', '提示', 2000); return; }
  var hint = plan.mode === 'quarter' && !QuarterReview.hasText(plan) ?
    '还没有文字小结。可先取消并点击「季度小结」填写，或直接提交。\n' : '';
  var ok = await _showConfirm(hint + '确认提交' + PP_MODES[plan.mode] + '小结？\n\n提交后任务与小结将锁定，如需修改请先撤回。\n\n—\n\nConfirm summary submission? Tasks and summary will be locked afterwards.', '注意 / Attention');
  if (!ok || !unchanged()) return;
  plan.summarySubmittedAt = new Date().toISOString();
  if (!savePPPlan(plan)) return; ppRenderView();
  if (typeof showToast === 'function') showToast('✅ ' + PP_MODES[plan.mode] + '小结已提交');
}

// ---------- 上级评价（审阅下属视图） ----------
async function ppBossEvaluate() {
  var plan = _ppState.plan; if (!plan || !_ppState.viewingSub) return;
  if (plan.mode === 'quarter') return QuarterReview.open();
  if (!isMySubordinate(plan.name)) { _showAlert('仅直属上级可评价。', '提示', 2000); return; }
  if (plan.bossEvaluated) {
    var okW = await _showConfirm('已评价过。取消评价后下属可继续编辑，确认取消吗？\n\n—\n\nCancel the evaluation?', '注意 / Attention');
    if (!okW) return;
    plan.bossEvaluated = false; plan.bossEvaluatedAt = ''; plan.bossName = '';
    if (!savePPPlan(plan)) return; ppRenderView();
    if (typeof showToast === 'function') showToast('已取消评价');
    return;
  }
  var ok = await _showConfirm('确认完成上级评价？\n\n评价后下属本期计划将锁定。\n\n—\n\nConfirm boss evaluation? The plan will be locked.', '注意 / Attention');
  if (!ok) return;
  plan.bossEvaluated = true;
  plan.bossEvaluatedAt = new Date().toISOString();
  plan.bossName = _ppUserName();
  if (!savePPPlan(plan)) return; ppRenderView();
  if (typeof showToast === 'function') showToast('✅ 已完成上级评价');
}

// ---------- 清空本计划 ----------
async function ppClearPlan() {
  var plan = _ppState.plan; if (!plan) return;
  if (plan.summarySubmittedAt || plan.bossEvaluated) {
    _showAlert('要清空本期计划请先撤回提交小结或解除上级评价', '⚠️ 无法清空', true);
    return;
  }
  var hasWork = plan.tasks.some(function (t) { return t.work && t.work.trim(); });
  if (!hasWork) { _showAlert('本期计划为空，无需清空。', '提示', 2000); return; }
  var ok = await _showConfirm('确认清空本期' + PP_MODES[plan.mode] + '计划？\n\n将删除全部任务行与备忘录，此操作不可恢复。\n\n—\n\nConfirm clearing this period plan? All tasks and memo will be deleted.', '⚠️ 清空确认 / Confirm');
  if (!ok || _ppState.plan !== plan || _ppState.viewingSub || _ppState.viewingShared || plan.name !== _ppUserName()) return;
  var name = plan.name;
  var id = makePPId(plan.mode, plan.year, plan.quarter, plan.month);
  var key = _ppStorageKey(plan.mode, name);
  try { localStorage.setItem(_ppBackupKey(key), localStorage.getItem(key) || '{}'); } catch (e) {}
  var data = _ppLoadAll(plan.mode, name);
  if (_ppReadVersions.get(plan) !== JSON.stringify(data[id] || null)) return _ppSaveError('计划已更新，已取消清空');
  delete data[id];
  localStorage.setItem(key, JSON.stringify(data));
  try { localStorage.setItem(_ppDeletedKey(name, plan.mode, id), '1'); } catch (e) {}
  if(window.hwmPlans && !hwmPlans.save(plan,true))return;
  if (plan.mode === 'quarter') { QuarterOverview.clearFilter(); QuarterReview.discard(plan); }
  _ppState.plan = null;
  ppRenderView();
  if (typeof showToast === 'function') showToast('已清空本期计划');
}

// ---------- 上期定位（年→上年；季→上季，跨年回退到上年Q4；月→上月，跨年回退到上年12月） ----------
function _ppPrevPeriod(mode, y, q, m) {
  if (mode === 'year') return { y: y - 1, q: null, m: null, label: '上年', labelText: (y - 1) + '年' };
  if (mode === 'quarter') {
    var pq = (q || 1) - 1, py = y;
    if (pq < 1) { pq = 4; py = y - 1; }
    return { y: py, q: pq, m: null, label: '上季', labelText: py + '年第' + pq + '季度' };
  }
  var pm = (m || 1) - 1, py2 = y;
  if (pm < 1) { pm = 12; py2 = y - 1; }
  return { y: py2, q: null, m: pm, label: '上月', labelText: py2 + '年' + pm + '月' };
}

// ---------- 转入上期未结项目 ----------
async function ppCarryForward() {
  var mode = _ppState.mode;
  if (_ppState.viewingShared || _ppState.viewingSub || _ppEditingLocked(_ppState.plan)) {
    _showAlert('请在本人可编辑的计划中转入。', '提示', 2000);
    return;
  }
  var prev = _ppPrevPeriod(mode, _ppState.year, _ppState.quarter, _ppState.month);
  var prevPlan = getPPPlan(mode, prev.y, prev.q, prev.m);
  function unfinished(t) {
    return t.work && t.work.trim() && !t.actualDate && !(mode === 'quarter' && t.status === '已完成');
  }
  if (!prevPlan || !prevPlan.tasks.some(unfinished)) {
    _showAlert(prev.label + '（' + prev.labelText + '）没有可转入的未结任务。\n\n—\n\nNo unfinished tasks found in previous period.', '提示', 2000);
    return;
  }
  var plan = _ppEnsurePlan(mode, _ppState.year, _ppState.quarter, _ppState.month);
  var chosen = mode === 'quarter' ? await QuarterPage.choose(plan,prev,prevPlan,unfinished) : null;
  var ok = mode === 'quarter' ? chosen : await _showConfirm('将' + prev.labelText + '未完成的任务转入本期？\n\n—\n\nCarry unfinished tasks from previous period into current one?', '注意 / Attention');
  if (!ok) return;
  var count = 0;
  for (var i = 0; i < prevPlan.tasks.length; i++) {
    var t = prevPlan.tasks[i];
    if (unfinished(t)) {
      if (mode === 'quarter' && (chosen.indexOf(i)<0 || QuarterPage.prior(t,plan,prev))) continue;
      var nt = _ppBlankTask(0);
      for (var k in t) { if (k !== 'seq' && k !== 'carriedFrom') nt[k] = t[k]; }
      nt.carriedFrom = { year: prev.y, quarter: prev.q, month: prev.m };
      if (mode === 'month') delete nt.quarterSource;
      if (mode === 'quarter') {
        if (QuarterPage.emptyFirst(plan)) plan.tasks.pop();
        if (plan.tasks.length >= 15) { _showAlert('本季最多 15 项，剩余工作未转入。', '提示', 2000); break; }
        nt.carriedFrom.sourceId = t.task_id || '';
        // 保留目标与起点，避免把上季实际数值计为新季度的成果。
        if (nt.quarterMetric) nt.quarterMetric = Object.assign({},nt.quarterMetric,{actual:null});
        nt.task_id = _collabNewTaskId();
        nt.progressText = '';
        nt.status = '进行中';
        nt._manualNotDone = false;
        nt.bossFeedback = '';
        if (plan.year !== prev.y) { nt.annualId = ''; nt.annualWork = ''; delete nt.quarterIndicator; }
        Object.assign(nt, _ppQuarterDates(plan.year, plan.quarter));
      }
      plan.tasks.push(nt);
      count++;
    }
  }
  if (mode === 'quarter' && !count) {
    if (plan.tasks.length < 15) showToast('上季未结工作已全部转入，无需重复添加。');
    return;
  }
  if (mode === 'quarter') QuarterOverview.clearFilter();
  // 清理尾部空白行重复（保持至少一行空白新增位）
  for (var j = 0; j < plan.tasks.length; j++) plan.tasks[j].seq = j + 1;
  if (!savePPPlan(plan)) return;
  ppRenderView();
  if (typeof showToast === 'function') showToast('✅ 已转入 ' + count + ' 项' + prev.label + '未结任务');
}

// ---------- 审阅下属 ----------
function togglePPSubDropdown() {
  var dd = document.getElementById('ppSubDropdown');
  if (!dd) return;
  if (dd.style.display === 'block') { dd.style.display = 'none'; _ppReturnDD(dd); return; }
  _ppRenderSubDD();
  var trig = document.getElementById('ppSubTrigger');
  _ppPortalDD(dd, trig);
}
function selectPPSub(name) {
  _closePPDropdowns();
  if (!name) { _ppState.viewingSub = null; } else { _ppState.viewingSub = name; _ppState.viewingShared = null; }
  _ppState.plan = null;
  ppRenderView();
}
function _ppRenderSubDD() {
  var dd = document.getElementById('ppSubDropdown');
  if (!dd) return;
  var myName = _ppUserName();
  // ★ Tiger 2026-12-30 V0.7.2u：与周工作协同同口径——上级同时看到直接下属与间接下属（分组+彩点）。
  //   此前仅 getWPSubordinates() 平面列表（年/季/月视图漏掉间接下属，金辉/钟雅洁等不可见）。
  var notResigned = function (s) { return typeof _isResignedByName !== 'function' || !_isResignedByName(s); };
  var subDetails = (typeof getSubordinatesDetail === 'function' && currentUser && currentUser._uid) ? getSubordinatesDetail(currentUser._uid) : {};
  var configuredSubs = getWPSubordinates().filter(function (s) { return s !== myName && notResigned(s); });
  var subs = [], nonDirect = [];
  for (var i = 0; i < configuredSubs.length; i++) {
    if (subDetails[configuredSubs[i]] === 'indirect') nonDirect.push(configuredSubs[i]);
    else subs.push(configuredSubs[i]);
  }
  // 递归补充更深层级（下属的下属，与周视图 getAllIndirectSubordinates 同口径）
  if (typeof getAllIndirectSubordinates === 'function' && currentUser && currentUser._uid) {
    var deeper = getAllIndirectSubordinates(currentUser._uid);
    for (var i = 0; i < deeper.length; i++) {
      if (subs.indexOf(deeper[i]) < 0 && nonDirect.indexOf(deeper[i]) < 0 && deeper[i] !== myName && notResigned(deeper[i])) nonDirect.push(deeper[i]);
    }
  }
  var html = '<div class="wp-custom-option" onclick="selectPPSub(\'\')">我的计划</div>';
  if (subs.length > 0) {
    html += '<div style="font-size:13px;color:#6b7280;padding:2px 0 4px">直接下属</div>';
    for (var i = 0; i < subs.length; i++) {
      var act = (subs[i] === _ppState.viewingSub) ? ' active' : '';
      html += '<div class="wp-custom-option' + act + '" onclick="selectPPSub(\'' + subs[i].replace(/'/g, "\\'") + '\')"><span style="margin-right:8px;color:#22c55e">●</span>' + _h(subs[i]) + '</div>';
    }
  }
  if (nonDirect.length > 0) {
    if (subs.length > 0) html += '<div style="border-top:1px solid #e5e7eb;margin:6px 0"></div>';
    html += '<div style="font-size:13px;color:#6b7280;padding:2px 0 4px">间接下属</div>';
    for (var i = 0; i < nonDirect.length; i++) {
      var act2 = (nonDirect[i] === _ppState.viewingSub) ? ' active' : '';
      html += '<div class="wp-custom-option' + act2 + '" onclick="selectPPSub(\'' + nonDirect[i].replace(/'/g, "\\'") + '\')"><span style="margin-right:8px;color:#3b82f6">●</span>' + _h(nonDirect[i]) + '</div>';
    }
  }
  dd.innerHTML = html;
}

// ---------- 我的团队 / 资源与风险（Tiger 2026-12-31 定稿，V0.7.3m） ----------
// 仅年度计划页、且当前计划归属人有下属（直属+间接）时展示，位于任务协同区下方；
// 成员/岗位/年度重点工作/进度 全部自动取数（下属关系 + 花名册 + 下属当年计划），
// 发展计划/资源需求/重大风险 为主管本人可编辑（查看下属或共享时只读），存于计划对象随云端同步。
var _ppTeamExpandState = {}; // { ownerUid|year: bool } 查看全部展开状态
// 团队名单组装：直属在前、间接在后并打「间接」徽章；无下属返回 null（面板整体不渲染）
function _ppTeamPanelData(plan) {
  var ownerUid = (typeof _getWPPlanOwnerUid === 'function') ? _getWPPlanOwnerUid(plan) : null;
  if (!ownerUid || typeof getSubordinatesDetail !== 'function') return null;
  var notResigned = function (s) { return typeof _isResignedByName !== 'function' || !_isResignedByName(s); };
  var detail = getSubordinatesDetail(ownerUid) || {};
  var direct = [], indirect = [];
  for (var name in detail) {
    if (!name || name === plan.name || !notResigned(name)) continue;
    if (detail[name] === 'indirect') indirect.push(name); else direct.push(name);
  }
  // 递归补充更深层级（与「查看下属计划」下拉同口径）
  if (typeof getAllIndirectSubordinates === 'function') {
    var deeper = getAllIndirectSubordinates(ownerUid) || [];
    for (var i = 0; i < deeper.length; i++) {
      if (direct.indexOf(deeper[i]) < 0 && indirect.indexOf(deeper[i]) < 0 && deeper[i] !== plan.name && notResigned(deeper[i])) indirect.push(deeper[i]);
    }
  }
  if (!direct.length && !indirect.length) return null;
  return { ownerUid: ownerUid, direct: direct, indirect: indirect };
}
// 成员行数据：岗位（花名册）+ 年度重点工作（高优先级优先，否则首条非空）+ 进度（已完成 ÷ 有内容任务数）
function _ppTeamMemberRow(name, year) {
  var emp = null;
  if (typeof allEmployees !== 'undefined' && Array.isArray(allEmployees)) {
    for (var i = 0; i < allEmployees.length; i++) { if (allEmployees[i] && allEmployees[i].name === name) { emp = allEmployees[i]; break; } }
  }
  var keyWork = '', pct = null;
  var sub = getPPPlan('year', year, null, null, name);
  if (sub && Array.isArray(sub.tasks)) {
    var total = 0, done = 0, firstWork = '', highWork = '';
    for (var j = 0; j < sub.tasks.length; j++) {
      var t = sub.tasks[j];
      if (!t || !t.work || !String(t.work).trim()) continue;
      total++;
      if (t.status === '已完成') done++;
      if (!firstWork) firstWork = t.work;
      if (!highWork && t.goal === '高') highWork = t.work;
    }
    keyWork = highWork || firstWork;
    if (total > 0) pct = Math.round(done / total * 100);
  }
  return { name: name, position: emp ? (emp.position || '') : '', keyWork: keyWork, pct: pct };
}
// ★ V0.7.4e（Tiger 2027-01-01）：读取间接下属的直属上级（中心负责人）在其页面录入的发展计划；无直属上级或未录入返回空串
function _ppIndirectDevPlan(name, year) {
  if (typeof USERS === 'undefined' || !USERS || typeof getSubordinatesDetail !== 'function' || typeof getPPPlan !== 'function') return '';
  for (var uid in USERS) {
    var det = getSubordinatesDetail(uid) || {};
    if (det[name] === 'direct') {
      var mgrName = (USERS[uid] && USERS[uid].name) || '';
      if (!mgrName) return '';
      var mgrPlan = getPPPlan('year', year, null, null, mgrName);
      return (mgrPlan && mgrPlan.teamDevPlan && mgrPlan.teamDevPlan[name]) || '';
    }
  }
  return '';
}
// 面板主渲染
function _ppRenderTeamPanel(plan) {
  if (!plan || plan.mode !== 'year') return '';
  var team = _ppTeamPanelData(plan);
  if (!team) return '';
  var editable = !_ppState.viewingShared && !_ppState.viewingSub && !_ppEditingLocked(plan);
  var members = [];
  var mi;
  for (mi = 0; mi < team.direct.length; mi++) members.push({ name: team.direct[mi], type: 'direct' });
  for (mi = 0; mi < team.indirect.length; mi++) members.push({ name: team.indirect[mi], type: 'indirect' });
  var expandKey = team.ownerUid + '|' + plan.year;
  var expanded = !!_ppTeamExpandState[expandKey];
  var MAX_SHOWN = 5;
  var shown = expanded ? members : members.slice(0, MAX_SHOWN);
  var devPlan = plan.teamDevPlan || {};
  // ---------- 我的团队卡 ----------
  var teamSvg = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  var html = '<div class="pp-team-wrap"><section class="pp-team-card">';
  html += '<div class="pp-card-head"><span class="pp-card-title">' + teamSvg + '我的团队</span><span class="pp-card-sub">科学安排团队工作，助力成员成功</span>';
  if (members.length > MAX_SHOWN) html += '<span class="pp-team-more" onclick="ppToggleTeamPanel(\'' + expandKey.replace(/'/g, "\\'") + '\')">' + (expanded ? '收起' : '查看全部') + '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg></span>';
  html += '</div><table class="pp-team-table"><colgroup><col style="width:110px"><col style="width:110px"><col><col style="width:120px"><col style="width:170px"></colgroup><thead><tr><th>成员</th><th>岗位</th><th>年度重点工作</th><th>进度</th><th>发展计划</th></tr></thead><tbody>';
  for (mi = 0; mi < shown.length; mi++) {
    var m = _ppTeamMemberRow(shown[mi].name, plan.year);
    var photo = (typeof window !== 'undefined' && window.__EMPLOYEE_PHOTOS__ && window.__EMPLOYEE_PHOTOS__[m.name]) || '';
    var avatar = '<span class="pp-team-avatar">' + (photo ? '<img src="' + photo + '" alt="">' : _h(m.name.charAt(0))) + '</span>';
    var badge = shown[mi].type === 'indirect' ? '<span class="pp-team-badge">间接</span>' : '';
    var progress = (m.pct === null)
      ? '<span class="pp-team-empty">—</span>'
      : '<div class="pp-progress"><div class="pp-progress-track"><div class="pp-progress-fill' + (m.pct === 100 ? ' done' : '') + '" style="width:' + m.pct + '%"></div></div><span class="pp-progress-num">' + m.pct + '%</span></div>';
    var devVal = devPlan[m.name] || '';
    // ★ V0.7.4e（Tiger 2027-01-01）：发展计划分级填写——直属下属本页可编辑；间接下属只读，取值其直属上级（中心负责人）页面录入，未录入则回退本计划历史值
    var devCell;
    if (shown[mi].type === 'direct') {
      devCell = editable
        ? '<textarea class="pp-team-devplan" rows="1" data-member="' + _h(m.name) + '" onblur="ppTeamDevSave(this)" placeholder="填写发展计划">' + _h(devVal) + '</textarea>'
        : (devVal ? '<span>' + _h(devVal) + '</span>' : '<span class="pp-team-empty">—</span>');
    } else {
      var indVal = _ppIndirectDevPlan(m.name, plan.year) || devVal;
      devCell = indVal
        ? '<span class="pp-team-devplan-ro" title="由其直属上级填写">' + _h(indVal) + '</span>'
        : '<span class="pp-team-empty" title="由其直属上级填写">—</span>';
    }
    html += '<tr><td><span class="pp-team-member">' + avatar + '<span style="font-weight:600;color:#1F2937">' + _h(m.name) + '</span>' + badge + '</span></td><td>' + (m.position ? _h(m.position) : '<span class="pp-team-empty">—</span>') + '</td><td><span class="pp-team-keywork">' + (m.keyWork ? _h(m.keyWork) : '<span class="pp-team-empty">—</span>') + '</span></td><td>' + progress + '</td><td>' + devCell + '</td></tr>';
  }
  html += '</tbody></table></section>';
  // ---------- 资源与风险卡 ----------
  var res = plan.resourceNeeds || {};
  var risks = Array.isArray(plan.risks) ? plan.risks : [];
  var layersSvg = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>';
  var peopleSvg = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  var coinSvg = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v10"/><path d="M9.5 9.5c0-1.2 1.1-2 2.5-2s2.5.8 2.5 2-1 1.8-2.5 2.3-2.5 1-2.5 2.3 1.1 2 2.5 2 2.5-.8 2.5-2"/></svg>';
  var capSvg = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10L12 5 2 10l10 5 10-5z"/><path d="M6 12.5v4c0 1.66 2.69 3 6 3s6-1.34 6-3v-4"/></svg>';
  var alertSvg = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
  html += '<section class="pp-team-card pp-resource-card"><div class="pp-card-head"><span class="pp-card-title">' + layersSvg + '资源与风险</span><span class="pp-card-sub">合理配置资源，防范关键风险</span></div>';
  html += '<div class="pp-resource-grid">';
  // ★ V0.7.3n（Tiger 定稿）：placeholder 带指引文案——数字+用途，一眼看懂写什么
  var resDefs = [
    { key: 'headcount', label: '人力支持', ph: '如：2人（会计1/招聘1）', svg: peopleSvg },
    { key: 'budget', label: '预算资源', ph: '如：80万（含激励）', svg: coinSvg },
    { key: 'training', label: '培训资源', ph: '如：4次（每季度1次）', svg: capSvg }
  ];
  for (mi = 0; mi < resDefs.length; mi++) {
    var rv = res[resDefs[mi].key] || '';
    var input = editable
      ? '<input class="pp-res-input" data-res="' + resDefs[mi].key + '" value="' + _h(rv) + '" placeholder="' + resDefs[mi].ph + '" onblur="ppTeamResSave(this)">'
      : '<div class="pp-res-value">' + (rv ? _h(rv) : '<span class="pp-team-empty">—</span>') + '</div>';
    html += '<div class="pp-res-item">' + resDefs[mi].svg + '<div class="pp-res-label">' + resDefs[mi].label + '</div>' + input + '</div>';
  }
  html += '</div><div class="pp-risk-title">' + alertSvg + '重大风险</div><div class="pp-risk-list">';
  for (mi = 0; mi < risks.length; mi++) {
    var riskInput = editable
      ? '<input class="pp-risk-input" data-risk-idx="' + mi + '" value="' + _h(risks[mi] || '') + '" placeholder="填写风险描述" onblur="ppTeamRiskSave(this)">'
      : '<span>' + (risks[mi] ? _h(risks[mi]) : '<span class="pp-team-empty">—</span>') + '</span>';
    html += '<div class="pp-risk-row">' + alertSvg + riskInput + (editable ? '<span class="pp-risk-del" title="删除此风险" onclick="ppTeamRiskDel(' + mi + ')"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg></span>' : '') + '</div>';
  }
  if (editable && risks.length < 5) html += '<button class="pp-risk-add" onclick="ppTeamRiskAdd()"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>添加风险</button>';
  if (!risks.length && !editable) html += '<div class="pp-team-empty">—</div>';
  html += '</div></section></div>';
  return html;
}
// ---------- 团队面板交互 ----------
function ppToggleTeamPanel(key) {
  _ppTeamExpandState[key] = !_ppTeamExpandState[key];
  ppRenderView();
}
function ppTeamDevSave(el) {
  var plan = _ppState.plan; if (!plan) return;
  plan.teamDevPlan = plan.teamDevPlan || {};
  plan.teamDevPlan[el.dataset.member] = el.value;
  if (!savePPPlan(plan)) return;
  if (typeof showToast === 'function') showToast('✅ 已保存');
  _ppTeamFlushRender(); // V0.7.4f：失焦保存后补一次被延迟的重绘
}
function ppTeamResSave(el) {
  var plan = _ppState.plan; if (!plan) return;
  plan.resourceNeeds = plan.resourceNeeds || {};
  plan.resourceNeeds[el.dataset.res] = el.value;
  if (!savePPPlan(plan)) return;
  if (typeof showToast === 'function') showToast('✅ 已保存');
  _ppTeamFlushRender(); // V0.7.4f
}
function ppTeamRiskSave(el) {
  var plan = _ppState.plan; if (!plan) return;
  if (!Array.isArray(plan.risks)) plan.risks = [];
  plan.risks[parseInt(el.dataset.riskIdx, 10)] = el.value;
  if (!savePPPlan(plan)) return;
  if (typeof showToast === 'function') showToast('✅ 已保存');
  _ppTeamFlushRender(); // V0.7.4f
}
function ppTeamRiskAdd() {
  var plan = _ppState.plan; if (!plan) return;
  if (!Array.isArray(plan.risks)) plan.risks = [];
  if (plan.risks.length >= 5) { if (typeof showToast === 'function') showToast('⚠️ 最多 5 条重大风险'); return; }
  plan.risks.push('');
  if (!savePPPlan(plan)) return;
  ppRenderView();
}
function ppTeamRiskDel(idx) {
  var plan = _ppState.plan; if (!plan || !Array.isArray(plan.risks)) return;
  plan.risks.splice(idx, 1);
  if (!savePPPlan(plan)) return;
  ppRenderView();
}

// ---------- 中心负责人驾驶舱（功能区）+ 经营业绩区（Tiger 2026-12-31 定稿，V0.7.3o） ----------
// 保密边界：仅年度计划页、且归属人=中心负责人/总经理/董事长（V0.7.4g）/admin、且查看者同列时渲染；
// 普通员工/部门负责人页面连 HTML 都不生成。经营数据只有总经理可编辑，中心负责人/董事长只读。
// 数据链路：Supabase hwm_biz_performance 表（单年单行）+ localStorage 缓存 + realtime 订阅实时同步。

// ---------- 角色闸门 ----------
function _ppExecRole(plan) {
  function isCH(uid) { return !!(uid && typeof USERS !== 'undefined' && USERS[uid] && (USERS[uid].org_role === 'center_head' || USERS[uid].role === 'center_head')); }
  function isGM(uid) { return !!(uid && typeof USERS !== 'undefined' && USERS[uid] && USERS[uid].position === '总经理'); }
  function isAdminRole(uid) { return !!(uid && typeof USERS !== 'undefined' && USERS[uid] && USERS[uid].role === 'admin'); }
  // ★ V0.7.4g（Tiger 2027-01-01）：董事长页面结构默认与中心负责人一致——驾驶舱+经营业绩区对董事长开放（只读，编辑权仍属总经理）
  function isChairman(uid) {
    var u = (uid && typeof USERS !== 'undefined' && USERS[uid]) || null;
    if (!u) return false;
    if (/董事长/.test(u.position || '')) return true;
    var orgRole = (typeof getUserOrgRole === 'function') ? getUserOrgRole(u) : 'staff';
    return orgRole === 'chairman';
  }
  var ownerUid = (typeof _getWPPlanOwnerUid === 'function') ? _getWPPlanOwnerUid(plan) : null;
  var viewerUid = (typeof currentUser !== 'undefined' && currentUser && currentUser._uid) || '';
  var viewerAdmin = !!(typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'admin');
  // ★ V0.7.3p：归属人侧加入 admin（系统管理员本人页面可见，Tiger 验收反馈）——保密边界不变，普通员工仍零渲染
  var ownerOK = isCH(ownerUid) || isGM(ownerUid) || isChairman(ownerUid) || isAdminRole(ownerUid);
  var viewerOK = isCH(viewerUid) || isGM(viewerUid) || isChairman(viewerUid) || viewerAdmin;
  return { show: ownerOK && viewerOK, ownerOK: ownerOK, canEditBiz: isGM(viewerUid) };
}
// ★ Tiger 2027-01-01 V0.7.3t：经营业绩区查看者闸门扩展——
// 指标级授权机制取代「强制全员开放给中心负责人」后，董事长/部门经理级被授权时也要能看到，
// 故 biz 区查看者范围扩为：董事长 / 总经理 / 中心负责人 / 部门经理级 / admin；
// 具体每个指标是否对该人可见，再由 _ppBizIndVisible 按 GM 授权名单过滤（未授权行不渲染）。
// 注意：本闸门仅用于经营业绩区，驾驶舱功能区仍沿用 _ppExecRole.show（中心负责人/总经理/董事长/admin，V0.7.4g 起含董事长）。
function _ppBizViewerOK(viewerUid) {
  if (typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'admin') return true;
  var u = (viewerUid && typeof USERS !== 'undefined' && USERS[viewerUid]) || null;
  if (!u) return false;
  if (/总经理/.test(u.position || '')) return true;
  if (u.org_role === 'center_head' || u.role === 'center_head') return true;
  var orgRole = (typeof getUserOrgRole === 'function') ? getUserOrgRole(u) : 'staff';
  // ★ V0.7.4：主管级（module_manager）纳入——主管被 GM 勾选授权后要能看到区域
  return orgRole === 'chairman' || orgRole === 'center_head' || orgRole === 'dept_manager' || orgRole === 'module_manager';
}

// ---------- 经营业绩数据层 ----------
var _ppBizState = { year: null, data: null, status: 'idle' };
var _ppBizChannel = null;
var _ppBizSaveTimer = null;
function _ppBizTable() { return window.SUPABASE_BIZ_PERFORMANCE_TABLE || 'hwm_biz_performance'; }
function _ppBizCacheKey(y) { if(window.hwmPlans)return 'hwm_biz_v2:'+encodeURIComponent(hwmPlans.viewer)+':'+y; return 'hwm_biz_perf_' + y; }
function _ppBizDefaults() {
  return {
    subtitle: '',
    indicators: [
      { key: 'revenue', name: '营业收入', target: '', actual: '', dept: '财务部', direction: 'up', unit: '万' },
      { key: 'profit', name: '利润总额', target: '', actual: '', dept: '财务部', direction: 'up', unit: '万' },
      { key: 'costrate', name: '成本费用率', target: '', actual: '', dept: '财务部', direction: 'down', unit: '%' },
      { key: 'cashflow', name: '经营现金流', target: '', actual: '', dept: '财务部', direction: 'up', unit: '万' },
      { key: 'fpy', name: '全年产品一次合格率', target: '', actual: '', dept: '品质部', direction: 'up', unit: '%' }
    ]
  };
}
// ★ Tiger 2027-01-01：指标悬停解释（计算逻辑 + 经营管理决策意义），毛玻璃弹层与下拉面板同款风格
var _PP_BIZ_IND_TIPS = {
  revenue: { calc: '统计期内企业销售商品、提供劳务确认的全部收入（以财务确认口径为准）。完成率 = 当前实际 ÷ 年度目标 × 100%。', meaning: '经营规模与市场地位的温度计。完成率持续低于时间进度，说明增长动能不足——需检视销售策略、客户结构与产能匹配，必要时调整年度经营节奏。' },
  profit: { calc: '营业收入扣除成本、费用、税金后的经营盈余。完成率 = 当前实际 ÷ 年度目标 × 100%。', meaning: '盈利能力的直接体现。若利润增速持续低于收入增速，说明成本费用在侵蚀利润——应启动降本专项或价格体系复盘。' },
  costrate: { calc: '期间成本费用总额 ÷ 营业收入 × 100%。本指标为逆向管控指标：实际 ≤ 目标为正常，超标即预警（完成率越高说明超支越严重）。', meaning: '费用管控的闸门。率值上升说明存在跑冒滴漏——应锁定超支责任部门，冻结非必要支出，把费用弹性让给增长性投入。' },
  cashflow: { calc: '经营活动产生的现金净流入（销售收现 − 经营付现）。完成率 = 当前实际 ÷ 年度目标 × 100%。', meaning: '企业的血液。利润再高、现金断流也是纸面富贵——低于时间进度应加速回款、收紧账期、控制库存与在制品占用。' },
  fpy: { calc: '一次检验合格的产品数量（或批次）÷ 全部报检数量（或批次）× 100%，全年累计口径。', meaning: '质量能力与交付信誉的综合体现。合格率下滑直接推高返工成本与客诉风险——应追溯到具体工序与供应商，启动质量改进专项。' }
};
// 自定义指标通用解释
var _PP_BIZ_IND_TIP_CUSTOM = { calc: '由总经理根据年度经营重点自定义配置，数据由责任部门按确认口径填报。', meaning: '用于跟踪公司阶段性重点专项（如新市场开拓、降本项目、数字化建设等），让经营驾驶舱与当年战略焦点保持一致。' };
// ★ Tiger 2027-01-01 V0.7.3v：战略性/全局性经营指标建议池（GM 添加指标时下拉直选，也可手输自定义）
var _PP_BIZ_SUGGESTED = [
  { name: '净利润率', unit: '%', direction: 'up', calc: '净利润 ÷ 营业收入 × 100%。', meaning: '盈利质量的终极检验——收入增长的每一块钱到底留下多少。' },
  { name: '毛利率', unit: '%', direction: 'up', calc: '（营业收入 − 直接成本）÷ 营业收入 × 100%。', meaning: '产品竞争力与定价权的直接体现，下滑预警价格战或成本失控。' },
  { name: '净资产收益率（ROE）', unit: '%', direction: 'up', calc: '净利润 ÷ 平均净资产 × 100%。', meaning: '股东回报的核心标尺，衡量资本运用效率。' },
  { name: '回款率', unit: '%', direction: 'up', calc: '实际回款金额 ÷ 应回款金额 × 100%。', meaning: '收入质量的试金石——有收入无回款等于纸面繁荣。' },
  { name: '应收账款周转天数', unit: '天', direction: 'down', calc: '365 ÷（营业收入 ÷ 平均应收账款）。', meaning: '资金占用监控，天数攀升提示客户信用政策需收紧。' },
  { name: '库存周转率', unit: '次', direction: 'up', calc: '销售成本 ÷ 平均库存余额。', meaning: '运营效率指标，周转慢说明库存积压占用现金。' },
  { name: '订单准时交付率', unit: '%', direction: 'up', calc: '准时交付订单数 ÷ 订单总数 × 100%。', meaning: '交付信誉的直接体现，影响复购与口碑。' },
  { name: '客户满意度（NPS）', unit: '分', direction: 'up', calc: '推荐者比例 − 贬损者比例（定期调研）。', meaning: '客户资产的晴雨表，领先于复购与转介绍。' },
  { name: '新客户开发数', unit: '家', direction: 'up', calc: '统计期内首次成交的客户数量。', meaning: '增长引擎指标，避免业绩过度依赖存量客户。' },
  { name: '市场占有率', unit: '%', direction: 'up', calc: '本公司销售额 ÷ 行业市场总规模 × 100%。', meaning: '竞争地位的量化体现，战略扩张的核心参照。' },
  { name: '研发投入占比', unit: '%', direction: 'up', calc: '研发费用 ÷ 营业收入 × 100%。', meaning: '对未来竞争力的投入强度，创新驱动的保障线。' },
  { name: '人均产值', unit: '万', direction: 'up', calc: '营业收入 ÷ 平均在职员工数。', meaning: '人效核心指标，组织扩张是否健康的度量衡。' },
  { name: '关键人才保留率', unit: '%', direction: 'up', calc: '（期末关键人才数 − 流失数）÷ 期初关键人才数 × 100%。', meaning: '组织能力的根基，关键岗位流失直接冲击业务连续性。' },
  { name: '质量客诉率', unit: '%', direction: 'down', calc: '客诉批次 ÷ 交付总批次 × 100%。', meaning: '逆向指标——质量口碑的警报器，客诉攀升侵蚀品牌与利润。' },
  { name: '安全生产事故数', unit: '起', direction: 'down', calc: '统计期内安全生产事故发生起数。', meaning: '逆向红线指标——安全是经营的前提，一票否决项。' }
];
// 释义查找：内置指标 → 建议池按名称匹配 → 自定义通用文案
function _ppBizTipFor(ind) {
  if (_PP_BIZ_IND_TIPS[ind.key]) return _PP_BIZ_IND_TIPS[ind.key];
  for (var i = 0; i < _PP_BIZ_SUGGESTED.length; i++) { if (_PP_BIZ_SUGGESTED[i].name === ind.name) return _PP_BIZ_SUGGESTED[i]; }
  return _PP_BIZ_IND_TIP_CUSTOM;
}
// 云端 payload 与默认结构合并（保证四个默认指标齐全、字段齐全）
function _ppBizMerge(payload) {
  var base = _ppBizDefaults();
  if (!payload || typeof payload !== 'object') return base;
  if (typeof payload.subtitle === 'string') base.subtitle = payload.subtitle;
  if (Array.isArray(payload.indicators) && payload.indicators.length) {
    var merged = [];
    for (var i = 0; i < payload.indicators.length; i++) {
      var ind = payload.indicators[i] || {};
      merged.push({
        key: ind.key || ('ind' + i), name: ind.name || '',
        target: ind.target != null ? String(ind.target) : '', actual: ind.actual != null ? String(ind.actual) : '',
        dept: ind.dept || '财务部', direction: ind.direction === 'down' ? 'down' : 'up', unit: ind.unit || '万'
      });
      // 保留显式空名单。未配置时仍沿用年度模块的默认授权。
      if (ind.quarters) merged[merged.length - 1].quarters = QuarterBusiness.normalize(ind.quarters);
      if (Array.isArray(ind.visibleTo)) merged[merged.length - 1].visibleTo = ind.visibleTo.slice();
    }
    base.indicators = merged;
  }
  return base;
}
// 年度与季度共用同一份业绩。切年或切换用户后不采纳迟到的旧请求。
var _ppBizRequest = 0;
function _ppBizLoad(year) {
  _ppBizState.year = year;
  _ppBizState.viewer = currentUser && currentUser._uid;
  _ppBizState.data = _ppBizDefaults();
  var cached = null;
  try { if(!window.hwmPlans)cached = JSON.parse(localStorage.getItem(_ppBizCacheKey(year)) || 'null'); } catch (e) {}
  if (cached) _ppBizState.data = _ppBizMerge(cached);
  if (typeof supabase === 'undefined' || !supabase || !supabase.from) {
    _ppBizState.status = cached && cached.indicators && cached.indicators.length ? 'ready' : 'empty';
    return;
  }
  _ppBizState.status = 'loading';
  _ppBizRefresh(year);
  _ppBizSubscribe();
}
async function _ppBizRefresh(year) {
  var request = ++_ppBizRequest, viewer = _ppBizState.viewer;
  function current() {
    return request === _ppBizRequest && year === _ppBizState.year && currentUser && viewer === currentUser._uid;
  }
  try {
    var resp = window.hwmPlans ? await HwmSession.businessRead(year) : await supabase.from(_ppBizTable()).select('*').eq('year', year).limit(1);
    if (!current()) return;
    if (resp.error) throw resp.error;
    var payload = resp.data && resp.data[0] && resp.data[0].payload;
    _ppBizState.data = _ppBizMerge(payload);
    _ppBizState.status = payload && payload.indicators && payload.indicators.length ? 'ready' : 'empty';
    try {
      if (_ppBizState.status === 'ready') localStorage.setItem(_ppBizCacheKey(year), JSON.stringify(_ppBizState.data));
      else localStorage.removeItem(_ppBizCacheKey(year));
    } catch (e) {}
  } catch (e) {
    if (!current()) return;
    _ppBizState.status = 'error';
  }
  var picker = document.querySelector('.qi-dialog[open],.qb-editor[open]');
  if (picker) picker.close();
  var metricDialog = document.querySelector('.qo-dialog[open]');
  if (metricDialog && metricDialog.refreshReference) metricDialog.refreshReference();
  if (!_ppState.editCell && _ppState.year === year && (_ppState.mode === 'year' ||
      _ppState.mode === 'quarter')) ppRenderView();
}
function _ppBizSubscribe() {
  if (window.hwmPlans) return;
  if (_ppBizChannel || typeof supabase === 'undefined' || !supabase || !supabase.channel) return;
  try {
    _ppBizChannel = supabase.channel('hwm-biz-performance-live').on('postgres_changes', { event: '*', schema: 'public', table: _ppBizTable() }, function () {
      if (_ppBizState.year && currentUser && currentUser._uid === _ppBizState.viewer) _ppBizRefresh(_ppBizState.year);
    }).subscribe();
  } catch (e) { _ppBizChannel = null; }
}
// ★ 共享保存：本地缓存 + 防抖 upsert 云端（编辑/增删行共用）
function _ppBizPersist() {
  var data = _ppBizState.data; if (!data) return;
  ++_ppBizRequest;
  _ppBizState.status = 'ready';
  var year = _ppBizState.year;
  try { localStorage.setItem(_ppBizCacheKey(year), JSON.stringify(data)); } catch (e) {}
  if (window.hwmPlans) { HwmSession.businessSave(year,data);return; }
  if (_ppBizSaveTimer) clearTimeout(_ppBizSaveTimer);
  _ppBizSaveTimer = setTimeout(function () {
    if (typeof supabase === 'undefined' || !supabase || !supabase.from) return;
    supabase.from(_ppBizTable()).upsert({ year: year, payload: data, updated_by: (currentUser && currentUser.name) || '', updated_at: new Date().toISOString() }, { onConflict: 'year' }).then(function (r) {
      if (r.error && typeof showToast === 'function') showToast('⚠️ 经营数据同步失败：' + r.error.message);
    });
  }, 600);
}
// GM 编辑（blur 保存）：subtitle / name / target / actual / dept
function ppBizEdit(el) {
  var data = _ppBizState.data; if (!data) return;
  var f = el.dataset.bizField, idx = el.dataset.bizIdx;
  if (f === 'subtitle') { data.subtitle = el.value; }
  else if (idx !== undefined && f) {
    var ind = data.indicators[parseInt(idx, 10)];
    if (!ind) return;
    if (f === 'target' || f === 'actual') ind[f] = el.value.replace(/[^\d.]/g, '');
    else if (f === 'name') ind[f] = el.value.trim() || ind[f];
    else ind[f] = el.value;
  }
  _ppBizPersist();
  if (!_ppState.editCell) ppRenderView();
}
// ★ Tiger 2027-01-01：GM 手动增减指标行（周计划 +/- 同款交互）
function ppBizAddIndicator() {
  var data = _ppBizState.data; if (!data) return;
  data.indicators.push({ key: 'custom' + Date.now(), name: '', target: '', actual: '', dept: '财务部', direction: 'up', unit: '万' });
  _ppBizPersist();
  ppRenderView();
}
function ppBizRemoveIndicator(idx) {
  var data = _ppBizState.data; if (!data) return;
  if (data.indicators.length <= 1) { if (typeof showToast === 'function') showToast('⚠️ 至少保留一项经营指标'); return; }
  data.indicators.splice(idx, 1);
  _ppBizPersist();
  ppRenderView();
}
// ---------- 经营业绩计算 ----------
function _ppBizNum(v) { var n = parseFloat(String(v == null ? '' : v).replace(/[^\d.-]/g, '')); return isNaN(n) ? null : n; }
function _ppBizFmt(v, unit) {
  var n = _ppBizNum(v); if (n === null) return '—';
  var s = String(Math.round(n * 100) / 100).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return s + (unit ? ' ' + unit : '');
}
function _ppBizGap(ind) {
  var t = _ppBizNum(ind.target), a = _ppBizNum(ind.actual);
  if (t === null || a === null) return '—';
  var d = Math.round((a - t) * 100) / 100;
  var s = (d >= 0 ? '+' : '') + String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return s + (ind.unit ? ' ' + ind.unit : '');
}
// 完成率：正/逆向统一 actual÷target（成本费用率 74/72=103% 超支语义，与截图一致）
function _ppBizProgress(ind) {
  var t = _ppBizNum(ind.target), a = _ppBizNum(ind.actual);
  if (!t || a === null) return null;
  return Math.round(a / t * 100);
}
// 状态推导（Tiger 定稿）：正向=完成率≥时间进度→进行中、落后→预警；逆向=实际≤目标→进行中、超标→预警
function _ppBizStatus(ind) {
  var t = _ppBizNum(ind.target), a = _ppBizNum(ind.actual);
  if (ind.direction === 'down') {
    if (t === null || a === null) return { text: '待填写', cls: 'idle' };
    return a > t ? { text: '预警', cls: 'warn' } : { text: '进行中', cls: 'ok' };
  }
  var p = _ppBizProgress(ind);
  if (p === null) return { text: '待填写', cls: 'idle' };
  var timeProg = Math.round((new Date().getMonth() + 1) / 12 * 100);
  return p >= timeProg ? { text: '进行中', cls: 'ok' } : { text: '预警', cls: 'warn' };
}
// 圆环=正向指标完成率均值（Tiger 定稿，成本费用率管控指标不计入；V0.7.3t 起按查看者可见指标计算）
function _ppBizGauge(inds) {
  var ups = [];
  inds = inds || [];
  for (var i = 0; i < inds.length; i++) {
    if (inds[i].direction === 'down') continue;
    var p = _ppBizProgress(inds[i]);
    if (p !== null) ups.push(p);
  }
  if (!ups.length) return null;
  var sum = 0; for (var i = 0; i < ups.length; i++) sum += ups[i];
  return Math.round(sum / ups.length);
}
// ★ Tiger 2027-01-01 V0.7.3x：指标级可见授权——默认授权集规则定稿——
// ind.visibleTo = undefined（未配置）：董事长 / 中心级负责人 默认可见；经理级默认不开放；总经理本人恒可见；
// ind.visibleTo = []：GM 明确不授权任何人 → 仅总经理本人可见；
// ind.visibleTo = [姓名...]：仅名单内人员 + 总经理本人可见。
function _ppBizIndVisible(ind, viewerUid) {
  var u = (viewerUid && typeof USERS !== 'undefined' && USERS[viewerUid]) || (typeof currentUser !== 'undefined' ? currentUser : null) || {};
  if (/总经理/.test(u.position || '')) return true;
  if (!Array.isArray(ind.visibleTo)) {
    var orgRole = (typeof getUserOrgRole === 'function') ? getUserOrgRole(u) : 'staff';
    return orgRole === 'chairman' || orgRole === 'center_head';
  }
  return ind.visibleTo.indexOf(u.name || '') >= 0;
}
// 有效授权名单（未配置时 = 默认授权集：董事长+中心负责人）
function _ppBizEffectiveAuth(ind) {
  if (Array.isArray(ind.visibleTo)) return ind.visibleTo;
  var cands = _ppBizAuthCandidates();
  var out = [];
  for (var i = 0; i < cands.length; i++) {
    if (cands[i].role === 'chairman' || cands[i].role === 'center_head') out.push(cands[i].name);
  }
  return out;
}
// 授权候选：董事长 / 中心负责人 / 部门经理级 / 主管级（总经理本人恒可见不入候选；其他员工不出现）
// ★ V0.7.4：主管（module_manager 或岗位含「主管」）纳入候选，三列展示（Tiger 定稿）
function _ppBizAuthCandidates() {
  var list = [], seen = {};
  if (typeof USERS === 'undefined') return list;
  for (var uid in USERS) {
    var u = USERS[uid];
    if (!u || !u.name || seen[u.name]) continue;
    var orgRole = (typeof getUserOrgRole === 'function') ? getUserOrgRole(u) : 'staff';
    if (orgRole !== 'chairman' && orgRole !== 'center_head' && orgRole !== 'dept_manager' && orgRole !== 'module_manager') continue;
    seen[u.name] = 1;
    // 主管细分：岗位含「主管」且不含 经理/总监/负责人 → 主管列（org_role 未细分时的兜底识别）
    var colRole = orgRole;
    if (orgRole === 'dept_manager' && /主管/.test(u.position || '') && !/经理|总监|负责人/.test(u.position || '')) colRole = 'module_manager';
    list.push({ name: u.name, position: u.position || '', role: colRole });
  }
  var order = { chairman: 0, center_head: 1, dept_manager: 2, module_manager: 3 };
  list.sort(function (a, b) { return (order[a.role] - order[b.role]) || (a.name < b.name ? -1 : 1); });
  return list;
}
// GM 眼睛按钮 → 授权弹层（毛玻璃，与下拉面板同款；勾选即保存，关闭时刷新角标）
var _ppBizAuthPanel = null;
var _ppBizAuthDocDown = null;
var _ppBizAuthScroll = null;
function _ppBizAuthCleanup() {
  if (_ppBizAuthDocDown) { document.removeEventListener('click', _ppBizAuthDocDown); _ppBizAuthDocDown = null; }
  if (_ppBizAuthScroll) { window.removeEventListener('scroll', _ppBizAuthScroll, true); _ppBizAuthScroll = null; }
}
function ppBizCloseAuthPanel() {
  if (!_ppBizAuthPanel) return;
  _ppBizAuthCleanup();
  try { _ppBizAuthPanel.remove(); } catch (e) {}
  _ppBizAuthPanel = null;
  ppRenderView();
}
function ppBizOpenAuthPanel(btn, idx) {
  var data = _ppBizState.data; if (!data) return;
  var ind = data.indicators[idx]; if (!ind) return;
  // 已有面板：清理监听器 + 移除（不走 ppBizCloseAuthPanel，避免 re-render 销毁当前 btn 引用）
  if (_ppBizAuthPanel) { _ppBizAuthCleanup(); try { _ppBizAuthPanel.remove(); } catch (e) {} _ppBizAuthPanel = null; }
  var panel = document.createElement('div');
  panel.className = 'pp-biz-auth-panel';
  var cands = _ppBizAuthCandidates();
  // ★ V0.7.3x：默认授权集（未配置时董事长/中心负责人默认勾选，经理级默认不开放）
  var effAuth = _ppBizEffectiveAuth(ind);
  var html = '<div class="pp-biz-auth-title">可见范围授权 · ' + _h(ind.name || '指标') + '</div>' +
    '<div class="pp-biz-auth-desc">董事长、总经理与中心级负责人默认已授权；经理级员工默认不开放。取消勾选即收回授权；全部取消时仅总经理本人可见。</div>';
  if (!cands.length) html += '<div class="pp-biz-auth-empty">暂无可授权人员（候选范围：董事长 / 中心负责人 / 部门经理级）</div>';
  // ★ V0.7.4：三列布局——中心级及以上（董事长+中心负责人）| 经理级员工 | 主管级员工（Tiger 定稿，主管单独一列在经理右边）
  var roleLabel2 = { chairman: '董事长', center_head: '中心负责人', dept_manager: '经理', module_manager: '主管' };
  var colCore = [], colMgr = [], colSup = [];
  for (var ci = 0; ci < cands.length; ci++) {
    if (cands[ci].role === 'module_manager') colSup.push(cands[ci]);
    else if (cands[ci].role === 'dept_manager') colMgr.push(cands[ci]);
    else colCore.push(cands[ci]);
  }
  function optHtml(c) {
    var checked = effAuth.indexOf(c.name) >= 0;
    return '<label class="pp-biz-auth-opt"><input type="checkbox" data-auth-name="' + _h(c.name) + '"' + (checked ? ' checked' : '') + '><span class="pp-biz-auth-name">' + _h(c.name) + '</span><span class="pp-biz-auth-role">' + _h(c.position || roleLabel2[c.role] || '') + '</span></label>';
  }
  if (cands.length) {
    html += '<div class="pp-biz-auth-cols"><div class="pp-biz-auth-col"><div class="pp-biz-auth-col-title">中心级及以上</div>';
    for (var i = 0; i < colCore.length; i++) html += optHtml(colCore[i]);
    if (!colCore.length) html += '<div class="pp-biz-auth-empty">暂无</div>';
    html += '</div><div class="pp-biz-auth-col"><div class="pp-biz-auth-col-title">经理级员工</div>';
    for (var j = 0; j < colMgr.length; j++) html += optHtml(colMgr[j]);
    if (!colMgr.length) html += '<div class="pp-biz-auth-empty">暂无</div>';
    html += '</div><div class="pp-biz-auth-col"><div class="pp-biz-auth-col-title">主管级员工</div>';
    for (var k = 0; k < colSup.length; k++) html += optHtml(colSup[k]);
    if (!colSup.length) html += '<div class="pp-biz-auth-empty">暂无</div>';
    html += '</div></div>';
  }
  panel.innerHTML = html;
  panel.addEventListener('click', function (e) { e.stopPropagation(); });
  panel.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || !t.dataset || !t.dataset.authName) return;
    // ★ V0.7.3x：首次变更先把「默认授权集」落成数组再增删——避免取消一个默认勾选人变成全员不可见
    if (!Array.isArray(ind.visibleTo)) ind.visibleTo = _ppBizEffectiveAuth(ind).slice();
    var pos = ind.visibleTo.indexOf(t.dataset.authName);
    if (t.checked && pos < 0) ind.visibleTo.push(t.dataset.authName);
    if (!t.checked && pos >= 0) ind.visibleTo.splice(pos, 1);
    _ppBizPersist(); // 勾选即保存（防抖上云），关闭弹层时才 re-render 刷新角标
  });
  document.body.appendChild(panel);
  var rect = btn.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(rect.left - 60, window.innerWidth - 572)) + 'px';
  panel.style.top = (rect.bottom + 6) + 'px';
  _ppBizAuthPanel = panel;
  // ★ V0.7.3x：外部点击关闭——但点击任一眼睛按钮属「切换/再开」，不触发关闭（修复二次点击无反应 BUG：
  // 旧版 {once:true} 监听器残留，第二次点眼睛时新面板刚开就被旧监听器瞬关）
  _ppBizAuthDocDown = function (e) {
    if (panel.contains(e.target)) return;
    if (e.target && e.target.closest && e.target.closest('.pp-biz-eye')) return;
    ppBizCloseAuthPanel();
  };
  // ★ V0.7.3w：页面滚动时关闭弹层（fixed 定位脱离锚点悬空修复；面板自身滚动除外）
  _ppBizAuthScroll = function (e) {
    if (e && e.target && panel.contains(e.target)) return;
    ppBizCloseAuthPanel();
  };
  setTimeout(function () {
    document.addEventListener('click', _ppBizAuthDocDown);
    window.addEventListener('scroll', _ppBizAuthScroll, true);
  }, 0);
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { ppBizCloseAuthPanel(); document.removeEventListener('keydown', esc); } });
}
// ★ Tiger 2027-01-01 V0.7.3u：完成率条四档配色（Tiger 定稿公式，与状态徽章解耦）——
// 优于目标=绿 #AEC60C；完成率≤70%（逆向=超标>30%）=红 #FF4B4B；完成率≤80%（逆向=超标>20%）=黄 #FFCF66；其余=浅蓝
function _ppBizBarCls(ind) {
  var t = _ppBizNum(ind.target), a = _ppBizNum(ind.actual);
  if (t === null || a === null || !t) return '';
  if (ind.direction === 'down') {
    if (a <= t) return ' done';
    var r = a / t;
    if (r > 1.3) return ' warn';
    if (r > 1.2) return ' mid';
    return '';
  }
  var p = a / t * 100;
  if (p >= 100) return ' done';
  if (p <= 70) return ' warn';
  if (p <= 80) return ' mid';
  return '';
}
// ---------- 经营业绩区渲染（image 1：圆环+副标题+指标表） ----------
function _ppRenderBizSection(plan) {
  if (!plan || plan.mode !== 'year') return '';
  var role = _ppExecRole(plan);
  var viewerUid = (typeof currentUser !== 'undefined' && currentUser && currentUser._uid) || '';
  // ★ V0.7.3t：归属人闸门不变；查看者闸门改用 _ppBizViewerOK（含董事长/部门经理级，配套指标级授权）
  if (!role.ownerOK || !_ppBizViewerOK(viewerUid)) return '';
  if (_ppBizState.year !== plan.year || viewerUid !== _ppBizState.viewer) return '';
  if (_ppBizState.status === 'loading') return '<div class="qi-status" role="status">正在读取年度经营指标…</div>';
  if (_ppBizState.status === 'error') return '<div class="qi-status" role="status">暂时无法读取年度经营指标。<button type="button" onclick="_ppBizLoad(_ppState.year);ppRenderView()">重新读取</button></div>';
  var data = _ppBizState.data || _ppBizDefaults();
  var editable = role.canEditBiz;
  // ★ V0.7.3t：按查看者过滤可见指标（GM 全见；被授权人只见授权行；未配置指标管理层默认可见）
  var allInds = data.indicators || [];
  var inds = editable ? allInds : allInds.filter(function (x) { return _ppBizIndVisible(x, viewerUid); });
  // 非 GM 且无任何可见指标 → 整块不渲染（不留空壳）
  if (!editable && !inds.length) return '';
  var gauge = _ppBizGauge(inds);
  // ★ V0.7.3v：圆环配色与完成率条四档逻辑一致（绿≥100 / 黄≤80 / 红≤70 / 浅蓝其余）
  var gaugeColor = gauge === null ? '#E5EDF2' : gauge >= 100 ? '#AEC60C' : gauge <= 70 ? '#FF4B4B' : gauge <= 80 ? '#FFCF66' : '#6FA8DC';
  // 圆环 SVG（周长 2πr，r=52）
  var R = 52, C = Math.round(2 * Math.PI * R);
  var dash = gauge === null ? 0 : Math.round(C * Math.min(gauge, 100) / 100);
  var html = '<section class="pp-biz-wrap"><div class="pp-card-head"><span class="pp-card-title"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15l4-6 3 3 4-7"/></svg>经营业绩</span><span class="pp-card-sub">以经营结果为导向 · 可量化 KPI' + (editable ? '（总经理可编辑，全员实时同步）' : '（总经理录入 · 实时同步）') + '</span></div>';
  html += '<div class="pp-biz-body"><div class="pp-biz-gauge"><svg viewBox="0 0 130 130" width="120" height="120"><circle cx="65" cy="65" r="' + R + '" fill="none" stroke="#E5EDF2" stroke-width="12"/><circle cx="65" cy="65" r="' + R + '" fill="none" stroke="' + gaugeColor + '" stroke-width="12" stroke-linecap="round" stroke-dasharray="' + dash + ' ' + C + '" transform="rotate(-90 65 65)"/><text x="65" y="62" text-anchor="middle" font-size="20" font-weight="700" fill="#17324D">' + (gauge === null ? '—' : gauge + '%') + '</text><text x="65" y="80" text-anchor="middle" font-size="9" fill="#8AA0B4">年度完成率</text></svg>';
  // ★ V0.7.3v：圆环下方固定显示「计算逻辑」解释行（Tiger：此位置用于解释上面数据的计算逻辑）
  var parts = [];
  for (var gi = 0; gi < inds.length; gi++) {
    if (inds[gi].direction === 'down') continue;
    var gp = _ppBizProgress(inds[gi]);
    if (gp !== null) parts.push(inds[gi].name + ' ' + gp + '%');
  }
  var downNames = [];
  for (var gi2 = 0; gi2 < inds.length; gi2++) { if (inds[gi2].direction === 'down') downNames.push(inds[gi2].name); }
  var noteText = parts.length
    ? '年度完成率 = 正向指标完成率均值（' + parts.join(' · ') + '）' + (downNames.length ? '；' + downNames.join('、') + '为逆向管控指标，不计入' : '')
    : '年度完成率 = 各正向指标完成率的算术平均值，填写目标与实际后自动计算' + (downNames.length ? '；' + downNames.join('、') + '为逆向管控指标，不计入' : '');
  html += '<div class="pp-biz-gauge-note">' + _h(noteText) + '</div>';
  var subVal = data.subtitle || '';
  html += editable
    ? '<div class="pp-biz-subtitle"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/></svg><input class="pp-biz-subtitle-input" data-biz-field="subtitle" value="' + _h(subVal) + '" placeholder="年度目标一句话（如：营收同比增15%）" onblur="ppBizEdit(this)"></div>'
    : (subVal ? '<div class="pp-biz-subtitle"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/></svg>' + _h(subVal) + '</div>' : '');
  html += '</div><div class="pp-biz-table-wrap"><table class="pp-biz-table"><colgroup><col style="width:150px"><col style="width:76px"><col style="width:76px"><col style="width:160px"><col style="width:88px"><col style="width:72px"><col style="width:64px"></colgroup><thead><tr><th>经营指标<span class="pp-biz-guide-ico" onmouseenter="ppBizGuideShow(this)" onmouseleave="_ppBizGuideScheduleHide()"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.8.7 1.3 1.5 1.5 2.5h5c.2-1 .7-1.8 1.5-2.5A6 6 0 0 0 12 3z"/></svg></span></th><th>年度目标</th><th>当前实际</th><th>完成率</th><th>目标差异</th><th>责任部门</th><th>状态</th></tr></thead><tbody>';
  for (var i = 0; i < inds.length; i++) {
    var ind = inds[i];
    var p = _ppBizProgress(ind);
    var st = _ppBizStatus(ind);
    // ★ Tiger 2027-01-01 V0.7.3u：完成率条四档配色（绿/黄/红/浅蓝，见 _ppBizBarCls）
    var barCls = _ppBizBarCls(ind);
    var bar = p === null
      ? '<span class="pp-team-empty">—</span>'
      : '<div class="pp-progress"><div class="pp-progress-track"><div class="pp-progress-fill' + barCls + '" style="width:' + Math.min(p, 100) + '%"></div></div><span class="pp-progress-num">' + p + '%</span></div>';
    // 指标名：GM 可编辑（input + 眼睛授权 + 删除），只读用户悬停显示「计算逻辑+决策意义」毛玻璃弹层
    var nameCell;
    // ★ V0.7.4：释义弹窗改 JS 动态面板（fixed 定位 append body，彻底摆脱表格 overflow 裁切；
    // 下方空间不足自动向上翻，底边缘永不被隐藏）——GM 态/只读态统一 onmouseenter/onmouseleave
    var tipAttrs = ' data-tip-key="' + _h(ind.key || '') + '" data-tip-name="' + _h(ind.name || '') + '" onmouseenter="ppBizTipShow(this)" onmouseleave="ppBizTipHide()"';
    if (editable) {
      // ★ V0.7.3x：角标=有效授权人数（未配置时=默认授权集：董事长+中心负责人人数）
      var authCnt = _ppBizEffectiveAuth(ind).length;
      var eyeCls = authCnt > 0 ? ' pp-biz-eye--set' : ' pp-biz-eye--none';
      nameCell = '<div class="pp-biz-name-edit"><span class="pp-biz-ind-name pp-biz-ind-name--edit"' + tipAttrs + '>' +
        '<input class="pp-biz-input pp-biz-input--name" data-biz-idx="' + i + '" data-biz-field="name" value="' + _h(ind.name || '') + '" placeholder="输入或点选建议指标" onfocus="ppBizSuggest(this)" onblur="ppBizEdit(this)"></span>' +
        '<button class="pp-biz-eye' + eyeCls + '" title="可见范围授权" onclick="ppBizOpenAuthPanel(this,' + i + ')"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>' + (authCnt > 0 ? '<span class="pp-biz-eye-num">' + authCnt + '</span>' : '<span class="pp-biz-eye-num">0</span>') + '</button>' +
        '<button class="pp-biz-row-del" title="删除该指标" onclick="ppBizRemoveIndicator(' + i + ')"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M5 12h14"/></svg></button></div>';
    } else {
      nameCell = '<span class="pp-biz-ind-name"' + tipAttrs + '>' + _h(ind.name || '—') + '</span>';
    }
    var targetCell = editable ? '<input class="pp-biz-input" data-biz-idx="' + i + '" data-biz-field="target" value="' + _h(ind.target || '') + '" placeholder="目标" onblur="ppBizEdit(this)">' : _ppBizFmt(ind.target, ind.unit);
    var actualCell = editable ? '<input class="pp-biz-input" data-biz-idx="' + i + '" data-biz-field="actual" value="' + _h(ind.actual || '') + '" placeholder="实际" onblur="ppBizEdit(this)">' : _ppBizFmt(ind.actual, ind.unit);
    var deptCell = editable ? '<input class="pp-biz-input pp-biz-input--dept" data-biz-idx="' + i + '" data-biz-field="dept" value="' + _h(ind.dept || '') + '" onblur="ppBizEdit(this)">' : _h(ind.dept || '—');
    html += '<tr><td>' + nameCell + '</td><td>' + targetCell + '</td><td>' + actualCell + '</td><td>' + bar + '</td><td>' + _ppBizGap(ind) + '</td><td>' + deptCell + '</td><td><span class="pp-biz-badge pp-biz-badge--' + st.cls + '">' + st.text + '</span></td></tr>';
  }
  // ★ GM 专属：表尾「+ 添加指标」行（周计划 +/- 同款交互）
  if (editable) {
    html += '<tr class="pp-biz-add-row" onclick="ppBizAddIndicator()"><td colspan="7"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>添加指标</td></tr>';
  }
  html += '</tbody></table></div></div></section>';
  return html;
}

// ★ V0.7.4：指标释义 JS 动态面板（Tiger：弹窗位置自适应，底边缘永不被隐藏）——
// fixed 定位 append 到 body（摆脱表格容器 overflow 裁切）；默认向下展开，下方空间不足自动向上翻；右边界保护。
var _ppBizTipPanel = null;
function ppBizTipHide() {
  if (_ppBizTipPanel) { try { _ppBizTipPanel.remove(); } catch (e) {} _ppBizTipPanel = null; }
}
function ppBizTipShow(el) {
  ppBizTipHide();
  var tip = _ppBizTipFor({ key: el.dataset.tipKey || '', name: el.dataset.tipName || '' });
  var panel = document.createElement('div');
  panel.className = 'pp-biz-ind-tip pp-biz-ind-tip--live';
  panel.innerHTML = '<span class="pp-biz-ind-tip-title">' + _h(el.dataset.tipName || '指标') + '</span>' +
    '<span class="pp-biz-ind-tip-label">计算逻辑</span><span class="pp-biz-ind-tip-text">' + _h(tip.calc) + '</span>' +
    '<span class="pp-biz-ind-tip-label">经营决策意义</span><span class="pp-biz-ind-tip-text">' + _h(tip.meaning) + '</span>';
  document.body.appendChild(panel);
  var rect = el.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 476)) + 'px';
  var ph = panel.offsetHeight || 180;
  var topDown = rect.bottom + 8;
  panel.style.top = ((topDown + ph <= window.innerHeight - 8) ? topDown : Math.max(8, rect.top - ph - 8)) + 'px';
  _ppBizTipPanel = panel;
}

// ★ V0.7.3v：GM 指标名 focus → 建议指标下拉（毛玻璃，可直选带默认单位/方向，也可手输自定义）
var _ppBizSugPanel = null;
function ppBizCloseSuggest() {
  if (_ppBizSugPanel) { try { _ppBizSugPanel.remove(); } catch (e) {} _ppBizSugPanel = null; }
}
function ppBizSuggest(input) {
  ppBizCloseSuggest();
  var data = _ppBizState.data; if (!data) return;
  var idx = parseInt(input.dataset.bizIdx, 10);
  var ind = data.indicators[idx]; if (!ind) return;
  // 排除当前已存在的同名指标，避免重复
  var exists = {};
  for (var i = 0; i < data.indicators.length; i++) { if (i !== idx && data.indicators[i].name) exists[data.indicators[i].name] = 1; }
  var panel = document.createElement('div');
  panel.className = 'pp-biz-sug-panel';
  var html = '<div class="pp-biz-sug-title">建议指标（点击直选，或直接输入自定义）</div>';
  var has = false;
  for (var s = 0; s < _PP_BIZ_SUGGESTED.length; s++) {
    var sg = _PP_BIZ_SUGGESTED[s];
    if (exists[sg.name] || sg.name === ind.name) continue;
    has = true;
    html += '<div class="pp-biz-sug-item" data-sug="' + s + '"><span class="pp-biz-sug-name">' + _h(sg.name) + '</span><span class="pp-biz-sug-meaning">' + _h(sg.meaning) + '</span></div>';
  }
  if (!has) html += '<div class="pp-biz-sug-empty">建议指标已全部在表中，可直接输入自定义指标</div>';
  panel.innerHTML = html;
  // mousedown 阻止 input blur 先行（点选优先于保存）
  panel.addEventListener('mousedown', function (e) { e.preventDefault(); });
  panel.addEventListener('click', function (e) {
    var item = e.target.closest ? e.target.closest('.pp-biz-sug-item') : null;
    if (!item) return;
    var sg = _PP_BIZ_SUGGESTED[parseInt(item.dataset.sug, 10)];
    if (!sg) return;
    ind.name = sg.name;
    if (!ind.target && !ind.actual) { ind.unit = sg.unit; ind.direction = sg.direction; }
    input.value = sg.name;
    _ppBizPersist();
    ppBizCloseSuggest();
    ppRenderView();
  });
  document.body.appendChild(panel);
  var rect = input.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 316)) + 'px';
  var ph = Math.min(panel.offsetHeight || 300, 300);
  var topDown = rect.bottom + 4;
  panel.style.top = ((topDown + ph <= window.innerHeight - 8) ? topDown : Math.max(4, rect.top - ph - 4)) + 'px';
  _ppBizSugPanel = panel;
  // ★ V0.7.3w：页面滚动时关闭（面板自身滚动除外）
  function onScrollSug(e) { if (e && e.target && panel.contains && panel.contains(e.target)) return; window.removeEventListener('scroll', onScrollSug, true); ppBizCloseSuggest(); }
  setTimeout(function () {
    document.addEventListener('click', ppBizCloseSuggest, { once: true });
    window.addEventListener('scroll', onScrollSug, true);
  }, 0);
}

// ★ Tiger 2027-01-01 V0.7.4b：经营指标学习参考库（研产销一体化·医疗器械企业战略性 KPI）——
// 「经营指标」表头悬停弹出：指标 / 定义 / 计算逻辑 / 优秀企业参考值，供 GM 设定指标时学习找灵感。
var _PP_BIZ_KPI_GUIDE = [
  { name: '营业收入增长率', def: '本期营收相对上期的增长幅度，经营扩张速度的直接体现。', calc: '（本期营收 − 上期营收）÷ 上期营收 × 100%', range: '10%~25%；成长期优秀企业 ≥20%' },
  { name: '毛利率', def: '扣除直接成本后的盈利空间，产品竞争力与定价权。', calc: '（营业收入 − 直接成本）÷ 营业收入 × 100%', range: '医疗器械制造 45%~65%' },
  { name: '净利润率', def: '最终盈利占收入的比例，盈利质量的终极检验。', calc: '净利润 ÷ 营业收入 × 100%', range: '10%~20%' },
  { name: '净资产收益率（ROE）', def: '股东投入资本的回报效率，资本运用的核心标尺。', calc: '净利润 ÷ 平均净资产 × 100%', range: '12%~20%' },
  { name: '研发投入占比', def: '研发费用占营收的比重，对未来竞争力的投入强度。', calc: '研发费用 ÷ 营业收入 × 100%', range: '6%~15%，创新型企业偏高' },
  { name: '人均产值', def: '员工平均创造的年营业收入，人效核心指标。', calc: '营业收入 ÷ 平均在职员工数', range: '80万~200万元 / 人·年' },
  { name: '订单准时交付率', def: '按承诺日期交付的订单占比，交付信誉。', calc: '准时交付订单数 ÷ 订单总数 × 100%', range: '≥95%，优秀 ≥98%' },
  { name: '产品一次合格率', def: '一次检验即合格的产品占比，质量能力综合体现。', calc: '一次检验合格数 ÷ 报检总数 × 100%', range: '≥98.5%，优秀 ≥99.5%' },
  { name: '质量客诉率', def: '交付后发生客诉的批次占比，逆向质量警报。', calc: '客诉批次 ÷ 交付总批次 × 100%', range: '≤1%，优秀 ≤0.3%' },
  { name: '库存周转率', def: '库存一年内的周转次数，运营效率与资金占用。', calc: '销售成本 ÷ 平均库存余额', range: '4~8 次/年' },
  { name: '应收账款周转天数（DSO）', def: '从确认收入到实际回款的平均天数。', calc: '365 ÷（营业收入 ÷ 平均应收账款）', range: '≤60 天，优秀 ≤45 天' },
  { name: '现金转换周期（CCC）', def: '现金投入生产到收回货款的完整周期，越短越好。', calc: '存货周转天数 + 应收周转天数 − 应付周转天数', range: '≤90 天' },
  { name: '客户满意度（NPS）', def: '客户推荐意愿净值，领先于复购与转介绍。', calc: '推荐者占比 − 贬损者占比（定期调研）', range: '≥30 分，优秀 ≥50 分' },
  { name: '市场占有率', def: '公司在目标细分市场的份额，竞争地位量化。', calc: '公司销售额 ÷ 目标市场总规模 × 100%', range: '细分领域前三为优' },
  { name: '关键人才保留率', def: '关键岗位人才的留存水平，组织能力根基。', calc: '（期初关键人才数 − 流失数）÷ 期初数 × 100%', range: '≥90%' },
  { name: '安全生产事故数', def: '统计期内安全生产事故发生起数，逆向红线指标。', calc: '按实际发生起数统计（含未遂重大险情）', range: '0 起（红线，一票否决）' }
];
// 参考库面板（宽版 720px 表格布局，减少滚动；图标与面板间 180ms 容错延迟，可移入面板阅读）
var _ppBizGuidePanel = null;
var _ppBizGuideTimer = null;
var _ppBizGuideTrigger = null;
// ★ V0.7.4k（Tiger 2027-01-01）：页面滚动时面板跟随「经营指标」表头 reposition（fixed 不再脱节）；触发器滚出视口或被重绘移除则收起
function _ppBizGuidePosition() {
  if (!_ppBizGuidePanel || !_ppBizGuideTrigger) return;
  if (typeof document === 'undefined' || !document.contains(_ppBizGuideTrigger)) { ppBizGuideHideNow(); return; }
  var rect = _ppBizGuideTrigger.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > window.innerHeight) { ppBizGuideHideNow(); return; }
  var gLeft = Math.max(8, rect.left - 40);
  var gWidth = Math.max(720, window.innerWidth - gLeft - 16);
  _ppBizGuidePanel.style.left = gLeft + 'px';
  _ppBizGuidePanel.style.width = gWidth + 'px';
  _ppBizGuidePanel.style.top = (rect.bottom + 6) + 'px';
}
function _ppBizGuideOnScroll() { _ppBizGuidePosition(); }
function ppBizGuideHideNow() {
  if (_ppBizGuideTimer) { clearTimeout(_ppBizGuideTimer); _ppBizGuideTimer = null; }
  if (typeof window !== 'undefined') {
    window.removeEventListener('scroll', _ppBizGuideOnScroll, true);
    window.removeEventListener('resize', _ppBizGuideOnScroll);
  }
  _ppBizGuideTrigger = null;
  if (_ppBizGuidePanel) { try { _ppBizGuidePanel.remove(); } catch (e) {} _ppBizGuidePanel = null; }
}
function _ppBizGuideScheduleHide() {
  if (_ppBizGuideTimer) clearTimeout(_ppBizGuideTimer);
  _ppBizGuideTimer = setTimeout(ppBizGuideHideNow, 180);
}
function ppBizGuideShow(el) {
  if (_ppBizGuideTimer) { clearTimeout(_ppBizGuideTimer); _ppBizGuideTimer = null; }
  if (_ppBizGuidePanel) return;
  var panel = document.createElement('div');
  panel.className = 'pp-biz-guide-panel';
  var html = '<div class="pp-biz-guide-title">研产销一体化企业 · 战略性经营指标参考</div>' +
    '<div class="pp-biz-guide-desc">参考值为行业经验区间（医疗器械研产销一体化口径），仅供设定年度目标时学习参考，请结合公司发展阶段与战略重点调整。</div>' +
    '<table class="pp-biz-guide-table"><colgroup><col style="width:128px"><col style="width:200px"><col style="width:196px"><col style="width:158px"></colgroup>' +
    '<thead><tr><th>指标</th><th>定义</th><th>计算逻辑</th><th>优秀企业参考值</th></tr></thead><tbody>';
  for (var i = 0; i < _PP_BIZ_KPI_GUIDE.length; i++) {
    var k = _PP_BIZ_KPI_GUIDE[i];
    html += '<tr><td class="g-name">' + _h(k.name) + '</td><td>' + _h(k.def) + '</td><td>' + _h(k.calc) + '</td><td class="g-range">' + _h(k.range) + '</td></tr>';
  }
  html += '</tbody></table>';
  panel.innerHTML = html;
  panel.addEventListener('mouseenter', function () { if (_ppBizGuideTimer) { clearTimeout(_ppBizGuideTimer); _ppBizGuideTimer = null; } });
  panel.addEventListener('mouseleave', _ppBizGuideScheduleHide);
  document.body.appendChild(panel);
  _ppBizGuideTrigger = el;
  _ppBizGuidePanel = panel;
  _ppBizGuidePosition();
  // 滚动（捕获阶段含内层 .wp-page-scroll 滚动容器）与窗口缩放时跟随表头
  window.addEventListener('scroll', _ppBizGuideOnScroll, true);
  window.addEventListener('resize', _ppBizGuideOnScroll);
}

// ---------- 目标对齐地图数据（读 hwm_annual_priorities 现成表，自给自足不依赖模块状态） ----------
var _ppAlignState = { year: null, company: [], dept: [], deptName: '', status: 'idle', expanded: false };
function _ppAlignFetch(plan) {
  if (!plan || plan.mode !== 'year' || typeof supabase === 'undefined' || !supabase || !supabase.from) return;
  var y = plan.year, dept = plan.dept || '';
  if (_ppAlignState.year === y && _ppAlignState.deptName === dept && _ppAlignState.status === 'ready') return;
  _ppAlignState.year = y; _ppAlignState.deptName = dept; _ppAlignState.status = 'loading';
  supabase.from('hwm_annual_priorities').select('*').eq('year', y).then(function (resp) {
    if (resp.error) { _ppAlignState.status = 'error'; return; }
    var rows = resp.data || [];
    var company = [], deptItems = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (r.scope === 'company') company = Array.isArray(r.items) ? r.items : [];
      if (r.scope === 'dept' && r.scope_key === dept) deptItems = Array.isArray(r.items) ? r.items : [];
    }
    _ppAlignState.company = company; _ppAlignState.dept = deptItems; _ppAlignState.status = 'ready';
    if (!_ppState.editCell) ppRenderView();
  });
}
function _ppFirstNonEmpty(items) { for (var i = 0; i < (items || []).length; i++) { if (String(items[i] || '').trim()) return items[i]; } return ''; }
function ppToggleAlignDetail() { _ppAlignState.expanded = !_ppAlignState.expanded; ppRenderView(); }

// ---------- 功能区渲染（image 2：统计卡 + 目标对齐地图 + 预警与待办卡） ----------
// 预警列表展开/收起状态（V0.7.3r）
var _ppAlertExpanded = false;
function ppToggleAlertDetail() { _ppAlertExpanded = !_ppAlertExpanded; ppRenderView(); }
function _ppRenderCockpitSection(plan) {
  if (!plan || plan.mode !== 'year') return '';
  var role = _ppExecRole(plan);
  if (!role.show) return '';
  var tasks = plan.tasks || [];
  var total = 0, done = 0, doing = 0, strategic = 0;
  for (var i = 0; i < tasks.length; i++) {
    var t = tasks[i]; if (!t || !t.work || !String(t.work).trim()) continue;
    total++;
    if (t.bizMetric) strategic++;
    if (t.status === '已完成') done++;
    else if (t.status === '进行中') doing++;
  }
  var ownerUid = (typeof _getWPPlanOwnerUid === 'function') ? _getWPPlanOwnerUid(plan) : '';
  var periodId = _ppCollabPeriodId(plan);
  var pending = 0;
  if (typeof _wpCollabRequests !== 'undefined' && Array.isArray(_wpCollabRequests)) {
    for (var r = 0; r < _wpCollabRequests.length; r++) {
      var cr = _wpCollabRequests[r];
      if (cr && cr.week_id === periodId && cr.owner_uid === ownerUid && cr.status === 'pending') pending++;
    }
  }
  var html = '<section class="pp-cockpit-wrap">';
  // ---------- 5 个统计卡 ----------
  var stats = [
    { num: strategic, label: '年度战略目标', cls: 'blue', svg: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>' },
    { num: total, label: '重点工作', cls: 'purple', svg: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 12l2 2 4-4"/>' },
    { num: done, label: '已完成', cls: 'green', svg: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/>' },
    { num: doing, label: '进行中', cls: 'orange', svg: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' },
    { num: pending, label: '待协调', cls: 'red', svg: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="13"/><line x1="12" y1="16.5" x2="12.01" y2="16.5"/>' }
  ];
  html += '<div class="pp-stat-row">';
  for (i = 0; i < stats.length; i++) {
    html += '<div class="pp-stat-card"><div class="pp-stat-icon pp-stat-icon--' + stats[i].cls + '"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + stats[i].svg + '</svg></div><div class="pp-stat-body"><div class="pp-stat-num">' + stats[i].num + '</div><div class="pp-stat-label">' + stats[i].label + '</div></div></div>';
  }
  html += '</div>';
  // ---------- 目标对齐地图 + 我的团队紧凑卡 ----------
  html += '<div class="pp-cockpit-grid">';
  var companyTitle = _ppFirstNonEmpty(_ppAlignState.company) || '待总经理发布';
  var deptTitle = _ppFirstNonEmpty(_ppAlignState.dept) || '待中心负责人发布';
  var arrowSvg = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg>';
  html += '<div class="pp-align-card"><div class="pp-card-head"><span class="pp-card-title"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/></svg>目标对齐地图</span><span class="pp-team-more" onclick="ppToggleAlignDetail()">' + (_ppAlignState.expanded ? '收起' : '查看详情') + arrowSvg + '</span></div>';
  // ★ V0.7.3q：连接线改精准 SVG（中心垂直→横展→双侧垂落），三层盒子等宽 230px 居中对称，替代 CSS 边框拼凑（Tiger 反馈叠压难看）
  var trophySvg = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#B4690E" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h10v5a5 5 0 0 1-10 0V3z"/><path d="M7 5c-2 0-3.5 1-3.5 3s1.5 2.5 3.5 2.5"/><path d="M17 5c2 0 3.5 1 3.5 3s-1.5 2.5-3.5 2.5"/><path d="M12 13v3"/><path d="M8.5 19.5h7"/></svg>';
  var starSvg = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#B4690E" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l2.9 6.3 6.9.7-5.2 4.7 1.6 6.8-6.2-3.5-6.2 3.5 1.6-6.8L2.2 9l6.9-.7z"/></svg>';
  html += '<div class="pp-align-tree">';
  html += '<div class="pp-align-node pp-align-node--top">' + trophySvg + '<div class="pp-align-node-body"><div class="pp-align-node-title">公司战略目标</div><div class="pp-align-node-sub">' + _h(companyTitle) + '</div></div></div>';
  html += '<svg class="pp-align-connector" viewBox="0 0 484 18" width="484" height="18"><path d="M242 0 V5 M242 5 H115 V18 M242 5 H369 V18" fill="none" stroke="#B9CCDD" stroke-width="1.5"/></svg>';
  html += '<div class="pp-align-branches"><div class="pp-align-node"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15l4-6 3 3 4-7"/></svg><div class="pp-align-node-body"><div class="pp-align-node-title">业务发展目标</div><div class="pp-align-node-sub">实现业务持续增长</div></div></div><div class="pp-align-node"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg><div class="pp-align-node-body"><div class="pp-align-node-title">组织能力目标</div><div class="pp-align-node-sub">打造高效专业团队</div></div></div></div>';
  html += '<svg class="pp-align-connector" viewBox="0 0 24 18" width="24" height="18"><path d="M12 0 V18" fill="none" stroke="#B9CCDD" stroke-width="1.5"/></svg>';
  html += '<div class="pp-align-node pp-align-node--bottom">' + starSvg + '<div class="pp-align-node-body"><div class="pp-align-node-title">部门年度重点工作</div><div class="pp-align-node-sub">' + _h(deptTitle) + '</div></div></div>';
  html += '</div>';
  if (_ppAlignState.expanded) {
    html += '<div class="pp-align-detail"><div class="pp-align-detail-col"><div class="pp-align-detail-title">公司三件大事</div>';
    for (i = 0; i < 3; i++) html += '<div class="pp-align-detail-item">' + (String((_ppAlignState.company || [])[i] || '').trim() ? _h(_ppAlignState.company[i]) : '<span class="pp-team-empty">—</span>') + '</div>';
    html += '</div><div class="pp-align-detail-col"><div class="pp-align-detail-title">' + _h(plan.dept || '部门') + '三件大事</div>';
    for (i = 0; i < 3; i++) html += '<div class="pp-align-detail-item">' + (String((_ppAlignState.dept || [])[i] || '').trim() ? _h(_ppAlignState.dept[i]) : '<span class="pp-team-empty">—</span>') + '</div>';
    html += '</div></div>';
  }
  html += '</div>';
  // ---------- 预警与待办卡（V0.7.3r，Tiger 定稿方案A：右上角行动聚焦，与底部「我的团队」不再重复） ----------
  // 预警任务=本人计划延期交付/未完成（最多3条，超出「查看全部」就地展开）；待协调=本人发起协同待响应（含等待天数）
  var alerts = [];
  for (i = 0; i < tasks.length; i++) {
    var at = tasks[i];
    if (!at || !at.work || !String(at.work).trim()) continue;
    if (at.status === '延期交付' || at.status === '未完成') alerts.push(at);
  }
  var pendings = [];
  if (typeof _wpCollabRequests !== 'undefined' && Array.isArray(_wpCollabRequests)) {
    for (var ci = 0; ci < _wpCollabRequests.length; ci++) {
      var cr2 = _wpCollabRequests[ci];
      if (cr2 && cr2.week_id === periodId && cr2.owner_uid === ownerUid && cr2.status === 'pending') pendings.push(cr2);
    }
  }
  var bellSvg = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>';
  var triSvg = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
  var clockSvg = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  var okSvg = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/></svg>';
  html += '<div class="pp-align-card"><div class="pp-card-head"><span class="pp-card-title">' + bellSvg + '预警与待办</span><span class="pp-card-sub">延期 / 未完成 与 待协调事项</span>';
  if (alerts.length > 3) html += '<span class="pp-team-more" onclick="ppToggleAlertDetail()">' + (_ppAlertExpanded ? '收起' : '查看全部') + arrowSvg + '</span>';
  html += '</div>';
  if (!alerts.length) {
    html += '<div class="pp-alert-empty">' + okSvg + '暂无预警事项，一切按计划推进</div>';
  } else {
    var shownAlerts = _ppAlertExpanded ? alerts : alerts.slice(0, 3);
    html += '<div class="pp-alert-list">';
    for (i = 0; i < shownAlerts.length; i++) {
      var isRed = shownAlerts[i].status === '未完成';
      html += '<div class="pp-alert-row' + (isRed ? ' pp-alert-row--red' : '') + '">' + triSvg + '<span class="pp-alert-work">' + _h(shownAlerts[i].work) + '</span><span class="pp-mini-badge pp-mini-badge--' + (isRed ? 'red' : 'warn') + '">' + _h(shownAlerts[i].status) + '</span><span class="pp-alert-date">' + (shownAlerts[i].plannedDate ? _h(shownAlerts[i].plannedDate) : '') + '</span></div>';
    }
    html += '</div>';
  }
  if (pendings.length) {
    html += '<div class="pp-pending-block"><div class="pp-pending-title">' + clockSvg + '待协调（对方未响应）</div>';
    for (i = 0; i < pendings.length; i++) {
      var pd = pendings[i];
      var waitMs = Date.parse(pd.updated_at || '');
      var waitDays = isNaN(waitMs) ? '' : (Math.floor((Date.now() - waitMs) / 86400000) <= 0 ? '今天' : '等待 ' + Math.floor((Date.now() - waitMs) / 86400000) + ' 天');
      html += '<div class="pp-pending-row"><span class="pp-pending-name">' + _h(pd.receiver_name || '') + '</span><span class="pp-pending-work">' + _h((pd.task_snapshot && pd.task_snapshot.work) || '(无任务描述)') + '</span><span class="pp-pending-wait">' + waitDays + '</span></div>';
    }
    html += '</div>';
  }
  html += '</div></div></section>';
  return html;
}

// ---------- 共享 ----------
// ★ 各周期可见性键前缀（年度沿用既有 hwm_annual_ 约定，季度/月度独立隔离）
function _ppVisibilityPrefix() {
  if(window.hwmPlans)return hwmPlans.sharePrefix(_ppState.mode);
  return { year: 'hwm_annual_visibility_', quarter: 'hwm_quarter_visibility_', month: 'hwm_month_visibility_' }[_ppState.mode] || 'hwm_annual_visibility_';
}
function _ppVisibilityKey(name) { return _ppVisibilityPrefix() + (name || _ppUserName()); }
function togglePPSharedDropdown() {
  var dd = document.getElementById('ppSharedDropdown');
  if (!dd) return;
  if (dd.style.display === 'block') { dd.style.display = 'none'; _ppReturnDD(dd); return; }
  _ppRenderSharedDD();
  var trig = document.getElementById('ppSharedTrigger');
  _ppPortalDD(dd, trig);
}
function _ppRenderSharedDD() {
  var dd = document.getElementById('ppSharedDropdown');
  if (!dd) return;
  var me = _ppUserName();
  var shared = [];
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      var prefix = _ppVisibilityPrefix();
      if (k && k.indexOf(prefix) === 0) {
        var v = JSON.parse(localStorage.getItem(k) || '{}');
        if (v && Array.isArray(v.sharedTo) && v.sharedTo.indexOf(me) >= 0) shared.push(k.substring(prefix.length));
      }
    }
  } catch (e) {}
  var html = '<div class="wp-custom-option" onclick="selectPPShared(\'\')">我的计划</div>';
  if (!shared.length) html += '<div class="wp-custom-option" style="color:#9ca3af;cursor:default">暂无同事共享</div>';
  for (var j = 0; j < shared.length; j++) {
    html += '<div class="wp-custom-option" onclick="selectPPShared(\'' + shared[j].replace(/'/g, "\\'") + '\')">📖 ' + _h(shared[j]) + '</div>';
  }
  dd.innerHTML = html;
}
function selectPPShared(name) {
  _closePPDropdowns();
  if (!name) { _ppState.viewingShared = null; } else { _ppState.viewingShared = name; _ppState.viewingSub = null; }
  _ppState.plan = null;
  ppRenderView();
}
function openPPVisibility() {
  var me = _ppUserName();
  var v = {};
  try { v = JSON.parse(localStorage.getItem(_ppVisibilityKey()) || '{}'); } catch (e) {}
  var sharedTo = Array.isArray(v.sharedTo) ? v.sharedTo.slice() : [];
  var users = [];
  if (typeof USERS !== 'undefined') {
    for (var uid in USERS) { if (USERS[uid] && USERS[uid].name && USERS[uid].name !== me) users.push(USERS[uid].name); }
  }
  var html = '<div style="padding:16px 20px"><div style="font-size:14px;font-weight:600;color:#17324D;margin-bottom:10px">共享我的年度计划 — 选择可见同事</div>';
  html += '<div style="max-height:280px;overflow-y:auto;display:grid;grid-template-columns:repeat(2,1fr);gap:6px">';
  for (var i = 0; i < users.length; i++) {
    var checked = sharedTo.indexOf(users[i]) >= 0 ? ' checked' : '';
    html += '<label style="display:flex;align-items:center;gap:6px;font-size:13px;color:#2C465C;cursor:pointer"><input type="checkbox" class="pp-vis-check" value="' + _h(users[i]) + '"' + checked + '> ' + _h(users[i]) + '</label>';
  }
  html += '</div><div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px"><button class="wp-btn-primary" onclick="ppSaveVisibility()">保存</button></div></div>';
  if (typeof openModal === 'function') {
    openModal('共享我的计划', html);
  } else {
    var ov = document.getElementById('modalOverlay');
    var mb = document.getElementById('modalBody');
    var hd = document.getElementById('modalHeaderContent');
    if (ov && mb) { if (hd) hd.innerHTML = '<h2 style="font-size:16px;color:#17324D;margin:0">共享我的计划</h2>'; mb.innerHTML = html; ov.style.display = 'flex'; }
  }
}
async function ppSaveVisibility() {
  var key=_ppVisibilityKey();
  var checks = document.querySelectorAll('.pp-vis-check');
  var sharedTo = [];
  for (var i = 0; i < checks.length; i++) { if (checks[i].checked) sharedTo.push(checks[i].value); }
  try {
    if(window.hwmPlans)await hwmPlans.share(_ppState.mode,sharedTo);
    localStorage.setItem(key, JSON.stringify({ sharedTo: sharedTo }));
  }catch(e){showToast(e.message);return;}
  if (typeof closeModal === 'function') closeModal();
  else { var ov = document.getElementById('modalOverlay'); if (ov) ov.style.display = 'none'; }
  if (typeof showToast === 'function') showToast('✅ 共享设置已保存');
}

// ---------- Portal 下拉定位（复用周计划 Portal 模式） ----------
function _ppPortalDD(dd, trigger) {
  if (!dd._originalParent) dd._originalParent = dd.parentNode;
  if (dd.parentNode !== document.body) document.body.appendChild(dd);
  var rect = trigger.getBoundingClientRect();
  dd.style.position = 'fixed';
  dd.style.left = rect.left + 'px';
  // ★ Tiger 2026-12-30 V0.7.2w【强制规则：下拉面板与触发器左右对齐】面板宽度恒等于触发器宽度——
  //   原 Math.max(rect.width,160) 的 160px 下限使面板比触发器宽、右边缘错位；配合 .wp-custom-dropdown 的 box-sizing:border-box，双边缘严格对齐
  dd.style.width = rect.width + 'px';
  dd.style.top = (rect.bottom + 8) + 'px';
  dd.style.maxHeight = '420px';
  dd.style.zIndex = '9999';
  dd.style.display = 'block';
  setTimeout(function () {
    document.addEventListener('click', function _c(e) {
      if (!dd.contains(e.target) && trigger && !trigger.contains(e.target)) {
        dd.style.display = 'none'; _ppReturnDD(dd);
        document.removeEventListener('click', _c);
      }
    });
  }, 50);
}
function _ppReturnDD(dd) {
  if (dd && dd._originalParent && dd.parentNode === document.body) {
    try { dd._originalParent.appendChild(dd); } catch (e) {}
    dd._originalParent = null;
    dd.style.left = ''; dd.style.top = ''; dd.style.width = ''; dd.style.maxHeight = ''; dd.style.position = '';
  }
}

// ---------- 导入 / 导出 ----------
// ---------- 自动状态与积分（移植周计划 _calcWeekScore 推导规则，Tiger 2026-12-28） ----------
// 依据任务交付日与实际完成日，按 5 个工作日宽限期自动推导状态：
// 有实际完成日：≤交付日→已完成；逾期工作日>5→未完成；否则→延期交付。
// 无实际完成日（按今天）：今天≤交付日→进行中；逾期工作日>5→未完成；否则→进行中。
// 暂缓 / 搁置/手动「未完成」保留不参与自动判定。随计划加载、保存与渲染重算，与周计划同机制。
function _ppCalcScore(plan) {
  if (!plan || !plan.tasks) return;
  var today = _getTodayStr();
  var taskScore = 0;
  var scores = [];
  // ★ 积分角色门控（Tiger 2026-12-28）：仅当查看对象的积分周期与本计划模式一致时才计分；
  // 中心级负责人→仅季度、部门级负责人→仅月度、其他角色→仅周（年/季/月计划不计分）。
  // 状态推导不受门控影响，始终执行。
  var _allowScore = (typeof _scorePeriodForName === 'function' ? _scorePeriodForName(plan.name || _ppViewName()) : 'week') === plan.mode;
  for (var ti = 0; ti < plan.tasks.length; ti++) {
    var tt = plan.tasks[ti];
    var pts = 0;
    if (!tt.work || !tt.work.trim()) { scores.push(0); continue; }
    if (tt.collab_from) { scores.push(0); continue; }
    if (!tt.goal || !tt.plannedDate) { scores.push(0); continue; }
    // ★ V0.7.3j：年度新优先级（高/中/低/待定）不在积分表内——状态照常自动推导，积分按 0 计
    var scoreKey = plan.mode === 'quarter' ? (_PP_Q_SCORE_KEYS[tt.goal] || tt.goal) : tt.goal;
    var sc = _TASK_SCORE_MAP[scoreKey] || { onTime: 0, overdue: 0, notDone: 0 };
    var actualDate = tt.actualDate || '';
    if (tt.status === '暂缓 / 搁置') {
      // 暂缓 / 搁置 → 0分，不自动判定
      pts = 0;
    } else if (tt.status === '未完成' && tt._manualNotDone) {
      // 用户手动选择「未完成」→ 终止计算时间，积分=0
      pts = 0;
    } else if (actualDate) {
      if (actualDate <= tt.plannedDate) {
        tt.status = '已完成'; pts = sc.onTime;
      } else {
        var wdOverdue = _countWorkdays(tt.plannedDate, actualDate);
        if (wdOverdue > 5) { tt.status = '未完成'; delete tt._manualNotDone; pts = sc.notDone; }
        else { tt.status = '延期交付'; pts = sc.overdue; }
      }
    } else {
      if (today <= tt.plannedDate) {
        tt.status = '进行中'; pts = 0;
      } else {
        var wdPassed = _countWorkdays(tt.plannedDate, today);
        if (wdPassed > 5) { tt.status = '未完成'; delete tt._manualNotDone; pts = sc.notDone; }
        else { tt.status = '进行中'; pts = 0; }
      }
    }
    if (!_allowScore) pts = 0;
    taskScore += pts;
    scores.push(pts);
  }
  plan._taskScores = scores;
  plan._taskScoreTotal = taskScore;
  plan.updatedAt = new Date().toISOString();
}

// ---------- 导出（周计划同款结构与样式，Tiger 2026-12-28） ----------
// 导出文件标签（年度=2026年；季度=2026年第4季度；月度=2026年12月）
function _ppPeriodExportLabel(plan) {
  if (plan.mode === 'year') return plan.year + '年';
  if (plan.mode === 'quarter') return plan.year + '年第' + plan.quarter + '季度';
  return plan.year + '年' + plan.month + '月';
}
// 协同状态文本（周期 id 适配，逻辑与周计划一致）
function _ppExcelCollabStatusText(plan, taskIndex, rawSupporters) {
  var supporters = _getTaskSupportersForDisplay(plan, taskIndex, rawSupporters);
  if (!supporters.length) return '—';
  var periodId = _ppCollabPeriodId(plan), ownerUid = _getWPPlanOwnerUid(plan);
  var task = plan.tasks && plan.tasks[taskIndex], taskId = task && task.task_id;
  var result = [];
  for (var i = 0; i < supporters.length; i++) {
    var s = supporters[i], raw = taskId ? _collabStatusFor(ownerUid, periodId, taskId, s.uid) : 'pending';
    var text = raw === 'accepted' ? '已接受' : raw === 'rejected' ? '已拒绝' : '待响应';
    result.push(s.name + '（' + text + '）');
  }
  return result.join('、');
}
// 行构建：复用周计划表头 WP_EXCEL_TASK_HEADERS 与标签 WP_EXCEL_LABELS；★ V0.7.3j 年度改用年度专属表头
var _PP_QUARTER_HEADERS = ['姓名','部门','岗位','序号','状态','重点工作','优先级','关联年度重点工作','季度预期成果及完成标准','当前进度及实际成果','启动时间','计划完成时间','实际完成时间','积分','协同人','协同状态','所需支持','上级支持与反馈','量化起点','量化目标','量化实际值','量化单位'];
function _ppExcelHeaders(mode) {
  if (mode === 'quarter') return _PP_QUARTER_HEADERS;
  return mode === 'year' ? _PP_YEAR_EXCEL_HEADERS : WP_EXCEL_TASK_HEADERS;
}
function _ppBuildExcelRows(p) {
  if (typeof _ppCalcScore === 'function') _ppCalcScore(p);
  var title = p.name + ' ' + _ppPeriodExportLabel(p) + PP_MODES[p.mode] + '工作计划';
  var hdrs = _ppExcelHeaders(p.mode);
  var rows = [[title], hdrs.slice()];
  var annualSources = p.mode === 'quarter' ? _ppQuarterSources(p) : [];
  for (var i = 0; i < p.tasks.length; i++) {
    var t = p.tasks[i] || {};
    var supporters = _getTaskSupportersForDisplay(p, i, t.supporters).map(function (s) { return s.name; }).join('、');
    if (p.mode === 'quarter') {
      var src = _ppQuarterSource(t, annualSources), metric = t.quarterMetric;
      rows.push([p.name || '', p.dept || '', p.position || '', i + 1, t.status || '', t.work || '',
        t.goal || '', src ? src.work : t.annualWork || '', t.expectResult || '', t.progressText || '',
        t.startDate || '', t.plannedDate || '', t.actualDate || '', _ppQuarterPointPlan(p) ? p._taskScores[i] : '',
        supporters, _ppExcelCollabStatusText(p, i, t.supporters), t.remarks || '', t.bossFeedback || '',
        metric ? metric.base : '', metric ? metric.goal : '', metric && metric.actual != null ? metric.actual : '', metric ? metric.unit : '']);
    } else if (p.mode === 'year') {
      rows.push([
        p.name || '', p.dept || '', p.position || '', i + 1, t.status || '', t.work || '', t.goal || '',
        t.bizMetric || '', t.expectResult || '', t.startDate || '', t.plannedDate || '',
        supporters, _ppExcelCollabStatusText(p, i, t.supporters), t.remarks || '', t.progressText || ''
      ]);
    } else {
      rows.push([
        p.name || '', p.dept || '', p.position || '', i + 1, t.status || '', t.work || '', t.goal || '',
        t.startDate || '', t.plannedDate || '', _getWPRemainingDaysText(t.plannedDate || '', t.actualDate || ''),
        t.actualDate || '', (p._taskScores && typeof p._taskScores[i] !== 'undefined' ? p._taskScores[i] : ''), supporters, _ppExcelCollabStatusText(p, i, t.supporters), t.remarks || '', t.bossFeedback || ''
      ]);
    }
  }
  function sparseRow(values) { var row = new Array(WP_EXCEL_TASK_HEADERS.length).fill(''); for (var key in values) row[Number(key)] = values[key]; return row; }
  rows.push([]);
  var showEmployee = p.mode !== 'quarter' || QuarterReview.own(p) || (QuarterReview.supervisor(p) && !!p.summarySubmittedAt);
  var showBoss = p.mode !== 'quarter' || ((QuarterReview.own(p) || QuarterReview.supervisor(p)) && p.bossEvaluated);
  // 员工小结四栏（与周计划一致：每组占四列）
  var isReview = p.mode === 'quarter';
  rows.push(sparseRow(isReview ? {0:'【季度复盘】本季度主要成果',4:'【季度复盘】未达成目标及原因',8:'【季度复盘】下季度改善措施',12:'【季度复盘】需要上级协调的事项'} :
    { 0: WP_EXCEL_LABELS.achievements, 4: WP_EXCEL_LABELS.improvements, 8: WP_EXCEL_LABELS.reflections, 12: WP_EXCEL_LABELS.innovation }));
  rows.push(sparseRow(showEmployee ? { 0: p.achievements || '', 4: p.improvements || '', 8: (isReview ? p.nextActions : p.reflections) || '', 12: (isReview ? p.supportRequests : p.innovation) || '' } : {}));
  rows.push([]);
  // 主管阅评两栏（每组占八列）
  rows.push(sparseRow({ 0: WP_EXCEL_LABELS.strengths, 8: WP_EXCEL_LABELS.expectations }));
  rows.push(sparseRow(showBoss ? { 0: p.strengths || '', 8: p.expectations || '' } : {}));
  rows.push([WP_EXCEL_LABELS.skipLevel, (p.skipLevelSuggestion && p.skipLevelSuggestion.content) || '']);
  rows.push([]);
  rows.push([WP_EXCEL_LABELS.memo, p.memo || '']);
  return rows;
}
function _ppExportPlanToExcel(p) {
  if (!p) { _showAlert('请先选择要导出的计划', '提示', 2000); return; }
  if (typeof XLSX === 'undefined' || typeof XLSX.utils === 'undefined') { _showAlert('Excel导出组件未加载完成，请稍后重试', '提示', 2000); return; }
  try {
    var rows = _ppBuildExcelRows(p), hdrs = _ppExcelHeaders(p.mode), taskCount = p.tasks.length;
    var ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = p.mode === 'year'
      ? [{ wch: 9 }, { wch: 12 }, { wch: 16 }, { wch: 6 }, { wch: 12 }, { wch: 40 }, { wch: 9 }, { wch: 12 }, { wch: 30 }, { wch: 12 }, { wch: 12 }, { wch: 18 }, { wch: 26 }, { wch: 26 }, { wch: 22 }]
      : [{ wch: 9 }, { wch: 12 }, { wch: 16 }, { wch: 6 }, { wch: 12 }, { wch: 48 }, { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 8 }, { wch: 20 }, { wch: 28 }, { wch: 30 }, { wch: 34 }];
    if (p.mode === 'quarter') ws['!cols'] = [10,14,16,6,12,30,12,26,36,36,14,14,14,8,18,22,24,30,14,14,14,12].map(function (wch) { return {wch:wch}; });
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: hdrs.length - 1 } }];
    if (taskCount > 1) {
      for (var mc = 0; mc < 3; mc++) ws['!merges'].push({ s: { r: 2, c: mc }, e: { r: 1 + taskCount, c: mc } });
    }
    for (var fr = 2 + taskCount; fr < rows.length; fr++) {
      var first = rows[fr] && rows[fr][0];
      if (first === WP_EXCEL_LABELS.achievements || first === '【季度复盘】本季度主要成果') {
        for (var sr = fr; sr <= fr + 1; sr++) for (var sg = 0; sg < 4; sg++) ws['!merges'].push({ s: { r: sr, c: sg * 4 }, e: { r: sr, c: sg * 4 + 3 } });
      } else if (first === WP_EXCEL_LABELS.strengths) {
        for (var vr = fr; vr <= fr + 1; vr++) for (var vg = 0; vg < 2; vg++) ws['!merges'].push({ s: { r: vr, c: vg * 8 }, e: { r: vr, c: vg * 8 + 7 } });
      } else if (first === WP_EXCEL_LABELS.skipLevel || first === WP_EXCEL_LABELS.memo) {
        ws['!merges'].push({ s: { r: fr, c: 1 }, e: { r: fr, c: hdrs.length - 1 } });
      }
    }
    var titleStyle = { font: { bold: true, sz: 12, name: 'Microsoft YaHei', color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '3B7DB4' } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true } };
    var headStyle = { font: { bold: true, sz: 9, name: 'Microsoft YaHei', color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '1A3C5E' } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true }, border: { top: { style: 'thin', color: { rgb: 'D0D0D0' } }, bottom: { style: 'thin', color: { rgb: 'D0D0D0' } }, left: { style: 'thin', color: { rgb: 'D0D0D0' } }, right: { style: 'thin', color: { rgb: 'D0D0D0' } } } };
    ws['!rows'] = [{ hpx: 28 }, { hpx: 30 }];
    for (var r = 0; r < rows.length; r++) {
      var isBlankRow = rows[r].every(function (value) { return value === '' || value === null || typeof value === 'undefined'; });
      if (r >= 2) ws['!rows'][r] = { hpx: isBlankRow ? 10 : (r < 2 + taskCount ? 28 : ((rows[r][0] === WP_EXCEL_LABELS.memo || (r > 0 && (rows[r - 1][0] === WP_EXCEL_LABELS.achievements || rows[r - 1][0] === WP_EXCEL_LABELS.strengths))) ? 64 : 34)) };
      if (p.mode === 'quarter' && r >= 2 && r < 2 + taskCount) ws['!rows'][r] = { hpx: 58 };
      if (r > 0 && rows[r - 1][0] === '【季度复盘】本季度主要成果') {
        var lines = Math.max.apply(null, rows[r].map(function (value) { return String(value || '').split('\n').length; }));
        ws['!rows'][r] = { hpx: Math.min(400, Math.max(84, lines*25)) };
      }
      for (var c = 0; c < hdrs.length; c++) {
        var ref = XLSX.utils.encode_cell({ r: r, c: c });
        // 空白单元格也补入样式，确保有效区域边框连续完整
        if (!ws[ref]) ws[ref] = { t: 's', v: '' };
        if (r === 0) { ws[ref].s = Object.assign({}, titleStyle, { border: headStyle.border }); continue; }
        if (r === 1) { ws[ref].s = headStyle; continue; }
        var isTask = r >= 2 && r < 2 + taskCount;
        var isFeedbackLabel = !isTask && Object.keys(WP_EXCEL_LABELS).some(function (k) { return ws[ref].v === WP_EXCEL_LABELS[k]; });
        // 年度新列序左对齐列：重点工作(5)/预期成果及完成标准(8)/上级建议与反馈(13)/当前进度(14)
        var leftCols = p.mode === 'year' ? [5, 8, 13, 14] : [5, 13, 14, 15];
        if (p.mode === 'quarter') leftCols = [5, 7, 8, 9, 15, 16, 17];
        ws[ref].s = {
          font: { sz: 9, name: 'Microsoft YaHei', bold: isFeedbackLabel },
          fill: { fgColor: { rgb: isFeedbackLabel ? 'F0F5F8' : (isTask && (r % 2 === 0) ? 'F5F8FC' : 'FFFFFF') } },
          alignment: { horizontal: isTask && leftCols.indexOf(c) < 0 ? 'center' : 'left', vertical: isTask || isFeedbackLabel ? 'center' : 'top', wrapText: true },
          border: headStyle.border
        };
      }
    }
    ws['!freeze'] = { xSplit: 0, ySplit: 2 };
    var sheetName = p.mode === 'year' ? String(p.year) : (p.mode === 'quarter' ? p.year + '-Q' + p.quarter : p.year + '-' + p.month);
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, PP_MODES[p.mode] + '工作计划_' + p.name + '_' + _ppPeriodExportLabel(p) + '.xlsx');
    if (typeof showToast === 'function') showToast('✅ 已导出' + PP_MODES[p.mode] + '计划');
  } catch (e) { _showAlert('导出失败：' + e.message + '\n\n如果反复出现此错误请联系管理员', '提示', 2000); }
}
function ppExportPlan() {
  var plan = _ppState.plan; if (!plan) return;
  _ppExportPlanToExcel(plan);
}
function ppImportPlan() {
  var input = document.getElementById('ppImportFileInput');
  if (input) input.click();
}
// ★ V0.7.3j：按表头名构建列映射（见 handlePPImport 注释），新旧模板与两种导出布局均可解析
function _ppImportColMap(headerRow) {
  var map = {};
  for (var c = 0; c < headerRow.length; c++) {
    var h = String(headerRow[c] || '').replace(/\s/g, '');
    if (h === '序号') map.seq = c;
    else if (h === '完成状态' || h === '状态') map.status = c;
    else if (h === '任务项' || h === '关键目标' || h === '重点工作') map.work = c;
    else if (h === '优先级') map.goal = c;
    else if (h === '关联年度重点工作') map.annualWork = c;
    else if (h === '量化起点') map.qBase = c;
    else if (h === '量化目标') map.qGoal = c;
    else if (h === '量化实际值') map.qActual = c;
    else if (h === '量化单位') map.qUnit = c;
    else if (h === '季度预期成果及完成标准') map.expectResult = c;
    else if (h === '当前进度及实际成果') map.progressText = c;
    else if (h === '启动时间') map.startDate = c;
    else if (h === '实际完成时间') map.actualDate = c;
    else if (h === '目标关联类型') map.goalType = c;
    else if (h === '关联经营指标') map.bizMetric = c;
    else if (h === '预期成果及完成标准' || h === '预期成果') map.expectResult = c;
    else if (h === '启动日' || h === '启动日期' || h === '开始时间') map.startDate = c;
    else if (h === '交付日' || h === '计划完成时间' || h === '计划完成日期') map.plannedDate = c;
    else if (h === '实际完成日') map.actualDate = c;
    else if (h === '积分' || h === '阶段性进展') map.score = c;
    else if (h === '协同人') map.supporters = c;
    else if (h === '所需支持' || h === '上级建议与反馈') map.remarks = c;
    else if (h === '上级支持与反馈') map.bossFeedback = c;
    else if (h === '当前进度') map.progressText = c;
  }
  return map;
}
// 年度旧优先级值归一到新四类（重要紧急→高、重要不急→中、日常紧急→低、日常事项→待定），新值原样保留
function _ppNormalizeYearGoal(raw) {
  var v = String(raw || '').trim();
  if (v === '重要紧急') return '高';
  if (v === '重要不急') return '中';
  if (v === '日常紧急') return '低';
  if (v === '日常事项') return '待定';
  return v;
}
async function handlePPImport(input) {
  var plan = _ppState.plan; if (!plan) { input.value = ''; return; }
  if (typeof XLSX === 'undefined') { _showAlert('Excel 组件未加载，请稍后重试。', '提示', 2000); input.value = ''; return; }
  var file = input.files && input.files[0];
  if (!file) return;
  try {
    var buffer = await file.arrayBuffer();
    var wb = XLSX.read(new Uint8Array(buffer), { type: 'array' });
    var ws = wb.Sheets[wb.SheetNames[0]];
    var data = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    // ★ V0.7.3j 导入归一：按表头名定位表头行与列（不再依赖固定列位），
    // 兼容年度新模板（重点工作/开始时间/计划完成时间/上级建议与反馈/当前进度）与旧模板（任务项/关键目标/启动日/交付日/所需支持/上级支持与反馈），
    // 同时兼容带或不带姓名/部门/岗位三列两种导出布局；季度/月度导入路径随之统一。
    var headerIdx = -1;
    for (var i = 0; i < data.length; i++) {
      var hr = data[i];
      if (!hr) continue;
      var hasSeq = false, hasWork = false;
      for (var hc = 0; hc < hr.length; hc++) {
        var htext = String(hr[hc] || '').replace(/\s/g, '');
        if (htext === '序号') hasSeq = true;
        if (htext === '任务项' || htext === '关键目标' || htext === '重点工作') hasWork = true;
      }
      if (hasSeq && hasWork) { headerIdx = i; break; }
    }
    if (headerIdx < 0) { _showAlert('未找到任务表头（序号/任务项/重点工作），请使用导出的计划文件格式。', '⚠️ 导入失败', true); input.value = ''; return; }
    var colMap = _ppImportColMap(data[headerIdx]);
    function _cell(row, c) { return (typeof c === 'number' && c >= 0 && c < row.length) ? row[c] : ''; }
    var tasks = [];
    for (var r = headerIdx + 1; r < data.length; r++) {
      var row = data[r];
      if (!row) continue;
      if (String(row[0] || '').indexOf('【') === 0) break;
      var workVal = String(_cell(row, colMap.work) || '');
      var seqVal = String(_cell(row, colMap.seq) || '');
      if (!workVal && !seqVal) continue;
      var t = _ppBlankTask(0);
      t.status = String(_cell(row, colMap.status) || '').trim();
      t.work = workVal;
      t.goal = String(_cell(row, colMap.goal) || '').trim();
      if (plan.mode === 'year') t.goal = _ppNormalizeYearGoal(t.goal);
      t.goalType = String(_cell(row, colMap.goalType) || '').trim();
      t.bizMetric = String(_cell(row, colMap.bizMetric) || '').trim();
      t.expectResult = String(_cell(row, colMap.expectResult) || '');
      t.startDate = String(_cell(row, colMap.startDate) || '').trim();
      t.plannedDate = String(_cell(row, colMap.plannedDate) || '').trim();
      t.actualDate = String(_cell(row, colMap.actualDate) || '').trim();
      var scoreVal = _cell(row, colMap.score);
      t.score = scoreVal === '—' ? '' : String(scoreVal || '');
      t.supporters = String(_cell(row, colMap.supporters) || '').trim();
      t.remarks = String(_cell(row, colMap.remarks) || '');
      t.bossFeedback = String(_cell(row, colMap.bossFeedback) || '');
      t.progressText = String(_cell(row, colMap.progressText) || '');
      if (plan.mode === 'quarter') {
        var mBase = _cell(row, colMap.qBase), mGoal = _cell(row, colMap.qGoal);
        var mActual = _cell(row, colMap.qActual), mUnit = _cell(row, colMap.qUnit);
        if ([mBase,mGoal,mActual,mUnit].some(function (v) { return String(v).trim() !== ''; })) {
          t.quarterMetric = QuarterOverview.metric(mBase, mGoal, mActual, mUnit);
          if (!t.quarterMetric) {
            input.value = '';
            _showAlert('第 ' + (r + 1) + ' 行量化数据有误，请检查数值并确保起点与目标不同。','未导入',3000);
            return;
          }
        }
        t.annualWork = String(_cell(row, colMap.annualWork) || '').trim();
        var match = _ppQuarterSource(t, _ppQuarterSources(plan));
        if (match) t.annualId = match.task_id || '';
        if (t.status === '未完成' && !t.actualDate) t._manualNotDone = true;
      }
      if (t.work || t.status || t.goal) tasks.push(t);
    }
    if (!tasks.length) { _showAlert('文件中没有可导入的任务行。', '提示', 2000); input.value = ''; return; }
    var ok = await _showConfirm('将从文件导入 ' + tasks.length + ' 项任务，覆盖本期现有任务？\n\n—\n\nImport ' + tasks.length + ' tasks and overwrite current ones?', '注意 / Attention');
    if (!ok) { input.value = ''; return; }
    if (plan !== _ppState.plan || _ppState.viewingSub || _ppState.viewingShared || _ppEditingLocked(plan)) {
      input.value = '';
      _showAlert('计划已经切换或锁定，请回到可编辑的计划重新导入。', '导入未完成', 2000);
      return;
    }
    if (plan.mode === 'quarter') {
      QuarterOverview.clearFilter();
      QuarterIndicators.keepLinks(plan, tasks, wb, data);
    } else if (plan.mode === 'month') {
      QuarterMonths.keepLinks(plan, tasks, wb, data);
    }
    plan.tasks = tasks;
    for (var j = 0; j < plan.tasks.length; j++) plan.tasks[j].seq = j + 1;
    if (!savePPPlan(plan)) return;
    ppRenderView();
    if (typeof showToast === 'function') showToast('✅ 已导入 ' + tasks.length + ' 项任务');
  } catch (e) {
    _showAlert('导入失败：' + e.message, '⚠️ 导入失败', true);
  }
  input.value = '';
}

// ---------- 保存+返回首页 ----------
async function ppSaveAndGoHome() {
  if (_ppState.mode === 'quarter' && QuarterReview.pending(_ppState.plan)) {
    QuarterReview.open();
    showToast('复盘有未保存的内容，请先核对并保存');
    return;
  }
  if (_ppState.mode !== 'week' && _ppState.plan && !_ppState.viewingSub && !_ppState.viewingShared) {
    if (!window.hwmPlans && !savePPPlan(_ppState.plan)) return;
    if (window.hwmPlans && !await hwmPlans.flush())return _ppSaveError('云端尚未确认，请保留本页并核对同步状态');
    if (typeof showToast === 'function') showToast('✅ 已保存');
  } else if (_ppState.mode==='week' && typeof saveWPAndGoHome === 'function') { return saveWPAndGoHome(); }
  if (typeof goHome === 'function') goHome();
}

// ---------- 路由 ----------
// enterModule('workplan', {mode:'year',year:2027}) 或 URL hash '#plan=year,2027'
// 解析周期模式路由参数（opts 优先，其次 URL hash）
function ppParseRoute(opts) {
  opts = opts || {};
  var route = {};
  if (opts.mode) route.mode = opts.mode;
  if (opts.year) route.year = parseInt(opts.year, 10);
  if (opts.quarter) route.quarter = parseInt(opts.quarter, 10);
  if (opts.month) route.month = parseInt(opts.month, 10);
  if (!route.mode) {
    try {
      var m = /^#plan=(\w+)(?:,(\d+))?(?:,(\d+))?$/.exec(location.hash || '');
      if (m) {
        route.mode = m[1];
        if (m[2]) route.year = parseInt(m[2], 10);
        if (m[3]) { if (route.mode === 'quarter') route.quarter = parseInt(m[3], 10); else route.month = parseInt(m[3], 10); }
      }
    } catch (e) {}
  }
  return route.mode ? route : null;
}
// ★ 周期模式深链直接入口：跳过 weekly 自动选中链，避免其晚到渲染覆盖周期视图（M4 截图走查发现）
function ppEnterPeriodDirect(route) {
  try {
    if (typeof _wpViewingShared !== 'undefined') _wpViewingShared = null;
    if (typeof _wpViewingSubordinate !== 'undefined') _wpViewingSubordinate = null;
    if (typeof _wpViewingDeptMember !== 'undefined') _wpViewingDeptMember = null;
  } catch (e) {}
  setPeriodMode(route.mode, route);
}
function ppApplyRoute(opts) {
  opts = opts || {};
  var route = ppParseRoute(opts);
  // ★ 无模式参数时复位为周模式（防止周期模式残留，如月度后再进仍是月度）
  if (!route || route.mode === 'week') {
    if (_ppState.mode !== 'week') setPeriodMode('week');
    return;
  }
  setPeriodMode(route.mode, route);
}

// ---------- HTML 转义（复用 mbo.js 的 _h） ----------
if (typeof _h !== 'function') {
  function _h(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
}
