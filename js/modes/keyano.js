/**
 * Mode: playground
 * registry の MODES.playground から読み込まれる想定の拡張ポイント。
 * 現状ロジックは js/app.js に集約。段階的にここへ移す。
 */
window.ModeHandlers = window.ModeHandlers || {};
window.ModeHandlers['playground'] = {
  id: 'playground',
  enter(ctx) { /* app.js setMode が本体 */ },
  exit(ctx) {},
  frame(ctx, now) {},
};
