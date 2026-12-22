/* ============================================================
   OTTER CLUB Launcher — renderer (index.html + styles.css)
   Electron 에서는 window.otterAPI(preload) 를 사용하고,
   브라우저에서 index.html 을 직접 열면 아래 MOCK API 로 미리보기 모드로 동작한다.
   ============================================================ */
(function () {
  'use strict';

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  const isElectron = typeof window.otterAPI !== 'undefined';

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtSize(bytes) {
    if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return bytes + ' B';
  }
  function initials(name) {
    const n = String(name || '?').replace(/[^A-Za-z0-9가-힣]/g, '');
    return (n.slice(0, 2) || '?').toUpperCase();
  }
  function supportsQuickPlayClient(mcVersion) {
    const m = /^(\d+)\.(\d+)/.exec(String(mcVersion || ''));
    if (!m) return String(mcVersion || '').startsWith('26');
    const major = Number(m[1]), minor = Number(m[2]);
    if (major >= 26) return true;
    return major === 1 && minor >= 20;
  }
  function requiredJavaMajor(mcVersion, override) {
    if (override) return Number(override);
    const m = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(mcVersion || ''));
    if (!m) return 21;
    const major = Number(m[1]), minor = Number(m[2]), patch = m[3] ? Number(m[3]) : 0;
    if (major >= 26) return 25;
    if (major === 1) {
      if (minor > 20) return 21;
      if (minor === 20) return patch >=5 ? 21 : 17;
      if (minor >= 17) return 17;
      return 8;
    }
    return 21;
  }

  // ---------- mock sample manifest (sample-modpack/manifest.json 와 동일) ----------
  const MOCK = {
    manifestUrl: 'https://raw.githubusercontent.com/YOUR_GITHUB_USERNAME/otter-club-mc-launcher/main/dist-modpack/manifest.json',
    resolvedBaseUrl: 'https://raw.githubusercontent.com/YOUR_GITHUB_USERNAME/otter-club-mc-launcher/main/dist-modpack/files',
    manifest: {
      schemaVersion: 1,
      name: 'OTTER CLUB 코블몬',
      id: 'otter-club-cobblemon',
      version: '1.0.0',
      updatedAt: '2026-12-22T12:00:00.000Z',
      minecraft: { version: '1.21.1', loader: 'fabric', loaderVersion: '0.16.10' },
      server: { host: 'mc.otterclub.kr', port: 25565, name: 'OTTER CLUB 시참 서버', description: '🦦 수달과 함께하는 시참 서버 — 매일 밤 10시 오픈!' },
      files: {
        baseUrl: 'files',
        items: [
          { path: 'mods/architectury-13.0.6-fabric.jar', sha256: '95a4696e599fa8343b9f9fa14c54d2db2f413013abb1b8f7aa54cc144b0358bc', size: 612880, category: 'mod' },
          { path: 'mods/cloth-config-15.0.140-fabric.jar', sha256: '6e5c8f8cd08a85d24b6f66735be50ffc483873e16a1932fbcaebc6926020a6c2', size: 1342280, category: 'mod' },
          { path: 'mods/cobblemon-fabric-1.6.1+1.21.1.jar', sha256: '71e5575681f8355a30da7e3ccea8d09f04211b52f48a100b7f17cf50f2c58cd7', size: 42311890, category: 'mod' },
          { path: 'mods/fabric-api-0.115.0+1.21.1.jar', sha256: 'f6087e6fdceb469b5425f8cf63f7c24b62dfe6cadbed912dc2b6dc1a21067571', size: 2150344, category: 'mod' },
          { path: 'mods/iris-fabric-1.8.0+mc1.21.1.jar', sha256: '8d4793bbdc7bd95cae8205516c004523980f5836473b2f559f17f938dd55fde2', size: 2050432, category: 'mod' },
          { path: 'mods/jade-15.9.3+fabric.jar', sha256: 'bcab3302715ffa823d99848340459287283203f046b7bd97915104fddef87d8f', size: 718442, category: 'mod' },
          { path: 'mods/lithium-fabric-0.14.3+mc1.21.1.jar', sha256: 'fb8f9cd0838c474d6c4e909c070dd51ffa2eba650d1ff8ee133738e7ef9aff4d', size: 661211, category: 'mod' },
          { path: 'mods/sodium-fabric-0.6.5+mc1.21.1.jar', sha256: '2f2a7fa5f8859a499b22eefd769b5cd9bfbafac598fd0d34813d36aba7b2116a', size: 1952400, category: 'mod' },
          { path: 'config/cobblemon/main.json', sha256: '7c5de1af5b43077ccf0c46f238193429e51ddb311f48d2d15f2dc826e70a3ef9', size: 18422, category: 'config' },
          { path: 'config/otterclub-server.toml', sha256: 'c0185cfc86d9037307b07c3ea4ede3256c801ce91d133c73736ef826bde50cf1', size: 3120, category: 'config' },
          { path: 'resourcepacks/otterclub-pack.zip', sha256: 'eab494a1b9030fa1d9d1f60a27872c678da065f38302c722cee02597bfe82300', size: 8422110, category: 'resourcepack' },
          { path: 'shaderpacks/ComplementaryReimagined_r5.3.zip', sha256: 'dbd07d46615e99d7f17707b4c046646549ecf6b73b713c4a6d1dfc58611d180c', size: 9430112, category: 'shaderpack' }
        ]
      },
      managedDirs: ['mods', 'config', 'resourcepacks', 'shaderpacks'],
      delete: [],
      news: [
        { id: 'open-2026-12-23', title: '🎉 OTTER CLUB 코블몬 시참 오픈!', body: '런처에서 게임 시작 버튼 한 번만 누르면 서버로 자동 접속됩니다. 매일 밤 10시 함께해요!', date: '2026-12-22', tag: '공지', pinned: true },
        { id: 'mods-1-0-0', title: '모드팩 v1.0.0 업데이트', body: '코블몬 1.6.1 + Sodium / Iris 최적화 모드 적용 · 구버전 모드는 실행 시 자동 삭제됩니다.', date: '2026-12-21', tag: '업데이트', pinned: false },
        { id: 'event-xmas', title: '🎄 크리스마스 이벤트 안내', body: '12/24~12/26 접속하면 한정 스타팅 포켓몬을 드려요. 자세한 내용은 디스코드 공지를 확인하세요.', date: '2026-12-20', tag: '이벤트', pinned: false }
      ],
      notice: '서버 주소나 모드가 바뀌면 런처를 다시 실행해 주세요. 변경된 파일만 자동으로 받고, 구버전 파일은 자동 삭제됩니다.'
    }
  };

  // ---------- mock API (브라우저 미리보기 전용) ----------
  function createMockApi() {
    const listeners = {};
    const on = (ch) => (cb) => {
      (listeners[ch] = listeners[ch] || []).push(cb);
      return () => {};
    };
    const emit = (ch, payload) => (listeners[ch] || []).forEach((cb) => cb(payload));
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const mockConfig = {
      appName: 'OTTER CLUB',
      windowTitle: 'OTTER CLUB Launcher',
      theme: { primary: '#8b5cf6', accent: '#22d3ee', pink: '#f472b6', background: '#0a0612' },
      manifestUrl: MOCK.manifestUrl,
      azureClientId: 'YOUR_AZURE_APPLICATION_CLIENT_ID',
      allowOfflineTest: true,
      autoUpdate: true,
      defaultRamMb: 4096,
      minRamMb: 2048,
      maxRamMb: 16384,
      discordUrl: ''
    };
    let session = { username: 'OtterFan_KR', uuid: '8f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f', userType: 'msa', offline: false };
    let offlineMode = false;
    let ramMb = 4;
    const mockJava = { path: 'C:\\Program Files\\Eclipse Adoptium\\jdk-21.0.5+11\\bin\\java.exe', version: '21.0.5', major: 21, vendor: 'Adoptium Temurin', source: 'scan' };
    const mockLogs = [
      '[21:04:02] [런처] OTTER CLUB Launcher v1.0.0 시작',
      '[21:04:02] [동기화] 매니페스트 확인: OTTER CLUB 코블몬 v1.0.0 (12개 파일)',
      '[21:04:03] [동기화] 다운로드 1개 · 최신 10개 · 구버전 삭제 1개 (mods/cobblemon-fabric-1.5.2+1.21.1.jar)',
      '[21:04:04] [Java] 사용: C:\\Program Files\\Eclipse Adoptium\\jdk-21.0.5+11\\bin\\java.exe (21.0.5)',
      '[21:04:04] [설치] Fabric 0.16.10 (MC 1.21.1) 프로필 확인',
      '[21:04:06] [설치] 라이브러리 62개 준비 완료',
      '[21:04:08] [런처] 실행 명령: javaw.exe -Xms512M -Xmx4096M -Djava.library.path=... net.fabricmc.loader.impl.launch.knot.KnotClient --username OtterFan_KR --quickPlayMultiplayer mc.otterclub.kr:25565',
      '[21:04:11] [게임] [Render thread/INFO]: Setting user: OtterFan_KR',
      '[21:04:12] [게임] [Render thread/INFO]: [Fabric] Loading 8 mods',
      '[21:04:14] [게임] [Render thread/INFO]: Connecting to mc.otterclub.kr:25565',
      '[21:04:16] [게임] [Render thread/INFO]: Joined server OTTER CLUB 시참 서버 (12/30)'
    ];
    return {
      __mock: true, __emit: emit,
      getInfo: async () => ({ version: '1.0.0', isPackaged: false, platform: 'win32', arch: 'x64', config: mockConfig, hasClientId: true, userDataPath: 'C:\\Users\\Otter\\AppData\\Roaming\\otter-club-launcher', logs: mockLogs, settings: { ramMb, offlineMode, offlineName: 'TestPlayer' } }),
      getConfig: async () => mockConfig,
      fetchManifest: async () => ({ manifest: MOCK.manifest, manifestUrl: MOCK.manifestUrl, resolvedBaseUrl: MOCK.resolvedBaseUrl, summary: null }),
      ping: async () => ({ online: true, host: 'mc.otterclub.kr', port: 25565, latencyMs: 23, versionName: 'Fabric 1.21.1', protocol: 767, playersOnline: 12, playersMax: 30, motd: '🦦 수달과 함께하는 시참 서버 — 매일 밤 10시 오픈!', playerSample: ['OtterFan_KR', 'Sudal_Lover', 'CobbleKing'] }),
      auth: {
        status: async () => ({ session: session, hasClientId: true, allowOfflineTest: true, offlineMode, offlineName: 'TestPlayer' }),
        start: async () => {
          await sleep(150);
          emit('auth:device-code', { userCode: 'K7Q9-XM2P', verificationUri: 'https://www.microsoft.com/link', expiresIn: 900, interval: 5 });
          await sleep(4000);
          session = { username: 'OtterFan_KR', uuid: '8f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f', userType: 'msa', offline: false };
          offlineMode = false;
          return { session };
        },
        offline: async (username) => {
          offlineMode = true;
          session = { username: username, uuid: 'b50ad385-829d-3141-a216-7e7d7539ba7f', userType: 'offline', offline: true };
          emit('auth:changed', { session });
          return { session };
        },
        logout: async () => { session = null; offlineMode = false; emit('auth:changed', { session: null }); return { ok: true }; },
        onDeviceCode: on('auth:device-code'),
        onChanged: on('auth:changed')
      },
      java: {
        detect: async () => ({ requiredMajor: 21, installations: [mockJava], selected: mockJava }),
        download: async () => ({ path: mockJava.path, major: 21 }),
        openAdoptium: async () => ({ ok: true })
      },
      sync: {
        start: async () => {
          const steps = ['mods/cobblemon-fabric-1.6.1+1.21.1.jar', 'config/cobblemon/main.json', 'shaderpacks/ComplementaryReimagined_r5.3.zip'];
          for (let i = 0; i < steps.length; i++) {
            emit('sync:progress', { phase: 'download', path: steps[i], index: i + 1, total: steps.length, bytesDone: (i + 1) * 1000, bytesTotal: 3000 });
            await sleep(350);
          }
          emit('sync:progress', { phase: 'done', index: 3, total: 3, message: '완료: 다운로드 0 · 최신 12 · 삭제 0 · 실패 0' });
          return { downloaded: [], skipped: MOCK.manifest.files.items.map((f) => f.path), deleted: [], failed: [], bytesDownloaded: 0, totalBytes: 0, verifyAll: true };
        },
        onProgress: on('sync:progress')
      },
      game: {
        launch: async () => {
          emit('sync:progress', { phase: 'verify', message: '모드팩 파일 검사 중…' });
          await sleep(300);
          emit('game:log', { line: '[런처] 게임 실행 준비를 시작합니다.' });
          await sleep(200);
          emit('game:log', { line: '[동기화] 다운로드 0 · 최신 12 · 삭제 0 · 실패 0' });
          await sleep(200);
          emit('game:log', { line: '[Java] 사용: C:\\Program Files\\Eclipse Adoptium\\jdk-21.0.5+11\\bin\\java.exe (21.0.5)' });
          await sleep(250);
          emit('game:log', { line: '[런처] 실행 명령: javaw.exe -Xms512M -Xmx4096M ... --quickPlayMultiplayer mc.otterclub.kr:25565' });
          await sleep(300);
          emit('game:log', { line: '[게임] [Render thread/INFO]: Connecting to mc.otterclub.kr:25565' });
          return { ok: true, command: 'javaw.exe ... --quickPlayMultiplayer mc.otterclub.kr:25565', usesQuickPlay: true, pid: 4242 };
        },
        openFolder: async () => ({ ok: true }),
        onLog: on('game:log'),
        onExit: on('game:exit')
      },
      updater: {
        check: async () => ({ ok: false, message: '개발 모드(PREVIEW)에서는 자동 업데이트를 확인하지 않습니다.' }),
        onStatus: on('updater:status')
      },
      settings: {
        save: async (patch) => { if (patch.ramMb) ramMb = patch.ramMb; return { ok: true, settings: { ramMb, offlineMode, offlineName: 'TestPlayer' } }; }
      },
      window: { minimize: async () => {}, maximize: async () => {}, close: async () => {} }
    };
  }

  const api = isElectron ? window.otterAPI : createMockApi();

  // ---------- state ----------
  const state = {
    info: null,
    manifest: null,
    manifestUrl: '',
    session: null,
    authStatus: null,
    ping: null,
    java: null,
    settings: { ramMb: 4, offlineMode: false, offlineName: 'TestPlayer' },
    modFilter: 'all',
    modQuery: '',
    busy: false,
    logs: []
  };

  // ---------- toast ----------
  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // ---------- theme ----------
  function applyTheme(theme) {
    if (!theme) return;
    const r = document.documentElement.style;
    if (theme.primary) { r.setProperty('--primary', theme.primary); }
    if (theme.accent) { r.setProperty('--accent', theme.accent); }
    if (theme.pink) { r.setProperty('--pink', theme.pink); }
    if (theme.background) { r.setProperty('--bg', theme.background); }
  }

  // ---------- render: manifest ----------
  function renderManifest() {
    const m = state.manifest;
    if (!m) return;
    const mc = m.minecraft;
    const items = m.files.items;
    const counts = { mod: 0, config: 0, resourcepack: 0, shaderpack: 0, other: 0 };
    let totalBytes = 0;
    for (const f of items) {
      const cat = f.category || 'other';
      counts[cat] = (counts[cat] || 0) + 1;
      totalBytes += f.size;
    }
    const loaderLabel = mc.loader === 'vanilla' ? 'VANILLA' : mc.loader.toUpperCase();
    $('badgeLoader').textContent = `${loaderLabel} ${mc.version}`;
    $('badgeJava').textContent = `Java ${requiredJavaMajor(mc.version, mc.javaVersion)}`;
    $('badgeMods').textContent = `모드 ${counts.mod}개`;
    $('badgePacks').textContent = `리소스팩 ${counts.resourcepack} · 셰이더 ${counts.shaderpack}`;
    $('heroServerName').textContent = (m.server && m.server.name) || m.name;
    const host = m.server ? `${m.server.host}:${m.server.port || 25565}` : '서버 미설정';
    $('heroHost').textContent = host;
    $('sideServerHost').textContent = m.server ? m.server.host : '-';
    $('noticeText').textContent = m.notice || '공지사항이 없습니다.';
    $('settingsPackVersion').textContent = `v${m.version || '1.0.0'} · ${loaderLabel} ${mc.version}`;
    $('packTotal').textContent = `총 ${items.length}개 · ${fmtSize(totalBytes)}`;
    const hostPort = m.server ? `${m.server.host}:${m.server.port || 25565}` : 'host:port';
    $('launchModeCode').textContent = supportsQuickPlayClient(mc.version)
      ? `--quickPlayMultiplayer ${hostPort}`
      : `--server ${m.server ? m.server.host : 'host'} --port ${m.server ? (m.server.port || 25565) : 25565}`;

    // news
    const news = (m.news || []).slice(0, 3);
    $('newsList').innerHTML = news.length
      ? news.map((n) => `
        <div class="news-item ${n.pinned ? 'pinned' : ''}">
          <div class="news-top">
            <span class="news-tag ${n.pinned ? 'pin' : ''}">${escapeHtml(n.pinned ? '📌 ' + (n.tag || '공지') : (n.tag || '공지'))}</span>
            <span class="news-date">${escapeHtml(n.date || '')}</span>
          </div>
          <p class="news-title">${escapeHtml(n.title)}</p>
          ${n.body ? `<p class="news-body">${escapeHtml(n.body)}</p>` : ''}
        </div>`).join('')
      : '<div class="news-item"><p class="news-body">등록된 공지가 없습니다.</p></div>';
    $('newsUpdated').textContent = m.updatedAt ? `업데이트 ${String(m.updatedAt).slice(0, 10)}` : '업데이트 확인됨';

    // category bars
    const cats = [
      { key: 'mod', label: '모드', color: 'linear-gradient(90deg,#7c3aed,#a855f7)' },
      { key: 'config', label: '설정', color: 'linear-gradient(90deg,#0891b2,#22d3ee)' },
      { key: 'resourcepack', label: '리소스팩', color: 'linear-gradient(90deg,#059669,#34d399)' },
      { key: 'shaderpack', label: '셰이더', color: 'linear-gradient(90deg,#d97706,#fbbf24)' }
    ];
    const maxCount = Math.max(1, ...cats.map((c) => counts[c.key] || 0));
    $('catBars').innerHTML = cats.map((c) => `
      <div class="cat-bar">
        <div class="cat-bar-top"><span>${c.label}</span><span>${counts[c.key]}개</span></div>
        <div class="cat-bar-track"><div class="cat-bar-fill" style="width:${Math.max(6, Math.round(((counts[c.key] || 0) / maxCount) * 100))}%; background:${c.color}"></div></div>
      </div>`).join('');

    $('modsCountBadge').textContent = `${items.length}개`;
    renderMods();
    renderJava();
  }

  function renderMods() {
    const m = state.manifest;
    if (!m) return;
    const list = $('modsList');
    const q = state.modQuery.trim().toLowerCase();
    const items = m.files.items.filter((f) => {
      const cat = f.category || 'other';
      if (state.modFilter !== 'all' && cat !== state.modFilter) return false;
      if (q && !f.path.toLowerCase().includes(q)) return false;
      return true;
    });
    if (!items.length) {
      list.innerHTML = '<div class="mod-row"><div class="mod-meta"><div class="mod-name">검색 결과가 없습니다.</div><div class="mod-path">다른 검색어나 필터를 사용해 보세요.</div></div></div>';
      return;
    }
    list.innerHTML = items.map((f) => {
      const name = f.path.split('/').pop();
      const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '.';
      const cat = f.category || 'other';
      const catLabel = { mod: 'MOD', config: 'CFG', resourcepack: 'RP', shaderpack: 'SHD', other: 'ETC' }[cat] || 'ETC';
      return `
        <div class="mod-row">
          <span class="mod-cat ${cat}">${catLabel}</span>
          <div class="mod-meta">
            <div class="mod-name" title="${escapeHtml(name)}">${escapeHtml(name)}</div>
            <div class="mod-path">${escapeHtml(dir)}/</div>
          </div>
          <span class="mod-size">${fmtSize(f.size)}</span>
          <span class="mod-hash" title="${escapeHtml(f.sha256)}">${escapeHtml(f.sha256.slice(0, 8))}…</span>
        </div>`;
    }).join('');
  }

  // ---------- render: ping ----------
  function renderPing() {
    const p = state.ping;
    const dot = $('serverDot');
    const pill = $('serverPill');
    const sideDot = $('sideServerDot');
    const pillText = $('serverPillText');
    const sideTitle = $('sideServerState');
    if (!p) return;
    if (p.online) {
      dot.className = 'status-dot online'; sideDot.className = 'status-dot online';
      pill.classList.remove('offline');
      pillText.textContent = `온라인 · ${p.playersOnline}/${p.playersMax}명 · ${p.latencyMs}ms`;
      sideTitle.textContent = `온라인 · ${p.playersOnline}/${p.playersMax}`;
      $('heroPlayers').textContent = `👥 ${p.playersOnline} / ${p.playersMax}`;
      if (p.motd) $('heroMotd').textContent = p.motd;
    } else {
      dot.className = 'status-dot offline'; sideDot.className = 'status-dot offline';
      pill.classList.add('offline');
      pillText.textContent = `오프라인 · ${p.error || '응답 없음'}`;
      sideTitle.textContent = '오프라인';
      $('heroPlayers').textContent = '👥 접속 불가';
    }
  }

  // ---------- render: account ----------
  function renderAccount() {
    const s = state.session;
    const st = state.authStatus || {};
    const name = s ? s.username : '로그인 필요';
    const type = s ? (s.offline ? '오프라인 테스트 (개발용)' : 'Microsoft 정품 계정') : '계정을 연결해 주세요';
    $('sideAccountName').textContent = name;
    $('sideAccountType').textContent = type;
    $('sideAvatar').textContent = initials(s ? s.username : '?');
    $('sideAvatar').className = 'avatar' + (s && s.offline ? ' offline' : '');
    $('acctAvatar').textContent = initials(s ? s.username : '?');
    $('acctAvatar').className = 'avatar lg' + (s && s.offline ? ' offline' : '');
    $('acctName').textContent = name;
    $('acctUuid').textContent = s ? `UUID ${s.uuid}` : 'Microsoft 계정으로 로그인하거나 오프라인 테스트를 켜세요';
    $('acctModeTag').textContent = s ? (s.offline ? '오프라인 테스트' : 'Microsoft 정품') : '미로그인';
    $('acctModeTag').className = 'tag ' + (s ? (s.offline ? 'warn' : 'ok') : 'off');
    $('homeGreeting').textContent = s ? `안녕하세요, ${s.username}님! 👋` : '안녕하세요! 👋';
    $('offlineToggle').checked = Boolean(s && s.offline) || Boolean(st.offlineMode);
    $('offlineName').value = st.offlineName || (s && s.offline ? s.username : 'TestPlayer');
    $('btnMsLogin').textContent = s && !s.offline ? 'Microsoft 계정 변경' : 'Microsoft 로그인';
  }

  // ---------- render: java ----------
  function renderJava() {
    const j = state.java;
    const m = state.manifest;
    const required = j ? j.requiredMajor : (m ? requiredJavaMajor(m.minecraft.version, m.minecraft.javaVersion) : 21);
    const selected = j && j.selected;
    $('javaRequired').textContent = `Java ${required}`;
    if (m) $('badgeJava').textContent = `Java ${required}`;
    if (selected) {
      const exact = selected.major === required;
      $('javaTag').textContent = exact ? `Java ${selected.major} 감지됨` : `Java ${required} 필요 (현재 ${selected.major})`;
      $('javaTag').className = 'tag ' + (exact ? 'ok' : 'warn');
      $('javaPath').textContent = selected.path;
      $('javaVendor').textContent = `${selected.vendor || 'Java'} ${selected.version}`;
    } else {
      $('javaTag').textContent = `Java ${required} 필요`;
      $('javaTag').className = 'tag warn';
      $('javaPath').textContent = '감지된 Java 없음 — 자동 다운로드 또는 Adoptium 설치';
      $('javaVendor').textContent = '-';
    }
  }

  // ---------- render: settings ----------
  function renderSettings() {
    const v = state.settings.ramMb || 4;
    $('ramSlider').value = String(v);
    $('ramValue').textContent = `${v} GB`;
    $('ramHint').textContent = v >= 8 ? '넉넉해요! 셰이더 + 코블몬도 부드럽게 돌아갑니다.' : '권장: 4~8 GB · 셰이더를 쓰면 8 GB 이상을 추천해요.';
  }

  // ---------- logs ----------
  function classifyLog(line) {
    if (/\[오류\]|실패|error|Exception/i.test(line)) return 'err';
    if (/\[경고\]|경고/.test(line)) return 'warn';
    if (/실행 명령/.test(line)) return 'cmd';
    if (/완료|다운로드|준비|Joined|Setting user/.test(line)) return 'ok';
    return 'info';
  }
  function addLogLine(line) {
    const text = String(line || '');
    if (!text) return;
    state.logs.push(text);
    if (state.logs.length > 2000) state.logs.shift();
    const body = $('logsBody');
    if (!body) return;
    const m = /^(\[[^\]]+\])\s*([\s\S]*)$/.exec(text);
    const div = document.createElement('div');
    div.className = 'log-line ' + classifyLog(text);
    div.innerHTML = (m ? `<span class="ts">${escapeHtml(m[1])}</span> ` : '') + escapeHtml(m ? m[2] : text);
    body.appendChild(div);
    body.scrollTop = body.scrollHeight;
  }
  function renderLogsAll() {
    const body = $('logsBody');
    if (!body) return;
    body.innerHTML = '';
    const saved = state.logs.slice();
    state.logs = [];
    saved.forEach(addLogLine);
  }

  // ---------- progress ----------
  function showProgress(show) {
    $('progressWrap').classList.toggle('show', Boolean(show));
  }
  function setProgress(ev) {
    showProgress(true);
    let pct = 0;
    if (ev.total && typeof ev.index === 'number') pct = Math.round((ev.index / ev.total) * 100);
    else if (ev.phase === 'done') pct = 100;
    else if (typeof ev.bytesTotal === 'number' && ev.bytesTotal > 0) pct = Math.min(99, Math.round((ev.bytesDone / ev.bytesTotal) * 100));
    $('progressFill').style.width = pct + '%';
    $('progressPct').textContent = pct + '%';
    let label = ev.message || '';
    if (!label) {
      if (ev.phase === 'download') label = `다운로드 중: ${ev.path || ''}`;
      else if (ev.phase === 'verify') label = ev.path ? `검사 중: ${ev.path}` : '모드팩 확인 중…';
      else if (ev.phase === 'delete') label = ev.message || `구버전 파일 삭제: ${ev.path || ''}`;
      else if (ev.phase === 'start') label = '모드팩 확인 중…';
    }
    $('progressLabel').textContent = label || '준비 중…';
  }
  function resetProgress(hide) {
    if (hide) showProgress(false);
    $('progressFill').style.width = '0%';
    $('progressPct').textContent = '0%';
  }
  function setPlayState(kind, text) {
    const dot = $('playState').querySelector('.state-dot');
    dot.className = 'state-dot ' + (kind || 'ok');
    $('playStateText').textContent = text;
  }

  // ---------- auto completion on manifest change (폴더 없이도 UI 로 동작) ----------
  function handleManifestChanged() {
    // 이벤트로 매니페스트 변경을 보내주지는 않으므로 새로고침 시 사용
  }

  // ---------- actions ----------
  async function refreshPing() {
    const dot = $('serverDot');
    dot.className = 'status-dot checking';
    $('sideServerDot').className = 'status-dot checking';
    $('serverPillText').textContent = '서버 확인 중…';
    try {
      state.ping = await api.ping();
    } catch (err) {
      state.ping = { online: false, error: err && err.message ? err.message : String(err) };
    }
    renderPing();
  }

  async function refreshManifest() {
    try {
      const res = await api.fetchManifest();
      state.manifest = res.manifest;
      state.manifestUrl = res.manifestUrl;
      renderManifest();
      return res;
    } catch (err) {
      toast('매니페스트를 불러오지 못했어요: ' + (err && err.message ? err.message : String(err)));
      return null;
    }
  }

  async function refreshAuth() {
    try {
      state.authStatus = await api.auth.status();
      state.session = state.authStatus.session;
      renderAccount();
    } catch (err) { /* ignore */ }
  }

  async function refreshJava() {
    try {
      state.java = await api.java.detect();
    } catch (err) {
      state.java = null;
    }
    renderJava();
  }

  async function onPlay() {
    if (state.busy) return;
    state.busy = true;
    const btn = $('btnPlay');
    btn.disabled = true;
    $('playMainText').textContent = '실행 준비 중…';
    $('playSubText').textContent = '모드팩 확인 · Java · 로더 준비';
    setPlayState('warn', '파일 검사 및 업데이트 중…');
    showProgress(true);
    $('progressFill').style.width = '4%';
    $('progressLabel').textContent = '모드팩 확인 중…';
    try {
      const res = await api.game.launch();
      if (res && res.ok) {
        setPlayState('ok', res.usesQuickPlay ? '서버 자동 접속으로 실행 중…' : '서버 접속 인자로 실행 중…');
        $('playMainText').textContent = '게임 실행 중';
        $('playSubText').textContent = '마인크래프트 창을 확인해 주세요';
        showProgress(false);
        resetProgress();
        toast('마인크래프트를 실행했습니다. 잠시만 기다려 주세요!');
      } else {
        const code = res && res.code;
        const msg = (res && res.message) || '게임 실행에 실패했습니다.';
        setPlayState('err', msg);
        $('playMainText').textContent = '게임 시작';
        $('playSubText').textContent = '클릭 한 번으로 서버 자동 접속';
        showProgress(false); resetProgress();
        toast(msg);
        if (code === 'LOGIN_REQUIRED') switchView('settings');
        if (code === 'JAVA_REQUIRED') switchView('settings');
        if (code === 'SYNC_FAILED' || code === 'LAUNCH_FAILED') switchView('logs');
      }
    } catch (err) {
      setPlayState('err', '실행 중 오류');
      $('playMainText').textContent = '게임 시작';
      $('playSubText').textContent = '클릭 한 번으로 서버 자동 접속';
      showProgress(false); resetProgress();
      toast(err && err.message ? err.message : String(err));
    } finally {
      state.busy = false;
      btn.disabled = false;
    }
  }

  async function onVerify() {
    if (state.busy) return;
    state.busy = true;
    setPlayState('warn', '모든 파일 해시 재검사 중…');
    showProgress(true);
    try {
      const res = await api.sync.start({ verifyAll: true });
      setProgress({ phase: 'done', index: 1, total: 1, message: '무결성 재검사 완료' });
      setPlayState('ok', '무결성 검사 통과 · 최신 상태');
      toast(`검사 완료: 최신 ${res.skipped.length} · 다운로드 ${res.downloaded.length} · 삭제 ${res.deleted.length} · 실패 ${res.failed.length}`);
      setTimeout(() => resetProgress(true), 1800);
    } catch (err) {
      setPlayState('err', '무결성 검사 실패');
      toast('무결성 검사 실패: ' + (err && err.message ? err.message : String(err)));
      resetProgress(true);
    } finally {
      state.busy = false;
    }
  }

  function switchView(view) {
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
    if (view === 'logs') {
      const body = $('logsBody');
      if (body) body.scrollTop = body.scrollHeight;
    }
  }

  function openModal() { $('modalBackdrop').classList.add('show'); }
  function closeModal() { $('modalBackdrop').classList.remove('show'); }

  async function onMsLogin() {
    const st = state.authStatus || {};
    if (!st.hasClientId) {
      toast('config/launcher.config.json 에 Azure Client ID(azureClientId)를 먼저 넣어 주세요.');
      return;
    }
    $('deviceCode').textContent = '········';
    $('deviceWaitText').textContent = 'Microsoft 로그인 코드를 요청하는 중…';
    openModal();
    try {
      await api.auth.start();
      closeModal();
      await refreshAuth();
      toast('Microsoft 계정으로 로그인했습니다.');
    } catch (err) {
      closeModal();
      toast(err && err.message ? err.message : String(err));
    }
  }

  async function onOfflineToggle() {
    if ($('offlineToggle').checked) {
      const name = ($('offlineName').value || 'TestPlayer').trim();
      try {
        const res = await api.auth.offline(name);
        state.session = res.session;
        state.authStatus = Object.assign({}, state.authStatus, { offlineMode: true, offlineName: name, session: res.session });
        renderAccount();
        toast(`오프라인 테스트 계정(${name})으로 전환했습니다. (개발/테스트용)`);
      } catch (err) {
        $('offlineToggle').checked = false;
        toast(err && err.message ? err.message : String(err));
      }
    } else {
      await api.auth.logout();
      state.session = null;
      state.authStatus = Object.assign({}, state.authStatus, { offlineMode: false, session: null });
      renderAccount();
      toast('로그아웃했습니다.');
    }
  }

  // ---------- events ----------
  function bindEvents() {
    document.querySelectorAll('[data-view]').forEach((el) => {
      el.addEventListener('click', () => switchView(el.dataset.view));
    });
    $('btnLogsShortcut').addEventListener('click', () => switchView('logs'));
    $('btnPlay').addEventListener('click', onPlay);
    $('btnVerify').addEventListener('click', onVerify);
    $('btnRefresh').addEventListener('click', refreshPing);
    $('btnOpenFolder').addEventListener('click', async () => {
      try { await api.game.openFolder(); toast('게임 폴더를 열었습니다.'); } catch (e) { toast('폴더를 열지 못했습니다.'); }
    });
    $('btnUpdate').addEventListener('click', async () => {
      $('updateSub').textContent = '확인 중…';
      try {
        const res = await api.updater.check();
        $('updateSub').textContent = res.ok ? '업데이트 확인 요청됨' : (res.message || '확인 불가');
        toast(res.ok ? '업데이트를 확인합니다.' : (res.message || '업데이트를 확인할 수 없습니다.'));
      } catch (e) {
        $('updateSub').textContent = '확인 실패';
      }
    });
    $('hostChip').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('heroHost').textContent);
        toast('서버 주소를 복사했습니다: ' + $('heroHost').textContent);
      } catch (e) {
        toast('서버 주소: ' + $('heroHost').textContent);
      }
    });
    $('btnCopyLogs').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(state.logs.join('\n')); toast('로그를 복사했습니다.'); }
      catch (e) { toast('로그 복사 권한이 없습니다.'); }
    });
    $('btnClearLogs').addEventListener('click', () => {
      state.logs = [];
      $('logsBody').innerHTML = '';
    });

    // search / filter
    $('modSearch').addEventListener('input', (e) => { state.modQuery = e.target.value; renderMods(); });
    $('filterPills').addEventListener('click', (e) => {
      const btn = e.target.closest('.fp');
      if (!btn) return;
      state.modFilter = btn.dataset.cat;
      document.querySelectorAll('.fp').forEach((b) => b.classList.toggle('on', b === btn));
      renderMods();
    });

    // ram slider
    $('ramSlider').addEventListener('input', (e) => {
      state.settings.ramMb = Number(e.target.value);
      renderSettings();
    });
    $('ramSlider').addEventListener('change', async () => {
      try { await api.settings.save({ ramMb: state.settings.ramMb }); } catch (e) { /* ignore */ }
    });

    // account
    $('btnMsLogin').addEventListener('click', onMsLogin);
    $('btnLogout').addEventListener('click', async () => {
      await api.auth.logout();
      state.session = null;
      state.authStatus = Object.assign({}, state.authStatus, { offlineMode: false, session: null });
      renderAccount();
      toast('로그아웃했습니다.');
    });
    $('offlineToggle').addEventListener('change', onOfflineToggle);
    $('btnOfflineApply').addEventListener('click', async () => {
      const name = ($('offlineName').value || '').trim();
      try {
        const res = await api.auth.offline(name);
        state.session = res.session;
        state.authStatus = Object.assign({}, state.authStatus, { offlineMode: true, offlineName: name, session: res.session });
        renderAccount();
        toast(`오프라인 테스트 계정(${res.session.username})으로 전환했습니다.`);
      } catch (err) { toast(err && err.message ? err.message : String(err)); }
    });

    // java
    $('btnJavaDownload').addEventListener('click', async () => {
      const btn = $('btnJavaDownload');
      btn.disabled = true; btn.textContent = '다운로드 중…';
      try {
        const res = await api.java.download();
        toast(`Java ${res.major} 다운로드 완료: ${res.path}`);
        await refreshJava();
      } catch (err) { toast('Java 다운로드 실패: ' + (err && err.message ? err.message : String(err))); }
      btn.disabled = false; btn.textContent = '⬇ Java 자동 다운로드';
    });
    $('btnAdoptium').addEventListener('click', async () => { try { await api.java.openAdoptium(); } catch (e) {} });
    $('btnJavaRescan').addEventListener('click', async () => { await refreshJava(); toast('Java 설치를 다시 감지했습니다.'); });

    // modal
    $('btnCopyCode').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('deviceCode').textContent); toast('코드를 복사했습니다.'); } catch (e) { toast('코드를 직접 선택해 복사해 주세요.'); }
    });
    $('btnCancelLogin').addEventListener('click', closeModal);
    $('btnOpenFolder').addEventListener('click', (e) => e.stopPropagation());

    // window controls
    $('btnMin').addEventListener('click', () => api.window.minimize());
    $('btnMax').addEventListener('click', () => api.window.maximize());
    $('btnClose').addEventListener('click', () => api.window.close());
  }

  function subscribeEvents() {
    api.sync.onProgress((ev) => { setProgress(ev); });
    api.game.onLog((info) => { addLogLine(info.line); });
    api.game.onExit((info) => {
      state.busy = false;
      $('btnPlay').disabled = false;
      setPlayState(info.code === 0 ? 'ok' : 'warn', info.code === 0 ? '게임이 정상 종료되었습니다' : `게임 종료 (코드 ${info.code})`);
      $('playMainText').textContent = '게임 시작';
      $('playSubText').textContent = '클릭 한 번으로 서버 자동 접속';
      toast(info.code === 0 ? '게임이 종료되었습니다.' : `게임이 종료되었습니다 (코드 ${info.code})`);
    });
    api.auth.onDeviceCode((info) => {
      $('deviceCode').textContent = info.userCode;
      $('deviceLink').textContent = info.verificationUri + ' 열기';
      $('deviceLink').href = info.verificationUri;
      $('deviceWaitText').textContent = '로그인 완료를 기다리는 중… (창을 닫지 마세요)';
    });
    api.auth.onChanged((info) => {
      state.session = info.session;
      renderAccount();
    });
    api.updater.onStatus((info) => {
      const map = { checking: '확인 중…', available: `새 버전 발견 (v${info.detail || ''})`, 'not-available': '최신 버전', downloading: `다운로드 중 ${info.detail || ''}`, downloaded: '업데이트 준비 완료 (재시작 시 적용)', error: '업데이트 오류' };
      $('updateSub').textContent = map[info.status] || info.status;
      if (info.status === 'available' || info.status === 'downloaded') toast(`런처 업데이트: ${map[info.status]}`);
    });
    if (api.settings && api.settings.onProgress) { /* reserved */ }
  }

  // ---------- init ----------
  async function init() {
    state.info = await api.getInfo();
    const info = state.info;
    applyTheme(info.config && info.config.theme);
    $('appVersion').textContent = 'v' + (info.version || '1.0.0');
    $('envBadge').textContent = isElectron ? (info.isPackaged ? 'APP' : 'DEV') : 'PREVIEW';
    $('tbTitle').textContent = ((info.config && info.config.windowTitle) || 'OTTER CLUB Launcher').toUpperCase();
    $('brandName').textContent = (info.config && info.config.appName) || 'OTTER CLUB';
    document.title = (info.config && info.config.windowTitle) || 'OTTER CLUB Launcher';
    if (info.settings) state.settings = Object.assign(state.settings, info.settings);
    renderSettings();

    bindEvents();
    subscribeEvents();
    (info.logs || []).forEach(addLogLine);
    if (!isElectron) {
      // 미리보기 모드에서 로그 화면도 바로 채워지도록
      renderLogsAll();
    }

    await refreshManifest();
    await refreshAuth();
    await refreshJava();
    renderSettings();
    await refreshPing();
    setPlayState('ok', '최신 파일 확인됨 · 바로 접속 가능');
  }

  init().catch((err) => {
    console.error(err);
    toast('런처 초기화 오류: ' + (err && err.message ? err.message : String(err)));
  });
})();
