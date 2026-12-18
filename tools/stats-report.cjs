#!/usr/bin/env node
/**
 * 本地事件汇总（零依赖）
 *
 * 读取 preview/stats.html 导出的 JSON（或 {"events":[...]} 结构），
 * 用与看数页同一套聚合逻辑输出文本或 CSV。
 *
 * 用法：
 *   node tools/stats-report.cjs <events.json>            # 文本
 *   node tools/stats-report.cjs <events.json> --csv      # CSV
 *   node tools/stats-report.cjs <events.json> --out a.csv --csv
 */
'use strict';

const fs = require('fs');
const path = require('path');
const core = require(path.join(__dirname, '..', 'preview', 'stats-core.js'));

const args = process.argv.slice(2);
const positional = [];
let wantCsv = false;
let outFile = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--csv') wantCsv = true;
  else if (a === '--out') outFile = args[++i];
  else if (a.startsWith('--')) { console.error('未知参数：' + a); process.exit(2); }
  else positional.push(a);
}

if (!positional.length) {
  console.error('用法：node tools/stats-report.cjs <events.json> [--csv] [--out <file>]');
  process.exit(2);
}

const input = positional[0];
let raw;
try {
  raw = JSON.parse(fs.readFileSync(input, 'utf8'));
} catch (e) {
  console.error('读取失败：' + e.message);
  process.exit(2);
}

const events = Array.isArray(raw) ? raw : (raw.events || []);
if (!events.length) {
  console.error('文件里没有事件：' + input);
  process.exit(2);
}

const result = core.analyze(events);
const text = wantCsv ? core.toCSV(result) : core.toText(result);

if (outFile) {
  fs.writeFileSync(outFile, text);
  console.log('已写入 ' + outFile + '（' + events.length + ' 条事件，格式 ' + (wantCsv ? 'CSV' : '文本') + '）');
} else {
  console.log(text);
}
