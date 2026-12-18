// Side Panel Controller v3.0.0 — IndexedDB 24-image gallery, 2D X/Y offset & 50-200% zoom scale,
// hide inner text, multi-slot eye toggles & webpage hover highlight, batch similar-element replacement,
// original asset extractor, interactive split-slider compare, Before/After side-by-side PNG export, and JSON presets.

const MAX_GALLERY_ITEMS = globalThis.WPImageDB?.MAX_GALLERY_ITEMS || 24;
const MAX_SLOTS = 8;

const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const emptyState = document.getElementById('empty-state');
const previewState = document.getElementById('preview-state');
const previewImg = document.getElementById('preview-img');
const fileNameEl = document.getElementById('file-name');
const imageMetaEl = document.getElementById('image-meta');
const domainBadge = document.getElementById('domain-badge');
const versionBtn = document.getElementById('version-btn');
const updateBanner = document.getElementById('update-banner');
const updateTitle = document.getElementById('update-title');
const updateHint = document.getElementById('update-hint');
const autoUpdateBtn = document.getElementById('auto-update-btn');

const galleryWrap = document.getElementById('gallery-wrap');
const galleryCountEl = document.getElementById('gallery-count');
const clearGalleryBtn = document.getElementById('clear-gallery-btn');
const galleryStrip = document.getElementById('gallery-strip');
const urlInput = document.getElementById('url-input');
const urlLoadBtn = document.getElementById('url-load-btn');

const presetFileInput = document.getElementById('preset-file-input');
const importPresetBtn = document.getElementById('import-preset-btn');
const exportPresetBtn = document.getElementById('export-preset-btn');
const addSlotBtn = document.getElementById('add-slot-btn');
const slotBar = document.getElementById('slot-bar');
const modeAutoDesc = document.getElementById('mode-auto-desc');
const modePickedPanel = document.getElementById('mode-picked-panel');
const modeKeywordPanel = document.getElementById('mode-keyword-panel');
const pickElementBtn = document.getElementById('pick-element-btn');
const pickBtnText = document.getElementById('pick-btn-text');
const pickedInfo = document.getElementById('picked-info');
const targetMetaBar = document.getElementById('target-meta-bar');
const targetSizeText = document.getElementById('target-size-text');
const copySizeBtn = document.getElementById('copy-size-btn');
const extractOrigBtn = document.getElementById('extract-orig-btn');
const similarBatchRow = document.getElementById('similar-batch-row');
const matchSimilarToggle = document.getElementById('match-similar-toggle');
const matchSimilarLabel = document.getElementById('match-similar-label');
const keywordInput = document.getElementById('keyword-input');

const resetTransformBtn = document.getElementById('reset-transform-btn');
const posXSlider = document.getElementById('pos-x-slider');
const posXVal = document.getElementById('pos-x-val');
const posYSlider = document.getElementById('pos-y-slider');
const posYVal = document.getElementById('pos-y-val');
const scaleSlider = document.getElementById('scale-slider');
const scaleVal = document.getElementById('scale-val');
const dimSlider = document.getElementById('dim-slider');
const dimVal = document.getElementById('dim-val');
const useFillColorToggle = document.getElementById('use-fill-color');
const fillColorPicker = document.getElementById('fill-color-picker');
const sampleEdgeBtn = document.getElementById('sample-edge-btn');

const hideTextToggle = document.getElementById('hide-text-toggle');
const fixedBgToggle = document.getElementById('fixed-bg-toggle');
const pathScopeToggle = document.getElementById('path-scope-toggle');
const autoApplyToggle = document.getElementById('auto-apply-toggle');

const applyBtn = document.getElementById('apply-btn');
const restoreBtn = document.getElementById('restore-btn');
const compareBtn = document.getElementById('compare-btn');
const splitCompareBtn = document.getElementById('split-compare-btn');
const sideBySideBtn = document.getElementById('side-by-side-btn');
const copyShotBtn = document.getElementById('copy-shot-btn');
const downloadShotBtn = document.getElementById('download-shot-btn');
const statusBar = document.getElementById('status-bar');
const statusText = document.getElementById('status-text');
const cycleLayerBtn = document.getElementById('cycle-layer-btn');

let galleryIndex = [];
let activeImageId = '';
let activeScopeKey = '';
let activeHostname = '';
let slots = [createDefaultSlot('slot-1', 1)];
let activeSlotId = 'slot-1';
let isAppliedOnCurrentTab = false;
let isSplitActive = false;
let totalDetectedCandidates = 0;
let liveSliderRaf = 0;
let isSavingGalleryLocally = false;
let latestDownloadUrl =
  'https://github.com/workmao888-boop/wallpaper-replacer-extension/archive/refs/heads/main.zip';

let isDiskManifestAlreadyUpdated = false;
let lastSilentUpdateCheckAt = 0;

// --- IndexedDB 儲存擴充功能資料夾授權 Handle（選過一次資料夾後，下次更新無需重選） ---

function openUpdaterDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('wp_extension_updater_db', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('handles')) {
        db.createObjectStore('handles');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getSavedExtDirHandle() {
  try {
    const db = await openUpdaterDb();
    return await new Promise((resolve) => {
      const tx = db.transaction('handles', 'readonly');
      const req = tx.objectStore('handles').get('ext_dir');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function saveExtDirHandle(handle) {
  try {
    const db = await openUpdaterDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('handles', 'readwrite');
      tx.objectStore('handles').put(handle, 'ext_dir');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

async function clearSavedExtDirHandle() {
  try {
    const db = await openUpdaterDb();
    await new Promise((resolve) => {
      const tx = db.transaction('handles', 'readwrite');
      tx.objectStore('handles').delete('ext_dir');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

async function resolveValidExtensionSubdir(dirHandle) {
  const checkManifestIn = async (h) => {
    try {
      const fh = await h.getFileHandle('manifest.json');
      const file = await fh.getFile();
      const parsed = JSON.parse(await file.text());
      if (parsed?.manifest_version === 3 && parsed?.side_panel?.default_path === 'sidepanel/sidepanel.html') {
        return h;
      }
    } catch {}
    return null;
  };

  const direct = await checkManifestIn(dirHandle);
  if (direct) return direct;

  for (const subName of ['wallpaper-replacer-extension-main', 'wallpaper-replacer-extension']) {
    try {
      const sub = await dirHandle.getDirectoryHandle(subName);
      const validSub = await checkManifestIn(sub);
      if (validSub) return validSub;
    } catch {}
  }
  return null;
}

// 純瀏覽器原生 DecompressionStream 解壓縮 GitHub ZIP（免外部腳本、零系統 Gatekeeper 阻擋警告）
async function extractGithubZipBuffer(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const decoder = new TextDecoder('utf-8');

  let eocdPos = -1;
  const minPos = Math.max(0, bytes.length - 65557);
  for (let p = bytes.length - 22; p >= minPos; p--) {
    if (view.getUint32(p, true) === 0x06054b50) {
      eocdPos = p;
      break;
    }
  }
  if (eocdPos === -1) {
    throw new Error('更新包 ZIP 格式無法解析');
  }

  const totalEntries = view.getUint16(eocdPos + 10, true);
  let cdPtr = view.getUint32(eocdPos + 16, true);
  const files = [];

  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(cdPtr, true) !== 0x02014b50) {
      throw new Error('ZIP 目錄標頭損毀');
    }
    const method = view.getUint16(cdPtr + 10, true);
    const compSize = view.getUint32(cdPtr + 20, true);
    const nameLen = view.getUint16(cdPtr + 28, true);
    const extraLen = view.getUint16(cdPtr + 30, true);
    const commentLen = view.getUint16(cdPtr + 32, true);
    const localOffset = view.getUint32(cdPtr + 42, true);

    const rawName = decoder.decode(bytes.subarray(cdPtr + 46, cdPtr + 46 + nameLen));
    cdPtr += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith('/')) continue;
    const slashIdx = rawName.indexOf('/');
    const relPath = slashIdx >= 0 ? rawName.slice(slashIdx + 1) : rawName;
    if (!relPath || relPath.startsWith('.git/') || relPath.includes('..')) continue;

    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error('ZIP 檔案區段標頭損毀');
    }
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compSlice = bytes.subarray(dataStart, dataStart + compSize);

    let contentBytes;
    if (method === 0) {
      contentBytes = compSlice;
    } else if (method === 8) {
      const ds = new DecompressionStream('deflate-raw');
      const decompressedStream = new Blob([compSlice]).stream().pipeThrough(ds);
      const ab = await new Response(decompressedStream).arrayBuffer();
      contentBytes = new Uint8Array(ab);
    } else {
      throw new Error(`不支援的壓縮格式 (${method})`);
    }

    files.push({ relPath, contentBytes });
  }

  return files;
}

async function writeExtractedFilesToDirectory(rootDirHandle, files) {
  const ordered = [
    ...files.filter((f) => f.relPath !== 'manifest.json'),
    ...files.filter((f) => f.relPath === 'manifest.json')
  ];

  for (const { relPath, contentBytes } of ordered) {
    const parts = relPath.split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) continue;

    let curDir = rootDirHandle;
    for (const dirName of parts) {
      curDir = await curDir.getDirectoryHandle(dirName, { create: true });
    }

    const fileHandle = await curDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(contentBytes);
    await writable.close();
  }

  // 自動清理早期 v2.1.x 遺留的外部更新腳本，避免使用者誤點觸發系統安全警告
  const LEGACY_OBSOLETE_FILES = [
    '點我一鍵更新_Mac.command',
    '點我一鍵更新_Windows.bat',
    'update_mac.command',
    'update_windows.bat'
  ];
  for (const legacyName of LEGACY_OBSOLETE_FILES) {
    try {
      await rootDirHandle.removeEntry(legacyName);
    } catch {}
  }
}

async function performInBrowserOneClickUpdate() {
  if (isDiskManifestAlreadyUpdated) {
    await chrome.runtime.sendMessage({ type: 'OPEN_EXT_AND_RELOAD' });
    return;
  }

  let targetDir = null;
  try {
    const saved = await getSavedExtDirHandle();
    if (saved) {
      const perm = await saved.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        targetDir = await resolveValidExtensionSubdir(saved);
      }
    }

    if (!targetDir) {
      const picked = await window.showDirectoryPicker({
        id: 'wp-ext-install-dir',
        mode: 'readwrite'
      });
      targetDir = await resolveValidExtensionSubdir(picked);
      if (!targetDir) {
        await clearSavedExtDirHandle();
        showStatus('所選資料夾內找不到本擴充功能的 manifest.json，請選取擴充功能本身的資料夾', true);
        return;
      }
      await saveExtDirHandle(targetDir);
    }
  } catch (err) {
    if (err?.name === 'AbortError') {
      showStatus('已取消選取更新資料夾');
      return;
    }
    if (err?.name === 'SecurityError') {
      showStatus(
        'Chrome 安全限制無法直接寫入「下載項目 (Downloads)」，請先將擴充功能資料夾移至「桌面」或「文件」並於 chrome://extensions 重新載入，之後即可永久一鍵自動更新！',
        true
      );
      return;
    }
    showStatus(`取得資料夾寫入權限失敗：${err?.message || err}`, true);
    return;
  }

  autoUpdateBtn.disabled = true;
  autoUpdateBtn.textContent = '更新中...';
  try {
    showStatus('正在從 GitHub 下載最新版本並寫入資料夾...');
    const zipResp = await fetch(`${latestDownloadUrl}?t=${Date.now()}`, { cache: 'no-store' });
    if (!zipResp.ok) {
      throw new Error(`下載失敗 (HTTP ${zipResp.status})`);
    }

    const zipBuffer = await zipResp.arrayBuffer();
    const extractedFiles = await extractGithubZipBuffer(zipBuffer);
    if (extractedFiles.length === 0) {
      throw new Error('更新包內容為空');
    }

    await writeExtractedFilesToDirectory(targetDir, extractedFiles);
    await chrome.storage.local.remove('updateInfo');
    showStatus('更新寫入完成！正在自動重新載入擴充功能...');

    await chrome.runtime.sendMessage({ type: 'OPEN_EXT_AND_RELOAD' });
  } catch (err) {
    autoUpdateBtn.disabled = false;
    autoUpdateBtn.textContent = '一鍵自動更新';
    showStatus(`自動更新失敗：${err?.message || err}`, true);
  }
}

function renderUpdateBanner(info) {
  const localVer = chrome.runtime.getManifest().version;
  versionBtn.textContent = `v${localVer}`;
  if (info?.hasUpdate && info.remoteVersion && info.remoteVersion !== localVer) {
    isDiskManifestAlreadyUpdated = false;
    updateTitle.textContent = `發現新版本 v${info.remoteVersion}`;
    updateHint.textContent = '點擊右側按鈕並選取本擴充功能資料夾，即可直接更新並自動重載';
    autoUpdateBtn.textContent = '一鍵自動更新';
    if (info.downloadUrl) latestDownloadUrl = info.downloadUrl;
    updateBanner.hidden = false;
  } else if (!isDiskManifestAlreadyUpdated) {
    updateBanner.hidden = true;
  }
}

async function checkDiskManifestReady() {
  try {
    const loadedVer = chrome.runtime.getManifest().version;
    const resp = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    if (!resp.ok) return false;
    const diskManifest = await resp.json();
    if (diskManifest?.version && diskManifest.version !== loadedVer) {
      isDiskManifestAlreadyUpdated = true;
      updateTitle.textContent = `新版 v${diskManifest.version} 檔案已就緒`;
      updateHint.textContent = '點擊右側按鈕即可立即重載套用新版';
      autoUpdateBtn.textContent = '立即重載';
      updateBanner.hidden = false;
      return true;
    }
  } catch {}
  isDiskManifestAlreadyUpdated = false;
  return false;
}

async function triggerUpdateCheck(manual = false) {
  if (await checkDiskManifestReady()) return;
  if (!manual && Date.now() - lastSilentUpdateCheckAt < 60000) return;
  lastSilentUpdateCheckAt = Date.now();

  try {
    if (manual) showStatus('正在向 GitHub 檢查最新版本...');
    const res = await chrome.runtime.sendMessage({
      type: 'CHECK_GITHUB_UPDATE',
      preferInstantApi: true
    });
    renderUpdateBanner(res);
    if (manual) {
      if (!res?.ok) {
        showStatus('目前無法連線檢查更新，請稍後再試', true);
      } else if (res.hasUpdate) {
        showStatus(`發現新版本 v${res.remoteVersion}！請點擊上方「一鍵自動更新」直接升級`);
      } else {
        showStatus(`目前已是最新版本（v${res.localVersion}）`);
      }
    }
  } catch {
    if (manual) showStatus('檢查更新失敗，請確認擴充功能已重新載入', true);
  }
}

// --- Slot & Scope Data Helpers ---

function createDefaultSlot(slotId, num) {
  return {
    slotId,
    title: num === 1 ? '1. 主背景' : `${num}. 區塊`,
    shortTitle: num === 1 ? '主背景' : '區塊',
    customTitle: '',
    enabled: true,
    boundImageId: '',
    targetMode: num === 1 ? 'auto' : 'picked',
    candidateIndex: 0,
    keyword: '',
    pickedSelector: '',
    pickedPseudo: null,
    similarSelector: '',
    similarCount: 1,
    matchSimilar: false,
    boxWidth: 0,
    boxHeight: 0,
    detectedUrl: '',
    pickedLabel: '',
    fit: 'cover',
    posX: 50,
    posY: num === 1 ? 0 : 50,
    scalePercent: 100,
    hideInnerText: false,
    useFillColor: false,
    fillColor: '#141821',
    dimPercent: 0,
    fixedAttachment: false
  };
}

function formatSlotDisplayTitle(slot, idx) {
  if (slot.customTitle) return slot.customTitle;
  const num = idx + 1;
  if (slot.targetMode === 'auto') return `${num}. 主背景`;
  if (slot.targetMode === 'keyword') {
    return slot.keyword ? `${num}. ${slot.keyword.slice(0, 8)}` : `${num}. 關鍵字`;
  }
  const base = slot.shortTitle || '區塊';
  return `${num}. ${base}`;
}

function getActiveSlot() {
  return slots.find((s) => s.slotId === activeSlotId) || slots[0];
}

function getActiveImageMeta() {
  return galleryIndex.find((img) => img.id === activeImageId) || galleryIndex[0] || null;
}

async function resolveTabScopeKey(tab) {
  const urlStr = tab?.url;
  if (!urlStr || (!urlStr.startsWith('http://') && !urlStr.startsWith('https://'))) {
    return '';
  }
  try {
    const u = new URL(urlStr);
    const p = u.pathname.toLowerCase();
    const { pathScopedHosts = {} } = await chrome.storage.local.get('pathScopedHosts');
    const usePathScope = Boolean(pathScopedHosts[u.hostname]);
    const cleanPath = u.pathname.replace(/\/+$/, '') || '/';
    const baseScope = usePathScope ? `${u.hostname}${cleanPath}` : u.hostname;

    if (
      p === '/m' ||
      p.startsWith('/m/') ||
      p === '/mobile' ||
      p.startsWith('/mobile/') ||
      p === '/h5' ||
      p.startsWith('/h5/')
    ) {
      return `${baseScope} (手機版)`;
    }
    if (
      p === '/c' ||
      p.startsWith('/c/') ||
      p === '/pc' ||
      p.startsWith('/pc/') ||
      p === '/web' ||
      p.startsWith('/web/')
    ) {
      return `${baseScope} (Web版)`;
    }
    if (tab?.id) {
      try {
        const [{ result: isMobile } = {}] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () =>
            window.innerWidth <= 768 ||
            Boolean(navigator.userAgentData?.mobile) ||
            /Mobile|Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
        });
        return `${baseScope} (${isMobile ? '手機版' : 'Web版'})`;
      } catch {}
    }
    return baseScope;
  } catch {
    return '';
  }
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getRadioValue(name, fallback) {
  const checked = document.querySelector(`input[name="${name}"]:checked`);
  return checked ? checked.value : fallback;
}

function setRadioValue(name, value) {
  const target = document.querySelector(`input[name="${name}"][value="${CSS.escape(String(value))}"]`);
  if (target) target.checked = true;
}

function setComparisonToolsEnabled(enabled) {
  isAppliedOnCurrentTab = Boolean(enabled);
  compareBtn.disabled = !enabled;
  splitCompareBtn.disabled = !enabled;
  sideBySideBtn.disabled = !enabled;
  if (!enabled) {
    isSplitActive = false;
    splitCompareBtn.classList.remove('is-active');
  }
}

function showStatus(message, isError = false, layerSwitchInfo = null) {
  statusText.textContent = message;
  statusBar.classList.toggle('is-error', isError);
  statusBar.classList.toggle('is-success', !isError);
  statusBar.hidden = false;

  if (layerSwitchInfo && layerSwitchInfo.total > 1 && !isError) {
    cycleLayerBtn.textContent = `換下一層 (${layerSwitchInfo.index + 1}/${layerSwitchInfo.total})`;
    cycleLayerBtn.hidden = false;
  } else {
    cycleLayerBtn.hidden = true;
  }
}

function updateModePanels() {
  const mode = getRadioValue('targetMode', 'auto');
  modeAutoDesc.hidden = mode !== 'auto';
  modePickedPanel.hidden = mode !== 'picked';
  modeKeywordPanel.hidden = mode !== 'keyword';
}

async function getActiveHttpTab() {
  const params = new URLSearchParams(location.search);
  const tabIdxParam = params.get('tabIdx');
  if (tabIdxParam !== null) {
    const everyTab = await chrome.tabs.query({});
    const httpAll = everyTab.filter(
      (t) => t.id && t.url && (t.url.startsWith('http://') || t.url.startsWith('https://'))
    );
    return httpAll[Number(tabIdxParam)] || null;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id && tab.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://'))) {
    return tab;
  }

  const allTabs = await chrome.tabs.query({ currentWindow: true });
  const httpTabs = allTabs.filter(
    (t) => t.id && t.url && (t.url.startsWith('http://') || t.url.startsWith('https://'))
  );
  httpTabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return httpTabs[0] || null;
}

async function ensureContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ['content/replacer.js']
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('讀取檔案失敗'));
    reader.readAsDataURL(file);
  });
}

// --- IndexedDB Gallery Rendering & CRUD ---

async function renderGalleryAndPreview() {
  const activeMeta = getActiveImageMeta();
  if (!activeMeta) {
    emptyState.hidden = false;
    previewState.hidden = true;
    galleryWrap.hidden = true;
    applyBtn.disabled = true;
    imageMetaEl.textContent = '拖入多圖、Cmd+V 貼上或拖入方案檔';
    return;
  }

  activeImageId = activeMeta.id;
  const fullDataUrl = await globalThis.WPImageDB.getFullImageDataUrl(activeMeta.id);
  previewImg.src = fullDataUrl || activeMeta.thumbDataUrl || '';
  fileNameEl.textContent = activeMeta.name || '未命名圖片';

  const orient = activeMeta.width >= activeMeta.height ? 'Web 橫式' : '手機直式';
  const dimText =
    activeMeta.width && activeMeta.height ? `${orient} ${activeMeta.width}×${activeMeta.height}` : '';
  const sizeText = activeMeta.size ? formatBytes(activeMeta.size) : '';
  imageMetaEl.textContent = [dimText, sizeText].filter(Boolean).join(' · ') || '已載入圖片';

  emptyState.hidden = true;
  previewState.hidden = false;
  applyBtn.disabled = false;

  galleryCountEl.textContent = `${galleryIndex.length}/${MAX_GALLERY_ITEMS}`;
  galleryWrap.hidden = false;
  galleryStrip.textContent = '';

  for (const item of galleryIndex) {
    const card = document.createElement('div');
    card.className = `thumb-card${item.id === activeImageId ? ' is-active' : ''}`;
    card.setAttribute('role', 'listitem');

    const selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className = 'thumb-select-btn';
    selectBtn.title = `${item.name}（點擊切換，按 Delete 刪除）`;
    selectBtn.setAttribute('aria-label', `切換至 ${item.name}`);

    const imgEl = document.createElement('img');
    imgEl.src = item.thumbDataUrl || '';
    imgEl.alt = item.name;
    imgEl.draggable = false;
    selectBtn.appendChild(imgEl);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'thumb-del';
    delBtn.title = `刪除「${item.name}」`;
    delBtn.setAttribute('aria-label', `刪除 ${item.name}`);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '11');
    svg.setAttribute('height', '11');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.6');
    svg.setAttribute('stroke-linecap', 'round');
    const l1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l1.setAttribute('x1', '18');
    l1.setAttribute('y1', '6');
    l1.setAttribute('x2', '6');
    l1.setAttribute('y2', '18');
    const l2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l2.setAttribute('x1', '6');
    l2.setAttribute('y1', '6');
    l2.setAttribute('x2', '18');
    l2.setAttribute('y2', '18');
    svg.appendChild(l1);
    svg.appendChild(l2);
    delBtn.appendChild(svg);

    delBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });

    delBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await removeGalleryImage(item.id);
    });

    const selectHandler = async () => {
      activeImageId = item.id;
      const slot = getActiveSlot();
      slot.boundImageId = item.id;
      if (!slot.useFillColor && item.edgeColor) {
        fillColorPicker.value = item.edgeColor;
        slot.fillColor = item.edgeColor;
      }
      await renderGalleryAndPreview();
      await persistGalleryIndexState();
      await saveCurrentScopeConfig();
      if (isAppliedOnCurrentTab) {
        await applySingleSlotToTab(slot, true);
      }
    };

    selectBtn.addEventListener('click', selectHandler);
    selectBtn.addEventListener('keydown', async (e) => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        await removeGalleryImage(item.id);
      }
    });

    card.appendChild(selectBtn);
    card.appendChild(delBtn);
    galleryStrip.appendChild(card);
  }
}

async function persistGalleryIndexState() {
  const activeMeta = getActiveImageMeta();
  isSavingGalleryLocally = true;
  try {
    await chrome.storage.local.set({
      galleryIndex,
      activeImageId: activeMeta ? activeMeta.id : ''
    });
  } finally {
    isSavingGalleryLocally = false;
  }
}

async function addImageEntry({ name, size, dataUrl, id }) {
  isSavingGalleryLocally = true;
  try {
    const { entry, galleryIndex: nextList } = await globalThis.WPImageDB.saveNewImageToGallery({
      name,
      size,
      dataUrl,
      id
    });
    galleryIndex = nextList;
    activeImageId = entry.id;

    const slot = getActiveSlot();
    slot.boundImageId = entry.id;
    if (!slot.useFillColor && entry.edgeColor) {
      slot.fillColor = entry.edgeColor;
      fillColorPicker.value = entry.edgeColor;
    }

    await renderGalleryAndPreview();
    await saveCurrentScopeConfig();
    return entry;
  } finally {
    isSavingGalleryLocally = false;
  }
}

async function removeGalleryImage(id) {
  const removed = galleryIndex.find((x) => x.id === id);
  await globalThis.WPImageDB.deleteFullImage(id);
  galleryIndex = galleryIndex.filter((x) => x.id !== id);
  if (activeImageId === id || !galleryIndex.some((x) => x.id === activeImageId)) {
    activeImageId = galleryIndex[0]?.id || '';
  }

  for (const s of slots) {
    if (s.boundImageId === id) {
      s.boundImageId = activeImageId;
    }
  }

  await renderGalleryAndPreview();
  await persistGalleryIndexState();
  await saveCurrentScopeConfig();
  showStatus(removed ? `已刪除候選圖片「${removed.name}」` : '已刪除候選圖片');
}

async function clearAllGalleryImages() {
  await globalThis.WPImageDB.clearAllFullImages();
  galleryIndex = [];
  activeImageId = '';
  for (const s of slots) {
    s.boundImageId = '';
  }
  await renderGalleryAndPreview();
  await persistGalleryIndexState();
  await saveCurrentScopeConfig();
  showStatus('已清空所有候選圖片');
}

async function handleIncomingFiles(fileList) {
  const all = Array.from(fileList || []);
  const jsonFiles = all.filter(
    (f) => f.type === 'application/json' || /\.json$/i.test(f.name)
  );
  if (jsonFiles.length > 0) {
    await importPresetFile(jsonFiles[0]);
    return;
  }

  const files = all.filter(
    (f) => f.type.startsWith('image/') || /\.(webp|png|jpe?g|avif|gif|svg|bmp)$/i.test(f.name)
  );
  if (files.length === 0) {
    showStatus('請提供圖片檔（WebP、PNG、JPG、AVIF、SVG）或 .json 方案檔', true);
    return;
  }

  let lastEntry = null;
  for (const file of files.slice(0, MAX_GALLERY_ITEMS)) {
    const dataUrl = await readFileAsDataUrl(file);
    lastEntry = await addImageEntry({ name: file.name, size: file.size, dataUrl });
  }

  if (lastEntry) {
    const msg = files.length > 1 ? `已載入 ${files.length} 張候選圖片` : `已載入「${lastEntry.name}」`;
    showStatus(`${msg}，點擊下方按鈕或點選網頁區塊即可套用`);
  }
}

async function loadImageFromUrl(rawUrl) {
  const url = rawUrl.trim();
  if (!url) {
    showStatus('請先輸入 https:// 或 http:// 開頭的圖片網址', true);
    return;
  }

  urlLoadBtn.disabled = true;
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    if (!blob.type.startsWith('image/') && !/\.(webp|png|jpe?g|avif|gif|svg)(\?|$)/i.test(url)) {
      throw new Error('該網址回傳的並非圖片格式');
    }
    const dataUrl = await readFileAsDataUrl(blob);
    const cleanName = url.split('?')[0].split('/').pop() || '線上圖片';
    const entry = await addImageEntry({ name: cleanName, size: blob.size, dataUrl });
    urlInput.value = '';
    showStatus(`已載入線上圖片「${entry.name}」`);
    if (isAppliedOnCurrentTab) {
      await applySingleSlotToTab(getActiveSlot(), true);
    }
  } catch (err) {
    showStatus(`無法讀取該圖片網址：${err.message || err}`, true);
  } finally {
    urlLoadBtn.disabled = false;
  }
}

// --- Multi-Slot Management (Smart Names, Eye Toggle, Hover Webpage Highlight, Double-Click Rename) ---

function createEyeSvgIcon(enabled) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.1');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p1.setAttribute('d', 'M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z');
  svg.appendChild(p1);

  const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  c.setAttribute('cx', '12');
  c.setAttribute('cy', '12');
  c.setAttribute('r', '3');
  svg.appendChild(c);

  if (!enabled) {
    const slash = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    slash.setAttribute('x1', '3');
    slash.setAttribute('y1', '3');
    slash.setAttribute('x2', '21');
    slash.setAttribute('y2', '21');
    svg.appendChild(slash);
  }
  return svg;
}

async function triggerWebpageSlotHighlight(slot, show) {
  const tab = await getActiveHttpTab();
  if (!tab) return;
  try {
    await ensureContentScript(tab.id);
    if (show) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: (cfg) => globalThis.__WP_REPLACER_API__?.highlightSlotTarget(cfg),
        args: [slot]
      });
    } else {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: () => globalThis.__WP_REPLACER_API__?.clearSlotHighlight()
      });
    }
  } catch {}
}

async function refreshPageActiveStatus(tabOverride = null) {
  const tab = tabOverride || (await getActiveHttpTab());
  if (!tab?.id) {
    setComparisonToolsEnabled(false);
    return { hasActiveSlots: false, isSplitActive: false };
  }
  let hasActiveSlots = false;
  let pageSplitActive = false;
  try {
    const statusResults = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => globalThis.__WP_REPLACER_API__?.getStatus?.()
    });
    for (const item of statusResults || []) {
      const st = item?.result;
      if ((st?.activeSlotCount || 0) > 0) hasActiveSlots = true;
      if (st?.isSplitActive) pageSplitActive = true;
    }
  } catch {}

  setComparisonToolsEnabled(hasActiveSlots);
  if (hasActiveSlots) {
    isSplitActive = pageSplitActive;
    splitCompareBtn.classList.toggle('is-active', pageSplitActive);
  }
  return { hasActiveSlots, isSplitActive: hasActiveSlots && pageSplitActive };
}

async function toggleSlotVisibility(slot) {
  slot.enabled = slot.enabled === false;
  renderSlotBar();
  await saveCurrentScopeConfig();

  const tab = await getActiveHttpTab();
  if (!tab) return;

  try {
    await ensureContentScript(tab.id);
    if (!slot.enabled) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: (id) => globalThis.__WP_REPLACER_API__?.restoreSlot(id),
        args: [slot.slotId]
      });
      await refreshPageActiveStatus(tab);
      showStatus(`已暫時隱藏「${slot.title}」（再次點擊眼睛即可恢復顯示）`);
    } else {
      await applySingleSlotToTab(slot, false);
    }
  } catch {}
}

function startInlineSlotRename(labelEl, slot) {
  if (!labelEl?.parentElement) return;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'slot-rename-input';
  input.maxLength = 18;
  input.value = slot.customTitle || slot.title;
  input.placeholder = '留空自動命名';
  input.setAttribute('aria-label', '自訂此區塊標籤名稱');

  let finished = false;
  let lastCompositionEndAt = null;

  const commit = async (shouldSave) => {
    if (finished) return;
    finished = true;
    if (shouldSave) {
      slot.customTitle = input.value.trim().slice(0, 18);
    }
    renderSlotBar();
    if (shouldSave) {
      await saveCurrentScopeConfig();
    }
  };

  for (const ev of ['click', 'dblclick', 'mousedown', 'pointerdown']) {
    input.addEventListener(ev, (e) => e.stopPropagation());
  }

  input.addEventListener('compositionend', (e) => {
    lastCompositionEndAt = e.timeStamp;
  });

  input.addEventListener('keydown', async (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        (lastCompositionEndAt !== null && Math.abs(e.timeStamp - lastCompositionEndAt) < 50)
      ) {
        return;
      }
      await commit(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      await commit(false);
    }
  });

  input.addEventListener('blur', () => {
    commit(true);
  });

  labelEl.replaceWith(input);
  input.focus();
  input.select();
}

function renderSlotBar() {
  slotBar.textContent = '';
  addSlotBtn.disabled = slots.length >= MAX_SLOTS;

  slots.forEach((slot, idx) => {
    slot.title = formatSlotDisplayTitle(slot, idx);
    const isEnabled = slot.enabled !== false;

    const pill = document.createElement('div');
    pill.className = `slot-pill${slot.slotId === activeSlotId ? ' is-active' : ''}${!isEnabled ? ' is-muted' : ''}`;
    pill.setAttribute('role', 'tab');
    pill.setAttribute('aria-selected', String(slot.slotId === activeSlotId));
    pill.title = '點擊切換區塊 · 移過可在網頁高亮位置 · 雙擊文字可原地改名';
    pill.tabIndex = 0;

    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = 'slot-eye-btn';
    eyeBtn.title = isEnabled ? '暫時隱藏此區塊替換效果' : '恢復顯示此區塊替換效果';
    eyeBtn.appendChild(createEyeSvgIcon(isEnabled));
    eyeBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await toggleSlotVisibility(slot);
    });
    pill.appendChild(eyeBtn);

    const label = document.createElement('span');
    label.className = 'slot-title-text';
    label.textContent = slot.title;
    label.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      startInlineSlotRename(label, slot);
    });
    pill.appendChild(label);

    if (slots.length > 1) {
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'slot-close';
      closeBtn.title = '移除並還原此區塊';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await removeSlot(slot.slotId);
      });
      pill.appendChild(closeBtn);
    }

    pill.addEventListener('click', () => {
      switchActiveSlot(slot.slotId);
    });
    pill.addEventListener('mouseenter', () => {
      triggerWebpageSlotHighlight(slot, true);
    });
    pill.addEventListener('mouseleave', () => {
      triggerWebpageSlotHighlight(slot, false);
    });
    pill.addEventListener('keydown', (e) => {
      if (e.key === 'F2') {
        e.preventDefault();
        startInlineSlotRename(label, slot);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        switchActiveSlot(slot.slotId);
      }
    });

    slotBar.appendChild(pill);
  });
}

function renderPickedTargetMeta(slot) {
  if (slot.targetMode !== 'picked' || !slot.pickedSelector) {
    targetMetaBar.hidden = true;
    similarBatchRow.hidden = true;
    return;
  }

  if (slot.boxWidth > 0 && slot.boxHeight > 0) {
    targetSizeText.textContent = `區塊尺寸：${slot.boxWidth} × ${slot.boxHeight} px`;
    targetMetaBar.hidden = false;
  } else {
    targetSizeText.textContent = '區塊已鎖定';
    targetMetaBar.hidden = false;
  }

  const simCount = Number(slot.similarCount) || 1;
  if (simCount > 1 && slot.similarSelector) {
    similarBatchRow.hidden = false;
    matchSimilarToggle.checked = Boolean(slot.matchSimilar);
    matchSimilarLabel.textContent = `同步替換同組相似區塊（共 ${simCount} 個）`;
  } else {
    similarBatchRow.hidden = true;
    matchSimilarToggle.checked = false;
  }
}

function loadSlotIntoForm(slot) {
  if (slot.boundImageId && galleryIndex.some((g) => g.id === slot.boundImageId)) {
    activeImageId = slot.boundImageId;
    renderGalleryAndPreview();
  }

  setRadioValue('targetMode', slot.targetMode || 'auto');
  updateModePanels();
  keywordInput.value = slot.keyword || '';

  if (slot.pickedSelector) {
    pickedInfo.textContent = `已鎖定：${slot.pickedLabel || slot.pickedSelector}`;
    pickBtnText.textContent = '重新點選目標圖片／區塊';
  } else {
    pickedInfo.textContent = '支援點選 Logo、遊戲圖卡、按鈕、小圖示或背景（滾輪可切換內／外圖層）';
    pickBtnText.textContent = '點選網頁任意圖片／區塊';
  }

  renderPickedTargetMeta(slot);

  setRadioValue('fitMode', slot.fit || 'cover');

  const posX = Number(slot.posX ?? 50);
  posXSlider.value = String(posX);
  posXVal.textContent = `${posX}%`;

  const posY = Number(slot.posY ?? 0);
  posYSlider.value = String(posY);
  posYVal.textContent = `${posY}%`;
  if (posY === 0 || posY === 50 || posY === 100) {
    setRadioValue('posMode', String(posY));
  } else {
    document.querySelectorAll('input[name="posMode"]').forEach((r) => {
      r.checked = false;
    });
  }

  const scale = Number(slot.scalePercent ?? 100);
  scaleSlider.value = String(scale);
  scaleVal.textContent = `${scale}%`;

  const dim = Number(slot.dimPercent ?? 0);
  dimSlider.value = String(dim);
  dimVal.textContent = `${dim}%`;

  useFillColorToggle.checked = Boolean(slot.useFillColor);
  fillColorPicker.value = slot.fillColor || getActiveImageMeta()?.edgeColor || '#141821';
  hideTextToggle.checked = Boolean(slot.hideInnerText);
  fixedBgToggle.checked = Boolean(slot.fixedAttachment);
}

function syncFormIntoActiveSlot() {
  const slot = getActiveSlot();
  slot.boundImageId = activeImageId || slot.boundImageId;
  slot.targetMode = getRadioValue('targetMode', 'auto');
  slot.keyword = keywordInput.value.trim();
  slot.matchSimilar = !similarBatchRow.hidden && matchSimilarToggle.checked;
  slot.fit = getRadioValue('fitMode', 'cover');
  slot.posX = Number(posXSlider.value ?? 50);
  slot.posY = Number(posYSlider.value ?? 0);
  slot.scalePercent = Number(scaleSlider.value) || 100;
  slot.dimPercent = Number(dimSlider.value) || 0;
  slot.useFillColor = useFillColorToggle.checked;
  slot.fillColor = fillColorPicker.value || '#141821';
  slot.hideInnerText = hideTextToggle.checked;
  slot.fixedAttachment = fixedBgToggle.checked;
}

async function switchActiveSlot(slotId) {
  syncFormIntoActiveSlot();
  activeSlotId = slotId;
  renderSlotBar();
  loadSlotIntoForm(getActiveSlot());
  await saveCurrentScopeConfig();
}

async function removeSlot(slotId) {
  const tab = await getActiveHttpTab();
  if (tab) {
    try {
      await ensureContentScript(tab.id);
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: (id) => globalThis.__WP_REPLACER_API__?.restoreSlot(id),
        args: [slotId]
      });
    } catch {}
  }

  slots = slots.filter((s) => s.slotId !== slotId);
  if (!slots.length) {
    slots = [createDefaultSlot('slot-1', 1)];
  }
  activeSlotId = slots[0].slotId;
  renderSlotBar();
  loadSlotIntoForm(getActiveSlot());
  await saveCurrentScopeConfig();
  await refreshPageActiveStatus(tab);
  showStatus('已移除並還原該區塊');
}

async function saveCurrentScopeConfig() {
  syncFormIntoActiveSlot();
  const slot = getActiveSlot();

  await chrome.storage.local.set({
    globalFitSettings: {
      fit: slot.fit,
      position: `${slot.posX}% ${slot.posY}%`,
      fixedAttachment: slot.fixedAttachment
    }
  });

  if (!activeScopeKey) return;

  const { domainConfigs = {} } = await chrome.storage.local.get('domainConfigs');
  domainConfigs[activeScopeKey] = {
    activeSlotId: slot.slotId,
    boundImageId: slot.boundImageId || activeImageId,
    targetMode: slot.targetMode,
    candidateIndex: slot.candidateIndex || 0,
    keyword: slot.keyword,
    pickedSelector: slot.pickedSelector,
    pickedPseudo: slot.pickedPseudo || null,
    pickedLabel: slot.pickedLabel,
    fit: slot.fit,
    posX: slot.posX,
    posY: slot.posY,
    scalePercent: slot.scalePercent,
    hideInnerText: slot.hideInnerText,
    useFillColor: slot.useFillColor,
    fillColor: slot.fillColor,
    dimPercent: slot.dimPercent,
    fixedAttachment: slot.fixedAttachment,
    autoApply: autoApplyToggle.checked,
    slots
  };
  await chrome.storage.local.set({ domainConfigs });
}

async function syncTabContext() {
  const tab = await getActiveHttpTab();
  const {
    domainConfigs = {},
    globalFitSettings = {},
    pathScopedHosts = {}
  } = await chrome.storage.local.get(['domainConfigs', 'globalFitSettings', 'pathScopedHosts']);

  if (!tab) {
    activeScopeKey = '';
    activeHostname = '';
    domainBadge.textContent = '非一般網頁';
    autoApplyToggle.checked = false;
    autoApplyToggle.disabled = true;
    pathScopeToggle.checked = false;
    pathScopeToggle.disabled = true;
    setComparisonToolsEnabled(false);
    return;
  }

  autoApplyToggle.disabled = false;
  pathScopeToggle.disabled = false;
  try {
    await ensureContentScript(tab.id);
  } catch {}

  const u = new URL(tab.url);
  activeHostname = u.hostname;
  pathScopeToggle.checked = Boolean(pathScopedHosts[activeHostname]);

  activeScopeKey = await resolveTabScopeKey(tab);
  domainBadge.textContent = activeScopeKey;
  domainBadge.title = `記憶範圍：${activeScopeKey}`;

  const fallbackDomainScope = activeScopeKey.replace(/\/[^ ]+/, '');
  const site =
    domainConfigs[activeScopeKey] ||
    (!pathScopedHosts[activeHostname] ? domainConfigs[fallbackDomainScope] || domainConfigs[activeHostname] : null) ||
    {};

  if (Array.isArray(site.slots) && site.slots.length > 0) {
    slots = site.slots.map((s, idx) => ({
      ...createDefaultSlot(s.slotId || `slot-${idx + 1}`, idx + 1),
      ...s,
      enabled: s.enabled !== false,
      posX: s.posX ?? 50,
      scalePercent: s.scalePercent || 100
    }));
  } else {
    const def = createDefaultSlot('slot-1', 1);
    def.boundImageId = site.boundImageId || activeImageId;
    def.targetMode = site.targetMode || 'auto';
    def.candidateIndex = Number.isInteger(site.candidateIndex) ? site.candidateIndex : 0;
    def.keyword = site.keyword || '';
    def.pickedSelector = site.pickedSelector || '';
    def.pickedPseudo = site.pickedPseudo || null;
    def.pickedLabel = site.pickedLabel || '';
    def.fit = site.fit || globalFitSettings.fit || 'cover';
    def.posX = site.posX ?? 50;
    def.posY = site.posY ?? 0;
    def.scalePercent = site.scalePercent || 100;
    def.hideInnerText = Boolean(site.hideInnerText);
    def.useFillColor = Boolean(site.useFillColor);
    def.fillColor = site.fillColor || getActiveImageMeta()?.edgeColor || '#141821';
    def.dimPercent = site.dimPercent ?? 0;
    def.fixedAttachment = Boolean(site.fixedAttachment ?? globalFitSettings.fixedAttachment ?? false);
    slots = [def];
  }

  if (site.activeSlotId && slots.some((s) => s.slotId === site.activeSlotId)) {
    activeSlotId = site.activeSlotId;
  } else if (!slots.some((s) => s.slotId === activeSlotId)) {
    activeSlotId = slots[0].slotId;
  }
  autoApplyToggle.checked = Boolean(site.autoApply);
  renderSlotBar();
  loadSlotIntoForm(getActiveSlot());
  await refreshPageActiveStatus(tab);
}

// --- Apply Single Slot & Apply All Enabled Slots ---

async function buildPayloadForSlot(slot, overrideCandidateIndex = null) {
  const imgObj = await globalThis.WPImageDB.resolveImageForSlot(
    galleryIndex,
    activeImageId,
    slot.boundImageId || activeImageId
  );
  if (!imgObj?.dataUrl) return null;

  slot.boundImageId = imgObj.id;
  const candIdx =
    overrideCandidateIndex !== null ? overrideCandidateIndex : slot.candidateIndex || 0;

  return {
    slotId: slot.slotId,
    dataUrl: imgObj.dataUrl,
    imgWidth: imgObj.width || 0,
    imgHeight: imgObj.height || 0,
    targetMode: slot.targetMode,
    candidateIndex: candIdx,
    keyword: slot.keyword,
    pickedSelector: slot.pickedSelector,
    pickedPseudo: slot.pickedPseudo || null,
    matchSimilar: Boolean(slot.matchSimilar),
    similarSelector: slot.similarSelector || '',
    similarCount: Number(slot.similarCount) || 1,
    boxWidth: slot.boxWidth || 0,
    boxHeight: slot.boxHeight || 0,
    detectedUrl: slot.detectedUrl || '',
    fit: slot.fit,
    position: `${slot.posX ?? 50}% ${slot.posY ?? 0}%`,
    scalePercent: Number(slot.scalePercent) || 100,
    hideInnerText: Boolean(slot.hideInnerText),
    useFillColor: Boolean(slot.useFillColor),
    fillColor: slot.fillColor,
    dimPercent: Number(slot.dimPercent) || 0,
    fixedAttachment: Boolean(slot.fixedAttachment),
    keepObserving: autoApplyToggle.checked
  };
}

async function applySingleSlotToTab(slot, isLiveAdjustment = false, overrideCandidateIndex = null) {
  const tab = await getActiveHttpTab();
  if (!tab) {
    if (!isLiveAdjustment) showStatus('請先切換到 http 或 https 網頁分頁再進行替換', true);
    return false;
  }

  if (slot.enabled === false) {
    slot.enabled = true;
    renderSlotBar();
  }

  if (overrideCandidateIndex !== null) {
    slot.candidateIndex = overrideCandidateIndex;
  }

  if (slot.targetMode === 'keyword' && !slot.keyword) {
    if (!isLiveAdjustment) showStatus('請輸入要匹配的圖片檔名或網址關鍵字', true);
    keywordInput.focus();
    return false;
  }

  if (slot.targetMode === 'picked' && !slot.pickedSelector) {
    if (!isLiveAdjustment) showStatus('請先點擊「點選網頁任意圖片／區塊」鎖定目標位置', true);
    return false;
  }

  const payload = await buildPayloadForSlot(slot, overrideCandidateIndex);
  if (!payload) {
    if (!isLiveAdjustment) showStatus('請先拖入、貼上或載入一張圖片', true);
    return false;
  }

  await saveCurrentScopeConfig();

  try {
    await ensureContentScript(tab.id);
    const execResults = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: (cfg) => globalThis.__WP_REPLACER_API__?.apply(cfg),
      args: [payload]
    });

    const okResults = (execResults || []).map((r) => r?.result).filter((res) => res?.ok);
    if (okResults.length > 0) {
      setComparisonToolsEnabled(true);
      const primaryRes = okResults.find((r) => r.targetLabel) || okResults[0];
      const primaryLabel = primaryRes.targetLabel || '主背景';
      totalDetectedCandidates = primaryRes.totalCandidates || 1;
      slot.candidateIndex = primaryRes.usedCandidateIndex ?? 0;

      await saveCurrentScopeConfig();

      const layerInfo =
        slot.targetMode === 'auto' && totalDetectedCandidates > 1
          ? { index: slot.candidateIndex, total: totalDetectedCandidates }
          : null;

      const batchNote = primaryRes.count > 1 ? `（共 ${primaryRes.count} 處）` : '';
      showStatus(`[${slot.title}] 已套用：${primaryLabel}${batchNote}`, false, layerInfo);
      return true;
    }

    if (!isLiveAdjustment) {
      const firstErr = (execResults || []).map((r) => r?.result?.message).find(Boolean);
      showStatus(firstErr || '未偵測到目標區塊，請改用「點選區塊」直接點擊網頁元件', true);
    }
    return false;
  } catch (err) {
    if (!isLiveAdjustment) showStatus(`無法在此頁面執行替換：${err.message || err}`, true);
    return false;
  }
}

async function applyAllEnabledSlotsToTab() {
  syncFormIntoActiveSlot();
  const active = getActiveSlot();
  const others = slots.filter(
    (s) =>
      s.slotId !== active.slotId &&
      s.enabled !== false &&
      (s.targetMode === 'auto' ||
        (s.targetMode === 'picked' && s.pickedSelector) ||
        (s.targetMode === 'keyword' && s.keyword))
  );

  for (const s of others) {
    await applySingleSlotToTab(s, true);
  }
  const ok = await applySingleSlotToTab(active, false);
  if (ok && others.length > 0) {
    showStatus(`已套用此頁共 ${others.length + 1} 個啟用中的區塊`);
  }
}

function scheduleLiveApply() {
  if (!isAppliedOnCurrentTab || !getActiveImageMeta()) return;
  if (liveSliderRaf) cancelAnimationFrame(liveSliderRaf);
  liveSliderRaf = requestAnimationFrame(async () => {
    liveSliderRaf = 0;
    syncFormIntoActiveSlot();
    await applySingleSlotToTab(getActiveSlot(), true);
  });
}

async function restoreActiveTab() {
  const tab = await getActiveHttpTab();
  if (!tab) {
    showStatus('請切換到一般網頁分頁後再執行還原', true);
    return;
  }

  try {
    getActiveSlot().candidateIndex = 0;
    if (autoApplyToggle.checked) {
      autoApplyToggle.checked = false;
    }
    await saveCurrentScopeConfig();

    await ensureContentScript(tab.id);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => {
        globalThis.__WP_REPLACER_API__?.stopSplitCompare(false);
        globalThis.__WP_REPLACER_API__?.restoreAll();
      }
    });
    setComparisonToolsEnabled(false);
    showStatus('已還原頁面所有原始畫面');
  } catch {
    showStatus('已還原設定（若畫面未更新可重新整理頁面）');
  }
}

// --- Compare (Hold-to-Compare & Interactive Split Slider) ---

async function setHoldCompareState(showOriginal) {
  const tab = await getActiveHttpTab();
  if (!tab) return;
  compareBtn.classList.toggle('is-holding', showOriginal);
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: async (flag) => {
        if (flag) {
          globalThis.__WP_REPLACER_API__?.setCleanCaptureMode(true);
          await globalThis.__WP_REPLACER_API__?.setCompareOriginal(true);
        } else {
          await globalThis.__WP_REPLACER_API__?.setCompareOriginal(false);
          globalThis.__WP_REPLACER_API__?.setCleanCaptureMode(false);
        }
      },
      args: [showOriginal]
    });
  } catch {}
}

function waitAnimationFrames(ms = 70) {
  return new Promise((r) => setTimeout(r, ms));
}

async function ensureTabActiveForCapture(tab) {
  if (!tab.active) {
    await chrome.tabs.update(tab.id, { active: true });
    await waitAnimationFrames(70);
  }
}

async function toggleInteractiveSplitCompare() {
  const tab = await getActiveHttpTab();
  if (!tab) return;

  let switchedToOrig = false;
  try {
    await ensureContentScript(tab.id);
    if (isSplitActive) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => globalThis.__WP_REPLACER_API__?.stopSplitCompare(false)
      });
      isSplitActive = false;
      splitCompareBtn.classList.remove('is-active');
      showStatus('已關閉分割對比線');
      return;
    }

    splitCompareBtn.disabled = true;
    showStatus('正在準備分割對比畫面...');
    await ensureTabActiveForCapture(tab);

    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => {
        globalThis.__WP_REPLACER_API__?.setCleanCaptureMode(true);
        return globalThis.__WP_REPLACER_API__?.setCompareOriginal(true);
      }
    });
    switchedToOrig = true;
    await waitAnimationFrames(85);
    const beforePng = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });

    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => globalThis.__WP_REPLACER_API__?.setCompareOriginal(false)
    });
    switchedToOrig = false;
    await waitAnimationFrames(55);

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (beforeUrl) => globalThis.__WP_REPLACER_API__?.startSplitCompare(beforeUrl),
      args: [beforePng]
    });

    isSplitActive = true;
    splitCompareBtn.classList.add('is-active');
    showStatus('已於網頁開啟分割對比線，可直接拖拉中間藍色圓鈕左右檢視（按 Esc 結束）');
  } catch (err) {
    if (switchedToOrig) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          func: () => {
            globalThis.__WP_REPLACER_API__?.setCompareOriginal(false);
            globalThis.__WP_REPLACER_API__?.setCleanCaptureMode(false);
          }
        });
      } catch {}
    }
    showStatus(`開啟分割對比失敗：${err?.message || err}`, true);
  } finally {
    splitCompareBtn.disabled = !isAppliedOnCurrentTab;
  }
}

// --- Single Screenshot & Side-by-Side Before/After Composite PNG Export ---

function loadImageElement(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('載入截圖影像失敗'));
    img.src = dataUrl;
  });
}

async function exportSideBySideComparison() {
  const tab = await getActiveHttpTab();
  if (!tab) {
    showStatus('請先切換至要截圖的網頁分頁', true);
    return;
  }

  sideBySideBtn.disabled = true;
  let switchedToOrig = false;
  try {
    showStatus('正在擷取改版前／後畫面並合成並排驗收圖...');
    await ensureContentScript(tab.id);
    await ensureTabActiveForCapture(tab);

    // 1. 隱藏頁面上所有懸浮線與提示，先拍「原始畫面」
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => {
        globalThis.__WP_REPLACER_API__?.setCleanCaptureMode(true);
        return globalThis.__WP_REPLACER_API__?.setCompareOriginal(true);
      }
    });
    switchedToOrig = true;
    await waitAnimationFrames(95);
    const beforePng = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });

    // 2. 切回「替換預覽」再拍一張，並恢復原本的分割線顯示狀態
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => globalThis.__WP_REPLACER_API__?.setCompareOriginal(false)
    });
    switchedToOrig = false;
    await waitAnimationFrames(85);
    const afterPng = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => globalThis.__WP_REPLACER_API__?.setCleanCaptureMode(false)
    });

    // 3. 合成高品質左右並排驗收圖（附深色標題列）
    const [beforeImg, afterImg] = await Promise.all([
      loadImageElement(beforePng),
      loadImageElement(afterPng)
    ]);

    const w = beforeImg.naturalWidth;
    const h = beforeImg.naturalHeight;
    const pad = Math.max(20, Math.round(w * 0.015));
    const headerH = Math.max(52, Math.round(h * 0.055));
    const totalW = w * 2 + pad * 3;
    const totalH = h + headerH + pad * 2;

    const canvas = document.createElement('canvas');
    canvas.width = totalW;
    canvas.height = totalH;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, totalW, totalH);

    const fontSize = Math.max(20, Math.round(headerH * 0.42));
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang TC", "Microsoft JhengHei", sans-serif`;
    ctx.textBaseline = 'middle';
    const titleY = pad + headerH / 2;

    ctx.fillStyle = '#94a3b8';
    ctx.fillText('原始畫面 (Before)', pad + 8, titleY);

    ctx.fillStyle = '#60a5fa';
    const rightX = pad * 2 + w;
    ctx.fillText(`替換預覽 (After) — ${activeScopeKey || activeHostname}`, rightX + 8, titleY);

    const imgY = pad + headerH;
    ctx.drawImage(beforeImg, pad, imgY, w, h);
    ctx.drawImage(afterImg, rightX, imgY, w, h);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(pad, imgY, w, h);
    ctx.strokeRect(rightX, imgY, w, h);

    const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) throw new Error('合成圖片失敗');

    // 自動複製到剪貼簿並同時下載 PNG 檔案
    let copied = false;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copied = true;
    } catch {}

    const safeHost = (activeHostname || 'compare').replace(/[^a-z0-9.-]/gi, '_');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const objUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objUrl;
    link.download = `before-after-${safeHost}-${stamp}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(objUrl), 3000);

    showStatus(
      copied
        ? '已下載「改版前／後並排驗收圖」並同步複製到剪貼簿，可直接貼上分享！'
        : '已下載「改版前／後並排驗收圖」！'
    );
  } catch (err) {
    if (switchedToOrig) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          func: () => {
            globalThis.__WP_REPLACER_API__?.setCompareOriginal(false);
            globalThis.__WP_REPLACER_API__?.setCleanCaptureMode(false);
          }
        });
      } catch {}
    }
    showStatus(`產生並排驗收圖失敗：${err?.message || err}`, true);
  } finally {
    sideBySideBtn.disabled = !isAppliedOnCurrentTab;
  }
}

async function capturePreviewScreenshot(mode) {
  const tab = await getActiveHttpTab();
  if (!tab) {
    showStatus('請先切換至要截圖的網頁分頁', true);
    return;
  }

  try {
    await ensureTabActiveForCapture(tab);
    const pngDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    if (mode === 'copy') {
      const resp = await fetch(pngDataUrl);
      const blob = await resp.blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      showStatus('已將預覽截圖複製到剪貼簿，可直接貼上分享');
    } else {
      const safeHost = (activeHostname || 'preview').replace(/[^a-z0-9.-]/gi, '_');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const link = document.createElement('a');
      link.href = pngDataUrl;
      link.download = `bg-preview-${safeHost}-${stamp}.png`;
      link.click();
      showStatus('已下載目前網頁預覽截圖');
    }
  } catch (err) {
    showStatus(`截圖失敗：${err.message || err}`, true);
  }
}

// --- Original Target Size Copy & Original Asset Extractor ---

async function copyTargetDimensions() {
  const slot = getActiveSlot();
  if (!(slot.boxWidth > 0 && slot.boxHeight > 0)) {
    showStatus('尚未取得目標區塊尺寸', true);
    return;
  }
  const text = `${slot.boxWidth}x${slot.boxHeight}`;
  try {
    await navigator.clipboard.writeText(text);
    showStatus(`已複製區塊尺寸「${slot.boxWidth} × ${slot.boxHeight} px」至剪貼簿`);
  } catch {
    showStatus(`目標區塊尺寸為 ${slot.boxWidth} × ${slot.boxHeight} px`);
  }
}

function normalizeFilenameForDataUrl(rawName, dataUrl) {
  const base = (rawName || 'original-asset').trim();
  const mimeMatch = String(dataUrl || '').match(/^data:image\/([a-z0-9+.-]+);/i);
  if (!mimeMatch) return base;
  const sub = mimeMatch[1].toLowerCase();
  const extMap = {
    png: '.png',
    webp: '.webp',
    jpeg: '.jpg',
    jpg: '.jpg',
    gif: '.gif',
    avif: '.avif',
    'svg+xml': '.svg',
    bmp: '.bmp'
  };
  const targetExt = extMap[sub];
  if (!targetExt) return base;
  const stripped = base.replace(/\.(png|webp|jpe?g|gif|avif|svg|bmp|ico)$/i, '') || 'original-asset';
  return `${stripped}${targetExt}`;
}

async function extractAndCollectOriginalAsset() {
  const tab = await getActiveHttpTab();
  if (!tab) return;
  const slot = getActiveSlot();
  extractOrigBtn.disabled = true;
  try {
    await ensureContentScript(tab.id);
    const execRes = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: (cfg) => globalThis.__WP_REPLACER_API__?.extractTargetOriginalAsset(cfg),
      args: [slot]
    });

    const found = (execRes || []).map((r) => r?.result).find((r) => r?.ok || r?.rawUrl);
    if (!found) {
      const msg = (execRes || []).map((r) => r?.result?.message).find(Boolean);
      showStatus(msg || '此區塊原本無背景圖片檔（可能為純色或漸層）', true);
      return;
    }

    let dataUrl = found.dataUrl || '';
    if (!dataUrl && found.rawUrl) {
      const resp = await fetch(found.rawUrl);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      dataUrl = await readFileAsDataUrl(blob);
    }

    if (!dataUrl) {
      showStatus('無法擷取該區塊原始圖片', true);
      return;
    }

    const finalFileName = normalizeFilenameForDataUrl(found.fileName || 'original-asset.png', dataUrl);
    const hadBoundImage = Boolean(slot.boundImageId && galleryIndex.some((g) => g.id === slot.boundImageId));
    const prevActiveImageId = activeImageId;

    let entry = null;
    isSavingGalleryLocally = true;
    try {
      const saved = await globalThis.WPImageDB.saveNewImageToGallery({
        name: `原圖-${finalFileName}`,
        dataUrl
      });
      entry = saved.entry;
      galleryIndex = saved.galleryIndex;
      if (hadBoundImage && prevActiveImageId) {
        activeImageId = prevActiveImageId;
        await chrome.storage.local.set({ activeImageId });
      } else {
        activeImageId = entry.id;
        slot.boundImageId = entry.id;
        await saveCurrentScopeConfig();
      }
      await renderGalleryAndPreview();
    } finally {
      isSavingGalleryLocally = false;
    }

    const dl = document.createElement('a');
    dl.href = dataUrl;
    dl.download = finalFileName;
    dl.click();

    const natInfo =
      entry?.width && entry?.height ? `（原圖解析度 ${entry.width}×${entry.height}）` : '';
    showStatus(`已下載原圖並收錄至候選圖庫${natInfo}`);
  } catch (err) {
    showStatus(`擷取原圖失敗：${err?.message || err}`, true);
  } finally {
    extractOrigBtn.disabled = false;
  }
}

// --- Whole-Page Multi-Slot Preset JSON Export & Import ---

async function exportCurrentPagePreset() {
  syncFormIntoActiveSlot();
  const usedImageIds = new Set();
  for (const s of slots) {
    const id = s.boundImageId || activeImageId;
    if (id) usedImageIds.add(id);
  }
  if (activeImageId) usedImageIds.add(activeImageId);

  const embeddedImages = [];
  for (const imgId of usedImageIds) {
    const meta = galleryIndex.find((g) => g.id === imgId);
    const dataUrl = await globalThis.WPImageDB.getFullImageDataUrl(imgId);
    if (meta && dataUrl) {
      embeddedImages.push({
        id: meta.id,
        name: meta.name,
        size: meta.size,
        width: meta.width,
        height: meta.height,
        edgeColor: meta.edgeColor,
        dataUrl
      });
    }
  }

  if (embeddedImages.length === 0) {
    showStatus('請先載入至少一張圖片後再匯出方案', true);
    return;
  }

  const preset = {
    format: 'wp-replacer-preset',
    version: chrome.runtime.getManifest().version,
    exportedAt: new Date().toISOString(),
    scopeKey: activeScopeKey,
    hostname: activeHostname,
    pathScoped: Boolean(pathScopeToggle.checked),
    autoApply: autoApplyToggle.checked,
    activeSlotId,
    slots,
    images: embeddedImages
  };

  const jsonBlob = new Blob([JSON.stringify(preset, null, 2)], { type: 'application/json' });
  const safeHost = (activeHostname || 'page').replace(/[^a-z0-9.-]/gi, '_');
  const stamp = new Date().toISOString().slice(0, 10);
  const url = URL.createObjectURL(jsonBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeHost}-換圖方案-${stamp}.wp-preset.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  showStatus(`已匯出此頁換圖方案（含 ${slots.length} 個區塊與 ${embeddedImages.length} 張圖片），可傳給同事直接拖入面板載入！`);
}

async function importPresetFile(file) {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (parsed?.format !== 'wp-replacer-preset' || !Array.isArray(parsed.slots)) {
      throw new Error('非有效的換圖方案檔格式');
    }

    const idRemap = new Map();
    isSavingGalleryLocally = true;
    try {
      if (Array.isArray(parsed.images)) {
        for (const img of parsed.images) {
          if (!img?.dataUrl) continue;
          const saved = await globalThis.WPImageDB.saveNewImageToGallery({
            name: img.name || '匯入圖片',
            size: img.size,
            dataUrl: img.dataUrl
          });
          galleryIndex = saved.galleryIndex;
          activeImageId = saved.entry.id;
          idRemap.set(img.id, saved.entry.id);
        }
      }
    } finally {
      isSavingGalleryLocally = false;
    }

    if (typeof parsed.pathScoped === 'boolean' && activeHostname) {
      const { pathScopedHosts = {} } = await chrome.storage.local.get('pathScopedHosts');
      if (parsed.pathScoped) {
        pathScopedHosts[activeHostname] = true;
      } else {
        delete pathScopedHosts[activeHostname];
      }
      await chrome.storage.local.set({ pathScopedHosts });
      pathScopeToggle.checked = parsed.pathScoped;
      const tab = await getActiveHttpTab();
      if (tab) {
        activeScopeKey = await resolveTabScopeKey(tab);
        domainBadge.textContent = activeScopeKey;
        domainBadge.title = `記憶範圍：${activeScopeKey}`;
      }
    }

    slots = parsed.slots.slice(0, MAX_SLOTS).map((s, idx) => ({
      ...createDefaultSlot(s.slotId || `slot-${idx + 1}`, idx + 1),
      ...s,
      boundImageId: idRemap.get(s.boundImageId) || s.boundImageId || activeImageId,
      enabled: s.enabled !== false
    }));

    activeSlotId =
      parsed.activeSlotId && slots.some((s) => s.slotId === parsed.activeSlotId)
        ? parsed.activeSlotId
        : slots[0]?.slotId || 'slot-1';
    if (typeof parsed.autoApply === 'boolean') {
      autoApplyToggle.checked = parsed.autoApply;
    }

    await renderGalleryAndPreview();
    renderSlotBar();
    loadSlotIntoForm(getActiveSlot());
    await saveCurrentScopeConfig();
    await applyAllEnabledSlotsToTab();
    showStatus(`已成功匯入並套用換圖方案（共 ${slots.length} 個區塊）！`);
  } catch (err) {
    showStatus(`匯入方案失敗：${err?.message || err}`, true);
  }
}

async function startElementPicker() {
  const tab = await getActiveHttpTab();
  if (!tab) {
    showStatus('請先切換到一般網頁分頁再點選目標區塊', true);
    return;
  }

  const slot = getActiveSlot();
  try {
    await ensureContentScript(tab.id);
    pickBtnText.textContent = '請在網頁點擊目標（滾輪可切換內/外層）';
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: (scope, sId) => globalThis.__WP_REPLACER_API__?.startPicker(scope, sId),
      args: [activeScopeKey, slot.slotId]
    });
    showStatus(`正在為「${slot.title}」選取目標：可點擊 Logo、遊戲圖卡、按鈕、小圖或背景（滾輪換層）`);
  } catch (err) {
    pickBtnText.textContent = '點選網頁任意圖片／區塊';
    showStatus(`啟動點選模式失敗：${err.message || err}`, true);
  }
}

// --- Event Listeners ---

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});

fileInput.addEventListener('change', async () => {
  if (fileInput.files?.length) {
    await handleIncomingFiles(fileInput.files);
    fileInput.value = '';
  }
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('drag-over');
});

window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) {
    dropZone.classList.remove('drag-over');
  }
});

window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  if (e.dataTransfer?.files?.length) {
    await handleIncomingFiles(e.dataTransfer.files);
  }
});

window.addEventListener('paste', async (e) => {
  const items = Array.from(e.clipboardData?.items || []);
  const imgFiles = items
    .filter((item) => item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter(Boolean);

  if (imgFiles.length > 0) {
    e.preventDefault();
    await handleIncomingFiles(imgFiles);
    if (isAppliedOnCurrentTab) {
      await applySingleSlotToTab(getActiveSlot(), true);
    }
    return;
  }

  const targetTag = document.activeElement?.tagName;
  if (targetTag === 'INPUT' || targetTag === 'TEXTAREA') return;

  const pastedText = e.clipboardData?.getData('text/plain')?.trim() || '';
  if (/^https?:\/\/.+/i.test(pastedText)) {
    e.preventDefault();
    await loadImageFromUrl(pastedText);
  }
});

clearGalleryBtn.addEventListener('click', async () => {
  await clearAllGalleryImages();
});

urlLoadBtn.addEventListener('click', async () => {
  await loadImageFromUrl(urlInput.value);
});

urlInput.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    if (e.isComposing || e.keyCode === 229) return;
    await loadImageFromUrl(urlInput.value);
  }
});

importPresetBtn.addEventListener('click', () => {
  presetFileInput.click();
});

presetFileInput.addEventListener('change', async () => {
  if (presetFileInput.files?.[0]) {
    await importPresetFile(presetFileInput.files[0]);
    presetFileInput.value = '';
  }
});

exportPresetBtn.addEventListener('click', async () => {
  await exportCurrentPagePreset();
});

addSlotBtn.addEventListener('click', async () => {
  if (slots.length >= MAX_SLOTS) return;
  syncFormIntoActiveSlot();
  const nextNum = slots.length + 1;
  const newSlot = createDefaultSlot(`slot-${Date.now().toString(36)}`, nextNum);
  newSlot.boundImageId = activeImageId;
  newSlot.targetMode = 'picked';
  slots.push(newSlot);
  activeSlotId = newSlot.slotId;
  renderSlotBar();
  loadSlotIntoForm(newSlot);
  await saveCurrentScopeConfig();
  showStatus(`已新增「${newSlot.title}」，點擊「點選網頁任意圖片／區塊」即可替換 Logo、圖卡或按鈕`);
});

document.querySelectorAll('input[name="targetMode"]').forEach((radio) => {
  radio.addEventListener('change', async () => {
    updateModePanels();
    syncFormIntoActiveSlot();
    renderSlotBar();
    renderPickedTargetMeta(getActiveSlot());
    await saveCurrentScopeConfig();
  });
});

keywordInput.addEventListener('change', async () => {
  syncFormIntoActiveSlot();
  renderSlotBar();
  await saveCurrentScopeConfig();
});

copySizeBtn.addEventListener('click', async () => {
  await copyTargetDimensions();
});

extractOrigBtn.addEventListener('click', async () => {
  await extractAndCollectOriginalAsset();
});

matchSimilarToggle.addEventListener('change', async () => {
  syncFormIntoActiveSlot();
  await saveCurrentScopeConfig();
  if (getActiveImageMeta()) {
    await applySingleSlotToTab(getActiveSlot(), false);
  }
});

resetTransformBtn.addEventListener('click', async () => {
  const slot = getActiveSlot();
  slot.posX = 50;
  slot.posY = slot.targetMode === 'auto' ? 0 : 50;
  slot.scalePercent = 100;
  slot.dimPercent = 0;
  loadSlotIntoForm(slot);
  await saveCurrentScopeConfig();
  if (isAppliedOnCurrentTab) {
    await applySingleSlotToTab(slot, true);
  }
  showStatus('已重設此區塊的位置、縮放倍率與壓暗比例');
});

document.querySelectorAll('input[name="fitMode"]').forEach((radio) => {
  radio.addEventListener('change', async () => {
    await saveCurrentScopeConfig();
    if (isAppliedOnCurrentTab) await applySingleSlotToTab(getActiveSlot(), true);
  });
});

document.querySelectorAll('input[name="posMode"]').forEach((radio) => {
  radio.addEventListener('change', async () => {
    posYSlider.value = radio.value;
    posYVal.textContent = `${radio.value}%`;
    await saveCurrentScopeConfig();
    if (isAppliedOnCurrentTab) await applySingleSlotToTab(getActiveSlot(), true);
  });
});

posXSlider.addEventListener('input', () => {
  posXVal.textContent = `${posXSlider.value}%`;
  scheduleLiveApply();
});

posXSlider.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
});

posYSlider.addEventListener('input', () => {
  const v = Number(posYSlider.value);
  posYVal.textContent = `${v}%`;
  if (v === 0 || v === 50 || v === 100) {
    setRadioValue('posMode', String(v));
  } else {
    document.querySelectorAll('input[name="posMode"]').forEach((r) => {
      r.checked = false;
    });
  }
  scheduleLiveApply();
});

posYSlider.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
});

scaleSlider.addEventListener('input', () => {
  scaleVal.textContent = `${scaleSlider.value}%`;
  scheduleLiveApply();
});

scaleSlider.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
});

dimSlider.addEventListener('input', () => {
  dimVal.textContent = `${dimSlider.value}%`;
  scheduleLiveApply();
});

dimSlider.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
});

useFillColorToggle.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
  if (isAppliedOnCurrentTab) await applySingleSlotToTab(getActiveSlot(), true);
});

fillColorPicker.addEventListener('input', () => {
  if (!useFillColorToggle.checked) {
    useFillColorToggle.checked = true;
  }
  scheduleLiveApply();
});

fillColorPicker.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
});

sampleEdgeBtn.addEventListener('click', async () => {
  const activeImg = getActiveImageMeta();
  const color = activeImg?.edgeColor || '#141821';
  fillColorPicker.value = color;
  useFillColorToggle.checked = true;
  await saveCurrentScopeConfig();
  if (isAppliedOnCurrentTab) await applySingleSlotToTab(getActiveSlot(), true);
  showStatus(`已套用圖片邊緣主色（${color}）填補留白`);
});

hideTextToggle.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
  if (isAppliedOnCurrentTab) await applySingleSlotToTab(getActiveSlot(), true);
});

fixedBgToggle.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
  if (isAppliedOnCurrentTab) await applySingleSlotToTab(getActiveSlot(), true);
});

pathScopeToggle.addEventListener('change', async () => {
  if (!activeHostname) return;
  syncFormIntoActiveSlot();
  const prevSlotsSnapshot = JSON.parse(JSON.stringify(slots));
  const prevAutoApply = autoApplyToggle.checked;

  const { pathScopedHosts = {}, domainConfigs = {} } = await chrome.storage.local.get([
    'pathScopedHosts',
    'domainConfigs'
  ]);

  if (pathScopeToggle.checked) {
    pathScopedHosts[activeHostname] = true;
  } else {
    delete pathScopedHosts[activeHostname];
  }
  await chrome.storage.local.set({ pathScopedHosts });

  const tab = await getActiveHttpTab();
  if (tab) {
    const nextScope = await resolveTabScopeKey(tab);
    if (nextScope && !domainConfigs[nextScope]) {
      activeScopeKey = nextScope;
      slots = prevSlotsSnapshot;
      autoApplyToggle.checked = prevAutoApply;
      await saveCurrentScopeConfig();
    }
  }

  await syncTabContext();
  showStatus(
    pathScopeToggle.checked
      ? `已切換為子頁面獨立記憶（${activeScopeKey}）`
      : `已切換為同網域共用記憶（${activeScopeKey}）`
  );
});

autoApplyToggle.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
  if (autoApplyToggle.checked && getActiveImageMeta()) {
    await applyAllEnabledSlotsToTab();
  }
});

pickElementBtn.addEventListener('click', async () => {
  await startElementPicker();
});

applyBtn.addEventListener('click', async () => {
  await applyAllEnabledSlotsToTab();
});

cycleLayerBtn.addEventListener('click', async () => {
  if (totalDetectedCandidates <= 1) return;
  const slot = getActiveSlot();
  const nextIdx = ((slot.candidateIndex || 0) + 1) % totalDetectedCandidates;
  await applySingleSlotToTab(slot, false, nextIdx);
});

restoreBtn.addEventListener('click', async () => {
  await restoreActiveTab();
});

compareBtn.addEventListener('pointerdown', async () => {
  if (compareBtn.disabled) return;
  await setHoldCompareState(true);
});

for (const evName of ['pointerup', 'pointerleave', 'pointercancel']) {
  compareBtn.addEventListener(evName, async () => {
    if (compareBtn.classList.contains('is-holding')) {
      await setHoldCompareState(false);
    }
  });
}

compareBtn.addEventListener('keydown', async (e) => {
  if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && !compareBtn.disabled) {
    e.preventDefault();
    await setHoldCompareState(true);
  }
});

compareBtn.addEventListener('keyup', async (e) => {
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    await setHoldCompareState(false);
  }
});

splitCompareBtn.addEventListener('click', async () => {
  await toggleInteractiveSplitCompare();
});

sideBySideBtn.addEventListener('click', async () => {
  await exportSideBySideComparison();
});

versionBtn.addEventListener('click', async () => {
  await triggerUpdateCheck(true);
});

autoUpdateBtn.addEventListener('click', async () => {
  await performInBrowserOneClickUpdate();
});

window.addEventListener('focus', async () => {
  await triggerUpdateCheck(false);
});

copyShotBtn.addEventListener('click', async () => {
  await capturePreviewScreenshot('copy');
});

downloadShotBtn.addEventListener('click', async () => {
  await capturePreviewScreenshot('download');
});

chrome.runtime.onMessage.addListener(async (message) => {
  if (message?.type === 'PICKED_SLOT_COMMITTED') {
    await syncTabContext();
    if (message.slotId && slots.some((s) => s.slotId === message.slotId)) {
      activeSlotId = message.slotId;
      renderSlotBar();
      loadSlotIntoForm(getActiveSlot());
    }
    const slot = getActiveSlot();
    pickBtnText.textContent = '重新點選目標圖片／區塊';
    if (getActiveImageMeta()) {
      await applySingleSlotToTab(slot, false);
    } else {
      showStatus(`已為「${slot.title}」鎖定「${slot.pickedLabel || slot.pickedSelector}」，拖入或選取圖片即可套用`);
    }
  } else if (message?.type === 'CONTEXT_SLOT_SYNCED') {
    await syncTabContext();
    if (message.slotId && slots.some((s) => s.slotId === message.slotId)) {
      activeSlotId = message.slotId;
      renderSlotBar();
      loadSlotIntoForm(getActiveSlot());
    }
    setComparisonToolsEnabled(true);
    const cur = getActiveSlot();
    showStatus(`[${cur.title}] 已透過右鍵替換：${cur.pickedLabel || cur.pickedSelector}`);
  } else if (message?.type === 'AUTO_APPLY_COMPLETED' || message?.type === 'PAGE_SLOTS_APPLIED') {
    const st = await refreshPageActiveStatus();
    if (st.hasActiveSlots && message.type === 'AUTO_APPLY_COMPLETED') {
      const enabledCount = slots.filter((s) => s.enabled !== false).length;
      showStatus(`已於重整後自動維持替換設定（共 ${enabledCount} 個啟用區塊）`);
    }
  } else if (message?.type === 'ACTIVE_SLOT_IMAGE_CYCLED') {
    await syncTabContext();
    await renderGalleryAndPreview();
  } else if (message?.type === 'CONTEXT_RESTORED_ALL') {
    setComparisonToolsEnabled(false);
    showStatus('已還原此頁所有原始畫面');
  } else if (message?.type === 'SPLIT_COMPARE_CLOSED') {
    isSplitActive = false;
    splitCompareBtn.classList.remove('is-active');
  } else if (message?.type === 'PICKER_CANCELLED') {
    const slot = getActiveSlot();
    pickBtnText.textContent = slot.pickedSelector ? '重新點選目標圖片／區塊' : '點選網頁任意圖片／區塊';
    showStatus('已取消點選');
  }
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  if ('updateInfo' in changes) {
    renderUpdateBanner(changes.updateInfo.newValue);
  }
  if (isSavingGalleryLocally) return;
  if ('galleryIndex' in changes || 'activeImageId' in changes) {
    if ('galleryIndex' in changes) {
      galleryIndex = Array.isArray(changes.galleryIndex.newValue)
        ? changes.galleryIndex.newValue
        : [];
    }
    if ('activeImageId' in changes) {
      activeImageId = changes.activeImageId.newValue || galleryIndex[0]?.id || '';
    }
    await renderGalleryAndPreview();
  }
});

chrome.tabs.onActivated.addListener(async () => {
  setComparisonToolsEnabled(false);
  cycleLayerBtn.hidden = true;
  await syncTabContext();
  await triggerUpdateCheck(false);
});

chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  if (tab?.active && (changeInfo.status === 'complete' || changeInfo.url)) {
    await syncTabContext();
  }
});

// 初始化（自動將舊版 Base64 圖庫遷移至高速 IndexedDB）
(async () => {
  const migrated = await globalThis.WPImageDB.ensureGalleryMigrated();
  galleryIndex = migrated.galleryIndex;
  activeImageId = migrated.activeImageId;

  await renderGalleryAndPreview();
  await syncTabContext();

  const { updateInfo } = await chrome.storage.local.get('updateInfo');
  renderUpdateBanner(updateInfo);
  await triggerUpdateCheck(false);
})();
