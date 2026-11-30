/**
 * 本地离线识别引擎（Vosk WASM）
 * - 完全离线，不依赖 Google / Azure 的云端识别服务（Electron 里唯一可靠的选择）
 * - 可以直接喂入「指定音频设备」的音频流，因此设备下拉框对识别真正生效
 */
(function (global) {
  'use strict';

  const MODEL_URL = 'vendor/vosk-model-cn.tar.gz';

  const LocalASR = {
    supported: !!(global.Vosk && navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
    listening: false,
    model: null,
    _modelPromise: null,
    rec: null,
    stream: null,
    ctx: null,
    source: null,
    processor: null,
    sink: null,
    _flushTimer: 0,
    lang: 'zh-CN',

    onState: null,
    onPartial: null,
    onFinal: null,

    async start(lang) {
      if (this.listening) return true;
      if (!this.supported) {
        this._emit('error', { message: '当前环境不支持本地离线识别（缺少 Vosk 或媒体设备接口）' });
        return false;
      }

      this.listening = true;
      if (lang) this.lang = lang;
      this._emit('reconnecting', { message: '正在加载离线识别模型（首次约需数秒）…' });

      try {
        await this._ensureModel();
        this._emit('reconnecting', { message: '正在打开麦克风…' });
        await this._openAudio();
        this._createRecognizer();
        this._emit('listening', { engine: 'local' });
        return true;
      } catch (err) {
        console.error('[local-asr] 启动失败', err);
        this._cleanupAudio();
        this.listening = false;
        this._emit('error', { message: this._friendlyError(err) });
        return false;
      }
    },

    stop() {
      this.listening = false;
      this._cleanupAudio();
      if (this.rec) {
        try { this.rec.remove(); } catch (err) { /* 忽略 */ }
        this.rec = null;
      }
      this._emit('idle', {});
    },

    setLang(lang) {
      // 中文模型固定中文；保留接口与网页引擎一致
      if (lang) this.lang = lang;
    },

    resetRecognizer() {
      if (!this.rec) return;
      try { this.rec.remove(); } catch (err) { /* 忽略 */ }
      this.rec = null;
      this._createRecognizer();
    },

    async _ensureModel() {
      if (this.model) return this.model;
      if (!this._modelPromise) {
        this._modelPromise = global.Vosk.createModel(MODEL_URL)
          .then((model) => {
            this.model = model;
            return model;
          })
          .catch((err) => {
            this._modelPromise = null;
            throw err;
          });
      }
      return this._modelPromise;
    },

    async _openAudio() {
      const settings = Store.state.settings;
      const audio = { echoCancellation: true, noiseSuppression: true, channelCount: 1 };
      if (settings.deviceId) audio.deviceId = { exact: settings.deviceId };

      this.stream = await navigator.mediaDevices.getUserMedia({ audio });

      const Ctx = global.AudioContext || global.webkitAudioContext;
      this.ctx = new Ctx();
      if (this.ctx.state === 'suspended') {
        try { await this.ctx.resume(); } catch (err) { /* 忽略 */ }
      }

      this.source = this.ctx.createMediaStreamSource(this.stream);
      this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
      this.processor.onaudioprocess = (event) => {
        const rec = this.rec;
        if (!rec) return;
        try {
          // 复制一份再交给 worker，避免把 AudioBuffer 的底层缓冲转移走
          rec.acceptWaveformFloat(event.inputBuffer.getChannelData(0).slice(), this.ctx.sampleRate);
        } catch (err) {
          // 单帧失败不能中断整条链路
        }
      };

      // ScriptProcessor 必须连到 destination 才会被驱动，用 0 增益避免回声
      this.sink = this.ctx.createGain();
      this.sink.gain.value = 0;
      this.source.connect(this.processor);
      this.processor.connect(this.sink);
      this.sink.connect(this.ctx.destination);

      // 定期把当前句子结算成最终结果，避免长句一直停留在 partial
      this._flushTimer = setInterval(() => {
        if (!this.rec) return;
        try { this.rec.retrieveFinalResult(); } catch (err) { /* 忽略 */ }
      }, 8000);
    },

    _createRecognizer() {
      const rate = this.ctx ? this.ctx.sampleRate : 16000;
      this.rec = new this.model.KaldiRecognizer(rate);

      this.rec.on('result', (message) => {
        const text = cleanText(message && message.result && message.result.text);
        if (text && typeof this.onFinal === 'function') this.onFinal(text);
      });

      this.rec.on('partialresult', (message) => {
        const text = cleanText(message && message.result && message.result.partial);
        if (text && typeof this.onPartial === 'function') this.onPartial(text);
      });
    },

    _cleanupAudio() {
      if (this._flushTimer) {
        clearInterval(this._flushTimer);
        this._flushTimer = 0;
      }
      if (this.processor) {
        this.processor.onaudioprocess = null;
        try { this.processor.disconnect(); } catch (err) { /* 忽略 */ }
        this.processor = null;
      }
      if (this.source) {
        try { this.source.disconnect(); } catch (err) { /* 忽略 */ }
        this.source = null;
      }
      if (this.sink) {
        try { this.sink.disconnect(); } catch (err) { /* 忽略 */ }
        this.sink = null;
      }
      if (this.stream) {
        this.stream.getTracks().forEach((t) => t.stop());
        this.stream = null;
      }
      if (this.ctx) {
        try { this.ctx.close(); } catch (err) { /* 忽略 */ }
        this.ctx = null;
      }
    },

    _friendlyError(err) {
      const name = err && err.name;
      const msg = String((err && (err.message || err)) || '');

      if (name === 'NotAllowedError') return '麦克风权限被拒绝，请允许麦克风后重试';
      if (name === 'NotFoundError') return '找不到所选录音设备，请在「语音监听」页重新选择';
      if (name === 'NotReadableError') return '录音设备被占用（可能被直播软件独占），请用虚拟声卡方案';
      if (msg.indexOf('404') >= 0 || msg.indexOf('fetch') >= 0 || msg.indexOf('tar') >= 0 || msg.indexOf('Unexpected') >= 0) {
        return '离线识别模型缺失或损坏：请确认 src/vendor/vosk-model-cn.tar.gz 存在';
      }
      return '离线识别启动失败：' + (msg || '未知错误');
    },

    _emit(state, info) {
      if (typeof this.onState === 'function') this.onState(state, info || {});
    }
  };

  // 中文模型输出按词带空格，展示与匹配前统一去掉空白
  function cleanText(text) {
    return String(text || '').replace(/\s+/g, '');
  }

  global.LocalASR = LocalASR;
})(window);
