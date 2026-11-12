// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
/* editor-saving.js — the episode editor's library picker, rendered preview, saving and building, what changed and the checklist (moved from editor.js as they were).
   A classic script, loaded after the one before it in index.html; it shares editor.js's globals. */
'use strict';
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
