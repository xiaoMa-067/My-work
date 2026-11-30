/* 应用装配：启动、登录、语音接线、快捷键、提词进出 */
(function (global) {
  'use strict';

  const App = {
    boot() {
      const bootEl = document.getElementById('bootScreen');
      const slowTimer = setTimeout(() => {
        const tip = document.getElementById('bootTip');
        if (tip) tip.textContent = '首次启动会慢一点，正在加载本地数据…';
      }, 2600);

      try {
        Store.load();
        Auth.init();
        Prompter.init();
        UI.init();
        this.bindSpeech();
        UI.syncAll();
        this.setupEnv();
        this.bindKeyboard();
        this.bindLifecycle();
        UI.applyAuth(false);
      } finally {
        clearTimeout(slowTimer);
        if (bootEl) {
          bootEl.classList.add('is-done');
          setTimeout(() => bootEl.remove(), 420);
        }
      }
    },

    setupEnv() {
      const env = document.getElementById('envInfo');
      if (global.desktop) {
        document.querySelectorAll('.only-desktop').forEach((el) => el.classList.remove('hidden'));
        if (global.desktop.setAlwaysOnTop) {
          Promise.resolve(global.desktop.setAlwaysOnTop(!!Store.state.settings.alwaysOnTop)).catch(() => {});
        }
        if (global.desktop.getInfo) {
          global.desktop.getInfo().then((info) => {
            if (env) env.textContent = '桌面客户端 v' + info.version + ' · Electron ' + info.electron;
          }).catch(() => {});
        }
      } else if (env) {
        env.textContent = '浏览器 · ' + (location.protocol === 'file:' ? '本地文件' : location.origin);
      }
    },

    /* ---------------- 语音接线 ---------------- */

    bindSpeech() {
      Speech.onState = (state, info) => {
        UI.updateSpeechUI(state, info);
        if (state === 'error') {
          const message = (info && info.message) || '语音识别异常';
          // 自动重连会反复报告同一个错误，这里只提示一次，避免刷屏
          if (message !== this._lastError) {
            this._lastError = message;
            U.toast(message, 'error');
          }
        }
      };

      Speech.onPartial = (text) => {
        UI.pushInterim(text);
        Trigger.feed(text, '');
      };

      Speech.onFinal = (text) => {
        UI.pushFinal(text);
        Trigger.feed('', text);
      };

      Trigger.onHit = (hit) => {
        UI.showPopup(hit.entry, hit.keyword);
        UI.addLog(hit);
      };
    },

    startListening() {
      if (!Speech.supported) {
        U.toast('当前环境不支持语音识别，请使用桌面客户端或 Chrome / Edge', 'error');
        return;
      }
      if (Speech.listening) return;
      this._lastError = '';
      Trigger.reset();
      Trigger.resetCooldown();
      UI.clearTranscript();
      Speech.start(Store.state.settings.lang);
      UI.syncStatus();
    },

    stopListening() {
      Speech.stop();
      UI.syncStatus();
    },

    toggleListening() {
      if (Speech.listening) this.stopListening();
      else this.startListening();
    },

    /* ---------------- 提词进出 ---------------- */

    startPrompting(entryId) {
      if (!Auth.loggedIn) return;
      const entry = entryId
        ? Store.find(entryId)
        : (Store.getSelected() || Store.getLastEdited());

      if (!entry) {
        U.toast('还没有稿件，先新建或导入一条', 'warn');
        UI.switchView('library');
        return;
      }
      // 提词正文可以为空：全屏背景板会显示提示，语音弹窗照常工作
      if (!String(entry.prompt || '').trim()) {
        U.toast('此条无提词正文，仍可正常触发语音弹窗', 'warn');
      }

      // 开始提词会把该条记为“最近编辑”，工作台继续编辑卡片随之更新
      Store.touch(entry);
      Store.save();

      if (Store.state.settings.autoListen && Speech.supported && !Speech.listening) {
        this.startListening();
      }
      Prompter.open(entry);
    },

    stopPrompting() {
      Prompter.close();
      UI.syncStatus();
    },

    /* ---------------- 快捷键 ---------------- */

    isTyping(el) {
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    },

    bindKeyboard() {
      document.addEventListener('keydown', (e) => {
        if (e.key === 'F5' || (e.ctrlKey && e.key === 'Enter')) {
          e.preventDefault();
          if (!Prompter.active && Auth.loggedIn) this.startPrompting();
          return;
        }

        if (!Prompter.active) return;

        // 倒计时期间按空格 / 回车直接跳过
        if (!Prompter.countdown.hidden) {
          if (e.key === ' ' || e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault();
            Prompter.skipCountdown();
          }
          return;
        }

        if (this.isTyping(e.target)) return;
        const s = Store.state.settings;

        switch (e.key) {
          case ' ':
            e.preventDefault();
            Prompter.toggle();
            break;
          case 'ArrowUp':
            e.preventDefault();
            Prompter.nudge(-80);
            break;
          case 'ArrowDown':
            e.preventDefault();
            Prompter.nudge(80);
            break;
          case 'PageUp':
            e.preventDefault();
            Prompter.nudge(-320);
            break;
          case 'PageDown':
            e.preventDefault();
            Prompter.nudge(320);
            break;
          case 'ArrowLeft':
            e.preventDefault();
            Prompter.bumpSpeed(-1);
            break;
          case 'ArrowRight':
            e.preventDefault();
            Prompter.bumpSpeed(1);
            break;
          case 'r':
          case 'R':
            Prompter.reset();
            break;
          case 'f':
          case 'F':
            Prompter.toggleFullscreen();
            break;
          case 'm':
            s.mirrorX = !s.mirrorX;
            Store.save();
            Prompter.applyMirror();
            UI.syncSettingsValues();
            Prompter.updateHud();
            break;
          case 'M':
            s.mirrorY = !s.mirrorY;
            Store.save();
            Prompter.applyMirror();
            UI.syncSettingsValues();
            Prompter.updateHud();
            break;
          case 'e':
          case 'E':
          case 'Escape':
            this.stopPrompting();
            break;
          case '+':
          case '=':
            Prompter.bumpFont(2);
            break;
          case '-':
          case '_':
            Prompter.bumpFont(-2);
            break;
          default:
            break;
        }
        Prompter.showHud();
      });

      window.addEventListener('keyup', (e) => {
        if (e.key === ' ' && Prompter.active) e.preventDefault();
      });
    },

    bindLifecycle() {
      window.addEventListener('beforeunload', () => {
        Store.save(true);
      });
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && Speech.listening) UI.syncStatus();
      });
    }
  };

  global.App = App;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => App.boot());
  } else {
    App.boot();
  }
})(window);
