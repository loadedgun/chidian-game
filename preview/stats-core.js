/* ============================================================
 * 本地看数的聚合核心（零依赖）
 * 同时供 preview/stats.html（浏览器）与 tools/stats-report.cjs（Node）使用，
 * 保证两边算出来的指标一致。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StatsCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function analyze(events) {
    events = events || [];
    var byEvent = {};
    var sessions = {};
    var spins = { paid: 0, free: 0, bet: 0, paidWin: 0, totalWin: 0, winners: 0 };
    var levels = {};
    var free = { triggers: 0, awards: 0, ends: 0 };
    var balance = { first: null, last: null, min: null, max: null };
    var from = null, to = null;

    function level(lv) {
      lv = lv || 0;
      if (!levels[lv]) levels[lv] = { lv: lv, start: 0, complete: 0, fail: 0, durs: [] };
      return levels[lv];
    }

    for (var i = 0; i < events.length; i++) {
      var e = events[i] || {};
      var name = e.e || 'unknown';
      byEvent[name] = (byEvent[name] || 0) + 1;
      if (typeof e.t === 'number') {
        if (from === null || e.t < from) from = e.t;
        if (to === null || e.t > to) to = e.t;
      }
      if (e.sid) sessions[e.sid] = 1;

      if (name === 'level_start') {
        level(e.lv).start++;
      } else if (name === 'level_complete') {
        var lc = level(e.lv);
        lc.complete++;
        if (typeof e.dur === 'number') lc.durs.push(e.dur);
        if (e.final) levels._final = (levels._final || 0) + 1;
      } else if (name === 'level_fail') {
        var lf = level(e.lv);
        lf.fail++;
        if (typeof e.dur === 'number') lf.durs.push(e.dur);
      } else if (name === 'spin') {
        var isFree = e.free === 1;
        if (isFree) spins.free++; else spins.paid++;
        spins.bet += e.bet || 0;
        spins.totalWin += e.win || 0;
        if (!isFree) spins.paidWin += e.win || 0;
        if ((e.win || 0) > 0) spins.winners++;
        if (typeof e.bal === 'number') {
          if (balance.first === null) balance.first = e.bal;
          balance.last = e.bal;
          if (balance.min === null || e.bal < balance.min) balance.min = e.bal;
          if (balance.max === null || e.bal > balance.max) balance.max = e.bal;
        }
      } else if (name === 'free_trigger') {
        free.triggers++;
        free.awards += e.n || 0;
      } else if (name === 'free_end') {
        free.ends++;
      }
    }

    var levelList = [];
    Object.keys(levels).forEach(function (k) {
      if (k === '_final') return;
      var L = levels[k];
      var durs = L.durs.slice().sort(function (a, b) { return a - b; });
      var sum = 0;
      for (var j = 0; j < durs.length; j++) sum += durs[j];
      levelList.push({
        lv: L.lv,
        start: L.start,
        complete: L.complete,
        fail: L.fail,
        passRate: L.start > 0 ? L.complete / L.start : 0,
        avgDur: durs.length ? sum / durs.length : 0,
        medianDur: durs.length ? durs[Math.floor(durs.length / 2)] : 0,
        minDur: durs.length ? durs[0] : 0,
        maxDur: durs.length ? durs[durs.length - 1] : 0,
        samples: durs.length
      });
    });
    levelList.sort(function (a, b) { return a.lv - b.lv; });

    var spinTotal = spins.paid + spins.free;
    return {
      total: events.length,
      byEvent: byEvent,
      sessionCount: Object.keys(sessions).length,
      from: from,
      to: to,
      spanSec: (from !== null && to !== null) ? Math.round((to - from) / 1000) : 0,
      spins: {
        paid: spins.paid,
        free: spins.free,
        total: spinTotal,
        totalBet: spins.bet,
        totalWin: spins.totalWin,
        paidWin: spins.paidWin,
        baseRTP: spins.bet > 0 ? spins.paidWin / spins.bet : 0,
        overallRTP: spins.bet > 0 ? spins.totalWin / spins.bet : 0,
        hitRate: spinTotal ? spins.winners / spinTotal : 0,
        freeRatio: spinTotal ? spins.free / spinTotal : 0
      },
      levels: levelList,
      finalCompletes: levels._final || 0,
      free: {
        triggers: free.triggers,
        awards: free.awards,
        ends: free.ends,
        avgAward: free.triggers ? free.awards / free.triggers : 0
      },
      balance: balance
    };
  }

  function pct(v) { return (v * 100).toFixed(2) + '%'; }
  function num(v) { return Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function dur(sec) {
    sec = Math.round(sec || 0);
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + '分' + (s < 10 ? '0' : '') + s + '秒';
  }

  function toText(r) {
    var out = [];
    out.push('== 本地行为统计 ==');
    out.push('事件总数: ' + num(r.total) + '    会话数: ' + r.sessionCount);
    if (r.from !== null) {
      out.push('时间范围: ' + new Date(r.from).toLocaleString() + ' ~ ' + new Date(r.to).toLocaleString() +
        '（跨度 ' + dur(r.spanSec) + '）');
    }
    out.push('');
    out.push('-- 事件分布 --');
    Object.keys(r.byEvent).sort().forEach(function (k) {
      out.push('  ' + k + ': ' + r.byEvent[k]);
    });
    out.push('');
    out.push('-- 转盘 --');
    out.push('  次数: 付费 ' + num(r.spins.paid) + ' / 免费 ' + num(r.spins.free) + '（免费占比 ' + pct(r.spins.freeRatio) + '）');
    out.push('  总下注: ' + num(r.spins.totalBet) + ' 金币    总赢奖: ' + num(r.spins.totalWin) + ' 金币');
    out.push('  本机 RTP: 整体 ' + pct(r.spins.overallRTP) + ' / 基础局 ' + pct(r.spins.baseRTP) + '（小样本，仅供参考）');
    out.push('  命中率: ' + pct(r.spins.hitRate));
    out.push('');
    out.push('-- 关卡漏斗 --');
    out.push('  关卡  进入  通过  失败  通过率   平均时长   中位时长   样本');
    r.levels.forEach(function (L) {
      out.push('  ' + ('  ' + L.lv).slice(-3) + '   ' + String(L.start).padStart(4) + '  ' +
        String(L.complete).padStart(4) + '  ' + String(L.fail).padStart(4) + '  ' +
        pct(L.passRate).padStart(7) + '  ' + dur(L.avgDur).padStart(8) + '  ' +
        dur(L.medianDur).padStart(8) + '  ' + String(L.samples).padStart(4));
    });
    if (r.finalCompletes) out.push('  通关（第 10 关达标）次数: ' + r.finalCompletes);
    out.push('');
    out.push('-- 免费加餐 --');
    out.push('  触发 ' + r.free.triggers + ' 次，共赠送 ' + r.free.awards + ' 轮（平均 ' +
      r.free.avgAward.toFixed(2) + ' 轮/次），结束 ' + r.free.ends + ' 次');
    out.push('');
    out.push('-- 余额 --');
    if (r.balance.first === null) out.push('  无转盘记录');
    else out.push('  起始 ' + num(r.balance.first) + ' → 结束 ' + num(r.balance.last) +
      '（最低 ' + num(r.balance.min) + '，最高 ' + num(r.balance.max) + '）');
    return out.join('\n');
  }

  function toCSV(r) {
    var rows = [['section', 'key', 'value']];
    rows.push(['overview', 'events', r.total]);
    rows.push(['overview', 'sessions', r.sessionCount]);
    rows.push(['overview', 'span_sec', r.spanSec]);
    Object.keys(r.byEvent).sort().forEach(function (k) { rows.push(['event', k, r.byEvent[k]]); });
    rows.push(['spin', 'paid', r.spins.paid]);
    rows.push(['spin', 'free', r.spins.free]);
    rows.push(['spin', 'total_bet', r.spins.totalBet]);
    rows.push(['spin', 'total_win', r.spins.totalWin]);
    rows.push(['spin', 'base_rtp', r.spins.baseRTP.toFixed(6)]);
    rows.push(['spin', 'overall_rtp', r.spins.overallRTP.toFixed(6)]);
    rows.push(['spin', 'hit_rate', r.spins.hitRate.toFixed(6)]);
    rows.push(['free', 'triggers', r.free.triggers]);
    rows.push(['free', 'awards', r.free.awards]);
    rows.push(['free', 'ends', r.free.ends]);
    r.levels.forEach(function (L) {
      rows.push(['level', L.lv + '_start', L.start]);
      rows.push(['level', L.lv + '_complete', L.complete]);
      rows.push(['level', L.lv + '_fail', L.fail]);
      rows.push(['level', L.lv + '_pass_rate', L.passRate.toFixed(4)]);
      rows.push(['level', L.lv + '_avg_dur', Math.round(L.avgDur)]);
    });
    if (r.balance.first !== null) {
      rows.push(['balance', 'first', r.balance.first]);
      rows.push(['balance', 'last', r.balance.last]);
      rows.push(['balance', 'min', r.balance.min]);
      rows.push(['balance', 'max', r.balance.max]);
    }
    return rows.map(function (row) { return row.join(','); }).join('\n');
  }

  return { analyze: analyze, toText: toText, toCSV: toCSV, pct: pct, num: num, dur: dur };
});
