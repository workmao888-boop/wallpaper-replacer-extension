// Universal Web & Mobile Background & Element Replacer Engine v11 (v3.1.1)
// Supports 2D X/Y offset, 50-200% zoom scale, hide inner text, batch similar-element replacement,
// reload-resilient size locking & self-healing selectors, ref-counted DOM backup, and scroll-resilient split slider.
(() => {
  const ENGINE_VERSION = 11;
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
  const TOAST_ID = 'wp-replacer-toast';
  const HOVER_BOX_CONTAINER_ID = 'wp-replacer-slot-hover-container';
  const SPLIT_ROOT_ID = 'wp-replacer-split-root';
  const TRANSPARENT_1X1_GIF =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  const STRONG_BG_HINT_RE =
    /(background|wallpaper|change[-_]?bg|login[-_]?bg|mobile[-_]?bg|pc[-_]?bg|web[-_]?bg|page[-_]?bg|main[-_]?bg|site[-_]?bg|app[-_]?bg|hero[-_]?bg|banner[-_]?bg|backdrop|(^|[\s/._-])bg([\s0-9/._-]|$))/i;
  const SOFT_BG_HINT_RE =
    /(login[-_]?wrap|contentwrap|page[-_]?wrap|app[-_]?wrap|hero|banner|cover|poster|skin|theme|star|planet|space)/i;

  const UI_WIDGET_CLASS_EXCLUDE_RE =
    /(^|[^a-z0-9])(logo|brand[-_]?logo|site[-_]?logo|app[-_]?logo|icon|icons|avatar|captcha|verify[-_]?code|vcode|qrcode|qr[-_]?code|badge|btn|button|navbar|nav[-_]?bar|tabbar|tab[-_]?bar|toolbar|ball|balls|login[-_]?balls|dice|float[-_]?btn|kefu|service[-_]?btn)([^a-z0-9]|$)/i;
  const UI_WIDGET_FILE_EXCLUDE_RE =
    /(^|[/._-])(logo|icon|avatar|captcha|vcode|qrcode|btn|button|ball|dice)([0-9/._-]|$)/i;

  const INLINE_BG_PROPS = [
    'background',
    'background-image',
    'background-size',
    'background-position',
    'background-repeat',
    'background-attachment',
    'background-color',
    'mask-image',
    '-webkit-mask-image'
  ];

  // 每個插槽獨立管理規則，並透過全域原始樣式備份表（含插槽引用計數）確保多插槽重疊時仍能 100% 還原最初畫面
  const slotStates = new Map();
  let originalBgUrlMap = new WeakMap();
  let globalOriginalInlineMap = new WeakMap();
  let globalOriginalHiddenMap = new WeakMap();
  let globalOriginalImgMap = new WeakMap();

  let nextTargetUid = 1;
  let domObserver = null;
  let docImgLoadListener = null;
  let pendingRetryTimers = [];
  let isApplyingInternal = false;
  let isComparingOriginal = false;
  let pickerCleanup = null;
  let toastTimer = null;

  const LAZY_IMG_ATTRS = ['data-src', 'data-original', 'data-lazy', 'data-lazy-src'];
  const VOLATILE_ID_RE =
    /^(swiper-|el-id-|el-popper-|van-|headlessui-|radix-|mui-|rc-|uid-|uuid-|v-|aria-|:r)|[_:-][0-9a-f]{6,}|\d{4,}/i;

  function isStableDomId(id) {
    if (!id || typeof id !== 'string') return false;
    const trimmed = id.trim();
    if (!trimmed || trimmed.length > 64) return false;
    return !VOLATILE_ID_RE.test(trimmed);
  }

  function clearPendingRetryTimers() {
    for (const t of pendingRetryTimers) {
      clearTimeout(t);
    }
    pendingRetryTimers = [];
  }

  if (!window.__WP_LAST_RIGHT_CLICK__) {
    window.__WP_LAST_RIGHT_CLICK__ = { x: 0, y: 0, target: null, ts: 0 };
  }

  const onContextMenuCapture = (e) => {
    const pathFirst = typeof e.composedPath === 'function' ? e.composedPath()[0] : null;
    const realTarget = (pathFirst && pathFirst.nodeType === 1 ? pathFirst : e.target) || null;
    window.__WP_LAST_RIGHT_CLICK__ = {
      x: e.clientX,
      y: e.clientY,
      target: realTarget,
      ts: Date.now()
    };
  };
  window.addEventListener('contextmenu', onContextMenuCapture, { capture: true, passive: true });

  function createEmptySlotState(slotId) {
    return {
      slotId,
      config: null,
      appliedCount: 0,
      expectedCount: 1,
      resolvedUrl: '',
      blobUrl: '',
      imgElements: new Set(),
      inlineElements: new Set(),
      hiddenElements: new Set(),
      backdrops: new Set(),
      cssRules: []
    };
  }

  function showToast(text, isError = false) {
    if (window !== window.top) return;
    let el = document.getElementById(TOAST_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = TOAST_ID;
      (document.body || document.documentElement).appendChild(el);
    }
    el.style.cssText = [
      'position: fixed !important',
      'bottom: 20px !important',
      'left: 50% !important',
      'transform: translateX(-50%) !important',
      'z-index: 2147483647 !important',
      `background: ${isError ? '#7f1d1d' : '#18202c'} !important`,
      'color: #ffffff !important',
      'padding: 8px 16px !important',
      'border-radius: 999px !important',
      'font: 600 12.5px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important',
      'box-shadow: 0 6px 20px rgba(0, 0, 0, 0.32) !important',
      'pointer-events: none !important',
      'white-space: nowrap !important'
    ].join(';');
    el.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.remove();
    }, 2400);
  }

  function hasCssUrl(str) {
    return Boolean(str && /url\s*\(/i.test(str));
  }

  function hasCssGradient(str) {
    return Boolean(str && /gradient\s*\(/i.test(str));
  }

  function extractUrlFilename(urlStr) {
    if (!urlStr || urlStr.startsWith('data:')) return '';
    const m = urlStr.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
    const clean = (m ? m[1] : urlStr).split('?')[0].split('#')[0];
    const parts = clean.split('/');
    return parts[parts.length - 1] || '';
  }

  function isExcludedUiWidget(el, urlHint = '') {
    if (!el || el === document.body || el === document.documentElement) return false;
    const tag = el.tagName;
    if (
      tag === 'BUTTON' ||
      tag === 'INPUT' ||
      tag === 'SELECT' ||
      tag === 'TEXTAREA' ||
      tag === 'A' ||
      tag === 'NAV' ||
      tag === 'I' ||
      tag === 'SPAN' ||
      tag === 'LABEL'
    ) {
      return true;
    }

    const idAndClass = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''} ${el.getAttribute?.('alt') || ''}`;
    if (UI_WIDGET_CLASS_EXCLUDE_RE.test(idAndClass) && !STRONG_BG_HINT_RE.test(idAndClass)) {
      return true;
    }

    const fileName = extractUrlFilename(urlHint);
    if (fileName && UI_WIDGET_FILE_EXCLUDE_RE.test(fileName) && !STRONG_BG_HINT_RE.test(fileName)) {
      return true;
    }

    return false;
  }

  async function resolveBestImageUrl(dataUrl, slotState) {
    if (!dataUrl || !dataUrl.startsWith('data:')) return dataUrl;

    const testInMainDom = (testUrl) =>
      new Promise((resolve) => {
        const probe = document.createElement('img');
        probe.style.cssText =
          'position:fixed!important;width:1px!important;height:1px!important;opacity:0!important;pointer-events:none!important;left:-9999px!important;';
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
        if (slotState.blobUrl) {
          try {
            URL.revokeObjectURL(slotState.blobUrl);
          } catch {}
        }
        slotState.blobUrl = candidateBlobUrl;
        return candidateBlobUrl;
      }
      URL.revokeObjectURL(candidateBlobUrl);
    } catch {}

    return dataUrl;
  }

  function getRememberedBgUrl(el, pseudo = null) {
    if (!el || el.nodeType !== 1) return '';
    let record = originalBgUrlMap.get(el);
    const key = pseudo || 'self';
    if (!record) {
      record = {};
      originalBgUrlMap.set(el, record);
    }
    if (!record[key] && !el.dataset?.wpTargetId) {
      const cs = getComputedStyle(el, pseudo);
      const rawBg = cs.backgroundImage;
      const rawContent = pseudo ? cs.content : '';
      if (rawBg && rawBg !== 'none') {
        record[key] = rawBg;
      } else if (hasCssUrl(rawContent)) {
        record[key] = rawContent;
      }
    }
    return record[key] || '';
  }

  function getRememberedImgUrl(img) {
    if (!img.dataset.wpOrigUrl) {
      let lazySrc = '';
      for (const attr of LAZY_IMG_ATTRS) {
        const val = img.getAttribute(attr);
        if (val && !val.startsWith('data:')) {
          lazySrc = val;
          break;
        }
      }
      const directSrc = img.currentSrc || img.getAttribute('src') || img.getAttribute('srcset') || '';
      const isPlaceholderData =
        directSrc.startsWith('data:image/gif') || directSrc.startsWith('data:image/svg');
      img.dataset.wpOrigUrl = !directSrc || (isPlaceholderData && lazySrc) ? lazySrc || directSrc : directSrc;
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

  function rebuildCombinedStyleTag() {
    const allRules = [];
    if (!isComparingOriginal) {
      for (const st of slotStates.values()) {
        if (st.cssRules.length > 0) {
          allRules.push(...st.cssRules);
        }
      }
    }
    if (allRules.length === 0) {
      const tag = document.getElementById(STYLE_TAG_ID);
      if (tag) tag.textContent = '';
      return;
    }
    const tag = ensureStyleTag();
    tag.textContent = allRules.join('\n');
  }

  function computeEffectiveBgSize(fit, scalePercent, box, imgWidth = 0, imgHeight = 0) {
    const scale = Number(scalePercent) || 100;
    if (scale === 100) return fit;
    if (fit === '100% 100%') {
      return `${scale}% ${scale}%`;
    }
    const bw = Math.max(1, box?.width || 1);
    const bh = Math.max(1, box?.height || 1);
    const boxAspect = bw / bh;
    const imgAspect = imgWidth > 0 && imgHeight > 0 ? imgWidth / imgHeight : boxAspect;
    if (fit === 'contain') {
      return imgAspect > boxAspect ? `${scale}% auto` : `auto ${scale}%`;
    }
    return imgAspect > boxAspect ? `auto ${scale}%` : `${scale}% auto`;
  }

  function buildBgPropertyValues(imageUrl, effectiveSize, position, fixedAttachment, dimPercent) {
    const att = fixedAttachment ? 'fixed' : 'scroll';
    const dim = Math.max(0, Math.min(85, Number(dimPercent) || 0));
    if (dim > 0) {
      const alpha = (dim / 100).toFixed(3);
      return {
        bgImage: `linear-gradient(rgba(0, 0, 0, ${alpha}), rgba(0, 0, 0, ${alpha})), url("${imageUrl}")`,
        bgSize: `100% 100%, ${effectiveSize}`,
        bgPos: `center center, ${position}`,
        bgRepeat: 'no-repeat, no-repeat',
        bgAttach: `${att}, ${att}`
      };
    }
    return {
      bgImage: `url("${imageUrl}")`,
      bgSize: effectiveSize,
      bgPos: position,
      bgRepeat: 'no-repeat',
      bgAttach: att
    };
  }

  function isSubViewportBox(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    const r = el.getBoundingClientRect();
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    return r.width < vw * 0.75 || r.height < vh * 0.65;
  }

  function shouldClearButtonOrWidgetBgColor(el, opts) {
    if (!el || opts.useFillColor || el === document.body || el === document.documentElement) {
      return false;
    }
    const tag = el.tagName?.toUpperCase?.() || '';
    if (tag === 'BUTTON' || el.getAttribute?.('role') === 'button' || tag.toLowerCase() === 'svg') {
      return true;
    }
    const idAndClass = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`;
    return isSubViewportBox(el) && UI_WIDGET_CLASS_EXCLUDE_RE.test(idAndClass);
  }

  function applyInlineBgToSlot(slotState, el, imageUrl, opts, explicitBox = null) {
    let rec = globalOriginalInlineMap.get(el);
    if (!rec || rec.slots.size === 0) {
      const saved = {};
      for (const prop of INLINE_BG_PROPS) {
        saved[prop] = {
          value: el.style.getPropertyValue(prop),
          priority: el.style.getPropertyPriority(prop)
        };
      }
      rec = { saved, slots: new Set() };
      globalOriginalInlineMap.set(el, rec);
    }
    rec.slots.add(slotState.slotId);
    slotState.inlineElements.add(el);

    const liveRect = el.getBoundingClientRect();
    const box =
      explicitBox && explicitBox.width > 0 && explicitBox.height > 0
        ? explicitBox
        : liveRect.width >= 10 && liveRect.height >= 10
          ? liveRect
          : opts.boxWidth > 0 && opts.boxHeight > 0
            ? { width: opts.boxWidth, height: opts.boxHeight }
            : liveRect;
    const effectiveSize = computeEffectiveBgSize(
      opts.fit,
      opts.scalePercent,
      box,
      opts.imgWidth,
      opts.imgHeight
    );
    const effectiveFixed = Boolean(opts.fixedAttachment) && !isSubViewportBox(el);
    const vals = buildBgPropertyValues(
      imageUrl,
      effectiveSize,
      opts.position,
      effectiveFixed,
      opts.dimPercent
    );
    el.style.setProperty('background-image', vals.bgImage, 'important');
    el.style.setProperty('background-size', vals.bgSize, 'important');
    el.style.setProperty('background-position', vals.bgPos, 'important');
    el.style.setProperty('background-repeat', vals.bgRepeat, 'important');
    el.style.setProperty('background-attachment', vals.bgAttach, 'important');
    el.style.setProperty('mask-image', 'none', 'important');
    el.style.setProperty('-webkit-mask-image', 'none', 'important');
    if (opts.useFillColor && opts.fillColor) {
      el.style.setProperty('background-color', opts.fillColor, 'important');
    } else if (shouldClearButtonOrWidgetBgColor(el, opts)) {
      el.style.setProperty('background-color', 'transparent', 'important');
    }
  }

  function hideDecorativeInSlot(slotState, el, hideDisplay = false) {
    if (!el || slotState.hiddenElements.has(el)) return;
    let rec = globalOriginalHiddenMap.get(el);
    if (!rec || rec.slots.size === 0) {
      rec = {
        saved: {
          opacityVal: el.style.getPropertyValue('opacity'),
          opacityPri: el.style.getPropertyPriority('opacity'),
          visVal: el.style.getPropertyValue('visibility'),
          visPri: el.style.getPropertyPriority('visibility'),
          displayVal: el.style.getPropertyValue('display'),
          displayPri: el.style.getPropertyPriority('display')
        },
        slots: new Set()
      };
      globalOriginalHiddenMap.set(el, rec);
    }
    rec.slots.add(slotState.slotId);
    slotState.hiddenElements.add(el);

    if (hideDisplay) {
      el.style.setProperty('display', 'none', 'important');
    } else {
      el.style.setProperty('opacity', '0', 'important');
      el.style.setProperty('visibility', 'hidden', 'important');
    }
  }

  function resolveImgLockDimensions(img, rect, opts) {
    const refW = Number(opts?.boxWidth) || 0;
    const refH = Number(opts?.boxHeight) || 0;
    const currentAttrSrc = img.getAttribute('src') || '';
    const isLoadedRealImg =
      img.complete &&
      img.naturalWidth > 1 &&
      img.naturalHeight > 1 &&
      currentAttrSrc !== TRANSPARENT_1X1_GIF;

    if (isLoadedRealImg && rect.width >= 10 && rect.height >= 10) {
      return { width: rect.width, height: rect.height, reliable: true };
    }

    if (refW > 0 && refH > 0) {
      if (rect.width >= 10 && rect.height < 10) {
        if (Math.abs(rect.width - refW) <= refW * 0.4) {
          return {
            width: rect.width,
            height: Math.round(rect.width * (refH / refW) * 100) / 100,
            reliable: true
          };
        }
        return { width: refW, height: refH, reliable: true };
      }
      if (rect.height >= 10 && rect.width < 10) {
        if (Math.abs(rect.height - refH) <= refH * 0.4) {
          return {
            width: Math.round(rect.height * (refW / refH) * 100) / 100,
            height: rect.height,
            reliable: true
          };
        }
        return { width: refW, height: refH, reliable: true };
      }
      if (rect.width >= refW * 0.5 && rect.height >= refH * 0.5) {
        return { width: rect.width, height: rect.height, reliable: true };
      }
      return { width: refW, height: refH, reliable: true };
    }

    const attrW = parseFloat(img.getAttribute('width')) || 0;
    const attrH = parseFloat(img.getAttribute('height')) || 0;
    const cs = getComputedStyle(img);
    const cssW = parseFloat(cs.width) || 0;
    const cssH = parseFloat(cs.height) || 0;
    const fallbackW = rect.width >= 10 ? rect.width : cssW >= 10 ? cssW : attrW;
    const fallbackH = rect.height >= 10 ? rect.height : cssH >= 10 ? cssH : attrH;
    return {
      width: fallbackW,
      height: fallbackH,
      reliable: fallbackW >= 10 && fallbackH >= 10
    };
  }

  function probeOriginalImgDimensionsAsync(img, origUrl, rec, slotId) {
    if (!origUrl || origUrl.startsWith('data:image/gif') || rec.probingOrigSize) return;
    const absUrl = extractRawUrlFromCssOrSrc(origUrl);
    if (!absUrl) return;
    rec.probingOrigSize = true;
    const probe = new Image();
    probe.onload = () => {
      rec.probingOrigSize = false;
      if (!img.isConnected || probe.naturalWidth <= 1 || probe.naturalHeight <= 1) return;
      const curW = rec.backup.origRectWidth;
      const curH = rec.backup.origRectHeight;
      let nextW = curW;
      let nextH = curH;
      if (curW >= 10 && curH < 10) {
        nextH = Math.round(curW * (probe.naturalHeight / probe.naturalWidth) * 100) / 100;
      } else if (curH >= 10 && curW < 10) {
        nextW = Math.round(curH * (probe.naturalWidth / probe.naturalHeight) * 100) / 100;
      } else if (curW < 10 && curH < 10) {
        nextW = probe.naturalWidth;
        nextH = probe.naturalHeight;
      }
      if (nextW >= 10 && nextH >= 10) {
        rec.backup.origRectWidth = nextW;
        rec.backup.origRectHeight = nextH;
        const st = slotStates.get(slotId);
        if (st?.config && !isComparingOriginal && !isApplyingInternal) {
          applyWallpaper(st.config);
        }
      }
    };
    probe.onerror = () => {
      rec.probingOrigSize = false;
    };
    probe.src = absUrl;
  }

  function applyImgToSlot(slotState, img, imageUrl, opts) {
    const origUrl = getRememberedImgUrl(img);
    const rect = img.getBoundingClientRect();
    const resolvedSize = resolveImgLockDimensions(img, rect, opts);

    let rec = globalOriginalImgMap.get(img);
    if (!rec || rec.slots.size === 0) {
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
      const lazyAttrs = {};
      for (const attr of LAZY_IMG_ATTRS) {
        if (img.hasAttribute(attr)) {
          lazyAttrs[attr] = img.getAttribute(attr);
        }
      }
      rec = {
        backup: {
          origRectWidth: resolvedSize.width,
          origRectHeight: resolvedSize.height,
          hasSrc: img.hasAttribute('src'),
          src: img.getAttribute('src'),
          hasSrcset: img.hasAttribute('srcset'),
          srcset: img.getAttribute('srcset'),
          lazyAttrs,
          widthVal: img.style.getPropertyValue('width'),
          widthPri: img.style.getPropertyPriority('width'),
          heightVal: img.style.getPropertyValue('height'),
          heightPri: img.style.getPropertyPriority('height'),
          flexShrinkVal: img.style.getPropertyValue('flex-shrink'),
          flexShrinkPri: img.style.getPropertyPriority('flex-shrink'),
          objectFit: img.style.getPropertyValue('object-fit'),
          objectFitPri: img.style.getPropertyPriority('object-fit'),
          objectPosition: img.style.getPropertyValue('object-position'),
          objectPositionPri: img.style.getPropertyPriority('object-position'),
          bgColor: img.style.getPropertyValue('background-color'),
          bgColorPri: img.style.getPropertyPriority('background-color'),
          filter: img.style.getPropertyValue('filter'),
          filterPri: img.style.getPropertyPriority('filter'),
          pictureSources
        },
        slots: new Set(),
        probingOrigSize: false
      };
      globalOriginalImgMap.set(img, rec);
    } else if (
      (rec.backup.origRectWidth < 10 || rec.backup.origRectHeight < 10) &&
      resolvedSize.width >= 10 &&
      resolvedSize.height >= 10
    ) {
      rec.backup.origRectWidth = resolvedSize.width;
      rec.backup.origRectHeight = resolvedSize.height;
    }

    rec.slots.add(slotState.slotId);
    slotState.imgElements.add(img);

    const backup = rec.backup;
    if (!resolvedSize.reliable && (backup.origRectWidth < 10 || backup.origRectHeight < 10)) {
      probeOriginalImgDimensionsAsync(img, origUrl, rec, slotState.slotId);
    }

    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    if (
      backup.origRectWidth >= 10 &&
      backup.origRectHeight >= 10 &&
      (backup.origRectWidth < vw * 0.85 || backup.origRectHeight < vh * 0.75)
    ) {
      img.style.setProperty('width', `${Math.round(backup.origRectWidth * 100) / 100}px`, 'important');
      img.style.setProperty('height', `${Math.round(backup.origRectHeight * 100) / 100}px`, 'important');
      img.style.setProperty('flex-shrink', '0', 'important');
    }

    backup.pictureSources.forEach(({ el }) => el.removeAttribute('srcset'));
    img.removeAttribute('srcset');
    for (const attr of LAZY_IMG_ATTRS) {
      if (img.hasAttribute(attr)) img.removeAttribute(attr);
    }

    const scale = Number(opts.scalePercent) || 100;
    if (scale !== 100) {
      if (img.getAttribute('src') !== TRANSPARENT_1X1_GIF) {
        img.setAttribute('src', TRANSPARENT_1X1_GIF);
      }
      if (img.src !== TRANSPARENT_1X1_GIF) {
        img.src = TRANSPARENT_1X1_GIF;
      }
      // 縮放模式下壓暗效果已由 applyInlineBgToSlot 內建 linear-gradient 處理，並傳入鎖定後的原區塊尺寸確保重整瞬間比例精準
      applyInlineBgToSlot(slotState, img, imageUrl, opts, {
        width: backup.origRectWidth,
        height: backup.origRectHeight
      });
      if (backup.filter) {
        img.style.setProperty('filter', backup.filter, backup.filterPri);
      } else {
        img.style.removeProperty('filter');
      }
      return;
    }

    if (img.getAttribute('src') !== imageUrl) {
      img.setAttribute('src', imageUrl);
    }
    if (img.src !== imageUrl) {
      img.src = imageUrl;
    }

    const imgObjectFit = opts.fit === '100% 100%' ? 'fill' : opts.fit;
    img.style.setProperty('object-fit', imgObjectFit, 'important');
    img.style.setProperty('object-position', opts.position, 'important');

    if (opts.useFillColor && opts.fillColor) {
      img.style.setProperty('background-color', opts.fillColor, 'important');
    } else if (backup.bgColor) {
      img.style.setProperty('background-color', backup.bgColor, backup.bgColorPri);
    } else {
      img.style.removeProperty('background-color');
    }

    const dim = Math.max(0, Math.min(85, Number(opts.dimPercent) || 0));
    if (dim > 0) {
      img.style.setProperty('filter', `brightness(${100 - dim}%)`, 'important');
    } else if (backup.filter) {
      img.style.setProperty('filter', backup.filter, backup.filterPri);
    } else {
      img.style.removeProperty('filter');
    }
  }

  function applyMediaBackdropToSlot(slotState, mediaEl, imageUrl, opts) {
    const cs = getComputedStyle(mediaEl);
    const rect = mediaEl.getBoundingClientRect();
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const isFullMedia = rect.width >= vw * 0.8 && rect.height >= vh * 0.7;
    const zNum = parseInt(cs.zIndex, 10);

    if (isFullMedia && !Number.isNaN(zNum) && zNum > 10 && cs.pointerEvents === 'none') {
      hideDecorativeInSlot(slotState, mediaEl);
      const fallbackRoot = findDeepestContentRoot();
      if (fallbackRoot) {
        applyInlineBgToSlot(slotState, fallbackRoot, imageUrl, opts);
      }
      return fallbackRoot || mediaEl;
    }

    const backdrop = document.createElement('div');
    backdrop.dataset.wpMediaBackdrop = 'true';
    mediaEl.insertAdjacentElement('afterend', backdrop);
    slotState.backdrops.add(backdrop);

    const effectiveSize = computeEffectiveBgSize(
      opts.fit,
      opts.scalePercent,
      rect,
      opts.imgWidth,
      opts.imgHeight
    );
    const vals = buildBgPropertyValues(
      imageUrl,
      effectiveSize,
      opts.position,
      Boolean(opts.fixedAttachment) && isFullMedia,
      opts.dimPercent
    );

    if (!isFullMedia) {
      const disp = cs.display === 'inline' ? 'inline-block' : cs.display;
      backdrop.style.cssText = [
        `display: ${disp} !important`,
        `position: ${cs.position} !important`,
        cs.top !== 'auto' ? `top: ${cs.top} !important` : '',
        cs.left !== 'auto' ? `left: ${cs.left} !important` : '',
        cs.right !== 'auto' ? `right: ${cs.right} !important` : '',
        cs.bottom !== 'auto' ? `bottom: ${cs.bottom} !important` : '',
        `width: ${Math.max(rect.width, 14)}px !important`,
        `height: ${Math.max(rect.height, 14)}px !important`,
        `margin: ${cs.margin} !important`,
        `border-radius: ${cs.borderRadius} !important`,
        `z-index: ${cs.zIndex} !important`,
        `background-image: ${vals.bgImage} !important`,
        `background-size: ${vals.bgSize} !important`,
        `background-position: ${vals.bgPos} !important`,
        `background-repeat: ${vals.bgRepeat} !important`,
        `background-attachment: scroll !important`,
        opts.useFillColor && opts.fillColor ? `background-color: ${opts.fillColor} !important` : ''
      ]
        .filter(Boolean)
        .join(';');

      hideDecorativeInSlot(slotState, mediaEl, true);
      return mediaEl;
    }

    const pos = cs.position === 'static' ? 'fixed' : cs.position;
    backdrop.style.cssText = [
      `position: ${pos} !important`,
      `top: ${pos === 'fixed' ? '0px' : cs.top !== 'auto' ? cs.top : `${rect.top}px`} !important`,
      `left: ${pos === 'fixed' ? '0px' : cs.left !== 'auto' ? cs.left : `${rect.left}px`} !important`,
      `width: ${pos === 'fixed' ? '100vw' : `${Math.max(rect.width, 300)}px`} !important`,
      `height: ${pos === 'fixed' ? '100vh' : `${Math.max(rect.height, 300)}px`} !important`,
      `z-index: ${cs.zIndex === 'auto' ? '0' : cs.zIndex} !important`,
      'pointer-events: none !important',
      `background-image: ${vals.bgImage} !important`,
      `background-size: ${vals.bgSize} !important`,
      `background-position: ${vals.bgPos} !important`,
      `background-repeat: ${vals.bgRepeat} !important`,
      `background-attachment: ${vals.bgAttach} !important`,
      opts.useFillColor && opts.fillColor ? `background-color: ${opts.fillColor} !important` : ''
    ]
      .filter(Boolean)
      .join(';');

    hideDecorativeInSlot(slotState, mediaEl);
    return mediaEl;
  }

  function buildHighSpecificityCssRule(uid, pseudo, imageUrl, opts, targetEl = null, isSvg = false) {
    const attrChain = `[data-wp-target-id="${uid}"][data-wp-target-id="${uid}"][data-wp-target-id="${uid}"][data-wp-target-id="${uid}"]`;
    const p = pseudo || '';
    const selectors = [`html body ${attrChain}${p}`, `html${attrChain}${p}`, `body${attrChain}${p}`].join(',\n');
    const baseBox = targetEl?.getBoundingClientRect?.() || { width: 100, height: 100 };
    const effectiveBox =
      pseudo && targetEl ? getActualPseudoRect(targetEl, pseudo, baseBox) || baseBox : baseBox;
    const effectiveSize = computeEffectiveBgSize(
      opts.fit,
      opts.scalePercent,
      effectiveBox,
      opts.imgWidth,
      opts.imgHeight
    );
    const effectiveFixed = Boolean(opts.fixedAttachment) && !isSubViewportBox(targetEl);
    const vals = buildBgPropertyValues(
      imageUrl,
      effectiveSize,
      opts.position,
      effectiveFixed,
      opts.dimPercent
    );
    let fillLine = '';
    if (opts.useFillColor && opts.fillColor) {
      fillLine = `background-color: ${opts.fillColor} !important;`;
    } else if (!pseudo && shouldClearButtonOrWidgetBgColor(targetEl, opts)) {
      fillLine = 'background-color: transparent !important;';
    }

    const svgHideChildrenRule = isSvg
      ? `\nhtml body ${attrChain} > * {\n  opacity: 0 !important;\n  visibility: hidden !important;\n}`
      : '';

    const hideInnerTextRule = opts.hideInnerText
      ? `\nhtml body ${attrChain},\nhtml body ${attrChain} * {\n  color: transparent !important;\n  -webkit-text-fill-color: transparent !important;\n  text-shadow: none !important;\n}\nhtml body ${attrChain} svg,\nhtml body ${attrChain} img,\nhtml body ${attrChain} i {\n  opacity: 0 !important;\n}`
      : '';

    let clearPseudoSkinRule = '';
    if (!pseudo && !isSvg && targetEl && isSubViewportBox(targetEl)) {
      const parentR = targetEl.getBoundingClientRect();
      for (const pName of ['::before', '::after']) {
        const pcs = getComputedStyle(targetEl, pName);
        if (!pcs || pcs.content === 'none' || pcs.display === 'none') continue;
        const pContent = pcs.content.replace(/['"]/g, '').trim();
        if (pContent.length > 0) continue;
        const pw = parseFloat(pcs.width) || 0;
        const ph = parseFloat(pcs.height) || 0;
        const coversBox =
          (pw >= parentR.width * 0.78 && ph >= parentR.height * 0.78) ||
          ((pcs.position === 'absolute' || pcs.position === 'fixed') &&
            pcs.left === '0px' &&
            pcs.right === '0px' &&
            pcs.top === '0px' &&
            pcs.bottom === '0px');
        if (
          coversBox &&
          (!isTransparentColor(pcs.backgroundColor) || hasCssGradient(pcs.backgroundImage)) &&
          !hasCssUrl(getRememberedBgUrl(targetEl, pName))
        ) {
          clearPseudoSkinRule += `\nhtml body ${attrChain}${pName} {\n  background: transparent !important;\n  background-image: none !important;\n}`;
        }
      }
    }

    return `${selectors} {
  ${pseudo ? 'content: "" !important;' : ''}
  background-image: ${vals.bgImage} !important;
  background-size: ${vals.bgSize} !important;
  background-position: ${vals.bgPos} !important;
  background-repeat: ${vals.bgRepeat} !important;
  background-attachment: ${vals.bgAttach} !important;
  mask-image: none !important;
  -webkit-mask-image: none !important;
  ${fillLine}
}${svgHideChildrenRule}${clearPseudoSkinRule}${hideInnerTextRule}`;
  }

  // 僅還原特定插槽在 DOM 上的修改，若該元素不再被任何其他插槽引用才恢復真正原始樣式
  function revertSlotDomEffects(slotState, revokeBlob = false) {
    const survivingSlotIds = new Set();
    slotState.cssRules = [];

    for (const el of slotState.inlineElements) {
      const rec = globalOriginalInlineMap.get(el);
      if (!rec) continue;
      rec.slots.delete(slotState.slotId);
      if (rec.slots.size === 0) {
        for (const prop of INLINE_BG_PROPS) {
          const item = rec.saved[prop];
          if (item?.value) el.style.setProperty(prop, item.value, item.priority);
          else el.style.removeProperty(prop);
        }
        globalOriginalInlineMap.delete(el);
      } else {
        for (const sid of rec.slots) survivingSlotIds.add(sid);
      }
    }
    slotState.inlineElements.clear();

    for (const el of slotState.hiddenElements) {
      const rec = globalOriginalHiddenMap.get(el);
      if (!rec) continue;
      rec.slots.delete(slotState.slotId);
      if (rec.slots.size === 0) {
        const saved = rec.saved;
        if (saved.opacityVal) el.style.setProperty('opacity', saved.opacityVal, saved.opacityPri);
        else el.style.removeProperty('opacity');
        if (saved.visVal) el.style.setProperty('visibility', saved.visVal, saved.visPri);
        else el.style.removeProperty('visibility');
        if (saved.displayVal) el.style.setProperty('display', saved.displayVal, saved.displayPri);
        else el.style.removeProperty('display');
        globalOriginalHiddenMap.delete(el);
      } else {
        for (const sid of rec.slots) survivingSlotIds.add(sid);
      }
    }
    slotState.hiddenElements.clear();

    for (const backdrop of slotState.backdrops) {
      backdrop.remove();
    }
    slotState.backdrops.clear();

    for (const img of slotState.imgElements) {
      const rec = globalOriginalImgMap.get(img);
      if (!rec) continue;
      rec.slots.delete(slotState.slotId);
      if (rec.slots.size === 0) {
        const backup = rec.backup;
        if (backup.hasSrc) img.setAttribute('src', backup.src ?? '');
        else img.removeAttribute('src');

        if (backup.hasSrcset) img.setAttribute('srcset', backup.srcset ?? '');
        else img.removeAttribute('srcset');

        if (backup.lazyAttrs) {
          for (const [attr, val] of Object.entries(backup.lazyAttrs)) {
            img.setAttribute(attr, val ?? '');
          }
        }

        if (backup.widthVal) img.style.setProperty('width', backup.widthVal, backup.widthPri);
        else img.style.removeProperty('width');

        if (backup.heightVal) img.style.setProperty('height', backup.heightVal, backup.heightPri);
        else img.style.removeProperty('height');

        if (backup.flexShrinkVal) img.style.setProperty('flex-shrink', backup.flexShrinkVal, backup.flexShrinkPri);
        else img.style.removeProperty('flex-shrink');

        if (backup.objectFit) img.style.setProperty('object-fit', backup.objectFit, backup.objectFitPri);
        else img.style.removeProperty('object-fit');

        if (backup.objectPosition) {
          img.style.setProperty('object-position', backup.objectPosition, backup.objectPositionPri);
        } else {
          img.style.removeProperty('object-position');
        }

        if (backup.bgColor) img.style.setProperty('background-color', backup.bgColor, backup.bgColorPri);
        else img.style.removeProperty('background-color');

        if (backup.filter) img.style.setProperty('filter', backup.filter, backup.filterPri);
        else img.style.removeProperty('filter');

        backup.pictureSources.forEach(({ el, hasSrcset, srcset }) => {
          if (hasSrcset) el.setAttribute('srcset', srcset ?? '');
          else el.removeAttribute('srcset');
        });
        globalOriginalImgMap.delete(img);
      } else {
        for (const sid of rec.slots) survivingSlotIds.add(sid);
      }
    }
    slotState.imgElements.clear();

    if (revokeBlob && slotState.blobUrl) {
      try {
        URL.revokeObjectURL(slotState.blobUrl);
      } catch {}
      slotState.blobUrl = '';
    }
    return survivingSlotIds;
  }

  async function restoreSingleSlot(slotId) {
    const st = slotStates.get(slotId);
    document.querySelectorAll(`[data-wp-picked-slot="${CSS.escape(String(slotId))}"]`).forEach((el) => {
      delete el.dataset.wpPickedSlot;
    });
    if (!st) return { ok: true, remainingSlots: slotStates.size };

    let survivors = new Set();
    isApplyingInternal = true;
    try {
      survivors = revertSlotDomEffects(st, true);
      slotStates.delete(slotId);
      rebuildCombinedStyleTag();
    } finally {
      isApplyingInternal = false;
    }

    if (!isComparingOriginal && survivors.size > 0) {
      for (const sid of survivors) {
        const surv = slotStates.get(sid);
        if (surv?.config) {
          await applyWallpaper({ ...surv.config, _skipSurvivorRefresh: true });
        }
      }
    }
    return { ok: true, remainingSlots: slotStates.size };
  }

  function restoreAllChanges(stopObserver = true) {
    isApplyingInternal = true;
    try {
      isComparingOriginal = false;
      if (stopObserver) {
        clearPendingRetryTimers();
        if (domObserver) {
          domObserver.disconnect();
          domObserver = null;
        }
        if (docImgLoadListener) {
          document.removeEventListener('load', docImgLoadListener, true);
          docImgLoadListener = null;
        }
      }
      for (const st of slotStates.values()) {
        revertSlotDomEffects(st, true);
      }
      slotStates.clear();

      const tag = document.getElementById(STYLE_TAG_ID);
      if (tag) tag.remove();

      document
        .querySelectorAll('[data-wp-target-id], [data-wp-orig-url], [data-wp-picked-slot]')
        .forEach((el) => {
          delete el.dataset.wpTargetId;
          delete el.dataset.wpOrigUrl;
          delete el.dataset.wpPickedSlot;
        });

      originalBgUrlMap = new WeakMap();
      globalOriginalInlineMap = new WeakMap();
      globalOriginalHiddenMap = new WeakMap();
      globalOriginalImgMap = new WeakMap();
    } finally {
      isApplyingInternal = false;
    }
    return { ok: true };
  }

  function getStatus() {
    const appliedIds = [];
    for (const [sid, st] of slotStates.entries()) {
      if ((st.appliedCount || 0) > 0) {
        appliedIds.push(sid);
      }
    }
    return {
      ok: true,
      activeSlotCount: appliedIds.length,
      configuredSlotCount: slotStates.size,
      activeSlotIds: appliedIds,
      isComparingOriginal,
      isSplitActive: isSplitCompareActive()
    };
  }

  // 按住對比原圖／快捷鍵切換對比（暫時撤銷所有插槽視覺並於放開時秒速套回）
  async function setCompareOriginal(showOriginal) {
    if (slotStates.size === 0) return { ok: false };
    isComparingOriginal = Boolean(showOriginal);
    isApplyingInternal = true;
    try {
      if (isComparingOriginal) {
        for (const st of slotStates.values()) {
          revertSlotDomEffects(st, false);
        }
        rebuildCombinedStyleTag();
      } else {
        const configs = Array.from(slotStates.values())
          .map((st) => st.config)
          .filter(Boolean);
        for (const cfg of configs) {
          await applyWallpaper(cfg);
        }
      }
    } finally {
      isApplyingInternal = false;
    }
    return { ok: true, comparing: isComparingOriginal };
  }

  async function toggleCompareShortcut() {
    if (slotStates.size === 0) {
      showToast('尚未套用任何新背景，請先替換背景後再使用對比快捷鍵', true);
      return;
    }
    const nextFlag = !isComparingOriginal;
    if (isSplitCompareActive()) {
      setCleanCaptureMode(nextFlag);
    }
    await setCompareOriginal(nextFlag);
    showToast(nextFlag ? '對比模式：目前顯示「原始背景」' : '已切回「替換後新背景」');
  }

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
          el.id === TOAST_ID ||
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

  function detectAppViewport() {
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    if (vw < 620) {
      return { vw, vh, appWidth: vw, h5Column: null };
    }

    const roots = [
      document.querySelector('uni-app'),
      document.querySelector('#app'),
      document.querySelector('#root'),
      document.querySelector('#__nuxt'),
      document.querySelector('.wrap'),
      document.querySelector('.app'),
      document.querySelector('main'),
      ...(document.body ? Array.from(document.body.children) : [])
    ].filter(Boolean);

    const seen = new Set();
    for (const candidate of roots) {
      let cur = candidate;
      for (let depth = 0; depth < 3 && cur; depth++) {
        if (seen.has(cur)) break;
        seen.add(cur);
        const t = cur.tagName;
        if (t === 'SCRIPT' || t === 'STYLE' || t === 'IFRAME') break;
        const r = cur.getBoundingClientRect();
        if (r.width >= 280 && r.width <= 600 && r.height >= vh * 0.65) {
          return { vw, vh, appWidth: r.width, h5Column: cur };
        }
        cur = cur.children?.length === 1 ? cur.children[0] : null;
      }
    }

    return { vw, vh, appWidth: vw, h5Column: null };
  }

  function isPurelyDecorativeLayer(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    const tag = el.tagName;
    if (tag === 'IMG' || tag === 'VIDEO' || tag === 'CANVAS' || tag === 'SVG') {
      return true;
    }
    if (el.querySelector('input, button, a, select, textarea, form, iframe, [role="button"]')) {
      return false;
    }
    return (el.innerText || '').trim().length === 0;
  }

  function hasInteractiveFormControls(el) {
    if (!el || !el.querySelector) return false;
    return Boolean(el.querySelector('input, textarea, select, form, button[type="submit"]'));
  }

  function getPseudoBoxDimensions(el, pseudo, parentRect, vw, vh) {
    const pcs = getComputedStyle(el, pseudo);
    if (!pcs || pcs.content === 'none' || pcs.display === 'none' || pcs.visibility === 'hidden') {
      return { top: parentRect.top, left: parentRect.left, width: 0, height: 0 };
    }
    let w = parseFloat(pcs.width) || 0;
    let h = parseFloat(pcs.height) || 0;
    if ((pcs.position === 'fixed' || pcs.position === 'absolute') && (!w || !h)) {
      if (!w && pcs.left === '0px' && pcs.right === '0px') w = vw;
      if (!h && pcs.top === '0px' && pcs.bottom === '0px') h = vh;
    }
    return {
      top: pcs.position === 'fixed' ? parseFloat(pcs.top) || 0 : parentRect.top,
      left: pcs.position === 'fixed' ? parseFloat(pcs.left) || 0 : parentRect.left,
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
    const { vw, vh, appWidth } = detectAppViewport();
    const minTargetW = Math.min(appWidth, vw) * 0.85;
    let chosen = document.body;
    let cursor = document.body;

    for (let depth = 0; depth < 8 && cursor; depth++) {
      const fullChildren = Array.from(cursor.children).filter((child) => {
        const t = child.tagName;
        if (t === 'SCRIPT' || t === 'STYLE' || t === 'HEADER' || t === 'NAV' || t === 'FOOTER' || t === 'IFRAME') {
          return false;
        }
        const wrapsContent =
          child.children.length > 0 ||
          Boolean(child.querySelector('input, button, a, form, p, span, img')) ||
          (child.innerText || '').trim().length > 0;
        if (!wrapsContent) return false;

        const cs = getComputedStyle(child);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        const r = child.getBoundingClientRect();
        return r.width >= minTargetW && r.height >= vh * 0.72;
      });

      if (!fullChildren.length) break;

      const paintedChild = fullChildren.find((c) => {
        const ccs = getComputedStyle(c);
        const cls = `${c.id || ''} ${typeof c.className === 'string' ? c.className : ''}`;
        return (
          (ccs.backgroundImage && ccs.backgroundImage !== 'none') ||
          !isTransparentColor(ccs.backgroundColor) ||
          STRONG_BG_HINT_RE.test(cls)
        );
      });

      if (paintedChild) {
        chosen = paintedChild;
        cursor = paintedChild;
        continue;
      }

      const chosenCs = getComputedStyle(chosen);
      const chosenHasPaint =
        chosen !== document.body &&
        ((chosenCs.backgroundImage && chosenCs.backgroundImage !== 'none') ||
          !isTransparentColor(chosenCs.backgroundColor) ||
          STRONG_BG_HINT_RE.test(`${chosen.id || ''} ${typeof chosen.className === 'string' ? chosen.className : ''}`));

      if (!chosenHasPaint && fullChildren.length === 1) {
        chosen = fullChildren[0];
        cursor = fullChildren[0];
        continue;
      }

      break;
    }
    return chosen;
  }

  function scoreBackgroundCandidate({
    el,
    pseudo,
    kind,
    box,
    urlHint,
    hasRealImage,
    hasGradient,
    cs,
    appWidth,
    vh
  }) {
    const effectiveArea = Math.max(1, appWidth * vh);
    const clampedW = Math.min(box.width, appWidth * 1.15);
    const clampedH = Math.min(box.height, vh * 1.15);
    const appCoverage = (clampedW * clampedH) / effectiveArea;

    const classAndId = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`;
    const borderRadius = parseFloat(cs.borderTopLeftRadius) || 0;
    const zIndex = parseInt(cs.zIndex, 10);
    const decorative = isPurelyDecorativeLayer(el);
    const hasForm = !decorative && hasInteractiveFormControls(el);
    const isFullAppWidth = box.width >= appWidth * 0.85;
    const isFullHeight = box.height >= vh * 0.76;
    const isFullPageContainer = box.top <= 28 && isFullAppWidth && isFullHeight;

    let score = appCoverage * 65;

    if (hasRealImage) score += 38;
    else if (hasGradient) score += 16;

    if (isFullPageContainer) {
      score += 56;
    } else if (box.top <= 48 && isFullAppWidth && box.height >= Math.max(220, vh * 0.3)) {
      score += 24;
    }

    if (decorative && (isFullPageContainer || box.height >= vh * 0.45)) {
      score += 32;
    }

    if (cs.position === 'fixed' || cs.position === 'absolute') {
      if (Number.isNaN(zIndex) || zIndex <= 1) score += 18;
    }

    if (kind === 'img' && (cs.objectFit === 'cover' || cs.objectFit === 'fill')) score += 15;
    if (kind === 'css' && (cs.backgroundSize === 'cover' || cs.backgroundSize.includes('100%'))) score += 15;
    if (kind === 'css' && cs.backgroundRepeat === 'repeat' && cs.backgroundSize === 'auto') score -= 30;

    if (STRONG_BG_HINT_RE.test(urlHint) || STRONG_BG_HINT_RE.test(classAndId)) {
      score += 48;
    } else if (SOFT_BG_HINT_RE.test(urlHint) || SOFT_BG_HINT_RE.test(classAndId)) {
      score += 18;
    }

    if (!isFullPageContainer) {
      if (borderRadius >= 8) score -= 60;
      if (box.top > vh * 0.22) score -= 42;
      if (hasForm) score -= 65;
      if (box.height < Math.max(220, vh * 0.3)) score -= 50;
    }

    return {
      kind,
      el,
      pseudo,
      box,
      borderRadius,
      decorative,
      isFullPageContainer,
      hasRealImage,
      appCoverage,
      score
    };
  }

  function isStrictlyOccludedBy(outer, inner, h5Column) {
    if (outer === inner || outer.el === inner.el) return false;
    if (!outer.el.contains(inner.el)) return false;
    if (inner.borderRadius >= 6) return false;
    if (inner.box.top > Math.max(16, outer.box.top + 10)) return false;
    if (inner.box.height < outer.box.height * 0.9) return false;

    if (inner.box.width >= outer.box.width * 0.94) return true;

    if (h5Column && (h5Column === inner.el || h5Column.contains(inner.el))) {
      const h5Rect = h5Column.getBoundingClientRect();
      if (outer.box.width > h5Rect.width * 1.2 && inner.box.width >= h5Rect.width * 0.9) {
        return true;
      }
    }

    return false;
  }

  async function findAutoTargets(candidateIndex = 0) {
    const { vw, vh, appWidth, h5Column } = detectAppViewport();
    if (window !== window.top && (vw < 300 || vh < 300)) {
      return { primary: [], decorativeOverlays: [], totalCandidates: 0, usedIndex: 0 };
    }

    const minW = Math.min(260, appWidth * 0.72);
    const minH = Math.max(200, vh * 0.26);
    const elements = await collectAllElementsNonBlocking();
    const scoredCandidates = [];

    for (const el of elements) {
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'HEAD' || tag === 'META' || tag === 'LINK') {
        continue;
      }

      const rect = el.getBoundingClientRect();
      const classAndId = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`;

      if (tag === 'IMG') {
        const origUrl = getRememberedImgUrl(el);
        if (isExcludedUiWidget(el, origUrl)) continue;
        if (rect.width >= minW && rect.height >= minH) {
          if (el.naturalWidth > 0 && el.naturalWidth < 160 && el.naturalHeight < 160) continue;
          const cs = getComputedStyle(el);
          if (cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.02) {
            const cand = scoreBackgroundCandidate({
              el,
              pseudo: null,
              kind: 'img',
              box: rect,
              urlHint: origUrl,
              hasRealImage: true,
              hasGradient: false,
              cs,
              appWidth,
              vh
            });
            if (cand.score >= 55) scoredCandidates.push(cand);
          }
        }
        continue;
      }

      if (tag === 'VIDEO' || tag === 'CANVAS') {
        if (isExcludedUiWidget(el)) continue;
        if (rect.width >= minW && rect.height >= minH) {
          const cs = getComputedStyle(el);
          if (cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.02) {
            const cand = scoreBackgroundCandidate({
              el,
              pseudo: null,
              kind: 'media',
              box: rect,
              urlHint: el.getAttribute('src') || el.getAttribute('poster') || '',
              hasRealImage: true,
              hasGradient: false,
              cs,
              appWidth,
              vh
            });
            cand.score += 15;
            if (cand.score >= 55) scoredCandidates.push(cand);
          }
        }
        continue;
      }

      for (const pseudo of [null, '::before', '::after']) {
        const origBg = getRememberedBgUrl(el, pseudo);
        if (isExcludedUiWidget(el, origBg)) continue;

        const box = pseudo ? getPseudoBoxDimensions(el, pseudo, rect, vw, vh) : rect;
        if (box.width < minW || box.height < minH) continue;

        const cs = getComputedStyle(el, pseudo);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.02) {
          continue;
        }

        const realImg = hasCssUrl(origBg);
        const gradImg = !realImg && hasCssGradient(origBg);
        const isFullPageRootBox =
          !pseudo && box.top <= 28 && box.width >= appWidth * 0.85 && box.height >= vh * 0.76;
        const hasPaintedFullBg =
          isFullPageRootBox &&
          (gradImg ||
            STRONG_BG_HINT_RE.test(classAndId) ||
            (el !== document.documentElement && el !== document.body && !isTransparentColor(cs.backgroundColor)));

        if (!realImg && !hasPaintedFullBg) continue;

        const cand = scoreBackgroundCandidate({
          el,
          pseudo,
          kind: 'css',
          box,
          urlHint: origBg,
          hasRealImage: realImg,
          hasGradient: gradImg,
          cs,
          appWidth,
          vh
        });

        if (cand.score >= 55) scoredCandidates.push(cand);
      }
    }

    if (scoredCandidates.length > 0) {
      const unoccluded = scoredCandidates.filter(
        (outer) => !scoredCandidates.some((inner) => isStrictlyOccludedBy(outer, inner, h5Column))
      );
      const occludedRest = scoredCandidates.filter((c) => !unoccluded.includes(c));

      unoccluded.sort((a, b) => b.score - a.score);
      occludedRest.sort((a, b) => b.score - a.score);

      const ordered = [...unoccluded, ...occludedRest];

      const fallbackRoot = findDeepestContentRoot();
      if (fallbackRoot && !ordered.some((c) => c.el === fallbackRoot && !c.pseudo)) {
        ordered.push({
          kind: 'css',
          el: fallbackRoot,
          pseudo: null,
          box: fallbackRoot.getBoundingClientRect(),
          appCoverage: 1,
          score: 40
        });
      }

      const capped = ordered.slice(0, 6);
      const usedIndex = ((candidateIndex % capped.length) + capped.length) % capped.length;
      const chosen = capped[usedIndex];

      const decorativeOverlays = [];
      if (usedIndex === 0) {
        for (const cand of scoredCandidates) {
          if (cand === chosen || (cand.el === chosen.el && cand.pseudo === chosen.pseudo)) continue;
          if (
            cand.appCoverage >= 0.55 &&
            !cand.pseudo &&
            cand.decorative &&
            !cand.el.contains(chosen.el) &&
            chosen.el.contains(cand.el)
          ) {
            decorativeOverlays.push(cand.el);
          }
        }
      }

      return {
        primary: [chosen],
        decorativeOverlays,
        totalCandidates: capped.length,
        usedIndex
      };
    }

    const fullScreenIframe = Array.from(document.querySelectorAll('iframe')).find((ifr) => {
      const r = ifr.getBoundingClientRect();
      return r.width >= vw * 0.85 && r.height >= vh * 0.8;
    });
    if (fullScreenIframe && window === window.top) {
      return { primary: [], decorativeOverlays: [], totalCandidates: 0, usedIndex: 0 };
    }

    const fallbackRoot = findDeepestContentRoot();
    return {
      primary: fallbackRoot ? [{ kind: 'css', el: fallbackRoot, pseudo: null }] : [],
      decorativeOverlays: [],
      totalCandidates: fallbackRoot ? 1 : 0,
      usedIndex: 0
    };
  }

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

  function getClassString(el) {
    if (!el) return '';
    if (typeof el.className === 'string') return el.className;
    return el.getAttribute?.('class') || '';
  }

  function getActualPseudoRect(el, pseudo, parentRect) {
    const pcs = getComputedStyle(el, pseudo);
    if (
      !pcs ||
      pcs.content === 'none' ||
      pcs.display === 'none' ||
      pcs.visibility === 'hidden' ||
      parseFloat(pcs.opacity) <= 0.01
    ) {
      return null;
    }
    let w = parseFloat(pcs.width);
    let h = parseFloat(pcs.height);
    const pos = pcs.position;
    const refRect =
      pos === 'fixed'
        ? {
            top: 0,
            left: 0,
            right: window.innerWidth,
            bottom: window.innerHeight,
            width: window.innerWidth,
            height: window.innerHeight
          }
        : parentRect;

    const leftVal = parseFloat(pcs.left);
    const rightVal = parseFloat(pcs.right);
    const topVal = parseFloat(pcs.top);
    const bottomVal = parseFloat(pcs.bottom);

    if (!(w > 0)) {
      if ((pos === 'absolute' || pos === 'fixed') && !Number.isNaN(leftVal) && !Number.isNaN(rightVal)) {
        w = Math.max(0, refRect.width - leftVal - rightVal);
      } else {
        w = parentRect.width;
      }
    }
    if (!(h > 0)) {
      if ((pos === 'absolute' || pos === 'fixed') && !Number.isNaN(topVal) && !Number.isNaN(bottomVal)) {
        h = Math.max(0, refRect.height - topVal - bottomVal);
      } else {
        h = parentRect.height;
      }
    }
    if (!(w >= 10 && h >= 10)) return null;

    let left = refRect.left;
    let top = refRect.top;
    if (pos === 'absolute' || pos === 'fixed') {
      if (!Number.isNaN(leftVal)) left = refRect.left + leftVal;
      else if (!Number.isNaN(rightVal)) left = refRect.right - rightVal - w;
      if (!Number.isNaN(topVal)) top = refRect.top + topVal;
      else if (!Number.isNaN(bottomVal)) top = refRect.bottom - bottomVal - h;
    }
    return { left, top, right: left + w, bottom: top + h, width: w, height: h };
  }

  function resolveElementToTargetList(el, isManualPick = false, explicitPseudo = null) {
    const targets = [];
    if (!el) return targets;

    if (explicitPseudo === '::before' || explicitPseudo === '::after') {
      targets.push({ kind: 'css', el, pseudo: explicitPseudo });
      return targets;
    }

    if (el instanceof SVGElement) {
      const rootSvg = el.closest('svg') || el;
      targets.push({ kind: 'svg', el: rootSvg, pseudo: null });
      return targets;
    }

    const tag = el.tagName?.toUpperCase?.() || '';
    if (tag === 'IMG' || (tag === 'INPUT' && /^image$/i.test(el.type || ''))) {
      targets.push({ kind: 'img', el, pseudo: null });
      return targets;
    }
    if (tag === 'PICTURE') {
      const innerImg = el.querySelector('img');
      if (innerImg) targets.push({ kind: 'img', el: innerImg, pseudo: null });
      return targets;
    }
    if (tag === 'SVG') {
      targets.push({ kind: 'svg', el, pseudo: null });
      return targets;
    }
    if (tag === 'VIDEO' || tag === 'CANVAS') {
      targets.push({ kind: 'media', el, pseudo: null });
      return targets;
    }

    const parentRect = el.getBoundingClientRect();
    const selfBg = getRememberedBgUrl(el, null);
    const beforeBg = getRememberedBgUrl(el, '::before');
    const afterBg = getRememberedBgUrl(el, '::after');
    const cs = getComputedStyle(el);
    const hasMaskUrl = hasCssUrl(cs.maskImage) || hasCssUrl(cs.webkitMaskImage);

    if (hasCssUrl(selfBg) || hasMaskUrl) {
      targets.push({ kind: 'css', el, pseudo: null });
      return targets;
    }
    if (hasCssUrl(beforeBg)) {
      const pRect = getActualPseudoRect(el, '::before', parentRect);
      if (!pRect || (pRect.width >= parentRect.width * 0.65 && pRect.height >= parentRect.height * 0.65)) {
        targets.push({ kind: 'css', el, pseudo: '::before' });
        return targets;
      }
    }
    if (hasCssUrl(afterBg)) {
      const pRect = getActualPseudoRect(el, '::after', parentRect);
      if (!pRect || (pRect.width >= parentRect.width * 0.65 && pRect.height >= parentRect.height * 0.65)) {
        targets.push({ kind: 'css', el, pseudo: '::after' });
        return targets;
      }
    }

    const childMediaList = el.querySelectorAll?.('img, svg, video, canvas') || [];
    for (const media of childMediaList) {
      if (!isManualPick && isExcludedUiWidget(media, media.getAttribute?.('src') || '')) continue;
      const mcs = getComputedStyle(media);
      if (mcs.display === 'none' || mcs.visibility === 'hidden' || parseFloat(mcs.opacity) <= 0.01) {
        continue;
      }
      const mr = media.getBoundingClientRect();
      const minW = isManualPick ? parentRect.width * 0.62 : parentRect.width * 0.75;
      const minH = isManualPick ? parentRect.height * 0.55 : Math.max(200, parentRect.height * 0.5);
      if (mr.width >= Math.max(12, minW) && mr.height >= Math.max(12, minH)) {
        const mTag = media.tagName?.toUpperCase?.() || '';
        const kind =
          mTag === 'IMG' ? 'img' : mTag === 'SVG' || media instanceof SVGElement ? 'svg' : 'media';
        targets.push({ kind, el: media, pseudo: null });
        return targets;
      }
    }

    targets.push({ kind: 'css', el, pseudo: null });
    return targets;
  }

  function isNodeSizeCompatible(node, refWidth = 0, refHeight = 0) {
    if (!node || node.nodeType !== 1) return false;
    const cs = getComputedStyle(node);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) {
      return false;
    }
    const r = node.getBoundingClientRect();
    const imgNode = node.tagName === 'IMG' ? node : node.querySelector?.('img');
    const pendingImg = Boolean(
      imgNode &&
        (!imgNode.complete ||
          imgNode.naturalHeight === 0 ||
          imgNode.getAttribute('src') === TRANSPARENT_1X1_GIF)
    );

    if (!pendingImg && (r.width < 10 || r.height < 10)) {
      return false;
    }

    if (refWidth > 0 && refHeight > 0) {
      if (r.width >= 10 && (r.width < refWidth * 0.55 || r.width > refWidth * 1.65)) {
        return false;
      }
      if (r.height >= 10 && (r.height < refHeight * 0.55 || r.height > refHeight * 1.65)) {
        return false;
      }
    }
    return true;
  }

  // 將舊設定或框架產生的動態隨機 ID（如 #swiper-wrapper-9a81f... / #el-id-...）及易位移的 :nth-child 自癒轉為穩定選擇器
  function buildCandidateSelectors(rawSelector) {
    if (!rawSelector || typeof rawSelector !== 'string') return [];
    const list = [rawSelector];

    let healed = rawSelector
      .replace(/([a-z0-9_-]*)#swiper-wrapper-[a-z0-9_-]+/gi, (_, tag) => `${tag || ''}.swiper-wrapper`)
      .replace(/([a-z0-9_-]*)#([a-zA-Z0-9_:-]+)/g, (full, tag, rawId) => {
        const unescapedId = rawId.replace(/\\/g, '');
        if (isStableDomId(unescapedId) && document.getElementById(unescapedId)) {
          return full;
        }
        return tag || '*';
      })
      .replace(/^\*\s*>\s*/, '');

    if (healed && !list.includes(healed)) {
      list.push(healed);
    }

    const noNthHealed = (healed || rawSelector).replace(/:nth-child\(\d+\)/g, '').trim();
    if (noNthHealed && !list.includes(noNthHealed)) {
      list.push(noNthHealed);
    }

    const parts = noNthHealed.split(/\s*>\s*/).filter((p) => p && p !== '*');
    if (parts.length >= 3) {
      const tail3 = parts.slice(-3).join(' > ');
      if (!list.includes(tail3)) list.push(tail3);
    }
    if (parts.length >= 2) {
      const tail2 = parts.slice(-2).join(' > ');
      if (!list.includes(tail2)) list.push(tail2);
    }
    return list;
  }

  function nodeMatchesDetectedAsset(node, targetFileName) {
    if (!node || !targetFileName) return false;
    if (node.tagName === 'IMG') {
      return extractUrlFilename(getRememberedImgUrl(node)).toLowerCase() === targetFileName;
    }
    const innerImg = node.querySelector?.('img');
    if (innerImg && extractUrlFilename(getRememberedImgUrl(innerImg)).toLowerCase() === targetFileName) {
      return true;
    }
    for (const p of [null, '::before', '::after']) {
      if (extractUrlFilename(getRememberedBgUrl(node, p)).toLowerCase() === targetFileName) {
        return true;
      }
    }
    return false;
  }

  function findSinglePickedElement(
    pickedSelector,
    slotId,
    refWidth = 0,
    refHeight = 0,
    detectedUrl = ''
  ) {
    const tagged = document.querySelector(`[data-wp-picked-slot="${CSS.escape(slotId)}"]`);
    if (tagged && isNodeSizeCompatible(tagged, refWidth, refHeight)) {
      return tagged;
    }

    const targetFileName = extractUrlFilename(detectedUrl).toLowerCase();
    const candidates = buildCandidateSelectors(pickedSelector);

    for (let i = 0; i < candidates.length; i++) {
      const sel = candidates[i];
      let matchedNodes = [];
      try {
        matchedNodes = Array.from(document.querySelectorAll(sel));
      } catch {
        continue;
      }
      if (!matchedNodes.length) continue;

      if (i === 0 && matchedNodes.length === 1 && isNodeSizeCompatible(matchedNodes[0], refWidth, refHeight)) {
        return matchedNodes[0];
      }

      const compatible = matchedNodes.filter((n) => isNodeSizeCompatible(n, refWidth, refHeight));
      if (!compatible.length) continue;
      if (compatible.length === 1) return compatible[0];

      if (targetFileName) {
        const byAsset = compatible.find((n) => nodeMatchesDetectedAsset(n, targetFileName));
        if (byAsset) return byAsset;
      }

      if (refWidth > 0 && refHeight > 0) {
        compatible.sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          const da = Math.abs(ra.width - refWidth) + Math.abs(ra.height - refHeight);
          const db = Math.abs(rb.width - refWidth) + Math.abs(rb.height - refHeight);
          return da - db;
        });
        return compatible[0];
      }
    }

    // 終極備援：透過點選時紀錄的原圖檔名與區塊尺寸跨 DOM 定位（即使框架重整後完全改變容器結構亦能精準命中）
    if (targetFileName && targetFileName.length >= 3) {
      const imgs = Array.from(document.querySelectorAll('img'));
      for (const img of imgs) {
        if (
          nodeMatchesDetectedAsset(img, targetFileName) &&
          isNodeSizeCompatible(img, refWidth, refHeight)
        ) {
          return img;
        }
      }
      const allNodes = document.querySelectorAll('*');
      for (let i = 0; i < allNodes.length; i++) {
        const el = allNodes[i];
        if (
          el.tagName !== 'IMG' &&
          nodeMatchesDetectedAsset(el, targetFileName) &&
          isNodeSizeCompatible(el, refWidth, refHeight)
        ) {
          return el;
        }
      }
    }

    return null;
  }

  function narrowSimilarGroupIfMultipleLists(nodes, targetFileName, expectedCount = 0) {
    if (nodes.length <= 1) return nodes;
    const groups = new Map();
    for (const n of nodes) {
      const listRoot =
        n.closest?.('.swiper-wrapper, ul, ol, tbody, [role="list"], [class*="list"], [class*="grid"]') ||
        n.parentElement?.parentElement ||
        document.body;
      if (!groups.has(listRoot)) groups.set(listRoot, []);
      groups.get(listRoot).push(n);
    }
    if (groups.size <= 1) return nodes;

    if (targetFileName) {
      for (const grp of groups.values()) {
        if (grp.some((n) => nodeMatchesDetectedAsset(n, targetFileName))) {
          return grp;
        }
      }
    }
    if (expectedCount > 1) {
      for (const grp of groups.values()) {
        if (grp.length === expectedCount) {
          return grp;
        }
      }
    }
    return nodes;
  }

  function findPickedTargets(
    pickedSelector,
    slotId,
    pickedPseudo = null,
    matchSimilar = false,
    similarSelector = '',
    refWidth = 0,
    refHeight = 0,
    detectedUrl = '',
    expectedSimilarCount = 0
  ) {
    const targetFileName = extractUrlFilename(detectedUrl).toLowerCase();

    if (matchSimilar) {
      const simCandidates = buildCandidateSelectors(similarSelector);
      for (let i = 0; i < simCandidates.length; i++) {
        const sel = simCandidates[i];
        try {
          let nodes = Array.from(document.querySelectorAll(sel)).filter((n) =>
            isNodeSizeCompatible(n, refWidth, refHeight)
          );
          if (i > 0 && nodes.length > 1) {
            nodes = narrowSimilarGroupIfMultipleLists(nodes, targetFileName, expectedSimilarCount);
          }
          const multi = [];
          for (const node of nodes) {
            if (multi.length >= 48) break;
            multi.push(...resolveElementToTargetList(node, true, pickedPseudo));
          }
          if (multi.length > 0) return multi;
        } catch {}
      }

      // 若原 similarSelector 因動態 ID 變更未命中，先定位錨點元素再即時重建同組相似清單
      const anchor = findSinglePickedElement(pickedSelector, slotId, refWidth, refHeight, detectedUrl);
      if (anchor) {
        const rebuilt = buildSimilarGroupSelector(anchor, refWidth, refHeight);
        if (rebuilt.similarSelector) {
          try {
            const nodes = Array.from(document.querySelectorAll(rebuilt.similarSelector)).filter((n) =>
              isNodeSizeCompatible(n, refWidth, refHeight)
            );
            const multi = [];
            for (const node of nodes.slice(0, 48)) {
              multi.push(...resolveElementToTargetList(node, true, pickedPseudo));
            }
            if (multi.length > 0) return multi;
          } catch {}
        }
        return resolveElementToTargetList(anchor, true, pickedPseudo);
      }
      return [];
    }

    const el = findSinglePickedElement(pickedSelector, slotId, refWidth, refHeight, detectedUrl);
    return resolveElementToTargetList(el, true, pickedPseudo);
  }

  function extractRawUrlFromCssOrSrc(rawStr) {
    if (!rawStr) return '';
    const trimmed = String(rawStr).trim();
    const urlMatch = trimmed.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
    const candidate = urlMatch ? urlMatch[1].trim() : trimmed;
    if (!candidate || candidate === 'none') return '';
    try {
      return new URL(candidate, location.href).href;
    } catch {
      return candidate;
    }
  }

  function inferSlotShortTitle(el, pseudo = null) {
    if (!el || el === document.body || el === document.documentElement || !isSubViewportBox(el)) {
      return '主背景';
    }
    const tag = el.tagName?.toUpperCase?.() || '';
    const clsAndId = `${el.id || ''} ${getClassString(el)} ${el.getAttribute?.('alt') || ''}`;
    if (/(logo|brand)/i.test(clsAndId)) return 'Logo';
    if (tag === 'BUTTON' || el.getAttribute?.('role') === 'button' || /(btn|button|submit)/i.test(clsAndId)) {
      return '按鈕';
    }
    if (/(banner|hero|poster|promo)/i.test(clsAndId)) return 'Banner';
    if (/(game|tile|slot|card)/i.test(clsAndId)) return '圖卡';
    if (/(icon|badge|ball|dice|avatar)/i.test(clsAndId) || tag === 'SVG' || el instanceof SVGElement) {
      return '圖示';
    }
    if (tag === 'IMG' || tag === 'PICTURE' || pseudo) return '圖片';
    return '區塊';
  }

  function buildSimilarGroupSelector(el, fallbackWidth = 0, fallbackHeight = 0) {
    if (!el || el.nodeType !== 1 || !isSubViewportBox(el)) {
      return { similarSelector: '', similarCount: 1 };
    }

    const r = el.getBoundingClientRect();
    const refW = r.width >= 12 ? r.width : fallbackWidth;
    const refH = r.height >= 12 ? r.height : fallbackHeight;
    if (refW < 12 || refH < 12) {
      return { similarSelector: '', similarCount: 1 };
    }

    const makeClassToken = (node) => {
      const tag = node.tagName.toLowerCase();
      const clsList = Array.from(node.classList || [])
        .filter(
          (c) =>
            c &&
            !c.startsWith('wp-') &&
            !/^(active|selected|current|hover|focus|is-|has-|swiper-slide-)/i.test(c) &&
            !/\d{4,}/.test(c)
        )
        .slice(0, 2);
      return clsList.length ? `${tag}${clsList.map((c) => `.${CSS.escape(c)}`).join('')}` : tag;
    };

    const childChain = [makeClassToken(el)];
    let anc = el.parentElement;
    let bestSel = '';
    let bestCount = 1;

    for (let step = 0; step < 6 && anc && anc !== document.documentElement; step++) {
      let ancToken = makeClassToken(anc);
      if (isStableDomId(anc.id) && step >= 1) {
        ancToken = `#${CSS.escape(anc.id)}`;
      }
      const candidateSel = [ancToken, ...childChain].join(' > ');
      try {
        const matches = Array.from(document.querySelectorAll(candidateSel)).filter((n) =>
          isNodeSizeCompatible(n, refW, refH)
        );
        if (matches.length > 1 && matches.length <= 48 && matches.includes(el)) {
          bestSel = candidateSel;
          bestCount = matches.length;
          // 若上層祖先標籤過於寬泛（如純 div 無 class），繼續往上一層確認是否有更精準的容器 class
          if (ancToken !== 'div' || step >= 2) {
            break;
          }
        }
      } catch {}

      childChain.unshift(ancToken);
      anc = anc.parentElement;
    }

    return { similarSelector: bestSel, similarCount: bestCount };
  }

  function describeElementShort(el, pseudo = null) {
    if (!el || !el.tagName) return '目標區塊';
    const tag = el.tagName.toLowerCase();
    const idStr = el.id ? `#${el.id}` : '';
    const cls = Array.from(el.classList || [])
      .filter((c) => c && !c.startsWith('wp-'))
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join('');
    return `${tag}${idStr}${cls}${pseudo || ''}`;
  }

  function flashReplacedBox(rect) {
    if (!rect || rect.width < 8 || rect.height < 8 || window !== window.top) return;
    const flash = document.createElement('div');
    flash.style.cssText = [
      'position: fixed !important',
      `top: ${rect.top}px !important`,
      `left: ${rect.left}px !important`,
      `width: ${rect.width}px !important`,
      `height: ${rect.height}px !important`,
      'border: 2.5px solid #3b82f6 !important',
      'background: rgba(59, 130, 246, 0.14) !important',
      'box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.8), 0 0 18px rgba(37, 99, 235, 0.45) !important',
      'border-radius: 6px !important',
      'pointer-events: none !important',
      'z-index: 2147483646 !important',
      'transition: opacity 0.35s ease !important',
      'opacity: 1 !important'
    ].join(';');
    (document.body || document.documentElement).appendChild(flash);
    setTimeout(() => {
      flash.style.setProperty('opacity', '0', 'important');
    }, 550);
    setTimeout(() => {
      flash.remove();
    }, 920);
  }

  function inferSmartFitForTarget(el, explicitPseudo = null) {
    if (!el || el === document.body || el === document.documentElement) {
      return { recommendedFit: null, recommendedPosY: 0, isSubElement: false };
    }
    const resolved = resolveElementToTargetList(el, true, explicitPseudo)[0];
    const targetEl = resolved?.el || el;
    const pseudo = resolved?.pseudo || explicitPseudo || null;
    const parentRect = targetEl.getBoundingClientRect();
    const pRect = pseudo ? getActualPseudoRect(targetEl, pseudo, parentRect) : null;
    const box = pRect || parentRect;
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const isSub = box.width < vw * 0.75 || box.height < vh * 0.65;
    if (!isSub) {
      return { recommendedFit: null, recommendedPosY: 0, isSubElement: false };
    }

    const cs = getComputedStyle(targetEl, pseudo);
    const tag = targetEl.tagName?.toUpperCase?.() || '';
    const srcHint =
      tag === 'IMG'
        ? getRememberedImgUrl(targetEl)
        : getRememberedBgUrl(targetEl, pseudo);
    const metaStr = `${el.id || ''} ${getClassString(el)} ${targetEl.id || ''} ${getClassString(targetEl)} ${targetEl.getAttribute?.('alt') || ''} ${extractUrlFilename(srcHint)}`;

    const isLogoOrIcon =
      tag === 'SVG' ||
      targetEl instanceof SVGElement ||
      cs.objectFit === 'contain' ||
      cs.backgroundSize === 'contain' ||
      /(^|[^a-z0-9])(logo|brand|icon|avatar|badge|qrcode|qr[-_]?code|vcode|captcha|ball|balls|dice)([^a-z0-9]|$)/i.test(
        metaStr
      );

    if (isLogoOrIcon) {
      return { recommendedFit: 'contain', recommendedPosY: 50, isSubElement: true };
    }
    return { recommendedFit: null, recommendedPosY: 50, isSubElement: true };
  }

  async function applyWallpaper(config) {
    const {
      slotId = 'slot-1',
      dataUrl,
      targetMode = 'auto',
      candidateIndex = 0,
      keyword = '',
      pickedSelector = '',
      pickedPseudo = null,
      matchSimilar = false,
      similarSelector = '',
      similarCount = 1,
      boxWidth = 0,
      boxHeight = 0,
      detectedUrl = '',
      fit = 'cover',
      position = '50% 0%',
      scalePercent = 100,
      hideInnerText = false,
      useFillColor = false,
      fillColor = '#141821',
      dimPercent = 0,
      fixedAttachment = false,
      keepObserving = false,
      imgWidth = 0,
      imgHeight = 0,
      directElement = null
    } = config || {};

    if (!dataUrl) {
      return { ok: false, count: 0, message: '缺少圖片資料' };
    }

    isComparingOriginal = false;
    isApplyingInternal = true;
    try {
      let slotState = slotStates.get(slotId);
      let prevSurvivors = new Set();
      if (!slotState) {
        slotState = createEmptySlotState(slotId);
        slotStates.set(slotId, slotState);
      } else {
        prevSurvivors = revertSlotDomEffects(slotState, false);
        rebuildCombinedStyleTag();
      }

      if (!config?._skipSurvivorRefresh && prevSurvivors.size > 0) {
        for (const sid of prevSurvivors) {
          if (sid === slotId) continue;
          const surv = slotStates.get(sid);
          if (surv?.config) {
            await applyWallpaper({ ...surv.config, _skipSurvivorRefresh: true });
          }
        }
      }

      let targets = [];
      let decorativeOverlays = [];
      let totalCandidates = 1;
      let usedCandidateIndex = 0;

      if (directElement && !matchSimilar) {
        targets = resolveElementToTargetList(directElement, true, pickedPseudo);
      } else if (targetMode === 'keyword' && keyword) {
        targets = await findKeywordTargets(keyword);
      } else if (targetMode === 'picked') {
        targets = findPickedTargets(
          pickedSelector,
          slotId,
          pickedPseudo,
          Boolean(matchSimilar),
          similarSelector,
          boxWidth,
          boxHeight,
          detectedUrl,
          Number(similarCount) || 1
        );
      } else {
        const autoRes = await findAutoTargets(candidateIndex);
        targets = autoRes.primary;
        decorativeOverlays = autoRes.decorativeOverlays || [];
        totalCandidates = autoRes.totalCandidates || targets.length;
        usedCandidateIndex = autoRes.usedIndex || 0;
      }

      const savedCfg = { ...config, candidateIndex: usedCandidateIndex };
      delete savedCfg.directElement;
      delete savedCfg._skipSurvivorRefresh;
      slotState.expectedCount =
        targetMode === 'picked' && matchSimilar ? Math.max(2, Number(similarCount) || 2) : 1;

      if (!targets.length) {
        slotState.appliedCount = 0;
        if (keepObserving) {
          // 保留尚未掛載的非同步區塊設定（如 Vue API 遊戲列表／輪播／延遲載入元件），待 DOM 出現時立即自動補套用
          slotState.config = savedCfg;
          setupDomObserver(true, true);
          schedulePendingSlotsRetry();
        } else {
          slotStates.delete(slotId);
        }
        return {
          ok: false,
          pending: Boolean(keepObserving),
          count: 0,
          message:
            targetMode === 'keyword'
              ? `找不到網址包含「${keyword}」的背景或圖片`
              : targetMode === 'picked'
                ? '找不到先前點選的目標元件，請重新點選一次'
                : '未在此框架偵測到主背景區塊'
        };
      }

      const bestUrl = await resolveBestImageUrl(dataUrl, slotState);
      slotState.resolvedUrl = bestUrl;

      const styleOpts = {
        fit,
        position,
        scalePercent: Number(scalePercent) || 100,
        hideInnerText: Boolean(hideInnerText),
        useFillColor,
        fillColor,
        dimPercent,
        fixedAttachment,
        imgWidth: Number(imgWidth) || 0,
        imgHeight: Number(imgHeight) || 0,
        boxWidth: Number(boxWidth) || 0,
        boxHeight: Number(boxHeight) || 0
      };

      const labels = [];
      let firstAppliedRect = null;

      await new Promise((resolve) => {
        requestAnimationFrame(() => {
          for (const item of targets) {
            const baseR = item.el?.getBoundingClientRect?.() || { width: 0, height: 0, top: 0, left: 0 };
            const r = item.pseudo ? getActualPseudoRect(item.el, item.pseudo, baseR) || baseR : baseR;
            if (!firstAppliedRect && r.width > 0 && r.height > 0) {
              firstAppliedRect = r;
            }
            const sizeInfo = r.width && r.height ? ` (${Math.round(r.width)}×${Math.round(r.height)})` : '';
            labels.push(`${describeElementShort(item.el, item.pseudo)}${sizeInfo}`);

            if (item.kind === 'img') {
              applyImgToSlot(slotState, item.el, bestUrl, styleOpts);
            } else if (item.kind === 'media') {
              applyMediaBackdropToSlot(slotState, item.el, bestUrl, styleOpts);
            } else if (item.kind === 'svg') {
              const uid = ensureTargetUid(item.el);
              applyInlineBgToSlot(slotState, item.el, bestUrl, styleOpts);
              slotState.cssRules.push(
                buildHighSpecificityCssRule(uid, null, bestUrl, styleOpts, item.el, true)
              );
            } else {
              const uid = ensureTargetUid(item.el);
              if (!item.pseudo) {
                applyInlineBgToSlot(slotState, item.el, bestUrl, styleOpts);
                // 純圖示小按鈕（無文字、<=180px）替換底圖時同步隱藏內部舊向量／字體圖示，避免舊圖示疊在新圖上方
                if (
                  r.width <= 180 &&
                  r.height <= 180 &&
                  (item.el.innerText || '').trim().length === 0
                ) {
                  item.el.querySelectorAll?.('svg, img, i').forEach((iconChild) => {
                    hideDecorativeInSlot(slotState, iconChild);
                  });
                }
              }
              slotState.cssRules.push(
                buildHighSpecificityCssRule(uid, item.pseudo, bestUrl, styleOpts, item.el, false)
              );
            }
          }

          for (const overlayEl of decorativeOverlays) {
            hideDecorativeInSlot(slotState, overlayEl);
          }

          rebuildCombinedStyleTag();
          resolve();
        });
      });

      slotState.appliedCount = targets.length;
      slotState.config = savedCfg;

      setupDomObserver(true, keepObserving);
      if (keepObserving && slotState.appliedCount < slotState.expectedCount) {
        schedulePendingSlotsRetry();
      }

      return {
        ok: true,
        count: targets.length,
        targetLabel: labels[0] || '',
        appliedRect: firstAppliedRect,
        totalCandidates,
        usedCandidateIndex,
        message: `已替換：${labels[0]}`
      };
    } finally {
      isApplyingInternal = false;
    }
  }

  const INLINE_TEXT_WRAPPER_TAGS = new Set([
    'SPAN',
    'STRONG',
    'EM',
    'B',
    'SMALL',
    'FONT',
    'LABEL',
    'ABBR',
    'CITE',
    'CODE',
    'SUB',
    'SUP',
    'MARK',
    'TIME',
    'U',
    'S'
  ]);

  function isDistinctSubBlockElement(el) {
    if (!el || el.nodeType !== 1 || el === document.documentElement || el === document.body) {
      return false;
    }
    if (el instanceof SVGElement) return true;
    const tag = el.tagName?.toUpperCase?.() || '';
    if (
      tag === 'IMG' ||
      tag === 'PICTURE' ||
      tag === 'SVG' ||
      tag === 'VIDEO' ||
      tag === 'CANVAS' ||
      tag === 'BUTTON' ||
      (tag === 'INPUT' && /^(image|button|submit|reset)$/i.test(el.type || ''))
    ) {
      return true;
    }

    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return false;

    const cs = getComputedStyle(el);
    const selfBg = getRememberedBgUrl(el, null) || cs.backgroundImage;
    const beforeBg = getRememberedBgUrl(el, '::before');
    const afterBg = getRememberedBgUrl(el, '::after');
    const hasMask = hasCssUrl(cs.maskImage) || hasCssUrl(cs.webkitMaskImage);

    if (hasCssUrl(selfBg) || hasMask) return true;
    if (hasCssUrl(beforeBg)) {
      const pr = getActualPseudoRect(el, '::before', r);
      if (!pr || (pr.width >= r.width * 0.65 && pr.height >= r.height * 0.65)) return true;
    }
    if (hasCssUrl(afterBg)) {
      const pr = getActualPseudoRect(el, '::after', r);
      if (!pr || (pr.width >= r.width * 0.65 && pr.height >= r.height * 0.65)) return true;
    }

    if (
      tag === 'A' ||
      el.getAttribute?.('role') === 'button' ||
      cs.cursor === 'pointer' ||
      hasCssGradient(selfBg) ||
      !isTransparentColor(cs.backgroundColor) ||
      (parseFloat(cs.borderTopWidth) > 0 && !isTransparentColor(cs.borderTopColor)) ||
      (parseFloat(cs.borderBottomWidth) > 0 && !isTransparentColor(cs.borderBottomColor)) ||
      (parseFloat(cs.borderLeftWidth) > 0 && !isTransparentColor(cs.borderLeftColor)) ||
      parseFloat(cs.borderTopLeftRadius) > 0 ||
      (cs.boxShadow && cs.boxShadow !== 'none') ||
      (cs.backdropFilter && cs.backdropFilter !== 'none') ||
      (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none')
    ) {
      return true;
    }

    // 檢查 ::before / ::after 是否繪製了 0.5px 細邊框或底色卡片（H5 / Vue 常見做法）
    for (const pName of ['::before', '::after']) {
      const pcs = getComputedStyle(el, pName);
      if (!pcs || pcs.content === 'none' || pcs.display === 'none') continue;
      if (
        !isTransparentColor(pcs.backgroundColor) ||
        hasCssGradient(pcs.backgroundImage) ||
        (parseFloat(pcs.borderTopWidth) > 0 && !isTransparentColor(pcs.borderTopColor))
      ) {
        return true;
      }
    }

    if (el.children?.length <= 6) {
      const innerMedia = el.querySelector?.('img, svg, video, canvas');
      if (innerMedia) {
        const mr = innerMedia.getBoundingClientRect();
        if (mr.width >= r.width * 0.62 && mr.height >= r.height * 0.55) {
          return true;
        }
      }
    }

    return false;
  }

  function findSmallerGraphicAtPoint(clientX, clientY, maxAreaLimit) {
    let best = null;
    const checkList = document.querySelectorAll('*');
    for (let i = 0; i < checkList.length; i++) {
      const node = checkList[i];
      if (
        node.id === OVERLAY_ID ||
        node.id === BANNER_ID ||
        node.id === STYLE_TAG_ID ||
        node.id === TOAST_ID ||
        node.dataset?.wpMediaBackdrop === 'true' ||
        node === document.documentElement
      ) {
        continue;
      }
      if (node instanceof SVGElement && node.tagName.toLowerCase() !== 'svg') continue;
      const cs = getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) {
        continue;
      }

      const r = node.getBoundingClientRect();
      const tag = node.tagName?.toUpperCase?.() || '';
      const selfBg = getRememberedBgUrl(node, null) || cs.backgroundImage;
      const hasMask = hasCssUrl(cs.maskImage) || hasCssUrl(cs.webkitMaskImage);
      const isSelfGraphic =
        tag === 'IMG' ||
        tag === 'SVG' ||
        tag === 'VIDEO' ||
        tag === 'CANVAS' ||
        (tag === 'INPUT' && /^image$/i.test(node.type || '')) ||
        hasCssUrl(selfBg) ||
        hasMask;

      if (
        isSelfGraphic &&
        r.width >= 12 &&
        r.height >= 12 &&
        clientX >= r.left &&
        clientX <= r.right &&
        clientY >= r.top &&
        clientY <= r.bottom
      ) {
        const area = r.width * r.height;
        if (area < maxAreaLimit && (!best || area < best.area)) {
          best = { el: node, pseudo: null, area };
        }
      }

      // 同步偵測超出父框或獨立定位的 ::before / ::after 裝飾小圖（例如卡片邊緣的骰子／徽章）
      for (const pName of ['::before', '::after']) {
        const pBg = getRememberedBgUrl(node, pName);
        if (!hasCssUrl(pBg)) continue;
        const pr = getActualPseudoRect(node, pName, r);
        if (
          pr &&
          pr.width >= 12 &&
          pr.height >= 12 &&
          clientX >= pr.left &&
          clientX <= pr.right &&
          clientY >= pr.top &&
          clientY <= pr.bottom
        ) {
          const pArea = pr.width * pr.height;
          if (pArea < maxAreaLimit && (!best || pArea < best.area)) {
            best = { el: node, pseudo: pName, area: pArea };
          }
        }
      }
    }
    return best;
  }

  function resolveSpecificRightClickTarget(menuInfo = {}) {
    const lastClick = window.__WP_LAST_RIGHT_CLICK__ || { x: 0, y: 0, target: null, ts: 0 };
    let x = lastClick.x;
    let y = lastClick.y;
    let rawTarget = lastClick.target?.isConnected ? lastClick.target : null;

    if (!rawTarget && (x > 0 || y > 0)) {
      rawTarget = document.elementFromPoint(x, y);
    }

    // 備援：若分頁剛完成擴充更新尚未觸發過前次監聽，透過右鍵選單網址或瀏覽器凍結的 :hover 鏈定位目標
    if (!rawTarget && menuInfo?.srcUrl) {
      const imgs = Array.from(document.querySelectorAll('img, video, input[type="image"]'));
      rawTarget =
        imgs.find(
          (n) => n.currentSrc === menuInfo.srcUrl || n.src === menuInfo.srcUrl || n.getAttribute('src') === menuInfo.srcUrl
        ) || null;
    }
    if (!rawTarget && menuInfo?.linkUrl) {
      const links = Array.from(document.querySelectorAll('a[href]'));
      rawTarget = links.find((a) => a.href === menuInfo.linkUrl) || null;
    }
    if (!rawTarget) {
      const hoveredChain = Array.from(document.querySelectorAll(':hover')).filter(
        (n) =>
          n !== document.documentElement &&
          n !== document.body &&
          n.id !== OVERLAY_ID &&
          n.id !== BANNER_ID &&
          n.id !== TOAST_ID
      );
      if (hoveredChain.length > 0) {
        rawTarget = hoveredChain[hoveredChain.length - 1];
      }
    }

    if (!rawTarget) {
      return null;
    }

    if (rawTarget instanceof SVGElement) {
      rawTarget = rawTarget.closest('svg') || rawTarget;
    }

    const rawRect = rawTarget.getBoundingClientRect();
    if (x === 0 && y === 0 && rawRect.width > 0 && rawRect.height > 0) {
      x = rawRect.left + rawRect.width / 2;
      y = rawRect.top + rawRect.height / 2;
    }

    // 1. 檢查滑鼠座標下是否有 pointer-events: none 的小型獨立圖片或 ::before/::after 裝飾物（如懸浮骰子／球體）
    const rawArea = Math.max(1, rawRect.width * rawRect.height);
    if (x > 0 || y > 0) {
      const smallerGraphic = findSmallerGraphicAtPoint(x, y, rawArea * 0.72);
      if (smallerGraphic) {
        return { el: smallerGraphic.el, pseudo: smallerGraphic.pseudo };
      }
    }

    // 2. 若滑鼠點擊處本身已是全頁背景區域，交由背景層定位
    if (!isSubViewportBox(rawTarget)) {
      const bgLayer = (x > 0 || y > 0 ? collectLayersAtPoint(x, y)[0] : null) || rawTarget;
      if (bgLayer && typeof bgLayer === 'object' && 'el' in bgLayer) {
        return bgLayer;
      }
      return { el: bgLayer, pseudo: null };
    }

    // 3. 滑鼠點擊在特定小區塊內：從點擊節點往上尋找最近的獨立視覺區塊，並嚴格禁止跳出至全螢幕主背景！
    let cur = rawTarget;
    let firstBlockFallback = null;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement) {
      if (!isSubViewportBox(cur)) {
        break;
      }
      const tag = cur.tagName?.toUpperCase?.() || '';
      const r = cur.getBoundingClientRect();
      if (!firstBlockFallback && !INLINE_TEXT_WRAPPER_TAGS.has(tag) && r.width >= 16 && r.height >= 14) {
        firstBlockFallback = cur;
      }

      if (isDistinctSubBlockElement(cur)) {
        return { el: cur, pseudo: null };
      }

      const parent = cur.parentElement;
      if (!parent || !isSubViewportBox(parent)) {
        return { el: firstBlockFallback || cur, pseudo: null };
      }
      cur = parent;
    }

    return { el: firstBlockFallback || rawTarget, pseudo: null };
  }

  // 右鍵選單「替換此特定圖片／區塊」與快捷鍵「切換下一張候選圖」
  async function replaceRightClickedElement(dataUrl, menuInfo = {}) {
    const picked = resolveSpecificRightClickTarget(menuInfo);
    if (!picked?.el) {
      showToast('請在想替換的區塊上再按一次右鍵即可精準鎖定', true);
      return { ok: false, message: '尚未捕獲右鍵座標' };
    }

    const chosen = picked.el;
    const pickedPseudo = picked.pseudo || null;
    const uid = ensureTargetUid(chosen);
    const pseudoSuffix = pickedPseudo ? `-${pickedPseudo.replace(/:/g, '')}` : '';

    // 若頁面尚未套用任何區塊，直接同步至區塊 1；若已有背景或其他區塊，自動建立獨立插槽互不覆蓋
    const maxSlots = Number(menuInfo?.maxSlots) || 8;
    const existingSlotIds = Array.isArray(menuInfo?.existingSlotIds) ? menuInfo.existingSlotIds : [];
    let slotId = `slot-ctx-${uid}${pseudoSuffix}`;
    let matchedExisting = false;

    if (slotStates.size === 0 && existingSlotIds.length <= 1) {
      slotId = existingSlotIds[0] || 'slot-1';
      matchedExisting = true;
    } else {
      for (const [existingId, st] of slotStates.entries()) {
        const existingEl = document.querySelector(`[data-wp-picked-slot="${CSS.escape(existingId)}"]`);
        if (existingEl === chosen && (st.config?.pickedPseudo || null) === pickedPseudo) {
          slotId = existingId;
          matchedExisting = true;
          break;
        }
      }
      if (!matchedExisting && existingSlotIds.includes(slotId)) {
        matchedExisting = true;
      }
    }

    // 若已達 8 個插槽上限，新增第 9 個前先在 DOM 還原被淘汰的最後一格，避免殘留無法控制的孤兒區塊
    let evictedSlotId = '';
    const knownSlotsSet = new Set([...existingSlotIds, ...slotStates.keys()]);
    if (!matchedExisting && !knownSlotsSet.has(slotId) && knownSlotsSet.size >= maxSlots) {
      evictedSlotId =
        menuInfo?.evictSlotId ||
        existingSlotIds[existingSlotIds.length - 1] ||
        Array.from(slotStates.keys()).pop() ||
        '';
      if (evictedSlotId) {
        await restoreSingleSlot(evictedSlotId);
      }
    }

    document.querySelectorAll(`[data-wp-picked-slot="${CSS.escape(slotId)}"]`).forEach((node) => {
      delete node.dataset.wpPickedSlot;
    });
    chosen.dataset.wpPickedSlot = slotId;

    const selector = buildUniqueSelector(chosen);
    const { similarSelector, similarCount } = buildSimilarGroupSelector(chosen);
    const baseR = chosen.getBoundingClientRect();
    const dispRect = pickedPseudo ? getActualPseudoRect(chosen, pickedPseudo, baseR) || baseR : baseR;
    const rawDetected =
      chosen.tagName === 'IMG' ? getRememberedImgUrl(chosen) : getRememberedBgUrl(chosen, pickedPseudo);
    const detectedUrl = extractRawUrlFromCssOrSrc(rawDetected);
    const shortTitle = inferSlotShortTitle(chosen, pickedPseudo);
    const { recommendedFit, recommendedPosY } = inferSmartFitForTarget(chosen, pickedPseudo);
    const chosenFit = recommendedFit || 'cover';

    const res = await applyWallpaper({
      slotId,
      dataUrl,
      imgWidth: Number(menuInfo?.imgWidth) || 0,
      imgHeight: Number(menuInfo?.imgHeight) || 0,
      targetMode: 'picked',
      pickedSelector: selector,
      pickedPseudo,
      similarSelector,
      similarCount,
      boxWidth: Math.round(dispRect.width),
      boxHeight: Math.round(dispRect.height),
      detectedUrl,
      directElement: chosen,
      fit: chosenFit,
      position: `50% ${recommendedPosY}%`,
      keepObserving: Boolean(menuInfo?.keepObserving)
    });

    if (res.ok) {
      if (res.appliedRect) {
        flashReplacedBox(res.appliedRect);
      }
      const countText = res.count > 1 ? `（共 ${res.count} 處）` : '';
      showToast(`已替換指定區塊：${res.targetLabel}${countText}`);
      return {
        ...res,
        slotId,
        evictedSlotId,
        shortTitle,
        pickedSelector: selector,
        pickedPseudo,
        similarSelector,
        similarCount,
        boxWidth: Math.round(dispRect.width),
        boxHeight: Math.round(dispRect.height),
        detectedUrl,
        pickedLabel: res.targetLabel,
        fit: chosenFit,
        posX: 50,
        posY: recommendedPosY
      };
    }

    showToast(res.message || '替換失敗', true);
    return res;
  }

  async function swapActiveSlotImage(dataUrl, name, targetSlotId = '', imgWidth = 0, imgHeight = 0) {
    const preferredState =
      (targetSlotId && slotStates.get(targetSlotId)) ||
      slotStates.get('slot-1') ||
      Array.from(slotStates.values())[0];

    if (preferredState?.config) {
      const res = await applyWallpaper({
        ...preferredState.config,
        dataUrl,
        imgWidth: Number(imgWidth) || preferredState.config.imgWidth || 0,
        imgHeight: Number(imgHeight) || preferredState.config.imgHeight || 0
      });
      if (res.ok) showToast(`已切換候選圖：${name}`);
      return res;
    }
    const res = await applyWallpaper({
      slotId: targetSlotId || 'slot-1',
      dataUrl,
      imgWidth: Number(imgWidth) || 0,
      imgHeight: Number(imgHeight) || 0,
      targetMode: 'auto'
    });
    if (res.ok) showToast(`已套用候選圖：${name}`);
    return res;
  }

  function isInternalExtensionNode(node) {
    if (!node || node.nodeType !== 1) return false;
    return (
      node.id === OVERLAY_ID ||
      node.id === BANNER_ID ||
      node.id === STYLE_TAG_ID ||
      node.id === TOAST_ID ||
      node.id === HOVER_BOX_CONTAINER_ID ||
      node.id === SPLIT_ROOT_ID ||
      node.dataset?.wpMediaBackdrop === 'true'
    );
  }

  function slotNeedsDynamicRefresh(st) {
    if (!st?.config) return false;
    if ((st.appliedCount || 0) === 0 || (st.appliedCount || 0) < (st.expectedCount || 1)) {
      return true;
    }
    for (const img of st.imgElements) {
      if (!img.isConnected) return true;
    }
    for (const el of st.inlineElements) {
      if (!el.isConnected) return true;
    }
    return false;
  }

  async function runDynamicSlotsRefresh(forceAll = false) {
    if (isApplyingInternal || isComparingOriginal || slotStates.size === 0) return;
    const states = Array.from(slotStates.values()).filter((st) => st.config);
    let anyAppliedNow = false;

    for (const st of states) {
      if (!forceAll && !slotNeedsDynamicRefresh(st)) continue;
      const prevCount = st.appliedCount || 0;
      const res = await applyWallpaper(st.config);
      if (res?.ok && (st.appliedCount || 0) > prevCount) {
        anyAppliedNow = true;
      }
    }

    if (anyAppliedNow && window === window.top) {
      try {
        await chrome.runtime.sendMessage({
          type: 'PAGE_SLOTS_APPLIED',
          ...getStatus()
        });
      } catch {}
    }
  }

  function schedulePendingSlotsRetry() {
    clearPendingRetryTimers();
    const delays = [260, 750, 1600, 3200, 5500];
    for (const ms of delays) {
      const timer = setTimeout(async () => {
        const anyNeedy = Array.from(slotStates.values()).some((st) => slotNeedsDynamicRefresh(st));
        if (!anyNeedy) {
          clearPendingRetryTimers();
          return;
        }
        await runDynamicSlotsRefresh(false);
      }, ms);
      pendingRetryTimers.push(timer);
    }
  }

  function setupDomObserver(guardAttributes, guardNavigation) {
    const anySlotWantsNav =
      Boolean(guardNavigation) ||
      Array.from(slotStates.values()).some((st) => Boolean(st.config?.keepObserving));

    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    if (docImgLoadListener) {
      document.removeEventListener('load', docImgLoadListener, true);
      docImgLoadListener = null;
    }
    if (!guardAttributes && !anySlotWantsNav) return;

    let debounceTimer = null;
    let forceAllOnNextTick = false;

    const triggerDebounced = (forceAll = false) => {
      if (forceAll) forceAllOnNextTick = true;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(async () => {
        const runAll = forceAllOnNextTick;
        forceAllOnNextTick = false;
        await runDynamicSlotsRefresh(runAll);
      }, 130);
    };

    domObserver = new MutationObserver((mutations) => {
      if (isApplyingInternal || isComparingOriginal || slotStates.size === 0) return;

      let shouldTrigger = false;
      let forceAll = false;
      const hasNeedySlot = Array.from(slotStates.values()).some((st) => slotNeedsDynamicRefresh(st));

      for (const m of mutations) {
        if (m.type === 'attributes') {
          const t = m.target;
          if (!t || t.nodeType !== 1 || isInternalExtensionNode(t)) continue;
          const trackedImg = Array.from(slotStates.values()).some((st) => st.imgElements.has(t));
          if (t.dataset?.wpTargetId || trackedImg) {
            shouldTrigger = true;
            forceAll = true;
            break;
          }
          if (hasNeedySlot && (t.tagName === 'IMG' || m.attributeName === 'class' || m.attributeName === 'style')) {
            shouldTrigger = true;
          }
        } else if (anySlotWantsNav && m.type === 'childList') {
          let hasRealDomChange = false;
          for (const n of m.addedNodes) {
            if (n.nodeType === 1 && !isInternalExtensionNode(n)) {
              hasRealDomChange = true;
              break;
            }
          }
          if (!hasRealDomChange) {
            for (const n of m.removedNodes) {
              if (n.nodeType === 1 && !isInternalExtensionNode(n)) {
                hasRealDomChange = true;
                break;
              }
            }
          }
          if (!hasRealDomChange) continue;

          if (hasNeedySlot) {
            shouldTrigger = true;
            break;
          }

          // 若同組相似區塊（如輪播或無限列表）動態新增了更多同類卡片，自動同步補換新卡片
          for (const st of slotStates.values()) {
            if (st.config?.matchSimilar && st.config?.similarSelector) {
              shouldTrigger = true;
              forceAll = true;
              break;
            }
          }
        }
      }

      if (shouldTrigger) {
        triggerDebounced(forceAll);
      }
    });

    domObserver.observe(document.documentElement, {
      childList: anySlotWantsNav,
      subtree: true,
      attributes: Boolean(guardAttributes),
      attributeFilter: ['src', 'srcset', 'data-src', 'style', 'class']
    });

    if (anySlotWantsNav) {
      docImgLoadListener = (e) => {
        if (isApplyingInternal || isComparingOriginal) return;
        if (e.target?.tagName === 'IMG') {
          const hasNeedy = Array.from(slotStates.values()).some((st) => slotNeedsDynamicRefresh(st));
          if (hasNeedy) {
            triggerDebounced(false);
          }
        }
      };
      document.addEventListener('load', docImgLoadListener, true);
    }
  }

  // --- 自由點選任意元件與圖層切換工具（支援任意小圖、Logo、遊戲圖卡、按鈕、細框膠囊、偽元素與大背景） ---

  function buildUniqueSelector(el) {
    if (!el || el.nodeType !== 1) return 'body';
    if (el === document.body) return 'body';
    if (isStableDomId(el.id)) {
      const idSel = `#${CSS.escape(el.id)}`;
      try {
        if (document.querySelectorAll(idSel).length === 1) return idSel;
      } catch {}
    }

    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement && depth < 14) {
      let part = cur.tagName.toLowerCase();
      if (isStableDomId(cur.id)) {
        const idSel = `#${CSS.escape(cur.id)}`;
        try {
          if (document.querySelectorAll(idSel).length === 1) {
            parts.unshift(idSel);
            break;
          }
        } catch {}
      }
      const clsList = Array.from(cur.classList || [])
        .filter(
          (c) =>
            c &&
            !c.startsWith('wp-') &&
            !/^(active|selected|current|hover|focus|is-|has-|swiper-slide-)/i.test(c)
        )
        .slice(0, 2);
      if (clsList.length) {
        part += clsList.map((c) => `.${CSS.escape(c)}`).join('');
      }
      const parent = cur.parentElement;
      if (parent && parent.children.length > 1) {
        const idx = Array.from(parent.children).indexOf(cur) + 1;
        if (idx > 0) {
          part += `:nth-child(${idx})`;
        }
      }
      parts.unshift(part);

      if (parts.length >= 2) {
        const candidateSel = parts.join(' > ');
        try {
          if (document.querySelectorAll(candidateSel).length === 1) {
            return candidateSel;
          }
        } catch {}
      }

      cur = parent;
      depth++;
    }
    return parts.join(' > ') || 'body';
  }

  const NON_VISUAL_PICKER_TAGS = new Set([
    'HEAD',
    'SCRIPT',
    'STYLE',
    'META',
    'LINK',
    'NOSCRIPT',
    'BR',
    'HR',
    'TITLE',
    'TEMPLATE',
    'SOURCE',
    'TRACK'
  ]);

  const PICKER_BOX_HINT_RE =
    /(logo|brand|card|game|item|tile|slot|banner|poster|promo|hero|cover|btn|button|badge|avatar|icon|ball|dice|qrcode|captcha|vcode|kefu|service|download|client|box|panel|pill|chip|tag)/i;

  function collectPaintOrderMap(clientX, clientY) {
    const rankMap = new Map();
    let rank = 0;
    const visitRoot = (root) => {
      if (!root?.elementsFromPoint) return;
      let hitList = [];
      try {
        hitList = root.elementsFromPoint(clientX, clientY) || [];
      } catch {}
      for (const rawNode of hitList) {
        const node = rawNode instanceof SVGElement ? rawNode.closest('svg') || rawNode : rawNode;
        if (node && !rankMap.has(node)) {
          rankMap.set(node, rank++);
        }
        if (rawNode?.shadowRoot) {
          visitRoot(rawNode.shadowRoot);
        }
      }
    };
    visitRoot(document);
    return rankMap;
  }

  function classifyPickerCandidate(node, rect, paintRank) {
    const tag = node.tagName?.toUpperCase?.() || '';
    if (NON_VISUAL_PICKER_TAGS.has(tag)) return null;

    if (tag === 'TEXTAREA' || tag === 'SELECT') return null;
    if (tag === 'INPUT' && !/^(image|button|submit|reset)$/i.test(node.type || '')) {
      const inputBg = getRememberedBgUrl(node, null) || getComputedStyle(node).backgroundImage;
      if (!hasCssUrl(inputBg)) return null;
    }

    const cs = getComputedStyle(node);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) {
      return null;
    }

    const selfBg = getRememberedBgUrl(node, null) || cs.backgroundImage;
    const beforeBg = getRememberedBgUrl(node, '::before');
    const afterBg = getRememberedBgUrl(node, '::after');
    const hasMask = hasCssUrl(cs.maskImage) || hasCssUrl(cs.webkitMaskImage);

    const isMediaGraphic =
      tag === 'IMG' ||
      tag === 'PICTURE' ||
      tag === 'SVG' ||
      node instanceof SVGElement ||
      tag === 'VIDEO' ||
      tag === 'CANVAS' ||
      (tag === 'INPUT' && /^image$/i.test(node.type || ''));

    let hasLargePseudoUrl = false;
    if (hasCssUrl(beforeBg)) {
      const pr = getActualPseudoRect(node, '::before', rect);
      if (!pr || (pr.width >= rect.width * 0.65 && pr.height >= rect.height * 0.65)) {
        hasLargePseudoUrl = true;
      }
    }
    if (hasCssUrl(afterBg)) {
      const pr = getActualPseudoRect(node, '::after', rect);
      if (!pr || (pr.width >= rect.width * 0.65 && pr.height >= rect.height * 0.65)) {
        hasLargePseudoUrl = true;
      }
    }

    const hasCssGraphic = hasCssUrl(selfBg) || hasLargePseudoUrl || hasMask;
    const isDirectGraphic = isMediaGraphic || hasCssGraphic;

    const clsAndId = `${node.id || ''} ${getClassString(node)}`;
    const isInteractiveBtn =
      tag === 'BUTTON' ||
      tag === 'A' ||
      node.getAttribute?.('role') === 'button' ||
      cs.cursor === 'pointer' ||
      (tag === 'INPUT' && /^(button|submit|reset)$/i.test(node.type || ''));

    const hasGradientPaint =
      hasCssGradient(selfBg) || hasCssGradient(beforeBg) || hasCssGradient(afterBg);
    const hasSolidBg =
      node !== document.documentElement && !isTransparentColor(cs.backgroundColor);
    const hasVisibleBorder =
      (parseFloat(cs.borderTopWidth) > 0 && !isTransparentColor(cs.borderTopColor)) ||
      (parseFloat(cs.borderBottomWidth) > 0 && !isTransparentColor(cs.borderBottomColor)) ||
      (parseFloat(cs.borderLeftWidth) > 0 && !isTransparentColor(cs.borderLeftColor));
    const hasRoundedBox = parseFloat(cs.borderTopLeftRadius) > 0;
    const hasShadowOrBlur =
      Boolean(cs.boxShadow && cs.boxShadow !== 'none') ||
      Boolean(cs.backdropFilter && cs.backdropFilter !== 'none') ||
      Boolean(cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none');
    const hasSemanticClass =
      STRONG_BG_HINT_RE.test(clsAndId) || PICKER_BOX_HINT_RE.test(clsAndId);

    let wrapsDominantMedia = false;
    if (!isDirectGraphic && node.children?.length <= 6) {
      const innerMedia = node.querySelector?.('img, svg, video, canvas');
      if (innerMedia) {
        const mr = innerMedia.getBoundingClientRect();
        if (mr.width >= rect.width * 0.62 && mr.height >= rect.height * 0.55) {
          wrapsDominantMedia = true;
        }
      }
    }

    const isStyledUiBox =
      !isDirectGraphic &&
      (isInteractiveBtn ||
        hasGradientPaint ||
        hasSolidBg ||
        hasVisibleBorder ||
        hasRoundedBox ||
        hasShadowOrBlur ||
        wrapsDominantMedia ||
        (hasSemanticClass && rect.width >= 20 && rect.height >= 16));

    if (!isDirectGraphic && !isStyledUiBox) {
      return null;
    }

    return {
      el: node,
      pseudo: null,
      rect,
      w: rect.width,
      h: rect.height,
      area: rect.width * rect.height,
      isDirectGraphic,
      isMediaGraphic,
      paintRank
    };
  }

  // 60fps 幾何與樣式快取：進入點選模式時建立一次索引，滑鼠移動時只做純數值矩形比對（捲動／縮放時自動更新）
  function buildPickerGeometryCache() {
    const entries = [];
    const seen = new Set();

    const registerNode = (rawNode) => {
      if (!rawNode || rawNode.nodeType !== 1) return;
      const node = rawNode instanceof SVGElement ? rawNode.closest('svg') || rawNode : rawNode;
      if (!node || seen.has(node)) return;
      seen.add(node);

      if (
        node.id === OVERLAY_ID ||
        node.id === BANNER_ID ||
        node.id === STYLE_TAG_ID ||
        node.id === TOAST_ID ||
        node.id === HOVER_BOX_CONTAINER_ID ||
        node.id === SPLIT_ROOT_ID ||
        node.dataset?.wpMediaBackdrop === 'true' ||
        node === document.documentElement
      ) {
        return;
      }

      const r = node.getBoundingClientRect();

      for (const pName of ['::before', '::after']) {
        const pBg = getRememberedBgUrl(node, pName);
        if (!hasCssUrl(pBg)) continue;
        const pr = getActualPseudoRect(node, pName, r);
        if (
          pr &&
          pr.width >= 12 &&
          pr.height >= 12 &&
          (pr.width < r.width * 0.65 || pr.height < r.height * 0.65)
        ) {
          entries.push({
            el: node,
            pseudo: pName,
            rect: pr,
            w: pr.width,
            h: pr.height,
            area: pr.width * pr.height,
            isDirectGraphic: true,
            isMediaGraphic: false
          });
        }
      }

      if (r.width < 12 || r.height < 12) return;
      const classified = classifyPickerCandidate(node, r, 9999);
      if (classified) {
        entries.push(classified);
      }
    };

    const walkDom = (root) => {
      const list = root.querySelectorAll ? root.querySelectorAll('*') : [];
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        registerNode(el);
        if (el.shadowRoot) {
          walkDom(el.shadowRoot);
        }
      }
    };
    walkDom(document);

    const fallbackRoot = findDeepestContentRoot() || document.body;
    return { entries, fallbackRoot };
  }

  function queryLayerItemsFromCache(cache, clientX, clientY) {
    const paintRankMap = collectPaintOrderMap(clientX, clientY);
    const hits = [];

    for (let i = 0; i < cache.entries.length; i++) {
      const item = cache.entries[i];
      const r = item.rect;
      if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) {
        continue;
      }
      hits.push({
        ...item,
        paintRank: paintRankMap.has(item.el) ? paintRankMap.get(item.el) : 9999
      });
    }

    hits.sort((a, b) => {
      const areaRatio = Math.max(a.area, b.area) / Math.max(1, Math.min(a.area, b.area));
      if (areaRatio <= 1.35) {
        if (a.isDirectGraphic !== b.isDirectGraphic) {
          return a.isDirectGraphic ? -1 : 1;
        }
        if (a.isMediaGraphic !== b.isMediaGraphic) {
          return a.isMediaGraphic ? -1 : 1;
        }
        if (a.el !== b.el) {
          if (a.el.contains(b.el)) return 1;
          if (b.el.contains(a.el)) return -1;
        }
        return a.paintRank - b.paintRank;
      }
      return a.area - b.area;
    });

    const fb = cache.fallbackRoot;
    if (fb && !hits.some((c) => c.el === fb && !c.pseudo)) {
      const fr = fb.getBoundingClientRect();
      hits.push({
        el: fb,
        pseudo: null,
        rect: fr,
        w: fr.width,
        h: fr.height,
        area: fr.width * fr.height,
        isDirectGraphic: false,
        isMediaGraphic: false,
        paintRank: 10000
      });
    }
    return hits;
  }

  function collectLayerItemsAtPoint(clientX, clientY) {
    const oneShotCache = buildPickerGeometryCache();
    return queryLayerItemsFromCache(oneShotCache, clientX, clientY);
  }

  function collectLayersAtPoint(clientX, clientY) {
    return collectLayerItemsAtPoint(clientX, clientY).map((c) => c.el);
  }

  function describeElementWithSize(el, pseudo = null, customRect = null) {
    const r = customRect || el.getBoundingClientRect();
    return `${describeElementShort(el, pseudo)} (${Math.round(r.width)}×${Math.round(r.height)})`;
  }

  // --- 插槽懸浮網頁高亮反查（滑鼠移過面板插槽標籤時，網頁對應區塊同步亮起藍框） ---
  let hoverHighlightTimer = null;

  function clearSlotHighlight() {
    clearTimeout(hoverHighlightTimer);
    const existing = document.getElementById(HOVER_BOX_CONTAINER_ID);
    if (existing) existing.remove();
  }

  async function highlightSlotTarget(slotConfig) {
    clearSlotHighlight();
    if (!slotConfig) return { ok: false };

    let targets = [];
    if (slotConfig.targetMode === 'keyword' && slotConfig.keyword) {
      targets = await findKeywordTargets(slotConfig.keyword);
    } else if (slotConfig.targetMode === 'picked') {
      targets = findPickedTargets(
        slotConfig.pickedSelector,
        slotConfig.slotId || 'slot-1',
        slotConfig.pickedPseudo || null,
        Boolean(slotConfig.matchSimilar),
        slotConfig.similarSelector || '',
        slotConfig.boxWidth || 0,
        slotConfig.boxHeight || 0,
        slotConfig.detectedUrl || '',
        Number(slotConfig.similarCount) || 1
      );
    } else {
      const autoRes = await findAutoTargets(slotConfig.candidateIndex || 0);
      targets = autoRes.primary || [];
    }

    if (!targets.length) return { ok: false };

    const container = document.createElement('div');
    container.id = HOVER_BOX_CONTAINER_ID;
    container.style.cssText =
      'position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483645!important;';

    for (const item of targets.slice(0, 24)) {
      if (!item?.el) continue;
      const baseR = item.el.getBoundingClientRect();
      const r = item.pseudo ? getActualPseudoRect(item.el, item.pseudo, baseR) || baseR : baseR;
      if (r.width < 6 || r.height < 6) continue;
      const box = document.createElement('div');
      box.style.cssText = [
        'position: fixed !important',
        `top: ${r.top}px !important`,
        `left: ${r.left}px !important`,
        `width: ${r.width}px !important`,
        `height: ${r.height}px !important`,
        'border: 2.5px solid #2563eb !important',
        'background: rgba(37, 99, 235, 0.14) !important',
        'box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.85) !important',
        'border-radius: 5px !important',
        'pointer-events: none !important'
      ].join(';');
      container.appendChild(box);
    }

    (document.body || document.documentElement).appendChild(container);
    hoverHighlightTimer = setTimeout(clearSlotHighlight, 4500);
    return { ok: true, count: targets.length };
  }

  // --- 同源／防盜鏈原圖擷取（支援右鍵收錄圖片與「下載／擷取此區塊原圖」） ---
  function blobToDataUrlInPage(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('讀取圖片 Blob 失敗'));
      reader.readAsDataURL(blob);
    });
  }

  async function captureImageUrlAsDataUrl(rawUrl) {
    const absUrl = extractRawUrlFromCssOrSrc(rawUrl);
    if (!absUrl) return { ok: false, message: '無有效圖片網址' };
    if (absUrl.startsWith('data:')) {
      return { ok: true, dataUrl: absUrl, fileName: '內嵌圖片.png', rawUrl: absUrl };
    }

    const cleanName = absUrl.split('?')[0].split('#')[0].split('/').pop() || '網頁原圖.png';

    // 1. 優先嘗試網頁同源攜帶 Cookie / Referer 抓取原始檔案位元組
    try {
      const resp = await fetch(absUrl, { credentials: 'include' });
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob.size > 0) {
          const dataUrl = await blobToDataUrlInPage(blob);
          return { ok: true, dataUrl, fileName: cleanName, size: blob.size, rawUrl: absUrl };
        }
      }
    } catch {}

    // 2. 備援：若網頁已載入該 <img> 節點，透過 Canvas 繪出像素
    try {
      const matchingImg = Array.from(document.querySelectorAll('img')).find(
        (i) =>
          (i.dataset.wpOrigUrl && extractRawUrlFromCssOrSrc(i.dataset.wpOrigUrl) === absUrl) ||
          i.currentSrc === absUrl ||
          i.src === absUrl
      );
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = matchingImg?.dataset?.wpOrigUrl || absUrl;
      });
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        const pngFileName = /\.png$/i.test(cleanName)
          ? cleanName
          : `${cleanName.replace(/\.(webp|jpe?g|avif|gif|bmp|svg|ico)$/i, '') || '網頁原圖'}.png`;
        return {
          ok: true,
          dataUrl,
          fileName: pngFileName,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          rawUrl: absUrl
        };
      }
    } catch {}

    return { ok: false, rawUrl: absUrl, fileName: cleanName, message: '跨網域圖片受網站安全限制，改由背景抓取' };
  }

  async function extractTargetOriginalAsset(slotConfig) {
    let targets = [];
    if (slotConfig?.targetMode === 'picked') {
      targets = findPickedTargets(
        slotConfig.pickedSelector,
        slotConfig.slotId || 'slot-1',
        slotConfig.pickedPseudo || null,
        false,
        '',
        slotConfig.boxWidth || 0,
        slotConfig.boxHeight || 0,
        slotConfig.detectedUrl || '',
        1
      );
    } else if (slotConfig?.targetMode === 'keyword' && slotConfig.keyword) {
      targets = await findKeywordTargets(slotConfig.keyword);
    } else {
      const autoRes = await findAutoTargets(slotConfig?.candidateIndex || 0);
      targets = autoRes.primary || [];
    }

    const first = targets[0];
    if (!first?.el) {
      return { ok: false, message: '找不到目標區塊' };
    }

    const baseR = first.el.getBoundingClientRect();
    const r = first.pseudo ? getActualPseudoRect(first.el, first.pseudo, baseR) || baseR : baseR;
    let rawUrl = '';
    if (first.kind === 'img') {
      rawUrl = getRememberedImgUrl(first.el);
    } else {
      rawUrl = getRememberedBgUrl(first.el, first.pseudo || null);
    }
    const cleaned = extractRawUrlFromCssOrSrc(rawUrl) || slotConfig?.detectedUrl || '';
    if (!cleaned) {
      return {
        ok: false,
        boxWidth: Math.round(r.width),
        boxHeight: Math.round(r.height),
        message: '此區塊原本為純色或漸層（無背景圖片檔）'
      };
    }

    const captured = await captureImageUrlAsDataUrl(cleaned);
    return {
      ...captured,
      boxWidth: Math.round(r.width),
      boxHeight: Math.round(r.height)
    };
  }

  // --- 網頁內建「左右拖曳分割對比線（Before / After Split Slider）」與純淨截圖輔助 ---
  const splitBlobState = { blobUrl: '' };

  function stopSplitCompare(notifyPanel = false) {
    const existing = document.getElementById(SPLIT_ROOT_ID);
    if (existing) {
      if (typeof existing.__wpCleanup === 'function') {
        existing.__wpCleanup();
      }
      existing.remove();
      if (splitBlobState.blobUrl) {
        try {
          URL.revokeObjectURL(splitBlobState.blobUrl);
        } catch {}
        splitBlobState.blobUrl = '';
      }
      if (notifyPanel) {
        try {
          chrome.runtime.sendMessage({ type: 'SPLIT_COMPARE_CLOSED' });
        } catch {}
      }
    }
    return { ok: true };
  }

  function isSplitCompareActive() {
    return Boolean(document.getElementById(SPLIT_ROOT_ID));
  }

  function setCleanCaptureMode(clean) {
    clearSlotHighlight();
    const toast = document.getElementById(TOAST_ID);
    if (toast && clean) toast.remove();
    const splitEl = document.getElementById(SPLIT_ROOT_ID);
    if (splitEl) {
      splitEl.style.setProperty('display', clean ? 'none' : 'block', 'important');
    }
    return { ok: true };
  }

  async function startSplitCompare(beforePngDataUrl) {
    if (window !== window.top || !beforePngDataUrl) return { ok: false };
    stopSplitCompare(false);

    const safeBeforeUrl = await resolveBestImageUrl(beforePngDataUrl, splitBlobState);
    let splitPct = 50;
    const root = document.createElement('div');
    root.id = SPLIT_ROOT_ID;
    root.style.cssText = [
      'position: fixed !important',
      'top: 0 !important',
      'left: 0 !important',
      'width: 100vw !important',
      'height: 100vh !important',
      'z-index: 2147483646 !important',
      'pointer-events: none !important',
      'user-select: none !important'
    ].join(';');

    const beforeImg = document.createElement('img');
    beforeImg.src = safeBeforeUrl;
    beforeImg.alt = '原始畫面';
    beforeImg.draggable = false;
    beforeImg.style.cssText = [
      'position: absolute !important',
      'top: 0 !important',
      'left: 0 !important',
      'width: 100vw !important',
      'height: 100vh !important',
      'object-fit: fill !important',
      'pointer-events: none !important',
      'clip-path: inset(0 50% 0 0) !important'
    ].join(';');

    const divider = document.createElement('div');
    divider.style.cssText = [
      'position: absolute !important',
      'top: 0 !important',
      'bottom: 0 !important',
      'left: 50% !important',
      'width: 28px !important',
      'transform: translateX(-50%) !important',
      'cursor: ew-resize !important',
      'pointer-events: auto !important',
      'display: flex !important',
      'align-items: center !important',
      'justify-content: center !important',
      'touch-action: none !important'
    ].join(';');

    const line = document.createElement('div');
    line.style.cssText = [
      'position: absolute !important',
      'top: 0 !important',
      'bottom: 0 !important',
      'left: 50% !important',
      'width: 2.5px !important',
      'transform: translateX(-50%) !important',
      'background: #ffffff !important',
      'box-shadow: 0 0 8px rgba(15, 23, 42, 0.55) !important'
    ].join(';');

    const knob = document.createElement('div');
    knob.style.cssText = [
      'position: relative !important',
      'width: 36px !important',
      'height: 36px !important',
      'border-radius: 999px !important',
      'background: #2563eb !important',
      'border: 2.5px solid #ffffff !important',
      'box-shadow: 0 4px 14px rgba(15, 23, 42, 0.4) !important',
      'display: flex !important',
      'align-items: center !important',
      'justify-content: center !important',
      'color: #ffffff !important'
    ].join(';');

    const knobSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    knobSvg.setAttribute('viewBox', '0 0 24 24');
    knobSvg.setAttribute('width', '18');
    knobSvg.setAttribute('height', '18');
    knobSvg.setAttribute('fill', 'none');
    knobSvg.setAttribute('stroke', 'currentColor');
    knobSvg.setAttribute('stroke-width', '2.4');
    knobSvg.setAttribute('stroke-linecap', 'round');
    knobSvg.setAttribute('stroke-linejoin', 'round');
    const pLeft = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    pLeft.setAttribute('points', '9 7 4 12 9 17');
    const pRight = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    pRight.setAttribute('points', '15 7 20 12 15 17');
    knobSvg.appendChild(pLeft);
    knobSvg.appendChild(pRight);
    knob.appendChild(knobSvg);

    divider.appendChild(line);
    divider.appendChild(knob);

    const makeBadge = (text, side) => {
      const b = document.createElement('div');
      b.textContent = text;
      b.style.cssText = [
        'position: absolute !important',
        'top: 14px !important',
        `${side}: 16px !important`,
        'background: rgba(15, 23, 42, 0.82) !important',
        'color: #ffffff !important',
        'padding: 5px 11px !important',
        'border-radius: 999px !important',
        'font: 600 12px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important',
        'box-shadow: 0 3px 10px rgba(0, 0, 0, 0.28) !important',
        'pointer-events: none !important',
        'white-space: nowrap !important'
      ].join(';');
      return b;
    };

    const leftBadge = makeBadge('原始畫面', 'left');
    const rightBadge = makeBadge('替換預覽', 'right');

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '結束分割對比 (Esc)';
    closeBtn.style.cssText = [
      'position: absolute !important',
      'top: 12px !important',
      'left: 50% !important',
      'transform: translateX(-50%) !important',
      'background: #18202c !important',
      'color: #ffffff !important',
      'border: 1.5px solid rgba(255, 255, 255, 0.35) !important',
      'padding: 6px 14px !important',
      'border-radius: 999px !important',
      'font: 600 12px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important',
      'cursor: pointer !important',
      'pointer-events: auto !important',
      'white-space: nowrap !important',
      'box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35) !important'
    ].join(';');

    const updateSplitPos = (clientX) => {
      const vw = Math.max(1, window.innerWidth);
      splitPct = Math.max(2, Math.min(98, (clientX / vw) * 100));
      beforeImg.style.setProperty('clip-path', `inset(0 ${(100 - splitPct).toFixed(2)}% 0 0)`, 'important');
      divider.style.setProperty('left', `${splitPct.toFixed(2)}%`, 'important');
    };

    let dragging = false;
    divider.addEventListener('pointerdown', (e) => {
      dragging = true;
      e.preventDefault();
      try {
        divider.setPointerCapture(e.pointerId);
      } catch {}
    });

    divider.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      updateSplitPos(e.clientX);
    });

    for (const ev of ['pointerup', 'pointercancel']) {
      divider.addEventListener(ev, () => {
        dragging = false;
      });
    }

    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      stopSplitCompare(true);
    });

    const onEsc = (e) => {
      if (e.key === 'Escape') {
        stopSplitCompare(true);
      }
    };
    window.addEventListener('keydown', onEsc, true);

    // 監聽頁面捲動與視窗縮放：捲動期間暫時隱藏左側舊截圖避免錯位，停止後自動向背景重新擷取對齊原圖
    let snapScrollX = window.scrollX;
    let snapScrollY = window.scrollY;
    let snapVw = window.innerWidth;
    let snapVh = window.innerHeight;
    let realignTimer = null;
    let isRefreshingSplit = false;

    const scheduleSplitRealign = () => {
      if (isRefreshingSplit || root.style.display === 'none') return;
      const moved =
        Math.abs(window.scrollX - snapScrollX) > 2 ||
        Math.abs(window.scrollY - snapScrollY) > 2 ||
        Math.abs(window.innerWidth - snapVw) > 2 ||
        Math.abs(window.innerHeight - snapVh) > 2;
      if (!moved) return;

      beforeImg.style.setProperty('opacity', '0', 'important');
      leftBadge.textContent = '重新對齊原圖中...';
      clearTimeout(realignTimer);
      realignTimer = setTimeout(async () => {
        if (!root.isConnected || isRefreshingSplit) return;
        isRefreshingSplit = true;
        try {
          const res = await chrome.runtime.sendMessage({ type: 'REFRESH_SPLIT_BEFORE_SHOT' });
          if (!root.isConnected) return;
          if (res?.ok && res.beforePng) {
            const nextSafeUrl = await resolveBestImageUrl(res.beforePng, splitBlobState);
            beforeImg.src = nextSafeUrl;
            snapScrollX = window.scrollX;
            snapScrollY = window.scrollY;
            snapVw = window.innerWidth;
            snapVh = window.innerHeight;
            beforeImg.style.setProperty('opacity', '1', 'important');
            leftBadge.textContent = '原始畫面';
          } else {
            stopSplitCompare(true);
            showToast('視窗捲動或尺寸已變動，已結束分割對比');
          }
        } catch {
          if (root.isConnected) {
            stopSplitCompare(true);
          }
        } finally {
          isRefreshingSplit = false;
        }
      }, 240);
    };

    window.addEventListener('scroll', scheduleSplitRealign, { capture: true, passive: true });
    window.addEventListener('resize', scheduleSplitRealign, { passive: true });

    root.__wpCleanup = () => {
      clearTimeout(realignTimer);
      window.removeEventListener('keydown', onEsc, true);
      window.removeEventListener('scroll', scheduleSplitRealign, { capture: true });
      window.removeEventListener('resize', scheduleSplitRealign);
    };

    root.appendChild(beforeImg);
    root.appendChild(divider);
    root.appendChild(leftBadge);
    root.appendChild(rightBadge);
    root.appendChild(closeBtn);
    (document.body || document.documentElement).appendChild(root);
    return { ok: true };
  }

  function stopPicker() {
    if (pickerCleanup) {
      pickerCleanup();
    }
  }

  function startPicker(scopeKey, slotId = 'slot-1') {
    if (window !== window.top && (window.innerWidth < 300 || window.innerHeight < 300)) {
      return { ok: false };
    }
    stopPicker();
    stopSplitCompare(true);
    clearSlotHighlight();

    const overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.style.cssText = [
      'position: fixed !important',
      'pointer-events: none !important',
      'z-index: 2147483646 !important',
      'border: 2.5px solid #2563eb !important',
      'background: rgba(37, 99, 235, 0.16) !important',
      'box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.75) !important',
      'border-radius: 4px !important',
      'transition: all 0.04s ease-out !important',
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
    banner.textContent = '移動滑鼠可點選任意圖片、Logo、卡片、按鈕或背景（滾輪切換內／外層 · Esc 取消）';

    document.documentElement.appendChild(overlay);
    if (window === window.top) {
      document.documentElement.appendChild(banner);
    }

    let geometryCache = buildPickerGeometryCache();
    let cacheDirty = false;
    let rafId = 0;
    let pendingPoint = null;
    let currentLayers = [];
    let layerIdx = 0;
    let hoveredItem = null;

    const markCacheDirty = () => {
      cacheDirty = true;
    };

    const renderHighlight = () => {
      if (!currentLayers.length) return;
      const safeIdx = ((layerIdx % currentLayers.length) + currentLayers.length) % currentLayers.length;
      const item = currentLayers[safeIdx];
      hoveredItem = item;
      const r = item.pseudo
        ? getActualPseudoRect(item.el, item.pseudo, item.el.getBoundingClientRect()) || item.el.getBoundingClientRect()
        : item.el.getBoundingClientRect();
      overlay.style.setProperty('display', 'block', 'important');
      overlay.style.setProperty('top', `${r.top}px`, 'important');
      overlay.style.setProperty('left', `${r.left}px`, 'important');
      overlay.style.setProperty('width', `${Math.max(r.width, 14)}px`, 'important');
      overlay.style.setProperty('height', `${Math.max(r.height, 14)}px`, 'important');

      const layerTag = currentLayers.length > 1 ? `[圖層 ${safeIdx + 1}/${currentLayers.length}] ` : '';
      banner.textContent = `${layerTag}${describeElementWithSize(item.el, item.pseudo, r)}（點擊直接套用 · 滾輪換內外層 · Esc 取消）`;
    };

    const processMousePoint = () => {
      rafId = 0;
      if (!pendingPoint) return;
      if (cacheDirty) {
        geometryCache = buildPickerGeometryCache();
        cacheDirty = false;
      }
      const nextLayers = queryLayerItemsFromCache(geometryCache, pendingPoint.x, pendingPoint.y);
      const prevPrimary = currentLayers[0];
      currentLayers = nextLayers;
      if (!prevPrimary || nextLayers[0]?.el !== prevPrimary.el || nextLayers[0]?.pseudo !== prevPrimary.pseudo) {
        layerIdx = 0;
      }
      renderHighlight();
    };

    const onMouseMove = (e) => {
      pendingPoint = { x: e.clientX, y: e.clientY };
      if (!rafId) {
        rafId = requestAnimationFrame(processMousePoint);
      }
    };

    const onWheel = (e) => {
      if (currentLayers.length <= 1) return;
      e.preventDefault();
      e.stopPropagation();
      layerIdx += e.deltaY > 0 ? 1 : -1;
      renderHighlight();
    };

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('wheel', onWheel, { capture: true });
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', markCacheDirty, true);
      window.removeEventListener('resize', markCacheDirty, true);
      overlay.remove();
      banner.remove();
      pickerCleanup = null;
    };

    const onClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (cacheDirty) {
        geometryCache = buildPickerGeometryCache();
        cacheDirty = false;
      }
      const fallbackItem = queryLayerItemsFromCache(geometryCache, e.clientX, e.clientY)[0];
      const chosenItem = hoveredItem || fallbackItem || { el: document.body, pseudo: null };
      let target = chosenItem.el || document.body;
      const pickedPseudo = chosenItem.pseudo || null;
      if (target instanceof SVGElement) {
        target = target.closest('svg') || target;
      }

      document.querySelectorAll(`[data-wp-picked-slot="${CSS.escape(slotId)}"]`).forEach((node) => {
        delete node.dataset.wpPickedSlot;
      });
      target.dataset.wpPickedSlot = slotId;

      const selector = buildUniqueSelector(target);
      const { similarSelector, similarCount } = buildSimilarGroupSelector(target);
      const baseR = target.getBoundingClientRect();
      const dispRect = pickedPseudo ? getActualPseudoRect(target, pickedPseudo, baseR) || baseR : baseR;
      const label = describeElementWithSize(target, pickedPseudo, dispRect);
      const rawDetected =
        target.tagName === 'IMG' ? getRememberedImgUrl(target) : getRememberedBgUrl(target, pickedPseudo);
      const detectedUrl = extractRawUrlFromCssOrSrc(rawDetected);
      const shortTitle = inferSlotShortTitle(target, pickedPseudo);
      const { recommendedFit, recommendedPosY, isSubElement } = inferSmartFitForTarget(target, pickedPseudo);

      cleanup();
      chrome.runtime.sendMessage({
        type: 'ELEMENT_PICKED',
        scopeKey,
        hostname: location.hostname,
        slotId,
        shortTitle,
        selector,
        pickedPseudo,
        similarSelector,
        similarCount,
        boxWidth: Math.round(dispRect.width),
        boxHeight: Math.round(dispRect.height),
        label,
        detectedUrl,
        recommendedFit,
        recommendedPosY,
        isSubElement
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
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', markCacheDirty, true);
    window.addEventListener('resize', markCacheDirty, true);
    pickerCleanup = cleanup;
    return { ok: true };
  }

  // SPA 無刷新路由跳轉偵測（如 Vue Router / React Router 從 /Login 切換至 /Home）
  let lastObservedHref = location.href;
  const notifySpaRouteIfChanged = () => {
    if (window !== window.top) return;
    if (location.href !== lastObservedHref) {
      lastObservedHref = location.href;
      try {
        chrome.runtime.sendMessage({ type: 'SPA_URL_CHANGED', url: location.href });
      } catch {}
    }
  };
  window.addEventListener('popstate', notifySpaRouteIfChanged);
  window.addEventListener('hashchange', notifySpaRouteIfChanged);
  const spaTimer = setInterval(notifySpaRouteIfChanged, 1200);

  window.__WP_REPLACER_API__ = {
    apply: applyWallpaper,
    restore: () => restoreAllChanges(true),
    restoreAll: () => restoreAllChanges(true),
    restoreSlot: restoreSingleSlot,
    getStatus,
    setCompareOriginal,
    toggleCompareShortcut,
    startSplitCompare,
    stopSplitCompare,
    isSplitCompareActive,
    setCleanCaptureMode,
    highlightSlotTarget,
    clearSlotHighlight,
    extractTargetOriginalAsset,
    captureImageUrlAsDataUrl,
    replaceRightClickedElement,
    swapActiveSlotImage,
    showToast,
    startPicker,
    stopPicker
  };

  window.__WP_REPLACER_TEARDOWN__ = () => {
    clearInterval(spaTimer);
    window.removeEventListener('popstate', notifySpaRouteIfChanged);
    window.removeEventListener('hashchange', notifySpaRouteIfChanged);
    stopPicker();
    stopSplitCompare(false);
    clearSlotHighlight();
    restoreAllChanges(true);
    window.removeEventListener('contextmenu', onContextMenuCapture, { capture: true });
  };
})();
