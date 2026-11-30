'use strict';

/**
 * LivePrompter 官网 + 注册 / 云端备份后端
 *
 * - 静态站点：site/
 * - 安装包下载：/download（支持断点续传）
 * - 注册 / 登录 / 稿件同步：/api/*
 * - 管理后台：/admin.html
 *
 * 存储：优先 MySQL（环境变量 MYSQL_URL 或 MYSQL_HOST/MYSQL_USER/MYSQL_PASSWORD/MYSQL_DATABASE），
 * 未配置时退回临时目录文件存储，便于本地预览。
 */

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const ROOT = __dirname;
const SITE_DIR = path.join(ROOT, 'site');

const PORT = Number(process.env.PORT) || 8000;
const HOST = '0.0.0.0';
const SECRET = process.env.APP_SECRET || 'liveprompter-default-secret-change-me';
const ADMIN_ACCOUNT = process.env.ADMIN_ACCOUNT || 'Mpxsdsg';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '123456';
const DOWNLOAD_FILE = process.env.DOWNLOAD_FILE || 'downloads/LivePrompter-1.4.1.exe';
const MAX_BODY = 6 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.exe': 'application/octet-stream',
  '.zip': 'application/zip'
};

/* ---------------- 基础工具 ---------------- */

function json(res, status, data) {
  const body = JSON.stringify(data || {});
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('内容过大'), { code: 'TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(Object.assign(new Error('请求格式不正确'), { code: 'BAD_JSON' }));
      }
    });
    req.on('error', reject);
  });
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), String(salt), 32).toString('hex');
}

function newSalt() {
  return crypto.randomBytes(16).toString('hex');
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function signToken(payload) {
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('hex');
  return body + '.' + sig;
}

function verifyToken(token) {
  if (!token || token.indexOf('.') < 0) return null;
  const [body, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', SECRET).update(body).digest('hex');
  const a = Buffer.from(sig || '');
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (!payload || (payload.exp && payload.exp < Date.now())) return null;
    return payload;
  } catch (err) {
    return null;
  }
}

function bearer(req) {
  const raw = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(raw);
  return m ? m[1].trim() : '';
}

const attempts = new Map();
function rateLimit(ip, key, max) {
  const bucket = ip + '|' + key;
  const now = Date.now();
  const item = attempts.get(bucket) || { count: 0, reset: now + 10 * 60 * 1000 };
  if (now > item.reset) { item.count = 0; item.reset = now + 10 * 60 * 1000; }
  item.count += 1;
  attempts.set(bucket, item);
  return item.count <= (max || 30);
}

/* ---------------- 存储：MySQL（可选）+ 文件兜底 ---------------- */

const DATA_DIR = path.join(process.env.TMPDIR || os.tmpdir(), 'liveprompter-data');
const FILE_DB = path.join(DATA_DIR, 'store.json');

let mysql = null;
let sqlStore = null;

function mysqlConfig() {
  if (process.env.MYSQL_URL || process.env.DATABASE_URL) {
    return { uri: process.env.MYSQL_URL || process.env.DATABASE_URL };
  }
  if (process.env.MYSQL_HOST) {
    return {
      host: process.env.MYSQL_HOST,
      port: Number(process.env.MYSQL_PORT) || 3306,
      user: process.env.MYSQL_USER || 'root',
      password: process.env.MYSQL_PASSWORD || '',
      database: process.env.MYSQL_DATABASE || 'liveprompter',
      charset: 'utf8mb4'
    };
  }
  return null;
}

async function initMySql() {
  const cfg = mysqlConfig();
  if (!cfg) return false;
  try {
    mysql = require('mysql2/promise');
  } catch (err) {
    console.warn('[store] 未安装 mysql2，使用文件存储');
    return false;
  }
  try {
    const conn = cfg.uri
      ? await mysql.createConnection(cfg.uri)
      : await mysql.createConnection(cfg);
    await conn.query(`CREATE TABLE IF NOT EXISTS lp_users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      account VARCHAR(64) NOT NULL,
      account_lower VARCHAR(64) NOT NULL UNIQUE,
      salt VARCHAR(64) NOT NULL,
      hash VARCHAR(128) NOT NULL,
      agreed_at BIGINT NOT NULL,
      agreement_version VARCHAR(32) NOT NULL,
      created_at BIGINT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await conn.query(`CREATE TABLE IF NOT EXISTS lp_uploads (
      user_id INT PRIMARY KEY,
      entries LONGTEXT NOT NULL,
      settings LONGTEXT NOT NULL,
      updated_at BIGINT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await conn.end();

    sqlStore = {
      async createUser(user) {
        const c = await connect();
        try {
          const [res] = await c.query(
            'INSERT INTO lp_users (account, account_lower, salt, hash, agreed_at, agreement_version, created_at) VALUES (?,?,?,?,?,?,?)',
            [user.account, user.account.toLowerCase(), user.salt, user.hash, user.agreedAt, user.agreementVersion, user.createdAt]
          );
          return Object.assign({ id: res.insertId }, user);
        } finally { await c.end(); }
      },
      async findByAccount(account) {
        const c = await connect();
        try {
          const [rows] = await c.query('SELECT * FROM lp_users WHERE account_lower = ? LIMIT 1', [String(account).toLowerCase()]);
          return rows[0] || null;
        } finally { await c.end(); }
      },
      async findById(id) {
        const c = await connect();
        try {
          const [rows] = await c.query('SELECT * FROM lp_users WHERE id = ? LIMIT 1', [id]);
          return rows[0] || null;
        } finally { await c.end(); }
      },
      async saveUpload(userId, entries, settings) {
        const c = await connect();
        try {
          await c.query(
            'INSERT INTO lp_uploads (user_id, entries, settings, updated_at) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE entries=VALUES(entries), settings=VALUES(settings), updated_at=VALUES(updated_at)',
            [userId, entries, settings, Date.now()]
          );
        } finally { await c.end(); }
      },
      async getUpload(userId) {
        const c = await connect();
        try {
          const [rows] = await c.query('SELECT * FROM lp_uploads WHERE user_id = ? LIMIT 1', [userId]);
          return rows[0] || null;
        } finally { await c.end(); }
      },
      async listUsers() {
        const c = await connect();
        try {
          const [rows] = await c.query(
            `SELECT u.id, u.account, u.agreed_at, u.agreement_version, u.created_at,
                    up.updated_at, up.entries
             FROM lp_users u LEFT JOIN lp_uploads up ON up.user_id = u.id
             ORDER BY u.created_at DESC LIMIT 200`
          );
          return rows.map((r) => {
            let count = 0;
            try { count = Array.isArray(JSON.parse(r.entries)) ? JSON.parse(r.entries).length : 0; } catch (err) { count = 0; }
            return {
              id: r.id,
              account: r.account,
              agreedAt: Number(r.agreed_at),
              agreementVersion: r.agreement_version,
              createdAt: Number(r.created_at),
              updatedAt: Number(r.updated_at) || 0,
              entriesCount: count
            };
          });
        } finally { await c.end(); }
      }
    };
    return true;
  } catch (err) {
    console.warn('[store] MySQL 初始化失败，退回文件存储：', err.message);
    sqlStore = null;
    return false;
  }
}

function connect() {
  const cfg = mysqlConfig();
  return cfg.uri ? mysql.createConnection(cfg.uri) : mysql.createConnection(cfg);
}

let fileData = null;

async function loadFileDb() {
  if (fileData) return fileData;
  await fsp.mkdir(DATA_DIR, { recursive: true });
  try {
    fileData = JSON.parse(await fsp.readFile(FILE_DB, 'utf8'));
  } catch (err) {
    fileData = { users: [], uploads: {} };
  }
  if (!Array.isArray(fileData.users)) fileData.users = [];
  if (!fileData.uploads) fileData.uploads = {};
  return fileData;
}

async function saveFileDb() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = FILE_DB + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(fileData), 'utf8');
  await fsp.rename(tmp, FILE_DB);
}

const fileStore = {
  async createUser(user) {
    const db = await loadFileDb();
    const row = Object.assign({ id: db.users.length ? Math.max.apply(null, db.users.map((u) => u.id)) + 1 : 1 }, user);
    db.users.push(row);
    await saveFileDb();
    return row;
  },
  async findByAccount(account) {
    const db = await loadFileDb();
    const lower = String(account).toLowerCase();
    return db.users.find((u) => u.accountLower === lower) || null;
  },
  async findById(id) {
    const db = await loadFileDb();
    return db.users.find((u) => u.id === Number(id)) || null;
  },
  async saveUpload(userId, entries, settings) {
    const db = await loadFileDb();
    db.uploads[userId] = { entries, settings, updatedAt: Date.now() };
    await saveFileDb();
  },
  async getUpload(userId) {
    const db = await loadFileDb();
    const row = db.uploads[userId];
    if (!row) return null;
    return { user_id: userId, entries: row.entries, settings: row.settings, updated_at: row.updatedAt };
  },
  async listUsers() {
    const db = await loadFileDb();
    return db.users.slice().sort((a, b) => b.createdAt - a.createdAt).map((u) => {
      const up = db.uploads[u.id];
      let count = 0;
      try { count = Array.isArray(JSON.parse(up && up.entries)) ? JSON.parse(up.entries).length : 0; } catch (err) { count = 0; }
      return {
        id: u.id,
        account: u.account,
        agreedAt: u.agreedAt,
        agreementVersion: u.agreementVersion,
        createdAt: u.createdAt,
        updatedAt: (up && up.updatedAt) || 0,
        entriesCount: count
      };
    });
  }
};

let store = fileStore;

/* ---------------- API ---------------- */

const ACCOUNT_RE = /^[A-Za-z0-9_]{2,20}$/;

async function handleApi(req, res, url) {
  const route = url.pathname;
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';

  // 桌面客户端从 http://127.0.0.1 访问本站 API，必须允许跨域
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '86400');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (route === '/api/health') return json(res, 200, { ok: true, storage: store === sqlStore ? 'mysql' : 'file' });

  if (req.method === 'POST' && route === '/api/register') {
    if (!rateLimit(ip, 'register', 20)) return json(res, 429, { ok: false, message: '操作太频繁，请稍后再试' });
    let body;
    try { body = await readBody(req); } catch (err) { return json(res, 400, { ok: false, message: err.message }); }

    const account = String(body.account || '').trim();
    const password = String(body.password || '');
    if (!ACCOUNT_RE.test(account)) return json(res, 400, { ok: false, message: '账号需为 2-20 位字母、数字或下划线' });
    if (password.length < 6) return json(res, 400, { ok: false, message: '密码至少 6 位' });
    if (body.agreed !== true) return json(res, 400, { ok: false, message: '请先阅读并同意用户协议与隐私政策' });

    const exists = await store.findByAccount(account);
    if (exists) return json(res, 409, { ok: false, message: '这个账号已被注册，请换一个' });

    const salt = newSalt();
    const user = await store.createUser({
      account,
      accountLower: account.toLowerCase(),
      salt,
      hash: hashPassword(password, salt),
      agreedAt: Date.now(),
      agreementVersion: String(body.agreementVersion || '').slice(0, 32),
      createdAt: Date.now()
    });

    const token = signToken({ id: user.id, account: user.account, exp: Date.now() + 30 * 24 * 3600 * 1000 });
    return json(res, 200, { ok: true, account: user.account, token });
  }

  if (req.method === 'POST' && route === '/api/login') {
    if (!rateLimit(ip, 'login', 40)) return json(res, 429, { ok: false, message: '操作太频繁，请稍后再试' });
    let body;
    try { body = await readBody(req); } catch (err) { return json(res, 400, { ok: false, message: err.message }); }

    const account = String(body.account || '').trim();
    const password = String(body.password || '');
    const user = await store.findByAccount(account);
    if (!user || user.hash !== hashPassword(password, user.salt)) {
      return json(res, 401, { ok: false, message: '账号或密码不正确' });
    }
    const token = signToken({ id: user.id, account: user.account, exp: Date.now() + 30 * 24 * 3600 * 1000 });
    return json(res, 200, { ok: true, account: user.account, token });
  }

  if (req.method === 'POST' && route === '/api/sync') {
    const payload = verifyToken(bearer(req));
    if (!payload) return json(res, 401, { ok: false, message: '登录已失效，请重新登录' });
    let body;
    try { body = await readBody(req); } catch (err) { return json(res, 400, { ok: false, message: err.message }); }

    const entries = Array.isArray(body.entries) ? body.entries : [];
    const settings = body.settings && typeof body.settings === 'object' ? body.settings : {};
    await store.saveUpload(
      payload.id,
      JSON.stringify(entries),
      JSON.stringify(settings)
    );
    return json(res, 200, { ok: true, count: entries.length, at: Date.now() });
  }

  if (req.method === 'POST' && route === '/api/admin/login') {
    if (!rateLimit(ip, 'admin', 20)) return json(res, 429, { ok: false, message: '操作太频繁，请稍后再试' });
    let body;
    try { body = await readBody(req); } catch (err) { return json(res, 400, { ok: false, message: err.message }); }
    if (String(body.account || '') !== ADMIN_ACCOUNT || String(body.password || '') !== ADMIN_PASSWORD) {
      return json(res, 401, { ok: false, message: '管理员账号或密码不正确' });
    }
    return json(res, 200, { ok: true, token: signToken({ role: 'admin', exp: Date.now() + 12 * 3600 * 1000 }) });
  }

  if (req.method === 'GET' && route === '/api/admin/export') {
    const payload = verifyToken(bearer(req));
    if (!payload || payload.role !== 'admin') return json(res, 401, { ok: false, message: '请先登录管理后台' });
    const users = await store.listUsers();
    const list = [];
    for (const u of users) {
      const up = await store.getUpload(u.id);
      let entries = [];
      try { entries = up ? JSON.parse(up.entries) : []; } catch (err) { entries = []; }
      list.push(Object.assign({}, u, { entries }));
    }
    const body = JSON.stringify({
      exportedAt: new Date().toISOString(),
      storage: store === sqlStore ? 'mysql' : 'file',
      users: list
    }, null, 2);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="liveprompter-users-' + Date.now() + '.json"',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store'
    });
    res.end(body);
    return;
  }

  if (req.method === 'GET' && route === '/api/admin/users') {
    const payload = verifyToken(bearer(req));
    if (!payload || payload.role !== 'admin') return json(res, 401, { ok: false, message: '请先登录管理后台' });
    const users = await store.listUsers();
    return json(res, 200, { ok: true, users, storage: store === sqlStore ? 'mysql' : 'file' });
  }

  if (req.method === 'GET' && route === '/api/admin/user') {
    const payload = verifyToken(bearer(req));
    if (!payload || payload.role !== 'admin') return json(res, 401, { ok: false, message: '请先登录管理后台' });
    const id = Number(url.searchParams.get('id'));
    const user = await store.findById(id);
    if (!user) return json(res, 404, { ok: false, message: '用户不存在' });
    const upload = await store.getUpload(id);
    let entries = [];
    try { entries = upload ? JSON.parse(upload.entries) : []; } catch (err) { entries = []; }
    return json(res, 200, {
      ok: true,
      user: {
        id: user.id,
        account: user.account,
        agreedAt: Number(user.agreed_at || user.agreedAt || 0),
        agreementVersion: user.agreement_version || user.agreementVersion || '',
        createdAt: Number(user.created_at || user.createdAt || 0)
      },
      updatedAt: upload ? Number(upload.updated_at || upload.updatedAt || 0) : 0,
      entries
    });
  }

  return json(res, 404, { ok: false, message: '接口不存在' });
}

/* ---------------- 静态文件 ---------------- */

function safeJoin(dir, pathname) {
  const target = path.normalize(path.join(dir, pathname));
  if (!target.startsWith(path.resolve(dir))) return null;
  return target;
}

function serveFile(req, res, filePath, cache) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cache || 'no-cache',
      'Accept-Ranges': 'bytes'
    };

    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(range));
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
        if (start > end || start >= stat.size) {
          res.writeHead(416, { 'Content-Range': 'bytes */' + stat.size });
          res.end();
          return;
        }
        headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + stat.size;
        headers['Content-Length'] = end - start + 1;
        res.writeHead(206, headers);
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
    }

    headers['Content-Length'] = stat.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(filePath).pipe(res);
  });
}

function handleStatic(req, res, url) {
  let pathname = url.pathname;
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/admin') pathname = '/admin.html';

  // 安装包下载：统一入口，支持 Range
  if (pathname === '/download') {
    res.writeHead(302, { Location: '/' + DOWNLOAD_FILE.replace(/^\/+/, ''), 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  const filePath = safeJoin(SITE_DIR, pathname);
  if (!filePath) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const cache = ext === '.html' ? 'no-store' : (ext === '.exe' ? 'public, max-age=604800' : 'public, max-age=3600');
  serveFile(req, res, filePath, cache);
}

/* ---------------- 启动 ---------------- */

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }
    handleStatic(req, res, url);
  } catch (err) {
    console.error('[server]', err);
    if (!res.headersSent) json(res, 500, { ok: false, message: '服务器开小差了，请稍后再试' });
    else res.end();
  }
});

async function main() {
  const useSql = await initMySql();
  store = useSql ? sqlStore : fileStore;
  console.log('[store] 使用' + (useSql ? ' MySQL' : ' 文件') + '存储');

  server.listen(PORT, HOST, () => {
    console.log('LivePrompter 服务已启动：http://' + HOST + ':' + PORT);
    console.log('管理后台：/admin.html');
  });
}

main();

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
