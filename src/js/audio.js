/* 音频设备枚举 / 实时电平检测（用于验证虚拟声卡路由是否通） */
(function (global) {
  'use strict';

  const AudioMon = {
    devices: [],
    defaultLabel: '',
    stream: null,
    ctx: null,
    analyser: null,
    buf: null,
    rafId: 0,
    activeId: null,
    onLevel: null,
    _closing: false,

    async refresh() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
      let list = await navigator.mediaDevices.enumerateDevices();
      let inputs = list.filter((d) => d.kind === 'audioinput');

      // 未授权时 label 为空，先请求一次权限再枚举
      if (inputs.length && !inputs[0].label) {
        try {
          const s = await navigator.mediaDevices.getUserMedia({ audio: true });
          s.getTracks().forEach((t) => t.stop());
        } catch (err) {
          // 用户拒绝时保持空 label
        }
        list = await navigator.mediaDevices.enumerateDevices();
        inputs = list.filter((d) => d.kind === 'audioinput');
      }

      this.devices = inputs;
      return inputs;
    },

    async detectDefault() {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        const track = s.getAudioTracks()[0];
        this.defaultLabel = track ? track.label || '' : '';
        s.getTracks().forEach((t) => t.stop());
        return this.defaultLabel;
      } catch (err) {
        return '';
      }
    },

    isVirtual(label) {
      return /CABLE|VoiceMeeter|Stereo|立体声|虚拟/i.test(label || '');
    },

    async open(deviceId) {
      this.close();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('unsupported');
      }

      const audio = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      };
      if (deviceId) audio.deviceId = { exact: deviceId };

      this.stream = await navigator.mediaDevices.getUserMedia({ audio });

      const Ctx = global.AudioContext || global.webkitAudioContext;
      this.ctx = new Ctx();
      if (this.ctx.state === 'suspended') {
        try { await this.ctx.resume(); } catch (err) { /* 忽略 */ }
      }

      const source = this.ctx.createMediaStreamSource(this.stream);
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.55;
      source.connect(analyser);

      this.analyser = analyser;
      this.buf = new Uint8Array(analyser.fftSize);
      this.activeId = deviceId || 'default';

      const loop = () => {
        this._tick();
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
      return true;
    },

    _tick() {
      if (!this.analyser) return;
      this.analyser.getByteTimeDomainData(this.buf);

      let sum = 0;
      for (let i = 0; i < this.buf.length; i += 1) {
        const v = (this.buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / this.buf.length);
      const db = rms > 0.00001 ? 20 * Math.log10(rms) : -100;
      // -60dB ~ 0dB 映射到 0~100
      const pct = global.U.clamp(((db + 60) / 60) * 100, 0, 100);

      if (typeof this.onLevel === 'function') this.onLevel(pct, db);
    },

    close() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = 0;
      this.analyser = null;
      this.activeId = null;

      if (this.stream) {
        this.stream.getTracks().forEach((t) => t.stop());
        this.stream = null;
      }
      if (this.ctx) {
        try { this.ctx.close(); } catch (err) { /* 忽略 */ }
        this.ctx = null;
      }
    }
  };

  global.AudioMon = AudioMon;
})(window);
