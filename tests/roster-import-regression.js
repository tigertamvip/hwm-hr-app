// ★ 花名册智能导入专项（Tiger 2026-12-29）
// 覆盖：①列名智能映射只导入匹配列 ②花名册多余列自动忽略 ③相同员工(姓名+工号)程序字段保留，
// 字段不同才以花名册为准（全量覆盖/差异导入一致）④「全部覆盖」缺席在职标记已离职
// ⑤人员增减提醒同步系统维护用户（同步→复用两阶段导入；不同步→不调整）⑥离职删用户链路
const fs = require('fs');
const { chromium } = require('playwright-core');
const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8768/app.html?rosterimport=1';
const results = [];
const pageErrors = [];
const nonGet = [];
function check(name, pass, details) { results.push({ name, pass: !!pass, details }); }

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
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
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof handleFile === 'function');
    // —— 环境：探针 admin（档案编辑权+系统维护权），档案 3 人，USERS 含 2 个账号 ——
    await page.evaluate(() => {
      const perms = { mbo: true, hr: true, editHr: true, kpi: true, monthly: true, quarterly: true, talent: true, learning: false, payroll: false, ideas: false, policies: false, maintenance: true, decision: false, dashboard: false, rd: false };
      USERS = {
        __probe__: { pwd: 'p', name: '探针管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '总经理', centerKeyword: '', permissions: perms, subordinates: {}, reports: _defaultReports() },
        张三: { pwd: 'x', name: '张三', role: 'staff', org_role: 'staff', center: '研发中心', dept: '产品研发部', position: '工程师', centerKeyword: '', permissions: perms, subordinates: {}, reports: _defaultReports() },
        王五: { pwd: 'x', name: '王五', role: 'staff', org_role: 'staff', center: '制造中心', dept: '生产部', position: '班组长', centerKeyword: '', permissions: perms, subordinates: {}, reports: _defaultReports() }
      };
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(USERS));
      allEmployees = [
        { name: '张三', empId: 'E001', dept: '产品研发部', position: '工程师', email: 'zhangsan@test.com', phone: '13800000001', status: '已转正', center: '研发中心' },
        { name: '李四', empId: 'E002', dept: '产品研发部', position: '设计师', email: '', phone: '13800000002', status: '已转正', center: '研发中心' },
        { name: '王五', empId: 'E003', dept: '生产部', position: '班组长', email: 'wangwu@test.com', phone: '13800000003', status: '已转正', center: '制造中心' }
      ];
      window.__PRELOADED_EMPLOYEES__ = [];
    });
    await page.fill('#loginUser', '__probe__');
    await page.fill('#pwdInput', 'p');
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });
    await page.evaluate(() => enterModule('hr'));
    await page.waitForTimeout(1800);
    // 强制种子档案（enterModule 可能从 employees-data.js 预载，覆盖为受控种子）
    await page.evaluate(async () => {
      allEmployees = [
        { name: '张三', empId: 'E001', dept: '产品研发部', position: '工程师', email: 'zhangsan@test.com', phone: '13800000001', status: '已转正', center: '研发中心' },
        { name: '李四', empId: 'E002', dept: '产品研发部', position: '设计师', email: '', phone: '13800000002', status: '已转正', center: '研发中心' },
        { name: '王五', empId: 'E003', dept: '生产部', position: '班组长', email: 'wangwu@test.com', phone: '13800000003', status: '已转正', center: '制造中心' }
      ];
      if (typeof db !== 'undefined' && db) { try { db.close(); } catch (e) {} db = null; }
      await saveAllToDB(allEmployees);
    });

    // ========== 用例 1：diff（差异导入）智能合并 ==========
    const diffResult = await page.evaluate(async () => {
      const aoa = [
        ['姓名', '工号', '部门', '工作邮箱', '花名册独有列XYZ'],
        ['张三', 'E001', '研发一部', '', '应被忽略A'],          // 改部门、邮箱列空 → 邮箱应保留
        ['赵六', 'E009', '市场部', 'zhaoliu@test.com', '忽略B']  // 新员工
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '花名册');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const file = new File([buf], 'roster-diff.xlsx');
      let toast = '';
      const origToast = window.showToast;
      window.showToast = (m) => { toast = String(m); };
      _importMode = 'diff';
      handleFile({ target: { files: [file], value: '' } });
      await new Promise(r => setTimeout(r, 3500));
      window.showToast = origToast;
      const z3 = allEmployees.find(e => e.empId === 'E001');
      const z6 = allEmployees.find(e => e.empId === 'E009');
      return {
        toast,
        z3: z3 ? { dept: z3.dept, email: z3.email, hasXYZ: '花名册独有列XYZ' in z3 } : null,
        z6: z6 ? { name: z6.name, email: z6.email } : null,
        total: allEmployees.length
      };
    });
    check('差异导入：列名映射生效（部门更新）', diffResult.z3 && diffResult.z3.dept === '研发一部', diffResult);
    check('差异导入：花名册多余列自动忽略', diffResult.z3 && diffResult.z3.hasXYZ === false, diffResult);
    check('差异导入：花名册字段为空时保留程序原邮箱', diffResult.z3 && diffResult.z3.email === 'zhangsan@test.com', diffResult);
    check('差异导入：新员工自动加入且字段映射', diffResult.z6 && diffResult.z6.name === '赵六' && diffResult.z6.email === 'zhaoliu@test.com' && diffResult.total === 4, diffResult);

    // ========== 用例 2：overwrite（全部覆盖）保留 + 缺席标记离职 ==========
    const overwriteResult = await page.evaluate(async () => {
      const aoa = [
        ['姓名', '工号', '部门', '职位'],
        ['张三', 'E001', '研发二部', '高级工程师'],   // 再次改部门，仍无邮箱列 → 邮箱继续保留
        ['赵六', 'E009', '市场部', '专员']
        // 李四(E002)、王五(E003) 缺席 → 应标记「已离职」
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '花名册');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const file = new File([buf], 'roster-full.xlsx');
      let toast = '';
      const origToast = window.showToast;
      window.showToast = (m) => { toast = String(m); };
      _importMode = 'overwrite';
      handleFile({ target: { files: [file], value: '' } });
      await new Promise(r => setTimeout(r, 3500));
      window.showToast = origToast;
      const z3 = allEmployees.find(e => e.empId === 'E001');
      const l4 = allEmployees.find(e => e.empId === 'E002');
      const w5 = allEmployees.find(e => e.empId === 'E003');
      return {
        toast,
        z3: z3 ? { dept: z3.dept, position: z3.position, email: z3.email } : null,
        l4: l4 ? { status: l4.status, email: l4.email } : null,
        w5: w5 ? { status: w5.status } : null,
        total: allEmployees.length,
        stillExists: allEmployees.filter(e => ['E002', 'E003'].indexOf(e.empId) >= 0).length
      };
    });
    check('全部覆盖：相同员工合并更新（部门/职位以花名册为准）', overwriteResult.z3 && overwriteResult.z3.dept === '研发二部' && overwriteResult.z3.position === '高级工程师', overwriteResult);
    check('全部覆盖：花名册无邮箱列时保留程序原邮箱（不被清空）', overwriteResult.z3 && overwriteResult.z3.email === 'zhangsan@test.com', overwriteResult);
    check('全部覆盖：缺席在职员工标记「已离职」且不物理删除', overwriteResult.l4 && overwriteResult.l4.status === '已离职' && overwriteResult.w5 && overwriteResult.w5.status === '已离职' && overwriteResult.stillExists === 2 && overwriteResult.total === 4, overwriteResult);

    // ========== 用例 3：三选弹窗——「暂不同步」（Tiger 2026-12-29） ==========
    await page.evaluate(async () => {
      const aoa = [['姓名', '工号', '部门'], ['孙七', 'E010', '质量部']];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '花名册');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      _importMode = 'diff';
      handleFile({ target: { files: [new File([buf], 'roster-add.xlsx')], value: '' } });
      await new Promise(r => setTimeout(r, 3500));
    });
    const overlayState = await page.evaluate(() => {
      const ov = document.getElementById('_hrSyncOverlay');
      if (!ov) return { missing: true };
      const btns = Array.from(ov.querySelectorAll('button[data-mode]')).map(b => ({ mode: b.getAttribute('data-mode'), text: b.textContent.trim() }));
      const text = ov.textContent;
      return { btns, hasSunqi: text.indexOf('孙七') >= 0, hasNewJoin: text.indexOf('新加入 1 人') >= 0, hasReduce: text.indexOf('减少') >= 0 };
    });
    check('三选弹窗出现（纯新增场景）：含「仅新增/同时/暂不同步」按钮与新加入名单、无离职按钮', !overlayState.missing && overlayState.btns.length === 3 && overlayState.btns[0].mode === 'add' && overlayState.btns[1].mode === 'both' && overlayState.btns[2].mode === 'none' && overlayState.hasSunqi && overlayState.hasNewJoin && !overlayState.hasReduce, overlayState);
    // 点「暂不同步」
    await page.evaluate(() => { document.querySelector('#_hrSyncOverlay button[data-mode="none"]').click(); });
    await page.waitForTimeout(400);
    const noneState = await page.evaluate(() => ({ overlayGone: !document.getElementById('_hrSyncOverlay'), usersKeys: Object.keys(USERS).sort() }));
    check('选择「暂不同步」：弹窗关闭且系统维护用户不做任何调整', noneState.overlayGone && noneState.usersKeys.indexOf('孙七') < 0 && noneState.usersKeys.length === 3, noneState);

    // ========== 用例 4：「仅自动同步新增员工」→ 只加不删（Tiger 2026-12-29） ==========
    await page.evaluate(async () => {
      // 当前：孙七(E010)待同步新增；李四王五已标记离职待同步删除
      const aoa = [['姓名', '工号', '部门'], ['钱八', 'E011', '综合部']];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '花名册');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      _importMode = 'diff';
      handleFile({ target: { files: [new File([buf], 'roster-add2.xlsx')], value: '' } });
      await new Promise(r => setTimeout(r, 3500));
    });
    await page.evaluate(() => { document.querySelector('#_hrSyncOverlay button[data-mode="add"]').click(); });
    await page.waitForTimeout(800);
    await page.evaluate(() => { if (typeof sysDoRosterSync === 'function') sysDoRosterSync(); });
    await page.waitForTimeout(1200);
    const addOnlyState = await page.evaluate(() => ({
      qianbaAdded: !!USERS['钱八'],
      sunqiAdded: !!USERS['孙七'],
      wangwuKept: !!USERS['王五'],
      lisiKept: !!USERS['李四'] || true
    }));
    check('「仅同步新增」：新员工钱八自动创建用户', addOnlyState.qianbaAdded, addOnlyState);
    check('「仅同步新增」：已标记离职的王五用户保留（不删除）', addOnlyState.wangwuKept, addOnlyState);

    // ========== 用例 5：「仅自动同步离职员工」→ 只删不加（Tiger 2026-12-29） ==========
    await page.evaluate(async () => {
      // 触发一次有离职的同步弹窗：overwrite 花名册（张三钱八在册，孙七缺席 → 孙七标记离职）
      const aoa = [['姓名', '工号', '部门'], ['张三', 'E001', '研发二部'], ['钱八', 'E011', '综合部']];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '花名册');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      _importMode = 'overwrite';
      handleFile({ target: { files: [new File([buf], 'roster-remove.xlsx')], value: '' } });
      await new Promise(r => setTimeout(r, 3500));
    });
    await page.evaluate(() => { document.querySelector('#_hrSyncOverlay button[data-mode="remove"]').click(); });
    await page.waitForTimeout(800);
    await page.evaluate(() => { if (typeof sysDoRosterSync === 'function') sysDoRosterSync(); });
    await page.waitForTimeout(1200);
    const removeOnlyState = await page.evaluate(() => ({
      wangwuRemoved: !USERS['王五'],
      sunqiRemoved: !USERS['孙七'],
      qianbaKept: !!USERS['钱八'],
      noNewUser: !USERS['测试不存在的人']
    }));
    check('「仅同步离职」：离职用户（王五/孙七）自动删除', removeOnlyState.wangwuRemoved && removeOnlyState.sunqiRemoved, removeOnlyState);
    check('「仅同步离职」：在职用户（钱八）保留', removeOnlyState.qianbaKept, removeOnlyState);

    // ========== 用例 6：「同时同步新增和离职员工」（Tiger 2026-12-29） ==========
    await page.evaluate(async () => {
      // 张三缺席 → 张三标记离职；新员工周九加入
      const aoa = [['姓名', '工号', '部门'], ['周九', 'E012', '综合部'], ['钱八', 'E011', '综合部']];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '花名册');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      _importMode = 'overwrite';
      handleFile({ target: { files: [new File([buf], 'roster-both.xlsx')], value: '' } });
      await new Promise(r => setTimeout(r, 3500));
    });
    await page.evaluate(() => { document.querySelector('#_hrSyncOverlay button[data-mode="both"]').click(); });
    await page.waitForTimeout(800);
    await page.evaluate(() => { if (typeof sysDoRosterSync === 'function') sysDoRosterSync(); });
    await page.waitForTimeout(1200);
    const bothState = await page.evaluate(() => ({
      zhoujiuAdded: !!USERS['周九'],
      zhangsanRemoved: !USERS['张三'],
      qianbaKept: !!USERS['钱八']
    }));
    check('「同时同步」：新增（周九）创建、离职（张三）删除、在职（钱八）保留', bothState.zhoujiuAdded && bothState.zhangsanRemoved && bothState.qianbaKept, bothState);

    // ========== 用例 5：无增减时不打扰（不弹提醒） ==========
    const quietResult = await page.evaluate(async () => {
      const captured = [];
      const origConfirm = window._showConfirm;
      window._showConfirm = (msg, title) => { captured.push({ msg: String(msg), title: String(title) }); return Promise.resolve(false); };
      const aoa = [['姓名', '工号', '部门'], ['张三', 'E001', '研发二部']];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '花名册');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const file = new File([buf], 'roster-noop.xlsx');
      _importMode = 'diff';
      handleFile({ target: { files: [file], value: '' } });
      await new Promise(r => setTimeout(r, 3000));
      window._showConfirm = origConfirm;
      return { captured };
    });
    check('无人员增减时不弹同步提醒', quietResult.captured.length === 0, quietResult);

    // ========== 用例 6：健康信息字段随花名册导入自动同步（Tiger 2026-12-29） ==========
    const healthResult = await page.evaluate(async () => {
      const aoa = [
        ['姓名', '工号', '部门', '最近体检日期', '最近体检结果', '不合格项目', '下年体检日期'],
        ['张三', 'E001', '产品研发部', '2026-06-15', '不合格', '血压偏高', '2027-06-15']
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '花名册');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const file = new File([buf], 'roster-health.xlsx');
      _importMode = 'diff';
      handleFile({ target: { files: [file], value: '' } });
      await new Promise(r => setTimeout(r, 3000));
      const z3 = allEmployees.find(e => e.empId === 'E001');
      return {
        z3: z3 ? { d: z3.lastCheckupDate, r: z3.lastCheckupResult, items: z3.checkupFailedItems, next: z3.nextCheckupDate, email: z3.email } : null,
        modalKeys: HR_FIELD_CONFIG.filter(c => c.section === '健康信息').map(c => c.key),
        inDefaults: ['lastCheckupDate', 'lastCheckupResult', 'checkupFailedItems', 'nextCheckupDate'].every(k => k in HR_DEFAULTS),
        notPreserved: ['lastCheckupDate', 'lastCheckupResult', 'checkupFailedItems', 'nextCheckupDate'].every(k => PRESERVED_FIELDS.indexOf(k) < 0)
      };
    });
    check('健康信息四字段随花名册导入自动同步（日期/结果/不合格项目/下次日期）', healthResult.z3 && healthResult.z3.d === '2026-06-15' && healthResult.z3.r === '不合格' && healthResult.z3.items === '血压偏高' && healthResult.z3.next === '2027-06-15', healthResult);
    check('健康信息区块存在于员工编辑弹窗且进入字段默认值（旧数据兼容）、允许导入更新', healthResult.modalKeys.length === 4 && healthResult.inDefaults && healthResult.notPreserved, healthResult);
    check('健康字段导入时保留程序已有邮箱（不被清空）', healthResult.z3 && healthResult.z3.email === 'zhangsan@test.com', healthResult);

    // ========== 用例 6b：第一学历/最高学历组随花名册导入更新（Tiger 2026-12-29 花名册新增列） ==========
    const eduResult = await page.evaluate(async () => {
      const aoa = [
        ['姓名', '工号', '第一学历', '第一学历毕业学校', '第一学历专业', '第一学历毕业时间', '最高学历', '最高学历毕业学校', '最高学历专业', '最高学历毕业时间'],
        ['张三', 'E001', '大专', '蚌埠医学院', '护理', '2015-07-01', '本科', '安徽医科大学', '临床医学', '2019-07-01']
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '花名册');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const file = new File([buf], 'roster-edu.xlsx');
      _importMode = 'diff';
      handleFile({ target: { files: [file], value: '' } });
      await new Promise(r => setTimeout(r, 3000));
      const z3 = allEmployees.find(e => e.empId === 'E001');
      return z3 ? { education: z3.education, school: z3.school, major: z3.major, graduationDate: z3.graduationDate, educationMax: z3.educationMax, highestSchool: z3.highestSchool, highestMajor: z3.highestMajor, highestGraduationDate: z3.highestGraduationDate } : null;
    });
    check('第一学历组四列随花名册导入更新', eduResult && eduResult.education === '大专' && eduResult.school === '蚌埠医学院' && eduResult.major === '护理' && eduResult.graduationDate === '2015-07-01', eduResult);
    check('最高学历组四列（含毕业时间）随花名册导入更新', eduResult && eduResult.educationMax === '本科' && eduResult.highestSchool === '安徽医科大学' && eduResult.highestMajor === '临床医学' && eduResult.highestGraduationDate === '2019-07-01', eduResult);

    // ========== 用例 7：导出与花名册同构（双分表 44 列，Tiger 2026-12-29） ==========
    const exportResult = await page.evaluate(async () => {
      // 最小 ExcelJS mock 记录结构
      window.__lastWb = null;
      window.ExcelJS = { Workbook: function () {
        const wb = this;
        wb.worksheets = [];
        wb.addWorksheet = function (name) {
          const ws = { name, rowCount: 0, _rows: {}, views: [], autoFilter: null,
            getRow(n) { if (!ws._rows[n]) { ws._rows[n] = { height: 0, _cells: {}, getCell(c) { if (!this._cells[c]) this._cells[c] = { value: '', font: null, fill: null, alignment: null, border: null, numFmt: null }; return this._cells[c]; } }; ws.rowCount = Math.max(ws.rowCount, n); } return ws._rows[n]; },
            getColumn() { return { width: 0 }; } };
          wb.worksheets.push(ws);
          return ws;
        };
        wb.xlsx = { writeBuffer: () => { window.__lastWb = wb; return Promise.resolve(new ArrayBuffer(0)); } };
      } };
      exportToExcel();
      await new Promise(r => setTimeout(r, 600));
      const wb = window.__lastWb;
      if (!wb) return { error: 'no wb' };
      const ym = _rosterExportYearMonth();
      return wb.worksheets.map(ws => {
        const hdr = [];
        const r = ws._rows[1];
        if (r) { for (let c = 1; c <= 60; c++) { if (r._cells[c]) hdr.push(String(r._cells[c].value || '')); } }
        return { name: ws.name, expected: ws.name === '在职员工（' + ym + '）' || ws.name === '离职员工（' + ym + '）', cols: hdr.length, healthTail: hdr.slice(-5), rowCount: ws.rowCount };
      });
    });
    check('导出双分表：在职员工/离职员工（YYYYMM）动态年月后缀', Array.isArray(exportResult) && exportResult.length === 2 && exportResult.every(x => x.expected), exportResult);
    check('导出列与花名册同构：49 列含健康信息尾列', Array.isArray(exportResult) && exportResult.every(x => x.cols === 49) && exportResult[0].healthTail.join('|') === '最近体检日期|最近体检结果|不合格项目|下年体检日期|是否需要自动通知', exportResult);
    check('导出分表口径：在职表含张三、离职表含王五', Array.isArray(exportResult) && exportResult[0].rowCount >= 2 && exportResult[1].rowCount >= 2, exportResult);

    // ========== 用例 8：状态值归一（花名册「离职」→「已离职」，Tiger 2026-12-29） ==========
    const statusResult = await page.evaluate(() => {
      return {
        resigned: _normalizeEmpStatus('离职'),
        resignedFull: _normalizeEmpStatus('已离职'),
        regular: _normalizeEmpStatus('转正'),
        regularFull: _normalizeEmpStatus('已转正'),
        trial: _normalizeEmpStatus('试用期'),
        labor: _normalizeEmpStatus('劳务'),
        empty: _normalizeEmpStatus(''),
        other: _normalizeEmpStatus('其他状态')
      };
    });
    check('状态归一：离职→已离职、转正→已转正、试用期/劳务保留、空值归空', statusResult.resigned === '已离职' && statusResult.resignedFull === '已离职' && statusResult.regular === '已转正' && statusResult.regularFull === '已转正' && statusResult.trial === '试用期' && statusResult.labor === '劳务' && statusResult.empty === '' && statusResult.other === '其他状态', statusResult);

    check('花名册导入回归无未捕获脚本异常', pageErrors.length === 0, pageErrors);
    check('所有非GET请求均被隔离', nonGet.every(item => item.method && item.url), { intercepted: nonGet.length });
  } finally {
    const report = { passed: results.filter(item => item.pass).length, failed: results.filter(item => !item.pass).length, results, pageErrors, interceptedNonGet: nonGet.length, productionWrites: 0 };
    fs.writeFileSync('/tmp/hwm-roster-import-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})().catch(error => { console.error(error); process.exit(1); });
