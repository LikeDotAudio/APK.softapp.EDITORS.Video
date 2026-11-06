// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
/* localProject.js — the project and the library, read from the user's own computer. window.VideoLocal.

   THE MEDIA STAYS ON THIS COMPUTER. The page opens two folders with the File System Access API
   (showDirectoryPicker): the PROJECT (style.json + one folder per episode; read-write, the EDL is saved there) and
   the LIBRARY (the picture archive; read-only). Their handles are kept in IndexedDB, so opening the editor again only
   asks for permission. Every picture, voice and video is read as a File and shown through an object URL; nothing is
   uploaded. Where the browser has no showDirectoryPicker (Firefox, Safari), folders can still be read through
   <input type=file webkitdirectory> — read-only, and Save then downloads the EDL.

   Names are the engine's (SRC/engine/paths.py): '<mount>/Episode …/…' is in the project (mount: style.json
   project.mount, else the project folder's name; project.strip_prefixes come off first), anything else is a library
   path. What only reads the project is done here, as the engine's ops.py does it on a disk:

     const L = VideoLocal.create({ idb: indexedDB });
     await L.restore()            → { project: 'granted'|'prompt'|'none', library: … }
     await L.pick('project')      // a user gesture: showDirectoryPicker; L.reconnect() asks permission again
     await L.episodes()           → [{num, dir, title, planned, video, video_time, edl_time}]
     await L.episode(dir)         → {…, edl, edits, edl_delta, saved}  (edits: newest saved EDL block or edits.json)
     await L.ls(path, offset, limit), L.delta(dir), L.history(dir)
     await L.file(rel)            → File;  L.saveEdl(dir, text, {handle}) → {name, path, handle, how}
     await L.writeTitle(num, title)
   Faults throw { code, detail }: video_editor_no_folder_access, video_editor_permission_denied,
   video_editor_not_found, video_editor_save_failed, video_editor_edl_invalid. Plain script + CommonJS. */
(function (root) {
    'use strict';

    var DB = 'apk-video-editor', STORE = 'handles';
    var EPISODE = /^Episode ([\d.]+) - (.*)$/;
    var IMG = /\.(jpe?g|png|pdf)$/i;

    function fault(code, detail) { var e = new Error(detail); e.code = code; e.detail = detail; return e; }

    function natural(a, b) {         // ops._sorted_dirs: numbers compared as numbers
        var x = String(a).split(/(\d+(?:\.\d+)?)/), y = String(b).split(/(\d+(?:\.\d+)?)/);
        for (var i = 0; i < Math.min(x.length, y.length); i++) {
            if (x[i] === y[i]) continue;
            var nx = /^\d/.test(x[i]) ? parseFloat(x[i]) : null, ny = /^\d/.test(y[i]) ? parseFloat(y[i]) : null;
            if (nx !== null && ny !== null && nx !== ny) return nx - ny;
            return x[i] < y[i] ? -1 : 1;
        }
        return x.length - y.length;
    }
    function lower(a, b) { var x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
    function stamp(d) {
        var p = function (n) { return (n < 10 ? '0' : '') + n; };
        return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
    }

    /* A folder as the page sees it: a FileSystemDirectoryHandle, or (fallback) the FileList of a webkitdirectory input. */
    function fromHandle(h) {
        var dirs = {};
        async function dir(parts) {
            var key = parts.join('/');
            if (dirs[key]) return dirs[key];
            var d = h;
            for (var i = 0; i < parts.length; i++) d = await d.getDirectoryHandle(parts[i]);
            return (dirs[key] = d);
        }
        return {
            name: h.name, writable: true, handle: h,
            async file(parts) { return (await (await dir(parts.slice(0, -1))).getFileHandle(parts[parts.length - 1])).getFile(); },
            async list(parts) {
                var out = [], d = await dir(parts);
                for await (var entry of d.values()) out.push({ name: entry.name, dir: entry.kind === 'directory' });
                return out;
            },
            async write(parts, text, o) {
                var d = await dir(parts.slice(0, -1).filter(Boolean));
                var fh = await d.getFileHandle(parts[parts.length - 1], { create: true });
                var w = await fh.createWritable();
                await w.write(text); await w.close();
                return fh;
            },
            async mkdirs(parts) {
                var d = h;
                for (var i = 0; i < parts.length; i++) d = await d.getDirectoryHandle(parts[i], { create: true });
                return d;
            },
            dir: dir,
            reset() { dirs = {}; },
        };
    }

    function fromFiles(files) {          // <input webkitdirectory>: read-only
        var byPath = {}, top = '';
        Array.prototype.forEach.call(files, function (f) {
            var parts = (f.webkitRelativePath || f.name).split('/');
            top = parts[0];
            byPath[parts.slice(1).join('/')] = f;
        });
        var none = function (p) { return fault('video_editor_not_found', p + ' is not in the folder opened'); };
        return {
            name: top, writable: false,
            async file(parts) { var f = byPath[parts.join('/')]; if (!f) throw none(parts.join('/')); return f; },
            async list(parts) {
                var pre = parts.length ? parts.join('/') + '/' : '', seen = {}, out = [];
                Object.keys(byPath).forEach(function (p) {
                    if (pre && p.indexOf(pre) !== 0) return;
                    var rest = p.slice(pre.length).split('/');
                    if (!seen[rest[0]]) { seen[rest[0]] = 1; out.push({ name: rest[0], dir: rest.length > 1 }); }
                });
                if (pre && !out.length) throw none(parts.join('/'));
                return out;
            },
            async write() { throw fault('video_editor_save_failed', 'this folder was opened read-only (the browser has no File System Access API)'); },
        };
    }

    function create(o) {
        o = o || {};
        var win = o.window || root;
        var idb = o.idb || win.indexedDB;
        var EdlLib = o.edl || win.VideoEdl;
        var folders = { project: null, library: null }, saved = { project: null, library: null };
        var style = null, mount = '', strip = [];

        function db() {
            return new Promise(function (res, rej) {
                if (!idb) return rej(new Error('no IndexedDB'));
                var r = idb.open(DB, 1);
                r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
                r.onsuccess = function () { res(r.result); };
                r.onerror = function () { rej(r.error); };
            });
        }
        async function keep(key, value) {
            try {
                var d = await db();
                await new Promise(function (res, rej) { var t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(value, key); t.oncomplete = res; t.onerror = function () { rej(t.error); }; });
            } catch (e) { /* not kept: the folder is asked for again next time */ }
        }
        async function kept(key) {
            try {
                var d = await db();
                return await new Promise(function (res) { var r = d.transaction(STORE).objectStore(STORE).get(key); r.onsuccess = function () { res(r.result || null); }; r.onerror = function () { res(null); }; });
            } catch (e) { return null; }
        }

        var hasPicker = typeof win.showDirectoryPicker === 'function';

        async function readStyle() {
            style = null; mount = folders.project ? folders.project.name : ''; strip = [];
            if (!folders.project) return;
            try { style = JSON.parse(await (await folders.project.file(['style.json'])).text()); }
            catch (e) { throw fault('video_editor_project_missing', 'the project folder "' + folders.project.name + '" has no style.json: open the project folder itself'); }
            var p = (style && style.project) || {};
            mount = String(p.mount || folders.project.name);
            strip = (p.strip_prefixes || []).filter(function (x) { return typeof x === 'string' && x; });
        }

        async function permission(h, ask) {
            if (!h.queryPermission) return 'granted';
            var mode = { mode: 'readwrite' };
            var st = await h.queryPermission(mode);
            if (st === 'prompt' && ask) st = await h.requestPermission(mode);
            return st;
        }

        /* The folders kept from last time, without asking (asking needs a click: reconnect()). */
        async function restore() {
            var out = {};
            for (var which of ['project', 'library']) {
                var h = await kept(which);
                saved[which] = h;
                if (!h) { out[which] = 'none'; continue; }
                var st = await permission(h, false);
                if (st === 'granted') folders[which] = fromHandle(h);
                out[which] = st;
            }
            if (folders.project) await readStyle();
            return out;
        }

        async function reconnect() {
            for (var which of ['project', 'library']) {
                if (folders[which] || !saved[which]) continue;
                var st = await permission(saved[which], true);
                if (st !== 'granted') throw fault('video_editor_permission_denied', 'the browser was not allowed to read the ' + which + ' folder "' + saved[which].name + '"');
                folders[which] = fromHandle(saved[which]);
            }
            if (folders.project) await readStyle();
        }

        async function pick(which) {
            if (!hasPicker) throw fault('video_editor_no_folder_access', 'this browser cannot open a folder for reading and writing (no showDirectoryPicker)');
            var h;
            try { h = await win.showDirectoryPicker({ id: 'apk-video-' + which, mode: which === 'project' ? 'readwrite' : 'read' }); }
            catch (e) {
                if (e && e.name === 'AbortError') return false;
                throw fault('video_editor_permission_denied', (e && e.message) || String(e));
            }
            folders[which] = fromHandle(h); saved[which] = h;
            await keep(which, h);
            if (which === 'project') await readStyle();
            return true;
        }

        /* The fallback: a FileList from <input type=file webkitdirectory>. */
        async function useFiles(which, files) {
            folders[which] = fromFiles(files);
            if (which === 'project') await readStyle();
        }

        function need(which) {
            if (!folders[which]) throw fault(which === 'project' ? 'video_editor_project_missing' : 'video_editor_no_folder_access', 'open the ' + which + ' folder first');
            return folders[which];
        }

        /* A page name → the folder it is in and its parts (paths.full). */
        function locate(rel) {
            var r = String(rel || '');
            for (var i = 0; i < strip.length; i++) if (r.indexOf(strip[i]) === 0) { r = r.slice(strip[i].length); break; }
            var parts = r.split('/').filter(Boolean);
            if (parts.some(function (p) { return p === '..' || p === '.'; })) throw fault('video_editor_not_found', rel + ' points outside the project and the library');
            if (mount && parts[0] === mount) return { where: 'project', parts: parts.slice(1) };
            return { where: 'library', parts: parts };
        }

        async function file(rel) {
            var at = locate(rel);
            try { return await need(at.where).file(at.parts); }
            catch (e) { if (e.code) throw e; throw fault('video_editor_not_found', rel + ' is not in the ' + at.where + ' folder'); }
        }
        async function text(where, parts) { return (await need(where).file(parts)).text(); }
        async function json(where, parts, dflt) { try { return JSON.parse(await text(where, parts)); } catch (e) { return dflt; } }
        async function mtime(where, parts) { try { return (await need(where).file(parts)).lastModified / 1000; } catch (e) { return 0; } }

        async function episodes() {
            var P = need('project'), out = [];
            var names = (await P.list([])).filter(function (e) { return e.dir && EPISODE.test(e.name); }).map(function (e) { return e.name; }).sort(natural);
            for (var d of names) {
                var m = EPISODE.exec(d), video = await mtime('project', [d, d + '.mp4']), edl = await mtime('project', [d, 'edl.json']);
                out.push({ num: m[1], dir: d, title: m[2], planned: edl > 0, video: video ? mount + '/' + d + '/' + d + '.mp4' : null,
                           video_time: video, edl_time: edl });
            }
            return out;
        }

        function episodeParts(dir) {
            if (!EPISODE.test(String(dir || '')) || /[\/\\]/.test(dir)) throw fault('video_editor_not_found', 'no such episode: ' + dir);
            return [dir];
        }

        /* The edits, as the engine takes them (edl_file.edits_for): the newest of the saved EDLs that carry a block,
           and edits.json. */
        async function editsOf(dir) {
            var cands = [];
            for (var name of [dir + '.edl', 'episode.edl', 'edits.json']) {
                try { var f = await need('project').file([dir, name]); cands.push({ name: name, f: f }); } catch (e) { /* not there */ }
            }
            cands.sort(function (a, b) { return b.f.lastModified - a.f.lastModified; });
            for (var c of cands) {
                var t = await c.f.text();
                if (c.name === 'edits.json') { try { return { edits: JSON.parse(t), from: c.name }; } catch (e) { continue; } }
                var got = EdlLib.parse(t).payload;
                if (got) return { edits: got.edits, from: c.name };
            }
            return { edits: {}, from: null };
        }

        async function episode(dir) {
            var parts = episodeParts(dir), m = EPISODE.exec(dir);
            try { await need('project').list(parts); } catch (e) { throw fault('video_editor_not_found', 'no such episode: ' + dir); }
            var ed = await editsOf(dir), video = await mtime('project', [dir, dir + '.mp4']);
            var edl = await json('project', [dir, 'edl.json'], null);
            return { num: m[1], dir: dir, title: m[2], edl: edl, edits: ed.edits, saved: ed.from,
                     edl_delta: await json('project', [dir, 'edl_delta.json'], null),
                     video: video ? mount + '/' + dir + '/' + dir + '.mp4' : null, video_time: video,
                     edl_time: edl ? await mtime('project', [dir, 'edl.json']) : 0 };
        }

        async function ls(path, offset, limit) {
            var rel = String(path || '').replace(/^\/+|\/+$/g, ''), parts = rel.split('/').filter(Boolean), list;
            if (parts.some(function (p) { return p === '..'; })) throw fault('video_editor_not_found', 'no such folder');
            try { list = await need('library').list(parts); } catch (e) { if (e.code === 'video_editor_no_folder_access') throw e; throw fault('video_editor_not_found', 'no such folder'); }
            list = list.filter(function (e) { return !/^[._]/.test(e.name) && e.name !== '__pycache__'; }).sort(function (a, b) { return lower(a.name, b.name); });
            var files = list.filter(function (e) { return !e.dir && IMG.test(e.name); }).map(function (e) { return e.name; });
            offset = Math.max(0, offset | 0); limit = Math.max(1, limit || files.length || 1);
            return { path: rel, dirs: list.filter(function (e) { return e.dir; }).map(function (e) { return e.name; }),
                     files: files.slice(offset, offset + limit), offset: offset, total: files.length };
        }

        async function delta(dir) { return json('project', episodeParts(dir).concat('edl_delta.json'), {}); }

        async function history(dir, limit) {
            var parts = episodeParts(dir).concat('history'), list = [];
            try { list = await need('project').list(parts); } catch (e) { return { history: [] }; }
            var stamps = list.filter(function (e) { return e.dir; }).map(function (e) { return e.name; }).sort().reverse().slice(0, limit || 40);
            var out = [];
            for (var ts of stamps) {
                var files = (await need('project').list(parts.concat(ts))).map(function (e) { return e.name; }).sort();
                var dl = await json('project', parts.concat(ts, 'delta.json'), null);
                out.push({ stamp: ts, files: files, summary: (dl || {}).summary || '', delta: dl });
            }
            return { history: out };
        }

        /* Save the episode's EDL. In the project's episode folder (default <episode>.edl), through showSaveFilePicker the
           first time and the same file after; the file it replaces is kept in history/<time>/ first (edl_history.py's
           archive_edits does the same on a disk). No picker, or a read-only folder: a download. */
        async function saveEdl(dir, edlText, so) {
            so = so || {};
            var name = dir + '.edl', P = folders.project, fh = so.handle || null;
            try {
                if (!fh && P && P.writable && typeof win.showSaveFilePicker === 'function') {
                    var start = await P.dir([dir]);
                    try {
                        fh = await win.showSaveFilePicker({ suggestedName: name, startIn: start, id: 'apk-video-edl',
                            types: [{ description: 'Edit decision list (CMX 3600)', accept: { 'text/plain': ['.edl'] } }] });
                    } catch (e) { if (e && e.name === 'AbortError') return { how: 'cancelled' }; throw e; }
                }
                if (fh) {
                    var path = P && P.handle && P.handle.resolve ? await P.handle.resolve(fh) : null;
                    if (path && path.length === 2 && path[0] === dir) {      // in the episode folder: keep the old one
                        try {
                            var old = await (await fh.getFile()).text();
                            if (old) { var h = await P.mkdirs([dir, 'history', stamp(new Date())]); var k = await h.getFileHandle(fh.name, { create: true }); var kw = await k.createWritable(); await kw.write(old); await kw.close(); }
                        } catch (e) { /* a new file: nothing to keep */ }
                    }
                    var w = await fh.createWritable();
                    await w.write(edlText); await w.close();
                    return { how: 'file', name: fh.name, handle: fh, path: path ? path.join('/') : null, inEpisode: !!(path && path.length === 2 && path[0] === dir) };
                }
            } catch (e) {
                if (e && e.code) throw e;
                throw fault(e && e.name === 'NotAllowedError' ? 'video_editor_permission_denied' : 'video_editor_save_failed', (e && e.message) || String(e));
            }
            var doc = win.document, a = doc.createElement('a');
            a.href = win.URL.createObjectURL(new Blob([edlText], { type: 'text/plain' }));
            a.download = name; doc.body.appendChild(a); a.click(); a.remove();
            setTimeout(function () { win.URL.revokeObjectURL(a.href); }, 5000);
            return { how: 'download', name: name };
        }

        async function writeTitle(num, title) {
            var P = need('project');
            if (!P.writable) throw fault('video_editor_save_failed', 'the project folder was opened read-only');
            var t = await json('project', ['titles.json'], {});
            t[String(num)] = String(title).replace(/\s+/g, ' ').trim().slice(0, 120);
            try { await P.write(['titles.json'], JSON.stringify(t, null, 1)); }
            catch (e) { throw fault('video_editor_save_failed', (e && e.message) || String(e)); }
            return { ok: true };
        }

        return {
            hasPicker: hasPicker, restore: restore, reconnect: reconnect, pick: pick, useFiles: useFiles,
            get project() { return folders.project; }, get library() { return folders.library; },
            get mount() { return mount; }, get style() { return style; }, saved: saved,
            locate: locate, file: file, episodes: episodes, episode: episode, ls: ls, delta: delta, history: history,
            saveEdl: saveEdl, writeTitle: writeTitle,
        };
    }

    var api = { create: create, natural: natural, stamp: stamp, fromFiles: fromFiles };
    root.VideoLocal = api;
    if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
