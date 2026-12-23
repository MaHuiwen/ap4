/* ==========================================================================
 * shapes.js —— 图元的解析求交 + 三角形网格 + BVH 加速结构
 * 教材对应：Ch11 网格表示；Ch13 光线与表面求交
 * ========================================================================== */
(function (global) {
  'use strict';

  var EPS = 1e-6;
  var S = {};

  /* ------------------------------ 图元构造 ------------------------------ */

  S.sphere = function (c, r, mat) {
    return { type: 'sphere', c: [c[0], c[1], c[2]], r: r, mat: mat };
  };

  /** 无限平面：过点 p，法线 n */
  S.plane = function (p, n, mat) {
    return { type: 'plane', p: [p[0], p[1], p[2]], n: [n[0], n[1], n[2]], mat: mat };
  };

  S.triangle = function (a, b, c, mat, na, nb, nc) {
    return { type: 'tri', a: a, b: b, c: c, na: na || null, nb: nb || null, nc: nc || null, mat: mat };
  };

  S.mesh = function (tris, mat, name) {
    for (var i = 0; i < tris.length; i++) tris[i].mat = mat;   // 三角形共享网格材质
    var m = { type: 'mesh', tris: tris, mat: mat, name: name || 'mesh' };
    m.bvh = buildBVH(tris);
    return m;
  };

  /* ------------------------------ 求交核心 ------------------------------ */

  /** 求出最近交点，写入 hit（t / p / n / u / v / mat / obj），返回布尔值 */
  S.intersectWorld = function (objects, ro, rd, tmax, hit) {
    var best = tmax, found = false, tmpHit = { t: 0, p: [0, 0, 0], n: [0, 0, 0], u: 0, v: 0, mat: null, obj: null };
    for (var i = 0; i < objects.length; i++) {
      if (intersectObject(objects[i], ro, rd, best, tmpHit)) {
        best = tmpHit.t;
        hit.t = tmpHit.t;
        hit.p[0] = tmpHit.p[0]; hit.p[1] = tmpHit.p[1]; hit.p[2] = tmpHit.p[2];
        hit.n[0] = tmpHit.n[0]; hit.n[1] = tmpHit.n[1]; hit.n[2] = tmpHit.n[2];
        hit.u = tmpHit.u; hit.v = tmpHit.v;
        hit.mat = tmpHit.mat; hit.obj = tmpHit.obj;
        found = true;
      }
    }
    return found;
  };

  function intersectObject(obj, ro, rd, tmax, hit) {
    switch (obj.type) {
      case 'sphere': return hitSphere(obj, ro, rd, tmax, hit);
      case 'plane': return hitPlane(obj, ro, rd, tmax, hit);
      case 'mesh': return hitMesh(obj, ro, rd, tmax, hit);
    }
    return false;
  }

  /* ---- 球体：|o + t d - c|² = r² ---- */
  function hitSphere(s, ro, rd, tmax, hit) {
    var ocx = ro[0] - s.c[0], ocy = ro[1] - s.c[1], ocz = ro[2] - s.c[2];
    var b = ocx * rd[0] + ocy * rd[1] + ocz * rd[2];
    var c = ocx * ocx + ocy * ocy + ocz * ocz - s.r * s.r;
    var disc = b * b - c;
    if (disc < 0) return false;
    var sq = Math.sqrt(disc);
    var t = -b - sq;
    if (t < EPS) t = -b + sq;
    if (t < EPS || t > tmax) return false;
    hit.t = t;
    hit.p[0] = ro[0] + rd[0] * t;
    hit.p[1] = ro[1] + rd[1] * t;
    hit.p[2] = ro[2] + rd[2] * t;
    var inv = 1 / s.r;
    hit.n[0] = (hit.p[0] - s.c[0]) * inv;
    hit.n[1] = (hit.p[1] - s.c[1]) * inv;
    hit.n[2] = (hit.p[2] - s.c[2]) * inv;
    hit.u = 0; hit.v = 0;
    hit.mat = s.mat; hit.obj = s;
    return true;
  }

  /* ---- 平面：t = ((p0 - o)·n) / (d·n) ---- */
  function hitPlane(pl, ro, rd, tmax, hit) {
    var denom = rd[0] * pl.n[0] + rd[1] * pl.n[1] + rd[2] * pl.n[2];
    if (Math.abs(denom) < 1e-9) return false;
    var t = ((pl.p[0] - ro[0]) * pl.n[0] + (pl.p[1] - ro[1]) * pl.n[1] + (pl.p[2] - ro[2]) * pl.n[2]) / denom;
    if (t < EPS || t > tmax) return false;
    hit.t = t;
    hit.p[0] = ro[0] + rd[0] * t;
    hit.p[1] = ro[1] + rd[1] * t;
    hit.p[2] = ro[2] + rd[2] * t;
    hit.n[0] = pl.n[0]; hit.n[1] = pl.n[1]; hit.n[2] = pl.n[2];
    hit.u = hit.p[0]; hit.v = hit.p[2];          // 平面用世界坐标做程序化图案的 UV
    hit.mat = pl.mat; hit.obj = pl;
    return true;
  }

  /* ---- 三角形：Möller–Trumbore ---- */
  function hitTriangle(tri, ro, rd, tmax, hit) {
    var ax = tri.a[0], ay = tri.a[1], az = tri.a[2];
    var e1x = tri.b[0] - ax, e1y = tri.b[1] - ay, e1z = tri.b[2] - az;
    var e2x = tri.c[0] - ax, e2y = tri.c[1] - ay, e2z = tri.c[2] - az;

    var px = rd[1] * e2z - rd[2] * e2y;
    var py = rd[2] * e2x - rd[0] * e2z;
    var pz = rd[0] * e2y - rd[1] * e2x;
    var det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-9) return false;
    var invDet = 1 / det;

    var tx = ro[0] - ax, ty = ro[1] - ay, tz = ro[2] - az;
    var u = (tx * px + ty * py + tz * pz) * invDet;
    if (u < 0 || u > 1) return false;

    var qx = ty * e1z - tz * e1y;
    var qy = tz * e1x - tx * e1z;
    var qz = tx * e1y - ty * e1x;
    var v = (rd[0] * qx + rd[1] * qy + rd[2] * qz) * invDet;
    if (v < 0 || u + v > 1) return false;

    var t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
    if (t < EPS || t > tmax) return false;

    hit.t = t;
    hit.p[0] = ro[0] + rd[0] * t;
    hit.p[1] = ro[1] + rd[1] * t;
    hit.p[2] = ro[2] + rd[2] * t;

    if (tri.na) {                                   // 顶点法线插值 → 光滑着色
      var w = 1 - u - v;
      var nx = tri.na[0] * w + tri.nb[0] * u + tri.nc[0] * v;
      var ny = tri.na[1] * w + tri.nb[1] * u + tri.nc[1] * v;
      var nz = tri.na[2] * w + tri.nb[2] * u + tri.nc[2] * v;
      var l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      hit.n[0] = nx / l; hit.n[1] = ny / l; hit.n[2] = nz / l;
    } else {
      var cx = e1y * e2z - e1z * e2y;
      var cy = e1z * e2x - e1x * e2z;
      var cz = e1x * e2y - e1y * e2x;
      var l2 = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
      hit.n[0] = cx / l2; hit.n[1] = cy / l2; hit.n[2] = cz / l2;
    }
    hit.u = u; hit.v = v;
    hit.mat = tri.mat; hit.obj = tri;
    return true;
  }

  /* ---- 网格：BVH 遍历 ---- */
  function hitMesh(mesh, ro, rd, tmax, hit) {
    var best = tmax, found = false;
    var tmp = { t: 0, p: [0, 0, 0], n: [0, 0, 0], u: 0, v: 0, mat: mesh.mat, obj: mesh };
    var stack = hitMesh._stack || (hitMesh._stack = []);
    var sp = 0;
    stack[sp++] = mesh.bvh;
    while (sp > 0) {
      var node = stack[--sp];
      if (!boxHit(node.min, node.max, ro, rd, best)) continue;
      if (node.leaf) {
        for (var i = 0; i < node.tris.length; i++) {
          if (hitTriangle(node.tris[i], ro, rd, best, tmp)) {
            best = tmp.t; found = true;
            hit.t = tmp.t;
            hit.p[0] = tmp.p[0]; hit.p[1] = tmp.p[1]; hit.p[2] = tmp.p[2];
            hit.n[0] = tmp.n[0]; hit.n[1] = tmp.n[1]; hit.n[2] = tmp.n[2];
            hit.u = tmp.u; hit.v = tmp.v;
            hit.mat = tmp.mat; hit.obj = tmp.obj;
          }
        }
      } else {
        stack[sp++] = node.l;
        stack[sp++] = node.r;
      }
    }
    return found;
  }

  /* ------------------------------ AABB / BVH ------------------------------ */

  function boxHit(min, max, ro, rd, tmax) {
    var t0 = 0.0001, t1 = tmax, inv, ta, tb, tmp;
    for (var i = 0; i < 3; i++) {
      inv = 1 / (Math.abs(rd[i]) < 1e-12 ? 1e-12 : rd[i]);
      ta = (min[i] - ro[i]) * inv;
      tb = (max[i] - ro[i]) * inv;
      if (ta > tb) { tmp = ta; ta = tb; tb = tmp; }
      if (ta > t0) t0 = ta;
      if (tb < t1) t1 = tb;
      if (t1 < t0) return false;
    }
    return true;
  }

  function triBounds(t) {
    var min = [0, 0, 0], max = [0, 0, 0];
    for (var i = 0; i < 3; i++) {
      min[i] = Math.min(t.a[i], t.b[i], t.c[i]);
      max[i] = Math.max(t.a[i], t.b[i], t.c[i]);
    }
    return { min: min, max: max };
  }

  /** 中位数分割 BVH（最长轴），叶子容量 8 */
  function buildBVH(tris) {
    var items = tris.map(function (t) {
      var b = triBounds(t);
      t._min = b.min; t._max = b.max;
      t._cen = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
      return t;
    });
    return buildNode(items);
  }

  function buildNode(items) {
    var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    var cmin = [Infinity, Infinity, Infinity], cmax = [-Infinity, -Infinity, -Infinity];
    for (var i = 0; i < items.length; i++) {
      var t = items[i];
      for (var k = 0; k < 3; k++) {
        if (t._min[k] < min[k]) min[k] = t._min[k];
        if (t._max[k] > max[k]) max[k] = t._max[k];
        if (t._cen[k] < cmin[k]) cmin[k] = t._cen[k];
        if (t._cen[k] > cmax[k]) cmax[k] = t._cen[k];
      }
    }
    var node = { min: min, max: max, leaf: true, tris: items };
    if (items.length <= 8) return node;

    var axis = 0, ext = cmax[0] - cmin[0];
    for (var a = 1; a < 3; a++) {
      if (cmax[a] - cmin[a] > ext) { ext = cmax[a] - cmin[a]; axis = a; }
    }
    if (ext < 1e-12) return node;

    items.sort(function (p, q) { return p._cen[axis] - q._cen[axis]; });
    var mid = items.length >> 1;
    node.leaf = false;
    node.tris = null;
    node.l = buildNode(items.slice(0, mid));
    node.r = buildNode(items.slice(mid));
    return node;
  }

  /* ------------------------------ 程序化网格 ------------------------------ */

  /** 圆环（甜甜圈）：axis = Y，返回带顶点法线的平滑网格 */
  S.torus = function (R, r, nu, nv, mat) {
    var tris = [];
    var verts = [], norms = [];
    for (var i = 0; i <= nu; i++) {
      var u = i / nu * Math.PI * 2;
      var cu = Math.cos(u), su = Math.sin(u);
      for (var j = 0; j <= nv; j++) {
        var v = j / nv * Math.PI * 2;
        var cv = Math.cos(v), sv = Math.sin(v);
        var x = (R + r * cv) * cu, y = r * sv, z = (R + r * cv) * su;
        verts.push([x, y, z]);
        norms.push([cv * cu, sv, cv * su]);
      }
    }
    var stride = nv + 1;
    for (var ii = 0; ii < nu; ii++) {
      for (var jj = 0; jj < nv; jj++) {
        var i0 = ii * stride + jj, i1 = (ii + 1) * stride + jj;
        var i2 = i0 + 1, i3 = i1 + 1;
        tris.push({ a: verts[i0], b: verts[i1], c: verts[i3], na: norms[i0], nb: norms[i1], nc: norms[i3] });
        tris.push({ a: verts[i0], b: verts[i3], c: verts[i2], na: norms[i0], nb: norms[i3], nc: norms[i2] });
      }
    }
    return S.mesh(tris, mat, 'torus');
  };

  /** 二十面体（低多边形展示用 / BVH 演示） */
  S.icosahedron = function (radius, mat) {
    var t = (1 + Math.sqrt(5)) / 2;
    var v = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
    ].map(function (p) {
      var l = Math.hypot(p[0], p[1], p[2]);
      return [p[0] / l * radius, p[1] / l * radius, p[2] / l * radius];
    });
    var f = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
    ];
    var tris = f.map(function (id) {
      return { a: v[id[0]], b: v[id[1]], c: v[id[2]], na: null, nb: null, nc: null };
    });
    return S.mesh(tris, mat, 'icosahedron');
  };

  /* ------------------------------ OBJ 加载 ------------------------------ */

  /**
   * 解析 Wavefront OBJ（支持 v / vn / f，f 允许 v/vt/vn 与负索引）
   * 返回可直接加入场景的 mesh；若有多组顶点法线则做光滑着色
   */
  S.parseOBJ = function (text, mat, name) {
    var pos = [], nor = [], tris = [];
    var lines = text.split(/\r?\n/);
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li].trim();
      if (!line || line[0] === '#') continue;
      var parts = line.split(/\s+/);
      var tag = parts[0];
      if (tag === 'v') {
        pos.push([parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])]);
      } else if (tag === 'vn') {
        nor.push([parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])]);
      } else if (tag === 'f') {
        var ids = [];
        for (var i = 1; i < parts.length; i++) {
          var seg = parts[i].split('/');
          var vi = parseInt(seg[0], 10);
          vi = vi < 0 ? pos.length + vi : vi - 1;
          var ni = seg[2] ? parseInt(seg[2], 10) : 0;
          ni = ni ? (ni < 0 ? nor.length + ni : ni - 1) : -1;
          ids.push([vi, ni]);
        }
        // 多边形扇形三角化
        for (var k = 1; k + 1 < ids.length; k++) {
          var A = ids[0], B = ids[k], C = ids[k + 1];
          if (A[0] < 0 || B[0] < 0 || C[0] < 0) continue;
          if (!pos[A[0]] || !pos[B[0]] || !pos[C[0]]) continue;
          tris.push({
            a: pos[A[0]], b: pos[B[0]], c: pos[C[0]],
            na: A[1] >= 0 ? nor[A[1]] : null,
            nb: B[1] >= 0 ? nor[B[1]] : null,
            nc: C[1] >= 0 ? nor[C[1]] : null
          });
        }
      }
    }
    if (!tris.length) throw new Error('OBJ 中没有可用的三角面');
    // 归一化尺寸：把模型约束到半径 1 的包围球内，方便直接摆进场景
    var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    pos.forEach(function (p) {
      for (var i = 0; i < 3; i++) {
        if (p[i] < min[i]) min[i] = p[i];
        if (p[i] > max[i]) max[i] = p[i];
      }
    });
    var ctr = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    var size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
    var s = 2 / size;
    tris.forEach(function (t) {
      ['a', 'b', 'c'].forEach(function (key) {
        t[key] = [(t[key][0] - ctr[0]) * s, (t[key][1] - ctr[1]) * s, (t[key][2] - ctr[2]) * s];
      });
    });
    return S.mesh(tris, mat, name || 'obj');
  };

  /** 网格整体平移（OBJ 模型摆位用） */
  S.translateMesh = function (mesh, dx, dy, dz) {
    mesh.tris.forEach(function (t) {
      ['a', 'b', 'c'].forEach(function (key) {
        t[key] = [t[key][0] + dx, t[key][1] + dy, t[key][2] + dz];
      });
    });
    mesh.bvh = buildBVH(mesh.tris);
    return mesh;
  };

  global.RT = global.RT || {};
  S.buildBVH = buildBVH;                 // 供 scene.js 做网格变换后重建加速结构
  global.RT.Shapes = S;
})(typeof self !== 'undefined' ? self : globalThis);