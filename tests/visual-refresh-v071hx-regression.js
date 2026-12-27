const fs = require('fs');
const { chromium } = require('playwright-core');

const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8766/app.html?v=71hx&visual=1';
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
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-v071hx-guide-desktop.png', fullPage: false });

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
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-v071hx-guide-mobile.png', fullPage: false });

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
    check('保存按钮文案改为保存+返回首页且原保存逻辑不变', button.text === '保存+返回首页' && button.onclick === 'saveWPAndGoHome()', button);
    check('桌面保存按钮尺寸字体与图标均已加大', button.width >= 150 && button.height >= 42 && button.fontSize >= 14 && button.iconWidth >= 16 && button.iconHeight >= 16, button);
    check('保存按钮采用雾蓝渐变主色和白色文字', button.color === 'rgb(255, 255, 255)' && button.backgroundImage.includes('linear-gradient') && button.borderRadius === '4px', button);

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
    check('灰色基础底色不透明度由0.44降至0.35', header.surface === 'rgba(247, 250, 252, 0.35)', header);
    check('灰色渐变两层不透明度分别降低20%', header.gradient.includes('rgba(252, 253, 254, 0.7)') && header.gradient.includes('rgba(241, 245, 248, 0.64)') && header.opacity === '0.57', header);
    check('页眉模糊标题对比度与背景图保持不变', header.blur.includes('16px') && header.gradient.includes('bg-guide.jpg') && header.titleColor === 'rgb(44, 67, 89)', header);
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-v071hx-weekly-desktop.png', fullPage: false });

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
    check('手机保存按钮加大后仍完整显示且不溢出', mobileButton.width >= 132 && mobileButton.height >= 40 && mobileButton.left >= 0 && mobileButton.right <= 390 && mobileButton.scrollWidth <= 390 && mobileButton.text === '保存+返回首页', mobileButton);
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-v071hx-weekly-mobile.png', fullPage: false });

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
    fs.writeFileSync(isOnline ? '/tmp/hwm-v071hx-visual-online-report.json' : '/tmp/hwm-v071hx-visual-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
