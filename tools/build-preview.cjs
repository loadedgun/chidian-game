#!/usr/bin/env node
/**
 * 把 minigame/src 的四个模块打包成浏览器可运行的 preview/bundle.js。
 *
 * 用途：仓库里没有原始打包器（交付说明里写的是原作者机器上的
 *       `node /data/user/work/bundle.js`，已随仓库丢失），此脚本按
 *       v1.0.0 产物逆向还原了打包格式，输出与线上分发的 bundle.js 逐字节一致。
 *
 * 用法：
 *   node build-preview.cjs <src目录> <输出文件>
 *   node build-preview.cjs ./minigame/src ./preview/bundle.js
 *
 * 打包规则（与线上产物严格一致，勿随意改动，否则 MD5 会变）：
 *   1. 模块顺序固定：adapter.js → analytics.js → logic.js → main.js → render.js
 *   2. 包体为 `(function(){var modules={}; ... })();`，每个模块是
 *      modules["name.js"]=[function(require,module,exports){<原文>},{}];
 *   3. 源码里的 require('./x.js') 改写为 require('x.js')
 *   4. 文件末尾无换行
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ORDER = ['adapter.js', 'analytics.js', 'logic.js', 'main.js', 'render.js'];
const srcDir = path.resolve(process.argv[2] || 'minigame/src');
const outFile = path.resolve(process.argv[3] || 'preview/bundle.js');

let out = '(function(){var modules={};';
for (const name of ORDER) {
  let src = fs.readFileSync(path.join(srcDir, name), 'utf8');
  src = src.replace(/require\('\.\/([^']+)'\)/g, "require('$1')");
  out += 'modules["' + name + '"]=[function(require,module,exports){' + src + '},{}];\n';
}
out += 'var cache={};function require(id){if(cache[id])return cache[id].exports;var m=modules[id];if(!m)throw new Error("unknown module: "+id);var mod={exports:{}};cache[id]=mod;m[0](require,mod,mod.exports);return mod.exports;}\n';
out += 'require("adapter.js");\n';
out += 'window.JixiangRestaurant={boot:require("main.js").boot};\n';
out += '})();';

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, out);
console.log('已生成 ' + outFile + '（' + Buffer.byteLength(out) + ' 字节）');
