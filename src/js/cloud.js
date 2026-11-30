/* 云端：注册 / 登录 / 稿件自动备份（网络异常时静默失败，不影响本地使用） */
(function (global) {
  'use strict';

  const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', ''];

  function base() {
    const cfg = (global.TCQ_CONFIG || {}).cloudBase || '';
    if (cfg) return cfg.replace(/\/+$/, '');
    try {
      const loc = global.location;
      if (loc && /^https?:$/.test(loc.protocol) && !LOCAL_HOSTS.includes(loc.hostname)) {
        return loc.origin;
      }
    } catch (err) { /* 忽略 */ }
    return '';
  }

  async function request(path, payload, token, timeout) {
    const root = base();
    if (!root) return { ok: false, offline: true, message: '当前版本未配置云端地址' };

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, timeout || 8000);
    try {
      const res = await fetch(root + path, {
        method: 'POST',
        headers: Object.assign(
          { 'Content-Type': 'application/json' },
          token ? { Authorization: 'Bearer ' + token } : {}
        ),
        body: JSON.stringify(payload || {}),
        signal: ctrl ? ctrl.signal : undefined
      });
      let data = null;
      try { data = await res.json(); } catch (err) { data = null; }
      if (!res.ok) {
        return { ok: false, status: res.status, message: (data && data.message) || ('请求失败（' + res.status + '）') };
      }
      return Object.assign({ ok: true }, data || {});
    } catch (err) {
      return { ok: false, offline: true, message: '网络不可用，已保存到本地' };
    } finally {
      clearTimeout(timer);
    }
  }

  const Cloud = {
    _timer: 0,
    _inflight: false,
    _listeners: [],
    lastState: 'idle',   // idle | syncing | ok | fail | off
    lastAt: 0,
    lastError: '',

    available() {
      return !!base();
    },

    base,

    login(account, password) {
      return request('/api/login', { account, password });
    },

    register(account, password, agreement) {
      return request('/api/register', {
        account,
        password,
        agreed: true,
        agreementVersion: agreement || ((global.TCQ_CONFIG || {}).agreementVersion || ''),
        client: (global.desktop ? 'desktop' : 'web'),
        version: (global.TCQ_CONFIG || {}).appVersion || ''
      });
    },

    /** 只同步稿件与全局参数，界面状态留在本地 */
    push(state) {
      if (!global.Auth || !Auth.loggedIn) return Promise.resolve({ ok: false, message: '未登录' });
      if (!Auth.syncEnabled) { this._emit('off'); return Promise.resolve({ ok: false, message: '已关闭自动上传' }); }
      if (!this.available()) { this._emit('fail', '未配置云端地址'); return Promise.resolve({ ok: false, message: '未配置云端地址' }); }
      if (this._inflight) return Promise.resolve({ ok: false, message: '正在上传' });

      this._inflight = true;
      this._emit('syncing');
      return request('/api/sync', {
        account: Auth.account,
        entries: state.entries,
        settings: state.settings,
        version: (global.TCQ_CONFIG || {}).appVersion || ''
      }, Auth.token, 12000).then((res) => {
        this._inflight = false;
        if (res.ok) {
          this.lastState = 'ok';
          this.lastAt = Date.now();
          this._emit('ok');
        } else {
          this.lastState = 'fail';
          this.lastError = res.message || '';
          this._emit('fail', this.lastError);
        }
        return res;
      });
    },

    /** 稿件保存后 1.5s 合并上传；断网时只保留本地数据 */
    schedule(state) {
      clearTimeout(this._timer);
      if (!global.Auth || !Auth.loggedIn || !Auth.syncEnabled) return;
      this._timer = setTimeout(() => this.push(state), 1500);
    },

    onChange(fn) { this._listeners.push(fn); },

    _emit(state, message) {
      this.lastState = state;
      this._listeners.forEach((fn) => {
        try { fn(state, message); } catch (err) { console.error(err); }
      });
    },

    manualUrl() { return base() ? base() + '/manual.html' : ''; },
    legalUrl(kind) {
      if (!base()) return '';
      return base() + '/' + (kind === 'privacy' ? 'legal.html#privacy' : 'legal.html#terms');
    }
  };

  global.Cloud = Cloud;
})(window);
