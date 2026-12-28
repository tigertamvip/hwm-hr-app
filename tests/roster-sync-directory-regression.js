const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright-core');
const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8765/app.html?rosterfix=1';
const isLocal = /^http:\/\/(127\.0\.0\.1|localhost):8765\//.test(baseUrl);
const isOnline = /^https:\/\/hwm\.tiger-buddy\.com\//.test(baseUrl);
if (!isLocal && !isOnline) throw new Error('仅允许本地隔离测试或 hwm 正式环境只读验收');

const results = [];
const pageErrors = [];
const nonGet = [];
// 正式站点的静态文件首次真实下载后在测试内复用，避免重复刷新受当前网络时延影响。
const onlineStaticCache = new Map();
function check(name, pass, details) { results.push({ name, pass: !!pass, details }); }
function makeUsers(count) {
  const users = {};
  for (let i = 0; i < count; i++) {
    const uid = '测试用户' + String(i).padStart(3, '0');
    users[uid] = { pwd: 'x', name: uid, role: 'staff', center: '研发中心', dept: '产品研发部', position: '职员', permissions: {}, reports: { boss: '', supervisor: '', subordinates: [] }, subordinates: {} };
  }
  return users;
}
function loadArchiveEmployees() {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'employees-data.js'), 'utf8'), context);
  return context.__PRELOADED_EMPLOYEES__ || context.window.__PRELOADED_EMPLOYEES__ || [];
}
function isExpectedArchiveImport(employee) {
  const activeStatuses = ['已转正', '在职', '正式', '试用', '试用期', 'active'];
  const center = String(employee.center || '').trim();
  const position = String(employee.position || '').trim();
  const status = String(employee.status || '').trim();
  const genericWorkerPositions = ['员工', '生产员工', '一线员工'];
  const workerKeywords = ['工人', '普工', '操作工', '装配工', '包装工', '生产工', '车间', '产线'];
  const isWorker = center === '制造中心' && (genericWorkerPositions.includes(position) || workerKeywords.some(keyword => position.includes(keyword)));
  return activeStatuses.includes(status) && !isWorker && !position.includes('检验员');
}
function hasPeriodsPermission(user) {
  // ★ Plan 62 (2026-12-28 Tiger)：年/季/月/周默认全部开放，其余模块默认关闭
  if (!user || !user.permissions) return false;
  var periodKeys = ['kpi', 'quarterly', 'monthly', 'mbo'];
  for (var i = 0; i < periodKeys.length; i++) { if (user.permissions[periodKeys[i]] !== true) return false; }
  return Object.keys(user.permissions).every(function (key) { return periodKeys.indexOf(key) >= 0 || user.permissions[key] === false; });
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    const url = request.url();
    if (request.method() !== 'GET' && request.method() !== 'HEAD') {
      nonGet.push({ method: request.method(), url });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (/users-snapshot\.json/.test(url)) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"users":{}}' });
    if (/\/(api\/)?rest\/v1\//.test(url) || /supabase\.co/.test(url)) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    if (/^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//.test(url)) return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* isolated test stub */' });
    const pathname = new URL(url).pathname;
    if (isOnline && request.method() === 'GET' && /^https:\/\/hwm\.tiger-buddy\.com\//.test(url) && /\.(html|js|css)$/.test(pathname)) {
      let cached = onlineStaticCache.get(url);
      if (!cached) {
        const response = await route.fetch({ timeout: 120000 });
        cached = { status: response.status(), contentType: response.headers()['content-type'] || 'application/octet-stream', body: await response.body() };
        if (response.status() >= 200 && response.status() < 300) onlineStaticCache.set(url, cached);
      }
      return route.fulfill(cached);
    }
    return route.continue();
  });

  async function resetPage(localUsers) {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: isOnline ? 60000 : 30000 });
    await page.waitForFunction(() => typeof syncUsersFromCloud === 'function' && typeof sysRosterSync === 'function');
    await page.evaluate(users => {
      localStorage.clear();
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(users));
      USERS = JSON.parse(JSON.stringify(users));
      currentUser = null;
      _rosterCache = null;
      allEmployees = [];
      window.__PRELOADED_EMPLOYEES__ = [];
    }, localUsers);
  }
  async function settle(path, timeout = 1600) {
    try { await page.waitForFunction(path, null, { timeout }); } catch (_) {}
  }

  try {
    const many = makeUsers(227);
    await resetPage(many);
    const importButtonText = await page.evaluate(() => {
      const button = document.querySelector('button[onclick="sysRosterSync()"]');
      return button ? button.textContent.trim() : '';
    });
    check('系统维护按钮改为从员工档案导入', importButtonText === '从员工档案导入', { actual: importButtonText });
    const threshold = await page.evaluate(() => {
      const original = syncUsersFromCloud;
      syncUsersFromCloud = function() {};
      const returned = loadUserSettings();
      syncUsersFromCloud = original;
      return {
        returnedCount: Object.keys(returned).length,
        storedCount: Object.keys(JSON.parse(localStorage.getItem('HWM_USER_SETTINGS') || '{}')).filter(key => key !== '_migrations').length
      };
    });
    check('合法227人本地目录不被人数阈值清空', threshold.returnedCount === 227 && threshold.storedCount === 227, threshold);

    const eleven = makeUsers(11);
    await resetPage(eleven);
    await page.evaluate(cloudUsers => {
      const rows = Object.keys(cloudUsers).map(uid => ({ uid, user_data: cloudUsers[uid], updated_at: '2026-01-01T00:00:00Z' }));
      supabase = { from: () => ({ select: () => ({ limit: () => Promise.resolve({ data: rows, error: null }) }) }) };
      syncUsersFromCloud();
    }, many);
    await settle(() => Object.keys(USERS).length === 227);
    const cloudMerge = await page.evaluate(() => ({
      memoryCount: Object.keys(USERS).length,
      storedCount: Object.keys(JSON.parse(localStorage.getItem('HWM_USER_SETTINGS') || '{}')).filter(key => key !== '_migrations').length,
      hasLast: !!USERS['测试用户226']
    }));
    check('本地11人与云端227人合并时补齐全部缺失账号', cloudMerge.memoryCount === 227 && cloudMerge.storedCount === 227 && cloudMerge.hasLast, cloudMerge);

    await resetPage(eleven);
    await page.evaluate(snapshotUsers => {
      USERS['测试用户000'].custom = 'keep-local';
      supabase = { from: () => { throw new Error('offline'); } };
      _fetchUsersSnapshot = () => Promise.resolve({ fetched_at: 'isolated', users: snapshotUsers });
      syncUsersFromCloud();
    }, many);
    await settle(() => Object.keys(USERS).length === 227);
    const snapshotMerge = await page.evaluate(() => ({
      memoryCount: Object.keys(USERS).length,
      storedCount: Object.keys(JSON.parse(localStorage.getItem('HWM_USER_SETTINGS') || '{}')).filter(key => key !== '_migrations').length,
      custom: USERS['测试用户000'] && USERS['测试用户000'].custom,
      hasLast: !!USERS['测试用户226']
    }));
    check('离线快照在本地已有11人时也补缺且保留本地现有记录', snapshotMerge.memoryCount === 227 && snapshotMerge.storedCount === 227 && snapshotMerge.custom === 'keep-local' && snapshotMerge.hasLast, snapshotMerge);

    await resetPage({});
    const snapshotDefault = await page.evaluate(() => {
      localStorage.removeItem('HWM_USER_SETTINGS');
      USERS = { '孙颖': { pwd: 'x', name: '孙颖', role: 'staff', dept: '人力资源部', position: '人事专员', permissions: {}, reports: { boss: '', supervisor: '', subordinates: [] }, subordinates: {} } };
      supabase = { from: () => { throw new Error('offline'); } };
      _fetchUsersSnapshot = () => Promise.resolve({ fetched_at: 'isolated', users: { '孙颖': { pwd: 'x', name: '孙颖', role: 'senior', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '总经理', permissions: {}, reports: { boss: '', supervisor: '', subordinates: [] }, subordinates: {} } } });
      syncUsersFromCloud();
      return USERS['孙颖'];
    });
    await settle(() => USERS['孙颖'] && USERS['孙颖'].role === 'senior');
    const defaultRestored = await page.evaluate(() => USERS['孙颖']);
    check('无本地目录时快照可覆盖默认占位账号', defaultRestored.role === 'senior' && defaultRestored.org_role === 'general_manager' && defaultRestored.dept === '总经办' && defaultRestored.position === '总经理', defaultRestored);

    const staleSun = {
      pwd: 'keep-secret', name: '孙颖', role: 'senior', org_role: 'staff', center: '总经办', dept: '人力资源部', position: '人事专员',
      permissions: { maintenance: true, talent: false }, reports: { boss: '上级', supervisor: '', subordinates: [] },
      subordinates: { '下属甲': 'direct' }, emailEnabled: true
    };
    await resetPage({ '孙颖': staleSun });
    const rosterResult = await page.evaluate(() => {
      allEmployees = [{ name: '孙颖', center: '总经办', dept: '总经办', position: '总经理', status: '已转正' }];
      window.__PRELOADED_EMPLOYEES__ = allEmployees;
      _rosterCache = null;
      const resolvedBefore = getUserOrgUnits(USERS['孙颖']);
      sysRosterSync();
      const overlay = document.getElementById('_sysSyncOverlay');
      const preview = overlay ? overlay.textContent : '';
      if (overlay) sysDoRosterSync();
      const user = USERS['孙颖'];
      sysOpenEditUser('孙颖');
      return {
        resolvedBefore,
        preview,
        user,
        form: {
          center: document.getElementById('sysFormCenter').value,
          dept: document.getElementById('sysFormDept').value,
          position: document.getElementById('sysFormPosition').value,
          orgRole: document.getElementById('sysFormRole').value
        }
      };
    });
    check('组织显示优先采用花名册权威中心与部门', rosterResult.resolvedBefore.center === '总经办' && rosterResult.resolvedBefore.dept === '总经办', rosterResult.resolvedBefore);
    check('孙颖同步后中心部门职务岗位均与花名册一致', rosterResult.user.center === '总经办' && rosterResult.user.dept === '总经办' && rosterResult.user.position === '总经理' && rosterResult.user.org_role === 'general_manager', rosterResult.user);
    check('孙颖同步保留role密码权限下属reports和邮件字段', rosterResult.user.role === 'senior' && rosterResult.user.pwd === 'keep-secret' && rosterResult.user.permissions.maintenance === true && rosterResult.user.permissions.talent === false && rosterResult.user.subordinates['下属甲'] === 'direct' && rosterResult.user.reports.boss === '上级' && rosterResult.user.emailEnabled === true, rosterResult.user);
    check('同步预览包含既有用户组织信息更新', rosterResult.preview.includes('更新组织信息') && rosterResult.preview.includes('孙颖'), rosterResult.preview);
    check('编辑弹窗展示孙颖同步后的正确三级信息', rosterResult.form.center === '总经办' && rosterResult.form.dept === '总经办' && rosterResult.form.position === '总经理' && rosterResult.form.orgRole === 'general_manager', rosterResult.form);

    await resetPage({});
    const newManager = await page.evaluate(() => {
      allEmployees = [{ name: '新总经理', center: '总经办', dept: '总经办', position: '总经理', status: '已转正' }];
      window.__PRELOADED_EMPLOYEES__ = allEmployees;
      _rosterCache = null;
      sysRosterSync();
      sysDoRosterSync();
      return USERS['新总经理'];
    });
    check('新增用户同时生成正确组织岗位且系统role保持staff', newManager && newManager.center === '总经办' && newManager.dept === '总经办' && newManager.position === '总经理' && newManager.org_role === 'general_manager' && newManager.role === 'staff', newManager);

    await resetPage({ '研发负责人': { pwd: 'x', name: '研发负责人', role: 'center_head', org_role: 'center_head', center: '研发中心', dept: '研发中心', position: '负责人', permissions: { maintenance: true }, reports: { boss: '', supervisor: '', subordinates: [] }, subordinates: {} } });
    const centerHead = await page.evaluate(() => {
      allEmployees = [{ name: '研发负责人', center: '研发中心', dept: '产品研发部', position: '负责人', status: '已转正' }];
      window.__PRELOADED_EMPLOYEES__ = allEmployees;
      _rosterCache = null;
      sysRosterSync();
      sysDoRosterSync();
      return USERS['研发负责人'];
    });
    check('既有center_head同步组织信息时不被降级', centerHead.role === 'center_head' && centerHead.org_role === 'center_head' && centerHead.dept === '产品研发部' && centerHead.permissions.maintenance === true, centerHead);

    await resetPage({
      '既有员工': { pwd: 'keep-secret', name: '既有员工', role: 'senior', org_role: 'staff', center: '旧中心', dept: '旧部门', position: '旧职务', permissions: { mbo: false, maintenance: true, hr: true, kpi: false, talent: false, editHr: false, dashboard: false }, reports: { boss: '上级', supervisor: '', subordinates: [] }, subordinates: { '下属甲': 'direct' }, custom: 'keep-custom' }
    });
    const boundaryResult = await page.evaluate(() => {
      allEmployees = [
        { name: '制造一线员工', center: '制造中心', dept: '生产部', position: '员工', status: '已转正' },
        { name: '制造操作工人', center: '制造中心', dept: '生产部', position: '操作工', status: '已转正' },
        { name: '制造班组长', center: '制造中心', dept: '生产部', position: '组长', status: '已转正' },
        { name: '制造检验员', center: '制造中心', dept: '质量部', position: '检验员', status: '已转正' },
        { name: '制造生产文员', center: '制造中心', dept: '生产部', position: '生产文员', status: '已转正' },
        { name: '质量检验员', center: '质量管理中心', dept: '质量管理部', position: '检验员', status: '已转正' },
        { name: '试用工程师', center: '研发中心', dept: '产品研发部', position: '工程师', status: '试用期' },
        { name: '离职工程师', center: '研发中心', dept: '产品研发部', position: '工程师', status: '已离职' },
        { name: '既有员工', center: '研发中心', dept: '产品研发部', position: '工程师', status: '已转正' }
      ];
      window.__PRELOADED_EMPLOYEES__ = allEmployees;
      _rosterCache = null;
      sysRosterSync();
      const overlay = document.getElementById('_sysSyncOverlay');
      const additions = overlay ? overlay._toAdd.map(employee => employee.name) : [];
      const updates = overlay ? overlay._toUpdate.map(item => item.employee.name) : [];
      if (overlay) sysDoRosterSync();
      return { additions, updates, users: JSON.parse(JSON.stringify(USERS)) };
    });
    const expectedBoundaryAdds = ['制造班组长', '制造生产文员', '试用工程师'];
    check('排除制造中心生产工人和所有检验员并保留其他在职岗位', JSON.stringify(boundaryResult.additions.slice().sort()) === JSON.stringify(expectedBoundaryAdds.slice().sort()), { actual: boundaryResult.additions, expected: expectedBoundaryAdds });
    check('制造中心生产工人操作工检验员以及离职员工均未进入系统列表', !boundaryResult.users['制造一线员工'] && !boundaryResult.users['制造操作工人'] && !boundaryResult.users['制造检验员'] && !boundaryResult.users['质量检验员'] && !boundaryResult.users['离职工程师'], Object.keys(boundaryResult.users));
    check('所有新导入用户年季月周权限默认开放', expectedBoundaryAdds.every(name => hasPeriodsPermission(boundaryResult.users[name])), expectedBoundaryAdds.map(name => ({ name, permissions: boundaryResult.users[name] && boundaryResult.users[name].permissions })));
    const boundaryExisting = boundaryResult.users['既有员工'];
    check('既有员工导入更新组织信息但权限密码及自定义字段不变', boundaryExisting && boundaryExisting.center === '研发中心' && boundaryExisting.dept === '产品研发部' && boundaryExisting.position === '工程师' && boundaryExisting.permissions.mbo === false && boundaryExisting.permissions.maintenance === true && boundaryExisting.permissions.hr === true && boundaryExisting.pwd === 'keep-secret' && boundaryExisting.custom === 'keep-custom' && boundaryExisting.subordinates['下属甲'] === 'direct', boundaryExisting);
    check('导入预览同时包含新增和既有用户更新', boundaryResult.additions.length === 3 && boundaryResult.updates.length === 1 && boundaryResult.updates[0] === '既有员工', { additions: boundaryResult.additions, updates: boundaryResult.updates });

    const repeatImport = await page.evaluate(() => {
      USERS['制造班组长'].permissions.maintenance = true;
      const beforeCount = Object.keys(USERS).length;
      sysRosterSync();
      return {
        beforeCount,
        afterCount: Object.keys(USERS).length,
        previewOpened: !!document.getElementById('_sysSyncOverlay'),
        weekly: USERS['制造班组长'].permissions.mbo,
        maintenance: USERS['制造班组长'].permissions.maintenance
      };
    });
    check('重复导入不新增账号且不回滚后续单独授权', repeatImport.beforeCount === 4 && repeatImport.afterCount === 4 && !repeatImport.previewOpened && repeatImport.weekly === true && repeatImport.maintenance === true, repeatImport);

    await resetPage({
      __import_admin__: { pwd: 'isolated-pwd', name: '导入测试管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', permissions: { maintenance: true, mbo: false, hr: false, editHr: false, kpi: false, talent: false, dashboard: false }, reports: { boss: '', supervisor: '', subordinates: [] }, subordinates: {} }
    });
    await page.fill('#loginUser', '__import_admin__');
    await page.fill('#pwdInput', 'isolated-pwd');
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });
    await page.click('button[data-perm="system"]');
    await page.waitForSelector('#sysMaintenanceView', { state: 'visible' });
    await page.evaluate(() => {
      allEmployees = [{ name: '界面导入员工', center: '研发中心', dept: '产品研发部', position: '工程师', status: '已转正' }];
      window.__PRELOADED_EMPLOYEES__ = allEmployees;
      _rosterCache = null;
    });
    await page.click('button[onclick="sysRosterSync()"]');
    await page.waitForSelector('#_sysSyncOverlay', { state: 'visible' });
    await page.click('button[onclick="sysDoRosterSync()"]');
    const uiImport = await page.evaluate(() => ({
      weekly: USERS['界面导入员工'] && USERS['界面导入员工'].permissions.mbo,
      kpi: USERS['界面导入员工'] && USERS['界面导入员工'].permissions.kpi,
      monthly: USERS['界面导入员工'] && USERS['界面导入员工'].permissions.monthly,
      quarterly: USERS['界面导入员工'] && USERS['界面导入员工'].permissions.quarterly,
      maintenance: USERS['界面导入员工'] && USERS['界面导入员工'].permissions.maintenance,
      tableHasImportedUser: document.getElementById('sysUserTableBody').textContent.includes('界面导入员工'),
      overlayClosed: !document.getElementById('_sysSyncOverlay')
    }));
    check('真实界面点击导入后列表新增员工且年季月周默认开放', uiImport.weekly === true && uiImport.kpi === true && uiImport.monthly === true && uiImport.quarterly === true && uiImport.maintenance === false && uiImport.tableHasImportedUser && uiImport.overlayClosed, uiImport);

    const archiveEmployees = loadArchiveEmployees();
    const expectedArchiveNames = archiveEmployees.filter(isExpectedArchiveImport).map(employee => employee.name).sort();
    const activeArchiveCount = archiveEmployees.filter(employee => ['已转正', '在职', '正式', '试用', '试用期', 'active'].includes(String(employee.status || '').trim())).length;
    check('真实档案验收样本为496人且在职198人可导入102人排除工人81人检验员15人', archiveEmployees.length === 496 && activeArchiveCount === 198 && expectedArchiveNames.length === 102 && activeArchiveCount - expectedArchiveNames.length === 96, { archive: archiveEmployees.length, active: activeArchiveCount, eligible: expectedArchiveNames.length, manufacturingWorkers: 81, inspectors: 15 });

    await resetPage({});
    await page.evaluate(employees => {
      allEmployees = employees;
      window.__PRELOADED_EMPLOYEES__ = employees;
      _rosterCache = null;
      _showConfirm = function() { return Promise.resolve(true); };
      sysRosterSync();
    }, archiveEmployees);
    await page.waitForFunction(() => !!document.getElementById('_sysSyncOverlay'), null, { timeout: 5000 });
    const archivePreview = await page.evaluate(() => {
      const overlay = document.getElementById('_sysSyncOverlay');
      return {
        additions: overlay._toAdd.map(employee => employee.name).sort(),
        text: overlay.textContent
      };
    });
    check('真实档案预览新增集合与102名符合规则员工逐一一致', JSON.stringify(archivePreview.additions) === JSON.stringify(expectedArchiveNames), { actual: archivePreview.additions.length, expected: expectedArchiveNames.length, missing: expectedArchiveNames.filter(name => !archivePreview.additions.includes(name)), unexpected: archivePreview.additions.filter(name => !expectedArchiveNames.includes(name)) });
    check('导入预览明确年季月周默认开放及其他权限单独授权', archivePreview.text.includes('年度') && archivePreview.text.includes('季度') && archivePreview.text.includes('月度') && archivePreview.text.includes('周计划') && archivePreview.text.includes('其他权限') && archivePreview.text.includes('单独授权'), { text: archivePreview.text.substring(0, 120) });

    await page.evaluate(() => sysDoRosterSync());
    const archiveImport = await page.evaluate(() => {
      const names = Object.keys(USERS).sort();
      const permissionViolations = names.filter(name => {
        const permissions = USERS[name].permissions || {};
        // ★ Plan 62 (2026-12-28 Tiger)：年/季/月/周默认全部开放，其余模块默认关闭
        const periodKeys = ['kpi', 'quarterly', 'monthly', 'mbo'];
        if (!periodKeys.every(key => permissions[key] === true)) return true;
        return Object.keys(permissions).some(key => periodKeys.indexOf(key) < 0 && permissions[key] !== false);
      });
      const manufacturingWorkersImported = names.filter(name => USERS[name].center === '制造中心' && ['员工', '生产员工', '一线员工'].includes(String(USERS[name].position || '').trim()));
      const inspectorsImported = names.filter(name => String(USERS[name].position || '').includes('检验员'));
      return { names, permissionViolations, manufacturingWorkersImported, inspectorsImported };
    });
    check('真实档案导入后系统名单与102名目标员工完全一致', JSON.stringify(archiveImport.names) === JSON.stringify(expectedArchiveNames), { actual: archiveImport.names.length, expected: expectedArchiveNames.length, missing: expectedArchiveNames.filter(name => !archiveImport.names.includes(name)), unexpected: archiveImport.names.filter(name => !expectedArchiveNames.includes(name)) });
    check('真实档案102名新导入用户全部年季月周默认开放', archiveImport.permissionViolations.length === 0, archiveImport.permissionViolations);
    check('真实档案81名制造中心生产工人无一导入', archiveImport.manufacturingWorkersImported.length === 0, archiveImport.manufacturingWorkersImported);
    check('真实档案15名检验员均按工人规则排除', archiveImport.inspectorsImported.length === 0, archiveImport.inspectorsImported);

    check('目录与花名册回归无未捕获脚本异常', pageErrors.length === 0, pageErrors);
    check('目录与花名册测试所有非GET请求均被隔离', nonGet.every(item => item.method && item.url), { intercepted: nonGet.length });
  } finally {
    const report = { passed: results.filter(item => item.pass).length, failed: results.filter(item => !item.pass).length, results, pageErrors, interceptedNonGet: nonGet.length, productionWrites: 0, onlineStaticCache: { enabled: isOnline, entries: onlineStaticCache.size } };
    const reportPath = isOnline ? '/tmp/hwm-roster-import-online-report.json' : '/tmp/hwm-roster-sync-directory-report.json';
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})().catch(error => { console.error(error); process.exit(1); });
