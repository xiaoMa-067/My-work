/* 登录 / 注册：保留内测主账号，同时支持注册账号（本地缓存 + 云端校验） */
(function (global) {
  'use strict';

  const SESSION_KEY = 'tcq.auth.v2';
  const ACCOUNTS_KEY = 'tcq.accounts.v1';
  const LEGACY_KEY = 'tcq.auth.v1';

  // 内测主账号：无需注册，始终可登录
  const MASTER = { account: 'Mpxsdsg', password: '123456' };

  function randomHex(n) {
    const arr = new Uint8Array(n);
    (global.crypto || window.crypto).getRandomValues(arr);
    return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function hashPassword(password, salt) {
    const data = new TextEncoder().encode(salt + ':' + String(password));
    if (!global.crypto || !global.crypto.subtle) {
      // 极老环境兜底：不可用于安全场景，仅避免崩溃
      let h = 0;
      for (let i = 0; i < data.length; i += 1) h = (h * 31 + data[i]) >>> 0;
      return 'fallback' + h.toString(16);
    }
    const buf = await global.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* 忽略 */ }
  }

  const Auth = {
    session: null,

    init() {
      this.session = readJSON(SESSION_KEY, null);
      if (!this.session && !localStorage.getItem(SESSION_KEY)) {
        const legacy = readJSON(LEGACY_KEY, null);
        if (legacy && legacy.account === MASTER.account) {
          this.session = { account: MASTER.account, master: true, token: '', at: legacy.at || Date.now(), sync: false };
          writeJSON(SESSION_KEY, this.session);
        }
      }
      if (this.session && !this.session.account) this.session = null;
    },

    get loggedIn() {
      return !!(this.session && this.session.account);
    },

    get account() {
      return this.session ? this.session.account : '';
    },

    get isMaster() {
      return !!(this.session && this.session.master);
    },

    get token() {
      return this.session ? (this.session.token || '') : '';
    },

    get syncEnabled() {
      return !!(this.session && this.session.sync !== false && this.session.token);
    },

    accounts() {
      return readJSON(ACCOUNTS_KEY, {});
    },

    /** 登录：先试内测账号，再试本地注册账号，最后联网校验 */
    async login(account, password) {
      const name = String(account || '').trim();
      const pass = String(password || '');
      if (!name) return { ok: false, message: '请输入账号' };

      if (name === MASTER.account) {
        if (pass !== MASTER.password) return { ok: false, message: '账号或密码不正确' };
        this._saveSession({ account: name, master: true, token: '' , sync: false });
        return { ok: true, master: true };
      }

      const local = this.accounts()[name.toLowerCase()];
      if (local) {
        const hashed = await hashPassword(pass, local.salt);
        if (hashed === local.hash) {
          const token = local.token || '';
          this._saveSession({ account: local.account, master: false, token, sync: local.sync !== false });
          return { ok: true, cached: true, token };
        }
      }

      if (!global.Cloud || !Cloud.available()) {
        return { ok: false, message: local ? '密码不正确' : '账号不存在，且当前无法联网校验' };
      }

      const res = await Cloud.login(name, pass);
      if (!res.ok) return { ok: false, message: res.message || '账号或密码不正确' };

      const salt = (local && local.salt) || randomHex(8);
      const hash = await hashPassword(pass, salt);
      const map = this.accounts();
      map[name.toLowerCase()] = {
        account: res.account || name,
        salt,
        hash,
        token: res.token,
        sync: true,
        createdAt: (local && local.createdAt) || Date.now()
      };
      writeJSON(ACCOUNTS_KEY, map);
      this._saveSession({ account: res.account || name, master: false, token: res.token, sync: true });
      return { ok: true, token: res.token };
    },

    /** 注册成功后写入本地凭据，并直接进入工作台 */
    async registerLocal(account, password, token) {
      const name = String(account || '').trim();
      const salt = randomHex(8);
      const hash = await hashPassword(password, salt);
      const map = this.accounts();
      map[name.toLowerCase()] = { account: name, salt, hash, token, sync: true, createdAt: Date.now() };
      writeJSON(ACCOUNTS_KEY, map);
      this._saveSession({ account: name, master: false, token, sync: true });
    },

    _saveSession(session) {
      this.session = Object.assign({ at: Date.now() }, session);
      writeJSON(SESSION_KEY, this.session);
    },

    setSyncEnabled(on) {
      if (!this.session) return;
      this.session.sync = !!on;
      writeJSON(SESSION_KEY, this.session);
      const local = this.accounts()[String(this.session.account).toLowerCase()];
      if (local) {
        local.sync = !!on;
        const map = this.accounts();
        map[String(this.session.account).toLowerCase()] = local;
        writeJSON(ACCOUNTS_KEY, map);
      }
    },

    updateToken(token) {
      if (!this.session || !token) return;
      this.session.token = token;
      writeJSON(SESSION_KEY, this.session);
      const local = this.accounts()[String(this.session.account).toLowerCase()];
      if (local) {
        local.token = token;
        const map = this.accounts();
        map[String(this.session.account).toLowerCase()] = local;
        writeJSON(ACCOUNTS_KEY, map);
      }
    },

    logout() {
      this.session = null;
      try { localStorage.removeItem(SESSION_KEY); localStorage.removeItem(LEGACY_KEY); } catch (err) { /* 忽略 */ }
    }
  };

  global.Auth = Auth;
})(window);
