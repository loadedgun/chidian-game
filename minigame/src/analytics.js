/* ============================================================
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
