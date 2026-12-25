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
  // 調名（主音のピッチクラス順）。移調値は従来通り半音数で保存し、UIだけ調名で選ぶ。
  const KEY_NAMES_MAJOR = ["ハ長調","嬰ハ長調","ニ長調","変ホ長調","ホ長調","ヘ長調","嬰ヘ長調","ト長調","変イ長調","イ長調","変ロ長調","ロ長調"];
  const KEY_NAMES_MINOR = ["ハ短調","嬰ハ短調","ニ短調","変ホ短調","ホ短調","ヘ短調","嬰ヘ短調","ト短調","嬰ト短調","イ短調","変ロ短調","ロ短調"];
  const MINOR_SCALES = ["ナチュラルマイナー","ハーモニックマイナー","メロディックマイナー","ペンタトニック マイナー"];
  function keySelectValue(st) {
    const pc = ((st.transpose % 12) + 12) % 12;
    return (MINOR_SCALES.includes(st.scale) ? "m" : "M") + pc;
  }
  // 同じ主音でもオクターブ違いがありうる（例: 移調-10はニ長調の1オクターブ下）。
  // 基本は主音の半音数そのまま（ト長調=+7）。ただし低音域のセット（移調-6以下）は
  // 1オクターブ下のままにし、同じ調を選び直しても音域が跳ばないようにする。
  function transposeForKeyPc(pc, current) {
    if (((current % 12) + 12) % 12 === pc) return current;
    return current <= -6 && pc > 0 ? pc - 12 : pc;
  }
  function syncKeyUi(st) {
    if (st.tr) st.tr.value = keySelectValue(st);
    if (st.trVal) st.trVal.textContent = "(" + (st.transpose > 0 ? "+" : "") + st.transpose + ")";
  }
  const LABELS = ["ビット 1","ビット 2","ビット 4","+1オクターブ"];
  const BIT_WEIGHT = [1, 2, 4];
  const BASE = 261.63;
  const KEYS_PER_SET = 4;
  const MAX_SETS = 16; // 実用上の安全上限（完全再現で必要な分だけ増やす）
  const MAX_BPM = 2880; // 0.0625拍クオンタイズ（BPM16倍）でも潰れない上限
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

  const DEFAULT_KEY_POOL = "1234567890-=qwertyuiop[]asdfghjkl;'zxcvbnm,./";
  function defaultMap(s) {
    return [0,1,2,3].map(k => DEFAULT_KEY_POOL[s * KEYS_PER_SET + k] || "");
  }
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
  // 音名表示: CDE / ドレミ / ハニホヘトイロ / ローマ数字（度数・コード）
  const DOREMI = ["ド","ド#","レ","レ#","ミ","ファ","ファ#","ソ","ソ#","ラ","ラ#","シ"];
  const IROHA = ["ハ","ハ#","ニ","ニ#","ホ","ヘ","ヘ#","ト","ト#","イ","イ#","ロ"];
  const ROMAN = ["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII","XIII","XIV"];
  const NOTE_NAME_STYLES = ["cde","doremi","iroha","roman"];
  let noteNameStyle = "cde"; // メロディ音名
  let chordNameStyle = "roman"; // 和音表示: roman / name（コード名）
  let noteNameUi = null;
  let chordNameUi = null;
  function romanDegree(st, semis, degreeIdx) {
    if (degreeIdx != null && degreeIdx >= 1) {
      const len = st ? scaleOf(st).length : 7;
      const deg = ((degreeIdx - 1) % len) + 1;
      const oct = Math.floor((degreeIdx - 1) / len);
      return ROMAN[deg - 1] + (oct > 0 ? "'".repeat(oct) : "");
    }
    const tr = st ? st.transpose : 0;
    const rel = ((semis - tr) % 12 + 12) % 12;
    if (st) {
      const i = scaleOf(st).indexOf(rel);
      if (i >= 0) return ROMAN[i];
    }
    return ["I","♭II","II","♭III","III","IV","♭V","V","♭VI","VI","♭VII","VII"][rel];
  }
  function displayName(semis, st, degreeIdx) {
    const pc = ((semis % 12) + 12) % 12;
    const oct = 4 + Math.floor(semis / 12);
    if (noteNameStyle === "doremi") return DOREMI[pc] + oct;
    if (noteNameStyle === "iroha") return IROHA[pc] + oct;
    if (noteNameStyle === "roman") return romanDegree(st, semis, degreeIdx);
    return nameOf(semis);
  }
  // 和音のローマ数字表記: 大文字ローマ数字＋性質（I / IIm / IIIm / IV / V / VIm / VIIdim、
  // 7thは IM7 / IIm7 / V7 / VIm7 / VIIm7♭5、緑のみ III7）
  function chordSuffix(st, idx, green) {
    if (idx === 0) return green ? "7" : "";
    const root = semisOf(st, idx);
    const third = semisOf(st, idx + 2) - root;
    const fifth = semisOf(st, idx + 4) - root;
    const seventh = green ? semisOf(st, idx + 6) - root : null;
    const minor = third <= 3;
    const dim = minor && fifth <= 6;
    const aug = !minor && fifth >= 8;
    let suffix;
    if (seventh == null) {
      suffix = dim ? "dim" : aug ? "aug" : minor ? "m" : "";
    } else if (dim) {
      suffix = seventh <= 9 ? "dim7" : "m7♭5";
    } else if (minor) {
      suffix = seventh >= 11 ? "mM7" : "m7";
    } else if (aug) {
      suffix = seventh >= 11 ? "augM7" : "aug7";
    } else {
      suffix = seventh >= 11 ? "M7" : "7";
    }
    return suffix;
  }
  function romanChordLabel(st, idx, green) {
    if (idx === 0) return green ? "III7" : "";
    return ROMAN[((idx - 1) % 7)] + chordSuffix(st, idx, green);
  }
  // コード名表記: 実ルート＋性質（C / Dm / Em / G7 / A7 / Bm、移調反映。緑のみはIII7の実名）
  function chordNameLabel(st, idx, green) {
    if (idx === 0 && !green) return "";
    const rootIdx = idx === 0 ? 3 : idx;
    const root = semisOf(st, rootIdx);
    return CHROM[((root % 12) + 12) % 12] + chordSuffix(st, idx, green);
  }
  // 現在の形（idx=度数ビット、green=4キー目）の音名ラベル。手弾き・自動再生共通。
  function shapeLabel(st, idx, green) {
    const semis = semisFor(st, idx, green);
    if (!semis.length) return "";
    if (st.chord) return chordNameStyle === "name" ? chordNameLabel(st, idx, green) : romanChordLabel(st, idx, green);
    return semis.map(semi => displayName(semi, st)).join(" ");
  }
  // パッド真上の大きな音名表示を更新する。自動再生中は再生位置の形を優先。
  function updateCurrentNote(st) {
    const el = st.lane && st.lane.noteEl;
    if (!el) return;
    const label = st._playBits
      ? shapeLabel(st, st._playBits[0] * 1 + st._playBits[1] * 2 + st._playBits[2] * 4, !!st._playBits[3])
      : shapeLabel(st, bitsIdx(st), st.held[3]);
    el.textContent = label || "—";
    el.style.opacity = label ? "1" : "0.4";
    el.style.fontSize = label.length > 14 ? "22px" : label.length > 8 ? "27px" : "34px";
  }
  function setChordNameStyle(style, persist) {
    chordNameStyle = style === "name" ? "name" : "roman";
    if (chordNameUi) chordNameUi.value = chordNameStyle;
    sets.forEach(st => { if (st.el) show(st); });
    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(currentData())); } catch (e) {}
    }
  }
  function setNoteNameStyle(style, persist) {
    noteNameStyle = NOTE_NAME_STYLES.includes(style) ? style : "cde";
    if (noteNameUi) noteNameUi.value = noteNameStyle;
    sets.forEach(st => { st._kbSig = null; if (st.el) { rebuildKb(st); show(st); } });
    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(currentData())); } catch (e) {}
    }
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

  // ---------- MIDI出力（loopMIDI等の仮想ポートへ橋渡し） ----------
  // 4キー演奏（手弾き＋自動再生）を Web MIDI API で選択した出力デバイスへ送る。
  // loopMIDI のポートを選べば、DAW側ではそのポートがMIDI入力として見える。
  const MIDI_OUT_KEY = "fourKeyPianoMidiOut";
  const midiOut = { access: null, output: null, enabled: false, velocity: 100,
    channels: [], deviceName: "", ui: null, ledger: new Map(),
    quantize: 0, quantizeBpm: 0, qAnchor: null,
    settleMs: 40, minNoteMs: 40, minNoteQuantize: true };
  // quantize: 0=OFF / 拍単位, quantizeBpm: 0=セットBPM追従
  // settleMs: 形が落ち着くまでの入力待ち
  // minNoteMs: これ未満しか続かなかった形は送らない（短い中間形・短押しを無視）
  // minNoteQuantize: クオンタイズON時は最小音長をグリッド長に連動させる
  try {
    const saved = JSON.parse(localStorage.getItem(MIDI_OUT_KEY) || "null");
    if (saved) {
      midiOut.velocity = Math.min(127, Math.max(1, Number(saved.velocity) || 100));
      midiOut.channels = Array.isArray(saved.channels) ? saved.channels : [];
      midiOut.deviceName = String(saved.deviceName || "");
      midiOut.enabled = !!saved.enabled;
      midiOut.quantize = [0, 1, 0.5, 0.25, 0.125].includes(Number(saved.quantize)) ? Number(saved.quantize) : 0;
      midiOut.quantizeBpm = Math.min(400, Math.max(0, Number(saved.quantizeBpm) || 0));
      midiOut.settleMs = saved.settleMs == null ? 40
        : Math.min(200, Math.max(0, Number(saved.settleMs) || 0));
      midiOut.minNoteMs = saved.minNoteMs == null ? 40
        : Math.min(1000, Math.max(0, Number(saved.minNoteMs) || 0));
      midiOut.minNoteQuantize = saved.minNoteQuantize == null ? true : !!saved.minNoteQuantize;
    }
  } catch (e) {}
  function midiChannelOf(i) {
    const c = Number(midiOut.channels[i]);
    return (c >= 1 && c <= 16) ? c : (i % 16) + 1;
  }
  function saveMidiOut() {
    try { localStorage.setItem(MIDI_OUT_KEY, JSON.stringify({
      velocity: midiOut.velocity, channels: midiOut.channels,
      deviceName: midiOut.deviceName, enabled: midiOut.enabled,
      quantize: midiOut.quantize, quantizeBpm: midiOut.quantizeBpm,
      settleMs: midiOut.settleMs, minNoteMs: midiOut.minNoteMs,
      minNoteQuantize: midiOut.minNoteQuantize })); } catch (e) {}
  }
  function midiStatus(msg) { if (midiOut.ui) midiOut.ui.status.textContent = msg; }
  function midiSend(bytes, ts) {
    if (!midiOut.enabled || !midiOut.output) return false;
    try { midiOut.output.send(bytes, ts); return true; } catch (e) { return false; }
  }
  // 台帳で重複を数え、同じ音が重なっても最後の1つが終わるまで切らない
  function midiNoteOn(ch, note, ts) {
    note = Math.min(127, Math.max(0, Math.round(note)));
    const key = ch + ":" + note;
    midiOut.ledger.set(key, (midiOut.ledger.get(key) || 0) + 1);
    midiSend([0x90 | (ch - 1), note, midiOut.velocity], ts);
  }
  function midiNoteOff(ch, note, ts) {
    note = Math.min(127, Math.max(0, Math.round(note)));
    const key = ch + ":" + note;
    const n = (midiOut.ledger.get(key) || 0) - 1;
    if (n > 0) { midiOut.ledger.set(key, n); return; }
    midiOut.ledger.delete(key);
    midiSend([0x80 | (ch - 1), note, 0], ts);
  }
  // 手弾き: セットの現在の音集合へ差分だけ送る（押し替えで余分な on/off を出さない）
  function midiApplySet(st, target, ts) {
    const i = sets.indexOf(st);
    if (i < 0) return;
    const ch = midiChannelOf(i);
    const cur = st._midiNotes || new Set();
    cur.forEach(note => { if (!target.has(note)) midiNoteOff(ch, note, ts); });
    target.forEach(note => { if (!cur.has(note)) midiNoteOn(ch, note, ts); });
    st._midiNotes = new Set(target);
    st._midiOnAt = ts || performance.now();
  }
  function midiQuantizeGridMs() {
    if (!midiOut.quantize) return 0;
    const bpm = midiOut.quantizeBpm > 0 ? midiOut.quantizeBpm
      : Math.min(400, Math.max(20, Number(sets[0] && sets[0].score && sets[0].score.bpm) || 120));
    return midiOut.quantize * 60000 / bpm;
  }
  // クオンタイズ: 手弾きの形変化を次のグリッド境界まで溜め、最終形だけを境界時刻で送る。
  // コードを少しずつ押しても中間の形がDAWに残らず、全構成音が同一タイムスタンプになる。
  // グリッドの位相は最初の押下で決まる（最大1グリッド分の遅延と引き換え）。
  // 離鍵フェーズ判定: キー数が減り始めたら「離し中」。離し中の中間形
  // （_##_ → _#__）は別の度数/和音になるため、そのまま送るとDAWの
  // ステップ入力で余計なノーツが追加される。離し中は新規note-onを出さず、
  // 鳴っている音のうち最終形に残らないものだけnote-offする。
  // 新しくキーを押したら（レガートで形を変えたら）解除して通常送信に戻る。
  function midiTrackRelease(st) {
    const heldCount = st.held ? st.held.filter(Boolean).length : 0;
    if (st._midiHeldCount != null) {
      if (heldCount < st._midiHeldCount) st._midiReleasing = true;
      else if (heldCount > st._midiHeldCount) st._midiReleasing = false;
    }
    st._midiHeldCount = heldCount;
  }
  // 離し中は「今鳴っている音 ∩ 目標形」だけに絞る（新規note-onなし、offのみ）
  function midiReleaseFilter(st, target) {
    if (!st._midiReleasing) return target;
    const cur = st._midiNotes || new Set();
    return new Set([...target].filter(note => cur.has(note)));
  }
  // 最小音長: これ未満しか続かなかった形はMIDIへ送らない。
  // 人間は完全同時にキーを離せないので、_##_ → _#__ → ____ のように
  // 離す途中で一瞬だけ現れる中間形や、短すぎるタップをDAWに残さないため。
  // クオンタイズ連動ON時はグリッド長そのものが最小音長になる
  // （グリッドより短いノーツは無視、というRemiの提案そのまま）。
  function midiMinNoteMs() {
    const grid = midiQuantizeGridMs();
    if (grid && midiOut.minNoteQuantize) return grid;
    return Math.min(1000, Math.max(0, Number(midiOut.minNoteMs) || 0));
  }
  function midiClearCandidate(st) {
    if (st._midiCandTimer) { clearTimeout(st._midiCandTimer); st._midiCandTimer = null; }
    st._midiCandidate = null;
  }
  function midiFlushCandidate(st) {
    const cand = st._midiCandidate;
    if (!cand) return;
    midiClearCandidate(st);
    // 離し始めてから生まれた形は、最小音長続いても新規note-onを出さない
    // （離す途中の形を新しい音として記録しない。offのみへ絞る）
    midiApplySet(st, cand.releasing ? midiReleaseFilter(st, cand.target) : cand.target,
      cand.confirmAt);
  }
  function midiSyncSet(st, semis) {
    const i = sets.indexOf(st);
    if (i < 0) return;
    midiTrackRelease(st);
    const target = new Set((semis || []).map(semi => Math.min(127, Math.max(0, 60 + Math.round(semi)))));
    if (st._midiSustainTimer) { clearTimeout(st._midiSustainTimer); st._midiSustainTimer = null; }
    const grid = midiQuantizeGridMs();
    if (!midiOut.enabled || !midiOut.output) {
      midiClearCandidate(st);
      if (st._midiQTimer) { clearTimeout(st._midiQTimer); st._midiQTimer = null; }
      st._midiQPending = null;
      if (st._midiSettleTimer) { clearTimeout(st._midiSettleTimer); st._midiSettleTimer = null; }
      st._midiSettlePending = null;
      midiApplySet(st, midiReleaseFilter(st, target));
      return;
    }
    const now = performance.now();
    // 確定時刻を過ぎた候補は、形が変わる前に確定させる
    // （最小音長ちょうど押して離した場合に取りこぼさない）
    if (st._midiCandidate && st._midiCandidate.confirmAt <= now) midiFlushCandidate(st);
    const cur = st._midiNotes || new Set();
    const sameAsSent = target.size === cur.size && [...target].every(n => cur.has(n));
    if (sameAsSent) { midiClearCandidate(st); return; }
    if (st._midiCandidate && st._midiCandidate.target.size === target.size &&
        [...target].every(n => st._midiCandidate.target.has(n))) return; // 同じ形の継続
    midiClearCandidate(st);
    const settle = Math.min(200, Math.max(0, Number(midiOut.settleMs) || 0));
    // 新規note-onを含む形は「入力待ち」と「最小音長」の長い方だけ続いたら確定。
    // 途中で形が変わったら候補は捨てられるので、短い中間形・短押しは送られない。
    // offだけの形（離鍵）は入力待ちで確定し、音の切れを遅らせすぎない。
    const offOnly = [...target].every(n => cur.has(n));
    const wait = offOnly ? settle : Math.max(settle, midiMinNoteMs());
    if (!wait && !grid) {
      midiApplySet(st, midiReleaseFilter(st, target));
      return;
    }
    let confirmAt = now + wait;
    if (grid) {
      if (midiOut.qAnchor === null) midiOut.qAnchor = now;
      // 最小音長続いたうえで、次のグリッド境界に揃えて送る（遅延は1〜2グリッド）
      confirmAt = midiOut.qAnchor +
        Math.ceil((confirmAt - midiOut.qAnchor) / grid) * grid;
      if (confirmAt <= now) confirmAt += grid;
    }
    st._midiCandidate = { target, since: now, confirmAt, releasing: !!st._midiReleasing };
    st._midiCandTimer = setTimeout(() => {
      st._midiCandTimer = null;
      midiFlushCandidate(st);
    }, Math.max(0, confirmAt - now));
  }
  function midiCancelQuantize() {
    midiOut.qAnchor = null;
    sets.forEach(st => {
      midiClearCandidate(st);
      if (st._midiQTimer) { clearTimeout(st._midiQTimer); st._midiQTimer = null; }
      st._midiQPending = null;
      if (st._midiSettleTimer) { clearTimeout(st._midiSettleTimer); st._midiSettleTimer = null; }
      st._midiSettlePending = null;
      st._midiReleasing = false;
      st._midiHeldCount = st.held ? st.held.filter(Boolean).length : 0;
    });
  }
  function midiPanic() {
    midiCancelQuantize();
    if (midiOut.output && midiOut.output.clear) { try { midiOut.output.clear(); } catch (e) {} }
    const chans = new Set(sets.map((st, i) => midiChannelOf(i)));
    midiOut.ledger.forEach((n, key) => chans.add(Number(key.split(":")[0])));
    chans.forEach(ch => {
      for (let note = 0; note < 128; note++) midiSend([0x80 | (ch - 1), note, 0]);
      midiSend([0xB0 | (ch - 1), 123, 0]); // All Notes Off
      midiSend([0xB0 | (ch - 1), 120, 0]); // All Sound Off
    });
    midiOut.ledger.clear();
    sets.forEach(st => { st._midiNotes = new Set(); });
  }
  // 自動再生: 音声クロック時刻を performance 時刻へ変換して先行送信する
  function midiSchedule(st, semis, s0, noteDur) {
    if (!midiOut.enabled || !midiOut.output || !ctx) return;
    const i = sets.indexOf(st);
    const ch = midiChannelOf(i < 0 ? 0 : i);
    const ts = performance.now() + Math.max(0, (s0 - ctx.currentTime) * 1000);
    semis.forEach(semi => {
      const note = 60 + Math.round(semi);
      midiNoteOn(ch, note, ts);
      midiNoteOff(ch, note, ts + Math.max(30, noteDur * 1000));
    });
  }
  function refreshMidiDevices() {
    const ui = midiOut.ui;
    const outs = midiOut.access ? [...midiOut.access.outputs.values()] : [];
    if (!ui) { // UI未構築でも出力先だけ決める
      midiOut.output = outs.find(o => o.name === midiOut.deviceName) ||
        outs.find(o => /loopmidi/i.test(o.name || "")) || outs[0] || null;
      return;
    }
    ui.deviceSel.innerHTML = "";
    if (!outs.length) {
      const o = document.createElement("option");
      o.value = ""; o.textContent = "（出力デバイスなし）";
      ui.deviceSel.appendChild(o);
      midiOut.output = null;
      return;
    }
    outs.forEach(o => {
      const opt = document.createElement("option");
      opt.value = o.id;
      opt.textContent = o.name || o.id;
      ui.deviceSel.appendChild(opt);
    });
    const pick = outs.find(o => o.name === midiOut.deviceName) ||
      outs.find(o => /loopmidi/i.test(o.name || "")) || outs[0];
    ui.deviceSel.value = pick.id;
    midiOut.output = pick;
    midiOut.deviceName = pick.name || "";
  }
  async function connectMidiOut() {
    if (!navigator.requestMIDIAccess) {
      midiStatus("Web MIDI非対応ブラウザです（Chrome / Edgeで開いてください）");
      return false;
    }
    try {
      midiOut.access = await navigator.requestMIDIAccess({ sysex: false });
    } catch (e) {
      midiStatus("MIDIアクセスが許可されませんでした");
      return false;
    }
    midiOut.access.onstatechange = () => {
      refreshMidiDevices();
      midiStatus(midiOut.output ? "接続中: " + (midiOut.output.name || "") : "出力デバイスがありません");
    };
    refreshMidiDevices();
    midiStatus(midiOut.output
      ? "接続中: " + (midiOut.output.name || "") + "（DAW側でこのポートを入力に選んでください）"
      : "出力デバイスがありません（loopMIDIでポートを作ってから再接続）");
    return !!midiOut.output;
  }
  function renderMidiChannels() {
    const ui = midiOut.ui;
    if (!ui) return;
    ui.chanRow.innerHTML = "";
    sets.forEach((st, i) => {
      const l = document.createElement("label");
      l.textContent = "セット" + (i + 1) + " ch ";
      const sel = document.createElement("select");
      for (let c = 1; c <= 16; c++) {
        const o = document.createElement("option");
        o.value = c; o.textContent = c;
        sel.appendChild(o);
      }
      sel.value = midiChannelOf(i);
      sel.addEventListener("change", () => {
        midiPanic(); // 旧チャンネルの音が残らないように
        midiOut.channels[i] = Number(sel.value);
        saveMidiOut();
      });
      l.appendChild(sel);
      ui.chanRow.appendChild(l);
    });
  }
  function buildMidiOutUi() {
    const anchor = $("kp-sets");
    if (!anchor || !anchor.parentNode || midiOut.ui) return;
    const box = document.createElement("div");
    box.className = "kp-midiout kp-sub";
    box.style.cssText = "display:flex;flex-direction:column;gap:6px;align-items:center;font-size:13px;width:100%;max-width:720px;";
    const row = document.createElement("div");
    row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center;";
    const label = document.createElement("span");
    label.textContent = "MIDI出力";
    label.className = "kp-ink";
    label.style.cssText = "font-weight:500;";
    label.title = "loopMIDI等の仮想ポートへ演奏を送ります。DAW側ではそのポートがMIDI入力になります";
    const enableL = document.createElement("label");
    enableL.className = "kp-midi-enable";
    const enableCb = document.createElement("input");
    enableCb.type = "checkbox";
    enableCb.checked = midiOut.enabled;
    enableL.appendChild(enableCb);
    enableL.appendChild(document.createTextNode(" 有効"));
    const deviceSel = document.createElement("select");
    deviceSel.style.cssText = "max-width:220px;";
    const connectBtn = document.createElement("button");
    connectBtn.type = "button";
    connectBtn.textContent = "接続 / 更新";
    const velL = document.createElement("label");
    velL.className = "kp-midi-vel";
    const velSlider = document.createElement("input");
    velSlider.type = "range"; velSlider.min = 1; velSlider.max = 127; velSlider.step = 1;
    velSlider.value = midiOut.velocity;
    velSlider.style.cssText = "width:110px;";
    const velText = document.createElement("span");
    velText.textContent = "ベロシティ " + midiOut.velocity;
    velL.appendChild(velText);
    velL.appendChild(velSlider);
    // セット数（midiout専用表示。通常モードは設定欄の#kp-numSetsを使う）
    const numSetsL = document.createElement("label");
    numSetsL.className = "kp-midi-numsets";
    numSetsL.style.cssText = "display:none;align-items:center;gap:4px;";
    numSetsL.appendChild(document.createTextNode("セット数 "));
    const numSetsInp = document.createElement("input");
    numSetsInp.type = "number"; numSetsInp.min = 1; numSetsInp.max = MAX_SETS;
    numSetsInp.value = numSets; numSetsInp.style.cssText = "width:52px;";
    numSetsInp.addEventListener("input", onNumSetsInput);
    numSetsInp.addEventListener("change", onNumSetsInput);
    numSetsL.appendChild(numSetsInp);
    const panicBtn = document.createElement("button");
    panicBtn.type = "button";
    panicBtn.className = "kp-midi-panic";
    panicBtn.textContent = "全音停止";
    panicBtn.title = "All Notes Off を送って鳴りっぱなしを止めます";
    const status = document.createElement("span");
    status.className = "kp-ink kp-midi-status";
    status.style.cssText = "font-size:12px;";
    status.textContent = navigator.requestMIDIAccess
      ? "「接続 / 更新」で出力デバイスを選んでください（loopMIDIのポート推奨）"
      : "Web MIDI非対応ブラウザです（Chrome / Edgeで開いてください）";
    const chanRow = document.createElement("div");
    chanRow.className = "kp-midi-chan";
    chanRow.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center;";
    row.appendChild(label);
    row.appendChild(enableL);
    row.appendChild(deviceSel);
    row.appendChild(connectBtn);
    row.appendChild(velL);
    row.appendChild(numSetsL);
    row.appendChild(panicBtn);
    // クオンタイズ行（midioutでもコンパクトに表示する）
    const qRow = document.createElement("div");
    qRow.className = "kp-midi-quantize";
    qRow.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center;";
    const qL = document.createElement("label");
    qL.appendChild(document.createTextNode("クオンタイズ（既定OFF） "));
    const qSel = document.createElement("select");
    [[0, "OFF"], [1, "1拍"], [0.5, "0.5拍"], [0.25, "0.25拍"], [0.125, "0.125拍"]].forEach(([v, t]) => {
      const o = document.createElement("option");
      o.value = v; o.textContent = t;
      qSel.appendChild(o);
    });
    qSel.value = String(midiOut.quantize);
    qSel.title = "手弾きの音をグリッド境界に揃えて送ります。コードを少しずつ押しても中間の形が残りません";
    qL.appendChild(qSel);
    const qBpmL = document.createElement("label");
    qBpmL.appendChild(document.createTextNode("BPM "));
    const qBpmInp = document.createElement("input");
    qBpmInp.type = "number"; qBpmInp.min = 20; qBpmInp.max = 400; qBpmInp.step = 1;
    qBpmInp.style.cssText = "width:64px;";
    qBpmInp.value = midiOut.quantizeBpm > 0 ? midiOut.quantizeBpm
      : Math.min(400, Math.max(20, Number(sets[0] && sets[0].score && sets[0].score.bpm) || 120));
    qBpmInp.title = "クオンタイズのテンポ（初期値はセット1のBPM）";
    qBpmL.appendChild(qBpmInp);
    const settleL = document.createElement("label");
    settleL.appendChild(document.createTextNode("入力待ち "));
    const settleInp = document.createElement("input");
    settleInp.type = "number"; settleInp.min = 0; settleInp.max = 200; settleInp.step = 5;
    settleInp.style.cssText = "width:56px;";
    settleInp.value = midiOut.settleMs;
    settleInp.title = "形が落ち着くまで待ってから最終形だけ送ります（ms）。" +
      "_##_ のような2キー押しで中間の形がDAWのステップ入力に残るのを防ぎます。0で無効";
    settleL.appendChild(settleInp);
    settleL.appendChild(document.createTextNode(" ms"));
    const minNoteL = document.createElement("label");
    minNoteL.appendChild(document.createTextNode("最小音長 "));
    const minNoteInp = document.createElement("input");
    minNoteInp.type = "number"; minNoteInp.min = 0; minNoteInp.max = 1000; minNoteInp.step = 5;
    minNoteInp.style.cssText = "width:60px;";
    minNoteInp.value = midiOut.minNoteMs;
    minNoteInp.title = "これ未満しか続かなかった形は送りません（ms）。" +
      "離す途中で一瞬だけ現れる中間形や短すぎるタップをDAWに残さないため。" +
      "代わりに最大その分だけ送信が遅れます。0で無効（入力待ち分は除く）";
    minNoteL.appendChild(minNoteInp);
    minNoteL.appendChild(document.createTextNode(" ms"));
    const minNoteQL = document.createElement("label");
    const minNoteQCb = document.createElement("input");
    minNoteQCb.type = "checkbox";
    minNoteQCb.checked = midiOut.minNoteQuantize;
    minNoteQCb.title = "クオンタイズON時は最小音長をグリッド長に連動させます" +
      "（グリッドより短いノーツは無視。送信遅延は1〜2グリッド）";
    minNoteQL.appendChild(minNoteQCb);
    minNoteQL.appendChild(document.createTextNode("クオンタイズ連動"));
    const qNote = document.createElement("span");
    qNote.className = "kp-ink";
    qNote.style.cssText = "font-size:12px;";
    qNote.textContent = "手弾きのみ・最小音長未満の形は無視（その分遅延）";
    // 最小音長が主役。クオンタイズは既定OFFで後ろに置く
    qRow.appendChild(minNoteL);
    qRow.appendChild(settleL);
    qRow.appendChild(qL);
    qRow.appendChild(qBpmL);
    qRow.appendChild(minNoteQL);
    qRow.appendChild(qNote);
    box.appendChild(row);
    box.appendChild(qRow);
    box.appendChild(chanRow);
    box.appendChild(status);
    anchor.parentNode.insertBefore(box, anchor);
    midiOut.ui = { box, enableCb, deviceSel, velSlider, velText, status, chanRow, numSetsInp, qSel, qBpmInp, settleInp, minNoteInp, minNoteQCb };
    enableCb.addEventListener("change", async () => {
      midiOut.enabled = enableCb.checked;
      saveMidiOut();
      if (midiOut.enabled && !midiOut.access) await connectMidiOut();
      if (!midiOut.enabled) midiPanic();
    });
    connectBtn.addEventListener("click", async () => {
      midiOut.enabled = true;
      enableCb.checked = true;
      saveMidiOut();
      await connectMidiOut();
    });
    deviceSel.addEventListener("change", () => {
      midiPanic();
      const outs = midiOut.access ? [...midiOut.access.outputs.values()] : [];
      midiOut.output = outs.find(o => o.id === deviceSel.value) || null;
      midiOut.deviceName = midiOut.output ? (midiOut.output.name || "") : "";
      saveMidiOut();
      midiStatus(midiOut.output ? "接続中: " + midiOut.deviceName : "出力デバイスがありません");
    });
    velSlider.addEventListener("input", () => {
      midiOut.velocity = Math.min(127, Math.max(1, Number(velSlider.value) || 100));
      velText.textContent = "ベロシティ " + midiOut.velocity;
      saveMidiOut();
    });
    panicBtn.addEventListener("click", () => midiPanic());
    qSel.addEventListener("change", () => {
      midiPanic(); // 溜まっている形と鳴っている音を切ってから切り替える
      midiOut.quantize = Number(qSel.value) || 0;
      saveMidiOut();
    });
    qBpmInp.addEventListener("change", () => {
      midiOut.quantizeBpm = Math.min(400, Math.max(20, Number(qBpmInp.value) || 120));
      qBpmInp.value = midiOut.quantizeBpm;
      midiOut.qAnchor = null; // 位相を取り直す
      saveMidiOut();
    });
    settleInp.addEventListener("change", () => {
      midiPanic(); // 溜まっている形と鳴っている音を切ってから切り替える
      midiOut.settleMs = Math.min(200, Math.max(0, Number(settleInp.value) || 0));
      settleInp.value = midiOut.settleMs;
      saveMidiOut();
    });
    minNoteInp.addEventListener("change", () => {
      midiPanic();
      midiOut.minNoteMs = Math.min(1000, Math.max(0, Number(minNoteInp.value) || 0));
      minNoteInp.value = midiOut.minNoteMs;
      saveMidiOut();
    });
    minNoteQCb.addEventListener("change", () => {
      midiPanic();
      midiOut.minNoteQuantize = minNoteQCb.checked;
      saveMidiOut();
    });
    renderMidiChannels();
    if (midiOut.enabled) connectMidiOut();
  }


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
    if (typeof d.noteNameStyle === "string") noteNameStyle = NOTE_NAME_STYLES.includes(d.noteNameStyle) ? d.noteNameStyle : "cde";
    if (noteNameUi) noteNameUi.value = noteNameStyle;
    if (typeof d.chordNameStyle === "string") chordNameStyle = d.chordNameStyle === "name" ? "name" : "roman";
    if (chordNameUi) chordNameUi.value = chordNameStyle;
    setNumSets(Number(d.numSets) || 1);
    const legacyScore = typeof d.score === "string" ? d.score : null; // 旧形式（楽譜が1つ）
    (d.sets || []).slice(0, numSets).forEach((s, i) => {
      const st = sets[i];
      if (SCALES[s.scale]) st.scale = s.scale;
      st.transpose = Math.min(12, Math.max(-12, Number(s.transpose) || 0));
      if (Array.isArray(s.map) && s.map.length === KEYS_PER_SET) st.map = s.map.map(String);
      if (typeof s.score === "string") st.score.text = s.score;
      else if (i === 0 && legacyScore !== null) st.score.text = legacyScore;
      if (s.bpm) st.score.bpm = Math.min(MAX_BPM, Math.max(30, Number(s.bpm) || 120));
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
      noteNameStyle,
      chordNameStyle,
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
  // Summer 旧版（2セット・0.5拍ステップ・BPM180・全432ステップ）。
  // 移行判定にだけ使う。
  const SUMMER_OLD_CHORD = [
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
  const SUMMER_OLD_MELODY = [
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
  // Summer（久石譲、MIDIからできるだけ完全再現。4セット・0.25拍ステップ・
  // BPM360・全864ステップ。セット1=コード（左手和声）、2=メロディ（右手最高音）、
  // 3=ハーモニー（内声、移調-10）、4=ベース/アルペジオ（左手最低音、移調-10）。
  // Dメジャー（移調+2）で、中間部のGメジャー転調もそのまま丸めている。
  // 行は空白区切りで並べ、16ステップ（1小節）ごとに区切りを入れる。
  function summerScore(rowsText) {
    const rows = rowsText.split(" ");
    const out = [];
    rows.forEach((r, i) => {
      out.push(r);
      if ((i + 1) % 16 === 0 && i + 1 < rows.length) out.push("====");
    });
    return out.join("\n");
  }
  const SUMMER_CHORD = summerScore([
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "2_2_ ____ 4_44 ____ ____ ____ _999 ____ ____ ____ ____ ____ ____ ____ ____ _###",
    "22__ ____ 4__4 ____ ____ ____ _222 ____ _999 ____ ____ ____ ____ ____ ____ ____",
    "____ _777 ____ ____ ____ ____ ____ ____ __99 ____ ____ ____ ____ ____ ____ ____",
    "____ __33 ____ ____ 2_22 ____ 2_22 ____ 9_99 ____ ____ ____ ____ ____ ____ ____",
    "____ 9_99 ____ ____ ____ ____ ____ ____ ____ ____ 9_99 ____ ____ ____ ____ ____",
    "____ ____ ____ 9_99 ____ ____ ____ ____ ____ ____ ____ ____ 9_99 ____ ____ ____",
    "____ ____ ____ ____ ____ 9_99 ____ ____ ____ ____ ____ ____ ____ ____ 9_99 ____",
    "____ ____ ____ ____ ____ ____ ____ 9_99 ____ ____ ____ ____ ____ ____ ____ ____",
    "2_2_ ____ 4_44 ____ ____ ____ _999 ____ ____ ____ ____ ____ ____ ____ ____ _###",
    "22__ ____ 4__4 ____ ____ ____ _222 ____ _999 ____ ____ ____ ____ ____ ____ ____",
    "____ _777 ____ ____ ____ ____ ____ ____ 9_99 ____ ____ ____ ____ ____ ____ ____",
    "____ 9_99 ____ ____ ____ ____ ____ ____ ____ ____ 9_99 ____ ____ ____ ____ ____",
    "____ ____ ____ 5_55 ____ ____ ____ ____ 9999 ____ ____ ____ ____ ____ ____ ____",
    "____ 3333 ____ ____ 8___ ____ ____ ____ ____ ____ ____ ____ _888 ____ ____ ____",
    "____ ____ ____ ____ _4_4 ____ ____ ____ 8888 ____ ____ ____ ____ ____ ____ ____",
    "4___ ____ ____ ____ 4___ ____ ____ ____ 4_44 ____ ____ ____ 4___ ____ ____ ____",
    "4___ ____ ____ ____ 4___ ____ ____ ____ _3_3 ____ ____ 3__3 ____ ____ 22_2 ____",
    "2___ ____ 2___ ____ 2___ ____ 2___ ____ 2_22 ____ 2_22 ____ 2_22 ____ 2___ ____",
    "2___ ____ 2___ ____ 2___ ____ 2___ ____ _3_3 ____ ____ __33 ____ ____ _2_2 ____",
    "__4_ ____ ____ ____ __4_ ____ ____ ____ 4___ ____ ____ ____ __4_ ____ ____ ____",
    "__4_ ____ ____ ____ __7_ ____ ____ ____ ____ ____ ____ __33 ____ ____ _222 ____",
    "__2_ ____ __2_ ____ __2_ ____ __2_ ____ 2___ ____ __2_ ____ __2_ ____ __2_ ____",
    "__2_ ____ __2_ ____ __2_ ____ __5_ ____ ____ ____ ____ __33 ____ ____ 99_9 ____",
    "____ ____ ____ ____ ____ ____ ____ 99_9 ____ ____ ____ ____ ____ ____ ____ ____",
    "99_9 ____ ____ ____ ____ ____ ____ ____ ____ 99_9 ____ ____ ____ ____ ____ ____",
    "____ ____ 99_9 ____ ____ ____ ____ ____ ____ ____ ____ 99_9 ____ ____ ____ ____",
    "____ ____ ____ ____ 99_9 ____ ____ ____ ____ ____ ____ ____ ____ 33_3 ____ ____",
    "4_4_ ____ ____ ____ 4_44 ____ ____ ____ __44 ____ ____ ____ __44 ____ ____ ____",
    "44_4 ____ ____ ____ 44_4 ____ ____ ____ _444 ____ ____ ____ _44_ ____ ____ ____",
    "_4_4 ____ ____ ____ __44 ____ ____ ____ __44 ____ ____ ____ _4_4 ____ ____ ____",
    "4_44 ____ ____ ____ _4__ ____ ____ ____ 4_44 ____ ____ ____ 99_9 ____ ____ ____",
    "____ ____ ____ ____ ____ 99_9 ____ ____ ____ ____ ____ ____ ____ ____ 99_9 ____",
    "____ ____ ____ ____ ____ ____ ____ 99_9 ____ ____ ____ ____ ____ ____ ____ ____",
    "99_9 ____ ____ ____ ____ ____ ____ ____ ____ 99_9 ____ ____ ____ ____ ____ ____",
    "____ ____ 99_9 ____ ____ ____ ____ ____ ____ ____ ____ 55_5 ____ ____ ____ ____",
    "2_2_ ____ 4_44 ____ ____ ____ _999 ____ ____ ____ ____ ____ ____ ____ ____ _###",
    "22__ ____ 4__4 ____ ____ ____ _222 ____ _999 ____ ____ ____ ____ ____ ____ ____",
    "____ _777 ____ ____ ____ ____ ____ ____ 9_99 ____ ____ ____ ____ ____ ____ ____",
    "____ 9_99 ____ ____ ____ ____ ____ ____ ____ ____ 9_99 ____ ____ ____ ____ ____",
    "____ ____ ____ 5_55 ____ ____ ____ ____ 9999 ____ ____ ____ ____ ____ ____ ____",
    "____ 9999 ____ ____ ____ ____ ____ ____ ____ ____ 9999 ____ ____ ____ ____ ____",
    "____ ____ ____ 9999 ____ ____ ____ ____ ____ ____ ____ ____ 9999 ____ ____ ____",
    "____ ____ ____ ____ ____ 9999 ____ ____ ____ ____ ____ ____ ____ ____ 9999 ____",
    "____ ____ ____ ____ ____ ____ ____ #### 9999 ____ ____ ____ ____ ____ ____ ____",
    "____ 7777 ____ ____ ____ ____ ____ ____ __33 ____ ____ _333 ____ ____ _2_2 ____",
    "9___ ____ ____ ____ ____ ____ ____ ____ ____ 7___ ____ ____ ____ ____ ____ ____"
  ].join(" "));
  const SUMMER_MELODY = summerScore([
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# 5__5 ____ ____ ____ ____ ____ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# _2_2 ____ 22_2 ____ 55_5 ____ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# 5__5 ____ ____ ____ ____ ____ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# _2_2 ____ 2_22 ____ 55_5 ____ ____ ____ ____ 22_2 ____ __22 ____",
    "2_22 ____ #_## 3_33 ____ ____ 2_22 ____ 2_22 ____ ##_# 3__3 ____ ____ ##_# __##",
    "2_22 ____ #_## 3_33 ____ ____ 2_22 ____ 2_22 ____ ##_# 3__3 ____ ____ #__# _#_#",
    "22_2 ____ ##_# 33_3 ____ ____ 22_2 ____ 22_2 ____ _222 ____ _### ##_# 2__2 ____",
    "_4_4 ____ ____ ____ _2_2 ____ _#_# _#_# _2_2 ____ 222_ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# 5__5 ____ ____ ____ ____ ____ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# _2_2 ____ 22_2 ____ 55_5 ____ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# 5__5 ____ ____ ____ ____ ____ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# _2_2 ____ 2_22 ____ 55_5 ____ ____ ____ ____ 22_2 ____ __22 ____",
    "2_22 ____ #_## 3_33 ____ ____ 2_22 ____ 2_22 ____ ##_# 3__3 ____ ____ ##_# __##",
    "2_22 ____ #_## 3_33 ____ ____ 2_22 ____ 2_22 ____ ##_# 3__3 ____ ____ #__# _#_#",
    "22_2 ____ ##_# 33_3 ____ ____ 22_2 ____ 44_4 ____ ____ ____ _### ##_# #__# _##_",
    "4__4 ____ ____ ____ 2__2 ____ 2_2_ ____ 88__ ____ ____ ____ ____ ____ ____ ____",
    "#___ 33__ ____ ____ 2___ ____ 22__ ____ _8__ ____ ____ ____ ____ ____ ____ ____",
    "_#__ ##__ 2_2_ ____ 2_2_ ____ _#__ #___ _#__ ##__ 2_2_ ____ 2_2_ ____ _#__ #___",
    "_#__ ##__ 2_2_ ____ 2_2_ ____ _#__ #___ _8__ ____ ____ ____ ____ ____ ____ ____",
    "#_## #_#_ #__# _#_# #_## _#_# #__# #_#_ #_## #_#_ #__# _#_# #_## _#_# #__# #_#_",
    "#_## #_#_ #__# _#_# #_## _#_# #__# #_#_ #_## #_#_ #__# _#_# #_## _#_# #__# #_#_",
    "#_## #_#_ #__# _#_# #_## _#_# #__# #_#_ #_## #_#_ #__# _#_# #_## _#_# #__# #_#_",
    "#_## #_#_ #__# _#_# #_## _#_# #__# #_#_ #_## #_#_ #__# _#_# #_## _#_# #__# #_#_",
    "#__# #__# __## #_## #__# #_## __## #__# #__# #__# __## #_## #__# #_## __## #__#",
    "#__# #__# __## #_## #__# #_## __## #__# #__# #__# __## #_## #__# #_## __## #__#",
    "#__# #__# __## #_## #__# #_## __## #__# #__# #__# __## #_## #__# #_## __## #__#",
    "#__# #__# __## #_## #__# #_## __## #__# #__# #__# __## #_## #__# #_## __## #__#",
    "#_## #_#_ #__# _#_# #_## _#_# #__# #_#_ #_## #_#_ #__# _#_# #_## _#_# #__# #_#_",
    "#_## #_#_ #__# _#_# #_## _#_# #__# #_#_ #_## #_#_ #__# _#_# #_## _#_# #__# #_#_",
    "#_## #_#_ #__# _#_# #_## _#_# #__# #_#_ #_## #_#_ #__# _#_# #_## _#_# #__# #_#_",
    "#_## #_#_ #__# _#_# #_## _#_# #__# #_#_ #_## #_#_ #__# _#_# #_## _#_# #__# #_#_",
    "2_22 ____ #_## 3_33 ____ ____ 2_22 ____ 2_22 ____ ##_# 3__3 ____ ____ ##_# __##",
    "2_22 ____ #_## 3_33 ____ ____ 2_22 ____ 2_22 ____ ##_# 3__3 ____ ____ #__# _#_#",
    "22_2 ____ ##_# 33_3 ____ ____ 22_2 ____ 22_2 ____ _222 ____ _### ##_# 2__2 ____",
    "_4_4 ____ ____ ____ _2_2 ____ _#_# _#_# _2_2 ____ 222_ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# 5__5 ____ ____ ____ ____ ____ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# _2_2 ____ 22_2 ____ 55_5 ____ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# 5__5 ____ ____ ____ ____ ____ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# _2_2 ____ 2_22 ____ 55_5 ____ ____ ____ ____ 22_2 ____ __22 ____",
    "2_22 ____ #_## 3_33 ____ ____ 2_22 ____ 2_22 ____ ##_# 3__3 ____ ____ ##_# __##",
    "2_22 ____ #_## 3_33 ____ ____ 2_22 ____ 2_22 ____ ##_# 3__3 ____ ____ #__# _#_#",
    "22_2 ____ ##_# 33_3 ____ ____ 22_2 ____ 44_4 ____ ____ ____ _### ##_# #__# _##_",
    "4__4 ____ ____ ____ 4__4 ____ ____ ____ 6666 ____ ____ ____ ____ ____ 2_22 ____",
    "44_4 ____ ____ ____ 2___ ____ 22__ ____ _4__ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# #__# 4__4 ____ ____ ____ 6666 ____ ____ ____ ____ ____ 2_22 ____",
    "##_# _333 ____ ____ _##_ ###_ #___ _#__ ##__ __#_ _2__ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# #__# 4__4 ____ ____ ____ 6666 ____ ____ ____ ____ ____ 2_22 ____",
    "44_4 ____ ____ ____ 2___ ____ 22__ ____ _4__ ____ ____ ____ #_#_ #__# _#_# ##_#",
    "_2_2 ____ #__# 5__5 ____ ____ ____ ____ _33_ ____ ____ 3_3_ ____ ____ __2_ ____",
    "99__ ____ ____ ____ ____ ____ ____ ____ ____ 77__ ____ ____ ____ ____ ____ ____"
  ].join(" "));
  const SUMMER_HARMONY = summerScore([
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ 22_2 ____ __22 ____",
    "2222 ____ #### 3333 ____ ____ 2222 ____ _222 ____ _### _333 ____ ____ ____ ____",
    "2222 ____ #### 3333 ____ ____ 2222 ____ 2__2 ____ _### _333 ____ ____ ____ ____",
    "_222 ____ _### _333 ____ ____ _222 ____ _222 ____ ____ ____ _#_# _#_# ____ ____",
    "____ ____ ____ ____ _222 ____ _### _### _222 ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ 22_2 ____ __22 ____",
    "2222 ____ #### 3333 ____ ____ 2222 ____ _222 ____ _### _333 ____ ____ ____ ____",
    "2222 ____ #### 3333 ____ ____ 2222 ____ 2__2 ____ _### _333 ____ ____ ____ ____",
    "2__2 ____ #__# 3__3 ____ ____ 2__2 ____ 4444 ____ ____ ____ _#_# _#_# ____ ____",
    "____ ____ ____ ____ 22_2 ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "_44_ ____ ____ ____ _22_ ____ 2__2 ____ 888_ ____ ____ ____ ____ ____ ____ ____",
    "4__4 ____ ____ ____ 22_2 ____ ____ ____ 4__4 ____ ____ ____ 22_2 ____ ____ ____",
    "4__4 ____ ____ ____ 22_2 ____ ____ ____ 888_ ____ ____ ____ ____ ____ ____ ____",
    "4__4 ____ ____ ____ 4__4 ____ ____ ____ 4__4 ____ ____ ____ 4__4 ____ ____ ____",
    "4__4 ____ ____ ____ 4__4 ____ ____ ____ 3__3 ____ ____ 3__3 ____ ____ 2_2_ ____",
    "#__# ____ #__# ____ #__# ____ #__# ____ #__# ____ #__# ____ #__# ____ #__# ____",
    "#__# ____ #__# ____ #__# ____ #__# ____ 3__3 ____ ____ 3__3 ____ ____ 2_2_ ____",
    "__44 ____ ____ ____ __44 ____ ____ ____ __44 ____ ____ ____ __44 ____ ____ ____",
    "__44 ____ ____ ____ __44 ____ ____ ____ __33 ____ ____ __33 ____ ____ 2__2 ____",
    "__## ____ __## ____ __## ____ __## ____ __## ____ __## ____ __## ____ __## ____",
    "__## ____ __## ____ __## ____ __## ____ __33 ____ ____ __33 ____ ____ 2__2 ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ __3_ ____ ____ 33__ ____ ____ _2__ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ __3_ ____ ____ 33__ ____ ____ _2__ ____",
    "2222 ____ #### #### 222_ ____ 2222 ____ _222 ____ _### _### 4__4 ____ ____ ____",
    "2222 ____ #### #### _2_2 ____ 2222 ____ 2__2 ____ _### _### 4__4 ____ ____ ____",
    "_222 ____ _### _### 2__2 ____ _222 ____ _222 ____ ____ ____ _#_# _#_# ____ ____",
    "4_44 ____ ____ ____ _222 ____ _### _### _222 ____ ____ ____ 444_ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ 22_2 ____ __22 ____",
    "2222 ____ #### 3333 ____ ____ 2222 ____ _222 ____ _### _333 ____ ____ ____ ____",
    "2222 ____ #### 3333 ____ ____ 2222 ____ 2__2 ____ _### _333 ____ ____ ____ ____",
    "2__2 ____ #__# 3__3 ____ ____ 2__2 ____ 4444 ____ ____ ____ _#_# _#_# ____ ____",
    "____ ____ ____ ____ 4__4 ____ ____ ____ 6666 ____ ____ ____ ____ ____ 2_22 ____",
    "44_4 ____ ____ ____ _22_ ____ 2__2 ____ 444_ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ 4__4 ____ ____ ____ 6666 ____ ____ ____ ____ ____ 2_22 ____",
    "4__4 ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ 4__4 ____ ____ ____ 6666 ____ ____ ____ ____ ____ 2_22 ____",
    "44_4 ____ ____ ____ _22_ ____ 2__2 ____ 444_ ____ ____ ____ ____ ____ ____ ____",
    "____ ____ ____ ____ ____ ____ ____ ____ __33 ____ ____ 33_3 ____ ____ 2__2 ____",
    "_9_9 ____ ____ ____ ____ ____ ____ ____ ____ _7_7 ____ ____ ____ ____ ____ ____"
  ].join(" "));
  const SUMMER_BASS = summerScore([
    "_22_ ____ ##__ ____ _##_ ____ ##__ ____ __2_ ____ #___ ____ __#_ ____ #___ ____",
    "2_2_ ____ _#__ ____ #_#_ ____ _#__ ____ 2___ ____ #_#_ ____ #__# ____ #_#_ ____",
    "_22_ ____ ##__ ____ _##_ ____ ##__ ____ __2_ ____ #___ ____ __#_ ____ #___ ____",
    "2_2_ ____ _#__ ____ #_#_ ____ _#__ ____ 2___ ____ #_#_ ____ #__# ____ #_#_ ____",
    "_22_ ____ ##__ ____ _##_ ____ ##__ ____ __2_ ____ #___ ____ __#_ ____ #___ ____",
    "2_2_ ____ _#__ ____ #_#_ ____ _#__ ____ 2___ ____ #_#_ ____ #__# ____ #_#_ ____",
    "_22_ ____ ##__ ____ _##_ ____ ##__ ____ __2_ ____ #___ ____ __#_ ____ #___ ____",
    "2_2_ ____ _#__ ____ #_#_ ____ _#__ ____ 2___ ____ #_#_ ____ #__# ____ #_#_ ____",
    "2_2_ ____ _#__ #_## 2_2_ ____ _2__ ____ __2_ ____ 2___ ____ __2_ ____ 2___ ____",
    "22__ ____ ###_ #_## 22__ ____ 222_ ____ _22_ ____ 22__ ____ _22_ ____ 22__ ____",
    "_2__ ____ _##_ __## _2__ ____ _22_ ____ __2_ ____ 2___ ____ __2_ ____ 2___ ____",
    "2_2_ ____ _2__ ____ 2_2_ ____ _#__ __## 2_2_ ____ _2__ ____ 2_2_ ____ _2__ ____",
    "_22_ ____ ##__ ____ _##_ ____ ##__ ____ __2_ ____ #___ ____ __#_ ____ #___ ____",
    "2_2_ ____ _#__ ____ #_#_ ____ _#__ ____ 2___ ____ #_#_ ____ #__# ____ #_#_ ____",
    "_22_ ____ ##__ ____ _##_ ____ ##__ ____ __2_ ____ #___ ____ __#_ ____ #___ ____",
    "2_2_ ____ _#__ ____ #_#_ ____ _#__ ____ 2___ ____ #_#_ ____ #__# ____ #_#_ ____",
    "2_2_ ____ _#__ #_## 2_2_ ____ _2__ ____ __2_ ____ 2___ ____ __2_ ____ 2___ ____",
    "22__ ____ ###_ #_## 22__ ____ 222_ ____ _22_ ____ 22__ ____ _22_ ____ 22__ ____",
    "_2__ ____ _##_ __## _2__ ____ _22_ ____ 8_8_ ____ ____ ____ ____ ____ ____ ____",
    "2___ ____ 2_2_ ____ 2__2 ____ 2_2_ ____ _22_ ____ 22__ ____ _22_ ____ 22__ ____",
    "__2_ ____ 2___ ____ __2_ ____ 2___ ____ 2_2_ ____ _2__ ____ 2_2_ ____ _2__ ____",
    "2___ ____ 2_2_ ____ 2__2 ____ 2_2_ ____ _22_ ____ 22__ ____ _22_ ____ 22__ ____",
    "__2_ ____ 2___ ____ __2_ ____ 2___ ____ 2_2_ ____ _2__ ____ 2_2_ ____ _2__ ____",
    "4___ ____ ____ ____ 4___ ____ ____ ____ _4__ ____ ____ ____ _4__ ____ ____ ____",
    "44__ ____ ____ ____ 44__ ____ ____ ____ _3__ ____ ____ 3___ ____ ____ 222_ ____",
    "#___ ____ #___ ____ #___ ____ #___ ____ _#__ ____ _#__ ____ _#__ ____ _#__ ____",
    "##__ ____ ##__ ____ ##__ ____ ##__ ____ _3__ ____ ____ 3___ ____ ____ 222_ ____",
    "__4_ ____ ____ ____ __4_ ____ ____ ____ 4_4_ ____ ____ ____ 4_4_ ____ ____ ____",
    "_44_ ____ ____ ____ _44_ ____ ____ ____ 3_3_ ____ ____ __3_ ____ ____ 22__ ____",
    "__#_ ____ __#_ ____ __#_ ____ __#_ ____ #_#_ ____ #_#_ ____ #_#_ ____ #_#_ ____",
    "_##_ ____ _##_ ____ _##_ ____ _##_ ____ 3_3_ ____ ____ __3_ ____ ____ 22__ ____",
    "2___ ____ 2_2_ ____ _2__ ____ 22__ ____ _2__ ____ _2__ ____ __2_ ____ 2_2_ ____",
    "22__ ____ 22__ ____ 2_2_ ____ 2__2 ____ __3_ ____ ____ 33__ ____ ____ _2__ ____",
    "2___ ____ 2_2_ ____ _2__ ____ 22__ ____ _2__ ____ _2__ ____ __2_ ____ 2_2_ ____",
    "22__ ____ 22__ ____ 2_2_ ____ 2__2 ____ __3_ ____ ____ 33__ ____ ____ _2__ ____",
    "2_2_ ____ #_## #_## _2__ ____ 2_22 ____ __4_ ____ ____ ____ __4_ ____ ____ ____",
    "22__ ____ #_## #_## 22__ ____ 2_22 ____ _44_ ____ ____ ____ 44__ ____ ____ ____",
    "22__ ____ __## __## __2_ ____ __22 ____ __4_ ____ ____ ____ 4___ ____ ____ ____",
    "4_4_ ____ ____ ____ _2__ ____ __## __## 4_4_ ____ ____ ____ _4__ ____ ____ ____",
    "_22_ ____ ##__ ____ _##_ ____ ##__ ____ __2_ ____ #___ ____ __#_ ____ #___ ____",
    "2_2_ ____ _#__ ____ #_#_ ____ _#__ ____ 2___ ____ #_#_ ____ #__# ____ #_#_ ____",
    "_22_ ____ ##__ ____ _##_ ____ ##__ ____ __2_ ____ #___ ____ __#_ ____ #___ ____",
    "2_2_ ____ _#__ ____ #_#_ ____ _#__ ____ 2___ ____ #_#_ ____ #__# ____ #_#_ ____",
    "2_2_ ____ _#__ #_## 2_2_ ____ _2__ ____ __2_ ____ 2___ ____ __2_ ____ 2___ ____",
    "22__ ____ ###_ #_## 22__ ____ 222_ ____ _22_ ____ 22__ ____ _22_ ____ 22__ ____",
    "_2__ ____ _##_ __## _2__ ____ _22_ ____ 8_8_ ____ ____ ____ ____ ____ ____ ____",
    "2___ ____ 2_2_ ____ 2__2 ____ 2_2_ ____ _22_ ____ 22__ ____ _22_ ____ 22__ ____",
    "__2_ ____ 2___ ____ __2_ ____ 2___ ____ 2_2_ ____ _2__ ____ 2_2_ ____ _2__ ____",
    "2___ ____ 2_2_ ____ 2__2 ____ 2_2_ ____ _22_ ____ 22__ ____ _22_ ____ 22__ ____",
    "__2_ ____ 2___ ____ __2_ ____ 2___ ____ 2_2_ ____ _2__ ____ 2_2_ ____ _2__ ____",
    "2___ ____ 2_2_ ____ 2__2 ____ 2_2_ ____ _22_ ____ 22__ ____ _22_ ____ 22__ ____",
    "__2_ ____ 2___ ____ __2_ ____ 2___ ____ 2_2_ ____ _2__ ____ 2_2_ ____ _2__ ____",
    "2___ ____ 2_2_ ____ 4__4 ____ ____ ____ __3_ ____ ____ 33__ ____ ____ _2__ ____",
    "9___ ____ ____ ____ ____ ____ ____ ____ ____ 7___ ____ ____ ____ ____ ____ ____"
  ].join(" "));
  const SUMMER_NAME = "Summer（久石譲）";
  function summerEntry() {
    return {
      name: SUMMER_NAME,
      savedAt: 0,
      data: {
        numSets: 4,
        sets: [
          { scale: SCALE_NAMES[0], transpose: 2, map: defaultMap(0), score: SUMMER_CHORD, bpm: 360, auto: true, chord: true },
          { scale: SCALE_NAMES[0], transpose: 2, map: defaultMap(1), score: SUMMER_MELODY, bpm: 360, auto: true, chord: false },
          { scale: SCALE_NAMES[0], transpose: -10, map: defaultMap(2), score: SUMMER_HARMONY, bpm: 360, auto: true, chord: false },
          { scale: SCALE_NAMES[0], transpose: -10, map: defaultMap(3), score: SUMMER_BASS, bpm: 360, auto: true, chord: false }
        ]
      }
    };
  }
  // ジングルベル（サビ、Cメジャー、BPM240で1行0.5拍、全128ステップ）。
  // 左コード・右メロディ。付点リズムは延長数字で表現。
  const JINGLE_CHORD = [
    "4___", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4___", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4___", "____", "____", "____", "====",
    "__4_", "____", "____", "____", "__4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4___", "____", "____", "____", "====",
    "4_4_", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "4___", "____", "____", "____", "4___", "____", "____", "____"
  ].join("\n");
  const JINGLE_MELODY = [
    "22__", "____", "22__", "____", "44__", "____", "____", "____", "====",
    "22__", "____", "22__", "____", "44__", "____", "____", "____", "====",
    "22__", "____", "2_2_", "____", "3___", "____", "____", "_#__", "====",
    "88__", "____", "____", "____", "____", "____", "____", "____", "====",
    "__2_", "____", "__2_", "____", "__3_", "____", "____", "__#_", "====",
    "__2_", "____", "22__", "____", "22__", "____", "##__", "##__", "====",
    "22__", "____", "_2__", "____", "_2__", "____", "22__", "____", "====",
    "_4__", "____", "____", "____", "4_4_", "____", "____", "____", "====",
    "22__", "____", "22__", "____", "44__", "____", "____", "____", "====",
    "22__", "____", "22__", "____", "44__", "____", "____", "____", "====",
    "22__", "____", "2_2_", "____", "3___", "____", "____", "_#__", "====",
    "88__", "____", "____", "____", "____", "____", "____", "____", "====",
    "__2_", "____", "__2_", "____", "__3_", "____", "____", "__#_", "====",
    "__2_", "____", "22__", "____", "22__", "____", "##__", "##__", "====",
    "2_2_", "____", "2_2_", "____", "__2_", "____", "_2__", "____", "====",
    "8___", "____", "____", "____", "____", "____", "____", "____"
  ].join("\n");
  const JINGLE_NAME = "ジングルベル（サビ）";
  function jingleEntry() {
    return {
      name: JINGLE_NAME,
      savedAt: 0,
      data: {
        numSets: 2,
        sets: [
          { scale: SCALE_NAMES[0], transpose: 0, map: defaultMap(0), score: JINGLE_CHORD, bpm: 240, auto: true, chord: true },
          { scale: SCALE_NAMES[0], transpose: 0, map: defaultMap(1), score: JINGLE_MELODY, bpm: 240, auto: true, chord: false }
        ]
      }
    };
  }
  // We Wish You a Merry Christmas（ハ長調、BPM240で1行0.5拍、全98ステップ）。
  // 左コード・右メロディ。III7は緑だけ。
  const WISH_CHORD = [
    "2___", "____", "====", "6___", "____", "____", "____", "____", "____",
    "====", "__6_", "____", "____", "____", "____", "____", "====", "_6__",
    "____", "____", "____", "____", "____", "====", "6_6_", "____", "____",
    "____", "____", "____", "====", "___6", "____", "____", "____", "____",
    "____", "====", "_66_", "____", "____", "____", "____", "____", "====",
    "__6_", "____", "____", "____", "____", "____", "====", "6___", "____",
    "____", "____", "____", "____", "====", "6___", "____", "____", "____",
    "____", "____", "====", "6_6_", "____", "____", "____", "____", "____",
    "====", "_66_", "____", "____", "____", "____", "____", "====", "6_6_",
    "____", "____", "____", "____", "____", "====", "6___", "____", "____",
    "____", "____", "____", "====", "6_6_", "____", "____", "____", "____",
    "____", "====", "__6_", "____", "____", "____", "____", "____", "====",
    "6___", "____", "____", "____", "____", "____"
  ].join("\n");
  const WISH_MELODY = [
    "2_2_", "____", "====", "2__2", "____", "#__#", "_#_#", "#__#", "###_",
    "====", "_22_", "____", "__2_", "____", "_22_", "____", "====", "_2_2",
    "____", "_#_#", "##_#", "_#_#", "#__#", "====", "222_", "____", "2_2_",
    "____", "2_2_", "____", "====", "22_2", "____", "##_#", "__##", "##_#",
    "_#_#", "====", "2__2", "____", "_22_", "____", "#_#_", "#_#_", "====",
    "_22_", "____", "_2_2", "____", "222_", "____", "====", "4__4", "____",
    "____", "____", "2_2_", "____", "====", "2__2", "____", "2__2", "____",
    "2__2", "____", "====", "444_", "____", "____", "____", "222_", "____",
    "====", "2__2", "____", "222_", "____", "_22_", "____", "====", "4_4_",
    "____", "____", "____", "_2_2", "____", "====", "22_2", "____", "_#_#",
    "_#_#", "2__2", "____", "====", "2_22", "____", "2_2_", "____", "#_#_",
    "#_#_", "====", "_22_", "____", "_2_2", "____", "222_", "____", "====",
    "6__6", "____", "____", "____", "____", "____"
  ].join("\n");
  const WISH_NAME = "We Wish You a Merry Christmas";
  function wishEntry() {
    return {
      name: WISH_NAME,
      savedAt: 0,
      data: {
        numSets: 2,
        sets: [
          { scale: SCALE_NAMES[0], transpose: 0, map: defaultMap(0), score: WISH_CHORD, bpm: 240, auto: true, chord: true },
          { scale: SCALE_NAMES[0], transpose: 0, map: defaultMap(1), score: WISH_MELODY, bpm: 240, auto: true, chord: false }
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
  // ストア未作成時はデフォルト（きらきら星・Never Gonna Give You Up・Summer・ジングルベル）を入れる。
  // 既存ストアには未投入のデフォルトだけ追加する。投入済みフラグがある
  // 名前は、ユーザーが消していても復活させない。同名のユーザー譜面は上書きしない。
  function loadScoreStore() {
    let raw = null;
    try { raw = localStorage.getItem(SCORE_STORE_KEY); } catch (e) { return []; }
    if (raw === null) {
      const seed = [twinkleEntry(), rickEntry(), summerEntry(), jingleEntry(), wishEntry()];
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
      // Summer の追加と旧版（2セット）から新版（4セット）への移行。
      // 未編集の旧デフォルトだけ新版へ差し替える。編集済みの同名譜面は触らず、
      // 投入済みフラグがあれば消していても復活させない。
      const summerSeeded = seeded.includes(SUMMER_NAME);
      const summerEntryInStore = list.find(e => e.name === SUMMER_NAME);
      if (!summerEntryInStore && !summerSeeded) {
        list.push(summerEntry());
        migrated = true;
      } else if (summerEntryInStore) {
        const sSets = summerEntryInStore.data && Array.isArray(summerEntryInStore.data.sets)
          ? summerEntryInStore.data.sets : null;
        const summerOldUnmodified = !!sSets && sSets.length === 2 &&
          sSets[0] && typeof sSets[0].score === "string" && sSets[0].score.trim() === SUMMER_OLD_CHORD && sSets[0].chord === true &&
          sSets[1] && typeof sSets[1].score === "string" && sSets[1].score.trim() === SUMMER_OLD_MELODY && sSets[1].chord === false;
        if (summerOldUnmodified) {
          summerEntryInStore.data = summerEntry().data;
          migrated = true;
        }
      }
      // ジングルベルの追加。同名のユーザー譜面は上書きせず、
      // 投入済みフラグがあれば消していても復活させない。
      if (!list.some(e => e.name === JINGLE_NAME) && !seeded.includes(JINGLE_NAME)) {
        list.push(jingleEntry());
        migrated = true;
      }
      if (!list.some(e => e.name === WISH_NAME) && !seeded.includes(WISH_NAME)) {
        list.push(wishEntry());
        migrated = true;
      }
      const nextSeeded = seeded.filter(n => n !== RICK_OLD_NAME && n !== RICK_NAME && n !== SUMMER_NAME && n !== JINGLE_NAME && n !== WISH_NAME)
        .concat(RICK_NAME, SUMMER_NAME, JINGLE_NAME, WISH_NAME);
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
      if (s.bpm) st.score.bpm = Math.min(MAX_BPM, Math.max(30, Number(s.bpm) || 120));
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
    // 全部再生/全部停止（miniでも譜面ストアは残るのでここに置く）
    const playAllBtn = document.createElement("button");
    playAllBtn.type = "button";
    playAllBtn.className = "kp-play-all";
    playAllBtn.textContent = "全部再生";
    playAllBtn.style.cssText = "font-weight:600;";
    const stopAllBtn = document.createElement("button");
    stopAllBtn.type = "button";
    stopAllBtn.className = "kp-stop-all";
    stopAllBtn.textContent = "全部停止";
    playAllBtn.addEventListener("click", () => {
      // テンポは譜面のある一番左のセットのBPM
      const master = sets.find(st => {
        const p = parsedOf(st);
        return !p.error && p.steps.length;
      }) || sets[0];
      playAllScores(master);
    });
    stopAllBtn.addEventListener("click", () => {
      stopAllScores(sets[0]);
      sharedCursor = 0; resetFollowBeat(); syncCursors();
    });
    row.appendChild(label);
    row.appendChild(nameInp);
    row.appendChild(saveBtn);
    row.appendChild(playAllBtn);
    row.appendChild(stopAllBtn);
    // 軽量描画: 再生中のロール/譜面描画を間引く（音途切れ対策）。
    // 自動でも重ければ段階的に落とすが、手動で常時ONにもできる。
    const liteL = document.createElement("label");
    const liteCb = document.createElement("input");
    liteCb.type = "checkbox";
    liteCb.className = "kp-lite-cb";
    liteCb.checked = liteForced;
    liteCb.addEventListener("change", () => setLiteForced(liteCb.checked));
    liteL.appendChild(liteCb);
    liteL.appendChild(document.createTextNode(" 軽量描画"));
    liteL.title = "再生中のロール・譜面描画を間引いて音途切れを防ぐ（既定は滑らか描画、重いときだけ自動で間引き）";
    row.appendChild(liteL);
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
    syncKeyUi(st);
    st.el.querySelectorAll(".kp-mapInp").forEach((inp, k) => { inp.value = st.map[k]; });
    rebuildKb(st);
    refreshLabels(st);
    show(st);
    syncScoreUi(st);
  }

  function setNumSets(v) {
    numSets = Math.min(MAX_SETS, Math.max(1, v));
    $("kp-numSets").value = numSets;
    if (midiOut.ui && midiOut.ui.numSetsInp) midiOut.ui.numSetsInp.value = numSets;
    buildSets();
  }


  // ---------- スマホ対応: マルチタッチパッド ----------
  // 同じパッドを複数指で押しても、最後の指が離れるまで離鍵しない。
  // pointerleaveは使わない（キャプチャ中は外へ滑ってもup/cancelで確実に離れる）。
  function bindPad(b, st, k) {
    if (!st._padPointers) st._padPointers = [new Set(), new Set(), new Set(), new Set()];
    const ids = st._padPointers[k];
    b.addEventListener("pointerdown", e => {
      e.preventDefault();
      unlockAudio(); // iOS等の自動再生制限: 最初のタップでAudioContextを起こす
      try { b.setPointerCapture(e.pointerId); } catch (_) {}
      const first = ids.size === 0;
      ids.add(e.pointerId);
      if (first) press(st, k);
    });
    const end = e => {
      if (!ids.delete(e.pointerId)) return;
      if (ids.size === 0) release(st, k);
    };
    b.addEventListener("pointerup", end);
    b.addEventListener("pointercancel", end);
    b.addEventListener("lostpointercapture", end);
    b.addEventListener("contextmenu", e => e.preventDefault()); // 長押しメニュー防止
  }
  function unlockAudio() {
    try {
      ensureCtx();
      if (ctx && ctx.state === "suspended") ctx.resume();
    } catch (_) {}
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
      head.className = "kp-set-head";
      head.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;";
      head.innerHTML = "<div class='kp-ink' style='font-size:15px;font-weight:500;'>セット " + (s + 1) + "</div>";
      const sel = document.createElement("select");
      SCALE_NAMES.forEach(n => { const o = document.createElement("option"); o.value = n; o.textContent = n; sel.appendChild(o); });
      sel.addEventListener("change", e => { st.scale = e.target.value; syncKeyUi(st); rebuildKb(st); show(st); });
      const tr = document.createElement("select");
      tr.title = "調（主音）。長調を選ぶとメジャー、短調を選ぶとナチュラルマイナーになります。括弧内は移調の半音数";
      [["長調", "M", KEY_NAMES_MAJOR], ["短調", "m", KEY_NAMES_MINOR]].forEach(([groupLabel, prefix, names]) => {
        const group = document.createElement("optgroup");
        group.label = groupLabel;
        names.forEach((name, pc) => {
          const o = document.createElement("option");
          o.value = prefix + pc;
          o.textContent = name;
          group.appendChild(o);
        });
        tr.appendChild(group);
      });
      tr.addEventListener("change", e => {
        const minor = e.target.value[0] === "m";
        const pc = parseInt(e.target.value.slice(1), 10) || 0;
        st.transpose = transposeForKeyPc(pc, st.transpose);
        st.scale = minor ? "ナチュラルマイナー" : SCALE_NAMES[0];
        sel.value = st.scale;
        syncKeyUi(st);
        rebuildKb(st); show(st);
      });
      head.appendChild(sel);
      const trl = document.createElement("label");
      trl.style.cssText = "font-size:13px;display:inline-flex;gap:4px;align-items:center;";
      trl.className = "kp-sub";
      trl.textContent = "調 ";
      trl.appendChild(tr);
      const trVal = document.createElement("span");
      trl.appendChild(trVal);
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
        bindPad(b, st, k);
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
      mapRow.className = "kp-sub kp-map-row";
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
      unit.className = "kp-unit";
      unit.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:16px;flex:0 1 340px;min-width:min(300px,100%);max-width:100%;box-sizing:border-box;";
      unit.appendChild(buildLaneView(st));
      unit.appendChild(box);
      wrap.appendChild(unit);
      st.el = box;
      st.sel = sel;
      st.tr = tr;
      st.trVal = trVal;
      syncKeyUi(st);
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
    renderMidiChannels();
  }

  function rebuildKb(st) {
    const kb = st.el.querySelector(".kp-kb");
    kb.innerHTML = "";
    for (let n = st.chord ? -6 : 0; n <= Math.max(maxIdx(st), st.chord ? 13 : 0); n++) {
      const d = document.createElement("div");
      d.dataset.idx = n;
      d.dataset.semis = semisOf(st, n);
      d.style.cssText = "flex:0 0 34px;height:90px;background:#fff;border:1px solid #94a3b8;border-radius:0 0 6px 6px;display:flex;align-items:flex-end;justify-content:center;padding-bottom:6px;font-size:11px;color:#1e293b;box-sizing:border-box;transition:background .05s;";
      d.textContent = displayName(semisOf(st, n), st, n >= 1 ? n : null);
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
    noteEl.textContent = shapeLabel(st, bitsIdx(st), st.held[3]) || "—";
    noteEl.style.fontSize = semis.length > 1 ? "20px" : "26px";
    updateCurrentNote(st);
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
    if (ctx.state === "suspended") { try { ctx.resume(); } catch (_) {} }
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
  const MAX_LIVE_VOICES = 160; // 完全再現の同時発音でもCPUを食い潰さない上限
  function registerVoice(v) {
    if (liveVoices.size >= MAX_LIVE_VOICES) {
      // 古い音から短くフェードして間引く
      for (const old of liveVoices) {
        if (liveVoices.size < MAX_LIVE_VOICES) break;
        if (ctx) fadeOutVoice(old, ctx.currentTime, true);
        else liveVoices.delete(old);
      }
    }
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
    const bpm = Math.min(MAX_BPM, Math.max(30, Number(st.score.bpm) || 120));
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
    if (st._midiSustainTimer) clearTimeout(st._midiSustainTimer);
    st._midiSustainTimer = setTimeout(() => {
      st._midiSustainTimer = null;
      if (!st.held.some(Boolean)) midiSyncSet(st, []);
    }, Math.max(0, (end - ctx.currentTime) * 1000));
  }

  // タイ延長: 鳴っている延長ノーツの終わりを max(現在の終わり, 今+beats拍)
  // まで伸ばす。新しい音は作らない（再アタックなし）。MIDI側も
  // note-offタイマーを伸ばすだけで、note-onは出し直さない。
  function extendSustain(st, beats) {
    if (!ctx || !st.sustain || !st.sustain.voices.length) { sustainCurrent(st, beats); return; }
    const bpm = Math.min(MAX_BPM, Math.max(30, Number(st.score.bpm) || 120));
    const t = ctx.currentTime;
    const end = Math.max(st.sustain.until, t + beats * 60 / bpm);
    if (end <= st.sustain.until + 0.001) return; // 既にその先まで鳴る
    const decayStart = Math.max(t + 0.03, end - Math.min(releaseSec, (end - t) * 0.5));
    st.sustain.voices.forEach(v => {
      if (v.fading) return;
      const vol = v.vol || 0.25;
      holdGain(v.g, t);
      v.g.gain.linearRampToValueAtTime(vol, Math.min(t + 0.015, decayStart));
      v.g.gain.setValueAtTime(vol, decayStart);
      v.g.gain.exponentialRampToValueAtTime(0.0001, end);
      try { v.o.stop(end + 0.05); } catch (e) {}
    });
    st.sustain.until = end;
    if (st._midiSustainTimer) clearTimeout(st._midiSustainTimer);
    st._midiSustainTimer = setTimeout(() => {
      st._midiSustainTimer = null;
      if (!st.held.some(Boolean)) midiSyncSet(st, []);
    }, Math.max(0, (end - ctx.currentTime) * 1000));
  }

  function update(st, pressedKey) {
    show(st);
    // タイ行の押し直し: 延長ノーツが鳴っている間に同じ形を押し直しても
    // 再アタックしない。終わりの延長は followCheck 側の sustainRow が行う。
    if (pressedKey !== undefined && st.sustain && ctx && ctx.currentTime < st.sustain.until &&
        st.held.every((h, k) => !!h === !!st.sustain.bits[k])) {
      const steps = parsedOf(st).steps;
      const tieAt = i => steps[i] && steps[i].tie &&
        steps[i].bits.every((b, k) => !!b === st.held[k]);
      if (tieAt(sharedCursor) || tieAt(sharedCursor + 1)) return;
    }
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
    if (!st.held.some(Boolean)) { midiSyncSet(st, []); return; }
    // 離鍵で延長ノーツの形に戻っただけなら鳴らし直さない（延長側が鳴っている）
    if (pressedKey === undefined && st.sustain && ctx && ctx.currentTime < st.sustain.until &&
        st.held.every((h, k) => !h || st.sustain.bits[k])) {
      return;
    }
    const semis = heldSemis(st);
    if (!semis.length) { midiSyncSet(st, []); return; }
    midiSyncSet(st, semis);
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
      if (st._padPointers) st._padPointers.forEach(x => x.clear());
      if (st.el) st.el.querySelectorAll(".kp-pk").forEach(b => { b.style.transform = ""; });
      show(st);
      if (wasHeld) stopNote(st); // 強制停止ではなく通常リリース（延長中なら鳴り切る）
      midiSyncSet(st, []);
    });
  }

  function releaseAll() {
    resetFollowBeat();
    sets.forEach(st => {
      st.laneBlocks.forEach((_, k) => laneOnChange(st, k, false));
      st.held = [false, false, false, false];
      if (st._padPointers) st._padPointers.forEach(x => x.clear());
      if (st.el) st.el.querySelectorAll(".kp-pk").forEach(b => { b.style.transform = ""; });
      show(st);
      stopNote(st, true);
    });
    // 台帳に残っている音（追跡から外れた延長・自動再生含む）も全部止める
    if (ctx) liveVoices.forEach(v => fadeOutVoice(v, ctx.currentTime, true));
    midiPanic();
  }

  function onKeyDown(e) {
    if (!active) return;
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    // Ctrl+I でMIDI出力専用モード切替（#piano <-> #piano&midiout）。入力欄では効かせない（上の判定）
    if (e.ctrlKey && !e.shiftKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "i") {
      e.preventDefault();
      e.stopImmediatePropagation();
      location.hash = parseMidiOutMode() ? "#piano" : "#piano&midiout";
      return;
    }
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
  // タイ延長: 延長ノーツが鳴っている間に同じ形の行が来たら再アタックせず、
  // 終わりを max(現在の終わり, その行の開始+数字拍) まで伸ばす。
  // 例「9___ / 9___」は1音で10拍（0拍目開始+9、1拍目+9=10拍目まで）。
  // 各ステップに tie（タイ継続行か）と effDur（タイ込みの実効拍数）、
  // cellEffDur（セルごとのタイ込み拍数、表示の尾用）を付ける。
  function annotateTies(steps) {
    const sameBits = (a, b) => a.bits.every((v, k) => !!v === !!b.bits[k]);
    steps.forEach((step, i) => {
      step.tie = false;
      step.effDur = step.dur;
      step.cellEffDur = step.cells.map(c => (c >= "1" && c <= "9" ? Number(c) : 1));
      if (!step.bits.some(Boolean)) return;
      // 直前の非休符行が同じ形で、まだ鳴っている間ならタイ継続
      for (let j = i - 1; j >= 0; j--) {
        if (!steps[j].bits.some(Boolean)) continue; // 休符は跨げる
        if (sameBits(steps[j], step) && j + (steps[j].effDur || steps[j].dur) > i) step.tie = true;
        break;
      }
    });
    steps.forEach((step, i) => {
      if (step.tie || !step.bits.some(Boolean)) return;
      let end = i + step.dur;
      const cellEnd = step.cellEffDur.map(d => i + d);
      for (let k = i + 1; k < end && k < steps.length; k++) {
        const s2 = steps[k];
        if (!s2.bits.some(Boolean)) continue;
        if (!sameBits(step, s2)) break; // 別の音が来たらタイはそこで終わり
        end = Math.max(end, k + s2.dur);
        s2.cells.forEach((c, col) => {
          const d = c >= "1" && c <= "9" ? Number(c) : 1;
          cellEnd[col] = Math.max(cellEnd[col], k + d);
        });
      }
      step.effDur = end - i;
      step.cellEffDur = cellEnd.map(e => e - i);
    });
    return steps;
  }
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
    annotateTies(steps);
    return { entries, steps };
  }
  // 譜面パースはテキストが変わるまでキャッシュする。完全再現の譜面は
  // 数千行あり、ステップごとに全セット再パースすると再生がfpsを食う。
  function parsedOf(st) {
    if (st.score._parsedText !== st.score.text) {
      st.score._parsedText = st.score.text;
      st.score._parsed = parseScore(st.score.text);
    }
    return st.score._parsed;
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
      const gap = (document.body.classList.contains("kp-mini") || document.body.classList.contains("kp-midiout-mode")) ? 8 : SCORE_BOTTOM_GAP;
      const h = Math.max(120, Math.floor(panel.clientHeight - top - gap));
      v.style.height = h + "px";
      st.score._viewH = h;
      sizeScoreCanvas(st);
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
    bpm.type = "number"; bpm.min = 30; bpm.max = MAX_BPM; bpm.style.cssText = "width:64px;";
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
    view.style.cssText = "position:relative;height:300px;overflow-y:auto;overflow-x:hidden;border-radius:8px;box-sizing:border-box;";
    // 譜面はDOM行ではなくcanvas描画。スクロール領域の高さだけスペーサーで
    // 確保し、canvasはstickyで画面内に張り付いて可視行だけを描く。
    // 数千行×多セットでもDOMはセットあたり数個で済む。
    const spacer = document.createElement("div");
    spacer.className = "kp-score-spacer";
    spacer.style.cssText = "position:relative;width:100%;";
    const scoreCanvas = document.createElement("canvas");
    scoreCanvas.className = "kp-score-canvas";
    scoreCanvas.style.cssText = "position:sticky;top:0;display:block;width:100%;";
    spacer.appendChild(scoreCanvas);
    view.appendChild(spacer);
    wrap.appendChild(view);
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
    st.score.el = { box, ta, view, msg, bpm, auto, wrap, canvas: scoreCanvas, spacer, editBtn, editorBar };
    view.addEventListener("scroll", () => {
      // 手動スクロール時は小数スクロールの上書きを捨てる（再生/アニメ中は維持）
      if (!playback && Math.abs(scoreDispStep(st) - (st.score.cursor || 0)) < 0.001)
        st.score._renderScroll = null;
      queueDrawScore(st);
    }, { passive: true });
    view.addEventListener("click", e => onEditorClick(st, e));
    view.addEventListener("contextmenu", e => onEditorClick(st, e));
    view.addEventListener("keydown", e => onEditorKey(st, e));
    editorBtns.addRow.addEventListener("click", () => editorInsertLine(st, "____"));
    editorBtns.addSep.addEventListener("click", () => editorInsertLine(st, "===="));
    editorBtns.delRow.addEventListener("click", () => editorDeleteLine(st));
    editorBtns.clear.addEventListener("click", () => applyEditorLines(st, []));
    ta.addEventListener("input", () => { st.score.text = ta.value; sharedCursor = 0; resetFollowBeat(); renderScoreView(st); syncCursors(); });
    bpm.addEventListener("change", () => {
      st.score.bpm = Math.min(MAX_BPM, Math.max(30, Number(bpm.value) || 120));
      bpm.value = st.score.bpm;
    });
    auto.addEventListener("change", () => { st.score.auto = auto.checked; });
    play.addEventListener("click", () => playAllScores(st));
    stop.addEventListener("click", () => { stopAllScores(st); sharedCursor = 0; resetFollowBeat(); syncCursors(); });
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

  // ---------- 譜面canvas描画 ----------
  // DOM行をやめてcanvasに可視行だけ描く（仮想化）。行高は固定30pxなので
  // 行⇔座標の変換は割り算だけ。延長ノーツの尾・現在位置バー・エディタ
  // カーソルも全部canvas側で描く。
  const SCORE_ROW_H = 30;
  const SCORE_PAD = 6;
  const SCORE_NUM_W = 34;
  const SCORE_GAP = 4;
  function scoreGeom(st) {
    const w = (st.score.el && st.score.el.view.clientWidth) || 300;
    const cellW = Math.max(10, (w - SCORE_PAD * 2 - SCORE_NUM_W - SCORE_GAP * 3) / 4);
    return { w, cellW, rowH: SCORE_ROW_H,
      cellX: k => SCORE_PAD + SCORE_NUM_W + k * (cellW + SCORE_GAP) };
  }
  // クリック座標→行/列。列はセル外（番号欄・隙間）なら-1
  function scoreHitTest(st, clientX, clientY) {
    const el = st.score.el;
    if (!el) return null;
    const r = el.view.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top + el.view.scrollTop;
    const line = Math.floor(y / SCORE_ROW_H);
    const lines = st.score._lines || [];
    if (line < 0 || line >= lines.length) return null;
    const g = scoreGeom(st);
    let col = -1;
    for (let k = 0; k < 4; k++) {
      const cx = g.cellX(k);
      if (x >= cx && x < cx + g.cellW) { col = k; break; }
    }
    return { line, col };
  }
  function sizeScoreCanvas(st) {
    const el = st.score.el;
    if (!el || !el.canvas) return;
    const viewH = el.view.clientHeight;
    if (viewH) el.canvas.style.height = viewH + "px";
    const totalH = (st.score._lines ? st.score._lines.length : 0) * SCORE_ROW_H + SCORE_PAD * 2;
    if (el.spacer) el.spacer.style.height = Math.max(totalH, viewH || 0) + "px";
    drawScore(st);
  }
  // 旧名（テスト互換）: 尾のサイズ調整はcanvas再描画に置き換わった
  function sizeLongTails(st) { sizeScoreCanvas(st); }
  // 表示用ステップ（小数）。自動再生中は音声クロックから直接取り、
  // 追従中はカーソルへイージングする。バーとスクロールはこれで連続移動する。
  function scoreDispStep(st) {
    return typeof st.score._dispStep === "number" ? st.score._dispStep : (st.score.cursor || 0);
  }
  function playbackFracStep() {
    if (!playback || !ctx) return null;
    return Math.max(0, (ctx.currentTime - playback.t0) / playback.dur);
  }
  // 小数ステップ -> 譜面の行位置（区切り行を跨ぐ分も補間する）
  function scoreLinePos(st, disp) {
    const steps = parsedOf(st).steps;
    const lineOf = st.score._lineOfStep || [];
    if (!steps.length || !lineOf.length) return 0;
    const c = Math.max(0, disp);
    const i = Math.min(Math.floor(c), steps.length - 1);
    const frac = Math.min(1, c - i);
    const lineA = lineOf[i] !== undefined ? lineOf[i] : i;
    const lineB = lineOf[i + 1] !== undefined ? lineOf[i + 1] : lineA + 1;
    return lineA + (lineB - lineA) * frac;
  }
  function queueDrawScore(st) {
    if (st.score._drawQueued) return;
    st.score._drawQueued = true;
    requestAnimationFrame(() => { st.score._drawQueued = false; drawScore(st); });
  }
  function drawScore(st) {
    const el = st.score.el;
    if (!el || !el.canvas) return;
    const view = el.view;
    const w = view.clientWidth, h = view.clientHeight;
    if (!w || !h) { st.score._drawnRows = 0; return; }
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const cv = el.canvas;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    if (cv.style.height !== h + "px") cv.style.height = h + "px";
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const lines = st.score._lines || [];
    // アニメ中は小数スクロールで描く（実scrollTopは整数に丸められるため）
    const scrollTop = typeof st.score._renderScroll === "number" ? st.score._renderScroll : view.scrollTop;
    const geom = scoreGeom(st);
    if (!lines.length) {
      st.score._drawnRows = 0;
      if (st.score.editing) {
        g.fillStyle = "rgba(140,140,140,.9)";
        g.font = "13px sans-serif";
        g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText("譜面が空です。「行追加」から作れます", w / 2, 24);
      }
      return;
    }
    // 可視行だけ描く。尾が上から伸びてくる分だけ少し遡る
    const first = Math.max(0, Math.floor(scrollTop / SCORE_ROW_H));
    const last = Math.min(lines.length - 1, Math.ceil((scrollTop + h) / SCORE_ROW_H));
    st.score._drawnRows = Math.max(0, last - first + 1);
    const lineY = i => i * SCORE_ROW_H - scrollTop + SCORE_PAD;
    // エディタ選択行の背景
    if (st.score.editing && st.score.editSel.line >= first && st.score.editSel.line <= last) {
      g.fillStyle = "rgba(55,138,221,.18)";
      g.fillRect(2, lineY(st.score.editSel.line) + 1, w - 4, SCORE_ROW_H - 2);
    }
    const tails = [];
    for (let i = first; i <= last; i++) {
      const l = lines[i];
      const y = lineY(i);
      if (/^=+$/.test(l)) {
        g.strokeStyle = "rgba(140,140,140,.55)";
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(SCORE_PAD + SCORE_NUM_W, y + SCORE_ROW_H / 2);
        g.lineTo(w - SCORE_PAD, y + SCORE_ROW_H / 2);
        g.stroke();
        continue;
      }
      if (!/^[#_1-9]{4}$/.test(l)) {
        g.fillStyle = "#e05a4f";
        g.font = "13px monospace";
        g.textAlign = "left"; g.textBaseline = "middle";
        g.fillText(l, SCORE_PAD + SCORE_NUM_W, y + SCORE_ROW_H / 2);
        continue;
      }
      const step = st.score._stepOfLine ? st.score._stepOfLine[i] : -1;
      g.fillStyle = "rgba(140,140,140,.95)";
      g.font = "11px sans-serif";
      g.textAlign = "right"; g.textBaseline = "middle";
      g.fillText(String(step + 1), SCORE_PAD + SCORE_NUM_W - 6, y + SCORE_ROW_H / 2);
      [...l].forEach((ch, k) => {
        const on = ch !== "_";
        const isDigit = ch >= "1" && ch <= "9";
        const x = geom.cellX(k);
        const cy = y + 3, chH = SCORE_ROW_H - 6;
        g.beginPath();
        if (g.roundRect) g.roundRect(x, cy, geom.cellW, chH, 6); else g.rect(x, cy, geom.cellW, chH);
        g.fillStyle = on ? LANE_COLORS[k] : "rgba(140,140,140,.16)";
        g.fill();
        if (isDigit) {
          g.lineWidth = 2;
          g.strokeStyle = "rgba(255,255,255,.7)";
          g.stroke();
          const stepObj = parsedOf(st).steps[step];
          const eff = stepObj && stepObj.cellEffDur ? stepObj.cellEffDur[k] : Number(ch);
          if (Number(ch) > 1 && !(stepObj && stepObj.tie))
            tails.push({ k, x, y: y + SCORE_ROW_H / 2, dur: eff });
        }
        g.fillStyle = on ? PAD_TEXT[k] : "rgba(140,140,140,.8)";
        g.font = (isDigit ? "700 " : "") + "14px monospace";
        g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(ch, x + geom.cellW / 2, y + SCORE_ROW_H / 2 + 1);
        if (st.score.editing && st.score.editSel.line === i && st.score.editSel.col === k) {
          g.lineWidth = 2;
          g.strokeStyle = "#378ADD";
          g.strokeRect(x - 1.5, cy - 1.5, geom.cellW + 3, chH + 3);
          g.strokeStyle = "#fff";
          g.lineWidth = 1;
          g.strokeRect(x - 3, cy - 3, geom.cellW + 6, chH + 6);
        }
      });
    }
    // 可視範囲より上から伸びてくる尾（タイで9拍を超える分も拾う）
    for (let i = Math.max(0, first - 128); i < first; i++) {
      const l = lines[i];
      if (!/^[#_1-9]{4}$/.test(l)) continue;
      const stepObj = parsedOf(st).steps[st.score._stepOfLine ? st.score._stepOfLine[i] : -1];
      if (stepObj && stepObj.tie) continue;
      [...l].forEach((ch, k) => {
        const eff = stepObj && stepObj.cellEffDur ? stepObj.cellEffDur[k]
          : (ch >= "1" && ch <= "9" ? Number(ch) : 1);
        if (ch >= "2" && ch <= "9" && i + eff > first)
          tails.push({ k, x: geom.cellX(k), y: lineY(i) + SCORE_ROW_H / 2, dur: eff });
      });
    }
    // 延長ノーツの尾: 数字セルから拍数ぶん下へ伸ばす
    tails.forEach(t => {
      const tw = geom.cellW * 0.38;
      const tx = t.x + (geom.cellW - tw) / 2;
      const th = (t.dur - 1) * SCORE_ROW_H + 12;
      g.globalAlpha = 0.55;
      g.fillStyle = LANE_COLORS[t.k];
      g.beginPath();
      if (g.roundRect) g.roundRect(tx, t.y, tw, th, tw / 2); else g.rect(tx, t.y, tw, th);
      g.fill();
      g.globalAlpha = 1;
    });
    // 現在位置バー。小数ステップで連続移動する（ステップ単位で跳ばない）。
    // 延長ノーツの行は拍数ぶん伸びる。上端がプレイヘッド。
    const steps = parsedOf(st).steps;
    const disp = scoreDispStep(st);
    if (disp < steps.length) {
      const cur = Math.min(Math.floor(Math.max(0, disp)), steps.length - 1);
      const dur = (steps[cur] && (steps[cur].effDur || steps[cur].dur)) || 1;
      const y = scoreLinePos(st, disp) * SCORE_ROW_H - scrollTop + SCORE_PAD;
      const bh = dur * SCORE_ROW_H;
      if (y + bh > 0 && y < h) {
        g.fillStyle = "rgba(55,138,221,.22)";
        g.beginPath();
        if (g.roundRect) g.roundRect(2, y + 1, w - 4, bh - 2, 8); else g.rect(2, y + 1, w - 4, bh - 2);
        g.fill();
        g.strokeStyle = "rgba(55,138,221,.65)";
        g.lineWidth = 1.5;
        g.stroke();
        g.fillStyle = "rgba(55,138,221,.9)";
        g.fillRect(2, y, w - 4, 2);
      }
    }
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
    const hit = scoreHitTest(st, e.clientX, e.clientY);
    if (!hit) return;
    e.preventDefault();
    const lines = st.score._lines || [];
    if (hit.col >= 0 && /^[#_1-9]{4}$/.test(lines[hit.line] || "")) {
      const duration = e.type === "contextmenu" || e.shiftKey;
      editorSetCell(st, hit.line, hit.col, ch => cycleCell(ch, duration));
    } else {
      st.score.editSel = { line: hit.line, col: st.score.editSel.col };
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
      // 選択行が見える位置までスクロールしてから描く
      const view = st.score.el.view;
      const top = sel.line * SCORE_ROW_H;
      if (top < view.scrollTop) view.scrollTop = top;
      else if (top + SCORE_ROW_H > view.scrollTop + view.clientHeight)
        view.scrollTop = top + SCORE_ROW_H - view.clientHeight;
      renderScoreView(st);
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
      ".kp-view.kp-editing .kp-score-canvas { cursor:pointer; }",
    ].join("\n");
    document.head.appendChild(style);
  })();

  function renderScoreView(st) {
    const el = st.score.el;
    if (!el) return;
    const parsed = parsedOf(st);
    if (parsed.error) el.msg.textContent = parsed.error;
    else if (!st.score.nodes || !st.score.nodes.length) el.msg.textContent = "";
    // エディタでそのまま編集できるよう、元の行（区切り・不正行含む）単位で持つ。
    // DOMは作らず、行モデル＋ステップ対応表だけ更新してcanvasを描き直す。
    const lines = editorLines(st);
    st.score._lines = lines;
    st.score._stepOfLine = new Array(lines.length).fill(-1);
    st.score._lineOfStep = [];
    let step = 0;
    lines.forEach((l, i) => {
      if (/^[#_1-9]{4}$/.test(l)) {
        st.score._stepOfLine[i] = step;
        st.score._lineOfStep[step] = i;
        step++;
      }
    });
    sizeScoreCanvas(st);
  }

  function setCursor(st, c) {
    const steps = parsedOf(st).steps;
    st.score.cursor = c;
    if (!st.score.el) return;
    if (c >= steps.length) {
      drawScore(st);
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
  // オートスクロールがオフのセットがある間は進行しない。自動再生中も進行しない。
  function syncCursors() {
    sets.forEach(st => setCursor(st, sharedCursor));
  }

  function followTargets() {
    return sets
      .map(st => ({ st, steps: parsedOf(st).steps }))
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
      for (let j = Math.max(0, c - 128); j < c; j++) {
        const s = t.steps[j];
        if (s && !s.tie && (s.effDur || s.dur) > c - j) s.bits.forEach((b, k) => { if (b) covering[k] = true; });
      }
      const sustain = t.st.sustain;
      const sustainActive = sustain && ctx && ctx.currentTime < sustain.until;
      return t.steps[c].bits.every((b, k) =>
        !!b === t.st.held[k] ||
        (!b && t.st.held[k] && (covering[k] || (sustainActive && sustain.bits[k]))));
    });
  }
  function sustainRow(targets, c) {
    // 延長ノーツ（数字セル）は、キーを早く離しても拍数ぶん鳴らし切る。
    // タイ継続行は再アタックせず、終わりだけ伸ばす。
    targets.forEach(t => {
      if (c >= t.steps.length) return;
      const step = t.steps[c];
      if (step.tie) extendSustain(t.st, step.dur);
      else if ((step.effDur || step.dur) > 1) sustainCurrent(t.st, step.effDur || step.dur);
    });
  }
  // 拍判定のテンポは譜面のある先頭（左）セットのBPM
  function beatIntervalMs(targets) {
    const bpm = Math.min(MAX_BPM, Math.max(30, Number(targets[0].st.score.bpm) || 120));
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

  // カーソル更新。バーとスクロールの移動はrAF側（animateScores）が
  // 小数ステップで連続補間するので、ここでは跳ばせない。
  // 大きく跳ぶとき（読み込み・先頭戻し）だけ即座に合わせる。
  function highlightStep(st, i) {
    const el = st.score.el;
    if (!el) return;
    st.score.cursor = i;
    const line = st.score._lineOfStep ? st.score._lineOfStep[i] : undefined;
    if (line === undefined) { drawScore(st); return; }
    if (st.score.playing) return; // 自動再生中は音声クロック補間に任せる
    if (st.score.editing) { st.score._dispStep = i; drawScore(st); return; }
    if (Math.abs(scoreDispStep(st) - i) > 8) {
      st.score._dispStep = i;
      st.score._renderScroll = null;
      if (st.score.auto && !st.score.editing) {
        const viewH = el.view.clientHeight || st.score._viewH || 300;
        const maxTop = Math.max(0, (st.score._lines ? st.score._lines.length : 0) * SCORE_ROW_H - viewH);
        el.view.scrollTop = Math.min(maxTop, Math.max(0, line * SCORE_ROW_H - (viewH - SCORE_ROW_H) / 2));
      }
      drawScore(st);
    }
    // 通常の1行進行はrAFがイージングして描く
  }

  // ---------- 軽量描画（再生中の描画間引き） ----------
  // 既定は滑らか（level0: 譜面もロールも毎フレーム補間描画）。
  // フレーム時間が実際に長くなったときだけ段階的に間引き、回復したら戻す:
  //   level1: ロール30fps・譜面描画30Hz
  //   level2: ロール10fps・譜面描画10Hz・ロールブロック生成停止
  // 手動チェックONは最初からlevel2。譜面規模だけでは間引かない。
  let liteForced = false;
  try { liteForced = localStorage.getItem("kpLiteRender") === "1"; } catch (e) {}
  let liteLevel = 0; // 再生中のみ有効。停止で0に戻る（手動ONは次回再生で再適用）
  function setLiteForced(on) {
    liteForced = !!on;
    try { localStorage.setItem("kpLiteRender", on ? "1" : "0"); } catch (e) {}
    if (on && playback) liteLevel = Math.max(liteLevel, 2);
  }
  function initialLiteLevel(targets, bpm) {
    // 規模が大きくても最初は滑らかに。重ければnoteFrameTimeが劣化させる
    return liteForced ? 2 : 0;
  }
  // フレーム時間の移動平均。実際に重いときだけ自動劣化し、軽くなったら戻す
  let frameDtEma = 16, frameSlowCount = 0, frameGoodCount = 0, lastFramePerf = 0;
  function noteFrameTime(nowMs) {
    if (lastFramePerf) {
      const dt = nowMs - lastFramePerf;
      if (dt > 0 && dt < 250) frameDtEma = frameDtEma * 0.9 + dt * 0.1;
    }
    lastFramePerf = nowMs;
    if (!playback) { frameSlowCount = 0; frameGoodCount = 0; return; }
    const floor = liteForced ? 2 : 0;
    if (frameDtEma > 26) {
      frameGoodCount = 0;
      if (liteLevel < 2 && ++frameSlowCount >= 30) {
        liteLevel++;
        frameSlowCount = 0;
        frameDtEma = 20; // すぐ回復判定に入らないよう少し残す
        flash("重いので軽量描画を強めました（level " + liteLevel + "）");
      }
    } else if (frameDtEma < 19) {
      frameSlowCount = 0;
      // 約4秒ぶん軽いフレームが続いたら1段戻す（振動防止に長め）
      if (liteLevel > floor && ++frameGoodCount >= 240) {
        liteLevel--;
        frameGoodCount = 0;
        flash("軽量描画を戻しました（level " + liteLevel + "）");
      }
    } else { frameSlowCount = 0; frameGoodCount = 0; }
  }


  // ---------- セットごとのWorker（自動再生中のみ） ----------
  // セットごとにinline Blob Workerを1つ作り、譜面パース＋ステップ
  // スケジューリングを任せる。Workerは音符イベント（semis・開始offset・
  // 長さ）を少し先までまとめてpostし、メインはオシレータ生成とUIだけ。
  // 開始時刻は全Worker共通のepoch msで渡すのでセット間は同期する。
  // Workerが使えない環境ではメインスレッドの従来スケジューラに落ちる。
  // 上限はセット数そのもの（最大16）。停止・終了・モード退出でterminate。
  const SET_WORKER_SRC = `
    'use strict';
    let notes = [], timer = null, next = 0, startEpoch = 0, durSec = 0.5;
    function semisOf(sc, transpose, idx) {
      const len = sc.length, j = idx - 1;
      const m = ((j % len) + len) % len, oct = Math.floor(j / len);
      return sc[m] + 12 * oct + transpose;
    }
    function semisFor(sc, transpose, chord, idx, green) {
      const len = sc.length;
      if (!chord) { const i = idx + (green ? len : 0); return i === 0 ? [] : [semisOf(sc, transpose, i)]; }
      if (idx === 0 && !green) return [];
      if (len < 3) {
        const degs = idx === 0 ? [3,5,7,9] : [idx,idx+2,idx+4].concat(green ? [idx+6] : []);
        return degs.map(d => semisOf(sc, transpose, d));
      }
      if (idx === 0) {
        const root = semisOf(sc, transpose, 3) - transpose;
        return [-8,4,-1,2,8].map(v => v + (root - 4) + transpose);
      }
      const degs = [idx, idx+2, idx+4]; if (green) degs.push(idx+6);
      const pcs = degs.map(d => { const v = semisOf(sc, transpose, d) - transpose; return ((v % 12) + 12) % 12; });
      const upper = pcs.map(pc => ((pc + 3) % 12) - 3);
      const voicing = [];
      [pcs[0]-12].concat(upper).forEach(v => { if (!voicing.includes(v)) voicing.push(v); });
      return voicing.map(v => v + transpose);
    }
    function parseNotes(text, sc, transpose, chord) {
      const out = []; let step = 0;
      for (const raw of text.split(/\\r?\\n/)) {
        const l = raw.trim(); if (!l) continue;
        if (/^=+$/.test(l)) continue;
        if (!/^[#_1-9]{4}$/.test(l)) return { error: 'parse', notes: out, steps: step };
        const cells = [...l];
        const bits = cells.map(c => c === '_' ? 0 : 1);
        const dur = Math.max(1, ...cells.map(c => (c >= '1' && c <= '9') ? Number(c) : 1));
        const idx = bits[0] + bits[1]*2 + bits[2]*4;
        const semis = semisFor(sc, transpose, chord, idx, !!bits[3]);
        if (semis.length) out.push({ step, semis, durSteps: dur, bits });
        step++;
      }
      // タイ延長: 同じ形が鳴っている間に来たら再アタックせず終わりを伸ばす
      const sameBits = (a, b) => a.bits.every((v, k) => !!v === !!b.bits[k]);
      const merged = [];
      for (const n of out) {
        const prev = merged[merged.length - 1];
        if (prev && sameBits(prev, n) && prev.step + prev.durSteps > n.step) {
          prev.durSteps = Math.max(prev.step + prev.durSteps, n.step + n.durSteps) - prev.step;
        } else merged.push(n);
      }
      return { notes: merged, steps: step };
    }
    function tick() {
      const horizon = (Date.now() - startEpoch) / 1000 + 0.8;
      const batch = [];
      while (next < notes.length && notes[next].step * durSec <= horizon) {
        const n = notes[next++];
        batch.push({ step: n.step, offset: n.step * durSec, semis: n.semis, durSteps: n.durSteps });
      }
      if (batch.length) postMessage({ type: 'notes', batch });
      if (next >= notes.length && timer) { clearInterval(timer); timer = null; postMessage({ type: 'done' }); }
    }
    onmessage = e => {
      const m = e.data || {};
      if (m.type === 'start') {
        const r = parseNotes(m.text, m.scale, m.transpose, m.chord);
        notes = r.notes; next = 0; startEpoch = m.startEpoch; durSec = m.durSec;
        postMessage({ type: 'ready', steps: r.steps, noteCount: notes.length, error: r.error || null });
        if (timer) clearInterval(timer);
        timer = setInterval(tick, 25); tick();
      } else if (m.type === 'stop') {
        if (timer) { clearInterval(timer); timer = null; }
      }
    };
  `;
  let setWorkerUrl = null;
  function makeSetWorker() {
    if (typeof Worker === "undefined" || typeof Blob === "undefined" || !URL.createObjectURL) return null;
    try {
      if (!setWorkerUrl) setWorkerUrl = URL.createObjectURL(new Blob([SET_WORKER_SRC], { type: "text/javascript" }));
      return new Worker(setWorkerUrl);
    } catch (e) { return null; }
  }
  function terminatePlaybackWorkers() {
    if (!playback) return;
    playback.targets.forEach(t => { if (t.worker) { try { t.worker.terminate(); } catch (e) {} t.worker = null; } });
  }

  // ---------- 自動再生スケジューラ ----------
  // 以前は全ステップ分の setTimeout と全音のオシレータを最初に作っていた。
  // 完全再現（数千ステップ×多セット）では数万タイマー＋数万ノードになり重い。
  // 今は単一タイマーが少し先（0.8秒）までだけ音を予約し、表示更新も
  // 現在ステップが変わったときだけ行う。
  let playback = null; // { t0, dur, endBeat, timer, targets:[{st,parsed,next,uiStep,msgStep}] }
  function scheduleStepVoice(st, step, s0, dur) {
    if (step.tie) return; // タイ継続行は再アタックしない（開始行が伸ばして鳴らす）
    const bits = step.bits;
    const semis = semisFor(st, bits[0] * 1 + bits[1] * 2 + bits[2] * 4, !!bits[3]);
    scheduleSemisVoice(st, semis, s0, dur * (step.effDur || step.dur || 1));
  }
  function scheduleSemisVoice(st, semis, s0, noteDur) {
    if (!semis.length) return;
    midiSchedule(st, semis, s0, noteDur);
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
  }
  function playbackTick() {
    if (!playback || !ctx) return;
    const now = ctx.currentTime;
    const horizon = now + 0.8; // 描画ジャンクで音が飢えないよう先読みを拡大
    const uiStep = Math.floor((now - playback.t0) / playback.dur);
    const nowPerf = performance.now() / 1000;
    playback.targets.forEach(t => {
      const steps = t.parsed.steps;
      // Worker担当セットの音符予約はWorkerからのbatchで来る
      while (!t.worker && t.next < steps.length && playback.t0 + t.next * playback.dur <= horizon) {
        scheduleStepVoice(t.st, steps[t.next], playback.t0 + t.next * playback.dur, playback.dur);
        t.next++;
      }
      // 鳴り終わった予約ボイスは台帳側で消える。参照だけ間引く
      if (t.st.score.nodes.length > 256) t.st.score.nodes = t.st.score.nodes.filter(v => liveVoices.has(v));
      const cur = Math.min(uiStep, steps.length - 1);
      // 軽量描画中は表示更新を間引く（音の予約は上のwhileで毎回やる）。
      // uiStepは進めないので、次に描くとき現在位置へ一気に追いつく。
      const uiInterval = liteLevel >= 2 ? 250 : liteLevel === 1 ? 100 : 0;
      const uiDue = !uiInterval || nowPerf * 1000 - (t.lastUiMs || 0) >= uiInterval;
      if (uiStep >= 0 && cur !== t.uiStep && uiDue) {
        t.lastUiMs = nowPerf * 1000;
        // ロール用ブロックは表示範囲（直近）だけ。飛んだステップは作らない
        const from = Math.max(t.uiStep + 1, uiStep - 2, 0);
        for (let i = liteLevel >= 2 ? cur + 1 : from; i <= cur; i++) {
          const step = steps[i];
          if (step.tie) continue; // タイ継続は開始行のブロックが伸びる
          const age = (uiStep - i) * playback.dur;
          step.bits.forEach((b, k) => {
            if (!b) return;
            const cellDur = step.cellEffDur ? step.cellEffDur[k]
              : (step.cells && step.cells[k] >= "1" && step.cells[k] <= "9"
                ? Number(step.cells[k]) : 1);
            const arr = t.st.laneBlocks[k];
            arr.push({ s: nowPerf - age, e: nowPerf - age + cellDur * playback.dur });
            if (arr.length > 512) arr.splice(0, arr.length - 512);
          });
        }
        t.uiStep = cur;
        highlightStep(t.st, cur);
        if (t.msgStep !== cur && (liteLevel ? (cur % 16 === 0) : (cur % 4 === 0 || playback.dur >= 0.25))) {
          t.msgStep = cur;
          if (t.st.score.el) t.st.score.el.msg.textContent = (cur + 1) + " / " + steps.length;
        }
      }
    });
    if (now >= playback.t0 + playback.endBeat * playback.dur + 0.1) {
      const done = playback.targets;
      terminatePlaybackWorkers();
      clearInterval(playback.timer);
      playback = null;
      liteLevel = 0;
      done.forEach(t => {
        t.st.score.nodes = [];
        t.st.score.playing = false;
        t.st._playBits = null;
        updateCurrentNote(t.st);
        t.st.score._renderScroll = null;
        if (t.st.score.el) t.st.score.el.msg.textContent = "再生終了";
      });
    }
  }
  function stopPlayback() {
    if (!playback) return;
    terminatePlaybackWorkers();
    clearInterval(playback.timer);
    playback = null;
    liteLevel = 0;
  }

  function stopScoreSet(st, msg) {
    st.score.playing = false;
    st._playBits = null;
    updateCurrentNote(st);
    st.score._dispStep = st.score.cursor || 0;
    st.score._renderScroll = null;
    if (playback) {
      playback.targets.forEach(t => { if (t.st === st && t.worker) { try { t.worker.terminate(); } catch (e) {} t.worker = null; } });
      playback.targets = playback.targets.filter(t => t.st !== st);
      if (!playback.targets.length) stopPlayback();
    }
    // 即停止は破裂音になるので、鳴っている音は短くフェードして止める
    if (ctx) st.score.nodes.forEach(v => fadeOutVoice(v, ctx.currentTime, true));
    st.score.nodes = [];
    st.score.timers.forEach(clearTimeout);
    st.score.timers = [];
    const el = st.score.el;
    if (el) drawScore(st);
    if (msg && el) el.msg.textContent = msg;
  }

  // 自動再生は全セット同時開始。押したセットのBPMを全セット共通のテンポにして、
  // 同じ開始時刻 t0 でスケジュールするので、コードとメロディがずれない。
  // 譜面の無いセットは飛ばし、パースエラーのセットはそのセットにだけ表示する。
  function playAllScores(master) {
    resetFollowBeat();
    if (!master) master = sets[0];
    const parsedAll = sets.map(st => ({ st, parsed: parsedOf(st) }));
    const targets = parsedAll.filter(p => !p.parsed.error && p.parsed.steps.length);
    // 1セットのエラーで他を止めない。エラーはそのセットにだけ表示する。
    parsedAll.forEach(p => {
      if (p.parsed.error && p.st.score.el) p.st.score.el.msg.textContent = p.parsed.error;
    });
    if (!targets.length) {
      if (master && master.score.el && !parsedAll.find(p => p.st === master).parsed.error)
        master.score.el.msg.textContent = "音符がありません";
      return;
    }
    sets.forEach(st => stopScoreSet(st));
    ensureCtx();
    if (ctx.state === "suspended") ctx.resume();
    const bpm = Math.min(MAX_BPM, Math.max(30, Number(master.score.bpm) || 120));
    const dur = 60 / bpm;
    let endBeat = 0;
    const pbTargets = targets.map(p => {
      p.st.score.playing = true;
      p.st.score.nodes = [];
      let end = p.parsed.steps.length;
      p.parsed.steps.forEach((step, i) => { end = Math.max(end, i + (step.effDur || step.dur || 1)); });
      endBeat = Math.max(endBeat, end);
      return { st: p.st, parsed: p.parsed, next: 0, uiStep: -1, msgStep: -1 };
    });
    sharedCursor = 0;
    pbTargets.forEach(t => {
      t.st.score._dispStep = 0;
      t.st.score._renderScroll = null;
      t.st._playBits = null;
      if (t.st.score.auto && t.st.score.el) t.st.score.el.view.scrollTop = 0;
    });
    liteLevel = initialLiteLevel(pbTargets, bpm);
    if (liteLevel) flash("軽量描画で再生します（level " + liteLevel + "）");
    playback = { t0: ctx.currentTime + 0.05, dur, endBeat, timer: null, targets: pbTargets };
    // セットごとにWorkerを起動。全Workerへ同じ開始epochを渡して同期させる。
    // 音符batchは t0+offset に予約する。Worker生成に失敗したセットは
    // メインスレッドのスケジューラがそのまま担当する（フォールバック）。
    const startEpoch = Date.now() + 50;
    pbTargets.forEach(t => {
      const w = makeSetWorker();
      if (!w) return;
      t.worker = w;
      w.onmessage = e => {
        if (!playback || t.worker !== w) return;
        const m = e.data || {};
        if (m.type === "notes") {
          m.batch.forEach(n => scheduleSemisVoice(t.st, n.semis, playback.t0 + n.offset, playback.dur * n.durSteps));
        }
      };
      w.onerror = () => { // Workerが落ちたらメイン担当に戻す（再生は止めない）
        if (t.worker === w) { t.worker = null; t.next = Math.max(0, Math.floor((ctx.currentTime - playback.t0) / playback.dur)); }
        try { w.terminate(); } catch (err) {}
      };
      w.postMessage({ type: "start", text: t.st.score.text, scale: scaleOf(t.st), transpose: t.st.transpose, chord: !!t.st.chord, startEpoch, durSec: dur });
    });
    playbackTick();
    playback.timer = setInterval(playbackTick, 25);
  }

  function stopAllScores(master) {
    stopPlayback();
    midiPanic(); // 先行送信した自動再生MIDIも止める
    sets.forEach(st => stopScoreSet(st, st === master ? "停止しました" : null));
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
    // 任天堂DS方式: セットごとにcanvasは持たず、場所だけ確保するプレースホルダ。
    // 描画は全セットに伸ばした共有canvas1枚が各領域へ行う。
    const kb = document.createElement("div");
    kb.className = "kp-lane-kb";
    kb.style.cssText = "width:100%;height:84px;display:block;border-radius:6px;";
    const cv = document.createElement("div");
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
      bindPad(b, st, k);
      pads.appendChild(b);
    }
    // 現在の音名をパッドの真上に大きく出す（カード内の小さい表示だけでは見えないため）
    const noteEl = document.createElement("div");
    noteEl.className = "kp-current-note kp-ink";
    noteEl.textContent = "—";
    noteEl.style.cssText = "height:46px;display:flex;align-items:center;justify-content:center;font-size:34px;font-weight:700;line-height:1;letter-spacing:.04em;border:1px solid rgba(128,128,128,.40);border-radius:10px;background:rgba(128,128,128,.14);opacity:.4;overflow:hidden;white-space:nowrap;box-sizing:border-box;";
    view.appendChild(kb);
    view.appendChild(cv);
    view.appendChild(noteEl);
    view.appendChild(pads);
    st.lane = { view, kb, cv, pads, noteEl };
    return view;
  }

  const laneDpr = () => Math.min(1.5, window.devicePixelRatio || 1);
  // 共有canvas1枚を #kp-sets 全体に伸ばし、各セットの鍵盤/ロール領域だけに描く。
  // セット間の隙間は描かない（透明）ので下のUIがそのまま見える。
  let sharedCanvas = null;
  let laneRects = []; // sets と同じ並び: { kb:{x,y,w,h}, cv:{x,y,w,h} }
  let laneResizeObs = null;
  function ensureSharedCanvas() {
    const wrap = $("kp-sets");
    if (!wrap) return null;
    if (!sharedCanvas) {
      sharedCanvas = document.createElement("canvas");
      sharedCanvas.className = "kp-shared-canvas";
      sharedCanvas.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;z-index:5;";
    }
    if (!wrap.contains(sharedCanvas)) wrap.appendChild(sharedCanvas); // buildSetsのinnerHTML=""で外れるので毎回確認
    if (typeof ResizeObserver !== "undefined" && !laneResizeObs) {
      laneResizeObs = new ResizeObserver(() => { if (active) sizeLaneCanvases(); });
      laneResizeObs.observe(wrap);
    }
    return wrap;
  }
  // レイアウトが変わったときだけ測る（毎フレームは測らない）。
  // 折り返し・mini横スクロールでも、スクロール内容座標で矩形を持つ。
  function sizeLaneCanvases() {
    const wrap = ensureSharedCanvas();
    if (!wrap || !sharedCanvas) return;
    const dpr = laneDpr();
    const W = Math.max(wrap.scrollWidth || 0, wrap.clientWidth || 0);
    const H = Math.max(wrap.scrollHeight || 0, wrap.clientHeight || 0);
    let changed = false;
    if (W && H && (sharedCanvas.width !== Math.round(W * dpr) || sharedCanvas.height !== Math.round(H * dpr))) {
      sharedCanvas.width = Math.round(W * dpr);
      sharedCanvas.height = Math.round(H * dpr);
      sharedCanvas.style.width = W + "px";
      sharedCanvas.style.height = H + "px";
      changed = true;
    }
    const wr = wrap.getBoundingClientRect();
    const rectOf = el => {
      if (!el) return { x: 0, y: 0, w: 0, h: 0 };
      const r = el.getBoundingClientRect();
      return {
        x: r.left - wr.left + (wrap.scrollLeft || 0),
        y: r.top - wr.top + (wrap.scrollTop || 0),
        w: r.width, h: r.height
      };
    };
    const next = sets.map(st => st.lane
      ? { kb: rectOf(st.lane.kb), cv: rectOf(st.lane.cv) }
      : { kb: { x: 0, y: 0, w: 0, h: 0 }, cv: { x: 0, y: 0, w: 0, h: 0 } });
    const same = JSON.stringify(next) === JSON.stringify(laneRects);
    laneRects = next;
    if (changed || !same) {
      // 矩形が動いたら隙間に残った旧ピクセルを消して全部描き直す
      const g = sharedCanvas.getContext("2d");
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, sharedCanvas.width, sharedCanvas.height);
      sets.forEach(st => { st._kbSig = null; st._laneWasBusy = true; });
    }
  }
  // 領域矩形へ原点を移し、その矩形でクリップした描画コンテキストを返す
  function regionCtx(rect, radius) {
    if (!sharedCanvas || !rect || !rect.w || !rect.h) return null;
    const dpr = laneDpr();
    const g = sharedCanvas.getContext("2d");
    g.save();
    g.setTransform(dpr, 0, 0, dpr, rect.x * dpr, rect.y * dpr);
    g.beginPath();
    if (g.roundRect) g.roundRect(0, 0, rect.w, rect.h, radius || 0);
    else g.rect(0, 0, rect.w, rect.h);
    g.clip();
    g.clearRect(0, 0, rect.w, rect.h);
    return { ctx: g, w: rect.w, h: rect.h };
  }

  function keyCenterX(midi, ww) {
    const n = Math.min(KB_WHITE + 9, Math.max(0, midi - KB_BASE));
    const o = Math.floor(n / 12), pc = n % 12;
    if (pc in WHITE_IDX) return (o * 7 + WHITE_IDX[pc] + 0.5) * ww;
    return (o * 7 + BLACK_LEFT[pc] + 1) * ww;
  }

  function drawLaneKeyboard(st, rect) {
    const rc = regionCtx(rect, 6);
    if (!rc) return;
    const { ctx: g, w, h } = rc;
    const ww = w / KB_WHITE;
    const kH = h - 14;
    const bw = ww * 0.62;
    const playSemis = st && st._playBits
      ? semisFor(st, st._playBits[0] * 1 + st._playBits[1] * 2 + st._playBits[2] * 4, !!st._playBits[3])
      : (st ? heldSemis(st) : []);
    const playing = new Set(playSemis.map(semi => KB_BASE + semi));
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
    // 白鍵・黒鍵に音名ラベル（表示スタイル追従）。白鍵は下部に横書き、黒鍵は縦書き。
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    for (let i = 0; i < KB_WHITE; i++) {
      const o = Math.floor(i / 7), pc = WHITE_PCS[i % 7];
      const on = isOn(KB_BASE + o * 12 + pc);
      g.font = "700 " + Math.max(10, Math.min(13, ww * 0.42)) + "px sans-serif";
      g.fillStyle = on ? "#0b2a5b" : "#334155";
      g.fillText(displayName(o * 12 + pc, st), i * ww + ww / 2, kH - 4, ww - 2);
    }
    for (let o = 0; o < 2; o++) {
      Object.keys(BLACK_LEFT).forEach(pcStr => {
        const pc = Number(pcStr);
        const cx = (o * 7 + BLACK_LEFT[pc] + 1) * ww;
        g.save();
        g.translate(cx, kH * 0.62 - 3);
        g.rotate(-Math.PI / 2);
        g.font = "700 9px sans-serif";
        g.fillStyle = isOn(KB_BASE + o * 12 + pc) ? "#ffffff" : "#cbd5e1";
        g.textAlign = "left";
        g.fillText(displayName(o * 12 + pc, st), 0, 3, kH * 0.62 - 4);
        g.restore();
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
    g.restore();
  }

  function drawLanes(st, now, rect) {
    const rc = regionCtx(rect, 8);
    if (!rc) return;
    const { ctx: g, w, h } = rc;
    g.fillStyle = "#121317";
    g.fillRect(0, 0, w, h);
    const laneW = w / 4;
    const pps = h / 2.6;
    for (let k = 0; k < 4; k++) {
      const x = k * laneW;
      g.fillStyle = "#1b1c21";
      g.fillRect(x + 2, 0, laneW - 4, h);
      const arr = st.laneBlocks[k];
      let drop = 0;
      while (drop < arr.length && arr[drop].e !== null && now - arr[drop].e > h / pps + 1) drop++;
      if (drop) arr.splice(0, drop);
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
    g.restore();
  }

  // ---------- 譜面アニメーション（rAFで毎フレーム補間） ----------
  // 自動再生中: 小数ステップを音声クロックから取り、バーとスクロールを
  // 連続移動させる。追従中: カーソルへ指数イージングで寄せる。
  // 譜面canvasは可視行だけなので毎フレーム描いても安い。lite時のみ間引く。
  let lastScoreAnimMs = 0, lastAnimMs = 0;
  function animateScores(nowMs) {
    const dt = Math.min(0.1, Math.max(0, (nowMs - (lastAnimMs || nowMs)) / 1000));
    lastAnimMs = nowMs;
    const scoreInterval = playback ? (liteLevel >= 2 ? 100 : liteLevel === 1 ? 33 : 0) : 0;
    const scoreDue = !scoreInterval || nowMs - lastScoreAnimMs >= scoreInterval;
    if (scoreDue) lastScoreAnimMs = nowMs;
    const frac = playbackFracStep();
    sets.forEach(st => {
      const el = st.score.el;
      if (!el) return;
      let animating = false;
      if (playback && st.score.playing && frac !== null) {
        st.score._dispStep = frac;
        const steps = parsedOf(st).steps;
        const cur = Math.min(Math.floor(frac), Math.max(0, steps.length - 1));
        st.score.cursor = cur;
        const bits = steps[cur] ? steps[cur].bits : null;
        const sig = bits ? bits.join("") : "";
        if (st._playBitsSig !== sig) {
          st._playBitsSig = sig;
          st._playBits = bits;
          updateCurrentNote(st);
          // パッドも再生位置に合わせて光らせる（変化時だけDOM更新）
          if (st.lane && st.lane.pads && st.lane.pads.children) {
            for (let k = 0; k < 4; k++) {
              const pad = st.lane.pads.children[k];
              if (pad && pad.style) pad.style.filter = bits && bits[k] ? "brightness(1.45) saturate(1.2)" : "";
            }
          }
        }
        animating = frac < steps.length;
      } else {
        if (st._playBits) {
          st._playBits = null;
          st._playBitsSig = "";
          updateCurrentNote(st);
          if (st.lane && st.lane.pads && st.lane.pads.children)
            for (let k = 0; k < 4; k++) {
              const pad = st.lane.pads.children[k];
              if (pad && pad.style) pad.style.filter = "";
            }
        }
        const target = st.score.cursor || 0;
        const disp = scoreDispStep(st);
        const diff = target - disp;
        if (Math.abs(diff) > 0.001) {
          // 指数イージング（フレームレート非依存）。速い進行にも追いつく
          st.score._dispStep = disp + diff * (1 - Math.exp(-dt * 12));
          if (Math.abs(target - st.score._dispStep) <= 0.001) st.score._dispStep = target;
          animating = true;
        }
      }
      if (!animating) {
        if (st.score._renderScroll !== null && st.score._renderScroll !== undefined) {
          st.score._renderScroll = null;
          drawScore(st);
        }
        return;
      }
      if (st.score.auto && !st.score.editing) {
        const viewH = el.view.clientHeight || st.score._viewH || 300;
        const maxTop = Math.max(0, (st.score._lines ? st.score._lines.length : 0) * SCORE_ROW_H - viewH);
        const top = Math.min(maxTop, Math.max(0,
          scoreLinePos(st, scoreDispStep(st)) * SCORE_ROW_H - (viewH - SCORE_ROW_H) / 2));
        st.score._renderScroll = top;
        if (Math.abs(el.view.scrollTop - top) > 0.5) el.view.scrollTop = top;
      }
      if (scoreDue) {
        st.score._animDraws = (st.score._animDraws || 0) + 1;
        drawScore(st);
      }
    });
  }

  let lastRollMs = 0;
  let fpsCount = 0, fpsLastMs = 0;
  function drawLaneFrame() {
    if (!active) return;
    // 先に次フレームを予約する。描画で例外が出てもループとFPS表示が死なない
    laneRaf = requestAnimationFrame(drawLaneFrame);
    try { drawLaneFrameBody(); } catch (e) { /* 1フレーム落として継続 */ }
  }
  function drawLaneFrameBody() {
    const nowMs = performance.now();
    noteFrameTime(nowMs);
    // canvasのfps表示: この単一rAFループの実フレーム数を出す（0のままにしない）
    fpsCount++;
    if (!fpsLastMs) fpsLastMs = nowMs;
    if (nowMs - fpsLastMs >= 500) {
      const fpsEl = document.getElementById("stat-fps");
      if (fpsEl) fpsEl.textContent = Math.round(fpsCount * 1000 / (nowMs - fpsLastMs));
      fpsCount = 0;
      fpsLastMs = nowMs;
    }
    const now = nowMs / 1000;
    animateScores(nowMs);
    if (!sharedCanvas || laneRects.length !== sets.length) sizeLaneCanvases();
    // 軽量描画中はロール再描画を間引く（既定は毎フレーム）
    const rollInterval = playback ? (liteLevel >= 2 ? 100 : liteLevel === 1 ? 33 : 0) : 0;
    const rollDue = !rollInterval || nowMs - lastRollMs >= rollInterval;
    if (rollDue) lastRollMs = nowMs;
    sets.forEach((st, i) => {
      const rects = laneRects[i];
      if (!rects) return;
      // 鍵盤は押下状態が変わったときだけ描き直す（自動再生中は静止画）
      const kbSig = st.held.join("") + "|" + st.scale + "|" + st.transpose + "|" + (st.chord ? 1 : 0) + "|" + noteNameStyle
        + "|" + (st._playBits ? st._playBits.join("") : "");
      if (st._kbSig !== kbSig && rects.kb.w) {
        st._kbSig = kbSig;
        drawLaneKeyboard(st, rects.kb);
      }
      // ロールはブロックがある間だけ。空になったら1回だけ消して止まる
      const hasBlocks = st.laneBlocks.some(a => a.length);
      if (rollDue && (hasBlocks || st._laneWasBusy)) {
        drawLanes(st, now, rects.cv);
        st._laneWasBusy = st.laneBlocks.some(a => a.length);
      }
    });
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
    midi.bpm = Math.min(MAX_BPM, Math.max(30, midi.bpm || 120));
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
  // ピッチクラスの重み付き集合から一番合う和音形を選ぶ。
  // 三和音と七の和音は常に対等に候補にし（七の音が無いのに七の和音を
  // 選んだり、あるのに三和音で済ませたりしない）、構成音の不足・
  // 余分な音・ルートの有無・ベースがルートかで採点する。
  // 緑のみIII7（ドミナントセブンス）も候補。weightedPcs: Map(pc -> 重み)
  function chooseChordShape(scale, rootPc, weightedPcs, bassPc) {
    const len = scale.length;
    const degreePc = idx => {
      const j = idx - 1;
      const semis = scale[((j % len) + len) % len] + 12 * Math.floor(j / len);
      return ((semis % 12) + 12 + rootPc) % 12;
    };
    let best = null;
    const consider = (bitsValue, green, chordPcs, root) => {
      const uniq = [...new Set(chordPcs)];
      let matchedW = 0, unmatchedW = 0, matched = 0;
      weightedPcs.forEach((w, pc) => {
        if (uniq.includes(pc)) { matchedW += w; matched++; }
        else unmatchedW += w;
      });
      if (!matched) return;
      const missing = uniq.filter(pc => !weightedPcs.has(pc)).length;
      // 短い残響・経過音程度の弱い音は構成音として数えすぎない
      // （前のコードの残りで七の和音に化けるのを防ぐ）
      const weak = uniq.filter(pc => {
        const w = weightedPcs.get(pc);
        return w != null && w < 0.5;
      }).length;
      const score = matchedW * 3 - unmatchedW * 2 - missing * 0.6 - weak * 0.9
        - (green ? 0.4 : 0)
        + (weightedPcs.has(root) ? 0.8 : 0)
        + (bassPc === root ? 0.8 : 0);
      if (!best || score > best.score) {
        best = { bitsValue, green, score, matched,
          unmatched: weightedPcs.size - matched, chordPcs: uniq, root };
      }
    };
    for (let idx = 1; idx <= Math.min(len, 7); idx++) {
      const triad = [idx, idx + 2, idx + 4].map(degreePc);
      consider(idx, false, triad, degreePc(idx));
      consider(idx, true, triad.concat(degreePc(idx + 6)), degreePc(idx));
    }
    if (len >= 3) {
      const root = degreePc(3);
      consider(0, true, [0, 4, 7, 10].map(v => (root + v) % 12), root);
    }
    return best;
  }
  // ステップ区間 [stepStart, stepEnd) に重なる音から重み付きピッチクラスを作る。
  // そのステップで始まる音（少し遅れた音・アルペジオ・後から足す七の音も含む）を
  // 重く、前ステップから残って短く切れる音（前のコードの残響）を軽くする。
  function weightedPcsAt(notes, step, stepTicks) {
    const stepStart = step * stepTicks, stepEnd = stepStart + stepTicks;
    const weighted = new Map();
    let bassPc = null, bassPitch = Infinity, onsetCount = 0;
    notes.forEach(n => {
      const isOnset = Math.round(n.start / stepTicks) === step;
      if (isOnset) onsetCount++;
      const overlap = Math.min(n.end, stepEnd) - Math.max(n.start, stepStart);
      if (overlap <= 0 && !isOnset) return;
      const w = Math.max(0.15, Math.min(1, overlap / stepTicks)) + (isOnset ? 0.75 : 0);
      const pc = ((n.pitch % 12) + 12) % 12;
      if (w > (weighted.get(pc) || 0)) weighted.set(pc, w);
      if ((isOnset || overlap > 0) && n.pitch < bassPitch) {
        bassPitch = n.pitch; bassPc = pc;
      }
    });
    return { weighted, bassPc, onsetCount };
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

    // --- コード: ステップ区間に重なる音（重み付き）から度数を判定 ---
    // 開始ちょうどの瞬間だけ見ると、少し遅れた音・アルペジオ・後から
    // 足される七の音を取りこぼすので、区間全体で見る。
    const chordRows = new Array(totalSteps).fill("____");
    let prevShape = null; // {bitsValue, green, step, endStep}
    for (let step = 0; step < totalSteps; step++) {
      const { weighted, bassPc, onsetCount } = weightedPcsAt(chordNotes, step, stepTicks);
      if (!weighted.size || !onsetCount) continue;
      const best = chooseChordShape(scale, rootPc, weighted, bassPc);
      if (!best) continue;
      // 持続: このステップで始まった音が終わるまで（次のコード開始で打ち切り）
      let endStep = step + 1;
      chordNotes.forEach(n => {
        if (Math.round(n.start / stepTicks) === step) {
          endStep = Math.max(endStep, Math.ceil(n.end / stepTicks));
        }
      });
      for (let s2 = step + 1; s2 < Math.min(endStep, totalSteps); s2++) {
        if (chordNotes.some(n => Math.round(n.start / stepTicks) === s2)) {
          // 次の開始が同じ形の続き（アルペジオ等）なら打ち切らない
          const nx = weightedPcsAt(chordNotes, s2, stepTicks);
          const nb = chooseChordShape(scale, rootPc, nx.weighted, nx.bassPc);
          if (!nb || nb.bitsValue !== best.bitsValue || nb.green !== best.green) {
            endStep = s2; break;
          }
        }
      }
      const dur = Math.max(1, Math.min(9, endStep - step));
      const sameAsPrev = prevShape && prevShape.bitsValue === best.bitsValue
        && prevShape.green === best.green;
      if (sameAsPrev && step < prevShape.endStep) {
        // 同じ形が鳴っている最中の追加音（アルペジオの続き等）は
        // 再トリガーせず、前の行の長さを伸ばす
        const newEnd = Math.max(prevShape.endStep, step + dur);
        chordRows[prevShape.step] = shapeRow(best.bitsValue, best.green,
          Math.max(1, Math.min(9, newEnd - prevShape.step)));
        prevShape.endStep = newEnd;
        continue;
      }
      snapped += best.unmatched;
      chordRows[step] = shapeRow(best.bitsValue, best.green, dur);
      prevShape = { bitsValue: best.bitsValue, green: best.green, step, endStep: step + dur };
    }

    const bpm = Math.min(MAX_BPM, Math.max(30, Math.round(midi.bpm / stepBeats)));
    return {
      chordScore: withPhrases(chordRows),
      melodyScore: withPhrases(melodyRows),
      steps: totalSteps, bpm, snapped, transpose
    };
  }

  // 譜面行（セットごとの行配列＋移調/和音フラグ）が各ステップで鳴らす
  // ピッチクラスと音高の集合。再現率の計算に使う。
  function soundedAt(rowsList, scaleName) {
    const byStep = new Map();
    rowsList.forEach(({ rows, transpose, chord }) => {
      rows.forEach((row, step) => {
        if (!row || row === "____") return;
        const bits = [...row].map(c => (c === "_" ? 0 : 1));
        const idx = bits[0] * 1 + bits[1] * 2 + bits[2] * 4;
        const semis = semisFor({ scale: scaleName, transpose, chord }, idx, !!bits[3]);
        if (!semis.length) return;
        if (!byStep.has(step)) byStep.set(step, { pcs: new Set(), pitches: new Set() });
        const e = byStep.get(step);
        semis.forEach(s => { e.pcs.add(((s % 12) + 12) % 12); e.pitches.add(60 + s); });
      });
    });
    return byStep;
  }
  function coverageOf(notes, stepTicks, sounded) {
    let pcHit = 0, pitchHit = 0;
    notes.forEach(n => {
      const e = sounded.get(Math.round(n.start / stepTicks));
      if (!e) return;
      if (e.pcs.has(n.pitch % 12)) pcHit++;
      if (e.pitches.has(n.pitch)) pitchHit++;
    });
    return {
      total: notes.length, pcHit, pitchHit,
      pcPct: notes.length ? pcHit / notes.length * 100 : 100,
      pitchPct: notes.length ? pitchHit / notes.length * 100 : 100
    };
  }

  // クオンタイズ自動選択: オンセットの99%以上が乗る一番粗いグリッド。
  // 乗らなければ 0.0625拍（六十四分）まで細かくする。
  function autoStepBeats(midi, notes) {
    const cand = [1, 0.5, 0.25, 0.125, 0.0625];
    if (!notes || !notes.length) return 0.25;
    for (const step of cand) {
      const ticks = Math.max(1, Math.round(midi.division * step));
      const on = notes.filter(n => n.start % ticks === 0).length;
      if (on / notes.length >= 0.99) return step;
    }
    return 0.0625;
  }

  // MIDI -> 完全再現（セット数制限なし、実用上限MAX_SETSまで必要分だけ作る）。
  // セット1=コード、2=メロディ（最高音）、以降はハーモニー/ベース/追加ボイスを
  // 残りの音が無くなるまで増やす。スケール外の音は移調をずらした専用セットで拾う。
  // stepBeats は 1/0.5/0.25/0.125/0.0625、0 または "auto" で自動選択。
  // 細かくした分だけBPMを倍にして実時間を保つ（0.5拍=BPM2倍、0.125拍=BPM8倍）。
  function convertMidiFull(midi, chordIdx, melodyIdx, scaleName, rootPc, stepBeats, useAllTracks) {
    const scale = SCALES[scaleName] || SCALES[SCALE_NAMES[0]];
    const len = scale.length;
    const transpose = rootPc <= 6 ? rootPc : rootPc - 12;
    const equivTranspose = want => {
      let best = null;
      for (let t = -12; t <= 12; t++) {
        if (((t - want) % 12 + 12) % 12 !== 0) continue;
        if (best === null || Math.abs(t - want) < Math.abs(best - want)) best = t;
      }
      return best;
    };

    const tag = (notes, src) => notes.map(n => Object.assign({}, n, { src }));
    const melodyNotes = tag((midi.tracks[melodyIdx] || { notes: [] }).notes, "melody");
    const chordNotes = chordIdx === melodyIdx ? [] :
      tag((midi.tracks[chordIdx] || { notes: [] }).notes, "chord");
    let otherNotes = [];
    if (useAllTracks) {
      midi.tracks.forEach(t => {
        if (t.index === chordIdx || t.index === melodyIdx) return;
        otherNotes = otherNotes.concat(tag(t.notes.filter(n => n.channel !== 9), "other"));
      });
    }
    const pool = melodyNotes.concat(chordNotes, otherNotes);
    if (!stepBeats || stepBeats === "auto") stepBeats = autoStepBeats(midi, pool);
    const stepTicks = Math.max(1, Math.round(midi.division * stepBeats));
    const maxEnd = Math.max(0, ...pool.map(n => n.end));
    const totalSteps = Math.max(1, Math.ceil(maxEnd / stepTicks));
    const stepOf = n => Math.round(n.start / stepTicks);
    const durStepsOf = n => Math.max(1, Math.round((n.end - n.start) / stepTicks));
    const byStep = new Map();
    pool.forEach(n => {
      const stp = stepOf(n);
      if (stp >= totalSteps) return;
      if (!byStep.has(stp)) byStep.set(stp, []);
      byStep.get(stp).push(n);
    });
    const stepsAsc = [...byStep.keys()].sort((a, b) => a - b);
    const scalePcs = new Set(scale.map(v => (v + rootPc) % 12));

    const sounded = new Map();
    const addSounded = (step, semisList) => {
      if (!sounded.has(step)) sounded.set(step, { pcs: new Set(), pitches: new Set() });
      const e = sounded.get(step);
      semisList.forEach(v => { e.pcs.add(((v % 12) + 12) % 12); e.pitches.add(60 + v); });
    };
    const isCovered = n => {
      const e = sounded.get(stepOf(n));
      return !!(e && e.pcs.has(n.pitch % 12));
    };
    const uncovered = () => pool.filter(n => stepOf(n) < totalSteps && !isCovered(n));

    const degreeSemis = idx => {
      const j = idx - 1;
      return scale[((j % len) + len) % len] + 12 * Math.floor(j / len);
    };
    function shapeForPitch(pitch, setTranspose) {
      const rel = pitch - 60 - setTranspose;
      for (let fold = 0; fold <= 4; fold++) {
        for (const cand of fold === 0 ? [rel] : [rel - 12 * fold, rel + 12 * fold]) {
          for (let bits = 1; bits <= 7; bits++) {
            if (degreeSemis(bits) === cand) return { bits, green: false };
            if (degreeSemis(bits + len) === cand) return { bits, green: true };
          }
        }
      }
      return null;
    }

    const defs = [];
    function newDef(role, chord, setTranspose, offset) {
      const def = {
        role, chord, transpose: setTranspose, offset: offset || 0,
        rows: new Array(totalSteps).fill("____"), placed: []
      };
      defs.push(def);
      return def;
    }
    function placeSingle(def, note) {
      const step = stepOf(note);
      if (step >= totalSteps || def.rows[step] !== "____") return false;
      const shape = shapeForPitch(note.pitch, def.transpose);
      if (!shape) return false;
      const dur = durStepsOf(note);
      const row = shapeRow(shape.bits, shape.green, Math.min(9, dur));
      def.rows[step] = row;
      def.placed.push({ step, durSteps: dur, row, note });
      addSounded(step, semisFor(
        { scale: scaleName, transpose: def.transpose, chord: false },
        shape.bits, shape.green));
      return true;
    }

    // --- メロディ: ステップごとに最高音 ---
    const melodyDef = newDef("メロディ", false, transpose, 0);
    stepsAsc.forEach(step => {
      const cands = byStep.get(step).filter(n => n.src === "melody")
        .sort((a, b) => b.pitch - a.pitch);
      for (const n of cands) { if (!isCovered(n) && placeSingle(melodyDef, n)) break; }
    });

    // --- 追加ボイス: 残りが無くなるまでセットを増やす ---
    let extraCount = 0;
    function addVoiceSet() {
      const rest = uncovered();
      if (!rest.length) return false;
      let best = null;
      for (let d = -6; d <= 6; d++) {
        const pcs = new Set(scale.map(v => (v + rootPc + d) % 12));
        const stepsHit = new Set();
        let notesHit = 0;
        rest.forEach(n => {
          if (pcs.has(n.pitch % 12)) { stepsHit.add(stepOf(n)); notesHit++; }
        });
        const score = stepsHit.size * 1000 + notesHit - Math.abs(d);
        if (!best || score > best.score) best = { d, score, steps: stepsHit.size };
      }
      if (!best || !best.steps) return false;
      const d = best.d;
      const role = d !== 0 ? "範囲外専用" + (extraCount + 1)
        : extraCount === 0 ? "ハーモニー"
        : extraCount === 1 ? "ベース"
        : "追加ボイス" + (extraCount + 1);
      const pcs = new Set(scale.map(v => (v + rootPc + d) % 12));
      const chosen = [];
      stepsAsc.forEach(step => {
        let cands = byStep.get(step).filter(n => !isCovered(n) && pcs.has(n.pitch % 12));
        if (!cands.length) return;
        if (d !== 0) {
          const out = cands.filter(n => !scalePcs.has(n.pitch % 12));
          if (out.length) cands = out;
        }
        cands.sort((a, b) => extraCount === 1 ? a.pitch - b.pitch : b.pitch - a.pitch);
        chosen.push(cands[0]);
      });
      if (!chosen.length) return false;
      const want = (extraCount < 2 ? transpose - 12 : transpose) + d;
      let bestT = equivTranspose(want), bestExact = -1;
      for (let t = -12; t <= 12; t++) {
        if (((t - want) % 12 + 12) % 12 !== 0) continue;
        let exact = 0;
        chosen.forEach(n => {
          const shape = shapeForPitch(n.pitch, t);
          if (!shape) return;
          const semis = semisFor({ scale: scaleName, transpose: t, chord: false },
            shape.bits, shape.green);
          if (semis.some(v => 60 + v === n.pitch)) exact++;
        });
        if (exact > bestExact) { bestExact = exact; bestT = t; }
      }
      const def = newDef(role, false, bestT, d);
      let placedCount = 0;
      chosen.forEach(n => { if (placeSingle(def, n)) placedCount++; });
      extraCount++;
      return placedCount > 0;
    }
    // ハーモニー/ベースまで拾ったら一度コードに回し、残りは追加ボイスで拾い切る
    while (uncovered().length && extraCount < 2 && defs.length < MAX_SETS - 1) {
      if (!addVoiceSet()) break;
    }

    // --- コード: そのステップの文脈全体から和音形を決める ---
    // 他ボイスが拾った残りの音だけで決めると、残り1音のときに
    // その音を含む一番若い度数（だいたいI）に寄ってしまう。
    // コードトラックの音全体（無ければ全トラック）で判定し、
    // 残りの音を少なくとも1つ拾える形だけ置く。
    const chordDef = newDef("コード", true, transpose, 0);
    stepsAsc.forEach(step => {
      const rest = byStep.get(step).filter(n => !isCovered(n));
      if (!rest.length || chordDef.rows[step] !== "____") return;
      const restPcs = new Set(rest.map(n => ((n.pitch % 12) + 12) % 12));
      let ctx = weightedPcsAt(chordNotes, step, stepTicks);
      if (ctx.weighted.size < 2) ctx = weightedPcsAt(pool, step, stepTicks);
      const best = chooseChordShape(scale, rootPc, ctx.weighted, ctx.bassPc);
      if (!best || !best.chordPcs.some(pc => restPcs.has(pc))) return;
      const semis = semisFor({ scale: scaleName, transpose, chord: true },
        best.bitsValue, best.green);
      const dur = Math.max(...rest.map(durStepsOf));
      const row = shapeRow(best.bitsValue, best.green, Math.min(9, dur));
      chordDef.rows[step] = row;
      chordDef.placed.push({ step, durSteps: dur, row });
      addSounded(step, semis);
    });
    while (uncovered().length && defs.length < MAX_SETS) {
      if (!addVoiceSet()) break;
    }

    // --- 延長ノーツの継続行 ---
    defs.forEach(def => {
      def.placed.forEach(p => {
        for (let off = 9; off < p.durSteps; off += 9) {
          const step = p.step + off;
          if (step >= totalSteps || def.rows[step] !== "____") continue;
          const remain = Math.min(9, p.durSteps - off);
          const cells = [...p.row].map(c => c === "_" ? "_" : (remain > 1 ? String(remain) : "#"));
          def.rows[step] = cells.join("");
          const bits = cells.map(c => (c === "_" ? 0 : 1));
          addSounded(step, semisFor(
            { scale: scaleName, transpose: def.transpose, chord: def.chord },
            bits[0] * 1 + bits[1] * 2 + bits[2] * 4, !!bits[3]));
        }
      });
    });

    const bpm = Math.min(MAX_BPM, Math.max(30, Math.round(midi.bpm / stepBeats)));
    const coverage = coverageOf(pool, stepTicks, sounded);
    const simple = convertMidi(midi, chordIdx, melodyIdx, scaleName, rootPc, stepBeats);
    const simpleRows = [
      { rows: simple.chordScore.split("\n").filter(l => l !== "===="), transpose: simple.transpose, chord: true },
      { rows: simple.melodyScore.split("\n").filter(l => l !== "===="), transpose: simple.transpose, chord: false }
    ];
    const simpleCoverage = coverageOf(pool, stepTicks, soundedAt(simpleRows, scaleName));

    const ordered = [chordDef, melodyDef].concat(defs.filter(d => d !== chordDef && d !== melodyDef))
      .filter(d => d.rows.some(r => r !== "____"));
    const setsOut = (ordered.length ? ordered : [melodyDef]).map(def => ({
      role: def.role, chord: def.chord, transpose: def.transpose, offset: def.offset,
      score: withPhrases(def.rows),
      rowCount: def.rows.filter(r => r !== "____").length
    }));
    const dedicatedSets = setsOut.filter(v => v.offset)
      .map(v => ({ role: v.role, offset: v.offset, transpose: v.transpose, notes: v.rowCount }));
    return {
      sets: setsOut, required: setsOut.length, steps: totalSteps, bpm, transpose,
      stepBeats, coverage, simpleCoverage,
      dedicated: dedicatedSets[0] || null, dedicatedSets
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
    const modeSel = mkSelect("モード");
    [["simple", "簡略（2セット）"], ["full", "完全再現（必要分だけセット追加）"]].forEach(([v, t]) => {
      const o = document.createElement("option"); o.value = v; o.textContent = t; modeSel.appendChild(o);
    });
    const quantSel = mkSelect("クオンタイズ");
    let quantTouched = false;
    quantSel.addEventListener("change", () => { quantTouched = true; });
    const fillQuant = () => {
      const prev = quantTouched ? quantSel.value : "";
      quantSel.innerHTML = "";
      const opts = modeSel.value === "full"
        ? [["auto", "自動（完全再現できる細かさ）"], ["1", "1拍"], ["0.5", "0.5拍（BPM2倍）"],
           ["0.25", "0.25拍（BPM4倍）"], ["0.125", "0.125拍（BPM8倍）"], ["0.0625", "0.0625拍（BPM16倍）"]]
        : [["1", "1拍"], ["0.5", "0.5拍（BPM2倍）"]];
      opts.forEach(([v, t]) => {
        const o = document.createElement("option"); o.value = v; o.textContent = t; quantSel.appendChild(o);
      });
      quantSel.value = opts.some(([v]) => v === prev) ? prev
        : (modeSel.value === "full" ? "auto" : "1");
    };
    fillQuant();
    modeSel.addEventListener("change", fillQuant);
    const allLabel = document.createElement("label");
    const allChk = document.createElement("input");
    allChk.type = "checkbox";
    allLabel.appendChild(allChk);
    allLabel.appendChild(document.createTextNode(" 全トラック対象（完全再現）"));
    ctl.appendChild(allLabel);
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
    midiUi = { box, fileInp, trackList, chordSel, melodySel, scaleSel, rootSel, modeSel, quantSel, allChk, saveChk, importBtn, status };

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
      const scaleName = scaleSel.value;
      const rootPc = Number(rootSel.value);
      const stepBeats = quantSel.value === "auto" ? 0 : Number(quantSel.value);
      let entry, statusText, flashText;
      if (modeSel.value === "full") {
        const result = convertMidiFull(midiData, Number(chordSel.value), Number(melodySel.value),
          scaleName, rootPc, stepBeats, allChk.checked);
        if (numSets < result.required) {
          flash("セット数が足りません（必要: " + result.required + "）");
          status.textContent = "完全再現には" + result.required + "セット必要です（現在" + numSets +
            "セット）。セット数を増やしてから読み込んでください";
          return;
        }
        entry = {
          name: midiFileName || "MIDI",
          data: {
            numSets: result.required,
            sets: result.sets.slice(0, result.required).map(s => ({
              scale: scaleName, transpose: s.transpose, score: s.score,
              bpm: result.bpm, auto: true, chord: s.chord
            }))
          }
        };
        const cov = result.coverage, sim = result.simpleCoverage;
        statusText = "読み込みました（完全再現）: " + result.steps + "ステップ（" + result.stepBeats +
          "拍ステップ）/ BPM " + result.bpm + " / " + result.required + "セット" +
          " / 再現率 " + cov.pcPct.toFixed(1) + "%（" + cov.pcHit + "/" + cov.total + "音、音高一致 " +
          cov.pitchPct.toFixed(1) + "%、簡略版 " + sim.pcPct.toFixed(1) + "%）" +
          " / " + result.sets.slice(0, result.required).map(s => s.role).join("・") +
          (result.dedicatedSets && result.dedicatedSets.length
            ? " / 範囲外専用トラック: " + result.dedicatedSets.map(v =>
                "移調" + (v.offset > 0 ? "+" : "") + v.offset + "で" + v.notes + "行").join("、")
            : "");
        flashText = "MIDIを完全再現で読み込みました（再現率 " + cov.pcPct.toFixed(1) + "%）";
      } else {
        if (numSets < 2) { flash("セット数が足りません（必要: 2）"); return; }
        const result = convertMidi(midiData, Number(chordSel.value), Number(melodySel.value),
          scaleName, rootPc, stepBeats);
        entry = {
          name: midiFileName || "MIDI",
          data: {
            numSets: 2,
            sets: [
              { scale: scaleName, transpose: result.transpose, score: result.chordScore, bpm: result.bpm, auto: true, chord: true },
              { scale: scaleName, transpose: result.transpose, score: result.melodyScore, bpm: result.bpm, auto: true, chord: false }
            ]
          }
        };
        statusText = "読み込みました: " + result.steps + "ステップ / BPM " + result.bpm +
          (result.snapped ? " / スケール外を寄せた音 " + result.snapped + "件" : "");
        flashText = "MIDIを読み込みました（左=コード、右=メロディ）";
      }
      if (!loadScoreEntry(entry)) return;
      if (saveChk.checked) {
        const list = loadScoreStore();
        const i = list.findIndex(e => e.name === entry.name);
        const stored = { name: entry.name, savedAt: Date.now(), data: currentData() };
        if (i >= 0) list[i] = stored; else list.push(stored);
        if (saveScoreStore(list)) renderScoreStore();
      }
      status.textContent = statusText;
      flash(flashText);
    });
  }


  // ---------- レイアウト整理（左サイドバー＋設定グループ） ----------
  // 左: 譜面ストア / 設定（音・表示・保存）/ MIDI読み込み / MIDI出力
  // 右（メイン）: セット（ロール・譜面・パッド）
  // mini / midiout の表示ルールはCSS側で従来通り切り替える。
  let layoutBuilt = false;
  function kpSection(cls, title) {
    const sec = document.createElement("section");
    sec.className = "kp-section " + cls;
    const h = document.createElement("h3");
    h.className = "kp-section-title kp-ink";
    h.textContent = title;
    sec.appendChild(h);
    return sec;
  }
  function resetSettingsToDefaults() {
    // 音量・リリース・軽量描画・MIDIベロシティ/チャンネルだけ既定へ。
    // 譜面・譜面ストア・キー割り当て・スケール等は触らない。
    setVolume(100, false);
    setRelease(0.3, false);
    setNoteNameStyle("cde", false);
    setChordNameStyle("roman", false);
    setLiteForced(false);
    const liteCb = document.querySelector(".kp-lite-cb");
    if (liteCb) liteCb.checked = false;
    midiPanic();
    midiOut.velocity = 100;
    midiOut.channels = [];
    midiOut.quantize = 0;
    midiOut.quantizeBpm = 0;
    midiOut.qAnchor = null;
    midiOut.settleMs = 40;
    midiOut.minNoteMs = 40;
    midiOut.minNoteQuantize = true;
    if (midiOut.ui) {
      midiOut.ui.velSlider.value = 100;
      midiOut.ui.velText.textContent = "ベロシティ 100";
      if (midiOut.ui.qSel) midiOut.ui.qSel.value = "0";
      if (midiOut.ui.settleInp) midiOut.ui.settleInp.value = 40;
      if (midiOut.ui.minNoteInp) midiOut.ui.minNoteInp.value = 40;
      if (midiOut.ui.minNoteQCb) midiOut.ui.minNoteQCb.checked = true;
      if (midiOut.ui.qBpmInp) midiOut.ui.qBpmInp.value =
        Math.min(400, Math.max(20, Number(sets[0] && sets[0].score && sets[0].score.bpm) || 120));
    }
    renderMidiChannels();
    saveMidiOut();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(currentData())); } catch (e) {}
    flash("設定をデフォルトに戻しました（譜面・キー割り当てはそのまま）");
  }
  function buildLayout() {
    const anchor = $("kp-sets");
    if (!anchor || !anchor.parentNode || layoutBuilt) return;
    layoutBuilt = true;
    const host = anchor.parentNode;
    const layout = document.createElement("div");
    layout.className = "kp-layout";
    const sidebar = document.createElement("aside");
    sidebar.className = "kp-sidebar";
    const main = document.createElement("div");
    main.className = "kp-main";
    host.insertBefore(layout, anchor);
    layout.appendChild(sidebar);
    layout.appendChild(main);
    main.appendChild(anchor);

    const q = (sel) => host.querySelector(sel);
    // 譜面ストア（全部再生/停止・軽量描画チェック含む）
    const storeSec = kpSection("kp-section-store", "譜面ストア");
    const store = q(".kp-store");
    if (store) storeSec.appendChild(store);
    sidebar.appendChild(storeSec);
    // 設定グループ
    const setSec = kpSection("kp-section-settings", "設定");
    const numRow = $("kp-numSets") ? $("kp-numSets").closest("div") : null;
    if (numRow && numRow !== host && !numRow.contains(anchor)) {
      numRow.classList.add("kp-settings-row");
      const sub = document.createElement("h4");
      sub.className = "kp-sub-title kp-ink"; sub.textContent = "セット・保存";
      setSec.appendChild(sub); setSec.appendChild(numRow);
    }
    const vol = q(".kp-volume");
    if (vol) {
      const sub = document.createElement("h4");
      sub.className = "kp-sub-title kp-ink"; sub.textContent = "音";
      setSec.appendChild(sub); setSec.appendChild(vol);
    }
    const dispSub = document.createElement("h4");
    dispSub.className = "kp-sub-title kp-ink"; dispSub.textContent = "表示";
    setSec.appendChild(dispSub);
    const nameRow = document.createElement("label");
    nameRow.className = "kp-notename-row kp-sub";
    nameRow.style.cssText = "display:flex;gap:8px;align-items:center;font-size:13px;";
    nameRow.appendChild(document.createTextNode("メロディ音名 "));
    const nameSel = document.createElement("select");
    nameSel.className = "kp-notename-sel";
    [["cde","CDE（C4・D4…）"],["doremi","ドレミ"],["iroha","ハニホヘトイロ"],["roman","ローマ数字（I・V7…）"]].forEach(([v,t]) => {
      const o = document.createElement("option"); o.value = v; o.textContent = t; nameSel.appendChild(o);
    });
    nameSel.value = noteNameStyle;
    nameSel.title = "鍵盤とメロディの現在の音の表示形式。ローマ数字は主音からの度数";
    nameSel.addEventListener("change", () => setNoteNameStyle(nameSel.value, true));
    nameRow.appendChild(nameSel);
    noteNameUi = nameSel;
    setSec.appendChild(nameRow);
    const chordRow = document.createElement("label");
    chordRow.className = "kp-chordname-row kp-sub";
    chordRow.style.cssText = "display:flex;gap:8px;align-items:center;font-size:13px;";
    chordRow.appendChild(document.createTextNode("和音表示 "));
    const chordSel = document.createElement("select");
    chordSel.className = "kp-chordname-sel";
    [["roman","ローマ数字（I・IIm・V7…）"],["name","コード名（C・Dm・G7…）"]].forEach(([v,t]) => {
      const o = document.createElement("option"); o.value = v; o.textContent = t; chordSel.appendChild(o);
    });
    chordSel.value = chordNameStyle;
    chordSel.title = "和音セットの大きな表示。ローマ数字は主音からの度数、コード名は実際のルート（移調反映）";
    chordSel.addEventListener("change", () => setChordNameStyle(chordSel.value, true));
    chordRow.appendChild(chordSel);
    chordNameUi = chordSel;
    setSec.appendChild(chordRow);
    const dispNote = document.createElement("div");
    dispNote.className = "kp-sub kp-settings-note";
    dispNote.textContent = "軽量描画は譜面ストア欄のチェックで切り替え（Ctrl+M: mini / Ctrl+I: MIDI出力モード）";
    setSec.appendChild(dispNote);
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "kp-reset-settings";
    resetBtn.textContent = "設定をデフォルトに戻す";
    resetBtn.title = "音量100%・リリース0.30s・軽量描画OFF・MIDIベロシティ100/チャンネル既定/クオンタイズOFFに戻します（譜面・キー割り当てはそのまま）";
    resetBtn.addEventListener("click", resetSettingsToDefaults);
    setSec.appendChild(resetBtn);
    sidebar.appendChild(setSec);
    // MIDI読み込み / MIDI出力
    const midiIn = q(".kp-midi");
    if (midiIn) {
      const sec = kpSection("kp-section-midi-in", "MIDI読み込み");
      sec.appendChild(midiIn); sidebar.appendChild(sec);
    }
    const midiOutBox = q(".kp-midiout");
    if (midiOutBox) {
      const sec = kpSection("kp-section-midi-out", "MIDI出力");
      sec.appendChild(midiOutBox); sidebar.appendChild(sec);
    }
  }
  (function injectLayoutCss() {
    const style = document.createElement("style");
    style.id = "kp-layout-css";
    style.textContent = [
      ".kp-layout { display:flex; gap:16px; align-items:flex-start; width:100%; box-sizing:border-box; }",
      ".kp-sidebar { flex:0 0 300px; width:300px; display:flex; flex-direction:column; gap:12px; position:sticky; top:8px; max-height:calc(100dvh - 16px); overflow-y:auto; box-sizing:border-box; padding-right:2px; }",
      ".kp-main { flex:1 1 auto; min-width:0; }",
      ".kp-section { display:flex; flex-direction:column; gap:6px; align-items:stretch; text-align:left; border:1px solid rgba(128,128,128,.35); border-radius:10px; padding:10px; box-sizing:border-box; }",
      ".kp-section-title { margin:0; font-size:15px; font-weight:600; }",
      ".kp-sub-title { margin:6px 0 0; font-size:13px; font-weight:600; opacity:.85; }",
      ".kp-sidebar .kp-store, .kp-sidebar .kp-midi, .kp-sidebar .kp-midiout { width:100% !important; max-width:none !important; align-items:stretch !important; }",
      ".kp-sidebar .kp-store > div, .kp-sidebar .kp-midi > div, .kp-sidebar .kp-midiout > div { justify-content:flex-start !important; }",
      ".kp-sidebar .kp-volume { flex-wrap:wrap; justify-content:flex-start !important; }",
      ".kp-sidebar select, .kp-sidebar input[type=text] { max-width:100%; box-sizing:border-box; }",
      ".kp-settings-note { font-size:12px; line-height:1.5; }",
      ".kp-reset-settings { align-self:flex-start; margin-top:8px; }",
      // ボタンがただのテキストに見えないよう、パネル内の通常ボタン全部に面と枠を付ける
      // （色付きパッド .kp-pk / .kp-lpad は対象外）
      "#keyano-panel button:not(.kp-pk):not(.kp-lpad) { background:rgba(128,128,128,.20); color:inherit; border:1px solid rgba(128,128,128,.60); border-radius:8px; padding:5px 12px; cursor:pointer; font:inherit; font-size:13px; font-weight:600; line-height:1.4; box-shadow:0 1px 3px rgba(0,0,0,.25); transition:background .12s, border-color .12s, transform .12s, box-shadow .12s; }",
      "#keyano-panel button:not(.kp-pk):not(.kp-lpad):hover { background:rgba(128,128,128,.34); border-color:rgba(128,128,128,.90); transform:translateY(-1px); box-shadow:0 2px 5px rgba(0,0,0,.28); }",
      "#keyano-panel button:not(.kp-pk):not(.kp-lpad):active { background:rgba(128,128,128,.44); transform:translateY(0); box-shadow:inset 0 1px 3px rgba(0,0,0,.30); }",
      "#keyano-panel button:not(.kp-pk):not(.kp-lpad):focus-visible { outline:2px solid #4da3ff; outline-offset:2px; }",
      "#keyano-panel button:not(.kp-pk):not(.kp-lpad):disabled { opacity:.45; cursor:not-allowed; transform:none; box-shadow:none; }",
      "#keyano-panel .kp-play-all { background:rgba(47,191,113,.32) !important; border-color:rgba(47,191,113,.75) !important; }",
      "#keyano-panel .kp-play-all:hover { background:rgba(47,191,113,.46) !important; }",
      "#keyano-panel input[type=text], #keyano-panel input[type=number], #keyano-panel select, #keyano-panel textarea { background:rgba(128,128,128,.14); color:inherit; border:1px solid rgba(128,128,128,.55); border-radius:6px; padding:4px 6px; font:inherit; font-size:13px; box-sizing:border-box; }",
      "#keyano-panel input[type=text]:focus, #keyano-panel input[type=number]:focus, #keyano-panel select:focus, #keyano-panel textarea:focus { outline:2px solid #4da3ff; outline-offset:1px; border-color:#4da3ff; }",
      "#keyano-panel input[type=checkbox], #keyano-panel input[type=range] { accent-color:#2fbf71; cursor:pointer; }",
      "#keyano-panel label { cursor:pointer; }",
      ".kp-section-title { border-bottom:1px solid rgba(128,128,128,.40); padding-bottom:5px; letter-spacing:.02em; }",
      ".kp-sub-title { opacity:1 !important; border-left:3px solid rgba(47,191,113,.80); padding-left:6px; }",
      ".kp-section { background:rgba(128,128,128,.07); }",
      "@media (max-width: 900px) { .kp-layout { flex-direction:column; } .kp-sidebar { flex:none; width:100%; position:static; max-height:none; overflow:visible; } .kp-main { order:-1; width:100%; } }",
      // mini: サイドバーは上部バー化し、譜面ストアだけ残す（従来の表示ルール維持）
      "body.kp-mini .kp-layout { flex-direction:column !important; height:100% !important; min-height:0 !important; gap:8px !important; }",
      "body.kp-mini .kp-sidebar { flex:none !important; width:100% !important; position:static !important; max-height:none !important; overflow:visible !important; }",
      "body.kp-mini .kp-sidebar > :not(.kp-section-store) { display:none !important; }",
      "body.kp-mini .kp-section-store { border:none !important; padding:0 !important; }",
      "body.kp-mini .kp-section-store > .kp-section-title { display:none !important; }",
      "body.kp-mini .kp-main { flex:1 1 auto !important; min-height:0 !important; width:100% !important; display:flex !important; }",
      // midiout: MIDI出力セクションだけ残す（従来通りデバイス選択のみ）
      "body.kp-midiout-mode .kp-sidebar > :not(.kp-section-midi-out) { display:none !important; }",
      "body.kp-midiout-mode .kp-section-midi-out { border:none !important; padding:0 !important; }",
      "body.kp-midiout-mode .kp-section-midi-out > .kp-section-title { display:none !important; }",
    ].join("\n");
    document.head.appendChild(style);
  })();


  // ---------- スマホ対応 ----------
  // index.html側にviewportが無くても効くよう、無ければここで足す
  // （ユーザー拡大は殺さない。パッドのズーム/スクロールはtouch-actionで止める）
  (function ensureViewport() {
    let m = document.querySelector('meta[name="viewport"]');
    if (!m) {
      m = document.createElement("meta");
      m.name = "viewport";
      m.content = "width=device-width, initial-scale=1, viewport-fit=cover";
      document.head.appendChild(m);
    } else if (!/width\s*=/.test(m.content || "")) {
      m.content = (m.content ? m.content + ", " : "") + "width=device-width, initial-scale=1, viewport-fit=cover";
    }
  })();
  (function injectMobileCss() {
    const style = document.createElement("style");
    style.id = "kp-mobile-css";
    style.textContent = [
      // パッド: スクロール/ズーム/長押し選択/コールアウトを全部止める
      ".kp-lpad, .kp-pk { touch-action:none !important; user-select:none !important; -webkit-user-select:none !important; -webkit-touch-callout:none !important; -webkit-tap-highlight-color:transparent; }",
      "#keyano-panel { touch-action:manipulation; -webkit-tap-highlight-color:transparent; }",
      "body.kp-active { overscroll-behavior:contain; }",
      // style.css の #keyano-panel { overflow-y:hidden !important } が通常モードでも
      // パネルスクロールを殺し、スマホで設定以外が見えなくなっていた。
      // 通常モード（mini/midiout以外）はパネル自体を縦スクロールさせる。
      // mini/midiout は従来通り画面固定（kp-mini側の overflow:hidden が効く）。
      "body.kp-active:not(.kp-mini) #keyano-panel { overflow-y:auto !important; overflow-x:hidden !important; -webkit-overflow-scrolling:touch; touch-action:pan-y; overscroll-behavior:contain; }",
      // 譜面内スクロールは指でできるように。touch-action:none はパッドとロールだけ
      ".kp-view { touch-action:pan-y; -webkit-overflow-scrolling:touch; overscroll-behavior:contain; }",
      ".kp-lane-cv, .kp-lane-kb { touch-action:none; }",
      // タッチ端末: 押しやすい大きさ。入力欄16pxでiOSのフォーカス時自動ズームを防ぐ
      "@media (pointer: coarse) {",
      "  #keyano-panel button:not(.kp-pk):not(.kp-lpad) { min-height:44px; padding:8px 14px; }",
      "  #keyano-panel button:not(.kp-pk):not(.kp-lpad):hover { transform:none; }",
      "  #keyano-panel input[type=text], #keyano-panel input[type=number], #keyano-panel select, #keyano-panel textarea { font-size:16px !important; min-height:40px; }",
      "  #keyano-panel input[type=checkbox] { width:20px; height:20px; }",
      "  #keyano-panel input[type=range] { height:32px; }",
      "  #keyano-panel label { min-height:40px; display:inline-flex; align-items:center; gap:4px; }",
      "  .kp-lpad { height:84px !important; }",
      "}",
      // スマホ幅: ピアノ（メイン）を先に、サイドバー（ストア/設定/MIDI）は下へ
      "@media (max-width: 640px) {",
      "  .kp-layout { flex-direction:column !important; gap:10px !important; }",
      "  .kp-main { order:-1; width:100% !important; }",
      "  .kp-sidebar { flex:none !important; width:100% !important; position:static !important; max-height:none !important; overflow:visible !important; }",
      "  #kp-sets { gap:10px !important; overflow-x:visible !important; }",
      "  #kp-sets > .kp-unit { flex:1 1 100% !important; min-width:0 !important; width:100% !important; gap:8px !important; }",
      "  .kp-lane-view { width:100% !important; }",
      "  .kp-lane-kb { height:64px !important; }",
      "  .kp-lane-cv { height:30dvh !important; min-height:180px !important; }",
      "  .kp-card { width:100% !important; padding:10px !important; }",
      "  .kp-note { font-size:22px !important; }",
      "  .kp-store input[type=text] { flex:1 1 140px; min-width:0; }",
      "}",
      // miniをスマホで: セットは横スクロール（スナップ付き）、パッドは大きく
      "@media (max-width: 640px) {",
      "  body.kp-mini #kp-sets { scroll-snap-type:x mandatory; }",
      "  body.kp-mini #kp-sets > div { flex:1 0 min(86vw, 340px) !important; min-width:min(86vw, 340px) !important; scroll-snap-align:start; }",
      "  body.kp-mini .kp-lane-cv { height:24dvh !important; min-height:140px !important; }",
      "  body.kp-mini .kp-lpad { height:76px !important; }",
      "  body.kp-mini .kp-store { width:100% !important; }",
      "}",
    ].join("\n");
    document.head.appendChild(style);
  })();
  // URLバーの出入り・回転で高さが変わったら譜面/ロールの寸法を取り直す
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", () => {
      if (!active) return;
      sizeLaneCanvases(); sizeScoreViews();
    });
  }
  window.addEventListener("orientationchange", () => {
    setTimeout(() => { if (active) { sizeLaneCanvases(); sizeScoreViews(); } }, 250);
  });

  // ---------- miniモード（#piano&mini） ----------
  // 譜面・キー（パッド）・ロール（レーン）・譜面ストアだけを出すコンパクト表示。
  // ヘッダーやセット設定（スケール/移調/BPM/キー割り当て等）は隠す。
  function parseMini() {
    const tokens = (location.hash || "").slice(1).split(/[&,]/).map(t => t.trim().toLowerCase());
    if (tokens.includes("mini")) return true;
    try { return new URLSearchParams(location.search).has("mini"); } catch (_) { return false; }
  }
  function parseMidiOutMode() {
    const tokens = (location.hash || "").slice(1).split(/[&,]/).map(t => t.trim().toLowerCase());
    return tokens.includes("midiout");
  }
  let mini = false;
  let midiOutMode = false;
  function applyMini() {
    midiOutMode = active && parseMidiOutMode();
    mini = active && !midiOutMode && parseMini();
    // 出力モードはminiのコンパクト配置を土台に、差分だけ上書きする
    document.body.classList.toggle("kp-mini", mini || midiOutMode);
    document.body.classList.toggle("kp-midiout-mode", midiOutMode);
    if (midiOutMode && (midiOut.deviceName || midiOut.output)) {
      // デバイス選択済みなら出力モードでは自動で有効化する
      midiOut.enabled = true;
      if (midiOut.ui) midiOut.ui.enableCb.checked = true;
      saveMidiOut();
      if (!midiOut.access) connectMidiOut();
      else refreshMidiDevices();
    }
    if (active) {
      requestAnimationFrame(() => { sizeLaneCanvases(); sizeScoreViews(); });
    }
    return mini;
  }
  (function injectMiniCss() {
    const style = document.createElement("style");
    style.id = "kp-mini-css";
    style.textContent = [
      // セットが多いときは折り返して並べる（形式はセット数によらず同じ）
      "#kp-sets { position:relative; display:flex; flex-wrap:wrap; justify-content:center; align-items:flex-start; gap:16px; overflow-x:auto; max-width:100%; box-sizing:border-box; }",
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
      "body.kp-mini #kp-sets { flex:1 1 auto !important; min-height:0 !important; flex-wrap:nowrap !important; align-items:stretch !important; justify-content:flex-start !important; overflow-x:auto !important; gap:10px !important; }",
      "body.kp-mini #kp-sets > div { flex:1 0 220px !important; min-width:220px !important; min-height:0 !important; height:100% !important; gap:6px !important; }",
      // ロールとキーだけ: 鍵盤グラフィックは隠す
      "body.kp-mini .kp-lane-view { flex:none !important; width:100% !important; max-width:100% !important; gap:6px !important; }",
      "body.kp-mini .kp-lane-kb { display:none !important; }",
      "body.kp-mini .kp-lane-cv { height:26dvh !important; min-height:120px !important; }",
      "body.kp-mini .kp-lpad { height:56px !important; }",
      "body.kp-mini .kp-current-note { height:38px !important; font-size:26px !important; }",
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
  (function injectMidiOutCss() {
    const style = document.createElement("style");
    style.id = "kp-midiout-css";
    style.textContent = [
      // 出力専用: コード（スケール/メロディ・和音）・トランスポーズ・譜面・ロールだけ。
      // 譜面ストア・音量・編集・MIDIインポート等の余計なものは全部隠す
      "body.kp-midiout-mode .kp-store { display:none !important; }",
      "body.kp-midiout-mode .kp-midiout { display:flex !important; flex:none !important; }",
      // MIDIデバイス選択だけ最小限残す（有効/ベロシティ/チャンネル/全音停止は隠す）
      "body.kp-midiout-mode .kp-midi-enable, body.kp-midiout-mode .kp-midi-vel, body.kp-midiout-mode .kp-midi-panic, body.kp-midiout-mode .kp-midi-chan { display:none !important; }",
      // カードはセットヘッダー（スケール・移調・メロディ/和音）・キー配置・譜面だけ
      "body.kp-midiout-mode .kp-card > .kp-set-head { display:flex !important; flex:none !important; padding:2px 0 !important; }",
      "body.kp-midiout-mode .kp-card > .kp-map-row { display:flex !important; flex:none !important; padding:2px 0 !important; gap:4px !important; }",
      "body.kp-midiout-mode .kp-map-row .kp-mapInp { width:28px !important; }",
      // セット数はMIDI出力バーの専用入力で調節（設定欄は隠れたまま）
      "body.kp-midiout-mode .kp-midi-numsets { display:inline-flex !important; }",
      "body.kp-midiout-mode .kp-score-head, body.kp-midiout-mode .kp-editor-bar { display:none !important; }",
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
  $("kp-numSets").max = MAX_SETS;
  $("kp-numSets").addEventListener("input", onNumSetsInput);
  $("kp-numSets").addEventListener("change", onNumSetsInput);
  window.addEventListener("blur", () => releaseHeldKeys());
  $("kp-saveBtn").addEventListener("click", saveSettings);
  $("kp-loadBtn").addEventListener("click", () => loadSettings(false));

  buildVolumeUi();
  buildScoreStore();
  buildMidiUi();
  buildMidiOutUi();
  buildLayout();
  buildSets();
  loadSettings(true);
  window.addEventListener("resize", sizeLaneCanvases);

  window.addEventListener("resize", sizeScoreViews);
  window.ModeHandlers.keyano = {
    id: "keyano",
    enter() {
      active = true;
      document.body.classList.add("kp-active");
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
      document.body.classList.remove("kp-active");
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
    _test: { getCursor: () => sharedCursor, loadScoreStore, loadScoreEntry, currentData, followCheck, parseScore, annotateTies, parseMini, applyMini, isMini: () => mini, parseMidiOutMode, isMidiOutMode: () => midiOutMode,
      beatState: () => ({ latched: beatLatched, latchedCursor: beatLatchedCursor, queued: beatQueuedCursor, timer: beatTimer !== null }),
      getVolume: () => volumePct, setVolume, displayName, romanChordLabel, chordNameLabel, shapeLabel, setNoteNameStyle, getNoteNameStyle: () => noteNameStyle, setChordNameStyle, getChordNameStyle: () => chordNameStyle,
      getLite: () => ({ forced: liteForced, level: liteLevel }), setLiteForced, initialLiteLevel, getWorkerCount: () => playback ? playback.targets.filter(t => t.worker).length : 0, workerSrc: SET_WORKER_SRC,
      getRelease: () => releaseSec, setRelease,
      liveVoiceCount: () => liveVoices.size,
      releaseHeldKeys, releaseAll,
      sizeLongTails, drawScore, scoreGeom, scoreHitTest, SCORE_ROW_H, highlightStep, renderScoreView, playAllScores, stopAllScores, setEditing, editorLines, cycleCell, editorSetCell, editorInsertLine, editorDeleteLine,
      animateScores, playbackFracStep, scoreLinePos, scoreDispStep, noteFrameTime, getPlayback: () => playback,
      midiOut, midiSyncSet, midiPanic, midiSchedule, midiQuantizeGridMs, midiMinNoteMs, midiCancelQuantize, connectMidiOut, refreshMidiDevices, midiChannelOf,
      getSets: () => sets, bindPad, unlockAudio, resetSettingsToDefaults, buildLayout, getSharedCanvas: () => sharedCanvas, getLaneRects: () => laneRects, sizeLaneCanvases, drawLaneFrame, getNumSets: () => numSets, setNumSets, MAX_SETS, MAX_BPM, defaultMap, parseMidi, convertMidi, convertMidiFull, autoStepBeats, guessMidiTracks, midiTrackInfo },
  };
})();
