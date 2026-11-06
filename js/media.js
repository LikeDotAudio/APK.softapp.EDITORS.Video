// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
/* media.js — the pictures, voice and video the editor shows, read from the user's own folders. window.VideoMedia.

   THE MEDIA STAYS ON THIS COMPUTER: each file is read through the folder handles (js/localProject.js) and shown by an
   object URL; a picture's thumbnail and view are drawn in the browser (createImageBitmap → canvas → JPEG blob).
   Nothing is uploaded.

   url(path, kind) stays SYNCHRONOUS, so the editor's templates are unchanged: a path already read gives its object
   URL; one not read yet gives a placeholder (a transparent pixel carrying '#apk-media=<kind>:<path>') and is read in
   the background; then every element still holding the placeholder — src, href, poster, or a background-image in
   style — is given the real URL. Elements added later with a placeholder are caught too.

     const M = VideoMedia.create({ file: rel => L.file(rel), document, onProblem });
     M.url('Products/x.jpg')            // 'view': at most viewPx (1600) a side
     M.url('Products/x.jpg', 'thumb')   // lists and the timeline: at most thumbPx (360)
     await M.resolve(edl.voice, 'file', { fresh: true })   // the file itself: voice.wav, a render, a preview
   Plain script + CommonJS. */
(function (root) {
    'use strict';

    var PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    var MARK = '#apk-media=';

    /* encodeURIComponent leaves ! ' ( ) * as they are; a placeholder sits inside url("…") and src='…', so those go too. */
    function enc(path) {
        return encodeURIComponent(path).replace(/[!'()*]/g, function (c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); });
    }

    function placeholder(kind, path) {
        return PIXEL + MARK + kind + ':' + enc(path);
    }

    /* The (kind, path) a placeholder carries; a cache-buster the editor appended ('?v=…') is dropped. */
    function parse(text) {
        var s = String(text || ''), i = s.indexOf(MARK);
        if (i < 0) return null;
        var rest = s.slice(i + MARK.length).replace(/["')\s].*$/, '').replace(/\?.*$/, '');
        var c = rest.indexOf(':');
        if (c < 1) return null;
        try { return { kind: rest.slice(0, c), path: decodeURIComponent(rest.slice(c + 1)) }; } catch (e) { return null; }
    }

    /* Every placeholder in a piece of text (a style attribute may hold several background images). */
    var ALL = /data:image\/gif;base64,[A-Za-z0-9+/=]+#apk-media=([a-z]+):([^"')\s?]+)(\?[^"')\s]*)?/g;

    function create(o) {
        var doc = o.document || root.document;
        var known = {}, failed = {}, waiting = {}, queue = [], busy = 0, warned = {};
        var limit = o.parallel || 3, thumbPx = o.thumbPx || 360, viewPx = o.viewPx || 1600;
        function key(kind, path) { return kind + ':' + path; }

        function url(path, kind) {
            if (!path) return '';
            kind = kind || 'view';
            var k = key(kind, path);
            if (known[k]) return known[k];
            if (!failed[k]) want(kind, path);
            return placeholder(kind, path);
        }

        function want(kind, path, cb) {
            var k = key(kind, path);
            if (cb) (waiting[k] = waiting[k] || []).push(cb);
            if (waiting[k + '#busy'] || queue.some(function (q) { return q.k === k; })) return;
            queue.push({ k: k, kind: kind, path: path });
            pump();
        }

        function done(k, u, err) {
            delete waiting[k + '#busy'];
            if (u) known[k] = u; else failed[k] = err || 'not read';
            (waiting[k] || []).forEach(function (cb) { cb(u, err); });
            delete waiting[k];
        }

        function pump() {
            while (busy < limit && queue.length) {
                var q = queue.shift();
                busy++;
                waiting[q.k + '#busy'] = true;
                load(q.kind, q.path).then(function (u) { done(this.k, u); sweep(); }.bind(q), function (e) {
                    done(this.k, null, e && (e.detail || e.message));
                    problem(e && e.code || 'video_editor_not_found', e && (e.detail || e.message));
                }.bind(q)).then(function () { busy--; pump(); });
            }
        }

        var PDF = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="200">'
            + '<rect width="160" height="200" fill="#eee"/><text x="80" y="110" font-family="sans-serif" font-size="32" text-anchor="middle" fill="#888">PDF</text></svg>');

        /* One file → an object URL (pictures drawn smaller first). */
        async function load(kind, path) {
            var f = await o.file(path);
            if ((kind === 'thumb' || kind === 'view') && /\.pdf$/i.test(path)) return PDF;
            if (kind !== 'thumb' && kind !== 'view') return (o.URL || root.URL).createObjectURL(f);
            return (o.URL || root.URL).createObjectURL(await (o.shrink || shrink)(f, kind === 'thumb' ? thumbPx : viewPx));
        }

        async function shrink(f, px) {
            var bmp = await root.createImageBitmap(f);
            var s = Math.min(1, px / Math.max(bmp.width, bmp.height));
            if (s === 1) { bmp.close && bmp.close(); return f; }
            var w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
            var c = root.OffscreenCanvas ? new root.OffscreenCanvas(w, h) : Object.assign(doc.createElement('canvas'), { width: w, height: h });
            c.getContext('2d').drawImage(bmp, 0, 0, w, h);
            bmp.close && bmp.close();
            return c.convertToBlob ? c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
                : new Promise(function (res) { c.toBlob(res, 'image/jpeg', 0.85); });
        }

        function problem(code, detail) {
            if (warned[code]) return;
            warned[code] = true;
            if (o.onProblem) o.onProblem(code, detail);
        }

        /* Give every element still holding a known placeholder its url. */
        function fix(node) {
            ['src', 'href', 'poster'].forEach(function (a) {
                var v = node.getAttribute && node.getAttribute(a);
                var p = v && parse(v);
                if (p && known[key(p.kind, p.path)]) node.setAttribute(a, known[key(p.kind, p.path)]);
            });
            var st = node.getAttribute && node.getAttribute('style');
            if (st && st.indexOf(MARK) >= 0) {
                var next = st.replace(ALL, function (m, kind, enc) {
                    var path; try { path = decodeURIComponent(enc); } catch (e) { return m; }
                    return known[key(kind, path)] || m;
                });
                if (next !== st) node.setAttribute('style', next);
            }
        }

        function sweep(scope) {
            var s = scope || doc;
            if (!s || !s.querySelectorAll) return;
            if (s.getAttribute) fix(s);
            var list = s.querySelectorAll('[src*="apk-media="],[href*="apk-media="],[style*="apk-media="],[poster*="apk-media="]');
            for (var i = 0; i < list.length; i++) fix(list[i]);
        }

        if (doc && root.MutationObserver && !o.noObserver) {
            new root.MutationObserver(function (records) {
                records.forEach(function (r) { r.addedNodes && r.addedNodes.forEach(function (n) { if (n.nodeType === 1) sweep(n); }); });
            }).observe(doc.documentElement || doc, { childList: true, subtree: true });
        }

        /* The url, when it is read (a Promise). fresh: read again (voice.wav after a plan, a new render). */
        function resolve(path, kind, ro) {
            kind = kind || 'view';
            var k = key(kind, path);
            if (!path) return Promise.resolve('');
            if (ro && ro.fresh) {
                if (known[k] && known[k].indexOf('blob:') === 0) (o.URL || root.URL).revokeObjectURL(known[k]);
                delete known[k]; delete failed[k];
            }
            if (known[k]) return Promise.resolve(known[k]);
            delete failed[k];
            return new Promise(function (res, rej) {
                want(kind, path, function (u, err) { if (u) res(u); else rej(Object.assign(new Error(err || 'not read'), { code: 'video_editor_not_found', detail: err })); });
            });
        }

        /* Forget every URL (the folders changed). */
        function clear() {
            Object.keys(known).forEach(function (k) { if (known[k].indexOf('blob:') === 0) (o.URL || root.URL).revokeObjectURL(known[k]); delete known[k]; });
            Object.keys(failed).forEach(function (k) { delete failed[k]; });
            warned = {};
        }

        return { url: url, resolve: resolve, sweep: sweep, clear: clear, known: known, failed: failed };
    }

    var api = { create: create, placeholder: placeholder, parse: parse, PIXEL: PIXEL };
    root.VideoMedia = api;
    if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
