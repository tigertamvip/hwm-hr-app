// 季度「指标对照」引用现有年度数据。季度行仅保存年度和指标编号，不复制公司业绩。
var QuarterIndicators = (function () {
  'use strict';
  function own(plan) {
    return plan && plan.name === _ppUserName() && !_ppState.viewingShared && !_ppState.viewingSub;
  }
  function canView(plan) {
    var uid = currentUser && currentUser._uid;
    return !!(plan && plan.mode === 'quarter' && uid && _ppExecRole(plan).ownerOK &&
      _ppBizViewerOK(uid) && (typeof hasPermission !== 'function' || hasPermission('mbo')));
  }
  function load(plan) {
    if (!canView(plan)) return;
    if (_ppBizState.year !== plan.year || _ppBizState.viewer !== currentUser._uid) _ppBizLoad(plan.year);
  }
  function status(plan) {
    if (!canView(plan)) return '';
    if (_ppBizState.status === 'loading') return '<div role="status" class="qi-status">正在读取年度经营指标…</div>';
    if (_ppBizState.status === 'error') return '<div role="status" class="qi-status">年度经营指标暂时不可用，仍可更新本季进度。<button type="button" onclick="QuarterIndicators.retry()">重新读取</button></div>';
    return '';
  }
  function retry() {
    if (!canView(_ppState.plan)) return;
    _ppBizLoad(_ppState.plan.year);
    ppRenderView();
  }
  function list(plan) {
    if (!canView(plan) || _ppBizState.year !== plan.year || _ppBizState.viewer !== currentUser._uid ||
        _ppBizState.status !== 'ready' || !_ppBizState.data) return [];
    var all = _ppBizState.data.indicators || [];
    var gm = _ppExecRole(plan).canEditBiz;
    // 缺失编号、重复编号和按行号临时生成的编号均不用于持久关联。
    return all.filter(function (item) {
      return item.key && item.name && !/^ind\d+$/.test(item.key) &&
        all.filter(function (other) { return other.key === item.key; }).length === 1 &&
        (gm || _ppBizIndVisible(item, currentUser._uid));
    });
  }
  function linked(t, plan, options) {
    var ref = t.quarterIndicator;
    if (!ref || ref.year !== plan.year) return null;
    return options.find(function (item) { return item.key === ref.key; }) || null;
  }
  function columns(plan) {
    var cols = [['关联年度重点工作',160]];
    if (own(plan)) cols.push(['年度预期成果',165]);
    if (list(plan).length) cols.push(['公司年度经营指标',210]);
    cols.push(['本季目标与进度',213]);
    return cols;
  }
  function value(num, item) {
    var n = _ppBizNum(num);
    return n === null ? '待填' : _ppBizFmt(n, item.unit);
  }
  function numbers(item) {
    var sign = _ppBizNum(item.target) == null ? '' : item.direction === 'down' ? '≤ ' : '≥ ';
    return '目标 ' + sign + value(item.target, item) + '　实际 ' + value(item.actual, item);
  }
  function gap(row) {
    var m = row.metric;
    if (!m) return '';
    if (m.actual == null) return '待填实际值';
    if (row.met) return '已达标';
    var diff = Number(Math.abs(m.goal - m.actual).toPrecision(12));
    if (/^[%％]$/.test(m.unit)) return (m.goal > m.base ? '还需提高 ' : '还需降低 ') + diff + ' 个百分点';
    if (m.goal < m.base && /^(天|小时|分钟|秒|周)$/.test(m.unit)) return '还需缩短 ' + diff + ' ' + m.unit;
    return (m.goal > m.base ? '还差 ' : '还需减少 ') + diff + ' ' + m.unit;
  }
  function cells(plan, idx, source, row, editable) {
    var t = plan.tasks[idx], html = '', options = list(plan), item = linked(t, plan, options);
    var empty = '<span class="pp-q-empty">—</span>';
    if (own(plan)) {
      var standard = source && source.expectResult;
      html += '<td class="pp-q-text qi-standard">' + (standard ? _h(standard) : empty) + '</td>';
    }
    if (options.length) {
      var choose = !!(editable && own(plan) && row);
      var label = item ? '<span>' + _h(item.name) + '</span><small>' + _h(numbers(item)) + '</small>' :
        (choose ? '<span class="qi-add">' + (t.quarterIndicator ? '重新选择指标' : '＋ 关联指标') + '</span>' : empty);
      html += '<td class="pp-q-text qi-company">' + (choose ?
        '<button type="button" class="qi-pick" onclick="QuarterIndicators.pick(' + idx + ')">' + label + '</button>' : label) + '</td>';
    }
    html += '<td class="pp-q-text qi-outcome">';
    if (row) {
      var hint = gap(row);
      if (row.metric) html += '<span class="qi-gap' + (row.met ? ' qi-good' : '') + '">' + _h(hint) + '</span>';
      else html += t.expectResult ? _h(t.expectResult) : empty;
      html += QuarterOverview.indicator(row,idx,editable);
    } else html += empty;
    return html + '</td>';
  }
  // 在量化窗口只展示现有年度参考，不从年度目标推算或改写季度目标。
  function context(plan, task) {
    var src = _ppQuarterSource(task, _ppQuarterSources(plan));
    var item = linked(task, plan, list(plan));
    if (!item && !(src && src.expectResult)) return '';
    return '<div class="qi-context">' +
      (src && src.expectResult ? '<div><b>年度预期</b>' + _h(src.expectResult) + '</div>' : '') +
      (item ? '<div><b>公司指标</b>' + _h(item.name) + '<br>' + _h(numbers(item)) + '</div>' : '') +
      '</div>';
  }
  function pick(idx) {
    var plan = _ppState.plan, options = list(plan);
    if (!options.length || !own(plan) || _ppEditingLocked(plan)) return;
    var task = plan.tasks[idx];
    if (!task || !String(task.work || '').trim()) return;
    var selected = linked(task, plan, options);
    var html = '<p class="qo-name">' + _h(task.work) + '</p><form><div class="qi-options">';
    options.forEach(function (item, i) {
      html += '<label><input type="radio" name="choice" value="' + i + '"' + (item === selected ? ' checked' : '') +
        '><span>' + _h(item.name) + '<small>' + _h(numbers(item)) + '</small></span></label>';
    });
    html += '</div><p class="qi-desc">年度业绩仅供对照。更换指标会保留已填写的本季目标和实际值。</p><footer>' +
      (task.quarterIndicator ? '<button type="button" class="qo-remove">解除关联</button>' : '') +
      '<button type="button" class="qo-cancel">取消</button><button type="submit" class="qo-save"' + (selected ? '' : ' disabled') + '>确认关联</button></footer></form>';
    var el = QuarterOverview.dialog(plan.year + ' 年公司经营指标', html);
    el.classList.add('qi-dialog');
    var form = el.querySelector('form');
    function commit(item) {
      var now = _ppState.plan, t = now && now.tasks[idx];
      if (!own(now) || _ppState.mode !== 'quarter' || _ppEditingLocked(now) || now.year !== plan.year ||
          plan.quarter !== now.quarter || plan.name !== now.name || !t || !t.task_id || t.task_id !== task.task_id ||
          t.annualId !== task.annualId || !canView(now) || (item && !list(now).some(function (i) { return item.key === i.key; }))) {
        el.close();
        showToast('计划或可见指标已变化，请重新选择。');
        return;
      }
      if (item) t.quarterIndicator = {year:now.year,key:item.key};
      else delete t.quarterIndicator;
      el.close();
      if (!savePPPlan(now)) return;
      ppRenderView();
    }
    form.onchange = function () { form.querySelector('.qo-save').disabled = false; };
    form.onsubmit = function (event) {
      event.preventDefault();
      var radio = form.querySelector('input:checked');
      if (radio && options[radio.value]) commit(options[radio.value]);
    };
    form.querySelector('.qo-cancel').onclick = function () { el.close(); };
    if (task.quarterIndicator) form.querySelector('.qo-remove').onclick = function () { commit(null); };
  }
  // Excel 不携带公司指标。仅原计划导出再导入、双方都唯一匹配的同一项保留本地引用。
  function keepLinks(plan, tasks, book, data) {
    if (!own(plan) || book.SheetNames[0] !== plan.year + '-Q' + plan.quarter ||
        !data[0] || data[0][0] !== plan.name + ' ' + _ppPeriodExportLabel(plan) + PP_MODES.quarter + '工作计划') return;
    tasks.forEach(function (t) {
      if (!t.work) return;
      function same(other) {
        return other.work === t.work && (t.annualId ? t.annualId === other.annualId :
          !other.annualId && (other.annualWork || '') === (t.annualWork || ''));
      }
      var matches = plan.tasks.filter(same);
      if (matches.length !== 1 || tasks.filter(same).length !== 1) return;
      // 同表唯一匹配时保留季度任务编号，月度任务的来源引用才能继续定位。
      if (matches[0].task_id && !matches[0].collab_from) t.task_id = matches[0].task_id;
      var ref = matches[0].quarterIndicator;
      if (ref && ref.year === plan.year) t.quarterIndicator = {year:plan.year,key:ref.key};
    });
  }
  return {list:list,load:load,status:status,retry:retry,columns:columns,cells:cells,pick:pick,context:context,keepLinks:keepLinks};
})();
