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
  var LIMIT_DEG = 25, CLOSED = 0.72, SMOOTH = 5;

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
      size: iod,                          // how close the face is
      // MediaPipe's own eye-direction scores: steadier than raw iris points, and they
      // allow for the eyelids dropping when you look down.
      gH: (shape(r, 'eyeLookInLeft') - shape(r, 'eyeLookOutLeft') + shape(r, 'eyeLookOutRight') - shape(r, 'eyeLookInRight')) / 2,
      gV: (shape(r, 'eyeLookUpLeft') + shape(r, 'eyeLookUpRight') - shape(r, 'eyeLookDownLeft') - shape(r, 'eyeLookDownRight')) / 2,
      blink: (shape(r, 'eyeBlinkLeft') + shape(r, 'eyeBlinkRight')) / 2
    };
  };
  /* Gaze direction in degrees, relative to the reading position learnt at the start. */
  A.gazeAngles = function (f, base) {
    // Eyes: half from the iris position, half from the eye-direction scores.
    var eyeYaw = 0.5 * asinDeg((f.h - base.h) / EYE_TRAVEL) + 0.5 * ((f.gH || 0) - (base.gH || 0)) * 40;
    var eyePitch = 0.5 * asinDeg((f.v - base.v) / EYE_TRAVEL) - 0.5 * ((f.gV || 0) - (base.gV || 0)) * 40;
    return {
      yaw: asinDeg((f.nx - base.nx) / NOSE_DEPTH) + eyeYaw,
      pitch: asinDeg((f.ny - base.ny) / NOSE_DEPTH) + eyePitch
    };
  };
  /*
   * Model inputs. Head turn is turned into an angle and added to the eye angle, so turning
   * your head while your eyes stay on one spot cancels out by itself; the model then only
   * learns small corrections. (Before, head numbers that hardly moved during calibration
   * got huge weights, and any head movement threw the point off the screen.)
   */
  function vec(f) {
    var headYaw = asinDeg(f.nx / NOSE_DEPTH), headPitch = asinDeg((f.ny - 0.5) / NOSE_DEPTH);
    var eyeYaw = asinDeg(f.h / EYE_TRAVEL) * 0.5 + (f.gH || 0) * 20, eyePitch = asinDeg(f.v / EYE_TRAVEL) * 0.5 - (f.gV || 0) * 20;
    return [1, headYaw + eyeYaw, headPitch + eyePitch, eyeYaw, eyePitch, f.fx, f.fy, f.size];
  }
  // Smallest spread each input is scaled by, so an input that barely moved while
  // calibrating can't be blown up: degrees, degrees, degrees, degrees, frame share, frame share, size.
  var FLOOR = [1, 4, 4, 3, 3, 0.05, 0.05, 0.02];

  /* Ridge regression from eye/head measurements to a screen point. */
  /* Drop samples taken mid-glance: far from the typical eye position for their dot. */
  function steady(samples) {
    var by = {};
    samples.forEach(function (s) { (by[s.pt] = by[s.pt] || []).push(s); });
    var out = [];
    Object.keys(by).forEach(function (k) {
      var g = by[k];
      if (g.length < 5 || k === 'tap' || g[0].move) { out = out.concat(g); return; }   // head-movement samples vary on purpose
      function med(a) { a = a.slice().sort(function (x, y) { return x - y; }); return a[a.length >> 1]; }
      var mh = med(g.map(function (s) { return s.f.h; })), mv = med(g.map(function (s) { return s.f.v; }));
      var dev = g.map(function (s) { return Math.hypot(s.f.h - mh, s.f.v - mv); }), md = med(dev) || 1e-6;
      g.forEach(function (s, n) { if (dev[n] <= 3 * md) out.push(s); });
    });
    return out;
  }
  A.gazeFit = function (samples, lambda) {
    if (!samples || samples.length < 6) return null;
    samples = steady(samples);
    lambda = lambda == null ? 0.03 : lambda;
    var X = samples.map(function (s) { return vec(s.f); }), k = X[0].length;
    var mean = [], sd = [];
    for (var j = 0; j < k; j++) {
      var m = 0, q = 0;
      X.forEach(function (x) { m += x[j]; }); m /= X.length;
      X.forEach(function (x) { q += (x[j] - m) * (x[j] - m); });
      mean[j] = j === 0 ? 0 : m; sd[j] = j === 0 ? 1 : Math.max(FLOOR[j] || 1e-3, Math.sqrt(q / X.length));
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
    var f = ctx.f || A.gazeFeatures(r, ctx.aspect);
    if (!f || !r || !r.faceLandmarks || !r.faceLandmarks.length) return { state: 'away', why: 'no face' };
    // Closed eyes, compared with how open your eyes normally are (lids drop when you look down).
    var blink = (shape(r, 'eyeBlinkLeft') + shape(r, 'eyeBlinkRight')) / 2;
    var closedAt = Math.max(CLOSED, (ctx.base && ctx.base.blink != null ? ctx.base.blink : 0.2) + 0.4);
    if (blink > closedAt) return { state: 'closed', why: 'eyes closed', f: f };
    var out = { state: 'look', f: f };
    if (ctx.base) {
      var a = A.gazeAngles(f, ctx.base);
      out.yaw = a.yaw; out.pitch = a.pitch;
      if (Math.abs(a.yaw) > LIMIT_DEG) { out.state = 'away'; out.why = 'looking to the side'; }
      else if (Math.abs(a.pitch) > LIMIT_DEG + 4) { out.state = 'away'; out.why = a.pitch > 0 ? 'looking down' : 'looking up'; }
    }
    if (ctx.model) {
      var p = out.point = A.gazePoint(ctx.model, f);
      var t = ctx.target, m = ctx.margin || 120;
      if (t && (p.x < t.left - m || p.x > t.right + m || p.y < t.top - m || p.y > t.bottom + m)) {
        out.state = 'away'; out.why = ctx.targetName === 'screen' ? 'looking off the screen' : 'eyes left the reader';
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
    this.model = this.opt.model || null; this.err = this.opt.err || null;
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
    var cam = navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: innerWidth > 900 ? 1280 : 640 }, height: { ideal: innerWidth > 900 ? 720 : 480 }, frameRate: { ideal: 30 } } });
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
    var tgt = this.opt.target ? this.opt.target() : null;
    // Average the last few frames: single frames jitter by several pixels.
    var raw = A.gazeFeatures(r, aspect), buf = this.buf = this.buf || [];
    if (raw) { buf.push(raw); if (buf.length > SMOOTH) buf.shift(); } else buf.length = 0;
    var sm = null;
    if (raw) {
      sm = {};
      Object.keys(raw).forEach(function (k) {
        var a = buf.map(function (b) { return b[k]; }).sort(function (x, y) { return x - y; });
        sm[k] = a[a.length >> 1];
      });
    }
    var err = this.err || (this.model && this.model.err) || 150;
    var j = A.gazeJudge(r, { aspect: aspect, base: this.base, model: this.model, f: sm,
      target: tgt && tgt.rect, targetName: tgt && tgt.name,
      margin: Math.max(100, Math.min(400, err * 1.4)) });
    j.raw = raw;
    this.learn(j);
    this.latest = j;
    if (this.opt.onFrame) this.opt.onFrame(j);
    this.feed(j, now);
  };
  /* The reading position: learnt from the first frames, then follows slow posture changes. */
  G.learn = function (j) {
    if (j.state !== 'look' || !j.f) return;
    var f = j.f, keys = ['h', 'v', 'nx', 'ny', 'gH', 'gV', 'blink'], self = this;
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
  /* err: the calibration's measured accuracy in pixels (sets how much slack to allow). */
  G.setModel = function (m, err) { this.model = m || null; this.err = err || null; };
  G.stop = function (why) {
    this.running = false; clearTimeout(this.timer);
    if (this.stream) this.stream.getTracks().forEach(function (t) { t.stop(); });
    if (this.video) this.video.remove();
    this.stream = null; this.video = null; this.base = null; this.samples = []; this.latest = null;
    this.status(why === 'ended' ? 'ended' : 'off');
  };
})(window.Absorber = window.Absorber || {});
