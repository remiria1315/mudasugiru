/**
 * Mode: pfp — マイクラスキンからPFP（アイコン）を作るやつ
 *  - 無駄に使わないモード (2D): canvasに正面を貼るだけ。軽い。
 *  - 無駄に使うモード (3D): WebGLで箱モデル＋ポストシェーダー。重いｗ
 * UIは #pfp-panel の中にこのファイルが組み立てる。
 */
(function () {
  'use strict';
  window.ModeHandlers = window.ModeHandlers || {};

  /* ---------- スキンUV定義 ----------
   * box: [u, v, w, h, d] テクスチャ上の原点と寸法(px)
   * 面の並びは共通: top(u+d,v) bottom(u+d+w,v) right(u,v+d)
   * front(u+d,v+d) left(u+d+w,v+d) back(u+d+w+d,v+d)
   */
  // humanoid.custom.geo.json の bone/cube そのまま: origin/size/uv/pivot/inflate
  // pos は cube 中心 x/z と底面 y（inflate 分だけ下がる）
  const PARTS = {
    head:      { box: [0, 0, 8, 8, 8],    size: [8, 8, 8],    pos: [0, 24, 0],     pivot: [0, 24, 0] },
    hat:       { box: [32, 0, 8, 8, 8],   size: [8, 8, 8],    pos: [0, 24, 0],     pivot: [0, 24, 0], overlay: true, inflate: 0.5 },
    body:      { box: [16, 16, 8, 12, 4], size: [8, 12, 4],   pos: [0, 12, 0],     pivot: [0, 24, 0] },
    bodyOver:  { box: [16, 32, 8, 12, 4], size: [8, 12, 4],   pos: [0, 12, 0],     pivot: [0, 24, 0], overlay: true, inflate: 0.25 },
    armR:      { box: [40, 16, 4, 12, 4], size: [4, 12, 4],   pos: [-6, 12, 0],    pivot: [-5, 22, 0] },
    armROver:  { box: [40, 32, 4, 12, 4], size: [4, 12, 4],   pos: [-6, 12, 0],    pivot: [-5, 22, 0], overlay: true, inflate: 0.25 },
    armL:      { box: [32, 48, 4, 12, 4], size: [4, 12, 4],   pos: [6, 12, 0],     pivot: [5, 22, 0] },
    armLOver:  { box: [48, 48, 4, 12, 4], size: [4, 12, 4],   pos: [6, 12, 0],     pivot: [5, 22, 0], overlay: true, inflate: 0.25 },
    legR:      { box: [0, 16, 4, 12, 4],  size: [4, 12, 4],   pos: [-1.9, 0, 0],   pivot: [-1.9, 12, 0] },
    legROver:  { box: [0, 32, 4, 12, 4],  size: [4, 12, 4],   pos: [-1.9, 0, 0],   pivot: [-1.9, 12, 0], overlay: true, inflate: 0.25 },
    legL:      { box: [16, 48, 4, 12, 4], size: [4, 12, 4],   pos: [1.9, 0, 0],    pivot: [1.9, 12, 0] },
    legLOver:  { box: [0, 48, 4, 12, 4],  size: [4, 12, 4],   pos: [1.9, 0, 0],    pivot: [1.9, 12, 0], overlay: true, inflate: 0.25 },
  };
  // 2D正面の貼り付け先 [x, y]（16x32のキャラ空間、腕4px前提）
  const FRONT2D = {
    head: [4, 0], hat: [4, 0], body: [4, 8], bodyOver: [4, 8],
    armR: [0, 8], armROver: [0, 8], armL: [12, 8], armLOver: [12, 8],
    legR: [4.1, 20], legROver: [4.1, 20], legL: [7.9, 20], legLOver: [7.9, 20],
  };
  function faceUV(box, face) {
    const [u, v, w, h, d] = box;
    switch (face) {
      case 'top':    return [u + d, v, w, d];
      case 'bottom': return [u + d + w, v, w, d];
      case 'right':  return [u, v + d, d, h];
      case 'front':  return [u + d, v + d, w, h];
      case 'left':   return [u + d + w, v + d, d, h];
      case 'back':   return [u + d + w + d, v + d, w, h];
    }
    return [0, 0, 0, 0];
  }

  /* ---------- 状態 ---------- */
  const S = {
    mode: '2d',            // '2d' 無駄に使わない / '3d' 無駄に使う
    skin: null,            // HTMLCanvasElement 64x64 正規化済み
    skinName: 'サンプル',
    slim: false,
    bgType: 'gradient',    // gradient | solid | transparent
    bg1: '#3b82f6', bg2: '#8b5cf6',
    crop: 'upper',         // full | upper | face
    scale: 1, offX: 0, offY: 0,
    yaw: -0.5, pitch: 0.18, dist: 46, fov: 42,
    poseHead: 0, poseBody: 0, poseArmR: -0.15, poseArmL: 0.15, poseLeg: 0,
    glow: 0.55, chroma: 0.35, vignette: 0.45, rim: 0.7,
    spin: true, particles: true,
    exportSize: 1024,
  };
  let active = false, built = false, raf = 0;
  const $ = (id) => document.getElementById(id);

  /* ---------- サンプルスキン（自前生成のスティーブ風） ---------- */
  function makeSampleSkin() {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const x = c.getContext('2d');
    const fill = (u, v, w, h, col) => { x.fillStyle = col; x.fillRect(u, v, w, h); };
    const box = (u, v, w, h, d, cols) => {
      fill(u + d, v, w, d, cols.top || cols.front);
      fill(u + d + w, v, w, d, cols.bottom || cols.front);
      fill(u, v + d, d, h, cols.side || cols.front);
      fill(u + d, v + d, w, h, cols.front);
      fill(u + d + w, v + d, d, h, cols.side || cols.front);
      fill(u + d + w + d, v + d, w, h, cols.back || cols.front);
    };
    const skin = '#c68642', hair = '#3b2a1a', shirt = '#00aaaa', pants = '#3b4cc0', shoe = '#6b6b6b';
    box(0, 0, 8, 8, 8, { front: skin, side: skin, back: hair, top: hair, bottom: skin });
    // 顔: 目・鼻・口
    fill(8, 8, 8, 2, hair);
    fill(9, 11, 1, 1, '#ffffff'); fill(10, 11, 1, 1, '#4636c9');
    fill(13, 11, 1, 1, '#ffffff'); fill(14, 11, 1, 1, '#4636c9');
    fill(11, 12, 2, 1, '#a86a32'); fill(11, 14, 2, 1, '#7c4a21');
    box(32, 0, 8, 8, 8, { front: 'rgba(0,0,0,0)', side: 'rgba(0,0,0,0)', back: hair, top: hair, bottom: 'rgba(0,0,0,0)' });
    fill(40, 8, 8, 1, hair);
    box(16, 16, 8, 12, 4, { front: shirt, side: shirt, back: shirt, top: shirt, bottom: shirt });
    box(40, 16, 4, 12, 4, { front: skin, side: skin, back: skin, top: shirt, bottom: skin });
    fill(44, 20, 4, 4, shirt); fill(40, 20, 4, 4, shirt); fill(48, 20, 4, 4, shirt); fill(52, 20, 4, 4, shirt);
    box(32, 48, 4, 12, 4, { front: skin, side: skin, back: skin, top: shirt, bottom: skin });
    fill(36, 52, 4, 4, shirt); fill(32, 52, 4, 4, shirt); fill(40, 52, 4, 4, shirt); fill(44, 52, 4, 4, shirt);
    const leg = (u, v) => { box(u, v, 4, 12, 4, { front: pants, side: pants, back: pants, top: pants, bottom: shoe }); fill(u + 4, v + 14, 4, 2, shoe); };
    leg(0, 16); leg(16, 48);
    return c;
  }

  /* 64x32レガシー → 64x64へ正規化（左腕/左脚は右の鏡映） */
  function normalizeSkin(img) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = false;
    if (img.height >= 64) { x.drawImage(img, 0, 0, 64, 64); return c; }
    x.drawImage(img, 0, 0, 64, 32);
    // 左腕/左脚は右の鏡映（player_armor.json の mirror:true 相当）を
    // 現行UVへ焼き込む: 面ごとに左右反転し、right/left 面を入れ替える。
    // 領域全体を反転すると front/back の位置まで入れ替わってしまう。
    const mirrorFace = (su, sv, du, dv, w, h) => {
      x.save(); x.translate(du + w, dv); x.scale(-1, 1);
      x.drawImage(img, su, sv, w, h, 0, 0, w, h); x.restore();
    };
    const mirrorLimb = (su, sv, du, dv) => {
      const box = [su, sv, 4, 12, 4], dbox = [du, dv, 4, 12, 4];
      const swap = { right: 'left', left: 'right' };
      for (const face of ['top', 'bottom', 'right', 'front', 'left', 'back']) {
        const [fx, fy, fw, fh] = faceUV(box, face);
        const [tx, ty] = faceUV(dbox, swap[face] || face);
        mirrorFace(fx, fy, tx, ty, fw, fh);
      }
    };
    mirrorLimb(0, 16, 16, 48);   // 右脚 → 左脚
    mirrorLimb(40, 16, 32, 48);  // 右腕 → 左腕
    return c;
  }

  /* ---------- 2D描画 ---------- */
  function drawBackground(ctx, size) {
    if (S.bgType === 'transparent') return;
    if (S.bgType === 'solid') { ctx.fillStyle = S.bg1; ctx.fillRect(0, 0, size, size); return; }
    const g = ctx.createLinearGradient(0, 0, size, size);
    g.addColorStop(0, S.bg1); g.addColorStop(1, S.bg2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  }
  // キャラ空間(16x32)のうち切り取る矩形
  function cropRect() {
    if (S.crop === 'face') return { x: 3, y: -1, w: 10, h: 10 };
    if (S.crop === 'upper') return { x: -1, y: -1, w: 18, h: 18 };
    return { x: -1, y: -1, w: 18, h: 34 };
  }
  // 顔アップ: 後頭部を左右反転して少し大きく後ろに敷くと、髪の側面が
  // 顔の両脇に覗いて立体感が出る（参考実装のアイコン生成方式）
  function renderFaceIcon(ctx, size, ox, oy, unit) {
    const layers = [
      // [part, face, flip, grow]
      ['head', 'back', true, 0],
      ['hat', 'back', true, 0.25],
      ['head', 'front', false, 0],
      ['hat', 'front', false, 0.5],
    ];
    for (const [name, face, flip, grow] of layers) {
      const [su, sv, sw, sh] = faceUV(PARTS[name].box, face);
      const [dx, dy] = FRONT2D[name];
      const px = ox + (dx - grow) * unit, py = oy + (dy - grow) * unit;
      const pw = (sw + grow * 2) * unit, ph = (sh + grow * 2) * unit;
      if (flip) {
        ctx.save();
        ctx.translate(px + pw, py); ctx.scale(-1, 1);
        ctx.drawImage(S.skin, su, sv, sw, sh, 0, 0, pw, ph);
        ctx.restore();
      } else {
        ctx.drawImage(S.skin, su, sv, sw, sh, px, py, pw, ph);
      }
    }
  }
  function render2D(ctx, size) {
    ctx.clearRect(0, 0, size, size);
    drawBackground(ctx, size);
    if (!S.skin) return;
    ctx.imageSmoothingEnabled = false;
    const cr = cropRect();
    const unit = (size / Math.max(cr.w, cr.h)) * S.scale;
    const ox = size / 2 - (cr.x + cr.w / 2) * unit + S.offX * size / 100;
    const oy = size / 2 - (cr.y + cr.h / 2) * unit + S.offY * size / 100;
    if (S.crop === 'face') { renderFaceIcon(ctx, size, ox, oy, unit); return; }
    const order = ['legR', 'legL', 'armR', 'armL', 'body', 'head',
      'legROver', 'legLOver', 'armROver', 'armLOver', 'bodyOver', 'hat'];
    for (const name of order) {
      const p = PARTS[name];
      const [su, sv, sw, sh] = faceUV(p.box, 'front');
      let [dx, dy] = FRONT2D[name];
      let dw = sw;
      if (S.slim && name.startsWith('arm')) { dw = 3; if (name.startsWith('armR')) dx += 1; }
      // オーバーレイは geo の inflate 分だけ大きく
      const grow = p.inflate || 0;
      ctx.drawImage(S.skin, su, sv, sw, sh,
        ox + (dx - grow) * unit, oy + (dy - grow) * unit,
        (dw + grow * 2) * unit, (sh + grow * 2) * unit);
    }
  }

  /* ---------- 3D (WebGL) ---------- */
  let gl = null, glProg = null, postProg = null, skinTex = null, fbo = null, fboTex = null, depthRb = null;
  const VS = `
    attribute vec3 aPos; attribute vec2 aUV; attribute vec3 aNorm;
    uniform mat4 uMVP; uniform mat4 uModel;
    varying vec2 vUV; varying vec3 vNorm; varying vec3 vWorld;
    void main(){ vUV=aUV; vNorm=mat3(uModel)*aNorm; vec4 w=uModel*vec4(aPos,1.0); vWorld=w.xyz;
      gl_Position=uMVP*vec4(aPos,1.0); }`;
  const FS = `
    precision mediump float;
    uniform sampler2D uTex; uniform vec3 uCam; uniform float uRim; uniform vec3 uRimCol;
    varying vec2 vUV; varying vec3 vNorm; varying vec3 vWorld;
    void main(){
      vec4 c = texture2D(uTex, vUV);
      if (c.a < 0.05) discard;
      vec3 N = normalize(vNorm);
      vec3 L = normalize(vec3(0.5, 0.8, 0.6));
      float diff = 0.55 + 0.45 * max(dot(N, L), 0.0);
      vec3 V = normalize(uCam - vWorld);
      float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * uRim;
      vec3 col = c.rgb * diff + uRimCol * rim;
      gl_FragColor = vec4(col, c.a);
    }`;
  const POST_VS = `attribute vec2 aPos; varying vec2 vUV;
    void main(){ vUV = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }`;
  const POST_FS = `
    precision mediump float;
    uniform sampler2D uTex; uniform float uGlow; uniform float uChroma;
    uniform float uVig; uniform float uTime; uniform vec3 uBg1; uniform vec3 uBg2;
    uniform float uBgMode; uniform float uParticles;
    varying vec2 vUV;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
    void main(){
      vec2 d = vUV - 0.5;
      // 背景グラデーション + パーティクル（無駄）
      vec3 bg = mix(uBg1, uBg2, vUV.x*0.5 + vUV.y*0.5);
      if (uBgMode > 1.5) bg = vec3(0.0);
      else if (uBgMode > 0.5) bg = uBg1;
      if (uParticles > 0.5 && uBgMode < 1.5) {
        for (int i = 0; i < 40; i++) {
          float fi = float(i);
          vec2 p = vec2(hash(vec2(fi,1.0)), fract(hash(vec2(fi,2.0)) + uTime*(0.02+0.03*hash(vec2(fi,3.0)))));
          float dist = length((vUV - p) * vec2(1.0, 1.0));
          bg += vec3(0.5,0.7,1.0) * smoothstep(0.012, 0.0, dist) * 0.7;
        }
      }
      // 色収差
      float ca = uChroma * 0.012;
      vec4 c;
      c.r = texture2D(uTex, vUV + d*ca).r;
      c.g = texture2D(uTex, vUV).g;
      c.b = texture2D(uTex, vUV - d*ca).b;
      c.a = texture2D(uTex, vUV).a;
      // ブルームっぽいグロー（明部を多点サンプルでぼかす。無駄）
      vec3 glow = vec3(0.0);
      for (int i = 0; i < 12; i++) {
        float a = float(i) / 12.0 * 6.28318;
        for (int j = 1; j <= 3; j++) {
          vec2 off = vec2(cos(a), sin(a)) * float(j) * 0.006;
          vec4 s = texture2D(uTex, vUV + off);
          glow += s.rgb * s.a * smoothstep(0.35, 1.0, dot(s.rgb, vec3(0.333)));
        }
      }
      glow /= 36.0;
      vec3 col = mix(bg, c.rgb, c.a) + glow * uGlow * 1.6;
      float vig = 1.0 - uVig * smoothstep(0.35, 0.95, length(d)*1.4);
      col *= vig;
      float alpha = uBgMode > 1.5 ? max(c.a, min(1.0, length(glow)*uGlow)) : 1.0;
      gl_FragColor = vec4(col, alpha);
    }`;

  function compile(type, src) {
    const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(sh));
    return sh;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p); return p;
  }
  function initGL(canvas) {
    gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, alpha: true, antialias: true });
    if (!gl) return false;
    glProg = program(VS, FS); postProg = program(POST_VS, POST_FS);
    skinTex = gl.createTexture();
    fbo = gl.createFramebuffer(); fboTex = gl.createTexture(); depthRb = gl.createRenderbuffer();
    uploadSkinTexture();
    return true;
  }
  function uploadSkinTexture() {
    if (!gl || !S.skin) return;
    gl.bindTexture(gl.TEXTURE_2D, skinTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, S.skin);
  }

  // 行列ユーティリティ（列優先）
  const M = {
    ident: () => [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1],
    mul: (a, b) => { const o = new Array(16).fill(0);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
        for (let k = 0; k < 4; k++) o[c*4+r] += a[k*4+r] * b[c*4+k];
      return o; },
    trans: (x, y, z) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1],
    rotX: (a) => { const c = Math.cos(a), s = Math.sin(a); return [1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]; },
    rotY: (a) => { const c = Math.cos(a), s = Math.sin(a); return [c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]; },
    rotZ: (a) => { const c = Math.cos(a), s = Math.sin(a); return [c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]; },
    persp: (fovDeg, aspect, near, far) => {
      const f = 1 / Math.tan(fovDeg * Math.PI / 360), nf = 1 / (near - far);
      return [f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0];
    },
  };

  // 箱ジオメトリ: 位置/UV/法線
  function boxGeometry(part) {
    const inf = part.inflate || 0;
    const [w, h, d] = part.size.map(v => v + inf * 2);
    const x0 = -w/2, x1 = w/2, y0 = -inf, y1 = h - inf, z0 = -d/2, z1 = d/2;
    const faces = [
      // face, 4頂点(反時計), 法線
      ['front', [[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]], [0,0,1]],
      ['back',  [[x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0]], [0,0,-1]],
      ['right', [[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0]], [-1,0,0]],
      ['left',  [[x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1]], [1,0,0]],
      ['top',   [[x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0]], [0,1,0]],
      ['bottom',[[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]], [0,-1,0]],
    ];
    const pos = [], uv = [], norm = [], idx = [];
    faces.forEach(([face, verts, n], fi) => {
      const [su, sv, sw, sh] = faceUV(part.box, face);
      const u0 = su / 64, u1 = (su + sw) / 64, v0 = sv / 64, v1 = (sv + sh) / 64;
      // テクスチャは上下そのまま（FLIP_Yなし）なので v は下方向が+
      const uvs = face === 'top' || face === 'bottom'
        ? [[u0,v1],[u1,v1],[u1,v0],[u0,v0]]
        : [[u0,v1],[u1,v1],[u1,v0],[u0,v0]];
      verts.forEach((v, i) => { pos.push(...v); uv.push(...uvs[i]); norm.push(...n); });
      const b = fi * 4; idx.push(b, b+1, b+2, b, b+2, b+3);
    });
    return { pos, uv, norm, idx };
  }
  const geomCache = {};
  function drawPart(name, model, viewProj, camPos) {
    const part = PARTS[name];
    const cacheKey = name + (S.slim && name.startsWith('arm') ? '-slim' : '');
    if (!geomCache[cacheKey]) {
      const g = boxGeometry(S.slim && name.startsWith('arm')
        ? { ...part, size: [3, part.size[1], part.size[2]] } : part);
      const mk = (arr, type) => { const b = gl.createBuffer();
        gl.bindBuffer(type, b); gl.bufferData(type, type === gl.ELEMENT_ARRAY_BUFFER ? new Uint16Array(arr) : new Float32Array(arr), gl.STATIC_DRAW); return b; };
      geomCache[cacheKey] = { pos: mk(g.pos, gl.ARRAY_BUFFER), uv: mk(g.uv, gl.ARRAY_BUFFER),
        norm: mk(g.norm, gl.ARRAY_BUFFER), idx: mk(g.idx, gl.ELEMENT_ARRAY_BUFFER), count: g.idx.length };
    }
    const g = geomCache[cacheKey];
    const bind = (buf, attr, size) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      const loc = gl.getAttribLocation(glProg, attr);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); };
    bind(g.pos, 'aPos', 3); bind(g.uv, 'aUV', 2); bind(g.norm, 'aNorm', 3);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.idx);
    gl.uniformMatrix4fv(gl.getUniformLocation(glProg, 'uModel'), false, model);
    gl.uniformMatrix4fv(gl.getUniformLocation(glProg, 'uMVP'), false, M.mul(viewProj, model));
    gl.uniform3fv(gl.getUniformLocation(glProg, 'uCam'), camPos);
    gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_SHORT, 0);
  }

  function hexRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function render3D(canvas, size, timeMs) {
    if (!gl) return;
    const W = size, H = size;
    // FBOへシーン描画
    gl.bindTexture(gl.TEXTURE_2D, fboTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fboTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const targetY = S.crop === 'face' ? 27 : S.crop === 'upper' ? 20 : 16;
    const dist = S.dist / S.scale;
    const cam = [
      Math.sin(S.yaw) * Math.cos(S.pitch) * dist,
      targetY + Math.sin(S.pitch) * dist,
      Math.cos(S.yaw) * Math.cos(S.pitch) * dist,
    ];
    // lookAt
    const fwd = norm3([0 - cam[0], targetY - cam[1], 0 - cam[2]]);
    const right = norm3(cross3(fwd, [0, 1, 0]));
    const up = cross3(right, fwd);
    const view = [right[0], up[0], -fwd[0], 0, right[1], up[1], -fwd[1], 0,
      right[2], up[2], -fwd[2], 0,
      -dot3(right, cam), -dot3(up, cam), dot3(fwd, cam), 1];
    const vp = M.mul(M.persp(S.fov, 1, 0.1, 300), view);
    // 画面オフセット
    const off = M.trans(S.offX / 8, -S.offY / 8, 0);

    gl.useProgram(glProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, skinTex);
    gl.uniform1i(gl.getUniformLocation(glProg, 'uTex'), 0);
    gl.uniform1f(gl.getUniformLocation(glProg, 'uRim'), S.rim);
    gl.uniform3fv(gl.getUniformLocation(glProg, 'uRimCol'), hexRgb(S.bg2));

    const bodyM = M.mul(off, M.mul(M.trans(0, 12, 0), M.rotY(S.poseBody)));
    const local = (parent, pivot, rot, pos) => M.mul(parent,
      M.mul(M.trans(pivot[0], pivot[1] - 12, pivot[2]),
        M.mul(rot, M.trans(pos[0] - pivot[0], pos[1] - pivot[1], pos[2] - pivot[2]))));
    const headM = local(bodyM, PARTS.head.pivot, M.mul(M.rotY(S.poseHead), M.rotX(S.pitch * 0.3)), PARTS.head.pos);
    const armRM = local(bodyM, PARTS.armR.pivot, M.rotX(S.poseArmR), PARTS.armR.pos);
    const armLM = local(bodyM, PARTS.armL.pivot, M.rotX(S.poseArmL), PARTS.armL.pos);
    const legRM = local(M.mul(off, M.trans(0, 12, 0)), PARTS.legR.pivot, M.rotX(S.poseLeg), PARTS.legR.pos);
    const legLM = local(M.mul(off, M.trans(0, 12, 0)), PARTS.legL.pivot, M.rotX(-S.poseLeg), PARTS.legL.pos);
    const bodyLocal = M.mul(bodyM, M.trans(0, -12, 0));
    const draws = [
      ['legR', legRM], ['legL', legLM], ['body', bodyLocal],
      ['armR', armRM], ['armL', armLM], ['head', headM],
      ['legROver', legRM], ['legLOver', legLM], ['bodyOver', bodyLocal],
      ['armROver', armRM], ['armLOver', armLM], ['hat', headM],
    ];
    for (const [name, m] of draws) drawPart(name, m, vp, cam);

    // ポストプロセス
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(postProg);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(postProg, 'aPos');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fboTex);
    const u = (n) => gl.getUniformLocation(postProg, n);
    gl.uniform1i(u('uTex'), 0);
    gl.uniform1f(u('uGlow'), S.glow); gl.uniform1f(u('uChroma'), S.chroma);
    gl.uniform1f(u('uVig'), S.vignette); gl.uniform1f(u('uTime'), timeMs / 1000);
    gl.uniform3fv(u('uBg1'), hexRgb(S.bg1)); gl.uniform3fv(u('uBg2'), hexRgb(S.bg2));
    gl.uniform1f(u('uBgMode'), S.bgType === 'transparent' ? 2 : S.bgType === 'solid' ? 1 : 0);
    gl.uniform1f(u('uParticles'), S.particles ? 1 : 0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.deleteBuffer(quad);
  }
  const norm3 = (v) => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const cross3 = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const dot3 = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];

  /* ---------- UI ---------- */
  function el(html) { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; }
  const btnCls = 'px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer';
  function slider(label, min, max, step, get, set, fmt) {
    const row = el(`<label style="display:flex;align-items:center;gap:8px;font-size:12px;color:#cbd5e1;">
      <span style="width:92px;flex:none;">${label}</span>
      <input type="range" min="${min}" max="${max}" step="${step}" style="flex:1;accent-color:#22c55e;">
      <span style="width:44px;text-align:right;font-variant-numeric:tabular-nums;"></span></label>`);
    const input = row.querySelector('input'), val = row.querySelectorAll('span')[1];
    const sync = () => { input.value = get(); val.textContent = fmt ? fmt(get()) : get(); };
    input.addEventListener('input', () => { set(parseFloat(input.value)); sync(); requestRender(); });
    sync(); row._sync = sync;
    return row;
  }
  function section(title) {
    const s = el(`<div style="background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:8px;">
      <div style="font-size:12px;font-weight:700;color:#e2e8f0;border-bottom:1px solid rgba(255,255,255,.1);padding-bottom:6px;">${title}</div></div>`);
    return s;
  }

  let canvas2d, canvas3d, statusEl, modeBtns = {}, syncers = [];
  function buildUI() {
    const panel = $('pfp-panel');
    panel.innerHTML = '';
    const wrap = el(`<div style="display:flex;flex-wrap:wrap;gap:16px;justify-content:center;align-items:flex-start;max-width:1060px;margin:0 auto;"></div>`);
    const left = el(`<div style="display:flex;flex-direction:column;gap:10px;align-items:center;"></div>`);
    const right = el(`<div style="display:flex;flex-direction:column;gap:12px;width:min(360px,92vw);"></div>`);

    // モード切替
    const modeRow = el(`<div style="display:flex;gap:8px;"></div>`);
    const mkMode = (mode, label, activeCls) => {
      const b = el(`<button type="button" class="${btnCls}">${label}</button>`);
      b.addEventListener('click', () => { S.mode = mode; syncMode(); requestRender(); });
      modeBtns[mode] = { b, activeCls };
      modeRow.appendChild(b);
    };
    mkMode('2d', '無駄に使わない (2D)', 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60');
    mkMode('3d', '無駄に使うｗ (3D・シェーダー)', 'bg-fuchsia-500/25 text-fuchsia-200 border-fuchsia-400/60');
    left.appendChild(modeRow);

    const stage = el(`<div style="position:relative;width:min(480px,92vw);aspect-ratio:1;border-radius:18px;overflow:hidden;border:1px solid rgba(255,255,255,.14);background:repeating-conic-gradient(#1e293b 0% 25%, #0f172a 0% 50%) 0 0/24px 24px;touch-action:none;cursor:grab;"></div>`);
    canvas2d = el(`<canvas width="512" height="512" style="width:100%;height:100%;display:block;image-rendering:pixelated;"></canvas>`);
    canvas3d = el(`<canvas width="512" height="512" style="width:100%;height:100%;display:none;"></canvas>`);
    stage.appendChild(canvas2d); stage.appendChild(canvas3d);
    left.appendChild(stage);
    statusEl = el(`<div style="font-size:12px;color:#94a3b8;min-height:16px;text-align:center;"></div>`);
    left.appendChild(statusEl);

    // ドラッグ: 3Dは回転、2Dは位置。ホイールでズーム
    let drag = null;
    stage.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; stage.setPointerCapture(e.pointerId); });
    stage.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag = { x: e.clientX, y: e.clientY };
      if (S.mode === '3d') { S.yaw += dx * 0.01; S.pitch = Math.max(-1.2, Math.min(1.2, S.pitch + dy * 0.01)); }
      else { S.offX += dx / 4; S.offY += dy / 4; syncers.forEach(f => f()); }
      requestRender();
    });
    stage.addEventListener('pointerup', () => { drag = null; });
    stage.addEventListener('pointercancel', () => { drag = null; });
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      S.scale = Math.max(0.3, Math.min(3, S.scale * (e.deltaY < 0 ? 1.08 : 0.93)));
      syncers.forEach(f => f()); requestRender();
    }, { passive: false });
    stage.addEventListener('dragover', (e) => e.preventDefault());
    stage.addEventListener('drop', (e) => {
      e.preventDefault();
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadSkinFile(f);
    });

    // スキン入力
    const skinSec = section('スキン');
    const fileRow = el(`<div style="display:flex;gap:8px;flex-wrap:wrap;">
      <label class="${btnCls} bg-white/10 hover:bg-white/15 text-slate-100 border-white/15" style="display:inline-block;">PNGを選ぶ
        <input type="file" accept="image/png,image/*" style="display:none;"></label>
      <button type="button" class="${btnCls} bg-white/10 hover:bg-white/15 text-slate-100 border-white/15">サンプルに戻す</button>
      <label style="display:flex;align-items:center;gap:5px;font-size:12px;color:#cbd5e1;">
        <input type="checkbox" style="accent-color:#22c55e;"> 細腕 (Alex)</label></div>`);
    fileRow.querySelector('input[type=file]').addEventListener('change', (e) => {
      if (e.target.files[0]) loadSkinFile(e.target.files[0]);
    });
    fileRow.querySelector('button').addEventListener('click', () => setSkin(makeSampleSkin(), 'サンプル'));
    fileRow.querySelector('input[type=checkbox]').addEventListener('change', (e) => { S.slim = e.target.checked; requestRender(); });
    skinSec.appendChild(fileRow);
    const userRow = el(`<div style="display:flex;gap:8px;">
      <select style="background:#1e293b;border:1px solid rgba(255,255,255,.15);border-radius:8px;padding:5px;color:#e2e8f0;">
        <option value="be">統合版</option><option value="je">Java版</option>
      </select>
      <input type="text" placeholder="ユーザー名 / ゲーマータグ" style="flex:1;min-width:0;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.15);border-radius:10px;padding:6px 10px;color:#e2e8f0;font-size:13px;">
      <button type="button" class="${btnCls} bg-sky-500/25 text-sky-200 border-sky-400/60">取得</button></div>`);
    const fetchUser = () => fetchSkinByName(userRow.querySelector('input').value.trim(),
      userRow.querySelector('select').value);
    userRow.querySelector('button').addEventListener('click', fetchUser);
    userRow.querySelector('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') fetchUser(); });
    skinSec.appendChild(userRow);
    skinSec.appendChild(el(`<div style="font-size:11px;color:#64748b;">64×64 / 64×32 のスキンPNG対応。画像をプレビューへドラッグ＆ドロップでもOK。</div>`));
    right.appendChild(skinSec);

    // 構図・背景
    const compSec = section('構図・背景');
    const cropRow = el(`<div style="display:flex;gap:6px;"></div>`);
    [['full', '全身'], ['upper', '上半身'], ['face', '顔アップ']].forEach(([v, label]) => {
      const b = el(`<button type="button" class="${btnCls} bg-white/5 text-slate-300 border-white/10">${label}</button>`);
      b.addEventListener('click', () => { S.crop = v; syncCrop(); requestRender(); });
      b.dataset.crop = v; cropRow.appendChild(b);
    });
    compSec.appendChild(cropRow);
    const addSlider = (sec, ...args) => { const r = slider(...args); sec.appendChild(r); syncers.push(r._sync); return r; };
    addSlider(compSec, '拡大', 0.3, 3, 0.01, () => S.scale, v => S.scale = v, v => v.toFixed(2));
    addSlider(compSec, '横位置', -50, 50, 0.5, () => S.offX, v => S.offX = v, v => v.toFixed(0));
    addSlider(compSec, '縦位置', -50, 50, 0.5, () => S.offY, v => S.offY = v, v => v.toFixed(0));
    const bgRow = el(`<div style="display:flex;gap:8px;align-items:center;font-size:12px;color:#cbd5e1;flex-wrap:wrap;">
      <select style="background:#1e293b;border:1px solid rgba(255,255,255,.15);border-radius:8px;padding:5px;color:#e2e8f0;">
        <option value="gradient">グラデーション</option><option value="solid">単色</option><option value="transparent">透明</option>
      </select>
      <label>色1 <input type="color" value="${S.bg1}" style="vertical-align:middle;"></label>
      <label>色2 <input type="color" value="${S.bg2}" style="vertical-align:middle;"></label></div>`);
    bgRow.querySelector('select').addEventListener('change', (e) => { S.bgType = e.target.value; requestRender(); });
    const [c1, c2] = bgRow.querySelectorAll('input[type=color]');
    c1.addEventListener('input', () => { S.bg1 = c1.value; requestRender(); });
    c2.addEventListener('input', () => { S.bg2 = c2.value; requestRender(); });
    compSec.appendChild(bgRow);
    right.appendChild(compSec);

    // 3D専用
    const sec3d = section('無駄に使う設定ｗ (3D)');
    sec3d.id = 'pfp-sec3d';
    addSlider(sec3d, 'FOV', 15, 90, 1, () => S.fov, v => S.fov = v, v => v.toFixed(0) + '°');
    addSlider(sec3d, '頭の向き', -1.2, 1.2, 0.01, () => S.poseHead, v => S.poseHead = v, v => v.toFixed(2));
    addSlider(sec3d, '体の向き', -1.2, 1.2, 0.01, () => S.poseBody, v => S.poseBody = v, v => v.toFixed(2));
    addSlider(sec3d, '右腕', -3.1, 3.1, 0.01, () => S.poseArmR, v => S.poseArmR = v, v => v.toFixed(2));
    addSlider(sec3d, '左腕', -3.1, 3.1, 0.01, () => S.poseArmL, v => S.poseArmL = v, v => v.toFixed(2));
    addSlider(sec3d, '脚の開き', -1, 1, 0.01, () => S.poseLeg, v => S.poseLeg = v, v => v.toFixed(2));
    addSlider(sec3d, 'グロー', 0, 2, 0.01, () => S.glow, v => S.glow = v, v => v.toFixed(2));
    addSlider(sec3d, '色収差', 0, 2, 0.01, () => S.chroma, v => S.chroma = v, v => v.toFixed(2));
    addSlider(sec3d, 'ビネット', 0, 1.5, 0.01, () => S.vignette, v => S.vignette = v, v => v.toFixed(2));
    addSlider(sec3d, 'リムライト', 0, 2, 0.01, () => S.rim, v => S.rim = v, v => v.toFixed(2));
    const togRow = el(`<div style="display:flex;gap:14px;font-size:12px;color:#cbd5e1;">
      <label style="display:flex;gap:5px;align-items:center;"><input type="checkbox" checked style="accent-color:#e879f9;"> 自動回転</label>
      <label style="display:flex;gap:5px;align-items:center;"><input type="checkbox" checked style="accent-color:#e879f9;"> パーティクル</label></div>`);
    const [spinCb, partCb] = togRow.querySelectorAll('input');
    spinCb.addEventListener('change', () => { S.spin = spinCb.checked; requestRender(); });
    partCb.addEventListener('change', () => { S.particles = partCb.checked; requestRender(); });
    sec3d.appendChild(togRow);
    sec3d.appendChild(el(`<div style="font-size:11px;color:#64748b;">プレビューをドラッグで回転、ホイールでズーム。</div>`));
    right.appendChild(sec3d);

    // 書き出し
    const expSec = section('書き出し');
    const expRow = el(`<div style="display:flex;gap:8px;align-items:center;">
      <select style="background:#1e293b;border:1px solid rgba(255,255,255,.15);border-radius:8px;padding:6px;color:#e2e8f0;">
        <option value="512">512×512</option><option value="1024" selected>1024×1024</option><option value="2048">2048×2048（無駄）</option>
      </select>
      <button type="button" class="${btnCls} bg-emerald-500/30 hover:bg-emerald-500/40 text-emerald-100 border-emerald-400/60" style="flex:1;padding:9px;">PNGをダウンロード</button></div>`);
    expRow.querySelector('select').addEventListener('change', (e) => { S.exportSize = parseInt(e.target.value, 10); });
    expRow.querySelector('button').addEventListener('click', exportPNG);
    expSec.appendChild(expRow);
    right.appendChild(expSec);

    wrap.appendChild(left); wrap.appendChild(right);
    panel.appendChild(wrap);
    built = true;
    syncMode(); syncCrop();
  }
  function syncCrop() {
    document.querySelectorAll('[data-crop]').forEach(b => {
      b.className = btnCls + (b.dataset.crop === S.crop
        ? ' bg-emerald-500/25 text-emerald-200 border-emerald-400/60'
        : ' bg-white/5 text-slate-300 border-white/10');
    });
  }
  function syncMode() {
    for (const [mode, { b, activeCls }] of Object.entries(modeBtns)) {
      b.className = btnCls + ' ' + (S.mode === mode ? activeCls : 'bg-white/5 text-slate-300 border-white/10');
    }
    if (canvas2d) canvas2d.style.display = S.mode === '2d' ? 'block' : 'none';
    if (canvas3d) canvas3d.style.display = S.mode === '3d' ? 'block' : 'none';
    const sec = $('pfp-sec3d');
    if (sec) sec.style.opacity = S.mode === '3d' ? '1' : '0.45';
    if (S.mode === '3d' && canvas3d && !gl) {
      if (!initGL(canvas3d)) setStatus('WebGLが使えない環境でした…2Dでどうぞ');
    }
  }
  function setStatus(msg) { if (statusEl) statusEl.textContent = msg; }

  function setSkin(canvas, name) {
    S.skin = canvas; S.skinName = name;
    uploadSkinTexture();
    setStatus(`スキン: ${name}`);
    requestRender();
  }
  function loadSkinFile(file) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (img.width !== 64 || (img.height !== 64 && img.height !== 32)) {
        setStatus(`64×64 / 64×32 のスキンPNGじゃないみたい（${img.width}×${img.height}）`);
        return;
      }
      setSkin(normalizeSkin(img), file.name);
    };
    img.onerror = () => { URL.revokeObjectURL(url); setStatus('画像を読み込めませんでした'); };
    img.src = url;
  }
  async function fetchSkinByName(name, edition) {
    if (!name) return;
    setStatus(`${name} のスキンを取得中…`);
    const loadBitmap = async (url) => {
      const res = await fetch(url, { mode: 'cors' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const bmp = await createImageBitmap(await res.blob());
      if (bmp.width !== 64 || (bmp.height !== 64 && bmp.height !== 32)) throw new Error('size');
      return bmp;
    };
    try {
      if (edition === 'be') {
        // 統合版: ゲーマータグ → XUID → スキン (GeyserMC API)
        const xuidRes = await fetch(`https://api.geysermc.org/v1/xbox/xuid/${encodeURIComponent(name)}`);
        const xuidJson = await xuidRes.json();
        if (!xuidJson.success) throw new Error('xuid');
        const skinRes = await fetch(`https://api.geysermc.org/v2/skin/${xuidJson.data.xuid}`);
        const skinJson = await skinRes.json();
        const tex = JSON.parse(atob(skinJson.value)).textures.SKIN;
        setSkin(normalizeSkin(await loadBitmap(tex.url)), name);
        return;
      }
      // Java版
      for (const url of [`https://minotar.net/skin/${encodeURIComponent(name)}`,
                         `https://crafatar.com/skins/${encodeURIComponent(name)}`]) {
        try { setSkin(normalizeSkin(await loadBitmap(url)), name); return; } catch (e) { /* 次 */ }
      }
      throw new Error('java');
    } catch (e) {
      setStatus('取得できませんでした（名前を確認するか、スキンPNGをアップロードしてね）');
    }
  }

  function exportPNG() {
    const size = S.exportSize;
    const done = (canvas) => canvas.toBlob((blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `pfp-${S.skinName.replace(/[^\w\-]+/g, '_')}-${size}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      setStatus(`${size}×${size} で書き出しました`);
    }, 'image/png');
    if (S.mode === '2d') {
      const c = document.createElement('canvas'); c.width = size; c.height = size;
      render2D(c.getContext('2d'), size);
      done(c);
    } else {
      if (!gl && !initGL(canvas3d)) { setStatus('WebGLが使えません'); return; }
      const prev = canvas3d.width;
      canvas3d.width = size; canvas3d.height = size;
      render3D(canvas3d, size, performance.now());
      done(canvas3d);
      canvas3d.width = prev; canvas3d.height = prev;
      requestRender();
    }
  }

  /* ---------- 描画ループ ---------- */
  let renderQueued = false;
  function requestRender() {
    if (!active || renderQueued) return;
    renderQueued = true;
    requestAnimationFrame((t) => { renderQueued = false; frame(t); });
  }
  function frame(t) {
    if (!active) return;
    if (S.mode === '2d') {
      render2D(canvas2d.getContext('2d'), canvas2d.width);
    } else {
      if (!gl) initGL(canvas3d);
      if (S.spin) S.yaw += 0.008;
      render3D(canvas3d, canvas3d.width, t);
      // 3Dは無駄に回し続けるｗ
      requestRender();
    }
  }

  window.ModeHandlers.pfp = {
    id: 'pfp',
    enter() {
      active = true;
      if (!built) { buildUI(); if (!S.skin) setSkin(makeSampleSkin(), 'サンプル'); }
      $('pfp-panel').classList.remove('hidden');
      const cw = $('canvas-wrap'); if (cw) cw.style.display = 'none';
      requestRender();
    },
    exit() {
      active = false;
      const p = $('pfp-panel'); if (p) p.classList.add('hidden');
      const cw = $('canvas-wrap'); if (cw) cw.style.display = '';
    },
    frame() {},
    _test: { PARTS, FRONT2D, faceUV, cropRect, boxGeometry, normalizeSkin, makeSampleSkin, S },
  };
})();
