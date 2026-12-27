const fs = require('fs');
const { chromium } = require('playwright-core');

const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8766/app.html?v=71ia&orgSync=1';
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
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof saveHREdits === 'function');
    await page.evaluate(() => {
      const adminPermissions = { hr: true, editHr: true, mbo: true, kpi: true, talent: true, maintenance: true, dashboard: true, policies: true };
      USERS = {
        __sync_admin__: { pwd: 'isolated-pwd', name: '同步管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', permissions: adminPermissions, reports: _defaultReports(), subordinates: {} },
        emp_uid: { pwd: 'keep-secret', name: '同步员工', role: 'senior', org_role: 'staff', center: '旧中心', dept: '旧部门', position: '旧岗位', permissions: { mbo: false, maintenance: true, hr: true, editHr: true }, reports: { boss: '原上级', supervisor: '原辅导人', subordinates: ['原下属'] }, subordinates: { '原下属': 'direct' }, emailEnabled: true, custom: 'keep-custom' }
      };
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(USERS));
    });
    await page.fill('#loginUser', '__sync_admin__');
    await page.fill('#pwdInput', 'isolated-pwd');
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });
    await page.evaluate(() => enterModule('hr'));
    await page.waitForSelector('#appView', { state: 'visible' });
    await page.evaluate(() => {
      allEmployees = [{ empId: 'EMP_SYNC', name: '同步员工', gender: '女', center: '旧中心', dept: '旧部门', position: '旧岗位', status: '已转正', phone: '13800000000', entryDate: '2024-01-01' }];
      window.__PRELOADED_EMPLOYEES__ = allEmployees;
      _rosterCache = null;
      window.__orgSyncSaveCount = 0;
      const originalSave = saveUserSettings;
      saveUserSettings = function() {
        window.__orgSyncSaveCount++;
        return originalSave.apply(this, arguments);
      };
    });

    const hasSyncFunction = await page.evaluate(() => typeof syncUserOrgFromEmployee === 'function');
    check('员工档案组织信息自动同步函数已注册', hasSyncFunction, { actual: hasSyncFunction });
    if (!hasSyncFunction) return;

    await page.evaluate(() => showDetail('EMP_SYNC'));
    await page.waitForSelector('#modalOverlay', { state: 'visible' });
    await page.evaluate(async () => {
      document.querySelector('#modalBody [data-field="center"]').value = '研发中心';
      document.querySelector('#modalBody [data-field="dept"]').value = '产品研发部';
      document.querySelector('#modalBody [data-field="position"]').value = '研发工程师';
      await saveHREdits('EMP_SYNC');
    });
    const afterSave = await page.evaluate(() => ({
      user: USERS.emp_uid,
      stored: JSON.parse(localStorage.getItem('HWM_USER_SETTINGS') || '{}').emp_uid,
      saveCount: window.__orgSyncSaveCount,
      employee: allEmployees[0]
    }));
    check('档案保存后自动同步中心部门岗位和组织角色', afterSave.user.center === '研发中心' && afterSave.user.dept === '产品研发部' && afterSave.user.position === '研发工程师' && afterSave.user.org_role === 'staff' && afterSave.employee.center === '研发中心', afterSave);
    check('同步保留密码角色权限上下级及自定义字段', afterSave.user.pwd === 'keep-secret' && afterSave.user.role === 'senior' && afterSave.user.permissions.mbo === false && afterSave.user.permissions.maintenance === true && afterSave.user.reports.boss === '原上级' && afterSave.user.subordinates['原下属'] === 'direct' && afterSave.user.emailEnabled === true && afterSave.user.custom === 'keep-custom', afterSave.user);
    check('本地账号目录持久化且云端保存链路仅调用一次', afterSave.stored.center === '研发中心' && afterSave.stored.dept === '产品研发部' && afterSave.saveCount === 1, { stored: afterSave.stored, saveCount: afterSave.saveCount });

    await page.evaluate(() => { goHome(); enterModule('system'); });
    await page.waitForSelector('#sysMaintenanceView', { state: 'visible' });
    const tableText = await page.locator('#sysUserTableBody').textContent();
    check('系统维护列表立即显示同步后的组织信息', tableText.includes('研发中心') && tableText.includes('产品研发部') && tableText.includes('研发工程师'), { tableText });
    await page.evaluate(() => sysOpenEditUser('emp_uid'));
    const editForm = await page.evaluate(() => ({
      center: document.getElementById('sysFormCenter').value,
      dept: document.getElementById('sysFormDept').value,
      position: document.getElementById('sysFormPosition').value,
      orgRole: document.getElementById('sysFormRole').value,
      pwd: document.getElementById('sysFormPwd').value
    }));
    check('系统维护编辑弹窗同步且密码未改变', editForm.center === '研发中心' && editForm.dept === '产品研发部' && editForm.position === '研发工程师' && editForm.orgRole === 'staff' && editForm.pwd === 'keep-secret', editForm);
    await page.evaluate(() => sysCloseModal());

    const idempotence = await page.evaluate(() => {
      const before = window.__orgSyncSaveCount;
      const result = syncUserOrgFromEmployee(allEmployees[0]);
      return { result, before, after: window.__orgSyncSaveCount };
    });
    check('组织信息无变化时幂等且不重复保存', idempotence.result.status === 'unchanged' && idempotence.before === 1 && idempotence.after === 1, idempotence);

    const missing = await page.evaluate(() => {
      const before = window.__orgSyncSaveCount;
      const beforeCount = Object.keys(USERS).length;
      const result = syncUserOrgFromEmployee({ name: '档案新员工', center: '研发中心', dept: '产品研发部', position: '研发工程师', status: '已转正' });
      return { result, before, after: window.__orgSyncSaveCount, beforeCount, afterCount: Object.keys(USERS).length, created: !!USERS['档案新员工'] };
    });
    check('无同名系统用户时不自动创建且不写账号目录', missing.result.status === 'not_found' && missing.before === missing.after && missing.beforeCount === missing.afterCount && !missing.created, missing);

    const centerHead = await page.evaluate(() => {
      USERS.center_uid = { pwd: 'center-pwd', name: '中心负责人', role: 'center_head', org_role: 'staff', center: '旧中心', dept: '旧部门', position: '旧岗位', permissions: { maintenance: true }, reports: _defaultReports(), subordinates: {} };
      const result = syncUserOrgFromEmployee({ name: '中心负责人', center: '研发中心', dept: '产品研发部', position: '研发工程师', status: '已转正' });
      return { result, user: USERS.center_uid };
    });
    check('既有中心负责人同步组织信息时不被降级', centerHead.user.role === 'center_head' && centerHead.user.org_role === 'center_head' && centerHead.user.center === '研发中心' && centerHead.user.dept === '产品研发部' && centerHead.user.pwd === 'center-pwd', centerHead);

    const selfSync = await page.evaluate(() => {
      currentUser = USERS.emp_uid;
      currentUser._uid = 'emp_uid';
      allEmployees[0].center = '营销中心（国内）';
      allEmployees[0].dept = '国内销售部';
      allEmployees[0].position = '部门经理';
      const result = syncUserOrgFromEmployee(allEmployees[0]);
      return {
        result,
        currentUser,
        sessionCenter: sessionStorage.getItem(AUTH_ORG_CENTER_KEY),
        sessionDept: sessionStorage.getItem(AUTH_DEPT_KEY),
        sessionRole: sessionStorage.getItem(AUTH_ORG_ROLE_KEY)
      };
    });
    check('同步当前登录用户时更新会话并保持系统角色', selfSync.currentUser.center === '营销中心（国内）' && selfSync.currentUser.dept === '国内销售部' && selfSync.currentUser.position === '部门经理' && selfSync.currentUser.org_role === 'dept_manager' && selfSync.currentUser.role === 'senior' && selfSync.sessionCenter === '营销中心（国内）' && selfSync.sessionDept === '国内销售部' && selfSync.sessionRole === 'dept_manager', selfSync);

    const nonOrgEdit = await page.evaluate(async () => {
      currentUser = USERS.__sync_admin__;
      currentUser._uid = '__sync_admin__';
      showDetail('EMP_SYNC');
      document.querySelector('#modalBody [data-field="phone"]').value = '13911111111';
      const before = window.__orgSyncSaveCount;
      await saveHREdits('EMP_SYNC');
      return { before, after: window.__orgSyncSaveCount, phone: allEmployees[0].phone };
    });
    check('仅修改非组织字段时不重复写账号目录', nonOrgEdit.phone === '13911111111' && nonOrgEdit.before === nonOrgEdit.after, nonOrgEdit);

    check('自动同步过程无未捕获脚本异常', pageErrors.length === 0, pageErrors);
    check('所有云端写请求均被测试隔离', nonGet.length > 0 && nonGet.every(item => item.method && item.url), { intercepted: nonGet.length });
  } finally {
    const report = {
      passed: results.filter(item => item.pass).length,
      failed: results.filter(item => !item.pass).length,
      results,
      pageErrors,
      interceptedNonGet: nonGet.length,
      productionWrites: 0
    };
    fs.writeFileSync(isOnline ? '/tmp/hwm-hr-user-org-autosync-online-report.json' : '/tmp/hwm-hr-user-org-autosync-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
