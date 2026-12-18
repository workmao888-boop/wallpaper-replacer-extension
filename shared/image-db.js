// Shared IndexedDB High-Capacity Image Store (v3.1.0)
// Shared across Side Panel and Manifest V3 Service Worker under the same extension origin.
// Stores full-resolution image data URLs in IndexedDB with SHA-256 fingerprint deduplication and bounded LRU RAM cache.
(() => {
  const DB_NAME = 'wp_image_gallery_v3';
  const DB_VERSION = 1;
  const STORE_NAME = 'images';
  const MAX_GALLERY_ITEMS = 24;
  const MAX_LRU_CACHE_ITEMS = 6;

  const memoryDataUrlCache = new Map();
  let dbPromise = null;

  function getCachedDataUrlLru(id) {
    if (!memoryDataUrlCache.has(id)) return '';
    const val = memoryDataUrlCache.get(id) || '';
    memoryDataUrlCache.delete(id);
    memoryDataUrlCache.set(id, val);
    return val;
  }

  function setCachedDataUrlLru(id, dataUrl) {
    if (!id || !dataUrl) return;
    if (memoryDataUrlCache.has(id)) {
      memoryDataUrlCache.delete(id);
    }
    memoryDataUrlCache.set(id, dataUrl);
    while (memoryDataUrlCache.size > MAX_LRU_CACHE_ITEMS) {
      const oldestKey = memoryDataUrlCache.keys().next().value;
      if (oldestKey === undefined) break;
      memoryDataUrlCache.delete(oldestKey);
    }
  }

  // 計算 DataURL 內容指紋（長度和 SHA-256 摘要），新增圖片去重時無需從 IndexedDB 載入全部原圖
  async function computeDataUrlFingerprint(dataUrl) {
    if (!dataUrl) return '';
    const len = dataUrl.length;
    try {
      if (globalThis.crypto?.subtle) {
        const bytes = new TextEncoder().encode(dataUrl);
        const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
        const hashArr = new Uint8Array(digest);
        let hex = '';
        for (let i = 0; i < hashArr.length; i++) {
          hex += hashArr[i].toString(16).padStart(2, '0');
        }
        return `sha256:${len}:${hex}`;
      }
    } catch {}
    const head = dataUrl.slice(0, 96);
    const mid = dataUrl.slice(Math.floor(len / 2), Math.floor(len / 2) + 96);
    const tail = dataUrl.slice(Math.max(0, len - 96));
    return `slice:${len}:${head}:${mid}:${tail}`;
  }

  function openGalleryDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
    return dbPromise;
  }

  async function putFullImage(id, dataUrl) {
    if (!id || !dataUrl) return;
    setCachedDataUrlLru(id, dataUrl);
    const db = await openGalleryDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ id, dataUrl, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getFullImageDataUrl(id) {
    if (!id) return '';
    const cached = getCachedDataUrlLru(id);
    if (cached) {
      return cached;
    }
    try {
      const db = await openGalleryDb();
      const rec = await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
      if (rec?.dataUrl) {
        setCachedDataUrlLru(id, rec.dataUrl);
        return rec.dataUrl;
      }
    } catch {}
    return '';
  }

  async function deleteFullImage(id) {
    if (!id) return;
    memoryDataUrlCache.delete(id);
    try {
      const db = await openGalleryDb();
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {}
  }

  async function clearAllFullImages() {
    memoryDataUrlCache.clear();
    try {
      const db = await openGalleryDb();
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {}
  }

  // 使用 OffscreenCanvas（背景與側邊欄皆支援）分析圖片寬高、邊緣主色並產生輕量縮圖
  async function analyzeAndCreateThumb(dataUrl) {
    try {
      const resp = await fetch(dataUrl);
      const blob = await resp.blob();
      const bitmap = await createImageBitmap(blob);
      const width = bitmap.width;
      const height = bitmap.height;

      let edgeColor = '#141821';
      try {
        const sampleSize = 24;
        const sampleCanvas = new OffscreenCanvas(sampleSize, sampleSize);
        const sCtx = sampleCanvas.getContext('2d');
        sCtx.drawImage(bitmap, 0, 0, sampleSize, sampleSize);
        const data = sCtx.getImageData(0, 0, sampleSize, sampleSize).data;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;
        for (let y = 0; y < sampleSize; y++) {
          for (let x = 0; x < sampleSize; x++) {
            if (x > 1 && x < sampleSize - 2 && y > 1 && y < sampleSize - 2) continue;
            const idx = (y * sampleSize + x) * 4;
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

      let thumbDataUrl = dataUrl;
      try {
        const maxThumbDim = 160;
        const ratio = Math.min(1, maxThumbDim / Math.max(1, Math.max(width, height)));
        const tw = Math.max(1, Math.round(width * ratio));
        const th = Math.max(1, Math.round(height * ratio));
        const thumbCanvas = new OffscreenCanvas(tw, th);
        const tCtx = thumbCanvas.getContext('2d');
        tCtx.drawImage(bitmap, 0, 0, tw, th);
        const thumbBlob = await thumbCanvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
        const ab = await thumbBlob.arrayBuffer();
        const bytes = new Uint8Array(ab);
        let bin = '';
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
        }
        thumbDataUrl = `data:image/webp;base64,${btoa(bin)}`;
      } catch {}

      bitmap.close();
      return {
        width,
        height,
        size: blob.size,
        edgeColor,
        thumbDataUrl
      };
    } catch {
      return {
        width: 0,
        height: 0,
        size: Math.round((dataUrl.length * 3) / 4),
        edgeColor: '#141821',
        thumbDataUrl: dataUrl
      };
    }
  }

  // 自動將舊版 (v1.x ~ v2.3.x) 存在 chrome.storage.local 的大型 Base64 圖庫無縫遷移至 IndexedDB
  async function ensureGalleryMigrated() {
    const stored = await chrome.storage.local.get([
      'galleryIndex',
      'imageGallery',
      'currentImage',
      'activeImageId'
    ]);

    if (Array.isArray(stored.galleryIndex)) {
      if (stored.imageGallery || stored.currentImage) {
        await chrome.storage.local.remove(['imageGallery', 'currentImage']);
      }
      return {
        galleryIndex: stored.galleryIndex,
        activeImageId: stored.activeImageId || stored.galleryIndex[0]?.id || ''
      };
    }

    const legacyList = [];
    if (Array.isArray(stored.imageGallery) && stored.imageGallery.length > 0) {
      legacyList.push(...stored.imageGallery);
    } else if (stored.currentImage?.dataUrl) {
      legacyList.push({
        id: `img-migrated-${Date.now()}`,
        ...stored.currentImage
      });
    }

    const galleryIndex = [];
    for (const item of legacyList.slice(0, MAX_GALLERY_ITEMS)) {
      if (!item?.dataUrl) continue;
      const id = item.id || `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const contentHash = await computeDataUrlFingerprint(item.dataUrl);
      await putFullImage(id, item.dataUrl);
      const meta = await analyzeAndCreateThumb(item.dataUrl);
      galleryIndex.push({
        id,
        name: item.name || '候選圖片',
        size: item.size || meta.size,
        width: item.width || meta.width,
        height: item.height || meta.height,
        edgeColor: item.edgeColor || meta.edgeColor || '#141821',
        contentHash,
        thumbDataUrl: meta.thumbDataUrl
      });
    }

    const activeImageId =
      stored.activeImageId && galleryIndex.some((g) => g.id === stored.activeImageId)
        ? stored.activeImageId
        : galleryIndex[0]?.id || '';

    await chrome.storage.local.set({ galleryIndex, activeImageId });
    await chrome.storage.local.remove(['imageGallery', 'currentImage']);
    return { galleryIndex, activeImageId };
  }

  async function saveNewImageToGallery({ name, size, dataUrl, id: explicitId }) {
    const { galleryIndex: existingIndex } = await ensureGalleryMigrated();
    const incomingHash = await computeDataUrlFingerprint(dataUrl);

    // 優先以輕量 SHA-256 內容指紋在記憶體中毫秒級比對去重（舊項目若無指紋則補齊一次後永久免讀原圖）
    for (const item of existingIndex) {
      let isSame = false;
      if (item.contentHash) {
        isSame = item.contentHash === incomingHash;
      } else {
        const existingDataUrl = await getFullImageDataUrl(item.id);
        if (existingDataUrl) {
          item.contentHash = await computeDataUrlFingerprint(existingDataUrl);
          isSame = item.contentHash === incomingHash;
        }
      }

      if (isSame) {
        const reordered = [item, ...existingIndex.filter((x) => x.id !== item.id)];
        await chrome.storage.local.set({
          galleryIndex: reordered,
          activeImageId: item.id
        });
        return { entry: item, galleryIndex: reordered };
      }
    }

    const meta = await analyzeAndCreateThumb(dataUrl);
    const id = explicitId || `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await putFullImage(id, dataUrl);

    const entry = {
      id,
      name: (name || '貼上圖片').slice(0, 60),
      size: size || meta.size,
      width: meta.width,
      height: meta.height,
      edgeColor: meta.edgeColor,
      contentHash: incomingHash,
      thumbDataUrl: meta.thumbDataUrl
    };

    const nextList = [entry, ...existingIndex];
    const kept = nextList.slice(0, MAX_GALLERY_ITEMS);
    const dropped = nextList.slice(MAX_GALLERY_ITEMS);
    for (const old of dropped) {
      await deleteFullImage(old.id);
    }

    await chrome.storage.local.set({
      galleryIndex: kept,
      activeImageId: entry.id
    });

    return { entry, galleryIndex: kept };
  }

  async function resolveImageForSlot(galleryIndex, activeImageId, targetId) {
    const list = Array.isArray(galleryIndex) ? galleryIndex : [];
    let meta = null;
    if (targetId) {
      meta = list.find((x) => x.id === targetId) || null;
    }
    if (!meta && activeImageId) {
      meta = list.find((x) => x.id === activeImageId) || null;
    }
    if (!meta && list.length > 0) {
      meta = list[0];
    }
    if (!meta) return null;
    const dataUrl = await getFullImageDataUrl(meta.id);
    if (!dataUrl) return null;
    return { ...meta, dataUrl };
  }

  globalThis.WPImageDB = {
    MAX_GALLERY_ITEMS,
    computeDataUrlFingerprint,
    putFullImage,
    getFullImageDataUrl,
    deleteFullImage,
    clearAllFullImages,
    analyzeAndCreateThumb,
    ensureGalleryMigrated,
    saveNewImageToGallery,
    resolveImageForSlot
  };
})();
