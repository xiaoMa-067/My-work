/**
 * 识别引擎门面：统一 Web Speech（网页）与 Vosk（本地离线）两种引擎
 * 对上层暴露一致的 start / stop / listening / onState / onPartial / onFinal
 */
(function (global) {
  'use strict';

  const Speech = {
    state: 'idle',
    active: null,
    pending: false,
    _watchdog: 0,
    _lang: '',
    _switching: false,
    _forceWeb: false,

    onState: null,
    onPartial: null,
    onFinal: null,

    _wired: false,

    init() {
      if (this._wired) return;
      [global.WebASR, global.LocalASR].forEach((engine) => {
        if (!engine) return;
        engine.onState = (state, info) => this._state(state, info);
        engine.onPartial = (text) => {
          if (typeof this.onPartial === 'function') this.onPartial(text);
        };
        engine.onFinal = (text) => {
          if (typeof this.onFinal === 'function') this.onFinal(text);
        };
      });
      this._wired = true;
    },

    get supported() {
      return !!this.pick();
    },

    get listening() {
      return this.pending || !!(this.active && this.active.listening);
    },

    get engineName() {
      const engine = this.active || this.pick();
      if (engine === global.LocalASR) return '本地离线识别';
      if (engine === global.WebASR) return '网页语音识别';
      return '不可用';
    },

    pick() {
      const mode = Store.state.settings.asrEngine || 'auto';
      const web = global.WebASR;
      const local = global.LocalASR;
      const webOk = !!(web && web.supported);
      const localOk = !!(local && local.supported);

      // 本地模型加载失败后，本次会话强制使用网页识别兜底，避免来回重试
      if (this._forceWeb && webOk) return web;

      if (mode === 'local') return localOk ? local : null;
      if (mode === 'webspeech') return webOk ? web : null;

      // auto：桌面端优先本地（Electron 没有云端识别服务）；浏览器优先网页识别（免下载模型）
      const isDesktop = !!(global.desktop && global.desktop.isDesktop) || /Electron/i.test(navigator.userAgent);
      if (isDesktop && localOk) return local;
      if (webOk) return web;
      return localOk ? local : null;
    },

    start(lang) {
      this.init();
      const target = this.pick();
      if (!target) {
        this._state('error', { message: '没有可用的语音识别引擎，请检查运行环境' });
        return false;
      }

      if (this.active && this.active !== target && this.active.listening) {
        this.active.stop();
      }
      this.active = target;
      this.pending = true;

      let result;
      try {
        result = target.start(lang || Store.state.settings.lang);
      } catch (err) {
        this.pending = false;
        if (this._fallback()) return true;
        this._state('error', { message: '启动识别失败：' + ((err && err.message) || err) });
        return false;
      }
      if (result === false) {
        this.pending = false;
        if (this._fallback()) return true;
        return false;
      }
      this._lang = lang || Store.state.settings.lang;
      this._armWatchdog(target);
      return true;
    },

    /**
     * 本地离线模型在部分机器上会长时间加载不出来（WASM 初始化、内存不足等）。
     * 这里给本地引擎加一个看门狗：超时或报错就自动降级到网页语音识别，
     * 保证「能听见关键词」这个主功能不会因为模型问题彻底不可用。
     */
    _armWatchdog(target) {
      clearTimeout(this._watchdog);
      if (target !== global.LocalASR) return;
      if ((Store.state.settings.asrEngine || 'auto') !== 'auto') return;

      this._watchdog = setTimeout(() => {
        // active 仍是本地引擎、且还停在「启动中」，说明模型迟迟没就绪
        if (this.active !== target || !this.pending) return;
        if (this._fallback() && global.U) {
          global.U.toast('本地识别模型加载超时，已自动切换到网页语音识别', 'warn');
        }
      }, 30000);
    },

    _fallback() {
      const local = global.LocalASR;
      const web = global.WebASR;
      if (!local || !web || !web.supported) return false;
      if (this.active !== local) return false;
      if ((Store.state.settings.asrEngine || 'auto') !== 'auto') return false;

      clearTimeout(this._watchdog);
      try { local.stop(); } catch (err) { /* 忽略 */ }

      this.active = null;
      this.pending = false;
      this._switching = true;
      this._forceWeb = true;
      if (typeof this.onState === 'function') {
        this.onState('reconnecting', { message: '本地模型不可用，已切换到网页语音识别…' });
      }
      setTimeout(() => {
        this._switching = false;
        this.start(this._lang || Store.state.settings.lang);
      }, 80);
      return true;
    },

    stop() {
      this.pending = false;
      clearTimeout(this._watchdog);
      this._forceWeb = false;
      if (this.active) this.active.stop();
      this.state = 'idle';
      if (typeof this.onState === 'function') this.onState('idle', {});
    },

    setLang(lang) {
      if (this.active && this.active.setLang) this.active.setLang(lang);
    },

    restart() {
      const wasListening = this.listening;
      this.stop();
      if (wasListening) this.start();
    },

    _state(state, info) {
      // 引擎切换过程中忽略旧引擎的上报，避免状态来回跳
      if (this._switching) return;

      if (state === 'listening') {
        this.pending = false;
        clearTimeout(this._watchdog);
        this._switching = false;
      }
      if (state === 'error') {
        // 本地模型报错优先降级，不让主功能直接失效
        if (this._fallback()) return;
        this.pending = false;
      }
      if (state === 'idle') this.pending = false;
      this.state = state;
      if (typeof this.onState === 'function') this.onState(state, info || {});
    }
  };

  global.Speech = Speech;
})(window);
