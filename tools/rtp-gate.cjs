#!/usr/bin/env node
/**
 * RTP 目标门限（硬门限，零依赖）
 *
 * 用固定种子跑大样本模拟，要求：
 *   1) 整体 RTP（含免费加餐口径）落在基线配置的 [min, max] 区间（当前 87.9%~88.1%）
 *   2) 95% 置信区间半宽 ≤ maxHalfWidth（当前 0.10pp），保证"落在区间内"不是运气
 *
 * 样本量默认 3600 万局，约 20 秒。任一条件不满足即退出码 1。
 * 用法：node tools/rtp-gate.cjs      或      npm run rtp:gate
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { simulate } = require('./rtp-sim.cjs');

const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'rtp-baseline.json'), 'utf8'));
const gate = baseline.gate;
if (!gate) {
  console.error('配置缺失：tools/rtp-baseline.json 中没有 gate 段。');
  process.exit(2);
}

function pct(v) { return (v * 100).toFixed(3) + '%'; }

const started = Date.now();
const r = simulate({ spins: gate.spins, seed: gate.seed, bet: gate.bet });
const elapsed = ((Date.now() - started) / 1000).toFixed(1);

const halfWidth = r.ci95HalfWidth;
const inRange = r.overallRTP >= gate.min && r.overallRTP <= gate.max;
const precise = halfWidth <= gate.maxHalfWidth;

console.log('RTP 目标门限检查');
console.log('  样本                : ' + gate.spins.toLocaleString('en-US') + ' 局（seed ' + gate.seed + ', bet ' + gate.bet + '），耗时 ' + elapsed + 's');
console.log('  总下注 / 总赢奖     : ' + r.totalBet.toLocaleString('en-US') + ' / ' + r.totalWin.toLocaleString('en-US') + ' 金币');
console.log('  整体 RTP            : ' + pct(r.overallRTP) + '，95% CI [' + pct(r.ci95Low) + ', ' + pct(r.ci95High) + ']');
console.log('  基础局 / 免费贡献   : ' + pct(r.baseRTP) + ' / ' + pct(r.freeRTP));
console.log('  目标区间            : [' + pct(gate.min) + ', ' + pct(gate.max) + ']');
console.log('  CI 半宽             : ' + (halfWidth * 100).toFixed(4) + 'pp（要求 ≤ ' + (gate.maxHalfWidth * 100).toFixed(2) + 'pp）');

if (!inRange) {
  console.error('\n❌ 门限失败：整体 RTP ' + pct(r.overallRTP) + ' 不在 [' + pct(gate.min) + ', ' + pct(gate.max) + '] 内。');
}
if (!precise) {
  console.error('\n❌ 精度不足：CI 半宽 ' + (halfWidth * 100).toFixed(4) + 'pp > ' + (gate.maxHalfWidth * 100).toFixed(2) + 'pp，请增大 gate.spins。');
}
if (!inRange || !precise) process.exit(1);

console.log('\n✅ 门限通过：整体 RTP ' + pct(r.overallRTP) + '，距目标 88.000% 偏差 ' +
  ((r.overallRTP - 0.88) * 100).toFixed(3) + 'pp（CI 半宽 ' + (halfWidth * 100).toFixed(4) + 'pp）。');
