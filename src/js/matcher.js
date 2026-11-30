/* 关键词匹配：原文 + 拼音（无声调）同音 / 近音 + 前缀触发 + 冷却 */
(function (global) {
  'use strict';

  const Matcher = {
    /** 只保留汉字、字母、数字，去掉标点与空白，便于包含判断 */
    normalize(text) {
      return String(text || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
    },

    keywordsOf(entry) {
      return global.Parser ? Parser.splitKeywords(entry && entry.keywords) : [];
    },

    /** 为词条预计算拼音与前缀拼音，缓存到条目上，避免每次识别重复转换 */
    profile(entry, prefixMin, prefixMatch) {
      const key = (entry.keywords || '') + '|' + prefixMin + '|' + (prefixMatch ? 1 : 0);
      if (entry._kwProfile && entry._kwProfile.key === key) return entry._kwProfile.list;

      const list = this.keywordsOf(entry).map((kw) => {
        const raw = this.normalize(kw);
        const py = global.Pinyin ? Pinyin.plain(kw) : '';
        const zhCount = (kw.match(/[\u4e00-\u9fa5]/g) || []).length;
        const prefixPy = prefixMatch && zhCount >= prefixMin && global.Pinyin
          ? Pinyin.prefix(kw, prefixMin)
          : '';
        return { kw, raw, py, prefixPy };
      }).filter((k) => k.raw.length >= 2);

      entry._kwProfile = { key, list };
      return list;
    },

    cooldownOf(entry) {
      const s = global.Store ? Store.state.settings : {};
      const v = Number(s.defaultCooldown);
      return Number.isFinite(v) ? Math.max(0, v) : 8;
    },

    /** 返回命中的 [{ entry, keyword }]；多个条目共享前缀时全部返回 */
    test(text) {
      if (!global.Store) return [];
      const s = Store.state.settings;
      const norm = this.normalize(text);
      if (!norm) return [];

      const py = global.Pinyin ? Pinyin.plain(text) : '';
      const prefixMin = Math.max(2, Math.min(6, Number(s.prefixMin) || 3));
      const prefixMatch = s.prefixMatch !== false;
      const hits = [];

      Store.state.entries.forEach((entry) => {
        if (!entry.enabled) return;

        const keys = this.profile(entry, prefixMin, prefixMatch);
        for (const k of keys) {
          // 1) 原文包含；2) 无声调拼音包含（同音 / 近音）；3) 前 N 个汉字触发
          const rawHit = norm.indexOf(k.raw) > -1;
          const pyHit = !!(py && k.py && py.indexOf(k.py) > -1);
          const prefixHit = !!(prefixMatch && py && k.prefixPy && py.indexOf(k.prefixPy) > -1);

          if (!rawHit && !pyHit && !prefixHit) continue;

          hits.push({ entry, keyword: k.kw });
          break;
        }
      });

      return hits;
    }
  };

  const Trigger = {
    log: [],
    count: 0,
    cooldownUntil: Object.create(null),
    lastHitText: Object.create(null),
    finalBuf: '',
    onHit: null,

    reset() {
      this.count = 0;
      this.finalBuf = '';
      this.lastHitText = Object.create(null);
    },

    resetCooldown() {
      this.cooldownUntil = Object.create(null);
      this.lastHitText = Object.create(null);
    },

    feed(interim, final) {
      if (final) this.finalBuf = (this.finalBuf + ' ' + final).slice(-200);
      const text = String((interim || '') + ' ' + this.finalBuf).trim();
      if (!text) return;

      const now = Date.now();
      const hits = Matcher.test(text);

      hits.forEach((hit) => {
        const id = hit.entry.id;
        if ((this.cooldownUntil[id] || 0) > now) return;

        const norm = Matcher.normalize(text);
        // 同一段识别文本只触发一次，避免临时结果在 0 冷却下刷屏
        if (this.lastHitText[id] === norm) return;

        const cd = Matcher.cooldownOf(hit.entry);
        this.cooldownUntil[id] = now + cd * 1000;
        this.lastHitText[id] = norm;
        this.count += 1;

        this.log.unshift({
          time: now,
          keyword: hit.keyword,
          title: hit.entry.title || '未命名稿件',
          entry: hit.entry
        });
        if (this.log.length > 40) this.log.pop();

        if (this.onHit) {
          try { this.onHit(hit); } catch (err) { console.error(err); }
        }
      });
    }
  };

  global.Matcher = Matcher;
  global.Trigger = Trigger;
})(window);
