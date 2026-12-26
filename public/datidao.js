/* ==========================================================================
   答题岛 Datidao · 视图路由 + 真实数据绑定
   - 五视图导航（首页/岛屿/每日/榜单/我的）+ 答题/考试走既有面板
   - 全部数据来自既有 API 与 app.js 全局状态，不改动原业务逻辑
   ========================================================================== */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ---------------- 视图路由 ---------------- */
  var DATA_VIEWS = { home: 'view-home', daily: 'view-daily', leaderboard: 'view-lb', scores: 'view-scores', search: 'view-search' };
  var TAB_VIEW = { map: 'bank', practice: 'practice', exam: 'exam', wrong: 'wrong', fav: 'fav', profile: 'user' };
  var VIEW_TAB = { bank: 'map', practice: 'practice', exam: 'exam', wrong: 'wrong', fav: 'fav', user: 'profile' };
  var VIEW_TITLE = {
    home: '首页', map: '岛屿', daily: '每日', leaderboard: '榜单', profile: '我的',
    practice: '练习', exam: '模拟考试', wrong: '错题集', fav: '收藏夹', user: '我的', bank: '岛屿',
    scores: '模拟成绩', search: '试题检索'
  };
  var currentView = 'home';

  function setNavActive(view) {
    var nav = VIEW_TAB[view] || view;
    $$('#tbNav .tb-link').forEach(function (b) { b.classList.toggle('is-active', b.dataset.view === nav); });
    $$('#appTabbar .tab-item').forEach(function (b) { b.classList.toggle('is-active', b.dataset.view === nav); });
    var t = $('#mTitle');
    if (t) t.textContent = VIEW_TITLE[view] || '答题岛';
  }

  function hideDataViews() {
    Object.keys(DATA_VIEWS).forEach(function (k) {
      var el = $('#' + DATA_VIEWS[k]);
      if (el) el.classList.add('hidden');
    });
    document.body.classList.remove('home-active');
  }

  function showView(view) {
    if (DATA_VIEWS[view]) {
      currentView = view;
      $$('.panel').forEach(function (p) { p.classList.remove('active'); });
      hideDataViews();
      var el = $('#' + DATA_VIEWS[view]);
      if (el) el.classList.remove('hidden');
      if (view === 'home') {
        document.body.classList.add('home-active');
        refreshHome();
      } else if (view === 'daily') {
        renderDaily();
      } else if (view === 'leaderboard') {
        renderLeaderboard();
      } else if (view === 'scores') {
        renderScores();
      } else if (view === 'search') {
        renderSearchPage();
      }
      setNavActive(view);
      window.scrollTo(0, 0);
      return;
    }
    // 面板视图：走旧影子 tab，让 app.js 原有逻辑（loadBanks 等）照常执行
    var tab = TAB_VIEW[view] || view;
    var btn = $('.tabs .tab[data-tab="' + tab + '"]');
    if (btn) btn.click();
    setNavActive(tab);
    window.scrollTo(0, 0);
  }

  // 影子 tab 被点击时（含 app.js 内部 .click() 触发）同步导航与数据视图
  $$('.tabs .tab').forEach(function (btn) {
    btn.addEventListener('click', function () {
      hideDataViews();
      currentView = VIEW_TAB[btn.dataset.tab] || btn.dataset.tab;
      setNavActive(btn.dataset.tab);
    });
  });

  $$('#tbNav .tb-link, #appTabbar .tab-item').forEach(function (b) {
    b.addEventListener('click', function () { showView(b.dataset.view); });
  });

  /* ---------------- 工具 ---------------- */
  function api(path) {
    return fetch(path, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  function G(name) {
    try { return (new Function('return typeof ' + name + ' !== \"undefined\" ? ' + name + ' : undefined'))(); }
    catch (e) { return window[name]; }
  }
  function getBanks() { return G('allBanks') || window.allBanks || []; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function qCount(b) { return (b && b.count != null) ? b.count : ((b && b.questions || []).length); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function bankStats(bank) {
    // 从 app.js 全局进度缓存或 API 兜底
    return api('/api/progress/' + bank.id).then(function (p) {
      return { bank: bank, prog: p || {} };
    }).catch(function () { return { bank: bank, prog: {} }; });
  }

  /* ---------------- 签到（本地记录） ---------------- */
  var CHECKIN_KEY = 'datidao_checkin';
  function loadCheckin() {
    try { return JSON.parse(localStorage.getItem(CHECKIN_KEY)) || { days: [] }; }
    catch (e) { return { days: [] }; }
  }
  function saveCheckin(c) { try { localStorage.setItem(CHECKIN_KEY, JSON.stringify(c)); } catch (e) {} }

  function renderCheckin() {
    var host = $('#checkinRow');
    if (!host) return;
    var c = loadCheckin();
    var today = new Date();
    var week = ['一', '二', '三', '四', '五', '六', '日'];
    // 本周一为起点
    var dow = (today.getDay() + 6) % 7;
    var monday = new Date(today); monday.setDate(today.getDate() - dow);
    var html = '';
    var doneCount = 0;
    for (var i = 0; i < 7; i++) {
      var d = new Date(monday); d.setDate(monday.getDate() + i);
      var key = dateKey(d);
      var done = c.days.indexOf(key) >= 0;
      if (done) doneCount++;
      var isToday = key === dateKey(today);
      html += '<div class="checkin-day' + (done ? ' done' : '') + (isToday ? ' today' : '') + '">' +
        '<div class="checkin-dot">' + (done ? '✓' : (d.getDate())) + '</div>' +
        '<div class="checkin-label">' + week[i] + '</div></div>';
    }
    host.innerHTML = html;
    var note = $('#checkinNote');
    if (note) note.innerHTML = '本周已签到 <strong>' + doneCount + ' / 7</strong> 天' +
      (doneCount >= 5 ? '，明日签到可获得 <strong>沙金勋章</strong> 提示。' : '，坚持航行可点亮勋章。');
  }
  function todayCheckin() {
    var c = loadCheckin();
    var key = dateKey(new Date());
    if (c.days.indexOf(key) < 0) { c.days.push(key); saveCheckin(c); }
    renderCheckin();
  }
  // 打开页面即算今日到访签到
  todayCheckin();

  /* ---------------- 我的航线（各题库正确率） ---------------- */
  function renderMiniRank() {
    var host = $('#miniRankList');
    if (!host) return;
    var banks = getBanks();
    if (!banks.length) {
      host.innerHTML = '<div class="mini-rank-row"><span class="mini-rank-name muted">还没有岛屿，先上传一本题库吧。</span></div>';
      return;
    }
    var jobs = banks.map(bankStats);
    Promise.all(jobs).then(function (rows) {
      rows.sort(function (a, b) {
        var ra = a.prog.total ? (a.prog.correctCount || 0) / a.prog.total : -1;
        var rb = b.prog.total ? (b.prog.correctCount || 0) / b.prog.total : -1;
        return rb - ra;
      });
      host.innerHTML = rows.slice(0, 5).map(function (r, i) {
        var pct = r.prog.total ? Math.round(100 * (r.prog.correctCount || 0) / r.prog.total) : 0;
        return '<div class="mini-rank-row"><span class="mini-rank' + (i < 3 ? ' top' : '') + '">' + (i + 1) + '</span>' +
          '<span class="mini-rank-name">' + esc(r.bank.name) + '</span>' +
          '<span class="mini-rank-score num">' + (r.prog.total ? pct + '%' : '未启程') + '</span></div>';
      }).join('');
    }).catch(function () {});
  }

  /* ---------------- 成就勋章 ---------------- */
  // 勋章定义：优先用超管在后台配置并下发的 /api/badges，无配置时用内置默认
  function badgeTest(type, th) {
    return function (s) {
      switch (type) {
        case 'accuracy': return s.accuracy >= th;
        case 'combo': return s.answered >= th;      // 成就墙无单次连对记录，按累计题数近似
        case 'answered': return s.answered >= th;
        case 'banks': return s.banks >= th;
        case 'streak': return s.streak >= th;
        case 'perfect': return !!s.perfect;
        default: return false;
      }
    };
  }
  function getBadgeDefs() {
    var cfg = (typeof window !== 'undefined' && window.badgeConfigs) || [];
    if (!cfg.length) {
      return [
        { id: 'start', icon: '🌅', name: '启航', cond: '完成第一次练习', test: function (s) { return s.answered >= 1; } },
        { id: 'hundred', icon: '💯', name: '百题斩', cond: '累计作答 100 题', test: function (s) { return s.answered >= 100; } },
        { id: 'perfect', icon: '🎯', name: '满星航程', cond: '单次答题全部正确', test: function (s) { return s.perfect; } },
        { id: 'streak7', icon: '🔥', name: '七日航海', cond: '连续签到 7 天', test: function (s) { return s.streak >= 7; } },
        { id: 'islands', icon: '🏝️', name: '岛屿收藏家', cond: '拥有 5 座岛屿（题库）', test: function (s) { return s.banks >= 5; } },
        { id: 'master', icon: '🧭', name: '海域领航员', cond: '总正确率达到 90%', test: function (s) { return s.answered >= 20 && s.accuracy >= 90; } }
      ];
    }
    return cfg.map(function (b) {
      return {
        id: b.id, icon: b.icon || '🏅', name: b.name, cond: b.cond || '',
        test: badgeTest(b.type, Number(b.threshold) || 0)
      };
    });
  }

  function collectStats() {
    var banks = getBanks();
    var jobs = banks.map(bankStats);
    return Promise.all(jobs).then(function (rows) {
      var answered = 0, correct = 0, total = 0;
      rows.forEach(function (r) {
        answered += (r.prog.answered || 0);
        correct += (r.prog.correctCount || 0);
        total += (r.prog.total || qCount(r.bank));
      });
      var c = loadCheckin();
      // 最长连击
      var streak = 0, best = 0, prev = null;
      c.days.slice().sort().forEach(function (k) {
        var d = new Date(k + 'T00:00:00');
        if (prev && (d - prev) === 86400000) streak++; else streak = 1;
        prev = d;
        if (streak > best) best = streak;
      });
      // 今日最后一段连击
      var run = 0; prev = null;
      c.days.slice().sort().forEach(function (k) {
        var d = new Date(k + 'T00:00:00');
        if (prev && (d - prev) === 86400000) run++; else run = 1;
        prev = d;
      });
      var perfect = false;
      try { perfect = localStorage.getItem('datidao_perfect') === '1'; } catch (e) {}
      return {
        answered: answered,
        correct: correct,
        accuracy: answered ? Math.round(100 * correct / answered) : 0,
        total: total,
        banks: banks.length,
        streak: Math.max(best, run),
        perfect: perfect,
        wrong: rows.reduce(function (n, r) { return n + (r.prog.wrongCount || 0); }, 0)
      };
    });
  }

  function renderBadges() {
    var wall = $('#badgeWall');
    if (!wall) return;
    collectStats().then(function (s) {
      var defs = getBadgeDefs();
      var unlocked = 0;
      wall.innerHTML = defs.map(function (b) {
        var ok = !!b.test(s);
        if (ok) unlocked++;
        return '<div class="badge-cell' + (ok ? '' : ' locked') + '">' +
          '<div class="badge-icon">' + (ok ? b.icon : '🔒') + '</div>' +
          '<div class="badge-name">' + b.name + '</div>' +
          '<div class="badge-cond">' + b.cond + '</div></div>';
      }).join('');
      var chip = $('#badgeChip');
      if (chip) chip.textContent = unlocked + ' / ' + defs.length + ' 已解锁';
      var u = $('#achieveUnlocked'); if (u) u.textContent = unlocked;
      var pct = Math.round(100 * unlocked / defs.length);
      var p = $('#achievePct'); if (p) p.textContent = pct + '%';
      var bar = $('#achieveBar'); if (bar) bar.style.width = pct + '%';
      var next = defs.filter(function (b) { return !b.test(s); })[0];
      var n = $('#achieveNext');
      if (n) n.innerHTML = next ? '下一枚：<strong>' + next.name + '</strong> · ' + next.cond + '。' : '全部勋章已点亮，了不起的航海家！';

      // 我的四宫格
      var favCount = 0;
      try { favCount = ((G('favSet') ? G('favSet').size : 0)); } catch (e) {}
      var pa = $('#pstatAnswered'); if (pa) pa.textContent = s.answered;
      var pac = $('#pstatAccuracy'); if (pac) pac.textContent = s.accuracy + '%';
      var pw = $('#pstatWrong'); if (pw) pw.textContent = s.wrong;
      var pf = $('#pstatFav'); if (pf) pf.textContent = favCount;
      var lb = $('#userLevelBar');
      if (lb) lb.style.width = Math.min(100, Math.round(100 * s.answered / 200)) + '%';
    }).catch(function () {});
  }

  /* ---------------- 全站公告栏（首页） ---------------- */
  var NOTICE_CLOSED_KEY = 'datidao_notice_closed';
  function noticeClosedIds() {
    try {
      var v = JSON.parse(localStorage.getItem(NOTICE_CLOSED_KEY));
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function closeNotice(id) {
    var ids = noticeClosedIds();
    if (ids.indexOf(id) < 0) ids.push(id);
    try { localStorage.setItem(NOTICE_CLOSED_KEY, JSON.stringify(ids)); } catch (e) {}
  }
  function renderNotice() {
    var bar = $('#homeNotice');
    if (!bar) return;
    api('/api/announcements').then(function (r) {
      var closed = noticeClosedIds();
      var list = (r.announcements || []).filter(function (a) { return closed.indexOf(a.id) < 0; });
      if (!list.length) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
      bar.innerHTML = list.map(function (a) {
        return '<div class="notice-item' + (a.pinned ? ' pinned' : '') + '" data-id="' + esc(a.id) + '">' +
          '<span class="notice-icon">' + (a.pinned ? '📢' : 'ℹ️') + '</span>' +
          '<span class="notice-text">' + esc(a.text) + '</span>' +
          '<button type="button" class="notice-close" aria-label="关闭公告">×</button>' +
          '</div>';
      }).join('');
      bar.classList.remove('hidden');
      bar.querySelectorAll('.notice-close').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var item = btn.closest('.notice-item');
          if (!item) return;
          closeNotice(item.dataset.id);
          item.remove();
          if (!bar.querySelector('.notice-item')) bar.classList.add('hidden');
        });
      });
    }).catch(function () { bar.classList.add('hidden'); });
  }

  /* ---------------- 首页 ---------------- */
  function refreshHome() {
    renderNotice();
    var banks = getBanks();
    var totalQ = banks.reduce(function (n, b) { return n + (b.count || (b.questions || []).length); }, 0);
    var sq = $('#heroStatQ'); if (sq) sq.textContent = totalQ;
    var sb = $('#heroStatB'); if (sb) sb.textContent = banks.length;

    // 完成率与继续练习
    var jobs = banks.map(bankStats);
    Promise.all(jobs).then(function (rows) {
      var answered = 0, total = 0;
      rows.forEach(function (r) {
        answered += (r.prog.answered || 0);
        total += (r.prog.total || 0);
      });
      var rate = total ? Math.round(100 * answered / total) : 0;
      var sr = $('#heroStatR'); if (sr) sr.textContent = rate + '%';

      // 最近有进度的题库 → 继续航行
      var resume = rows.filter(function (r) { return (r.prog.answered || 0) > 0 && !r.prog.done; })
        .sort(function (a, b) { return (b.prog.answered || 0) - (a.prog.answered || 0); })[0];
      var rt = $('#resumeTitle'), rs = $('#resumeSub');
      if (resume) {
        if (rt) rt.textContent = '继续《' + resume.bank.name + '》的航行';
        if (rs) rs.textContent = '已完成 ' + resume.prog.answered + ' / ' + resume.prog.total + ' 题，进度自动保存。';
        $('#resumeBar').dataset.bankId = resume.bank.id;
      } else {
        if (rt) rt.textContent = '准备开始今天的航行？';
        if (rs) rs.textContent = '选择岛屿，随时开始';
        $('#resumeBar').dataset.bankId = banks[0] ? banks[0].id : '';
      }
      renderMiniRank();
      renderBadges();
    }).catch(function () {});

    // 分类岛屿卡（真实标签）
    var grid = $('#topicGrid');
    if (grid) {
      var tagMap = {};
      banks.forEach(function (b) {
        var tags = (b.tags && b.tags.length) ? b.tags : ['未分类'];
        tags.forEach(function (t) {
          if (!tagMap[t]) tagMap[t] = { name: t, count: 0, q: 0 };
          tagMap[t].count++;
          tagMap[t].q += qCount(b);
        });
      });
      var keys = Object.keys(tagMap);
      grid.innerHTML = keys.length ? keys.map(function (t, i) {
        var icons = ['🌊', '📚', '🔬', '🏛️', '🧠', '🌏', '⚙️', '🎨'];
        return '<button type="button" class="topic-card" data-tag="' + esc(t) + '">' +
          '<div class="tc-ico">' + icons[i % icons.length] + '</div>' +
          '<div class="tc-name">' + esc(t) + '</div>' +
          '<div class="tc-sub">' + tagMap[t].count + ' 座岛屿 · ' + tagMap[t].q + ' 题</div></button>';
      }).join('') : '<div class="hint">上传题库后，这里会出现分类岛屿。</div>';
      $$('#topicGrid .topic-card').forEach(function (card) {
        card.addEventListener('click', function () {
          showView('map');
          var tag = card.dataset.tag;
          try {
            try { bankListTag = tag; } catch (e) { window.bankListTag = tag; }
            if (typeof window.renderBankFilter === 'function') window.renderBankFilter();
            if (typeof window.renderBankList === 'function') window.renderBankList();
          } catch (e) {}
        });
      });
    }

    // 真题预览：从服务端随机抽一道真题（/api/preview/random）
    api('/api/preview/random').then(function (data) {
      if (!data || !data.question) return;
      var q = data.question;
      var typeMap = { single: '单选题', multiple: '多选题', judge: '判断题', fill: '填空题' };
      var hpNo = $('#hpNo'); if (hpNo) hpNo.textContent = '第 ' + (data.qIndex + 1) + ' 题';
      var hpMeta = $('#hpMeta');
      if (hpMeta) {
        hpMeta.textContent = typeMap[q.type] || '题目';
        hpMeta.className = 'hp-meta tag t-' + (q.type || 'single');
      }
      var hpQ = $('#hpQ'); if (hpQ) hpQ.textContent = q.question || '';
      var hpOpts = $('#hpOpts');
      if (hpOpts) hpOpts.innerHTML = (q.options || []).slice(0, 3).map(function (o, i) {
        return '<div class="hp-opt">' + 'ABCD'[i] + '. ' + esc(o) + '</div>';
      }).join('') || (q.type === 'fill' ? '<div class="hp-opt">（填空题 · 请填写答案）</div>' : '');
      var hpCount = $('#hpCount');
      if (hpCount) hpCount.textContent = (data.qIndex + 1) + ' / ' + data.totalInBank;
      var hpFoot = $('#hpFoot');
      if (hpFoot) hpFoot.textContent = '来自《' + data.bankName + '》 · 每次刷新随机换一题';
      var hpBar = $('#hpBar');
      if (hpBar) hpBar.style.width = Math.round(100 * (data.qIndex + 1) / data.totalInBank) + '%';
      // 统计兜底：接口返回真实题量与岛屿数
      if (data.totalQ != null) {
        var sq2 = $('#heroStatQ'); if (sq2 && !banks.length) sq2.textContent = data.totalQ;
        var sb2 = $('#heroStatB'); if (sb2 && !banks.length) sb2.textContent = data.bankCount;
      }
    }).catch(function () {});

    renderCheckin();
  }

  /* ---------------- 岛屿地图 ---------------- */
  var selectedBankId = null;
  // 岛屿图标：几何居中的实心 SVG（替代原文本符号 ★/▶/○，避免基线偏移与笔画过细）
  var NODE_ICON = {
    done: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>',
    now: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5l12 7-12 7z"/></svg>',
    idle: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.6" fill="currentColor"/></svg>'
  };
  function renderMap() {
    var canvas = $('#mapCanvas');
    if (!canvas) return;
    var banks = getBanks();
    var chip = $('#bankCountChip');
    if (chip) chip.textContent = banks.length + ' 座岛屿';
    if (!banks.length) {
      canvas.innerHTML = '<div class="empty-state"><p>海域还很安静——上传第一本题库，点亮你的岛屿。</p></div>';
      return;
    }
    var jobs = banks.map(bankStats);
    Promise.all(jobs).then(function (rows) {
      canvas.innerHTML = rows.map(function (r) {
        var p = r.prog;
        var pct = p.total ? Math.round(100 * (p.answered || 0) / p.total) : 0;
        var state = (p.total && (p.answered || 0) >= p.total) ? 'done' : ((p.answered || 0) > 0 ? 'now' : '');
        return '<div class="map-node node ' + state + (r.bank.id === selectedBankId ? ' selected' : '') + '" data-id="' + esc(r.bank.id) + '">' +
          '<button type="button" class="node-btn">' +
          '<span class="node-dot">' + (NODE_ICON[state] || NODE_ICON.idle) + '</span>' +
          '<span class="node-text"><span class="node-label">' + esc(r.bank.name) + '</span>' +
          '<span class="node-sub">' + (p.total ? pct + '% · ' + (p.answered || 0) + '/' + p.total : qCount(r.bank) + ' 题') + '</span></span>' +
          '</button></div>';
      }).join('');
      $$('#mapCanvas .map-node').forEach(function (node) {
        node.addEventListener('click', function () {
          selectedBankId = node.dataset.id;
          renderMap();
          renderIslandDetail(selectedBankId);
        });
      });
      if (!selectedBankId && rows[0]) { selectedBankId = rows[0].bank.id; renderIslandDetail(selectedBankId); }
      else if (selectedBankId) renderIslandDetail(selectedBankId);
    }).catch(function () {});
  }

  function renderIslandDetail(id) {
    var banks = getBanks();
    var bank = banks.filter(function (b) { return b.id === id; })[0];
    if (!bank) return;
    bankStats(bank).then(function (r) {
      var p = r.prog;
      var total = p.total || qCount(bank);
      var pct = total ? Math.round(100 * (p.answered || 0) / total) : 0;
      var acc = (p.answered || 0) ? Math.round(100 * (p.correctCount || 0) / p.answered) : 0;
      var t = $('#detailTitle'); if (t) t.textContent = bank.name;
      var badge = $('#detailBadge');
      if (badge) badge.textContent = (p.answered || 0) >= total && total ? '已掌握' : ((p.answered || 0) ? '航行中 ' + pct + '%' : '未启程');
      var meta = $('#detailMeta');
      if (meta) meta.innerHTML = '<span>题量 ' + total + '</span><span>进度 ' + (p.answered || 0) + '/' + total + '</span><span>正确率 ' + acc + '%</span>';
      var desc = $('#detailDesc');
      if (desc) desc.textContent = (bank.tags && bank.tags.length ? '标签：' + bank.tags.join(' / ') + '。' : '') +
        (bank.shared ? ' 已共享给所有账号。' : ' 私有岛屿，仅自己可见。');
    }).catch(function () {});
  }

  // 详情卡按钮
  var btnDetailStart = $('#btnDetailStart');
  if (btnDetailStart) btnDetailStart.addEventListener('click', function () {
    if (!selectedBankId) { showView('map'); return; }
    showView('practice');
    var sel = $('#practiceBank');
    if (sel) {
      sel.value = selectedBankId;
      try { if (typeof window.syncPickerFromSelect === 'function') window.syncPickerFromSelect('practiceBank'); } catch (e) {}
    }
    var start = $('#btnStart');
    if (start) start.click();
  });
  var btnDetailExam = $('#btnDetailExam');
  if (btnDetailExam) btnDetailExam.addEventListener('click', function () {
    if (!selectedBankId) { showView('map'); return; }
    showView('exam');
    var sel = $('#examBank');
    if (sel) {
      sel.value = selectedBankId;
      try { if (typeof window.syncPickerFromSelect === 'function') window.syncPickerFromSelect('examBank'); } catch (e) {}
    }
  });

  /* ---------------- 每日挑战 ---------------- */
  function renderDaily() {
    var c = loadCheckin();
    var run = 0, prev = null;
    c.days.slice().sort().forEach(function (k) {
      var d = new Date(k + 'T00:00:00');
      if (prev && (d - prev) === 86400000) run++; else run = 1;
      prev = d;
    });
    var chip = $('#dailyStreakChip');
    if (chip) chip.textContent = '🔥 ' + run + ' 天';

    // 7 日日历
    var cal = $('#dailyCalendar');
    if (cal) {
      var today = new Date();
      var dow = (today.getDay() + 6) % 7;
      var monday = new Date(today); monday.setDate(today.getDate() - dow);
      var week = ['一', '二', '三', '四', '五', '六', '日'];
      var html = '';
      for (var i = 0; i < 7; i++) {
        var d = new Date(monday); d.setDate(monday.getDate() + i);
        var key = dateKey(d);
        var done = c.days.indexOf(key) >= 0;
        var isToday = key === dateKey(today);
        html += '<div class="cal-day' + (done ? ' done' : '') + (isToday ? ' today' : '') + '">' +
          '<div class="cal-dot">' + d.getDate() + '</div><div class="cal-label">' + week[i] + '</div></div>';
      }
      cal.innerHTML = html;
    }

    // 倒计时
    var clock = $('#dailyClock');
    if (clock) {
      var now = new Date();
      var end = new Date(now); end.setHours(23, 59, 59, 999);
      var diff = Math.max(0, Math.floor((end - now) / 1000));
      var h = Math.floor(diff / 3600), m = Math.floor(diff % 3600 / 60), s = diff % 60;
      clock.textContent = '今日剩余时间 ' + pad(h) + ':' + pad(m) + ':' + pad(s) + ' · 每日 10 题';
    }

    var banks = getBanks();
    var chip2 = $('#dailyCountChip');
    if (chip2) chip2.textContent = '今日 ' + Math.min(10, banks.reduce(function (n, b) { return n + qCount(b); }, 0) || 10) + ' 题';
  }
  var btnDailyStart = $('#btnDailyStart');
  if (btnDailyStart) btnDailyStart.addEventListener('click', function () {
    var banks = getBanks();
    if (!banks.length) { showView('map'); return; }
    // 随机挑一座岛屿开始今日航行
    var pick = banks[Math.floor(Math.random() * banks.length)];
    todayCheckin();
    showView('practice');
    var sel = $('#practiceBank');
    if (sel) {
      sel.value = pick.id;
      try { if (typeof window.syncPickerFromSelect === 'function') window.syncPickerFromSelect('practiceBank'); } catch (e) {}
    }
    var sh = $('#shuffle'); if (sh) sh.checked = true;
    var start = $('#btnStart'); if (start) start.click();
  });
  var btnDailyReview = $('#btnDailyReview');
  if (btnDailyReview) btnDailyReview.addEventListener('click', function () { showView('wrong'); });

  /* ---------------- 航海榜单（纯数据展示） ---------------- */
  var lbTab = 'bank';
  function renderLeaderboard() {
    var body = $('#lbBody');
    if (!body) return;
    var banks = getBanks();
    // 考试排行：展示模拟考试数据（近 20 次成绩，按得分排名，纯展示）
    if (lbTab === 'exam') {
      var recs = loadExamRecs();
      if (!recs.length) {
        body.innerHTML = '<div class="empty-state"><p>还没有模拟考试成绩。完成一次模拟考试，这里会按得分排出名次。</p></div>';
        return;
      }
      var ranked = recs.slice().sort(function (a, b) {
        return (b.score - a.score) || String(b.date).localeCompare(String(a.date));
      });
      body.innerHTML = '<div class="lb-row lb-head"><span>排名</span><span>试卷</span><span class="col-accuracy">正确率</span><span>得分</span><span class="col-trend">时间</span><span></span></div>' +
        ranked.map(function (r, i) {
          var medal = i === 0 ? '🥇' : (i === 1 ? '🥈' : (i === 2 ? '🥉' : ''));
          return '<div class="lb-row lb-data">' +
            '<div class="lb-rank">' + (medal ? '<span class="rank-medal">' + medal + '</span>' : '<span class="num-rank">' + (i + 1) + '</span>') + '</div>' +
            '<div class="lb-user"><div><div class="lb-user-name">' + esc(r.name) + '</div>' +
            '<div class="lb-user-sub">答对 ' + (r.correct | 0) + ' / ' + (r.total | 0) + '</div></div></div>' +
            '<div class="lb-num col-accuracy">' + (r.score | 0) + '%</div>' +
            '<div class="lb-num">' + (r.score | 0) + '</div>' +
            '<div class="lb-trend col-trend">' + esc(r.date) + '</div><span></span></div>';
        }).join('');
      return;
    }
    if (lbTab === 'recent') {
      var rows = banks.map(function (b) { return b; });
      if (!rows.length) { body.innerHTML = '<div class="empty-state"><p>暂无练习记录。</p></div>'; return; }
      body.innerHTML = '<div class="lb-row lb-head"><span>排名</span><span>岛屿</span><span class="col-accuracy">已答题</span><span>正确率</span><span class="col-trend">状态</span><span></span></div>' +
        rows.map(function (b, i) {
          return '<div class="lb-row lb-data">' +
            '<div class="lb-rank"><span class="num-rank">' + (i + 1) + '</span></div>' +
            '<div class="lb-user"><div><div class="lb-user-name">' + esc(b.name) + '</div>' +
            '<div class="lb-user-sub">' + ((b.tags || []).join(' / ') || '未分类') + '</div></div></div>' +
            '<div class="lb-num col-accuracy">' + qCount(b) + ' 题</div>' +
            '<div class="lb-num">—</div><div class="lb-trend col-trend">可继续</div><span></span></div>';
        }).join('');
      return;
    }
    // 岛屿排行（真实进度，纯展示）
    var jobs = banks.map(bankStats);
    Promise.all(jobs).then(function (rs) {
      rs = rs.map(function (r) {
        var p = r.prog;
        var total = p.total || qCount(r.bank);
        var answered = p.answered || 0;
        var acc = answered ? Math.round(100 * (p.correctCount || 0) / answered) : 0;
        return { id: r.bank.id, name: r.bank.name, total: total, answered: answered, acc: acc };
      });
      rs.sort(function (a, b) { return b.acc - a.acc || b.answered - a.answered; });
      if (!rs.length) {
        body.innerHTML = '<div class="empty-state"><p>海域空空如也，上传题库后这里会出现你的航线成绩。</p></div>';
        return;
      }
      body.innerHTML = '<div class="lb-row lb-head"><span>排名</span><span>岛屿</span><span class="col-accuracy">答题数</span><span>正确率</span><span class="col-trend">进度</span><span></span></div>' +
        rs.map(function (r, i) {
          var medal = i === 0 ? '🥇' : (i === 1 ? '🥈' : (i === 2 ? '🥉' : ''));
          return '<div class="lb-row lb-data' + (i === 0 ? ' lb-me' : '') + '">' +
            '<div class="lb-rank">' + (medal ? '<span class="rank-medal">' + medal + '</span>' : '<span class="num-rank">' + (i + 1) + '</span>') + '</div>' +
            '<div class="lb-user"><div><div class="lb-user-name">' + esc(r.name) + (i === 0 ? '<span class="lb-me-tag">领航</span>' : '') + '</div>' +
            '<div class="lb-user-sub">' + r.answered + ' / ' + r.total + ' 题</div></div></div>' +
            '<div class="lb-num col-accuracy">' + r.answered + '</div>' +
            '<div class="lb-num">' + r.acc + '%</div>' +
            '<div class="lb-trend ' + (r.acc >= 80 ? 'up' : '') + ' col-trend">' + (r.answered >= r.total && r.total ? '已掌握' : '航行中') + '</div><span></span></div>';
        }).join('');
    }).catch(function () {});
  }
  if ($('#lbTabs')) {
    $$('#lbTabs .lb-tab').forEach(function (b) {
      b.addEventListener('click', function () {
        lbTab = b.dataset.lb;
        $$('#lbTabs .lb-tab').forEach(function (x) { x.classList.toggle('is-active', x === b); });
        renderLeaderboard();
      });
    });
  }

  /* ---------------- 快捷入口 / 首页按钮 ---------------- */
  $$('[data-quick]').forEach(function (el) {
    el.addEventListener('click', function () {
      var q = el.dataset.quick;
      if (q === 'daily') showView('daily');
      else if (q === 'map') showView('map');
      else if (q === 'leaderboard') showView('leaderboard');
      else if (q === 'profile') showView('profile');
      else if (q === 'scores') {
        showView('scores');
      }
      else showView(q);
      if (q === 'wrong' || q === 'fav') todayCheckin();
    });
  });

  var btnHeroStart = $('#btnHeroStart');
  if (btnHeroStart) btnHeroStart.addEventListener('click', function () {
    var rid = $('#resumeBar') && $('#resumeBar').dataset.bankId;
    showView('practice');
    if (rid) {
      var sel = $('#practiceBank');
      if (sel) {
        sel.value = rid;
        try { if (typeof window.syncPickerFromSelect === 'function') window.syncPickerFromSelect('practiceBank'); } catch (e) {}
      }
    }
    var start = $('#btnStart');
    if (start) start.click();
  });
  var btnHeroBrowse = $('#btnHeroBrowse');
  if (btnHeroBrowse) btnHeroBrowse.addEventListener('click', function () { showView('map'); });

  var btnResume = $('#btnResume');
  if (btnResume) btnResume.addEventListener('click', function () { if (btnHeroStart) btnHeroStart.click(); });
  var btnResumeSwitch = $('#btnResumeSwitch');
  if (btnResumeSwitch) btnResumeSwitch.addEventListener('click', function () { showView('map'); });

  var btnTopStart = $('#btnTopStart');
  if (btnTopStart) btnTopStart.addEventListener('click', function () { if (btnHeroStart) btnHeroStart.click(); });
  // 「我的」入口：原 btnTopUser 功能已并入 开始答题 右侧的头像
  var tbAvatarBtn = $('#tbAvatar');
  if (tbAvatarBtn) {
    tbAvatarBtn.addEventListener('click', function () { showView('profile'); });
    tbAvatarBtn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showView('profile'); }
    });
  }

  var btnOpenDisp = $('#btnOpenDisp');
  if (btnOpenDisp) btnOpenDisp.addEventListener('click', function () {
    var p = $('#dispPanel'); if (p) p.classList.remove('hidden');
  });
  var btnGoAdmin2 = $('#btnGoAdmin2');
  if (btnGoAdmin2) btnGoAdmin2.addEventListener('click', function () {
    var b = $('#btnGoAdmin');
    if (b && !b.classList.contains('hidden')) b.click();
    else showView('profile');
  });

  /* ---------------- 试题搜索（/api/search + 检索界面） ---------------- */
  var tbSearch = $('#tbSearch');
  var tbPanel = $('#tbSearchPanel');
  var searchTimer = null;
  var searchKw = '';          // 当前检索关键词
  var searchTypeFilter = '';  // 检索页题型筛选
  var searchLastHits = [];    // 最近一次命中（供检索页渲染/筛选）

  function hideSearchPanel() {
    if (tbPanel) { tbPanel.hidden = true; tbPanel.innerHTML = ''; }
  }

  function typeTag(t) {
    var typeMap = { single: '单选', multiple: '多选', judge: '判断', fill: '填空' };
    var clsMap = { single: 't-single', multiple: 't-multiple', judge: 't-judge', fill: 't-fill' };
    return '<span class="tag ' + (clsMap[t] || '') + '">' + (typeMap[t] || '题目') + '</span>';
  }

  function jumpToQuestion(bankId, qi) {
    hideSearchPanel();
    showView('practice');
    var sel = $('#practiceBank');
    if (sel) {
      sel.value = bankId;
      try { if (typeof window.syncPickerFromSelect === 'function') window.syncPickerFromSelect('practiceBank'); } catch (e) {}
    }
    var start = $('#btnStart');
    if (start) {
      start.click();
      setTimeout(function () {
        try { if (typeof G('goToQuestion') === 'function') G('goToQuestion')(qi + 1); } catch (e) {}
      }, 150);
    }
  }

  // 顶栏下拉：前 5 条 + 查看全部
  function searchQuestions(kw) {
    kw = (kw || '').trim();
    if (!kw || !tbPanel) { hideSearchPanel(); return; }
    searchKw = kw;
    api('/api/search?q=' + encodeURIComponent(kw)).then(function (data) {
      var hits = (data && data.matches) || [];
      searchLastHits = hits;
      var html = '';
      if (!hits.length) {
        html = '<div class="tsp-empty">没有找到匹配「' + esc(kw) + '」的题目<br />试试题干关键词或选项内容</div>';
      } else {
        html = hits.slice(0, 5).map(function (h) {
          var qtext = h.question || '';
          if (qtext.length > 48) qtext = qtext.slice(0, 48) + '…';
          return '<button type="button" class="tsp-item" data-bank="' + esc(h.bankId) + '" data-qi="' + h.qIndex + '">' +
            '<div class="tsp-q">' + esc(qtext) + '</div>' +
            '<div class="tsp-meta">' + typeTag(h.type) + '<span>《' + esc(h.bankName) + '》</span><span>第 ' + (h.qIndex + 1) + ' 题</span></div></button>';
        }).join('');
        html += '<button type="button" class="tsp-all" id="tspAll">查看全部 ' + hits.length + ' 条结果 →</button>';
      }
      tbPanel.innerHTML = html;
      tbPanel.hidden = false;
      $$('#tbSearchPanel .tsp-item').forEach(function (item) {
        item.addEventListener('click', function () {
          jumpToQuestion(item.dataset.bank, parseInt(item.dataset.qi, 10) || 0);
        });
      });
      var all = $('#tspAll');
      if (all) all.addEventListener('click', function () {
        hideSearchPanel();
        searchKw = kw;
        var input = $('#searchPageInput');
        if (input) input.value = kw;
        showView('search');
      });
    }).catch(function () {
      if (tbPanel) {
        tbPanel.innerHTML = '<div class="tsp-empty">搜索失败，请稍后重试</div>';
        tbPanel.hidden = false;
      }
    });
  }

  /* ---------------- 检索界面（view-search） ---------------- */
  function renderSearchPage() {
    var input = $('#searchPageInput');
    if (input && searchKw && input.value !== searchKw) input.value = searchKw;
    if (!searchKw) {
      var sum = $('#searchSummary');
      if (sum) sum.textContent = '输入关键词开始检索';
      var box = $('#searchResults');
      if (box) box.innerHTML = '<div class="empty-state"><p>支持按题干、选项、答案搜索全部岛屿中的题目。</p></div>';
      return;
    }
    renderSearchResults();
  }

  function renderSearchResults() {
    var sum = $('#searchSummary');
    var box = $('#searchResults');
    if (!box) return;
    if (sum) sum.textContent = '检索中…';
    api('/api/search?q=' + encodeURIComponent(searchKw)).then(function (data) {
      var hits = (data && data.matches) || [];
      searchLastHits = hits;
      var filtered = searchTypeFilter ? hits.filter(function (h) { return h.type === searchTypeFilter; }) : hits;
      if (sum) {
        sum.innerHTML = '找到 <strong>' + filtered.length + '</strong> 条结果' +
          (searchTypeFilter ? '（' + { single: '单选', multiple: '多选', judge: '判断', fill: '填空' }[searchTypeFilter] + '）' : '') +
          ' · 来自 ' + data.bankCount + ' 座岛屿共 ' + data.totalQ + ' 道题';
      }
      if (!filtered.length) {
        box.innerHTML = '<div class="empty-state"><p>没有找到匹配「' + esc(searchKw) + '」的题目<br />换个关键词试试，或点上方题型筛选切换。</p></div>';
        return;
      }
      box.innerHTML = filtered.map(function (h) {
        var qtext = h.question || '';
        var opts = (h.options || []).map(function (o, i) {
          return '<div class="sr-opt">' + 'ABCD'[i] + '. ' + esc(o) + '</div>';
        }).join('');
        return '<div class="sr-card">' +
          '<div class="sr-head">' + typeTag(h.type) +
          '<span class="sr-bank">《' + esc(h.bankName) + '》 · 第 ' + (h.qIndex + 1) + ' 题</span>' +
          '<span class="spacer"></span>' +
          '<button type="button" class="primary btn-sm sr-go" data-bank="' + esc(h.bankId) + '" data-qi="' + h.qIndex + '">去练习 →</button></div>' +
          '<div class="sr-q">' + esc(qtext) + '</div>' +
          (opts ? '<div class="sr-opts">' + opts + '</div>' : '') +
          '</div>';
      }).join('');
      $$('#searchResults .sr-go').forEach(function (btn) {
        btn.addEventListener('click', function () {
          jumpToQuestion(btn.dataset.bank, parseInt(btn.dataset.qi, 10) || 0);
        });
      });
    }).catch(function () {
      if (sum) sum.textContent = '搜索失败，请稍后重试';
    });
  }

  // 检索页交互
  var searchPageBtn = $('#searchPageBtn');
  if (searchPageBtn) searchPageBtn.addEventListener('click', function () {
    var input = $('#searchPageInput');
    searchKw = (input && input.value || '').trim();
    renderSearchResults();
  });
  var searchPageInput = $('#searchPageInput');
  if (searchPageInput) searchPageInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      searchKw = searchPageInput.value.trim();
      renderSearchResults();
    }
  });
  $$('#searchTypeFilters .tag-chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      searchTypeFilter = chip.dataset.stype || '';
      $$('#searchTypeFilters .tag-chip').forEach(function (c) { c.classList.toggle('on', c === chip); });
      if (searchKw) renderSearchResults();
    });
  });

  if (tbSearch) {
    tbSearch.addEventListener('input', function () {
      clearTimeout(searchTimer);
      var kw = tbSearch.value.trim();
      searchTimer = setTimeout(function () {
        if (!kw) { hideSearchPanel(); return; }
        searchQuestions(kw);
      }, 220);
    });
    tbSearch.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(searchTimer);
        var kw = tbSearch.value.trim();
        if (!kw) return;
        // Enter 直达检索界面
        hideSearchPanel();
        searchKw = kw;
        var input = $('#searchPageInput');
        if (input) input.value = kw;
        showView('search');
      } else if (e.key === 'Escape') {
        hideSearchPanel();
        tbSearch.blur();
      }
    });
    document.addEventListener('click', function (e) {
      if (tbPanel && !tbPanel.hidden && !e.target.closest('.tb-search')) hideSearchPanel();
    });
  }

  /* ---------------- 主题同步（night ↔ data-theme） ---------------- */
  function syncThemeAttr() {
    var dark = document.body.classList.contains('night');
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }
  var nightChk = $('#nightChk');
  if (nightChk) nightChk.addEventListener('change', function () { setTimeout(syncThemeAttr, 0); });
  syncThemeAttr();
  // 兜底：监听 body class 变化
  try {
    new MutationObserver(syncThemeAttr).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  } catch (e) {}

  /* ---------------- 包装 app.js 全局函数（真实数据联动） ---------------- */
  function wrapGlobals() {
    try {
      var origRender = window.renderQuestion;
      if (typeof origRender === 'function') {
        window.renderQuestion = function () {
          var r = origRender.apply(this, arguments);
          try { syncAnswered(); renderAnswerCard(); } catch (e) {}
          return r;
        };
      }
    } catch (e) {}

    try {
      var origLoad = window.loadBanks;
      if (typeof origLoad === 'function') {
        window.loadBanks = function () {
          var r = origLoad.apply(this, arguments);
          setTimeout(function () {
            try { refreshHome(); renderMap(); renderBadges(); } catch (e) {}
          }, 60);
          return r;
        };
      }
    } catch (e) {}

    try {
      var origUser = window.applyUser;
      if (typeof origUser === 'function') {
        window.applyUser = function () {
          var r = origUser.apply(this, arguments);
          try { updateTopUser(); } catch (e) {}
          return r;
        };
      }
    } catch (e) {}

    try {
      var origShowAnswer = window.renderQuestion;
    } catch (e) {}
  }

  /* ---------------- 答题卡（沿用 answeredIds · 100 题/页 · 手机悬浮） ---------------- */
  var answeredSet = {};
  var AC_PAGE_SIZE = 100;
  var acPage = 0;
  var acLastCur = -1;   // 上次自动跟随的题目下标（仅当前题变化时才自动翻页）
  var acBankId = null;  // 当前答题卡所属题库（换库时重置分页）

  function syncAnswered() {
    var bankSel = $('#practiceBank');
    var id = bankSel && bankSel.value;
    if (!id) return;
    api('/api/progress/' + id).then(function (p) {
      answeredSet = {};
      (p.answeredIds || []).forEach(function (qid) { answeredSet[qid] = true; });
      renderAnswerCard();
    }).catch(function () {});
  }

  function renderAnswerCard() {
    var grid = $('#acGrid');
    if (!grid) return;
    var bankSel = $('#practiceBank');
    var banks = getBanks();
    var bank = banks.filter(function (b) { return bankSel && b.id === bankSel.value; })[0];
    if (!bank) return;
    var order = null;
    try { order = G('currentOrder'); } catch (e) {}
    var qs = (bank.questions || []);
    var ids = order && order.length ? order : qs.map(function (q) { return q.id; });
    var cur = (typeof G('currentIdx') === 'number') ? G('currentIdx') : -1;
    var done = 0;
    ids.forEach(function (qid) { if (answeredSet[qid]) done++; });

    // 100 题/页 分页：换题库时重置；仅当前题变化时自动翻到所在页（手动翻页不被拉回）
    var pageCount = Math.max(1, Math.ceil(ids.length / AC_PAGE_SIZE));
    var bankId = bank.id;
    if (bankId !== acBankId) {
      acBankId = bankId;
      acPage = 0;
      acLastCur = -1;
    }
    if (cur >= 0 && cur !== acLastCur) {
      acLastCur = cur;
      acPage = Math.floor(cur / AC_PAGE_SIZE);
    }
    if (acPage > pageCount - 1) acPage = pageCount - 1;
    var start = acPage * AC_PAGE_SIZE;
    var pageIds = ids.slice(start, start + AC_PAGE_SIZE);

    grid.innerHTML = pageIds.map(function (qid, i) {
      var gi = start + i;
      var ok = answeredSet[qid];
      return '<button type="button" class="ac-num' + (ok ? ' done' : '') + (gi === cur ? ' cur' : '') + '" data-i="' + gi + '">' + (gi + 1) + '</button>';
    }).join('');

    // 分页控件
    var pager = $('#acPager');
    if (pager) {
      if (ids.length > AC_PAGE_SIZE) {
        pager.hidden = false;
        var info = $('#acPageInfo');
        if (info) info.textContent = (acPage + 1) + ' / ' + pageCount + ' 页';
        var prev = $('#acPrevPage'), next = $('#acNextPage');
        if (prev) prev.disabled = acPage <= 0;
        if (next) next.disabled = acPage >= pageCount - 1;
      } else {
        pager.hidden = true;
      }
    }

    var bar = $('#acProgress');
    if (bar) bar.style.width = (ids.length ? Math.round(100 * done / ids.length) : 0) + '%';
    var sub = $('#acSub');
    if (sub) sub.textContent = bank.name + ' · 已答 ' + done + ' / ' + ids.length;
    var empty = $('#acEmpty');
    if (empty) empty.classList.toggle('hidden', ids.length > 0);
    $$('#acGrid .ac-num').forEach(function (btn) {
      btn.addEventListener('click', function () {
        try {
          if (typeof G('goToQuestion') === 'function') G('goToQuestion')(parseInt(btn.dataset.i, 10) + 1);
        } catch (e) {}
      });
    });
    syncFloatBtn(ids.length, done);
  }

  // 分页按钮
  var acPrev = $('#acPrevPage');
  if (acPrev) acPrev.addEventListener('click', function () {
    if (acPage > 0) { acPage--; renderAnswerCard(); }
  });
  var acNext = $('#acNextPage');
  if (acNext) acNext.addEventListener('click', function () {
    acPage++; renderAnswerCard();
  });

  /* ------- 手机端答题卡悬浮窗 ------- */
  var acFloat = $('#acFloatBtn');
  var acCard = $('#answerCard');
  function syncFloatBtn(total, done) {
    if (!acFloat) return;
    var practiceActive = $('#tab-practice') && $('#tab-practice').classList.contains('active');
    acFloat.hidden = !(practiceActive && total > 0);
    if (total > 0) {
      acFloat.innerHTML = '答题卡<span class="ac-float-dot">' + done + '/' + total + '</span>';
    }
  }
  if (acFloat) acFloat.addEventListener('click', function () {
    if (acCard) acCard.classList.toggle('ac-open');
  });
  var acClose = $('#acClose');
  if (acClose) acClose.addEventListener('click', function () {
    if (acCard) acCard.classList.remove('ac-open');
  });

  // 监听练习面板显示/隐藏，同步悬浮按钮
  try {
    var practicePanel = $('#tab-practice');
    if (practicePanel) {
      new MutationObserver(function () {
        var grid = $('#acGrid');
        var total = grid ? grid.children.length : 0;
        var bankSel = $('#practiceBank');
        var banks = getBanks();
        var bank = banks.filter(function (b) { return bankSel && b.id === bankSel.value; })[0];
        var ids = bank ? qCount(bank) : 0;
        syncFloatBtn(ids || total, 0);
        if (!practicePanel.classList.contains('active') && acCard) acCard.classList.remove('ac-open');
      }).observe(practicePanel, { attributes: true, attributeFilter: ['class'] });
    }
  } catch (e) {}

  /* ---------------- 顶部用户 ---------------- */
  function updateTopUser() {
    var name = '';
    try {
      var u = G('currentUser');
      if (u) name = u.displayName || u.username || '';
    } catch (e) {}
    if (!name) {
      var n = $('#userAccountName');
      if (n) name = n.textContent || '';
    }
    var initial = (name || '岛').trim().charAt(0).toUpperCase();
    var av = $('#tbAvatar'); if (av) av.textContent = initial;
    var ma = $('#mAvatar'); if (ma) ma.textContent = initial;
    var big = $('#userAvatarBig'); if (big) big.textContent = initial;
  }

  /* ---------------- 考试成绩记录（近 20 次） ---------------- */
  var EXAM_REC_KEY = 'datidao_exams';
  var EXAM_REC_MAX = 20;

  function loadExamRecs() {
    try { return JSON.parse(localStorage.getItem(EXAM_REC_KEY) || '[]'); } catch (e) { return []; }
  }

  // 写入一条模拟成绩（exam.js 交卷后直接调用；也兼容旧的 DOM 观察兜底）
  function recordExam(data) {
    var rec;
    if (data && typeof data === 'object') {
      rec = {
        name: data.name || '模拟考试',
        score: data.score | 0,
        correct: data.correct | 0,
        total: data.total | 0,
        date: data.date || dateKey(new Date())
      };
    } else {
      // 兜底：从成绩页 DOM 解析
      var scoreHost = $('#examScore');
      if (!scoreHost || scoreHost.classList.contains('hidden')) return;
      var big = $('.exam-score-big', scoreHost);
      if (!big) return;
      var score = parseInt(big.textContent, 10);
      if (isNaN(score) || scoreHost.dataset.recorded === '1') return;
      var sub = $('#examScore .exam-score-sub');
      var m = sub && sub.textContent.match(/答对 (\d+).*?(\d+)/);
      var bankSel = $('#examBank');
      var banks = getBanks();
      var bank = banks.filter(function (b) { return bankSel && b.id === bankSel.value; })[0];
      rec = {
        name: bank ? bank.name : '模拟考试',
        score: score,
        correct: m ? parseInt(m[1], 10) : 0,
        total: m ? parseInt(m[2], 10) : 0,
        date: dateKey(new Date())
      };
      scoreHost.dataset.recorded = '1';
    }
    if (rec.score === 100) { try { localStorage.setItem('datidao_perfect', '1'); } catch (e) {} }
    var recs = loadExamRecs();
    recs.unshift(rec);
    try { localStorage.setItem(EXAM_REC_KEY, JSON.stringify(recs.slice(0, EXAM_REC_MAX))); } catch (e) {}
    updateScoresDesc();
    renderBadges();
  }

  // 快捷入口副标题：近 20 次里的最好成绩
  function updateScoresDesc() {
    var el = $('#quickScoresDesc');
    if (!el) return;
    var recs = loadExamRecs();
    if (!recs.length) { el.textContent = '近 20 次考试记录'; return; }
    var best = recs.reduce(function (n, r) { return Math.max(n, r.score || 0); }, 0);
    el.textContent = '近 ' + recs.length + ' 次 · 最佳 ' + best + ' 分';
  }

  try {
    new MutationObserver(function () { recordExam(); }).observe($('#examScore'), { attributes: true, childList: true, subtree: true });
  } catch (e) {}

  /* ---------------- 模拟成绩页（view-scores） ---------------- */
  function renderScores() {
    var recs = loadExamRecs();
    var cnt = $('#scCount'); if (cnt) cnt.textContent = recs.length;
    var best = recs.reduce(function (n, r) { return Math.max(n, r.score || 0); }, 0);
    var avg = recs.length ? Math.round(recs.reduce(function (n, r) { return n + (r.score || 0); }, 0) / recs.length) : 0;
    var eb = $('#scBest'); if (eb) eb.textContent = recs.length ? best + ' 分' : '—';
    var ea = $('#scAvg'); if (ea) ea.textContent = recs.length ? avg + ' 分' : '—';
    var el2 = $('#scLast'); if (el2) el2.textContent = recs.length ? recs[0].score + ' 分' : '—';
    var chip = $('#scoreRecChip');
    if (chip) chip.textContent = '保留近 ' + EXAM_REC_MAX + ' 次 · 已存 ' + recs.length + ' 次';

    // 走势条（时间从早到晚）
    var trend = $('#scoreTrend');
    if (trend) {
      if (!recs.length) {
        trend.innerHTML = '<div class="hint">完成一次模拟考试后，这里会出现成绩走势。</div>';
      } else {
        var seq = recs.slice().reverse().slice(-20);
        trend.innerHTML = seq.map(function (r, i) {
          var h = Math.max(6, Math.round((r.score || 0) * 0.72));
          return '<div class="st-col" title="' + esc(r.date) + ' · ' + r.score + ' 分">' +
            '<i class="st-bar" style="height:' + h + 'px"></i>' +
            '<span class="st-num">' + r.score + '</span></div>';
        }).join('');
      }
    }

    // 记录表
    var list = $('#scoreList');
    if (list) {
      if (!recs.length) {
        list.innerHTML = '<div class="empty-state"><p>还没有考试记录。完成一次模拟考试，这里会自动记下你的成绩（保留近 20 次）。</p></div>';
      } else {
        list.innerHTML = '<div class="lb-row lb-head"><span>#</span><span>试卷</span><span class="col-accuracy">正确率</span><span>得分</span><span class="col-trend">时间</span><span></span></div>' +
          recs.map(function (r, i) {
            return '<div class="lb-row lb-data">' +
              '<div class="lb-rank"><span class="num-rank">' + (i + 1) + '</span></div>' +
              '<div class="lb-user"><div><div class="lb-user-name">' + esc(r.name) + '</div>' +
              '<div class="lb-user-sub">答对 ' + r.correct + ' / ' + r.total + '</div></div></div>' +
              '<div class="lb-num col-accuracy">' + r.score + '%</div>' +
              '<div class="lb-num">' + r.score + '</div>' +
              '<div class="lb-trend col-trend">' + esc(r.date) + '</div><span></span></div>';
          }).join('');
      }
    }
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    wrapGlobals();
    updateTopUser();
    updateScoresDesc();
    showView('home');
    // 数据就绪后再渲染一次（app.js 的 loadBanks 完成后 allBanks 可用）
    setTimeout(function () {
      try { refreshHome(); renderMap(); } catch (e) {}
    }, 400);
    setTimeout(function () {
      try { refreshHome(); renderMap(); renderBadges(); renderDaily(); updateScoresDesc(); } catch (e) {}
    }, 1200);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // 供调试/测试与 exam.js 交卷调用
  window.__datidao = {
    showView: showView, refreshHome: refreshHome, renderMap: renderMap,
    renderLeaderboard: renderLeaderboard, renderDaily: renderDaily,
    recordExam: recordExam, updateScoresDesc: updateScoresDesc, renderAnswerCard: renderAnswerCard,
    searchQuestions: searchQuestions, renderScores: renderScores, renderSearchPage: renderSearchPage
  };
})();
