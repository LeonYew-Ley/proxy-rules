#!/usr/bin/env node
'use strict';
/*
 * 生成本地 CA 和 spclient 用的服务器证书（需要 openssl；Windows 装了 Git 就有）。
 * 产物放在 %APPDATA%\spotify-mitm（可用 SPOTIFY_MITM_DIR 覆盖）：
 *   ca.crt / ca.key         本地根证书（ca.crt 需要装进「当前用户 → 受信任的根证书颁发机构」）
 *   server.crt / server.key 服务器证书（SAN: *.spotify.com / *.wg.spotify.com / spclient.wg.spotify.com）
 *
 * 用法：node gen-cert.js [--force]
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function dataDir() {
  return process.env.SPOTIFY_MITM_DIR ||
    path.join(process.env.APPDATA || process.env.HOME || '.', 'spotify-mitm');
}

function findOpenssl() {
  const candidates = [
    process.env.OPENSSL,
    'openssl',
    'C:/Program Files/Git/mingw64/bin/openssl.exe',
    'C:/Program Files/Git/usr/bin/openssl.exe',
    'C:/Program Files/OpenSSL-Win64/bin/openssl.exe'
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      execFileSync(c, ['version'], { stdio: 'ignore' });
      return c;
    } catch (_) {}
  }
  throw new Error('找不到 openssl（装 Git for Windows 或设置 OPENSSL 环境变量）');
}

function generate(force) {
  const dir = dataDir();
  const files = ['ca.crt', 'ca.key', 'server.crt', 'server.key'];
  if (!force && files.every(f => fs.existsSync(path.join(dir, f)))) return dir;
  fs.mkdirSync(dir, { recursive: true });
  const ssl = findOpenssl();
  const run = (args) => execFileSync(ssl, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });

  // iOS 要求根证书带 CA:TRUE/keyCertSign，否则「证书信任设置」里不认
  run(['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '3650', '-nodes',
    '-keyout', 'ca.key', '-out', 'ca.crt',
    '-subj', '/CN=Spotify MITM Local CA/O=spotify-mitm',
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign']);
  run(['req', '-newkey', 'rsa:2048', '-sha256', '-nodes',
    '-keyout', 'server.key', '-out', 'server.csr',
    '-subj', '/CN=spclient.wg.spotify.com']);
  fs.writeFileSync(path.join(dir, 'server.ext'), [
    'basicConstraints=CA:FALSE',
    'keyUsage=digitalSignature,keyEncipherment',
    'extendedKeyUsage=serverAuth',
    'subjectAltName=DNS:spclient.wg.spotify.com,DNS:spclient.spotify.com,DNS:*.spotify.com,DNS:*.wg.spotify.com',
    ''
  ].join('\n'));
  run(['x509', '-req', '-in', 'server.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial',
    '-days', '800', '-sha256', '-extfile', 'server.ext', '-out', 'server.crt']);
  for (const f of ['server.csr', 'server.ext', 'ca.srl']) {
    try { fs.unlinkSync(path.join(dir, f)); } catch (_) {}
  }
  console.log(`证书已生成：${dir}`);
  console.log(`把 ${path.join(dir, 'ca.crt')} 导入「当前用户 → 受信任的根证书颁发机构」后重启 Spotify：`);
  console.log('  certutil -user -addstore Root "%APPDATA%\\spotify-mitm\\ca.crt"');
  return dir;
}

module.exports = generate;

if (require.main === module) {
  generate(process.argv.includes('--force'));
}
