(function(){var modules={};modules["adapter.js"]=[function(require,module,exports){/* ============================================================
 * tt-adapter（轻量版）
 * 为从 H5 迁移到抖音小游戏的代码补齐 window / localStorage /
 * requestAnimationFrame / performance 等全局对象。
 *
 * 注意：小游戏容器没有视觉 DOM，本适配层只补本项目实际用到的
 * JS 全局 API，不模拟 DOM 渲染。
 * ============================================================ */
(function () {
  var g = (typeof globalThis !== 'undefined') ? globalThis : this;

  if (!g.window) g.window = g;
  if (!g.global) g.global = g;

  // requestAnimationFrame / cancelAnimationFrame（基础库已内置，仅兜底）
  if (typeof g.requestAnimationFrame !== 'function') {
    var lastTime = 0;
    g.requestAnimationFrame = function (cb) {
      var now = Date.now();
      var wait = Math.max(0, 16 - (now - lastTime));
      lastTime = now + wait;
      return setTimeout(function () { cb(now + wait); }, wait);
    };
  }
  if (typeof g.cancelAnimationFrame !== 'function') {
    g.cancelAnimationFrame = function (id) { clearTimeout(id); };
  }

  // performance.now 兜底
  if (!g.performance) g.performance = {};
  if (typeof g.performance.now !== 'function') {
    var t0 = Date.now();
    g.performance.now = function () { return Date.now() - t0; };
  }

  // localStorage → tt 本地存储（无 tt 时退化为内存，便于浏览器联调）
  var memStore = {};
  function hasTT() { return typeof g.tt !== 'undefined' && g.tt; }

  // 保留浏览器原生 localStorage 引用：埋点等需要真正持久化的场景使用它，
  // 不改变本适配层原有的“H5 退化为内存”行为（游戏存档语义保持不变）。
  try {
    g.__localStorageNative = (typeof g.localStorage !== 'undefined' && g.localStorage) ? g.localStorage : null;
  } catch (e) { g.__localStorageNative = null; }

  g.localStorage = {
    getItem: function (k) {
      if (hasTT() && typeof g.tt.getStorageSync === 'function') {
        try { return g.tt.getStorageSync(k); } catch (e) { return null; }
      }
      return Object.prototype.hasOwnProperty.call(memStore, k) ? memStore[k] : null;
    },
    setItem: function (k, v) {
      if (hasTT() && typeof g.tt.setStorageSync === 'function') {
        try { g.tt.setStorageSync(k, v); return; } catch (e) {}
      }
      memStore[k] = String(v);
    },
    removeItem: function (k) {
      if (hasTT() && typeof g.tt.removeStorageSync === 'function') {
        try { g.tt.removeStorageSync(k); return; } catch (e) {}
      }
      delete memStore[k];
    }
  };
})();
},{}];
modules["analytics.js"]=[function(require,module,exports){/* ============================================================
 * 吃点 · 本地行为统计（零依赖、零网络请求）
 *
 * 只做两件事：把游戏内行为写成事件，存在本机（H5 → 浏览器 localStorage；
 * 抖音 → tt 本地存储）。不采集个人信息、不做设备指纹、不发任何网络请求。
 *
 * 事件用环形缓冲保存：默认最多 1000 条或约 200KB，超出自动淘汰最旧的。
 * 后续要接线上渠道时，只需替换本文件的 transport（见 ANALYTICS.md）。
 * ============================================================ */
'use strict';

var KEY = 'cd_ev_v1';        // 事件环形缓冲的存储键
var VERSION = 1;             // 事件结构版本
var MAX_EVENTS = 1000;       // 条数上限
var MAX_BYTES = 200 * 1024;  // 体积上限（以 JSON 字符数估算，约 200KB）
var FLUSH_DELAY = 200;       // 写盘节流（毫秒）

function nowMs() {
  return (typeof Date !== 'undefined' && Date.now) ? Date.now() : 0;
}

/* 匿名会话 id：16 位随机十六进制，不含设备/时间等可识别信息 */
function randomId() {
  var s = '';
  for (var i = 0; i < 16; i++) {
    s += '0123456789abcdef'.charAt(Math.floor(Math.random() * 16));
  }
  return s;
}

/* 选取本机存储：抖音走 tt storage，H5 走浏览器原生 localStorage */
function pickStore() {
  var g = (typeof globalThis !== 'undefined') ? globalThis : (typeof window !== 'undefined' ? window : {});
  if (typeof tt !== 'undefined' && tt && typeof tt.getStorageSync === 'function') {
    return {
      kind: 'tt',
      get: function (k) { try { return tt.getStorageSync(k); } catch (e) { return null; } },
      set: function (k, v) { try { tt.setStorageSync(k, v); return true; } catch (e) { return false; } },
      remove: function (k) { try { tt.removeStorageSync(k); return true; } catch (e) { return false; } }
    };
  }
  var ls = g.__localStorageNative || null;
  if (!ls) return null;
  return {
    kind: 'localStorage',
    get: function (k) { try { return ls.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { ls.setItem(k, v); return true; } catch (e) { return false; } },
    remove: function (k) { try { ls.removeItem(k); return true; } catch (e) { return false; } }
  };
}

function create(options) {
  options = options || {};
  var store = options.store || pickStore();
  var maxEvents = options.maxEvents || MAX_EVENTS;
  var maxBytes = options.maxBytes || MAX_BYTES;
  var events = [];
  var sid = randomId();
  var seq = 0;
  var timer = null;
  var startedAt = nowMs();

  function load() {
    if (!store) return;
    var raw = store.get(KEY);
    if (!raw) return;
    try {
      var arr = JSON.parse(raw);
      if (Object.prototype.toString.call(arr) === '[object Array]') {
        events = arr;
        seq = arr.length ? (arr[arr.length - 1].q || arr.length) : 0;
      }
    } catch (e) { events = []; }
  }

  function persist() {
    if (!store) return false;
    var s = JSON.stringify(events);
    while (events.length > 1 && (events.length > maxEvents || s.length > maxBytes)) {
      events.shift();
      s = JSON.stringify(events);
    }
    return store.set(KEY, s);
  }

  function scheduleFlush() {
    if (timer || typeof setTimeout !== 'function') return;
    timer = setTimeout(function () { timer = null; persist(); }, FLUSH_DELAY);
  }

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    return persist();
  }

  function track(name, props) {
    var ev = { t: nowMs(), q: ++seq, e: String(name) };
    if (props) {
      for (var k in props) {
        if (!Object.prototype.hasOwnProperty.call(props, k)) continue;
        var v = props[k];
        if (v === undefined || v === null || typeof v === 'function') continue;
        ev[k] = (typeof v === 'number' && isFinite(v)) ? Math.round(v * 100) / 100 : v;
      }
    }
    events.push(ev);
    scheduleFlush();
    return ev;
  }

  function read() {
    var out = [];
    for (var i = 0; i < events.length; i++) out.push(events[i]);
    return out;
  }

  function clear() {
    events = [];
    seq = 0;
    if (timer) { clearTimeout(timer); timer = null; }
    return store ? store.remove(KEY) : false;
  }

  function exportJSON() {
    return JSON.stringify({ v: VERSION, sid: sid, exportedAt: nowMs(), events: read() }, null, 2);
  }

  /* ---------- 语义化埋点 ---------- */

  function sessionStart() {
    return track('session_start', { v: VERSION, sid: sid });
  }

  function sessionEnd(extra) {
    var dur = Math.round((nowMs() - startedAt) / 1000);
    var ev = track('session_end', { sid: sid, dur: dur, run: extra && extra.run ? 1 : 0, lv: extra && extra.lv || 0 });
    flush();
    return ev;
  }

  function levelStart(lv, target) {
    return track('level_start', { lv: lv, target: target });
  }

  function levelComplete(lv, durSec, score, final) {
    var p = { lv: lv, dur: Math.round(durSec), score: Math.round(score) };
    if (final) p.final = 1;
    return track('level_complete', p);
  }

  function levelFail(lv, durSec, score, reason) {
    return track('level_fail', { lv: lv, dur: Math.round(durSec), score: Math.round(score), reason: reason });
  }

  function spin(lv, bet, win, bal, free) {
    return track('spin', { lv: lv, bet: bet, win: win, bal: bal, free: free ? 1 : 0 });
  }

  function freeTrigger(lv, n) {
    return track('free_trigger', { lv: lv, n: n });
  }

  function freeEnd(lv, used) {
    return track('free_end', { lv: lv, n: used });
  }

  function gameQuit(lv, score, durSec) {
    return track('game_quit', { lv: lv, score: Math.round(score), dur: Math.round(durSec) });
  }

  load();

  return {
    VERSION: VERSION,
    KEY: KEY,
    sid: sid,
    storeKind: store ? store.kind : 'memory',
    track: track,
    read: read,
    clear: clear,
    flush: flush,
    exportJSON: exportJSON,
    sessionStart: sessionStart,
    sessionEnd: sessionEnd,
    levelStart: levelStart,
    levelComplete: levelComplete,
    levelFail: levelFail,
    spin: spin,
    freeTrigger: freeTrigger,
    freeEnd: freeEnd,
    gameQuit: gameQuit
  };
}

module.exports = {
  create: create,
  KEY: KEY,
  VERSION: VERSION,
  MAX_EVENTS: MAX_EVENTS,
  MAX_BYTES: MAX_BYTES
};
},{}];
modules["logic.js"]=[function(require,module,exports){/* ============================================================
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
},{}];
modules["main.js"]=[function(require,module,exports){/* ============================================================
 * 吃点 · 启动 / 主循环 / 输入
 * 兼容抖音小游戏（tt.*）与浏览器环境，便于本地联调。
 * ============================================================ */
'use strict';

var Logic = require('logic.js');
var createRenderer = require('render.js');
var Analytics = require('analytics.js');

function createSfx() {
  var actx = null;
  try {
    if (typeof AudioContext !== 'undefined') actx = new AudioContext();
    else if (typeof window !== 'undefined' && window.webkitAudioContext) actx = new window.webkitAudioContext();
    else if (typeof tt !== 'undefined' && tt && typeof tt.createWebAudioContext === 'function') actx = tt.createWebAudioContext();
  } catch (e) { actx = null; }

  var muted = false;
  var noiseBuf = null;

  function ensure() {
    if (!actx) return false;
    if (actx.state === 'suspended' && actx.resume) { try { actx.resume(); } catch (e) {} }
    return true;
  }

  function getNoise() {
    if (noiseBuf) return noiseBuf;
    var sr = actx.sampleRate || 44100;
    var len = Math.floor(sr * 0.4);
    noiseBuf = actx.createBuffer(1, len, sr);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }

  function tone(freq, dur, type, vol, when, glideTo) {
    if (muted || !ensure()) return;
    when = when || 0;
    var t0 = actx.currentTime + when;
    var osc = actx.createOscillator();
    var g = actx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, glideTo), t0 + dur * 0.9);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.12, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(actx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  function noise(dur, vol, when, hp) {
    if (muted || !ensure()) return;
    var t0 = actx.currentTime + (when || 0);
    var src = actx.createBufferSource();
    src.buffer = getNoise();
    var f = actx.createBiquadFilter();
    f.type = 'highpass'; f.frequency.value = hp || 2400;
    var g = actx.createGain();
    g.gain.setValueAtTime(vol || 0.05, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(actx.destination);
    src.start(t0); src.stop(t0 + dur + 0.02);
  }

  /* 每个符号的专属音色（波形 + 音阶 + 滑音 + 噪声音色） */
  var VOICE = {
    rice_spicy:          { type: 'sawtooth', notes: [740, 988, 1174],      vol: 0.045, glide: 1.22, noise: 0.05, hp: 3000 }, // 香辣：滋滋爆炒
    beef_noodle:         { type: 'sine',     notes: [262, 330, 415],      vol: 0.075, glide: 1.45 },                          // 牛肉面：暖滑吸溜
    roast_duck:          { type: 'sawtooth', notes: [415, 311, 415],      vol: 0.05,  glide: 0.72 },                          // 烤鸭：嘎嘎
    sour_soup_dumplings: { type: 'sine',     notes: [523, 392, 294],      vol: 0.07,  glide: 0.62 },                          // 酸汤饺：咕咚下坠
    bao:                 { type: 'sine',     notes: [233, 294, 370],      vol: 0.085, glide: 1.15 },                          // 包子：松软闷响
    rice:                { type: 'square',   notes: [1046, 1319, 1568],   vol: 0.026, glide: 1 },                             // 米饭：颗粒轻响
    egg:                 { type: 'triangle', notes: [659, 880, 1046],     vol: 0.055, glide: 1.18 },                          // 鸡蛋：清脆敲击
    wild:                { type: 'sine',     notes: [1046, 1319, 1568, 2093], vol: 0.05, glide: 1 },                         // 元宝：金币闪光
    scatter:             { type: 'triangle', notes: [880, 1174, 1568],    vol: 0.06,  glide: 1 }                              // 福灯笼：铃铛
  };

  function sym(key, kind) {
    var v = VOICE[key];
    if (!v) return;
    var win = kind === 'win';
    var notes = win ? v.notes : [v.notes[0]];
    var gap = win ? 0.075 : 0;
    var dur = win ? 0.15 : 0.085;
    var vol = v.vol * (win ? 1.5 : 1);
    for (var i = 0; i < notes.length; i++) {
      var f = notes[i];
      tone(f, dur, v.type, vol, i * gap, v.glide !== 1 ? f * v.glide : 0);
    }
    if (v.noise) noise(win ? 0.3 : 0.08, v.noise, 0, v.hp);
  }

  return {
    spin: function () { tone(220, 0.05, 'square', 0.05); },
    stop: function (i) { tone(320 + i * 40, 0.05, 'triangle', 0.06); },
    win: function (tier) {
      var base = [523, 659, 784][Math.min(tier || 0, 2)];
      tone(base, 0.10, 'sine', 0.12, 0);
      tone(base * 1.5, 0.12, 'sine', 0.10, 0.08);
    },
    big: function (at) {
      [523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.12, 'sine', 0.12, (at || 0) + i * 0.06); });
    },
    free: function () { [659, 988, 1319].forEach(function (f, i) { tone(f, 0.12, 'triangle', 0.1, i * 0.07); }); },
    tick: function () { tone(880, 0.03, 'square', 0.04); },
    tap: function () { tone(440, 0.03, 'sine', 0.05); },
    sym: sym,
    setMuted: function (b) { muted = !!b; }
  };
}

/* ============================================================
 * 本地行为统计接线
 * 只监听既有方法并在完成后记录事件，不改变任何玩法/数值；
 * 关闭方式：boot(canvas, { analytics: false })
 * ============================================================ */
function attachAnalytics(game, A) {
  if (!A || game.__analyticsAttached) return;
  game.__analyticsAttached = true;

  var lvStartTs = Date.now();
  var runStartTs = 0;

  function levelOf() { return game.stage + 1; }
  function markLevelStart() {
    lvStartTs = Date.now();
    A.levelStart(levelOf(), Logic.STAGE_GOALS[game.stage]);
  }

  var origStart = game.startGame;
  game.startGame = function () {
    var r = origStart.apply(game, arguments);
    runStartTs = Date.now();
    markLevelStart();
    return r;
  };

  var origCheck = game.checkStage;
  game.checkStage = function () {
    var before = game.stage;
    var r = origCheck.apply(game, arguments);
    var after = game.stage;
    if (after > before) {
      var dur = (Date.now() - lvStartTs) / 1000;
      for (var lv = before + 1; lv <= after; lv++) A.levelComplete(lv, dur, game.score, 0);
      markLevelStart();
    }
    return r;
  };

  var origEnd = game.endGame;
  game.endGame = function (win) {
    var lv = levelOf();
    var dur = (Date.now() - lvStartTs) / 1000;
    var reason = game.timeLeft <= 0 ? 'timeout' : 'coins';
    var r = origEnd.apply(game, arguments);
    if (win) A.levelComplete(Math.min(game.stage + 1, 10), dur, game.score, 1);
    else A.levelFail(lv, dur, game.score, reason);
    return r;
  };

  var origSpin = game.spin;
  game.spin = function () {
    // 与原方法相同的守门条件，避免把无效点击记成一次转盘
    if (game.rolling || game.over || !game.started) return origSpin.apply(game, arguments);
    var freeBefore = game.freeSpins;
    var score0 = game.score;
    var bet = freeBefore > 0 ? 0 : Logic.BASE_BET * game.betMul;
    var r = origSpin.apply(game, arguments);
    if (!game.rolling) return r; // 金币不足触发救济金或直接结束，不算转盘
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      if (game.rolling && tries < 400) return;
      clearInterval(timer);
      A.spin(levelOf(), bet, game.score - score0, game.coins, freeBefore > 0);
      if (game.freeSpins > freeBefore) A.freeTrigger(levelOf(), game.freeSpins - freeBefore);
      else if (freeBefore > 0 && game.freeSpins === 0) A.freeEnd(levelOf(), freeBefore);
    }, 80);
    return r;
  };

  var ended = false;
  function onHide() {
    if (ended) return;
    ended = true;
    var running = game.started && !game.over;
    if (running) A.gameQuit(levelOf(), game.score, (Date.now() - runStartTs) / 1000);
    A.sessionEnd({ run: running ? 1 : 0, lv: levelOf() });
  }

  if (typeof tt !== 'undefined' && tt && typeof tt.onHide === 'function') {
    tt.onHide(onHide);
  } else if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('pagehide', onHide);
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') onHide();
      });
    }
  }

  return A;
}

function boot(externalCanvas, options) {
  options = options || {};
  var isMG = typeof tt !== 'undefined' && tt;
  var canvas = externalCanvas;
  var sys = null;

  if (!canvas) {
    if (isMG) {
      canvas = tt.createCanvas();
    } else if (typeof document !== 'undefined') {
      canvas = document.getElementById('game') || (function () {
        var c = document.createElement('canvas'); c.id = 'game';
        document.body.appendChild(c); return c;
      })();
    } else {
      throw new Error('neon-tiger: no canvas & no tt runtime');
    }
  }

  if (isMG) {
    sys = tt.getSystemInfoSync();
    var dpr = sys.pixelRatio || 1;
    canvas.width = Math.round(sys.screenWidth * dpr);
    canvas.height = Math.round(sys.screenHeight * dpr);
  } else {
    // 浏览器：按窗口大小 + DPR
    var dpr2 = (window.devicePixelRatio || 1);
    var W = window.innerWidth, H = window.innerHeight;
    canvas.width = Math.round(W * dpr2);
    canvas.height = Math.round(H * dpr2);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
  }

  var ctx = canvas.getContext('2d');

  var cssToPhys = 1;
  function updateRatio() {
    if (isMG && sys) cssToPhys = canvas.width / sys.screenWidth;
    else cssToPhys = (window.devicePixelRatio || 1);
  }
  updateRatio();

  var game = new Logic.Game(null, null); // 先建空壳，稍后注入
  var renderer = createRenderer(canvas, ctx, game);
  var sfx = createSfx();
  game.render = renderer;
  game.sfx = sfx;

  // 初始展示开始弹层
  game.reset();
  renderer.showStart();
  renderer.start();

  // 本地行为统计：只写本机存储，不发网络请求
  var analytics = null;
  if (options.analytics !== false) {
    try {
      analytics = Analytics.create();
      analytics.sessionStart();
      attachAnalytics(game, analytics);
    } catch (e) { analytics = null; }
  }

  // 加载 3D 美食图标（加载失败时自动回退到程序化绘制）
  var ICON_KEYS = ['rice_spicy', 'beef_noodle', 'roast_duck', 'sour_soup_dumplings',
                   'bao', 'rice', 'egg', 'wild', 'scatter'];
  var ICON_PREFIX = 'assets/icons-256/';
  var iconImages = {};
  ICON_KEYS.forEach(function (k) {
    var img = null;
    if (isMG && typeof tt.createImage === 'function') img = tt.createImage();
    else if (typeof Image !== 'undefined') img = new Image();
    if (!img) return;
    img.onload = function () { iconImages[k] = img; renderer.setImages(iconImages); };
    img.onerror = function () {};
    img.src = ICON_PREFIX + k + '.png';
  });

  function handleTap(cssX, cssY) {
    var px = cssX * cssToPhys;
    var py = cssY * cssToPhys;
    var d = renderer.screenToDesign(px, py);
    var hit = renderer.hitTest(d.x, d.y);
    if (!hit) return;
    if (hit === 'spin') game.spin();
    else if (hit === 'start') game.startGame();
    else if (hit === 'again') game.startGame();
    else if (hit === 'sfx') game.toggleSfx();
    else if (hit === 'bet1') game.setBet(1);
    else if (hit === 'bet2') game.setBet(2);
    else if (hit === 'bet3') game.setBet(5);
  }

  if (isMG) {
    tt.onTouchStart(function (e) {
      var t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
      if (!t) return;
      handleTap(t.clientX, t.clientY);
    });
  } else {
    canvas.addEventListener('touchstart', function (e) {
      e.preventDefault();
      var t = e.changedTouches[0];
      var rect = canvas.getBoundingClientRect();
      handleTap(t.clientX - rect.left, t.clientY - rect.top);
    }, { passive: false });
    canvas.addEventListener('mousedown', function (e) {
      var rect = canvas.getBoundingClientRect();
      handleTap(e.clientX - rect.left, e.clientY - rect.top);
    });
  }

  // 浏览器窗口缩放时更新
  if (!isMG && typeof window !== 'undefined') {
    window.addEventListener('resize', function () {
      var dpr3 = window.devicePixelRatio || 1;
      canvas.width = Math.round(window.innerWidth * dpr3);
      canvas.height = Math.round(window.innerHeight * dpr3);
      canvas.style.width = window.innerWidth + 'px';
      canvas.style.height = window.innerHeight + 'px';
      updateRatio();
      renderer.resize();
    });
  }

  return { game: game, renderer: renderer, sfx: sfx, canvas: canvas, analytics: analytics };
}

module.exports = { boot: boot };
},{}];
modules["render.js"]=[function(require,module,exports){/* ============================================================
 * 吃点 · Canvas 渲染层
 * 设计空间 360 × 640（9:16），运行时缩放到实际屏幕。
 * 与 DOM/浏览器无关，仅依赖 Canvas2D + 注入的 game 状态。
 * ============================================================ */
'use strict';

var SYMBOLS_REQUIRED = require('logic.js');
var SYMBOLS = SYMBOLS_REQUIRED.SYMBOLS;
var PAYLINES = SYMBOLS_REQUIRED.PAYLINES;
var fmt = SYMBOLS_REQUIRED.fmt;

var DW = 360, DH = 640; // 设计空间
var FONT = '"PingFang SC","Microsoft YaHei","STKaiti","KaiTi",serif';

/* 每个美食方牌的底色（从上→下渐变） */
var SYM_COLORS = {
  rice_spicy:    ['#ff6b35', '#c0392b'],   // 香辣：红橙
  beef_noodle:   ['#f4d03f', '#c0802a'],   // 牛肉面：金黄汤
  roast_duck:    ['#d68910', '#7b3f00'],   // 烤鸭：琥珀棕
  sour_soup_dumplings: ['#ff7f50', '#a93226'], // 酸汤水饺：酸辣橙红
  bao:           ['#fef9e7', '#d4ac0d'],   // 包子：奶白+金边
  rice:          ['#fdf3d7', '#b7950b'],   // 米饭：暖米白
  egg:           ['#fef5e7', '#d68910'],   // 鸡蛋：淡黄
  wild:          ['#ffd700', '#b7950b'],   // 元宝：纯金
  scatter:       ['#ff4d4d', '#8b0000']    // 福灯笼：大红
};

/* 图标图片资源（sym -> 已加载的图片对象），由 setImages 注入 */
var IMAGES = {};

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function now() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
function easeOutBack(t) { var c = 1.70158 + 1; return 1 + c * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2); }

/* ---------- 美食图标绘制函数 ---------- */
/* 全部在 (cx, cy) 中心，size 为可用区域直径 */

function drawBao(ctx, cx, cy, size) {
  // 包子：圆形白面团 + 8 褶 + 中心红点
  var r = size * 0.38;
  ctx.save();
  // 阴影
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
  // 主体（奶白）
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#fffaf0'; ctx.fill();
  // 上半高光
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy - 1, r, -Math.PI, 0); ctx.clip();
  var hg = ctx.createLinearGradient(0, cy - r, 0, cy);
  hg.addColorStop(0, 'rgba(255,255,255,0.7)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hg; ctx.fillRect(cx - r, cy - r, r * 2, r);
  ctx.restore();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  // 8 褶（从中心向四周）
  for (var i = 0; i < 8; i++) {
    var ang = -Math.PI / 2 + (i / 8) * Math.PI * 2;
    var ex = cx + Math.cos(ang) * r * 0.92;
    var ey = cy + Math.sin(ang) * r * 0.92;
    var ix = cx + Math.cos(ang) * r * 0.15;
    var iy = cy + Math.sin(ang) * r * 0.15 - 2;
    ctx.beginPath(); ctx.moveTo(ix, iy); ctx.lineTo(ex, ey);
    ctx.strokeStyle = 'rgba(200,160,80,0.65)'; ctx.lineWidth = 1.2; ctx.stroke();
  }
  // 中心红点（馅的标识）
  ctx.beginPath(); ctx.arc(cx, cy - r * 0.35, r * 0.16, 0, Math.PI * 2);
  ctx.fillStyle = '#c0392b'; ctx.fill();
  // 底部阴影
  ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.82, r * 0.9, r * 0.15, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(100,70,20,0.25)'; ctx.fill();
  ctx.restore();
}

function drawRice(ctx, cx, cy, size) {
  // 米饭：方形碗 + 白色米粒点
  var s = size * 0.55;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 2;
  // 碗（梯形碗口）
  ctx.beginPath();
  ctx.moveTo(cx - s, cy - s * 0.2);
  ctx.lineTo(cx - s * 0.8, cy + s * 0.7);
  ctx.lineTo(cx + s * 0.8, cy + s * 0.7);
  ctx.lineTo(cx + s, cy - s * 0.2);
  ctx.closePath();
  var bg = ctx.createLinearGradient(0, cy - s * 0.2, 0, cy + s * 0.7);
  bg.addColorStop(0, '#d4956a'); bg.addColorStop(1, '#8b5a2b');
  ctx.fillStyle = bg; ctx.fill();
  // 碗口高光
  ctx.beginPath(); ctx.moveTo(cx - s, cy - s * 0.2); ctx.lineTo(cx + s, cy - s * 0.2);
  ctx.strokeStyle = '#fff4c2'; ctx.lineWidth = 2; ctx.stroke();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  // 米粒（散点）
  var pts = [[-0.35,-0.05],[-0.15,-0.15],[0.05,-0.2],[0.25,-0.12],[0.38,-0.02],
             [-0.45,0.1],[-0.2,0.12],[0.0,0.05],[0.2,0.15],[0.42,0.1],
             [-0.3,0.25],[-0.1,0.2],[0.12,0.22],[0.3,0.28],[-0.4,0.32],[0.48,0.28]];
  for (var i = 0; i < pts.length; i++) {
    var p = pts[i];
    ctx.beginPath(); ctx.ellipse(cx + p[0] * s, cy + p[1] * s, s * 0.07, s * 0.035, 0.5, 0, Math.PI * 2);
    ctx.fillStyle = '#fffef8'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + p[0] * s + 0.5, cy + p[1] * s - 0.3, s * 0.04, s * 0.02, 0.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fill();
  }
  ctx.restore();
}

function drawRiceSpicy(ctx, cx, cy, size) {
  // 香辣米粉：圆碗 + 红汤 + 粉条 + 辣椒
  var r = size * 0.38;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
  // 碗（外轮廓）
  ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.1, r, r * 0.55, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#8b4513'; ctx.fill();
  // 碗内红汤
  ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.05, r * 0.85, r * 0.45, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#c0392b'; ctx.fill();
  // 汤高光
  ctx.beginPath(); ctx.ellipse(cx - r * 0.15, cy - r * 0.02, r * 0.6, r * 0.22, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,100,50,0.7)'; ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  // 弯曲线条（米粉）
  for (var i = 0; i < 4; i++) {
    var x0 = cx - r * 0.6 + i * r * 0.32;
    ctx.beginPath();
    ctx.moveTo(x0, cy - r * 0.2);
    ctx.bezierCurveTo(x0 + 3, cy + r * 0.05, x0 - 2, cy + r * 0.1, x0 + 2, cy + r * 0.28);
    ctx.strokeStyle = '#fde48a'; ctx.lineWidth = 1.5; ctx.stroke();
  }
  // 2 个小辣椒
  function drawChili(px, py, rot) {
    ctx.save(); ctx.translate(px, py); ctx.rotate(rot);
    ctx.beginPath();
    ctx.moveTo(0, -2); ctx.bezierCurveTo(5, 2, 5, 8, 0, 10);
    ctx.bezierCurveTo(-5, 8, -5, 2, 0, -2);
    ctx.fillStyle = '#ff3030'; ctx.fill();
    // 蒂
    ctx.beginPath(); ctx.moveTo(-2, -2); ctx.lineTo(0, -6); ctx.lineTo(2, -2); ctx.closePath();
    ctx.fillStyle = '#27ae60'; ctx.fill();
    ctx.restore();
  }
  drawChili(cx - r * 0.3, cy - r * 0.05, -0.3);
  drawChili(cx + r * 0.35, cy + r * 0.1, 0.4);
  ctx.restore();
}

function drawBeefNoodle(ctx, cx, cy, size) {
  // 牛肉面条：圆碗 + 清汤 + 面条 + 牛肉片 + 小青菜
  var r = size * 0.38;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
  // 碗外
  ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.1, r, r * 0.55, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#b45309'; ctx.fill();
  // 清汤面
  ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.05, r * 0.85, r * 0.45, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#fff3b0'; ctx.fill();
  // 汤的油光
  ctx.beginPath(); ctx.ellipse(cx - r * 0.1, cy - r * 0.02, r * 0.55, r * 0.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,220,100,0.7)'; ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  // 面条（交叉线条）
  for (var i = 0; i < 5; i++) {
    var xx = cx - r * 0.6 + i * r * 0.3;
    ctx.beginPath();
    ctx.moveTo(xx - 3, cy - r * 0.2);
    ctx.bezierCurveTo(xx + 2, cy, xx - 2, cy + r * 0.15, xx + 3, cy + r * 0.3);
    ctx.strokeStyle = '#fffbe6'; ctx.lineWidth = 1.4; ctx.stroke();
  }
  // 牛肉片（3 片）
  var beefPts = [[-0.25, -0.1], [0.15, 0.05], [0.4, -0.05]];
  beefPts.forEach(function (bp) {
    ctx.save(); ctx.translate(cx + bp[0] * r, cy + bp[1] * r);
    ctx.beginPath(); ctx.ellipse(0, 0, r * 0.22, r * 0.12, 0.3, 0, Math.PI * 2);
    ctx.fillStyle = '#a04030'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, 0, r * 0.16, r * 0.08, 0.3, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,180,120,0.6)'; ctx.fill();
    ctx.restore();
  });
  // 小青菜
  ctx.save(); ctx.translate(cx - r * 0.1, cy + r * 0.08);
  ctx.fillStyle = '#2ecc71';
  ctx.beginPath(); ctx.ellipse(-3, -1, 4, 3, -0.4, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(3, -2, 4, 3, 0.4, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(0, 2, 3, 2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.restore();
}

function drawFriedChicken(ctx, cx, cy, size) {
  // 炸鸡块：金棕色不规则块状（像上校鸡块那种）
  var s = size * 0.42;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
  // 主体（不规则多边形）
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.6, cy - s * 0.5);
  ctx.lineTo(cx - s * 0.1, cy - s * 0.65);
  ctx.lineTo(cx + s * 0.45, cy - s * 0.4);
  ctx.lineTo(cx + s * 0.6, cy + s * 0.1);
  ctx.lineTo(cx + s * 0.3, cy + s * 0.55);
  ctx.lineTo(cx - s * 0.2, cy + s * 0.6);
  ctx.lineTo(cx - s * 0.55, cy + s * 0.25);
  ctx.closePath();
  var bg = ctx.createLinearGradient(cx, cy - s, cx, cy + s);
  bg.addColorStop(0, '#e67e22'); bg.addColorStop(1, '#922b21');
  ctx.fillStyle = bg; ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  // 酥脆小点（面包屑纹理）
  for (var i = 0; i < 14; i++) {
    var ang = Math.random() * Math.PI * 2;
    var rr = s * 0.55;
    var px = cx + Math.cos(ang) * rr * Math.random();
    var py = cy + Math.sin(ang) * rr * Math.random();
    ctx.beginPath(); ctx.arc(px, py, 1.2, 0, Math.PI * 2);
    ctx.fillStyle = Math.random() > 0.5 ? '#f39c12' : '#d35400'; ctx.fill();
  }
  // 高光
  ctx.beginPath(); ctx.ellipse(cx - s * 0.1, cy - s * 0.15, s * 0.3, s * 0.12, -0.3, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,220,100,0.55)'; ctx.fill();
  ctx.restore();
}

function drawFriedDumpling(ctx, cx, cy, size) {
  // 油炸饺子（煎饺）：三角形 + 金棕色 + 褶皱
  var s = size * 0.4;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
  // 饺子主体（三角形+圆角）
  ctx.beginPath();
  ctx.moveTo(cx - s, cy + s * 0.6);
  ctx.lineTo(cx + s, cy + s * 0.6);
  ctx.lineTo(cx, cy - s * 0.7);
  ctx.closePath();
  var bg = ctx.createLinearGradient(cx, cy - s, cx, cy + s);
  bg.addColorStop(0, '#f7dc6f'); bg.addColorStop(1, '#9a7d0a');
  ctx.fillStyle = bg; ctx.fill();
  // 底部煎焦痕迹
  ctx.beginPath(); ctx.moveTo(cx - s * 0.95, cy + s * 0.58);
  for (var i = 0; i <= 6; i++) {
    var x = cx - s + (i / 6) * s * 2;
    var y = cy + s * 0.6 - Math.sin(i * 1.2) * 2;
    ctx.lineTo(x, y);
  }
  ctx.strokeStyle = '#6e4f0a'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  // 饺子顶部褶皱
  for (var j = 0; j < 3; j++) {
    var fx = cx - s * 0.4 + j * s * 0.4;
    var fy = cy - s * 0.2 - j * s * 0.1;
    ctx.beginPath();
    ctx.moveTo(fx, fy - s * 0.2);
    ctx.lineTo(fx + 1, fy);
    ctx.lineTo(fx - 1, fy + s * 0.2);
    ctx.strokeStyle = '#b7950b'; ctx.lineWidth = 1; ctx.stroke();
  }
  // 高光
  ctx.beginPath(); ctx.moveTo(cx - s * 0.3, cy); ctx.lineTo(cx - s * 0.1, cy - s * 0.5);
  ctx.strokeStyle = 'rgba(255,255,200,0.7)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
}

function drawEgg(ctx, cx, cy, size) {
  // 鸡蛋：椭圆形白壳 + 切开露出蛋黄
  var w = size * 0.3, h = size * 0.4;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 2;
  // 完整一半（左）
  ctx.beginPath(); ctx.ellipse(cx - w * 0.15, cy, w * 0.85, h, 0, Math.PI * 0.5, Math.PI * 1.5);
  ctx.lineTo(cx - w * 0.15, cy); ctx.closePath();
  ctx.fillStyle = '#fef9e7'; ctx.fill();
  // 蛋壳阴影
  ctx.beginPath(); ctx.ellipse(cx - w * 0.15, cy, w * 0.85, h * 0.6, 0, Math.PI * 0.5, Math.PI * 1.5);
  ctx.strokeStyle = '#d68910'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  // 切开的一半（右）
  ctx.beginPath(); ctx.ellipse(cx + w * 0.15, cy, w * 0.85, h, 0, -Math.PI * 0.5, Math.PI * 0.5);
  ctx.lineTo(cx + w * 0.15, cy); ctx.closePath();
  ctx.fillStyle = '#fef9e7'; ctx.fill();
  // 蛋黄
  ctx.beginPath(); ctx.ellipse(cx + w * 0.25, cy - h * 0.1, w * 0.35, h * 0.42, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#f39c12'; ctx.fill();
  ctx.beginPath(); ctx.ellipse(cx + w * 0.22, cy - h * 0.15, w * 0.25, h * 0.3, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#e67e22'; ctx.fill();
  // 切平面
  ctx.beginPath(); ctx.moveTo(cx - w * 0.15, cy); ctx.lineTo(cx + w * 0.15, cy);
  ctx.strokeStyle = '#c0a060'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
}

function drawYuanBao(ctx, cx, cy, size) {
  // 金元宝：下圆上尖
  var s = size * 0.4;
  ctx.save();
  ctx.shadowColor = 'rgba(100,70,20,0.4)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 3;
  // 主体（梯形底边 + 弧顶）
  ctx.beginPath();
  ctx.moveTo(cx - s * 1.1, cy + s * 0.7);
  ctx.lineTo(cx + s * 1.1, cy + s * 0.7);
  ctx.quadraticCurveTo(cx + s * 0.7, cy + s * 0.3, cx + s * 0.9, cy - s * 0.3);
  ctx.quadraticCurveTo(cx, cy - s * 1.0, cx - s * 0.9, cy - s * 0.3);
  ctx.quadraticCurveTo(cx - s * 0.7, cy + s * 0.3, cx - s * 1.1, cy + s * 0.7);
  ctx.closePath();
  var bg = ctx.createLinearGradient(cx, cy - s, cx, cy + s);
  bg.addColorStop(0, '#fff176'); bg.addColorStop(0.5, '#ffd700'); bg.addColorStop(1, '#b7950b');
  ctx.fillStyle = bg; ctx.fill();
  // 上边高光
  ctx.beginPath();
  ctx.quadraticCurveTo(cx - s * 0.9, cy - s * 0.3, cx, cy - s * 1.0);
  ctx.quadraticCurveTo(cx + s * 0.9, cy - s * 0.3, cx + s * 0.75, cy - s * 0.1);
  ctx.quadraticCurveTo(cx, cy - s * 0.6, cx - s * 0.75, cy - s * 0.1);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,220,0.75)'; ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  // 底部深色描边
  ctx.beginPath();
  ctx.moveTo(cx - s * 1.1, cy + s * 0.7); ctx.lineTo(cx + s * 1.1, cy + s * 0.7);
  ctx.strokeStyle = '#8b6914'; ctx.lineWidth = 1.5; ctx.stroke();
  // 元宝顶部高光线
  ctx.beginPath(); ctx.moveTo(cx - s * 0.4, cy - s * 0.4); ctx.lineTo(cx + s * 0.4, cy - s * 0.4);
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.restore();
}

function drawLantern(ctx, cx, cy, size) {
  // 福灯笼：红色圆灯笼 + 金色顶底 + 福字
  var w = size * 0.35, h = size * 0.42;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
  // 灯笼主体（椭圆）
  ctx.beginPath(); ctx.ellipse(cx, cy, w, h, 0, 0, Math.PI * 2);
  var bg = ctx.createRadialGradient(cx - w * 0.3, cy - h * 0.3, 2, cx, cy, w);
  bg.addColorStop(0, '#ff6b6b'); bg.addColorStop(0.6, '#c0392b'); bg.addColorStop(1, '#8b0000');
  ctx.fillStyle = bg; ctx.fill();
  // 灯笼竖棱（3 条浅色线）
  ctx.strokeStyle = 'rgba(255,255,200,0.25)'; ctx.lineWidth = 1.2;
  for (var i = -1; i <= 1; i++) {
    ctx.beginPath(); ctx.moveTo(cx + i * w * 0.4, cy - h * 0.9);
    ctx.quadraticCurveTo(cx + i * w * 0.6, cy, cx + i * w * 0.4, cy + h * 0.9);
    ctx.stroke();
  }
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  // 顶部小金盖
  ctx.fillStyle = '#d4ac0d';
  roundRect(ctx, cx - w * 0.4, cy - h - 2, w * 0.8, 5, 1.5); ctx.fill();
  // 底部小金盖
  roundRect(ctx, cx - w * 0.4, cy + h - 3, w * 0.8, 5, 1.5); ctx.fill();
  // 顶绳
  ctx.strokeStyle = '#8b6914'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(cx, cy - h - 2); ctx.lineTo(cx, cy - h - size * 0.12); ctx.stroke();
  // 福字（金色）
  ctx.fillStyle = '#ffd700';
  ctx.font = 'bold ' + Math.floor(size * 0.28) + 'px ' + FONT;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 2;
  ctx.fillText('福', cx, cy + 1);
  ctx.restore();
}

/* 图标分发表 */
var DRAW_ICON = {
  bao: drawBao,
  rice: drawRice,
  rice_spicy: drawRiceSpicy,
  beef_noodle: drawBeefNoodle,
  roast_duck: drawFriedChicken,
  sour_soup_dumplings: drawFriedDumpling,
  egg: drawEgg,
  wild: drawYuanBao,
  scatter: drawLantern
};

/* ---------- 工厂 ---------- */
module.exports = function createRenderer(canvas, ctx, game) {
  var dpr = 1;
  var scale = 1, offX = 0, offY = 0;
  var rafId = null;
  var running = false;

  function resize() {
    var w = canvas.width, h = canvas.height;
    scale = Math.min(w / DW, h / DH);
    offX = (w - DW * scale) / 2;
    offY = (h - DH * scale) / 2;
  }

  /* ---------- 状态 ---------- */
  var reels = [];
  for (var i = 0; i < 5; i++) reels.push({ syms: ['egg', 'egg', 'egg'], strip: null, offset: 0, t0: 0, dur: 0, from: 0, to: 0, done: true });

  var highlight = null;
  var paylines = null;
  var winToast = null;
  var stageClear = null;
  var hintText = null;
  var overlay = null;
  var freeSpins = 0;
  var spinEnabled = true;
  var betMul = 1;
  var sfxOn = true;
  var particles = [];
  var marqueeX = 0;
  var lanterns = [];  // 装饰灯笼状态：{ x, baseY, amp, phase, speed }
  for (var li = 0; li < 4; li++) {
    lanterns.push({
      x: 40 + li * 95,
      baseY: 70 + (li % 2) * 20,
      amp: 4 + li * 1.5,
      phase: Math.random() * Math.PI * 2,
      speed: 0.5 + Math.random() * 0.3
    });
  }
  var prev = { coins: -1, score: -1, best: -1 };
  var pulse = { coins: 0, score: 0, best: 0 };

  /* ---------- 布局 ---------- */
  function L() {
    return {
      hudTop: 10, hudH: 56,
      frameX: 12, frameY: 74, frameW: DW - 24, frameH: 296,
      pad: 7, marqueeH: 25,
      bottomY: 74 + 296 + 10,
      statsY: 74 + 296 + 16,
      hintY: 74 + 296 + 52,
      betY: 74 + 296 + 78,
      spinY: 74 + 296 + 122, spinH: 68
    };
  }
  function reelArea(l) {
    return { x: l.frameX + l.pad, y: l.frameY + l.marqueeH, w: l.frameW - l.pad * 2, h: l.frameH - l.marqueeH - l.pad };
  }

  /* ---------- 公共 API ---------- */
  var api = {};
  api.start = function () {
    if (running) return;
    running = true;
    resize();
    loop();
  };
  api.stop = function () { running = false; if (rafId) cancelAnimationFrame(rafId); };
  api.resize = resize;
  api.requestDraw = function () { /* loop 持续绘制 */ };

  api.setReelSymbols = function (i, syms3) {
    reels[i].syms = syms3.slice();
    reels[i].strip = null;
    reels[i].offset = 0;
    reels[i].done = true;
  };

  api.rollReel = function (i, target3, dur) {
    return new Promise(function (resolve) {
      var r = reels[i];
      var strip = [];
      for (var k = 0; k < 16; k++) strip.push(SYMBOLS_REQUIRED.randSym());
      strip = strip.concat(target3);
      r.strip = strip;
      r.t0 = now();
      r.dur = dur;
      r.from = -(16 + 14) * rowH();
      r.to = -(16) * rowH();
      r.offset = r.from;
      r.done = false;
      r._resolve = resolve;
    });
  };

  function rowH() { var a = reelArea(L()); return a.h / 3; }
  function reelW() { var a = reelArea(L()); return a.w / 5; }

  api.highlight = function (wins) { highlight = { wins: wins, t0: now() }; };
  api.clearHighlight = function () { highlight = null; paylines = null; };
  api.drawPaylines = function (lines) { paylines = { lines: lines, t0: now() }; };
  api.clearPaylines = function () { paylines = null; };

  api.showWin = function (amount, tier) { winToast = { amount: amount, tier: tier, t0: now() }; };
  api.showStageClear = function (level) { stageClear = { level: level, t0: now() }; };
  api.hint = function (text, dur) { hintText = { text: text, t0: now(), dur: dur || 2000 }; };
  api.setFreeSpins = function (n) { freeSpins = n; };
  api.setSpinEnabled = function (b) { spinEnabled = b; };
  api.setBet = function (m) { betMul = m; };
  api.setSfxOn = function (b) { sfxOn = b; };
  api.setImages = function (map) { IMAGES = map || {}; };
  api.showStart = function () { overlay = { name: 'start' }; };
  api.showEnd = function (data) { overlay = { name: 'end', data: data }; };
  api.hideOverlays = function () { overlay = null; };

  api.confetti = function () {
    var colors = ['#c0392b', '#ffd700', '#e67e22', '#ff6b35', '#8e44ad', '#f1c40f', '#fff'];
    for (var i = 0; i < 90; i++) {
      particles.push({
        x: DW / 2 + (Math.random() - 0.5) * 80,
        y: DH * 0.35,
        vx: (Math.random() - 0.5) * 6,
        vy: -Math.random() * 7 - 3,
        life: 1, maxLife: 1,
        color: colors[i % colors.length],
        size: 3 + Math.random() * 4,
        grav: 0.12, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3
      });
    }
  };
  api.burstCenter = function (color, n, power) {
    var l = L(); var a = reelArea(l);
    var cx = a.x + a.w / 2, cy = a.y + a.h / 2;
    for (var i = 0; i < n; i++) {
      var ang = Math.random() * Math.PI * 2;
      var sp = (1 + Math.random() * 4) * power;
      particles.push({
        x: cx, y: cy,
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        life: 1, maxLife: 1, color: color, size: 2 + Math.random() * 3,
        grav: 0.04, rot: 0, vr: 0
      });
    }
  };

  /* ---------- 命中测试 ---------- */
  api.hitTest = function (x, y) {
    var l = L();
    var sx = DW / 2 - 120, sw = 240;
    if (x >= sx && x <= sx + sw && y >= l.spinY && y <= l.spinY + l.spinH) return 'spin';
    var bw = 70, gap = 10, total = bw * 3 + gap * 2;
    var bx = DW / 2 - total / 2;
    for (var b = 0; b < 3; b++) {
      var x0 = bx + b * (bw + gap);
      if (x >= x0 && x <= x0 + bw && y >= l.betY && y <= l.betY + 34) return 'bet' + (b + 1);
    }
    if (x >= DW - 40 && x <= DW - 10 && y >= l.hudTop && y <= l.hudTop + 30) return 'sfx';
    if (overlay) {
      if (overlay.name === 'start') {
        if (x >= DW / 2 - 100 && x <= DW / 2 + 100 && y >= DH / 2 + 70 && y <= DH / 2 + 118) return 'start';
      } else if (overlay.name === 'end') {
        if (x >= DW / 2 - 100 && x <= DW / 2 + 100 && y >= DH / 2 + 95 && y <= DH / 2 + 143) return 'again';
      }
    }
    return null;
  };

  /* ---------- 主循环 ---------- */
  function loop() {
    if (!running) return;
    rafId = requestAnimationFrame(loop);
    update();
    draw();
  }

  function update() {
    var t = now();
    for (var i = 0; i < reels.length; i++) {
      var r = reels[i];
      if (!r.done) {
        var p = Math.min(1, (t - r.t0) / r.dur);
        r.offset = r.from + (r.to - r.from) * easeOutCubic(p);
        if (p >= 1) {
          r.done = true;
          r.offset = 0;
          r.strip = null;
          if (r._resolve) { var rs = r._resolve; r._resolve = null; rs(); }
        }
      }
    }
    for (var k = particles.length - 1; k >= 0; k--) {
      var p2 = particles[k];
      p2.x += p2.vx; p2.y += p2.vy; p2.vy += p2.grav; p2.vx *= 0.99;
      p2.rot += p2.vr;
      p2.life -= 0.012;
      if (p2.life <= 0) particles.splice(k, 1);
    }
    marqueeX = (marqueeX - 0.4);
    if (marqueeX < -240) marqueeX = 0;

    if (game) {
      if (game.coins !== prev.coins) { prev.coins = game.coins; pulse.coins = t; }
      if (game.score !== prev.score) { prev.score = game.score; pulse.score = t; }
      if (game.best !== prev.best) { prev.best = game.best; pulse.best = t; }
    }
  }

  /* ---------- 绘制 ---------- */
  function draw() {
    if (!ctx) return;
    var cw = canvas.width, ch = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // 屏幕底色
    var bg = ctx.createLinearGradient(0, 0, 0, ch);
    bg.addColorStop(0, '#3d1a08'); bg.addColorStop(0.5, '#5a2a10'); bg.addColorStop(1, '#2d1205');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, cw, ch);

    ctx.save();
    ctx.translate(offX, offY);
    ctx.scale(scale, scale);

    drawBackground();
    drawHUD();
    drawFrame();
    drawReels();
    drawPaylinesLayer();
    drawWinToast();
    drawBottom();
    drawFX();
    drawOverlays();

    ctx.restore();
  }

  function drawBackground() {
    // 木墙纹理（斜线条纹）
    ctx.save();
    ctx.strokeStyle = 'rgba(140,80,30,0.35)';
    ctx.lineWidth = 1.2;
    for (var y = -20; y < DH + 20; y += 14) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(DW, y - 8);
      ctx.stroke();
    }
    ctx.restore();
    // 深棕遮罩（让木纹不抢）
    ctx.fillStyle = 'rgba(30,10,0,0.35)'; ctx.fillRect(0, 0, DW, DH);
    // 顶部挂着的 4 个灯笼（轻微晃动）
    var t = now() / 1000;
    lanterns.forEach(function (la) {
      var y = la.baseY + Math.sin(t * la.speed + la.phase) * la.amp;
      // 挂绳
      ctx.strokeStyle = 'rgba(180,120,40,0.6)'; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(la.x, 0); ctx.lineTo(la.x, y - 20); ctx.stroke();
      // 小灯笼（缩小版）
      ctx.save(); ctx.translate(la.x, y); ctx.scale(0.6, 0.6);
      drawLantern(ctx, 0, 0, 60);
      ctx.restore();
    });
    // 暖金光晕（中心偏上）
    var g1 = ctx.createRadialGradient(DW / 2, DH * 0.35, 0, DW / 2, DH * 0.35, 280);
    g1.addColorStop(0, 'rgba(255,180,80,0.22)'); g1.addColorStop(1, 'rgba(255,180,80,0)');
    ctx.fillStyle = g1; ctx.fillRect(0, 0, DW, DH);
    // 底部暗角
    var vg = ctx.createRadialGradient(DW / 2, DH / 2, 160, DW / 2, DH / 2, 460);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, DW, DH);
    // 左下「酒」、右下「菜」小装饰（印章）
    ctx.save(); ctx.font = 'bold 22px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(120,30,15,0.45)';
    roundRect(ctx, 22, DH - 70, 36, 36, 4); ctx.fill();
    ctx.fillStyle = 'rgba(255,220,180,0.9)'; ctx.fillText('酒', 40, DH - 52);
    ctx.fillStyle = 'rgba(120,30,15,0.45)';
    roundRect(ctx, DW - 58, DH - 70, 36, 36, 4); ctx.fill();
    ctx.fillStyle = 'rgba(255,220,180,0.9)'; ctx.fillText('菜', DW - 40, DH - 52);
    ctx.restore();
  }

  function textPulse(t) { var dt = now() - t; return dt < 200 ? 1 + 0.12 * (1 - dt / 200) : 1; }

  function drawHUD() {
    var l = L();
    // 品牌（金字 + 红底装饰）
    ctx.save();
    ctx.font = 'bold 22px ' + FONT;
    ctx.fillStyle = '#ffd700';
    ctx.shadowColor = 'rgba(180,50,20,0.9)'; ctx.shadowBlur = 8;
    ctx.fillText('吃点', 14, l.hudTop + 24);
    ctx.restore();
    ctx.font = '10px ' + FONT; ctx.fillStyle = 'rgba(255,220,170,0.7)';
    ctx.fillText('满汉全席 · 十关闯关', 14, l.hudTop + 40);

    // 计时 pill（红金）
    var isWarn = game && game.timeLeft <= 60;
    var tcol = isWarn ? '#ff6b6b' : '#ffd700';
    var mm = game ? Math.floor(game.timeLeft / 60) : 10;
    var ss = game ? game.timeLeft % 60 : 0;
    var timeStr = mm + ':' + String(ss).padStart(2, '0');
    ctx.save();
    roundRect(ctx, DW - 126, l.hudTop, 78, 30, 15);
    ctx.fillStyle = isWarn ? 'rgba(180,30,20,0.45)' : 'rgba(139,69,19,0.55)';
    ctx.fill();
    ctx.strokeStyle = isWarn ? '#ff6b6b' : '#ffd700'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.font = 'bold 16px ' + FONT;
    ctx.fillStyle = tcol; ctx.textAlign = 'center';
    ctx.fillText(timeStr, DW - 87, l.hudTop + 21);
    ctx.textAlign = 'left';
    ctx.restore();

    // 音效开关（右上角）
    ctx.save();
    roundRect(ctx, DW - 40, l.hudTop, 30, 30, 15);
    ctx.fillStyle = sfxOn ? 'rgba(139,69,19,0.55)' : 'rgba(70,48,34,0.6)';
    ctx.fill();
    ctx.strokeStyle = sfxOn ? '#ffd700' : 'rgba(255,215,0,0.35)';
    ctx.lineWidth = 1.5; ctx.stroke();
    ctx.font = 'bold 13px ' + FONT;
    ctx.fillStyle = sfxOn ? '#ffd700' : 'rgba(255,220,180,0.45)';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(sfxOn ? '声' : '静', DW - 25, l.hudTop + 16);
    ctx.restore();

    // 关卡进度条
    var py = l.hudTop + 46;
    ctx.font = '11px ' + FONT; ctx.fillStyle = 'rgba(255,220,170,0.85)';
    var lvText = '第 ' + ((game ? game.stage : 0) + 1) + ' / 10 关';
    var goal = game ? SYMBOLS_REQUIRED.STAGE_GOALS[game.stage] : SYMBOLS_REQUIRED.STAGE_GOALS[0];
    var prevV = (game && game.stage > 0) ? SYMBOLS_REQUIRED.STAGE_GOALS[game.stage - 1] : 0;
    var pct = game ? Math.min(1, Math.max(0, (game.score - prevV) / (goal - prevV))) : 0;
    ctx.fillText(lvText, 14, py + 9);
    ctx.textAlign = 'right';
    ctx.fillText('目标 ' + fmt(goal), DW - 14, py + 9);
    ctx.textAlign = 'left';
    var bw2 = DW - 28, bx2 = 14, by = py + 13;
    roundRect(ctx, bx2, by, bw2, 6, 3); ctx.fillStyle = 'rgba(255,200,150,0.15)'; ctx.fill();
    var pg = ctx.createLinearGradient(bx2, 0, bx2 + bw2, 0);
    pg.addColorStop(0, '#c0392b'); pg.addColorStop(1, '#ffd700');
    roundRect(ctx, bx2, by, bw2 * pct, 6, 3); ctx.fillStyle = pg; ctx.fill();
  }

  function drawFrame() {
    var l = L();
    var t = now() / 1000;
    // 外框（木纹 + 金色描边）
    roundRect(ctx, l.frameX - 4, l.frameY - 4, l.frameW + 8, l.frameH + 8, 16);
    var grad = ctx.createLinearGradient(l.frameX, l.frameY, l.frameX + l.frameW, l.frameY + l.frameH);
    grad.addColorStop(0, '#d4ac0d'); grad.addColorStop(0.5, '#ffd700'); grad.addColorStop(1, '#d4ac0d');
    ctx.strokeStyle = grad; ctx.lineWidth = 3; ctx.shadowColor = 'rgba(200,60,20,0.9)'; ctx.shadowBlur = 12; ctx.stroke();
    ctx.shadowBlur = 0;
    // 内框（红底 + 深木纹理）
    roundRect(ctx, l.frameX, l.frameY, l.frameW, l.frameH, 11);
    ctx.fillStyle = '#2a0f05'; ctx.fill();
    // 内框木纹理
    ctx.save();
    roundRect(ctx, l.frameX, l.frameY, l.frameW, l.frameH, 11); ctx.clip();
    ctx.strokeStyle = 'rgba(139,69,19,0.25)'; ctx.lineWidth = 0.8;
    for (var wy = l.frameY; wy < l.frameY + l.frameH; wy += 8) {
      ctx.beginPath(); ctx.moveTo(l.frameX, wy); ctx.lineTo(l.frameX + l.frameW, wy); ctx.stroke();
    }
    ctx.restore();
    // 顶部跑马灯（红底金边）
    ctx.save();
    roundRect(ctx, l.frameX + 8, l.frameY + 6, l.frameW - 16, 18, 9);
    ctx.clip();
    var marqueeBg = ctx.createLinearGradient(l.frameX, 0, l.frameX + l.frameW, 0);
    marqueeBg.addColorStop(0, '#7b241c'); marqueeBg.addColorStop(1, '#922b21');
    ctx.fillStyle = marqueeBg; ctx.fillRect(l.frameX + 8, l.frameY + 6, l.frameW - 16, 18);
    ctx.font = 'bold 11px ' + FONT;
    ctx.fillStyle = '#ffd700';
    var msg = '★ 三连成菜 · 连号翻倍 · 万能元宝百搭 · 集齐福灯笼免费加餐 ★ 十关连闯吃遍满汉全席 ';
    var tw = ctx.measureText(msg).width;
    var xx = l.frameX + 12 + marqueeX;
    while (xx < l.frameX + l.frameW - 8) { ctx.fillText(msg, xx, l.frameY + 19); xx += tw; }
    ctx.restore();
    // 轻微浮动红光
    var fl = Math.sin(t * 1.5) * 0.5 + 0.5;
    ctx.fillStyle = 'rgba(192,57,43,' + (0.04 + fl * 0.03) + ')';
    ctx.fillRect(l.frameX, l.frameY + 28, l.frameW, l.frameH - 28);
    // 四角「寿」「喜」小印章装饰
    var decos = [
      [l.frameX + 6, l.frameY + 30, '喜'],
      [l.frameX + l.frameW - 26, l.frameY + 30, '寿'],
      [l.frameX + 6, l.frameY + l.frameH - 26, '禄'],
      [l.frameX + l.frameW - 26, l.frameY + l.frameH - 26, '财']
    ];
    decos.forEach(function (d) {
      ctx.save(); ctx.font = 'bold 12px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(120,30,15,0.6)';
      roundRect(ctx, d[0], d[1], 20, 20, 2); ctx.fill();
      ctx.fillStyle = '#ffd700';
      ctx.fillText(d[2], d[0] + 10, d[1] + 11);
      ctx.restore();
    });
  }

  function drawTile(x, y, w, h, sym, opts) {
    opts = opts || {};
    var c = SYM_COLORS[sym] || ['#888', '#444'];
    var pad = 3;
    // 方牌背景（渐变）
    roundRect(ctx, x + pad, y + pad, w - pad * 2, h - pad * 2, 8);
    var g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, c[0]); g.addColorStop(1, c[1]);
    ctx.fillStyle = g; ctx.fill();
    // 牌面高光
    ctx.save();
    roundRect(ctx, x + pad, y + pad, w - pad * 2, (h - pad * 2) * 0.4, 8); ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(x + pad, y + pad, w - pad * 2, h);
    ctx.restore();
    // 底部深色边（模拟立体）
    ctx.save();
    roundRect(ctx, x + pad, y + h - pad - 3, w - pad * 2, 3, 2);
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fill();
    ctx.restore();
    // 边框（金色）
    ctx.strokeStyle = 'rgba(255,215,0,0.5)'; ctx.lineWidth = 1;
    roundRect(ctx, x + pad, y + pad, w - pad * 2, h - pad * 2, 8); ctx.stroke();
    // 画图标：优先使用 3D 图片资源，未加载时退回程序化简笔绘制
    var img = IMAGES[sym];
    var iw = img ? (img.width || img.naturalWidth || 0) : 0;
    var ih = img ? (img.height || img.naturalHeight || 0) : 0;
    if (iw && ih) {
      var availW = w - pad * 2 - 2, availH = h - pad * 2 - 2;
      var k = Math.min(availW / iw, availH / ih);
      var dw = iw * k, dh = ih * k;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    } else if (DRAW_ICON[sym]) {
      DRAW_ICON[sym](ctx, x + w / 2, y + h / 2, Math.min(w, h) - pad * 4);
    } else {
      // fallback：写符号名
      ctx.save();
      ctx.font = 'bold ' + Math.floor(h * 0.4) + 'px ' + FONT;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      var nm = SYMBOLS[sym] ? SYMBOLS[sym].ch : '?';
      ctx.fillText(nm, x + w / 2, y + h / 2 + 1);
      ctx.restore();
    }
  }

  function drawReels() {
    var l = L();
    var a = reelArea(l);
    var rw = a.w / 5, rh = a.h / 3;
    var t = now();
    ctx.save();
    roundRect(ctx, a.x, a.y, a.w, a.h, 8); ctx.clip();

    for (var c = 0; c < 5; c++) {
      var r = reels[c];
      var rx = a.x + c * rw;
      if (r.strip) {
        var moving = (t - r.t0) / r.dur;
        var blurAlpha = Math.min(0.9, moving * 1.4);
        for (var i = 0; i < r.strip.length; i++) {
          var yy = a.y + i * rh + r.offset;
          if (yy < -rh || yy > a.y + a.h) continue;
          drawTile(rx, yy, rw, rh, r.strip[i]);
        }
        ctx.fillStyle = 'rgba(255,220,180,' + (0.06 * blurAlpha) + ')';
        ctx.fillRect(rx + 3, a.y, rw - 6, a.h);
      } else {
        for (var row = 0; row < 3; row++) {
          drawTile(rx, a.y + row * rh, rw, rh, r.syms[row]);
        }
      }
    }

    // 成菜高亮（红光金边）
    if (highlight) {
      var ph = (Math.sin(t / 90) + 1) / 2;
      highlight.wins.forEach(function (w) {
        if (w.line === undefined) return;
        var rows = PAYLINES[w.line];
        rows.forEach(function (row, ci) {
          if (ci >= (w.count || 0)) return;
          var xx = a.x + ci * rw, yy = a.y + row * rh;
          ctx.save();
          ctx.shadowColor = w.color; ctx.shadowBlur = 14 + ph * 12;
          roundRect(ctx, xx + 2, yy + 2, rw - 4, rh - 4, 10);
          ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 3; ctx.stroke();
          ctx.restore();
        });
      });
      var hasScatter = highlight.wins.some(function (w) { return w.scatter; });
      if (hasScatter) {
        for (var cc = 0; cc < 5; cc++) {
          for (var rr2 = 0; rr2 < 3; rr2++) {
            var sym = reels[cc].syms ? reels[cc].syms[rr2] : null;
            if (sym === 'scatter') {
              var xxs = a.x + cc * rw, yys = a.y + rr2 * rh;
              ctx.save(); ctx.shadowColor = '#fff6e8'; ctx.shadowBlur = 16 + ph * 12;
              roundRect(ctx, xxs + 2, yys + 2, rw - 4, rh - 4, 10);
              ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 3; ctx.stroke(); ctx.restore();
            }
          }
        }
      }
    }
    ctx.restore();

    // 轴分隔线（深红木纹缝）
    ctx.save(); ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1.2;
    for (var s = 1; s < 5; s++) { ctx.beginPath(); ctx.moveTo(a.x + s * rw, a.y); ctx.lineTo(a.x + s * rw, a.y + a.h); ctx.stroke(); }
    ctx.restore();
  }

  function drawPaylinesLayer() {
    if (!paylines) return;
    var l = L(); var a = reelArea(l);
    var rw = a.w / 5, rh = a.h / 3;
    var t = now();
    ctx.save();
    paylines.lines.forEach(function (w) {
      var rows = PAYLINES[w.line];
      ctx.beginPath();
      rows.forEach(function (row, c) {
        var px = a.x + c * rw + rw / 2;
        var py = a.y + row * rh + rh / 2;
        if (c === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = '#ffd700';
      ctx.lineWidth = 3;
      ctx.shadowColor = '#c0392b'; ctx.shadowBlur = 14;
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -((t / 30) % 18);
      ctx.stroke();
    });
    ctx.restore();
  }

  function drawWinToast() {
    if (!winToast) return;
    var l = L(); var a = reelArea(l);
    var t = (now() - winToast.t0) / 1000;
    if (t > 1.6) { winToast = null; return; }
    var scale, alpha;
    if (t < 0.25) { scale = easeOutBack(t / 0.25); alpha = t / 0.25; }
    else if (t < 1.0) { scale = 1; alpha = 1; }
    else { scale = 1 + (t - 1) * 0.3; alpha = 1 - (t - 1) / 0.6; }
    var cx = a.x + a.w / 2, cy = a.y + a.h / 2;
    var gold = winToast.tier >= 2;
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(scale, scale);
    ctx.font = 'bold ' + (gold ? 42 : 34) + 'px ' + FONT;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = '#c0392b'; ctx.shadowBlur = 22;
    ctx.fillStyle = '#ffd700';
    ctx.globalAlpha = alpha;
    ctx.fillText('+' + fmt(winToast.amount), 0, 0);
    if (winToast.tier >= 1) {
      ctx.font = 'bold 14px ' + FONT; ctx.shadowBlur = 8;
      ctx.fillStyle = gold ? '#ff6b35' : '#ffd700';
      ctx.fillText(gold ? '满汉全席！' : '上菜！', 0, 32);
    }
    ctx.restore();
  }

  function drawBottom() {
    var l = L();
    // 统计三栏（红金配色）
    var items = [
      { label: '金币', val: game ? game.coins : 0, key: 'coins', col: '#ffd700' },
      { label: '本关', val: game ? game.score : 0, key: 'score', col: '#ff6b35' },
      { label: '最佳', val: game ? game.best : 0, key: 'best', col: '#f8c471' }
    ];
    var cw = (DW - 28 - 2 * 8) / 3;
    items.forEach(function (it, i) {
      var x = 14 + i * (cw + 8), y = l.statsY;
      var ps = textPulse(pulse[it.key]);
      ctx.save();
      roundRect(ctx, x, y, cw, 40, 10);
      ctx.fillStyle = 'rgba(139,69,19,0.55)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,215,0,0.45)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.font = '10px ' + FONT; ctx.fillStyle = 'rgba(255,220,180,0.8)';
      ctx.textAlign = 'center'; ctx.fillText(it.label, x + cw / 2, y + 15);
      ctx.translate(x + cw / 2, y + 30); ctx.scale(ps, ps);
      ctx.font = 'bold 17px ' + FONT; ctx.fillStyle = it.col;
      ctx.fillText(fmt(it.val), 0, 0);
      ctx.restore();
    });

    // 提示条
    if (hintText) {
      var dt = (now() - hintText.t0);
      if (dt < hintText.dur) {
        var a2 = dt < 300 ? dt / 300 : (dt > hintText.dur - 300 ? (hintText.dur - dt) / 300 : 1);
        ctx.save(); ctx.globalAlpha = a2;
        ctx.font = '11px ' + FONT; ctx.fillStyle = 'rgba(255,220,180,0.9)'; ctx.textAlign = 'center';
        ctx.fillText(hintText.text, DW / 2, l.hintY + 14);
        ctx.restore();
      } else hintText = null;
    }

    // 餐标按钮（红金）
    var bw = 70, gap = 10, total = bw * 3 + gap * 2;
    var bx = DW / 2 - total / 2;
    [1, 2, 5].forEach(function (m, i) {
      var x = bx + i * (bw + gap), on = (game ? game.betMul : 1) === m;
      ctx.save();
      roundRect(ctx, x, l.betY, bw, 34, 10);
      if (on) { var gg = ctx.createLinearGradient(x, l.betY, x, l.betY + 34); gg.addColorStop(0, '#c0392b'); gg.addColorStop(1, '#8b0000'); ctx.fillStyle = gg; }
      else ctx.fillStyle = 'rgba(139,69,19,0.55)';
      ctx.fill();
      ctx.strokeStyle = on ? '#ffd700' : 'rgba(255,215,0,0.35)'; ctx.lineWidth = on ? 2 : 1; ctx.stroke();
      ctx.font = 'bold 14px ' + FONT; ctx.fillStyle = on ? '#fff' : 'rgba(255,220,180,0.85)';
      ctx.textAlign = 'center'; ctx.fillText('×' + m, x + bw / 2, l.betY + 23);
      ctx.restore();
    });

    // 上菜按钮（红金主色 + 金字）
    var sx = DW / 2 - 120, sw = 240, sy = l.spinY, sh = l.spinH;
    var enabled = spinEnabled && !overlay;
    ctx.save();
    roundRect(ctx, sx, sy, sw, sh, 16);
    var gbt = ctx.createLinearGradient(sx, sy, sx, sy + sh);
    if (enabled) { gbt.addColorStop(0, '#e74c3c'); gbt.addColorStop(0.5, '#c0392b'); gbt.addColorStop(1, '#7b241c'); }
    else { gbt.addColorStop(0, '#555'); gbt.addColorStop(1, '#333'); }
    ctx.fillStyle = gbt; ctx.fill();
    ctx.shadowColor = enabled ? '#c0392b' : 'transparent'; ctx.shadowBlur = enabled ? 16 : 0;
    ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.font = 'bold 28px ' + FONT; ctx.fillStyle = enabled ? '#ffd700' : '#777';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 2;
    ctx.fillText('上 菜', DW / 2, sy + sh / 2 - 8);
    ctx.shadowBlur = 0;
    ctx.font = '11px ' + FONT; ctx.fillStyle = enabled ? '#ffd700' : '#888';
    var cost = SYMBOLS_REQUIRED.BASE_BET * (game ? game.betMul : 1);
    ctx.fillText('餐费 ' + fmt(cost) + ' 金币', DW / 2, sy + sh / 2 + 16);
    ctx.restore();

    // 免费加餐徽标
    if (freeSpins > 0) {
      var fx = DW / 2 - 55, fy = l.spinY + sh - 4;
      ctx.save();
      roundRect(ctx, fx, fy, 110, 26, 13);
      var fgg = ctx.createLinearGradient(fx, fy, fx, fy + 26);
      fgg.addColorStop(0, '#d4ac0d'); fgg.addColorStop(1, '#b7950b');
      ctx.fillStyle = fgg; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.font = 'bold 12px ' + FONT; ctx.fillStyle = '#7b241c'; ctx.textAlign = 'center';
      ctx.fillText('加餐 × ' + freeSpins, DW / 2, fy + 17);
      ctx.restore();
    }
  }

  function drawFX() {
    if (!particles.length) return;
    ctx.save();
    particles.forEach(function (p) {
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    });
    ctx.restore();
  }

  function drawStageClear() {
    if (!stageClear) return;
    var t = (now() - stageClear.t0) / 1000;
    if (t > 1.8) { stageClear = null; return; }
    var scale, alpha;
    if (t < 0.4) { scale = easeOutBack(t / 0.4); alpha = t / 0.4; }
    else if (t < 1.2) { scale = 1; alpha = 1; }
    else { scale = 1; alpha = 1 - (t - 1.2) / 0.6; }
    ctx.save();
    ctx.translate(DW / 2, DH / 2 - 60); ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.font = 'bold 36px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = '#c0392b'; ctx.shadowBlur = 20; ctx.fillStyle = '#ffd700';
    ctx.fillText('第 ' + stageClear.level + ' 关 通过', 0, 0);
    ctx.font = 'bold 16px ' + FONT; ctx.fillStyle = '#ffd700'; ctx.shadowBlur = 8;
    ctx.fillText('计时重置 · 继续上菜', 0, 30);
    ctx.restore();
  }

  function drawOverlays() {
    drawStageClear();
    if (!overlay) return;
    // 木色遮罩
    ctx.save();
    ctx.fillStyle = 'rgba(30,8,0,0.88)';
    ctx.fillRect(0, 0, DW, DH);

    if (overlay.name === 'start') {
      // 开始页：对联 + 灯笼 + 饭店名
      // 中心灯笼
      ctx.save(); ctx.translate(DW / 2, DH / 2 - 205); ctx.scale(1.2, 1.2);
      drawLantern(ctx, 0, 0, 80);
      ctx.restore();
      // 标题
      ctx.font = 'bold 40px ' + FONT; ctx.fillStyle = '#ffd700'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.shadowColor = '#c0392b'; ctx.shadowBlur = 20;
      ctx.fillText('吃点', DW / 2, DH / 2 - 95);
      ctx.font = '14px ' + FONT; ctx.fillStyle = 'rgba(255,220,180,0.85)'; ctx.shadowBlur = 0;
      ctx.fillText('★ 满汉全席 · 十关闯关 ★', DW / 2, DH / 2 - 55);
      ctx.fillText('三连成菜 · 万能元宝百搭 · 集齐福灯笼免费加餐', DW / 2, DH / 2 - 32);
      ctx.font = '12px ' + FONT; ctx.fillStyle = 'rgba(255,220,180,0.65)';
      ctx.fillText('每关限时 10 分钟 · 累计做到 10,000 营业额通关', DW / 2, DH / 2 - 10);
      // 开始按钮（红金）
      var by = DH / 2 + 70, bh = 48;
      roundRect(ctx, DW / 2 - 100, by, 200, bh, 24);
      var gg = ctx.createLinearGradient(DW / 2 - 100, by, DW / 2 - 100, by + bh);
      gg.addColorStop(0, '#e74c3c'); gg.addColorStop(1, '#7b241c');
      ctx.fillStyle = gg; ctx.fill();
      ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.font = 'bold 22px ' + FONT; ctx.fillStyle = '#ffd700';
      ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 2;
      ctx.fillText('开 张 营 业', DW / 2, by + bh / 2);
      ctx.restore();
    } else if (overlay.name === 'end') {
      var d = overlay.data || {};
      ctx.font = 'bold 36px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = d.win ? '#ffd700' : '#ff6b6b';
      ctx.shadowColor = d.win ? '#c0392b' : '#8b0000'; ctx.shadowBlur = 18;
      ctx.fillText(d.win ? '满汉全席 通关' : '本店打烊', DW / 2, DH / 2 - 120);
      ctx.shadowBlur = 0;
      var rows = [
        ['累计营业额', fmt(d.score || 0), '#ffd700'],
        ['到达关卡', (d.stage || 0) + ' / 10', '#ffd700'],
        ['最佳纪录', fmt(d.best || 0), '#ff6b35'],
        ['剩余金币', fmt(d.coins || 0), '#fff'],
        ['总用时', d.time || '0:00', 'rgba(255,220,180,0.85)']
      ];
      ctx.font = '15px ' + FONT;
      rows.forEach(function (r, i) {
        var ry = DH / 2 - 70 + i * 32;
        ctx.fillStyle = 'rgba(255,220,180,0.65)'; ctx.textAlign = 'left';
        ctx.fillText(r[0], DW / 2 - 90, ry);
        ctx.fillStyle = r[2]; ctx.textAlign = 'right'; ctx.font = 'bold 16px ' + FONT;
        ctx.fillText(r[1], DW / 2 + 90, ry);
        ctx.font = '15px ' + FONT;
      });
      // 再来一局
      var ay = DH / 2 + 95, ah = 48;
      roundRect(ctx, DW / 2 - 100, ay, 200, ah, 24);
      var gg2 = ctx.createLinearGradient(DW / 2 - 100, ay, DW / 2 - 100, ay + ah);
      gg2.addColorStop(0, '#c0392b'); gg2.addColorStop(1, '#7b241c');
      ctx.fillStyle = gg2; ctx.fill();
      ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.font = 'bold 20px ' + FONT; ctx.fillStyle = '#ffd700'; ctx.textAlign = 'center';
      ctx.fillText('再 开 一 桌', DW / 2, ay + ah / 2);
    }
    ctx.restore();
  }

  api.screenToDesign = function (px, py) {
    return { x: (px - offX) / scale, y: (py - offY) / scale };
  };

  return api;
};
},{}];
var cache={};function require(id){if(cache[id])return cache[id].exports;var m=modules[id];if(!m)throw new Error("unknown module: "+id);var mod={exports:{}};cache[id]=mod;m[0](require,mod,mod.exports);return mod.exports;}
require("adapter.js");
window.JixiangRestaurant={boot:require("main.js").boot};
})();