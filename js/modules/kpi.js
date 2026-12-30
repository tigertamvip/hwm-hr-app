// ===== HWM HR - 协同中心 =====
// V0.7.2h：协同任务聚合视图。左侧年/季/月/周切换（复用月度协同左侧导航结构），右侧「我发起的协同/我收到的协同」两按钮 + 协同任务工作表。
// 协同任务自动从该员工年/季/月/周计划中抓取（supporters 非空的任务）：
//   我发出的协同 = 任务负责人是我、协同人含他人（我发起、请他人协同），发起人=我；
//   我收到的协同 = 任务负责人是他人、协同人含我（他人发起、请我协同），发起人=任务负责人。
// 「阶段性进展」支持在协同中心补充填写（存协同专属本地，不回写、不影响年/季/月/周任务内容）。
// 入口：loadKPIModule()（enterModule('kpi') 调用，保留签名）。原合理化建议实现见 git 历史。
// ============================================================

var _collabState = { period: 'month', direction: 'sent', year: new Date().getFullYear() };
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
function _collabExtra() { try { return JSON.parse(localStorage.getItem(_COLLAB_EXTRA_KEY) || '{}'); } catch (e) { return {}; } }
function _collabExtraSave(map) { try { localStorage.setItem(_COLLAB_EXTRA_KEY, JSON.stringify(map)); } catch (e) { } }

// ---- 入口 ----
function loadKPIModule() {
  var view = document.getElementById('kpiView');
  if (!view) return;
  _collabRenderShell(view);
  _collabRefresh();
}

// ---- 骨架：页眉 + 左侧导航 + 右侧（按钮+表格）----
function _collabRenderShell(view) {
  // ★ Tiger 2026-12-30 V0.7.2i：年份范围固定为 2026（最早）～ 当前年+1，无需其他年份
  var yearOpts = '';
  var curY = new Date().getFullYear();
  for (var y = 2026; y <= curY + 1; y++) yearOpts += '<option value="' + y + '"' + (y === _collabState.year ? ' selected' : '') + '>' + y + '年</option>';

  var html = '<div style="display:flex;flex-direction:column;height:100%;background:var(--bg)">';
  // 页眉
  // ★ Tiger 2026-12-30 V0.7.2j：页眉改为与其他模块一致的 pm-header 结构（h1标题+英文副标题同行+返回首页按钮，深蓝渐变背景）
  html += '<div class="pm-header" style="padding:14px 20px;flex-shrink:0;position:relative;z-index:2">';
  html += '<div style="display:flex;align-items:center;justify-content:space-between;gap:16px">';
  html += '<div style="display:flex;align-items:center;gap:12px">';
  html += '<h1 style="font-size:16px;font-weight:600;color:#fff;margin:0;letter-spacing:.3px">协同中心</h1>';
  html += '<span style="font-size:13px;color:rgba(255,255,255,.7);letter-spacing:.3px">Collaboration Center</span>';
  html += '</div>';
  html += '<button onclick="goHome()" class="btn btn-return-mbo" style="margin:0">← 返回首页</button>';
  html += '</div></div>';
  // 主体
  html += '<div style="display:flex;flex:1;overflow:hidden">';
  // 左侧功能区（引用月度协同左侧导航结构）
  html += '<div class="wp-sidebar" style="width:220px;flex-shrink:0;background:var(--card);border-right:1px solid var(--border);padding:14px 12px;overflow-y:auto">';
  html += '<div class="wp-sidebar-label" style="font-size:14px;color:#526B82;font-weight:600;letter-spacing:.5px">导航</div>';
  html += '<div style="font-size:12px;color:#8AA0B4;margin:6px 0 8px">选择协同周期：</div>';
  html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">';
  ['year', 'quarter', 'month', 'week'].forEach(function (m) {
    var on = _collabState.period === m;
    html += '<div onclick="_collabSelectPeriod(\'' + m + '\')" style="padding:8px 6px;text-align:center;border:1px solid ' + (on ? '#3B7DB4' : '#E2E8F0') + ';border-radius:4px;background:' + (on ? '#EAF3FB' : '#fff') + ';color:' + (on ? '#1D4E79' : '#40566B') + ';font-size:13px;cursor:pointer;font-weight:' + (on ? '600' : '400') + '">' + _collabPeriodLabel(m) + '</div>';
  });
  html += '</div>';
  // 年度选择器
  html += '<div style="margin-top:16px;font-size:12px;color:#526B82;font-weight:600">年度</div>';
  html += '<select onchange="_collabYearChange(this.value)" style="width:100%;margin-top:6px;padding:6px 8px;border:1px solid #E2E8F0;border-radius:4px;font-size:13px;background:#fff;color:#40566B">' + yearOpts + '</select>';
  // ★ Tiger 2026-12-30 V0.7.2i：左侧年份下增加「目标管理」按钮，点击直达目标计划管理页面
  html += '<button onclick="enterModule(\'workplan\')" title="进入目标计划管理页面" style="width:100%;margin-top:14px;padding:9px;background:#3B7DB4;color:#fff;border:none;border-radius:4px;font-size:13px;cursor:pointer;font-weight:500;letter-spacing:1px">目标管理</button>';
  html += '</div>';
  // 右侧
  html += '<div style="flex:1;overflow-y:auto;padding:18px 20px">';
  // 上面两个按钮：我发起的协同、我收到的协同
  html += '<div style="display:flex;gap:10px;margin-bottom:14px">';
  html += '<button onclick="_collabSelectDir(\'sent\')" style="' + _collabDirBtnStyle('sent') + '">我发起的协同</button>';
  html += '<button onclick="_collabSelectDir(\'received\')" style="' + _collabDirBtnStyle('received') + '">我收到的协同</button>';
  html += '</div>';
  // 协同任务工作表容器
  html += '<div id="collabTableWrap"><div style="padding:30px;text-align:center;color:#9ca3af;font-size:13px">加载中…</div></div>';
  html += '</div></div></div>';
  view.innerHTML = html;
}

function _collabDirBtnStyle(dir) {
  var on = _collabState.direction === dir;
  return 'padding:8px 18px;border-radius:4px;font-size:13px;cursor:pointer;font-weight:500;border:1px solid ' + (on ? '#3B7DB4' : '#D1D5DB') + ';background:' + (on ? '#3B7DB4' : '#fff') + ';color:' + (on ? '#fff' : '#40566B') + ';transition:all .15s';
}

function _collabSelectPeriod(mode) { _collabState.period = mode; _collabRenderShell(document.getElementById('kpiView')); _collabRefresh(); }
function _collabSelectDir(dir) { _collabState.direction = dir; _collabRenderShell(document.getElementById('kpiView')); _collabRefresh(); }
function _collabYearChange(y) { _collabState.year = parseInt(y, 10); _collabRefresh(); }

// ---- 抓取协同任务 ----
function _collabRefresh() { _collabRenderTable(_collabCollectTasks()); }

function _collabAllOwnerNames() {
  var names = {};
  var emps = (typeof allEmployees !== 'undefined' && allEmployees) ? allEmployees : [];
  emps.forEach(function (e) { if (e && e.name && (typeof isActive !== 'function' || isActive(e))) names[e.name] = true; });
  names[cmCurrentName()] = true; // 确保自己在列
  return Object.keys(names);
}

function _collabCollectTasks() {
  var myName = cmCurrentName();
  var owners = _collabAllOwnerNames();
  var out = [];
  owners.forEach(function (owner) {
    var plans = _collabOwnerPlans(owner);
    plans.forEach(function (p) {
      var plan = p.plan;
      (plan.tasks || []).forEach(function (t) {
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
          key: _collabState.direction + '|' + owner + '|' + p.label + '|' + (t.work || ''),
          periodLabel: p.label,
          status: t.status || '',
          work: t.work || '',
          initiator: initiator,
          goal: t.goal || '',
          startDate: t.startDate || '',
          plannedDate: t.plannedDate || '',
          actualDate: t.actualDate || '',
          progress: t.score || '',
          remarks: t.remarks || ''
        });
      });
    });
  });
  return out;
}

function _collabOwnerPlans(owner) {
  var period = _collabState.period, year = _collabState.year;
  var plans = [];
  if (period === 'year') {
    var p = getPPPlan('year', year, 0, 0, owner);
    if (p) plans.push({ plan: p, label: year + '年度' });
  } else if (period === 'quarter') {
    for (var q = 1; q <= 4; q++) { var p = getPPPlan('quarter', year, q, 0, owner); if (p) plans.push({ plan: p, label: 'Q' + q }); }
  } else if (period === 'month') {
    for (var m = 1; m <= 12; m++) { var p = getPPPlan('month', year, 0, m, owner); if (p) plans.push({ plan: p, label: m + '月' }); }
  } else if (period === 'week') {
    // 周计划：直接读 localStorage 'hwm_workplans_'+owner，避免 loadWPData 覆盖当前用户 _wpData
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem('hwm_workplans_' + owner) || '{}'); } catch (e) { raw = {}; }
    for (var id in raw) {
      var wp = raw[id];
      if (wp && wp.year === year && wp.tasks && wp.tasks.length) plans.push({ plan: wp, label: (wp.month || '') + '月W' + (wp.week || '') });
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
  if (!tasks.length) {
    wrap.innerHTML = '<div style="padding:48px 20px;text-align:center;color:#9ca3af"><div style="opacity:.4;margin-bottom:8px">' + _collabIcon('bulb', 36) + '</div><div style="font-size:13px">' + periodLabel + '「' + dirLabel + '」暂无协同任务</div></div>';
    return;
  }
  var extra = _collabExtra();
  var html = '<div style="background:var(--card);border:1px solid var(--border);border-radius:6px;overflow:hidden">';
  html += '<div style="padding:10px 14px;border-bottom:1px solid var(--border);font-size:13px;color:#40566B"><strong>' + dirLabel + '</strong> · ' + periodLabel + '（' + _collabState.year + '年）· 共 ' + tasks.length + ' 项</div>';
  // ★ Tiger 2026-12-30 V0.7.2j：表格优化——优先级移到序号与状态之间、状态列加宽防折行、协同事项大幅减少、阶段性进展加宽、表头吸顶锁止（sticky）
  html += '<div style="overflow-x:auto"><table style="width:100%;table-layout:fixed;border-collapse:collapse;font-size:13px">';
  html += '<colgroup>'
    + '<col style="width:44px">'
    + '<col style="width:60px">'
    + '<col style="width:90px">'
    + '<col>'
    + '<col style="width:82px">'
    + '<col style="width:98px">'
    + '<col style="width:98px">'
    + '<col style="width:98px">'
    + '<col style="width:200px">'
    + '<col style="width:150px">'
    + '</colgroup>';
  // ★ 协同任务工作表标题：序号/优先级/状态/协同事项/发起人/启动日期/交付日期/实际完成日/阶段性进展/所需支持；表头吸顶锁止
  html += '<thead style="position:sticky;top:0;z-index:2;box-shadow:0 1px 0 var(--border)"><tr style="background:#F5F8FA">'
    + '<th style="padding:9px 8px;text-align:center">序号</th>'
    + '<th style="padding:9px 8px;text-align:left">优先级</th>'
    + '<th style="padding:9px 8px;text-align:left">状态</th>'
    + '<th style="padding:9px 8px;text-align:left">协同事项</th>'
    + '<th style="padding:9px 8px;text-align:left">发起人</th>'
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
    html += '<td style="padding:8px"><div style="font-size:13px;color:#0F2C4B">' + _collabEsc(t.work || '—') + '</div><div style="font-size:10px;color:#9ca3af;margin-top:2px">' + _collabEsc(t.periodLabel) + '</div></td>';
    html += '<td style="padding:8px;color:#2F6FA8;font-weight:500">' + _collabEsc(t.initiator || '—') + '</td>';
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

// ---- 阶段性进展补充编辑（存协同专属本地，不回写原任务）----
// ★ Tiger 2026-12-30 V0.7.2i：改为表格内直接输入（内联编辑，替代原生 prompt 弹窗——与程序内联编辑风格一致、更协调；回车/失焦保存，Esc 取消）
function _collabEditProgress(key, cell) {
  if (!cell) return;
  var cur = _collabExtra()[key] || cell.getAttribute('data-v') || '';
  cell.onclick = null;
  cell.style.cursor = 'text';
  cell.innerHTML = '<input type="text" value="' + String(cur).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') + '" placeholder="填写阶段性进展…" style="width:100%;box-sizing:border-box;padding:3px 6px;border:1px solid #3B7DB4;border-radius:3px;font-size:13px;font-family:inherit;outline:none;box-shadow:0 0 0 2px rgba(59,125,180,.15)">';
  var inp = cell.querySelector('input');
  inp.focus();
  inp.select();
  var done = false;
  function commit(save) {
    if (done) return;
    done = true;
    var extra = _collabExtra();
    extra[key] = save ? inp.value.trim() : cur;
    _collabExtraSave(extra);
    _collabRefresh();
  }
  inp.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Enter') commit(true);
    else if (e.key === 'Escape') { e.preventDefault(); _collabRefresh(); }
  });
  inp.addEventListener('blur', function () { commit(true); });
}
