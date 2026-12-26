'use strict';

// 独立的 Word 解析线程：压缩炸弹/超大文档只影响子线程，不阻塞 HTTP 主线程。
const { parentPort, workerData } = require('worker_threads');

mammothExtract()
  .then(result => parentPort.postMessage({
    ok: true,
    text: String(result.text || '').slice(0, 2 * 1024 * 1024),
    tables: result.tables,
    images: result.images
  }))
  .catch(e => parentPort.postMessage({ ok: false, error: String((e && e.message) || e).slice(0, 300) }));

const MAX_DOCX_IMAGES = 60;
const MAX_DOCX_IMAGE_CHARS = 1250000;
const MAX_DOCX_IMAGE_TOTAL_CHARS = 8 * 1024 * 1024;
const MAX_DOCX_ENTRIES = 3000;
const MAX_DOCX_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;

// 先看 ZIP 中央目录里的解压后大小，防止 20MB 的压缩包解压出数 GB 把进程内存打满。
// JSZip.loadAsync 只读目录，不解压条目；真正的解压交给 mammoth。
async function assertDocxArchiveSafe(buffer) {
  let JSZip;
  try { JSZip = require('jszip'); } catch (_) { return; }
  const zip = await JSZip.loadAsync(buffer, { checkCRC32: false });
  let count = 0;
  let total = 0;
  zip.forEach((name, entry) => {
    if (!entry || entry.dir) return;
    count += 1;
    if (count > MAX_DOCX_ENTRIES) throw new Error('Word 文件内部条目过多');
    const size = Number(entry._data && entry._data.uncompressedSize) || 0;
    total += size;
    if (total > MAX_DOCX_UNCOMPRESSED_BYTES) throw new Error('Word 文件解压后过大，请先精简内容');
  });
}

async function mammothExtract() {
  const mammoth = require('mammoth');
  const buffer = Buffer.from(workerData);
  await assertDocxArchiveSafe(buffer);
  const textResult = await mammoth.extractRawText({ buffer });
  let tables = [];
  let images = [];
  let html = '';
  // 表格/图片提取失败不应让整份 Word 无法导入，正文仍按 TXT 规则解析。
  try {
    const htmlResult = await mammoth.convertToHtml({ buffer });
    html = String((htmlResult && htmlResult.value) || '');
    const extracted = extractImages(html);
    html = extracted.html;
    images = extracted.images;
    tables = extractTables(html);
  } catch (_) { /* ignore table/image extraction failure */ }
  // 有表格或图片时从 HTML 生成正文：移除表格，保留图片占位标记，避免原始文本丢失图片位置。
  const text = (tables.length || images.length)
    ? decodeEntities(html.replace(/<table\b[\s\S]*?<\/table>/gi, '\n'))
    : (textResult && textResult.value);
  return { text, tables, images };
}

// 把 mammoth HTML 中的 data URL 图片替换为稳定标记，正文解析后再按标记回填 imageUrl。
// 只接受栅格 data URL；超大图片跳过，避免一份文档把导入线程内存打满。
function extractImages(html) {
  const images = [];
  let totalChars = 0;
  const out = String(html || '').replace(/<img\b[^>]*>/gi, tag => {
    const srcMatch = tag.match(/\bsrc="([^"]*)"/i);
    const src = srcMatch ? srcMatch[1].replace(/&amp;/gi, '&') : '';
    if (!/^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(src)) return '';
    if (images.length >= MAX_DOCX_IMAGES || src.length > MAX_DOCX_IMAGE_CHARS
      || totalChars + src.length > MAX_DOCX_IMAGE_TOTAL_CHARS) {
      return '';
    }
    images.push(src);
    totalChars += src.length;
    return `\n[[QUIZ_IMAGE:${images.length - 1}]]\n`;
  });
  return { html: out, images };
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|td|th|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (m, n) => {
      const code = Number(n);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTables(html) {
  const tables = [];
  let totalCells = 0;
  const tableRe = /<table\b[\s\S]*?<\/table>/gi;
  let match;
  while ((match = tableRe.exec(String(html || ''))) !== null && tables.length < 30) {
    const rows = [];
    const rowRe = /<tr\b[\s\S]*?<\/tr>/gi;
    let rowMatch;
    while ((rowMatch = rowRe.exec(match[0])) !== null && rows.length < 5000) {
      const cells = [];
      const cellRe = /<t[dh]\b[\s\S]*?<\/t[dh]>/gi;
      let cellMatch;
      while ((cellMatch = cellRe.exec(rowMatch[0])) !== null && cells.length < 60) {
        cells.push(decodeEntities(cellMatch[0]));
        totalCells++;
        if (totalCells >= 100000) break;
      }
      if (cells.length) rows.push(cells);
      if (totalCells >= 100000) break;
    }
    if (rows.length) tables.push(rows);
    if (totalCells >= 100000) break;
  }
  return tables;
}
