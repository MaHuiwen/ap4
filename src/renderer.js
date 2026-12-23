/* ==========================================================================
 * renderer.js —— 渐进式渲染调度器：图块切分 + Worker 池 + 累积缓冲 + 显示
 * 教材对应：Ch8 帧缓冲（像素级写回 canvas）；Ch12 光栅化/抗锯齿（超采样累积）
 * ========================================================================== */
(function (global) {
  'use strict';

  var TILE = 48;

  function Renderer(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.scene = null;
    this.W = 0; this.H = 0;
    this.accum = null;          // Float32Array(W*H*3) 累积线性光强
    this.imageData = null;
    this.n = 2;                 // 每像素 n×n 个采样格子
    this.passIndex = 0;
    this.passesTotal = 4;
    this.queue = [];
    this.qPtr = 0;
    this.pending = 0;
    this.doneTiles = 0;
    this.workers = [];
    this.workerReady = false;
    this.workerBroken = false;
    this.dirty = false;
    this.running = false;
    this.jobId = 1;
    this.startTime = 0;
    this.onProgress = null;
    this.onDone = null;
    this._rafQueued = false;
    this._lastDisplay = 0;
    this._sceneVersion = 0;
  }

  /* ------------------------------ Worker 池 ------------------------------ */

  Renderer.prototype.initWorkers = function (url) {
    if (this.workerReady || this.workerBroken) return;
    var cores = (global.navigator && global.navigator.hardwareConcurrency) || 4;
    var count = Math.max(1, Math.min(4, cores - 1));
    if (typeof Worker === 'undefined') { this.workerBroken = true; return; }
    var self_ = this;
    try {
      for (var i = 0; i < count; i++) {
        var w = new Worker(url);
        w.onmessage = function (e) { self_.onWorkerMessage(e.data); };
        w.onerror = function () {
          self_.workerBroken = true;
          self_.workers = [];
        };
        this.workers.push(w);
      }
      this.workerReady = true;
    } catch (err) {
      // file:// 下 Worker 可能被浏览器安全策略拦截 → 自动退回单线程
      this.workerBroken = true;
      this.workers = [];
    }
  };

  /** 只下发参数：几何体由 Worker 用同一份 scene.js 自行重建，避免每帧克隆整棵场景 */
  Renderer.prototype.postSetup = function () {
    var extras = this.extras || [];
    var extrasChanged = (this._extrasRef !== extras);
    this._extrasRef = extras;
    for (var i = 0; i < this.workers.length; i++) {
      var w = this.workers[i];
      if (extrasChanged || !w._extrasSent) {
        w.postMessage({ type: 'setup', params: this.params, extras: extras });
        w._extrasSent = true;
      } else {
        w.postMessage({ type: 'params', params: this.params });
      }
    }
  };

  /* ------------------------------ 尺寸与缓冲 ------------------------------ */

  Renderer.prototype.resize = function (w, h) {
    this.W = w; this.H = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.accum = new Float32Array(w * h * 3);
    this.imageData = this.ctx.createImageData(w, h);
  };

  Renderer.prototype.resetAccum = function () {
    this.accum.fill(0);
    this.passIndex = 0;
    this.ctx.clearRect(0, 0, this.W, this.H);
  };

  Renderer.prototype.buildTiles = function () {
    this.queue = [];
    for (var y = 0; y < this.H; y += TILE) {
      for (var x = 0; x < this.W; x += TILE) {
        this.queue.push({ x: x, y: y, w: Math.min(TILE, this.W - x), h: Math.min(TILE, this.H - y) });
      }
    }
    this.qPtr = 0;
  };

  /* ------------------------------ 渲染控制 ------------------------------ */

  Renderer.prototype.setScene = function (scene, params, extras) {
    this.scene = scene;
    this.params = params || (scene && scene.params) || {};
    this.extras = extras || [];
    this._sceneVersion++;
  };

  /**
   * 开始（或重启）一次渐进渲染
   * opts: { n: 每个像素 n×n 采样, W, H }
   */
  Renderer.prototype.start = function (opts) {
    if (!this.scene) return;
    opts = opts || {};
    this.n = Math.max(1, opts.n || 2);
    this.passesTotal = this.n * this.n;

    if (opts.W && opts.H && (opts.W !== this.W || opts.H !== this.H)) {
      this.resize(opts.W, opts.H);
    }
    this.running = true;
    this._epoch = (this._epoch || 0) + 1;      // 渲染批次号：丢弃上一批未回来的图块
    this.resetAccum();
    this.buildTiles();
    this.pending = 0;
    this.doneTiles = 0;
    this.startTime = (global.performance || Date).now();

    if (!this.workerReady && !this.workerBroken) this.initWorkers(opts.workerUrl || 'src/worker.js');
    if (this.workerReady) {
      this.postSetup();
      this.dispatch();
      this.armWatchdog();
    } else {
      this.runInline();
    }
  };

  /** 看门狗：Worker 迟迟不返回结果（浏览器策略/异常）时自动退回单线程 */
  Renderer.prototype.armWatchdog = function () {
    var self_ = this;
    if (this._watchdog) clearTimeout(this._watchdog);
    this._watchdog = setTimeout(function () {
      if (!self_.running || self_.doneTiles > 0) return;
      self_.workerBroken = true;
      self_.workerReady = false;
      for (var i = 0; i < self_.workers.length; i++) {
        try { self_.workers[i].terminate(); } catch (err) { }
      }
      self_.workers = [];
      self_.pending = 0;
      self_.passIndex = 0;
      self_.resetAccum();
      self_.buildTiles();
      self_.doneTiles = 0;
      self_.startTime = (global.performance || Date).now();
      if (self_.onFallback) self_.onFallback();
      self_.runInline();
    }, 2500);
  };

  Renderer.prototype.stop = function () {
    this.running = false;
    if (this._watchdog) { clearTimeout(this._watchdog); this._watchdog = null; }
    this.queue = [];
    this.qPtr = 0;
  };

  Renderer.prototype.dispatch = function () {
    if (!this.running) return;
    while (this.pending < this.workers.length && this.qPtr < this.queue.length) {
      var t = this.queue[this.qPtr++];
      var cell = this.passCell(this.passIndex);
      var id = this.jobId++;
      this.pending++;
      var worker = this.workers[id % this.workers.length];
      worker.postMessage({
        type: 'tile', id: id, epoch: this._epoch,
        x: t.x, y: t.y, w: t.w, h: t.h,
        W: this.W, H: this.H,
        n: this.n, cell: cell
      });
    }
    if (this.qPtr >= this.queue.length && this.pending === 0) this.endPass();
  };

  /** 第 p 次 pass 使用的分层采样格子（把 n×n 个格子均匀铺开） */
  Renderer.prototype.passCell = function (p) {
    return [p % this.n, Math.floor(p / this.n) % this.n];
  };

  Renderer.prototype.onWorkerMessage = function (msg) {
    if (msg.type !== 'tile') return;
    if (msg.epoch !== this._epoch) return;     // 上一批（拖拽/动画的旧帧）残留结果，直接丢弃
    this.addTile(msg.x, msg.y, msg.w, msg.h, msg.buf);
    this.pending--;
    this.doneTiles++;
    if (this._watchdog) { clearTimeout(this._watchdog); this._watchdog = null; }
    this.dirty = true;
    this.dispatch();
    this.report();
  };

  Renderer.prototype.addTile = function (x, y, w, h, buf) {
    var W = this.W, acc = this.accum, k = 0;
    for (var j = 0; j < h; j++) {
      var row = ((y + j) * W + x) * 3;
      for (var i = 0; i < w; i++) {
        acc[row] += buf[k++];
        acc[row + 1] += buf[k++];
        acc[row + 2] += buf[k++];
        row += 3;
      }
    }
  };

  Renderer.prototype.endPass = function () {
    if (!this.running) return;
    this.dirty = true;
    if (this.passIndex + 1 < this.passesTotal) {
      this.passIndex++;
      this.qPtr = 0;
      this.doneTiles = 0;
      this.dispatch();
    } else {
      var now = (global.performance || Date).now();
      this.elapsed = (now - this.startTime) / 1000;
      this.running = false;
      this.display();
      if (this.onDone) this.onDone(this.stats());
    }
    this.report();
  };

  Renderer.prototype.stats = function () {
    var now = (global.performance || Date).now();
    var px = this.W * this.H;
    var spp = this.passesTotal;
    var secs = this.running ? (now - this.startTime) / 1000 : this.elapsed || 0;
    return {
      W: this.W, H: this.H, spp: spp,
      seconds: secs,
      mrps: secs > 0 ? (px * spp / secs / 1e6) : 0,
      objects: this.scene ? this.scene.objects.length : 0,
      tris: this.scene ? this.scene.stats.meshTris : 0,
      threads: this.workerReady ? this.workers.length : 1
    };
  };

  Renderer.prototype.report = function () {
    if (this.onProgress) {
      var total = this.queue.length;
      this.onProgress({
        pass: this.passIndex + 1,
        passes: this.passesTotal,
        progress: total ? (this.passIndex + this.doneTiles / total) / this.passesTotal : 0,
        running: this.running,
        stats: this.stats()
      });
    }
  };

  /* ------------------------------ 显示（色调映射） ------------------------------ */

  Renderer.prototype.display = function () {
    if (!this.accum || !this.imageData) return;
    var W = this.W, H = this.H;
    var src = this.accum, dst = this.imageData.data;
    var inv = 1 / Math.max(1, this.passIndex + 1);
    var P = (this.scene && this.scene.params) || {};
    var EXPOSURE = P.exposure || 1.0;
    var n = W * H * 4;
    for (var s = 0, d = 0; d < n; d += 4, s += 3) {
      // 曝光 + ACES 近似色调映射 + sRGB 伽马
      var r = global.RT.aces(src[s] * inv * EXPOSURE);
      var g = global.RT.aces(src[s + 1] * inv * EXPOSURE);
      var b = global.RT.aces(src[s + 2] * inv * EXPOSURE);
      dst[d] = Math.pow(r, 1 / 2.2) * 255;
      dst[d + 1] = Math.pow(g, 1 / 2.2) * 255;
      dst[d + 2] = Math.pow(b, 1 / 2.2) * 255;
      dst[d + 3] = 255;
    }
    this.ctx.putImageData(this.imageData, 0, 0);
  };

  /** 每帧最多刷新一次画面（渐进显示） */
  Renderer.prototype.tick = function () {
    var self_ = this;
    if (this._rafQueued) return;
    this._rafQueued = true;
    var raf = global.requestAnimationFrame || function (f) { return setTimeout(f, 16); };
    raf(function () {
      self_._rafQueued = false;
      var now = (global.performance || Date).now();
      if (self_.dirty && now - self_._lastDisplay > 45) {
        self_.dirty = false;
        self_._lastDisplay = now;
        self_.display();
      }
    });
  };

  /* ------------------------------ 单线程兜底 ------------------------------ */

  Renderer.prototype.runInline = function () {
    var self_ = this;
    var T = global.RT.Tracer;
    var raf = global.requestAnimationFrame || function (f) { return setTimeout(f, 0); };

    function step() {
      if (!self_.running) return;
      var t0 = (global.performance || Date).now();
      while (self_.qPtr < self_.queue.length && (global.performance || Date).now() - t0 < 16) {
        var tile = self_.queue[self_.qPtr++];
        var cell = self_.passCell(self_.passIndex);
        var buf = new Float32Array(tile.w * tile.h * 3);
        var dir = [0, 0, 0], col = [0, 0, 0];
        var k = 0;
        for (var y = 0; y < tile.h; y++) {
          for (var x = 0; x < tile.w; x++) {
            var sx = (cell[0] + Math.random()) / self_.n;
            var sy = (cell[1] + Math.random()) / self_.n;
            T.rayForPixel(self_.scene.camera, self_.W, self_.H, tile.x + x, tile.y + y, sx, sy, dir);
            T.trace(self_.scene, self_.scene.camera.pos, dir, 0, col);
            buf[k++] = col[0]; buf[k++] = col[1]; buf[k++] = col[2];
          }
        }
        self_.addTile(tile.x, tile.y, tile.w, tile.h, buf);
        self_.doneTiles++;
        self_.dirty = true;
        self_.tick();
      }
      if (self_.qPtr >= self_.queue.length) {
        self_.elapsed = ((global.performance || Date).now() - self_.startTime) / 1000;
        self_.endPass();
      } else {
        self_.report();
        raf(step);
      }
    }
    raf(step);
  };

  /* ------------------------------ 导出 ------------------------------ */

  Renderer.prototype.toDataURL = function () {
    return this.canvas.toDataURL('image/png');
  };

  global.RT = global.RT || {};
  global.RT.Renderer = Renderer;
})(typeof self !== 'undefined' ? self : globalThis);

