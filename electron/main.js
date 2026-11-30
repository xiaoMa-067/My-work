'use strict';

const { app, BrowserWindow, session, ipcMain, shell, clipboard } = require('electron');
const path = require('path');
const { createStaticServer } = require('../static-server');

let mainWindow = null;
let server = null;
let appUrl = '';

// 单实例：避免同时开两个进程抢占端口，导致本地存储的访问地址变化
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

// 允许通过环境变量重定向用户数据目录（便携运行 / 绿色版场景）
if (process.env.TCQ_USER_DATA) {
  app.setPath('userData', process.env.TCQ_USER_DATA);
}

/**
 * 通过本地 http 提供页面，而不是 file://
 * 这样 Worker / fetch / 媒体设备枚举 / 权限记忆的行为与浏览器一致
 */
/**
 * 固定端口启动本地 http 服务。
 * 关键：localStorage 按「协议 + 主机 + 端口」隔离，端口一旦随机，
 * 每次启动都是新的存储空间，登录状态与稿件就会全部丢失。
 * 因此优先使用固定端口，仅在被占用时顺延。
 */
const PREFERRED_PORT = Number(process.env.TCQ_PORT) || 43110;

function listen(port) {
  return new Promise((resolve, reject) => {
    const s = createStaticServer(path.join(__dirname, '..', 'src'));
    const onError = (err) => {
      s.removeListener('listening', onListening);
      s.close();
      reject(err);
    };
    const onListening = () => {
      s.removeListener('error', onError);
      resolve(s);
    };
    s.once('error', onError);
    s.once('listening', onListening);
    s.listen(port, '127.0.0.1');
  });
}

async function startServer() {
  for (let p = PREFERRED_PORT; p < PREFERRED_PORT + 10; p += 1) {
    try {
      server = await listen(p);
      appUrl = 'http://127.0.0.1:' + p + '/';
      return appUrl;
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') continue;
      throw err;
    }
  }
  server = await listen(0);
  appUrl = 'http://127.0.0.1:' + server.address().port + '/';
  return appUrl;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#F5F5F6',
    title: '提词器',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 关键：窗口被直播软件遮挡 / 最小化时，仍保持语音监听与定时器运行
      backgroundThrottling: false
    }
  });

  mainWindow.removeMenu();
  mainWindow.loadURL(appUrl);

  // 外链一律用系统浏览器打开，避免应用内跳走
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/**
 * 权限策略：
 * - 麦克风（media / audioCapture）一律放行。Chromium 会把授权结果持久化到用户数据目录，
 *   因此语音识别自动重连时不会再弹权限框。
 * - 其它权限不主动申请。
 */
function setupPermissions() {
  const ses = session.defaultSession;

  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'media' || permission === 'audioCapture') return callback(true);
    return callback(false);
  });

  ses.setPermissionCheckHandler((webContents, permission) => {
    if (permission === 'media' || permission === 'audioCapture') return true;
    return false;
  });

  // 允许页面内的麦克风设备枚举拿到完整设备名（否则 label 为空）
  ses.setDevicePermissionHandler((details) => {
    return details.deviceType === 'audioinput' || details.deviceType === 'audio';
  });
}

app.whenReady().then(async () => {
  setupPermissions();
  await startServer();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  if (server) {
    server.close();
    server = null;
  }
});

// ---- 渲染进程能力桥接 ----

ipcMain.handle('app:sound-settings', async () => {
  // Windows 声音设置（录制设备）
  try {
    await shell.openExternal('ms-settings:sound');
    return true;
  } catch (err) {
    return false;
  }
});

ipcMain.handle('win:set-always-on-top', (event, value) => {
  if (!mainWindow) return false;
  mainWindow.setAlwaysOnTop(!!value, 'normal');
  return !!value;
});

ipcMain.handle('clipboard:read', () => {
  try { return clipboard.readText() || ''; } catch (err) { return ''; }
});

ipcMain.handle('app:open-external', async (event, url) => {
  try {
    const target = String(url || '');
    if (!/^https?:\/\//i.test(target)) return false;
    await shell.openExternal(target);
    return true;
  } catch (err) {
    return false;
  }
});

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  platform: process.platform
}));
