const fs = require('fs');
const { chromium } = require('playwright-core');

// ★ Plan 62 M4 · 首页六按钮与「目标管理」深链专项回归（Tiger 2026-12-28 合并四按钮决策）
// 覆盖：六按钮标签/顺序/权限位、目标管理默认进入月度计划页、进入后经左侧颗粒度导航
// 可切换年度等其他周期、建言献策→KPI 模块、无 monthly 权限用户锁定与守卫、3 列桌面/2 列移动网格。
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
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
    // ★ 清理残留登录态（二次登录时 auto-login 会跳过登录表单导致 fill 超时）
    await page.evaluate(() => {
      try { if (typeof logout === 'function') logout(); } catch (e) {}
    }).catch(() => {});
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof verifyLogin === 'function');
    await page.evaluate(() => {
      const perms = { hr: true, editHr: false, mbo: true, kpi: true, monthly: true, quarterly: true, talent: true, learning: false, payroll: false, ideas: false, policies: false, maintenance: false, decision: false, dashboard: true, rd: false };
      const permsNoMonth = Object.assign({}, perms, { monthly: false });
      function person(name, p) {
        return { pwd: 'x', name, role: 'staff', org_role: 'staff', center: '研发中心', dept: '产品研发部', position: '工程师', centerKeyword: '', permissions: p, subordinates: {}, reports: _defaultReports() };
      }
      USERS = {
        __home_admin__: { pwd: 'isolated-pwd', name: '首页管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', centerKeyword: '', permissions: perms, subordinates: {}, reports: _defaultReports() },
        __nomonth__: person('__nomonth__', permsNoMonth)
      };
      USERS.__nomonth__.pwd = 'isolated-pwd';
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
    await page.evaluate(() => { if (typeof window.goHome === 'function') goHome(); });
    await page.waitForSelector('#guideView', { state: 'visible' });
  }

  try {
    await loginAs('__home_admin__', 'isolated-pwd');

    // ========== 六按钮标签、顺序、权限位 ==========
    const buttons = await page.evaluate(() => Array.from(document.querySelectorAll('#guideView .guide-btn')).map(b => ({
      text: b.textContent.trim(),
      perm: b.getAttribute('data-perm'),
      onclick: b.getAttribute('onclick'),
      locked: b.classList.contains('guide-btn--locked')
    })));
    const expected = [
      { text: '目标管理', perm: 'monthly' },
      { text: '项目管理', perm: 'talent' },
      { text: '建言献策', perm: 'kpi' },
      { text: '员工档案', perm: 'hr' },
      { text: '数据中心', perm: 'dashboard' },
      { text: '系统维护', perm: 'system' }
    ];
    check('首页六按钮标签与顺序正确（四期合并为目标管理）', buttons.length === 6 && buttons.map(b => b.text).join(',') === expected.map(e => e.text).join(','), buttons.map(b => b.text));
    check('目标管理按钮权限位monthly且默认深链月度计划页', buttons[0].perm === 'monthly' && buttons[0].onclick === "enterModule('workplan',{mode:'month'})", buttons[0]);

    // ========== 桌面 3 列网格 ==========
    const gridDesktop = await page.evaluate(() => {
      const style = getComputedStyle(document.querySelector('#guideView .guide-panel'));
      return { columns: style.gridTemplateColumns.split(' ').length };
    });
    check('桌面端六按钮为3列（3×2）网格', gridDesktop.columns === 3, gridDesktop);

    // ========== 深链：目标管理 → 默认进入月度计划页 ==========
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
    check('点击目标管理默认进入月度计划页', monthLink.mode === 'month' && monthLink.headerTitle === '月度目标 Monthly To-Do' && monthLink.locatorVisible, monthLink);
    check('月度深链内容为周期视图且未被周计划覆盖', monthLink.ppTable && !monthLink.weeklyOverview && !monthLink.weeklySummary, monthLink);

    // ========== ★ 周期模式守卫：周渲染路径在月度模式下被拒绝（Tiger「月度静置自动跳回每周」修复） ==========
    await page.evaluate(() => {
      // 模拟云端轮询合并触发的周视图重绘：挂载周计划并直接调用三条渲染入口
      _wpCurrent = { year: 2026, month: 12, week: 4, plan: { mode: 'week', year: 2026, month: 12, week: 4, name: '首页管理员', dept: '总经办', position: '总经理', tasks: [{ seq: 1, work: '守卫测试任务', goal: '', startDate: '', plannedDate: '', actualDate: '', status: '', supporters: '', remarks: '', bossFeedback: '' }], memo: '', submittedAt: null, summarySubmittedAt: null } };
      renderWPTable(_wpCurrent.plan);
      _renderWPTableSafely(_wpCurrent.plan);
      showWPEmpty();
    });
    await page.waitForTimeout(300);
    const guardCheck = await page.evaluate(() => ({
      mode: _ppState.mode,
      ppTable: !!document.querySelector('#wpContent .pp-table'),
      weeklyOverview: !!document.querySelector('#wpContent .wp-overview-toggle'),
      weeklySummary: document.getElementById('wpContent')?.textContent.indexOf('周工作小结') >= 0
    }));
    check('周渲染路径被周期模式守卫拦截（月度内容不被覆盖）', guardCheck.mode === 'month' && guardCheck.ppTable && !guardCheck.weeklyOverview && !guardCheck.weeklySummary, guardCheck);

    // ========== 进入后经左侧导航切换年度模式（统一入口验证） ==========
    await page.evaluate(() => setPeriodMode('year'));
    await page.waitForTimeout(300);
    const yearSwitch = await page.evaluate(() => ({
      mode: _ppState.mode,
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim(),
      locatorVisible: document.getElementById('ppLocatorYear').style.display !== 'none'
    }));
    check('目标管理页内经左侧导航可切换年度模式', yearSwitch.mode === 'year' && yearSwitch.headerTitle === '年度目标 Annual To-Do' && yearSwitch.locatorVisible, yearSwitch);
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

    // ========== 权限锁定：无 monthly 用户 ==========
    await loginAs('__nomonth__', 'isolated-pwd');
    const lockState = await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('#guideView .guide-btn')).find(b => b.textContent.trim() === '目标管理');
      return { locked: btn && btn.classList.contains('guide-btn--locked') };
    });
    check('无monthly权限用户目标管理按钮置灰锁定', lockState.locked === true, lockState);
    await page.evaluate(() => enterModule('workplan', { mode: 'month' }));
    await page.waitForTimeout(400);
    const guardState = await page.evaluate(() => ({
      mode: typeof _ppState !== 'undefined' ? _ppState.mode : 'n/a',
      wpVisible: document.getElementById('workPlanView').style.display !== 'none'
    }));
    check('无monthly权限用户深链月度模式被拒（保持周模式）', guardState.mode === 'week' && guardState.wpVisible, guardState);

    // ========== 移动端 2 列网格 ==========
    await loginAs('__home_admin__', 'isolated-pwd');
    await page.setViewportSize({ width: 390, height: 844 });
    const gridMobile = await page.evaluate(() => {
      const style = getComputedStyle(document.querySelector('#guideView .guide-panel'));
      return { columns: style.gridTemplateColumns.split(' ').length };
    });
    check('移动端六按钮为2列网格', gridMobile.columns === 2, gridMobile);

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
