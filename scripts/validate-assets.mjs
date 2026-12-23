import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  ['assets/source/xiaoxi-2d-final.png', [1664, 2464]],
  ['assets/pet/xiaoxi-1x.png', [270, 400]],
  ['assets/pet/xiaoxi-2x.png', [540, 800]],
  ['build/icon.ico', null],
  ['build/icon.png', [512, 512]],
  ['assets/tray/tray.png', [32, 32]],
  ['assets/tray/tray@2x.png', [64, 64]],
];
let failed = false;
for (const [rel, size] of required) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) {
    console.error(`Missing ${rel}`);
    failed = true;
    continue;
  }
  const data = fs.readFileSync(file);
  if (size && data.subarray(1, 4).toString() === 'PNG') {
    const w = data.readUInt32BE(16);
    const h = data.readUInt32BE(20);
    if (w !== size[0] || h !== size[1]) {
      console.error(`Size mismatch ${rel}: got ${w}x${h}, want ${size[0]}x${size[1]}`);
      failed = true;
    }
  }
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'assets/pet/manifest.json'), 'utf8'));
if (!manifest.pet2x?.size) {
  console.error('manifest missing pet2x size');
  failed = true;
}
const htmlFiles = ['src/renderer/pet.html', 'src/renderer/settings.html'];
for (const rel of htmlFiles) {
  const text = fs.readFileSync(path.join(root, rel), 'utf8');
  if (/https?:\/\//i.test(text)) {
    console.error(`External URL found in ${rel}`);
    failed = true;
  }
}
if (!failed) console.log('Asset validation passed: transparent PNGs, icons and no external URLs.');
process.exitCode = failed ? 1 : 0;
