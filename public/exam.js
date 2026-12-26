'use strict';

// 模拟考试：独立计分，本地判分（与 server 端 checkAnswer 规则一致），不写入进度/错题
let examBank = null;       // { id, name, questions }
let examOrder = [];        // 本次试卷的题目 id 顺序
let examIdx = 0;
let examAnswers = {};      // { qid: number[] | string }  填空存字符串
let examTimeLimit = 0;     // 秒，0 = 不限时
let examRemaining = 0;
let examTimerId = null;
let examStartAt = 0;       // 开考时间（成绩页总用时）
let examLastResults = [];  // 交卷后的逐题结果

// 本地判分（与 server.js checkAnswer 完全对齐）
function examCheck(q, submitted) {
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

function shuffleArr(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// 选择题库（复用练习页的分类选择器，隐藏 select 仍作为值载体）
function refreshExamBanks() {
  if (typeof fillBankSelect === 'function') fillBankSelect('#examBank');
}

// 两个考试开关偏好持久化（默认开启）
const examAutoNextChk = $('#examAutoNext');
const examWrongToSetChk = $('#examWrongToSet');
examAutoNextChk.checked = localStorage.getItem('quiz_exam_auto_next') !== '0';
examWrongToSetChk.checked = localStorage.getItem('quiz_exam_wrong_set') !== '0';
examAutoNextChk.addEventListener('change', () => localStorage.setItem('quiz_exam_auto_next', examAutoNextChk.checked ? '1' : '0'));
examWrongToSetChk.addEventListener('change', () => localStorage.setItem('quiz_exam_wrong_set', examWrongToSetChk.checked ? '1' : '0'));

// 选完答案后自动跳下一题：仅单选/判断适用（多选需多选、填空为输入），末题不跳
function examMaybeAutoNext(q) {
  if (!examAutoNextChk.checked) return;
  if (!q || q.type === 'multiple' || q.type === 'fill') return;
  if (examIdx >= examOrder.length - 1) return;
  examNext();
}

async function startExam() {
  const bankId = $('#examBank').value;
  if (!bankId) { toast('请先选择题库'); return; }
  const rawCount = parseInt($('#examCount').value, 10) || 0;
  examTimeLimit = (parseInt($('#examTime').value, 10) || 0) * 60;
  try {
    const data = await api('/api/banks/' + bankId + '/questions');
    examBank = { id: bankId, name: data.name, questions: data.questions };
    let pool = data.questions.map(q => q.id);
    if ($('#examRandom').checked) shuffleArr(pool);
    const count = rawCount === 0 ? pool.length : Math.min(rawCount, pool.length);
    examOrder = pool.slice(0, count);
    examAnswers = {};
    examIdx = 0;
    $('#examSetup').classList.add('hidden');
    $('#examScore').classList.add('hidden');
    $('#examReview').classList.add('hidden');
    $('#examArea').classList.remove('hidden');
    $('#examResult').classList.add('hidden');
    examStartAt = Date.now();
    renderExamQuestion();
    startExamTimer();
  } catch (e) { toast(e.message); }
}
$('#btnExamStart').addEventListener('click', startExam);

function examCurrentQ() {
  const qid = examOrder[examIdx];
  return examBank ? examBank.questions.find(q => q.id === qid) : null;
}

function renderExamOptions(q) {
  const box = $('#examOptions');
  box.innerHTML = '';
  if (q.type === 'fill') {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'upload-row';
    input.style.cssText = 'width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:15px;';
    input.placeholder = '输入答案';
    input.value = (examAnswers[q.id] != null ? examAnswers[q.id] : '');
    input.addEventListener('input', e => { examAnswers[q.id] = e.target.value; updateExamAnswered(); });
    box.appendChild(input);
    return;
  }
  q.options.forEach((opt, i) => {
    const div = document.createElement('div');
    div.className = 'opt';
    const multi = q.type === 'multiple';
    const sel = examAnswers[q.id] || [];
    if (sel.includes(i)) div.classList.add('selected');
    div.innerHTML = `<span class="letter">${String.fromCharCode(65 + i)}</span><span>${escapeHtml(opt)}</span>`;
    div.addEventListener('click', () => {
      let cur = examAnswers[q.id] || [];
      if (multi) {
        const pos = cur.indexOf(i);
        if (pos === -1) cur.push(i); else cur.splice(pos, 1);
        examAnswers[q.id] = cur;
        div.classList.toggle('selected');
      } else {
        examAnswers[q.id] = [i];
        $$('#examOptions .opt').forEach(o => o.classList.remove('selected'));
        div.classList.add('selected');
      }
      updateExamAnswered();
      examMaybeAutoNext(q);   // 选中后按开关自动跳下一题（单选/判断）
    });
    box.appendChild(div);
  });
}

function renderExamQuestion() {
  const q = examCurrentQ();
  if (!q) return;
  $('#examQIndex').textContent = `${examIdx + 1} / ${examOrder.length}`;
  $('#examType').textContent = TYPE_LABEL[q.type] || q.type;
  $('#examType').className = 'tag ' + (TYPE_CLASS[q.type] || '');
  $('#examJump').max = examOrder.length;
  $('#examJump').value = examIdx + 1;
  $('#examBody').textContent = q.question;
  renderExamOptions(q);
  $('#btnExamPrev').disabled = examIdx === 0;
  $('#btnExamNext').classList.toggle('hidden', examIdx === examOrder.length - 1);
  updateExamAnswered();
}

function updateExamAnswered() {
  let done = 0;
  examOrder.forEach(id => {
    const a = examAnswers[id];
    if (a != null && (Array.isArray(a) ? a.length > 0 : String(a).trim() !== '')) done++;
  });
  $('#examAnswered').textContent = `已答 ${done}/${examOrder.length}`;
}

function examPrev() {
  if (examIdx <= 0) return;
  examIdx -= 1;
  renderExamQuestion();
}
function examNext() {
  if (examIdx >= examOrder.length - 1) return;
  examIdx += 1;
  renderExamQuestion();
}
// 最后一题再按「下一题/回车」即交卷
function examNextOrSubmit() {
  if (examIdx >= examOrder.length - 1) submitExam(false);
  else examNext();
}
$('#btnExamPrev').addEventListener('click', examPrev);
$('#btnExamNext').addEventListener('click', examNext);

function examJumpTo(n) {
  const target = parseInt(n, 10);
  if (!Number.isFinite(target) || target < 1 || target > examOrder.length) {
    toast(`请输入 1 ~ ${examOrder.length} 之间的题号`);
    $('#examJump').value = examIdx + 1;
    return;
  }
  examIdx = target - 1;
  renderExamQuestion();
}
$('#btnExamJump').addEventListener('click', () => examJumpTo($('#examJump').value));
$('#examJump').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); examJumpTo($('#examJump').value); }
});

// ---------- 计时 ----------
function startExamTimer() {
  clearInterval(examTimerId);
  if (!examTimeLimit) { $('#examTimer').textContent = '⏱ 不限时'; $('#examTimer').classList.remove('warn'); return; }
  examRemaining = examTimeLimit;
  updateTimerDisplay();
  resumeExamTimer();
}
// 启动/恢复倒计时（弹窗确认期间会暂停，取消后继续）
function resumeExamTimer() {
  clearInterval(examTimerId);
  if (!examTimeLimit || examRemaining <= 0) return;
  examTimerId = setInterval(() => {
    examRemaining -= 1;
    updateTimerDisplay();
    if (examRemaining <= 0) { clearInterval(examTimerId); toast('时间到，自动交卷'); submitExam(true); }
  }, 1000);
}
function pauseExamTimer() {
  clearInterval(examTimerId);
  examTimerId = null;
}
function updateTimerDisplay() {
  const m = Math.floor(examRemaining / 60);
  const s = examRemaining % 60;
  $('#examTimer').textContent = `⏱ ${m}:${String(s).padStart(2, '0')}`;
  $('#examTimer').classList.toggle('warn', examRemaining <= 60);
}

// ---------- 交卷与判分 ----------
async function submitExam(auto) {
  if (!examBank) return;
  // 手动交卷：弹自定义确认框；弹窗期间暂停倒计时，取消则恢复继续作答
  if (!auto) {
    pauseExamTimer();
    const ok = await showConfirmModal({
      title: '交卷确认',
      message: '确定交卷吗？交卷后将显示成绩与逐题解析。',
      okText: '交卷', cancelText: '继续答题'
    });
    if (!ok) { resumeExamTimer(); return; }
  }
  clearInterval(examTimerId);
  const results = examOrder.map(id => {
    const q = examBank.questions.find(x => x.id === id);
    return { q, correct: examCheck(q, examAnswers[id]), your: examAnswers[id] };
  });
  const total = results.length;
  const correctCount = results.filter(r => r.correct).length;
  const wrongCount = total - correctCount;
  const score = total ? Math.round(correctCount / total * 100) : 0;
  examLastResults = results;

  // 错题加入错题集：答错或未作答的题目写入当前用户该题库的错题集（异步，不影响成绩展示）
  if (examWrongToSetChk.checked) {
    const wrongIds = results.filter(r => !r.correct).map(r => r.q.id);
    if (wrongIds.length) {
      api('/api/wrong/' + examBank.id + '/add', {
        method: 'POST', body: JSON.stringify({ questionIds: wrongIds })
      }).catch(() => {});
    }
  }

  // 画布模板成绩页：深蓝 Hero + 大分数 + 三色统计 + 错题回顾
  const elapsed = examStartAt ? Math.max(0, Math.round((Date.now() - examStartAt) / 1000)) : 0;
  const timeStr = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;

  // 记录近 20 次模拟成绩（datidao 成绩记录）
  try {
    if (window.__datidao && typeof window.__datidao.recordExam === 'function') {
      window.__datidao.recordExam({
        name: examBank.name, score: score, correct: correctCount, total: total
      });
    }
  } catch (e) {}
  const fmtAns = r => {
    const q = r.q;
    if (q.type === 'fill') return (r.your != null && String(r.your).trim()) ? String(r.your) : '未作答';
    return (Array.isArray(r.your) ? r.your : []).map(x => String.fromCharCode(65 + x)).join('') || '未作答';
  };
  const fmtCorrect = q => (q.answerIndices || []).map(x => String.fromCharCode(65 + x)).join('') || q.answerText || '';
  const wrongItems = results.map((r, i) => ({ r, i })).filter(x => !x.r.correct).slice(0, 5);

  $('#examArea').classList.add('hidden');
  $('#examScore').classList.remove('hidden');
  $('#examScoreBody').innerHTML = `
    <div class="score-hero">
      <div class="score-kicker">本次挑战已完成 · ${escapeHtml(examBank.name)} · 共 ${total} 题</div>
      <div class="exam-score-big">${score}<span>分</span></div>
      <div class="exam-score-sub">答对 ${correctCount} 题 · 答错 ${wrongCount} 题 · 正确率 ${score}%</div>
      <div class="score-badge">${score >= 80 ? '答得漂亮，继续保持！' : '再练一组，稳稳提升'}</div>
      <div class="exam-score-bar"><div style="width:${score}%;"></div></div>
    </div>
    <div class="score-stats">
      <div class="score-stat"><b>${correctCount}/${total}</b><span>答对题数</span></div>
      <div class="score-stat"><b>${timeStr}</b><span>总用时</span></div>
      <div class="score-stat"><b>${score}%</b><span>正确率</span></div>
    </div>
    <div class="score-panel-title"><h3>错题回顾</h3><span class="hint">共 ${wrongCount} 题 · 点「查看解析」看完整解析</span></div>
    ${wrongItems.length ? wrongItems.map(({ r, i }) => `
      <div class="score-wrong">
        <div class="q-text">第 ${i + 1} 题 · ${escapeHtml(r.q.question)}</div>
        <div class="mini">你的答案：${escapeHtml(fmtAns(r))}　正确答案：${escapeHtml(fmtCorrect(r.q))}</div>
      </div>`).join('') : '<div class="card"><p class="hint">全部答对，太棒了！</p></div>'}`;
}
$('#btnExamSubmit').addEventListener('click', () => submitExam(false));

function examReviewBack() {
  $('#examReview').classList.add('hidden');
  $('#examScore').classList.remove('hidden');
}
function showExamReview() {
  const box = $('#examReviewBody');
  box.innerHTML = '';
  examLastResults.forEach((r, i) => {
    const q = r.q;
    let yourStr, correctStr;
    if (q.type === 'fill') {
      yourStr = (r.your != null && String(r.your).trim()) ? String(r.your) : '（未作答）';
      correctStr = q.answerText || '';
    } else {
      const fmt = arr => (Array.isArray(arr) ? arr : []).map(x => String.fromCharCode(65 + x) + '. ' + (q.options[x] || '')).join('；') || '（未作答）';
      yourStr = fmt(r.your);
      correctStr = (q.answerIndices || []).map(x => String.fromCharCode(65 + x) + '. ' + (q.options[x] || '')).join('；');
    }
    const item = document.createElement('div');
    item.className = 'card ' + (r.correct ? 'review-ok' : 'review-no');
    item.style.marginBottom = '12px';
    item.innerHTML = `
      <div class="q-meta"><span class="tag ${TYPE_CLASS[q.type] || ''}">${TYPE_LABEL[q.type]}</span>
        <span class="prog">${r.correct ? '✅ 正确' : '❌ 错误'}</span></div>
      <div class="q-body">${i + 1}. ${escapeHtml(q.question)}</div>
      ${q.type !== 'fill' && q.options.length ? '<div class="q-options">' + q.options.map((o, x) =>
        `<div class="opt"><span class="letter">${String.fromCharCode(65 + x)}</span><span>${escapeHtml(o)}</span></div>`).join('') + '</div>' : ''}
      <div class="q-result ${r.correct ? 'ok' : 'no'}" style="margin-top:10px;">
        <div>你的答案：${escapeHtml(yourStr)}</div>
        <div>正确答案：${escapeHtml(correctStr)}</div>
        ${q.explanation ? `<div class="exp">解析：${escapeHtml(q.explanation)}</div>` : ''}
      </div>`;
    box.appendChild(item);
  });
  $('#examScore').classList.add('hidden');
  $('#examReview').classList.remove('hidden');
}
$('#btnExamReview').addEventListener('click', showExamReview);
$('#btnExamReviewBack').addEventListener('click', examReviewBack);

function examRetry() {
  clearInterval(examTimerId);
  $('#examScore').classList.add('hidden');
  $('#examReview').classList.add('hidden');
  $('#examArea').classList.add('hidden');
  $('#examSetup').classList.remove('hidden');
}
$('#btnExamRetry').addEventListener('click', examRetry);

// ---------- 考试页键盘快捷键：A/B/C/D 选项 · Enter 下一题/交卷 · ←/→ 切题 ----------
document.addEventListener('keydown', e => {
  const area = $('#examArea');
  if (!area || area.classList.contains('hidden') || !examBank) return;
  if ($('#userMenu') && !$('#userMenu').classList.contains('hidden')) return;
  const t = e.target;
  const tag = t && t.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if (typing) {
    if (e.key === 'Enter' && t.closest && t.closest('#examOptions')) { e.preventDefault(); examNextOrSubmit(); }
    return;
  }
  if (tag === 'BUTTON' && e.key === 'Enter') return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); examPrev(); return; }
  if (e.key === 'ArrowRight') { e.preventDefault(); examNextOrSubmit(); return; }
  if (e.key === 'Enter') { e.preventDefault(); examNextOrSubmit(); return; }
  const q = examCurrentQ();
  if (q && q.type !== 'fill' && /^[a-dA-D]$/.test(e.key)) {
    const idx = e.key.toUpperCase().charCodeAt(0) - 65;
    const opts = $$('#examOptions .opt');
    if (idx < opts.length) { e.preventDefault(); opts[idx].click(); }
  }
});
