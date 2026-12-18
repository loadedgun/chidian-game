/* 抖音小游戏入口：先加载兼容层，再启动游戏 */
require('./src/adapter.js');
var main = require('./src/main.js');
main.boot();
