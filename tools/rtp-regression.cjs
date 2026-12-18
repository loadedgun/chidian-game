#!/usr/bin/env node
/**
 * RTP 确定性回归（零依赖）
 *
 * 用固定种子重跑 tools/rtp-baseline.json 中的用例，逐项比对总下注、总赢奖、
 * 整体/基础/免费贡献 RTP 与免费轮次数。任何玩法逻辑或数值改动导致的漂移都会
 * 让本检查失败（退出码 1），从而在改代码时立刻暴露“数值被改动”。
 *
 * 用法：node tools/rtp-regression.cjs
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { simulate } = require('./rtp-sim.cjs');

const BASELINE_PATH = path.join(__dirname, 'rtp-baseline.json');
const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
const TOL = baseline._tolerance || 1e-9;

function fmtPct(v) { return (v * 100).toFixed(6) + '%'; }

let failures = 0;

for (const c of baseline.cases) {
  const result = simulate({ spins: c.spins, seed: c.seed, bet: c.bet });
  const diffs = [];

  for (const key of Object.keys(c.expected)) {
    const want = c.expected[key];
    const got = result[key];
    const isInt = Number.isInteger(want) && (key === 'paidSpins' || key === 'freeSpinsPlayed' ||
      key === 'totalBet' || key === 'totalWin' || key === 'baseWin' || key === 'freeWin');
    const diff = Math.abs(got - want);
    if (isInt ? got !== want : diff > TOL) {
      const show = key.endsWith('RTP') || key === 'freeSpinRatio' ? fmtPct(want) + ' → ' + fmtPct(got)
        : want + ' → ' + got;
      diffs.push({ key, want, got, show });
    }
  }

  if (diffs.length === 0) {
    console.log('✅ ' + c.name + '（spins=' + c.spins + ', seed=' + c.seed + ', bet=' + c.bet + '）');
    console.log('   整体 RTP ' + fmtPct(result.overallRTP) + ' / 基础局 ' + fmtPct(result.baseRTP) +
      ' / 免费贡献 ' + fmtPct(result.freeRTP));
  } else {
    failures++;
    console.error('❌ ' + c.name + ' 数值漂移：');
    for (const d of diffs) console.error('   - ' + d.key + ': 期望 ' + d.show);
    console.error('   若为有意改动（数值/规则调整），请复核 RTP.md 并更新 tools/rtp-baseline.json。');
  }
}

if (failures > 0) {
  console.error('\n回归失败：' + failures + ' / ' + baseline.cases.length + ' 个用例不一致。');
  process.exit(1);
}
console.log('\n回归通过：' + baseline.cases.length + ' 个用例与基线完全一致（容差 ' + TOL + '）。');
console.log('说明：以上为固定种子的确定性快照，仅用于检测数值漂移，不代表 RTP 估计；');
console.log('     RTP 目标门限请跑 npm run rtp:gate（大样本 + 88.0%±0.1pp 区间）。');
