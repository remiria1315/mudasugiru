/**
 * Mode: snow
 * 雪モード: 降雪・積雪物理
 * window.Sim 経由で共有状態にアクセスする。
 */
(function () {
  'use strict';

  window.ModeHandlers = window.ModeHandlers || {};

function snowCornerBias() {
        const S = window.Sim;

        // 左下・右下の積雪量を三角メッシュから数える
        const halfW = S.SIM_W * 0.5;
        const halfH = S.SIM_H * 0.5;
        const yMin = S.PG_HALF_H * 0.35; // 下側ゾーン
        let left = 0;
        let right = 0;
        for (let cy = 0; cy < S.TRI_H; cy++) {
          const y = cy * S.TRI_STEP - halfH + S.TRI_STEP * 0.5;
          if (y < yMin) continue;
          for (let cx = 0; cx < S.TRI_W; cx++) {
            const x = cx * S.TRI_STEP - halfW + S.TRI_STEP * 0.5;
            const base = (cy * S.TRI_W + cx) * 2;
            const occ = (S.triOcc[base] ? 1 : 0) + (S.triOcc[base + 1] ? 1 : 0);
            if (!occ) continue;
            if (x < 0) left += occ;
            else right += occ;
          }
        }
        // 少ない方へ流す。両方空ならランダム
        if (left === 0 && right === 0) return Math.random() < 0.5 ? -1 : 1;
        if (left < right * 0.85) return -1;
        if (right < left * 0.85) return 1;
        return 0;
      
      }
function snowWallTopY(worldX) {
        const S = window.Sim;

        // このX付近の壁セルの上面（無ければ null）
        const halfW = S.SIM_W * 0.5;
        const halfH = S.SIM_H * 0.5;
        const mx = Math.floor((worldX + halfW) / S.MESH_STEP);
        if (mx < 1 || mx >= S.MESH_W - 1) return null;
        // 上から探して最初の壁の「連続ブロック」の上端
        let topMy = -1;
        for (let my = 1; my < S.MESH_H - 1; my++) {
          if (S.pgWallGrid[my * S.MESH_W + mx] === 1) {
            topMy = my;
            break;
          }
        }
        if (topMy < 0) {
          // 隣接列も見る
          for (const dx of [-1, 1, -2, 2]) {
            const mx2 = mx + dx;
            if (mx2 < 1 || mx2 >= S.MESH_W - 1) continue;
            for (let my = 1; my < S.MESH_H - 1; my++) {
              if (S.pgWallGrid[my * S.MESH_W + mx2] === 1) {
                topMy = my;
                break;
              }
            }
            if (topMy >= 0) break;
          }
        }
        if (topMy < 0) return null;
        return topMy * S.MESH_STEP - halfH; // セル上辺
      
      }
function snowMeshTopY(worldX) {
        const S = window.Sim;

        const halfW = S.SIM_W * 0.5;
        const halfH = S.SIM_H * 0.5;
        const cx = Math.floor((worldX + halfW) / S.TRI_STEP);
        if (cx < 0 || cx >= S.TRI_W) return null;
        let topCy = -1;
        for (let cy = S.TRI_H - 1; cy >= 0; cy--) {
          const base = (cy * S.TRI_W + cx) * 2;
          if (S.triOcc[base] || S.triOcc[base + 1]) topCy = cy;
          else if (topCy >= 0) break;
        }
        if (topCy < 0) return null;
        return topCy * S.TRI_STEP - halfH;
      
      }
function snowColumnTopY(worldX) {
        const S = window.Sim;

        // 乗れる最上面: 床 / 壁の上 / 三角積雪 のうち一番上（Yが小さい方ではなく「支えとして高い位置」= Yが小さい）
        // 座標系は +Y が下なので、上面 = より小さい Y
        const floorY = S.PG_HALF_H - S.grainRadius;
        const wallY = snowWallTopY(worldX);
        const meshY = snowMeshTopY(worldX);
        let best = floorY;
        // 支えの上面: 粒子が「その上に乗る」Y。壁・メッシュは上辺。
        // 床より上（Yが小さい）にある支えを優先して最も上の面を取る
        if (wallY != null && wallY < best) best = wallY;
        if (meshY != null && meshY < best) best = meshY;
        return best;
      
      }
function initSnowStarterWalls() {
        const S = window.Sim;

        S.pgWallGrid.fill(0);
        // 積もれる台・屋根をいくつか置く
        const fl = S.PG_HALF_H - 8;
        // 左右の低い塀
        S.drawPgLine(-S.PG_HALF_W + 14, fl - 40, -S.PG_HALF_W + 14, fl, 5);
        S.drawPgLine(S.PG_HALF_W - 14, fl - 40, S.PG_HALF_W - 14, fl, 5);
        // 中段の横台（壁の上に積もる実演）
        S.drawPgLine(-S.PG_HALF_W * 0.55, 40, -S.PG_HALF_W * 0.15, 40, 6);
        S.drawPgLine(S.PG_HALF_W * 0.15, 10, S.PG_HALF_W * 0.55, 10, 6);
        // 高めの小さな屋根
        S.drawPgLine(-40, -80, 40, -80, 5);
      
      }
function spawnSnowfall() {
        const S = window.Sim;

        if (S.simMode !== 'snow' || S.snowRate <= 0) return;
        const maxParticles = 20000;
        if (S.activeGrainCount >= maxParticles) return;
        // 空中の未定着が多いときは降雪を抑えて「一気に積もる」のを防ぐ
        let airborne = 0;
        for (let i = 0; i < S.activeGrainCount; i++) if (S.pState[i] === 0) airborne++;
        if (airborne > 1200) return;
        const rateScale = airborne > 600 ? 0.35 : (airborne > 300 ? 0.6 : 1);
        const add = Math.min(
          Math.max(1, Math.round((S.snowRate * rateScale) / 3)),
          maxParticles - S.activeGrainCount
        );
        if (add <= 0) return;
        S.ensureCapacity(S.activeGrainCount + add);
        const pal = S.MATERIALS.snow.palette;
        const bias = snowCornerBias();
        const bx = S.PG_HALF_W - S.grainRadius * 4;
        for (let k = 0; k < add; k++) {
          const idx = S.activeGrainCount++;
          let x;
          const r = Math.random();
          if (bias < 0) x = -bx + r * bx * 0.9;
          else if (bias > 0) x = bx * 0.1 + r * bx * 0.9;
          else x = (r * 2 - 1) * bx;
          S.px[idx] = x;
          S.py[idx] = -S.PG_HALF_H + S.grainRadius * 2 + Math.random() * 20;
          S.vx[idx] = bias * 0.06 + (Math.random() - 0.5) * 0.15;
          S.vy[idx] = 0.08 + Math.random() * 0.12;
          S.pState[idx] = 0;
          S.pSleepTimer[idx] = 0;
          const c = pal[Math.floor(Math.random() * pal.length)];
          S.pColor[idx] = (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
        }
      
      }
function stepSnowPhysics() {
        const S = window.Sim;

        // 自然な積雪: 床・壁の上・既存の雪の上に粒子のまま積もる
        if (!S.isDragging && !S.planarMode) {
          const diff = S.targetTheta - S.theta;
          S.omega = S.omega * 0.85 + diff * 0.1;
          S.theta += S.omega;
        } else {
          S.theta = 0;
          S.omega = 0;
        }

        const baseG = 0.19 * S.gravityG;
        const useMotion = S.gyroEnabled && (S.gyroSensorMode === 'motion' || S.gyroSensorMode === 'both' || S.gyroSensorMode === 'orientation');
        const gx = baseG * Math.sin(S.theta) * 0.18 + (useMotion ? S.gyroAccelX * 0.1 : 0) + S.snowWind * 0.02;
        const gy = baseG * Math.max(0.78, Math.cos(S.theta)) + (useMotion ? S.gyroAccelY * 0.1 : 0);

        const halfW = S.SIM_W * 0.5;
        const halfH = S.SIM_H * 0.5;
        const bx = S.PG_HALF_W - S.grainRadius;
        const floorY = S.PG_HALF_H - S.grainRadius;
        const bias = snowCornerBias();
        S.snowTime += 0.04;
        S.snowFrame++;
        const r = Math.max(0.7, S.grainRadius);
        const maxV = r * 1.8;

        // 定着粒子の空間ハッシュ（支え・安息角用）
        const cell = Math.max(3, r * 2.2);
        const inv = 1 / cell;
        const cols = Math.ceil(S.SIM_W / cell) + 2;
        const rows = Math.ceil(S.SIM_H / cell) + 2;
        const head = new Int32Array(cols * rows);
        head.fill(-1);
        const next = new Int32Array(S.activeGrainCount);
        let settledN = 0;
        for (let i = 0; i < S.activeGrainCount; i++) {
          if (S.pState[i] !== 1) continue;
          settledN++;
          let cx = ((S.px[i] + halfW) * inv + 1) | 0;
          let cy = ((S.py[i] + halfH) * inv + 1) | 0;
          if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
          if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
          const id = cy * cols + cx;
          next[i] = head[id];
          head[id] = i;
        }

        function neighborSupportY(x, y) {
          // 近傍の定着粒子の上面
          let cx = ((x + halfW) * inv + 1) | 0;
          let cy = ((y + halfH) * inv + 1) | 0;
          if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
          if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
          let best = null;
          for (let oy = -2; oy <= 2; oy++) {
            const ny = cy + oy;
            if (ny < 0 || ny >= rows) continue;
            for (let ox = -2; ox <= 2; ox++) {
              const nx = cx + ox;
              if (nx < 0 || nx >= cols) continue;
              let j = head[ny * cols + nx];
              while (j !== -1) {
                if (S.pState[j] === 1) {
                  const dx = Math.abs(S.px[j] - x);
                  if (dx < r * 3.2) {
                    const top = S.py[j] - r * 1.6;
                    if (best == null || top < best) best = top;
                  }
                }
                j = next[j];
              }
            }
          }
          return best;
        }

        // 三角圧縮は定着が多いときだけ
        let compressBudget = settledN > 120 ? 40 : (settledN > 60 ? 20 : (settledN > 25 ? 10 : 0));

        for (let i = 0; i < S.activeGrainCount; i++) {
          if (S.pState[i] === 2) continue;

          if (S.pState[i] === 1) {
            // 定着粒子: 急斜面なら少し滑る（自然な山なり）
            const x = S.px[i];
            const y = S.py[i];
            const leftS = snowColumnTopY(x - r * 2);
            const rightS = snowColumnTopY(x + r * 2);
            const midS = snowColumnTopY(x);
            const slope = (rightS - leftS) / Math.max(r * 4, 1);
            // 安息角 roughly |slope| > 0.9 で滑る
            if (Math.abs(slope) > 0.85) {
              S.px[i] += Math.sign(slope) * 0.15;
              S.py[i] = Math.min(floorY, Math.max(y, midS));
            }
            // 負荷軽減の三角圧縮
            if (compressBudget > 0 && Math.random() < 0.12) {
              const tIdx = S.getTriIndex(S.px[i], S.py[i]);
              if (tIdx >= 0 && S.triOcc[tIdx] === 0) {
                S.stampGrainToMesh(S.px[i], S.py[i], S.pColor[i]);
                S.pState[i] = 2; // 物理のみ軽量化。表示は px/py の粒子のまま
                // 見た目用に位置を少しだけ保持・ばらす
                S.px[i] += (Math.random() - 0.5) * S.grainRadius * 0.6;
                S.py[i] += (Math.random() - 0.5) * S.grainRadius * 0.4;
                S.vx[i] = 0;
                S.vy[i] = 0;
                compressBudget--;
              }
            } else {
              S.vx[i] *= 0.4;
              S.vy[i] *= 0.4;
            }
            continue;
          }

          // 動的粒子
          let x = S.px[i];
          let y = S.py[i];
          const swirl = Math.sin(S.snowTime * 1.0 + i * 0.37) * 0.014;
          const gust = S.snowWind * (0.012 + 0.005 * Math.cos(S.snowTime * 0.5 + i * 0.07));
          let vx_i = S.vx[i] * 0.978 + gx + gust + swirl + bias * 0.008;
          let vy_i = S.vy[i] * 0.978 + gy;
          const sp = Math.hypot(vx_i, vy_i);
          if (sp > maxV) { const s = maxV / sp; vx_i *= s; vy_i *= s; }
          x += vx_i;
          y += vy_i;

          if (x < -bx) { x = -bx; vx_i *= -0.2; }
          else if (x > bx) { x = bx; vx_i *= -0.2; }
          if (y < -S.PG_HALF_H + r) { y = -S.PG_HALF_H + r; vy_i = Math.abs(vy_i) * 0.15; }

          // 壁との当たり: 上面に乗せ、側面は押し戻し
          const wmx = Math.floor((x + halfW) / S.MESH_STEP);
          const wmy = Math.floor((y + halfH) / S.MESH_STEP);
          let onWallTop = false;
          if (wmx >= 1 && wmx < S.MESH_W - 1 && wmy >= 1 && wmy < S.MESH_H - 1) {
            const row = wmy * S.MESH_W;
            if (S.pgWallGrid[row + wmx] === 1) {
              // 真上が空なら壁上面へ
              const aboveEmpty = (wmy <= 1) || S.pgWallGrid[(wmy - 1) * S.MESH_W + wmx] === 0;
              if (aboveEmpty) {
                const topY = wmy * S.MESH_STEP - halfH;
                y = topY - r * 0.5;
                if (vy_i > 0) vy_i = 0;
                vx_i *= 0.55;
                onWallTop = true;
              } else {
                // 側面
                x -= (x > 0 ? 1 : -1) * S.MESH_STEP * 0.4;
                vx_i *= -0.3;
                y -= S.MESH_STEP * 0.3;
                vy_i *= 0.4;
              }
            } else {
              // 直下に壁があるか → 壁の上に着地
              for (let look = 1; look <= 3; look++) {
                const my2 = wmy + look;
                if (my2 >= S.MESH_H - 1) break;
                if (S.pgWallGrid[my2 * S.MESH_W + wmx] === 1) {
                  const topY = my2 * S.MESH_STEP - halfH;
                  if (y >= topY - r * 2 && y <= topY + S.MESH_STEP) {
                    y = topY - r * 0.5;
                    if (vy_i > 0) vy_i *= 0.05;
                    vx_i *= 0.55;
                    onWallTop = true;
                  }
                  break;
                }
              }
            }
          }

          // メッシュ積雪・床・近傍粒子の支え
          const meshTop = snowMeshTopY(x);
          const wallTop = snowWallTopY(x);
          const nbrTop = neighborSupportY(x, y);
          let supportY = floorY;
          if (wallTop != null && wallTop < supportY) supportY = wallTop;
          if (meshTop != null && meshTop < supportY) supportY = meshTop;
          if (nbrTop != null && nbrTop < supportY) supportY = nbrTop;

          let onSupport = onWallTop;
          if (y >= supportY - r * 1.3) {
            if (y > supportY - r * 0.5) {
              y = supportY - r * 0.5;
              if (vy_i > 0) vy_i *= 0.08;
              vx_i *= 0.62;
              onSupport = true;
            }
          }
          if (y >= floorY) {
            y = floorY;
            vy_i = 0;
            vx_i *= 0.5;
            onSupport = true;
          }

          // 安息角: 斜面が急なら横へ滑る
          if (onSupport) {
            const sL = snowColumnTopY(x - r * 2.5);
            const sR = snowColumnTopY(x + r * 2.5);
            const slope = (sR - sL) / Math.max(r * 5, 1);
            if (Math.abs(slope) > 0.75) {
              vx_i += Math.sign(slope) * 0.12;
              onSupport = Math.abs(slope) < 1.1; // かなり急ならまだ動かす
            }
          }

          S.px[i] = x;
          S.py[i] = y;
          S.vx[i] = vx_i;
          S.vy[i] = vy_i;

          const spd2 = vx_i * vx_i + vy_i * vy_i;
          if (onSupport && spd2 < 0.09) {
            S.pSleepTimer[i]++;
            if (S.pSleepTimer[i] >= 6) {
              S.pState[i] = 1;
              S.vx[i] = 0;
              S.vy[i] = 0;
              S.pSleepTimer[i] = 0;
              S.settledCount++;
              // ハッシュに即反映は次フレーム
            }
          } else {
            S.pSleepTimer[i] = 0;
          }
        }

        // 定着粒子の軽い分離
        if (settledN > 0 && settledN < 5000 && (S.snowFrame % 2 === 0)) {
          const minD = r * 1.65;
          const minD2 = minD * minD;
          let pairs = 0;
          for (let i = 0; i < S.activeGrainCount && pairs < 2500; i++) {
            if (S.pState[i] !== 1) continue;
            let cx = ((S.px[i] + halfW) * inv + 1) | 0;
            let cy = ((S.py[i] + halfH) * inv + 1) | 0;
            if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
            if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
            for (let oy = -1; oy <= 1; oy++) {
              const ny = cy + oy;
              if (ny < 0 || ny >= rows) continue;
              for (let ox = -1; ox <= 1; ox++) {
                const nx = cx + ox;
                if (nx < 0 || nx >= cols) continue;
                let j = head[ny * cols + nx];
                while (j !== -1) {
                  if (j > i && S.pState[j] === 1) {
                    const dx = S.px[j] - S.px[i];
                    const dy = S.py[j] - S.py[i];
                    const d2 = dx * dx + dy * dy;
                    if (d2 < minD2 && d2 > 1e-8) {
                      const d = Math.sqrt(d2);
                      const push = (minD - d) * 0.45;
                      const nxn = dx / d;
                      const nyn = dy / d;
                      S.px[i] -= nxn * push;
                      S.py[i] -= nyn * push;
                      S.px[j] += nxn * push;
                      S.py[j] += nyn * push;
                      pairs++;
                    }
                  }
                  j = next[j];
                }
              }
            }
          }
        }

        S.stepTriangleMeshPhysics(gx, gy);
      
      }

  window.ModeHandlers['snow'] = {
    id: 'snow',
    snowCornerBias: snowCornerBias,
    snowWallTopY: snowWallTopY,
    snowMeshTopY: snowMeshTopY,
    snowColumnTopY: snowColumnTopY,
    initSnowStarterWalls: initSnowStarterWalls,
    spawnSnowfall: spawnSnowfall,
    stepSnowPhysics: stepSnowPhysics,
    enter(ctx) {},
    exit(ctx) {},
    frame(ctx, now) {},
  };
})();
