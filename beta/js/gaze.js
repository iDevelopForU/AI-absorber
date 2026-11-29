/*
 * Pause when you look away (Beta).
 * Uses the front camera or webcam and Google's MediaPipe Face Landmarker, which runs
 * entirely on this device: no video leaves the browser. It can't tell which word you
 * look at; it tells whether you're facing the screen with your eyes open.
 */
(function (A) {
  var V = '1.2.3';
  var URLS = {
    lib: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + V + '/vision_bundle.mjs',
    wasm: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + V + '/wasm',
    model: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
  };
  A.GAZE_URLS = URLS;

  var LIMITS = { yaw: 28, pitch: 24, side: 0.62, closed: 0.6 };

  function shape(r, name) {
    var b = r.faceBlendshapes && r.faceBlendshapes[0];
    if (!b) return 0;
    for (var i = 0; i < b.categories.length; i++) if (b.categories[i].categoryName === name) return b.categories[i].score;
    return 0;
  }
  /* Head angles in degrees from the face's 4x4 transform (column-major). */
  function pose(r) {
    var m = r.facialTransformationMatrixes && r.facialTransformationMatrixes[0];
    if (!m) return null;
    var d = m.data || m;
    var R20 = d[2], R21 = d[6], R22 = d[10];
    return {
      yaw: Math.atan2(-R20, Math.sqrt(R21 * R21 + R22 * R22)) * 180 / Math.PI,
      pitch: Math.atan2(R21, R22) * 180 / Math.PI
    };
  }
  /* One camera frame -> 'look' (facing the screen), 'away', 'closed' or 'side'. */
  A.gazeJudge = function (r, base) {
    if (!r || !r.faceLandmarks || !r.faceLandmarks.length) return { state: 'away', why: 'no face' };
    if (shape(r, 'eyeBlinkLeft') > LIMITS.closed && shape(r, 'eyeBlinkRight') > LIMITS.closed) return { state: 'closed', why: 'eyes closed' };
    // Both eyes turned the same way, far to one side.
    var left = (shape(r, 'eyeLookOutLeft') + shape(r, 'eyeLookInRight')) / 2;
    var right = (shape(r, 'eyeLookInLeft') + shape(r, 'eyeLookOutRight')) / 2;
    if (left > LIMITS.side || right > LIMITS.side) return { state: 'side', why: 'eyes to the side' };
    var p = pose(r);
    if (p && base) {
      if (Math.abs(p.yaw - base.yaw) > LIMITS.yaw) return { state: 'away', why: 'head turned', pose: p };
      if (Math.abs(p.pitch - base.pitch) > LIMITS.pitch) return { state: 'away', why: 'head tilted', pose: p };
    }
    return { state: 'look', pose: p };
  };

  var libPromise = null;
  function loadLib() {
    if (!libPromise) {
      libPromise = import(URLS.lib).then(function (mp) {
        return mp.FilesetResolver.forVisionTasks(URLS.wasm).then(function (files) {
          function make(delegate) {
            return mp.FaceLandmarker.createFromOptions(files, {
              baseOptions: { modelAssetPath: URLS.model, delegate: delegate },
              runningMode: 'VIDEO', numFaces: 1,
              outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true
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
   * new A.Gaze({ onChange(attending, info), onStatus(text) })
   * attending flips to false after `awayMs` of not looking, back to true after `backMs` of looking.
   */
  A.Gaze = function (opt) {
    this.opt = opt || {};
    this.awayMs = this.opt.awayMs || 600;
    this.backMs = this.opt.backMs || 250;
    this.running = false; this.attending = true;
    this.video = null; this.stream = null; this.lm = null; this.timer = 0;
    this.base = null; this.samples = []; this.since = 0; this.last = 'look';
  };
  var G = A.Gaze.prototype;
  G.status = function (t) { if (this.opt.onStatus) this.opt.onStatus(t); };
  G.start = function () {
    var self = this;
    if (this.running) return Promise.resolve();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error('This browser has no camera access'));
    this.running = true; this.attending = true; this.since = performance.now(); this.last = 'look';
    this.status('starting');
    var cam = navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15 } } });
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
  G.loop = function () {
    var self = this;
    if (!this.running) return;
    var v = this.video;
    if (v && v.readyState >= 2) {
      var now = performance.now(), j;
      try { j = A.gazeJudge(this.lm.detectForVideo(v, now), this.base); }
      catch (e) { j = { state: 'look' }; }
      this.learn(j);
      this.feed(j, now);
    }
    this.timer = setTimeout(function () { self.loop(); }, 100);  // ~10 checks a second
  };
  /* The "facing the screen" angle: learnt from the first frames, then follows slow posture changes. */
  G.learn = function (j) {
    if (j.state !== 'look' || !j.pose) return;
    if (!this.base) {
      this.samples.push(j.pose);
      if (this.samples.length >= 6) {
        var ys = this.samples.map(function (p) { return p.yaw; }).sort(function (a, b) { return a - b; });
        var ps = this.samples.map(function (p) { return p.pitch; }).sort(function (a, b) { return a - b; });
        this.base = { yaw: ys[3], pitch: ps[3] };
      }
      return;
    }
    this.base.yaw += (j.pose.yaw - this.base.yaw) * 0.02;
    this.base.pitch += (j.pose.pitch - this.base.pitch) * 0.02;
  };
  /* Debounce: a blink or a glance doesn't count. */
  G.feed = function (j, now) {
    var looking = j.state === 'look';
    if ((this.last === 'look') !== looking) { this.last = j.state; this.since = now; }
    var held = now - this.since;
    var limit = j.state === 'closed' ? Math.max(this.awayMs, 900) : this.awayMs;  // blinks are short; let them pass
    if (this.attending && !looking && held >= limit) { this.attending = false; if (this.opt.onChange) this.opt.onChange(false, j); }
    else if (!this.attending && looking && held >= this.backMs) { this.attending = true; if (this.opt.onChange) this.opt.onChange(true, j); }
  };
  G.stop = function (why) {
    this.running = false; clearTimeout(this.timer);
    if (this.stream) this.stream.getTracks().forEach(function (t) { t.stop(); });
    if (this.video) this.video.remove();
    this.stream = null; this.video = null; this.base = null; this.samples = [];
    this.status(why === 'ended' ? 'ended' : 'off');
  };
})(window.Absorber = window.Absorber || {});
