/* ============================================================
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
