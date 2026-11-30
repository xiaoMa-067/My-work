/* 通用工具 */
(function (global) {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function uid() {
    return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function debounce(fn, wait) {
    let timer = 0;
    return function () {
      const args = arguments;
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  function timeText(ts) {
    const d = new Date(ts || Date.now());
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function stamp() {
    const d = new Date();
    return (
      d.getFullYear() +
      pad2(d.getMonth() + 1) +
      pad2(d.getDate()) +
      '-' +
      pad2(d.getHours()) +
      pad2(d.getMinutes())
    );
  }

  /** 轻量提示条 */
  function toast(msg, type) {
    const box = document.getElementById('toasts');
    if (!box) return;
    const node = document.createElement('div');
    node.className = 'toast' + (type ? ' toast-' + type : '');
    node.textContent = msg;
    box.appendChild(node);
    setTimeout(() => {
      node.classList.add('is-out');
      setTimeout(() => node.remove(), 240);
    }, 3200);
  }

  global.U = {
    $, $$, uid, debounce, clamp, toast, timeText, stamp, pad2
  };
})(window);
