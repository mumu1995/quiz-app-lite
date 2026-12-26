'use strict';

// 独立的 Excel 解析线程：即使解析库出现 ReDoS/原型污染，也不会阻塞 HTTP 主线程。
const { parentPort, workerData } = require('worker_threads');

try {
  const XLSX = require('xlsx');
  const wb = XLSX.read(Buffer.from(workerData), { type: 'buffer' });
  const sheets = [];
  let totalCells = 0;
  // 多工作表是常见题库组织方式；限制数量和总单元格，避免超大表撑爆消息队列。
  for (const name of wb.SheetNames.slice(0, 30)) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      defval: '',
      raw: false,
      blankrows: true
    });
    const capped = [];
    for (const row of rows.slice(0, 100000)) {
      const cells = Array.isArray(row) ? row : [];
      if (totalCells + cells.length > 500000) break;
      totalCells += cells.length;
      capped.push(cells);
    }
    sheets.push({ name: String(name), rows: capped });
    if (totalCells >= 500000) break;
  }
  parentPort.postMessage({ ok: true, sheets, rows: sheets[0] ? sheets[0].rows : [] });
} catch (e) {
  parentPort.postMessage({ ok: false, error: String((e && e.message) || e).slice(0, 300) });
}
