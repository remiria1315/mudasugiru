/**
 * WebGL2 GPU バックエンド
 * - 描画: ポイントスプライト
 * - 物理: Transform Feedback による位置・速度更新（MUDA / 砂の積分）
 */
(function (global) {
  'use strict';

  // ---------- shaders ----------
  const DRAW_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_pos;
layout(location=1) in vec4 a_color;
uniform vec2 u_res;
uniform float u_pointScale;
out vec4 v_color;
void main() {
  vec2 clip = (a_pos / u_res) * 2.0 - 1.0;
  clip.y = -clip.y;
  gl_Position = vec4(clip, 0.0, 1.0);
  gl_PointSize = u_pointScale;
  v_color = a_color;
}
`;

  const DRAW_FS = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 outColor;
uniform float u_alpha;
uniform float u_halo;
uniform sampler2D u_tex;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0) discard;
  if (u_halo > 0.5) {
    // CPU で生成したブラー用テクスチャを表示（境目が出ないよう線形補間でなめらかに減衰）
    float ta = texture(u_tex, gl_PointCoord).a;
    outColor = vec4(v_color.rgb, ta * u_alpha);
    return;
  }
  float a = smoothstep(1.0, 0.5, d);
  outColor = vec4(v_color.rgb, v_color.a * a * u_alpha);
}
`;

  // MUDA / sand 共通: pos+vel を更新して TF で書き出す
  // a_state: 0=active, それ以外は固定（砂の圧縮粒子）
  const STEP_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_pos;
layout(location=1) in vec2 a_vel;
layout(location=2) in float a_state;

uniform float u_dt;
uniform float u_drag;
uniform vec2 u_gravity;      // 毎フレーム加算する加速度
uniform vec2 u_boundsMin;    // 砂: (-halfW,-halfH) / MUDA: (0,0)
uniform vec2 u_boundsMax;
uniform vec2 u_mouse;
uniform float u_mouseDown;   // 0/1
uniform float u_force;       // ポインタ力
uniform float u_swirl;
uniform float u_radius;      // ポインタ影響半径
uniform float u_mode;        // 0=muda 1=sand
uniform float u_wind;

out vec2 v_pos;
out vec2 v_vel;
out float v_state;

void main() {
  vec2 pos = a_pos;
  vec2 vel = a_vel;
  float st = a_state;

  if (st > 0.5) {
    // 固定（圧縮済みなど）
    v_pos = pos;
    v_vel = vec2(0.0);
    v_state = st;
    return;
  }

  if (u_mode < 0.5) {
    // ---- MUDA ----
    if (u_mouseDown > 0.5) {
      vec2 d = u_mouse - pos;
      float dist = length(d);
      if (dist < u_radius && dist > 0.001) {
        vec2 n = d / dist;
        vec2 t = vec2(-n.y, n.x);
        vel += n * u_force * 100.0;
        vel += t * u_force * u_swirl * 100.0;
      }
    }
    // ジャイロ重力
    vel += u_gravity * u_dt * 60.0;
    vel *= u_drag;
    pos += vel * u_dt * 60.0;
    // 壁反射
    if (pos.x < u_boundsMin.x) { pos.x = u_boundsMin.x; vel.x = -vel.x; }
    if (pos.x > u_boundsMax.x) { pos.x = u_boundsMax.x; vel.x = -vel.x; }
    if (pos.y < u_boundsMin.y) { pos.y = u_boundsMin.y; vel.y = -vel.y; }
    if (pos.y > u_boundsMax.y) { pos.y = u_boundsMax.y; vel.y = -vel.y; }
  } else {
    // ---- SAND / SNOW 積分 ----
    vel *= u_drag;
    vel += u_gravity;
    vel.x += u_wind;
    // 速度制限
    float maxV = 4.0;
    float sp = length(vel);
    if (sp > maxV) vel *= maxV / sp;
    pos += vel;
    if (pos.x < u_boundsMin.x) { pos.x = u_boundsMin.x; vel.x *= -0.2; }
    if (pos.x > u_boundsMax.x) { pos.x = u_boundsMax.x; vel.x *= -0.2; }
    if (pos.y < u_boundsMin.y) { pos.y = u_boundsMin.y; vel.y *= 0.2; }
    if (pos.y > u_boundsMax.y) { pos.y = u_boundsMax.y; vel.y = 0.0; vel.x *= 0.2; }
  }

  v_pos = pos;
  v_vel = vel;
  v_state = st;
}
`;

  const STEP_FS = `#version 300 es
precision mediump float;
out vec4 outColor;
void main() { outColor = vec4(0.0); }
`;

  function createShader(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const err = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw new Error(err);
    }
    return s;
  }

  function createProgram(gl, vsSrc, fsSrc, varyings) {
    const vs = createShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = createShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    if (varyings && varyings.length) {
      gl.transformFeedbackVaryings(p, varyings, gl.SEPARATE_ATTRIBS);
    }
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p));
    }
    return p;
  }

  function loc(gl, p, name) { return gl.getUniformLocation(p, name); }

  const SimGPU = {
    available: false,
    enabled: false,
    physicsEnabled: false,
    canvas: null,
    gl: null,

    // draw
    drawProg: null,
    drawVao: null,
    colorBuf: null,
    uRes: null,
    uPointScale: null,

    // step (TF)
    stepProg: null,
    tf: null,
    // ping-pong buffers
    bufPos: [null, null],
    bufVel: [null, null],
    bufState: [null, null],
    vaoStep: [null, null],
    readIdx: 0,
    capacity: 0,
    count: 0,

    // CPU staging
    posCPU: null,
    velCPU: null,
    stateCPU: null,
    colCPU: null,

    _dpr: 1,
    _cssW: 1,
    _cssH: 1,
    simW: 0,
    simH: 0,
    mudaDirty: true,

    init(hostCanvas) {
      try {
        const canvas = document.createElement('canvas');
        canvas.id = 'sim-canvas-gpu';
        canvas.className = 'absolute inset-0 w-full h-full pointer-events-none';
        canvas.style.display = 'none';
        hostCanvas.parentElement.appendChild(canvas);

        const gl = canvas.getContext('webgl2', {
          alpha: true,
          antialias: false,
          premultipliedAlpha: true,
          preserveDrawingBuffer: true,
        });
        if (!gl) return false;

        const drawProg = createProgram(gl, DRAW_VS, DRAW_FS);
        const stepProg = createProgram(gl, STEP_VS, STEP_FS, ['v_pos', 'v_vel', 'v_state']);

        const colorBuf = gl.createBuffer();
        const tf = gl.createTransformFeedback();

        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.RASTERIZER_DISCARD); // default off when drawing
        gl.disable(gl.RASTERIZER_DISCARD);

        this.canvas = canvas;
        this.gl = gl;
        this.drawProg = drawProg;
        this.stepProg = stepProg;
        this.colorBuf = colorBuf;
        this.tf = tf;
        this.uRes = loc(gl, drawProg, 'u_res');
        this.uPointScale = loc(gl, drawProg, 'u_pointScale');
        this.uAlpha = loc(gl, drawProg, 'u_alpha');
        this.uHalo = loc(gl, drawProg, 'u_halo');
        this.uTex = loc(gl, drawProg, 'u_tex');
        this._initGlowTexture(gl);
        this.available = true;
        this.physicsEnabled = true;
        this.ensureCapacity(8192);
        return true;
      } catch (e) {
        console.warn('[SimGPU] init failed', e);
        this.available = false;
        this.physicsEnabled = false;
        return false;
      }
    },

    ensureCapacity(n) {
      const gl = this.gl;
      if (!gl) return;
      if (n <= this.capacity && this.bufPos[0]) return;
      const cap = Math.max(n, this.capacity * 2 || 0, 4096);
      this.posCPU = new Float32Array(cap * 2);
      this.velCPU = new Float32Array(cap * 2);
      this.stateCPU = new Float32Array(cap);
      this.colCPU = new Uint8Array(cap * 4);

      for (let i = 0; i < 2; i++) {
        if (this.bufPos[i]) {
          gl.deleteBuffer(this.bufPos[i]);
          gl.deleteBuffer(this.bufVel[i]);
          gl.deleteBuffer(this.bufState[i]);
          gl.deleteVertexArray(this.vaoStep[i]);
        }
        this.bufPos[i] = gl.createBuffer();
        this.bufVel[i] = gl.createBuffer();
        this.bufState[i] = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos[i]);
        gl.bufferData(gl.ARRAY_BUFFER, cap * 2 * 4, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.bufVel[i]);
        gl.bufferData(gl.ARRAY_BUFFER, cap * 2 * 4, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.bufState[i]);
        gl.bufferData(gl.ARRAY_BUFFER, cap * 4, gl.DYNAMIC_DRAW);

        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos[i]);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.bufVel[i]);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.bufState[i]);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);
        this.vaoStep[i] = vao;
      }

      if (this.drawVao) gl.deleteVertexArray(this.drawVao);
      this.drawVao = gl.createVertexArray();
      // draw VAO は step のたびに pos バッファを差し替える

      this.capacity = cap;
      this.readIdx = 0;
      this.mudaDirty = true;
    },

    setEnabled(on) {
      this.enabled = !!(on && this.available);
      if (this.canvas) this.canvas.style.display = 'none';
      this.mudaDirty = true;
    },

    resizeScreen(cssW, cssH, dpr) {
      this._cssW = cssW;
      this._cssH = cssH;
      this._dpr = dpr;
    },

    ensureSize(w, h) {
      if (!this.available) return;
      w = Math.max(1, w | 0);
      h = Math.max(1, h | 0);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.simW = w;
      this.simH = h;
      this.gl.viewport(0, 0, w, h);
    },

    // ----- upload / download -----
    uploadParticles(count, getPosVelState) {
      this.ensureCapacity(count);
      for (let i = 0; i < count; i++) {
        const s = getPosVelState(i);
        this.posCPU[i * 2] = s.x;
        this.posCPU[i * 2 + 1] = s.y;
        this.velCPU[i * 2] = s.vx;
        this.velCPU[i * 2 + 1] = s.vy;
        this.stateCPU[i] = s.state || 0;
      }
      this.count = count;
      const gl = this.gl;
      const idx = this.readIdx;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos[idx]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.posCPU.subarray(0, count * 2));
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufVel[idx]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.velCPU.subarray(0, count * 2));
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufState[idx]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.stateCPU.subarray(0, count));
    },

    uploadFromArrays(px, py, vx, vy, pState, count) {
      this.ensureCapacity(count);
      for (let i = 0; i < count; i++) {
        this.posCPU[i * 2] = px[i];
        this.posCPU[i * 2 + 1] = py[i];
        this.velCPU[i * 2] = vx[i];
        this.velCPU[i * 2 + 1] = vy[i];
        this.stateCPU[i] = pState ? pState[i] : 0;
      }
      this.count = count;
      const gl = this.gl;
      const idx = this.readIdx;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos[idx]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.posCPU.subarray(0, count * 2));
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufVel[idx]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.velCPU.subarray(0, count * 2));
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufState[idx]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.stateCPU.subarray(0, count));
    },

    downloadToArrays(px, py, vx, vy, pState, count) {
      if (!this.available || count <= 0) return;
      const gl = this.gl;
      const idx = this.readIdx;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos[idx]);
      gl.getBufferSubData(gl.ARRAY_BUFFER, 0, this.posCPU.subarray(0, count * 2));
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufVel[idx]);
      gl.getBufferSubData(gl.ARRAY_BUFFER, 0, this.velCPU.subarray(0, count * 2));
      for (let i = 0; i < count; i++) {
        px[i] = this.posCPU[i * 2];
        py[i] = this.posCPU[i * 2 + 1];
        vx[i] = this.velCPU[i * 2];
        vy[i] = this.velCPU[i * 2 + 1];
      }
    },

    downloadToMuda(particles) {
      const n = particles.length;
      if (!n) return;
      const gl = this.gl;
      const idx = this.readIdx;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos[idx]);
      gl.getBufferSubData(gl.ARRAY_BUFFER, 0, this.posCPU.subarray(0, n * 2));
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufVel[idx]);
      gl.getBufferSubData(gl.ARRAY_BUFFER, 0, this.velCPU.subarray(0, n * 2));
      for (let i = 0; i < n; i++) {
        particles[i].x = this.posCPU[i * 2];
        particles[i].y = this.posCPU[i * 2 + 1];
        particles[i].vx = this.velCPU[i * 2];
        particles[i].vy = this.velCPU[i * 2 + 1];
      }
    },

    // ----- physics step -----
    step(opts) {
      if (!this.enabled || !this.physicsEnabled || this.count <= 0) return;
      const gl = this.gl;
      const src = this.readIdx;
      const dst = 1 - src;
      const n = this.count;

      gl.useProgram(this.stepProg);
      const P = this.stepProg;
      gl.uniform1f(loc(gl, P, 'u_dt'), opts.dt || 0.016);
      gl.uniform1f(loc(gl, P, 'u_drag'), opts.drag != null ? opts.drag : 0.99);
      gl.uniform2f(loc(gl, P, 'u_gravity'), opts.gx || 0, opts.gy || 0);
      gl.uniform2f(loc(gl, P, 'u_boundsMin'), opts.minX, opts.minY);
      gl.uniform2f(loc(gl, P, 'u_boundsMax'), opts.maxX, opts.maxY);
      gl.uniform2f(loc(gl, P, 'u_mouse'), opts.mouseX || 0, opts.mouseY || 0);
      gl.uniform1f(loc(gl, P, 'u_mouseDown'), opts.mouseDown ? 1 : 0);
      gl.uniform1f(loc(gl, P, 'u_force'), opts.force || 0);
      gl.uniform1f(loc(gl, P, 'u_swirl'), opts.swirl || 0);
      gl.uniform1f(loc(gl, P, 'u_radius'), opts.radius || 180);
      gl.uniform1f(loc(gl, P, 'u_mode'), opts.mode === 'sand' ? 1 : 0);
      gl.uniform1f(loc(gl, P, 'u_wind'), opts.wind || 0);

      gl.bindVertexArray(this.vaoStep[src]);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.tf);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.bufPos[dst]);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 1, this.bufVel[dst]);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 2, this.bufState[dst]);

      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, n);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);

      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.bindVertexArray(null);
      this.readIdx = dst;
    },

    // ----- draw -----
    _uploadColors(count, colorFn) {
      for (let i = 0; i < count; i++) {
        const c = colorFn(i);
        this.colCPU[i * 4] = c[0];
        this.colCPU[i * 4 + 1] = c[1];
        this.colCPU[i * 4 + 2] = c[2];
        this.colCPU[i * 4 + 3] = c[3];
      }
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.colCPU.subarray(0, count * 4), gl.DYNAMIC_DRAW);
    },

    _initGlowTexture(gl) {
      // ブラー専用テクスチャを CPU で生成してアップロード（ガウス風の減衰）
      const N = 64;
      const c = document.createElement('canvas');
      c.width = c.height = N;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
      const stops = [[0, 1], [0.15, 0.85], [0.3, 0.62], [0.45, 0.38], [0.6, 0.2], [0.75, 0.09], [0.9, 0.03], [1, 0]];
      for (const [t, a] of stops) grd.addColorStop(t, `rgba(255,255,255,${a})`);
      g.fillStyle = grd;
      g.fillRect(0, 0, N, N);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.glowTex = tex;
      gl.useProgram(this.drawProg);
      gl.uniform1i(this.uTex, 0);
    },

    _drawPoints(count, pointSize, alpha = 1, clear = true, halo = 0) {
      const gl = this.gl;
      const idx = this.readIdx;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      if (clear) {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.useProgram(this.drawProg);
      gl.uniform2f(this.uRes, this.canvas.width, this.canvas.height);
      gl.uniform1f(this.uPointScale, pointSize);
      gl.uniform1f(this.uAlpha, alpha);
      gl.uniform1f(this.uHalo, halo);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.glowTex);

      gl.bindVertexArray(this.drawVao || null);
      // 手動バインド（drawVao 簡略）
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos[idx]);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuf);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);

      gl.drawArrays(gl.POINTS, 0, count);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    },

    /**
     * 砂: 積分を GPU → 必要なら CPU に戻す → 色を付けて sim 解像度で描画
     * return canvas for drawImage
     */
    renderSand(px, py, pColor, pState, count, simW, simH, pointSize, vx, vy, stepOpts) {
      if (!this.enabled || count <= 0) return null;
      this.ensureSize(simW, simH);

      // 物理ステップ（呼び出し側が stepOpts を渡したとき）
      if (stepOpts && this.physicsEnabled && vx && vy) {
        this.uploadFromArrays(px, py, vx, vy, pState, count);
        this.step(Object.assign({ mode: 'sand', minX: -simW * 0.5, maxX: simW * 0.5, minY: -simH * 0.5, maxY: simH * 0.5 }, stepOpts));
        this.downloadToArrays(px, py, vx, vy, pState, count);
      }

      // 描画用に pos を sim ピクセル座標へ変換して一時バッファへ
      // （中央原点 → 0..simW）
      const halfW = simW * 0.5;
      const halfH = simH * 0.5;
      this.ensureCapacity(count);
      let w = 0;
      for (let i = 0; i < count; i++) {
        if (false && pState && pState[i] === 2) continue; // 表示は粒子のまま（圧縮は物理のみ）
        this.posCPU[w * 2] = px[i] + halfW;
        this.posCPU[w * 2 + 1] = py[i] + halfH;
        const c = pColor[i] >>> 0;
        this.colCPU[w * 4] = c & 255;
        this.colCPU[w * 4 + 1] = (c >>> 8) & 255;
        this.colCPU[w * 4 + 2] = (c >>> 16) & 255;
        this.colCPU[w * 4 + 3] = (c >>> 24) & 255;
        w++;
      }
      // pos を GPU バッファへ（描画専用パス）
      const gl = this.gl;
      const idx = this.readIdx;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos[idx]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.posCPU.subarray(0, w * 2));
      gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.colCPU.subarray(0, w * 4), gl.DYNAMIC_DRAW);
      this._drawPoints(w, Math.max(1.5, pointSize * 2.2));
      return this.canvas;
    },

    /**
     * MUDA: GPU 物理 + 描画
     */
    renderMuda(particles, baseR, isLightTheme, opts) {
      if (!this.enabled) return null;
      const dpr = this._dpr || 1;
      const w = Math.max(1, Math.floor((this._cssW || 1) * dpr));
      const h = Math.max(1, Math.floor((this._cssH || 1) * dpr));
      this.ensureSize(w, h);
      const n = particles.length;
      if (n <= 0) return this.canvas;

      if (this.mudaDirty || this.count !== n) {
        this.uploadParticles(n, (i) => ({
          x: particles[i].x * dpr,
          y: particles[i].y * dpr,
          vx: particles[i].vx * dpr,
          vy: particles[i].vy * dpr,
          state: 0,
        }));
        this.mudaDirty = false;
      }

      if (this.physicsEnabled && opts) {
        this.step({
          mode: 'muda',
          dt: opts.dt,
          drag: opts.drag,
          minX: 0,
          minY: 0,
          maxX: w,
          maxY: h,
          mouseX: (opts.mouseX || 0) * dpr,
          mouseY: (opts.mouseY || 0) * dpr,
          mouseDown: opts.mouseDown,
          force: (opts.force || 0) / Math.max(dpr, 1), // 力をピクセル系に
          swirl: opts.swirl || 0,
          radius: (opts.radius || 180) * dpr,
          gx: (opts.gx || 0) * dpr,
          gy: (opts.gy || 0) * dpr,
        });
        // 線描画・コリジョン用に CPU へ
        this.downloadToMuda(particles);
        // download は CSS ピクセルに戻す
        for (let i = 0; i < n; i++) {
          particles[i].x /= dpr;
          particles[i].y /= dpr;
          particles[i].vx /= dpr;
          particles[i].vy /= dpr;
        }
        // 次フレーム用に CSS→device で再アップロードが必要
        this.mudaDirty = true;
      }

      // 色
      this._uploadColors(n, (i) => {
        const p = particles[i];
        const curSpeed = Math.hypot(p.vx, p.vy) * 60;
        const currentH = (p.baseH + curSpeed / 16) % 360;
        const currentS = Math.min(100, p.baseS + curSpeed / 64);
        const currentV = Math.min(100, p.baseV + curSpeed / 128);
        const l = ((200 - currentS) * currentV) / 100;
        const hslS = l === 0 || l === 200 ? 0 : (currentS * currentV) / (l <= 100 ? l : 200 - l);
        const hslL = Math.min(100, l / 2 + (isLightTheme ? 0 : 10));
        const rgb = hslToRgb(currentH, hslS, hslL);
        return [rgb[0], rgb[1], rgb[2], 230];
      });

      // 描画用 pos を device px で upload
      for (let i = 0; i < n; i++) {
        this.posCPU[i * 2] = particles[i].x * dpr;
        this.posCPU[i * 2 + 1] = particles[i].y * dpr;
      }
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos[this.readIdx]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.posCPU.subarray(0, n * 2));

      let sumR = 0;
      for (let i = 0; i < n; i++) {
        const curSpeed = Math.hypot(particles[i].vx, particles[i].vy) * 60;
        sumR += Math.max(0.1, baseR + curSpeed / 512);
      }
      const avgR = (sumR / n) * dpr;
      // グロー: 大きく薄い光の輪を先に描き、その上に粒子本体を描く
      const glowPx = (opts && opts.glow) ? opts.glow * dpr : 0;
      const coreSize = Math.max(2, avgR * 2.0);
      if (glowPx > 0) {
        // 粒子ごとの半径 + グロー半径の光輪（CPU の放射グラデーションと同じ見た目）
        this._drawPoints(n, coreSize + glowPx * 2, 0.16, true, 1);
        this._drawPoints(n, coreSize, 1, false);
      } else {
        this._drawPoints(n, coreSize, 1, true);
      }
      return this.canvas;
    },

    markMudaDirty() {
      this.mudaDirty = true;
    },
  };

  function hslToRgb(h, s, l) {
    s /= 100;
    l /= 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const hp = h / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    let r = 0, g = 0, b = 0;
    if (hp >= 0 && hp < 1) { r = c; g = x; }
    else if (hp < 2) { r = x; g = c; }
    else if (hp < 3) { g = c; b = x; }
    else if (hp < 4) { g = x; b = c; }
    else if (hp < 5) { r = x; b = c; }
    else { r = c; b = x; }
    const m = l - c / 2;
    return [
      Math.round((r + m) * 255),
      Math.round((g + m) * 255),
      Math.round((b + m) * 255),
    ];
  }

  global.SimGPU = SimGPU;
})(window);
