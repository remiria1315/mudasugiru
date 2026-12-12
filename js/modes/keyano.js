/**
 * Mode: keyano
 * 4キーのピアノセット。セットごとにスケール選択・移調・キー割り当てを持つ。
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
  const COLORS = ["#E24B4A","#378ADD","#EF9F27","#639922"];
  const LABELS = ["ビット 1","ビット 2","ビット 4","+1オクターブ"];
  const BIT_WEIGHT = [1, 2, 4];
  const BASE = 261.63;
  const KEYS_PER_SET = 4;
  const MAX_SETS = 4;
  const LANE_COLORS = ["#c94a3c", "#4470cc", "#e0b84f", "#4f9a5a"];
  const KB_WHITE = 14;
  const KB_BASE = 60;
  const WHITE_PCS = [0, 2, 4, 5, 7, 9, 11];
  const WHITE_IDX = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 };
  const BLACK_LEFT = { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 };
  const STORAGE_KEY = "fourKeyPianoSettings";

  let numSets = 1;
  let ctx = null;
  let sets = [];
  let active = false;
  let laneBlocks = [[], [], [], []];
  let laneRaf = 0;
  const laneKbEl = () => document.getElementById("kp-lane-kb");
  const laneCvEl = () => document.getElementById("kp-lane-cv");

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

  function flash(msg) {
    const el = $("kp-saveMsg");
    el.textContent = msg;
    clearTimeout(flash._t);
    flash._t = setTimeout(() => { el.textContent = ""; }, 2500);
  }

  function saveSettings() {
    const data = {
      numSets,
      score: $("kp-score").value,
      bpm: Number($("kp-bpm").value) || 120,
      sets: sets.map(st => ({ scale: st.scale, transpose: st.transpose, map: st.map }))
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      flash("保存しました");
    } catch (e) {
      flash("保存できませんでした（ローカルストレージが使えない環境です）");
    }
  }

  function loadSettings(silent) {
    let raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); }
    catch (e) { if (!silent) flash("読み込めませんでした（ローカルストレージが使えない環境です）"); return false; }
    if (!raw) { if (!silent) flash("保存された設定がありません"); return false; }
    try {
      const d = JSON.parse(raw);
      setNumSets(Number(d.numSets) || 1);
      if (typeof d.score === "string") $("kp-score").value = d.score;
      if (d.bpm) $("kp-bpm").value = d.bpm;
      (d.sets || []).slice(0, numSets).forEach((s, i) => {
        const st = sets[i];
        if (SCALES[s.scale]) st.scale = s.scale;
        st.transpose = Math.min(12, Math.max(-12, Number(s.transpose) || 0));
        if (Array.isArray(s.map) && s.map.length === KEYS_PER_SET) st.map = s.map.map(String);
        applyToUi(st);
      });
      if (!silent) flash("読み込みました");
      return true;
    } catch (e) {
      if (!silent) flash("設定データが壊れているため読み込めませんでした");
      return false;
    }
  }

  function applyToUi(st) {
    st.sel.value = st.scale;
    st.tr.value = st.transpose;
    st.el.querySelectorAll(".kp-mapInp").forEach((inp, k) => { inp.value = st.map[k]; });
    rebuildKb(st);
    refreshLabels(st);
    show(st);
  }

  function setNumSets(v) {
    numSets = Math.min(MAX_SETS, Math.max(1, v));
    $("kp-numSets").value = numSets;
    buildSets();
    refreshScoreSet();
  }

  function buildSets() {
    releaseAll();
    const wrap = $("kp-sets");
    wrap.innerHTML = "";
    sets = [];
    for (let s = 0; s < numSets; s++) {
      const st = { held: [false,false,false,false], cur: null, map: defaultMap(s), scale: SCALE_NAMES[0], transpose: 0 };
      sets.push(st);
      const box = document.createElement("div");
      box.className = "kp-box";
      box.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:10px;padding:12px;border:0.5px solid var(--border);border-radius:12px;width:340px;max-width:100%;box-sizing:border-box;";
      const head = document.createElement("div");
      head.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;";
      head.innerHTML = "<div style='font-size:15px;font-weight:500;'>セット " + (s + 1) + "</div>";
      const sel = document.createElement("select");
      SCALE_NAMES.forEach(n => { const o = document.createElement("option"); o.value = n; o.textContent = n; sel.appendChild(o); });
      sel.addEventListener("change", e => { st.scale = e.target.value; rebuildKb(st); show(st); });
      const tr = document.createElement("input");
      tr.type = "number"; tr.min = -12; tr.max = 12; tr.value = 0; tr.style.cssText = "width:56px;";
      tr.addEventListener("change", e => {
        let v = parseInt(e.target.value, 10); if (isNaN(v)) v = 0;
        st.transpose = Math.min(12, Math.max(-12, v)); e.target.value = st.transpose; show(st);
      });
      head.appendChild(sel);
      const trl = document.createElement("label");
      trl.style.cssText = "font-size:13px;";
      trl.className = "kp-sub";
      trl.textContent = "移調（半音） ";
      trl.appendChild(tr);
      head.appendChild(trl);
      box.appendChild(head);

      const pads = document.createElement("div");
      pads.className = "kp-pads";
      pads.dataset.d = "grid";
      pads.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%;";
      for (let k = 0; k < KEYS_PER_SET; k++) {
        const b = document.createElement("button");
        b.className = "kp-pk";
        b.style.cssText = "height:90px;font-size:14px;background:" + COLORS[k] + ";color:#fff;border:none;border-radius:12px;";
        b.innerHTML = "キー" + (k + 1) + "<br><span style='font-size:12px;opacity:.9'>" + LABELS[k] + "</span><br><span class='kp-lab' style='font-size:12px;opacity:.9'></span>";
        b.addEventListener("pointerdown", e => { e.preventDefault(); press(st, k); });
        b.addEventListener("pointerup", () => release(st, k));
        b.addEventListener("pointerleave", () => release(st, k));
        pads.appendChild(b);
      }
      box.appendChild(pads);
      const bin = document.createElement("div");
      bin.className = "kp-bin";
      bin.style.cssText = "font-family:var(--font-mono);font-size:13px;";
      bin.className = "kp-bin kp-sub";
      box.appendChild(bin);
      const note = document.createElement("div");
      note.className = "kp-note";
      note.style.cssText = "font-size:26px;font-weight:500;min-height:34px;";
      note.className = "kp-note kp-ink";
      box.appendChild(note);
      const kb = document.createElement("div");
      kb.className = "kp-kb";
    kb.dataset.d = "flex";
      kb.style.cssText = "display:flex;gap:3px;padding:6px;border-radius:12px;overflow-x:auto;max-width:100%;box-sizing:border-box;";
      box.appendChild(kb);
      const mapRow = document.createElement("div");
      mapRow.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;justify-content:center;font-size:12px;";
      mapRow.className = "kp-sub";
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
      wrap.appendChild(box);
      st.el = box;
      st.sel = sel;
      st.tr = tr;
      sel.value = st.scale;
      rebuildKb(st);
      refreshLabels(st);
      show(st);
    }
    layoutLaneView();
  }

  function rebuildKb(st) {
    const kb = st.el.querySelector(".kp-kb");
    kb.innerHTML = "";
    for (let n = 0; n <= maxIdx(st); n++) {
      const d = document.createElement("div");
      d.dataset.idx = n;
      d.style.cssText = "flex:0 0 34px;height:90px;background:#fff;border:0.5px solid var(--border-strong);border-radius:0 0 6px 6px;display:flex;align-items:flex-end;justify-content:center;padding-bottom:6px;font-size:10px;color:#444;box-sizing:border-box;transition:background .05s;";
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
    st.el.querySelector(".kp-bin").textContent = "0b" + bin + " = " + (idx - (st.held[3] ? len : 0)) + (st.held[3] ? " + 1オクターブ" : "");
    st.el.querySelector(".kp-note").textContent = anyHeld ? nameOf(semisOf(st, idx)) : "";
    st.el.querySelectorAll(".kp-kb > div").forEach(d => {
      const on = anyHeld && Number(d.dataset.idx) === idx;
      d.style.background = on ? "#378ADD" : "#fff";
      d.style.color = on ? "#fff" : "#444";
    });
  }

  function stopNote(st) {
    if (!st.cur) return;
    const t = ctx.currentTime;
    st.cur.g.gain.cancelScheduledValues(t);
    st.cur.g.gain.setValueAtTime(st.cur.g.gain.value, t);
    st.cur.g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    st.cur.o.stop(t + 0.05);
    st.cur = null;
  }

  function update(st) {
    show(st);
    stopNote(st);
    if (!st.held.some(Boolean)) return;
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    const f = BASE * Math.pow(2, semisOf(st, calcIdx(st)) / 12);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "triangle"; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.01);
    o.connect(g).connect(ctx.destination);
    o.start();
    st.cur = { o, g };
  }

  function press(st, k) {
    if (st.held[k]) return;
    st.held[k] = true;
    st.el.querySelectorAll(".kp-pk")[k].style.transform = "translateY(6px)";
    update(st);
    if (st === sets[0]) laneOnChange(k, true);
  }

  function release(st, k) {
    if (!st.held[k]) return;
    st.held[k] = false;
    st.el.querySelectorAll(".kp-pk")[k].style.transform = "";
    update(st);
    if (st === sets[0]) laneOnChange(k, false);
  }

  function releaseAll() {
    laneBlocks.forEach((_, k) => laneOnChange(k, false));
    sets.forEach(st => {
      st.held = [false, false, false, false];
      if (st.el) st.el.querySelectorAll(".kp-pk").forEach(b => { b.style.transform = ""; });
      update(st);
    });
  }

  function onKeyDown(e) {
    if (!active) return;
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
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

  $("kp-numSets").addEventListener("change", e => {
    let v = parseInt(e.target.value, 10);
    if (isNaN(v)) v = 1;
    setNumSets(v);
  });
  $("kp-saveBtn").addEventListener("click", saveSettings);
  $("kp-loadBtn").addEventListener("click", () => loadSettings(false));

  buildSets();
  refreshScoreSet();
  loadSettings(true);

  // ---- 1セット用のレーン表示（上：鍵盤と各キーの音、中：レーンに流れる音の帯、下：パッド） ----
  function laneOnChange(k, down) {
    const arr = laneBlocks[k];
    const now = performance.now() / 1000;
    if (down) {
      arr.push({ s: now, e: null });
    } else {
      const last = arr[arr.length - 1];
      if (last && last.e === null) last.e = now;
    }
  }

  function layoutLaneView() {
    const single = numSets === 1;
    $("kp-lane-view").style.display = single ? "flex" : "none";
    sets.forEach((st, i) => {
      if (!st.el) return;
      st.el.querySelectorAll(".kp-pads,.kp-kb").forEach(el => {
        el.style.display = single && i === 0 ? "none" : el.dataset.d;
      });
    });
    sizeLaneCanvases();
  }

  function sizeLaneCanvases() {
    const dpr = window.devicePixelRatio || 1;
    [laneKbEl(), laneCvEl()].forEach(c => {
      if (!c) return;
      const r = c.getBoundingClientRect();
      if (!r.width || !r.height) return;
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
    });
  }

  function ctxOf(c) {
    const dpr = window.devicePixelRatio || 1;
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: c.width / dpr, h: c.height / dpr };
  }

  function keyCenterX(midi, ww) {
    const n = Math.min(KB_WHITE + 9, Math.max(0, midi - KB_BASE));
    const o = Math.floor(n / 12), pc = n % 12;
    if (pc in WHITE_IDX) return (o * 7 + WHITE_IDX[pc] + 0.5) * ww;
    return (o * 7 + BLACK_LEFT[pc] + 1) * ww;
  }

  function drawLaneKeyboard() {
    const c = laneKbEl();
    if (!c || !c.width) return;
    const { ctx, w, h } = ctxOf(c);
    ctx.clearRect(0, 0, w, h);
    const st = sets[0];
    const ww = w / KB_WHITE;
    const kH = h - 14;
    const bw = ww * 0.62;
    const playing = st && st.held.some(Boolean) ? KB_BASE + semisOf(st, calcIdx(st)) : null;
    for (let i = 0; i < KB_WHITE; i++) {
      const o = Math.floor(i / 7), pc = WHITE_PCS[i % 7];
      ctx.fillStyle = KB_BASE + o * 12 + pc === playing ? "#9fc4ff" : "#f2f2f2";
      ctx.fillRect(i * ww + 0.5, 0, ww - 1, kH);
    }
    for (let o = 0; o < 2; o++) {
      Object.keys(BLACK_LEFT).forEach(pcStr => {
        const pc = Number(pcStr);
        ctx.fillStyle = KB_BASE + o * 12 + pc === playing ? "#4d7fd6" : "#222";
        const cx = (o * 7 + BLACK_LEFT[pc] + 1) * ww;
        ctx.fillRect(cx - bw / 2, 0, bw, kH * 0.62);
      });
    }
    if (st) {
      const weights = [1, 2, 4, scaleOf(st).length];
      weights.forEach((idx, k) => {
        const x = keyCenterX(KB_BASE + semisOf(st, idx), ww);
        ctx.beginPath();
        ctx.arc(x, h - 7, 5, 0, Math.PI * 2);
        ctx.fillStyle = LANE_COLORS[k];
        ctx.fill();
        if (st.held[k]) {
          ctx.lineWidth = 2;
          ctx.strokeStyle = "#ffffff";
          ctx.stroke();
        }
      });
    }
  }

  function drawLanes(now) {
    const c = laneCvEl();
    if (!c || !c.width) return;
    const { ctx, w, h } = ctxOf(c);
    ctx.clearRect(0, 0, w, h);
    const laneW = w / 4;
    const pps = h / 2.6; // 画面に見える秒数 ≒ 2.6秒
    for (let k = 0; k < 4; k++) {
      const x = k * laneW;
      ctx.fillStyle = "#1b1c21";
      ctx.fillRect(x + 2, 0, laneW - 4, h);
      const arr = laneBlocks[k];
      while (arr.length && arr[0].e !== null && now - arr[0].e > h / pps + 1) arr.shift();
      ctx.fillStyle = LANE_COLORS[k];
      arr.forEach(b => {
        const end = b.e === null ? now : b.e;
        const yb = h - (now - end) * pps;
        const yt = h - (now - b.s) * pps;
        const top = Math.max(0, yt), bot = Math.min(h, yb);
        if (bot - top < 2) return;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x + 6, top, laneW - 12, bot - top, 8);
        else ctx.rect(x + 6, top, laneW - 12, bot - top);
        ctx.fill();
      });
    }
  }

  function drawLaneFrame() {
    if (!active) return;
    if (numSets === 1) {
      const now = performance.now() / 1000;
      drawLaneKeyboard();
      drawLanes(now);
    }
    laneRaf = requestAnimationFrame(drawLaneFrame);
  }

  function buildLanePads() {
    const wrap = $("kp-lane-pads");
    for (let k = 0; k < 4; k++) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "kp-lpad";
      b.style.cssText = "height:72px;border:none;border-radius:12px;background:" + LANE_COLORS[k] + ";touch-action:none;";
      b.addEventListener("pointerdown", e => { e.preventDefault(); if (sets[0]) press(sets[0], k); });
      b.addEventListener("pointerup", () => { if (sets[0]) release(sets[0], k); });
      b.addEventListener("pointerleave", () => { if (sets[0]) release(sets[0], k); });
      wrap.appendChild(b);
    }
  }

  buildLanePads();
  window.addEventListener("resize", sizeLaneCanvases);

  // ---- 楽譜 ----
  // 1行 = 1音。「#」はキーを押す(1)、「_」は押さない(0)。キー1〜4の順にビットの重み 1,2,4,+1オクターブ。
  // 「====」は区切りとして無視する。全部「_」の行は休符。
  let scoreNodes = [];
  let scoreTimers = [];

  function refreshScoreSet() {
    const sel = $("kp-scoreSet");
    const cur = Number(sel.value) || 1;
    sel.innerHTML = "";
    for (let i = 1; i <= numSets; i++) {
      const o = document.createElement("option");
      o.value = String(i);
      o.textContent = "セット " + i;
      sel.appendChild(o);
    }
    sel.value = String(Math.min(cur, numSets));
  }

  function parseScore(text) {
    const steps = [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim();
      if (!l || /^=+$/.test(l)) continue;
      if (!/^[#_]{4}$/.test(l)) {
        return { error: (i + 1) + "行目は「#___」のように#と_を4文字で書いてください" };
      }
      steps.push([...l].map(c => (c === "#" ? 1 : 0)));
    }
    return { steps };
  }

  function flashScore(msg) { $("kp-scoreMsg").textContent = msg; }

  function stopScore(msg) {
    scoreNodes.forEach(o => { try { o.stop(); } catch (e) {} });
    scoreNodes = [];
    scoreTimers.forEach(clearTimeout);
    scoreTimers = [];
    if (msg) flashScore(msg);
  }

  function playScore() {
    const parsed = parseScore($("kp-score").value);
    if (parsed.error) { stopScore(); flashScore(parsed.error); return; }
    if (!parsed.steps.length) { stopScore(); flashScore("音符がありません"); return; }
    stopScore();
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    const st = sets[(Number($("kp-scoreSet").value) || 1) - 1] || sets[0];
    const bpm = Math.min(300, Math.max(30, Number($("kp-bpm").value) || 120));
    const dur = 60 / bpm;
    const t0 = ctx.currentTime + 0.05;
    const len = scaleOf(st).length;
    parsed.steps.forEach((bits, i) => {
      const idx = bits[0] * 1 + bits[1] * 2 + bits[2] * 4 + (bits[3] ? len : 0);
      if (idx === 0) return; // 休符
      const f = BASE * Math.pow(2, semisOf(st, idx) / 12);
      const s0 = t0 + i * dur;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "triangle";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, s0);
      g.gain.exponentialRampToValueAtTime(0.25, s0 + 0.01);
      g.gain.setValueAtTime(0.25, s0 + dur * 0.8);
      g.gain.exponentialRampToValueAtTime(0.0001, s0 + dur * 0.95);
      o.connect(g).connect(ctx.destination);
      o.start(s0);
      o.stop(s0 + dur);
      scoreNodes.push(o);
    });
    const total = parsed.steps.length;
    parsed.steps.forEach((_, i) => {
      scoreTimers.push(setTimeout(() => flashScore((i + 1) + " / " + total), i * dur * 1000));
    });
    scoreTimers.push(setTimeout(() => { scoreNodes = []; flashScore("再生終了"); }, total * dur * 1000 + 100));
  }

  $("kp-play").addEventListener("click", playScore);
  $("kp-stop").addEventListener("click", () => stopScore("停止しました"));

  window.ModeHandlers.keyano = {
    id: "keyano",
    enter() {
      active = true;
      sizeLaneCanvases();
      cancelAnimationFrame(laneRaf);
      laneRaf = requestAnimationFrame(drawLaneFrame);
      $("keyano-panel").classList.remove("hidden");
      const cw = $("canvas-wrap");
      if (cw) cw.style.display = "none";
      window.addEventListener("keydown", onKeyDown, true);
      window.addEventListener("keyup", onKeyUp, true);
    },
    exit() {
      active = false;
      cancelAnimationFrame(laneRaf);
      stopScore();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      releaseAll();
      $("keyano-panel").classList.add("hidden");
      const cw = $("canvas-wrap");
      if (cw) cw.style.display = "";
    },
    frame() {},
  };
})();
