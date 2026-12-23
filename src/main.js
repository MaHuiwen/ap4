/* ==========================================================================
 * main.js —— 应用装配：相机交互、渲染调度、动画与导出
 * 注：渲染时只把「参数」下发给 Worker，几何体由 Worker 用 scene.js 自行重建，
 *     所以拖拽与动画不再克隆整棵场景（见 renderer.js postSetup）。
 * ========================================================================== */
(function (global) {
  'use strict';

  var canvas = document.getElementById('view');
  var stage = document.getElementById('stage');
  var renderer = new RT.Renderer(canvas);
  renderer.onFallback = function () { if (ui) ui.setBadge('Worker 不可用，已自动切回单线程渲染'); };
  var ui = null;
  var W = 640, H = 400;
  var dragging = false;
  var lastX = 0, lastY = 0, lastDragRender = 0;
  var rebuildTimer = null;
  var animRAF = null, animLast = 0;

  /* ------------------------------ 画面尺寸 ------------------------------ */

  /** 画布尺寸：按舞台宽高比 1.6 适配，缩放由「分辨率」滑条控制（上限 1280，投影仪也够清晰） */
  function fitSize(scale) {
    var rect = stage.getBoundingClientRect();
    var maxW = Math.max(320, rect.width - 76);
    var maxH = Math.max(220, rect.height - 96);
    var w = Math.min(maxW, maxH * 1.6);
    W = Math.min(1280, Math.max(180, Math.round(w * scale)));
    H = Math.round(W * 0.625);
  }

  /* ------------------------------ 渲染 ------------------------------ */

  /** 收集渲染参数（几何体单独走 extras，不参与每帧下发） */
  function collectParams() {
    var p = {};
    for (var k in ui.state) {
      if (k !== 'extraObjects') p[k] = ui.state[k];
    }
    return p;
  }

  function render(mode) {
    var preview = (mode === 'preview') || ui.state.animate;
    fitSize(preview ? Math.min(1, ui.state.resScale) : ui.state.resScale);

    var params = collectParams();
    var extras = ui.state.extraObjects || [];
    var scene = RT.Scene.build(Object.assign({}, params, { extraObjects: extras }));

    var w = preview ? Math.round(W * 0.68) : W;
    var h = preview ? Math.round(H * 0.68) : H;

    renderer.setScene(scene, params, extras);
    renderer.start({ n: preview ? 1 : ui.state.n, W: w, H: h, workerUrl: 'src/worker.js' });
    ui.setInfo({
      objects: scene.stats.objects,
      tris: scene.stats.meshTris,
      threads: renderer.workerReady ? renderer.workers.length : 1
    });
    ui.setBadge(preview ? '预览模式（1 spp）' : '渐进渲染中…');
  }

  function scheduleRender(delay) {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(function () { render('full'); }, delay || 90);
  }

  /* ------------------------------ 相机交互 ------------------------------ */

  canvas.addEventListener('pointerdown', function (e) {
    dragging = true;
    lastX = e.clientX; lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    var dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    ui.state.theta -= dx * 0.006;
    ui.state.phi = Math.max(0.03, Math.min(1.15, ui.state.phi + dy * 0.005));
    var now = Date.now();
    if (now - lastDragRender > 55) {       // 拖拽时限帧率，其余靠「只发参数」保持流畅
      lastDragRender = now;
      render('preview');
    }
  });

  canvas.addEventListener('pointerup', function (e) {
    if (!dragging) return;
    dragging = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) { }
    render('full');
  });

  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    var s = Math.exp(e.deltaY * 0.0012);
    ui.state.dist = Math.max(5, Math.min(16, ui.state.dist * s));
    document.getElementById('dist').value = ui.state.dist.toFixed(1);
    ui.syncLabels();
    scheduleRender(70);
  }, { passive: false });

  /* ------------------------------ 导出 / 动画 ------------------------------ */

  function savePNG() {
    var a = document.createElement('a');
    a.download = 'raytracer-' + Date.now() + '.png';
    a.href = canvas.toDataURL('image/png');
    a.click();
  }

  /** 动画：用 rAF 按真实时间步进，一帧一幅低采样预览（几何在 Worker 内重建） */
  function toggleAnimation(on) {
    if (animRAF) { cancelAnimationFrame(animRAF); animRAF = null; }
    if (!on) { render('full'); return; }
    animLast = performance.now();
    var loop = function () {
      var now = performance.now();
      var dt = Math.min(0.12, (now - animLast) / 1000);
      animLast = now;
      ui.state.time += dt * 0.9;
      render('preview');
      animRAF = requestAnimationFrame(loop);
    };
    animRAF = requestAnimationFrame(loop);
  }

  /** 一键高质量出图：抬分辨率 + 3×3 超采样，用于截图 / 现场留档 */
  function highQuality() {
    ui.state.resScale = 1.25;
    ui.state.n = 3;
    ui.state.maxDepth = 6;
    var r = document.getElementById('res'), a = document.getElementById('aa'), d = document.getElementById('depth');
    if (r) r.value = 1.25;
    if (a) a.value = '3';
    if (d) d.value = 6;
    ui.syncLabels();
    render('full');
  }

  /* ------------------------------ 事件绑定 ------------------------------ */

  window.addEventListener('keydown', function (e) {
    if (e.key === 'r' || e.key === 'R') render('full');
    if (e.code === 'Space') {
      e.preventDefault();
      var cb = document.getElementById('tAnim');
      cb.checked = !cb.checked;
      ui.state.animate = cb.checked;
      toggleAnimation(cb.checked);
    }
  });

  var resizeTimer = null;
  window.addEventListener('resize', function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { render('full'); }, 220);
  });

  /* ------------------------------ 渲染器回调 ------------------------------ */

  renderer.onProgress = function (info) {
    ui.setProgress(info.progress);
    ui.setStats(info.stats);
    if (info.running) {
      ui.setBadge('渐进渲染 · 第 ' + info.pass + '/' + info.passes + ' 轮采样');
    }
  };

  renderer.onDone = function (stats) {
    ui.setProgress(1);
    ui.setStats(stats);
    ui.setBadge('渲染完成 · ' +
      (renderer.workerReady ? renderer.workers.length + ' 个 Worker 并行' : '单线程') +
      ' · ' + stats.spp + ' spp');
    ui.setInfo({
      objects: stats.objects, tris: stats.tris,
      threads: renderer.workerReady ? renderer.workers.length : 1
    });
  };

  /* ------------------------------ 启动 ------------------------------ */

  ui = RT.UI.init({
    changed: function () { scheduleRender(90); },
    render: function () { render('full'); },
    save: savePNG,
    animate: toggleAnimation,
    hq: highQuality
  });

  function frame() {
    renderer.tick();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  render('full');

  // 暴露给控制台，方便答辩时现场调参
  global.RTApp = {
    renderer: renderer,
    ui: ui,
    render: render,
    hq: highQuality,
    setParam: function (k, v) { ui.state[k] = v; render('full'); }
  };
})(typeof self !== 'undefined' ? self : globalThis);