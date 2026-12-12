// モードごとの設定を管理する共通API（保存先は localStorage）
// 使い方:
//   ModeSettings.register('snow', [{ key: 'wind', default: 0.2, get: () => snowWind, set: v => { snowWind = v; } }]);
//   ModeSettings.get('snow', 'wind')  /  ModeSettings.set('snow', 'wind', 0.5)
//   ModeSettings.apply('snow')  … そのモードを開いたときに保存値を適用
//   ModeSettings.persist('snow') … 現在の値を保存
(function () {
  const STORE_KEY = 'mudasugiru.modeSettings.v1';
  const defs = {}; // modeId -> { key: def }

  function read() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  let saved = read();

  function write() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)); } catch (e) { /* 保存できない環境では無視 */ }
  }

  function register(modeId, list) {
    defs[modeId] = defs[modeId] || {};
    list.forEach(d => { defs[modeId][d.key] = d; });
  }

  function list(modeId) {
    return Object.values(defs[modeId] || {});
  }

  function get(modeId, key) {
    const d = defs[modeId] && defs[modeId][key];
    return d ? d.get() : undefined;
  }

  function set(modeId, key, value) {
    const d = defs[modeId] && defs[modeId][key];
    if (!d) return;
    d.set(value);
    persist(modeId);
  }

  function persist(modeId) {
    if (!defs[modeId]) return;
    const out = {};
    list(modeId).forEach(d => {
      try { out[d.key] = d.get(); } catch (e) { /* 取得できない項目は保存しない */ }
    });
    saved[modeId] = out;
    write();
  }

  function apply(modeId) {
    const s = saved[modeId];
    if (!s) return;
    list(modeId).forEach(d => {
      if (Object.prototype.hasOwnProperty.call(s, d.key)) {
        try {
          d.set(s[d.key]);
          // 対応するスライダーがあれば表示を合わせる（input を送ると既存の表示更新も走る）
          const el = d.el && document.getElementById(d.el);
          if (el) { el.value = s[d.key]; el.dispatchEvent(new Event('input')); }
        } catch (e) { console.warn('setting apply failed:', modeId, d.key, e); }
      }
    });
  }

  window.ModeSettings = { register, list, get, set, persist, apply };
})();
