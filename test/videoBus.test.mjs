// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
// The page's door to Worker-VIDEO_EDITOR (js/videoBus.js) on a fake bus, and what it shows from the user's own folders
// (js/media.js, js/localProject.js) and saves (js/edlFile.js), on fake folder handles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const VideoBus = require('../js/videoBus.js');
const VideoMedia = require('../js/media.js');
const VideoEdl = require('../js/edlFile.js');
const VideoLocal = require('../js/localProject.js');
const fs = require('node:fs');
const path = require('node:path');
const FIX = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures');
// the ESM twin of the bundle the page loads (window.APKContracts): the same Topics builders
const Contracts = await import('../vendor/apk-contracts/apk-contracts.mjs');

/* A bus that hands each published job to `worker` and delivers what it answers on the result topic. */
function fakeBus(worker) {
  const subs = [], sent = [];
  return {
    sent,
    subscribe(filter, cb) { subs.push({ filter, cb }); return () => {}; },
    publish(topic, job) {
      sent.push({ topic, job });
      const doc = worker && worker(job);
      if (doc) queueMicrotask(() => subs.filter(s => s.filter === topic.replace('outgoing/job', 'incoming/result'))
        .forEach(s => s.cb(topic.replace('outgoing/job', 'incoming/result'), JSON.stringify(doc))));
      return true;
    },
  };
}
const ok = (job, result) => ({ schema: 1, job_id: job.job_id, tool: 'EDITORS.Video', op: job.op, ok: true, result, error: null, problem: null });
const no = (job, error, problem) => ({ schema: 1, job_id: job.job_id, tool: 'EDITORS.Video', op: job.op, ok: false, result: null, error, problem });

test('the topics are the worker pair, built by the contracts', () => {
  const t = VideoBus.topicsFor(Contracts);
  assert.equal(t.job, 'APK.audio/System/Protocols/video_editor/outgoing/job');
  assert.equal(t.result, 'APK.audio/System/Protocols/video_editor/incoming/result');
  assert.equal(VideoBus.topicsFor(null), null);
});

test('an op is a job with its own job_id, and resolves with the result carrying it', async () => {
  const bus = fakeBus(job => ok(job, { dirs: ['A'], files: [], path: job.path }));
  const api = VideoBus.createClient({ bus, topics: VideoBus.topicsFor(Contracts) });
  const [a, b] = await Promise.all([api.op('ls', { path: 'X' }), api.op('ls', { path: 'Y' })]);
  assert.equal(a.path, 'X');
  assert.equal(b.path, 'Y');
  assert.notEqual(bus.sent[0].job.job_id, bus.sent[1].job.job_id);
  assert.equal(bus.sent[0].job.op, 'ls');
  assert.equal(api.pending(), 0);
});

test("another page's answer is not ours", async () => {
  let deliver;
  const bus = { subscribe(f, cb) { deliver = cb; }, publish() { return true; } };
  const api = VideoBus.createClient({ bus, topics: VideoBus.topicsFor(Contracts), timeoutMs: 50 });
  const p = api.op('ping');
  deliver('t', JSON.stringify({ job_id: 'someone-else', ok: true, result: {} }));
  deliver('t', 'not json');
  await assert.rejects(p, e => e.code === 'video_editor_no_answer');
});

test("a refusal throws the worker's problem code and its words", async () => {
  const bus = fakeBus(job => no(job, 'no such episode', 'video_editor_not_found'));
  const api = VideoBus.createClient({ bus, topics: VideoBus.topicsFor(Contracts) });
  await assert.rejects(api.op('episode', { ep: 'Episode 9 - Nope' }),
    e => e.code === 'video_editor_not_found' && e.detail === 'no such episode' && e.op === 'episode');
});

test('a silent worker is video_editor_no_answer', async () => {
  const api = VideoBus.createClient({ bus: fakeBus(null), topics: VideoBus.topicsFor(Contracts), timeoutMs: 30 });
  await assert.rejects(api.op('ping'), e => e.code === 'video_editor_no_answer');
  assert.equal(api.pending(), 0);
});

test('a run is answered with its id, then followed with status until it ends', async () => {
  let polls = 0;
  const bus = fakeBus(job => {
    if (job.op === 'preview') return ok(job, { run_id: 'r0123456789ab', state: 'running' });
    if (job.op === 'status') {
      polls++;
      return ok(job, polls < 3 ? { run_id: job.run_id, state: 'running', progress: 'rendering the preview' }
                               : { run_id: job.run_id, state: 'done', result: { url: '/api/files/video_editor/m/file/aa/x.mp4' } });
    }
  });
  const seen = [];
  const api = VideoBus.createClient({ bus, topics: VideoBus.topicsFor(Contracts) });
  const r = await api.run('preview', { ep: 'Episode 1 - A', shots: [] }, { pollMs: 1, firstPollMs: 1, onProgress: t => seen.push(t) });
  assert.equal(r.url, '/api/files/video_editor/m/file/aa/x.mp4');
  assert.equal(polls, 3);
  assert.deepEqual(seen, ['rendering the preview', 'rendering the preview']);
});

test('a failed run throws its own problem', async () => {
  const bus = fakeBus(job => job.op === 'video' ? ok(job, { run_id: 'r0123456789ab', state: 'running' })
    : ok(job, { run_id: job.run_id, state: 'failed', error: 'ffmpeg fell over', problem: 'video_editor_render_failed' }));
  const api = VideoBus.createClient({ bus, topics: VideoBus.topicsFor(Contracts) });
  await assert.rejects(api.run('video', { path: 'X/a.mp4' }, { pollMs: 1, firstPollMs: 1 }),
    e => e.code === 'video_editor_render_failed' && e.detail === 'ffmpeg fell over');
});

test('a placeholder carries its kind and path, quotes and brackets too, and drops a cache-buster', () => {
  const p = 'Products/M460 (1)/1976 - it\'s *big*.jpg';
  const ph = VideoMedia.placeholder('thumb', p);
  assert.ok(ph.startsWith(VideoMedia.PIXEL + '#apk-media=thumb:'));
  assert.doesNotMatch(ph.split('#')[1], /['()*"\s]/);
  assert.deepEqual(VideoMedia.parse(ph), { kind: 'thumb', path: p });
  assert.deepEqual(VideoMedia.parse(ph + '?v=123'), { kind: 'thumb', path: p });
  assert.equal(VideoMedia.parse('/api/files/video_editor/x.jpg'), null);
});

/* A tiny DOM: elements with attributes, and querySelectorAll on the attribute-contains selectors media.js uses. */
function fakeDoc() {
  const nodes = [];
  const mk = (attrs) => {
    const n = { nodeType: 1, attrs: { ...attrs }, getAttribute(a) { return this.attrs[a] ?? null; }, setAttribute(a, v) { this.attrs[a] = v; } };
    nodes.push(n); return n;
  };
  return { mk, querySelectorAll: () => nodes.filter(n => Object.values(n.attrs).some(v => String(v).includes('apk-media='))) };
}

test('url() is synchronous: a placeholder now, the local object URL once read, in src and in style', async () => {
  const read = [];
  const doc = fakeDoc();
  const M = VideoMedia.create({
    document: doc, noObserver: true, URL: { createObjectURL: f => 'blob:' + f.name, revokeObjectURL() {} },
    file: async p => { read.push(p); return { name: p }; }, shrink: async (f, px) => ({ name: f.name + '@' + px }),
  });
  const a = M.url('Photos/a.jpg', 'thumb'), b = M.url('Photos/b.jpg');
  M.url('Photos/a.jpg', 'thumb');                                   // read once
  const img = doc.mk({ src: a }), box = doc.mk({ style: `background-image:url("${a}"),url("${b}")` });
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(read, ['Photos/a.jpg', 'Photos/b.jpg']);
  assert.equal(img.getAttribute('src'), 'blob:Photos/a.jpg@360');
  assert.equal(box.getAttribute('style'), 'background-image:url("blob:Photos/a.jpg@360"),url("blob:Photos/b.jpg@1600")');
  assert.equal(M.url('Photos/a.jpg', 'thumb'), 'blob:Photos/a.jpg@360');
});

test('a file that is not there is said once and not read again and again', async () => {
  const problems = [];
  let calls = 0;
  const M = VideoMedia.create({
    document: fakeDoc(), noObserver: true, onProblem: code => problems.push(code),
    file: async p => { calls++; throw Object.assign(new Error('gone'), { code: 'video_editor_not_found', detail: p + ' is not there' }); },
  });
  M.url('a.jpg'); M.url('b.jpg');
  await new Promise(r => setTimeout(r, 5));
  M.url('a.jpg');
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(problems, ['video_editor_not_found']);
  assert.equal(calls, 2);
});

test('resolve() gives the file itself (voice, render, preview); a PDF thumbnail is a drawn label', async () => {
  const M = VideoMedia.create({ document: fakeDoc(), noObserver: true, URL: { createObjectURL: f => 'blob:' + f.name, revokeObjectURL() {} },
                                file: async p => ({ name: p }) });
  assert.equal(await M.resolve('SHOW/Episode 1/video/voice.wav', 'file'), 'blob:SHOW/Episode 1/video/voice.wav');
  assert.match(await M.resolve('Docs/manual.pdf', 'thumb'), /^data:image\/svg\+xml,/);
  assert.equal(await M.resolve(''), '');
});

test('the saved EDL: CMX 3600 events, and the edit back from what the engine (Python) wrote', () => {
  const edits = JSON.parse(fs.readFileSync(path.join(FIX, 'edits.json'), 'utf8'));
  const got = VideoEdl.parse(fs.readFileSync(path.join(FIX, 'from-python.edl'), 'utf8'));
  assert.deepEqual(got.payload.edits, edits);
  assert.equal(got.payload.episode, 'Episode 1 - First Light');
  assert.equal(got.events[0].clip, '001-aca1675039442741.mp4');
});

test('the page writes the EDL the fixture holds (which the engine reads back: SRC/tests)', () => {
  const edits = JSON.parse(fs.readFileSync(path.join(FIX, 'edits.json'), 'utf8'));
  const t = JSON.parse(fs.readFileSync(path.join(FIX, 'timeline.json'), 'utf8'));
  const text = VideoEdl.build(Object.assign(t, { payload: VideoEdl.payload('Episode 1 - First Light', '1', edits) }));
  assert.equal(text, fs.readFileSync(path.join(FIX, 'from-js.edl'), 'utf8'));
  const back = VideoEdl.parse(text);
  assert.deepEqual(back.payload.edits, edits);
  assert.deepEqual(back.events.map(e => [e.track, e.type, e.recIn]),
    [['V', 'C', '01:00:00:00'], ['V', 'C', '01:00:07:27'], ['V', 'D', '01:00:07:27'], ['V2', 'C', '01:00:09:00'], ['A', 'C', '01:00:00:00']]);
});

test('a broken block is video_editor_edl_invalid; a plain CMX list has no edit', () => {
  const lines = VideoEdl.block(VideoEdl.payload('E', '1', { x: 'y'.repeat(300) }));
  for (const bad of [lines.slice(0, -1), [lines[0]].concat(lines.slice(2)), ['* APK-VIDEO-EDIT 9 4', '* AAAA', '* APK-VIDEO-EDIT-END']]) {
    assert.throws(() => VideoEdl.parse(bad.join('\n')), e => e.code === 'video_editor_edl_invalid');
  }
  assert.equal(VideoEdl.parse('TITLE: from another NLE\n').payload, null);
});

/* A folder as the File System Access API hands it over, from a plain object tree: {name: string | {…}}. */
function fakeDir(name, tree, mtimes = {}, at = '') {
  return {
    name, kind: 'directory',
    async getDirectoryHandle(n, o) {
      if (!(n in tree)) { if (o && o.create) tree[n] = {}; else throw Object.assign(new Error(n), { name: 'NotFoundError' }); }
      if (typeof tree[n] !== 'object') throw new Error('not a folder');
      return fakeDir(n, tree[n], mtimes, at + n + '/');
    },
    async getFileHandle(n, o) {
      if (!(n in tree)) { if (o && o.create) tree[n] = ''; else throw Object.assign(new Error(n), { name: 'NotFoundError' }); }
      const file = () => ({ name: n, lastModified: mtimes[at + n] || 1000, text: async () => tree[n] });
      return { name: n, kind: 'file', getFile: async () => file(), createWritable: async () => ({ write: async t => { tree[n] = t; }, close: async () => {} }) };
    },
    async *values() { for (const [n, v] of Object.entries(tree)) yield { name: n, kind: typeof v === 'object' ? 'directory' : 'file' }; },
    async queryPermission() { return 'granted'; },
    async resolve(fh) { return ['Episode 2 - Second Wind', fh.name]; },
  };
}

test('the project and the library are read from the folders, as the engine names them', async () => {
  const project = { 'style.json': JSON.stringify({ project: { mount: 'SHOW', strip_prefixes: ['old/'] } }),
    'Episode 10 - Ten': {}, 'Episode 2 - Second Wind': { 'edl.json': '{"events":[]}', 'edits.json': '{"from":"json"}',
      'Episode 2 - Second Wind.edl': 'TITLE: x\n' + VideoEdl.block(VideoEdl.payload('Episode 2 - Second Wind', '2', { from: 'edl' })).join('\n'),
      'Episode 2 - Second Wind.mp4': 'v', history: { '20261101-101010': { 'delta.json': '{"summary":"2 changed"}' } } },
    notes: 'x' };
  const library = { Photos: { 'b.JPG': 'b', 'a.jpg': 'a', '_hidden.jpg': 'h', 'x.txt': 't', Rooms: {} } };
  const win = { showDirectoryPicker: async o => o.id.endsWith('project') ? fakeDir('MyShow', project, { 'Episode 2 - Second Wind/Episode 2 - Second Wind.edl': 2000 }) : fakeDir('lib', library),
                VideoEdl, indexedDB: null };
  const L = VideoLocal.create({ window: win, edl: VideoEdl });
  assert.equal(await L.pick('project'), true);
  await L.pick('library');
  assert.equal(L.mount, 'SHOW');
  const eps = await L.episodes();
  assert.deepEqual(eps.map(e => e.num), ['2', '10']);                  // numbers as numbers
  assert.equal(eps[0].video, 'SHOW/Episode 2 - Second Wind/Episode 2 - Second Wind.mp4');
  const ep = await L.episode('Episode 2 - Second Wind');
  assert.deepEqual([ep.edits, ep.saved], [{ from: 'edl' }, 'Episode 2 - Second Wind.edl']);   // the newer file wins
  assert.deepEqual(await L.ls('Photos'), { path: 'Photos', dirs: ['Rooms'], files: ['a.jpg', 'b.JPG'], offset: 0, total: 2 });
  assert.equal((await L.history('Episode 2 - Second Wind')).history[0].summary, '2 changed');
  assert.equal((await L.file('old/SHOW/Episode 2 - Second Wind/edl.json')).name, 'edl.json');   // a stripped prefix
  assert.equal((await L.file('Photos/a.jpg')).name, 'a.jpg');
  await assert.rejects(L.file('../etc/passwd'), e => e.code === 'video_editor_not_found');
  await assert.rejects(L.episode('../x'), e => e.code === 'video_editor_not_found');
  await L.writeTitle('2', '  Second   Wind ');
  assert.equal(JSON.parse(project['titles.json'])['2'], 'Second Wind');
});

test('Save writes the EDL into the episode folder, keeping the one it replaces in history/', async () => {
  const ep = { 'Episode 2 - Second Wind.edl': 'OLD' };
  const project = { 'style.json': '{}', 'Episode 2 - Second Wind': ep };
  let asked = 0;
  const dir = fakeDir('MyShow', project);
  const win = { showDirectoryPicker: async () => dir, indexedDB: null,
                showSaveFilePicker: async o => { asked++; assert.equal(o.suggestedName, 'Episode 2 - Second Wind.edl');
                                                  return (await dir.getDirectoryHandle('Episode 2 - Second Wind')).getFileHandle(o.suggestedName, { create: true }); } };
  const L = VideoLocal.create({ window: win, edl: VideoEdl });
  await L.pick('project');
  const r = await L.saveEdl('Episode 2 - Second Wind', 'NEW');
  assert.equal(r.how, 'file'); assert.equal(r.inEpisode, true);
  assert.equal(ep['Episode 2 - Second Wind.edl'], 'NEW');
  const kept = Object.values(ep.history)[0];
  assert.equal(kept['Episode 2 - Second Wind.edl'], 'OLD');
  await L.saveEdl('Episode 2 - Second Wind', 'NEWER', { handle: r.handle });
  assert.equal(asked, 1);                                              // the same file after the first time
});

test('no showDirectoryPicker: video_editor_no_folder_access; a webkitdirectory FileList reads, read-only', async () => {
  const L = VideoLocal.create({ window: { indexedDB: null }, edl: VideoEdl });
  assert.equal(L.hasPicker, false);
  await assert.rejects(L.pick('project'), e => e.code === 'video_editor_no_folder_access');
  const f = (p, t) => ({ webkitRelativePath: p, name: p.split('/').pop(), lastModified: 1, text: async () => t });
  await L.useFiles('project', [f('MyShow/style.json', '{}'), f('MyShow/Episode 1 - One/edl.json', '{"events":[]}')]);
  assert.equal(L.mount, 'MyShow');
  assert.deepEqual((await L.episodes()).map(e => [e.num, e.planned]), [['1', true]]);
  await assert.rejects(L.writeTitle('1', 'x'), e => e.code === 'video_editor_save_failed');
});
