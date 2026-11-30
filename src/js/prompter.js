/* 提词器：滚动引擎 / 镜像 / 高亮 / 手势 / HUD / 倒计时 */
(function (global) {
  'use strict';

  // 速度级别 1–20 映射到每秒滚动像素，保证 1 级足够慢、20 级足够快
  const SPEED_UNIT = 6;

  const Prompter = {
    active: false,
    playing: false,
    entry: null,
    offset: 0,
    maxOffset: 0,
    readLineY: 0,
    lineTops: [],
    lineHeights: [],
    lineEls: [],
    currentIdx: -1,
    rafId: 0,
    lastTs: 0,
    lastHl: 0,
    drag: { on: false, y: 0, startOffset: 0 },
    lastTapAt: 0,
    hudTimer: 0,
    cdTimer: 0,
    _left: 0,
    _finishing: false,

    init() {
      this.screen = document.getElementById('prompterScreen');
      this.stage = document.getElementById('stage');
      this.mirrorWrap = document.getElementById('mirrorWrap');
      this.scrollWrap = document.getElementById('scrollWrap');
      this.content = document.getElementById('prompterContent');
      this.countdown = document.getElementById('countdown');
      this.cdNum = document.getElementById('cdNum');
      this.cdBar = document.getElementById('cdBar');
      this.endHint = document.getElementById('endHint');
      this.hudTop = document.getElementById('hudTop');
      this.hudBottom = document.getElementById('hudBottom');
      this.hudTitle = document.getElementById('hudTitle');
      this.hudSpeedEl = document.getElementById('hudSpeed');
      this.hudProgressEl = document.getElementById('hudProgress');
      this.hudRange = document.getElementById('hudSpeedRange');
      this.btnPlay = document.getElementById('btnPlay');
      this.hudListenChip = document.getElementById('hudListen');
      this.hudListenBtn = document.getElementById('hudListenBtn');

      this._tick = this._tick.bind(this);
      this._bindStage();
      this._bindHud();
      this._bindPanels();

      window.addEventListener('resize', () => {
        if (this.active) this.measure();
      });
      document.addEventListener('mousemove', () => {
        if (this.active) this.showHud();
      });
    },

    /* ---------------- 生命周期 ---------------- */

    open(entry) {
      if (this.active) return;
      this.entry = entry || Store.getLastEdited();
      if (!this.entry) return;

      this.active = true;
      this.offset = 0;
      this.currentIdx = -1;
      this.playing = false;
      this.screen.hidden = false;
      document.body.classList.add('is-prompting');

      this.render();
      this.applyStyle();
      this.applyOffset();
      this.setPlaying(false);
      this.showHud();
      this.enterFullscreen();

      requestAnimationFrame(() => {
        this.measure();
        this.updateHud();
      });

      this.lastTs = performance.now();
      cancelAnimationFrame(this.rafId);
      this.rafId = requestAnimationFrame(this._tick);

      const cd = Number(Store.state.settings.countdown) || 0;
      if (cd > 0) this.runCountdown(cd);
      else this.play();
    },

    close() {
      this.active = false;
      this.pause();
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
      this.stopCountdown();
      if (this.pset) this.pset.hidden = true;
      if (this.pedit) this.pedit.hidden = true;
      this._hudLock = false;
      this.screen.hidden = true;
      this.endHint.hidden = true;
      document.body.classList.remove('is-prompting');
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      this.updateHud();
    },

    /* ---------------- 渲染与度量 ---------------- */

    render() {
      // 背景板只滚动「提词正文」，弹窗文案在弹窗浮层里单独展示
      const text = (this.entry && this.entry.prompt) || '';
      this.content.innerHTML = '';
      this.lineEls = [];

      if (!text.trim()) {
        const d = document.createElement('div');
        d.className = 'p-line';
        d.textContent = '此条无提词正文，请补充或切换条目';
        this.content.appendChild(d);
        this.lineEls.push(d);
      } else {
        text.replace(/\r\n?/g, '\n').split('\n').forEach((line) => {
          const t = line.trim();
          const d = document.createElement('div');
          d.className = 'p-line' + (t ? '' : ' is-blank');
          d.textContent = t ? line : '\u00a0';
          this.content.appendChild(d);
          this.lineEls.push(d);
        });
      }
      this.currentIdx = -1;
      this.applyHighlightMode();
    },

    measure() {
      const h = this.stage.clientHeight || window.innerHeight;
      this.readLineY = h * 0.36;

      // 首行对齐阅读线，末行也能滚到阅读线附近
      this.content.style.paddingTop = Math.round(this.readLineY) + 'px';
      this.content.style.paddingBottom = Math.round(h * 0.72) + 'px';

      this.maxOffset = Math.max(0, this.content.scrollHeight - h);
      this.lineTops = this.lineEls.map((el) => el.offsetTop);
      this.lineHeights = this.lineEls.map((el) => el.offsetHeight);

      this.offset = global.U.clamp(this.offset, 0, this.maxOffset);
      this.applyOffset();
      this.updateHighlight(true);
      this.updateProgress();
    },

    applyStyle() {
      const s = Store.state.settings;
      this.screen.style.setProperty('--prompt-size', s.fontSize + 'px');
      this.screen.style.setProperty('--prompt-lh', String(s.lineHeight));
      this.applyMirror();
      this.applyHighlightMode();
      if (this.active) {
        this.measure();
        this.updateHud();
      }
    },

    applyMirror() {
      const s = Store.state.settings;
      this.mirrorWrap.classList.toggle('mx', !!s.mirrorX);
      this.mirrorWrap.classList.toggle('my', !!s.mirrorY);
    },

    applyHighlightMode() {
      this.content.classList.toggle('has-highlight', !!Store.state.settings.highlight);
    },

    /* ---------------- 滚动 ---------------- */

    applyOffset() {
      this.scrollWrap.style.transform = 'translate3d(0,' + (-this.offset).toFixed(2) + 'px,0)';
    },

    _tick(ts) {
      if (!this.active) return;
      const dt = Math.min(0.06, Math.max(0, (ts - this.lastTs) / 1000));
      this.lastTs = ts;

      if (this.playing && !this.drag.on && this.offset < this.maxOffset) {
        const pxPerSec = Store.state.settings.speed * SPEED_UNIT;
        this.offset = Math.min(this.maxOffset, this.offset + pxPerSec * dt);
        this.applyOffset();
        if (this.offset >= this.maxOffset) {
          this.pause();
          this.showEndHint();
        }
      }

      if (ts - this.lastHl > 120) {
        this.lastHl = ts;
        this.updateHighlight();
        this.updateProgress();
      }

      this.rafId = requestAnimationFrame(this._tick);
    },

    play() {
      if (!this.active) return;
      if (this.maxOffset > 0 && this.offset >= this.maxOffset - 1) {
        this.offset = 0;
        this.applyOffset();
        this.updateHighlight(true);
      }
      this.endHint.hidden = true;
      this.setPlaying(true);
    },

    pause() {
      this.setPlaying(false);
    },

    toggle() {
      if (this.playing) this.pause();
      else this.play();
    },

    setPlaying(v) {
      this.playing = !!v;
      if (this.btnPlay) this.btnPlay.textContent = this.playing ? '暂停' : '播放';
    },

    reset() {
      this.offset = 0;
      this.applyOffset();
      this.updateHighlight(true);
      this.updateProgress();
      this.endHint.hidden = true;
      this.play();
    },

    nudge(px) {
      if (!this.active) return;
      this.offset = global.U.clamp(this.offset + px, 0, this.maxOffset);
      this.applyOffset();
      this.updateHighlight(true);
      this.updateProgress();
      if (this.offset < this.maxOffset - 2) this.endHint.hidden = true;
    },

    bumpSpeed(delta) {
      const s = Store.state.settings;
      s.speed = global.U.clamp(Math.round(s.speed + delta), 1, 20);
      Store.save();
      this.updateHud();
      if (global.UI) global.UI.syncSettingsValues();
    },

    bumpFont(delta) {
      const s = Store.state.settings;
      s.fontSize = global.U.clamp(Math.round(s.fontSize + delta), 24, 72);
      Store.save();
      this.applyStyle();
      if (global.UI) global.UI.syncSettingsValues();
    },

    updateHighlight(force) {
      if (!Store.state.settings.highlight) {
        if (this.currentIdx >= 0 && this.lineEls[this.currentIdx]) {
          this.lineEls[this.currentIdx].classList.remove('is-current');
        }
        this.currentIdx = -1;
        return;
      }

      const y = this.offset + this.readLineY + 4;
      // 取最后一根已经越过阅读线的行：落在行间隙时仍保留上一行高亮，视线不会跳空
      let idx = -1;
      for (let i = 0; i < this.lineTops.length; i += 1) {
        if (this.lineTops[i] <= y + 2) idx = i;
        else break;
      }
      if (idx >= 0 && this.lineEls[idx] && this.lineEls[idx].classList.contains('is-blank')) idx = -1;
      if (idx === this.currentIdx && !force) return;
      if (this.currentIdx >= 0 && this.lineEls[this.currentIdx]) {
        this.lineEls[this.currentIdx].classList.remove('is-current');
      }
      if (idx >= 0 && this.lineEls[idx]) this.lineEls[idx].classList.add('is-current');
      this.currentIdx = idx;
    },

    updateProgress() {
      const pct = this.maxOffset > 0 ? Math.round((this.offset / this.maxOffset) * 100) : 0;
      if (this.hudProgressEl) this.hudProgressEl.textContent = pct + '%';
    },

    updateHud() {
      const s = Store.state.settings;
      if (this.hudTitle) this.hudTitle.textContent = (this.entry && this.entry.title) || '提词中';
      if (this.hudSpeedEl) this.hudSpeedEl.textContent = '速度 ' + s.speed;
      if (this.hudRange && document.activeElement !== this.hudRange) this.hudRange.value = s.speed;
      if (this.btnPlay) this.btnPlay.textContent = this.playing ? '暂停' : '播放';

      global.U.$$('[data-hud="mirrorX"]').forEach((b) => b.classList.toggle('is-on', !!s.mirrorX));
      global.U.$$('[data-hud="mirrorY"]').forEach((b) => b.classList.toggle('is-on', !!s.mirrorY));

      const listening = global.Speech && global.Speech.listening;
      if (this.hudListenBtn) this.hudListenBtn.textContent = listening ? '关闭监听' : '开启监听';
      if (this.hudListenChip) {
        this.hudListenChip.classList.toggle('is-live', !!listening);
        this.hudListenChip.innerHTML = '<i></i>' + (listening ? '监听中' : '监听未开启');
      }
      this.updateProgress();
    },

    flashListen() {
      if (!this.hudListenChip) return;
      this.hudListenChip.classList.remove('flash');
      void this.hudListenChip.offsetWidth;
      this.hudListenChip.classList.add('flash');
    },

    showEndHint() {
      this.endHint.hidden = false;
      setTimeout(() => { this.endHint.hidden = true; }, 4200);
    },

    /* ---------------- 全屏 / 倒计时 ---------------- */

    enterFullscreen() {
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      }
    },

    toggleFullscreen() {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else {
        this.enterFullscreen();
      }
    },

    _paintNum(n) {
      this.cdNum.textContent = String(n);
      this.cdNum.classList.remove('is-pop');
      void this.cdNum.offsetWidth;
      this.cdNum.classList.add('is-pop');
    },

    runCountdown(seconds) {
      const total = Math.min(10, Math.max(0, Math.round(Number(seconds) || 0)));
      this.stopCountdown();
      if (!total) {
        this.play();
        return;
      }

      this.countdown.hidden = false;
      this.countdown.classList.remove('is-out');
      this._left = total;
      this._paintNum(total);

      // 倒计时期间收起 HUD，画面只留数字，结束后再显示操作栏
      clearTimeout(this.hudTimer);
      this.hudTop.classList.add('hud-hidden');
      this.hudBottom.classList.add('hud-hidden');

      // 进度条按总时长匀速收缩；这里用 CSS transition，避免定时器抖动
      this.cdBar.style.transition = 'none';
      this.cdBar.style.width = '100%';
      void this.cdBar.offsetWidth;
      this.cdBar.style.transition = 'width ' + total + 's linear';
      this.cdBar.style.width = '0%';

      this.cdTimer = setInterval(() => {
        this._left -= 1;
        if (this._left <= 0) {
          this.finishCountdown();
          return;
        }
        this._paintNum(this._left);
      }, 1000);
    },

    /** 结束倒计时：淡出后隐藏，确保遮罩不再拦截点击（Bug 1） */
    finishCountdown() {
      if (this._finishing || this.countdown.hidden) return;
      this._finishing = true;
      clearInterval(this.cdTimer);
      this.cdTimer = 0;
      this.countdown.classList.add('is-out');
      setTimeout(() => {
        this.countdown.hidden = true;
        this.countdown.classList.remove('is-out');
        this.cdBar.style.transition = 'none';
        this.cdBar.style.width = '100%';
        this._finishing = false;
        this.play();
        this.showHud();
      }, 220);
    },

    skipCountdown() {
      if (!this.countdown.hidden) this.finishCountdown();
    },

    stopCountdown() {
      clearInterval(this.cdTimer);
      this.cdTimer = 0;
      this._finishing = false;
      this.countdown.hidden = true;
      this.countdown.classList.remove('is-out');
      this.cdBar.style.transition = 'none';
      this.cdBar.style.width = '100%';
    },

    /* ---------------- HUD 自动隐藏 ---------------- */

    showHud() {
      this.hudTop.classList.remove('hud-hidden');
      this.hudBottom.classList.remove('hud-hidden');
      clearTimeout(this.hudTimer);
      this.hudTimer = setTimeout(() => this.hideHud(), 3800);
    },

    hideHud() {
      // 设置 / 编辑面板打开时保持 HUD 可见
      if (this._hudLock) return;
      this.hudTop.classList.add('hud-hidden');
      this.hudBottom.classList.add('hud-hidden');
    },

    /* ---------------- 事件绑定 ---------------- */

    _bindStage() {
      const stage = this.stage;

      stage.addEventListener('pointerdown', (e) => {
        if (!this.active) return;
        if (!this.countdown.hidden) return; // 倒计时期间不做拖动
        if (e.button !== undefined && e.button !== 0) return;
        this.showHud();
        this.drag.on = true;
        this.drag.y = e.clientY;
        this.drag.startOffset = this.offset;
        try { stage.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      });

      stage.addEventListener('pointermove', (e) => {
        if (!this.drag.on) return;
        const delta = this.drag.y - e.clientY; // 向上拖动 → 内容前进
        this.offset = global.U.clamp(this.drag.startOffset + delta, 0, this.maxOffset);
        this.applyOffset();
        this.updateHighlight(true);
        this.updateProgress();
      });

      const endDrag = (e) => {
        if (!this.drag.on) return;
        const moved = Math.abs(this.drag.y - e.clientY);
        this.drag.on = false;

        if (moved < 8) {
          const now = Date.now();
          if (now - this.lastTapAt < 320) {
            this.toggle();
            this.lastTapAt = 0;
          } else {
            this.lastTapAt = now;
          }
        }
      };
      stage.addEventListener('pointerup', endDrag);
      stage.addEventListener('pointercancel', endDrag);

      stage.addEventListener('wheel', (e) => {
        if (!this.active || !this.countdown.hidden) return;
        e.preventDefault();
        this.nudge(e.deltaY > 0 ? 60 : -60);
        this.showHud();
      }, { passive: false });

      // 点击遮罩任意处跳过；阻止冒泡，避免同时触发舞台拖动 / 双击播放
      this.countdown.addEventListener('pointerdown', (e) => e.stopPropagation());
      this.countdown.addEventListener('click', (e) => {
        e.stopPropagation();
        this.skipCountdown();
      });
    },

    /* ---------------- 提词页内的设置 / 编辑面板 ---------------- */

    _bindPanels() {
      this.pset = document.getElementById('pset');
      this.pedit = document.getElementById('pedit');
      this._hudLock = false;

      const on = (id, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('click', fn);
      };

      on('psetClose', () => this.closeSettings());
      on('peditClose', () => this.closeEditor());
      on('peditCancel', () => this.closeEditor());
      on('peditSave', () => this.saveEditor());
      on('peditPreview', () => {
        const tmp = {
          title: (document.getElementById('peditTitle') || {}).value || '',
          keywords: (document.getElementById('peditKeywords') || {}).value || '',
          popup: (document.getElementById('peditPopup') || {}).value || ''
        };
        if (global.UI) global.UI.showPopup(tmp, Parser.splitKeywords(tmp.keywords)[0] || '预览');
      });

      // 面板内的点击不触发舞台手势，也不会让 HUD 自动收起
      [this.pset, this.pedit].forEach((panel) => {
        if (!panel) return;
        panel.addEventListener('pointerdown', (e) => e.stopPropagation());
      });
    },

    toggleSettings() {
      if (!this.pset) return;
      if (this.pset.hidden) this.openSettings();
      else this.closeSettings();
    },

    openSettings() {
      if (!this.pset) return;
      if (this.pedit) this.pedit.hidden = true;
      this.pset.hidden = false;
      this._hudLock = true;
      if (global.UI) {
        global.UI.syncSettingsValues();
        global.UI.syncPreview();
      }
      const btn = document.getElementById('hudSettingsBtn');
      if (btn) btn.classList.add('is-on');
      this.showHud();
    },

    closeSettings() {
      if (!this.pset) return;
      this.pset.hidden = true;
      this._hudLock = false;
      const btn = document.getElementById('hudSettingsBtn');
      if (btn) btn.classList.remove('is-on');
    },

    /** 暂停后编辑：不退出提词页，直接改当前稿件内容 */
    openEditor() {
      if (!this.pedit) return;
      this.pause();
      this.closeSettings();

      const e = this.entry;
      if (!e) return;
      const set = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = v;
      };
      set('peditTitle', e.title || '');
      set('peditKeywords', e.keywords || '');
      set('peditPopup', e.popup || '');
      set('peditPrompt', e.prompt || '');

      this.pedit.hidden = false;
      this._hudLock = true;
      this.showHud();
    },

    closeEditor() {
      if (!this.pedit) return;
      this.pedit.hidden = true;
      this._hudLock = false;
    },

    saveEditor() {
      const e = this.entry;
      if (!e || !this.pedit) return;
      const read = (id) => {
        const el = document.getElementById(id);
        return el ? el.value : '';
      };

      e.title = read('peditTitle');
      e.keywords = read('peditKeywords');
      e.popup = read('peditPopup');
      e.prompt = read('peditPrompt');
      Store.touch(e);
      Store.save(true);

      this.closeEditor();
      this.render();
      this.applyStyle();
      this.offset = 0;
      this.currentIdx = -1;
      this.measure();
      this.applyOffset();
      this.updateHud();

      if (global.UI) {
        global.UI.renderHome();
        global.UI.renderLibrary();
        global.UI.renderEditor();
      }
      global.U.toast('已保存，继续提词', 'ok');
      this.play();
    },

    _bindHud() {
      this.screen.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-hud]');
        if (!btn) return;
        const act = btn.dataset.hud;
        switch (act) {
          case 'play': this.toggle(); break;
          case 'back': this.nudge(-120); break;
          case 'forward': this.nudge(120); break;
          case 'slower': this.bumpSpeed(-1); break;
          case 'faster': this.bumpSpeed(1); break;
          case 'fontDown': this.bumpFont(-2); break;
          case 'fontUp': this.bumpFont(2); break;
          case 'reset': this.reset(); break;
          case 'mirrorX':
            Store.state.settings.mirrorX = !Store.state.settings.mirrorX;
            Store.save();
            this.applyMirror();
            this.updateHud();
            if (global.UI) global.UI.syncSettingsValues();
            break;
          case 'mirrorY':
            Store.state.settings.mirrorY = !Store.state.settings.mirrorY;
            Store.save();
            this.applyMirror();
            this.updateHud();
            if (global.UI) global.UI.syncSettingsValues();
            break;
          case 'fullscreen': this.toggleFullscreen(); break;
          case 'settings': this.toggleSettings(); break;
          case 'edit': this.openEditor(); break;
          case 'listen': if (global.App) global.App.toggleListening(); break;
          case 'exit': if (global.App) global.App.stopPrompting(); break;
          default: break;
        }
        this.showHud();
      });

      if (this.hudRange) {
        this.hudRange.addEventListener('input', () => {
          Store.state.settings.speed = global.U.clamp(Number(this.hudRange.value), 1, 20);
          Store.save();
          this.updateHud();
          if (global.UI) global.UI.syncSettingsValues();
        });
      }
    }
  };

  global.Prompter = Prompter;
})(window);
