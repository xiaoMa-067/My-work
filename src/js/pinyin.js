/* 拼音工具：汉字转无声调拼音，用于同音 / 近音匹配 */
(function (global) {
  'use strict';

  const lib = global.pinyinPro;

  function syllables(text) {
    if (!lib) return [];
    try {
      const arr = lib.pinyin(String(text || ''), {
        toneType: 'none',
        type: 'array',
        nonZh: 'consecutive'
      });
      return (arr || []).map((s) => String(s).toLowerCase().replace(/[^a-z]/g, ''));
    } catch (err) {
      return [];
    }
  }

  function plain(text) {
    return syllables(text).join('');
  }

  function prefix(text, n) {
    return syllables(text).slice(0, Math.max(1, n)).join('');
  }

  global.Pinyin = {
    available: !!lib,
    syllables,
    plain,
    prefix
  };
})(window);
