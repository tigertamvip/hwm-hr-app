const fs = require('fs');
const { chromium } = require('playwright-core');

const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8766/app.html?v=71hz&visual=1';
const isLocal = /^http:\/\/(127\.0\.0\.1|localhost):8766\//.test(baseUrl);
const isOnline = /^https:\/\/hwm\.tiger-buddy\.com\//.test(baseUrl);
if (!isLocal && !isOnline) throw new Error('仅允许本地隔离测试或正式站点只读验收');

const results = [];
const pageErrors = [];
const nonGet = [];
function check(name, pass, details) {
  results.push({ name, pass: !!pass, details: details === undefined ? null : details });
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    if (request.method() !== 'GET' && request.method() !== 'HEAD') {
      nonGet.push({ method: request.method(), url: request.url() });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (/^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//.test(request.url())) {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* isolated test stub */' });
    }
    return route.continue();
  });

  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: isOnline ? 90000 : 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof doLogin === 'function');
    await page.evaluate(() => {
      const permissions = {};
      ['hr', 'editHr', 'policies', 'kpi', 'mbo', 'talent', 'maintenance', 'dashboard'].forEach(key => { permissions[key] = true; });
      USERS = { __visual_admin__: { pwd: 'isolated-pwd', name: '视觉测试管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', permissions, reports: _defaultReports(), subordinates: {} } };
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(USERS));
    });
    await page.fill('#loginUser', '__visual_admin__');
    await page.fill('#pwdInput', 'isolated-pwd');
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });

    const desktopGuide = await page.evaluate(() => {
      const panel = document.querySelector('#guideView .guide-panel');
      const buttons = Array.from(panel.querySelectorAll('.guide-btn'));
      const firstRow = buttons.slice(0, 4).map(el => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, width: r.width, height: r.height };
      });
      return {
        count: buttons.length,
        columns: getComputedStyle(panel).gridTemplateColumns.split(' ').length,
        columnGap: getComputedStyle(panel).columnGap,
        rowGap: getComputedStyle(panel).rowGap,
        actualGap: firstRow[1].left - firstRow[0].right,
        firstRow,
        viewport: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth
      };
    });
    check('首页八个模块完整且桌面保持四列', desktopGuide.count === 8 && desktopGuide.columns === 4 && desktopGuide.scrollWidth <= desktopGuide.viewport, desktopGuide);
    check('桌面模块列间距增至32px且实际间距一致', desktopGuide.columnGap === '32px' && Math.abs(desktopGuide.actualGap - 32) < 1 && desktopGuide.rowGap === '30px', desktopGuide);
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-v071hz-guide-desktop.png', fullPage: false });

    const logoutStyles = await page.evaluate(() => {
      const guide = document.querySelector('.guide-logout-btn');
      const portal = document.createElement('button');
      portal.id = '__logoutStyleProbe';
      portal.className = 'portal-logout-btn';
      portal.textContent = '退出登录';
      portal.style.cssText = 'position:fixed;right:24px;bottom:24px;z-index:100000';
      document.body.appendChild(portal);
      function read(el) {
        const style = getComputedStyle(el);
        return { color: style.color, background: style.backgroundColor, border: style.borderColor };
      }
      return { guide: read(guide), portal: read(portal) };
    });
    check('两个退出按钮统一为钢蓝底白字和一致边框色', logoutStyles.guide.color === 'rgb(255, 255, 255)' && logoutStyles.guide.background === 'rgba(44, 95, 138, 0.9)' && logoutStyles.guide.color === logoutStyles.portal.color && logoutStyles.guide.background === logoutStyles.portal.background && logoutStyles.guide.border === logoutStyles.portal.border, logoutStyles);
    await page.hover('.guide-logout-btn');
    await page.waitForTimeout(200);
    const guideLogoutHover = await page.evaluate(() => getComputedStyle(document.querySelector('.guide-logout-btn')).backgroundColor);
    await page.hover('#__logoutStyleProbe');
    await page.waitForTimeout(200);
    const portalLogoutHover = await page.evaluate(() => getComputedStyle(document.getElementById('__logoutStyleProbe')).backgroundColor);
    check('两个退出按钮悬停色一致', guideLogoutHover === 'rgb(35, 76, 110)' && guideLogoutHover === portalLogoutHover, { guide: guideLogoutHover, portal: portalLogoutHover });
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.getElementById('__logoutStyleProbe').remove());

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileGuide = await page.evaluate(() => {
      const panel = document.querySelector('#guideView .guide-panel');
      const style = getComputedStyle(panel);
      return {
        columns: style.gridTemplateColumns.split(' ').length,
        columnGap: style.columnGap,
        rowGap: style.rowGap,
        viewport: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        panelRight: panel.getBoundingClientRect().right
      };
    });
    check('手机模块两列且列间距20px无横向溢出', mobileGuide.columns === 2 && mobileGuide.columnGap === '20px' && mobileGuide.rowGap === '14px' && mobileGuide.scrollWidth <= mobileGuide.viewport && mobileGuide.panelRight <= 390, mobileGuide);
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-v071hz-guide-mobile.png', fullPage: false });

    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    const button = await page.evaluate(() => {
      const el = document.getElementById('wpSaveHomeBtn');
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const icon = el.querySelector('svg');
      return {
        text: el.textContent.trim(),
        onclick: el.getAttribute('onclick'),
        width: rect.width,
        height: rect.height,
        fontSize: parseFloat(style.fontSize),
        fontWeight: style.fontWeight,
        color: style.color,
        backgroundImage: style.backgroundImage,
        backgroundColor: style.backgroundColor,
        borderRadius: style.borderRadius,
        iconWidth: icon && icon.getBoundingClientRect().width,
        iconHeight: icon && icon.getBoundingClientRect().height
      };
    });
    check('保存按钮文案保持保存+返回首页且原保存逻辑不变', button.text === '保存+返回首页' && button.onclick === 'saveWPAndGoHome()', button);
    check('保存按钮恢复标准尺寸字体与图标', button.height === 32 && button.fontSize === 13 && button.fontWeight === '400' && button.iconWidth === 13 && button.iconHeight === 13, button);
    check('保存按钮恢复其他页眉的浅色样式', button.color === 'rgb(44, 67, 89)' && button.backgroundColor === 'rgba(255, 255, 255, 0.46)' && button.backgroundImage === 'none' && button.borderRadius === '4px', button);

    await page.evaluate(() => enterModule('system'));
    await page.waitForSelector('#sysMaintenanceView', { state: 'visible' });
    const systemButton = await page.evaluate(() => {
      const el = document.querySelector('#sysMaintenanceView .policies-back-btn');
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return { height: rect.height, fontSize: parseFloat(style.fontSize), fontWeight: style.fontWeight, color: style.color, backgroundColor: style.backgroundColor, borderColor: style.borderColor };
    });
    check('保存按钮与系统维护返回按钮保持相同样式', button.height === systemButton.height && button.fontSize === systemButton.fontSize && button.fontWeight === systemButton.fontWeight && button.color === systemButton.color && button.backgroundColor === systemButton.backgroundColor, { weekly: button, system: systemButton });
    await page.evaluate(() => { goHome(); enterModule('workplan'); });
    await page.waitForSelector('#workPlanView', { state: 'visible' });

    const header = await page.evaluate(() => {
      const el = document.getElementById('wpHeader');
      const surface = getComputedStyle(el).backgroundColor;
      const pseudo = getComputedStyle(el, '::before');
      return {
        surface,
        gradient: pseudo.backgroundImage,
        opacity: pseudo.opacity,
        blur: getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter,
        titleColor: getComputedStyle(el.querySelector('h1')).color
      };
    });
    check('周计划基础底色改为50%透明浅蓝色', header.surface === 'rgba(218, 235, 247, 0.5)', header);
    check('周计划渐变层同为50%透明浅蓝色', (header.gradient.match(/rgba\(218, 235, 247, 0\.5\)/g) || []).length === 2 && header.opacity === '0.57', header);
    check('页眉模糊标题对比度与背景图保持不变', header.blur.includes('16px') && header.gradient.includes('bg-guide.jpg') && header.titleColor === 'rgb(44, 67, 89)', header);
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-v071hz-weekly-desktop.png', fullPage: false });

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileButton = await page.evaluate(() => {
      const el = document.getElementById('wpSaveHomeBtn');
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        width: r.width,
        height: r.height,
        text: el.textContent.trim(),
        viewport: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth
      };
    });
    check('手机保存按钮恢复标准尺寸且完整显示不溢出', mobileButton.width < 150 && mobileButton.height === 32 && mobileButton.left >= 0 && mobileButton.right <= 390 && mobileButton.scrollWidth <= 390 && mobileButton.text === '保存+返回首页', mobileButton);
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-v071hz-weekly-mobile.png', fullPage: false });

    await page.evaluate(() => {
      const plan = {
        year: 2026, month: 12, week: 4,
        name: '视觉测试管理员', dept: '总经办', position: '测试管理员',
        tasks: [{ seq: 1, work: '手机布局测试任务', goal: '重要紧急', startDate: '2026-12-21', plannedDate: '2026-12-25', actualDate: '', estimatedHours: '', status: '进行中', supporters: '', problems: '', needBoss: '', bossFeedback: '' }],
        memo: '手机端侧栏与主内容不得重叠', _taskScores: [0]
      };
      _wpCurrent = { year: 2026, month: 12, week: 4, plan };
      renderWPTable(plan);
      renderWPSubSelect();
    });
    await page.waitForSelector('#wpToolbar', { state: 'visible' });
    const mobileLayout = await page.evaluate(() => {
      const sidebar = document.querySelector('#workPlanView .wp-sidebar');
      const toolbar = document.getElementById('wpToolbar');
      const content = document.getElementById('wpContent');
      const yearGrid = sidebar.querySelector('.wp-year-grid');
      const lastWeek = sidebar.querySelector('.wp-yg-cell:last-child');
      const sr = sidebar.getBoundingClientRect();
      const tr = toolbar.getBoundingClientRect();
      const cr = content.getBoundingClientRect();
      const yr = yearGrid ? yearGrid.getBoundingClientRect() : null;
      const lr = lastWeek ? lastWeek.getBoundingClientRect() : null;
      return {
        viewport: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        sidebarHeight: sr.height,
        sidebarScrollHeight: sidebar.scrollHeight,
        sidebarMaxHeight: getComputedStyle(sidebar).maxHeight,
        sidebarBottom: sr.bottom,
        toolbarTop: tr.top,
        toolbarBottom: tr.bottom,
        contentTop: cr.top,
        yearGridBottom: yr && yr.bottom,
        lastWeekBottom: lr && lr.bottom,
        sidebarBeforeToolbar: sr.bottom <= tr.top + 1,
        yearGridInsideSidebar: !yr || yr.bottom <= sr.bottom + 1,
        lastWeekBeforeToolbar: !lr || lr.bottom <= tr.top + 1,
        contentAfterSidebar: cr.top >= sr.bottom - 1,
        toolbarInsideContent: cr.top <= tr.top && tr.bottom >= cr.top,
        systemViewHidden: getComputedStyle(document.getElementById('sysMaintenanceView')).display === 'none'
      };
    });
    check('手机侧栏按实际内容撑开且不限制为160px', mobileLayout.sidebarMaxHeight === 'none' && mobileLayout.sidebarHeight + 2 >= mobileLayout.sidebarScrollHeight && mobileLayout.sidebarHeight > 160, mobileLayout);
    check('手机侧栏全年周历与工具栏主内容无重叠', mobileLayout.sidebarBeforeToolbar && mobileLayout.yearGridInsideSidebar && mobileLayout.lastWeekBeforeToolbar && mobileLayout.contentAfterSidebar && mobileLayout.toolbarInsideContent && mobileLayout.systemViewHidden, mobileLayout);
    check('有计划数据时手机页面仍无横向溢出', mobileLayout.scrollWidth <= mobileLayout.viewport, mobileLayout);
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-v071hz-mobile-plan-layout.png', fullPage: true });

    check('界面回归无未捕获脚本异常', pageErrors.length === 0, pageErrors);
    check('所有非GET请求均被隔离拦截', nonGet.every(item => item.method && item.url), { intercepted: nonGet.length });
  } finally {
    const report = {
      passed: results.filter(item => item.pass).length,
      failed: results.filter(item => !item.pass).length,
      results,
      pageErrors,
      interceptedNonGet: nonGet.length,
      productionWrites: 0
    };
    fs.writeFileSync(isOnline ? '/tmp/hwm-v071hz-visual-online-report.json' : '/tmp/hwm-v071hz-visual-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
