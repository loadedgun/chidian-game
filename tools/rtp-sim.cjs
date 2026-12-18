#!/usr/bin/env node
/**
 * RTP 模拟器（零依赖）
 *
 * 复用 minigame/src/logic.js 的符号权重、成菜线判定与赔付结算，
 * 按“完整局”模拟：付费局 + 其触发的免费加餐轮（含免费轮再次触发）。
 * 不修改 logic.js，随机数通过替换 Math.random 注入可复现的种子 PRNG。
 *
 * 口径（详见 RTP.md）：
 *   整体 RTP = 全部赢奖 ÷ 全部下注（免费轮不下注，但赢奖计入）
 *   基础局 RTP = 付费局自身赢奖 ÷ 全部下注
 *   免费轮贡献 = 整体 RTP − 基础局 RTP
 *
 * 用法：
 *   node tools/rtp-sim.cjs [--spins 1000000] [--seed 20261207] [--bet 100] [--json]
 *
 *   --spins  付费局局数（默认 100000）
 *   --seed   随机种子，任意 32 位整数（默认 1）
 *   --bet    每局下注金币，须为 100 的正整数倍（默认 100，即餐标 ×1）
 *   --json   以 JSON 输出（便于脚本/CI 解析）
 */
'use strict';

const path = require('path');
const Logic = require(path.join(__dirname, '..', 'minigame', 'src', 'logic.js'));

const Z95 = 1.959963984540054;

/* ---------- 可复现随机数：mulberry32 ---------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawResult(betMul) {
  const grid = [];
  for (let c = 0; c < 5; c++) {
    const col = [];
    for (let r = 0; r < 3; r++) col.push(Logic.randSym());
    grid.push(col);
  }
  return Logic.evalBoard(grid, betMul);
}

/**
 * 模拟一次完整会话。
 * 每个“付费局 + 其触发的全部免费轮”记为一个独立样本（cohort），
 * 这样 n 个样本相互独立同分布，可直接对样本均值求置信区间。
 */
function simulate(options) {
  const spins = options.spins;
  const seed = options.seed;
  const bet = options.bet;
  const betMul = bet / Logic.BASE_BET;

  const originalRandom = Math.random;
  Math.random = mulberry32(seed);

  let paidSpins = 0;
  let freeSpinsPlayed = 0;
  let totalSpins = 0;
  let totalWin = 0;
  let baseWin = 0;
  let freeWin = 0;
  let hitPaidSpins = 0;
  let maxCascade = 0;

  const cohortRtp = new Float64Array(spins);

  try {
    for (let i = 0; i < spins; i++) {
      paidSpins++;
      totalSpins++;

      let res = drawResult(betMul);
      let cohortWin = res.total;
      totalWin += res.total;
      baseWin += res.total;
      if (res.total > 0) hitPaidSpins++;

      let queue = res.freeSpins;
      let cascade = 0;
      while (queue > 0) {
        queue--;
        freeSpinsPlayed++;
        totalSpins++;
        cascade++;
        res = drawResult(betMul);
        totalWin += res.total;
        freeWin += res.total;
        cohortWin += res.total;
        queue += res.freeSpins;
      }
      if (cascade > maxCascade) maxCascade = cascade;
      cohortRtp[i] = cohortWin / bet;
    }
  } finally {
    Math.random = originalRandom;
  }

  const totalBet = paidSpins * bet;
  const overallRTP = totalWin / totalBet;
  const baseRTP = baseWin / totalBet;
  const freeRTP = freeWin / totalBet;

  // 样本统计：cohortRtp 的均值应等于 overallRTP
  let sum = 0;
  for (let i = 0; i < spins; i++) sum += cohortRtp[i];
  const mean = sum / spins;
  let sq = 0;
  for (let i = 0; i < spins; i++) {
    const d = cohortRtp[i] - mean;
    sq += d * d;
  }
  const sd = spins > 1 ? Math.sqrt(sq / (spins - 1)) : 0;
  const se = spins > 1 ? sd / Math.sqrt(spins) : 0;

  return {
    seed: seed,
    bet: bet,
    betMul: betMul,
    paidSpins: paidSpins,
    freeSpinsPlayed: freeSpinsPlayed,
    totalSpins: totalSpins,
    freeSpinRatio: totalSpins > 0 ? freeSpinsPlayed / totalSpins : 0,
    freeSpinsPerPaid: paidSpins > 0 ? freeSpinsPlayed / paidSpins : 0,
    totalBet: totalBet,
    totalWin: totalWin,
    baseWin: baseWin,
    freeWin: freeWin,
    overallRTP: overallRTP,
    baseRTP: baseRTP,
    freeRTP: freeRTP,
    hitRatePaid: paidSpins > 0 ? hitPaidSpins / paidSpins : 0,
    maxCascadeFreeSpins: maxCascade,
    meanCohortRTP: mean,
    sd: sd,
    se: se,
    ci95Low: mean - Z95 * se,
    ci95High: mean + Z95 * se,
    ci95HalfWidth: Z95 * se
  };
}

/* ---------- CLI ---------- */
function parseArgs(argv) {
  const opts = { spins: 100000, seed: 1, bet: 100, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf('=');
    const key = eq >= 0 ? arg.slice(0, eq) : arg;
    const inlineVal = eq >= 0 ? arg.slice(eq + 1) : undefined;
    const take = () => (inlineVal !== undefined ? inlineVal : argv[++i]);
    if (key === '--spins') opts.spins = Number(take());
    else if (key === '--seed') opts.seed = Number(take());
    else if (key === '--bet') opts.bet = Number(take());
    else if (key === '--json') opts.json = true;
    else if (key === '--help' || key === '-h') opts.help = true;
    else throw new Error('未知参数：' + arg);
  }
  return opts;
}

function validate(opts) {
  if (!Number.isInteger(opts.spins) || opts.spins <= 0) throw new Error('--spins 必须是正整数');
  if (!Number.isInteger(opts.seed)) throw new Error('--seed 必须是 32 位整数');
  if (!Number.isFinite(opts.bet) || opts.bet <= 0) throw new Error('--bet 必须是正数');
  if (opts.bet % Logic.BASE_BET !== 0) {
    throw new Error('--bet 必须是 ' + Logic.BASE_BET + ' 的正整数倍（对应餐标 ×1/×2/×5 等）');
  }
}

function pct(v) { return (v * 100).toFixed(3) + '%'; }
function num(v) { return Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

function printHuman(r) {
  console.log('RTP 模拟结果');
  console.log('  种子 seed           : ' + r.seed);
  console.log('  单局下注 bet        : ' + num(r.bet) + ' 金币（餐标 ×' + r.betMul + '）');
  console.log('  付费局数            : ' + num(r.paidSpins));
  console.log('  免费轮次数          : ' + num(r.freeSpinsPlayed) +
    '（占总轮次 ' + pct(r.freeSpinRatio) + '，每付费局 ' + r.freeSpinsPerPaid.toFixed(3) + ' 轮）');
  console.log('  总轮次              : ' + num(r.totalSpins) + '（最长一次连锁 ' + r.maxCascadeFreeSpins + ' 轮）');
  console.log('  总下注              : ' + num(r.totalBet) + ' 金币');
  console.log('  总赢奖              : ' + num(r.totalWin) + ' 金币');
  console.log('  ---');
  console.log('  整体 RTP（含免费）  : ' + pct(r.overallRTP) + '   95% CI [' + pct(r.ci95Low) + ', ' + pct(r.ci95High) + ']');
  console.log('  基础局 RTP（不含免费）: ' + pct(r.baseRTP));
  console.log('  免费轮贡献          : ' + pct(r.freeRTP));
  console.log('  付费局命中率        : ' + pct(r.hitRatePaid));
  console.log('  样本标准差 / 标准误 : ' + r.sd.toFixed(4) + ' / ' + r.se.toFixed(6) + '（±' + pct(r.ci95HalfWidth) + '）');
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      console.log('用法: node tools/rtp-sim.cjs [--spins N] [--seed N] [--bet N] [--json]');
      return;
    }
    validate(opts);
  } catch (e) {
    console.error('参数错误：' + e.message);
    process.exit(2);
  }
  const result = simulate(opts);
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else printHuman(result);
}

module.exports = { simulate: simulate, mulberry32: mulberry32 };

if (require.main === module) main();
