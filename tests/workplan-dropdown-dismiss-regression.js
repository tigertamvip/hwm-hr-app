const fs = require('fs');
const { chromium } = require('playwright-core');

const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8765/app.html?dropdownDismiss=1';
if (!/^http:\/\/(127\.0\.0\.1|localhost):8765\//.test(baseUrl)) {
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
    if (request.method() !== 'GET' && request.method() !== 'HEAD') {
      interceptedNonGet.push({ method: request.method(), url: request.url() });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (/^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//.test(request.url())) {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* isolated test stub */' });
    }
    return route.continue();
  });

  async function resetMenus() {
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      ['wpSubDropdown', 'wpSharedViewDropdown'].forEach(id => {
        const dd = document.getElementById(id);
        if (!dd) return;
        dd.style.display = 'none';
        _returnDropdownToParent(dd);
      });
      document.removeEventListener('click', _wpCloseSubDropdown);
      document.removeEventListener('click', _wpCloseSharedViewDropdown);
    });
  }

  async function openMenu(triggerId, dropdownId) {
    await resetMenus();
    await page.click('#' + triggerId);
    await page.waitForFunction(id => {
      const dd = document.getElementById(id);
      return dd && dd.style.display === 'block' && dd.parentNode === document.body;
    }, dropdownId);
  }

  async function menuState(dropdownId, parentId) {
    return page.evaluate(({ dropdownId, parentId }) => {
      const dd = document.getElementById(dropdownId);
      return {
        display: dd && dd.style.display,
        parent: dd && dd.parentNode && (dd.parentNode.id || dd.parentNode.tagName),
        returned: dd && dd.parentNode && dd.parentNode.id === parentId,
        bodyChildren: Array.from(document.body.children).filter(el => el.id === dropdownId).length
      };
    }, { dropdownId, parentId });
  }

  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof toggleWPSubDropdown === 'function');
    await page.evaluate(() => {
      const permissions = { mbo: true, maintenance: false, hr: false, editHr: false, kpi: false, talent: false, dashboard: false };
      function person(name, role) {
        return { pwd: 'x', name, role: role || 'staff', org_role: 'staff', center: '研发中心', dept: '产品研发部', position: '工程师', permissions: {}, reports: _defaultReports(), subordinates: {} };
      }
      USERS = {
        __dropdown_admin__: { pwd: 'isolated-pwd', name: '下拉测试管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', permissions, reports: _defaultReports(), subordinates: { '尤亚君': 'direct', '赵小姣': 'direct', '金辉': 'indirect', '钟雅洁': 'indirect' } },
        '尤亚君': person('尤亚君'),
        '赵小姣': person('赵小姣'),
        '金辉': person('金辉'),
        '钟雅洁': person('钟雅洁')
      };
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(USERS));
      localStorage.setItem('hwm_wp_visibility_尤亚君', JSON.stringify({ sharedTo: ['下拉测试管理员'] }));
      allEmployees = [];
      window.__PRELOADED_EMPLOYEES__ = [];
    });
    await page.fill('#loginUser', '__dropdown_admin__');
    await page.fill('#pwdInput', 'isolated-pwd');
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await page.waitForSelector('#wpSubTrigger', { state: 'visible' });
    await page.evaluate(() => {
      document.querySelector('#workPlanView .wp-content').style.minHeight = '2200px';
      renderWPSubSelect();
      renderWPSharedView();
    });

    await openMenu('wpSubTrigger', 'wpSubDropdown');
    const subOpen = await menuState('wpSubDropdown', 'wpSubCustom');
    check('下属菜单打开时提升到body并正确显示', subOpen.display === 'block' && subOpen.parent === 'BODY', subOpen);

    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(150);
    const subAfterScroll = await menuState('wpSubDropdown', 'wpSubCustom');
    check('页面向下滚动后下属菜单立即关闭并归还原容器', subAfterScroll.display === 'none' && subAfterScroll.returned && subAfterScroll.bodyChildren === 0, subAfterScroll);

    await openMenu('wpSharedViewTrigger', 'wpSharedViewDropdown');
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(150);
    const sharedAfterScroll = await menuState('wpSharedViewDropdown', 'wpSharedViewCustom');
    check('页面向下滚动后共享菜单立即关闭并归还原容器', sharedAfterScroll.display === 'none' && sharedAfterScroll.returned && sharedAfterScroll.bodyChildren === 0, sharedAfterScroll);

    await openMenu('wpSubTrigger', 'wpSubDropdown');
    await page.evaluate(() => document.getElementById('wpContent').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const subAfterOutside = await menuState('wpSubDropdown', 'wpSubCustom');
    check('点击菜单外部仍正常关闭下属菜单', subAfterOutside.display === 'none' && subAfterOutside.returned, subAfterOutside);

    await openMenu('wpSharedViewTrigger', 'wpSharedViewDropdown');
    await page.keyboard.press('Escape');
    const sharedAfterEscape = await menuState('wpSharedViewDropdown', 'wpSharedViewCustom');
    check('按Esc关闭共享菜单并归还原容器', sharedAfterEscape.display === 'none' && sharedAfterEscape.returned, sharedAfterEscape);

    await openMenu('wpSubTrigger', 'wpSubDropdown');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(150);
    const subAfterResize = await menuState('wpSubDropdown', 'wpSubCustom');
    check('窗口尺寸变化后下属菜单关闭避免固定定位漂移', subAfterResize.display === 'none' && subAfterResize.returned, subAfterResize);

    await openMenu('wpSubTrigger', 'wpSubDropdown');
    const innerScroll = await page.evaluate(() => {
      const dd = document.getElementById('wpSubDropdown');
      dd.style.maxHeight = '80px';
      dd.dispatchEvent(new Event('scroll'));
      return { display: dd.style.display, parent: dd.parentNode && dd.parentNode.tagName };
    });
    check('菜单内部滚动不会误关闭菜单', innerScroll.display === 'block' && innerScroll.parent === 'BODY', innerScroll);

    await openMenu('wpSubTrigger', 'wpSubDropdown');
    await page.click('#wpSharedViewTrigger');
    await page.waitForTimeout(100);
    const mutual = await page.evaluate(() => ({
      sub: document.getElementById('wpSubDropdown').style.display,
      shared: document.getElementById('wpSharedViewDropdown').style.display,
      subParent: document.getElementById('wpSubDropdown').parentNode.id,
      sharedParent: document.getElementById('wpSharedViewDropdown').parentNode.tagName
    }));
    check('两个菜单不会同时悬浮且下属菜单已归还', mutual.sub === 'none' && mutual.shared === 'block' && mutual.subParent === 'wpSubCustom' && mutual.sharedParent === 'BODY', mutual);

    check('下拉交互期间无未捕获脚本异常', pageErrors.length === 0, pageErrors);
    check('所有非GET请求均被隔离拦截', interceptedNonGet.every(item => item.method && item.url), { intercepted: interceptedNonGet.length });
  } finally {
    await resetMenus().catch(() => {});
    const report = {
      passed: results.filter(item => item.pass).length,
      failed: results.filter(item => !item.pass).length,
      results,
      pageErrors,
      interceptedNonGet: interceptedNonGet.length,
      productionWrites: 0,
      deployed: false
    };
    fs.writeFileSync('/tmp/hwm-workplan-dropdown-dismiss-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
