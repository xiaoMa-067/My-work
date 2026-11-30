/* 网页语音识别引擎（Web Speech API）：常驻监听 + 断线自动重连（不重复申请权限） */
(function (global) {
  'use strict';

  const Ctor = global.SpeechRecognition || global.webkitSpeechRecognition || null;

  const WebASR = {
    supported: !!Ctor,
    listening: false,
    fatal: false,
    lang: 'zh-CN',
    rec: null,
    attempts: 0,
    networkErrors: 0,
    lastActivity: 0,
    restartTimer: 0,
    watchdogTimer: 0,

    // 回调（由 app.js 注入）
    onState: null,
    onPartial: null,
    onFinal: null,

    start(lang) {
      if (!this.supported) {
        this._emit('error', { message: '当前环境不支持语音识别，请使用 Chrome / Edge 或桌面客户端' });
        return false;
      }
      if (lang) this.lang = lang;
      if (this.listening) return true;

      this.listening = true;
      this.fatal = false;
      this.attempts = 0;
      this.networkErrors = 0;
      this.lastActivity = Date.now();

      this._create();
      this._startRec();
      this._startWatchdog();
      return true;
    },

    stop() {
      this.listening = false;
      clearTimeout(this.restartTimer);
      clearInterval(this.watchdogTimer);
      this.restartTimer = 0;
      this.watchdogTimer = 0;

      const rec = this.rec;
      this.rec = null;
      if (rec) {
        rec.onend = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onstart = null;
        try { rec.abort(); } catch (err) { /* 忽略 */ }
      }
      this._emit('idle', {});
    },

    setLang(lang) {
      if (!lang || lang === this.lang) return;
      this.lang = lang;
      if (this.listening) {
        // 换语言需要重建会话
        this._restart(true);
      }
    },

    _create() {
      const rec = new Ctor();
      rec.lang = this.lang;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        if (this.rec !== rec) return;
        this.lastActivity = Date.now();
        this._emit('listening', {});
      };

      rec.onresult = (event) => {
        if (this.rec !== rec) return;
        this.lastActivity = Date.now();
        this.attempts = 0;
        this.networkErrors = 0;

        let interim = '';
        const finals = [];
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = res[0] ? res[0].transcript : '';
          if (!text) continue;
          if (res.isFinal) finals.push(text);
          else interim += text;
        }

        if (interim && typeof this.onPartial === 'function') this.onPartial(interim);
        if (finals.length && typeof this.onFinal === 'function') this.onFinal(finals.join(''));
      };

      rec.onerror = (event) => {
        if (this.rec !== rec) return;
        this._handleError(event.error);
      };

      rec.onend = () => {
        if (this.rec !== rec) return;
        // 浏览器在静音 / 网络波动 / 切后台时会主动结束会话，这里自动续上
        const auto = !global.Store || Store.state.settings.autoReconnect !== false;
        if (this.listening && !this.fatal && auto) this._scheduleRestart();
      };

      this.rec = rec;
    },

    _startRec() {
      if (!this.listening) return;
      if (!this.rec) this._create();
      try {
        this.rec.start();
      } catch (err) {
        // InvalidStateError：会话尚未完全结束，稍后重试
        this._scheduleRestart(true);
      }
    },

    _handleError(code) {
      switch (code) {
        case 'not-allowed':
        case 'service-not-allowed':
          this.fatal = true;
          this.listening = false;
          clearInterval(this.watchdogTimer);
          this._emit('error', { message: '麦克风权限被拒绝，请在系统 / 浏览器中允许麦克风后重试' });
          return;

        case 'audio-capture':
          this.fatal = true;
          this.listening = false;
          clearInterval(this.watchdogTimer);
          this._emit('error', { message: '未检测到可用麦克风，请检查默认录音设备' });
          return;

        case 'network':
          this.networkErrors += 1;
          if (this.networkErrors >= 3) {
            this._emit('error', {
              message: '识别服务网络异常，正在自动重试（可检查网络或改用 Edge）',
              retrying: true
            });
          }
          return;

        case 'aborted':
        case 'no-speech':
        default:
          // 静默失败，交给 onend 自动重连
          return;
      }
    },

    _scheduleRestart(silent) {
      if (!this.listening || this.fatal) return;
      clearTimeout(this.restartTimer);

      // 指数退避：300ms → 8s，避免断网时高频重试
      const delay = Math.min(8000, 300 * Math.pow(1.7, Math.min(8, this.attempts)));
      this.attempts += 1;
      if (!silent) this._emit('reconnecting', { attempts: this.attempts });

      this.restartTimer = setTimeout(() => {
        if (!this.listening || this.fatal) return;
        const old = this.rec;
        this.rec = null;
        if (old) {
          old.onend = null;
          old.onresult = null;
          old.onerror = null;
          old.onstart = null;
          try { old.abort(); } catch (err) { /* 忽略 */ }
        }
        this._create();
        this._startRec();
      }, delay);
    },

    _restart(showState) {
      this.listening = false;
      clearTimeout(this.restartTimer);
      const old = this.rec;
      this.rec = null;
      if (old) {
        old.onend = null;
        old.onresult = null;
        old.onerror = null;
        try { old.abort(); } catch (err) { /* 忽略 */ }
      }
      this.fatal = false;
      this.attempts = 0;
      this.listening = true;
      this.lastActivity = Date.now();
      this._create();
      this._startRec();
      this._startWatchdog();
      if (showState) this._emit('listening', {});
    },

    /** 静音或切后台时浏览器可能悄悄停止回调，这里做兜底重启 */
    _startWatchdog() {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = setInterval(() => {
        if (!this.listening || this.fatal) return;
        const auto = !global.Store || Store.state.settings.autoReconnect !== false;
        if (auto && Date.now() - this.lastActivity > 25000) {
          this.lastActivity = Date.now();
          this._scheduleRestart(true);
        }
      }, 5000);
    },

    _emit(state, info) {
      if (typeof this.onState === 'function') {
        this.onState(state, info || {});
      }
    }
  };

  global.WebASR = WebASR;
})(window);

