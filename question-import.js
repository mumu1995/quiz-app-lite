'use strict';

/**
 * 题库导入解析器（纯函数，不依赖数据库和 HTTP）。
 *
 * 目标不是只认一种固定模板，而是尽量理解用户手里真实存在的题库：
 * - Excel/CSV：表头可以不在第一行、可以用中英文别名、可以一个 sheet 一科，
 *   也兼容没有表头的常见列顺序；
 * - Word/TXT/Markdown：兼容编号题、无编号题、选项同行、答案带括号、解析换行等；
 * - JSON：兼容常见的 question/title/stem、options 对象、answer 数组等写法。
 *
 * 输出统一为 { type, question, options, answer, explanation, imageUrl, answerAlt }，
 * 再交给 server.js 的 normalizeQuestion 做最终归一化。
 */

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const CHINESE_MARKERS = '甲乙丙丁戊己庚辛壬癸';
const CIRCLED_MARKERS = '①②③④⑤⑥⑦⑧⑨⑩';
const MAX_OPTIONS = 10;
const MAX_HEADER_SCAN = 40;
const IMAGE_MARKER_RE = /\[\[QUIZ_IMAGE:(\d+)\]\]/g;

const TRUE_WORDS = new Set(['正确', '对', '是', '真', 'true', 't', 'yes', 'y', '√', '✓', '对的', '是的', '正确的']);
const FALSE_WORDS = new Set(['错误', '错', '否', '假', 'false', 'f', 'no', 'n', '×', '✗', 'x', '不对', '不对的', '不是', '不正确', '错的', '错误的']);

const HEADER_ROLES = {
  question: [
    'question', 'title', 'stem', 'content', 'questiontext', 'questioncontent',
    '题目', '题干', '问题', '题目内容', '题干内容', '题目文字', '问题内容', '试题'
  ],
  type: [
    'type', 'questiontype', 'qtype', '题型', '类型', '题目类型', '试题类型', '题型分类', '类别'
  ],
  answer: [
    'answer', 'correctanswer', 'correct', 'key', 'answerkey', 'correctoption', 'rightanswer',
    '答案', '正确答案', '参考答案', '标准答案', '正确选项', '答案选项', '正确回答', '答案及解析'
  ],
  explanation: [
    'explanation', 'analysis', 'explain', 'comment', '解析', '分析', '解答', '说明', '详解',
    '答案解析', '试题解析', '解释'
  ],
  image: ['image', 'imageurl', 'img', '图片', '题图', '图像', '图片地址', '题目图片'],
  options: ['options', 'option', '选项', '选项列表', '选项内容', '备选项', '候选项'],
  serial: ['serial', 'number', 'no', 'id', 'index', '序号', '题号', '编号', '行号']
};

const HEADER_ROLE_MAP = new Map();
Object.keys(HEADER_ROLES).forEach(role => {
  HEADER_ROLES[role].forEach(alias => HEADER_ROLE_MAP.set(normalizeKey(alias), role));
});

const TYPE_ALIASES = new Map();
[
  ['single', ['single', 'singlechoice', 'radio', 'choice', '单选', '单选题', '单项选择', '单项选择题', '选择题', '单项']],
  ['multiple', ['multiple', 'multiplechoice', 'multi', 'checkbox', '多选', '多选题', '多项选择', '多项选择题', '不定项选择', '不定项选择题']],
  ['judge', ['judge', 'judgment', 'truefalse', 'boolean', 'tf', '判断', '判断题', '是非题', '对错题']],
  ['fill', ['fill', 'blank', 'fillblank', 'fillintheblank', '填空', '填空题', '简答', '简答题', '问答', '问答题']]
].forEach(([type, aliases]) => aliases.forEach(alias => TYPE_ALIASES.set(normalizeKey(alias), type)));

const Q_START_RE = /^\s*(?:(?:第\s*[0-9一二三四五六七八九十百千]+\s*题\s*[.、．:：]?)|(?:[（(【\[]\s*[0-9一二三四五六七八九十百千]+\s*[)）】\]]\s*[.、．:：]?)|(?:[0-9]{1,4}\s*[.、．)）】\]:：])|(?:[一二三四五六七八九十百千]+\s*[、.．)）]))\s*/;

const MARK = '[A-Ha-h甲乙丙丁戊己庚辛壬癸①-⑩]';
const OPTION_PAREN_RE = new RegExp(`^\\s*[（(【\\[]\\s*(${MARK})\\s*[)）】\\]]\\s*[.、．:：]?\\s*(.+)$`);
const OPTION_RE = new RegExp(`^\\s*(${MARK})\\s*[.、．)）:：。]\\s*(.+)$`);
const OPTION_SPACE_RE = new RegExp(`^\\s*(${MARK})\\s+(\\S.*)$`);
const OPTION_TIGHT_RE = new RegExp(`^\\s*(${MARK})\\s*(\\S.*)$`);
const INLINE_MARK_RE = new RegExp(`(${MARK})\\s*[.、．)）:：]\\s*`, 'g');

// 题目前后的分值标记：`（3分）`、`(本题满分 5 分)` 等，只从题首剥离，不碰题干里的正常括号。
const SCORE_PREFIX_RE = /^\s*[（(【\[]\s*(?:本题|本小题|每小题|每题|本大题)?\s*(?:满分|共)?\s*[0-9０-９]+(?:[.．][0-9０-９]+)?\s*分\s*[）)】\]]\s*/;
// 试卷末尾的结束语，不能并入最后一题的题干或解析。
const EXAM_END_RE = /^(?:[（(【\[]?\s*)?(?:本?试卷到此结束|本?试卷结束|本?试题到此结束|全部试题结束|全卷完|请认真检查|参考答案(?:与解析)?结束|答案(?:与解析)?结束)/;
// 独立的答案区标题（如“参考答案”“逐题参考答案与解析”）。
const ANSWER_SECTION_HEADING_RE = /^(?:参考答案(?:与评分标准|与解析|及解析|速查表|一览|汇总)?|答案(?:与解析|及解析|速查表|速查|汇总|一览)|逐题(?:参考)?答案(?:与解析|及解析)?|逐题解析|试题答案|标准答案|评分标准|评分细则)\s*(?:[:：]|$|[（(·\s])/;
const SUMMARY_LABEL_RE = /^(?:合\s*计|总\s*计|小\s*计|共\s*计|累\s*计|总\s*数|汇\s*总|total|sum)$/i;
const META_LABEL_RE = /^(?:项目|字段|信息项|参数|名称|内容|学科|科目|适用对象|适用年级|适用学段|建议用时|考试用时|建议时长|考试时间|题量与满分|题量|满分|总分|题型构成|题型分布|考试形式|考试范围|考查范围|命题人|审核人|难度|注意事项|说明|姓名|班级(?:\s*[/／]\s*部门)?|部门|得分|学号|考号|座位号|学校|年级|日期)$/;
const FORM_LABEL_RE = /^(?:姓名|班级(?:\s*[/／]\s*部门)?|得分|学号|考号|座位号|学校|年级|部门|日期|签名|成绩|总分|题号|阅卷人|复核人|评卷人)$/;
const SECTION_TITLE_MAX_CHARS = 40;

function toHalfWidth(value) {
  return String(value == null ? '' : value)
    .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ');
}

function clean(value) {
  return String(value == null ? '' : value)
    .replace(/^\uFEFF/, '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00a0/g, ' ')
    .trim();
}

function cleanLine(value) {
  return clean(value).replace(/[ \t]+$/g, '');
}

function stripLeadingScore(value) {
  let out = String(value == null ? '' : value);
  let prev;
  do {
    prev = out;
    out = out.replace(SCORE_PREFIX_RE, '').trim();
  } while (out !== prev);
  return out;
}

function chineseNumberToInt(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return NaN;
  if (/^[0-9０-９]+$/.test(s)) return Number(toHalfWidth(s));
  const digits = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const units = { 十: 10, 百: 100, 千: 1000 };
  let total = 0;
  let current = 0;
  for (const ch of s) {
    if (digits[ch] !== undefined) current = digits[ch];
    else if (units[ch]) {
      if (current === 0) current = 1;
      total += current * units[ch];
      current = 0;
    } else {
      return NaN;
    }
  }
  return total + current;
}

// 识别“一、单项选择题”“二、多选题（每题 5 分）”“第一部分 填空题”等题型分区标题。
// 返回归一化题型；普通题目（以阿拉伯数字编号、含问号或不像题型名）不会被当成标题。
function sectionTypeFromLine(line) {
  const s = toHalfWidth(cleanLine(line));
  if (!s || s.length > 80) return null;
  const m = s.match(/^\s*(?:(?:第\s*[0-9一二三四五六七八九十]+\s*(?:部分|大题|节)\s*[、.．:：]?)|(?:[（(]\s*[一二三四五六七八九十]+\s*[)）]\s*[、.．:：]?)|(?:[一二三四五六七八九十]+\s*[、.．)）]))\s*(.+)$/);
  if (!m) return null;
  let rest = clean(m[1]);
  if (!rest || rest.length > SECTION_TITLE_MAX_CHARS) return null;
  if (/[？?]/.test(rest)) return null;
  rest = rest.replace(/[（(][^）)]*[）)]\s*$/, '').trim();
  if (!rest) return null;
  let type = normalizeType(rest);
  if (!type) {
    const head = rest.match(/^(单项选择题|多项选择题|不定项选择题|单选题|多选题|判断题|填空题|简答题|问答题|选择题|是非题|解答题|综合题|应用题|计算题)/);
    if (head) type = normalizeType(head[1]);
  }
  return type || null;
}

function serialFromQuestionLine(line) {
  const s = cleanLine(line);
  const m = s.match(/^\s*(?:第\s*([0-9０-９]+|[一二三四五六七八九十百千]+)\s*题|[（(【\[]\s*([0-9０-９]+|[一二三四五六七八九十百千]+)\s*[)）】\]]|([0-9０-９]{1,4})\s*[.、．)）】\]:：]|([一二三四五六七八九十百千]+)\s*[、.．)）])/);
  if (!m) return null;
  const raw = m[1] || m[2] || m[3] || m[4] || '';
  const n = chineseNumberToInt(toHalfWidth(raw));
  return Number.isFinite(n) && n > 0 ? String(n) : null;
}

function isExamEndLine(text) {
  return EXAM_END_RE.test(cleanLine(text));
}

// 只有表头/栏目标签（如“姓名 / 班级 / 得分”“项目 / 内容”）的表格不是题库，不能按题干解析。
function isMetadataTable(rows) {
  const cleanRows = (Array.isArray(rows) ? rows : [])
    .map(row => rowCells(row).map(value => clean(value)))
    .filter(row => row.some(value => value !== ''));
  if (!cleanRows.length) return true;
  const width = Math.max(...cleanRows.map(row => row.length));
  const allCells = cleanRows.flatMap(row => row.filter(Boolean));
  if (!allCells.length) return true;
  // 单行/双行考生信息表：姓名、班级、得分等全是表单标签
  if (cleanRows.length <= 2 && allCells.length <= 12 && allCells.every(value => FORM_LABEL_RE.test(value))) return true;
  if (width <= 3) {
    const header = cleanRows[0];
    const kvHeader = /^(?:项目|字段|信息项|参数|名称|信息)$/.test(clean(header[0]))
      && /^(?:内容|值|说明|信息)$/.test(clean(header[1]));
    if (kvHeader) return true;
    const dataRows = cleanRows.slice(1);
    if (dataRows.length >= 2) {
      const labelCount = dataRows.filter(row => META_LABEL_RE.test(clean(row[0]))).length;
      if (labelCount >= Math.ceil(dataRows.length * 0.6)) return true;
    }
  }
  return false;
}

// 过滤 Excel/CSV 末尾的“合计 / 总计 / 共 21 题”等汇总行，避免被当成一道空白题。
function isSummaryRow(row, questionCol, serialCol) {
  const cells = rowCells(row).map(value => clean(value));
  const nonEmpty = cells.filter(Boolean);
  if (!nonEmpty.length) return true;
  const serial = serialCol !== undefined && serialCol !== null ? (cells[serialCol] || '') : '';
  if (SUMMARY_LABEL_RE.test(serial)) return true;
  if (SUMMARY_LABEL_RE.test(nonEmpty[0])) return true;
  const q = questionCol !== undefined && questionCol !== null ? (cells[questionCol] || '') : '';
  if (/^(?:合\s*计|总\s*计|小\s*计|共\s*计|累\s*计)\s*(?:[：:（(]|$)/.test(q)) return true;
  if (/^(?:本(?:试卷|题库|卷|册)?\s*)?共\s*[0-9０-９]+\s*题(?:\s*[，,。.、：:].*)?$/.test(q)) return true;
  if (/^[0-9０-９]+\s*题$/.test(q)) return true;
  return false;
}

function normalizeKey(value) {
  return toHalfWidth(clean(value))
    .toLowerCase()
    .replace(/[（(][^)）]*[)）]/g, '')
    .replace(/[*_`~]/g, '')
    .replace(/[\s_\-—–:：,，.。;；/\\|·]+/g, '')
    .replace(/[【】\[\]（）()]/g, '');
}

function markerIndex(ch) {
  if (!ch) return -1;
  const s = toHalfWidth(ch);
  if (/^[A-Za-z]$/.test(s)) return LETTERS.indexOf(s.toUpperCase());
  const cn = CHINESE_MARKERS.indexOf(s);
  if (cn >= 0) return cn;
  const circled = CIRCLED_MARKERS.indexOf(s);
  return circled;
}

function markerText(index) {
  if (index < 0 || index >= LETTERS.length) return '';
  return LETTERS[index];
}

function normalizeType(value) {
  const key = normalizeKey(value);
  if (!key) return null;
  if (TYPE_ALIASES.has(key)) return TYPE_ALIASES.get(key);
  if (/判断|是非|对错|truefalse|judge|judgment/.test(key)) return 'judge';
  if (/多项选择|多选|不定项|multiple|multi/.test(key)) return 'multiple';
  if (/填空|简答|问答|fill|blank/.test(key)) return 'fill';
  if (/单项选择|单选|single|radio|choice/.test(key)) return 'single';
  return null;
}

function judgeText(value) {
  return toHalfWidth(clean(value))
    .toLowerCase()
    .replace(/[。．.!！?？；;：:]+$/g, '')
    .trim();
}

function isJudgeToken(value) {
  const s = judgeText(value);
  return TRUE_WORDS.has(s) || FALSE_WORDS.has(s);
}

function judgeValue(value) {
  if (typeof value === 'boolean') return value;
  const s = judgeText(value);
  if (TRUE_WORDS.has(s)) return true;
  if (FALSE_WORDS.has(s)) return false;
  return null;
}

function isJudgeOptions(options) {
  if (!Array.isArray(options) || options.length !== 2) return false;
  return isJudgeToken(options[0]) && isJudgeToken(options[1]);
}

function headerRole(value) {
  const key = normalizeKey(value);
  if (!key) return null;
  if (HEADER_ROLE_MAP.has(key)) return HEADER_ROLE_MAP.get(key);
  if (/^(?:序号|题号|编号|行号|serial|number|no|id|index)$/.test(key)) return 'serial';
  const optionMatch = key.match(/^(?:option|选项|选择项|choice)([a-h1-9])$/)
    || key.match(/^([a-h])(?:option|选项|选择项)$/)
    || key.match(/^([a-h])$/);
  if (optionMatch) {
    const raw = optionMatch[1];
    const n = /^[1-9]$/.test(raw) ? Number(raw) - 1 : markerIndex(raw);
    if (n >= 0 && n < MAX_OPTIONS) return `option:${n}`;
  }
  return null;
}

function cell(row, i) {
  return row && row[i] != null ? clean(row[i]) : '';
}

function rowCells(row) {
  return Array.isArray(row) ? row : [];
}

function detectHeaderRow(rows) {
  let best = null;
  const max = Math.min(rows.length, MAX_HEADER_SCAN);
  for (let i = 0; i < max; i++) {
    const row = rowCells(rows[i]);
    if (!row.some(v => clean(v) !== '')) continue;
    const roles = [];
    let question = false;
    let optionCount = 0;
    let answer = false;
    let type = false;
    let explanation = false;
    row.forEach(value => {
      const role = headerRole(value);
      roles.push(role);
      if (role === 'question') question = true;
      else if (role === 'answer') answer = true;
      else if (role === 'type') type = true;
      else if (role === 'explanation') explanation = true;
      else if (role && role.indexOf('option:') === 0) optionCount++;
    });
    if (!question && !answer) continue;
    const score = 12 + optionCount * 3 + (answer ? 4 : 0) + (type ? 2 : 0) + (explanation ? 1 : 0);
    if (!best || score > best.score) best = { index: i, roles, score };
  }
  return best;
}

function rolesToColumns(roles) {
  const one = new Map();
  const options = [];
  roles.forEach((role, index) => {
    if (!role) return;
    if (role.indexOf('option:') === 0) {
      const n = Number(role.slice(7));
      if (Number.isInteger(n)) options.push({ index, n });
    } else if (!one.has(role)) {
      one.set(role, index);
    }
  });
  options.sort((a, b) => a.n - b.n);
  return { one, options };
}

function firstValue(obj, keys) {
  if (!obj || typeof obj !== 'object') return '';
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
    const value = obj[key];
    if (value == null) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    return value;
  }
  return '';
}

function stripOptionLabel(value) {
  const source = clean(value);
  // 纯选项标记本身就是选项内容时，不能把整个值当成标签剥掉。
  if (/^(?:[A-Ha-h]|[甲乙丙丁戊己庚辛壬癸]|[①-⑩])$/.test(toHalfWidth(source))) return source;
  return source.replace(new RegExp(`^\\s*(?:[（(【\\[]\\s*)?${MARK}\\s*(?:[)）】\\]]\\s*)?[.、．)）:：。]?\\s*`), '');
}

function splitInlineOptions(text) {
  const source = String(text == null ? '' : text);
  if (!source) return { before: '', options: [] };
  const search = toHalfWidth(source);
  const marks = [];
  let match;
  INLINE_MARK_RE.lastIndex = 0;
  while ((match = INLINE_MARK_RE.exec(search))) {
    const n = markerIndex(match[1]);
    if (n < 0 || n >= MAX_OPTIONS) continue;
    marks.push({ n, start: match.index, end: INLINE_MARK_RE.lastIndex });
  }
  if (marks.length < 2) return { before: source.trim(), options: [] };
  // 只有从 A 开始、连续递增的标记才当作选项，避免把题干里的“A.”误判成选项。
  for (let i = 0; i < marks.length; i++) {
    if (marks[i].n !== i) return { before: source.trim(), options: [] };
  }
  const options = marks.map((mark, i) => {
    const until = i + 1 < marks.length ? marks[i + 1].start : source.length;
    return clean(source.slice(mark.end, until)).replace(/^[\s,，;；、|]+|[\s,，;；、|]+$/g, '');
  }).filter(Boolean);
  if (options.length < 2) return { before: source.trim(), options: [] };
  return { before: clean(source.slice(0, marks[0].start)), options };
}

function splitCombinedOptions(value) {
  const source = String(value == null ? '' : value).replace(/\r\n?/g, '\n').trim();
  if (!source) return [];
  const inline = splitInlineOptions(source);
  if (inline.options.length >= 2) return inline.options;
  const lines = source.split('\n').map(cleanLine).filter(Boolean);
  if (lines.length >= 2) {
    const parsed = lines.map(line => {
      const m = matchOptionLine(line, true);
      return m ? m.text : stripOptionLabel(line);
    }).filter(Boolean);
    if (parsed.length >= 2) return parsed;
  }
  if (/[|；;、，]/.test(source)) {
    const parts = source.split(/[|；;、，]/).map(part => stripOptionLabel(part)).filter(Boolean);
    if (parts.length >= 2) return parts;
  }
  return [];
}

function normalizeOptionInput(value, keepEmpty) {
  if (value == null) return [];
  if (Array.isArray(value)) {
    return value.map(item => {
      if (item && typeof item === 'object') {
        return clean(firstValue(item, ['text', 'label', 'content', 'value', '选项', '内容']));
      }
      return clean(item);
    }).filter(item => keepEmpty || Boolean(item)).slice(0, MAX_OPTIONS);
  }
  if (typeof value === 'object') {
    return Object.keys(value)
      .sort((a, b) => {
        const ai = markerIndex(a);
        const bi = markerIndex(b);
        return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
      })
      .map(key => clean(value[key]))
      .filter(item => keepEmpty || Boolean(item))
      .slice(0, MAX_OPTIONS);
  }
  return splitCombinedOptions(value).slice(0, MAX_OPTIONS);
}

function matchOptionLine(text, allowTight) {
  const t = cleanLine(text);
  if (!t) return null;
  let m = t.match(OPTION_PAREN_RE) || t.match(OPTION_RE) || t.match(OPTION_SPACE_RE);
  if (!m && allowTight) m = t.match(OPTION_TIGHT_RE);
  if (!m) return null;
  const marker = m[1];
  const n = markerIndex(marker);
  if (n < 0 || n >= MAX_OPTIONS) return null;
  return { n, text: clean(m[2]) };
}

function looksLikeOptionLine(text) {
  return !!matchOptionLine(text, false);
}

function isShortNumberedLine(text) {
  return /^\s*[0-9]{1,3}\s*[.、．)）]\s*\S{1,40}\s*$/.test(cleanLine(text))
    && !/[？?。]$/.test(cleanLine(text));
}

function answerIndices(raw, optionCount, options) {
  if (raw == null || !optionCount) return [];
  if (Array.isArray(raw)) {
    if (!raw.length) return [];
    if (raw.every(v => typeof v === 'number' || /^[0-9]+$/.test(String(v).trim()))) {
      const nums = raw.map(v => Number(v)).filter(n => Number.isInteger(n));
      if (!nums.length) return [];
      const zeroBased = nums.some(n => n === 0);
      return Array.from(new Set(nums
        .map(n => zeroBased ? n : n - 1)
        .filter(n => n >= 0 && n < optionCount)));
    }
    raw = raw.map(v => String(v)).join(',');
  }
  const text = toHalfWidth(clean(raw));
  if (!text) return [];

  // 选项原文直接作为答案（有些题库答案列写的是选项全文）
  if (Array.isArray(options) && options.length) {
    const exact = options.findIndex(opt => clean(opt).toLowerCase() === text.toLowerCase());
    if (exact >= 0) return [exact];
  }

  const letters = text.replace(/[^A-Za-z]/g, '').toUpperCase();
  if (letters) {
    const values = Array.from(new Set(Array.from(letters)
      .map(ch => LETTERS.indexOf(ch))
      .filter(n => n >= 0 && n < optionCount)));
    if (values.length) return values;
  }

  const markerChars = Array.from(text)
    .map(ch => markerIndex(ch))
    .filter(n => n >= 0 && n < optionCount);
  if (markerChars.length) return Array.from(new Set(markerChars));

  const numericTokens = text.match(/[0-9]{1,3}/g) || [];
  if (numericTokens.length) {
    const nums = numericTokens.map(Number).filter(n => Number.isInteger(n));
    if (!nums.length) return [];
    const zeroBased = nums.some(n => n === 0);
    const values = Array.from(new Set(nums
      .map(n => zeroBased ? n : n - 1)
      .filter(n => n >= 0 && n < optionCount)));
    if (values.length) return values;
  }
  return [];
}

function cleanAnswerValue(value) {
  return clean(value)
    .replace(/^[\s"'“”‘’《》<>]+/, '')
    .replace(/[\s"'“”‘’《》<>]+$/, '')
    .trim();
}

function extractAnswerExplanation(text) {
  const source = cleanLine(text);
  if (!source) return null;
  const bracket = source.match(/(^|[\s，,;；|])[【\[]\s*(?:答案|正确答案|参考答案|标准答案|正确选项|答案选项)\s*[】\]]\s*(.*)$/);
  const stated = source.match(/(^|[\s，,;；|])(?:正确答案|参考答案|标准答案|正确选项|答案)\s*(?:是|为|选)\s*(?!\s*[？?。])(.+)$/);
  const labeled = source.match(/(^|[\s，,;；|])(?:正确答案|参考答案|标准答案|正确选项|答案选项|答案|答)\s*(?:是|为)?\s*[:：]\s*(.*)$/);
  const spaced = source.match(/(^|[\s，,;；|])(?:正确答案|参考答案|标准答案|正确选项|答案)\s+(.*)$/);
  const m = bracket || stated || labeled || spaced;
  if (!m) return null;
  const before = clean(source.slice(0, m.index));
  let rest = m[2] || '';
  let explanation = '';
  const expBracket = rest.match(/[【\[]\s*(?:答案解析|解析|分析|解答|说明|详解)\s*[】\]]\s*(.*)$/);
  const expLabeled = rest.match(/(^|[\s，,;；|])(?:答案解析|解析|分析|解答|说明|详解)\s*[:：]\s*(.*)$/);
  const exp = expBracket || expLabeled;
  if (exp) {
    explanation = clean(expBracket ? exp[1] : exp[2]);
    rest = rest.slice(0, exp.index);
  }
  return { before, answer: cleanAnswerValue(rest), hasAnswerLabel: true, explanation };
}

function extractExplanation(text) {
  const source = cleanLine(text);
  if (!source) return null;
  const bracket = source.match(/[【\[]\s*(?:答案解析|解析|分析|解答|说明|详解)\s*[】\]]\s*(.*)$/);
  const labeled = source.match(/(^|[\s，,;；|])(?:答案解析|解析|分析|解答|说明|详解)\s*[:：]\s*(.*)$/);
  const m = bracket || labeled;
  if (!m) return null;
  return { before: clean(source.slice(0, m.index)), explanation: clean(bracket ? m[1] : m[2]) };
}

function normalizeRawQuestion(input) {
  if (!input || typeof input !== 'object') return null;
  let question = clean(firstValue(input, [
    'question', 'title', 'stem', 'content', 'questionText', 'questionContent',
    '题目', '题干', '问题', '题目内容', '题干内容'
  ]));
  const optionInput = firstValue(input, ['options', 'option', '选项', '选项列表', '备选项']);
  const rawOptionImages = input.optionImages != null ? input.optionImages : input.optionImageUrls;
  let optionImages = Array.isArray(rawOptionImages) ? rawOptionImages.map(clean) : [];
  const hasOptionImages = optionImages.some(Boolean);
  let options = normalizeOptionInput(optionInput, hasOptionImages);
  let answerRaw = firstValue(input, [
    'answer', 'correctAnswer', 'correct', 'key', 'answerKey', 'correctOption', 'answerText',
    '答案', '正确答案', '参考答案', '标准答案', '正确选项', '答案选项'
  ]);
  let explanation = clean(firstValue(input, ['explanation', 'analysis', 'parse', '解析', '分析', '解答', '说明', '详解', '答案解析']));
  let type = firstValue(input, ['type', 'questionType', 'qtype', '题型', '类型', '题目类型']);
  let imageUrl = clean(firstValue(input, ['imageUrl', 'image', 'img', '图片', '题图', '图像']));
  let explanationImageUrl = clean(firstValue(input, [
    'explanationImageUrl', 'analysisImageUrl', 'analysisImage', '解析图片', '解析图'
  ]));
  let answerAlt = firstValue(input, ['answerAlt', 'alternatives', 'altAnswers', 'acceptAnswers', '备选答案', '其他答案']);

  if (!question) return null;

  // 题干里塞了选项时拆出来；只有没有独立选项列时才覆盖。
  const inline = splitInlineOptions(question);
  if (inline.options.length >= 2) {
    question = inline.before;
    if (!options.length) options = inline.options;
  }

  // 题干/选项行尾带“答案：A”的情况，先拆答案，再重新拆选项。
  if (answerRaw == null || clean(answerRaw) === '') {
    const ae = extractAnswerExplanation(question);
    if (ae && ae.answer) {
      answerRaw = ae.answer;
      question = ae.before;
      if (!explanation && ae.explanation) explanation = ae.explanation;
      const again = splitInlineOptions(question);
      if (again.options.length >= 2 && !options.length) {
        question = again.before;
        options = again.options;
      }
    }
  }

  // 去掉题号与题首分值标记（如“1.（3分）……”），只保留题干；题号/分值对刷题没有意义。
  question = clean(question)
    .replace(/^\s*(?:题目|题干|问题)\s*[:：]\s*/, '')
    .trim();
  question = stripLeadingScore(question);
  question = question.replace(Q_START_RE, '').trim();
  question = stripLeadingScore(question);

  const typePrefix = question.match(/^\s*[\[【（(]\s*(单选题|多选题|判断题|填空题|单项选择题|多项选择题|是非题|简答题|问答题|单选|多选|判断|填空)\s*[\]】）)]\s*/);
  if (typePrefix) {
    if (!type) type = typePrefix[1];
    question = question.slice(typePrefix[0].length).trim();
  }

  // 独立选项列可能是以 |、换行或 A. 分隔的一整段文本。
  if (!options.length) options = splitCombinedOptions(optionInput);
  options = options.map(clean).slice(0, MAX_OPTIONS);
  // JSON 往返时保留图片选项的空文本占位；普通表格仍过滤空列，避免空白选项。
  if (!hasOptionImages) options = options.filter(Boolean);

  const judgeAnswer = judgeValue(answerRaw);
  const judgeOptions = isJudgeOptions(options);
  let normalizedType = normalizeType(type);
  if ((judgeOptions || (judgeAnswer !== null && options.length <= 1)) && (!normalizedType || normalizedType === 'single' || normalizedType === 'judge')) {
    normalizedType = 'judge';
  }
  if (!normalizedType) {
    if (options.length) {
      const idx = answerRaw != null ? answerIndices(answerRaw, options.length, options) : [];
      normalizedType = idx.length > 1 ? 'multiple' : 'single';
    } else {
      normalizedType = clean(answerRaw) ? 'fill' : 'single';
    }
  }
  if (normalizedType === 'single' && options.length && answerRaw != null) {
    const idx = answerIndices(answerRaw, options.length, options);
    if (idx.length > 1) normalizedType = 'multiple';
  }
  if (normalizedType === 'single' && !options.length && clean(answerRaw)) normalizedType = 'fill';

  let answer = '';
  let finalOptions = options;
  let finalAlt = [];
  if (normalizedType === 'judge') {
    if (!judgeOptions) finalOptions = ['正确', '错误'];
    let value = judgeValue(answerRaw);
    if (value == null && answerRaw != null) {
      const idx = answerIndices(answerRaw, finalOptions.length, finalOptions);
      if (idx.length) value = idx[0] === 0;
    }
    answer = value === true ? '正确' : (value === false ? '错误' : '');
  } else if (normalizedType === 'fill') {
    finalOptions = [];
    const cleanFill = value => cleanAnswerValue(value).replace(/[。．]+$/g, '').trim();
    const parts = String(Array.isArray(answerRaw) ? answerRaw.join('|') : (answerRaw == null ? '' : answerRaw))
      .split(/\s*\|\s*|\n+/)
      .map(cleanFill)
      .filter(Boolean);
    answer = parts[0] || '';
    finalAlt = parts.slice(1);
    if (answerAlt != null && clean(answerAlt) !== '') {
      const extra = Array.isArray(answerAlt) ? answerAlt : String(answerAlt).split(/\s*\|\s*|\n+/);
      extra.forEach(item => {
        const value = cleanFill(item);
        if (value && value !== answer && !finalAlt.includes(value)) finalAlt.push(value);
      });
    }
  } else {
    const idx = answerIndices(answerRaw, finalOptions.length, finalOptions);
    answer = idx.map(n => markerText(n)).join(',');
  }

  return {
    type: normalizedType,
    question: clean(question),
    options: finalOptions,
    answer,
    answerAlt: finalAlt,
    explanation: clean(explanation),
    imageUrl,
    optionImages: (normalizedType === 'judge' || normalizedType === 'fill')
      ? []
      : finalOptions.map((_, index) => optionImages[index] || ''),
    explanationImageUrl
  };
}

function parseSheet(rows) {
  const cleanRows = (Array.isArray(rows) ? rows : [])
    .map(row => rowCells(row).map(value => clean(value)))
    .filter(row => row.some(value => value !== ''));
  if (!cleanRows.length) return { questions: [], answers: new Map(), answerRows: new Map(), headerFound: false };

  const header = detectHeaderRow(cleanRows);
  if (!header) {
    // 无表头的“题号 / 答案 / 解析”答案页：题干在另一个 sheet，靠题号回填。
    const answerOnly = cleanRows.length && cleanRows.every(row =>
      row.length >= 2
      && /^[0-9]{1,6}$/.test(clean(row[0]))
      && looksLikeAnswerCell(row[1])
    );
    if (answerOnly) {
      const answers = new Map();
      const answerRows = new Map();
      cleanRows.forEach((row, index) => {
        const serial = clean(row[0]);
        const entry = {
          answer: clean(row[1]),
          explanation: clean(row[2] || '')
        };
        answers.set(serial, entry);
        answerRows.set(String(index + 1), entry);
      });
      return { questions: [], answers, answerRows, headerFound: false };
    }
    return { questions: [], answers: new Map(), answerRows: new Map(), headerFound: false };
  }
  const columns = rolesToColumns(header.roles);
  const questionCol = columns.one.get('question');
  const answerCol = columns.one.get('answer');
  const serialCol = columns.one.get('serial');
  const optionsCol = columns.one.get('options');
  const hasQuestion = questionCol !== undefined;
  if (!hasQuestion) {
    const answers = new Map();
    const answerRows = new Map();
    if (answerCol !== undefined) {
      for (let i = header.index + 1; i < cleanRows.length; i++) {
        const row = cleanRows[i];
        if (isSummaryRow(row, null, serialCol)) continue;
        const answer = clean(row[answerCol]);
        if (!answer) continue;
        const entry = {
          answer,
          explanation: columns.one.has('explanation') ? clean(row[columns.one.get('explanation')]) : ''
        };
        if (serialCol !== undefined) {
          const serial = clean(row[serialCol]);
          if (serial) answers.set(serial, entry);
        }
        answerRows.set(String(i - header.index), entry);
      }
    }
    return { questions: [], answers, answerRows, headerFound: true };
  }

  const questions = [];
  const answers = new Map();
  const answerRows = new Map();
  for (let i = header.index + 1; i < cleanRows.length; i++) {
    const row = cleanRows[i];
    if (isSummaryRow(row, questionCol, serialCol)) continue;
    const nonEmpty = row.filter(value => value !== '');
    if (nonEmpty.length && nonEmpty.every(value => /^:?-{3,}:?$/.test(value))) continue;
    // 表格中间重复出现的表头行也不能当成题目。
    if (headerRole(row[questionCol]) === 'question') continue;
    const question = clean(row[questionCol]);
    if (!question) continue;
    const optionValues = columns.options.map(item => clean(row[item.index])).filter(Boolean);
    const combinedOptions = optionsCol !== undefined ? clean(row[optionsCol]) : '';
    let answerValue = answerCol === undefined ? '' : row[answerCol];
    // 判断题常把「正确/错误」写在选项 A 列，答案列反而留空。
    if (!clean(answerValue) && optionValues.length === 1 && isJudgeToken(optionValues[0])) {
      answerValue = optionValues[0];
    }
    const raw = {
      question,
      options: optionValues.length ? optionValues : combinedOptions,
      type: columns.one.has('type') ? row[columns.one.get('type')] : '',
      answer: answerValue,
      explanation: columns.one.has('explanation') ? row[columns.one.get('explanation')] : '',
      imageUrl: columns.one.has('image') ? row[columns.one.get('image')] : ''
    };
    const parsed = normalizeRawQuestion(raw);
    if (!parsed) continue;
    if (serialCol !== undefined) parsed._serial = clean(row[serialCol]);
    parsed._rowIndex = i - header.index;
    questions.push(parsed);
    if (answerCol !== undefined) {
      const answer = clean(row[answerCol]);
      if (answer) {
        const entry = {
          answer,
          explanation: columns.one.has('explanation') ? clean(row[columns.one.get('explanation')]) : ''
        };
        if (serialCol !== undefined) answers.set(clean(row[serialCol]), entry);
        answerRows.set(String(i - header.index), entry);
      }
    }
  }
  return { questions, answers, answerRows, headerFound: true };
}

function looksLikeAnswerCell(value) {
  const s = clean(value);
  if (!s || s.length > 80) return false;
  if (/^[A-Ha-h](?:\s*[，,、;；/|]\s*[A-Ha-h])*$/.test(s)) return true;
  if (/^[0-9]{1,3}(?:\s*[，,、;；/|]\s*[0-9]{1,3})*$/.test(s)) return true;
  return isJudgeToken(s);
}

function looksLikeExplanationCell(value) {
  const s = clean(value);
  return s.length > 12 || /[。；;，,：:]/.test(s);
}

function parsePositionalRows(rows) {
  const cleanRows = (Array.isArray(rows) ? rows : [])
    .map(row => rowCells(row).map(value => clean(value)))
    .filter(row => row.some(value => value !== ''));
  if (!cleanRows.length) return [];

  let width = 0;
  cleanRows.slice(0, 30).forEach(row => { width = Math.max(width, row.length); });
  if (width < 2) return [];

  // 第一列是纯序号时先去掉，避免把序号当成题干/题型。
  let serialOffset = 0;
  if (width >= 4) {
    const sample = cleanRows.slice(0, 30).filter(row => clean(row[0]) !== '');
    const numeric = sample.filter(row => /^[0-9]{1,6}$/.test(clean(row[0]))).length;
    if (sample.length >= 1 && numeric >= sample.length * 0.7) serialOffset = 1;
  }

  const out = [];
  cleanRows.forEach(row => {
    const values = row.slice(serialOffset);
    if (!values.some(value => clean(value) !== '')) return;
    if (isSummaryRow(values, null, null)) return;
    const n = values.length;
    let type = '';
    let question = '';
    let optionValues = [];
    let answer = '';
    let explanation = '';

    // 一脚踩空型：判断题/填空题只填了题干和答案两列，后面列全空。
    const afterQuestion = values.slice(1).map(clean).filter(Boolean);
    const firstAfter = afterQuestion[0] || '';
    const restAfter = afterQuestion.slice(1);
    const sparseAnswer = !normalizeType(values[0]) && afterQuestion.length > 0
      && (isJudgeToken(firstAfter) || looksLikeAnswerCell(firstAfter))
      && (afterQuestion.length === 1 || restAfter.every(value => looksLikeExplanationCell(value)));
    if (sparseAnswer) {
      question = values[0];
      answer = firstAfter;
      explanation = restAfter.join(' ');
    } else if (normalizeType(values[0])) {
      type = values[0];
      if (n >= 8) {
        question = values[1];
        optionValues = values.slice(2, 6);
        answer = values[6];
        explanation = values[7];
      } else if (n === 7) {
        question = values[1];
        optionValues = values.slice(2, 6);
        answer = values[6];
      } else if (n === 6) {
        question = values[1];
        if (looksLikeAnswerCell(values[4]) && values[5] && !looksLikeAnswerCell(values[5])) {
          optionValues = values.slice(2, 4);
          answer = values[4];
          explanation = values[5];
        } else if ((/^[A-Ha-h](?:\s*[，,、;；/|]\s*[A-Ha-h])*$/.test(clean(values[5])) || isJudgeToken(values[5]))
          && answerIndices(values[5], 3, values.slice(2, 5)).length) {
          optionValues = values.slice(2, 5);
          answer = values[5];
        } else {
          optionValues = values.slice(2, 6);
        }
      } else if (n === 5) {
        question = values[1];
        if (looksLikeAnswerCell(values[4]) && answerIndices(values[4], 2, values.slice(2, 4)).length) {
          optionValues = values.slice(2, 4);
          answer = values[4];
        } else {
          optionValues = values.slice(2, 5);
        }
      } else if (n === 4) {
        question = values[1];
        if (looksLikeAnswerCell(values[3]) && answerIndices(values[3], 1, [values[2]]).length) {
          optionValues = [values[2]];
          answer = values[3];
        } else {
          optionValues = values.slice(2, 4);
        }
      } else if (n === 3) {
        question = values[1];
        answer = values[2];
      } else {
        question = values[1] || '';
      }
    } else if (n >= 8) {
      question = values[0];
      optionValues = values.slice(1, 5);
      answer = values[5];
      explanation = values[6];
    } else if (n === 7) {
      question = values[0];
      optionValues = values.slice(1, 5);
      answer = values[5];
      explanation = values[6];
    } else if (n === 6) {
      question = values[0];
      optionValues = values.slice(1, 5);
      answer = values[5];
    } else if (n === 5) {
      // 常见两种：题目+A/B/C/D；或题目+A/B+答案+解析。
      if (looksLikeAnswerCell(values[3]) && (!values[4] || looksLikeExplanationCell(values[4]))) {
        question = values[0];
        optionValues = values.slice(1, 3);
        answer = values[3];
        explanation = values[4];
      } else {
        question = values[0];
        optionValues = values.slice(1, 5);
      }
    } else if (n === 4) {
      question = values[0];
      if (looksLikeAnswerCell(values[3]) && answerIndices(values[3], 2, values.slice(1, 3)).length) {
        optionValues = values.slice(1, 3);
        answer = values[3];
      } else {
        optionValues = values.slice(1, 4);
      }
    } else if (n === 3) {
      question = values[0];
      optionValues = values.slice(1, 3);
    } else if (n === 2) {
      question = values[0];
      answer = values[1];
    } else {
      question = values[0];
    }

    const parsed = normalizeRawQuestion({
      type,
      question,
      options: optionValues,
      answer,
      explanation,
      imageUrl: ''
    });
    if (parsed) {
      parsed._rowIndex = out.length + 1;
      out.push(parsed);
    }
  });
  return out;
}

function parseTableRows(rows, options) {
  const result = parseSheet(rows);
  if (result.questions.length) return result.questions;
  if (result.headerFound) return [];
  if (options && options.allowPositional === false) return [];
  if (isMetadataTable(rows)) return [];
  return parsePositionalRows(rows);
}

function fillAnswers(questions, answerMaps) {
  if (!questions.length || !answerMaps.length) return;
  questions.forEach(q => {
    let entry = null;
    for (const map of answerMaps) {
      if (q._serial) entry = map.bySerial.get(q._serial) || null;
      if (!entry && q._rowIndex) entry = map.byRow.get(String(q._rowIndex)) || null;
      if (entry) break;
    }
    if (!entry) return;
    const rawAnswer = typeof entry === 'string' ? entry : entry.answer;
    const rawExplanation = typeof entry === 'string' ? '' : (entry.explanation || '');
    if (!q.answer && rawAnswer) {
      const filled = normalizeRawQuestion({ ...q, answer: rawAnswer });
      if (filled && filled.answer) {
        q.answer = filled.answer;
        q.type = filled.type;
        q.options = filled.options.length ? filled.options : q.options;
      }
    }
    if (!q.explanation && rawExplanation) q.explanation = rawExplanation;
  });
}

function dedupe(questions) {
  const seen = new Set();
  return questions.filter(q => {
    if (!q) return false;
    const key = [q.type, q.question, (q.options || []).join('\u0001'), q.answer || '', q.imageUrl || ''].join('\u0002');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function finalize(questions) {
  const out = dedupe(questions)
    .filter(q => q && q.question)
    .map(q => {
      delete q._serial;
      delete q._rowIndex;
      delete q._sheet;
      return q;
    });
  return out;
}

function parseWorkbook(sheets) {
  const list = Array.isArray(sheets) ? sheets : [];
  let parsed = [];
  const answerMaps = [];
  let headerFound = false;
  let fallback = null;

  list.forEach(sheet => {
    const rows = sheet && Array.isArray(sheet.rows) ? sheet.rows : [];
    const result = parseSheet(rows);
    if (result.headerFound) headerFound = true;
    if (result.questions.length) parsed.push(...result.questions);
    if (result.answers.size || result.answerRows.size) {
      answerMaps.push({ bySerial: result.answers, byRow: result.answerRows });
    }
    if (!result.headerFound && !fallback) {
      const width = rows.reduce((max, row) => Math.max(max, rowCells(row).length), 0);
      if (width >= 2) fallback = rows;
    }
  });

  if (!parsed.length && !answerMaps.length && fallback) parsed = parsePositionalRows(fallback);
  fillAnswers(parsed, answerMaps);
  return { name: '', questions: finalize(parsed) };
}

function parseDelimitedRows(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field); field = '';
    } else if (ch === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else if (ch === '\r') {
      // skip
    } else {
      field += ch;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function detectDelimiter(text) {
  const firstLine = text.split('\n').find(line => line.trim() !== '') || '';
  const sep = firstLine.match(/^\s*sep\s*=\s*([,;\t|])/i);
  if (sep) return sep[1];
  const sample = text.split('\n').slice(0, 10).join('\n');
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestCount = 0;
  candidates.forEach(delimiter => {
    let count = 0;
    let quoted = false;
    for (let i = 0; i < sample.length; i++) {
      const ch = sample[i];
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === delimiter) count++;
    }
    if (count > bestCount) { best = delimiter; bestCount = count; }
  });
  return best;
}

function parseDelimited(text) {
  let source = String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!source.trim()) return { name: '', questions: [] };
  source = source.replace(/^\s*sep\s*=\s*[,;\t|]\s*\n/i, '');
  const delimiter = detectDelimiter(source);
  let rows = parseDelimitedRows(source, delimiter);
  if (delimiter === '|') {
    rows = rows.map(row => row.map(value => value.trim()));
  }
  let questions = parseTableRows(rows, { allowPositional: true });
  if (!questions.length) questions = parseText(source).questions;
  return { name: '', questions: finalize(questions) };
}

function markdownCells(line) {
  let value = String(line || '').trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|')) value = value.slice(0, -1);
  return value.split('|').map(cellValue => clean(cellValue).replace(/^[*_`]+|[*_`]+$/g, '').trim());
}

function isMarkdownSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function extractMarkdownTables(text) {
  const lines = String(text || '').split('\n');
  const tables = [];
  const kept = lines.slice();
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!/\|/.test(lines[i]) || !isMarkdownSeparator(lines[i + 1])) continue;
    const rows = [markdownCells(lines[i])];
    kept[i] = '';
    kept[i + 1] = '';
    let j = i + 2;
    while (j < lines.length && /\|/.test(lines[j]) && lines[j].trim() !== '') {
      rows.push(markdownCells(lines[j]));
      kept[j] = '';
      j++;
    }
    tables.push(rows);
    i = j - 1;
  }
  return { tables, text: kept.join('\n') };
}

function splitByAnswer(lines) {
  const answerIndexes = [];
  lines.forEach((line, index) => {
    if (extractAnswerExplanation(line)) answerIndexes.push(index);
  });
  if (answerIndexes.length <= 1) return [lines];
  const result = [];
  let start = 0;
  answerIndexes.forEach(index => {
    let end = index + 1;
    // 答案下一行经常是“解析：...”，把它留在当前题，而不是算到下一题。
    if (end < lines.length && extractExplanation(lines[end])) end++;
    result.push(lines.slice(start, end));
    start = end;
  });
  if (start < lines.length) result.push(lines.slice(start));
  return result;
}

// 按题型分区标题（如“一、单项选择题”）切段，标题行本身不再作为题目参与解析。
function splitSections(lines) {
  const sections = [];
  let current = { type: '', lines: [] };
  const push = () => {
    if (current.lines.some(raw => cleanLine(raw) !== '')) sections.push(current);
  };
  (Array.isArray(lines) ? lines : []).forEach(raw => {
    const type = sectionTypeFromLine(raw);
    if (type) {
      push();
      current = { type, lines: [] };
      return;
    }
    current.lines.push(raw);
  });
  push();
  return sections;
}

function splitPlainBlocks(text, sectionType) {
  const lines = String(text || '').split('\n').map(cleanLine);
  const blocks = [];
  let current = [];
  const flush = () => {
    if (!current.length) return;
    blocks.push(current);
    current = [];
  };
  lines.forEach(line => {
    if (!line) { flush(); return; }
    current.push(line);
  });
  flush();

  const split = [];
  blocks.forEach(block => {
    const answerCount = block.filter(line => extractAnswerExplanation(line)).length;
    if (answerCount >= 2) splitByAnswer(block).forEach(item => split.push(item));
    else split.push(block);
  });
  return split.map(lines => ({ lines, type: sectionType || '', numbered: false, serial: null }));
}

function splitNumberedBlocks(text, sectionType) {
  const lines = String(text || '').split('\n').map(cleanLine);
  const blocks = [];
  let current = null;
  let currentNumbered = false;
  let currentSerial = null;
  const push = () => {
    if (current && current.length) {
      blocks.push({ lines: current, type: sectionType || '', numbered: currentNumbered, serial: currentSerial });
    }
  };

  lines.forEach(line => {
    if (!line) return;
    if (Q_START_RE.test(line)) {
      const serial = serialFromQuestionLine(line);
      const hasAnswer = current && current.some(item => extractAnswerExplanation(item));
      const hasLetterOption = current && current.some(item => looksLikeOptionLine(item));
      const numericAnswer = /^\s*[0-9]+(?:(?:\s*[，,、;；/|]\s*|\s+)[0-9]+)+\s*$/.test(cleanLine(line));
      const isOption = current && currentNumbered && !hasAnswer && (
        (!hasLetterOption && isShortNumberedLine(line)) || (hasLetterOption && numericAnswer)
      );
      if (!current || hasAnswer || !isOption) {
        push();
        current = [line];
        currentNumbered = true;
        currentSerial = serial;
      } else {
        current.push(line);
      }
    } else {
      if (!current) { current = []; currentNumbered = false; currentSerial = null; }
      current.push(line);
    }
  });
  push();
  return blocks;
}

function parseBlock(lines, numbered, imageMap, sectionType, parseOptions) {
  const cleanLines = (Array.isArray(lines) ? lines : []).map(cleanLine).filter(Boolean);
  if (!cleanLines.length) return null;
  const isFigureCaptionLine = line => /^(?:图|圖|Figure|Fig\.?)\s*\d+(?:\s*[-—－.．]\s*\d+)?\s*[：:、.．]?\s+\S.{0,80}$/i.test(line);
  const isBareFigureLabel = line => /^(?:图|圖|Figure|Fig\.?)\s*\d+(?:\s*[-—－.．]\s*\d+)?$/i.test(line);

  // 无分隔符的连续选项（A选项 / B选项）需要先确认整块是否像选项序列。
  const tightSeq = cleanLines
    .map(line => {
      const m = line.match(OPTION_TIGHT_RE);
      if (!m) return -1;
      return markerIndex(m[1]);
    })
    .filter(n => n >= 0);
  const tightOk = tightSeq.length >= 2 && tightSeq[0] === 0
    && tightSeq.every((n, i) => i === 0 || n === tightSeq[i - 1] + 1);

  let question = '';
  let answer = '';
  let explanation = '';
  let explicitType = normalizeType(sectionType) || '';
  let options = [];
  let imageUrl = '';
  let sawImage = false;
  let inQuestion = true;
  let answerPending = false;
  let answerAltList = [];
  let first = true;

  for (const rawLine of cleanLines) {
    let line = rawLine.trim();
    if (!line) continue;

    // 试卷末尾的“试卷到此结束，请认真检查”等页脚不能并入最后一题。
    if (isExamEndLine(line)) break;

    // Word 图片在正文中的占位标记：图片归当前题，不进入题干/选项文本。
    const imageMarkers = [...line.matchAll(IMAGE_MARKER_RE)];
    if (imageMarkers.length) {
      sawImage = true;
      for (const marker of imageMarkers) {
        const src = imageMap && imageMap[Number(marker[1])];
        if (src && !imageUrl) imageUrl = src;
      }
      line = line.replace(/\[\[QUIZ_IMAGE:\d+\]\]/g, '').trim();
      if (!line) continue;
    }

    const typeLine = line.match(/^(?:题型|类型|题目类型|question\s*type|type)\s*[:：]\s*(.+)$/i);
    if (typeLine) {
      explicitType = normalizeType(typeLine[1]) || explicitType;
      continue;
    }

    const bracketType = line.match(/^\s*[\[【（(]\s*(单选题|多选题|判断题|填空题|单项选择题|多项选择题|是非题|简答题|问答题|单选|多选|判断|填空)\s*[\]】）)]\s*/);
    if (bracketType) {
      explicitType = normalizeType(bracketType[1]) || explicitType;
      line = line.slice(bracketType[0].length).trim();
      if (!line) continue;
    }

    if (first) {
      line = stripLeadingScore(line);
      if (Q_START_RE.test(line)) line = line.replace(Q_START_RE, '').trim();
      line = stripLeadingScore(line);
      first = false;
      if (!line) continue;
    }

    const bracketTypeAfterNumber = line.match(/^\s*[\[【（(]\s*(单选题|多选题|判断题|填空题|单项选择题|多项选择题|是非题|简答题|问答题|单选|多选|判断|填空)\s*[\]】）)]\s*/);
    if (bracketTypeAfterNumber) {
      explicitType = normalizeType(bracketTypeAfterNumber[1]) || explicitType;
      line = line.slice(bracketTypeAfterNumber[0].length).trim();
      if (!line) continue;
    }
    const typeLineAfterNumber = line.match(/^(?:题型|类型|题目类型|question\s*type|type)\s*[:：]\s*(.+)$/i);
    if (typeLineAfterNumber) {
      const typeValue = typeLineAfterNumber[1].trim();
      const typeToken = typeValue.split(/\s+/)[0] || '';
      const parsedType = normalizeType(typeToken);
      if (parsedType) {
        explicitType = parsedType;
        line = typeValue.slice(typeToken.length).trim();
      } else {
        line = typeValue;
      }
      if (!line) continue;
    }

    if (/^(?:答案|正确答案|参考答案|标准答案|正确选项|答案选项)\s*[:：]?$/.test(line)) {
      answerPending = true;
      inQuestion = false;
      continue;
    }

    const answerPart = extractAnswerExplanation(line);
    if (answerPart) {
      if (answerPart.answer) {
        answer = answerPart.answer;
        answerPending = false;
      } else {
        answerPending = true;
      }
      if (answerPart.explanation) explanation = answerPart.explanation;
      line = answerPart.before;
      if (!line) { inQuestion = false; continue; }
    }

    if (answerPending && line) {
      const pendingExplanation = extractExplanation(line);
      const pendingOption = matchOptionLine(line, false);
      const pendingAnswerLine = /^(?:[A-Ha-h]|[甲乙丙丁戊己庚辛壬癸]|[①-⑩])(?:(?:\s*[，,、;；/|]\s*|\s+)(?:[A-Ha-h]|[甲乙丙丁戊己庚辛壬癸]|[①-⑩]))+$/.test(toHalfWidth(line));
      if (!pendingExplanation && !Q_START_RE.test(line) && (!pendingOption || pendingAnswerLine)) {
        answer = cleanAnswerValue(line);
        answerPending = false;
        inQuestion = false;
        continue;
      }
      answerPending = false;
    }

    const explanationPart = extractExplanation(line);
    if (explanationPart) {
      explanation = explanationPart.explanation || explanation;
      line = explanationPart.before;
      if (!line) continue;
    }

    const inline = splitInlineOptions(line);
    if (inline.options.length >= 2 && (inQuestion || options.length)) {
      const beforeInline = clean(inline.before
        .replace(/^\s*(?:选项|备选项|选项列表)\s*[:：]\s*/i, '')
        .replace(/\s*(?:选项|备选项|选项列表)\s*[:：]\s*$/i, ''));
      if (beforeInline) {
        if (inQuestion) question += (question ? ' ' : '') + beforeInline;
        else if (!answer) explanation += (explanation ? ' ' : '') + beforeInline;
      }
      options = inline.options;
      inQuestion = false;
      continue;
    }

    // 无编号题库里常见的“1. 80 / 2. 443”数字选项；只在本块已经开始题干后识别。
    const numericOption = line.match(/^\s*([1-9])\s*[.、．)）]\s*(.+)$/);
    if (numericOption && question && !answer && (!options.length || Number(numericOption[1]) === options.length + 1)) {
      options.push(clean(numericOption[2]));
      inQuestion = false;
      continue;
    }

    const spacedMarkerAnswer = /^[A-Ha-h](?:\s+[A-Ha-h])+$/.test(toHalfWidth(line));
    const listedMarkerAnswer = /^[A-Ha-h](?:\s*[，,、;；/|]\s*[A-Ha-h])*$/.test(toHalfWidth(line));
    const compactMarkerAnswer = /^[A-Ha-h]{2,}$/.test(toHalfWidth(line));
    const compactChineseMarkerAnswer = /^[甲乙丙丁戊己庚辛壬癸①-⑩]{2,}$/.test(toHalfWidth(line));
    const singleChineseMarkerAnswer = /^[甲乙丙丁戊己庚辛壬癸①-⑩]$/.test(toHalfWidth(line));
    const chineseAnswerRaw = toHalfWidth(line);
    const listedChineseMarkerAnswer = /^[甲乙丙丁戊己庚辛壬癸①-⑩](?:\s*[，,、;；/|]\s*[甲乙丙丁戊己庚辛壬癸①-⑩])+$/.test(chineseAnswerRaw)
      && new Set(chineseAnswerRaw.split(/[，,、;；/|]/).map(item => item.trim()).filter(Boolean)).size > 1;
    const numericMarkerAnswer = /^[0-9]+(?:(?:\s*[，,、;；/|]\s*|\s+)[0-9]+)*$/.test(toHalfWidth(line));
    if (!answer && options.length && (spacedMarkerAnswer || listedMarkerAnswer || compactMarkerAnswer || compactChineseMarkerAnswer || singleChineseMarkerAnswer || listedChineseMarkerAnswer || numericMarkerAnswer)) {
      answer = cleanAnswerValue(line);
      inQuestion = false;
      continue;
    }

    const option = matchOptionLine(line, tightOk && !!question);
    if (option) {
      options.push(option.text);
      inQuestion = false;
      continue;
    }

    if (!answer && isJudgeToken(line) && (!options.length || isJudgeOptions(options) || explicitType === 'judge')) {
      answer = cleanAnswerValue(line);
      inQuestion = false;
      continue;
    }

    if (/^(?:选项|备选项|选项列表)\s*[:：]?$/.test(line)) {
      inQuestion = false;
      continue;
    }

    if (inQuestion) {
      // 紧跟题图的说明性图注（“图1 图形序列规律示意”）不是题干；裸“图1”保留旧行为。
      if (sawImage && isFigureCaptionLine(line)) continue;
      question += (question ? ' ' : '') + line;
    } else if (answer) {
      explanation += (explanation ? ' ' : '') + line;
    } else if (options.length) {
      // 选项后的题图说明不能接到最后一个选项里。
      if (sawImage && (isFigureCaptionLine(line) || isBareFigureLabel(line))) continue;
      // 选项换行：接到最后一个选项，避免把续行丢掉。
      options[options.length - 1] = `${options[options.length - 1]} ${line}`.trim();
    }
  }

  if (!numbered && !answer && options.length === 0 && !explicitType) return null;
  if (!question.trim()) return null;
  // 封面、考查范围、姓名/班级栏、章节标题等通常没有选项和答案；即使被编号切块也要丢弃。
  // 保留少量“只有题干、暂时没写答案”的问答题，避免把正常的待补答案题目误删。
  const hasBlank = /[（(]\s*[)）]|_{2,}|＿{2,}|…{2,}/.test(question);
  const keepPending = !!explicitType || !!(parseOptions && parseOptions.keepUnanswered) || hasBlank;
  if (!answer && options.length === 0 && !keepPending
    && !(/[?？]\s*$/.test(question) || /[（(]\s*[)）]\s*$/.test(question))) {
    return null;
  }

  const answerIndicesList = answerIndices(answer, options.length, options);
  let type = explicitType || normalizeType('');
  if (isJudgeOptions(options) && (!type || type === 'single' || type === 'judge')) type = 'judge';
  if (!type) {
    if (isJudgeToken(answer) && (options.length === 0 || options.length === 1 || isJudgeOptions(options))) type = 'judge';
    else if (!options.length) type = answer ? 'fill' : 'single';
    else type = answerIndicesList.length > 1 ? 'multiple' : 'single';
  } else if (type === 'single' && answerIndicesList.length > 1) {
    type = 'multiple';
  }
  if (type === 'judge') {
    if (!isJudgeOptions(options)) options = ['正确', '错误'];
    const value = judgeValue(answer);
    if (value !== null) answer = value ? '正确' : '错误';
    else {
      const idx = answerIndices(answer, options.length, options);
      if (idx.length) answer = idx[0] === 0 ? '正确' : '错误';
    }
  } else if (type === 'fill') {
    const parts = answer.split(/\s*\|\s*|\n+/)
      .map(value => cleanAnswerValue(value).replace(/[。．]+$/g, ''))
      .filter(Boolean);
    answer = parts[0] || '';
    answerAltList = parts.slice(1);
  } else {
    answer = answerIndices(answer, options.length, options)
      .map(n => markerText(n))
      .join(',');
  }

  return {
    type,
    question: clean(question).replace(/^\s*(?:题目|题干|问题)\s*[:：]\s*/, ''),
    options: options.map(clean).filter(Boolean),
    answer: clean(answer),
    answerAlt: answerAltList,
    explanation: clean(explanation),
    imageUrl
  };
}

// 正文文本解析为未 finalize 的题目列表（保留题号等内部字段，供 Word 回填答案）。
function parsePlainTextRaw(text, imageMap, parseOptions) {
  const source = String(text || '');
  const sections = splitSections(source.split('\n').map(cleanLine));
  const hasNumber = sections.some(section => section.lines.some(line => {
    const trimmed = cleanLine(line);
    return !!trimmed && Q_START_RE.test(trimmed);
  }));
  const blocks = [];
  sections.forEach(section => {
    const sectionText = section.lines.join('\n');
    const part = hasNumber
      ? splitNumberedBlocks(sectionText, section.type)
      : splitPlainBlocks(sectionText, section.type);
    blocks.push(...part);
  });
  const out = [];
  blocks.forEach(block => {
    const parsed = parseBlock(block.lines, block.numbered, imageMap, block.type, parseOptions);
    if (!parsed) return;
    if (block.serial) parsed._serial = String(block.serial);
    parsed._rowIndex = out.length + 1;
    out.push(parsed);
  });
  return out;
}

function parsePlainText(text, imageMap) {
  return finalize(parsePlainTextRaw(text, imageMap));
}

function isAnswerSectionHeadingLine(line) {
  const raw = cleanLine(line);
  if (!raw || /结束\s*[。.!！]?$/.test(raw)) return false;
  const s = clean(raw.replace(/^[\s【\[*_—\-=#]+/, '').replace(/[\s】\]*_—\-=#]+$/, ''));
  return !!s && ANSWER_SECTION_HEADING_RE.test(s);
}

// Word 末尾常带“参考答案 / 评分标准 / 逐题解析”。这些内容不是题目，
// 留在正文里会被并进最后一题，导致答案和解析错位；只从已经出现多道题之后截断，
// 并把截出来的答案区交给 parseAnswerKeyTail 回填答案与解析。
function splitTrailingAnswerSection(text) {
  const source = String(text == null ? '' : text);
  const lines = source.split('\n');
  let questionSeen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = cleanLine(lines[i]);
    if (!line) continue;
    if (Q_START_RE.test(line) && !sectionTypeFromLine(line)) questionSeen++;
    if (questionSeen >= 2 && isAnswerSectionHeadingLine(line)) {
      return { body: lines.slice(0, i).join('\n'), tail: lines.slice(i) };
    }
  }
  return { body: source, tail: [] };
}

function stripTrailingAnswerSections(text) {
  return splitTrailingAnswerSection(text).body;
}

function isMarkerAnswerCell(value) {
  const s = clean(value);
  if (!s) return false;
  return /^[A-Ha-h](?:\s*[，,、;；/|]\s*[A-Ha-h])*$/.test(s) || isJudgeToken(s);
}

function isAnswerKeyNoiseLine(line) {
  const s = cleanLine(line);
  if (!s) return true;
  if (isExamEndLine(s)) return true;
  if (isAnswerSectionHeadingLine(s)) return true;
  if (/答案(?:与分值)?一览|参考答案速查表/.test(s)) return true;
  if (/^(?:题号|题型|分值|参考答案|答案|解析|答案解析)$/.test(s)) return true;
  return false;
}

function matchAnswerNumberLine(line) {
  const s = cleanLine(line);
  const m = s.match(/^\s*(?:第\s*([0-9０-９]+|[一二三四五六七八九十百千]+)\s*题|[（(【\[]\s*([0-9０-９]+|[一二三四五六七八九十百千]+)\s*[)）】\]]|([0-9０-９]{1,4})\s*[.、．)）】\]:：]|([一二三四五六七八九十百千]+)\s*[、.．)）])\s*(.*)$/);
  if (!m) return null;
  const raw = m[1] || m[2] || m[3] || m[4] || '';
  const serialNum = chineseNumberToInt(toHalfWidth(raw));
  if (!Number.isFinite(serialNum) || serialNum <= 0) return null;
  return { serial: String(serialNum), rest: clean(m[5] || '') };
}

function parseAnswerEntryContent(content) {
  const source = cleanLine(content);
  if (!source) return null;
  const ae = extractAnswerExplanation(source);
  if (ae) return { answer: cleanAnswerValue(ae.answer), explanation: clean(ae.explanation || '') };
  const ex = extractExplanation(source);
  let before = source;
  let explanation = '';
  if (ex) {
    before = ex.before;
    explanation = ex.explanation || '';
  }
  before = cleanAnswerValue(before);
  let answer = '';
  if (before) {
    const tokens = before.split(/[\s\u3000]+/).filter(Boolean);
    if (looksLikeAnswerCell(before)) answer = before;
    else if (tokens.length && isMarkerAnswerCell(tokens[0])) answer = tokens[0];
    else if (before.length <= 24 && !/[。；;]/.test(before)) answer = before;
  }
  return { answer, explanation };
}

// 一行多个答案的速查格式：`1.A 2.B 3.BC` 或 `1-5 ABCDA`。
function parseCompactAnswerLine(line) {
  const s = cleanLine(line);
  if (!s) return [];
  const range = s.match(/^(\d{1,4})\s*[-—~～至]\s*(\d{1,4})\s*[:：.、]?\s*(.+)$/);
  if (range) {
    const from = Number(range[1]);
    const to = Number(range[2]);
    const value = clean(range[3]).replace(/[\s,，;；、|]/g, '');
    if (Number.isFinite(from) && Number.isFinite(to) && to >= from && to - from <= 200 && value.length === to - from + 1) {
      const entries = [];
      for (let i = 0; i <= to - from; i++) entries.push({ serial: String(from + i), answer: value[i] });
      return entries;
    }
  }
  const re = /(?:^|[\s,，;；|])(\d{1,4})\s*[.、．)）:：]\s*([A-Ha-h]{1,6}|正确|错误|对|错|√|×)/g;
  const found = [];
  let m;
  while ((m = re.exec(s))) found.push({ serial: String(Number(m[1])), answer: m[2] });
  return found.length >= 2 ? found : [];
}

function parseAnswerKeyTail(tail) {
  const lines = Array.isArray(tail) ? tail : String(tail == null ? '' : tail).split('\n');
  const bySerial = new Map();
  let current = null;
  const flush = () => {
    if (!current) return;
    const content = current.parts.map(cleanLine).filter(Boolean).join(' ').trim();
    if (content && current.serial && !bySerial.has(current.serial)) {
      const entry = parseAnswerEntryContent(content);
      if (entry && (entry.answer || entry.explanation)) bySerial.set(current.serial, entry);
    }
    current = null;
  };
  lines.forEach(raw => {
    const line = cleanLine(raw);
    if (!line) return;
    if (isAnswerKeyNoiseLine(line)) return;
    const compact = parseCompactAnswerLine(line);
    if (compact.length) {
      flush();
      compact.forEach(item => {
        if (!bySerial.has(item.serial)) bySerial.set(item.serial, { answer: item.answer, explanation: '' });
      });
      return;
    }
    const start = matchAnswerNumberLine(line);
    if (start) {
      flush();
      current = { serial: start.serial, parts: start.rest ? [start.rest] : [] };
      return;
    }
    if (current) current.parts.push(line);
  });
  flush();
  return bySerial;
}

function mergeAnswerMaps(maps) {
  const bySerial = new Map();
  const byRow = new Map();
  const merge = (target, source) => {
    if (!source) return;
    source.forEach((entry, key) => {
      if (entry == null) return;
      const item = typeof entry === 'string' ? { answer: entry, explanation: '' } : entry;
      const prev = target.get(key) || { answer: '', explanation: '' };
      target.set(key, {
        answer: prev.answer || item.answer || '',
        explanation: prev.explanation || item.explanation || ''
      });
    });
  };
  maps.forEach(map => {
    merge(bySerial, map.bySerial);
    merge(byRow, map.byRow);
  });
  return { bySerial, byRow };
}

function parseText(text, imageMap) {
  let source = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  if (!source.trim()) return { name: '', questions: [] };
  const markdown = extractMarkdownTables(source);
  const tables = [];
  markdown.tables.forEach(rows => {
    tables.push(...parseTableRows(rows, { allowPositional: true }));
  });
  // 纯文本/Markdown 末尾附“参考答案”区时，同样截断并回填，避免混进最后一题。
  const split = splitTrailingAnswerSection(markdown.text);
  const tailAnswers = parseAnswerKeyTail(split.tail);
  const plain = parsePlainTextRaw(split.body, imageMap, { keepUnanswered: tailAnswers.size > 0 });
  const all = [...tables, ...plain];
  if (tailAnswers.size) fillAnswers(all, [{ bySerial: tailAnswers, byRow: new Map() }]);
  return { name: '', questions: finalize(all) };
}

function parseDocx(doc) {
  const source = doc && typeof doc === 'object' ? doc : { text: String(doc || '') };
  const out = [];
  const answerMaps = [];
  (Array.isArray(source.tables) ? source.tables : []).forEach(rows => {
    const sheet = parseSheet(rows);
    if (sheet.headerFound) {
      if (sheet.questions.length) out.push(...sheet.questions);
      if (sheet.answers.size || sheet.answerRows.size) {
        answerMaps.push({ bySerial: sheet.answers, byRow: sheet.answerRows });
      }
      return;
    }
    // 试卷基本信息、考生信息等表单/键值表不是题库；真正的无表头题库表仍按位置解析。
    if (isMetadataTable(rows)) return;
    const positional = parsePositionalRows(rows);
    if (positional.length) out.push(...positional);
  });
  const imageMap = Array.isArray(source.images) ? source.images : [];
  const split = splitTrailingAnswerSection(source.text || '');
  const tailAnswers = parseAnswerKeyTail(split.tail);
  if (tailAnswers.size) answerMaps.push({ bySerial: tailAnswers, byRow: new Map() });
  const bodyQuestions = parsePlainTextRaw(split.body, imageMap, { keepUnanswered: answerMaps.length > 0 });
  out.push(...bodyQuestions);
  const merged = mergeAnswerMaps(answerMaps);
  if (merged.bySerial.size || merged.byRow.size) fillAnswers(out, [merged]);
  return { name: '', questions: finalize(out) };
}

function parseJson(text) {
  const root = JSON.parse(String(text || '').replace(/^\uFEFF/, '').trim());
  let name = '';
  let list = [];
  if (Array.isArray(root)) list = root;
  else if (root && typeof root === 'object') {
    name = clean(root.name || root.bankName || '');
    if (!name && root.title && Array.isArray(root.questions)) name = clean(root.title);
    if (Array.isArray(root.questions)) list = root.questions;
    else if (root.questions && typeof root.questions === 'object') list = Object.values(root.questions);
    else if (Array.isArray(root.data)) list = root.data;
    else if (root.data && Array.isArray(root.data.questions)) list = root.data.questions;
    else if (root.data && root.data.questions && typeof root.data.questions === 'object') list = Object.values(root.data.questions);
    else if (root.data && Array.isArray(root.data.list)) list = root.data.list;
    else if (root.data && Array.isArray(root.data.items)) list = root.data.items;
    else if (Array.isArray(root.list)) list = root.list;
    else if (Array.isArray(root.items)) list = root.items;
    else if (Array.isArray(root.result)) list = root.result;
    else if (firstValue(root, ['question', 'title', 'stem', '题目', '题干'])) list = [root];
  }
  return {
    name,
    questions: finalize(list.map(item => normalizeRawQuestion(item)).filter(Boolean))
  };
}

function detectFormat(fileName, content) {
  const ext = String(fileName || '').split('.').pop().toLowerCase();
  if (['json', 'csv', 'tsv', 'txt', 'md', 'markdown', 'xlsx', 'xls', 'xlsm', 'docx'].includes(ext)) {
    return ext === 'markdown' ? 'md' : (ext === 'xlsm' ? 'xlsx' : ext);
  }
  const s = String(content || '').trim();
  if (!s) return '';
  if (s.startsWith('{') || s.startsWith('[')) return 'json';
  if (/^\s*\|.*\|/m.test(s) && /\|\s*:?-{3,}/.test(s)) return 'md';
  const lines = s.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 5);
  const withDelimiter = ch => lines.filter(line => line.includes(ch)).length;
  if (withDelimiter('\t') >= 2) return 'tsv';
  if (withDelimiter(',') >= 2 || withDelimiter(';') >= 2) return 'csv';
  return 'txt';
}

module.exports = {
  parseWorkbook,
  parseDelimited,
  parseText,
  parseDocx,
  parseJson,
  parseTableRows,
  normalizeRawQuestion,
  detectFormat,
  // 导出给测试/后续维护使用
  detectHeaderRow,
  splitInlineOptions,
  answerIndices
};
