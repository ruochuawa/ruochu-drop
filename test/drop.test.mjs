// 文件快传与云剪贴板测试：主密码登录与防爆破限流、多块分片上传与流式合并下载、6 位取件码阅后即焚、剪贴板增删置顶。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker, { ensureSchema } from '../src/index.js';
import { createExecutionContext, createSqliteD1Adapter, resolveStartupConfig } from '../local-server.mjs';

async function setupEnv(overrides = {}) {
  const db = createSqliteD1Adapter(':memory:');
  await ensureSchema(db);
  const env = {
    DB: db,
    SITE_DOMAIN: 'drop.ruochu.wiki',
    MASTER_PASSWORD: 'test-drop-master-pass',
    MAX_FILE_MB: '10',
    CHUNK_SIZE: '16',
    ...overrides,
  };
  return env;
}

async function callWorker(env, path, { method = 'GET', headers = {}, body } = {}) {
  const ctx = createExecutionContext();
  const reqHeaders = new Headers(headers);
  let payload = body;
  if (payload !== undefined && !(payload instanceof Uint8Array) && typeof payload !== 'string') {
    payload = JSON.stringify(payload);
    if (!reqHeaders.has('Content-Type')) reqHeaders.set('Content-Type', 'application/json');
  }
  const req = new Request(`https://drop.ruochu.wiki${path}`, {
    method,
    headers: reqHeaders,
    body: payload,
  });
  const res = await worker.fetch(req, env, ctx);
  return { res, ctx };
}

async function loginAndGetCookie(env, ip = '198.51.100.10') {
  const { res, ctx } = await callWorker(env, '/api/auth/login', {
    method: 'POST',
    headers: { 'CF-Connecting-IP': ip },
    body: { password: env.MASTER_PASSWORD },
  });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('Set-Cookie') || '';
  const cookiePair = setCookie.split(';')[0];
  assert.ok(cookiePair.startsWith('ruochu_drop_session='));
  await ctx.flush();
  return cookiePair;
}

test('主密码登录会话校验、非回环地址拒绝默认弱口令与连续输错 10 次触发 429 限流', async () => {
  assert.throws(
    () => resolveStartupConfig({ HOST: '0.0.0.0', MASTER_PASSWORD: '' }),
    /拒绝使用默认预览口令/
  );

  const env = await setupEnv();
  const ip = '198.51.100.21';

  const unauthRes = await callWorker(env, '/api/files');
  assert.equal(unauthRes.res.status, 401);

  for (let i = 0; i < 10; i++) {
    const { res } = await callWorker(env, '/api/auth/login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': ip },
      body: { password: `wrong-pass-${i}` },
    });
    assert.equal(res.status, 401);
  }

  const blocked = await callWorker(env, '/api/auth/login', {
    method: 'POST',
    headers: { 'CF-Connecting-IP': ip },
    body: { password: env.MASTER_PASSWORD },
  });
  assert.equal(blocked.res.status, 429);

  // 另一个独立客户端不受影响，可正常登录
  const cookie = await loginAndGetCookie(env, '198.51.100.22');
  const me = await callWorker(env, '/api/auth/me', {
    headers: { Cookie: cookie },
  });
  assert.equal(me.res.status, 200);
  const meJson = await me.res.json();
  assert.equal(meJson.authenticated, true);
  assert.equal(meJson.chunkSize, 16);
});

test('多块二进制分片上传（16 字节切 3 块）与流式合并下载字节完全一致', async () => {
  const env = await setupEnv({ CHUNK_SIZE: '16' });
  const cookie = await loginAndGetCookie(env);

  const rawBytes = new Uint8Array(41);
  for (let i = 0; i < rawBytes.length; i++) {
    rawBytes[i] = (i * 37 + 13) & 0xff;
  }

  const init = await callWorker(env, '/api/files/init', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: {
      filename: 'waveform.bin',
      size: rawBytes.byteLength,
      mimeType: 'application/octet-stream',
      deviceLabel: '实验电脑',
      note: '三块分片回归测试',
      ttlHours: 24,
      enableShareCode: false,
      burnAfterRead: false,
    },
  });
  assert.equal(init.res.status, 200);
  const initJson = await init.res.json();
  assert.equal(initJson.totalChunks, 3);
  assert.equal(initJson.chunkSize, 16);

  // 缺少分片时提前 complete 应被拦截
  const premature = await callWorker(env, `/api/files/${initJson.fileId}/complete`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(premature.res.status, 400);

  const slices = [rawBytes.subarray(0, 16), rawBytes.subarray(16, 32), rawBytes.subarray(32, 41)];
  for (let idx = 0; idx < slices.length; idx++) {
    const putRes = await callWorker(env, `/api/files/${initJson.fileId}/chunk/${idx}`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/octet-stream' },
      body: slices[idx],
    });
    assert.equal(putRes.res.status, 200);
  }

  const done = await callWorker(env, `/api/files/${initJson.fileId}/complete`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(done.res.status, 200);
  const doneJson = await done.res.json();
  assert.equal(doneJson.file.status, 'ready');

  const dl = await callWorker(env, `/api/files/${initJson.fileId}/download`, {
    headers: { Cookie: cookie },
  });
  assert.equal(dl.res.status, 200);
  const downloaded = new Uint8Array(await dl.res.arrayBuffer());
  await dl.ctx.flush();
  assert.deepEqual(downloaded, rawBytes);
});

test('6 位取件码免登录查询不销毁，阅后即焚下载一次后自动彻底销毁', async () => {
  const env = await setupEnv({ CHUNK_SIZE: '16' });
  const cookie = await loginAndGetCookie(env);
  const secretPayload = new TextEncoder().encode('burn-after-read-payload-check-2026');

  const init = await callWorker(env, '/api/files/init', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: {
      filename: 'one-time.txt',
      size: secretPayload.byteLength,
      mimeType: 'text/plain',
      enableShareCode: true,
      burnAfterRead: true,
    },
  });
  const { fileId, shareCode, totalChunks } = await init.res.json();
  assert.match(shareCode, /^[0-9]{6}$/);

  for (let idx = 0; idx < totalChunks; idx++) {
    const slice = secretPayload.subarray(idx * 16, Math.min(secretPayload.byteLength, (idx + 1) * 16));
    const put = await callWorker(env, `/api/files/${fileId}/chunk/${idx}`, {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: slice,
    });
    assert.equal(put.res.status, 200);
  }
  await callWorker(env, `/api/files/${fileId}/complete`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });

  // 免登录连续两次查询取件码元信息，不应触发销毁
  for (let i = 0; i < 2; i++) {
    const meta = await callWorker(env, `/api/pickup/${shareCode}`, {
      headers: { 'CF-Connecting-IP': '198.51.100.55' },
    });
    assert.equal(meta.res.status, 200);
    const metaJson = await meta.res.json();
    const info = metaJson.file || metaJson;
    assert.equal(info.filename, 'one-time.txt');
    assert.equal(info.burnAfterRead, true);
  }

  // 免登录执行取件下载，内容完整且随后异步销毁生效
  const pickupDl = await callWorker(env, `/api/pickup/${shareCode}/download`, {
    headers: { 'CF-Connecting-IP': '198.51.100.55' },
  });
  assert.equal(pickupDl.res.status, 200);
  const bytes = new Uint8Array(await pickupDl.res.arrayBuffer());
  await pickupDl.ctx.flush();
  assert.deepEqual(bytes, secretPayload);

  // 再次查询或下载均返回 404
  const afterMeta = await callWorker(env, `/api/pickup/${shareCode}`, {
    headers: { 'CF-Connecting-IP': '198.51.100.55' },
  });
  assert.equal(afterMeta.res.status, 404);

  const afterDl = await callWorker(env, `/api/pickup/${shareCode}/download`, {
    headers: { 'CF-Connecting-IP': '198.51.100.55' },
  });
  assert.equal(afterDl.res.status, 404);
});

test('云剪贴板新增、置顶排序与删除', async () => {
  const env = await setupEnv();
  const cookie = await loginAndGetCookie(env);

  const c1 = await callWorker(env, '/api/clips', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: { content: '第一条普通剪贴板记录', deviceLabel: '手机端', pinned: false },
  });
  assert.equal(c1.res.status, 200);
  const c1Json = await c1.res.json();
  const id1 = c1Json.clip?.id || c1Json.id;
  assert.ok(id1);

  const c2 = await callWorker(env, '/api/clips', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: { content: '第二条普通剪贴板记录', deviceLabel: '桌面端', pinned: false },
  });
  assert.equal(c2.res.status, 200);
  const c2Json = await c2.res.json();
  const id2 = c2Json.clip?.id || c2Json.id;

  // 将较早创建的第一条置顶后，列表首位应为第一条
  const pinRes = await callWorker(env, `/api/clips/${id1}`, {
    method: 'PATCH',
    headers: { Cookie: cookie },
    body: { pinned: true },
  });
  assert.equal(pinRes.res.status, 200);

  const list1 = await callWorker(env, '/api/clips', { headers: { Cookie: cookie } });
  assert.equal(list1.res.status, 200);
  const list1Json = await list1.res.json();
  assert.equal(list1Json.clips.length, 2);
  assert.equal(list1Json.clips[0].id, id1);
  assert.equal(Boolean(list1Json.clips[0].pinned), true);

  // 删除置顶项后仅剩第二条
  const delRes = await callWorker(env, `/api/clips/${id1}`, {
    method: 'DELETE',
    headers: { Cookie: cookie },
  });
  assert.equal(delRes.res.status, 200);

  const list2 = await callWorker(env, '/api/clips', { headers: { Cookie: cookie } });
  const list2Json = await list2.res.json();
  assert.equal(list2Json.clips.length, 1);
  assert.equal(list2Json.clips[0].id, id2);
});
