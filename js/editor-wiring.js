// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
/* editor-wiring.js — the episode editor's wiring (buttons, keys, sashes) and the folders, the worker and the host; it starts the editor (moved from editor.js as it was).
   A classic script, loaded after the one before it in index.html; it shares editor.js's globals. */
'use strict';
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
