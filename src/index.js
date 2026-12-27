import { renderHtml } from './ui.js';

const enc = new TextEncoder();
const COOKIE_NAME = 'ruochu_drop_session';
const SESSION_MAX_AGE_SEC = 30 * 24 * 3600;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_FAILS = 10;

const BASE_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomId(prefix = '') {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return prefix + toHex(bytes);
}

function generate6DigitCode() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1000000).padStart(6, '0');
}

function bytesToBase64(bytes) {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlEncode(str) {
  const bytes = enc.encode(str);
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return new TextDecoder().decode(base64ToBytes(padded));
}

async function sha256Hex(text) {
  const hash = await crypto.subtle.digest('SHA-256', enc.encode(String(text || '')));
  return toHex(hash);
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function signSession(secret) {
  const payload = b64urlEncode(JSON.stringify({ role: 'owner', exp: Date.now() + SESSION_MAX_AGE_SEC * 1000 }));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return `${payload}.${toHex(sig)}`;
}

async function verifySession(token, secret) {
  if (!token || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = toHex(await crypto.subtle.sign('HMAC', key, enc.encode(payload)));
  if (!constantTimeEqual(sig, expected)) return false;
  try {
    const data = JSON.parse(b64urlDecode(payload));
    return Boolean(data && data.role === 'owner' && (!data.exp || data.exp > Date.now()));
  } catch {
    return false;
  }
}

function parseCookies(request) {
  const raw = request.headers.get('Cookie') || '';
  const map = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return map;
}

async function isAuthenticated(request, env) {
  const secret = env.SESSION_SECRET || env.MASTER_PASSWORD;
  if (!secret) return false;
  const cookies = parseCookies(request);
  if (cookies[COOKIE_NAME] && (await verifySession(cookies[COOKIE_NAME], secret))) {
    return true;
  }
  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    return verifySession(auth.slice(7).trim(), secret);
  }
  return false;
}

function getClientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
}

async function checkRateLimit(db, key) {
  const now = Date.now();
  const row = await db.prepare('SELECT count, expires_at FROM rate_limits WHERE key = ?').bind(key).first();
  if (!row || row.expires_at <= now) return { blocked: false, remaining: RATE_MAX_FAILS };
  if (row.count >= RATE_MAX_FAILS) {
    const mins = Math.max(1, Math.ceil((row.expires_at - now) / 60000));
    return { blocked: true, waitMinutes: mins };
  }
  return { blocked: false, remaining: RATE_MAX_FAILS - row.count };
}

async function recordRateFail(db, key) {
  const now = Date.now();
  const row = await db.prepare('SELECT count, expires_at FROM rate_limits WHERE key = ?').bind(key).first();
  if (!row || row.expires_at <= now) {
    await db
      .prepare('INSERT OR REPLACE INTO rate_limits (key, count, expires_at) VALUES (?, 1, ?)')
      .bind(key, now + RATE_WINDOW_MS)
      .run();
  } else {
    await db.prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?').bind(key).run();
  }
}

async function clearRateLimit(db, key) {
  await db.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();
}

async function cleanupExpired(db) {
  const now = Date.now();
  const staleUploadCutoff = now - 3600 * 1000;
  // Delete chunks first for expired or abandoned files (in case PRAGMA foreign_keys isn't enabled per statement)
  await db
    .prepare(
      `DELETE FROM file_chunks WHERE file_id IN (
         SELECT id FROM files WHERE (expires_at > 0 AND expires_at <= ?) OR (status = 'uploading' AND created_at <= ?)
       )`
    )
    .bind(now, staleUploadCutoff)
    .run();
  await db
    .prepare(
      `DELETE FROM files WHERE (expires_at > 0 AND expires_at <= ?) OR (status = 'uploading' AND created_at <= ?)`
    )
    .bind(now, staleUploadCutoff)
    .run();
  await db.prepare('DELETE FROM clips WHERE expires_at > 0 AND expires_at <= ?').bind(now).run();
  await db.prepare('DELETE FROM rate_limits WHERE expires_at <= ?').bind(now).run();
}

async function deleteFileAndChunks(db, fileId) {
  await db.prepare('DELETE FROM file_chunks WHERE file_id = ?').bind(fileId).run();
  await db.prepare('DELETE FROM files WHERE id = ?').bind(fileId).run();
}

async function allocateUniqueShareCode(db) {
  for (let i = 0; i < 12; i++) {
    const code = generate6DigitCode();
    const exists = await db.prepare('SELECT id FROM files WHERE share_code = ?').bind(code).first();
    if (!exists) return code;
  }
  throw new Error('生成取件码失败，请重试');
}

function sanitizeFilename(name) {
  const cleaned = String(name || 'file.bin')
    .replace(/[\r\n\\/:*?"<>|]+/g, '_')
    .trim()
    .slice(0, 180);
  return cleaned || 'file.bin';
}

function contentDispositionHeader(filename) {
  const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_') || 'download.bin';
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function formatFileRow(row) {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    size: row.size,
    chunkSize: row.chunk_size,
    totalChunks: row.total_chunks,
    status: row.status,
    deviceLabel: row.device_label,
    note: row.note,
    shareCode: row.share_code || null,
    burnAfterRead: Boolean(row.burn_after_read),
    downloads: row.downloads,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

function streamFileResponse(db, file, { burnAfterDownload = false, ctx = null } = {}) {
  const totalChunks = Number(file.total_chunks) || 0;
  let nextIndex = 0;

  const stream = new ReadableStream({
    async pull(controller) {
      try {
        if (nextIndex >= totalChunks) {
          controller.close();
          if (burnAfterDownload) {
            const p = deleteFileAndChunks(db, file.id).catch(() => {});
            if (ctx) ctx.waitUntil(p);
          }
          return;
        }
        const row = await db
          .prepare('SELECT data FROM file_chunks WHERE file_id = ? AND chunk_index = ?')
          .bind(file.id, nextIndex)
          .first();
        if (!row || typeof row.data !== 'string') {
          controller.error(new Error(`Missing chunk ${nextIndex}`));
          return;
        }
        controller.enqueue(base64ToBytes(row.data));
        nextIndex += 1;
      } catch (err) {
        controller.error(err);
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': file.mime_type || 'application/octet-stream',
      'Content-Length': String(file.size),
      'Content-Disposition': contentDispositionHeader(file.filename),
      'Cache-Control': 'no-store',
    },
  });
}

function ttlToExpiresAt(ttlHours) {
  const h = Number(ttlHours);
  if (!Number.isFinite(h) || h <= 0) return 0; // 0 = never expires
  const clamped = Math.min(Math.max(h, 1), 24 * 365);
  return Date.now() + Math.round(clamped * 3600 * 1000);
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    size INTEGER NOT NULL,
    chunk_size INTEGER NOT NULL DEFAULT 393216,
    total_chunks INTEGER NOT NULL,
    uploaded_chunks INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'uploading',
    device_label TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    share_code TEXT UNIQUE,
    burn_after_read INTEGER NOT NULL DEFAULT 0,
    downloads INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_files_status_created ON files(status, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_files_expires ON files(expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_files_share_code ON files(share_code)',
  `CREATE TABLE IF NOT EXISTS file_chunks (
    file_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (file_id, chunk_index),
    FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS clips (
    id TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    device_label TEXT NOT NULL DEFAULT '',
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_clips_pinned_created ON clips(pinned DESC, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_clips_expires ON clips(expires_at)',
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
];

export async function ensureSchema(db) {
  for (const sql of SCHEMA_STATEMENTS) {
    await db.prepare(sql).run();
  }
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanupExpired(env.DB));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();
    const maxFileMb = Number(env.MAX_FILE_MB || 50);
    const chunkSize = Number(env.CHUNK_SIZE || 393216);
    const maxFileBytes = maxFileMb * 1024 * 1024;

    // 1. HTML SPA routes (GET / or GET /s/:code)
    if (method === 'GET' && (pathname === '/' || /^\/s\/[0-9]{6}$/.test(pathname))) {
      const pickupCode = pathname.startsWith('/s/') ? pathname.slice(3) : '';
      return new Response(renderHtml({ domain: env.SITE_DOMAIN || url.host, pickupCode, maxFileMb }), {
        status: 200,
        headers: {
          ...BASE_SECURITY_HEADERS,
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (method === 'HEAD' && pathname === '/') {
      return new Response(null, { status: 200, headers: BASE_SECURITY_HEADERS });
    }

    // 2. Auth endpoints
    if (pathname === '/api/auth/me' && method === 'GET') {
      const authed = await isAuthenticated(request, env);
      return json({ authenticated: authed, maxFileMb, chunkSize });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      if (!env.MASTER_PASSWORD) {
        return json({ error: '服务器尚未配置主密码 (MASTER_PASSWORD)' }, 500);
      }
      const ip = getClientIp(request);
      const rlKey = `login:${ip}`;
      const rl = await checkRateLimit(env.DB, rlKey);
      if (rl.blocked) {
        return json({ error: `尝试次数过多，请 ${rl.waitMinutes} 分钟后再试` }, 429);
      }
      let body = {};
      try {
        body = await request.json();
      } catch {
        return json({ error: '请求格式错误' }, 400);
      }
      const inputHash = await sha256Hex(body.password || '');
      const expectedHash = await sha256Hex(env.MASTER_PASSWORD);
      if (!constantTimeEqual(inputHash, expectedHash)) {
        await recordRateFail(env.DB, rlKey);
        return json({ error: '主密码错误' }, 401);
      }
      await clearRateLimit(env.DB, rlKey);
      const secret = env.SESSION_SECRET || env.MASTER_PASSWORD;
      const token = await signSession(secret);
      const secureFlag = url.protocol === 'https:' ? '; Secure' : '';
      return json(
        { ok: true },
        200,
        {
          'Set-Cookie': `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly${secureFlag}; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_SEC}`,
        }
      );
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const secureFlag = url.protocol === 'https:' ? '; Secure' : '';
      return json(
        { ok: true },
        200,
        {
          'Set-Cookie': `${COOKIE_NAME}=; HttpOnly${secureFlag}; SameSite=Lax; Path=/; Max-Age=0`,
        }
      );
    }

    // 3. Public 6-digit pickup code endpoints (bot-safe)
    const pickupMetaMatch = pathname.match(/^\/api\/pickup\/([0-9]{6})$/);
    if (pickupMetaMatch && method === 'GET') {
      const code = pickupMetaMatch[1];
      const ip = getClientIp(request);
      const rlKey = `pickup:${ip}`;
      const rl = await checkRateLimit(env.DB, rlKey);
      if (rl.blocked) {
        return json({ error: `取件码尝试次数过多，请 ${rl.waitMinutes} 分钟后再试` }, 429);
      }
      const now = Date.now();
      const row = await env.DB.prepare(
        `SELECT filename, mime_type, size, note, burn_after_read, downloads, created_at, expires_at
         FROM files WHERE share_code = ? AND status = 'ready' AND (expires_at = 0 OR expires_at > ?)`
      )
        .bind(code, now)
        .first();
      if (!row) {
        await recordRateFail(env.DB, rlKey);
        return json({ error: '取件码无效或文件已过期/已销毁' }, 404);
      }
      return json({
        file: {
          code,
          filename: row.filename,
          mimeType: row.mime_type,
          size: row.size,
          note: row.note,
          burnAfterRead: Boolean(row.burn_after_read),
          downloads: row.downloads,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
        },
      });
    }

    const pickupDlMatch = pathname.match(/^\/api\/pickup\/([0-9]{6})\/download$/);
    if (pickupDlMatch && method === 'GET') {
      const code = pickupDlMatch[1];
      const now = Date.now();
      const file = await env.DB.prepare(
        `SELECT * FROM files WHERE share_code = ? AND status = 'ready' AND (expires_at = 0 OR expires_at > ?)`
      )
        .bind(code, now)
        .first();
      if (!file) {
        return json({ error: '取件码无效或文件已过期/已销毁' }, 404);
      }
      await env.DB.prepare('UPDATE files SET downloads = downloads + 1 WHERE id = ?').bind(file.id).run();
      return streamFileResponse(env.DB, file, {
        burnAfterDownload: Boolean(file.burn_after_read),
        ctx,
      });
    }

    // 4. All remaining /api/* routes require Master Password auth
    if (pathname.startsWith('/api/')) {
      const authed = await isAuthenticated(request, env);
      if (!authed) {
        return json({ error: '请先输入主密码登录' }, 401);
      }
    } else {
      return json({ error: 'Not Found' }, 404);
    }

    // --- Files API ---
    if (pathname === '/api/files' && method === 'GET') {
      await cleanupExpired(env.DB);
      const { results } = await env.DB.prepare(
        `SELECT id, filename, mime_type, size, chunk_size, total_chunks, status, device_label, note,
                share_code, burn_after_read, downloads, created_at, expires_at
         FROM files WHERE status = 'ready' ORDER BY created_at DESC LIMIT 200`
      ).all();
      const files = (results || []).map(formatFileRow);
      const totalBytes = files.reduce((acc, f) => acc + (Number(f.size) || 0), 0);
      return json({ files, totalBytes, maxFileMb, chunkSize });
    }

    if (pathname === '/api/files/init' && method === 'POST') {
      let body = {};
      try {
        body = await request.json();
      } catch {
        return json({ error: '请求格式错误' }, 400);
      }
      const filename = sanitizeFilename(body.filename);
      const size = Number(body.size);
      if (!Number.isFinite(size) || size < 0 || size > maxFileBytes) {
        return json({ error: `文件大小必须在 0 ~ ${maxFileMb} MB 之间` }, 400);
      }
      const mimeType = String(body.mimeType || 'application/octet-stream').slice(0, 120);
      const deviceLabel = String(body.deviceLabel || '').trim().slice(0, 48);
      const note = String(body.note || '').trim().slice(0, 200);
      const ttlHours = body.ttlHours === undefined ? 24 : Number(body.ttlHours);
      const expiresAt = ttlToExpiresAt(ttlHours);
      const burnAfterRead = body.burnAfterRead ? 1 : 0;
      const shareCode = body.enableShareCode ? await allocateUniqueShareCode(env.DB) : null;
      const totalChunks = size === 0 ? 0 : Math.ceil(size / chunkSize);
      const fileId = randomId('f_');
      const now = Date.now();
      const initialStatus = totalChunks === 0 ? 'ready' : 'uploading';

      await env.DB.prepare(
        `INSERT INTO files (id, filename, mime_type, size, chunk_size, total_chunks, uploaded_chunks, status,
                            device_label, note, share_code, burn_after_read, downloads, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
        .bind(
          fileId,
          filename,
          mimeType,
          size,
          chunkSize,
          totalChunks,
          initialStatus,
          deviceLabel,
          note,
          shareCode,
          burnAfterRead,
          now,
          expiresAt
        )
        .run();

      return json({ fileId, chunkSize, totalChunks, shareCode, status: initialStatus });
    }

    const chunkMatch = pathname.match(/^\/api\/files\/([a-zA-Z0-9_]+)\/chunk\/([0-9]+)$/);
    if (chunkMatch && method === 'PUT') {
      const fileId = chunkMatch[1];
      const chunkIndex = Number(chunkMatch[2]);
      const file = await env.DB.prepare('SELECT id, chunk_size, total_chunks, status FROM files WHERE id = ?')
        .bind(fileId)
        .first();
      if (!file) return json({ error: '文件任务不存在' }, 404);
      if (file.status !== 'uploading') return json({ error: '文件已完成上传' }, 400);
      if (chunkIndex < 0 || chunkIndex >= file.total_chunks) return json({ error: '分片编号越界' }, 400);

      const buf = await request.arrayBuffer();
      if (buf.byteLength === 0 || buf.byteLength > file.chunk_size) {
        return json({ error: '分片大小异常' }, 400);
      }
      const b64 = bytesToBase64(new Uint8Array(buf));
      await env.DB.prepare(
        'INSERT OR REPLACE INTO file_chunks (file_id, chunk_index, data) VALUES (?, ?, ?)'
      )
        .bind(fileId, chunkIndex, b64)
        .run();
      await env.DB.prepare(
        'UPDATE files SET uploaded_chunks = (SELECT COUNT(*) FROM file_chunks WHERE file_id = ?) WHERE id = ?'
      )
        .bind(fileId, fileId)
        .run();
      return json({ ok: true, chunkIndex });
    }

    const completeMatch = pathname.match(/^\/api\/files\/([a-zA-Z0-9_]+)\/complete$/);
    if (completeMatch && method === 'POST') {
      const fileId = completeMatch[1];
      const file = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(fileId).first();
      if (!file) return json({ error: '文件任务不存在' }, 404);
      const countRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM file_chunks WHERE file_id = ?')
        .bind(fileId)
        .first();
      const uploaded = Number(countRow?.cnt || 0);
      if (uploaded !== Number(file.total_chunks)) {
        return json({ error: `分片不完整（${uploaded}/${file.total_chunks}）` }, 400);
      }
      await env.DB.prepare("UPDATE files SET status = 'ready', uploaded_chunks = ? WHERE id = ?")
        .bind(uploaded, fileId)
        .run();
      const updated = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(fileId).first();
      return json({ file: formatFileRow(updated) });
    }

    const fileDlMatch = pathname.match(/^\/api\/files\/([a-zA-Z0-9_]+)\/download$/);
    if (fileDlMatch && method === 'GET') {
      const fileId = fileDlMatch[1];
      const now = Date.now();
      const file = await env.DB.prepare(
        "SELECT * FROM files WHERE id = ? AND status = 'ready' AND (expires_at = 0 OR expires_at > ?)"
      )
        .bind(fileId, now)
        .first();
      if (!file) return json({ error: '文件不存在或已过期' }, 404);
      await env.DB.prepare('UPDATE files SET downloads = downloads + 1 WHERE id = ?').bind(fileId).run();
      return streamFileResponse(env.DB, file, { burnAfterDownload: false, ctx });
    }

    const fileItemMatch = pathname.match(/^\/api\/files\/([a-zA-Z0-9_]+)$/);
    if (fileItemMatch && method === 'PATCH') {
      const fileId = fileItemMatch[1];
      const file = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(fileId).first();
      if (!file) return json({ error: '文件不存在' }, 404);
      let body = {};
      try {
        body = await request.json();
      } catch {
        return json({ error: '请求格式错误' }, 400);
      }
      let nextCode = file.share_code;
      if (body.enableShareCode === true && !nextCode) {
        nextCode = await allocateUniqueShareCode(env.DB);
      } else if (body.enableShareCode === false) {
        nextCode = null;
      }
      const nextBurn =
        typeof body.burnAfterRead === 'boolean' ? (body.burnAfterRead ? 1 : 0) : file.burn_after_read;
      const nextNote = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : file.note;
      const nextExpires = body.ttlHours !== undefined ? ttlToExpiresAt(body.ttlHours) : file.expires_at;

      await env.DB.prepare(
        'UPDATE files SET share_code = ?, burn_after_read = ?, note = ?, expires_at = ? WHERE id = ?'
      )
        .bind(nextCode, nextBurn, nextNote, nextExpires, fileId)
        .run();
      const updated = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(fileId).first();
      return json({ file: formatFileRow(updated) });
    }

    if (fileItemMatch && method === 'DELETE') {
      const fileId = fileItemMatch[1];
      await deleteFileAndChunks(env.DB, fileId);
      return json({ ok: true });
    }

    // --- Cross-Device Clipboard API ---
    if (pathname === '/api/clips' && method === 'GET') {
      const now = Date.now();
      await env.DB.prepare('DELETE FROM clips WHERE expires_at > 0 AND expires_at <= ?').bind(now).run();
      const { results } = await env.DB.prepare(
        'SELECT id, content, device_label, pinned, created_at, expires_at FROM clips ORDER BY pinned DESC, created_at DESC LIMIT 100'
      ).all();
      return json({
        clips: (results || []).map((c) => ({
          id: c.id,
          content: c.content,
          deviceLabel: c.device_label,
          pinned: Boolean(c.pinned),
          createdAt: c.created_at,
          expiresAt: c.expires_at,
        })),
      });
    }

    if (pathname === '/api/clips' && method === 'POST') {
      let body = {};
      try {
        body = await request.json();
      } catch {
        return json({ error: '请求格式错误' }, 400);
      }
      const content = String(body.content || '').trim();
      if (!content) return json({ error: '内容不能为空' }, 400);
      if (content.length > 200000) return json({ error: '文本长度不能超过 200 KB' }, 400);
      const id = randomId('c_');
      const deviceLabel = String(body.deviceLabel || '').trim().slice(0, 48);
      const pinned = body.pinned ? 1 : 0;
      const ttlHours = body.ttlHours === undefined ? 168 : Number(body.ttlHours);
      const expiresAt = ttlToExpiresAt(ttlHours);
      const now = Date.now();

      await env.DB.prepare(
        'INSERT INTO clips (id, content, device_label, pinned, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
        .bind(id, content, deviceLabel, pinned, now, expiresAt)
        .run();

      return json({
        clip: { id, content, deviceLabel, pinned: Boolean(pinned), createdAt: now, expiresAt },
      });
    }

    const clipMatch = pathname.match(/^\/api\/clips\/([a-zA-Z0-9_]+)$/);
    if (clipMatch && method === 'PATCH') {
      const clipId = clipMatch[1];
      let body = {};
      try {
        body = await request.json();
      } catch {
        return json({ error: '请求格式错误' }, 400);
      }
      if (typeof body.pinned === 'boolean') {
        await env.DB.prepare('UPDATE clips SET pinned = ? WHERE id = ?').bind(body.pinned ? 1 : 0, clipId).run();
      }
      return json({ ok: true });
    }

    if (clipMatch && method === 'DELETE') {
      const clipId = clipMatch[1];
      await env.DB.prepare('DELETE FROM clips WHERE id = ?').bind(clipId).run();
      return json({ ok: true });
    }

    return json({ error: 'Not Found' }, 404);
  },
};
