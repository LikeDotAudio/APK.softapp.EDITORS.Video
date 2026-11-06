// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
/* edlFile.js — the saved file of an edit: a CMX 3600 EDL of the episode, with the editor's edits in a comment block.
   window.VideoEdl. The twin of the engine's SRC/engine/edl_file.py: either side reads what the other writes.

   CMX 3600 (as the engine's episode.edl): one clip per shot, each dissolving into the next over the episode's
   dissolve, the b-roll on V2, the voice on A1. What CMX cannot say — a shot's moves, its look, a beat's text, added
   shots, your order — rides in comment lines an NLE skips, documented and versioned:

       * APK-VIDEO-EDIT 1 <payload bytes>
       * <base64 of the UTF-8 JSON payload, 76 characters a line>
       * APK-VIDEO-EDIT-END

   payload = {format: "apk-video-edit", version: 1, episode: "<episode folder>", num: "<n>", edits: {beats, shots,
   add, order}} — edits.json's shape. Reopened, the payload's edits on the episode's edl.json give back the same edit.

     VideoEdl.build({ title, fps, dissolve, events, broll, duration, payload })   → the .edl text
     VideoEdl.parse(text)    → { payload | null, title, events: [{n, track, type, recIn, recOut, clip}] }
                               (throws { code: 'video_editor_edl_invalid', detail } for a block that does not read)
   Plain script + CommonJS. */
(function (root) {
    'use strict';

    var FORMAT = 'apk-video-edit', VERSION = 1;
    var BEGIN = '* APK-VIDEO-EDIT', END = '* APK-VIDEO-EDIT-END';
    var HEAD = /^\* APK-VIDEO-EDIT (\d+) (\d+)\s*$/;

    function invalid(detail) {
        var e = new Error(detail);
        e.code = 'video_editor_edl_invalid';
        e.detail = detail;
        return e;
    }

    /* JSON with its keys sorted, as edl_file.py writes it (sort_keys, no spaces). */
    function canon(v) {
        if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
        if (v && typeof v === 'object') {
            return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; })
                .map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
        }
        return v === undefined ? 'null' : JSON.stringify(v);
    }

    function utf8(s) { return new TextEncoder().encode(s); }
    function b64(bytes) {
        var bin = '';
        for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return (root.btoa || function (x) { return Buffer.from(x, 'binary').toString('base64'); })(bin);
    }
    function unb64(s) {
        var bin = (root.atob || function (x) { return Buffer.from(x, 'base64').toString('binary'); })(s);
        var out = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    function payload(episode, num, edits) {
        return { format: FORMAT, version: VERSION, episode: episode, num: String(num), edits: edits || {} };
    }

    function block(data) {
        var raw = utf8(canon(data)), text = b64(raw), lines = [BEGIN + ' ' + VERSION + ' ' + raw.length];
        for (var i = 0; i < text.length; i += 76) lines.push('* ' + text.slice(i, i + 76));
        lines.push(END);
        return lines;
    }

    /* Timecode as video.tc: hour 1 for the record side, 0 for the source side. */
    function tc(t, fps, hour) {
        var f = Math.round(t * fps) + (hour == null ? 1 : hour) * 3600 * fps;
        var p = function (n) { return (n < 10 ? '0' : '') + n; };
        return p(Math.floor(f / (3600 * fps))) + ':' + p(Math.floor(f / (60 * fps)) % 60) + ':' + p(Math.floor(f / fps) % 60) + ':' + p(f % fps);
    }
    function base(p) { return String(p || '').split('/').pop(); }
    function pad3(n) { return ('00' + n).slice(-3); }

    /* The CMX 3600 of the edit as it stands on the timeline, then the block. */
    function build(o) {
        var fps = o.fps || 30, d = Math.round((o.dissolve || 0) * fps), ev = o.events || [], br = o.broll || [];
        var name = function (e) { return base(e.shot) || base(e.src) || base((e.srcs || [])[0]) || (e.kind === 'card' ? 'card' : 'shot'); };
        var lines = ['TITLE: ' + String(o.title || '').slice(0, 60), 'FCM: NON-DROP FRAME', ''];
        ev.forEach(function (e, k) {
            var i = k + 1, rin = tc(e.start, fps), rout = tc(e.start + e.dur, fps);
            if (i === 1) {
                lines.push(pad3(i) + '  AX       V     C        ' + tc(0, fps, 0) + ' ' + tc(e.dur, fps, 0) + ' ' + rin + ' ' + rout,
                           '* FROM CLIP NAME: ' + name(e));
            } else {
                var prev = ev[k - 1];
                lines.push(pad3(i) + '  AX       V     C        ' + tc(prev.dur, fps, 0) + ' ' + tc(prev.dur, fps, 0) + ' ' + rin + ' ' + rin,
                           pad3(i) + '  AX       V     D    ' + pad3(d) + ' ' + tc(0, fps, 0) + ' ' + tc(e.dur, fps, 0) + ' ' + rin + ' ' + rout,
                           '* FROM CLIP NAME: ' + name(prev), '* TO CLIP NAME: ' + name(e));
            }
            lines.push('* COMMENT: ' + String(e.caption || e.title || '').slice(0, 120), '');
        });
        br.forEach(function (b, k) {
            lines.push(pad3(ev.length + k + 1) + '  AX       V2    C        ' + tc(0, fps, 0) + ' ' + tc(b.dur, fps, 0) + ' ' + tc(b.start, fps) + ' ' + tc(b.start + b.dur, fps),
                       '* FROM CLIP NAME: ' + name(b), '* COMMENT: b-roll ' + String(b.caption || '').slice(0, 100), '');
        });
        var total = o.duration || ev.reduce(function (m, e) { return Math.max(m, e.start + e.dur); }, 0);
        lines.push(pad3(ev.length + br.length + 1) + '  AX       A     C        ' + tc(0, fps, 0) + ' ' + tc(total, fps, 0) + ' ' + tc(0, fps) + ' ' + tc(total, fps),
                   '* FROM CLIP NAME: voice.wav', '');
        return lines.join('\n') + '\n' + block(o.payload).join('\n') + '\n';
    }

    function parseBlock(lines) {
        var start = -1, version = 0, size = 0;
        for (var i = 0; i < lines.length; i++) {
            var m = HEAD.exec(lines[i]);
            if (m) { start = i; version = +m[1]; size = +m[2]; break; }
        }
        if (start < 0) return null;
        if (version > VERSION) throw invalid('the EDL was saved by a newer editor (edit block version ' + version + '; this one reads ' + VERSION + ')');
        var chunks = [], ended = false;
        for (var j = start + 1; j < lines.length; j++) {
            if (lines[j].trim() === END) { ended = true; break; }
            if (lines[j].slice(0, 2) !== '* ') throw invalid('the edit block is broken: a line in it is not a comment');
            chunks.push(lines[j].slice(2).trim());
        }
        if (!ended) throw invalid('the edit block has no end line (* APK-VIDEO-EDIT-END): the file was cut short');
        var joined = chunks.join('');
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(joined)) throw invalid('the edit block is not base64');
        var raw = unb64(joined);
        if (raw.length !== size) throw invalid('the edit block holds ' + raw.length + ' bytes, its head says ' + size + ': the file was changed or cut short');
        var data;
        try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch (e) { throw invalid('the edit block is not JSON: ' + e.message); }
        if (!data || data.format !== FORMAT || !data.edits || typeof data.edits !== 'object' || Array.isArray(data.edits)) {
            throw invalid('the edit block is not an apk-video-edit payload');
        }
        return data;
    }

    var EVENT = /^(\d{3,})\s+(\S+)\s+(V2|V|A\d*|A)\s+(C|D)\s+(?:(\d{3})\s+)?(\d\d:\d\d:\d\d:\d\d)\s+(\d\d:\d\d:\d\d:\d\d)\s+(\d\d:\d\d:\d\d:\d\d)\s+(\d\d:\d\d:\d\d:\d\d)\s*$/;

    function parse(text) {
        var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
        var title = '', events = [], last = null;
        lines.forEach(function (l) {
            if (/^TITLE:/.test(l)) title = l.slice(6).trim();
            var m = EVENT.exec(l);
            if (m) { last = { n: +m[1], track: m[3], type: m[4], recIn: m[8], recOut: m[9], clip: '' }; events.push(last); return; }
            var c = /^\* (?:FROM|TO) CLIP NAME:\s*(.*)$/.exec(l);
            if (c && last) last.clip = c[1].trim();
        });
        return { payload: parseBlock(lines), title: title, events: events };
    }

    var api = { FORMAT: FORMAT, VERSION: VERSION, payload: payload, block: block, build: build, parse: parse, canon: canon, tc: tc };
    root.VideoEdl = api;
    if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
