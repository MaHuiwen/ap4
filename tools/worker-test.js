/* Worker 协议自测（Node）：桩掉 importScripts / postMessage，验证「只发参数」的
 * setup / params / tile 三条消息能正确重建场景并渲染出图块。
 * 用法：node tools/worker-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'src');

let posted = [];
// Worker 里的 self 就是全局对象：
global.self = globalThis;
global.postMessage = function (msg) { posted.push(msg); };
global.self.onmessage = null;

global.importScripts = function () {
  for (const f of arguments) {
    require(path.join(srcDir, f));
  }
};

// worker.js 里用到了 self.onmessage 赋值，这里把源码跑在全局上下文
const workerCode = fs.readFileSync(path.join(srcDir, 'worker.js'), 'utf8');
new Function('self', 'importScripts', workerCode)(global.self, global.importScripts);

const send = (msg) => global.self.onmessage({ data: msg });

function checkTile(label) {
  posted = [];
  // 取画面中央一块（能看到物体），机位/场景变化才会反映出来
  send({ type: 'tile', id: 1, x: 140, y: 84, w: 16, h: 16, W: 320, H: 200, n: 1, cell: [0, 0] });
  const msg = posted.find(m => m.type === 'tile');
  if (!msg) throw new Error(label + '：没有回传图块');
  let bad = 0, sum = 0;
  for (let i = 0; i < msg.buf.length; i++) {
    if (!isFinite(msg.buf[i])) bad++;
    sum += msg.buf[i];
  }
  const mean = sum / (msg.buf.length / 3);
  console.log(`${label}：${msg.buf.length / 3} 像素，非有限值 ${bad}，平均亮度 ${mean.toFixed(3)}`);
  if (bad) throw new Error(label + '：出现 NaN/Infinity');
  return mean;
}

/* 1) setup：只发参数（无几何），Worker 自己 build */
send({ type: 'setup', params: { theta: 0, phi: 0.22, dist: 9.4, fov: 38, maxDepth: 5 }, extras: [] });
const s1 = checkTile('setup 后渲染');

/* 2) params：换机位参数，应重建场景 */
send({ type: 'params', params: { theta: 0.6, phi: 0.22, dist: 9.4, fov: 38, maxDepth: 5 } });
const s2 = checkTile('params 后渲染');
if (Math.abs(s1 - s2) < 0.02) throw new Error('机位变化后画面没有变化，参数没有生效');

/* 3) 带 extras 的 setup：外部网格也能进场景 */
const RT = global.RT;
const mat = RT.material({ albedo: [1, 1, 1], reflect: 0.5 });
const box = RT.Shapes.icosahedron(1.2, mat);
RT.Shapes.translateMesh(box, 0, 1.2, 3.0);          // 摆到镜头正前方、占满中心区域
send({ type: 'setup', params: { theta: 0, phi: 0.22, dist: 9.4, fov: 38 }, extras: [box] });
const s3 = checkTile('extras 场景渲染');
if (Math.abs(s3 - s1) < 0.02) throw new Error('extras 没有进入场景');

console.log('Worker 协议自测通过');