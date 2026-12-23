/* ==========================================================================
 * ui.js —— 参数面板绑定：把控件读成渲染参数，把渲染统计写回界面
 * ========================================================================== */
(function (global) {
  'use strict';

  function init(handlers) {
    var $ = function (id) { return document.getElementById(id); };

    var st = {
      theta: 0.0, phi: 0.22, dist: 9.4, fov: 38, targetY: 1.05,
      n: 2, resScale: 1.0, maxDepth: 5, reflectScale: 1.0,
      shadows: true, reflections: true, refractions: true,
      proceduralSky: true, checker: true, animate: false,
      sunElev: 52, sunAzim: -38, sunPower: 26,
      fogDensity: 0.002, exposure: 0.85, time: 0,
      extraObjects: [], hideIco: false
    };

    /* ---------------- 标签同步 ---------------- */
    function syncLabels() {
      $('fovVal').textContent = st.fov + '°';
      $('distVal').textContent = st.dist.toFixed(1);
      $('elevVal').textContent = Math.round(st.phi * 180 / Math.PI) + '°';
      $('depthVal').textContent = st.maxDepth;
      $('reflVal').textContent = st.reflectScale.toFixed(2);
      $('sunElVal').textContent = Math.round(st.sunElev) + '°';
      $('sunAzVal').textContent = Math.round(st.sunAzim) + '°';
      $('resVal').textContent = Math.round(st.resScale * 100) + '%';
    }

    /* ---------------- 控件绑定 ---------------- */
    function bindRange(id, key, map) {
      var el = $(id);
      el.addEventListener('input', function () {
        var v = parseFloat(el.value);
        st[key] = map ? map(v) : v;
        syncLabels();
        handlers.changed();
      });
    }

    bindRange('fov', 'fov');
    bindRange('dist', 'dist');
    bindRange('elev', 'phi', function (v) { return v * Math.PI / 180; });
    bindRange('depth', 'maxDepth');
    bindRange('refl', 'reflectScale');
    bindRange('sunEl', 'sunElev');
    bindRange('sunAz', 'sunAzim');
    bindRange('res', 'resScale');

    $('aa').addEventListener('change', function () {
      st.n = parseInt($('aa').value, 10);
      handlers.changed();
    });

    function bindToggle(id, key, extra) {
      var el = $(id);
      el.addEventListener('change', function () {
        st[key] = el.checked;
        if (extra) extra(el.checked);
        handlers.changed();
      });
    }
    bindToggle('tShadows', 'shadows');
    bindToggle('tReflect', 'reflections');
    bindToggle('tRefract', 'refractions');
    bindToggle('tSky', 'proceduralSky');
    bindToggle('tChecker', 'checker');
    bindToggle('tAnim', 'animate', function (on) { handlers.animate(on); });

    $('renderBtn').addEventListener('click', function () { handlers.render(); });
    $('saveBtn').addEventListener('click', function () { handlers.save(); });
    var hqBtn = $('hqBtn');
    if (hqBtn) hqBtn.addEventListener('click', function () { handlers.hq(); });

    $('resetCam').addEventListener('click', function () {
      st.theta = 0; st.phi = 0.22; st.dist = 9.4; st.fov = 38;
      $('fov').value = 38; $('dist').value = 9.4; $('elev').value = 13;
      syncLabels();
      handlers.changed();
    });

    /* ---------------- OBJ 载入 ---------------- */
    $('objFile').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var note = $('objNote');
      note.textContent = '正在解析 ' + file.name + ' …';
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var mat = RT.material({
            albedo: [0.96, 0.96, 0.98], spec: 1.0, shininess: 600,
            reflect: 0.75, metal: true
          });
          var mesh = RT.Shapes.parseOBJ(String(reader.result), mat, file.name);
          RT.Shapes.translateMesh(mesh, -1.15, 1.00, 1.45);   // 左前展位
          st.extraObjects = [mesh];
          st.hideIco = true;
          note.textContent = file.name + '：' + mesh.tris.length + ' 个三角面，已载入到左前展位。';
          handlers.changed();
        } catch (err) {
          note.textContent = '解析失败：' + err.message;
        }
      };
      reader.readAsText(file);
    });

    /* ---------------- 统计与状态写回 ---------------- */
    function setStats(s) {
      $('stat-res').textContent = s.W + '×' + s.H;
      $('stat-spp').textContent = s.spp + '×';
      $('stat-time').textContent = s.seconds >= 1 ? s.seconds.toFixed(1) + 's' : Math.round(s.seconds * 1000) + 'ms';
      $('stat-mrps').textContent = (s.mrps * 1e3).toFixed(0) + 'k';
    }

    function setProgress(p) {
      var bar = $('bar');
      bar.style.width = Math.min(100, Math.max(0, p * 100)) + '%';
    }

    function setBadge(text) {
      $('threadBadge').textContent = text;
    }

    function setInfo(o) {
      $('iObj').textContent = o.objects;
      $('iTri').textContent = o.tris;
      $('iThr').textContent = o.threads;
    }

    syncLabels();

    return {
      state: st,
      syncLabels: syncLabels,
      setStats: setStats,
      setProgress: setProgress,
      setBadge: setBadge,
      setInfo: setInfo
    };
  }

  global.RT = global.RT || {};
  global.RT.UI = { init: init };
})(typeof self !== 'undefined' ? self : globalThis);