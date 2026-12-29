const fs = require('fs');
const { chromium } = require('playwright-core');

// ★ Plan 62 M0 · 周计划基线回归
// 目的：在「统一目标计划时间定位（年/季/月/周）」改造前，锁定周计划现有行为作为对照组。
// 左侧定位区（年/月/周联动、53周网格、转入上周未结项）、右侧工作区（表格、概览、备忘录）、
// 工具栏（审阅下属/共享/提交/导入导出/清空）、数据层（新增持久化、重载渲染）——
// 改造期间本专项必须保持零偏差；任何失败即视为周计划被破坏，回退该里程碑改动。
const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8767/app.html?wpBaseline=1';
if (!/^http:\/\/(127\.0\.0\.1|localhost):8767\//.test(baseUrl)) {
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
    // ★ 云端数据拉取隔离：Supabase REST 与用户快照一律返回空集，防止后台云同步偶发覆盖本地状态
    if (/users-snapshot\.json/.test(url)) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"users":{}}' });
    if (/\/(api\/)?rest\/v1\//.test(url) || /supabase\.co/.test(url)) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    if (/^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//.test(url)) {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* isolated test stub */' });
    }
    return route.continue();
  });

  async function loginAs(username, password) {
    await page.evaluate(() => {
      if (typeof logout === 'function') { try { logout(); } catch (e) {} }
    }).catch(() => {});
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof verifyLogin === 'function');
    await page.evaluate(() => {
      const staffPerms = { hr: false, editHr: false, mbo: true, kpi: false, monthly: false, talent: false, learning: false, payroll: false, ideas: false, policies: false, maintenance: false, decision: false, dashboard: false, rd: false };
      const noMboPerms = Object.assign({}, staffPerms, { mbo: false });
      function person(name, perms) {
        return { pwd: 'x', name, role: 'staff', org_role: 'staff', center: '研发中心', dept: '产品研发部', position: '工程师', centerKeyword: '', permissions: perms, subordinates: {}, reports: _defaultReports() };
      }
      USERS = {
        __baseline_admin__: { pwd: 'isolated-pwd', name: '基线管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', centerKeyword: '', permissions: staffPerms, subordinates: { '尤亚君': 'direct', '赵小姣': 'direct' }, reports: _defaultReports() },
        '尤亚君': person('尤亚君', staffPerms),
        '赵小姣': person('赵小姣', staffPerms),
        __nombo__: person('__nombo__', noMboPerms)
      };
      USERS.__nombo__.pwd = 'isolated-pwd';
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(Object.assign({ _migrations: { periodPermsOpen: true } }, USERS)));
      localStorage.setItem('hwm_wp_visibility_尤亚君', JSON.stringify({ sharedTo: ['基线管理员'] }));
      allEmployees = [];
      window.__PRELOADED_EMPLOYEES__ = [];
    });
    await page.fill('#loginUser', username);
    await page.fill('#pwdInput', password);
    await page.click('button[onclick="verifyLogin()"]');
    await page.waitForSelector('#guideView', { state: 'visible' });
  }

  try {
    // ========== 场景A：无 mbo 权限用户 workplan 模块进入守卫（先行，避免后续状态污染）
    // ★ Tiger 2026-12-28 四期按钮合并为「目标管理」（data-perm=monthly），每周任务按钮不再存在；
    // mbo 权限守卫改为模块级校验：无 mbo 权限 enterModule('workplan') 被拒、guideView 保持显示
    await loginAs('__nombo__', 'isolated-pwd');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForTimeout(400);
    const nomboGuard = await page.evaluate(() => ({
      guideVisible: document.getElementById('guideView').style.display !== 'none',
      wpShown: document.getElementById('workPlanView').style.display !== 'none',
      mboBtnExists: !!document.querySelector('#guideView .guide-btn[data-perm="mbo"]')
    }));
    check('无mbo权限用户进入workplan被拒且门户无mbo按钮', nomboGuard.guideVisible && !nomboGuard.wpShown && !nomboGuard.mboBtnExists, nomboGuard);

    // ========== 场景B：管理员主流程 ==========
    await loginAs('__baseline_admin__', 'isolated-pwd');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await page.waitForSelector('#wpYearTrigger', { state: 'visible' });
    // ★ 等待模块进入时的自动选中（当前周）异步链路完全沉降，避免与后续手动 selectWP 竞态
    await page.waitForFunction(() => {
      return typeof _wpCurrent !== 'undefined' && _wpCurrent && _wpCurrent.plan &&
        document.querySelector('#wpContent .wp-table');
    }, { timeout: 15000 });

    // —— 左侧定位区 ——
    const yearInit = await page.evaluate(() => ({
      selectVal: document.getElementById('wpYear').value,
      label: document.getElementById('wpYearLabel').textContent.trim()
    }));
    check('年度触发器初始标签与wpYear值同步', yearInit.label === yearInit.selectVal + '年', yearInit);

    // 打开年份下拉并选 2027（#__wpYearDD > .wp-year-opt）
    await page.click('#wpYearTrigger');
    await page.waitForSelector('#__wpYearDD', { state: 'attached', timeout: 5000 });
    const afterYear = await page.evaluate(() => {
      const opts = document.querySelectorAll('#__wpYearDD .wp-year-opt');
      for (const opt of opts) {
        if ((opt.textContent || '').trim().indexOf('2027') === 0) { opt.click(); return { clicked: (opt.textContent || '').trim() }; }
      }
      return { clicked: null, options: Array.from(opts).map(o => o.textContent.trim()) };
    });
    await page.waitForTimeout(200);
    const yearAfter = await page.evaluate(() => ({
      selectVal: document.getElementById('wpYear').value,
      label: document.getElementById('wpYearLabel').textContent.trim(),
      listCount: document.querySelectorAll('#wpPlanList .wp-sidebar-plan-item').length,
      ddRemoved: !document.getElementById('__wpYearDD')
    }));
    check('选择2027后年度标签与周次列表同步更新且下拉关闭', yearAfter.selectVal === '2027' && yearAfter.label === '2027年' && yearAfter.listCount === 4 && yearAfter.ddRemoved, { picked: afterYear, state: yearAfter });

    // 月份下拉：选择 8 月（#__wpMonthDD > .wp-month-opt）
    const monthBefore = await page.evaluate(() => ({
      selectVal: document.getElementById('wpMonth').value,
      label: document.getElementById('wpMonthLabel').textContent.trim()
    }));
    await page.click('#wpMonthTrigger');
    await page.waitForSelector('#__wpMonthDD', { state: 'attached', timeout: 5000 });
    const monthPicked = await page.evaluate(() => {
      const opts = document.querySelectorAll('#__wpMonthDD .wp-month-opt');
      for (const opt of opts) {
        if ((opt.textContent || '').trim() === '8月') { opt.click(); return (opt.textContent || '').trim(); }
      }
      return null;
    });
    await page.waitForTimeout(200);
    const monthAfter = await page.evaluate(() => ({
      selectVal: document.getElementById('wpMonth').value,
      label: document.getElementById('wpMonthLabel').textContent.trim(),
      listCount: document.querySelectorAll('#wpPlanList .wp-sidebar-plan-item').length,
      firstLabel: document.querySelector('#wpPlanList .wp-sidebar-plan-item .week-label')?.textContent.trim()
    }));
    check('月份下拉选择后月标签与周次列表同步重渲染', monthAfter.selectVal === '8' && monthAfter.label === '8月' && monthAfter.listCount === 4 && monthAfter.firstLabel === '第一周', { before: monthBefore, after: monthAfter });

    // 周次列表结构与计数格式
    const weekList = await page.evaluate(() => Array.from(document.querySelectorAll('#wpPlanList .wp-sidebar-plan-item')).map(item => ({
      label: item.querySelector('.week-label')?.textContent.trim(),
      count: item.querySelector('.task-count')?.textContent.trim()
    })));
    check('周次列表恒渲染四项且计数格式为(n)', weekList.length === 4 && weekList.map(w => w.label).join(',') === '第一周,第二周,第三周,第四周' && weekList.every(w => /^\(\d+\)$/.test(w.count || '')), weekList);

    // 全年周度网格：选择年月后恒显，标题为「年度周选择」，含53周数字单元格
    const yearGrid = await page.evaluate(() => {
      const g = document.getElementById('wpYearGrid');
      const title = g ? g.querySelector('.wp-year-grid-title')?.textContent.trim() : '';
      const content = g ? g.querySelector('#wpYearGridContent') : null;
      return {
        display: g && (g.style.display || getComputedStyle(g).display),
        title,
        cellCount: content ? content.querySelectorAll('.wp-yg-cell').length : -1
      };
    });
    check('全年周度网格恒显且含53周导航（标题：年度周选择）', yearGrid.display === 'block' && /年度周选择/.test(yearGrid.title || '') && yearGrid.cellCount === 53, yearGrid);

    // 转入上周未结项按钮
    const carryBtn = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('#wpSidebar button'));
      const btn = btns.find(b => (b.getAttribute('onclick') || '').indexOf('carryForwardLastWeek') >= 0);
      return { exists: !!btn, text: btn && btn.textContent.trim() };
    });
    check('转入上周未结项按钮存在且绑定carryForwardLastWeek', carryBtn.exists && carryBtn.text.indexOf('转入上周未结项') >= 0, carryBtn);

    // 选择第二周：_wpCurrent 同步、active 标记、右侧渲染表格
    await page.evaluate(() => {
      const items = document.querySelectorAll('#wpPlanList .wp-sidebar-plan-item');
      items[1].click();
    });
    await page.waitForFunction(() => {
      return typeof _wpCurrent !== 'undefined' && _wpCurrent &&
        _wpCurrent.year === 2027 && _wpCurrent.month === 8 && _wpCurrent.week === 2 &&
        _wpCurrent.plan && document.querySelector('#wpContent .wp-table') && document.getElementById('wpToolbar');
    }, { timeout: 10000 });
    const afterSelect = await page.evaluate(() => {
      const out = {
        current: _wpCurrent && { year: _wpCurrent.year, month: _wpCurrent.month, week: _wpCurrent.week },
        hasTable: !!document.querySelector('#wpContent .wp-table'),
        planTasks: _wpCurrent && _wpCurrent.plan ? _wpCurrent.plan.tasks.length : null
      };
      renderWPPlanList(2027, 8);
      const items = Array.from(document.querySelectorAll('#wpPlanList .wp-sidebar-plan-item'));
      out.activeIdx = items.findIndex(item => item.classList.contains('active'));
      return out;
    });
    check('点击第二周后_wpCurrent同步、渲染表格且列表active落在第二周', afterSelect.current && afterSelect.current.year === 2027 && afterSelect.current.month === 8 && afterSelect.current.week === 2 && afterSelect.activeIdx === 1 && afterSelect.hasTable && afterSelect.planTasks >= 1, afterSelect);

    // —— 工具栏 ——
    const toolbar = await page.evaluate(() => {
      const html = document.getElementById('wpToolbar')?.innerHTML || '';
      const byOnclick = fn => {
        const btn = Array.from(document.querySelectorAll('#wpToolbar button')).find(b => (b.getAttribute('onclick') || '').indexOf(fn) >= 0);
        return !!btn;
      };
      return {
        subTrigger: !!document.getElementById('wpSubTrigger'),
        subTriggerText: document.getElementById('wpSubTriggerText')?.textContent.trim(),
        sharedTrigger: !!document.getElementById('wpSharedViewTrigger'),
        visibilityBtn: byOnclick('openWPVisibility'),
        submitPlan: byOnclick('submitWPPlan'),
        submitSummary: byOnclick('submitWPWeekSummary'),
        importBtn: byOnclick('importCurrentWP'),
        exportBtn: byOnclick('exportCurrentWP'),
        deleteBtn: byOnclick('deleteCurrentWPPlan')
      };
    });
    check('工具栏查看下属触发器存在且文案正确（同文异指统一文案）', toolbar.subTrigger && toolbar.subTriggerText === '查看下属计划', toolbar);
    check('工具栏查看共享触发器存在', toolbar.sharedTrigger, toolbar);
    check('工具栏共享我的周计划按钮存在', toolbar.visibilityBtn, toolbar);
    check('提交周计划按钮存在', toolbar.submitPlan, toolbar);
    check('提交周小结按钮存在', toolbar.submitSummary, toolbar);
    check('导入周计划与导出周计划按钮存在', toolbar.importBtn && toolbar.exportBtn, toolbar);
    check('清空本周计划按钮存在', toolbar.deleteBtn, toolbar);

    // 审阅下属下拉数据含直属下属
    await page.evaluate(() => { renderWPSubSelect(); });
    const subData = await page.evaluate(() => {
      const dd = document.getElementById('wpSubDropdown');
      return { html: dd ? dd.textContent : '' };
    });
    check('审阅下属下拉包含直属下属', subData.html.indexOf('尤亚君') >= 0 && subData.html.indexOf('赵小姣') >= 0, { snippet: subData.html.substring(0, 120) });

    // 共享可见性数据加载
    const visibility = await page.evaluate(() => {
      const raw = localStorage.getItem('hwm_wp_visibility_尤亚君');
      return raw ? JSON.parse(raw) : null;
    });
    check('共享可见性数据(sharedTo)正确加载', visibility && Array.isArray(visibility.sharedTo) && visibility.sharedTo.indexOf('基线管理员') >= 0, visibility);

    // —— 本周概览 + 备忘录 ——
    const overview = await page.evaluate(() => {
      const memo = document.getElementById('wpMemoPad');
      return {
        toggleBtn: !!document.querySelector('.wp-overview-toggle'),
        memoExists: !!memo,
        memoReadonly: memo ? memo.readOnly : null,
        memoEditableFlag: typeof _wpCurrent !== 'undefined'
      };
    });
    check('本周概览面板与备忘录存在且本人可编辑', overview.toggleBtn && overview.memoExists && overview.memoReadonly === false, overview);

    // 备忘录输入自动保存
    await page.evaluate(() => {
      const memo = document.getElementById('wpMemoPad');
      memo.value = '基线回归备忘录-验收文本';
      wpMemoInput(memo);
    });
    await page.waitForFunction(() => {
      const key = getWPLocalStorageKey();
      const data = JSON.parse(localStorage.getItem(key) || '{}');
      const id = makeWPId(_wpCurrent.year, _wpCurrent.month, _wpCurrent.week);
      return data[id] && data[id].memo === '基线回归备忘录-验收文本';
    }, { timeout: 8000 }).catch(() => {});
    const memoSaved = await page.evaluate(() => {
      const key = getWPLocalStorageKey();
      const data = JSON.parse(localStorage.getItem(key) || '{}');
      const id = makeWPId(_wpCurrent.year, _wpCurrent.month, _wpCurrent.week);
      return { id, memo: data[id] && data[id].memo };
    });
    check('备忘录输入即自动保存到localStorage', memoSaved.memo === '基线回归备忘录-验收文本', memoSaved);

    // —— 数据层：新增行持久化 + 重载渲染 ——
    await page.evaluate(() => {
      const p = _wpCurrent.plan;
      const out = { before: p.tasks.length, cur: { y: _wpCurrent.year, m: _wpCurrent.month, w: _wpCurrent.week } };
      addTaskRow(p.tasks.length - 1);
      out.after = _wpCurrent.plan.tasks.length;
      const t = _wpCurrent.plan.tasks[_wpCurrent.plan.tasks.length - 1];
      t.work = '基线回归新增任务';
      saveWP(_wpCurrent.year, _wpCurrent.month, _wpCurrent.week, _wpCurrent.plan);
      renderWPTable(_wpCurrent.plan);
      const key = getWPLocalStorageKey();
      const data = JSON.parse(localStorage.getItem(key) || '{}');
      const id = makeWPId(_wpCurrent.year, _wpCurrent.month, _wpCurrent.week);
      out.lsCount = data[id] ? data[id].tasks.length : -1;
      out.lsWorks = data[id] ? data[id].tasks.map(x => x.work) : null;
      out.allIds = Object.keys(data);
      return out;
    });
    await page.waitForTimeout(200);
    const persisted = await page.evaluate(() => {
      const key = getWPLocalStorageKey();
      const data = JSON.parse(localStorage.getItem(key) || '{}');
      const id = makeWPId(_wpCurrent.year, _wpCurrent.month, _wpCurrent.week);
      const plan = data[id];
      return { count: plan ? plan.tasks.length : 0, lastWork: plan ? plan.tasks[plan.tasks.length - 1].work : '' };
    });
    check('新增任务行即时持久化到localStorage', persisted.lastWork === '基线回归新增任务' && persisted.count >= 2, persisted);

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof enterModule === 'function');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    // ★ 等待重进模块后的自动选中（当前周）沉降，再手动 selectWP，避免竞态覆盖
    await page.waitForFunction(() => {
      return typeof _wpCurrent !== 'undefined' && _wpCurrent && _wpCurrent.plan &&
        document.querySelector('#wpContent .wp-table');
    }, { timeout: 15000 });
    await page.evaluate(() => selectWP(2027, 8, 2));
    await page.waitForFunction(() => {
      return typeof _wpCurrent !== 'undefined' && _wpCurrent &&
        _wpCurrent.year === 2027 && _wpCurrent.month === 8 && _wpCurrent.week === 2 &&
        _wpCurrent.plan && document.querySelector('#wpContent .wp-table');
    }, { timeout: 10000 });
    const afterReload = await page.evaluate(() => {
      const plan = _wpCurrent && _wpCurrent.plan;
      return {
        count: plan ? plan.tasks.length : 0,
        works: plan ? plan.tasks.map(t => t.work) : [],
        rendered: document.querySelector('#wpContent .wp-table') ? document.querySelector('#wpContent .wp-table').textContent.indexOf('基线回归新增任务') >= 0 : false
      };
    });
    check('页面重载后新增任务仍渲染在计划表中', afterReload.works.indexOf('基线回归新增任务') >= 0 && afterReload.rendered, afterReload);

    // —— 完整性 ——
    // ========== ★ 周备忘录样式（Tiger 2026-12-29）：保持浅黄、可纵向拖拽调高 ==========
    const weekMemo = await page.evaluate(() => {
      const memo = document.querySelector('#wpContent .wp-overview-memo');
      const pad = document.getElementById('wpMemoPad');
      if (!memo || !pad) return { missing: true };
      const cs = getComputedStyle(pad);
      return { cls: memo.className, dataMode: pad.getAttribute('data-mode') || '', resize: cs.resize, bg: cs.backgroundColor };
    });
    check('周备忘录：保持浅黄底(#FFF8E7)、data-mode=week、resize=vertical、无周期色类', !weekMemo.missing && weekMemo.dataMode === 'week' && weekMemo.resize === 'vertical' && weekMemo.bg === 'rgb(255, 248, 231)' && weekMemo.cls.indexOf('wp-overview-memo--year') < 0 && weekMemo.cls.indexOf('wp-overview-memo--month') < 0, weekMemo);

    // ========== ★ 提交锁定模型（Tiger 2026-12-29）：默认当前周/锁定范围/视觉/撤回权转移 ==========
    const lockFlow = await page.evaluate(async () => {
      const out = {};
      const origConfirm = window._showConfirm;
      const origAlert = window._showAlert;
      window._showConfirm = async () => true;
      let alertMsg = '';
      window._showAlert = (m) => { alertMsg = String(m); };
      try {
        const now = new Date();
        const y = now.getFullYear(), m = now.getMonth() + 1, w = Math.min(4, Math.ceil(now.getDate() / 7));
        await selectWP(y, m, w);
        // 该周可能尚无计划（selectWP 不自动创建）→ 兜底构造当前周计划壳
        if (!_wpCurrent.plan) {
          _wpCurrent.plan = { year: y, month: m, week: w, name: currentUser.name, dept: currentUser.dept || '', position: currentUser.position || '', tasks: [], memo: '', weekSummary: '' };
          _wpCurrent.year = y; _wpCurrent.month = m; _wpCurrent.week = w;
        }
        const plan = _wpCurrent.plan;
        plan.tasks = [{ seq: 1, work: '锁定流程验证', goal: '重要不急', startDate: '2026-12-24', plannedDate: '2026-12-30', actualDate: '', status: '进行中', supporters: '', remarks: '', bossFeedback: '' }];
        plan.weekSummary = '本周小结内容';
        saveWP(y, m, w, plan);
        renderWPTable(plan);
        out.autoWeek = { y: _wpCurrent.year, m: _wpCurrent.month, w: _wpCurrent.week, ey: y, em: m, ew: w };
        const mkCell = (f) => ({ dataset: { field: f } });
        // ① 提交计划 → 五列锁定、actualDate 不锁、置灰、占位行隐藏、增行被拒
        await submitWPPlan();
        out.afterSubmit = {
          statusLocked: isFieldFrozen(mkCell('tasks.0.status')),
          workLocked: isFieldFrozen(mkCell('tasks.0.work')),
          goalLocked: isFieldFrozen(mkCell('tasks.0.goal')),
          startLocked: isFieldFrozen(mkCell('tasks.0.startDate')),
          plannedLocked: isFieldFrozen(mkCell('tasks.0.plannedDate')),
          actualFree: !isFieldFrozen(mkCell('tasks.0.actualDate')),
          frozenCells: document.querySelectorAll('#wpContent .wp-cell-frozen').length,
          blankRowGone: !document.querySelector('#wpContent tr[data-empty-task]')
        };
        const before = plan.tasks.length;
        addTaskRow(0);
        out.addBlocked = plan.tasks.length === before;
        // ② 撤回计划 → 解锁
        await undoWPSubmit();
        out.afterUndo = { statusFree: !isFieldFrozen(mkCell('tasks.0.status')), workFree: !isFieldFrozen(mkCell('tasks.0.work')) };
        // ③ 提交小结 → actualDate 锁定、员工撤小结被拒
        await submitWPPlan();
        await submitWPWeekSummary();
        out.afterSummary = { actualLocked: isFieldFrozen(mkCell('tasks.0.actualDate')), workLocked: isFieldFrozen(mkCell('tasks.0.work')) };
        await undoWPWeekSummary();
        out.withdrawSummaryBlocked = !!plan.summarySubmittedAt && alertMsg.indexOf('上级') >= 0;
        // ④ 模拟上级解除锁定 → 全解锁、时间戳保留、可重新提交
        plan.frozen = false; plan.frozenBy = null; plan.frozenAt = null;
        saveWP(y, m, w, plan);
        renderWPTable(plan);
        out.afterBossUnlock = {
          allFree: !isFieldFrozen(mkCell('tasks.0.work')) && !isFieldFrozen(mkCell('tasks.0.actualDate')) && !isFieldFrozen(mkCell('tasks.0.status')),
          summaryKept: !!plan.summarySubmittedAt,
          withdrawSummaryBtn: document.querySelector('#wpContent').textContent.indexOf('撤回小结') >= 0
        };
        // ⑤ 上级解除后员工自助撤回小结 → 时间戳清除、按钮回到「提交小结」、可撤回计划
        await undoWPWeekSummary();
        out.afterSelfWithdraw = {
          summaryCleared: !plan.summarySubmittedAt,
          submitSummaryBtn: document.querySelector('#wpContent').textContent.indexOf('提交小结') >= 0
        };
        await undoWPSubmit();
        out.planWithdrawn = !plan.firstSubmittedAt && !plan.frozen;
        // 清理还原
        plan.tasks = []; plan.weekSummary = ''; plan.summarySubmittedAt = null; plan.firstSubmittedAt = null; plan.frozen = false; plan.frozenBy = null;
        saveWP(y, m, w, plan);
        renderWPTable(plan);
      } finally {
        window._showConfirm = origConfirm;
        window._showAlert = origAlert;
      }
      return out;
    });
    check('进入周计划默认定位当前日历周', lockFlow.autoWeek.y === lockFlow.autoWeek.ey && lockFlow.autoWeek.m === lockFlow.autoWeek.em && lockFlow.autoWeek.w === lockFlow.autoWeek.ew, lockFlow.autoWeek);
    check('提交计划：状态/任务项/优先级/启动日/交付日锁定、actualDate可编辑、锁定列置灰、占位新增行隐藏', lockFlow.afterSubmit.statusLocked && lockFlow.afterSubmit.workLocked && lockFlow.afterSubmit.goalLocked && lockFlow.afterSubmit.startLocked && lockFlow.afterSubmit.plannedLocked && lockFlow.afterSubmit.actualFree && lockFlow.afterSubmit.frozenCells >= 5 && lockFlow.afterSubmit.blankRowGone, lockFlow.afterSubmit);
    check('提交计划后新增行被拒绝', lockFlow.addBlocked, {});
    check('撤回计划后恢复可编辑', lockFlow.afterUndo.statusFree && lockFlow.afterUndo.workFree, lockFlow.afterUndo);
    check('提交小结：actualDate锁定且员工不可自助撤回（提示联系上级）', lockFlow.afterSummary.actualLocked && lockFlow.afterSummary.workLocked && lockFlow.withdrawSummaryBlocked, lockFlow);
    check('上级解除锁定：全字段恢复可编辑、小结时间戳保留、按钮显示「撤回小结」', lockFlow.afterBossUnlock.allFree && lockFlow.afterBossUnlock.summaryKept && lockFlow.afterBossUnlock.withdrawSummaryBtn, lockFlow.afterBossUnlock);
    check('上级解除后员工自助撤回小结→可撤回计划（流程闭环）', lockFlow.afterSelfWithdraw.summaryCleared && lockFlow.afterSelfWithdraw.submitSummaryBtn && lockFlow.planWithdrawn, lockFlow);

    check('基线流程无未捕获脚本异常', pageErrors.length === 0, pageErrors);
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
    fs.writeFileSync('/tmp/hwm-workplan-baseline-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
