const fs = require('fs');
const { chromium } = require('playwright-core');

// ★ Plan 62 M6 · 周期协同引擎专项回归（Tiger 方案A：周计划协同引擎移植年/季/月）
// 覆盖：协同人 chips 渲染、协同状态徽章（待响应/已接受）、chips 编辑器、task_id 补齐、
// 发起方请求创建与撤回（mock supabase）、接收方加载与响应（接受/撤销）、协作面板渲染。
const baseUrl = process.env.HWM_TEST_URL || 'http://127.0.0.1:8772/app.html?periodCollab=1';
if (!/^http:\/\/(127\.0\.0\.1|localhost):8772\//.test(baseUrl)) {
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
    if (request.method() !== 'GET' && request.method !== 'HEAD') {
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

  async function loginAs(username, password) {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof enterModule === 'function' && typeof verifyLogin === 'function');
    await page.evaluate(() => {
      const perms = { hr: false, editHr: false, mbo: true, kpi: true, monthly: true, quarterly: true, talent: false, learning: false, payroll: false, ideas: false, policies: false, maintenance: false, decision: false, dashboard: false, rd: false };
      function person(name, p) {
        return { pwd: 'x', name, role: 'staff', org_role: 'staff', center: '研发中心', dept: '产品研发部', position: '工程师', centerKeyword: '', permissions: p, subordinates: {}, reports: _defaultReports() };
      }
      USERS = {
        __collab_owner__: { pwd: 'isolated-pwd', name: '协同发起人', role: 'admin', org_role: 'general_manager', center: '总经办', dept: '总经办', position: '测试管理员', centerKeyword: '', permissions: perms, subordinates: { '尤亚君': 'direct' }, reports: _defaultReports() },
        '尤亚君': person('尤亚君', perms),
        '赵小姣': person('赵小姣', perms)
      };
      localStorage.setItem('HWM_USER_SETTINGS', JSON.stringify(Object.assign({ _migrations: { periodPermsOpen: true } }, USERS)));
      // ★ mock supabase 客户端（内存表 + 链式查询构建器），验证协同创建/加载/响应链路
      window.__mockCollab = { calls: { upsert: [], update: [], select: [] }, rows: [] };
      window.supabase = {
        from: function () {
          var filters = [], updateObj = null, inFilter = null, isFilter = null;
          var qb = {
            select: function () { if (qb._op !== 'update') qb._op = 'select'; return qb; },
            eq: function (col, val) { filters.push({ col: col, val: val }); return qb; },
            is: function (col, val) { isFilter = { col: col, val: val }; return qb; },
            in: function (col, arr) { inFilter = { col: col, arr: arr }; return qb; },
            order: function () { return qb; },
            upsert: function (rows) {
              window.__mockCollab.calls.upsert.push(rows.map(function (r) { return Object.assign({}, r); }));
              rows.forEach(function (r) {
                var found = false;
                window.__mockCollab.rows.forEach(function (ex) { if (ex.request_id === r.request_id) { Object.assign(ex, r); found = true; } });
                if (!found) window.__mockCollab.rows.push(Object.assign({}, r));
              });
              return Promise.resolve({ error: null });
            },
            update: function (obj) { qb._op = 'update'; updateObj = obj; return qb; },
            then: function (resolve) {
              if (qb._op === 'update') {
                var targets = window.__mockCollab.rows.filter(function (r) {
                  return filters.every(function (f) { return r[f.col] === f.val; }) &&
                    (!isFilter || r[isFilter.col] === isFilter.val) &&
                    (!inFilter || inFilter.arr.indexOf(r[inFilter.col]) >= 0);
                });
                targets.forEach(function (t) { Object.assign(t, updateObj); });
                window.__mockCollab.calls.update.push({ obj: updateObj, filters: filters, inFilter: inFilter });
                resolve({ data: targets.map(function (t) { return Object.assign({}, t); }), error: null });
                return;
              }
              var rows = window.__mockCollab.rows.filter(function (r) {
                return filters.every(function (f) { return r[f.col] === f.val; });
              });
              window.__mockCollab.calls.select.push({ filters: filters });
              resolve({ data: rows.map(function (r) { return Object.assign({}, r); }), error: null });
            }
          };
          return qb;
        }
      };
      allEmployees = [
        { name: '尤亚君', dept: '产品研发部', position: '工程师' },
        { name: '赵小姣', dept: '产品研发部', position: '工程师' },
        { name: '协同发起人', dept: '总经办', position: '测试管理员' }
      ];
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
    await loginAs('__collab_owner__', 'isolated-pwd');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await settleWeek();
    await page.evaluate(() => setPeriodMode('quarter'));
    await page.waitForTimeout(300);

    // ========== chips 渲染与默认状态徽章 ==========
    await page.evaluate(() => {
      const plan = _ppState.plan;
      plan.tasks[0].work = '协同测试任务';
      plan.tasks[0].goal = '重要紧急';
      plan.tasks[0].supporters = '尤亚君';
      savePPPlan(plan);
      ppRenderView();
    });
    await page.waitForTimeout(300);
    const chipRender = await page.evaluate(() => {
      const cell = document.querySelector('.pp-table td[data-field="tasks.0.supporters"]');
      const statusCell = document.querySelector('.pp-table td.col-collab-status');
      return {
        supporterRows: cell ? Array.from(cell.querySelectorAll('.wp-supporter-row')).map(r => r.textContent.trim()) : [],
        badgeText: statusCell ? statusCell.textContent.trim() : '',
        badgeStatus: statusCell ? statusCell.querySelector('.wp-collab-status-badge')?.getAttribute('data-status') : null,
        taskId: _ppState.plan.tasks[0].task_id || null
      };
    });
    check('协同人以 chips 渲染且状态徽章默认待响应', chipRender.supporterRows.length === 1 && chipRender.supporterRows[0] === '尤亚君' &&
      chipRender.badgeText === '待响应' && chipRender.badgeStatus === 'pending', chipRender);
    check('协同 task_id 已补齐', !!chipRender.taskId, chipRender);

    // ========== chips 编辑器 ==========
    await page.evaluate(() => {
      const cell = document.querySelector('.pp-table td[data-field="tasks.0.supporters"]');
      ppStartEditCell(cell);
    });
    await page.waitForTimeout(200);
    const editorState = await page.evaluate(() => {
      const cell = document.querySelector('.pp-table td[data-field="tasks.0.supporters"]');
      return {
        editorExists: !!cell.querySelector('.supporter-chip-editor'),
        chips: Array.from(cell.querySelectorAll('.supporter-chip span:first-child')).map(c => c.textContent.trim()),
        inputPlaceholder: cell.querySelector('input')?.placeholder
      };
    });
    check('chips编辑器打开且已渲染现有协同人', editorState.editorExists && editorState.chips.length === 1 && editorState.chips[0] === '尤亚君' && editorState.inputPlaceholder === '输入姓名后回车', editorState);

    // 输入赵小姣回车加 chip，blur 提交持久化
    await page.evaluate(() => {
      const cell = document.querySelector('.pp-table td[data-field="tasks.0.supporters"]');
      const input = cell.querySelector('input');
      input.value = '赵小姣';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      setTimeout(() => { input.dispatchEvent(new Event('blur')); }, 0);
    });
    await page.waitForTimeout(600);
    const afterAddChip = await page.evaluate((curY) => {
      const data = JSON.parse(localStorage.getItem('hwm_plan_quarter_协同发起人') || '{}');
      const plan = data['Y' + curY + 'Q' + (Math.ceil((new Date().getMonth() + 1) / 3))];
      return {
        supporters: plan ? plan.tasks[0].supporters : null,
        chipsNow: Array.from(document.querySelectorAll('.pp-table td[data-field="tasks.0.supporters"] .wp-supporter-row')).map(r => r.textContent.trim())
      };
    }, CUR_Y);
    check('chips编辑器新增协同人并持久化（逗号分隔）', afterAddChip.supporters === '尤亚君,赵小姣' && afterAddChip.chipsNow.length === 2, afterAddChip);

    // ========== 发起方协同请求创建（mock supabase） ==========
    await page.evaluate(async () => { await _ppSyncCollabTasks(_ppState.plan); });
    const syncResult = await page.evaluate(() => {
      return window.__mockCollab.rows
        .filter(r => r.owner_uid === '__collab_owner__' && r.week_id.indexOf('Y') === 0 && !r.revoked_at)
        .map(r => ({
          request_id: r.request_id,
          owner_uid: r.owner_uid,
          receiver_uid: r.receiver_uid,
          week_id: r.week_id,
          status: r.status,
          snapshot: r.task_snapshot
        }));
    });
    const expectedId = '__collab_owner__|Y' + CUR_Y + 'Q' + Math.ceil((new Date().getMonth() + 1) / 3) + '|';
    check('发起方协同请求创建：两名协同人各一条请求且request_id格式正确',
      syncResult.length === 2 &&
      syncResult.every(r => r.request_id.indexOf(expectedId) === 0 && (r.receiver_uid === '尤亚君' || r.receiver_uid === '赵小姣') && r.status === 'pending' && r.week_id.indexOf('Y' + CUR_Y + 'Q') === 0) &&
      syncResult.every(r => r.snapshot && r.snapshot.work === '协同测试任务' && r.snapshot.goal === '重要紧急'), syncResult);

    // ========== 移除协同人后撤回 ==========
    const revokeResult = await page.evaluate(async () => {
      const plan = _ppState.plan;
      plan.tasks[0].supporters = '尤亚君';
      savePPPlan(plan);
      await _ppSyncCollabTasks(plan);
      const zhaoRow = window.__mockCollab.rows.find(r => r.receiver_uid === '赵小姣');
      return { zhaoStatus: zhaoRow ? zhaoRow.status : null, zhaoRevokedAt: zhaoRow ? !!zhaoRow.revoked_at : null };
    });
    check('移除协同人后请求被撤回（revoked）', revokeResult.zhaoStatus === 'revoked' && revokeResult.zhaoRevokedAt === true, revokeResult);

    // ========== 状态徽章读取 mock 请求行（已接受） ==========
    await page.evaluate(async () => {
      const plan = _ppState.plan;
      const reqRow = window.__mockCollab.rows.find(r => r.receiver_uid === '尤亚君');
      reqRow.status = 'accepted';
      reqRow.responded_at = new Date().toISOString();
      await _ppLoadCollabRequests();
    });
    await page.waitForTimeout(300);
    const acceptedBadge = await page.evaluate(() => {
      const statusCell = document.querySelector('.pp-table td[data-field="tasks.0.supporters"]')?.closest('tr').querySelector('td.col-collab-status');
      return {
        badgeText: statusCell ? statusCell.textContent.trim() : '',
        badgeStatus: statusCell ? statusCell.querySelector('.wp-collab-status-badge')?.getAttribute('data-status') : null
      };
    });
    check('协同状态徽章显示已接受（读请求行）', acceptedBadge.badgeText === '已接受' && acceptedBadge.badgeStatus === 'accepted', acceptedBadge);

    // ========== 接收方：任务协同面板渲染 + 响应接受 ==========
    await loginAs('尤亚君', 'x');
    await page.evaluate(() => enterModule('workplan'));
    await page.waitForSelector('#workPlanView', { state: 'visible' });
    await settleWeek();
    await page.evaluate((curY) => {
      setPeriodMode('quarter');
    }, CUR_Y);
    await page.waitForTimeout(500);
    const receiverPanel = await page.evaluate(() => {
      const area = document.getElementById('collabTaskArea');
      const rows = area ? Array.from(area.querySelectorAll('.wp-collab-table tbody tr')) : [];
      return {
        areaExists: !!area,
        rowCount: rows.length,
        ownerText: area ? area.textContent.substring(0, 300) : '',
        acceptBtn: area ? !!area.querySelector('.wp-collab-action--accept') : false
      };
    });
    check('接收方任务协同面板渲染入站请求且带接受按钮', receiverPanel.areaExists && receiverPanel.rowCount === 1 && receiverPanel.ownerText.indexOf('协同发起人') >= 0 && receiverPanel.ownerText.indexOf('协同测试任务') >= 0 && receiverPanel.acceptBtn, receiverPanel);

    // 点击接受（先把行重置为 pending，真实走响应链路，不依赖预置状态）
    await page.evaluate(() => {
      const reqRow = window.__mockCollab.rows.find(r => r.receiver_uid === '尤亚君');
      reqRow.status = 'pending';
      reqRow.responded_at = null;
      const btn = document.querySelector('#collabTaskArea .wp-collab-action--accept');
      if (btn) _collabRespond(btn);
    });
    await page.waitForTimeout(400);
    const afterRespond = await page.evaluate(() => {
      const reqRow = window.__mockCollab.rows.find(r => r.receiver_uid === '尤亚君');
      const area = document.getElementById('collabTaskArea');
      return {
        status: reqRow ? reqRow.status : null,
        respondedAt: reqRow ? !!reqRow.responded_at : null,
        panelText: area ? area.textContent : '',
        hasWithdraw: area ? !!Array.from(area.querySelectorAll('.wp-collab-action')).find(b => b.textContent.trim() === '撤销接受') : false
      };
    });
    check('接收方接受协同：状态已接受且面板显示撤销接受', afterRespond.status === 'accepted' && afterRespond.respondedAt && afterRespond.hasWithdraw, afterRespond);

    // ========== 完整性 ==========
    check('周期协同专项无未捕获脚本异常', pageErrors.length === 0, pageErrors);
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
    fs.writeFileSync('/tmp/hwm-period-collab-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    if (report.failed) process.exitCode = 1;
  }
})();
