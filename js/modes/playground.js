/**
 * Mode: playground
 * プレイグラウンド: ツール操作
 * window.Sim 経由で共有状態にアクセスする。
 */
(function () {
  'use strict';

  window.ModeHandlers = window.ModeHandlers || {};

function applyPlaygroundTool() {
        const S = window.Sim;

        if (!S.isPgPointerDown || S.simMode === 'hourglass' || S.simMode === 'muda') return;
        if (S.pgTool === 'pour') {
          S.spawnSandAt(S.pgPointerX, S.pgPointerY, S.pgBrushRadius);
          S.playModeInteractionSound(S.simMode === 'snow' ? 760 : 580, 0.05);
        } else if (S.pgTool === 'wall') {
          S.drawPgBrush(S.pgWallGrid, S.pgPointerX, S.pgPointerY, S.pgBrushRadius * 0.6, 1);
          S.wakeInRadius(S.pgPointerX, S.pgPointerY, S.pgBrushRadius * 0.8);
          S.playModeInteractionSound(320, 0.06);
        } else if (S.pgTool === 'erase') {
          S.drawPgBrush(S.pgWallGrid, S.pgPointerX, S.pgPointerY, S.pgBrushRadius, 0);
          S.wakeInRadius(S.pgPointerX, S.pgPointerY, S.pgBrushRadius + 8);
          S.playModeInteractionSound(440, 0.05);
        } else if (S.pgTool === 'hand') {
          const r = S.pgBrushRadius + 4;
          const rSq = r * r;
          const moveX = S.pgPointerX - S.pgPrevX;
          const moveY = S.pgPointerY - S.pgPrevY;
          const moveLen = Math.hypot(moveX, moveY);
          S.wakeInRadius(S.pgPointerX, S.pgPointerY, r);
          for (let i = 0; i < S.activeGrainCount; i++) {
            const dx = S.px[i] - S.pgPointerX;
            const dy = S.py[i] - S.pgPointerY;
            const d2 = dx * dx + dy * dy;
            if (d2 < rSq && d2 > 0.0001) {
              const dist = Math.sqrt(d2);
              const falloff = 1 - dist / r;
              S.px[i] += moveX * 0.6 * falloff + (dx / dist) * 0.7 * falloff;
              S.py[i] += moveY * 0.6 * falloff + (dy / dist) * 0.7 * falloff;
              S.vx[i] += moveX * 0.25 * falloff;
              S.vy[i] += moveY * 0.25 * falloff;
            }
          }
          if (moveLen > 0.5) S.playModeInteractionSound(500, 0.05);
          S.pgPrevX = S.pgPointerX;
          S.pgPrevY = S.pgPointerY;
        } else if (S.pgTool === 'stir') {
          S.wakeInRadius(S.pgPointerX, S.pgPointerY, S.pgBrushRadius + 16);
          const rSq = (S.pgBrushRadius + 14) * (S.pgBrushRadius + 14);
          for (let i = 0; i < S.activeGrainCount; i++) {
            const dx = S.px[i] - S.pgPointerX;
            const dy = S.py[i] - S.pgPointerY;
            const d2 = dx * dx + dy * dy;
            if (d2 < rSq && d2 > 0.01) {
              const dist = Math.sqrt(d2);
              const force = (1 - dist / (S.pgBrushRadius + 14)) * 2.8;
              S.vx[i] += (dx / dist) * force;
              S.vy[i] += (dy / dist) * force - 0.8;
            }
          }
          S.playModeInteractionSound(660, 0.05);
        }
      
      }

  window.ModeHandlers['playground'] = {
    id: 'playground',
    applyPlaygroundTool: applyPlaygroundTool,
    enter(ctx) {},
    exit(ctx) {},
    frame(ctx, now) {},
  };
})();
