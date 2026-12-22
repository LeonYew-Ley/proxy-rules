#!/usr/bin/env node
'use strict';
/*
 * Spotify MITM 本地桥（给 mihomo / Clash Verge 用）
 * ---------------------------------------------------------------
 * mihomo 内核没有 MITM/rewrite 能力，桌面端 Spotify 没法像 Shadowrocket 那样直接改响应。
 * 这里起一个本地 HTTP 代理（默认 127.0.0.1:8899），Clash 把 spclient 相关域名指到它：
 *   - CONNECT 进来后自己签证书做 TLS 终结（证书由 gen-cert.js 生成的本地 CA 签发）
 *   - /nebula/v1/configuration/attributes、/bootstrap/v1/bootstrap、
 *     /user-customization-service/v1/customize 的 protobuf 响应改写为 premium（逻辑见 spotify-proto.js）
 *   - 按路径拦截广告接口（返回空 pod / 200 空响应）
 *   - artistview / album-entity-view 请求改写 platform=iphone -> ipad
 * 上游（真正的 spclient）：DoH 解真实 IP + 无 SNI 直连（避开 TUN sniffer 回环，详见 upstreamIp 注释）。
 * 注意：带上游时只做证书链校验，不校验主机名（因为无 SNI）。
 *
 * 环境变量：
 *   SPOTIFY_MITM_DIR     证书与日志目录（默认 %APPDATA%\spotify-mitm）
 *   SPOTIFY_MITM_HOST    监听地址（默认 127.0.0.1）
 *   SPOTIFY_MITM_PORT    监听端口（默认 8899）
 */

const fs = require('fs');
const net = require('net');
const path = require('path');
const tls = require('tls');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { patchAttributes } = require('./spotify-proto');

const DATA_DIR = process.env.SPOTIFY_MITM_DIR ||
  path.join(process.env.APPDATA || process.env.HOME || '.', 'spotify-mitm');
const HOST = process.env.SPOTIFY_MITM_HOST || '127.0.0.1';
const PORT = Number(process.env.SPOTIFY_MITM_PORT || 8899);
const LOG_FILE = path.join(DATA_DIR, 'mitm.log');
const LOG_MAX_BYTES = 2 * 1024 * 1024;

// 需要 TLS 终结的 spclient 主机：spclient.wg.spotify.com、spclient.spotify.com、xxx-spclient.spotify.com
const MITM_HOST_RE = /^(?:spclient\.wg\.spotify\.com|spclient\.spotify\.com|[a-z0-9-]+-spclient\.spotify\.com)$/i;

function log(line) {
  const text = `${new Date().toISOString()} ${line}`;
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > LOG_MAX_BYTES) {
      fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    }
    fs.appendFileSync(LOG_FILE, text + '\n');
  } catch (_) { /* 日志失败不影响转发 */ }
  if (process.env.SPOTIFY_MITM_QUIET !== '1') console.log(text);
}

function ensureCerts() {
  const certFile = path.join(DATA_DIR, 'server.crt');
  const keyFile = path.join(DATA_DIR, 'server.key');
  if (fs.existsSync(certFile) && fs.existsSync(keyFile)) return { certFile, keyFile };
  log('证书不存在，调用 gen-cert.js 生成');
  require('./gen-cert')();
  return { certFile, keyFile };
}

const { certFile, keyFile } = ensureCerts();
const tlsContext = {
  key: fs.readFileSync(keyFile),
  cert: fs.readFileSync(certFile),
  ALPNProtocols: ['http/1.1']
};

const upstreamAgent = null; // 已改为每次新建连接（IP 可能轮换）

// ---------- 响应/请求工具 ----------

function filterHopHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    const lk = k.toLowerCase();
    if (lk === 'transfer-encoding' || lk === 'connection' || lk === 'keep-alive' ||
        lk === 'proxy-connection' || lk === 'proxy-authenticate') continue;
    out[k] = v;
  }
  return out;
}

function sendText(res, status, body, contentType) {
  const buf = Buffer.from(body || '', 'utf8');
  res.writeHead(status, {
    'content-type': contentType || 'text/plain; charset=utf-8',
    'content-length': String(buf.length)
  });
  res.end(buf);
}

function rewriteClientPath(url) {
  if (/^\/(?:artistview\/v1\/artist|album-entity-view\/v2\/album)\//.test(url)) {
    return url.replace(/com:443/g, 'com').replace(/platform=iphone/g, 'platform=ipad');
  }
  return url;
}

function protoKind(method, url) {
  if (method === 'GET' && /\/nebula\/v1\/configuration\/attributes(?:\?|$)/.test(url)) return 'nebula';
  if (method === 'POST' && /\/bootstrap\/v1\/bootstrap(?:\?|$)/.test(url)) return 'bootstrap';
  if (method === 'POST' && /\/user-customization-service\/v1\/customize(?:\?|$)/.test(url)) return 'customize';
  return null;
}

// 广告/配置类路径：直接本地应答，不打上游
//   ads/v3/ads                      → 200 {"pod":{}}   （实测无广告响应）
//   ads/v2/config、sponsoredplaylist/v1/sponsored、ad-logic/prefetch、ad-logic/v3/config → 200 空响应
//   pendragon/*                     → 200 {}          （沿用 leon.conf 里 Shadowrocket 的 Map Local）
function localResponse(method, url) {
  if (method !== 'GET' && method !== 'HEAD') return null;
  if (/^\/ads\/v3\/ads(?:\?|$)/.test(url)) return { status: 200, body: '{"pod":{}}', type: 'application/json' };
  if (/^\/(?:ads\/v2\/config|sponsoredplaylist\/v1\/sponsored|ad-logic\/(?:prefetch|v3\/config))(?:\?|$)/.test(url)) {
    return { status: 200, body: '', type: 'text/plain' };
  }
  if (/^\/pendragon\//.test(url)) return { status: 200, body: '{}', type: 'application/json' };
  return null;
}

function decodeBody(buf, encoding) {
  switch ((encoding || '').toLowerCase()) {
    case 'gzip': return zlib.gunzipSync(buf);
    case 'deflate': return zlib.inflateSync(buf);
    case 'br': return zlib.brotliDecompressSync(buf);
    default: return buf;
  }
}

// ---------- 上游解析 ----------
// TUN(auto-route) 会把 helper 自己发出的连接也接管：如果直接按域名连 spclient，
// 会被 mihomo sniffer 认成 spclient 又弹回本机（8899 → 自己 → 死循环）。
// 解法：DoH 拿真实 IP，再以「无 SNI」连这个 IP（sniffer 认不出域名 → 走普通 IP 规则），
// 只校验证书链不校验主机名（checkServerIdentity 为空）。
const upstreamCache = new Map(); // host -> { ip, expires }
const DOH_ENDPOINTS = [
  (name) => `https://dns.alidns.com/resolve?name=${encodeURIComponent(name)}&type=A`,
  (name) => `https://doh.pub/dns-query?name=${encodeURIComponent(name)}&type=A`
];

function dohResolve(name, idx) {
  return new Promise((resolve, reject) => {
    const i = idx || 0;
    if (i >= DOH_ENDPOINTS.length) return reject(new Error('all DoH failed'));
    const rq = https.request(DOH_ENDPOINTS[i](name), {
      headers: { accept: 'application/dns-json' },
      timeout: 5000
    }, (rs) => {
      let body = '';
      rs.setEncoding('utf8');
      rs.on('data', (c) => { body += c; });
      rs.on('end', () => {
        try {
          const json = JSON.parse(body);
          const ans = (json.Answer || []).filter(a => a.type === 1 && /^\d+\.\d+\.\d+\.\d+$/.test(a.data));
          if (!ans.length) throw new Error('no A record');
          resolve({ ip: ans[0].data, ttl: Number(ans[0].TTL) || 60 });
        } catch (e) {
          dohResolve(name, i + 1).then(resolve, reject);
        }
      });
    });
    rq.on('timeout', () => rq.destroy(new Error('doh timeout')));
    rq.on('error', () => dohResolve(name, i + 1).then(resolve, reject));
    rq.end();
  });
}

async function upstreamIp(host) {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host;
  const now = Date.now();
  const hit = upstreamCache.get(host);
  if (hit && hit.expires > now) return hit.ip;
  try {
    const { ip, ttl } = await dohResolve(host, 0);
    upstreamCache.set(host, { ip, expires: now + Math.min(Math.max(ttl, 60), 600) * 1000 });
    log(`doh    ${host} -> ${ip}`);
    return ip;
  } catch (e) {
    if (hit) {
      log(`doh fallback(stale) ${host} -> ${hit.ip}`);
      return hit.ip;
    }
    throw e;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function handleRequest(req, res) {
  const host = (req.socket._spotifyMitmHost || String(req.headers.host || '').split(':')[0]).toLowerCase();
  const url = req.url || '/';
  const local = localResponse(req.method, url);
  if (local) {
    log(`local  ${req.method} ${host}${url} -> ${local.status} ${JSON.stringify(local.body)}`);
    return sendText(res, local.status, local.body, local.type);
  }
  const kind = protoKind(req.method, url);
  forward(host, req, res, { kind }).catch((e) => {
    log(`forward failed ${host}${url}: ${e.message}`);
    if (!res.headersSent) sendText(res, 502, '');
    else res.end();
  });
}

async function forward(host, req, res, { kind }) {
  const reqBody = await readBody(req);
  let ip;
  try {
    ip = await upstreamIp(host);
  } catch (e) {
    log(`resolve failed ${host}: ${e.message}`);
    return sendText(res, 502, '');
  }
  sendUpstream(host, ip, req, reqBody, res, { kind }, true);
}

function sendUpstream(host, ip, req, reqBody, res, { kind }, allowRetry) {
  const headers = Object.assign({}, req.headers);
  delete headers['proxy-connection'];
  delete headers['if-none-match'];
  delete headers['if-modified-since'];
  delete headers['transfer-encoding'];
  headers.host = host;
  // 强制不要压缩：raw protobuf 才能直接改；万一上游无视再走解压兜底
  headers['accept-encoding'] = 'identity';
  headers['content-length'] = String(reqBody.length);

  const upReq = https.request({
    host: ip,
    port: 443,
    servername: '',                 // 不发 SNI → 避免被 TUN sniffer 重新认成 spclient
    method: req.method,
    path: rewriteClientPath(req.url || '/'),
    headers,
    agent: false,
    rejectUnauthorized: true,
    checkServerIdentity: () => undefined
  }, (upRes) => {
    const outHeaders = filterHopHeaders(upRes.headers);
    const status = upRes.statusCode || 502;
    if (!kind) log(`resp   ${req.method} ${host}${req.url} -> ${status}`);

    if (!kind) {
      // 普通请求：原样流式回传
      res.writeHead(status, outHeaders);
      upRes.pipe(res);
      upRes.on('error', (e) => { log(`upstream body error ${host}: ${e.message}`); res.destroy(); });
      return;
    }

    const chunks = [];
    upRes.on('data', (c) => chunks.push(c));
    upRes.on('end', () => {
      let raw = Buffer.concat(chunks);
      let body = raw;
      if (status === 200) {
        try {
          const plain = decodeBody(raw, upRes.headers['content-encoding']);
          body = Buffer.from(patchAttributes(kind, plain));
          log(`patch  ${kind} ${host}${req.url} ${raw.length}B -> ${body.length}B`);
        } catch (e) {
          log(`patch failed ${kind} ${host}${req.url}: ${e.message}`);
          body = decodeBody(raw, upRes.headers['content-encoding']);
        }
      }
      delete outHeaders['content-encoding'];
      outHeaders['content-length'] = String(body.length);
      res.writeHead(status, outHeaders);
      res.end(body);
    });
    upRes.on('error', (e) => { log(`upstream body error ${host}: ${e.message}`); if (!res.headersSent) res.writeHead(504); res.end(); });
  });

  upReq.on('error', (e) => {
    log(`upstream error ${req.method} ${host} -> ${ip}: ${e.message}`);
    if (allowRetry && !res.headersSent) {
      upstreamCache.delete(host);
      upstreamIp(host).then((freshIp) => sendUpstream(host, freshIp, req, reqBody, res, { kind }, false))
        .catch(() => { if (!res.headersSent) sendText(res, 502, ''); });
      return;
    }
    if (!res.headersSent) sendText(res, 502, '');
    else res.end();
  });
  upReq.end(reqBody);
}

// ---------- 解密后的内层 HTTP 服务 ----------

const innerServer = http.createServer(handleRequest);

// ---------- TLS 终结 ----------

const tlsServer = tls.createServer(tlsContext, (tlsSocket) => {
  const servername = String(tlsSocket.servername || '').split(':')[0].toLowerCase();
  tlsSocket._spotifyMitmHost = servername;
  innerServer.emit('connection', tlsSocket);
});
tlsServer.on('tlsClientError', (err, socket) => {
  log(`tls error: ${err.message}`);
  try { socket.destroy(); } catch (_) {}
});

// ---------- 代理入口（CONNECT） ----------

function splitHostPort(s) {
  const str = String(s || '');
  const idx = str.lastIndexOf(':');
  if (idx < 0) return [str, ''];
  return [str.slice(0, idx), str.slice(idx + 1)];
}

const proxyServer = http.createServer((req, res) => {
  // 明文 HTTP 请求（很少见）：按绝对 URL 或 Host 头直连转发
  let target;
  try { target = new URL(req.url); } catch (_) { target = null; }
  if (!target) {
    const hostHdr = String(req.headers.host || '');
    try { target = new URL(`http://${hostHdr}${req.url}`); } catch (_) {}
  }
  if (!target) return sendText(res, 400, '');
  const upReq = http.request({
    host: target.hostname,
    port: Number(target.port) || 80,
    method: req.method,
    path: target.pathname + target.search,
    headers: Object.assign({}, req.headers, { host: target.host })
  }, (upRes) => {
    res.writeHead(upRes.statusCode || 502, filterHopHeaders(upRes.headers));
    upRes.pipe(res);
  });
  upReq.on('error', () => { if (!res.headersSent) sendText(res, 502, ''); else res.end(); });
  req.pipe(upReq);
});

proxyServer.on('connect', (req, clientSocket, head) => {
  const [h, p] = splitHostPort(req.url);
  const host = h.toLowerCase();
  const port = Number(p) || 443;
  clientSocket.on('error', () => {});
  if (port !== 443) {
    // 非 443（例如节点健康检查的 :80）：普通 TCP 隧道，不做 TLS 终结
    log(`CONNECT ${host}:${port} (tunnel)`);
    const up = net.connect(port, host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) up.write(head);
      up.pipe(clientSocket);
      clientSocket.pipe(up);
    });
    up.on('error', (e) => { log(`tunnel error ${host}:${port}: ${e.message}`); clientSocket.destroy(); });
    clientSocket.on('close', () => up.destroy());
    return;
  }
  // 经 TUN 来的 CONNECT 目标经常是 fake-ip（198.18.x.x）+ SNI，所以一律先 TLS 终结，
  // 真正的目标主机取自 SNI（外层规则只把 spclient 域名送进来，所以基本都是 spclient）。
  log(`CONNECT ${host}:${port}`);
  clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
  if (head && head.length) clientSocket.unshift(head);
  tlsServer.emit('connection', clientSocket);
});

proxyServer.on('clientError', (err, socket) => {
  try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch (_) {}
});

if (require.main === module) {
  proxyServer.listen(PORT, HOST, () => {
    log(`listening on http://${HOST}:${PORT} (data: ${DATA_DIR})`);
  });
  // 可选的小型 HTTP 分发服务（iOS 装 CA、Clash Mi 拉覆写脚本用）：
  //   /ca.crt              → 根证书（iOS 用 Safari 打开即可安装描述文件）
  //   /clashmi-override.js → 覆写脚本（放在数据目录里，由部署时写入）
  const WEB_PORT = Number(process.env.SPOTIFY_MITM_WEB_PORT || 0);
  if (WEB_PORT) {
    const webServer = http.createServer((req, res) => {
      const p = (req.url || '/').split('?')[0];
      const send = (file, type) => {
        const f = path.join(DATA_DIR, file);
        if (!fs.existsSync(f)) return sendText(res, 404, 'not found');
        const buf = fs.readFileSync(f);
        res.writeHead(200, {
          'content-type': type,
          'content-length': String(buf.length),
          'cache-control': 'no-store'
        });
        res.end(buf);
      };
      if (p === '/ca.crt' || p === '/spotify-mitm-ca.crt') return send('ca.crt', 'application/x-x509-ca-cert');
      if (p === '/clashmi-override.js' || p === '/override.js') return send('clashmi-override.js', 'application/javascript; charset=utf-8');
      sendText(res, 404, 'not found');
    });
    webServer.listen(WEB_PORT, HOST, () => log(`web listening on http://${HOST}:${WEB_PORT}`));
  }
  process.on('uncaughtException', (e) => log(`uncaught: ${e && e.stack || e}`));
  process.on('unhandledRejection', (e) => log(`unhandled: ${e && e.stack || e}`));
}

module.exports = { proxyServer, MITM_HOST_RE, localResponse, protoKind, rewriteClientPath };
