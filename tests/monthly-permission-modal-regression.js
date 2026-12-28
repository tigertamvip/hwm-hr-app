const fs = require('fs');
const { chromium } = require('playwright-core');

const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8766/app.html?monthlyPerm=1';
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    const url = request.url();
    if (request.method() !== 'GET' && request.method() !== 'HEAD') {
      nonGet.push({ method: request.method(), url });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (/users-snapshot\.json/.test(url)) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"users":{}}' });
    if (/\/(api\/)?rest\/v1\//.test(url) || /supabase\.co/.test(url)) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    if (/^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//.test(url)) return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* isolated test stub */' });
    return route.continue();
  });

  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: isOnline ? 300000 : 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof sysOpenEditUser === 'function');
    await page.evaluate(() => {
      const permissions = { hr: true, editHr: true, mbo: true, kpi: true, talent: true, maintenance: true, dashboard: true, policies: true };
      USERS = {
        __perm_admin__: { pwd: 'isolated-pwd', name: '权限测试管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', permissions, reports: _defaultReports(), subordinates: { '尤亚君': 'direct', '赵小姣': 'direct' } }
      };
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(Object.assign({ _migrations: { periodPermsOpen: true } }, USERS)));
    });
    await page.fill('#loginUser', '__perm_admin__');
    await page.fill('#pwdInput', 'isolated-pwd');
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });

    const permissionDefinitions = await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll('#guideView .guide-btn')).find(el => el.textContent.trim() === '目标管理');
      return {
        moduleListed: HWM_MODULES.includes('monthly'),
        label: HWM_MODULE_LABELS.monthly,
        live: HWM_LIVE_MODULES.monthly,
        adminDefault: _defaultPerms('admin').monthly,
        staffDefault: _defaultPerms('staff').monthly === true,
        buttonPerm: button && button.getAttribute('data-perm'),
        buttonOnclick: button && button.getAttribute('onclick')
      };
    });
    check('月度计划加入权限定义且季度月度均已上线（Tiger 2026-12-28 取消浅蓝底色）', permissionDefinitions.moduleListed && permissionDefinitions.label === '月度计划' && permissionDefinitions.live === true, permissionDefinitions);
    check('管理员与普通员工默认均开放月度计划（年季月周全部开放）', permissionDefinitions.adminDefault === true && permissionDefinitions.staffDefault, permissionDefinitions);
    // ★ Plan 62 迁移：历史显式 false 被一次性升级为开放；迁移标记防二次覆盖（管理员后续单独关闭生效）
    const migration = await page.evaluate(() => {
      const demo = { demo_user: { name: '迁移演示', role: 'staff', permissions: { kpi: false, quarterly: false, monthly: false, mbo: true, talent: false }, reports: _defaultReports(), subordinates: {} } };
      const flags = {};
      const first = _migratePeriodPermsOpen(demo, flags);
      const afterFirst = { kpi: demo.demo_user.permissions.kpi, quarterly: demo.demo_user.permissions.quarterly, monthly: demo.demo_user.permissions.monthly, mbo: demo.demo_user.permissions.mbo, talent: demo.demo_user.permissions.talent };
      // 第二次：管理员显式关闭 quarterly，迁移不得再次覆盖
      demo.demo_user.permissions.quarterly = false;
      const second = _migratePeriodPermsOpen(demo, flags);
      return {
        firstCalled: first,
        afterFirst,
        secondCalled: second,
        quarterlyAfterSecond: demo.demo_user.permissions.quarterly,
        flag: flags.periodPermsOpen
      };
    });
    check('四期权限迁移：显式false一次性翻转且标记防二次覆盖', migration.firstCalled === true &&
      migration.afterFirst.kpi === true && migration.afterFirst.quarterly === true && migration.afterFirst.monthly === true && migration.afterFirst.mbo === true &&
      migration.afterFirst.talent === false && migration.secondCalled === false && migration.quarterlyAfterSecond === false && migration.flag === true, migration);
    check('首页目标管理按钮接入真实权限判断并默认深链月度计划页（四期合并）', permissionDefinitions.buttonPerm === 'monthly' && permissionDefinitions.buttonOnclick === "enterModule('workplan',{mode:'month'})", permissionDefinitions);

    await page.evaluate(() => enterModule('system'));
    await page.waitForSelector('#sysMaintenanceView', { state: 'visible' });
    const table = await page.evaluate(() => ({
      text: document.querySelector('.sys-user-table thead').textContent,
      viewport: window.innerWidth,
      pageScrollWidth: document.documentElement.scrollWidth,
      wrapScrollWidth: document.querySelector('.sys-table-wrap').scrollWidth,
      wrapClientWidth: document.querySelector('.sys-table-wrap').clientWidth
    }));
    check('权限表新增月度计划且页面不横向溢出', table.text.includes('月度计划') && table.pageScrollWidth <= table.viewport, table);
    // ★ Tiger 2026-12-28：季度/月度已上线，权限单元格不再渲染「未上线」浅蓝底色
    const offlineCells = await page.evaluate(() => {
      const ths = Array.from(document.querySelectorAll('.sys-user-table thead th')).map((th, i) => ({ text: th.textContent.trim(), idx: i }));
      const qIdx = ths.findIndex(th => th.text === '季度计划');
      const mIdx = ths.findIndex(th => th.text === '月度计划');
      const rows = document.querySelectorAll('#sysUserTableBody tr');
      let offlineCount = 0;
      rows.forEach(tr => {
        const tds = tr.querySelectorAll('td');
        [qIdx, mIdx].forEach(idx => { if (idx >= 0 && tds[idx] && tds[idx].classList.contains('sys-perm-offline')) offlineCount++; });
      });
      return { qIdx, mIdx, offlineCount };
    });
    check('季度月度权限单元格无未上线浅蓝底色', offlineCells.qIdx >= 0 && offlineCells.mIdx >= 0 && offlineCells.offlineCount === 0, offlineCells);

    await page.evaluate(() => sysOpenEditUser('__perm_admin__'));
    await page.waitForSelector('#sysUserModal', { state: 'visible' });
    await page.waitForSelector('#sysUserModal .hwm-dialog-footer');
    const modalPerms = await page.evaluate(() => Array.from(document.querySelectorAll('#sysPermGrid .sys-perm-item')).map(el => ({ mod: el.dataset.mod, text: el.textContent.trim(), on: el.classList.contains('on') })));
    check('编辑弹窗九项权限包含季度计划且顺序正确', modalPerms.length === 9 && modalPerms.map(item => item.mod).join(',') === 'kpi,quarterly,monthly,mbo,talent,hr,editHr,dashboard,maintenance' && modalPerms[1].text.includes('季度计划') && modalPerms[2].text.includes('月度计划'), modalPerms);

    const arrows = await page.evaluate(() => ['sysFormCenter', 'sysFormDept', 'sysFormRole'].map(id => {
      const select = document.getElementById(id);
      const shell = select.closest('.sys-select-shell');
      const arrow = shell && shell.querySelector('.sys-select-arrow');
      const selectStyle = getComputedStyle(select);
      const arrowStyle = arrow && getComputedStyle(arrow);
      return {
        id,
        wrapped: !!shell,
        appearance: selectStyle.appearance,
        paddingRight: parseFloat(selectStyle.paddingRight),
        arrowRight: arrowStyle && parseFloat(arrowStyle.right),
        pointerEvents: arrowStyle && arrowStyle.pointerEvents,
        glyph: arrow && arrow.textContent,
        fontSize: arrowStyle && parseFloat(arrowStyle.fontSize),
        color: arrowStyle && arrowStyle.color
      };
    }));
    check('三个下拉箭头为▼小三角且离右边线12px并保留文字空间', arrows.every(item => item.wrapped && item.appearance === 'none' && item.paddingRight >= 32 && item.arrowRight === 12 && item.pointerEvents === 'none' && item.glyph === '▼' && item.fontSize === 10), arrows);

    const desktopLayout = await page.evaluate(() => {
      const modal = document.querySelector('#sysUserModal .modal');
      const body = document.querySelector('#sysUserModal .modal-body');
      const footer = document.querySelector('#sysUserModal .hwm-dialog-footer');
      const button = document.querySelector('#sysUserForm .btn-sm');
      const br = button.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      const hit = document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2);
      return {
        bodyClientHeight: body.clientHeight,
        bodyScrollHeight: body.scrollHeight,
        modalBottom: modal.getBoundingClientRect().bottom,
        buttonTop: br.top,
        buttonBottom: br.bottom,
        footerTop: fr.top,
        buttonClickable: hit === button || button.contains(hit),
        viewport: window.innerHeight
      };
    });
    check('桌面弹窗无需滚动且设置下属完整可点击', desktopLayout.bodyScrollHeight <= desktopLayout.bodyClientHeight + 1 && desktopLayout.buttonBottom <= desktopLayout.footerTop - 4 && desktopLayout.buttonClickable && desktopLayout.modalBottom <= desktopLayout.viewport, desktopLayout);
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-monthly-permission-modal-desktop.png', fullPage: false });

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileLayout = await page.evaluate(() => {
      const body = document.querySelector('#sysUserModal .modal-body');
      body.scrollTop = body.scrollHeight;
      const footer = document.querySelector('#sysUserModal .hwm-dialog-footer');
      const button = document.querySelector('#sysUserForm .btn-sm');
      const br = button.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      const hit = document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2);
      return {
        bodyClientHeight: body.clientHeight,
        bodyScrollHeight: body.scrollHeight,
        buttonBottom: br.bottom,
        footerTop: fr.top,
        buttonClickable: hit === button || button.contains(hit),
        viewport: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth
      };
    });
    check('手机端滚动到底后设置下属不被底部操作区遮挡', mobileLayout.buttonBottom <= mobileLayout.footerTop - 4 && mobileLayout.buttonClickable && mobileLayout.scrollWidth <= mobileLayout.viewport, mobileLayout);
    if (process.env.CAPTURE === '1') await page.screenshot({ path: '/tmp/hwm-monthly-permission-modal-mobile.png', fullPage: false });

    await page.setViewportSize({ width: 1440, height: 900 });
    const hasMonthlyItem = await page.locator('#sysPermGrid .sys-perm-item[data-mod="monthly"]').count();
    if (hasMonthlyItem) {
      await page.locator('#sysPermGrid .sys-perm-item[data-mod="monthly"]').click();
      await page.evaluate(() => sysSaveUser());
      const saved = await page.evaluate(() => ({
        monthly: USERS.__perm_admin__.permissions.monthly,
        stored: JSON.parse(localStorage.getItem('HWM_USER_SETTINGS') || '{}').__perm_admin__.permissions.monthly,
        modalClosed: document.getElementById('sysUserModal').style.display === 'none'
      }));
      check('月度计划权限可保存并写入本地账号目录', saved.monthly === true && saved.stored === true && saved.modalClosed, saved);
    } else {
      check('月度计划权限可保存并写入本地账号目录', false, { reason: '权限项不存在' });
    }

    const entryRules = await page.evaluate(() => {
      const messages = [];
      const originalAlert = _showAlert;
      _showAlert = function(message) { messages.push(String(message)); };
      USERS.staff_user = { pwd: 'x', name: '普通员工', role: 'staff', permissions: { monthly: false }, reports: _defaultReports(), subordinates: {} };
      currentUser = USERS.staff_user;
      currentUser._uid = 'staff_user';
      moduleBuilding('monthly');
      currentUser = USERS.__perm_admin__;
      currentUser._uid = '__perm_admin__';
      moduleBuilding('monthly');
      _showAlert = originalAlert;
      return messages;
    });
    check('月度计划未授权拦截而授权后显示建设中', entryRules.length === 2 && entryRules[0].includes('未获授权') && entryRules[1].includes('建设中'), entryRules);

    const importDefault = await page.evaluate(() => {
      allEmployees = [{ name: '月度权限新员工', center: '研发中心', dept: '产品研发部', position: '工程师', status: '已转正' }];
      window.__PRELOADED_EMPLOYEES__ = allEmployees;
      _rosterCache = null;
      sysRosterSync();
      const overlay = document.getElementById('_sysSyncOverlay');
      if (overlay) sysDoRosterSync();
      return USERS['月度权限新员工'] && USERS['月度权限新员工'].permissions;
    });
    check('员工档案导入的新用户年季月周默认开放且其余默认关闭', importDefault && importDefault.monthly === true && importDefault.quarterly === true && importDefault.kpi === true && importDefault.mbo === true && Object.keys(importDefault).every(key => ['kpi','quarterly','monthly','mbo'].indexOf(key) >= 0 || importDefault[key] === false), importDefault);

    check('权限与弹窗回归无未捕获脚本异常', pageErrors.length === 0, pageErrors);
    check('所有非GET请求均被隔离拦截', nonGet.every(item => item.method && item.url), { intercepted: nonGet.length });
  } finally {
    const report = {
      passed: results.filter(item => item.pass).length,
      failed: results.filter(item => !item.pass).length,
      results,
      pageErrors,
      interceptedNonGet: nonGet.length,
      productionWrites:0
    };
    fs.writeFileSync(isOnline ? '/tmp/hwm-monthly-permission-modal-online-report.json' : '/tmp/hwm-monthly-permission-modal-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
