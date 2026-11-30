'use strict';

/**
 * 浏览器调试入口：node server.js
 * 打开 http://localhost:5173 （Chrome / Edge 的麦克风授权会按 origin 记住）
 */

const path = require('path');
const { createStaticServer } = require('./static-server');

const PORT = Number(process.env.PORT) || 5173;
const server = createStaticServer(path.join(__dirname, 'src'));

server.listen(PORT, () => {
  console.log(`提词器已启动： http://localhost:${PORT}`);
});
