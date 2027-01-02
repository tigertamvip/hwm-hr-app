// ===== HWM HR - 数据中心 v2 =====
// 驾驶舱风格：左侧导航 + 圆饼图 + 统计模块 + 评级分布 + 排名表

var _dsFilter = { scope: 'all', period: 'week', sort: 'score_desc' };
var _dsRankData = [];
var _dsTab = 'cockpit';

function dashboardInit() {
  try {
    _dsFilter = { scope: 'all', period: 'week', sort: 'score_desc' };
    _dsTab = 'cockpit';
    _dsBuildNav();
    _dsSwitchTab('cockpit');
  } catch (e) {
    console.error('[DS] dashboardInit error:', e);
    var content = document.getElementById('dashboardContent');
    if (content) {
      content.innerHTML = '<div class="ds-card" style="padding:40px;text-align:center;color:#dc2626"><div style="font-size:16px;font-weight:600;margin-bottom:8px">⚠️ 数据中心初始化异常</div><div style="font-size:12px;color:var(--text-hint);font-family:monospace;text-align:left;max-width:600px;margin:0 auto;white-space:pre-wrap">' + (e.stack || e.message || '未知错误') + '</div></div>';
    }
  }
}

// ★ V0.6.1.ix: _dsShowDebug 已移除（调试任务完成）


function _h(v) { return String(v||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

// ★ V0.6.1.j50: 过滤历史脏数据产生的伪用户，避免“未知”进入排名
// ★ V0.7.1fi: 加入"人资负责人"——2026-06-28 赵小姣测试计划误以角色名为 username 写入云端的残留（云端行已删，本地 localStorage 残留靠此过滤）
function _dsIsValidPlanUserName(name) {
  var n = String(name || '').trim();
  return n !== '' && n !== '未知' && n !== '未设置' && n !== 'undefined' && n !== 'null' && n !== 'me' && n !== '人资负责人';
}

// ★ V0.7.1fi: 离职过滤 — 与 MBO 模块同一口径（花名册查得到且已离职才隐藏，查不到保守保留）
function _dsIsResigned(name) {
  try { return typeof _isResignedByName === 'function' && _isResignedByName(name); } catch (e) { return false; }
}

// ★ V0.7.1fm: 未注册账号的计划主人，须确有其人（在花名册中）才并入统计——Demo 程序污染主库事件
function _dsInRoster(name) {
  try {
    if (typeof _getEmpDB !== 'function') return false;
    var emps = _getEmpDB();
    for (var i = 0; i < emps.length; i++) {
      var e = emps[i];
      if (e && (e.name || e['姓名']) === name) return true;
    }
  } catch (err) {}
  return false;
}

function _dsBuildNav() {
  var nav = document.getElementById('dsNavItems');
  if (!nav) return;
  // ★ V0.7.1fh: 导航 emoji 全线性 SVG 图标（Lucide 风格，currentColor 继承）
  var _ic = function (p) { return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="display:block">' + p + '</svg>'; };
  var html = '<div class="ds-nav-section-title">' + _ic('<line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/>') + ' 数据驾驶舱</div>';
  var items = [
    { icon: _ic('<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6"/><path d="M9 16h6"/>'), label: '本周行动', tab: 'cockpit' },
    { icon: _ic('<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>'), label: '月度计划', tab: 'monthly' },
    { icon: _ic('<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>'), label: '年度目标', tab: 'annual' },
    { icon: _ic('<path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v6a5 5 0 0 1-10 0V4z"/><path d="M7 6H4a2 2 0 0 0 0 4h3"/><path d="M17 6h3a2 2 0 0 1 0 4h-3"/>'), label: '三年规划', tab: 'plan3y', disabled: true },
    '<sep>',
    '<group>数据报告</group>',
    { icon: _ic('<path d="M9 3h6"/><path d="M10 3v6L4.5 19a2 2 0 0 0 1.8 3h11.4a2 2 0 0 0 1.8-3L14 9V3"/><path d="M7 15h10"/>'), label: '研发数据', tab: 'data_report' },
    { icon: _ic('<path d="M2 20h20"/><path d="M4 20V8l6 4V8l6 4V4h4v16"/>'), label: '制造数据', tab: 'data_report' },
    { icon: _ic('<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.3 7 12 12 20.7 7"/><line x1="12" y1="22" x2="12" y2="12"/>'), label: '采购数据', tab: 'data_report' },
    { icon: _ic('<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>'), label: '质量数据', tab: 'data_report' },
    { icon: _ic('<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>'), label: '营销数据', tab: 'data_report' },
    { icon: _ic('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'), label: '人力数据', tab: 'data_report' },
    { icon: _ic('<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>'), label: '财务数据', tab: 'data_report' },
    { icon: _ic('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>'), label: '注册数据', tab: 'data_report' },
    { icon: _ic('<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>'), label: '其他数据', tab: 'data_report' }
  ];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (it === '<sep>') { html += '<div class="ds-nav-sep"></div>'; continue; }
    if (it === '<group>数据报告</group>') { html += '<div class="ds-nav-group">数据报告</div>'; continue; }
    var cls = 'ds-nav-item' + (_dsTab === it.tab ? ' ds-nav-active' : '') + (it.disabled ? ' disabled' : '');
    var onclick = it.disabled ? '' : ' onclick="_dsSwitchTab(\'' + it.tab + '\')"';
    html += '<div class="' + cls + '"' + onclick + ' style="' + (it.disabled ? 'opacity:.4;cursor:default' : '') + '"><span class="ds-nav-icon">' + it.icon + '</span>' + it.label + '</div>';
  }
  nav.innerHTML = html;
}

function _dsSwitchTab(tab) {
  try {
    _dsTab = tab;
    _dsBuildNav();
    var content = document.getElementById('dashboardContent');
    if (!content) return;
    _dsRefreshData();
    switch (tab) {
      case 'cockpit': content.innerHTML = _dsBuildCockpit(); _dsRenderRankTable(); break;
      case 'weekly': content.innerHTML = _dsBuildCockpit(); _dsRenderRankTable(); break;
      case 'monthly': content.innerHTML = _dsBuildMonthly(); break;
      case 'annual': content.innerHTML = _dsBuildAnnual(); break;
      case 'data_report': content.innerHTML = _dsBuildDataReport(); break;
      case 'quality': content.innerHTML = _dsBuildQuality(); break;
      case 'trend': content.innerHTML = _dsBuildTrend(); break;
      case 'medalboard': content.innerHTML = _dsBuildMedalBoard(); break;
      default: content.innerHTML = _dsBuildCockpit();
    }
  } catch (e) {
    console.error('[DS] _dsSwitchTab error:', e);
    var content = document.getElementById('dashboardContent');
    if (content) {
      content.innerHTML = '<div class="ds-card" style="padding:40px;text-align:center;color:#dc2626"><div style="font-size:16px;font-weight:600;margin-bottom:8px">⚠️ 页面切换异常</div><div style="font-size:12px;color:var(--text-hint);font-family:monospace;text-align:left;max-width:600px;margin:0 auto;white-space:pre-wrap">' + (e.stack || e.message || '未知错误') + '</div></div>';
    }
  }
}

// ===== 数据加载 =====
var _dsData = {};

function _dsRefreshData() {
  var now = new Date();
  var year = now.getFullYear();
  // ★ V0.6.1.iv: 评估周 = ISO 周 -1（不显示本周还没填的数据,改用上周数据）
  var week = Math.max(1, _getISOWeek(now) - 1);
  var allPlans = {};
  try {
    // Step 1: 从 localStorage 读取所有 hwm_workplans_* 数据
    for (var k in localStorage) {
      // ★ V0.6.1.ia: 跳过 _backup 备份 key（避免被当成另一用户）
      if (k.indexOf('_backup') > 0) continue;
      if (k.startsWith((window.hwmPlans?hwmPlans.weekPrefix:'hwm_workplans_'))) {
        var planUser = k.replace((window.hwmPlans?hwmPlans.weekPrefix:'hwm_workplans_'), '').trim();
        if (!_dsIsValidPlanUserName(planUser)) continue;
        var d = JSON.parse(localStorage.getItem(k) || '{}');
        for (var wk in d) { if (!allPlans[wk]) allPlans[wk] = {}; allPlans[wk][planUser] = d[wk]; }
      }
    }
    // ★ V0.6.1.hs: 智能合并 _wpData — 只覆盖较新的版本
    if (typeof _wpData !== 'undefined' && _wpData) {
      for (var wk2 in _wpData) {
        if (!allPlans[wk2]) { allPlans[wk2] = {}; }
        var uk = (_wpData[wk2] && _wpData[wk2].name) || ((currentUser && currentUser.name) || 'me');
        var lp = allPlans[wk2][uk];
        var wpp = _wpData[wk2];
        // 比较 updatedAt，只保留较新版本（避免陈旧 _wpData 覆盖 localStorage 新数据）
        if (!lp || (wpp.updatedAt && lp.updatedAt && wpp.updatedAt > lp.updatedAt)) {
          allPlans[wk2][uk] = wpp;
        }
      }
    }
  } catch (e) {}

  var users = {};
  for (var uid in USERS) {
    if (uid === '管理员' || USERS[uid].role === 'admin') continue;
    var _uName = USERS[uid].name || uid;
    if (_dsIsResigned(_uName)) continue; // ★ V0.7.1fi: 离职人员不进数据中心（洪传跃事件）
    users[_uName] = USERS[uid];
  }
  // ★ V0.6.1.iw: 关键修复 — 把 allPlans 里的所有 user 也加入 users 字典
  // (避免 USERS 没注册该员工时,心情/评级数据被忽略)
  // ★ V0.7.1fm: 并入规则收紧——必须在 USERS 或花名册中（Demo 程序 2026-07 污染主库事件：张玉基/华晨/赵建国/王鹏/王博），并排除管理员
  for (var _wka in allPlans) {
    for (var _uka in allPlans[_wka]) {
      if (!_dsIsValidPlanUserName(_uka)) continue;
      if (_uka === '管理员') continue;
      if (_dsIsResigned(_uka)) continue; // ★ V0.7.1fi: 离职人员的残留周计划同样不计入
      if (!users[_uka]) { if (!_dsInRoster(_uka)) continue; users[_uka] = { name: _uka, role: 'staff' }; }
    }
  }
  var totalUsers = Object.keys(users).length;
  // ★ V0.6.1.ip: 本周统计（不再依赖外部函数，直接用 WEEKS 表）
  var MOOD_WEEKS = [4,4,5,4,4,5,4,4,5,4,4,5];
  var curMonthIdx = 1, curWeekInMonth = week;
  for (var mi = 0; mi < 12; mi++) {
    if (curWeekInMonth <= MOOD_WEEKS[mi]) { curMonthIdx = mi + 1; break; }
    curWeekInMonth -= MOOD_WEEKS[mi];
  }
  if (curMonthIdx > 12) curMonthIdx = 12;
  if (curWeekInMonth < 1) curWeekInMonth = 1;
  // 上一周回退
  var prevMonthIdx = curMonthIdx, prevWeekInMonth = curWeekInMonth - 1;
  if (prevWeekInMonth < 1) { prevMonthIdx = curMonthIdx - 1; prevWeekInMonth = 4; }
  if (prevMonthIdx < 1) prevMonthIdx = 12;

  var planSub = 0, sumSub = 0, prevPlan = 0, prevSum = 0, ytdPlan = 0, ytdSum = 0, ytdWeeks = 0;
  var ratings = { gold: 0, silver: 0, bronze: 0, warn: 0, danger: 0 };
  // 评价明细与统计保持同一口径：全年每一条有效周计划评级均保留为可下钻记录。
  var ratingDetails = { gold: [], silver: [], bronze: [], warn: [], danger: [] };
  // ★ V0.6.1.iy: 心情相关计数（按"提交过心情的 plan 数"算人，而不是心情条目相加）
  var moodPlanCount = 0;
  // ★ V0.6.1.ip: 本周心情统计（不再依赖外部函数 isoWeekToMonthWeek）
  var moods = { happy: 0, calm: 0, tired: 0, aggrieved: 0, silent: 0 };

  for (var uname in users) {
    for (var wkId in allPlans) {
      var parts = wkId.split('-W');
      var planYear = parseInt(parts[0]);
      if (planYear !== year) continue;
      var ppK = allPlans[wkId][uname];
      if (!ppK) continue;
      var planMonth = ppK.month, planWeek = ppK.week;
      // ★ V0.6.1.is: 心情统计改查"本周+上周"（避免周次边界错位导致全 0）
      var isCurrentWeek = (planYear === year && planMonth === curMonthIdx && planWeek === curWeekInMonth);
      var isPrevWeek = (planYear === year && planMonth === prevMonthIdx && planWeek === prevWeekInMonth);
      if (isCurrentWeek) {
        if (ppK.submittedAt || ppK.firstSubmittedAt) planSub++;
        if (ppK.summarySubmittedAt) sumSub++;
      }
      if (isCurrentWeek || isPrevWeek) {
        // 心情统计 - 兼容单值和多值（多种字段名都查）
        var pMoods = [];
        if (ppK.moods && Array.isArray(ppK.moods)) pMoods = ppK.moods;
        else if (ppK.moodA && ppK.moodB) pMoods = [ppK.moodA, ppK.moodB];
        else if (ppK.mood1 && ppK.mood2) pMoods = [ppK.mood1, ppK.mood2];
        else if (typeof ppK.mood === 'string' && ppK.mood.indexOf(',') >= 0) pMoods = ppK.mood.split(',');
        else if (ppK.mood) pMoods = [ppK.mood];
        // ★ V0.6.1.iy: 心情去重 + 计数（一个人填多次只算一次）
        var seenM = {};
        for (var pmi = 0; pmi < pMoods.length; pmi++) {
          var pm = (pMoods[pmi] || '').trim();
          if (!pm || seenM[pm]) continue;
          seenM[pm] = true;
          if (moods[pm] !== undefined) {
            moods[pm]++;
          } else if (pm === 'pain') {
            moods.aggrieved++;
          } else if (pm) {
            console.warn('[DS] 未知心情值:', pm, '用户:', ppK.name);
          }
        }
        // ★ V0.6.1.iz: 只有累加到有效心情的 plan 才计入人/次
        if (Object.keys(seenM).length > 0) moodPlanCount++;
      }
    }

    for (var wkId2 in allPlans) {
      var parts2 = wkId2.split('-W');
      if (parseInt(parts2[0]) !== year) continue;
      var pp = allPlans[wkId2][uname] || {};
      if (pp.submittedAt || pp.firstSubmittedAt) ytdPlan++;
      if (pp.summarySubmittedAt) ytdSum++;
      ytdWeeks++;
      // 奖牌选择即为有效评级；取消会同步清空 weeklyRating，因此仅统计仍保留评级的记录。
      var rr = pp.weeklyRating || '';
      if (ratings[rr] !== undefined) {
        ratings[rr]++;
        ratingDetails[rr].push({
          name: pp.name || uname,
          dept: pp.dept || (users[uname] && (users[uname].dept || users[uname].centerKeyword)) || '',
          weekId: wkId2,
          year: pp.year || parseInt(wkId2.split('-W')[0]),
          month: pp.month || '',
          week: pp.week || '',
          evaluator: pp.bossEvaluatedBy || '',
          evaluatedAt: pp.bossEvaluatedAt || '',
          feedback: pp.bossOverallFeedback || ''
        });
      }
    }
  }

  _dsRankData = [];
  for (var uname2 in users) {
    if (!_dsIsValidPlanUserName(uname2)) continue;
    if (_dsIsResigned(uname2)) continue; // ★ V0.7.1fi: 排名表同步过滤离职
    var u = users[uname2];
    var sc = _dsCalcUserScore(uname2, allPlans, _dsFilter.period);
    // ★ V0.6.1.iu: 排名表"积分"列固定显示年度累计(不受 _dsFilter.period 影响)
    var scYtd = _dsCalcUserScore(uname2, allPlans, 'ytd');
    _dsRankData.push({
      name: uname2, dept: u.dept || u.centerKeyword || '',
      center: u.centerKeyword || u.dept || '', role: u.role || '',
      score: scYtd.net || 0, gold: scYtd._gold || 0, rating: sc.currentRating || '', trend: sc.trend || 0
    });
  }
  _dsRankData.sort(function (a, b) { return b.score - a.score; });

  var myName = (currentUser && currentUser.name) || '';
  var myScore = 0, myRank = '—', myGold = 0, myGivenGold = 0, myGivenTotal = 0;
  // ★ V0.6.1.hv: 统计「我评出的奖牌」— 只统计有效评级（gold/silver/bronze/warn/danger）
  var _validRatings = ['gold','silver','bronze','warn','danger'];
  for (var wkId2 in allPlans) {
    var pplans = allPlans[wkId2];
    if (!pplans) continue;
    for (var pname in pplans) {
      var pp2 = pplans[pname];
      if (!pp2) continue;
      if (_validRatings.indexOf(pp2.weeklyRating) >= 0 && pp2.bossEvaluatedBy === myName) {
        myGivenTotal++;
        if (pp2.weeklyRating === 'gold') myGivenGold++;
      }
    }
  }
  for (var ri = 0; ri < _dsRankData.length; ri++) {
    if (_dsRankData[ri].name === myName) { myScore = _dsRankData[ri].score; myRank = (ri + 1) + '/' + _dsRankData.length; myGold = _dsRankData[ri].gold; break; }
  }

  _dsData = {
    totalUsers: totalUsers, myScore: myScore, myRank: myRank, myGold: myGold,
    myGivenGold: myGivenGold, myGivenTotal: myGivenTotal,
    cMonth: curMonthIdx, cWeekInMonth: curWeekInMonth, week: week,
    planRate: totalUsers ? Math.round(planSub / totalUsers * 100) : 0, planSub: planSub,
    sumRate: totalUsers ? Math.round(sumSub / totalUsers * 100) : 0, sumSub: sumSub,
    prevPlanRate: totalUsers ? Math.round(prevPlan / totalUsers * 100) : 0, prevPlanSub: prevPlan,
    prevSumRate: totalUsers ? Math.round(prevSum / totalUsers * 100) : 0, prevSumSub: prevSum,
    ytdPlanRate: ytdWeeks ? Math.round(ytdPlan / ytdWeeks * 100) : 0,
    ytdPlanSub: ytdPlan,
    ytdSumRate: ytdWeeks ? Math.round(ytdSum / ytdWeeks * 100) : 0,
    ytdSumSub: ytdSum,
    ratings: ratings, ratingDetails: ratingDetails, totalRatings: ratings.gold + ratings.silver + ratings.bronze + ratings.warn + ratings.danger,
    moods: moods, totalMoods: moodPlanCount,
    quad: _dsCalcQuadStats(users, allPlans),
    lastUpdate: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  };

  // ★ V0.6.1.hs: 异步从 Supabase 同步最新评分数据（跨设备一致）
  _dsSyncFromCloud();
}

// ★ V0.6.1.hs: 从 Supabase 拉取最新评分（补充跨设备同步）
function _dsSyncFromCloud() {
  if (typeof supabase === 'undefined' || !supabase || !supabase.from) return;
  (async function () {
    try {
      var resp = await supabase.from('hwm_workplans').select('username,week_id,plan_data').order('updated_at', { ascending: false }).limit(500);
      if (resp.error || !resp.data) return;
      var merged = false;
      for (var i = 0; i < resp.data.length; i++) {
        var row = resp.data[i];
        var wk = row.week_id;
        var un = row.username;
        var pd = row.plan_data;
        if (!pd) continue;
        // 同步关键状态字段，避免本地旧缓存导致统计错位
        var localKey = (window.hwmPlans?hwmPlans.weekPrefix:'hwm_workplans_') + un;
        try {
        var local = JSON.parse(localStorage.getItem(localKey) || '{}');
        var localPlan = local[wk] || {};
        // ★ V0.7.1fj: 本地无内容但云端有 → 云端完整计划无条件写入（四象限统计依赖 tasks；与"云端空壳不覆盖本地"规则对称）
        var _localHasWork = !!(localPlan.tasks && localPlan.tasks.length > 0);
        var _cloudHasWork = !!(pd.tasks && pd.tasks.length > 0);
        if (!_localHasWork && _cloudHasWork) {
          local[wk] = pd;
          localStorage.setItem(localKey, JSON.stringify(local));
          merged = true;
          continue;
        }
        var localRating = localPlan.weeklyRating || '';
          var cloudRating = pd.weeklyRating || '';
          var localEvaluated = !!localPlan.bossEvaluated;
          var cloudEvaluated = !!pd.bossEvaluated;
          var needsSync = cloudRating !== localRating || cloudEvaluated !== localEvaluated;
          // ★ V0.6.1.j85: 同步心情字段（解决"用户选了心情但数据中心不显示"）
          var localMoods = JSON.stringify(localPlan.moods||[]);
          var cloudMoods = JSON.stringify(pd.moods||[]);
          if (localMoods !== cloudMoods) needsSync = true;
          if (needsSync) {
            localPlan.weeklyRating = cloudRating;
            localPlan.bossEvaluated = cloudEvaluated;
            localPlan.bossEvaluatedBy = pd.bossEvaluatedBy || '';
            localPlan.bossEvaluatedAt = pd.bossEvaluatedAt || null;
            localPlan.moods = Array.isArray(pd.moods) ? pd.moods.slice() : [];
            localPlan.mood = (localPlan.moods || []).join(',');
            localPlan.updatedAt = pd.updatedAt || row.updated_at || '';
            local[wk] = localPlan;
            localStorage.setItem(localKey, JSON.stringify(local));
            merged = true;
          }
        } catch (e) {}
      }
      if (merged) {
        // 重新计算排名
        _dsRefreshData();
        // ★ V0.6.1.ht: 云端同步后有新数据，重新渲染整个驾驶舱（包括奖牌卡片）
        var content = document.getElementById('dashboardContent');
        if (content && (_dsTab === 'cockpit' || _dsTab === 'weekly')) {
          content.innerHTML = _dsBuildCockpit();
        }
        setTimeout(function () { _dsRenderRankTable(); }, 50);
      }
    } catch (e) { console.warn('[DS] Cloud sync error (non-critical):', e.message); }
  })();
}

function _dsCalcUserScore(userName, allPlans, period) {
  var net = 0, gold = 0, trend = 0, cr = '';
  var now = new Date(), year = now.getFullYear();
  // ★ V0.6.1.iv: 同上 — 评估周 = ISO 周 -1
  var week = Math.max(1, _getISOWeek(now) - 1);
  // ★ V0.6.1.ip: 用自有 WEEKS 表计算月-周（不依赖外部函数）
  var MOOD_WEEKS = [4,4,5,4,4,5,4,4,5,4,4,5];
  var cMonth = 1, cWeekInMonth = week;
  for (var mi2 = 0; mi2 < 12; mi2++) {
    if (cWeekInMonth <= MOOD_WEEKS[mi2]) { cMonth = mi2 + 1; break; }
    cWeekInMonth -= MOOD_WEEKS[mi2];
  }
  if (cMonth > 12) cMonth = 12;
  if (cWeekInMonth < 1) cWeekInMonth = 1;
  var pMonth = cMonth, pWeekInMonth = cWeekInMonth - 1;
  if (pWeekInMonth < 1) { pMonth = cMonth - 1; pWeekInMonth = 4; }
  var cw = 0, pw = 0;
  for (var wkId in allPlans) {
    var pp = allPlans[wkId][userName] || {};
    if (!pp.year) continue;
    var ws = 0;
    if (pp._taskScores) for (var ti = 0; ti < pp._taskScores.length; ti++) ws += pp._taskScores[ti] || 0;
    var rm = { gold: 2, silver: 1, bronze: 0, warn: -1, danger: -2 };
    var effectiveRating = pp.weeklyRating || '';
    if (effectiveRating && rm[effectiveRating] !== undefined) { ws += rm[effectiveRating]; if (effectiveRating === 'gold') gold++; }
    // ★ V0.6.1.hv: 用 plan 自身的 year/month/week 字段判断当前周/上周期（避免 wkId 格式不匹配）
    var isCurrentWeek = (pp.year === year && pp.month === cMonth && pp.week === cWeekInMonth);
    var isPrevWeek = (pp.year === year && pp.month === pMonth && pp.week === pWeekInMonth);
    if (isCurrentWeek) { cr = effectiveRating; cw = ws; }
    if (isPrevWeek) pw = ws;
    var include = false;
    if (period === 'week') include = isCurrentWeek;
    else if (period === 'month') include = (pp.year === year && pp.month === now.getMonth() + 1);
    else if (period === 'quarter') include = (pp.year === year && Math.ceil(pp.month / 3) === Math.ceil((now.getMonth() + 1) / 3));
    else if (period === 'ytd') include = (pp.year === year);
    if (include) net += ws;
  }
  trend = cw - pw;
  return { net: net, _gold: gold, currentRating: cr, trend: trend };
}

function _getISOWeek(d) {
  d = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  var y = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - y) / 86400000) + 1) / 7);
}

// ===== 驾驶舱 =====
// ★ V0.7.1fj: 部门归并 — 按关键词映射到 Tiger 指定的 7 大部门桶（顺序即优先级：注册>财务>质量>研发>人力行政>营销>制造）
function _dsDeptBucket(u) {
  var s = (String((u && u.dept) || '') + ' ' + String((u && u.centerKeyword) || ''));
  if (/注册/.test(s)) return '注册部';
  if (/财务/.test(s)) return '财务部';
  if (/质量/.test(s)) return '质量中心';
  if (/研发/.test(s)) return '研发中心';
  if (/人力|行政|总经办/.test(s)) return '人力资源行政部';
  if (/营销|销售|商务|市场/.test(s)) return '营销中心';
  if (/生产|制造|供应链|摩祖|仓管/.test(s)) return '制造中心';
  return '其他';
}
var _DS_QUADS = ['重要紧急', '重要不急', '日常紧急', '日常事项'];
var _DS_DEPT_ORDER = ['研发中心', '制造中心', '营销中心', '质量中心', '人力资源行政部', '财务部', '注册部'];
// ★ V0.7.1fj: 四象限任务完成统计 — 公司整体 + 分部门；同一用户年度任务按清洗后正文去重（后周覆盖前周，与 V0.7.1ff 同口径）
function _dsCalcQuadStats(users, allPlans) {
  var year = new Date().getFullYear();
  var company = {}, depts = {};
  for (var qi = 0; qi < 4; qi++) company[_DS_QUADS[qi]] = { t: 0, d: 0 };
  for (var uname in users) {
    var bucket = _dsDeptBucket(users[uname]);
    if (!depts[bucket]) { depts[bucket] = {}; for (var q2 = 0; q2 < 4; q2++) depts[bucket][_DS_QUADS[q2]] = { t: 0, d: 0 }; }
    var latest = {};
    for (var wkId in allPlans) {
      var parts = wkId.split('-W');
      if (parseInt(parts[0]) !== year) continue;
      var pp = allPlans[wkId][uname];
      if (!pp || !pp.tasks) continue;
      for (var ti = 0; ti < pp.tasks.length; ti++) {
        var t = pp.tasks[ti];
        if (!t || !t.work || !String(t.work).trim()) continue;
        if (t.collab_from) continue;
        var key = (typeof _stripCarriedFromLabels === 'function' ? _stripCarriedFromLabels(t.work) : String(t.work)).trim();
        if (!key) continue;
        latest[key] = { goal: t.goal || '日常事项', status: t.status || '' };
      }
    }
    for (var k in latest) {
      if (!latest.hasOwnProperty(k)) continue;
      var g = latest[k].goal;
      if (_DS_QUADS.indexOf(g) < 0) g = '日常事项';
      var onTime = (_normWPStatus(latest[k].status) === '已完成') ? 1 : 0;
      company[g].t++; company[g].d += onTime;
      depts[bucket][g].t++; depts[bucket][g].d += onTime;
    }
  }
  return { company: company, depts: depts };
}

function _dsBuildCockpit() {
  try {
    return '<div class="ds-grid">' +
      _dsBuildQuadDash() +
      // ★ V0.6.1.im: 左右50/50 两栏布局（评价分布 + 心情统计）
      '<div class="ds-halves-row">' +
      _dsBuildRatingPanel() +
      _dsBuildMoodPanel() +
      '</div>' +
      _dsBuildFilterBar() +
      _dsBuildRankTable() +
      '</div>';
  } catch (e) {
    console.error('[DS] _dsBuildCockpit error:', e);
    return '<div class="ds-grid"><div class="ds-card" style="padding:40px;text-align:center;color:#dc2626"><div style="font-size:16px;font-weight:600;margin-bottom:8px">⚠️ 驾驶舱渲染异常</div><div style="font-size:12px;color:var(--text-hint)">' + (e.message || '未知错误') + '</div></div></div>';
  }
}

// ★ V0.7.1fj: 周行动完成情况仪表盘（取代原 4 大提交率卡片）— 公司整体四象限卡 + 分部门统计表
function _dsBuildQuadDash() {
  var q = (_dsData && _dsData.quad) || null;
  if (!q) return '';
  var QC = (typeof WP_GOAL_COLORS !== 'undefined') ? WP_GOAL_COLORS : { '重要紧急': '#FF3B30', '重要不急': '#4984AC', '日常紧急': '#FF9500', '日常事项': '#5E7080' };
  function pct(d, t) { return t > 0 ? Math.round(d / t * 100) : 0; }
  function rateCls(p) { return p >= 80 ? '#188038' : (p >= 50 ? '#2E6A9A' : '#D64541'); }

  // ===== 公司整体 · 四象限卡 =====
  var html = '<div class="ds-quad-sec">';
  html += '<div class="ds-quad-sec-title">公司整体 · 本年度周行动完成情况</div>';
  html += '<div class="ds-quad-row">';
  for (var i = 0; i < 4; i++) {
    var g = _DS_QUADS[i], c = q.company[g] || { t: 0, d: 0 }, col = QC[g] || '#5E7080', p = pct(c.d, c.t);
    html += '<div class="ds-quad-card">' +
      '<div class="ds-quad-head"><span class="ds-quad-dot" style="background:' + col + '"></span>' + g + '<span class="ds-quad-rate" style="color:' + col + '">' + p + '%</span></div>' +
      '<div class="ds-quad-nums"><b style="color:' + col + '">' + c.d + '</b><span>/ ' + c.t + ' 项已完成</span></div>' +
      '<div class="ds-quad-bar"><div style="width:' + p + '%;background:' + col + '"></div></div>' +
      '</div>';
  }
  html += '</div>';

  // ===== 分部门统计表（★ V0.7.1fl: Excel 数据条式单元格 — 条长=任务量(全局归一)，实色段=已完成） =====
  html += '<div class="ds-quad-dept">';
  html += '<div class="ds-quad-sec-title" style="margin-bottom:2px">分部门统计 · 条长 = 任务量，实色 = 已完成（d/t）</div>';
  html += '<table class="ds-quad-table"><thead><tr><th style="width:128px">部门</th>';
  for (var hi = 0; hi < 4; hi++) {
    var hg = _DS_QUADS[hi];
    html += '<th><span style="color:' + (QC[hg] || '#5E7080') + ';font-size:8px">●</span> ' + hg + '</th>';
  }
  html += '</tr></thead><tbody>';
  var order = _DS_DEPT_ORDER.slice();
  if (q.depts['其他']) order.push('其他');
  // 全局最大任务量（条长归一基准）
  var maxT = 0;
  for (var mi = 0; mi < order.length; mi++) {
    var md = q.depts[order[mi]];
    if (!md) continue;
    for (var mq = 0; mq < 4; mq++) { var mt = (md[_DS_QUADS[mq]] || {}).t || 0; if (mt > maxT) maxT = mt; }
  }
  for (var di = 0; di < order.length; di++) {
    var dn = order[di], dd = q.depts[dn];
    if (!dd) continue;
    var hasAny = false;
    for (var q3 = 0; q3 < 4; q3++) { if ((dd[_DS_QUADS[q3]] || {}).t > 0) { hasAny = true; break; } }
    if (!hasAny) continue;
    html += '<tr><td>' + dn + '</td>';
    for (var ci = 0; ci < 4; ci++) {
      var cg = _DS_QUADS[ci], cd = dd[cg] || { t: 0, d: 0 };
      if (cd.t === 0) { html += '<td style="color:#C9CED4">—</td>'; continue; }
      var bw = maxT > 0 ? Math.max(4, Math.round(cd.t / maxT * 100)) : 4;
      var dr = Math.round(cd.d / cd.t * 100);
      html += '<td><span class="ds-qbar" style="width:' + bw + '%"><span class="ds-qbar-done" style="width:' + dr + '%;background:' + (QC[cg] || '#5E7080') + '"></span></span><span class="ds-qbar-num">' + cd.d + '/' + cd.t + '</span></td>';
    }
    html += '</tr>';
  }
  html += '</tbody></table></div></div>';
  return html;
}


// ★ V0.7.1fh: 线性 SVG 图标助手（Lucide 风格描边图标，颜色随评级/语义）
function _dsSI(color, path) {
  return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="' + color + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-3px">' + path + '</svg>';
}

// ★ V0.6.1.hx: 全员上级评价分布（独立面板）
function _dsBuildRatingPanel() {
  var dd = _dsData, rt = dd.ratings || {}, tr = dd.totalRatings || 0;
  // 默认收起（如果总评分为 0）— 节省空间
  // ★ V0.6.1.iq: 评价分布面板默认展开
  var collapsed = '';
  var rItems = [
    { label: '金牌', icon: _dsSI('#B7791F', '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>'), key: 'gold', color: '#FFD700' },
    { label: '银牌', icon: _dsSI('#64748B', '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>'), key: 'silver', color: '#C0C0C0' },
    { label: '铜牌', icon: _dsSI('#9A5B24', '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>'), key: 'bronze', color: '#CD7F32' },
    { label: '待改进', icon: _dsSI('#B45309', '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>'), key: 'warn', color: '#F59E0B' },
    { label: '严重偏离', icon: _dsSI('#C2413B', '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>'), key: 'danger', color: '#EF4444' }
  ];
  var rhtml = '<div class="ds-rating-bars">';
  for (var i = 0; i < rItems.length; i++) {
    var ri = rItems[i], v = rt[ri.key] || 0, w = tr ? Math.round(v / tr * 100) : 0;
    rhtml += '<button type="button" class="ds-rating-row ds-rating-row-action" onclick="_dsShowRatingDetails(\'' + ri.key + '\')" aria-label="查看' + ri.label + '的 ' + v + ' 条评价记录" title="查看 ' + v + ' 条评价记录"><span class="ds-r-label" style="width:28px;text-align:center;display:inline-flex;justify-content:center">' + ri.icon + '</span><span class="ds-r-label" style="width:48px;text-align:left;font-size:12px;margin-left:4px;white-space:nowrap">' + ri.label + '</span><span class="ds-r-bar"><span style="width:' + w + '%;background:' + ri.color + '"></span></span><span class="ds-r-count" style="width:76px">' + v + ' 次 <small>查看</small></span></button>';
  }
  rhtml += '</div>';
  return '<div class="ds-rating-panel' + collapsed + '">' +
    '<div class="ds-rating-panel-head" onclick="_dsToggleRatingPanel(this)" style="cursor:pointer;user-select:none">' +
    '<span style="display:inline-flex;align-items:center;gap:5px">' + _dsSI('#3B7DB4', '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>') + ' 全员上级评价分布 <span class="ds-rating-panel-sub">（年度累计）</span></span>' +
    '<span class="ds-rating-panel-toggle">▼ 收起</span>' +
    '</div>' +
    '<div class="ds-rating-panel-body">' + rhtml +
    '<div class="ds-rating-panel-foot">共 <strong>' + tr + '</strong> 次评价</div>' +
    '</div>' +
    '</div>';
}

// ★ V0.6.1.ic: 展开/收起「全员上级评价分布」面板
function _dsToggleRatingPanel(head) {
  var panel = head.parentElement;
  if (!panel) return;
  var isCollapsed = panel.classList.toggle('ds-rating-collapsed');
  var toggle = head.querySelector('.ds-rating-panel-toggle');
  if (toggle) toggle.textContent = isCollapsed ? '▶ 展开' : '▼ 收起';
}

function _dsShowRatingDetails(ratingKey) {
  var meta = {
    gold: { icon: _dsSI('#B7791F', '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>'), label: '金牌', color: '#B7791F' },
    silver: { icon: _dsSI('#64748B', '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>'), label: '银牌', color: '#64748B' },
    bronze: { icon: _dsSI('#9A5B24', '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>'), label: '铜牌', color: '#9A5B24' },
    warn: { icon: _dsSI('#B45309', '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>'), label: '待改进', color: '#B45309' },
    danger: { icon: _dsSI('#C2413B', '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>'), label: '严重偏离', color: '#C2413B' }
  };
  var item = meta[ratingKey];
  if (!item) return;
  var details = ((_dsData && _dsData.ratingDetails && _dsData.ratingDetails[ratingKey]) || []).slice();
  details.sort(function (a, b) {
    return String(b.evaluatedAt || b.weekId || '').localeCompare(String(a.evaluatedAt || a.weekId || ''));
  });

  var html = '<div class="ds-rating-modal" id="dsRatingModal" role="dialog" aria-modal="true" aria-labelledby="dsRatingModalTitle" onclick="if(event.target===this)_dsCloseRatingDetails()">' +
    '<div class="ds-rating-modal-card">' +
    '<div class="ds-rating-modal-head"><div><div class="ds-rating-modal-eyebrow">年度累计 · 评价记录</div><h3 id="dsRatingModalTitle" style="color:' + item.color + '">' + item.icon + ' ' + item.label + ' <span>' + details.length + ' 条</span></h3></div><button type="button" class="ds-rating-modal-close" onclick="_dsCloseRatingDetails()" aria-label="关闭评价记录">×</button></div>';

  if (!details.length) {
    html += '<div class="ds-rating-modal-empty"><strong>暂无' + item.label + '评价记录</strong><span>后续产生评价后，会自动显示在这里。</span></div>';
  } else {
    html += '<div class="ds-rating-modal-note">每一行对应一条员工周计划评价，按最近评价优先排序。</div><div class="ds-rating-detail-list">';
    for (var i = 0; i < details.length; i++) {
      var detail = details[i];
      var period = detail.year ? detail.year + '年' + (detail.month || '—') + '月第' + (detail.week || '—') + '周' : _h(detail.weekId || '—');
      var evaluator = detail.evaluator ? '评价人：' + _h(detail.evaluator) : '评价人：未记录';
      var date = detail.evaluatedAt ? String(detail.evaluatedAt).replace('T', ' ').slice(0, 16) : '评价时间未记录';
      html += '<article class="ds-rating-detail"><div class="ds-rating-detail-main"><strong>' + _h(detail.name || '未设置') + '</strong><span>' + _h(detail.dept || '部门未记录') + '</span></div><div class="ds-rating-detail-meta"><span>' + _h(period) + '</span><span>' + evaluator + '</span><span>' + _h(date) + '</span></div>';
      if (detail.feedback) html += '<p>' + _h(detail.feedback) + '</p>';
      html += '</article>';
    }
    html += '</div>';
  }
  html += '<div class="ds-rating-modal-foot"><button type="button" class="ds-rating-modal-done" onclick="_dsCloseRatingDetails()">完成</button></div></div></div>';
  document.body.insertAdjacentHTML('beforeend', html);
  var closeButton = document.querySelector('#dsRatingModal .ds-rating-modal-close');
  if (closeButton) closeButton.focus();
}

function _dsCloseRatingDetails() {
  var modal = document.getElementById('dsRatingModal');
  if (modal) modal.remove();
}

document.addEventListener('keydown', function (event) {
  if (event.key === 'Escape' && document.getElementById('dsRatingModal')) _dsCloseRatingDetails();
});

// ★ V0.6.1.im: 员工本周状态统计（心情分布，镜像评价分布）
function _dsBuildMoodPanel() {
  var dd = _dsData, mt = dd.moods || {}, tr = dd.totalMoods || 0;
  // ★ V0.6.1.iq: 评价分布面板默认展开
  var collapsed = '';
  // ★ V0.7.1fh: 状态标签与计划页对齐（V0.7.1fe）；表情保留（与计划页心情选择器一致）
  var mItems = [
    { label: '😊 开心', key: 'happy', color: '#FFD700' },
    { label: '😌 还好', key: 'calm', color: '#94A3B8' },
    { label: '😩 难过', key: 'tired', color: '#CD7F32' },
    { label: '😢 委屈', key: 'aggrieved', color: '#F59E0B' },
    { label: '😶 沉默', key: 'silent', color: '#9CA3AF' }
  ];
  var mhtml = '<div class="ds-rating-bars">';
  for (var i = 0; i < mItems.length; i++) {
    var mi = mItems[i], v = mt[mi.key] || 0, w = tr ? Math.round(v / tr * 100) : 0;
    mhtml += '<div class="ds-rating-row"><span class="ds-r-label" style="width:28px;text-align:center;font-size:18px">' + mi.label.split(' ')[0] + '</span><span class="ds-r-label" style="width:48px;text-align:left;font-size:12px;margin-left:4px;white-space:nowrap">' + mi.label.split(' ')[1] + '</span><div class="ds-r-bar"><div style="width:' + w + '%;background:' + mi.color + '"></div></div><span class="ds-r-count" style="width:46px">' + v + ' 人次</span></div>';
  }
  mhtml += '</div>';
  return '<div class="ds-rating-panel' + collapsed + '">' +
    '<div class="ds-rating-panel-head">' +
    '<span onclick="_dsToggleRatingPanel(this)" style="cursor:pointer;flex:1;display:inline-flex;align-items:center;gap:5px">' + _dsSI('#3B7DB4', '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>') + ' 员工本周状态统计 <span class="ds-rating-panel-sub">（近 2 周）</span></span>' +
    '<a href="#" onclick="event.preventDefault();event.stopPropagation();_dsRefreshMood()" title="刷新数据" style="font-size:14px;text-decoration:none;margin-right:4px;opacity:.6;display:inline-flex;align-items:center">' + _dsSI('#5f6368', '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>') + '</a>' +
    '<span class="ds-rating-panel-toggle" onclick="_dsToggleRatingPanel(this.parentElement)" style="cursor:pointer">▼ 收起</span>' +
    '</div>' +
    '<div class="ds-rating-panel-body">' + mhtml +
    '<div class="ds-rating-panel-foot">共 <strong>' + tr + '</strong> 人次填写近 2 周状态</div>' +
    '</div>' +
    '</div>';
}

// ★ V0.6.1.iy: 点击🔄重新读取localStorage并刷新心情面板
function _dsRefreshMood() {
  _dsRefreshData();
  // 重建面板 HTML
  var container = document.querySelector('.ds-halves-row');
  if (!container) return;
  var panels = container.querySelectorAll('.ds-rating-panel');
  // 心情面板是第二个
  if (panels.length >= 2) {
    panels[1].outerHTML = _dsBuildMoodPanel();
  }
  // 也刷新评价分布
  if (panels.length >= 1) {
    panels[0] = panels[0]; // trigger for next iteration
  }
}

function _dsBuildFilterBar() {
  var scopeOpts = '<option value="all">全部员工</option>';
  var roles = { senior: '高层', middle_manager: '中层（经理级）', center_head: '中心负责人', staff: '普通员工' };
  for (var r in roles) scopeOpts += '<option value="role:' + r + '">' + roles[r] + '</option>';
  var centers = {};
  for (var k in USERS) {
    if (USERS[k].centerKeyword) centers[USERS[k].centerKeyword] = true;
    if (USERS[k].dept && !USERS[k].centerKeyword) centers[USERS[k].dept] = true;
  }
  scopeOpts += '<option disabled>── 按中心/部门 ──</option>';
  for (var c in centers) scopeOpts += '<option value="center:' + c + '">' + c + '</option>';
  return '<div class="ds-filter-bar">' +
    '<select id="dsScope" class="ds-select" onchange="_dsOnFilter()">' + scopeOpts + '</select>' +
    '<select id="dsPeriod" class="ds-select" onchange="_dsOnFilter()"><option value="week">本周</option><option value="month">本月</option><option value="quarter">本季度</option><option value="ytd">年度 YTD</option></select>' +
    '<select id="dsSort" class="ds-select" onchange="_dsOnFilter()"><option value="score_desc">积分 ↓</option><option value="score_asc">积分 ↑</option><option value="name">姓名</option><option value="gold_desc">金牌数 ↓</option></select>' +
    '<button class="btn btn-outline btn-sm" onclick="_dsRefresh()" style="margin:0">🔄 刷新排名</button></div>';
}

function _dsBuildRankTable() {
  return '<div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>#</th><th>姓名</th><th>中心/部门</th><th>年度累计积分</th><th>🏅 本年度累计"优"评数</th><th>本周评级</th><th>📈 趋势</th></tr></thead><tbody id="dsTbody"><tr><td colspan="7" style="text-align:center;padding:40px;color:var(--text-hint)">点击刷新排名</td></tr></tbody></table></div>';
}

// ===== 占位页面 =====
function _dsBuildDataReport() { return '<div class="ds-grid"><div class="ds-card" style="text-align:center;padding:80px 40px"><div style="font-size:64px;margin-bottom:16px;opacity:.5">🔧</div><div style="font-size:18px;font-weight:600;color:var(--text-secondary);margin-bottom:8px">业务数据报告中</div><div style="font-size:13px;color:var(--text-hint)">该模块正在建设中，敬请期待</div></div></div>'; }
function _dsBuildMonthly() { return '<div class="ds-grid"><div class="ds-card" style="text-align:center;padding:60px;color:var(--text-hint)"><div style="font-size:48px;margin-bottom:12px">📅</div>月度计划页面 — 建设中</div></div>'; }
function _dsBuildAnnual() { return '<div class="ds-grid"><div class="ds-card" style="text-align:center;padding:60px;color:var(--text-hint)"><div style="font-size:48px;margin-bottom:12px">🎯</div>年度目标页面 — 建设中</div></div>'; }
function _dsBuildQuality() { return '<div class="ds-grid"><div class="ds-card" style="text-align:center;padding:60px;color:var(--text-hint)"><div style="font-size:48px;margin-bottom:12px">📊</div>任务质量分析 — 建设中</div></div>'; }
function _dsBuildTrend() { return '<div class="ds-grid"><div class="ds-card" style="text-align:center;padding:60px;color:var(--text-hint)"><div style="font-size:48px;margin-bottom:12px">📈</div>趋势分析 — 建设中</div></div>'; }
function _dsBuildMedalBoard() { return '<div class="ds-grid"><div class="ds-card" style="text-align:center;padding:60px;color:var(--text-hint)"><div style="font-size:48px;margin-bottom:12px">🏅</div>奖牌榜 — 建设中</div></div>'; }

// ===== 排名表 =====
function _dsOnFilter() {
  _dsFilter.scope = document.getElementById('dsScope').value;
  _dsFilter.period = document.getElementById('dsPeriod').value;
  _dsFilter.sort = document.getElementById('dsSort').value;
  _dsRefreshData();
  _dsRenderRankTable();
}

function _dsRefresh() {
  var btn = document.querySelector('.ds-filter-bar button');
  if (btn) { btn.textContent = '⏳ 计算中...'; btn.disabled = true; }
  setTimeout(function () {
    _dsRefreshData();
    _dsRenderRankTable();
    if (btn) { btn.textContent = '🔄 刷新排名'; btn.disabled = false; }
  }, 300);
}

function _dsRenderRankTable() {
  var tbody = document.getElementById('dsTbody');
  if (!tbody) return;
  var filtered = _dsRankData.filter(function (r) {
    if (_dsFilter.scope === 'all') return true;
    if (_dsFilter.scope.startsWith('role:')) return r.role === _dsFilter.scope.replace('role:', '');
    if (_dsFilter.scope.startsWith('center:')) { var c = _dsFilter.scope.replace('center:', ''); return r.center === c || r.dept === c; }
    return true;
  });
  if (_dsFilter.sort === 'score_desc') filtered.sort(function (a, b) { return b.score - a.score; });
  else if (_dsFilter.sort === 'score_asc') filtered.sort(function (a, b) { return a.score - b.score; });
  else if (_dsFilter.sort === 'name') filtered.sort(function (a, b) { return a.name.localeCompare(b.name); });
  else if (_dsFilter.sort === 'gold_desc') filtered.sort(function (a, b) { return b.gold - a.gold; });

  if (filtered.length === 0) { tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:40px;color:var(--text-hint)">暂无数据</td></tr>'; return; }
  var rm = { gold: '🥇', silver: '🥈', bronze: '🥉', warn: '⚠️', danger: '⛔' };
  var html = '';
  for (var i = 0; i < filtered.length; i++) {
    var r = filtered[i];
    var ts = r.trend > 0 ? '<span style="color:#059669">↗ +' + r.trend + '</span>' : r.trend < 0 ? '<span style="color:#dc2626">↘ ' + r.trend + '</span>' : '<span style="color:#9ca3af">→ 0</span>';
    var rs = i === 0 ? 'background:#FFF8E1;font-weight:700;color:#B45309;border-radius:2px;padding:2px 6px' : i === 1 ? 'background:#F3F4F6;font-weight:700;color:#6B7280;border-radius:2px;padding:2px 6px' : i === 2 ? 'background:#FFF7ED;font-weight:700;color:#D97706;border-radius:2px;padding:2px 6px' : '';
    html += '<tr><td style="text-align:center"><span style="font-size:12px;' + rs + '">' + (i + 1) + '</span></td>' +
      '<td><strong style="font-size:12px">' + _h(r.name) + '</strong></td>' +
      '<td style="font-size:12px;color:var(--text-secondary)">' + _h(r.center || r.dept) + '</td>' +
      '<td style="font-weight:600;color:' + (r.score >= 0 ? '#059669' : '#dc2626') + '">' + (r.score >= 0 ? '+' : '') + r.score + '</td>' +
      '<td style="text-align:center">' + (r.gold > 0 ? '×' + r.gold : '—') + '</td>' +
      '<td style="text-align:center;font-size:18px">' + (rm[r.rating] || '—') + '</td><td>' + ts + '</td></tr>';
  }
  tbody.innerHTML = html;
}

window.dashboardInit = dashboardInit;
window._dsOnFilter = _dsOnFilter;
window._dsRefresh = _dsRefresh;
window._dsSwitchTab = _dsSwitchTab;
window._dsToggleRatingPanel = _dsToggleRatingPanel;
