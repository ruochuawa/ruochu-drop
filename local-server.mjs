// 使用 Node.js 26 内置的 node:sqlite 模拟 Cloudflare D1，支持本机零依赖预览与自有服务器独立部署
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import worker, { ensureSchema } from './src/index.js';

export const MAX_BODY_BYTES = 2 * 1024 * 1024;

export function createExecutionContext(extra = {}) {
  const pending = new Set();
  return {
    ...extra,
    waitUntil(promise) {
      const tracked = Promise.resolve(promise)
        .catch(() => {})
        .finally(() => pending.delete(tracked));
      pending.add(tracked);
    },
    passThroughOnException() {},
    async flush() {
      while (pending.size > 0) {
        await Promise.all([...pending]);
      }
    },
  };
}

export function createSqliteD1Adapter(dbPath = ':memory:') {
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

  function makeStatement(sql, bound = []) {
    return {
      bind(...args) {
        return makeStatement(
          sql,
          args.map((v) => (v === undefined ? null : v))
        );
      },
      _execNow() {
        const stmt = sqlite.prepare(sql);
        if (/^\s*(SELECT|PRAGMA|WITH)\b|\bRETURNING\b/i.test(sql)) {
          const results = stmt.all(...bound);
          return {
            results,
            success: true,
            meta: { changes: results.length, last_row_id: 0 },
          };
        }
        const info = stmt.run(...bound);
        return {
          results: [],
          success: true,
          meta: {
            changes: Number(info.changes || 0),
            last_row_id: Number(info.lastInsertRowid || 0),
          },
        };
      },
      async first(colName) {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...bound) || null;
        if (!row) return null;
        return colName ? row[colName] : row;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...bound);
        return { results, success: true };
      },
      async run() {
        return this._execNow();
      },
    };
  }

  return {
    _raw: sqlite,
    prepare(sql) {
      return makeStatement(sql);
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = statements.map((s) => s._execNow());
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

export async function readBodyLimited(req, maxBytes = MAX_BODY_BYTES) {
  const declaredLen = Number(req.headers?.['content-length']);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    const err = new Error('请求体超出 2 MB 限制');
    err.statusCode = 413;
    throw err;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      const err = new Error('请求体超出 2 MB 限制');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(buf);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

export function resolveStartupConfig(envVars = process.env) {
  const port = Number(envVars.PORT || 4185);
  const host = String(envVars.HOST || '127.0.0.1').trim();
  const rawMaster = String(envVars.MASTER_PASSWORD || '').trim();
  const requireMaster = envVars.REQUIRE_MASTER_PASSWORD === '1';
  const isLoopback = host === '127.0.0.1' || host === 'localhost';

  if (requireMaster && !rawMaster) {
    throw new Error('已启用 REQUIRE_MASTER_PASSWORD=1，必须通过环境变量 MASTER_PASSWORD 设置强主密码');
  }
  if (!isLoopback && !rawMaster) {
    throw new Error(`当前监听地址为 ${host}（非本机回环），拒绝使用默认预览口令，请先设置环境变量 MASTER_PASSWORD`);
  }

  return {
    port,
    host,
    masterPassword: rawMaster || 'ruochu-local-preview',
    usingDefaultPassword: !rawMaster,
    dbFile: envVars.DB_FILE || ':memory:',
    siteDomain: envVars.SITE_DOMAIN || `${host}:${port}`,
    maxFileMb: envVars.MAX_FILE_MB || '50',
    chunkSize: envVars.CHUNK_SIZE || '393216',
    seedDemo: envVars.SEED_DEMO !== '0' && (!envVars.DB_FILE || envVars.DB_FILE === ':memory:'),
  };
}

export async function seedDemoPreviewData(db) {
  await ensureSchema(db);
  const now = Date.now();
  await db
    .prepare(
      `INSERT OR IGNORE INTO clips (id, content, device_label, pinned, created_at, expires_at)
       VALUES (?1, ?2, ?3, 1, ?4, 0)`
    )
    .bind(
      'clip_demo_preview',
      '欢迎体验文件快传与云剪贴板本机预览：可上传文件生成 6 位取件码，也可在此同步常用命令或文本片段。',
      '本机预览台',
      now - 60000
    )
    .run();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let cfg;
  try {
    cfg = resolveStartupConfig(process.env);
  } catch (err) {
    console.error(`[Ruochu Drop 启动拒绝] ${err.message}`);
    process.exit(1);
  }

  const db = createSqliteD1Adapter(cfg.dbFile);
  if (cfg.seedDemo) {
    await seedDemoPreviewData(db);
  } else {
    await ensureSchema(db);
  }

  const env = {
    DB: db,
    SITE_DOMAIN: cfg.siteDomain,
    MASTER_PASSWORD: cfg.masterPassword,
    SESSION_SECRET: process.env.SESSION_SECRET || '',
    MAX_FILE_MB: String(cfg.maxFileMb),
    CHUNK_SIZE: String(cfg.chunkSize),
  };

  const server = http.createServer(async (req, res) => {
    try {
      const bodyBuf =
        req.method === 'GET' || req.method === 'HEAD'
          ? undefined
          : await readBodyLimited(req, MAX_BODY_BYTES);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
        else if (v !== undefined) headers.set(k, v);
      }
      const url = `http://${req.headers.host || `${cfg.host}:${cfg.port}`}${req.url}`;
      const webReq = new Request(url, {
        method: req.method,
        headers,
        body: bodyBuf,
      });

      const ctx = createExecutionContext({
        remoteAddress: req.socket?.remoteAddress || '127.0.0.1',
      });
      const webRes = await worker.fetch(webReq, env, ctx);
      res.statusCode = webRes.status;
      webRes.headers.forEach((val, key) => res.setHeader(key, val));
      const arr = Buffer.from(await webRes.arrayBuffer());
      res.end(arr);
      await ctx.flush();
    } catch (err) {
      if (err && err.statusCode === 413) {
        res.statusCode = 413;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Connection', 'close');
        res.end(JSON.stringify({ error: '请求体超出 2 MB 限制' }));
        return;
      }
      console.error('[Ruochu Drop 内部异常]', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify({ error: '服务器内部错误' }));
    }
  });

  server.requestTimeout = 30000;
  server.headersTimeout = 10000;

  server.listen(cfg.port, cfg.host, () => {
    const pwdHint = cfg.usingDefaultPassword
      ? ` (本机测试默认主密码: ${cfg.masterPassword})`
      : ' (已加载自定义主密码)';
    console.log(`Ruochu Drop 服务已启动: http://${cfg.host}:${cfg.port}/${pwdHint}`);
  });
}
