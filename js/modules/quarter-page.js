// 仅季度页面使用的展示状态。展开项不写入员工计划。
var QuarterPage = (function () {
  'use strict';
  function closeTools(event) {
    var menu = document.querySelector('#wpToolbar .q5-more[open]');
    if (!menu) return;
    if (event.type === 'keydown') {
      if (event.key !== 'Escape') return;
      menu.querySelector('summary').focus();
    } else if (menu.querySelector('summary').contains(event.target)) return;
    menu.open = false;
  }
  document.addEventListener('click',closeTools);
  document.addEventListener('keydown',closeTools);
  function capture(page) {
    if (!page) return null;
    return {
      folds:Array.from(page.querySelectorAll('.q5-fold[open]')).map(function (d) {return d.id;}),
      expanded:Array.from(page.querySelectorAll('.q5-expand[aria-expanded=true]')).map(function (b) {return b.dataset.id;})
    };
  }
  function restore(page,state) {
    if (!state) return;
    page.querySelectorAll('.q5-fold').forEach(function (d) {d.open = state.folds.indexOf(d.id)>=0;});
    page.querySelectorAll('.q5-expand').forEach(function (b) {
      if (state.expanded.indexOf(b.dataset.id)>=0) toggle(b);
    });
  }
  function toggle(btn) {
    var sub = btn.closest('tr').nextElementSibling;
    if (!sub || !sub.classList.contains('q5-sub')) return;
    var open = btn.getAttribute('aria-expanded') !== 'true';
    btn.setAttribute('aria-expanded',String(open));
    sub.hidden = !open;
  }
  function title(t,idx,editable) {
    if (!t.work || !t.work.trim() || !t.task_id) return '';
    var id = _h(String(t.task_id)).replace(/"/g,'&quot;');
    return '<div class="q5-name"><button class="q5-expand" type="button" aria-expanded="false" data-id="' + id +
      '" aria-controls="q5-sub-' + idx + '" title="展开或收起月度里程碑" onclick="event.stopPropagation();QuarterPage.toggle(this)">' +
      '<svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.6" fill="none"><path d="m6 3 5 5-5 5"/></svg>' +
      '<span>' + _h(t.work) + '</span></button>' +
      (editable ? '<button type="button" class="q5-pencil" aria-label="编辑工作名称" title="编辑工作名称" onclick="event.stopPropagation();ppStartEditCell(this.closest(&quot;td&quot;))">' +
      '<svg width="14" height="14" viewBox="0 0 18 18" stroke="currentColor" stroke-width="1.4" fill="none"><path d="m3 12 9-9 3 3-9 9-4 1zM10 5l3 3"/></svg></button>' : '') + '</div>';
  }
  function sub(p,idx,entries,editable,n) {
    var t = p.tasks[idx];
    if (!entries || !entries.length || !t.task_id || !(t.work||'').trim()) return '';
    return '<tr id="q5-sub-' + idx + '" class="q5-sub" hidden><td colspan="' + n +
      '"><div class="q5-track">' + QuarterMonths.cells(p,idx,entries,editable,true) + '</div></td></tr>';
  }
  function add() {
    var p = _ppState.plan;
    if (!QuarterReview.own(p) || _ppEditingLocked(p)) return;
    var idx = p.tasks.findIndex(function (t) {return !t.carriedFrom && !(t.work||'').trim();});
    QuarterOverview.clearFilter();
    _ppQuarterView = 'results';
    if (idx < 0) {
      idx = p.tasks.length;
      if (idx>=15) return showToast('本季度最多安排 15 项工作');
      ppInsertRow(idx-1);
    } else ppRenderView();
    var cell = document.querySelector('.pp-q-table tr[data-task-idx="'+idx+'"] .col-work.editable');
    if (cell) {cell.scrollIntoView({block:'nearest'});ppStartEditCell(cell);}
  }
  function prior(t,p,prev) {
    return p.tasks.some(function (old) {
      var f = old.carriedFrom;
      return f && f.year === prev.y && f.quarter === prev.q &&
        (f.sourceId && t.task_id ? f.sourceId === t.task_id : old.work === t.work);
    });
  }
  function emptyFirst(p) {
    if (p.tasks.length !== 1) return false;
    var first = p.tasks[0], defaults = _ppQuarterDates(p.year,p.quarter);
    return Object.keys(first).every(function (k) {return !first[k] || k==='seq' || k==='task_id' || first[k]===defaults[k];});
  }
  function choose(p,prev,source,unfinished) {
    var limit = 15-p.tasks.length+(emptyFirst(p)?1:0);
    var html = '<p class="qo-name">' + _h(prev.labelText) + '　请选择需要延续的工作</p><form><div class="q5-options">';
    source.tasks.forEach(function (t,i) {
      if (!unfinished(t)) return;
      var used = prior(t,p,prev);
      html += '<label><input type="checkbox" value="' + i + '"' + (used?' disabled':'') + '><span>' + _h(t.work) + '</span>' +
        (used ? '<small>已转入</small>' : '') + '</label>';
    });
    html += '</div><p class="q5-count" role="status"></p><footer><button type="button" class="qo-cancel">取消</button>' +
      '<button type="submit" class="qo-save" disabled>转入所选</button></footer></form>';
    var el = QuarterOverview.dialog('转入上季未结项目',html);
    el.classList.add('q5-carry');
    var f = el.querySelector('form'), rows = Array.from(f.querySelectorAll('input:not(:disabled)'));
    var before = JSON.stringify(getPPPlan('quarter',p.year,p.quarter,null,p.name));
    function refresh() {
      var n = rows.filter(function (x) {return x.checked;}).length;
      f.querySelector('.q5-count').textContent = !rows.length ? '上季未结项目均已转入。' :
        '已选 ' + n + ' 项，本季还可转入 ' + Math.max(0,limit) + ' 项。';
      f.querySelector('.qo-save').disabled = !n || n>limit;
    }
    refresh();
    f.onchange = refresh;
    return new Promise(function (resolve) {
      el.addEventListener('close',function () {resolve(null);},{once:true});
      f.querySelector('.qo-cancel').onclick = function () {el.close();};
      f.onsubmit = function (e) {
        e.preventDefault();
        var picked = rows.filter(function (x) {return x.checked;}).map(function (x) {return Number(x.value);});
        if (!picked.length || picked.length>limit) return;
        var active = _ppState.plan;
        if (!QuarterReview.own(active) || active.name!==p.name || active.year!==p.year || active.quarter!==p.quarter ||
            _ppEditingLocked(active) || before!==JSON.stringify(getPPPlan('quarter',p.year,p.quarter,null,p.name)) ||
            JSON.stringify(source)!==JSON.stringify(getPPPlan('quarter',prev.y,prev.q,null,p.name))) {
          f.querySelector('.q5-count').textContent = '计划已变化，请关闭并重新选择。';
          return;
        }
        resolve(picked);
        el.close();
      };
    });
  }
  function examples() {
    QuarterOverview.dialog('怎样写清验收标准',
      '<p>写明交付时间、可验收的结果和衡量方式。有明确数量时，可在「当前进度及实际成果」中设置量化目标。</p>' +
      '<p><b>人才招聘</b>3 月 31 日前完成 5 名关键岗位人员入职。</p>' +
      '<p><b>市场开发</b>完成 20 家新增医院准入，以准入名单为准。</p>' +
      '<p><b>品质改善</b>产品一次合格率从 92% 提高到 95%。</p>' +
      '<p><b>流程优化</b>平均采购周期从 15 天缩短到 10 天。</p>');
  }
  return {capture:capture,restore:restore,toggle:toggle,title:title,sub:sub,add:add,choose:choose,prior:prior,emptyFirst:emptyFirst,examples:examples};
})();
