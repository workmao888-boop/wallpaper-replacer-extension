// Universal Web & Mobile Background Replacer Engine v2 (Idempotent, Multi-layer, Shadow DOM & Iframe Ready)
(() => {
  const ENGINE_VERSION = 2;
  if (window.__WP_REPLACER_VERSION__ === ENGINE_VERSION && window.__WP_REPLACER_API__) {
    return;
  }
  if (typeof window.__WP_REPLACER_TEARDOWN__ === 'function') {
    try {
      window.__WP_REPLACER_TEARDOWN__();
    } catch {}
  }
  window.__WP_REPLACER_VERSION__ = ENGINE_VERSION;

  const STYLE_TAG_ID = 'wp-replacer-override-styles';
  const OVERLAY_ID = 'wp-replacer-picker-overlay';
  const BANNER_ID = 'wp-replacer-picker-banner';
  const BG_HINT_RE = /(background|wallpaper|login[-_]?bg|mobile[-_]?bg|pc[-_]?bg|web[-_]?bg|page[-_]?bg|main[-_]?bg|site[-_]?bg|star|planet|space|hero|banner|backdrop|(^|[/._-])bg([/._-]|$))/i;

  const INLINE_BG_PROPS = [
    'background',
    'background-image',
    'background-size',
    'background-position',
    'background-repeat',
    'background-attachment',
    'background-color'
  ];

  const originalImgBackup = new Map();
  const originalInlineStyleBackup = new Map();
  const hiddenElementBackup = new Map();
  const injectedBackdrops = new Set();
  const originalBgUrlMap = new WeakMap();

  let activeBlobUrl = '';
  let nextTargetUid = 1;
  let domObserver = null;
  let isApplyingInternal = false;
  let lastAppliedConfig = null;
  let pickerCleanup = null;

  function revokeActiveBlob() {
    if (activeBlobUrl) {
      try {
        URL.revokeObjectURL(activeBlobUrl);
      } catch {}
      activeBlobUrl = '';
    }
  }

  // 優先使用主頁面 DOM 相容性最高的 Data URL（避免 Content Script Isolated World 建立的 Blob URL 被頁面 CSP 阻擋）
  // 若極少數站台 CSP 禁止 data: 但允許 blob:，自動退回同源 Blob URL
  async function resolveBestImageUrl(dataUrl) {
    if (!dataUrl || !dataUrl.startsWith('data:')) return dataUrl;

    const testInMainDom = (testUrl) =>
      new Promise((resolve) => {
        const probe = document.createElement('img');
        probe.style.cssText = 'position:fixed!important;width:1px!important;height:1px!important;opacity:0!important;pointer-events:none!important;left:-9999px!important;';
        const done = (ok) => {
          clearTimeout(timer);
          probe.remove();
          resolve(ok);
        };
        const timer = setTimeout(() => done(false), 350);
        probe.onload = () => done(true);
        probe.onerror = () => done(false);
        probe.src = testUrl;
        (document.body || document.documentElement).appendChild(probe);
      });

    if (await testInMainDom(dataUrl)) {
      return dataUrl;
    }

    try {
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return dataUrl;
      const header = dataUrl.slice(0, commaIdx);
      const b64 = dataUrl.slice(commaIdx + 1);
      const mimeMatch = header.match(/data:([^;]+)/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/png';

      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const candidateBlobUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
      if (await testInMainDom(candidateBlobUrl)) {
        revokeActiveBlob();
        activeBlobUrl = candidateBlobUrl;
        return candidateBlobUrl;
      }
      URL.revokeObjectURL(candidateBlobUrl);
    } catch {}

    return dataUrl;
  }

  function getRememberedBgUrl(el, pseudo = null) {
    let record = originalBgUrlMap.get(el);
    const key = pseudo || 'self';
    if (!record) {
      record = {};
      originalBgUrlMap.set(el, record);
    }
    if (!(key in record)) {
      const cs = getComputedStyle(el, pseudo);
      const rawBg = cs.backgroundImage;
      const rawContent = pseudo ? cs.content : '';
      if (rawBg && rawBg !== 'none') {
        record[key] = rawBg;
      } else if (rawContent && rawContent.includes('url(')) {
        record[key] = rawContent;
      } else {
        record[key] = '';
      }
    }
    return record[key] || '';
  }

  function getRememberedImgUrl(img) {
    if (!img.dataset.wpOrigUrl) {
      img.dataset.wpOrigUrl =
        img.currentSrc || img.getAttribute('src') || img.getAttribute('srcset') || '';
    }
    return img.dataset.wpOrigUrl;
  }

  function ensureTargetUid(el) {
    if (!el.dataset.wpTargetId) {
      el.dataset.wpTargetId = `wp-${nextTargetUid++}`;
    }
    return el.dataset.wpTargetId;
  }

  function ensureStyleTag() {
    let tag = document.getElementById(STYLE_TAG_ID);
    if (!tag) {
      tag = document.createElement('style');
      tag.id = STYLE_TAG_ID;
      (document.head || document.documentElement).appendChild(tag);
    }
    return tag;
  }

  function backupInlineBgStyles(el) {
    if (originalInlineStyleBackup.has(el)) return;
    const saved = {};
    for (const prop of INLINE_BG_PROPS) {
      saved[prop] = {
        value: el.style.getPropertyValue(prop),
        priority: el.style.getPropertyPriority(prop)
      };
    }
    originalInlineStyleBackup.set(el, saved);
  }

  function applyInlineBgStyles(el, imageUrl, fit, position, fixedAttachment) {
    backupInlineBgStyles(el);
    el.style.setProperty('background-image', `url("${imageUrl}")`, 'important');
    el.style.setProperty('background-size', fit, 'important');
    el.style.setProperty('background-position', position, 'important');
    el.style.setProperty('background-repeat', 'no-repeat', 'important');
    el.style.setProperty('background-attachment', fixedAttachment ? 'fixed' : 'scroll', 'important');
  }

  function hideDecorativeElement(el) {
    if (!el || hiddenElementBackup.has(el)) return;
    hiddenElementBackup.set(el, {
      opacityVal: el.style.getPropertyValue('opacity'),
      opacityPri: el.style.getPropertyPriority('opacity'),
      visVal: el.style.getPropertyValue('visibility'),
      visPri: el.style.getPropertyPriority('visibility')
    });
    el.style.setProperty('opacity', '0', 'important');
    el.style.setProperty('visibility', 'hidden', 'important');
  }

  function backupAndReplaceImg(img, imageUrl, fit, position) {
    getRememberedImgUrl(img);
    if (!originalImgBackup.has(img)) {
      const pictureSources = [];
      if (img.parentElement?.tagName === 'PICTURE') {
        img.parentElement.querySelectorAll('source').forEach((srcEl) => {
          pictureSources.push({
            el: srcEl,
            hasSrcset: srcEl.hasAttribute('srcset'),
            srcset: srcEl.getAttribute('srcset')
          });
        });
      }
      originalImgBackup.set(img, {
        hasSrc: img.hasAttribute('src'),
        src: img.getAttribute('src'),
        hasSrcset: img.hasAttribute('srcset'),
        srcset: img.getAttribute('srcset'),
        objectFit: img.style.getPropertyValue('object-fit'),
        objectFitPriority: img.style.getPropertyPriority('object-fit'),
        objectPosition: img.style.getPropertyValue('object-position'),
        objectPositionPriority: img.style.getPropertyPriority('object-position'),
        pictureSources
      });
    }

    const backup = originalImgBackup.get(img);
    backup.pictureSources.forEach(({ el }) => el.removeAttribute('srcset'));
    img.removeAttribute('srcset');
    if (img.getAttribute('src') !== imageUrl) {
      img.setAttribute('src', imageUrl);
    }
    if (img.src !== imageUrl) {
      img.src = imageUrl;
    }

    const imgObjectFit = fit === '100% 100%' ? 'fill' : fit;
    img.style.setProperty('object-fit', imgObjectFit, 'important');
    img.style.setProperty('object-position', position, 'important');
  }

  function replaceMediaWithBackdrop(mediaEl, imageUrl, fit, position, fixedAttachment) {
    const cs = getComputedStyle(mediaEl);
    const zNum = parseInt(cs.zIndex, 10);
    // 若是高 z-index 的前景粒子特效畫布，僅隱藏該特效並將背景套在主容器，避免蓋住登入表單
    if (!Number.isNaN(zNum) && zNum > 10 && cs.pointerEvents === 'none') {
      hideDecorativeElement(mediaEl);
      const fallbackRoot = findDeepestContentRoot();
      if (fallbackRoot) {
        applyInlineBgStyles(fallbackRoot, imageUrl, fit, position, fixedAttachment);
      }
      return fallbackRoot || mediaEl;
    }

    let backdrop = mediaEl.nextElementSibling;
    if (!backdrop || backdrop.dataset?.wpMediaBackdrop !== 'true') {
      backdrop = document.createElement('div');
      backdrop.dataset.wpMediaBackdrop = 'true';
      mediaEl.insertAdjacentElement('afterend', backdrop);
      injectedBackdrops.add(backdrop);
    }

    const rect = mediaEl.getBoundingClientRect();
    const pos = cs.position === 'static' ? 'fixed' : cs.position;
    backdrop.style.cssText = [
      `position: ${pos} !important`,
      `top: ${pos === 'fixed' ? '0px' : cs.top !== 'auto' ? cs.top : `${rect.top}px`} !important`,
      `left: ${pos === 'fixed' ? '0px' : cs.left !== 'auto' ? cs.left : `${rect.left}px`} !important`,
      `width: ${pos === 'fixed' ? '100vw' : `${Math.max(rect.width, window.innerWidth)}px`} !important`,
      `height: ${pos === 'fixed' ? '100vh' : `${Math.max(rect.height, window.innerHeight)}px`} !important`,
      `z-index: ${cs.zIndex === 'auto' ? '0' : cs.zIndex} !important`,
      'pointer-events: none !important',
      `background-image: url("${imageUrl}") !important`,
      `background-size: ${fit} !important`,
      `background-position: ${position} !important`,
      'background-repeat: no-repeat !important',
      `background-attachment: ${fixedAttachment ? 'fixed' : 'scroll'} !important`
    ].join(';');

    hideDecorativeElement(mediaEl);
    return mediaEl;
  }

  // 超高權重 CSS 選擇器（擊敗網站內部的 #app .page { background: ... !important } 及處理 ::before / ::after）
  function buildHighSpecificityCssRule(uid, pseudo, imageUrl, fit, position, fixedAttachment) {
    const attrChain = `[data-wp-target-id="${uid}"][data-wp-target-id="${uid}"][data-wp-target-id="${uid}"][data-wp-target-id="${uid}"]`;
    const p = pseudo || '';
    const selectors = [
      `html body ${attrChain}${p}`,
      `html${attrChain}${p}`,
      `body${attrChain}${p}`
    ].join(',\n');

    return `${ selectors } {
  ${ pseudo ? 'content: "" !important;' : '' }
  background-image: url("${imageUrl}") !important;
  background-size: ${fit} !important;
  background-position: ${position} !important;
  background-repeat: no-repeat !important;
  background-attachment: ${fixedAttachment ? 'fixed' : 'scroll'} !important;
}`;
  }

  function restorePreviousOverridesBeforeReapply() {
    const tag = document.getElementById(STYLE_TAG_ID);
    if (tag) tag.textContent = '';

    for (const [el, saved] of originalInlineStyleBackup.entries()) {
      for (const prop of INLINE_BG_PROPS) {
        const item = saved[prop];
        if (item?.value) {
          el.style.setProperty(prop, item.value, item.priority);
        } else {
          el.style.removeProperty(prop);
        }
      }
    }
    originalInlineStyleBackup.clear();

    for (const [el, saved] of hiddenElementBackup.entries()) {
      if (saved.opacityVal) el.style.setProperty('opacity', saved.opacityVal, saved.opacityPri);
      else el.style.removeProperty('opacity');
      if (saved.visVal) el.style.setProperty('visibility', saved.visVal, saved.visPri);
      else el.style.removeProperty('visibility');
    }
    hiddenElementBackup.clear();

    for (const backdrop of injectedBackdrops) {
      backdrop.remove();
    }
    injectedBackdrops.clear();
  }

  function restoreAllChanges(stopObserver = true) {
    isApplyingInternal = true;
    try {
      if (stopObserver && domObserver) {
        domObserver.disconnect();
        domObserver = null;
        lastAppliedConfig = null;
      }

      restorePreviousOverridesBeforeReapply();

      const tag = document.getElementById(STYLE_TAG_ID);
      if (tag) tag.remove();

      document.querySelectorAll('[data-wp-target-id]').forEach((el) => {
        delete el.dataset.wpTargetId;
      });

      for (const [img, backup] of originalImgBackup.entries()) {
        if (backup.hasSrc) img.setAttribute('src', backup.src ?? '');
        else img.removeAttribute('src');

        if (backup.hasSrcset) img.setAttribute('srcset', backup.srcset ?? '');
        else img.removeAttribute('srcset');

        if (backup.objectFit) {
          img.style.setProperty('object-fit', backup.objectFit, backup.objectFitPriority);
        } else {
          img.style.removeProperty('object-fit');
        }
        if (backup.objectPosition) {
          img.style.setProperty('object-position', backup.objectPosition, backup.objectPositionPriority);
        } else {
          img.style.removeProperty('object-position');
        }
        backup.pictureSources.forEach(({ el, hasSrcset, srcset }) => {
          if (hasSrcset) el.setAttribute('srcset', srcset ?? '');
          else el.removeAttribute('srcset');
        });
      }
      originalImgBackup.clear();
      revokeActiveBlob();
    } finally {
      isApplyingInternal = false;
    }
  }

  // 收集所有 DOM 元素（包含 Open Shadow DOM），分批讓出執行緒避免凍結頁面
  async function collectAllElementsNonBlocking() {
    const queue = [document.documentElement];
    const valid = [];
    let processed = 0;

    while (queue.length > 0) {
      const root = queue.shift();
      if (!root) continue;
      const nodes = root.querySelectorAll ? root.querySelectorAll('*') : [];
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (
          el.id === OVERLAY_ID ||
          el.id === BANNER_ID ||
          el.id === STYLE_TAG_ID ||
          el.dataset?.wpMediaBackdrop === 'true'
        ) {
          continue;
        }
        valid.push(el);
        if (el.shadowRoot) {
          queue.push(el.shadowRoot);
        }
        processed++;
        if (processed % 300 === 0) {
          if (globalThis.scheduler?.yield) {
            await globalThis.scheduler.yield();
          } else {
            await new Promise((r) => requestAnimationFrame(r));
          }
        }
      }
    }
    if (document.documentElement) valid.unshift(document.documentElement);
    return valid;
  }

  function getDomDepth(el) {
    let d = 0;
    let cur = el;
    while (cur && cur.parentElement && d < 25) {
      d++;
      cur = cur.parentElement;
    }
    return d;
  }

  function isPurelyDecorativeLayer(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    if (el.tagName === 'IMG' || el.tagName === 'VIDEO' || el.tagName === 'CANVAS' || el.tagName === 'SVG') {
      return true;
    }
    if (el.querySelector('input, button, a, select, textarea, form, iframe, [role="button"]')) {
      return false;
    }
    const text = (el.innerText || '').trim();
    return text.length === 0;
  }

  function getPseudoBoxDimensions(el, pseudo, parentRect, vw, vh) {
    const pcs = getComputedStyle(el, pseudo);
    if (!pcs || pcs.content === 'none' || pcs.display === 'none' || pcs.visibility === 'hidden') {
      return { width: 0, height: 0 };
    }
    let w = parseFloat(pcs.width) || 0;
    let h = parseFloat(pcs.height) || 0;
    if ((pcs.position === 'fixed' || pcs.position === 'absolute') && (!w || !h)) {
      if (!w && pcs.left === '0px' && pcs.right === '0px') w = vw;
      if (!h && pcs.top === '0px' && pcs.bottom === '0px') h = vh;
    }
    return {
      width: Math.max(w, parentRect.width),
      height: Math.max(h, parentRect.height)
    };
  }

  function isTransparentColor(bgColor) {
    if (!bgColor || bgColor === 'transparent') return true;
    const m = bgColor.match(/rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*,\s*([0-9.]+))?\s*\)/i);
    return Boolean(m && m[1] !== undefined && parseFloat(m[1]) === 0);
  }

  function findDeepestContentRoot() {
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    let chosen = document.body;
    let cursor = document.body;

    for (let depth = 0; depth < 7 && cursor; depth++) {
      const fullChildren = Array.from(cursor.children).filter((child) => {
        const t = child.tagName;
        if (t === 'SCRIPT' || t === 'STYLE' || t === 'HEADER' || t === 'NAV' || t === 'FOOTER' || t === 'IFRAME') {
          return false;
        }
        // 只深入真正包裹內容的容器，不走進空白的前景特效覆蓋層
        const wrapsContent =
          child.children.length > 0 ||
          Boolean(child.querySelector('input, button, a, form, p, span, img')) ||
          (child.innerText || '').trim().length > 0;
        if (!wrapsContent) return false;

        const cs = getComputedStyle(child);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        const r = child.getBoundingClientRect();
        return r.width >= vw * 0.85 && r.height >= vh * 0.7;
      });

      if (!fullChildren.length) break;
      const opaqueChild = fullChildren.find((c) => !isTransparentColor(getComputedStyle(c).backgroundColor));
      const next = opaqueChild || (fullChildren.length === 1 ? fullChildren[0] : null);
      if (!next) break;
      chosen = next;
      cursor = next;
    }
    return chosen;
  }

  // 模式 1：智慧自動偵測（全面涵蓋 CSS 背景、::before/::after、大型 <img>、<video>/<canvas> 動態背景與多層疊加底圖）
  async function findAutoTargets() {
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    if (window !== window.top && (vw < 320 || vh < 320)) {
      return { primary: [], decorativeOverlays: [] };
    }

    const viewportArea = vw * vh;
    const elements = await collectAllElementsNonBlocking();
    const scoredCandidates = [];

    for (const el of elements) {
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'HEAD' || tag === 'META' || tag === 'LINK') {
        continue;
      }

      const rect = el.getBoundingClientRect();
      const depth = getDomDepth(el);
      const depthBonus = Math.min(depth, 10) * 1.5;
      const classAndId = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`;

      // 1A. 大型 <img> 背景底圖
      if (tag === 'IMG') {
        if (rect.width >= vw * 0.4 && rect.height >= 180) {
          const cs = getComputedStyle(el);
          if (cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.02) {
            const origUrl = getRememberedImgUrl(el);
            const coverage = (Math.min(rect.width, vw * 1.2) * Math.min(rect.height, vh * 1.2)) / viewportArea;
            let score = coverage * 65 + depthBonus;
            if (cs.position === 'fixed' || cs.position === 'absolute') score += 32;
            if (cs.objectFit === 'cover' || cs.objectFit === 'fill') score += 18;
            if (rect.width >= vw * 0.85) score += 25;
            if (rect.height >= vh * 0.7) score += 25;
            if (BG_HINT_RE.test(origUrl) || BG_HINT_RE.test(classAndId)) score += 45;

            if (score >= 60) {
              scoredCandidates.push({ kind: 'img', el, pseudo: null, score, coverage });
            }
          }
        }
        continue;
      }

      // 1B. 全版 <video> 或 <canvas> 動態星球／星空／影片背景
      if (tag === 'VIDEO' || tag === 'CANVAS') {
        if (rect.width >= vw * 0.65 && rect.height >= vh * 0.6) {
          const cs = getComputedStyle(el);
          if (cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.02) {
            const coverage = (Math.min(rect.width, vw * 1.2) * Math.min(rect.height, vh * 1.2)) / viewportArea;
            let score = coverage * 65 + depthBonus + 30;
            if (cs.position === 'fixed' || cs.position === 'absolute') score += 25;
            if (BG_HINT_RE.test(classAndId) || BG_HINT_RE.test(el.getAttribute('src') || '')) score += 35;
            scoredCandidates.push({ kind: 'media', el, pseudo: null, score, coverage });
          }
        }
        continue;
      }

      // 1C. 元素自身與 ::before / ::after 的 CSS background-image（即使父元素本身 height=0 也會檢查偽元素）
      for (const pseudo of [null, '::before', '::after']) {
        const origBg = getRememberedBgUrl(el, pseudo);
        if (!origBg || !origBg.includes('url(')) continue;

        const box = pseudo ? getPseudoBoxDimensions(el, pseudo, rect, vw, vh) : rect;
        if (box.width < vw * 0.35 || box.height < 160) continue;

        const cs = getComputedStyle(el, pseudo);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.02) continue;

        const coverage = (Math.min(box.width, vw * 1.2) * Math.min(box.height, vh * 1.2)) / viewportArea;
        let score = coverage * 65 + depthBonus + (pseudo ? 4 : 0);
        if (box.width >= vw * 0.85) score += 25;
        if (box.height >= vh * 0.7) score += 25;
        if (cs.backgroundSize === 'cover' || cs.backgroundSize.includes('100%')) score += 15;
        if (cs.backgroundRepeat === 'repeat' && cs.backgroundSize === 'auto') score -= 25;
        if (BG_HINT_RE.test(origBg) || BG_HINT_RE.test(classAndId)) score += 48;

        if (score >= 55) {
          scoredCandidates.push({ kind: 'css', el, pseudo, score, coverage });
        }
      }
    }

    if (scoredCandidates.length > 0) {
      // 若外層祖先（如 html / body / #app）內部已包含另一個覆蓋全畫面 (>=72%) 的背景層，排除被遮擋的外層
      const unoccluded = scoredCandidates.filter(
        (outer) =>
          !scoredCandidates.some(
            (inner) =>
              inner !== outer &&
              inner.coverage >= 0.72 &&
              outer.el !== inner.el &&
              outer.el.contains(inner.el)
          )
      );
      const pool = unoccluded.length > 0 ? unoccluded : scoredCandidates;
      pool.sort((a, b) => b.score - a.score);
      const best = pool[0];

      // 找出其他覆蓋超過 45% 畫面、且完全不含文字與互動按鈕的純裝飾背景疊圖（例如多層星空＋星球疊圖）一併隱藏
      const decorativeOverlays = [];
      for (let i = 0; i < scoredCandidates.length; i++) {
        const cand = scoredCandidates[i];
        if (cand === best || (cand.el === best.el && cand.pseudo === best.pseudo)) continue;
        if (cand.coverage >= 0.45 && !cand.pseudo && isPurelyDecorativeLayer(cand.el) && !cand.el.contains(best.el)) {
          decorativeOverlays.push(cand.el);
        }
      }

      return { primary: [best], decorativeOverlays };
    }

    // 1D. 若頂層頁面其實只是一個滿版 <iframe> 外殼，交由 iframe 內部的腳本負責替換，不在外殼亂套以免被 iframe 遮住
    const fullScreenIframe = Array.from(document.querySelectorAll('iframe')).find((ifr) => {
      const r = ifr.getBoundingClientRect();
      return r.width >= vw * 0.85 && r.height >= vh * 0.8;
    });
    if (fullScreenIframe && window === window.top) {
      return { primary: [], decorativeOverlays: [], deferredToIframe: true };
    }

    // 1E. 頁面原本無背景圖片（純色或漸層底），鎖定最深層的全版內容容器
    const fallbackRoot = findDeepestContentRoot();
    return {
      primary: fallbackRoot ? [{ kind: 'css', el: fallbackRoot, pseudo: null }] : [],
      decorativeOverlays: []
    };
  }

  // 模式 2：路徑／檔名關鍵字比對
  async function findKeywordTargets(keyword) {
    const lowerKey = keyword.toLowerCase();
    const matches = [];
    const elements = await collectAllElementsNonBlocking();

    for (const el of elements) {
      if (el.tagName === 'IMG') {
        if (getRememberedImgUrl(el).toLowerCase().includes(lowerKey)) {
          matches.push({ kind: 'img', el, pseudo: null });
        }
        continue;
      }
      if (el.tagName === 'VIDEO') {
        const vSrc = (el.currentSrc || el.getAttribute('src') || el.getAttribute('poster') || '').toLowerCase();
        if (vSrc.includes(lowerKey)) {
          matches.push({ kind: 'media', el, pseudo: null });
        }
        continue;
      }
      for (const pseudo of [null, '::before', '::after']) {
        const origBg = getRememberedBgUrl(el, pseudo).toLowerCase();
        if (origBg && origBg.includes(lowerKey)) {
          matches.push({ kind: 'css', el, pseudo });
        }
      }
    }
    return matches;
  }

  // 模式 3：使用者點選鎖定之目標區塊
  function findPickedTargets(pickedSelector) {
    const targets = [];
    let el = document.querySelector('[data-wp-picked-live="true"]');
    if (!el && pickedSelector) {
      try {
        el = document.querySelector(pickedSelector);
      } catch {}
    }
    if (!el) return targets;

    if (el.tagName === 'IMG') {
      targets.push({ kind: 'img', el, pseudo: null });
    } else if (el.tagName === 'PICTURE') {
      const innerImg = el.querySelector('img');
      if (innerImg) targets.push({ kind: 'img', el: innerImg, pseudo: null });
    } else if (el.tagName === 'VIDEO' || el.tagName === 'CANVAS') {
      targets.push({ kind: 'media', el, pseudo: null });
    } else {
      const beforeBg = getRememberedBgUrl(el, '::before');
      const afterBg = getRememberedBgUrl(el, '::after');
      const selfBg = getRememberedBgUrl(el, null);

      if (!selfBg.includes('url(') && beforeBg.includes('url(')) {
        targets.push({ kind: 'css', el, pseudo: '::before' });
      } else if (!selfBg.includes('url(') && afterBg.includes('url(')) {
        targets.push({ kind: 'css', el, pseudo: '::after' });
      } else {
        targets.push({ kind: 'css', el, pseudo: null });
      }
    }
    return targets;
  }

  function describeElementShort(el, pseudo = null) {
    if (!el || !el.tagName) return '背景區塊';
    const tag = el.tagName.toLowerCase();
    const idStr = el.id ? `#${el.id}` : '';
    const cls = Array.from(el.classList || [])
      .filter((c) => c && !c.startsWith('wp-'))
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join('');
    return `${tag}${idStr}${cls}${pseudo || ''}`;
  }

  async function applyWallpaper(config) {
    const {
      dataUrl,
      targetMode = 'auto',
      keyword = '',
      pickedSelector = '',
      fit = 'cover',
      position = 'center top',
      fixedAttachment = false,
      keepObserving = false
    } = config || {};

    if (!dataUrl) {
      return { ok: false, count: 0, message: '缺少圖片資料' };
    }

    isApplyingInternal = true;
    try {
      // 先暫時復原前一次覆寫，確保重新偵測或切換模式時讀取到網頁真實原始 computedStyle
      restorePreviousOverridesBeforeReapply();

      let targets = [];
      let decorativeOverlays = [];

      if (targetMode === 'keyword' && keyword) {
        targets = await findKeywordTargets(keyword);
      } else if (targetMode === 'picked') {
        targets = findPickedTargets(pickedSelector);
      } else {
        const autoRes = await findAutoTargets();
        targets = autoRes.primary;
        decorativeOverlays = autoRes.decorativeOverlays || [];
      }

      if (!targets.length) {
        return {
          ok: false,
          count: 0,
          message:
            targetMode === 'keyword'
              ? `找不到網址包含「${keyword}」的背景或圖片`
              : '未在此框架偵測到主背景區塊'
        };
      }

      const bestUrl = await resolveBestImageUrl(dataUrl);
      const cssRules = [];
      const labels = [];

      await new Promise((resolve) => {
        requestAnimationFrame(() => {
          for (const item of targets) {
            labels.push(describeElementShort(item.el, item.pseudo));
            if (item.kind === 'img') {
              backupAndReplaceImg(item.el, bestUrl, fit, position);
            } else if (item.kind === 'media') {
              replaceMediaWithBackdrop(item.el, bestUrl, fit, position, fixedAttachment);
            } else {
              const uid = ensureTargetUid(item.el);
              if (!item.pseudo) {
                applyInlineBgStyles(item.el, bestUrl, fit, position, fixedAttachment);
              }
              cssRules.push(
                buildHighSpecificityCssRule(uid, item.pseudo, bestUrl, fit, position, fixedAttachment)
              );
            }
          }

          for (const overlayEl of decorativeOverlays) {
            hideDecorativeElement(overlayEl);
          }

          if (cssRules.length > 0) {
            const styleTag = ensureStyleTag();
            styleTag.textContent = cssRules.join('\n');
          }
          resolve();
        });
      });

      lastAppliedConfig = config;
      setupDomObserver(true, keepObserving);

      return {
        ok: true,
        count: targets.length,
        targetLabel: labels[0] || '',
        message: `已替換背景：${labels[0]}${targets.length > 1 ? ` 等 ${targets.length} 處` : ''}`
      };
    } finally {
      isApplyingInternal = false;
    }
  }

  // 守護機制：防止 Vue / React 響應式重繪（例如線路測速更新時）把 style 或 img.src 覆蓋回舊圖
  function setupDomObserver(guardAttributes, guardNavigation) {
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    if (!guardAttributes && !guardNavigation) return;

    let debounceTimer = null;
    domObserver = new MutationObserver((mutations) => {
      if (isApplyingInternal || !lastAppliedConfig) return;

      let needsReapply = false;
      for (const m of mutations) {
        if (m.type === 'attributes') {
          const t = m.target;
          if (t?.dataset?.wpTargetId || originalImgBackup.has(t)) {
            needsReapply = true;
            break;
          }
        } else if (guardNavigation && m.type === 'childList' && m.addedNodes.length > 0) {
          const anyTaggedConnected = Boolean(document.querySelector('[data-wp-target-id]'));
          const anyImgConnected = Array.from(originalImgBackup.keys()).some((i) => i.isConnected);
          const anyBackdropConnected = Array.from(injectedBackdrops).some((b) => b.isConnected);
          if (!anyTaggedConnected && !anyImgConnected && !anyBackdropConnected) {
            needsReapply = true;
            break;
          }
        }
      }

      if (needsReapply) {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          if (lastAppliedConfig && !isApplyingInternal) {
            applyWallpaper(lastAppliedConfig);
          }
        }, 120);
      }
    });

    domObserver.observe(document.documentElement, {
      childList: Boolean(guardNavigation),
      subtree: true,
      attributes: Boolean(guardAttributes),
      attributeFilter: ['src', 'srcset', 'style']
    });
  }

  // --- 視覺化點選區塊工具（穿透透明排版層，精準抓取滑鼠下方的背景圖／影片／畫布／容器） ---

  function buildUniqueSelector(el) {
    if (!el || el.nodeType !== 1) return 'body';
    if (el.id) return `#${CSS.escape(el.id)}`;
    if (el === document.body) return 'body';

    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement && parts.length < 5) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift(`#${CSS.escape(cur.id)}`);
        break;
      }
      const clsList = Array.from(cur.classList || [])
        .filter((c) => c && !c.startsWith('wp-'))
        .slice(0, 2);
      if (clsList.length) {
        part += clsList.map((c) => `.${CSS.escape(c)}`).join('');
      }
      const parent = cur.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter((s) => s.tagName === cur.tagName);
        if (sameTag.length > 1) {
          const idx = Array.from(parent.children).indexOf(cur) + 1;
          part += `:nth-child(${idx})`;
        }
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(' > ') || 'body';
  }

  function hasVisualBackground(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName === 'IMG' || el.tagName === 'VIDEO' || el.tagName === 'CANVAS') return true;
    for (const p of [null, '::before', '::after']) {
      const bg = getComputedStyle(el, p).backgroundImage;
      if (bg && bg !== 'none') return true;
    }
    return false;
  }

  function resolveBestHoverCandidate(clientX, clientY, rawTarget) {
    // 1. 檢查座標堆疊路徑上第一個具備背景圖／圖片／影片的元素
    const stack = document.elementsFromPoint(clientX, clientY);
    for (const node of stack) {
      if (node.id === OVERLAY_ID || node.id === BANNER_ID) continue;
      if (hasVisualBackground(node)) return node;
    }

    // 2. 若背景圖層設了 pointer-events: none 而不在 elementsFromPoint 內，檢查涵蓋該座標的圖片／影片／背景層
    const mediaLayers = document.querySelectorAll('img, video, canvas, [class*="bg"], [id*="bg"]');
    for (let i = mediaLayers.length - 1; i >= 0; i--) {
      const node = mediaLayers[i];
      if (!hasVisualBackground(node)) continue;
      const r = node.getBoundingClientRect();
      if (
        r.width >= 160 &&
        r.height >= 120 &&
        clientX >= r.left &&
        clientX <= r.right &&
        clientY >= r.top &&
        clientY <= r.bottom
      ) {
        return node;
      }
    }

    // 3. 退回向上尋找大型容器
    let cur = rawTarget;
    for (let d = 0; d < 5 && cur && cur !== document.documentElement; d++) {
      const r = cur.getBoundingClientRect();
      if (r.width >= window.innerWidth * 0.45 && r.height >= 180) return cur;
      cur = cur.parentElement;
    }
    return rawTarget || document.body;
  }

  function describeElementWithSize(el) {
    const r = el.getBoundingClientRect();
    return `${describeElementShort(el)} (${Math.round(r.width)}×${Math.round(r.height)})`;
  }

  function stopPicker() {
    if (pickerCleanup) {
      pickerCleanup();
    }
  }

  function startPicker(hostname) {
    if (window !== window.top && (window.innerWidth < 320 || window.innerHeight < 320)) {
      return { ok: false };
    }
    stopPicker();

    const overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.style.cssText = [
      'position: fixed !important',
      'pointer-events: none !important',
      'z-index: 2147483646 !important',
      'border: 2.5px solid #2563eb !important',
      'background: rgba(37, 99, 235, 0.16) !important',
      'border-radius: 4px !important',
      'transition: all 0.05s ease-out !important',
      'display: none !important'
    ].join(';');

    const banner = document.createElement('div');
    banner.id = BANNER_ID;
    banner.style.cssText = [
      'position: fixed !important',
      'top: 12px !important',
      'left: 50% !important',
      'transform: translateX(-50%) !important',
      'z-index: 2147483647 !important',
      'background: #18202c !important',
      'color: #ffffff !important',
      'padding: 7px 14px !important',
      'border-radius: 999px !important',
      'font: 600 12.5px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important',
      'box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3) !important',
      'pointer-events: none !important',
      'white-space: nowrap !important'
    ].join(';');
    banner.textContent = '移動滑鼠選擇要替換的背景區塊，點擊鎖定（按 Esc 取消）';

    document.documentElement.appendChild(overlay);
    if (window === window.top) {
      document.documentElement.appendChild(banner);
    }

    let hoveredCandidate = null;

    const onMouseMove = (e) => {
      const candidate = resolveBestHoverCandidate(e.clientX, e.clientY, e.target);
      hoveredCandidate = candidate;
      const r = candidate.getBoundingClientRect();
      overlay.style.setProperty('display', 'block', 'important');
      overlay.style.setProperty('top', `${r.top}px`, 'important');
      overlay.style.setProperty('left', `${r.left}px`, 'important');
      overlay.style.setProperty('width', `${r.width}px`, 'important');
      overlay.style.setProperty('height', `${r.height}px`, 'important');
      banner.textContent = `點擊鎖定：${describeElementWithSize(candidate)}（按 Esc 取消）`;
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      banner.remove();
      pickerCleanup = null;
    };

    const onClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const target = hoveredCandidate || resolveBestHoverCandidate(e.clientX, e.clientY, e.target);

      document.querySelectorAll('[data-wp-picked-live]').forEach((node) => {
        delete node.dataset.wpPickedLive;
      });
      target.dataset.wpPickedLive = 'true';

      const selector = buildUniqueSelector(target);
      const label = describeElementWithSize(target);
      const detectedUrl =
        target.tagName === 'IMG' ? getRememberedImgUrl(target) : getRememberedBgUrl(target, null);

      cleanup();
      chrome.runtime.sendMessage({
        type: 'ELEMENT_PICKED',
        hostname,
        selector,
        label,
        detectedUrl
      });
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup();
        chrome.runtime.sendMessage({ type: 'PICKER_CANCELLED' });
      }
    };

    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKeyDown, true);
    pickerCleanup = cleanup;
    return { ok: true };
  }

  const onRuntimeMessage = (message, _sender, sendResponse) => {
    if (message?.type === 'APPLY_WALLPAPER') {
      (async () => {
        try {
          const result = await applyWallpaper(message.payload || {});
          sendResponse(result);
        } catch (err) {
          sendResponse({ ok: false, message: err.message || String(err) });
        }
      })();
      return true;
    }

    if (message?.type === 'RESTORE_WALLPAPER') {
      restoreAllChanges(true);
      sendResponse({ ok: true, message: '已還原頁面原始背景' });
      return false;
    }

    if (message?.type === 'START_PICKER') {
      sendResponse(startPicker(message.hostname || location.hostname));
      return false;
    }

    if (message?.type === 'STOP_PICKER') {
      stopPicker();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  };

  chrome.runtime.onMessage.addListener(onRuntimeMessage);

  // 提供跨框架 executeScript 直接呼叫之同步/非同步 API（支援滿版 iframe 內外同步執行）
  window.__WP_REPLACER_API__ = {
    apply: applyWallpaper,
    restore: () => {
      restoreAllChanges(true);
      return { ok: true };
    },
    startPicker,
    stopPicker
  };

  window.__WP_REPLACER_TEARDOWN__ = () => {
    stopPicker();
    restoreAllChanges(true);
    chrome.runtime.onMessage.removeListener(onRuntimeMessage);
  };
})();
