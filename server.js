'use strict';

/**
 * 刷题小程序后端 —— 零三方依赖（仅 Node 内置模块）
 * 功能：多用户账号 + 数据隔离、题库上传(JSON/CSV/TXT/MD/Excel/Word)、练习作答判分、
 *      错题归集、收藏夹、每人独立进度持久化
 * 数据持久化：data/db.json（Docker 中挂载到 /data 卷）
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 可选解析库（懒加载：缺失时仅影响 Excel/Word 格式，不影响 JSON/CSV/TXT/MD）
let _XLSX = null, _mammoth = null;
function loadLib(name) {
  try { return require(name); } catch (e) { return null; }
}

const PORT = parseInt(process.env.PORT || '8848', 10);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- 账号 / 多用户隔离配置 ----------
const AUTH_ENABLED = process.env.AUTH_ENABLED !== '0';        // 设为 0 = 免登录单机模式
const ALLOW_REGISTER = process.env.ALLOW_REGISTER !== '0';    // 设为 0 = 关闭自助注册
const REGISTER_CODE = process.env.REGISTER_CODE || '';        // 邀请码（留空=不校验）
const SITE_NAME = process.env.SITE_NAME || '';                // 默认网站名称（后台可改）
const SESSION_DAYS = parseInt(process.env.SESSION_DAYS || '30', 10);
const SECURE_COOKIE = process.env.SECURE_COOKIE === '1';      // HTTPS 部署时设为 1
// 初始管理员（首次启动自动创建；已存在同名账号则跳过）
const INIT_ADMIN_USER = process.env.INIT_ADMIN_USER || '';
const INIT_ADMIN_PASS = process.env.INIT_ADMIN_PASS || '';
const SID_COOKIE = 'quiz_sid';
const ANON = '_anon';        // 免登录模式下的虚拟用户
const LEGACY = '_legacy';    // 旧版扁平数据的临时归属，待首位登录者认领

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- 数据层 ----------
// 结构说明（v2，多用户隔离）：
//   users     : [{ id, username, displayName, role, createdAt, salt, hash }]
//   sessions  : [{ sid, userId, createdAt, expiresAt }]
//   banks     : [{ id, name, owner, ownerName, shared, createdAt, questions }]
//   progress  : { [userId]: { [bankId]: { answered, correctCount, wrongCount, order, idx, done } } }
//   wrong     : { [userId]: { [bankId]: { [questionId]: { count, lastAt } } } }
//   favorites : { [userId]: { [bankId]: [questionId...] } }
const EMPTY_DB = () => ({
  version: 2,
  users: [], sessions: [], banks: [], inviteCodes: [],
  progress: {}, wrong: {}, favorites: {},
  feedback: [],   // 用户意见建议 / BUG 反馈（超管后台查看处理）
  settings: defaultSettings(),
  meta: { legacyPending: false, legacyClaimedBy: null },
  backupInfo: { createdAt: '' }
});
let db = EMPTY_DB();

// parsedIn 用于「整包还原」时直接传入备份对象；缺省则从磁盘读取
function loadDB(parsedIn) {
  try {
    let parsed = parsedIn;
    if (parsed === undefined) {
      parsed = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : null;
    }
    if (parsed) {
      db.users = Array.isArray(parsed.users) ? parsed.users : [];
      db.sessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
      db.banks = Array.isArray(parsed.banks) ? parsed.banks : [];
      db.meta = (parsed.meta && typeof parsed.meta === 'object')
        ? Object.assign(EMPTY_DB().meta, parsed.meta) : EMPTY_DB().meta;

      const bankIds = new Set(db.banks.map(b => b.id));
      // v1 → v2 迁移：旧的进度/错题/收藏是「以题库 id 为键」的扁平结构，
      // 统一挂到虚拟用户 _legacy 下，待首位登录者认领，避免历史数据丢失。
      const asBankKey = k => bankIds.has(k) || /^b[0-9a-f]{6,}$/i.test(k);
      const isFlatObj = obj => obj && typeof obj === 'object'
        && Object.keys(obj).some(k => asBankKey(k) && obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k]));
      const isFlatFav = obj => obj && typeof obj === 'object'
        && Object.keys(obj).some(k => asBankKey(k) && Array.isArray(obj[k]));

      let moved = false;
      const lift = (field, detect) => {
        const src = parsed[field];
        if (src && typeof src === 'object' && detect(src)) {
          const wrap = {}; wrap[LEGACY] = src;
          db[field] = wrap; moved = true;
        } else {
          db[field] = (src && typeof src === 'object') ? src : {};
        }
      };
      lift('progress', isFlatObj);
      lift('wrong', isFlatObj);
      lift('favorites', isFlatFav);
      if (moved) db.meta.legacyPending = true;

      // 系统设置与邀请码
      db.settings = Object.assign(defaultSettings(), parsed.settings || {});
      db.inviteCodes = Array.isArray(parsed.inviteCodes) ? parsed.inviteCodes : [];
      db.feedback = Array.isArray(parsed.feedback) ? parsed.feedback : [];

      // 题库补齐归属字段；历史题库默认共享，保证原数据仍可练习
      db.banks.forEach(b => {
        if (!b.owner) { b.owner = LEGACY; b.ownerName = '历史数据'; }
        if (typeof b.shared === 'undefined') b.shared = b.owner === LEGACY;
      });
    } else {
      db.settings = defaultSettings();
      db.inviteCodes = [];
    }
  } catch (e) {
    console.error('[DB] 加载失败，使用空库:', e.message);
    db.settings = defaultSettings();
    db.inviteCodes = [];
  }
  // 角色体系迁移（一次性，幂等）：admin→超级管理员(superadmin)、user→船员(crew)；
  // 邀请码 admin→舰长(captain)、user→船员(crew)；用户补 sponsor（邀请人=舰长/超管 id）
  db.users.forEach(u => {
    if (u.role === 'admin') u.role = 'superadmin';
    else if (!u.role || u.role === 'user') u.role = 'crew';
    if (u.sponsor === undefined) {
      const inv = db.inviteCodes.find(c => c.code === u.registeredBy);
      u.sponsor = (inv && inv.owner) ? inv.owner : null;
    }
  });
  db.inviteCodes.forEach(c => {
    if (c.role === 'admin') c.role = 'captain';
    else if (!c.role || c.role === 'user') c.role = 'crew';
  });
  // 环境变量里的固定邀请码：始终保证有一条可用的内置码
  if (REGISTER_CODE && !db.inviteCodes.some(c => c.code === REGISTER_CODE)) {
    db.inviteCodes.push({
      code: REGISTER_CODE, role: 'crew', note: '环境变量预设', builtin: true,
      createdBy: 'env', owner: null, createdAt: new Date().toISOString(),
      maxUses: 0, uses: 0, usedBy: [], revoked: false, expiresAt: ''
    });
  }
  // 清理过期会话
  const now = Date.now();
  const before = db.sessions.length;
  db.sessions = db.sessions.filter(s => s && s.expiresAt && s.expiresAt > now);
  if (db.sessions.length !== before) saveDB();
}

// 系统设置默认值（管理员可在后台修改并存盘）
function defaultSettings() {
  return {
    allowRegister: ALLOW_REGISTER,
    registerCodeRequired: !!REGISTER_CODE,
    allowUpload: true,          // 普通用户是否可以上传题库
    uploadLimit: 20,            // 每个账号的题库数量上限（0 = 不限）
    maxQuestionsPerBank: 0,     // 单个题库题目上限（0 = 不限）
    siteName: SITE_NAME,        // 自定义网站名称（留空则显示「刷题小程序」）
    logo: '',                   // 自定义 Logo：图片 URL 或 data URL
    badges: defaultBadges(),    // 成就勋章配置（仅超管可管理，全站生效）
    announcements: [],          // 全站公告（仅超管可管理，首页展示）
    updatedAt: '',
    updatedBy: ''
  };
}

// 默认成就勋章：type 决定判定口径，threshold 为阈值；enabled=false 不参与判定
function defaultBadges() {
  return [
    { id: 'full', icon: '🏆', name: '满星航程', cond: '单次正确率 ≥ 80%', type: 'accuracy', threshold: 80, enabled: true },
    { id: 'wave', icon: '🌊', name: '破浪者',   cond: '单次正确率 ≥ 60%', type: 'accuracy', threshold: 60, enabled: true },
    { id: 'start', icon: '🌅', name: '启程者',   cond: '完成一次练习',     type: 'answered',  threshold: 1,  enabled: true },
    { id: 'combo', icon: '🔥', name: '连击手',   cond: '单次最高连对 ≥ 5', type: 'combo',     threshold: 5,  enabled: false },
    { id: 'hundred', icon: '💯', name: '百题斩', cond: '累计作答 100 题',   type: 'answered',  threshold: 100, enabled: true }
  ];
}
const BADGE_TYPES = ['accuracy', 'combo', 'answered', 'banks', 'streak', 'perfect'];
function normalizeBadges(v) {
  if (!Array.isArray(v)) return defaultBadges();
  const out = [];
  v.slice(0, 30).forEach(b => {
    if (!b || typeof b !== 'object') return;
    const name = String(b.name || '').trim().slice(0, 16);
    if (!name) return;
    const type = BADGE_TYPES.includes(b.type) ? b.type : 'accuracy';
    let th = parseInt(b.threshold, 10);
    if (isNaN(th)) th = type === 'perfect' ? 1 : 80;
    th = type === 'accuracy' ? Math.max(1, Math.min(100, th)) : Math.max(1, Math.min(100000, th));
    out.push({
      id: String(b.id || ('b' + out.length + '_' + Date.now().toString(36))).slice(0, 40),
      icon: String(b.icon || '🏅').slice(0, 8),
      name,
      cond: String(b.cond || '').trim().slice(0, 40),
      type, threshold: th, enabled: b.enabled !== false
    });
  });
  return out;
}
// 全站公告：多条、可置顶、可启停；置顶公告在首页字号更大且醒目
function normalizeAnnouncements(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  v.slice(0, 20).forEach(a => {
    if (!a || typeof a !== 'object') return;
    const text = String(a.text || a.content || '').trim().slice(0, 200);
    if (!text) return;
    out.push({
      id: String(a.id || ('a' + out.length + '_' + Date.now().toString(36))).slice(0, 40),
      text,
      pinned: !!a.pinned,
      enabled: a.enabled !== false,
      createdAt: a.createdAt || new Date().toISOString()
    });
  });
  // 置顶的排在前面，其余保持录入顺序
  out.sort((x, y) => (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0));
  return out;
}
// 业务异常：field 用于前端定位到具体输入框并高亮
class ApiError extends Error {
  constructor(message, field, hint) {
    super(message);
    this.field = field || '';
    this.hint = hint || '';
  }
}
function failJSON(res, status, e) {
  return sendJSON(res, status || 400, {
    ok: false, error: e.message || '操作失败',
    field: e.field || '', hint: e.hint || ''
  });
}

// 邀请码校验：存在、未撤销、未过期、未超次数
function findInvite(code) {
  const c = String(code || '').trim();
  if (!c) return null;
  return db.inviteCodes.find(x => x.code === c) || null;
}
function inviteInvalidReason(inv) {
  if (!inv) return '舷号（邀请码）不正确，请核对后重试';
  if (inv.revoked) return '该舷号（邀请码）已被管理员停用';
  if (inv.expiresAt && Date.now() > new Date(inv.expiresAt).getTime()) return '该舷号（邀请码）已过期，请向管理员索取新的舷号（邀请码）';
  if (inv.maxUses > 0 && (inv.uses || 0) >= inv.maxUses) return '该舷号（邀请码）使用次数已用完';
  return '';
}

let saveTimer = null;
function saveDB() {
  // 防抖写盘，减少 IO
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
    } catch (e) {
      console.error('[DB] 写盘失败:', e.message);
    }
  }, 50);
}

// 保证存在初始管理员账号（幂等）
function ensureInitAdmin() {
  // 初始管理员由部署者通过环境变量显式指定，不套用「注册密码至少 6 位」的限制
  if (!INIT_ADMIN_USER || !INIT_ADMIN_PASS) return;
  if (findUser(INIT_ADMIN_USER)) return;
  const salt = crypto.randomBytes(16).toString('hex');
  db.users.push({
    id: uid('u'),
    username: INIT_ADMIN_USER,
    displayName: INIT_ADMIN_USER,
    role: 'superadmin',
    createdAt: new Date().toISOString(),
    salt,
    hash: hashPassword(INIT_ADMIN_PASS, salt)
  });
  console.log(`[INIT] 已创建初始管理员账号: ${INIT_ADMIN_USER}`);
}

loadDB();
ensureInitAdmin();

function uid(prefix) {
  return (prefix || '') + crypto.randomBytes(4).toString('hex');
}

// 标签归一化：支持数组或「逗号/分号/空格/顿号」分隔的字符串，去重去空，最多 8 个
function normalizeTags(v) {
  let arr = [];
  if (Array.isArray(v)) arr = v;
  else if (typeof v === 'string') arr = v.split(/[,，;；、\s]+/);
  const out = [];
  arr.forEach(t => {
    const s = String(t == null ? '' : t).trim().replace(/^#/, '').slice(0, 12);
    if (s && !out.includes(s)) out.push(s);
  });
  return out.slice(0, 8);
}

// ---------- 账号：密码与会话 ----------
const ANON_USER = { id: ANON, username: '本机用户', displayName: '本机用户', role: 'user' };

function hashPassword(pw, salt) {
  return crypto.scryptSync(String(pw), salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
}
function verifyPassword(pw, user) {
  try {
    const h = crypto.scryptSync(String(pw), user.salt, 32, { N: 16384, r: 8, p: 1 });
    const target = Buffer.from(String(user.hash), 'hex');
    if (h.length !== target.length) return false;
    return crypto.timingSafeEqual(h, target);
  } catch (e) { return false; }
}
function findUser(username) {
  const name = String(username || '').trim().toLowerCase();
  return db.users.find(u => String(u.username).toLowerCase() === name) || null;
}
function findUserById(id) { return db.users.find(u => u.id === id) || null; }
// ---------- 三角色体系：超级管理员(superadmin) / 舰长(captain) / 船员(crew) ----------
function roleOf(u) {
  const r = (u && u.role) || 'crew';
  return r === 'admin' ? 'superadmin' : r;   // 兼容未迁移的旧值
}
function isSuper(u) { return roleOf(u) === 'superadmin'; }
function isCaptain(u) { return roleOf(u) === 'captain'; }
function isCrew(u) { return roleOf(u) === 'crew'; }
function canAdmin(u) { return isSuper(u) || isCaptain(u); }
// 舰长只能管理由他邀请码注册的船员
function canManageUser(actor, target) {
  if (!actor || !target) return false;
  if (isSuper(actor)) return true;
  if (isCaptain(actor)) return target.sponsor === actor.id && isCrew(target);
  return false;
}
// 共享题库可见性：超管共享→全员；船员共享→全员；舰长共享→仅其邀请的船员（+超管）
function sharedBankVisible(bank, user) {
  const owner = db.users.find(x => x.id === bank.owner);
  if (!owner) return true;
  if (isCaptain(owner)) return isSuper(user) || user.sponsor === owner.id;
  return true;
}
function publicUser(u) {
  return {
    id: u.id, username: u.username, displayName: u.displayName || u.username,
    role: roleOf(u), sponsor: u.sponsor || null, registeredBy: u.registeredBy || '',
    sharedTags: normalizeTags(u.sharedTags)
  };
}
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  header.split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i < 0) return;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function cookieHeader(sid, expiresAtMs) {
  const attrs = [`${SID_COOKIE}=${sid}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (expiresAtMs) attrs.push(`Max-Age=${Math.max(1, Math.ceil((expiresAtMs - Date.now()) / 1000))}`);
  if (SECURE_COOKIE) attrs.push('Secure');
  return attrs.join('; ');
}
function issueSession(userId) {
  const sid = crypto.randomBytes(24).toString('hex');
  const expiresAt = Date.now() + SESSION_DAYS * 86400000;
  db.sessions.push({ sid, userId, createdAt: new Date().toISOString(), expiresAt });
  saveDB();
  return { sid, expiresAt };
}
function dropSession(sid) {
  const i = db.sessions.findIndex(s => s.sid === sid);
  if (i >= 0) { db.sessions.splice(i, 1); saveDB(); }
}
// 免登录模式直接返回虚拟用户；否则按 Cookie 会话解析
function resolveUser(req) {
  if (!AUTH_ENABLED) return ANON_USER;
  const sid = parseCookies(req.headers.cookie)[SID_COOKIE];
  if (!sid) return null;
  const s = db.sessions.find(x => x.sid === sid);
  if (!s) return null;
  if (!s.expiresAt || Date.now() > s.expiresAt) { dropSession(sid); return null; }
  return findUserById(s.userId);
}

// ---------- 用户空间（按用户隔离的数据访问） ----------
function spaceOf(field, userId) {
  if (!db[field][userId] || typeof db[field][userId] !== 'object') db[field][userId] = {};
  return db[field][userId];
}
function progOf(userId, bankId) { return spaceOf('progress', userId)[bankId]; }
function ensureProg(userId, bank, force) {
  const sp = spaceOf('progress', userId);
  let p = sp[bank.id];
  if (force || !p || !p.order || p.order.length !== bank.questions.length) {
    p = { answered: [], correctCount: 0, wrongCount: 0, order: bank.questions.map(q => q.id), idx: 0, done: false };
    sp[bank.id] = p;
  }
  return p;
}
function wrongMapOf(userId, bankId) {
  const sp = spaceOf('wrong', userId);
  if (!sp[bankId] || typeof sp[bankId] !== 'object') sp[bankId] = {};
  return sp[bankId];
}
function favArrOf(userId, bankId) {
  const sp = spaceOf('favorites', userId);
  if (!Array.isArray(sp[bankId])) sp[bankId] = [];
  return sp[bankId];
}
// 删除题库时清理所有用户空间内的残留数据
function purgeBankEverywhere(bankId) {
  ['progress', 'wrong', 'favorites'].forEach(field => {
    Object.keys(db[field] || {}).forEach(uid2 => {
      if (db[field][uid2] && typeof db[field][uid2] === 'object') delete db[field][uid2][bankId];
    });
  });
}
// 题库新增/删除题目后，同步所有用户数据里的引用（避免序号错位或残留脏数据）
function syncQuestionRefs(bankId, added, removed) {
  Object.keys(db.progress).forEach(uid2 => {
    const p = db.progress[uid2] && db.progress[uid2][bankId];
    if (!p) return;
    if (added && added.length) p.order = (p.order || []).concat(added);
    if (removed && removed.length) {
      p.order = (p.order || []).filter(q => !removed.includes(q));
      p.answered = (p.answered || []).filter(q => !removed.includes(q));
    }
  });
  if (removed && removed.length) {
    Object.keys(db.wrong).forEach(uid2 => {
      const m = db.wrong[uid2] && db.wrong[uid2][bankId];
      if (m) removed.forEach(q => delete m[q]);
    });
    Object.keys(db.favorites).forEach(uid2 => {
      const arr = db.favorites[uid2] && db.favorites[uid2][bankId];
      if (Array.isArray(arr)) db.favorites[uid2][bankId] = arr.filter(q => !removed.includes(q));
    });
  }
}
// 编辑器保存时的答案合法性校验
function assertValidAnswer(q) {
  if (q.type === 'fill') {
    if (!q.answerText) throw new Error('请填写参考答案文本');
    return;
  }
  if (!Array.isArray(q.answerIndices) || q.answerIndices.length === 0) {
    throw new Error('请指定正确答案（点击选项字母）');
  }
  if (q.type === 'multiple' && q.answerIndices.length < 2) {
    throw new Error('多选题至少选择 2 个正确答案');
  }
}

// ---------- 题库导出：JSON / CSV / TXT / Markdown ----------
// 单题库 JSON（可再次上传，无损往返）
function bankToJson(bank) {
  return {
    name: bank.name,
    tags: normalizeTags(bank.tags),
    questions: bank.questions.map(q => ({
      type: q.type,
      question: q.question,
      options: q.options || [],
      answer: q.answerText || '',
      explanation: q.explanation || ''
    }))
  };
}
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function bankToCsv(bank) {
  const head = ['type', 'question', 'optionA', 'optionB', 'optionC', 'optionD', 'answer', 'explanation'];
  const rows = [head.join(',')];
  bank.questions.forEach(q => {
    const opts = q.options || [];
    rows.push([
      q.type, q.question,
      opts[0] || '', opts[1] || '', opts[2] || '', opts[3] || '',
      q.answerText || '', q.explanation || ''
    ].map(csvCell).join(','));
  });
  return rows.join('\r\n');
}
function bankToTxt(bank, startIndex) {
  const lines = [];
  bank.questions.forEach((q, i) => {
    const no = (startIndex || 0) + i + 1;
    lines.push(`${no}. ${q.question || ''}`);
    if (q.type !== 'fill' && Array.isArray(q.options) && q.options.length) {
      q.options.forEach((o, k) => lines.push(`${String.fromCharCode(65 + k)}. ${o}`));
    }
    lines.push(`答案：${q.answerText || ''}`);
    if (q.explanation) lines.push(`解析：${q.explanation}`);
    lines.push('');
  });
  return lines.join('\n');
}
function bankToMd(bank) {
  const lines = [`## ${bank.name || '题库'}`, ''];
  bank.questions.forEach((q, i) => {
    lines.push(`**${i + 1}. ${q.question || ''}**`);
    if (q.type !== 'fill' && Array.isArray(q.options) && q.options.length) {
      q.options.forEach((o, k) => lines.push(`- ${String.fromCharCode(65 + k)}. ${o}`));
    }
    lines.push('');
    lines.push(`**答案：** ${q.answerText || ''}`);
    if (q.explanation) lines.push(`**解析：** ${q.explanation}`);
    lines.push('');
  });
  return lines.join('\n');
}
const EXPORT_EXT = { json: 'json', csv: 'csv', txt: 'txt', md: 'md', markdown: 'md' };
function serializeBanks(banks, format) {
  const f = EXPORT_EXT[String(format || 'json').toLowerCase()] || 'json';
  if (f === 'json') {
    if (banks.length === 1) return JSON.stringify(bankToJson(banks[0]), null, 2);
    return JSON.stringify({
      type: 'quiz-banks-bundle',
      exportedAt: new Date().toISOString(),
      banks: banks.map(bankToJson)
    }, null, 2);
  }
  if (f === 'csv') return banks.map(bankToCsv).join('\r\n\r\n');
  if (f === 'md') return banks.map(bankToMd).join('\n---\n\n');
  // txt：多题库时用「# 题库名」分隔
  if (banks.length === 1) return bankToTxt(banks[0], 0);
  return banks.map(b => `# ${b.name || '题库'}\n\n${bankToTxt(b, 0)}`).join('\n');
}

// 题库可见性：自己的 / 超管可见全部 / 共享的（舰长共享仅其船员可见）
function visibleBanks(user) {
  return db.banks.filter(b => b.owner === user.id || isSuper(user) || (b.shared && sharedBankVisible(b, user)));
}
function accessibleBank(user, id) {
  const b = db.banks.find(x => x.id === id);
  if (!b) return null;
  if (b.owner === user.id || isSuper(user) || (b.shared && sharedBankVisible(b, user))) return b;
  return null;
}
function canManageBank(user, bank) {
  return !!user && (bank.owner === user.id || isSuper(user));
}
// 历史数据认领：首位登录者接管 _legacy 下的进度/错题/收藏与题库归属
function claimLegacy(user) {
  if (!db.meta.legacyPending) return false;
  const move = field => {
    const src = db[field][LEGACY];
    if (!src || typeof src !== 'object' || Object.keys(src).length === 0) return;
    const dst = spaceOf(field, user.id);
    Object.keys(src).forEach(k => { if (dst[k] === undefined) dst[k] = src[k]; });
    delete db[field][LEGACY];
  };
  move('progress'); move('wrong'); move('favorites');
  db.banks.forEach(b => { if (b.owner === LEGACY) { b.owner = user.id; b.ownerName = user.username; } });
  db.meta.legacyPending = false;
  db.meta.legacyClaimedBy = user.id;
  saveDB();
  return true;
}

// ---------- 题库解析 ----------
const TYPE_MAP = {
  single: 'single', 单选: 'single',
  multiple: 'multiple', 多选: 'multiple',
  judge: 'judge', 判断: 'judge',
  fill: 'fill', 填空: 'fill'
};

function parseLetters(answer, n) {
  if (answer == null) return [];
  const s = String(answer).toUpperCase().replace(/[\s,;，；、]/g, '');
  const idx = [];
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    if (code >= 65 && code <= 90) {
      const i = code - 65;
      if (i < n) idx.push(i);
    }
  }
  return Array.from(new Set(idx));
}

// 答案直接写选项序号（如 "3" 表示第 3 个选项）时的兜底解析
function parseNumericAnswer(answer, n) {
  const s = String(answer == null ? '' : answer).replace(/[^0-9]/g, '');
  if (!s) return [];
  const idx = [];
  for (const ch of s) {
    const v = parseInt(ch, 10) - 1;
    if (v >= 0 && v < n) idx.push(v);
  }
  return Array.from(new Set(idx));
}

const TRUE_TOKENS = ['对', '正确', 'true', 't', 'y', 'yes', '√', '1', 'a'];
const FALSE_TOKENS = ['错', '错误', 'false', 'f', 'n', 'no', 'wrong', '×', 'x', '0', 'b', '不对'];

// 判断题答案 → true / false；无法识别时回退为 answerIndices 或默认「正确」
function resolveJudge(rawAnswer, answerIndices) {
  const a = String(rawAnswer == null ? '' : rawAnswer).trim().toLowerCase();
  const idx = Array.isArray(answerIndices) && answerIndices.length ? Number(answerIndices[0]) : NaN;
  if (a) {
    if (TRUE_TOKENS.includes(a)) return true;
    if (FALSE_TOKENS.includes(a)) return false;
  }
  if (Number.isInteger(idx) && (idx === 0 || idx === 1)) return idx === 0;
  return false;   // 无法识别时按旧逻辑归为「错误」
}

function normalizeQuestion(q, i) {
  const id = q.id ? String(q.id) : uid('q');
  const type = TYPE_MAP[(q.type || 'single').toString().toLowerCase()] || 'single';
  const question = (q.question || q.title || '').toString().trim();
  let options = Array.isArray(q.options) ? q.options.map(String) : [];
  const explanation = (q.explanation || q.analysis || '').toString();
  const rawAnswer = typeof q.answer === 'string' ? toHalfWidth(q.answer) : q.answer;

  let answerIndices = [];
  let answerText = '';

  if (type === 'judge') {
    if (options.length === 0) options = ['正确', '错误'];
    const isTrue = resolveJudge(rawAnswer, Array.isArray(q.answerIndices) ? q.answerIndices : null);
    answerIndices = [isTrue ? 0 : 1];
    answerText = isTrue ? '正确' : '错误';
  } else if (type === 'fill') {
    answerText = String(rawAnswer == null ? '' : rawAnswer).trim();
    answerIndices = [];
  } else if (type === 'multiple') {
    answerIndices = parseLetters(rawAnswer, options.length);
    if (!answerIndices.length) answerIndices = parseNumericAnswer(rawAnswer, options.length);
    answerText = answerIndices.map(x => String.fromCharCode(65 + x)).join(',');
  } else { // single
    answerIndices = parseLetters(rawAnswer, options.length).slice(0, 1);
    if (!answerIndices.length) answerIndices = parseNumericAnswer(rawAnswer, options.length).slice(0, 1);
    answerText = answerIndices.length ? String.fromCharCode(65 + answerIndices[0]) : '';
  }

  return { id, type, question, options, answerText, answerIndices, explanation };
}

// 全角转半角（兼容 Excel 里的全角字母答案，如 Ａ / Ｂ）
function toHalfWidth(s) {
  return String(s == null ? '' : s)
    .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ');
}

// 收集选项：支持 选项A / optionA / 裸字母列 a,b,c,d，并按 A→Z 顺序排列
function collectOptions(obj) {
  const pairs = [];
  for (const k of Object.keys(obj)) {
    const key = String(k).trim().toLowerCase();
    let letter = null;
    const m = key.match(/^选项\s*([a-z0-9])$/) || key.match(/^option\s*([a-z0-9])$/);
    if (m) letter = m[1];
    else if (/^[a-h]$/.test(key)) letter = key;
    else continue;
    const v = obj[k];
    if (v != null && String(v).trim() !== '') pairs.push([letter, String(v).trim()]);
  }
  pairs.sort((x, y) => x[0].localeCompare(y[0]));
  return pairs.map(p => p[1]);
}

// 将一行/一条记录映射为原始题目（CSV 与 Excel 共用）
function rowToQuestion(obj) {
  const opts = collectOptions(obj);
  const hasTypeCol = obj.type != null || obj.题型 != null;
  const typeRaw = String(obj.type != null ? obj.type : (obj.题型 != null ? obj.题型 : 'single'));
  let type = TYPE_MAP[typeRaw.toLowerCase()] || 'single';
  const question = String(obj.question != null ? obj.question
    : (obj.题目 != null ? obj.题目 : (obj.题干 != null ? obj.题干 : ''))).trim();
  const rawAnswer = obj.answer != null ? String(obj.answer)
    : (obj.答案 != null ? String(obj.答案) : '');
  const answer = toHalfWidth(rawAnswer).trim();
  const explanation = obj.explanation != null ? String(obj.explanation)
    : (obj.解析 != null ? String(obj.解析) : (obj.分析 != null ? String(obj.分析) : ''));
  if (!question) return null;
  // 无「题型」列时按答案自动推断（多数 Excel 题库没有题型列）
  if (!hasTypeCol) {
    const letters = answer.replace(/[^A-Za-z]/g, '').toUpperCase();
    if (/^(正确|错误|对|错|true|false|t|f)$/i.test(answer)) type = 'judge';
    else if (opts.length === 0) type = answer ? 'fill' : 'single';
    else if (letters.length > 1) type = 'multiple';
    else type = 'single';
  }
  return { type, question, options: opts, answer, explanation };
}

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else {
      if (c === '"') inQ = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (c === '\r') { /* skip */ }
      else field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }

  if (rows.length === 0) return [];
  const header = rows[0].map(h => h.trim().toLowerCase());
  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    if (cells.length === 1 && cells[0].trim() === '') continue;
    const obj = {};
    header.forEach((h, idx) => { obj[h] = cells[idx] !== undefined ? cells[idx].trim() : ''; });
    const q = rowToQuestion(obj);
    if (q) out.push(q);
  }
  return out;
}

function parseXLSX(buf) {
  if (!_XLSX) _XLSX = loadLib('xlsx');
  if (!_XLSX) throw new Error('未安装 xlsx 库，无法解析 Excel，请先执行 npm install');
  const wb = _XLSX.read(buf, { type: 'buffer' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = _XLSX.utils.sheet_to_json(ws, { defval: '' });
  const out = [];
  for (const r of rows) {
    const obj = {};
    for (const k of Object.keys(r)) obj[String(k).trim().toLowerCase()] = r[k];
    const q = rowToQuestion(obj);
    if (q) out.push(q);
  }
  return out;
}

function parseDOCX(buf) {
  if (!_mammoth) _mammoth = loadLib('mammoth');
  if (!_mammoth) throw new Error('未安装 mammoth 库，无法解析 Word，请先执行 npm install');
  return _mammoth.extractRawText({ buffer: buf }).then(res => res.value);
}

function stripMarkdown(text) {
  return text
    .replace(/^#{1,6}\s+/gm, '')   // 标题
    .replace(/^\s*>\s?/gm, '')     // 引用
    .replace(/^\s*[-*+]\s+/gm, '') // 无序列表
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

// 纯文本题库解析（支持从网页/Word/微信复制的常规结构）
const Q_START = /^\s*(?:\d+[\.、)】]|[（(]\d+[)）]|【\d+】|第\s*[\d一二三四五六七八九十百千]+\s*题|[一二三四五六七八九十百千]+\s*[、.．)])/;
const OPT_RE = /^\s*([A-Za-z甲乙丙丁①②③④])\s*[\.、)）:：]\s*(.+)$/;
const OPT_PAREN_RE = /^\s*[（(【\[]\s*([A-Za-z甲乙丙丁①②③④])\s*[)）】\]]\s*(.+)$/; // (A) / 【A】 / [A]
const OPT_SPACE_RE = /^\s*([A-Za-z])\s+(\S.*)$/;   // A 选项（空格分隔）
const OPT_TIGHT_RE = /^\s*([A-Za-z])\s*(\S.*)$/;    // A选项（无分隔符，需连续字母序列确认）
const INLINE_OPT_RE = /([A-Za-z])\s*[\.、)）:：]\s*(.*?)(?=\s*[A-Za-z]\s*[\.、)）:：]|\s*$)/g;
const JUDGE_VALUES = ['正确', '错误', '对', '错', 'true', 'false', 't', 'f'];

function parseBlock(lines, numbered) {
  let question = '';
  const options = [];
  let answer = '';
  let explanation = '';
  let inQuestion = true;

  // 预扫描：是否存在 ≥2 行以单字母开头且字母连续递增（如 "A选项一 / B选项二"，无分隔符）
  let tightOk = false;
  {
    const seq = lines
      .map(l => { const m = l.trim().match(OPT_TIGHT_RE); return m ? m[1].toUpperCase().charCodeAt(0) - 65 : -1; })
      .filter(v => v >= 0);
    if (seq.length >= 2 && seq[0] === 0) tightOk = seq.every((v, i) => i === 0 || v === seq[i - 1] + 1);
  }

  for (let i = 0; i < lines.length; i++) {
    let t = lines[i].trim();
    const isFirst = i === 0;
    if (Q_START.test(t)) {
      const stripped = t.replace(Q_START, '').trim();
      if (isFirst) {                                  // 块首行的序号 = 题号
        if (!stripped) continue;
        t = stripped;
      } else if (question && !answer && stripped) {   // 块内的数字/中文序号行
        if (/[？?。．;；]$/.test(stripped)) {
          question = stripped;   // 像题干（以问号/句号结尾）→ 重置题干，丢弃之前的杂散文本（如 Markdown 标题）
          inQuestion = true;
          continue;
        }
        options.push(stripped);  // 否则视为选项（如 "1. 苹果"、"一、80"）
        inQuestion = false;
        continue;
      } else if (stripped) t = stripped;
    }
    const ansM = t.match(/(?:答案|正确答案|参考答案|答)\s*[:：]?\s*(.+)$/);
    if (ansM) {
      answer = ansM[1].trim().replace(/^["'》]|["'《]$/g, '');
      inQuestion = false;
      continue;
    }
    const expM = t.match(/(?:解析|分析|解答|说明|详解)\s*[:：]?\s*(.+)$/);
    if (expM) { explanation = expM[1].trim(); continue; }

    // 同行内联多选项优先（如 "A. GET B. POST C. PING D. DELETE"）
    if (options.length === 0 && !answer && /[A-Za-z]\s*[\.、)）:：]/.test(t)) {
      const ms = [...t.matchAll(INLINE_OPT_RE)];
      if (ms.length >= 2) {
        ms.forEach(m => options.push(m[2].trim()));
        inQuestion = false;
        continue;
      }
    }
    // 选项识别：括号包裹 → 标点分隔 → 空格分隔 → 无分隔符(需连续字母序列确认)
    let om = t.match(OPT_PAREN_RE) || t.match(OPT_RE);
    if (!om && question && !answer) om = t.match(OPT_SPACE_RE);
    if (!om && question && !answer && tightOk) om = t.match(OPT_TIGHT_RE);
    if (om) {
      inQuestion = false;
      options.push(om[2].trim());
      continue;
    }
    if (inQuestion) question += (question ? ' ' : '') + t;
  }

  // 跳过无编号、无选项、无答案的杂散文本（如 Markdown 标题）
  if (!numbered && !answer && options.length === 0) return null;

  const ansLetters = answer.replace(/[^A-Za-z]/g, '').toUpperCase();
  const lowAns = answer.trim().toLowerCase();
  const isJudge = JUDGE_VALUES.includes(lowAns);
  let type;
  if (isJudge && (options.length === 0 || (options.length === 2 && /正确|错误/.test(options.join(''))))) {
    type = 'judge';
  } else if (options.length === 0) {
    type = 'fill';
  } else if (ansLetters.length > 1) {
    type = 'multiple';
  } else {
    type = 'single';
  }
  return { type, question: question.trim(), options, answer, explanation };
}

// 统计/按「答案」标记细分多题（覆盖无编号、无空行的连续文本）
function countAnswerLines(lines) {
  return lines.filter(l => /(?:答案|正确答案|参考答案)\s*[:：]?/.test(l)).length;
}
function splitByAnswer(lines) {
  const ansIdx = [];
  lines.forEach((l, i) => { if (/(?:答案|正确答案|参考答案)\s*[:：]?/.test(l)) ansIdx.push(i); });
  if (ansIdx.length <= 1) return [lines];
  const res = [];
  let start = 0;
  for (const idx of ansIdx) { res.push(lines.slice(start, idx + 1)); start = idx + 1; }
  if (start < lines.length) res.push(lines.slice(start));
  return res;
}

function parseTXT(text) {
  text = text.replace(/\r\n?/g, '\n');
  const rawLines = text.split('\n');
  const hasNumber = rawLines.some(l => Q_START.test(l.trim()));

  let blocks = [];
  if (hasNumber) {
    let cur = null;
    for (const l of rawLines) {
      const t = l.trim();
      if (!t) continue;
      if (Q_START.test(t)) {
        if (cur) blocks.push(cur);
        cur = { lines: [t], numbered: true };
      } else {
        if (!cur) cur = { lines: [], numbered: false };
        cur.lines.push(t);
      }
    }
    if (cur) blocks.push(cur);
    // 以「答案行」为锚点合并：连续的无答案块并入其后第一个有答案的块
    // （解决题号与选项同为 "1. / 一、" 时，选项行被误当成新题号切走的问题）
    const merged = [];
    let buf = [];
    const flushBuf = () => {
      if (!buf.length) return;
      const lines = [];
      buf.forEach(b => lines.push(...b.lines));
      merged.push({ lines, numbered: buf[0].numbered });
      buf = [];
    };
    for (const blk of blocks) {
      if (countAnswerLines(blk.lines) > 0) { buf.push(blk); flushBuf(); }
      else buf.push(blk);
    }
    flushBuf();
    blocks = merged;
  } else {
    let cur = [];
    for (const l of rawLines) {
      const t = l.trim();
      if (!t) { if (cur.length) { blocks.push({ lines: cur, numbered: false }); cur = []; } }
      else cur.push(t);
    }
    if (cur.length) blocks.push({ lines: cur, numbered: false });
    if (blocks.length === 0 && rawLines.join('').trim()) blocks = [{ lines: [rawLines.join(' ').trim()], numbered: false }];
    // 无编号时，若某块内含多个答案行（无空行的连续文本），按答案行细分多题
    const split = [];
    for (const blk of blocks) {
      if (blk.lines.length > 1 && countAnswerLines(blk.lines) >= 2) {
        for (const sub of splitByAnswer(blk.lines)) split.push({ lines: sub, numbered: false });
      } else split.push(blk);
    }
    blocks = split;
  }

  const out = [];
  for (const blk of blocks) {
    const q = parseBlock(blk.lines, blk.numbered);
    if (q && q.question) out.push(q);
  }
  return out;
}

async function parseBank(name, format, content, encoding, fileName) {
  format = (format || 'json').toLowerCase();
  let rawQuestions = [];
  let metaName = String(name || '').trim();

  // 名称留空时：优先用上传文件名（去掉扩展名）命名，之后才走自动命名
  if (!metaName && fileName) {
    const base = String(fileName).split(/[\\/]/).pop().replace(/\.[^.]+$/, '').trim();
    if (base) metaName = base.slice(0, 60);
  }

  if (format === 'xlsx' || format === 'xls') {
    const buf = Buffer.from(content, encoding === 'base64' ? 'base64' : 'binary');
    rawQuestions = parseXLSX(buf);
  } else if (format === 'docx') {
    const buf = Buffer.from(content, encoding === 'base64' ? 'base64' : 'binary');
    const text = await parseDOCX(buf);
    metaName = metaName || 'Word 题库';
    rawQuestions = parseTXT(stripMarkdown(text));
  } else if (format === 'csv') {
    rawQuestions = parseCSV(content);
  } else if (format === 'txt' || format === 'md' || format === 'markdown') {
    rawQuestions = parseTXT(stripMarkdown(content));
  } else { // json
    const obj = JSON.parse(content);
    if (Array.isArray(obj)) rawQuestions = obj;
    else if (obj && Array.isArray(obj.questions)) rawQuestions = obj.questions;
    else if (obj && Array.isArray(obj.data)) rawQuestions = obj.data;
    if (obj && obj.name && !metaName) metaName = obj.name;
  }

  const questions = rawQuestions.map((q, i) => normalizeQuestion(q, i)).filter(q => q.question);
  if (!metaName) metaName = '未命名题库';
  return { name: metaName, questions };
}

// ---------- HTTP 工具 ----------
function sendJSON(res, code, obj, cookie) {
  const body = JSON.stringify(obj);
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (cookie) headers['Set-Cookie'] = cookie;
  res.writeHead(code, headers);
  res.end(body);
}

function readBody(req, limit = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => {
      data += c;
      if (data.length > limit) { req.destroy(); reject(new Error('请求体过大')); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png'
};

function serveStatic(req, res, urlPath) {
  let rel = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) { // 防目录穿越
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    // 静态资源不缓存，避免部署后浏览器仍使用旧 app.js / style.css
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(buf);
  });
}

// ---------- 业务处理 ----------
function checkAnswer(q, submitted) {
  if (q.type === 'fill') {
    const a = String(submitted == null ? '' : submitted).trim().toLowerCase();
    const b = String(q.answerText).trim().toLowerCase();
    return a === b;
  }
  let sel = Array.isArray(submitted) ? submitted : [submitted];
  sel = sel.map(x => parseInt(x, 10)).filter(x => !isNaN(x)).sort((a, b) => a - b);
  const ans = q.answerIndices.slice().sort((a, b) => a - b);
  return ans.length === sel.length && ans.every((v, i) => v === sel[i]);
}

function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const method = req.method;
  const user = resolveUser(req);

  // ---------- 账号：认证相关（无需登录即可访问） ----------
  if (parts[1] === 'auth') {
    // GET /api/auth/me 当前登录状态与环境配置
    if (method === 'GET' && parts[2] === 'me') {
      return sendJSON(res, 200, {
        ok: true,
        authEnabled: AUTH_ENABLED,
        user: user ? publicUser(user) : null,
        allowRegister: db.settings.allowRegister,
        needRegisterCode: !!db.settings.registerCodeRequired,
        allowUpload: !!db.settings.allowUpload,
        uploadLimit: db.settings.uploadLimit || 0,
        legacyPending: !!db.meta.legacyPending
      });
    }

    // POST /api/auth/register 注册
    if (method === 'POST' && parts[2] === 'register') {
      if (!AUTH_ENABLED) return sendJSON(res, 400, { ok: false, error: '当前为免登录模式，无需注册' });
      if (!db.settings.allowRegister) return sendJSON(res, 403, { ok: false, error: '管理员已关闭自助注册' });
      return readBody(req).then(body => {
        const { username, password, confirm, code } = JSON.parse(body);
        const name = String(username || '').trim();
        const pw = String(password || '');
        if (!name) throw new ApiError('请输入用户名', 'username');
        if (name.length < 2 || name.length > 20) throw new ApiError('用户名需 2–20 个字符', 'username');
        if (!/^[\w\u4e00-\u9fa5.\-@]+$/.test(name)) throw new ApiError('用户名仅支持中英文、数字、._-@', 'username');
        if (!pw) throw new ApiError('请输入密码', 'password');
        if (pw.length < 6) throw new ApiError('密码至少 6 位', 'password');
        if (pw !== String(confirm == null ? pw : confirm)) throw new ApiError('两次输入的密码不一致', 'confirm');
        if (findUser(name)) throw new ApiError('该用户名已被注册，换一个试试', 'username', '如果这是你的账号，请直接登录。');

        // 舷号（邀请码）：强制模式下必填；只要填了就解析并继承角色 / 共享标签
        let invite = null;
        const codeRaw = String(code || '').trim();
        if (db.settings.registerCodeRequired && !codeRaw) {
          throw new ApiError('请输入舷号（邀请码）', 'code');
        }
        if (codeRaw) {
          invite = findInvite(codeRaw);
          const bad = inviteInvalidReason(invite);
          if (bad) throw new ApiError(bad, 'code', '舷号（邀请码）由管理员在管理后台生成。');
        }

        const salt = crypto.randomBytes(16).toString('hex');
        const isFirst = db.users.length === 0;
        const nu = {
          id: uid('u'),
          username: name,
          displayName: name,
          role: isFirst ? 'superadmin' : (invite && invite.role === 'captain' ? 'captain' : 'crew'),
          createdAt: new Date().toISOString(),
          salt,
          hash: hashPassword(pw, salt),
          registeredBy: invite ? invite.code : '',
          sponsor: invite ? (invite.owner || null) : null,
          sharedTags: invite ? normalizeTags(invite.tags) : []
        };
        db.users.push(nu);
        if (invite) {
          invite.uses = (invite.uses || 0) + 1;
          invite.usedBy = invite.usedBy || [];
          invite.usedBy.push(name);
          invite.lastUsedAt = new Date().toISOString();
        }
        const s = issueSession(nu.id);
        const claimed = claimLegacy(nu);
        saveDB();
        return sendJSON(res, 200, {
          ok: true, user: publicUser(nu), legacyClaimed: claimed
        }, cookieHeader(s.sid, s.expiresAt));
      }).catch(e => failJSON(res, 400, e));
    }

    // POST /api/auth/login 登录
    if (method === 'POST' && parts[2] === 'login') {
      if (!AUTH_ENABLED) return sendJSON(res, 400, { ok: false, error: '当前为免登录模式' });
      return readBody(req).then(body => {
        const { username, password } = JSON.parse(body);
        if (!String(username || '').trim()) {
          return sendJSON(res, 401, { ok: false, error: '请输入用户名', field: 'username', hint: '' });
        }
        if (!String(password || '')) {
          return sendJSON(res, 401, { ok: false, error: '请输入密码', field: 'password', hint: '' });
        }
        const u = findUser(username);
        if (!u) {
          return sendJSON(res, 401, {
            ok: false, error: '该账号不存在，请检查用户名或先注册', field: 'username',
            hint: db.settings.allowRegister ? '还没有账号？切换到「注册」标签创建一个。' : '注册已关闭，请联系管理员开通账号。'
          });
        }
        if (!verifyPassword(password, u)) {
          return sendJSON(res, 401, {
            ok: false, error: '密码错误，请重新输入', field: 'password',
            hint: '忘记密码请联系管理员重置。'
          });
        }
        const s = issueSession(u.id);
        const claimed = claimLegacy(u);
        return sendJSON(res, 200, {
          ok: true, user: publicUser(u), legacyClaimed: claimed
        }, cookieHeader(s.sid, s.expiresAt));
      }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
    }

    // POST /api/auth/logout 退出登录
    if (method === 'POST' && parts[2] === 'logout') {
      const sid = parseCookies(req.headers.cookie)[SID_COOKIE];
      if (sid) dropSession(sid);
      return sendJSON(res, 200, { ok: true }, cookieHeader('', Date.now() + 1000));
    }

    // POST /api/auth/password 修改密码
    if (method === 'POST' && parts[2] === 'password') {
      if (!user) return sendJSON(res, 401, { ok: false, error: '未登录', needAuth: true });
      return readBody(req).then(body => {
        const { oldPassword, newPassword } = JSON.parse(body);
        if (!verifyPassword(oldPassword, user)) throw new Error('原密码不正确');
        const np = String(newPassword || '');
        if (np.length < 6) throw new Error('新密码至少 6 位');
        const salt = crypto.randomBytes(16).toString('hex');
        user.salt = salt;
        user.hash = hashPassword(np, salt);
        saveDB();
        return sendJSON(res, 200, { ok: true });
      }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
    }
  }

  // GET /api/users 用户列表（超管=全部；舰长=仅自己邀请码注册的船员）
  if (method === 'GET' && parts[1] === 'users' && parts.length === 2) {
    if (!user) return sendJSON(res, 401, { ok: false, error: '未登录', needAuth: true });
    if (!canAdmin(user)) return sendJSON(res, 403, { ok: false, error: '仅管理员可查看' });
    const bankCount = {};
    db.banks.forEach(b => { bankCount[b.owner] = (bankCount[b.owner] || 0) + 1; });
    const list = isSuper(user) ? db.users : db.users.filter(u => u.sponsor === user.id);
    return sendJSON(res, 200, {
      ok: true,
      scope: isSuper(user) ? 'all' : 'crew',
      users: list.map(u => ({
        ...publicUser(u), createdAt: u.createdAt,
        bankCount: bankCount[u.id] || 0,
        activeSessions: db.sessions.filter(s => s.userId === u.id).length
      }))
    });
  }

  // PATCH /api/users/:id 管理：改角色（仅超管）/ 重置密码 / 改昵称（超管全部；舰长仅自己船员）
  if (method === 'PATCH' && parts[1] === 'users' && parts[2]) {
    if (!user) return sendJSON(res, 401, { ok: false, error: '未登录', needAuth: true });
    if (!canAdmin(user)) return sendJSON(res, 403, { ok: false, error: '仅管理员可操作' });
    return readBody(req).then(body => {
      const target = findUserById(parts[2]);
      if (!target) return sendJSON(res, 404, { ok: false, error: '用户不存在' });
      if (!canManageUser(user, target)) return sendJSON(res, 403, { ok: false, error: '舰长只能管理由自己邀请码注册的船员' });
      const { role, password, displayName } = JSON.parse(body);
      if (role !== undefined) {
        if (!isSuper(user)) throw new Error('只有超级管理员可以调整用户角色');
        const normRole = role === 'admin' ? 'superadmin' : (role === 'user' ? 'crew' : role);  // 兼容旧角色值
        if (normRole !== 'superadmin' && normRole !== 'captain' && normRole !== 'crew') throw new Error('角色值非法');
        if (roleOf(target) === 'superadmin' && normRole !== 'superadmin') {
          if (target.id === user.id) throw new Error('不能取消自己的超级管理员身份');
          if (db.users.filter(u => isSuper(u)).length <= 1) throw new Error('至少需要保留一名超级管理员');
        }
        target.role = normRole;
      }
      if (displayName !== undefined) target.displayName = String(displayName).trim().slice(0, 20) || target.username;
      let pwdChanged = false;
      if (password !== undefined) {
        const np = String(password || '');
        if (np.length < 6) throw new Error('重置密码至少 6 位');
        const salt = crypto.randomBytes(16).toString('hex');
        target.salt = salt;
        target.hash = hashPassword(np, salt);
        pwdChanged = true;
      }
      saveDB();
      return sendJSON(res, 200, { ok: true, user: publicUser(target), pwdChanged });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // DELETE /api/users/:id 管理：删除账号（超管全部；舰长仅自己船员）
  if (method === 'DELETE' && parts[1] === 'users' && parts[2]) {
    if (!user) return sendJSON(res, 401, { ok: false, error: '未登录', needAuth: true });
    if (!canAdmin(user)) return sendJSON(res, 403, { ok: false, error: '仅管理员可操作' });
    const target = findUserById(parts[2]);
    if (!target) return sendJSON(res, 404, { ok: false, error: '用户不存在' });
    if (!canManageUser(user, target)) return sendJSON(res, 403, { ok: false, error: '舰长只能管理由自己邀请码注册的船员' });
    if (target.id === user.id) return sendJSON(res, 400, { ok: false, error: '不能删除当前登录的账号' });
    if (isSuper(target) && db.users.filter(u => isSuper(u)).length <= 1) {
      return sendJSON(res, 400, { ok: false, error: '至少需要保留一名超级管理员' });
    }
    let banksRemoved = 0;
    db.banks.filter(b => b.owner === target.id).forEach(b => {
      db.banks.splice(db.banks.indexOf(b), 1);
      purgeBankEverywhere(b.id);      // 该题库对所有人的进度/错题/收藏一并清理
      banksRemoved++;
    });
    ['progress', 'wrong', 'favorites'].forEach(f => { delete db[f][target.id]; });
    db.sessions = db.sessions.filter(s => s.userId !== target.id);
    db.users.splice(db.users.indexOf(target), 1);
    saveDB();
    return sendJSON(res, 200, { ok: true, banksRemoved });
  }

  // GET /api/brand 公开读取品牌配置（登录页 / 主页需要，故放在登录校验之前）
  if (method === 'GET' && parts[1] === 'brand' && parts.length === 2) {
    return sendJSON(res, 200, {
      ok: true,
      siteName: db.settings.siteName || '',
      logo: db.settings.logo || '',
      allowRegister: db.settings.allowRegister,
      needRegisterCode: !!db.settings.registerCodeRequired,
      authEnabled: AUTH_ENABLED
    });
  }

  // GET /api/badges 公开读取已启用的成就勋章配置（结算页 / 成就墙使用）
  if (method === 'GET' && parts[1] === 'badges' && parts.length === 2) {
    const list = (db.settings.badges || defaultBadges()).filter(b => b && b.enabled !== false);
    return sendJSON(res, 200, { ok: true, badges: list });
  }

  // GET /api/announcements 公开读取已启用的全站公告（首页展示，置顶在前）
  if (method === 'GET' && parts[1] === 'announcements' && parts.length === 2) {
    const list = (db.settings.announcements || []).filter(a => a && a.enabled !== false);
    return sendJSON(res, 200, { ok: true, announcements: list });
  }

  // 其余业务接口均要求登录（免登录模式除外）
  if (!user) return sendJSON(res, 401, { ok: false, error: '请先登录', needAuth: true });

  // ---------- 用户反馈 ----------
  // POST /api/feedback 提交意见建议 / BUG 反馈
  if (method === 'POST' && parts[1] === 'feedback' && parts.length === 2) {
    return readBody(req).then(body => {
      const p = JSON.parse(body);
      const type = p.type === 'bug' ? 'bug' : 'suggest';
      const text = String(p.text || p.content || '').trim().slice(0, 500);
      if (!text) throw new ApiError('请填写反馈内容', 'content');
      const item = {
        id: 'f' + Date.now().toString(36) + Math.floor(Math.random() * 10000).toString(36),
        userId: user.id,
        username: user.username,
        displayName: user.displayName || user.username || '',
        type,
        text,
        createdAt: new Date().toISOString(),
        read: false,
        reply: ''
      };
      db.feedback.unshift(item);
      // 限制最多保存 500 条，避免无限增长
      if (db.feedback.length > 500) db.feedback.length = 500;
      saveDB();
      return sendJSON(res, 200, { ok: true, feedback: item });
    }).catch(e => failJSON(res, 400, e));
  }

  // GET /api/feedback/mine 查看自己提交的反馈
  if (method === 'GET' && parts[1] === 'feedback' && parts[2] === 'mine' && parts.length === 3) {
    const list = db.feedback.filter(f => f.userId === user.id);
    return sendJSON(res, 200, { ok: true, feedback: list });
  }

  // ---------- 管理员后台 ----------
  const isAdmin = () => isSuper(user);                 // 系统设置 / 备份等：仅超级管理员
  const canAdminGate = () => canAdmin(user);           // 用户 / 邀请码管理：超管 + 舰长
  const adminGuard = () => sendJSON(res, 403, { ok: false, error: '仅管理员可操作' });

  // GET /api/admin/overview 概览统计
  if (method === 'GET' && parts[1] === 'admin' && parts[2] === 'overview') {
    if (!canAdminGate()) return adminGuard();
    const questionCount = db.banks.reduce((n, b) => n + (b.questions ? b.questions.length : 0), 0);
    return sendJSON(res, 200, {
      ok: true,
      stats: {
        users: db.users.length,
        admins: db.users.filter(u => canAdmin(u)).length,
        banks: db.banks.length,
        questions: questionCount,
        sharedBanks: db.banks.filter(b => b.shared).length,
        invites: db.inviteCodes.length,
        activeInvites: db.inviteCodes.filter(c => !c.revoked).length,
        sessions: db.sessions.length,
        wrongTotal: Object.keys(db.wrong).reduce((n, u) =>
          n + Object.keys(db.wrong[u] || {}).reduce((m, b) => m + Object.keys(db.wrong[u][b] || {}).length, 0), 0)
      },
      settings: db.settings,
      version: db.version || 1
    });
  }

  // GET /api/admin/feedback 查看全部用户反馈（仅超管）
  if (method === 'GET' && parts[1] === 'admin' && parts[2] === 'feedback' && parts.length === 3) {
    if (!isAdmin()) return adminGuard();
    const unread = db.feedback.filter(f => !f.read).length;
    return sendJSON(res, 200, { ok: true, feedback: db.feedback, unread });
  }

  // PATCH /api/admin/feedback/:id 标记已读 / 回复（仅超管）
  if (method === 'PATCH' && parts[1] === 'admin' && parts[2] === 'feedback' && parts[3] && parts.length === 4) {
    if (!isAdmin()) return adminGuard();
    return readBody(req).then(body => {
      const p = JSON.parse(body);
      const item = db.feedback.filter(f => f.id === parts[3])[0];
      if (!item) throw new ApiError('反馈不存在', 'id');
      if (p.read !== undefined) item.read = !!p.read;
      if (p.reply !== undefined) item.reply = String(p.reply || '').trim().slice(0, 300);
      saveDB();
      return sendJSON(res, 200, { ok: true, feedback: item });
    }).catch(e => failJSON(res, 400, e));
  }

  // POST /api/admin/feedback/read-all 全部标记已读（仅超管）
  if (method === 'POST' && parts[1] === 'admin' && parts[2] === 'feedback' && parts[3] === 'read-all' && parts.length === 4) {
    if (!isAdmin()) return adminGuard();
    db.feedback.forEach(f => { f.read = true; });
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  // DELETE /api/admin/feedback/:id 删除反馈（仅超管）
  if (method === 'DELETE' && parts[1] === 'admin' && parts[2] === 'feedback' && parts[3] && parts.length === 4) {
    if (!isAdmin()) return adminGuard();
    const i = db.feedback.findIndex(f => f.id === parts[3]);
    if (i < 0) return sendJSON(res, 404, { ok: false, error: '反馈不存在' });
    db.feedback.splice(i, 1);
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  // PUT /api/admin/settings 保存系统设置
  if (method === 'PUT' && parts[1] === 'admin' && parts[2] === 'settings') {
    if (!isAdmin()) return adminGuard();
    return readBody(req).then(body => {
      const p = JSON.parse(body);
      const s = db.settings;
      if (p.allowRegister !== undefined) s.allowRegister = !!p.allowRegister;
      if (p.registerCodeRequired !== undefined) s.registerCodeRequired = !!p.registerCodeRequired;
      if (p.allowUpload !== undefined) s.allowUpload = !!p.allowUpload;
      if (p.uploadLimit !== undefined) {
        const n = parseInt(p.uploadLimit, 10);
        s.uploadLimit = isNaN(n) || n < 0 ? 0 : Math.min(n, 500);
      }
      // 品牌：网站名称与 Logo
    if (p.badges !== undefined) s.badges = normalizeBadges(p.badges);
    if (p.announcements !== undefined) s.announcements = normalizeAnnouncements(p.announcements);
    if (p.siteName !== undefined) s.siteName = String(p.siteName || '').trim().slice(0, 30);
      if (p.logo !== undefined) {
        const logo = String(p.logo || '').trim();
        // 仅允许 http(s) 图片链接或 data:image 内联图片，避免 javascript: 等伪协议
        if (logo && !/^(https?:\/\/|data:image\/)/i.test(logo)) {
          throw new ApiError('Logo 仅支持 http(s) 图片链接或上传的图片文件', 'logo');
        }
        if (logo.length > 400 * 1024) throw new ApiError('Logo 图片过大，请压缩后再上传（建议 200KB 以内）', 'logo');
        s.logo = logo;
      }
      s.updatedAt = new Date().toISOString();
      s.updatedBy = user.username;
      saveDB();
      return sendJSON(res, 200, { ok: true, settings: db.settings });
    }).catch(e => failJSON(res, 400, e));
  }


  // GET /api/admin/invites 邀请码列表（超管=全部；舰长=仅自己创建的）
  if (method === 'GET' && parts[1] === 'admin' && parts[2] === 'invites') {
    if (!canAdminGate()) return adminGuard();
    const list = isSuper(user) ? db.inviteCodes : db.inviteCodes.filter(c => c.owner === user.id);
    return sendJSON(res, 200, {
      ok: true,
      invites: list.map(c => ({
        code: c.code, role: c.role || 'crew', note: c.note || '',
        createdAt: c.createdAt, createdBy: c.createdBy || '', owner: c.owner || null,
        maxUses: c.maxUses || 0, uses: c.uses || 0,
        usedBy: c.usedBy || [], lastUsedAt: c.lastUsedAt || '',
        tags: normalizeTags(c.tags),
        expiresAt: c.expiresAt || '', revoked: !!c.revoked, builtin: !!c.builtin
      }))
    });
  }

  // POST /api/admin/invites 创建邀请码（超管可发舰长/船员码；舰长只能发船员码）
  if (method === 'POST' && parts[1] === 'admin' && parts[2] === 'invites') {
    if (!canAdminGate()) return adminGuard();
    return readBody(req).then(body => {
      const p = JSON.parse(body || '{}');
      const count = Math.max(1, Math.min(parseInt(p.count, 10) || 1, 50));
      const maxUses = Math.max(0, parseInt(p.maxUses, 10) || 0);
      // days>0：N 天后过期；days<0：立即过期；0：长期有效
      const daysRaw = parseInt(p.days, 10);
      const days = isNaN(daysRaw) ? 0 : Math.max(-365, Math.min(daysRaw, 3650));
      // 角色：super 可发 captain/crew；captain 仅可发 crew（且其注册者 sponsor=该舰长）
      const role = isSuper(user) && (p.role === 'captain' || p.role === 'admin') ? 'captain' : 'crew';
      const note = String(p.note || '').slice(0, 40);
      // 舷号共享标签：注册后写入新用户 sharedTags，使其可见并使用这些分类
      const inviteTags = normalizeTags(p.tags);
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const now = new Date();
      const out = [];
      for (let i = 0; i < count; i++) {
        let code = String(p.code || '').trim().toUpperCase();
        if (!code || findInvite(code)) {
          do {
            code = Array.from(crypto.randomBytes(8))
              .map(b => chars[b % chars.length]).join('');
          } while (findInvite(code));
        }
        const inv = {
          code, role, note,
          createdBy: user.username,
          owner: user.id,
          createdAt: now.toISOString(),
          maxUses, uses: 0, usedBy: [], tags: inviteTags,
          // days>0：N 天后过期；days<0：立即过期（昨天）；days=0：长期有效
          expiresAt: days > 0 ? new Date(now.getTime() + days * 86400000).toISOString()
            : days < 0 ? new Date(now.getTime() - 86400000).toISOString() : '',
          revoked: false
        };
        db.inviteCodes.push(inv);
        out.push(inv);
        if (String(p.code || '').trim()) break;   // 指定码只创建一条
      }
      saveDB();
      return sendJSON(res, 200, { ok: true, invites: out.map(c => c.code) });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // PATCH /api/admin/invites/:code 停用 / 启用（舰长仅自己创建的码）
  if (method === 'PATCH' && parts[1] === 'admin' && parts[2] === 'invites' && parts[3]) {
    if (!canAdminGate()) return adminGuard();
    return readBody(req).then(body => {
      const inv = findInvite(parts[3]);
      if (!inv) return sendJSON(res, 404, { ok: false, error: '舷号（邀请码）不存在' });
      if (!isSuper(user) && inv.owner !== user.id) return sendJSON(res, 403, { ok: false, error: '只能管理自己创建的舷号（邀请码）' });
      const { revoked } = JSON.parse(body || '{}');
      if (revoked !== undefined) inv.revoked = !!revoked;
      saveDB();
      return sendJSON(res, 200, { ok: true, code: inv.code, revoked: !!inv.revoked });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // DELETE /api/admin/invites/:code 删除邀请码（舰长仅自己创建的码）
  if (method === 'DELETE' && parts[1] === 'admin' && parts[2] === 'invites' && parts[3]) {
    if (!canAdminGate()) return adminGuard();
    const inv = findInvite(parts[3]);
    if (!inv) return sendJSON(res, 404, { ok: false, error: '舷号（邀请码）不存在' });
    if (!isSuper(user) && inv.owner !== user.id) return sendJSON(res, 403, { ok: false, error: '只能管理自己创建的舷号（邀请码）' });
    db.inviteCodes.splice(db.inviteCodes.indexOf(inv), 1);
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  // GET /api/admin/backup 下载整库备份
  if (method === 'GET' && parts[1] === 'admin' && parts[2] === 'backup') {
    if (!isAdmin()) return adminGuard();
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 13);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="quiz-backup-${stamp}.json"`,
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(db, null, 2));
    return;
  }

  // POST /api/admin/restore 还原备份 { mode: 'replace'|'merge', content }
  if (method === 'POST' && parts[1] === 'admin' && parts[2] === 'restore') {
    if (!isAdmin()) return adminGuard();
    return readBody(req, 64 * 1024 * 1024).then(body => {
      const { mode, content } = JSON.parse(body);
      let incoming;
      try { incoming = JSON.parse(content); } catch (e) { throw new Error('备份文件不是合法的 JSON'); }
      if (!incoming || typeof incoming !== 'object') throw new Error('备份文件格式不正确');
      if (!Array.isArray(incoming.banks)) throw new Error('备份文件缺少题库数据（banks）');

      const currentSid = parseCookies(req.headers.cookie)[SID_COOKIE];

      if (mode === 'merge') {
        // 合并导入：保留现有账号、设置与会话，仅追加题库与缺失的用户
        let addedBanks = 0, addedUsers = 0;
        incoming.banks.forEach(b => {
          if (!b || !Array.isArray(b.questions)) return;
          const dup = db.banks.some(x => x.name === b.name && x.owner === user.id);
          db.banks.push({
            id: uid('b'),
            name: dup ? b.name + '（导入）' : b.name,
            owner: user.id, ownerName: user.username,
            shared: !!b.shared, createdAt: new Date().toISOString(),
            questions: b.questions
          });
          addedBanks++;
        });
        (Array.isArray(incoming.users) ? incoming.users : []).forEach(u => {
          if (!u || !u.username || findUser(u.username) || !u.salt || !u.hash) return;
          db.users.push({
            id: uid('u'), username: u.username, displayName: u.displayName || u.username,
            role: (u.role === 'admin' || u.role === 'superadmin') ? 'superadmin' : (u.role === 'captain' ? 'captain' : 'crew'),
            sponsor: u.sponsor || null,
            createdAt: u.createdAt || new Date().toISOString(), salt: u.salt, hash: u.hash
          });
          addedUsers++;
        });
        saveDB();
        return sendJSON(res, 200, {
          ok: true, mode: 'merge', stillLogged: true, addedBanks, addedUsers,
          users: db.users.length, banks: db.banks.length
        });
      }

      // 整包还原：完全覆盖现有数据
      db = EMPTY_DB();
      loadDB(incoming);
      ensureInitAdmin();
      saveDB();
      const stillLogged = db.sessions.some(s => s.sid === currentSid);
      return sendJSON(res, 200, {
        ok: true, mode: 'replace', stillLogged,
        users: db.users.length,
        banks: db.banks.length,
        questions: db.banks.reduce((n, b) => n + (b.questions ? b.questions.length : 0), 0)
      });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // GET /api/preview/random 首页随机真题预览（不返回答案，避免剧透）
  if (method === 'GET' && parts[1] === 'preview' && parts[2] === 'random') {
    const all = visibleBanks(user);
    const withQ = all.filter(b => b.questions && b.questions.length);
    const totalQ = all.reduce((n, b) => n + (b.questions ? b.questions.length : 0), 0);
    if (!withQ.length) return sendJSON(res, 200, { ok: true, question: null, totalQ: 0, bankCount: all.length });
    const bank = withQ[Math.floor(Math.random() * withQ.length)];
    const qi = Math.floor(Math.random() * bank.questions.length);
    const q = bank.questions[qi];
    return sendJSON(res, 200, {
      ok: true,
      question: { id: q.id, type: q.type, question: q.question, options: q.options || [] },
      bankId: bank.id, bankName: bank.name, qIndex: qi,
      totalInBank: bank.questions.length, totalQ, bankCount: all.length
    });
  }

  // GET /api/search?q= 题库试题搜索（题干/选项/答案，返回前 50 条命中）
  if (method === 'GET' && parts[1] === 'search') {
    const kw = (url.searchParams.get('q') || '').trim().toLowerCase();
    const all = visibleBanks(user);
    const totalQ = all.reduce((n, b) => n + (b.questions ? b.questions.length : 0), 0);
    if (!kw) return sendJSON(res, 200, { ok: true, total: 0, totalQ, bankCount: all.length, matches: [] });
    const matches = [];
    for (const b of all) {
      for (let i = 0; i < (b.questions || []).length; i++) {
        const q = b.questions[i];
        let hay = (q.question || '') + ' ' + (q.options || []).join(' ') + ' ' + (q.answerText || '');
        if (Array.isArray(q.answerIndices)) {
          hay += ' ' + q.answerIndices.map(x => 'ABCD'[x] + ' ' + ((q.options || [])[x] || '')).join(' ');
        }
        if (hay.toLowerCase().indexOf(kw) >= 0) {
          matches.push({
            bankId: b.id, bankName: b.name, qIndex: i, qid: q.id,
            type: q.type, question: q.question || '',
            options: (q.options || []).slice(0, 4)
          });
          if (matches.length >= 50) break;
        }
      }
      if (matches.length >= 50) break;
    }
    return sendJSON(res, 200, { ok: true, total: matches.length, totalQ, bankCount: all.length, matches });
  }

  // GET /api/banks 题库列表：自己的 + 所有共享的（管理员可见全部）
  if (method === 'GET' && parts[1] === 'banks' && parts.length === 2) {
    const list = visibleBanks(user).map(b => ({
      id: b.id, name: b.name, count: b.questions.length,
      createdAt: b.createdAt,
      owner: b.owner, ownerName: b.ownerName || '', shared: !!b.shared, mine: b.owner === user.id,
      canEdit: canManageBank(user, b),
      tags: normalizeTags(b.tags),
      wrongCount: Object.keys(wrongMapOf(user.id, b.id)).length,
      favoriteCount: favArrOf(user.id, b.id).length
    }));
    return sendJSON(res, 200, { ok: true, banks: list, user: publicUser(user) });
  }

  // POST /api/banks 上传题库
  if (method === 'POST' && parts[1] === 'banks' && parts.length === 2) {
    return readBody(req).then(async body => {
      const payload = JSON.parse(body);
      const { name, fileName, format, content, encoding, shared, tags } = payload;
      if (!content || !String(content).trim()) throw new Error('题库内容为空');
      if (isCrew(user) && !db.settings.allowUpload) {
        throw new Error('管理员已关闭题库上传权限');
      }
      const parsed = await parseBank(name, format, content, encoding, fileName);
      const ownerCount = db.banks.filter(b => b.owner === user.id).length;
      const limit = db.settings.uploadLimit || 0;
      const proposed = parsed.questions.length;
      let quesLimit = db.settings.maxQuestionsPerBank || 0;
      if (!AUTH_ENABLED && quesLimit === 0) quesLimit = Number(process.env.MAX_QUESTIONS_PER_BANK) || 0;
      if (quesLimit > 0 && proposed > quesLimit && isCrew(user)) {
        return sendJSON(res, 400, { ok: false, error: `单个题库题目数不能超过 ${quesLimit} 题` });
      }
      if (isCrew(user) && limit > 0 && ownerCount >= limit) {
        return sendJSON(res, 403, { ok: false, error: `题库数量已达上限（每个账号 ${limit} 个）` });
      }
      if (parsed.questions.length === 0) throw new Error('未解析到任何题目，请检查格式');
      const bank = {
        id: uid('b'),
        name: parsed.name,
        owner: user.id,
        ownerName: user.username,
        shared: !!shared,                 // 勾选后其他账号也能看到并练习
        tags: normalizeTags(tags),        // 分类标签（如「计算机」「英语」）
        createdAt: new Date().toISOString(),
        questions: parsed.questions
      };
      db.banks.push(bank);
      ensureProg(user.id, bank, true);
      wrongMapOf(user.id, bank.id);
      favArrOf(user.id, bank.id);
      saveDB();
      return sendJSON(res, 200, { ok: true, bank: { id: bank.id, name: bank.name, count: bank.questions.length } });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // DELETE /api/banks/:id 删除题库（仅拥有者 / 管理员）
  if (method === 'DELETE' && parts[1] === 'banks' && parts[2] && parts.length === 3) {
    const id = parts[2];
    const bank = db.banks.find(b => b.id === id);
    if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在' });
    if (!canManageBank(user, bank)) return sendJSON(res, 403, { ok: false, error: '只有题库拥有者或管理员可删除' });
    db.banks.splice(db.banks.indexOf(bank), 1);
    purgeBankEverywhere(id);   // 清理所有用户在该题库下的进度/错题/收藏
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  // PATCH /api/banks/:id 重命名 / 切换共享
  if (method === 'PATCH' && parts[1] === 'banks' && parts[2] && parts.length === 3) {
    return readBody(req).then(body => {
      const bank = db.banks.find(b => b.id === parts[2]);
      if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在' });
      if (!canManageBank(user, bank)) return sendJSON(res, 403, { ok: false, error: '只有题库拥有者或管理员可修改' });
      const { name, shared, tags } = JSON.parse(body);
      if (shared !== undefined) bank.shared = !!shared;
      if (tags !== undefined) bank.tags = normalizeTags(tags);
      if (name !== undefined) {
        const newName = String(name == null ? '' : name).trim();
        if (!newName) return sendJSON(res, 400, { ok: false, error: '名称不能为空' });
        if (newName.length > 60) return sendJSON(res, 400, { ok: false, error: '名称过长（最多 60 字）' });
        bank.name = newName;
      }
      saveDB();
      return sendJSON(res, 200, { ok: true, bank: { id: bank.id, name: bank.name, shared: !!bank.shared, tags: normalizeTags(bank.tags) } });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // GET /api/banks/:id/questions 获取题目（用于练习，可选打乱）
  if (method === 'GET' && parts[1] === 'banks' && parts[2] && parts[3] === 'questions') {
    const bank = accessibleBank(user, parts[2]);
    if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
    const favorites = favArrOf(user.id, bank.id);
    const questions = bank.questions.map(q => ({ ...q, favorite: favorites.includes(q.id) }));
    return sendJSON(res, 200, { ok: true, name: bank.name, questions });
  }

  // POST /api/banks/:id/questions 在题库内新增题目（拥有者 / 管理员）
  if (method === 'POST' && parts[1] === 'banks' && parts[2] && parts[3] === 'questions' && parts.length === 4) {
    return readBody(req).then(body => {
      const bank = accessibleBank(user, parts[2]);
      if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
      if (!canManageBank(user, bank)) return sendJSON(res, 403, { ok: false, error: '只有拥有者或管理员可编辑题库' });
      const qLimit = Number(process.env.MAX_QUESTIONS_PER_BANK) || 0;
      if (qLimit > 0 && bank.questions.length >= qLimit && isCrew(user)) {
        return sendJSON(res, 400, { ok: false, error: `单个题库最多 ${qLimit} 题` });
      }
      const raw = JSON.parse(body);
      if (!raw || !String(raw.question || '').trim()) throw new Error('题干不能为空');
      const q = normalizeQuestion({
        type: raw.type || 'single',
        question: raw.question,
        options: Array.isArray(raw.options) ? raw.options : [],
        answer: raw.answer,
        explanation: raw.explanation || ''
      });
      assertValidAnswer(q);
      bank.questions.push(q);
      syncQuestionRefs(bank.id, [q.id], []);
      saveDB();
      return sendJSON(res, 200, { ok: true, question: q, count: bank.questions.length });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // PATCH /api/banks/:id/questions/:qid 修改题目
  if (method === 'PATCH' && parts[1] === 'banks' && parts[2] && parts[3] === 'questions' && parts[4]) {
    return readBody(req).then(body => {
      const bank = accessibleBank(user, parts[2]);
      if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
      if (!canManageBank(user, bank)) return sendJSON(res, 403, { ok: false, error: '只有拥有者或管理员可编辑题库' });
      const idx = bank.questions.findIndex(x => x.id === parts[4]);
      if (idx < 0) return sendJSON(res, 404, { ok: false, error: '题目不存在' });
      const cur = bank.questions[idx];
      const patch = JSON.parse(body);
      const merged = normalizeQuestion({
        id: cur.id,
        type: patch.type || cur.type,
        question: patch.question !== undefined ? patch.question : cur.question,
        options: patch.options !== undefined ? patch.options : cur.options,
        answer: patch.answer !== undefined ? patch.answer : cur.answerText,
        explanation: patch.explanation !== undefined ? patch.explanation : cur.explanation
      });
      if (!merged.question) throw new Error('题干不能为空');
      assertValidAnswer(merged);
      bank.questions[idx] = merged;
      saveDB();
      return sendJSON(res, 200, { ok: true, question: merged });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // DELETE /api/banks/:id/questions/:qid 删除题目
  if (method === 'DELETE' && parts[1] === 'banks' && parts[2] && parts[3] === 'questions' && parts[4]) {
    const bank = accessibleBank(user, parts[2]);
    if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
    if (!canManageBank(user, bank)) return sendJSON(res, 403, { ok: false, error: '只有拥有者或管理员可编辑题库' });
    const idx = bank.questions.findIndex(x => x.id === parts[4]);
    if (idx < 0) return sendJSON(res, 404, { ok: false, error: '题目不存在' });
    if (bank.questions.length <= 1) return sendJSON(res, 400, { ok: false, error: '至少保留一道题，如需清空请删除整个题库' });
    const removed = bank.questions[idx].id;
    bank.questions.splice(idx, 1);
    syncQuestionRefs(bank.id, [], [removed]);
    saveDB();
    return sendJSON(res, 200, { ok: true, count: bank.questions.length });
  }

  // GET /api/banks/export-all?format=json|csv|txt|md 批量导出（仅自己上传的；共享题库只读不可导出）
  if (method === 'GET' && parts[1] === 'banks' && parts[2] === 'export-all' && parts.length === 3) {
    const banks = visibleBanks(user).filter(b => canManageBank(user, b));
    if (!banks.length) return sendJSON(res, 400, { ok: false, error: '没有可导出的题库' });
    const format = (url.searchParams.get('format') || 'json').toLowerCase();
    const ext = EXPORT_EXT[format] || 'json';
    const fname = encodeURIComponent('全部题库_' + banks.length + '个') + '.' + ext;
    const mime = ext === 'json' ? 'application/json; charset=utf-8'
      : ext === 'csv' ? 'text/csv; charset=utf-8'
        : 'text/plain; charset=utf-8';
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Disposition': `attachment; filename*=UTF-8''${fname}`,
      'Cache-Control': 'no-store'
    });
    res.end(serializeBanks(banks, ext));
    return;
  }

  // GET /api/banks/:id/export?format=json|csv|txt|md 导出单个题库（共享题库仅可练习，不可导出）
  if (method === 'GET' && parts[1] === 'banks' && parts[2] && parts[3] === 'export') {
    const bank = accessibleBank(user, parts[2]);
    if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
    if (!canManageBank(user, bank)) return sendJSON(res, 403, { ok: false, error: '共享题库仅可练习，不能导出' });
    const ext = EXPORT_EXT[(url.searchParams.get('format') || 'json').toLowerCase()] || 'json';
    const fname = encodeURIComponent(String(bank.name || '题库').replace(/[\\/:*?"<>|]/g, '_')) + '.' + ext;
    const mime = ext === 'json' ? 'application/json; charset=utf-8'
      : ext === 'csv' ? 'text/csv; charset=utf-8'
        : 'text/plain; charset=utf-8';
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Disposition': `attachment; filename*=UTF-8''${fname}`,
      'Cache-Control': 'no-store'
    });
    res.end(serializeBanks([bank], ext));
    return;
  }

  // POST /api/banks/merge 合并多个题库为一个新题库
  if (method === 'POST' && parts[1] === 'banks' && parts[2] === 'merge' && parts.length === 3) {
    return readBody(req).then(body => {
      const { bankIds, name, tags, shared, deleteSources } = JSON.parse(body);
      const ids = Array.isArray(bankIds) ? bankIds.map(String) : [];
      if (ids.length < 2) throw new Error('请至少选择 2 个题库进行合并');
      const banks = ids.map(id => {
        const b = accessibleBank(user, id);
        if (!b) throw new Error('部分题库不存在或无访问权限');
        if (!canManageBank(user, b)) throw new Error('共享题库仅可练习，不能作为合并来源');
        return b;
      });
      const totalQ = banks.reduce((s, b) => s + b.questions.length, 0);
      if (totalQ === 0) throw new Error('所选题库没有题目');

      let quesLimit = db.settings.maxQuestionsPerBank || 0;
      if (!AUTH_ENABLED && quesLimit === 0) quesLimit = Number(process.env.MAX_QUESTIONS_PER_BANK) || 0;
      if (quesLimit > 0 && totalQ > quesLimit && isCrew(user)) {
        throw new Error(`单个题库题目数不能超过 ${quesLimit} 题（合并后共 ${totalQ} 题）`);
      }
      const mergedName = String(name || '').trim()
        || (banks.length <= 3 ? banks.map(b => b.name).join(' + ') : `${banks[0].name} 等 ${banks.length} 个题库合并`);
      // 合并后的题库需要重新生成题目 id，避免与源题库冲突
      const questions = [];
      banks.forEach(b => {
        b.questions.forEach(q => {
          questions.push({
            id: uid('q'),
            type: q.type,
            question: q.question,
            options: Array.isArray(q.options) ? q.options.slice() : [],
            answerText: q.answerText || '',
            answerIndices: Array.isArray(q.answerIndices) ? q.answerIndices.slice() : [],
            explanation: q.explanation || ''
          });
        });
      });
      // 合并结果算作新建题库，同样受数量上限约束（删除源题库时净增 1 个）
      const bank = {
        id: uid('b'),
        name: mergedName.slice(0, 60),
        owner: user.id,
        ownerName: user.username,
        shared: !!shared,
        tags: normalizeTags(tags !== undefined ? tags : banks.flatMap(b => normalizeTags(b.tags))),
        createdAt: new Date().toISOString(),
        questions
      };
      const limit = db.settings.uploadLimit || 0;
      if (isCrew(user) && limit > 0) {
        const ownerCount = db.banks.filter(b => b.owner === user.id).length;
        const removed = deleteSources ? banks.filter(b => b.owner === user.id).length : 0;
        if (ownerCount + 1 - removed > limit) {
          throw new Error(`题库数量已达上限（每个账号 ${limit} 个）；可勾选「合并后删除源题库」腾出名额`);
        }
      }
      db.banks.push(bank);
      ensureProg(user.id, bank, true);
      wrongMapOf(user.id, bank.id);
      favArrOf(user.id, bank.id);

      let deleted = 0;
      if (deleteSources) {
        banks.forEach(b => {
          if (!canManageBank(user, b)) return;   // 他人共享题库无权删除，直接跳过
          const i = db.banks.indexOf(b);
          if (i >= 0) { db.banks.splice(i, 1); purgeBankEverywhere(b.id); deleted++; }
        });
      }
      saveDB();
      return sendJSON(res, 200, {
        ok: true,
        bank: { id: bank.id, name: bank.name, count: questions.length, tags: bank.tags },
        deletedSources: deleted
      });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // POST /api/banks/:id/answer 提交作答
  if (method === 'POST' && parts[1] === 'banks' && parts[2] && parts[3] === 'answer') {
    return readBody(req).then(body => {
      const bank = accessibleBank(user, parts[2]);
      if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
      const { questionId, selected } = JSON.parse(body);
      const q = bank.questions.find(x => x.id === questionId);
      if (!q) return sendJSON(res, 404, { ok: false, error: '题目不存在' });
      const correct = checkAnswer(q, selected);

      // 进度（按当前用户隔离；兼容仅上传未初始化进度的情况）
      const prog = ensureProg(user.id, bank);
      prog.answered = prog.answered || [];
      if (!prog.answered.includes(questionId)) {
        prog.answered.push(questionId);
        prog.correctCount = (prog.correctCount || 0) + (correct ? 1 : 0);
        prog.wrongCount = (prog.wrongCount || 0) + (correct ? 0 : 1);
      }

      // 错题集（按当前用户隔离）
      const wmap = wrongMapOf(user.id, bank.id);
      if (correct) {
        delete wmap[questionId];   // 答对即出错题集（已掌握）
      } else {
        const w = wmap[questionId] || { count: 0, lastAt: '' };
        w.count += 1;
        w.lastAt = new Date().toISOString();
        wmap[questionId] = w;
      }
      saveDB();

      return sendJSON(res, 200, {
        ok: true, correct,
        correctAnswer: q.type === 'fill' ? q.answerText : q.answerIndices,
        answerText: q.answerText,
        explanation: q.explanation
      });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // GET /api/progress/:id 获取/初始化练习进度
  if (method === 'GET' && parts[1] === 'progress' && parts[2]) {
    const bank = accessibleBank(user, parts[2]);
    if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
    const prog = ensureProg(user.id, bank);
    saveDB();
    const total = bank.questions.length;
    return sendJSON(res, 200, {
      ok: true,
      idx: prog.idx, done: prog.done,
      answered: prog.answered.length, total,
      answeredIds: (prog.answered || []).slice(),   // 答题卡：已答题目 id 列表（新增字段，不影响旧逻辑）
      order: prog.order,
      correctCount: prog.correctCount || 0,
      wrongCount: prog.wrongCount || 0
    });
  }

  // POST /api/progress/:id/next 记录当前进度指针
  if (method === 'POST' && parts[1] === 'progress' && parts[2] && parts[3] === 'next') {
    return readBody(req).then(body => {
      const bank = accessibleBank(user, parts[2]);
      if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
      const { idx, done, shuffle } = JSON.parse(body || '{}');
      const prog = ensureProg(user.id, bank);
      if (shuffle) {
        const arr = bank.questions.map(q => q.id);
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        prog.order = arr;
      }
      if (typeof idx === 'number') prog.idx = idx;
      if (typeof done === 'boolean') prog.done = done;
      saveDB();
      return sendJSON(res, 200, { ok: true, idx: prog.idx });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // POST /api/progress/:id/reset 重置进度
  if (method === 'POST' && parts[1] === 'progress' && parts[2] && parts[3] === 'reset') {
    const bank = accessibleBank(user, parts[2]);
    if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
    ensureProg(user.id, bank, true);
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  // GET /api/wrong/:id 获取错题集
  if (method === 'GET' && parts[1] === 'wrong' && parts[2]) {
    const bank = accessibleBank(user, parts[2]);
    if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
    const wrongMap = wrongMapOf(user.id, bank.id);
    const favorites = favArrOf(user.id, bank.id);
    const questions = bank.questions
      .filter(q => wrongMap[q.id])
      .map(q => ({ ...q, wrongCount: wrongMap[q.id].count, lastAt: wrongMap[q.id].lastAt, favorite: favorites.includes(q.id) }));
    return sendJSON(res, 200, { ok: true, name: bank.name, questions });
  }

  // POST /api/wrong/:id/clear 清空错题集
  if (method === 'POST' && parts[1] === 'wrong' && parts[2] && parts[3] === 'clear') {
    const bank = accessibleBank(user, parts[2]);
    if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
    wrongMapOf(user.id, bank.id);
    spaceOf('wrong', user.id)[bank.id] = {};
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  // POST /api/wrong/:id/add 批量加入错题集（用于模拟考试错题归集等场景）
  if (method === 'POST' && parts[1] === 'wrong' && parts[2] && parts[3] === 'add') {
    return readBody(req).then(body => {
      const bank = accessibleBank(user, parts[2]);
      if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
      let ids = [];
      try { ({ questionIds: ids } = JSON.parse(body)); } catch (e) { ids = []; }
      if (!Array.isArray(ids)) ids = [];
      const now = new Date().toISOString();
      const wmap = wrongMapOf(user.id, bank.id);
      let added = 0;
      ids.forEach(qid => {
        if (!bank.questions.some(x => x.id === qid)) return;   // 仅收录本题库内真实存在的题目
        const w = wmap[qid] || { count: 0, lastAt: '' };
        w.count += 1;
        w.lastAt = now;
        wmap[qid] = w;
        added += 1;
      });
      saveDB();
      return sendJSON(res, 200, { ok: true, added });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // GET /api/fav/:id 获取收藏夹（题目含完整字段，可直接练习）
  if (method === 'GET' && parts[1] === 'fav' && parts[2]) {
    const bank = accessibleBank(user, parts[2]);
    if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
    const favorites = favArrOf(user.id, bank.id);
    const questions = bank.questions
      .filter(q => favorites.includes(q.id))
      .map(q => ({ ...q, favorite: true }));
    return sendJSON(res, 200, { ok: true, name: bank.name, questions });
  }

  // POST /api/fav/:id/toggle 切换某题收藏状态
  if (method === 'POST' && parts[1] === 'fav' && parts[2] && parts[3] === 'toggle') {
    return readBody(req).then(body => {
      const bank = accessibleBank(user, parts[2]);
      if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
      const { questionId } = JSON.parse(body);
      const q = bank.questions.find(x => x.id === questionId);
      if (!q) return sendJSON(res, 404, { ok: false, error: '题目不存在' });
      const arr = favArrOf(user.id, bank.id);
      const i = arr.indexOf(questionId);
      let favorited;
      if (i >= 0) { arr.splice(i, 1); favorited = false; }
      else { arr.push(questionId); favorited = true; }
      saveDB();
      return sendJSON(res, 200, { ok: true, favorited, count: arr.length });
    }).catch(e => sendJSON(res, 400, { ok: false, error: e.message }));
  }

  // POST /api/fav/:id/clear 清空收藏夹
  if (method === 'POST' && parts[1] === 'fav' && parts[2] && parts[3] === 'clear') {
    const bank = accessibleBank(user, parts[2]);
    if (!bank) return sendJSON(res, 404, { ok: false, error: '题库不存在或无访问权限' });
    favArrOf(user.id, bank.id);
    spaceOf('favorites', user.id)[bank.id] = [];
    saveDB();
    return sendJSON(res, 200, { ok: true });
  }

  return sendJSON(res, 404, { ok: false, error: '接口不存在' });
}

// ---------- 路由入口 ----------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    try {
      handleApi(req, res, url);
    } catch (e) {
      sendJSON(res, 500, { ok: false, error: '服务器内部错误: ' + e.message });
    }
    return;
  }
  // 管理后台：需要登录且必须是管理员
  if (url.pathname === '/admin' || url.pathname === '/admin.html') {
    if (AUTH_ENABLED) {
      const u = resolveUser(req);
      if (!u) { res.writeHead(302, { Location: '/login?to=%2Fadmin', 'Cache-Control': 'no-store' }); res.end(); return; }
      if (!canAdmin(u)) { res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' }); res.end(); return; }
    }
    serveStatic(req, res, '/admin.html');
    return;
  }
  // 应用主页需要登录：未登录时重定向到独立登录页 /login
  const atLogin = url.pathname === '/login' || url.pathname === '/login.html';
  if (AUTH_ENABLED && (url.pathname === '/' || url.pathname === '/index.html')) {
    if (!resolveUser(req)) {
      res.writeHead(302, { Location: '/login', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
  }
  if (atLogin) { serveStatic(req, res, '/login.html'); return; }
  serveStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`刷题小程序已启动: http://localhost:${PORT}`);
  console.log(`数据目录: ${DATA_DIR}`);
  if (AUTH_ENABLED) {
    console.log(`账号体系: 已启用（注册${ALLOW_REGISTER ? '开放' : '关闭'}${REGISTER_CODE ? ' + 邀请码' : ''}）`);
    console.log(`用户数: ${db.users.length}${db.meta.legacyPending ? ' · 检测到历史数据待认领' : ''}`);
  } else {
    console.log('账号体系: 未启用（AUTH_ENABLED=0，单机模式）');
  }
});
