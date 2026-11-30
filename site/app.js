/* LivePrompter 官网交互 */
(function () {
  'use strict';

  var nav = document.getElementById('nav');
  var navLinks = document.getElementById('navLinks');
  var navToggle = document.getElementById('navToggle');

  /* 导航：滚动阴影 + 移动端展开 */
  function onScroll() {
    if (window.scrollY > 8) nav.classList.add('scrolled');
    else nav.classList.remove('scrolled');
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  navToggle.addEventListener('click', function () {
    var open = navLinks.classList.toggle('open');
    navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  navLinks.addEventListener('click', function (e) {
    if (e.target.tagName === 'A') {
      navLinks.classList.remove('open');
      navToggle.setAttribute('aria-expanded', 'false');
    }
  });

  /* 导航高亮：跟随视口内的区块 */
  var sections = Array.prototype.slice.call(document.querySelectorAll('main section[id]'));
  var links = Array.prototype.slice.call(navLinks.querySelectorAll('a'));
  if ('IntersectionObserver' in window) {
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var id = entry.target.id;
        links.forEach(function (a) {
          a.classList.toggle('active', a.getAttribute('href') === '#' + id);
        });
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    sections.forEach(function (s) { spy.observe(s); });
  }

  /* 入场动效 */
  var reveals = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    reveals.forEach(function (el, i) {
      el.style.transitionDelay = Math.min(i % 4, 3) * 60 + 'ms';
      io.observe(el);
    });
  } else {
    reveals.forEach(function (el) { el.classList.add('in'); });
  }

  /* Hero 演示：关键词弹窗轮播 */
  var popup = document.querySelector('[data-popup]');
  if (popup) {
    var tag = popup.querySelector('.popup-tag');
    var text = popup.querySelector('.popup-text');
    var samples = [
      { tag: '云栖里', text: '地铁三号线 800 米，南北双阳台全赠送，首付 30 万起。' },
      { tag: '地铁三号线', text: '出站步行约 800 米，双地铁换乘，通勤 20 分钟到市中心。' },
      { tag: '三十万', text: '首付 30 万起，支持公积金组合贷，可现场做月供测算。' }
    ];
    var idx = 0;
    var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function cycle() {
      popup.classList.remove('show');
      setTimeout(function () {
        var s = samples[idx % samples.length];
        tag.textContent = s.tag;
        text.textContent = s.text;
        // 重启动画
        var bar = popup.querySelector('.popup-progress');
        bar.style.animation = 'none';
        void bar.offsetWidth;
        bar.style.animation = '';
        popup.classList.add('show');
        idx++;
      }, 380);
    }

    if (reduce) {
      popup.classList.add('show');
    } else {
      setTimeout(function () {
        cycle();
        setInterval(cycle, 4400);
      }, 900);
    }
  }

  /* 复制命令 */
  Array.prototype.forEach.call(document.querySelectorAll('[data-copy]'), function (btn) {
    btn.addEventListener('click', function () {
      var raw = btn.getAttribute('data-copy').replace(/&#10;/g, '\n');
      var done = function () {
        var old = btn.textContent;
        btn.textContent = '已复制';
        btn.classList.add('done');
        setTimeout(function () {
          btn.textContent = old;
          btn.classList.remove('done');
        }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(raw).then(done, function () {});
      } else {
        var ta = document.createElement('textarea');
        ta.value = raw;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done(); } catch (e) {}
        document.body.removeChild(ta);
      }
    });
  });
})();
