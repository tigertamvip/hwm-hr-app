// ===== HWM HR - 社区数据引擎（学习中心 / 建言献策 共用）=====
// V0.7.2a：统一帖子/点赞/评论存储。优先 Supabase hwm_community 表（全员实时共享），
// 表未建时自动降级 localStorage（本机可用，建表后无缝切换共享）。
// 数据模型：单表 hwm_community —— module(learning/ideas) + category 区分板块。
// =====================================================================

var COMMUNITY_TABLE = 'hwm_community';
var COMMUNITY_LOCAL_KEY = 'hwm_community_local_v1';

// 板块定义（★ Tiger 2026-12-30 V0.7.2g：六板块——优秀案例/我的建议/制度检索/好书推荐/创意交流/心声论坛）
var COMMUNITY_LEARNING_CATS = [
  { key: 'book', label: '优秀案例', desc: '分享优秀工作案例与实践经验，供同事借鉴', icon: 'star' },
  { key: 'mine', label: '我的建议', desc: '我发布的全部内容汇总（跨板块）', icon: 'user' },
  { key: 'policy', label: '制度检索', desc: '重要制度文件，由系统管理员发布 PDF 供查阅', icon: 'book' },
  { key: 'article', label: '好书推荐', desc: '分享读到的好书、好文章，供同事学习', icon: 'doc' },
  { key: 'idea', label: '创意交流', desc: '分享工作中的好点子、好想法，共同交流', icon: 'bulb' },
  { key: 'topic', label: '心声论坛', desc: '发起话题，与同事畅所欲言、共同探讨', icon: 'chat' }
];
var COMMUNITY_IDEAS_CATS = [
  { key: 'tech', label: '产品技术方向', color: '#2F6FA8' },
  { key: 'quality', label: '质量提升方向', color: '#0F6E56' },
  { key: 'cost', label: '降本增效方向', color: '#B4661B' },
  { key: 'team', label: '团队能力方向', color: '#6B4FA8' },
  { key: 'risk', label: '风险防控方向', color: '#B4363C' },
  { key: 'other', label: '其他方向', color: '#5A6B7D' }
];

// ---- 存储后端探测：Supabase 可用则共享，否则 localStorage ----
var _cmBackend = null; // 'supabase' | 'local'
var _cmBackendPromise = null;

function _cmSupabase() {
  return (typeof supabase !== 'undefined' && supabase && supabase.from) ? supabase
    : (typeof window !== 'undefined' && window.supabaseClient) ? window.supabaseClient : null;
}

function _cmLocalRead() {
  try { var raw = localStorage.getItem(COMMUNITY_LOCAL_KEY); return raw ? JSON.parse(raw) : []; } catch (e) { return []; }
}
function _cmLocalWrite(list) {
  try { localStorage.setItem(COMMUNITY_LOCAL_KEY, JSON.stringify(list)); } catch (e) { console.warn('[community] localStorage 写入失败（可能超容）:', e); }
}
function _cmNextLocalId(list) {
  var max = 0; for (var i = 0; i < list.length; i++) { var id = list[i].id || 0; if (id > max) max = id; } return max + 1;
}

// 探测后端（一次性，带缓存）
function _cmDetect() {
  if (_cmBackend) return Promise.resolve(_cmBackend);
  if (_cmBackendPromise) return _cmBackendPromise;
  var sb = _cmSupabase();
  if (!sb) { _cmBackend = 'local'; return Promise.resolve('local'); }
  _cmBackendPromise = sb.from(COMMUNITY_TABLE).select('id', { head: true, count: 'exact' }).limit(1)
    .then(function (resp) {
      if (resp.error) {
        // 42P01 表不存在 / 404 → 降级 local
        _cmBackend = 'local';
        console.warn('[community] Supabase 表 ' + COMMUNITY_TABLE + ' 未就绪，已降级本机存储。执行 sql/20261229_community.sql 后即切换全员共享。', resp.error.message || resp.error);
      } else {
        _cmBackend = 'supabase';
      }
      return _cmBackend;
    })
    .catch(function () { _cmBackend = 'local'; return 'local'; });
  return _cmBackendPromise;
}

function _cmRowToPost(r) {
  return {
    id: r.id, module: r.module, category: r.category,
    title: r.title || '', content: r.content || '',
    author_uid: r.author_uid || '', author_name: r.author_name || '',
    file_url: r.file_url || '', file_name: r.file_name || '',
    likes: r.likes || 0, liked_by: Array.isArray(r.liked_by) ? r.liked_by : [],
    comments: Array.isArray(r.comments) ? r.comments : [],
    created_at: r.created_at || '', updated_at: r.updated_at || ''
  };
}

// ---- 读取帖子列表 ----
function cmListPosts(module, category) {
  return _cmDetect().then(function (backend) {
    if (backend === 'supabase') {
      var q = _cmSupabase().from(COMMUNITY_TABLE).select('*').eq('module', module);
      if (category) q = q.eq('category', category);
      return q.order('created_at', { ascending: false }).limit(200).then(function (resp) {
        if (resp.error) { console.warn('[community] listPosts error', resp.error); return []; }
        return (resp.data || []).map(_cmRowToPost);
      });
    }
    var all = _cmLocalRead().filter(function (p) { return p.module === module && (!category || p.category === category); });
    all.sort(function (a, b) { return (b.created_at || '').localeCompare(a.created_at || ''); });
    return all;
  });
}

// ---- 创建帖子 ----
function cmCreatePost(post) {
  var sb = _cmSupabase();
  var nowIso = new Date().toISOString();
  var row = {
    module: post.module, category: post.category,
    title: post.title || '', content: post.content || '',
    author_uid: post.author_uid || '', author_name: post.author_name || '',
    file_url: post.file_url || '', file_name: post.file_name || '',
    likes: 0, liked_by: [], comments: [], created_at: nowIso, updated_at: nowIso
  };
  return _cmDetect().then(function (backend) {
    if (backend === 'supabase') {
      return sb.from(COMMUNITY_TABLE).insert(row).select().single().then(function (resp) {
        if (resp.error) throw resp.error;
        return _cmRowToPost(resp.data);
      });
    }
    var all = _cmLocalRead();
    row.id = _cmNextLocalId(all);
    all.push(row);
    _cmLocalWrite(all);
    return _cmRowToPost(row);
  });
}

function _cmGetPostById(id) {
  return _cmDetect().then(function (backend) {
    if (backend === 'supabase') {
      return _cmSupabase().from(COMMUNITY_TABLE).select('*').eq('id', id).single().then(function (resp) {
        if (resp.error) throw resp.error; return _cmRowToPost(resp.data);
      });
    }
    var all = _cmLocalRead();
    for (var i = 0; i < all.length; i++) { if (String(all[i].id) === String(id)) return all[i]; }
    return null;
  });
}

// ---- 点赞（切换，每人一票）----
function cmToggleLike(id, uid) {
  return _cmGetPostById(id).then(function (post) {
    if (!post) return null;
    var liked = post.liked_by.indexOf(uid) >= 0;
    var newLiked = liked ? post.liked_by.filter(function (u) { return u !== uid; }) : post.liked_by.concat([uid]);
    var newLikes = newLiked.length;
    return _cmDetect().then(function (backend) {
      if (backend === 'supabase') {
        return _cmSupabase().from(COMMUNITY_TABLE).update({ liked_by: newLiked, likes: newLikes, updated_at: new Date().toISOString() }).eq('id', id)
          .then(function (resp) { if (resp.error) console.warn('[community] like error', resp.error); return { liked: !liked, likes: newLikes }; });
      }
      var all = _cmLocalRead();
      for (var i = 0; i < all.length; i++) { if (String(all[i].id) === String(id)) { all[i].liked_by = newLiked; all[i].likes = newLikes; all[i].updated_at = new Date().toISOString(); } }
      _cmLocalWrite(all);
      return { liked: !liked, likes: newLikes };
    });
  });
}

// ---- 发表评论 / 跟进建议 ----
function cmAddComment(id, comment) {
  return _cmGetPostById(id).then(function (post) {
    if (!post) return null;
    var comments = post.comments.concat([{ uid: comment.uid, name: comment.name, text: comment.text, ts: new Date().toISOString() }]);
    return _cmDetect().then(function (backend) {
      if (backend === 'supabase') {
        return _cmSupabase().from(COMMUNITY_TABLE).update({ comments: comments, updated_at: new Date().toISOString() }).eq('id', id)
          .then(function (resp) { if (resp.error) console.warn('[community] comment error', resp.error); return comments; });
      }
      var all = _cmLocalRead();
      for (var i = 0; i < all.length; i++) { if (String(all[i].id) === String(id)) { all[i].comments = comments; all[i].updated_at = new Date().toISOString(); } }
      _cmLocalWrite(all);
      return comments;
    });
  });
}

// ---- 删除帖子（作者本人或管理员）----
function cmDeletePost(id) {
  return _cmDetect().then(function (backend) {
    if (backend === 'supabase') {
      return _cmSupabase().from(COMMUNITY_TABLE).delete().eq('id', id).then(function (resp) { return !resp.error; });
    }
    var all = _cmLocalRead().filter(function (p) { return String(p.id) !== String(id); });
    _cmLocalWrite(all);
    return true;
  });
}

// ---- 工具：当前用户显示名 ----
function cmCurrentName() {
  try { return (typeof currentUser !== 'undefined' && currentUser && currentUser.name) || '匿名'; } catch (e) { return '匿名'; }
}
function cmCurrentUid() {
  try { return (typeof currentUser !== 'undefined' && currentUser && (currentUser._uid || currentUser.name)) || cmCurrentName(); } catch (e) { return 'anonymous'; }
}
function cmIsAdmin() {
  try {
    if (typeof hasPermission === 'function' && hasPermission('maintenance')) return true;
    if (typeof currentUser !== 'undefined' && currentUser && (currentUser.role === 'admin' || currentUser.role === 'data_admin')) return true;
  } catch (e) { }
  return false;
}

// ---- 相对时间 ----
function cmTimeAgo(iso) {
  if (!iso) return '';
  var t = new Date(iso).getTime(); if (isNaN(t)) return '';
  var diff = Date.now() - t; var m = Math.floor(diff / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return m + ' 分钟前';
  var h = Math.floor(m / 60); if (h < 24) return h + ' 小时前';
  var d = Math.floor(h / 24); if (d < 30) return d + ' 天前';
  var dt = new Date(t); return dt.getFullYear() + '-' + ('0' + (dt.getMonth() + 1)).slice(-2) + '-' + ('0' + dt.getDate()).slice(-2);
}

// ---- 种子数据（首次为空时注入，便于开箱体验；建表/共享后可删）----
function cmSeedIfEmpty(module) {
  return cmListPosts(module, null).then(function (list) {
    if (list && list.length > 0) return false;
    var uid = cmCurrentUid(), name = cmCurrentName();
    var seeds = [];
    if (module === 'learning') {
      seeds = [
        { module: 'learning', category: 'article', title: '好书推荐：《高效能人士的七个习惯》', content: '这本书关于主动积极、以终为始、要事第一的阐述，对提升个人与团队效能很有帮助，推荐给同事们共读。', author_uid: uid, author_name: name },
        { module: 'learning', category: 'book', title: '优秀案例：客户投诉48小时闭环处理', content: '上周一起客户投诉，通过快速响应、跨部门协同、48小时内给出解决方案并回访确认，客户满意度明显回升。这种"快速响应+闭环跟进"的做法值得借鉴推广。', author_uid: uid, author_name: name },
        { module: 'learning', category: 'idea', title: '建议建立"每周技术分享 15 分钟"', content: '各部门轮流分享一个实用小技巧，成本低、见效快，能加速经验在团队内流动，欢迎大家交流补充。', author_uid: uid, author_name: name },
        { module: 'learning', category: 'topic', title: '讨论：跨部门协作中如何减少等待？', content: '大家觉得目前跨部门协作最大的堵点是什么？欢迎跟帖分享你的观察和建议。', author_uid: uid, author_name: name }
      ];
    } else if (module === 'ideas') {
      seeds = [
        { module: 'ideas', category: 'quality', title: '建议来料检验增加拍照留档', content: '在来料检验环节增加关键物料拍照留档，出现质量争议时可快速溯源，减少扯皮。', author_uid: uid, author_name: name },
        { module: 'ideas', category: 'cost', title: '统一办公用品集中采购', content: '各部门办公用品需求按月汇总、集中采购，预计可降低采购成本并减少零星浪费。', author_uid: uid, author_name: name }
      ];
    }
    if (!seeds.length) return false;
    return Promise.all(seeds.map(cmCreatePost)).then(function () { return true; });
  });
}
