export function renderHtml({ domain = 'drop.ruochu.wiki', pickupCode = '', maxFileMb = 50 }) {
  const safeDomain = String(domain).replace(/[<>"'&]/g, '');
  const safeCode = /^[0-9]{6}$/.test(pickupCode) ? pickupCode : '';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />
  <title>Ruochu Drop · 私有跨设备中转站</title>
  <style>
    :root {
      --bg: #090c13;
      --panel: #111622;
      --panel-2: #171e2e;
      --border: rgba(255,255,255,0.08);
      --border-strong: rgba(255,255,255,0.18);
      --text: #e6edf7;
      --muted: #8b98b1;
      --accent: #38bdf8;
      --accent-2: #818cf8;
      --green: #34d399;
      --amber: #fbbf24;
      --red: #f87171;
      --font: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      --mono: "Cascadia Code", "JetBrains Mono", Consolas, monospace;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: radial-gradient(circle at 15% 0%, rgba(56,189,248,0.12), transparent 36%),
                  radial-gradient(circle at 85% 10%, rgba(129,140,248,0.12), transparent 40%),
                  var(--bg);
      color: var(--text);
      font-family: var(--font);
      min-height: 100vh;
    }
    .hidden { display: none !important; }
    a { color: var(--accent); text-decoration: none; }

    /* Auth / Pickup Landing */
    .center-wrap {
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 20px;
    }
    .auth-card {
      width: 100%;
      max-width: 440px;
      background: rgba(17, 22, 34, 0.92);
      border: 1px solid var(--border-strong);
      border-radius: 18px;
      padding: 26px;
      box-shadow: 0 24px 60px rgba(0,0,0,0.45);
      backdrop-filter: blur(14px);
    }
    .brand { display: flex; align-items: center; gap: 11px; }
    .brand-dot {
      width: 12px; height: 12px; border-radius: 50%;
      background: linear-gradient(135deg, var(--green), var(--accent));
      box-shadow: 0 0 14px rgba(56,189,248,0.65);
      flex-shrink: 0;
    }
    .brand h1 { font-size: 17px; font-weight: 700; letter-spacing: 0.2px; }
    .brand p { font-size: 12px; color: var(--muted); margin-top: 2px; }

    .seg-tabs {
      display: grid;
      grid-template-columns: 1fr 1fr;
      background: rgba(255,255,255,0.04);
      border: 1px solid var(--border);
      border-radius: 11px;
      padding: 4px;
      margin: 18px 0;
      gap: 4px;
    }
    .seg-tab {
      border: none;
      background: transparent;
      color: var(--muted);
      font-size: 13px;
      font-weight: 600;
      padding: 8px 10px;
      border-radius: 8px;
      cursor: pointer;
      transition: all 0.15s;
    }
    .seg-tab.active {
      background: linear-gradient(135deg, rgba(14,165,233,0.22), rgba(99,102,241,0.22));
      color: var(--text);
      border: 1px solid rgba(56,189,248,0.35);
    }

    .field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
    .field label { font-size: 12px; color: var(--muted); font-weight: 600; }
    input[type="password"], input[type="text"], select, textarea {
      width: 100%;
      background: #0b0f19;
      border: 1px solid var(--border-strong);
      border-radius: 10px;
      color: var(--text);
      font-family: var(--font);
      font-size: 14px;
      padding: 10px 12px;
      outline: none;
      transition: border-color 0.15s;
    }
    input:focus, select:focus, textarea:focus { border-color: var(--accent); }
    .code-input {
      font-family: var(--mono) !important;
      font-size: 24px !important;
      letter-spacing: 8px;
      text-align: center;
      font-weight: 700;
    }

    .btn {
      border: none;
      border-radius: 10px;
      padding: 9px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .btn-primary { background: linear-gradient(135deg, #0ea5e9, #6366f1); color: #fff; }
    .btn-primary:hover { filter: brightness(1.08); }
    .btn-primary:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-ghost { background: rgba(255,255,255,0.06); color: var(--text); border: 1px solid var(--border); }
    .btn-ghost:hover { border-color: var(--border-strong); background: rgba(255,255,255,0.09); }
    .btn-danger { background: rgba(248,113,113,0.12); color: var(--red); border: 1px solid rgba(248,113,113,0.28); }
    .btn-danger:hover { background: rgba(248,113,113,0.22); }
    .btn-sm { padding: 6px 10px; font-size: 12px; border-radius: 8px; }
    .btn-block { width: 100%; padding: 11px 14px; font-size: 14px; }

    .msg-err {
      background: rgba(248,113,113,0.12);
      border: 1px solid rgba(248,113,113,0.3);
      color: #fca5a5;
      border-radius: 10px;
      padding: 9px 12px;
      font-size: 12.5px;
      margin-bottom: 12px;
    }
    .msg-ok {
      background: rgba(52,211,153,0.12);
      border: 1px solid rgba(52,211,153,0.3);
      color: #6ee7b7;
      border-radius: 10px;
      padding: 9px 12px;
      font-size: 12.5px;
      margin-bottom: 12px;
    }

    .pickup-card {
      background: var(--panel-2);
      border: 1px solid rgba(56,189,248,0.35);
      border-radius: 13px;
      padding: 16px;
      margin-top: 14px;
    }
    .pickup-name { font-size: 15px; font-weight: 700; word-break: break-all; }
    .pickup-meta { font-size: 12px; color: var(--muted); margin: 6px 0 12px; display: flex; flex-wrap: wrap; gap: 10px; }
    .burn-badge {
      display: inline-flex; align-items: center; gap: 4px;
      background: rgba(251,191,36,0.14); color: var(--amber);
      border: 1px solid rgba(251,191,36,0.35);
      border-radius: 999px; padding: 2px 8px; font-size: 11px; font-weight: 600;
    }

    /* Main Workspace */
    .app-shell {
      max-width: 1240px;
      margin: 0 auto;
      padding: 16px 18px 40px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      background: rgba(17, 22, 34, 0.88);
      border: 1px solid var(--border);
      border-radius: 15px;
      padding: 12px 16px;
      margin-bottom: 16px;
      backdrop-filter: blur(12px);
    }
    .topbar-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .stat-pill {
      font-size: 12px;
      color: var(--muted);
      background: rgba(255,255,255,0.04);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 5px 11px;
    }
    .stat-pill strong { color: var(--text); }

    .grid-main {
      display: grid;
      grid-template-columns: 1.45fr 1fr;
      gap: 16px;
      align-items: start;
    }
    .card {
      background: rgba(17, 22, 34, 0.9);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 16px;
      backdrop-filter: blur(12px);
    }
    .card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 12px;
    }
    .card-title { font-size: 15px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
    .card-sub { font-size: 12px; color: var(--muted); }

    /* Dropzone */
    .dropzone {
      border: 1.5px dashed rgba(56,189,248,0.45);
      background: linear-gradient(180deg, rgba(56,189,248,0.06), rgba(99,102,241,0.04));
      border-radius: 14px;
      padding: 24px 16px;
      text-align: center;
      cursor: pointer;
      transition: all 0.18s;
      margin-bottom: 12px;
    }
    .dropzone:hover, .dropzone.dragover {
      border-color: var(--accent);
      background: rgba(56,189,248,0.12);
      transform: translateY(-1px);
    }
    .drop-title { font-size: 14.5px; font-weight: 700; margin-bottom: 5px; }
    .drop-hint { font-size: 12px; color: var(--muted); }

    .upload-opts {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      margin-bottom: 14px;
      padding: 10px 12px;
      background: rgba(255,255,255,0.025);
      border: 1px solid var(--border);
      border-radius: 11px;
    }
    .opt-inline { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
    .opt-inline select { width: auto; padding: 5px 8px; font-size: 12px; border-radius: 7px; }
    .opt-inline input[type="text"] { width: 130px; padding: 5px 8px; font-size: 12px; border-radius: 7px; }
    .chk-label { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--text); cursor: pointer; user-select: none; }

    /* Upload Progress Queue */
    .queue { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
    .q-item {
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 9px 11px;
    }
    .q-row { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 6px; gap: 8px; }
    .q-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .bar { height: 6px; background: rgba(255,255,255,0.08); border-radius: 999px; overflow: hidden; }
    .bar-fill { height: 100%; background: linear-gradient(90deg, var(--accent), var(--accent-2)); width: 0%; transition: width 0.12s; }

    /* File List */
    .list { display: flex; flex-direction: column; gap: 9px; }
    .file-row {
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 11px 13px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      transition: border-color 0.15s;
    }
    .file-row:hover { border-color: var(--border-strong); }
    .file-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
    .file-name { font-size: 13.5px; font-weight: 700; word-break: break-all; line-height: 1.35; }
    .file-meta { font-size: 11.5px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 8px; margin-top: 3px; }
    .code-pill {
      font-family: var(--mono);
      font-size: 12px;
      font-weight: 700;
      color: var(--green);
      background: rgba(52,211,153,0.12);
      border: 1px solid rgba(52,211,153,0.32);
      border-radius: 7px;
      padding: 2px 8px;
      cursor: pointer;
    }
    .file-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }

    /* Clipboard */
    .clip-form { display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px; }
    .clip-form textarea { min-height: 92px; resize: vertical; line-height: 1.5; }
    .clip-row-bar { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .clip-item {
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 11px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .clip-item.pinned { border-color: rgba(251,191,36,0.45); }
    .clip-text {
      font-size: 13px;
      line-height: 1.55;
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 180px;
      overflow-y: auto;
      background: rgba(0,0,0,0.22);
      border-radius: 8px;
      padding: 8px 10px;
      font-family: var(--font);
    }
    .clip-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 11px; color: var(--muted); }

    .empty { text-align: center; color: var(--muted); padding: 28px 10px; font-size: 13px; }

    .toast {
      position: fixed;
      bottom: 22px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(15, 23, 42, 0.96);
      border: 1px solid rgba(56,189,248,0.45);
      color: var(--text);
      padding: 10px 18px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 600;
      box-shadow: 0 12px 32px rgba(0,0,0,0.5);
      z-index: 999;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s;
    }
    .toast.show { opacity: 1; }

    @media (max-width: 900px) {
      .grid-main { grid-template-columns: 1fr; }
      .app-shell { padding: 12px 12px 32px; }
    }
  </style>
</head>
<body>
  <!-- Auth / Public Pickup View -->
  <div id="view-auth" class="center-wrap">
    <div class="auth-card">
      <div class="brand">
        <div class="brand-dot"></div>
        <div>
          <h1>Ruochu Drop</h1>
          <p>${safeDomain} · 私有跨设备中转站</p>
        </div>
      </div>

      <div class="seg-tabs">
        <button id="tab-login" class="seg-tab active" type="button">主密码登录</button>
        <button id="tab-pickup" class="seg-tab" type="button">6 位取件码提取</button>
      </div>

      <div id="panel-login">
        <div id="login-err" class="msg-err hidden"></div>
        <div class="field">
          <label for="inp-pwd">私有主密码</label>
          <input id="inp-pwd" type="password" placeholder="输入主密码进入中转站" autocomplete="current-password" />
        </div>
        <button id="btn-login" class="btn btn-primary btn-block" type="button">进入中转站</button>
      </div>

      <div id="panel-pickup" class="hidden">
        <div id="pickup-err" class="msg-err hidden"></div>
        <div class="field">
          <label for="inp-code">输入 6 位数字取件码（免登录）</label>
          <input id="inp-code" class="code-input" type="text" inputmode="numeric" maxlength="6" placeholder="000000" value="${safeCode}" />
        </div>
        <button id="btn-pickup" class="btn btn-primary btn-block" type="button">查询文件</button>

        <div id="pickup-result" class="pickup-card hidden">
          <div id="pk-name" class="pickup-name"></div>
          <div id="pk-meta" class="pickup-meta"></div>
          <div id="pk-note" style="font-size:12.5px;color:#cbd5e1;margin-bottom:10px;" class="hidden"></div>
          <a id="pk-dl" class="btn btn-primary btn-block" href="#">立即下载文件</a>
        </div>
      </div>
    </div>
  </div>

  <!-- Authenticated Main App -->
  <div id="view-app" class="app-shell hidden">
    <header class="topbar">
      <div class="brand">
        <div class="brand-dot"></div>
        <div>
          <h1>Ruochu Drop · 跨设备中转站</h1>
          <p>${safeDomain} · 单文件上限 <span id="lbl-max">${maxFileMb}</span> MB · 支持拖拽与 Ctrl+V 粘贴截图</p>
        </div>
      </div>
      <div class="topbar-right">
        <span class="stat-pill">文件 <strong id="stat-count">0</strong> · 已用 <strong id="stat-size">0 B</strong></span>
        <button id="btn-refresh" class="btn btn-ghost btn-sm" type="button">刷新</button>
        <button id="btn-logout" class="btn btn-danger btn-sm" type="button">退出</button>
      </div>
    </header>

    <main class="grid-main">
      <!-- Left: File Transfer -->
      <section class="card">
        <div class="card-head">
          <div>
            <div class="card-title">📁 跨设备文件中转</div>
            <div class="card-sub">手机/平板/电脑秒传，分片直存云端 D1</div>
          </div>
        </div>

        <div id="dropzone" class="dropzone">
          <div class="drop-title">点击选择文件，或拖拽到此处</div>
          <div class="drop-hint">支持多文件同时上传 · 电脑端可直接 Ctrl+V 粘贴截图</div>
          <input id="file-input" type="file" multiple class="hidden" />
        </div>

        <div class="upload-opts">
          <label class="opt-inline">
            有效期
            <select id="opt-ttl">
              <option value="1">1 小时</option>
              <option value="24" selected>24 小时</option>
              <option value="168">7 天</option>
              <option value="720">30 天</option>
              <option value="0">长期保留</option>
            </select>
          </label>
          <label class="opt-inline">
            设备名
            <input id="opt-device" type="text" placeholder="如 Mac / iPhone" />
          </label>
          <label class="chk-label">
            <input id="opt-share" type="checkbox" checked /> 生成 6 位取件码
          </label>
          <label class="chk-label">
            <input id="opt-burn" type="checkbox" /> 阅后即焚（取件码下载一次即毁）
          </label>
        </div>

        <div id="upload-queue" class="queue"></div>
        <div id="file-list" class="list">
          <div class="empty">暂无中转文件，拖一个文件上来试试吧</div>
        </div>
      </section>

      <!-- Right: Cross-Device Clipboard -->
      <section class="card">
        <div class="card-head">
          <div>
            <div class="card-title">📋 跨设备剪贴板</div>
            <div class="card-sub">文字 / 链接 / 验证码 / 命令随手贴，多端同步</div>
          </div>
        </div>

        <div class="clip-form">
          <textarea id="clip-input" placeholder="粘贴任意文字、网址、验证码或代码片段...（Ctrl+Enter 快速发送）"></textarea>
          <div class="clip-row-bar">
            <label class="opt-inline">
              保留
              <select id="clip-ttl">
                <option value="24">24 小时</option>
                <option value="168" selected>7 天</option>
                <option value="0">长期</option>
              </select>
            </label>
            <button id="btn-add-clip" class="btn btn-primary btn-sm" type="button">发送到剪贴板</button>
          </div>
        </div>

        <div id="clip-list" class="list">
          <div class="empty">剪贴板为空</div>
        </div>
      </section>
    </main>
  </div>

  <div id="toast" class="toast"></div>

  <script>
    const INITIAL_CODE = ${JSON.stringify(safeCode)};
    const $ = (id) => document.getElementById(id);
    const state = { maxFileMb: ${Number(maxFileMb) || 50}, chunkSize: 393216, files: [], clips: [] };

    function detectDevice() {
      const saved = localStorage.getItem('ruochu_drop_device');
      if (saved) return saved;
      const ua = navigator.userAgent;
      if (/iPhone/i.test(ua)) return 'iPhone';
      if (/iPad/i.test(ua)) return 'iPad';
      if (/Android/i.test(ua)) return 'Android';
      if (/Macintosh/i.test(ua)) return 'Mac';
      if (/Windows/i.test(ua)) return 'Windows';
      return 'Device';
    }

    function toast(msg) {
      const el = $('toast');
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(el._t);
      el._t = setTimeout(() => el.classList.remove('show'), 2200);
    }

    function fmtBytes(n) {
      if (!n || n < 1024) return (n || 0) + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      return (n / (1024 * 1024)).toFixed(2) + ' MB';
    }

    function fmtTime(ts) {
      if (!ts) return '长期有效';
      const d = new Date(ts);
      const pad = (x) => String(x).padStart(2, '0');
      return (d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    function fmtRemain(exp) {
      if (!exp) return '长期保留';
      const diff = exp - Date.now();
      if (diff <= 0) return '即将清理';
      const mins = Math.floor(diff / 60000);
      if (mins < 60) return mins + ' 分钟后过期';
      const hrs = Math.floor(mins / 60);
      if (hrs < 48) return hrs + ' 小时后过期';
      return Math.ceil(hrs / 24) + ' 天后过期';
    }

    function esc(s) {
      return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    async function api(path, opts = {}) {
      const headers = opts.headers ? { ...opts.headers } : {};
      if (opts.body && !(opts.body instanceof ArrayBuffer) && !(opts.body instanceof Uint8Array) && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(path, { credentials: 'same-origin', ...opts, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('请求失败 (' + res.status + ')'));
      return data;
    }

    function switchAuthTab(mode) {
      const isLogin = mode === 'login';
      $('tab-login').classList.toggle('active', isLogin);
      $('tab-pickup').classList.toggle('active', !isLogin);
      $('panel-login').classList.toggle('hidden', !isLogin);
      $('panel-pickup').classList.toggle('hidden', isLogin);
    }

    $('tab-login').onclick = () => switchAuthTab('login');
    $('tab-pickup').onclick = () => switchAuthTab('pickup');

    async function doLogin() {
      $('login-err').classList.add('hidden');
      const password = $('inp-pwd').value;
      if (!password) {
        $('login-err').textContent = '请输入主密码';
        return $('login-err').classList.remove('hidden');
      }
      $('btn-login').disabled = true;
      try {
        await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ password }) });
        $('inp-pwd').value = '';
        await enterApp();
      } catch (e) {
        $('login-err').textContent = e.message;
        $('login-err').classList.remove('hidden');
      } finally {
        $('btn-login').disabled = false;
      }
    }
    $('btn-login').onclick = doLogin;
    $('inp-pwd').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });

    async function queryPickupCode() {
      $('pickup-err').classList.add('hidden');
      $('pickup-result').classList.add('hidden');
      const code = $('inp-code').value.replace(/\D/g, '').slice(0, 6);
      $('inp-code').value = code;
      if (code.length !== 6) {
        $('pickup-err').textContent = '请输入完整的 6 位数字取件码';
        return $('pickup-err').classList.remove('hidden');
      }
      $('btn-pickup').disabled = true;
      try {
        const { file } = await api('/api/pickup/' + code);
        $('pk-name').textContent = file.filename;
        $('pk-meta').innerHTML =
          '<span>大小：' + fmtBytes(file.size) + '</span>' +
          '<span>' + fmtRemain(file.expiresAt) + '</span>' +
          (file.burnAfterRead ? '<span class="burn-badge">🔥 阅后即焚（下载后自动销毁）</span>' : '');
        if (file.note) {
          $('pk-note').textContent = '备注：' + file.note;
          $('pk-note').classList.remove('hidden');
        } else {
          $('pk-note').classList.add('hidden');
        }
        $('pk-dl').href = '/api/pickup/' + code + '/download';
        $('pk-dl').onclick = () => {
          if (file.burnAfterRead) {
            setTimeout(() => {
              $('pk-dl').textContent = '已开始下载（文件将在传输完成后销毁）';
            }, 300);
          }
        };
        $('pickup-result').classList.remove('hidden');
      } catch (e) {
        $('pickup-err').textContent = e.message;
        $('pickup-err').classList.remove('hidden');
      } finally {
        $('btn-pickup').disabled = false;
      }
    }
    $('btn-pickup').onclick = queryPickupCode;
    $('inp-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') queryPickupCode(); });

    async function enterApp() {
      $('view-auth').classList.add('hidden');
      $('view-app').classList.remove('hidden');
      $('opt-device').value = detectDevice();
      await refreshAll();
    }

    async function refreshAll() {
      await Promise.all([loadFiles(), loadClips()]);
    }

    async function loadFiles() {
      const data = await api('/api/files');
      state.files = data.files || [];
      state.maxFileMb = data.maxFileMb || state.maxFileMb;
      state.chunkSize = data.chunkSize || state.chunkSize;
      $('lbl-max').textContent = state.maxFileMb;
      $('stat-count').textContent = state.files.length;
      $('stat-size').textContent = fmtBytes(data.totalBytes || 0);
      renderFiles();
    }

    function renderFiles() {
      const list = $('file-list');
      if (!state.files.length) {
        list.innerHTML = '<div class="empty">暂无中转文件，拖拽或点击上方区域上传</div>';
        return;
      }
      list.innerHTML = state.files.map((f) => {
        const shareUrl = f.shareCode ? (location.origin + '/s/' + f.shareCode) : '';
        return '<div class="file-row">' +
          '<div class="file-top">' +
            '<div>' +
              '<div class="file-name">' + esc(f.filename) + '</div>' +
              '<div class="file-meta">' +
                '<span>' + fmtBytes(f.size) + '</span>' +
                (f.deviceLabel ? '<span>来自 ' + esc(f.deviceLabel) + '</span>' : '') +
                '<span>' + fmtRemain(f.expiresAt) + '</span>' +
                '<span>下载 ' + f.downloads + ' 次</span>' +
                (f.burnAfterRead ? '<span class="burn-badge">🔥 阅后即焚</span>' : '') +
              '</div>' +
            '</div>' +
            (f.shareCode ? '<span class="code-pill" data-copy-code="' + f.shareCode + '" title="点击复制 6 位取件码">取件码 ' + f.shareCode + '</span>' : '') +
          '</div>' +
          '<div class="file-actions">' +
            '<a class="btn btn-primary btn-sm" href="/api/files/' + encodeURIComponent(f.id) + '/download">下载</a>' +
            (f.shareCode
              ? '<button class="btn btn-ghost btn-sm" data-copy-link="' + esc(shareUrl) + '">复制提取链接</button>' +
                '<button class="btn btn-ghost btn-sm" data-toggle-share="' + f.id + '" data-enable="0">关闭取件码</button>'
              : '<button class="btn btn-ghost btn-sm" data-toggle-share="' + f.id + '" data-enable="1">生成取件码</button>') +
            '<button class="btn btn-ghost btn-sm" data-toggle-burn="' + f.id + '" data-burn="' + (f.burnAfterRead ? '0' : '1') + '">' + (f.burnAfterRead ? '取消即焚' : '设为即焚') + '</button>' +
            '<button class="btn btn-danger btn-sm" data-del-file="' + f.id + '">删除</button>' +
          '</div>' +
        '</div>';
      }).join('');

      list.querySelectorAll('[data-copy-code]').forEach((el) => {
        el.onclick = () => copyText(el.dataset.copyCode, '已复制取件码 ' + el.dataset.copyCode);
      });
      list.querySelectorAll('[data-copy-link]').forEach((el) => {
        el.onclick = () => copyText(el.dataset.copyLink, '已复制提取链接');
      });
      list.querySelectorAll('[data-toggle-share]').forEach((el) => {
        el.onclick = async () => {
          try {
            await api('/api/files/' + el.dataset.toggleShare, {
              method: 'PATCH',
              body: JSON.stringify({ enableShareCode: el.dataset.enable === '1' }),
            });
            await loadFiles();
            toast(el.dataset.enable === '1' ? '已生成 6 位取件码' : '已关闭外部取件码');
          } catch (e) { toast(e.message); }
        };
      });
      list.querySelectorAll('[data-toggle-burn]').forEach((el) => {
        el.onclick = async () => {
          try {
            await api('/api/files/' + el.dataset.toggleBurn, {
              method: 'PATCH',
              body: JSON.stringify({ burnAfterRead: el.dataset.burn === '1' }),
            });
            await loadFiles();
            toast(el.dataset.burn === '1' ? '已开启阅后即焚' : '已关闭阅后即焚');
          } catch (e) { toast(e.message); }
        };
      });
      list.querySelectorAll('[data-del-file]').forEach((el) => {
        el.onclick = async () => {
          if (!confirm('确定删除这个文件吗？')) return;
          try {
            await api('/api/files/' + el.dataset.delFile, { method: 'DELETE' });
            await loadFiles();
            toast('文件已删除');
          } catch (e) { toast(e.message); }
        };
      });
    }

    async function copyText(text, okMsg) {
      try {
        await navigator.clipboard.writeText(text);
        toast(okMsg || '已复制到剪贴板');
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        toast(okMsg || '已复制到剪贴板');
      }
    }

    async function uploadOneFile(file) {
      const maxBytes = state.maxFileMb * 1024 * 1024;
      if (file.size > maxBytes) {
        toast(file.name + ' 超过 ' + state.maxFileMb + ' MB 上限');
        return;
      }
      const deviceLabel = $('opt-device').value.trim();
      if (deviceLabel) localStorage.setItem('ruochu_drop_device', deviceLabel);

      const q = document.createElement('div');
      q.className = 'q-item';
      q.innerHTML =
        '<div class="q-row"><span class="q-name">' + esc(file.name) + '</span><span class="q-stat">初始化...</span></div>' +
        '<div class="bar"><div class="bar-fill"></div></div>';
      $('upload-queue').prepend(q);
      const statEl = q.querySelector('.q-stat');
      const fillEl = q.querySelector('.bar-fill');

      try {
        const init = await api('/api/files/init', {
          method: 'POST',
          body: JSON.stringify({
            filename: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            ttlHours: Number($('opt-ttl').value),
            deviceLabel,
            enableShareCode: $('opt-share').checked,
            burnAfterRead: $('opt-burn').checked,
          }),
        });

        const total = init.totalChunks;
        const cSize = init.chunkSize || state.chunkSize;
        const t0 = performance.now();

        if (total > 0) {
          let done = 0;
          const concurrency = 2;
          let nextIdx = 0;
          async function worker() {
            while (nextIdx < total) {
              const idx = nextIdx++;
              const start = idx * cSize;
              const end = Math.min(file.size, start + cSize);
              const buf = await file.slice(start, end).arrayBuffer();
              let attempt = 0;
              while (true) {
                try {
                  await api('/api/files/' + init.fileId + '/chunk/' + idx, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/octet-stream' },
                    body: buf,
                  });
                  break;
                } catch (err) {
                  if (++attempt >= 3) throw err;
                  await new Promise((r) => setTimeout(r, 400 * attempt));
                }
              }
              done++;
              const pct = Math.round((done / total) * 100);
              const secs = Math.max(0.1, (performance.now() - t0) / 1000);
              const speed = fmtBytes((done * cSize) / secs) + '/s';
              statEl.textContent = pct + '% · ' + speed;
              fillEl.style.width = pct + '%';
            }
          }
          await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
          await api('/api/files/' + init.fileId + '/complete', { method: 'POST' });
        }

        fillEl.style.width = '100%';
        statEl.textContent = init.shareCode ? ('完成 · 取件码 ' + init.shareCode) : '上传完成';
        await loadFiles();
        setTimeout(() => q.remove(), 2400);
      } catch (e) {
        statEl.textContent = '失败：' + e.message;
        statEl.style.color = '#f87171';
      }
    }

    async function handleFiles(fileList) {
      const arr = Array.from(fileList || []);
      for (const f of arr) {
        await uploadOneFile(f);
      }
    }

    // Drag-drop & click & Ctrl+V paste screenshot
    const dz = $('dropzone');
    dz.onclick = () => $('file-input').click();
    $('file-input').onchange = (e) => {
      handleFiles(e.target.files);
      e.target.value = '';
    };
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      handleFiles(e.dataTransfer.files);
    });
    window.addEventListener('paste', (e) => {
      if ($('view-app').classList.contains('hidden')) return;
      const items = e.clipboardData?.items || [];
      const files = [];
      for (const it of items) {
        if (it.kind === 'file') {
          const f = it.getAsFile();
          if (f) {
            const ext = (f.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
            const named = f.name && f.name !== 'image.png'
              ? f
              : new File([f], 'paste_' + Date.now() + '.' + ext, { type: f.type });
            files.push(named);
          }
        }
      }
      if (files.length) {
        e.preventDefault();
        toast('检测到粘贴文件，正在上传...');
        handleFiles(files);
      }
    });

    // Clipboard CRUD
    async function loadClips() {
      const data = await api('/api/clips');
      state.clips = data.clips || [];
      renderClips();
    }

    function renderClips() {
      const list = $('clip-list');
      if (!state.clips.length) {
        list.innerHTML = '<div class="empty">剪贴板为空，粘贴文字即可多端同步</div>';
        return;
      }
      list.innerHTML = state.clips.map((c) => (
        '<div class="clip-item ' + (c.pinned ? 'pinned' : '') + '">' +
          '<div class="clip-text">' + esc(c.content) + '</div>' +
          '<div class="clip-foot">' +
            '<span>' + (c.pinned ? '📌 已置顶 · ' : '') + (c.deviceLabel ? esc(c.deviceLabel) + ' · ' : '') + fmtTime(c.createdAt) + '</span>' +
            '<div style="display:flex;gap:6px;">' +
              '<button class="btn btn-primary btn-sm" data-copy-clip="' + c.id + '">复制</button>' +
              '<button class="btn btn-ghost btn-sm" data-pin-clip="' + c.id + '" data-pinned="' + (c.pinned ? '0' : '1') + '">' + (c.pinned ? '取消置顶' : '置顶') + '</button>' +
              '<button class="btn btn-danger btn-sm" data-del-clip="' + c.id + '">删除</button>' +
            '</div>' +
          '</div>' +
        '</div>'
      )).join('');

      list.querySelectorAll('[data-copy-clip]').forEach((el) => {
        el.onclick = () => {
          const item = state.clips.find((x) => x.id === el.dataset.copyClip);
          if (item) copyText(item.content, '已复制文字内容');
        };
      });
      list.querySelectorAll('[data-pin-clip]').forEach((el) => {
        el.onclick = async () => {
          await api('/api/clips/' + el.dataset.pinClip, {
            method: 'PATCH',
            body: JSON.stringify({ pinned: el.dataset.pinned === '1' }),
          });
          await loadClips();
        };
      });
      list.querySelectorAll('[data-del-clip]').forEach((el) => {
        el.onclick = async () => {
          await api('/api/clips/' + el.dataset.delClip, { method: 'DELETE' });
          await loadClips();
          toast('已删除');
        };
      });
    }

    async function addClip() {
      const content = $('clip-input').value.trim();
      if (!content) return toast('先输入要同步的文字');
      const deviceLabel = $('opt-device').value.trim();
      if (deviceLabel) localStorage.setItem('ruochu_drop_device', deviceLabel);
      $('btn-add-clip').disabled = true;
      try {
        await api('/api/clips', {
          method: 'POST',
          body: JSON.stringify({
            content,
            deviceLabel,
            ttlHours: Number($('clip-ttl').value),
          }),
        });
        $('clip-input').value = '';
        await loadClips();
        toast('已同步到跨设备剪贴板');
      } catch (e) {
        toast(e.message);
      } finally {
        $('btn-add-clip').disabled = false;
      }
    }
    $('btn-add-clip').onclick = addClip;
    $('clip-input').addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') addClip();
    });

    $('btn-refresh').onclick = async () => {
      await refreshAll();
      toast('已刷新');
    };
    $('btn-logout').onclick = async () => {
      await api('/api/auth/logout', { method: 'POST' });
      $('view-app').classList.add('hidden');
      $('view-auth').classList.remove('hidden');
      switchAuthTab('login');
      toast('已退出登录');
    };

    (async function init() {
      if (INITIAL_CODE) {
        switchAuthTab('pickup');
        $('inp-code').value = INITIAL_CODE;
        queryPickupCode();
        return;
      }
      try {
        const me = await api('/api/auth/me');
        state.maxFileMb = me.maxFileMb || state.maxFileMb;
        state.chunkSize = me.chunkSize || state.chunkSize;
        if (me.authenticated) {
          await enterApp();
        }
      } catch {
        // stay on auth screen
      }
    })();
  </script>
</body>
</html>`;
}
