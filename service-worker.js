// Manifest V3 Service Worker v3.1.0 — Single-writer storage sync, scroll-resilient split capture,
// anti-hotlink image capture, SPA route scope switching, instant GitHub API update checks, and right-click block sync.

importScripts('shared/image-db.js');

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
      title: '還原此頁所有原始畫面',
      contexts: ['page', 'frame', 'image', 'link', 'selection']
    });
  } catch (err) {
    console.error('建立右鍵選單失敗:', err);
  }
}

async function ensureReplacerInjected(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ['content/replacer.js']
  });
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
  await globalThis.WPImageDB.ensureGalleryMigrated();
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
  await globalThis.WPImageDB.ensureGalleryMigrated();
  await setupUpdateAlarm();
  await injectReplacerIntoAllOpenTabs();
  await checkGithubUpdate();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm?.name === UPDATE_ALARM_NAME) {
    await checkGithubUpdate(false);
  } else if (alarm?.name === 'wp-clear-ok-badge') {
    const { updateInfo } = await chrome.storage.local.get('updateInfo');
    if (!updateInfo?.hasUpdate) {
      await chrome.action.setBadgeText({ text: '' });
    }
  }
});

// 依網址、子路徑開關與視窗模式區分「Web版」與「手機版」
async function resolveTabScopeKey(tab, overrideUrl = null) {
  const urlStr = overrideUrl || tab?.url;
  if (!urlStr || (!urlStr.startsWith('http://') && !urlStr.startsWith('https://'))) {
    return null;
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
    return null;
  }
}

async function applyAllSlotsForScope(tabId, scopeKey, resetBeforeApply = false) {
  const { galleryIndex, activeImageId } = await globalThis.WPImageDB.ensureGalleryMigrated();
  const {
    domainConfigs = {},
    globalFitSettings = {},
    pathScopedHosts = {}
  } = await chrome.storage.local.get(['domainConfigs', 'globalFitSettings', 'pathScopedHosts']);

  const hostOnly = scopeKey.split(' ')[0].split('/')[0];
  const fallbackDomainScope = scopeKey.replace(/\/[^ ]+/, '');
  const siteConfig =
    domainConfigs[scopeKey] ||
    (!pathScopedHosts[hostOnly] ? domainConfigs[fallbackDomainScope] || domainConfigs[hostOnly] : null);

  await ensureReplacerInjected(tabId);

  if (resetBeforeApply) {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => globalThis.__WP_REPLACER_API__?.restoreAll()
    });
  }

  if (!siteConfig?.autoApply) return;

  const slots =
    Array.isArray(siteConfig.slots) && siteConfig.slots.length > 0
      ? siteConfig.slots
      : [
          {
            slotId: 'slot-1',
            enabled: true,
            boundImageId: siteConfig.boundImageId || activeImageId,
            targetMode: siteConfig.targetMode || 'auto',
            candidateIndex: Number.isInteger(siteConfig.candidateIndex) ? siteConfig.candidateIndex : 0,
            keyword: siteConfig.keyword || '',
            pickedSelector: siteConfig.pickedSelector || '',
            pickedPseudo: siteConfig.pickedPseudo || null,
            fit: siteConfig.fit || globalFitSettings.fit || 'cover',
            posX: siteConfig.posX ?? 50,
            posY: siteConfig.posY ?? 0,
            scalePercent: siteConfig.scalePercent || 100,
            hideInnerText: Boolean(siteConfig.hideInnerText),
            useFillColor: Boolean(siteConfig.useFillColor),
            fillColor: siteConfig.fillColor || '#141821',
            dimPercent: siteConfig.dimPercent ?? 0,
            fixedAttachment: Boolean(siteConfig.fixedAttachment ?? globalFitSettings.fixedAttachment ?? false)
          }
        ];

  for (const slot of slots) {
    if (slot.enabled === false) continue;
    const imgObj = await globalThis.WPImageDB.resolveImageForSlot(
      galleryIndex,
      activeImageId,
      slot.boundImageId || siteConfig.boundImageId
    );
    if (!imgObj?.dataUrl) continue;

    const payload = {
      slotId: slot.slotId || 'slot-1',
      dataUrl: imgObj.dataUrl,
      imgWidth: imgObj.width || 0,
      imgHeight: imgObj.height || 0,
      targetMode: slot.targetMode || 'auto',
      candidateIndex: Number.isInteger(slot.candidateIndex) ? slot.candidateIndex : 0,
      keyword: slot.keyword || '',
      pickedSelector: slot.pickedSelector || '',
      pickedPseudo: slot.pickedPseudo || null,
      matchSimilar: Boolean(slot.matchSimilar),
      similarSelector: slot.similarSelector || '',
      similarCount: Number(slot.similarCount) || 1,
      boxWidth: slot.boxWidth || 0,
      boxHeight: slot.boxHeight || 0,
      detectedUrl: slot.detectedUrl || '',
      fit: slot.fit || 'cover',
      position: `${slot.posX ?? 50}% ${slot.posY ?? 0}%`,
      scalePercent: Number(slot.scalePercent) || 100,
      hideInnerText: Boolean(slot.hideInnerText),
      useFillColor: Boolean(slot.useFillColor),
      fillColor: slot.fillColor || imgObj.edgeColor || '#141821',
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

  try {
    await chrome.runtime.sendMessage({
      type: 'AUTO_APPLY_COMPLETED',
      tabId,
      scopeKey
    });
  } catch {}
}

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (tab?.url && tab.url.includes('wallpaper-replacer-extension') && tab.url.includes('wp_updated=1')) {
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
    await applyAllSlotsForScope(tabId, scopeKey, false);
  } catch {}
});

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

// 右鍵選單動作處理（防盜鏈圖片同源擷取、精準特定區塊替換並同步插槽至側邊欄）
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id || !tab.url || (!tab.url.startsWith('http://') && !tab.url.startsWith('https://'))) {
    return;
  }

  try {
    await ensureReplacerInjected(tab.id);
    const targetFrameOption =
      typeof info.frameId === 'number' ? { tabId: tab.id, frameIds: [info.frameId] } : { tabId: tab.id };

    if (info.menuItemId === MENU_RESTORE_ALL) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: () => {
          globalThis.__WP_REPLACER_API__?.stopSplitCompare(false);
          globalThis.__WP_REPLACER_API__?.restoreAll();
          globalThis.__WP_REPLACER_API__?.showToast('已還原此頁所有原始畫面');
        }
      });
      try {
        await chrome.runtime.sendMessage({
          type: 'CONTEXT_RESTORED_ALL',
          tabId: tab.id
        });
      } catch {}
      return;
    }

    if (info.menuItemId === MENU_COLLECT_IMAGE && info.srcUrl) {
      let dataUrl = '';
      let fileName = info.srcUrl.split('?')[0].split('/').pop() || '網頁圖片.png';

      // 1. 優先由網頁端同源環境（攜帶 Cookie / Referer 或 Canvas）擷取防盜鏈圖片
      try {
        const pageRes = await chrome.scripting.executeScript({
          target: targetFrameOption,
          func: (url) => globalThis.__WP_REPLACER_API__?.captureImageUrlAsDataUrl(url),
          args: [info.srcUrl]
        });
        const captured = pageRes?.[0]?.result;
        if (captured?.ok && captured.dataUrl) {
          dataUrl = captured.dataUrl;
          if (captured.fileName) fileName = captured.fileName;
        }
      } catch {}

      // 2. 備援：背景直接抓取
      if (!dataUrl) {
        const resp = await fetch(info.srcUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        dataUrl = await blobToDataUrl(blob);
      }

      const { entry } = await globalThis.WPImageDB.saveNewImageToGallery({
        name: fileName.slice(0, 48),
        dataUrl
      });

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (name, w, h) => {
          const dim = w && h ? ` (${w}×${h})` : '';
          globalThis.__WP_REPLACER_API__?.showToast(`已收錄至候選圖庫：${name}${dim}`);
        },
        args: [entry.name, entry.width, entry.height]
      });
      return;
    }

    if (info.menuItemId === MENU_REPLACE_HERE) {
      const { galleryIndex, activeImageId } = await globalThis.WPImageDB.ensureGalleryMigrated();
      const imgObj = await globalThis.WPImageDB.resolveImageForSlot(
        galleryIndex,
        activeImageId,
        activeImageId
      );

      if (!imgObj?.dataUrl) {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => globalThis.__WP_REPLACER_API__?.showToast('請先在右側背景替換面板拖入一張圖片', true)
        });
        return;
      }

      const scopeKey = await resolveTabScopeKey(tab);
      const { domainConfigs = {} } = await chrome.storage.local.get('domainConfigs');
      const site = (scopeKey && domainConfigs[scopeKey]) || {};
      let slots =
        Array.isArray(site.slots) && site.slots.length > 0
          ? [...site.slots]
          : [{ slotId: 'slot-1', enabled: true, targetMode: 'auto', fit: 'cover', posX: 50, posY: 0 }];

      const menuInfo = {
        srcUrl: info.srcUrl || '',
        linkUrl: info.linkUrl || '',
        mediaType: info.mediaType || '',
        imgWidth: imgObj.width || 0,
        imgHeight: imgObj.height || 0,
        keepObserving: Boolean(site.autoApply),
        existingSlotIds: slots.map((s) => s.slotId),
        maxSlots: 8,
        evictSlotId: slots.length >= 8 ? slots[slots.length - 1].slotId : ''
      };
      const execRes = await chrome.scripting.executeScript({
        target: targetFrameOption,
        func: (dataUrl, mInfo) => globalThis.__WP_REPLACER_API__?.replaceRightClickedElement(dataUrl, mInfo),
        args: [imgObj.dataUrl, menuInfo]
      });

      const rep = execRes?.[0]?.result;
      if (rep?.ok && rep.slotId && scopeKey) {
        if (rep.evictedSlotId && rep.evictedSlotId !== rep.slotId) {
          slots = slots.filter((s) => s.slotId !== rep.evictedSlotId);
        }

        const existingIdx = slots.findIndex((s) => s.slotId === rep.slotId);
        const syncedSlot = {
          slotId: rep.slotId,
          shortTitle: rep.shortTitle || '區塊',
          enabled: true,
          boundImageId: imgObj.id || activeImageId,
          targetMode: 'picked',
          candidateIndex: 0,
          keyword: '',
          pickedSelector: rep.pickedSelector || '',
          pickedPseudo: rep.pickedPseudo || null,
          similarSelector: rep.similarSelector || '',
          similarCount: rep.similarCount || 1,
          matchSimilar: false,
          boxWidth: rep.boxWidth || 0,
          boxHeight: rep.boxHeight || 0,
          detectedUrl: rep.detectedUrl || '',
          pickedLabel: rep.pickedLabel || '',
          fit: rep.fit || 'cover',
          posX: rep.posX ?? 50,
          posY: rep.posY ?? 50,
          scalePercent: 100,
          hideInnerText: false,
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

        domainConfigs[scopeKey] = {
          ...site,
          activeSlotId: rep.slotId,
          boundImageId: syncedSlot.boundImageId,
          targetMode: 'picked',
          pickedSelector: syncedSlot.pickedSelector,
          pickedPseudo: syncedSlot.pickedPseudo,
          pickedLabel: syncedSlot.pickedLabel,
          fit: syncedSlot.fit,
          posX: syncedSlot.posX,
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
  } catch (err) {
    console.error('右鍵選單操作失敗:', err);
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (msg) => globalThis.__WP_REPLACER_API__?.showToast(`操作失敗：${msg}`, true),
        args: [err?.message || String(err)]
      });
    } catch {}
  }
});

// 鍵盤快捷鍵處理（Alt+Shift+B 快速切換原圖對比、Alt+Shift+N 切換下一張候選圖）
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
      const { galleryIndex, activeImageId } = await globalThis.WPImageDB.ensureGalleryMigrated();
      if (galleryIndex.length === 0) {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => globalThis.__WP_REPLACER_API__?.showToast('候選清單尚無圖片，請先開啟面板拖入圖片', true)
        });
        return;
      }

      const curIdx = galleryIndex.findIndex((x) => x.id === activeImageId);
      const nextMeta = galleryIndex[(curIdx + 1) % galleryIndex.length];
      const nextDataUrl = await globalThis.WPImageDB.getFullImageDataUrl(nextMeta.id);
      if (!nextDataUrl) return;

      await chrome.storage.local.set({
        activeImageId: nextMeta.id
      });

      const pageActiveSlotIds = [];
      try {
        const stRes = await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          func: () => globalThis.__WP_REPLACER_API__?.getStatus?.()
        });
        for (const item of stRes || []) {
          if (Array.isArray(item?.result?.activeSlotIds)) {
            for (const sid of item.result.activeSlotIds) {
              if (!pageActiveSlotIds.includes(sid)) pageActiveSlotIds.push(sid);
            }
          }
        }
      } catch {}

      let targetSlotId = 'slot-1';
      const scopeKey = await resolveTabScopeKey(tab);
      if (scopeKey) {
        const { domainConfigs = {} } = await chrome.storage.local.get('domainConfigs');
        const site = domainConfigs[scopeKey] || {};
        const preferredId =
          site.activeSlotId || (Array.isArray(site.slots) && site.slots[0]?.slotId) || 'slot-1';
        targetSlotId =
          pageActiveSlotIds.length > 0 && !pageActiveSlotIds.includes(preferredId)
            ? pageActiveSlotIds[0]
            : preferredId;

        site.activeSlotId = targetSlotId;
        site.boundImageId = nextMeta.id;
        if (Array.isArray(site.slots) && site.slots.length > 0) {
          const matched = site.slots.find((s) => s.slotId === targetSlotId) || site.slots[0];
          matched.boundImageId = nextMeta.id;
          targetSlotId = matched.slotId || targetSlotId;
        }
        domainConfigs[scopeKey] = site;
        await chrome.storage.local.set({ domainConfigs });
      } else if (pageActiveSlotIds.length > 0) {
        targetSlotId = pageActiveSlotIds[0];
      }

      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: (dataUrl, name, sId, w, h) => {
          globalThis.__WP_REPLACER_API__?.swapActiveSlotImage(dataUrl, name, sId, w, h);
        },
        args: [nextDataUrl, nextMeta.name, targetSlotId, nextMeta.width || 0, nextMeta.height || 0]
      });

      try {
        await chrome.runtime.sendMessage({
          type: 'ACTIVE_SLOT_IMAGE_CYCLED',
          scopeKey,
          slotId: targetSlotId,
          imageId: nextMeta.id
        });
      } catch {}
    }
  } catch (err) {
    console.error('快捷鍵執行失敗:', err);
  }
});

// 接收網頁端點選區塊完成事件、SPA 路由切換事件或側邊欄檢查更新請求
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

  if (message?.type === 'REFRESH_SPLIT_BEFORE_SHOT' && sender?.tab?.id) {
    (async () => {
      const tabId = sender.tab.id;
      const windowId = sender.tab.windowId;
      const lockKey = `splitCaptureLock_${tabId}`;
      const existingLock = await chrome.storage.session.get(lockKey);
      if (existingLock[lockKey] && Date.now() - existingLock[lockKey] < 3000) {
        sendResponse({ ok: false, busy: true });
        return;
      }
      await chrome.storage.session.set({ [lockKey]: Date.now() });
      let switchedToOrig = false;
      try {
        await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          func: () => {
            globalThis.__WP_REPLACER_API__?.setCleanCaptureMode(true);
            return globalThis.__WP_REPLACER_API__?.setCompareOriginal(true);
          }
        });
        switchedToOrig = true;
        await new Promise((r) => setTimeout(r, 80));
        const beforePng = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
        await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          func: () => {
            globalThis.__WP_REPLACER_API__?.setCompareOriginal(false);
            globalThis.__WP_REPLACER_API__?.setCleanCaptureMode(false);
          }
        });
        switchedToOrig = false;
        sendResponse({ ok: true, beforePng });
      } catch (err) {
        if (switchedToOrig) {
          try {
            await chrome.scripting.executeScript({
              target: { tabId, allFrames: true },
              func: () => {
                globalThis.__WP_REPLACER_API__?.setCompareOriginal(false);
                globalThis.__WP_REPLACER_API__?.setCleanCaptureMode(false);
              }
            });
          } catch {}
        }
        sendResponse({ ok: false, error: String(err) });
      } finally {
        await chrome.storage.session.remove(lockKey);
      }
    })();
    return true;
  }

  if (message?.type === 'SPA_URL_CHANGED' && sender?.tab?.id) {
    (async () => {
      try {
        const u = new URL(message.url || sender.tab.url);
        const { pathScopedHosts = {} } = await chrome.storage.local.get('pathScopedHosts');
        if (pathScopedHosts[u.hostname]) {
          const newScope = await resolveTabScopeKey(sender.tab, message.url);
          if (newScope) {
            await applyAllSlotsForScope(sender.tab.id, newScope, true);
          }
        }
        sendResponse({ ok: true });
      } catch {
        sendResponse({ ok: false });
      }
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
          const [{ domainConfigs = {}, globalFitSettings = {} }, { activeImageId }] = await Promise.all([
            chrome.storage.local.get(['domainConfigs', 'globalFitSettings']),
            globalThis.WPImageDB.ensureGalleryMigrated()
          ]);
          const site = domainConfigs[scopeKey] || {};
          const slots =
            Array.isArray(site.slots) && site.slots.length > 0
              ? [...site.slots]
              : [
                  {
                    slotId: 'slot-1',
                    enabled: true,
                    boundImageId: site.boundImageId || activeImageId || '',
                    targetMode: 'picked',
                    fit: site.fit || globalFitSettings.fit || 'cover',
                    posX: site.posX ?? 50,
                    posY: site.posY ?? 50,
                    scalePercent: site.scalePercent || 100,
                    hideInnerText: Boolean(site.hideInnerText),
                    useFillColor: Boolean(site.useFillColor),
                    fillColor: site.fillColor || '#141821',
                    dimPercent: site.dimPercent ?? 0,
                    fixedAttachment: Boolean(site.fixedAttachment)
                  }
                ];

          const existingIdx = slots.findIndex((s) => s.slotId === slotId);
          const baseSlot = existingIdx >= 0 ? slots[existingIdx] : { slotId, enabled: true, posX: 50, scalePercent: 100 };
          const nextFit = message.recommendedFit || baseSlot.fit || globalFitSettings.fit || 'cover';
          const nextPosY =
            typeof message.recommendedPosY === 'number'
              ? message.recommendedPosY
              : (baseSlot.posY ?? 50);

          const updatedSlot = {
            ...baseSlot,
            slotId,
            enabled: baseSlot.enabled !== false,
            boundImageId: baseSlot.boundImageId || site.boundImageId || activeImageId || '',
            targetMode: 'picked',
            shortTitle: message.shortTitle || baseSlot.shortTitle || '區塊',
            pickedSelector: message.selector || '',
            pickedPseudo: message.pickedPseudo || null,
            similarSelector: message.similarSelector || '',
            similarCount: Number(message.similarCount) || 1,
            matchSimilar: false,
            boxWidth: Number(message.boxWidth) || 0,
            boxHeight: Number(message.boxHeight) || 0,
            detectedUrl: message.detectedUrl || '',
            pickedLabel: message.label || '',
            fit: nextFit,
            posX: baseSlot.posX ?? 50,
            posY: nextPosY
          };

          if (existingIdx >= 0) {
            slots[existingIdx] = updatedSlot;
          } else {
            slots.push(updatedSlot);
          }

          domainConfigs[scopeKey] = {
            ...site,
            activeSlotId: slotId,
            boundImageId: updatedSlot.boundImageId,
            targetMode: 'picked',
            pickedSelector: updatedSlot.pickedSelector,
            pickedPseudo: updatedSlot.pickedPseudo,
            pickedLabel: updatedSlot.pickedLabel,
            fit: updatedSlot.fit,
            posX: updatedSlot.posX,
            posY: updatedSlot.posY,
            slots
          };
          await chrome.storage.local.set({ domainConfigs });

          try {
            await chrome.runtime.sendMessage({
              type: 'PICKED_SLOT_COMMITTED',
              scopeKey,
              slotId,
              tabId: sender?.tab?.id
            });
          } catch {}
        }
      }
      sendResponse({ ok: true });
    } catch (err) {
      sendResponse({ ok: false, error: String(err) });
    }
  })();

  return true;
});
