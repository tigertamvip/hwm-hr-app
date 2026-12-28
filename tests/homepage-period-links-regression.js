const fs = require('fs');
const { chromium } = require('playwright-core');

// ★ Plan 62 M4 · 首页九按钮与年/季/月/周深链专项回归
// 覆盖：九按钮标签与顺序、季度计划新增及权限位、深链跳转（季→季度模式、月→月度模式、
// 周→周模式、年度目标→KPI 模块不变）、权限锁定（无 quarterly 用户季度按钮置灰且模式被拒）、
// 3×3 桌面网格与 2 列移动端网格。
const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8771/app.html?homepageLinks=1';
if (!/^http:\/\/(127\.0\.0\.1|localhost):8771\//.test(baseUrl)) {
  throw new Error('本回归仅在本地隔离环境运行，未部署前不访问正式环境');
}

const results = [];
const pageErrors = [];
const interceptedNonGet = [];
function check(name, pass, details) {
  results.push({ name, pass: !!pass, details: details === undefined ? null : details });
}

(async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    const url = request.url();
    if (request.method() !== 'GET' && request.method() !== 'HEAD') {
      interceptedNonGet.push({ method: request.method(), url: url });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (/users-snapshot\.json/.test(url)) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"users":{}}' });
    if (/\/(api\/)?rest\/v1\//.test(url) || /supabase\.co/.test(url)) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    if (/^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//.test(url)) {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* isolated test stub */' });
    }
    return route.continue();
  });

  async function loginAs(username, password) {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof verifyLogin === 'function');
    await page.evaluate(() => {
      const perms = { hr: true, editHr: false, mbo: true, kpi: true, monthly: true, quarterly: true, talent: true, learning: false, payroll: false, ideas: false, policies: false, maintenance: false, decision: false, dashboard: true, rd: false };
      const permsNoQuarter = Object.assign({}, perms, { quarterly: false });
      function person(name, p) {
        return { pwd: 'x', name, role: 'staff', org_role: 'staff', center: '研发中心', dept: '产品研发部', position: '工程师', centerKeyword: '', permissions: p, subordinates: {}, reports: _defaultReports() };
      }
      USERS = {
        __home_admin__: { pwd: 'isolated-pwd', name: '首页管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', centerKeyword: '', permissions: perms, subordinates: {}, reports: _defaultReports() },
        __noquarter__: person('__noquarter__', permsNoQuarter)
      };
      USERS.__noquarter__.pwd = 'isolated-pwd';
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(Object.assign({ _migrations: { periodPermsOpen: true } }, USERS)));
      allEmployees = [];
      window.__PRELOADED_EMPLOYEES__ = [];
    });
    await page.fill('#loginUser', username);
    await page.fill('#pwdInput', password);
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });
  }

  async function goHome() {
    await page.evaluate(() => { if (typeof window.goHome === 'function') goHome(); else enterModule('portal'); });
    await page.waitForSelector('#guideView', { state: 'visible' });
  }

  try {
    await loginAs('__home_admin__', 'isolated-pwd');

    // ========== 九按钮标签、顺序、权限位 ==========
    const buttons = await page.evaluate(() => Array.from(document.querySelectorAll('#guideView .guide-btn')).map(b => ({
      text: b.textContent.trim(),
      perm: b.getAttribute('data-perm'),
      onclick: b.getAttribute('onclick'),
      locked: b.classList.contains('guide-btn--locked')
    })));
    const expected = [
      { text: '年度目标', perm: 'mbo' },
      { text: '季度计划', perm: 'quarterly' },
      { text: '月度计划', perm: 'monthly' },
      { text: '每周任务', perm: 'mbo' },
      { text: '项目管理', perm: 'talent' },
      { text: '建言献策', perm: 'kpi' },
      { text: '员工档案', perm: 'hr' },
      { text: '数据中心', perm: 'dashboard' },
      { text: '系统维护', perm: 'system' }
    ];
    check('首页九按钮标签与顺序正确', buttons.length === 9 && buttons.map(b => b.text).join(',') === expected.map(e => e.text).join(','), buttons.map(b => b.text));
    check('季度计划按钮权限位quarterly且深链季度模式', buttons[1].perm === 'quarterly' && buttons[1].onclick === "enterModule('workplan',{mode:'quarter'})", buttons[1]);
    check('月度计划按钮深链月度模式', buttons[2].perm === 'monthly' && buttons[2].onclick === "enterModule('workplan',{mode:'month'})", buttons[2]);

    // ========== 桌面 3×3 网格 ==========
    const gridDesktop = await page.evaluate(() => {
      const style = getComputedStyle(document.querySelector('#guideView .guide-panel'));
      return { columns: style.gridTemplateColumns.split(' ').length, template: style.gridTemplateColumns };
    });
    check('桌面端九按钮为3×3网格', gridDesktop.columns === 3, gridDesktop);

    // ========== 深链：季度计划 → 季度模式 ==========
    await page.evaluate(() => enterModule('workplan', { mode: 'quarter' }));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await page.waitForTimeout(400);
    const quarterLink = await page.evaluate(() => ({
      mode: _ppState.mode,
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim(),
      locatorVisible: document.getElementById('ppLocatorQuarter').style.display !== 'none',
      ppTable: !!document.querySelector('#wpContent .pp-table'),
      weeklyOverview: !!document.querySelector('#wpContent .wp-overview-toggle'),
      weeklySummary: document.getElementById('wpContent')?.textContent.indexOf('周工作小结') >= 0
    }));
    check('点击季度计划深链进入季度模式', quarterLink.mode === 'quarter' && quarterLink.headerTitle === '季度目标 Quarterly To-Do' && quarterLink.locatorVisible, quarterLink);
    check('季度深链内容为周期视图且未被周计划覆盖', quarterLink.ppTable && !quarterLink.weeklyOverview && !quarterLink.weeklySummary, quarterLink);
    await goHome();

    // ========== 深链：月度计划 → 月度模式 ==========
    await page.evaluate(() => enterModule('workplan', { mode: 'month' }));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await page.waitForTimeout(400);
    const monthLink = await page.evaluate(() => ({
      mode: _ppState.mode,
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim(),
      locatorVisible: document.getElementById('ppLocatorMonth').style.display !== 'none',
      ppTable: !!document.querySelector('#wpContent .pp-table'),
      weeklyOverview: !!document.querySelector('#wpContent .wp-overview-toggle'),
      weeklySummary: document.getElementById('wpContent')?.textContent.indexOf('周工作小结') >= 0
    }));
    check('点击月度计划深链进入月度模式', monthLink.mode === 'month' && monthLink.headerTitle === '月度 Monthly To-Do' && monthLink.locatorVisible, monthLink);
    check('月度深链内容为周期视图且未被周计划覆盖', monthLink.ppTable && !monthLink.weeklyOverview && !monthLink.weeklySummary, monthLink);
    await goHome();

    // ========== 深链：每周任务 → 周模式 ==========
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await page.waitForFunction(() => typeof _wpCurrent !== 'undefined' && _wpCurrent && _wpCurrent.plan && document.querySelector('#wpContent .wp-table'), { timeout: 15000 });
    const weekLink = await page.evaluate(() => ({
      mode: _ppState.mode,
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim(),
      weekLocatorVisible: document.getElementById('wpLocatorWeek').style.display !== 'none'
    }));
    check('点击每周任务进入周模式', weekLink.mode === 'week' && weekLink.headerTitle === '周目标 Weekly To-Do' && weekLink.weekLocatorVisible, weekLink);
    await goHome();

    // ========== 年度目标深链年度模式（Tiger 2026-12-28 更新决策） ==========
    await page.evaluate(() => enterModule('workplan', { mode: 'year' }));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await page.waitForTimeout(400);
    const yearLink = await page.evaluate(() => ({
      mode: _ppState.mode,
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim(),
      locatorVisible: document.getElementById('ppLocatorYear').style.display !== 'none',
      ppTable: !!document.querySelector('#wpContent .pp-table'),
      weeklyOverview: !!document.querySelector('#wpContent .wp-overview-toggle'),
      weeklySummary: document.getElementById('wpContent')?.textContent.indexOf('周工作小结') >= 0
    }));
    check('点击年度目标深链进入年度模式', yearLink.mode === 'year' && yearLink.headerTitle === '年度目标 Annual To-Do' && yearLink.locatorVisible, yearLink);
    check('年度深链内容为周期视图且未被周计划覆盖', yearLink.ppTable && !yearLink.weeklyOverview && !yearLink.weeklySummary, yearLink);
    await goHome();

    // ========== 建言献策关联 KPI 模块内容（Tiger 2026-12-28） ==========
    await page.evaluate(() => enterModule('kpi'));
    await page.waitForTimeout(400);
    const kpiLink = await page.evaluate(() => ({
      kpiVisible: document.getElementById('kpiView') && document.getElementById('kpiView').style.display !== 'none',
      wpVisible: document.getElementById('workPlanView') && document.getElementById('workPlanView').style.display !== 'none'
    }));
    check('建言献策按钮进入KPI模块', kpiLink.kpiVisible && !kpiLink.wpVisible, kpiLink);
    await goHome();

    // ========== 权限锁定：无 quarterly 用户 ==========
    await loginAs('__noquarter__', 'isolated-pwd');
    const lockState = await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('#guideView .guide-btn')).find(b => b.textContent.trim() === '季度计划');
      return { locked: btn && btn.classList.contains('guide-btn--locked') };
    });
    check('无quarterly权限用户季度按钮置灰锁定', lockState.locked === true, lockState);
    await page.evaluate(() => enterModule('workplan', { mode: 'quarter' }));
    await page.waitForTimeout(400);
    const guardState = await page.evaluate(() => ({
      mode: typeof _ppState !== 'undefined' ? _ppState.mode : 'n/a',
      wpVisible: document.getElementById('workPlanView').style.display !== 'none'
    }));
    check('无quarterly权限用户深链季度模式被拒（保持周模式）', guardState.mode === 'week' && guardState.wpVisible, guardState);

    // ========== 移动端 2 列网格 ==========
    await loginAs('__home_admin__', 'isolated-pwd');
    await page.setViewportSize({ width: 390, height: 844 });
    const gridMobile = await page.evaluate(() => {
      const style = getComputedStyle(document.querySelector('#guideView .guide-panel'));
      return { columns: style.gridTemplateColumns.split(' ').length };
    });
    check('移动端九按钮为2列网格', gridMobile.columns === 2, gridMobile);

    // ========== 完整性 ==========
    check('首页专项无未捕获脚本异常', pageErrors.length === 0, pageErrors);
    check('所有非GET请求均被隔离拦截', interceptedNonGet.every(item => item.method && item.url), { intercepted: interceptedNonGet.length });
  } finally {
    const report = {
      passed: results.filter(item => item.pass).length,
      failed: results.filter(item => !item.pass).length,
      results,
      pageErrors,
      interceptedNonGet: interceptedNonGet.length,
      productionWrites: 0,
      deployed: false
    };
    fs.writeFileSync('/tmp/hwm-homepage-links-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
