// 公司季度业绩按年度指标的编号、单位和授权读取，不使用个人任务的进度。
var QuarterBusiness = (function () {
  'use strict';
  function number(x) {
    if (x == null || String(x).trim() === '') return null;
    var n = Number(String(x).replace(/,/g,''));
    return Number.isFinite(n) ? n : null;
  }
  function normalize(raw) {
    var data = {};
    for (var q = 1; q <= 4; q++) {
      var row = raw && raw[q];
      if (row) data[q] = {target:number(row.target),actual:number(row.actual)};
    }
    return data;
  }
  function valid(p) {
    return p && p.mode === 'quarter' && !_ppState.viewingShared &&
      _ppBizState.year === p.year && _ppBizState.status === 'ready' &&
      currentUser && _ppBizState.viewer === currentUser._uid;
  }
  function canSet(p) {
    return valid(p) && QuarterReview.own(p) && _ppExecRole(p).canEditBiz;
  }
  function fmt(n,unit) {
    if (n == null) return '—';
    return n.toLocaleString('zh-CN',{maximumFractionDigits:4}) + (unit || '');
  }
  function cumulative(ind) {
    return ind.unit !== '%' && ind.unit !== '％' && ['revenue','profit','cashflow'].indexOf(ind.key) >= 0;
  }
  function performance(ind,q) {
    var all = normalize(ind.quarters), v = all[q] || {}, target = v.target, actual = v.actual;
    var down = ind.direction === 'down', unit = ind.unit, gap = '—', state = '待填报', tone = 'none';
    var sum = 0, count = 0;
    if (cumulative(ind)) {
      for (var m = 1; m <= q; m++) if (all[m] && all[m].actual != null) { count++; sum += all[m].actual; }
    }
    if (target != null && actual != null) {
      var met = down ? actual <= target : actual >= target;
      state = met ? '已达标' : down ? '超标' : '未达标';
      tone = met ? 'good' : !down && target > 0 && actual / target >= 0.9 ? 'near' : 'low';
      if (!down && target > 0) {
        var pct = actual / target * 100, rounded = Math.round(pct);
        gap = !met && rounded === 100 ? (pct >= 99.995 ? '<100%' : fmt(pct,'%')) :
          (rounded === 90 && pct < 90 ? '<90%' : rounded + '%');
      } else {
        gap = actual === target ? '达到目标' : (down ? (met ? '低于上限 ' : '超标 ') : (met ? '超出 ' : '还差 ')) +
          fmt(Math.abs(actual - target), /^(%|％)$/.test(unit) ? ' 个百分点' : unit);
      }
    }
    return {name:ind.name,year:(_ppBizNum(ind.target) == null ? '' : down ? '≤ ' : '') + fmt(_ppBizNum(ind.target),unit),
      target:(target != null && down ? '≤ ' : '') + fmt(target,unit),actual:fmt(actual,unit),gap:gap,state:state,tone:tone,
      sum:count && q > 1 ? (count === q ? '年内累计 ' : '已填 ' + count + ' 季合计 ') + fmt(sum,unit) : ''};
  }
  function panel(p) {
    if (!valid(p)) return '';
    var edit = canSet(p);
    var items = QuarterIndicators.list(p).filter(function (i) { return edit || Object.keys(normalize(i.quarters)).length; });
    if (!items.length) return '';
    var rows = items.map(function (i) { return performance(i,p.quarter); });
    var n = rows.filter(function (r) { return r.tone === 'near' || r.tone === 'low'; }).length;
    var heads = ['经营指标','年度目标',_PP_QUARTER_LABELS[p.quarter-1] + '目标','实际达成','达成率或差距','状态'];
    var html = '<details class="q5-fold qb" id="qbPanel"><summary><b>季度经营指标</b><span>' + rows.length +
      ' 项' + (n ? ' · ' + n + ' 项需关注' : '') + '</span></summary><div class="qb-body">' +
      '<table><thead><tr>' + heads.map(function (v) {return '<th scope="col">' + v + '</th>';}).join('') + '</tr></thead><tbody>';
    rows.forEach(function (r,i) {
      var name = edit ? '<button type="button" onclick="QuarterBusiness.edit(' + i + ')">' + _h(r.name) + '　设置</button>' : _h(r.name);
      var vals = [name,_h(r.year),_h(r.target),_h(r.actual) + (r.sum ? '<small>' + _h(r.sum) + '</small>' : ''),_h(r.gap),
        '<span class="qb-status qb-' + r.tone + '">' + r.state + '</span>'];
      html += '<tr>' + vals.map(function (v,j) {return '<td data-label="' + heads[j] + '">' + v + '</td>';}).join('') + '</tr>';
    });
    return html + '</tbody></table><p>达成率按本季实际值与本季目标计算。收入、利润和经营现金流按季累计，比例指标按本季口径展示。</p></div></details>';
  }
  function edit(i) {
    var p = _ppState.plan;
    if (!canSet(p)) return;
    var ind = QuarterIndicators.list(p)[i];
    if (!ind) return;
    var old = normalize(ind.quarters);
    var html = '<p class="qo-name">' + p.year + ' 年 · ' + _h(ind.name) + '　年度目标 ' + _h(performance(ind,p.quarter).year) +
      '</p><form><div class="qb-grid"><span>季度</span><span>季度目标</span><span>本季实际</span>';
    for (var q = 1; q <= 4; q++) {
      html += '<b>' + _PP_QUARTER_LABELS[q-1] + '</b>';
      ['target','actual'].forEach(function (field) {
        var v = old[q] && old[q][field];
        html += '<input name="' + field + q + '" type="number" step="any" aria-label="' + _PP_QUARTER_LABELS[q-1] +
          (field === 'target' ? '目标' : '实际') + '" value="' + (v == null ? '' : v) + '">';
      });
    }
    html += '</div><p class="qb-note" role="status"></p><footer><button type="button" class="qo-cancel">取消</button>' +
      '<button type="submit" class="qo-save">保存季度数据</button></footer></form>';
    var el = QuarterOverview.dialog('设置季度经营指标',html);
    el.classList.add('qb-editor');
    var form = el.querySelector('form'), note = form.querySelector('p');
    function calc() {
      var a = {}, total = 0, count = 0;
      for (var k=1;k<=4;k++) {
        var t = number(form.elements['target'+k].value), v = number(form.elements['actual'+k].value);
        if (t != null || v != null) a[k] = {target:t,actual:v};
        if (t != null) { total += t; count++; }
      }
      note.textContent = cumulative(ind) ? '已填 ' + count + ' 季目标合计 ' + fmt(total,ind.unit) + '，年度目标保持不变。' :
        '每季独立填报，年度数值由年度模块维护。';
      return a;
    }
    calc();
    form.oninput = calc;
    form.querySelector('.qo-cancel').onclick = function () {el.close();};
    form.onsubmit = function (e) {
      e.preventDefault();
      var live = _ppState.plan;
      if (!canSet(live) || p.year !== live.year || p.name !== live.name ||
          QuarterIndicators.list(live).indexOf(ind) < 0 || JSON.stringify(old) !== JSON.stringify(normalize(ind.quarters))) {
        note.textContent = '业绩或权限已更新，请关闭窗口并重新核对。';
        return;
      }
      ind.quarters = calc();
      _ppBizPersist();
      el.close();
      ppRenderView();
      if (!window.hwmPlans) showToast('已保存季度经营指标');
    };
  }
  return {panel:panel,edit:edit,normalize:normalize,performance:performance};
})();
