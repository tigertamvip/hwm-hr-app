// ===== HWM HR - 合理化建议（原"建言献策"模块重设计）=====
// V0.7.2a：全员发布对公司发展的合理化建议。方向：产品技术/质量提升/降本增效/团队能力/风险防控/其他。
// 员工按方向选择入口发布，其他员工可审阅、点赞、跟进建议。
// 数据层：community.js（Supabase hwm_community 共享，localStorage 兜底）。
// 入口：loadKPIModule()（enterModule('kpi') 调用，保留原入口签名）。
// 注：原绩效目标考核模块代码已备份至 kpi.js.performance.bak 及 git 历史，可随时恢复。
// ============================================================

var _ideasState = { cat: 'all', view: 'list', posts: [], currentPost: null, composeOpen: false };

function _ideasIcon(name, size) {
  var s = size || 16;
  var p = {
    bulb: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z"/>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/>',
    comment: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    back: '<path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/>',
    send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'
  }[name] || '';
  return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px">' + p + '</svg>';
}
function _ideasEsc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function _ideasCat(key) { for (var i = 0; i < COMMUNITY_IDEAS_CATS.length; i++) if (COMMUNITY_IDEAS_CATS[i].key === key) return COMMUNITY_IDEAS_CATS[i]; return null; }

// ---- 入口（保留原 loadKPIModule 签名，enterModule('kpi') 调用）----
function loadKPIModule() {
  var view = document.getElementById('kpiView');
  if (!view) return;
  _ideasState.cat = 'all'; _ideasState.view = 'list'; _ideasState.composeOpen = false;
  _ideasRenderShell(view);
  cmSeedIfEmpty('ideas').then(function () { _ideasLoadList(); });
}

function _ideasRenderShell(view) {
  var html = '<div style="display:flex;flex-direction:column;height:100%;background:var(--bg)">';
  html += '<div style="padding:14px 24px;background:linear-gradient(rgba(2,49,77,.55),rgba(4,92,148,.45)),url(bg-guide.jpg?v=71gv) center 25%/cover no-repeat;flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:16px">';
  html += '<div style="display:flex;align-items:center;gap:10px"><span style="color:#fff">' + _ideasIcon('bulb', 20) + '</span><div><div style="font-size:16px;font-weight:600;color:#fff;letter-spacing:.3px">合理化建议</div><div style="font-size:11px;color:rgba(255,255,255,.7)">Rationalization Suggestions</div></div></div>';
  html += '<button onclick="goHome()" class="btn btn-return-mbo" style="margin:0">← 返回首页</button>';
  html += '</div>';
  html += '<div id="ideasMain" style="flex:1;overflow-y:auto;padding:18px 24px"></div>';
  html += '</div>';
  view.innerHTML = html;
}

function _ideasRenderTabs(counts) {
  var html = '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px">';
  var tabs = [{ key: 'all', label: '全部', color: '#3B7DB4' }].concat(COMMUNITY_IDEAS_CATS);
  for (var i = 0; i < tabs.length; i++) {
    var t = tabs[i], active = _ideasState.cat === t.key, cnt = (counts && counts[t.key]) || 0;
    html += '<div onclick="_ideasSelectCat(\'' + t.key + '\')" style="display:flex;align-items:center;gap:7px;padding:8px 14px;border-radius:20px;cursor:pointer;font-size:13px;border:1.5px solid ' + (active ? t.color : 'var(--border)') + ';background:' + (active ? t.color : 'var(--card)') + ';color:' + (active ? '#fff' : '#40566B') + ';font-weight:' + (active ? '600' : '400') + '">'
      + '<span style="width:8px;height:8px;border-radius:50%;background:' + (active ? '#fff' : t.color) + '"></span>' + _ideasEsc(t.label)
      + (cnt ? '<span style="font-size:11px;opacity:.8">(' + cnt + ')</span>' : '') + '</div>';
  }
  html += '</div>';
  return html;
}
function _ideasSelectCat(key) { _ideasState.cat = key; _ideasState.view = 'list'; _ideasLoadList(); }

function _ideasLoadList() {
  var main = document.getElementById('ideasMain'); if (!main) return;
  cmListPosts('ideas', null).then(function (all) {
    var counts = { all: all.length };
    for (var i = 0; i < all.length; i++) { counts[all[i].category] = (counts[all[i].category] || 0) + 1; }
    var html = '<div style="max-width:900px;margin:0 auto">';
    html += _ideasRenderTabs(counts);
    var catLabel = _ideasState.cat === 'all' ? '全部建议' : (_ideasCat(_ideasState.cat) || {}).label;
    html += '<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:14px">';
    html += '<div style="font-size:15px;font-weight:600;color:#0F2C4B">' + _ideasEsc(catLabel) + '</div>';
    html += '<button onclick="_ideasToggleCompose()" style="display:inline-flex;align-items:center;gap:6px;background:#3B7DB4;color:#fff;border:none;border-radius:4px;padding:8px 16px;font-size:13px;cursor:pointer;font-weight:500">' + _ideasIcon('plus', 14) + '我要提建议</button>';
    html += '</div>';
    if (_ideasState.composeOpen) html += _ideasComposeHtml();
    html += '<div id="ideasList"></div>';
    html += '</div>';
    main.innerHTML = html;
    _ideasState.posts = (_ideasState.cat === 'all') ? all : all.filter(function (p) { return p.category === _ideasState.cat; });
    _ideasRenderList();
  });
}
function _ideasRenderList() {
  var el = document.getElementById('ideasList'); if (!el) return;
  var posts = _ideasState.posts;
  if (!posts.length) {
    el.innerHTML = '<div style="padding:48px 20px;text-align:center;color:#9ca3af"><div style="opacity:.4;margin-bottom:8px">' + _ideasIcon('bulb', 36) + '</div><div style="font-size:13px">暂无建议，来提出第一条合理化建议吧</div></div>';
    return;
  }
  var html = '';
  for (var i = 0; i < posts.length; i++) {
    var p = posts[i], cat = _ideasCat(p.category) || { label: p.category, color: '#5A6B7D' };
    var excerpt = (p.content || '').replace(/\s+/g, ' ').slice(0, 130);
    html += '<div onclick="_ideasOpenDetail(' + p.id + ')" style="background:var(--card);border:1px solid var(--border);border-left:4px solid ' + cat.color + ';border-radius:6px;padding:14px 16px;margin-bottom:12px;cursor:pointer;transition:box-shadow .15s" onmouseover="this.style.boxShadow=\'0 2px 8px rgba(15,44,74,.08)\'" onmouseout="this.style.boxShadow=\'\'">';
    html += '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px">';
    html += '<div style="font-size:14px;font-weight:600;color:#0F2C4B;flex:1;min-width:0">' + _ideasEsc(p.title) + '</div>';
    html += '<span style="flex-shrink:0;font-size:11px;color:' + cat.color + ';background:' + cat.color + '18;border:1px solid ' + cat.color + '40;border-radius:3px;padding:2px 8px">' + _ideasEsc(cat.label) + '</span>';
    html += '</div>';
    if (excerpt) html += '<div style="font-size:12px;color:#797973;line-height:1.6;margin-bottom:8px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">' + _ideasEsc(excerpt) + '</div>';
    html += '<div style="display:flex;align-items:center;gap:14px;font-size:11px;color:#9ca3af">';
    html += '<span>' + _ideasEsc(p.author_name) + '</span><span>' + cmTimeAgo(p.created_at) + '</span>';
    html += '<span style="display:inline-flex;align-items:center;gap:3px;color:' + (p.liked_by.indexOf(cmCurrentUid()) >= 0 ? '#D64352' : '#9ca3af') + '">' + _ideasIcon('heart', 12) + ' ' + (p.likes || 0) + '</span>';
    html += '<span style="display:inline-flex;align-items:center;gap:3px">' + _ideasIcon('comment', 12) + ' ' + p.comments.length + ' 跟进</span>';
    html += '</div></div>';
  }
  el.innerHTML = html;
}

// ---- 发布建议 ----
function _ideasToggleCompose() { _ideasState.composeOpen = !_ideasState.composeOpen; _ideasLoadList(); }
function _ideasComposeHtml() {
  var html = '<div style="background:#F5F8FA;border:1px solid #E4EBF2;border-radius:6px;padding:16px;margin-bottom:16px">';
  html += '<div style="margin-bottom:10px"><label style="font-size:12px;color:#40566B;display:block;margin-bottom:6px">建议方向</label><div style="display:flex;gap:8px;flex-wrap:wrap">';
  for (var i = 0; i < COMMUNITY_IDEAS_CATS.length; i++) {
    var c = COMMUNITY_IDEAS_CATS[i], sel = _ideasState.cat === c.key;
    html += '<div class="ideas-cat-opt" data-key="' + c.key + '" onclick="_ideasComposeCat(\'' + c.key + '\')" style="padding:6px 12px;border-radius:16px;font-size:12px;cursor:pointer;border:1.5px solid ' + (sel ? c.color : 'var(--border)') + ';background:' + (sel ? c.color : '#fff') + ';color:' + (sel ? '#fff' : '#40566B') + '">' + _ideasEsc(c.label) + '</div>';
  }
  html += '</div></div>';
  html += '<input id="ideasComposeTitle" type="text" placeholder="建议标题…" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--border);border-radius:4px;font-size:14px;margin-bottom:10px">';
  html += '<textarea id="ideasComposeContent" rows="5" placeholder="具体建议内容（现状、建议做法、预期效果）…" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--border);border-radius:4px;font-size:13px;font-family:inherit;resize:vertical;margin-bottom:10px"></textarea>';
  html += '<div style="display:flex;gap:10px;justify-content:flex-end">';
  html += '<button onclick="_ideasToggleCompose()" style="background:#fff;border:1px solid var(--border);border-radius:4px;padding:8px 18px;font-size:13px;color:#40566B;cursor:pointer">取消</button>';
  html += '<button onclick="_ideasSubmitPost()" style="background:#3B7DB4;border:none;border-radius:4px;padding:8px 18px;font-size:13px;color:#fff;cursor:pointer;font-weight:500">提交建议</button>';
  html += '</div></div>';
  return html;
}
function _ideasComposeCat(key) {
  _ideasState.cat = key;
  var opts = document.querySelectorAll('.ideas-cat-opt');
  for (var i = 0; i < opts.length; i++) {
    var k = opts[i].getAttribute('data-key'), c = _ideasCat(k), on = k === key;
    opts[i].style.border = '1.5px solid ' + (on ? c.color : 'var(--border)');
    opts[i].style.background = on ? c.color : '#fff';
    opts[i].style.color = on ? '#fff' : '#40566B';
  }
}
function _ideasSubmitPost() {
  var title = (document.getElementById('ideasComposeTitle') || {}).value || '';
  var content = (document.getElementById('ideasComposeContent') || {}).value || '';
  title = title.trim(); content = content.trim();
  if (_ideasState.cat === 'all') { alert('请选择建议方向'); return; }
  if (!title) { alert('请填写建议标题'); return; }
  if (!content) { alert('请填写建议内容'); return; }
  cmCreatePost({
    module: 'ideas', category: _ideasState.cat, title: title, content: content,
    author_uid: cmCurrentUid(), author_name: cmCurrentName()
  }).then(function () { _ideasState.composeOpen = false; _ideasLoadList(); })
    .catch(function (e) { alert('提交失败：' + (e && e.message || e)); });
}

// ---- 详情 ----
function _ideasOpenDetail(id) {
  _cmGetPostById(id).then(function (p) { if (!p) return; _ideasState.currentPost = p; _ideasState.view = 'detail'; _ideasRenderDetail(); });
}
function _ideasRenderDetail() {
  var main = document.getElementById('ideasMain'); if (!main) return;
  var p = _ideasState.currentPost, cat = _ideasCat(p.category) || { label: p.category, color: '#5A6B7D' };
  var uid = cmCurrentUid(), liked = p.liked_by.indexOf(uid) >= 0, canDel = (p.author_uid === uid) || cmIsAdmin();
  var html = '<div style="max-width:760px;margin:0 auto">';
  html += '<div onclick="_ideasBackList()" style="display:inline-flex;align-items:center;gap:5px;font-size:13px;color:#3B7DB4;cursor:pointer;margin-bottom:14px">' + _ideasIcon('back', 14) + '返回列表</div>';
  html += '<div style="background:var(--card);border:1px solid var(--border);border-left:4px solid ' + cat.color + ';border-radius:6px;padding:20px 22px">';
  html += '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px">';
  html += '<div style="flex:1;min-width:0"><span style="display:inline-block;font-size:11px;color:' + cat.color + ';background:' + cat.color + '18;border:1px solid ' + cat.color + '40;border-radius:3px;padding:2px 8px;margin-bottom:8px">' + _ideasEsc(cat.label) + '</span>'
    + '<div style="font-size:19px;font-weight:600;color:#0F2C4B;line-height:1.4">' + _ideasEsc(p.title) + '</div></div>';
  if (canDel) html += '<button onclick="_ideasDeletePost(' + p.id + ')" title="删除" style="flex-shrink:0;background:none;border:none;color:#B4363C;cursor:pointer;padding:4px">' + _ideasIcon('trash', 16) + '</button>';
  html += '</div>';
  html += '<div style="font-size:12px;color:#9ca3af;margin:8px 0 16px">' + _ideasEsc(p.author_name) + ' · ' + cmTimeAgo(p.created_at) + '</div>';
  if (p.content) html += '<div style="font-size:14px;color:#33475B;line-height:1.8;white-space:pre-wrap;margin-bottom:16px">' + _ideasEsc(p.content) + '</div>';
  html += '<div style="display:flex;align-items:center;gap:10px;padding-top:14px;border-top:1px solid var(--border)">';
  html += '<button onclick="_ideasToggleLike(' + p.id + ')" style="display:inline-flex;align-items:center;gap:6px;background:' + (liked ? '#FDECEA' : '#fff') + ';border:1px solid ' + (liked ? '#F5C6C0' : 'var(--border)') + ';color:' + (liked ? '#D64352' : '#5A6B7D') + ';border-radius:20px;padding:6px 16px;font-size:13px;cursor:pointer">' + _ideasIcon('heart', 14) + ' ' + (p.likes || 0) + '</button>';
  html += '<span style="display:inline-flex;align-items:center;gap:5px;font-size:13px;color:#9ca3af">' + _ideasIcon('comment', 14) + ' ' + p.comments.length + ' 条跟进建议</span>';
  html += '</div></div>';
  html += '<div style="background:var(--card);border:1px solid var(--border);border-radius:6px;padding:16px 22px;margin-top:14px">';
  html += '<div style="font-size:13px;font-weight:600;color:#0F2C4B;margin-bottom:12px">跟进建议（' + p.comments.length + '）</div>';
  if (!p.comments.length) html += '<div style="font-size:12px;color:#9ca3af;padding:8px 0 12px">还没有跟进建议，来补充你的想法</div>';
  for (var i = 0; i < p.comments.length; i++) {
    var cm = p.comments[i];
    html += '<div style="padding:9px 0;border-bottom:1px solid #F0F2F5"><div style="display:flex;align-items:center;gap:8px;margin-bottom:3px"><span style="font-size:12px;font-weight:600;color:#33475B">' + _ideasEsc(cm.name) + '</span><span style="font-size:11px;color:#B9C4CE">' + cmTimeAgo(cm.ts) + '</span></div><div style="font-size:13px;color:#40566B;line-height:1.6;white-space:pre-wrap">' + _ideasEsc(cm.text) + '</div></div>';
  }
  html += '<div style="display:flex;gap:8px;margin-top:12px">';
  html += '<input id="ideasCommentInput" type="text" placeholder="写下你的跟进建议…" style="flex:1;padding:9px 12px;border:1px solid var(--border);border-radius:4px;font-size:13px" onkeydown="if(event.key===\'Enter\')_ideasAddComment(' + p.id + ')">';
  html += '<button onclick="_ideasAddComment(' + p.id + ')" style="display:inline-flex;align-items:center;gap:5px;background:#3B7DB4;border:none;border-radius:4px;padding:9px 16px;font-size:13px;color:#fff;cursor:pointer">' + _ideasIcon('send', 13) + '发表</button>';
  html += '</div></div></div>';
  main.innerHTML = html;
}
function _ideasBackList() { _ideasState.view = 'list'; _ideasLoadList(); }
function _ideasToggleLike(id) {
  cmToggleLike(id, cmCurrentUid()).then(function () { _cmGetPostById(id).then(function (p) { if (p) { _ideasState.currentPost = p; _ideasRenderDetail(); } }); });
}
function _ideasAddComment(id) {
  var input = document.getElementById('ideasCommentInput'); if (!input) return;
  var text = input.value.trim(); if (!text) return;
  cmAddComment(id, { uid: cmCurrentUid(), name: cmCurrentName(), text: text }).then(function () {
    _cmGetPostById(id).then(function (p) { if (p) { _ideasState.currentPost = p; _ideasRenderDetail(); } });
  });
}
function _ideasDeletePost(id) {
  if (!confirm('确定删除这条建议吗？')) return;
  cmDeletePost(id).then(function () { _ideasBackList(); });
}
