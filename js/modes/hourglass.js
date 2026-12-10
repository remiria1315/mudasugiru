/**
 * Mode: hourglass
 * 砂時計モード
 * window.Sim 経由で共有状態にアクセスする。
 */
(function () {
  'use strict';

  window.ModeHandlers = window.ModeHandlers || {};

function stepPracticalHourglass(dSec) {
        const S = window.Sim;

        if (!S.isDragging && !S.planarMode) {
          const diff = S.targetTheta - S.theta;
          S.omega = S.omega * 0.80 + diff * 0.14;
          S.theta += S.omega;
        } else if (S.planarMode) {
          S.theta = 0;
          S.omega = 0;
        }

        const duration = Math.max(5, S.hourglassDurationSec);
        const upSign = Math.cos(S.theta) >= 0 ? 1 : -1;
        let remainingTop = 0;
        for (let i = 0; i < S.activeGrainCount; i++) {
          if (S.py[i] * upSign < -8) remainingTop++;
        }
        if (remainingTop > 0 && S.hourglassElapsedSec < duration) {
          S.hourglassElapsedSec = Math.min(duration, S.hourglassElapsedSec + dSec);
        }

        const progress = Math.max(0, Math.min(1, S.hourglassElapsedSec / duration));
        const total = Math.max(1, S.activeGrainCount);
        const transferredCount = Math.floor(progress * total);
        const streamCount = (progress > 0 && progress < 1)
          ? Math.min(total - transferredCount, Math.max(6, Math.round(S.neckHalfW * 2.5)))
          : 0;
        const streamStart = transferredCount;
        const streamEnd = Math.min(total, transferredCount + streamCount);

        // 決定論的な疑似乱数で点線の縞模様（モアレ）を防ぐ
        const hash01 = (n) => {
          const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
          return x - Math.floor(x);
        };

        const topMinY = -S.HALF_H + 14;
        const topMaxY = -18;
        const botFloorY = S.HALF_H - 4;
        const moundMaxHeight = Math.min(235, (S.HALF_H - 28) * Math.pow(progress, 0.72));
        const moundBaseHalfW = Math.min(S.BULB_R - 4, 28 + moundMaxHeight * 0.96);

        for (let i = 0; i < total; i++) {
          if (i < streamStart) {
            // 下部：底面（botFloorY）を基準に中央が高く両端へ広がる砂山を底から積み上げる
            const r1 = hash01(i * 3 + 1);
            const r2 = hash01(i * 3 + 2);
            const sign = (i & 1) === 0 ? 1 : -1;
            const u = Math.pow(r1, 0.72);
            const xLocal = sign * u * moundBaseHalfW;
            const moundTopY = botFloorY - moundMaxHeight * Math.max(0, 1 - u * 0.94);
            // r2 = 0 で底面（botFloorY）、r2 = 1 で砂山表面（moundTopY）へ積み上げる
            const yLocal = botFloorY - Math.pow(r2, 0.65) * Math.max(0, botFloorY - moundTopY);
            const prof = S.getWallProfile(yLocal);
            const safeMaxX = Math.max(0.5, prof.r - 2);
            S.px[i] = Math.max(-safeMaxX, Math.min(safeMaxX, xLocal));
            S.py[i] = yLocal * upSign;
          } else if (i < streamEnd) {
            // くびれから下部砂山の頂点へつながる細い流れ
            const sFrac = (i - streamStart) / Math.max(1, streamCount);
            const yStart = -14;
            const yEnd = Math.max(12, botFloorY - moundMaxHeight);
            const yLocal = yStart + sFrac * (yEnd - yStart);
            const spread = Math.max(0.4, S.neckHalfW * 0.35) * (0.35 + hash01(i * 5 + 3) * 0.85);
            const xLocal = (hash01(i * 7 + 4) - 0.5) * 2 * spread;
            S.px[i] = xLocal;
            S.py[i] = yLocal * upSign;
          } else {
            // 上部：くびれ直前（topMaxY）から詰まり、上部表面（currentSurfaceY）が下がっていくように配置
            const remIdx = i - streamEnd;
            const remTotal = Math.max(1, total - streamEnd);
            const remRatio = Math.max(0, Math.min(1, remTotal / total));
            const currentSurfaceY = topMaxY - remRatio * Math.max(12, topMaxY - topMinY);
            const vFrac = hash01(remIdx * 11 + 5);
            const yLocal = topMaxY - Math.pow(vFrac, 0.72) * Math.max(4, topMaxY - currentSurfaceY);
            const prof = S.getWallProfile(yLocal);
            const maxW = Math.max(0.8, prof.r - 2);
            const uX = Math.pow(hash01(remIdx * 13 + 6), 0.85);
            const xLocal = ((remIdx & 1) === 0 ? 1 : -1) * uX * maxW;
            S.px[i] = xLocal;
            S.py[i] = yLocal * upSign;
          }
          S.vx[i] = 0;
          S.vy[i] = 0;
        }
        S.settledCount = transferredCount;
        S.syncHourglassDurationUI();
      
      }

  window.ModeHandlers['hourglass'] = {
    id: 'hourglass',
    stepPracticalHourglass: stepPracticalHourglass,
    enter(ctx) {},
    exit(ctx) {},
    frame(ctx, now) {},
  };
})();
