'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const importer = require('../question-import');

test('TXT：编号 + 选项 + 答案 + 解析', () => {
  const qs = importer.parseText(`1. HTTP 默认端口是？
A. 80
B. 443
C. 21
D. 22
答案：A
解析：HTTP=80`).questions;
  assert.equal(qs.length, 1);
  assert.equal(qs[0].type, 'single');
  assert.equal(qs[0].question, 'HTTP 默认端口是？');
  assert.deepEqual(qs[0].options, ['80', '443', '21', '22']);
  assert.equal(qs[0].answer, 'A');
  assert.equal(qs[0].explanation, 'HTTP=80');
});

test('TXT：同行选项、多选答案和【答案】', () => {
  const qs = importer.parseText(`1. 下列哪些是 HTTP 方法？ A. GET B. POST C. PING D. DELETE 【答案】ABD 解析：PING 不是
2. TCP 是面向连接的协议
答案：正确`).questions;
  assert.equal(qs.length, 2);
  assert.equal(qs[0].type, 'multiple');
  assert.equal(qs[0].answer, 'A,B,D');
  assert.equal(qs[1].type, 'judge');
  assert.equal(qs[1].answer, '正确');
});

test('TXT：无编号、空行分块、中文/圈号答案', () => {
  const qs = importer.parseText(`以下哪个是水果？
甲、苹果
乙、石头
答案：甲

以下哪个是蔬菜？
① 白菜
② 石头
答案：①`).questions;
  assert.equal(qs.length, 2);
  assert.deepEqual(qs[0].options, ['苹果', '石头']);
  assert.equal(qs[0].answer, 'A');
  assert.deepEqual(qs[1].options, ['白菜', '石头']);
  assert.equal(qs[1].answer, 'A');
});

test('TXT：无编号连续题、答案后解析归属当前题', () => {
  const qs = importer.parseText(`HTTP 默认端口是？
A. 80
B. 443
答案：A
解析：HTTP=80
TCP 是面向连接的协议
答案：正确`).questions;
  assert.equal(qs.length, 2);
  assert.equal(qs[0].explanation, 'HTTP=80');
  assert.equal(qs[1].question, 'TCP 是面向连接的协议');
  assert.equal(qs[1].explanation, '');
});

test('表格：标题行 + 表头别名 + 合并选项列', () => {
  const qs = importer.parseTableRows([
    ['2026 年题库（请勿修改）'],
    [],
    ['序号', '题型', '题目', '选项', '正确答案', '解析'],
    ['1', '单选题', 'HTTP 默认端口是？', 'A. 80\nB. 443\nC. 21\nD. 22', 'A', 'HTTP=80'],
    ['2', '判断题', 'TCP 是面向连接的协议', '', '正确', '']
  ]);
  assert.equal(qs.length, 2);
  assert.equal(qs[0].type, 'single');
  assert.deepEqual(qs[0].options, ['80', '443', '21', '22']);
  assert.equal(qs[1].type, 'judge');
  assert.equal(qs[1].answer, '正确');
});

test('表格：无表头按常见列顺序兜底，并支持稀疏判断题', () => {
  const qs = importer.parseTableRows([
    ['HTTP 默认端口是？', '80', '443', '21', '22', 'A', 'HTTP=80'],
    ['TCP 是面向连接的协议', '正确', '', '', '', '', ''],
    ['二进制 1+1=__', '10', '', '', '', '', '']
  ]);
  assert.equal(qs.length, 3);
  assert.equal(qs[0].type, 'single');
  assert.equal(qs[0].answer, 'A');
  assert.equal(qs[1].type, 'judge');
  assert.equal(qs[2].type, 'fill');
  assert.equal(qs[2].answer, '10');
});

test('Excel：多工作表 + 独立答案 sheet 按题号补答案', () => {
  const result = importer.parseWorkbook([
    { name: '说明', rows: [['本文件共两题'], ['请勿修改']] },
    {
      name: '题目',
      rows: [
        ['题号', '题目', '选项A', '选项B', '选项C', '选项D'],
        ['1', 'HTTP 默认端口是？', '80', '443', '21', '22'],
        ['2', '下列哪些是 HTTP 方法？', 'GET', 'POST', 'PING', 'DELETE']
      ]
    },
    {
      name: '答案',
      rows: [
        ['题号', '答案', '解析'],
        ['1', 'A', 'HTTP=80'],
        ['2', 'ABD', 'PING 不是']
      ]
    }
  ]);
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].answer, 'A');
  assert.equal(result.questions[0].explanation, 'HTTP=80');
  assert.equal(result.questions[1].type, 'multiple');
  assert.equal(result.questions[1].answer, 'A,B,D');
});

test('CSV：BOM、分号、sep 行、引号内逗号', () => {
  const qs = importer.parseDelimited('\uFEFFsep=;\n题目;选项A;选项B;答案;解析\n"HTTP 默认端口, 常用的是？";80;443;A;"HTTP=80"\nTCP 是面向连接的协议;;;正确;',
    '题库.csv').questions;
  assert.equal(qs.length, 2);
  assert.equal(qs[0].question, 'HTTP 默认端口, 常用的是？');
  assert.equal(qs[0].answer, 'A');
  assert.equal(qs[0].explanation, 'HTTP=80');
  assert.equal(qs[1].type, 'judge');
});

test('TSV：Tab 分隔自动识别', () => {
  const qs = importer.parseDelimited('题目\tA\tB\tC\tD\t答案\nHTTP\t80\t443\t21\t22\tA\n', 'x.tsv').questions;
  assert.equal(qs.length, 1);
  assert.deepEqual(qs[0].options, ['80', '443', '21', '22']);
});

test('Markdown：表格优先，剩余正文再按文本解析', () => {
  const qs = importer.parseText(`| 题目 | A | B | C | D | 正确答案 | 解析 |
|---|---|---|---|---|---|---|
| HTTP 默认端口是？ | 80 | 443 | 21 | 22 | A | HTTP=80 |
| TCP 是面向连接的协议 | 正确 | | | | 正确 | |

补充题
答案：填空答案`).questions;
  assert.equal(qs.length, 3);
  assert.equal(qs[0].type, 'single');
  assert.equal(qs[1].type, 'judge');
  assert.equal(qs[1].answer, '正确');
  assert.equal(qs[2].type, 'fill');
  assert.equal(qs[2].answer, '填空答案');
});

test('JSON：数组、包装对象、字段别名和答案数组', () => {
  const qs = importer.parseJson(JSON.stringify({
    data: {
      questions: [
        { title: '单选', options: { A: '甲', B: '乙', C: '丙' }, correctAnswer: ['A', 'C'], analysis: '解析' },
        { stem: '判断', answer: true },
        { question: '填空', answer: '北京|北京城' }
      ]
    }
  })).questions;
  assert.equal(qs.length, 3);
  assert.equal(qs[0].type, 'multiple');
  assert.equal(qs[0].answer, 'A,C');
  assert.equal(qs[0].explanation, '解析');
  assert.equal(qs[1].type, 'judge');
  assert.equal(qs[1].answer, '正确');
  assert.equal(qs[2].type, 'fill');
  assert.equal(qs[2].answer, '北京');
  assert.deepEqual(qs[2].answerAlt, ['北京城']);
});

test('Word：表格和正文都会解析并去重', () => {
  const qs = importer.parseDocx({
    tables: [[['题目', 'A', 'B', '答案'], ['HTTP 默认端口是？', '80', '443', 'A']]],
    text: 'TCP 是面向连接的协议\n答案：正确'
  }).questions;
  assert.equal(qs.length, 2);
  assert.equal(qs[0].type, 'single');
  assert.equal(qs[1].type, 'judge');
});

test('Word：过滤封面/章节标题，图片标记归题，答案区不并入最后一题', () => {
  const img1 = 'data:image/png;base64,iVBORw0KGgo=';
  const img2 = 'data:image/png;base64,AAAA';
  const qs = importer.parseDocx({
    text: `小学数学看图测评卷
考查范围：20以内数的认识
姓名：＿＿＿＿　班级：＿＿＿＿
一、选择题（每题 10 分）
1．看图数一数，图中一共有多少只小鸭子？（　　）
[[QUIZ_IMAGE:0]]
图1
A．4只	B．6只	C．5只	D．7只	答案：B
2．树上原来有3只小鸟，又飞来2只。现在一共有多少只小鸟？（　　）
[[QUIZ_IMAGE:1]]
图2
A．5只	B．3只	C．4只	D．6只	答案：A
参考答案与评分标准
1．B　6只。逐题解析内容不应进入最后一题。`,
    images: [img1, img2]
  }).questions;
  assert.equal(qs.length, 2);
  assert.equal(qs[0].question, '看图数一数，图中一共有多少只小鸭子？（　　） 图1');
  assert.equal(qs[0].answer, 'B');
  assert.equal(qs[0].imageUrl, img1);
  assert.equal(qs[1].question, '树上原来有3只小鸟，又飞来2只。现在一共有多少只小鸟？（　　） 图2');
  assert.equal(qs[1].answer, 'A');
  assert.equal(qs[1].imageUrl, img2);
  assert.ok(!/参考答案|逐题解析/.test(qs[1].explanation));
});

test('Word：题型分区 + 题首分值 + 末尾答案表/解析区，过滤信息表与结束语', () => {
  const qs = importer.parseDocx({
    tables: [
      [['项目', '内容'], ['学科', '小学数学'], ['题量与满分', '共 4 题，满分 14 分']],
      [['姓名', '班级 / 部门', '得分']],
      [
        ['题号', '题型', '分值', '参考答案'],
        ['1', '单选题', '3', 'A'],
        ['2', '多选题', '5', 'A、C'],
        ['3', '判断题', '4', '错误'],
        ['4', '简答题', '12', '15 千克'],
        ['合计', '4 题', '14', '—']
      ]
    ],
    text: `数学综合测试卷
一、单项选择题
1.（3分）计算 125×8 的结果是（ ）。
A. 1000
B. 200
C. 800
D. 125
二、多项选择题
2.（5分）下面各数中，是 3 的倍数的有（ ）。
A. 12
B. 25
C. 36
D. 49
三、判断题
3.（4分）两个因数末尾一共有几个 0，积的末尾就一定有几个 0。
四、简答题
4.（12分）商店运来 8 箱苹果，每箱 15 千克，卖出 45 千克后，把剩下的平均装进 5 个筐，每筐装多少千克？
试卷到此结束，请认真检查。
参考答案速查表
第 01 套 · 答案与分值一览
逐题参考答案与解析
1. 【答案】A　【解析】125×8=1000。
2. 【答案】A、C【解析】12 和 36 是 3 的倍数。
3. 【答案】错误　【解析】反例：50×20=1000。
4. 【答案】15 千克　【解析】剩余 75 千克，每筐 15 千克。
参考答案与解析结束。`
  }).questions;
  assert.equal(qs.length, 4);
  assert.deepEqual(qs.map(q => q.type), ['single', 'multiple', 'judge', 'fill']);
  assert.equal(qs[0].question, '计算 125×8 的结果是（ ）。');
  assert.deepEqual(qs[0].options, ['1000', '200', '800', '125']);
  assert.equal(qs[0].answer, 'A');
  assert.equal(qs[0].explanation, '125×8=1000。');
  assert.equal(qs[1].answer, 'A,C');
  assert.equal(qs[1].explanation, '12 和 36 是 3 的倍数。');
  assert.deepEqual(qs[2].options, ['正确', '错误']);
  assert.equal(qs[2].answer, '错误');
  assert.equal(qs[3].answer, '15 千克');
  assert.equal(qs[3].explanation, '剩余 75 千克，每筐 15 千克。');
});

test('Word：无答案表时只靠末尾逐题解析也能回填答案', () => {
  const qs = importer.parseDocx({
    text: `一、填空题
1.（2分）光年是天文学中的 ______ 单位。
二、判断题
2.（2分）声音在真空中可以传播。
三、简答题
3.（6分）简述光合作用的意义。
【参考答案】
1. 【答案】长度　【解析】光年表示距离。
2. 【答案】错误　【解析】声音不能在真空中传播。
3. 【答案】制造有机物，维持碳氧平衡　【解析】略。`
  }).questions;
  assert.equal(qs.length, 3);
  assert.equal(qs[0].type, 'fill');
  assert.equal(qs[0].answer, '长度');
  assert.equal(qs[1].type, 'judge');
  assert.equal(qs[1].answer, '错误');
  assert.equal(qs[2].type, 'fill');
  assert.equal(qs[2].answer, '制造有机物，维持碳氧平衡');
  assert.equal(qs[2].explanation, '略。');
});

test('Excel：跳过合计/总计/共 N 题等汇总行，不再多识别空白题', () => {
  const result = importer.parseWorkbook([
    {
      name: '题库与答案',
      rows: [
        ['综合测试题库'],
        ['题号', '题型', '分值', '题干', '选项A', '选项B', '选项C', '选项D', '参考答案', '答案解析'],
        ['1', '单选题', '3', '计算 125×8 的结果是（ ）。', '1000', '200', '800', '125', 'A', '125×8=1000。'],
        ['2', '判断题', '4', '两个因数末尾一共有几个 0，积的末尾就一定有几个 0。', '', '', '', '', '错误', '反例：50×20=1000。'],
        ['合计', '', '100', '共 2 题', '', '', '', '', '', ''],
        ['', '100', '共 2 题', '', '', '', '', '', '', '']
      ]
    },
    { name: '分值统计', rows: [['题型', '题数', '总分'], ['单选题', '1', '3'], ['合计', '2', '7']] }
  ]);
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].question, '计算 125×8 的结果是（ ）。');
  assert.equal(result.questions[0].answer, 'A');
  assert.equal(result.questions[1].type, 'judge');
  assert.equal(result.questions[1].answer, '错误');
});

test('TXT：答案换行、句末标点、正确选项和紧贴解析', () => {
  const qs = importer.parseText(`1. 首都是？
答案：
北京。
2. TCP 是面向连接的协议
答案：正确。
3. 以下哪个是 HTTP 方法？
A. GET
B. PING
正确选项：A【解析】PING 不是`).questions;
  assert.equal(qs.length, 3);
  assert.equal(qs[0].type, 'fill');
  assert.equal(qs[0].answer, '北京');
  assert.equal(qs[1].type, 'judge');
  assert.equal(qs[1].answer, '正确');
  assert.equal(qs[2].type, 'single');
  assert.equal(qs[2].answer, 'A');
  assert.equal(qs[2].explanation, 'PING 不是');
});

test('TXT：空格分隔和紧凑多选答案', () => {
  const qs = importer.parseText(`1. 下列哪些是 HTTP 方法？
A. GET
B. POST
C. PING
A B
2. 下列哪些是幂等方法？
A. GET
B. POST
C. PUT
ABC`).questions;
  assert.equal(qs.length, 2);
  assert.equal(qs[0].type, 'multiple');
  assert.equal(qs[0].answer, 'A,B');
  assert.equal(qs[1].type, 'multiple');
  assert.equal(qs[1].answer, 'A,B,C');
});

test('表格：无表头两列和只放答案的 sheet 也能补全', () => {
  const twoColumn = importer.parseTableRows([
    ['首都是？', '北京'],
    ['HTTP 默认端口是？', '80']
  ], { allowPositional: true });
  assert.equal(twoColumn.length, 2);
  assert.equal(twoColumn[0].type, 'fill');
  assert.equal(twoColumn[0].answer, '北京');

  const result = importer.parseWorkbook([
    { name: '题目', rows: [['题目'], ['首都是？'], ['HTTP 默认端口是？']] },
    { name: '答案', rows: [['题号', '答案'], ['1', '北京'], ['2', '80']] }
  ]);
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].type, 'fill');
  assert.equal(result.questions[0].answer, '北京');
  assert.equal(result.questions[1].answer, '80');
});

test('JSON：list 包装和分隔符选项字符串', () => {
  const qs = importer.parseJson(JSON.stringify({
    data: { list: [{ question: '题干', options: '甲|乙|丙', answer: 'A' }] }
  })).questions;
  assert.equal(qs.length, 1);
  assert.equal(qs[0].type, 'single');
  assert.deepEqual(qs[0].options, ['甲', '乙', '丙']);
});

test('JSON：保留选项图片、空文本图片选项和解析图片', () => {
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2ZQAAAABJRU5ErkJggg==';
  const qs = importer.parseJson(JSON.stringify([{
    question: '图片选项题',
    options: ['', '乙', '丙'],
    answer: 'A',
    optionImages: [pixel, '', ''],
    explanationImageUrl: pixel
  }])).questions;
  assert.equal(qs.length, 1);
  assert.deepEqual(qs[0].options, ['', '乙', '丙']);
  assert.deepEqual(qs[0].optionImages, [pixel, '', '']);
  assert.equal(qs[0].explanationImageUrl, pixel);
});

test('detectFormat：扩展名和内容嗅探', () => {
  assert.equal(importer.detectFormat('a.csv'), 'csv');
  assert.equal(importer.detectFormat('a.tsv'), 'tsv');
  assert.equal(importer.detectFormat('a.xlsm'), 'xlsx');
  assert.equal(importer.detectFormat('', '| 题目 | A | 答案 |\n|---|---|---|\n| 题 | 甲 | A |'), 'md');
  assert.equal(importer.detectFormat('', '题目\tA\t答案\n题\t甲\tA'), 'tsv');
  assert.equal(importer.detectFormat('', '[{"title":"题","answer":"A"}]'), 'json');
});

test('TXT：末尾紧凑答案速查（1-3 BCB 与 4. 正确 5. 错误）', () => {
  const qs = importer.parseText(`一、单项选择题
1.（2分）1+1=？
A. 1
B. 2
C. 3
2.（2分）2+2=？
A. 2
B. 3
C. 4
3.（2分）3+3=？
A. 5
B. 6
C. 7
二、判断题
4.（2分）地球是圆的。
5.（2分）1+1=3。
参考答案
1-3 BCB
4. 正确 5. 错误`).questions;
  assert.equal(qs.length, 5);
  assert.deepEqual(qs.map(q => q.type), ['single', 'single', 'single', 'judge', 'judge']);
  assert.deepEqual(qs.slice(0, 3).map(q => q.answer), ['B', 'C', 'B']);
  assert.deepEqual(qs.slice(3).map(q => q.answer), ['正确', '错误']);
});

test('Word：题图后的说明性图注不并入选项，裸图号仍保留旧行为', () => {
  const img = 'data:image/png;base64,AAAA';
  const qs = importer.parseDocx({
    text: `一、单项选择题
1.（3分）观察下图中的图形序列，问号处应填入（ ）。
A. 三角形
B. 正方形
C. 圆形
D. 五边形
[[QUIZ_IMAGE:0]]
图1 图形序列规律示意
二、判断题
2.（4分）下图中的圆只有一条对称轴。
[[QUIZ_IMAGE:1]]
图2`,
    images: [img, img]
  }).questions;
  assert.equal(qs.length, 2);
  assert.deepEqual(qs[0].options, ['三角形', '正方形', '圆形', '五边形']);
  assert.equal(qs[0].imageUrl, img);
  assert.equal(qs[1].question, '下图中的圆只有一条对称轴。 图2');
  assert.equal(qs[1].imageUrl, img);
});
