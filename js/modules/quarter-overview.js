// 季度概览使用现有季度行；筛选和提示只影响展示，不改交付状态或积分。
var QuarterOverview = (function () {
  'use strict';
  var selected = 'all', scope = '';
  var groups = {
    all: ['全部目标', 'M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5M12 12l8-8m-4 0h4v4'],
    met: ['已达成', 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6'],
    active: ['推进中', 'M3 18l6-6 4 4 8-10M15 6h6v6'],
    risk: ['有风险', 'M12 3L2 20h20L12 3zM12 9v5m0 3v.2'],
    help: ['待协调', 'M3 18v-2a4 4 0 0 1 4-4h3a4 4 0 0 1 4 4v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3.5 3.5 0 0 1 0 7m0 2a5 5 0 0 1 5 5']
  };
  function icon(d) {
    return '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>';
  }
  function pct(value) {
    // 保留 100% 给实际达标值，避免四舍五入让未达标行显示 100%。
    return value >= 1 ? 100 : Math.min(99, Math.round(value * 100));
  }
  function day(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + 'T00:00:00Z') / 86400000 : NaN;
  }
  function periodProgress(start, end, today) {
    if (!(end >= start)) return 0;
    return Math.min(1, Math.max(0, (today - start + 1) / (end - start + 1)));
  }
  function number(value) {
    if (value === null || value === undefined || String(value).trim() === '') return null;
    var n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  function metric(base, goal, actual, unit) {
    var b = number(base), g = number(goal), a = number(actual);
    if (b === null || g === null || b === g || (a === null && actual != null && String(actual).trim())) return null;
    return {base:b, goal:g, actual:a, unit:String(unit || '').trim().slice(0, 10)};
  }
  function ratio(m) {
    if (m.actual == null) return 0;
    return Math.max(0, Math.min(1, (m.actual - m.base) / (m.goal - m.base)));
  }
  function coordination(plan, idx, task) {
    var needs = [];
    if (String(task.remarks || '').trim() && !String(task.bossFeedback || '').trim()) needs.push('待上级反馈');
    var owner = _getWPPlanOwnerUid(plan), period = _ppCollabPeriodId(plan);
    // 未加载、被撤回及查看他人时未取得的请求不推定为等待响应。
    if (owner && task.task_id && _ppCollabViewState.key === owner + '|' + period && _ppCollabViewState.status === 'ready') {
      var partners = _getTaskSupportersForDisplay(plan, idx, task.supporters);
      partners.forEach(function (partner) {
        var req = _wpCollabRequests.find(function (r) {
          return r && r.owner_uid === owner && r.week_id === period && r.owner_task_id === task.task_id &&
            r.receiver_uid === partner.uid && !r.revoked_at && r.status !== 'revoked';
        });
        if (!req) return;
        if (req.status === 'pending') needs.push(partner.name + '待响应');
        if (req.status === 'rejected') needs.push(partner.name + '已拒绝');
      });
    }
    return needs;
  }
  function measure(plan) {
    var key = JSON.stringify([_ppUserName(),plan.name,plan.year,plan.quarter]);
    if (key !== scope) { scope = key; selected = 'all'; }
    var dates = _ppQuarterDates(plan.year,plan.quarter), today = day(_getTodayStr());
    var stats = {all:0, met:0, active:0, risk:0, help:0};
    var progress = 0;
    var rows = plan.tasks.map(function (task, idx) {
      if (!task || !String(task.work || '').trim()) return null;
      var raw = task.quarterMetric;
      var m = raw && metric(raw.base, raw.goal, raw.actual, raw.unit);
      var paused = task.status === '暂缓 / 搁置';
      var failed = task.status === '未完成';
      var delivered = !paused && !failed && (task.status === '已完成' || !!task.actualDate);
      var fraction = m ? ratio(m) : (delivered ? 1 : 0);
      var met = fraction >= 1;
      var start = day(task.startDate || dates.startDate), end = day(task.plannedDate);
      var risk = '', help = [];
      if (!met) {
        if (paused) risk = '已暂缓';
        else if (failed) risk = '未完成';
        else if (delivered && m) risk = m.actual == null ? '交付后待填实际值' : '已交付，未达标';
        else if (today > end) risk = '逾期 ' + (today - end) + ' 天';
        else if (end - today <= 7 && today >= start) risk = end === today ? '今天截止' : '距截止 ' + (end - today) + ' 天';
        else if (m && periodProgress(start, end, today) - fraction >= 0.2 - 1e-12) risk = m.actual == null ? '待填实际值' : '进度落后';
        help = coordination(plan, idx, task);
      }
      var row = {all:true,met:met,active:!met && !paused && !failed && !delivered && today >= start,
        risk:risk,help:help.join(' · '),fraction:fraction,metric:m};
      Object.keys(stats).forEach(function (k) { if (row[k]) stats[k]++; });
      progress += fraction;
      return row;
    });
    return {rows:rows, counts:stats, filter:selected, progress:stats.all ? progress / stats.all : null,
      time:periodProgress(day(dates.startDate),day(dates.plannedDate),today)};
  }

  function track(label, value, cls) {
    var n = value == null ? 0 : pct(value);
    return '<div class="qo-line ' + cls + '"><span>' + label + '</span><span class="qo-track"><i style="width:' + n + '%"></i></span><b>' +
      (value == null ? '—' : n + '%') + '</b></div>';
  }
  function overview(s) {
    var html = '<section class="qo" aria-label="季度目标概览"><div class="qo-groups">';
    Object.keys(groups).forEach(function (k) {
      html += '<button type="button" class="qo-group qo-' + k + '" data-filter="' + k + '" aria-pressed="' + (s.filter === k) +
        '" onclick="QuarterOverview.filter(\'' + k + '\')"><i>' + icon(groups[k][1]) + '</i><span>' + groups[k][0] +
        '</span><strong>' + s.counts[k] + '</strong></button>';
    });
    html += '</div><div class="qo-rates"><div>' + track('时间进度',s.time,'qo-time') + track('目标进度',s.progress,'qo-progress') +
      '</div><button type="button" class="qo-info" onclick="QuarterOverview.explain()" title="计算与预警规则" aria-label="计算与预警规则">' +
      icon('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.3') + '</button></div></section>';
    if (s.filter !== 'all') {
      html += '<div class="qo-selection" role="status"><span>' + groups[s.filter][0] + ' · ' + s.counts[s.filter] +
        ' 项</span><button type="button" onclick="QuarterOverview.filter(\'all\')">显示全部</button></div>';
    }
    return html;
  }
  function flags(row) {
    if (!row) return '';
    var html = '';
    if (row.risk) html += '<span class="qo-note qo-warn">' + icon(groups.risk[1]) + _h(row.risk) + '</span>';
    if (row.help) html += '<span class="qo-note qo-wait">' + icon(groups.help[1]) + _h(row.help) + '</span>';
    return html;
  }
  function indicator(row, idx, editable) {
    if (!row) return '';
    var m = row.metric;
    if (!editable && !m) return '';
    var content = '';
    if (m) {
      var desc = (m.actual === null ? '待填' : m.actual + m.unit) + ' / ' + m.goal + m.unit;
      var num = pct(row.fraction);
      content = '<span class="qo-values">' + _h(desc) + '</span><span class="qo-track"><i style="width:' + num + '%"></i></span><b>' + num + '%</b>';
    } else content = icon('M12 5v14M5 12h14') + '量化目标';
    var tip = m ? '起点 ' + m.base + m.unit + '，目标 ' + m.goal + m.unit + '，' + (m.goal > m.base ? '越高越好' : '越低越好') : '设置量化目标';
    var safeTip = _h(tip).replace(/"/g, '&quot;');
    return editable ? '<button type="button" title="' + safeTip + '" class="qo-meter" aria-label="' + (m ? '更新量化进度' : '设置量化目标') +
      '" onclick="event.stopPropagation();QuarterOverview.edit(' + idx + ')">' + content + '</button>' :
      '<span class="qo-meter" title="' + safeTip + '">' + content + '</span>';
  }
  function clearFilter() { selected = 'all'; }
  function filter(key) {
    if (_ppState.mode !== 'quarter' || !groups[key]) return;
    selected = selected === key ? 'all' : key;
    ppRenderView();
    var button = document.querySelector('#wpContent .qo-group[aria-pressed="true"]');
    if (button) button.focus({preventScroll:true});
  }
  function dialog(title, body) {
    var el = document.createElement('dialog');
    el.className = 'qo-dialog';
    el.setAttribute('aria-label',title);
    el.innerHTML = '<header><strong>' + title + '</strong><button type="button" aria-label="关闭">' +
      icon('M6 6l12 12M18 6L6 18') + '</button></header>' + body;
    document.body.appendChild(el);
    el.querySelector('header button').onclick = function () { el.close(); };
    el.onclose = function () { el.remove(); };
    el.showModal();
    return el;
  }
  function explain() {
    dialog('计算与预警规则',
      '<p><b>季度时间</b>按本季度自然日计算，含今天。未开始为 0%，结束后为 100%。</p>' +
      '<p><b>目标进度</b>按有工作名称的各项目标等权平均。量化进度按（实际值 − 起点）÷（目标值 − 起点）计算，范围为 0% 至 100%。无实际值按 0% 计。</p>' +
      '<p><b>已达成</b>指量化指标达到目标，或无量化值的工作已完成交付（含延期交付）。标记为未完成或暂缓的非量化工作按 0% 计。交付状态与积分仍按原有规则计算。</p>' +
      '<p><b>推进中</b>含已到启动日期、未达成且仍在执行的工作。未达成工作如逾期、7 天内到期、已暂缓、未完成、交付后未达标，或量化进度落后本项时间进度至少 20 个百分点，会标为<b>有风险</b>。</p>' +
      '<p><b>待协调</b>指未达成工作中，提出支持需求后尚未收到上级反馈，或协同请求待响应、已拒绝。仅统计已加载的协同记录。风险、待协调可与其他分类重叠。</p>');
  }

  function edit(idx) {
    var plan = _ppState.plan;
    function allowed() {
      return _ppState.mode === 'quarter' && plan && plan.name === _ppUserName() &&
        !_ppState.viewingSub && !_ppState.viewingShared && !_ppEditingLocked(plan);
    }
    if (!allowed() || !plan.tasks[idx]) return;
    var task = plan.tasks[idx], old = task.quarterMetric || {};
    var fields = [['base','起点值','例如 15'],['goal','目标值','例如 12'],['actual','当前实际值','可稍后填'],['unit','单位','如 天、家、%']];
    var el = dialog('量化目标', '<p class="qo-name">' + _h(task.work) + '</p><div class="qi-reference"></div><form novalidate><div class="qo-inputs">' +
      fields.map(function (f) {
        return '<label>' + f[1] + '<input name="' + f[0] + '" ' + (f[0] === 'unit' ? 'maxlength="10"' : 'inputmode="decimal"') +
          ' autocomplete="off" placeholder="' + f[2] + '"></label>';
      }).join('') + '</div><div class="qo-preview" aria-live="polite"></div>' +
      '<footer>' + (task.quarterMetric ? '<button type="button" class="qo-remove">取消量化</button>' : '') +
      '<button type="button" class="qo-cancel">取消</button><button type="submit" class="qo-save">保存</button></footer></form>');
    // 授权变更时仅替换年度参考内容，保留正在填写的本季数字。
    el.refreshReference = function () {
      el.querySelector('.qi-reference').innerHTML = allowed() ? QuarterIndicators.context(plan, task) : '';
    };
    el.refreshReference();
    var form = el.querySelector('form'), preview = form.querySelector('.qo-preview');
    fields.forEach(function (f) {
      var value = old[f[0]];
      form.elements[f[0]].value = value != null ? value : (f[0] === 'base' ? '0' : '');
    });
    function read() {
      return metric(form.elements.base.value,form.elements.goal.value,form.elements.actual.value,form.elements.unit.value);
    }
    function calculate() {
      preview.classList.remove('qo-error');
      var m = read();
      preview.textContent = !m ? '请填写不同的起点和目标，数值框中仅填数字。' :
        (m.goal < m.base ? '降低至 ' : '提升至 ') + m.goal + m.unit + '　·　' +
        (m.actual == null ? '待更新实际值' : '本项进度 ' + pct(ratio(m)) + '%');
    }
    function save(value) {
      var latest = _ppState.plan;
      if (!allowed() || !latest || latest.name !== plan.name || latest.year !== plan.year || latest.quarter !== plan.quarter ||
          _ppEditingLocked(latest) || !latest.tasks[idx] || latest.tasks[idx].task_id !== task.task_id) {
        el.close();
        showToast('目标已变更，请重新打开。');
        return;
      }
      if (value) latest.tasks[idx].quarterMetric = value;
      else delete latest.tasks[idx].quarterMetric;
      if (!savePPPlan(latest)) return;
      el.close();
      ppRenderView();
    }
    form.oninput = calculate;
    form.onsubmit = function (event) {
      event.preventDefault();
      var m = read();
      if (!m) {
        calculate();
        preview.classList.add('qo-error');
        return;
      }
      save(m);
    };
    form.querySelector('.qo-cancel').onclick = function () { el.close(); };
    if (task.quarterMetric) form.querySelector('.qo-remove').onclick = function () {
      if (window.confirm('取消量化将移除此项的数值，之后按交付状态计算进度。确定继续吗？')) save(null);
    };
    calculate();
    form.elements[task.quarterMetric ? 'actual' : 'goal'].focus();
  }
  return {dialog:dialog,measure:measure,clearFilter:clearFilter,overview:overview,flags:flags,indicator:indicator,filter:filter,edit:edit,explain:explain,metric:metric};
})();
