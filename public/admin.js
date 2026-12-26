'use strict';
// 管理后台：设置 / 邀请码 / 账号 / 题库 / 备份还原
const $ = sel => document.querySelector(sel);
const $$ = sel => Array.prototype.slice.call(document.querySelectorAll(sel));

function toast(msg) {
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
  if (res.status === 403) { location.replace('/'); throw new Error(data.error || '无权限'); }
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
    ['邀请码', `${stats.activeInvites}/${stats.invites}`], ['在线会话', stats.sessions]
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

// ---------- 品牌设置（网站名称 / Logo） ----------
let brandLogo = '';   // 当前 Logo：图片 URL 或 data URL

function renderBrandPreview() {
  const name = $('#brandName').value.trim() || '刷题小程序';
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
  const name = $('#brandName').value.trim() || '刷题小程序';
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

// ---------- 邀请码 ----------
async function loadInvites() {
  const { invites } = await api('/api/admin/invites');
  const box = $('#inviteList');
  if (!invites.length) { box.innerHTML = '<p class="hint">还没有邀请码，先生成一个吧。</p>'; return; }
  box.innerHTML = invites.map(c => {
    const expired = c.expiresAt && new Date(c.expiresAt).getTime() < Date.now();
    const state = c.revoked ? '<span class="tag">已停用</span>'
      : expired ? '<span class="tag">已过期</span>'
        : (c.maxUses > 0 && c.uses >= c.maxUses) ? '<span class="tag">已用完</span>'
          : '<span class="tag cyan">可用</span>';
    return `<div class="bank-item">
      <div class="info">
        <span class="name"><code class="code-tag">${escapeHtml(c.code)}</code> ${state}
          ${c.role === 'admin' ? '<span class="tag blue">管理员码</span>' : ''}${c.builtin ? '<span class="tag">内置</span>' : ''}</span>
        <span class="sub">创建 ${fmtDate(c.createdAt)}${c.createdBy ? ' · 由 ' + escapeHtml(c.createdBy) : ''} · 用量 ${c.uses}${c.maxUses ? '/' + c.maxUses : ' / 不限'} · ${c.expiresAt ? '截止 ' + fmtDate(c.expiresAt) : '长期有效'}${c.note ? ' · ' + escapeHtml(c.note) : ''}</span>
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
          catch (e) { prompt('复制邀请码：', code); }
        } else if (btn.dataset.act === 'toggle') {
          await api('/api/admin/invites/' + encodeURIComponent(code), {
            method: 'PATCH', body: JSON.stringify({ revoked: btn.textContent === '停用' })
          });
          loadInvites();
        } else if (btn.dataset.act === 'del') {
          if (!confirm('删除该邀请码？已注册账号不受影响。')) return;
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
        note: $('#invNote').value.trim()
      })
    });
    setMsg('#inviteMsg', '已生成：' + r.invites.join('、'), true);
    $('#invNote').value = '';
    loadInvites();
  } catch (e) { setMsg('#inviteMsg', e.message, false); }
});

// ---------- 账号 ----------
async function loadUsers() {
  const { users } = await api('/api/users');
  const me = (await api('/api/auth/me')).user;
  const box = $('#adminUserList');
  if (!users.length) { box.innerHTML = '<p class="hint">暂无账号。</p>'; return; }
  box.innerHTML = users.map(u => {
    const isMe = me && u.id === me.id;
    return `<div class="bank-item">
      <div class="info">
        <span class="name">${escapeHtml(u.displayName || u.username)} ${u.role === 'admin' ? '<span class="tag">管理员</span>' : '<span class="tag cyan">普通用户</span>'}${isMe ? '<span class="tag blue">我</span>' : ''}</span>
        <span class="sub">题库 ${u.bankCount} 个 · 会话 ${u.activeSessions} · 注册 ${fmtDate(u.createdAt)}</span>
      </div>
      <div class="ops">
        ${isMe ? '' : `<button data-act="role" data-id="${u.id}">${u.role === 'admin' ? '取消管理员' : '设为管理员'}</button>`}
        ${isMe ? '' : `<button data-act="pwd" data-id="${u.id}">重置密码</button>`}
        ${isMe ? '' : `<button data-act="del" data-id="${u.id}" class="danger">删除</button>`}
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => onUserAction(btn.dataset.act, btn.dataset.id, users));
  });
}

async function onUserAction(act, id, users) {
  try {
    const u = users.find(x => x.id === id);
    if (act === 'role') {
      const next = u.role === 'admin' ? 'user' : 'admin';
      await api('/api/users/' + id, { method: 'PATCH', body: JSON.stringify({ role: next }) });
      toast(next === 'admin' ? '已设为管理员' : '已取消管理员');
    } else if (act === 'pwd') {
      const np = prompt(`为「${u.username}」设置新密码（至少 6 位）：`);
      if (np === null) return;
      if (np.length < 6) { toast('密码至少 6 位'); return; }
      await api('/api/users/' + id, { method: 'PATCH', body: JSON.stringify({ password: np }) });
      toast('密码已重置');
    } else if (act === 'del') {
      if (!confirm(`删除账号「${u.username}」？其私有题库与所有人的相关记录会一并清除。`)) return;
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
  if (!banks.length) { box.innerHTML = '<p class="hint">暂无题库。</p>'; return; }
  box.innerHTML = banks.map(b => `
    <div class="bank-item">
      <div class="info">
        <div class="name-row"><span class="name">${escapeHtml(b.name)}</span>${b.shared ? '<span class="tag blue">已共享</span>' : '<span class="tag">私有</span>'}<span class="tag cyan">${escapeHtml(b.ownerName || '未知')}</span></div>
        <span class="sub">${b.count} 题 · 错题 ${b.wrongCount} · 收藏 ${b.favoriteCount} · 创建 ${fmtDate(b.createdAt)}</span>
      </div>
      <div class="ops">
        <button data-act="edit" data-id="${b.id}">编辑题目</button>
        <button data-act="export" data-id="${b.id}">导出</button>
        <button data-act="share" data-id="${b.id}">${b.shared ? '取消共享' : '共享'}</button>
        <button data-act="del" data-id="${b.id}" class="danger">删除</button>
      </div>
    </div>`).join('');
  box.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      try {
        if (btn.dataset.act === 'edit') {
          sessionStorage.setItem('quiz_open_editor', id);
          location.href = '/';
        } else if (btn.dataset.act === 'export') {
          location.href = '/api/banks/' + id + '/export';
        } else if (btn.dataset.act === 'share') {
          await api('/api/banks/' + id, {
            method: 'PATCH', body: JSON.stringify({ shared: btn.textContent === '共享' })
          });
          toast(btn.textContent === '共享' ? '已设为共享' : '已取消共享');
          loadBanks(); loadOverview();
        } else if (btn.dataset.act === 'del') {
          if (!confirm('删除该题库？所有人的进度、错题与收藏都会清除。')) return;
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
  if (mode === 'replace' && !confirm('整包还原会覆盖现有全部数据，确定继续？')) return;
  try {
    const r = await api('/api/admin/restore', {
      method: 'POST',
      body: JSON.stringify({ mode, content: JSON.stringify(pendingBackup) })
    });
    if (r.mode === 'replace') {
      alert(`还原完成：${r.banks} 个题库 / ${r.questions} 道题目 / ${r.users} 个账号。${r.stillLogged ? '' : '当前登录状态已失效，请重新登录。'}`);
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
    if (cfg.user.role !== 'admin') { location.replace('/'); return; }
    await Promise.all([loadOverview(), loadInvites(), loadUsers(), loadBanks()]);
  } catch (e) {
    $('#adminMsg').textContent = e.message;
    $('#adminMsg').classList.remove('hidden');
  }
})();
