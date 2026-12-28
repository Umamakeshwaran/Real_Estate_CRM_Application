import type { MultipartFile } from '@fastify/multipart';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { bad } from './lib.ts';

export interface FileStore { put(key: string, data: Buffer): Promise<void>; get(key: string): Promise<Buffer> }
const root = () => path.resolve(process.env.STORAGE_DIR || '../storage');
const disk: FileStore = {
  async put(key, data) { await mkdir(root(), { recursive: true }); await writeFile(path.join(root(), key), data); },
  get: (key) => readFile(path.join(root(), path.basename(key))),
};
let files = disk;
export const putFile = (key: string, data: Buffer) => files.put(key, data);
export const useFileStore = (s: FileStore) => { files = s; };
// The type is decided from the bytes, never from the name or header the browser sent.
const sniff: [string, string, (b: Buffer) => boolean][] = [
  ['image/jpeg', '.jpg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', '.png', (b) => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))],
  ['image/webp', '.webp', (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
  ['application/pdf', '.pdf', (b) => b.toString('latin1', 0, 5) === '%PDF-'],
  ['model/gltf-binary', '.glb', (b) => b.toString('latin1', 0, 4) === 'glTF'],
];
export async function store(file: MultipartFile, allowed: string[], maxMb: number) {
  maxMb = Math.min(maxMb, Number(process.env.MAX_UPLOAD_MB) || maxMb);
  const buf = await file.toBuffer();
  const hit = sniff.find(([, , f]) => f(buf));
  if (!hit || !allowed.includes(hit[0])) throw bad(`This file type is not accepted. Use ${allowed.map((a) => sniff.find((s) => s[0] === a)![1].slice(1).toUpperCase()).join(', ')}.`);
  if (buf.length > maxMb * 1e6) throw bad(`The file is larger than ${maxMb} MB`);
  const key = `${randomUUID()}${hit[1]}`;
  await files.put(key, buf);
  return { key, mime: hit[0], size: buf.length };
}
export const read = (key: string) => files.get(key);
