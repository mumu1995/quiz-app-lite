'use strict';
// 在线题库编辑器：题目列表 + 表单编辑（题型 / 题干 / 选项 / 答案 / 解析）
// 依赖 app.js 中的 $ / api / toast / escapeHtml / TYPE_LABEL

let edBankId = null;      // 当前编辑的题库 id
let edQuestions = [];     // 题目快照
let edIndex = -1;         // 当前选中题目下标

function edMsg(text, ok) {
  const el = $('#edMsg');
  el.textContent = text || '';
  el.style.color = ok ? 'var(--ok)' : 'var(--err)';
}

// ---------- 打开 / 关闭编辑器 ----------
async function openEditor(bankId) {
  edBankId = bankId;
  edMsg('');
  try {
    const bank = (await api('/api/banks')).banks.find(b => b.id === bankId);
    if (!bank) { toast('题库不存在或无权限'); return; }
    $('#editorBankName').textContent = '正在编辑：' + bank.name;
    $('#editorPanel').classList.remove('hidden');
    $('#editorPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    await edReload();
    if (edQuestions.length) edSelect(0);
    else {
      edIndex = -1;
      $('#editorList').innerHTML = '<p class="hint">该题库暂无题目。</p>';
      edFillForm(null);
    }
  } catch (e) { toast(e.message); }
}

function closeEditor() {
  edBankId = null; edQuestions = []; edIndex = -1;
  $('#editorPanel').classList.add('hidden');
  loadBanks();
  refreshBankSelects();
}

async function edReload(index) {
  const { questions } = await api('/api/banks/' + edBankId + '/questions');
  edQuestions = questions;
  edRenderList();
  if (typeof index === 'number') edSelect(index);
  else if (edIndex >= edQuestions.length) edSelect(edQuestions.length - 1);
}

function edRenderList() {
  const box = $('#editorList');
  if (!edQuestions.length) { box.innerHTML = '<p class="hint">暂无题目。</p>'; return; }
  box.innerHTML = edQuestions.map((q, i) => `
    <div class="q-item ${i === edIndex ? 'active' : ''}" data-i="${i}">
      <span class="q-no">${i + 1}.</span>
      <span class="q-text">${escapeHtml(q.question || '（无题干）')}</span>
    </div>`).join('');
  box.querySelectorAll('.q-item').forEach(el => {
    el.addEventListener('click', () => edSelect(parseInt(el.dataset.i, 10)));
  });
}

function edSelect(i) {
  if (i < 0 || i >= edQuestions.length) return;
  edIndex = i;
  edRenderList();
  edFillForm(edQuestions[i]);
  edMsg('');
}

// ---------- 表单填充 / 收集 ----------
// edAns：当前选中答案索引（judge: 0=正确 / 1=错误；fill 不参与）
// edFillAnswer：填空题参考答案文本
let edAns = [];
let edFillAnswer = '';

function edFillForm(q) {
  const type = q ? q.type : 'single';
  $('#edType').value = type;
  $('#edQuestion').value = q ? (q.question || '') : '';
  $('#edExplanation').value = q ? (q.explanation || '') : '';
  edFillAnswer = q && type === 'fill' ? (q.answerText || '') : '';
  // 先渲染选项，再依据选项数量解析答案
  edRenderOptions(q && Array.isArray(q.options) && q.options.length ? q.options.slice() : null);
  edSetAnswerFromQuestion(q);
  edRenderAnswer();
}

function edRenderOptions(optsArr) {
  const judge = $('#edType').value === 'judge';
  const fill = $('#edType').value === 'fill';
  $('#edOptionsWrap').classList.toggle('hidden', judge || fill);
  let opts = Array.isArray(optsArr) && optsArr.length
    ? optsArr.slice()
    : (judge || fill ? [] : ['', '', '', '']);
  const box = $('#edOptions');
  box.innerHTML = opts.map((o, i) => `
    <div class="opt-edit">
      <span class="letter">${String.fromCharCode(65 + i)}</span>
      <input type="text" value="${escapeHtml(o)}" data-opt="${i}" placeholder="选项内容" />
      <button class="link-btn" data-delslot="${i}" title="删除该选项">✕</button>
    </div>`).join('');
  box.querySelectorAll('[data-delslot]').forEach(b => {
    b.addEventListener('click', () => {
      const inputs = Array.from(box.querySelectorAll('input[data-opt]'));
      inputs[parseInt(b.dataset.delslot, 10)].value = '';
      const vals = edCollectOptions();
      edRemoveOptionRefs(parseInt(b.dataset.delslot, 10));
      edRenderOptions(vals);
      edRenderAnswer();
    });
  });
  // 选项文本改动后同步答案区显示的文字
  box.querySelectorAll('input[data-opt]').forEach(inp => {
    inp.addEventListener('change', () => edRenderAnswer());
  });
}

// 删除某选项后，清理答案里越界的下标
function edRemoveOptionRefs(removedIndex) {
  if ($('#edType').value === 'judge' || $('#edType').value === 'fill') return;
  const n = edCollectOptions().length;
  edAns = edAns.filter(i => i !== removedIndex && i >= 0 && i < n);
}

function edCollectOptions() {
  return Array.from($('#edOptions').querySelectorAll('input[data-opt]')).map(x => x.value.trim());
}

// 从题目数据回填答案选择（同时兼容 answerIndices 与 answerText 两种写法）
function edSetAnswerFromQuestion(q) {
  const type = $('#edType').value;
  if (!q) { edAns = []; return; }
  if (type === 'judge') {
    const idx = Array.isArray(q.answerIndices) && q.answerIndices.length ? q.answerIndices[0] : -1;
    const txt = String(q.answerText || '').trim();
    const falseToken = ['错误', '错', 'false', 'f', 'no', 'n', 'wrong', '×', '0'];
    edAns = [(idx === 1 || falseToken.includes(txt.toLowerCase())) ? 1 : 0];
  } else if (type === 'fill') {
    edAns = [];
  } else {
    const n = edCollectOptions().length;
    edAns = (Array.isArray(q.answerIndices) ? q.answerIndices : [])
      .map(Number).filter(i => Number.isInteger(i) && i >= 0 && i < n);
    if (!edAns.length && q.answerText) {
      edAns = String(q.answerText).toUpperCase().split('')
        .map(ch => ch.charCodeAt(0) - 65)
        .filter(i => i >= 0 && i < n);
    }
    edAns = Array.from(new Set(edAns)).sort((a, b) => a - b);
    if (type === 'single') edAns = edAns.slice(0, 1);
  }
}

// 答案输入区：单选/多选→字母按钮，判断→正确/错误，填空→文本
function edRenderAnswer() {
  const type = $('#edType').value;
  const box = $('#edAnswer');
  if (type === 'fill') {
    $('#edAnswerTip').textContent = '参考答案文本（支持多个答案用 | 分隔）';
    box.innerHTML = `<input type="text" class="answer-input" value="${escapeHtml(edFillAnswer)}" placeholder="参考答案" />`;
    return;
  }
  const judge = type === 'judge';
  const opts = edCollectOptions();
  const list = judge ? ['正确', '错误'] : opts.map((_, i) => String.fromCharCode(65 + i));
  $('#edAnswerTip').textContent = judge
    ? '点击选择正确答案'
    : (type === 'multiple' ? '可多选，至少选两个' : '点击选择唯一答案');
  if (!judge && list.length === 0) {
    box.innerHTML = '<p class="hint">请先填写选项内容。</p>';
    return;
  }
  box.innerHTML = list.map((lb, i) => `
    <label class="ans-chip ${edAns.includes(i) ? 'on' : ''}" data-ans="${i}">
      <span class="letter">${lb}</span>
      ${judge ? '' : `<small>${escapeHtml(opts[i] || '（空选项）')}</small>`}
    </label>`).join('');
  box.querySelectorAll('[data-ans]').forEach(el => {
    el.addEventListener('click', () => edToggleAnswer(parseInt(el.dataset.ans, 10)));
  });
}

function edToggleAnswer(i) {
  const type = $('#edType').value;
  if (type === 'multiple') {
    edAns = edAns.includes(i)
      ? edAns.filter(x => x !== i)
      : edAns.concat(i).sort((a, b) => a - b);
  } else {
    edAns = edAns.length === 1 && edAns[0] === i ? [] : [i];   // 单选可再次点击取消
  }
  edRenderAnswer();
}

// 题型切换：保留已填内容，重置答案选择并刷新录入区
$('#edType').addEventListener('change', () => {
  const type = $('#edType').value;
  const input = $('#edAnswer').querySelector('input.answer-input');
  if (input) edFillAnswer = input.value.trim();
  const cur = edCollectOptions();
  const opts = (judgeOrFill(type)) ? [] : (cur.length ? cur : ['', '', '', '']);
  edRenderOptions(opts);
  edAns = type === 'judge' ? [0] : [];
  if (type === 'single' || type === 'multiple') {
    edAns = [];
  }
  edRenderAnswer();
});
function judgeOrFill(t) { return t === 'judge' || t === 'fill'; }

$('#btnEdAddOpt').addEventListener('click', () => {
  const vals = edCollectOptions();
  vals.push('');
  edRenderOptions(vals);
  edRenderAnswer();
});

function edCollectAnswer() {
  const type = $('#edType').value;
  if (type === 'fill') {
    const el = $('#edAnswer').querySelector('input.answer-input');
    edFillAnswer = el ? el.value.trim() : '';
    return { type, answer: edFillAnswer };
  }
  if (type === 'judge') return { type, answer: edAns.includes(1) ? '错误' : '正确' };
  return { type, answer: edAns.slice().sort((a, b) => a - b).map(i => String.fromCharCode(65 + i)).join('') };
}

// ---------- 保存 / 新增 / 删除 ----------
async function edSave() {
  if (!edBankId) return;
  const question = $('#edQuestion').value.trim();
  if (!question) { edMsg('题干不能为空'); return; }
  const type = $('#edType').value;
  let options = [];
  if (type !== 'judge' && type !== 'fill') {
    // 丢弃未填写的选项，并同步答案下标（保持选项顺序与答案一致）
    const raw = edCollectOptions();
    const keep = raw.map((v, i) => ({ v, i })).filter(x => x.v !== '');
    const remap = keep.map(x => x.i);
    options = keep.map(x => x.v);
    if (options.length !== raw.length) {
      edAns = edAns.map(i => remap.indexOf(i)).filter(i => i >= 0).sort((a, b) => a - b);
      if (type === 'single') edAns = edAns.slice(0, 1);
      edRenderOptions(options);
      edRenderAnswer();
    }
  }
  if (type !== 'fill' && type !== 'judge' && options.length < 2) { edMsg('至少需要 2 个非空选项'); return; }
  const { answer } = edCollectAnswer();
  if (!answer) { edMsg('请设置正确答案（点击下方答案按钮）'); return; }
  const payload = {
    type, question, options, answer,
    explanation: $('#edExplanation').value.trim()
  };
  try {
    if (edIndex < 0) {
      const r = await api('/api/banks/' + edBankId + '/questions', {
        method: 'POST', body: JSON.stringify(payload)
      });
      edMsg('已新增题目', true);
      await edReload(edQuestions.length);
      toast('已新增，共 ' + r.count + ' 题');
    } else {
      const r = await api('/api/banks/' + edBankId + '/questions/' + edQuestions[edIndex].id, {
        method: 'PATCH', body: JSON.stringify(payload)
      });
      edQuestions[edIndex] = r.question;
      edRenderList();
      edMsg('已保存 ✓ 答案：' + (r.question.answerText || '（空）'), true);
      toast('题目已保存');
    }
  } catch (e) { edMsg(e.message); }
}

$('#btnEdSave').addEventListener('click', edSave);

$('#btnEdDelete').addEventListener('click', async () => {
  if (edIndex < 0) { toast('请先选择题目'); return; }
  if (!await UIDialog.confirm({ title: '删除题目', message: '确定删除这道题目？相关的错题与收藏记录也会清除。', danger: true })) return;
  try {
    await api('/api/banks/' + edBankId + '/questions/' + edQuestions[edIndex].id, { method: 'DELETE' });
    toast('已删除该题');
    edMsg('');
    await edReload(Math.min(edIndex, edQuestions.length - 1));
  } catch (e) { edMsg(e.message); }
});

$('#btnEditorAdd').addEventListener('click', () => {
  edIndex = -1;
  edRenderList();
  edFillAnswer = '';
  edFillForm(null);
  edMsg('填写后点「保存修改」即可新增');
  $('#edQuestion').focus();
});

$('#btnEditorClose').addEventListener('click', closeEditor);

// 从管理后台跳转过来时自动打开指定题库
window.addEventListener('load', () => {
  const target = sessionStorage.getItem('quiz_open_editor');
  if (target) {
    sessionStorage.removeItem('quiz_open_editor');
    const go = () => openEditor(target);
    if (typeof me !== 'undefined' && me) go();
    else setTimeout(go, 800);
  }
});
