// 月度任务保存来源季度和任务 ID。季度表按月读取原任务，状态和积分仍由月度模块处理。
var QuarterMonths = (function () {
  'use strict';
  function permitted(key) { return typeof hasPermission === 'function' && hasPermission(key); }
  function own(p) { return p && !_ppState.viewingShared && !_ppState.viewingSub && p.name === _ppUserName(); }
  function available(p) {
    return p && p.mode === 'quarter' && permitted('monthly') && permitted('quarterly') &&
      !_ppState.viewingShared && (own(p) || (_ppState.viewingSub === p.name && isMySubordinate(p.name)));
  }
  function months(p) {
    var first = (p.quarter - 1) * 3 + 1;
    return [first,first+1,first+2];
  }
  function linked(row,p,task) {
    var ref = row.quarterSource;
    return ref && ref.year === p.year && ref.quarter === p.quarter && task.task_id && ref.id === task.task_id;
  }
  function read(p,m) {
    return getPPPlan('month',p.year,null,m,p.name);
  }
  function snapshot(p) {
    if (!available(p)) return [];
    return months(p).map(function (m) {
      var plan = read(p,m);
      if (plan) _ppCalcScore(plan);
      return {month:m,plan:plan};
    });
  }
  function dates(p,m,t) {
    var stem = p.year + '-' + String(m).padStart(2,'0') + '-';
    var start = stem + '01', end = stem + new Date(p.year,m,0).getDate();
    if (t.startDate > start) start = t.startDate;
    if (t.plannedDate && t.plannedDate < end) end = t.plannedDate;
    return {start:start,end:end};
  }
  function state(t) {
    if (t.status === '暂缓 / 搁置' || t.status === '未完成') return [t.status,'paused'];
    if (t.status === '延期交付') return [t.status,'done'];
    if (t.actualDate || t.status === '已完成') return ['已完成','done'];
    if (t.startDate && t.startDate > _getTodayStr()) return ['待启动','soon'];
    if (t.plannedDate && t.plannedDate < _getTodayStr()) return ['已逾期','paused'];
    return [t.status || '进行中','active'];
  }
  function cells(p,idx,entries,editable,inline) {
    var t = p.tasks[idx];
    return entries.map(function (entry) {
      var month = entry.month, plan = entry.plan, locked = plan && _ppEditingLocked(plan);
      var child = plan && plan.tasks.find(function (r) { return linked(r,p,t); });
      var d = dates(p,month,t), outside = d.start > d.end;
      var enabled = own(p) && !!t.task_id && !!(t.work || '').trim() && (child || (editable && !locked && !outside));
      var content;
      if (child) {
        var status = state(child), date = child.actualDate || child.plannedDate;
        content = '<span>' + _h(child.work || '未命名任务') + '</span><small><span class="qm-' + status[1] +
          '">' + _h(status[0]) + '</span>' + (date ? ' · ' + _h(date.slice(5).replace('-','.')) +
          (child.actualDate ? '' : ' 截止') : '') + '</small>';
      } else if (enabled) content = '<span class="qm-add">＋ 安排任务</span>';
      else content = '<span class="pp-q-empty">' + (outside || !(t.work || '').trim() ? '—' : locked ? '月计划已锁定' : '未安排') + '</span>';
      if (enabled) content = '<button type="button" class="qm-open" onclick="QuarterMonths.open(' +
        idx + ',' + month + ')">' + content + '</button>';
      if (inline) return '<div class="qm-cell" data-month="' + month + '"><b>' + month + '月</b>' + content + '</div>';
      return '<td class="pp-q-text qm-cell" data-month="' + month + '">' + content + '</td>';
    }).join('');
  }
  function open(idx,month) {
    var p = _ppState.plan;
    if (!available(p) || !own(p) || months(p).indexOf(month) < 0) return;
    var t = p.tasks[idx], plan = read(p,month);
    var before = getPPPlan('quarter',p.year,p.quarter,null,p.name);
    if (!t || !t.task_id || !(t.work || '').trim()) return;
    if (plan && (plan.name !== p.name || plan.year !== p.year || plan.month !== month)) return;
    var tasks = plan ? plan.tasks : [], d = dates(p,month,t);
    var child = tasks.find(function (r) { return linked(r,p,t); });
    var locked = _ppEditingLocked(p) || _ppEditingLocked(plan);
    if (!child && (locked || d.start > d.end)) return;
    var choices = tasks.filter(function (r) {
      return (r.work || '').trim() && !r.collab_from && !p.tasks.some(function (q) { return linked(r,p,q); });
    });
    var body = '<p class="qo-name">' + _h(t.work) + '</p><form>';
    if (child) {
      body += '<div class="qm-detail"><strong>' + _h(child.work || '未命名任务') + '</strong><p>' +
        _h(state(child)[0]) + '　' + _h(child.startDate || '—') + ' 至 ' + _h(child.plannedDate || '—') + '</p></div>' +
        '<p class="qm-help">' + (locked ? '季度或月度计划已锁定。' : '解除关联后，原月度任务仍会保留。') + '</p>';
    } else {
      if (choices.length) body += '<label>任务来源<select name="source"><option value="">新建月度任务</option>' +
        choices.map(function (r,i) {
          return '<option value="' + i + '">关联已有 · ' + _h(r.work) + '</option>';
        }).join('') + '</select></label>';
      body += '<div class="qm-fields"><label>月度任务<textarea name="work" rows="2"></textarea></label>' +
        '<label>计划完成时间<input type="date" name="due" min="' + d.start + '" max="' + d.end + '" value="' + d.end + '"></label></div>' +
        '<p class="qm-help"></p>';
    }
    body += '<div class="qm-error" role="alert"></div><footer>' +
      (child && !locked ? '<button type="button" class="qo-remove">解除关联</button>' : '') +
      '<button type="button" class="qo-cancel">取消</button><button class="qo-save" type="submit">' +
      (child ? '查看' + month + '月计划' : '加入月计划') + '</button></footer></form>';
    var dialog = QuarterOverview.dialog(p.year + ' 年 ' + month + ' 月任务',body);
    dialog.classList.add('qm-dialog');
    var form = dialog.querySelector('form'), f = form.elements;
    function selected() { return f.source && f.source.value !== '' ? choices[Number(f.source.value)] : null; }
    function error(msg) { form.querySelector('.qm-error').textContent = msg; }
    function change() {
      var existing = selected();
      form.querySelector('.qm-fields').hidden = !!existing;
      f.work.disabled = f.due.disabled = !!existing;
      form.querySelector('.qm-help').textContent = existing ?
        '沿用已有任务的名称、日期和进度，不重复创建。' : '任务会出现在' + month + '月计划中，完成状态在月计划里更新。';
      form.querySelector('.qo-save').textContent = existing ? '确认关联' : '加入月计划';
      error('');
    }
    if (!child) {
      f.work.value = t.work;
      if (f.source) {
        var same = choices.findIndex(function (r) { return (r.work || '').trim() === (t.work || '').trim(); });
        if (same >= 0) f.source.value = same;
        f.source.onchange = change;
      }
      change();
    }
    function apply(unlink) {
      var current = _ppState.plan;
      if (!available(current) || !own(current) || current.year !== p.year || current.quarter !== p.quarter ||
          current.name !== p.name || !current.tasks[idx] || current.tasks[idx].task_id !== t.task_id) {
        return error('当前计划已变更，请重新打开。');
      }
      if (child && !unlink) {
        dialog.close();
        setPeriodMode('month',{year:p.year,month:month});
        return;
      }
      var q = getPPPlan('quarter',p.year,p.quarter,null,p.name);
      var latest = read(p,month);
      if (!q || !before || _ppEditingLocked(q) || _ppEditingLocked(latest) || !q.tasks[idx] ||
          q.tasks[idx].task_id !== t.task_id || JSON.stringify(q.tasks[idx]) !== JSON.stringify(before.tasks[idx]) ||
          JSON.stringify(latest) !== JSON.stringify(plan)) return error('计划已更新或锁定，请关闭窗口后重新查看。');
      var dest = latest || _ppNewPlan('month',p.year,null,month,p.name);
      if (unlink) {
        delete dest.tasks[tasks.indexOf(child)].quarterSource;
      } else {
        var row = selected();
        if (row) row = dest.tasks[tasks.indexOf(row)];
        else {
          var work = f.work.value.trim();
          if (!work || !f.due.value || f.due.value < d.start || f.due.value > d.end) return error('请填写任务和范围内的完成日期。');
          if (tasks.some(function (r) { return (r.work || '').trim() === work; })) return error('本月已有同名任务，请选已有任务或更改名称。');
          var blank = dest.tasks.findIndex(function (r) {
            return Object.keys(r).every(function (k) { return k === 'seq' || k === 'task_id' || !r[k]; });
          });
          if (blank < 0 && dest.tasks.length >= 15) return error('本月已有 15 项任务，请关联已有任务。');
          row = Object.assign(_ppBlankTask(0),{work:work,startDate:d.start,plannedDate:f.due.value,
            status:'进行中',goal:_PP_Q_SCORE_KEYS[t.goal] || t.goal || '',task_id:_collabNewTaskId()});
          if (row.goal === '待定') row.goal = '';
          if (blank < 0) dest.tasks.push(row); else dest.tasks[blank] = row;
        }
        row.quarterSource = {year:p.year,quarter:p.quarter,id:t.task_id};
      }
      dest.tasks.forEach(function (r,i) { r.seq = i+1; });
      if (!savePPPlan(dest,{skipCollab:true})) return;
      var saved = read(p,month);
      if (!saved || JSON.stringify(saved.tasks) !== JSON.stringify(dest.tasks)) return error('月计划未能保存，请检查本机存储空间。');
      dialog.close();
      ppRenderView();
      showToast(unlink ? '已解除关联，月度任务保留' : '已关联' + month + '月计划');
    }
    form.onsubmit = function (e) { e.preventDefault(); apply(false); };
    form.querySelector('.qo-cancel').onclick = function () { dialog.close(); };
    if (child && !locked) form.querySelector('.qo-remove').onclick = function () { apply(true); };
  }
  function keepLinks(p,tasks,book,data) {
    if (!own(p) || p.mode !== 'month' || book.SheetNames[0] !== p.year + '-' + p.month ||
        !data[0] || data[0][0] !== p.name + ' ' + _ppPeriodExportLabel(p) + PP_MODES.month + '工作计划') return;
    tasks.forEach(function (t) {
      function same(r) { return t.work && r.work === t.work; }
      var matches = p.tasks.filter(same);
      if (matches.length !== 1 || tasks.filter(same).length !== 1) return;
      var old = matches[0], ref = old.quarterSource;
      if (!ref || ref.year !== p.year || ref.quarter !== Math.ceil(p.month / 3) || old.collab_from) return;
      t.quarterSource = {year:ref.year,quarter:ref.quarter,id:ref.id};
      if (old.task_id) t.task_id = old.task_id;
    });
  }
  function returnButton(p,t) {
    var ref = t.quarterSource;
    if (!own(p) || !ref || !permitted('quarterly') || ref.year !== p.year || ref.quarter !== Math.ceil(p.month/3)) return '';
    var parent = getPPPlan('quarter',p.year,ref.quarter,null,p.name);
    if (!parent || !parent.tasks.some(function (q) { return q.task_id && q.task_id === ref.id; })) return '';
    return '<button type="button" class="qm-return" onclick="event.stopPropagation();QuarterMonths.back()">返回' +
      _PP_QUARTER_LABELS[ref.quarter-1] + '分解 ↗</button>';
  }
  function back() {
    var p = _ppState.plan;
    if (!own(p) || p.mode !== 'month' || !permitted('quarterly')) return;
    setPeriodMode('quarter',{year:p.year,quarter:Math.ceil(p.month/3)});
    ppQuarterSwitch('months');
  }
  return {keepLinks:keepLinks,available:available,months:months,snapshot:snapshot,cells:cells,open:open,returnButton:returnButton,back:back};
})();
