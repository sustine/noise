/* Noise generator: white, pink, brown, green and blue noise with the Web Audio API.
   Texts come from <script id="i18n" type="application/json"> in each language page. */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const L = JSON.parse(document.getElementById('i18n').textContent);
const COLORS = ['white', 'pink', 'brown', 'green', 'blue'];
const LOOP_SEC = 15;      // length of the generated random sample
const XFADE_SEC = 0.08;   // seamless loop crossfade
const FADE_OUT_SEC = 60;  // sleep timer fade-out
const STORE = 'noise-settings';

/* ---------- settings ---------- */
const st = { color: 'pink', vol: 55, soft: 20, timer: 0 };
try { const s = JSON.parse(localStorage.getItem(STORE) || '{}'); for (const k in st) if (s[k] !== undefined) st[k] = s[k]; } catch (e) {}
if (!COLORS.includes(st.color)) st.color = 'pink';
// a landing page (e.g. /brown-noise/) starts on its own colour, whatever was stored
const preset = document.documentElement.dataset.color;
if (COLORS.includes(preset)) st.color = preset;
const fromHash = location.hash.slice(1);
if (COLORS.includes(fromHash)) st.color = fromHash;
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(st)); } catch (e) {} };

/* ---------- noise synthesis ---------- */
const rnd = () => Math.random() * 2 - 1;
function highpass(a, sr, fc) {             // one-pole DC / rumble removal
  const rc = 1 / (2 * Math.PI * fc), dt = 1 / sr, k = rc / (rc + dt);
  let y = 0, xp = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i]; y = k * (y + x - xp); xp = x; a[i] = y; }
}
function bandpass(a, sr, f0, q) {         // RBJ band-pass, 0 dB peak
  const w0 = 2 * Math.PI * f0 / sr, al = Math.sin(w0) / (2 * q), a0 = 1 + al;
  const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w0) / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; a[i] = y;
  }
}
function generate(color, n, sr) {
  const a = new Float32Array(n);
  if (color === 'white') {
    for (let i = 0; i < n; i++) a[i] = rnd();
  } else if (color === 'brown') {
    let last = 0;
    for (let i = 0; i < n; i++) { last = (last + 0.02 * rnd()) / 1.02; a[i] = last; }
  } else {
    // pink noise, Paul Kellet's refined filter (-3 dB/octave)
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) {
      const w = rnd();
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
      a[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
    }
    if (color === 'blue') { let p = 0; for (let i = 0; i < n; i++) { const v = a[i]; a[i] = v - p; p = v; } } // +3 dB/octave
    if (color === 'green') bandpass(a, sr, 500, 0.5);
  }
  highpass(a, sr, 15);
  return a;
}
const buffers = {};
function makeBuffer(color) {
  const sr = ctx.sampleRate, N = Math.round(sr * LOOP_SEC), F = Math.round(sr * XFADE_SEC);
  const buf = ctx.createBuffer(2, N, sr);
  for (let ch = 0; ch < 2; ch++) {                // independent noise per channel = wide stereo
    const a = generate(color, N + F, sr), out = buf.getChannelData(ch);
    for (let i = 0; i < N; i++) out[i] = a[i];
    for (let i = 0; i < F; i++) { const t = i / F; out[i] = a[i] * Math.sqrt(t) + a[N + i] * Math.sqrt(1 - t); }
    let sum = 0, peak = 0;
    for (let i = 0; i < N; i++) { sum += out[i] * out[i]; peak = Math.max(peak, Math.abs(out[i])); }
    let k = 0.16 / Math.sqrt(sum / N);
    if (peak * k > 0.97) k = 0.97 / peak;
    for (let i = 0; i < N; i++) out[i] *= k;
  }
  return buf;
}

/* ---------- audio graph ---------- */
let ctx = null, lp, volG, master, analyser, cur = null, playing = false, endAt = 0, endTimer = 0, tickTimer = 0;
function initAudio() {
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.707;
  volG = ctx.createGain(); master = ctx.createGain(); master.gain.value = 0;
  analyser = ctx.createAnalyser(); analyser.fftSize = 4096; analyser.smoothingTimeConstant = 0.8;
  lp.connect(volG); volG.connect(master); master.connect(analyser); analyser.connect(ctx.destination);
  applyVol(); applySoft();
}
function startSource(color, fade) {
  if (!buffers[color]) buffers[color] = makeBuffer(color);
  const src = ctx.createBufferSource(), g = ctx.createGain(), t = ctx.currentTime;
  src.buffer = buffers[color]; src.loop = true;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + fade);
  src.connect(g); g.connect(lp);
  src.start(t, Math.random() * LOOP_SEC);
  return { src, g };
}
function stopSource(s, fade) {
  const t = ctx.currentTime;
  s.g.gain.cancelScheduledValues(t); s.g.gain.setValueAtTime(s.g.gain.value, t); s.g.gain.linearRampToValueAtTime(0, t + fade);
  s.src.stop(t + fade + 0.05);
}
const cutoff = () => 20000 * Math.pow(0.025, st.soft / 100);     // 20 kHz .. 500 Hz
function applyVol() { if (volG) volG.gain.setTargetAtTime(Math.pow(st.vol / 100, 2), ctx.currentTime, 0.05); }
function applySoft() { if (lp) lp.frequency.setTargetAtTime(st.soft ? cutoff() : 22000, ctx.currentTime, 0.05); }

/* master gain: fade in, then (with a sleep timer) fade out over the last minute */
function scheduleMaster(fadeIn) {
  const t = ctx.currentTime, g = master.gain;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
  const up = t + fadeIn; g.linearRampToValueAtTime(1, up);
  clearTimeout(endTimer);
  if (endAt) {
    const left = (endAt - Date.now()) / 1000, end = t + left;
    if (end > up) { const fs = Math.max(up, end - FADE_OUT_SEC); g.setValueAtTime(1, fs); g.linearRampToValueAtTime(0, end); }
    endTimer = setTimeout(timerDone, Math.max(0, left * 1000));
  }
}
function timerDone() { endAt = 0; pause(true); $('#nowTimer').textContent = L.timerDone; }

async function play() {
  if (!ctx) initAudio();
  if (ctx.state === 'suspended') await ctx.resume();
  if (!cur) cur = startSource(st.color, 0.05);
  endAt = st.timer ? Date.now() + st.timer * 60000 : 0;
  scheduleMaster(1.5);
  playing = true;
  clearInterval(tickTimer); tickTimer = setInterval(renderTimer, 1000);
  ui(); renderTimer(); media(); requestAnimationFrame(frame);
}
function pause(fromTimer) {
  if (!ctx) return;
  const t = ctx.currentTime, g = master.gain;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.3);
  playing = false; clearTimeout(endTimer); clearInterval(tickTimer);
  if (!fromTimer) endAt = 0;
  setTimeout(() => { if (!playing && ctx.state === 'running') ctx.suspend(); }, 400);
  ui(); if (!fromTimer) renderTimer(); draw();
}
const toggle = () => playing ? pause() : play();

function setColor(c) {
  if (!COLORS.includes(c) || c === st.color) return;
  st.color = c; save();
  try { history.replaceState(null, '', '#' + c); } catch (e) {}
  if (ctx && cur) {
    if (playing) { const old = cur; cur = startSource(c, 0.5); stopSource(old, 0.5); }
    else { try { cur.src.stop(); } catch (e) {} cur = null; }
  }
  ui(); media(); draw();
}

/* ---------- UI ---------- */
const playBtn = $('#play'), volIn = $('#vol'), softIn = $('#soft'), timerSel = $('#timer');
const fmtHz = f => f >= 1000 ? (Math.round(f / 100) / 10).toLocaleString(document.documentElement.lang) + ' kHz' : Math.round(f) + ' Hz';
function ui() {
  playBtn.setAttribute('aria-pressed', String(playing));
  $('#playLabel').textContent = playing ? L.pause : L.play;
  document.querySelectorAll('.sw').forEach(b => {
    const on = b.dataset.color === st.color;
    b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1;
  });
  $('#nowName').textContent = L.names[st.color];
  $('#volOut').textContent = st.vol + '%';
  $('#softOut').textContent = st.soft ? fmtHz(cutoff()) : L.off;
}
function renderTimer() {
  const el = $('#nowTimer');
  if (!endAt) { el.textContent = playing ? L.playing : L.ready; return; }
  const s = Math.max(0, Math.round((endAt - Date.now()) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60, p = n => String(n).padStart(2, '0');
  el.textContent = L.stopsIn.replace('{t}', h ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`);
}
function media() {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: L.names[st.color], artist: L.siteName });
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    navigator.mediaSession.setActionHandler('play', play);
    navigator.mediaSession.setActionHandler('pause', () => pause());
  } catch (e) {}
}

playBtn.addEventListener('click', toggle);
document.querySelectorAll('.sw').forEach(b => {
  b.addEventListener('click', () => setColor(b.dataset.color));
  b.addEventListener('keydown', e => {
    const i = COLORS.indexOf(st.color);
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (d) { e.preventDefault(); setColor(COLORS[(i + d + COLORS.length) % COLORS.length]); document.querySelector(`.sw[data-color="${st.color}"]`).focus(); }
  });
});
volIn.value = st.vol; softIn.value = st.soft; timerSel.value = String(st.timer);
if (timerSel.value !== String(st.timer)) { st.timer = 0; timerSel.value = '0'; }
volIn.addEventListener('input', () => { st.vol = +volIn.value; applyVol(); ui(); save(); });
softIn.addEventListener('input', () => { st.soft = +softIn.value; applySoft(); ui(); draw(); save(); });
timerSel.addEventListener('change', () => {
  st.timer = +timerSel.value; save();
  if (playing) { endAt = st.timer ? Date.now() + st.timer * 60000 : 0; scheduleMaster(0.3); }
  renderTimer();
});
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = e.target.tagName;
  if (e.code === 'Space' && !/^(BUTTON|INPUT|SELECT|TEXTAREA|A|SUMMARY)$/.test(tag)) { e.preventDefault(); toggle(); return; }
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(tag)) return;
  const n = +e.key; if (n >= 1 && n <= 5) setColor(COLORS[n - 1]);
});

/* ---------- spectrum ---------- */
const cv = $('#spec'), cx = cv.getContext('2d');
const FMIN = 20, FMAX = 20000, DBMIN = -62, DBMAX = 4;
const xOf = (f, w) => (Math.log10(f / FMIN) / Math.log10(FMAX / FMIN)) * w;
const yOf = (db, h) => (DBMAX - db) / (DBMAX - DBMIN) * (h - 22) + 6;
function theory(f) {
  const o = Math.log2(f / 1000);
  let db = { white: 0, pink: -3 * o, brown: -6 * o, blue: 3 * o, green: -3 * o }[st.color];
  if (st.color === 'green') { const r = f / 500 - 500 / f; db += -10 * Math.log10(1 + 0.25 * r * r); }
  if (st.soft) db += -10 * Math.log10(1 + Math.pow(f / cutoff(), 4));
  return db;
}
let liveOffset = null;
function draw(live) {
  const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, w, h);
  const css = getComputedStyle(document.documentElement);
  const line = css.getPropertyValue('--line').trim(), muted = css.getPropertyValue('--muted').trim(), ink = css.getPropertyValue('--ink').trim();
  const col = css.getPropertyValue('--c-' + st.color).trim();
  cx.font = '12px ' + css.getPropertyValue('--body'); cx.fillStyle = muted; cx.textAlign = 'center'; cx.textBaseline = 'alphabetic';
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const x = Math.round(xOf(f, w)) + .5;
    cx.strokeStyle = line; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(x, 4); cx.lineTo(x, h - 18); cx.stroke();
    cx.fillText(f >= 1000 ? f / 1000 + 'k' : String(f), x, h - 4);
  }
  // theoretical curve, normalised to its maximum
  const N = 160, pts = [];
  let mx = -1e9;
  for (let i = 0; i <= N; i++) { const f = FMIN * Math.pow(FMAX / FMIN, i / N); const d = theory(f); pts.push([f, d]); mx = Math.max(mx, d); }
  cx.beginPath();
  pts.forEach(([f, d], i) => { const x = xOf(f, w), y = yOf(d - mx, h); i ? cx.lineTo(x, y) : cx.moveTo(x, y); });
  cx.lineTo(w, h - 18); cx.lineTo(0, h - 18); cx.closePath();
  cx.globalAlpha = .22; cx.fillStyle = col; cx.fill(); cx.globalAlpha = 1;
  cx.beginPath();
  pts.forEach(([f, d], i) => { const x = xOf(f, w), y = yOf(d - mx, h); i ? cx.lineTo(x, y) : cx.moveTo(x, y); });
  cx.strokeStyle = col; cx.lineWidth = 2.5; cx.stroke();
  // live spectrum while playing
  if (live && analyser) {
    const data = new Float32Array(analyser.frequencyBinCount); analyser.getFloatFrequencyData(data);
    const binHz = ctx.sampleRate / analyser.fftSize, B = 72, bands = [];
    for (let b = 0; b < B; b++) {
      const f0 = FMIN * Math.pow(FMAX / FMIN, b / B), f1 = FMIN * Math.pow(FMAX / FMIN, (b + 1) / B);
      let s = 0, n = 0;
      for (let k = Math.max(1, Math.floor(f0 / binHz)); k <= Math.ceil(f1 / binHz) && k < data.length; k++) { if (isFinite(data[k])) { s += data[k]; n++; } }
      if (n) bands.push([f0, f1, s / n]);
    }
    if (bands.length) {
      let diff = 0; for (const [f0, f1, d] of bands) diff += d - (theory(Math.sqrt(f0 * f1)) - mx); diff /= bands.length;
      liveOffset = liveOffset === null ? diff : liveOffset * 0.92 + diff * 0.08;
      cx.fillStyle = ink; cx.globalAlpha = .35;
      for (const [f0, f1, d] of bands) {
        const x0 = xOf(f0, w) + 1, x1 = xOf(f1, w) - 1, y = yOf(d - liveOffset, h);
        if (x1 > x0) cx.fillRect(x0, y, x1 - x0, Math.max(0, h - 18 - y));
      }
      cx.globalAlpha = 1;
    }
  }
}
function frame() { draw(true); if (playing) requestAnimationFrame(frame); }
new ResizeObserver(() => draw(playing)).observe(cv);
if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => draw(playing));

ui(); renderTimer(); draw();
})();
