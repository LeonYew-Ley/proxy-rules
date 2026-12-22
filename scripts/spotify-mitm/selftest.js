#!/usr/bin/env node
'use strict';
/*
 * 自测：protobuf 改写逻辑 + 本地广告应答 + TLS 终结整链路（不依赖真实上游、不碰真网络）
 * 运行：node selftest.js
 */

const assert = require('assert');
const net = require('net');
const tls = require('tls');
const path = require('path');
const { patchAttributes, protobuf, spotifyJson } = require('./spotify-proto');

const root = protobuf.Root.fromJSON(spotifyJson);
const freeAttrs = () => ({
  type: { stringValue: 'free' },
  product: { stringValue: 'free' },
  catalogue: { stringValue: 'free' },
  name: { stringValue: 'Spotify Free' },
  ads: { boolValue: true },
  'player-license': { stringValue: 'free' },
  'player-license-v2': { stringValue: 'free' },
  unrestricted: { boolValue: false }
});

// ---- 1) nebula：AccountAttributesResponse 直接是属性表 ----
{
  const T = root.lookupType('AccountAttributesResponse');
  const msg = T.create({ accountAttributes: freeAttrs() });
  const out = T.decode(patchAttributes('nebula', Buffer.from(T.encode(msg).finish())));
  assert.strictEqual(out.accountAttributes.type.stringValue, 'premium');
  assert.strictEqual(out.accountAttributes.catalogue.stringValue, 'premium');
  assert.strictEqual(out.accountAttributes.product.stringValue, 'premium');
  assert.strictEqual(out.accountAttributes['player-license'].stringValue, 'premium');
  assert.strictEqual(out.accountAttributes['player-license-v2'].stringValue, 'premium');
  assert.strictEqual(out.accountAttributes.ads.boolValue, false);
  assert.strictEqual(out.accountAttributes.unrestricted.boolValue, true);
  assert.strictEqual(out.accountAttributes['on-demand'].boolValue, true);
  assert.ok(out.accountAttributes['subscription-enddate'].stringValue > '2026');
  console.log('ok nebula');
}

// ---- 2) bootstrap：BootstrapResponse → ucsResponseV0.success.customization.success.accountAttributesSuccess ----
{
  const T = root.lookupType('BootstrapResponse');
  const msg = T.create({
    ucsResponseV0: { success: { customization: { success: { accountAttributesSuccess: { accountAttributes: freeAttrs() } } } } },
    trialsFacadeResponseV1: { success: { field1: 1 } }
  });
  const out = T.decode(patchAttributes('bootstrap', Buffer.from(T.encode(msg).finish())));
  const attrs = out.ucsResponseV0.success.customization.success.accountAttributesSuccess.accountAttributes;
  assert.strictEqual(attrs.type.stringValue, 'premium');
  assert.strictEqual(attrs.ads.boolValue, false);
  assert.strictEqual(out.trialsFacadeResponseV1.success.field1, 1, '不动其他分支');
  console.log('ok bootstrap');
}

// ---- 3) customize：UcsResponseWrapper.success.accountAttributesSuccess ----
{
  const T = root.lookupType('UcsResponseWrapper');
  const msg = T.create({ success: { accountAttributesSuccess: { accountAttributes: freeAttrs() }, fetchTimeMillis: 123 } });
  const out = T.decode(patchAttributes('customize', Buffer.from(T.encode(msg).finish())));
  const attrs = out.success.accountAttributesSuccess.accountAttributes;
  assert.strictEqual(attrs.type.stringValue, 'premium');
  assert.strictEqual(attrs['player-license'].stringValue, 'premium');
  assert.strictEqual(Number(out.success.fetchTimeMillis), 123, '保留同层其他字段');
  console.log('ok customize');
}

// ---- 4) 纯文本/非法 body 不应把整个服务搞崩 ----
{
  const T = root.lookupType('AccountAttributesResponse');
  let threw = false;
  try { T.decode(patchAttributes('nebula', Buffer.from('not-protobuf'))); } catch (_) { threw = true; }
  assert.ok(threw, '非法 body 应抛错，由调用方兜底回源');
  console.log('ok invalid body throws');
}

// ---- 5) 路径判断 ----
const mitm = require('./mitm');
assert.strictEqual(mitm.protoKind('GET', '/nebula/v1/configuration/attributes'), 'nebula');
assert.strictEqual(mitm.protoKind('GET', '/nebula/v1/configuration/attributes?x=1'), 'nebula');
assert.strictEqual(mitm.protoKind('POST', '/bootstrap/v1/bootstrap'), 'bootstrap');
assert.strictEqual(mitm.protoKind('POST', '/user-customization-service/v1/customize'), 'customize');
assert.strictEqual(mitm.protoKind('GET', '/ads/v3/ads'), null);
assert.strictEqual(mitm.localResponse('GET', '/ads/v3/ads?slots=preroll').body, '{"pod":{}}');
assert.strictEqual(mitm.localResponse('GET', '/ad-logic/v3/config?x=1').status, 200);
assert.strictEqual(mitm.localResponse('GET', '/ad-logic/v3/config?x=1').body, '');
assert.strictEqual(mitm.localResponse('GET', '/pendragon/anything').body, '{}');
assert.strictEqual(mitm.rewriteClientPath('/artistview/v1/artist/abc?platform=iphone&x=com:443'),
  '/artistview/v1/artist/abc?platform=ipad&x=com');
assert.ok(mitm.MITM_HOST_RE.test('spclient.wg.spotify.com'));
assert.ok(mitm.MITM_HOST_RE.test('gae2-spclient.spotify.com'));
assert.ok(mitm.MITM_HOST_RE.test('ap-gew4-spclient.spotify.com'));
assert.ok(!mitm.MITM_HOST_RE.test('api.spotify.com'));
console.log('ok paths');

// ---- 6) TLS 终结整链路：CONNECT → 自签证书 → GET /ads/v3/ads（不发上游） ----
async function tlsE2E() {
  const srv = mitm.proxyServer;
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  const dataDir = process.env.SPOTIFY_MITM_DIR ||
    path.join(process.env.APPDATA || process.env.HOME || '.', 'spotify-mitm');
  const ca = require('fs').readFileSync(path.join(dataDir, 'ca.crt'));

  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write('CONNECT spclient.wg.spotify.com:443 HTTP/1.1\r\nHost: spclient.wg.spotify.com:443\r\n\r\n');
    });
    let buf = Buffer.alloc(0);
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx < 0) return;
      sock.removeListener('data', onData);
      const head = buf.slice(0, idx).toString();
      assert.ok(head.startsWith('HTTP/1.1 200'), 'CONNECT 应返回 200: ' + head);
      const rest = buf.slice(idx + 4);
      const tlsSock = tls.connect({ socket: sock, servername: 'spclient.wg.spotify.com', ca, ALPNProtocols: ['http/1.1'] }, () => {
        tlsSock.write('GET /ads/v3/ads?slots=preroll HTTP/1.1\r\nHost: spclient.wg.spotify.com\r\nConnection: close\r\n\r\n');
      });
      if (rest.length) tlsSock.unshift(rest);
      let out = Buffer.alloc(0);
      tlsSock.on('data', (c) => { out = Buffer.concat([out, c]); });
      tlsSock.on('end', () => {
        const text = out.toString();
        assert.ok(/^HTTP\/1\.1 200/.test(text), '内层应 200: ' + text.slice(0, 80));
        assert.ok(text.endsWith('{"pod":{}}'), '应返回空 pod: ' + text.slice(-40));
        tlsSock.end();
        srv.close();
        console.log('ok tls e2e (CONNECT + 证书校验 + 本地广告应答)');
        resolve();
      });
      tlsSock.on('error', reject);
    };
    sock.on('data', onData);
    sock.on('error', reject);
    setTimeout(() => reject(new Error('tls e2e timeout')), 8000);
  });
}

tlsE2E().then(() => console.log('ALL OK'), (e) => { console.error('FAIL', e); process.exit(1); });
