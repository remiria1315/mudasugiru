/**
 * Mode: muda
 * MUDA 粒子モード
 * window.Sim 経由で共有状態にアクセスする。
 */
(function () {
  'use strict';

  window.ModeHandlers = window.ModeHandlers || {};

function mudaRgbToHsv(r, g, b) {
        const S = window.Sim;

        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const d = max - min;
        const s = max === 0 ? 0 : d / max;
        let h;
        if (max === min) {
          h = 0;
        } else {
          if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
          else if (max === g) h = (b - r) / d + 2;
          else h = (r - g) / d + 4;
          h /= 6;
        }
        return { h: h * 360, s: s * 100, v: max * 100 };
      
      }
function mudaHsvNow() {
        const S = window.Sim;

        return S.isLightTheme ? mudaRgbToHsv(136, 136, 250) : mudaRgbToHsv(250, 136, 136);
      
      }
function mudaApplyColor(p, hsv) {
        const S = window.Sim;

        p.baseH = (hsv.h + (Math.random() * 20 - 10) + 360) % 360;
        p.baseS = Math.min(100, Math.max(0, hsv.s + (Math.random() * 20 - 10)));
        p.baseV = Math.min(100, Math.max(0, hsv.v + (Math.random() * 10 - 5)));
      
      }
function mudaInit() {
        const S = window.Sim;

        const rect = S.canvasWrap.getBoundingClientRect();
        S.mudaW = rect.width;
        S.mudaH = rect.height;
        const hsv = mudaHsvNow();
        S.mudaRecolorTheme = S.isLightTheme;
        S.mudaP = [];
        for (let i = 0; i < S.MUDA.count; i++) {
          const p = {
            x: Math.random() * S.mudaW,
            y: Math.random() * S.mudaH,
            vx: (Math.random() - 0.5) * 30,
            vy: (Math.random() - 0.5) * 30
          };
          mudaApplyColor(p, hsv);
          S.mudaP.push(p);
        }
        S.mudaE = [];
        for (let i = 0; i < S.mudaP.length - 1; i += 2) {
          S.mudaE.push({ a: S.mudaP[i], b: S.mudaP[i + 1] });
        }
        S.activeGrainCount = S.mudaP.length;
        S.updateCountUI();
        if (window.SimGPU) window.SimGPU.markMudaDirty();
      
      }
const MUDA_GLOW_CACHE = new Map();
function mudaGlowSprite(h, s, l, radius) {
  // 色・半径を粗く量子化してスプライトを使い回す（毎フレーム生成しない）
  const hh = Math.round(h / 8) * 8, ss = Math.round(s / 10) * 10, ll = Math.round(l / 8) * 8;
  const rr = Math.max(4, Math.round(radius / 3) * 3);
  const key = hh + '|' + ss + '|' + ll + '|' + rr;
  let c = MUDA_GLOW_CACHE.get(key);
  if (c) return c;
  if (MUDA_GLOW_CACHE.size > 1500) MUDA_GLOW_CACHE.clear();
  radius = rr;
  const size = Math.max(2, radius * 2);
  c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(radius, radius, 0, radius, radius, radius);
  grd.addColorStop(0, `hsla(${hh}, ${ss}%, ${ll}%, 0.16)`);
  grd.addColorStop(0.5, `hsla(${hh}, ${ss}%, ${ll}%, 0.04)`);
  grd.addColorStop(1, `hsla(${hh}, ${ss}%, ${ll}%, 0)`);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  MUDA_GLOW_CACHE.set(key, c);
  return c;
}

function mudaPlayBounce(speed) {
        const S = window.Sim;

        if (!S.MUDA.audio && !S.soundEnabled) return;
        S.ensureAudioReady();
        if (!S.audioCtx) return;
        const now = performance.now();
        if (now - S.mudaLastSound < 20) return;
        while (S.mudaSoundHistory.length > 0 && S.mudaSoundHistory[0] <= now - 1000) {
          S.mudaSoundHistory.shift();
        }
        if (S.mudaSoundHistory.length >= 1500) return;
        try {
          const osc = S.audioCtx.createOscillator();
          const gain = S.audioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(800 + Math.random() * 600, S.audioCtx.currentTime);
          const vol = Math.min(0.28, Math.max(0.04, speed / 1400));
          gain.gain.setValueAtTime(vol, S.audioCtx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.0001, S.audioCtx.currentTime + 0.08);
          osc.connect(gain);
          gain.connect(S.audioCtx.destination);
          osc.start();
          osc.stop(S.audioCtx.currentTime + 0.08);
          S.mudaSoundHistory.push(now);
          S.mudaLastSound = now;
        } catch (_) {}
      
      }

function mudaGyroAccel(S, dt) {
        if (!S || !S.gyroEnabled || S.gyroSensorMode === 'none') return { x: 0, y: 0 };
        let ax = (S.gyroAccelX || 0) * 0.55;
        let ay = (S.gyroAccelY || 0) * 0.55;
        if (S.gyroSensorMode === 'orientation' || S.gyroSensorMode === 'both') {
          const th = S.targetTheta || 0;
          ax += Math.sin(th) * 0.35;
          ay += Math.cos(th) * 0.12;
        }
        if (S.planarMode) {
          ax *= 1.4;
          ay *= 1.4;
        }
        return { x: ax, y: ay };
      }

function mudaFrame(now) {
        const S = window.Sim;

        const t = now || performance.now();
        if (!S.mudaLastTime) S.mudaLastTime = t;
        const dt = Math.min((t - S.mudaLastTime) / 1000, 0.064);
        S.mudaLastTime = t;
        S.mudaFrames++;

        if (S.mudaFrames % 60 === 0 || S.mudaRecolorTheme !== S.isLightTheme) {
          const hsv = mudaHsvNow();
          for (let i = 0; i < S.mudaP.length; i++) mudaApplyColor(S.mudaP[i], hsv);
          S.mudaRecolorTheme = S.isLightTheme;
        }

        const r = Math.min(window.devicePixelRatio || 1, 2);
        S.ctx.setTransform(r, 0, 0, r, 0, 0);
        S.ctx.clearRect(0, 0, S.mudaW, S.mudaH);

        const drag = Math.pow(S.mudaSpace ? 0.9 : S.MUDA.drag, dt * 60);
        const strong = S.mudaCtrl || S.mudaSpace;
        const forceBase = strong ? S.MUDA.force * 4 : S.MUDA.force;
        const currentForce = (S.mudaShift ? -forceBase : forceBase) * dt;
        const pLen = S.mudaP.length;
        const baseR = S.MUDA.size;
        const useGpu = S.renderBackend === 'gpu' && window.SimGPU && window.SimGPU.enabled;
        const gAcc = mudaGyroAccel(S, dt);

        let totalSpeed = 0;

        if (useGpu && window.SimGPU.physicsEnabled) {
          // ---- GPU 物理 + 描画 ----
          const layer = window.SimGPU.renderMuda(S.mudaP, baseR, S.isLightTheme, {
            dt,
            drag,
            mouseX: S.mudaPtr.x,
            mouseY: S.mudaPtr.y,
            mouseDown: S.mudaDown,
            force: currentForce,
            gx: gAcc.x,
            gy: gAcc.y,
            swirl: S.MUDA.swirl,
            glow: S.MUDA.glow,
            radius: 180,
          });
          if (layer) {
            S.ctx.setTransform(1, 0, 0, 1, 0, 0);
            S.ctx.clearRect(0, 0, S.canvas.width, S.canvas.height);
            S.ctx.drawImage(layer, 0, 0, S.canvas.width, S.canvas.height);
            S.ctx.setTransform(r, 0, 0, r, 0, 0);
          }
          // コリジョンは CPU（GPU更新後の位置に対して）
          if (S.MUDA.collision && pLen > 1) {
            mudaResolveCollision(pLen, baseR);
          }
          for (let i = 0; i < pLen; i++) {
            totalSpeed += Math.hypot(S.mudaP[i].vx, S.mudaP[i].vy) * 60;
          }
        } else {
          // ---- CPU 物理 ----
          for (let i = 0; i < pLen; i++) {
            const p = S.mudaP[i];
            const dx = S.mudaPtr.x - p.x, dy = S.mudaPtr.y - p.y;
            if (S.mudaDown && Math.abs(dx) < 180 && Math.abs(dy) < 180) {
              const d = Math.hypot(dx, dy);
              if (d < 180 && d > 0) {
                p.vx += (dx / d) * currentForce * 100;
                p.vy += (dy / d) * currentForce * 100;
                p.vx += (-dy / d) * currentForce * S.MUDA.swirl * 100;
                p.vy += (dx / d) * currentForce * S.MUDA.swirl * 100;
              }
            }
            // ジャイロ重力
            p.vx += gAcc.x * dt * 60;
            p.vy += gAcc.y * dt * 60;
            p.vx *= drag;
            p.vy *= drag;
            p.x += p.vx * dt * 60;
            p.y += p.vy * dt * 60;
            let hit = false;
            const curSpeed = Math.hypot(p.vx, p.vy) * 60;
            if (p.x < 0) { p.x = 0; p.vx *= -1; hit = true; }
            if (p.x > S.mudaW) { p.x = S.mudaW; p.vx *= -1; hit = true; }
            if (p.y < 0) { p.y = 0; p.vy *= -1; hit = true; }
            if (p.y > S.mudaH) { p.y = S.mudaH; p.vy *= -1; hit = true; }
            if (hit && curSpeed > 30) mudaPlayBounce(curSpeed);
            totalSpeed += curSpeed;
          }
          if (S.MUDA.collision && pLen > 1) {
            mudaResolveCollision(pLen, baseR);
          }
          // CPU 描画（グローは shadowBlur ではなく事前生成のスプライトを合成して軽くする）
          const glowR = S.MUDA.glow;
          for (let i = 0; i < pLen; i++) {
            const p = S.mudaP[i];
            const curSpeed = Math.hypot(p.vx, p.vy) * 60;
            const currentH = (p.baseH + curSpeed / 16) % 360;
            const currentS = Math.min(100, p.baseS + curSpeed / 64);
            const currentV = Math.min(100, p.baseV + curSpeed / 128);
            const currentR = Math.max(0.1, baseR + curSpeed / 512);
            const l = ((200 - currentS) * currentV) / 100;
            const hslS = l === 0 || l === 200 ? 0 : (currentS * currentV) / (l <= 100 ? l : 200 - l);
            const hslL = Math.min(100, l / 2 + (S.isLightTheme ? 0 : 10));
            const colorStr = `hsl(${currentH}, ${hslS}%, ${hslL}%)`;
            if (glowR > 0) {
              const sprite = mudaGlowSprite(currentH, hslS, hslL, currentR + glowR);
              const half = sprite.width / 2;
              S.ctx.drawImage(sprite, p.x - half, p.y - half);
            }
            S.ctx.fillStyle = colorStr;
            S.ctx.beginPath();
            S.ctx.arc(p.x, p.y, currentR, 0, 6.283);
            S.ctx.fill();
          }
        }

        if (S.MUDA.drawLines) {
          const maxDist = S.MUDA.maxDist;
          const minW = S.MUDA.minWidth;
          const maxW = S.MUDA.maxWidth;
          const widthRange = maxW - minW;
          for (let i = 0; i < S.mudaE.length; i++) {
            const e = S.mudaE[i];
            const ldx = e.a.x - e.b.x, ldy = e.a.y - e.b.y;
            const distSq = ldx * ldx + ldy * ldy;
            if (distSq < maxDist * maxDist) {
              const d = Math.sqrt(distSq);
              const ratio = 1 - d / maxDist;
              const hue = (1 - ratio) * 240;
              const lw = minW + ratio * widthRange;
              if (S.MUDA.glow > 0) {
                S.ctx.strokeStyle = `hsla(${hue}, 90%, 62%, ${ratio * 0.05})`;
                S.ctx.lineWidth = lw + S.MUDA.glow * 0.3;
                S.ctx.beginPath();
                S.ctx.moveTo(e.a.x, e.a.y);
                S.ctx.lineTo(e.b.x, e.b.y);
                S.ctx.stroke();
              }
              S.ctx.strokeStyle = `hsla(${hue}, 90%, 62%, ${ratio * (S.isLightTheme ? 0.6 : 0.95)})`;
              S.ctx.lineWidth = lw;
              S.ctx.beginPath();
              S.ctx.moveTo(e.a.x, e.a.y);
              S.ctx.lineTo(e.b.x, e.b.y);
              S.ctx.stroke();
            }
          }
        }
        S.ctx.shadowBlur = 0;

        if (S.mudaDebugOn) {
          document.getElementById('m-dbg-fps').textContent = document.getElementById('stat-fps').textContent;
          document.getElementById('m-dbg-count').textContent = pLen;
          document.getElementById('m-dbg-speed').textContent = (pLen > 0 ? totalSpeed / pLen : 0).toFixed(1);
        }
      
      }
function mudaResolveCollision(pLen, baseR) {
        const S = window.Sim;

        const cell = Math.max(4, baseR * 2.4);
        const cols = Math.max(1, Math.ceil(S.mudaW / cell));
        const rows = Math.max(1, Math.ceil(S.mudaH / cell));
        const head = new Int32Array(cols * rows);
        head.fill(-1);
        const next = new Int32Array(pLen);
        for (let i = 0; i < pLen; i++) {
          const p = S.mudaP[i];
          let cx = (p.x / cell) | 0;
          let cy = (p.y / cell) | 0;
          if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
          if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
          const id = cy * cols + cx;
          next[i] = head[id];
          head[id] = i;
        }
        const minDist = Math.max(1.5, baseR * 2.0);
        const minDistSq = minDist * minDist;
        let bounceHits = 0;
        // 粒子が一か所に集まると1セルに全粒子が入り O(n²) になって極端に重くなるため、
        // 1粒子あたりの比較回数に上限を設ける（集まった粒子同士の重なりは次フレーム以降に解消される）
        const MAX_NEIGH = 40;
        for (let i = 0; i < pLen; i++) {
          const a = S.mudaP[i];
          let cx = (a.x / cell) | 0;
          let cy = (a.y / cell) | 0;
          if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
          if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
          let checks = 0;
          for (let oy = -1; oy <= 1; oy++) {
            const ny = cy + oy;
            if (ny < 0 || ny >= rows) continue;
            for (let ox = -1; ox <= 1; ox++) {
              const nx = cx + ox;
              if (nx < 0 || nx >= cols) continue;
              let j = head[ny * cols + nx];
              while (j !== -1 && checks < MAX_NEIGH) {
                checks++;
                if (j > i) {
                  const b = S.mudaP[j];
                  let dx = b.x - a.x;
                  let dy = b.y - a.y;
                  let d2 = dx * dx + dy * dy;
                  if (d2 < minDistSq && d2 > 1e-8) {
                    const d = Math.sqrt(d2);
                    const nxn = dx / d;
                    const nyn = dy / d;
                    const overlap = (minDist - d) * 0.5;
                    a.x -= nxn * overlap; a.y -= nyn * overlap;
                    b.x += nxn * overlap; b.y += nyn * overlap;
                    const vn = (b.vx - a.vx) * nxn + (b.vy - a.vy) * nyn;
                    if (vn < 0) {
                      const impulse = -(1 + 0.65) * vn * 0.5;
                      a.vx -= impulse * nxn; a.vy -= impulse * nyn;
                      b.vx += impulse * nxn; b.vy += impulse * nyn;
                      if (-vn > 8) bounceHits++;
                    }
                  } else if (d2 <= 1e-8) {
                    a.x -= 0.5; b.x += 0.5;
                  }
                }
                j = next[j];
              }
            }
          }
        }
        for (let i = 0; i < pLen; i++) {
          const p = S.mudaP[i];
          if (p.x < 0) p.x = 0;
          if (p.x > S.mudaW) p.x = S.mudaW;
          if (p.y < 0) p.y = 0;
          if (p.y > S.mudaH) p.y = S.mudaH;
        }
        if (bounceHits > 0 && (S.MUDA.audio || S.soundEnabled)) {
          mudaPlayBounce(40 * Math.min(1.2, 0.35 + bounceHits * 0.02));
        }
        if (window.SimGPU) window.SimGPU.markMudaDirty();
      
      }

  window.ModeHandlers['muda'] = {
    id: 'muda',
    mudaGyroAccel: mudaGyroAccel,
    mudaRgbToHsv: mudaRgbToHsv,
    mudaHsvNow: mudaHsvNow,
    mudaApplyColor: mudaApplyColor,
    mudaInit: mudaInit,
    mudaPlayBounce: mudaPlayBounce,
    mudaFrame: mudaFrame,
    mudaResolveCollision: mudaResolveCollision,
    enter(ctx) {},
    exit(ctx) {},
    frame(ctx, now) {},
  };
})();
