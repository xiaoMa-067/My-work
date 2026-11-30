/* 本地持久化：稿件（标题 / 关键词 / 弹窗文案 / 提词正文）/ 全局参数 / 界面状态 */
(function (global) {
  'use strict';

  const KEY = 'tcq.teleprompter.v2';
  const OLD_KEY = 'tcq.teleprompter.v1';

  // 全局参数范围：读取、导入、手动输入都按这里收敛
  const RANGES = {
    speed: [1, 20],
    fontSize: [24, 72],
    lineHeight: [1.2, 2.4],
    popupFontSize: [24, 64],
    popupDuration: [1, 600],
    defaultCooldown: [0, 300],
    countdown: [0, 10],
    prefixMin: [2, 6]
  };

  const BOOLS = [
    'highlight', 'mirrorX', 'mirrorY', 'autoListen', 'autoReconnect',
    'alwaysOnTop', 'pauseOnPopup', 'prefixMatch'
  ];

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function uid() {
    return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function defaults() {
    return {
      version: 3,
      entries: [],
      settings: {
        speed: 12,
        fontSize: 44,
        lineHeight: 1.8,
        popupFontSize: 32,
        popupDuration: 8,
        defaultCooldown: 8,
        countdown: 3,
        prefixMin: 3,
        prefixMatch: true,
        pauseOnPopup: false,
        highlight: true,
        mirrorX: false,
        mirrorY: false,
        lang: 'zh-CN',
        asrEngine: 'auto',
        deviceId: '',
        autoListen: true,
        autoReconnect: true,
        alwaysOnTop: false
      },
      ui: { selectedId: '', lastEditedId: '' }
    };
  }

  function normalizeSettings(raw) {
    const src = Object.assign({}, defaults().settings, raw || {});
    Object.keys(RANGES).forEach((k) => {
      const n = Number(src[k]);
      const r = RANGES[k];
      src[k] = Number.isFinite(n) ? clamp(n, r[0], r[1]) : defaults().settings[k];
    });
    BOOLS.forEach((k) => { src[k] = !!src[k]; });
    if (!['zh-CN', 'yue-Hant-HK', 'en-US'].includes(src.lang)) src.lang = 'zh-CN';
    if (!['auto', 'local', 'webspeech'].includes(src.asrEngine)) src.asrEngine = 'auto';
    src.deviceId = String(src.deviceId || '');
    return src;
  }

  const Store = {
    state: defaults(),
    _timer: 0,
    _listeners: [],

    onChange(fn) { this._listeners.push(fn); },

    _emit() {
      this._listeners.forEach((fn) => {
        try { fn(); } catch (err) { console.error(err); }
      });
    },

    load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (raw) {
          this.state = this.normalize(JSON.parse(raw));
          return this.state;
        }
        const old = localStorage.getItem(OLD_KEY);
        if (old) {
          this.state = this.migrate(JSON.parse(old));
          this.save(true);
        }
      } catch (err) {
        console.warn('[store] 读取本地数据失败，使用默认值', err);
      }
      return this.state;
    },

    /** 兼容旧版：popup / body / popupText 统一成 popup，promptText 统一成 prompt */
    migrate(old) {
      const src = old && typeof old === 'object' ? old : {};
      let entries = Array.isArray(src.entries)
        ? src.entries.map((e) => this.normalizeEntry(e)).filter(Boolean)
        : [];

      if (!entries.length && src.script && String(src.script.text || '').trim()) {
        const text = String(src.script.text);
        const first = text.split('\n').find((l) => l.trim()) || '导入的提词稿';
        entries = [this.normalizeEntry({
          title: first.trim().slice(0, 40),
          keywords: '',
          popup: text,
          prompt: text
        })];
      }

      return {
        version: 3,
        entries,
        settings: normalizeSettings(src.settings),
        ui: {
          selectedId: entries[0] ? entries[0].id : '',
          lastEditedId: entries[0] ? entries[0].id : ''
        }
      };
    },

    normalize(data) {
      const src = data && typeof data === 'object' ? data : {};
      if (src.version === 1 || src.script) return this.migrate(src);

      const list = Array.isArray(src.entries) ? src.entries : [];
      const entries = list.map((e) => this.normalizeEntry(e)).filter(Boolean);
      const ui = src.ui && typeof src.ui === 'object' ? src.ui : {};
      const selectedId = entries.some((e) => e.id === ui.selectedId) ? ui.selectedId : (entries[0] ? entries[0].id : '');
      const lastEditedId = entries.some((e) => e.id === ui.lastEditedId) ? ui.lastEditedId : selectedId;
      return {
        version: 3,
        entries,
        settings: normalizeSettings(src.settings),
        ui: { selectedId, lastEditedId }
      };
    },

    normalizeEntry(e) {
      if (!e || typeof e !== 'object') return null;
      const now = Date.now();

      // 兼容 1.1.0 的 body 字段与更早的 popupText / promptText
      let popup = e.popup;
      if (popup === undefined) popup = e.body;
      if (popup === undefined) popup = e.popupText;

      let prompt = e.prompt;
      if (prompt === undefined) prompt = e.promptText;
      // 老版本只有一个正文字段：同时作为提词正文，避免升级后背景板变空
      if (prompt === undefined) prompt = popup;

      return {
        id: e.id || uid(),
        title: String(e.title || '').trim(),
        keywords: Array.isArray(e.keywords) ? e.keywords.join('，') : String(e.keywords || ''),
        popup: String(popup || ''),
        prompt: String(prompt || ''),
        enabled: e.enabled !== false,
        pinned: !!e.pinned,
        createdAt: Number(e.createdAt) || now,
        updatedAt: Number(e.updatedAt) || now
      };
    },

    newEntry(init) {
      return this.normalizeEntry(Object.assign({ createdAt: Date.now(), updatedAt: Date.now() }, init));
    },

    find(id) {
      return this.state.entries.find((e) => e.id === id) || null;
    },

    getSelected() {
      return this.find(this.state.ui.selectedId);
    },

    getLastEdited() {
      return this.find(this.state.ui.lastEditedId) ||
        this.state.entries.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0] ||
        null;
    },

    touch(entry) {
      if (!entry) return;
      entry.updatedAt = Date.now();
      this.state.ui.lastEditedId = entry.id;
    },

    remove(id) {
      const idx = this.state.entries.findIndex((e) => e.id === id);
      if (idx < 0) return;
      this.state.entries.splice(idx, 1);
      if (this.state.ui.selectedId === id) {
        const next = this.state.entries[idx] || this.state.entries[idx - 1] || null;
        this.state.ui.selectedId = next ? next.id : '';
      }
      if (this.state.ui.lastEditedId === id) {
        const last = this.state.entries.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0];
        this.state.ui.lastEditedId = last ? last.id : '';
      }
      this.save(true);
    },

    save(immediate) {
      const write = () => {
        try {
          localStorage.setItem(KEY, JSON.stringify(this.state));
          this._emit();
        } catch (err) {
          console.error('[store] 保存失败', err);
          if (global.U) global.U.toast('本地保存失败，可能是存储空间已满', 'error');
        }
      };
      if (immediate) {
        clearTimeout(this._timer);
        write();
        return;
      }
      clearTimeout(this._timer);
      this._timer = setTimeout(write, 200);
    },

    replace(state) {
      this.state = this.normalize(state);
      this.save(true);
    },

    reset() {
      this.state = defaults();
      this.save(true);
    }
  };

  global.Store = Store;
})(window);
