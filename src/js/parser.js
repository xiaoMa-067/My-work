/* 话术解析：标准 TXT 模板的导入 / 导出，完整保留弹窗文案与提词正文 */
(function (global) {
  'use strict';

  // 1、 1. 1） (1) 【1】 等编号标题
  const HEAD_NUM = /^\s*[（(【\[]?\s*(\d{1,3})\s*(?:[、.．,，:：\-—)）】\]]\s*|\s+)(.+)$/;
  // 第一条 / 第3项
  const HEAD_CN = /^\s*第\s*[一二三四五六七八九十百\d]{1,4}\s*[条个项章节]\s*[、.．,，:：\-—]?\s*(.*)$/;
  // 直播中的过渡段落，整段跳过
  const STOP_RE = /^(大话题|假装念评论|好[，,]\s*刚才我们聊到)/;
  const SEP_RE = /^[-—=－]{3,}$/;

  const NOISE = [
    '值得买吗', '可以买吗', '能买吗', '好不好', '怎么样', '咋样', '如何',
    '点评', '分析', '推荐', '介绍', '情况', '问题', '小区', '楼盘', '项目',
    '房子', '户型', '房价', '价格', '多少', '吗', '呢'
  ];
  const GENERIC = ['户型', '小区', '楼盘', '项目', '房子', '价格', '房价', '首付', '总价'];

  function matchHeading(line) {
    let m = line.match(HEAD_NUM);
    if (m) return (m[2] || '').trim();
    m = line.match(HEAD_CN);
    if (m) return (m[1] || '').trim();
    return null;
  }

  function cleanTitle(title) {
    let t = String(title || '').trim();
    t = t.replace(/^[（(【\[]?\s*\d{1,3}\s*[、.．,，:：\-—)）】\]]\s*/, '');
    t = t.replace(/^第\s*[一二三四五六七八九十百\d]{1,4}\s*[条个项章节]\s*[、.．,，:：\-—]?\s*/, '');
    return t.trim();
  }

  function splitKeywords(str) {
    return String(str || '').split(/[,，、;；|｜/／\n]+/).map((s) => s.trim()).filter(Boolean);
  }

  /** 规则剥离分词，用于没有「关键词：」行的原始话术 */
  function extractKeywords(title) {
    const t = cleanTitle(title).replace(/[【\[][^】\]]*[】\]]/g, ' ');
    const parts = t.split(/[|｜/／_，,、;；:：\s]+/).filter(Boolean);
    const out = [];

    parts.forEach((part) => {
      let cand = (part.match(/^[\u4e00-\u9fa5A-Za-z0-9]+/) || [''])[0];
      if (!cand) return;

      const digitAt = cand.search(/\d/);
      if (digitAt > 0) cand = cand.slice(0, digitAt);
      cand = cand.replace(/^\d+/, '');

      let prev = '';
      while (prev !== cand) {
        prev = cand;
        NOISE.forEach((w) => {
          if (cand.length >= w.length && cand.endsWith(w)) cand = cand.slice(0, -w.length);
        });
      }

      if (cand.length >= 2 && !GENERIC.includes(cand) && !out.includes(cand)) out.push(cand);
    });

    if (!out.length) {
      const fallback = cleanTitle(title).replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 12);
      if (fallback) out.push(fallback);
    }
    return out.slice(0, 4);
  }

  function trimBlank(lines) {
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines;
  }

  /** 同一条话术里出现重复关键词时，用更长候选 / 加序号兜底 */
  function resolveKeywordConflicts(list) {
    const seen = new Map();
    let extra = 0;
    list.forEach((entry) => {
      const keys = splitKeywords(entry.keywords);
      entry.keywords = keys.map((k) => {
        const norm = k.toLowerCase();
        if (!seen.has(norm)) {
          seen.set(norm, entry);
          return k;
        }
        const alt = cleanTitle(entry.title).replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 16);
        if (alt && alt.toLowerCase() !== norm && !seen.has(alt.toLowerCase())) {
          seen.set(alt.toLowerCase(), entry);
          return alt;
        }
        extra += 1;
        const fallback = k + extra;
        seen.set(fallback.toLowerCase(), entry);
        return fallback;
      }).join('，');
    });
  }

  /**
   * 解析一个条目块：
   * 关键词： …（紧随标题）
   * 【点评】 …（弹窗文案，保留全部换行）
   * 提词正文： …（之后到下一编号前为提词正文）
   */
  function blockToEntry(title, lines) {
    let keywords = '';
    let seenKeywords = false;
    let target = 'popup';
    let skipping = false;
    const popupLines = [];
    const promptLines = [];

    lines.forEach((raw) => {
      const line = raw.trim();

      if (!line) {
        if (skipping) {
          skipping = false; // 过渡段落在一个空行处结束
          return;
        }
        const arr = target === 'prompt' ? promptLines : popupLines;
        if (arr.length) arr.push('');
        return;
      }

      if (skipping) return;
      if (STOP_RE.test(line)) {
        skipping = true;
        return;
      }
      if (SEP_RE.test(line)) return;

      if (!seenKeywords) {
        const kw = line.match(/^关键词[：:]\s*(.*)$/);
        if (kw) {
          keywords = kw[1].trim();
          seenKeywords = true;
          return;
        }
      }

      const pm = line.match(/^提词正文[：:]\s*(.*)$/);
      if (pm) {
        target = 'prompt';
        if (pm[1].trim()) promptLines.push(pm[1].trim());
        return;
      }

      const arr = target === 'prompt' ? promptLines : popupLines;
      arr.push(raw.replace(/\s+$/, ''));
    });

    trimBlank(popupLines);
    trimBlank(promptLines);

    let enabled = true;
    let finalTitle = cleanTitle(title);
    if (/^（停用）/.test(finalTitle)) {
      enabled = false;
      finalTitle = finalTitle.replace(/^（停用）\s*/, '');
    }

    return {
      title: finalTitle,
      keywords: keywords || extractKeywords(finalTitle).join('，'),
      popup: popupLines.join('\n').trim(),
      prompt: promptLines.join('\n').trim(),
      enabled
    };
  }

  const Parser = {
    extractKeywords,
    splitKeywords,

    /** 标准模板：标题 / 关键词 / 弹窗文案 / 提词正文 */
    TEMPLATE: [
      '1、江山城129平62万咋样？',
      '关键词：江山城，江山城二期',
      '【点评】这小区位置是可以，又是东区、又是文昌小学正对面。',
      '【痛点】为啥呢？因为这个小区物业管理实在是跟不上了，二期北门人车不分流。',
      '【延申】现在买房，不要只关注这个小区新不新，还要看物业和后续流通。',
      '提词正文：',
      '今天带大家看东区三个盘，先说江山城。',
      '这个盘位置没问题，但二期北边的高层我不建议。',
      '',
      '2、鑫隆名居小区怎么样？',
      '关键词：鑫隆名居',
      '【点评】这个小区没有高层，住着不拥挤，地理位置也不错。',
      '【痛点】户型不咋样咱都不说了，物业也一般。',
      '【延申】图省钱的朋友们可以看看，但别指望升值。',
      ''
    ].join('\n'),

    /** 原文解析：按编号切条，弹窗文案完整保留 */
    parseText(text) {
      const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
      const blocks = [];
      let cur = null;

      lines.forEach((raw) => {
        const line = raw.trim();
        const heading = line ? matchHeading(line) : null;
        if (heading) {
          cur = { title: heading, lines: [] };
          blocks.push(cur);
          return;
        }
        if (cur) cur.lines.push(raw);
      });

      let list = blocks.map((b) => blockToEntry(b.title, b.lines))
        .filter((e) => e.title || e.popup || e.prompt);

      // 没有编号：整篇作为一条，首行当标题
      if (!list.length) {
        const all = lines.slice();
        const firstIdx = all.findIndex((l) => l.trim());
        if (firstIdx > -1) {
          const title = all[firstIdx].trim();
          const rest = all.slice(firstIdx + 1);
          list = [blockToEntry(title, rest)];
        }
      }

      resolveKeywordConflicts(list);
      return list;
    },

    /** 兼容旧版导出文件的分隔线格式 */
    parseExport(text) {
      const cleaned = String(text || '')
        .replace(/^提词器稿件库[\s\S]*?====\s*$/m, '')
        .replace(/\n-{4,}\s*\n/g, '\n\n');
      return this.parseText(cleaned);
    },

    /** 统一入口：返回 { format, entries?, data? } */
    parseFile(text) {
      const raw = String(text || '');
      const trimmed = raw.trim();

      if (/^[{\[]/.test(trimmed)) {
        try {
          const data = JSON.parse(trimmed);
          if (data && typeof data === 'object' && (data.entries || data.settings || data.script)) {
            return { format: 'json', data };
          }
        } catch (err) {
          // 不是 JSON，继续按文本解析
        }
      }

      if (/提词器稿件库/.test(raw) || /^关键词[：:]/m.test(raw) || /^提词正文[：:]/m.test(raw)) {
        return { format: 'export', entries: this.parseExport(raw) };
      }
      return { format: 'raw', entries: this.parseText(raw) };
    },

    templateTxt() {
      return this.TEMPLATE;
    },

    /** 导出为标准模板，含弹窗文案、提词正文与停用标注，可直接再次导入 */
    exportTxt(entries) {
      const list = entries || [];
      const blocks = list.map((entry, i) => {
        const lines = [];
        lines.push((i + 1) + '、' + (entry.enabled === false ? '（停用）' : '') + (entry.title || '未命名稿件'));
        lines.push('关键词：' + (entry.keywords || ''));
        lines.push('');

        const popup = String(entry.popup || '').trim();
        if (popup) {
          lines.push(popup);
          lines.push('');
        }

        const prompt = String(entry.prompt || '').trim();
        if (prompt) {
          lines.push('提词正文：');
          lines.push(prompt);
          lines.push('');
        }

        return lines.join('\n').trimEnd();
      });

      return blocks.join('\n\n') + '\n';
    }
  };

  global.Parser = Parser;
})(window);
