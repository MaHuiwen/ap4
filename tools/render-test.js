/* 离屏验证脚本（Node）：不依赖浏览器，直接把引擎渲染成 PNG，用于检查算法正确性
 * 用法：node tools/render-test.js [宽] [高] [spp] [输出png] */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, '..');
['math.js', 'shapes.js', 'scene.js', 'tracer.js'].forEach(f => {
  require(path.join(root, 'src', f));
});
const RT = globalThis.RT;

const W = parseInt(process.argv[2] || '480', 10);
const H = parseInt(process.argv[3] || '300', 10);
const SPP = parseInt(process.argv[4] || '4', 10);
const OUT = process.argv[5] || path.join(root, 'preview.png');
const animate = process.argv[6] === 'anim';

const scene = RT.Scene.build({ time: animate ? 1.2 : 0 });
console.log('objects:', scene.objects.length, 'tris:', scene.stats.meshTris, 'lights:', scene.lights.length);

const img = Buffer.alloc(W * H * 4);
const T = RT.Tracer;
const dir = [0, 0, 0], col = [0, 0, 0];
const n = Math.max(1, Math.round(Math.sqrt(SPP)));
const t0 = Date.now();
let nan = 0, min = 1e9, max = 0, sum = 0;

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const sx = (i + Math.random()) / n, sy = (j + Math.random()) / n;
        T.rayForPixel(scene.camera, W, H, x, y, sx, sy, dir);
        T.trace(scene, scene.camera.pos, dir, 0, col);
        if (!isFinite(col[0]) || !isFinite(col[1]) || !isFinite(col[2])) nan++;
        r += col[0]; g += col[1]; b += col[2];
      }
    }
    const m = n * n;
    r /= m; g /= m; b /= m;
    const tone = v => Math.pow(RT.aces(Math.max(0, v) ), 1 / 2.2) * 255;
    const o = (y * W + x) * 4;
    img[o] = tone(r); img[o + 1] = tone(g); img[o + 2] = tone(b); img[o + 3] = 255;
    min = Math.min(min, r); max = Math.max(max, r); sum += r;
  }
}
const ms = Date.now() - t0;

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (crc ^ buf[i]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 4 + 1)] = 0;
  img.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0))
]);
fs.writeFileSync(OUT, png);

console.log(`render ${W}x${H} @ ${n}x${n} samples: ${ms} ms`);
console.log(`NaN samples: ${nan}`);
console.log(`R channel min ${min.toFixed(3)} max ${max.toFixed(3)} mean ${(sum / (W * H)).toFixed(3)}`);
console.log('written:', OUT);
