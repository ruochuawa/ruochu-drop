import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker, { ensureSchema } from '../src/index.js';
import { createSqliteD1Adapter, resolveStartupConfig } from '../local-server.mjs';

async function createHarness(extraEnv = {}) {
  const db = createSqliteD1Adapter(':memory:');
  await ensureSchema(db);
  const env = {
    DB: db,
    SITE_DOMAIN: 'drop.example.test',
    MASTER_PASSWORD: 'test-master-pass',
    SESSION_SECRET: 'test-session-secret',
    MAX_FILE_MB: '5',
    CHUNK_SIZE: '1024',
    ...extraEnv,
  };

  async function call(path, { method = 'GET', headers = {}, body, ip = '198.51.100.10' } = {}) {
    const h = new Headers(headers);
    if (!h.has('cf-connecting-ip')) h.set('cf-connecting-ip', ip);
    const pending = [];
    const ctx = { waitUntil: (p) => pending.push(Promise.resolve(p)) };
    const req = new Request(`https://drop.example.test${path}`, { method, headers: h, body });
    const res = await worker.fetch(req, env, ctx);
    return { res, flush: () => Promise.all(pending) };
  }

  async function loginCookie(ip = '198.51.100.10') {
    const { res } = await call('/api/auth/login', {
      method: 'POST',
      ip,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: env.MASTER_PASSWORD }),
    });
    assert.equal(res.status, 200);
    const setCookie = res.headers.get('set-cookie') || '';
    const pair = setCookie.split(';')[0];
    assert.ok(pair.startsWith('ruochu_drop_session='));
    return pair;
  }

  return { db, env, call, loginCookie };
}

test('主密码登录、未登录拦截与错误限流', async () => {
  const { call, loginCookie } = await createHarness();

  const unauthed = await call('/api/files');
  assert.equal(unauthed.res.status, 401);

  // 连续输错 10 次密码触发 429 限流
  for (let i = 0; i < 10; i++) {
    const wrong = await call('/api/auth/login', {
      method: 'POST',
      ip: '198.51.100.22',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    assert.equal(wrong.res.status, 401);
  }
  const blocked = await call('/api/auth/login', {
    method: 'POST',
    ip: '198.51.100.22',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-master-pass' }),
  });
  assert.equal(blocked.res.status, 429);

  // 正常 IP 登录成功并可访问受保护接口
  const cookie = await loginCookie('198.51.100.11');
  const me = await call('/api/auth/me', { headers: { Cookie: cookie } });
  const meData = await me.res.json();
  assert.equal(meData.authenticated, true);
});

test('多分片上传、完整二进制流式下载、取件码预览与阅后即焚', async () => {
  const { call, loginCookie } = await createHarness({ CHUNK_SIZE: '1024' });
  const cookie = await loginCookie();

  // 构造 2500 字节的伪随机二进制内容（跨 3 个分片）
  const payload = new Uint8Array(2500);
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 37 + 13) & 0xff;

  const init = await call('/api/files/init', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: 'firmware-image.bin',
      mimeType: 'application/octet-stream',
      size: payload.byteLength,
      deviceLabel: '实验台电脑',
      note: '测试分片与阅后即焚',
      enableShareCode: true,
      burnAfterRead: true,
      ttlHours: 24,
    }),
  });
  assert.equal(init.res.status, 200);
  const meta = await init.res.json();
  assert.equal(meta.totalChunks, 3);
  assert.match(meta.shareCode, /^[0-9]{6}$/);

  for (let idx = 0; idx < meta.totalChunks; idx++) {
    const slice = payload.subarray(idx * 1024, Math.min(payload.byteLength, (idx + 1) * 1024));
    const put = await call(`/api/files/${meta.fileId}/chunk/${idx}`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/octet-stream' },
      body: slice,
    });
    assert.equal(put.res.status, 200);
  }

  const done = await call(`/api/files/${meta.fileId}/complete`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(done.res.status, 200);

  // 未登录用户通过 6 位取件码查看元信息不会触发销毁
  const preview1 = await call(`/api/pickup/${meta.shareCode}`);
  assert.equal(preview1.res.status, 200);
  const previewData = await preview1.res.json();
  assert.equal(previewData.file.filename, 'firmware-image.bin');
  assert.equal(previewData.file.burnAfterRead, true);

  const preview2 = await call(`/api/pickup/${meta.shareCode}`);
  assert.equal(preview2.res.status, 200);

  // 通过取件码下载：字节完全一致，流结束后自动销毁
  const dl = await call(`/api/pickup/${meta.shareCode}/download`);
  assert.equal(dl.res.status, 200);
  const downloaded = new Uint8Array(await dl.res.arrayBuffer());
  await dl.flush();
  assert.deepEqual(downloaded, payload);

  // 阅后即焚生效：再次查询与下载均返回 404
  const afterMeta = await call(`/api/pickup/${meta.shareCode}`);
  assert.equal(afterMeta.res.status, 404);
  const afterDl = await call(`/api/pickup/${meta.shareCode}/download`);
  assert.equal(afterDl.res.status, 404);
});

test('云剪贴板新建、置顶、列表排序与删除', async () => {
  const { call, loginCookie } = await createHarness();
  const cookie = await loginCookie();

  const c1 = await call('/api/clips', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '第一条笔记', deviceLabel: '手机' }),
  });
  assert.equal(c1.res.status, 200);
  const id1 = (await c1.res.json()).clip.id;

  const c2 = await call('/api/clips', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '第二条笔记', deviceLabel: '电脑' }),
  });
  assert.equal(c2.res.status, 200);
  const id2 = (await c2.res.json()).clip.id;

  // 置顶第一条后应排在最前
  const pin = await call(`/api/clips/${id1}`, {
    method: 'PATCH',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinned: true }),
  });
  assert.equal(pin.res.status, 200);

  const list = await call('/api/clips', { headers: { Cookie: cookie } });
  const { clips } = await list.res.json();
  assert.equal(clips.length, 2);
  assert.equal(clips[0].id, id1);
  assert.equal(clips[0].pinned, true);

  const del = await call(`/api/clips/${id2}`, {
    method: 'DELETE',
    headers: { Cookie: cookie },
  });
  assert.equal(del.res.status, 200);

  const list2 = await call('/api/clips', { headers: { Cookie: cookie } });
  assert.equal((await list2.res.json()).clips.length, 1);
});

test('非回环地址监听必须显式提供主密码', () => {
  assert.throws(() => resolveStartupConfig({ HOST: '0.0.0.0' }), /MASTER_PASSWORD/);
  const ok = resolveStartupConfig({ HOST: '0.0.0.0', MASTER_PASSWORD: 'custom-strong-password' });
  assert.equal(ok.usingDefaultPassword, false);
});
