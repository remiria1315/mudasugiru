/**
 * モード登録表
 * 新しいモードを追加するとき:
 *  1. modes/<id>.html にモード専用UIを書く（なければ html: null）
 *  2. js/modes/<id>.js に enter / exit / frame などを実装
 *  3. 下の MODES に1行追加する
 */
window.MODES = {
  muda: {
    id: 'muda',
    label: 'MUDA',
    html: 'modes/muda.html',
    module: 'js/modes/muda.js',
    buttonId: 'mode-muda',
    activeClass: 'px-3 py-1.5 rounded-full text-xs font-semibold bg-cyan-500/25 text-cyan-200 border border-cyan-500/50 transition cursor-pointer',
  },
  playground: {
    id: 'playground',
    label: 'プレイグラウンド',
    html: 'modes/playground.html',
    module: 'js/modes/playground.js',
    buttonId: 'mode-playground',
    activeClass: 'px-3 py-1.5 rounded-full text-xs font-semibold bg-cyan-500/25 text-cyan-200 border border-cyan-500/50 transition cursor-pointer',
  },
  snow: {
    id: 'snow',
    label: '雪',
    html: 'modes/snow.html',
    module: 'js/modes/snow.js',
    buttonId: 'mode-snow',
    activeClass: 'px-3 py-1.5 rounded-full text-xs font-semibold bg-sky-500/25 text-sky-200 border border-sky-400/60 transition cursor-pointer',
  },
  hourglass: {
    id: 'hourglass',
    label: '砂時計',
    html: 'modes/hourglass.html',
    module: 'js/modes/hourglass.js',
    buttonId: 'mode-hourglass',
    activeClass: 'px-3 py-1.5 rounded-full text-xs font-semibold bg-amber-500/25 text-amber-200 border border-amber-500/50 transition cursor-pointer',
  },
  pfp: {
    id: 'pfp',
    hash: 'pfp',
    label: 'PFPメーカー',
    html: 'modes/pfp.html',
    module: 'js/modes/pfp.js',
    buttonId: 'mode-pfp',
    activeClass: 'px-3 py-1.5 rounded-full text-xs font-semibold bg-fuchsia-500/25 text-fuchsia-200 border border-fuchsia-400/60 transition cursor-pointer',
  },
  keyano: {
    id: 'keyano',
    hash: 'piano',
    label: 'ピアノ',
    html: 'modes/keyano.html',
    module: 'js/modes/keyano.js',
    buttonId: 'mode-keyano',
    activeClass: 'px-3 py-1.5 rounded-full text-xs font-semibold bg-violet-500/25 text-violet-200 border border-violet-400/60 transition cursor-pointer',
  },
};

window.MODE_IDLE_BTN_CLASS =
  'px-3 py-1.5 rounded-full text-xs font-semibold text-slate-300 hover:bg-white/10 border border-transparent transition cursor-pointer';
