/* ==========================================================================
 * worker.js —— Web Worker：接收「场景参数」而不是整棵场景，独立渲染一个图块
 * 主线程只发几十字节的参数（相机/灯光/时间），几何体在 Worker 内按同一份
 * scene.js 代码重建；圆环网格与 BVH 在 Worker 内缓存，因此拖拽、动画时
 * 不再需要 structured clone 4000+ 个三角形。
 * ========================================================================== */
'use strict';

importScripts('math.js', 'shapes.js', 'scene.js', 'tracer.js');

var scene = null;
var params = null;
var extras = [];          // OBJ 等外部网格：单独下发，避免每帧克隆

/** 用参数重建场景（几何在 Worker 内生成，torus / BVH 有缓存） */
function rebuild() {
  if (!params) return;
  var p = {};
  for (var k in params) p[k] = params[k];
  p.extraObjects = extras;             // 参数里只存占位，几何走 extras
  scene = RT.Scene.build(p);
}

/** 渲染一个 tile：返回 w*h*3 的线性光强 */
function renderTile(job) {
  var W = job.W, H = job.H;
  var cam = scene.camera;
  var T = RT.Tracer;
  var n = job.n, cx = job.cell[0], cy = job.cell[1];
  var out = new Float32Array(job.w * job.h * 3);
  var dir = [0, 0, 0], col = [0, 0, 0];
  var ro = cam.pos;
  var k = 0;
  for (var y = 0; y < job.h; y++) {
    for (var x = 0; x < job.w; x++) {
      // 分层采样（stratified）：第 (cx,cy) 个格子内部再随机抖动 → 抗锯齿
      var sx = (cx + Math.random()) / n;
      var sy = (cy + Math.random()) / n;
      T.rayForPixel(cam, W, H, job.x + x, job.y + y, sx, sy, dir);
      T.trace(scene, ro, dir, 0, col);
      out[k++] = col[0];
      out[k++] = col[1];
      out[k++] = col[2];
    }
  }
  return out;
}

self.onmessage = function (e) {
  var msg = e.data;

  if (msg.type === 'setup') {
    params = msg.params || {};
    extras = msg.extras || [];
    rebuild();
    return;
  }
  if (msg.type === 'params') {          // 只有参数变（相机/灯光/时间）：重建场景即可
    params = msg.params || params;
    rebuild();
    return;
  }
  if (msg.type === 'tile') {
    if (!scene) return;
    var buf = renderTile(msg);
    self.postMessage({
      type: 'tile', id: msg.id, epoch: msg.epoch,
      x: msg.x, y: msg.y, w: msg.w, h: msg.h, buf: buf
    }, [buf.buffer]);
  }
};