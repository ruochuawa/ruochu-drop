# Ruochu Drop — 跨设备文件中转与云剪贴板

运行在 Cloudflare Workers + D1（或本机 Node.js 26 `node:sqlite`）上的轻量级个人文件中转站与跨设备剪贴板，零外部运行时依赖。

线上页面：https://drop.ruochu.wiki/

## 功能特点

- **大文件分片流式传输**：前端按 `384 KB` 分片上传到 D1，下载时逐片解码并通过 `ReadableStream` 流式吐出，避免单次请求内存峰值。
- **6 位数字取件码与阅后即焚**：可为文件生成 6 位取件码（`/s/123456`）；取件码查询接口只读元信息不触发销毁，勾选“阅后即焚”后在完整下载完成时自动清除文件与分片。
- **跨设备云剪贴板**：支持文本片段保存、置顶、过期自动清理与单条删除。
- **主密码保护与防暴力猜解**：控制台接口由 `MASTER_PASSWORD` + SHA-256 签名会话 Cookie 保护，登录与取件码查询均内置滑动窗口限流。
- **零依赖本机预览**：自带 `local-server.mjs`，直接用 Node.js 26 内置的 `node:sqlite` 模拟 D1，无需安装任何 npm 包即可本地运行和跑测试。

## 本机预览与测试

需要 Node.js 26 及以上版本：

```bash
npm test
npm run preview
```

默认监听 `http://127.0.0.1:4185/`（内存库预览默认主密码为 `ruochu-drop-preview`）。如需持久化或对外监听，可通过环境变量配置：

```bash
HOST=0.0.0.0 PORT=4185 DB_FILE=./drop.db MASTER_PASSWORD=请换成强密码 npm run preview
```

## 部署到 Cloudflare Workers

1. 创建 D1 数据库并执行建表脚本 `schema.sql`：

```bash
npx wrangler d1 create ruochu-drop-db
npx wrangler d1 execute ruochu-drop-db --remote --file=./schema.sql
```

2. 在 `wrangler.toml` 中取消 `[[d1_databases]]` 注释并填入 `database_id`，按需修改 `SITE_DOMAIN`。
3. 写入主密码与会话签名密钥后部署：

```bash
npx wrangler secret put MASTER_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler deploy
```

## 项目结构

- `src/index.js`：Workers 入口、主密码鉴权、分片上传与流式下载、取件码与剪贴板接口。
- `src/ui.js`：单文件内联前后端页面，无构建步骤。
- `schema.sql`：D1 建表结构（`files`、`file_chunks`、`clips`、`rate_limits`）。
- `local-server.mjs`：Node.js 26 `node:sqlite` 本地预览与独立运行入口。
- `test/drop.test.mjs`：覆盖登录鉴权与限流、多分片上传下载、取件码阅后即焚及剪贴板 CRUD 的单元测试。

---

本项目由作者与 AI 协作完成设计、编码与测试。
