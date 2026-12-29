const fs = require('fs');
const { chromium } = require('playwright-core');

// ★ Plan 62 M3 · 月度计划专项回归
// 覆盖：monthly 权限接线、月度定位器（年下拉+12 月数字宫格+激活）、月度视图
// （标题/备忘录/13列表格/编辑）、核心功能（提交状态机/上级评价/共享只读/
// 转入上月含跨年 M12→M1）、月度权限守卫、周还原。
const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8770/app.html?monthlyPlan=1';
if (!/^http:\/\/(127\.0\.0\.1|localhost):8770\//.test(baseUrl)) {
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
  const CUR_M = new Date().getMonth() + 1;

  async function loginAs(username, password) {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof verifyLogin === 'function');
    await page.evaluate((curY) => {
      const perms = { hr: false, editHr: false, mbo: true, kpi: false, monthly: true, quarterly: false, talent: false, learning: false, payroll: false, ideas: false, policies: false, maintenance: false, decision: false, dashboard: false, rd: false };
      const permsNoMonth = Object.assign({}, perms, { monthly: false });
      function person(name, p) {
        return { pwd: 'x', name, role: 'staff', org_role: 'staff', center: '研发中心', dept: '产品研发部', position: '工程师', centerKeyword: '', permissions: p, subordinates: {}, reports: _defaultReports() };
      }
      USERS = {
        __month_admin__: { pwd: 'isolated-pwd', name: '月度管理员', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', centerKeyword: '', permissions: perms, subordinates: { '尤亚君': 'direct' }, reports: _defaultReports() },
        '尤亚君': person('尤亚君', perms),
        __nomonth__: person('__nomonth__', permsNoMonth)
      };
      USERS.__nomonth__.pwd = 'isolated-pwd';
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(Object.assign({ _migrations: { periodPermsOpen: true } }, USERS)));
      localStorage.setItem('hwm_month_visibility_尤亚君', JSON.stringify({ sharedTo: ['月度管理员'] }));
      window.__seedMonth = function (name, year, m, tasks) {
        const plan = {
          mode: 'month', year: year, quarter: null, month: m, name: name, dept: '产品研发部', position: '工程师',
          tasks: tasks.map((t, i) => Object.assign({
            seq: i + 1, work: '', goal: '', startDate: '', plannedDate: '', actualDate: '', estimatedHours: '',
            status: '', supporters: '', problems: '', problemType: '', remarks: '', needBoss: '', bossFeedback: '', aiSuggestion: '', score: ''
          }, t)),
          memo: '下属备忘', summary: '', achievements: '', improvements: '', reflections: '', innovation: '', strengths: '', expectations: '',
          submittedAt: null, summarySubmittedAt: null, bossEvaluated: false, bossEvaluatedAt: '', bossName: '',
          createdAt: year + '-01-01T00:00:00.000Z', updatedAt: year + '-01-01T00:00:00.000Z'
        };
        const key = 'hwm_plan_month_' + name;
        const data = JSON.parse(localStorage.getItem(key) || '{}');
        data['Y' + year + 'M' + m] = plan;
        localStorage.setItem(key, JSON.stringify(data));
      };
      window.__seedMonth('尤亚君', curY, 8, [
        { work: '下属月度任务一', goal: '重要紧急', status: '进行中', startDate: curY + '-08-05', plannedDate: curY + '-08-31' },
        { work: '下属月度任务二', goal: '日常事项' }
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
    // ========== 权限接线 ==========
    await loginAs('__month_admin__', 'isolated-pwd');
    const permWiring = await page.evaluate(() => ({
      adminDefault: _defaultPerms('admin').monthly,
      staffDefault: _defaultPerms('staff').monthly,
      label: HWM_MODULE_LABELS.monthly,
      inModules: HWM_MODULES.indexOf('monthly') >= 0
    }));
    check('monthly权限位：管理员与员工默认均开放（年季月周全部开放）、标签接入', permWiring.adminDefault === true && permWiring.staffDefault === true && permWiring.label === '月度计划' && permWiring.inModules, permWiring);

    // ========== 月度定位器 ==========
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await settleWeek();
    await page.evaluate(() => setPeriodMode('month'));
    await page.waitForTimeout(300);
    const monthMode = await page.evaluate(() => ({
      mode: _ppState.mode,
      locatorVisible: document.getElementById('ppLocatorMonth').style.display !== 'none',
      weekHidden: document.getElementById('wpLocatorWeek').style.display === 'none',
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim(),
      yearLabel: document.getElementById('ppMYearLabel')?.textContent.trim(),
      cells: Array.from(document.querySelectorAll('#ppMonthGrid .pp-grid-cell')).map(c => ({
        m: c.getAttribute('data-m'),
        text: c.textContent.trim(),
        active: c.classList.contains('active')
      })),
      carryBtn: Array.from(document.querySelectorAll('#ppLocatorMonth button')).map(b => b.textContent.trim()).join('|'),
      tableHeaders: Array.from(document.querySelectorAll('#wpContent .pp-table thead th')).length
    }));
    check('月度模式：定位器/标题/年标签/12宫格/转入按钮/13列表格', monthMode.mode === 'month' && monthMode.locatorVisible && monthMode.weekHidden &&
      monthMode.headerTitle === '月度目标 Monthly To-Do' && monthMode.yearLabel === '2026年' &&
      monthMode.cells.length === 12 && monthMode.cells[0].text === '1' && monthMode.cells[11].text === '12' &&
      monthMode.carryBtn.indexOf('转入上月未结项目') >= 0 && monthMode.tableHeaders === 13, monthMode);
    check('宫格激活月份为当前月', monthMode.cells.find(c => c.active) && monthMode.cells.find(c => c.active).m === String(CUR_M), { curM: CUR_M, active: monthMode.cells.find(c => c.active) });

    // ========== ★ 备忘录样式（Tiger 2026-12-29）：月度浅紫、可纵向拖拽调高、data-mode 持久化标识 ==========
    const memoStyle = await page.evaluate(() => {
      const memo = document.querySelector('#wpContent .wp-overview-memo');
      const pad = document.getElementById('wpMemoPad');
      if (!memo || !pad) return { missing: true };
      const cs = getComputedStyle(pad);
      return {
        cls: memo.className,
        dataMode: pad.getAttribute('data-mode') || '',
        resize: cs.resize,
        bg: cs.backgroundColor,
        border: cs.borderTopColor
      };
    });
    check('月度备忘录：容器含 month 类、data-mode=month、resize=vertical、浅紫底(#F1EFFA)', !memoStyle.missing && memoStyle.cls.indexOf('wp-overview-memo--month') >= 0 && memoStyle.dataMode === 'month' && memoStyle.resize === 'vertical' && memoStyle.bg === 'rgb(241, 239, 250)', memoStyle);

    // 选择8月
    await page.evaluate(() => {
      const cells = document.querySelectorAll('#ppMonthGrid .pp-grid-cell');
      for (const c of cells) { if (c.getAttribute('data-m') === '8') { c.click(); return; } }
    });
    await page.waitForTimeout(300);
    const m8State = await page.evaluate((curY) => ({
      month: _ppState.month,
      activeM: document.querySelector('#ppMonthGrid .pp-grid-cell.active')?.getAttribute('data-m'),
      planId: _ppState.plan && makePPId('month', _ppState.year, null, _ppState.month)
    }), CUR_Y);
    check('选择8月：状态/激活/计划ID同步', m8State.month === 8 && m8State.activeM === '8' && m8State.planId === 'Y' + CUR_Y + 'M8', m8State);

    // ========== 备忘录自动保存 ==========
    await page.evaluate(() => {
      const memo = document.getElementById('wpMemoPad');
      memo.value = '月度回归备忘录';
      ppMemoInput(memo);
    });
    await page.waitForFunction((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_month_月度管理员') || '{}');
      return data['Y' + curY + 'M8'] && data['Y' + curY + 'M8'].memo === '月度回归备忘录';
    }, CUR_Y, { timeout: 8000 }).catch(() => {});
    const memoSaved = await page.evaluate((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_month_月度管理员') || '{}');
      return { memo: data['Y' + curY + 'M8'] && data['Y' + curY + 'M8'].memo };
    }, CUR_Y);
    check('月度备忘录自动保存', memoSaved.memo === '月度回归备忘录', memoSaved);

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
      input.value = '月度回归任务';
      ppCommitEditCell(input);
    });
    await page.waitForFunction((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_month_月度管理员') || '{}');
      const plan = data['Y' + curY + 'M8'];
      return plan && plan.tasks[0].work === '月度回归任务' &&
        document.querySelector('.pp-table') && document.querySelector('.pp-table').textContent.indexOf('月度回归任务') >= 0;
    }, CUR_Y, { timeout: 8000 }).catch(() => {});
    const editState = await page.evaluate((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_month_月度管理员') || '{}');
      const plan = data['Y' + curY + 'M8'];
      return { work: plan ? plan.tasks[0].work : '', rendered: !!(document.querySelector('.pp-table') && document.querySelector('.pp-table').textContent.indexOf('月度回归任务') >= 0) };
    }, CUR_Y);
    check('月度单元格编辑持久化并渲染', editState.work === '月度回归任务' && editState.rendered, editState);

    await page.evaluate(() => { _ppState.plan.submittedAt = new Date().toISOString(); savePPPlan(_ppState.plan); ppRenderView(); });
    await page.waitForTimeout(200);
    const submitState = await page.evaluate(() => ({
      btnText: document.querySelector('#wpToolbar button[onclick="submitPPPlan()"]')?.textContent.trim()
    }));
    check('月度提交计划后按钮变为撤回状态', submitState.btnText === '撤回计划', submitState);
    await page.evaluate(() => { _ppState.plan.summarySubmittedAt = new Date().toISOString(); savePPPlan(_ppState.plan); ppRenderView(); });
    await page.waitForTimeout(200);
    const lockState = await page.evaluate(() => ({
      locked: _ppEditingLocked(_ppState.plan),
      summaryBtn: document.querySelector('#wpToolbar button[onclick="submitPPSummary()"]')?.textContent.trim()
    }));
    check('月度提交小结后编辑锁定', lockState.locked && lockState.summaryBtn === '撤回小结', lockState);
    await page.evaluate(() => { _ppState.plan.summarySubmittedAt = null; _ppState.plan.submittedAt = null; savePPPlan(_ppState.plan); ppRenderView(); });

    // ========== 转入上月未结项目（含跨年 M12→M1 验证） ==========
    await page.evaluate((curY) => {
      window.__seedMonth('月度管理员', curY - 1, 12, [
        { work: '上年12月未结任务', goal: '重要紧急', status: '进行中', startDate: (curY - 1) + '-12-05', plannedDate: (curY - 1) + '-12-31' },
        { work: '上年12月已完成任务', goal: '日常事项', status: '按时完成', actualDate: (curY - 1) + '-12-20' }
      ]);
      _ppState.month = 1;
      _ppSyncMonthLocator();
      ppRenderView();
    }, CUR_Y);
    await page.waitForTimeout(300);
    const prevInfo = await page.evaluate((curY) => {
      const prev = _ppPrevPeriod('month', curY, null, 1);
      return { prevY: prev.y, prevM: prev.m, labelText: prev.labelText };
    }, CUR_Y);
    check('M1的上期定位为上年12月（跨年回退）', prevInfo.prevY === CUR_Y - 1 && prevInfo.prevM === 12 && prevInfo.labelText === (CUR_Y - 1) + '年12月', prevInfo);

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
        planId: plan && makePPId('month', plan.year, null, plan.month),
        carried: plan.tasks.filter(t => t.carriedFrom && t.carriedFrom.month === 12).map(t => t.work),
        tagText: document.querySelector('.pp-table')?.textContent.indexOf('来源 ' + (curY - 1) + '年12月') >= 0
      };
    }, CUR_Y);
    check('转入上月未结：仅未结任务转入且来源标签正确', carryState.planId === 'Y' + CUR_Y + 'M1' && carryState.carried.length === 1 && carryState.carried[0] === '上年12月未结任务' && carryState.tagText, carryState);

    // ========== 审阅下属 ==========
    await page.evaluate(() => { _ppState.month = 8; _ppSyncMonthLocator(); selectPPSub('尤亚君'); });
    await page.waitForTimeout(300);
    const subView = await page.evaluate(() => ({
      viewing: _ppState.viewingSub,
      month: _ppState.month,
      infoBar: document.querySelector('.wp-info-bar')?.textContent || '',
      planWork: document.querySelector('.pp-table')?.textContent.indexOf('下属月度任务一') >= 0,
      bossEvalBtn: !!Array.from(document.querySelectorAll('#wpToolbar button')).find(b => b.textContent.trim() === '上级评价')
    }));
    check('月度审阅下属：信息条/下属计划/上级评价按钮', subView.viewing === '尤亚君' && subView.month === 8 && subView.infoBar.indexOf('尤亚君') >= 0 && subView.planWork && subView.bossEvalBtn, subView);
    await page.evaluate(async () => {
      const cell = document.querySelector('.pp-table td[data-field="tasks.0.bossFeedback"]');
      ppStartEditCell(cell);
      const input = cell.querySelector('textarea,input');
      input.value = '月度阅评：继续保持';
      ppCommitEditCell(input);
      const origConfirm = window._showConfirm;
      window._showConfirm = async () => true;
      await ppBossEvaluate();
      window._showConfirm = origConfirm;
    });
    await page.waitForTimeout(300);
    const bossState = await page.evaluate((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_month_尤亚君') || '{}');
      const plan = data['Y' + curY + 'M8'];
      return {
        feedback: plan ? plan.tasks[0].bossFeedback : null,
        evaluated: plan ? plan.bossEvaluated : null,
        bossName: plan ? plan.bossName : null
      };
    }, CUR_Y);
    check('月度上级阅评与评价写入下属计划', bossState.feedback === '月度阅评：继续保持' && bossState.evaluated === true && bossState.bossName === '月度管理员', bossState);
    await page.evaluate(() => selectPPSub(''));

    // ========== 共享查看（只读，hwm_month_visibility_ 前缀隔离） ==========
    await page.evaluate(() => selectPPShared('尤亚君'));
    await page.waitForTimeout(300);
    const sharedView = await page.evaluate(() => ({
      viewing: _ppState.viewingShared,
      readonlyText: document.getElementById('wpToolbar')?.textContent.indexOf('只读模式') >= 0,
      memoReadonly: document.getElementById('wpMemoPad')?.readOnly,
      editableCells: document.querySelectorAll('.pp-table td.editable').length
    }));
    check('月度共享查看只读模式', sharedView.viewing === '尤亚君' && sharedView.readonlyText && sharedView.memoReadonly === true && sharedView.editableCells === 0, sharedView);
    await page.evaluate(() => selectPPShared(''));

    // ========== 权限守卫：无 monthly 用户不可切月度 ==========
    await loginAs('__nomonth__', 'isolated-pwd');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' }).catch(() => {});
    await page.evaluate(() => { if (typeof setPeriodMode === 'function') setPeriodMode('month'); });
    await page.waitForTimeout(300);
    const noMonth = await page.evaluate(() => ({
      mode: typeof _ppState !== 'undefined' ? _ppState.mode : 'n/a'
    }));
    check('无monthly权限用户月度模式被拒', noMonth.mode === 'week', noMonth);

    // ========== 周模式还原 ==========
    await loginAs('__month_admin__', 'isolated-pwd');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await settleWeek();
    const weekRestore = await page.evaluate(() => ({
      mode: _ppState.mode,
      weekVisible: document.getElementById('wpLocatorWeek').style.display !== 'none',
      monthHidden: document.getElementById('ppLocatorMonth').style.display === 'none',
      headerTitle: document.querySelector('#wpHeader .wp-header-title')?.textContent.trim()
    }));
    check('切回每周模式：定位器与标题还原', weekRestore.mode === 'week' && weekRestore.weekVisible && weekRestore.monthHidden && weekRestore.headerTitle === '周目标 Weekly To-Do', weekRestore);

    // ========== 完整性 ==========
    check('月度专项无未捕获脚本异常', pageErrors.length === 0, pageErrors);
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
    fs.writeFileSync('/tmp/hwm-monthly-plan-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
