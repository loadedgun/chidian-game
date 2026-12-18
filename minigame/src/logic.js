/* ============================================================
 * 吃点 · 游戏纯逻辑层（与 H5 版完全一致）
 * 不含任何 DOM / 渲染代码，通过注入的 render / sfx 接口回调。
 * ============================================================ */
'use strict';

/* ---------- 符号表（中式饭店风） ---------- */
const SYMBOLS = {
  rice_spicy: { ch: '🌶', pay: [1600, 4800, 13200], weight: 2,   name: '香辣米粉' },
  beef_noodle:{ ch: '🍜', pay: [790, 2100, 5300],   weight: 3,   name: '牛肉面条' },
  roast_duck: { ch: '🦆', pay: [420, 1060, 2640],   weight: 5,   name: '烤鸭' },
  sour_soup_dumplings: { ch: '🥟', pay: [210, 530, 1200], weight: 7, name: '酸汤水饺' },
  bao:        { ch: '🥟', pay: [133, 315, 685],     weight: 9,   name: '包子' },
  rice:       { ch: '🍚', pay: [97, 233, 500],      weight: 11,  name: '米饭' },
  egg:        { ch: '🥚', pay: [58, 145, 305],      weight: 13,  name: '鸡蛋' },
  wild:       { ch: '元宝', pay: [0, 0, 0],         weight: 4,   name: '元宝', wild: true },
  scatter:    { ch: '福', pay: [0, 0, 0],           weight: 1.4, name: '福灯笼', scatter: true }
};
const SYM_KEYS = Object.keys(SYMBOLS);
const WSCALE = 10;
const WEIGHTED = [];
SYM_KEYS.forEach(function (k) {
  var n = Math.round(SYMBOLS[k].weight * WSCALE);
  for (var i = 0; i < n; i++) WEIGHTED.push(k);
});

/* ---------- 成菜线 (行下标, 0=上 1=中 2=下) ---------- */
const PAYLINES = [
  [1, 1, 1, 1, 1],
  [0, 0, 0, 0, 0],
  [2, 2, 2, 2, 2],
  [0, 1, 2, 1, 0],
  [2, 1, 0, 1, 2]
];
const LINE_COLORS = ['#ff2f5e', '#5cd6ff', '#22e2a8', '#ffcf5c', '#a05cff'];

/* ---------- 关卡目标 / 常量 ---------- */
const STAGE_GOALS = [350, 850, 1500, 2300, 3200, 4200, 5300, 6600, 8200, 10000];
const TOTAL_TIME = 600;     // 秒，每关限时
const BASE_BET = 100;
const START_COINS = 2000;
const RESCUE_COINS = 800;

function randSym() {
  return WEIGHTED[Math.floor(Math.random() * WEIGHTED.length)];
}
function fmt(n) {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/* ---------- 结果判定 ---------- */
function evalBoard(grid, betMul) {
  var wins = [];
  var total = 0;

  PAYLINES.forEach(function (rows, li) {
    var seq = rows.map(function (row, c) { return grid[c][row]; });
    var first = seq[0];
    var base = first;
    if (base === 'wild' || base === 'scatter') {
      var found = seq.find(function (s) { return s !== 'wild' && s !== 'scatter'; });
      base = found || null;
    }
    if (!base || base === 'scatter') return;
    var count = 0;
    for (var i = 0; i < 5; i++) {
      var s = seq[i];
      if (s === base || s === 'wild') count++;
      else break;
    }
    if (count < 3) return;
    var payTable = SYMBOLS[base].pay;
    var pay = payTable[Math.min(count, 5) - 3] * betMul;
    if (pay <= 0) return;
    total += pay;
    wins.push({ line: li, count: count, base: base, pay: pay, color: LINE_COLORS[li % LINE_COLORS.length] });
  });

  var scatters = 0;
  grid.forEach(function (col) { col.forEach(function (s) { if (s === 'scatter') scatters++; }); });
  var freeSpins = 0;
  if (scatters >= 5) freeSpins = 20;
  else if (scatters === 4) freeSpins = 14;
  else if (scatters === 3) freeSpins = 10;
  if (scatters >= 3) {
    var scatterPay = (scatters === 3 ? 5 : scatters === 4 ? 15 : 40) * BASE_BET * betMul / 100;
    total += scatterPay;
    wins.push({ scatter: true, count: scatters, pay: scatterPay, color: '#fff6e8' });
  }

  return { wins: wins, total: total, freeSpins: freeSpins, scatters: scatters };
}

/* ---------- 游戏主控 ---------- */
function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function Game(render, sfx) {
  this.render = render;
  this.sfx = sfx;
  this.reset();
}
Game.prototype.reset = function () {
  this.coins = START_COINS;
  this.score = 0;
  this.best = Number(localStorage.getItem('nt_best') || 0);
  this.betMul = 1;
  this.stage = 0;
  this.freeSpins = 0;
  this.rescue = 0;
  this.rolling = false;
  this.over = false;
  this.started = false;
  this.timeLeft = TOTAL_TIME;
  this.totalElapsed = 0;
  this.timerId = null;
  this.sfxOn = true;
};

Game.prototype.startTimer = function () {
  var self = this;
  clearInterval(this.timerId);
  this.timerId = setInterval(function () {
    if (self.over) return;
    self.timeLeft--;
    self.totalElapsed++;
    if (self.timeLeft <= 10 && self.timeLeft > 0) self.sfx.tick();
    if (self.timeLeft <= 0) {
      clearInterval(self.timerId);
      self.render.hint('第 ' + (self.stage + 1) + ' 关 时间到', 2400);
      self.endGame(false);
    }
  }, 1000);
};

Game.prototype.resetLevelTimer = function () {
  this.timeLeft = TOTAL_TIME;
};

Game.prototype.startGame = function () {
  this.coins = START_COINS;
  this.score = 0;
  this.best = Number(localStorage.getItem('nt_best') || 0);
  this.betMul = 1;
  this.stage = 0;
  this.freeSpins = 0;
  this.rescue = 0;
  this.rolling = false;
  this.over = false;
  this.started = true;
  this.totalElapsed = 0;
  this.resetLevelTimer();

  this.render.hideOverlays();
  this.render.clearHighlight();
  this.render.setFreeSpins(0);
  this.render.setSpinEnabled(true);
  this.render.setBet(1);
  for (var c = 0; c < 5; c++) {
    this.render.setReelSymbols(c, [randSym(), randSym(), randSym()]);
  }
  this.startTimer();
  this.render.hint('点击「上菜」开始 · 三连成菜', 2600);
  this.render.requestDraw();
};

Game.prototype.spin = function () {
  if (this.rolling || this.over || !this.started) return;
  var self = this;
  var cost = BASE_BET * this.betMul;
  var isFree = this.freeSpins > 0;

  if (!isFree && this.coins < cost) {
    if (this.rescue < 3) {
      this.rescue++;
      this.coins += RESCUE_COINS;
      this.render.hint('金币不足 · 发放救济金 ' + fmt(RESCUE_COINS) + '（' + this.rescue + '/3）', 2200);
    } else {
      this.render.hint('金币耗尽 · 本局结束', 2200);
      this.endGame(false);
    }
    this.render.requestDraw();
    return;
  }

  this.rolling = true;
  this.render.setSpinEnabled(false);
  this.render.clearHighlight();

  if (isFree) {
    this.freeSpins--;
    this.render.setFreeSpins(this.freeSpins);
  } else {
    this.coins -= cost;
  }
  this.sfx.spin();
  this.render.requestDraw();

  var grid = [];
  var targets = [];
  for (var c = 0; c < 5; c++) {
    var col = [];
    for (var r = 0; r < 3; r++) col.push(randSym());
    grid.push(col);
    targets.push(col.slice());
  }

  var rolls = [0, 1, 2, 3, 4].map(function (i) {
    return self.render.rollReel(i, targets[i], 820 + i * 140).then(function () {
      if (self.sfxOn && self.sfx.sym) self.sfx.sym(targets[i][1], 'land');
    });
  });

  Promise.all(rolls).then(function () {
    var res = evalBoard(grid, self.betMul);

    if (res.wins.length) {
      self.render.highlight(res.wins);
      var winLines = res.wins.filter(function (w) { return w.line !== undefined; })
        .map(function (w, i) { return { line: w.line, color: w.color, idx: i }; });
      if (winLines.length) self.render.drawPaylines(winLines);
    }

    var follow = Promise.resolve();
    if (res.total > 0) {
      var tier = res.total >= cost * 15 ? 3 : res.total >= cost * 6 ? 2 : res.total >= cost * 2 ? 1 : 0;
      self.render.showWin(res.total, tier);
      var bestWin = res.wins.slice().sort(function (a, b) { return b.pay - a.pay; })[0];
      var bestKey = bestWin ? (bestWin.base || (bestWin.scatter ? 'scatter' : null)) : null;
      if (bestKey && self.sfxOn && self.sfx.sym) self.sfx.sym(bestKey, 'win');
      else if (tier >= 2) self.sfx.big();
      else self.sfx.win(tier);
      if (tier >= 2) self.sfx.big(0.22);

      self.score += res.total;
      if (self.score > self.best) { self.best = self.score; localStorage.setItem('nt_best', String(self.best)); }
      self.coins += res.total;
      self.render.burstCenter(tier >= 2 ? '#ffcf5c' : '#22e2a8', tier >= 2 ? 26 : 14, tier >= 2 ? 1.6 : 1);

      follow = delay(900).then(function () { self.checkStage(); });
    }

    follow.then(function () {
      if (res.freeSpins > 0 && !self.over) {
        self.freeSpins += res.freeSpins;
        self.render.setFreeSpins(self.freeSpins);
        self.sfx.free();
        self.render.hint('福星高照 · 获得 ' + res.freeSpins + ' 次免费加餐', 2400);
        return delay(700);
      }
    }).then(function () {
      self.rolling = false;
      if (!self.over) self.render.setSpinEnabled(true);
      self.render.requestDraw();
    });

    self.render.requestDraw();
  });
};

Game.prototype.checkStage = function () {
  if (this.score >= STAGE_GOALS[9]) { this.endGame(true); return; }
  var advanced = 0;
  while (this.stage < 9 && this.score >= STAGE_GOALS[this.stage]) {
    this.stage++;
    advanced++;
    this.render.showStageClear(this.stage);
    this.sfx.big();
    this.render.confetti();
    this.resetLevelTimer();
  }
  if (advanced) {
    this.render.hint('进入第 ' + (this.stage + 1) + ' 关 · 目标 ' + fmt(STAGE_GOALS[this.stage]) + ' · 计时已重置', 2400);
  }
  this.render.requestDraw();
};

Game.prototype.setBet = function (mul) {
  if (this.rolling || this.over) return;
  this.betMul = mul;
  this.render.setBet(mul);
  this.sfx.tap();
  this.render.requestDraw();
};

Game.prototype.toggleSfx = function () {
  this.sfxOn = !this.sfxOn;
  this.render.setSfxOn(this.sfxOn);
  if (this.sfx.setMuted) this.sfx.setMuted(!this.sfxOn);
  if (this.sfxOn) this.sfx.win(1);
  this.render.requestDraw();
};

Game.prototype.endGame = function (win) {
  if (this.over) return;
  this.over = true;
  this.rolling = false;
  clearInterval(this.timerId);
  this.render.setSpinEnabled(false);
  var used = Math.max(0, this.totalElapsed);
  var mm = Math.floor(used / 60), ss = used % 60;
  this.render.showEnd({
    win: win,
    score: this.score,
    stage: Math.min(this.stage + (win ? 1 : 0), 10),
    best: this.best,
    coins: this.coins,
    time: mm + ':' + String(ss).padStart(2, '0')
  });
  if (win) { this.sfx.big(); this.render.confetti(); }
  this.render.requestDraw();
};

module.exports = {
  SYMBOLS: SYMBOLS,
  SYM_KEYS: SYM_KEYS,
  WEIGHTED: WEIGHTED,
  PAYLINES: PAYLINES,
  LINE_COLORS: LINE_COLORS,
  STAGE_GOALS: STAGE_GOALS,
  TOTAL_TIME: TOTAL_TIME,
  BASE_BET: BASE_BET,
  START_COINS: START_COINS,
  RESCUE_COINS: RESCUE_COINS,
  randSym: randSym,
  fmt: fmt,
  evalBoard: evalBoard,
  Game: Game
};
