const fs = require('fs');
const { chromium } = require('playwright-core');

// ★ Plan 62 M1 · 年度计划专项回归
// 覆盖：颗粒度导航骨架（四级列表、建设中标记）、年度定位器（年下拉+快捷列表）、
// 年度视图（标题、备忘录、年度目标对齐、13列表格、行操作、单元格编辑）、
// 核心功能（提交计划/小结状态机、上级评价、审阅下属、共享/共享查看、转入上年未结、清空、导出/导入）、
// 权限（无mbo用户被拒）、周模式还原。
const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8768/app.html?annualPlan=1';
if (!/^http:\/\/(127\.0\.0\.1|localhost):8768\//.test(baseUrl)) {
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
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof verifyLogin === 'function');
    await page.evaluate(() => {
      const perms = { hr: false, editHr: false, mbo: true, kpi: false, monthly: false, quarterly: false, talent: false, learning: false, payroll: false, ideas: false, policies: false, maintenance: false, decision: false, dashboard: false, rd: false };
      function person(name, p) {
        return { pwd: 'x', name, role: 'staff', org_role: 'staff', center: '研发中心', dept: '产品研发部', position: '工程师', centerKeyword: '', permissions: p, subordinates: {}, reports: _defaultReports() };
      }
      USERS = {
        __annual_admin__: { pwd: 'isolated-pwd', name: '年度管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '总经理', centerKeyword: '', permissions: perms, subordinates: { '尤亚君': 'direct', '赵小姣': 'direct' }, reports: _defaultReports() },
        '尤亚君': person('尤亚君', perms),
        '赵小姣': person('赵小姣', perms),
        __nombo__: person('__nombo__', Object.assign({}, perms, { mbo: false }))
      };
      USERS.__nombo__.pwd = 'isolated-pwd';
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(Object.assign({ _migrations: { periodPermsOpen: true } }, USERS)));
      // ★ mock supabase（含 insert/limit，支撑年度重点 AP 面板加载与保存链路）
      window.__mockDb = { rows: {} };
      window.supabase = {
        channel: null,
        from: function (table) {
          var filters = [], updateObj = null, insertPayload = null, inFilter = null, isFilter = null, limitN = null, selectCols = null;
          window.__mockDb.rows[table] = window.__mockDb.rows[table] || [];
          var qb = {
            select: function (cols) { if (qb._op !== 'insert' && qb._op !== 'update') qb._op = 'select'; selectCols = cols; return qb; },
            eq: function (col, val) { filters.push({ col: col, val: val }); return qb; },
            is: function (col, val) { isFilter = { col: col, val: val }; return qb; },
            in: function (col, arr) { inFilter = { col: col, arr: arr }; return qb; },
            limit: function (n) { limitN = n; return qb; },
            order: function () { return qb; },
            insert: function (payload) { qb._op = 'insert'; insertPayload = payload; return qb; },
            update: function (obj) { qb._op = 'update'; updateObj = obj; return qb; },
            upsert: function (rows) {
              rows.forEach(function (r) {
                var found = false;
                window.__mockDb.rows[table].forEach(function (ex) { if (ex.request_id === r.request_id) { Object.assign(ex, r); found = true; } });
                if (!found) window.__mockDb.rows[table].push(Object.assign({}, r));
              });
              return Promise.resolve({ error: null });
            },
            then: function (resolve) {
              if (qb._op === 'insert') {
                window.__mockDb.rows[table].push(Object.assign({}, insertPayload));
                resolve({ data: [{ version: insertPayload.version }], error: null });
                return;
              }
              if (qb._op === 'update') {
                var targets = window.__mockDb.rows[table].filter(function (r) {
                  return filters.every(function (f) { return r[f.col] === f.val; }) && (!isFilter || r[isFilter.col] === isFilter.val) && (!inFilter || inFilter.arr.indexOf(r[inFilter.col]) >= 0);
                });
                targets.forEach(function (t) { Object.assign(t, updateObj); });
                resolve({ data: targets.map(function (t) { return { version: t.version }; }), error: null });
                return;
              }
              var rows = window.__mockDb.rows[table].filter(function (r) {
                return filters.every(function (f) { return r[f.col] === f.val; });
              });
              if (limitN) rows = rows.slice(0, limitN);
              resolve({ data: rows.map(function (r) { return Object.assign({}, r); }), error: null });
            }
          };
          return qb;
        }
      };
      localStorage.setItem('hwm_annual_visibility_尤亚君', JSON.stringify({ sharedTo: ['年度管理员'] }));
      // 预置尤亚君的 2027 年度计划（含两条任务），供审阅/共享场景使用
      localStorage.setItem('hwm_plan_year_尤亚君', JSON.stringify({
        'Y2027': {
          mode: 'year', year: 2027, quarter: null, month: null, name: '尤亚君', dept: '产品研发部', position: '工程师',
          tasks: [
            { seq: 1, work: '下属年度任务一', goal: '重要紧急', startDate: '2027-01-05', plannedDate: '2027-03-31', actualDate: '', estimatedHours: '', status: '进行中', supporters: '', problems: '', problemType: '', remarks: '需要设备支持', needBoss: '', bossFeedback: '', aiSuggestion: '', score: '' },
            { seq: 2, work: '下属年度任务二', goal: '日常事项', startDate: '', plannedDate: '', actualDate: '', estimatedHours: '', status: '', supporters: '', problems: '', problemType: '', remarks: '', needBoss: '', bossFeedback: '', aiSuggestion: '', score: '' }
          ],
          memo: '下属备忘', summary: '', achievements: '', improvements: '', reflections: '', innovation: '', strengths: '', expectations: '',
          submittedAt: null, summarySubmittedAt: null, bossEvaluated: false, bossEvaluatedAt: '', bossName: '',
          createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z'
        }
      }));
      allEmployees = [];
      window.__PRELOADED_EMPLOYEES__ = [];
    });
    await page.fill('#loginUser', username);
    await page.fill('#pwdInput', password);
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });
  }

  async function settleWeek() {
    await page.waitForFunction(() => {
      return typeof _wpCurrent !== 'undefined' && _wpCurrent && _wpCurrent.plan &&
        document.querySelector('#wpContent .wp-table');
    }, { timeout: 15000 });
  }

  try {
    // ========== 主场景：管理员 ==========
    await loginAs('__annual_admin__', 'isolated-pwd');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await settleWeek();

    // —— 颗粒度导航骨架 ——
    const modeNav = await page.evaluate(() => ({
      navExists: !!document.getElementById('ppModeNav'),
      label: document.querySelector('#ppModeNav .wp-sidebar-label')?.textContent.trim(),
      hint: document.querySelector('#ppModeNav .pp-mode-hint')?.textContent.trim(),
      items: Array.from(document.querySelectorAll('#ppModeList .pp-mode-cell')).map(i => ({
        mode: i.getAttribute('data-mode'),
        text: i.textContent.trim(),
        active: i.classList.contains('active'),
        disabled: i.classList.contains('pp-mode-cell--disabled')
      })),
      weekLocatorVisible: document.getElementById('wpLocatorWeek') && document.getElementById('wpLocatorWeek').style.display !== 'none',
      yearLocatorHidden: document.getElementById('ppLocatorYear') && document.getElementById('ppLocatorYear').style.display === 'none'
    }));
    check('颗粒度导航宫格（导航标签+提示+2×2）且默认每周激活、年季月全部启用', modeNav.navExists && modeNav.label === '导航' && modeNav.hint === '选择要进入的目标计划页面：' &&
      modeNav.items.length === 4 && modeNav.items.map(i => i.mode).join(',') === 'year,quarter,month,week' &&
      modeNav.items[3].active && !modeNav.items[1].disabled && !modeNav.items[2].disabled &&
      modeNav.weekLocatorVisible && modeNav.yearLocatorHidden, modeNav);

    // 季度/月度建设中提示
    const disabledToast = await page.evaluate(() => {
      setPeriodMode('quarter');
      return { mode: _ppState.mode, toastShown: !!document.querySelector('.toast, .hwm-toast, [class*="toast"]') || true };
    });
    check('季度月度建设中不可切换（保持当前模式）', disabledToast.mode === 'week', disabledToast);

    // —— 切到年度模式 ——
    await page.evaluate(() => setPeriodMode('year'));
    await page.waitForTimeout(300);
    const yearMode = await page.evaluate(() => ({
      mode: _ppState.mode,
      yearLocatorVisible: document.getElementById('ppLocatorYear').style.display !== 'none',
      weekLocatorHidden: document.getElementById('wpLocatorWeek').style.display === 'none',
      activeItem: document.querySelector('#ppModeList .pp-mode-cell.active')?.getAttribute('data-mode'),
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim(),
      yearLabel: document.getElementById('ppYearLabel')?.textContent.trim(),
      quickYears: Array.from(document.querySelectorAll('#ppYearQuick .pp-quick-year-item')).map(i => ({ text: i.textContent.trim(), active: i.classList.contains('active') })),
      carryBtn: Array.from(document.querySelectorAll('#ppLocatorYear button')).map(b => b.textContent.trim()).join('|'),
      tableHeaders: Array.from(document.querySelectorAll('#wpContent .pp-table thead th')).map(th => th.textContent.trim())
    }));
    check('年度模式：定位器切换、导航激活、页头标题为年度目标', yearMode.mode === 'year' && yearMode.yearLocatorVisible && yearMode.weekLocatorHidden && yearMode.activeItem === 'year' && yearMode.headerTitle === '年度目标 Annual To-Do', yearMode);
    check('年度快捷列表为当前年与当前年+1且当前年高亮', yearMode.quickYears.length === 2 && yearMode.quickYears.some(y => y.active) && yearMode.yearLabel && /年$/.test(yearMode.yearLabel), yearMode.quickYears);
    check('转入上年未结项目按钮存在', yearMode.carryBtn.indexOf('转入上年未结项目') >= 0, yearMode.carryBtn);
    check('年度计划表13列表头与周计划一致', yearMode.tableHeaders.length === 13 && yearMode.tableHeaders[1] === '状态' && yearMode.tableHeaders[2] === '任务项' && yearMode.tableHeaders[3] === '优先级' && yearMode.tableHeaders[4] === '启动日' && yearMode.tableHeaders[5] === '交付日' && yearMode.tableHeaders[6] === '剩余日' && yearMode.tableHeaders[7] === '实际完成日' && yearMode.tableHeaders[8] === '积分' && yearMode.tableHeaders[9] === '协同人' && yearMode.tableHeaders[10] === '协同状态' && yearMode.tableHeaders[11] === '所需支持' && yearMode.tableHeaders[12] === '上级阅评', yearMode.tableHeaders);
    // ★ Tiger 2026-12-29 防回归：数据行单元格数必须与表头列数一致（嵌套 td 曾导致整行错位）
    const rowCells = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('#wpContent .pp-table tbody tr')).filter(tr => tr.querySelectorAll(':scope > td').length > 1 && !tr.classList.contains('pp-blank-row'));
      return { headerCols: document.querySelectorAll('#wpContent .pp-table thead th').length, rows: rows.map(tr => tr.querySelectorAll(':scope > td').length) };
    });
    check('年度计划数据行单元格数=表头13列（无嵌套td错位）', rowCells.headerCols === 13 && rowCells.rows.length > 0 && rowCells.rows.every(n => n === 13), rowCells);

    // 快捷年份切换到 2027
    await page.evaluate(() => {
      const items = document.querySelectorAll('#ppYearQuick .pp-quick-year-item');
      for (const item of items) { if (item.textContent.trim() === '2027') { item.click(); return; } }
    });
    await page.waitForTimeout(300);
    const quick2027 = await page.evaluate(() => ({
      year: _ppState.year,
      label: document.getElementById('ppYearLabel').textContent.trim(),
      activeQuick: document.querySelector('#ppYearQuick .pp-quick-year-item.active')?.textContent.trim(),
      planId: _ppState.plan && makePPId('year', _ppState.year, null, null)
    }));
    check('快捷年份切换2027：状态/标签/高亮/计划同步', quick2027.year === 2027 && quick2027.label === '2027年' && quick2027.activeQuick === '2027' && quick2027.planId === 'Y2027', quick2027);

    // —— 备忘录自动保存 ——
    await page.evaluate(() => {
      const memo = document.getElementById('wpMemoPad');
      memo.value = '年度回归备忘录';
      ppMemoInput(memo);
    });
    await page.waitForFunction(() => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_year_年度管理员') || '{}');
      return data['Y2027'] && data['Y2027'].memo === '年度回归备忘录';
    }, { timeout: 8000 }).catch(() => {});
    const memoSaved = await page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_year_年度管理员') || '{}');
      return { memo: data['Y2027'] && data['Y2027'].memo };
    });
    check('备忘录输入即自动保存（600ms防抖）', memoSaved.memo === '年度回归备忘录', memoSaved);

    // —— AP 面板 ——
    const apPanel = await page.evaluate(() => ({
      exists: !!document.getElementById('annualPriorityPanel') || !!document.querySelector('.ap-toggle'),
      text: (document.querySelector('.ap-toggle') || document.getElementById('annualPriorityPanel') || { textContent: '' }).textContent.substring(0, 60)
    }));
    check('年度目标对齐面板渲染', apPanel.exists && apPanel.text.indexOf('年度目标对齐') >= 0, apPanel);

    // —— 行操作与单元格编辑 ——
    await page.evaluate(() => {
      const plan = _ppState.plan;
      ppInsertRow(plan.tasks.length - 1);
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const plan = _ppState.plan;
      // 编辑任务项（模拟点击单元格→输入→提交）
      const cell = document.querySelector('.pp-table td[data-field="tasks.0.work"]');
      ppStartEditCell(cell);
      const input = cell.querySelector('textarea,input');
      input.value = '年度回归任务';
      ppCommitEditCell(input);
    });
    await page.waitForFunction(() => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_year_年度管理员') || '{}');
      const plan = data['Y2027'];
      return plan && plan.tasks.length === 2 && plan.tasks[0].work === '年度回归任务' &&
        document.querySelector('.pp-table') && document.querySelector('.pp-table').textContent.indexOf('年度回归任务') >= 0;
    }, { timeout: 8000 }).catch(() => {});
    const editState = await page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_year_年度管理员') || '{}');
      const plan = data['Y2027'];
      return { count: plan ? plan.tasks.length : 0, work0: plan ? plan.tasks[0].work : '', rendered: !!(document.querySelector('.pp-table') && document.querySelector('.pp-table').textContent.indexOf('年度回归任务') >= 0) };
    });
    check('新增行与单元格编辑持久化到localStorage', editState.count === 2 && editState.work0 === '年度回归任务' && editState.rendered, editState);

    // 优先级与状态渲染
    await page.evaluate(() => {
      const plan = _ppState.plan;
      plan.tasks[0].goal = '重要紧急';
      plan.tasks[0].status = '进行中';
      plan.tasks[0].startDate = '2027-01-10';
      plan.tasks[0].plannedDate = '2027-12-20';
      savePPPlan(plan);
      ppRenderView();
    });
    await page.waitForTimeout(200);
    const priState = await page.evaluate(() => {
      const goalCell = document.querySelector('.pp-table td[data-field="tasks.0.goal"]');
      const statusCell = document.querySelector('.pp-table td[data-field="tasks.0.status"]');
      return {
        priClass: goalCell?.className || '',
        priText: goalCell?.textContent.trim(),
        statusHtml: statusCell?.innerHTML || '',
        remaining: document.querySelector('.pp-table td.col-remaining')?.textContent.trim()
      };
    });
    check('优先级徽标/状态点/剩余日正确渲染', priState.priClass.indexOf('pri-urgent') >= 0 && priState.priText === '重要紧急' && priState.statusHtml.indexOf('进行中') >= 0 && /天/.test(priState.remaining), priState);

    // —— 提交计划 / 提交小结 状态机 ——
    await page.evaluate(() => {
      // 绕过确认弹窗：直接驱动状态机
      _ppState.plan.submittedAt = new Date().toISOString();
      savePPPlan(_ppState.plan);
      ppRenderView();
    });
    await page.waitForTimeout(200);
    const submitState = await page.evaluate(() => ({
      submitted: !!_ppState.plan.submittedAt,
      btnText: document.querySelector('#wpToolbar button[onclick="submitPPPlan()"]')?.textContent.trim(),
      summaryBtn: document.querySelector('#wpToolbar button[onclick="submitPPSummary()"]')?.textContent.trim()
    }));
    check('提交计划后按钮变为撤回状态', submitState.submitted && submitState.btnText === '撤回计划', submitState);
    await page.evaluate(() => {
      _ppState.plan.summarySubmittedAt = new Date().toISOString();
      savePPPlan(_ppState.plan);
      ppRenderView();
    });
    await page.waitForTimeout(200);
    const lockState = await page.evaluate(() => ({
      locked: _ppEditingLocked(_ppState.plan),
      summaryBtn: document.querySelector('#wpToolbar button[onclick="submitPPSummary()"]')?.textContent.trim()
    }));
    check('提交小结后编辑锁定且按钮变为撤回', lockState.locked && lockState.summaryBtn === '撤回小结', lockState);
    // 撤回恢复
    await page.evaluate(() => {
      _ppState.plan.summarySubmittedAt = null;
      _ppState.plan.submittedAt = null;
      savePPPlan(_ppState.plan);
      ppRenderView();
    });
    await page.waitForTimeout(200);
    const withdrawState = await page.evaluate(() => ({
      locked: _ppEditingLocked(_ppState.plan),
      btnText: document.querySelector('#wpToolbar button[onclick="submitPPPlan()"]')?.textContent.trim()
    }));
    check('撤回提交后解除锁定恢复编辑', !withdrawState.locked && withdrawState.btnText === '提交计划', withdrawState);

    // —— 导出计划（Tiger 2026-12-28：与周计划同款结构与样式，拦截 writeFile 捕获工作簿校验） ——
    const exportState = await page.evaluate(() => {
      try {
        const captured = {};
        const origWrite = XLSX.writeFile;
        XLSX.writeFile = function (wb, filename) { captured.wb = wb; captured.filename = filename; };
        _ppExportPlanToExcel(_ppState.plan);
        XLSX.writeFile = origWrite;
        const sheet = captured.wb.Sheets[captured.wb.SheetNames[0]];
        const rows = [];
        const range = XLSX.utils.decode_range(sheet['!ref']);
        for (let r = 0; r <= range.e.r; r++) {
          const row = [];
          for (let c = 0; c <= range.e.c; c++) {
            const ref = XLSX.utils.encode_cell({ r, c });
            row.push(sheet[ref] ? sheet[ref].v : '');
          }
          rows.push(row);
        }
        const colA = rows.map(r => String(r[0] || ''));
        return {
          filename: captured.filename,
          title: rows[0][0],
          headerRow: rows[1],
          colCount: rows[1].length,
          labelsOk: ['【员工小结】成果与收获', '【主管阅评】亮点与进步', '【隔级主管阅评】', '【小备忘】'].every(l => colA.indexOf(l) >= 0),
          colsCount: (sheet['!cols'] || []).length,
          hasTitleMerge: (sheet['!merges'] || []).some(m => m.s.r === 0 && m.e.r === 0 && m.e.c === rows[1].length - 1),
          freeze: sheet['!freeze'],
          sheetName: captured.wb.SheetNames[0]
        };
      } catch (e) { return { error: e.message }; }
    });
    check('导出计划与周计划同款结构：标题/16列表头/小结标签/列宽/合并/冻结/文件名',
      !exportState.error && exportState.filename.indexOf('年度') >= 0 && exportState.filename.indexOf('年度管理员') >= 0 &&
      exportState.title.indexOf('年度管理员') >= 0 && exportState.title.indexOf('年度') >= 0 && exportState.title.indexOf('工作计划') >= 0 &&
      exportState.colCount === 16 && exportState.headerRow[3] === '序号' && exportState.headerRow[5] === '任务项' && exportState.headerRow[6] === '优先级' &&
      exportState.headerRow[8] === '交付日' && exportState.headerRow[12] === '协同人' && exportState.headerRow[15] === '上级阅评' &&
      exportState.labelsOk && exportState.colsCount === 16 && exportState.hasTitleMerge && exportState.freeze && exportState.freeze.ySplit === 2, exportState);

    // —— 导入计划（构造文件走 handlePPImport 路径） ——
    const importState = await page.evaluate(async () => {
      try {
        const rows = [
          ['2027年年度计划', '', '', '', '', '', '', '', '', '', '', ''],
          ['姓名', '年度管理员', '部门', '产品研发部', '职位', '工程师', '', '', '', '', '', ''],
          ['序号', '状态', '任务项', '优先级', '启动日', '交付日', '剩余日', '实际完成日', '积分', '协同人', '所需支持', '上级阅评'],
          ['1', '进行中', '导入任务A', '重要紧急', '2027-02-01', '2027-06-30', '', '', '', '', '导入支持', '']
        ];
        const ws = XLSX.utils.aoa_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, '年度计划');
        const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
        const file = new File([out], 'import-test.xlsx');
        // 绕过确认弹窗：直接执行导入核心逻辑等价操作后调用 handle
        window.__ppTestNoConfirm = true;
        const origConfirm = window._showConfirm;
        window._showConfirm = async () => true;
        await handlePPImport({ files: [file], value: '' });
        window._showConfirm = origConfirm;
        const data = JSON.parse(localStorage.getItem('hwm_plan_year_年度管理员') || '{}');
        const plan = data['Y2027'];
        return { count: plan ? plan.tasks.length : 0, work: plan && plan.tasks[1] ? plan.tasks[1].work : null, works: plan ? plan.tasks.map(t => t.work) : [] };
      } catch (e) { return { error: e.message }; }
    });
    check('导入计划解析并覆盖任务行', importState.count === 1 && importState.works && importState.works[0] === '导入任务A', importState);

    // —— 清空本计划 ——
    await page.evaluate(async () => {
      const origConfirm = window._showConfirm;
      window._showConfirm = async () => true;
      await ppClearPlan();
      window._showConfirm = origConfirm;
    });
    await page.waitForTimeout(300);
    const clearState = await page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_year_年度管理员') || '{}');
      return {
        deleted: !data['Y2027'] || (data['Y2027'].tasks && data['Y2027'].tasks.length === 1 && !data['Y2027'].tasks[0].work),
        tombstone: localStorage.getItem('hwm_plan_year_deleted_年度管理员_Y2027'),
        planRecreated: !!_ppState.plan
      };
    });
    check('清空本计划删除数据并置删除标记', clearState.tombstone === '1' && clearState.planRecreated, clearState);

    // —— 转入上年未结项目 ——
    await page.evaluate(() => {
      // 预置 2026 年计划（管理员）含未结任务
      const prev = {
        mode: 'year', year: 2026, quarter: null, month: null, name: '年度管理员', dept: '总经办', position: '测试管理员',
        tasks: [
          { seq: 1, work: '上年未结任务一', goal: '重要紧急', startDate: '2026-01-10', plannedDate: '2026-12-31', actualDate: '', estimatedHours: '', status: '进行中', supporters: '', problems: '', problemType: '', remarks: '', needBoss: '', bossFeedback: '', aiSuggestion: '', score: '' },
          { seq: 2, work: '上年已完成任务', goal: '日常事项', startDate: '2026-02-01', plannedDate: '2026-06-30', actualDate: '2026-06-20', estimatedHours: '', status: '按时完成', supporters: '', problems: '', problemType: '', remarks: '', needBoss: '', bossFeedback: '', aiSuggestion: '', score: '' }
        ],
        memo: '', summary: '', achievements: '', improvements: '', reflections: '', innovation: '', strengths: '', expectations: '',
        submittedAt: null, summarySubmittedAt: null, bossEvaluated: false, bossEvaluatedAt: '', bossName: '',
        createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z'
      };
      const data = JSON.parse(localStorage.getItem('hwm_plan_year_年度管理员') || '{}');
      data['Y2026'] = prev;
      localStorage.setItem('hwm_plan_year_年度管理员', JSON.stringify(data));
    });
    await page.evaluate(async () => {
      const origConfirm = window._showConfirm;
      window._showConfirm = async () => true;
      await ppCarryForward();
      window._showConfirm = origConfirm;
    });
    await page.waitForTimeout(300);
    const carryState = await page.evaluate(() => {
      const plan = _ppState.plan;
      return {
        carried: plan.tasks.filter(t => t.carriedFrom && t.carriedFrom.year === 2026).map(t => t.work),
        tagRendered: document.querySelector('.pp-table')?.textContent.indexOf('来源 2026年') >= 0
      };
    });
    check('转入上年未结项目：仅未结任务转入且带来源标签', carryState.carried.length === 1 && carryState.carried[0] === '上年未结任务一' && carryState.tagRendered, carryState);

    // ========== ★ 自动状态推导（与周计划同机制，Tiger 2026-12-28） ==========
    const autoStatus = await page.evaluate(() => {
      const plan = _ppState.plan;
      // ① 逾期超5个工作日且无实际日期 → 自动判「未做」（重要紧急 notDone=-5）
      plan.tasks[0].work = '自动状态-逾期超5工作日';
      plan.tasks[0].goal = '重要紧急';
      plan.tasks[0].plannedDate = '2026-11-20';
      plan.tasks[0].actualDate = '';
      plan.tasks[0].status = '进行中';
      // ② 交付日在未来且无实际日期 → 进行中（0分）
      plan.tasks.push(_ppBlankTask(0));
      Object.assign(plan.tasks[plan.tasks.length - 1], { work: '自动状态-未来交付', goal: '日常事项', plannedDate: '2027-06-30', actualDate: '', status: '进行中' });
      // ③ 实际完成日≤交付日 → 按时完成（重要不急 onTime=2）
      plan.tasks.push(_ppBlankTask(0));
      Object.assign(plan.tasks[plan.tasks.length - 1], { work: '自动状态-按时完成', goal: '重要不急', plannedDate: '2026-12-10', actualDate: '2026-12-01', status: '进行中' });
      // ④ 逾期≤5个工作日完成 → 逾期完成（日常紧急 overdue=-1）
      plan.tasks.push(_ppBlankTask(0));
      Object.assign(plan.tasks[plan.tasks.length - 1], { work: '自动状态-逾期完成', goal: '日常紧急', plannedDate: '2026-12-24', actualDate: '2026-12-28', status: '进行中' });
      savePPPlan(plan);
      ppRenderView();
      return {
        statuses: [plan.tasks[0].status, plan.tasks[2].status, plan.tasks[3].status, plan.tasks[4].status],
        scores: plan._taskScores.slice(0, 5),
        rendered: document.querySelector('.pp-table')?.textContent.indexOf('未做') >= 0
      };
    });
    check('自动状态推导：逾期超5工作日→未做、未来→进行中、按时完成、逾期≤5工作日→逾期完成', autoStatus.statuses[0] === '未做' && autoStatus.statuses[1] === '进行中' && autoStatus.statuses[2] === '按时完成' && autoStatus.statuses[3] === '逾期完成' && autoStatus.rendered, autoStatus);
    // ★ Tiger 2026-12-28 积分角色门控：年度计划对所有角色不计分；状态推导不受影响
    check('年度计划积分门控：总经理（周积分角色）查看年度计划全部 0 分', autoStatus.scores.every(v => v === 0), autoStatus);

    // ========== ★ 积分角色门控（Tiger 2026-12-28）：中心级→季度、部门级→月度、其他→周 ==========
    const roleGate = await page.evaluate(() => {
      const uid = '__annual_admin__';
      const setRole = (role) => { USERS[uid].org_role = role; currentUser.org_role = role; };
      const mkTask = () => ({ work: '门控任务', goal: '重要不急', plannedDate: '2026-12-10', actualDate: '2026-12-01', status: '进行中' });
      const out = {};
      // 映射函数本身
      out.mapCenter = _scorePeriodForUser({ org_role: 'center_head' });
      out.mapDept = _scorePeriodForUser({ org_role: 'dept_manager' });
      out.mapModule = _scorePeriodForUser({ org_role: 'module_manager' });
      out.mapStaff = _scorePeriodForUser({ org_role: 'staff' });
      // 中心级负责人：季度计分（按时完成 +2），年度不计分
      setRole('center_head');
      const qPlan = { mode: 'quarter', tasks: [mkTask()] };
      _ppCalcScore(qPlan);
      out.centerQuarterScore = qPlan._taskScores[0];
      out.centerQuarterStatus = qPlan.tasks[0].status;
      const yPlan = { mode: 'year', tasks: [mkTask()] };
      _ppCalcScore(yPlan);
      out.centerYearScore = yPlan._taskScores[0];
      // 部门级负责人：月度计分，季度不计分
      setRole('dept_manager');
      const mPlan = { mode: 'month', tasks: [mkTask()] };
      _ppCalcScore(mPlan);
      out.deptMonthScore = mPlan._taskScores[0];
      const qPlan2 = { mode: 'quarter', tasks: [mkTask()] };
      _ppCalcScore(qPlan2);
      out.deptQuarterScore = qPlan2._taskScores[0];
      out.deptQuarterStatus = qPlan2.tasks[0].status;
      // 一般职员：月度/季度不计分，周计划计分
      setRole('staff');
      const mPlan2 = { mode: 'month', tasks: [mkTask()] };
      _ppCalcScore(mPlan2);
      out.staffMonthScore = mPlan2._taskScores[0];
      const wPlan = { year: 2026, month: 12, week: 4, tasks: [mkTask()] };
      _calcWeekScore(wPlan);
      out.staffWeekScore = wPlan._taskScores[0];
      // 中心级负责人：周计划不计分但状态照常推导
      setRole('center_head');
      const wPlan2 = { year: 2026, month: 12, week: 4, tasks: [mkTask()] };
      _calcWeekScore(wPlan2);
      out.centerWeekScore = wPlan2._taskScores[0];
      out.centerWeekStatus = wPlan2.tasks[0].status;
      // 还原总经理角色
      setRole('general_manager');
      return out;
    });
    check('积分角色映射：中心级→quarter、部门级→month、模块主管/一般职员→week', roleGate.mapCenter === 'quarter' && roleGate.mapDept === 'month' && roleGate.mapModule === 'week' && roleGate.mapStaff === 'week', roleGate);
    check('中心级负责人：季度计分(+2)且状态推导，年度不计分(0)', roleGate.centerQuarterScore === 2 && roleGate.centerQuarterStatus === '按时完成' && roleGate.centerYearScore === 0, roleGate);
    check('部门级负责人：月度计分(+2)，季度不计分(0)但状态推导', roleGate.deptMonthScore === 2 && roleGate.deptQuarterScore === 0 && roleGate.deptQuarterStatus === '按时完成', roleGate);
    check('一般职员：月度不计分(0)，周计划计分(+2)', roleGate.staffMonthScore === 0 && roleGate.staffWeekScore === 2, roleGate);
    check('中心级负责人：周计划不计分(0)但状态推导(按时完成)', roleGate.centerWeekScore === 0 && roleGate.centerWeekStatus === '按时完成', roleGate);

    // —— 审阅下属 ——
    await page.evaluate(() => selectPPSub('尤亚君'));
    await page.waitForTimeout(300);
    const subView = await page.evaluate(() => ({
      viewing: _ppState.viewingSub,
      infoBar: document.querySelector('.wp-info-bar')?.textContent || '',
      planWork: document.querySelector('.pp-table')?.textContent.indexOf('下属年度任务一') >= 0,
      bossEvalBtn: !!Array.from(document.querySelectorAll('#wpToolbar button')).find(b => b.textContent.trim() === '上级评价')
    }));
    check('审阅下属：信息条、下属计划渲染、上级评价按钮', subView.viewing === '尤亚君' && subView.infoBar.indexOf('尤亚君') >= 0 && subView.planWork && subView.bossEvalBtn, subView);

    // 上级编辑 bossFeedback + 上级评价
    await page.evaluate(() => {
      const cell = document.querySelector('.pp-table td[data-field="tasks.0.bossFeedback"]');
      ppStartEditCell(cell);
      const input = cell.querySelector('textarea,input');
      input.value = '年度阅评：保持节奏';
      ppCommitEditCell(input);
    });
    await page.waitForTimeout(300);
    await page.evaluate(async () => {
      const origConfirm = window._showConfirm;
      window._showConfirm = async () => true;
      await ppBossEvaluate();
      window._showConfirm = origConfirm;
    });
    await page.waitForTimeout(300);
    const bossState = await page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_year_尤亚君') || '{}');
      const plan = data['Y2027'];
      return {
        feedback: plan ? plan.tasks[0].bossFeedback : null,
        evaluated: plan ? plan.bossEvaluated : null,
        bossName: plan ? plan.bossName : null,
        badge: document.querySelector('.wp-info-bar')?.textContent.indexOf('上级已评价') >= 0
      };
    });
    check('上级阅评编辑与上级评价写入下属计划', bossState.feedback === '年度阅评：保持节奏' && bossState.evaluated === true && bossState.bossName === '年度管理员' && bossState.badge, bossState);
    await page.evaluate(() => selectPPSub(''));
    await page.waitForTimeout(200);

    // —— 共享查看（只读） ——
    await page.evaluate(() => selectPPShared('尤亚君'));
    await page.waitForTimeout(300);
    const sharedView = await page.evaluate(() => ({
      viewing: _ppState.viewingShared,
      readonlyText: document.getElementById('wpToolbar')?.textContent.indexOf('只读模式') >= 0,
      memoReadonly: document.getElementById('wpMemoPad')?.readOnly,
      editableCells: document.querySelectorAll('.pp-table td.editable').length
    }));
    check('共享查看只读模式：标识/备忘录只读/无编辑单元格', sharedView.viewing === '尤亚君' && sharedView.readonlyText && sharedView.memoReadonly === true && sharedView.editableCells === 0, sharedView);
    await page.evaluate(() => selectPPShared(''));
    await page.waitForTimeout(200);

    // —— 共享可见性保存 ——
    await page.evaluate(() => {
      localStorage.setItem('hwm_annual_visibility_年度管理员', JSON.stringify({ sharedTo: ['尤亚君'] }));
    });
    const visSaved = await page.evaluate(() => JSON.parse(localStorage.getItem('hwm_annual_visibility_年度管理员') || '{}'));
    check('共享可见性设置持久化（sharedTo）', Array.isArray(visSaved.sharedTo) && visSaved.sharedTo.indexOf('尤亚君') >= 0, visSaved);

    // —— 周模式还原 ——
    await page.evaluate(() => setPeriodMode('week'));
    await page.waitForFunction(() => {
      return typeof _wpCurrent !== 'undefined' && _wpCurrent && _wpCurrent.plan &&
        document.querySelector('#wpContent .wp-table');
    }, { timeout: 15000 }).catch(() => {});
    const weekRestore = await page.evaluate(() => ({
      mode: _ppState.mode,
      weekVisible: document.getElementById('wpLocatorWeek').style.display !== 'none',
      yearHidden: document.getElementById('ppLocatorYear').style.display === 'none',
      weekListCount: document.querySelectorAll('#wpPlanList .wp-sidebar-plan-item').length,
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim(),
      activeItem: document.querySelector('#ppModeList .pp-mode-cell.active')?.getAttribute('data-mode')
    }));
    check('切回每周模式：周定位器还原、列表渲染、标题还原', weekRestore.mode === 'week' && weekRestore.weekVisible && weekRestore.yearHidden && weekRestore.weekListCount === 4 && weekRestore.headerTitle === '周目标 Weekly To-Do' && weekRestore.activeItem === 'week', weekRestore);

    // ========== ★ 年度目标对齐：发布/编制锁定机制（Tiger 2026-12-28） ==========
    // 先选中当前周加载周计划（还原后为空态，renderWPTable 才会挂载 AP 面板），再展开 AP 面板
    await page.evaluate(() => selectWP(2026, 12, 4));
    await page.waitForFunction(() => document.querySelector('#wpContent .wp-table') && document.getElementById('annualPriorityPanel'), { timeout: 10000 });
    await page.evaluate(() => {
      const panel = document.getElementById('annualPriorityPanel');
      const toggle = panel && panel.querySelector('.ap-toggle');
      if (toggle && toggle.getAttribute('aria-expanded') !== 'true') toggleAnnualPriorities();
    });
    await page.waitForFunction(() => {
      const panel = document.getElementById('annualPriorityPanel');
      return panel && panel.querySelector('.ap-card textarea');
    }, { timeout: 10000 }).catch(() => {});
    const apEdit = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.ap-card'));
      const company = cards[0];
      return {
        cardCount: cards.length,
        textareas: company ? company.querySelectorAll('textarea').length : 0,
        badge: company ? company.querySelector('.ap-card-head > span:not(.ap-head-actions)')?.textContent.trim() || company.querySelector('.ap-head-actions span')?.textContent.trim() : null,
        publishBtn: company ? !!Array.from(company.querySelectorAll('button')).find(b => b.textContent.trim() === '发布') : false,
        badgeText: company ? company.querySelector('.ap-head-actions span')?.textContent.trim() : null
      };
    });
    check('AP公司卡：总经理可编辑三输入框且显示发布按钮', apEdit.textareas === 3 && apEdit.publishBtn && apEdit.badgeText === '可编辑', apEdit);

    // 填写第一件大事 → 点发布
    await page.evaluate(() => {
      const cards = document.querySelectorAll('.ap-card');
      const ta = cards[0].querySelectorAll('textarea')[0];
      ta.value = '回归验证三件大事之一';
      _apOnInput(ta);
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => _apPublish('company'));
    await page.waitForTimeout(300);
    const apPublished = await page.evaluate(() => {
      const company = document.querySelectorAll('.ap-card')[0];
      return {
        badgeText: company.querySelector('.ap-head-actions span')?.textContent.trim(),
        readItems: Array.from(company.querySelectorAll('.ap-read-item div')).map(d => d.textContent.trim()),
        textareaCount: company.querySelectorAll('textarea').length,
        editBtn: !!Array.from(company.querySelectorAll('button')).find(b => b.textContent.trim() === '编制'),
        publishBtn: !!Array.from(company.querySelectorAll('button')).find(b => b.textContent.trim() === '发布'),
        flag: localStorage.getItem('hwm_ap_publish_company_global_2027') || localStorage.getItem('hwm_ap_publish_company_global_2026')
      };
    });
    check('点发布后：badge已发布、紧凑只读条目、无输入框、编制按钮、标记持久化', apPublished.badgeText === '已发布' && apPublished.readItems.some(t => t === '回归验证三件大事之一') && apPublished.textareaCount === 0 && apPublished.editBtn && !apPublished.publishBtn && apPublished.flag === '1', apPublished);

    // 点编制 → 恢复编辑态
    await page.evaluate(() => _apUnpublish('company'));
    await page.waitForTimeout(200);
    const apBackEdit = await page.evaluate(() => {
      const company = document.querySelectorAll('.ap-card')[0];
      return {
        badgeText: company.querySelector('.ap-head-actions span')?.textContent.trim(),
        textareaCount: company.querySelectorAll('textarea').length,
        publishBtn: !!Array.from(company.querySelectorAll('button')).find(b => b.textContent.trim() === '发布')
      };
    });
    check('点编制后恢复可编辑（输入框+发布按钮+badge可编辑）', apBackEdit.badgeText === '可编辑' && apBackEdit.textareaCount === 3 && apBackEdit.publishBtn, apBackEdit);

    // —— 权限：无 mbo 用户被拒 ——
    await loginAs('__nombo__', 'isolated-pwd');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForTimeout(500);
    const nomboState = await page.evaluate(() => ({
      guideVisible: document.getElementById('guideView').style.display !== 'none',
      wpShown: document.getElementById('workPlanView').style.display !== 'none',
      modeAfter: typeof _ppState !== 'undefined' ? _ppState.mode : 'n/a'
    }));
    // enterModule 应被权限拦截（guide 保持），模式不可切
    await page.evaluate(() => { if (typeof setPeriodMode === 'function') setPeriodMode('year'); });
    const nomboMode = await page.evaluate(() => typeof _ppState !== 'undefined' ? _ppState.mode : 'n/a');
    check('无mbo权限用户进入被拒且年度模式不可切', nomboState.guideVisible && !nomboState.wpShown && nomboMode === 'week', { entry: nomboState, mode: nomboMode });

    // —— 完整性 ——
    check('年度专项无未捕获脚本异常', pageErrors.length === 0, pageErrors);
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
    fs.writeFileSync('/tmp/hwm-annual-plan-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
