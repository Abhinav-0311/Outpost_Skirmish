import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

export function buildPagesDist(targetDir = distDir) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  copyDir(path.join(rootDir, 'public'), targetDir);
  copyDir(path.join(rootDir, 'shared'), path.join(targetDir, 'shared'));
  fs.mkdirSync(path.join(targetDir, 'server'), { recursive: true });
  fs.copyFileSync(
    path.join(rootDir, 'server', 'GameRoom.js'),
    path.join(targetDir, 'server', 'GameRoom.js')
  );
  fs.writeFileSync(
    path.join(targetDir, 'net-config.js'),
    "window.OUTPOST_NET = { transport: 'p2p' };\n",
    'utf8'
  );
  fs.writeFileSync(
    path.join(targetDir, '_headers'),
    "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n/net-config.js\n  Cache-Control: no-store\n",
    'utf8'
  );
  return targetDir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const out = buildPagesDist();
  console.log(`Built Cloudflare Pages static bundle at ${out}`);
}
