// Manifest V3 Service Worker — stateless (all state stored in chrome.storage.local)

async function initPanelBehavior() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.error('設定側邊欄開啟行為失敗:', err);
  }
}

initPanelBehavior();

chrome.runtime.onInstalled.addListener(async () => {
  await initPanelBehavior();
});

function extractHostname(url) {
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    return null;
  }
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

// 當目標網域開啟「重整後自動套用」時，於頁面載入完成自動對主頁面與大型 iframe 注入並套用背景
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;

  const hostname = extractHostname(tab?.url);
  if (!hostname) return;

  try {
    const { currentImage, domainConfigs = {}, globalFitSettings = {} } = await chrome.storage.local.get([
      'currentImage',
      'domainConfigs',
      'globalFitSettings'
    ]);

    const siteConfig = domainConfigs[hostname];
    if (!siteConfig?.autoApply || !currentImage?.dataUrl) return;

    const payload = {
      dataUrl: currentImage.dataUrl,
      targetMode: siteConfig.targetMode || 'auto',
      candidateIndex: Number.isInteger(siteConfig.candidateIndex) ? siteConfig.candidateIndex : 0,
      keyword: siteConfig.keyword || '',
      pickedSelector: siteConfig.pickedSelector || '',
      fit: siteConfig.fit || globalFitSettings.fit || 'cover',
      position: siteConfig.position || globalFitSettings.position || 'center top',
      fixedAttachment: Boolean(siteConfig.fixedAttachment ?? globalFitSettings.fixedAttachment ?? false),
      keepObserving: true
    };

    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content/replacer.js']
    });

    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (cfg) => globalThis.__WP_REPLACER_API__?.apply(cfg),
      args: [payload]
    });
  } catch {
    // 受瀏覽器保護的系統頁面無法注入腳本，安全略過
  }
});

// 接收網頁端點選區塊完成事件並同步寫入 storage，並關閉其他框架中的點選遮罩
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
        const hostname = extractHostname(sender?.tab?.url) || message.hostname;
        if (hostname) {
          const { domainConfigs = {} } = await chrome.storage.local.get('domainConfigs');
          const prev = domainConfigs[hostname] || {};
          domainConfigs[hostname] = {
            ...prev,
            targetMode: 'picked',
            pickedSelector: message.selector || '',
            pickedLabel: message.label || '',
            pickedOriginalUrl: message.detectedUrl || ''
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
