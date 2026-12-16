// Side Panel Controller v2.0.0 — Multi-image gallery, paste/URL load, per-route image binding,
// multi-slot targets, Y-offset & dimming sliders, edge-color sampling, hold-to-compare, and 1-click screenshot.

const MAX_GALLERY_ITEMS = 8;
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

const addSlotBtn = document.getElementById('add-slot-btn');
const slotBar = document.getElementById('slot-bar');
const modeAutoDesc = document.getElementById('mode-auto-desc');
const modePickedPanel = document.getElementById('mode-picked-panel');
const modeKeywordPanel = document.getElementById('mode-keyword-panel');
const pickElementBtn = document.getElementById('pick-element-btn');
const pickBtnText = document.getElementById('pick-btn-text');
const pickedInfo = document.getElementById('picked-info');
const keywordInput = document.getElementById('keyword-input');

const posYSlider = document.getElementById('pos-y-slider');
const posYVal = document.getElementById('pos-y-val');
const dimSlider = document.getElementById('dim-slider');
const dimVal = document.getElementById('dim-val');
const useFillColorToggle = document.getElementById('use-fill-color');
const fillColorPicker = document.getElementById('fill-color-picker');
const sampleEdgeBtn = document.getElementById('sample-edge-btn');

const fixedBgToggle = document.getElementById('fixed-bg-toggle');
const autoApplyToggle = document.getElementById('auto-apply-toggle');
const applyBtn = document.getElementById('apply-btn');
const restoreBtn = document.getElementById('restore-btn');
const compareBtn = document.getElementById('compare-btn');
const copyShotBtn = document.getElementById('copy-shot-btn');
const downloadShotBtn = document.getElementById('download-shot-btn');
const statusBar = document.getElementById('status-bar');
const statusText = document.getElementById('status-text');
const cycleLayerBtn = document.getElementById('cycle-layer-btn');

let imageGallery = [];
let activeImageId = '';
let activeScopeKey = '';
let slots = [createDefaultSlot('slot-1', 1)];
let activeSlotId = 'slot-1';
let isAppliedOnCurrentTab = false;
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
  // 將 manifest.json 排在最後一個寫入，確保所有檔案皆完整更新後才切換版本號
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
}

async function performInBrowserOneClickUpdate() {
  if (isDiskManifestAlreadyUpdated) {
    await chrome.runtime.sendMessage({ type: 'OPEN_EXT_AND_RELOAD' });
    return;
  }

  // 1. 於使用者點擊手勢當下立即取得資料夾寫入授權（優先重用已記憶的資料夾 Handle）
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

  // 2. 直接在 Chrome 內下載最新 ZIP 並解壓寫入資料夾，完成後自動跳轉管理頁並重載生效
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

function createDefaultSlot(slotId, num) {
  return {
    slotId,
    title: `區塊 ${num}`,
    boundImageId: '',
    targetMode: num === 1 ? 'auto' : 'picked',
    candidateIndex: 0,
    keyword: '',
    pickedSelector: '',
    pickedPseudo: null,
    pickedLabel: '',
    fit: 'cover',
    posY: 0,
    useFillColor: false,
    fillColor: '#141821',
    dimPercent: 0,
    fixedAttachment: false
  };
}

function getActiveSlot() {
  return slots.find((s) => s.slotId === activeSlotId) || slots[0];
}

function getActiveImage() {
  return imageGallery.find((img) => img.id === activeImageId) || imageGallery[0] || null;
}

async function resolveTabScopeKey(tab) {
  const urlStr = tab?.url;
  if (!urlStr || (!urlStr.startsWith('http://') && !urlStr.startsWith('https://'))) {
    return '';
  }
  try {
    const u = new URL(urlStr);
    const p = u.pathname.toLowerCase();
    if (p === '/m' || p.startsWith('/m/') || p === '/mobile' || p.startsWith('/mobile/') || p === '/h5' || p.startsWith('/h5/')) {
      return `${u.hostname} (手機版)`;
    }
    if (p === '/c' || p.startsWith('/c/') || p === '/pc' || p.startsWith('/pc/') || p === '/web' || p.startsWith('/web/')) {
      return `${u.hostname} (Web版)`;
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
        return `${u.hostname} (${isMobile ? '手機版' : 'Web版'})`;
      } catch {}
    }
    return u.hostname;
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

// --- Image Analysis & Edge Color Sampling ---

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('讀取圖片檔案失敗'));
    reader.readAsDataURL(file);
  });
}

function analyzeImageAndEdgeColor(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let edgeColor = '#141821';
      try {
        const canvas = document.createElement('canvas');
        const size = 24;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            if (x > 1 && x < size - 2 && y > 1 && y < size - 2) continue;
            const idx = (y * size + x) * 4;
            if (data[idx + 3] < 32) continue;
            rSum += data[idx];
            gSum += data[idx + 1];
            bSum += data[idx + 2];
            count++;
          }
        }
        if (count > 0) {
          const toHex = (n) => Math.round(n / count).toString(16).padStart(2, '0');
          edgeColor = `#${toHex(rSum)}${toHex(gSum)}${toHex(bSum)}`;
        }
      } catch {}

      resolve({
        width: img.naturalWidth,
        height: img.naturalHeight,
        edgeColor
      });
    };
    img.onerror = () => resolve({ width: 0, height: 0, edgeColor: '#141821' });
    img.src = dataUrl;
  });
}

function renderGalleryAndPreview() {
  const activeImg = getActiveImage();
  if (!activeImg) {
    emptyState.hidden = false;
    previewState.hidden = true;
    galleryWrap.hidden = true;
    applyBtn.disabled = true;
    imageMetaEl.textContent = '可拖入多圖或按 Cmd+V 貼上';
    return;
  }

  activeImageId = activeImg.id;
  previewImg.src = activeImg.dataUrl;
  fileNameEl.textContent = activeImg.name || '未命名圖片';

  const orient = activeImg.width >= activeImg.height ? 'Web 橫式' : '手機直式';
  const dimText = activeImg.width && activeImg.height ? `${orient} ${activeImg.width}×${activeImg.height}` : '';
  const sizeText = activeImg.size ? formatBytes(activeImg.size) : '';
  imageMetaEl.textContent = [dimText, sizeText].filter(Boolean).join(' · ') || '已載入圖片';

  emptyState.hidden = true;
  previewState.hidden = false;
  applyBtn.disabled = false;

  galleryCountEl.textContent = `${imageGallery.length}/${MAX_GALLERY_ITEMS}`;
  galleryWrap.hidden = false;
  galleryStrip.textContent = '';

  for (const item of imageGallery) {
    const card = document.createElement('div');
    card.className = `thumb-card${item.id === activeImageId ? ' is-active' : ''}`;
    card.setAttribute('role', 'listitem');

    const selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className = 'thumb-select-btn';
    selectBtn.title = `${item.name}（點擊切換，按 Delete 刪除）`;
    selectBtn.setAttribute('aria-label', `切換至 ${item.name}`);

    const imgEl = document.createElement('img');
    imgEl.src = item.dataUrl;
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
      renderGalleryAndPreview();
      await persistGalleryState();
      await saveCurrentScopeConfig();
      if (isAppliedOnCurrentTab) {
        await applyActiveSlotToTab(true);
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

async function persistGalleryState() {
  const activeImg = getActiveImage();
  isSavingGalleryLocally = true;
  try {
    await chrome.storage.local.remove('currentImage');
    await chrome.storage.local.set({
      imageGallery,
      activeImageId: activeImg ? activeImg.id : ''
    });
  } catch (err) {
    console.warn('儲存圖庫至 storage 時發生容量限制:', err);
  } finally {
    isSavingGalleryLocally = false;
  }
}

async function addImageEntry({ name, size, dataUrl }) {
  const { width, height, edgeColor } = await analyzeImageAndEdgeColor(dataUrl);
  const entry = {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name || '貼上圖片',
    size: size || Math.round((dataUrl.length * 3) / 4),
    width,
    height,
    edgeColor,
    dataUrl
  };

  imageGallery = [entry, ...imageGallery.filter((x) => x.dataUrl !== dataUrl)].slice(0, MAX_GALLERY_ITEMS);
  activeImageId = entry.id;

  const slot = getActiveSlot();
  slot.boundImageId = entry.id;
  if (!slot.useFillColor) {
    slot.fillColor = edgeColor;
    fillColorPicker.value = edgeColor;
  }

  renderGalleryAndPreview();
  await persistGalleryState();
  await saveCurrentScopeConfig();
  return entry;
}

async function removeGalleryImage(id) {
  const removed = imageGallery.find((x) => x.id === id);
  imageGallery = imageGallery.filter((x) => x.id !== id);
  if (activeImageId === id || !imageGallery.some((x) => x.id === activeImageId)) {
    activeImageId = imageGallery[0]?.id || '';
  }

  for (const s of slots) {
    if (s.boundImageId === id) {
      s.boundImageId = activeImageId;
    }
  }

  renderGalleryAndPreview();
  await persistGalleryState();
  await saveCurrentScopeConfig();
  showStatus(removed ? `已刪除候選圖片「${removed.name}」` : '已刪除候選圖片');
}

async function clearAllGalleryImages() {
  imageGallery = [];
  activeImageId = '';
  for (const s of slots) {
    s.boundImageId = '';
  }
  renderGalleryAndPreview();
  await persistGalleryState();
  await saveCurrentScopeConfig();
  showStatus('已清空所有候選圖片');
}

async function handleImageFiles(fileList) {
  const files = Array.from(fileList || []).filter(
    (f) => f.type.startsWith('image/') || /\.(webp|png|jpe?g|avif|gif|svg|bmp)$/i.test(f.name)
  );
  if (files.length === 0) {
    showStatus('請提供有效的圖片檔案（WebP、PNG、JPG、AVIF、SVG）', true);
    return;
  }

  let lastEntry = null;
  for (const file of files.slice(0, MAX_GALLERY_ITEMS)) {
    const dataUrl = await readFileAsDataUrl(file);
    lastEntry = await addImageEntry({ name: file.name, size: file.size, dataUrl });
  }

  if (lastEntry) {
    const msg = files.length > 1 ? `已載入 ${files.length} 張候選圖片` : `已載入「${lastEntry.name}」`;
    showStatus(`${msg}，點擊下方按鈕或縮圖即可替換`);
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
      await applyActiveSlotToTab(true);
    }
  } catch (err) {
    showStatus(`無法讀取該圖片網址：${err.message || err}`, true);
  } finally {
    urlLoadBtn.disabled = false;
  }
}

// --- Multi-Slot Management ---

function renderSlotBar() {
  slotBar.textContent = '';
  addSlotBtn.disabled = slots.length >= MAX_SLOTS;

  slots.forEach((slot, idx) => {
    const pill = document.createElement('div');
    pill.className = `slot-pill${slot.slotId === activeSlotId ? ' is-active' : ''}`;
    pill.setAttribute('role', 'tab');
    pill.setAttribute('aria-selected', String(slot.slotId === activeSlotId));
    pill.tabIndex = 0;

    const label = document.createElement('span');
    label.textContent = slot.title || `區塊 ${idx + 1}`;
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

    pill.addEventListener('click', () => switchActiveSlot(slot.slotId));
    pill.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        switchActiveSlot(slot.slotId);
      }
    });

    slotBar.appendChild(pill);
  });
}

function loadSlotIntoForm(slot) {
  if (slot.boundImageId && imageGallery.some((g) => g.id === slot.boundImageId)) {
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

  setRadioValue('fitMode', slot.fit || 'cover');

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

  const dim = Number(slot.dimPercent ?? 0);
  dimSlider.value = String(dim);
  dimVal.textContent = `${dim}%`;

  useFillColorToggle.checked = Boolean(slot.useFillColor);
  fillColorPicker.value = slot.fillColor || getActiveImage()?.edgeColor || '#141821';
  fixedBgToggle.checked = Boolean(slot.fixedAttachment);
}

function syncFormIntoActiveSlot() {
  const slot = getActiveSlot();
  slot.boundImageId = activeImageId || slot.boundImageId;
  slot.targetMode = getRadioValue('targetMode', 'auto');
  slot.keyword = keywordInput.value.trim();
  slot.fit = getRadioValue('fitMode', 'cover');
  slot.posY = Number(posYSlider.value) || 0;
  slot.dimPercent = Number(dimSlider.value) || 0;
  slot.useFillColor = useFillColorToggle.checked;
  slot.fillColor = fillColorPicker.value || '#141821';
  slot.fixedAttachment = fixedBgToggle.checked;
}

function switchActiveSlot(slotId) {
  syncFormIntoActiveSlot();
  activeSlotId = slotId;
  renderSlotBar();
  loadSlotIntoForm(getActiveSlot());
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
  slots.forEach((s, idx) => {
    s.title = `區塊 ${idx + 1}`;
  });
  activeSlotId = slots[0].slotId;
  renderSlotBar();
  loadSlotIntoForm(getActiveSlot());
  await saveCurrentScopeConfig();
  showStatus('已移除並還原該區塊');
}

async function saveCurrentScopeConfig() {
  syncFormIntoActiveSlot();
  const slot = getActiveSlot();

  await chrome.storage.local.set({
    globalFitSettings: {
      fit: slot.fit,
      position: `center ${slot.posY}%`,
      fixedAttachment: slot.fixedAttachment
    }
  });

  if (!activeScopeKey) return;

  const { domainConfigs = {} } = await chrome.storage.local.get('domainConfigs');
  domainConfigs[activeScopeKey] = {
    boundImageId: slot.boundImageId || activeImageId,
    targetMode: slot.targetMode,
    candidateIndex: slot.candidateIndex || 0,
    keyword: slot.keyword,
    pickedSelector: slot.pickedSelector,
    pickedPseudo: slot.pickedPseudo || null,
    pickedLabel: slot.pickedLabel,
    fit: slot.fit,
    posY: slot.posY,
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
  const { domainConfigs = {}, globalFitSettings = {} } = await chrome.storage.local.get([
    'domainConfigs',
    'globalFitSettings'
  ]);

  if (!tab) {
    activeScopeKey = '';
    domainBadge.textContent = '非一般網頁';
    autoApplyToggle.checked = false;
    autoApplyToggle.disabled = true;
    compareBtn.disabled = true;
    return;
  }

  autoApplyToggle.disabled = false;
  ensureContentScript(tab.id).catch(() => {});
  activeScopeKey = await resolveTabScopeKey(tab);
  domainBadge.textContent = activeScopeKey;

  const uHost = new URL(tab.url).hostname;
  const site = domainConfigs[activeScopeKey] || domainConfigs[uHost] || {};

  if (Array.isArray(site.slots) && site.slots.length > 0) {
    slots = site.slots.map((s, idx) => ({
      ...createDefaultSlot(s.slotId || `slot-${idx + 1}`, idx + 1),
      ...s,
      title: `區塊 ${idx + 1}`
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
    def.posY = site.posY ?? 0;
    def.useFillColor = Boolean(site.useFillColor);
    def.fillColor = site.fillColor || getActiveImage()?.edgeColor || '#141821';
    def.dimPercent = site.dimPercent ?? 0;
    def.fixedAttachment = Boolean(site.fixedAttachment ?? globalFitSettings.fixedAttachment ?? false);
    slots = [def];
  }

  activeSlotId = slots[0].slotId;
  autoApplyToggle.checked = Boolean(site.autoApply);
  renderSlotBar();
  loadSlotIntoForm(getActiveSlot());
}

// --- Apply, Restore, Compare, Screenshot ---

async function applyActiveSlotToTab(isLiveAdjustment = false, overrideCandidateIndex = null) {
  const activeImg = getActiveImage();
  if (!activeImg?.dataUrl) {
    if (!isLiveAdjustment) showStatus('請先拖入、貼上或載入一張背景圖片', true);
    return;
  }

  const tab = await getActiveHttpTab();
  if (!tab) {
    if (!isLiveAdjustment) showStatus('請先切換到 http 或 https 網頁分頁再進行替換', true);
    return;
  }

  const slot = getActiveSlot();
  if (overrideCandidateIndex !== null) {
    slot.candidateIndex = overrideCandidateIndex;
  }
  slot.boundImageId = activeImg.id;
  await saveCurrentScopeConfig();

  if (slot.targetMode === 'keyword' && !slot.keyword) {
    if (!isLiveAdjustment) showStatus('請輸入要匹配的圖片檔名或網址關鍵字', true);
    keywordInput.focus();
    return;
  }

  if (slot.targetMode === 'picked' && !slot.pickedSelector) {
    if (!isLiveAdjustment) showStatus('請先點擊「在網頁點選目標區塊」鎖定要替換的位置', true);
    return;
  }

  try {
    await ensureContentScript(tab.id);
    const payload = {
      slotId: slot.slotId,
      dataUrl: activeImg.dataUrl,
      targetMode: slot.targetMode,
      candidateIndex: slot.candidateIndex || 0,
      keyword: slot.keyword,
      pickedSelector: slot.pickedSelector,
      pickedPseudo: slot.pickedPseudo || null,
      fit: slot.fit,
      position: `center ${slot.posY}%`,
      useFillColor: slot.useFillColor,
      fillColor: slot.fillColor,
      dimPercent: slot.dimPercent,
      fixedAttachment: slot.fixedAttachment,
      keepObserving: autoApplyToggle.checked
    };

    const execResults = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: (cfg) => globalThis.__WP_REPLACER_API__?.apply(cfg),
      args: [payload]
    });

    const okResults = (execResults || []).map((r) => r?.result).filter((res) => res?.ok);
    if (okResults.length > 0) {
      isAppliedOnCurrentTab = true;
      compareBtn.disabled = false;
      const primaryRes = okResults.find((r) => r.targetLabel) || okResults[0];
      const primaryLabel = primaryRes.targetLabel || '主背景';
      totalDetectedCandidates = primaryRes.totalCandidates || 1;
      slot.candidateIndex = primaryRes.usedCandidateIndex ?? 0;

      await saveCurrentScopeConfig();

      const layerInfo =
        slot.targetMode === 'auto' && totalDetectedCandidates > 1
          ? { index: slot.candidateIndex, total: totalDetectedCandidates }
          : null;

      showStatus(`[${slot.title}] 已替換：${primaryLabel}`, false, layerInfo);
    } else {
      const firstErr = (execResults || []).map((r) => r?.result?.message).find(Boolean);
      showStatus(firstErr || '未偵測到背景區塊，請切換至「點選區塊」直接點擊網頁背景', true);
    }
  } catch (err) {
    showStatus(`無法在此頁面執行替換：${err.message || err}`, true);
  }
}

function scheduleLiveApply() {
  if (!isAppliedOnCurrentTab || !getActiveImage()) return;
  if (liveSliderRaf) cancelAnimationFrame(liveSliderRaf);
  liveSliderRaf = requestAnimationFrame(async () => {
    liveSliderRaf = 0;
    await applyActiveSlotToTab(true);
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
      func: () => globalThis.__WP_REPLACER_API__?.restoreAll()
    });
    isAppliedOnCurrentTab = false;
    compareBtn.disabled = true;
    showStatus('已還原頁面所有原始背景');
  } catch {
    showStatus('已還原設定（若畫面未更新可重新整理頁面）');
  }
}

async function setHoldCompareState(showOriginal) {
  const tab = await getActiveHttpTab();
  if (!tab) return;
  compareBtn.classList.toggle('is-holding', showOriginal);
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: (flag) => globalThis.__WP_REPLACER_API__?.setCompareOriginal(flag),
      args: [showOriginal]
    });
  } catch {}
}

async function capturePreviewScreenshot(mode) {
  const tab = await getActiveHttpTab();
  if (!tab) {
    showStatus('請先切換至要截圖的網頁分頁', true);
    return;
  }

  try {
    const pngDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    if (mode === 'copy') {
      const resp = await fetch(pngDataUrl);
      const blob = await resp.blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      showStatus('已將預覽截圖複製到剪貼簿，可直接貼上分享');
    } else {
      const safeHost = (activeScopeKey || 'preview').replace(/[^a-z0-9.-]/gi, '_');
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
    await handleImageFiles(fileInput.files);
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
    await handleImageFiles(e.dataTransfer.files);
  }
});

// 支援在側邊欄任意處按 Cmd+V / Ctrl+V 直接貼上剪貼簿圖片或圖片網址
window.addEventListener('paste', async (e) => {
  const items = Array.from(e.clipboardData?.items || []);
  const imgFiles = items
    .filter((item) => item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter(Boolean);

  if (imgFiles.length > 0) {
    e.preventDefault();
    await handleImageFiles(imgFiles);
    if (isAppliedOnCurrentTab) {
      await applyActiveSlotToTab(true);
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
    await loadImageFromUrl(urlInput.value);
  }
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
    await saveCurrentScopeConfig();
  });
});

keywordInput.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
});

document.querySelectorAll('input[name="fitMode"]').forEach((radio) => {
  radio.addEventListener('change', async () => {
    await saveCurrentScopeConfig();
    if (isAppliedOnCurrentTab) await applyActiveSlotToTab(true);
  });
});

document.querySelectorAll('input[name="posMode"]').forEach((radio) => {
  radio.addEventListener('change', async () => {
    posYSlider.value = radio.value;
    posYVal.textContent = `${radio.value}%`;
    await saveCurrentScopeConfig();
    if (isAppliedOnCurrentTab) await applyActiveSlotToTab(true);
  });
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

dimSlider.addEventListener('input', () => {
  dimVal.textContent = `${dimSlider.value}%`;
  scheduleLiveApply();
});

dimSlider.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
});

useFillColorToggle.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
  if (isAppliedOnCurrentTab) await applyActiveSlotToTab(true);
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
  const activeImg = getActiveImage();
  const color = activeImg?.edgeColor || '#141821';
  fillColorPicker.value = color;
  useFillColorToggle.checked = true;
  await saveCurrentScopeConfig();
  if (isAppliedOnCurrentTab) await applyActiveSlotToTab(true);
  showStatus(`已套用圖片邊緣主色（${color}）填補留白`);
});

fixedBgToggle.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
  if (isAppliedOnCurrentTab) await applyActiveSlotToTab(true);
});

autoApplyToggle.addEventListener('change', async () => {
  await saveCurrentScopeConfig();
  if (autoApplyToggle.checked && getActiveImage()) {
    await applyActiveSlotToTab(true);
  }
});

pickElementBtn.addEventListener('click', async () => {
  await startElementPicker();
});

applyBtn.addEventListener('click', async () => {
  await applyActiveSlotToTab(false);
});

cycleLayerBtn.addEventListener('click', async () => {
  if (totalDetectedCandidates <= 1) return;
  const slot = getActiveSlot();
  const nextIdx = ((slot.candidateIndex || 0) + 1) % totalDetectedCandidates;
  await applyActiveSlotToTab(false, nextIdx);
});

restoreBtn.addEventListener('click', async () => {
  await restoreActiveTab();
});

// 按住對比原圖（支援滑鼠按住與鍵盤空白鍵按住）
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
  if (message?.type === 'ELEMENT_PICKED') {
    pickBtnText.textContent = '重新點選目標圖片／區塊';
    const slot = slots.find((s) => s.slotId === message.slotId) || getActiveSlot();
    slot.targetMode = 'picked';
    slot.pickedSelector = message.selector || '';
    slot.pickedPseudo = message.pickedPseudo || null;
    slot.pickedLabel = message.label || '';
    if (message.recommendedFit) {
      slot.fit = message.recommendedFit;
    }
    if (typeof message.recommendedPosY === 'number') {
      slot.posY = message.recommendedPosY;
    }
    activeSlotId = slot.slotId;
    renderSlotBar();
    loadSlotIntoForm(slot);
    await saveCurrentScopeConfig();

    if (getActiveImage()?.dataUrl) {
      await applyActiveSlotToTab(false);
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
    isAppliedOnCurrentTab = true;
    compareBtn.disabled = false;
    const cur = getActiveSlot();
    showStatus(`[${cur.title}] 已透過右鍵替換：${cur.pickedLabel || cur.pickedSelector}`);
  } else if (message?.type === 'PICKER_CANCELLED') {
    const slot = getActiveSlot();
    pickBtnText.textContent = slot.pickedSelector ? '重新點選目標圖片／區塊' : '點選網頁任意圖片／區塊';
    showStatus('已取消點選');
  }
});

// 監聽右鍵收錄圖片、其他視窗刪除、快捷鍵切圖或背景自動檢查到新版時的 storage 更新，即時同步側邊欄
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if ('updateInfo' in changes) {
    renderUpdateBanner(changes.updateInfo.newValue);
  }
  if (isSavingGalleryLocally) return;
  if ('imageGallery' in changes || 'activeImageId' in changes) {
    if ('imageGallery' in changes) {
      imageGallery = Array.isArray(changes.imageGallery.newValue)
        ? changes.imageGallery.newValue
        : [];
    }
    if ('activeImageId' in changes) {
      activeImageId = changes.activeImageId.newValue || imageGallery[0]?.id || '';
    }
    renderGalleryAndPreview();
  }
});

chrome.tabs.onActivated.addListener(async () => {
  isAppliedOnCurrentTab = false;
  compareBtn.disabled = true;
  cycleLayerBtn.hidden = true;
  await syncTabContext();
  await triggerUpdateCheck(false);
});

chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  if (tab?.active && (changeInfo.status === 'complete' || changeInfo.url)) {
    await syncTabContext();
  }
});

// 初始化（相容舊版 currentImage 自動升級至多圖候選清單）
(async () => {
  const stored = await chrome.storage.local.get(['imageGallery', 'activeImageId', 'currentImage']);
  if (Array.isArray(stored.imageGallery)) {
    imageGallery = stored.imageGallery;
    activeImageId = stored.activeImageId || imageGallery[0]?.id || '';
  } else if (stored.currentImage?.dataUrl) {
    const upgraded = {
      id: `img-migrated-${Date.now()}`,
      edgeColor: '#141821',
      ...stored.currentImage
    };
    imageGallery = [upgraded];
    activeImageId = upgraded.id;
    await persistGalleryState();
  }

  renderGalleryAndPreview();
  await syncTabContext();

  const { updateInfo } = await chrome.storage.local.get('updateInfo');
  renderUpdateBanner(updateInfo);
  await triggerUpdateCheck(false);
})();
