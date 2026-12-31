(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const icon = (name, cls = '') => `<svg${cls ? ` class="${cls}"` : ''} aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const normalize = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase('zh-CN');
  const sleepFrame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
  const META_KEY = 'shiji.metadata.v1';
  const PREF_KEY = 'shiji.preferences.v1';
  const SOURCE_KEY = 'shiji.lastSource.v1';
  const SIDECAR_NAME = '.shiji-library.json';

  const KINDS = {
    image: { label: '图片', icon: 'image' },
    video: { label: '视频', icon: 'film' },
    audio: { label: '音频', icon: 'music' }
  };
  const VIEW_LABELS = { all: '全部文件', recent: '最近修改', favorite: '我的收藏', image: '图片', video: '视频', audio: '音频' };
  const EXTENSIONS = {
    image: 'jpg jpeg png gif webp bmp svg avif heic heif tif tiff ico',
    video: 'mp4 mov m4v mkv avi webm wmv flv mpg mpeg 3gp',
    audio: 'mp3 wav flac aac ogg m4a wma opus'
  };
  const KIND_BY_EXT = Object.fromEntries(Object.entries(EXTENSIONS).flatMap(([kind, list]) => list.split(' ').map(ext => [ext, kind])));
  const SUPPORTED_KINDS = new Set(['image', 'video', 'audio']);
  const DEFAULT_PAGE_SIZE = 24;
  const MAX_PAGE_SIZE = 100;
  const SCAN_BATCH_SIZE = 32;
  const CREDIT_FIELDS = {
    creditAuthor: { label: '作者 / 创作者', shortLabel: '作者', iconName: 'edit', placeholder: '输入作者、笔名或昵称，可连续添加', max: 12 },
    creditCharacter: { label: '角色', shortLabel: '角色', iconName: 'star', placeholder: '输入角色名、别名或昵称，可连续添加', max: 12 },
    creditWork: { label: '作品 / 系列', shortLabel: '作品', iconName: 'file', placeholder: '输入作品名、简称或系列别名，可连续添加', max: 12 }
  };
  const CREDIT_KEYS = Object.keys(CREDIT_FIELDS);
  const DRIVE_TYPE_LABELS = { Fixed: '本地磁盘', Removable: '可移动磁盘', Network: '网络驱动器', CDRom: '光盘驱动器', Ram: '内存盘' };
  const MIME = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff', ico: 'image/x-icon',
    mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', mpg: 'video/mpeg', mpeg: 'video/mpeg', '3gp': 'video/3gpp',
    mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', aac: 'audio/aac', ogg: 'audio/ogg', m4a: 'audio/mp4', opus: 'audio/ogg', wma: 'audio/x-ms-wma',
    pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', xml: 'application/xml', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', ts: 'text/plain', yaml: 'text/plain', yml: 'text/plain', log: 'text/plain', svg: 'image/svg+xml'
  };

  const state = {
    records: [], directories: new Set(), sourceName: '', sourceType: null,
    view: 'all', tagFilter: null, creditFilter: null, query: '', sort: 'modified-desc', mode: 'grid',
    activeId: null, showAllTags: false, searchingTerms: [],
    recordMap: new Map(), urlCache: new Map(), page: 0, totalResults: 0, directoryCount: 0,
    minFileSizeValue: 1024, minFileSizeUnit: 'KB', pageSize: DEFAULT_PAGE_SIZE, backendMode: false, backendConfig: null, canWriteSidecar: false, sidecarEntries: new Map(), sidecarTimer: null, sidecarWriting: false, sidecarDirty: false,
    detailTagsExpanded: false, previewZoom: 1, legacySidecarEntries: new Map(), folderPickerPath: '', folderPickerParent: null,
    meta: loadJson(META_KEY, {}), prefs: loadJson(PREF_KEY, {}), savedHandle: null, savedName: '', busy: false, noteTimer: null
  };

  const els = {
    backendGate: $('#backendGate'), backendGateTitle: $('#backendGateTitle'), backendGateText: $('#backendGateText'), backendRetryBtn: $('#backendRetryBtn'), backendCopyCommand: $('#backendCopyCommand'),
    app: $('#app'), sidebar: $('#sidebar'), sidebarClose: $('#sidebarClose'), mobileScrim: $('#mobileScrim'), menuButton: $('#menuButton'),
    searchBox: $('.search-box'), searchInput: $('#searchInput'), searchClear: $('#searchClear'), sourcePill: $('#sourcePill'), sourcePillText: $('#sourcePillText'),
    addDirectoryBtn: $('#addDirectoryBtn'), rescanBtn: $('#rescanBtn'), heroAddBtn: $('#heroAddBtn'), demoBtn: $('#demoBtn'), fallbackInput: $('#fallbackInput'),
    reconnectBanner: $('#reconnectBanner'), reconnectTitle: $('#reconnectTitle'), reconnectBtn: $('#reconnectBtn'),
    onboarding: $('#onboarding'), dropCard: $('#dropCard'), libraryView: $('#libraryView'), viewTitle: $('#viewTitle'), viewMeta: $('#viewMeta'), libraryEyebrow: $('#libraryEyebrow'),
    sortSelect: $('#sortSelect'), filterBar: $('#filterBar'), resultsGrid: $('#resultsGrid'), pagination: $('#pagination'), emptyState: $('#emptyState'), emptyTitle: $('#emptyTitle'), emptyText: $('#emptyText'), emptyResetBtn: $('#emptyResetBtn'), libraryFooter: $('#libraryFooter'),
    viewToggle: $('.view-toggle'), sidebarTags: $('#sidebarTags'), manageTagsBtn: $('#manageTagsBtn'), minSizeInput: $('#minSizeInput'), sizeUnit: $('#sizeUnit'), sizeSettingHelp: $('#sizeSettingHelp'), sidecarStatus: $('#sidecarStatus'), sidecarStatusText: $('#sidecarStatusText'), enableSidecarBtn: $('#enableSidecarBtn'),
    detailPage: $('#detailPage'), detailDrawer: $('#detailDrawer'), detailClose: $('#detailClose'), detailBrand: $('#detailBrand'), backToLibraryBtn: $('#backToLibraryBtn'), detailNavSource: $('#detailNavSource'), detailNavName: $('#detailNavName'), detailKind: $('#detailKind'), detailPreview: $('#detailPreview'), detailTitle: $('#detailTitle'), detailFavorite: $('#detailFavorite'), detailPath: $('#detailPath'), detailPathText: $('#detailPathText'), demoNotice: $('#demoNotice'),
    detailTags: $('#detailTags'), tagInput: $('#tagInput'), addTagBtn: $('#addTagBtn'), noteInput: $('#noteInput'), noteStatus: $('#noteStatus'), creditFields: $('#creditFields'), creditAuthor: $('#creditAuthor'), creditCharacter: $('#creditCharacter'), creditWork: $('#creditWork'), creditSaveStatus: $('#creditSaveStatus'), recommendations: $('#recommendations'), recommendEmpty: $('#recommendEmpty'), recommendationHint: $('#recommendationHint'), metaType: $('#metaType'), metaSize: $('#metaSize'), metaDate: $('#metaDate'), metaDir: $('#metaDir'), metaMediaId: $('#metaMediaId'), openFileBtn: $('#openFileBtn'), downloadFileBtn: $('#downloadFileBtn'),
    tagDialog: $('#tagDialog'), tagDialogClose: $('#tagDialogClose'), tagDialogDone: $('#tagDialogDone'), tagManagerList: $('#tagManagerList'), tagManagerSummary: $('#tagManagerSummary'),
    folderDialog: $('#folderDialog'), folderDialogClose: $('#folderDialogClose'), folderDialogCancel: $('#folderDialogCancel'), folderDialogSelect: $('#folderDialogSelect'), folderDialogUp: $('#folderDialogUp'), folderDialogPath: $('#folderDialogPath'), folderDialogList: $('#folderDialogList'), folderDialogError: $('#folderDialogError'),
    scanLayer: $('#scanLayer'), scanMessage: $('#scanMessage'), scanBar: $('#scanBar'), scanCount: $('#scanCount'), scanPath: $('#scanPath'), toastRegion: $('#toastRegion')
  };

  function loadJson(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function savePrefs() {
    try { localStorage.setItem(PREF_KEY, JSON.stringify({ mode: state.mode, sort: state.sort, showAllTags: state.showAllTags, pageSize: state.pageSize })); } catch { /* 只保存界面偏好；媒体与配置由本机程序管理 */ }
  }
  function cleanCreditValue(raw) {
    return String(raw ?? '').trim().replace(/^#+/, '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').slice(0, 60);
  }
  function normalizeCreditList(raw) {
    const source = Array.isArray(raw) ? raw : (raw === null || raw === undefined || raw === '' ? [] : [raw]);
    const output = [];
    for (const item of source) {
      const value = cleanCreditValue(item);
      if (value && !output.some(existing => normalize(existing) === normalize(value))) output.push(value);
    }
    return output;
  }
  function creditValues(record, field) { return normalizeCreditList(record?.[field]); }
  function sizeUnitMultiplier(unit) { return unit === 'GB' ? 1024 ** 3 : unit === 'MB' ? 1024 ** 2 : 1024; }
  function minFileSizeBytes() { return Math.max(0, Number(state.minFileSizeValue) || 0) * sizeUnitMultiplier(state.minFileSizeUnit); }
  function sizeThresholdLabel() { return `${state.minFileSizeValue.toLocaleString('zh-CN', { maximumFractionDigits: 3 })} ${state.minFileSizeUnit}`; }
  function relativeRecordKey(record) { const index = record.path.indexOf('/'); return index >= 0 ? record.path.slice(index + 1) : record.name; }
  function updateSidecarUI() {
    if (!els.sidecarStatus) return;
    let tone = 'local', text = '等待连接本机程序';
    if (state.sourceType === 'demo') text = '示例标签仅保留在当前演示会话';
    else if (state.backendMode && state.sourceType === 'backend') { tone = 'shared'; text = '由本机程序维护 ID 标签索引'; }
    els.sidecarStatus.dataset.tone = tone; els.sidecarStatusText.textContent = text; els.enableSidecarBtn.hidden = true;
  }
  async function requestSidecarWritePermission(interactive = true) {
    const handle = state.savedHandle; if (!handle || typeof handle.queryPermission !== 'function') return false;
    try {
      let permission = await handle.queryPermission({ mode: 'readwrite' });
      if (permission === 'prompt' && interactive) permission = await handle.requestPermission({ mode: 'readwrite' });
      state.canWriteSidecar = permission === 'granted';
    } catch { state.canWriteSidecar = false; }
    updateSidecarUI(); return state.canWriteSidecar;
  }
  async function loadSidecarManifest(handle) {
    state.sidecarEntries = new Map(); state.legacySidecarEntries = new Map(); state.sidecarWriteError = false;
    try {
      const entryHandle = await handle.getFileHandle(SIDECAR_NAME, { create: false });
      const file = await entryHandle.getFile(); if (file.size > 10 * 1024 * 1024) return;
      const parsed = JSON.parse(await file.text()); if (!parsed || parsed.app !== 'shiji-local-library' || ![1, 2].includes(parsed.version) || !parsed.files || typeof parsed.files !== 'object') return;
      const target = parsed.version === 1 ? state.legacySidecarEntries : state.sidecarEntries;
      for (const [key, raw] of Object.entries(parsed.files)) {
        if (!raw || typeof raw !== 'object') continue;
        const tags = Array.isArray(raw.tags) ? [...new Set(raw.tags.map(cleanTag).filter(Boolean))].slice(0, 50) : [];
        target.set(key, { tags, favorite: !!raw.favorite, note: String(raw.note || '').slice(0, 500), creditAuthor: normalizeCreditList(raw.creditAuthor), creditCharacter: normalizeCreditList(raw.creditCharacter), creditWork: normalizeCreditList(raw.creditWork), updatedAt: Number(raw.updatedAt) || 0 });
      }
    } catch { /* 文件夹中没有伴随索引，或该格式由旧版本写入时忽略即可 */ }
    updateSidecarUI();
  }
  async function flushSidecar() {
    if (state.sidecarWriting || !state.sidecarDirty) return;
    const handle = state.savedHandle; if (!handle || state.sourceType !== 'handle') return;
    if (!state.canWriteSidecar && !(await requestSidecarWritePermission(false))) { state.sidecarWriteError = true; updateSidecarUI(); return; }
    state.sidecarWriting = true; state.sidecarDirty = false; updateSidecarUI();
    try {
      const manifest = { version: 2, app: 'shiji-local-library', idAlgorithm: 'content-sample-sha256-v1', updatedAt: new Date().toISOString(), files: Object.fromEntries(state.sidecarEntries) };
      const entryHandle = await handle.getFileHandle(SIDECAR_NAME, { create: true });
      const writable = await entryHandle.createWritable();
      await writable.write(`${JSON.stringify(manifest, null, 2)}\n`); await writable.close();
      state.sidecarWriteError = false;
    } catch (error) { state.sidecarWriteError = true; state.canWriteSidecar = false; console.warn('无法写入文件夹标签索引', error); }
    finally { state.sidecarWriting = false; updateSidecarUI(); if (state.sidecarDirty) setTimeout(flushSidecar, 0); }
  }
  function queueSidecarWrite(record) {
    if (!record || record.isDemo || state.sourceType !== 'handle' || !state.savedHandle) return;
    if (!record.mediaId) return;
    state.sidecarEntries.set(record.mediaId, { tags: [...record.tags], favorite: !!record.favorite, note: record.note || '', creditAuthor: creditValues(record, 'creditAuthor'), creditCharacter: creditValues(record, 'creditCharacter'), creditWork: creditValues(record, 'creditWork'), updatedAt: Date.now() });
    state.sidecarDirty = true; state.sidecarWriteError = false; clearTimeout(state.sidecarTimer); state.sidecarTimer = setTimeout(flushSidecar, 140);
  }
  function migrateMetadataToMediaIds() {
    if (state.sourceType !== 'handle') return;
    let changed = false;
    for (const record of state.records) {
      if (!record.hasSavedMeta || record.metaOrigin === 'sidecar-id' || !record.mediaId) continue;
      state.sidecarEntries.set(record.mediaId, { tags: [...record.tags], favorite: !!record.favorite, note: record.note || '', creditAuthor: creditValues(record, 'creditAuthor'), creditCharacter: creditValues(record, 'creditCharacter'), creditWork: creditValues(record, 'creditWork'), updatedAt: Date.now() }); changed = true;
    }
    if (changed) { state.sidecarDirty = true; state.sidecarWriteError = false; clearTimeout(state.sidecarTimer); state.sidecarTimer = setTimeout(flushSidecar, 180); }
  }
  function persistRecord(record) {
    if (!record || record.isDemo) return;
    if (!record.isBackend) { toast('请通过「启动拾集.cmd」载入本机程序后再保存', 'error'); return; }
    const payload = { id: record.id, tags: [...record.tags], favorite: !!record.favorite, note: record.note || '', creditAuthor: creditValues(record, 'creditAuthor'), creditCharacter: creditValues(record, 'creditCharacter'), creditWork: creditValues(record, 'creditWork') };
    state.backendSaveQueue = (state.backendSaveQueue || Promise.resolve()).catch(() => {}).then(async () => { const result = await apiRequest('/api/metadata', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }); if (!result.ok) throw new Error(result.error || 'metadata save failed'); }).catch(error => { console.error(error); toast('本机程序保存标签索引失败，请重新运行启动脚本', 'error'); });
  }
  function toast(message, tone = 'info') {
    const node = document.createElement('div');
    node.className = `toast ${tone}`;
    node.innerHTML = `${icon(tone === 'error' ? 'info' : tone === 'success' ? 'check' : 'sparkle')}<span>${escapeHtml(message)}</span>`;
    els.toastRegion.appendChild(node);
    setTimeout(() => { node.classList.add('is-leaving'); setTimeout(() => node.remove(), 240); }, 2600);
  }

  /* ---------- Local handle persistence ---------- */
  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB unavailable'));
      const request = indexedDB.open('shiji-local-library', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('kv');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function dbSetSource(handle, name) {
    try {
      const db = await openDatabase();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ handle, name }, 'source'); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
      });
      try { localStorage.setItem(SOURCE_KEY, name); } catch { /* ignore */ }
    } catch { /* 浏览器不支持持久化句柄时，每次重新选择目录即可 */ }
  }
  async function dbGetSource() {
    try {
      const db = await openDatabase();
      return await new Promise((resolve, reject) => { const request = db.transaction('kv').objectStore('kv').get('source'); request.onsuccess = () => resolve(request.result || null); request.onerror = () => reject(request.error); });
    } catch { return null; }
  }

  /* ---------- Metadata and classification ---------- */
  function classify(ext) { return KIND_BY_EXT[ext] || 'other'; }
  function directoryFor(rootName, relativePath) {
    const parts = relativePath.split('/'); parts.pop();
    return parts.length ? `${rootName}/${parts.join('/')}` : rootName;
  }
  function addParentDirectories(target, rootName, relativePath) {
    const parts = relativePath.split('/'); parts.pop();
    let current = rootName; target.add(current);
    for (const part of parts) { current += `/${part}`; target.add(current); }
  }
  function applySavedMeta(record) {
    const shared = state.sidecarEntries.get(record.mediaId);
    const legacy = state.legacySidecarEntries.get(relativeRecordKey(record));
    const idMeta = state.meta[record.mediaId]; const pathMeta = state.meta[record.id];
    const old = shared || legacy || idMeta || pathMeta;
    if (old) {
      record.tags = Array.isArray(old.tags) ? [...old.tags] : [KINDS[record.kind].label];
      record.favorite = !!old.favorite; record.note = old.note || ''; record.creditAuthor = normalizeCreditList(old.creditAuthor); record.creditCharacter = normalizeCreditList(old.creditCharacter); record.creditWork = normalizeCreditList(old.creditWork); record.addedAt = old.addedAt || Date.now(); record.hasSavedMeta = true;
      record.metaOrigin = shared ? 'sidecar-id' : legacy ? 'sidecar-path' : idMeta ? 'local-id' : 'local-path';
      if (!idMeta && pathMeta) { state.meta[record.mediaId] = { ...pathMeta }; record.localMetaNeedsWrite = true; }
    } else {
      record.tags = [KINDS[record.kind].label]; record.favorite = false; record.note = ''; record.creditAuthor = []; record.creditCharacter = []; record.creditWork = []; record.addedAt = Date.now();
    }
    return record;
  }
  function isSupportedFileName(name) {
    const cleanName = String(name || '').split('/').pop();
    const dot = cleanName.lastIndexOf('.');
    return dot > 0 && KIND_BY_EXT[cleanName.slice(dot + 1).toLowerCase()] !== undefined;
  }
  async function computeMediaId(file) {
    const FULL_HASH_LIMIT = 512 * 1024, SAMPLE_SIZE = 64 * 1024;
    try {
      const chunks = file.size <= FULL_HASH_LIMIT ? [file] : [file.slice(0, SAMPLE_SIZE), file.slice(Math.max(0, Math.floor(file.size / 2) - SAMPLE_SIZE / 2), Math.floor(file.size / 2) - SAMPLE_SIZE / 2 + SAMPLE_SIZE), file.slice(Math.max(0, file.size - SAMPLE_SIZE))];
      const prefix = new TextEncoder().encode(`shiji-media-v1:${file.size}:`);
      const digest = await crypto.subtle.digest('SHA-256', await new Blob([prefix, ...chunks]).arrayBuffer());
      const hex = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      return `mid_${hex.slice(0, 48)}`;
    } catch {
      // 极旧浏览器没有 SubtleCrypto 时，仅用可用属性构造降级 ID；现代 Chromium 始终使用内容指纹。
      let hash = 2166136261; for (const char of `${file.size}:${file.lastModified}:${file.type}`) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
      return `fallback_${file.size.toString(16)}_${(hash >>> 0).toString(16).padStart(8, '0')}`;
    }
  }
  async function buildRecord(file, relativePath, rootName) {
    const cleanRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const name = cleanRel.split('/').pop() || file.name;
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    const kind = classify(ext);
    const path = `${rootName}/${cleanRel}`;
    const mediaId = await computeMediaId(file);
    const record = {
      id: path, mediaId, name, path, ext, kind, size: file.size || 0, modified: file.lastModified || Date.now(), directory: directoryFor(rootName, cleanRel),
      isDemo: false
    };
    return applySavedMeta(record);
  }

  /* ---------- Scanning sources ---------- */
  function beginScan(message = '正在读取文件夹…') {
    state.busy = true; els.scanLayer.hidden = false; els.scanMessage.textContent = message; els.scanBar.style.width = '8%'; els.scanCount.textContent = '已发现 0 个媒体文件'; els.scanPath.textContent = '';
  }
  function updateScan(count, path, ratio = null) {
    els.scanCount.textContent = `已发现 ${count.toLocaleString('zh-CN')} 个媒体文件`;
    els.scanPath.textContent = path || '';
    els.scanBar.style.width = `${ratio ?? Math.min(88, 10 + Math.sqrt(count) * 5)}%`;
  }
  function endScan() { state.busy = false; els.scanLayer.hidden = true; }
  function clearPreviewCache() {
    for (const item of state.urlCache.values()) if (!item.remote) URL.revokeObjectURL(item.url);
    state.urlCache.clear();
  }
  async function scanDirectoryHandle(root) {
    beginScan();
    const records = [], directories = new Set([root.name]);
    clearPreviewCache();
    let batch = [], directoryCount = 1, problemCount = 0, ignoredSmall = 0, batchCount = 0, seenEntries = 0, lastPath = '';
    async function flushBatch() {
      if (!batch.length) return;
      const current = batch; batch = [];
      const built = await Promise.all(current.map(async item => {
        try {
          const file = await item.handle.getFile();
          if (file.size < minFileSizeBytes()) { ignoredSmall++; return null; }
          const record = await buildRecord(file, item.relativePath, root.name);
          record._handle = item.handle;
          return record;
        } catch (error) { problemCount++; return null; }
      }));
      for (const record of built) if (record) { records.push(record); lastPath = record.path; }
      batchCount++;
      updateScan(records.length, lastPath);
      // 每处理约 128 个媒体文件才让出一次主线程，减少进度刷新与调度开销。
      if (batchCount % 4 === 0) await sleepFrame();
    }
    async function walk(directory, relativeDirectory = '') {
      try {
        for await (const entry of directory.values()) {
          const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
          seenEntries++;
          // 即使目录里大多是其他格式，也定期让出主线程以保持进度反馈可响应。
          if (seenEntries % 512 === 0) { updateScan(records.length, relativePath); await sleepFrame(); }
          if (entry.kind === 'directory') {
            directoryCount++;
            await walk(entry, relativePath);
          } else if (entry.kind === 'file') {
            // 在调用 getFile 前先按名称过滤，文档、压缩包等不会进入读取与索引流程。
            if (!isSupportedFileName(entry.name)) continue;
            batch.push({ handle: entry, relativePath });
            if (batch.length >= SCAN_BATCH_SIZE) await flushBatch();
          }
        }
      } catch (error) { console.warn('无法读取目录：', directory.name, error); }
    }
    try { await walk(root); await flushBatch(); } finally { els.scanBar.style.width = '100%'; }
    return { records, directories, directoryCount, problemCount, ignoredSmall, sourceName: root.name, sourceType: 'handle' };
  }

  async function scanHandle(rootName, entries) {
    const records = [], directories = new Set([rootName]); clearPreviewCache();
    let processed = 0, problemCount = 0, ignoredSmall = 0;
    const mediaEntries = entries.filter(item => isSupportedFileName(item.relativePath));
    const supportedEntries = mediaEntries.filter(item => item.file.size >= minFileSizeBytes());
    ignoredSmall = mediaEntries.length - supportedEntries.length;
    for (let index = 0; index < supportedEntries.length; index += SCAN_BATCH_SIZE) {
      const slice = supportedEntries.slice(index, index + SCAN_BATCH_SIZE);
      const built = await Promise.all(slice.map(async item => {
        try {
          const record = await buildRecord(item.file, item.relativePath, rootName);
          record._file = item.file; addParentDirectories(directories, rootName, item.relativePath); return record;
        } catch { problemCount++; return null; }
      }));
      for (const record of built) if (record) records.push(record);
      processed += slice.length; updateScan(processed, slice[slice.length - 1]?.relativePath || '', Math.min(88, 10 + (processed / Math.max(supportedEntries.length, 1)) * 78)); await sleepFrame();
    }
    return { records, directories, directoryCount: directories.size, problemCount, ignoredSmall, sourceName: rootName, sourceType: 'files' };
  }

  async function loadDirectoryHandle(handle, persist = true) {
    if (state.busy) return;
    try {
      let permission = await handle.queryPermission({ mode: 'read' });
      if (permission !== 'granted') permission = await handle.requestPermission({ mode: 'read' });
      if (permission !== 'granted') { toast('需要读取权限才能整理这个文件夹', 'error'); return; }
      state.savedHandle = handle; state.savedName = handle.name;
      let writePermission = 'denied';
      try {
        writePermission = await handle.queryPermission({ mode: 'readwrite' });
        if (writePermission === 'prompt' && persist) writePermission = await handle.requestPermission({ mode: 'readwrite' });
      } catch { writePermission = 'denied'; }
      state.canWriteSidecar = writePermission === 'granted';
      await loadSidecarManifest(handle);
      const result = await scanDirectoryHandle(handle);
      if (persist) await dbSetSource(handle, handle.name);
      commitLibrary(result);
      const scanNotices = []; if (result.ignoredSmall) scanNotices.push(`已忽略 ${result.ignoredSmall} 个小于 ${sizeThresholdLabel()} 的媒体文件`); if (result.problemCount) scanNotices.push(`${result.problemCount} 个媒体文件无法读取`); if (scanNotices.length) toast(scanNotices.join('；'));
    } catch (error) {
      if (error?.name !== 'AbortError') { console.error(error); toast('读取目录失败，请重新选择文件夹', 'error'); }
    } finally { endScan(); }
  }

  async function chooseDirectory() {
    if (state.busy) return;
    if ('showDirectoryPicker' in window) {
      try {
        const handle = await window.showDirectoryPicker({ id: 'shiji-library', mode: 'readwrite' });
        await loadDirectoryHandle(handle, true);
      } catch (error) {
        if (error?.name !== 'AbortError') { console.warn('目录选择器不可用，切换到兼容方式', error); els.fallbackInput.click(); }
      }
    } else els.fallbackInput.click();
  }

  async function handleFallbackFiles(fileList) {
    if (state.busy || !fileList?.length) return;
    const files = [...fileList]; const entries = []; let rootName = '';
    for (const file of files) {
      const webkitPath = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
      const parts = webkitPath.split('/');
      if (!rootName) rootName = parts.length > 1 ? parts[0] : '已选文件';
      const relativePath = parts.length > 1 ? parts.slice(1).join('/') : parts[0];
      if (isSupportedFileName(relativePath)) entries.push({ file, relativePath });
    }
    beginScan(`正在整理「${rootName}」…`);
    try { const result = await scanHandle(rootName, entries); commitLibrary(result); const notices = []; if (result.ignoredSmall) notices.push(`已忽略 ${result.ignoredSmall} 个小于 ${sizeThresholdLabel()} 的媒体文件`); if (result.problemCount) notices.push(`${result.problemCount} 个媒体文件无法读取`); if (notices.length) toast(notices.join('；')); }
    catch (error) { console.error(error); toast('整理文件时出现错误', 'error'); }
    finally { endScan(); els.fallbackInput.value = ''; }
  }

  function readEntryFile(entry) { return new Promise((resolve, reject) => entry.file(resolve, reject)); }
  function readDirectoryEntries(reader) {
    return new Promise((resolve, reject) => reader.readEntries(resolve, reject)).then(batch => batch);
  }
  async function collectDroppedEntry(entry, relativePath, output, directories, rootName) {
    if (entry.isFile) {
      if (!isSupportedFileName(entry.name)) return;
      try { output.push({ file: await readEntryFile(entry), relativePath: relativePath || entry.name }); } catch { /* skip unreadable entry */ }
      return;
    }
    if (entry.isDirectory) {
      const relDir = relativePath || entry.name;
      if (relativePath) directories.add(`${rootName}/${relativePath}`);
      let reader = entry.createReader(), batch;
      do {
        batch = await readDirectoryEntries(reader);
        for (const child of batch) await collectDroppedEntry(child, relativePath ? `${relativePath}/${child.name}` : child.name, output, directories, rootName);
      } while (batch.length);
    }
  }
  async function handleDrop(event) {
    event.preventDefault(); els.dropCard.classList.remove('is-dragging'); document.body.classList.remove('is-dragging');
    if (state.busy) return;
    if (state.backendMode) { toast('固定目录模式由本机程序管理文件；请修改 shiji.config.json 或点击“重新扫描”', 'error'); return; }
    const items = [...(event.dataTransfer?.items || [])].filter(item => item.kind === 'file');
    const fileItems = items.map(item => typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null).filter(Boolean);
    beginScan('正在读取拖入的文件…');
    try {
      if (fileItems.length) {
        const allRecords = []; let problemCount = 0, ignoredSmall = 0; const dirs = new Set(); const labels = []; let processed = 0;
        clearPreviewCache();
        const rootEntries = fileItems.map(entry => ({ entry, rootName: entry.isDirectory ? entry.name : '拖入的文件' }));
        for (const { entry, rootName } of rootEntries) {
          if (!labels.includes(rootName)) labels.push(rootName);
          const found = []; dirs.add(rootName);
          if (entry.isDirectory) { let reader = entry.createReader(), batch; do { batch = await readDirectoryEntries(reader); for (const child of batch) await collectDroppedEntry(child, child.name, found, dirs, rootName); } while (batch.length); }
          else await collectDroppedEntry(entry, entry.name, found, dirs, rootName);
          for (let index = 0; index < found.length; index += SCAN_BATCH_SIZE) {
            const slice = found.slice(index, index + SCAN_BATCH_SIZE);
            const built = await Promise.all(slice.map(async item => {
              try { if (item.file.size < minFileSizeBytes()) { ignoredSmall++; return null; } const record = await buildRecord(item.file, item.relativePath, rootName); record._file = item.file; addParentDirectories(dirs, rootName, item.relativePath); return record; }
              catch { problemCount++; return null; }
            }));
            for (const record of built) if (record) allRecords.push(record);
            processed += slice.length; updateScan(processed, slice[slice.length - 1]?.relativePath || '', Math.min(90, 10 + processed * 1.5)); await sleepFrame();
          }
        }
        els.scanBar.style.width = '100%';
        commitLibrary({ records: allRecords, directories: dirs, directoryCount: dirs.size, problemCount, ignoredSmall, sourceName: labels.length === 1 ? labels[0] : `${labels.length} 个拖入位置`, sourceType: 'files' });
        const notices = []; if (ignoredSmall) notices.push(`已忽略 ${ignoredSmall} 个小于 ${sizeThresholdLabel()} 的媒体文件`); if (problemCount) notices.push(`${problemCount} 个媒体文件无法读取`); if (notices.length) toast(notices.join('；'));
      } else if (event.dataTransfer?.files?.length) {
        const files = [...event.dataTransfer.files].map(file => ({ file, relativePath: file.name }));
        const result = await scanHandle('拖入的文件', files); commitLibrary(result);
        const notices = []; if (result.ignoredSmall) notices.push(`已忽略 ${result.ignoredSmall} 个小于 ${sizeThresholdLabel()} 的媒体文件`); if (result.problemCount) notices.push(`${result.problemCount} 个媒体文件无法读取`); if (notices.length) toast(notices.join('；'));
      } else { endScan(); toast('没有识别到可读取的文件'); }
    } catch (error) { console.error(error); toast('读取拖入内容时出现错误', 'error'); }
    finally { endScan(); }
  }

  function commitLibrary(result) {
    state.records = result.records; state.directories = result.directories; state.sourceName = result.sourceName; state.sourceType = result.sourceType;
    state.directoryCount = result.directoryCount ?? result.directories.size;
    state.recordMap = new Map(result.records.map(record => [record.id, record]));
    if (state.records.some(record => record.localMetaNeedsWrite)) { try { localStorage.setItem(META_KEY, JSON.stringify(state.meta)); } catch { /* 本地副本迁移受配额限制时保留内存副本 */ } }
    if (state.sourceType !== 'handle') { state.canWriteSidecar = false; state.sidecarEntries = new Map(); state.legacySidecarEntries = new Map(); state.sidecarDirty = false; clearTimeout(state.sidecarTimer); }
    state.view = 'all'; state.tagFilter = null; state.creditFilter = null; state.query = ''; state.sort = state.sort === 'relevance' ? 'modified-desc' : state.sort; state.activeId = null; state.showAllTags = false; state.page = 0; els.searchInput.value = ''; els.searchBox.classList.remove('has-query'); clearPreviewCache();
    els.onboarding.hidden = true; els.reconnectBanner.hidden = true; els.libraryView.hidden = false;
    els.sourcePill.hidden = false; els.sourcePill.classList.toggle('is-demo', state.sourceType === 'demo'); els.sourcePillText.textContent = state.sourceType === 'demo' ? '演示资料库' : state.sourceName;
    els.libraryEyebrow.textContent = state.sourceType === 'demo' ? '演示资料库' : state.sourceName;
    migrateMetadataToMediaIds(); updateSidecarUI();
    renderAll();
    const deepLinkId = detailIdFromHash(); if (deepLinkId && state.recordMap.has(deepLinkId)) openDetail(deepLinkId, { pushHistory: false });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function restorePreviousSource() {
    const saved = await dbGetSource(); if (!saved?.handle) return;
    state.savedHandle = saved.handle; state.savedName = saved.name || saved.handle.name;
    try {
      if (typeof saved.handle.queryPermission !== 'function') return;
      const permission = await saved.handle.queryPermission({ mode: 'read' });
      if (permission === 'granted') await loadDirectoryHandle(saved.handle, false);
      else { els.reconnectTitle.textContent = `继续浏览「${state.savedName}」`; els.reconnectBanner.hidden = false; }
    } catch { els.reconnectTitle.textContent = `继续浏览「${state.savedName}」`; els.reconnectBanner.hidden = false; }
  }

  /* ---------- Preview URLs ---------- */
  function recordMediaVersion(record) { return `${record.mediaId || 'media'}-${record.size}-${record.modified}`; }
  async function getObjectUrl(record) {
    const cached = state.urlCache.get(record.id); if (cached) return cached.url;
    if (!record.isBackend) throw new Error('媒体必须由本机程序提供');
    const url = apiUrl('/api/media', { id: record.id, v: recordMediaVersion(record) }); state.urlCache.set(record.id, { url, remote: true }); return url;
  }
  function getImagePreviewUrl(record, maximumDimension) {
    const cacheKey = `${record.id}:preview:${maximumDimension}`; const cached = state.urlCache.get(cacheKey); if (cached) return cached.url;
    if (!record.isBackend) throw new Error('图片预览必须由本机程序提供');
    const url = apiUrl('/api/thumbnail', { id: record.id, w: maximumDimension, v: recordMediaVersion(record) }); state.urlCache.set(cacheKey, { url, remote: true }); return url;
  }
  function getTranscodedVideoUrl(record) {
    return apiUrl('/api/transcoded', { id: record.id, v: `${recordMediaVersion(record)}-h264v1` });
  }
  async function hydrateCardPreviews(root = els.resultsGrid) {
    const nodes = $$('[data-preview-id]', root);
    for (const node of nodes) {
      const record = state.recordMap.get(node.dataset.previewId); if (!record) continue;
      if (record.isDemo) { if (record.previewUrl) node.src = record.previewUrl; continue; }
      try {
        const url = (record.kind === 'image' || record.kind === 'video') && node.tagName === 'IMG' ? getImagePreviewUrl(record, 640) : await getObjectUrl(record); if (!node.isConnected) continue;
        node.src = node.tagName === 'VIDEO' ? `${url}#t=0.1` : url;
        if (node.tagName === 'IMG') { node.addEventListener('error', () => { const fallback = node.closest('.thumb')?.querySelector('.preview-fallback'); if (fallback) fallback.hidden = false; node.style.display = 'none'; }, { once: true }); }
      } catch { const fallback = node.closest('.thumb')?.querySelector('.preview-fallback'); if (fallback) fallback.hidden = false; node.style.display = 'none'; }
    }
  }

  /* ---------- Demo library ---------- */
  function svgUrl(body) { return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(body)}`; }
  function createDemoLibrary() {
    const now = Date.now(), daysAgo = days => now - days * 86400000;
    const coverLaunch = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#152b32"/><stop offset=".55" stop-color="#264d4f"/><stop offset="1" stop-color="#e88059"/></linearGradient><radialGradient id="r"><stop stop-color="#ffd8a1" stop-opacity=".85"/><stop offset="1" stop-color="#ffd8a1" stop-opacity="0"/></radialGradient></defs><rect width="800" height="500" fill="url(#g)"/><circle cx="570" cy="185" r="190" fill="url(#r)"/><path d="M0 380 160 270l120 80 135-150 155 135 125-80 105 85v160H0z" fill="#102a30" opacity=".76"/><path d="M0 425 170 350l135 68 150-92 165 92 180-74v156H0z" fill="#0b2025" opacity=".82"/><rect x="54" y="50" width="108" height="27" rx="13.5" fill="#fff" opacity=".16"/><text x="108" y="68" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" font-weight="700" fill="#fff" letter-spacing="2">SHIJI LIVE</text><text x="55" y="288" font-family="Arial,sans-serif" font-size="43" font-weight="700" fill="#fff">SUMMER / 2026</text><text x="58" y="323" font-family="Arial,sans-serif" font-size="15" fill="#fff" opacity=".68" letter-spacing="4">PRODUCT LAUNCH · RECORDING</text></svg>`);
    const coverDesign = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="#111d28"/><stop offset="1" stop-color="#204a72"/></linearGradient><linearGradient id="b" x1="0" y1="1" x2="1" y2="0"><stop stop-color="#f9a66c"/><stop offset="1" stop-color="#db4d5b"/></linearGradient></defs><rect width="800" height="500" fill="url(#a)"/><circle cx="605" cy="184" r="150" fill="#72a6d1" opacity=".23"/><circle cx="604" cy="184" r="92" fill="#b8d7ee" opacity=".3"/><path d="M0 405C153 329 272 377 415 299s252-84 385-17v218H0z" fill="url(#b)"/><path d="M0 454c153-79 294-12 412-82s260-78 388-8v136H0z" fill="#552e59" opacity=".65"/><rect x="58" y="65" width="105" height="105" rx="26" fill="#f7f3eb"/><path d="M91 92h40v49H91z" fill="none" stroke="#142532" stroke-width="6"/><path d="m91 142 16-18 13 10 11-11" fill="none" stroke="#142532" stroke-width="6"/><circle cx="119" cy="107" r="5" fill="#e8654d"/><text x="58" y="225" font-family="Arial,sans-serif" font-size="38" font-weight="700" fill="#fff">MOTION / 08</text><text x="59" y="255" font-family="Arial,sans-serif" font-size="13" fill="#c5d7e5" letter-spacing="3">INTERACTION STUDY</text></svg>`);
    const coverLake = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="#dceade"/><stop offset=".55" stop-color="#f3c19f"/><stop offset="1" stop-color="#c26d60"/></linearGradient><linearGradient id="w" x2="0" y2="1"><stop stop-color="#6e958b"/><stop offset="1" stop-color="#294d50"/></linearGradient></defs><rect width="800" height="500" fill="url(#s)"/><circle cx="574" cy="161" r="62" fill="#fff4cf" opacity=".9"/><path d="M0 301 108 217l76 54 120-121 106 116 75-64 112 83 102-112 201 139v188H0z" fill="#50756e" opacity=".8"/><path d="M0 333c120-35 217 9 327-24s251-18 473 27v164H0z" fill="url(#w)"/><path d="M417 346c29 13 55 13 81 0m-45 25c25 14 48 14 72 0" fill="none" stroke="#f8cda4" stroke-width="3" opacity=".6"/><path d="M42 331c43-9 79-4 115 8M600 301c34-11 76-9 112 4" fill="none" stroke="#fff" stroke-width="2" opacity=".35"/><path d="M658 318c7-47 19-82 39-108-3 40 11 75 23 105m-53-32c-11-27-25-44-44-54 14 18 20 37 22 60" fill="none" stroke="#284a43" stroke-width="6" opacity=".8"/></svg>`);
    const coverBlue = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><defs><radialGradient id="c"><stop stop-color="#3b77a6"/><stop offset=".48" stop-color="#173d66"/><stop offset="1" stop-color="#091e39"/></radialGradient><linearGradient id="d" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f7b487"/><stop offset="1" stop-color="#e7536b"/></linearGradient></defs><rect width="800" height="500" fill="url(#c)"/><circle cx="248" cy="212" r="135" fill="#73b8e0" opacity=".28"/><circle cx="248" cy="212" r="96" fill="none" stroke="#e8f5ff" stroke-width="1.5" opacity=".55"/><circle cx="248" cy="212" r="48" fill="#bde0f2" opacity=".3"/><path d="M412 114c154 32 265 172 309 386H355c-35-184 11-302 57-386z" fill="url(#d)"/><path d="M475 181c95 46 157 143 183 288" fill="none" stroke="#fff" stroke-width="2" opacity=".35"/><g fill="#fff"><circle cx="90" cy="91" r="2"/><circle cx="129" cy="62" r="1.5"/><circle cx="676" cy="95" r="2"/><circle cx="721" cy="140" r="1"/><circle cx="566" cy="58" r="1.5"/></g><text x="52" y="410" font-family="Arial,sans-serif" font-size="42" font-weight="700" fill="#fff">DEEP BLUE</text><text x="54" y="440" font-family="Arial,sans-serif" font-size="12" fill="#b3d2e9" letter-spacing="4">COLOR &amp; EMOTION</text></svg>`);
    const coverCamp = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><defs><linearGradient id="e" x2="0" y2="1"><stop stop-color="#173b43"/><stop offset=".58" stop-color="#4d8a7d"/><stop offset="1" stop-color="#e9b66d"/></linearGradient></defs><rect width="800" height="500" fill="url(#e)"/><circle cx="630" cy="105" r="48" fill="#fff0c3"/><path d="M0 331 91 258l83 60 116-103 103 85 112-92 120 110 82-68 93 54v196H0z" fill="#214f4d"/><path d="M0 391c164-81 238 2 370-48s273-31 430 36v121H0z" fill="#e0a75c" opacity=".72"/><path d="m318 408 74-95 74 95z" fill="#f28f58"/><path d="m350 408 42-94 42 94z" fill="#ffd9a1"/><path d="m392 314 32 94h-32z" fill="#473d38"/><path d="M388 408h9v27h-9z" fill="#473d38"/><path d="m182 418 42-57 43 57z" fill="#233a39"/><g fill="none" stroke="#fff" stroke-width="2" opacity=".55"><path d="M80 277c33-17 66-17 99 0M124 245c27-12 54-12 81 0"/></g></svg>`);
    const base = (id, name, rel, kind, ext, size, modified, tags, extra = {}) => ({ id: `demo:${id}`, name, path: `拾集演示库/${rel}`, directory: `拾集演示库/${rel.split('/').slice(0, -1).join('/')}`.replace(/\/$/, ''), kind, ext, size, modified, tags, favorite: false, note: '', addedAt: modified, isDemo: true, content: '', ...extra });
    return [
      base('launch', '2026 夏日产品发布会.mp4', '品牌项目/发布会/2026 夏日产品发布会.mp4', 'video', 'mp4', 184600000, daysAgo(0.4), ['视频', '品牌', '待整理'], { favorite: true, previewUrl: coverLaunch, duration: '02:46', note: '开场、产品演示和用户案例三段内容，待剪成 3 条短片。' }),
      base('lake', '杭州西湖旅行随拍.jpg', '旅行/杭州/杭州西湖旅行随拍.jpg', 'image', 'jpg', 6800000, daysAgo(2), ['图片', '旅行', '摄影'], { favorite: true, previewUrl: coverLake, note: '日落后半小时的湖面，暖色调参考。' }),
      base('brandpdf', '品牌视觉规范 2026.pdf', '工作/品牌/品牌视觉规范 2026.pdf', 'document', 'pdf', 18200000, daysAgo(4), ['文档', '品牌', '设计'], { note: '包含标志安全区、主副色和字体使用规范。' }),
      base('interview', '用户访谈录音 07.mp3', '研究/用户访谈/用户访谈录音 07.mp3', 'audio', 'mp3', 12400000, daysAgo(7), ['音频', '用户研究'], { note: '受访者提到希望更快找到常用素材。' }),
      base('roadmap', 'Q4 产品路线图.xlsx', '工作/产品/Q4 产品路线图.xlsx', 'document', 'xlsx', 1400000, daysAgo(9), ['文档', '工作', '产品'], { favorite: true, note: '搜索、标签和批量整理是下个版本的重点。' }),
      base('blue', '深海蓝品牌灵感板.jpg', '品牌项目/灵感/深海蓝品牌灵感板.jpg', 'image', 'jpg', 8100000, daysAgo(13), ['图片', '品牌', '灵感'], { previewUrl: coverBlue }),
      base('review', '项目复盘与下一步.md', '工作/复盘/项目复盘与下一步.md', 'document', 'md', 18400, daysAgo(15), ['文档', '工作', '复盘'], { content: '# 项目复盘与下一步 # 本次改版后，素材查找时间从平均 6 分钟缩短到 90 秒，搜索转化率明显提升。下一步计划补充标签管理、批量分类和内容检索。团队一致认为，清晰的信息结构比更多入口更重要。', note: '周会讨论稿。' }),
      base('assets', '图标与插画资源合集.zip', '设计资源/图标与插画资源合集.zip', 'archive', 'zip', 326000000, daysAgo(24), ['压缩包', '设计', '素材'], { note: '下载后先解压，内含 SVG 与 PNG 两套格式。' }),
      base('camp', '山野露营计划.svg', '旅行/露营/山野露营计划.svg', 'image', 'svg', 4700000, daysAgo(18), ['图片', '旅行', '灵感'], { favorite: true, previewUrl: coverCamp, note: '秋季露营视觉提案。' }),
      base('motion', '界面动效参考合集.mov', '设计资源/动效/界面动效参考合集.mov', 'video', 'mov', 96300000, daysAgo(21), ['视频', '设计', '参考'], { previewUrl: coverDesign, duration: '01:18' }),
      base('budget', '季度预算明细.csv', '工作/财务/季度预算明细.csv', 'document', 'csv', 242000, daysAgo(23), ['文档', '工作', '财务'], { content: '季度预算明细 项目,预算,已使用,剩余 设计外包,50000,32000,18000 云服务,24000,16800,7200 内容制作,38000,21500,16500 团队培训,12000,6000,6000' }),
      base('prd', '产品需求文档 v3.docx', '工作/产品/产品需求文档 v3.docx', 'document', 'docx', 2700000, daysAgo(38), ['文档', '产品', '工作'], { note: 'v3 增加了本地隐私和离线使用要求。' })
    ];
  }
  function loadDemo() {
    if (state.busy) return;
    const records = createDemoLibrary().filter(record => SUPPORTED_KINDS.has(record.kind));
    const demoCredits = {
      'demo:launch': ['林夏', '小拾', '2026 夏日发布会'], 'demo:lake': ['陈知行', '', '西湖行记'], 'demo:interview': ['拾集研究组', '受访者 07', '用户研究计划'],
      'demo:blue': ['周未', '', '深海蓝视觉企划'], 'demo:camp': ['许野', '', '山野露营计划'], 'demo:motion': ['许野', '小拾', '界面动效研究']
    };
    for (const record of records) { const credit = demoCredits[record.id] || ['', '', '']; [record.creditAuthor, record.creditCharacter, record.creditWork] = credit; }
    const directories = new Set(['拾集演示库']); records.forEach(item => { let current = '拾集演示库'; for (const part of item.path.split('/').slice(1, -1)) { current += `/${part}`; directories.add(current); } });
    commitLibrary({ records, directories, sourceName: '拾集演示库', sourceType: 'demo', problems: [] });
    toast('已打开演示资料库，所有内容均为示例', 'success');
  }

  /* ---------- Search, filter, render ---------- */
  function getTerms(query) {
    const terms = []; const pattern = /"([^"]+)"|(\S+)/g; let match;
    while ((match = pattern.exec(query))) terms.push(normalize(match[1] || match[2]).replace(/^#+/, ''));
    return [...new Set(terms.filter(Boolean))];
  }
  function searchScore(record, terms) {
    if (!terms.length) return 0;
    const name = normalize(record.name), tags = normalize(record.tags.join(' ')), note = normalize(record.note), path = normalize(record.path), ext = normalize(record.ext);
    const author = normalize(creditValues(record, 'creditAuthor').join(' ')), character = normalize(creditValues(record, 'creditCharacter').join(' ')), work = normalize(creditValues(record, 'creditWork').join(' '));
    let score = 0;
    for (const term of terms) {
      const inName = name.includes(term), inTags = tags.includes(term), inNote = note.includes(term), inPath = path.includes(term), inExt = ext === term;
      const inAuthor = author.includes(term), inCharacter = character.includes(term), inWork = work.includes(term);
      if (!(inName || inTags || inNote || inPath || inExt || inAuthor || inCharacter || inWork)) return -1;
      if (name === term) score += 140; else if (name.startsWith(term)) score += 85; else if (inName) score += 55;
      if (inTags) score += 34; if (inNote) score += 25; if (inExt) score += 20; if (inPath) score += 12;
      if (inWork) score += 90; if (inAuthor) score += 85; if (inCharacter) score += 80;
    }
    score += Math.min(5, (Date.now() - record.modified) / 86400000 > 180 ? 0 : 5);
    return score;
  }
  function currentRecords() {
    const terms = getTerms(state.query.trim()); state.searchingTerms = terms;
    const cutoff = Date.now() - 30 * 86400000;
    const rows = [];
    for (const record of state.records) {
      if (record.size < minFileSizeBytes()) continue;
      if (state.view === 'recent' && record.modified < cutoff) continue;
      if (state.view === 'favorite' && !record.favorite) continue;
      if (KINDS[state.view] && record.kind !== state.view) continue;
      if (state.tagFilter && !record.tags.some(tag => normalize(tag) === normalize(state.tagFilter))) continue;
      if (state.creditFilter && !creditValues(record, state.creditFilter.field).some(value => normalize(value) === normalize(state.creditFilter.value))) continue;
      const score = searchScore(record, terms); if (score < 0) continue;
      rows.push({ record, score });
    }
    const sorter = state.sort;
    rows.sort((a, b) => {
      if (sorter === 'relevance' && terms.length) return b.score - a.score || b.record.modified - a.record.modified;
      if (sorter === 'name-asc') return a.record.name.localeCompare(b.record.name, 'zh-CN', { numeric: true });
      if (sorter === 'size-desc') return b.record.size - a.record.size;
      if (sorter === 'modified-asc') return a.record.modified - b.record.modified;
      return b.record.modified - a.record.modified;
    });
    return rows.map(row => row.record);
  }
  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB']; const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))); const value = bytes / 1024 ** index;
    return `${value >= 100 || index === 0 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[index]}`;
  }
  function formatDate(timestamp, includeYear = true) {
    const date = new Date(timestamp); const now = new Date(); const sameYear = date.getFullYear() === now.getFullYear();
    return new Intl.DateTimeFormat('zh-CN', { ...(includeYear && !sameYear ? { year: 'numeric' } : {}), month: '2-digit', day: '2-digit' }).format(date).replace(/\//g, '/');
  }
  function relativeDate(timestamp) {
    const days = Math.floor((Date.now() - timestamp) / 86400000); if (days <= 0) return '今天'; if (days === 1) return '昨天'; if (days < 7) return `${days} 天前`; if (days < 30) return `${Math.floor(days / 7)} 周前`; return formatDate(timestamp);
  }
  function highlight(text, terms) {
    const source = String(text || ''); if (!terms.length) return escapeHtml(source);
    const unique = [...new Set(terms.filter(Boolean))].sort((a, b) => b.length - a.length); if (!unique.length) return escapeHtml(source);
    const regex = new RegExp(`(${unique.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
    return source.split(regex).map((part, index) => index % 2 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)).join('');
  }
  function tagCounts() {
    const counts = new Map();
    for (const record of state.records) { if (record.size < minFileSizeBytes()) continue; for (const tag of record.tags) counts.set(tag, (counts.get(tag) || 0) + 1); }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
  }
  function renderSidebar() {
    const counts = { all: state.records.length, recent: 0, favorite: 0, image: 0, video: 0, audio: 0 }; const cutoff = Date.now() - 30 * 86400000;
    for (const record of state.records) { if (record.size < minFileSizeBytes()) continue; if (record.modified >= cutoff) counts.recent++; if (record.favorite) counts.favorite++; counts[record.kind]++; }
    for (const key of Object.keys(counts)) { const node = $(`#count${key[0].toUpperCase()}${key.slice(1)}`); if (node) node.textContent = counts[key]; }
    $$('.nav-item[data-view]').forEach(button => button.classList.toggle('is-active', button.dataset.view === state.view));
    const tags = tagCounts(), limit = state.showAllTags ? tags.length : 9, visible = tags.slice(0, limit);
    els.sidebarTags.innerHTML = visible.length ? visible.map(([tag, count]) => `<button class="tag-chip${state.tagFilter === tag ? ' is-active' : ''}" data-tag="${escapeHtml(tag)}" title="${escapeHtml(tag)} · ${count} 个文件">${escapeHtml(tag)} <small>${count}</small></button>`).join('') + (tags.length > 9 ? `<button class="tag-chip tag-more" data-tag-more>${state.showAllTags ? '收起' : `+${tags.length - 9}`}</button>` : '') : '<span class="tag-cloud-empty">选中文件后即可添加标签</span>';
  }
  function docFamily(record) {
    if (['pdf'].includes(record.ext)) return ['pdf', 'PDF'];
    if (['xls', 'xlsx', 'csv', 'numbers'].includes(record.ext)) return record.ext === 'csv' ? ['csv', 'CSV'] : ['excel', (record.ext || 'SHEET').toUpperCase()];
    if (['ppt', 'pptx', 'key'].includes(record.ext)) return ['slide', (record.ext || 'SLIDE').toUpperCase()];
    if (['txt', 'md', 'markdown', 'rtf', 'log'].includes(record.ext)) return ['text', (record.ext || 'TEXT').toUpperCase()];
    if (['json', 'js', 'ts', 'jsx', 'tsx', 'html', 'htm', 'css', 'scss', 'xml', 'yaml', 'yml', 'sql', 'py', 'ps1', 'sh', 'java', 'c', 'cpp', 'h'].includes(record.ext)) return ['code', (record.ext || 'CODE').toUpperCase()];
    if (['doc', 'docx', 'pages'].includes(record.ext)) return ['doc', (record.ext || 'DOC').toUpperCase()];
    return ['other', (record.ext || 'FILE').toUpperCase()];
  }
  function docThumb(record) {
    const [family, label] = docFamily(record); const iconName = record.kind === 'archive' ? 'archive' : ['xls', 'xlsx', 'csv', 'numbers'].includes(record.ext) ? 'grid' : record.kind === 'video' ? 'film' : 'file';
    return `<div class="doc-thumb doc-${escapeHtml(family)}"><div class="doc-sheet">${icon(iconName)}<div class="doc-lines"><i></i><i></i><i></i></div></div><span class="doc-ext">${escapeHtml(label)}</span></div>`;
  }
  function audioThumb() { return `<div class="audio-thumb"><span class="audio-record"></span><span class="audio-bars">${[7,16,10,23,14,20,8,17,12,24,9,15].map(height => `<i style="--h:${height}px"></i>`).join('')}</span></div>`; }
  function cardThumb(record) {
    const kind = KINDS[record.kind];
    let content = '';
    if (record.kind === 'image') content = `<img data-preview-id="${escapeHtml(record.id)}"${record.isDemo && record.previewUrl ? ` src="${record.previewUrl}"` : ''} alt="" loading="lazy"><div class="doc-thumb doc-other preview-fallback" hidden>${icon('image')}</div>`;
    else if (record.kind === 'video') content = record.isDemo && record.previewUrl ? `<img src="${record.previewUrl}" alt=""><span class="thumb-play">${icon('film')}</span>` : `<img data-preview-id="${escapeHtml(record.id)}" alt="${escapeHtml(record.name)} 视频封面" loading="lazy"><div class="doc-thumb video-fallback preview-fallback"><div class="doc-sheet">${icon('film')}<div class="doc-lines"><i></i><i></i><i></i></div></div><span class="doc-ext">${escapeHtml((record.ext || 'VIDEO').toUpperCase())}</span></div><span class="thumb-play">${icon('film')}</span>`;
    else if (record.kind === 'audio') content = audioThumb();
    else content = docThumb(record);
    return `<div class="thumb">${content}<span class="kind-badge">${icon(kind.icon)}<span>${kind.label}</span></span><button class="favorite-button${record.favorite ? ' is-favorite' : ''}" data-action="favorite" data-id="${escapeHtml(record.id)}" aria-label="${record.favorite ? '取消收藏' : '收藏'}" title="${record.favorite ? '取消收藏' : '收藏'}">${icon('star')}</button>${record.duration ? `<span class="thumb-duration">${escapeHtml(record.duration)}</span>` : ''}</div>`;
  }
  function cardTaxonomy(record) {
    const items = [], seen = new Set();
    const append = (type, field, value, title) => {
      const key = `${type}:${field || ''}:${normalize(value)}`;
      if (!value || seen.has(key)) return;
      seen.add(key); items.push({ type, field, value, title });
    };
    for (const field of ['creditWork', 'creditAuthor', 'creditCharacter']) {
      for (const value of creditValues(record, field)) append('credit', field, value, `${CREDIT_FIELDS[field].shortLabel}：${value}`);
    }
    for (const tag of record.tags) append('tag', '', tag, `标签：#${tag}`);
    return items;
  }
  function taxonomyButtonMarkup(item, className) {
    if (item.type === 'credit') return `<button type="button" class="${className}" data-nav-type="credit" data-nav-field="${item.field}" data-nav-value="${escapeHtml(item.value)}" title="查看${escapeHtml(item.title)}的全部文件">${escapeHtml(item.value)}</button>`;
    return `<button type="button" class="${className}" data-nav-type="tag" data-nav-value="${escapeHtml(item.value)}" title="查看标签 #${escapeHtml(item.value)} 的全部文件">${escapeHtml(item.value)}</button>`;
  }
  function cardHtml(record, index, terms) {
    const taxonomy = cardTaxonomy(record);
    const tags = taxonomy.slice(0, 3).map(item => taxonomyButtonMarkup(item, 'mini-tag')).join('') + (taxonomy.length > 3 ? `<span class="mini-tag more">+${taxonomy.length - 3}</span>` : '');
    return `<article class="file-card" data-file-id="${escapeHtml(record.id)}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(record.name)}" style="animation-delay:${Math.min(index * 24, 240)}ms">${cardThumb(record)}<div class="card-body"><div class="card-title-row"><h3 class="card-title">${highlight(record.name, terms)}</h3></div><div class="card-meta"><span>${escapeHtml(relativeDate(record.modified))}</span><span class="dot">·</span><span>${formatSize(record.size)}</span><span class="dot path-dot">·</span><span class="path">${escapeHtml(record.directory.split('/').slice(-1)[0] || state.sourceName)}</span></div><div class="card-tags">${tags}</div></div></article>`;
  }
  function renderResults(filteredRecords = null) {
    const allRecords = filteredRecords || currentRecords(), terms = state.searchingTerms;
    const total = allRecords.length;
    const pageCount = Math.max(1, Math.ceil(total / state.pageSize));
    state.page = Math.min(Math.max(0, state.page), pageCount - 1);
    const start = state.page * state.pageSize, records = allRecords.slice(start, start + state.pageSize);
    state.totalResults = total;
    els.resultsGrid.classList.toggle('list-view', state.mode === 'list');
    $$('button', els.viewToggle).forEach(button => button.classList.toggle('is-active', button.dataset.mode === state.mode));
    els.sortSelect.value = state.sort;
    els.resultsGrid.innerHTML = records.map((record, index) => cardHtml(record, index, terms)).join('');
    els.pagination.hidden = total === 0;
    if (total > 0) {
      const end = Math.min(start + state.pageSize, total);
      els.pagination.innerHTML = `<button class="button button-ghost" data-page="prev"${state.page === 0 ? ' disabled' : ''}>${icon('chevron', 'flip')} 上一页</button><div class="page-status"><strong>${state.page + 1}</strong><span>/ ${pageCount.toLocaleString('zh-CN')} 页</span><small>第 ${(start + 1).toLocaleString('zh-CN')}–${end.toLocaleString('zh-CN')} 个</small></div><button class="button button-dark" data-page="next"${state.page >= pageCount - 1 ? ' disabled' : ''}>下一页 ${icon('chevron')}</button><div class="pager-tools"><label>每页 <input data-page-size type="number" min="1" max="${MAX_PAGE_SIZE}" step="1" value="${state.pageSize}" inputmode="numeric" aria-label="每页显示文件个数"> 个</label><i></i><label>跳至 <input data-page-jump type="number" min="1" max="${pageCount}" step="1" value="" placeholder="${state.page + 1}" inputmode="numeric" aria-label="跳转到指定页数"> 页</label><button type="button" class="jump-button" data-page="jump">跳转</button></div>`;
    } else els.pagination.innerHTML = '';
    els.emptyState.hidden = total > 0;
    if (!total) {
      if (!state.records.length && minFileSizeBytes() > 0) { els.emptyTitle.textContent = '当前阈值下没有可显示的媒体文件'; els.emptyText.textContent = `所有媒体都小于 ${sizeThresholdLabel()}，可在左侧降低阈值。`; els.emptyResetBtn.hidden = true; }
      else if (!state.records.length) { els.emptyTitle.textContent = '这个文件夹里还没有媒体文件'; els.emptyText.textContent = '可以尝试选择另一个目录，或把视频、音频和图片拖入窗口中。'; els.emptyResetBtn.hidden = true; }
      else { els.emptyTitle.textContent = '没有找到匹配的文件'; els.emptyText.textContent = state.query ? '试试更短的关键词，或清除部分筛选条件。' : '这个分类下暂时没有文件，换个分类或标签看看。'; els.emptyResetBtn.hidden = false; }
    }
    els.libraryFooter.textContent = total ? `当前显示第 ${(start + 1).toLocaleString('zh-CN')}–${Math.min(start + state.pageSize, total).toLocaleString('zh-CN')} 个，共 ${total.toLocaleString('zh-CN')} 个媒体文件 · 每页 ${state.pageSize} 个 · 本页仅渲染 ${records.length} 个卡片` : '';
    hydrateCardPreviews(); renderFilterBar();
  }
  function renderFilterBar() {
    const pills = [];
    if (state.query) pills.push(`<button class="filter-pill" data-clear="query">关键词：${escapeHtml(state.query)} ${icon('x')}</button>`);
    if (state.tagFilter) pills.push(`<button class="filter-pill" data-clear="tag">标签：#${escapeHtml(state.tagFilter)} ${icon('x')}</button>`);
    if (state.creditFilter) pills.push(`<button class="filter-pill" data-clear="credit">${escapeHtml(CREDIT_FIELDS[state.creditFilter.field].shortLabel)}：${escapeHtml(state.creditFilter.value)} ${icon('x')}</button>`);
    if (state.view !== 'all') pills.push(`<button class="filter-pill" data-clear="view">范围：${escapeHtml(VIEW_LABELS[state.view])} ${icon('x')}</button>`);
    els.filterBar.hidden = !pills.length; els.filterBar.innerHTML = pills.length ? `<span class="filter-label">当前筛选</span>${pills.join('')}` : '';
  }
  function renderLibrary() {
    const records = currentRecords(); let title;
    if (state.query) title = `搜索「${state.query}」`; else title = VIEW_LABELS[state.view] + (state.tagFilter ? ` · #${state.tagFilter}` : '') + (state.creditFilter ? ` · ${CREDIT_FIELDS[state.creditFilter.field].shortLabel}：${state.creditFilter.value}` : '');
    els.viewTitle.textContent = title;
    const totalBytes = records.reduce((sum, record) => sum + record.size, 0), folders = Math.max(0, state.directoryCount - 1);
    els.viewMeta.textContent = `${records.length.toLocaleString('zh-CN')} 个媒体文件 · ${formatSize(totalBytes)} · ${folders.toLocaleString('zh-CN')} 个文件夹${minFileSizeBytes() > 0 ? ` · 已忽略小于 ${sizeThresholdLabel()} 的文件` : ''}${state.query ? ' · 已搜索文件名、路径、标签与备注' : ''}`;
    renderResults(records);
  }
  function renderAll() { renderSidebar(); renderLibrary(); }

  /* ---------- Detail drawer ---------- */
  function currentRecord() { return state.recordMap.get(state.activeId) || null; }
  function placeholderMarkup(record) {
    if (record.kind === 'image') return `<div class="doc-thumb doc-other">${icon('image')}</div>`;
    if (record.kind === 'audio') return audioThumb();
    return docThumb(record);
  }
  function setPreviewZoom(nextZoom, fit = false) {
    const record = currentRecord(); if (!record || record.kind !== 'image') return;
    const zoom = fit ? 1 : Math.min(4, Math.max(.25, Math.round(nextZoom * 20) / 20)); state.previewZoom = zoom;
    const stage = $('.zoom-stage', els.detailPreview), img = $('.zoom-image', els.detailPreview), toolbar = $('.zoom-toolbar', els.detailPreview); if (!stage || !img) return;
    img.style.width = `${zoom * 100}%`; img.style.height = `${zoom * 100}%`;
    const label = $('[data-preview-zoom-label]', toolbar); if (label) label.textContent = zoom === 1 ? '适应窗口 · 100%' : `${Math.round(zoom * 100)}%`;
    $$('[data-preview-zoom]', toolbar).forEach(button => button.classList.toggle('is-active', button.dataset.previewZoom === 'fit' && zoom === 1));
    requestAnimationFrame(() => { stage.scrollLeft = Math.max(0, (stage.scrollWidth - stage.clientWidth) / 2); stage.scrollTop = Math.max(0, (stage.scrollHeight - stage.clientHeight) / 2); });
  }
  function showVideoCompatibility(container, title, detail, failed = false) {
    const status = $('.video-compat-status', container); if (!status) return;
    status.hidden = false; status.classList.toggle('is-failed', failed); $('strong', status).textContent = title; $('small', status).textContent = detail;
  }
  async function startCompatibleVideo(record, video, container) {
    if (video.dataset.compatibilityRequested === '1') return; video.dataset.compatibilityRequested = '1'; video.pause(); container.classList.add('is-preparing-video');
    showVideoCompatibility(container, '正在准备兼容画面…', '浏览器无法直接显示这个视频编码，本机程序正在后台转换为 H.264 / AAC。');
    try {
      let status = await apiRequest('/api/prepare-video', { method: 'POST', params: { id: record.id } });
      while (status.state === 'running') {
        await new Promise(resolve => setTimeout(resolve, 900)); if (state.activeId !== record.id) return;
        status = await apiRequest('/api/video-status', { params: { id: record.id } });
      }
      if (status.state !== 'ready') throw new Error(status.error || '本机程序无法转换这个视频');
      video.dataset.compatibilityMode = '1'; video.classList.remove('is-compat-pending'); video.src = getTranscodedVideoUrl(record); video.load(); container.classList.remove('is-preparing-video'); $('.video-compat-status', container).hidden = true;
      await video.play().catch(() => {}); toast('已切换为兼容播放模式，画面和声音现已同步', 'success');
    } catch (error) {
      console.error(error); container.classList.remove('is-preparing-video'); video.hidden = true; const fallback = $('.preview-unavailable', container); if (fallback) { fallback.hidden = false; $('span', fallback).textContent = `此视频编码无法在网页中转换：${error.message || '请使用系统默认应用打开'}`; }
    }
  }
  async function renderDetailPreview(record) {
    const container = els.detailPreview; container.classList.remove('is-preparing-video'); container.style.background = '';
    if (record.isDemo) { container.innerHTML = record.previewUrl ? `<img src="${record.previewUrl}" alt="${escapeHtml(record.name)} 的演示预览">` : placeholderMarkup(record); return; }
    if (record.kind === 'image') {
      container.innerHTML = `<div class="zoom-stage" tabindex="0" aria-label="图片预览，可缩放或滚动"><img class="zoom-image" alt="${escapeHtml(record.name)}" draggable="false"></div><div class="zoom-toolbar"><button type="button" data-preview-zoom="out" aria-label="缩小">−</button><output data-preview-zoom-label>适应窗口 · 100%</output><button type="button" data-preview-zoom="in" aria-label="放大">+</button><span></span><button type="button" class="is-active" data-preview-zoom="fit">适应窗口</button></div><div class="preview-unavailable" hidden>${icon('image')}<span>此格式无法在浏览器中预览，可尝试打开或下载副本。</span></div>`;
      const img = $('.zoom-image', container); try { img.src = getImagePreviewUrl(record, 2560); setPreviewZoom(1, true); img.onerror = () => { $('.zoom-stage', container).hidden = true; $('.zoom-toolbar', container).hidden = true; const fallback = $('.preview-unavailable', container); fallback.hidden = false; container.style.background = '#e9e6de'; }; } catch { $('.zoom-stage', container).hidden = true; $('.zoom-toolbar', container).hidden = true; $('.preview-unavailable', container).hidden = false; } return;
    }
    if (record.kind === 'video') {
      container.innerHTML = `<video controls playsinline preload="metadata" aria-label="${escapeHtml(record.name)}"></video><div class="video-compat-status" hidden><span class="compat-spinner"></span><div><strong>正在准备兼容画面…</strong><small></small></div></div><div class="preview-unavailable" hidden>${icon('film')}<span>此视频编码可能不受浏览器支持，可尝试用本地播放器打开。</span></div>`;
      const video = $('video', container);
      const tryCompatibility = () => {
        if (video.dataset.compatibilityMode === '1') { video.hidden = true; const fallback = $('.preview-unavailable', container); if (fallback) { fallback.hidden = false; $('span', fallback).textContent = '兼容视频加载失败，请使用系统默认应用打开这个文件。'; } return; }
        if (video.dataset.compatibilityRequested !== '1') startCompatibleVideo(record, video, container);
      };
      video.addEventListener('loadedmetadata', () => setTimeout(() => { if (video.readyState >= 1 && video.videoWidth === 0) tryCompatibility(); }, 300), { once: true });
      video.addEventListener('playing', () => setTimeout(() => { if (video.currentTime > .15 && video.videoWidth === 0) tryCompatibility(); }, 450));
      video.addEventListener('error', tryCompatibility);
      try { video.src = await getObjectUrl(record); } catch { video.hidden = true; $('.preview-unavailable', container).hidden = false; } return;
    }
    if (record.kind === 'audio') { container.innerHTML = `<div class="audio-thumb" style="min-height:250px"><audio controls preload="metadata" aria-label="${escapeHtml(record.name)}"></audio></div><div class="preview-unavailable" hidden>${icon('music')}<span>此音频编码可能不受浏览器支持。</span></div>`; const audio = $('audio', container); $('audio', container).style.cssText = 'position:relative;z-index:5;width:calc(100% - 40px)'; try { audio.src = await getObjectUrl(record); audio.onerror = () => { const wrap = $('.audio-thumb', container); if (wrap) wrap.hidden = true; $('.preview-unavailable', container).hidden = false; }; } catch { $('.audio-thumb', container).hidden = true; $('.preview-unavailable', container).hidden = false; } return; }
    if (record.ext === 'pdf') { container.innerHTML = `<div class="preview-unavailable">${icon('refresh')}<span>正在准备 PDF 预览…</span></div>`; try { const url = await getObjectUrl(record); container.innerHTML = `<iframe title="${escapeHtml(record.name)} 预览" src="${url}#toolbar=1&navpanes=0"></iframe>`; } catch { container.innerHTML = `<div class="preview-unavailable">${icon('file')}<span>无法读取此 PDF，可尝试打开或下载副本。</span></div>`; } return; }
    container.innerHTML = `<div class="preview-unavailable">${icon(KINDS[record.kind].icon)}<span>此文件类型暂不支持网页内预览，可以打开原文件或下载副本。</span></div>`;
  }
  const DEFAULT_VISIBLE_TAGS = 8;
  function detailTagsMarkup(record) {
    if (!record.tags.length) return '<span class="detail-tags-empty">还没有其他标签，添加一个方便以后查找。</span>';
    const visible = state.detailTagsExpanded ? record.tags : record.tags.slice(0, DEFAULT_VISIBLE_TAGS);
    const chips = visible.map(tag => `<span class="detail-tag"><button type="button" class="detail-tag-label" data-nav-type="tag" data-nav-value="${escapeHtml(tag)}" title="查看标签 #${escapeHtml(tag)} 的全部文件">${escapeHtml(tag)}</button><button type="button" class="tag-remove-button" data-remove-tag="${escapeHtml(tag)}" aria-label="移除标签 ${escapeHtml(tag)}">${icon('x')}</button></span>`).join('');
    const hiddenCount = record.tags.length - visible.length;
    const toggle = record.tags.length > DEFAULT_VISIBLE_TAGS ? `<button type="button" class="tag-expand-button${state.detailTagsExpanded ? ' is-expanded' : ''}" data-toggle-tags>${state.detailTagsExpanded ? '收起标签' : `展开其余 ${hiddenCount} 个标签`}<svg><use href="#i-chevron"></use></svg></button>` : '';
    return chips + toggle;
  }
  function recommendationScore(record, other) {
    let score = 0;
    const sharesCredit = field => {
      const own = new Set(creditValues(record, field).map(normalize));
      return creditValues(other, field).some(value => own.has(normalize(value)));
    };
    if (sharesCredit('creditAuthor')) score += 18;
    if (sharesCredit('creditWork')) score += 16;
    if (sharesCredit('creditCharacter')) score += 14;
    const ownTags = new Set(record.tags.map(normalize)), otherTags = new Set(other.tags.map(normalize)); let shared = 0; for (const tag of ownTags) if (otherTags.has(tag)) shared++;
    score += shared * 3;
    return score;
  }
  function renderRecommendations(record) {
    if (!record) return;
    let weighted = state.records.filter(other => other.size >= minFileSizeBytes()).map(other => ({ other, score: other.id === record.id ? -1 : recommendationScore(record, other) })).filter(item => item.score > 0).sort((a, b) => b.score - a.score || b.other.modified - a.other.modified).slice(0, 8).map(item => item.other);
    let randomFallback = false;
    if (!weighted.length) {
      const candidates = state.records.filter(other => other.size >= minFileSizeBytes() && other.id !== record.id);
      for (let index = candidates.length - 1; index > 0; index--) { const swapIndex = Math.floor(Math.random() * (index + 1)); [candidates[index], candidates[swapIndex]] = [candidates[swapIndex], candidates[index]]; }
      weighted = candidates.slice(0, 8); randomFallback = weighted.length > 0;
    }
    const hints = []; const authorNames = creditValues(record, 'creditAuthor'), characterNames = creditValues(record, 'creditCharacter'), workNames = creditValues(record, 'creditWork'); if (authorNames.length) hints.push(`作者「${authorNames[0]}」`); if (characterNames.length) hints.push(`角色「${characterNames[0]}」`); if (workNames.length) hints.push(`作品「${workNames[0]}」`);
    els.recommendationHint.textContent = randomFallback ? '没有找到共享普通标签或关键标签的文件，已从资料库中随机推荐其他内容。' : hints.length ? `优先参考 ${hints.join('、')}，再结合普通标签与媒体类型` : '根据共享标签找到相似内容；填写作者、角色和作品可提高推荐准确度';
    els.recommendations.innerHTML = weighted.map((item, index) => cardHtml(item, index, [])).join(''); els.recommendations.hidden = !weighted.length; els.recommendEmpty.hidden = weighted.length > 0;
    if (weighted.length) hydrateCardPreviews(els.recommendations);
  }
  function renderCreditFields(record) {
    for (const field of CREDIT_KEYS) {
      const container = $(`#${field}Values`);
      if (!container) continue;
      const values = creditValues(record, field);
      container.innerHTML = values.length ? values.map(value => `<span class="credit-value"><button type="button" class="credit-value-label" data-nav-type="credit" data-nav-field="${field}" data-nav-value="${escapeHtml(value)}" title="查看${escapeHtml(CREDIT_FIELDS[field].shortLabel)}为「${escapeHtml(value)}」的全部文件">${escapeHtml(value)}</button><button type="button" class="credit-value-remove" data-remove-credit="${field}" data-credit-value="${escapeHtml(value)}" aria-label="移除${escapeHtml(CREDIT_FIELDS[field].shortLabel)} ${escapeHtml(value)}">${icon('x')}</button></span>`).join('') : `<span class="credit-empty">尚未填写，输入后按回车或逗号添加</span>`;
    }
  }
  function markCreditSaved(record, field) {
    const count = creditValues(record, field).length;
    els.creditSaveStatus.className = 'credit-save-status is-saved';
    els.creditSaveStatus.innerHTML = `<span></span>已保存到标签索引 · ${escapeHtml(CREDIT_FIELDS[field].shortLabel)}共 ${count} 个名称`;
  }
  function addCreditValues(field, raw) {
    const record = currentRecord(); const definition = CREDIT_FIELDS[field];
    if (!record || !definition) return;
    const parts = String(raw ?? '').split(/[,，、;；\r\n]+/).map(cleanCreditValue).filter(Boolean);
    if (!parts.length) return;
    const values = creditValues(record, field); let added = 0, duplicate = 0, overflow = 0;
    for (const part of parts) {
      if (values.some(value => normalize(value) === normalize(part))) { duplicate++; continue; }
      if (values.length >= definition.max) { overflow++; continue; }
      values.push(part); added++;
    }
    if (added) {
      record[field] = values; persistRecord(record); els[field].value = ''; renderCreditFields(record); renderAll(); if (state.activeId === record.id) renderRecommendations(record); markCreditSaved(record, field);
      toast(`已为${definition.shortLabel}添加 ${added} 个名称，点击任意名称可查看同类文件`, 'success');
    } else if (duplicate) toast(`这些${definition.shortLabel}名称已经存在`);
    if (overflow) toast(`${definition.shortLabel}最多保存 ${definition.max} 个名称`, 'error');
  }
  function removeCreditValue(field, value) {
    const record = currentRecord(); if (!record || !CREDIT_FIELDS[field]) return;
    record[field] = creditValues(record, field).filter(item => normalize(item) !== normalize(value));
    persistRecord(record); renderCreditFields(record); renderAll(); renderRecommendations(record); markCreditSaved(record, field);
    toast(`已移除${CREDIT_FIELDS[field].shortLabel}名称「${value}」`, 'success');
  }
  function fillDetail(record, updatePreview = true) {
    els.detailKind.textContent = KINDS[record.kind].label;
    els.detailTitle.textContent = record.name; els.detailPathText.textContent = record.path; els.detailNavSource.textContent = state.sourceName; els.detailNavName.textContent = record.name;
    els.detailFavorite.classList.toggle('is-favorite', !!record.favorite); els.detailFavorite.setAttribute('aria-label', record.favorite ? '取消收藏' : '收藏'); els.detailFavorite.title = record.favorite ? '取消收藏' : '收藏'; els.detailFavorite.querySelector('span').textContent = record.favorite ? '已收藏' : '收藏';
    els.demoNotice.hidden = !record.isDemo;
    els.detailTags.innerHTML = detailTagsMarkup(record);
    for (const field of CREDIT_KEYS) { record[field] = creditValues(record, field); els[field].value = ''; }
    renderCreditFields(record);
    els.creditSaveStatus.className = 'credit-save-status'; els.creditSaveStatus.innerHTML = '<span></span>修改后自动保存';
    els.noteInput.value = record.note || ''; els.noteStatus.textContent = '自动保存';
    els.metaType.textContent = `${KINDS[record.kind].label}${record.ext ? ` · ${record.ext.toUpperCase()}` : ''}`; els.metaSize.textContent = formatSize(record.size); els.metaDate.textContent = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(record.modified)); els.metaDir.textContent = record.directory; els.metaDir.title = record.directory; els.metaMediaId.textContent = record.mediaId || `demo_${String(record.id).replace(/^demo:/, '')}`; els.metaMediaId.title = record.mediaId ? '内容指纹 ID：重命名或移动后保持不变' : '演示记录的固定 ID';
    els.openFileBtn.disabled = record.isDemo; els.downloadFileBtn.disabled = record.isDemo; els.openFileBtn.title = record.isDemo ? '演示记录没有原文件' : '将文件交给 Windows 默认关联应用'; els.downloadFileBtn.title = record.isDemo ? '演示记录没有原文件' : '';
    if (updatePreview) { els.detailPreview.innerHTML = placeholderMarkup(record); renderDetailPreview(record); }
  }
  function detailIdFromHash() { const match = location.hash.match(/^#file=(.+)$/); if (!match) return null; try { return decodeURIComponent(match[1]); } catch { return null; } }
  function openDetail(id, options = {}) {
    const record = state.recordMap.get(id); if (!record) return;
    state.activeId = id; state.detailTagsExpanded = false; state.previewZoom = 1; fillDetail(record, true); renderRecommendations(record); els.detailPage.hidden = false; document.body.style.overflow = 'hidden'; els.detailPage.scrollTop = 0;
    if (options.pushHistory !== false) { const hash = `#file=${encodeURIComponent(id)}`; if (location.hash !== hash) history.pushState({ shijiDetail: id }, '', hash); }
    setTimeout(() => els.detailDrawer.focus(), 30);
  }
  function hideDetailPage() { state.activeId = null; state.previewZoom = 1; els.detailPage.hidden = true; document.body.style.overflow = ''; $$('video, audio', els.detailPreview).forEach(item => item.pause?.()); }
  function closeDetail() { const pushed = !!(history.state && history.state.shijiDetail); hideDetailPage(); if (pushed) history.back(); else if (location.hash.startsWith('#file=')) history.replaceState(null, '', `${location.pathname}${location.search}`); }
  function toggleFavorite(record) { if (!record) return; record.favorite = !record.favorite; persistRecord(record); renderAll(); if (state.activeId === record.id) { els.detailFavorite.classList.toggle('is-favorite', !!record.favorite); els.detailFavorite.querySelector('span').textContent = record.favorite ? '已收藏' : '收藏'; els.detailFavorite.title = record.favorite ? '取消收藏' : '收藏'; } toast(record.favorite ? '已加入我的收藏' : '已取消收藏', 'success'); }
  function cleanTag(raw) { return String(raw || '').trim().replace(/^#+/, '').replace(/[\r\n,，#]+/g, ' ').replace(/\s+/g, ' ').slice(0, 24); }
  function addTag(raw) {
    const record = currentRecord(); if (!record) return; const tag = cleanTag(raw); if (!tag) return;
    if (record.tags.some(item => normalize(item) === normalize(tag))) { toast('这个标签已经存在'); els.tagInput.select(); return; }
    record.tags.push(tag); persistRecord(record); els.tagInput.value = ''; renderAll(); fillDetail(record, false); renderRecommendations(record); toast(`已添加标签 #${tag}`, 'success');
  }
  function removeTag(tag) { const record = currentRecord(); if (!record) return; record.tags = record.tags.filter(item => item !== tag); persistRecord(record); renderAll(); fillDetail(record, false); renderRecommendations(record); }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch { const area = document.createElement('textarea'); area.value = text; area.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(area); area.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ } area.remove(); return ok; }
  }
  async function openActiveFile() {
    const record = currentRecord(); if (!record || record.isDemo) return;
    const token = new URLSearchParams(location.search).get('bridge'); if (!/^https?:$/.test(location.protocol) || !token) { toast('请通过「启动拾集.cmd」打开，才能调用系统默认应用', 'error'); return; }
    const original = els.openFileBtn.innerHTML; els.openFileBtn.disabled = true; els.openFileBtn.innerHTML = `${icon('refresh')} 正在交给默认应用…`;
    try {
      if (record.isBackend) {
        const result = await apiRequest('/api/open', { method: 'POST', params: { id: record.id } }); if (!result.ok) throw new Error(result.error || '本机后端无法打开文件');
        toast(`已用系统默认应用打开原文件「${record.name}」`, 'success'); return;
      }
      let file = record._file; if (!file) file = await record._handle.getFile();
      const response = await fetch(`/api/open?token=${encodeURIComponent(token)}&filename=${encodeURIComponent(record.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      const result = await response.json().catch(() => ({})); if (!response.ok || !result.ok) throw new Error(result.error || '本机桥接服务不可用');
      toast(`已用系统默认应用打开「${record.name}」`, 'success');
    } catch (error) { console.error(error); toast(`系统默认应用启动失败：${error.message || '请重新运行启动脚本'}`, 'error'); }
    finally { els.openFileBtn.innerHTML = original; els.openFileBtn.disabled = !!currentRecord()?.isDemo; }
  }
  async function downloadActiveFile() { const record = currentRecord(); if (!record || record.isDemo) return; try { const url = await getObjectUrl(record); const link = document.createElement('a'); link.href = url; link.download = record.name; document.body.appendChild(link); link.click(); link.remove(); toast('已生成文件副本', 'success'); } catch { toast('无法下载这个文件', 'error'); } }

  /* ---------- Tag manager ---------- */
  function openTagManager() { if (!state.records.length) { toast('载入文件后即可管理标签'); return; } state.editingTag = null; renderTagManager(); els.tagDialog.showModal(); }
  function renderTagManager() {
    const tags = tagCounts(); els.tagManagerSummary.textContent = `${tags.length} 个标签 · ${state.records.length} 个文件`;
    if (!tags.length) { els.tagManagerList.innerHTML = '<div class="dialog-empty">还没有标签，打开任意文件添加第一个标签。</div>'; return; }
    els.tagManagerList.innerHTML = tags.map(([tag, count]) => {
      if (state.editingTag === tag) return `<div class="tag-manager-row" data-tag-row="${escapeHtml(tag)}"><input class="rename-input" value="${escapeHtml(tag)}" maxlength="24" aria-label="新标签名称"><div class="rename-actions"><button class="rename-save" data-manager="save">保存</button><button class="rename-cancel" data-manager="cancel">取消</button></div></div>`;
      return `<div class="tag-manager-row" data-tag-row="${escapeHtml(tag)}"><div class="tag-manager-name"><strong>#${escapeHtml(tag)}</strong><span>${count} 个文件正在使用</span></div><button class="icon-button" data-manager="rename" title="重命名" aria-label="重命名 ${escapeHtml(tag)}">${icon('edit')}</button><button class="icon-button delete" data-manager="delete" title="删除" aria-label="删除 ${escapeHtml(tag)}">${icon('trash')}</button></div>`;
    }).join('');
    if (state.editingTag) { const input = $('.rename-input', els.tagManagerList); if (input) { input.focus(); input.select(); } }
  }
  function saveTagRename() {
    const oldTag = state.editingTag; if (!oldTag) return; const input = $('.rename-input', els.tagManagerList); const next = cleanTag(input?.value); if (!next) { toast('标签名称不能为空', 'error'); input?.focus(); return; }
    if (next !== oldTag) {
      for (const record of state.records) { const found = record.tags.some(tag => normalize(tag) === normalize(oldTag)); if (!found) continue; record.tags = record.tags.filter(tag => normalize(tag) !== normalize(oldTag)); if (!record.tags.some(tag => normalize(tag) === normalize(next))) record.tags.push(next); persistRecord(record); }
      if (state.tagFilter === oldTag) state.tagFilter = next;
    }
    state.editingTag = null; renderTagManager(); renderAll(); toast(next === oldTag ? '标签名称未改变' : `标签已重命名为 #${next}`, 'success');
  }
  function deleteTag(tag) {
    const affected = state.records.filter(record => record.tags.includes(tag)).length; if (!window.confirm(`删除标签 #${tag}？\n将从 ${affected} 个文件中移除，文件本身不会受到影响。`)) return;
    for (const record of state.records) { const before = record.tags.length; record.tags = record.tags.filter(item => item !== tag); if (record.tags.length !== before) persistRecord(record); }
    if (state.tagFilter === tag) state.tagFilter = null; renderTagManager(); renderAll(); toast(`已删除标签 #${tag}`, 'success');
  }

  /* ---------- Fixed-folder backend mode ---------- */
  function bridgeSessionToken() { return new URLSearchParams(location.search).get('bridge') || ''; }
  function apiUrl(path, params = {}) {
    const url = new URL(path, location.origin); url.searchParams.set('token', bridgeSessionToken()); for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value); return `${url.pathname}${url.search}`;
  }
  async function apiRequest(path, options = {}) {
    const { params = {}, ...fetchOptions } = options; const response = await fetch(apiUrl(path, params), fetchOptions); const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok === false) throw new Error(result.error || `本机后端请求失败 (${response.status})`); return result;
  }
  function applyBackendConfig(config) {
    state.backendConfig = config; state.minFileSizeValue = Math.max(0, Number(config.minFileSize.value) || 0); state.minFileSizeUnit = ['KB', 'MB', 'GB'].includes(config.minFileSize.unit) ? config.minFileSize.unit : 'KB'; els.minSizeInput.value = String(state.minFileSizeValue); els.sizeUnit.value = state.minFileSizeUnit; updateSizeSettingHelp();
  }
  function applyBackendLibrary(library, reset = true) {
    const records = library.files.map(raw => ({ ...raw, tags: Array.isArray(raw.tags) ? [...raw.tags] : [KINDS[raw.kind].label], creditAuthor: normalizeCreditList(raw.creditAuthor), creditCharacter: normalizeCreditList(raw.creditCharacter), creditWork: normalizeCreditList(raw.creditWork), isBackend: true }));
    state.backendMode = true; state.backendRootPath = library.rootPath || state.backendRootPath || ''; state.records = records; state.recordMap = new Map(records.map(record => [record.id, record])); state.sourceType = 'backend'; state.sourceName = library.rootName; state.directories = new Set([library.rootName]); state.directoryCount = library.directoryCount || 1; state.canWriteSidecar = true; state.sidecarWriteError = false;
    if (reset) { state.view = 'all'; state.tagFilter = null; state.creditFilter = null; state.query = ''; state.activeId = null; state.showAllTags = false; state.page = 0; els.searchInput.value = ''; els.searchBox.classList.remove('has-query'); }
    clearPreviewCache(); els.backendGate.hidden = true; els.backendGate.classList.remove('is-error'); els.app.hidden = false; els.app.inert = false; els.app.removeAttribute('aria-hidden'); els.onboarding.hidden = true; els.reconnectBanner.hidden = true; els.libraryView.hidden = false; els.sourcePill.hidden = false; els.sourcePill.classList.remove('is-demo'); els.sourcePillText.textContent = library.rootName || '固定媒体目录'; els.libraryEyebrow.textContent = '本机后端 · 固定目录';
    const addLabel = $('span', els.addDirectoryBtn); if (addLabel) addLabel.textContent = '选择目录'; els.addDirectoryBtn.title = '在本机程序提供的目录浏览器中选择固定资料目录'; els.rescanBtn.hidden = false; els.rescanBtn.title = `重新扫描当前固定目录：${library.rootPath || state.backendConfig?.rootFolder || ''}`;
    updateSidecarUI(); renderAll();
    if (reset) { const deepLinkId = detailIdFromHash(); if (deepLinkId && state.recordMap.has(deepLinkId)) openDetail(deepLinkId, { pushHistory: false }); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  }
  async function initBackendMode() {
    if (!/^https?:$/.test(location.protocol)) return { ok: false, reason: 'file' };
    if (!bridgeSessionToken()) return { ok: false, reason: 'authorization' };
    try {
      const result = await apiRequest('/api/config'); if (!result.library) return { ok: false, reason: 'response' };
      state.backendMode = true; applyBackendConfig(result.config); applyBackendLibrary(result.library, true);
      if (!result.library.rootExists) toast(`固定目录不存在：${result.library.rootPath}`, 'error');
      else if (result.library.ignoredSmall) toast(`本机程序已忽略 ${result.library.ignoredSmall} 个小文件（阈值 ${sizeThresholdLabel()}）`);
      return { ok: true };
    } catch (error) { console.warn('无法连接拾集本机程序', error); state.backendMode = false; return { ok: false, reason: 'connection', error }; }
  }
  function showBackendGate(result = {}) {
    state.backendMode = false; els.backendGate.hidden = false; els.backendGate.classList.toggle('is-error', result.reason !== 'connecting'); els.app.hidden = true; els.app.inert = true; els.app.setAttribute('aria-hidden', 'true');
    if (result.reason === 'file' || result.reason === 'authorization') {
      els.backendGateTitle.textContent = '请从本机程序启动拾集';
      els.backendGateText.textContent = '当前直接打开了网页文件，浏览器不会读取任何本地媒体。双击启动程序后，固定的资料目录、标签和配置会由本机后端统一载入。';
      els.backendRetryBtn.hidden = result.reason === 'file';
    } else if (result.reason === 'connection') {
      els.backendGateTitle.textContent = '没有连接到本机程序';
      els.backendGateText.textContent = '本机服务可能已经退出，或本次启动令牌已经失效。请重新双击「启动拾集.cmd」，再由它打开页面。';
      els.backendRetryBtn.hidden = false;
    } else {
      els.backendGateTitle.textContent = '正在连接本机程序';
      els.backendGateText.textContent = '正在读取固定目录和配置，网页只负责显示本机程序返回的媒体与索引。';
      els.backendRetryBtn.hidden = true;
    }
  }
  async function updateBackendConfig(snapshot = { value: state.minFileSizeValue, unit: state.minFileSizeUnit }) {
    try {
      const result = await apiRequest('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ minFileSize: { value: snapshot.value, unit: snapshot.unit } }) });
      applyBackendConfig(result.config); applyBackendLibrary(result.library, false); toast(`配置已写入 shiji.config.json：忽略小于 ${sizeThresholdLabel()} 的媒体`, 'success');
    } catch (error) { console.error(error); if (state.backendConfig) applyBackendConfig(state.backendConfig); toast(`更新后端配置失败：${error.message}`, 'error'); }
  }
  function queueBackendConfigUpdate(snapshot) {
    state.backendConfigQueue = (state.backendConfigQueue || Promise.resolve()).catch(() => {}).then(() => updateBackendConfig(snapshot));
    return state.backendConfigQueue;
  }
  function renderFolderPicker(listing) {
    const directories = Array.isArray(listing.directories) ? listing.directories : [];
    els.folderDialogPath.textContent = listing.path || '此电脑'; els.folderDialogPath.title = listing.path || '磁盘列表';
    els.folderDialogUp.disabled = !listing.path;
    els.folderDialogSelect.disabled = !listing.path;
    els.folderDialogList.innerHTML = directories.length ? directories.map(item => `<button type="button" class="folder-option" data-folder-path="${escapeHtml(item.path)}"><span><svg><use href="#${item.detail === 'Folder' ? 'i-folder' : 'i-box'}"></use></svg></span><span><strong>${escapeHtml(item.name)}</strong><small>${item.detail === 'Folder' ? '文件夹 · 点击进入' : `${escapeHtml(DRIVE_TYPE_LABELS[item.detail] || item.detail)}`}</small></span></button>`).join('') : '<div class="folder-dialog-empty">这个文件夹里没有子文件夹，可以直接选择当前文件夹。</div>';
    els.folderDialogError.hidden = true;
  }
  async function loadFolderPicker(path = '') {
    els.folderDialogError.hidden = true; els.folderDialogList.innerHTML = '<div class="folder-dialog-empty">正在读取本机文件夹…</div>'; els.folderDialogSelect.disabled = true;
    try {
      const result = await apiRequest('/api/folders', { params: path ? { path } : {} });
      const listing = result.listing; state.folderPickerPath = listing.path || ''; state.folderPickerParent = listing.parent || '';
      renderFolderPicker(listing);
    } catch (error) {
      if (path) { await loadFolderPicker(''); return; }
      els.folderDialogList.innerHTML = ''; els.folderDialogError.hidden = false; els.folderDialogError.textContent = `读取目录失败：${error.message || '本机程序不可用'}`; els.folderDialogUp.disabled = true; els.folderDialogSelect.disabled = true;
    }
  }
  function openFolderPicker() {
    if (state.busy || !state.backendMode) return;
    state.folderPickerPath = state.backendRootPath || ''; state.folderPickerParent = '';
    els.folderDialog.showModal(); loadFolderPicker(state.folderPickerPath);
  }
  async function confirmFolderSelection() {
    const selectedPath = state.folderPickerPath; if (!selectedPath || state.busy) return;
    els.folderDialog.close(); beginScan('本机后端正在保存目录并扫描文件…');
    try {
      const result = await apiRequest('/api/select-folder', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: selectedPath }) });
      if (!result.library) throw new Error('本机程序没有返回新的资料库');
      if (location.hash) history.replaceState(null, '', `${location.pathname}${location.search}`);
      applyBackendConfig(result.config); applyBackendLibrary(result.library, true);
      toast(`已选择「${result.library.rootName}」，目录已写入配置并重新扫描`, 'success');
    } catch (error) { console.error(error); toast(`选择目录失败：${error.message || '请重新运行启动脚本'}`, 'error'); }
    finally { endScan(); }
  }
  async function rescanBackend() {
    if (state.busy) return; beginScan('本机后端正在重新扫描固定目录…');
    try { const result = await apiRequest('/api/rescan', { method: 'POST' }); applyBackendLibrary(result.library, false); toast(`重新扫描完成，发现 ${result.library.files.length} 个媒体文件`, 'success'); }
    catch (error) { console.error(error); toast(`后端扫描失败：${error.message}`, 'error'); }
    finally { endScan(); }
  }
  async function handlePrimaryDirectoryAction() { if (state.backendMode) openFolderPicker(); }

  /* ---------- Events ---------- */
  function updateSizeSettingHelp() {
    const label = sizeThresholdLabel();
    els.sizeSettingHelp.textContent = state.backendMode ? `当前 ${label}；由本机程序按配置重新扫描。` : '默认 1024 KB；连接本机程序后可修改并自动记忆。';
  }
  async function applyMinSizeSetting() {
    let value = Number(els.minSizeInput.value); if (!Number.isFinite(value)) value = 0; value = Math.min(1000000000, Math.max(0, value));
    const unit = ['KB', 'MB', 'GB'].includes(els.sizeUnit.value) ? els.sizeUnit.value : 'KB'; state.minFileSizeValue = value; state.minFileSizeUnit = unit; els.minSizeInput.value = String(value); els.sizeUnit.value = unit; updateSizeSettingHelp();
    if (state.backendMode) { await queueBackendConfigUpdate({ value, unit }); return; }
    showBackendGate({ reason: location.protocol === 'file:' ? 'file' : 'connection' });
  }
  async function enableFolderSidecar() {
    if (!(await requestSidecarWritePermission(true))) { toast('未获得文件夹写入权限，标签会继续保存在当前浏览器', 'error'); return; }
    state.sidecarDirty = true; await flushSidecar();
    if (state.canWriteSidecar && !state.sidecarWriteError) toast('标签索引已写入文件夹', 'success');
    else toast('写入文件夹失败，标签已保存在当前浏览器', 'error');
  }
  function changeLibraryPage(nextPage) {
    const pageCount = Math.max(1, Math.ceil(state.totalResults / state.pageSize)); const next = Math.min(pageCount - 1, Math.max(0, nextPage));
    if (next === state.page) return false; clearPreviewCache(); state.page = next; renderLibrary(); window.scrollTo({ top: Math.max(0, els.libraryView.offsetTop - 76), behavior: 'smooth' }); return true;
  }
  function resetFilters() { state.query = ''; state.tagFilter = null; state.creditFilter = null; state.view = 'all'; state.page = 0; els.searchInput.value = ''; els.searchBox.classList.remove('has-query'); clearPreviewCache(); renderAll(); }
  function navigateToTaxonomy(type, field, value, toggle = false) {
    if (type === 'credit') {
      if (!CREDIT_FIELDS[field] || !cleanCreditValue(value)) return;
      const alreadyActive = state.creditFilter?.field === field && normalize(state.creditFilter.value) === normalize(value) && !state.tagFilter;
      state.creditFilter = toggle && alreadyActive ? null : { field, value: cleanCreditValue(value) };
      state.tagFilter = null;
    } else {
      const tag = cleanTag(value); if (!tag) return;
      const alreadyActive = !!state.tagFilter && normalize(state.tagFilter) === normalize(tag) && !state.creditFilter;
      state.tagFilter = toggle && alreadyActive ? null : tag;
      state.creditFilter = null;
    }
    state.view = 'all'; state.query = ''; state.page = 0; els.searchInput.value = ''; els.searchBox.classList.remove('has-query'); clearPreviewCache();
    if (!els.detailPage.hidden) {
      hideDetailPage();
      if (history.state && history.state.shijiDetail) history.back(); else if (location.hash) history.replaceState(null, '', `${location.pathname}${location.search}`);
    }
    closeSidebar(); renderAll(); window.scrollTo({ top: Math.max(0, els.libraryView.offsetTop - 76), behavior: 'smooth' });
  }
  function closeSidebar() { els.app.classList.remove('sidebar-open'); }
  function bindEvents() {
    els.addDirectoryBtn.addEventListener('click', handlePrimaryDirectoryAction); els.heroAddBtn.addEventListener('click', handlePrimaryDirectoryAction); els.demoBtn.addEventListener('click', loadDemo);
    els.rescanBtn.addEventListener('click', rescanBackend);
    els.backendRetryBtn.addEventListener('click', async () => { els.backendRetryBtn.disabled = true; showBackendGate({ reason: 'connecting' }); const result = await initBackendMode(); els.backendRetryBtn.disabled = false; if (!result.ok) showBackendGate(result); });
    els.backendCopyCommand.addEventListener('click', async () => { toast(await copyText('启动拾集.cmd') ? '启动文件名已复制' : '请到项目根目录双击启动拾集.cmd', 'success'); });
    els.folderDialogClose.addEventListener('click', () => els.folderDialog.close()); els.folderDialogCancel.addEventListener('click', () => els.folderDialog.close()); els.folderDialogSelect.addEventListener('click', confirmFolderSelection);
    els.folderDialogUp.addEventListener('click', () => loadFolderPicker(state.folderPickerParent || ''));
    els.folderDialogList.addEventListener('click', event => { const option = event.target.closest('[data-folder-path]'); if (option) loadFolderPicker(option.dataset.folderPath || ''); });
    els.folderDialog.addEventListener('click', event => { if (event.target === els.folderDialog) els.folderDialog.close(); });
    els.minSizeInput.addEventListener('change', applyMinSizeSetting); els.sizeUnit.addEventListener('change', applyMinSizeSetting);
    $('.hero-visual').addEventListener('click', event => { if (!event.target.closest('.floating-file')) handlePrimaryDirectoryAction(); });
    els.menuButton.addEventListener('click', () => els.app.classList.add('sidebar-open')); els.sidebarClose.addEventListener('click', closeSidebar); els.mobileScrim.addEventListener('click', closeSidebar);
    $('#brandHome').addEventListener('click', event => { event.preventDefault(); closeSidebar(); if (state.records.length) { resetFilters(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
    $('.side-nav').addEventListener('click', event => { const button = event.target.closest('[data-view]'); if (!button) return; state.view = button.dataset.view; if (state.view === 'all') { state.tagFilter = null; state.creditFilter = null; } state.page = 0; clearPreviewCache(); closeSidebar(); renderAll(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    els.sidebarTags.addEventListener('click', event => { const more = event.target.closest('[data-tag-more]'); if (more) { state.showAllTags = !state.showAllTags; savePrefs(); renderSidebar(); return; } const button = event.target.closest('[data-tag]'); if (!button) return; navigateToTaxonomy('tag', '', button.dataset.tag, true); });
    els.manageTagsBtn.addEventListener('click', openTagManager);
    let searchTimer;
    els.searchInput.addEventListener('input', () => { state.query = els.searchInput.value; els.searchBox.classList.toggle('has-query', !!state.query); clearTimeout(searchTimer); searchTimer = setTimeout(() => { if (state.records.length) { state.page = 0; clearPreviewCache(); renderAll(); } }, 140); });
    els.searchInput.addEventListener('keydown', event => { if (event.key === 'Escape' && state.query) { event.preventDefault(); state.query = ''; state.page = 0; els.searchInput.value = ''; els.searchBox.classList.remove('has-query'); clearPreviewCache(); renderAll(); } });
    els.searchClear.addEventListener('click', () => { state.query = ''; state.page = 0; els.searchInput.value = ''; els.searchBox.classList.remove('has-query'); clearPreviewCache(); renderAll(); els.searchInput.focus(); });
    els.sortSelect.addEventListener('change', () => { state.sort = els.sortSelect.value; state.page = 0; savePrefs(); clearPreviewCache(); renderLibrary(); });
    els.viewToggle.addEventListener('click', event => { const button = event.target.closest('[data-mode]'); if (!button) return; state.mode = button.dataset.mode; savePrefs(); renderResults(); });
    els.filterBar.addEventListener('click', event => { const button = event.target.closest('[data-clear]'); if (!button) return; const kind = button.dataset.clear; if (kind === 'query') { state.query = ''; els.searchInput.value = ''; els.searchBox.classList.remove('has-query'); } if (kind === 'tag') state.tagFilter = null; if (kind === 'credit') state.creditFilter = null; if (kind === 'view') state.view = 'all'; state.page = 0; clearPreviewCache(); renderAll(); });
    els.emptyResetBtn.addEventListener('click', resetFilters);
    els.resultsGrid.addEventListener('click', event => { const taxonomy = event.target.closest('[data-nav-type]'); if (taxonomy) { event.stopPropagation(); navigateToTaxonomy(taxonomy.dataset.navType, taxonomy.dataset.navField || '', taxonomy.dataset.navValue || ''); return; } const fav = event.target.closest('[data-action="favorite"]'); if (fav) { event.stopPropagation(); toggleFavorite(state.recordMap.get(fav.dataset.id)); return; } const card = event.target.closest('[data-file-id]'); if (card) openDetail(card.dataset.fileId); });
    els.pagination.addEventListener('click', event => { const button = event.target.closest('[data-page]'); if (!button || button.disabled) return; const action = button.dataset.page; if (action === 'prev') changeLibraryPage(state.page - 1); else if (action === 'next') changeLibraryPage(state.page + 1); else if (action === 'jump') { const input = $('[data-page-jump]', els.pagination); const target = Number(input?.value); if (!Number.isFinite(target) || target < 1) { toast('请输入要跳转的页数', 'error'); input?.focus(); return; } changeLibraryPage(Math.floor(target) - 1); } });
    els.pagination.addEventListener('change', event => {
      if (event.target.matches('[data-page-size]')) { const size = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(Number(event.target.value) || DEFAULT_PAGE_SIZE))); state.pageSize = size; state.page = 0; savePrefs(); clearPreviewCache(); renderLibrary(); return; }
      if (event.target.matches('[data-page-jump]')) { const target = Number(event.target.value); if (Number.isFinite(target) && target >= 1) changeLibraryPage(Math.floor(target) - 1); }
    });
    els.pagination.addEventListener('keydown', event => { if (event.key === 'Enter' && event.target.matches('[data-page-jump]')) { event.preventDefault(); const target = Number(event.target.value); if (Number.isFinite(target) && target >= 1) changeLibraryPage(Math.floor(target) - 1); else toast('请输入要跳转的页数', 'error'); } });
    els.resultsGrid.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-file-id]')) { event.preventDefault(); openDetail(event.target.dataset.fileId); } });
    els.resultsGrid.addEventListener('mouseover', event => { const card = event.target.closest('[data-file-id]'); if (!card) return; const video = $('video', card); if (video && video.readyState >= 1) video.play().catch(() => {}); });
    els.resultsGrid.addEventListener('mouseout', event => { const card = event.target.closest('[data-file-id]'); if (!card || card.contains(event.relatedTarget)) return; const video = $('video', card); if (video) { video.pause(); try { video.currentTime = .1; } catch { /* ignore */ } } });
    els.detailClose.addEventListener('click', closeDetail); els.backToLibraryBtn.addEventListener('click', closeDetail); els.detailBrand.addEventListener('click', event => { event.preventDefault(); closeDetail(); });
    els.detailFavorite.addEventListener('click', () => toggleFavorite(currentRecord()));
    els.detailPreview.addEventListener('click', event => { const control = event.target.closest('[data-preview-zoom]'); if (!control) return; const action = control.dataset.previewZoom; if (action === 'fit') setPreviewZoom(1, true); else setPreviewZoom(state.previewZoom + (action === 'in' ? .25 : -.25)); });
    els.detailPreview.addEventListener('dblclick', event => { if (!event.target.closest('.zoom-image')) return; setPreviewZoom(state.previewZoom === 1 ? 2 : 1, state.previewZoom !== 1); });
    els.detailPreview.addEventListener('wheel', event => { if (!event.ctrlKey || !event.target.closest('.zoom-stage')) return; event.preventDefault(); setPreviewZoom(state.previewZoom + (event.deltaY < 0 ? .15 : -.15)); }, { passive: false });
    els.detailPath.addEventListener('click', async () => { const record = currentRecord(); if (record) toast(await copyText(record.path) ? '完整路径已复制' : '复制失败，请手动选择路径', 'success'); });
    els.detailTags.addEventListener('click', event => { const taxonomy = event.target.closest('[data-nav-type]'); if (taxonomy) { navigateToTaxonomy(taxonomy.dataset.navType, taxonomy.dataset.navField || '', taxonomy.dataset.navValue || ''); return; } const toggle = event.target.closest('[data-toggle-tags]'); if (toggle) { state.detailTagsExpanded = !state.detailTagsExpanded; els.detailTags.innerHTML = detailTagsMarkup(currentRecord()); return; } const button = event.target.closest('[data-remove-tag]'); if (button) removeTag(button.dataset.removeTag); });
    els.creditFields.addEventListener('click', event => { const remove = event.target.closest('[data-remove-credit]'); if (remove) { removeCreditValue(remove.dataset.removeCredit, remove.dataset.creditValue || ''); return; } const taxonomy = event.target.closest('[data-nav-type]'); if (taxonomy) navigateToTaxonomy(taxonomy.dataset.navType, taxonomy.dataset.navField || '', taxonomy.dataset.navValue || ''); });
    els.creditFields.addEventListener('input', event => { if (!event.target.matches('.credit-input')) return; els.creditSaveStatus.className = 'credit-save-status is-saving'; els.creditSaveStatus.innerHTML = '<span></span>按回车、逗号或离开输入框后保存'; });
    els.creditFields.addEventListener('keydown', event => { const input = event.target.closest('.credit-input'); if (!input) return; if (['Enter', ',', '，', ';', '；'].includes(event.key)) { event.preventDefault(); addCreditValues(input.dataset.field, input.value); } else if (event.key === 'Backspace' && !input.value) { const record = currentRecord(); const values = record ? creditValues(record, input.dataset.field) : []; if (values.length) removeCreditValue(input.dataset.field, values[values.length - 1]); } else if (event.key === 'Escape') { input.value = ''; fillDetail(currentRecord(), false); } });
    els.creditFields.addEventListener('focusout', event => { const input = event.target.closest('.credit-input'); if (input?.value.trim()) addCreditValues(input.dataset.field, input.value); });
    els.recommendations.addEventListener('click', event => { const taxonomy = event.target.closest('[data-nav-type]'); if (taxonomy) { event.stopPropagation(); navigateToTaxonomy(taxonomy.dataset.navType, taxonomy.dataset.navField || '', taxonomy.dataset.navValue || ''); return; } const fav = event.target.closest('[data-action="favorite"]'); if (fav) { event.stopPropagation(); toggleFavorite(state.recordMap.get(fav.dataset.id)); renderRecommendations(currentRecord()); return; } const card = event.target.closest('[data-file-id]'); if (card) openDetail(card.dataset.fileId); });
    els.recommendations.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-file-id]')) { event.preventDefault(); openDetail(event.target.dataset.fileId); } });
    els.addTagBtn.addEventListener('click', () => addTag(els.tagInput.value)); els.tagInput.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); addTag(els.tagInput.value); } });
    els.noteInput.addEventListener('input', () => { const record = currentRecord(); if (!record) return; record.note = els.noteInput.value; els.noteStatus.textContent = '保存中…'; clearTimeout(state.noteTimer); state.noteTimer = setTimeout(() => { persistRecord(record); els.noteStatus.textContent = '已保存'; if (state.query && state.activeId === record.id) renderResults(); }, 320); });
    els.openFileBtn.addEventListener('click', openActiveFile); els.downloadFileBtn.addEventListener('click', downloadActiveFile);
    els.tagDialogClose.addEventListener('click', () => els.tagDialog.close()); els.tagDialogDone.addEventListener('click', () => els.tagDialog.close()); els.tagDialog.addEventListener('click', event => { if (event.target === els.tagDialog) els.tagDialog.close(); });
    els.tagManagerList.addEventListener('click', event => { const row = event.target.closest('[data-tag-row]'); if (!row) return; const tag = row.dataset.tagRow; const button = event.target.closest('[data-manager]'); if (!button) return; const action = button.dataset.manager; if (action === 'rename') { state.editingTag = tag; renderTagManager(); } if (action === 'cancel') { state.editingTag = null; renderTagManager(); } if (action === 'save') saveTagRename(); if (action === 'delete') deleteTag(tag); });
    els.tagManagerList.addEventListener('keydown', event => { if (!event.target.matches('.rename-input')) return; if (event.key === 'Enter') { event.preventDefault(); saveTagRename(); } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); state.editingTag = null; renderTagManager(); } });
    document.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !els.folderDialog.open) { event.preventDefault(); els.searchInput.focus(); els.searchInput.select(); } else if (event.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) && !els.tagDialog.open && !els.folderDialog.open && els.detailPage.hidden) { event.preventDefault(); els.searchInput.focus(); } if (event.key === 'Escape' && !els.tagDialog.open && !els.folderDialog.open) { if (!els.detailPage.hidden) closeDetail(); else closeSidebar(); } });
    document.addEventListener('keydown', event => { const record = currentRecord(); if (!record || record.kind !== 'image' || els.detailPage.hidden || els.tagDialog.open || els.folderDialog.open || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return; if (event.key === '+' || event.key === '=') { event.preventDefault(); setPreviewZoom(state.previewZoom + .25); } else if (event.key === '-') { event.preventDefault(); setPreviewZoom(state.previewZoom - .25); } else if (event.key === '0') { event.preventDefault(); setPreviewZoom(1, true); } });
    window.addEventListener('popstate', () => { const id = detailIdFromHash(); if (id && state.recordMap.has(id)) openDetail(id, { pushHistory: false }); else hideDetailPage(); });
    window.addEventListener('dragover', event => { if ([...(event.dataTransfer?.types || [])].includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'none'; } });
    window.addEventListener('drop', event => { if ([...(event.dataTransfer?.types || [])].includes('Files')) { event.preventDefault(); if (state.backendMode) toast('固定目录由本机程序管理；请把文件放入配置指定的文件夹后点击“重新扫描”'); } });
    window.addEventListener('beforeunload', () => { clearPreviewCache(); });
  }

  function init() {
    state.mode = state.prefs.mode === 'list' ? 'list' : 'grid'; state.sort = ['modified-desc', 'name-asc', 'size-desc', 'modified-asc', 'relevance'].includes(state.prefs.sort) ? state.prefs.sort : 'modified-desc'; state.showAllTags = !!state.prefs.showAllTags;
    const savedPageSize = Number(state.prefs.pageSize); state.pageSize = Number.isFinite(savedPageSize) ? Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(savedPageSize))) : DEFAULT_PAGE_SIZE;
    state.minFileSizeValue = 1024; state.minFileSizeUnit = 'KB'; els.minSizeInput.value = '1024'; els.sizeUnit.value = 'KB'; updateSizeSettingHelp(); updateSidecarUI();
    els.sortSelect.value = state.sort;
    bindEvents();
    showBackendGate({ reason: 'connecting' });
    initBackendMode().then(result => { if (!result.ok) showBackendGate(result); });
  }
  init();
})();
