/* 界面渲染与交互：工作台背景板 / 内联参数 / 稿件库 / 编辑 / 监听 / 弹窗 / 导入导出 */
(function (global) {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  function relativeTime(ts) {
    const d = new Date(ts || Date.now());
    const now = new Date();
    const diff = now.getTime() - d.getTime();
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 60 * 60 * 1000) return Math.max(1, Math.round(diff / 60000)) + ' 分钟前';

    const sameDay = d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return '今天 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());

    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.getFullYear() === yesterday.getFullYear() && d.getMonth() === yesterday.getMonth() &&
      d.getDate() === yesterday.getDate()) {
      return '昨天 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function starSvg(filled) {
    if (filled) {
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8Z"/></svg>';
    }
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8Z"/></svg>';
  }

  function paintRange(range) {
    if (!range) return;
    const min = Number(range.min);
    const sliderMax = Number(range.dataset.sliderMax) || Number(range.max);
    const v = Number(range.value);
    const p = sliderMax > min ? ((v - min) / (sliderMax - min)) * 100 : 0;
    range.style.setProperty('--p', Math.max(0, Math.min(100, p)) + '%');
  }

  /** 没有选中稿件时，用这段示例演示弹窗样式 */
  const SAMPLE_POPUP = [
    '【点评】这个小区位置是可以，又是东区、又是文昌小学正对面。',
    '【痛点】为啥呢？因为这个小区物业管理实在是跟不上了，二期北门人车不分流。',
    '【延申】现在买房，不要只关注这个小区新不新，还要看物业和后续流通。'
  ].join('\n');

  /* =========================================================
     工作台背景板：轻量滚动引擎
     只负责把「提词正文」按全局速度滚动，参数变化时立即重排
     ========================================================= */
  const WB = {
    entryId: '',
    promptText: '',
    offset: 0,
    max: 0,
    readLine: 0,
    playing: false,
    raf: 0,
    last: 0,
    lastHl: 0,
    lineEls: [],
    lineTops: [],   // 每行相对内容顶部的偏移
    current: -1,

    el(id) { return document.getElementById(id); },

    /** 挂载稿件：内容未变时只刷新样式，保留滚动位置 */
    mount(entry) {
      const content = this.el('wbContent');
      const empty = this.el('wbEmpty');
      if (!content || !empty) return;

      const text = entry ? String(entry.prompt || '') : '';
      const id = entry ? entry.id : '';
      const same = !!entry && this.entryId === id && this.promptText === text;

      this.entryId = id;
      if (same) {
        this.applyStyle();
        return;
      }

      this.promptText = text;
      this.offset = 0;
      this.current = -1;
      this.playing = false;
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      content.innerHTML = '';
      this.lineEls = [];
      this.lineTops = [];

      const hasText = !!text.trim();
      empty.hidden = hasText;

      if (hasText) {
        text.replace(/\r\n?/g, '\n').split('\n').forEach((line) => {
          const t = line.trim();
          const d = document.createElement('div');
          d.className = 'wb-line' + (t ? '' : ' is-blank');
          d.textContent = t ? line : '\u00a0';
          content.appendChild(d);
          this.lineEls.push(d);
        });
      }

      this.applyStyle();
      requestAnimationFrame(() => this.measure());
    },

    /** 字号 / 行距变化立即生效（无需保存） */
    applyStyle() {
      const stage = this.el('wbStage');
      if (!stage) return;
      const s = Store.state.settings;
      stage.style.setProperty('--wb-size', s.fontSize + 'px');
      stage.style.setProperty('--wb-lh', String(s.lineHeight));
      this.measure();
    },

    measure() {
      const vp = this.el('wbViewport');
      const content = this.el('wbContent');
      if (!vp || !content) return;

      const h = vp.clientHeight || 320;
      this.readLine = h * 0.38;
      content.style.paddingTop = Math.round(this.readLine) + 'px';
      content.style.paddingBottom = Math.round(h * 0.12) + 'px';

      // 用相对内容顶部的坐标度量每一行，避免 offsetParent 差异
      const base = content.getBoundingClientRect().top;
      this.lineTops = this.lineEls.map((el) => el.getBoundingClientRect().top - base);

      // 滚到「最后一行正好停在阅读线上」为止，避免末尾整段滚出屏幕
      const last = this.lineTops.length ? this.lineTops[this.lineTops.length - 1] : 0;
      this.max = Math.max(0, last - this.readLine);

      this.offset = global.U.clamp(this.offset, 0, this.max);
      this.apply();
    },

    apply() {
      const content = this.el('wbContent');
      if (content) content.style.transform = 'translate3d(0,' + (-this.offset).toFixed(2) + 'px,0)';
      this.highlight();
    },

    /** 阅读线上的当前行加重，落行间隙时保留上一行 */
    highlight() {
      if (!this.lineTops.length) return;
      const y = this.offset + this.readLine;
      let idx = -1;
      for (let i = 0; i < this.lineTops.length; i += 1) {
        if (this.lineTops[i] <= y + 2) idx = i;
        else break;
      }
      if (idx === this.current) return;
      if (this.current >= 0 && this.lineEls[this.current]) {
        this.lineEls[this.current].classList.remove('is-current');
      }
      if (idx >= 0 && this.lineEls[idx]) this.lineEls[idx].classList.add('is-current');
      this.current = idx;
    },

    play() {
      if (!this.promptText.trim()) return;
      if (this.max <= 0) {
        // 只有一行、无需滚动时，也给出“已开始”的反馈
        this.syncButtons();
        return;
      }
      if (this.offset >= this.max - 1) this.offset = 0;
      this.playing = true;
      this.last = performance.now();
      cancelAnimationFrame(this.raf);
      this.raf = requestAnimationFrame((t) => this.tick(t));
      this.syncButtons();
    },

    tick(ts) {
      if (!this.playing) return;
      const dt = Math.min(0.06, Math.max(0, (ts - this.last) / 1000));
      this.last = ts;

      const pxPerSec = Store.state.settings.speed * 6;
      this.offset = Math.min(this.max, this.offset + pxPerSec * dt);
      this.apply();

      if (this.offset >= this.max) {
        this.playing = false;
        this.syncButtons();
        return;
      }
      this.raf = requestAnimationFrame((t) => this.tick(t));
    },

    pause() {
      this.playing = false;
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.syncButtons();
    },

    toggle() {
      if (this.playing) this.pause();
      else this.play();
    },

    reset() {
      this.offset = 0;
      this.apply();
      this.syncButtons();
    },

    syncButtons() {
      const start = this.el('btnWbStart');
      const pause = this.el('btnWbPause');
      const reset = this.el('btnWbReset');
      const hint = this.el('wbScrollHint');
      const started = this.playing || this.offset > 1;

      if (start) start.hidden = started;
      if (pause) {
        pause.hidden = !started;
        pause.textContent = this.playing ? '暂停' : '继续';
      }
      if (reset) reset.hidden = !started;
      if (hint) {
        hint.textContent = this.playing
          ? '背景板滚动中 · 弹窗不遮挡阅读线'
          : '提词正文将按全局速度滚动';
      }
    }
  };

  const UI = {
    view: 'home',
    filter: '',
    newIds: new Set(),
    editorId: '',
    _listTimer: 0,
    _pending: [],
    _wbPaused: false,
    _prompterPaused: false,

    init() {
      this.bindAuth();
      this.bindNav();
      this.bindHome();
      this.bindLibrary();
      this.bindEditor();
      this.bindControls();
      this.bindMore();
      this.bindListen();
      this.bindFiles();
      this.bindPopups();
      Store.onChange(() => this.markSaved());
      Store.onChange(() => Cloud.schedule(Store.state));
      window.addEventListener('resize', () => {
        if (this.view === 'home') WB.measure();
      });
    },

    /** 当前工作对象：选中的稿件，没有则取最近编辑 */
    currentEntry() {
      return Store.getSelected() || Store.getLastEdited();
    },

    /* ---------------- 登录 ---------------- */

    bindAuth() {
      $$('.auth-tab').forEach((tab) => {
        tab.addEventListener('click', () => this.switchAuthTab(tab.dataset.authTab));
      });

      $('#loginForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = $('#loginError');
        const btn = $('#btnLogin');
        err.classList.remove('is-show');
        btn.disabled = true;
        btn.textContent = '登录中…';
        const res = await Auth.login($('#loginAccount').value, $('#loginPassword').value);
        btn.disabled = false;
        btn.textContent = '登录';
        if (res.ok) {
          err.textContent = '';
          $('#loginPassword').value = '';
          this.applyAuth(true);
          if (res.master) U.toast('已使用内测账号登录');
          else Cloud.push(Store.state);
        } else {
          err.textContent = res.message || '账号或密码不正确';
          err.classList.add('is-show');
        }
      });

      ['#loginAccount', '#loginPassword'].forEach((sel) => {
        $(sel).addEventListener('input', () => $('#loginError').classList.remove('is-show'));
      });

      const btnReg = $('#btnRegister');
      const syncRegState = () => {
        const account = $('#regAccount').value.trim();
        const p1 = $('#regPassword').value;
        const p2 = $('#regPassword2').value;
        btnReg.disabled = !(($('#regAgree').checked) &&
          /^[A-Za-z0-9_]{2,20}$/.test(account) && p1.length >= 6 && p1 === p2);
      };
      ['#regAccount', '#regPassword', '#regPassword2'].forEach((sel) => {
        $(sel).addEventListener('input', syncRegState);
      });
      $('#regAgree').addEventListener('change', syncRegState);
      syncRegState();

      $('#registerForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = $('#registerError');
        const fail = (msg) => {
          err.textContent = msg;
          err.classList.add('is-show');
        };
        const account = $('#regAccount').value.trim();
        const p1 = $('#regPassword').value;
        const p2 = $('#regPassword2').value;
        err.classList.remove('is-show');

        if (!/^[A-Za-z0-9_]{2,20}$/.test(account)) return fail('账号需为 2-20 位字母、数字或下划线');
        if (p1.length < 6) return fail('密码至少 6 位');
        if (p1 !== p2) return fail('两次输入的密码不一致');
        if (!$('#regAgree').checked) return fail('请先阅读并同意《用户协议》与《隐私政策》');

        btnReg.disabled = true;
        btnReg.textContent = '注册中…';
        const res = await Cloud.register(account, p1);
        btnReg.textContent = '注册并登录';
        syncRegState();

        if (!res.ok) {
          fail(res.offline ? '注册需要联网，请检查网络后重试' : (res.message || '注册失败'));
          return;
        }

        await Auth.registerLocal(res.account || account, p1, res.token || '');
        $('#regPassword').value = '';
        $('#regPassword2').value = '';
        $('#regAgree').checked = false;
        syncRegState();
        this.applyAuth(true);
        U.toast('注册成功，正在备份稿件到云端', 'ok');
        Cloud.push(Store.state);
      });

      $$('[data-legal]').forEach((a) => {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          this.openLegal(a.dataset.legal);
        });
      });
      $('#legalClose').addEventListener('click', () => { $('#legalMask').hidden = true; });
      $('#legalMask').addEventListener('click', (e) => {
        if (e.target === $('#legalMask')) $('#legalMask').hidden = true;
      });

      $('#btnLogout').addEventListener('click', () => {
        this.closeMore();
        if (!confirm('退出登录后将返回登录页，确定继续？')) return;
        Auth.logout();
        this.applyAuth(false);
      });

      Cloud.onChange((state, message) => this.renderCloudState(state, message));
    },

    switchAuthTab(name) {
      const isLogin = name !== 'register';
      $$('.auth-tab').forEach((t) => t.classList.toggle('is-active', (t.dataset.authTab === 'login') === isLogin));
      $('#loginForm').hidden = !isLogin;
      $('#registerForm').hidden = isLogin;
      $('#loginTitle').textContent = isLogin ? '登录提词器' : '注册提词器';
      $('#loginSub').textContent = isLogin ? '请输入账号，继续你的提词工作台' : '注册后稿件会自动备份，换台电脑也能找回';
      $('#loginTip').textContent = isLogin ? '内测账号可直接登录' : '注册即表示你同意协议条款';
      $('#loginError').classList.remove('is-show');
      $('#registerError').classList.remove('is-show');
    },

    openLegal(kind) {
      const isPrivacy = kind === 'privacy';
      $('#legalTitle').textContent = isPrivacy ? '隐私政策' : '用户协议';
      if (isPrivacy) {
        $('#legalBody').innerHTML =
          '<p>生效日期：2026 年 11 月 29 日</p>' +
          '<h4>一、我们收集什么</h4>' +
          '<p>注册账号时保存账号名与密码的加密摘要；你主动同步的稿件标题、触发关键词、弹窗文案与提词正文。</p>' +
          '<h4>二、用途</h4>' +
          '<p>仅用于账号登录、跨设备找回稿件与开发者排查使用问题，不用于广告投放或对外出售。</p>' +
          '<h4>三、存储与保护</h4>' +
          '<p>数据存放于开发者自建服务器，密码不保存明文。你可以在「更多 → 云端备份」里关闭自动上传。</p>' +
          '<h4>四、你的权利</h4>' +
          '<p>你可以随时导出全部稿件（TXT / JSON），也可以联系开发者删除账号与云端数据。</p>' +
          '<h4>五、联系我们</h4>' +
          '<p>开发者：mpx　邮箱：2877308395@qq.com</p>';
      } else {
        $('#legalBody').innerHTML =
          '<p>生效日期：2026 年 11 月 29 日</p>' +
          '<h4>一、服务内容</h4>' +
          '<p>提词器提供本地提词、语音关键词弹窗与可选的云端备份服务。核心功能离线可用。</p>' +
          '<h4>二、账号</h4>' +
          '<p>你需要注册账号才能使用云端备份。请妥善保管账号密码，因个人保管不当造成的损失由用户自行承担。</p>' +
          '<h4>三、内容与使用规范</h4>' +
          '<p>你应对上传的稿件内容负责，不得上传违法、侵权或含有敏感个人信息的内容。</p>' +
          '<h4>四、云端备份</h4>' +
          '<p>云端备份默认开启，网络异常时自动退回本地保存；你可以随时在设置中关闭。</p>' +
          '<h4>五、免责与变更</h4>' +
          '<p>因网络、设备或不可抗力导致的服务中断，我们会尽力恢复但不承担赔偿责任。协议变更会在官网公示。</p>' +
          '<h4>六、联系方式</h4>' +
          '<p>开发者：mpx　邮箱：2877308395@qq.com</p>';
      }
      $('#legalMask').hidden = false;
    },

    applyAuth(justLogged) {
      const logged = Auth.loggedIn;
      $('#loginScreen').hidden = logged;
      $('#app').hidden = !logged;

      if (logged) {
        const name = Auth.account || '';
        if ($('#moreAccount')) $('#moreAccount').textContent = name;
        if ($('#moreAvatar')) $('#moreAvatar').textContent = (name || 'M').slice(0, 1).toUpperCase();
        if (justLogged) {
          this.filter = '';
          $('#globalSearch').value = '';
          $('#libSearch').value = '';
          this.switchView('home');
          this.syncAll();
        }
        this.renderCloudState(Auth.syncEnabled ? 'idle' : 'off');
      } else {
        this.closeMore();
        WB.pause();
        if (global.Prompter && Prompter.active) Prompter.close();
        if (global.Speech && Speech.listening && global.App) App.stopListening();
        $('#popupLayer').innerHTML = '';
        this.switchAuthTab('login');
      }
    },

    renderCloudState(state, message) {
      const el = $('#cloudState');
      const desc = $('#cloudDesc');
      const toggle = $('#cloudSyncToggle');
      if (!el) return;
      if (!Auth.loggedIn) {
        el.textContent = '未登录云端';
        if (desc) desc.textContent = '注册后稿件自动备份到服务器';
        if (toggle) { toggle.checked = false; toggle.disabled = true; }
        return;
      }
      if (toggle) { toggle.disabled = Auth.isMaster; toggle.checked = Auth.syncEnabled; }

      if (Auth.isMaster) {
        el.textContent = '内测账号 · 仅本地';
        if (desc) desc.textContent = '内测账号不需要注册，也不会自动上传';
        return;
      }
      if (!Auth.syncEnabled) {
        el.textContent = '已关闭自动上传';
        if (desc) desc.textContent = '稿件只保存在这台电脑上';
        return;
      }
      const map = {
        idle: ['云端已连接', '稿件保存后自动上传，网络不好时只在本地'],
        syncing: ['正在上传…', '正在把最新稿件备份到服务器'],
        ok: ['已备份到云端', '最近上传 ' + U.timeText()],
        fail: ['本次未上传', (message || '网络不可用') + '，已保存到本地'],
        off: ['已关闭自动上传', '稿件只保存在这台电脑上']
      };
      const row = map[state] || map.idle;
      el.textContent = row[0];
      if (desc) desc.textContent = row[1];
    },

    /* ---------------- 视图切换 ---------------- */

    switchView(name) {
      if (!Auth.loggedIn) return;
      this.view = name;
      this.closeMore();
      $$('.nav-item').forEach((t) => t.classList.toggle('is-active', t.dataset.view === name));
      $$('.view').forEach((v) => v.classList.toggle('is-active', v.dataset.view === name));
      const main = $('#main');
      if (main) main.scrollTop = 0;

      if (name === 'listen') {
        this.refreshDevices().then(() => this.openDevice(Store.state.settings.deviceId));
      } else {
        AudioMon.close();
        const state = $('#deviceState');
        if (state) state.textContent = '未打开';
        const bar = $('#meterBar');
        if (bar) bar.style.width = '0%';
      }

      if (name !== 'home') WB.pause();
      if (name === 'home') this.renderHome();
      if (name === 'library') this.renderLibrary();
    },

    bindNav() {
      $('#nav').addEventListener('click', (e) => {
        const btn = e.target.closest('.nav-item');
        if (!btn) return;
        this.switchView(btn.dataset.view);
      });
      document.addEventListener('click', (e) => {
        const link = e.target.closest('[data-view-link]');
        if (!link) return;
        this.switchView(link.dataset.viewLink);
      });
    },

    /* ---------------- 工作台 ---------------- */

    bindHome() {
      const on = (sel, fn) => {
        const el = $(sel);
        if (el) el.addEventListener('click', fn);
      };

      on('#btnResumeEdit', () => {
        const entry = this.currentEntry();
        if (entry) this.openEntry(entry.id);
      });
      on('#btnResumeStart', () => {
        const entry = this.currentEntry();
        if (!entry) {
          U.toast('还没有稿件，先新建或导入一条', 'warn');
          return;
        }
        if (global.App) App.startPrompting(entry.id);
      });
      on('#btnNewEntry', () => this.newEntry());
      on('#btnHomeImport', () => $('#fileInput').click());
      on('#btnTemplate', () => this.downloadTemplate());

      // 最近稿件：点已选中的条目同样切下一条
      $('#recentList').addEventListener('click', (e) => {
        const pin = e.target.closest('[data-pin]');
        if (pin) {
          e.stopPropagation();
          this.togglePin(pin.dataset.pin);
          return;
        }
        const item = e.target.closest('[data-id]');
        if (!item) return;
        if (Store.state.ui.selectedId === item.dataset.id) {
          this.nextEntry();
          return;
        }
        Store.state.ui.selectedId = item.dataset.id;
        Store.save();
        this.renderHome();
        this.renderLibrary();
      });
    },

    editCurrent() {
      const entry = this.currentEntry();
      if (!entry) {
        this.newEntry();
        return;
      }
      this.openEntry(entry.id);
    },

    /** 切到下一条稿件（循环），背景板同步切换 */
    nextEntry() {
      const list = Store.state.entries;
      if (!list.length) return;
      const cur = this.currentEntry();
      const idx = list.findIndex((e) => cur && e.id === cur.id);
      const next = list[(idx + 1) % list.length];

      Store.state.ui.selectedId = next.id;
      Store.save();
      WB.pause();
      this.renderHome();
      this.renderLibrary();
      this.renderEditor();
      U.toast('已切换到：' + (next.title || '未命名稿件'));
    },

    /** 首屏：问候 + 继续编辑 + 最近稿件（设置项已移到全屏提词页里） */
    renderHome() {
      const entry = this.currentEntry();
      const all = Store.state.entries;
      const enabled = all.filter((e) => e.enabled).length;

      const hour = new Date().getHours();
      const hello = hour < 6 ? '凌晨好' : hour < 12 ? '上午好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
      const helloEl = $('#homeHello');
      if (helloEl) helloEl.textContent = hello + '，' + (Auth.account || '朋友');

      const subEl = $('#homeSub');
      if (subEl) {
        subEl.textContent = all.length
          ? '共 ' + all.length + ' 条稿件 · 启用 ' + enabled + ' 条'
          : '还没有稿件，先新建一条';
      }

      const title = $('#resumeTitle');
      const meta = $('#resumeMeta');
      const bar = $('#resumeBar');
      const editBtn = $('#btnResumeEdit');
      const startBtn = $('#btnResumeStart');

      if (!entry) {
        if (title) title.textContent = '还没有稿件';
        if (meta) meta.textContent = '新建或导入后，这里会显示上次编辑的稿件';
        if (bar) bar.style.width = '0%';
        if (editBtn) editBtn.disabled = true;
        if (startBtn) startBtn.disabled = true;
      } else {
        const hasPopup = !!String(entry.popup || '').trim();
        const hasPrompt = !!String(entry.prompt || '').trim();
        const kws = Parser.splitKeywords(entry.keywords);
        if (title) title.textContent = entry.title || '未命名稿件';
        if (meta) {
          meta.textContent = relativeTime(entry.updatedAt) + ' 更新 · ' +
            (kws.length ? kws.slice(0, 3).join(' / ') : '未设关键词') + ' · ' +
            (hasPrompt ? '有提词正文' : '无提词正文') +
            (hasPopup ? '' : ' · 无弹窗文案');
        }
        // 弹窗文案 + 提词正文各占一半，直观显示这条稿件准备到什么程度
        if (bar) bar.style.width = ((hasPopup ? 50 : 0) + (hasPrompt ? 50 : 0)) + '%';
        if (editBtn) editBtn.disabled = false;
        if (startBtn) startBtn.disabled = false;
      }

      this.renderRecent();
      this.syncPreview();
    },

    renderCurrent(entry) {
      const box = $('#wbCurrent');
      const nowTitle = $('#wbNowTitle');
      const nowMeta = $('#wbNowMeta');
      if (!box) return;

      if (!entry) {
        box.innerHTML = '<div class="cur-empty">还没有稿件。<br>点「新建」或「导入 TXT」开始。</div>';
        if (nowTitle) nowTitle.textContent = '未选择稿件';
        if (nowMeta) nowMeta.textContent = '';
        return;
      }

      const tags = Parser.splitKeywords(entry.keywords).slice(0, 4);
      const hasPrompt = !!String(entry.prompt || '').trim();
      box.innerHTML =
        '<div class="cur-title">' + esc(entry.title || '未命名稿件') + '</div>' +
        (tags.length
          ? '<div class="cur-tags">' + tags.map((t) => '<span class="cur-tag">' + esc(t) + '</span>').join('') + '</div>'
          : '<div class="cur-tags"><span class="cur-tag" style="background:#F2F3F5;color:#8A8D93">未设关键词</span></div>') +
        '<div class="cur-state">' +
          '<span>' + (entry.enabled ? '已启用' : '已停用') + '</span>' +
          '<span class="dot">·</span>' +
          '<span>' + (hasPrompt ? '有提词正文' : '无提词正文') + '</span>' +
          '<span class="dot">·</span>' +
          '<span>' + relativeTime(entry.updatedAt) + '</span>' +
        '</div>';

      if (nowTitle) nowTitle.textContent = entry.title || '未命名稿件';
      if (nowMeta) {
        nowMeta.textContent = (hasPrompt ? '提词正文 ' + String(entry.prompt).split('\n').filter((l) => l.trim()).length + ' 行' : '无提词正文') +
          (entry.enabled ? '' : ' · 已停用');
      }
    },

    renderRecent() {
      const box = $('#recentList');
      if (!box) return;
      const list = Store.state.entries.slice()
        .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.updatedAt - a.updatedAt))
        .slice(0, 6);

      if (!list.length) {
        box.innerHTML = '<div class="home-empty">还没有稿件。<br>点「新建」或「导入 TXT」开始。</div>';
        return;
      }

      const selectedId = Store.state.ui.selectedId;
      box.innerHTML = list.map((e) => {
        const tags = Parser.splitKeywords(e.keywords).slice(0, 1);
        return '<article class="r-item' + (e.id === selectedId ? ' is-active' : '') + '" data-id="' + esc(e.id) + '">' +
          '<button class="r-star' + (e.pinned ? ' on' : '') + '" type="button" data-pin="' + esc(e.id) + '" title="' +
            (e.pinned ? '取消置顶' : '置顶') + '">' + starSvg(e.pinned) + '</button>' +
          '<div class="r-main">' +
            '<div class="r-title">' + esc(e.title || '未命名稿件') + '</div>' +
            '<div class="r-sub"><span>' + (tags.length ? esc(tags[0]) : '未设关键词') + '</span>' +
              '<span class="dot">·</span><span>' + (e.enabled ? '启用' : '已停用') + '</span></div>' +
          '</div>' +
          '<span class="r-time">' + relativeTime(e.updatedAt) + '</span>' +
        '</article>';
      }).join('');
    },

    /* ---------------- 稿件库 ---------------- */

    bindLibrary() {
      $('#libSearch').addEventListener('input', (e) => {
        this.filter = e.target.value;
        $('#globalSearch').value = e.target.value;
        this.renderLibrary();
      });

      $('#globalSearch').addEventListener('input', (e) => {
        this.filter = e.target.value;
        $('#libSearch').value = e.target.value;
        if (this.view !== 'library') this.switchView('library');
        this.renderLibrary();
      });

      $('#btnLibNew').addEventListener('click', () => this.newEntry());
      const pasteBtn = $('#btnLibPaste');
      if (pasteBtn) pasteBtn.addEventListener('click', () => this.openPaste());

      $('#docList').addEventListener('click', (e) => {
        const pin = e.target.closest('[data-pin]');
        if (pin) {
          e.stopPropagation();
          this.togglePin(pin.dataset.pin);
          return;
        }
        const doc = e.target.closest('.doc');
        if (doc) this.selectEntry(doc.dataset.id);
      });
    },

    filteredEntries() {
      const q = this.filter.trim().toLowerCase();
      const list = Store.state.entries.filter((e) => {
        if (!q) return true;
        return (e.title + ' ' + e.keywords + ' ' + e.popup + ' ' + e.prompt).toLowerCase().includes(q);
      });
      return list.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.updatedAt - a.updatedAt));
    },

    renderLibrary() {
      const listEl = $('#docList');
      if (!listEl) return;
      const scrollTop = listEl.scrollTop;
      const entries = this.filteredEntries();
      const all = Store.state.entries;
      const enabled = all.filter((e) => e.enabled).length;
      $('#libCount').textContent = all.length + ' 条 · 启用 ' + enabled + ' 条';

      if (!entries.length) {
        listEl.innerHTML = '<div class="empty">' +
          (all.length ? '没有匹配的稿件，换个关键词试试。' : '还没有稿件。点「新建」或导入 TXT 开始。') +
          '</div>';
        return;
      }

      const selectedId = Store.state.ui.selectedId;
      listEl.innerHTML = entries.map((e, i) => {
        const tags = Parser.splitKeywords(e.keywords).slice(0, 3);
        const cls = ['doc'];
        if (e.id === selectedId) cls.push('is-active');
        if (this.newIds.has(e.id)) cls.push('is-new');
        if (!e.enabled) cls.push('is-off');
        const preview = String(e.popup || e.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        return '<article class="' + cls.join(' ') + '" data-id="' + esc(e.id) + '">' +
          '<span class="doc-num">' + (i + 1) + '</span>' +
          (this.newIds.has(e.id) ? '<span class="badge-new">新建</span>' : '') +
          '<div class="doc-body">' +
            '<div class="doc-title-row">' +
              '<button class="doc-pin' + (e.pinned ? '' : ' is-off') + '" type="button" data-pin="' + esc(e.id) + '" title="' +
                (e.pinned ? '取消置顶' : '置顶') + '">' + starSvg(e.pinned) + '</button>' +
              '<div class="doc-title">' + esc(e.title || '未命名稿件') + '</div>' +
            '</div>' +
            (tags.length ? '<div class="doc-tags">' + tags.map((t) => '<span class="tag">' + esc(t) + '</span>').join('') + '</div>' : '') +
            '<div class="doc-preview">' + esc(preview || '还没有弹窗文案') + '</div>' +
          '</div>' +
        '</article>';
      }).join('');

      listEl.scrollTop = scrollTop;
      if (this._scrollActive) {
        const active = listEl.querySelector('.doc.is-active');
        if (active) active.scrollIntoView({ block: 'nearest' });
        this._scrollActive = false;
      }
    },

    /** 点击条目：若已是选中项，则自动切到下一条（循环） */
    selectEntry(id) {
      if (!Store.find(id)) return;
      if (Store.state.ui.selectedId === id) {
        this.nextEntry();
        return;
      }
      Store.state.ui.selectedId = id;
      Store.save();
      this.editorId = '';
      this._scrollActive = true;
      this.renderLibrary();
      this.renderEditor();
    },

    openEntry(id) {
      this.switchView('library');
      Store.state.ui.selectedId = id;
      Store.save();
      this.editorId = '';
      this._scrollActive = true;
      this.renderLibrary();
      this.renderEditor();
    },

    togglePin(id) {
      const entry = Store.find(id);
      if (!entry) return;
      entry.pinned = !entry.pinned;
      Store.save(true);
      this.renderLibrary();
      this.renderRecent();
    },

    /* ---------------- 新建 / 保存 / 删除 ---------------- */

    addEntry(entry) {
      Store.state.entries.unshift(entry);
      Store.state.ui.selectedId = entry.id;
      Store.touch(entry);
      Store.save(true);
      this.newIds.add(entry.id);
      this.switchView('library');
      this.editorId = '';
      this.renderHome();
      this.renderLibrary();
      this.renderEditor();

      const el = document.querySelector('.doc[data-id="' + entry.id + '"]');
      if (el) el.scrollIntoView({ block: 'nearest' });

      setTimeout(() => {
        this.newIds.delete(entry.id);
        const node = document.querySelector('.doc[data-id="' + entry.id + '"]');
        if (node) {
          node.classList.remove('is-new');
          const badge = node.querySelector('.badge-new');
          if (badge) badge.remove();
        }
      }, 2600);

      setTimeout(() => {
        const input = $('#editTitle');
        if (input) {
          input.focus();
          input.select();
        }
      }, 60);
    },

    newEntry() {
      this.addEntry(Store.newEntry({ title: '', keywords: '', popup: '', prompt: '' }));
    },

    /* ---------------- 条目编辑（只含内容字段） ---------------- */

    bindEditor() {
      const bindField = (id, key) => {
        const el = $('#' + id);
        if (!el) return;
        el.addEventListener('input', (e) => {
          const entry = Store.getSelected() || Store.getLastEdited();
          if (!entry) return;
          entry[key] = e.target.value;
          Store.touch(entry);
          Store.save();
          this.updateEditorMeta(entry);

          clearTimeout(this._listTimer);
          this._listTimer = setTimeout(() => {
            this.renderLibrary();
            this.renderRecent();
            // 提词正文被改动时，背景板同步刷新（保留到同一位置附近）
            const cur = this.currentEntry();
            if (cur && cur.id === entry.id) {
              WB.mount(entry);
              this.renderCurrent(entry);
              this.syncPreview();
            }
          }, 320);
        });
      };
      bindField('editTitle', 'title');
      bindField('editKeywords', 'keywords');
      bindField('editPopup', 'popup');
      bindField('editPrompt', 'prompt');

      const enable = $('#editEnabled');
      if (enable) {
        enable.addEventListener('change', () => {
          const entry = Store.getSelected() || Store.getLastEdited();
          if (!entry) return;
          entry.enabled = enable.checked;
          Store.touch(entry);
          Store.save();
          this.updateEditorMeta(entry);
          this.renderLibrary();
          this.renderRecent();
          this.renderCurrent(this.currentEntry());
        });
      }

      $('#btnSaveEntry').addEventListener('click', () => {
        const entry = Store.getSelected() || Store.getLastEdited();
        if (!entry) return;
        Store.touch(entry);
        Store.save(true);
        this.renderHome();
        this.renderLibrary();
        this.renderEditor();
        U.toast('已保存', 'ok');
      });

      $('#btnDeleteEntry').addEventListener('click', () => {
        const entry = Store.getSelected();
        if (!entry) return;
        if (!confirm('删除稿件「' + (entry.title || '未命名') + '」？此操作不可撤销。')) return;
        Store.remove(entry.id);
        this.newIds.delete(entry.id);
        this.editorId = '';
        WB.pause();
        this.renderHome();
        this.renderLibrary();
        this.renderEditor();
        U.toast('已删除', 'warn');
      });

      $('#btnPreviewEntry').addEventListener('click', () => {
        const entry = Store.getSelected() || Store.getLastEdited();
        if (!entry) return;
        const kw = Parser.splitKeywords(entry.keywords)[0] || '';
        this.showPopup(entry, kw);
      });
    },

    updateEditorMeta(entry) {
      const idx = Store.state.entries.indexOf(entry);
      $('#editorMeta').textContent = '第 ' + (idx + 1) + ' 条 · ' +
        (entry.enabled ? '已启用' : '已停用') + ' · 自动保存';
    },

    renderEditor() {
      let entry = Store.getSelected();
      if (!entry) entry = Store.getLastEdited();
      const form = $('#editorForm');
      const empty = $('#editorEmpty');

      if (!entry) {
        form.hidden = true;
        empty.hidden = false;
        $('#editorMeta').textContent = '未选择稿件';
        this.editorId = '';
        return;
      }

      if (Store.state.ui.selectedId !== entry.id) Store.state.ui.selectedId = entry.id;

      const changed = this.editorId !== entry.id;
      this.editorId = entry.id;
      form.hidden = false;
      empty.hidden = true;

      const fill = (sel, value) => {
        const el = $(sel);
        if (!el) return;
        if (changed || document.activeElement !== el) el.value = value;
      };
      fill('#editTitle', entry.title || '');
      fill('#editKeywords', entry.keywords || '');
      fill('#editPopup', entry.popup || '');
      fill('#editPrompt', entry.prompt || '');
      if ($('#editEnabled') && document.activeElement !== $('#editEnabled')) {
        $('#editEnabled').checked = entry.enabled !== false;
      }

      this.updateEditorMeta(entry);
      this.syncSettingsValues();
    },

    /* ---------------- 内联全局参数（即时生效，无保存按钮） ---------------- */

    bindControls() {
      const toggle = $('#btnCtlToggle');
      const body = $('#ctlBody');
      if (toggle && body) {
        toggle.addEventListener('click', () => {
          const open = body.hidden;
          body.hidden = !open;
          toggle.setAttribute('aria-expanded', String(open));
          if (open) {
            WB.measure();
            this.syncSettingsValues();
          }
        });
      }

      // 滑杆 + 数字框成对同步：拖动即写入全局参数并立即重绘
      $$('.pset-item').forEach((item) => {
        const range = item.querySelector('input[type="range"]');
        const num = item.querySelector('input[type="number"]');
        if (!range || !num) return;
        const key = range.dataset.key;
        const sliderMax = Number(range.dataset.sliderMax) || Number(range.max);
        const min = Number(range.min);
        const max = Number(num.max);
        const fixed = String(range.step).indexOf('.') > -1;

        range.addEventListener('input', () => {
          const v = Number(range.value);
          num.value = fixed ? v.toFixed(1) : v;
          this.setSetting(key, v);
          paintRange(range);
        });

        num.addEventListener('input', () => {
          const v = Number(num.value);
          if (!isFinite(v)) return;
          this.setSetting(key, v);
          range.value = Math.min(sliderMax, Math.max(min, v));
          paintRange(range);
        });

        num.addEventListener('blur', () => {
          let v = Number(num.value);
          if (!isFinite(v)) v = min;
          v = Math.min(max, Math.max(min, v));
          this.setSetting(key, v);
          num.value = fixed ? v.toFixed(1) : v;
          range.value = Math.min(sliderMax, Math.max(min, v));
          paintRange(range);
        });

        paintRange(range);
      });

      // 其它数字输入（前缀字数 / 倒计时）
      $$('.pset-flags input[type="number"]').forEach((num) => {
        const key = num.dataset.key;
        if (!key) return;
        num.addEventListener('input', () => {
          const v = Number(num.value);
          if (!isFinite(v)) return;
          this.setSetting(key, v);
        });
        num.addEventListener('blur', () => {
          let v = Number(num.value);
          if (!isFinite(v)) v = Number(num.min) || 0;
          v = Math.min(Number(num.max), Math.max(Number(num.min), v));
          num.value = v;
          this.setSetting(key, v);
        });
      });

      // 复选框 / 下拉框统一走 data-setting
      document.addEventListener('input', (e) => {
        const el = e.target;
        const key = el.dataset ? el.dataset.setting : null;
        if (!key) return;
        if (el.type === 'range' || el.type === 'number') return;
        const val = el.type === 'checkbox' ? el.checked : el.value;
        this.setSetting(key, val);
      });
    },

    setSetting(key, val) {
      const ranges = {
        speed: [1, 20], fontSize: [24, 72], lineHeight: [1.2, 2.4],
        popupFontSize: [24, 64], popupDuration: [1, 600], defaultCooldown: [0, 300],
        countdown: [0, 10], prefixMin: [2, 6]
      };
      if (ranges[key]) {
        const n = Number(val);
        const r = ranges[key];
        val = Math.min(r[1], Math.max(r[0], isFinite(n) ? n : r[0]));
      }
      Store.state.settings[key] = val;
      Store.save();
      this.onSettingChanged(key, val);
      this.syncSettingsValues();
    },

    /** 参数变化后立即作用于提词区与弹窗预览 */
    onSettingChanged(key, val) {
      switch (key) {
        case 'fontSize':
        case 'lineHeight':
          WB.applyStyle();
          if (global.Prompter) Prompter.applyStyle();
          break;
        case 'speed':
          WB.syncButtons();
          if (global.Prompter) Prompter.updateHud();
          break;
        case 'popupFontSize':
          this.applyPopupFont();
          break;
        case 'popupDuration':
        case 'defaultCooldown':
          break;
        case 'lang':
          if (global.Speech) Speech.setLang(String(val || 'zh-CN'));
          break;
        case 'asrEngine':
          this.updateDeviceHint();
          if (global.Speech && Speech.listening) Speech.restart();
          break;
        case 'alwaysOnTop':
          if (global.desktop && global.desktop.setAlwaysOnTop) {
            Promise.resolve(global.desktop.setAlwaysOnTop(!!val)).catch(() => {});
          }
          break;
        case 'deviceId':
          this.openDevice(String(val || ''));
          break;
        default:
          break;
      }
      this.updateCtlSummary();
    },

    applyPopupFont() {
      const s = Store.state.settings;
      const size = Math.max(24, Number(s.popupFontSize) || 32);
      document.documentElement.style.setProperty('--popup-font', size + 'px');
    },

    updateCtlSummary() {
      const el = $('#ctlSummary');
      if (!el) return;
      const s = Store.state.settings;
      el.textContent = '速度 ' + s.speed +
        ' · 字号 ' + s.fontSize + 'px' +
        ' · 行距 ' + Number(s.lineHeight).toFixed(1) +
        ' · 弹窗 ' + s.popupFontSize + 'px' +
        ' · 停留 ' + s.popupDuration + 's' +
        ' · 冷却 ' + s.defaultCooldown + 's';
    },

    syncSettingsValues() {
      const s = Store.state.settings;

      $$('[data-key]').forEach((el) => {
        const key = el.dataset.key;
        if (!(key in s)) return;
        if (el.type === 'range') {
          if (document.activeElement !== el) {
            const sliderMax = Number(el.dataset.sliderMax) || Number(el.max);
            el.value = Math.min(sliderMax, Math.max(Number(el.min), Number(s[key])));
          }
          paintRange(el);
        } else if (el.type === 'number') {
          if (document.activeElement !== el) {
            el.value = String(el.step && el.step.indexOf('.') > -1 ? Number(s[key]).toFixed(1) : s[key]);
          }
        }
      });

      $$('[data-setting]').forEach((el) => {
        const key = el.dataset.setting;
        if (!(key in s)) return;
        if (el.type === 'checkbox') el.checked = !!s[key];
        else if (document.activeElement !== el) el.value = s[key];
      });

      this.updateCtlSummary();
      this.applyPopupFont();
    },

    /* ---------------- 更多菜单 ---------------- */

    bindMore() {
      const btn = $('#btnSettings');
      if (btn) {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if ($('#moreMenu').hidden) this.openMore();
          else this.closeMore();
        });
      }
      $('#moreMask').addEventListener('click', () => this.closeMore());

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !$('#moreMenu').hidden) this.closeMore();
      });

      $('#btnMoreImport').addEventListener('click', () => {
        this.closeMore();
        $('#fileInput').click();
      });
      $('#btnMoreExport').addEventListener('click', () => {
        this.closeMore();
        this.exportTxt();
      });
      $('#btnMoreTemplate').addEventListener('click', () => {
        this.closeMore();
        this.downloadTemplate();
      });
      $('#btnExportJson').addEventListener('click', () => {
        this.closeMore();
        this.exportJSON();
      });
      $('#btnImportJson').addEventListener('click', () => {
        this.closeMore();
        $('#jsonInput').click();
      });

      $('#cloudSyncToggle').addEventListener('change', (e) => {
        Auth.setSyncEnabled(e.target.checked);
        this.renderCloudState(e.target.checked ? 'idle' : 'off');
        if (e.target.checked && Auth.loggedIn && !Auth.isMaster) Cloud.push(Store.state);
        else U.toast(e.target.checked ? '已开启自动上传' : '已关闭自动上传，稿件只保存在本地');
      });

      $('#btnCloudSyncNow').addEventListener('click', () => {
        if (!Auth.loggedIn) { U.toast('请先登录账号', 'warn'); return; }
        if (Auth.isMaster) { U.toast('内测账号仅本地保存，无需上传', 'warn'); return; }
        if (!Auth.syncEnabled) { U.toast('已关闭自动上传，请先打开开关', 'warn'); return; }
        this.closeMore();
        Cloud.push(Store.state).then((res) => {
          if (res.ok) U.toast('已上传到云端', 'ok');
          else U.toast(res.message || '上传失败，已保存到本地', 'warn');
        });
      });
    },

    openMore() {
      $('#moreMenu').hidden = false;
      $('#moreMask').hidden = false;
      if ($('#moreAccount')) $('#moreAccount').textContent = Auth.account || '';
      this.renderCloudState(Auth.syncEnabled ? 'idle' : 'off');
    },

    closeMore() {
      const menu = $('#moreMenu');
      const mask = $('#moreMask');
      if (menu) menu.hidden = true;
      if (mask) mask.hidden = true;
    },

    /* ---------------- 语音监听 ---------------- */

    bindListen() {
      $('#btnListenStart').addEventListener('click', () => App.startListening());
      $('#btnListenStop').addEventListener('click', () => App.stopListening());
      $('#btnListenQuick').addEventListener('click', () => App.toggleListening());

      $('#btnRefreshDevices').addEventListener('click', () => {
        this.refreshDevices().then(() => this.openDevice(Store.state.settings.deviceId));
      });

      $('#btnOpenSound').addEventListener('click', () => {
        if (global.desktop && global.desktop.openSoundSettings) {
          global.desktop.openSoundSettings();
        } else {
          U.toast('请在 Windows 设置 → 系统 → 声音 → 更多声音设置 中调整', 'warn');
        }
      });

      $('#selDevice').addEventListener('change', (e) => {
        this.setSetting('deviceId', e.target.value);
        this.updateDeviceHint();
      });

      $('#btnClearLog').addEventListener('click', () => {
        Trigger.log = [];
        Trigger.count = 0;
        this.renderLog();
        this.syncStatus();
      });

      AudioMon.onLevel = (pct, db) => this.updateLevel(pct, db);
    },

    async refreshDevices() {
      const sel = $('#selDevice');
      if (!sel) return;
      try {
        const devices = await AudioMon.refresh();
        sel.innerHTML = '';
        const def = document.createElement('option');
        def.value = '';
        def.textContent = '系统默认设备';
        sel.appendChild(def);

        devices.forEach((d, i) => {
          const opt = document.createElement('option');
          opt.value = d.deviceId;
          opt.textContent = (d.label || '麦克风 ' + (i + 1)) + (AudioMon.isVirtual(d.label) ? '（虚拟声卡）' : '');
          sel.appendChild(opt);
        });
        const wanted = Store.state.settings.deviceId || '';
        const exists = devices.some((d) => d.deviceId === wanted);
        sel.value = exists ? wanted : '';
        if (!exists && wanted) {
          Store.state.settings.deviceId = '';
          Store.save();
        }

        const defLabel = await AudioMon.detectDefault();
        this._devices = devices;
        this._defLabel = defLabel;
        const defEl = $('#defaultSource');
        if (defEl) defEl.textContent = defLabel || '未知';
        this.updateDeviceHint();
      } catch (err) {
        U.toast('读取音频设备失败：' + (err.message || err), 'error');
      }
    },

    updateDeviceHint() {
      const hint = $('#deviceHint');
      if (!hint) return;
      const devices = this._devices || [];
      const hasVirtual = devices.some((d) => AudioMon.isVirtual(d.label));
      const isLocal = Speech.pick() === global.LocalASR;
      const parts = [];

      if (isLocal) {
        parts.push('本地离线识别直接使用上面选择的设备，可放心选 CABLE Output，无需改系统默认。');
      } else {
        parts.push('网页语音识别固定使用「系统默认录音设备」，请把默认设备设为 CABLE Output。');
      }
      parts.push(hasVirtual ? '已检测到虚拟声卡。' : '未检测到虚拟声卡，若直播软件独占麦克风请参考「使用帮助」。');

      if (!isLocal) {
        const selected = devices.find((d) => d.deviceId === Store.state.settings.deviceId);
        if (selected && this._defLabel && selected.label !== this._defLabel) {
          parts.push('注意：当前检测设备与默认识别音源不同。');
        }
      }
      hint.textContent = parts.join(' ');
    },

    async openDevice(deviceId) {
      const state = $('#deviceState');
      if (!state) return;
      if (this.view !== 'listen') return;
      state.textContent = '正在打开…';
      try {
        await AudioMon.open(deviceId || undefined);
        state.textContent = '已打开';
      } catch (err) {
        state.textContent = '打开失败';
        if (err && err.name === 'NotAllowedError') {
          U.toast('麦克风权限被拒绝，请允许后重试', 'error');
        } else if (err && err.name === 'NotFoundError') {
          U.toast('找不到该录音设备，请重新选择', 'error');
        } else if (err && err.name === 'NotReadableError') {
          U.toast('设备被其它程序占用，请检查是否被独占', 'error');
        } else {
          U.toast('无法打开音频设备：' + (err && (err.message || err)), 'error');
        }
      }
    },

    updateLevel(pct, db) {
      const bar = $('#meterBar');
      const text = $('#meterText');
      const state = $('#deviceState');
      if (bar) bar.style.width = pct.toFixed(1) + '%';
      if (text) text.textContent = db <= -99 ? '-∞ dB' : Math.round(db) + ' dB';
      if (state && AudioMon.activeId) state.textContent = pct > 2 ? '有声音' : '静音 / 无信号';
    },

    updateSpeechUI(state, info) {
      const dot = $('#asrDot');
      const text = $('#asrState');
      const meta = $('#asrMeta');
      if (!dot || !text) return;

      dot.classList.remove('is-live', 'is-warn', 'is-error');
      let label = '未启动';
      let extra = '';

      if (state === 'listening') {
        dot.classList.add('is-live');
        label = '监听中';
        extra = Speech.engineName + ' · 断线自动重连';
      } else if (state === 'reconnecting') {
        dot.classList.add('is-warn');
        label = '准备中';
        extra = info.message || ('第 ' + (info.attempts || 1) + ' 次重连');
      } else if (state === 'error') {
        dot.classList.add('is-error');
        label = '异常';
        extra = info.message || '';
      }

      text.textContent = label;
      if (meta) meta.textContent = extra;
      this.syncStatus();
    },

    pushFinal(text) {
      const box = $('#transcript');
      if (!box) return;
      const empty = box.querySelector('.tr-empty');
      if (empty) empty.remove();
      const interim = box.querySelector('.tr-interim');
      if (interim) interim.remove();

      const line = document.createElement('div');
      line.className = 'tr-line';
      line.textContent = text;
      box.appendChild(line);
      while (box.children.length > 12) box.removeChild(box.firstElementChild);
      box.scrollTop = box.scrollHeight;
    },

    pushInterim(text) {
      const box = $('#transcript');
      if (!box) return;
      const empty = box.querySelector('.tr-empty');
      if (empty) empty.remove();
      let line = box.querySelector('.tr-interim');
      if (!line) {
        line = document.createElement('div');
        line.className = 'tr-line tr-interim';
        box.appendChild(line);
      }
      line.textContent = text;
      box.scrollTop = box.scrollHeight;
    },

    clearTranscript() {
      const box = $('#transcript');
      if (!box) return;
      box.innerHTML = '<div class="tr-empty">识别到的文字会实时显示在这里…</div>';
    },

    addLog(hit) {
      this.renderLog();
      this.syncStatus();
      const doc = document.querySelector('.doc[data-id="' + hit.entry.id + '"]');
      if (doc) {
        doc.classList.remove('is-hit');
        void doc.offsetWidth;
        doc.classList.add('is-hit');
      }
    },

    renderLog() {
      const box = $('#triggerLog');
      if (!box) return;
      if (!Trigger.log.length) {
        box.innerHTML = '<div class="empty">还没有触发记录。</div>';
        return;
      }
      box.innerHTML = Trigger.log.map((item) =>
        '<div class="log-item">' +
          '<time>' + U.timeText(item.time) + '</time>' +
          '<span class="k">' + esc(item.keyword) + '</span>' +
          '<b>' + esc(item.title) + '</b>' +
        '</div>'
      ).join('');
    },

    syncStatus() {
      const live = !!(global.Speech && Speech.listening);
      const dot = $('#listenQuickDot');
      if (dot) dot.classList.toggle('is-live', live);
      const btn = $('#btnListenQuick');
      if (btn) btn.classList.toggle('is-active', live);
      if (global.Prompter) Prompter.updateHud();
    },

    /* ---------------- 弹窗 ---------------- */

    bindPopups() {
      $('#popupLayer').addEventListener('click', (e) => {
        if (e.target.id === 'popupLayer') {
          $$('#popupLayer .popup').forEach((p) => p.remove());
          this._wbPaused = false;
          this._prompterPaused = false;
        }
      });
    },

    /**
     * 弹窗文案分段：【点评】【痛点】【延申】…
     * 没有段标签时整体作为一段普通文本
     */
    buildSections(text) {
      const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
      const secs = [];
      let cur = { label: '', lines: [] };

      lines.forEach((line) => {
        const m = line.match(/^\s*【([^】]{1,12})】\s*(.*)$/);
        if (m) {
          if (cur.label || cur.lines.some((l) => l.trim())) secs.push(cur);
          cur = { label: m[1], lines: m[2] && m[2].trim() ? [m[2]] : [] };
          return;
        }
        cur.lines.push(line);
      });
      if (cur.label || cur.lines.some((l) => l.trim())) secs.push(cur);
      return secs;
    },

    /** 生成弹窗内容节点（弹窗与预览卡共用） */
    ppNodes(text) {
      const frag = document.createDocumentFragment();
      const secs = this.buildSections(text);
      const labeled = secs.some((s) => s.label);

      if (!labeled) {
        const d = document.createElement('div');
        d.className = 'pp-plain';
        d.textContent = String(text || '');
        frag.appendChild(d);
        return frag;
      }

      secs.forEach((sec) => {
        const wrap = document.createElement('div');
        wrap.className = 'pp-sec';

        if (sec.label) {
          const head = document.createElement('div');
          head.className = 'pp-sec-head';
          const label = document.createElement('span');
          label.className = 'pp-label';
          label.textContent = '【' + sec.label + '】';
          head.appendChild(label);
          wrap.appendChild(head);
        }

        const body = document.createElement('div');
        body.className = 'pp-sec-body';
        sec.lines.forEach((line) => {
          if (!line.trim()) return;
          const p = document.createElement('p');
          p.textContent = line.trim();
          body.appendChild(p);
        });
        wrap.appendChild(body);
        frag.appendChild(wrap);
      });

      return frag;
    },

    /** 常驻小预览卡：跟随当前稿件与弹窗字号实时变化 */
    syncPreview() {
      const box = $('#ppPreview');
      if (!box) return;
      const entry = this.currentEntry();
      const text = (entry && String(entry.popup || '').trim()) || SAMPLE_POPUP;
      box.innerHTML = '';
      box.appendChild(this.ppNodes(text));
    },

    previewPopup() {
      const entry = this.currentEntry();
      const kw = entry ? (Parser.splitKeywords(entry.keywords)[0] || '预览') : '示例';
      if (!entry) {
        this.showPopup({ title: '弹窗样式预览', keywords: '', popup: SAMPLE_POPUP }, kw);
        return;
      }
      this.showPopup(entry, kw);
    },

    /** 语音命中后弹出：最新置顶，旧的缩小淡出；宽度 88vw、高度不超半屏 */
    showPopup(entry, keyword) {
      if (!entry) return;
      const layer = $('#popupLayer');
      if (!layer) return;

      const s = Store.state.settings;
      const duration = Math.min(600, Math.max(1, Number(s.popupDuration) || 8));

      const node = document.createElement('div');
      node.className = 'popup';

      const head = document.createElement('div');
      head.className = 'popup-head';
      const title = document.createElement('b');
      title.textContent = entry.title || '关键词命中';
      head.appendChild(title);
      const kwText = keyword || Parser.splitKeywords(entry.keywords)[0];
      if (kwText) {
        const kw = document.createElement('span');
        kw.className = 'kw';
        kw.textContent = kwText;
        head.appendChild(kw);
      }

      const close = document.createElement('button');
      close.className = 'popup-close';
      close.type = 'button';
      close.setAttribute('aria-label', '关闭');
      close.textContent = '×';

      const body = document.createElement('div');
      body.className = 'popup-body pp';
      body.appendChild(this.ppNodes(String(entry.popup || '').trim() || (entry.title || '')));

      const bar = document.createElement('div');
      bar.className = 'popup-progress';
      bar.style.animationDuration = duration + 's';

      node.append(head, close, body, bar);
      layer.insertBefore(node, layer.firstChild);
      this.restackPopups();

      // 可选：弹窗出现时暂停背景板（默认不停，背景板继续滚动）
      if (s.pauseOnPopup) {
        if (WB.playing) {
          this._wbPaused = true;
          WB.pause();
        }
        if (global.Prompter && Prompter.active && Prompter.playing) {
          this._prompterPaused = true;
          Prompter.pause();
        }
      }

      const self = this;
      let timer = setTimeout(remove, duration * 1000);

      function remove() {
        clearTimeout(timer);
        node.classList.add('is-out');
        setTimeout(() => {
          node.remove();
          self.restackPopups();
          if (!layer.children.length) {
            if (self._wbPaused) {
              self._wbPaused = false;
              WB.play();
            }
            if (self._prompterPaused) {
              self._prompterPaused = false;
              if (global.Prompter && Prompter.active) Prompter.play();
            }
          }
        }, 220);
      }

      close.addEventListener('click', remove);
      if (global.Prompter && Prompter.active) Prompter.flashListen();
    },

    /** 堆叠控制：只在第一层完全显示，最多同时存在 3 个 */
    restackPopups() {
      const layer = $('#popupLayer');
      if (!layer) return;
      while (layer.children.length > 3) layer.removeChild(layer.lastElementChild);
      Array.from(layer.children).forEach((el, i) => el.classList.toggle('is-old', i > 0));
    },

    /* ---------------- 文件导入导出 ---------------- */

    bindFiles() {
      $('#fileInput').addEventListener('change', (e) => this.handleFile(e));
      $('#jsonInput').addEventListener('change', (e) => this.handleJsonFile(e));

      $('#btnImportCancel').addEventListener('click', () => this.closeImport());
      $('#btnImportAppend').addEventListener('click', () => this.finishImport('append'));
      $('#btnImportReplace').addEventListener('click', () => this.finishImport('replace'));
      $('#btnImportTemplate').addEventListener('click', () => this.downloadTemplate());

      const pasteText = $('#pasteText');
      if (pasteText) {
        pasteText.addEventListener('input', () => this.updatePasteStat());
        pasteText.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            this.parsePaste();
          }
        });
      }

      const onPasteBtn = (sel, fn) => {
        const el = $(sel);
        if (el) el.addEventListener('click', fn);
      };
      onPasteBtn('#btnPasteClipboard', async () => {
        const text = await this.readClipboard();
        if (!text) {
          U.toast('没读到剪贴板内容，可以直接在输入框里按 Ctrl+V', 'warn');
          return;
        }
        $('#pasteText').value = text;
        this.updatePasteStat();
        $('#pasteText').focus();
      });
      onPasteBtn('#btnPasteClear', () => {
        $('#pasteText').value = '';
        this.updatePasteStat();
        $('#pasteText').focus();
      });
      onPasteBtn('#btnPasteCancel', () => { $('#pasteMask').hidden = true; });
      onPasteBtn('#btnPasteParse', () => this.parsePaste());
      const mask = $('#pasteMask');
      if (mask) {
        mask.addEventListener('click', (e) => {
          if (e.target === mask) mask.hidden = true;
        });
      }
    },

    openPaste() {
      $('#pasteText').value = '';
      this.updatePasteStat();
      $('#pasteMask').hidden = false;
      setTimeout(() => {
        try { $('#pasteText').focus(); } catch (err) { /* 忽略 */ }
      }, 60);
    },

    updatePasteStat() {
      const el = $('#pasteStat');
      if (!el) return;
      const text = $('#pasteText').value;
      const chars = text.length;
      const lines = text.trim() ? text.trim().split(/\n+/).length : 0;
      el.textContent = chars + ' 字 · ' + lines + ' 行';
    },

    async readClipboard() {
      if (global.desktop && global.desktop.readClipboard) {
        try {
          const text = await global.desktop.readClipboard();
          if (text) return text;
        } catch (err) { /* 忽略 */ }
      }
      if (navigator.clipboard && navigator.clipboard.readText) {
        try { return await navigator.clipboard.readText(); } catch (err) { return ''; }
      }
      return '';
    },

    /** 粘贴内容 → 自动分词（标题拆关键词）→ 导入预览 */
    parsePaste() {
      const text = $('#pasteText').value;
      if (!text.trim()) {
        U.toast('请先把话术粘贴到输入框', 'warn');
        return;
      }

      const result = Parser.parseFile(text);
      if (result.format === 'json') {
        if (!result.data) {
          U.toast('这份 JSON 无法识别为备份文件', 'error');
          return;
        }
        if (!confirm('粘贴的是备份 JSON，将覆盖当前全部稿件与设置，确定继续？')) return;
        Store.replace(result.data);
        $('#pasteMask').hidden = true;
        this.filter = '';
        $('#libSearch').value = '';
        $('#globalSearch').value = '';
        this.syncAll();
        U.toast('备份已恢复', 'ok');
        return;
      }

      if (!result.entries || !result.entries.length) {
        U.toast('没有识别到可用稿件，请检查内容格式', 'warn');
        return;
      }

      $('#pasteMask').hidden = true;
      this._pending = result.entries;
      this.openImportModal(result.format, result.entries);
    },

    async handleFile(e) {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;

      let text = '';
      try {
        text = await file.text();
      } catch (err) {
        U.toast('读取文件失败', 'error');
        return;
      }

      const result = Parser.parseFile(text);

      // JSON 备份走整体恢复
      if (result.format === 'json') {
        if (!confirm('检测到备份文件，将覆盖当前全部稿件与设置，确定继续？')) return;
        Store.replace(result.data);
        this.filter = '';
        $('#libSearch').value = '';
        $('#globalSearch').value = '';
        this.syncAll();
        U.toast('备份已恢复', 'ok');
        return;
      }

      if (!result.entries || !result.entries.length) {
        U.toast('没有识别到可用稿件，请检查文件内容', 'warn');
        return;
      }

      this._pending = result.entries;
      this.openImportModal(result.format, result.entries);
    },

    openImportModal(format, entries) {
      const label = format === 'export' ? '标准模板稿' : '原始话术';
      $('#importFormat').textContent = label;
      $('#importDesc').textContent = '识别到 ' + entries.length +
        ' 条稿件，弹窗文案已完整保留。关键词可在这里修改；追加导入会按标题去重。格式不理想时，可先「下载模板」，用 AI 把现有话术映射成模板格式再导入。';

      $('#importList').innerHTML = entries.map((e, i) =>
        '<div class="imp-item" data-index="' + i + '">' +
          '<div class="imp-head"><b>' + (i + 1) + '、' + esc(e.title || '未命名稿件') + '</b>' +
            (e.enabled === false ? '<em>停用</em>' : '') + '</div>' +
          '<label class="imp-kw"><span>关键词</span>' +
            '<input type="text" data-imp-keywords value="' + esc(e.keywords || '') + '"></label>' +
          (e.popup ? '<p class="imp-body">' + esc(e.popup.replace(/\s+/g, ' ').slice(0, 90)) + '</p>' : '') +
          (e.prompt ? '<p class="imp-body imp-prompt">提词正文：' + esc(e.prompt.replace(/\s+/g, ' ').slice(0, 60)) + '</p>' : '') +
        '</div>'
      ).join('');

      $('#importMask').hidden = false;
    },

    closeImport() {
      $('#importMask').hidden = true;
      this._pending = [];
    },

    finishImport(mode) {
      const inputs = $$('#importList [data-imp-keywords]');
      const entries = this._pending.map((e, i) => {
        const kw = inputs[i] ? inputs[i].value : e.keywords;
        return Store.newEntry({
          title: e.title,
          keywords: kw,
          popup: e.popup,
          prompt: e.prompt,
          enabled: e.enabled !== false
        });
      });

      let imported = [];
      if (mode === 'replace') {
        if (!confirm('覆盖导入会替换当前 ' + Store.state.entries.length + ' 条稿件，确定继续？')) return;
        Store.state.entries = entries;
        imported = entries;
      } else {
        // 追加导入：按标题去重，避免同一篇话术被导入两次
        const existing = new Set(Store.state.entries.map((e) => String(e.title || '').trim().toLowerCase()));
        entries.forEach((e) => {
          const key = String(e.title || '').trim().toLowerCase();
          if (existing.has(key)) return;
          existing.add(key);
          Store.state.entries.unshift(e);
          imported.push(e);
        });
      }

      if (!imported.length) {
        this.closeImport();
        U.toast('这些稿件都已经在库中，没有新增内容', 'warn');
        return;
      }

      Store.state.ui.selectedId = imported[0].id;
      Store.state.ui.lastEditedId = imported[0].id;
      imported.forEach((e) => this.newIds.add(e.id));
      setTimeout(() => imported.forEach((e) => this.newIds.delete(e.id)), 2600);
      Store.save(true);
      this.closeImport();

      this.filter = '';
      $('#libSearch').value = '';
      $('#globalSearch').value = '';
      this.switchView('library');
      this.editorId = '';
      this._scrollActive = true;
      this.renderAll();

      U.toast(mode === 'replace'
        ? ('已覆盖导入 ' + imported.length + ' 条')
        : ('已追加 ' + imported.length + ' 条，当前共 ' + Store.state.entries.length + ' 条'), 'ok');
    },

    async handleJsonFile(e) {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (!data || typeof data !== 'object' || (!data.entries && !data.script)) {
          throw new Error('不是本应用导出的备份文件');
        }
        if (!confirm('恢复备份将覆盖当前全部稿件与设置，确定继续？')) return;
        Store.replace(data);
        this.syncAll();
        U.toast('备份已恢复', 'ok');
      } catch (err) {
        U.toast('导入失败：' + (err.message || err), 'error');
      }
    },

    download(text, filename, mime) {
      const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    },

    /** 下载标准导入模板，用户可用 AI 把现有话术映射成同样格式 */
    downloadTemplate() {
      this.download(Parser.templateTxt(), '提词器导入模板.txt');
      U.toast('模板已下载，按格式填写后再导入', 'ok');
    },

    exportTxt() {
      if (!Store.state.entries.length) {
        U.toast('还没有稿件可导出', 'warn');
        return;
      }
      const text = Parser.exportTxt(Store.state.entries);
      this.download(text, '提词器稿件库-' + U.stamp() + '.txt');
      U.toast('已导出 TXT，可直接再次导入', 'ok');
    },

    exportJSON() {
      this.download(JSON.stringify(Store.state, null, 2),
        '提词器备份-' + U.stamp() + '.json', 'application/json');
      U.toast('已导出备份 JSON', 'ok');
    },

    /* ---------------- 全局同步 ---------------- */

    markSaved() {
      const el = document.getElementById('saveState');
      if (el) el.textContent = '已保存 ' + U.timeText();
    },

    renderAll() {
      this.renderHome();
      this.renderLibrary();
      this.renderEditor();
      this.syncSettingsValues();
      this.syncStatus();
    },

    syncAll() {
      this.renderAll();
      this.renderLog();
      if ($('#moreAccount')) $('#moreAccount').textContent = Auth.account || '';
    }
  };

  global.UI = UI;
  global.WB = WB;
})(window);
