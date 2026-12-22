(function () {
  'use strict';

'use strict';

/* ============================================================
 * 共有状態・コア
 * ============================================================ */
let SIM_W = 500;
      let SIM_H = 700;
      const HALF_H = 290;
      const BULB_R = 185;
      let PG_HALF_W = 240;
      let PG_HALF_H = 340;

      const MATERIALS = {
        iron: {
          friction: 0.72, restitution: 0.08,
          palette: [[42,46,54],[58,63,72],[74,80,92],[92,98,110],[32,35,42]]
        },
        gold: {
          friction: 0.35, restitution: 0.15,
          palette: [[245,190,60],[225,165,35],[255,215,100],[200,140,25],[250,200,75]]
        },
        quartz: {
          friction: 0.52, restitution: 0.12,
          palette: [[230,206,168],[214,184,140],[242,222,188],[196,164,120],[220,194,152]]
        },
        gem: {
          friction: 0.28, restitution: 0.38,
          palette: [[235,70,95],[65,185,245],[70,215,145],[185,105,245],[245,195,75]]
        },
        snow: {
          friction: 0.88, restitution: 0.02,
          palette: [[255,255,255],[230,240,250],[200,220,240],[180,210,235],[245,250,255],[160,200,230]]
        }
      };

      let simMode = 'muda';
      let grainCount = 15000;
      let activeGrainCount = 3000;
      let arrayCapacity = 15000;
      let customGrainSize = null;
      let grainRadius = 1.2;
      let neckHalfW = 6.0;
      let gravityG = 1.2;
      let substeps = 2;
      let currentMat = 'iron';
      let strictMode = false;
      const COLLIDE_SLICES = 3; // 非厳密モードの衝突解決の分割数（2=従来, 3=軽量）
      const RENDER_DPR_CAP = 1; // 描画解像度の上限（1=軽量, 2=高精細だが重い）
      let clusterMode = false;
      let showMeshOverlay = false;
      let isLightTheme = false;
      let planarMode = false;
      let gyroEnabled = false;
      let gyroSensorMode = 'none';
      let gyroGravX = 0, gyroGravY = 1, gyroGravK = 0; // 向きから求めた画面内の重力方向と強さ（平面なら0）
      let gyroAccelX = 0;
      let gyroAccelY = 0;
      let pinchY = 0;
      let lastWakeTheta = 0;
      let settledCount = 0;
      let hourglassStyle = 'practical'; // 'practical' (物理演算無) | 'play' (お遊び・物理演算有)
      let hourglassDurationSec = 60;
      let hourglassElapsedSec = 0;
      let lastHourglassTickMs = 0;
      let hourglassTotalPourable = 15000;
      let theta = 0;
      let targetTheta = 0;
      let omega = 0;
      let isDragging = false;
      let dragStartAngle = 0;
      let dragBaseTheta = 0;

      let pgTool = 'pour';
      let pgBrushRadius = 16;
      let isPgPointerDown = false;
      let isPgHover = false;
      let pgPointerX = 0;
      let pgPointerY = 0;
      let pgPrevX = 0;
      let pgPrevY = 0;
      let snowTime = 0;
      let snowFrame = 0;
      let physicsFrame = 0;
      let snowWind = 0.2;
      let snowRate = 8;

      const KEYBIND_STORAGE_KEY = 'sim_pg_tool_keybinds_v1';
      const DEFAULT_KEYBINDS = {
        pour: '1', hand: '2', wall: '3', erase: '4', stir: '5', magnet: '6',
        despawn: '7', tpAIn: '8', tpAOut: '9', tpBIn: '0', tpBOut: '-', dot: 'q'
      };
      // 特殊ブロック: 0=なし 1=デスポーン壁 2=A入口 3=A出口 4=B入口 5=B出口
      const PG_SP = { none: 0, despawn: 1, inA: 2, outA: 3, inB: 4, outB: 5 };
      const PG_SP_BY_TOOL = { despawn: PG_SP.despawn, tpAIn: PG_SP.inA, tpAOut: PG_SP.outA, tpBIn: PG_SP.inB, tpBOut: PG_SP.outB };
      const PG_SP_FILL = [
        'rgba(0,0,0,0)',
        'rgba(244, 63, 94, 0.95)',   // デスポーン壁
        'rgba(168, 85, 247, 0.95)',  // A入口 =>
        'rgba(192, 132, 252, 0.45)', // A出口 <=
        'rgba(6, 182, 212, 0.95)',   // B入口 =>
        'rgba(103, 232, 249, 0.45)'  // B出口 <=
      ];
      let keybindings = loadKeybindings();
      let listeningTool = null;

      function loadKeybindings() {
        try {
          const raw = localStorage.getItem(KEYBIND_STORAGE_KEY);
          if (!raw) return { ...DEFAULT_KEYBINDS };
          const parsed = JSON.parse(raw);
          // 保存済みの値を優先し、無いツールは既定値で補う（新ツールも自動で含まれる）
          const out = {};
          for (const k of Object.keys(DEFAULT_KEYBINDS)) out[k] = parsed[k] || DEFAULT_KEYBINDS[k];
          return out;
        } catch (_) {
          return { ...DEFAULT_KEYBINDS };
        }
      }

      function saveKeybindings() {
        try { localStorage.setItem(KEYBIND_STORAGE_KEY, JSON.stringify(keybindings)); } catch (_) {}
      }

      function normalizeKeyCode(e) {
        if (!e || !e.key) return null;
        if (['Shift', 'Control', 'Alt', 'Meta', 'Escape', 'F1', 'Tab'].includes(e.key)) return null;
        if (e.key === ' ') return 'Space';
        return e.key.length === 1 ? e.key.toLowerCase() : e.key;
      }

      function renderKeybindBadges() {
        document.querySelectorAll('.pg-keybind').forEach((badge) => {
          const tool = badge.dataset.bindTool;
          if (!tool) return;
          if (listeningTool === tool) {
            badge.textContent = '...';
            badge.classList.add('is-listening');
          } else {
            badge.classList.remove('is-listening');
            const k = keybindings[tool] || DEFAULT_KEYBINDS[tool];
            badge.textContent = k === 'Space' ? 'SPC' : String(k).toUpperCase();
          }
        });
      }

      document.querySelectorAll('.pg-keybind').forEach((badge) => {
        badge.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const tool = badge.dataset.bindTool;
          if (!tool) return;
          listeningTool = (listeningTool === tool) ? null : tool;
          renderKeybindBadges();
        });
      });

      function isMobileMode() {
        const narrowScreen = window.matchMedia
          ? window.matchMedia('(max-width: 768px)').matches
          : (window.innerWidth <= 768);
        const touchCapable = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
        return narrowScreen && touchCapable;
      }

      let px = new Float32Array(arrayCapacity);
      let py = new Float32Array(arrayCapacity);
      let vx = new Float32Array(arrayCapacity);
      let vy = new Float32Array(arrayCapacity);
      let pColor = new Uint32Array(arrayCapacity);
      let pSide = new Int8Array(arrayCapacity);
      let pState = new Uint8Array(arrayCapacity);
      let pSleepTimer = new Uint8Array(arrayCapacity);
      let cellSize = 3;
      let gridCols = 0;
      let gridRows = 0;
      let gridHead = new Int32Array(1);
      let gridNext = new Int32Array(arrayCapacity);

      const MESH_STEP = 2;
      let MESH_W = 250;
      let MESH_H = 350;
      let meshGrid = new Uint8Array(MESH_W * MESH_H);
      let pgWallGrid = new Uint8Array(MESH_W * MESH_H);
      let pgSpecialGrid = new Uint8Array(MESH_W * MESH_H); // 特殊ブロック（PG_SP参照）
      let pgExitCache = null; // {3:[cell...], 5:[cell...]} 出口セルの一覧キャッシュ
      let pgSpecialDirty = true; // 特殊ブロックの有無キャッシュを作り直すか
      let pgHasSpecial = false;
      let pgHasDespawn = false;
      let wallPushX = new Int8Array(1);
      let wallPushY = new Int8Array(1);
      let wallFieldDirty = true;

      const TRI_STEP = 6;
      let TRI_W = 84;
      let TRI_H = 117;
      let TRI_COUNT = TRI_W * TRI_H * 2;
      let triOcc = new Uint8Array(TRI_COUNT);
      let triColor = new Uint32Array(TRI_COUNT);
      let triVx = new Float32Array(TRI_COUNT);
      let triVy = new Float32Array(TRI_COUNT);
      let triFall = new Float32Array(TRI_COUNT); // 圧縮後の落下距離(px)
      const TRI_DECOMPRESS_FALL = 16; // これ以上落ちたら粒子に戻す

      const CL_STEP = 5;
      let CL_W = 102;
      let CL_H = 142;
      let clCount = new Int32Array(CL_W * CL_H);
      let clVx = new Float32Array(CL_W * CL_H);
      let clVy = new Float32Array(CL_W * CL_H);

      const offCanvas = document.createElement('canvas');
      const offCtx = offCanvas.getContext('2d');
      let imgData, buf32;

      const canvas = document.getElementById('sim-canvas');
      const ctx = canvas.getContext('2d');
      const canvasWrap = document.getElementById('canvas-wrap');

      let renderBackend = 'cpu'; // 'cpu' | 'gpu'
      let soundEnabled = false;
      let audioCtx = null;
      let noiseGain = null;
      let lastToolSoundAt = 0;

      // GPU バックエンド初期化
      if (window.SimGPU) {
        window.SimGPU.init(canvas);
      }
      function setRenderBackend(mode) {
        const wantGpu = mode === 'gpu';
        const ok = wantGpu && window.SimGPU && window.SimGPU.available;
        renderBackend = ok ? 'gpu' : 'cpu';
        if (window.SimGPU) window.SimGPU.setEnabled(renderBackend === 'gpu');
        const lbl = document.getElementById('gpu-label');
        if (lbl) lbl.textContent = renderBackend === 'gpu' ? 'GPU' : 'CPU';
        const cpuBtn = document.getElementById('btn-backend-cpu');
        const gpuBtn = document.getElementById('btn-backend-gpu');
        const onCls = 'px-2.5 py-1 rounded-full border border-violet-400/60 bg-violet-500/25 text-[11px] font-semibold text-violet-100 cursor-pointer';
        const offCls = 'px-2.5 py-1 rounded-full border border-white/15 bg-white/5 text-[11px] font-semibold text-slate-300 cursor-pointer';
        const disCls = 'px-2.5 py-1 rounded-full border border-white/10 bg-white/5 text-[11px] font-semibold text-slate-500 opacity-50 cursor-not-allowed';
        if (cpuBtn) cpuBtn.className = renderBackend === 'cpu' ? onCls : offCls;
        if (gpuBtn) {
          if (!window.SimGPU || !window.SimGPU.available) {
            gpuBtn.className = disCls;
            gpuBtn.title = 'この環境では WebGL2 が使えません';
          } else {
            gpuBtn.className = renderBackend === 'gpu' ? onCls : offCls;
            gpuBtn.title = 'WebGL2 で粒子を描画';
          }
        }
        // リサイズ同期
        resizeCanvas();
      }

      function updatePinchY() {
        pinchY = 0;
      }

      function rebuildSpatialGrid() {
        const d = grainRadius * 2;
        cellSize = Math.max(2, Math.ceil(d));
        gridCols = Math.ceil(SIM_W / cellSize) + 2;
        gridRows = Math.ceil(SIM_H / cellSize) + 2;
        gridHead = new Int32Array(gridCols * gridRows);
        updatePinchY();
      }

      function rebuildSimBuffers() {
        offCanvas.width = SIM_W;
        offCanvas.height = SIM_H;
        imgData = offCtx.createImageData(SIM_W, SIM_H);
        buf32 = new Uint32Array(imgData.data.buffer);

        MESH_W = Math.floor(SIM_W / MESH_STEP);
        MESH_H = Math.floor(SIM_H / MESH_STEP);
        meshGrid = new Uint8Array(MESH_W * MESH_H);
        pgWallGrid = new Uint8Array(MESH_W * MESH_H);
        pgSpecialGrid = new Uint8Array(MESH_W * MESH_H);
        invalidatePgSpecial();
        wallPushX = new Int8Array(MESH_W * MESH_H);
        wallPushY = new Int8Array(MESH_W * MESH_H);
        wallFieldDirty = true;

        TRI_W = Math.ceil(SIM_W / TRI_STEP);
        TRI_H = Math.ceil(SIM_H / TRI_STEP);
        TRI_COUNT = TRI_W * TRI_H * 2;
        triOcc = new Uint8Array(TRI_COUNT);
        triColor = new Uint32Array(TRI_COUNT);
        triVx = new Float32Array(TRI_COUNT);
        triVy = new Float32Array(TRI_COUNT);
        triFall = new Float32Array(TRI_COUNT);

        CL_W = Math.ceil(SIM_W / CL_STEP) + 2;
        CL_H = Math.ceil(SIM_H / CL_STEP) + 2;
        clCount = new Int32Array(CL_W * CL_H);
        clVx = new Float32Array(CL_W * CL_H);
        clVy = new Float32Array(CL_W * CL_H);

        rebuildSpatialGrid();
      }

      function syncSimDimensionsToViewport() {
        const rect = canvasWrap.getBoundingClientRect();
        if (simMode === 'hourglass') {
          SIM_W = 500;
          SIM_H = 700;
        } else {
          const ar = Math.max(0.5, rect.width / Math.max(1, rect.height));
          SIM_H = 540;
          SIM_W = Math.max(320, Math.min(1100, Math.round((SIM_H * ar) / 2) * 2));
          PG_HALF_W = SIM_W * 0.5 - 6;
          PG_HALF_H = SIM_H * 0.5 - 6;
        }
        rebuildSimBuffers();
      }

      function getTriIndex(x, y) {
        const halfW = SIM_W * 0.5;
        const halfH = SIM_H * 0.5;
        const cx = Math.floor((x + halfW) / TRI_STEP);
        const cy = Math.floor((y + halfH) / TRI_STEP);
        if (cx < 0 || cx >= TRI_W || cy < 0 || cy >= TRI_H) return -1;
        const lx = (x + halfW) - cx * TRI_STEP;
        const ly = (y + halfH) - cy * TRI_STEP;
        const diagType = (cx + cy) & 1;
        const sub = diagType === 0 ? ((lx + ly > TRI_STEP) ? 1 : 0) : ((lx > ly) ? 1 : 0);
        return (cy * TRI_W + cx) * 2 + sub;
      }

      function getTriNormal() {
        return [0, -1];
      }

      function stampGrainToMesh(x, y, col) {
        const halfW = SIM_W * 0.5;
        const halfH = SIM_H * 0.5;
        const mx = Math.floor((x + halfW) / MESH_STEP);
        const my = Math.floor((y + halfH) / MESH_STEP);
        if (mx >= 0 && mx < MESH_W && my >= 0 && my < MESH_H) {
          meshGrid[my * MESH_W + mx] = 1;
        }
        const tIdx = getTriIndex(x, y);
        if (tIdx >= 0) {
          triOcc[tIdx] = 1;
          triColor[tIdx] = col;
          triVx[tIdx] = 0;
          triVy[tIdx] = 0;
          if (triFall) triFall[tIdx] = 0;
        }
      }

      function wakeAllGrains() {
        if (settledCount === 0 && activeGrainCount === 0) return;
        meshGrid.fill(0);
        triOcc.fill(0);
        triVx.fill(0);
        triVy.fill(0);
        if (triFall) triFall.fill(0);
        for (let i = 0; i < activeGrainCount; i++) {
          if (pState[i] !== 0) {
            pState[i] = 0;
            pSleepTimer[i] = 0;
          }
        }
        settledCount = 0;
      }

      function getWallProfile(y) {
        const safeNeck = Math.max(0.5, neckHalfW);
        const ay = Math.abs(y);
        const neckFlatH = 12;
        if (ay <= neckFlatH) {
          return { r: safeNeck, drdy: 0 };
        }
        const rem = Math.min(1, (ay - neckFlatH) / Math.max(1, (HALF_H - neckFlatH)));
        const ease = Math.pow(rem, 0.62);
        const r = safeNeck + (BULB_R - safeNeck) * ease;
        const drday = (BULB_R - safeNeck) * 0.62 * Math.pow(Math.max(0.0001, rem), -0.38) / Math.max(1, (HALF_H - neckFlatH));
        const drdy = y >= 0 ? drday : -drday;
        return { r, drdy };
      }

      function stepTriangleMeshPhysics(gx, gy) {
        if (settledCount === 0) return;
        // 雪モードでほぼ真下向きのときはメッシュを落とさない（積雪が溶ける/落ちる不具合防止）
        if (simMode === 'snow') {
          const gMag0 = Math.hypot(gx, gy);
          if (gMag0 < 0.0005) return;
          const ny0 = gy / gMag0;
          if (ny0 > 0.7) return; // 下向きが強い → 積もったまま維持
        }
        const gMag = Math.hypot(gx, gy);
        if (gMag < 0.0005) return;
        const nx = gx / gMag;
        const ny = gy / gMag;
        const halfW = SIM_W * 0.5;
        const halfH = SIM_H * 0.5;
        const stepDist = TRI_STEP * 0.85;
        const floorY = (simMode === 'hourglass') ? (HALF_H - grainRadius) : (PG_HALF_H - grainRadius);
        const toDecompress = [];

        for (let cy = TRI_H - 1; cy >= 0; cy--) {
          const y0 = cy * TRI_STEP - halfH + TRI_STEP * 0.5;
          for (let cx = 0; cx < TRI_W; cx++) {
            const x0 = cx * TRI_STEP - halfW + TRI_STEP * 0.5;
            const base = (cy * TRI_W + cx) * 2;
            for (let sub = 0; sub < 2; sub++) {
              const idx = base + sub;
              if (triOcc[idx] === 0) continue;
              const checkX = x0 + nx * stepDist;
              const checkY = y0 + ny * stepDist;
              // 床より下へは落とさない
              if (checkY > floorY - TRI_STEP * 0.2) continue;
              const belowIdx = getTriIndex(checkX, checkY);
              if (belowIdx >= 0 && belowIdx !== idx && triOcc[belowIdx] === 0) {
                const insideWall = simMode === 'hourglass'
                  ? (Math.abs(checkY) <= HALF_H && Math.abs(checkX) < getWallProfile(checkY).r - grainRadius)
                  : (Math.abs(checkY) <= PG_HALF_H - 2 && Math.abs(checkX) <= PG_HALF_W - 2);
                if (insideWall) {
                  triOcc[belowIdx] = 1;
                  triColor[belowIdx] = triColor[idx];
                  triFall[belowIdx] = (triFall[idx] || 0) + stepDist;
                  triOcc[idx] = 0;
                  triFall[idx] = 0;
                  if (simMode === 'snow' && triFall[belowIdx] >= TRI_DECOMPRESS_FALL) {
                    toDecompress.push(belowIdx);
                  }
                }
              }
            }
          }
        }

        if (simMode === 'snow' && toDecompress.length) {
          for (let k = 0; k < toDecompress.length; k++) {
            decompressTriangle(toDecompress[k]);
          }
        }
      }


      function triCenter(idx) {
        const halfW = SIM_W * 0.5;
        const halfH = SIM_H * 0.5;
        const cell = (idx / 2) | 0;
        const sub = idx & 1;
        const cx = cell % TRI_W;
        const cy = (cell / TRI_W) | 0;
        const x0 = cx * TRI_STEP - halfW;
        const y0 = cy * TRI_STEP - halfH;
        // サブ三角の重心付近
        if (sub === 0) return { x: x0 + TRI_STEP * 0.33, y: y0 + TRI_STEP * 0.33 };
        return { x: x0 + TRI_STEP * 0.67, y: y0 + TRI_STEP * 0.67 };
      }

      function decompressTriangle(idx) {
        if (idx < 0 || idx >= TRI_COUNT || triOcc[idx] === 0) return;
        const col = triColor[idx] || ((255 << 24) | (250 << 16) | (250 << 8) | 248);
        const c = triCenter(idx);
        triOcc[idx] = 0;
        triFall[idx] = 0;
        // 三角1つ分 → 粒子を数個戻す
        const n = 3;
        ensureCapacity(activeGrainCount + n);
        for (let k = 0; k < n; k++) {
          const i = activeGrainCount++;
          px[i] = c.x + (Math.random() - 0.5) * TRI_STEP * 0.45;
          py[i] = c.y + (Math.random() - 0.5) * TRI_STEP * 0.45;
          vx[i] = (Math.random() - 0.5) * 0.35;
          vy[i] = 0.15 + Math.random() * 0.25;
          pState[i] = 0;
          pSleepTimer[i] = 0;
          pColor[i] = col;
        }
        if (settledCount > 0) settledCount--;
      }
      function snowCornerBias() {
        const h = window.ModeHandlers && window.ModeHandlers['snow'];
        if (!h || typeof h['snowCornerBias'] !== 'function') return;
        return h['snowCornerBias'].apply(null, arguments);
      }

      function snowWallTopY() {
        const h = window.ModeHandlers && window.ModeHandlers['snow'];
        if (!h || typeof h['snowWallTopY'] !== 'function') return;
        return h['snowWallTopY'].apply(null, arguments);
      }

      function snowMeshTopY() {
        const h = window.ModeHandlers && window.ModeHandlers['snow'];
        if (!h || typeof h['snowMeshTopY'] !== 'function') return;
        return h['snowMeshTopY'].apply(null, arguments);
      }

      function snowColumnTopY() {
        const h = window.ModeHandlers && window.ModeHandlers['snow'];
        if (!h || typeof h['snowColumnTopY'] !== 'function') return;
        return h['snowColumnTopY'].apply(null, arguments);
      }



      function initAudio() {
        if (!audioCtx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return;
          audioCtx = new AC();
          const bufSize = audioCtx.sampleRate * 2;
          const noiseBuf = audioCtx.createBuffer(1, bufSize, audioCtx.sampleRate);
          const data = noiseBuf.getChannelData(0);
          for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
          const src = audioCtx.createBufferSource();
          src.buffer = noiseBuf;
          src.loop = true;
          const filter = audioCtx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = 3200;
          filter.Q.value = 1.4;
          noiseGain = audioCtx.createGain();
          noiseGain.gain.value = 0;
          src.connect(filter);
          filter.connect(noiseGain);
          noiseGain.connect(audioCtx.destination);
          src.start();
        }
        if (audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
      }

      function ensureAudioReady() {
        initAudio();
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
      }

      function playHeavyThud(intensity) {
        if (!soundEnabled || !audioCtx) return;
        ensureAudioReady();
        const now = audioCtx.currentTime;
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(110, now);
        osc.frequency.exponentialRampToValueAtTime(34, now + 0.18);
        g.gain.setValueAtTime(Math.min(0.42, 0.18 * (intensity || 1)), now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.connect(g);
        g.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.24);
      }

      function playModeInteractionSound(freqBase, vol) {
        if (!soundEnabled || simMode === 'muda') return;
        ensureAudioReady();
        if (!audioCtx) return;
        const nowMs = performance.now();
        if (nowMs - lastToolSoundAt < 55) return;
        lastToolSoundAt = nowMs;
        try {
          const now = audioCtx.currentTime;
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = simMode === 'snow' ? 'triangle' : 'sine';
          const f = (freqBase || 520) + (Math.random() - 0.5) * 140;
          osc.frequency.setValueAtTime(Math.max(120, f), now);
          osc.frequency.exponentialRampToValueAtTime(Math.max(90, f * 0.65), now + 0.06);
          const v = Math.min(0.18, Math.max(0.02, vol || 0.06));
          gain.gain.setValueAtTime(v, now);
          gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(now);
          osc.stop(now + 0.07);
        } catch (_) {}
      }

      function updateSandSound(flowRate) {
        if (!audioCtx || !noiseGain) return;
        if (!soundEnabled || simMode !== 'hourglass') {
          noiseGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.05);
          return;
        }
        const targetGain = Math.min(0.18, (flowRate / 900) * 0.14);
        noiseGain.gain.setTargetAtTime(targetGain, audioCtx.currentTime, 0.06);
      }

      function formatDurationClock(sec) {
        const s = Math.max(0, Math.ceil(sec));
        const m = Math.floor(s / 60);
        const rem = s % 60;
        return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
      }

      function syncHourglassDurationUI() {
        const lbl = document.getElementById('label-duration');
        const slider = document.getElementById('slider-duration');
        const statTimer = document.getElementById('stat-timer');
        const statStyle = document.getElementById('stat-hg-style');
        if (statStyle) {
          statStyle.textContent = hourglassStyle === 'practical' ? '実用' : 'お遊び';
        }
        document.querySelectorAll('.hgstyle-btn').forEach((btn) => {
          const st = btn.dataset.hgstyle;
          btn.className = (st === hourglassStyle)
            ? 'hgstyle-btn px-2.5 py-1 rounded-full border border-amber-500/60 bg-amber-500/20 text-[11px] font-semibold text-amber-200 cursor-pointer'
            : 'hgstyle-btn px-2.5 py-1 rounded-full border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] text-slate-300 cursor-pointer';
        });
        if (lbl) lbl.textContent = `${hourglassDurationSec} 秒`;
        if (slider && parseInt(slider.value, 10) !== hourglassDurationSec) {
          slider.value = String(hourglassDurationSec);
        }
        if (statTimer) {
          statTimer.textContent = formatDurationClock(Math.max(0, hourglassDurationSec - hourglassElapsedSec));
        }
        document.querySelectorAll('.dur-btn').forEach((btn) => {
          const sec = parseInt(btn.dataset.sec, 10);
          btn.className = (sec === hourglassDurationSec)
            ? 'dur-btn py-1 rounded-full border border-amber-500/60 bg-amber-500/20 text-[11px] font-semibold text-amber-200 cursor-pointer'
            : 'dur-btn py-1 rounded-full border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] text-slate-300 cursor-pointer';
        });
      }

      function applyHourglassTimePace() {
        if (simMode !== 'hourglass' || activeGrainCount <= 0) return;
        const duration = Math.max(5, hourglassDurationSec);
        const remainingSec = Math.max(0, duration - hourglassElapsedSec);
        const progress = Math.max(0, Math.min(1, hourglassElapsedSec / duration));
        const upSign = Math.cos(theta) >= 0 ? 1 : -1;
        const neckBand = Math.max(16, neckHalfW * 2.0 + 10);
        const targetFlowPerSec = hourglassTotalPourable / duration;
        const maxPassThisStep = remainingSec <= 0.05
          ? 240
          : Math.max(0.15, (targetFlowPerSec / 60) * 1.15);
        const maxNeckSpeed = remainingSec <= 0.05
          ? 2.8
          : Math.max(0.12, Math.min(1.8, (targetFlowPerSec / Math.max(6, neckHalfW * 16)) * 0.75));

        let passedCount = 0;
        const desiredPassed = Math.min(hourglassTotalPourable, Math.floor(progress * hourglassTotalPourable));
        let currentLower = 0;

        for (let i = 0; i < activeGrainCount; i++) {
          if (pState[i] !== 0) continue;
          const y = py[i];
          const signedY = y * upSign;
          if (signedY > neckBand * 0.5) {
            currentLower++;
            continue;
          }
          if (Math.abs(y) <= neckBand) {
            const ahead = currentLower - desiredPassed;
            if (remainingSec > 0.05 && (ahead > targetFlowPerSec * 0.25 || passedCount >= maxPassThisStep)) {
              if (vy[i] * upSign > 0) vy[i] *= 0.25;
            } else {
              const sVy = Math.min(maxNeckSpeed, Math.max(0.05, vy[i] * upSign));
              vy[i] = sVy * upSign;
              passedCount++;
            }
            const spreadDir = ((i & 1) === 0 ? 1 : -1);
            const maxX = Math.max(0.2, neckHalfW - grainRadius * 0.6);
            if (Math.abs(px[i]) > maxX) {
              px[i] = Math.sign(px[i]) * maxX;
            } else {
              vx[i] += spreadDir * 0.015;
            }
            vx[i] *= 0.88;
          }
        }
      }

      function resolveGrainRadius() {
        if (customGrainSize !== null) return customGrainSize;
        if (grainCount <= 5000) return 1.8;
        if (grainCount <= 15000) return 1.2;
        if (grainCount <= 35000) return 0.8;
        return 0.6;
      }

      function updateCountUI() {
        const cnt = simMode === 'hourglass' ? grainCount : activeGrainCount;
        const statTotal = document.getElementById('stat-total');
        const labelCount = document.getElementById('label-count');
        if (statTotal) statTotal.textContent = `${cnt.toLocaleString()}粒`;
        if (labelCount) {
          labelCount.textContent = simMode === 'hourglass'
            ? `${grainCount.toLocaleString()} 粒`
            : `${activeGrainCount.toLocaleString()} 粒 (無制限)`;
        }
      }

      function initParticles() {
        grainRadius = resolveGrainRadius();
        document.getElementById('slider-size').value = grainRadius.toFixed(1);
        document.getElementById('val-size').textContent = `${grainRadius.toFixed(1)} px`;

        arrayCapacity = grainCount;
        px = new Float32Array(arrayCapacity);
        py = new Float32Array(arrayCapacity);
        vx = new Float32Array(arrayCapacity);
        vy = new Float32Array(arrayCapacity);
        pColor = new Uint32Array(arrayCapacity);
        pSide = new Int8Array(arrayCapacity);
        pState = new Uint8Array(arrayCapacity);
        pSleepTimer = new Uint8Array(arrayCapacity);
        gridNext = new Int32Array(arrayCapacity);

        meshGrid.fill(0);
        triOcc.fill(0);
        triVx.fill(0);
        triVy.fill(0);
        if (typeof triFall !== 'undefined' && triFall) triFall.fill(0);
        settledCount = 0;
        lastWakeTheta = theta;
        rebuildSpatialGrid();

        const pal = MATERIALS[currentMat].palette;
        const d = grainRadius * 2;
        const stepX = d * 1.15;
        const stepY = d * 1.05;

        if (simMode === 'hourglass') {
          activeGrainCount = grainCount;
          hourglassTotalPourable = grainCount;
          hourglassElapsedSec = 0;
          lastHourglassTickMs = performance.now();
          syncHourglassDurationUI();

          let filled = 0;
          if (hourglassStyle === 'practical') {
            // 実用モード：物理演算を使わず、上部の砂を均一に並べる
            for (let y = -20; y > -HALF_H + d * 2 && filled < grainCount; y -= stepY) {
              const prof = getWallProfile(y);
              const maxW = Math.max(0.5, prof.r - grainRadius * 1.6);
              const rowOffset = ((Math.round(y / stepY) & 1) * 0.5) * stepX;
              for (let x = -maxW + rowOffset; x <= maxW && filled < grainCount; x += stepX) {
                px[filled] = x;
                py[filled] = y;
                vx[filled] = 0;
                vy[filled] = 0;
                const c = pal[filled % pal.length];
                pColor[filled] = (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
                filled++;
              }
            }
            while (filled < grainCount) {
              const y = -HALF_H + 16 + ((filled * 17) % Math.max(20, HALF_H - 36));
              const prof = getWallProfile(y);
              const maxW = Math.max(0.5, prof.r - grainRadius * 1.6);
              px[filled] = (((filled * 37) % 200) / 100 - 1) * maxW;
              py[filled] = y;
              vx[filled] = 0;
              vy[filled] = 0;
              const c = pal[filled % pal.length];
              pColor[filled] = (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
              filled++;
            }
          } else {
            for (let y = -18; y > -HALF_H + d * 2 && filled < grainCount; y -= stepY) {
              const prof = getWallProfile(y);
              const maxW = Math.max(0.5, prof.r - grainRadius * 1.6);
              const rowOffset = ((Math.round(y / stepY) & 1) * 0.5) * stepX;
              for (let x = -maxW + rowOffset; x <= maxW && filled < grainCount; x += stepX) {
                px[filled] = x + (Math.random() - 0.5) * 0.35;
                py[filled] = y + (Math.random() - 0.5) * 0.35;
                vx[filled] = 0;
                vy[filled] = 0;
                const c = pal[Math.floor(Math.random() * pal.length)];
                const j = Math.floor((Math.random() - 0.5) * 18);
                pColor[filled] = (255 << 24) | (Math.max(0, Math.min(255, c[2] + j)) << 16) | (Math.max(0, Math.min(255, c[1] + j)) << 8) | Math.max(0, Math.min(255, c[0] + j));
                filled++;
              }
            }
            while (filled < grainCount) {
              const y = -HALF_H + 16 + Math.random() * (HALF_H - 36);
              const prof = getWallProfile(y);
              const maxW = Math.max(0.5, prof.r - grainRadius * 1.6);
              px[filled] = (Math.random() * 2 - 1) * maxW;
              py[filled] = y;
              vx[filled] = 0;
              vy[filled] = 0;
              const c = pal[Math.floor(Math.random() * pal.length)];
              pColor[filled] = (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
              filled++;
            }
          }
        } else if (simMode === 'playground') {
          activeGrainCount = Math.min(grainCount, 3000);
          for (let i = 0; i < activeGrainCount; i++) {
            px[i] = (Math.random() - 0.5) * (PG_HALF_W * 0.7);
            py[i] = -PG_HALF_H + 20 + Math.random() * 80;
            vx[i] = (Math.random() - 0.5) * 0.5;
            vy[i] = 0;
            const c = pal[Math.floor(Math.random() * pal.length)];
            pColor[i] = (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
          }
        } else {
          activeGrainCount = 0;
        }
        updateCountUI();
      }

      function ensureCapacity(needed) {
        if (needed <= arrayCapacity) return;
        const newCap = Math.max(needed, arrayCapacity * 2);
        function growF32(arr) { const n = new Float32Array(newCap); n.set(arr); return n; }
        function growU32(arr) { const n = new Uint32Array(newCap); n.set(arr); return n; }
        function growI8(arr) { const n = new Int8Array(newCap); n.set(arr); return n; }
        function growU8(arr) { const n = new Uint8Array(newCap); n.set(arr); return n; }
        px = growF32(px); py = growF32(py);
        vx = growF32(vx); vy = growF32(vy);
        pColor = growU32(pColor);
        pSide = growI8(pSide);
        pState = growU8(pState);
        pSleepTimer = growU8(pSleepTimer);
        gridNext = new Int32Array(newCap);
        arrayCapacity = newCap;
        if (window.Sim) {
          window.Sim.px = px; window.Sim.py = py;
          window.Sim.vx = vx; window.Sim.vy = vy;
          window.Sim.pColor = pColor; window.Sim.pState = pState;
          window.Sim.pSleepTimer = pSleepTimer; window.Sim.pSide = pSide;
          window.Sim.gridNext = gridNext; window.Sim.arrayCapacity = arrayCapacity;
        }
      }

      function applyMaterialColors() {
        const pal = MATERIALS[currentMat].palette;
        for (let i = 0; i < activeGrainCount; i++) {
          const c = pal[Math.floor(Math.random() * pal.length)];
          const j = Math.floor((Math.random() - 0.5) * 18);
          pColor[i] = (255 << 24) | (Math.max(0, Math.min(255, c[2] + j)) << 16) | (Math.max(0, Math.min(255, c[1] + j)) << 8) | Math.max(0, Math.min(255, c[0] + j));
        }
      }

      function invalidatePgSpecial() {
        pgExitCache = null;
        pgSpecialDirty = true;
      }

      function drawPgBrush(grid, cx, cy, rad, val) {
        const isWallGrid = grid === pgWallGrid;
        if (isWallGrid) { wallFieldDirty = true; invalidatePgSpecial(); }
        const halfW = SIM_W * 0.5;
        const halfH = SIM_H * 0.5;
        const mx0 = Math.floor((cx - rad + halfW) / MESH_STEP);
        const mx1 = Math.ceil((cx + rad + halfW) / MESH_STEP);
        const my0 = Math.floor((cy - rad + halfH) / MESH_STEP);
        const my1 = Math.ceil((cy + rad + halfH) / MESH_STEP);
        const rSq = rad * rad;
        for (let my = my0; my <= my1; my++) {
          if (my < 1 || my >= MESH_H - 1) continue;
          const wy = my * MESH_STEP - halfH;
          const dy = wy - cy;
          const row = my * MESH_W;
          for (let mx = mx0; mx <= mx1; mx++) {
            if (mx < 1 || mx >= MESH_W - 1) continue;
            const wx = mx * MESH_STEP - halfW;
            const dx = wx - cx;
            if (dx * dx + dy * dy <= rSq) {
              grid[row + mx] = val;
              // 壁の描画・消去は特殊ブロックも上書きする
              if (isWallGrid) pgSpecialGrid[row + mx] = 0;
            }
          }
        }
      }

      function drawPgLine(x0, y0, x1, y1, rad) {
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          drawPgBrush(pgWallGrid, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, rad, 1);
        }
      }

      // ---- デスポーン壁 / テレポートブロック ----
      function isPgSpecialTool(toolName) {
        return Object.prototype.hasOwnProperty.call(PG_SP_BY_TOOL, toolName);
      }

      // ブラシ円内に特殊ブロックを置く。デスポーン壁は実体の壁も兼ねる（粒子を止めて消す）。
      // テレポートは非実体（粒子は通り抜ける）。
      function paintPgSpecial(toolName, cx, cy, rad) {
        const code = PG_SP_BY_TOOL[toolName];
        if (!code) return;
        const isDespawn = code === PG_SP.despawn;
        const halfW = SIM_W * 0.5;
        const halfH = SIM_H * 0.5;
        const mx0 = Math.floor((cx - rad + halfW) / MESH_STEP);
        const mx1 = Math.ceil((cx + rad + halfW) / MESH_STEP);
        const my0 = Math.floor((cy - rad + halfH) / MESH_STEP);
        const my1 = Math.ceil((cy + rad + halfH) / MESH_STEP);
        const rSq = rad * rad;
        for (let my = my0; my <= my1; my++) {
          if (my < 1 || my >= MESH_H - 1) continue;
          const dy = my * MESH_STEP - halfH - cy;
          const row = my * MESH_W;
          for (let mx = mx0; mx <= mx1; mx++) {
            if (mx < 1 || mx >= MESH_W - 1) continue;
            const dx = mx * MESH_STEP - halfW - cx;
            if (dx * dx + dy * dy > rSq) continue;
            pgSpecialGrid[row + mx] = code;
            pgWallGrid[row + mx] = isDespawn ? 1 : 0;
          }
        }
        wallFieldDirty = true;
        invalidatePgSpecial();
      }

      // 点（丸）を千鳥状に置く。格子はワールド座標に固定するので、同じ場所を何度なぞっても重ならない。
      //   # # # #
      //    # # # #
      //   # # # #
      const PG_DOT = { radius: 4, dx: 14, dy: 12 };
      function paintPgDots(cx, cy, rad) {
        const { radius, dx, dy } = PG_DOT;
        const jMin = Math.floor((cy - rad) / dy), jMax = Math.ceil((cy + rad) / dy);
        const rSq = rad * rad;
        for (let j = jMin; j <= jMax; j++) {
          const y = j * dy;
          const offset = (j & 1) ? dx * 0.5 : 0;
          const kMin = Math.floor((cx - rad - offset) / dx), kMax = Math.ceil((cx + rad - offset) / dx);
          for (let k = kMin; k <= kMax; k++) {
            const x = k * dx + offset;
            const ddx = x - cx, ddy = y - cy;
            if (ddx * ddx + ddy * ddy > rSq) continue;
            drawPgBrush(pgWallGrid, x, y, radius, 1);
          }
        }
      }

      function paintPgDotsLine(x0, y0, x1, y1, rad) {
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 4));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          paintPgDots(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, rad);
        }
      }

      function paintPgSpecialLine(toolName, x0, y0, x1, y1, rad) {
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          paintPgSpecial(toolName, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, rad);
        }
      }

      function getPgExitCells(exitCode) {
        if (!pgExitCache) {
          pgExitCache = { [PG_SP.outA]: [], [PG_SP.outB]: [] };
          for (let k = 0; k < pgSpecialGrid.length; k++) {
            const v = pgSpecialGrid[k];
            if (v === PG_SP.outA || v === PG_SP.outB) pgExitCache[v].push(k);
          }
        }
        return pgExitCache[exitCode];
      }

      // 粒子 i を削除（末尾の粒子と入れ替えて詰める）
      function removeGrainAt(i) {
        if (pState[i] === 1 || pState[i] === 2) {
          if (settledCount > 0) settledCount--;
        }
        const last = activeGrainCount - 1;
        if (i !== last) {
          px[i] = px[last]; py[i] = py[last];
          vx[i] = vx[last]; vy[i] = vy[last];
          pColor[i] = pColor[last]; pSide[i] = pSide[last];
          pState[i] = pState[last]; pSleepTimer[i] = pSleepTimer[last];
        }
        activeGrainCount = last;
      }

      function wakeGrainAt(i) {
        if (pState[i] === 1 || pState[i] === 2) {
          if (settledCount > 0) settledCount--;
        }
        pState[i] = 0;
        pSleepTimer[i] = 0;
      }

      // 粒子ごとに: デスポーン壁への接触で削除 / テレポート入口に入ったら対応する出口へ移動
      function refreshPgSpecialFlags() {
        pgHasSpecial = false;
        pgHasDespawn = false;
        for (let k = 0; k < pgSpecialGrid.length; k++) {
          const v = pgSpecialGrid[k];
          if (v !== 0) pgHasSpecial = true;
          if (v === PG_SP.despawn) { pgHasDespawn = true; break; }
        }
        pgSpecialDirty = false;
      }

      function processPgSpecialBlocks() {
        if (pgSpecialDirty) refreshPgSpecialFlags();
        if (!pgHasSpecial) return; // 特殊ブロックが無ければ何もしない（通常時の負荷ゼロ）
        const halfW = SIM_W * 0.5;
        const halfH = SIM_H * 0.5;
        const before = activeGrainCount;
        for (let i = activeGrainCount - 1; i >= 0; i--) {
          const mx = ((px[i] + halfW) / MESH_STEP) | 0;
          const my = ((py[i] + halfH) / MESH_STEP) | 0;
          if (mx < 0 || mx >= MESH_W || my < 0 || my >= MESH_H) continue;
          const sp = pgSpecialGrid[my * MESH_W + mx];

          if (sp === PG_SP.inA || sp === PG_SP.inB) {
            const exits = getPgExitCells(sp === PG_SP.inA ? PG_SP.outA : PG_SP.outB);
            if (!exits.length) continue;
            const k = exits[(Math.random() * exits.length) | 0];
            const ex = (k % MESH_W) * MESH_STEP - halfW + MESH_STEP * 0.5;
            const ey = ((k / MESH_W) | 0) * MESH_STEP - halfH + MESH_STEP * 0.5;
            px[i] = ex + (Math.random() - 0.5) * 0.5;
            py[i] = ey + (Math.random() - 0.5) * 0.5;
            wakeGrainAt(i);
            continue;
          }

          // 接触判定は周囲3x3セル（壁の押し出し処理より前に検出するため）
          let touching = false;
          if (pgHasDespawn) for (let oy = -1; oy <= 1 && !touching; oy++) {
            const yy = my + oy;
            if (yy < 1 || yy >= MESH_H - 1) continue;
            for (let ox = -1; ox <= 1; ox++) {
              const xx = mx + ox;
              if (xx < 1 || xx >= MESH_W - 1) continue;
              if (pgSpecialGrid[yy * MESH_W + xx] === PG_SP.despawn) { touching = true; break; }
            }
          }
          if (touching) removeGrainAt(i);
        }
        if (activeGrainCount !== before) updateCountUI();
      }

      function initPlaygroundStarterWalls() {
        pgWallGrid.fill(0); pgSpecialGrid.fill(0); invalidatePgSpecial(); wallFieldDirty = true;
        const w = PG_HALF_W * 0.7;
        drawPgLine(-w, -80, -25, -20, 6);
        drawPgLine(w, -30, 25, 30, 6);
        drawPgLine(-w * 0.85, 70, -30, 130, 6);
        drawPgLine(w * 0.85, 110, 30, 170, 6);
      }
      function initSnowStarterWalls() {
        const h = window.ModeHandlers && window.ModeHandlers['snow'];
        if (!h || typeof h['initSnowStarterWalls'] !== 'function') return;
        return h['initSnowStarterWalls'].apply(null, arguments);
      }



      function rebuildWallPushField() {
        if (wallPushX.length !== MESH_W * MESH_H) {
          wallPushX = new Int8Array(MESH_W * MESH_H);
          wallPushY = new Int8Array(MESH_W * MESH_H);
        }
        wallPushX.fill(0);
        wallPushY.fill(0);
        for (let my = 1; my < MESH_H - 1; my++) {
          const row = my * MESH_W;
          for (let mx = 1; mx < MESH_W - 1; mx++) {
            const id = row + mx;
            if (pgWallGrid[id] !== 1) continue;
            let sx = 0, sy = 0;
            for (let oy = -1; oy <= 1; oy++) {
              for (let ox = -1; ox <= 1; ox++) {
                if (ox === 0 && oy === 0) continue;
                if (pgWallGrid[(my + oy) * MESH_W + (mx + ox)] === 0) {
                  sx += ox; sy += oy;
                }
              }
            }
            if (sx === 0 && sy === 0) sy = -1;
            const len = Math.hypot(sx, sy) || 1;
            wallPushX[id] = (sx / len * 127) | 0;
            wallPushY[id] = (sy / len * 127) | 0;
          }
        }
        wallFieldDirty = false;
      }

      function wakeInRadius(cx, cy, rad) {
        if (settledCount === 0) return;
        const rSq = rad * rad;
        drawPgBrush(meshGrid, cx, cy, rad + 4, 0);
        const halfW = SIM_W * 0.5;
        const halfH = SIM_H * 0.5;
        const c0 = Math.max(0, Math.floor((cx - rad + halfW) / TRI_STEP));
        const c1 = Math.min(TRI_W - 1, Math.ceil((cx + rad + halfW) / TRI_STEP));
        const r0 = Math.max(0, Math.floor((cy - rad + halfH) / TRI_STEP));
        const r1 = Math.min(TRI_H - 1, Math.ceil((cy + rad + halfH) / TRI_STEP));
        for (let ty = r0; ty <= r1; ty++) {
          for (let tx = c0; tx <= c1; tx++) {
            triOcc[(ty * TRI_W + tx) * 2] = 0;
            triOcc[(ty * TRI_W + tx) * 2 + 1] = 0;
          }
        }
        for (let i = 0; i < activeGrainCount; i++) {
          if (pState[i] === 1 || pState[i] === 2) {
            const dx = px[i] - cx;
            const dy = py[i] - cy;
            if (dx * dx + dy * dy <= rSq) {
              pState[i] = 0;
              pSleepTimer[i] = 0;
              settledCount = Math.max(0, settledCount - 1);
            }
          }
        }
      }

      function spawnSandAt(cx, cy, rad) {
        const pal = (simMode === 'snow') ? MATERIALS.snow.palette : MATERIALS[currentMat].palette;
        const perTick = Math.min(55, Math.max(14, Math.floor(rad * 2.0)));
        ensureCapacity(activeGrainCount + perTick);
        for (let k = 0; k < perTick; k++) {
          const ang = Math.random() * Math.PI * 2;
          const dist = Math.sqrt(Math.random()) * rad * 0.85;
          const sx = Math.max(-PG_HALF_W + grainRadius * 2, Math.min(PG_HALF_W - grainRadius * 2, cx + Math.cos(ang) * dist));
          const sy = Math.max(-PG_HALF_H + grainRadius * 2, Math.min(PG_HALF_H - grainRadius * 2, cy + Math.sin(ang) * dist));
          const mx = Math.floor((sx + SIM_W * 0.5) / MESH_STEP);
          const my = Math.floor((sy + SIM_H * 0.5) / MESH_STEP);
          if (mx >= 0 && mx < MESH_W && my >= 0 && my < MESH_H && pgWallGrid[my * MESH_W + mx] === 1) continue;

          const idx = activeGrainCount++;
          px[idx] = sx; py[idx] = sy;
          vx[idx] = (Math.random() - 0.5) * 0.8;
          vy[idx] = 0.4 + Math.random() * 0.6;
          pState[idx] = 0; pSleepTimer[idx] = 0;
          const c = pal[Math.floor(Math.random() * pal.length)];
          const j = Math.floor((Math.random() - 0.5) * 18);
          pColor[idx] = (255 << 24) | (Math.max(0, Math.min(255, c[2] + j)) << 16) | (Math.max(0, Math.min(255, c[1] + j)) << 8) | Math.max(0, Math.min(255, c[0] + j));
        }
      }
      function spawnSnowfall() {
        const h = window.ModeHandlers && window.ModeHandlers['snow'];
        if (!h || typeof h['spawnSnowfall'] !== 'function') return;
        return h['spawnSnowfall'].apply(null, arguments);
      }

      function applyPlaygroundTool() {
        const h = window.ModeHandlers && window.ModeHandlers['playground'];
        if (!h || typeof h['applyPlaygroundTool'] !== 'function') return;
        return h['applyPlaygroundTool'].apply(null, arguments);
      }


      function gpuIntegrateParticles(gx, gy, drag, wind) {
        if (renderBackend !== 'gpu' || !window.SimGPU || !window.SimGPU.enabled || !window.SimGPU.physicsEnabled) {
          return false;
        }
        // 雪は積み上げ精度優先で CPU 専用
        if (simMode === 'snow') return false;
        if (activeGrainCount <= 0) return false;
        const bx = (simMode === 'hourglass') ? (SIM_W * 0.5) : PG_HALF_W;
        const by = (simMode === 'hourglass') ? HALF_H : PG_HALF_H;
        window.SimGPU.uploadFromArrays(px, py, vx, vy, pState, activeGrainCount);
        window.SimGPU.step({
          mode: 'sand',
          dt: 1 / 60,
          drag: drag != null ? drag : 0.96,
          gx: gx || 0,
          gy: gy || 0,
          wind: wind || 0,
          minX: -bx + grainRadius,
          maxX: bx - grainRadius,
          minY: -by + grainRadius,
          maxY: by - grainRadius,
        });
        window.SimGPU.downloadToArrays(px, py, vx, vy, pState, activeGrainCount);
        return true;
      }
      function stepSnowPhysics() {
        const h = window.ModeHandlers && window.ModeHandlers['snow'];
        if (!h || typeof h['stepSnowPhysics'] !== 'function') return;
        return h['stepSnowPhysics'].apply(null, arguments);
      }

      function stepPracticalHourglass() {
        const h = window.ModeHandlers && window.ModeHandlers['hourglass'];
        if (!h || typeof h['stepPracticalHourglass'] !== 'function') return;
        return h['stepPracticalHourglass'].apply(null, arguments);
      }


      function stepPhysics() {
        if (simMode === 'snow') {
          stepSnowPhysics();
          return;
        }
        if (simMode === 'hourglass' && hourglassStyle === 'practical') {
          return;
        }

        const mat = MATERIALS[currentMat];
        const friction = mat.friction;
        const restitution = mat.restitution;
        const d = grainRadius * 2;
        const dSq = d * d;

        if (!isDragging && !planarMode) {
          const diff = targetTheta - theta;
          omega = omega * 0.80 + diff * 0.14;
          theta += omega;
        } else if (planarMode) {
          theta = 0;
          omega = 0;
        }

        const baseG = 0.24 * gravityG / substeps;
        const useMotion = gyroEnabled && (gyroSensorMode === 'motion' || gyroSensorMode === 'both' || gyroSensorMode === 'orientation');
        const extraAx = useMotion ? (gyroAccelX * 0.14) / substeps : 0;
        const extraAy = useMotion ? (gyroAccelY * 0.14) / substeps : 0;
        let gx = planarMode ? extraAx : (baseG * Math.sin(theta) + extraAx);
        let gy = planarMode ? extraAy : (baseG * Math.cos(theta) + extraAy);
        // 向きモード（砂時計以外）: 傾き角の制限を受けず、逆さなら重力も上向きになる
        if (simMode !== 'hourglass' && !planarMode && gyroEnabled && (gyroSensorMode === 'orientation' || gyroSensorMode === 'both')) {
          gx = baseG * gyroGravK * gyroGravX;
          gy = baseG * gyroGravK * gyroGravY;
        } else if (simMode !== 'hourglass' && !planarMode && gyroEnabled && gyroSensorMode === 'motion') {
          // 加速度センサーだけのとき: 基本重力は使わず、センサーの向きだけで決める（平面=0、逆さ=反転）
          gx = baseG * gyroAccelX;
          gy = baseG * gyroAccelY;
        }

        if (Math.abs(theta - lastWakeTheta) > 0.025) {
          wakeAllGrains();
          lastWakeTheta = theta;
        }

        const halfW = SIM_W * 0.5;
        const halfH = SIM_H * 0.5;
        const invCell = 1 / cellSize;
        const gLen = Math.hypot(gx, gy) || 1;
        const gDirX = gx / gLen;
        const gDirY = gy / gLen;
        const upSign = Math.cos(theta) >= 0 ? 1 : -1;

        // GPU 積分（サブステップの1回分相当をまとめて）。衝突は後段 CPU。
        const gpuSand = gpuIntegrateParticles(gx * substeps, gy * substeps, Math.pow(0.996, substeps), 0);
        const subCount = gpuSand ? 1 : substeps;

        for (let sub = 0; sub < subCount; sub++) {
          for (let i = 0; i < activeGrainCount; i++) {
            if (pState[i] !== 0) continue;
            let x = px[i];
            let y = py[i];
            let vx_i, vy_i;
            if (gpuSand) {
              vx_i = vx[i];
              vy_i = vy[i];
            } else {
              vx_i = vx[i] * 0.996 + gx;
              vy_i = vy[i] * 0.996 + gy;
            }

            if (!gpuSand) {
              const maxV = d * 1.4;
              const speedSq = vx_i * vx_i + vy_i * vy_i;
              if (speedSq > maxV * maxV) {
                const s = maxV / Math.sqrt(speedSq);
                vx_i *= s; vy_i *= s;
              }
              x += vx_i; y += vy_i;
            }

            if (simMode === 'hourglass') {
              const capY = HALF_H - grainRadius;
              if (y < -capY) { y = -capY; if (vy_i < 0) vy_i = -vy_i * restitution; vx_i *= (1 - friction * 0.5); }
              else if (y > capY) { y = capY; if (vy_i > 0) vy_i = -vy_i * restitution; vx_i *= (1 - friction * 0.5); }

              const prof = getWallProfile(y);
              const wallX = Math.max(0.2, prof.r - grainRadius);
              if (x > wallX) {
                x = wallX;
                if (vx_i > 0) vx_i = -vx_i * restitution;
                vy_i *= (1 - friction * 0.35);
              } else if (x < -wallX) {
                x = -wallX;
                if (vx_i < 0) vx_i = -vx_i * restitution;
                vy_i *= (1 - friction * 0.35);
              }
            } else {
              const bx = PG_HALF_W - grainRadius;
              const by = PG_HALF_H - grainRadius;
              if (x < -bx) { x = -bx; if (vx_i < 0) vx_i = -vx_i * restitution; vy_i *= (1 - friction * 0.4); }
              else if (x > bx) { x = bx; if (vx_i > 0) vx_i = -vx_i * restitution; vy_i *= (1 - friction * 0.4); }
              if (y < -by) { y = -by; if (vy_i < 0) vy_i = -vy_i * restitution; vx_i *= (1 - friction * 0.4); }
              else if (y > by) { y = by; if (vy_i > 0) vy_i = -vy_i * restitution; vx_i *= (1 - friction * 0.4); }

              // 壁: 近傍の空き方向へ押し出し（貫通対策・複数回）
              // 壁: 事前計算押し出し場で O(1)
              if (wallFieldDirty) rebuildWallPushField();
              for (let pass = 0; pass < 2; pass++) {
                const wmx = (x + halfW) / MESH_STEP | 0;
                const wmy = (y + halfH) / MESH_STEP | 0;
                if (wmx < 0 || wmx >= MESH_W || wmy < 0 || wmy >= MESH_H) break;
                const wid = wmy * MESH_W + wmx;
                if (pgWallGrid[wid] !== 1) break;
                let nx = wallPushX[wid] / 127;
                let ny = wallPushY[wid] / 127;
                nx -= gDirX * 0.2;
                ny -= gDirY * 0.2;
                const len = Math.hypot(nx, ny) || 1;
                nx /= len; ny /= len;
                x += nx * MESH_STEP;
                y += ny * MESH_STEP;
                const vn = vx_i * nx + vy_i * ny;
                if (vn < 0) {
                  vx_i -= (1 + restitution * 0.55) * vn * nx;
                  vy_i -= (1 + restitution * 0.55) * vn * ny;
                }
                vx_i *= (1 - friction * 0.2);
                vy_i *= (1 - friction * 0.2);
              }
            }

            const tIdx = getTriIndex(x, y);
            if (tIdx >= 0 && triOcc[tIdx] === 1) {
              y -= TRI_STEP * 0.45;
              vx_i *= 0.4; vy_i *= 0.25;
            }

            px[i] = x; py[i] = y;
            vx[i] = vx_i; vy[i] = vy_i;
          }

          if (simMode === 'hourglass') {
            applyHourglassTimePace();
          }

          if (clusterMode) {
            clCount.fill(0); clVx.fill(0); clVy.fill(0);
            const invCl = 1 / CL_STEP;
            for (let i = 0; i < activeGrainCount; i++) {
              if (pState[i] !== 0) continue;
              let cx = Math.floor((px[i] + halfW) * invCl) + 1;
              let cy = Math.floor((py[i] + halfH) * invCl) + 1;
              if (cx < 1) cx = 1; else if (cx >= CL_W - 1) cx = CL_W - 2;
              if (cy < 1) cy = 1; else if (cy >= CL_H - 1) cy = CL_H - 2;
              const cell = cy * CL_W + cx;
              clCount[cell]++; clVx[cell] += vx[i]; clVy[cell] += vy[i];
            }
            const maxTargetDensity = Math.max(2, (CL_STEP * CL_STEP) / (d * d * 0.95));
            const pressureK = 0.085;
            const viscBlend = friction * 0.22;
            for (let i = 0; i < activeGrainCount; i++) {
              if (pState[i] !== 0) continue;
              let cx = Math.floor((px[i] + halfW) * invCl) + 1;
              let cy = Math.floor((py[i] + halfH) * invCl) + 1;
              if (cx < 1) cx = 1; else if (cx >= CL_W - 1) cx = CL_W - 2;
              if (cy < 1) cy = 1; else if (cy >= CL_H - 1) cy = CL_H - 2;
              const cell = cy * CL_W + cx;
              const cnt = clCount[cell];
              const gx_d = Math.max(-6, Math.min(6, clCount[cell + 1] - clCount[cell - 1]));
              const gy_d = Math.max(-6, Math.min(6, clCount[cell + CL_W] - clCount[cell - CL_W]));
              const over = cnt > maxTargetDensity ? Math.min(0.25, (cnt - maxTargetDensity) * 0.025) : 0;
              vx[i] -= gx_d * (pressureK + over);
              vy[i] -= gy_d * (pressureK + over);
              px[i] -= gx_d * 0.09;
              py[i] -= gy_d * 0.09;
              if (cnt > 1) {
                vx[i] += (clVx[cell] / cnt - vx[i]) * viscBlend;
                vy[i] += (clVy[cell] / cnt - vy[i]) * viscBlend;
              }
            }
          } else {
            gridHead.fill(-1);
            for (let i = 0; i < activeGrainCount; i++) {
              if (pState[i] !== 0) continue;
              let cx = Math.floor((px[i] + halfW) * invCell) + 1;
              let cy = Math.floor((py[i] + halfH) * invCell) + 1;
              if (cx < 1) cx = 1; else if (cx >= gridCols - 1) cx = gridCols - 2;
              if (cy < 1) cy = 1; else if (cy >= gridRows - 1) cy = gridRows - 2;
              const cell = cy * gridCols + cx;
              gridNext[i] = gridHead[cell];
              gridHead[cell] = i;
            }

            const fricFactor = friction * 0.35;
            const solverIters = strictMode ? 2 : 1;
            const sepFactor = 0.5;
            // 無制限粒数でも近傍上限で O(近傍) に閉じる（厳密も上限付き）
            // 近傍セル探索の上限（非厳密は少なめ＝軽量）
            const maxCellChecks = strictMode ? 40 : 6;
            // 非厳密: 粒子を COLLIDE_SLICES 分割し、フレームごとに1組だけ衝突解決（軽量化）
            const phase = physicsFrame % COLLIDE_SLICES;

            for (let iter = 0; iter < solverIters; iter++) {
              const doVelocity = (iter === 0);
              for (let i = 0; i < activeGrainCount; i++) {
                if (pState[i] !== 0) continue;
                // 非厳密はフレームごとに半分だけ衝突解決（負荷 ~1/2）
                if (!strictMode && (i % COLLIDE_SLICES) !== phase) continue;
                let cx = Math.floor((px[i] + halfW) * invCell) + 1;
                let cy = Math.floor((py[i] + halfH) * invCell) + 1;
                if (cx < 1) cx = 1; else if (cx >= gridCols - 1) cx = gridCols - 2;
                if (cy < 1) cy = 1; else if (cy >= gridRows - 1) cy = gridRows - 2;

                for (let dy = -1; dy <= 1; dy++) {
                  const rowOff = (cy + dy) * gridCols;
                  for (let dx = -1; dx <= 1; dx++) {
                    let j = gridHead[rowOff + cx + dx];
                    let cellChecks = 0;
                    while (j !== -1 && cellChecks < maxCellChecks) {
                      cellChecks++;
                      if (j > i) {
                        const rx = px[j] - px[i];
                        const ry = py[j] - py[i];
                        const distSq = rx * rx + ry * ry;
                        if (distSq < dSq) {
                          let dist, nx, ny;
                          if (distSq > 0.00001) { dist = Math.sqrt(distSq); nx = rx / dist; ny = ry / dist; }
                          else { dist = 0; const ang = ((i * 2654435761) & 1023) * 0.006135923; nx = Math.cos(ang); ny = Math.sin(ang); }
                          const overlap = (d - dist) * sepFactor;
                          px[i] -= nx * overlap; py[i] -= ny * overlap;
                          px[j] += nx * overlap; py[j] += ny * overlap;

                          if (doVelocity) {
                            const rvx = vx[j] - vx[i];
                            const rvy = vy[j] - vy[i];
                            const vn = rvx * nx + rvy * ny;
                            if (vn < 0) {
                              const impN = -(1 + restitution) * vn * 0.5;
                              const tx = -ny, ty = nx;
                              const impT = -(rvx * tx + rvy * ty) * fricFactor * 0.5;
                              const fx = impN * nx + impT * tx;
                              const fy = impN * ny + impT * ty;
                              vx[i] -= fx; vy[i] -= fy;
                              vx[j] += fx; vy[j] += fy;
                            }
                          }
                        }
                      }
                      j = gridNext[j];
                    }
                  }
                }
              }
            }
          }

          const capYPost = (simMode === 'hourglass' ? HALF_H : PG_HALF_H) - grainRadius;
          for (let i = 0; i < activeGrainCount; i++) {
            if (pState[i] !== 0) continue;
            if (py[i] < -capYPost) py[i] = -capYPost;
            else if (py[i] > capYPost) py[i] = capYPost;

            if (simMode === 'hourglass') {
              const prof = getWallProfile(py[i]);
              const wallX = Math.max(0.2, prof.r - grainRadius);
              if (px[i] > wallX) px[i] = wallX;
              else if (px[i] < -wallX) px[i] = -wallX;
            } else {
              const bx = PG_HALF_W - grainRadius;
              if (px[i] > bx) px[i] = bx;
              else if (px[i] < -bx) px[i] = -bx;
            }

            // 定着: 砂時計は従来どおり。PG は床に「貼り付き」すぎないよう厳しめ
            const canSettleZone = (simMode === 'hourglass') ? (py[i] * upSign > 16) : true;
            if (sub === subCount - 1 && canSettleZone) {
              const spSq = vx[i] * vx[i] + vy[i] * vy[i];
              const settleSp = simMode === 'hourglass' ? 0.025 : 0.012;
              if (spSq < settleSp) {
                const nearBottom = simMode === 'hourglass'
                  ? (Math.abs(py[i]) > HALF_H - grainRadius * 3.5)
                  : (py[i] > PG_HALF_H - grainRadius * 4.5); // 床付近のみ（側面では定着しない）
                const tBelow = getTriIndex(px[i] + gDirX * (TRI_STEP * 0.7), py[i] + gDirY * (TRI_STEP * 0.7));
                const onMesh = (tBelow >= 0 && triOcc[tBelow] === 1);
                if (nearBottom || onMesh) {
                  pSleepTimer[i]++;
                  const need = simMode === 'hourglass' ? 12 : 22;
                  if (pSleepTimer[i] >= need) {
                    // PG: 粒子のまま休眠（メッシュに焼かない→床に固着して消えたように見えない）
                    pState[i] = 1; vx[i] = 0; vy[i] = 0;
                    if (simMode === 'hourglass') {
                      stampGrainToMesh(px[i], py[i], pColor[i]);
                    }
                    settledCount++;
                  }
                } else { pSleepTimer[i] = 0; }
              } else { pSleepTimer[i] = 0; }
            }
          }
        }
        // PG: デスポーン壁・テレポート（最終壁解決より前に判定する）
        if (simMode === 'playground') processPgSpecialBlocks();
        // PG: 最終壁解決（押し出し場・壁内のみ）
        if (simMode !== 'hourglass' && simMode !== 'snow') {
          if (wallFieldDirty) rebuildWallPushField();
          const halfW2 = SIM_W * 0.5;
          const halfH2 = SIM_H * 0.5;
          for (let i = 0; i < activeGrainCount; i++) {
            if (pState[i] === 2) continue;
            let x = px[i], y = py[i];
            const wmx0 = (x + halfW2) / MESH_STEP | 0;
            const wmy0 = (y + halfH2) / MESH_STEP | 0;
            if (wmx0 < 0 || wmx0 >= MESH_W || wmy0 < 0 || wmy0 >= MESH_H) continue;
            if (pgWallGrid[wmy0 * MESH_W + wmx0] !== 1) continue;
            for (let pass = 0; pass < 2; pass++) {
              const wmx = (x + halfW2) / MESH_STEP | 0;
              const wmy = (y + halfH2) / MESH_STEP | 0;
              if (wmx < 0 || wmx >= MESH_W || wmy < 0 || wmy >= MESH_H) break;
              const wid = wmy * MESH_W + wmx;
              if (pgWallGrid[wid] !== 1) break;
              let nx = wallPushX[wid] / 127;
              let ny = wallPushY[wid] / 127;
              const len = Math.hypot(nx, ny) || 1;
              nx /= len; ny /= len;
              x += nx * MESH_STEP;
              y += ny * MESH_STEP;
              if (pState[i] === 1) { pState[i] = 0; pSleepTimer[i] = 0; if (settledCount > 0) settledCount--; }
              vx[i] *= 0.55; vy[i] *= 0.55;
            }
            // 深く埋まった粒子: 押し出しが追いつかず壁の中で永久に動き続けるのを防ぐ。
            // 1) 押し出し方向に最寄りの空きセルへ移す  2) 近くに無ければ凍結（pState=2・壁を消すと起きる）
            {
              const cx0 = ((x + halfW2) / MESH_STEP) | 0;
              const cy0 = ((y + halfH2) / MESH_STEP) | 0;
              if (cx0 >= 1 && cx0 < MESH_W - 1 && cy0 >= 1 && cy0 < MESH_H - 1 && pgWallGrid[cy0 * MESH_W + cx0] === 1) {
                let found = false;
                const wid0 = cy0 * MESH_W + cx0;
                let dx = wallPushX[wid0], dy = wallPushY[wid0];
                if (dx === 0 && dy === 0) dy = -127;
                const dl = Math.hypot(dx, dy) || 1;
                dx /= dl; dy /= dl;
                for (let st = 1; st <= 48 && !found; st++) {
                  const tx = x + dx * st * 0.5 * MESH_STEP;
                  const ty = y + dy * st * 0.5 * MESH_STEP;
                  const tmx = ((tx + halfW2) / MESH_STEP) | 0;
                  const tmy = ((ty + halfH2) / MESH_STEP) | 0;
                  if (tmx < 1 || tmx >= MESH_W - 1 || tmy < 1 || tmy >= MESH_H - 1) break;
                  if (pgWallGrid[tmy * MESH_W + tmx] === 0) { x = tx; y = ty; found = true; }
                }
                if (!found) {
                  // 近傍（半径6セル）を探す。ここも無ければ凍結（毎フレームの無駄な探索を防ぐ）
                  search: for (let r = 1; r <= 6; r++) {
                    for (let oy = -r; oy <= r; oy++) {
                      for (let ox = -r; ox <= r; ox++) {
                        if (Math.max(Math.abs(ox), Math.abs(oy)) !== r) continue;
                        const tmx = cx0 + ox, tmy = cy0 + oy;
                        if (tmx < 1 || tmx >= MESH_W - 1 || tmy < 1 || tmy >= MESH_H - 1) continue;
                        if (pgWallGrid[tmy * MESH_W + tmx] === 0) {
                          x = tmx * MESH_STEP - halfW2 + MESH_STEP * 0.5;
                          y = tmy * MESH_STEP - halfH2 + MESH_STEP * 0.5;
                          found = true;
                          break search;
                        }
                      }
                    }
                  }
                }
                if (found) {
                  vx[i] *= 0.3; vy[i] *= 0.3;
                  if (pState[i] === 1) { pState[i] = 0; pSleepTimer[i] = 0; if (settledCount > 0) settledCount--; }
                } else {
                  vx[i] = 0; vy[i] = 0;
                  if (pState[i] === 0) { pState[i] = 2; settledCount++; }
                  px[i] = x; py[i] = y;
                  continue;
                }
              }
            }
            const bx = PG_HALF_W - grainRadius;
            const by = PG_HALF_H - grainRadius;
            if (x < -bx) x = -bx; else if (x > bx) x = bx;
            if (y < -by) y = -by; else if (y > by) y = by;
            px[i] = x; py[i] = y;
          }
        }

        physicsFrame++;
        stepTriangleMeshPhysics(gx, gy);
      }

      const MUDA = {
        count: 3000,
        drawLines: true,
        size: 2,
        minWidth: 0.5,
        maxWidth: 5.5,
        maxDist: 400,
        drag: 0.99,
        force: 1.8,
        swirl: 0.15,
        collision: false,
        audio: false,
        glow: 0
      };
      let mudaP = [];
      let mudaE = [];
      let mudaW = 0;
      let mudaH = 0;
      let mudaPtr = { x: -999, y: -999 };
      let mudaDown = false;
      let mudaShift = false;
      let mudaCtrl = false;
      let mudaSpace = false;
      let mudaLastTime = 0;
      let mudaFrames = 0;
      let mudaRecolorTheme = null;
      let mudaSoundHistory = [];
      let mudaLastSound = 0;
      let mudaDebugOn = false;
      function mudaRgbToHsv() {
        const h = window.ModeHandlers && window.ModeHandlers['muda'];
        if (!h || typeof h['mudaRgbToHsv'] !== 'function') return;
        return h['mudaRgbToHsv'].apply(null, arguments);
      }

      function mudaHsvNow() {
        const h = window.ModeHandlers && window.ModeHandlers['muda'];
        if (!h || typeof h['mudaHsvNow'] !== 'function') return;
        return h['mudaHsvNow'].apply(null, arguments);
      }

      function mudaApplyColor() {
        const h = window.ModeHandlers && window.ModeHandlers['muda'];
        if (!h || typeof h['mudaApplyColor'] !== 'function') return;
        return h['mudaApplyColor'].apply(null, arguments);
      }

      function mudaInit() {
        const h = window.ModeHandlers && window.ModeHandlers['muda'];
        if (!h || typeof h['mudaInit'] !== 'function') return;
        return h['mudaInit'].apply(null, arguments);
      }

      function mudaPlayBounce() {
        const h = window.ModeHandlers && window.ModeHandlers['muda'];
        if (!h || typeof h['mudaPlayBounce'] !== 'function') return;
        return h['mudaPlayBounce'].apply(null, arguments);
      }

      function mudaFrame() {
        const h = window.ModeHandlers && window.ModeHandlers['muda'];
        if (!h || typeof h['mudaFrame'] !== 'function') return;
        return h['mudaFrame'].apply(null, arguments);
      }

      function mudaResolveCollision() {
        const h = window.ModeHandlers && window.ModeHandlers['muda'];
        if (!h || typeof h['mudaResolveCollision'] !== 'function') return;
        return h['mudaResolveCollision'].apply(null, arguments);
      }


      const mudaPanel = document.getElementById('muda-panel');
      const mudaHero = document.getElementById('muda-hero');
      const mudaTitle = document.getElementById('m-h');
      const mudaHold = document.getElementById('muda-hold');
      const mudaDebugEl = document.getElementById('muda-debug');

      function resetMudaTransientState(clearParticles) {
        mudaDown = false; mudaShift = false; mudaCtrl = false; mudaSpace = false;
        mudaPtr.x = -999; mudaPtr.y = -999;
        if (clearParticles) { mudaP = []; mudaE = []; }
        document.querySelectorAll('.m-circle.m-active').forEach((btn) => btn.classList.remove('m-active'));
      }

      function mudaSetUI(on, clearParticlesOnHide) {
        const showMuda = (simMode === 'muda') && on;
        mudaHero.hidden = !showMuda;
        mudaHero.style.display = showMuda ? '' : 'none';
        if (!showMuda) {
          mudaPanel.hidden = true; mudaPanel.style.display = 'none';
          mudaHold.hidden = true; mudaHold.style.display = 'none';
          mudaDebugEl.hidden = true; mudaDebugEl.style.display = 'none';
          resetMudaTransientState(Boolean(clearParticlesOnHide));
          return;
        }
        mudaPanel.style.display = ''; mudaPanel.hidden = false;
        // デスクトップでも表示（キーバインドの視覚ガイド兼用）
        mudaHold.hidden = false; mudaHold.style.display = '';
        const push = document.getElementById('m-hold-push');
        const slow = document.getElementById('m-hold-slow');
        const strong = document.getElementById('m-hold-strong');
        if (push) { push.title = '反発 (Shift)'; push.setAttribute('data-key', 'Shift'); }
        if (slow) { slow.title = '減衰 (Space)'; slow.setAttribute('data-key', 'Space'); }
        if (strong) { strong.title = '強引力 (Ctrl)'; strong.setAttribute('data-key', 'Ctrl'); }
        mudaDebugEl.hidden = !mudaDebugOn; mudaDebugEl.style.display = mudaDebugOn ? '' : 'none';
      }

      function mudaBindHold(id, setter) {
        const btn = document.getElementById(id);
        const down = (e) => { ensureAudioReady(); if (e.cancelable) e.preventDefault(); setter(true); btn.classList.add('m-active'); };
        const up = () => { setter(false); btn.classList.remove('m-active'); };
        btn.addEventListener('pointerdown', down);
        btn.addEventListener('pointerup', up);
        btn.addEventListener('pointerleave', up);
        btn.addEventListener('pointercancel', up);
      }
      mudaBindHold('m-hold-push', (v) => { mudaShift = v; });
      mudaBindHold('m-hold-slow', (v) => { mudaSpace = v; });
      mudaBindHold('m-hold-strong', (v) => { mudaCtrl = v; });

      function mudaBind(id, handler) {
        document.getElementById(id).addEventListener('input', (e) => handler(e.target));
      }
      mudaBind('m-count', (el) => { MUDA.count = parseInt(el.value, 10); document.getElementById('m-val-count').textContent = MUDA.count; });
      mudaBind('m-drag', (el) => { MUDA.drag = parseFloat(el.value); document.getElementById('m-val-drag').textContent = MUDA.drag; });
      mudaBind('m-force', (el) => { MUDA.force = parseFloat(el.value); document.getElementById('m-val-force').textContent = MUDA.force; });
      mudaBind('m-swirl', (el) => { MUDA.swirl = parseFloat(el.value); document.getElementById('m-val-swirl').textContent = MUDA.swirl; });
      mudaBind('m-size', (el) => { MUDA.size = parseFloat(el.value); document.getElementById('m-val-size').textContent = `${MUDA.size}px`; });
      mudaBind('m-min-width', (el) => { MUDA.minWidth = parseFloat(el.value); document.getElementById('m-val-min-width').textContent = `${MUDA.minWidth}px`; });
      mudaBind('m-max-width', (el) => { MUDA.maxWidth = parseFloat(el.value); document.getElementById('m-val-max-width').textContent = `${MUDA.maxWidth}px`; });
      mudaBind('m-max-dist', (el) => { MUDA.maxDist = parseFloat(el.value); document.getElementById('m-val-max-dist').textContent = `${MUDA.maxDist}px`; });
      mudaBind('m-glow', (el) => { MUDA.glow = parseFloat(el.value); document.getElementById('m-val-glow').textContent = `${MUDA.glow}px`; });

      document.getElementById('m-collision').addEventListener('change', (e) => { MUDA.collision = e.target.checked; });
      document.getElementById('m-audio').addEventListener('change', (e) => {
        MUDA.audio = e.target.checked;
        if (MUDA.audio) { soundEnabled = true; document.getElementById('sound-label').textContent = '音ON'; ensureAudioReady(); }
      });
      document.getElementById('m-draw-lines').addEventListener('change', (e) => { MUDA.drawLines = e.target.checked; });
      document.getElementById('m-respawn').addEventListener('click', () => mudaInit());
      document.getElementById('m-close').addEventListener('click', () => { mudaPanel.hidden = true; mudaPanel.style.display = 'none'; });

      window.addEventListener('pointermove', (e) => {
        if (simMode !== 'muda') return;
        mudaPtr.x = e.clientX; mudaPtr.y = e.clientY;
        const nx = e.clientX / (mudaW || 1) - 0.5;
        const ny = e.clientY / (mudaH || 1) - 0.5;
        mudaTitle.style.setProperty('--mx', nx * 2);
        mudaTitle.style.setProperty('--my', ny * 2);
        mudaTitle.style.setProperty('--rx', `${nx * 14}deg`);
        mudaTitle.style.setProperty('--ry', `${-ny * 14}deg`);
      });

      window.addEventListener('pointerdown', (e) => {
        if (simMode !== 'muda') return;
        ensureAudioReady();
        mudaPtr.x = e.clientX; mudaPtr.y = e.clientY;
        if (e.target.closest && e.target.closest('#muda-panel, #muda-hold, #top-header, #toolbox-footer, #settings-panel')) return;
        mudaDown = true;
      });
      window.addEventListener('pointerup', () => { mudaDown = false; });


      function paintSnowTrianglesToBuffer() {
        // triOcc の各サブ三角を本当の三角形として塗る
        for (let cy = 0; cy < TRI_H; cy++) {
          const y0 = (cy * TRI_STEP) | 0;
          const y1 = y0 + TRI_STEP;
          for (let cx = 0; cx < TRI_W; cx++) {
            const base = (cy * TRI_W + cx) * 2;
            const x0 = (cx * TRI_STEP) | 0;
            const x1 = x0 + TRI_STEP;
            const diag = (cx + cy) & 1;
            for (let sub = 0; sub < 2; sub++) {
              if (triOcc[base + sub] === 0) continue;
              const col = triColor[base + sub] || 0xFFF0F7FF;
              for (let pyi = y0; pyi < y1; pyi++) {
                if (pyi < 0 || pyi >= SIM_H) continue;
                const row = pyi * SIM_W;
                const ly = pyi - y0;
                for (let pxi = x0; pxi < x1; pxi++) {
                  if (pxi < 0 || pxi >= SIM_W) continue;
                  const lx = pxi - x0;
                  let inside;
                  if (diag === 0) {
                    inside = (sub === 0) ? (lx + ly <= TRI_STEP) : (lx + ly >= TRI_STEP);
                  } else {
                    inside = (sub === 0) ? (lx >= ly) : (lx <= ly);
                  }
                  if (inside) buf32[row + pxi] = col;
                }
              }
            }
          }
        }
      }


      // ---- 壁レイヤ（画像キャッシュ）----
      let wallLayerCanvas = null;
      let wallLayerCtx = null;
      let wallLayerImg = null;
      let wallLayerBuf = null;
      const cssColorCache = new Map();
      let cssColorCtx = null;

      // CSS色 -> ImageData と同じ並び（little-endian の Uint32 = ABGR）
      function cssToU32(css) {
        if (cssColorCache.has(css)) return cssColorCache.get(css);
        if (!cssColorCtx) cssColorCtx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        cssColorCtx.clearRect(0, 0, 1, 1);
        cssColorCtx.fillStyle = css;
        cssColorCtx.fillRect(0, 0, 1, 1);
        const d = cssColorCtx.getImageData(0, 0, 1, 1).data;
        const u = ((d[3] << 24) | (d[2] << 16) | (d[1] << 8) | d[0]) >>> 0;
        cssColorCache.set(css, u);
        return u;
      }

      // 毎フレーム、壁・特殊ブロックを小さな画像に描き直して1回で転送する。
      // 画素数はメッシュ分（約2.2万）のみで、描画呼び出しは1回。
      function drawWallLayer(halfW, halfH) {
        const wallCss = isLightTheme ? '#475569' : ((simMode === 'snow') ? '#94a3b8' : '#64748b');
        if (!wallLayerCanvas || wallLayerCanvas.width !== MESH_W || wallLayerCanvas.height !== MESH_H) {
          wallLayerCanvas = document.createElement('canvas');
          wallLayerCanvas.width = MESH_W;
          wallLayerCanvas.height = MESH_H;
          wallLayerCtx = wallLayerCanvas.getContext('2d');
          wallLayerImg = wallLayerCtx.createImageData(MESH_W, MESH_H);
          wallLayerBuf = new Uint32Array(wallLayerImg.data.buffer);
        }
        const wallU = cssToU32(wallCss);
        const spU = [0];
        for (let k = 1; k < PG_SP_FILL.length; k++) spU.push(cssToU32(PG_SP_FILL[k]));
        const buf = wallLayerBuf;
        const wg = pgWallGrid;
        const sg = pgSpecialGrid;
        for (let my = 0; my < MESH_H; my++) {
          const row = my * MESH_W;
          const edgeRow = my < 1 || my >= MESH_H - 1;
          for (let mx = 0; mx < MESH_W; mx++) {
            const id = row + mx;
            if (edgeRow || mx < 1 || mx >= MESH_W - 1) { buf[id] = 0; continue; }
            const sp = sg[id];
            if (sp !== 0) buf[id] = spU[sp];
            else buf[id] = wg[id] === 1 ? wallU : 0;
          }
        }
        wallLayerCtx.putImageData(wallLayerImg, 0, 0);
        const prevSmoothing = ctx.imageSmoothingEnabled;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(wallLayerCanvas, -halfW, -halfH, MESH_W * MESH_STEP, MESH_H * MESH_STEP);
        ctx.imageSmoothingEnabled = prevSmoothing;
      }

      function render() {
        const halfW = SIM_W * 0.5;
        const halfH = SIM_H * 0.5;
        const splatR = Math.max(1, Math.round(grainRadius * 1.15));
        const useGpu = renderBackend === 'gpu' && window.SimGPU && window.SimGPU.enabled;

        if (useGpu) {
          buf32.fill(0);
          // 表示は常に粒子。ポリゴンは物理専用なので描かない
          if (simMode === 'snow') {
            for (let i = 0; i < activeGrainCount; i++) {
              const sx = (px[i] + halfW) | 0;
              const sy = (py[i] + halfH) | 0;
              if (sx < 1 || sx >= SIM_W - 1 || sy < 1 || sy >= SIM_H - 1) continue;
              const col = pColor[i];
              const pr = (pState[i] === 1 || pState[i] === 2) ? Math.max(splatR, 2) : splatR;
              const pr2 = pr * pr + 1;
              for (let dy = -pr; dy <= pr; dy++) {
                const yy = sy + dy;
                if (yy < 0 || yy >= SIM_H) continue;
                const row = yy * SIM_W;
                for (let dx = -pr; dx <= pr; dx++) {
                  const xx = sx + dx;
                  if (xx < 0 || xx >= SIM_W) continue;
                  if (dx * dx + dy * dy <= pr2) buf32[row + xx] = col;
                }
              }
            }
          }
          offCtx.putImageData(imgData, 0, 0);
        } else {
          buf32.fill(0);
          for (let i = 0; i < activeGrainCount; i++) {
            // ポリゴン圧縮(2)も表示は粒子のまま
            const sx = (px[i] + halfW) | 0;
            const sy = (py[i] + halfH) | 0;
            if (sx < 1 || sx >= SIM_W - 1 || sy < 1 || sy >= SIM_H - 1) continue;
            const col = pColor[i];
            const pr = (pState[i] === 1 || pState[i] === 2) ? Math.max(splatR, 2) : splatR;
            const pr2 = pr * pr + 1;
            const y0 = Math.max(0, sy - pr);
            const y1 = Math.min(SIM_H - 1, sy + pr);
            const x0 = Math.max(0, sx - pr);
            const x1 = Math.min(SIM_W - 1, sx + pr);
            for (let yy = y0; yy <= y1; yy++) {
              const row = yy * SIM_W;
              const dy = yy - sy;
              for (let xx = x0; xx <= x1; xx++) {
                const dx = xx - sx;
                if (dx * dx + dy * dy <= pr2) buf32[row + xx] = col;
              }
            }
          }
          // 雪のポリゴンは物理専用（表示しない）
          offCtx.putImageData(imgData, 0, 0);
        }

        const w = canvas.width;
        const h = canvas.height;
        ctx.clearRect(0, 0, w, h);

        const scale = simMode === 'hourglass'
          ? Math.min(w / SIM_W, h / SIM_H) * 0.84
          : Math.min(w / SIM_W, h / SIM_H);

        ctx.save();
        ctx.translate(w * 0.5, h * 0.5);
        ctx.scale(scale, scale);
        // 画面は回さない（ジャイロの傾きは重力の向きにだけ使う）。砂時計は容器ごと回す
        ctx.rotate((simMode === 'hourglass' && !planarMode) ? theta : 0);

        if (simMode === 'hourglass') {
          ctx.beginPath();
          for (let y = -HALF_H; y <= HALF_H; y += 4) {
            const p = getWallProfile(y);
            if (y === -HALF_H) ctx.moveTo(p.r, y); else ctx.lineTo(p.r, y);
          }
          for (let y = HALF_H; y >= -HALF_H; y -= 4) {
            ctx.lineTo(-getWallProfile(y).r, y);
          }
          ctx.closePath();
          const bgGrad = ctx.createLinearGradient(-BULB_R, 0, BULB_R, 0);
          bgGrad.addColorStop(0, isLightTheme ? 'rgba(226, 232, 240, 0.55)' : 'rgba(30, 41, 59, 0.42)');
          bgGrad.addColorStop(0.5, isLightTheme ? 'rgba(241, 245, 249, 0.35)' : 'rgba(15, 23, 42, 0.25)');
          bgGrad.addColorStop(1, isLightTheme ? 'rgba(148, 163, 184, 0.45)' : 'rgba(148, 163, 184, 0.32)');
          ctx.fillStyle = bgGrad;
          ctx.fill();
        } else if (simMode === 'snow') {
          const sky = ctx.createLinearGradient(0, -PG_HALF_H, 0, PG_HALF_H);
          if (isLightTheme) { sky.addColorStop(0, '#93c5fd'); sky.addColorStop(1, '#dbeafe'); }
          else { sky.addColorStop(0, 'rgba(15, 23, 42, 0.85)'); sky.addColorStop(1, 'rgba(30, 58, 138, 0.45)'); }
          ctx.fillStyle = sky;
          ctx.fillRect(-PG_HALF_W, -PG_HALF_H, PG_HALF_W * 2, PG_HALF_H * 2);
        } else {
          ctx.fillStyle = isLightTheme ? 'rgba(255, 255, 255, 0.92)' : 'rgba(15, 23, 42, 0.5)';
          ctx.fillRect(-PG_HALF_W, -PG_HALF_H, PG_HALF_W * 2, PG_HALF_H * 2);
        }

        ctx.drawImage(offCanvas, -SIM_W * 0.5, -SIM_H * 0.5);

        // GPU モード: 粒子レイヤを同じ変換空間に合成
        if (renderBackend === 'gpu' && window.SimGPU && window.SimGPU.enabled) {
          const gpuLayer = window.SimGPU.renderSand(
            px, py, pColor, pState, activeGrainCount,
            SIM_W, SIM_H, grainRadius, vx, vy, null
          );
          if (gpuLayer) ctx.drawImage(gpuLayer, -SIM_W * 0.5, -SIM_H * 0.5);
        }

        if (simMode !== 'hourglass') {
          // 壁は1セル1回の fillRect ではなく、小さな画像（メッシュ1セル=1px）にして1回で転送する
          drawWallLayer(halfW, halfH);
        }

        if (showMeshOverlay && settledCount > 0) {
          ctx.lineWidth = 0.7;
          ctx.strokeStyle = isLightTheme ? 'rgba(14, 116, 144, 0.5)' : 'rgba(34, 211, 238, 0.45)';
          ctx.beginPath();
          for (let cy = 0; cy < TRI_H; cy++) {
            const y0 = cy * TRI_STEP - halfH;
            const y1 = y0 + TRI_STEP;
            for (let cx = 0; cx < TRI_W; cx++) {
              const base = (cy * TRI_W + cx) * 2;
              if (triOcc[base] === 0 && triOcc[base + 1] === 0) continue;
              const x0 = cx * TRI_STEP - halfW;
              const x1 = x0 + TRI_STEP;
              ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.lineTo(x0, y1); ctx.closePath();
            }
          }
          ctx.stroke();
        }

        if (simMode === 'hourglass') {
          ctx.beginPath();
          for (let y = -HALF_H; y <= HALF_H; y += 4) {
            const p = getWallProfile(y);
            if (y === -HALF_H) ctx.moveTo(p.r, y); else ctx.lineTo(p.r, y);
          }
          for (let y = HALF_H; y >= -HALF_H; y -= 4) ctx.lineTo(-getWallProfile(y).r, y);
          ctx.closePath();
          ctx.lineWidth = 4;
          ctx.strokeStyle = isLightTheme ? 'rgba(51, 65, 85, 0.65)' : 'rgba(226, 232, 240, 0.55)';
          ctx.stroke();

          const neckR = Math.max(neckHalfW + 3, 6);
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(-neckR, 0);
          ctx.lineTo(neckR, 0);
          ctx.stroke();

          const capW = BULB_R * 2 + 34;
          const capH = 22;
          const brassGrad = ctx.createLinearGradient(-capW * 0.5, 0, capW * 0.5, 0);
          brassGrad.addColorStop(0, '#78350f');
          brassGrad.addColorStop(0.5, '#fcd34d');
          brassGrad.addColorStop(1, '#451a03');
          ctx.fillStyle = brassGrad;
          ctx.fillRect(-BULB_R - 12, -HALF_H, 8, HALF_H * 2);
          ctx.fillRect(BULB_R + 4, -HALF_H, 8, HALF_H * 2);
          ctx.beginPath(); ctx.roundRect(-capW * 0.5, -HALF_H - capH + 2, capW, capH, 6); ctx.fill();
          ctx.beginPath(); ctx.roundRect(-capW * 0.5, HALF_H - 2, capW, capH, 6); ctx.fill();
        } else {
          ctx.lineWidth = 2;
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
          ctx.strokeRect(-PG_HALF_W, -PG_HALF_H, PG_HALF_W * 2, PG_HALF_H * 2);
        }

        if (simMode !== 'hourglass' && (isPgHover || isPgPointerDown)) {
          const isSpecial = isPgSpecialTool(pgTool);
          const rad = (pgTool === 'wall' || isSpecial) ? pgBrushRadius * 0.6 : pgBrushRadius;
          ctx.save();
          ctx.beginPath();
          ctx.arc(pgPointerX, pgPointerY, rad, 0, Math.PI * 2);
          ctx.strokeStyle = pgTool === 'erase' ? 'rgba(248, 113, 113, 0.8)'
            : isSpecial ? 'rgba(232, 121, 249, 0.85)' : 'rgba(251, 191, 36, 0.75)';
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }

        ctx.restore();
      }

      let fpsFrames = 0;
      let fpsLast = performance.now();
      let prevBottomCount = 0;
      let flowSmooth = 0;

      function resizeCanvas() {
        const rect = canvasWrap.getBoundingClientRect();
        // 描画解像度の上限（高DPI画面で画素数が増えて重くなるのを防ぐ）
        const dpr = Math.min(window.devicePixelRatio || 1, RENDER_DPR_CAP);
        canvas.width = Math.max(100, Math.floor(rect.width * dpr));
        canvas.height = Math.max(100, Math.floor(rect.height * dpr));
        if (window.SimGPU && window.SimGPU.available) {
          window.SimGPU.resizeScreen(rect.width, rect.height, dpr);
        }
      }


      // ---- モードモジュール向け共有ハンドル ----
      function refreshSim() {
        const S = window.Sim || (window.Sim = {});
        // 配列・オブジェクトは参照を張る（ensureCapacity 後は再呼びで更新）
        const bindRef = (key, get, set) => {
          Object.defineProperty(S, key, { configurable: true, enumerable: true, get, set });
        };
        bindRef('px', () => px, v => { px = v; });
        bindRef('py', () => py, v => { py = v; });
        bindRef('vx', () => vx, v => { vx = v; });
        bindRef('vy', () => vy, v => { vy = v; });
        bindRef('pColor', () => pColor, v => { pColor = v; });
        bindRef('pState', () => pState, v => { pState = v; });
        bindRef('pSleepTimer', () => pSleepTimer, v => { pSleepTimer = v; });
        bindRef('pSide', () => pSide, v => { pSide = v; });
        bindRef('triOcc', () => triOcc, v => { triOcc = v; });
        bindRef('triColor', () => triColor, v => { triColor = v; });
        bindRef('triFall', () => triFall, v => { triFall = v; });
        bindRef('triVx', () => triVx, v => { triVx = v; });
        bindRef('triVy', () => triVy, v => { triVy = v; });
        bindRef('meshGrid', () => meshGrid, v => { meshGrid = v; });
        bindRef('pgWallGrid', () => pgWallGrid, v => { pgWallGrid = v; });
        bindRef('gridHead', () => gridHead, v => { gridHead = v; });
        bindRef('gridNext', () => gridNext, v => { gridNext = v; });
        bindRef('mudaP', () => mudaP, v => { mudaP = v; });
        bindRef('mudaE', () => mudaE, v => { mudaE = v; });
        bindRef('mudaPtr', () => mudaPtr, v => { mudaPtr = v; });
        bindRef('buf32', () => buf32, v => { buf32 = v; });
        bindRef('imgData', () => imgData, v => { imgData = v; });
        S.MATERIALS = MATERIALS; S.MUDA = MUDA;
        S.canvas = canvas; S.ctx = ctx; S.canvasWrap = canvasWrap;
        S.offCanvas = offCanvas; S.offCtx = offCtx;
        S.SimGPU = window.SimGPU;
        // 読み書きスカラーは proxy 風に双方向バインド
        const bindScalar = (key, get, set) => {
          Object.defineProperty(S, key, { configurable: true, enumerable: true, get, set });
        };
        bindScalar('activeGrainCount', () => activeGrainCount, v => { activeGrainCount = v; });
        bindScalar('arrayCapacity', () => arrayCapacity, v => { arrayCapacity = v; });
        bindScalar('grainRadius', () => grainRadius, v => { grainRadius = v; });
        bindScalar('grainCount', () => grainCount, v => { grainCount = v; });
        bindScalar('settledCount', () => settledCount, v => { settledCount = v; });
        bindScalar('SIM_W', () => SIM_W, v => { SIM_W = v; });
        bindScalar('SIM_H', () => SIM_H, v => { SIM_H = v; });
        bindScalar('PG_HALF_W', () => PG_HALF_W, v => { PG_HALF_W = v; });
        bindScalar('PG_HALF_H', () => PG_HALF_H, v => { PG_HALF_H = v; });
        bindScalar('MESH_W', () => MESH_W, v => { MESH_W = v; });
        bindScalar('MESH_H', () => MESH_H, v => { MESH_H = v; });
        bindScalar('TRI_W', () => TRI_W, v => { TRI_W = v; });
        bindScalar('TRI_H', () => TRI_H, v => { TRI_H = v; });
        bindScalar('TRI_COUNT', () => TRI_COUNT, v => { TRI_COUNT = v; });
        bindScalar('currentMat', () => currentMat, v => { currentMat = v; });
        bindScalar('gravityG', () => gravityG, v => { gravityG = v; });
        bindScalar('substeps', () => substeps, v => { substeps = v; });
        bindScalar('theta', () => theta, v => { theta = v; });
        bindScalar('targetTheta', () => targetTheta, v => { targetTheta = v; });
        bindScalar('omega', () => omega, v => { omega = v; });
        bindScalar('planarMode', () => planarMode, v => { planarMode = v; });
        bindScalar('isDragging', () => isDragging, v => { isDragging = v; });
        bindScalar('gyroEnabled', () => gyroEnabled, v => { gyroEnabled = v; });
        bindScalar('gyroSensorMode', () => gyroSensorMode, v => { gyroSensorMode = v; });
        bindScalar('gyroAccelX', () => gyroAccelX, v => { gyroAccelX = v; });
        bindScalar('gyroAccelY', () => gyroAccelY, v => { gyroAccelY = v; });
        bindScalar('snowTime', () => snowTime, v => { snowTime = v; });
        bindScalar('snowFrame', () => snowFrame, v => { snowFrame = v; });
        bindScalar('snowWind', () => snowWind, v => { snowWind = v; });
        bindScalar('snowRate', () => snowRate, v => { snowRate = v; });
        bindScalar('pgTool', () => pgTool, v => { pgTool = v; });
        bindScalar('pgBrushRadius', () => pgBrushRadius, v => { pgBrushRadius = v; });
        bindScalar('isPgPointerDown', () => isPgPointerDown, v => { isPgPointerDown = v; });
        bindScalar('isPgHover', () => isPgHover, v => { isPgHover = v; });
        bindScalar('pgPointerX', () => pgPointerX, v => { pgPointerX = v; });
        bindScalar('pgPointerY', () => pgPointerY, v => { pgPointerY = v; });
        bindScalar('pgPrevX', () => pgPrevX, v => { pgPrevX = v; });
        bindScalar('pgPrevY', () => pgPrevY, v => { pgPrevY = v; });
        bindScalar('simMode', () => simMode, v => { simMode = v; });
        bindScalar('pinchY', () => pinchY, v => { pinchY = v; });
        bindScalar('lastWakeTheta', () => lastWakeTheta, v => { lastWakeTheta = v; });
        bindScalar('hourglassStyle', () => hourglassStyle, v => { hourglassStyle = v; });
        bindScalar('hourglassDurationSec', () => hourglassDurationSec, v => { hourglassDurationSec = v; });
        bindScalar('hourglassElapsedSec', () => hourglassElapsedSec, v => { hourglassElapsedSec = v; });
        bindScalar('lastHourglassTickMs', () => lastHourglassTickMs, v => { lastHourglassTickMs = v; });
        bindScalar('hourglassTotalPourable', () => hourglassTotalPourable, v => { hourglassTotalPourable = v; });
        bindScalar('neckHalfW', () => neckHalfW, v => { neckHalfW = v; });
        bindScalar('mudaW', () => mudaW, v => { mudaW = v; });
        bindScalar('mudaH', () => mudaH, v => { mudaH = v; });
        bindScalar('mudaDown', () => mudaDown, v => { mudaDown = v; });
        bindScalar('mudaShift', () => mudaShift, v => { mudaShift = v; });
        bindScalar('mudaCtrl', () => mudaCtrl, v => { mudaCtrl = v; });
        bindScalar('mudaSpace', () => mudaSpace, v => { mudaSpace = v; });
        bindScalar('mudaLastTime', () => mudaLastTime, v => { mudaLastTime = v; });
        bindScalar('mudaFrames', () => mudaFrames, v => { mudaFrames = v; });
        bindScalar('mudaRecolorTheme', () => mudaRecolorTheme, v => { mudaRecolorTheme = v; });
        bindScalar('mudaLastSound', () => mudaLastSound, v => { mudaLastSound = v; });
        bindScalar('audioCtx', () => audioCtx, v => { audioCtx = v; });
        bindRef('mudaSoundHistory', () => mudaSoundHistory, v => { mudaSoundHistory = v; });
        bindScalar('mudaDebugOn', () => mudaDebugOn, v => { mudaDebugOn = v; });
        bindScalar('isLightTheme', () => isLightTheme, v => { isLightTheme = v; });
        bindScalar('soundEnabled', () => soundEnabled, v => { soundEnabled = v; });
        bindScalar('renderBackend', () => renderBackend, v => { renderBackend = v; });
        bindScalar('showMeshOverlay', () => showMeshOverlay, v => { showMeshOverlay = v; });
        bindScalar('cellSize', () => cellSize, v => { cellSize = v; });
        bindScalar('mudaP', () => mudaP, v => { mudaP = v; });
        bindScalar('mudaE', () => mudaE, v => { mudaE = v; });
        // 定数風
        S.HALF_H = HALF_H; S.BULB_R = BULB_R; S.MESH_STEP = MESH_STEP; S.TRI_STEP = TRI_STEP;
        // 共有関数
        S.getTriIndex = getTriIndex;
        S.stampGrainToMesh = stampGrainToMesh;
        S.decompressTriangle = decompressTriangle;
        S.triCenter = triCenter;
        S.stepTriangleMeshPhysics = stepTriangleMeshPhysics;
        S.drawPgLine = drawPgLine;
        S.drawPgBrush = drawPgBrush;
        S.isPgSpecialTool = isPgSpecialTool;
        S.paintPgSpecial = paintPgSpecial;
        S.paintPgDots = paintPgDots;
        S.ensureCapacity = ensureCapacity;
        S.updateCountUI = updateCountUI;
        S.playModeInteractionSound = playModeInteractionSound;
        S.ensureAudioReady = ensureAudioReady;
        S.wakeAllGrains = wakeAllGrains;
        S.rebuildSpatialGrid = rebuildSpatialGrid;
        S.getWallProfile = getWallProfile;
        S.gpuIntegrateParticles = gpuIntegrateParticles;
        S.spawnSandAt = spawnSandAt;
        S.wakeInRadius = wakeInRadius;
        S.syncHourglassDurationUI = syncHourglassDurationUI;
        S.updateGyroAndPlanarUI = updateGyroAndPlanarUI;
        S.rebuildSimBuffers = rebuildSimBuffers;
        S.initParticles = initParticles;
        S.mudaPlayBounce = function() {
          const h = window.ModeHandlers && window.ModeHandlers.muda;
          if (h && h.mudaPlayBounce) return h.mudaPlayBounce.apply(null, arguments);
        };
        S.mudaApplyColor = function() {
          const h = window.ModeHandlers && window.ModeHandlers.muda;
          if (h && h.mudaApplyColor) return h.mudaApplyColor.apply(null, arguments);
        };
        S.mudaHsvNow = function() {
          const h = window.ModeHandlers && window.ModeHandlers.muda;
          if (h && h.mudaHsvNow) return h.mudaHsvNow.apply(null, arguments);
        };
        S.snowColumnTopY = function() {
          const h = window.ModeHandlers && window.ModeHandlers.snow;
          if (h && h.snowColumnTopY) return h.snowColumnTopY.apply(null, arguments);
        };
        S.snowWallTopY = function() {
          const h = window.ModeHandlers && window.ModeHandlers.snow;
          if (h && h.snowWallTopY) return h.snowWallTopY.apply(null, arguments);
        };
        S.snowMeshTopY = function() {
          const h = window.ModeHandlers && window.ModeHandlers.snow;
          if (h && h.snowMeshTopY) return h.snowMeshTopY.apply(null, arguments);
        };
        S.snowCornerBias = function() {
          const h = window.ModeHandlers && window.ModeHandlers.snow;
          if (h && h.snowCornerBias) return h.snowCornerBias.apply(null, arguments);
        };
      }


      function loop(now) {
        refreshSim();
        const t0 = performance.now();
        if (simMode === 'muda') {
          mudaFrame(now);
        } else if (simMode === 'keyano' || simMode === 'pfp') {
          // ピアノモードでは砂物理・描画を回さない（隠れたcanvasへの描画が
          // フレームを食い、譜面再生の音途切れ・FPS低下の原因になる）。
          // FPS表示だけこのループで更新し、描画はkeyano側のrAFが担当。
          updateSandSound(0);
        } else {
          if (!lastHourglassTickMs) lastHourglassTickMs = now;
          const dSec = Math.min(0.25, Math.max(0, (now - lastHourglassTickMs) / 1000));
          lastHourglassTickMs = now;

          if (simMode === 'hourglass') {
            if (hourglassStyle === 'practical') {
              stepPracticalHourglass(dSec);
            } else {
              const upSign = Math.cos(theta) >= 0 ? 1 : -1;
              let remainingTop = 0;
              for (let i = 0; i < activeGrainCount; i++) {
                if (py[i] * upSign < -8) remainingTop++;
              }
              if (remainingTop > 0 && hourglassElapsedSec < hourglassDurationSec) {
                hourglassElapsedSec = Math.min(hourglassDurationSec, hourglassElapsedSec + dSec);
              }
              syncHourglassDurationUI();
            }
          }
          spawnSnowfall();
          applyPlaygroundTool();
          stepPhysics();
          render();
        }
        const dtSim = performance.now() - t0;

        fpsFrames++;
        if (now - fpsLast >= 250) {
          const elapsed = (now - fpsLast) / 1000;
          const fps = Math.round(fpsFrames / elapsed);
          const fpsEl = document.getElementById('stat-fps');
          if (fpsEl) fpsEl.textContent = fps;
          if (fpsEl) fpsEl.className = fps >= 45 ? 'font-semibold text-emerald-400' : (fps >= 20 ? 'font-semibold text-amber-400' : 'font-semibold text-red-400');
          document.getElementById('stat-ms').textContent = `${dtSim.toFixed(1)}ms`;

          if (simMode === 'hourglass') {
            const upSign = Math.cos(theta) >= 0 ? 1 : -1;
            let topCnt = 0, botCnt = 0;
            for (let i = 0; i < activeGrainCount; i++) {
              if (py[i] * upSign < 0) topCnt++; else botCnt++;
            }
            const flowRaw = Math.max(0, (botCnt - prevBottomCount) / elapsed);
            flowSmooth = flowSmooth * 0.5 + flowRaw * 0.5;
            prevBottomCount = botCnt;

            document.getElementById('stat-top').textContent = topCnt.toLocaleString();
            document.getElementById('stat-bottom').textContent = botCnt.toLocaleString();
            document.getElementById('stat-mesh').textContent = settledCount.toLocaleString();
            document.getElementById('stat-angle').textContent = `${Math.round(((theta * 180 / Math.PI) % 360 + 360) % 360)}°`;
            syncHourglassDurationUI();
            updateSandSound(flowSmooth);
          } else {
            updateSandSound(0);
            updateCountUI();
          }

          fpsFrames = 0;
          fpsLast = now;
        }

        requestAnimationFrame(loop);
      }

      const settingsPanel = document.getElementById('settings-panel');
      document.getElementById('btn-settings').addEventListener('click', () => {
        if (simMode === 'muda') {
          const nextHidden = !mudaPanel.hidden;
          mudaPanel.hidden = nextHidden;
          mudaPanel.style.display = nextHidden ? 'none' : '';
          settingsPanel.classList.add('hidden');
          return;
        }
        mudaPanel.hidden = true; mudaPanel.style.display = 'none';
        settingsPanel.classList.toggle('hidden');
      });
      document.getElementById('btn-close-settings').addEventListener('click', () => settingsPanel.classList.add('hidden'));

      document.getElementById('btn-flip').addEventListener('click', () => {
        ensureAudioReady();
        wakeAllGrains();
        if (!planarMode) {
          targetTheta += Math.PI;
          if (simMode === 'hourglass') {
            hourglassElapsedSec = 0;
            lastHourglassTickMs = performance.now();
            syncHourglassDurationUI();
          }
        }
        playHeavyThud(1.2);
      });

      document.getElementById('btn-shake').addEventListener('click', () => {
        ensureAudioReady();
        wakeAllGrains();
        playHeavyThud(1.5);
        if (simMode === 'muda') {
          mudaP.forEach((p) => { p.vx += (Math.random() - 0.5) * 6.5; p.vy += (Math.random() - 0.5) * 6.5; });
          return;
        }
        for (let i = 0; i < activeGrainCount; i++) {
          vx[i] += (Math.random() - 0.5) * 3.8;
          vy[i] += (Math.random() - 0.5) * 3.8;
        }
      });

      document.getElementById('btn-reset').addEventListener('click', () => {
        ensureAudioReady();
        if (simMode === 'muda') { mudaInit(); return; }
        theta = 0; targetTheta = 0; omega = 0; prevBottomCount = 0;
        hourglassElapsedSec = 0;
        lastHourglassTickMs = performance.now();
        initParticles();
      });

      function applyTheme(light, persist) {
        isLightTheme = light;
        document.documentElement.classList.toggle('light-theme', isLightTheme);
        document.documentElement.dataset.theme = isLightTheme ? 'light' : 'dark';
        document.documentElement.style.colorScheme = isLightTheme ? 'light' : 'dark';
        document.documentElement.style.background = isLightTheme ? '#ffffff' : '#090b10';
        document.body.classList.toggle('light-theme', isLightTheme);
        if (persist) {
          try { localStorage.setItem('muda-theme', isLightTheme ? 'light' : 'dark'); } catch (e) {}
        }
        document.getElementById('theme-label').textContent = isLightTheme ? '白' : '黒';
        const btnTS = document.getElementById('btn-theme-settings');
        btnTS.textContent = isLightTheme ? 'ON' : 'OFF';
        btnTS.className = isLightTheme
          ? 'px-2.5 py-1 rounded-full border border-sky-400/60 bg-sky-500/20 text-[11px] font-semibold text-sky-200 cursor-pointer'
          : 'px-2.5 py-1 rounded-full border border-white/15 bg-white/5 text-[11px] font-semibold text-slate-300 cursor-pointer';
      }

      // 初期テーマはheadのインラインscriptが描画前に決定済み（保存済み > prefers-color-scheme）。
      // ここではその結果を引き継ぐだけにして、読み込み中のテーマ反転・リフローを起こさない。
      const colorSchemeQuery = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)');
      applyTheme(document.documentElement.classList.contains('light-theme'));
      if (colorSchemeQuery) {
        colorSchemeQuery.addEventListener('change', (e) => {
          let stored = null;
          try { stored = localStorage.getItem('muda-theme'); } catch (err) {}
          if (!stored) applyTheme(e.matches); // 手動選択が無いときだけOS設定に追従
        });
      }

      document.getElementById('btn-theme').addEventListener('click', () => applyTheme(!isLightTheme, true));
      document.getElementById('btn-theme-settings').addEventListener('click', () => applyTheme(!isLightTheme, true));

      function bindBackendButtons() {
        const cpuBtn = document.getElementById('btn-backend-cpu');
        const gpuBtn = document.getElementById('btn-backend-gpu');
        const headBtn = document.getElementById('btn-gpu');
        if (cpuBtn) cpuBtn.addEventListener('click', () => setRenderBackend('cpu'));
        if (gpuBtn) gpuBtn.addEventListener('click', () => setRenderBackend('gpu'));
        if (headBtn) headBtn.addEventListener('click', () => {
          setRenderBackend(renderBackend === 'gpu' ? 'cpu' : 'gpu');
        });
      }
      refreshSim();
      bindBackendButtons();
      // 既定は GPU が使えれば GPU、ダメなら CPU
      setRenderBackend((window.SimGPU && window.SimGPU.available) ? 'gpu' : 'cpu');

      document.getElementById('btn-sound').addEventListener('click', () => {
        soundEnabled = !soundEnabled;
        if (soundEnabled) { ensureAudioReady(); playModeInteractionSound(640, 0.08); }
        else if (noiseGain && audioCtx) { noiseGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.05); }
        document.getElementById('sound-label').textContent = soundEnabled ? '音ON' : '音OFF';
      });

      document.querySelectorAll('.preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          grainCount = parseInt(btn.dataset.count, 10);
          customGrainSize = null;
          document.querySelectorAll('.preset-btn').forEach((b) => {
            b.className = 'preset-btn py-1.5 rounded-full border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] text-slate-300 cursor-pointer';
          });
          btn.className = 'preset-btn py-1.5 rounded-full border border-amber-500/60 bg-amber-500/20 text-[11px] font-semibold text-amber-200 cursor-pointer';
          theta = 0; targetTheta = 0; omega = 0; prevBottomCount = 0;
          initParticles();
        });
      });

      document.querySelectorAll('.mat-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          currentMat = btn.dataset.mat;
          document.querySelectorAll('.mat-btn').forEach((b) => {
            b.className = 'mat-btn py-1.5 px-2.5 rounded-full border border-white/10 bg-white/5 hover:bg-white/10 text-xs text-slate-200 cursor-pointer';
          });
          btn.className = 'mat-btn py-1.5 px-2.5 rounded-full border border-amber-500/60 bg-amber-500/20 text-xs font-semibold text-amber-200 cursor-pointer';
          applyMaterialColors();
        });
      });

      document.getElementById('slider-size').addEventListener('input', (e) => {
        customGrainSize = parseFloat(e.target.value);
        grainRadius = customGrainSize;
        document.getElementById('val-size').textContent = `${grainRadius.toFixed(1)} px`;
        wakeAllGrains();
        rebuildSpatialGrid();
      });

      document.getElementById('slider-neck').addEventListener('input', (e) => {
        neckHalfW = Math.max(0.5, parseFloat(e.target.value) || 6.0);
        document.getElementById('val-neck').textContent = `${neckHalfW.toFixed(1)} px`;
        updatePinchY();
      });

      document.querySelectorAll('.hgstyle-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextStyle = btn.dataset.hgstyle;
          if (nextStyle !== 'practical' && nextStyle !== 'play') return;
          hourglassStyle = nextStyle;
          hourglassElapsedSec = 0;
          lastHourglassTickMs = performance.now();
          syncHourglassDurationUI();
          if (simMode === 'hourglass') {
            initParticles();
          }
        });
      });

      document.getElementById('slider-duration').addEventListener('input', (e) => {
        hourglassDurationSec = Math.max(5, parseInt(e.target.value, 10) || 60);
        hourglassElapsedSec = 0;
        lastHourglassTickMs = performance.now();
        syncHourglassDurationUI();
      });
      document.querySelectorAll('.dur-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          hourglassDurationSec = Math.max(5, parseInt(btn.dataset.sec, 10) || 60);
          hourglassElapsedSec = 0;
          lastHourglassTickMs = performance.now();
          syncHourglassDurationUI();
        });
      });

      const btnCluster = document.getElementById('btn-cluster');
      btnCluster.addEventListener('click', () => {
        clusterMode = !clusterMode;
        btnCluster.textContent = clusterMode ? 'ON' : 'OFF';
        btnCluster.className = clusterMode
          ? 'px-2.5 py-1 rounded-full border border-emerald-400/60 bg-emerald-500/20 text-[11px] font-semibold text-emerald-200 cursor-pointer'
          : 'px-2.5 py-1 rounded-full border border-white/15 bg-white/5 text-[11px] font-semibold text-slate-300 cursor-pointer';
      });

      const btnStrict = document.getElementById('btn-strict');
      const btnMeshVis = document.getElementById('btn-mesh-vis');
      btnStrict.addEventListener('click', () => {
        strictMode = !strictMode;
        btnStrict.textContent = strictMode ? 'ON' : 'OFF';
        btnStrict.className = strictMode
          ? 'px-2.5 py-1 rounded-full border border-red-500/60 bg-red-500/20 text-[11px] font-semibold text-red-200 cursor-pointer'
          : 'px-2.5 py-1 rounded-full border border-white/15 bg-white/5 text-[11px] font-semibold text-slate-300 cursor-pointer';
      });
      btnMeshVis.addEventListener('click', () => {
        showMeshOverlay = !showMeshOverlay;
        btnMeshVis.textContent = showMeshOverlay ? 'ON' : 'OFF';
        btnMeshVis.className = showMeshOverlay
          ? 'px-2.5 py-1 rounded-full border border-cyan-400 bg-cyan-500/30 text-[11px] font-semibold text-cyan-100 cursor-pointer'
          : 'px-2.5 py-1 rounded-full border border-cyan-500/40 bg-cyan-500/15 text-[11px] font-semibold text-cyan-200 cursor-pointer';
      });

      function getPointerAngle(e) {
        const rect = canvas.getBoundingClientRect();
        return Math.atan2(e.clientY - (rect.top + rect.height * 0.5), e.clientX - (rect.left + rect.width * 0.5));
      }

      function clientToLocalSim(e) {
        const rect = canvas.getBoundingClientRect();
        const dpr = canvas.width / rect.width;
        const scale = simMode === 'hourglass'
          ? Math.min(canvas.width / SIM_W, canvas.height / SIM_H) * 0.84
          : Math.min(canvas.width / SIM_W, canvas.height / SIM_H);
        const sx = (e.clientX - rect.left) * dpr - canvas.width * 0.5;
        const sy = (e.clientY - rect.top) * dpr - canvas.height * 0.5;
        // 描画と同じ回転（砂時計だけ容器ごと回る）
        const rot = (simMode === 'hourglass' && !planarMode) ? -theta : 0;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        return { x: (sx * cos - sy * sin) / scale, y: (sx * sin + sy * cos) / scale };
      }

      canvas.addEventListener('pointerdown', (e) => {
        ensureAudioReady();
        canvas.setPointerCapture(e.pointerId);
        if (simMode === 'hourglass') {
          if (planarMode) return;
          isDragging = true;
          dragStartAngle = getPointerAngle(e);
          dragBaseTheta = theta;
        } else if (simMode === 'playground' || simMode === 'snow') {
          isPgPointerDown = true; isPgHover = true;
          const pt = clientToLocalSim(e);
          pgPointerX = pt.x; pgPointerY = pt.y;
          pgPrevX = pt.x; pgPrevY = pt.y;
          applyPlaygroundTool();
        }
      });

      canvas.addEventListener('pointermove', (e) => {
        if (simMode === 'hourglass') {
          if (!isDragging || planarMode) return;
          let delta = getPointerAngle(e) - dragStartAngle;
          if (delta > Math.PI) delta -= Math.PI * 2;
          if (delta < -Math.PI) delta += Math.PI * 2;
          theta = dragBaseTheta + delta;
          targetTheta = theta;
        } else if (simMode === 'playground' || simMode === 'snow') {
          isPgHover = true;
          const pt = clientToLocalSim(e);
          if (isPgPointerDown) {
            if (pgTool === 'wall') {
              drawPgLine(pgPointerX, pgPointerY, pt.x, pt.y, pgBrushRadius * 0.6);
              wakeInRadius(pt.x, pt.y, pgBrushRadius * 0.8);
            } else if (pgTool === 'erase') {
              drawPgBrush(pgWallGrid, pt.x, pt.y, pgBrushRadius, 0);
              wakeInRadius(pt.x, pt.y, pgBrushRadius + 8);
            } else if (pgTool === 'dot' && simMode === 'playground') {
              paintPgDotsLine(pgPointerX, pgPointerY, pt.x, pt.y, pgBrushRadius);
              wakeInRadius(pt.x, pt.y, pgBrushRadius + 4);
            } else if (isPgSpecialTool(pgTool) && simMode === 'playground') {
              paintPgSpecialLine(pgTool, pgPointerX, pgPointerY, pt.x, pt.y, pgBrushRadius * 0.6);
              wakeInRadius(pt.x, pt.y, pgBrushRadius * 0.8);
            }
          }
          pgPointerX = pt.x; pgPointerY = pt.y;
        }
      });

      function endDrag() {
        isPgPointerDown = false;
        if (!isDragging) return;
        isDragging = false;
        targetTheta = theta;
      }
      canvas.addEventListener('pointerup', endDrag);
      canvas.addEventListener('pointercancel', endDrag);
      canvas.addEventListener('pointerleave', () => { isPgHover = false; });

      const btnModeHourglass = document.getElementById('mode-hourglass');
      const btnModePlayground = document.getElementById('mode-playground');
      const btnModeSnow = document.getElementById('mode-snow');
      const btnModeMuda = document.getElementById('mode-muda');
      const pgToolbar = document.getElementById('pg-toolbar');
      const hourglassHud = document.getElementById('hourglass-hud');

      // ---------- モードごとの設定の登録（保存は js/settings.js） ----------
      if (window.ModeSettings) {
        ModeSettings.register('playground', [
          { key: 'brush', el: 'slider-brush', default: 16, get: () => pgBrushRadius, set: v => { pgBrushRadius = Number(v) || 16; } },
        ]);
        ModeSettings.register('snow', [
          { key: 'wind', el: 'slider-wind', default: 0.2, get: () => snowWind, set: v => { snowWind = Number(v) || 0; } },
          { key: 'rate', el: 'slider-snowrate', default: 8, get: () => snowRate, set: v => { snowRate = parseInt(v, 10) || 0; } },
        ]);
        ModeSettings.register('hourglass', [
          { key: 'style', default: 'practical', get: () => hourglassStyle, set: v => { hourglassStyle = v === 'play' ? 'play' : 'practical'; } },
          { key: 'duration', el: 'slider-duration', default: 60, get: () => hourglassDurationSec, set: v => { hourglassDurationSec = Math.max(5, Number(v) || 60); } },
          { key: 'sand', default: 15000, get: () => grainCount, set: v => { grainCount = parseInt(v, 10) || 15000; } },
          { key: 'material', default: 'iron', get: () => currentMat, set: v => { currentMat = (typeof MATERIALS !== 'undefined' && MATERIALS[v]) ? v : 'iron'; } },
          { key: 'size', el: 'slider-size', default: 1.2, get: () => grainRadius, set: v => { grainRadius = Number(v) || 1.2; } },
          { key: 'neck', el: 'slider-neck', default: 6, get: () => neckHalfW, set: v => { neckHalfW = Number(v) || 6; } },
          { key: 'gravity', el: 'slider-gravity', default: 1.2, get: () => gravityG, set: v => { gravityG = Number(v) || 1.2; } },
          { key: 'substeps', el: 'slider-substeps', default: 2, get: () => substeps, set: v => { substeps = parseInt(v, 10) || 2; } },
        ]);
        // 設定項目を触ったら、いま開いているモードの値を保存する
        const persistCurrent = () => setTimeout(() => ModeSettings.persist(simMode), 0);
        document.addEventListener('input', persistCurrent, true);
        document.addEventListener('click', persistCurrent, true);
      }

      function setMode(nextMode) {
        refreshSim();
        if (!window.MODES || !window.MODES[nextMode]) {
          console.warn('unknown mode:', nextMode);
          return;
        }
        const prevMode = simMode;
        if (window.ModeSettings) ModeSettings.persist(prevMode);
        simMode = nextMode;
        if (window.ModeSettings) ModeSettings.apply(simMode);
        listeningTool = null;
        renderKeybindBadges();

        settingsPanel.classList.add('hidden');
        mudaPanel.hidden = true; mudaPanel.style.display = 'none';
        mudaSetUI(simMode === 'muda', prevMode === 'muda' && nextMode !== 'muda');

        theta = 0; targetTheta = 0; omega = 0; prevBottomCount = 0;

        // レジストリからボタン見た目を更新
        const idle = window.MODE_IDLE_BTN_CLASS;
        for (const def of Object.values(window.MODES)) {
          const btn = document.getElementById(def.buttonId);
          if (btn) btn.className = (def.id === simMode) ? def.activeClass : idle;
        }

        // モードハンドラ exit / enter（拡張用）
        const handlers = window.ModeHandlers || {};
        if (handlers[prevMode] && typeof handlers[prevMode].exit === 'function') {
          try { handlers[prevMode].exit({ simMode, prevMode }); } catch (e) { console.warn(e); }
        }

        resizeCanvas();
        syncSimDimensionsToViewport();

        const pgToolbar = document.getElementById('pg-toolbar');
        const hourglassHud = document.getElementById('hourglass-hud');
        const snowControls = document.getElementById('snow-controls');
        const hgDurationBox = document.getElementById('hourglass-duration-box');

        if (simMode === 'muda') {
          if (pgToolbar) pgToolbar.classList.add('hidden');
          if (hourglassHud) hourglassHud.classList.add('hidden');
          if (snowControls) snowControls.classList.add('hidden');
          canvas.className = 'w-full h-full cursor-pointer';
          mudaLastTime = 0;
          mudaInit();
          if (noiseGain && audioCtx) noiseGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.05);
        } else if (simMode === 'hourglass') {
          if (pgToolbar) pgToolbar.classList.add('hidden');
          if (hourglassHud) hourglassHud.classList.remove('hidden');
          if (hgDurationBox) hgDurationBox.classList.remove('hidden');
          canvas.className = planarMode ? 'w-full h-full cursor-default' : 'w-full h-full cursor-grab active:cursor-grabbing';
        } else if (simMode === 'playground') {
          if (pgToolbar) pgToolbar.classList.remove('hidden');
          if (hourglassHud) hourglassHud.classList.add('hidden');
          if (hgDurationBox) hgDurationBox.classList.add('hidden');
          if (snowControls) snowControls.classList.add('hidden');
          canvas.className = 'w-full h-full cursor-crosshair';
          initPlaygroundStarterWalls();
        } else if (simMode === 'snow') {
          if (pgToolbar) pgToolbar.classList.remove('hidden');
          if (hourglassHud) hourglassHud.classList.add('hidden');
          if (hgDurationBox) hgDurationBox.classList.add('hidden');
          if (snowControls) snowControls.classList.remove('hidden');
          canvas.className = 'w-full h-full cursor-crosshair';
          if (planarMode) setPlanarMode(false);
          initSnowStarterWalls();
        }

        // 特殊ブロック行はプレイグラウンドだけ表示。他モードでは通常ツールに戻す
        const pgSpecialRow = document.getElementById('pg-tools-special');
        if (pgSpecialRow) pgSpecialRow.classList.toggle('hidden', simMode !== 'playground');
        if (simMode !== 'playground' && isPgSpecialTool(pgTool)) selectPgTool('pour');

        updateGyroAndPlanarUI();
        if (simMode !== 'muda') initParticles();

        if (handlers[simMode] && typeof handlers[simMode].enter === 'function') {
          try { handlers[simMode].enter({ simMode, prevMode }); } catch (e) { console.warn(e); }
        }

        // URLの#を現在のモードに合わせる（例: #piano）。#piano&mini の mini は保持する
        let hashName = modeHashName(simMode);
        if (hashName === 'piano' && /(?:^|[&,])midiout(?:$|[&,])/.test(location.hash.slice(1))) hashName += '&midiout';
        else if (hashName === 'piano' && /(?:^|[&,])mini(?:$|[&,])/.test(location.hash.slice(1))) hashName += '&mini';
        if (hashName && location.hash !== '#' + hashName) {
          try { history.replaceState(null, '', '#' + hashName); } catch (e) {}
        }
      }

      function modeHashName(id) {
        const def = (window.MODES || {})[id];
        return def ? (def.hash || def.id) : '';
      }

      // URLの#名前からモードを選ぶ（直接開く・戻る/進む・手入力に対応）
      function applyModeFromHash() {
        const name = decodeURIComponent(location.hash.slice(1)).split(/[&,]/)[0];
        if (!name) return;
        const def = Object.values(window.MODES || {}).find(d => (d.hash || d.id) === name);
        if (def && def.id !== simMode) setMode(def.id);
      }
      window.addEventListener('hashchange', applyModeFromHash);

      // モードボタンは MODES レジストリから自動バインド
      for (const def of Object.values(window.MODES || {})) {
        const btn = document.getElementById(def.buttonId);
        if (btn) btn.addEventListener('click', () => setMode(def.id));
      }
      setTimeout(applyModeFromHash, 0); // 初期化が終わってから開く

      function selectPgTool(toolName) {
        pgTool = toolName;
        document.querySelectorAll('.pg-tool-btn').forEach((b) => {
          b.className = (b.dataset.pgtool === toolName)
            ? 'pg-tool-btn border border-amber-500/60 bg-amber-500/20 text-[11px] sm:text-xs font-semibold text-amber-200 cursor-pointer'
            : 'pg-tool-btn border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] sm:text-xs font-semibold text-slate-300 cursor-pointer';
        });
      }

      document.querySelectorAll('.pg-tool-btn').forEach((btn) => {
        btn.addEventListener('click', () => selectPgTool(btn.dataset.pgtool));
      });

      const toolboxFooter = document.getElementById('toolbox-footer');
      const topHeader = document.getElementById('top-header');
      let ctrlPressedAlone = false;
      let allUiHidden = false;
      const btnUiRestore = document.getElementById('btn-ui-restore');

      function toggleAllUI() {
        allUiHidden = !allUiHidden;
        topHeader.classList.toggle('hidden', allUiHidden);
        toolboxFooter.classList.toggle('hidden', allUiHidden);
        btnUiRestore.classList.toggle('hidden', !allUiHidden);
        if (allUiHidden) {
          settingsPanel.classList.add('hidden');
          hourglassHud.classList.add('hidden');
          mudaSetUI(false, false);
        } else {
          mudaSetUI(simMode === 'muda', false);
          if (simMode === 'hourglass') hourglassHud.classList.remove('hidden');
        }
      }

      document.getElementById('btn-ui-toggle').addEventListener('click', toggleAllUI);
      btnUiRestore.addEventListener('click', toggleAllUI);

      const btnGyro = document.getElementById('btn-gyro');
      const btnGyroModeNone = document.getElementById('btn-gyro-mode-none');
      const btnGyroModeOrient = document.getElementById('btn-gyro-mode-orient');
      const btnGyroModeMotion = document.getElementById('btn-gyro-mode-motion');
      const btnGyroModeBoth = document.getElementById('btn-gyro-mode-both');
      const btnPlanarMode = document.getElementById('btn-planar-mode');
      const mPlanar = document.getElementById('m-planar');

      function updateGyroAndPlanarUI() {
        const activeCls = 'px-2 py-1 rounded-full border border-sky-400/60 bg-sky-500/20 text-[11px] font-semibold text-sky-200 cursor-pointer';
        const idleCls = 'px-2 py-1 rounded-full border border-white/15 bg-white/5 text-[11px] font-semibold text-slate-300 cursor-pointer';
        const effectiveMode = gyroEnabled ? gyroSensorMode : 'none';
        if (btnGyroModeNone) btnGyroModeNone.className = effectiveMode === 'none' ? activeCls : idleCls;
        if (btnGyroModeOrient) btnGyroModeOrient.className = effectiveMode === 'orientation' ? activeCls : idleCls;
        if (btnGyroModeMotion) btnGyroModeMotion.className = effectiveMode === 'motion' ? activeCls : idleCls;
        if (btnGyroModeBoth) btnGyroModeBoth.className = effectiveMode === 'both' ? activeCls : idleCls;

        if (btnPlanarMode) {
          const isSnow = simMode === 'snow';
          const effectivePlanar = planarMode && !isSnow;
          btnPlanarMode.disabled = isSnow;
          btnPlanarMode.textContent = isSnow ? '不可' : (effectivePlanar ? 'ON' : 'OFF');
          btnPlanarMode.className = isSnow
            ? 'px-2.5 py-1 rounded-full border border-white/10 bg-white/5 text-[11px] font-semibold text-slate-500 opacity-50 cursor-not-allowed'
            : (effectivePlanar
              ? 'px-2.5 py-1 rounded-full border border-indigo-400/60 bg-indigo-500/20 text-[11px] font-semibold text-indigo-200 cursor-pointer'
              : 'px-2.5 py-1 rounded-full border border-white/15 bg-white/5 text-[11px] font-semibold text-slate-300 cursor-pointer');
        }
        if (mPlanar) {
          const isSnow = simMode === 'snow';
          mPlanar.disabled = isSnow;
          mPlanar.checked = planarMode && !isSnow;
        }
      }

      let gyroListenersAttached = false;
      let lastOrientEventAt = 0;
      let lastMotionEventAt = 0;

      // 端末座標のベクトルを、画面の回転角ぶんだけ逆に回して画面座標にする（場合分けなし）
      function toScreenVec(x, y) {
        const t = (screenAngleDeg() * Math.PI) / 180;
        const c = Math.cos(t), sn = Math.sin(t);
        return [x * c + y * sn, -x * sn + y * c];
      }

      function screenAngleDeg() {
        try {
          if (screen.orientation && typeof screen.orientation.angle === 'number') {
            return screen.orientation.angle;
          }
        } catch (_) {}
        return typeof window.orientation === 'number' ? window.orientation : 0;
      }

      /** 端末の傾きをシミュレーション座標の重力方向へ変換 */
      function applyOrientationToSim(beta, gamma) {
        // beta: 前後 (-180..180), gamma: 左右 (-90..90)
        // 画面の向きに合わせて左右・前後を入れ替え
        // 端末の重力方向（シミュ座標: 下が+y）を、画面の回転に合わせて1式で変換
        const bR = (beta * Math.PI) / 180, gR = (gamma * Math.PI) / 180;
        const [sxS, syS] = toScreenVec(Math.cos(bR) * Math.sin(gR), Math.sin(bR));
        // 砂時計用の左右・前後（傾き角 deg を画面の向きに回したもの）
        const [lr, fb] = toScreenVec(gamma, beta);

        // 重力の向き（砂時計以外）。角度の制限なしで、逆さなら上向きになる
        if (simMode !== 'hourglass') {
          const sx = sxS, sy = syS;
          const phi = Math.atan2(sx, sy);
          gyroGravX = Math.sin(phi);
          gyroGravY = Math.cos(phi);
          // 平面（ほぼ水平）なら重力は0。25度以上傾けたら全力
          gyroGravK = Math.min(1, Math.hypot(sx, sy) / Math.sin((25 * Math.PI) / 180));
        }

        // 角度モード: 砂時計・ワールド回転
        if (!isDragging && !planarMode) {
          const clamped = Math.max(-55, Math.min(55, lr));
          targetTheta = (clamped * Math.PI) / 180;
        }

        // 平面モードや motion 併用時の重力ベクトル用にも使えるよう accel を補完
        // orientation だけでは motion が来ない端末向けフォールバック
        if (gyroSensorMode === 'orientation' || gyroSensorMode === 'both') {
          const g = 9.8;
          const b = (fb * Math.PI) / 180;
          const g2 = (lr * Math.PI) / 180;
          // 簡易: 画面平面上の重力成分
          const ax = Math.sin(g2) * g;
          const ay = Math.sin(b) * g;
          gyroAccelX = gyroAccelX * 0.75 + (ax / 9.8) * 0.25;
          gyroAccelY = gyroAccelY * 0.75 + (ay / 9.8) * 0.25;
        }
      }

      function handleDeviceOrientation(e) {
        if (!gyroEnabled) return;
        if (gyroSensorMode !== 'orientation' && gyroSensorMode !== 'both') return;
        lastOrientEventAt = performance.now();
        const beta = typeof e.beta === 'number' ? e.beta : 0;
        const gamma = typeof e.gamma === 'number' ? e.gamma : 0;
        applyOrientationToSim(beta, gamma);
      }

      function handleDeviceMotion(e) {
        if (!gyroEnabled) return;
        if (gyroSensorMode !== 'motion' && gyroSensorMode !== 'both') return;
        lastMotionEventAt = performance.now();
        const acc = e.accelerationIncludingGravity || e.acceleration;
        if (!acc) return;
        const ax0 = typeof acc.x === 'number' ? acc.x : 0;
        const ay0 = typeof acc.y === 'number' ? acc.y : 0;
        // 画面向き補正（場合分けなし）
        const [ax, ay] = toScreenVec(ax0, ay0);
        // ブラウザ差: 多くのモバイルで y 上向き正 → シミュは y 下向き正
        // 加速度計は「重力の反作用」を測るため、シミュの下向き(+y)と同じ符号で扱う
        gyroAccelX = gyroAccelX * 0.65 + (ax / 9.8) * 0.35;
        gyroAccelY = gyroAccelY * 0.65 + (ay / 9.8) * 0.35;
      }

      function attachGyroListeners() {
        if (gyroListenersAttached) return;
        window.addEventListener('deviceorientation', handleDeviceOrientation, true);
        window.addEventListener('devicemotion', handleDeviceMotion, true);
        gyroListenersAttached = true;
      }

      function detachGyroListeners() {
        if (!gyroListenersAttached) return;
        window.removeEventListener('deviceorientation', handleDeviceOrientation, true);
        window.removeEventListener('devicemotion', handleDeviceMotion, true);
        gyroListenersAttached = false;
        gyroAccelX = 0; gyroAccelY = 0;
      }

      async function requestGyroPermissions() {
        // iOS 13+ はユーザージェスチャ内で permission が必要
        let ok = true;
        if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
          try {
            const r = await DeviceOrientationEvent.requestPermission();
            if (r !== 'granted') ok = false;
          } catch (_) { ok = false; }
        }
        if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
          try {
            const r = await DeviceMotionEvent.requestPermission();
            if (r !== 'granted') ok = false;
          } catch (_) { /* orientation だけでも可 */ }
        }
        return ok;
      }

      async function setGyroEnabled(nextState) {
        if (nextState) {
          // 権限 API がある環境 (主に iOS) だけ許可ダイアログ。
          // HTTP でも orientation イベントが来る端末はあるので、ここでは遮断しない。
          const needsPerm =
            (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') ||
            (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function');
          if (needsPerm) {
            if (!window.isSecureContext) {
              alert('この端末ではジャイロの許可に HTTPS が必要です。\nhttps:// で開くか、GitHub Pages / 独自ドメインの URL を使ってください。');
              return;
            }
            const ok = await requestGyroPermissions();
            if (!ok) {
              alert('センサーの使用が許可されませんでした。\n端末のブラウザ設定で「動作と方向」へのアクセスを許可してください。');
              return;
            }
          }
          gyroEnabled = true;
          if (gyroSensorMode === 'none') gyroSensorMode = 'both';
          attachGyroListeners();
          if (btnGyro) {
            btnGyro.textContent = 'ON';
            btnGyro.className = 'px-2.5 py-1 rounded-full border border-sky-400/60 bg-sky-500/20 text-[11px] font-semibold text-sky-200 cursor-pointer';
          }
        } else {
          gyroEnabled = false;
          gyroSensorMode = 'none';
          detachGyroListeners();
          if (btnGyro) {
            btnGyro.textContent = 'OFF';
            btnGyro.className = 'px-2.5 py-1 rounded-full border border-white/15 bg-white/5 text-[11px] font-semibold text-slate-300 cursor-pointer';
          }
        }
        updateGyroAndPlanarUI();
        updateMudaGyroButtons();
      }

      async function setGyroMode(mode) {
        if (mode === 'none') { gyroSensorMode = 'none'; await setGyroEnabled(false); return; }
        gyroSensorMode = mode;
        if (!gyroEnabled) await setGyroEnabled(true);
        else {
          // 既に ON ならリスナーは維持、モードだけ切替
          attachGyroListeners();
          updateGyroAndPlanarUI();
          updateMudaGyroButtons();
        }
      }

      function updateMudaGyroButtons() {
        const map = {
          none: document.getElementById('m-gyro-none'),
          orientation: document.getElementById('m-gyro-orient'),
          motion: document.getElementById('m-gyro-motion'),
          both: document.getElementById('m-gyro-both'),
        };
        const effective = gyroEnabled ? gyroSensorMode : 'none';
        for (const [k, el] of Object.entries(map)) {
          if (!el) continue;
          el.classList.toggle('m-active', k === effective);
        }
      }

      function setPlanarMode(enabled) {
        if (simMode === 'snow') { planarMode = false; updateGyroAndPlanarUI(); return; }
        planarMode = Boolean(enabled);
        if (planarMode) { theta = 0; targetTheta = 0; omega = 0; wakeAllGrains(); }
        if (simMode === 'hourglass') {
          canvas.className = planarMode ? 'w-full h-full cursor-default' : 'w-full h-full cursor-grab active:cursor-grabbing';
        }
        updateGyroAndPlanarUI();
      }

      btnGyro.addEventListener('click', () => setGyroEnabled(!gyroEnabled));
      if (btnGyroModeNone) btnGyroModeNone.addEventListener('click', () => setGyroMode('none'));
      if (btnGyroModeOrient) btnGyroModeOrient.addEventListener('click', () => setGyroMode('orientation'));
      if (btnGyroModeMotion) btnGyroModeMotion.addEventListener('click', () => setGyroMode('motion'));
      if (btnGyroModeBoth) btnGyroModeBoth.addEventListener('click', () => setGyroMode('both'));
      // MUDA パネル側
      const mGyroNone = document.getElementById('m-gyro-none');
      const mGyroOrient = document.getElementById('m-gyro-orient');
      const mGyroMotion = document.getElementById('m-gyro-motion');
      const mGyroBoth = document.getElementById('m-gyro-both');
      if (mGyroNone) mGyroNone.addEventListener('click', () => setGyroMode('none'));
      if (mGyroOrient) mGyroOrient.addEventListener('click', () => setGyroMode('orientation'));
      if (mGyroMotion) mGyroMotion.addEventListener('click', () => setGyroMode('motion'));
      if (mGyroBoth) mGyroBoth.addEventListener('click', () => setGyroMode('both'));
      if (btnPlanarMode) btnPlanarMode.addEventListener('click', () => setPlanarMode(!planarMode));
      if (mPlanar) mPlanar.addEventListener('change', (e) => setPlanarMode(e.target.checked));
      updateGyroAndPlanarUI();
      updateMudaGyroButtons();

      function mudaSyncHoldVisual() {
        const push = document.getElementById('m-hold-push');
        const slow = document.getElementById('m-hold-slow');
        const strong = document.getElementById('m-hold-strong');
        if (push) push.classList.toggle('m-active', mudaShift);
        if (slow) slow.classList.toggle('m-active', mudaSpace);
        if (strong) strong.classList.toggle('m-active', mudaCtrl);
      }

      window.addEventListener('keydown', (e) => {
        if (listeningTool) {
          e.preventDefault();
          if (e.key === 'Escape') { listeningTool = null; renderKeybindBadges(); return; }
          const norm = normalizeKeyCode(e);
          if (norm) { keybindings[listeningTool] = norm; saveKeybindings(); listeningTool = null; renderKeybindBadges(); }
          return;
        }
        if (e.key === 'F1') { e.preventDefault(); if (!e.repeat) toggleAllUI(); return; }

        const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
        const typing = (tag === 'input' || tag === 'textarea' || tag === 'select');

        // MUDA モード: Shift=反発 / Space=減衰 / Ctrl=強引力
        if (simMode === 'muda' && !typing) {
          if (e.key === 'Shift') {
            mudaShift = true;
            mudaSyncHoldVisual();
            e.preventDefault();
            return;
          }
          if (e.key === ' ' || e.code === 'Space') {
            mudaSpace = true;
            mudaSyncHoldVisual();
            e.preventDefault();
            return;
          }
          if (e.key === 'Control') {
            mudaCtrl = true;
            ctrlPressedAlone = false; // MUDA中はフッタトグルに使わない
            mudaSyncHoldVisual();
            e.preventDefault();
            return;
          }
        }

        if (e.key === 'Control') { if (!e.repeat) ctrlPressedAlone = true; return; }
        ctrlPressedAlone = false;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (typing) return;
        const pressed = e.key === ' ' ? 'Space' : (e.key.length === 1 ? e.key.toLowerCase() : e.key);
        for (const toolName of Object.keys(keybindings)) {
          if (keybindings[toolName] === pressed) { selectPgTool(toolName); break; }
        }
      });

      window.addEventListener('keyup', (e) => {
        if (simMode === 'muda') {
          if (e.key === 'Shift') {
            mudaShift = false;
            mudaSyncHoldVisual();
          } else if (e.key === ' ' || e.code === 'Space') {
            mudaSpace = false;
            mudaSyncHoldVisual();
          } else if (e.key === 'Control') {
            mudaCtrl = false;
            mudaSyncHoldVisual();
            ctrlPressedAlone = false;
          }
          return;
        }
        if (e.key === 'Control' && ctrlPressedAlone) {
          ctrlPressedAlone = false;
          toolboxFooter.classList.toggle('hidden');
        }
      });

      // フォーカス喪失時に修飾キーが張り付かないようにする
      window.addEventListener('blur', () => {
        if (mudaShift || mudaCtrl || mudaSpace) {
          mudaShift = false;
          mudaCtrl = false;
          mudaSpace = false;
          mudaSyncHoldVisual();
        }
      });

      document.getElementById('slider-wind').addEventListener('input', (e) => { snowWind = parseFloat(e.target.value); });
      document.getElementById('slider-snowrate').addEventListener('input', (e) => { snowRate = parseInt(e.target.value, 10); });
      // 演算精度（サブステップ）: 以前は配線されていなかったため追加。下げると軽くなる
      const sliderSubsteps = document.getElementById('slider-substeps');
      if (sliderSubsteps) {
        sliderSubsteps.addEventListener('input', (e) => {
          substeps = parseInt(e.target.value, 10) || 1;
          const lbl = document.getElementById('val-substeps');
          if (lbl) lbl.textContent = `${substeps} 回`;
        });
      }
      document.getElementById('slider-brush').addEventListener('input', (e) => {
        pgBrushRadius = parseInt(e.target.value, 10);
        document.getElementById('val-brush').textContent = `${pgBrushRadius}px`;
      });

      document.getElementById('btn-pg-fill').addEventListener('click', () => {
        ensureAudioReady();
        const pal = (simMode === 'snow') ? MATERIALS.snow.palette : MATERIALS[currentMat].palette;
        ensureCapacity(activeGrainCount + grainCount);
        for (let k = 0; k < grainCount; k++) {
          const idx = activeGrainCount++;
          px[idx] = (Math.random() * 2 - 1) * (PG_HALF_W - grainRadius * 3);
          py[idx] = -PG_HALF_H + 10 + Math.random() * 140;
          vx[idx] = (Math.random() - 0.5) * 0.5;
          vy[idx] = 0;
          pState[idx] = 0; pSleepTimer[idx] = 0;
          const c = pal[Math.floor(Math.random() * pal.length)];
          pColor[idx] = (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
        }
        playModeInteractionSound(540, 0.08);
      });

      document.getElementById('btn-pg-clear-sand').addEventListener('click', () => {
        activeGrainCount = 0;
        meshGrid.fill(0); triOcc.fill(0); triVx.fill(0); triVy.fill(0);
        if (triFall) triFall.fill(0);
        settledCount = 0;
        updateCountUI();
      });

      document.getElementById('btn-pg-clear-wall').addEventListener('click', () => {
        pgWallGrid.fill(0); pgSpecialGrid.fill(0); invalidatePgSpecial(); wallFieldDirty = true;
        wakeAllGrains();
      });

      window.addEventListener('resize', () => {
        resizeCanvas();
        if (simMode === 'muda') {
          mudaSetUI(!allUiHidden);
          mudaInit();
          return;
        }
        mudaSetUI(false);
        if (simMode !== 'hourglass') {
          syncSimDimensionsToViewport();
          if (simMode === 'playground') initPlaygroundStarterWalls();
          else initSnowStarterWalls();
          wakeAllGrains();
        }
      });

      window.addEventListener('load', () => {
        renderKeybindBadges();
        syncHourglassDurationUI();
        resizeCanvas();
        syncSimDimensionsToViewport();
        setMode(simMode);
        requestAnimationFrame(loop);
      });

})();
