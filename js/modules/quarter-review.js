// 季度复盘与上级评价保存在本季计划中，旧版感悟与建议保留只读。
var QuarterReview = (function () {
  'use strict';
  var employee = [['achievements','本季度主要成果','交付了什么？取得了哪些实际成果？'],
    ['improvements','未达成目标及原因','差距有多大？主要原因是什么？'],
    ['nextActions','下季度改善措施','下一步准备采取什么措施？'],
    ['supportRequests','需要上级协调的事项','需要哪些资源或决策支持？']];
  var legacy = [['reflections','习得与感悟'],['innovation','创新与合理化建议']];
  var drafts = new Map();
  var manager = [['strengths','亮点与进步'],['expectations','新的期望']];
  function own(p) {
    return !!(currentUser && currentUser._uid) && p && p.mode === 'quarter' && !_ppState.viewingSub && !_ppState.viewingShared && p.name === _ppUserName();
  }
  function supervisor(p) {
    if (!currentUser || !currentUser._uid || !p || p.mode !== 'quarter' || _ppState.viewingSub !== p.name || _ppState.viewingShared || !isMySubordinate(p.name)) return false;
    var details = typeof getSubordinatesDetail === 'function' && currentUser && getSubordinatesDetail(currentUser._uid);
    return !(details && details[p.name] === 'indirect');
  }
  function visible(p) {
    return own(p) || supervisor(p);
  }
  function draftKey(p) {
    return JSON.stringify([currentUser && currentUser._uid,p.name,p.year,p.quarter]);
  }
  function pending(p) {
    return visible(p) && drafts.has(draftKey(p));
  }
  function discard(p) {
    drafts.delete(draftKey(p));
  }
  function hasText(p) {
    return employee.concat(legacy).some(function (f) {return (p[f[0]] || '').trim();});
  }
  function label(p) {
    if (pending(p)) return '未保存';
    if (p.bossEvaluated) return '已评价';
    if (p.summarySubmittedAt) return '待评价';
    if (own(p) && hasText(p)) return '草稿';
    return '未提交';
  }
  function button(p) {
    if (!visible(p)) return '';
    return '<button type="button" class="qr-launch" onclick="QuarterReview.open()">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M8 5H5v16h14V5h-3M8 3h8v5H8zM8 12h8M8 16h6"/></svg>' +
      '季度小结<span>' + label(p) + '</span></button>';
  }
  function supervisorAction(p) {
    if (!supervisor(p)) return '';
    return '<button type="button" class="wp-btn-primary" onclick="QuarterReview.open()">' +
      (p.bossEvaluated ? '查看评价' : '上级评价') + '</button>';
  }
  function field(p,f,write) {
    var v = p[f[0]] || '';
    if (!write && !v) return '';
    return '<label class="qr-field"><span>' + f[1] + '</span>' + (write ?
      '<textarea name="' + f[0] + '" rows="4" placeholder="' + (f[2] || '') + '">' + _h(v) + '</textarea>' :
      '<span class="qr-text">' + _h(v) + '</span>') + '</label>';
  }
  function suggest(p,s) {
    var outcome = [], concerns = [], help = [];
    s.rows.forEach(function (r,i) {
      if (!r) return;
      var t = p.tasks[i], metric = r.metric;
      var parts = [];
      if (r.met) parts.push('已达成');
      var text = (t.progressText || '').trim();
      if (text) parts.push(text);
      if (metric && metric.actual != null) {
        var actual = metric.actual + metric.unit;
        if (text.replace(/\s/g, '').indexOf(actual) < 0) parts.push('实际 ' + actual);
        parts.push('目标 ' + metric.goal + metric.unit);
      }
      if (parts.length) outcome.push(t.work + '　' + parts.join('  '));
      if (!r.met) {
        var gap = metric && metric.actual != null ? '距目标 ' +
          Number(Math.abs(metric.goal-metric.actual).toPrecision(10)) + (/^[%％]$/.test(metric.unit) ? ' 个百分点' : metric.unit) : '';
        concerns.push(t.work + '　' + ([gap,r.risk].filter(Boolean).join('，') || '暂未达成'));
        if (r.help) help.push(t.work + '　' + (t.remarks && !t.bossFeedback ? t.remarks : r.help));
      }
    });
    return {achievements:outcome.join('\n'),improvements:concerns.join('\n'),supportRequests:help.join('\n')};
  }
  function panel(p) {
    if (!visible(p)) return '';
    return '<details id="q5Review" class="q5-fold"><summary><b>季度工作复盘</b><span>' + label(p) +
      '　·　上级评价与建议</span></summary><section class="qr-dialog qr-inline"></section></details>';
  }
  function open() {
    var d = document.getElementById('q5Review');
    if (!d) return;
    d.open = true;
    d.showReview();
    d.scrollIntoView({block:'start'});
  }
  function bind(page,p) {
    var d = page.querySelector('#q5Review');
    if (!d) return;
    var el = d.querySelector('section');
    d.showReview = function () {
      if (el.isConnected && !el.firstChild && visible(p) && _ppState.plan === p) render(el,p);
    };
    d.ontoggle = function () { if (d.open) d.showReview(); };
    if (d.open) d.showReview();
  }
  function render(el,p) {
    var key = draftKey(p);
    var self = own(p), canWrite = self && !_ppEditingLocked(p);
    var canRate = !self && p.summarySubmittedAt && !p.bossEvaluated;
    var canRevoke = !self && p.bossEvaluated && (!p.bossName || p.bossName === _ppUserName());
    var readEmployee = self || p.summarySubmittedAt || p.bossEvaluated;
    var stats = QuarterOverview.measure(p), counts = stats.counts;
    var before = getPPPlan('quarter',p.year,p.quarter,null,p.name);
    var body =
      '<div class="qr-facts"><strong>' + _h(p.name) + '　' + p.year + ' 年' + _PP_QUARTER_LABELS[p.quarter-1] +
      '</strong><span>全季 ' + counts.all + ' 项</span><span>已达成 ' + counts.met + '</span><span>有风险 ' + counts.risk +
      '</span><span>待协调 ' + counts.help + '</span></div><form>';
    if (readEmployee) {
      body += '<div class="qr-title"><strong>员工小结</strong>' + (canWrite ?
        '<button type="button" class="qr-fill">从任务带入空白项</button>' : '') + '</div>';
      body += '<div class="qr-grid">' + employee.map(function (f) {
        return field(p,f,canWrite) || '<div class="qr-field"><span>' + f[1] + '</span><span class="qr-text">—</span></div>';
      }).join('') + '</div>';
      var more = legacy.map(function (f) { return field(p,f,false); }).join('');
      if (more) body += '<details><summary>查看原有感悟与建议</summary>' + more + '</details>';
      if (!canWrite && !hasText(p)) body += '<p>未填写文字小结</p>';
    } else body += '<p>员工尚未提交小结。提交后可在此评价，当前可在「时间与协同」中逐项反馈。</p>';
    if (p.bossEvaluated || canRate) {
      body += '<div class="qr-title qr-boss"><strong>上级评价与建议</strong><span>' +
        (p.bossEvaluated ? _h(p.bossName || '') + '　' + _h((p.bossEvaluatedAt || '').slice(0,10)) : '完成后员工可见') +
        '</span></div><div class="qr-grid">' + manager.map(function (f) { return field(p,f,!!canRate); }).join('') + '</div>';
    } else if (self) body += '<div class="qr-title qr-boss"><strong>上级评价与建议</strong><span>' +
      (p.summarySubmittedAt ? '等待直属主管评价' : '提交小结后由直属主管填写') + '</span></div>';
    if (canWrite && !p.submittedAt) body += '<p class="qm-help">可先保存草稿，提交季度计划后再提交小结。</p>';
    if (canRevoke) body += '<p class="qm-help">撤销评价后，员工可撤回小结再修改。</p>';
    body += '<div class="qr-message" role="status"></div><footer><button type="button" class="qo-cancel">收起</button>' +
      (canWrite ? '<button type="submit" value="save" class="' + (p.submittedAt ? 'qr-draft' : 'qo-save') + '">保存草稿</button>' : '') +
      (canWrite && p.submittedAt ? '<button type="submit" value="submit" class="qo-save">提交小结</button>' : '') +
      (canRate ? '<button type="submit" value="rate" class="qo-save">完成评价</button>' : '') +
      (canRevoke ? '<button type="submit" value="revoke" class="qo-save">撤销评价</button>' : '') + '</footer></form>';
    el.innerHTML = body;
    var form = el.querySelector('form'), msg = form.querySelector('.qr-message');
    // 仅在当前页面记住未保存输入，避免表格刷新覆盖草稿。
    var controls = Array.from(form.querySelectorAll('textarea'));
    var draftFields = drafts.get(key);
    form.oninput = function () {
      var fields = {};
      controls.forEach(function (a) {
        if (a.value !== a.defaultValue) fields[a.name] = {start:a.defaultValue,text:a.value};
      });
      if (Object.keys(fields).length) drafts.set(key,fields);
      else discard(p);
      msg.textContent = pending(p) ? '有未保存的修改' : '';
      el.parentElement.querySelector('summary span').textContent = label(p) + '　·　上级评价与建议';
      var button = document.querySelector('#wpContent .qr-launch span');
      if (button) button.textContent = label(p);
    };
    if (draftFields) {
      controls.forEach(function (a) {
        var value = draftFields[a.name];
        if (value && value.start === a.defaultValue) a.value = value.text;
      });
      form.oninput();
    }
    form.querySelector('.qo-cancel').onclick = function () { el.parentElement.open = false; };
    if (canWrite) form.querySelector('.qr-fill').onclick = function () {
      var draft = suggest(p,stats), filled = 0;
      Object.keys(draft).forEach(function (key) {
        if (!form.elements[key].value.trim() && draft[key]) {
          var area = form.elements[key];
          area.value = draft[key];
          area.style.height = Math.min(168,area.scrollHeight+3) + 'px';
          filled++;
        }
      });
      if (filled) form.oninput();
      msg.textContent = filled ? '已带入整季记录，请核对后保存。' : '没有可补入的空白项，原文已保留。';
    };
    form.onsubmit = function (event) {
      event.preventDefault();
      var action = event.submitter && event.submitter.value, plan = _ppState.plan;
      if (!action) return;
      var latest = getPPPlan('quarter',p.year,p.quarter,null,p.name);
      if (!visible(plan) || !latest || !before || plan.year !== p.year || plan.quarter !== p.quarter ||
          plan.name !== p.name || self !== own(plan) ||
          (JSON.stringify(before) !== JSON.stringify(latest) && JSON.stringify(plan) !== JSON.stringify(latest))) {
        msg.textContent = '计划已变更，请保留手写内容，刷新并核对后再保存。';
        return;
      }
      var changed = [], notice;
      if (canWrite && own(plan) && !_ppEditingLocked(latest) && (action === 'save' || action === 'submit')) {
        if (action === 'submit' && !latest.submittedAt) return;
        changed = employee;
        notice = '小结草稿已保存';
      } else if (canRate && action === 'rate' && supervisor(plan) && latest.summarySubmittedAt && !latest.bossEvaluated) {
        changed = manager;
        latest.bossEvaluated = true;
        latest.bossEvaluatedAt = new Date().toISOString();
        latest.bossName = _ppUserName();
        notice = '已完成上级评价';
      } else if (canRevoke && action === 'revoke' && supervisor(plan) && latest.bossEvaluated) {
        if (!window.confirm('确定撤销这次评价？员工可自行撤回小结继续修改。')) return;
        latest.bossEvaluated = false;
        latest.bossEvaluatedAt = latest.bossName = '';
        notice = '评价已撤销';
      } else return;
      changed.forEach(function (f) { latest[f[0]] = form.elements[f[0]].value; });
      if (!savePPPlan(latest,{skipCollab:true})) return;
      var saved = getPPPlan('quarter',p.year,p.quarter,null,p.name);
      if (!saved || saved.updatedAt !== latest.updatedAt) { msg.textContent = '未能保存，请检查存储空间。'; return; }
      drafts.delete(key);
      el.parentElement.open = false;
      ppRenderView();
      if (action === 'submit') submitPPSummary();
      else showToast(notice);
    };
  }
  // 等待用户确认期间若其他窗口已提交、撤回或评价，不覆盖较新的计划。
  function guard(p) {
    var before = p.mode === 'quarter' && getPPPlan('quarter',p.year,p.quarter,null,p.name);
    return function () {
      if (p.mode !== 'quarter') return true;
      var latest = getPPPlan('quarter',p.year,p.quarter,null,p.name);
      if (p === _ppState.plan && own(p) && latest && !latest.bossEvaluated &&
          (latest.submittedAt || null) === (p.submittedAt || null) &&
          (latest.summarySubmittedAt || null) === (p.summarySubmittedAt || null) &&
          JSON.stringify(before) === JSON.stringify(latest)) return true;
      ppRenderView();
      showToast('计划状态已更新，请核对后再操作');
      return false;
    };
  }
  return {hasText:hasText,discard:discard,panel:panel,bind:bind,pending:pending,guard:guard,own:own,supervisor:supervisor,button:button,supervisorAction:supervisorAction,open:open};
})();
