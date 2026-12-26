'use strict';
// 管理后台：设置 / 舷号（邀请码） / 账号 / 题库 / 备份还原
const $ = sel => document.querySelector(sel);
const $$ = sel => Array.prototype.slice.call(document.querySelectorAll(sel));

function toast(msg) {
  if (!msg) return;  // 无权限等场景已弹窗提示，跳过空消息避免重复浮层
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 2400);
}
function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function fmtDate(s) {
  if (!s) return '—';
  const d = new Date(s);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
async function api(path, opts) {
  const res = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
  let data; try { data = await res.json(); } catch (e) { data = {}; }
  if (res.status === 401 && data.needAuth) { location.replace('/login?to=%2Fadmin'); throw new Error('未登录'); }
  // 无权限：只弹窗提示，不跳转页面（抛空消息错误，避免调用方 toast 重复提示）
  if (res.status === 403) {
    if (typeof UIDialog !== 'undefined') UIDialog.alert({ title: '无权限', message: data.error || '你没有权限执行该操作' });
    throw new Error('');
  }
  if (!res.ok || data.ok === false) throw new Error(data.error || ('请求失败 ' + res.status));
  return data;
}
function setMsg(sel, text, ok) {
  const el = $(sel);
  el.textContent = text || '';
  el.style.color = ok ? 'var(--ok)' : 'var(--err)';
}

// ---------- 概览与设置 ----------
async function loadOverview() {
  const { stats, settings } = await api('/api/admin/overview');
  const cards = [
    ['账号总数', stats.users], ['管理员', stats.admins],
    ['题库总数', stats.banks], ['题目总数', stats.questions],
    ['共享题库', stats.sharedBanks], ['错题记录', stats.wrongTotal],
    ['舷号（邀请码）', `${stats.activeInvites}/${stats.invites}`], ['在线会话', stats.sessions]
  ];
  $('#statGrid').innerHTML = cards.map(([k, v]) =>
    `<div class="stat"><b>${escapeHtml(v)}</b><small>${escapeHtml(k)}</small></div>`).join('');

  $('#setAllowRegister').checked = !!settings.allowRegister;
  $('#setNeedCode').checked = !!settings.registerCodeRequired;
  $('#setAllowUpload').checked = !!settings.allowUpload;
  $('#setUploadLimit').value = settings.uploadLimit || 0;
  $('#settingsMsg').textContent = settings.updatedAt
    ? `最后由 ${settings.updatedBy || '管理员'} 修改于 ${fmtDate(settings.updatedAt)}` : '';
  brandLogo = settings.logo || '';
  $('#brandName').value = settings.siteName || '';
  $('#brandLogoUrl').value = /^https?:/i.test(brandLogo) ? brandLogo : '';
  renderBrandPreview();
}

// ---------- 成就勋章管理（仅超管） ----------
let badgeDraft = [];   // 勋章编辑草案
const BADGE_TYPES = [
  { v: 'accuracy', t: '单次正确率 (%)' }, { v: 'combo', t: '单次最高连对' },
  { v: 'answered', t: '累计答题数' }, { v: 'banks', t: '题库数量' },
  { v: 'streak', t: '连续签到天数' }, { v: 'perfect', t: '单次全对' }
];
function renderBadges(list) {
  badgeDraft = (list || []).map(b => Object.assign({}, b));
  const box = $('#badgeList');
  if (!box) return;
  if (!badgeDraft.length) { box.innerHTML = '<p class="hint">还没有勋章，点「新增勋章」创建一枚。</p>'; return; }
  box.innerHTML = badgeDraft.map((b, i) => `
    <div class="bank-item badge-edit-row" data-i="${i}">
      <div class="info" style="flex:1;min-width:0;">
        <div class="name-row"><span class="name">${escapeHtml(b.icon || '🏅')} ${escapeHtml(b.name)}</span>${b.enabled === false ? '<span class="tag">已停用</span>' : '<span class="tag blue">生效中</span>'}</div>
        <span class="sub">${escapeHtml(b.cond || '')} · ${escapeHtml((BADGE_TYPES.find(t => t.v === b.type) || {}).t || b.type)} ≥ ${escapeHtml(b.threshold)}</span>
      </div>
      <div class="ops" style="margin-left:0;gap:6px;">
        <button data-act="edit" data-i="${i}">编辑</button>
        <button data-act="toggle" data-i="${i}">${b.enabled === false ? '启用' : '停用'}</button>
        <button data-act="del" data-i="${i}" class="danger">删除</button>
      </div>
    </div>`).join('');
  box.querySelectorAll('button').forEach(btn => btn.addEventListener('click', async () => {
    const i = Number(btn.dataset.i), b = badgeDraft[i];
    if (!b) return;
    const act = btn.dataset.act;
    if (act === 'toggle') { b.enabled = b.enabled === false; renderBadges(badgeDraft); }
    else if (act === 'del') {
      if (await UIDialog.confirm({ title: '删除勋章', message: `删除勋章「${b.name}」？`, danger: true })) {
        badgeDraft.splice(i, 1); renderBadges(badgeDraft);
      }
    }
    else if (act === 'edit') openBadgeEditor(i);
  }));
}
async function openBadgeEditor(index) {
  const b = index == null ? { icon: '🏅', name: '', cond: '', type: 'accuracy', threshold: 80, enabled: true } : badgeDraft[index];
  // 表单弹窗一次填写全部字段，替代原来的 5 连原生 prompt
  const r = await UIDialog.form({
    title: index == null ? '新增勋章' : '编辑勋章',
    message: '设置勋章的图标、名称、解锁条件与判定阈值。',
    okText: '保存',
    fields: [
      { key: 'icon', label: '图标（emoji）', value: b.icon || '🏅', maxlength: 8, required: true },
      { key: 'name', label: '名称（最多 16 字）', value: b.name || '', maxlength: 16, required: true },
      { key: 'cond', label: '条件说明（最多 40 字）', value: b.cond || '', maxlength: 40 },
      { key: 'type', label: '判定类型', type: 'select', value: b.type || 'accuracy',
        options: BADGE_TYPES.map(t => ({ value: t.v, label: t.t })) },
      { key: 'threshold', label: '阈值（正确率 1-100；其余填数值；全对填 1）', type: 'number',
        value: String(b.threshold || 80) }
    ]
  });
  if (!r) return;
  const realType = BADGE_TYPES.some(t => t.v === r.type) ? r.type : 'accuracy';
  const th = Math.max(1, parseInt(r.threshold, 10) || (realType === 'accuracy' ? 80 : 1));
  const next = Object.assign({}, b, {
    id: b.id || ('b' + Date.now().toString(36) + Math.floor(Math.random() * 1000)),
    icon: r.icon.slice(0, 8) || '🏅', name: r.name.slice(0, 16),
    cond: r.cond.slice(0, 40), type: realType,
    threshold: realType === 'accuracy' ? Math.min(100, th) : th, enabled: b.enabled !== false
  });
  if (index == null) badgeDraft.push(next); else badgeDraft[index] = next;
  renderBadges(badgeDraft);
}
$('#btnAddBadge') && $('#btnAddBadge').addEventListener('click', () => openBadgeEditor(null));
$('#btnSaveBadges') && $('#btnSaveBadges').addEventListener('click', async () => {
  try {
    await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ badges: badgeDraft }) });
    setMsg('#badgesMsg', `已保存 ${badgeDraft.length} 枚勋章`, true);
    toast('勋章设置已保存');
    loadBadges();
  } catch (e) { setMsg('#badgesMsg', e.message, false); }
});
async function loadBadges() {
  if (!$('#badgeList')) return;
  try {
    const { settings } = await api('/api/admin/overview');
    renderBadges(settings.badges || []);
  } catch (e) { setMsg('#badgesMsg', e.message, false); }
}

// ---------- 全站公告管理（仅超管） ----------
let announcementDraft = [];
function renderAnnouncements(list) {
  announcementDraft = (list || []).map(a => Object.assign({}, a));
  const box = $('#announcementList');
  if (!box) return;
  if (!announcementDraft.length) {
    box.innerHTML = '<p class="hint">还没有公告，点「新增公告」发布一条。</p>';
    return;
  }
  box.innerHTML = announcementDraft.map((a, i) => `
    <div class="bank-item announcement-row${a.pinned ? ' pinned' : ''}" data-i="${i}">
      <div class="info" style="flex:1;min-width:0;">
        <div class="name-row">
          <span class="name">${a.pinned ? '<span class="tag warn">置顶</span> ' : ''}${escapeHtml(a.text)}</span>
          ${a.enabled === false ? '<span class="tag">已停用</span>' : '<span class="tag blue">生效中</span>'}
        </div>
        <span class="sub">发布 ${fmtDate(a.createdAt)}</span>
      </div>
      <div class="ops" style="margin-left:0;gap:6px;flex-wrap:wrap;">
        <button data-act="edit" data-i="${i}">编辑</button>
        <button data-act="pin" data-i="${i}">${a.pinned ? '取消置顶' : '置顶'}</button>
        <button data-act="toggle" data-i="${i}">${a.enabled === false ? '启用' : '停用'}</button>
        <button data-act="del" data-i="${i}" class="danger">删除</button>
      </div>
    </div>`).join('');
  box.querySelectorAll('button').forEach(btn => btn.addEventListener('click', async () => {
    const i = Number(btn.dataset.i), a = announcementDraft[i];
    if (!a) return;
    const act = btn.dataset.act;
    if (act === 'pin') { a.pinned = !a.pinned; renderAnnouncements(announcementDraft); }
    else if (act === 'toggle') { a.enabled = a.enabled === false; renderAnnouncements(announcementDraft); }
    else if (act === 'del') {
      if (await UIDialog.confirm({ title: '删除公告', message: '确定删除这条公告？', danger: true })) {
        announcementDraft.splice(i, 1); renderAnnouncements(announcementDraft);
      }
    }
    else if (act === 'edit') openAnnouncementEditor(i);
  }));
}
async function openAnnouncementEditor(index) {
  const a = index == null
    ? { text: '', pinned: false, enabled: true }
    : announcementDraft[index];
  const r = await UIDialog.form({
    title: index == null ? '新增公告' : '编辑公告',
    message: '公告内容会展示在首页，置顶公告以更大字号和醒目颜色显示。',
    okText: '保存',
    fields: [
      { key: 'text', label: '公告内容（最多 200 字）', type: 'textarea', rows: 4,
        value: a.text || '', maxlength: 200, required: true }
    ]
  });
  if (!r) return;
  const next = Object.assign({}, a, {
    id: a.id || ('a' + Date.now().toString(36) + Math.floor(Math.random() * 1000)),
    text: r.text.slice(0, 200),
    pinned: !!a.pinned,
    enabled: a.enabled !== false,
    createdAt: a.createdAt || new Date().toISOString()
  });
  if (index == null) announcementDraft.push(next); else announcementDraft[index] = next;
  renderAnnouncements(announcementDraft);
}
$('#btnAddAnnouncement') && $('#btnAddAnnouncement').addEventListener('click', () => openAnnouncementEditor(null));
$('#btnSaveAnnouncements') && $('#btnSaveAnnouncements').addEventListener('click', async () => {
  try {
    await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ announcements: announcementDraft }) });
    setMsg('#announcementsMsg', `已保存 ${announcementDraft.length} 条公告`, true);
    toast('公告已保存');
    loadAnnouncements();
  } catch (e) { setMsg('#announcementsMsg', e.message, false); }
});
async function loadAnnouncements() {
  if (!$('#announcementList')) return;
  try {
    const { settings } = await api('/api/admin/overview');
    renderAnnouncements(settings.announcements || []);
  } catch (e) { setMsg('#announcementsMsg', e.message, false); }
}

// ---------- 用户反馈（仅超管） ----------
function renderFeedback(list, unread) {
  const box = $('#feedbackList');
  const cnt = $('#feedbackUnreadCount');
  if (cnt) cnt.textContent = unread ? `未读 ${unread}` : '全部已读';
  const hint = $('#feedbackUnreadHint');
  if (hint) hint.textContent = unread
    ? `📨 有 ${unread} 条用户反馈待查看，请到「用户反馈」处理。`
    : '';
  if (!box) return;
  if (!list.length) { box.innerHTML = '<p class="hint">暂无用户反馈。</p>'; return; }
  box.innerHTML = list.map(f => `
    <div class="bank-item feedback-row${f.read ? '' : ' unread'}" data-id="${escapeHtml(f.id)}">
      <div class="info" style="flex:1;min-width:0;">
        <div class="name-row">
          <span class="tag ${f.type === 'bug' ? 'warn' : 'blue'}">${f.type === 'bug' ? '🐞 BUG' : '💡 建议'}</span>
          ${f.read ? '' : '<span class="tag">未读</span>'}
          <span class="name">${escapeHtml(f.displayName || f.username || '用户')}</span>
        </div>
        <span class="sub">${fmtDate(f.createdAt)}</span>
        <div class="feedback-text">${escapeHtml(f.text)}</div>
        ${f.reply ? `<div class="feedback-reply">↳ 回复：${escapeHtml(f.reply)}</div>` : ''}
      </div>
      <div class="ops" style="margin-left:0;gap:6px;flex-wrap:wrap;">
        ${f.read ? '' : '<button data-act="read" data-id="' + escapeHtml(f.id) + '">标为已读</button>'}
        <button data-act="reply" data-id="${escapeHtml(f.id)}">${f.reply ? '修改回复' : '回复'}</button>
        <button data-act="del" data-id="${escapeHtml(f.id)}" class="danger">删除</button>
      </div>
    </div>`).join('');
  box.querySelectorAll('button').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.dataset.id, act = btn.dataset.act;
    try {
      if (act === 'read') {
        await api('/api/admin/feedback/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ read: true }) });
      } else if (act === 'reply') {
        const f = list.find(x => x.id === id);
        const r = await UIDialog.prompt({ title: '回复反馈', message: `回复「${f ? (f.displayName || f.username) : '用户'}」：`, value: f && f.reply ? f.reply : '', okText: '保存回复' });
        if (r === null) return;
        await api('/api/admin/feedback/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ reply: r, read: true }) });
      } else if (act === 'del') {
        if (!await UIDialog.confirm({ title: '删除反馈', message: '确定删除这条反馈？', danger: true })) return;
        await api('/api/admin/feedback/' + encodeURIComponent(id), { method: 'DELETE' });
      }
      loadFeedback();
    } catch (e) { toast(e.message); }
  }));
}
async function loadFeedback() {
  if (!$('#feedbackList')) return;
  try {
    const r = await api('/api/admin/feedback');
    renderFeedback(r.feedback || [], r.unread || 0);
  } catch (e) { /* 非超管不显示该分区，忽略 */ }
}
$('#btnRefreshFeedback') && $('#btnRefreshFeedback').addEventListener('click', loadFeedback);
$('#btnFeedbackReadAll') && $('#btnFeedbackReadAll').addEventListener('click', async () => {
  try { await api('/api/admin/feedback/read-all', { method: 'POST' }); loadFeedback(); }
  catch (e) { toast(e.message); }
});

// ---------- 品牌设置（网站名称 / Logo） ----------
let brandLogo = '';   // 当前 Logo：图片 URL 或 data URL

function renderBrandPreview() {
  const name = $('#brandName').value.trim() || '答题岛';
  $('#brandPreviewName').textContent = name;
  const box = $('#brandPreviewLogo');
  if (brandLogo) {
    box.innerHTML = `<img src="${brandLogo.replace(/"/g, '&quot;')}" alt="logo" />`;
    box.classList.add('has-img');
  } else {
    box.textContent = '📚';
    box.classList.remove('has-img');
  }
  const kb = brandLogo.startsWith('data:') ? Math.round(brandLogo.length * 0.75 / 1024) : 0;
  $('#brandLogoInfo').textContent = brandLogo
    ? (kb ? `已就绪：内联图片约 ${kb} KB` : '已就绪：外链图片')
    : '支持 PNG / JPG / SVG，建议正方形，上传后会自动压缩。';
}

// 本地图片 → 等比压缩为 data URL，避免 db.json 膨胀
function readImageAsDataURL(file, maxSize) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('未选择图片'));
    if (!/^image\//.test(file.type)) return reject(new Error('请选择图片文件'));
    const limit = maxSize || 256;
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片解析失败'));
      img.onload = () => {
        try {
          let { width, height } = img;
          const scale = Math.min(1, limit / Math.max(width, height));
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
          const cv = document.createElement('canvas');
          cv.width = width; cv.height = height;
          const ctx = cv.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(cv.toDataURL('image/png'));
        } catch (e) { reject(new Error('图片处理失败：' + e.message)); }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

$('#brandName').addEventListener('input', renderBrandPreview);
$('#brandLogoUrl').addEventListener('input', () => {
  const v = $('#brandLogoUrl').value.trim();
  if (v && /^https?:\/\//i.test(v)) { brandLogo = v; renderBrandPreview(); }
});
$('#btnPickLogo').addEventListener('click', () => $('#brandLogoFile').click());
$('#brandLogoFile').addEventListener('change', async () => {
  const file = $('#brandLogoFile').files[0];
  if (!file) return;
  try {
    brandLogo = await readImageAsDataURL(file, 256);
    $('#brandLogoUrl').value = '';
    renderBrandPreview();
    setMsg('#brandMsg', '图片已就绪，点「保存品牌设置」生效', true);
  } catch (e) { setMsg('#brandMsg', e.message, false); }
  $('#brandLogoFile').value = '';
});
$('#btnClearLogo').addEventListener('click', () => {
  brandLogo = '';
  $('#brandLogoUrl').value = '';
  renderBrandPreview();
  setMsg('#brandMsg', '已清除 Logo（保存后生效）', true);
});
$('#btnSaveBrand').addEventListener('click', async () => {
  try {
    const url = $('#brandLogoUrl').value.trim();
    await api('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        siteName: $('#brandName').value.trim(),
        logo: /^https?:\/\//i.test(url) ? url : brandLogo
      })
    });
    setMsg('#brandMsg', '品牌设置已保存，刷新页面即可看到', true);
    toast('品牌设置已保存');
    applyBrandSelf();
    loadOverview();
  } catch (e) { setMsg('#brandMsg', e.message, false); }
});

// 立即把品牌应用到本页与浏览器标签
function applyBrandSelf() {
  const name = $('#brandName').value.trim() || '答题岛';
  document.title = '管理后台 · ' + name;
  let icon = document.querySelector('link[rel="icon"]');
  if (!icon) {
    icon = document.createElement('link');
    icon.rel = 'icon';
    document.head.appendChild(icon);
  }
  icon.href = brandLogo || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ctext y='26' font-size='26'%3E%F0%9F%93%9A%3C/text%3E%3C/svg%3E";
}

$('#btnSaveSettings').addEventListener('click', async () => {
  try {
    await api('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        allowRegister: $('#setAllowRegister').checked,
        registerCodeRequired: $('#setNeedCode').checked,
        allowUpload: $('#setAllowUpload').checked,
        uploadLimit: parseInt($('#setUploadLimit').value, 10) || 0
      })
    });
    setMsg('#settingsMsg', '设置已保存并生效', true);
    toast('设置已保存');
    loadOverview();
  } catch (e) { setMsg('#settingsMsg', e.message, false); }
});

// ---------- 舷号（邀请码） ----------
// 舷号共享标签候选：仅自己创建 / 共享可见题库中已有的标签（与主页私有化规则一致）
async function loadInviteTagCandidates() {
  const box = $('#invTagPicker');
  if (!box) return;
  try {
    const { banks } = await api('/api/banks');
    const counts = new Map();
    (banks || []).filter(b => b.mine || b.shared).forEach(b => {
      (b.tags || []).forEach(t => counts.set(t, (counts.get(t) || 0) + 1));
    });
    const tags = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b, 'zh'));
    const selected = () => Array.from(box.querySelectorAll('input:checked')).map(i => i.value);
    box.innerHTML = tags.length
      ? tags.map(t => `<label class="te-chip"><input type="checkbox" value="${escapeHtml(t)}" /> ${escapeHtml(t)}</label>`).join('')
      : '<span class="hint">当前还没有可用标签，先在题库上添加分类。</span>';
    box.querySelectorAll('input').forEach(i => i.addEventListener('change', () => {
      const sel = selected();
      if (sel.length > 8) { i.checked = false; toast('最多共享 8 个标签'); }
    }));
  } catch (e) { box.innerHTML = '<span class="hint warn">标签加载失败</span>'; }
}

async function loadInvites() {
  const { invites } = await api('/api/admin/invites');
  const box = $('#inviteList');
  if (!invites.length) { box.innerHTML = '<p class="hint">还没有舷号（邀请码），先生成一个吧。</p>'; return; }
  box.innerHTML = invites.map(c => {
    const expired = c.expiresAt && new Date(c.expiresAt).getTime() < Date.now();
    const state = c.revoked ? '<span class="tag">已停用</span>'
      : expired ? '<span class="tag">已过期</span>'
        : (c.maxUses > 0 && c.uses >= c.maxUses) ? '<span class="tag">已用完</span>'
          : '<span class="tag cyan">可用</span>';
    return `<div class="bank-item">
      <div class="info">
        <span class="name"><code class="code-tag">${escapeHtml(c.code)}</code> ${state}
          ${c.role === 'captain' ? '<span class="tag warn">舰长码</span>' : (c.role === 'admin' ? '<span class="tag warn">舰长码</span>' : '<span class="tag cyan">船员码</span>')}${c.builtin ? '<span class="tag">内置</span>' : ''}</span>
        <span class="sub">创建 ${fmtDate(c.createdAt)}${c.createdBy ? ' · 由 ' + escapeHtml(c.createdBy) : ''} · 用量 ${c.uses}${c.maxUses ? '/' + c.maxUses : ' / 不限'} · ${c.expiresAt ? '截止 ' + fmtDate(c.expiresAt) : '长期有效'}${c.note ? ' · ' + escapeHtml(c.note) : ''}</span>
        ${(c.tags && c.tags.length) ? `<span class="bank-tags">${c.tags.map(t => `<span class="tag mini">${escapeHtml(t)}</span>`).join('')}</span>` : ''}
      </div>
      <div class="ops">
        <button data-act="copy" data-code="${escapeHtml(c.code)}">复制</button>
        <button data-act="toggle" data-code="${escapeHtml(c.code)}">${c.revoked ? '启用' : '停用'}</button>
        ${c.builtin ? '' : `<button data-act="del" data-code="${escapeHtml(c.code)}" class="danger">删除</button>`}
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.code;
      try {
        if (btn.dataset.act === 'copy') {
          try { await navigator.clipboard.writeText(code); toast('已复制：' + code); }
          catch (e) { await UIDialog.prompt({ title: '复制舷号（邀请码）', message: '手动复制以下舷号：', value: code, okText: '知道了', cancelText: null }); }
        } else if (btn.dataset.act === 'toggle') {
          await api('/api/admin/invites/' + encodeURIComponent(code), {
            method: 'PATCH', body: JSON.stringify({ revoked: btn.textContent === '停用' })
          });
          loadInvites();
        } else if (btn.dataset.act === 'del') {
          if (!await UIDialog.confirm({ title: '删除舷号（邀请码）', message: '删除该舷号（邀请码）？已注册账号不受影响。', danger: true })) return;
          await api('/api/admin/invites/' + encodeURIComponent(code), { method: 'DELETE' });
          loadInvites();
        }
      } catch (e) { toast(e.message); }
    });
  });
}

$('#btnCreateInvite').addEventListener('click', async () => {
  try {
    const r = await api('/api/admin/invites', {
      method: 'POST',
      body: JSON.stringify({
        count: parseInt($('#invCount').value, 10) || 1,
        maxUses: parseInt($('#invUses').value, 10) || 0,
        days: parseInt($('#invDays').value, 10) || 0,
        role: $('#invRole').value,
        note: $('#invNote').value.trim(),
        tags: Array.from(document.querySelectorAll('#invTagPicker input:checked')).map(i => i.value)
      })
    });
    setMsg('#inviteMsg', '已生成：' + r.invites.join('、'), true);
    $('#invNote').value = '';
    document.querySelectorAll('#invTagPicker input:checked').forEach(i => { i.checked = false; });
    loadInvites();
  } catch (e) { setMsg('#inviteMsg', e.message, false); }
});

// ---------- 账号 ----------
function roleLabel(r) {
  return r === 'superadmin' || r === 'admin' ? '超级管理员' : (r === 'captain' ? '舰长' : '船员');
}
async function loadUsers() {
  const { users } = await api('/api/users');
  const me = (await api('/api/auth/me')).user;
  const box = $('#adminUserList');
  const countEl = $('#adminUserCount');
  if (countEl) countEl.textContent = `共 ${users.length} 个`;
  if (!users.length) { box.innerHTML = '<p class="hint">暂无账号。</p>'; return; }
  box.innerHTML = users.map(u => {
    const isMe = me && u.id === me.id;
    const roleTag = u.role === 'superadmin' ? '<span class="tag">超级管理员</span>'
      : (u.role === 'captain' ? '<span class="tag warn">舰长</span>' : '<span class="tag cyan">船员</span>');
    return `<div class="bank-item">
      <div class="info">
        <span class="name">${escapeHtml(u.displayName || u.username)} ${roleTag}${isMe ? '<span class="tag blue">我</span>' : ''}</span>
        <span class="sub">题库 ${u.bankCount} 个 · 会话 ${u.activeSessions} · 注册 ${fmtDate(u.createdAt)}${u.registeredBy ? ' · 舷号（邀请码） ' + escapeHtml(u.registeredBy) : ''}</span>
      </div>
      <div class="ops">
        ${isMe || me.role !== 'superadmin' ? '' : `<select class="role-sel" data-act="role" data-id="${u.id}">
          <option value="crew" ${u.role === 'crew' ? 'selected' : ''}>船员</option>
          <option value="captain" ${u.role === 'captain' ? 'selected' : ''}>舰长</option>
          <option value="superadmin" ${u.role === 'superadmin' ? 'selected' : ''}>超级管理员</option>
        </select>`}
        ${isMe ? '' : `<button data-act="pwd" data-id="${u.id}">重置密码</button>`}
        ${isMe ? '' : `<button data-act="del" data-id="${u.id}" class="danger">删除</button>`}
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('select[data-act="role"]').forEach(sel => {
    sel.addEventListener('change', () => onUserAction('role', sel.dataset.id, users, sel.value));
  });
  box.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => onUserAction(btn.dataset.act, btn.dataset.id, users));
  });
}

async function onUserAction(act, id, users, roleVal) {
  try {
    const u = users.find(x => x.id === id);
    if (act === 'role') {
      const role = roleVal;
      if (!role) return;
      await api('/api/users/' + id, { method: 'PATCH', body: JSON.stringify({ role }) });
      toast('角色已更新为「' + roleLabel(role) + '」');
    } else if (act === 'pwd') {
      const np = await UIDialog.prompt({ title: '重置密码', message: `为「${u.username}」设置新密码（至少 6 位）：`, password: true });
      if (np === null) return;
      if (np.length < 6) { toast('密码至少 6 位'); return; }
      await api('/api/users/' + id, { method: 'PATCH', body: JSON.stringify({ password: np }) });
      toast('密码已重置');
    } else if (act === 'del') {
      if (!await UIDialog.confirm({ title: '删除账号', message: `删除账号「${u.username}」？其私有题库与所有人的相关记录会一并清除。`, danger: true })) return;
      const r = await api('/api/users/' + id, { method: 'DELETE' });
      toast(`已删除${r.banksRemoved ? `，含 ${r.banksRemoved} 个题库` : ''}`);
    }
    loadUsers(); loadOverview(); loadBanks();
  } catch (e) { toast(e.message); }
}

// ---------- 题库 ----------
async function loadBanks() {
  const { banks } = await api('/api/banks');
  const box = $('#adminBankList');
  const countEl = $('#adminBankCount');
  if (countEl) countEl.textContent = `共 ${banks.length} 个`;
  if (!banks.length) { box.innerHTML = '<p class="hint">暂无题库。</p>'; return; }
  box.innerHTML = banks.map(b => `
    <div class="bank-item">
      <div class="info">
        <div class="name-row"><span class="name">${escapeHtml(b.name)}</span>${b.shared ? '<span class="tag blue">已共享</span>' : '<span class="tag">私有</span>'}<span class="tag cyan">${escapeHtml(b.ownerName || '未知')}</span></div>
        <span class="sub">${b.count} 题 · 错题 ${b.wrongCount} · 收藏 ${b.favoriteCount} · 创建 ${fmtDate(b.createdAt)}</span>
      </div>
      <div class="ops">
        <button data-act="edit" data-id="${b.id}" data-canedit="${b.canEdit ? '1' : '0'}">编辑题目</button>
        <button data-act="export" data-id="${b.id}" data-canedit="${b.canEdit ? '1' : '0'}">导出</button>
        <button data-act="share" data-id="${b.id}" data-canedit="${b.canEdit ? '1' : '0'}">${b.shared ? '取消共享' : '共享'}</button>
        <button data-act="del" data-id="${b.id}" data-canedit="${b.canEdit ? '1' : '0'}" class="danger">删除</button>
      </div>
    </div>`).join('');
  box.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const act = btn.dataset.act;
      // 共享题库（非自己上传且无管理权）仅可练习：无权限操作只弹窗提示，不跳转、不导航
      if (btn.dataset.canedit === '0') {
        await UIDialog.alert({
          title: '无权限',
          message: '该题库为他人共享的题库，你只有练习（读取）权限，不能编辑、导出、共享或删除。'
        });
        return;
      }
      try {
        if (act === 'edit') {
          sessionStorage.setItem('quiz_open_editor', id);
          location.href = '/';
        } else if (act === 'export') {
          location.href = '/api/banks/' + id + '/export';
        } else if (act === 'share') {
          await api('/api/banks/' + id, {
            method: 'PATCH', body: JSON.stringify({ shared: btn.textContent === '共享' })
          });
          toast(btn.textContent === '共享' ? '已设为共享' : '已取消共享');
          loadBanks(); loadOverview();
        } else if (btn.dataset.act === 'del') {
          if (!await UIDialog.confirm({ title: '删除题库', message: '删除该题库？所有人的进度、错题与收藏都会清除。', danger: true })) return;
          await api('/api/banks/' + id, { method: 'DELETE' });
          toast('题库已删除');
          loadBanks(); loadOverview();
        }
      } catch (e) { toast(e.message); }
    });
  });
}

// ---------- 备份与还原 ----------
$('#btnBackup').addEventListener('click', () => { location.href = '/api/admin/backup'; });
$('#btnPickRestore').addEventListener('click', () => $('#restoreFile').click());
$('#btnCancelRestore').addEventListener('click', () => {
  $('#restoreBox').classList.add('hidden');
  $('#restoreFile').value = '';
});

let pendingBackup = null;
$('#restoreFile').addEventListener('change', async () => {
  const f = $('#restoreFile').files[0];
  if (!f) return;
  try {
    pendingBackup = JSON.parse(await f.text());
    if (!Array.isArray(pendingBackup.banks)) throw new Error('缺少题库数据');
    const qn = (pendingBackup.banks || []).reduce((n, b) => n + ((b.questions || []).length), 0);
    $('#restoreInfo').innerHTML = `<b>${escapeHtml(f.name)}</b><br>
      题库 ${pendingBackup.banks.length} 个 · 题目 ${qn} 道 · 账号 ${(pendingBackup.users || []).length} 个
      ${pendingBackup.meta && pendingBackup.meta.createdAt ? ' · 备份于 ' + fmtDate(pendingBackup.meta.createdAt) : ''}`;
    $('#restoreBox').classList.remove('hidden');
  } catch (e) {
    pendingBackup = null;
    setMsg('#backupMsg', '备份文件无效：' + e.message, false);
  }
});

$('#btnDoRestore').addEventListener('click', async () => {
  if (!pendingBackup) return;
  const mode = $('#restoreMode').value;
  if (mode === 'replace' && !await UIDialog.confirm({ title: '整包还原', message: '整包还原会覆盖现有全部数据，确定继续？', danger: true })) return;
  try {
    const r = await api('/api/admin/restore', {
      method: 'POST',
      body: JSON.stringify({ mode, content: JSON.stringify(pendingBackup) })
    });
    if (r.mode === 'replace') {
      await UIDialog.alert({ title: '还原完成', message: `${r.banks} 个题库 / ${r.questions} 道题目 / ${r.users} 个账号。${r.stillLogged ? '' : '当前登录状态已失效，请重新登录。'}` });
      location.replace('/');
    } else {
      toast(`已合并导入 ${r.addedBanks} 个题库、${r.addedUsers} 个账号`);
      $('#restoreBox').classList.add('hidden');
      $('#restoreFile').value = '';
      loadOverview(); loadUsers(); loadBanks();
    }
  } catch (e) { setMsg('#backupMsg', e.message, false); }
});

$('#btnAdminLogout').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) {}
  location.replace('/login?logout=1');
});
$('#btnRefreshUsers').addEventListener('click', loadUsers);
$('#btnRefreshBanks').addEventListener('click', loadBanks);

(async function boot() {
  try {
    const cfg = await api('/api/auth/me');
    if (!cfg.user) { location.replace('/login?to=%2Fadmin'); return; }
    const role = cfg.user.role;
    const isMgr = role === 'superadmin' || role === 'captain' || role === 'admin';
    if (!isMgr) { location.replace('/'); return; }
    // 舰长视角：隐藏仅超管可用的系统设置区（品牌/注册与上传/备份还原）
    if (role !== 'superadmin' && role !== 'admin') {
      document.querySelectorAll('.super-only').forEach(el => el.classList.add('hidden'));
      // 舰长只能发船员码
      const capOpt = document.querySelector('#invRole option[value="captain"]');
      if (capOpt) capOpt.remove();
    }
    await Promise.all([loadOverview(), loadInvites(), loadUsers(), loadBanks(), loadBadges(), loadAnnouncements(), loadFeedback(), loadInviteTagCandidates()]);
  } catch (e) {
    // 403 已由 api 弹窗提示（空消息），不再显示空白错误条
    if (e && e.message) {
      $('#adminMsg').textContent = e.message;
      $('#adminMsg').classList.remove('hidden');
    }
  }
})();
