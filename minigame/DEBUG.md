# 吃点 · 抖音小游戏调试指引

本工程已从纯 H5（DOM）移植为 **抖音小游戏（Canvas）** 工程，可在抖音开发者工具中编译、断点调试与真机预览。
玩法逻辑与 `index.html`（H5 版）完全一致，仅渲染层从 DOM 改为 Canvas，以便在无 DOM 的小游戏容器中运行。

---

## 一、工程结构

```
neon-tiger-slots/
├── index.html              # H5 浏览器版（保留，可直接双击玩）
├── minigame/               # ★ 抖音小游戏工程（用开发者工具打开此目录）
│   ├── game.js             # 入口：加载兼容层 + 启动游戏
│   ├── game.json           # 小游戏配置（方向/状态栏/超时，官方字段）
│   ├── project.config.json # 工程配置（appid / 编译类型 / 调试开关）
│   ├── icon.png            # 游戏图标 1024×1024
│   ├── src/
│   │   ├── adapter.js      # tt-adapter：补 window/localStorage/RAF 全局
│   │   ├── logic.js        # 纯逻辑：符号/风味值/判定/关卡/计时（与H5一致）
│   │   ├── render.js       # Canvas 渲染层：背景/HUD/卷轴/动画/粒子/弹层
│   │   └── main.js         # 启动/游戏循环/触摸输入（兼容 tt 与浏览器）
│   └── DEBUG.md            # 本文件
└── preview/                # 浏览器联调包（本地快速验证用，不进小游戏工程）
    ├── index.html
    └── bundle.js
```

---

## 二、安装 VS Code「抖音小游戏」插件（编辑 / 校验用）

VS Code 插件只做**代码编辑辅助**（API 联想、`game.json`/`project.config.json` 字段校验、项目模板），不负责运行游戏；运行调试在「抖音开发者工具」里完成。

1. 打开 VS Code → 扩展（Ctrl+Shift+X）
2. 搜索 **「抖音小程序」** 或 **「抖音小游戏」**，安装官方插件
3. 用 VS Code 打开 `minigame/` 目录
4. 插件会自动校验：
   - `game.json` 字段合法性（我已只用官方字段：`deviceOrientation` / `showStatusBar` / `networkTimeout`）
   - `project.config.json` 字段合法性
   - `tt.*` API 调用提示
5. 在 `src/*.js` 里写代码时会有 `tt` API 的联想与补全

> 提示：代码里我用了 `require('./xxx.js')`（CommonJS），小游戏基础库原生支持，插件也能正确识别。

---

## 三、用「抖音开发者工具」编译与调试（核心）

### 1. 下载安装
去 [抖音开放平台](https://developer.open-douyin.com) → 文档 → 开发工具，下载安装 **抖音开发者工具**（桌面 IDE）。

### 2. 配置 AppID
打开 `minigame/project.config.json`，把 `appid` 占位符换成你自己的：

```json
"appid": "tt0000000000000000"   // ← 替换为开放平台申请的小游戏 AppID
```

- 还没有 AppID？去 [抖音开放平台](https://developer.open-douyin.com) → 控制台 → 创建小游戏应用，拿到 `tt...` 的 AppID。
- 没有 AppID 也能用工具的**测试号 / 无 AppID 模式**本地编译预览，但真机预览必须用正式 AppID。

### 3. 导入工程
1. 打开抖音开发者工具 → **导入项目**
2. 目录选择 `neon-tiger-slots/minigame/`
3. 类型选 **小游戏**，AppID 填上面的，确认导入

### 4. 编译
- 工具会自动读取 `game.js` → `game.json` → `project.config.json` 并编译。
- 顶部点 **编译**（或 Ctrl+B），左侧模拟器即出现游戏画面。
- `project.config.json` 里我设了：
  - `"minified": false` → **不压缩代码**，这样 Sources 面板里是可读源码，方便断点。
  - `"es6": true` → 基础库把 ES6 转 ES5，兼容低版本。

### 5. 断点调试（关键）
1. 顶部切换到 **调试器**（或 Sources / 源码）面板
2. 左侧文件树打开 `src/logic.js` / `src/render.js` / `src/main.js`
3. 在想断的行号点一下设断点（例如 `logic.js` 的 `spin()` 内、`evalBoard` 返回处）
4. 模拟器里点「上菜」→ 命中断点后可：
   - 查看 / 修改变量（`G` 状态、`grid`、`res` 结果）
   - 单步跳过（F10）/ 单步进入（F11）/ 继续（F8）
   - 调用栈、作用域面板
5. **Console 面板**：直接输入 `game.coins`、`game.spin()` 等实时调试（需在 Console 里拿到实例；可在 `main.js` 临时 `globalThis.__game = game` 暴露）

### 6. Console 日志
代码里的 `console.log` 会输出到工具的 **Console** 面板。若运行空白，先看 Console 是否有报错：
- `tt is not defined` → 没在小游戏容器运行（确认 compileType=game）
- `xxx is not a function` → 多半是某个 `tt.*` API 在当前基础库版本不支持，换 `libVersion`

### 7. 真机调试 / 预览
- 顶部 **预览** → 生成二维码 → 抖音 App 扫码，在手机上真机运行。
- 顶部 **真机调试** → 手机扫码后，手机画面与电脑调试器同步，可在电脑上给手机里的游戏下断点、看日志（排查机型兼容问题用这个）。

---

## 四、浏览器快速联调（不装开发者工具也能改）

改渲染/玩法时，想秒级看效果，用 `preview/` 目录在浏览器跑：

```bash
cd neon-tiger-slots/preview
python3 -m http.server 8080
# 浏览器打开 http://localhost:8080
```

代码改动后重新打包：
```bash
node /data/user/work/bundle.js   # 生成 preview/bundle.js
```

> `preview/bundle.js` 是把 `src/*.js` 打包成浏览器可运行的单文件，**仅用于本地联调**，小游戏工程用的是 `src/*.js` 源码，不走 bundle。

`main.js` 会自动检测：有 `tt` 走小游戏分支，没有就走浏览器分支（用鼠标/触摸 + WebAudio）。所以同一份 `src/` 代码在两边都能跑。

---

## 五、移植说明（理解了好调试）

| 模块 | H5 版 | 小游戏版 |
|---|---|---|
| 渲染 | DOM div + CSS 动画 | Canvas2D 绘制（`render.js`） |
| 输入 | DOM click 事件 | `tt.onTouchStart`（`main.js`） |
| 画布 | 浏览器自带 | `tt.createCanvas()` |
| 音效 | WebAudio | WebAudio（基础库支持），不支持时静默降级 |
| 存储 | `localStorage` | `adapter.js` 把 `localStorage` 映射到 `tt.setStorageSync` |
| 逻辑/玩法 | `evalBoard` 等 | 原样搬到 `logic.js`，**逐行一致**，RTP 不变 |

调试时记住：**改玩法看 `logic.js`，改画面看 `render.js`，改启动/输入看 `main.js`**。

---

## 六、常见问题

**Q：模拟器黑屏 / 空白？**
A：先看 Console 报错。常见是 `game.js` 路径或 `require` 失败；确认 `miniprogramRoot` 指向 `minigame/` 且 `game.js` 在根目录。

**Q：手机上字体不是中文字体？**
A：小游戏内置中文字体，`render.js` 已指定 `"PingFang SC","Microsoft YaHei",sans-serif`；若个别机型显示方框，换基础库版本或改用图片字形。

**Q：想换音效为抖音官方音频 API？**
A：把 `main.js` 的 `createSfx` 里 WebAudio 部分替换为 `tt.createInnerAudioContext()` 播放音频文件即可，调用接口不变。

**Q：断点不生效？**
A：确认 `project.config.json` 的 `minified` 为 `false`，并重新编译；Sources 里点开的是带源码的文件而非压缩后的。
