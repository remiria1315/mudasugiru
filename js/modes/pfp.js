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
  // d_player.geo.json の面UVと照合済み（3Dは同geoをそのまま描画）: origin/size/uv/pivot/inflate
  // pos は cube 中心 x/z と底面 y（inflate 分だけ下がる）
  const PARTS = {
    head:      { box: [0, 0, 8, 8, 8],    size: [8, 8, 8],    pos: [0, 24, 0],     pivot: [0, 24, 0] },
    hat:       { box: [32, 0, 8, 8, 8],   size: [8, 8, 8],    pos: [0, 24, 0],     pivot: [0, 24, 0], overlay: true, inflate: 0.25 },
    body:      { box: [16, 16, 8, 12, 4], size: [8, 12, 4],   pos: [0, 12, 0],     pivot: [0, 24, 0] },
    bodyOver:  { box: [16, 32, 8, 12, 4], size: [8, 12, 4],   pos: [0, 12, 0],     pivot: [0, 24, 0], overlay: true, inflate: 0.25 },
    armR:      { box: [40, 16, 4, 12, 4], size: [4, 12, 4],   pos: [-6, 12, 0],    pivot: [-5, 22, 0] , frontW: 3},
    armROver:  { box: [40, 32, 4, 12, 4], size: [4, 12, 4],   pos: [-6, 12, 0],    pivot: [-5, 22, 0], overlay: true, inflate: 0.25 , frontW: 3},
    armL:      { box: [32, 48, 4, 12, 4], size: [4, 12, 4],   pos: [6, 12, 0],     pivot: [5, 22, 0] , frontW: 3},
    armLOver:  { box: [48, 48, 4, 12, 4], size: [4, 12, 4],   pos: [6, 12, 0],     pivot: [5, 22, 0], overlay: true, inflate: 0.25 },
    legR:      { box: [0, 16, 4, 12, 4],  size: [4, 12, 4],   pos: [-1.9, 0, 0],   pivot: [-1.9, 12, 0] },
    legROver:  { box: [0, 32, 4, 12, 4],  size: [4, 12, 4],   pos: [-1.9, 0, 0],   pivot: [-1.9, 12, 0], overlay: true, inflate: 0.25 },
    legL:      { box: [16, 48, 4, 12, 4], size: [4, 12, 4],   pos: [1.9, 0, 0],    pivot: [1.9, 12, 0] },
    legLOver:  { box: [0, 48, 4, 12, 4],  size: [4, 12, 4],   pos: [1.9, 0, 0],    pivot: [1.9, 12, 0], overlay: true, inflate: 0.25 },
  };
  // 2D正面の貼り付け先 [x, y, w, h]（16幅、頭頂y=0。寸法はd_player.geo準拠:
  // 体幅6・腕2.75×10・脚3×10.75・頭は体に1px重なる）
  const FRONT2D = {
    head: [4, 0, 8, 8], hat: [4, 0, 8, 8], body: [5, 9, 6, 8], bodyOver: [5, 9, 6, 8],
    armR: [2.33, 9.33, 2.75, 10], armROver: [2.33, 9.33, 2.75, 10],
    armL: [10.92, 9.33, 2.75, 10], armLOver: [10.92, 9.33, 2.75, 10],
    legR: [5.05, 17, 3, 10.75], legROver: [5.05, 17, 3, 10.75],
    legL: [7.95, 17, 3, 10.75], legLOver: [7.95, 17, 3, 10.75],
  };
  // Steve/Alex の2D正面（標準寸法。Alexは腕3pxで内側に寄る）
  const FRONT2D_STD = {
    head: [4, 0, 8, 8], hat: [4, 0, 8, 8], body: [4, 8, 8, 12], bodyOver: [4, 8, 8, 12],
    armR: [0, 8, 4, 12], armROver: [0, 8, 4, 12],
    armL: [12, 8, 4, 12], armLOver: [12, 8, 4, 12],
    legR: [4.1, 20, 4, 12], legROver: [4.1, 20, 4, 12],
    legL: [7.9, 20, 4, 12], legLOver: [7.9, 20, 4, 12],
  };
  const FRONT2D_SLIM = { ...FRONT2D_STD,
    armR: [1, 8, 3, 12], armROver: [1, 8, 3, 12],
    armL: [12, 8, 3, 12], armLOver: [12, 8, 3, 12] };
  function front2DLayout() {
    if (S.model === 'steve') return FRONT2D_STD;
    if (S.model === 'alex') return FRONT2D_SLIM;
    return FRONT2D;
  }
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
    skinName: 'Steve（デフォルト）',
    slim: false,
    model: 'steve',        // steve | alex | custom | upload（既定Steve）
    uploadedGeo: null,     // {name, bones, texW, texH}
    bgType: 'gradient',    // gradient | solid | transparent
    bg1: '#3b82f6', bg2: '#8b5cf6',
    crop: 'upper',         // full | upper | face
    scale: 1, offX: 0, offY: 0,
    yaw: -0.5, pitch: 0.18, dist: 46, fov: 42,
    poseHead: 0, poseBody: 0, poseArmR: -0.15, poseArmL: 0.15, poseLeg: 0,
    glow: 0.55, chroma: 0.35, vignette: 0.45, rim: 0.7,
    spin: false, particles: true, // 自動回転は既定OFF（勝手に回るな）
    gb: false, gbDither: true, gbRes: 144, // GBモード: 4階調緑+ドット絵化
    frame: 'none', frameColor: '#0f380f', frameWidth: 4, // none|simple|gb|circle|round, 太さは%
    exportSize: 1024,
  };
  let active = false, built = false, raf = 0;
  const $ = (id) => document.getElementById(id);

  /* ---------- デフォルトスキン（Mojang bedrock-samples の steve.png 64x64） ----------
     出典: https://github.com/Mojang/bedrock-samples/blob/main/resource_pack/textures/entity/steve.png
     ホットリンク/CORS/Mixed Content回避のため data URL で埋め込み（PNG 1379 bytes） */
  const DEFAULT_SKIN_DATA_URL = 'data:image/png;base64,' +
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAABGdBTUEAALGPC/xhBQAAAAFzUkdCAK7OHOkAAAUNSURBVHja7Zrb' +
    'SxRRHMf3sbQsoyi0+5ZtWmyWPWiUld2MKDKKyjCxKPOCsHSBIrILlQXVk1BYQRBIFD10ewh77Mn/6dd8z+xv+s3hnBn3os6uc+DL' +
    'HM/8ztn5fs5lz3omkQhJ9asWErRhxTySeWjN4kq6cTgdqESpJzacXrNISQKAYLJv7zZ6fKrJu0JlBYDN19VUWAEkk0mfUFYWALj3' +
    '9WnAZWUPQJrFCIDkdJgTAEzmwwB0pOrKBwAb37xygcpj9dcBmFQ2ANi4FI+Mkv8aTNVWEARTm2orldntycW0da2r9NqF1LDaXQdS' +
    'KyvVQohYlAEAx6EO6qIN3Od2w/YRkQIAbVldpYzA4I4N1erKwt/765dQa/0yFQcgHIM6KON2JICgfcSsA1APvcLtNde4Y6wWPV3h' +
    'gfg5MkATLzL0d3SYJp5nnPx1+nzzPDVtXKJiEIs6DVl4CoLTJtoO20dEYwTUOEN5VZXbq7XuVEA+vb6aPt29Qt8fDarrl+FBGstc' +
    'oN8jGRq7dkwJMYhFHdRFHm2hTfwdto+IzBRwp8ECSi6fT0/OttDYpYPUklqqzCN17B6hH3euKvPIIwEKYhCLOqiLNmSbYfuI6ABw' +
    'eswdttX0qKORRi/uo6fnmx1zh+jbnR769SDjfb39eTpAH/oO07Cz50cMYlEHddEG975cBG37iEisAXhQDNuetjS97TtBby4d8H7Q' +
    'vOpqcwzupVv7d/r0smsP3T/VrGIQizqoizbUFMhOh7B9xKwD4F9vbHrs6hHVo8/O7aLrR9I0dHALDbbVK7PQ7eM76OHpXUrIIwax' +
    '73vbVd03l4+612x7DFLfRzC4yO0LzrRPklQqlfIptIHJSfumyLmX6O4OVlgaH3fbgZw8puTJxo3eNRIAbFvjogBg81nNbQDOCJDm' +
    '1WfMtSlQMIBtqQxBdes61fVQy0ef5D39fkvjCCXu3fuvzk5KvH5NiXfv1IKJr0pePFGmJOMhlMEU6+tXV/y3LZ5j9PtcnzUVADCY' +
    'DwBIfWhvryvk+cGzEDzz/EAyHpKmpbgdGcsGuQ4D1e/nA8BmMBSA6QH5IfGAGBHSpIyHTOZlGybAMmbWAWDY8wMgLz+cAcgyWzzH' +
    'waDM6wblaJqpESBjMO+lPCMsPLw0zXkul7EMQDct6mNTxnribL7w+0MKZTJGv58XADYnR4AVgDQDGBKAyZgExlPAVCc71E0ARoc6' +
    'PYNcXlQAOa8BOgDZ+3LFlgDkGqCZlkCkOR0AriYAqjwbM+WvwbwB6HMwDID+LWCKtQDQe1gHYJoiRQEQdD9wEdK/AXQApkVLkzRn' +
    'AxC0RoQCaG1tJSgMAMf19/f75BnijQj3nt77NgAy3rAeSHOmOS4ByCnA1ykDsBkMuy+nCK46QG/HKADoGy9vQeVp4ogXYRsANmka' +
    'IbMGwDSCfBAcY6FbaydGluk97FsAHZnWiJwAxClOcYpTnOIUpzjFKU5xilOc4hSnOBWaCj5cLfbhZ8kB0M7/5x4AOQKm4wWIUpsC' +
    'kQeQ6/sF/N9e37mClPxXuul9glwPP6MCwHbfevrLIGwnSaUEIOh+4EmR6Xi87AEU+/x/JgAU8n7BtJ//zxQA01FXLgDCjr4iDaCQ' +
    'KaADkMdaOgD5fsCUz/+jAsA2RfTDTfn2h376m9fx90wByPf9An2ImwAU9ALEdKdC3y8wne/bAJimSGQA5Hu8burhoJegyhKAbyEU' +
    'C5z+Csx0APgH+QeX11rs170AAAAASUVORK5CYII=';
  function loadDefaultSkin(force) {
    const img = new Image();
    img.onload = () => {
      // 読み込み中にユーザーが別スキンを選んでいたら上書きしない
      if (!force && S.skin) return;
      setSkin(normalizeSkin(img), 'Steve（デフォルト）');
    };
    img.src = DEFAULT_SKIN_DATA_URL;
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
    if (S.crop === 'upper') return { x: -1, y: -1, w: 18, h: 19 };
    return { x: -1, y: -1, w: 18, h: S.model === 'custom' ? 30 : 34 };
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
      const [dx, dy] = front2DLayout()[name];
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
    if (S.model === 'upload' && S.uploadedGeo) { render2DGeo(ctx, ox, oy, unit); return; }
    if (S.crop === 'face') { renderFaceIcon(ctx, size, ox, oy, unit); return; }
    const order = ['legR', 'legL', 'armR', 'armL', 'body', 'head',
      'legROver', 'legLOver', 'armROver', 'armLOver', 'bodyOver', 'hat'];
    const layout = front2DLayout();
    for (const name of order) {
      const p = PARTS[name];
      let [su, sv, sw, sh] = faceUV(p.box, 'front');
      if (S.model === 'custom' && p.frontW) sw = p.frontW; // d_playerの腕正面は3px幅
      if (S.model === 'alex' && name.startsWith('arm')) sw = 3;
      let [dx, dy, dw, dh] = layout[name];
      // オーバーレイは geo の inflate 分だけ大きく（Steve/Alexの帽子は0.5）
      const grow = (name === 'hat' && S.model !== 'custom') ? 0.5 : (p.inflate || 0);
      ctx.drawImage(S.skin, su, sv, sw, sh,
        ox + (dx - grow) * unit, oy + (dy - grow) * unit,
        (dw + grow * 2) * unit, (dh + grow * 2) * unit);
    }
  }

  /* ---------- GBモード + フレーム（2D/3D共通の後処理） ---------- */
  // 初代GB風4階調パレット（濃い→薄い）
  const GB_PALETTE = [[15,56,15],[48,98,48],[139,172,15],[155,188,15]];
  const BAYER4 = [0,8,2,10, 12,4,14,6, 3,11,1,9, 15,7,13,5];
  // ImageData相当 {data,w,h} を輝度4階調へ量子化。透明ピクセルは透明のまま。
  function gbQuantize(img, dither) {
    const { data, width: w, height: h } = img;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 8) { data[i + 3] = 0; continue; }
      let lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
      if (dither) lum += ((BAYER4[(y % 4) * 4 + (x % 4)] + 0.5) / 16 - 0.5) / 3;
      const idx = Math.max(0, Math.min(3, Math.floor(lum * 4)));
      const [r, g, b] = GB_PALETTE[idx];
      data[i] = r; data[i + 1] = g; data[i + 2] = b;
    }
    return img;
  }
  let gbTmp = null;
  // ベース画像を ctx(size×size) へ合成: GB量子化+ドット絵化 → フレーム
  function compositePost(ctx, size, src) {
    ctx.clearRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = false;
    if (S.gb) {
      const res = Math.max(32, Math.min(512, Math.round(S.gbRes)));
      if (!gbTmp) gbTmp = document.createElement('canvas');
      gbTmp.width = res; gbTmp.height = res;
      const tx = gbTmp.getContext('2d', { willReadFrequently: true });
      tx.clearRect(0, 0, res, res);
      tx.imageSmoothingEnabled = true; // 縮小時は平均化してから量子化
      tx.drawImage(src, 0, 0, res, res);
      const img = tx.getImageData(0, 0, res, res);
      tx.putImageData(gbQuantize(img, S.gbDither), 0, 0);
      ctx.drawImage(gbTmp, 0, 0, size, size);
    } else {
      ctx.drawImage(src, 0, 0, size, size);
    }
    drawFrame(ctx, size);
  }
  function drawFrame(ctx, size) {
    if (S.frame === 'none') return;
    const t = Math.max(1, size * S.frameWidth / 100); // 太さ(px)
    ctx.save();
    if (S.frame === 'circle' || S.frame === 'round') {
      // 枠の外側を透明に切り抜く
      ctx.globalCompositeOperation = 'destination-in';
      ctx.beginPath();
      if (S.frame === 'circle') ctx.arc(size/2, size/2, size/2, 0, Math.PI*2);
      else ctx.roundRect(0, 0, size, size, size * 0.14);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = S.frameColor; ctx.lineWidth = t;
      ctx.beginPath();
      if (S.frame === 'circle') ctx.arc(size/2, size/2, size/2 - t/2, 0, Math.PI*2);
      else ctx.roundRect(t/2, t/2, size - t, size - t, size * 0.14 - t/2);
      ctx.stroke();
    } else if (S.frame === 'gb') {
      // GB風: 濃緑の太枠 + 薄緑の内帯 + 四隅のネジ風ドット
      const hex = (c) => '#' + c.map(v => v.toString(16).padStart(2,'0')).join('');
      ctx.strokeStyle = hex(GB_PALETTE[0]); ctx.lineWidth = t;
      ctx.strokeRect(t/2, t/2, size - t, size - t);
      ctx.strokeStyle = hex(GB_PALETTE[3]); ctx.lineWidth = Math.max(1, t * 0.35);
      const inset = t + Math.max(1, t * 0.35) / 2;
      ctx.strokeRect(inset, inset, size - inset*2, size - inset*2);
      ctx.fillStyle = hex(GB_PALETTE[2]);
      const r = Math.max(1.5, t * 0.22), m = t / 2;
      for (const [cx, cy] of [[m,m],[size-m,m],[m,size-m],[size-m,size-m]]) {
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2); ctx.fill();
      }
    } else { // simple
      ctx.strokeStyle = S.frameColor; ctx.lineWidth = t;
      ctx.strokeRect(t/2, t/2, size - t, size - t);
    }
    ctx.restore();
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


  /* ---------- d_player.geo.json（3Dモデルそのもの） ----------
   * bone階層・cube origin/size/inflate・面ごとのUV（uv_size符号/uv_rotation含む）
   * をそのまま描画する。正面は north 面（-z側）なので描画時にz反転する。
   */
  const D_PLAYER_GEO = [{"name":"root","pivot":[0,0,0]},{"name":"waist","parent":"root","pivot":[0,12,0]},{"name":"body","parent":"waist","pivot":[0,24,0],"cubes":[{"origin":[-3,11,-2],"size":[6,8,4],"uv":{"north":{"uv":[20,20],"uv_size":[8,12]},"east":{"uv":[16,20],"uv_size":[4,12]},"south":{"uv":[32,20],"uv_size":[8,12]},"west":{"uv":[28,20],"uv_size":[4,12]},"up":{"uv":[20,20],"uv_size":[8,-4]},"down":{"uv":[36,20],"uv_size":[-8,-4]}}},{"origin":[-1,19,-2],"size":[2,2,3.5],"uv":{"north":{"uv":[0,2],"uv_size":[2,2]},"east":{"uv":[4,0],"uv_size":[4,2]},"south":{"uv":[0,0],"uv_size":[2,2]},"west":{"uv":[4,2],"uv_size":[4,2]},"up":{"uv":[4,4],"uv_size":[-2,-4]}}},{"origin":[-1,19,-2],"size":[2,2,3.5],"uv":{"north":{"uv":[11,14],"uv_size":[2,2]},"east":{"uv":[21,16],"uv_size":[2,4],"uv_rotation":270},"south":{"uv":[23,19],"uv_size":[2,2]},"west":{"uv":[25,16],"uv_size":[2,4],"uv_rotation":270},"up":{"uv":[25,20],"uv_size":[-2,-4]},"down":{"uv":[25,20],"uv_size":[-2,-4]}},"inflate":-0.05}]},{"name":"jacket","parent":"body","pivot":[0,0,0],"cubes":[{"origin":[-3,11,-2],"size":[6,8,4],"uv":{"north":{"uv":[20,36],"uv_size":[8,12]},"east":{"uv":[16,36],"uv_size":[4,12]},"south":{"uv":[32,36],"uv_size":[8,12]},"west":{"uv":[28,36],"uv_size":[4,12]},"up":{"uv":[28,36],"uv_size":[-8,-4]},"down":{"uv":[36,36],"uv_size":[-8,-4]}},"inflate":0.25}]},{"name":"head","parent":"body","pivot":[0,24,0],"cubes":[{"origin":[-4,20,-4],"size":[8,8,8],"uv":{"north":{"uv":[8,8],"uv_size":[8,8]},"east":{"uv":[0,8],"uv_size":[8,8]},"south":{"uv":[24,8],"uv_size":[8,8]},"west":{"uv":[16,8],"uv_size":[8,8]},"up":{"uv":[8,0],"uv_size":[8,8]},"down":{"uv":[16,8],"uv_size":[8,-8]}}},{"origin":[-4,20,-4],"size":[8,8,8],"uv":{"north":{"uv":[40,8],"uv_size":[8,8]},"east":{"uv":[32,8],"uv_size":[8,8]},"south":{"uv":[56,8],"uv_size":[8,8]},"west":{"uv":[48,8],"uv_size":[8,8]},"up":{"uv":[40,0],"uv_size":[8,8]},"down":{"uv":[48,8],"uv_size":[8,-8]}},"inflate":0.25}]},{"name":"front","parent":"head","pivot":[0,25,-4],"cubes":[{"origin":[-3.75,23.5,-4.25],"size":[4,3,0],"uv":{"north":{"uv":[40,10],"uv_size":[4,3]}},"pivot":[-1.25,25,-4.25],"rotation":[-10,0,5]},{"origin":[-0.25,23.5,-4.25],"size":[4,3,0],"uv":{"north":{"uv":[44,10],"uv_size":[4,3]}},"pivot":[1.25,25,-4.25],"rotation":[-10,0,-5]}]},{"name":"front_right","parent":"front","pivot":[-2.55815,25.01739,-3.69888],"cubes":[{"origin":[-4.97929,17.48206,-4.99098],"size":[2,8,2],"uv":{"north":{"uv":[5,8],"uv_size":[2,8]},"east":{"uv":[5,8],"uv_size":[-2,8]},"south":{"uv":[1,8],"uv_size":[2,8]},"west":{"uv":[7,8],"uv_size":[2,8]},"up":{"uv":[10,6],"uv_size":[-2,2]},"down":{"uv":[18,2],"uv_size":[-2,-2]}},"pivot":[-3.55815,23.01739,-3.69888],"rotation":[-8.23052,46.55847,-14.62771]},{"origin":[-3.74572,23.47037,-5.13268],"size":[2,4,2],"uv":{"north":{"uv":[9,8],"uv_size":[2,4]},"east":{"uv":[5,8],"uv_size":[2,4]},"south":{"uv":[12,4],"uv_size":[-2,4]},"west":{"uv":[11,8],"uv_size":[2,4]},"up":{"uv":[10,8],"uv_size":[-2,-2]},"down":{"uv":[9,14],"uv_size":[-2,-2]}},"pivot":[-2.74572,25.47037,-4.13268],"rotation":[-20.67593,15.64471,39.56597]},{"origin":[-3.74572,23.47037,-5.13268],"size":[2,4,2],"uv":{"north":{"uv":[40,8],"uv_size":[2,4]},"east":{"uv":[36,8],"uv_size":[2,4]},"south":{"uv":[43,4],"uv_size":[-2,4]},"west":{"uv":[42,8],"uv_size":[2,4]},"up":{"uv":[41,8],"uv_size":[-2,-2]},"down":{"uv":[40,14],"uv_size":[-2,-2]}},"inflate":0.25,"pivot":[-2.74572,25.47037,-4.13268],"rotation":[-20.67593,15.64471,39.56597]}]},{"name":"front_left","parent":"front","pivot":[2.74572,25.47037,-4.13268],"cubes":[{"origin":[1.74572,23.47037,-5.13268],"size":[2,4,2],"uv":{"north":{"uv":[13,8],"uv_size":[2,4]},"east":{"uv":[11,8],"uv_size":[2,4]},"south":{"uv":[14,2],"uv_size":[2,4]},"west":{"uv":[17,8],"uv_size":[2,4]},"up":{"uv":[14,6],"uv_size":[2,2]},"down":{"uv":[15,14],"uv_size":[2,-2]}},"pivot":[2.74572,25.47037,-4.13268],"rotation":[-20.67593,-15.64471,-39.56597]},{"origin":[1.74572,23.47037,-5.13268],"size":[2,4,2],"uv":{"north":{"uv":[46,8],"uv_size":[2,4]},"east":{"uv":[44,8],"uv_size":[2,4]},"south":{"uv":[47,2],"uv_size":[2,4]},"west":{"uv":[50,8],"uv_size":[2,4]},"up":{"uv":[47,6],"uv_size":[2,2]},"down":{"uv":[48,14],"uv_size":[2,-2]}},"inflate":0.25,"pivot":[2.74572,25.47037,-4.13268],"rotation":[-20.67593,-15.64471,-39.56597]},{"origin":[2.97929,17.48206,-4.99098],"size":[2,8,2],"uv":{"north":{"uv":[17,8],"uv_size":[2,8]},"east":{"uv":[15,8],"uv_size":[2,8]},"south":{"uv":[21,8],"uv_size":[2,8]},"west":{"uv":[19,8],"uv_size":[2,8]},"up":{"uv":[16,8],"uv_size":[-2,-2]},"down":{"uv":[22,2],"uv_size":[2,-2]}},"pivot":[3.55815,23.01739,-3.69888],"rotation":[-8.23052,-46.55847,14.62771]}]},{"name":"hair","parent":"head","pivot":[0,20,0],"cubes":[{"origin":[-3,27.25,-3],"size":[6,2,6],"uv":{"north":{"uv":[49,0],"uv_size":[6,1]},"east":{"uv":[49,1],"uv_size":[-1,6],"uv_rotation":270},"south":{"uv":[55,7],"uv_size":[-6,1]},"west":{"uv":[55,1],"uv_size":[1,6],"uv_rotation":90},"up":{"uv":[55,7],"uv_size":[-6,-6]}},"inflate":0.25},{"origin":[-3,27.25,-3],"size":[6,2,6],"uv":{"north":{"uv":[9,7],"uv_size":[6,1]},"east":{"uv":[8,1],"uv_size":[1,6],"uv_rotation":270},"south":{"uv":[15,0],"uv_size":[-6,1]},"west":{"uv":[15,1],"uv_size":[1,6],"uv_rotation":90},"up":{"uv":[9,7],"uv_size":[6,-6]},"down":{"uv":[9,7],"uv_size":[6,-6]}}}]},{"name":"left","parent":"hair","pivot":[4,26,0],"cubes":[{"origin":[3.25,21,-3],"size":[2,6,6],"uv":{"north":{"uv":[1,9],"uv_size":[2,6]},"south":{"uv":[5,9],"uv_size":[2,6]},"west":{"uv":[17,9],"uv_size":[6,6]},"up":{"uv":[17,8],"uv_size":[6,1],"uv_rotation":270},"down":{"uv":[23,15],"uv_size":[-6,1],"uv_rotation":270}},"pivot":[4.25,24,0],"rotation":[0,0,-12.5]},{"origin":[3.25,21,-3],"size":[2,6,6],"uv":{"north":{"uv":[48,9],"uv_size":[2,6]},"south":{"uv":[56,9],"uv_size":[2,6]},"west":{"uv":[50,9],"uv_size":[6,6]},"up":{"uv":[56,9],"uv_size":[-6,-1],"uv_rotation":270},"down":{"uv":[56,16],"uv_size":[-6,-1],"uv_rotation":270}},"inflate":0.25,"pivot":[4.25,24,0],"rotation":[0,0,-5]}]},{"name":"right","parent":"hair","pivot":[-4,26,0],"cubes":[{"origin":[-5.25,21,-3],"size":[2,6,6],"uv":{"north":{"uv":[31,9],"uv_size":[-2,6]},"east":{"uv":[1,9],"uv_size":[6,6]},"south":{"uv":[27,9],"uv_size":[-2,6]},"up":{"uv":[7,10],"uv_size":[-6,-1],"uv_rotation":270},"down":{"uv":[7,16],"uv_size":[-6,-1],"uv_rotation":90}},"pivot":[-4.25,24,0],"rotation":[0,0,12.5]},{"origin":[-5.25,21,-3],"size":[2,6,6],"uv":{"north":{"uv":[40,8.8],"uv_size":[-2,6]},"east":{"uv":[32,8.8],"uv_size":[6,6]},"south":{"uv":[64,8.8],"uv_size":[-2,6]},"up":{"uv":[32,8.8],"uv_size":[6,-1],"uv_rotation":270},"down":{"uv":[38,15.8],"uv_size":[-6,-1],"uv_rotation":90}},"inflate":0.25,"pivot":[-4.25,24,0],"rotation":[0,0,5]}]},{"name":"back","parent":"hair","pivot":[0,26,4],"cubes":[{"origin":[-3,21,3.25],"size":[6,6,2],"uv":{"east":{"uv":[32,9],"uv_size":[-1,6]},"south":{"uv":[25,9],"uv_size":[6,6]},"west":{"uv":[25,9],"uv_size":[-1,6]},"up":{"uv":[32,9],"uv_size":[-8,-1]},"down":{"uv":[31,16],"uv_size":[-6,-1],"uv_rotation":270}},"pivot":[0,24,4.25],"rotation":[12.5,0,0]},{"origin":[-3,21,3.25],"size":[6,6,2],"uv":{"east":{"uv":[64,9],"uv_size":[-1,6]},"south":{"uv":[57,9],"uv_size":[6,6]},"west":{"uv":[57,9],"uv_size":[-1,6]},"up":{"uv":[63,9],"uv_size":[-6,-1]},"down":{"uv":[63,16],"uv_size":[-6,-1]}},"inflate":0.25,"pivot":[0,24,4.25],"rotation":[5,0,0]}]},{"name":"ear","parent":"head","pivot":[0,27.75,0.25]},{"name":"right2","parent":"ear","pivot":[-3,27.75,-1.75],"rotation":[0,0,-15],"cubes":[{"origin":[-4,27.75,-2.75],"size":[2,2,1],"uv":[24,4]},{"origin":[-5,27.75,-2.25],"size":[3,3,1],"uv":[24,0]}]},{"name":"left2","parent":"ear","pivot":[3,27.75,-1.25],"rotation":[0,0,15],"cubes":[{"origin":[2,27.75,-2.25],"size":[3,3,1],"uv":[32,0],"mirror":true},{"origin":[2,27.75,-2.75],"size":[2,2,1],"uv":[30,4]}]},{"name":"cape","parent":"body","pivot":[0,24,3]},{"name":"leftArm","parent":"body","pivot":[4,17,0],"cubes":[{"origin":[2.28184,8.67384,-1.25],"size":[2.75,10,3],"uv":{"north":{"uv":[52,52],"uv_size":[4,12]},"east":{"uv":[48,52],"uv_size":[4,12]},"south":{"uv":[59,52],"uv_size":[3,12]},"west":{"uv":[56,52],"uv_size":[3,12]},"up":{"uv":[55,52],"uv_size":[-3,-4]},"down":{"uv":[58,52],"uv_size":[-3,-4]}},"inflate":0.25,"pivot":[3.43845,17.79116,0.25],"rotation":[0,0,-11]},{"origin":[2.9161,8.77507,-1.25],"size":[2.75,10,3],"uv":{"north":{"uv":[36,52],"uv_size":[3,12]},"east":{"uv":[32,52],"uv_size":[4,12]},"south":{"uv":[42,52],"uv_size":[4,12]},"west":{"uv":[39,52],"uv_size":[3,12]},"up":{"uv":[39,52],"uv_size":[-3,-4]},"down":{"uv":[42,52],"uv_size":[-3,-4]}},"pivot":[4.2911,13.77507,0.25],"rotation":[0,0,-9]}]},{"name":"leftItem","parent":"leftArm","pivot":[6,36,0]},{"name":"rightArm","parent":"body","pivot":[-4,17,0],"cubes":[{"origin":[-5.03184,8.67384,-1.25],"size":[2.75,10,3],"uv":{"north":{"uv":[44,36],"uv_size":[3,12]},"east":{"uv":[40,36],"uv_size":[4,12]},"south":{"uv":[47,36],"uv_size":[4,12]},"west":{"uv":[51,36],"uv_size":[3,12]},"up":{"uv":[47,36],"uv_size":[-3,-4]},"down":{"uv":[50,36],"uv_size":[-3,-4]}},"inflate":0.25,"pivot":[-3.43845,17.79116,0.25],"rotation":[0,0,11]},{"origin":[-5.6661,8.77507,-1.25],"size":[2.75,10,3],"uv":{"north":{"uv":[44,20],"uv_size":[3,12]},"east":{"uv":[40,20],"uv_size":[4,12]},"south":{"uv":[51,20],"uv_size":[-4,12]},"west":{"uv":[54,20],"uv_size":[-3,12]},"up":{"uv":[47,20],"uv_size":[-3,-4]},"down":{"uv":[50,20],"uv_size":[-3,-4]}},"pivot":[-4.2911,13.77507,0.25],"rotation":[0,0,9]}]},{"name":"rightItem","parent":"rightArm","pivot":[-5,10,0]},{"name":"leftLeg","parent":"root","pivot":[0.9,9,0],"cubes":[{"origin":[-0.05,0.25,-1.75],"size":[3,10.75,3.5],"uv":{"north":{"uv":[20,52],"uv_size":[4,12]},"east":{"uv":[16,52],"uv_size":[4,12]},"south":{"uv":[28,52],"uv_size":[4,12]},"west":{"uv":[24,52],"uv_size":[4,12]},"up":{"uv":[24,52],"uv_size":[-4,-4]},"down":{"uv":[28,52],"uv_size":[-4,-4]}},"inflate":0.01,"pivot":[1.8,6.75,0],"rotation":[0,0,2.5]},{"origin":[-0.05,0.25,-1.75],"size":[3,10.75,3.5],"uv":{"north":{"uv":[4,52],"uv_size":[4,12]},"east":{"uv":[0,52],"uv_size":[4,12]},"south":{"uv":[12,52],"uv_size":[4,12]},"west":{"uv":[8,52],"uv_size":[4,12]},"up":{"uv":[8,52],"uv_size":[-4,-4]},"down":{"uv":[12,52],"uv_size":[-4,-4]}},"inflate":0.25,"pivot":[1.8,6.75,0],"rotation":[0,0,2.5]}]},{"name":"rightLeg","parent":"root","pivot":[-0.9,9,0],"cubes":[{"origin":[-2.95,0.25,-1.75],"size":[3,10.75,3.5],"uv":{"north":{"uv":[4,20],"uv_size":[4,12]},"east":{"uv":[0,20],"uv_size":[4,12]},"south":{"uv":[16,20],"uv_size":[-4,12]},"west":{"uv":[8,20],"uv_size":[4,12]},"up":{"uv":[8,20],"uv_size":[-4,-4]},"down":{"uv":[12,20],"uv_size":[-4,-4]}},"inflate":0.01,"pivot":[-1.8,6.75,0],"rotation":[0,0,-2.5]},{"origin":[-2.95,0.25,-1.75],"size":[3,10.75,3.5],"uv":{"north":{"uv":[4,36],"uv_size":[4,12]},"east":{"uv":[0,36],"uv_size":[4,12]},"south":{"uv":[16,36],"uv_size":[-4,12]},"west":{"uv":[8,36],"uv_size":[4,12]},"up":{"uv":[8,36],"uv_size":[-4,-4]},"down":{"uv":[12,36],"uv_size":[-4,-4]}},"inflate":0.25,"pivot":[-1.8,6.75,0],"rotation":[0,0,-2.5]}]}];
  // Steve: geometry.humanoid.custom（腕4px）。Alexは腕だけ3pxにした派生。
  const STEVE_GEO = [{"name":"root","pivot":[0,0,0]},{"name":"waist","parent":"root","pivot":[0,12,0]},{"name":"body","parent":"waist","pivot":[0,24,0],"cubes":[{"origin":[-4,12,-2],"size":[8,12,4],"uv":[16,16]}]},{"name":"jacket","parent":"body","pivot":[0,24,0],"cubes":[{"origin":[-4,12,-2],"size":[8,12,4],"uv":[16,32],"inflate":0.25}]},{"name":"head","parent":"body","pivot":[0,24,0],"cubes":[{"origin":[-4,24,-4],"size":[8,8,8],"uv":[0,0]}]},{"name":"hat","parent":"head","pivot":[0,24,0],"cubes":[{"origin":[-4,24,-4],"size":[8,8,8],"uv":[32,0],"inflate":0.5}]},{"name":"leftArm","parent":"body","pivot":[5,22,0],"cubes":[{"origin":[4,12,-2],"size":[4,12,4],"uv":[32,48]}]},{"name":"leftSleeve","parent":"leftArm","pivot":[5,22,0],"cubes":[{"origin":[4,12,-2],"size":[4,12,4],"uv":[48,48],"inflate":0.25}]},{"name":"rightArm","parent":"body","pivot":[-5,22,0],"cubes":[{"origin":[-8,12,-2],"size":[4,12,4],"uv":[40,16]}]},{"name":"rightSleeve","parent":"rightArm","pivot":[-5,22,0],"cubes":[{"origin":[-8,12,-2],"size":[4,12,4],"uv":[40,32],"inflate":0.25}]},{"name":"leftLeg","parent":"root","pivot":[1.9,12,0],"cubes":[{"origin":[-0.1,0,-2],"size":[4,12,4],"uv":[16,48]}]},{"name":"leftPants","parent":"leftLeg","pivot":[1.9,12,0],"cubes":[{"origin":[-0.1,0,-2],"size":[4,12,4],"uv":[0,48],"inflate":0.25}]},{"name":"rightLeg","parent":"root","pivot":[-1.9,12,0],"cubes":[{"origin":[-3.9,0,-2],"size":[4,12,4],"uv":[0,16]}]},{"name":"rightPants","parent":"rightLeg","pivot":[-1.9,12,0],"cubes":[{"origin":[-3.9,0,-2],"size":[4,12,4],"uv":[0,32],"inflate":0.25}]}];
  const ALEX_GEO = JSON.parse(JSON.stringify(STEVE_GEO));
  for (const bone of ALEX_GEO) {
    if (!/Arm|Sleeve/.test(bone.name)) continue;
    for (const cube of bone.cubes || []) {
      cube.size[0] = 3;                       // 腕3px
      if (cube.origin[0] < 0) cube.origin[0] += 1; // 右腕は内側へ寄せる
    }
  }
  /* Bedrock geo.json パーサー:
     - {"minecraft:geometry":[{description,bones}]} (現行)
     - {"geometry.xxx":{texturewidth,bones}} (旧形式)
     - {bones:[...]} / bones配列そのもの
     戻り値 {name, bones, texW, texH} / 不正なら null */
  function parseGeo(json, name) {
    let geo = null;
    if (Array.isArray(json)) geo = { bones: json };
    else if (json && Array.isArray(json['minecraft:geometry'])) {
      geo = json['minecraft:geometry'].find(g => g && Array.isArray(g.bones)) || null;
    } else if (json && Array.isArray(json.bones)) geo = json;
    else if (json && typeof json === 'object') {
      for (const v of Object.values(json)) {
        if (v && Array.isArray(v.bones)) { geo = v; break; }
      }
    }
    if (!geo || !Array.isArray(geo.bones) || !geo.bones.length) return null;
    const desc = geo.description || {};
    const bones = [];
    let cubeCount = 0;
    for (const b of geo.bones) {
      if (!b || typeof b.name !== 'string') continue;
      const bone = { name: b.name, pivot: Array.isArray(b.pivot) ? b.pivot : [0, 0, 0] };
      if (b.parent) bone.parent = b.parent;
      if (Array.isArray(b.rotation)) bone.rotation = b.rotation;
      if (Array.isArray(b.cubes)) {
        bone.cubes = b.cubes.filter(c => c && Array.isArray(c.origin) && Array.isArray(c.size) && c.uv)
          .map(c => {
            const cube = { origin: c.origin, size: c.size, uv: c.uv };
            if (c.inflate) cube.inflate = c.inflate;
            if (c.mirror) cube.mirror = true;
            if (Array.isArray(c.rotation)) cube.rotation = c.rotation;
            if (Array.isArray(c.pivot)) cube.pivot = c.pivot;
            return cube;
          });
        cubeCount += bone.cubes.length;
      }
      bones.push(bone);
    }
    if (!bones.length || !cubeCount) return null;
    return {
      name: name || desc.identifier || 'アップロードgeo',
      bones, cubeCount,
      texW: desc.texture_width || geo.texturewidth || 64,
      texH: desc.texture_height || geo.textureheight || 64,
    };
  }
  function currentGeo() {
    if (S.model === 'steve') return { name: 'Steve', bones: STEVE_GEO, texW: 64, texH: 64 };
    if (S.model === 'alex') return { name: 'Alex', bones: ALEX_GEO, texW: 64, texH: 64 };
    if (S.model === 'upload' && S.uploadedGeo) return S.uploadedGeo;
    return { name: 'Custom', bones: D_PLAYER_GEO, texW: 64, texH: 64 };
  }
  /* アップロードgeoの2Dフォールバック: north面（正面）を
     キャラ空間(16x32)へ投影して貼る。回転は無視。 */
  function render2DGeo(ctx, ox, oy, unit) {
    const geo = S.uploadedGeo;
    const items = [];
    for (const bone of geo.bones) {
      for (const cube of bone.cubes || []) {
        let face = null;
        if (Array.isArray(cube.uv)) {
          const [u, v, w, h] = faceUV([cube.uv[0], cube.uv[1], cube.size[0], cube.size[1], cube.size[2]], 'front');
          face = { uv: [u, v], uv_size: [w, h] };
        } else if (cube.uv && cube.uv.north) face = cube.uv.north;
        if (!face || !face.uv || !face.uv_size) continue;
        items.push({ cube, face });
      }
    }
    // 奥（z大）から先に描き、手前（north側 z小）を後に
    items.sort((a, b) => (b.cube.origin[2] - a.cube.origin[2]));
    const sx = 64 / geo.texW, sy = 64 / geo.texH; // スキン64pxへ換算
    for (const { cube, face } of items) {
      const inf = cube.inflate || 0;
      const [cx, cy] = cube.origin, [cw, ch] = cube.size;
      let [su, sv] = face.uv; let [sw, sh] = face.uv_size;
      if (cube.mirror) { su += sw; sw = -sw; }
      const dx = ox + (cx + 8 - inf) * unit;
      const dy = oy + (32 - (cy + ch) - inf) * unit;
      const dw = (cw + inf * 2) * unit, dh = (ch + inf * 2) * unit;
      ctx.save();
      if (sw < 0 || sh < 0) {
        ctx.translate(dx + (sw < 0 ? dw : 0), dy + (sh < 0 ? dh : 0));
        ctx.scale(sw < 0 ? -1 : 1, sh < 0 ? -1 : 1);
        ctx.drawImage(S.skin, (su + Math.min(sw, 0)) * sx, (sv + Math.min(sh, 0)) * sy,
          Math.abs(sw) * sx, Math.abs(sh) * sy, 0, 0, dw, dh);
      } else {
        ctx.drawImage(S.skin, su * sx, sv * sy, sw * sx, sh * sy, dx, dy, dw, dh);
      }
      ctx.restore();
    }
  }
  const D2R = Math.PI / 180;
  function eulerMat(rot) {
    if (!rot) return M.ident();
    return M.mul(M.rotZ(rot[2] * D2R), M.mul(M.rotY(rot[1] * D2R), M.rotX(rot[0] * D2R)));
  }
  function pivotMat(pivot, rot) {
    if (!rot) return M.ident();
    return M.mul(M.trans(pivot[0], pivot[1], pivot[2]),
      M.mul(eulerMat(rot), M.trans(-pivot[0], -pivot[1], -pivot[2])));
  }
  // cube 1個分の頂点/UV/法線（面UV形式・box UV形式の両対応）
  function geoCubeGeometry(cube, texW, texH) {
    texW = texW || 64; texH = texH || 64;
    const inf = cube.inflate || 0;
    const [ox, oy, oz] = cube.origin, [sx, sy, sz] = cube.size;
    const x0 = ox - inf, x1 = ox + sx + inf, y0 = oy - inf, y1 = oy + sy + inf;
    const z0 = oz - inf, z1 = oz + sz + inf;
    // 面ごとの4隅（UV左上→右上→右下→左下に対応する順）
    const corners = {
      north: [[x0,y1,z0],[x1,y1,z0],[x1,y0,z0],[x0,y0,z0]],
      south: [[x1,y1,z1],[x0,y1,z1],[x0,y0,z1],[x1,y0,z1]],
      east:  [[x0,y1,z1],[x0,y1,z0],[x0,y0,z0],[x0,y0,z1]],
      west:  [[x1,y1,z0],[x1,y1,z1],[x1,y0,z1],[x1,y0,z0]],
      up:    [[x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0]],
      down:  [[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]],
    };
    const normals = { north:[0,0,-1], south:[0,0,1], east:[-1,0,0],
      west:[1,0,0], up:[0,1,0], down:[0,-1,0] };
    let faceUVs;
    if (Array.isArray(cube.uv)) {
      // box UV形式: 寸法から面矩形を導出
      const box = [cube.uv[0], cube.uv[1], sx, sy, sz];
      const map = { north:'front', south:'back', east:'right', west:'left', up:'top', down:'bottom' };
      faceUVs = {};
      for (const [f, bf] of Object.entries(map)) {
        const [u, v, w, h] = faceUV(box, bf);
        faceUVs[f] = { uv: [u, v], uv_size: [w, h] };
      }
    } else faceUVs = cube.uv;
    const pos = [], uv = [], norm = [], idx = [];
    for (const [face, def] of Object.entries(faceUVs)) {
      if (!corners[face]) continue;
      let [u, v] = def.uv; let [uw, vh] = def.uv_size;
      if (cube.mirror) { u += uw; uw = -uw; }
      let pts = [[u, v], [u + uw, v], [u + uw, v + vh], [u, v + vh]];
      const rot = def.uv_rotation || 0;
      if (rot) {
        const cx = u + uw / 2, cy = v + vh / 2, a = rot * D2R;
        const ca = Math.cos(a), sa = Math.sin(a);
        pts = pts.map(([px, py]) => [cx + (px - cx) * ca - (py - cy) * sa,
                                      cy + (px - cx) * sa + (py - cy) * ca]);
      }
      const base = pos.length / 3;
      corners[face].forEach((vert, i) => {
        pos.push(...vert); uv.push(pts[i][0] / texW, pts[i][1] / texH); norm.push(...normals[face]);
      });
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return { pos, uv, norm, idx };
  }
  let geoBuffers = null, geoBuffersKey = '';
  function drawGeoModel(off, vp, cam) {
    const geo = currentGeo();
    const key = S.model + ':' + geo.name + ':' + geo.bones.length;
    if (!geoBuffers || geoBuffersKey !== key) {
      if (geoBuffers) for (const it of geoBuffers) for (const k of ['pos','uv','norm','idx']) gl.deleteBuffer(it[k]);
      geoBuffersKey = key;
      geoBuffers = [];
      for (const bone of geo.bones) {
        for (const cube of bone.cubes || []) {
          const g = geoCubeGeometry(cube, geo.texW, geo.texH);
          const mk = (arr, type) => { const b = gl.createBuffer();
            gl.bindBuffer(type, b);
            gl.bufferData(type, type === gl.ELEMENT_ARRAY_BUFFER ? new Uint16Array(arr) : new Float32Array(arr), gl.STATIC_DRAW);
            return b; };
          geoBuffers.push({ bone, cube, pos: mk(g.pos, gl.ARRAY_BUFFER),
            uv: mk(g.uv, gl.ARRAY_BUFFER), norm: mk(g.norm, gl.ARRAY_BUFFER),
            idx: mk(g.idx, gl.ELEMENT_ARRAY_BUFFER), count: g.idx.length });
        }
      }
    }
    // ポーズは bone 回転に足す
    const pose = {
      head: [S.pitch * 0.3 / D2R, S.poseHead / D2R, 0],
      body: [0, S.poseBody / D2R, 0],
      rightArm: [S.poseArmR / D2R, 0, 0], leftArm: [S.poseArmL / D2R, 0, 0],
      rightLeg: [S.poseLeg / D2R, 0, 0], leftLeg: [-S.poseLeg / D2R, 0, 0],
    };
    const world = {};
    const boneWorld = (bone) => {
      if (world[bone.name]) return world[bone.name];
      const parent = bone.parent ? geo.bones.find(b => b.name === bone.parent) : null;
      const pw = parent ? boneWorld(parent) : M.ident();
      const rot = [0, 1, 2].map(i => (bone.rotation ? bone.rotation[i] : 0) +
        (pose[bone.name] ? pose[bone.name][i] : 0));
      world[bone.name] = M.mul(pw, pivotMat(bone.pivot, rot.some(v => v) ? rot : null));
      return world[bone.name];
    };
    // 正面(north=-z)をカメラ側へ: z反転（xはそのまま=左腕が画面右）
    const base = M.mul(off, [1,0,0,0, 0,1,0,0, 0,0,-1,0, 0,0,0,1]);
    for (const item of geoBuffers) {
      const model = M.mul(base, M.mul(boneWorld(item.bone),
        item.cube.rotation ? pivotMat(item.cube.pivot || item.bone.pivot, item.cube.rotation) : M.ident()));
      const bind = (buf, attr, size) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        const loc = gl.getAttribLocation(glProg, attr);
        gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); };
      bind(item.pos, 'aPos', 3); bind(item.uv, 'aUV', 2); bind(item.norm, 'aNorm', 3);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, item.idx);
      gl.uniformMatrix4fv(gl.getUniformLocation(glProg, 'uModel'), false, model);
      gl.uniformMatrix4fv(gl.getUniformLocation(glProg, 'uMVP'), false, M.mul(vp, model));
      gl.uniform3fv(gl.getUniformLocation(glProg, 'uCam'), cam);
      gl.drawElements(gl.TRIANGLES, item.count, gl.UNSIGNED_SHORT, 0);
    }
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

    const targetY = S.crop === 'face' ? 24 : S.crop === 'upper' ? 19 : 14;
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

    drawGeoModel(off, vp, cam);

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
    const row = el(`<label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--pfp-label);">
      <span style="width:92px;flex:none;font-weight:600;">${label}</span>
      <input type="range" min="${min}" max="${max}" step="${step}" style="flex:1;accent-color:#22c55e;">
      <span style="width:44px;text-align:right;font-variant-numeric:tabular-nums;"></span></label>`);
    const input = row.querySelector('input'), val = row.querySelectorAll('span')[1];
    const sync = () => { input.value = get(); val.textContent = fmt ? fmt(get()) : get(); };
    input.addEventListener('input', () => { set(parseFloat(input.value)); sync(); requestRender(); });
    sync(); row._sync = sync;
    return row;
  }
  function section(title) {
    const s = el(`<div style="background:var(--pfp-section-bg);border:1px solid var(--pfp-section-border);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:8px;">
      <div style="font-size:12px;font-weight:700;color:var(--pfp-heading);border-bottom:1px solid var(--pfp-heading-border);padding-bottom:6px;">${title}</div></div>`);
    return s;
  }


  /* テーマ: サイトの body.light-theme (app.js applyTheme / prefers-color-scheme初期値) に追従。
     クラス切替だけで即反映されるので MutationObserver は不要。 */
  function ensureThemeStyle() {
    if (document.getElementById('pfp-theme-style')) return;
    const st = document.createElement('style');
    st.id = 'pfp-theme-style';
    st.textContent = `
#pfp-panel{color-scheme:dark;--pfp-bg:linear-gradient(180deg,#0f172a,#111827);--pfp-text:#f1f5f9;--pfp-label:#e8eef7;--pfp-hint:#b3c0d4;--pfp-heading:#ffffff;--pfp-section-bg:rgba(255,255,255,.08);--pfp-section-border:rgba(255,255,255,.18);--pfp-heading-border:rgba(255,255,255,.22);--pfp-input-bg:#1e293b;--pfp-input-border:rgba(255,255,255,.3);--pfp-input-text:#e2e8f0;--pfp-btn-bg:rgba(255,255,255,.12);--pfp-btn-hover:rgba(255,255,255,.22);--pfp-btn-text:#f8fafc;--pfp-btn-border:rgba(255,255,255,.3);--pfp-stage-border:rgba(255,255,255,.14);--pfp-checker-a:#1e293b;--pfp-checker-b:#0f172a;--pfp-green-bg:rgba(16,185,129,.25);--pfp-green-hover:rgba(16,185,129,.4);--pfp-green-text:#a7f3d0;--pfp-green-border:rgba(52,211,153,.6);--pfp-pink-bg:rgba(217,70,239,.25);--pfp-pink-text:#f5d0fe;--pfp-pink-border:rgba(232,121,249,.6);--pfp-sky-bg:rgba(14,165,233,.25);--pfp-sky-text:#bae6fd;--pfp-sky-border:rgba(56,189,248,.6);}
body.light-theme #pfp-panel{color-scheme:light;--pfp-bg:linear-gradient(180deg,#f8fafc,#e2e8f0);--pfp-text:#0f172a;--pfp-label:#1e293b;--pfp-hint:#475569;--pfp-heading:#0f172a;--pfp-section-bg:rgba(255,255,255,.78);--pfp-section-border:rgba(15,23,42,.16);--pfp-heading-border:rgba(15,23,42,.18);--pfp-input-bg:#ffffff;--pfp-input-border:rgba(15,23,42,.28);--pfp-input-text:#0f172a;--pfp-btn-bg:rgba(15,23,42,.06);--pfp-btn-hover:rgba(15,23,42,.13);--pfp-btn-text:#0f172a;--pfp-btn-border:rgba(15,23,42,.28);--pfp-stage-border:rgba(15,23,42,.22);--pfp-checker-a:#e2e8f0;--pfp-checker-b:#f8fafc;--pfp-green-bg:rgba(16,185,129,.18);--pfp-green-hover:rgba(16,185,129,.3);--pfp-green-text:#065f46;--pfp-green-border:rgba(5,150,105,.55);--pfp-pink-bg:rgba(217,70,239,.14);--pfp-pink-text:#86198f;--pfp-pink-border:rgba(192,38,211,.5);--pfp-sky-bg:rgba(14,165,233,.16);--pfp-sky-text:#075985;--pfp-sky-border:rgba(2,132,199,.55);}
#pfp-panel .pfp-btn{background:var(--pfp-btn-bg);color:var(--pfp-btn-text);border:1px solid var(--pfp-btn-border);}
#pfp-panel .pfp-btn:hover{background:var(--pfp-btn-hover);}
#pfp-panel .pfp-on-green{background:var(--pfp-green-bg);color:var(--pfp-green-text);border:1px solid var(--pfp-green-border);}
#pfp-panel .pfp-on-green:hover{background:var(--pfp-green-hover);}
#pfp-panel .pfp-on-pink{background:var(--pfp-pink-bg);color:var(--pfp-pink-text);border:1px solid var(--pfp-pink-border);}
#pfp-panel .pfp-on-sky{background:var(--pfp-sky-bg);color:var(--pfp-sky-text);border:1px solid var(--pfp-sky-border);}
#pfp-panel select,#pfp-panel input[type=text]{background:var(--pfp-input-bg);border:1px solid var(--pfp-input-border);color:var(--pfp-input-text);}`;
    document.head.appendChild(st);
  }
  const MODEL_KEY = 'pfpModel', GEO_KEY = 'pfpUploadedGeo';
  const MODEL_DEFAULT_VER_KEY = 'pfpModelDefaultVer'; // 既定モデル変更の移行フラグ
  let modelBtns = {}, geoFileRow = null, geoNameEl = null;
  function persistModel() {
    try { localStorage.setItem(MODEL_KEY, S.model); } catch (e) {}
  }
  function restoreModel() {
    try {
      const m = localStorage.getItem(MODEL_KEY);
      const raw = localStorage.getItem(GEO_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        const parsed = parseGeo(saved.json, saved.name);
        if (parsed) S.uploadedGeo = parsed;
      }
      if (['steve', 'alex', 'custom', 'upload'].includes(m)) {
        S.model = (m === 'upload' && !S.uploadedGeo) ? 'steve' : m;
      }
      // 既定をCustom→Steveに変更（v2）。旧既定のまま保存された'custom'は
      // 明示選択と区別できないため、一度だけSteveへ移行する。
      // alex/upload/steveの保存値は明示選択として尊重する。
      if (localStorage.getItem(MODEL_DEFAULT_VER_KEY) !== '2') {
        if (!m || m === 'custom') S.model = 'steve';
        localStorage.setItem(MODEL_DEFAULT_VER_KEY, '2');
        persistModel();
      }
    } catch (e) {}
    S.slim = S.model === 'alex';
  }
  function setModel(m) {
    S.model = m;
    S.slim = m === 'alex';
    persistModel();
    syncModel();
    requestRender();
  }
  function syncModel() {
    for (const [m, b] of Object.entries(modelBtns)) {
      b.className = btnCls + ' ' + (S.model === m ? 'pfp-on-green' : 'pfp-btn');
    }
    if (geoFileRow) geoFileRow.style.display = S.model === 'upload' ? 'flex' : 'none';
    if (geoNameEl) geoNameEl.textContent = S.uploadedGeo
      ? `${S.uploadedGeo.name}（${S.uploadedGeo.bones.length} bone / ${S.uploadedGeo.cubeCount} cube）`
      : 'geo.json未選択';
  }
  function loadGeoFile(file) {
    file.text().then((text) => {
      let json;
      try { json = JSON.parse(text); } catch (e) { setStatus('geo.jsonとして読めませんでした'); return; }
      const parsed = parseGeo(json, file.name);
      if (!parsed) { setStatus('bones/cubesが見つからないgeoでした'); return; }
      S.uploadedGeo = parsed;
      try {
        if (text.length < 500000) localStorage.setItem(GEO_KEY, JSON.stringify({ name: file.name, json }));
      } catch (e) {}
      setModel('upload');
      setStatus(`モデル: ${parsed.name}（${parsed.bones.length} bone / ${parsed.cubeCount} cube）`);
    }).catch(() => setStatus('geo.jsonを読み込めませんでした'));
  }
  let canvas2d, canvas3d, canvasPost, statusEl, modeBtns = {}, syncers = [];
  function buildUI() {
    const panel = $('pfp-panel');
    panel.innerHTML = '';
    ensureThemeStyle();
    panel.style.background = 'var(--pfp-bg)';
    panel.style.color = 'var(--pfp-text)';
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
    mkMode('2d', '無駄に使わない (2D)', 'pfp-on-green');
    mkMode('3d', '無駄に使うｗ (3D・シェーダー)', 'pfp-on-pink');
    left.appendChild(modeRow);

    const stage = el(`<div style="position:relative;width:min(480px,92vw);aspect-ratio:1;border-radius:18px;overflow:hidden;border:1px solid var(--pfp-stage-border);background:repeating-conic-gradient(var(--pfp-checker-a) 0% 25%, var(--pfp-checker-b) 0% 50%) 0 0/24px 24px;touch-action:none;cursor:grab;"></div>`);
    canvas2d = el(`<canvas width="512" height="512" style="width:100%;height:100%;display:block;image-rendering:pixelated;"></canvas>`);
    canvas3d = el(`<canvas width="512" height="512" style="width:100%;height:100%;display:none;"></canvas>`);
    canvasPost = el(`<canvas width="512" height="512" style="position:absolute;inset:0;width:100%;height:100%;display:block;image-rendering:pixelated;pointer-events:none;"></canvas>`);
    stage.appendChild(canvas2d); stage.appendChild(canvas3d); stage.appendChild(canvasPost);
    left.appendChild(stage);
    statusEl = el(`<div style="font-size:12px;color:var(--pfp-label);min-height:16px;text-align:center;"></div>`);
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
      if (!f) return;
      if (/\.json$/i.test(f.name)) loadGeoFile(f); else loadSkinFile(f);
    });

    // スキン入力
    const skinSec = section('スキン');
    const fileRow = el(`<div style="display:flex;gap:8px;flex-wrap:wrap;">
      <label class="${btnCls} pfp-btn" style="display:inline-block;">PNGを選ぶ
        <input type="file" accept="image/png,image/*" style="display:none;"></label>
      <button type="button" class="${btnCls} pfp-btn">デフォルトに戻す</button></div>`);
    fileRow.querySelector('input[type=file]').addEventListener('change', (e) => {
      if (e.target.files[0]) loadSkinFile(e.target.files[0]);
    });
    fileRow.querySelector('button').addEventListener('click', () => loadDefaultSkin(true));
    skinSec.appendChild(fileRow);
    const userRow = el(`<div style="display:flex;gap:8px;">
      <select style="border-radius:8px;padding:5px;">
        <option value="be">統合版</option><option value="je">Java版</option>
      </select>
      <input type="text" placeholder="ユーザー名 / ゲーマータグ" style="flex:1;min-width:0;border-radius:10px;padding:6px 10px;font-size:13px;">
      <button type="button" class="${btnCls} pfp-on-sky">取得</button></div>`);
    const fetchUser = () => fetchSkinByName(userRow.querySelector('input').value.trim(),
      userRow.querySelector('select').value);
    userRow.querySelector('button').addEventListener('click', fetchUser);
    userRow.querySelector('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') fetchUser(); });
    skinSec.appendChild(userRow);
    skinSec.appendChild(el(`<div style="font-size:11px;color:var(--pfp-hint);">64×64 / 64×32 のスキンPNG対応。画像をプレビューへドラッグ＆ドロップでもOK。</div>`));
    right.appendChild(skinSec);

    // モデル選択
    const modelSec = section('モデル');
    const modelRow = el(`<div style="display:flex;gap:6px;flex-wrap:wrap;"></div>`);
    [['steve', 'Steve'], ['alex', 'Alex'], ['custom', 'Custom'], ['upload', 'アップロード']].forEach(([v, label]) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn">${label}</button>`);
      b.addEventListener('click', () => setModel(v));
      modelBtns[v] = b; modelRow.appendChild(b);
    });
    modelSec.appendChild(modelRow);
    geoFileRow = el(`<div style="display:none;gap:8px;align-items:center;flex-wrap:wrap;">
      <label class="${btnCls} pfp-btn" style="display:inline-block;">geo.jsonを選ぶ
        <input type="file" accept=".json,application/json" style="display:none;"></label>
      <span style="font-size:11px;color:var(--pfp-hint);"></span></div>`);
    geoNameEl = geoFileRow.querySelector('span');
    geoFileRow.querySelector('input[type=file]').addEventListener('change', (e) => {
      if (e.target.files[0]) loadGeoFile(e.target.files[0]);
    });
    modelSec.appendChild(geoFileRow);
    modelSec.appendChild(el(`<div style="font-size:11px;color:var(--pfp-hint);">Steve=腕4px / Alex=腕3px / Custom=d_player / アップロード=Bedrockのgeo.json（プレビューへドロップでもOK。2Dは正面投影、回転は無視）</div>`));
    right.appendChild(modelSec);

    // 構図・背景
    const compSec = section('構図・背景');
    const cropRow = el(`<div style="display:flex;gap:6px;"></div>`);
    [['full', '全身'], ['upper', '上半身'], ['face', '顔アップ']].forEach(([v, label]) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn">${label}</button>`);
      b.addEventListener('click', () => { S.crop = v; syncCrop(); requestRender(); });
      b.dataset.crop = v; cropRow.appendChild(b);
    });
    compSec.appendChild(cropRow);
    const addSlider = (sec, ...args) => { const r = slider(...args); sec.appendChild(r); syncers.push(r._sync); return r; };
    addSlider(compSec, '拡大', 0.3, 3, 0.01, () => S.scale, v => S.scale = v, v => v.toFixed(2));
    addSlider(compSec, '横位置', -50, 50, 0.5, () => S.offX, v => S.offX = v, v => v.toFixed(0));
    addSlider(compSec, '縦位置', -50, 50, 0.5, () => S.offY, v => S.offY = v, v => v.toFixed(0));
    const bgRow = el(`<div style="display:flex;gap:8px;align-items:center;font-size:12px;color:var(--pfp-label);flex-wrap:wrap;">
      <select style="border-radius:8px;padding:5px;">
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

    // GBモード・フレーム（2D/3D共通）
    const gbSec = section('GBモード・フレーム');
    const gbRow = el(`<div style="display:flex;gap:14px;font-size:12px;color:var(--pfp-label);flex-wrap:wrap;">
      <label style="display:flex;gap:5px;align-items:center;"><input type="checkbox" style="accent-color:#306230;"> GBモード</label>
      <label style="display:flex;gap:5px;align-items:center;"><input type="checkbox" checked style="accent-color:#306230;"> ディザ</label></div>`);
    const [gbCb, ditherCb] = gbRow.querySelectorAll('input');
    gbCb.addEventListener('change', () => { S.gb = gbCb.checked; requestRender(); });
    ditherCb.addEventListener('change', () => { S.gbDither = ditherCb.checked; requestRender(); });
    gbSec.appendChild(gbRow);
    addSlider(gbSec, 'ドットの粗さ', 48, 256, 4, () => S.gbRes, v => S.gbRes = v, v => v.toFixed(0) + 'px');
    const frameRow = el(`<div style="display:flex;gap:6px;flex-wrap:wrap;"></div>`);
    [['none','なし'],['simple','シンプル'],['gb','GB風'],['circle','円形'],['round','角丸']].forEach(([v, label]) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn">${label}</button>`);
      b.dataset.frame = v;
      b.addEventListener('click', () => { S.frame = v; syncFrame(); requestRender(); });
      frameRow.appendChild(b);
    });
    gbSec.appendChild(frameRow);
    const frameColRow = el(`<div style="display:flex;gap:8px;align-items:center;font-size:12px;color:var(--pfp-label);">
      <label>枠の色 <input type="color" value="${S.frameColor}" style="vertical-align:middle;"></label>
      <span style="font-size:11px;color:var(--pfp-hint);">GB風は色固定。円形/角丸は外側が透明に</span></div>`);
    const fc = frameColRow.querySelector('input[type=color]');
    fc.addEventListener('input', () => { S.frameColor = fc.value; requestRender(); });
    gbSec.appendChild(frameColRow);
    addSlider(gbSec, '枠の太さ', 0.5, 12, 0.5, () => S.frameWidth, v => S.frameWidth = v, v => v.toFixed(1) + '%');
    right.appendChild(gbSec);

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
    const togRow = el(`<div style="display:flex;gap:14px;font-size:12px;color:var(--pfp-label);">
      <label style="display:flex;gap:5px;align-items:center;"><input type="checkbox" style="accent-color:#e879f9;"> 自動回転</label>
      <label style="display:flex;gap:5px;align-items:center;"><input type="checkbox" checked style="accent-color:#e879f9;"> パーティクル</label></div>`);
    const [spinCb, partCb] = togRow.querySelectorAll('input');
    spinCb.addEventListener('change', () => { S.spin = spinCb.checked; requestRender(); });
    partCb.addEventListener('change', () => { S.particles = partCb.checked; requestRender(); });
    sec3d.appendChild(togRow);
    sec3d.appendChild(el(`<div style="font-size:11px;color:var(--pfp-hint);">プレビューをドラッグで回転、ホイールでズーム。</div>`));
    right.appendChild(sec3d);

    // 書き出し
    const expSec = section('書き出し');
    const expRow = el(`<div style="display:flex;gap:8px;align-items:center;">
      <select style="border-radius:8px;padding:6px;">
        <option value="512">512×512</option><option value="1024" selected>1024×1024</option><option value="2048">2048×2048（無駄）</option>
      </select>
      <button type="button" class="${btnCls} pfp-on-green" style="flex:1;padding:9px;">PNGをダウンロード</button></div>`);
    expRow.querySelector('select').addEventListener('change', (e) => { S.exportSize = parseInt(e.target.value, 10); });
    expRow.querySelector('button').addEventListener('click', exportPNG);
    expSec.appendChild(expRow);
    right.appendChild(expSec);

    wrap.appendChild(left); wrap.appendChild(right);
    panel.appendChild(wrap);
    built = true;
    syncMode(); syncCrop(); syncModel(); syncFrame();
  }
  function syncCrop() {
    document.querySelectorAll('[data-crop]').forEach(b => {
      b.className = btnCls + (b.dataset.crop === S.crop
        ? ' pfp-on-green'
        : ' pfp-btn');
    });
  }
  function syncFrame() {
    document.querySelectorAll('[data-frame]').forEach(b => {
      b.className = btnCls + (b.dataset.frame === S.frame ? ' pfp-on-green' : ' pfp-btn');
    });
  }
  function syncMode() {
    for (const [mode, { b, activeCls }] of Object.entries(modeBtns)) {
      b.className = btnCls + ' ' + (S.mode === mode ? activeCls : 'pfp-btn');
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
  const httpsUrl = (url) => String(url).replace(/^http:\/\//i, 'https://');
  async function fetchSkinByName(name, edition) {
    if (!name) return;
    setStatus(`${name} のスキンを取得中…`);
    const loadBitmap = async (url) => {
      const res = await fetch(httpsUrl(url), { mode: 'cors' });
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
        // GeyserMCのtextures URLはhttpで返るのでhttpsに書き換える (Mixed Content回避)
        setSkin(normalizeSkin(await loadBitmap(httpsUrl(tex.url))), name);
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
    const out = document.createElement('canvas'); out.width = size; out.height = size;
    if (S.mode === '2d') {
      const c = document.createElement('canvas'); c.width = size; c.height = size;
      render2D(c.getContext('2d'), size);
      compositePost(out.getContext('2d'), size, c);
      done(out);
    } else {
      if (!gl && !initGL(canvas3d)) { setStatus('WebGLが使えません'); return; }
      const prev = canvas3d.width;
      canvas3d.width = size; canvas3d.height = size;
      render3D(canvas3d, size, performance.now());
      compositePost(out.getContext('2d'), size, canvas3d);
      done(out);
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
      compositePost(canvasPost.getContext('2d'), canvasPost.width, canvas2d);
    } else {
      if (!gl) initGL(canvas3d);
      if (S.spin) S.yaw += 0.008;
      render3D(canvas3d, canvas3d.width, t);
      compositePost(canvasPost.getContext('2d'), canvasPost.width, canvas3d);
      // 3Dは無駄に回し続けるｗ
      requestRender();
    }
  }

  window.ModeHandlers.pfp = {
    id: 'pfp',
    enter() {
      active = true;
      if (!built) { restoreModel(); buildUI(); if (!S.skin) loadDefaultSkin(true); }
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
    _test: { httpsUrl, PARTS, FRONT2D, FRONT2D_STD, FRONT2D_SLIM, faceUV, cropRect, boxGeometry, normalizeSkin, loadDefaultSkin, DEFAULT_SKIN_DATA_URL, S, D_PLAYER_GEO, STEVE_GEO, ALEX_GEO, parseGeo, currentGeo, geoCubeGeometry, GB_PALETTE, gbQuantize, drawFrame, compositePost },
  };
})();
