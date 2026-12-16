// Manifest V3 Service Worker v2.0.0 — stateless (all state stored in chrome.storage.local)

const MENU_REPLACE_HERE = 'wp-replace-clicked-element';
const MENU_COLLECT_IMAGE = 'wp-collect-image-to-gallery';
const MENU_RESTORE_ALL = 'wp-restore-all-backgrounds';
const UPDATE_ALARM_NAME = 'wp-check-github-update';
const GITHUB_API_MANIFEST_URL =
  'https://api.github.com/repos/workmao888-boop/wallpaper-replacer-extension/contents/manifest.json?ref=main';
const GITHUB_RAW_MANIFEST_URL =
  'https://raw.githubusercontent.com/workmao888-boop/wallpaper-replacer-extension/main/manifest.json';
const GITHUB_ZIP_DOWNLOAD_URL =
  'https://github.com/workmao888-boop/wallpaper-replacer-extension/archive/refs/heads/main.zip';

function isNewerSemver(remoteVer, localVer) {
  if (!remoteVer || !localVer) return false;
  const rParts = String(remoteVer).trim().replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const lParts = String(localVer).trim().replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(rParts.length, lParts.length);
  for (let i = 0; i < len; i++) {
    const r = rParts[i] || 0;
    const l = lParts[i] || 0;
    if (r > l) return true;
    if (r < l) return false;
  }
  return false;
}

async function fetchRemoteManifestJson(preferInstantApi = false) {
  if (preferInstantApi) {
    try {
      const apiResp = await fetch(`${GITHUB_API_MANIFEST_URL}&_=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github.raw+json'
        }
      });
      if (apiResp.ok) {
        return await apiResp.json();
      }
    } catch {}
  }

  const rawResp = await fetch(`${GITHUB_RAW_MANIFEST_URL}?t=${Date.now()}`, {
    cache: 'no-store'
  });
  if (!rawResp.ok) {
    return null;
  }
  return await rawResp.json();
}

async function checkGithubUpdate(preferInstantApi = false) {
  const localVersion = chrome.runtime.getManifest().version;
  try {
    const remoteManifest = await fetchRemoteManifestJson(preferInstantApi);
    if (!remoteManifest) {
      return { ok: false, localVersion };
    }
    const remoteVersion = String(remoteManifest?.version || '').trim();
    const hasUpdate = isNewerSemver(remoteVersion, localVersion);

    const updateInfo = {
      hasUpdate,
      localVersion,
      remoteVersion: remoteVersion || localVersion,
      downloadUrl: GITHUB_ZIP_DOWNLOAD_URL,
      checkedAt: Date.now()
    };

    await chrome.storage.local.set({ updateInfo });

    if (hasUpdate) {
      await chrome.action.setBadgeText({ text: 'NEW' });
      await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }

    return { ok: true, ...updateInfo };
  } catch {
    return { ok: false, localVersion };
  }
}

async function setupUpdateAlarm() {
  try {
    await chrome.alarms.create(UPDATE_ALARM_NAME, { periodInMinutes: 5 });
  } catch {}
}

async function initPanelBehavior() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.error('設定側邊欄開啟行為失敗:', err);
  }
}

async function setupContextMenus() {
  try {
    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({
      id: MENU_REPLACE_HERE,
      title: '以目前選取的新圖替換此特定區塊／圖片',
      contexts: ['page', 'frame', 'image', 'video', 'link', 'selection']
    });
    chrome.contextMenus.create({
      id: MENU_COLLECT_IMAGE,
      title: '將此圖片收錄至背景候選清單',
      contexts: ['image']
    });
    chrome.contextMenus.create({
      id: MENU_RESTORE_ALL,
      title: '還原此頁所有原始背景',
      contexts: ['page', 'frame', 'image', 'link', 'selection']
    });
  } catch (err) {
    console.error('建立右鍵選單失敗:', err);
  }
}

async function injectReplacerIntoAllOpenTabs() {
  try {
    const openTabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
    for (const t of openTabs) {
      if (t?.id) {
        try {
          await ensureReplacerInjected(t.id);
        } catch {}
      }
    }
  } catch {}
}

initPanelBehavior();
setupUpdateAlarm();

chrome.runtime.onInstalled.addListener(async (details) => {
  await initPanelBehavior();
  await setupContextMenus();
  await setupUpdateAlarm();
  await injectReplacerIntoAllOpenTabs();
  await checkGithubUpdate();

  if (details?.reason === 'update') {
    await chrome.action.setBadgeText({ text: 'OK' });
    await chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
    await chrome.alarms.create('wp-clear-ok-badge', { delayInMinutes: 0.5 });
  }
});

chrome.runtime.onStartup.addListener(async () => {
  await setupUpdateAlarm();
  await injectReplacerIntoAllOpenTabs();
  await checkGithubUpdate();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm?.name === UPDATE_ALARM_NAME) {
    await checkGithubUpdate();
  } else if (alarm?.name === 'wp-clear-ok-badge') {
    const { updateInfo } = await chrome.storage.local.get('updateInfo');
    if (!updateInfo?.hasUpdate) {
      await chrome.action.setBadgeText({ text: '' });
    }
  }
});

// 依網址與實際視窗模式自動區分同網域下的「Web版」與「手機版」（即使同一個響應式網址如 /Login 也能各自綁定橫圖與直圖）
async function resolveTabScopeKey(tab) {
  const urlStr = tab?.url;
  if (!urlStr || (!urlStr.startsWith('http://') && !urlStr.startsWith('https://'))) {
    return null;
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
    return null;
  }
}

function findImageById(gallery, activeImageId, currentImage, targetId) {
  if (Array.isArray(gallery) && gallery.length > 0) {
    if (targetId) {
      const found = gallery.find((img) => img.id === targetId);
      if (found?.dataUrl) return found;
    }
    if (activeImageId) {
      const active = gallery.find((img) => img.id === activeImageId);
      if (active?.dataUrl) return active;
    }
    if (gallery[0]?.dataUrl) return gallery[0];
  }
  return currentImage?.dataUrl ? currentImage : null;
}

async function ensureReplacerInjected(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ['content/replacer.js']
  });
}

async function applyAllSlotsForScope(tabId, scopeKey) {
  const {
    imageGallery = [],
    activeImageId = '',
    currentImage = null,
    domainConfigs = {},
    globalFitSettings = {}
  } = await chrome.storage.local.get([
    'imageGallery',
    'activeImageId',
    'currentImage',
    'domainConfigs',
    'globalFitSettings'
  ]);

  const uHostname = scopeKey.split(' ')[0];
  const siteConfig = domainConfigs[scopeKey] || domainConfigs[uHostname];
  if (!siteConfig?.autoApply) return;

  await ensureReplacerInjected(tabId);

  const slots = Array.isArray(siteConfig.slots) && siteConfig.slots.length > 0
    ? siteConfig.slots
    : [
        {
          slotId: 'slot-1',
          boundImageId: siteConfig.boundImageId || activeImageId,
          targetMode: siteConfig.targetMode || 'auto',
          candidateIndex: Number.isInteger(siteConfig.candidateIndex) ? siteConfig.candidateIndex : 0,
          keyword: siteConfig.keyword || '',
          pickedSelector: siteConfig.pickedSelector || '',
          fit: siteConfig.fit || globalFitSettings.fit || 'cover',
          posY: siteConfig.posY ?? 0,
          useFillColor: Boolean(siteConfig.useFillColor),
          fillColor: siteConfig.fillColor || '#000000',
          dimPercent: siteConfig.dimPercent ?? 0,
          fixedAttachment: Boolean(siteConfig.fixedAttachment ?? globalFitSettings.fixedAttachment ?? false)
        }
      ];

  for (const slot of slots) {
    const imgObj = findImageById(imageGallery, activeImageId, currentImage, slot.boundImageId || siteConfig.boundImageId);
    if (!imgObj?.dataUrl) continue;

    const payload = {
      slotId: slot.slotId || 'slot-1',
      dataUrl: imgObj.dataUrl,
      targetMode: slot.targetMode || 'auto',
      candidateIndex: Number.isInteger(slot.candidateIndex) ? slot.candidateIndex : 0,
      keyword: slot.keyword || '',
      pickedSelector: slot.pickedSelector || '',
      pickedPseudo: slot.pickedPseudo || null,
      fit: slot.fit || 'cover',
      position: `center ${slot.posY ?? 0}%`,
      useFillColor: Boolean(slot.useFillColor),
      fillColor: slot.fillColor || imgObj.edgeColor || '#000000',
      dimPercent: Number(slot.dimPercent) || 0,
      fixedAttachment: Boolean(slot.fixedAttachment),
      keepObserving: true
    };

    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (cfg) => globalThis.__WP_REPLACER_API__?.apply(cfg),
      args: [payload]
    });
  }
}

// 分頁載入監聽：
// 1. 若為一鍵更新腳本喚醒的 ?wp_updated=1 訊號頁，自動導向本擴充功能專屬管理頁並自動執行重載升級！
// 2. 一般目標網頁重新整理完成後，自動依該網域／視窗模式套用已綁定的多插槽背景
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if ( tab?.url && tab.url.includes('wallpaper-replacer-extension') && tab.url.includes('wp_updated=1')) {
    const { lastAutoReloadAt = 0 } = await chrome.storage.local.get('lastAutoReloadAt');
    if (Date.now() - lastAutoReloadAt < 10000) return;

    await chrome.storage.local.set({ lastAutoReloadAt: Date.now() });
    await chrome.action.setBadgeText({ text: '' });

    const extDetailUrl = `chrome://extensions/?id=${chrome.runtime.id}`;
    try {
      await chrome.tabs.update(tabId, { url: extDetailUrl, active: true });
    } catch {
      try {
        await chrome.tabs.create({ url: extDetailUrl, active: true });
      } catch {}
    }

    chrome.runtime.reload();
    return;
  }

  if (changeInfo.status !== 'complete') return;
  const scopeKey = await resolveTabScopeKey(tab);
  if (!scopeKey) return;

  try {
    await applyAllSlotsForScope(tabId, scopeKey);
  } catch {
    // 系統內部頁面安全略過
  }
});

// 輔助將外部圖片 Blob 轉為 Data URL 存入候選清單
async function blobToDataUrl(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  const mime = blob.type || 'image/png';
  return `data:${mime};base64,${btoa(binary)}`;
}

// 右鍵選單動作處理（皆附帶網頁端 Toast 視覺通知，符合使用者即時回饋規範）
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id || !tab.url || (!tab.url.startsWith('http://') && !tab.url.startsWith('https://'))) {
    return;
  }

  try {
    await ensureReplacerInjected(tab.id);

    if (info.menuItemId === MENU_RESTORE_ALL) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: () => {
          globalThis.__WP_REPLACER_API__?.restoreAll();
          globalThis.__WP_REPLACER_API__?.showToast('已還原此頁所有原始背景');
        }
      });
      return;
    }

    if (info.menuItemId === MENU_COLLECT_IMAGE && info.srcUrl) {
      const resp = await fetch(info.srcUrl);
      const blob = await resp.blob();
      const dataUrl = await blobToDataUrl(blob);
      const cleanName = info.srcUrl.split('?')[0].split('/').pop() || '網頁圖片';
      const newItem = {
        id: `img-${Date.now()}`,
        name: cleanName.slice(0, 40),
        size: blob.size,
        width: 0,
        height: 0,
        edgeColor: '#1a1d24',
        dataUrl
      };

      const { imageGallery = [] } = await chrome.storage.local.get('imageGallery');
      const updated = [newItem, ...imageGallery].slice(0, 8);
      await chrome.storage.local.set({
        imageGallery: updated,
        activeImageId: newItem.id
      });

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (name) => globalThis.__WP_REPLACER_API__?.showToast(`已收錄圖片至候選清單：${name}`),
        args: [newItem.name]
      });
      return;
    }

    if (info.menuItemId === MENU_REPLACE_HERE) {
      const { imageGallery = [], activeImageId = '', currentImage = null } =
        await chrome.storage.local.get(['imageGallery', 'activeImageId', 'currentImage']);
      const imgObj = findImageById(imageGallery, activeImageId, currentImage, activeImageId);

      if (!imgObj?.dataUrl) {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => globalThis.__WP_REPLACER_API__?.showToast('請先在右側背景替換面板拖入一張圖片', true)
        });
        return;
      }

      const targetFrameOption =
        typeof info.frameId === 'number' ? { tabId: tab.id, frameIds: [info.frameId] } : { tabId: tab.id };
      const menuInfo = {
        srcUrl: info.srcUrl || '',
        linkUrl: info.linkUrl || '',
        mediaType: info.mediaType || ''
      };
      const execRes = await chrome.scripting.executeScript({
        target: targetFrameOption,
        func: (dataUrl, mInfo) => globalThis.__WP_REPLACER_API__?.replaceRightClickedElement(dataUrl, mInfo),
        args: [imgObj.dataUrl, menuInfo]
      });

      const rep = execRes?.[0]?.result;
      if (rep?.ok && rep.slotId) {
        const scopeKey = await resolveTabScopeKey(tab);
        if (scopeKey) {
          const { domainConfigs = {} } = await chrome.storage.local.get('domainConfigs');
          const site = domainConfigs[scopeKey] || {};
          const slots =
            Array.isArray(site.slots) && site.slots.length > 0
              ? [...site.slots]
              : [{ slotId: 'slot-1', targetMode: 'auto', fit: 'cover', posY: 0 }];

          const existingIdx = slots.findIndex((s) => s.slotId === rep.slotId);
          const syncedSlot = {
            slotId: rep.slotId,
            boundImageId: imgObj.id || activeImageId,
            targetMode: 'picked',
            candidateIndex: 0,
            keyword: '',
            pickedSelector: rep.pickedSelector || '',
            pickedPseudo: rep.pickedPseudo || null,
            pickedLabel: rep.pickedLabel || '',
            fit: rep.fit || 'cover',
            posY: rep.posY ?? 50,
            useFillColor: false,
            fillColor: imgObj.edgeColor || '#141821',
            dimPercent: 0,
            fixedAttachment: false
          };

          if (existingIdx >= 0) {
            slots[existingIdx] = { ...slots[existingIdx], ...syncedSlot };
          } else if (slots.length < 8) {
            slots.push(syncedSlot);
          } else {
            slots[slots.length - 1] = syncedSlot;
          }

          slots.forEach((s, i) => {
            s.title = `區塊 ${i + 1}`;
          });

          domainConfigs[scopeKey] = {
            ...site,
            boundImageId: syncedSlot.boundImageId,
            targetMode: 'picked',
            pickedSelector: syncedSlot.pickedSelector,
            pickedPseudo: syncedSlot.pickedPseudo,
            pickedLabel: syncedSlot.pickedLabel,
            fit: syncedSlot.fit,
            posY: syncedSlot.posY,
            slots
          };
          await chrome.storage.local.set({ domainConfigs });

          try {
            await chrome.runtime.sendMessage({
              type: 'CONTEXT_SLOT_SYNCED',
              scopeKey,
              slotId: rep.slotId
            });
          } catch {}
        }
      }
    }
  } catch (err) {
    console.error('右鍵選單操作失敗:', err);
  }
});

// 鍵盤快捷鍵處理（Alt+Shift+B 快速切換原圖對比、Alt+Shift+N 切換下一張候選背景圖）
chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || (!tab.url.startsWith('http://') && !tab.url.startsWith('https://'))) {
    return;
  }

  try {
    await ensureReplacerInjected(tab.id);

    if (command === 'toggle-compare') {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: () => globalThis.__WP_REPLACER_API__?.toggleCompareShortcut()
      });
      return;
    }

    if (command === 'cycle-gallery-image') {
      const { imageGallery = [], activeImageId = '' } = await chrome.storage.local.get([
        'imageGallery',
        'activeImageId'
      ]);
      if (imageGallery.length === 0) {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => globalThis.__WP_REPLACER_API__?.showToast('候選清單尚無圖片，請先開啟面板拖入圖片', true)
        });
        return;
      }

      const curIdx = imageGallery.findIndex((x) => x.id === activeImageId);
      const nextImg = imageGallery[(curIdx + 1) % imageGallery.length];
      await chrome.storage.local.set({
        activeImageId: nextImg.id
      });

      const scopeKey = await resolveTabScopeKey(tab);
      if (scopeKey) {
        const { domainConfigs = {} } = await chrome.storage.local.get('domainConfigs');
        const site = domainConfigs[scopeKey] || {};
        site.boundImageId = nextImg.id;
        if (Array.isArray(site.slots) && site.slots[0]) {
          site.slots[0].boundImageId = nextImg.id;
        }
        domainConfigs[scopeKey] = site;
        await chrome.storage.local.set({ domainConfigs });
      }

      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: (dataUrl, name) => {
          globalThis.__WP_REPLACER_API__?.swapActiveSlotImage(dataUrl, name);
        },
        args: [nextImg.dataUrl, nextImg.name]
      });
    }
  } catch (err) {
    console.error('快捷鍵執行失敗:', err);
  }
});

// 接收網頁端點選區塊完成事件或側邊欄手動檢查更新請求
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'CHECK_GITHUB_UPDATE') {
    (async () => {
      const res = await checkGithubUpdate(Boolean(message.preferInstantApi));
      sendResponse(res);
    })();
    return true;
  }

  if (message?.type === 'OPEN_EXT_AND_RELOAD') {
    (async () => {
      const extDetailUrl = `chrome://extensions/?id=${chrome.runtime.id}`;
      try {
        await chrome.tabs.create({ url: extDetailUrl, active: true });
      } catch {}
      sendResponse({ ok: true });
      chrome.runtime.reload();
    })();
    return true;
  }

  if (message?.type !== 'ELEMENT_PICKED' && message?.type !== 'PICKER_CANCELLED') {
    return false;
  }

  (async () => {
    try {
      if (sender?.tab?.id) {
        await chrome.scripting.executeScript({
          target: { tabId: sender.tab.id, allFrames: true },
          func: () => globalThis.__WP_REPLACER_API__?.stopPicker()
        });
      }

      if (message.type === 'ELEMENT_PICKED') {
        const scopeKey = message.scopeKey || (await resolveTabScopeKey(sender?.tab)) || message.hostname;
        const slotId = message.slotId || 'slot-1';
        if (scopeKey) {
          const { domainConfigs = {} } = await chrome.storage.local.get('domainConfigs');
          const site = domainConfigs[scopeKey] || {};
          const slots = Array.isArray(site.slots) && site.slots.length > 0
            ? site.slots
            : [{ slotId: 'slot-1', targetMode: 'picked' }];

          const targetSlot = slots.find((s) => s.slotId === slotId);
          if (targetSlot) {
            targetSlot.targetMode = 'picked';
            targetSlot.pickedSelector = message.selector || '';
            targetSlot.pickedPseudo = message.pickedPseudo || null;
            targetSlot.pickedLabel = message.label || '';
          } else {
            slots.push({
              slotId,
              targetMode: 'picked',
              pickedSelector: message.selector || '',
              pickedPseudo: message.pickedPseudo || null,
              pickedLabel: message.label || ''
            });
          }

          domainConfigs[scopeKey] = {
            ...site,
            slots,
            targetMode: 'picked',
            pickedSelector: message.selector || '',
            pickedPseudo: message.pickedPseudo || null,
            pickedLabel: message.label || ''
          };
          await chrome.storage.local.set({ domainConfigs });
        }
      }
      sendResponse({ ok: true });
    } catch (err) {
      sendResponse({ ok: false, error: String(err) });
    }
  })();

  return true;
});
