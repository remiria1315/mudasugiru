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
  function defaultPfpState() { return {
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
    // 編集カメラ（上級モードの作業用）と撮影カメラ（書き出し用）は別物。
    // 簡易モードのプレビュー/ドラッグは撮影カメラを直接触る。
    camView: 'editor',     // advanced時のプレビュー: editor | shot
    editorCam: { yaw: 0, pitch: 0, dist: 46, fov: 42, pan: [0, 0, 0] },
    shotCam: { yaw: 0, pitch: 0, dist: 46, fov: 42, pan: [0, 0, 0] },
    shotGuides: true,      // 撮影カメラ表示時の構図ガイド（三分割/中央/余白）
    poseHead: 0, poseBody: 0, poseArmR: 0, poseArmL: 0, poseLeg: 0, // 初期ポーズはニュートラル（謎ポーズ禁止）
    glow: 0.55, chroma: 0.35, vignette: 0.45, rim: 0.7,
    spin: false, particles: true, // 自動回転は既定OFF（勝手に回るな）
    greenBack: false, greenBackColor: '#00ff00', // GBモード: グリーンバック（背景を単色へ置換）
    gameboy: false, gameboyDither: true, gameboyRes: 144, // ゲームボーイ風: 4階調緑+ドット絵化
    frame: 'none', frameColor: '#0f380f', frameWidth: 4, // none|simple|gameboy|circle|round, 太さは%
    exportSize: 1024,
    uiMode: 'simple',      // simple 簡易（今の奴）/ advanced 上級（ボーン編集+カスタムシェーダー）
    boneEdits: {},         // {modelKey: {boneName: {t:[x,y,z], r:[deg], s:[x,y,z], visible}}}
    selectedBones: [],     // 上級モードの選択中ボーン名
    editorTool: 'move',    // move 移動 / rotate 回転 / scale 拡縮（Blockbench風ギズモ）
    editorGrid: true,      // 上級モードの床グリッド表示
    backfaceCulling: false, // 裏面カリング（既定OFF=従来通り両面描画）
    shaderPreset: 'none', shaderCode: '', shaderOn: false, shaderError: '',
    uploadedGeoJson: null, // アップロードgeoの元JSON（.pfpp書き出し用）
  }; }
  const S = defaultPfpState();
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
  function loadDefaultSkin(force, onDone) {
    const img = new Image();
    img.onload = () => {
      // 読み込み中にユーザーが別スキンを選んでいたら上書きしない
      if (!force && S.skin) return;
      setSkin(normalizeSkin(img), 'Steve（デフォルト）');
      if (onDone) onDone();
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
    // GB（グリーンバック）は compositePost で後段合成する。ここでは透明にしておくと
    // カスタムシェーダーに背景色を変えられず、書き出しでも純色のまま残る。
    if (S.greenBack || S.bgType === 'transparent') return;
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

  /* ---------- GB（グリーンバック）+ ゲームボーイ風 + フレーム（2D/3D共通の後処理） ---------- */
  // 初代ゲームボーイ風4階調パレット（濃い→薄い）
  const GAMEBOY_PALETTE = [[15,56,15],[48,98,48],[139,172,15],[155,188,15]];
  const BAYER4 = [0,8,2,10, 12,4,14,6, 3,11,1,9, 15,7,13,5];
  // ImageData相当 {data,w,h} を輝度4階調へ量子化。透明ピクセルは透明のまま。
  function gameboyQuantize(img, dither) {
    const { data, width: w, height: h } = img;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 8) { data[i + 3] = 0; continue; }
      let lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
      if (dither) lum += ((BAYER4[(y % 4) * 4 + (x % 4)] + 0.5) / 16 - 0.5) / 3;
      const idx = Math.max(0, Math.min(3, Math.floor(lum * 4)));
      const [r, g, b] = GAMEBOY_PALETTE[idx];
      data[i] = r; data[i + 1] = g; data[i + 2] = b;
    }
    return img;
  }
  let gameboyTmp = null;
  // ベース画像を ctx(size×size) へ合成:
  // カスタムシェーダー → GB（グリーンバック）下敷き → ゲームボーイ風量子化 → フレーム
  function compositePost(ctx, size, src) {
    ctx.clearRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = false;
    const shaded = applyCustomShader(src, size);
    if (shaded) src = shaded;
    // GB = グリーンバック。背景は描画元では透明にし、ここで純色を敷くので
    // 2D/3D・プレビュー・PNG書き出しの全部で背景だけが置き換わる。
    if (S.greenBack) { ctx.fillStyle = S.greenBackColor; ctx.fillRect(0, 0, size, size); }
    if (S.gameboy) {
      const res = Math.max(32, Math.min(512, Math.round(S.gameboyRes)));
      if (!gameboyTmp) gameboyTmp = document.createElement('canvas');
      gameboyTmp.width = res; gameboyTmp.height = res;
      const tx = gameboyTmp.getContext('2d', { willReadFrequently: true });
      tx.clearRect(0, 0, res, res);
      tx.imageSmoothingEnabled = true; // 縮小時は平均化してから量子化
      tx.drawImage(src, 0, 0, res, res);
      const img = tx.getImageData(0, 0, res, res);
      tx.putImageData(gameboyQuantize(img, S.gameboyDither), 0, 0);
      ctx.drawImage(gameboyTmp, 0, 0, size, size);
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
    } else if (S.frame === 'gameboy') {
      // ゲームボーイ風: 濃緑の太枠 + 薄緑の内帯 + 四隅のネジ風ドット
      const hex = (c) => '#' + c.map(v => v.toString(16).padStart(2,'0')).join('');
      ctx.strokeStyle = hex(GAMEBOY_PALETTE[0]); ctx.lineWidth = t;
      ctx.strokeRect(t/2, t/2, size - t, size - t);
      ctx.strokeStyle = hex(GAMEBOY_PALETTE[3]); ctx.lineWidth = Math.max(1, t * 0.35);
      const inset = t + Math.max(1, t * 0.35) / 2;
      ctx.strokeRect(inset, inset, size - inset*2, size - inset*2);
      ctx.fillStyle = hex(GAMEBOY_PALETTE[2]);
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
    scale: (x, y, z) => [x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1],
    rotX: (a) => { const c = Math.cos(a), s = Math.sin(a); return [1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]; },
    rotY: (a) => { const c = Math.cos(a), s = Math.sin(a); return [c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]; },
    rotZ: (a) => { const c = Math.cos(a), s = Math.sin(a); return [c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]; },
    persp: (fovDeg, aspect, near, far) => {
      const f = 1 / Math.tan(fovDeg * Math.PI / 360), nf = 1 / (near - far);
      return [f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0];
    },
  };

  function transformPoint4(m, p) {
    const [x, y, z] = p;
    return [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
      m[3] * x + m[7] * y + m[11] * z + m[15],
    ];
  }
  function transformPoint(m, p) {
    const q = transformPoint4(m, p);
    return q[3] ? [q[0] / q[3], q[1] / q[3], q[2] / q[3]] : [q[0], q[1], q[2]];
  }
  // 4x4の線形部分（回転・拡縮）だけの逆変換。ギズモのワールド移動量を
  // 親ボーン空間へ戻すのに使う。
  function inverseLinearVector(m, v) {
    const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9],
      g = m[2], h = m[6], i = m[10];
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (!det || !Number.isFinite(det)) return v.slice();
    return [
      (A * v[0] + (-(b * i - c * h)) * v[1] + (b * f - c * e) * v[2]) / det,
      (B * v[0] + (a * i - c * g) * v[1] + (-(a * f - c * d)) * v[2]) / det,
      (C * v[0] + (-(a * h - b * g)) * v[1] + (a * e - b * d) * v[2]) / det,
    ];
  }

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
  /* Bedrock geo の rotation [x,y,z]（度、x→y→z順）を geo 空間の行列へ。
     geo 空間は左手系（正面=north=-z、左腕=+x）で、描画時は base で
     z反転して右手系の表示空間へ移す。Blockbench/Bedrock の回転は
     表示空間では (+x, -y, -z) の ZYX オイラーになる
     （Blockbench が読み込み時に x/y 回転の符号を反転するのと等価）。
     そのため geo 空間では (-x, +y, -z) で組む必要がある。
     素直に (+x,+y,+z) で組むと表示時に X/Z 回転だけ反転して見える
     （腕が内側に閉じる、前髪が頭側へ倒れる、等）。 */
  function eulerMat(rot) {
    if (!rot) return M.ident();
    return M.mul(M.rotZ(-rot[2] * D2R), M.mul(M.rotY(rot[1] * D2R), M.rotX(-rot[0] * D2R)));
  }
  // cube回転の pivot。geo仕様では未指定時は cube 中心（bone pivotではない）
  function cubePivot(cube) {
    if (Array.isArray(cube.pivot)) return cube.pivot;
    return [0, 1, 2].map(i => cube.origin[i] + cube.size[i] / 2);
  }
  function pivotMat(pivot, rot) {
    if (!rot) return M.ident();
    return M.mul(M.trans(pivot[0], pivot[1], pivot[2]),
      M.mul(eulerMat(rot), M.trans(-pivot[0], -pivot[1], -pivot[2])));
  }

  /* ---------- 上級モード: ボーン編集 ----------
     ボーンごとに 移動t / 回転r(度) / 拡縮s / 表示visible を上書きする。
     変換は pivot 基準: T(pivot+t) * R(geo回転+ポーズ+編集回転) * S * T(-pivot)
     編集はモデル別（アップロードgeoは名前別）。自動保存はしない（.pfppで明示保存）。 */
  function modelKey() {
    return (S.model === 'upload' && S.uploadedGeo) ? 'upload:' + S.uploadedGeo.name : S.model;
  }
  function defaultBoneEdit() { return { t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], visible: true }; }
  function getBoneEdit(name, create) {
    const mk = modelKey();
    let all = S.boneEdits[mk];
    if (!all) { if (!create) return null; all = S.boneEdits[mk] = {}; }
    if (!all[name]) { if (!create) return null; all[name] = defaultBoneEdit(); }
    return all[name];
  }
  function isBoneEdited(e) {
    return !!e && (!e.visible || e.t.some(v => v) || e.r.some(v => v) || e.s.some(v => v !== 1));
  }
  /* ---------- 上級モード: Undo/Redo（ボーン編集履歴） ----------
     モデル別の編集スナップショットを積む。ギズモ/スライダーのドラッグは
     begin〜end のトランザクションで1回分にまとめ、数値・表示・リセットは
     1操作=1履歴。Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z とツールバーボタン。 */
  const HISTORY_LIMIT = 100;
  let undoStack = [], redoStack = [], histTx = null;
  let undoBtnEl = null, redoBtnEl = null;
  function snapshotBoneEdits(mk) {
    return JSON.parse(JSON.stringify(S.boneEdits[mk] || {}));
  }
  function syncHistoryButtons() {
    if (undoBtnEl) undoBtnEl.disabled = !undoStack.length;
    if (redoBtnEl) redoBtnEl.disabled = !redoStack.length;
  }
  function recordBoneHistory(mk, before) {
    const after = snapshotBoneEdits(mk);
    if (JSON.stringify(before) === JSON.stringify(after)) return false;
    undoStack.push({ mk, before, after });
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack = [];
    syncHistoryButtons();
    return true;
  }
  function beginBoneHistory() {
    if (histTx) return;
    const mk = modelKey();
    histTx = { mk, before: snapshotBoneEdits(mk) };
  }
  function endBoneHistory() {
    if (!histTx) return false;
    const tx = histTx; histTx = null;
    return recordBoneHistory(tx.mk, tx.before);
  }
  // トランザクション外の単発編集を1履歴として記録する
  function withBoneHistory(fn) {
    if (histTx) return fn();
    const mk = modelKey(), before = snapshotBoneEdits(mk);
    const r = fn();
    recordBoneHistory(mk, before);
    return r;
  }
  function restoreBoneEdits(mk, snap) {
    S.boneEdits[mk] = JSON.parse(JSON.stringify(snap));
    syncBoneEditor();
    requestRender();
    syncHistoryButtons();
  }
  function undoBoneEdits() {
    endBoneHistory(); // ドラッグ途中の分も確定してから戻す
    const entry = undoStack.pop();
    if (!entry) { syncHistoryButtons(); return false; }
    redoStack.push(entry);
    restoreBoneEdits(entry.mk, entry.before);
    return true;
  }
  function redoBoneEdits() {
    endBoneHistory();
    const entry = redoStack.pop();
    if (!entry) { syncHistoryButtons(); return false; }
    undoStack.push(entry);
    restoreBoneEdits(entry.mk, entry.after);
    return true;
  }
  /* 自動保存は廃止。旧バージョンが localStorage に残したPFP設定は
     読み込まずに消す（毎回デフォルトで開く。保存は .pfpp で明示的に）。 */
  const LEGACY_PFP_STORAGE_KEYS = ['pfpBoneEdits', 'pfpUiMode', 'pfpCustomShader',
    'pfpEditorPrefs', 'pfpModel', 'pfpUploadedGeo', 'pfpModelDefaultVer', 'pfpBoneEditRotVer'];
  function clearLegacyPfpStorage() {
    try { for (const k of LEGACY_PFP_STORAGE_KEYS) localStorage.removeItem(k); } catch (e) {}
  }
  function boneLocalMat(bone, poseRot) {
    const e = getBoneEdit(bone.name, false);
    const rot = [0, 1, 2].map(i => (bone.rotation ? bone.rotation[i] : 0) +
      (poseRot ? poseRot[i] : 0) + (e ? e.r[i] : 0));
    const t = e ? e.t : [0, 0, 0], sc = e ? e.s : [1, 1, 1], pv = bone.pivot || [0, 0, 0];
    if (!rot.some(v => v) && !t.some(v => v) && sc.every(v => v === 1)) return M.ident();
    return M.mul(M.trans(pv[0] + t[0], pv[1] + t[1], pv[2] + t[2]),
      M.mul(eulerMat(rot), M.mul(M.scale(sc[0], sc[1], sc[2]),
        M.trans(-pv[0], -pv[1], -pv[2]))));
  }
  // 非表示ボーンとその子孫（親を消したら子も消える）
  function hiddenBoneNames(geo) {
    const byName = {}; geo.bones.forEach(b => { byName[b.name] = b; });
    const hidden = new Set();
    const check = (bone, seen) => {
      if (hidden.has(bone.name)) return true;
      const e = getBoneEdit(bone.name, false);
      if (e && !e.visible) { hidden.add(bone.name); return true; }
      const parent = bone.parent && byName[bone.parent];
      if (parent && !seen.has(parent.name)) {
        seen.add(parent.name);
        if (check(parent, seen)) { hidden.add(bone.name); return true; }
      }
      return false;
    };
    geo.bones.forEach(b => check(b, new Set([b.name])));
    return hidden;
  }
  const BONE_LIMITS = { t: [-100, 100], r: [-720, 720], s: [-10, 10] }; // 拡縮はマイナス可（鏡映）
  // 複数選択時は同じデルタを足す（数値指定もスライダーもデルタ方式）。
  // ただし親子を同時選択した場合は親（選択内の根）だけに適用する。
  // 子にも足すと親の変換で追従する分と二重になり、深いボーンほど速く動く
  // （全選択で移動すると頭だけ何倍も動く謎バグの原因はこれ）。
  function applyBoneDelta(names, field, axis, delta) {
    if (!delta || !names.length) return 0;
    return withBoneHistory(() => {
      const [lo, hi] = BONE_LIMITS[field];
      let changed = 0;
      for (const n of selectedRootBoneNames(names, currentGeo())) {
        const e = getBoneEdit(n, true);
        let v = Math.max(lo, Math.min(hi, e[field][axis] + delta));
        // 拡縮の0近傍（0ちょうど以外）は±0.01へ寄せて潰れっぱなしを避ける
        if (field === 's' && v !== 0 && Math.abs(v) < 0.01) v = Math.sign(v) * 0.01;
        if (v !== e[field][axis]) { e[field][axis] = v; changed++; }
      }
      return changed;
    });
  }
  function setBoneVisible(names, vis) {
    withBoneHistory(() => {
      for (const n of names) getBoneEdit(n, true).visible = vis;
      });
  }
  function resetBones(names) {
    withBoneHistory(() => {
      const all = S.boneEdits[modelKey()];
      if (all) for (const n of names) delete all[n];
      });
  }

  /* ---------- 上級モード: ビューポート幾何（グリッド/選択枠/ギズモ/ピック） ----------
     描画・書き出しには含めない編集用オーバーレイ。座標は geo のモデル空間で持ち、
     render3D が保存した editorView（vp + z反転base）で画面へ投影する。 */
  let editorView = null;
  function poseRotations() {
    return {
      head: [S.shotCam.pitch * 0.3 / D2R, S.poseHead / D2R, 0], // 頭の傾きは撮影カメラ基準（書き出し固定）
      body: [0, S.poseBody / D2R, 0],
      rightArm: [S.poseArmR / D2R, 0, 0], leftArm: [S.poseArmL / D2R, 0, 0],
      rightLeg: [S.poseLeg / D2R, 0, 0], leftLeg: [-S.poseLeg / D2R, 0, 0],
    };
  }
  function computeBoneWorldMatrices(geo) {
    geo = geo || currentGeo();
    const pose = poseRotations(), world = {}, byName = {};
    geo.bones.forEach(b => { byName[b.name] = b; });
    const visit = (bone, seen) => {
      if (world[bone.name]) return world[bone.name];
      if (seen.has(bone.name)) return M.ident(); // 循環parentでも落とさない
      seen.add(bone.name);
      const parent = bone.parent && byName[bone.parent];
      const pw = parent ? visit(parent, seen) : M.ident();
      world[bone.name] = M.mul(pw, boneLocalMat(bone, pose[bone.name]));
      return world[bone.name];
    };
    geo.bones.forEach(b => visit(b, new Set()));
    return { geo, pose, world, byName, hidden: hiddenBoneNames(geo) };
  }
  function cubeWorldMatrix(bone, cube, world) {
    return M.mul(world[bone.name],
      cube.rotation ? pivotMat(cubePivot(cube), cube.rotation) : M.ident());
  }
  function cubeCorners(cube) {
    const inf = cube.inflate || 0;
    const [ox, oy, oz] = cube.origin, [sx, sy, sz] = cube.size;
    const x0 = ox - inf, x1 = ox + sx + inf, y0 = oy - inf, y1 = oy + sy + inf,
      z0 = oz - inf, z1 = oz + sz + inf;
    return [[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],
            [x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]];
  }
  const CUBE_EDGES = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],
    [0,4],[1,5],[2,6],[3,7]];
  const CUBE_FACES = [[0,1,2,3],[5,4,7,6],[4,0,3,7],[1,5,6,2],[3,2,6,7],[4,5,1,0]];
  function selectedBoneGeometry() {
    const ctx = computeBoneWorldMatrices();
    const bones = [];
    for (const name of S.selectedBones) {
      const bone = ctx.byName[name];
      if (!bone) continue;
      const pivot = transformPoint(ctx.world[name], bone.pivot || [0, 0, 0]);
      const cubes = (bone.cubes || []).map(cube => {
        const m = cubeWorldMatrix(bone, cube, ctx.world);
        return cubeCorners(cube).map(pt => transformPoint(m, pt));
      });
      bones.push({ name, bone, pivot, cubes, hidden: ctx.hidden.has(name) });
    }
    if (!bones.length) return { ...ctx, bones, center: null };
    const center = [0, 1, 2].map(i =>
      bones.reduce((sum, b) => sum + b.pivot[i], 0) / bones.length);
    return { ...ctx, bones, center };
  }
  function projectEditorPoint(point, size) {
    if (!editorView) return null;
    size = size || editorView.size || 512;
    const clip = transformPoint4(M.mul(editorView.vp, editorView.base), point);
    if (!clip[3] || clip[3] <= 0) return null;
    const nx = clip[0] / clip[3], ny = clip[1] / clip[3], nz = clip[2] / clip[3];
    return { x: (nx * 0.5 + 0.5) * size, y: (0.5 - ny * 0.5) * size, z: nz, w: clip[3] };
  }
  const EDITOR_AXES = [
    { name: 'X', vector: [1, 0, 0], color: '#f43f5e' },
    { name: 'Y', vector: [0, 1, 0], color: '#22c55e' },
    { name: 'Z', vector: [0, 0, 1], color: '#3b82f6' },
  ];
  function editorGizmo(size) {
    size = size || 512;
    const sel = selectedBoneGeometry();
    if (!sel.center || !editorView) return null;
    const origin = projectEditorPoint(sel.center, size);
    if (!origin) return null;
    const axes = EDITOR_AXES.map((def, axis) => {
      const tip3 = sel.center.map((v, i) => v + def.vector[i]);
      const tip = projectEditorPoint(tip3, size);
      let dir = tip ? [tip.x - origin.x, tip.y - origin.y] : [1, 0];
      const pixelsPerUnit = Math.hypot(dir[0], dir[1]) || 1;
      dir = [dir[0] / pixelsPerUnit, dir[1] / pixelsPerUnit];
      const length = 72;
      return { ...def, axis, dir, pixelsPerUnit, length,
        end: { x: origin.x + dir[0] * length, y: origin.y + dir[1] * length } };
    });
    return { center: sel.center, origin, axes, selection: sel, size };
  }
  function distanceToSegment(px, py, a, b) {
    const vx = b.x - a.x, vy = b.y - a.y;
    const len2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((px - a.x) * vx + (py - a.y) * vy) / len2));
    return { distance: Math.hypot(px - (a.x + vx * t), py - (a.y + vy * t)), t };
  }
  function editorRingPoints(gizmo, axisDef, segments) {
    segments = segments || 40;
    const others = EDITOR_AXES.filter(a => a.name !== axisDef.name);
    const radius = 58 / Math.max(1, (gizmo.axes[0].pixelsPerUnit +
      gizmo.axes[1].pixelsPerUnit + gizmo.axes[2].pixelsPerUnit) / 3);
    const pts = [];
    for (let i = 0; i <= segments; i++) {
      const a = i / segments * Math.PI * 2;
      const p3 = gizmo.center.map((v, j) => v +
        (others[0].vector[j] * Math.cos(a) + others[1].vector[j] * Math.sin(a)) * radius);
      pts.push(projectEditorPoint(p3, gizmo.size));
    }
    return pts;
  }
  function editorGizmoHit(x, y, size, tolerance) {
    const gizmo = editorGizmo(size);
    if (!gizmo) return null;
    tolerance = tolerance || 13;
    let best = null;
    for (const axisDef of gizmo.axes) {
      let hit = null;
      if (S.editorTool === 'rotate') {
        const pts = editorRingPoints(gizmo, axisDef);
        for (let i = 0; i + 1 < pts.length; i++) {
          if (!pts[i] || !pts[i + 1]) continue;
          const d = distanceToSegment(x, y, pts[i], pts[i + 1]).distance;
          if (!hit || d < hit.distance) hit = { distance: d };
        }
      } else {
        const d = distanceToSegment(x, y, gizmo.origin, axisDef.end);
        if (d.t > 0.14) hit = d;
      }
      if (hit && hit.distance <= tolerance && (!best || hit.distance < best.distance)) {
        best = { axis: axisDef.axis, axisDef, gizmo, distance: hit.distance };
      }
    }
    return best;
  }
  // ドラッグ量(px)を編集デルタへ。移動は軸方向成分、回転は軸に垂直な成分、
  // 拡縮は軸方向成分を使うので、見えている矢印/リングに沿って操作できる。
  function gizmoDragDelta(tool, axis, dx, dy, dir, pixelsPerUnit) {
    const along = dx * dir[0] + dy * dir[1];
    const perp = -dx * dir[1] + dy * dir[0];
    // geo回転の符号規約（eulerMat）で X/Z は表示回転と逆向きなので、
    // ドラッグ方向へリングが付いてくるようデルタ符号を反転する
    if (tool === 'rotate') return { field: 'r', axis, delta: perp * 0.5 * (axis === 1 ? 1 : -1) };
    if (tool === 'scale') return { field: 's', axis, delta: along * 0.01 };
    const units = along / Math.max(0.001, pixelsPerUnit || 1);
    const vector = [0, 0, 0]; vector[axis] = units;
    return { field: 't', axis, delta: units, vector };
  }
  function selectedRootBoneNames(names, geo) {
    const byName = {}; geo.bones.forEach(b => { byName[b.name] = b; });
    const selected = new Set(names);
    return names.filter(name => {
      let cur = byName[name], seen = new Set();
      while (cur && cur.parent && !seen.has(cur.parent)) {
        if (selected.has(cur.parent)) return false;
        seen.add(cur.parent); cur = byName[cur.parent];
      }
      return true;
    });
  }
  // ワールド空間の移動量を各ボーンの親空間へ変換して足す。
  // 親子を同時選択した場合は親だけ動かし、子は追従させる（二重移動防止）。
  function applyBoneWorldDelta(names, vector) {
    return withBoneHistory(() => {
      const ctx = computeBoneWorldMatrices();
      const roots = selectedRootBoneNames(names, ctx.geo);
      let changed = 0;
      for (const name of roots) {
        const bone = ctx.byName[name];
        if (!bone) continue;
        const parentWorld = bone.parent && ctx.world[bone.parent]
          ? ctx.world[bone.parent] : M.ident();
        const local = inverseLinearVector(parentWorld, vector);
        const e = getBoneEdit(name, true), [lo, hi] = BONE_LIMITS.t;
        for (let i = 0; i < 3; i++) {
          const v = Math.max(lo, Math.min(hi, e.t[i] + local[i]));
          if (v !== e.t[i]) { e.t[i] = v; changed++; }
        }
      }
      return changed;
    });
  }
  function applyEditorGizmoDrag(hit, dx, dy) {
    if (!hit || !S.selectedBones.length) return 0;
    const d = gizmoDragDelta(S.editorTool, hit.axis, dx, dy,
      hit.axisDef.dir, hit.axisDef.pixelsPerUnit);
    if (d.field === 't') return applyBoneWorldDelta(S.selectedBones, d.vector);
    // 回転・拡縮も親子同時選択では親だけへ適用して二重化を避ける
    const roots = selectedRootBoneNames(S.selectedBones, currentGeo());
    return applyBoneDelta(roots, d.field, d.axis, d.delta);
  }
  function pointInTriangle(px, py, a, b, c) {
    const den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    if (!den) return null;
    const u = ((b.y - c.y) * (px - c.x) + (c.x - b.x) * (py - c.y)) / den;
    const v = ((c.y - a.y) * (px - c.x) + (a.x - c.x) * (py - c.y)) / den;
    const w = 1 - u - v;
    return (u >= -0.001 && v >= -0.001 && w >= -0.001)
      ? u * a.z + v * b.z + w * c.z : null;
  }
  // ビューポートクリックでボーン選択（投影したcube面への当たり判定）
  function pickBoneAt(x, y, size) {
    if (!editorView) return null;
    const ctx = computeBoneWorldMatrices();
    let best = null;
    for (const bone of ctx.geo.bones) {
      if (ctx.hidden.has(bone.name)) continue;
      for (const cube of bone.cubes || []) {
        const m = cubeWorldMatrix(bone, cube, ctx.world);
        const pts = cubeCorners(cube).map(pt =>
          projectEditorPoint(transformPoint(m, pt), size || 512));
        if (pts.some(pt => !pt)) continue;
        for (const face of CUBE_FACES) {
          const [a, b, c, d] = face.map(i => pts[i]);
          const z = pointInTriangle(x, y, a, b, c) ?? pointInTriangle(x, y, a, c, d);
          if (z !== null && (!best || z < best.z)) best = { name: bone.name, z };
        }
      }
    }
    return best ? best.name : null;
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
    const { world, hidden } = computeBoneWorldMatrices(geo);
    // 正面(north=-z)をカメラ側へ: z反転（xはそのまま=左腕が画面右）
    const base = M.mul(off, [1,0,0,0, 0,1,0,0, 0,0,-1,0, 0,0,0,1]);
    for (const item of geoBuffers) {
      if (hidden.has(item.bone.name)) continue; // 上級モードの非表示（子孫含む）
      const model = M.mul(base, M.mul(world[item.bone.name],
        item.cube.rotation ? pivotMat(cubePivot(item.cube), item.cube.rotation) : M.ident()));
      const bind = (buf, attr, size) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        const loc = gl.getAttribLocation(glProg, attr);
        gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); };
      bind(item.pos, 'aPos', 3); bind(item.uv, 'aUV', 2); bind(item.norm, 'aNorm', 3);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, item.idx);
      gl.uniformMatrix4fv(gl.getUniformLocation(glProg, 'uModel'), false, model);
      gl.uniformMatrix4fv(gl.getUniformLocation(glProg, 'uMVP'), false, M.mul(vp, model));
      gl.uniform3fv(gl.getUniformLocation(glProg, 'uCam'), cam);
      if (S.backfaceCulling) {
        // frontFaceはbaseのz反転分だけ補正して固定する。
        // マイナス拡縮の行列式で合わせ直すと裏表反転が打ち消されてしまう。
        // 固定すればマイナス拡縮+カリングONで裏面だけが残り、
        // 裏返し（アウトライン風）の見た目になる。カリングOFFは通常描画。
        gl.frontFace(gl.CW);
      }
      gl.drawElements(gl.TRIANGLES, item.count, gl.UNSIGNED_SHORT, 0);
    }
  }

  /* ---------- カメラ（編集 / 撮影） ----------
     編集カメラ: 上級モードでボーンを触るための作業用視点。
     撮影カメラ: PNG書き出しに使う視点（FOV・パン含む）。簡易モードもこちら。
     pan は注視点のワールドオフセット。ドラッグ方向へ画が付いてくる向きに動かす。 */
  function defaultCam() { return { yaw: 0, pitch: 0, dist: 46, fov: 42, pan: [0, 0, 0] }; }
  // 回転範囲: pitchは真上/真下ギリギリ（±約89°）まで、yawは無制限（±180°へ折り返して保持）
  const CAM_PITCH_MAX = Math.PI / 2 - 0.01;
  const clampCamPitch = (pitch) => Math.max(-CAM_PITCH_MAX, Math.min(CAM_PITCH_MAX, pitch));
  const wrapCamYaw = (yaw) => Math.atan2(Math.sin(yaw), Math.cos(yaw));
  function sanitizeCam(c) {
    const d = defaultCam();
    if (!c || typeof c !== 'object') return d;
    const num = (v, fb, lo, hi) => Number.isFinite(+v) ? Math.max(lo, Math.min(hi, +v)) : fb;
    return {
      yaw: Number.isFinite(+c.yaw) ? wrapCamYaw(+c.yaw) : 0,
      pitch: clampCamPitch(num(c.pitch, 0, -CAM_PITCH_MAX, CAM_PITCH_MAX)),
      dist: num(c.dist, 46, 8, 160),
      fov: num(c.fov, 42, 10, 100),
      pan: [0, 1, 2].map(i => num(Array.isArray(c.pan) ? c.pan[i] : 0, 0, -80, 80)),
    };
  }
  function activeCam() {
    return (S.uiMode === 'advanced' && S.camView === 'editor') ? S.editorCam : S.shotCam;
  }
  // 描画に使うカメラ解決。書き出しは常に撮影カメラ。
  // 編集表示では構図（拡大/横縦位置）を外し、作業しやすい素の視点にする。
  function resolveRenderCam(forExport) {
    const isEditor = !forExport && S.uiMode === 'advanced' && S.camView === 'editor';
    const cam = isEditor ? S.editorCam : S.shotCam;
    return { cam, isEditor,
      dist: isEditor ? cam.dist : cam.dist / S.scale,
      offX: isEditor ? 0 : S.offX, offY: isEditor ? 0 : S.offY };
  }
  function cameraBasis(cam) {
    const dir = [Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch),
      Math.cos(cam.yaw) * Math.cos(cam.pitch)];
    const fwd = norm3([-dir[0], -dir[1], -dir[2]]);
    const right = norm3(cross3(fwd, [0, 1, 0]));
    const up = cross3(right, fwd);
    return { dir, fwd, right, up };
  }
  // 画面pxドラッグ分だけ注視点を平行移動（パン）。distは実効距離（拡大込み）。
  function panCamera(cam, dx, dy, viewportPx, effDist) {
    const dist = effDist || cam.dist;
    const wpp = 2 * dist * Math.tan(cam.fov * Math.PI / 360) / Math.max(1, viewportPx);
    const { right, up } = cameraBasis(cam);
    for (let i = 0; i < 3; i++) {
      cam.pan[i] = Math.max(-80, Math.min(80,
        cam.pan[i] + (-right[i] * dx + up[i] * dy) * wpp));
    }
    return cam.pan;
  }
  function render3D(canvas, size, timeMs, opts) {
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
    if (S.backfaceCulling) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }
    else gl.disable(gl.CULL_FACE);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const targetY = S.crop === 'face' ? 24 : S.crop === 'upper' ? 19 : 14;
    const rc = resolveRenderCam(!!(opts && opts.forExport));
    const dist = rc.dist;
    const target = [rc.cam.pan[0], targetY + rc.cam.pan[1], rc.cam.pan[2]];
    const { dir, fwd, right, up } = cameraBasis(rc.cam);
    const cam = [target[0] + dir[0] * dist, target[1] + dir[1] * dist,
      target[2] + dir[2] * dist];
    const view = [right[0], up[0], -fwd[0], 0, right[1], up[1], -fwd[1], 0,
      right[2], up[2], -fwd[2], 0,
      -dot3(right, cam), -dot3(up, cam), dot3(fwd, cam), 1];
    const vp = M.mul(M.persp(rc.cam.fov, 1, 0.1, 400), view);
    // 画面オフセット（構図。編集カメラ表示では外す）
    const off = M.trans(rc.offX / 8, -rc.offY / 8, 0);
    // 上級モードのオーバーレイ投影用（書き出し画像には含めない）。
    // 撮影カメラ表示/書き出しではギズモ投影を持たない。
    editorView = rc.isEditor ? { vp, off,
      base: M.mul(off, [1,0,0,0, 0,1,0,0, 0,0,-1,0, 0,0,0,1]),
      right, up, fwd, cam, size, targetY, target,
      // 注視点（編集カメラの回転ピボット）。表示空間→モデル空間はz反転
      pivotModel: [target[0], target[1], -target[2]] } : null;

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
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.frontFace(gl.CCW);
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
    // GB（グリーンバック）時は3D側の背景も透明にし、compositePostで純色を敷く
    gl.uniform1f(u('uBgMode'), (S.greenBack || S.bgType === 'transparent') ? 2 : S.bgType === 'solid' ? 1 : 0);
    gl.uniform1f(u('uParticles'), S.particles ? 1 : 0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.deleteBuffer(quad);
  }
  const norm3 = (v) => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const cross3 = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const dot3 = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];

  /* 上級モードのビューポートオーバーレイ。canvasPost の上へ描くだけなので
     PNG書き出し・GB・フレーム・カスタムシェーダーには一切入らない。 */
  function drawEditorOverlay() {
    if (!canvasOverlay) return;
    const size = canvasOverlay.width;
    const ctx = canvasOverlay.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    // カメラ移動の状態バッジ。書き出しには入らない
    const drawPanBadge = () => {
      if ((!panTool && !spaceHeld) || S.mode !== '3d') return;
      ctx.save();
      ctx.font = 'bold 13px sans-serif';
      const label = spaceHeld ? '✋ カメラ移動中（Spaceを離すと終了）'
        : '✋ カメラ移動ツール（Escで解除）';
      const w = ctx.measureText(label).width + 20;
      ctx.fillStyle = 'rgba(2,132,199,.88)';
      if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(10, 10, w, 28, 14); ctx.fill(); }
      else ctx.fillRect(10, 10, w, 28);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, 20, 29);
      ctx.restore();
    };
    if (S.uiMode !== 'advanced' || S.mode !== '3d') { drawPanBadge(); return; }
    if (S.camView === 'shot') {
      // 撮影カメラ表示: 構図ガイドだけ（書き出しには入らない）
      if (!S.shotGuides) { drawPanBadge(); return; }
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1;
      ctx.setLineDash([6, 6]);
      for (const f of [1 / 3, 2 / 3]) {
        ctx.beginPath(); ctx.moveTo(size * f, 0); ctx.lineTo(size * f, size); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, size * f); ctx.lineTo(size, size * f); ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(125,211,252,.8)';
      ctx.strokeRect(size * 0.05, size * 0.05, size * 0.9, size * 0.9);
      ctx.beginPath();
      ctx.moveTo(size / 2 - 14, size / 2); ctx.lineTo(size / 2 + 14, size / 2);
      ctx.moveTo(size / 2, size / 2 - 14); ctx.lineTo(size / 2, size / 2 + 14);
      ctx.stroke();
      ctx.font = 'bold 13px sans-serif'; ctx.fillStyle = '#bae6fd';
      ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 3;
      ctx.strokeText('撮影カメラ', 12, 22); ctx.fillText('撮影カメラ', 12, 22);
      ctx.restore();
      drawPanBadge();
      return;
    }
    if (!editorView) return;
    const line = (a, b, color, width, alpha) => {
      if (!a || !b) return;
      ctx.save();
      ctx.globalAlpha = alpha === undefined ? 1 : alpha;
      ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = width + 2;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.restore();
    };
    // 床グリッド（y=0、4px間隔、X/Z軸は色付き）
    if (S.editorGrid) {
      for (let i = -24; i <= 24; i += 4) {
        const major = i === 0;
        line(projectEditorPoint([i, 0, -24], size), projectEditorPoint([i, 0, 24], size),
          major ? '#3b82f6' : '#ffffff', major ? 1.6 : 1, major ? 0.85 : 0.28);
        line(projectEditorPoint([-24, 0, i], size), projectEditorPoint([24, 0, i], size),
          major ? '#f43f5e' : '#ffffff', major ? 1.6 : 1, major ? 0.85 : 0.28);
      }
    }
    const gizmo = editorGizmo(size);
    // 選択ボーンのワイヤーフレーム枠 + pivot
    if (gizmo) {
      for (const item of gizmo.selection.bones) {
        for (const corners of item.cubes) {
          const pts = corners.map(pt => projectEditorPoint(pt, size));
          for (const [a, b] of CUBE_EDGES) {
            line(pts[a], pts[b], item.hidden ? '#94a3b8' : '#facc15', 1.8, 0.95);
          }
        }
        const pivot = projectEditorPoint(item.pivot, size);
        if (pivot) {
          ctx.save();
          ctx.fillStyle = '#facc15'; ctx.strokeStyle = 'rgba(0,0,0,.65)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(pivot.x, pivot.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.restore();
        }
      }
      // ギズモ: 移動=矢印 / 回転=リング / 拡縮=四角ハンドル
      for (const axisDef of gizmo.axes) {
        if (S.editorTool === 'rotate') {
          const pts = editorRingPoints(gizmo, axisDef);
          for (let i = 0; i + 1 < pts.length; i++) line(pts[i], pts[i + 1], axisDef.color, 2.4, 0.95);
          const labelPt = pts[Math.floor(pts.length / 8)];
          if (labelPt) {
            ctx.save(); ctx.font = 'bold 13px sans-serif'; ctx.fillStyle = axisDef.color;
            ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 3;
            ctx.strokeText(axisDef.name, labelPt.x + 4, labelPt.y - 4);
            ctx.fillText(axisDef.name, labelPt.x + 4, labelPt.y - 4); ctx.restore();
          }
        } else {
          line(gizmo.origin, axisDef.end, axisDef.color, 3, 1);
          ctx.save(); ctx.fillStyle = axisDef.color; ctx.strokeStyle = 'rgba(0,0,0,.65)';
          ctx.lineWidth = 1.2;
          if (S.editorTool === 'scale') {
            ctx.fillRect(axisDef.end.x - 6, axisDef.end.y - 6, 12, 12);
            ctx.strokeRect(axisDef.end.x - 6, axisDef.end.y - 6, 12, 12);
          } else {
            const [dx, dy] = axisDef.dir, px = -dy, py = dx;
            ctx.beginPath();
            ctx.moveTo(axisDef.end.x + dx * 10, axisDef.end.y + dy * 10);
            ctx.lineTo(axisDef.end.x + px * 6, axisDef.end.y + py * 6);
            ctx.lineTo(axisDef.end.x - px * 6, axisDef.end.y - py * 6);
            ctx.closePath(); ctx.fill(); ctx.stroke();
          }
          ctx.font = 'bold 13px sans-serif';
          ctx.strokeText(axisDef.name, axisDef.end.x + 8, axisDef.end.y - 6);
          ctx.fillText(axisDef.name, axisDef.end.x + 8, axisDef.end.y - 6);
          ctx.restore();
        }
      }
      ctx.save();
      ctx.fillStyle = '#ffffff'; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(gizmo.origin.x, gizmo.origin.y, 4.5, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke(); ctx.restore();
    }
    // 編集カメラのピボット（回転中心＝注視点）。パンでモデルから離れた位置も分かるよう常時表示
    const camPivotPt = projectEditorPoint(editorView.pivotModel, size);
    if (camPivotPt) {
      for (const def of EDITOR_AXES) {
        const end3 = editorView.pivotModel.map((v, i) => v + def.vector[i] * 3.5);
        line(camPivotPt, projectEditorPoint(end3, size), def.color, 2, 0.85);
      }
      ctx.save();
      ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2;
      ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 3;
      ctx.beginPath(); ctx.arc(camPivotPt.x, camPivotPt.y, 9, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(camPivotPt.x - 15, camPivotPt.y); ctx.lineTo(camPivotPt.x - 5, camPivotPt.y);
      ctx.moveTo(camPivotPt.x + 5, camPivotPt.y); ctx.lineTo(camPivotPt.x + 15, camPivotPt.y);
      ctx.moveTo(camPivotPt.x, camPivotPt.y - 15); ctx.lineTo(camPivotPt.x, camPivotPt.y - 5);
      ctx.moveTo(camPivotPt.x, camPivotPt.y + 5); ctx.lineTo(camPivotPt.x, camPivotPt.y + 15);
      ctx.stroke();
      ctx.fillStyle = '#22d3ee';
      ctx.beginPath(); ctx.arc(camPivotPt.x, camPivotPt.y, 2.5, 0, Math.PI * 2); ctx.fill();
      ctx.font = 'bold 12px sans-serif';
      const pv = editorView.pivotModel;
      const label = `カメラピボット (${pv[0].toFixed(1)}, ${pv[1].toFixed(1)}, ${pv[2].toFixed(1)})`;
      ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.lineWidth = 3;
      ctx.strokeText(label, camPivotPt.x + 14, camPivotPt.y - 12);
      ctx.fillStyle = '#a5f3fc';
      ctx.fillText(label, camPivotPt.x + 14, camPivotPt.y - 12);
      ctx.restore();
    }
    drawPanBadge();
    // 右上の軸コンパス（カメラ向き表示）
    const center = { x: size - 56, y: 56 }, radius = 34;
    ctx.save();
    ctx.fillStyle = 'rgba(15,23,42,.55)'; ctx.strokeStyle = 'rgba(255,255,255,.35)';
    ctx.beginPath(); ctx.arc(center.x, center.y, radius + 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    const compass = EDITOR_AXES.map(def => {
      // モデル空間→表示空間はbaseでz反転しているので、コンパスも同じ向きに合わせる
      const v = [def.vector[0], def.vector[1], -def.vector[2]];
      const sx = v[0] * editorView.right[0] + v[1] * editorView.right[1] + v[2] * editorView.right[2];
      const sy = -(v[0] * editorView.up[0] + v[1] * editorView.up[1] + v[2] * editorView.up[2]);
      const depth = -(v[0] * editorView.fwd[0] + v[1] * editorView.fwd[1] + v[2] * editorView.fwd[2]);
      const len = Math.hypot(sx, sy) || 1;
      return { ...def, depth,
        end: { x: center.x + sx / len * radius * Math.min(1, len),
               y: center.y + sy / len * radius * Math.min(1, len) } };
    }).sort((a, b) => a.depth - b.depth);
    for (const axisDef of compass) {
      line(center, axisDef.end, axisDef.color, 2.4, axisDef.depth < 0 ? 0.45 : 1);
      ctx.font = 'bold 12px sans-serif'; ctx.fillStyle = axisDef.color;
      ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.lineWidth = 3;
      ctx.strokeText(axisDef.name, axisDef.end.x - 4, axisDef.end.y + 4);
      ctx.fillText(axisDef.name, axisDef.end.x - 4, axisDef.end.y + 4);
    }
    ctx.restore();
  }

  /* ---------- カスタムシェーダー（ポストプロセス） ----------
     ユーザーの fragment shader を別WebGLキャンバスで実行し、
     compositePost の前段（GBグリーンバック/ゲームボーイ風/フレームより前）に挟む。2D/3D/書き出し共通。
     使える uniform: uTex(sampler2D) / uTime(秒) / uResolution(vec2)、varying vUV。 */
  const SHADER_HEAD = 'precision mediump float;\nuniform sampler2D uTex;\n' +
    'uniform float uTime;\nuniform vec2 uResolution;\nvarying vec2 vUV;\n';
  const SHADER_PRESETS = {
    none: '',
    invert: SHADER_HEAD +
      'void main(){ vec4 c = texture2D(uTex, vUV);' +
      ' gl_FragColor = vec4(mix(c.rgb, 1.0 - c.rgb, c.a), c.a); }\n',
    wave: SHADER_HEAD +
      'void main(){ vec2 uv = vUV;' +
      ' uv.x += sin(uv.y * 40.0 + uTime * 3.0) * 0.01;' +
      ' gl_FragColor = texture2D(uTex, uv); }\n',
    pixelate: SHADER_HEAD +
      'void main(){ float n = 96.0;' +
      ' vec2 uv = (floor(vUV * n) + 0.5) / n;' +
      ' gl_FragColor = texture2D(uTex, uv); }\n',
    hue: SHADER_HEAD +
      'void main(){ vec4 c = texture2D(uTex, vUV); float a = uTime * 0.8;' +
      ' mat3 m = mat3(0.299,0.587,0.114, 0.596,-0.274,-0.322, 0.211,-0.523,0.312);' +
      ' mat3 inv = mat3(1.0,0.956,0.619, 1.0,-0.272,-0.647, 1.0,-1.106,1.703);' +
      ' vec3 yiq = m * c.rgb; float cs = cos(a), sn = sin(a);' +
      ' yiq.yz = mat2(cs,-sn,sn,cs) * yiq.yz;' +
      ' gl_FragColor = vec4(inv * yiq, c.a); }\n',
    custom: SHADER_HEAD +
      '// uTex: 元画像 / uTime: 秒 / uResolution: px / vUV: 0..1\n' +
      'void main(){\n  vec4 c = texture2D(uTex, vUV);\n  gl_FragColor = c;\n}\n',
  };
  function validateShaderCode(code) {
    if (!code || !String(code).trim()) return 'シェーダーコードが空です';
    if (!/void\s+main\s*\(/.test(code)) return 'void main() がありません';
    if (!/gl_FragColor/.test(code)) return 'gl_FragColor への代入がありません';
    return '';
  }
  // ctx はテスト用に差し替え可能。成功 {prog} / 失敗 {error: ログ文字列}
  function compileShaderProgram(ctx, code) {
    const vErr = validateShaderCode(code);
    if (vErr) return { error: vErr };
    const mk = (type, src) => {
      const sh = ctx.createShader(type);
      ctx.shaderSource(sh, src); ctx.compileShader(sh);
      if (!ctx.getShaderParameter(sh, ctx.COMPILE_STATUS)) {
        const log = ctx.getShaderInfoLog(sh) || 'compile error';
        if (ctx.deleteShader) ctx.deleteShader(sh);
        return { error: log };
      }
      return { sh };
    };
    const vs = mk(ctx.VERTEX_SHADER, POST_VS);
    if (vs.error) return vs;
    const fs = mk(ctx.FRAGMENT_SHADER, code);
    if (fs.error) return fs;
    const prog = ctx.createProgram();
    ctx.attachShader(prog, vs.sh); ctx.attachShader(prog, fs.sh);
    ctx.linkProgram(prog);
    if (ctx.getProgramParameter && !ctx.getProgramParameter(prog, ctx.LINK_STATUS)) {
      return { error: (ctx.getProgramInfoLog && ctx.getProgramInfoLog(prog)) || 'link error' };
    }
    return { prog };
  }
  let shaderCanvas = null, shaderGL = null, shaderProg = null, shaderProgCode = '';
  function ensureShaderGL() {
    if (shaderGL) return true;
    shaderCanvas = document.createElement('canvas');
    shaderGL = shaderCanvas.getContext('webgl',
      { preserveDrawingBuffer: true, alpha: true, premultipliedAlpha: false, antialias: false });
    return !!shaderGL;
  }
  // 適用ボタン/プリセット選択時の即時コンパイル確認。エラーは表示して旧プログラム維持。
  function tryCompileShader(code) {
    if (!ensureShaderGL()) { S.shaderError = 'WebGLが使えない環境でした'; syncShaderError(); return false; }
    const r = compileShaderProgram(shaderGL, code);
    if (r.error) { S.shaderError = r.error; syncShaderError(); return false; }
    if (shaderProg) shaderGL.deleteProgram(shaderProg);
    shaderProg = r.prog; shaderProgCode = code; S.shaderError = '';
    syncShaderError();
    return true;
  }
  function applyCustomShader(src, size) {
    if (!S.shaderOn || !S.shaderCode) return null;
    if (shaderProgCode !== S.shaderCode && !tryCompileShader(S.shaderCode)) return null;
    const g = shaderGL;
    shaderCanvas.width = size; shaderCanvas.height = size;
    g.viewport(0, 0, size, size);
    g.useProgram(shaderProg);
    const tex = g.createTexture();
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, tex);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, src);
    const quad = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, quad);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), g.STATIC_DRAW);
    const loc = g.getAttribLocation(shaderProg, 'aPos');
    if (loc >= 0) { g.enableVertexAttribArray(loc); g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0); }
    const u = (n) => g.getUniformLocation(shaderProg, n);
    if (u('uTex')) g.uniform1i(u('uTex'), 0);
    if (u('uTime')) g.uniform1f(u('uTime'), performance.now() / 1000);
    if (u('uResolution')) g.uniform2f(u('uResolution'), size, size);
    g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
    g.deleteTexture(tex); g.deleteBuffer(quad);
    return shaderCanvas;
  }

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
#pfp-panel select,#pfp-panel input[type=text]{background:var(--pfp-input-bg);border:1px solid var(--pfp-input-border);color:var(--pfp-input-text);}
#pfp-panel .pfp-simple-wrap{display:flex;flex-wrap:wrap;gap:16px;justify-content:center;align-items:flex-start;max-width:1060px;margin:0 auto;}
#pfp-panel .pfp-simple-left{display:flex;flex-direction:column;gap:10px;align-items:center;}
#pfp-panel .pfp-settings-column{display:flex;flex-direction:column;gap:12px;width:min(360px,92vw);}
#pfp-panel .pfp-stage{position:relative;width:min(480px,92vw);aspect-ratio:1;border-radius:18px;overflow:hidden;border:1px solid var(--pfp-stage-border);background:repeating-conic-gradient(var(--pfp-checker-a) 0% 25%,var(--pfp-checker-b) 0% 50%) 0 0/24px 24px;touch-action:none;cursor:grab;}
#pfp-panel .pfp-editor{display:none;box-sizing:border-box;flex-direction:column;width:min(1320px,98vw);margin:0 auto;border:1px solid var(--pfp-section-border);border-radius:16px;overflow:hidden;background:var(--pfp-section-bg);box-shadow:0 18px 50px rgba(0,0,0,.22);}
#pfp-panel .pfp-editor-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 10px;border-bottom:1px solid var(--pfp-section-border);background:var(--pfp-section-bg);}
#pfp-panel .pfp-editor-toolbar-modes{display:flex;align-items:center;gap:12px;flex-wrap:wrap;}
#pfp-panel .pfp-editor-tools{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:auto;}
#pfp-panel .pfp-tool-btn[aria-pressed="true"]{background:var(--pfp-sky-bg);color:var(--pfp-sky-text);border-color:var(--pfp-sky-border);}
#pfp-panel .pfp-editor-main{display:grid;grid-template-columns:248px minmax(0,1fr) 312px;height:min(820px,calc(100vh - 150px));min-height:560px;align-items:stretch;}
#pfp-panel .pfp-editor-panel{padding:10px;display:flex;flex-direction:column;gap:8px;min-width:0;min-height:0;}
#pfp-panel .pfp-outliner{border-right:1px solid var(--pfp-section-border);}
#pfp-panel .pfp-properties{border-left:1px solid var(--pfp-section-border);overflow-y:auto;}
#pfp-panel .pfp-panel-title{font-size:12px;font-weight:800;letter-spacing:.04em;color:var(--pfp-heading);border-bottom:1px solid var(--pfp-heading-border);padding-bottom:6px;}
#pfp-panel .pfp-editor-viewport{display:flex;align-items:center;justify-content:center;padding:14px;min-width:0;background:radial-gradient(circle at 50% 42%,rgba(125,211,252,.14),transparent 58%);}
#pfp-panel .pfp-editor-viewport .pfp-stage{width:min(760px,100%,calc(100vh - 225px));min-width:min(300px,92vw);border-radius:10px;box-shadow:0 12px 36px rgba(0,0,0,.28);}
#pfp-panel .pfp-bone-list{flex:1;min-height:240px;overflow-y:auto;border:1px solid var(--pfp-section-border);border-radius:10px;padding:4px;display:flex;flex-direction:column;gap:1px;background:rgba(0,0,0,.08);}
body.light-theme #pfp-panel .pfp-bone-list{background:rgba(255,255,255,.45);}
#pfp-panel .pfp-transform-group{border:1px solid var(--pfp-section-border);border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;}
#pfp-panel .pfp-transform-title{font-size:11px;font-weight:800;color:var(--pfp-heading);}
#pfp-panel .pfp-editor-status{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:7px 12px;border-top:1px solid var(--pfp-section-border);font-size:11px;color:var(--pfp-hint);background:var(--pfp-section-bg);}
#pfp-panel .pfp-editor-status .pfp-status{text-align:left!important;min-height:0!important;}
#pfp-panel .pfp-editor-status-info{margin-left:auto;font-variant-numeric:tabular-nums;}
#pfp-panel .pfp-editor-settings{padding:12px;border-top:1px solid var(--pfp-section-border);display:flex;flex-direction:column;gap:10px;}
#pfp-panel .pfp-editor-settings .pfp-settings-column{width:auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));align-items:start;}
@media (max-width:1020px){#pfp-panel .pfp-editor-main{grid-template-columns:220px minmax(0,1fr);height:auto;}#pfp-panel .pfp-properties{grid-column:1/-1;border-left:0;border-top:1px solid var(--pfp-section-border);max-height:70vh;}#pfp-panel .pfp-editor-viewport .pfp-stage{width:min(680px,100%);}}
@media (max-width:680px){#pfp-panel .pfp-editor-main{grid-template-columns:minmax(0,1fr);min-height:0;}#pfp-panel .pfp-editor-viewport{order:-1;padding:8px;}#pfp-panel .pfp-outliner{border-right:0;border-top:1px solid var(--pfp-section-border);}#pfp-panel .pfp-bone-list{min-height:180px;max-height:260px;}#pfp-panel .pfp-editor-tools{margin-left:0;}}`;
    document.head.appendChild(st);
  }
  let modelBtns = {}, geoFileRow = null, geoNameEl = null;
  function setModel(m) {
    S.model = m;
    S.slim = m === 'alex';
    syncModel();
    rebuildBoneList(); // 上級モードのボーン一覧を新しいgeoに合わせる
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
      S.uploadedGeoJson = json; // .pfppへそのまま入れる（自動保存はしない）
      setModel('upload');
      setStatus(`モデル: ${parsed.name}（${parsed.bones.length} bone / ${parsed.cubeCount} cube）`);
    }).catch(() => setStatus('geo.jsonを読み込めませんでした'));
  }
  /* ---------- 上級モードUI ---------- */
  let uiModeBtns = {}, advSecEl = null, shaderSecEl = null;
  let editorShellEl = null, editorViewportEl = null, editorToolbarModesEl = null;
  let editorStatusSlotEl = null, editorSettingsSlotEl = null, editorStatusInfoEl = null;
  let outlinerPanelEl = null, propertiesPanelEl = null, editorToolBtns = {}, editorGridBtn = null;
  let camViewBtns = {}, shotCamSyncers = [], panToolBtn = null, cullingBtn = null;
  let panTool = false; // ボタンでトグルするカメラ移動ツール（ドラッグ用）
  let spaceHeld = false; // Space押下中はクリックなし・マウス移動だけでパン
  let simpleWrapEl = null, simpleLeftEl = null, settingsColumnEl = null;
  let uiRowEl = null, modeRowEl = null, stageEl = null;
  let boneListEl = null, boneSelInfoEl = null, boneVisCb = null, boneEditorRows = [], lastBoneIdx = -1;
  let shaderTextEl = null, shaderErrEl = null, shaderPresetSel = null;
  function syncShaderError() {
    if (!shaderErrEl) return;
    shaderErrEl.textContent = S.shaderError ? ('⚠ ' + S.shaderError) : '';
    shaderErrEl.style.display = S.shaderError ? 'block' : 'none';
  }
  function syncShaderUI() {
    if (shaderPresetSel) shaderPresetSel.value = S.shaderPreset;
    if (shaderTextEl) shaderTextEl.value = S.shaderCode || SHADER_PRESETS.custom;
    syncShaderError();
  }
  function setUiMode(m) {
    S.uiMode = m;
    if (m === 'advanced' && S.mode !== '3d') { S.mode = '3d'; syncMode(); } // ボーン編集は3Dで
    syncUiMode();
    requestRender();
  }
  function setPanTool(on) {
    panTool = !!on;
    if (stageEl) stageEl.style.cursor = panTool ? 'grab'
      : S.uiMode === 'advanced' ? 'default' : 'grab';
    syncEditorChrome();
    requestRender();
  }
  function setEditorTool(tool) {
    if (!['move', 'rotate', 'scale'].includes(tool)) return;
    panTool = false; // 他のツールへ切り替えたらカメラ移動ツールは解除
    S.editorTool = tool;
    
    syncEditorChrome();
    requestRender();
  }
  function syncEditorChrome() {
    for (const [tool, b] of Object.entries(editorToolBtns)) {
      b.setAttribute('aria-pressed', S.editorTool === tool ? 'true' : 'false');
    }
    if (editorGridBtn) editorGridBtn.setAttribute('aria-pressed', S.editorGrid ? 'true' : 'false');
    if (cullingBtn) cullingBtn.setAttribute('aria-pressed', S.backfaceCulling ? 'true' : 'false');
    if (panToolBtn) panToolBtn.setAttribute('aria-pressed', panTool ? 'true' : 'false');
    for (const [view, b] of Object.entries(camViewBtns)) {
      b.setAttribute('aria-pressed', S.camView === view ? 'true' : 'false');
    }
    if (editorStatusInfoEl) {
      const toolLabel = panTool ? 'カメラ移動 (Space)'
        : { move: '移動 (G)', rotate: '回転 (R)', scale: '拡縮 (S)' }[S.editorTool];
      const sel = S.selectedBones.length ? S.selectedBones.join(', ') : '未選択';
      const cam = activeCam();
      const camLabel = S.camView === 'editor' ? '編集カメラ' : '撮影カメラ';
      const text = `${currentGeo().name} / ${toolLabel} / 選択: ${sel}` +
        ` / ${camLabel} yaw ${(wrapCamYaw(cam.yaw) * 180 / Math.PI).toFixed(0)}°` +
        ` pitch ${(cam.pitch * 180 / Math.PI).toFixed(0)}° FOV ${cam.fov.toFixed(0)}°`;
      if (editorStatusInfoEl.textContent !== text) editorStatusInfoEl.textContent = text;
    }
  }
  function syncUiMode() {
    for (const [m, b] of Object.entries(uiModeBtns)) {
      b.className = btnCls + ' ' + (S.uiMode === m ? 'pfp-on-sky' : 'pfp-btn');
    }
    if (shaderSecEl) shaderSecEl.style.display = S.uiMode === 'advanced' ? 'flex' : 'none';
    if (!editorShellEl || !simpleWrapEl) { syncEditorChrome(); return; }
    if (S.uiMode === 'advanced') {
      // Blockbench風: 左アウトライナー / 中央ビューポート / 右プロパティ。
      // stage・設定列は同じDOMノードを移すのでWebGLや入力状態はそのまま。
      simpleWrapEl.style.display = 'none';
      editorShellEl.style.display = 'flex';
      editorToolbarModesEl.appendChild(uiRowEl);
      editorToolbarModesEl.appendChild(modeRowEl);
      editorViewportEl.appendChild(stageEl);
      editorStatusSlotEl.appendChild(statusEl);
      editorSettingsSlotEl.appendChild(settingsColumnEl);
    } else {
      // 簡易モードは元のDOM順・レイアウトへ完全に戻す
      editorShellEl.style.display = 'none';
      simpleWrapEl.style.display = 'flex';
      simpleLeftEl.appendChild(uiRowEl);
      simpleLeftEl.appendChild(modeRowEl);
      simpleLeftEl.appendChild(stageEl);
      simpleLeftEl.appendChild(statusEl);
      simpleWrapEl.appendChild(settingsColumnEl);
    }
    if (stageEl) stageEl.style.cursor = panTool ? 'grab'
      : S.uiMode === 'advanced' ? 'default' : 'grab';
    syncEditorChrome();
  }
  function boneDepth(geo, bone) {
    const byName = {}; geo.bones.forEach(b => { byName[b.name] = b; });
    let d = 0, cur = bone;
    while (cur && cur.parent && byName[cur.parent] && d < 20) { d++; cur = byName[cur.parent]; }
    return d;
  }
  function rebuildBoneList() {
    if (!boneListEl) return;
    const geo = currentGeo();
    const names = geo.bones.map(b => b.name);
    S.selectedBones = S.selectedBones.filter(n => names.includes(n));
    if (!S.selectedBones.length && geo.bones.length) {
      const pref = geo.bones.find(b => b.name === 'head') ||
        geo.bones.find(b => b.cubes && b.cubes.length) || geo.bones[0];
      S.selectedBones = [pref.name];
    }
    boneListEl.innerHTML = '';
    geo.bones.forEach((bone, idx) => {
      const row = el(`<div style="display:flex;align-items:center;gap:6px;padding:2px 6px;border-radius:8px;font-size:12px;color:var(--pfp-label);cursor:pointer;margin-left:${boneDepth(geo, bone) * 14}px;">
        <input type="checkbox" style="accent-color:#22c55e;flex:none;">
        <span class="pfp-bone-name" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>
        <span class="pfp-bone-dot" style="color:#e879f9;font-size:9px;flex:none;"></span>
        <button type="button" class="pfp-bone-eye" style="flex:none;font-size:10px;padding:1px 7px;border-radius:999px;background:var(--pfp-btn-bg);color:var(--pfp-btn-text);border:1px solid var(--pfp-btn-border);cursor:pointer;"></button></div>`);
      row.dataset.bone = bone.name;
      row.querySelector('.pfp-bone-name').textContent =
        bone.name + ((bone.cubes && bone.cubes.length) ? '' : '（空）');
      const cb = row.querySelector('input[type=checkbox]');
      cb.addEventListener('change', () => {
        if (cb.checked) { if (!S.selectedBones.includes(bone.name)) S.selectedBones.push(bone.name); }
        else S.selectedBones = S.selectedBones.filter(n => n !== bone.name);
        lastBoneIdx = idx; syncBoneEditor();
      });
      row.addEventListener('click', (e) => {
        if (e.target === cb || e.target.closest('.pfp-bone-eye')) return;
        if (e.shiftKey && lastBoneIdx >= 0) {
          const [a, b] = [Math.min(lastBoneIdx, idx), Math.max(lastBoneIdx, idx)];
          S.selectedBones = geo.bones.slice(a, b + 1).map(x => x.name);
        } else if (e.ctrlKey || e.metaKey) {
          S.selectedBones = S.selectedBones.includes(bone.name)
            ? S.selectedBones.filter(n => n !== bone.name)
            : [...S.selectedBones, bone.name];
        } else S.selectedBones = [bone.name];
        lastBoneIdx = idx; syncBoneEditor();
      });
      row.querySelector('.pfp-bone-eye').addEventListener('click', () => {
        const e = getBoneEdit(bone.name, false);
        setBoneVisible([bone.name], !(e ? e.visible : true));
        syncBoneEditor(); requestRender();
      });
      boneListEl.appendChild(row);
    });
    syncBoneEditor();
  }
  function syncBoneEditor(exceptRow) {
    const sel = S.selectedBones;
    if (boneSelInfoEl) {
      boneSelInfoEl.textContent = sel.length
        ? `選択中: ${sel.join(', ')}（${sel.length}）/ モデル: ${currentGeo().name}`
        : 'ボーン未選択（クリック / Ctrl+クリック複数 / Shift+クリック範囲）';
    }
    // 親子同時選択では親（根）だけが編集対象なので、表示値も根基準にする
    const roots = sel.length ? selectedRootBoneNames(sel, currentGeo()) : [];
    const first = roots.length ? (getBoneEdit(roots[0], false) || defaultBoneEdit()) : null;
    for (const row of boneEditorRows) {
      const vals = roots.map(n => (getBoneEdit(n, false) || defaultBoneEdit())[row.field][row.axis]);
      const mixed = vals.some(v => v !== vals[0]);
      if (row !== exceptRow && first) {
        row.range.value = Math.max(parseFloat(row.range.min),
          Math.min(parseFloat(row.range.max), vals[0]));
        row.prev = parseFloat(row.range.value);
      }
      row.num.value = first && !mixed ? String(Math.round(vals[0] * 100) / 100) : '';
      row.num.placeholder = mixed ? '複数' : '';
      row.range.disabled = row.num.disabled = !sel.length;
    }
    if (boneVisCb) {
      const vis = sel.map(n => { const e = getBoneEdit(n, false); return e ? e.visible : true; });
      boneVisCb.checked = vis.length > 0 && vis.every(v => v);
      boneVisCb.indeterminate = vis.some(v => v) && !vis.every(v => v);
      boneVisCb.disabled = !sel.length;
    }
    if (boneListEl) for (const row of boneListEl.children) {
      const n = row.dataset.bone, isSel = sel.includes(n);
      row.style.background = isSel ? 'var(--pfp-section-bg)' : '';
      row.style.outline = isSel ? '1px solid var(--pfp-section-border)' : '';
      const cb = row.querySelector('input[type=checkbox]');
      if (cb) cb.checked = isSel;
      const e = getBoneEdit(n, false);
      row.querySelector('.pfp-bone-dot').textContent = isBoneEdited(e) ? '●' : '';
      const eye = row.querySelector('.pfp-bone-eye');
      eye.textContent = (!e || e.visible) ? '表示' : '非表示';
      eye.style.opacity = (!e || e.visible) ? '1' : '0.5';
    }
    syncEditorChrome();
  }
  function buildAdvancedUI(outliner, properties) {
    // 左: アウトライナー（ボーンツリー）
    outliner.appendChild(el(`<div class="pfp-panel-title">アウトライナー</div>`));
    outliner.appendChild(el(`<div style="font-size:11px;color:var(--pfp-hint);">クリック選択 / Ctrl+クリック複数 / Shift+クリック範囲。ビューポートのモデルをクリックしても選択できます。</div>`));
    boneListEl = el(`<div class="pfp-bone-list"></div>`);
    outliner.appendChild(boneListEl);
    const outBtnRow = el(`<div style="display:flex;gap:6px;flex-wrap:wrap;"></div>`);
    const mkOutBtn = (label, fn) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn">${label}</button>`);
      b.addEventListener('click', fn); outBtnRow.appendChild(b);
    };
    mkOutBtn('全選択', () => { S.selectedBones = currentGeo().bones.map(b => b.name); syncBoneEditor(); requestRender(); });
    mkOutBtn('選択解除', () => { S.selectedBones = []; syncBoneEditor(); requestRender(); });
    outliner.appendChild(outBtnRow);

    // 右: プロパティ（選択情報・表示・トランスフォーム数値）
    properties.appendChild(el(`<div class="pfp-panel-title">プロパティ</div>`));
    boneSelInfoEl = el(`<div style="font-size:11px;color:var(--pfp-label);word-break:break-all;"></div>`);
    properties.appendChild(boneSelInfoEl);
    properties.appendChild(el(`<div style="font-size:11px;color:var(--pfp-hint);">移動・回転・拡縮はスライダー、数値、ビューポートのギズモで編集できます。複数選択時は変化分が全員に足されます（親子同時選択では親だけに適用され子は追従）。Ctrl+Zで元に戻す / Ctrl+Yでやり直し。編集は自動保存されません（.pfppで保存。2D正面には未反映）。</div>`));
    const visRow = el(`<label style="display:flex;gap:6px;align-items:center;font-size:12px;color:var(--pfp-label);">
      <input type="checkbox" checked style="accent-color:#22c55e;"> 表示する（選択中すべて。親を消すと子も消えます）</label>`);
    boneVisCb = visRow.querySelector('input');
    boneVisCb.addEventListener('change', () => {
      setBoneVisible(S.selectedBones, boneVisCb.checked);
      syncBoneEditor(); requestRender();
    });
    properties.appendChild(visRow);
    const resetRow = el(`<div style="display:flex;gap:6px;flex-wrap:wrap;"></div>`);
    const mkResetBtn = (label, fn) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn">${label}</button>`);
      b.addEventListener('click', fn); resetRow.appendChild(b);
    };
    mkResetBtn('選択リセット', () => { resetBones(S.selectedBones); syncBoneEditor(); requestRender(); });
    mkResetBtn('全ボーンリセット', () => {
      resetBones(currentGeo().bones.map(b => b.name)); syncBoneEditor(); requestRender();
    });
    properties.appendChild(resetRow);
    // 移動/回転/拡縮 × XYZ: スライダー + 数値指定（どちらもデルタ方式）
    boneEditorRows = [];
    const FIELDS = [['t', '移動', -20, 20, 0.1], ['r', '回転°', -180, 180, 1], ['s', '拡縮', -3, 3, 0.01]];
    const AXIS_COLORS = ['#f43f5e', '#22c55e', '#3b82f6'];
    for (const [field, label, min, max, step] of FIELDS) {
      const group = el(`<div class="pfp-transform-group"><div class="pfp-transform-title">${label}</div></div>`);
      for (let axis = 0; axis < 3; axis++) {
        const rowEl = el(`<label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--pfp-label);">
          <span style="width:18px;flex:none;font-weight:800;color:${AXIS_COLORS[axis]};">${'XYZ'[axis]}</span>
          <input type="range" min="${min}" max="${max}" step="${step}" style="flex:1;min-width:0;accent-color:${AXIS_COLORS[axis]};">
          <input type="number" step="${step}" ${field === 's' ? 'min="-10" max="10"' : ''} style="width:66px;flex:none;border-radius:8px;padding:3px 6px;font-size:12px;background:var(--pfp-input-bg);border:1px solid var(--pfp-input-border);color:var(--pfp-input-text);"></label>`);
        const range = rowEl.querySelector('input[type=range]');
        const num = rowEl.querySelector('input[type=number]');
        const row = { field, axis, range, num, prev: parseFloat(range.value) };
        // スライダーのドラッグ全体でUndo 1回分にまとめる
        range.addEventListener('pointerdown', beginBoneHistory);
        range.addEventListener('keydown', beginBoneHistory);
        range.addEventListener('change', endBoneHistory);
        range.addEventListener('blur', endBoneHistory);
        range.addEventListener('input', () => {
          const v = parseFloat(range.value);
          const delta = v - row.prev; row.prev = v;
          applyBoneDelta(S.selectedBones, field, axis, delta);
          syncBoneEditor(row); requestRender();
        });
        num.addEventListener('change', () => {
          const v = parseFloat(num.value);
          if (!S.selectedBones.length || Number.isNaN(v)) { syncBoneEditor(); return; }
          const roots = selectedRootBoneNames(S.selectedBones, currentGeo());
          const first = (getBoneEdit(roots[0], false) || defaultBoneEdit())[field][axis];
          applyBoneDelta(S.selectedBones, field, axis, v - first);
          syncBoneEditor(); requestRender();
        });
        boneEditorRows.push(row);
        group.appendChild(rowEl);
      }
      properties.appendChild(group);
    }
  }
  function buildShaderUI(sec) {
    sec.appendChild(el(`<div style="font-size:11px;color:var(--pfp-hint);">fragment shader を2D/3D共通の後処理として実行（GBグリーンバック/ゲームボーイ風/フレームの前段、書き出しにも反映）。uniform: uTex（元画像）/ uTime（秒）/ uResolution（px）、varying vUV（0..1）。</div>`));
    const row = el(`<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
      <select style="border-radius:8px;padding:5px;">
        <option value="none">なし</option><option value="invert">反転</option>
        <option value="wave">波</option><option value="pixelate">ピクセル化</option>
        <option value="hue">色相回転</option><option value="custom">カスタム</option>
      </select>
      <button type="button" class="${btnCls} pfp-on-pink">適用</button>
      <button type="button" class="${btnCls} pfp-btn">無効化</button></div>`);
    shaderPresetSel = row.querySelector('select');
    const [applyBtn, offBtn] = row.querySelectorAll('button');
    shaderTextEl = el(`<textarea rows="9" spellcheck="false" style="width:100%;box-sizing:border-box;border-radius:10px;padding:8px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;line-height:1.5;background:var(--pfp-input-bg);border:1px solid var(--pfp-input-border);color:var(--pfp-input-text);"></textarea>`);
    shaderErrEl = el(`<div style="display:none;font-size:11px;color:#f87171;white-space:pre-wrap;word-break:break-all;"></div>`);
    shaderPresetSel.value = S.shaderPreset;
    shaderTextEl.value = S.shaderCode || SHADER_PRESETS.custom;
    shaderPresetSel.addEventListener('change', () => {
      const v = shaderPresetSel.value;
      S.shaderPreset = v;
      if (v === 'none') { S.shaderOn = false; S.shaderError = ''; syncShaderError(); }
      else {
        if (v !== 'custom' || !S.shaderCode) S.shaderCode = SHADER_PRESETS[v];
        shaderTextEl.value = S.shaderCode;
        S.shaderOn = tryCompileShader(S.shaderCode);
      }
      requestRender();
    });
    applyBtn.addEventListener('click', () => {
      S.shaderCode = shaderTextEl.value;
      S.shaderPreset = 'custom'; shaderPresetSel.value = 'custom';
      S.shaderOn = tryCompileShader(S.shaderCode); // 失敗時はエラー表示+無効（旧描画維持）
      requestRender();
    });
    offBtn.addEventListener('click', () => {
      S.shaderOn = false; S.shaderPreset = 'none'; shaderPresetSel.value = 'none';
      S.shaderError = ''; syncShaderError();
      requestRender();
    });
    sec.appendChild(row); sec.appendChild(shaderTextEl); sec.appendChild(shaderErrEl);
    syncShaderError();
  }
  let canvas2d, canvas3d, canvasPost, canvasOverlay, statusEl, modeBtns = {}, syncers = [], controlSyncers = [];
  function buildUI() {
    const panel = $('pfp-panel');
    panel.innerHTML = '';
    ensureThemeStyle();
    panel.style.background = 'var(--pfp-bg)';
    panel.style.color = 'var(--pfp-text)';
    const wrap = el(`<div class="pfp-simple-wrap"></div>`);
    const left = el(`<div class="pfp-simple-left"></div>`);
    const right = el(`<div class="pfp-settings-column"></div>`);
    simpleWrapEl = wrap; simpleLeftEl = left; settingsColumnEl = right;

    // 簡易/上級 切替
    const uiRow = el(`<div style="display:flex;gap:8px;"></div>`);
    uiRowEl = uiRow;
    [['simple', '簡易モード'], ['advanced', '上級モード']].forEach(([v, label]) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn">${label}</button>`);
      b.addEventListener('click', () => setUiMode(v));
      uiModeBtns[v] = b; uiRow.appendChild(b);
    });
    left.appendChild(uiRow);

    // モード切替
    const modeRow = el(`<div style="display:flex;gap:8px;"></div>`);
    modeRowEl = modeRow;
    const mkMode = (mode, label, activeCls) => {
      const b = el(`<button type="button" class="${btnCls}">${label}</button>`);
      b.addEventListener('click', () => { S.mode = mode; syncMode(); requestRender(); });
      modeBtns[mode] = { b, activeCls };
      modeRow.appendChild(b);
    };
    mkMode('2d', '無駄に使わない (2D)', 'pfp-on-green');
    mkMode('3d', '無駄に使うｗ (3D・シェーダー)', 'pfp-on-pink');
    left.appendChild(modeRow);

    const stage = el(`<div class="pfp-stage"></div>`);
    stageEl = stage;
    canvas2d = el(`<canvas width="1024" height="1024" style="width:100%;height:100%;display:block;"></canvas>`);
    canvas3d = el(`<canvas width="1024" height="1024" style="width:100%;height:100%;display:none;"></canvas>`);
    // pixelated表示だと高解像度で描いてもジャギるので付けない（スキンのドットはNEARESTで保持）
    canvasPost = el(`<canvas width="1024" height="1024" style="position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;"></canvas>`);
    // 上級モード専用オーバーレイ（グリッド/選択枠/ギズモ/コンパス。書き出しには入らない）
    canvasOverlay = el(`<canvas width="512" height="512" style="position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;"></canvas>`);
    stage.appendChild(canvas2d); stage.appendChild(canvas3d);
    stage.appendChild(canvasPost); stage.appendChild(canvasOverlay);
    window.addEventListener('resize', () => requestRender()); // DPR/表示サイズ変化で解像度追従
    left.appendChild(stage);
    statusEl = el(`<div class="pfp-status" style="font-size:12px;color:var(--pfp-label);min-height:16px;text-align:center;"></div>`);
    left.appendChild(statusEl);

    // 上級モード: Blockbench風エディタシェル
    // 上=ツールバー / 左=アウトライナー / 中央=ビューポート / 右=プロパティ / 下=ステータスバー
    editorShellEl = el(`<div class="pfp-editor">
      <div class="pfp-editor-toolbar">
        <div class="pfp-editor-toolbar-modes"></div>
        <div class="pfp-editor-tools"></div>
      </div>
      <div class="pfp-editor-main">
        <aside class="pfp-editor-panel pfp-outliner"></aside>
        <main class="pfp-editor-viewport"></main>
        <aside class="pfp-editor-panel pfp-properties"></aside>
      </div>
      <div class="pfp-editor-status">
        <span class="pfp-editor-status-slot"></span>
        <span>ドラッグ: カメラ回転 / Space押下中はマウス移動だけ（クリック不要）/ホイールクリック/Shift+ドラッグ: カメラ移動 / ギズモ: 軸ドラッグ / クリック: ボーン選択（Shift+クリック: 追加） / G・R・S: ツール切替 / Ctrl+Z・Y: Undo・Redo</span>
        <span class="pfp-editor-status-info"></span>
      </div>
      <div class="pfp-editor-settings">
        <div class="pfp-panel-title">スキン・モデル・背景・書き出し</div>
        <div class="pfp-editor-settings-slot"></div>
      </div>
    </div>`);
    editorToolbarModesEl = editorShellEl.querySelector('.pfp-editor-toolbar-modes');
    editorViewportEl = editorShellEl.querySelector('.pfp-editor-viewport');
    outlinerPanelEl = editorShellEl.querySelector('.pfp-outliner');
    propertiesPanelEl = editorShellEl.querySelector('.pfp-properties');
    editorStatusSlotEl = editorShellEl.querySelector('.pfp-editor-status-slot');
    editorStatusInfoEl = editorShellEl.querySelector('.pfp-editor-status-info');
    editorSettingsSlotEl = editorShellEl.querySelector('.pfp-editor-settings-slot');
    const editorToolsEl = editorShellEl.querySelector('.pfp-editor-tools');
    camViewBtns = {};
    [['editor', '編集カメラ'], ['shot', '撮影カメラ']].forEach(([view, label]) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn pfp-tool-btn" aria-pressed="false" title="${view === 'editor' ? 'ボーン編集用の視点' : 'PNG書き出しに使う視点'}">${label}</button>`);
      b.addEventListener('click', () => {
        S.camView = view; syncEditorChrome(); requestRender();
      });
      camViewBtns[view] = b; editorToolsEl.appendChild(b);
    });
    panToolBtn = el(`<button type="button" class="${btnCls} pfp-btn pfp-tool-btn" aria-pressed="false" title="ドラッグでカメラ移動、Escで解除。Space押下中はクリックなしでマウス移動だけでも移動">✋ カメラ移動</button>`);
    panToolBtn.addEventListener('click', () => setPanTool(!panTool));
    editorToolsEl.appendChild(panToolBtn);
    editorToolBtns = {};
    [['move', '↔ 移動'], ['rotate', '⟳ 回転'], ['scale', '⤢ 拡縮']].forEach(([tool, label]) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn pfp-tool-btn" aria-pressed="false">${label}</button>`);
      b.addEventListener('click', () => setEditorTool(tool));
      editorToolBtns[tool] = b; editorToolsEl.appendChild(b);
    });
    editorGridBtn = el(`<button type="button" class="${btnCls} pfp-btn pfp-tool-btn" aria-pressed="true">グリッド</button>`);
    editorGridBtn.addEventListener('click', () => {
      S.editorGrid = !S.editorGrid; syncEditorChrome(); requestRender();
    });
    editorToolsEl.appendChild(editorGridBtn);
    cullingBtn = el(`<button type="button" class="${btnCls} pfp-btn pfp-tool-btn" aria-pressed="false" title="裏面を描画しない（書き出しにも反映）。既定OFF">裏面カリング</button>`);
    cullingBtn.addEventListener('click', () => {
      S.backfaceCulling = !S.backfaceCulling;
      syncEditorChrome(); requestRender();
    });
    editorToolsEl.appendChild(cullingBtn);
    const mkEditorBtn = (label, fn) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn">${label}</button>`);
      b.addEventListener('click', fn); editorToolsEl.appendChild(b);
    };
    mkEditorBtn('全リセット', () => confirmResetAll());
    mkEditorBtn('選択リセット', () => { resetBones(S.selectedBones); syncBoneEditor(); requestRender(); });
    undoBtnEl = el(`<button type="button" class="${btnCls} pfp-btn" title="Ctrl+Z" disabled>↶ 元に戻す</button>`);
    undoBtnEl.addEventListener('click', () => undoBoneEdits());
    editorToolsEl.appendChild(undoBtnEl);
    redoBtnEl = el(`<button type="button" class="${btnCls} pfp-btn" title="Ctrl+Y / Ctrl+Shift+Z" disabled>↷ やり直し</button>`);
    redoBtnEl.addEventListener('click', () => redoBoneEdits());
    editorToolsEl.appendChild(redoBtnEl);
    syncHistoryButtons();
    mkEditorBtn('カメラリセット', () => {
      const cam = activeCam();
      Object.assign(cam, defaultCam());
      if (cam === S.shotCam) { S.scale = 1; S.offX = 0; S.offY = 0; }
      
      syncers.forEach(f => f()); shotCamSyncers.forEach(f => f());
      syncEditorChrome(); requestRender();
    });
    let spaceLast = null, spacePanned = false;
    document.addEventListener('keydown', (e) => {
      if (!active) return;
      const t0 = e.target;
      const typing0 = t0 && (t0.tagName === 'TEXTAREA' || t0.tagName === 'SELECT' ||
        t0.isContentEditable ||
        (t0.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes(t0.type)));
      if (e.key === 'Escape' && panTool && !typing0) { setPanTool(false); return; }
      if ((e.code === 'Space' || e.key === ' ') && !typing0 && S.mode === '3d') {
        // Space単体: 押してる間、クリックなしでマウス移動だけでカメラ移動。
        // ページスクロール/ボタン起動を止める
        if (!e.repeat && !spaceHeld) {
          spaceHeld = true; spaceLast = null; spacePanned = false;
          requestRender(); // バッジ表示
        }
        e.preventDefault();
        if (stageEl) stageEl.style.cursor = 'grabbing';
        return;
      }
      if (S.uiMode !== 'advanced') return;
      const t = e.target;
      // テキスト入力中はブラウザ標準のUndo（シェーダー/数値欄）を邪魔しない
      const typing = t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' ||
        t.isContentEditable ||
        (t.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes(t.type)));
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (typing) return;
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); undoBoneEdits(); }
        else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redoBoneEdits(); }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || typing) return;
      const tool = { g: 'move', r: 'rotate', s: 'scale' }[e.key.toLowerCase()];
      if (tool) setEditorTool(tool);
    });

    document.addEventListener('keyup', (e) => {
      if (e.code === 'Space' || e.key === ' ') {
        if (spaceHeld) e.preventDefault();
        spaceHeld = false; spaceLast = null;
        if (spacePanned) { // 移動結果を反映
          spacePanned = false;
          shotCamSyncers.forEach(f => f());
        }
        if (stageEl && !drag) stageEl.style.cursor = panTool ? 'grab'
          : S.uiMode === 'advanced' ? 'default' : 'grab';
        requestRender();
      }
    });
    window.addEventListener('blur', () => {
      spaceHeld = false; spaceLast = null; spacePanned = false;
    });

    // ドラッグ: 簡易は従来通り（3D回転/2D位置）。上級はギズモ軸ドラッグを優先し、
    // それ以外はカメラ回転、動かさず離したらクリックとしてボーン選択する。
    let drag = null;
    const stagePoint = (e) => {
      const r = stage.getBoundingClientRect();
      return { x: (e.clientX - r.left) / r.width * 512,
               y: (e.clientY - r.top) / r.height * 512, rect: r };
    };
    stage.addEventListener('pointerdown', (e) => {
      const pt = stagePoint(e);
      // カメラ移動（パン）: Space+ドラッグ / ホイールクリック / Shift+ドラッグ。
      // Shiftは動かさず離せば従来通りボーン追加選択になる。
      const pan = S.mode === '3d' && (e.button === 1 || spaceHeld || panTool || e.shiftKey);
      if (e.button === 1) e.preventDefault(); // ホイールクリックの自動スクロール防止
      let gizmoHit = null;
      if (!pan && S.uiMode === 'advanced' && S.mode === '3d' && S.camView === 'editor') {
        gizmoHit = editorGizmoHit(pt.x, pt.y, 512, e.pointerType === 'touch' ? 22 : 13);
      }
      if (gizmoHit) beginBoneHistory(); // ギズモドラッグ全体でUndo 1回分
      drag = { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY,
        moved: 0, gizmoHit, point: pt, pan, button: e.button, space: spaceHeld || panTool };
      stage.setPointerCapture(e.pointerId);
      stage.style.cursor = 'grabbing';
    });
    stage.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });
    stage.addEventListener('pointermove', (e) => {
      if (!drag) {
        if (spaceHeld && S.mode === '3d' && e.pointerType !== 'touch') {
          // Space単体: ボタンなし（buttons=0）のマウス移動だけでパン
          stage.style.cursor = 'grabbing';
          if (spaceLast) {
            const dx = e.clientX - spaceLast.x, dy = e.clientY - spaceLast.y;
            if (dx || dy) {
              const rc = resolveRenderCam(false);
              panCamera(rc.cam, dx, dy, stage.getBoundingClientRect().height, rc.dist);
              spacePanned = true;
              syncEditorChrome(); requestRender();
            }
          }
          spaceLast = { x: e.clientX, y: e.clientY };
          return;
        }
        if (panTool && S.mode === '3d') { stage.style.cursor = 'grab'; return; }
        if (S.uiMode === 'advanced' && S.mode === '3d' && S.camView === 'editor') {
          const pt = stagePoint(e);
          stage.style.cursor = editorGizmoHit(pt.x, pt.y, 512,
            e.pointerType === 'touch' ? 22 : 13) ? 'grab' : 'default';
        }
        return;
      }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      drag.x = e.clientX; drag.y = e.clientY;
      if (drag.gizmoHit) {
        // 画面pxを512座標へ換算してギズモへ。カメラは回さない。
        const scale = 512 / Math.max(1, drag.point.rect.width);
        if (applyEditorGizmoDrag(drag.gizmoHit, dx * scale, dy * scale)) syncBoneEditor();
        // 移動でpivotが動くので、同じ軸のままギズモ位置・向きを取り直す
        const fresh = editorGizmo(512);
        if (fresh) {
          const axisDef = fresh.axes[drag.gizmoHit.axis];
          drag.gizmoHit = { axis: axisDef.axis, axisDef, gizmo: fresh, distance: 0 };
        }
      } else if (S.mode === '3d' && drag.pan) {
        // 表示中カメラ（編集/撮影）の注視点を平行移動
        const rc = resolveRenderCam(false);
        panCamera(rc.cam, dx, dy, drag.point.rect.height, rc.dist);
        syncEditorChrome();
      } else if (S.mode === '3d') {
        const cam = activeCam();
        cam.yaw = wrapCamYaw(cam.yaw + dx * 0.01); // yaw無制限（±180°へ折り返し）
        cam.pitch = clampCamPitch(cam.pitch + dy * 0.01); // pitchは±約89°まで
        syncEditorChrome();
      } else { S.offX += dx / 4; S.offY += dy / 4; syncers.forEach(f => f()); }
      requestRender();
    });
    const endDrag = (e, cancelled) => {
      if (!drag) return;
      if (drag.gizmoHit) endBoneHistory();
      // Shift+クリック（動かさない）はパンではなくボーン追加選択。
      // Space/ホイールクリックはクリック選択にしない。
      const wasClick = !cancelled && !drag.gizmoHit && drag.moved < 5 &&
        drag.button !== 1 && !drag.space &&
        S.uiMode === 'advanced' && S.mode === '3d' && S.camView === 'editor';
      if (S.mode === '3d' && drag.moved >= 5) {
        
        shotCamSyncers.forEach(f => f());
      }
      const pt = stagePoint(e);
      drag = null;
      stage.style.cursor = (spaceHeld || panTool) ? 'grab'
        : S.uiMode === 'advanced' ? 'default' : 'grab';
      if (wasClick) {
        const picked = pickBoneAt(pt.x, pt.y, 512);
        if (picked) {
          if (e.ctrlKey || e.metaKey) {
            S.selectedBones = S.selectedBones.includes(picked)
              ? S.selectedBones.filter(n => n !== picked)
              : [...S.selectedBones, picked];
          } else if (e.shiftKey) {
            if (!S.selectedBones.includes(picked)) S.selectedBones.push(picked);
          } else S.selectedBones = [picked];
          syncBoneEditor(); requestRender();
        }
      }
    };
    stage.addEventListener('pointerup', (e) => endDrag(e, false));
    stage.addEventListener('pointercancel', (e) => endDrag(e, true));
    stage.addEventListener('pointerleave', () => { spaceLast = null; });
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (S.uiMode === 'advanced' && S.mode === '3d') {
        // 上級モードは表示中カメラの距離を変える（撮影カメラなら書き出しにも効く）
        const cam = activeCam();
        cam.dist = Math.max(8, Math.min(160, cam.dist * (e.deltaY < 0 ? 0.92 : 1.09)));
        shotCamSyncers.forEach(f => f()); syncEditorChrome();
      } else {
        S.scale = Math.max(0.3, Math.min(3, S.scale * (e.deltaY < 0 ? 1.08 : 0.93)));
        syncers.forEach(f => f());
      }
      requestRender();
    }, { passive: false });
    stage.addEventListener('dragover', (e) => e.preventDefault());
    stage.addEventListener('drop', (e) => {
      e.preventDefault();
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      if (/\.pfpp$/i.test(f.name)) loadProfileFile(f);
      else if (/\.json$/i.test(f.name)) loadGeoFile(f); else loadSkinFile(f);
    });

    // プロフィール (.pfpp): 自動保存はしないので、保存/復元はこのファイルで明示的に
    const profileSec = section('プロフィール (.pfpp)');
    const profileRow = el(`<div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button type="button" class="${btnCls} pfp-on-sky">.pfppを書き出す</button>
      <label class="${btnCls} pfp-btn" style="display:inline-block;">.pfppを読み込む
        <input type="file" accept=".pfpp,application/json" style="display:none;"></label>
      <button type="button" class="${btnCls} pfp-btn" style="color:#f87171;">全リセット</button></div>`);
    const [profileExportBtn, profileResetBtn] = profileRow.querySelectorAll('button');
    profileExportBtn.addEventListener('click', exportProfile);
    profileResetBtn.addEventListener('click', confirmResetAll);
    const profileFileInput = profileRow.querySelector('input[type=file]');
    profileFileInput.addEventListener('change', (e) => {
      if (e.target.files[0]) loadProfileFile(e.target.files[0]);
      e.target.value = ''; // 同じファイルを続けて読み込めるように
    });
    profileSec.appendChild(profileRow);
    profileSec.appendChild(el(`<div style="font-size:11px;color:var(--pfp-hint);">自動保存はしません。スキン・モデル（アップロードgeo含む）・ボーン編集・ポーズ・カメラ・背景/フレーム・シェーダーまで全部 .pfpp に入ります。プレビューへ .pfpp をドラッグ＆ドロップでも読み込めます。</div>`));
    right.appendChild(profileSec);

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
    const bgSel = bgRow.querySelector('select');
    bgSel.addEventListener('change', (e) => { S.bgType = e.target.value; requestRender(); });
    const [c1, c2] = bgRow.querySelectorAll('input[type=color]');
    c1.addEventListener('input', () => { S.bg1 = c1.value; requestRender(); });
    c2.addEventListener('input', () => { S.bg2 = c2.value; requestRender(); });
    controlSyncers.push(() => { bgSel.value = S.bgType; c1.value = S.bg1; c2.value = S.bg2; });
    compSec.appendChild(bgRow);
    right.appendChild(compSec);

    // GB（グリーンバック）・ゲームボーイ風・フレーム（2D/3D共通）
    const effectsSec = section('GB（グリーンバック）・ゲームボーイ風・フレーム');
    const greenBackRow = el(`<div style="display:flex;gap:14px;align-items:center;font-size:12px;color:var(--pfp-label);flex-wrap:wrap;">
      <label style="display:flex;gap:5px;align-items:center;"><input type="checkbox" style="accent-color:#00c853;"> GBモード（グリーンバック）</label>
      <label style="display:flex;gap:5px;align-items:center;">色 <input type="color" value="${S.greenBackColor}" style="vertical-align:middle;"></label>
      <span style="font-size:11px;color:var(--pfp-hint);">背景をこの単色に置き換え（既定 #00ff00、書き出しにも反映）</span></div>`);
    const greenBackCb = greenBackRow.querySelector('input[type=checkbox]');
    const greenBackColor = greenBackRow.querySelector('input[type=color]');
    greenBackCb.addEventListener('change', () => { S.greenBack = greenBackCb.checked; requestRender(); });
    greenBackColor.addEventListener('input', () => { S.greenBackColor = greenBackColor.value; requestRender(); });
    controlSyncers.push(() => { greenBackCb.checked = S.greenBack; greenBackColor.value = S.greenBackColor; });
    effectsSec.appendChild(greenBackRow);
    const gameboyRow = el(`<div style="display:flex;gap:14px;font-size:12px;color:var(--pfp-label);flex-wrap:wrap;">
      <label style="display:flex;gap:5px;align-items:center;"><input type="checkbox" style="accent-color:#306230;"> ゲームボーイ風（4階調）</label>
      <label style="display:flex;gap:5px;align-items:center;"><input type="checkbox" checked style="accent-color:#306230;"> ディザ</label></div>`);
    const [gameboyCb, ditherCb] = gameboyRow.querySelectorAll('input');
    gameboyCb.addEventListener('change', () => { S.gameboy = gameboyCb.checked; requestRender(); });
    ditherCb.addEventListener('change', () => { S.gameboyDither = ditherCb.checked; requestRender(); });
    controlSyncers.push(() => { gameboyCb.checked = S.gameboy; ditherCb.checked = S.gameboyDither; });
    effectsSec.appendChild(gameboyRow);
    addSlider(effectsSec, 'ゲームボーイ風ドットの粗さ', 48, 256, 4, () => S.gameboyRes, v => S.gameboyRes = v, v => v.toFixed(0) + 'px');
    const frameRow = el(`<div style="display:flex;gap:6px;flex-wrap:wrap;"></div>`);
    [['none','なし'],['simple','シンプル'],['gameboy','ゲームボーイ風'],['circle','円形'],['round','角丸']].forEach(([v, label]) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn">${label}</button>`);
      b.dataset.frame = v;
      b.addEventListener('click', () => { S.frame = v; syncFrame(); requestRender(); });
      frameRow.appendChild(b);
    });
    effectsSec.appendChild(frameRow);
    const frameColRow = el(`<div style="display:flex;gap:8px;align-items:center;font-size:12px;color:var(--pfp-label);">
      <label>枠の色 <input type="color" value="${S.frameColor}" style="vertical-align:middle;"></label>
      <span style="font-size:11px;color:var(--pfp-hint);">ゲームボーイ風は色固定。円形/角丸は外側が透明に</span></div>`);
    const fc = frameColRow.querySelector('input[type=color]');
    fc.addEventListener('input', () => { S.frameColor = fc.value; requestRender(); });
    controlSyncers.push(() => { fc.value = S.frameColor; });
    effectsSec.appendChild(frameColRow);
    addSlider(effectsSec, '枠の太さ', 0.5, 12, 0.5, () => S.frameWidth, v => S.frameWidth = v, v => v.toFixed(1) + '%');
    right.appendChild(effectsSec);

    // 3D専用
    const sec3d = section('無駄に使う設定ｗ (3D)');
    sec3d.id = 'pfp-sec3d';
    addSlider(sec3d, '撮影FOV', 15, 90, 1, () => S.shotCam.fov, v => { S.shotCam.fov = v; shotCamSyncers.forEach(f => f()); }, v => v.toFixed(0) + '°');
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
    controlSyncers.push(() => { spinCb.checked = S.spin; partCb.checked = S.particles; });
    sec3d.appendChild(togRow);
    sec3d.appendChild(el(`<div style="font-size:11px;color:var(--pfp-hint);">プレビューをドラッグで撮影カメラ回転、Space押下中はクリックなしでマウス移動だけで撮影カメラ移動、ホイールクリック・Shift+ドラッグでも移動、ホイールでズーム。書き出しは撮影カメラで撮ります。</div>`));
    right.appendChild(sec3d);

    // 上級モード: 左アウトライナー / 右プロパティ（+カスタムシェーダー）
    advSecEl = propertiesPanelEl;
    buildAdvancedUI(outlinerPanelEl, propertiesPanelEl);
    // 撮影カメラ（書き出し用。編集カメラとは独立）
    const shotSec = section('撮影カメラ');
    shotSec.appendChild(el(`<div style="font-size:11px;color:var(--pfp-hint);">PNG書き出しはこのカメラで撮ります。ツールバーの「撮影カメラ」でプレビュー切替（構図ガイド付き）。撮影カメラ表示中もドラッグ回転 / Space押下中はクリックなしでマウス移動だけ/ホイールクリック/Shift+ドラッグ移動 / ホイールで距離変更できます。</div>`));
    const D2Rdeg = Math.PI / 180;
    const addShotSlider = (...args) => {
      const r = slider(...args); shotSec.appendChild(r); shotCamSyncers.push(r._sync); return r;
    };
    const shotSet = (fn) => (v) => { fn(v); syncEditorChrome(); syncers.forEach(f => f()); };
    addShotSlider('FOV', 15, 90, 1, () => S.shotCam.fov,
      shotSet(v => S.shotCam.fov = v), v => v.toFixed(0) + '°');
    addShotSlider('距離', 12, 120, 1, () => S.shotCam.dist,
      shotSet(v => S.shotCam.dist = v), v => v.toFixed(0));
    addShotSlider('Yaw', -180, 180, 1, () => wrapCamYaw(S.shotCam.yaw) / D2Rdeg,
      shotSet(v => S.shotCam.yaw = wrapCamYaw(v * D2Rdeg)), v => v.toFixed(0) + '°');
    addShotSlider('Pitch', -89, 89, 1, () => S.shotCam.pitch / D2Rdeg,
      shotSet(v => S.shotCam.pitch = clampCamPitch(v * D2Rdeg)), v => v.toFixed(0) + '°');
    addShotSlider('注視点X', -30, 30, 0.5, () => S.shotCam.pan[0],
      shotSet(v => S.shotCam.pan[0] = v), v => v.toFixed(1));
    addShotSlider('注視点Y', -30, 30, 0.5, () => S.shotCam.pan[1],
      shotSet(v => S.shotCam.pan[1] = v), v => v.toFixed(1));
    const shotBtnRow = el(`<div style="display:flex;gap:6px;flex-wrap:wrap;"></div>`);
    const mkShotBtn = (label, fn) => {
      const b = el(`<button type="button" class="${btnCls} pfp-btn">${label}</button>`);
      b.addEventListener('click', fn); shotBtnRow.appendChild(b);
    };
    mkShotBtn('編集カメラをコピー', () => {
      S.shotCam = sanitizeCam(JSON.parse(JSON.stringify(S.editorCam)));
      shotCamSyncers.forEach(f => f());
      syncEditorChrome(); requestRender();
      setStatus('撮影カメラに編集カメラをコピーしました');
    });
    mkShotBtn('撮影カメラリセット', () => {
      S.shotCam = defaultCam();
      shotCamSyncers.forEach(f => f());
      syncEditorChrome(); requestRender();
    });
    shotSec.appendChild(shotBtnRow);
    const guidesRow = el(`<label style="display:flex;gap:6px;align-items:center;font-size:12px;color:var(--pfp-label);">
      <input type="checkbox" ${S.shotGuides ? 'checked' : ''} style="accent-color:#38bdf8;"> 構図ガイド（三分割・中央・余白）</label>`);
    const guidesCb = guidesRow.querySelector('input');
    guidesCb.addEventListener('change', (e) => {
      S.shotGuides = e.target.checked; requestRender();
    });
    controlSyncers.push(() => { guidesCb.checked = S.shotGuides; });
    shotSec.appendChild(guidesRow);
    propertiesPanelEl.appendChild(shotSec);
    shaderSecEl = section('カスタムシェーダー');
    buildShaderUI(shaderSecEl);
    propertiesPanelEl.appendChild(shaderSecEl);

    // 書き出し
    const expSec = section('書き出し');
    const expRow = el(`<div style="display:flex;gap:8px;align-items:center;">
      <select style="border-radius:8px;padding:6px;">
        <option value="512">512×512</option><option value="1024" selected>1024×1024</option><option value="2048">2048×2048（無駄）</option>
      </select>
      <button type="button" class="${btnCls} pfp-on-green" style="flex:1;padding:9px;">PNGをダウンロード</button></div>`);
    const expSel = expRow.querySelector('select');
    expSel.addEventListener('change', (e) => { S.exportSize = parseInt(e.target.value, 10); });
    controlSyncers.push(() => { expSel.value = String(S.exportSize); });
    expRow.querySelector('button').addEventListener('click', exportPNG);
    expSec.appendChild(expRow);
    right.appendChild(expSec);

    wrap.appendChild(left); wrap.appendChild(right);
    panel.appendChild(wrap);
    panel.appendChild(editorShellEl);
    built = true;
    if (S.uiMode === 'advanced') S.mode = '3d'; // ボーン編集は3Dで開く
    syncMode(); syncCrop(); syncModel(); syncFrame(); syncUiMode(); rebuildBoneList();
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
    if (S.mode !== '3d' && panTool) setPanTool(false); // カメラ移動ツールは3D用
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

  /* ---------- プロフィール (.pfpp) / 全リセット ----------
     自動保存はしない。状態の保存・復元は .pfpp ファイルで明示的に行う。
     形式: { format:'pfpp', version:1, app:'muda-pfp', exportedAt,
             state:{...}, skin:{name,dataUrl}, uploadedGeo:{name,json}|null }
     state はスキンcanvas/パース済みgeo以外の全設定
     （モード・モデル・構図・背景・GB/ゲームボーイ風・フレーム・ポーズ・
       編集/撮影カメラ・ボーン編集・選択・シェーダー・書き出しサイズ）。 */
  const PFPP_FORMAT = 'pfpp', PFPP_VERSION = 1;
  const PROFILE_STATE_KEYS = ['mode', 'skinName', 'model', 'bgType', 'bg1', 'bg2',
    'crop', 'scale', 'offX', 'offY', 'camView', 'editorCam', 'shotCam', 'shotGuides',
    'poseHead', 'poseBody', 'poseArmR', 'poseArmL', 'poseLeg',
    'glow', 'chroma', 'vignette', 'rim', 'spin', 'particles',
    'greenBack', 'greenBackColor', 'gameboy', 'gameboyDither', 'gameboyRes',
    'frame', 'frameColor', 'frameWidth', 'exportSize', 'uiMode', 'boneEdits',
    'selectedBones', 'editorTool', 'editorGrid', 'backfaceCulling',
    'shaderPreset', 'shaderCode', 'shaderOn'];
  function serializeProfile(skinDataUrl) {
    const state = {};
    for (const k of PROFILE_STATE_KEYS) state[k] = JSON.parse(JSON.stringify(S[k]));
    let uploadedGeo = null;
    if (S.uploadedGeo) {
      uploadedGeo = { name: S.uploadedGeo.name,
        json: S.uploadedGeoJson || { 'minecraft:geometry': [{
          description: { identifier: S.uploadedGeo.name,
            texture_width: S.uploadedGeo.texW, texture_height: S.uploadedGeo.texH },
          bones: S.uploadedGeo.bones }] } };
    }
    return { format: PFPP_FORMAT, version: PFPP_VERSION, app: 'muda-pfp',
      exportedAt: new Date().toISOString(), state,
      skin: { name: S.skinName,
        dataUrl: skinDataUrl || (S.skin ? S.skin.toDataURL('image/png') : DEFAULT_SKIN_DATA_URL) },
      uploadedGeo };
  }
  function sanitizeBoneEdits(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    const vec = (v, field, def) => [0, 1, 2].map(i => {
      const n = Array.isArray(v) ? Number(v[i]) : NaN;
      const [lo, hi] = BONE_LIMITS[field];
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
    });
    for (const [mk, edits] of Object.entries(raw)) {
      if (!edits || typeof edits !== 'object') continue;
      out[mk] = {};
      for (const [name, e] of Object.entries(edits)) {
        if (!e || typeof e !== 'object') continue;
        out[mk][name] = { t: vec(e.t, 't', 0), r: vec(e.r, 'r', 0),
          s: vec(e.s, 's', 1), visible: e.visible !== false };
      }
    }
    return out;
  }
  function sanitizeProfileState(raw) {
    const d = defaultPfpState(), st = {};
    const src = (raw && typeof raw === 'object') ? raw : {};
    const num = (v, def, lo, hi) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
    };
    const enm = (v, list, def) => list.includes(v) ? v : def;
    const col = (v, def) => /^#[0-9a-f]{6}$/i.test(v || '') ? v : def;
    st.mode = enm(src.mode, ['2d', '3d'], d.mode);
    st.skinName = typeof src.skinName === 'string' && src.skinName ? src.skinName.slice(0, 200) : d.skinName;
    st.model = enm(src.model, ['steve', 'alex', 'custom', 'upload'], d.model);
    st.bgType = enm(src.bgType, ['gradient', 'solid', 'transparent'], d.bgType);
    st.bg1 = col(src.bg1, d.bg1); st.bg2 = col(src.bg2, d.bg2);
    st.crop = enm(src.crop, ['full', 'upper', 'face'], d.crop);
    st.scale = num(src.scale, d.scale, 0.3, 3);
    st.offX = num(src.offX, d.offX, -200, 200);
    st.offY = num(src.offY, d.offY, -200, 200);
    st.camView = enm(src.camView, ['editor', 'shot'], d.camView);
    st.editorCam = sanitizeCam(src.editorCam);
    st.shotCam = sanitizeCam(src.shotCam);
    st.shotGuides = typeof src.shotGuides === 'boolean' ? src.shotGuides : d.shotGuides;
    st.poseHead = num(src.poseHead, 0, -1.2, 1.2);
    st.poseBody = num(src.poseBody, 0, -1.2, 1.2);
    st.poseArmR = num(src.poseArmR, 0, -3.1, 3.1);
    st.poseArmL = num(src.poseArmL, 0, -3.1, 3.1);
    st.poseLeg = num(src.poseLeg, 0, -1, 1);
    st.glow = num(src.glow, d.glow, 0, 2);
    st.chroma = num(src.chroma, d.chroma, 0, 2);
    st.vignette = num(src.vignette, d.vignette, 0, 1.5);
    st.rim = num(src.rim, d.rim, 0, 2);
    st.spin = !!src.spin;
    st.particles = typeof src.particles === 'boolean' ? src.particles : d.particles;
    st.greenBack = !!src.greenBack;
    st.greenBackColor = col(src.greenBackColor, d.greenBackColor);
    st.gameboy = !!src.gameboy;
    st.gameboyDither = typeof src.gameboyDither === 'boolean' ? src.gameboyDither : d.gameboyDither;
    st.gameboyRes = num(src.gameboyRes, d.gameboyRes, 48, 256);
    st.frame = enm(src.frame, ['none', 'simple', 'gameboy', 'circle', 'round'], d.frame);
    st.frameColor = col(src.frameColor, d.frameColor);
    st.frameWidth = num(src.frameWidth, d.frameWidth, 0.5, 12);
    st.exportSize = [512, 1024, 2048].includes(Number(src.exportSize)) ? Number(src.exportSize) : d.exportSize;
    st.uiMode = enm(src.uiMode, ['simple', 'advanced'], d.uiMode);
    st.boneEdits = sanitizeBoneEdits(src.boneEdits);
    st.selectedBones = Array.isArray(src.selectedBones)
      ? src.selectedBones.filter(n => typeof n === 'string').slice(0, 512) : [];
    st.editorTool = enm(src.editorTool, ['move', 'rotate', 'scale'], d.editorTool);
    st.editorGrid = typeof src.editorGrid === 'boolean' ? src.editorGrid : d.editorGrid;
    st.backfaceCulling = !!src.backfaceCulling;
    st.shaderPreset = enm(src.shaderPreset,
      ['none', 'invert', 'wave', 'pixelate', 'hue', 'custom'], d.shaderPreset);
    st.shaderCode = typeof src.shaderCode === 'string' ? src.shaderCode.slice(0, 100000) : '';
    st.shaderOn = !!src.shaderOn && st.shaderPreset !== 'none' && !!st.shaderCode;
    return st;
  }
  // 文字列/オブジェクトどちらでも受ける。不正なら Error を投げる
  function parseProfileData(input) {
    const obj = typeof input === 'string' ? JSON.parse(input) : input;
    if (!obj || typeof obj !== 'object' || obj.format !== PFPP_FORMAT)
      throw new Error('pfpp形式じゃないみたい');
    if (Number(obj.version) > PFPP_VERSION)
      throw new Error('新しいバージョンの.pfppでした（version ' + obj.version + '）');
    const skin = (obj.skin && typeof obj.skin === 'object') ? obj.skin : {};
    const geo = (obj.uploadedGeo && typeof obj.uploadedGeo === 'object') ? obj.uploadedGeo : null;
    return { state: sanitizeProfileState(obj.state),
      skin: { name: typeof skin.name === 'string' ? skin.name.slice(0, 200) : '',
        dataUrl: typeof skin.dataUrl === 'string' && skin.dataUrl.startsWith('data:image/')
          ? skin.dataUrl : '' },
      uploadedGeo: geo && geo.json
        ? { name: typeof geo.name === 'string' ? geo.name.slice(0, 200) : 'アップロードgeo',
            json: geo.json } : null };
  }
  function syncAllUI() {
    if (!built) return;
    syncMode(); syncCrop(); syncFrame(); syncModel(); syncUiMode();
    syncers.forEach(f => f()); shotCamSyncers.forEach(f => f());
    controlSyncers.forEach(f => f());
    syncShaderUI();
    rebuildBoneList(); syncBoneEditor(); syncHistoryButtons(); syncEditorChrome();
    requestRender();
  }
  // 状態を丸ごと差し替える（リセット/.pfpp読み込み共通）
  function applyProfileState(state, skin, uploadedGeo, doneMsg) {
    Object.assign(S, defaultPfpState(), state);
    S.slim = S.model === 'alex';
    S.uploadedGeo = null; S.uploadedGeoJson = null;
    if (uploadedGeo) {
      const parsed = parseGeo(uploadedGeo.json, uploadedGeo.name);
      if (parsed) { S.uploadedGeo = parsed; S.uploadedGeoJson = uploadedGeo.json; }
    }
    if (S.model === 'upload' && !S.uploadedGeo) S.model = 'steve';
    undoStack = []; redoStack = []; histTx = null;
    panTool = false; spaceHeld = false;
    if (S.shaderOn) S.shaderOn = tryCompileShader(S.shaderCode);
    else { S.shaderError = ''; }
    syncAllUI();
    const finish = () => { if (doneMsg) setStatus(doneMsg); requestRender(); };
    if (skin && skin.dataUrl) {
      const img = new Image();
      img.onload = () => {
        if (img.width === 64 && (img.height === 64 || img.height === 32)) {
          setSkin(normalizeSkin(img), skin.name || S.skinName);
        } else loadDefaultSkin(true);
        finish();
      };
      img.onerror = () => { loadDefaultSkin(true); finish(); };
      img.src = skin.dataUrl;
    } else loadDefaultSkin(true, finish);
  }
  function resetAll() {
    applyProfileState(sanitizeProfileState({}), null, null,
      '全リセットしました（デフォルト状態）');
  }
  function confirmResetAll() {
    if (window.confirm('スキン・モデル・ボーン編集・ポーズ・カメラ・シェーダーまで全部デフォルトに戻します。よろしいですか？（.pfppに書き出してない分は消えます）'))
      resetAll();
  }
  function exportProfile() {
    const blob = new Blob([JSON.stringify(serializeProfile(), null, 2)],
      { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pfp-${S.skinName.replace(/[^\w\-]+/g, '_')}.pfpp`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    setStatus('.pfppを書き出しました');
  }
  function loadProfileFile(file) {
    file.text().then((text) => {
      let profile;
      try { profile = parseProfileData(text); }
      catch (e) { setStatus('.pfppとして読めませんでした（' + e.message + '）'); return; }
      applyProfileState(profile.state, profile.skin, profile.uploadedGeo,
        `.pfppを読み込みました: ${file.name}`);
    }).catch(() => setStatus('.pfppを読み込めませんでした'));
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
      render3D(canvas3d, size, performance.now(), { forExport: true }); // 書き出しは撮影カメラ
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
  // プレビュー解像度: 表示サイズ×DPR（最低1.5倍のスーパーサンプリング、上限2倍/2048px）。
  // 512固定だと760px表示で拡大されて画質が低く見えた。FBO/ポストも同サイズで描く。
  function previewRenderSize(cssWidth, dpr) {
    const scale = Math.min(2, Math.max(1.5, dpr || 1));
    return Math.max(1024, Math.min(2048, Math.round((cssWidth || 512) * scale)));
  }
  function syncPreviewSize() {
    if (!stageEl || !canvas2d) return;
    const css = stageEl.clientWidth || 512;
    const size = previewRenderSize(css, window.devicePixelRatio);
    for (const c of [canvas2d, canvas3d, canvasPost]) {
      if (c && c.width !== size) { c.width = size; c.height = size; }
    }
    // オーバーレイは線・文字の太さ基準があるのでDPR分だけ（スーパーサンプルなし）
    const osize = Math.max(512, Math.min(1536,
      Math.round(css * Math.min(2, Math.max(1, window.devicePixelRatio || 1)))));
    if (canvasOverlay && canvasOverlay.width !== osize) {
      canvasOverlay.width = osize; canvasOverlay.height = osize;
    }
  }
  function frame(t) {
    if (!active) return;
    syncPreviewSize();
    if (S.mode === '2d') {
      render2D(canvas2d.getContext('2d'), canvas2d.width);
      compositePost(canvasPost.getContext('2d'), canvasPost.width, canvas2d);
      drawEditorOverlay();
      if (S.shaderOn && /uTime/.test(S.shaderCode)) requestRender(); // 時間依存シェーダーは回す
    } else {
      if (!gl) initGL(canvas3d);
      if (S.spin) { const c = activeCam(); c.yaw = wrapCamYaw(c.yaw + 0.008); }
      render3D(canvas3d, canvas3d.width, t);
      compositePost(canvasPost.getContext('2d'), canvasPost.width, canvas3d);
      drawEditorOverlay();
      // 3Dは無駄に回し続けるｗ
      requestRender();
    }
  }

  window.ModeHandlers.pfp = {
    id: 'pfp',
    enter() {
      active = true;
      if (!built) { clearLegacyPfpStorage(); buildUI(); if (!S.skin) loadDefaultSkin(true); }
      $('pfp-panel').classList.remove('hidden');
      const cw = $('canvas-wrap'); if (cw) cw.style.display = 'none';
      requestRender();
    },
    exit() {
      active = false;
      panTool = false; spaceHeld = false;
      const p = $('pfp-panel'); if (p) p.classList.add('hidden');
      const cw = $('canvas-wrap'); if (cw) cw.style.display = '';
    },
    frame() {},
    _test: { httpsUrl, PARTS, FRONT2D, FRONT2D_STD, FRONT2D_SLIM, faceUV, cropRect, boxGeometry, normalizeSkin, loadDefaultSkin, DEFAULT_SKIN_DATA_URL, S, D_PLAYER_GEO, STEVE_GEO, ALEX_GEO, parseGeo, currentGeo, geoCubeGeometry, GAMEBOY_PALETTE, gameboyQuantize, drawFrame, compositePost, modelKey,
      computeBoneWorldMatrices, selectedBoneGeometry, projectEditorPoint,
      editorGizmo, editorGizmoHit, gizmoDragDelta, applyEditorGizmoDrag,
      pickBoneAt, selectedRootBoneNames, setEditorView: (v) => { editorView = v; }, getBoneEdit, isBoneEdited, boneLocalMat, hiddenBoneNames, applyBoneDelta, applyBoneWorldDelta, setBoneVisible, resetBones, undoBoneEdits, redoBoneEdits, beginBoneHistory, endBoneHistory, historySizes: () => ({ undo: undoStack.length, redo: redoStack.length }), validateShaderCode, compileShaderProgram, SHADER_PRESETS, M, eulerMat, pivotMat, cubePivot, cubeWorldMatrix, transformPoint,
      defaultCam, sanitizeCam, activeCam, resolveRenderCam, cameraBasis, panCamera,
      CAM_PITCH_MAX, clampCamPitch, wrapCamYaw, BONE_LIMITS, setPanTool, getPanTool: () => panTool, getSpaceHeld: () => spaceHeld,
      editorCamPivot: () => editorView ? editorView.pivotModel : null, previewRenderSize, defaultPfpState, serializeProfile, parseProfileData, sanitizeProfileState, sanitizeBoneEdits, applyProfileState, resetAll, syncAllUI, clearLegacyPfpStorage, LEGACY_PFP_STORAGE_KEYS, PFPP_FORMAT, PFPP_VERSION },
  };
})();
