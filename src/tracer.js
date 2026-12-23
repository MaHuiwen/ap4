/* ==========================================================================
 * tracer.js —— Whitted 风格递归光线追踪器（CPU）
 * 教材对应：Ch13 光线追踪（主射线 / 阴影射线 / 反射 / 折射 / 递归）
 *           Ch6 Blinn–Phong 局部光照
 * ========================================================================== */
(function (global) {
  'use strict';

  var V = global.RT.V;
  var SH = global.RT.Shapes;

  var T = {};
  var EPS = 1e-4;

  /* ------------------------------ 相机 / 主射线 ------------------------------ */

  /**
   * 针孔相机：像素 (px,py) 内偏移 (sx,sy)∈[0,1) 采样 → 世界空间单位方向
   * 这是“每个像素生成一条主射线”的核心（等价于 gl.drawPixels 的输入阶段）
   */
  T.rayForPixel = function (cam, W, H, px, py, sx, sy, out) {
    var aspect = W / H;
    var ndcX = ((px + sx) / W) * 2 - 1;
    var ndcY = 1 - ((py + sy) / H) * 2;
    var tx = cam.tanHalf * aspect * ndcX;
    var ty = cam.tanHalf * ndcY;
    out[0] = cam.w[0] + cam.u[0] * tx + cam.v[0] * ty;
    out[1] = cam.w[1] + cam.u[1] * tx + cam.v[1] * ty;
    out[2] = cam.w[2] + cam.u[2] * tx + cam.v[2] * ty;
    return V.norm(out, out);
  };

  /* ------------------------------ 递归求值 ------------------------------ */

  var hits = [];        // 按深度复用的命中记录池
  var shadowHit = { t: 0, p: [0, 0, 0], n: [0, 0, 0], u: 0, v: 0, mat: null, obj: null };

  function getHit(depth) {
    if (!hits[depth]) {
      hits[depth] = { t: 0, p: [0, 0, 0], n: [0, 0, 0], u: 0, v: 0, mat: null, obj: null };
    }
    return hits[depth];
  }

  /* ------------------------------ 阴影透射 ------------------------------ */

  /** Schlick 近似的界面透过率：1 - F(θ) */
  function interfaceTransmit(ior, cosi) {
    var F0 = Math.pow((1 - ior) / (1 + ior), 2);
    var F = F0 + (1 - F0) * Math.pow(1 - cosi, 5);
    return 1 - F;
  }

  var shOrg = [0, 0, 0], shDir = [0, 0, 0], shVis = [1, 1, 1];

  /**
   * 阴影射线沿路径累积透射率（逐通道）：
   * 每次穿过玻璃界面乘 Schlick 透过率与染色，介质内部按 Beer–Lambert exp(-absorb·d) 衰减；
   * 途中命中任何不透明物体即完全遮挡。射线沿直线前进（不跟踪折射弯折），属于常用的廉价近似。
   */
  function shadowTransmit(scene, ox, oy, oz, rd, P, out) {
    var sh = shadowHit;
    var dist = 0, enterAt = -1;
    out[0] = out[1] = out[2] = 1;

    for (var hop = 0; hop < 8; hop++) {
      shOrg[0] = ox; shOrg[1] = oy; shOrg[2] = oz;
      if (!SH.intersectWorld(scene.objects, shOrg, rd, 1e30, sh)) return;   // 打到天空：通了

      var mat = sh.mat;
      if (!(mat.refract > 0 && P.refractions)) {                             // 不透明遮挡
        out[0] = out[1] = out[2] = 0;
        return;
      }

      var nd = sh.n[0] * rd[0] + sh.n[1] * rd[1] + sh.n[2] * rd[2];
      var cosi = Math.abs(nd);
      var tint = mat.tint || [1, 1, 1];
      var k = interfaceTransmit(mat.ior || 1.5, cosi);
      out[0] *= k * tint[0]; out[1] *= k * tint[1]; out[2] *= k * tint[2];

      dist += sh.t;
      if (nd < 0) {
        enterAt = dist;                                                      // 进入介质
      } else if (enterAt >= 0) {
        var att = Math.exp(-(mat.absorb || 0) * Math.max(0, dist - enterAt)); // 穿过玻璃厚度
        out[0] *= att; out[1] *= att; out[2] *= att;
        enterAt = -1;
      }

      var step = sh.t + 1e-3;
      ox += rd[0] * step; oy += rd[1] * step; oz += rd[2] * step;
      dist += 1e-3;
    }
  }

  /** 空气透视（距离雾）：远处物体向天空地平线颜色过渡，同时抑制远景棋盘走样 */
  function applyFog(out, t, scene) {
    var d = scene.params.fogDensity || 0;
    if (d <= 0) return out;
    var f = 1 - Math.exp(-t * d);
    if (f <= 0.0005) return out;
    var h = scene.sky.horizon || [0.70, 0.76, 0.86];
    out[0] += (h[0] - out[0]) * f;
    out[1] += (h[1] - out[1]) * f;
    out[2] += (h[2] - out[2]) * f;
    return out;
  }

  /**
   * trace(scene, ro, rd, depth, out) → 颜色（线性空间 RGB）
   * Whitted 递归：local shading(Blinn–Phong+阴影) + 反射 + 折射
   */
  T.trace = function (scene, ro, rd, depth, out) {
    out = out || [0, 0, 0];
    var P = scene.params;

    if (depth > P.maxDepth) { out[0] = out[1] = out[2] = 0; return out; }

    var hit = getHit(depth);
    var found = SH.intersectWorld(scene.objects, ro, rd, 1e30, hit);

    if (!found) {
      if (scene.sky.enabled) {
        var c = global.RT.Scene.skyColor(rd, scene.sky);
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      } else {
        out[0] = 0.42; out[1] = 0.46; out[2] = 0.55;
      }
      return out;
    }

    var mat = hit.mat;
    var n = hit.n;
    // 双面法线：平面与薄片需要把法线翻到与视线相反的一侧
    var facing = n[0] * rd[0] + n[1] * rd[1] + n[2] * rd[2];
    var nx = n[0], ny = n[1], nz = n[2];
    if (facing > 0) { nx = -nx; ny = -ny; nz = -nz; facing = -facing; }

    /* ---- 基色：程序化棋盘 ---- */
    var ar = mat.albedo[0], ag = mat.albedo[1], ab = mat.albedo[2];
    if (mat.checker) {
      var ck = mat.checker, sc = ck.scale;
      var ix = Math.floor(hit.u / sc), iz = Math.floor(hit.v / sc);
      var odd = ((ix + iz) & 1) === 0;
      var col = odd ? ck.c1 : ck.c2;
      ar = col[0]; ag = col[1]; ab = col[2];
      // 距离渐隐棋盘：远处趋向平均色，抑制掠射角的严重走样（简易 LOD）
      var lod = global.RT.smoothstep(10, 26, hit.t);
      if (lod > 0) {
        var mr = (ck.c1[0] + ck.c2[0]) * 0.5, mg = (ck.c1[1] + ck.c2[1]) * 0.5, mb = (ck.c1[2] + ck.c2[2]) * 0.5;
        ar = ar + (mr - ar) * lod;
        ag = ag + (mg - ag) * lod;
        ab = ab + (mb - ab) * lod;
      }
    }

    /* ---- 半球环境光（天空 + 地面反弹），廉价近似全局光照 ---- */
    var skyAmb = scene.sky.enabled
      ? global.RT.Scene.skyColor([nx * 0.4, Math.max(0.05, ny), nz * 0.4], {
          zenith: scene.sky.zenith, horizon: scene.sky.horizon,
          ground: scene.sky.ground, sunDir: scene.sky.sunDir,
          sunColor: scene.sky.sunColor, sunPower: 0.0
        })
      : [0.45, 0.48, 0.55];
    var hemi = 0.5 + 0.5 * ny;                     // 朝上更亮
    var amb = 0.11 * (0.35 + 0.65 * hemi);
    var r = ar * skyAmb[0] * amb;
    var g = ag * skyAmb[1] * amb;
    var b = ab * skyAmb[2] * amb;

    var isGlass = mat.refract > 0 && P.refractions;
    var localScale = isGlass ? 0.06 : 1.0;         // 透明介质本身几乎不参与漫反射

    /* ---- 直接光照：Blinn–Phong + 阴影射线 ---- */
    for (var li = 0; li < scene.lights.length; li++) {
      var L = scene.lights[li];
      var lx = L.dir[0], ly = L.dir[1], lz = L.dir[2];
      var ndl = nx * lx + ny * ly + nz * lz;
      if (ndl <= 0) continue;

      var vr = 1, vg = 1, vb = 1;
      if (P.shadows) {
        var bx = hit.p[0] + nx * EPS * 8, by = hit.p[1] + ny * EPS * 8, bz = hit.p[2] + nz * EPS * 8;
        shadowTransmit(scene, bx, by, bz, L.dir, P, shVis);
        vr = shVis[0]; vg = shVis[1]; vb = shVis[2];
      }
      if (vr <= 0.0005 && vg <= 0.0005 && vb <= 0.0005) continue;

      var li_ = L.intensity;
      r += ar * L.color[0] * li_ * vr * ndl;
      g += ag * L.color[1] * li_ * vg * ndl;
      b += ab * L.color[2] * li_ * vb * ndl;

      // 半程向量高光
      var hx = lx - rd[0], hy = ly - rd[1], hz = lz - rd[2];
      var hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
      hx /= hl; hy /= hl; hz /= hl;
      var ndh = nx * hx + ny * hy + nz * hz;
      if (ndh > 0) {
        var visAvg = (vr + vg + vb) / 3;
        var spec = Math.pow(ndh, mat.shininess) * mat.spec * li_ * visAvg;
        r += L.color[0] * spec;
        g += L.color[1] * spec;
        b += L.color[2] * spec;
      }
    }

    r *= localScale; g *= localScale; b *= localScale;

    /* ---- 镜面反射（递归，≥2 层） ---- */
    if (depth >= P.maxDepth) {
      out[0] = r; out[1] = g; out[2] = b;
      applyFog(out, hit.t, scene);
      return out;
    }

    var kR = global.RT.clamp01(mat.reflect * P.reflectScale);
    var canReflect = kR > 0.001 && P.reflections;
    var reflColor = null;

    if (canReflect) {
      var rr = V.reflect([0, 0, 0], rd, [nx, ny, nz]);
      var ro2 = [hit.p[0] + rr[0] * EPS * 8, hit.p[1] + rr[1] * EPS * 8, hit.p[2] + rr[2] * EPS * 8];
      reflColor = T.trace(scene, ro2, rr, depth + 1, [0, 0, 0]);
      if (mat.metal) {                              // 金属：反射被自身颜色调制
        reflColor[0] *= mat.albedo[0];
        reflColor[1] *= mat.albedo[1];
        reflColor[2] *= mat.albedo[2];
      }
    }

    /* ---- 折射：Snell + 全内反射 + Fresnel ---- */
    if (isGlass) {
      var entering = facing < 0;                    // facing = n·rd < 0 表示从外部进入
      var ior = mat.ior;
      var eta = entering ? 1 / ior : ior;
      var nIn = [entering ? nx : -nx, entering ? ny : -ny, entering ? nz : -nz];
      var cosi = -(rd[0] * nIn[0] + rd[1] * nIn[1] + rd[2] * nIn[2]);
      var sin2t = eta * eta * (1 - cosi * cosi);

      var F0 = Math.pow((1 - ior) / (1 + ior), 2);
      var fres = F0 + (1 - F0) * Math.pow(1 - cosi, 5);
      if (sin2t > 1) fres = 1;                      // 全内反射

      var outR = fres, outT = 1 - fres;
      var trans = null;
      if (sin2t <= 1) {
        var cost = Math.sqrt(1 - sin2t);
        var td = [
          eta * rd[0] + (eta * cosi - cost) * nIn[0],
          eta * rd[1] + (eta * cosi - cost) * nIn[1],
          eta * rd[2] + (eta * cosi - cost) * nIn[2]
        ];
        V.norm(td, td);
        var ro3 = [hit.p[0] + td[0] * EPS * 8, hit.p[1] + td[1] * EPS * 8, hit.p[2] + td[2] * EPS * 8];
        trans = T.trace(scene, ro3, td, depth + 1, [0, 0, 0]);
        // 介质吸收：Beer–Lambert（薄玻璃几乎不变色）
        var att = Math.exp(-mat.absorb * hit.t);
        var tint = mat.tint || [1, 1, 1];
        trans[0] *= tint[0] * att;
        trans[1] *= tint[1] * att;
        trans[2] *= tint[2] * att;
      }

      if (!reflColor) {
        var rr2 = V.reflect([0, 0, 0], rd, [nx, ny, nz]);
        var ro4 = [hit.p[0] + rr2[0] * EPS * 8, hit.p[1] + rr2[1] * EPS * 8, hit.p[2] + rr2[2] * EPS * 8];
        reflColor = T.trace(scene, ro4, rr2, depth + 1, [0, 0, 0]);
      }

      r += (reflColor[0] * outR) + (trans ? trans[0] * outT : 0);
      g += (reflColor[1] * outR) + (trans ? trans[1] * outT : 0);
      b += (reflColor[2] * outR) + (trans ? trans[2] * outT : 0);

      out[0] = r; out[1] = g; out[2] = b;
      applyFog(out, hit.t, scene);
      return out;
    }

    if (reflColor) {
      r = r * (1 - kR) + reflColor[0] * kR;
      g = g * (1 - kR) + reflColor[1] * kR;
      b = b * (1 - kR) + reflColor[2] * kR;
    }

    out[0] = r; out[1] = g; out[2] = b;
    applyFog(out, hit.t, scene);
    return out;
  };

  global.RT = global.RT || {};
  global.RT.Tracer = T;
})(typeof self !== 'undefined' ? self : globalThis);
