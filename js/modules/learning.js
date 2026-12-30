// ===== HWM HR - 学习中心 =====
// V0.7.2a：员工交流学习心得的场所。五大板块：制度中心(管理员发PDF)/好文推荐/读书心得/奇思妙想/话题探讨。
// 数据层：community.js（Supabase hwm_community 共享，localStorage 兜底）。
// 入口：initLearning(container)（enterModule('learning') 调用）。
// =============================================

var _learnState = { cat: 'policy', view: 'list', posts: [], currentPost: null, composeOpen: false, pdfData: '', pdfName: '' };

// ---- 线性图标（stroke currentColor, 与程序图标规范一致）----
function _learnIcon(name, size) {
  var s = size || 16;
  var p = {
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
    bookOpen: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    bulb: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z"/>',
    chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/>',
    comment: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    back: '<path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/>',
    send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'
  }[name] || '';
  return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px">' + p + '</svg>';
}
function _learnEsc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function _learnCat(key) { for (var i = 0; i < COMMUNITY_LEARNING_CATS.length; i++) if (COMMUNITY_LEARNING_CATS[i].key === key) return COMMUNITY_LEARNING_CATS[i]; return COMMUNITY_LEARNING_CATS[0]; }

// ---- 入口 ----
function initLearning(container) {
  if (!container) return;
  _learnState.cat = 'policy'; _learnState.view = 'list'; _learnState.composeOpen = false;
  _learnRenderShell(container);
  cmSeedIfEmpty('learning').then(function () { _learnLoadList(); });
}

function _learnRenderShell(container) {
  var html = '<div style="display:flex;height:100%;min-height:0;background:var(--bg)">';
  html += '<div id="learnSidebar" style="width:200px;flex-shrink:0;border-right:1px solid var(--border);background:var(--card);overflow-y:auto;padding:14px 10px;display:flex;flex-direction:column;gap:8px"></div>';
  html += '<div id="learnMain" style="flex:1;overflow-y:auto;padding:20px 24px"></div>';
  html += '</div>';
  container.innerHTML = html;
  _learnRenderSidebar();
}
function _learnRenderSidebar() {
  var sb = document.getElementById('learnSidebar'); if (!sb) return;
  var html = '<div style="padding:2px 6px 10px;font-size:12px;color:var(--text-hint);font-weight:500">板块导航</div>';
  for (var i = 0; i < COMMUNITY_LEARNING_CATS.length; i++) {
    var c = COMMUNITY_LEARNING_CATS[i], active = _learnState.cat === c.key;
    html += '<div onclick="_learnSelectCat(\'' + c.key + '\')" style="display:flex;align-items:center;gap:9px;padding:9px 10px;border-radius:4px;cursor:pointer;font-size:13px;border:1px solid ' + (active ? '#3B7DB4' : 'transparent') + ';background:' + (active ? '#EAF3FB' : 'transparent') + ';color:' + (active ? '#1D4E79' : '#40566B') + ';font-weight:' + (active ? '600' : '400') + '">'
      + '<span style="color:' + (active ? '#3B7DB4' : '#8AA0B4') + '">' + _learnIcon(c.icon, 16) + '</span>' + _learnEsc(c.label) + '</div>';
  }
  sb.innerHTML = html;
}
function _learnSelectCat(key) { _learnState.cat = key; _learnState.view = 'list'; _learnRenderSidebar(); _learnLoadList(); }

function _learnLoadList() {
  var main = document.getElementById('learnMain'); if (!main) return;
  var c = _learnCat(_learnState.cat);
  var isMine = (_learnState.cat === 'mine');
  var canPost = isMine ? false : ((_learnState.cat !== 'policy') || cmIsAdmin());
  var html = '<div style="max-width:860px;margin:0 auto">';
  html += '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:16px">';
  html += '<div><div style="font-size:18px;font-weight:600;color:#0F2C4B;display:flex;align-items:center;gap:8px"><span style="color:#3B7DB4">' + _learnIcon(c.icon, 20) + '</span>' + _learnEsc(c.label) + '</div>'
    + '<div style="font-size:12px;color:#797973;margin-top:4px">' + _learnEsc(c.desc) + '</div></div>';
  if (canPost) html += '<button onclick="_learnOpenCompose()" style="flex-shrink:0;display:inline-flex;align-items:center;gap:6px;background:#3B7DB4;color:#fff;border:none;border-radius:4px;padding:8px 16px;font-size:13px;cursor:pointer;font-weight:500">' + _learnIcon('plus', 14) + (_learnState.cat === 'policy' ? '发布制度' : '发布') + '</button>';
  html += '</div>';
  if (_learnState.composeOpen) html += _learnComposeHtml();
  html += '<div id="learnList"><div style="padding:40px;text-align:center;color:#9ca3af;font-size:13px">加载中…</div></div>';
  html += '</div>';
  main.innerHTML = html;
  // ★ V0.7.2g：「我的建议」板块——拉全部学习板块帖子，仅保留本人发布（跨板块汇总）
  var listPromise = isMine
    ? cmListPosts('learning', null).then(function (all) { return all.filter(function (p) { return p.author_uid === cmCurrentUid(); }); })
    : cmListPosts('learning', _learnState.cat);
  listPromise.then(function (posts) {
    _learnState.posts = posts;
    _learnRenderList();
  });
}
function _learnRenderList() {
  var el = document.getElementById('learnList'); if (!el) return;
  var posts = _learnState.posts;
  if (!posts.length) {
    var emptyText = (_learnState.cat === 'mine') ? '你还没有发布过内容' : '暂无内容，来发布第一条吧';
    el.innerHTML = '<div style="padding:48px 20px;text-align:center;color:#9ca3af"><div style="font-size:32px;opacity:.4;margin-bottom:8px">' + _learnIcon(_learnCat(_learnState.cat).icon, 36) + '</div><div style="font-size:13px">' + emptyText + '</div></div>';
    return;
  }
  var html = '';
  for (var i = 0; i < posts.length; i++) {
    var p = posts[i];
    var excerpt = (p.content || '').replace(/\s+/g, ' ').slice(0, 120);
    html += '<div onclick="_learnOpenDetail(' + p.id + ')" style="background:var(--card);border:1px solid var(--border);border-radius:6px;padding:14px 16px;margin-bottom:12px;cursor:pointer;transition:box-shadow .15s,border-color .15s" onmouseover="this.style.boxShadow=\'0 2px 8px rgba(15,44,74,.08)\';this.style.borderColor=\'#C7DDEC\'" onmouseout="this.style.boxShadow=\'\';this.style.borderColor=\'var(--border)\'">';
    html += '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px">';
    html += '<div style="font-size:14px;font-weight:600;color:#0F2C4B;flex:1;min-width:0">' + _learnEsc(p.title || '（无标题）') + '</div>';
    if (p.file_url) html += '<span style="flex-shrink:0;font-size:11px;color:#B4661B;background:#FDF3E7;border:1px solid #F0DDC0;border-radius:3px;padding:1px 6px">PDF</span>';
    // ★ V0.7.2g：「我的建议」板块——跨板块汇总，标注每条所属板块
    if (_learnState.cat === 'mine') { var pc = _learnCat(p.category); html += '<span style="flex-shrink:0;font-size:11px;color:#3B7DB4;background:#EAF3FB;border:1px solid #C7DDEC;border-radius:3px;padding:1px 6px">' + _learnEsc(pc.label) + '</span>'; }
    html += '</div>';
    if (excerpt) html += '<div style="font-size:12px;color:#797973;line-height:1.6;margin-bottom:8px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">' + _learnEsc(excerpt) + '</div>';
    html += '<div style="display:flex;align-items:center;gap:14px;font-size:11px;color:#9ca3af">';
    html += '<span>' + _learnEsc(p.author_name) + '</span><span>' + cmTimeAgo(p.created_at) + '</span>';
    html += '<span style="display:inline-flex;align-items:center;gap:3px;color:' + (p.liked_by.indexOf(cmCurrentUid()) >= 0 ? '#D64352' : '#9ca3af') + '">' + _learnIcon('heart', 12) + ' ' + (p.likes || 0) + '</span>';
    html += '<span style="display:inline-flex;align-items:center;gap:3px">' + _learnIcon('comment', 12) + ' ' + (p.comments.length) + '</span>';
    html += '</div></div>';
  }
  el.innerHTML = html;
}

// ---- 发帖 ----
function _learnOpenCompose() { _learnState.composeOpen = true; _learnState.pdfData = ''; _learnState.pdfName = ''; _learnLoadList(); }
function _learnCloseCompose() { _learnState.composeOpen = false; _learnLoadList(); }
function _learnComposeHtml() {
  var isPolicy = _learnState.cat === 'policy';
  var html = '<div style="background:#F5F8FA;border:1px solid #E4EBF2;border-radius:6px;padding:16px;margin-bottom:16px">';
  html += '<input id="learnComposeTitle" type="text" placeholder="标题…" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--border);border-radius:4px;font-size:14px;margin-bottom:10px">';
  html += '<textarea id="learnComposeContent" rows="' + (isPolicy ? 3 : 5) + '" placeholder="' + (isPolicy ? '制度说明（可选）…' : '内容…') + '" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--border);border-radius:4px;font-size:13px;font-family:inherit;resize:vertical;margin-bottom:10px"></textarea>';
  if (isPolicy) {
    html += '<div style="margin-bottom:10px"><label style="display:inline-flex;align-items:center;gap:6px;background:#fff;border:1px dashed #B9CBD9;border-radius:4px;padding:8px 14px;font-size:12px;color:#3B7DB4;cursor:pointer">' + _learnIcon('doc', 14) + '上传 PDF 文件<input type="file" accept="application/pdf" style="display:none" onchange="_learnPdfChange(this)"></label> <span id="learnPdfName" style="font-size:12px;color:#797973;margin-left:8px">未选择文件</span></div>';
  }
  html += '<div style="display:flex;gap:10px;justify-content:flex-end">';
  html += '<button onclick="_learnCloseCompose()" style="background:#fff;border:1px solid var(--border);border-radius:4px;padding:8px 18px;font-size:13px;color:#40566B;cursor:pointer">取消</button>';
  html += '<button onclick="_learnSubmitPost()" style="background:#3B7DB4;border:none;border-radius:4px;padding:8px 18px;font-size:13px;color:#fff;cursor:pointer;font-weight:500">发布</button>';
  html += '</div></div>';
  return html;
}
function _learnPdfChange(input) {
  var f = input.files && input.files[0]; if (!f) return;
  if (f.size > 4 * 1024 * 1024) { alert('PDF 文件过大，请小于 4MB'); input.value = ''; return; }
  var reader = new FileReader();
  reader.onload = function (e) {
    _learnState.pdfData = e.target.result; _learnState.pdfName = f.name;
    var el = document.getElementById('learnPdfName'); if (el) el.textContent = f.name;
  };
  reader.readAsDataURL(f);
}
function _learnSubmitPost() {
  var title = (document.getElementById('learnComposeTitle') || {}).value || '';
  var content = (document.getElementById('learnComposeContent') || {}).value || '';
  title = title.trim(); content = content.trim();
  if (!title) { alert('请填写标题'); return; }
  if (_learnState.cat === 'policy' && !_learnState.pdfData) { alert('请上传制度 PDF 文件'); return; }
  if (_learnState.cat !== 'policy' && !content) { alert('请填写内容'); return; }
  cmCreatePost({
    module: 'learning', category: _learnState.cat, title: title, content: content,
    author_uid: cmCurrentUid(), author_name: cmCurrentName(),
    file_url: _learnState.pdfData || '', file_name: _learnState.pdfName || ''
  }).then(function () {
    _learnState.composeOpen = false; _learnState.pdfData = ''; _learnState.pdfName = '';
    _learnLoadList();
  }).catch(function (e) { alert('发布失败：' + (e && e.message || e)); });
}

// ---- 详情 ----
function _learnOpenDetail(id) {
  _cmGetPostById(id).then(function (p) {
    if (!p) return;
    _learnState.currentPost = p; _learnState.view = 'detail';
    _learnRenderDetail();
  });
}
function _learnRenderDetail() {
  var main = document.getElementById('learnMain'); if (!main) return;
  var p = _learnState.currentPost, c = _learnCat(p.category);
  var uid = cmCurrentUid(), liked = p.liked_by.indexOf(uid) >= 0;
  var canDel = (p.author_uid === uid) || cmIsAdmin();
  var html = '<div style="max-width:760px;margin:0 auto">';
  html += '<div onclick="_learnBackList()" style="display:inline-flex;align-items:center;gap:5px;font-size:13px;color:#3B7DB4;cursor:pointer;margin-bottom:14px">' + _learnIcon('back', 14) + '返回' + _learnEsc(c.label) + '</div>';
  html += '<div style="background:var(--card);border:1px solid var(--border);border-radius:6px;padding:20px 22px">';
  html += '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px">';
  html += '<div style="font-size:19px;font-weight:600;color:#0F2C4B;line-height:1.4;flex:1;min-width:0">' + _learnEsc(p.title) + '</div>';
  if (canDel) html += '<button onclick="_learnDeletePost(' + p.id + ')" title="删除" style="flex-shrink:0;background:none;border:none;color:#B4363C;cursor:pointer;padding:4px">' + _learnIcon('trash', 16) + '</button>';
  html += '</div>';
  html += '<div style="font-size:12px;color:#9ca3af;margin:8px 0 16px">' + _learnEsc(p.author_name) + ' · ' + cmTimeAgo(p.created_at) + '</div>';
  if (p.content) html += '<div style="font-size:14px;color:#33475B;line-height:1.8;white-space:pre-wrap;margin-bottom:16px">' + _learnEsc(p.content) + '</div>';
  if (p.file_url) {
    html += '<a href="' + p.file_url + '" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:7px;background:#FDF3E7;border:1px solid #F0DDC0;border-radius:4px;padding:10px 16px;font-size:13px;color:#B4661B;text-decoration:none;margin-bottom:16px">' + _learnIcon('doc', 16) + '查阅 PDF：' + _learnEsc(p.file_name || '制度文件') + '</a>';
  }
  html += '<div style="display:flex;align-items:center;gap:10px;padding-top:14px;border-top:1px solid var(--border)">';
  html += '<button onclick="_learnToggleLike(' + p.id + ')" style="display:inline-flex;align-items:center;gap:6px;background:' + (liked ? '#FDECEA' : '#fff') + ';border:1px solid ' + (liked ? '#F5C6C0' : 'var(--border)') + ';color:' + (liked ? '#D64352' : '#5A6B7D') + ';border-radius:20px;padding:6px 16px;font-size:13px;cursor:pointer">' + _learnIcon('heart', 14) + ' ' + (p.likes || 0) + '</button>';
  html += '<span style="display:inline-flex;align-items:center;gap:5px;font-size:13px;color:#9ca3af">' + _learnIcon('comment', 14) + ' ' + p.comments.length + ' 条' + (p.category === 'policy' ? '讨论' : '跟帖') + '</span>';
  html += '</div></div>';
  // 评论区
  html += '<div style="background:var(--card);border:1px solid var(--border);border-radius:6px;padding:16px 22px;margin-top:14px">';
  html += '<div style="font-size:13px;font-weight:600;color:#0F2C4B;margin-bottom:12px">' + (p.category === 'policy' ? '讨论' : '跟帖') + '（' + p.comments.length + '）</div>';
  html += '<div id="learnCommentList">';
  if (!p.comments.length) html += '<div style="font-size:12px;color:#9ca3af;padding:8px 0 12px">还没有' + (p.category === 'policy' ? '讨论' : '跟帖') + '，来说两句吧</div>';
  for (var i = 0; i < p.comments.length; i++) {
    var cm = p.comments[i];
    html += '<div style="padding:9px 0;border-bottom:1px solid #F0F2F5"><div style="display:flex;align-items:center;gap:8px;margin-bottom:3px"><span style="font-size:12px;font-weight:600;color:#33475B">' + _learnEsc(cm.name) + '</span><span style="font-size:11px;color:#B9C4CE">' + cmTimeAgo(cm.ts) + '</span></div><div style="font-size:13px;color:#40566B;line-height:1.6;white-space:pre-wrap">' + _learnEsc(cm.text) + '</div></div>';
  }
  html += '</div>';
  html += '<div style="display:flex;gap:8px;margin-top:12px">';
  html += '<input id="learnCommentInput" type="text" placeholder="写下你的' + (p.category === 'policy' ? '讨论' : '跟帖') + '…" style="flex:1;padding:9px 12px;border:1px solid var(--border);border-radius:4px;font-size:13px" onkeydown="if(event.key===\'Enter\')_learnAddComment(' + p.id + ')">';
  html += '<button onclick="_learnAddComment(' + p.id + ')" style="display:inline-flex;align-items:center;gap:5px;background:#3B7DB4;border:none;border-radius:4px;padding:9px 16px;font-size:13px;color:#fff;cursor:pointer">' + _learnIcon('send', 13) + '发表</button>';
  html += '</div></div></div>';
  main.innerHTML = html;
}
function _learnBackList() { _learnState.view = 'list'; _learnLoadList(); }
function _learnToggleLike(id) {
  cmToggleLike(id, cmCurrentUid()).then(function () { _cmGetPostById(id).then(function (p) { if (p) { _learnState.currentPost = p; _learnRenderDetail(); } }); });
}
function _learnAddComment(id) {
  var input = document.getElementById('learnCommentInput'); if (!input) return;
  var text = input.value.trim(); if (!text) return;
  cmAddComment(id, { uid: cmCurrentUid(), name: cmCurrentName(), text: text }).then(function () {
    _cmGetPostById(id).then(function (p) { if (p) { _learnState.currentPost = p; _learnRenderDetail(); } });
  });
}
function _learnDeletePost(id) {
  if (!confirm('确定删除这条内容吗？')) return;
  cmDeletePost(id).then(function () { _learnBackList(); });
}
