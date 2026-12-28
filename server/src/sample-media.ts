import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import type { Db } from './db.ts';

// Generated stand-ins so the 360° and 3D viewers can be tried before real assets arrive.
function png(w: number, h: number, at: (x: number, y: number) => [number, number, number]) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x, y).map((c) => Math.max(0, Math.min(255, c))), y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (type: string, data: Buffer) => { const b = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(b)); return Buffer.concat([len, b, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
/** An equirectangular view from open ground: sky, low hills, a road ahead, plot markers. */
export const panorama = () => png(2048, 1024, (px, py) => {
  const lon = (px / 2048) * Math.PI * 2, lat = Math.PI / 2 - (py / 1024) * Math.PI, hill = 0.05 + 0.035 * Math.sin(lon * 3 + 1) + 0.02 * Math.sin(lon * 7);
  if (lat > hill) { const k = Math.min(1, lat / 1.2), cloud = Math.max(0, Math.sin(lon * 5 + lat * 9) * Math.sin(lon * 3 - lat * 14)) ** 3 * 34 * (1 - k); return [214 - 110 * k + cloud, 228 - 74 * k + cloud, 232 - 30 * k + cloud]; }
  if (lat > -0.004) { const t = (hill - lat) * 260; return [112 + t, 146 + t * 0.7, 122 + t * 0.6]; }
  const dist = 1.7 / Math.tan(-lat), x = Math.sin(lon) * dist, z = Math.cos(lon) * dist, haze = Math.min(1, dist / 90), mix = (c: number[]) => c.map((v, i) => v + ([196, 208, 198][i] - v) * haze) as [number, number, number];
  if (Math.abs(x) < 4.5) return mix(Math.abs(x) < 0.09 && Math.floor(z / 3) % 2 === 0 ? [232, 232, 222] : [104, 114, 118]);
  if (Math.abs(x) < 5.2) return mix([206, 200, 188]);
  const line = Math.abs(((z % 12) + 12) % 12 - 6) > 5.85 || Math.abs(((Math.abs(x) - 5.2) % 18) - 9) > 8.85, n = Math.sin(x * 9.1) * Math.sin(z * 7.7) * 7;
  return mix(line ? [226, 222, 210] : [138 + n, 170 + n, 112 + n]);
});
/** A small villa as a GLB, in metres. */
export function villa() {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [], prims: { start: number; n: number; m: number }[] = [];
  const face = (p: number[][]) => { const [a, b, c] = p, u = b.map((v, i) => v - a[i]), w = c.map((v, i) => v - a[i]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n), s = pos.length / 3; for (const v of p) { pos.push(...v); nor.push(...n.map((k) => k / l)); } for (let i = 2; i < p.length; i++) idx.push(s, s + i - 1, s + i); };
  const box = (x: number, y: number, z: number, w: number, h: number, d: number) => { const [a, b, c, e, f, g] = [x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2]; face([[a, c, g], [b, c, g], [b, e, g], [a, e, g]]); face([[b, c, f], [a, c, f], [a, e, f], [b, e, f]]); face([[b, c, g], [b, c, f], [b, e, f], [b, e, g]]); face([[a, c, f], [a, c, g], [a, e, g], [a, e, f]]); face([[a, e, g], [b, e, g], [b, e, f], [a, e, f]]); face([[a, c, f], [b, c, f], [b, c, g], [a, c, g]]); };
  const part = (m: number, draw: () => void) => { const start = idx.length; draw(); prims.push({ start, n: idx.length - start, m }); };
  part(0, () => { box(0, 0.4, 0, 10, 3.2, 8); box(-1.5, 3.6, -0.5, 7, 3, 7); });
  part(1, () => { box(0, 0, 0, 14, 0.4, 12); box(0, 3.55, 0, 10.8, 0.18, 8.8); box(4, 3.7, 2.9, 2.6, 0.9, 0.12); });
  part(2, () => { const [l, r, y, t, f, b] = [-5.4, 2.4, 6.6, 8.6, 3.5, -4.5], c = -1.5; face([[l, y, f], [r, y, f], [c, t, f]]); face([[r, y, b], [l, y, b], [c, t, b]]); face([[r, y, f], [r, y, b], [c, t, b], [c, t, f]]); face([[l, y, b], [l, y, f], [c, t, f], [c, t, b]]); });
  part(3, () => { box(0.5, 0.4, 4, 1.3, 2.3, 0.1); for (const x of [-3.2, 3.2]) box(x, 1.4, 4, 1.8, 1.4, 0.1); for (const x of [-3, 0]) box(x, 4.5, 3, 1.6, 1.4, 0.1); });
  const P = Buffer.from(new Float32Array(pos).buffer), N = Buffer.from(new Float32Array(nor).buffer), I = Buffer.from(new Uint32Array(idx).buffer), nv = pos.length / 3, ax = [0, 1, 2].map((k) => pos.filter((_, i) => i % 3 === k));
  const gltf = {
    asset: { version: '2.0', generator: 'manai sample' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: prims.map((p, i) => ({ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 + i, material: p.m })) }],
    materials: [[0.9, 0.86, 0.78], [0.62, 0.62, 0.58], [0.55, 0.2, 0.12], [0.06, 0.16, 0.19]].map((c) => ({ pbrMetallicRoughness: { baseColorFactor: [...c, 1], metallicFactor: 0, roughnessFactor: 0.85 } })),
    accessors: [{ bufferView: 0, componentType: 5126, count: nv, type: 'VEC3', min: ax.map((a) => Math.min(...a)), max: ax.map((a) => Math.max(...a)) }, { bufferView: 1, componentType: 5126, count: nv, type: 'VEC3' }, ...prims.map((p) => ({ bufferView: 2, byteOffset: p.start * 4, componentType: 5125, count: p.n, type: 'SCALAR' }))],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: P.length }, { buffer: 0, byteOffset: P.length, byteLength: N.length }, { buffer: 0, byteOffset: P.length + N.length, byteLength: I.length }], buffers: [{ byteLength: P.length + N.length + I.length }],
  };
  let json = JSON.stringify(gltf); json += ' '.repeat((4 - (json.length % 4)) % 4);
  const u32 = (...v: number[]) => Buffer.from(new Uint32Array(v).buffer), bin = Buffer.concat([P, N, I]);
  return Buffer.concat([u32(0x46546c67, 2, 12 + 8 + json.length + 8 + bin.length), u32(json.length, 0x4e4f534a), Buffer.from(json), u32(bin.length, 0x004e4942), bin]);
}
export async function addSampleMedia(db: Db) {
  const dir = path.resolve(process.env.STORAGE_DIR || '../storage'), pano = panorama(), glb = villa();
  await mkdir(dir, { recursive: true });
  for (const [project, kind, title, ext, mime, data] of [['Neithal Shores', 'panorama', 'Sample 360° view (generated)', '.png', 'image/png', pano], ['Mullai Greens', 'panorama', 'Sample 360° view (generated)', '.png', 'image/png', pano], ['Mullai Greens', 'model', 'Sample villa model (generated)', '.glb', 'model/gltf-binary', glb]] as const) {
    const key = randomUUID() + ext;
    await writeFile(path.join(dir, key), data);
    await db.q('INSERT INTO media (project_id,kind,title,storage_key,mime,size_bytes) SELECT id,$2,$3,$4,$5,$6 FROM projects WHERE name = $1', [project, kind, title, key, mime, data.length]);
  }
}
