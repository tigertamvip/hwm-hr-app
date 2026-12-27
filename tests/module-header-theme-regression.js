const fs = require('fs');
const { chromium } = require('playwright-core');

const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8765/app.html?headertheme=1';
const isLocal = /^http:\/\/(127\.0\.0\.1|localhost):(8765|8766)\//.test(baseUrl);
const isOnline = /^https:\/\/hwm\.tiger-buddy\.com\//.test(baseUrl);
if (!isLocal && !isOnline) throw new Error('仅允许本地隔离测试或 hwm 正式环境只读验收');

const modules = [
  { key: 'hr', name: '员工档案', view: 'appView', header: '#appView .header', title: '#appView .header h1', button: '#appView .hr-btn--ghost' },
  { key: 'policies', name: '体系流程', view: 'hrPoliciesView', header: '#hrPoliciesView .policies-topbar', title: '#hrPoliciesView .policies-topbar-logo', button: '#hrPoliciesView .policies-back-btn' },
  { key: 'kpi', name: 'KPI', view: 'kpiView', header: '#kpiView .kpi-topbar', title: '#kpiView .kpi-topbar-logo', button: '#kpiView .kpi-back-btn' },
  { key: 'workplan', name: '周计划', view: 'workPlanView', header: '#wpHeader', title: '#wpHeader h1', button: '#wpSaveHomeBtn' },
  { key: 'pm', name: '项目管理', view: 'pmView', header: '#pmView > .pm-header', title: '#pmView > .pm-header h1', button: '#pmView .pm-btn-ghost' },
  { key: 'system', name: '系统维护', view: 'sysMaintenanceView', header: '#sysMaintenanceView .pm-header', title: '#sysMaintenanceView .pm-header h1', button: '#sysMaintenanceView .policies-back-btn' },
  { key: 'dashboard', name: '数据中心', view: 'dashboardView', header: '#dashboardView > .pm-header', title: '#dashboardView > .pm-header h1', button: '#dashboardView .btn-return-mbo' }
];
const results = [];
const pageErrors = [];
const nonGet = [];
function check(name, pass, details) { results.push({ name, pass: !!pass, details }); }

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    const url = request.url();
    if (request.method() !== 'GET' && request.method() !== 'HEAD') {
      nonGet.push({ method: request.method(), url });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (/^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//.test(url)) return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* isolated test stub */' });
    return route.continue();
  });
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof doLogin === 'function');
    await page.evaluate(() => {
      const permissions = {};
      ['hr', 'editHr', 'policies', 'kpi', 'mbo', 'talent', 'maintenance', 'dashboard'].forEach(key => { permissions[key] = true; });
      USERS = { __header_admin__: { pwd: 'isolated-pwd', name: '页眉测试管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', permissions, reports: _defaultReports(), subordinates: {} } };
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(USERS));
    });
    await page.fill('#loginUser', '__header_admin__');
    await page.fill('#pwdInput', 'isolated-pwd');
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });

    for (const item of modules) {
      await page.evaluate(key => enterModule(key), item.key);
      await page.waitForSelector('#' + item.view, { state: 'visible' });
      const style = await page.evaluate(({ header, title, button, view }) => {
        const headerEl = document.querySelector(header);
        const titleEl = document.querySelector(title);
        const buttonEl = document.querySelector(button);
        const headerStyle = getComputedStyle(headerEl);
        const pseudo = getComputedStyle(headerEl, '::before');
        const titleStyle = getComputedStyle(titleEl);
        const buttonStyle = getComputedStyle(buttonEl);
        return {
          viewDisplay: getComputedStyle(document.getElementById(view)).display,
          surface: headerStyle.backgroundColor,
          blur: headerStyle.backdropFilter || headerStyle.webkitBackdropFilter,
          pseudoImage: pseudo.backgroundImage,
          pseudoOpacity: pseudo.opacity,
          titleColor: titleStyle.color,
          buttonColor: buttonStyle.color,
          buttonBackground: buttonStyle.backgroundColor,
          buttonBorder: buttonStyle.borderColor
        };
      }, item);
      const surfaceOk = item.key === 'workplan' ? style.surface === 'rgba(218, 235, 247, 0.5)' : (/rgba?\((247|248|249|250|251|252|253|254|255)[,)]/.test(style.surface) || style.surface.includes('247, 250, 252'));
      const titleDark = style.titleColor === 'rgb(44, 67, 89)';
      const buttonDark = style.buttonColor === 'rgb(44, 67, 89)';
      const glass = style.blur.includes('16px') && style.pseudoImage.includes('linear-gradient') && style.pseudoImage.includes('bg-guide.jpg') && style.pseudoOpacity === '0.57';
      check(item.name + '桌面浅色毛玻璃与文字按钮对比度', surfaceOk && titleDark && buttonDark && glass, style);
      if (item.key === 'workplan' || item.key === 'system') {
        await page.locator(item.header).screenshot({ path: '/tmp/hwm-header-' + item.key + '-desktop.png' });
      }
    }

    await page.evaluate(() => {
      ['dashboardView', 'sysMaintenanceView', 'pmView', 'appView', 'hrPoliciesView', 'kpiView', 'guideView'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      });
      enterModule('workplan');
      document.querySelector('#workPlanView .wp-content').style.minHeight = '1800px';
      window.scrollTo(0, 0);
    });
    const sidebarBefore = await page.evaluate(() => {
      const sidebar = document.getElementById('wpSidebar');
      return {
        position: getComputedStyle(sidebar).position,
        top: sidebar.getBoundingClientRect().top,
        scrollY: window.scrollY,
        workPlanTop: document.getElementById('workPlanView').getBoundingClientRect().top,
        layoutTop: sidebar.parentElement.getBoundingClientRect().top,
        pmDisplay: getComputedStyle(document.getElementById('pmView')).display,
        pmHeight: document.getElementById('pmView').getBoundingClientRect().height,
        previousViews: Array.from(document.getElementById('workPlanView').parentElement.children).map(el => ({ id: el.id, display: getComputedStyle(el).display, height: el.getBoundingClientRect().height })).filter(item => item.height > 0)
      };
    });
    await page.evaluate(() => window.scrollTo(0, 900));
    const sidebarAfter = await page.evaluate(() => {
      const sidebar = document.getElementById('wpSidebar');
      return {
        position: getComputedStyle(sidebar).position,
        top: sidebar.getBoundingClientRect().top,
        scrollY: window.scrollY,
        bodyHeight: document.body.scrollHeight,
        viewportHeight: innerHeight,
        layoutOverflow: getComputedStyle(sidebar.parentElement).overflow,
        layoutHeight: sidebar.parentElement.getBoundingClientRect().height,
        contentOverflow: getComputedStyle(document.querySelector('#workPlanView .wp-content')).overflow
      };
    });
    check('周计划桌面左侧导航滚动后保持吸顶', sidebarBefore.position === 'sticky' && sidebarAfter.position === 'sticky' && sidebarAfter.scrollY >= 800 && Math.abs(sidebarAfter.top - 102) < 2, { before: sidebarBefore, after: sidebarAfter });
    await page.evaluate(() => window.scrollTo(0, 0));

    await page.setViewportSize({ width: 375, height: 812 });
    for (const item of modules) {
      await page.evaluate(key => enterModule(key), item.key);
      await page.waitForSelector('#' + item.view, { state: 'visible' });
      const mobile = await page.evaluate(header => {
        const el = document.querySelector(header);
        const rect = el.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          viewport: innerWidth,
          scrollWidth: el.scrollWidth,
          blur: getComputedStyle(el).backdropFilter,
          surface: getComputedStyle(el).backgroundColor,
          sidebarPosition: document.getElementById('wpSidebar') ? getComputedStyle(document.getElementById('wpSidebar')).position : ''
        };
      }, item.header);
      const fits = mobile.left >= -1 && mobile.right <= mobile.viewport + 1 && mobile.scrollWidth <= mobile.viewport + 1 && mobile.blur.includes('16px') && (item.key !== 'workplan' || mobile.sidebarPosition !== 'sticky');
      check(item.name + '手机端页眉完整且毛玻璃保留', fits, mobile);
      if (item.key === 'workplan') await page.locator(item.header).screenshot({ path: '/tmp/hwm-header-workplan-mobile.png' });
    }

    check('页眉回归无未捕获脚本异常', pageErrors.length === 0, pageErrors);
    check('页眉回归所有非GET请求均被隔离', nonGet.every(item => item.method && item.url), { intercepted: nonGet.length });
  } finally {
    const report = { passed: results.filter(item => item.pass).length, failed: results.filter(item => !item.pass).length, results, pageErrors, interceptedNonGet: nonGet.length, productionWrites: 0 };
    fs.writeFileSync(isOnline ? '/tmp/hwm-module-header-online-report.json' : '/tmp/hwm-module-header-theme-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})().catch(error => { console.error(error); process.exit(1); });
