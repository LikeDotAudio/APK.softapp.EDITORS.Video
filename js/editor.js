// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
/* editor.js — the episode editor, moved from the engine's "spript editor.html" (SRC/engine) and kept as it behaved.
   What changed: THE MEDIA STAYS ON THIS COMPUTER — the project and the library are the user's own folders, opened with
   the File System Access API (LOCAL, js/localProject.js) and shown by object URLs (MEDIA, js/media.js); Save writes the
   episode's EDL (CMX 3600 with the edit in a versioned comment block, js/edlFile.js) into the project; Open EDL… takes
   one back. Only what a browser cannot do — plan, render, preview, suggest — is an op sent to Worker-VIDEO_EDITOR
   over the bus (API, js/videoBus.js), and its answers are project paths the page then reads itself. Closing with
   unsaved edits asks Save / Don't save / Cancel. A fault is a problem card (APKSoftapp.showProblem) with its fix. */
'use strict';
const $ = s => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
// the worker (API: op, run) and what it shows (MEDIA: the file store's urls); url() stays synchronous (js/media.js)
let API = null, MEDIA = null, LOCAL = null, HOST = null;
const edlFiles = {};          // episode folder -> the file handle its EDL was saved to (Save writes it again)
const url = p => p && MEDIA ? MEDIA.url(p, 'view') : '';
const thumbUrl = p => p && MEDIA ? MEDIA.url(p, 'thumb') : '';
// a refusal or a fault, as what happened / why / do this (codes: contracts/problems/problems.json)
function problem(err, opts = {}) {
  const S = window.APKSoftapp;
  const code = err && err.code ? err.code : null;
  if (S) S.showProblem(code || err, Object.assign({ detail: err && err.detail ? err.detail : undefined }, opts));
  status((opts.subject ? opts.subject + ': ' : '') + ((err && (err.detail || err.message)) || String(err)), true);
}
const NO_WORKER = 'No editor worker on the bus (Worker-VIDEO_EDITOR): editing and saving work; bring it up to plan, render, preview and get suggestions.';
const store = { get(k, d) { try { const v = localStorage.getItem('apk-video-' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
                set(k, v) { try { localStorage.setItem('apk-video-' + k, JSON.stringify(v)); } catch (e) {} } };

// ------------------------------------------------------------------ state
let DATA = { episodes: [] };          // the worker's episode list; each one's edit decision list comes when it opens
let ep = null, edl = null, edits = null, events = [], selId = null, selKey = 0, dirty = false, server = false;
let mode = 'preview', pps = store.get('pps', 14), tab = store.get('tab', 'move');
const FPS = 30, ZMAX = 3.0, ZMIN = 0.4, FADE = 0.5, OFF = 50;   // OFF: room for the track names
// a clear space opens the timeline before each chapter (display only: time runs on through it)
const GAP = 30;
let chapters = [];            // [time, beat] where each chapter after the first begins
const gapsBefore = t => { let n = 0; for (const [c] of chapters) { if (c <= t + 1e-6) n++; else break; } return n; };
const X = t => OFF + t * pps + GAP * gapsBefore(t);
function tAt(x) {             // the time at a timeline x (in a chapter's space: that chapter's start)
  x -= OFF;
  let g = 0;
  for (const [c] of chapters) {
    const end = c * pps + (g + 1) * GAP;
    if (x < end - GAP) break;
    if (x < end) return c;
    g++;
  }
  return Math.max(0, (x - g * GAP) / pps);
}
const voice = $('#voice');

// how a move speeds up and slows down between keyframes, as video.py's EASES
const EASES = { smooth: q => 0.5 - 0.5 * Math.cos(Math.PI * q), linear: q => q, in: q => q * q, out: q => 1 - (1 - q) * (1 - q) };
const EASE_NAMES = { smooth: 'Smooth: starts and ends gently', linear: 'Constant speed', in: 'Ease in: starts slow, ends fast', out: 'Ease out: starts fast, ends slow' };
const ease = (q, kind) => (EASES[kind] || EASES.smooth)(Math.min(1, Math.max(0, q)));
function keyed(keys, idx, p, kind) {
  const at = (i) => keys[i][idx] || 0;      // a missing value (the rotation, on older keyframes) is 0
  if (keys.length === 1) return at(0);
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0] = keys[i], [t1] = keys[i + 1];
    if (p < t1) return at(i) + (at(i + 1) - at(i)) * ease((p - t0) / Math.max(1e-6, t1 - t0), kind);
  }
  return at(keys.length - 1);
}
// the camera at progress p, as video.py's zoom_filter draws it: zoom z and the view's top-left (x, y) as fractions of the canvas
function viewAt(keys, p, box, kind) {
  const [ox, oy, fw, fh] = box;
  const zfill = Math.min(ZMAX, Math.max(1 / fw, 1 / fh));
  const per = zfill > 1 ? zfill - 1 : 0.35, m = keyed(keys, 3, p, kind);
  const z = Math.max(ZMIN, Math.min(ZMAX, 1 + m * per));
  // zoom below 0: out past the picture's edge, the camera roaming a dark ground around it (as video.py's zoom_filter)
  const zmin = Math.min(1, Math.max(ZMIN, Math.min(...keys.map(k => 1 + (k[3] || 0) * per))));
  const lo = (1 - 1 / zmin) / 2, hi = lo + 1 / zmin;
  const cx = ox + keyed(keys, 1, p, kind) * fw, cy = oy + keyed(keys, 2, p, kind) * fh;
  const w = 1 / z, r = keyed(keys, 4, p, kind), a = r * Math.PI / 180;
  const cover = Math.abs(Math.cos(a)) + Math.abs(Math.sin(a)) * 16 / 9;     // zoomed in so the turned frame shows no corners
  const cl = (c) => Math.max(lo, Math.min(hi - w, c - w / 2));
  return { z, x: cl(cx), y: cl(cy), w, r, cover, zmin, lo };
}
const tc = t => { let f = Math.max(0, Math.round(t * FPS)); const ff = f % FPS; f = (f - ff) / FPS;
  return [Math.floor(f / 3600), Math.floor(f / 60) % 60, f % 60, ff].map(n => String(n).padStart(2, '0')).join(':'); };
const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const beatOf = ev => edl.beats[ev.beat - 1];
const boxOf = ev => ev.kind === 'card' ? [0, 0, 1, 1] : (ev.frame && (ev.frame.ink || ev.frame.pic)) || [0.03, 0.03, 0.94, 0.94];
const label = ev => ev.caption || ev.title || ev.src || '';
const thumbOf = ev => ev.frame ? ev.frame.thumb || ev.frame.view : ev.frames ? ev.frames[0].thumb : ev.src;
const totalDur = () => events.reduce((a, e) => a + e.dur, 0);

function retime() {
  let t = 0; chapters = [];
  events.forEach((e, i) => { if (i && e.beat !== events[i - 1].beat) chapters.push([t, e.beat]); e.start = t; t += e.dur; });
}
function setDirty(v = true) { dirty = v; status(dirty ? 'Unsaved edits' : '', dirty); }
function status(msg, warn) { const s = $('#status'); s.textContent = msg; s.className = warn ? 'dirty' : ''; s.title = msg; }
function shotEdit(id) { follow(id); touched(id); return (edits.shots[id] = edits.shots[id] || {}); }
// the shots you edit, latest first: the render takes them first (edits.json "recent")
function touched(id) { edits.recent = [id, ...(edits.recent || []).filter(x => x !== id)].slice(0, 40); }
// an edit brings the playhead to it: into the shot, or to the keyframe being edited (not while playing)
function follow(id, key) {
  const e = events.find(x => x.id === id); if (!e || playing) return;
  if (key != null && e.keys && e.keys[key]) seek(Math.min(e.start + spanOf(e) - 0.02, e.start + e.keys[key][0] * spanOf(e) + 0.001));
  else { const t = now(); if (t < e.start || t >= e.start + e.dur) seek(e.start + 0.01); }
}
function idx(id) { return events.findIndex(e => e.id === id); }
const sel = () => events.find(e => e.id === selId);

// ------------------------------------------------------------------ loading
// The place you are at, in the URL (?ep=1&shot=18&tab=move&key=2&t=164.00) and remembered per episode, so a reload, a
// bookmark or coming back to an episode opens where you left off.
let posReady = false, urlT = null;
function syncUrl() {
  if (!posReady || !ep) return;
  clearTimeout(urlT);
  urlT = setTimeout(() => {
    const s = sel(), t = now(), P = new URLSearchParams({ ep: ep.num });
    if (s) { P.set('shot', idx(s.id) + 1); P.set('tab', tab); if (tab === 'move' && s.keys && s.keys.length) P.set('key', selKey + 1); }
    P.set('t', t.toFixed(2));
    history.replaceState(null, '', '?' + P.toString().replace(/%2F/g, '/'));
    document.title = `Ep ${ep.num}${s ? ' · Shot ' + (idx(s.id) + 1) : ''} · ${tc(t)} · Episode Editor`;
    store.set('pos:' + ep.dir, { shot: s ? idx(s.id) + 1 : null, id: s ? s.id : null, tab, key: selKey + 1, t });
  }, 250);
}
function restorePos(p) {
  if (!p || !events.length) return;
  const s = (p.id && events.find(e => e.id === p.id)) || (p.shot && events[p.shot - 1]);
  if (p.tab && ['picture', 'move', 'timing', 'beat'].includes(p.tab)) tab = p.tab;
  if (s) { select(s.id); if (p.key && s.keys && p.key <= s.keys.length) { selKey = p.key - 1; renderInspector(); } }
  if (p.t != null && isFinite(p.t)) seek(p.t); else if (s) seek(s.start + 0.01);
}
// an episode in the list is small; opening it asks the worker for its edit decision list and your edits
async function fullEpisode(dir) {
  const e = DATA.episodes.find(x => x.dir === dir) || DATA.episodes[0];
  if (e && !('edl' in e) && LOCAL && LOCAL.project) {
    try { Object.assign(e, await LOCAL.episode(e.dir)); }
    catch (err) { problem(err, { subject: e.dir, onRetry: () => loadEpisode(e.dir) }); }
  }
  return e;
}
async function loadEpisode(dir, keepSel) {
  ep = await fullEpisode(dir);
  if (!ep) { $('#stage').textContent = 'No episodes found. Run build_series.py first.'; return; }
  store.set('ep', ep.dir);
  $('#epTitle').value = ep.title.replace(/- /g, ': ');
  edl = ep.edl;
  edits = JSON.parse(JSON.stringify(ep.edits || {}));
  for (const k of ['beats', 'shots', 'order']) edits[k] = edits[k] || {};
  edits.add = edits.add || [];
  if (!edl) {
    events = []; renderAll();
    $('#stage').innerHTML = '<div style="color:#fff;padding:20px">This episode has no edit decision list yet. Press Re-plan to make one.</div>';
    return;
  }
  events = edl.events.map(e => Object.assign({}, e, { keys: (e.keys || []).map(k => k.slice()) }));
  retime();
  const voiceOf = ep.dir;              // the voice track as the file store has it (an .m4a the worker made of voice.wav)
  if (MEDIA && edl.voice) MEDIA.resolve(edl.voice, 'file', { fresh: true }).then(u => { if (ep && ep.dir === voiceOf) { voice.src = u; loadWave(u); } }, () => {});
  $('#ab').dataset.key = '';
  if (!keepSel || !events.some(e => e.id === selId)) selId = null;
  setDirty(false);
  renderAll();
  seek(1);
}
async function reloadData(keepSel) {
  try { DATA = { episodes: await LOCAL.episodes() }; }
  catch (e) { problem(e, { subject: 'Episodes', onRetry: () => reloadData(keepSel) }); return; }
  fillEpisodes(); const t = now(); await loadEpisode(ep && ep.dir, keepSel); seek(t);
}
function fillEpisodes() {
  const sel = $('#epSel'); sel.innerHTML = '';
  for (const e of DATA.episodes) sel.append(el('option', { value: e.dir, 'data-num': e.num, text: epLabel(e) }));
  if (ep) sel.value = ep.dir;
}
// each episode's render, in the picker: ✓ rendered, ▶ rendering, ○ queued, ✗ failed
let epMarks = {};
const epLabel = e => `${epMarks[e.num] ? epMarks[e.num] + ' ' : ''}${e.num}. ${e.title}${e.edl || e.planned ? '' : ' (not planned)'}`;
function markEpisodes(q) {
  const m = {};
  for (const [n, l] of Object.entries(q.last || {})) m[n] = l.code === 0 ? '✓' : l.code === 'stopped' ? '○' : '✗';
  for (const n of [...(q.order || []), ...Object.keys(q.pending || {})]) m[n] = '○';
  if (q.ep) m[q.ep] = '▶';
  epMarks = m;
  document.querySelectorAll('#epSel option').forEach(o => { const e = DATA.episodes.find(x => x.num === o.dataset.num); if (e) o.textContent = epLabel(e); });
}

// ------------------------------------------------------------------ the clock
let clockT = 0, clockStart = null, playing = false;
let rate = 1, startT = 0, armed = false;      // J/K/L: the speed (below 0: backwards), where play began, the clip loop on
let inPt = null, outPt = null;                // the In and Out marks (I, O)
const vid = () => $('#stage video');
function now() {
  if (mode === 'video' && vid() && !(playing && rate < 0)) return vid().currentTime;
  if (playing && rate > 0 && voice.readyState >= 2 && !voice.paused) return voice.currentTime;
  if (playing && clockStart !== null) return clockT + rate * (performance.now() - clockStart) / 1000;
  return clockT;
}
function seek(t) {
  t = Math.max(0, Math.min(totalDur(), t));
  if (!playing) syncUrl();
  clockT = t; if (playing) clockStart = performance.now();
  try { voice.currentTime = t; } catch (e) {}
  if (mode === 'video' && vid()) vid().currentTime = t;
  draw(t);
}
// a selected clip loops: from its start through its dissolve into the next shot
let looping = store.get('loop', true);
// In to Out when both are marked, else the selected clip
function loopRange() {
  if (txRun) return txRun;           // ▶ Run in the A/B viewer: the transition, over and over
  if (!looping) return null;
  if (inPt !== null && outPt !== null && outPt > inPt) return [inPt, outPt];
  const s = sel();
  return s ? [s.start, Math.min(totalDur(), s.start + spanOf(s))] : null;
}
// play from the playhead at speed r (below 0: backwards, silent), or stop
function play(on = !playing, r = 1, loopClip = false) {
  clockT = now(); rate = r; playing = on;
  if (!on) syncUrl();
  const L = loopRange();
  // the selected clip loops only when you play it with the Play button; Space, J and L play on through, the selection following
  startT = clockT; armed = !!L && r > 0 && clockT >= L[0] - 0.05 && clockT < L[1] && (loopClip || (inPt !== null && outPt !== null));
  $('#play').textContent = on ? (r === 1 ? '❚❚ Pause' : `❚❚ ${r > 0 ? '▶' : '◀'} ${Math.abs(r)}×`) : '▶ Play';
  voice.pause();
  if (mode === 'video' && vid()) { if (on && r > 0) { vid().playbackRate = r; vid().play(); } else vid().pause(); }
  else if (on && r > 0) { voice.playbackRate = r; voice.currentTime = clockT; voice.play().catch(() => {}); }
  clockStart = performance.now();
  if (on) requestAnimationFrame(tick);
}
function tick() {
  if (!playing) return;
  const t = now(), L = loopRange();
  if (rate > 0) {
    if (L && armed && t >= L[1]) { seek(L[0]); requestAnimationFrame(tick); return; }
    if (!armed && outPt !== null && startT < outPt && t >= outPt) { play(false); seek(outPt); return; }
    if (t >= totalDur()) { play(false); seek(totalDur()); return; }
  } else {
    const floor = inPt !== null && startT > inPt ? inPt : 0;
    if (t <= floor) { play(false); seek(floor); return; }
    if (mode === 'video' && vid()) vid().currentTime = t;
  }
  draw(t, true);
  // the clip playing is the one selected: the timeline marks it and the inspector shows it, clip to clip
  if (!armed && edl) { const e = eventAt(t); if (e && e.id !== selId) { const k = tab; select(e.id); tab = k; } }
  requestAnimationFrame(tick);
}
// Space: from the In mark, or the start; J / L: back / forward from the playhead, faster each press; K: stop
function playFromIn() { if (playing) return play(false); seek(inPt !== null ? inPt : 0); play(true); }
function shuttle(dir) {
  const r = playing && Math.sign(rate) === dir ? Math.max(-8, Math.min(8, rate * 2)) : dir;
  play(true, r);
}
function mark(which, clear) {
  const t = now();
  if (which === 'in') inPt = clear ? null : t; else outPt = clear ? null : t;
  if (inPt !== null && outPt !== null && outPt < inPt) [inPt, outPt] = [outPt, inPt];
  status(clear ? `${which === 'in' ? 'In' : 'Out'} cleared` : `${which === 'in' ? 'In' : 'Out'} at ${tc(t)}`);
  renderTimeline();
}

// ------------------------------------------------------------------ the viewer
let shownId = null;
function eventAt(t) {
  let lo = 0, hi = events.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (events[m].start <= t) lo = m; else hi = m - 1; }
  return events[lo];
}
// a shot runs its handle into the next one, the two dissolving (edl.dissolve seconds); its move spans all of that
const dissolveOf = () => (edl && edl.dissolve) || 0;
const handleOf = e => idx(e.id) < events.length - 1 ? dissolveOf() : 0;
const spanOf = e => e.dur + handleOf(e);
// a stack-up's layout: yours, else two side by side (each half the screen), three side by side when all are tall (else one
// on the left half, two stacked on the right), four in a grid
function triLayout(ev) {
  const fr = ev.frames || [], n = (ev.srcs || fr).length;
  if (ev.layout) return ev.layout;
  if (n >= 4) return 'grid';
  if (n === 3) return fr.length && fr.every(f => f.pic[2] * 16 < f.pic[3] * 9) ? 'side' : 'half';
  return 'side';
}
let brollSel = null;            // the b-roll block picked (from its lane or the checklist)
// the b-roll (V2) behind the A-roll at time t
const brollAt = t => ((edl && edl.broll) || []).find(b => t >= b.start && t < b.start + b.dur + dissolveOf()) || null;
function brollLayer(b) {
  const tri = el('div', { class: 'tri ' + triLayout(b) });
  (b.frames && b.frames.length ? b.frames.map(f => f.view) : b.srcs).forEach(p => tri.append(el('div', {}, el('img', { src: url(p), alt: '' }))));
  return el('div', { class: 'broll', 'data-id': b.id }, tri);
}
function buildShot(ev) {
  const wrap = el('div', { class: 'shotwrap', 'data-id': ev.id });
  const rot = el('div', { class: 'rot' });
  wrap.append(rot);
  const cv = el('div', { class: 'cv' });
  if (ev.kind === 'card') {
    // the camera moves over the picture (or paper); the shade and the type stand still on it, as video.py renders a card
    cv.append(ev.frame ? el('img', { class: 'under', src: url(ev.frame.view), alt: '' }) : el('div', { class: 'paper' }));
    rot.append(cv);
    const ink = ev.frame ? '#f3efe4' : '#1c1c1c', soft = ev.frame ? '#d8d0bf' : '#6d6a63';
    if (ev.frame) wrap.append(el('div', { class: 'grad' }));
    wrap.append(el('div', { class: 'ctop', style: `color:${soft}`, text: ev.top || '' }), el('div', { class: 'cbar' }),
                el('div', { class: 'ctitle', style: `color:${ink}`, text: ev.title || '' }),
                el('div', { class: 'csub', style: `color:${soft}`, text: ev.sub || '' }));
  } else if (ev.kind === 'triple') {
    const tri = el('div', { class: 'tri ' + triLayout(ev) });
    (ev.frames || []).forEach(f => tri.append(el('div', {}, el('img', { src: url(f.view), alt: '' }))));
    wrap.append(tri);
  } else {
    const layers = ev.kind === 'xfade' && ev.frames ? ev.frames : [ev.frame || { view: ev.src, pic: [0.03, 0.03, 0.94, 0.94] }];
    const overB = ev.kind === 'pic' && !ev.lift && edl.broll && edl.broll.length;    // the b-roll shows around the picture
    if (overB) wrap.classList.add('overb');
    layers.forEach((f, i) => {
      const c = i ? el('div', { class: 'cv' }) : cv;
      if (!overB) c.append(el('img', { class: 'bgblur', src: url(f.thumb || f.view), alt: '' }));
      const [x, y, w, h] = f.pic;
      // the thumbnail at once, the full picture when it has loaded
      const fg = el('img', { class: 'fg', src: url(f.thumb || f.view), alt: '', style: `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%` });
      if (f.thumb) { const full = new Image(); full.onload = () => { fg.src = full.src; }; full.src = url(f.view); }
      c.append(fg);
      rot.append(c);
    });
    if (ev.lift) wrap.append(el('span', { class: 'badge', text: 'layer lift: the traced drawing rises off the scan' }));
  }
  if (ev.kind !== 'card') wrap.append(el('div', { class: 'cap', text: ev.caption || '' }));
  return wrap;
}
function animateShot(ev, wrap, t) {
  const lt = t - ev.start, p = Math.min(1, Math.max(0, lt / Math.max(1e-3, spanOf(ev))));
  const cvs = wrap.querySelectorAll('.cv');
  if (ev.kind === 'xfade' && ev.frames) {
    const m = edl.moves;
    const place = (c, keys, box) => { const v = viewAt(keys, p, box); c.style.transform = `scale(${v.z}) translate(${-v.x * 100}%,${-v.y * 100}%)`; };
    place(cvs[0], m.push, ev.frames[0].ink); place(cvs[1], m.push_on, ev.frames[1].ink);
    const mix = Math.min(2.4, spanOf(ev) * 0.3);
    cvs[1].style.opacity = Math.min(1, Math.max(0, (lt - spanOf(ev) * 0.42) / mix));
  } else if (ev.kind === 'triple') {
    wrap.querySelectorAll('.tri img').forEach((im, i) => {
      const e = ease(p), z = i % 2 ? 1.18 - 0.14 * e : 1.04 + 0.14 * e;
      im.style.transform = `scale(${z})`; im.parentNode.style.opacity = Math.min(1, Math.max(0, (lt - 0.25 - 0.55 * i) / 0.9));
    });
  } else if (cvs[0] && ev.keys.length) {
    const v = viewAt(ev.keys, p, boxOf(ev), ev.ease);
    cvs[0].style.transform = `scale(${v.z}) translate(${-v.x * 100}%,${-v.y * 100}%)`;
    wrap.querySelector('.rot').style.transform = v.r ? `rotate(${v.r}deg) scale(${v.cover})` : '';
  }
}
function draw(t, auto) {
  $('#tc').textContent = tc(t);
  $('#playhead').style.left = X(t) + 'px';
  if (!edl) return;
  const ev = eventAt(t), st = $('#stage');
  st.style.setProperty('--u', st.clientHeight / 2160 + 'px');
  if (mode === 'video') {
    if (shownId !== '__video') {
      shownId = '__video'; st.innerHTML = '';
      if (ep.video) {
        // the render itself, read from the project folder on this computer
        const v = el('video', { controls: false, preload: 'auto' }), wait = el('span', { class: 'badge', text: 'Opening the render…' });
        v.addEventListener('loadedmetadata', () => { v.currentTime = clockT; });
        st.append(v, wait);
        MEDIA.resolve(ep.video, 'file', { fresh: true }).then(u => { v.src = u; wait.remove(); },
          e => { wait.textContent = 'The render could not be read'; problem(e, { subject: 'Rendered video' }); });
        if (ep.edl_time > ep.video_time + 5) st.append(el('span', { class: 'badge', text: 'Rendered before the latest plan' }));
      } else st.append(el('div', { style: 'color:#fff;padding:20px', text: 'Not rendered yet. Press Render.' }));
    }
  } else if (ev) {
    // the shot now and, while it dissolves in, the one before it underneath
    if (shownId === '__video' || shownId === null) { st.innerHTML = ''; shownId = 'shots'; }
    const i = idx(ev.id), D = dissolveOf();
    const prev = i > 0 && t < ev.start + D ? events[i - 1] : null;
    const want = prev ? [prev, ev] : [ev];
    [...st.querySelectorAll('.shotwrap')].forEach(w => { if (!want.some(e => e.id === w.dataset.id)) w.remove(); });
    let black = st.querySelector('.black');
    if (!black) { black = el('div', { class: 'black' }); st.append(black); }
    const B = brollAt(t), bl = st.querySelector('.broll');
    if (bl && (!B || bl.dataset.id !== B.id)) bl.remove();
    if (B && !st.querySelector('.broll')) st.prepend(brollLayer(B));
    const bnow = st.querySelector('.broll');
    if (bnow) {             // each panel drifting, as the render moves them
      const q = ease((t - B.start) / Math.max(1e-3, B.dur));
      bnow.querySelectorAll('img').forEach((im, k) => { im.style.transform = `scale(${k % 2 ? 1.18 - 0.14 * q : 1.04 + 0.14 * q})`; });
    }
    want.forEach(e => {
      let w = st.querySelector(`.shotwrap[data-id="${CSS.escape(e.id)}"]`);
      if (!w) { w = buildShot(e); st.insertBefore(w, black); }
      animateShot(e, w, t);
    });
    st.querySelectorAll('.shotwrap').forEach(w => {
      const isNew = w.dataset.id === ev.id;
      txStyle(w, prev ? (isNew ? 'in' : 'out') : '', prev ? Math.min(1, Math.max(0, (t - ev.start) / D)) : 1, prev ? txOf(ev) : 'fade');
    });
    if (prev) st.insertBefore(st.querySelector(`.shotwrap[data-id="${CSS.escape(ev.id)}"]`), black);    // the new shot on top
    const T = totalDur(), F = (edl && edl.fade) || FADE;
    black.style.opacity = 1 - Math.min(1, t / F, (T - t) / F);     // only the episode's start and end go through black
    const nx = events[i + 1];
    if (nx && nx.frame) new Image().src = url(nx.frame.view);
  }
  // the timeline follows, the script lights the word being said, the inspector shows the camera now
  if (auto) {
    const sc = $('#tlscroll'), x = X(t);
    if (x < sc.scrollLeft + 50 || x > sc.scrollLeft + sc.clientWidth - 80) sc.scrollLeft = x - 120;
  }
  if (ev) {
    const b = beatOf(ev);
    if (scriptBeat !== b.n && !scriptEditing) renderScript(b.n);
    const lt = t - b.start;
    let k = -1; b.words.forEach((w, i) => { if (w.t <= lt) k = i; });
    document.querySelectorAll('#words .w.now').forEach(w => w.classList.remove('now'));
    const w = document.querySelector(`#words .w[data-i="${k}"]`); if (w) w.classList.add('now');
    if (sel()) drawNowRect(t);
  }
  drawAB(t);
}

// ------------------------------------------------------------------ the A/B viewer
// The dissolve at the playhead (or the next one): A, the shot going out, and B, the shot coming in, each on its own at that
// moment, with the mix between them. Scrub it with the slider, stop anywhere, click A or B to edit its move.
let abOn = store.get('ab', true), txRun = null;
// the transitions a cut can have (ffmpeg xfade's names, so the render does the same): faked live here, rendered by video.py
const TX = { fade: 'Dissolve', fadeblack: 'Dip to black', wipeleft: 'Wipe', slideleft: 'Push', cut: 'Cut' };
const txOf = e => (e && TX[e.transition]) ? e.transition : 'fade';
// one side of a transition at f (0..1 through it): side 'out' (A, leaving), 'in' (B, arriving), or '' (no transition)
function txStyle(w, side, f, kind) {
  let o = 1, tr = '', clip = '';
  if (side === 'in') {
    if (kind === 'fade') o = f;
    else if (kind === 'fadeblack') o = Math.max(0, f * 2 - 1);
    else if (kind === 'wipeleft') clip = `inset(0 0 0 ${(1 - f) * 100}%)`;
    else if (kind === 'slideleft') tr = `translateX(${(1 - f) * 100}%)`;
    else if (kind === 'cut') o = f > 0 ? 1 : 0;
  } else if (side === 'out') {
    if (kind === 'fadeblack') o = Math.max(0, 1 - f * 2);
    else if (kind === 'slideleft') tr = `translateX(${-f * 100}%)`;
  }
  w.style.opacity = o; w.style.transform = tr; w.style.clipPath = clip;
}
function stopRun() { if (!txRun) return; txRun = null; play(false); const b = $('#ab .run'); if (b) b.classList.remove('on'); }
function abPair(t) {
  const D = dissolveOf(); if (!D || events.length < 2) return null;
  const s = sel(), k = s ? idx(s.id) : -1;
  if (s && k < events.length - 1) return { a: s, b: events[k + 1], i: k + 1, D };       // the selected shot, and the next
  let i = idx(eventAt(t).id);
  if (!(i > 0 && t < events[i].start + D)) i = Math.min(events.length - 1, i + 1);    // not in one: the next
  return i > 0 ? { a: events[i - 1], b: events[i], i, D } : null;
}
function drawAB(t) {
  const box = $('#ab');
  box.hidden = !abOn || mode !== 'preview' || !edl;
  if (box.hidden) return;
  const P = abPair(t);
  if (!P) { box.innerHTML = '<span class="hint">No dissolves in this episode.</span>'; box.dataset.key = ''; return; }
  const { a, b, i, D } = P, inside = t >= b.start && t < b.start + D;
  const tt = inside ? t : b.start, f = Math.min(1, Math.max(0, (tt - b.start) / D));
  const key = a.id + '>' + b.id;
  if (box.dataset.key !== key) {
    box.dataset.key = key; box.innerHTML = '';
    const range = el('input', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Through the dissolve' });
    range.oninput = () => { play(false); seek(b.start + (+range.value / 1000) * D * 0.999); };
    const side = (e, n, lab) => {
      const st = el('div', { class: 'stage' });
      const w = el('div', { class: 'side', 'data-id': e.id, title: `Edit ${lab}: shot ${n}'s move (the playhead stays here)`,
                            onclick: () => { play(false); const keep = now(); tab = 'move'; store.set('tab', 'move'); select(e.id); seek(keep); } },
        el('div', { class: 'lbl' }, el('span', {}, el('b', { text: lab }), ` · ${n}. ${e.kind === 'pic' ? e.move : e.kind}`),
          el('span', { class: 'pct' })),
        st);
      st.append(buildShot(e));
      return w;
    };
    const kind = el('select', { 'aria-label': 'The transition into B', title: 'How A goes into B (the render does the same)',
      onchange: () => { b.transition = kind.value === 'fade' ? undefined : kind.value; const se = shotEdit(b.id);
        if (b.transition) se.transition = b.transition; else delete se.transition; setDirty(); box.dataset.key = ''; draw(now()); } },
      ...Object.entries(TX).map(([v, n]) => el('option', { value: v, text: n, selected: v === txOf(b) || undefined })));
    const run = el('button', { class: 'run' + (txRun ? ' on' : ''), text: txRun ? '❚❚ Stop' : '▶ Run',
      title: 'Play the transition over and over on the picture above (Esc stops)',
      onclick: () => {
        if (txRun) { stopRun(); run.textContent = '▶ Run'; return; }
        txRun = [Math.max(0, b.start - 1.5), Math.min(totalDur(), b.start + D + 1.5)];
        run.classList.add('on'); run.textContent = '❚❚ Stop'; seek(txRun[0]); play(true, 1, true);
      } });
    box.append(el('div', { class: 'abbar' },
      el('b', { text: `${i}. current → ${i + 1}. next` }), kind, run, el('span', { class: 'what' }), range,
      el('button', { text: 'Edit A', onclick: () => box.querySelectorAll('.side')[0].click() }),
      el('button', { text: 'Edit B', onclick: () => box.querySelectorAll('.side')[1].click() })),
      el('div', { class: 'pair' }, side(a, i, 'A · current'), side(b, i + 1, 'B · next')),
      el('div', { class: 'mixbar' }, el('div')));
    box._range = range;
  }
  box.querySelector('.what').textContent = inside ? `${tc(tt)} · ${(D * f).toFixed(2)} of ${D} s` : `next, at ${tc(b.start)}`;
  if (document.activeElement !== box._range) box._range.value = Math.round(f * 1000);
  box.querySelector('.mixbar div').style.width = f * 100 + '%';
  box.querySelectorAll('.side').forEach((w, k) => {
    const e = k ? b : a, st = w.querySelector('.stage');
    st.style.setProperty('--u', st.clientHeight / 2160 + 'px');
    w.classList.toggle('on', e.id === selId);
    w.querySelector('.pct').textContent = `${Math.round((k ? f : 1 - f) * 100)}%`;
    animateShot(e, st.querySelector('.shotwrap'), tt);
  });
}
// the voice's waveform: peaks a hundredth of a second apart, from edl.voice
const WAVE_RATE = 100;
let wave = null, waveSrc = '';
async function loadWave(src) {
  if (src === waveSrc) return; waveSrc = src; wave = null;
  try {
    const buf = await (await fetch(src)).arrayBuffer();
    const au = await new OfflineAudioContext(1, 1, 22050).decodeAudioData(buf);
    const d = au.getChannelData(0), per = au.sampleRate / WAVE_RATE, n = Math.ceil(d.length / per), pk = new Float32Array(n);
    for (let i = 0; i < n; i++) { let m = 0; for (let j = Math.floor(i * per), e = Math.min(d.length, Math.floor((i + 1) * per)); j < e; j++) { const v = Math.abs(d[j]); if (v > m) m = v; } pk[i] = m; }
    let top = 0; for (const v of pk) if (v > top) top = v;
    if (top) for (let i = 0; i < n; i++) pk[i] /= top;
    if (src === waveSrc) { wave = pk; renderTimeline(); }
  } catch (e) { /* opened from the disk, or no voice yet: the voice stays as plain blocks */ }
}
function waveCanvas(t0, dur) {
  const w = Math.max(1, Math.round(dur * pps)), h = 56, dpr = Math.min(2, devicePixelRatio || 1);
  const c = el('canvas', { class: 'wave', width: Math.min(32000, Math.round(w * dpr)), height: h * dpr, style: `left:${X(t0)}px;width:${w}px` });
  const g = c.getContext('2d'), sx = c.width / w;
  g.scale(sx, dpr);
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--acc') || '#b0412e';
  for (let x = 0; x < w; x++) {
    const i0 = Math.floor((t0 + x / pps) * WAVE_RATE), i1 = Math.max(i0 + 1, Math.floor((t0 + (x + 1) / pps) * WAVE_RATE));
    let m = 0; for (let i = i0; i < i1 && i < wave.length; i++) if (wave[i] > m) m = wave[i];
    const a = Math.max(0.5, Math.sqrt(m) * (h / 2 - 2));
    g.fillRect(x, h / 2 - a, 1, a * 2);
  }
  return c;
}

// ------------------------------------------------------------------ the timeline
function renderTimeline() {
  const T = totalDur(), W = Math.max(X(T) + 200, $('#tlscroll').clientWidth);
  $('#tlin').style.width = W + 'px';
  for (const id of ['#ruler', '#beats', '#tt', '#v2', '#v1', '#bv', '#wl', '#a1']) $(id).style.width = W + 'px';
  $('#tlinfo').textContent = edl ? `${events.length} shots · ${mmss(T)} · ${edl.beats.length} chapters` : '';
  const ruler = $('#ruler'); ruler.innerHTML = '';
  const L = loopRange();
  if (L) ruler.append(el('div', { class: 'loop', style: `left:${X(L[0])}px;width:${X(L[1]) - X(L[0])}px`, title: 'Looping (Ctrl+L to stop)' }));
  if (inPt !== null && outPt !== null) ruler.append(el('div', { class: 'inout', style: `left:${X(inPt)}px;width:${X(outPt) - X(inPt)}px` }));
  if (inPt !== null) ruler.append(el('div', { class: 'mk', style: `left:${X(inPt)}px`, text: 'In' }));
  if (outPt !== null) ruler.append(el('div', { class: 'mk', style: `left:${X(outPt)}px`, text: 'Out' }));
  const step = [1, 2, 5, 10, 15, 30, 60, 120].find(s => s * pps >= 60) || 300;
  for (let s = 0; s <= T; s += step) ruler.append(el('div', { class: 'tick', style: `left:${X(s)}px`, text: mmss(s) }));
  const beats = $('#beats'), v1 = $('#v1'), v2 = $('#v2'), bv = $('#bv'), tt = $('#tt'), wl = $('#wl'), a1 = $('#a1'), cues = $('#cues');
  [beats, tt, v2, v1, bv, wl, a1].forEach(l => { while (l.children.length > 1) l.lastChild.remove(); });
  cues.innerHTML = '';
  if (!edl) return;
  // the chapter marks: a clear space with the chapter's number, across the tracks
  for (const [c, n] of chapters) {
    const b = edl.beats[n - 1];
    cues.append(el('div', { class: 'chmark', style: `left:${X(c) - GAP}px;width:${GAP}px`, title: `Chapter ${n}: ${b.title}`,
                            onclick: () => { seek(c); renderScript(n); if (tab === 'beat') renderInspector(); } }, el('span', { text: n })));
  }
  // chapter spans follow the shots now in them (a reorder or a held shot moves them before the next plan)
  const span = {};
  for (const e of events) { const s = span[e.beat] = span[e.beat] || [e.start, e.start + e.dur]; s[0] = Math.min(s[0], e.start); s[1] = Math.max(s[1], e.start + e.dur); }
  for (const b of edl.beats) {
    const [s0, s1] = span[b.n] || [b.start, b.start + b.dur];
    beats.append(el('div', { class: 'blk beat', style: `left:${X(s0)}px;width:${(s1 - s0) * pps}px`, title: b.title, text: `${b.n}. ${b.title}`,
                             onclick: () => { seek(s0); renderScript(b.n); } }));
    if (wave) a1.append(waveCanvas(b.start, b.dur));
    else a1.append(el('div', { class: 'blk voice', style: `left:${X(b.start + (b.lead ?? 0.6))}px;width:${b.voice * pps}px`, title: `voice, chapter ${b.n}` }));
    const cueAt = {};
    events.filter(e => e.beat === b.n && e.cue != null).forEach(e => { cueAt[e.cue] = (cueAt[e.cue] || []).concat(idx(e.id) + 1); });
    // the words that fit, on two rows; the cue words always, on their own row
    const ends = [-1e9, -1e9];
    b.words.forEach((w, i) => {
      const x = X(b.start + w.t), width = w.w.length * 6 + 6;
      let top = 2;
      if (!cueAt[i]) { const r = ends[0] <= x ? 0 : ends[1] <= x ? 1 : -1; if (r < 0) return; ends[r] = x + width; top = 22 + r * 18; }
      wl.append(el('div', { class: 'wd' + (cueAt[i] ? ' cue' : ''), style: `left:${x}px;top:${top}px`,
                            text: w.w, title: `${w.w} · ${tc(b.start + w.t)}`, onclick: () => seek(b.start + w.t) }));
    });
  }
  const D = dissolveOf();
  // the b-roll: each stack-up held behind several A-roll shots
  ((edl && edl.broll) || []).forEach((b, k) => {
    const pics = b.frames && b.frames.length ? b.frames.map(f => f.thumb || f.view) : b.srcs;
    bv.append(el('div', { class: 'blk broll' + (b.id === brollSel ? ' sel' : ''), 'data-id': b.id, style: `left:${X(b.start)}px;width:${Math.max(2, X(b.start + b.dur + (k < edl.broll.length - 1 ? D : 0)) - X(b.start) - 1)}px;${panelsBg(pics, triLayout(b))}`,
                          title: `B-roll ${k + 1}: ${b.caption || ''}\n${(b.srcs || []).map(p => p.split('/').pop()).join('\n')}\n${tc(b.start)} · ${b.dur.toFixed(1)} s`,
                          onclick: () => { brollSel = b.id; seek(b.start + 0.01); renderTimeline(); } }, el('span', { text: b.caption || 'b-roll' })));
  });
  events.forEach((e, i) => {
    // shots alternate between V1 and V2, each running on through its dissolve into the next: the overlaps are the cross-fades
    const end = e.start + spanOf(e), lane = i % 2 ? v2 : v1;
    const pics = e.frames && e.frames.length ? e.frames.map(f => f.thumb || f.view) : [thumbOf(e)].filter(Boolean);
    const bg = panelsBg(pics, e.kind === 'xfade' ? 'side' : triLayout(e));
    const blk = el('div', { class: `blk shot ${e.kind}${e.id === selId ? ' sel' : ''}${e.pinned ? ' pinned' : ''}${e.hold ? ' held' : ''}`,
                            style: `left:${X(e.start)}px;width:${Math.max(2, X(end) - X(e.start) - 1)}px;${bg}`,
                            title: `${i + 1}. ${label(e)}\n${e.move} · ${e.dur.toFixed(2)} s${e.cue != null ? ' · cut on “' + (beatOf(e).words[e.cue] || {}).w + '”' : ''}`,
                            draggable: e.kind !== 'card', 'data-id': e.id });
    if (i) blk.append(el('div', { class: 'dz', style: `width:${D * pps}px`, title: 'dissolving in from the shot before' }));
    if (i < events.length - 1) blk.append(el('div', { class: 'dzout', style: `width:${D * pps}px`, title: 'dissolving out into the next shot' }));
    if (i) {        // the dissolve, animated: the shot before fading into this one; click for the A/B viewer
      const pa = events[i - 1], ta = pa.frames && pa.frames.length ? pa.frames[pa.frames.length - 1].thumb : thumbOf(pa);
      cues.append(el('div', { class: 'xf' + (abOn && $('#ab').dataset.key === pa.id + '>' + e.id ? ' on' : ''),
                              style: `left:${X(e.start)}px;width:${D * pps}px;--xd:${Math.max(1, D)}s`,
                              title: `Dissolve ${i} → ${i + 1} (${D} s): click to see A and B`,
                              onclick: () => { play(false); abOn = true; store.set('ab', true); $('#abBtn').classList.toggle('on', true); seek(e.start + D / 2); renderTimeline(); } },
        ta ? el('img', { src: thumbUrl(ta), alt: '', loading: 'lazy' }) : null,
        thumbOf(e) ? el('img', { class: 'b', src: thumbUrl(thumbOf(e)), alt: '', loading: 'lazy' }) : null));
    }
    // the titles layer: a card's title, a picture's caption
    tt.append(el('div', { class: 'blk title' + (e.kind === 'card' ? ' card' : ''), style: `left:${X(e.start)}px;width:${Math.max(2, e.dur * pps - 1)}px`,
                          text: e.kind === 'card' ? e.title : e.caption || '', title: e.kind === 'card' ? `Title: ${e.title}` : `Caption: ${e.caption || ''}`,
                          onclick: () => { select(e.id); tab = 'picture'; store.set('tab', 'picture'); renderInspector(); seek(e.start + 0.01); } }));
    blk.append(el('span', { class: 'num', text: i + 1 }));
    if (e.named && e.named.length) blk.append(el('span', { class: 'star', text: '★',
      title: 'The script names this picture: ' + [...new Set(e.named.map(k => (beatOf(e).words[k] || {}).w))].join(', ') }));
    if (e.dur * pps > 40) blk.append(el('span', { class: 'k', text: e.kind === 'pic' ? e.move : e.kind }));
    const grip = el('div', { class: 'grip', title: 'Drag to hold this shot longer or shorter' });
    grip.style.right = (i < events.length - 1 ? D * pps : 0) + 'px';      // at the cut, before the dissolve
    blk.append(grip);
    blk.addEventListener('click', ev => { if (ev.target !== grip) { select(e.id); seek(e.start + 0.01); } });
    grip.addEventListener('pointerdown', ev => holdDrag(ev, e));
    if (e.kind !== 'card') dragSource(blk, e);
    dropTarget(blk, e);
    lane.append(blk);
    if (e.cue != null && e.kind !== 'card') cues.append(el('div', { class: 'cueline', style: `left:${X(e.start)}px` }));
  });
  draw(now());
  paintRenderState();
}
// a block's thumbnail: its pictures laid out as the shot lays them out
function panelsBg(pics, lay) {
  const n = pics.length;
  if (n < 2) return `background-image:url("${pics[0] ? url(pics[0]) : ''}")`;
  const at = k => lay === 'grid' ? ['50% 50%', `${k % 2 * 100}% ${k >> 1 ? 100 : 0}%`]
    : lay === 'half' ? (k ? ['50% 50%', `100% ${k === 1 ? 0 : 100}%`] : ['50% 100%', '0 0'])
    : lay === 'stack' ? [`100% ${100 / n}%`, `0 ${k * 100 / (n - 1)}%`] : [`${100 / n}% 100%`, `${k * 100 / (n - 1)}% 0`];
  const ps = pics.map((_, k) => at(k));
  return `background-image:${pics.map(p => `url("${url(p)}")`).join(',')};background-size:${ps.map(a => a[0]).join(',')};` +
    `background-position:${ps.map(a => a[1]).join(',')};background-repeat:no-repeat`;
}
function holdDrag(ev, e) {
  ev.stopPropagation(); ev.preventDefault();
  const x0 = ev.clientX, d0 = e.dur;
  const move = m => { e.dur = Math.max(1, Math.round((d0 + (m.clientX - x0) / pps) * FPS) / FPS); retime(); renderTimeline(); };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up);
    shotEdit(e.id).hold = e.dur; e.hold = e.dur; setDirty(); renderInspector(); };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}
let dragId = null;
function dragSource(node, e) {
  node.addEventListener('dragstart', ev => { dragId = e.id; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', e.id); });
  node.addEventListener('dragend', () => { dragId = null; document.querySelectorAll('.dropbefore,.dropafter,.over').forEach(n => n.classList.remove('dropbefore', 'dropafter', 'over')); });
}
// drop on a shot's left or right edge: in before or after it; on its middle: the two swap places (and chapters).
// Drop on a title card: the first picture of that chapter.
function dropTarget(node, e) {
  const zone = ev => {
    if (e.kind === 'card') return 'into';
    const r = node.getBoundingClientRect(), list = node.classList.contains('item');
    const f = list ? (ev.clientY - r.top) / r.height : (ev.clientX - r.left) / r.width;
    return f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'swap';
  };
  const clear = () => node.classList.remove('dropbefore', 'dropafter', 'dropswap', 'over');
  node.addEventListener('dragover', ev => {
    const d = events.find(x => x.id === dragId);
    if (!d || d.id === e.id) return;
    ev.preventDefault();
    const z = zone(ev); clear();
    node.classList.add('over', z === 'swap' ? 'dropswap' : z === 'after' ? 'dropafter' : 'dropbefore');
  });
  node.addEventListener('dragleave', clear);
  node.addEventListener('drop', ev => { ev.preventDefault(); const z = zone(ev); clear(); moveShot(dragId, e.id, z); });
}
// your order: the shots move, their chapters keep that order from now on (edits.order); a shot moved to another chapter
// is filed there (edits.shots[id].beat) and loses its cue word, which belonged to the other chapter's script
function moveShot(id, targetId, how) {
  const m = events.find(e => e.id === id), t = events.find(e => e.id === targetId);
  if (!m || !t || m === t) return;
  const was = new Set([m.beat, t.beat]);
  if (how === 'swap') {
    const a = idx(m.id), b = idx(t.id);
    [events[a], events[b]] = [t, m];
    if (m.beat !== t.beat) { const bm = m.beat; refile(m, t.beat); refile(t, bm); }
  } else {
    events.splice(idx(m.id), 1);
    let to = idx(t.id);
    if (how === 'into') { while (events[to + 1] && events[to + 1].beat === t.beat && events[to + 1].kind === 'card') to++; to++; }
    else if (how === 'after') to++;
    events.splice(to, 0, m);
    if (m.beat !== t.beat) refile(m, t.beat);
  }
  was.forEach(n => pinBeat(n, true));
  retime(); setDirty(); renderAll();
}
function refile(e, n) {
  e.beat = n; e.cue = null;
  const se = shotEdit(e.id); se.beat = edl.beats[n - 1].title; se.cue = -1;
}
function pinBeat(n, quiet) {
  const b = edl.beats[n - 1];
  edits.order[b.title] = events.filter(e => e.beat === n && e.kind !== 'card').map(e => e.id);
  events.forEach(e => { if (e.beat === n) e.pinned = true; });
  if (!quiet) { retime(); setDirty(); renderAll(); }
}

// ------------------------------------------------------------------ the script
let scriptBeat = null, scriptEditing = false;
function renderScript(n) {
  const box = $('#script'); box.innerHTML = '';
  if (!edl) return;
  const b = edl.beats[(n || 1) - 1]; scriptBeat = b.n;
  const text = (edits.beats[b.title] && edits.beats[b.title].text) || b.text;
  const s = sel();
  box.append(el('h3', {}, el('span', { text: `${b.n}. ${b.title}` }),
    el('button', { text: scriptEditing ? 'Done' : 'Edit text', onclick: () => { scriptEditing = !scriptEditing; renderScript(b.n); } })));
  if (scriptEditing) {
    const ta = el('textarea', { 'aria-label': 'Voice-over' }); ta.value = text;
    ta.addEventListener('input', () => { edits.beats[b.title] = { text: ta.value }; setDirty(); });
    box.append(ta, el('p', { class: 'hint', text: 'Notes in [square brackets] are not read aloud. A changed script is voiced again and its cues found again on Re-plan.' }));
    return;
  }
  const cueAt = {};
  events.filter(e => e.beat === b.n && e.cue != null).forEach(e => { cueAt[e.cue] = (cueAt[e.cue] || []).concat(idx(e.id) + 1); });
  // the spoken words are the ones the plan timed; notes in brackets show greyed between them
  const words = el('div', { id: 'words' });
  let k = 0;
  for (const part of text.split(/(\[[^\]]*\])/)) {
    if (part.startsWith('[')) { words.append(el('span', { class: 'note', text: part }), ' '); continue; }
    for (const tok of part.split(/(\s+)/)) {
      if (!tok.trim()) { if (tok) words.append(' '); continue; }
      if (!/[A-Za-z0-9]/.test(tok)) { words.append(tok); continue; }
      const i = k++;
      const w = el('span', { class: 'w' + (cueAt[i] ? ' cue' : ''), 'data-i': i, text: tok,
        title: s && s.beat === b.n ? `Cut shot ${idx(s.id) + 1} on this word` : 'Play from here',
        onclick: () => {
          const s = sel();
          if (s && s.beat === b.n && s.kind !== 'card') { setCue(s, i); }
          else if (b.words[i]) seek(b.start + b.words[i].t);
        } });
      if (cueAt[i]) w.append(el('sup', { text: cueAt[i].join(',') }));
      words.append(w);
    }
  }
  box.append(words);
  box.append(el('p', { class: 'hint', text: s && s.beat === b.n && s.kind !== 'card'
    ? `Click a word to cut shot ${idx(s.id) + 1} on it. Underlined words are where shots cut (the shot numbers are beside them).`
    : 'Underlined words are where shots cut in. Select a shot, then click a word to cut it there.' }));
}
function setCue(s, i) {
  shotEdit(s.id).cue = i; s.cue = i; setDirty();
  status(`Shot ${idx(s.id) + 1} will cut on “${(beatOf(s).words[i] || {}).w}”. Re-plan to retime.`, true);
  renderScript(s.beat); renderTimeline(); renderInspector();
}

// ------------------------------------------------------------------ the inspector
function select(id) {
  if (id !== selId) stopRun();         // a running transition belongs to the shot it was started on
  selId = id; selKey = 0; if (tab === 'beat') tab = store.get('tab', 'move'); renderTimeline(); renderInspector();
  const s = sel(); if (!s) return;
  renderScript(s.beat);
  const sc = $('#tlscroll'); if (X(s.start) < sc.scrollLeft + 50 || X(s.start + s.dur) > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = X(s.start) - 150;
}
// the shot's properties in tabs: Picture, Move, Timing; and the chapter's shots
function renderInspector() {
  syncUrl();
  const r = $('#right'); r.innerHTML = '';
  if (!edl) return;
  const s = sel();
  const n = s ? s.beat : scriptBeat || 1;
  const tabBtn = (k, label) => el('button', { class: tab === k ? 'on' : '', text: label, onclick: () => { tab = k; if (k !== 'beat') store.set('tab', k); renderInspector(); } });
  if (!s && tab !== 'beat') tab = 'beat';
  r.append(el('div', { class: 'tabs' }, ...(s ? [tabBtn('picture', 'Picture'), tabBtn('move', 'Move'), tabBtn('timing', 'Timing')] : []),
    tabBtn('beat', `Chapter ${n}`)));
  if (tab === 'beat' || !s) return renderBeatList(r, n);
  const i = idx(s.id), b = beatOf(s);
  r.append(el('h2', {}, el('span', { text: `Shot ${i + 1} · ${s.kind === 'pic' ? s.move : s.kind}`, title: s.id }),
    el('button', { text: '◀', title: tab === 'move' ? 'Previous keyframe (then the shot before)' : 'Previous shot (←)', onclick: () => tab === 'move' ? stepKey(-1) : step(-1) }),
    el('button', { text: '▶', title: tab === 'move' ? 'Next keyframe (then the next shot)' : 'Next shot (→)', onclick: () => tab === 'move' ? stepKey(1) : step(1) })));
  const row = (lab, input) => el('div', { class: 'row' }, el('label', { text: lab }), input);
  const inp = (val, on, attrs = {}) => { const x = el('input', Object.assign({ value: val ?? '' }, attrs)); x.addEventListener('change', () => on(x.value)); return x; };
  const body = el('div', { class: 'tabbody' });
  r.append(body);
  if (tab === 'picture') {
    if (s.kind === 'card') {
      const cardText = (k, lab, hint) => body.append(row(lab, inp(s[k], v => { shotEdit(s.id)[k] = v; s[k] = v; setDirty(); shownId = null; draw(now()); renderTimeline(); },
                                                              { placeholder: hint })));
      cardText('title', 'Title', 'the title on the card');
      cardText('top', 'Above', 'the small line above it');
      cardText('sub', 'Below', 'the line under it');
      body.append(row('Picture', inp(s.under || '', v => { shotEdit(s.id).under = v.trim(); setDirty(); status('Re-plan to lay the title over the new picture', true); }, { placeholder: 'archive path of the picture under the title' })));
      body.append(row('', el('button', { text: 'Choose picture…', onclick: () => browse(p => { shotEdit(s.id).under = p; setDirty(); status('Re-plan to lay the title over the new picture', true); renderInspector(); }, s.under) })));
      body.append(suggestBox(s, p => { shotEdit(s.id).under = p; s.under = p; setDirty(); status('Re-plan to lay the title over the new picture', true); renderInspector(); }, s.under));
      body.append(row('Turn', turnSelect(s)));
      body.append(el('p', { class: 'hint', text: 'Turn stands the picture a quarter turn at a time. To tilt it by any angle, or turn it slowly, use Rotate on the Move tab.' }));
    } else {
      body.append(row('Caption', inp(s.caption, v => { shotEdit(s.id).caption = v; s.caption = v; setDirty(); shownId = null; draw(now()); })));
      if (s.kind === 'pic') {
        body.append(row('Picture', inp(s.src, v => { shotEdit(s.id).src = v.trim(); setDirty(); status('Re-plan to fit the new picture', true); })));
        body.append(row('', el('div', {}, el('button', { text: 'Swap picture…', onclick: () => browse(p => { shotEdit(s.id).src = p; setDirty(); status('Re-plan to fit the new picture', true); }, s.src) }),
          ' ', el('a', { href: url(s.src), target: '_blank', text: 'open' }))));
        body.append(row('Turn', turnSelect(s)));
        body.append(suggestBox(s, p => { shotEdit(s.id).src = p; s.src = p; setDirty(); status(`Shot ${i + 1} will show ${p.split('/').pop()}: Re-plan to fit it`, true); renderInspector(); }, s.src));
        body.append(row('', el('button', { text: '+ Make it a two-up…', title: 'Add a second picture: the two share the frame', onclick: () => browse(p => setPanels(s, [s.src, p])) })));
        if (s.traceable || s.lift) {
          const fx = el('select', { 'aria-label': 'Effect' }, ...[['', 'Automatic'], ['lift', 'Schematic overlay: the traced drawing lifts off the scan'], ['none', 'None: the camera move only']]
            .map(([v, n]) => el('option', { value: v, text: n, selected: (s.effect || '') === v })));
          fx.addEventListener('change', () => { if (fx.value) shotEdit(s.id).effect = fx.value; else delete shotEdit(s.id).effect; s.effect = fx.value || undefined;
            setDirty(); status('Re-plan to apply the effect', true); });
          body.append(row('Effect', fx));
        }
      } else if (s.kind === 'triple') {
        const lay = el('select', { 'aria-label': 'Layout' }, ...[['', `Automatic (${triLayout({ ...s, layout: '' })})`], ['side', 'Side by side'], ['stack', 'Top and bottom'],
                                                                ['half', 'One on the left half, two stacked right'], ['grid', 'Grid, two by two']]
          .map(([v, n]) => el('option', { value: v, text: n, selected: (s.layout || '') === v })));
        lay.addEventListener('change', () => { s.layout = lay.value || undefined; if (lay.value) shotEdit(s.id).layout = lay.value; else delete shotEdit(s.id).layout;
          setDirty(); shownId = null; draw(now()); renderTimeline(); });
        body.append(row('Layout', lay));
        s.srcs.forEach((p, k) => body.append(row(`Panel ${k + 1}`, el('div', { class: 'panel' },
          el('img', { src: thumbUrl((frameFor(p) || {}).thumb || p), alt: '' }), el('span', { text: p.split('/').pop(), title: p }),
          el('button', { text: 'Swap…', onclick: () => browse(q => { const l = s.srcs.slice(); l[k] = q; setPanels(s, l); }, p) }),
          el('button', { class: 'x', text: '×', title: s.srcs.length > 2 ? 'Remove this panel' : 'Remove this panel: the other one fills the frame',
            onclick: () => setPanels(s, s.srcs.filter((_, q) => q !== k)) })))));
        if (s.srcs.length < 4) body.append(row('', el('button', { text: '+ Add a panel…', onclick: () => browse(q => setPanels(s, [...s.srcs, q])) })));
      } else (s.srcs || []).forEach(p => body.append(row('', el('a', { href: url(p), target: '_blank', class: 'hint', text: p.split('/').pop() }))));
      if (s.named && s.named.length) body.append(el('p', { class: 'hint', text: '★ The script names it: ' + [...new Set(s.named.map(k => (b.words[k] || {}).w))].join(', ') }));
    }
  } else if (tab === 'timing') {
    const cueW = s.cue != null ? (b.words[s.cue] || {}).w : null;
    body.append(row('Length', el('div', {},
      inp(s.dur.toFixed(2), v => { const d = Math.max(1, +v || s.dur); s.dur = d; s.hold = d; shotEdit(s.id).hold = d; retime(); setDirty(); renderTimeline(); }, { type: 'number', step: '0.1', min: '1', style: 'width:80px' }),
      ' s ', s.hold ? el('button', { text: 'auto', title: 'Let the plan time it again', onclick: () => { delete shotEdit(s.id).hold; s.hold = null; setDirty(); status('Re-plan to retime', true); renderInspector(); } }) : el('span', { class: 'hint', text: '(timed by the plan)' }))));
    body.append(row('Starts at', el('span', { text: tc(s.start) })));
    if (s.kind !== 'card') body.append(row('Cut on', el('div', {},
      el('b', { text: cueW ? `“${cueW}”` : '—' }), ' ',
      el('button', { text: 'none', title: 'Not cued to a word', onclick: () => { shotEdit(s.id).cue = -1; s.cue = null; setDirty(); renderAll(); } }), ' ',
      el('button', { text: 'auto', title: 'Find the word that names it', onclick: () => { delete shotEdit(s.id).cue; setDirty(); status('Re-plan to find the cue again', true); } }),
      el('div', { class: 'hint', text: 'Click a word in the script to cut there.' }))));
    body.append(el('p', { class: 'hint', text: `It dissolves into the next shot over ${dissolveOf()} s; drag its right edge on the timeline to hold it longer.` }));
  } else {
    if (s.kind === 'pic' || s.kind === 'card') {
      body.append(movePalette(s));
      if (s.lift) body.append(el('p', { class: 'hint', text: 'Schematic overlay: the scan dims and the traced drawing lifts off it, with its shadow. Its move is fixed; set Effect to None (Picture tab) to give it a camera move instead.' }));
      if (s.keys.length) { body.append(keyStage(s), moveTiming(s), keyTable(s));
        body.append(el('p', { class: 'hint', text: 'Each box is the camera at a keyframe: drag it to move, scroll on it to zoom. u, v: where the camera centres (0–1 across, down the picture); zoom: 0 the whole picture, 1 filling the screen, above 1 into detail, below 0 out past its edge. Handles: drag a box to move the camera, a corner to zoom, the round handle above it to turn (Shift: 15° steps). The dashed box is the camera at the playhead. turn°: the picture turning, in degrees (+ clockwise).' })); }
    } else body.append(el('p', { class: 'hint', text: s.kind === 'xfade' ? 'Cross-fade: the drawing, pushing in, dissolves into the module. Its move is fixed.' : 'Stack-up: two to four pictures sharing the frame, each with its own slow move.' }));
  }
  r.append(el('div', { class: 'actions' },
    el('button', { class: 'primary', text: '▶ Preview render', title: 'Render this shot with the ones before and after it, dissolves and voice, as it will cut together (P)', onclick: () => previewRender(s) }),
    el('button', { text: 'Remove', title: 'Remove from the show (Delete)', onclick: () => dropShot(s) }),
    edits.shots[s.id] && Object.keys(edits.shots[s.id]).length ? el('button', { text: 'Undo my edits', onclick: () => { delete edits.shots[s.id]; setDirty(); status('Re-plan to put the shot back as it was', true); renderInspector(); } }) : null));
}
// a shot's pictures: two or three share the frame (a two- or three-up); one is a single picture
function frameFor(p) {
  for (const e of events) {
    if (e.src === p && e.frame && e.kind === 'pic') return e.frame;
    const k = (e.srcs || []).indexOf(p); if (k >= 0 && e.frames && e.frames[k]) return e.frames[k];
  }
  return { view: p, thumb: p, pic: [0.03, 0.03, 0.94, 0.94], ink: [0.03, 0.03, 0.94, 0.94] };
}
function setPanels(s, list) {
  list = list.slice(0, 4);
  const add = edits.add.find(a => a.src === s.id || (a.srcs && 'triple:' + a.srcs.join(' | ') === s.id));
  if (add) { delete add.src; add.srcs = list; } else shotEdit(s.id).srcs = list;
  s.srcs = list; s.src = list[0];
  if (list.length > 1) { s.kind = 'triple'; s.frames = list.map(frameFor); s.keys = []; }
  else { s.kind = 'pic'; s.frame = frameFor(list[0]); s.keys = s.keys && s.keys.length ? s.keys : edl.moves.push.map(k => k.slice()); }
  setDirty(); status(list.length > 1 ? `A ${['', '', 'two', 'three', 'four'][list.length]}-up: Re-plan to fit its panels` : 'One picture again: Re-plan to fit it', true);
  shownId = null; renderAll(); draw(now());
}
function addMulti(n, count) {
  const b = edl.beats[n - 1], picked = [];
  const next = () => browse(p => {
    picked.push(p);
    if (picked.length < count) return setTimeout(next, 50);
    const id = 'triple:' + picked.join(' | ');
    edits.add.push({ beat: b.title, srcs: picked });
    const last = events.reduce((a, e, i) => e.beat === n && e.kind !== 'card' ? i : a, events.findIndex(e => e.beat === n));
    const ev = { id, beat: n, kind: 'triple', srcs: picked, src: picked[0], frames: picked.map(frameFor), keys: [], move: 'triple', dur: 5.5, cue: null,
                 caption: [...new Set(picked.map(q => q.split('/').slice(-2, -1)[0]))].join(' · ') };
    events.splice(last + 1, 0, ev);
    retime(); setDirty(); select(ev.id); status(`Added a ${count === 2 ? 'two' : 'three'}-up. Re-plan to fit it.`, true);
  });
  next();
}
// a quarter turn of the shot's picture (the picture under a title card, for a card)
function turnSelect(s) {
  const turn = el('select', { 'aria-label': 'Turn the picture' }, ...[[0, 'As filed'], [90, '90° left'], [180, 'Upside down (180°)'], [270, '90° right']]
    .map(([v, n]) => el('option', { value: v, text: n, selected: (s.turn || 0) === v })));
  turn.addEventListener('change', () => { const v = +turn.value; s.turn = v || undefined; if (v) shotEdit(s.id).turn = v; else delete shotEdit(s.id).turn;
    setDirty(); status('Re-plan to stand the picture the new way up', true); });
  return turn;
}
// on the Move tab: through the shot's keyframes in order, then on into the next shot's first (or the last shot's last)
function stepKey(d) {
  const s = sel(); if (!s) return step(d);
  const n = (s.keys || []).length;
  if (n && selKey + d >= 0 && selKey + d < n) { selKey += d; follow(s.id, selKey); renderInspector(); return; }
  for (let i = idx(s.id) + d; events[i]; i += d) {
    const e = events[i];
    if (e.keys && e.keys.length) { select(e.id); selKey = d > 0 ? 0 : e.keys.length - 1; follow(e.id, selKey); renderInspector(); return; }
  }
}
function step(d) { const i = idx(selId) + d; if (events[i]) { select(events[i].id); seek(events[i].start + 0.01); } }
function setKeys(s, keys) {
  keys.sort((a, b) => a[0] - b[0]);
  s.keys = keys; shotEdit(s.id).keys = keys.map(k => k.map(v => Math.round(v * 1000) / 1000)); setDirty();
  shownId = null; renderInspector(); draw(now());
}
// the moves to start from, each drawn as its path: where the camera starts (dashed), where it ends (solid), the way between
// each keyframe's colour, the same wherever it shows: its box on the picture, its diamond on the timing strip, its row
const KCOL = ['#4fc3f7', '#ffd54f', '#81c784', '#f06292', '#ba68c8', '#ff8a65'];
const kcol = j => KCOL[j % KCOL.length];
function movePalette(s) {
  const edited = !!(edits.shots[s.id] && edits.shots[s.id].keys);
  const box = el('div', { class: 'mpal' });
  const sketch = keys => {
    const fr = keys.map(k => { const z = Math.max(0.55, 1 + (k[3] || 0) * 0.55), w = 160 / z, h = 90 / z;
      return { x: Math.max(-20, Math.min(180 - w, k[1] * 160 - w / 2)), y: Math.max(-12, Math.min(102 - h, k[2] * 90 - h / 2)), w, h, cx: k[1] * 160, cy: k[2] * 90 }; });
    const a = fr[0], b = fr[fr.length - 1];
    return `<svg viewBox="-22 -14 204 118" aria-hidden="true"><rect x="0" y="0" width="160" height="90" class="pic"/>` +
      fr.slice(1, -1).map(f => `<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" class="mid"/>`).join('') +
      `<rect x="${a.x}" y="${a.y}" width="${a.w}" height="${a.h}" class="a"/><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" class="b"/>` +
      `<polyline points="${fr.map(f => f.cx + ',' + f.cy).join(' ')}" class="path"/><circle cx="${b.cx}" cy="${b.cy}" r="5" class="end"/></svg>`;
  };
  for (const [name, keys] of Object.entries(edl.moves)) {
    if (name === 'push_on' || (name === 'card' && s.kind !== 'card')) continue;
    const b = el('button', { class: 'mv' + (!edited && s.move === name ? ' on' : ''), title: `${name}: start the shot from this move (its keyframes, which you can then drag)`,
                             onclick: () => { s.move = name; setKeys(s, keys.map(k => k.slice())); } });
    b.innerHTML = sketch(keys);
    b.append(el('span', { text: name.replace(/_/g, ' ') }));
    box.append(b);
  }
  // folded away until you want another move (it stays open once opened, until you close it)
  const open = store.get('mpal', false);
  box.hidden = !open;
  const tog = el('button', { text: open ? 'Close moves' : 'Change move…', onclick: () => { const o = box.hidden; store.set('mpal', o); box.hidden = !o; tog.textContent = o ? 'Close moves' : 'Change move…'; } });
  return el('div', {}, el('div', { class: 'mphead' }, el('span', { class: 'hint', text: `Move: ${s.move.replace(/_/g, ' ')}${edited ? ', edited' : ''}` }), tog), box);
}
function keyStage(s) {
  const f = s.frame || { view: s.src, pic: [0.03, 0.03, 0.94, 0.94] }, box = boxOf(s);
  const wrap = el('div', { class: 'mini' });
  const z0 = viewAt(s.keys, 0, box), zm = z0.zmin, lo = z0.lo;
  const inner = el('div', { style: `position:absolute;inset:0;transform:scale(${zm});transform-origin:50% 50%` });
  wrap.append(inner);
  if (s.kind === 'card') inner.append(el('img', { src: url(f.view), alt: '', style: 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:brightness(.6)' }));
  else {
    inner.append(el('img', { src: url(f.view), alt: '', style: 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:blur(8px) brightness(.4)' }));
    const [x, y, w, h] = f.pic;
    inner.append(el('img', { src: url(f.view), alt: '', style: `position:absolute;left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%` }));
  }
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `${lo * 1600} ${lo * 900} ${1600 / zm} ${900 / zm}`); svg.setAttribute('preserveAspectRatio', 'none');
  const colours = KCOL;
  // each keyframe: its camera box with handles. Drag the box to move the camera, a corner to zoom (the box's size),
  // the round handle above it to turn (Shift: 15° steps). The box is what the camera sees: it leans the other way to the turn.
  const per = (() => { const zf = Math.min(ZMAX, Math.max(1 / box[2], 1 / box[3])); return zf > 1 ? zf - 1 : 0.35; })();
  const toCanvas = (R, m) => [lo + (m.clientX - R.left) / R.width / zm, lo + (m.clientY - R.top) / R.height / zm];
  const DIAG = Math.hypot(1600, 900);
  const paints = [];      // each box's painter: run again when the picture changes size, so the handles keep their screen size
  new ResizeObserver(() => paints.forEach(p => p())).observe(wrap);
  const mk = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [a, b] of Object.entries(attrs)) e.setAttribute(a, b); return e; };
  s.keys.forEach((k, j) => {
    // only the selected keyframe is live: the others are grey outlines, and a click on one selects it
    const live = j === selKey;
    const g = mk('g', { class: 'kbox' + (live ? ' on' : ' off') });
    svg.append(g);
    const colour = colours[j % colours.length];
    const paint = () => {
      const v = viewAt(s.keys, k[0] + 1e-9, box);
      const cx = (v.x + v.w / 2) * 1600, cy = (v.y + v.w / 2) * 900, W = v.w * 1600, H = v.w * 900;
      g.innerHTML = '';
      g.setAttribute('transform', `rotate(${-(k[4] || 0)} ${cx} ${cy})`);
      const hs = 8 / zm * (1600 / (svg.clientWidth || 400));      // a handle's size, about 16 screen pixels whatever the picture's size
      const rc = mk('rect', { x: cx - W / 2, y: cy - H / 2, width: W, height: H, stroke: colour, fill: colour, class: 'body', 'stroke-width': j === selKey ? 4 : 2 });
      const tx = mk('text', { x: cx - W / 2 + 8, y: cy - H / 2 + 20 }); tx.textContent = `${j + 1} · ${(k[0] * spanOf(s)).toFixed(1)}s${k[4] ? ' · ' + (+k[4]).toFixed(1) + '°' : ''}`;
      if (!live) { rc.setAttribute('stroke-dasharray', '10 8'); rc.setAttribute('title', `Keyframe ${j + 1}: click to edit it`); g.append(rc, tx); return { cx, cy }; }
      const stem = mk('line', { x1: cx, y1: cy - H / 2, x2: cx, y2: cy - H / 2 - hs * 2.2, stroke: colour, class: 'stem' });
      const grab = mk('circle', { cx, cy: cy - H / 2 - hs * 2.2, r: hs, fill: 'transparent', class: 'hit', 'data-h': 'rot', style: 'cursor:grab' });
      const knob = mk('circle', { cx, cy: cy - H / 2 - hs * 2.2, r: hs * 0.6, fill: colour, class: 'rot', 'data-h': 'rot', 'pointer-events': 'none' });
      g.append(rc, tx, stem, grab, knob);
      // eight handles, as on a crop: the corners and the middle of each edge. Each is a ball with a wider ring that catches the
      // mouse; any of them sizes the box (so the zoom), which keeps the screen's shape
      [[-1, -1, 'size'], [0, -1, 'sy'], [1, -1, 'size'], [1, 0, 'sx'], [1, 1, 'size'], [0, 1, 'sy'], [-1, 1, 'size'], [-1, 0, 'sx']].forEach(([a, b, h]) => {
        const cur = h === 'sx' ? 'ew' : h === 'sy' ? 'ns' : a * b < 0 ? 'nesw' : 'nwse';
        const at = { cx: cx + a * W / 2, cy: cy + b * H / 2, 'data-h': h, style: `cursor:${cur}-resize` };
        g.append(mk('circle', Object.assign({ r: hs, fill: 'transparent', class: 'hit' }, at)),
                 mk('circle', Object.assign({ r: hs * (h === 'size' ? 0.5 : 0.42), fill: colour, class: 'corner', 'pointer-events': 'none' }, at)));
      });
      return { cx, cy };
    };
    paint(); paints.push(paint);
    g.addEventListener('pointerdown', ev => {
      ev.preventDefault(); ev.stopPropagation();
      if (!live) { selKey = j; follow(s.id, j); renderInspector(); return; }
      follow(s.id, j);
      const R = svg.getBoundingClientRect(), k0 = k.slice(), what = ev.target.dataset.h || 'move';
      const [px0, py0] = toCanvas(R, ev);
      const mv = m => {
        const [px, py] = toCanvas(R, m);
        const v = viewAt(s.keys, k[0] + 1e-9, box), cx = v.x + v.w / 2, cy = v.y + v.w / 2;
        if (what === 'move') {
          k[1] = +(k0[1] + (px - px0) / box[2]).toFixed(3); k[2] = +(k0[2] + (py - py0) / box[3]).toFixed(3);
        } else if (what === 'size' || what === 'sx' || what === 'sy') {   // a handle's distance from the middle sets the box's size, so its zoom
          const w = what === 'sx' ? 2 * Math.abs(px - cx) : what === 'sy' ? 2 * Math.abs(py - cy) : 2 * Math.hypot((px - cx) * 1600, (py - cy) * 900) / DIAG;
          const z = Math.max(ZMIN, Math.min(ZMAX, 1 / Math.max(1e-3, w)));
          k[3] = +((z - 1) / per).toFixed(3);
        } else {                             // the handle's angle around the middle: the turn (the box leans against it)
          let a = Math.atan2((px - cx) * 1600, -(py - cy) * 900) * 180 / Math.PI;
          if (m.shiftKey) a = Math.round(a / 15) * 15;
          k[4] = +(-a).toFixed(1);
        }
        paint(); draw(now()); showInput(null, j);
      };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); setKeys(s, s.keys); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });
    // the wheel on a handle: the knob turns (0.5° a notch, Shift 5°), a corner or the box zooms
    g.addEventListener('wheel', ev => {
      if (!live) return;
      ev.preventDefault(); follow(s.id, j);
      const d = -Math.sign(ev.deltaY);
      if (ev.target.dataset.h === 'rot') k[4] = +((k[4] || 0) - d * (ev.shiftKey ? 5 : 0.5)).toFixed(1);
      else k[3] = +Math.max(-2, Math.min(3, k[3] + d * (ev.shiftKey ? 0.2 : 0.05))).toFixed(3);
      clearTimeout(g._t); g._t = setTimeout(() => setKeys(s, s.keys), 400);
      paint(); draw(now()); showInput(ev, j, ev.target.dataset.h || 'move');
    }, { passive: false });
    // hovering a handle: it pulses, and a box to type its value appears beside it
    if (live) g.addEventListener('pointerover', ev => showInput(ev, j, ev.target.dataset.h || 'move'));
    g.addEventListener('pointerout', () => hideInput());
  });
  // in one place under the picture: the keyframe's values, to read and type. The box under the mouse, else the selected one.
  const pop = el('div', { class: 'hin' });
  let popFor = null, popT = null;
  const hideInput = () => { clearTimeout(popT); popT = setTimeout(() => { if (!pop.contains(document.activeElement)) showInput(null, Math.min(selKey, s.keys.length - 1)); }, 400); };
  function showInput(ev, j) {
    clearTimeout(popT);
    const k = s.keys[j]; if (!k) return;
    const vals = [k[1], k[2], k[3], k[4] || 0];
    if (popFor !== j) {
      popFor = j; pop.innerHTML = '';
      pop.append(el('b', { text: `Keyframe ${j + 1}`, style: `color:${colours[j % colours.length]}` }));
      [['u', 1, '0.01'], ['v', 2, '0.01'], ['zoom', 3, '0.05'], ['turn°', 4, '0.5']].forEach(([label, c, step]) => {
        const x = el('input', { type: 'number', step, value: vals[c - 1], 'aria-label': label });
        x.addEventListener('input', () => { if (x.value !== '' && !isNaN(+x.value)) { k[c] = +x.value; follow(s.id, j); draw(now()); } });
        x.addEventListener('change', () => setKeys(s, s.keys));
        x.addEventListener('keydown', e => { if (e.key === 'Enter') { x.blur(); setKeys(s, s.keys); } });
        pop.append(el('label', {}, label, x));
      });
    } else pop.querySelectorAll('input').forEach((x, q) => { if (document.activeElement !== x) x.value = vals[q]; });
  }
  showInput(null, Math.min(selKey, s.keys.length - 1));
  const nowR = document.createElementNS(NS, 'rect'); nowR.id = 'nowRect';
  nowR.setAttribute('stroke', '#fff'); nowR.setAttribute('stroke-dasharray', '8 6'); nowR.setAttribute('pointer-events', 'none');
  svg.append(nowR); wrap.append(svg);
  setTimeout(() => drawNowRect(now()));
  return el('div', {}, wrap, pop);
}
// when the move starts and stops in the shot, and how it speeds up: a strip of the shot with its keyframes on it
function moveTiming(s) {
  const L = spanOf(s);      // the shot and its dissolve into the next: what the keyframe times are fractions of
  const k0 = s.keys[0], kn = s.keys[s.keys.length - 1];
  const box = el('div', { class: 'timing' });
  const strip = el('div', { class: 'strip', title: 'The shot, start to end. Drag a keyframe to move it in time.' });
  strip.append(el('div', { class: 'band', style: `left:${k0[0] * 100}%;width:${(kn[0] - k0[0]) * 100}%` }));
  // the curve of the move between its first and last keyframe
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 30'); svg.setAttribute('preserveAspectRatio', 'none');
  const pts = []; for (let i = 0; i <= 60; i++) { const p = i / 60; let prog = 0;
    for (let j = 0; j < s.keys.length - 1; j++) { const a = s.keys[j][0], b = s.keys[j + 1][0];
      if (p >= b) prog = j + 1; else if (p > a) { prog = j + ease((p - a) / Math.max(1e-6, b - a), s.ease); break; } }
    pts.push(`${p * 100},${28 - 26 * prog / Math.max(1, s.keys.length - 1)}`); }
  const pl = document.createElementNS(NS, 'polyline'); pl.setAttribute('points', pts.join(' ')); svg.append(pl); strip.append(svg);
  s.keys.forEach((k, j) => {
    const d = el('div', { class: 'kf' + (j === selKey ? ' on' : ' off'), style: `left:${k[0] * 100}%;--kc:${kcol(j)}`,
                          title: `Keyframe ${j + 1} at ${(k[0] * L).toFixed(2)} s${j === selKey ? '' : ': click to edit it'}` }, String(j + 1));
    d.addEventListener('pointerdown', ev => {
      ev.preventDefault();
      if (j !== selKey) { selKey = j; follow(s.id, j); renderInspector(); return; }
      follow(s.id, j);
      const R = strip.getBoundingClientRect();
      const lo = j ? s.keys[j - 1][0] + 0.01 : 0, hi = j < s.keys.length - 1 ? s.keys[j + 1][0] - 0.01 : 1;
      const mv = m => { k[0] = +Math.min(hi, Math.max(lo, (m.clientX - R.left) / R.width)).toFixed(3); d.style.left = k[0] * 100 + '%'; follow(s.id, j); draw(now()); };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); setKeys(s, s.keys); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });
    strip.append(d);
  });
  strip.append(el('div', { id: 'timingNow', class: 'now' }));
  box.append(strip);
  // start and stop: the whole move squeezed or stretched between them, its keyframes keeping their spacing
  const span = (a, b) => {
    a = Math.min(Math.max(0, a), 1); b = Math.min(Math.max(a + 0.02, b), 1);
    const a0 = k0[0], b0 = kn[0], w = Math.max(1e-6, b0 - a0);
    s.keys.forEach((k, j) => { k[0] = s.keys.length === 1 ? a : +(a + (k[0] - a0) / w * (b - a)).toFixed(3); });
    setKeys(s, s.keys);
  };
  const num = (v, on, attrs = {}) => { const x = el('input', Object.assign({ type: 'number', value: v, style: 'width:72px' }, attrs)); x.addEventListener('change', () => on(+x.value)); return x; };
  const row = (lab, ...kids) => el('div', { class: 'row' }, el('label', { text: lab }), el('div', {}, ...kids));
  box.append(row('Starts', num(+(k0[0] * L).toFixed(2), v => span(v / L, kn[0]), { step: '0.1', min: '0', 'aria-label': 'Move starts, seconds into the shot' }), ' s  · stops ',
                 num(+(kn[0] * L).toFixed(2), v => span(k0[0], v / L), { step: '0.1', min: '0', 'aria-label': 'Move stops, seconds into the shot' }), ' s'));
  const cur = el('select', { 'aria-label': 'How the move speeds up' }, ...Object.entries(EASE_NAMES).map(([k, n]) => el('option', { value: k, text: n, selected: (s.ease || 'smooth') === k })));
  cur.addEventListener('change', () => { s.ease = cur.value === 'smooth' ? undefined : cur.value; shotEdit(s.id).ease = s.ease; if (!s.ease) delete shotEdit(s.id).ease; setDirty(); shownId = null; renderInspector(); draw(now()); });
  box.append(row('Rate', cur));
  if (s.keys.length > 1) {
    const secs = (kn[0] - k0[0]) * L, dz = kn[3] - k0[3];
    box.append(row('Zoom', num(k0[3], v => { k0[3] = v; setKeys(s, s.keys); }, { step: '0.05', 'aria-label': 'Zoom at the start' }), ' → ',
                   num(kn[3], v => { kn[3] = v; setKeys(s, s.keys); }, { step: '0.05', 'aria-label': 'Zoom at the end' })));
    box.append(row('Rotate', num(k0[4] || 0, v => { k0[4] = v; setKeys(s, s.keys); }, { step: '0.5', 'aria-label': 'Turn at the start, degrees' }), ' → ',
                   num(kn[4] || 0, v => { kn[4] = v; setKeys(s, s.keys); }, { step: '0.5', 'aria-label': 'Turn at the end, degrees' }), ' °'));
    box.append(el('p', { class: 'hint', text: `Holds ${(k0[0] * L).toFixed(1)} s, moves for ${secs.toFixed(1)} s` +
      (Math.abs(dz) > 1e-3 ? ` (zoom ${dz > 0 ? 'in' : 'out'} ${Math.abs(dz / Math.max(0.1, secs)).toFixed(2)} a second)` : '') +
      `, holds ${((1 - kn[0]) * L).toFixed(1)} s.` }));
  }
  return box;
}
function drawNowRect(t) {
  const s = sel(), r = document.getElementById('nowRect'); if (!s || !r || !s.keys.length) return;
  const p = Math.min(1, Math.max(0, (t - s.start) / spanOf(s))), v = viewAt(s.keys, p, boxOf(s), s.ease);
  const ph = document.getElementById('timingNow'); if (ph) ph.style.left = p * 100 + '%';
  for (const [a, b] of Object.entries({ x: v.x * 1600, y: v.y * 900, width: v.w * 1600, height: v.w * 900 })) r.setAttribute(a, b);
  r.setAttribute('transform', v.r ? `rotate(${-v.r} ${(v.x + v.w / 2) * 1600} ${(v.y + v.w / 2) * 900})` : '');
}
function keyTable(s) {
  const t = el('table', { class: 'keys' }, el('tr', {}, ...['#', 'at (s)', 'u', 'v', 'zoom', 'turn°', ''].map(h => el('th', { text: h }))));
  s.keys.forEach((k, j) => {
    const tr = el('tr', { class: j === selKey ? 'on' : 'off', title: j === selKey ? '' : `Keyframe ${j + 1}: click to edit it` },
      el('td', {}, el('span', { class: 'kn', text: j + 1, style: `--kc:${kcol(j)}` })));
    if (j !== selKey) tr.addEventListener('click', () => { selKey = j; follow(s.id, j); renderInspector(); });
    [0, 1, 2, 3, 4].forEach(c => {
      const x = el('input', { type: 'number', step: c === 0 ? '0.1' : c === 3 ? '0.05' : c === 4 ? '0.5' : '0.01',
                              value: c === 0 ? +(k[0] * spanOf(s)).toFixed(2) : k[c] || 0,
                              'aria-label': ['at, seconds into the shot', 'u', 'v', 'zoom', 'turn, degrees (+ is clockwise)'][c] });
      if (j !== selKey) { x.readOnly = true; x.tabIndex = -1; }
      x.addEventListener('change', () => { k[c] = c === 0 ? Math.min(1, Math.max(0, +x.value / spanOf(s))) : +x.value; follow(s.id, j); setKeys(s, s.keys); });
      tr.append(el('td', {}, x));
    });
    tr.append(el('td', {}, el('button', { class: 'x', text: '×', title: 'Delete keyframe', onclick: () => { if (s.keys.length > 1) { s.keys.splice(j, 1); selKey = 0; setKeys(s, s.keys); } } })));
    t.append(tr);
  });
  const add = el('button', { text: '+ Keyframe at the playhead', onclick: () => {
    const p = +Math.min(1, Math.max(0, (now() - s.start) / spanOf(s))).toFixed(3);
    if (s.keys.some(k => Math.abs(k[0] - p) < 0.01)) return;
    s.keys.push([p, ...[1, 2, 3, 4].map(i => +keyed(s.keys, i, p, s.ease).toFixed(3))]);
    selKey = s.keys.findIndex(k => k[0] === p); setKeys(s, s.keys);
  } });
  return el('div', {}, t, el('div', { style: 'margin-top:6px' }, add));
}
function renderBeatList(r, n) {
  const b = edl.beats[n - 1];
  r.append(el('h2', {}, el('span', { text: `${n}. ${b.title}` }),
    el('button', { text: '◀', title: 'Previous chapter', onclick: () => { if (n > 1) { scriptBeat = n - 1; renderScript(n - 1); renderInspector(); } } }),
    el('button', { text: '▶', title: 'Next chapter', onclick: () => { if (n < edl.beats.length) { scriptBeat = n + 1; renderScript(n + 1); renderInspector(); } } })));
  r.append(el('p', { class: 'hint', text: edits.order[b.title] ? 'In your order (drag to change it).' : 'In the order the voice names them. Drag to set your own order.' }));
  const list = el('div', { class: 'list' });
  events.filter(e => e.beat === n).forEach(e => {
    const i = idx(e.id);
    const it = el('div', { class: `item ${e.kind}${e.id === selId ? ' sel' : ''}`, draggable: e.kind !== 'card', 'data-id': e.id },
      el('span', { class: 'h', text: e.kind === 'card' ? '' : '⋮⋮' }),
      thumbOf(e) ? el('img', { src: thumbUrl(thumbOf(e)), alt: '', loading: 'lazy' }) : el('span', { class: 'ph' }),
      el('span', { class: 't' }, document.createTextNode(`${i + 1}. ${label(e)}`),
        el('small', { text: `${e.named && e.named.length ? '★ ' : ''}${e.kind === 'pic' ? e.move : e.kind} · ${e.dur.toFixed(1)} s${e.cue != null ? ' · on “' + (b.words[e.cue] || {}).w + '”' : ''}` })),
      e.kind === 'card' ? el('span') : el('button', { class: 'x', text: '×', title: 'Remove from the show', onclick: ev => { ev.stopPropagation(); dropShot(e); } }));
    it.addEventListener('click', () => { selId = e.id; seek(e.start + 0.01); renderTimeline(); renderScript(n); renderInspector(); });
    if (e.kind !== 'card') { dragSource(it, e); dropTarget(it, e); }
    list.append(it);
  });
  r.append(list);
  r.append(el('div', { style: 'margin-top:10px;display:flex;gap:6px;flex-wrap:wrap' },
    el('button', { text: '+ Add a picture…', onclick: () => browse(p => addPicture(n, p), lastFolder()) }),
    el('button', { text: '+ Two-up…', title: 'Two pictures sharing the frame: pick them one after the other', onclick: () => addMulti(n, 2) }),
    el('button', { text: '+ Three-up…', title: 'Three pictures sharing the frame: pick them one after the other', onclick: () => addMulti(n, 3) }),
    edits.order[b.title] ? el('button', { text: 'Back to the voice’s order', onclick: () => { delete edits.order[b.title]; setDirty(); status('Re-plan to order by the voice again', true); renderInspector(); } }) : null));
  const dropped = Object.entries(edits.shots).filter(([id, e]) => e.drop);
  const added = edits.add.filter(a => a.beat === b.title);
  if (dropped.length) {
    r.append(el('h2', { style: 'margin-top:14px' }, el('span', { text: 'Removed (all chapters)' })));
    dropped.forEach(([id]) => r.append(el('div', { class: 'item', style: 'grid-template-columns:1fr auto' }, el('span', { class: 't', text: id.split('/').pop() }),
      el('button', { text: 'Restore', onclick: () => { delete edits.shots[id].drop; setDirty(); status('Re-plan to bring it back', true); renderInspector(); } }))));
  }
  if (added.length) r.append(el('p', { class: 'hint', text: `${added.length} picture(s) you added to this chapter.` }));
}
function dropShot(s) {
  const i = idx(s.id); if (i < 0) return;
  const a = edits.add.findIndex(x => x.src === s.id || (x.srcs && 'triple:' + x.srcs.join(' | ') === s.id));
  if (a >= 0) edits.add.splice(a, 1); else shotEdit(s.id).drop = true;
  events.splice(i, 1);
  if (selId === s.id) selId = events[i] ? events[i].id : null;
  retime(); setDirty(); status('Removed. Re-plan to retime the chapter.', true); renderAll();
}
// Pictures from the archive for a shot: those whose names and text best match what the voice says over it (and its chapter).
// Click one to put it in the shot; + adds it to the chapter as a shot of its own. Typed words narrow them.
const suggCache = new Map();
function suggestBox(s, pick, current) {
  const b = beatOf(s), box = el('div', { class: 'sugg' }), grid = el('div', { class: 'grid' });
  const lt0 = s.start - b.start - 2, lt1 = s.start - b.start + spanOf(s) + 2;
  const near = b.words.filter(w => w.t >= lt0 && w.t <= lt1).map(w => w.w).join(' ') + ' ' + (s.caption || s.title || '');
  const q = el('input', { placeholder: 'narrow: e.g. console, 1972, CBC', 'aria-label': 'Words to look for', value: store.get('sq:' + s.id, '') });
  box.append(el('div', { class: 'sbar' }, el('b', { text: 'Suggested for these words' }), q), grid);
  const fill = async () => {
    if (!server) { grid.replaceWith(el('p', { class: 'hint', text: NO_WORKER })); return; }
    const key = s.id + '|' + current + '|' + q.value;
    grid.innerHTML = '<span class="hint">Looking through the library…</span>';
    let pics = suggCache.get(key);
    if (!pics) {
      try {
        const r = await API.op('suggest', { near, beat: b.text, query: q.value,
          exclude: [current].filter(Boolean), used: [...new Set(events.flatMap(e => [e.src, e.under, ...(e.srcs || [])]).filter(Boolean))] });
        pics = r.pictures || [];
        suggCache.set(key, pics);
      } catch (e) { grid.innerHTML = ''; grid.append(el('span', { class: 'hint', text: 'No suggestions: ' + (e.detail || e.message) })); problem(e, { subject: 'Suggestions' }); return; }
    }
    grid.innerHTML = '';
    if (!pics.length) grid.append(el('span', { class: 'hint', text: 'Nothing in the library matches these words. Type others above.' }));
    for (const p of pics) {
      const why = el('div', { class: 'why' }, ...(p.why.length ? p.why.flatMap((w, k) => [k ? ' · ' : '', el('b', { text: w })]) : ['']), p.y ? ` · ${p.y}` : '');
      grid.append(el('div', { class: 'tile', title: `${p.p}\nClick: use it in this shot`, onclick: () => pick(p.p) },
        el('img', { src: thumbUrl(p.t || p.p), alt: p.n, loading: 'lazy' }), why,
        p.used ? el('span', { class: 'used', text: 'in episode' }) : null,
        s.kind === 'pic' ? el('button', { class: 'addb', text: '+', title: 'Add it to this chapter as a shot of its own',
          onclick: ev => { ev.stopPropagation(); addPicture(s.beat, p.p); } }) : null));
    }
  };
  let t; q.addEventListener('input', () => { store.set('sq:' + s.id, q.value); clearTimeout(t); t = setTimeout(fill, 350); });
  fill();
  return box;
}
function addPicture(n, path) {
  const b = edl.beats[n - 1];
  if (events.some(e => e.id === path)) { status('That picture is already in the show', true); return; }
  edits.add.push({ beat: b.title, src: path });
  const last = events.reduce((a, e, i) => e.beat === n && e.kind !== 'card' ? i : a, events.findIndex(e => e.beat === n));
  const ev = { id: path, beat: n, kind: 'pic', src: path, caption: path.split('/').pop().replace(/\.[^.]+$/, ''), move: 'push', keys: edl.moves.push.map(k => k.slice()), dur: 3.5, cue: null };
  events.splice(last + 1, 0, ev);
  retime(); setDirty(); select(ev.id); status('Added. Re-plan to fit it and find its cue.', true);
}

// ------------------------------------------------------------------ picking a picture from the library (the worker's ls, a page at a time)
let pickCb = null;
const lastFolder = () => store.get('folder', '');
async function browse(cb, start) {
  pickCb = cb;
  if (!LOCAL || !LOCAL.library) {
    const p = prompt('Library path of the picture (relative to the library), e.g. Modules/FILTERS/M402A/…jpg', start || '');
    if (p) cb(p.trim().replace(/^\/+/, ''));
    return;
  }
  const folder = start && /\.[a-z0-9]+$/i.test(start) ? start.split('/').slice(0, -1).join('/') : (start || lastFolder());
  $('#browse').showModal(); listFolder(folder);
}
const LS_PAGE = 120;
async function listFolder(path, offset = 0) {
  let d;
  try { d = await LOCAL.ls(path, offset, LS_PAGE); }
  catch (e) { if (path && e.code === 'video_editor_not_found') return listFolder(''); problem(e, { subject: path || 'the library' }); return; }
  store.set('folder', d.path);
  $('#bPath').value = d.path;
  const g = $('#bgrid');
  if (!offset) {
    g.innerHTML = '';
    d.dirs.forEach(n => g.append(el('a', { class: 'dir', text: '📁 ' + n, onclick: () => listFolder((d.path ? d.path + '/' : '') + n) })));
  }
  const more = g.querySelector('.more'); if (more) more.remove();
  d.files.forEach(n => {
    const p = (d.path ? d.path + '/' : '') + n;
    g.append(el('a', { title: p, onclick: () => { $('#browse').close(); if (pickCb) pickCb(p); } },
      el('img', { src: thumbUrl(p), loading: 'lazy', alt: '' }), n));
  });
  const shown = d.offset + d.files.length;
  if (shown < d.total) g.append(el('a', { class: 'dir more', text: `More… (${shown} of ${d.total})`, onclick: () => listFolder(d.path, shown) }));
}
$('#bUp').onclick = () => listFolder($('#bPath').value.split('/').slice(0, -1).join('/'));
$('#bGo').onclick = () => listFolder($('#bPath').value.trim());
$('#bClose').onclick = () => $('#browse').close();

// ------------------------------------------------------------------ a rendered preview: the shot with the ones either side
const PREVIEW_FIELDS = ['kind', 'src', 'srcs', 'under', 'trace', 'caption', 'title', 'top', 'sub', 'move', 'keys', 'ease', 'dur', 'turn', 'start'];
async function previewRender(s) {
  if (!server) { problem('video_editor_no_answer', { subject: 'Preview', detail: NO_WORKER }); return; }
  const i = idx(s.id);
  const shots = [events[i - 1], s, events[i + 1]].filter(Boolean).map(e => Object.fromEntries(PREVIEW_FIELDS.map(k => [k, e[k] ?? null])));
  play(false);
  status(`Rendering shots ${Math.max(1, i)}–${Math.min(events.length, i + 2)}…`);
  const box = $('#stageWrap'); let pv = box.querySelector('.pv'); if (pv) pv.remove();
  pv = el('div', { class: 'pv' }, el('div', { class: 'pvmsg', text: 'Rendering the preview: this shot with the one before and after it…' }));
  box.querySelector('.stage').append(pv);
  try {
    const msg = pv.querySelector('.pvmsg');
    const d = await API.run('preview', { ep: ep.dir, shots }, { timeoutMs: 60000, onProgress: t => { if (msg) msg.textContent = t + '…'; } });
    const src = await MEDIA.resolve(d.video, 'file', { fresh: true });     // the worker wrote it into the project
    pv.innerHTML = '';
    const v = el('video', { src, controls: true, autoplay: true });
    pv.append(v, el('button', { class: 'pvx', text: '✕ Close preview', onclick: () => pv.remove() }));
    status(`Preview of shots ${Math.max(1, i)}–${Math.min(events.length, i + 2)}`);
  } catch (e) { pv.remove(); problem(e, { subject: 'Preview', onRetry: () => previewRender(s) }); }
}

// ------------------------------------------------------------------ saving and building
function cleanEdits() {
  const e = JSON.parse(JSON.stringify(edits));
  for (const [k, v] of Object.entries(e.shots)) if (!Object.keys(v).length) delete e.shots[k];
  return e;
}
// Save writes the episode's EDL: CMX 3600 of the timeline as it stands, with the edit in its comment block (js/edlFile.js),
// into the project's episode folder (the first time through the save dialog, then the same file). The worker plans
// and renders from it. later: keep the edits without rendering them yet (they render the next time you Save, or Render)
function edlText() {
  return VideoEdl.build({ title: ep.dir, fps: (edl && edl.fps) || FPS, dissolve: edl && edl.dissolve, events, broll: (edl && edl.broll) || [],
                          duration: totalDur(), payload: VideoEdl.payload(ep.dir, ep.num, cleanEdits()) });
}
async function save(later) {
  later = later === true;
  if (!ep) return false;
  if (selId) touched(selId);                // the shot on screen renders first, whatever else
  let r;
  try { r = await LOCAL.saveEdl(ep.dir, edlText(), { handle: edlFiles[ep.dir] }); }
  catch (e) { problem(e, { subject: 'Save ' + ep.dir, onRetry: () => save(later) }); return false; }
  if (r.how === 'cancelled') { status('Not saved', true); return false; }
  ep.edits = cleanEdits(); setDirty(false);
  if (r.how === 'download') { status(`Downloaded ${r.name}: put it in “${ep.dir}/” of the project, then Re-plan`); return true; }
  edlFiles[ep.dir] = r.handle;
  if (!r.inEpisode) { status(`Saved ${r.name}, outside “${ep.dir}/”: the worker plans and renders only the EDL in the episode's folder`, true); return true; }
  if (later) { status(`Saved ${r.name} for later: nothing renders until you Save (or Render)`); return true; }
  if (!server) { status(`Saved ${r.name}. ` + NO_WORKER, true); return true; }
  let d;
  try { d = await API.op('saved', { ep: ep.dir }); }
  catch (e) { problem(e, { subject: 'Plan ' + ep.dir }); status(`Saved ${r.name}; the worker did not take it up`, true); return true; }
  pollQueue();
  if (d.planning) { status(`Saved ${r.name}: re-planning (the old edit decision list is kept)…`); deltaAfterJob = true; watchJob(); }
  else status(`Saved ${r.name}: it renders again in the background`);
  return true;
}
// Open EDL…: an .edl saved by this editor (or the engine's episode.edl) gives its edit back, on its episode
async function openEdl(file) {
  let got;
  try { got = VideoEdl.parse(await file.text()).payload; }
  catch (e) { problem(e, { subject: file.name }); return; }
  if (!got) { problem({ code: 'video_editor_edl_invalid', detail: file.name + ' has no APK-VIDEO-EDIT block: it is a CMX 3600 EDL this editor did not save' }); return; }
  const e = DATA.episodes.find(x => x.dir === got.episode) || DATA.episodes.find(x => x.num === got.num);
  if (!e) { problem({ code: 'video_editor_not_found', detail: `${file.name} is an edit of “${got.episode}”, which is not in this project` }); return; }
  if (dirty && !(await askSave('Open ' + file.name))) return;
  play(false); $('#epSel').value = e.dir; await loadEpisode(e.dir);
  edits = JSON.parse(JSON.stringify(got.edits));
  for (const k of ['beats', 'shots', 'order']) edits[k] = edits[k] || {};
  edits.add = edits.add || [];
  setDirty(true); renderAll();
  status(`Opened ${file.name}: its edit is on episode ${e.num}. Re-plan to lay it out, or Save to keep it.`, true);
}
// Closing with unsaved edits: Save / Don't save / Cancel → true to go on, false to stay
function askSave(what) {
  if (!dirty) return Promise.resolve(true);
  const d = $('#closeAsk');
  $('#closeWhat').textContent = `${what}: save the edits to episode ${ep ? ep.num : ''} first?`;
  return new Promise(res => {
    const done = v => { d.close(); res(v); };
    $('#closeSave').onclick = async () => { d.close(); res(await save()); };
    $('#closeDont').onclick = () => { setDirty(false); done(true); };
    $('#closeCancel').onclick = () => done(false);
    d.oncancel = ev => { ev.preventDefault(); done(false); };
    d.showModal();
  });
}
async function closeEditor() {
  if (!(await askSave('Close the editor'))) return;
  play(false);
  if (HOST && HOST.close()) return;
  status('Closed: nothing unsaved. (Close the tab to leave.)');
}
async function run(modeName) {
  if (!server) { problem('video_editor_no_answer', { subject: modeName === 'render' ? 'Render' : 'Re-plan', detail: NO_WORKER }); return; }
  if (dirty && !(await save())) return;
  let d;
  try { d = await API.op('run', { ep: ep.num, mode: modeName }); }
  catch (e) { problem(e, { subject: (modeName === 'render' ? 'Render' : 'Re-plan') + ' episode ' + ep.num }); return; }
  if (d.queued) { status(`Episode ${ep.num} renders next, behind the editor`); pollQueue(); return; }
  status(d.what + '…'); watchJob();
}
// the background renders, in the header; when one of the episode on screen finishes, the editor takes it up (unless you
// have edits not yet saved)
const qSeen = {};
// each shot's render, while its episode renders: done, being drawn now, or waiting (and where in the line)
let rstate = null;
function renderStateOf(id) {
  if (!rstate) return null;
  if (rstate.done.has(id)) return { k: 'done' };
  const n = rstate.wait.indexOf(id);
  if (n < 0) return null;
  return n < rstate.jobs ? { k: 'now' } : { k: 'wait', n: n - rstate.jobs + 1 };
}
function paintRenderState() {
  document.querySelectorAll('.blk.shot').forEach(b => {
    const r = renderStateOf(b.dataset.id);
    b.classList.toggle('rnow', !!r && r.k === 'now'); b.classList.toggle('rwait', !!r && r.k === 'wait'); b.classList.toggle('rdone', !!r && r.k === 'done');
    let t = b.querySelector('.rtag');
    const txt = !r ? '' : r.k === 'now' ? 'rendering' : r.k === 'wait' ? '#' + r.n : '✓';
    if (!txt) { if (t) t.remove(); return; }
    if (!t) { t = el('span', { class: 'rtag' }); b.append(t); }
    t.textContent = txt;
  });
  const s = sel(), r = s && renderStateOf(s.id), tag = $('#rnowtag');
  tag.textContent = !r ? '' : r.k === 'now' ? `Rendering shot ${idx(s.id) + 1} now…` : r.k === 'wait' ? `Shot ${idx(s.id) + 1}: ${r.n} ${r.n === 1 ? 'shot' : 'shots'} ahead of it to render` : `Shot ${idx(s.id) + 1} rendered`;
  tag.className = r ? r.k : '';
}          // per episode: when its latest render finished, as last seen
async function pollQueue() {
  let q; try { q = await API.op('queue', {}, { timeoutMs: 10000 }); } catch (e) { return; }
  const b = $('#bgq'), name = n => `Ep ${n}`;
  const wait = Object.entries(q.pending || {});
  const parts = [];
  if (q.ep) parts.push(`Rendering ${name(q.ep)} · ${q.progress || '…'}`);
  if (wait.length) parts.push(wait.map(([n, s]) => `${name(n)} ${s ? 'in ' + s + ' s' : 'next'}`).join(', '));
  if (q.order.length) parts.push(`then ${q.order.slice(0, 4).join(', ')}${q.order.length > 4 ? ' …' : ''}`);
  b.textContent = parts.join(' · ');
  b.classList.toggle('busy', !!q.ep);
  if (q.ep && ep && q.ep === ep.num && q.shots) {
    const done = new Set(q.shots.done);
    rstate = { done, wait: q.shots.order.filter(id => !done.has(id)), jobs: q.shots.jobs || 6 };
    b.textContent = `Rendering Ep ${q.ep} · ${done.size}/${q.shots.order.length} shots` + (parts.length > 1 ? ' · ' + parts.slice(1).join(' · ') : '');
  } else rstate = null;
  paintRenderState();
  markEpisodes(q);
  paintChecklist(q);
  b.title = 'Rendering behind the editor. Saved edits re-render on their own, about 20 s after the last save.\n' +
    Object.entries(q.last || {}).map(([n, l]) => `${name(n)}: ${l.code === 0 ? 'rendered' : l.code === 'stopped' ? 'stopped for edits' : 'failed'} ${new Date(l.at * 1000).toLocaleTimeString()}`).join('\n');
  const mine = ep && (q.last || {})[ep.num];
  if (mine && mine.code === 0) {
    if (qSeen[ep.num] && qSeen[ep.num] !== mine.at && !dirty) { await reloadData(true); shownId = null; status(`Episode ${ep.num} rendered with your edits`); }
    qSeen[ep.num] = mine.at;
  }
}
// ------------------------------------------------------------------ what changed
// Every save re-plans the edit decision list; the old one is kept in the episode's history/ with what changed (edl_history.py).
let deltaAfterJob = false;
function deltaHtml(d) {
  const box = el('div');
  if (!d || !d.summary) { box.append(el('p', { class: 'hint', text: 'No changes recorded yet: the next save that changes the edit decision list shows here.' })); return box; }
  const sh = v => Array.isArray(v) ? v.map(x => typeof x === 'string' ? x.split('/').pop() : JSON.stringify(x)).join(' | ') : v == null ? '—' : typeof v === 'string' ? v.split('/').pop() : String(v);
  const list = (title, items, fn) => { if (!items || !items.length) return; box.append(el('h4', { text: `${title} (${items.length})` }), el('ul', {}, ...items.map(fn))); };
  const fields = f => Object.entries(f).map(([k, [a, b]]) => el('span', {}, ` ${k}: `, el('span', { class: 'old', text: sh(a) }), ' → ', el('b', { text: sh(b) }), ';'));
  box.append(el('p', {}, el('b', { text: d.at || '' }), ' · ', d.summary));
  const [d0, d1] = d.duration || [];
  if (d0 != null && d1 != null) box.append(el('p', { text: `Length ${mmss(d0)} → ${mmss(d1)} (${d1 - d0 >= 0 ? '+' : ''}${(d1 - d0).toFixed(1)} s)` }));
  list('Added', d.added, e => el('li', { class: 'add', text: `+ ${e.label} · chapter ${e.beat} · ${e.kind}${e.start != null ? ' · ' + tc(e.start) : ''}` }));
  list('Removed', d.removed, e => el('li', { class: 'del', text: `− ${e.label} · chapter ${e.beat} · ${e.kind}` }));
  list('Changed', d.changed, c => el('li', {}, el('b', { text: `${c.n}. ${c.label}` }), ...fields(c.fields)));
  list('Moved', d.moved, m => el('li', { text: `${m.label}: ${m.was} → ${m.now}` }));
  list('Chapters rewritten', d.beats, b => el('li', { text: `${b.n}. ${b.title}` }));
  const br = d.broll || {};
  list('B-roll added', br.added, e => el('li', { class: 'add', text: `+ ${e.label} · chapter ${e.beat}${e.start != null ? ' · ' + tc(e.start) : ''}` }));
  list('B-roll removed', br.removed, e => el('li', { class: 'del', text: `− ${e.label}` }));
  list('B-roll changed', br.changed, c => el('li', {}, el('b', { text: c.label }), ...fields(c.fields)));
  return box;
}
async function showDelta(fresh) {
  if (!ep) return;
  const body = $('#deltaBody'); body.innerHTML = '';
  let d = ep.edl_delta, hist = [];
  if (LOCAL && LOCAL.project) {
    try { d = await LOCAL.delta(ep.dir); } catch (e) {}
    try { hist = (await LOCAL.history(ep.dir)).history || []; } catch (e) {}
  }
  if (fresh && (!d || !d.summary)) return;           // a save that changed nothing in the plan: no dialog
  $('#deltaTitle').textContent = `Changes · Episode ${ep.num}`;
  const view = el('div'); view.append(deltaHtml(d));
  body.append(view);
  const older = hist.filter(h => h.delta);
  if (older.length) body.append(el('h4', { text: 'History (each kept in the episode’s history/ folder)' }), el('div', { class: 'hist' },
    ...older.map(h => el('button', { text: h.stamp.replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d).*/, '$1-$2-$3 $4:$5'), title: h.summary,
                                     onclick: () => { view.innerHTML = ''; view.append(deltaHtml(h.delta)); } }))));
  if (!$('#delta').open) $('#delta').showModal();
}
// ------------------------------------------------------------------ the checklist
// The render as a list of steps (video.py render_state.json): done ✓, next ▶, still to do ○, with the score at the top.
let checkOpen = store.get('check', false), checkLast = null, checkNextId = null;
function checkSteps(sh, mine) {
  if (sh.steps && sh.steps.length) return sh.steps;
  const done = new Set(sh.done || []), jobs = sh.jobs || 6;       // the older form: only the order and what is done
  let waiting = 0;
  return (sh.order || []).map(id => {
    const e = mine ? events.find(x => x.id === id) : null, isB = id.startsWith('broll:');
    const st = done.has(id) ? 'done' : waiting++ < jobs ? (waiting === 1 ? 'next' : 'running') : 'todo';
    return { id, kind: isB ? 'broll' : 'shot', n: e ? idx(e.id) + 1 : null, label: e ? label(e) : isB ? 'b-roll' : id.split(/[/:|]/).pop(), status: st };
  });
}
function paintChecklist(q) {
  checkLast = q;
  const box = $('#check'); box.hidden = !checkOpen; $('#checkBtn').classList.toggle('on', checkOpen);
  if (!checkOpen) return;
  const list = $('#checkList'), sh = q && q.shots, mine = q && ep && q.ep === ep.num;
  if (!q || !q.ep || !sh) {
    const l = ep && (q && q.last || {})[ep.num];
    $('#checkTitle').textContent = 'Checklist';
    $('#checkScore').innerHTML = ''; $('#checkScore').append(l && l.code === 0 ? '✓ All done' : 'Nothing rendering', el('small', { text: ep ? ` · Episode ${ep.num}` : '' }));
    $('#checkMeter').style.width = l && l.code === 0 ? '100%' : '0';
    $('#checkNext').textContent = (q && (q.order || []).length) ? `Next up: Episode ${q.order[0]}` : 'Save an edit, or Render, to start one.';
    list.innerHTML = ''; list.append(el('li', { class: 'empty', text: 'The steps show here while an episode renders.' }));
    return;
  }
  const steps = checkSteps(sh, mine), total = sh.total || steps.length, n = sh.done_count ?? steps.filter(s => s.status === 'done').length;
  const pct = total ? Math.round(n * 100 / total) : 0;
  const nx = steps.find(s => s.id === sh.next) || steps.find(s => s.status === 'next') || steps.find(s => s.status === 'running') || steps.find(s => s.status === 'todo');
  const num = s => s.kind === 'broll' ? 'B' : s.n != null ? String(s.n).padStart(3, '0') : '';
  $('#checkTitle').textContent = `Checklist · Episode ${q.ep}${mine ? '' : ' (another episode)'}`;
  $('#checkScore').innerHTML = ''; $('#checkScore').append(`${n} / ${total} done`, el('small', { text: ` · ${pct}%` }));
  $('#checkMeter').style.width = pct + '%';
  $('#checkNext').textContent = nx ? `next: ${num(nx)} ${nx.label || ''}` : 'done: stitching the episode';
  list.innerHTML = '';
  for (const s of steps) {
    const cur = s.id === sh.current || s.status === 'running';
    const st = s.status === 'done' ? 'done' : nx && s.id === nx.id ? 'next' : cur ? 'running' : 'todo';
    const li = el('li', { class: `${st} ${s.kind}`, title: `${st === 'done' ? 'Done' : st === 'next' ? 'Next' : st === 'running' ? 'Rendering now' : 'To do'}: ${s.label || s.id}` },
      el('span', { class: 'ic', text: st === 'done' ? '✓' : st === 'todo' ? '○' : '▶' }), el('span', { class: 'no', text: num(s) }), el('span', { class: 'lb', text: s.label || s.id }));
    li.onclick = () => checkPick(s, q.ep);
    list.append(li);
  }
  if (nx && nx.id !== checkNextId) {          // the next step comes into view as the render moves on
    checkNextId = nx.id;
    const li = list.querySelector('li.next'); if (li) li.scrollIntoView({ block: 'center' });
  }
}
async function checkPick(s, num) {
  if (!ep || ep.num !== num) {
    const e = DATA.episodes.find(x => x.num === num);
    if (!e || (dirty && !confirm('Leave this episode without saving your edits?'))) return;
    play(false); $('#epSel').value = e.dir; await loadEpisode(e.dir);
  }
  if (s.kind === 'broll') {
    const b = ((edl && edl.broll) || []).find(x => x.id === s.id);
    if (b) { brollSel = b.id; seek(b.start + 0.01); renderTimeline(); const blk = document.querySelector(`.blk.broll[data-id="${CSS.escape(b.id)}"]`); if (blk) blk.scrollIntoView({ block: 'nearest', inline: 'center' }); }
    return;
  }
  const e = events.find(x => x.id === s.id) || (s.n != null ? events[s.n - 1] : null);
  if (e) { select(e.id); seek(e.start + 0.01); }
}
async function watchJob() {
  const log = $('#joblog'); log.style.display = 'block';
  ['#replan', '#render'].forEach(b => $(b).disabled = true);
  for (;;) {
    let d;
    try { d = await API.op('job', {}, { timeoutMs: 10000 }); }
    catch (e) { await new Promise(r => setTimeout(r, 3000)); continue; }      // a missed poll: ask again
    log.textContent = d.log; log.scrollTop = log.scrollHeight;
    if (!d.running) {
      ['#replan', '#render'].forEach(b => $(b).disabled = false);
      status(d.code === 0 ? d.what + ': done' : d.what + ': failed (see the log)', d.code !== 0);
      if (d.code === 0) await reloadData(true);
      if (deltaAfterJob && d.code === 0) showDelta(true);
      deltaAfterJob = false;
      return;
    }
    status(d.what + '… ' + (d.log.trim().split('\n').pop() || ''));
    await new Promise(r => setTimeout(r, 1500));
  }
}

// ------------------------------------------------------------------ wiring
function renderAll() { renderTimeline(); renderScript(sel() ? sel().beat : scriptBeat || 1); renderInspector(); }
$('#epTitle').onchange = async () => {
  const t = $('#epTitle').value.trim(); if (!t) return;
  try { await LOCAL.writeTitle(ep.num, t); status('Title saved. Re-plan or Render to rename the episode, its folder and its video.', true); }
  catch (e) { problem(e, { subject: 'Title' }); }
};
$('#epSel').onchange = async () => { if (dirty && !confirm('Leave this episode without saving your edits?')) { $('#epSel').value = ep.dir; return; } play(false); await loadEpisode($('#epSel').value);
  restorePos(store.get('pos:' + ep.dir, null)); syncUrl(); };
$('#play').onclick = () => {
  if (playing) return play(false);
  const L = loopRange(), t = now();
  if (L && (t < L[0] || t >= L[1] - 0.05)) seek(L[0]);
  play(true, 1, true);
};
$('#abBtn').classList.toggle('on', abOn);
$('#abBtn').onclick = () => { abOn = !abOn; store.set('ab', abOn); $('#abBtn').classList.toggle('on', abOn); $('#ab').dataset.key = ''; draw(now()); renderTimeline(); };
function setLoop(v) { looping = v; store.set('loop', v); $('#loop').classList.toggle('on', v); renderTimeline(); }
$('#loop').onclick = () => setLoop(!looping);
$('#loop').classList.toggle('on', looping);
$('#save').onclick = () => save();
$('#changes').onclick = () => showDelta(false);
$('#checkBtn').onclick = () => { checkOpen = !checkOpen; store.set('check', checkOpen); checkNextId = null; paintChecklist(checkLast); if (checkOpen && server) pollQueue(); };
$('#checkClose').onclick = () => { checkOpen = false; store.set('check', false); paintChecklist(checkLast); };
$('#deltaClose').onclick = () => $('#delta').close();
$('#saveLater').onclick = () => save(true);
$('#replan').onclick = () => run('plan');
$('#render').onclick = () => run('render');
$('#mode').onclick = e => { const m = e.target.dataset.m; if (!m) return; play(false); mode = m;
  document.querySelectorAll('#mode button').forEach(b => b.classList.toggle('on', b.dataset.m === m)); shownId = null; seek(clockT); };
$('#zoom').value = pps;
$('#zoom').oninput = () => { const sc = $('#tlscroll'), mid = tAt(sc.scrollLeft + sc.clientWidth / 2); pps = +$('#zoom').value; store.set('pps', pps); renderTimeline(); sc.scrollLeft = X(mid) - sc.clientWidth / 2; };
$('#ruler').addEventListener('pointerdown', e => { const R = $('#tlin').getBoundingClientRect(); seek(tAt(e.clientX - R.left)); });
voice.addEventListener('error', () => {});
addEventListener('resize', () => { shownId = null; draw(now()); });
addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const k = e.key.toLowerCase();
  if (k === 'l' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); setLoop(!looping); }
  else if (e.ctrlKey || e.metaKey) { if (k === 's') { e.preventDefault(); save(e.shiftKey); } }     // Ctrl+Shift+S: save for later
  else if (e.key === ' ') { e.preventDefault(); playFromIn(); }
  else if (k === 'j') shuttle(-1);
  else if (k === 'k') play(false);
  else if (k === 'l') shuttle(1);
  else if (e.code === 'KeyI') mark('in', e.altKey);
  else if (e.code === 'KeyO') mark('out', e.altKey);
  else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
  else if (e.key === 'Home') { e.preventDefault(); seek(0); $('#tlscroll').scrollLeft = 0; }        // to the start of the timeline
  else if (e.key === 'End' && edl) { e.preventDefault(); seek(totalDur()); const sc = $('#tlscroll'); sc.scrollLeft = sc.scrollWidth; }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && sel() && sel().kind !== 'card') dropShot(sel());
  else if ((e.key === 'p' || e.key === 'P') && sel()) previewRender(sel());
  else if (e.key === 'Escape' && txRun) stopRun();
  else if (e.key === 'Escape') { const pv = document.querySelector('.stage .pv'); if (pv) pv.remove(); else if (selId) { selId = null; renderAll(); } }
});
// the menu under the title; the viewer opens on the selected shot's picture. Each page says how old it is, each episode
// how long ago it was rendered and planned
function ago(sec) {
  if (!sec) return 'never';
  const d = Math.max(0, Date.now() / 1000 - sec);
  return d < 60 ? 'just now' : d < 3600 ? Math.round(d / 60) + ' min ago' : d < 86400 ? Math.round(d / 3600) + ' h ago' : Math.round(d / 86400) + ' d ago';
}
function fillMenu() {
  const s = sel(), p = s && (s.src || (s.srcs || [])[0]);
  const tv = $('#toViewer');          // the selected shot's picture, as the file store has it
  tv.hidden = !p;
  if (p) { tv.href = url(p); tv.title = 'Opens ' + p.split('/').pop(); }
  const box = $('#appMenu .eps'); box.innerHTML = '';
  for (const e of DATA.episodes) {
    const a = el('a', { role: 'menuitem', href: '#', class: ep && e.dir === ep.dir ? 'cur' : '',
      title: `Rendered ${ago(e.video_time)} · planned ${ago(e.edl_time)}` }, `${e.num}. ${e.title}`,
      el('small', { text: e.video ? 'rendered ' + ago(e.video_time) : 'planned ' + ago(e.edl_time) }));
    a.onclick = ev => { ev.preventDefault(); $('#appMenu').classList.remove('open'); if (ep && e.dir === ep.dir) return;
      $('#epSel').value = e.dir; $('#epSel').onchange(); };
    box.append(a);
  }
}
$('#appBtn').onclick = e => {
  e.stopPropagation();
  const m = $('#appMenu'), open = !m.classList.contains('open');
  if (open) fillMenu();
  m.classList.toggle('open', open); $('#appBtn').setAttribute('aria-expanded', open);
  if (open) ($('#toViewer').hidden ? $('#appMenu .eps a') || $('#appBtn') : $('#toViewer')).focus();
};
addEventListener('click', e => { if (!e.target.closest('#appMenu')) { $('#appMenu').classList.remove('open'); $('#appBtn').setAttribute('aria-expanded', false); } });
$('#appMenu').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.stopPropagation(); $('#appMenu').classList.remove('open'); $('#appBtn').focus(); }
});
addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

// the sash bars
function sash(id, prop, compute, min, max) {
  const root = document.documentElement, bar = $(id);
  const set = v => { v = Math.max(min(), Math.min(max(), v)); root.style.setProperty(prop, v + 'px'); return v; };
  const saved = store.get('sash' + prop); if (saved) set(saved);
  bar.addEventListener('pointerdown', e => {
    e.preventDefault(); bar.classList.add('on'); bar.setPointerCapture(e.pointerId);
    const mv = m => { store.set('sash' + prop, set(compute(m))); shownId = null; draw(now()); };
    const up = () => { bar.classList.remove('on'); bar.removeEventListener('pointermove', mv); bar.removeEventListener('pointerup', up); renderTimeline(); };
    bar.addEventListener('pointermove', mv); bar.addEventListener('pointerup', up);
  });
}
sash('#sashV', '--rw', m => innerWidth - m.clientX, () => 260, () => innerWidth * 0.7);
sash('#sashT', '--th', m => innerHeight - m.clientY, () => 120, () => innerHeight * 0.7);
sash('#sashS', '--sh', m => m.clientY - $('#stage').getBoundingClientRect().top, () => 120, () => innerHeight * 0.85);
// the timeline scrolls sideways with the wheel; Ctrl + wheel zooms it
$('#tlscroll').addEventListener('wheel', e => {
  e.preventDefault();
  if (e.ctrlKey) { const z = $('#zoom'); z.value = Math.max(+z.min, Math.min(+z.max, +z.value * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); z.oninput(); return; }
  $('#tlscroll').scrollLeft += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY);
}, { passive: false });

// ------------------------------------------------------------------ the folders, the worker, and the host
const PROBLEMS = ['video_editor_no_folder_access', 'video_editor_permission_denied', 'video_editor_project_missing',
                  'video_editor_not_found', 'video_editor_save_failed', 'video_editor_edl_invalid', 'video_editor_no_answer',
                  'video_editor_busy', 'video_editor_render_failed', 'publish_failed', 'sdk_missing'];
function describeApp(topics) {
  const S = window.APKSoftapp; if (!S) return;
  S.describe({
    name: 'Video Editor',
    does: 'Cuts a narrated picture documentary: each episode a timeline of shots from your media library, cut on the words of its script. The media stays on this computer; plans, renders and previews run on the worker.',
    inputs: [
      { name: 'The project and the media library', from: 'two folders on this computer (opened with 📂 Folders; remembered)', kind: 'file' },
      { name: 'An edit to reopen', from: 'an .edl this editor saved (Open EDL…)', kind: 'file' },
      { name: 'Plans, previews, suggestions and the render queue (as project paths)', from: 'Worker-VIDEO_EDITOR', kind: 'bus', topic: topics && topics.result },
    ],
    outputs: [
      { name: 'The episode\'s EDL (CMX 3600 + the edit)', to: 'the episode folder on this computer (Save; a download without folder access)', kind: 'file' },
      { name: 'titles.json', to: 'the project folder (the episode title)', kind: 'file' },
      { name: 'Ops: plan, render, preview, suggest', to: 'Worker-VIDEO_EDITOR', kind: 'bus', topic: topics && topics.job },
    ],
    controls: [
      { name: 'Folders', how: '📂 Folders opens the project and the library (asked once; later only permission)' },
      { name: 'Play', how: 'Space from In; J / K / L shuttle; I / O mark In and Out; Home / End' },
      { name: 'Save', how: 'Ctrl+S saves the EDL and renders behind the editor; Ctrl+Shift+S saves for later; Open EDL… takes one back' },
      { name: 'Re-plan / Render', how: 'buttons in the header: the edit decision list now, or the episode next in the queue' },
      { name: 'Edit a shot', how: 'drag it on the timeline (edge: before / after, middle: swap); drag its right edge to hold it; click a word to cue it' },
      { name: 'Pictures', how: 'Swap picture… browses the library; suggestions match the words over the shot' },
      { name: 'Preview', how: 'P renders the shot with the ones either side' },
      { name: 'Close', how: '✕ — with unsaved edits it asks Save / Don\'t save / Cancel' },
    ],
    problems: PROBLEMS,
  });
}
// the folders: kept from last time (permission asked with a click), else picked; no File System Access, read-only
async function openFolders(fromClick) {
  try {
    if (fromClick) {
      if (!LOCAL.hasPicker) { $('#pickProject').click(); return; }
      if (LOCAL.saved.project && !LOCAL.project) await LOCAL.reconnect();
      if (!LOCAL.project && !(await LOCAL.pick('project'))) return;
      if (!LOCAL.library && !(await LOCAL.pick('library'))) return;
    }
    if (!LOCAL.project) return;
    MEDIA.clear();
    DATA = { episodes: await LOCAL.episodes() };
    fillEpisodes();
    $('#folders').title = `Project: ${LOCAL.project.name} (as ${LOCAL.mount}/) · Library: ${LOCAL.library ? LOCAL.library.name : 'not opened'}`;
    $('#folders').classList.remove('primary');
    return true;
  } catch (e) { problem(e, { subject: 'Folders', onRetry: () => openFolders(true) }); }
}
async function connect() {
  const S = window.APKSoftapp, C = S && S.contracts();
  const topics = window.VideoBus && VideoBus.topicsFor(C);
  describeApp(topics);
  LOCAL = VideoLocal.create({});
  MEDIA = VideoMedia.create({ file: rel => LOCAL.file(rel), onProblem: (code, detail) => problem({ code, detail }, { subject: 'Pictures' }) });
  if (S) HOST = S.connectHost({ editor: 'Video Editor', blockType: 'video_edl', notice: false,
                                onRequest: () => { save(); return { block: { episode: ep && ep.dir, edl: ep && ep.dir + '.edl' } }; } });
  if (!LOCAL.hasPicker) problem({ code: 'video_editor_no_folder_access', detail: 'This browser has no File System Access API: the folders open read-only and Save downloads the EDL. Use a Chromium browser (Chrome, Edge) to save into the project.' });
  const st = await LOCAL.restore().catch(e => { problem(e, { subject: 'Folders' }); return {}; });
  if (LOCAL.project) await openFolders(false);
  else status(st.project === 'prompt' ? 'Press 📂 Folders to let the editor read the project and the library again.' : 'Press 📂 Folders to open the project (style.json + episodes) and the media library on this computer.', true);
  if (!S || !topics) { problem('sdk_missing', { subject: 'Video Editor' }); return; }
  const bus = await S.bus();
  if (!bus) { status(NO_WORKER, true); return; }
  API = VideoBus.createClient({ bus, topics });
  try { await API.op('ping', {}, { timeoutMs: 8000 }); server = true; }
  catch (e) { problem(e, { subject: 'Worker-VIDEO_EDITOR', fix: ['Editing and saving work without it; planning, rendering, previews and suggestions need it.'] }); }
}
$('#folders').onclick = async () => { if (await openFolders(true)) { await loadEpisode(DATA.episodes[0] && (DATA.episodes.find(e => e.dir === store.get('ep')) || DATA.episodes[0]).dir); } };
$('#pickProject').onchange = async e => { await LOCAL.useFiles('project', e.target.files); $('#pickLibrary').click(); };
$('#pickLibrary').onchange = async e => { await LOCAL.useFiles('library', e.target.files); if (await openFolders(false)) await loadEpisode(DATA.episodes[0] && DATA.episodes[0].dir); };
$('#openEdl').onclick = async () => {
  if (window.showOpenFilePicker) {
    try { const [h] = await showOpenFilePicker({ id: 'apk-video-edl', types: [{ description: 'Edit decision list', accept: { 'text/plain': ['.edl'] } }] }); await openEdl(await h.getFile()); }
    catch (e) { if (e.name !== 'AbortError') problem(e, { subject: 'Open EDL' }); }
  } else $('#edlInput').click();
};
$('#edlInput').onchange = e => { if (e.target.files[0]) openEdl(e.target.files[0]); e.target.value = ''; };
$('#closeBtn').onclick = () => closeEditor();

(async () => {
  await connect();
  fillEpisodes();
  // where to open: the place in the URL, else where you left off (in the last episode you had open)
  const Q = new URLSearchParams(location.search), want = Q.get('ep');
  const first = DATA.episodes.find(e => e.num === want) || DATA.episodes.find(e => e.dir === store.get('ep')) || DATA.episodes[0];
  if (first) {
    $('#epSel').value = first.dir; await loadEpisode(first.dir);
    restorePos(Q.has('shot') || Q.has('t') ? { shot: +Q.get('shot') || null, t: Q.has('t') ? +Q.get('t') : null, tab: Q.get('tab'), key: +Q.get('key') || null }
                                           : store.get('pos:' + first.dir, null));
  }
  posReady = true; syncUrl();
  if (!first && LOCAL.project) $('#stage').textContent = 'No episodes in this project yet.';
  if (server) {
    try { if ((await API.op('job')).running) watchJob(); } catch (e) {}
    pollQueue(); setInterval(pollQueue, 2500);
  }
})();
