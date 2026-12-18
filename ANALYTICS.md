# 本地行为统计（ANALYTICS）

> 版本：v1.1.0 ｜ 适用范围：H5 与抖音小游戏（共用 `minigame/src/analytics.js`）
> 当前状态：**只在本机记录，不发任何网络请求**；后续接线上渠道只需替换 transport。

## 一、边界与原则

| 原则 | 落地方式 |
| --- | --- |
| 不联网 | 模块内没有任何 `fetch` / `XMLHttpRequest` / `WebSocket` / `sendBeacon` / 图片信标 |
| 不采集个人信息 | 不记录昵称、头像、手机号、地理位置、IP、UA、屏幕分辨率、设备型号、OpenID |
| 不做设备指纹 | 会话 id 为 16 位随机十六进制，**每次页面加载重新生成，不落盘**，无法跨会话关联 |
| 可关闭 | `boot(canvas, { analytics: false })` 完全停用；代码里也不会自动重开 |
| 可清除 | 看数页一键清空，或 `analytics.clear()` / 手动删存储键 |
| 有容量上限 | 环形缓冲：最多 1000 条或约 200KB，超出自动淘汰最旧的 |

## 二、事件定义

所有事件写入同一个本地数组，字段含义如下（`t` 毫秒时间戳、`q` 自增序号由模块统一补）。

| 事件 | 触发时机 | 字段 |
| --- | --- | --- |
| `session_start` | 页面启动、`boot()` 成功 | `v` 事件结构版本 |
| `session_end` | 页面隐藏/卸载（`pagehide`、`visibilitychange=hidden`、`tt.onHide`） | `sid` 会话 id、`dur` 停留秒数、`run` 是否正在局内（0/1）、`lv` 当前关卡 |
| `level_start` | 开局进入第 1 关、以及每关通过后进入下一关 | `lv` 关卡号（1–10）、`target` 该关目标营业额 |
| `level_complete` | 营业额达标进入下一关；第 10 关达标时带 `final=1` | `lv`、`dur` 本关用时秒、`score` 累计营业额、`final`（可选） |
| `level_fail` | 本局结束但未通关 | `lv`、`dur` 本关用时秒、`score`、`reason` = `timeout`（倒计时归零）或 `coins`（金币耗尽） |
| `spin` | 每次真正转起来的转盘（含免费加餐轮） | `lv`、`bet` 本次下注（免费轮为 0）、`win` 本次赢奖、`bal` 转后金币余额、`free` 是否免费轮（0/1） |
| `free_trigger` | 集齐福灯笼触发免费加餐 | `lv`、`n` 本次赠送次数 |
| `free_end` | 免费加餐全部用完 | `lv`、`n` 结束前剩余次数 |
| `game_quit` | 局内直接离开页面 | `lv`、`score`、`dur` 本局已进行秒数 |

说明：

- `spin` 的 `win` 为本次结算的赢奖总额（含该次转盘触发的免费轮赢奖会分别记在各自的 `spin` 上），因此 `Σwin ÷ Σbet` 即为**整体 RTP 的本地近似值**；因为样本极小，只作参考，正式 RTP 以 `npm run rtp:gate` 为准。
- 关卡用时来自 `level_start` 与 `level_complete`/`level_fail` 的时间差；一跳两级时，两个 `level_complete` 共用同一段用时（会体现在样本里，不影响通过率）。
- 埋点是**旁路监听**：只包装既有的 `startGame / checkStage / endGame / spin`，不改变任何判定、数值与返回行为。

## 三、存储

| 项 | 值 |
| --- | --- |
| 存储键 | `cd_ev_v1` |
| 结构 | JSON 数组，元素形如 `{"t":1766...,"q":42,"e":"spin","lv":3,"bet":100,"win":0,"bal":1900,"free":0}` |
| H5 | 浏览器原生 `localStorage`（由 `adapter.js` 保留的 `__localStorageNative` 引用取得，不影响游戏原有的"H5 存档仅内存"行为） |
| 抖音 | `tt.getStorageSync` / `tt.setStorageSync`（经 `adapter.js` 的 localStorage 映射） |
| 容量 | 最多 **1000 条** 或 JSON 约 **200KB**，写入时自动从最旧开始淘汰 |
| 写盘时机 | 200ms 节流批量写入；`session_end` 与页面卸载时强制 flush |

## 四、怎么查看

### 1. H5（本机浏览器）

1. 打开 `preview/index.html` 玩几局（通过本地静态服务或直接双击）。
2. 打开 `preview/stats.html`，同源读取 `localStorage` 并展示：
   - 事件总数、会话数、时间跨度
   - 转盘次数（付费/免费）、总下注与总赢奖、本地 RTP、命中率
   - **关卡漏斗**（每关进入/通过/失败/通过率）与**平均、中位时长**
   - 免费加餐触发次数与平均赠送轮数
   - 余额起始/结束/最低/最高
   - 最近 20 条事件明细

页面带 `noindex, nofollow`，无任何外部请求；「导出 JSON」用 Blob 本地下载，「导入 JSON」可加载导出文件（用于查看抖音端数据）。

### 2. 抖音小游戏（开发者工具）

抖音端没有浏览器页面，取数走开发者工具：

1. 打开抖音开发者工具 → 导入 `minigame/` → 编译运行，玩几局。
2. 顶部「调试器 / Console」里直接取数：

```js
tt.getStorageSync('cd_ev_v1')        // 查看原始 JSON 数组
copy(tt.getStorageSync('cd_ev_v1'))  // 复制到剪贴板，存成 events.json
tt.removeStorageSync('cd_ev_v1')     // 清空
```

3. 把复制的数组包成 `{"events":[...]}`（或直接用数组）存为 `events.json`，任选其一查看：
   - 用 `preview/stats.html` 的「导入导出的 JSON」；
   - 用命令行：`node tools/stats-report.cjs events.json`（文本）或 `--csv`（表格）。

> 部分基础库版本的 Storage 面板也能直接浏览 `tt.setStorageSync` 的键值，若面板可用，找到 `cd_ev_v1` 即可。

### 3. 命令行汇总

```bash
node tools/stats-report.cjs events.json            # 文本摘要
node tools/stats-report.cjs events.json --csv      # CSV
node tools/stats-report.cjs events.json --csv --out stats.csv
```

## 五、清空

| 场景 | 操作 |
| --- | --- |
| H5 | `preview/stats.html` → 「清空本地数据」，或 Console：`localStorage.removeItem('cd_ev_v1')` |
| 抖音 | Console：`tt.removeStorageSync('cd_ev_v1')`，或开发者工具 Storage 面板删除该键 |
| 代码内 | `analytics.clear()`（同时清内存与存储） |

## 六、后续接线上渠道

事件结构、聚合逻辑（`preview/stats-core.js`）与看数页都不需要改，只需替换 `analytics.js` 里的 transport：

1. 目前 transport = `persist()`：把数组 `JSON.stringify` 后写入本地存储。
2. 接线上时新增一个发送函数（例如批量 POST 到你们的数据接口），在 `persist()` 之后调用；保留本地环形缓冲作为离线兜底，发送成功再裁剪。
3. 需要新增字段时，只加在 `track()` 的 `props` 里，并同步更新本文档的字段表；`v`（事件结构版本）递增。

> 注意：接入线上涉及后端、隐私政策与合规（未成年人保护、数据出境等），届时需要单独评审，不在本次范围内。

## 七、已知取舍

- 只用本地存储，因此**跨设备、跨浏览器看不到同一份数据**，换设备等于从零开始。
- 清浏览器缓存/重装会丢数据；1000 条上限下，重度试玩会滚动淘汰最旧记录。
- 会话 id 不落盘，`session_end` 之外的事件不带 `sid` 时无法跨会话串联（当前设计即"不追踪个人"）。
- 未采 `session_duration` 之外的停留时长、未采点击坐标、未采帧率/机型——刻意留白，避免指纹化。
