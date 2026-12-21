/**
 * Mode: keyano
 * 4キーのピアノセット。セットごとにスケール・移調・キー割り当て・楽譜を持つ。
 * UI は modes/keyano.html（#keyano-panel）。キー入力はこのモードの間だけ受け付ける。
 */
(function () {
  'use strict';
  window.ModeHandlers = window.ModeHandlers || {};

  const SCALES = {
    "メジャー（イオニアン）": [0,2,4,5,7,9,11],
    "ナチュラルマイナー": [0,2,3,5,7,8,10],
    "ハーモニックマイナー": [0,2,3,5,7,8,11],
    "メロディックマイナー": [0,2,3,5,7,9,11],
    "ドリアン": [0,2,3,5,7,9,10],
    "フリジアン": [0,1,3,5,7,8,10],
    "リディアン": [0,2,4,6,7,9,11],
    "ミクソリディアン": [0,2,4,5,7,9,10],
    "ロクリアン": [0,1,3,5,6,8,10],
    "全音音階": [0,2,4,6,8,10],
    "ペンタトニック メジャー": [0,2,4,7,9],
    "ペンタトニック マイナー": [0,3,5,7,10],
    "ブルース": [0,3,5,6,7,10],
    "陽音階（都節）": [0,2,5,7,9],
    "陰音階": [0,1,5,7,10],
    "沖縄音階": [0,4,5,7,11]
  };
  const SCALE_NAMES = Object.keys(SCALES);
  const CHROM = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
  const LABELS = ["ビット 1","ビット 2","ビット 4","+1オクターブ"];
  const BIT_WEIGHT = [1, 2, 4];
  const BASE = 261.63;
  const KEYS_PER_SET = 4;
  const MAX_SETS = 4;
  const STORAGE_KEY = "fourKeyPianoSettings";
  const SCORE_STORE_KEY = "fourKeyPianoScores";
  const SCORE_SEEDED_KEY = "fourKeyPianoScoresSeeded"; // 投入済みデフォルト名。消した譜面を復活させないため
  const LANE_COLORS = ["#c94a3c", "#4470cc", "#e0b84f", "#4f9a5a"];
  const PAD_TEXT = ["#ffffff", "#ffffff", "#1a1a1a", "#ffffff"];
  const KB_WHITE = 14;
  const KB_BASE = 60;
  const WHITE_PCS = [0, 2, 4, 5, 7, 9, 11];
  const WHITE_IDX = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 };
  const BLACK_LEFT = { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 };
  const SCORE_PLACEHOLDER = "#___\n_#__\n====\n##__\n4321";

  let numSets = 1;
  let sharedCursor = 0; // 譜面進行は全セット共有。進むのは全レーン正しく押せたときだけ
  // 複数セットの追従は拍判定: 拍の区間内に正しい形が揃えばラッチし、
  // 次の拍で1行だけ進む。進んだ直後に押しっぱなしの形が次の行と
  // 一致していても、新しい押下/離しイベントが無い限りラッチしないので、
  // 別レーンを先に離しただけで次へ進むことはない。
  let beatTimer = null;
  let beatNextAt = 0; // 次の拍判定時刻（performance.now ms）
  let beatLatched = false;
  let beatLatchedCursor = -1;
  let beatIdleTicks = 0;
  // 拍より先に次の行を弾いた場合の先行入力。ラッチ済みの行の間に
  // 新しい押下で次の行の形が揃ったら覚えておき、拍で進んだ直後に
  // その行をラッチ済みにする（速く弾いた入力を捨てない）。
  // 押しっぱなしのまま形が合っただけ（新しい押下なし）では覚えないので、
  // 別レーンを先に離しただけで進むことはない。
  let beatQueuedCursor = -1;
  let beatFreshPress = false; // ラッチ後に新しい押下があったか
  function resetFollowBeat() {
    if (beatTimer !== null) { clearTimeout(beatTimer); beatTimer = null; }
    beatLatched = false;
    beatLatchedCursor = -1;
    beatIdleTicks = 0;
    beatQueuedCursor = -1;
    beatFreshPress = false;
  }
  let ctx = null;
  let sets = [];
  let active = false;
  let laneRaf = 0;

  const $ = (id) => document.getElementById(id);

  function defaultMap(s) { return [0,1,2,3].map(k => String(s * KEYS_PER_SET + k + 1)); }
  function scaleOf(st) { return SCALES[st.scale]; }
  function semisOf(st, idx) {
    const sc = scaleOf(st), len = sc.length;
    const j = idx - 1;
    const m = ((j % len) + len) % len;
    const oct = Math.floor(j / len);
    return sc[m] + 12 * oct + st.transpose;
  }
  function nameOf(semis) {
    const oct = 4 + Math.floor(semis / 12);
    return CHROM[((semis % 12) + 12) % 12] + oct;
  }
  function calcIdx(st) {
    let v = 0;
    for (let i = 0; i < 3; i++) if (st.held[i]) v += BIT_WEIGHT[i];
    return v + (st.held[3] ? scaleOf(st).length : 0);
  }
  function maxIdx(st) { return 7 + scaleOf(st).length; }
  function bitsIdx(st) {
    let v = 0;
    for (let i = 0; i < 3; i++) if (st.held[i]) v += BIT_WEIGHT[i];
    return v;
  }
  // 押下状態から鳴らす音の一覧（主音 C4 からの半音数）。メロディは1音。
  // 和音は本家 Keyano のボイシング（follow.js の shapeVoicing）に合わせる:
  // ルートを1オクターブ下にベースとして置き、構成音は -3〜+8 の範囲に折り畳む。
  // 例 C: [-12,0,4,7]、Dm: [-10,2,5,-3]、Am: [-3,0,4]（ベースと重なる音は省く）。
  // 4キー目（緑）を足すと七の音が加わり、緑だけのときは III7
  // （Cメジャーなら E7 = E G# B D、Em7 ではない）になる。
  function semisFor(st, idx, green) {
    const len = scaleOf(st).length;
    if (!st.chord) {
      const i = idx + (green ? len : 0);
      return i === 0 ? [] : [semisOf(st, i)];
    }
    if (idx === 0 && !green) return [];
    if (len < 3) { // 度数が足りないスケールは従来の度数積み
      const degs = idx === 0 ? [3, 5, 7, 9] : [idx, idx + 2, idx + 4].concat(green ? [idx + 6] : []);
      return degs.map(d => semisOf(st, d));
    }
    if (idx === 0) { // 緑のみ: III7（ドミナントセブンス）。本家の並びを3度の位置に合わせる
      const root = semisOf(st, 3) - st.transpose;
      return [-8, 4, -1, 2, 8].map(v => v + (root - 4) + st.transpose);
    }
    const degs = [idx, idx + 2, idx + 4];
    if (green) degs.push(idx + 6);
    const pcs = degs.map(d => {
      const s = semisOf(st, d) - st.transpose;
      return ((s % 12) + 12) % 12;
    });
    const upper = pcs.map(pc => ((pc + 3) % 12) - 3);
    const voicing = [];
    [pcs[0] - 12].concat(upper).forEach(v => { if (!voicing.includes(v)) voicing.push(v); });
    return voicing.map(v => v + st.transpose);
  }
  function heldSemis(st) { return semisFor(st, bitsIdx(st), st.held[3]); }

  function flash(msg) {
    const el = $("kp-saveMsg");
    el.textContent = msg;
    clearTimeout(flash._t);
    flash._t = setTimeout(() => { el.textContent = ""; }, 2500);
  }

  // ---------- 保存 / 読み込み ----------
  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(currentData()));
      flash("保存しました");
    } catch (e) {
      flash("保存できませんでした（ローカルストレージが使えない環境です）");
    }
  }

  // 設定データ（保存形式）を現在のセットへ反映する。設定読み込みと譜面ストア共用
  function applyData(d) {
    if (typeof d.volume === "number") setVolume(d.volume, false);
    if (typeof d.release === "number") setRelease(d.release, false);
    setNumSets(Number(d.numSets) || 1);
    const legacyScore = typeof d.score === "string" ? d.score : null; // 旧形式（楽譜が1つ）
    (d.sets || []).slice(0, numSets).forEach((s, i) => {
      const st = sets[i];
      if (SCALES[s.scale]) st.scale = s.scale;
      st.transpose = Math.min(12, Math.max(-12, Number(s.transpose) || 0));
      if (Array.isArray(s.map) && s.map.length === KEYS_PER_SET) st.map = s.map.map(String);
      if (typeof s.score === "string") st.score.text = s.score;
      else if (i === 0 && legacyScore !== null) st.score.text = legacyScore;
      if (s.bpm) st.score.bpm = Math.min(300, Math.max(30, Number(s.bpm) || 120));
      if (typeof s.auto === "boolean") st.score.auto = s.auto;
      if (typeof s.chord === "boolean") st.chord = s.chord;
      applyToUi(st);
    });
    sharedCursor = 0; resetFollowBeat();
    syncCursors();
  }

  function currentData() {
    return {
      numSets,
      volume: volumePct,
      release: releaseSec,
      sets: sets.map(st => ({
        scale: st.scale,
        transpose: st.transpose,
        map: st.map.slice(),
        score: st.score.text,
        bpm: st.score.bpm,
        auto: st.score.auto,
        chord: st.chord
      }))
    };
  }

  function loadSettings(silent) {
    let raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); }
    catch (e) { if (!silent) flash("読み込めませんでした（ローカルストレージが使えない環境です）"); return false; }
    if (!raw) { if (!silent) flash("保存された設定がありません"); return false; }
    try {
      applyData(JSON.parse(raw));
      if (!silent) flash("読み込みました");
      return true;
    } catch (e) {
      if (!silent) flash("設定データが壊れているため読み込めませんでした");
      return false;
    }
  }

  // ---------- 譜面ストア ----------
  // 1エントリ = セット数 + セットごとのスケール/移調/モード/BPM/譜面/キー割り当て一式。
  // 旧デフォルト（延長ノーツ適用前）。移行判定にだけ使う。
  const TWINKLE_MELODY_OLD = [
    "#___", "#___", "#_#_", "#_#_", "_##_", "_##_", "#_#_", "____", "====",
    "__#_", "__#_", "##__", "##__", "_#__", "_#__", "#___", "____", "====",
    "#_#_", "#_#_", "__#_", "__#_", "##__", "##__", "_#__", "____", "====",
    "#_#_", "#_#_", "__#_", "__#_", "##__", "##__", "_#__", "____", "====",
    "#___", "#___", "#_#_", "#_#_", "_##_", "_##_", "#_#_", "____", "====",
    "__#_", "__#_", "##__", "##__", "_#__", "_#__", "#___", "____"
  ].join("\n");
  // フレーズ末尾の2拍音（音符行+休符行）は延長ノーツ（数字=拍数）で書く。
  const TWINKLE_MELODY = [
    "#___", "#___", "#_#_", "#_#_", "_##_", "_##_", "2_2_", "____", "====",
    "__#_", "__#_", "##__", "##__", "_#__", "_#__", "2___", "____", "====",
    "#_#_", "#_#_", "__#_", "__#_", "##__", "##__", "_2__", "____", "====",
    "#_#_", "#_#_", "__#_", "__#_", "##__", "##__", "_2__", "____", "====",
    "#___", "#___", "#_#_", "#_#_", "_##_", "_##_", "2_2_", "____", "====",
    "__#_", "__#_", "##__", "##__", "_#__", "_#__", "2___", "____"
  ].join("\n");
  const TWINKLE_CHORD_OLD = [
    "#___", "____", "#___", "____", "__#_", "____", "#___", "____", "====",
    "__#_", "____", "#___", "____", "#_##", "____", "#___", "____", "====",
    "#___", "____", "__#_", "____", "#___", "____", "#_##", "____", "====",
    "#___", "____", "__#_", "____", "#___", "____", "#_##", "____", "====",
    "#___", "____", "#___", "____", "__#_", "____", "#___", "____", "====",
    "__#_", "____", "#___", "____", "#_##", "____", "#___", "____"
  ].join("\n");
  // 伴奏は2拍ごとに鳴らすので全コードが延長ノーツ（2拍）。
  const TWINKLE_CHORD = [
    "2___", "____", "2___", "____", "__2_", "____", "2___", "____", "====",
    "__2_", "____", "2___", "____", "2_22", "____", "2___", "____", "====",
    "2___", "____", "__2_", "____", "2___", "____", "2_22", "____", "====",
    "2___", "____", "__2_", "____", "2___", "____", "2_22", "____", "====",
    "2___", "____", "2___", "____", "__2_", "____", "2___", "____", "====",
    "__2_", "____", "2___", "____", "2_22", "____", "2___", "____"
  ].join("\n");
  function twinkleEntry() {
    return {
      name: "きらきら星",
      savedAt: 0,
      data: {
        numSets: 2,
        sets: [
          // 左がコード（和音）、右がメロディ
          { scale: SCALE_NAMES[0], transpose: 0, map: defaultMap(0), score: TWINKLE_CHORD, bpm: 100, auto: true, chord: true },
          { scale: SCALE_NAMES[0], transpose: 0, map: defaultMap(1), score: TWINKLE_MELODY, bpm: 100, auto: true, chord: false }
        ]
      }
    };
  }
  // Never Gonna Give You Up（サビ、Cメジャー、BPM113）。旧名「例のあれ」。
  // 左コード Fmaj7-G7-Em7-Am7（2拍ずつ）、右メロディ。全48ステップ。
  const RICK_CHORD = [
    "__22", "____", "2_22", "____", "22_2", "____", "_222", "____", "====",
    "__22", "____", "2_22", "____", "22_2", "____", "_222", "____", "====",
    "__22", "____", "2_22", "____", "22_2", "____", "_222", "____", "====",
    "__22", "____", "2_22", "____", "22_2", "____", "_222", "____", "====",
    "__22", "____", "2_22", "____", "22_2", "____", "_222", "____", "====",
    "__22", "____", "2_22", "____", "22_2", "____", "_222", "____"
  ].join("\n");
  const RICK_MELODY = [
    "#_#_", "_##_", "#__#", "_##_", "##_#", "##_#", "_2_2", "____", "====",
    "#_#_", "_##_", "#__#", "_##_", "_#_#", "_#_#", "#__#", "_22_", "====",
    "#_#_", "_##_", "#__#", "_##_", "_#_#", "###_", "#_#_", "2__2", "====",
    "#_#_", "_##_", "#__#", "_##_", "##_#", "##_#", "_2_2", "____", "====",
    "#_#_", "_##_", "#__#", "_##_", "#_##", "###_", "#__#", "_22_", "====",
    "#_#_", "_##_", "#__#", "_##_", "_#_#", "###_", "#_#_", "2__2"
  ].join("\n");
  const RICK_NAME = "Never Gonna Give You Up";
  const RICK_OLD_NAME = "例のあれ";
  function rickEntry() {
    return {
      name: RICK_NAME,
      savedAt: 0,
      data: {
        numSets: 2,
        sets: [
          { scale: SCALE_NAMES[0], transpose: 0, map: defaultMap(0), score: RICK_CHORD, bpm: 113, auto: true, chord: true },
          { scale: SCALE_NAMES[0], transpose: 0, map: defaultMap(1), score: RICK_MELODY, bpm: 113, auto: true, chord: false }
        ]
      }
    };
  }
  // Summer（久石譲、MIDIから簡略化。左コード・右メロディ、Dメジャー移調+2、
  // 0.5拍ステップでBPM180、全432ステップ。左手アルペジオは2拍に1和音へ集約）。
  const SUMMER_CHORD = [
    "_44_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4___", "____", "____", "____", "====",
    "_44_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4___", "____", "____", "____", "====",
    "_44_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4___", "____", "____", "____", "====",
    "_44_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "44__", "____", "____", "____", "_44_", "____", "____", "____", "====",
    "_4__", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "8_8_", "____", "____", "____", "____", "____", "____", "____", "====",
    "_44_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4___", "____", "____", "____", "====",
    "_44_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "44__", "____", "____", "____", "_44_", "____", "____", "____", "====",
    "_4__", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "_44_", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "_44_", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "_4_4", "____", "____", "____", "====",
    "4___", "____", "____", "____", "_4_4", "____", "____", "____", "====",
    "4___", "____", "____", "____", "_4_4", "____", "____", "____", "====",
    "4___", "____", "____", "____", "_4_4", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "4_44", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "__44", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "4_44", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "__44", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4_44", "____", "____", "____", "====",
    "4___", "____", "____", "____", "__44", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4_44", "____", "____", "____", "====",
    "4___", "____", "____", "____", "__44", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "44_4", "____", "____", "____", "_88_", "____", "____", "____", "====",
    "____", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4_44", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "_44_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4___", "____", "____", "____", "====",
    "_44_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "44__", "____", "____", "____", "_44_", "____", "____", "____", "====",
    "_4__", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "_44_", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "_44_", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "_44_", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "__44", "____", "____", "____", "====",
    "4___", "____", "____", "____", "____", "____", "____", "____"
  ].join("\n");
  const SUMMER_MELODY = [
    "____", "____", "____", "____", "____", "____", "____", "____", "====",
    "____", "____", "____", "____", "____", "____", "____", "____", "====",
    "____", "____", "____", "____", "____", "____", "____", "____", "====",
    "____", "____", "____", "____", "____", "____", "#__#", "##_#", "====",
    "_#_#", "#__#", "____", "____", "____", "____", "#__#", "##_#", "====",
    "_#_#", "_#_#", "##_#", "22_2", "____", "____", "#__#", "##_#", "====",
    "_#_#", "#__#", "____", "____", "____", "____", "#__#", "##_#", "====",
    "_#_#", "_#_#", "#_##", "22_2", "____", "____", "##_#", "__##", "====",
    "#_##", "#_##", "____", "#_##", "#_##", "##_#", "____", "__##", "====",
    "#_##", "#_##", "____", "#_##", "#_##", "##_#", "____", "_#_#", "====",
    "##_#", "##_#", "____", "##_#", "##_#", "_###", "_###", "#__#", "====",
    "_2_2", "____", "_#_#", "_#_#", "_#_#", "###_", "#__#", "##_#", "====",
    "_#_#", "#__#", "____", "____", "____", "____", "#__#", "##_#", "====",
    "_#_#", "_#_#", "##_#", "22_2", "____", "____", "#__#", "##_#", "====",
    "_#_#", "#__#", "____", "____", "____", "____", "#__#", "##_#", "====",
    "_#_#", "_#_#", "#_##", "22_2", "____", "____", "##_#", "__##", "====",
    "#_##", "#_##", "____", "#_##", "#_##", "##_#", "____", "__##", "====",
    "#_##", "#_##", "____", "#_##", "#_##", "##_#", "____", "_#_#", "====",
    "##_#", "##_#", "____", "##_#", "22_2", "____", "_###", "#__#", "====",
    "2__2", "____", "#__#", "#_#_", "44__", "____", "____", "____", "====",
    "22__", "____", "#___", "##__", "_4__", "____", "____", "____", "====",
    "2_2_", "____", "#_#_", "_#__", "2_2_", "____", "#_#_", "_#__", "====",
    "2_2_", "____", "#_#_", "_#__", "_4__", "____", "____", "____", "====",
    "#_##", "_#_#", "#_##", "#__#", "#_##", "_#_#", "#_##", "#__#", "====",
    "#_##", "_#_#", "#_##", "#__#", "#_##", "_#_#", "#_##", "#__#", "====",
    "#_##", "_#_#", "#_##", "#__#", "#_##", "_#_#", "#_##", "#__#", "====",
    "#_##", "_#_#", "#_##", "#__#", "#_##", "_#_#", "#_##", "#__#", "====",
    "#__#", "#_##", "#__#", "__##", "#__#", "#_##", "#__#", "__##", "====",
    "#__#", "#_##", "#__#", "__##", "#__#", "#_##", "#__#", "__##", "====",
    "#__#", "#_##", "#__#", "__##", "#__#", "#_##", "#__#", "__##", "====",
    "#__#", "#_##", "#__#", "__##", "#__#", "#_##", "#__#", "__##", "====",
    "#_##", "_#_#", "#_##", "#__#", "#_##", "_#_#", "#_##", "#__#", "====",
    "#_##", "_#_#", "#_##", "#__#", "#_##", "_#_#", "#_##", "#__#", "====",
    "#_##", "_#_#", "#_##", "#__#", "#_##", "_#_#", "#_##", "#__#", "====",
    "#_##", "_#_#", "#_##", "#__#", "#_##", "_#_#", "#_##", "#__#", "====",
    "#_##", "#_##", "____", "#_##", "#_##", "##_#", "____", "__##", "====",
    "#_##", "#_##", "____", "#_##", "#_##", "##_#", "____", "_#_#", "====",
    "##_#", "##_#", "____", "##_#", "##_#", "_###", "_###", "#__#", "====",
    "_2_2", "____", "_#_#", "_#_#", "_#_#", "###_", "#__#", "##_#", "====",
    "_#_#", "#__#", "____", "____", "____", "____", "#__#", "##_#", "====",
    "_#_#", "_#_#", "##_#", "22_2", "____", "____", "#__#", "##_#", "====",
    "_#_#", "#__#", "____", "____", "____", "____", "#__#", "##_#", "====",
    "_#_#", "_#_#", "#_##", "22_2", "____", "____", "##_#", "__##", "====",
    "#_##", "#_##", "____", "#_##", "#_##", "##_#", "____", "__##", "====",
    "#_##", "#_##", "____", "#_##", "#_##", "##_#", "____", "_#_#", "====",
    "##_#", "##_#", "____", "##_#", "22_2", "____", "_###", "#__#", "====",
    "2__2", "____", "2__2", "____", "3333", "____", "____", "#_##", "====",
    "22_2", "____", "#___", "##__", "_2__", "____", "#__#", "##_#", "====",
    "_#_#", "#__#", "2__2", "____", "3333", "____", "____", "#_##", "====",
    "_222", "____", "###_", "_#__", "__#_", "_#__", "#__#", "##_#", "====",
    "_#_#", "#__#", "2__2", "____", "3333", "____", "____", "#_##", "====",
    "22_2", "____", "#___", "##__", "_2__", "____", "#__#", "##_#", "====",
    "_#_#", "#__#", "____", "____", "_##_", "#_#_", "____", "__#_", "====",
    "88__", "____", "____", "____", "____", "____", "____", "____"
  ].join("\n");
  const SUMMER_NAME = "Summer（久石譲）";
  function summerEntry() {
    return {
      name: SUMMER_NAME,
      savedAt: 0,
      data: {
        numSets: 2,
        sets: [
          { scale: SCALE_NAMES[0], transpose: 2, map: defaultMap(0), score: SUMMER_CHORD, bpm: 180, auto: true, chord: true },
          { scale: SCALE_NAMES[0], transpose: 2, map: defaultMap(1), score: SUMMER_MELODY, bpm: 180, auto: true, chord: false }
        ]
      }
    };
  }
  function seededNames() {
    try {
      const d = JSON.parse(localStorage.getItem(SCORE_SEEDED_KEY) || "[]");
      return Array.isArray(d) ? d.filter(n => typeof n === "string") : [];
    } catch (e) { return []; }
  }
  function markSeeded(names) {
    try { localStorage.setItem(SCORE_SEEDED_KEY, JSON.stringify(names)); } catch (e) {}
  }
  // ストア未作成時はデフォルト（きらきら星・Never Gonna Give You Up・Summer）を入れる。
  // 既存ストアには未投入のデフォルトだけ追加する。投入済みフラグがある
  // 名前は、ユーザーが消していても復活させない。同名のユーザー譜面は上書きしない。
  function loadScoreStore() {
    let raw = null;
    try { raw = localStorage.getItem(SCORE_STORE_KEY); } catch (e) { return []; }
    if (raw === null) {
      const seed = [twinkleEntry(), rickEntry(), summerEntry()];
      try { localStorage.setItem(SCORE_STORE_KEY, JSON.stringify(seed)); } catch (e) {}
      markSeeded(seed.map(e => e.name));
      return seed;
    }
    try {
      const d = JSON.parse(raw);
      const list = Array.isArray(d) ? d.filter(e => e && typeof e.name === "string" && e.data) : [];
      // 旧デフォルト（延長ノーツ適用前）のきらきら星は新譜面へ差し替える。
      // 左メロディ/右和音の旧順序でも左和音/右メロディに揃える。
      // 譜面かモードが編集されていたらユーザーのものとして触らない。
      let migrated = false;
      list.forEach(e => {
        const sets = e.name === "きらきら星" && e.data && Array.isArray(e.data.sets) ? e.data.sets : null;
        if (!sets || sets.length !== 2) return;
        const [a, b] = sets;
        const sameScore = (s, ref) => s && typeof s.score === "string" && s.score.trim() === ref;
        const oldLeftChord = sameScore(a, TWINKLE_CHORD_OLD) && a.chord === true &&
          sameScore(b, TWINKLE_MELODY_OLD) && b.chord === false;
        const oldLeftMelody = sameScore(a, TWINKLE_MELODY_OLD) && a.chord === false &&
          sameScore(b, TWINKLE_CHORD_OLD) && b.chord === true;
        if (oldLeftChord || oldLeftMelody) {
          a.score = TWINKLE_CHORD; a.chord = true;
          b.score = TWINKLE_MELODY; b.chord = false;
          migrated = true;
        }
      });
      // Never Gonna Give You Up（旧名「例のあれ」）の移行と追加。
      // 未編集の旧名エントリは新名へ改名する。新名のエントリが既にある場合や
      // 旧名エントリが編集済みの場合は上書きせず、そのまま残す。
      // 投入済みフラグ（旧名・新名どちらでも）は消した譜面を復活させない。
      const seeded = seededNames();
      const wasSeeded = seeded.includes(RICK_OLD_NAME) || seeded.includes(RICK_NAME);
      const oldEntry = list.find(e => e.name === RICK_OLD_NAME);
      const hasNew = list.some(e => e.name === RICK_NAME);
      const oldSets = oldEntry && oldEntry.data && Array.isArray(oldEntry.data.sets) ? oldEntry.data.sets : null;
      const oldUnmodified = !!oldSets && oldSets.length === 2 &&
        oldSets[0] && typeof oldSets[0].score === "string" && oldSets[0].score.trim() === RICK_CHORD && oldSets[0].chord === true &&
        oldSets[1] && typeof oldSets[1].score === "string" && oldSets[1].score.trim() === RICK_MELODY && oldSets[1].chord === false;
      if (oldEntry && oldUnmodified && !hasNew) {
        oldEntry.name = RICK_NAME;
        migrated = true;
      } else if (!oldEntry && !hasNew && !wasSeeded) {
        list.push(rickEntry());
        migrated = true;
      } else if (oldEntry && !oldUnmodified && !hasNew && !wasSeeded) {
        // 投入前にユーザーが作った同名譜面。触らずに、正式名のプリセットを別に足す。
        list.push(rickEntry());
        migrated = true;
      }
      // Summer の追加。未投入で同名が無ければ足す。同名のユーザー譜面は上書きせず、
      // 投入済みフラグがあれば消していても復活させない。
      const summerSeeded = seeded.includes(SUMMER_NAME);
      if (!list.some(e => e.name === SUMMER_NAME) && !summerSeeded) {
        list.push(summerEntry());
        migrated = true;
      }
      const nextSeeded = seeded.filter(n => n !== RICK_OLD_NAME && n !== RICK_NAME && n !== SUMMER_NAME)
        .concat(RICK_NAME, SUMMER_NAME);
      if (JSON.stringify(nextSeeded) !== JSON.stringify(seeded)) markSeeded(nextSeeded);
      if (migrated) {
        try { localStorage.setItem(SCORE_STORE_KEY, JSON.stringify(list)); } catch (e) {}
      }
      return list;
    } catch (e) { return []; }
  }
  function saveScoreStore(list) {
    try { localStorage.setItem(SCORE_STORE_KEY, JSON.stringify(list)); return true; }
    catch (e) { flash("譜面ストアに保存できませんでした"); return false; }
  }

  // 譜面ストアの読み込みは現在のセットへその場で反映する。
  // セット数は変えない（足りなければ何も変えずに知らせる）し、再構築もしないので
  // キー割り当てや、譜面より多い分のセットの設定は消えない。
  function loadScoreEntry(entry) {
    const d = (entry && entry.data) || {};
    const entrySets = Array.isArray(d.sets) ? d.sets : [];
    const required = Math.min(MAX_SETS, Math.max(1, Number(d.numSets) || entrySets.length || 1, entrySets.length));
    if (numSets < required) {
      flash("セット数が足りません（必要: " + required + "）");
      return false;
    }
    entrySets.slice(0, required).forEach((s, i) => {
      const st = sets[i];
      if (!st || !s) return;
      stopScoreSet(st);
      if (SCALES[s.scale]) st.scale = s.scale;
      if (typeof s.transpose === "number") st.transpose = Math.min(12, Math.max(-12, s.transpose));
      if (typeof s.score === "string") st.score.text = s.score;
      if (s.bpm) st.score.bpm = Math.min(300, Math.max(30, Number(s.bpm) || 120));
      if (typeof s.auto === "boolean") st.score.auto = s.auto;
      if (typeof s.chord === "boolean") st.chord = s.chord;
      // キー割り当て（st.map）は現在の設定を保持する
      applyToUi(st);
    });
    sharedCursor = 0; resetFollowBeat();
    syncCursors();
    return true;
  }

  let storeUi = null;
  function buildScoreStore() {
    const anchor = $("kp-sets");
    if (!anchor || !anchor.parentNode) return;
    const box = document.createElement("div");
    box.className = "kp-store kp-sub";
    box.style.cssText = "display:flex;flex-direction:column;gap:6px;align-items:center;font-size:13px;width:100%;max-width:720px;";
    const row = document.createElement("div");
    row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center;";
    const label = document.createElement("span");
    label.textContent = "譜面ストア";
    label.className = "kp-ink";
    label.style.cssText = "font-weight:500;";
    const nameInp = document.createElement("input");
    nameInp.type = "text";
    nameInp.placeholder = "譜面の名前";
    nameInp.style.cssText = "width:160px;";
    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.textContent = "現在の構成を保存";
    row.appendChild(label);
    row.appendChild(nameInp);
    row.appendChild(saveBtn);
    box.appendChild(row);
    const listEl = document.createElement("div");
    listEl.style.cssText = "display:flex;flex-direction:column;gap:4px;width:100%;";
    box.appendChild(listEl);
    anchor.parentNode.insertBefore(box, anchor);
    storeUi = { box, nameInp, listEl };

    saveBtn.addEventListener("click", () => {
      const name = nameInp.value.trim() || "無題の譜面";
      const list = loadScoreStore();
      const entry = { name, savedAt: Date.now(), data: currentData() };
      const i = list.findIndex(e => e.name === name);
      if (i >= 0) list[i] = entry; else list.push(entry);
      if (saveScoreStore(list)) {
        flash("譜面「" + name + "」を保存しました");
        nameInp.value = "";
        renderScoreStore();
      }
    });
    renderScoreStore();
  }

  function renderScoreStore() {
    if (!storeUi) return;
    const list = loadScoreStore();
    storeUi.listEl.innerHTML = "";
    if (!list.length) {
      const empty = document.createElement("div");
      empty.textContent = "保存された譜面はありません";
      empty.style.cssText = "text-align:center;";
      storeUi.listEl.appendChild(empty);
      return;
    }
    list.forEach(entry => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap;";
      const name = document.createElement("span");
      name.className = "kp-ink";
      name.textContent = entry.name;
      const meta = document.createElement("span");
      const n = Math.min(MAX_SETS, Math.max(1, Number(entry.data.numSets) || 1));
      meta.textContent = "(" + n + "セット)";
      const loadBtn = document.createElement("button");
      loadBtn.type = "button";
      loadBtn.textContent = "読み込み";
      loadBtn.addEventListener("click", () => {
        if (loadScoreEntry(entry)) flash("譜面「" + entry.name + "」を読み込みました");
      });
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.textContent = "削除";
      delBtn.addEventListener("click", () => {
        const next = loadScoreStore().filter(e => e.name !== entry.name);
        if (saveScoreStore(next)) {
          flash("譜面「" + entry.name + "」を削除しました");
          renderScoreStore();
        }
      });
      row.appendChild(name);
      row.appendChild(meta);
      row.appendChild(loadBtn);
      row.appendChild(delBtn);
      storeUi.listEl.appendChild(row);
    });
  }

  function applyToUi(st) {
    st.sel.value = st.scale;
    if (st.modeSel) st.modeSel.value = st.chord ? "chord" : "melody";
    st.tr.value = st.transpose;
    st.el.querySelectorAll(".kp-mapInp").forEach((inp, k) => { inp.value = st.map[k]; });
    rebuildKb(st);
    refreshLabels(st);
    show(st);
    syncScoreUi(st);
  }

  function setNumSets(v) {
    numSets = Math.min(MAX_SETS, Math.max(1, v));
    $("kp-numSets").value = numSets;
    buildSets();
  }

  // ---------- セットの構築 ----------
  function buildSets() {
    sets.forEach(st => stopScoreSet(st));
    releaseAll();
    const prev = sets;
    const wrap = $("kp-sets");
    wrap.innerHTML = "";
    sets = [];
    for (let s = 0; s < numSets; s++) {
      const st = {
        held: [false,false,false,false], cur: null, chord: false,
        laneBlocks: [[], [], [], []], lane: null,
        map: defaultMap(s), scale: SCALE_NAMES[0], transpose: 0,
        score: { text: "", bpm: 120, auto: true, timers: [], nodes: [], el: null, cursor: 0, playing: false, editing: false, editSel: { line: 0, col: 0 } }
      };
      if (prev[s]) {
        // セット数を変えても既存セットの設定は保持する
        st.chord = !!prev[s].chord;
        if (SCALES[prev[s].scale]) st.scale = prev[s].scale;
        st.transpose = prev[s].transpose || 0;
        if (Array.isArray(prev[s].map)) st.map = prev[s].map.slice();
      }
      if (prev[s] && prev[s].score) {
        st.score.text = prev[s].score.text;
        st.score.bpm = prev[s].score.bpm;
        st.score.auto = prev[s].score.auto;
      }
      sets.push(st);

      const box = document.createElement("div");
      box.className = "kp-card";
      box.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:10px;padding:12px;border:0.5px solid var(--border);border-radius:12px;width:340px;max-width:100%;box-sizing:border-box;";
      const head = document.createElement("div");
      head.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;";
      head.innerHTML = "<div class='kp-ink' style='font-size:15px;font-weight:500;'>セット " + (s + 1) + "</div>";
      const sel = document.createElement("select");
      SCALE_NAMES.forEach(n => { const o = document.createElement("option"); o.value = n; o.textContent = n; sel.appendChild(o); });
      sel.addEventListener("change", e => { st.scale = e.target.value; rebuildKb(st); show(st); });
      const tr = document.createElement("input");
      tr.type = "number"; tr.min = -12; tr.max = 12; tr.value = st.transpose; tr.style.cssText = "width:48px;";
      tr.addEventListener("change", e => {
        let v = parseInt(e.target.value, 10); if (isNaN(v)) v = 0;
        st.transpose = Math.min(12, Math.max(-12, v)); e.target.value = st.transpose; rebuildKb(st); show(st);
      });
      head.appendChild(sel);
      const trl = document.createElement("label");
      trl.style.cssText = "font-size:13px;";
      trl.className = "kp-sub";
      trl.textContent = "移調 ";
      trl.appendChild(tr);
      head.appendChild(trl);
      const modeSel = document.createElement("select");
      [["melody", "メロディ"], ["chord", "和音"]].forEach(([v, label]) => {
        const o = document.createElement("option"); o.value = v; o.textContent = label; modeSel.appendChild(o);
      });
      modeSel.value = st.chord ? "chord" : "melody";
      modeSel.addEventListener("change", e => {
        st.chord = e.target.value === "chord";
        rebuildKb(st);
        update(st);
      });
      head.appendChild(modeSel);
      box.appendChild(head);

      const pads = document.createElement("div");
      pads.className = "kp-pads";
      pads.dataset.d = "grid";
      pads.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%;";
      for (let k = 0; k < KEYS_PER_SET; k++) {
        const b = document.createElement("button");
        b.className = "kp-pk";
        b.style.cssText = "height:90px;font-size:14px;background:" + LANE_COLORS[k] + ";color:" + PAD_TEXT[k] + ";border:none;border-radius:12px;";
        b.innerHTML = "キー" + (k + 1) + "<br><span style='font-size:12px;'>" + LABELS[k] + "</span><br><span class='kp-lab' style='font-size:12px;'></span>";
        b.addEventListener("pointerdown", e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (_) {} press(st, k); });
        b.addEventListener("pointerup", () => release(st, k));
        b.addEventListener("pointercancel", () => release(st, k));
        b.addEventListener("lostpointercapture", () => release(st, k));
        b.addEventListener("pointerleave", () => release(st, k));
        pads.appendChild(b);
      }
      box.appendChild(pads);
      const bin = document.createElement("div");
      bin.className = "kp-bin kp-sub";
      bin.style.cssText = "font-family:var(--font-mono);font-size:13px;";
      box.appendChild(bin);
      const note = document.createElement("div");
      note.className = "kp-note kp-ink";
      note.style.cssText = "font-size:26px;font-weight:500;min-height:34px;";
      box.appendChild(note);
      const kb = document.createElement("div");
      kb.className = "kp-kb";
      kb.dataset.d = "flex";
      kb.style.cssText = "display:flex;gap:3px;padding:6px;border-radius:12px;overflow-x:auto;max-width:100%;box-sizing:border-box;";
      box.appendChild(kb);
      const mapRow = document.createElement("div");
      mapRow.className = "kp-sub";
      mapRow.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;justify-content:center;font-size:12px;";
      for (let k = 0; k < KEYS_PER_SET; k++) {
        const l = document.createElement("label");
        l.textContent = "キー" + (k + 1) + " ";
        const inp = document.createElement("input");
        inp.type = "text"; inp.maxLength = 1; inp.value = st.map[k]; inp.className = "kp-mapInp";
        inp.style.cssText = "width:32px;text-align:center;";
        inp.addEventListener("input", e => {
          const v = e.target.value.trim();
          if (v) { st.map[k] = v; refreshLabels(st); }
        });
        l.appendChild(inp);
        mapRow.appendChild(l);
      }
      box.appendChild(mapRow);
      box.appendChild(buildScoreBox(st, s));
      // セット数によらず同じ表示形式: レーン表示 + カードをセットごとに並べる
      const unit = document.createElement("div");
      unit.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:16px;max-width:100%;";
      unit.appendChild(buildLaneView(st));
      unit.appendChild(box);
      wrap.appendChild(unit);
      st.el = box;
      st.sel = sel;
      st.tr = tr;
      st.modeSel = modeSel;
      sel.value = st.scale;
      rebuildKb(st);
      refreshLabels(st);
      show(st);
      renderScoreView(st);
      setCursor(st, st.score.cursor || 0); // 読み込み直後から現在行（次に弾く行）を表示
    }
    sharedCursor = 0; resetFollowBeat();
    syncCursors();
    layoutLaneView();
    sizeScoreViews();
  }

  function rebuildKb(st) {
    const kb = st.el.querySelector(".kp-kb");
    kb.innerHTML = "";
    for (let n = st.chord ? -6 : 0; n <= Math.max(maxIdx(st), st.chord ? 13 : 0); n++) {
      const d = document.createElement("div");
      d.dataset.idx = n;
      d.dataset.semis = semisOf(st, n);
      d.style.cssText = "flex:0 0 34px;height:90px;background:#fff;border:1px solid #94a3b8;border-radius:0 0 6px 6px;display:flex;align-items:flex-end;justify-content:center;padding-bottom:6px;font-size:11px;color:#1e293b;box-sizing:border-box;transition:background .05s;";
      d.textContent = nameOf(semisOf(st, n));
      kb.appendChild(d);
    }
  }

  function refreshLabels(st) {
    st.el.querySelectorAll(".kp-pk").forEach((b, k) => {
      b.querySelector(".kp-lab").textContent = "[" + st.map[k].toUpperCase() + "]";
    });
  }

  function show(st) {
    const idx = calcIdx(st);
    const bin = (st.held[2] ? 1 : 0) + "" + (st.held[1] ? 1 : 0) + "" + (st.held[0] ? 1 : 0);
    const anyHeld = st.held.some(Boolean);
    const len = scaleOf(st).length;
    const semis = heldSemis(st);
    st.el.querySelector(".kp-bin").textContent = st.chord
      ? "0b" + bin + (bitsIdx(st) === 0 && st.held[3] ? " 緑のみ = III7" : " = " + bitsIdx(st) + "度" + (st.held[3] && bitsIdx(st) ? " + 七の音" : "")) + "（和音）"
      : "0b" + bin + " = " + (idx - (st.held[3] ? len : 0)) + (st.held[3] ? " + 1オクターブ" : "");
    const noteEl = st.el.querySelector(".kp-note");
    noteEl.textContent = semis.map(nameOf).join(" ");
    noteEl.style.fontSize = semis.length > 1 ? "20px" : "26px";
    st.el.querySelectorAll(".kp-kb > div").forEach(d => {
      const on = semis.includes(Number(d.dataset.semis));
      d.style.background = on ? "#378ADD" : "#fff";
      d.style.color = on ? "#fff" : "#1e293b";
    });
  }

  // ---------- 音 ----------
  // 音量（0〜200%）。マスターゲインでまとめて調節し、設定に保存する。
  let masterGain = null;
  let volumePct = 100;
  let volumeUi = null;
  // リリース（離鍵後の余韻の長さ）。すぐ止まると気持ち悪いので既定0.3秒。
  let releaseSec = 0.3;
  let releaseUi = null;
  function ensureCtx() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      masterGain = ctx.createGain();
      masterGain.gain.value = volumePct / 100;
      masterGain.connect(ctx.destination);
    }
    return ctx;
  }
  function setVolume(pct, persist) {
    volumePct = Math.min(200, Math.max(0, Math.round(Number(pct) || 0)));
    if (ctx && masterGain) {
      // 急に変えるとプチノイズになるので滑らかに追従させる
      masterGain.gain.setTargetAtTime(volumePct / 100, ctx.currentTime, 0.02);
    }
    if (volumeUi) {
      volumeUi.slider.value = volumePct;
      volumeUi.label.textContent = "音量 " + volumePct + "%";
    }
    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(currentData())); } catch (e) {}
    }
  }
  function buildVolumeUi() {
    const anchor = $("kp-sets");
    if (!anchor || !anchor.parentNode || volumeUi) return;
    const row = document.createElement("div");
    row.className = "kp-volume kp-sub";
    row.style.cssText = "display:flex;gap:8px;justify-content:center;align-items:center;font-size:13px;";
    const label = document.createElement("span");
    label.className = "kp-ink";
    label.textContent = "音量 " + volumePct + "%";
    const slider = document.createElement("input");
    slider.type = "range"; slider.min = 0; slider.max = 200; slider.step = 1;
    slider.value = volumePct;
    slider.style.cssText = "width:180px;";
    slider.addEventListener("input", () => setVolume(slider.value, true));
    row.appendChild(label);
    row.appendChild(slider);
    const rLabel = document.createElement("span");
    rLabel.className = "kp-ink";
    rLabel.textContent = "リリース " + releaseSec.toFixed(2) + "s";
    const rSlider = document.createElement("input");
    rSlider.type = "range"; rSlider.min = 0.05; rSlider.max = 2; rSlider.step = 0.05;
    rSlider.value = releaseSec;
    rSlider.style.cssText = "width:140px;";
    rSlider.addEventListener("input", () => setRelease(rSlider.value, true));
    row.appendChild(rLabel);
    row.appendChild(rSlider);
    anchor.parentNode.insertBefore(row, anchor);
    volumeUi = { row, label, slider };
    releaseUi = { label: rLabel, slider: rSlider };
  }
  function setRelease(sec, persist) {
    const v = Number(sec);
    releaseSec = Math.min(2, Math.max(0.05, isFinite(v) && v > 0 ? v : 0.3));
    if (releaseUi) {
      releaseUi.slider.value = releaseSec;
      releaseUi.label.textContent = "リリース " + releaseSec.toFixed(2) + "s";
    }
    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(currentData())); } catch (e) {}
    }
  }

  // 破裂音対策: アタックは setTargetAtTime で滑らかに立ち上げ、
  // リリースは現在値から最低40msの音長＋リリース設定ぶんのフェードで落とす。
  // 短く押しすぎても、ゲインが急に切れてプチッと鳴らない。
  const MIN_NOTE_SEC = 0.04;
  // 鳴っている全ボイスの台帳。どの経路で作られた音も、ここに載っていれば
  // releaseAll（モード終了）で必ず止められる。
  const liveVoices = new Set();
  function registerVoice(v) {
    liveVoices.add(v);
    v.o.onended = () => {
      liveVoices.delete(v);
      try { v.g.disconnect(); } catch (e) {}
    };
    return v;
  }
  function holdGain(g, t) {
    if (g.gain.cancelAndHoldAtTime) g.gain.cancelAndHoldAtTime(t);
    else {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(Math.max(g.gain.value, 0.0001), t);
    }
  }
  function fadeOutVoice(v, t, force) {
    if (v.fading) return; // 二重に止めに行かない（stop の上書きで止まらなくなるのを防ぐ）
    v.fading = true;
    const rel = force ? t : Math.max(t, (v.start || t) + MIN_NOTE_SEC);
    // 強制停止（フォーカス喪失等）は長く引きずらない。ただし急停止はしない。
    const fade = force ? Math.min(releaseSec, 0.2) : releaseSec;
    holdGain(v.g, t);
    v.g.gain.exponentialRampToValueAtTime(0.0001, rel + fade);
    try { v.o.stop(rel + fade + 0.03); } catch (e) {}
    // stop が効かなかった場合（先に遅い stop が入っていた等）でも、
    // ゲインを切り離して確実に無音化する見張り。
    const waitMs = Math.max(0, (rel + fade + 0.15 - (ctx ? ctx.currentTime : t)) * 1000);
    setTimeout(() => {
      liveVoices.delete(v);
      try { v.g.disconnect(); } catch (e) {}
      try { v.o.stop(); } catch (e) {}
    }, waitMs);
  }
  function stopNote(st, force) {
    if (!ctx) { st.cur = null; if (force) st.sustain = null; return; }
    const t = ctx.currentTime;
    const sustainVoices = (st.sustain && st.sustain.voices) || [];
    const curIsSustain = !!st.cur && st.cur.length > 0 &&
      st.cur.every(v => sustainVoices.includes(v));
    if (force) {
      // 現在の音も、鳴らし切り中の延長ノーツも全部止める
      const all = new Set([].concat(st.cur || [], sustainVoices));
      all.forEach(v => fadeOutVoice(v, t, true));
      st.cur = null;
      st.sustain = null;
      return;
    }
    if (!st.cur) return; // 延長ノーツはスケジュール済みエンベロープで鳴り切る
    // 延長ノーツ自体が現在の音なら、離鍵で止めずに鳴らし切る。
    if (curIsSustain && t < st.sustain.until) {
      st.cur = null;
      return;
    }
    // 延長中に重ねて押した新しい音は、離鍵でちゃんと止める。
    // （以前はここが延長中扱いで素通りし、速く弾くと音が永遠に残った）
    st.cur.forEach(v => fadeOutVoice(v, t, false));
    st.cur = null;
    // 延長ノーツ側はまだ鳴っているかもしれないので追跡は残す
    if (!st.sustain || t >= st.sustain.until) st.sustain = null;
  }

  // 現在鳴っている音を beats 拍ぶん伸ばす（譜面の数字セル用）。
  // キーを早く離しても、スケジュール済みのエンベロープで鳴り切る。
  function sustainCurrent(st, beats) {
    if (!ctx || !st.cur || !(beats > 1)) return;
    const bpm = Math.min(300, Math.max(30, Number(st.score.bpm) || 120));
    const t = ctx.currentTime;
    const end = t + beats * 60 / bpm;
    const decayStart = Math.max(t + 0.03, end - Math.min(releaseSec, beats * 60 / bpm * 0.5));
    st.cur.forEach(v => {
      if (v.fading) return;
      const vol = v.vol || 0.25;
      holdGain(v.g, t);
      v.g.gain.linearRampToValueAtTime(vol, Math.min(t + 0.015, decayStart));
      v.g.gain.setValueAtTime(vol, decayStart);
      v.g.gain.exponentialRampToValueAtTime(0.0001, end);
      try { v.o.stop(end + 0.05); } catch (e) {}
    });
    st.sustain = { bits: st.held.slice(), until: end, voices: st.cur.slice() };
  }

  function update(st, pressedKey) {
    show(st);
    // 延長中は、キーを離していく途中の形では鳴らし直さない。
    // 新しく押したときだけ次の音を重ねて鳴らす。
    // ただし現在の音が延長ノーツより新しい音なら素通りしない
    // （素通りすると、その音を止める機会が無くなって永遠に鳴る）。
    const curIsSustain = !st.cur || (st.sustain && st.cur.every(v => st.sustain.voices.includes(v)));
    if (pressedKey === undefined && st.sustain && ctx && ctx.currentTime < st.sustain.until &&
        curIsSustain &&
        st.held.every((h, k) => !h || st.sustain.bits[k])) {
      return;
    }
    stopNote(st);
    if (!st.held.some(Boolean)) return;
    // 離鍵で延長ノーツの形に戻っただけなら鳴らし直さない（延長側が鳴っている）
    if (pressedKey === undefined && st.sustain && ctx && ctx.currentTime < st.sustain.until &&
        st.held.every((h, k) => !h || st.sustain.bits[k])) {
      return;
    }
    const semis = heldSemis(st);
    if (!semis.length) return;
    ensureCtx();
    const vol = 0.25 / Math.sqrt(semis.length);
    const t = ctx.currentTime;
    st.cur = semis.map(semi => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "triangle";
      o.frequency.value = BASE * Math.pow(2, semi / 12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.setTargetAtTime(vol, t, 0.004);
      o.connect(g).connect(masterGain);
      o.start(t);
      return registerVoice({ o, g, vol, start: t });
    });
  }

  function press(st, k) {
    if (st.held[k]) return;
    st.held[k] = true;
    st.el.querySelectorAll(".kp-pk")[k].style.transform = "translateY(6px)";
    update(st, k);
    followCheck(true);
    laneOnChange(st, k, true);
  }

  function release(st, k) {
    if (!st.held[k]) return;
    st.held[k] = false;
    st.el.querySelectorAll(".kp-pk")[k].style.transform = "";
    update(st);
    followCheck(false); // 余分なキーを離して形が合った場合も進める
    laneOnChange(st, k, false);
  }

  // フォーカス喪失時: 押しっぱなし状態だけ解放し、音は止めない。
  // 延長ノーツ・自動再生は鳴り続け、押していた音も通常のリリースで余韻を残す。
  // （keyup が届かないままキーが張り付くのを防ぐため）
  function releaseHeldKeys() {
    sets.forEach(st => {
      const wasHeld = st.held.some(Boolean);
      st.laneBlocks.forEach((_, k) => laneOnChange(st, k, false));
      st.held = [false, false, false, false];
      if (st.el) st.el.querySelectorAll(".kp-pk").forEach(b => { b.style.transform = ""; });
      show(st);
      if (wasHeld) stopNote(st); // 強制停止ではなく通常リリース（延長中なら鳴り切る）
    });
  }

  function releaseAll() {
    resetFollowBeat();
    sets.forEach(st => {
      st.laneBlocks.forEach((_, k) => laneOnChange(st, k, false));
      st.held = [false, false, false, false];
      if (st.el) st.el.querySelectorAll(".kp-pk").forEach(b => { b.style.transform = ""; });
      show(st);
      stopNote(st, true);
    });
    // 台帳に残っている音（追跡から外れた延長・自動再生含む）も全部止める
    if (ctx) liveVoices.forEach(v => fadeOutVoice(v, ctx.currentTime, true));
  }

  function onKeyDown(e) {
    if (!active) return;
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    // Ctrl+M で mini 切替（#piano <-> #piano&mini）。入力欄では効かせない（上の判定）
    if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "m") {
      e.preventDefault();
      e.stopImmediatePropagation();
      location.hash = parseMini() ? "#piano" : "#piano&mini";
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // 譜面エディタ操作中はピアノキーとして扱わない（矢印・数字等はエディタ側）
    if (e.target && e.target.closest && e.target.closest(".kp-view") &&
        sets.some(st => st.score.editing)) return;
    const key = e.key.toLowerCase();
    let hit = false;
    sets.forEach(st => st.map.forEach((m, k) => {
      if (m.toLowerCase() === key) { hit = true; press(st, k); }
    }));
    if (hit) { e.preventDefault(); e.stopImmediatePropagation(); }
  }

  function onKeyUp(e) {
    if (!active) return;
    const key = e.key.toLowerCase();
    let hit = false;
    sets.forEach(st => st.map.forEach((m, k) => {
      if (m.toLowerCase() === key) { hit = true; release(st, k); }
    }));
    if (hit) { e.preventDefault(); e.stopImmediatePropagation(); }
  }

  // ---------- 楽譜（セットごと） ----------
  // 1行 = 1音。「#」はキーを押す、「_」は押さない。キー1〜4の重みは 1,2,4,+1オクターブ。
  // 数字 1〜9 は延長ノーツ: キーを押して、その数字の拍数だけ音を伸ばす
  // （残り拍数ではなく、その音自体の長さ。例「4321」+ 休符3行で4拍鳴る）。
  // 行の長さは行内の最大の数字（# だけの行は1拍）。
  // 「====」は区切り、全部「_」の行は休符。
  function parseScore(text) {
    const entries = [];
    const steps = [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim();
      if (!l) continue;
      if (/^=+$/.test(l)) { entries.push({ sep: true }); continue; }
      if (!/^[#_1-9]{4}$/.test(l)) {
        return { error: (i + 1) + "行目は「#___」や「4321」のように#・_・数字(1〜9)を4文字で書いてください", entries, steps };
      }
      const cells = [...l];
      const bits = cells.map(c => (c === "_" ? 0 : 1));
      const dur = Math.max(1, ...cells.map(c => (c >= "1" && c <= "9" ? Number(c) : 1)));
      const step = { bits, cells, dur };
      entries.push({ sep: false, bits, cells, dur, step: steps.length });
      steps.push(step);
    }
    return { entries, steps };
  }

  // 楽譜欄の高さ: パネル（画面）の残り全部。画面全体はスクロールしないので位置は固定
  const SCORE_BOTTOM_GAP = 72; // 下部の反転/リセットバー分
  function sizeScoreViews() {
    const panel = $("keyano-panel");
    if (!panel || panel.classList.contains("hidden")) return;
    const pr = panel.getBoundingClientRect();
    sets.forEach(st => {
      const v = st.score && st.score.el && st.score.el.view;
      if (!v) return;
      const top = v.getBoundingClientRect().top - pr.top;
      // miniでは下部バーが無いので画面下まで伸ばす
      const gap = document.body.classList.contains("kp-mini") ? 8 : SCORE_BOTTOM_GAP;
      const h = Math.max(120, Math.floor(panel.clientHeight - top - gap));
      v.style.height = h + "px";
      sizeLongTails(st);
    });
  }

  function buildScoreBox(st, s) {
    const box = document.createElement("div");
    box.className = "kp-score";
    box.style.cssText = "width:100%;display:flex;flex-direction:column;gap:6px;border-top:0.5px solid var(--border);padding-top:10px;margin-top:4px;box-sizing:border-box;";
    const titleRow = document.createElement("div");
    titleRow.className = "kp-score-head";
    titleRow.style.cssText = "display:flex;align-items:center;justify-content:center;gap:10px;";
    const title = document.createElement("div");
    title.className = "kp-ink";
    title.style.cssText = "font-size:14px;font-weight:500;";
    title.textContent = "楽譜（セット " + (s + 1) + "）";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "kp-edit-btn";
    editBtn.textContent = "編集";
    editBtn.style.cssText = "font-size:12px;padding:2px 10px;border-radius:999px;cursor:pointer;";
    titleRow.appendChild(title);
    titleRow.appendChild(editBtn);
    box.appendChild(titleRow);

    const ctl = document.createElement("div");
    ctl.className = "kp-sub";
    ctl.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center;font-size:13px;";
    const bpm = document.createElement("input");
    bpm.type = "number"; bpm.min = 30; bpm.max = 300; bpm.style.cssText = "width:64px;";
    const bpmL = document.createElement("label");
    bpmL.textContent = "BPM ";
    bpmL.appendChild(bpm);
    const auto = document.createElement("input");
    auto.type = "checkbox";
    const autoL = document.createElement("label");
    autoL.appendChild(auto);
    autoL.appendChild(document.createTextNode(" オートスクロール"));
    const play = document.createElement("button");
    play.type = "button"; play.textContent = "再生";
    const stop = document.createElement("button");
    stop.type = "button"; stop.textContent = "停止";
    ctl.appendChild(bpmL); ctl.appendChild(autoL); ctl.appendChild(play); ctl.appendChild(stop);
    box.appendChild(ctl);

    // エディタ用ツールバー（編集モードのときだけ表示。miniでも出す）
    const editorBar = document.createElement("div");
    editorBar.className = "kp-editor-bar kp-sub";
    editorBar.style.cssText = "display:none;flex-wrap:wrap;gap:6px;justify-content:center;align-items:center;font-size:12px;";
    const editorBtns = {};
    [["addRow", "行追加"], ["addSep", "区切り追加"], ["delRow", "行削除"], ["clear", "クリア"]].forEach(([id, label]) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = label;
      b.style.cssText = "font-size:12px;padding:2px 10px;border-radius:999px;cursor:pointer;";
      editorBar.appendChild(b);
      editorBtns[id] = b;
    });
    const editorHint = document.createElement("span");
    editorHint.textContent = "クリック:#切替 / Shift+クリック・右クリック:拍数 / 矢印:移動 Space:切替 数字:拍数 Enter:行追加 Del:行削除";
    editorBar.appendChild(editorHint);
    box.appendChild(editorBar);

    const msg = document.createElement("div");
    msg.className = "kp-sub";
    msg.style.cssText = "font-size:13px;min-height:18px;text-align:center;";
    box.appendChild(msg);

    const wrap = document.createElement("div");
    wrap.className = "kp-score-wrap";
    wrap.style.cssText = "position:relative;";
    const view = document.createElement("div");
    view.className = "kp-view";
    view.tabIndex = 0;
    view.style.cssText = "position:relative;height:300px;overflow-y:auto;scroll-behavior:smooth;border-radius:8px;padding:6px;box-sizing:border-box;";
    wrap.appendChild(view);
    // 現在位置を示す半透明のバー（楽譜を手でスクロールしても、現在の行の位置に残る）
    const bar = document.createElement("div");
    bar.className = "kp-bar";
    bar.style.cssText = "position:absolute;left:0;right:0;top:0;height:30px;border-radius:8px;pointer-events:none;display:none;z-index:1;";
    wrap.appendChild(bar);
    box.appendChild(wrap);

    const ta = document.createElement("textarea");
    ta.rows = 5; ta.spellcheck = false;
    ta.placeholder = SCORE_PLACEHOLDER;
    ta.style.cssText = "width:100%;font-family:var(--font-mono);font-size:14px;box-sizing:border-box;display:none;";
    box.insertBefore(ta, wrap);
    editBtn.addEventListener("click", () => setEditing(st, !st.score.editing));

    bpm.value = st.score.bpm;
    auto.checked = st.score.auto;
    ta.value = st.score.text;
    st.score.el = { box, ta, view, msg, bpm, auto, wrap, bar, editBtn, editorBar };
    view.addEventListener("scroll", () => updateBar(st), { passive: true });
    view.addEventListener("click", e => onEditorClick(st, e));
    view.addEventListener("contextmenu", e => onEditorClick(st, e));
    view.addEventListener("keydown", e => onEditorKey(st, e));
    editorBtns.addRow.addEventListener("click", () => editorInsertLine(st, "____"));
    editorBtns.addSep.addEventListener("click", () => editorInsertLine(st, "===="));
    editorBtns.delRow.addEventListener("click", () => editorDeleteLine(st));
    editorBtns.clear.addEventListener("click", () => applyEditorLines(st, []));
    ta.addEventListener("input", () => { st.score.text = ta.value; sharedCursor = 0; resetFollowBeat(); renderScoreView(st); syncCursors(); });
    bpm.addEventListener("change", () => {
      st.score.bpm = Math.min(300, Math.max(30, Number(bpm.value) || 120));
      bpm.value = st.score.bpm;
    });
    auto.addEventListener("change", () => { st.score.auto = auto.checked; });
    play.addEventListener("click", () => playScoreSet(st));
    stop.addEventListener("click", () => { stopScoreSet(st, "停止しました"); sharedCursor = 0; resetFollowBeat(); syncCursors(); });
    return box;
  }

  function syncScoreUi(st) {
    const el = st.score.el;
    if (!el) return;
    el.ta.value = st.score.text;
    el.bpm.value = st.score.bpm;
    el.auto.checked = st.score.auto;
    renderScoreView(st);
    setCursor(st, st.score.cursor || 0);
  }

  // 延長ノーツの表示: 数字セルから拍数ぶん下へ尾を伸ばす（行は1拍グリッドのまま）
  (function injectLongNoteCss() {
    const style = document.createElement("style");
    style.id = "kp-long-css";
    style.textContent = [
      ".kp-row { position:relative; }",
      ".kp-cell { position:relative; }",
      ".kp-tail { position:absolute; left:50%; transform:translateX(-50%); top:55%;" +
        " width:38%; height:calc((var(--dur,1) - 1) * 30px + 12px); border-radius:999px;" +
        " opacity:.55; pointer-events:none; z-index:3; }",
    ].join("\n");
    document.head.appendChild(style);
  })();
  function sizeLongTails(st) {
    const el = st.score.el;
    if (!el) return;
    const rows = el.view.querySelectorAll(".kp-row");
    if (!rows.length) return;
    let pitch = 0;
    for (let i = 1; i < rows.length; i++) {
      if (Number(rows[i].dataset.step) === Number(rows[i - 1].dataset.step) + 1) {
        pitch = rows[i].offsetTop - rows[i - 1].offsetTop;
        if (pitch > 0) break;
      }
    }
    if (!pitch) return; // 非表示中はCSSの近似高さのまま
    const rowH = rows[0].offsetHeight || pitch;
    el.view.querySelectorAll(".kp-tail").forEach(tail => {
      const dur = Number(tail.dataset.dur) || 1;
      tail.style.height = Math.max(8, (dur - 1) * pitch + rowH * 0.45) + "px";
    });
  }


  // ---------- 譜面エディタ ----------
  // 「編集」でグリッド編集モード。セルをクリックで _ <-> #、
  // Shift+クリック/右クリックで拍数（数字）を循環させる。
  // キーボード: 矢印=カーソル移動、Space/#=切替、数字=拍数、0/_=消す、
  // Enter=下に行追加、Delete=行削除、Backspace=セル消去。
  // 編集結果はテキスト欄・譜面表示・設定保存へ即反映し、進行カーソルは先頭へ戻す。
  function editorLines(st) {
    return st.score.text.split(/\r?\n/).map(l => l.trim()).filter(l => l !== "");
  }
  function persistSettingsSilent() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(currentData())); } catch (e) {}
  }
  function applyEditorLines(st, lines) {
    st.score.text = lines.join("\n");
    if (st.score.el) st.score.el.ta.value = st.score.text;
    const sel = st.score.editSel;
    sel.line = Math.min(Math.max(0, sel.line), Math.max(0, lines.length - 1));
    sel.col = Math.min(3, Math.max(0, sel.col));
    sharedCursor = 0; resetFollowBeat();
    renderScoreView(st);
    syncCursors();
    persistSettingsSilent();
  }
  function setEditing(st, on) {
    st.score.editing = !!on;
    const el = st.score.el;
    if (!el) return;
    el.editBtn.textContent = on ? "閉じる" : "編集";
    el.editorBar.style.display = on ? "flex" : "none";
    el.ta.style.display = on ? "block" : "none"; // miniではCSSで隠れる
    el.view.classList.toggle("kp-editing", !!on);
    renderScoreView(st);
    sizeScoreViews();
    if (on) el.view.focus();
  }
  function cycleCell(ch, duration) {
    if (duration) { // _ -> 2 -> 3 -> ... -> 9 -> _（# は 2 から）
      if (ch === "_" || ch === "#") return "2";
      const n = Number(ch);
      return n >= 9 ? "_" : String(n + 1);
    }
    return ch === "_" ? "#" : "_"; // 数字セルもクリックで消える
  }
  function editorSetCell(st, line, col, fn) {
    const lines = editorLines(st);
    if (!/^[#_1-9]{4}$/.test(lines[line] || "")) return false;
    const cells = [...lines[line]];
    cells[col] = fn(cells[col]);
    lines[line] = cells.join("");
    st.score.editSel = { line, col };
    applyEditorLines(st, lines);
    return true;
  }
  function editorInsertLine(st, text) {
    const lines = editorLines(st);
    const at = lines.length ? Math.min(st.score.editSel.line + 1, lines.length) : 0;
    lines.splice(at, 0, text);
    st.score.editSel = { line: at, col: st.score.editSel.col };
    applyEditorLines(st, lines);
  }
  function editorDeleteLine(st) {
    const lines = editorLines(st);
    if (!lines.length) return;
    lines.splice(Math.min(st.score.editSel.line, lines.length - 1), 1);
    applyEditorLines(st, lines);
  }
  function onEditorClick(st, e) {
    if (!st.score.editing) return;
    const cell = e.target.closest ? e.target.closest(".kp-cell") : null;
    const rowEl = e.target.closest ? e.target.closest("[data-line]") : null;
    if (!rowEl) return;
    e.preventDefault();
    const line = Number(rowEl.dataset.line);
    if (cell) {
      const col = Number(cell.dataset.col);
      const duration = e.type === "contextmenu" || e.shiftKey;
      editorSetCell(st, line, col, ch => cycleCell(ch, duration));
    } else {
      st.score.editSel = { line, col: st.score.editSel.col };
      renderScoreView(st);
    }
    st.score.el.view.focus();
  }
  function onEditorKey(st, e) {
    if (!st.score.editing) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return; // Ctrl+M 等は通す
    const lines = editorLines(st);
    const sel = st.score.editSel;
    const move = (dl, dc) => {
      sel.line = Math.min(Math.max(0, sel.line + dl), Math.max(0, lines.length - 1));
      sel.col = Math.min(3, Math.max(0, sel.col + dc));
      renderScoreView(st);
      const row = st.score.el.view.querySelector('[data-line="' + sel.line + '"]');
      if (row) row.scrollIntoView({ block: "nearest" });
    };
    let handled = true;
    if (e.key === "ArrowUp") move(-1, 0);
    else if (e.key === "ArrowDown") move(1, 0);
    else if (e.key === "ArrowLeft") move(0, -1);
    else if (e.key === "ArrowRight") move(0, 1);
    else if (e.key === " " || e.key === "#") editorSetCell(st, sel.line, sel.col, ch => cycleCell(ch, false));
    else if (/^[1-9]$/.test(e.key)) editorSetCell(st, sel.line, sel.col, () => e.key);
    else if (e.key === "0" || e.key === "_") editorSetCell(st, sel.line, sel.col, () => "_");
    else if (e.key === "Enter") editorInsertLine(st, "____");
    else if (e.key === "Delete") editorDeleteLine(st);
    else if (e.key === "Backspace") editorSetCell(st, sel.line, sel.col, () => "_");
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  }
  (function injectEditorCss() {
    const style = document.createElement("style");
    style.id = "kp-editor-css";
    style.textContent = [
      ".kp-view.kp-editing .kp-cell { cursor:pointer; }",
      ".kp-view.kp-editing .kp-row, .kp-view.kp-editing .kp-sep { cursor:pointer; }",
      ".kp-cell.kp-edit-sel { outline:2px solid #fff; outline-offset:1px; box-shadow:0 0 0 3px #378ADD !important; }",
      ".kp-row.kp-edit-row, .kp-sep.kp-edit-row { background:rgba(55,138,221,.18); border-radius:6px; }",
      ".kp-raw { color:#e05a4f; font-family:var(--font-mono); font-size:13px; padding:2px 6px; }",
      ".kp-editor-empty { text-align:center; font-size:13px; padding:12px 0; }",
    ].join("\n");
    document.head.appendChild(style);
  })();

  function renderScoreView(st) {
    const el = st.score.el;
    if (!el) return;
    const parsed = parseScore(st.score.text);
    el.view.innerHTML = "";
    if (parsed.error) el.msg.textContent = parsed.error;
    else if (!st.score.nodes || !st.score.nodes.length) el.msg.textContent = "";
    // エディタでそのまま編集できるよう、元の行（区切り・不正行含む）単位で描く
    const lines = editorLines(st);
    if (!lines.length && st.score.editing) {
      const hint = document.createElement("div");
      hint.className = "kp-editor-empty kp-sub";
      hint.textContent = "譜面が空です。「行追加」から作れます";
      el.view.appendChild(hint);
    }
    let step = 0;
    lines.forEach((l, lineIdx) => {
      const selRow = st.score.editing && st.score.editSel.line === lineIdx;
      if (/^=+$/.test(l)) {
        const sep = document.createElement("div");
        sep.className = "kp-sep" + (selRow ? " kp-edit-row" : "");
        sep.dataset.line = lineIdx;
        el.view.appendChild(sep);
        return;
      }
      if (!/^[#_1-9]{4}$/.test(l)) {
        const raw = document.createElement("div");
        raw.className = "kp-raw" + (selRow ? " kp-edit-row" : "");
        raw.dataset.line = lineIdx;
        raw.textContent = l;
        el.view.appendChild(raw);
        return;
      }
      const row = document.createElement("div");
      row.dataset.step = step;
      row.dataset.line = lineIdx;
      row.className = "kp-row" + (selRow ? " kp-edit-row" : "");
      const num = document.createElement("span");
      num.className = "kp-num";
      num.textContent = step + 1;
      row.appendChild(num);
      [...l].forEach((ch, k) => {
        const b = ch !== "_";
        const isDigit = ch >= "1" && ch <= "9";
        const cell = document.createElement("span");
        cell.dataset.col = k;
        cell.className = "kp-cell" + (b ? "" : " kp-off") + (isDigit ? " kp-long" : "") +
          (selRow && st.score.editSel.col === k ? " kp-edit-sel" : "");
        if (b) cell.style.cssText = "background:" + LANE_COLORS[k] + ";color:" + PAD_TEXT[k] + ";" +
          (isDigit ? "font-weight:700;box-shadow:inset 0 0 0 2px rgba(255,255,255,.7);" : "");
        if (isDigit) cell.title = ch + "拍";
        cell.textContent = ch;
        if (isDigit && Number(ch) > 1) {
          const tail = document.createElement("span");
          tail.className = "kp-tail";
          tail.dataset.dur = ch;
          tail.style.background = LANE_COLORS[k];
          tail.style.setProperty("--dur", ch);
          cell.appendChild(tail);
        }
        row.appendChild(cell);
      });
      step++;
      el.view.appendChild(row);
    });
    sizeLongTails(st);
  }

  function setCursor(st, c) {
    const steps = parseScore(st.score.text).steps;
    st.score.cursor = c;
    if (!st.score.el) return;
    if (c >= steps.length) {
      updateBar(st);
      if (steps.length) st.score.el.msg.textContent = "楽譜おわり";
      return;
    }
    if (st.score.el.msg.textContent === "楽譜おわり") st.score.el.msg.textContent = "";
    highlightStep(st, c);
  }

  // 譜面進行は全セット共有カーソル。現在の行について、全セットの押下が
  // 譜面の形と完全一致（必要なキーが全部押されていて、余分なキーが無い）した
  // ときだけ次の行へ進む。1回の押下/離しで進むのは最大1行（同じ形が続く行は
  // 押し直しが要る）。休符（____）のセットは「何も押していない」が正解。
  // 全セット休符/終了済みの行は自動で飛ばす。譜面が終わったセットと
  // 譜面の無いセットは判定から外れる。長さが違う譜面は長い方に合わせる。
  // オートスクロールがオフのセットがある間は進行しない。自動再生中も進行しない
  // （再生はセットごとに独立）。
  function syncCursors() {
    sets.forEach(st => setCursor(st, sharedCursor));
  }

  function followTargets() {
    return sets
      .map(st => ({ st, steps: parseScore(st.score.text).steps }))
      .filter(t => t.steps.length);
  }
  function skipRestSteps(targets, c, maxLen) {
    const isRestStep = i => targets.every(t => i >= t.steps.length || !t.steps[i].bits.some(Boolean));
    while (c < maxLen && isRestStep(c)) c++;
    return c;
  }
  function shapeExactAt(targets, c) {
    return targets.every(t => {
      if (c >= t.steps.length) return true;
      // 延長ノーツ（数字セル）がこの行まで伸びている間、そのキーを
      // 押しっぱなしにしていても「余分なキー」にしない。左で2拍の音を
      // 保持したまま右で次の行を弾く、という普通の弾き方を通すため。
      // 譜面上の拍数で見るので、実時間で音が減衰し終わっていてもよい。
      const covering = [false, false, false, false];
      for (let j = Math.max(0, c - 8); j < c; j++) {
        const s = t.steps[j];
        if (s && s.dur > c - j) s.bits.forEach((b, k) => { if (b) covering[k] = true; });
      }
      const sustain = t.st.sustain;
      const sustainActive = sustain && ctx && ctx.currentTime < sustain.until;
      return t.steps[c].bits.every((b, k) =>
        !!b === t.st.held[k] ||
        (!b && t.st.held[k] && (covering[k] || (sustainActive && sustain.bits[k]))));
    });
  }
  function sustainRow(targets, c) {
    // 延長ノーツ（数字セル）は、キーを早く離しても拍数ぶん鳴らし切る
    targets.forEach(t => {
      if (c < t.steps.length && t.steps[c].dur > 1) sustainCurrent(t.st, t.steps[c].dur);
    });
  }
  // 拍判定のテンポは譜面のある先頭（左）セットのBPM
  function beatIntervalMs(targets) {
    const bpm = Math.min(300, Math.max(30, Number(targets[0].st.score.bpm) || 120));
    return 60000 / bpm;
  }
  function scheduleBeatTick(targets) {
    if (beatTimer !== null) return;
    const now = performance.now();
    if (!beatNextAt || beatNextAt <= now) beatNextAt = now + beatIntervalMs(targets);
    beatTimer = setTimeout(beatTick, Math.max(0, beatNextAt - now));
  }
  // 拍の境界でだけ判定する。ラッチ済みの行を1行進め、それ以外は進めない。
  // 進んだ直後の押しっぱなしは次の行をラッチしない（followCheck は
  // 押下/離しイベントでしか呼ばれないため）。
  function beatTick() {
    beatTimer = null;
    if (sets.some(st => st.score.playing)) { resetFollowBeat(); return; }
    const targets = followTargets();
    if (targets.length < 2 || !targets.every(t => t.st.score.auto)) { resetFollowBeat(); return; }
    const maxLen = Math.max.apply(null, targets.map(t => t.steps.length));
    let c = skipRestSteps(targets, Math.min(sharedCursor, maxLen), maxLen);
    if (beatLatched && beatLatchedCursor === c && c < maxLen) {
      c = skipRestSteps(targets, c + 1, maxLen);
      beatLatched = false;
      beatLatchedCursor = -1;
      beatIdleTicks = 0;
      // 拍より先に弾かれていた次の行（先行入力）は、進んだ直後に
      // ラッチ済みにする。次の拍でさらに1行進む。
      if (beatQueuedCursor === c && c < maxLen) {
        beatLatched = true;
        beatLatchedCursor = c;
      }
      beatQueuedCursor = -1;
      beatFreshPress = false;
    } else {
      beatIdleTicks++;
    }
    sharedCursor = c;
    syncCursors();
    if (c >= maxLen || beatIdleTicks > 8) { resetFollowBeat(); return; }
    beatNextAt += beatIntervalMs(targets);
    scheduleBeatTick(targets);
  }

  function followCheck(isPress) {
    if (sets.some(st => st.score.playing)) { resetFollowBeat(); return; }
    const targets = followTargets();
    if (!targets.length) return;
    if (!targets.every(t => t.st.score.auto)) return;
    const maxLen = Math.max.apply(null, targets.map(t => t.steps.length));
    let c = skipRestSteps(targets, Math.min(sharedCursor, maxLen), maxLen);
    if (targets.length < 2) {
      // 1セットだけのときは従来通り即時判定（同じレーン内のQoLを保つ）
      if (c < maxLen && shapeExactAt(targets, c)) {
        sustainRow(targets, c);
        c = skipRestSteps(targets, c + 1, maxLen);
      }
      sharedCursor = c;
      syncCursors();
      return;
    }
    // 複数セットは拍判定。音は押した瞬間に鳴り（update側）、
    // 進行だけが次の拍に揃う。区間内に正しい形が揃えばラッチするので、
    // 拍より先に離してもその行は進むが、押しっぱなしのまま次の行が
    // 進むことはない（次の行には新しい押下/離しが要る）。
    if (c !== sharedCursor) { sharedCursor = c; syncCursors(); }
    if (c >= maxLen) { resetFollowBeat(); return; }
    if (beatLatched && beatLatchedCursor === c) {
      // この行は判定済み。拍を待つ間に次の行を弾いたら先行入力として
      // 覚える（速く弾いても無視されない）。新しい押下が無ければ
      // 覚えないので、別レーンを先に離しただけでは進まない。
      if (isPress) beatFreshPress = true;
      if (beatFreshPress && beatQueuedCursor < 0) {
        const next = skipRestSteps(targets, c + 1, maxLen);
        if (next < maxLen && shapeExactAt(targets, next)) {
          beatQueuedCursor = next;
          sustainRow(targets, next); // 延長ノーツは押した時点から伸ばす
        }
      }
      return;
    }
    if (shapeExactAt(targets, c)) {
      beatLatched = true;
      beatLatchedCursor = c;
      beatIdleTicks = 0;
      beatQueuedCursor = -1;
      beatFreshPress = false;
      sustainRow(targets, c);
      scheduleBeatTick(targets);
    }
  }

  // 現在位置のバーを、現在の行の見た目の位置に合わせる（楽譜欄のスクロールに追従）
  function updateBar(st) {
    const el = st.score.el;
    if (!el || !el.bar) return;
    const steps = parseScore(st.score.text).steps;
    const row = el.view.querySelector('[data-step="' + st.score.cursor + '"]');
    if (!row || st.score.cursor >= steps.length) { el.bar.style.display = "none"; return; }
    const h = row.offsetHeight;
    const y = row.offsetTop - el.view.scrollTop;
    const visible = y + h > 0 && y < el.view.clientHeight;
    el.bar.style.display = visible ? "block" : "none";
    el.bar.style.top = y + "px";
    // 延長ノーツの行は、バーも拍数ぶん下へ伸ばす
    const dur = (steps[st.score.cursor] && steps[st.score.cursor].dur) || 1;
    let barH = h;
    if (dur > 1) {
      const next = el.view.querySelector('[data-step="' + (st.score.cursor + 1) + '"]');
      const pitch = next ? next.offsetTop - row.offsetTop : h;
      if (pitch > 0) barH = h + (dur - 1) * pitch;
    }
    el.bar.style.height = barH + "px";
  }

  function highlightStep(st, i) {
    const el = st.score.el;
    if (!el) return;
    st.score.cursor = i;
    const row = el.view.querySelector('[data-step="' + i + '"]');
    if (!row) return;
    if (st.score.auto) {
      // 楽譜欄の中だけをスクロールする（画面全体は動かさない）
      const top = row.offsetTop - (el.view.clientHeight - row.offsetHeight) / 2;
      el.view.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }
    updateBar(st);
  }

  function stopScoreSet(st, msg) {
    st.score.playing = false;
    // 即停止は破裂音になるので、鳴っている音は短くフェードして止める
    if (ctx) st.score.nodes.forEach(v => fadeOutVoice(v, ctx.currentTime, true));
    st.score.nodes = [];
    st.score.timers.forEach(clearTimeout);
    st.score.timers = [];
    const el = st.score.el;
    if (el && el.bar) el.bar.style.display = "none";
    if (msg && el) el.msg.textContent = msg;
  }

  function playScoreSet(st) {
    resetFollowBeat();
    const parsed = parseScore(st.score.text);
    stopScoreSet(st);
    if (parsed.error) { st.score.el.msg.textContent = parsed.error; return; }
    if (!parsed.steps.length) { st.score.el.msg.textContent = "音符がありません"; return; }
    st.score.playing = true;
    ensureCtx();
    if (ctx.state === "suspended") ctx.resume();
    const bpm = Math.min(300, Math.max(30, Number(st.score.bpm) || 120));
    const dur = 60 / bpm;
    const t0 = ctx.currentTime + 0.05;
    let endBeat = parsed.steps.length;
    parsed.steps.forEach((step, i) => {
      const bits = step.bits;
      const semis = semisFor(st, bits[0] * 1 + bits[1] * 2 + bits[2] * 4, !!bits[3]);
      if (!semis.length) return; // 休符（前の延長ノーツはこの上でも鳴り続ける）
      const s0 = t0 + i * dur;
      // 延長ノーツは数字の拍数ぶん伸ばす。次の音が先に来たら重なって鳴る。
      const noteDur = dur * (step.dur || 1);
      endBeat = Math.max(endBeat, i + (step.dur || 1));
      const vol = 0.25 / Math.sqrt(semis.length);
      semis.forEach(semi => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "triangle";
        o.frequency.value = BASE * Math.pow(2, semi / 12);
        const attack = Math.min(0.01, noteDur * 0.3);
        g.gain.setValueAtTime(0.0001, s0);
        g.gain.linearRampToValueAtTime(vol, s0 + attack);
        g.gain.setValueAtTime(vol, Math.max(s0 + attack, s0 + noteDur - Math.min(releaseSec, noteDur * 0.5)));
        g.gain.exponentialRampToValueAtTime(0.0001, s0 + noteDur);
        o.connect(g).connect(masterGain);
        o.start(s0);
        o.stop(s0 + noteDur + 0.05);
        st.score.nodes.push(registerVoice({ o, g, vol, start: s0 }));
      });
    });
    const total = parsed.steps.length;
    parsed.steps.forEach((step, i) => {
      st.score.timers.push(setTimeout(() => {
        highlightStep(st, i);
        st.score.el.msg.textContent = (i + 1) + " / " + total;
        // ロールにも出す。ブロックの長さはセルごとの拍数に比例する
        const now = performance.now() / 1000;
        step.bits.forEach((b, k) => {
          if (!b) return;
          const cellDur = step.cells && step.cells[k] >= "1" && step.cells[k] <= "9"
            ? Number(step.cells[k]) : 1;
          st.laneBlocks[k].push({ s: now, e: now + cellDur * dur });
        });
      }, i * dur * 1000));
    });
    st.score.timers.push(setTimeout(() => {
      st.score.nodes = [];
      st.score.playing = false;
      st.score.el.msg.textContent = "再生終了";
    }, endBeat * dur * 1000 + 100));
  }

  // ---------- レーン表示（セットごと。セット数で形式は変えない） ----------
  function laneOnChange(st, k, down) {
    const arr = st.laneBlocks[k];
    const now = performance.now() / 1000;
    if (down) {
      arr.push({ s: now, e: null });
    } else {
      const last = arr[arr.length - 1];
      if (last && last.e === null) {
        // 延長ノーツは離鍵後も鳴り終わるまでロールに残す（長さ＝拍数）
        if (st.sustain && ctx && st.sustain.bits[k] && ctx.currentTime < st.sustain.until) {
          last.e = now + (st.sustain.until - ctx.currentTime);
        } else {
          last.e = now;
        }
      }
    }
  }

  function layoutLaneView() {
    // 旧・全体で1つのレーン表示は使わない（各セットが自前のレーン表示を持つ）
    const legacy = $("kp-lane-view");
    if (legacy) legacy.style.display = "none";
    sets.forEach(st => {
      if (!st.el) return;
      // カード内のグリッドパッド/鍵盤帯はレーン表示と重複するので常時隠す
      st.el.querySelectorAll(".kp-pads,.kp-kb").forEach(el => {
        el.style.display = "none";
      });
    });
    sizeLaneCanvases();
  }

  function buildLaneView(st) {
    const view = document.createElement("div");
    view.className = "kp-lane-view";
    view.style.cssText = "display:flex;width:480px;max-width:100%;flex-direction:column;gap:6px;";
    const kb = document.createElement("canvas");
    kb.className = "kp-lane-kb";
    kb.style.cssText = "width:100%;height:84px;display:block;border-radius:6px;";
    const cv = document.createElement("canvas");
    cv.className = "kp-lane-cv";
    cv.style.cssText = "width:100%;height:340px;display:block;border-radius:8px;background:#121317;";
    const pads = document.createElement("div");
    pads.className = "kp-lane-pads";
    pads.style.cssText = "display:grid;grid-template-columns:repeat(4,1fr);gap:6px;";
    for (let k = 0; k < 4; k++) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "kp-lpad";
      b.style.cssText = "height:72px;border:none;border-radius:12px;background:" + LANE_COLORS[k] + ";touch-action:none;";
      b.addEventListener("pointerdown", e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (_) {} press(st, k); });
      b.addEventListener("pointerup", () => release(st, k));
      b.addEventListener("pointercancel", () => release(st, k));
      b.addEventListener("lostpointercapture", () => release(st, k));
      b.addEventListener("pointerleave", () => release(st, k));
      pads.appendChild(b);
    }
    view.appendChild(kb);
    view.appendChild(cv);
    view.appendChild(pads);
    st.lane = { view, kb, cv, pads };
    return view;
  }

  function sizeLaneCanvases() {
    const dpr = window.devicePixelRatio || 1;
    const canvases = [];
    sets.forEach(st => { if (st.lane) canvases.push(st.lane.kb, st.lane.cv); });
    canvases.forEach(c => {
      if (!c) return;
      const r = c.getBoundingClientRect();
      if (!r.width || !r.height) return;
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
    });
  }

  function ctxOf(c) {
    const dpr = window.devicePixelRatio || 1;
    const ctx2 = c.getContext("2d");
    ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx2, w: c.width / dpr, h: c.height / dpr };
  }

  function keyCenterX(midi, ww) {
    const n = Math.min(KB_WHITE + 9, Math.max(0, midi - KB_BASE));
    const o = Math.floor(n / 12), pc = n % 12;
    if (pc in WHITE_IDX) return (o * 7 + WHITE_IDX[pc] + 0.5) * ww;
    return (o * 7 + BLACK_LEFT[pc] + 1) * ww;
  }

  function drawLaneKeyboard(st) {
    const c = st.lane && st.lane.kb;
    if (!c || !c.width) return;
    const { ctx: g, w, h } = ctxOf(c);
    g.clearRect(0, 0, w, h);
    const ww = w / KB_WHITE;
    const kH = h - 14;
    const bw = ww * 0.62;
    const playing = new Set(st ? heldSemis(st).map(semi => KB_BASE + semi) : []);
    // 和音のベース等は鍵盤範囲より下に出るので、和音モードではピッチクラスでも光らせる
    const playingPc = st && st.chord ? new Set([...playing].map(m => ((m % 12) + 12) % 12)) : null;
    const isOn = midi => playing.has(midi) || (playingPc !== null && playingPc.has(((midi % 12) + 12) % 12));
    for (let i = 0; i < KB_WHITE; i++) {
      const o = Math.floor(i / 7), pc = WHITE_PCS[i % 7];
      g.fillStyle = isOn(KB_BASE + o * 12 + pc) ? "#9fc4ff" : "#f2f2f2";
      g.fillRect(i * ww + 0.5, 0, ww - 1, kH);
    }
    for (let o = 0; o < 2; o++) {
      Object.keys(BLACK_LEFT).forEach(pcStr => {
        const pc = Number(pcStr);
        g.fillStyle = isOn(KB_BASE + o * 12 + pc) ? "#4d7fd6" : "#222";
        const cx = (o * 7 + BLACK_LEFT[pc] + 1) * ww;
        g.fillRect(cx - bw / 2, 0, bw, kH * 0.62);
      });
    }
    if (st) {
      const weights = [1, 2, 4, scaleOf(st).length];
      weights.forEach((idx, k) => {
        const x = keyCenterX(KB_BASE + semisOf(st, idx), ww);
        g.beginPath();
        g.arc(x, h - 7, 5, 0, Math.PI * 2);
        g.fillStyle = LANE_COLORS[k];
        g.fill();
        if (st.held[k]) {
          g.lineWidth = 2;
          g.strokeStyle = "#ffffff";
          g.stroke();
        }
      });
    }
  }

  function drawLanes(st, now) {
    const c = st.lane && st.lane.cv;
    if (!c || !c.width) return;
    const { ctx: g, w, h } = ctxOf(c);
    g.clearRect(0, 0, w, h);
    const laneW = w / 4;
    const pps = h / 2.6;
    for (let k = 0; k < 4; k++) {
      const x = k * laneW;
      g.fillStyle = "#1b1c21";
      g.fillRect(x + 2, 0, laneW - 4, h);
      const arr = st.laneBlocks[k];
      while (arr.length && arr[0].e !== null && now - arr[0].e > h / pps + 1) arr.shift();
      g.fillStyle = LANE_COLORS[k];
      arr.forEach(b => {
        const end = b.e === null ? now : b.e;
        const yb = h - (now - end) * pps;
        const yt = h - (now - b.s) * pps;
        const top = Math.max(0, yt), bot = Math.min(h, yb);
        if (bot - top < 2) return;
        g.beginPath();
        if (g.roundRect) g.roundRect(x + 6, top, laneW - 12, bot - top, 8);
        else g.rect(x + 6, top, laneW - 12, bot - top);
        g.fill();
      });
    }
  }

  function drawLaneFrame() {
    if (!active) return;
    const now = performance.now() / 1000;
    sets.forEach(st => {
      drawLaneKeyboard(st);
      drawLanes(st, now);
    });
    laneRaf = requestAnimationFrame(drawLaneFrame);
  }


  // ---------- MIDI読み込み ----------
  // 外部ライブラリなしのSMFパーサー。コードトラックとメロディートラックを
  // 指定して、左=和音セット・右=メロディセットの譜面へ変換する。
  // 1ステップ=1拍（0.5拍クオンタイズも可。その場合BPMは2倍にして実時間を保つ）。
  function parseMidi(buffer) {
    const bytes = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    let pos = 0;
    const need = n => { if (pos + n > bytes.length) throw new Error("MIDIファイルが途中で切れています"); };
    const u8 = () => { need(1); return bytes[pos++]; };
    const u16 = () => { need(2); const v = dv.getUint16(pos); pos += 2; return v; };
    const u32 = () => { need(4); const v = dv.getUint32(pos); pos += 4; return v; };
    const str = n => { need(n); let s = ""; for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[pos++]); return s; };
    const vlq = () => {
      let v = 0;
      for (let i = 0; i < 5; i++) {
        const b = u8();
        v = (v << 7) | (b & 0x7f);
        if (!(b & 0x80)) return v;
      }
      throw new Error("MIDIの可変長数値が不正です");
    };
    if (str(4) !== "MThd") throw new Error("MIDIファイルではありません（MThdがありません）");
    const headerLen = u32();
    if (headerLen < 6) throw new Error("MIDIヘッダが不正です");
    const format = u16();
    const nTracks = u16();
    const division = u16();
    pos += headerLen - 6;
    if (division & 0x8000) throw new Error("SMPTEタイムコード形式のMIDIには対応していません");
    if (!division) throw new Error("MIDIの分解能が不正です");
    const midi = {
      format, division, bpm: 120, timeSignature: null, tracks: []
    };
    let tempoSeen = false;
    for (let ti = 0; ti < nTracks && pos + 8 <= bytes.length; ti++) {
      const type = str(4);
      const len = u32();
      const end = Math.min(bytes.length, pos + len);
      if (type !== "MTrk") { pos = end; continue; }
      const track = { index: midi.tracks.length, name: "", notes: [] };
      const open = new Map(); // channel*128+pitch -> [{start, velocity}]
      let tick = 0, running = 0, trackEnd = 0;
      while (pos < end) {
        tick += vlq();
        trackEnd = Math.max(trackEnd, tick);
        let status = bytes[pos];
        if (status & 0x80) { pos++; running = status; }
        else {
          if (!running) throw new Error("MIDIイベントが不正です（ランニングステータスなし）");
          status = running;
        }
        if (status === 0xff) { // メタイベント
          running = 0;
          const metaType = u8();
          const metaLen = vlq();
          const metaStart = pos;
          if (metaType === 0x51 && metaLen === 3 && !tempoSeen) {
            const us = (bytes[pos] << 16) | (bytes[pos + 1] << 8) | bytes[pos + 2];
            if (us > 0) { midi.bpm = Math.round(60000000 / us); tempoSeen = true; }
          } else if (metaType === 0x58 && metaLen >= 2 && !midi.timeSignature) {
            midi.timeSignature = [bytes[pos], Math.pow(2, bytes[pos + 1])];
          } else if ((metaType === 0x03 || metaType === 0x04) && !track.name) {
            let name = "";
            for (let i = 0; i < metaLen && metaStart + i < end; i++) name += String.fromCharCode(bytes[metaStart + i]);
            track.name = name.trim();
          }
          pos = Math.min(end, metaStart + metaLen);
        } else if (status === 0xf0 || status === 0xf7) { // SysEx
          running = 0;
          const sysexLen = vlq();
          pos = Math.min(end, pos + sysexLen);
        } else {
          const kind = status & 0xf0;
          const channel = status & 0x0f;
          const d1 = u8();
          const d2 = (kind === 0xc0 || kind === 0xd0) ? 0 : u8();
          if (kind === 0x90 && d2 > 0) {
            const key = channel * 128 + d1;
            if (!open.has(key)) open.set(key, []);
            open.get(key).push({ start: tick, velocity: d2 });
          } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
            const key = channel * 128 + d1;
            const queue = open.get(key);
            if (queue && queue.length) {
              const on = queue.shift();
              track.notes.push({ pitch: d1, start: on.start, end: Math.max(tick, on.start + 1), channel, velocity: on.velocity });
            }
          }
        }
      }
      // 閉じていないノートはトラック末尾で閉じる
      open.forEach((queue, key) => {
        queue.forEach(on => track.notes.push({
          pitch: key % 128, start: on.start, end: Math.max(trackEnd, on.start + 1),
          channel: Math.floor(key / 128), velocity: on.velocity
        }));
      });
      track.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
      pos = end;
      midi.tracks.push(track);
    }
    if (!midi.tracks.length) throw new Error("MIDIトラックがありません");
    midi.bpm = Math.min(300, Math.max(30, midi.bpm || 120));
    return midi;
  }

  function midiTrackInfo(track) {
    const notes = track.notes;
    if (!notes.length) return { count: 0, min: null, max: null, avg: 0, maxSimul: 0, singleRatio: 0, drumRatio: 0 };
    const pitches = notes.map(n => n.pitch);
    const onsets = new Map();
    notes.forEach(n => onsets.set(n.start, (onsets.get(n.start) || 0) + 1));
    const onsetCounts = [...onsets.values()];
    return {
      count: notes.length,
      min: Math.min.apply(null, pitches),
      max: Math.max.apply(null, pitches),
      avg: pitches.reduce((a, b) => a + b, 0) / pitches.length,
      maxSimul: Math.max.apply(null, onsetCounts),
      singleRatio: onsetCounts.filter(c => c === 1).length / onsetCounts.length,
      drumRatio: notes.filter(n => n.channel === 9).length / notes.length
    };
  }
  // 自動推測: メロディ=平均音高が高く単音中心、コード=同時発音が多い。
  // ドラム（ch10）中心のトラックは候補から外す。
  function guessMidiTracks(midi) {
    const cand = midi.tracks
      .map(t => ({ index: t.index, info: midiTrackInfo(t) }))
      .filter(c => c.info.count > 0 && c.info.drumRatio < 0.5);
    if (!cand.length) return { chord: 0, melody: 0 };
    const melody = cand.slice().sort((a, b) =>
      (b.info.avg + b.info.singleRatio * 12) - (a.info.avg + a.info.singleRatio * 12))[0];
    const rest = cand.filter(c => c.index !== melody.index);
    const chord = (rest.length ? rest : cand).slice().sort((a, b) =>
      (b.info.maxSimul * 10 - b.info.avg * 0.1) - (a.info.maxSimul * 10 - a.info.avg * 0.1))[0];
    return { chord: chord.index, melody: melody.index };
  }

  function shapeRow(bitsValue, green, dur) {
    const cells = ["_", "_", "_", "_"];
    const ch = dur > 1 ? String(Math.min(9, dur)) : "#";
    [1, 2, 4].forEach((w, k) => { if (bitsValue & w) cells[k] = ch; });
    if (green) cells[3] = ch;
    return cells.join("");
  }
  function withPhrases(rows) {
    const out = [];
    rows.forEach((r, i) => {
      out.push(r);
      if ((i + 1) % 8 === 0 && i + 1 < rows.length) out.push("====");
    });
    return out.join("\n");
  }

  // MIDI -> 譜面2つ。scaleName/rootPc（主音のピッチクラス）/stepBeats（1 or 0.5）。
  function convertMidi(midi, chordIdx, melodyIdx, scaleName, rootPc, stepBeats) {
    const scale = SCALES[scaleName] || SCALES[SCALE_NAMES[0]];
    const len = scale.length;
    const stepTicks = Math.max(1, Math.round(midi.division * stepBeats));
    const chordNotes = (midi.tracks[chordIdx] || { notes: [] }).notes;
    const melodyNotes = (midi.tracks[melodyIdx] || { notes: [] }).notes;
    const maxEnd = Math.max(0, ...chordNotes.concat(melodyNotes).map(n => n.end));
    const totalSteps = Math.max(1, Math.ceil(maxEnd / stepTicks));
    let snapped = 0;
    const transpose = rootPc <= 6 ? rootPc : rootPc - 12;
    const tonicMidi = 60 + transpose;
    const degreeSemis = idx => { // idx 1始まり、移調なし
      const j = idx - 1;
      return scale[((j % len) + len) % len] + 12 * Math.floor(j / len);
    };
    const degreePc = idx => ((degreeSemis(idx) % 12) + 12 + rootPc) % 12;

    // --- メロディ: ステップごとに最高音1つ ---
    const melodyRows = new Array(totalSteps).fill("____");
    const byStep = new Map();
    melodyNotes.forEach(n => {
      const step = Math.round(n.start / stepTicks);
      if (step >= totalSteps) return;
      const prev = byStep.get(step);
      if (!prev || n.pitch > prev.pitch) byStep.set(step, n);
    });
    byStep.forEach((n, step) => {
      const rel = n.pitch - tonicMidi;
      let bestIdx = 1, bestDiff = Infinity;
      for (let idx = 1; idx <= len + 7; idx++) {
        const diff = Math.abs(degreeSemis(idx) - rel);
        if (diff < bestDiff) { bestDiff = diff; bestIdx = idx; }
      }
      if (bestDiff > 0) snapped++;
      const dur = Math.min(9, Math.max(1, Math.round((n.end - n.start) / stepTicks)));
      if (bestIdx <= 7) melodyRows[step] = shapeRow(bestIdx, false, dur);
      else melodyRows[step] = shapeRow(bestIdx - len, true, dur);
    });

    // --- コード: ステップ開始時点で鳴っているピッチクラスから度数を判定 ---
    const chordRows = new Array(totalSteps).fill("____");
    const activePcsAt = step => {
      const t = step * stepTicks;
      const pcs = new Set();
      chordNotes.forEach(n => { if (n.start <= t && t < n.end) pcs.add(n.pitch % 12); });
      return pcs;
    };
    const startsAt = step => chordNotes.some(n => Math.round(n.start / stepTicks) === step);
    let prevKey = "";
    for (let step = 0; step < totalSteps; step++) {
      const pcs = activePcsAt(step);
      const key = [...pcs].sort((a, b) => a - b).join(",");
      const isNew = startsAt(step) && key !== prevKey;
      prevKey = key;
      if (!pcs.size || !isNew) continue;
      // 持続ステップ数（同じピッチクラス集合が続く間）
      let run = 1;
      while (step + run < totalSteps && run < 9) {
        const next = [...activePcsAt(step + run)].sort((a, b) => a - b).join(",");
        if (next !== key) break;
        run++;
      }
      // 候補: スケール度数の三和音/七の和音 + 緑のみIII7（ドミナントセブンス）
      let best = null;
      const consider = (bitsValue, green, chordPcs, root) => {
        let matched = 0, unmatched = 0;
        pcs.forEach(pc => { if (chordPcs.includes(pc)) matched++; else unmatched++; });
        const rootBonus = pcs.has(root) ? 2 : 0;
        const score = matched * 3 - unmatched * 2 + rootBonus - (green ? 0.5 : 0);
        if (!best || score > best.score) best = { bitsValue, green, score, unmatched };
      };
      for (let idx = 1; idx <= len; idx++) {
        const triad = [idx, idx + 2, idx + 4].map(degreePc);
        const seventh = triad.concat(degreePc(idx + 6));
        if (pcs.has(degreePc(idx + 6)) && pcs.size > 2) consider(idx, true, seventh, degreePc(idx));
        else consider(idx, false, triad, degreePc(idx));
      }
      if (len >= 3) {
        const root = degreePc(3);
        consider(0, true, [0, 4, 7, 10].map(v => (root + v) % 12), root);
      }
      if (best) {
        snapped += best.unmatched;
        chordRows[step] = shapeRow(best.bitsValue, best.green, run);
      }
    }

    const bpm = Math.min(300, Math.max(30, Math.round(midi.bpm / stepBeats)));
    return {
      chordScore: withPhrases(chordRows),
      melodyScore: withPhrases(melodyRows),
      steps: totalSteps, bpm, snapped, transpose
    };
  }

  let midiUi = null;
  let midiData = null;
  let midiFileName = "";
  function buildMidiUi() {
    const anchor = $("kp-sets");
    if (!anchor || !anchor.parentNode || midiUi) return;
    const box = document.createElement("div");
    box.className = "kp-midi kp-sub";
    box.style.cssText = "display:flex;flex-direction:column;gap:6px;align-items:center;font-size:13px;width:100%;max-width:720px;";
    const row = document.createElement("div");
    row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center;";
    const label = document.createElement("span");
    label.textContent = "MIDI読み込み";
    label.className = "kp-ink";
    label.style.cssText = "font-weight:500;";
    const fileInp = document.createElement("input");
    fileInp.type = "file";
    fileInp.accept = ".mid,.midi,audio/midi,audio/x-midi";
    row.appendChild(label);
    row.appendChild(fileInp);
    box.appendChild(row);
    const trackList = document.createElement("div");
    trackList.style.cssText = "display:flex;flex-direction:column;gap:2px;align-items:center;font-family:var(--font-mono);font-size:12px;";
    box.appendChild(trackList);
    const ctl = document.createElement("div");
    ctl.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center;";
    const mkSelect = (labelText) => {
      const l = document.createElement("label");
      l.textContent = labelText + " ";
      const sel = document.createElement("select");
      l.appendChild(sel);
      ctl.appendChild(l);
      return sel;
    };
    const chordSel = mkSelect("コードトラック");
    const melodySel = mkSelect("メロディートラック");
    const scaleSel = mkSelect("スケール");
    SCALE_NAMES.forEach(n => { const o = document.createElement("option"); o.value = n; o.textContent = n; scaleSel.appendChild(o); });
    const rootSel = mkSelect("主音");
    CHROM.forEach((n, pc) => { const o = document.createElement("option"); o.value = pc; o.textContent = n; rootSel.appendChild(o); });
    const quantSel = mkSelect("クオンタイズ");
    [["1", "1拍"], ["0.5", "0.5拍"]].forEach(([v, t]) => {
      const o = document.createElement("option"); o.value = v; o.textContent = t; quantSel.appendChild(o);
    });
    const saveLabel = document.createElement("label");
    const saveChk = document.createElement("input");
    saveChk.type = "checkbox";
    saveLabel.appendChild(saveChk);
    saveLabel.appendChild(document.createTextNode(" 譜面ストアにも保存"));
    ctl.appendChild(saveLabel);
    const importBtn = document.createElement("button");
    importBtn.type = "button";
    importBtn.textContent = "読み込む";
    importBtn.disabled = true;
    ctl.appendChild(importBtn);
    box.appendChild(ctl);
    const status = document.createElement("div");
    status.style.cssText = "font-size:12px;text-align:center;min-height:16px;";
    box.appendChild(status);
    anchor.parentNode.insertBefore(box, anchor);
    midiUi = { box, fileInp, trackList, chordSel, melodySel, scaleSel, rootSel, quantSel, saveChk, importBtn, status };

    fileInp.addEventListener("change", async () => {
      const file = fileInp.files && fileInp.files[0];
      if (!file) return;
      try {
        midiData = parseMidi(await file.arrayBuffer());
        midiFileName = file.name.replace(/\.(mid|midi)$/i, "");
        const guess = guessMidiTracks(midiData);
        trackList.innerHTML = "";
        [chordSel, melodySel].forEach(sel => { sel.innerHTML = ""; });
        midiData.tracks.forEach(t => {
          const info = midiTrackInfo(t);
          const line = document.createElement("div");
          line.textContent = "Track " + t.index + (t.name ? "「" + t.name + "」" : "") +
            ": " + info.count + "音" +
            (info.count ? " " + nameOf(info.min - 60) + "〜" + nameOf(info.max - 60) : "");
          trackList.appendChild(line);
          [chordSel, melodySel].forEach(sel => {
            const o = document.createElement("option");
            o.value = t.index;
            o.textContent = "Track " + t.index + (t.name ? " " + t.name : "") + " (" + info.count + "音)";
            sel.appendChild(o);
          });
        });
        chordSel.value = guess.chord;
        melodySel.value = guess.melody;
        if (sets[0] && SCALES[sets[0].scale]) scaleSel.value = sets[0].scale;
        rootSel.value = ((sets[0] ? sets[0].transpose : 0) % 12 + 12) % 12;
        importBtn.disabled = false;
        status.textContent = file.name + ": " + midiData.tracks.length + "トラック / BPM " + midiData.bpm +
          (midiData.timeSignature ? " / " + midiData.timeSignature.join("/") : "") +
          "（トラックは自動推測。違ったら選び直してください）";
      } catch (e) {
        midiData = null;
        importBtn.disabled = true;
        status.textContent = "読み込めませんでした: " + (e && e.message ? e.message : e);
      }
    });

    importBtn.addEventListener("click", () => {
      if (!midiData) return;
      if (numSets < 2) { flash("セット数が足りません（必要: 2）"); return; }
      const scaleName = scaleSel.value;
      const result = convertMidi(midiData, Number(chordSel.value), Number(melodySel.value),
        scaleName, Number(rootSel.value), Number(quantSel.value));
      const entry = {
        name: midiFileName || "MIDI",
        data: {
          numSets: 2,
          sets: [
            { scale: scaleName, transpose: result.transpose, score: result.chordScore, bpm: result.bpm, auto: true, chord: true },
            { scale: scaleName, transpose: result.transpose, score: result.melodyScore, bpm: result.bpm, auto: true, chord: false }
          ]
        }
      };
      if (!loadScoreEntry(entry)) return;
      if (saveChk.checked) {
        const list = loadScoreStore();
        const i = list.findIndex(e => e.name === entry.name);
        const stored = { name: entry.name, savedAt: Date.now(), data: currentData() };
        if (i >= 0) list[i] = stored; else list.push(stored);
        if (saveScoreStore(list)) renderScoreStore();
      }
      status.textContent = "読み込みました: " + result.steps + "ステップ / BPM " + result.bpm +
        (result.snapped ? " / スケール外を寄せた音 " + result.snapped + "件" : "");
      flash("MIDIを読み込みました（左=コード、右=メロディ）");
    });
  }

  // ---------- miniモード（#piano&mini） ----------
  // 譜面・キー（パッド）・ロール（レーン）・譜面ストアだけを出すコンパクト表示。
  // ヘッダーやセット設定（スケール/移調/BPM/キー割り当て等）は隠す。
  function parseMini() {
    const tokens = (location.hash || "").slice(1).split(/[&,]/).map(t => t.trim().toLowerCase());
    if (tokens.includes("mini")) return true;
    try { return new URLSearchParams(location.search).has("mini"); } catch (_) { return false; }
  }
  let mini = false;
  function applyMini() {
    mini = active && parseMini();
    document.body.classList.toggle("kp-mini", mini);
    if (active) {
      requestAnimationFrame(() => { sizeLaneCanvases(); sizeScoreViews(); });
    }
    return mini;
  }
  (function injectMiniCss() {
    const style = document.createElement("style");
    style.id = "kp-mini-css";
    style.textContent = [
      // 下部の反転/揺らす/リセット等の共通フッターも隠す
      "body.kp-mini #top-header, body.kp-mini #btn-ui-restore, body.kp-mini #toolbox-footer { display:none !important; }",
      // ルートはスクロールさせず、画面高(100dvh)にぴったり収める
      "body.kp-mini { height:100dvh !important; overflow:hidden !important; }",
      "body.kp-mini #keyano-panel { height:100dvh !important; padding:8px !important; overflow:hidden !important; box-sizing:border-box !important; }",
      "body.kp-mini #keyano-panel > div { height:100% !important; min-height:0 !important; gap:8px !important; padding:0 !important; }",
      // セット数・設定保存/読み込みの行だけ隠す（譜面ストアは残す）
      "body.kp-mini #keyano-panel > div > div.kp-sub:not(.kp-store) { display:none !important; }",
      "body.kp-mini .kp-volume { display:none !important; }",
      "body.kp-mini .kp-store { flex:none !important; max-width:100% !important; }",
      // セット列は残りの高さを全部使い、譜面が画面下まで伸びる
      "body.kp-mini #kp-sets { flex:1 1 auto !important; min-height:0 !important; flex-wrap:nowrap !important; align-items:stretch !important; gap:10px !important; }",
      "body.kp-mini #kp-sets > div { flex:1 1 0 !important; min-width:0 !important; min-height:0 !important; height:100% !important; gap:6px !important; }",
      // ロールとキーだけ: 鍵盤グラフィックは隠す
      "body.kp-mini .kp-lane-view { flex:none !important; width:100% !important; max-width:100% !important; gap:6px !important; }",
      "body.kp-mini .kp-lane-kb { display:none !important; }",
      "body.kp-mini .kp-lane-cv { height:26dvh !important; min-height:120px !important; }",
      "body.kp-mini .kp-lpad { height:56px !important; }",
      // カードは譜面だけ: 設定ヘッダー・音名・キー割り当て等を隠す
      "body.kp-mini .kp-card { flex:1 1 auto !important; min-height:0 !important; width:100% !important; max-width:100% !important; padding:0 !important; border:none !important; gap:0 !important; }",
      "body.kp-mini .kp-card > :not(.kp-score) { display:none !important; }",
      "body.kp-mini .kp-score { flex:1 1 auto !important; min-height:0 !important; border-top:none !important; padding-top:0 !important; margin-top:0 !important; }",
      // 譜面はビューだけ: タイトル・BPM/再生等の操作行・編集欄を隠す。
      // ビューは残りの高さいっぱい（スクロールは譜面内だけ）
      "body.kp-mini .kp-score > :not(.kp-score-wrap):not(.kp-score-head):not(.kp-editor-bar) { display:none !important; }",
      // miniでも編集ボタンとエディタバーは小さく出す（タイトルとテキスト欄は隠す）
      "body.kp-mini .kp-score-head { justify-content:flex-end !important; }",
      "body.kp-mini .kp-score-head > :not(.kp-edit-btn) { display:none !important; }",
      "body.kp-mini .kp-score textarea { display:none !important; }",
      "body.kp-mini .kp-score-wrap { flex:1 1 auto !important; min-height:0 !important; }",
      "body.kp-mini .kp-view { height:100% !important; min-height:0 !important; }",
    ].join("\n");
    document.head.appendChild(style);
  })();
  window.addEventListener("hashchange", applyMini);

  // ---------- 初期化 ----------
  // 数値入力は blur 時に change が出るため、入力中に即反映する。
  // 変更がない値では再構築しない（再構築すると押そうとしたボタンが消えるため）。
  function onNumSetsInput(e) {
    const raw = parseInt(e.target.value, 10);
    if (isNaN(raw)) return;
    const v = Math.min(MAX_SETS, Math.max(1, raw));
    if (v === numSets) return;
    setNumSets(v);
  }
  $("kp-numSets").addEventListener("input", onNumSetsInput);
  $("kp-numSets").addEventListener("change", onNumSetsInput);
  window.addEventListener("blur", () => releaseHeldKeys());
  $("kp-saveBtn").addEventListener("click", saveSettings);
  $("kp-loadBtn").addEventListener("click", () => loadSettings(false));

  buildVolumeUi();
  buildScoreStore();
  buildMidiUi();
  buildSets();
  loadSettings(true);
  window.addEventListener("resize", sizeLaneCanvases);

  window.addEventListener("resize", sizeScoreViews);
  window.ModeHandlers.keyano = {
    id: "keyano",
    enter() {
      active = true;
      applyMini();
      sizeLaneCanvases();
      requestAnimationFrame(sizeLaneCanvases);
      cancelAnimationFrame(laneRaf);
      laneRaf = requestAnimationFrame(drawLaneFrame);
      $("keyano-panel").classList.remove("hidden");
      requestAnimationFrame(sizeScoreViews);
      const cw = $("canvas-wrap");
      if (cw) cw.style.display = "none";
      window.addEventListener("keydown", onKeyDown, true);
      window.addEventListener("keyup", onKeyUp, true);
    },
    exit() {
      active = false;
      applyMini();
      cancelAnimationFrame(laneRaf);
      sets.forEach(st => stopScoreSet(st));
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      releaseAll();
      $("keyano-panel").classList.add("hidden");
      const cw = $("canvas-wrap");
      if (cw) cw.style.display = "";
    },
    frame() {},
    _test: { getCursor: () => sharedCursor, loadScoreStore, loadScoreEntry, currentData, followCheck, parseScore, parseMini, applyMini, isMini: () => mini,
      beatState: () => ({ latched: beatLatched, latchedCursor: beatLatchedCursor, queued: beatQueuedCursor, timer: beatTimer !== null }),
      getVolume: () => volumePct, setVolume,
      getRelease: () => releaseSec, setRelease,
      liveVoiceCount: () => liveVoices.size,
      releaseHeldKeys, releaseAll,
      sizeLongTails, setEditing, editorLines, cycleCell, editorSetCell, editorInsertLine, editorDeleteLine,
      getSets: () => sets, parseMidi, convertMidi, guessMidiTracks, midiTrackInfo },
  };
})();
