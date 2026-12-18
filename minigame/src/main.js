/* ============================================================
 * 吃点 · 启动 / 主循环 / 输入
 * 兼容抖音小游戏（tt.*）与浏览器环境，便于本地联调。
 * ============================================================ */
'use strict';

var Logic = require('./logic.js');
var createRenderer = require('./render.js');
var Analytics = require('./analytics.js');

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
