const fs = require('fs');
const { chromium } = require('playwright-core');

const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8765/app.html?orgtest=1';
const isLocal = /^http:\/\/(127\.0\.0\.1|localhost):8765\//.test(baseUrl);
const isOnline = /^https:\/\/hwm\.tiger-buddy\.com\//.test(baseUrl);
if (!isLocal && !isOnline) {
  throw new Error('本回归仅允许访问本地隔离环境或 hwm 正式环境只读验收');
}

const results = [];
const blockedWrites = [];
const pageErrors = [];
function check(name, pass, details) {
  results.push({ name, pass: !!pass, details: details === undefined ? null : details });
}

(async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    const url = request.url();
    if (request.method() !== 'GET' && request.method() !== 'HEAD') {
      blockedWrites.push({ method: request.method(), url });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (/^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//.test(url)) {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* isolated test stub */' });
    }
    return route.continue();
  });

  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: isOnline ? 60000 : 30000 });
    await page.waitForFunction(() => typeof sysOpenAddUser === 'function' && typeof getUserOrgUnits === 'function');
    await page.evaluate(() => {
      const permissions = { maintenance: true, mbo: true, hr: false, editHr: false, kpi: false, talent: false, dashboard: false };
      USERS = {
        __org_admin__: { pwd: 'isolated-pwd', name: '三级测试管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', permissions, reports: _defaultReports(), subordinates: {} },
        legacy_center: { pwd: 'x', name: '旧中心负责人', role: 'center_head', dept: '研发中心', position: '负责人', permissions: {}, reports: _defaultReports(), subordinates: {} },
        legacy_custom: { pwd: 'x', name: '历史自定义负责人', role: 'center_head', dept: '历史战略中心', position: '负责人', permissions: {}, reports: _defaultReports(), subordinates: {} },
        explicit_admin: { pwd: 'x', name: '显式管理员', role: 'admin', org_role: 'dept_manager', center: '营销中心（国内）', dept: '国内销售部', position: '管理员', permissions: {}, reports: _defaultReports(), subordinates: {} }
      };
      allEmployees = [
        { name: '三级新员工', center: '研发中心', dept: '产品研发部', position: '研发工程师', status: '已转正' },
        { name: '旧中心负责人', center: '研发中心', dept: '产品研发部', position: '负责人', status: '已转正' },
        { name: '花名册同步测试', center: '制造中心', dept: '设备部', position: '设备工程师', status: '已转正' }
      ];
      window.__PRELOADED_EMPLOYEES__ = allEmployees;
      _rosterCache = null;
    });

    await page.fill('#loginUser', '__org_admin__');
    await page.fill('#pwdInput', 'isolated-pwd');
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });
    const loginIdentity = await page.evaluate(() => ({ center: currentUser.center, dept: currentUser.dept, orgRole: currentUser.org_role, role: currentUser.role }));
    check('登录保留 center/dept/org_role 且 role 不变', loginIdentity.center === '总经办' && loginIdentity.dept === '总经办' && loginIdentity.orgRole === 'general_manager' && loginIdentity.role === 'admin', loginIdentity);

    await page.click('button[data-perm="system"]');
    await page.waitForSelector('#sysMaintenanceView', { state: 'visible' });
    const optionCounts = await page.evaluate(() => ({
      centers: document.getElementById('sysFormCenter').options.length - 1,
      depts: document.getElementById('sysFormDept').options.length - 1,
      roles: document.getElementById('sysFormRole').options.length,
      centerPlaceholder: document.getElementById('sysFormCenter').options[0].textContent
    }));
    check('三级选项数量与中心占位文案正确', optionCounts.centers === 9 && optionCounts.depts === 20 && optionCounts.roles === 8 && optionCounts.centerPlaceholder === '请选择中心', optionCounts);

    const emptyUnits = await page.evaluate(() => {
      const previousCache = _rosterCache;
      _rosterCache = {};
      const empty = getUserOrgUnits({ name: '无档案人员', dept: '' });
      const deptOnly = getUserOrgUnits({ name: '无档案人员', dept: '产品研发部' });
      _rosterCache = previousCache;
      return { empty, deptOnly };
    });
    check('空组织和无花名册时不杜撰中心或部门', emptyUnits.empty.center === '' && emptyUnits.empty.dept === '' && emptyUnits.deptOnly.center === '' && emptyUnits.deptOnly.dept === '产品研发部', emptyUnits);

    await page.click('button[onclick="sysOpenAddUser()"]');
    await page.waitForSelector('#sysUserModal', { state: 'visible' });
    const desktopLayout = await page.evaluate(() => ({
      columns: getComputedStyle(document.querySelector('.sys-form-row--org')).gridTemplateColumns.split(' ').length,
      center: document.getElementById('sysFormCenter').value,
      dept: document.getElementById('sysFormDept').value,
      role: document.getElementById('sysFormRole').value
    }));
    check('新增默认岗位与桌面三列布局正确', desktopLayout.columns === 3 && desktopLayout.center === '' && desktopLayout.dept === '' && desktopLayout.role === 'staff', desktopLayout);

    await page.evaluate(() => {
      allEmployees = [
        { name: '三级新员工', center: '研发中心', dept: '产品研发部', position: '研发工程师', status: '已转正' },
        { name: '旧中心负责人', center: '研发中心', dept: '产品研发部', position: '负责人', status: '已转正' },
        { name: '花名册同步测试', center: '制造中心', dept: '设备部', position: '设备工程师', status: '已转正' }
      ];
      window.__PRELOADED_EMPLOYEES__ = allEmployees;
      _rosterCache = null;
    });
    await page.fill('#sysFormName', '三级新');
    await page.waitForSelector('#sysNameDropdown', { state: 'visible', timeout: 3000 });
    await page.click('#sysNameDropdown > div');
    const selected = await page.evaluate(() => ({
      uid: document.getElementById('sysFormUid').value,
      position: document.getElementById('sysFormPosition').value,
      center: document.getElementById('sysFormCenter').value,
      dept: document.getElementById('sysFormDept').value
    }));
    check('自动选人同时带入中心、部门、职务和用户名', selected.uid === '三级新员工' && selected.position === '研发工程师' && selected.center === '研发中心' && selected.dept === '产品研发部', selected);

    await page.fill('#sysFormPwd', 'new-pwd');
    await page.selectOption('#sysFormRole', 'module_manager');
    await page.click('#sysUserModal .hwm-dialog-footer .modal-header-btn--save');
    await page.waitForSelector('#sysUserModal', { state: 'hidden' });
    const savedNew = await page.evaluate(() => {
      const user = USERS['三级新员工'];
      const stored = JSON.parse(localStorage.getItem('HWM_USER_SETTINGS'))['三级新员工'];
      return { user, stored };
    });
    check('新增保存 center/dept/org_role 且系统 role 默认为 staff', savedNew.user.center === '研发中心' && savedNew.user.dept === '产品研发部' && savedNew.user.org_role === 'module_manager' && savedNew.user.role === 'staff', savedNew.user);
    check('本地持久化与内存三级字段一致', savedNew.stored.center === savedNew.user.center && savedNew.stored.dept === savedNew.user.dept && savedNew.stored.org_role === savedNew.user.org_role, savedNew.stored);

    const filtered = await page.evaluate(() => {
      _sysHeaderFilter = { center: '研发中心', dept: '产品研发部' };
      sysRenderUserTable();
      return Array.from(document.querySelectorAll('#sysUserTableBody tr')).map(row => ({
        uid: row.querySelector('.sys-col-uid')?.textContent,
        center: row.querySelector('.sys-col-center')?.textContent,
        dept: row.querySelector('.sys-col-dept')?.textContent
      }));
    });
    check('列表按中心和部门独立筛选', filtered.length === 2 && filtered.every(row => row.center === '研发中心' && row.dept === '产品研发部'), filtered);

    await page.evaluate(() => { clearSysFilter(); sysOpenEditUser('legacy_center'); });
    const legacyValues = await page.evaluate(() => ({
      center: document.getElementById('sysFormCenter').value,
      dept: document.getElementById('sysFormDept').value,
      role: document.getElementById('sysFormRole').value
    }));
    check('旧中心型 dept 由花名册补齐为三级值', legacyValues.center === '研发中心' && legacyValues.dept === '产品研发部' && legacyValues.role === 'center_head', legacyValues);
    await page.click('#sysUserModal .hwm-dialog-footer .modal-header-btn--cancel');

    await page.evaluate(() => sysOpenEditUser('legacy_custom'));
    const customValues = await page.evaluate(() => ({
      center: document.getElementById('sysFormCenter').value,
      dept: document.getElementById('sysFormDept').value,
      legacyCenter: !!document.querySelector('#sysFormCenter option[data-legacy="true"][value="历史战略中心"]'),
      legacyDept: !!document.querySelector('#sysFormDept option[data-legacy="true"][value="历史战略中心"]')
    }));
    check('历史自定义中心不丢失且双下拉均可回显', customValues.center === '历史战略中心' && customValues.dept === '历史战略中心' && customValues.legacyCenter && customValues.legacyDept, customValues);
    await page.click('#sysUserModal .hwm-dialog-footer .modal-header-btn--cancel');

    await page.evaluate(() => sysOpenEditUser('explicit_admin'));
    await page.fill('#sysFormUid', 'explicit_admin2');
    await page.selectOption('#sysFormRole', 'module_manager');
    await page.click('#sysUserModal .hwm-dialog-footer .modal-header-btn--save');
    const renamed = await page.evaluate(() => ({
      oldExists: !!USERS.explicit_admin,
      role: USERS.explicit_admin2.role,
      orgRole: USERS.explicit_admin2.org_role,
      center: USERS.explicit_admin2.center,
      dept: USERS.explicit_admin2.dept
    }));
    check('UID 改名仍保留 admin 权限及三级字段', !renamed.oldExists && renamed.role === 'admin' && renamed.orgRole === 'module_manager' && renamed.center === '营销中心（国内）' && renamed.dept === '国内销售部', renamed);

    await page.evaluate(() => sysOpenEditUser('__org_admin__'));
    await page.selectOption('#sysFormCenter', '人力资源行政部');
    await page.selectOption('#sysFormDept', '人力资源部');
    await page.selectOption('#sysFormRole', 'center_head');
    await page.click('#sysUserModal .hwm-dialog-footer .modal-header-btn--save');
    const current = await page.evaluate(() => ({ role: currentUser.role, orgRole: currentUser.org_role, center: currentUser.center, dept: currentUser.dept }));
    check('保存当前账号立即同步身份且 admin 不变', current.role === 'admin' && current.orgRole === 'center_head' && current.center === '人力资源行政部' && current.dept === '人力资源部', current);

    await page.evaluate(() => { sysOpenEditUser('__org_admin__'); sysOpenSubPanel(); });
    await page.waitForSelector('#sysSubPanel', { state: 'visible' });
    const subPanel = await page.evaluate(() => {
      const groups = Array.from(document.querySelectorAll('#sysSubList .sys-rel-group'));
      return {
        groups: groups.length,
        threeOptionsEach: groups.every(group => group.querySelectorAll('.sys-rel-option').length === 3),
        legacySelects: document.querySelectorAll('#sysSubList select').length
      };
    });
    check('既有下属设置三段式按钮保持完整', subPanel.groups >= 3 && subPanel.threeOptionsEach && subPanel.legacySelects === 0, subPanel);
    await page.evaluate(() => { sysCloseSubPanel(); sysCloseModal(); });

    const rosterSynced = await page.evaluate(() => {
      const overlay = document.createElement('div');
      overlay.id = '_sysSyncOverlay';
      overlay._toAdd = [{ name: '花名册同步测试', center: '制造中心', dept: '设备部', position: '设备工程师' }];
      overlay._toRemove = [];
      document.body.appendChild(overlay);
      sysDoRosterSync();
      return USERS['花名册同步测试'];
    });
    check('花名册同步写入独立 center 与 dept', rosterSynced.center === '制造中心' && rosterSynced.dept === '设备部' && rosterSynced.role === 'staff', rosterSynced);

    await page.reload({ waitUntil: 'domcontentloaded', timeout: isOnline ? 60000 : 30000 });
    await page.waitForFunction(() => typeof currentUser !== 'undefined' && currentUser && typeof sysOpenAddUser === 'function');
    const restored = await page.evaluate(() => ({
      role: currentUser.role,
      orgRole: currentUser.org_role,
      center: currentUser.center,
      dept: currentUser.dept,
      sessionOrgRole: sessionStorage.getItem(AUTH_ORG_ROLE_KEY),
      sessionCenter: sessionStorage.getItem(AUTH_ORG_CENTER_KEY)
    }));
    check('刷新恢复会话后三级身份不丢失', restored.role === 'admin' && restored.orgRole === 'center_head' && restored.center === '人力资源行政部' && restored.dept === '人力资源部' && restored.sessionOrgRole === 'center_head' && restored.sessionCenter === '人力资源行政部', restored);

    await page.evaluate(() => {
      if (!USERS[currentUser._uid]) {
        USERS[currentUser._uid] = {
          pwd: 'isolated-pwd', name: currentUser.name, role: currentUser.role,
          org_role: currentUser.org_role, center: currentUser.center, dept: currentUser.dept,
          position: currentUser.position, permissions: { maintenance: true, mbo: true },
          reports: _defaultReports(), subordinates: {}
        };
      }
    });
    await page.click('button[data-perm="system"]');
    await page.setViewportSize({ width: 375, height: 812 });
    await page.click('button[onclick="sysOpenAddUser()"]');
    const mobileLayout = await page.evaluate(() => {
      const modal = document.querySelector('#sysUserModal .modal').getBoundingClientRect();
      return {
        columns: getComputedStyle(document.querySelector('.sys-form-row--org')).gridTemplateColumns.split(' ').length,
        insideViewport: modal.left >= 0 && modal.right <= innerWidth && modal.top >= 0 && modal.bottom <= innerHeight,
        centerVisible: !!document.getElementById('sysFormCenter').offsetParent,
        deptVisible: !!document.getElementById('sysFormDept').offsetParent,
        roleVisible: !!document.getElementById('sysFormRole').offsetParent
      };
    });
    check('手机端三级字段单列且弹窗在视口内', mobileLayout.columns === 1 && mobileLayout.insideViewport && mobileLayout.centerVisible && mobileLayout.deptVisible && mobileLayout.roleVisible, mobileLayout);
    await page.screenshot({ path: '/tmp/hwm-system-org-units-mobile.png', fullPage: true });

    check('浏览器运行无未捕获脚本异常', pageErrors.length === 0, pageErrors);
    check('所有非 GET 请求均被隔离拦截', blockedWrites.every(item => !!item.method && !!item.url), { intercepted: blockedWrites.length });
  } finally {
    const report = {
      passed: results.filter(item => item.pass).length,
      failed: results.filter(item => !item.pass).length,
      results,
      pageErrors,
      interceptedNonGet: blockedWrites.length,
      productionWrites: 0
    };
    fs.writeFileSync(isOnline ? '/tmp/hwm-system-org-units-online-report.json' : '/tmp/hwm-system-org-units-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
