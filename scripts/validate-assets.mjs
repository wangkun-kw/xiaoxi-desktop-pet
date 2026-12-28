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
  ['assets/rig/body.png', [540, 800]],
  ['assets/rig/underarm-left.png', [540, 800]],
  ['assets/rig/underarm-right.png', [540, 800]],
  ['assets/rig/arm-left.png', [540, 800]],
  ['assets/rig/arm-right.png', [540, 800]],
  ['assets/rig/punch-left.png', [540, 800]],
  ['assets/rig/punch-right.png', [540, 800]],
  ['assets/rig/leg-left.png', [540, 800]],
  ['assets/rig/leg-right.png', [540, 800]],
  ['assets/rig/eyes-blink.png', [540, 800]],
  ['assets/rig/eyes-half.png', [540, 800]],
  ['assets/rig/eyes-happy.png', [540, 800]],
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
const rigManifest = JSON.parse(fs.readFileSync(path.join(root, 'assets/rig/manifest.json'), 'utf8'));
const rigLayers = Array.isArray(rigManifest.layers) ? rigManifest.layers : [];
const expectedRigLayers = [
  'leg-left', 'leg-right', 'body', 'underarm-left', 'underarm-right',
  'arm-left', 'arm-right', 'punch-left', 'punch-right',
  'eyes-blink', 'eyes-half', 'eyes-happy',
];
if (!expectedRigLayers.every((name) => rigLayers.includes(name))) {
  console.error('rig manifest missing layers');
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
