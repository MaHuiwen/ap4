/* ==========================================================================
 * math.js —— 向量与标量工具（无对象分配风格：尽量使用 out 参数）
 * 教材对应：Ch4 向量/矩阵基础；Ch13 光线追踪中所有几何运算的底层
 * ========================================================================== */
(function (global) {
  'use strict';

  var V = {};

  V.mk = function (x, y, z) { return [x || 0, y || 0, z || 0]; };
  V.clone = function (a) { return [a[0], a[1], a[2]]; };
  V.copy = function (o, a) { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; };
  V.set = function (o, x, y, z) { o[0] = x; o[1] = y; o[2] = z; return o; };

  V.add = function (o, a, b) { o[0] = a[0] + b[0]; o[1] = a[1] + b[1]; o[2] = a[2] + b[2]; return o; };
  V.sub = function (o, a, b) { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; return o; };
  V.mul = function (o, a, s) { o[0] = a[0] * s; o[1] = a[1] * s; o[2] = a[2] * s; return o; };
  V.addScaled = function (o, a, b, s) { o[0] = a[0] + b[0] * s; o[1] = a[1] + b[1] * s; o[2] = a[2] + b[2] * s; return o; };
  V.mulv = function (o, a, b) { o[0] = a[0] * b[0]; o[1] = a[1] * b[1]; o[2] = a[2] * b[2]; return o; };
  V.neg = function (o, a) { o[0] = -a[0]; o[1] = -a[1]; o[2] = -a[2]; return o; };

  V.dot = function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };

  V.cross = function (o, a, b) {
    var ax = a[0], ay = a[1], az = a[2], bx = b[0], by = b[1], bz = b[2];
    o[0] = ay * bz - az * by;
    o[1] = az * bx - ax * bz;
    o[2] = ax * by - ay * bx;
    return o;
  };

  V.len2 = function (a) { return a[0] * a[0] + a[1] * a[1] + a[2] * a[2]; };
  V.len = function (a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); };

  V.norm = function (o, a) {
    var l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
    if (l < 1e-12) { o[0] = 0; o[1] = 0; o[2] = 0; return o; }
    var inv = 1 / l;
    o[0] = a[0] * inv; o[1] = a[1] * inv; o[2] = a[2] * inv;
    return o;
  };

  V.lerp = function (o, a, b, t) {
    o[0] = a[0] + (b[0] - a[0]) * t;
    o[1] = a[1] + (b[1] - a[1]) * t;
    o[2] = a[2] + (b[2] - a[2]) * t;
    return o;
  };

  /** 反射：d - 2(d·n)n，n 为单位法线 */
  V.reflect = function (o, d, n) {
    var k = 2 * (d[0] * n[0] + d[1] * n[1] + d[2] * n[2]);
    o[0] = d[0] - k * n[0];
    o[1] = d[1] - k * n[1];
    o[2] = d[2] - k * n[2];
    return o;
  };

  global.RT = global.RT || {};
  global.RT.V = V;

  global.RT.clamp = function (x, a, b) { return x < a ? a : (x > b ? b : x); };
  global.RT.clamp01 = function (x) { return x < 0 ? 0 : (x > 1 ? 1 : x); };
  global.RT.mix = function (a, b, t) { return a + (b - a) * t; };
  global.RT.smoothstep = function (e0, e1, x) {
    var t = (x - e0) / (e1 - e0);
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    return t * t * (3 - 2 * t);
  };
  /** 线性 → sRGB 伽马校正（显示前调用） */
  global.RT.gamma = function (c) {
    c = c < 0 ? 0 : c;
    return Math.pow(c, 1 / 2.2);
  };

  /** ACES 近似色调映射（保留高光细节，避免死白） */
  global.RT.aces = function (x) {
    if (x <= 0) return 0;
    return (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  };
})(typeof self !== 'undefined' ? self : globalThis);