# 吃点（chidian-game）

中式美食题材的 5 轴 × 3 行、5 条成菜线、10 关限时闯关小游戏。同一份源码同时服务两端：

- **H5 端（线上）**：<https://chidiangame.traesite.cn/>
- **抖音小游戏端**：`minigame/` 目录整体导入抖音开发者工具后编译上传

> 当前版本 **v1.0.1**（2026-12-18，RTP 校准至 88.0%）。v1.0.0 交付说明与验收用例见 [`交付说明.md`](./交付说明.md)，RTP 口径见 [`RTP.md`](./RTP.md)。

## 目录结构

```
├── minigame/                 # ★ 抖音小游戏包（导入开发者工具的唯一目录）
│   ├── game.js               #   入口：加载 adapter 后调用 src/main.js 的 boot()
│   ├── game.json             #   竖屏 / 隐藏状态栏 / 请求超时
│   ├── project.config.json   #   工程配置（appid 需替换为正式值）
│   ├── icon.png              #   1024×1024 提审图标
│   ├── DEBUG.md              #   抖音开发者工具调试指引
│   ├── src/                  #   ★ 唯一可维护源码（两端共用）
│   │   ├── adapter.js        #     平台适配：window / localStorage / RAF / performance
│   │   ├── logic.js          #     纯逻辑：符号、权重、赔付线、关卡、计时（无 DOM 依赖）
│   │   ├── render.js         #     Canvas 渲染：360×640 设计空间、HUD、卷轴、弹层
│   │   └── main.js           #     启动、输入分发、WebAudio 音效合成
│   └── assets/icons-256/     #   9 张 256px 运行图标
├── preview/                  # ★ H5 端发布产物（线上就是这份）
│   ├── index.html
│   ├── bundle.js             #   由 minigame/src 打包而来，勿手改
│   └── assets/icons-256/
├── tools/
│   ├── build-preview.cjs     # 打包器：src → preview/bundle.js
│   ├── rtp-sim.cjs           # RTP 模拟器（种子可复现，复用 logic.js 判定）
│   ├── rtp-baseline.json     # RTP 回归基线 + 目标门限配置
│   ├── rtp-regression.cjs    # 确定性点值回归：数值漂移即失败
│   └── rtp-gate.cjs          # 目标门限：整体 RTP 必须在 87.9%~88.1%
├── RTP.md                    # RTP 口径、调整记录、模拟方法与实测基线
├── package.json              # 零依赖，仅定义 npm scripts
├── 交付说明.md                # v1.0.0 交付说明（含玩法数值、验收用例、版本记录）
└── .gitignore
```

美术母版（512px / AI 原图）与早期 H5 原型 `index.html` 不参与发布，保留在 [Release v1.0.0](https://github.com/loadedgun/chidian-game/releases/tag/v1.0.0) 的资产 `chidian-game-1.0.0.zip` 中。

## 两端共用同一份源码

```
minigame/src/*.js ──┬── 抖音小游戏：直接 require 源码运行（不走 bundle）
                    └── H5：tools/build-preview.cjs 打包成 preview/bundle.js 后运行
```

`main.js` 运行时自动判断：存在 `tt` 走小游戏分支（`tt.createCanvas` / `tt.onTouchStart`），否则走浏览器分支（DOM canvas + 鼠标/触摸 + WebAudio）。`logic.js` 与平台无关，两端行为一致。**改玩法只动 `logic.js`，改画面只动 `render.js`，改启动/输入只动 `main.js`。**

## 构建

打包器零依赖，只需 Node.js：

```bash
node tools/build-preview.cjs minigame/src preview/bundle.js
```

输出（v1.0.1 赔率校准后）：

| 项目 | 期望值 |
| --- | --- |
| 文件大小 | `68688` 字节 |
| MD5 | `303af6927879fdca45ffb79119bd2444` |

> 线上站点 <https://chidiangame.traesite.cn/> 目前仍是 v1.0.0（MD5 `6c3558eb5ea4744119d7cb5b1a175be9`），v1.0.1 待发布；发布后应变为上表的值。

校验：

```bash
md5sum preview/bundle.js          # macOS: md5 -q preview/bundle.js
git diff --stat -- preview/bundle.js   # 无改动即说明产物与提交版本一致
```

## 度量与回归（RTP）

口径定义、统计方法与实测基线的完整说明见 [`RTP.md`](./RTP.md)。工具零依赖，直接复用 `minigame/src/logic.js` 的判定与结算：

```bash
npm run rtp                                  # 100 万局 / seed 20261207 / bet 100
npm run rtp -- --spins 200000 --seed 7 --bet 100
npm test                                     # 确定性点值回归（~2s，数值漂移即失败）
npm run rtp:gate                             # 目标门限：88.0%±0.1pp（3600 万局，~21s）
npm run check                                # 上两条串行
```

当前基线（v1.0.1）：整体 RTP **88.002%**，95% CI [87.907%, 88.096%]；基础局 82.687%，免费轮贡献 5.315pp。目标 88.0%，门限 87.9%~88.1% 已固化在 `tools/rtp-baseline.json` 的 `gate` 段。

## 本地运行（H5）

```bash
python3 -m http.server 8080 --directory preview
# 浏览器打开 http://127.0.0.1:8080/
```

也可以直接双击 `preview/index.html`（无外部依赖，可离线运行）。

## 抖音小游戏端

只能在 **Windows + 抖音开发者工具** 中完成，命令行无法替代：

1. 打开 `minigame/project.config.json`，把 `appid` 的占位符 `tt0000000000000000` 换成开放平台的正式 AppID。
2. 开发者工具「导入项目」→ 选择 `minigame/` → 类型「小游戏」。
3. 「编译」后在模拟器验收（`minified: false`，可直接断点调试源码）。
4. 「预览」生成二维码，抖音 App 扫码真机验收；「真机调试」可远程断点。
5. 上传版本后勾选「选择测试通道」，生成测试版二维码。

注意：

- 上传时**只打包 `minigame/`**，`preview/` 与美术母版不要一并上传。
- 小游戏端跑的是 `src/*.js` 源码，**不需要** `preview/bundle.js`；但改完 `src/` 后仍需重新打包 H5 产物再发布 H5。
- `project.config.json` 里的 `appid` 属于个人/主体配置，提交前请勿写入正式值。

## 版本与发布

- 发版前先确认 H5 产物已重新打包并提交（见「构建」校验表），且 `npm test` 通过。
- 版本号记录在 `交付说明.md` 的「版本记录」、`package.json` 的 `version` 与 Git tag 上，三处需同步。
- 历史交付包以 GitHub Release 资产形式归档：`v1.0.0` → `chidian-game-1.0.0.zip`（含美术母版与早期原型）。
