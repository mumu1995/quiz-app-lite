'use strict';

// ---------- 基础工具 ----------
const $ = sel => document.querySelector(sel);
const $$ = sel => document.querySelectorAll(sel);

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 2200);
}

// 通用确认弹窗：返回 Promise<boolean>（点「确定」resolve true，取消/点遮罩 resolve false）
function showConfirmModal(opts) {
  const { title = '提示', message = '', okText = '确定', cancelText = '取消' } = opts || {};
  return new Promise(resolve => {
    const overlay = $('#confirmModal');
    $('#confirmTitle').textContent = title;
    $('#confirmMessage').textContent = message;
    $('#confirmOk').textContent = okText;
    $('#confirmCancel').textContent = cancelText;
    const done = val => {
      overlay.classList.add('hidden');
      $('#confirmOk').removeEventListener('click', onOk);
      $('#confirmCancel').removeEventListener('click', onCancel);
      overlay.removeEventListener('click', onBackdrop);
      resolve(val);
    };
    const onOk = () => done(true);
    const onCancel = () => done(false);
    const onBackdrop = e => { if (e.target === overlay) done(false); };
    $('#confirmOk').addEventListener('click', onOk);
    $('#confirmCancel').addEventListener('click', onCancel);
    overlay.addEventListener('click', onBackdrop);
    overlay.classList.remove('hidden');
  });
}

// 通用输入弹窗：返回输入的字符串，取消返回 null
function showPromptModal(opts) {
  const { title = '请输入', message = '', value = '', okText = '保存', cancelText = '取消' } = opts || {};
  return new Promise(resolve => {
    const overlay = $('#promptModal');
    const input = $('#promptInput');
    $('#promptTitle').textContent = title;
    $('#promptMessage').textContent = message;
    $('#promptOk').textContent = okText;
    $('#promptCancel').textContent = cancelText;
    input.value = value == null ? '' : value;
    const done = val => {
      overlay.classList.add('hidden');
      $('#promptOk').removeEventListener('click', onOk);
      $('#promptCancel').removeEventListener('click', onCancel);
      overlay.removeEventListener('click', onBackdrop);
      input.removeEventListener('keydown', onKey);
      resolve(val);
    };
    const onOk = () => done(input.value.trim());
    const onCancel = () => done(null);
    const onBackdrop = e => { if (e.target === overlay) done(null); };
    const onKey = e => {
      e.stopPropagation();
      if (e.key === 'Enter') done(input.value.trim());
      else if (e.key === 'Escape') done(null);
    };
    $('#promptOk').addEventListener('click', onOk);
    $('#promptCancel').addEventListener('click', onCancel);
    overlay.addEventListener('click', onBackdrop);
    input.addEventListener('keydown', onKey);
    overlay.classList.remove('hidden');
    setTimeout(() => input.focus(), 30);
  });
}

// 通用选择弹窗：choices = [{ value, label, desc }]，返回选中的 value，取消返回 null
function showChoiceModal(opts) {
  const { title = '请选择', message = '', choices = [], cancelText = '取消' } = opts || {};
  return new Promise(resolve => {
    const overlay = $('#choiceModal');
    const box = $('#choiceActions');
    $('#choiceTitle').textContent = title;
    $('#choiceMessage').textContent = message;
    $('#choiceCancel').textContent = cancelText;
    box.innerHTML = choices.map(c => `
      <button class="choice-btn" data-value="${escapeHtml(String(c.value))}">
        <b>${escapeHtml(c.label)}</b>
        <small>${escapeHtml(c.desc || '')}</small>
      </button>`).join('');
    const done = val => {
      overlay.classList.add('hidden');
      $('#choiceCancel').removeEventListener('click', onCancel);
      overlay.removeEventListener('click', onBackdrop);
      box.querySelectorAll('.choice-btn').forEach(b => b.removeEventListener('click', onPick));
      resolve(val);
    };
    const onPick = e => {
      const btn = e.currentTarget;
      done(btn.dataset.value);
    };
    const onCancel = () => done(null);
    const onBackdrop = e => { if (e.target === overlay) done(null); };
    box.querySelectorAll('.choice-btn').forEach(b => b.addEventListener('click', onPick));
    $('#choiceCancel').addEventListener('click', onCancel);
    overlay.addEventListener('click', onBackdrop);
    overlay.classList.remove('hidden');
  });
}

// ---------- 账号：用户菜单（含管理后台 / 修改密码 / 退出登录） ----------
let me = null;      // 当前登录用户 { id, username, displayName, role }
let envCfg = {};    // 服务端配置：注册开关、上传开关、题库上限

// 会话失效 / 未登录 → 前往独立登录页
function gotoLogin(reason) {
  location.replace('/login?' + (reason || 'expired=1'));
}

// 用户名与身份写入「用户」页；并按角色差异化显示功能入口
function applyUser() {
  if (!me) return;
  const isAdmin = me.role === 'admin';
  $('#userAvatarBig').textContent = isAdmin ? '🛡️' : '👤';
  $('#userAvatarBig').classList.toggle('admin', isAdmin);
  // 显示实际登录账号名：昵称为空时直接显示登录名，否则昵称 + 登录名
  $('#userAccountName').textContent = me.displayName || me.username;
  $('#userLoginName').textContent = `登录账号：${me.username}`;
  const badge = $('#userRoleBadge');
  badge.textContent = isAdmin ? '管理员' : '普通用户';
  badge.className = isAdmin ? 'tag' : 'tag cyan';
  $('#userAccountMeta').textContent = isAdmin
    ? '可管理账号、题库与系统设置'
    : '进度、错题集与收藏夹仅自己可见';
  // 管理员专区与后台入口仅管理员可见
  $('#adminCard').classList.toggle('hidden', !isAdmin);
  $('#btnGoAdmin').classList.toggle('hidden', !isAdmin);
}

// 按服务端设置控制上传入口（普通用户可能被管理员关闭上传权限）
function updateUploadUI() {
  const allowed = !!me && (me.role === 'admin' || envCfg.allowUpload !== false);
  const card = $('#uploadCard');
  if (card) card.classList.toggle('hidden', !allowed);
  const tip = $('#uploadLockedTip');
  if (tip) tip.classList.toggle('hidden', allowed);
  const hint = $('#uploadQuotaHint');
  if (hint && me && me.role !== 'admin' && envCfg.uploadLimit > 0) {
    hint.textContent = `每个账号最多上传 ${envCfg.uploadLimit} 个题库`;
  }
}

// ---------- 用户中心操作（改密 / 管理后台 / 退出） ----------
$('#btnChangePwd').addEventListener('click', async () => {
  const oldPassword = prompt('请输入当前密码：');
  if (oldPassword === null) return;
  const newPassword = prompt('请输入新密码（至少 6 位）：');
  if (newPassword === null) return;
  if (newPassword.length < 6) { toast('新密码至少 6 位'); return; }
  try {
    await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ oldPassword, newPassword }) });
    toast('密码已修改');
  } catch (e) { toast(e.message); }
});

$('#btnGoAdmin').addEventListener('click', () => { location.href = '/admin'; });

$('#btnLogout').addEventListener('click', async () => {
  const ok = await showConfirmModal({
    title: '退出登录',
    message: '进度与错题已保存，下次登录可继续。',
    okText: '退出登录', cancelText: '取消'
  });
  if (!ok) return;
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) {}
  location.replace('/login?logout=1');
});

// ---------- 品牌（自定义 Logo / 网站名称） ----------
async function applyBrand() {
  try {
    const b = await api('/api/brand');
    if (b.siteName) {
      $('#appName').textContent = b.siteName;
      document.title = b.siteName;
    }
    if (b.logo) {
      const box = $('#appLogo');
      box.innerHTML = `<img src="${b.logo.replace(/"/g, '&quot;')}" alt="logo" />`;
      const icon = document.querySelector('link[rel="icon"]');
      if (icon) icon.href = b.logo;
    }
  } catch (e) { /* 品牌加载失败不影响主流程 */ }
}

async function requireLogin() {
  try {
    applyBrand();
    const r = await api('/api/auth/me');
    if (!r.authEnabled && !r.user) {
      me = { id: '_anon', username: '本机用户', displayName: '本机用户', role: 'user' };
      applyUser();
      updateUploadUI();
      return true;
    }
    if (!r.user) { gotoLogin(); return false; }
    me = r.user;
    envCfg = r;
    applyUser();
    updateUploadUI();
    return true;
  } catch (e) {
    toast('服务连接失败：' + e.message);
    return false;
  }
}

// 管理员：账号列表
async function loadUsers() {
  if (!me || me.role !== 'admin') return;
  try {
    const { users } = await api('/api/users');
    const box = $('#userList');
    if (users.length === 0) { box.innerHTML = '<p class="hint">暂无账号。</p>'; return; }
    box.innerHTML = '';
    users.forEach(u => {
      const div = document.createElement('div');
      div.className = 'bank-item';
      const isMe = me && u.id === me.id;
      div.innerHTML = `
        <div class="info">
          <span class="name">${escapeHtml(u.displayName || u.username)} ${
            u.role === 'admin' ? '<span class="tag">管理员</span>' : '<span class="tag cyan">普通用户</span>'
          } ${isMe ? '<span class="tag blue">我</span>' : ''}</span>
          <span class="sub">题库 ${u.bankCount} 个 · 在线会话 ${u.activeSessions} · 注册于 ${fmtDate(u.createdAt)}</span>
        </div>
        <div class="ops">
          ${isMe ? '' : `<button data-act="role" data-id="${u.id}">${u.role === 'admin' ? '取消管理员' : '设为管理员'}</button>`}
          ${isMe ? '' : `<button data-act="resetpwd" data-id="${u.id}">重置密码</button>`}
          ${isMe ? '' : `<button data-act="deluser" data-id="${u.id}" class="danger">删除</button>`}
        </div>`;
      box.appendChild(div);
    });
    box.querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', () => onUserAction(btn.dataset.act, btn.dataset.id));
    });
  } catch (e) { /* 非管理员忽略 */ }
}

// 管理员操作：角色切换 / 重置密码 / 删除账号
async function onUserAction(act, id) {
  try {
    if (act === 'role') {
      // 先查当前角色，再切换（列表按钮文案已提示目标动作）
      const { users } = await api('/api/users');
      const u = users.find(x => x.id === id);
      if (!u) return;
      const next = u.role === 'admin' ? 'user' : 'admin';
      await api('/api/users/' + id, { method: 'PATCH', body: JSON.stringify({ role: next }) });
      toast(next === 'admin' ? '已设为管理员' : '已取消管理员');
    } else if (act === 'resetpwd') {
      const np = prompt('为该账号设置新密码（至少 6 位）：');
      if (np === null) return;
      if (np.length < 6) { toast('密码至少 6 位'); return; }
      await api('/api/users/' + id, { method: 'PATCH', body: JSON.stringify({ password: np }) });
      toast('密码已重置');
    } else if (act === 'deluser') {
      if (!confirm('确定删除该账号？其私有题库、进度与错题会一并清除。')) return;
      const r = await api('/api/users/' + id, { method: 'DELETE' });
      toast(`已删除账号${r.banksRemoved ? `（含 ${r.banksRemoved} 个题库）` : ''}`);
    }
    loadUsers();
    await loadBanks();
    refreshBankSelects();
  } catch (e) { toast(e.message); }
}

async function bootAfterAuth() {
  await loadBanks();
  loadUsers();
  refreshBankSelects();
  if (sessionStorage.getItem('quiz_legacy_tip') === '1') {
    sessionStorage.removeItem('quiz_legacy_tip');
    setTimeout(() => toast('原有历史数据已归属到该账号'), 700);
  }
}

async function api(path, opts) {
  const res = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
  let data;
  try { data = await res.json(); } catch (e) { data = {}; }
  if (res.status === 401 && data.needAuth) gotoLogin();   // 会话过期 → 独立登录页
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || ('请求失败 ' + res.status));
  }
  return data;
}

const TYPE_LABEL = { single: '单选', multiple: '多选', judge: '判断', fill: '填空' };

// ---------- Tab 切换 ----------
$$('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    // 离开承载练习会话的页面（错题/收藏）时，先收回 Session
    if (reviewMode && reviewCtx && btn.dataset.tab !== reviewCtx.hostTab) endReviewSession();
    $$('.tab').forEach(b => b.classList.remove('active'));
    $$('.panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    $('#tab-' + btn.dataset.tab).classList.add('active');
    if (btn.dataset.tab === 'bank') loadBanks();
    if (btn.dataset.tab === 'practice') refreshPracticeBanks();
    if (btn.dataset.tab === 'wrong') refreshWrongBanks();
    if (btn.dataset.tab === 'fav') refreshFavBanks();
    if (btn.dataset.tab === 'user') loadUserTab();
    if (btn.dataset.tab === 'exam' && typeof refreshExamBanks === 'function') refreshExamBanks();
  });
});

// ---------- 手机端外壳：页面标题 / 头像入口 / 折叠与更多菜单 ----------
const MQ_MOBILE = window.matchMedia('(max-width: 640px)');
const TAB_TITLE = { bank: '题库', practice: '练习', exam: '模拟考试', wrong: '错题集', fav: '收藏', user: '用户中心' };

function syncMobileChrome(tab) {
  const title = $('#mTitle');
  if (title) title.textContent = TAB_TITLE[tab] || '刷题';
  const av = $('#mAvatar');
  if (av) av.classList.toggle('on', tab === 'user');
  if (MQ_MOBILE.matches) {
    // 切页时收起展开态，并回到页顶（移动端没有滚动记忆的必要）
    document.querySelectorAll('.bank-item.open').forEach(el => el.classList.remove('open'));
    const head = $('#bankHeadActions');
    if (head) head.classList.remove('open');
    const more = $('#btnBankMore');
    if (more) more.classList.remove('on');
    window.scrollTo(0, 0);
  }
}

$$('.tabs .tab').forEach(btn => {
  btn.addEventListener('click', () => syncMobileChrome(btn.dataset.tab));
});

// 手机端底部只留 5 个入口，用户中心走右上角头像
const mAvatar = $('#mAvatar');
if (mAvatar) {
  mAvatar.addEventListener('click', () => {
    const userTab = $('.tabs .tab[data-tab="user"]');
    if (userTab) userTab.click();
  });
}

// 「我的题库」右上角更多：合并题库 / 批量导出
const bankMoreBtn = $('#btnBankMore');
const bankHeadActions = $('#bankHeadActions');
if (bankMoreBtn && bankHeadActions) {
  bankMoreBtn.addEventListener('click', e => {
    e.stopPropagation();
    bankHeadActions.classList.toggle('open');
    bankMoreBtn.classList.toggle('on');
  });
  document.addEventListener('click', e => {
    if (!bankHeadActions.contains(e.target) && !bankMoreBtn.contains(e.target)) {
      bankHeadActions.classList.remove('open');
      bankMoreBtn.classList.remove('on');
    }
  });
}

// 题库选择器：手机端点标题展开，选中后自动收起
// 题库选择器：桌面与手机同一套交互 —— 点摘要行展开，选中后自动收起
document.querySelectorAll('.bp-head[data-picker]').forEach(head => {
  head.addEventListener('click', () => {
    const wrap = head.closest('.bank-picker');
    if (!wrap) return;
    const willOpen = !wrap.classList.contains('open');
    document.querySelectorAll('.bank-picker.open').forEach(w => w.classList.remove('open'));
    if (willOpen) wrap.classList.add('open');
  });
});
document.querySelectorAll('.bank-picker .bp-list').forEach(list => {
  list.addEventListener('click', e => {
    if (e.target.closest && e.target.closest('.bp-item')) {
      const wrap = list.closest('.bank-picker');
      if (wrap) wrap.classList.remove('open');
    }
  });
});
// 点空白处收起展开的选择器与题库「更多」
document.addEventListener('click', e => {
  if (!e.target.closest || !e.target.closest('.bank-picker')) {
    document.querySelectorAll('.bank-picker.open').forEach(w => w.classList.remove('open'));
  }
  if (!e.target.closest || !e.target.closest('.bank-item')) {
    document.querySelectorAll('.bank-item.open').forEach(el => el.classList.remove('open'));
  }
});

// 手机端首屏收起上传区与格式说明，让题库列表直接露出来
if (MQ_MOBILE.matches) {
  const up = $('#uploadCard');
  if (up && up.tagName === 'DETAILS') up.removeAttribute('open');
  const fmt = $('.format-card');
  if (fmt) fmt.removeAttribute('open');
}

// ---------- 题库管理 ----------
let allBanks = [];        // 题库页缓存（供分类筛选 / 合并面板复用）
let bankListTag = '';     // 题库列表当前分类（'' 全部，'__none__' 未分类）

// 统计题库里的标签及数量
function countTags(banks) {
  const m = new Map();
  banks.forEach(b => (b.tags || []).forEach(t => m.set(t, (m.get(t) || 0) + 1)));
  return m;
}
// 分类标签行 HTML（全部 / 各标签 / 未分类）
function tagChipsHtml(banks, cur) {
  const counts = countTags(banks);
  let html = `<button class="tag-chip${cur === '' ? ' on' : ''}" data-tag="">全部<small>${banks.length}</small></button>`;
  Array.from(counts.keys()).sort((a, b) => a.localeCompare(b, 'zh')).forEach(t => {
    html += `<button class="tag-chip${cur === t ? ' on' : ''}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}<small>${counts.get(t)}</small></button>`;
  });
  const untagged = banks.filter(b => !(b.tags && b.tags.length)).length;
  if (untagged) {
    html += `<button class="tag-chip${cur === '__none__' ? ' on' : ''}" data-tag="__none__">未分类<small>${untagged}</small></button>`;
  }
  return html || '';
}
// 按分类筛选题库
function filterByTag(banks, tag) {
  if (!tag) return banks;
  if (tag === '__none__') return banks.filter(b => !(b.tags && b.tags.length));
  return banks.filter(b => (b.tags || []).includes(tag));
}
function tagMiniHtml(b) {
  return (b.tags || []).map(t => `<span class="tag mini">${escapeHtml(t)}</span>`).join('');
}

// ---------- 标签选择器（上传卡片 / 标签编辑弹窗共用） ----------
const TAG_LIMIT = 8;
const TAG_MAX_LEN = 12;

// 与后端 normalizeTags 保持一致：逗号 / 分号 / 顿号 / 空白均可作分隔符
function splitTagInput(raw) {
  return String(raw == null ? '' : raw)
    .split(/[,，;；、\s]+/)
    .map(s => s.trim())
    .filter(Boolean);
}
function cleanTag(t) {
  return String(t == null ? '' : t).trim().replace(/^#/, '').slice(0, TAG_MAX_LEN);
}
// 已有标签（排除当前已选）及其使用次数，按中文排序
function knownTags(except) {
  const cur = except || [];
  const m = new Map();
  allBanks.forEach(b => (b.tags || []).forEach(t => {
    if (!cur.includes(t)) m.set(t, (m.get(t) || 0) + 1);
  }));
  return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0], 'zh'));
}

// 一个标签编辑器实例：已选 chip（可 × 删除）+ 输入新增 + 已有标签点选
function createTagEditor(cfg) {
  let tags = [];

  function renderSelected() {
    const box = $(cfg.selectedSel);
    if (!box) return;
    box.innerHTML = tags.length
      ? tags.map(t => `<span class="te-chip">${escapeHtml(t)}<button type="button" class="te-x" data-tag="${escapeHtml(t)}" title="移除「${escapeHtml(t)}」" aria-label="移除标签">×</button></span>`).join('')
      : `<span class="te-empty">${cfg.emptyText || '尚未选择标签'}</span>`;
    box.querySelectorAll('.te-x').forEach(btn => {
      btn.addEventListener('click', () => {
        tags = tags.filter(t => t !== btn.dataset.tag);
        renderAll();
      });
    });
  }

  function renderExisting() {
    const box = $(cfg.existingSel);
    if (!box) return;
    const list = knownTags(tags);
    box.innerHTML = list.length
      ? list.map(([t, n]) => `<button type="button" class="tag-chip" data-tag="${escapeHtml(t)}">${escapeHtml(t)}<small>${n}</small></button>`).join('')
      : `<span class="te-empty">${cfg.noExistingText || '暂无已有标签'}</span>`;
    box.querySelectorAll('.tag-chip').forEach(btn => {
      btn.addEventListener('click', () => addTags([btn.dataset.tag]));
    });
  }

  function renderAll() { renderSelected(); renderExisting(); }

  function addTags(list) {
    let overflow = false;
    list.forEach(raw => {
      const t = cleanTag(raw);
      if (!t || tags.includes(t)) return;
      if (tags.length >= TAG_LIMIT) { overflow = true; return; }
      tags.push(t);
    });
    if (overflow) toast(`最多 ${TAG_LIMIT} 个标签`);
    renderAll();
  }

  // 把输入框里尚未回车的内容也加入（上传/保存前调用）
  function flush() {
    const input = $(cfg.inputSel);
    if (!input) return;
    if (!input.value.trim()) { input.value = ''; return; }
    addTags(splitTagInput(input.value));
    input.value = '';
  }

  function bind() {
    const input = $(cfg.inputSel);
    const btn = $(cfg.addBtnSel);
    if (input) {
      input.addEventListener('keydown', e => {
        e.stopPropagation();                                   // 不触发全局快捷键
        if (e.isComposing || e.keyCode === 229) return;        // 输入法组合中不当作回车
        if (e.key === 'Enter') { e.preventDefault(); flush(); }
      });
    }
    if (btn) btn.addEventListener('click', flush);
  }

  return {
    bind,
    render: renderAll,
    refresh: renderExisting,
    flush,
    getTags: () => tags.slice(),
    setTags(list) {
      const next = [];
      (list || []).forEach(raw => {
        const t = cleanTag(raw);
        if (t && !next.includes(t) && next.length < TAG_LIMIT) next.push(t);
      });
      tags = next;
      renderAll();
    },
  };
}

// 上传卡片常驻实例
const uploadTagEditor = createTagEditor({
  selectedSel: '#uploadTagSelected',
  existingSel: '#uploadTagExisting',
  inputSel: '#bankTagInput',
  addBtnSel: '#btnUploadTagAdd',
  emptyText: '尚未选择标签（可留空）',
  noExistingText: '暂无已有标签，输入即可新增',
});
uploadTagEditor.bind();
uploadTagEditor.render();

async function loadBanks() {
  try {
    const { banks } = await api('/api/banks');
    allBanks = banks;
    renderBankFilter();
    renderBankList();
    renderMergeList();
    uploadTagEditor.refresh();   // 已有标签随题库变化刷新
  } catch (e) { toast(e.message); }
}

// 题库页顶部分类筛选
function renderBankFilter() {
  const box = $('#bankFilterTags');
  if (!box) return;
  if (!allBanks.length) { box.innerHTML = ''; return; }
  box.innerHTML = tagChipsHtml(allBanks, bankListTag);
  box.querySelectorAll('.tag-chip').forEach(c => {
    c.addEventListener('click', () => { bankListTag = c.dataset.tag; renderBankFilter(); renderBankList(); });
  });
}

function renderBankList() {
  const box = $('#bankList');
  const banks = filterByTag(allBanks, bankListTag);
  if (banks.length === 0) {
    box.innerHTML = `<p class="hint">${allBanks.length ? '该分类下暂无题库。' : '还没有题库，先上传一个吧。'}</p>`;
    return;
  }
  box.innerHTML = '';
  banks.forEach(b => {
    const div = document.createElement('div');
    div.className = 'bank-item' + (b.mine ? '' : ' shared-bank');
    const badge = b.mine
      ? (b.shared ? '<span class="tag blue">已共享</span>' : '<span class="tag">私有</span>')
      : `<span class="tag cyan">👥 ${escapeHtml(b.ownerName || '他人')}</span>`;
    div.innerHTML = `
      <div class="info">
        <div class="name-row"><span class="name">${escapeHtml(b.name)}</span>${badge}</div>
        <span class="sub">${b.count} 题 · 收藏 ${b.favoriteCount || 0} · 错题 ${b.wrongCount} · ${fmtDate(b.createdAt)}</span>
        <span class="bank-tags">${tagMiniHtml(b)}</span>
      </div>
      <div class="ops">
        <button data-act="practice" data-id="${b.id}" class="ops-main">练习</button>
        <div class="ops-more">
          ${b.canEdit ? `<button data-act="edit" data-id="${b.id}">编辑</button>` : ''}
          <button data-act="wrong" data-id="${b.id}">错题</button>
          <button data-act="export" data-id="${b.id}" data-name="${escapeHtml(b.name)}">导出</button>
          ${b.canEdit ? `<button data-act="tag" data-id="${b.id}">标签</button>` : ''}
          ${b.canEdit ? `<button data-act="share" data-id="${b.id}">${b.shared ? '取消共享' : '共享'}</button>` : ''}
          ${b.canEdit ? `<button data-act="rename" data-id="${b.id}">重命名</button>` : ''}
          ${b.canEdit ? `<button data-act="del" data-id="${b.id}">删除</button>` : ''}
        </div>
        <button data-act="more" class="ops-more-btn" type="button" title="更多操作" aria-label="更多操作">⋯</button>
      </div>`;
    box.appendChild(div);
  });
  box.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => onBankAction(btn.dataset.act, btn.dataset.id, btn));
  });
}

// 内联重命名：名称变输入框，回车保存 / Esc 取消
function startRename(bankId, btn) {
  const item = btn && btn.closest ? btn.closest('.bank-item') : null;
  if (!item) return;
  const nameEl = item.querySelector('.name');
  if (!nameEl || nameEl.tagName === 'INPUT') return;
  // 只取纯题库名，防御性剔除可能混进名称节点里的状态标签（私有 / 已共享 / 👥 归属）
  const nameClone = nameEl.cloneNode(true);
  nameClone.querySelectorAll('.tag').forEach(t => t.remove());
  const oldName = nameClone.textContent.trim();

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'rename-input';
  input.value = oldName;
  input.maxLength = 60;
  nameEl.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = async commit => {
    if (finished) return;
    finished = true;
    const val = input.value.trim();
    input.disabled = true;
    try {
      if (commit && val && val !== oldName) {
        await api('/api/banks/' + bankId, { method: 'PATCH', body: JSON.stringify({ name: val }) });
        toast('已重命名');
      }
    } catch (e) { toast(e.message); }
    loadBanks();
    fillBankSelect('#practiceBank');
    fillBankSelect('#wrongBank');
  };

  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

async function onBankAction(act, id, btn) {
  if (act === 'more') {
    const item = btn && btn.closest ? btn.closest('.bank-item') : null;
    if (!item) return;
    document.querySelectorAll('.bank-item.open').forEach(el => { if (el !== item) el.classList.remove('open'); });
    item.classList.toggle('open');
    return;
  }
  if (act === 'del') {
    if (!confirm('确定删除该题库？所有人的错题与进度也会一并清除。')) return;
    try { await api('/api/banks/' + id, { method: 'DELETE' }); toast('已删除'); await loadBanks(); refreshBankSelects(); }
    catch (e) { toast(e.message); }
  } else if (act === 'rename') {
    startRename(id, btn);
  } else if (act === 'share') {
    const wantCancel = btn.textContent === '取消共享';
    try {
      await api('/api/banks/' + id, { method: 'PATCH', body: JSON.stringify({ shared: wantCancel ? false : true }) });
      toast(wantCancel ? '已取消共享，仅自己可见' : '已共享，所有账号可见');
      loadBanks();
    } catch (e) { toast(e.message); }
  } else if (act === 'edit') {
    if (typeof openEditor === 'function') openEditor(id);
    else toast('编辑器未加载，请刷新页面重试');
  } else if (act === 'practice') {
    $('[data-tab="practice"]').click();
    $('#practiceBank').value = id;
    syncPickerFromSelect('practiceBank');
  } else if (act === 'wrong') {
    $('[data-tab="wrong"]').click();
    $('#wrongBank').value = id;
    syncPickerFromSelect('wrongBank');
    reviewWrong();
  } else if (act === 'export') {
    exportBank(id, btn.dataset.name || '题库');
  } else if (act === 'tag') {
    editBankTags(id);
  }
}

// ---------- 导出题库 ----------
const EXPORT_CHOICES = [
  { value: 'json', label: 'JSON', desc: '完整格式，可再次上传，推荐备份' },
  { value: 'csv', label: 'CSV', desc: '表格友好，可用 Excel 打开编辑' },
  { value: 'txt', label: 'TXT 纯文本', desc: '通用纯文本，可再次上传' },
  { value: 'md', label: 'Markdown', desc: '便于阅读与笔记整理' }
];
function downloadUrl(url) {
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
async function exportBank(id, name) {
  const fmt = await showChoiceModal({
    title: '导出题库',
    message: `「${name}」— 选择导出格式`,
    choices: EXPORT_CHOICES
  });
  if (!fmt) return;
  downloadUrl(`/api/banks/${encodeURIComponent(id)}/export?format=${encodeURIComponent(fmt)}`);
  toast(`已导出 ${fmt.toUpperCase()} 文件`);
}
async function exportAllBanks() {
  if (!allBanks.length) { toast('还没有可导出的题库'); return; }
  const fmt = await showChoiceModal({
    title: '批量导出题库',
    message: `共 ${allBanks.length} 个题库，选择导出格式（JSON 为可恢复的整包）`,
    choices: EXPORT_CHOICES
  });
  if (!fmt) return;
  downloadUrl(`/api/banks/export-all?format=${encodeURIComponent(fmt)}`);
  toast(`已导出 ${allBanks.length} 个题库（${fmt.toUpperCase()}）`);
}

// ---------- 标签编辑弹窗 ----------
const modalTagEditor = createTagEditor({
  selectedSel: '#tagModalSelected',
  existingSel: '#tagModalExisting',
  inputSel: '#tagModalInput',
  addBtnSel: '#tagModalAdd',
  emptyText: '尚未选择标签',
  noExistingText: '暂无其他标签',
});
modalTagEditor.bind();

// 打开标签编辑弹窗：返回字符串数组（保存），取消返回 null
function showTagModal(opts) {
  const { title = '编辑分类标签', tags = [] } = opts || {};
  return new Promise(resolve => {
    const overlay = $('#tagModal');
    $('#tagModalTitle').textContent = title;
    modalTagEditor.setTags(tags);

    const done = val => {
      overlay.classList.add('hidden');
      $('#tagModalOk').removeEventListener('click', onOk);
      $('#tagModalCancel').removeEventListener('click', onCancel);
      overlay.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey, true);
      resolve(val);
    };
    const onOk = () => { modalTagEditor.flush(); done(modalTagEditor.getTags()); };
    const onCancel = () => done(null);
    const onBackdrop = e => { if (e.target === overlay) done(null); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };

    $('#tagModalOk').addEventListener('click', onOk);
    $('#tagModalCancel').addEventListener('click', onCancel);
    overlay.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey, true);
    overlay.classList.remove('hidden');
    setTimeout(() => { const i = $('#tagModalInput'); if (i) i.focus(); }, 30);
  });
}

// 题库列表「标签」按钮：弹窗里选择 / 新增 / 删除后保存
async function editBankTags(id) {
  const bank = allBanks.find(b => b.id === id) || {};
  const picked = await showTagModal({ title: `编辑标签 · ${bank.name || ''}`, tags: bank.tags || [] });
  if (picked === null) return;
  try {
    const r = await api('/api/banks/' + id, { method: 'PATCH', body: JSON.stringify({ tags: picked.join(',') }) });
    const got = (r.bank && r.bank.tags) || [];
    toast('标签已更新' + (got.length ? '：' + got.join('、') : '（已清空）'));
    await loadBanks();
    refreshBankSelects();
  } catch (e) { toast(e.message); }
}

// ---------- 合并题库 ----------
function renderMergeList() {
  const box = $('#mergeBankList');
  if (!box) return;
  if (!allBanks.length) { box.innerHTML = '<p class="hint">暂无题库可合并。</p>'; return; }
  box.innerHTML = allBanks.map(b => `
    <label class="merge-item">
      <input type="checkbox" value="${b.id}" />
      <span class="mi-name">${escapeHtml(b.name)}${b.mine ? '' : `<span class="tag cyan mini">👥 ${escapeHtml(b.ownerName || '他人')}</span>`}</span>
      <span class="mi-sub">${b.count} 题</span>
      <span class="mi-tags">${tagMiniHtml(b)}</span>
    </label>`).join('');
}
async function doMerge() {
  const ids = Array.from(document.querySelectorAll('#mergeBankList input:checked')).map(i => i.value);
  const msg = $('#mergeMsg');
  if (ids.length < 2) { msg.style.color = 'var(--err)'; msg.textContent = '请至少勾选 2 个题库'; return; }
  const delSrc = $('#mergeDeleteSrc').checked;
  if (delSrc) {
    const ok = await showConfirmModal({
      title: '确认删除源题库？',
      message: `合并后将删除 ${ids.length} 个源题库，其进度 / 错题 / 收藏也会被清除（合并后的新题库不受影响）。`,
      okText: '确定合并', cancelText: '取消'
    });
    if (!ok) return;
  }
  msg.style.color = 'var(--muted)';
  msg.textContent = '合并中…';
  try {
    const r = await api('/api/banks/merge', {
      method: 'POST',
      body: JSON.stringify({
        bankIds: ids,
        name: $('#mergeName').value,
        tags: $('#mergeTags').value.trim() || undefined,   // 留空则由服务端继承源题库标签
        shared: $('#mergeShared').checked,
        deleteSources: delSrc
      })
    });
    msg.style.color = 'var(--ok)';
    msg.textContent = `已合并为「${r.bank.name}」（${r.bank.count} 题）` + (r.deletedSources ? `，删除源题库 ${r.deletedSources} 个` : '');
    $('#mergeName').value = '';
    $('#mergeTags').value = '';
    $('#mergeDeleteSrc').checked = false;
    await loadBanks();
    refreshBankSelects();
    refreshExamBankSelect();
  } catch (e) {
    msg.style.color = 'var(--err)';
    msg.textContent = '失败：' + e.message;
  }
}

const EXT_FORMAT = {
  json: 'json', csv: 'csv', txt: 'txt', md: 'md', markdown: 'md',
  xlsx: 'xlsx', xls: 'xlsx', docx: 'docx'
};
const BINARY_FORMATS = ['xlsx', 'docx'];

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const dataUrl = fr.result;
      const comma = dataUrl.indexOf(',');
      resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
    };
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
}

async function uploadBank() {
  const msg = $('#uploadMsg');
  msg.textContent = '';
  const name = $('#bankName').value.trim();
  const formatSel = $('#bankFormat').value;
  const fileInput = $('#bankFile');
  uploadTagEditor.flush();                       // 输入框里未回车的标签也算上
  const tags = uploadTagEditor.getTags();
  // 名称留空时，后端优先用上传文件名（去扩展名）命名
  const fileName = fileInput.files.length ? fileInput.files[0].name : '';
  let pasted = $('#bankText').value;
  let content = pasted.trim();
  let encoding = 'utf8';

  let format;
  if (fileInput.files.length) {
    const ext = fileInput.files[0].name.split('.').pop().toLowerCase();
    format = formatSel !== 'auto' ? formatSel : (EXT_FORMAT[ext] || 'json');
    if (BINARY_FORMATS.includes(format)) {
      content = await readFileAsBase64(fileInput.files[0]);
      encoding = 'base64';
    } else {
      content = await fileInput.files[0].text();
    }
  } else if (content) {
    if (formatSel !== 'auto') format = formatSel;
    else if (content[0] === '{' || content[0] === '[') format = 'json';
    else if (/,/.test(content) && /\n/.test(content)) format = 'csv';
    else format = 'txt';
  } else {
    msg.textContent = '请选择文件或粘贴内容';
    return;
  }

  if (!content) { msg.textContent = '内容为空'; return; }
  try {
    const r = await api('/api/banks', {
      method: 'POST',
      body: JSON.stringify({
        name, fileName, format, content, encoding,
        shared: $('#bankShared').checked,
        tags: tags.join(',')
      })
    });
    msg.style.color = 'var(--ok)';
    msg.textContent = `上传成功：${r.bank.name}（${r.bank.count} 题）`;
    $('#bankText').value = '';
    $('#bankFile').value = '';
    $('#bankName').value = '';
    uploadTagEditor.setTags([]);
    await loadBanks();
    refreshBankSelects();
  } catch (e) {
    msg.style.color = 'var(--err)';
    msg.textContent = '失败：' + e.message;
  }
}
$('#btnUpload').addEventListener('click', uploadBank);

// 合并题库面板：展开 / 收起 / 执行
$('#btnMergeToggle').addEventListener('click', () => {
  const p = $('#mergePanel');
  p.classList.toggle('hidden');
  if (!p.classList.contains('hidden')) { renderMergeList(); p.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
});
$('#btnMergeClose').addEventListener('click', () => $('#mergePanel').classList.add('hidden'));
$('#btnMergeDo').addEventListener('click', doMerge);
// 批量导出
$('#btnExportAll').addEventListener('click', exportAllBanks);

// ---------- 练习 ----------
function refreshPracticeBanks() {
  fillBankSelect('#practiceBank');
}
// 分类选择器状态：{ selectId: { tag, banks } }
const pickerState = {};

function fillBankSelect(sel) {
  return api('/api/banks').then(({ banks }) => {
    const el = $(sel);
    const prev = el.value;
    el.innerHTML = banks.map(b => {
      const prefix = b.mine ? '' : '👥 ';   // 他人共享的题库
      return `<option value="${b.id}">${prefix}${escapeHtml(b.name)}（${b.count}题）</option>`;
    }).join('') || '<option value="">（暂无题库）</option>';
    // 尽量保留已选中的题库；失效则回落到第一个
    if (prev && banks.some(b => b.id === prev)) el.value = prev;
    else if (banks.length) el.value = banks[0].id;
    const id = sel.charAt(0) === '#' ? sel.slice(1) : sel;
    const old = pickerState[id] || {};
    pickerState[id] = { tag: old.tag || '', banks };
    renderBankPicker(id);
  }).catch(e => { /* 未登录时静默 */ });
}

// 渲染「分类标签 + 题库卡片」选择器（隐藏原生 select 仍作为值载体）
function renderBankPicker(selId) {
  const wrap = document.querySelector(`.bank-picker[data-target="${selId}"]`);
  const st = pickerState[selId];
  if (!wrap || !st) return;
  const sel = document.getElementById(selId);
  const banks = st.banks || [];
  const tagsBox = wrap.querySelector('.bp-tags');
  const listBox = wrap.querySelector('.bp-list');
  const curLabel = wrap.querySelector('.bp-current');
  if (!banks.length) {
    tagsBox.innerHTML = '';
    listBox.innerHTML = '<p class="hint">暂无题库，请先上传。</p>';
    if (curLabel) curLabel.textContent = '未选择';
    return;
  }

  tagsBox.innerHTML = tagChipsHtml(banks, st.tag);
  tagsBox.querySelectorAll('.tag-chip').forEach(c => {
    c.addEventListener('click', () => { st.tag = c.dataset.tag; renderBankPicker(selId); });
  });

  const list = filterByTag(banks, st.tag);
  listBox.innerHTML = list.map(b => {
    const own = b.mine ? '' : `<span class="tag cyan mini">👥 ${escapeHtml(b.ownerName || '他人')}</span>`;
    return `<button type="button" class="bp-item${b.id === sel.value ? ' active' : ''}" data-id="${b.id}">
      <span class="bp-name">${escapeHtml(b.name)} ${own}</span>
      <span class="bp-sub">${b.count} 题${b.shared ? ' · 已共享' : ''}</span>
      <span class="bp-tags">${tagMiniHtml(b)}</span>
    </button>`;
  }).join('') || '<p class="hint">该分类下暂无题库</p>';
  listBox.querySelectorAll('.bp-item').forEach(item => {
    item.addEventListener('click', () => {
      sel.value = item.dataset.id;
      sel.dispatchEvent(new Event('change'));
      renderBankPicker(selId);
    });
  });
  if (curLabel) {
    const curBank = banks.find(b => b.id === sel.value);
    curLabel.textContent = curBank ? curBank.name : '未选择';
    wrap.classList.toggle('has-cur', !!curBank);
  }
}
// 外部代码直接给 select 赋值后同步高亮
function syncPickerFromSelect(selId) {
  renderBankPicker(selId);
}
// 题库变动后同步所有下拉
function refreshBankSelects() {
  fillBankSelect('#practiceBank');
  fillBankSelect('#wrongBank');
  fillBankSelect('#favBank');
  refreshExamBankSelect();
}
function refreshExamBankSelect() {
  if (document.getElementById('examBank')) fillBankSelect('#examBank');
}

let currentBank = null;   // { id, name, questions }
let currentOrder = [];    // 题目 id 顺序
let currentIdx = 0;
let currentQ = null;
let userSel = [];         // 选中的选项索引 或 填空文本
let answered = false;
let lastResult = null;    // 最近一次判分结果（供「查看答案」/ 开关切换时复用）
let reviewMode = false;   // 是否处于「连续练习」会话（错题复习 / 收藏练习）
let reviewCtx = null;     // { hostTab, slotSel, listSel, refresh, doneMsg }

async function startPractice() {
  if (reviewMode) endReviewSession();   // 开始正常练习前先收起错题复习会话
  const bankId = $('#practiceBank').value;
  if (!bankId) { toast('请先上传题库'); return; }
  const shuffle = $('#shuffle').checked;
  try {
    const data = await api('/api/banks/' + bankId + '/questions');
    currentBank = { id: bankId, name: data.name, questions: data.questions };
    const prog = await api('/api/progress/' + bankId);
    // 初始化/继续
    const fallbackOrder = data.questions.map(q => q.id);
    if (shuffle) {
      await api('/api/progress/' + bankId + '/next', { method: 'POST', body: JSON.stringify({ shuffle: true }) });
      const p2 = await api('/api/progress/' + bankId);
      currentOrder = (p2 && p2.order) || fallbackOrder;
      currentIdx = 0;
    } else {
      currentOrder = (prog && prog.order) || fallbackOrder;
      currentIdx = prog.idx || 0;
    }
    $('#practiceSetup').classList.add('hidden');
    $('#practiceArea').classList.remove('hidden');
    renderQuestion();
  } catch (e) { toast(e.message); }
}
$('#btnStart').addEventListener('click', startPractice);
$('#btnResetProgress').addEventListener('click', async () => {
  const bankId = $('#practiceBank').value;
  if (!bankId) return;
  try { await api('/api/progress/' + bankId + '/reset', { method: 'POST' }); toast('进度已重置'); }
  catch (e) { toast(e.message); }
});

function renderQuestion() {
  answered = false;
  userSel = [];
  lastResult = null;
  const qid = currentOrder[currentIdx];
  currentQ = currentBank.questions.find(q => q.id === qid);
  if (!currentQ) { toast('题目缺失'); return; }

  $('#qIndex').textContent = `${currentIdx + 1} / ${currentOrder.length}`;
  $('#qType').textContent = TYPE_LABEL[currentQ.type] || currentQ.type;
  updateFavBtn();                         // 同步本题收藏星标
  $('#btnPrev').disabled = currentIdx === 0;   // 首题禁用上一题
  const prog = $('#qProgress');
  if (prog) prog.textContent = '';

  // 跳题输入：同步最大值与当前题号
  const jump = $('#jumpInput');
  if (jump) {
    jump.max = currentOrder.length;
    jump.value = currentIdx + 1;
  }

  $('#qBody').textContent = currentQ.question;
  const optBox = $('#qOptions');
  optBox.innerHTML = '';

  if (currentQ.type === 'fill') {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'upload-row';
    input.style.cssText = 'width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:15px;';
    input.placeholder = '输入答案';
    input.addEventListener('input', e => { userSel = e.target.value; });
    optBox.appendChild(input);
    userSel = '';
  } else if (currentQ.type === 'judge') {
    currentQ.options.forEach((opt, i) => optBox.appendChild(makeOption(i, opt)));
  } else {
    currentQ.options.forEach((opt, i) => optBox.appendChild(makeOption(i, opt)));
  }
  // 「显示答案」开时：答题之前就直接展示答案与解析（背题模式）
  if ($('#showAnswer').checked) {
    showPresetAnswer();
    setButtons('answered');
  } else {
    hideResult();
    setButtons('answer');
  }

  // 切题后回到题目顶部：滚轮/滑动在页面底部触发切题时，不会停在上一题的底部
  const scrollEl = document.scrollingElement || document.documentElement;
  if (scrollEl && scrollEl.scrollTop > 8) scrollEl.scrollTop = 0;
}

// 按钮状态：'answer'=待作答（显示提交） / 'answered'=可下一题
function setButtons(mode) {
  const submit = $('#btnSubmit');
  const next = $('#btnNext');
  if (mode === 'answer') { submit.classList.remove('hidden'); next.classList.add('hidden'); }
  else { submit.classList.add('hidden'); next.classList.remove('hidden'); }
}

// 答题前直接展示答案（不提交、不判分，纯展示题库自带答案）
function showPresetAnswer() {
  const box = $('#qResult');
  box.classList.remove('hidden', 'ok', 'no');
  box.classList.add('preset');
  let ansStr;
  if (currentQ.type === 'fill') {
    ansStr = currentQ.answerText || '';
  } else {
    ansStr = (currentQ.answerIndices || []).map(i =>
      String.fromCharCode(65 + i) + '. ' + (currentQ.options[i] || '')).join('；');
  }
  box.innerHTML = `<div class="label">📖 答案</div>
    <div>正确答案：${escapeHtml(ansStr)}</div>
    ${currentQ.explanation ? `<div class="exp">解析：${escapeHtml(currentQ.explanation)}</div>` : ''}`;

  if (currentQ.type !== 'fill') {
    const set = new Set(currentQ.answerIndices || []);
    $$('#qOptions .opt').forEach((div, i) => { if (set.has(i)) div.classList.add('correct'); });
  }
}

function makeOption(i, text) {
  const div = document.createElement('div');
  div.className = 'opt';
  const multi = currentQ.type === 'multiple';
  const letter = String.fromCharCode(65 + i);
  div.innerHTML = `<span class="letter">${letter}</span><span>${escapeHtml(text)}</span>`;
  div.addEventListener('click', () => {
    if (answered) return;
    if (multi) {
      const pos = userSel.indexOf(i);
      if (pos === -1) userSel.push(i); else userSel.splice(pos, 1);
      div.classList.toggle('selected');
    } else {
      $$('#qOptions .opt').forEach(o => o.classList.remove('selected'));
      userSel = [i];
      div.classList.add('selected');
    }
  });
  return div;
}

async function submitAnswer() {
  if (answered) return;
  if (currentQ.type === 'fill') {
    if (!userSel || !userSel.trim()) { toast('请输入答案'); return; }
  } else {
    if (userSel.length === 0) { toast('请选择答案'); return; }
  }
  try {
    const payload = { questionId: currentQ.id, selected: userSel };
    const r = await api('/api/banks/' + currentBank.id + '/answer', {
      method: 'POST', body: JSON.stringify(payload)
    });
    answered = true;
    lastResult = r;
    // 复习模式不写主练习进度，避免污染正常刷题的指针
    if (!reviewMode) {
      await api('/api/progress/' + currentBank.id + '/next', {
        method: 'POST', body: JSON.stringify({ idx: currentIdx })
      });
    }
    setButtons('answered');
    showResult(r); // 提交后始终给出反馈：对错 + 正确答案 + 解析 + 选项高亮
    // 答对自动跳到下一题（稍作停留，便于看清反馈）；用户已手动切题则不再自动跳
    if (r.correct) {
      setTimeout(() => { if (lastResult === r) nextQuestion(); }, 800);
    }
  } catch (e) { toast(e.message); }
}
$('#btnSubmit').addEventListener('click', submitAnswer);

// ---------- 收藏：在练习/复习界面给当前题目打星 ----------
function updateFavBtn() {
  const btn = $('#btnFav');
  if (!btn) return;
  const on = !!(currentQ && currentQ.favorite);
  btn.classList.toggle('on', on);
  btn.textContent = on ? '⭐ 已收藏' : '☆ 收藏';
}

async function toggleFavorite() {
  if (!currentQ || !currentBank) return;
  try {
    const r = await api('/api/fav/' + currentBank.id + '/toggle', {
      method: 'POST', body: JSON.stringify({ questionId: currentQ.id })
    });
    currentQ.favorite = r.favorited;
    updateFavBtn();
    toast(r.favorited ? '⭐ 已收藏' : '已取消收藏');
  } catch (e) { toast(e.message); }
}
$('#btnFav').addEventListener('click', toggleFavorite);

// 「显示答案」开关（位于练习界面工具条）：勾选后答题之前即显示答案
// 偏好持久化，默认关闭（只显示题目）
const showAnswerChk = $('#showAnswer');
showAnswerChk.checked = localStorage.getItem('quiz_showAnswer') === '1';
showAnswerChk.addEventListener('change', () => {
  localStorage.setItem('quiz_showAnswer', showAnswerChk.checked ? '1' : '0');
  applyAnswerVisibility();
});

// 切换开关即时生效：未作答时直接展开/收起答案；已作答时显示/隐藏判分结果
function applyAnswerVisibility() {
  const on = $('#showAnswer').checked;
  if (!currentQ) return;
  if (!answered) {
    hideResult();
    if (on) { showPresetAnswer(); setButtons('answered'); }
    else { setButtons('answer'); }
  } else {
    if (on && lastResult) showResult(lastResult);
    else hideResult();
  }
}

// 隐藏答案区并清除选项高亮
function hideResult() {
  const box = $('#qResult');
  if (box) { box.classList.add('hidden'); box.classList.remove('ok', 'no', 'preset'); }
  $$('#qOptions .opt').forEach(o => o.classList.remove('correct', 'wrong'));
}

// 退出：复习模式回到错题列表，普通练习回到设置区
$('#btnExitPractice').addEventListener('click', () => {
  if (reviewMode) { endReviewSession(); return; }
  $('#practiceArea').classList.add('hidden');
  $('#practiceSetup').classList.remove('hidden');
});

function showResult(r) {
  const box = $('#qResult');
  box.classList.remove('hidden', 'ok', 'no');
  box.classList.add(r.correct ? 'ok' : 'no');
  let correctStr;
  if (currentQ.type === 'fill') correctStr = r.answerText;
  else correctStr = (Array.isArray(r.correctAnswer) ? r.correctAnswer : [r.correctAnswer])
    .map(i => String.fromCharCode(65 + i) + '. ' + currentQ.options[i]).join('；');
  const label = r.correct ? '✅ 回答正确' : '❌ 回答错误';
  box.innerHTML = `<div class="label">${label}</div>
    <div>正确答案：${escapeHtml(correctStr)}</div>
    ${r.explanation ? `<div class="exp">解析：${escapeHtml(r.explanation)}</div>` : ''}`;

  // 高亮选项
  if (currentQ.type !== 'fill') {
    const correctSet = new Set(Array.isArray(r.correctAnswer) ? r.correctAnswer : [r.correctAnswer]);
    $$('#qOptions .opt').forEach((div, i) => {
      if (correctSet.has(i)) div.classList.add('correct');
      else if (userSel.includes(i)) div.classList.add('wrong');
    });
  }
  $('#btnSubmit').classList.add('hidden');
  $('#btnNext').classList.remove('hidden');
}

function nextQuestion() {
  currentIdx += 1;
  if (currentIdx >= currentOrder.length) {
    if (reviewMode) {
      endReviewSession({ done: true });   // 完成提示由会话上下文给出
      return;
    }
    // 完成本轮练习
    api('/api/progress/' + currentBank.id + '/next', { method: 'POST', body: JSON.stringify({ idx: 0, done: true }) });
    $('#practiceArea').classList.add('hidden');
    $('#practiceSetup').classList.remove('hidden');
    toast('🎉 本轮练习完成！');
    return;
  }
  if (!reviewMode) {
    api('/api/progress/' + currentBank.id + '/next', { method: 'POST', body: JSON.stringify({ idx: currentIdx }) });
  }
  renderQuestion();
}
$('#btnNext').addEventListener('click', nextQuestion);

// 上一题：回退指针并同步服务端进度（done 重置为未完成）
function prevQuestion() {
  if (currentIdx <= 0) { toast('已经是第一题'); return; }
  currentIdx -= 1;
  if (!reviewMode) {
    api('/api/progress/' + currentBank.id + '/next', {
      method: 'POST', body: JSON.stringify({ idx: currentIdx, done: false })
    }).catch(() => {});
  }
  renderQuestion();
}
$('#btnPrev').addEventListener('click', prevQuestion);

// 跳转到指定题号（1 基）：越界则提示，正常练习模式同步进度
function goToQuestion(n) {
  if (!currentOrder.length) return;
  const target = parseInt(n, 10);
  if (!Number.isFinite(target) || target < 1 || target > currentOrder.length) {
    toast(`请输入 1 ~ ${currentOrder.length} 之间的题号`);
    const jump = $('#jumpInput');
    if (jump) jump.value = currentIdx + 1;
    return;
  }
  currentIdx = target - 1;
  if (!reviewMode) {
    api('/api/progress/' + currentBank.id + '/next', {
      method: 'POST', body: JSON.stringify({ idx: currentIdx, done: false })
    }).catch(() => {});
  }
  renderQuestion();
}
$('#btnJump').addEventListener('click', () => goToQuestion($('#jumpInput').value));
// 跳题输入框内回车直接跳转（不触发全局快捷键）
$('#jumpInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    goToQuestion($('#jumpInput').value);
  }
});

// 当前是否可「提交」：已作答、或处于背题模式（显示答案）时 Enter 应跳到下一题
function canSubmit() {
  if (answered) return false;
  if ($('#showAnswer').checked) return false;
  return true;
}

// ---------- 键盘快捷键：A/B/C/D 选答案 · Enter 提交/下一题 · ←/→ 切题 ----------
document.addEventListener('keydown', e => {
  const area = $('#practiceArea');
  if (!area || area.classList.contains('hidden') || !currentQ) return;

  const t = e.target;
  const tag = t && t.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  // 焦点在按钮上按 Enter：交给按钮原生点击，避免重复触发（如提交后又下一题）
  if (tag === 'BUTTON' && e.key === 'Enter') return;
  if (typing) {
    // 填空题答案输入框内回车 → 提交（其余按键交给输入框本身）
    if (e.key === 'Enter' && t.closest && t.closest('#qOptions')) {
      e.preventDefault();
      if (canSubmit()) submitAnswer(); else nextQuestion();
    }
    return;
  }

  if (e.key === 'ArrowLeft') { e.preventDefault(); prevQuestion(); return; }
  if (e.key === 'ArrowRight') { e.preventDefault(); nextQuestion(); return; }
  if (e.key === 'Enter') {
    e.preventDefault();
    if (canSubmit()) submitAnswer(); else nextQuestion();
    return;
  }
  // A/B/C/D：选择对应选项（非填空、未作答、非背题模式）
  if (currentQ.type !== 'fill' && !answered && !$('#showAnswer').checked) {
    if (/^[a-dA-D]$/.test(e.key)) {
      const idx = e.key.toUpperCase().charCodeAt(0) - 65;
      const opts = $$('#qOptions .opt');
      if (idx < opts.length) {
        e.preventDefault();
        opts[idx].click();
      }
    }
  }
});

// ---------- 切题手势 / 滚轮的公共判定 ----------
// 只有在「练习界面可见且有当前题」时才允许切题
function practiceActive() {
  const area = $('#practiceArea');
  return !!area && !area.classList.contains('hidden') && !!currentQ;
}
// 起点落在这些区域时交给它自己处理，不切题：表单控件 / 弹窗 / 显示面板 / 导航栏
function handOffTarget(t) {
  if (!t) return true;
  if (t.nodeType === 3) t = t.parentElement;              // 文本节点取父元素
  if (!t || !t.tagName) return true;
  const tag = t.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (typeof t.closest !== 'function') return false;
  if (t.closest('.modal-overlay:not(.hidden)')) return true;
  if (t.closest('.topbar, .no-swipe')) return true;
  const dp = $('#dispPanel');
  if (dp && !dp.classList.contains('hidden') && dp.contains(t)) return true;
  return false;
}

// ---------- 手机端：上下滑动切题（整页生效，空白区域同样可滑动） ----------
(function initSwipe() {
  let sx = 0, sy = 0, st = 0, tracking = false;

  document.addEventListener('touchstart', e => {
    tracking = false;
    if (!practiceActive()) return;
    if (e.touches.length !== 1) return;
    if (handOffTarget(e.target)) return;
    sx = e.touches[0].clientX;
    sy = e.touches[0].clientY;
    st = Date.now();
    tracking = true;
  }, { passive: true });

  document.addEventListener('touchend', e => {
    if (!tracking) return;
    tracking = false;
    if (!practiceActive()) return;
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    const dy = t.clientY - sy;
    const dx = t.clientX - sx;
    if (Date.now() - st > 800) return;          // 慢速拖动视为滚动，不处理
    if (Math.abs(dy) < 55) return;              // 位移太小
    if (Math.abs(dx) > Math.abs(dy) * 0.7) return; // 横向手势不处理
    if (dy < 0) nextQuestion();                 // 上滑 → 下一题
    else prevQuestion();                        // 下滑 → 上一题
  }, { passive: true });
})();

// ---------- 电脑端：鼠标滚轮切换上一题 / 下一题（整页生效，空白区域同样可滚） ----------
// 页面还能滚动时先交给页面（便于阅读长题干与解析），滚到边界后继续滚动才切题；
// 冷却 700ms 防止触摸板惯性一次连跳多题。
(function initWheelNav() {
  let lastAt = 0;
  const COOLDOWN = 700;

  const isDesktop = () => window.innerWidth > 820
    && (!window.matchMedia || window.matchMedia('(pointer: fine)').matches);
  const modalOpen = () => !!document.querySelector('.modal-overlay:not(.hidden)');
  // 光标落在可滚动的内部容器（代码块、编辑器列表等）且该容器还能滚时，让容器自己滚
  const innerScrollable = (el, dir) => {
    if (!el || typeof el.closest !== 'function') return false;
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      if (!n || n.nodeType !== 1 || typeof window.getComputedStyle !== 'function') break;
      const oy = window.getComputedStyle(n).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 2) {
        const rest = n.scrollHeight - n.clientHeight;
        if (dir > 0 ? n.scrollTop < rest - 2 : n.scrollTop > 2) return true;
      }
    }
    return false;
  };

  document.addEventListener('wheel', e => {
    if (!isDesktop() || !practiceActive()) return;
    if (handOffTarget(e.target)) return;
    if (modalOpen()) return;

    // 归一化滚动量：行模式 / 页模式换算成像素
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= window.innerHeight || 800;
    if (Math.abs(dy) < 10) return;

    if (innerScrollable(e.target, dy)) return;

    // 内容还能继续滚时让页面滚，滚到边界再切题
    const sc = document.scrollingElement || document.documentElement;
    const max = sc.scrollHeight - sc.clientHeight;
    if (max > 4) {
      const atBottom = sc.scrollTop >= max - 2;
      const atTop = sc.scrollTop <= 2;
      if (dy > 0 && !atBottom) return;
      if (dy < 0 && !atTop) return;
    }

    const now = Date.now();
    if (now - lastAt < COOLDOWN) return;
    lastAt = now;
    if (dy > 0) nextQuestion(); else prevQuestion();
  }, { passive: true });
})();

// ---------- 收藏夹 ----------
function refreshFavBanks() { fillBankSelect('#favBank'); }

// 收藏夹列表：逐题展示并可单独取消收藏
async function loadFavs() {
  const bankId = $('#favBank').value;
  const box = $('#favList');
  if (!bankId) { box.innerHTML = '<p class="hint">暂无题库。</p>'; return; }
  try {
    const { name, questions } = await api('/api/fav/' + bankId);
    if (questions.length === 0) {
      box.innerHTML = `<h3>${escapeHtml(name)} 的收藏夹</h3>
        <p class="hint">暂无收藏的题目。练习或复习时点工具条的「☆ 收藏」即可加入。</p>`;
      return;
    }
    box.innerHTML = `<h3>${escapeHtml(name)} 的收藏夹（${questions.length} 题）</h3>`;
    questions.forEach((q, i) => {
      const item = document.createElement('div');
      item.className = 'card';
      item.style.marginBottom = '12px';
      const ans = q.type === 'fill' ? (q.answerText || '')
        : (Array.isArray(q.answerIndices) ? q.answerIndices : [])
          .map(x => String.fromCharCode(65 + x) + '. ' + q.options[x]).join('；');
      item.innerHTML = `
        <div class="q-meta">
          <span class="tag">${TYPE_LABEL[q.type]}</span>
          <span class="prog"><button data-act="unfav" data-qid="${q.id}">⭐ 取消收藏</button></span>
        </div>
        <div class="q-body">${i + 1}. ${escapeHtml(q.question)}</div>
        ${q.options.length && q.type !== 'fill'
          ? '<div class="q-options">' + q.options.map((o, x) =>
              `<div class="opt"><span class="letter">${String.fromCharCode(65 + x)}</span><span>${escapeHtml(o)}</span></div>`).join('') + '</div>'
          : ''}
        <div class="q-result" style="margin-top:10px;background:#f8f9fa;border:1px solid var(--border);">
          <div>正确答案：${escapeHtml(ans)}</div>
          ${q.explanation ? `<div class="exp">解析：${escapeHtml(q.explanation)}</div>` : ''}
        </div>`;
      box.appendChild(item);
    });
    box.querySelectorAll('[data-act="unfav"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await api('/api/fav/' + bankId + '/toggle', {
            method: 'POST', body: JSON.stringify({ questionId: btn.dataset.qid })
          });
          toast('已取消收藏');
          loadFavs();
        } catch (e) { toast(e.message); }
      });
    });
  } catch (e) { toast(e.message); }
}

// 连续练习收藏夹里的题
async function startFavPractice() {
  const bankId = $('#favBank').value;
  if (!bankId) { toast('请先选择题库'); return; }
  try {
    const { name, questions } = await api('/api/fav/' + bankId);
    enterSession({
      bankId, name, questions,
      hostTab: 'fav', slotSel: '#favPracticeSlot', listSel: '#favList',
      refresh: loadFavs, doneMsg: '🎉 收藏练习完成！', emptyMsg: '收藏夹为空，先去收藏几道题吧'
    });
  } catch (e) { toast(e.message); }
}

$('#btnFavPractice').addEventListener('click', startFavPractice);
$('#btnFavRefresh').addEventListener('click', loadFavs);
$('#favBank').addEventListener('change', loadFavs);
$('#btnFavClear').addEventListener('click', async () => {
  const bankId = $('#favBank').value;
  if (!bankId) return;
  if (!confirm('确定清空该题库的收藏夹？')) return;
  if (reviewMode) endReviewSession();
  try {
    await api('/api/fav/' + bankId + '/clear', { method: 'POST' });
    toast('已清空收藏');
    loadFavs();
  } catch (e) { toast(e.message); }
});

// ---------- 错题集 ----------
function refreshWrongBanks() { fillBankSelect('#wrongBank'); }

// 通用「连续练习」会话：把练习答题区临时移入目标页
// cfg: { bankId, name, questions, hostTab, slotSel, listSel, refresh, doneMsg, emptyMsg }
function enterSession(cfg) {
  if (!cfg.questions.length) { toast(cfg.emptyMsg || '暂无题目'); return; }
  if (reviewMode) endReviewSession();      // 切换会话前先归位上一个
  currentBank = { id: cfg.bankId, name: cfg.name, questions: cfg.questions };
  currentOrder = cfg.questions.map(q => q.id);  // 快照：列表后续变动不影响本轮
  currentIdx = 0;
  reviewMode = true;
  reviewCtx = {
    hostTab: cfg.hostTab, slotSel: cfg.slotSel, listSel: cfg.listSel,
    refresh: cfg.refresh, doneMsg: cfg.doneMsg
  };
  const area = $('#practiceArea');
  $(cfg.slotSel).appendChild(area);
  area.classList.remove('hidden');
  const list = $(cfg.listSel);
  if (list) list.classList.add('hidden');
  renderQuestion();
}

// 结束会话：答题区归位到练习页，恢复列表并刷新；done=true 时提示完成
function endReviewSession(opts) {
  if (!reviewMode) return;
  const done = !!(opts && opts.done);
  const ctx = reviewCtx;
  reviewMode = false;
  reviewCtx = null;
  const area = $('#practiceArea');
  $('#tab-practice').appendChild(area);   // 归位到练习页
  area.classList.add('hidden');
  if (!ctx) return;
  const list = $(ctx.listSel);
  if (list) list.classList.remove('hidden');
  if (ctx.refresh) ctx.refresh();
  if (done) toast(ctx.doneMsg || '🎉 本轮完成！');
}

async function startWrongReview() {
  const bankId = $('#wrongBank').value;
  if (!bankId) { toast('请先选择题库'); return; }
  try {
    const { name, questions } = await api('/api/wrong/' + bankId);
    enterSession({
      bankId, name, questions,
      hostTab: 'wrong', slotSel: '#wrongPracticeSlot', listSel: '#wrongList',
      refresh: reviewWrong, doneMsg: '🎉 错题复习完成！', emptyMsg: '暂无错题，继续保持！'
    });
  } catch (e) { toast(e.message); }
}
$('#btnWrongPractice').addEventListener('click', startWrongReview);

async function reviewWrong() {
  const bankId = $('#wrongBank').value;
  if (!bankId) { toast('请先选择题库'); return; }
  try {
    const { name, questions } = await api('/api/wrong/' + bankId);
    const box = $('#wrongList');
    if (questions.length === 0) {
      box.innerHTML = `<h3>${escapeHtml(name)} 的错题集</h3><p class="hint">暂无错题，继续保持！</p>`;
      return;
    }
    box.innerHTML = `<h3>${escapeHtml(name)} 的错题集（${questions.length} 题）</h3>`;
    questions.forEach((q, i) => {
      const item = document.createElement('div');
      item.className = 'card';
      item.style.marginBottom = '12px';
      const ans = q.type === 'fill' ? q.answerText
        : (Array.isArray(q.answerIndices) ? q.answerIndices : []).map(x => String.fromCharCode(65 + x) + '. ' + q.options[x]).join('；');
      item.innerHTML = `
        <div class="q-meta"><span class="tag">${TYPE_LABEL[q.type]}</span>
          <span class="prog">错 ${q.wrongCount} 次</span></div>
        <div class="q-body">${i + 1}. ${escapeHtml(q.question)}</div>
        ${q.options.length && q.type !== 'fill' ? '<div class="q-options">' + q.options.map((o, x) => `<div class="opt"><span class="letter">${String.fromCharCode(65 + x)}</span><span>${escapeHtml(o)}</span></div>`).join('') + '</div>' : ''}
        <div class="q-result ${q.type === 'fill' ? '' : ''}" style="margin-top:10px;background:#f8f9fa;border:1px solid var(--border);">
          <div>正确答案：${escapeHtml(ans)}</div>
          ${q.explanation ? `<div class="exp">解析：${escapeHtml(q.explanation)}</div>` : ''}
        </div>`;
      box.appendChild(item);
    });
  } catch (e) { toast(e.message); }
}
$('#btnWrongReview').addEventListener('click', reviewWrong);
$('#btnWrongClear').addEventListener('click', async () => {
  const bankId = $('#wrongBank').value;
  if (!bankId) return;
  if (!confirm('确定清空该题库的错题集？')) return;
  if (reviewMode) endReviewSession();
  try { await api('/api/wrong/' + bankId + '/clear', { method: 'POST' }); toast('已清空'); reviewWrong(); }
  catch (e) { toast(e.message); }
});

// ---------- 进度 ----------
async function loadProgress() {
  try {
    const { banks } = await api('/api/banks');
    const box = $('#progressList');
    if (banks.length === 0) { box.innerHTML = '<p class="hint">暂无题库。</p>'; return; }
    box.innerHTML = '';
    for (const b of banks) {
      let prog = { answered: 0, total: b.count, correctCount: 0, wrongCount: 0, done: false };
      try { prog = await api('/api/progress/' + b.id); } catch (e) {}
      const pct = prog.total ? Math.round(prog.answered / prog.total * 100) : 0;
      const div = document.createElement('div');
      div.className = 'bank-item';
      div.innerHTML = `
        <div class="info">
          <span class="name">${escapeHtml(b.name)}</span>
          <span class="sub">已答 ${prog.answered}/${prog.total} · 对 ${prog.correctCount} · 错 ${prog.wrongCount} ${prog.done ? '· 已完成' : ''}</span>
        </div>
        <div style="flex:1;max-width:200px;margin-left:16px;">
          <div style="background:var(--border);height:8px;border-radius:999px;overflow:hidden;">
            <div style="width:${pct}%;background:var(--primary);height:100%;"></div>
          </div>
        </div>`;
      box.appendChild(div);
    }
  } catch (e) { toast(e.message); }
}

// ---------- 用户中心：切到「用户」页时刷新 ----------
async function loadUserTab() {
  await loadProgress();
  if (me && me.role === 'admin') { loadUsers(); loadAdminStats(); }
}

// 管理员专属：系统概览统计
async function loadAdminStats() {
  if (!me || me.role !== 'admin') return;
  try {
    const { stats } = await api('/api/admin/overview');
    const items = [
      ['账号总数', stats.users],
      ['管理员', stats.admins],
      ['题库', stats.banks],
      ['题目', stats.questions],
      ['共享题库', stats.sharedBanks],
      ['错题记录', stats.wrongTotal],
      ['有效邀请码', `${stats.activeInvites || 0} / ${stats.invites || 0}`]
    ];
    $('#adminStats').innerHTML = items.map(([k, v]) =>
      `<div class="stat"><b>${v}</b><small>${k}</small></div>`).join('');
  } catch (e) { /* 非管理员或接口不可用则忽略 */ }
}

// ---------- 工具 ----------
function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function fmtDate(s) {
  if (!s) return '';
  const d = new Date(s);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ---------- 显示设置：夜间模式 + 字号调节 + 主题风格 ----------
const NIGHT_KEY = 'quiz_night';
const FONT_KEY = 'quiz_font';
const THEME_KEY = 'quiz_theme';

// 6 套「清新」同源配色（id 对应 style.css 里的 body.theme-xxx；首项为默认，不挂 class）
const THEMES = [
  { id: '',       name: '湖水青 · 默认', c: '#0e7c8b' },
  { id: 'mint',   name: '薄荷绿',        c: '#17845c' },
  { id: 'amber',  name: '暖杏橙',        c: '#ab5a1c' },
  { id: 'sky',    name: '雾霭蓝',        c: '#2b6a96' },
  { id: 'lilac',  name: '藕荷紫',        c: '#74549e' },
  { id: 'slate',  name: '墨竹灰',        c: '#456053' },
];
const THEME_IDS = THEMES.map(t => t.id);

function applyTheme(id) {
  // 旧版本存下的品牌主题 id 已下线，统一回落到默认配色
  if (!THEME_IDS.includes(id)) id = '';
  document.body.classList.forEach(c => { if (c.startsWith('theme-')) document.body.classList.remove(c); });
  if (id) document.body.classList.add('theme-' + id);
  const dots = $$('#themeDots .theme-dot');
  dots.forEach(d => d.classList.toggle('on', d.dataset.id === id));
  localStorage.setItem(THEME_KEY, id);
}

function renderThemeDots() {
  const box = $('#themeDots');
  if (!box) return;
  box.innerHTML = THEMES.map(t =>
    `<button class="theme-dot" data-id="${t.id}" data-name="${t.name}" title="${t.name}"
      style="background:${t.c};"></button>`
  ).join('');
  box.querySelectorAll('.theme-dot').forEach(d => {
    d.addEventListener('click', () => applyTheme(d.dataset.id));
  });
}

function applyNight(on) {
  document.body.classList.toggle('night', on);
  const chk = $('#nightChk');
  if (chk) chk.checked = on;
}
function applyFont(pct) {
  pct = Math.min(180, Math.max(80, Math.round(pct / 5) * 5));
  document.documentElement.style.setProperty('--fs', (pct / 100).toFixed(2));
  const slider = $('#fontSlider');
  if (slider) slider.value = pct;
  const val = $('#fontVal');
  if (val) val.textContent = pct + '%';
  localStorage.setItem(FONT_KEY, String(pct));
}
function initDisplaySettings() {
  const dispToggle = $('#dispToggle');
  const dispPanel = $('#dispPanel');
  if (!dispToggle || !dispPanel) return;
  dispToggle.addEventListener('click', e => { e.stopPropagation(); dispPanel.classList.toggle('hidden'); });
  document.addEventListener('click', e => {
    if (!dispPanel.contains(e.target) && e.target !== dispToggle) dispPanel.classList.add('hidden');
  });
  applyNight(localStorage.getItem(NIGHT_KEY) === '1');
  $('#nightChk').addEventListener('change', () => {
    const on = $('#nightChk').checked;
    applyNight(on);
    localStorage.setItem(NIGHT_KEY, on ? '1' : '0');
  });
  applyFont(parseInt(localStorage.getItem(FONT_KEY) || '100', 10));
  $('#fontSlider').addEventListener('input', () => applyFont(parseInt($('#fontSlider').value, 10)));
  $('#fontPlus').addEventListener('click', () => applyFont(parseInt($('#fontSlider').value, 10) + 10));
  $('#fontMinus').addEventListener('click', () => applyFont(parseInt($('#fontSlider').value, 10) - 10));
  $('#fontReset').addEventListener('click', () => applyFont(100));
  renderThemeDots();
  applyTheme(localStorage.getItem(THEME_KEY) || '');
}

// 初始化：先确认登录状态，通过后再加载数据
initDisplaySettings();
requireLogin().then(ok => { if (ok) bootAfterAuth(); });
