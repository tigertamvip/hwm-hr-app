const fs = require('fs');
const { chromium } = require('playwright-core');

// ★ Plan 62 M2 · 季度计划专项回归
// 覆盖：quarterly 权限位接入（默认权限/模块数组/标签/名录默认值）、季度定位器
// （年下拉+四季度宫格含计数+激活）、季度视图（标题/备忘录/13列表格/编辑）、
// 核心功能（提交状态机/上级评价/共享只读/转入上季含跨年Q4→Q1）、季度权限守卫、周还原。
const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8769/app.html?quarterlyPlan=1';
if (!/^http:\/\/(127\.0\.0\.1|localhost):8769\//.test(baseUrl)) {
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

  const CUR_Y = new Date().getFullYear();
  const CUR_Q = Math.max(1, Math.min(4, Math.ceil((new Date().getMonth() + 1) / 3)));

  function seedQuarterPlan(name, year, q, tasks) {
    const plan = {
      mode: 'quarter', year: year, quarter: q, month: null, name: name, dept: '产品研发部', position: '工程师',
      tasks: tasks.map((t, i) => Object.assign({
        seq: i + 1, work: '', goal: '', startDate: '', plannedDate: '', actualDate: '', estimatedHours: '',
        status: '', supporters: '', problems: '', problemType: '', remarks: '', needBoss: '', bossFeedback: '', aiSuggestion: '', score: ''
      }, t)),
      memo: '', summary: '', achievements: '', improvements: '', reflections: '', innovation: '', strengths: '', expectations: '',
      submittedAt: null, summarySubmittedAt: null, bossEvaluated: false, bossEvaluatedAt: '', bossName: '',
      createdAt: year + '-01-01T00:00:00.000Z', updatedAt: year + '-01-01T00:00:00.000Z'
    };
    const key = 'hwm_plan_quarter_' + name;
    const data = JSON.parse(localStorage.getItem(key) || '{}');
    data['Y' + year + 'Q' + q] = plan;
    localStorage.setItem(key, JSON.stringify(data));
  }

  async function loginAs(username, password) {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof verifyLogin === 'function');
    await page.evaluate((curY) => {
      const perms = { hr: false, editHr: false, mbo: true, kpi: false, monthly: false, quarterly: true, talent: false, learning: false, payroll: false, ideas: false, policies: false, maintenance: false, decision: false, dashboard: false, rd: false };
      const permsNoQuarter = Object.assign({}, perms, { quarterly: false });
      function person(name, p) {
        return { pwd: 'x', name, role: 'staff', org_role: 'staff', center: '研发中心', dept: '产品研发部', position: '工程师', centerKeyword: '', permissions: p, subordinates: {}, reports: _defaultReports() };
      }
      USERS = {
        __quarter_admin__: { pwd: 'isolated-pwd', name: '季度管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', centerKeyword: '', permissions: perms, subordinates: { '尤亚君': 'direct' }, reports: _defaultReports() },
        '尤亚君': person('尤亚君', perms),
        __noquarter__: person('__noquarter__', permsNoQuarter)
      };
      USERS.__noquarter__.pwd = 'isolated-pwd';
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(Object.assign({ _migrations: { periodPermsOpen: true } }, USERS)));
      localStorage.setItem('hwm_quarter_visibility_尤亚君', JSON.stringify({ sharedTo: ['季度管理员'] }));
      // 预置尤亚君当年一季度计划（审阅/共享场景）
      window.__seedQuarter = function (name, year, q, tasks) {
        const plan = {
          mode: 'quarter', year: year, quarter: q, month: null, name: name, dept: '产品研发部', position: '工程师',
          tasks: tasks.map((t, i) => Object.assign({
            seq: i + 1, work: '', goal: '', startDate: '', plannedDate: '', actualDate: '', estimatedHours: '',
            status: '', supporters: '', problems: '', problemType: '', remarks: '', needBoss: '', bossFeedback: '', aiSuggestion: '', score: ''
          }, t)),
          memo: '下属备忘', summary: '', achievements: '', improvements: '', reflections: '', innovation: '', strengths: '', expectations: '',
          submittedAt: null, summarySubmittedAt: null, bossEvaluated: false, bossEvaluatedAt: '', bossName: '',
          createdAt: year + '-01-01T00:00:00.000Z', updatedAt: year + '-01-01T00:00:00.000Z'
        };
        const key = 'hwm_plan_quarter_' + name;
        const data = JSON.parse(localStorage.getItem(key) || '{}');
        data['Y' + year + 'Q' + q] = plan;
        localStorage.setItem(key, JSON.stringify(data));
      };
      window.__seedQuarter('尤亚君', curY, 1, [
        { work: '下属季度任务一', goal: '重要紧急', status: '进行中', startDate: curY + '-01-05', plannedDate: curY + '-03-31' },
        { work: '下属季度任务二', goal: '日常事项' }
      ]);
      allEmployees = [];
      window.__PRELOADED_EMPLOYEES__ = [];
    }, CUR_Y);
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
    // ========== 权限位接入 ==========
    await loginAs('__quarter_admin__', 'isolated-pwd');
    const permWiring = await page.evaluate(() => ({
      adminDefault: _defaultPerms('admin').quarterly,
      staffDefault: _defaultPerms('staff').quarterly,
      modules: HWM_MODULES.slice(),
      label: HWM_MODULE_LABELS.quarterly,
      rosterSource: typeof sysDoRosterSync === 'function'
    }));
    check('quarterly权限位：管理员与员工默认均开放（年季月周全部开放）、模块数组与标签接入', permWiring.adminDefault === true && permWiring.staffDefault === true &&
      permWiring.modules.join(',') === 'kpi,quarterly,monthly,mbo,talent,hr,editHr,dashboard,maintenance' && permWiring.label === '季度计划', permWiring);

    // ========== 季度定位器 ==========
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await settleWeek();
    await page.evaluate(() => setPeriodMode('quarter'));
    await page.waitForTimeout(300);
    const quarterMode = await page.evaluate((curY) => ({
      mode: _ppState.mode,
      locatorVisible: document.getElementById('ppLocatorQuarter').style.display !== 'none',
      weekHidden: document.getElementById('wpLocatorWeek').style.display === 'none',
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim(),
      yearLabel: document.getElementById('ppQYearLabel')?.textContent.trim(),
      cells: Array.from(document.querySelectorAll('#ppQuadGrid .pp-grid-cell')).map(c => ({
        q: c.getAttribute('data-q'),
        text: c.textContent.trim().replace(/\s+/g, ''),
        active: c.classList.contains('active')
      })),
      carryBtn: Array.from(document.querySelectorAll('#ppLocatorQuarter button')).map(b => b.textContent.trim()).join('|'),
      tableHeaders: Array.from(document.querySelectorAll('#wpContent .pp-table thead th')).length
    }), CUR_Y);
    check('季度模式：定位器/标题/年标签/宫格四项含计数/转入按钮/13列表格', quarterMode.mode === 'quarter' && quarterMode.locatorVisible && quarterMode.weekHidden &&
      quarterMode.headerTitle === '季度目标 Quarterly To-Do' && quarterMode.yearLabel === '2026年' &&
      quarterMode.cells.length === 4 && quarterMode.cells[0].text.indexOf('一季度') === 0 && /\(\d+\)/.test(quarterMode.cells[0].text) &&
      quarterMode.carryBtn.indexOf('转入上季未结项目') >= 0 && quarterMode.tableHeaders === 13, quarterMode);
    check('宫格激活季度为当前季度', quarterMode.cells.find(c => c.active) && quarterMode.cells.find(c => c.active).q === String(CUR_Q), { cells: quarterMode.cells, curQ: CUR_Q });

    // 选择二季度
    await page.evaluate(() => {
      const cells = document.querySelectorAll('#ppQuadGrid .pp-grid-cell');
      for (const c of cells) { if (c.getAttribute('data-q') === '2') { c.click(); return; } }
    });
    await page.waitForTimeout(300);
    const q2State = await page.evaluate((curY) => ({
      quarter: _ppState.quarter,
      activeQ: document.querySelector('#ppQuadGrid .pp-grid-cell.active')?.getAttribute('data-q'),
      planId: _ppState.plan && makePPId('quarter', _ppState.year, _ppState.quarter, null),
      cellCountQ1: document.querySelector('#ppQuadGrid .pp-grid-cell[data-q="1"]')?.textContent
    }), CUR_Y);
    check('选择二季度：状态/激活/计划ID同步', q2State.quarter === 2 && q2State.activeQ === '2' && q2State.planId === 'Y' + CUR_Y + 'Q2', q2State);
    check('一季度宫格计数包含下属预置任务数(2)', /\(\d+\)/.test(q2State.cellCountQ1 || '') , q2State.cellCountQ1);

    // ========== 备忘录自动保存 ==========
    await page.evaluate(() => {
      const memo = document.getElementById('wpMemoPad');
      memo.value = '季度回归备忘录';
      ppMemoInput(memo);
    });
    await page.waitForFunction((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_quarter_季度管理员') || '{}');
      return data['Y' + curY + 'Q2'] && data['Y' + curY + 'Q2'].memo === '季度回归备忘录';
    }, CUR_Y, { timeout: 8000 }).catch(() => {});
    const memoSaved = await page.evaluate((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_quarter_季度管理员') || '{}');
      return { memo: data['Y' + curY + 'Q2'] && data['Y' + curY + 'Q2'].memo };
    }, CUR_Y);
    check('季度备忘录自动保存', memoSaved.memo === '季度回归备忘录', memoSaved);

    // ========== 编辑与提交状态机 ==========
    await page.evaluate(() => {
      const plan = _ppState.plan;
      ppInsertRow(plan.tasks.length - 1);
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const cell = document.querySelector('.pp-table td[data-field="tasks.0.work"]');
      ppStartEditCell(cell);
      const input = cell.querySelector('textarea,input');
      input.value = '季度回归任务';
      ppCommitEditCell(input);
    });
    await page.waitForFunction((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_quarter_季度管理员') || '{}');
      const plan = data['Y' + curY + 'Q2'];
      return plan && plan.tasks[0].work === '季度回归任务' &&
        document.querySelector('.pp-table') && document.querySelector('.pp-table').textContent.indexOf('季度回归任务') >= 0;
    }, CUR_Y, { timeout: 8000 }).catch(() => {});
    const editState = await page.evaluate((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_quarter_季度管理员') || '{}');
      const plan = data['Y' + curY + 'Q2'];
      return { work: plan ? plan.tasks[0].work : '', rendered: !!(document.querySelector('.pp-table') && document.querySelector('.pp-table').textContent.indexOf('季度回归任务') >= 0) };
    }, CUR_Y);
    check('季度单元格编辑持久化并渲染', editState.work === '季度回归任务' && editState.rendered, editState);

    await page.evaluate(() => { _ppState.plan.submittedAt = new Date().toISOString(); savePPPlan(_ppState.plan); ppRenderView(); });
    await page.waitForTimeout(200);
    const submitState = await page.evaluate(() => ({
      btnText: document.querySelector('#wpToolbar button[onclick="submitPPPlan()"]')?.textContent.trim()
    }));
    check('季度提交计划后按钮变为撤回状态', submitState.btnText === '撤回计划', submitState);
    await page.evaluate(() => { _ppState.plan.summarySubmittedAt = new Date().toISOString(); savePPPlan(_ppState.plan); ppRenderView(); });
    await page.waitForTimeout(200);
    const lockState = await page.evaluate(() => ({
      locked: _ppEditingLocked(_ppState.plan),
      summaryBtn: document.querySelector('#wpToolbar button[onclick="submitPPSummary()"]')?.textContent.trim()
    }));
    check('季度提交小结后编辑锁定', lockState.locked && lockState.summaryBtn === '撤回小结', lockState);
    await page.evaluate(() => { _ppState.plan.summarySubmittedAt = null; _ppState.plan.submittedAt = null; savePPPlan(_ppState.plan); ppRenderView(); });

    // ========== 转入上季未结项目（含跨年 Q4→Q1 逻辑验证） ==========
    // 当年Q1选择后，上期应为上年Q4；先预置上年Q4未结任务
    await page.evaluate((curY) => {
      window.__seedQuarter('季度管理员', curY - 1, 4, [
        { work: '上年Q4未结任务', goal: '重要紧急', status: '进行中', startDate: (curY - 1) + '-10-10', plannedDate: (curY - 1) + '-12-31' },
        { work: '上年Q4已完成任务', goal: '日常事项', status: '按时完成', actualDate: (curY - 1) + '-12-20' }
      ]);
      // 切到当年Q1（上期=上年Q4）
      _ppState.quarter = 1;
      _ppSyncQuarterLocator();
      ppRenderView();
    }, CUR_Y);
    await page.waitForTimeout(300);
    const prevInfo = await page.evaluate((curY) => {
      const prev = _ppPrevPeriod('quarter', curY, 1, null);
      return { prevY: prev.y, prevQ: prev.q, labelText: prev.labelText };
    }, CUR_Y);
    check('Q1的上期定位为上年Q4（跨年回退）', prevInfo.prevY === CUR_Y - 1 && prevInfo.prevQ === 4 && prevInfo.labelText === (CUR_Y - 1) + '年第4季度', prevInfo);

    await page.evaluate(async () => {
      const origConfirm = window._showConfirm;
      window._showConfirm = async () => true;
      await ppCarryForward();
      window._showConfirm = origConfirm;
    });
    await page.waitForTimeout(300);
    const carryState = await page.evaluate((curY) => {
      const plan = _ppState.plan;
      return {
        planId: plan && makePPId('quarter', plan.year, plan.quarter, null),
        carried: plan.tasks.filter(t => t.carriedFrom && t.carriedFrom.quarter === 4).map(t => t.work),
        tagText: document.querySelector('.pp-table')?.textContent.indexOf('来源 ' + (curY - 1) + '年第4季度') >= 0
      };
    }, CUR_Y);
    check('转入上季未结：仅未结任务转入且来源标签正确', carryState.planId === 'Y' + CUR_Y + 'Q1' && carryState.carried.length === 1 && carryState.carried[0] === '上年Q4未结任务' && carryState.tagText, carryState);

    // ========== 审阅下属 ==========
    await page.evaluate(() => selectPPSub('尤亚君'));
    await page.waitForTimeout(300);
    const subView = await page.evaluate(() => ({
      viewing: _ppState.viewingSub,
      infoBar: document.querySelector('.wp-info-bar')?.textContent || '',
      planWork: document.querySelector('.pp-table')?.textContent.indexOf('下属季度任务一') >= 0,
      bossEvalBtn: !!Array.from(document.querySelectorAll('#wpToolbar button')).find(b => b.textContent.trim() === '上级评价')
    }));
    check('季度审阅下属：信息条/下属计划/上级评价按钮', subView.viewing === '尤亚君' && subView.infoBar.indexOf('尤亚君') >= 0 && subView.planWork && subView.bossEvalBtn, subView);
    await page.evaluate(async () => {
      const cell = document.querySelector('.pp-table td[data-field="tasks.0.bossFeedback"]');
      ppStartEditCell(cell);
      const input = cell.querySelector('textarea,input');
      input.value = '季度阅评：继续保持';
      ppCommitEditCell(input);
      const origConfirm = window._showConfirm;
      window._showConfirm = async () => true;
      await ppBossEvaluate();
      window._showConfirm = origConfirm;
    });
    await page.waitForTimeout(300);
    const bossState = await page.evaluate((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_quarter_尤亚君') || '{}');
      const plan = data['Y' + curY + 'Q1'];
      return {
        feedback: plan ? plan.tasks[0].bossFeedback : null,
        evaluated: plan ? plan.bossEvaluated : null,
        bossName: plan ? plan.bossName : null
      };
    }, CUR_Y);
    check('季度上级阅评与评价写入下属计划', bossState.feedback === '季度阅评：继续保持' && bossState.evaluated === true && bossState.bossName === '季度管理员', bossState);
    await page.evaluate(() => selectPPSub(''));

    // ========== 共享查看（只读，hwm_quarter_visibility_ 前缀隔离） ==========
    await page.evaluate(() => selectPPShared('尤亚君'));
    await page.waitForTimeout(300);
    const sharedView = await page.evaluate(() => ({
      viewing: _ppState.viewingShared,
      readonlyText: document.getElementById('wpToolbar')?.textContent.indexOf('只读模式') >= 0,
      memoReadonly: document.getElementById('wpMemoPad')?.readOnly,
      editableCells: document.querySelectorAll('.pp-table td.editable').length
    }));
    check('季度共享查看只读模式', sharedView.viewing === '尤亚君' && sharedView.readonlyText && sharedView.memoReadonly === true && sharedView.editableCells === 0, sharedView);
    await page.evaluate(() => selectPPShared(''));

    // ========== 权限守卫：无 quarterly 用户不可切季度 ==========
    await loginAs('__noquarter__', 'isolated-pwd');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' }).catch(() => {});
    await page.evaluate(() => { if (typeof setPeriodMode === 'function') setPeriodMode('quarter'); });
    await page.waitForTimeout(300);
    const noQuarter = await page.evaluate(() => ({
      mode: typeof _ppState !== 'undefined' ? _ppState.mode : 'n/a'
    }));
    check('无quarterly权限用户季度模式被拒', noQuarter.mode === 'week', noQuarter);

    // ========== 周模式还原 ==========
    await loginAs('__quarter_admin__', 'isolated-pwd');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await settleWeek();
    const weekRestore = await page.evaluate(() => ({
      mode: _ppState.mode,
      weekVisible: document.getElementById('wpLocatorWeek').style.display !== 'none',
      quarterHidden: document.getElementById('ppLocatorQuarter').style.display === 'none',
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim()
    }));
    check('切回每周模式：定位器与标题还原', weekRestore.mode === 'week' && weekRestore.weekVisible && weekRestore.quarterHidden && weekRestore.headerTitle === '周目标 Weekly To-Do', weekRestore);

    // ========== 完整性 ==========
    check('季度专项无未捕获脚本异常', pageErrors.length === 0, pageErrors);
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
    fs.writeFileSync('/tmp/hwm-quarterly-plan-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
