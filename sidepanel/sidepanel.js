// Side Panel Controller — Manifest V3 (async/await only, no inline handlers)

const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const emptyState = document.getElementById('empty-state');
const previewState = document.getElementById('preview-state');
const previewImg = document.getElementById('preview-img');
const fileNameEl = document.getElementById('file-name');
const imageMetaEl = document.getElementById('image-meta');
const domainBadge = document.getElementById('domain-badge');

const modeAutoDesc = document.getElementById('mode-auto-desc');
const modePickedPanel = document.getElementById('mode-picked-panel');
const modeKeywordPanel = document.getElementById('mode-keyword-panel');
const pickElementBtn = document.getElementById('pick-element-btn');
const pickBtnText = document.getElementById('pick-btn-text');
const pickedInfo = document.getElementById('picked-info');
const keywordInput = document.getElementById('keyword-input');

const fixedBgToggle = document.getElementById('fixed-bg-toggle');
const autoApplyToggle = document.getElementById('auto-apply-toggle');
const applyBtn = document.getElementById('apply-btn');
const restoreBtn = document.getElementById('restore-btn');
const statusBar = document.getElementById('status-bar');
const statusText = document.getElementById('status-text');
const cycleLayerBtn = document.getElementById('cycle-layer-btn');

let activeImageDataUrl = '';
let activeTabHostname = '';
let isAppliedOnCurrentTab = false;
let currentCandidateIndex = 0;
let totalDetectedCandidates = 0;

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
  const target = document.querySelector(`input[name="${name}"][value="${CSS.escape(value)}"]`);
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
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) return null;
  if (!tab.url.startsWith('http://') && !tab.url.startsWith('https://')) return null;
  return tab;
}

async function ensureContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ['content/replacer.js']
  });
}

function renderImagePreview(meta) {
  if (!meta?.dataUrl) {
    activeImageDataUrl = '';
    emptyState.hidden = false;
    previewState.hidden = true;
    applyBtn.disabled = true;
    imageMetaEl.textContent = '支援 Web 橫圖／手機直圖';
    return;
  }

  activeImageDataUrl = meta.dataUrl;
  previewImg.src = meta.dataUrl;
  fileNameEl.textContent = meta.name || '未命名圖片';

  const orient = meta.width >= meta.height ? 'Web 橫式' : '手機直式';
  const dimText = meta.width && meta.height ? `${orient} ${meta.width}×${meta.height}` : '';
  const sizeText = meta.size ? formatBytes(meta.size) : '';
  imageMetaEl.textContent = [dimText, sizeText].filter(Boolean).join(' · ') || '已載入圖片';

  emptyState.hidden = true;
  previewState.hidden = false;
  applyBtn.disabled = false;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('讀取圖片檔案失敗'));
    reader.readAsDataURL(file);
  });
}

function probeImageDimensions(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = dataUrl;
  });
}

async function handleImageFile(file) {
  if (!file) return;
  const isImage = file.type.startsWith('image/') || /\.(webp|png|jpe?g|avif|gif|svg|bmp)$/i.test(file.name);
  if (!isImage) {
    showStatus('請拖入有效的圖片檔案（WebP、PNG、JPG、AVIF、SVG）', true);
    return;
  }

  try {
    const dataUrl = await readFileAsDataUrl(file);
    const { width, height } = await probeImageDimensions(dataUrl);
    const currentImage = {
      name: file.name,
      size: file.size,
      width,
      height,
      dataUrl
    };

    renderImagePreview(currentImage);

    try {
      await chrome.storage.local.set({ currentImage });
      showStatus(`已載入「${file.name}」，點擊下方按鈕即可替換背景`);
    } catch {
      showStatus(`已載入「${file.name}」（檔案較大僅於本次開啟期間有效），可直接點擊替換`);
    }
  } catch (err) {
    showStatus(err.message || '圖片載入失敗', true);
  }
}

async function saveCurrentDomainConfig() {
  const fit = getRadioValue('fitMode', 'cover');
  const position = getRadioValue('posMode', 'center top');
  const fixedAttachment = fixedBgToggle.checked;

  await chrome.storage.local.set({
    globalFitSettings: { fit, position, fixedAttachment }
  });

  if (!activeTabHostname) return;

  const { domainConfigs = {} } = await chrome.storage.local.get('domainConfigs');
  const prev = domainConfigs[activeTabHostname] || {};
  domainConfigs[activeTabHostname] = {
    ...prev,
    targetMode: getRadioValue('targetMode', 'auto'),
    candidateIndex: currentCandidateIndex,
    keyword: keywordInput.value.trim(),
    fit,
    position,
    fixedAttachment,
    autoApply: autoApplyToggle.checked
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
    activeTabHostname = '';
    domainBadge.textContent = '非一般網頁';
    autoApplyToggle.checked = false;
    autoApplyToggle.disabled = true;
    return;
  }

  autoApplyToggle.disabled = false;
  activeTabHostname = new URL(tab.url).hostname;
  domainBadge.textContent = activeTabHostname;

  const site = domainConfigs[activeTabHostname] || {};
  currentCandidateIndex = Number.isInteger(site.candidateIndex) ? site.candidateIndex : 0;
  setRadioValue('targetMode', site.targetMode || 'auto');
  updateModePanels();

  keywordInput.value = site.keyword || '';
  setRadioValue('fitMode', site.fit || globalFitSettings.fit || 'cover');
  setRadioValue('posMode', site.position || globalFitSettings.position || 'center top');
  fixedBgToggle.checked = Boolean(site.fixedAttachment ?? globalFitSettings.fixedAttachment ?? false);
  autoApplyToggle.checked = Boolean(site.autoApply);

  if (site.pickedSelector) {
    pickedInfo.textContent = `已鎖定：${site.pickedLabel || site.pickedSelector}`;
  } else {
    pickedInfo.textContent = '尚未指定區塊，請點擊上方按鈕後至網頁點選背景';
  }
}

async function applyWallpaperToActiveTab(isLiveAdjustment = false, overrideCandidateIndex = null) {
  if (!activeImageDataUrl) {
    if (!isLiveAdjustment) showStatus('請先拖入或選取一張背景圖片', true);
    return;
  }

  const tab = await getActiveHttpTab();
  if (!tab) {
    if (!isLiveAdjustment) showStatus('請先切換到 http 或 https 網頁分頁再進行替換', true);
    return;
  }

  if (overrideCandidateIndex !== null) {
    currentCandidateIndex = overrideCandidateIndex;
  } else if (!isLiveAdjustment && getRadioValue('targetMode', 'auto') === 'auto') {
    // 主動點擊「一鍵替換背景」時使用此網域已記憶的層級（預設 0 最推薦層）
  }

  await saveCurrentDomainConfig();

  const targetMode = getRadioValue('targetMode', 'auto');
  const keyword = keywordInput.value.trim();
  const { domainConfigs = {} } = await chrome.storage.local.get('domainConfigs');
  const pickedSelector = domainConfigs[activeTabHostname]?.pickedSelector || '';

  if (targetMode === 'keyword' && !keyword) {
    if (!isLiveAdjustment) showStatus('請輸入要匹配的圖片檔名或網址關鍵字', true);
    keywordInput.focus();
    return;
  }

  if (targetMode === 'picked' && !pickedSelector) {
    if (!isLiveAdjustment) showStatus('請先點擊「在網頁點選目標區塊」鎖定要替換的位置', true);
    return;
  }

  try {
    await ensureContentScript(tab.id);
    const payload = {
      dataUrl: activeImageDataUrl,
      targetMode,
      candidateIndex: currentCandidateIndex,
      keyword,
      pickedSelector,
      fit: getRadioValue('fitMode', 'cover'),
      position: getRadioValue('posMode', 'center top'),
      fixedAttachment: fixedBgToggle.checked,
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
      const primaryRes = okResults.find((r) => r.targetLabel) || okResults[0];
      const primaryLabel = primaryRes.targetLabel || '主背景';
      totalDetectedCandidates = primaryRes.totalCandidates || 1;
      currentCandidateIndex = primaryRes.usedCandidateIndex ?? 0;

      await saveCurrentDomainConfig();

      const layerInfo =
        targetMode === 'auto' && totalDetectedCandidates > 1
          ? { index: currentCandidateIndex, total: totalDetectedCandidates }
          : null;

      showStatus(`已替換：${primaryLabel}`, false, layerInfo);
    } else {
      const firstErr = (execResults || []).map((r) => r?.result?.message).find(Boolean);
      showStatus(firstErr || '未偵測到背景區塊，請切換至「點選區塊」直接點擊網頁背景', true);
    }
  } catch (err) {
    showStatus(`無法在此頁面執行替換：${err.message || err}`, true);
  }
}

async function restoreActiveTab() {
  const tab = await getActiveHttpTab();
  if (!tab) {
    showStatus('請切換到一般網頁分頁後再執行還原', true);
    return;
  }

  try {
    currentCandidateIndex = 0;
    if (autoApplyToggle.checked) {
      autoApplyToggle.checked = false;
    }
    await saveCurrentDomainConfig();

    await ensureContentScript(tab.id);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => globalThis.__WP_REPLACER_API__?.restore()
    });
    isAppliedOnCurrentTab = false;
    showStatus('已還原頁面原始背景');
  } catch {
    showStatus('已還原設定（若畫面未更新可重新整理頁面）');
  }
}

async function startElementPicker() {
  const tab = await getActiveHttpTab();
  if (!tab) {
    showStatus('請先切換到一般網頁分頁再點選目標區塊', true);
    return;
  }

  try {
    await ensureContentScript(tab.id);
    pickBtnText.textContent = '請在網頁點擊背景（滾輪可切換上/下層）';
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: (host) => globalThis.__WP_REPLACER_API__?.startPicker(host),
      args: [activeTabHostname]
    });
    showStatus('已穿透前景遮罩，移動滑鼠並點擊背景（滑動滾輪可切換上/下圖層）');
  } catch (err) {
    pickBtnText.textContent = '在網頁點選目標區塊';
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
  if (fileInput.files?.[0]) {
    await handleImageFile(fileInput.files[0]);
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
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    await handleImageFile(file);
  }
});

document.querySelectorAll('input[name="targetMode"]').forEach((radio) => {
  radio.addEventListener('change', async () => {
    updateModePanels();
    await saveCurrentDomainConfig();
  });
});

keywordInput.addEventListener('change', async () => {
  await saveCurrentDomainConfig();
});

document.querySelectorAll('input[name="fitMode"], input[name="posMode"]').forEach((radio) => {
  radio.addEventListener('change', async () => {
    await saveCurrentDomainConfig();
    if (isAppliedOnCurrentTab && activeImageDataUrl) {
      await applyWallpaperToActiveTab(true);
    }
  });
});

fixedBgToggle.addEventListener('change', async () => {
  await saveCurrentDomainConfig();
  if (isAppliedOnCurrentTab && activeImageDataUrl) {
    await applyWallpaperToActiveTab(true);
  }
});

autoApplyToggle.addEventListener('change', async () => {
  await saveCurrentDomainConfig();
  if (autoApplyToggle.checked && activeImageDataUrl) {
    await applyWallpaperToActiveTab(true);
  }
});

pickElementBtn.addEventListener('click', async () => {
  await startElementPicker();
});

applyBtn.addEventListener('click', async () => {
  await applyWallpaperToActiveTab(false);
});

cycleLayerBtn.addEventListener('click', async () => {
  if (totalDetectedCandidates <= 1) return;
  const nextIdx = (currentCandidateIndex + 1) % totalDetectedCandidates;
  await applyWallpaperToActiveTab(false, nextIdx);
});

restoreBtn.addEventListener('click', async () => {
  await restoreActiveTab();
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'ELEMENT_PICKED') {
    pickBtnText.textContent = '重新點選目標區塊';
    pickedInfo.textContent = `已鎖定：${message.label || message.selector}`;
    showStatus(`已鎖定「${message.label || message.selector}」，點擊一鍵替換即可套用`);
  } else if (message?.type === 'PICKER_CANCELLED') {
    pickBtnText.textContent = '在網頁點選目標區塊';
    showStatus('已取消點選區塊');
  }
});

chrome.tabs.onActivated.addListener(async () => {
  isAppliedOnCurrentTab = false;
  cycleLayerBtn.hidden = true;
  await syncTabContext();
});

chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  if (tab?.active && (changeInfo.status === 'complete' || changeInfo.url)) {
    await syncTabContext();
  }
});

(async () => {
  const { currentImage } = await chrome.storage.local.get('currentImage');
  if (currentImage?.dataUrl) {
    renderImagePreview(currentImage);
  }
  await syncTabContext();
})();
