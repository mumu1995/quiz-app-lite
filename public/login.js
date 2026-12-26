'use strict';
// 独立登录页：登录 / 注册，成功后回到应用主页
const $ = sel => document.querySelector(sel);
const $$ = sel => Array.prototype.slice.call(document.querySelectorAll(sel));

let mode = 'login';                 // login | register
let needCode = false;               // 注册是否需要舷号（邀请码）
let allowRegister = true;           // 是否开放自助注册

async function api(path, opts) {
  const res = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
  let data; try { data = await res.json(); } catch (e) { data = {}; }
  if (!res.ok || data.ok === false) {
    const err = new Error(data.error || ('请求失败 ' + res.status));
    err.field = data.field || '';
    err.hint = data.hint || '';
    throw err;
  }
  return data;
}

// ---------- 品牌（自定义 Logo / 网站名称） ----------
async function applyBrand() {
  try {
    const b = await api('/api/brand');
    if (b.logo) {
      $('#brandLogo').innerHTML = `<img src="${b.logo.replace(/"/g, '&quot;')}" alt="logo" />`;
      $('#brandLogo').classList.add('has-img');
      const icon = document.querySelector('link[rel="icon"]');
      if (icon) icon.href = b.logo;
    }
    if (b.siteName) $('#brandName').textContent = b.siteName;
    document.title = '登录 · ' + (b.siteName || '答题岛');
    return b;
  } catch (e) { return null; }
}

function setMode(m) {
  mode = m;
  const reg = m === 'register';
  $$('#authTabs .auth-tab').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  $('#authPass2').classList.toggle('hidden', !reg);
  $('#authCode').classList.toggle('hidden', !(reg && needCode));
  $('#btnAuth').textContent = reg ? '注册并进入' : '登 录';
  $('#authTip').textContent = reg
    ? '注册的账号拥有独立的进度、错题集与收藏夹。'
    : '账号之间数据完全隔离，各自记录练习进度。';
  clearMsg();
  if (reg) $('#authUser').focus();
}

// 错误 / 成功提示（含辅助说明与输入框定位）
function msg(text, opts) {
  const o = opts || {};
  const el = $('#authMsg');
  el.textContent = text || '';
  el.classList.toggle('ok', !!o.ok);
  el.classList.toggle('err', !!text && !o.ok);
  const hint = $('#authHint');
  hint.textContent = o.hint || '';
  hint.classList.toggle('hidden', !o.hint);
  if (o.field) {
    const map = { username: '#authUser', password: '#authPass', confirm: '#authPass2', code: '#authCode' };
    const sel = map[o.field];
    $$('.auth-form input').forEach(i => i.classList.remove('invalid'));
    if (sel) {
      const input = $(sel);
      input.classList.add('invalid');
      input.classList.remove('shake');
      void input.offsetWidth;          // 触发重排以重启动画
      input.classList.add('shake');
      input.focus();
    }
  }
  if (o.shakeCard) {
    const card = $('.auth-card');
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
  }
}

function clearMsg() {
  msg('');
  $$('.auth-form input').forEach(i => i.classList.remove('invalid', 'shake'));
}

function resetBtn() {
  $('#btnAuth').disabled = false;
  $('#btnAuth').textContent = mode === 'register' ? '注册并进入' : '登 录';
}

$$('#authTabs .auth-tab').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
// 重新输入时清掉上一次的错误状态
['#authUser', '#authPass', '#authPass2', '#authCode'].forEach(sel => {
  $(sel).addEventListener('input', () => {
    const el = $(sel);
    if (el.classList.contains('invalid')) {
      el.classList.remove('invalid', 'shake');
      clearMsg();
    }
  });
});

async function submitAuth() {
  const username = $('#authUser').value.trim();
  const password = $('#authPass').value;
  const confirm = $('#authPass2').value;
  const code = $('#authCode').value.trim();
  clearMsg();
  if (!username) { msg('请输入用户名', { field: 'username', shakeCard: true }); return; }
  if (!password) { msg('请输入密码', { field: 'password', shakeCard: true }); return; }
  if (password.length < 6) { msg('密码至少 6 位', { field: 'password', shakeCard: true }); return; }
  if (mode === 'register') {
    if (password !== confirm) { msg('两次输入的密码不一致', { field: 'confirm', shakeCard: true }); return; }
    if (needCode && !code) { msg('请输入舷号（邀请码）', { field: 'code', shakeCard: true }); return; }
  }
  $('#btnAuth').disabled = true;
  $('#btnAuth').textContent = '请稍候…';
  try {
    const r = await api('/api/auth/' + mode, {
      method: 'POST', body: JSON.stringify({ username, password, confirm, code })
    });
    if (r.legacyClaimed) sessionStorage.setItem('quiz_legacy_tip', '1');
    msg(mode === 'register' ? '注册成功，正在进入…' : '登录成功，正在进入…', { ok: true });
    setTimeout(() => location.replace('/'), 400);
  } catch (e) {
    // 后端返回的 field / hint 精确定位到出错的输入框
    msg(e.message, { field: e.field, hint: e.hint, shakeCard: true });
    resetBtn();
  }
}
$('#btnAuth').addEventListener('click', submitAuth);
['#authUser', '#authPass', '#authPass2', '#authCode'].forEach(sel => {
  $(sel).addEventListener('keydown', e => { if (e.key === 'Enter') submitAuth(); });
});

(async function init() {
  await applyBrand();
  try {
    const cfg = await api('/api/auth/me');
    if (!cfg.authEnabled) { location.replace('/'); return; }   // 免登录模式直进
    if (cfg.user) { location.replace('/'); return; }           // 已登录
    needCode = !!cfg.needRegisterCode;
    allowRegister = cfg.allowRegister !== false;
    if (!allowRegister) {
      $('#authTabs').style.display = 'none';
      $('#authTip').textContent = '注册已关闭，请使用管理员分配的账号登录。';
    }
    setMode('login');
    if (location.search.indexOf('expired=1') >= 0) msg('登录已失效，请重新登录', { shakeCard: true });
    if (location.search.indexOf('logout=1') >= 0) msg('已退出登录', { ok: true });
    $('#authUser').focus();
  } catch (e) {
    msg('无法连接服务：' + e.message, { shakeCard: true });
  }
})();
