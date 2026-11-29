/*
 * Pause when you look away (Beta).
 *
 * Uses the front camera or webcam and Google's MediaPipe Face Landmarker, which runs
 * entirely on this device: no video leaves the browser.
 *
 * Two levels:
 *  1. No setup: where each iris sits between the eye corners, plus how the head is turned,
 *     gives a gaze direction. Looking well off the screen (or eyes closed) counts as away.
 *  2. After a short calibration (look at a few dots): a gaze POINT on the screen. Reading
 *     pauses when your eyes leave the reader, even if you're still facing the screen.
 *     Webcam accuracy is a few degrees (roughly 100-200 px on a laptop), so this is
 *     region-level, not word-level.
 */
(function (A) {
  var V = '1.2.3';
  var URLS = {
    lib: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + V + '/vision_bundle.mjs',
    wasm: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + V + '/wasm',
    model: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
  };
  A.GAZE_URLS = URLS;

  /* Face mesh points (MediaPipe numbering). a -> b runs left to right in the camera image. */
  var EYE_R = { a: 33, b: 133, top: 159, bot: 145, iris: 468 };
  var EYE_L = { a: 362, b: 263, top: 386, bot: 374, iris: 473 };
  var NOSE = 1;
  /* Rough face geometry, as a share of the distance between the outer eye corners. */
  var NOSE_DEPTH = 0.6, EYE_TRAVEL = 0.4;
  var LIMIT_DEG = 22, CLOSED = 0.6;

  function shape(r, name) {
    var b = r.faceBlendshapes && r.faceBlendshapes[0];
    if (!b) return 0;
    for (var i = 0; i < b.categories.length; i++) if (b.categories[i].categoryName === name) return b.categories[i].score;
    return 0;
  }
  function asinDeg(x) { return Math.asin(Math.max(-1, Math.min(1, x))) * 180 / Math.PI; }

  /*
   * Eye and head measurements from one frame. Everything is measured along the eye line
   * (u) and across it (n), so tilting the head sideways doesn't change the numbers.
   */
  A.gazeFeatures = function (r, aspect) {
    var L = r && r.faceLandmarks && r.faceLandmarks[0];
    if (!L || L.length < 478) return null;
    aspect = aspect || 4 / 3;
    function P(i) { return { x: L[i].x * aspect, y: L[i].y }; }
    var o1 = P(EYE_R.a), o2 = P(EYE_L.b);
    var dx = o2.x - o1.x, dy = o2.y - o1.y, iod = Math.sqrt(dx * dx + dy * dy) || 1e-6;
    var u = { x: dx / iod, y: dy / iod }, n = { x: -u.y, y: u.x };
    var mid = { x: (o1.x + o2.x) / 2, y: (o1.y + o2.y) / 2 };
    function along(p, q) { return (p.x - q.x) * u.x + (p.y - q.y) * u.y; }
    function across(p, q) { return (p.x - q.x) * n.x + (p.y - q.y) * n.y; }
    function eye(E) {
      var a = P(E.a), b = P(E.b), c = P(E.iris), w = along(b, a) || 1e-6;
      var m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return { h: along(c, a) / w - 0.5, v: across(c, m) / w };
    }
    var er = eye(EYE_R), el = eye(EYE_L), nose = P(NOSE);
    return {
      h: (er.h + el.h) / 2,               // iris left/right in the eye, 0 = centred
      v: (er.v + el.v) / 2,               // iris up/down
      nx: along(nose, mid) / iod,         // head turned left/right
      ny: across(nose, mid) / iod,        // head tilted up/down
      fx: mid.x / aspect, fy: mid.y,      // where the face is in the picture
      size: iod                           // how close the face is
    };
  };
  /* Gaze direction in degrees, relative to the reading position learnt at the start. */
  A.gazeAngles = function (f, base) {
    return {
      yaw: asinDeg((f.nx - base.nx) / NOSE_DEPTH) + asinDeg((f.h - base.h) / EYE_TRAVEL),
      pitch: asinDeg((f.ny - base.ny) / NOSE_DEPTH) + asinDeg((f.v - base.v) / EYE_TRAVEL)
    };
  };
  function vec(f) { return [1, f.h, f.v, f.nx, f.ny, f.fx, f.fy, f.size, f.h * f.size, f.nx * f.size]; }

  /* Ridge regression from eye/head measurements to a screen point. */
  A.gazeFit = function (samples, lambda) {
    if (!samples || samples.length < 6) return null;
    lambda = lambda == null ? 1e-3 : lambda;
    var X = samples.map(function (s) { return vec(s.f); }), k = X[0].length;
    var mean = [], sd = [];
    for (var j = 0; j < k; j++) {
      var m = 0, q = 0;
      X.forEach(function (x) { m += x[j]; }); m /= X.length;
      X.forEach(function (x) { q += (x[j] - m) * (x[j] - m); });
      mean[j] = j === 0 ? 0 : m; sd[j] = j === 0 ? 1 : (Math.sqrt(q / X.length) || 1);
    }
    var Z = X.map(function (x) { return x.map(function (v, j) { return (v - mean[j]) / sd[j]; }); });
    function solve(ys) {
      var M = [], i, j, r;
      for (i = 0; i < k; i++) { M[i] = []; for (j = 0; j < k; j++) M[i][j] = 0; M[i][k] = 0; }
      Z.forEach(function (z, s) {
        var w = samples[s].w || 1;
        for (i = 0; i < k; i++) { for (j = 0; j < k; j++) M[i][j] += w * z[i] * z[j]; M[i][k] += w * z[i] * ys[s]; }
      });
      for (i = 1; i < k; i++) M[i][i] += lambda * Z.length;
      for (i = 0; i < k; i++) {
        var p = i; for (r = i + 1; r < k; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
        var t = M[i]; M[i] = M[p]; M[p] = t;
        var d = M[i][i] || 1e-12;
        for (r = 0; r < k; r++) if (r !== i) { var c = M[r][i] / d; for (j = i; j <= k; j++) M[r][j] -= c * M[i][j]; }
      }
      return M.map(function (row, i2) { return row[k] / (row[i2] || 1e-12); });
    }
    var model = { mean: mean, sd: sd,
      wx: solve(samples.map(function (s) { return s.x; })),
      wy: solve(samples.map(function (s) { return s.y; })) };
    var err = 0;
    samples.forEach(function (s) { var p = A.gazePoint(model, s.f); err += Math.hypot(p.x - s.x, p.y - s.y); });
    model.err = Math.round(err / samples.length);
    return model;
  };
  A.gazePoint = function (model, f) {
    var x = vec(f), px = 0, py = 0;
    for (var j = 0; j < x.length; j++) { var z = (x[j] - model.mean[j]) / model.sd[j]; px += z * model.wx[j]; py += z * model.wy[j]; }
    return { x: px, y: py };
  };

  /*
   * One camera frame -> { state: 'look' | 'away' | 'closed', ... }.
   * With `target` (a screen rectangle) and a calibration model, 'look' means the gaze
   * point is on that rectangle (plus a margin for webcam inaccuracy).
   */
  A.gazeJudge = function (r, ctx) {
    ctx = ctx || {};
    var f = A.gazeFeatures(r, ctx.aspect);
    if (!f) return { state: 'away', why: 'no face' };
    if (shape(r, 'eyeBlinkLeft') > CLOSED && shape(r, 'eyeBlinkRight') > CLOSED) return { state: 'closed', why: 'eyes closed', f: f };
    var out = { state: 'look', f: f };
    if (ctx.base) {
      var a = A.gazeAngles(f, ctx.base);
      out.yaw = a.yaw; out.pitch = a.pitch;
      if (Math.abs(a.yaw) > LIMIT_DEG || Math.abs(a.pitch) > LIMIT_DEG) { out.state = 'away'; out.why = 'looking off the screen'; }
    }
    if (ctx.model) {
      var p = out.point = A.gazePoint(ctx.model, f);
      var t = ctx.target, m = ctx.margin || 120;
      if (t && (p.x < t.left - m || p.x > t.right + m || p.y < t.top - m || p.y > t.bottom + m)) {
        out.state = 'away'; out.why = 'eyes left the reader';
      } else if (t && out.state === 'away') {
        out.state = 'look';   // calibrated point beats the rough angle check
      }
    }
    return out;
  };

  var libPromise = null;
  function loadLib() {
    if (!libPromise) {
      libPromise = import(URLS.lib).then(function (mp) {
        return mp.FilesetResolver.forVisionTasks(URLS.wasm).then(function (files) {
          function make(delegate) {
            return mp.FaceLandmarker.createFromOptions(files, {
              baseOptions: { modelAssetPath: URLS.model, delegate: delegate },
              runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true
            });
          }
          return make('GPU').catch(function () { return make('CPU'); });
        });
      });
      libPromise.catch(function () { libPromise = null; });
    }
    return libPromise;
  }

  /*
   * new A.Gaze({ onChange(attending, info), onStatus(text), onFrame(info), target(), model })
   * attending flips to false after `awayMs` of not looking, back to true after `backMs` of looking.
   */
  A.Gaze = function (opt) {
    this.opt = opt || {};
    this.awayMs = this.opt.awayMs || 600;
    this.backMs = this.opt.backMs || 250;
    this.model = this.opt.model || null;
    this.running = false; this.attending = true;
    this.video = null; this.stream = null; this.lm = null; this.timer = 0;
    this.base = null; this.samples = []; this.since = 0; this.last = 'look'; this.latest = null;
    this.interval = 100;
  };
  var G = A.Gaze.prototype;
  G.status = function (t) { if (this.opt.onStatus) this.opt.onStatus(t); };
  G.start = function () {
    var self = this;
    if (this.running) return Promise.resolve();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error('This browser has no camera access'));
    this.running = true; this.attending = true; this.since = performance.now(); this.last = 'look';
    this.status('starting');
    var cam = navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } });
    return Promise.all([cam, loadLib()]).then(function (res) {
      if (!self.running) { res[0].getTracks().forEach(function (t) { t.stop(); }); return; }
      self.stream = res[0]; self.lm = res[1];
      var v = self.video = document.createElement('video');
      v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.autoplay = true;
      v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:0;top:0';
      document.body.appendChild(v);
      v.srcObject = self.stream;
      self.stream.getVideoTracks()[0].addEventListener('ended', function () { if (self.running) self.stop('ended'); });
      return v.play().then(function () { self.status('on'); self.loop(); });
    }, function (e) { self.running = false; self.status('off'); throw e; });
  };
  G.detect = function () {
    var v = this.video;
    if (!v || v.readyState < 2) return undefined;
    return this.lm.detectForVideo(v, performance.now());
  };
  G.loop = function () {
    var self = this;
    if (!this.running) return;
    var r;
    try { r = this.detect(); } catch (e) { r = undefined; }
    if (r !== undefined) this.handle(r, performance.now());
    this.timer = setTimeout(function () { self.loop(); }, this.interval);
  };
  G.handle = function (r, now) {
    var v = this.video;
    var aspect = v && v.videoWidth ? v.videoWidth / v.videoHeight : 4 / 3;
    var target = this.opt.target ? this.opt.target() : null;
    var j = A.gazeJudge(r, { aspect: aspect, base: this.base, model: this.model, target: target,
      margin: this.model ? Math.max(90, Math.min(220, (this.model.err || 120) * 1.2)) : 0 });
    this.learn(j);
    this.latest = j;
    if (this.opt.onFrame) this.opt.onFrame(j);
    this.feed(j, now);
  };
  /* The reading position: learnt from the first frames, then follows slow posture changes. */
  G.learn = function (j) {
    if (j.state !== 'look' || !j.f) return;
    var f = j.f, keys = ['h', 'v', 'nx', 'ny'], self = this;
    if (!this.base) {
      this.samples.push(f);
      if (this.samples.length >= 8) {
        var b = {};
        keys.forEach(function (k) { var a = self.samples.map(function (s) { return s[k]; }).sort(function (x, y) { return x - y; }); b[k] = a[4]; });
        this.base = b;
      }
      return;
    }
    keys.forEach(function (k) { self.base[k] += (f[k] - self.base[k]) * 0.01; });
  };
  /* Debounce: a blink or a glance doesn't count. */
  G.feed = function (j, now) {
    var looking = j.state === 'look';
    if ((this.last === 'look') !== looking) this.since = now;
    this.last = j.state;
    var held = now - this.since;
    var limit = j.state === 'closed' ? Math.max(this.awayMs, 900) : this.awayMs;
    if (this.attending && !looking && held >= limit) { this.attending = false; if (this.opt.onChange) this.opt.onChange(false, j); }
    else if (!this.attending && looking && held >= this.backMs) { this.attending = true; if (this.opt.onChange) this.opt.onChange(true, j); }
  };
  G.setModel = function (m) { this.model = m || null; };
  G.stop = function (why) {
    this.running = false; clearTimeout(this.timer);
    if (this.stream) this.stream.getTracks().forEach(function (t) { t.stop(); });
    if (this.video) this.video.remove();
    this.stream = null; this.video = null; this.base = null; this.samples = []; this.latest = null;
    this.status(why === 'ended' ? 'ended' : 'off');
  };
})(window.Absorber = window.Absorber || {});
