// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
/* videoBus.js — the editor's one door to its worker. window.VideoBus.

   The page used to fetch('/api/…') from editor.py. Now each of those is an op sent to Worker-VIDEO_EDITOR:

     publish  APK.audio/System/Protocols/video_editor/outgoing/job     {job_id, op, …fields}
     read     APK.audio/System/Protocols/video_editor/incoming/result  the document carrying that job_id:
              {schema, job_id, tool, op, ok, result, error, problem, elapsed_ms}

   Both topics come from APKContracts.Topics (the caller builds them: topicsFor(contracts)), never spelled here.

     const api = VideoBus.createClient({ bus, topics: VideoBus.topicsFor(APKContracts) });
     const r = await api.op('ls', { path: 'Products', limit: 50 });     // the result, or a thrown problem
     const p = await api.run('preview', { ep, shots }, { onProgress })    // a run: answered with a run_id, then
                                                                          // followed with status until it ends
   A refusal throws { code, detail, op } — code is the worker's problem code (contracts/problems/problems.json),
   video_editor_no_answer when nothing comes back in time — so the page hands it to APKSoftapp.showProblem.
   Plain script for the page, CommonJS for node --test. */
(function (root) {
    'use strict';

    var TOKEN = 'video_editor';

    function topicsFor(C) {
        if (!C || !C.Topics || !C.Topics.protocols) return null;
        return {
            job: C.Topics.protocols.topic({ proto: TOKEN, path: ['outgoing', 'job'] }),
            result: C.Topics.protocols.topic({ proto: TOKEN, path: ['incoming', 'result'] })
        };
    }

    function problemOf(code, detail, op) {
        var e = new Error(detail || code);
        e.code = code;
        e.detail = detail || '';
        e.op = op || '';
        return e;
    }

    function createClient(opts) {
        var bus = opts.bus, topics = opts.topics;
        if (!bus || !topics) throw problemOf('bus_missing', 'no bus or no topics for the video editor');
        var timeoutMs = opts.timeoutMs || 30000;
        var setT = opts.setTimeout || root.setTimeout.bind(root), clearT = opts.clearTimeout || root.clearTimeout.bind(root);
        var prefix = opts.idPrefix || ('ve-' + Math.random().toString(16).slice(2, 10));
        var seq = 0, pending = {};

        bus.subscribe(topics.result, function (topic, text) {
            var doc;
            try { doc = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return; }
            if (!doc || typeof doc.job_id !== 'string') return;
            var p = pending[doc.job_id];
            if (!p) return;                                   // another page's answer
            delete pending[doc.job_id];
            clearT(p.timer);
            if (doc.ok) p.resolve(doc.result);
            else p.reject(problemOf(doc.problem || 'bad_input', doc.error || 'the worker refused the job', doc.op || p.op));
        }, { qos: 1 });

        function op(name, fields, o) {
            o = o || {};
            var jobId = prefix + '-' + (++seq) + '-' + Date.now().toString(36);
            var job = { job_id: jobId, op: name };
            if (fields) for (var k in fields) if (Object.prototype.hasOwnProperty.call(fields, k)) job[k] = fields[k];
            return new Promise(function (resolve, reject) {
                var timer = setT(function () {
                    if (!pending[jobId]) return;
                    delete pending[jobId];
                    reject(problemOf('video_editor_no_answer', 'no answer to ' + name + ' in ' + Math.round((o.timeoutMs || timeoutMs) / 1000) + ' s', name));
                }, o.timeoutMs || timeoutMs);
                pending[jobId] = { resolve: resolve, reject: reject, timer: timer, op: name };
                try {
                    var sent = bus.publish(topics.job, job, { retain: false, qos: 1 });
                    if (sent && typeof sent.then === 'function') sent.then(null, function (e) { fail(e); });
                } catch (e) { fail(e); }
                function fail(e) {
                    if (!pending[jobId]) return;
                    delete pending[jobId];
                    clearT(timer);
                    reject(problemOf('publish_failed', (e && e.message) || String(e), name));
                }
            });
        }

        /* A run: the op answers {run_id}; status is asked every pollMs until the run is done (its result) or failed
           (thrown with the run's own problem). onProgress hears the run's progress text. */
        function run(name, fields, o) {
            o = o || {};
            var pollMs = o.pollMs || 1500;
            return op(name, fields).then(function (started) {
                return new Promise(function (resolve, reject) {
                    function poll() {
                        op('status', { run_id: started.run_id }).then(function (st) {
                            if (st.state === 'done') return resolve(st.result);
                            if (st.state === 'failed') return reject(problemOf(st.problem || 'video_editor_render_failed', st.error, name));
                            if (o.onProgress && st.progress) o.onProgress(st.progress);
                            setT(poll, pollMs);
                        }, reject);
                    }
                    setT(poll, o.firstPollMs || 400);
                });
            });
        }

        return { op: op, run: run, pending: function () { return Object.keys(pending).length; }, topics: topics };
    }

    var api = { TOKEN: TOKEN, topicsFor: topicsFor, createClient: createClient, problemOf: problemOf };
    root.VideoBus = api;
    if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
