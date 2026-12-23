/* ==========================================================================
 * scene.js —— 材质、相机、灯光与场景描述（场景完全由代码构造）
 * 教材对应：Ch6 光照模型；Ch13 光线追踪；Ch10 程序化方法（棋盘 / 天空）
 * ========================================================================== */
(function (global) {
  'use strict';

  var V = global.RT.V;
  var SH = global.RT.Shapes;

  /* ------------------------------ 材质 ------------------------------ */

  function material(o) {
    return Object.assign({
      albedo: [0.8, 0.8, 0.8],   // 漫反射基色
      spec: 0.35,                // 高光强度（Blinn–Phong）
      shininess: 64,             // 高光指数
      reflect: 0.0,              // 反射率 0~1
      refract: 0.0,              // 折射强度（>0 即透明介质）
      ior: 1.5,                  // 折射率
      absorb: 0.0,               // 介质吸收（玻璃厚度着色）
      checker: null,             // 程序化棋盘 {c1, c2, scale, offset}
      emissive: null
    }, o || {});
  }

  /* ------------------------------ 相机 ------------------------------ */

  /** 由轨道参数（方位角/仰角/距离）构造针孔相机基 */
  function makeCamera(p) {
    var target = [0, p.targetY, 0];
    var cp = Math.cos(p.phi), sp = Math.sin(p.phi);
    var pos = [
      target[0] + p.dist * cp * Math.sin(p.theta),
      target[1] + p.dist * sp,
      target[2] + p.dist * cp * Math.cos(p.theta)
    ];
    var w = V.norm([0, 0, 0], V.sub([0, 0, 0], target, pos));   // 视线方向
    var upHint = [0, 1, 0];
    var right = V.norm([0, 0, 0], V.cross([0, 0, 0], w, upHint));
    var up = V.cross([0, 0, 0], right, w);
    return {
      pos: pos, target: target,
      w: w, u: right, v: up,
      tanHalf: Math.tan(p.fov * Math.PI / 360),
      fov: p.fov
    };
  }

  /* ------------------------------ 程序化天空 ------------------------------ */

  function skyColor(dir, cfg) {
    var out = [0, 0, 0];
    var t = RT.clamp01(dir[1] * 0.5 + 0.5);
    // 天顶 → 地平线 渐变（不依赖贴图，纯程序化）
    var zen = cfg.zenith, hor = cfg.horizon, gnd = cfg.ground;
    if (dir[1] >= 0) {
      var k = Math.pow(dir[1], 0.42);
      out[0] = RT.mix(hor[0], zen[0], k);
      out[1] = RT.mix(hor[1], zen[1], k);
      out[2] = RT.mix(hor[2], zen[2], k);
    } else {
      var k2 = RT.clamp01(-dir[1] * 3);
      out[0] = RT.mix(hor[0], gnd[0], k2);
      out[1] = RT.mix(hor[1], gnd[1], k2);
      out[2] = RT.mix(hor[2], gnd[2], k2);
    }
    // 太阳光晕 + 太阳圆盘
    var sd = dir[0] * cfg.sunDir[0] + dir[1] * cfg.sunDir[1] + dir[2] * cfg.sunDir[2];
    if (sd > 0) {
      var disk = Math.pow(sd, 1600) * cfg.sunPower;
      var glow = Math.pow(sd, 12) * 0.22;
      out[0] += cfg.sunColor[0] * (disk + glow);
      out[1] += cfg.sunColor[1] * (disk + glow);
      out[2] += cfg.sunColor[2] * (disk + glow);
    }
    return out;
  }

  /* ------------------------------ 场景构造 ------------------------------ */

  var DEFAULTS = {
    // 相机
    theta: 0.0, phi: 0.22, dist: 9.4, targetY: 1.05, fov: 38,
    // 光
    sunElev: 52, sunAzim: -38, sunPower: 26,
    // 渲染
    maxDepth: 5, reflectScale: 1.0, shadows: true,
    reflections: true, refractions: true, proceduralSky: true,
    checker: true, animate: false, time: 0, fogDensity: 0.002,
    exposure: 0.85
  };

  /**
   * 按参数构造一帧场景（纯函数：同一组参数得到同一场景）
   * 返回 { objects, camera, lights, sky, meshStats }
   */
  function build(p) {
    var params = Object.assign({}, DEFAULTS, p || {});
    var objects = [];
    var t = params.time || 0;

    /* --- 地面：棋盘程序化材质 + 轻微镜面 --- */
    var groundMat = material({
      albedo: [0.55, 0.56, 0.60],
      spec: 0.35, shininess: 48, reflect: 0.12,
      checker: params.checker
        ? { c1: [0.50, 0.51, 0.55], c2: [0.07, 0.08, 0.10], scale: 1.0 }
        : null
    });
    objects.push(SH.plane([0, 0, 0], [0, 1, 0], groundMat));

    /* --- 1. 哑光珊瑚红球 --- */
    var matte = material({
      albedo: [0.86, 0.09, 0.10], spec: 0.35, shininess: 64, reflect: 0.06
    });
    objects.push(SH.sphere([-2.85, 1.05, 0.30], 1.05, matte));

    /* --- 2. 镜面铬球（高反射，可调） --- */
    var chrome = material({
      albedo: [0.94, 0.95, 0.98], spec: 1.0, shininess: 900, reflect: 0.95, metal: true
    });
    objects.push(SH.sphere([-1.10 + 0.12 * Math.sin(t * 0.6), 1.0, -1.20], 1.0, chrome));

    /* --- 3. 玻璃球（折射 + 全内反射） --- */
    var glass = material({
      albedo: [0.95, 0.98, 1.0], spec: 1.0, shininess: 800,
      refract: 1.0, ior: 1.48, absorb: 0.10,
      tint: [0.86, 0.96, 1.0]
    });
    objects.push(SH.sphere([0.85, 1.05 + 0.05 * Math.sin(t * 1.2), 0.90], 1.05, glass));

    /* --- 4. 金色多面体（三角网格求交 + BVH） --- */
    var gold = material({
      albedo: [1.0, 0.62, 0.12], spec: 1.0, shininess: 300, reflect: 0.62, metal: true
    });
    var meshTris = 0;
    if (!params.hideIco) {
      var ico = SH.icosahedron(0.46, gold);
      rotateMeshY(ico, t * 0.9);
      SH.translateMesh(ico, -2.15, 0.42, 1.70);
      objects.push(ico);
      meshTris += ico.tris.length;
    }

    /* --- 5. 铜色圆环（网格 + 顶点法线光滑着色） --- */
    var copper = material({
      albedo: [0.92, 0.38, 0.16], spec: 1.0, shininess: 220, reflect: 0.42, metal: true
    });
    var torus = getTorus(copper);      // 静态几何：只生成一次，避免交互时反复重建 BVH
    objects.push(torus);
    meshTris += torus.tris.length;

    /* --- 6. 可选的 OBJ 模型（由 UI 载入，如 Utah 茶壶） --- */
    if (params.extraObjects && params.extraObjects.length) {
      for (var e = 0; e < params.extraObjects.length; e++) {
        objects.push(params.extraObjects[e]);
        meshTris += params.extraObjects[e].tris.length;
      }
    }

    /* --- 灯光：主光（太阳）+ 补光 --- */
    var el = params.sunElev * Math.PI / 180;
    var az = params.sunAzim * Math.PI / 180;
    var sunDir = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
    var lights = [
      { dir: sunDir, color: [1.0, 0.96, 0.88], intensity: 1.55 },
      { dir: V.norm([0, 0, 0], [0.62, 0.28, 0.72]), color: [0.45, 0.62, 1.0], intensity: 0.20 },
      { dir: V.norm([0, 0, 0], [-0.55, 0.35, -0.85]), color: [1.0, 0.86, 0.62], intensity: 0.34 }
    ];

    var sky = {
      zenith: [0.04, 0.11, 0.38],
      horizon: [0.44, 0.58, 0.81],
      ground: [0.10, 0.10, 0.12],
      sunDir: sunDir,
      sunColor: [1.0, 0.92, 0.78],
      sunPower: params.proceduralSky ? params.sunPower : 0.0,
      enabled: params.proceduralSky
    };

    return {
      objects: objects,
      camera: makeCamera(params),
      lights: lights,
      sky: sky,
      params: params,
      stats: { meshTris: meshTris, objects: objects.length }
    };
  }

  /* ------------------------------ 几何缓存 ------------------------------ */

  var torusCache = null;
  function getTorus(mat) {
    if (torusCache) { torusCache.mat = mat; torusCache.tris.forEach(function (t) { t.mat = mat; }); return torusCache; }
    var m = SH.torus(0.78, 0.24, 72, 28, mat);
    tiltMesh(m, -1.05);
    SH.translateMesh(m, 2.90, 0.95, 0.00);
    torusCache = m;
    return m;
  }

  /* ------------------------------ 网格变换 ------------------------------ */

  function rotateMeshY(mesh, angle) {
    var c = Math.cos(angle), s = Math.sin(angle);
    mesh.tris.forEach(function (tri) {
      ['a', 'b', 'c'].forEach(function (k) {
        var p = tri[k];
        tri[k] = [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
      });
      if (tri.na) {
        ['na', 'nb', 'nc'].forEach(function (k) {
          var n = tri[k];
          tri[k] = [n[0] * c + n[2] * s, n[1], -n[0] * s + n[2] * c];
        });
      }
    });
    mesh.bvh = buildBVHOf(mesh);
    return mesh;
  }

  /** 绕 X 轴倾斜（圆环立起来一点，能反射整片天空） */
  function tiltMesh(mesh, angle) {
    var c = Math.cos(angle), s = Math.sin(angle);
    mesh.tris.forEach(function (tri) {
      ['a', 'b', 'c'].forEach(function (k) {
        var p = tri[k];
        tri[k] = [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
      });
      if (tri.na) {
        ['na', 'nb', 'nc'].forEach(function (k) {
          var n = tri[k];
          tri[k] = [n[0], n[1] * c - n[2] * s, n[1] * s + n[2] * c];
        });
      }
    });
    mesh.bvh = buildBVHOf(mesh);
    return mesh;
  }

  // 网格变换后重建 BVH 加速结构
  function buildBVHOf(mesh) {
    return SH.buildBVH(mesh.tris);
  }

  global.RT = global.RT || {};
  global.RT.material = material;
  global.RT.Scene = { build: build, makeCamera: makeCamera, skyColor: skyColor, DEFAULTS: DEFAULTS };
})(typeof self !== 'undefined' ? self : globalThis);









