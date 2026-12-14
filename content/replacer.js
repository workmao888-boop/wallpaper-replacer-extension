// Universal Web & Mobile Background Replacer Engine v4
// Hard-excludes logos/icons/captchas/widgets, supports left-aligned or centered H5 mobile views on desktop,
// recognizes full-page gradient/class containers (e.g. .login-wrap.change_bg), and supports 1-click layer cycling.
(() => {
  const ENGINE_VERSION = 4;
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

  const STRONG_BG_HINT_RE =
    /(background|wallpaper|change[-_]?bg|login[-_]?bg|mobile[-_]?bg|pc[-_]?bg|web[-_]?bg|page[-_]?bg|main[-_]?bg|site[-_]?bg|app[-_]?bg|hero[-_]?bg|banner[-_]?bg|backdrop|(^|[\s/._-])bg([\s0-9/._-]|$))/i;
  const SOFT_BG_HINT_RE = /(login[-_]?wrap|contentwrap|page[-_]?wrap|app[-_]?wrap|hero|banner|cover|poster|skin|theme|star|planet|space)/i;

  // 嚴格排除 Logo、圖示、驗證碼、懸浮球、按鈕、導覽列等小型 UI 元件，絕不可誤當成背景壁紙替換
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

  async function resolveBestImageUrl(dataUrl) {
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
      } else if (hasCssUrl(rawContent)) {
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
      `width: ${pos === 'fixed' ? '100vw' : `${Math.max(rect.width, 300)}px`} !important`,
      `height: ${pos === 'fixed' ? '100vh' : `${Math.max(rect.height, 300)}px`} !important`,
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

  function buildHighSpecificityCssRule(uid, pseudo, imageUrl, fit, position, fixedAttachment) {
    const attrChain = `[data-wp-target-id="${uid}"][data-wp-target-id="${uid}"][data-wp-target-id="${uid}"][data-wp-target-id="${uid}"]`;
    const p = pseudo || '';
    const selectors = [`html body ${attrChain}${p}`, `html${attrChain}${p}`, `body${attrChain}${p}`].join(',\n');

    return `${selectors} {
  ${pseudo ? 'content: "" !important;' : ''}
  background-image: url("${imageUrl}") !important;
  background-size: ${fit} !important;
  background-position: ${position} !important;
  background-repeat: no-repeat !important;
  background-attachment: ${fixedAttachment ? 'fixed' : 'scroll'} !important;
}`;
  }

  function restoreImgOverrides() {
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

    restoreImgOverrides();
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
      revokeActiveBlob();
    } finally {
      isApplyingInternal = false;
    }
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

  // 偵測 H5 手機版容器寬度（不論置中或靠左對齊，只要主應用根容器落在 280px~600px 且佔滿高度即自動對齊手機寬度）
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

      // 優先進入有背景色／背景圖／明確背景 class 的容器，不無故走進透明的內層排版 flex 容器（如 .autocontent）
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

      // 若目前 chosen 自身還是透明的（如 #app.wrap），才繼續往下找單一滿版子層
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

    // 1. 真實背景圖片與漸層底圖權重
    if (hasRealImage) {
      score += 38;
    } else if (hasGradient) {
      score += 16;
    }

    // 2. 滿版主壁紙加分（從頂端鋪滿高度與寬度）
    if (isFullPageContainer) {
      score += 56;
    } else if (box.top <= 48 && isFullAppWidth && box.height >= Math.max(220, vh * 0.3)) {
      // 上半部大型主視覺 Hero Banner（必須至少達 220px 且超過畫面 30% 高度，排除頂部小型區塊）
      score += 24;
    }

    // 3. 純裝飾底層（不含任何文字與表單的獨立全版背景層）加分
    if (decorative && (isFullPageContainer || box.height >= vh * 0.45)) {
      score += 32;
    }

    if (cs.position === 'fixed' || cs.position === 'absolute') {
      if (Number.isNaN(zIndex) || zIndex <= 1) {
        score += 18;
      }
    }

    if (kind === 'img' && (cs.objectFit === 'cover' || cs.objectFit === 'fill')) {
      score += 15;
    }
    if (kind === 'css' && (cs.backgroundSize === 'cover' || cs.backgroundSize.includes('100%'))) {
      score += 15;
    }
    if (kind === 'css' && cs.backgroundRepeat === 'repeat' && cs.backgroundSize === 'auto') {
      score -= 30;
    }

    // 4. 明確背景命名（如 change_bg, login-bg, background, wallpaper）加分
    if (STRONG_BG_HINT_RE.test(urlHint) || STRONG_BG_HINT_RE.test(classAndId)) {
      score += 48;
    } else if (SOFT_BG_HINT_RE.test(urlHint) || SOFT_BG_HINT_RE.test(classAndId)) {
      score += 18;
    }

    // 5. 嚴格扣分：非全螢幕的圓角登入卡片、下半部表單面板、局部小區塊（全螢幕主容器 isFullPageContainer 絕不扣分！）
    if (!isFullPageContainer) {
      if (borderRadius >= 8) {
        score -= 60;
      }
      if (box.top > vh * 0.22) {
        score -= 42;
      }
      if (hasForm) {
        score -= 65;
      }
      if (box.height < Math.max(220, vh * 0.3)) {
        score -= 50;
      }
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

    if (inner.box.width >= outer.box.width * 0.94) {
      return true;
    }

    if (h5Column && (h5Column === inner.el || h5Column.contains(inner.el))) {
      const h5Rect = h5Column.getBoundingClientRect();
      if (outer.box.width > h5Rect.width * 1.2 && inner.box.width >= h5Rect.width * 0.9) {
        return true;
      }
    }

    return false;
  }

  // 模式 1：智慧自動偵測 V4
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

      // 1A. <img> 大型背景底圖（嚴格排除 Logo / Icon / 驗證碼 / 小圖）
      if (tag === 'IMG') {
        const origUrl = getRememberedImgUrl(el);
        if (isExcludedUiWidget(el, origUrl)) continue;
        if (rect.width >= minW && rect.height >= minH) {
          if (el.naturalWidth > 0 && el.naturalWidth < 160 && el.naturalHeight < 160) {
            continue;
          }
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
            if (cand.score >= 55) {
              scoredCandidates.push(cand);
            }
          }
        }
        continue;
      }

      // 1B. <video> 或 <canvas> 全版動態背景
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
            if (cand.score >= 55) {
              scoredCandidates.push(cand);
            }
          }
        }
        continue;
      }

      // 1C. 元素自身與 ::before / ::after 的背景圖片，或全版命名背景容器（如 .login-wrap.change_bg 漸層/底色容器）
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

        if (cand.score >= 55) {
          scoredCandidates.push(cand);
        }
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

    // 1D. 頂層若僅為滿版 <iframe> 外殼，交由 iframe 內部腳本處理
    const fullScreenIframe = Array.from(document.querySelectorAll('iframe')).find((ifr) => {
      const r = ifr.getBoundingClientRect();
      return r.width >= vw * 0.85 && r.height >= vh * 0.8;
    });
    if (fullScreenIframe && window === window.top) {
      return { primary: [], decorativeOverlays: [], totalCandidates: 0, usedIndex: 0 };
    }

    // 1E. 頁面完全無圖片或明確背景容器時，鎖定最深層有塗色的全版容器
    const fallbackRoot = findDeepestContentRoot();
    return {
      primary: fallbackRoot ? [{ kind: 'css', el: fallbackRoot, pseudo: null }] : [],
      decorativeOverlays: [],
      totalCandidates: fallbackRoot ? 1 : 0,
      usedIndex: 0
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
      return targets;
    }
    if (el.tagName === 'PICTURE') {
      const innerImg = el.querySelector('img');
      if (innerImg) targets.push({ kind: 'img', el: innerImg, pseudo: null });
      return targets;
    }
    if (el.tagName === 'VIDEO' || el.tagName === 'CANVAS') {
      targets.push({ kind: 'media', el, pseudo: null });
      return targets;
    }

    const selfBg = getRememberedBgUrl(el, null);
    const beforeBg = getRememberedBgUrl(el, '::before');
    const afterBg = getRememberedBgUrl(el, '::after');

    if (!hasCssUrl(selfBg) && hasCssUrl(beforeBg)) {
      targets.push({ kind: 'css', el, pseudo: '::before' });
      return targets;
    }
    if (!hasCssUrl(selfBg) && hasCssUrl(afterBg)) {
      targets.push({ kind: 'css', el, pseudo: '::after' });
      return targets;
    }

    if (!hasCssUrl(selfBg)) {
      const parentRect = el.getBoundingClientRect();
      const childImgs = el.querySelectorAll('img, video, canvas');
      for (const media of childImgs) {
        if (isExcludedUiWidget(media, media.getAttribute?.('src') || '')) continue;
        const mr = media.getBoundingClientRect();
        if (mr.width >= parentRect.width * 0.75 && mr.height >= Math.max(200, parentRect.height * 0.5)) {
          if (media.tagName === 'IMG') {
            targets.push({ kind: 'img', el: media, pseudo: null });
          } else {
            targets.push({ kind: 'media', el: media, pseudo: null });
          }
          return targets;
        }
      }
    }

    targets.push({ kind: 'css', el, pseudo: null });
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
      candidateIndex = 0,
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
      restorePreviousOverridesBeforeReapply();

      let targets = [];
      let decorativeOverlays = [];
      let totalCandidates = 1;
      let usedCandidateIndex = 0;

      if (targetMode === 'keyword' && keyword) {
        targets = await findKeywordTargets(keyword);
      } else if (targetMode === 'picked') {
        targets = findPickedTargets(pickedSelector);
      } else {
        const autoRes = await findAutoTargets(candidateIndex);
        targets = autoRes.primary;
        decorativeOverlays = autoRes.decorativeOverlays || [];
        totalCandidates = autoRes.totalCandidates || targets.length;
        usedCandidateIndex = autoRes.usedIndex || 0;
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

      lastAppliedConfig = { ...config, candidateIndex: usedCandidateIndex };
      setupDomObserver(true, keepObserving);

      return {
        ok: true,
        count: targets.length,
        targetLabel: labels[0] || '',
        totalCandidates,
        usedCandidateIndex,
        message: `已替換：${labels[0]}`
      };
    } finally {
      isApplyingInternal = false;
    }
  }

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

  // --- 穿透式點選區塊工具 V4（自動略過 Logo／小圖示／前景遮罩，直達底層背景，並支援滾輪換層） ---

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

  function hasRealImageOrMediaBackground(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    if (tag === 'IMG') {
      if (el.naturalWidth > 0 && el.naturalWidth < 150 && el.naturalHeight < 150) return false;
      return !isExcludedUiWidget(el, getRememberedImgUrl(el));
    }
    if (tag === 'VIDEO' || tag === 'CANVAS') return !isExcludedUiWidget(el);
    for (const p of [null, '::before', '::after']) {
      const bg = getRememberedBgUrl(el, p) || getComputedStyle(el, p).backgroundImage;
      if (hasCssUrl(bg) && !isExcludedUiWidget(el, bg)) return true;
    }
    return false;
  }

  function collectLayersAtPoint(clientX, clientY) {
    const realBgLayers = [];
    const containerLayers = [];

    const allNodes = document.querySelectorAll('*');
    for (let i = 0; i < allNodes.length; i++) {
      const node = allNodes[i];
      if (
        node.id === OVERLAY_ID ||
        node.id === BANNER_ID ||
        node.id === STYLE_TAG_ID ||
        node === document.documentElement ||
        node.tagName === 'HEAD' ||
        node.tagName === 'SCRIPT' ||
        node.tagName === 'STYLE' ||
        isExcludedUiWidget(node)
      ) {
        continue;
      }

      const cs = getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) {
        continue;
      }

      const r = node.getBoundingClientRect();
      if (r.width < 180 || r.height < 160) continue;
      if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) continue;

      const cls = `${node.id || ''} ${typeof node.className === 'string' ? node.className : ''}`;
      if (hasRealImageOrMediaBackground(node) || STRONG_BG_HINT_RE.test(cls)) {
        const area = r.width * r.height;
        const priority = area + (STRONG_BG_HINT_RE.test(cls) ? 400000 : 0);
        realBgLayers.push({ node, priority });
      } else if (r.width >= 260 && r.height >= 200) {
        containerLayers.push({ node, area: r.width * r.height });
      }
    }

    realBgLayers.sort((a, b) => b.priority - a.priority);
    containerLayers.sort((a, b) => b.area - a.area);

    const ordered = [
      ...realBgLayers.map((x) => x.node),
      ...containerLayers.slice(0, 4).map((x) => x.node)
    ];

    if (!ordered.length && document.body) {
      ordered.push(document.body);
    }
    return ordered;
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
    if (window !== window.top && (window.innerWidth < 300 || window.innerHeight < 300)) {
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
    banner.textContent = '移動滑鼠自動抓底圖，滾輪可切換上／下圖層（按 Esc 取消）';

    document.documentElement.appendChild(overlay);
    if (window === window.top) {
      document.documentElement.appendChild(banner);
    }

    let currentLayers = [];
    let layerIdx = 0;
    let hoveredCandidate = null;

    const renderHighlight = () => {
      if (!currentLayers.length) return;
      const safeIdx = ((layerIdx % currentLayers.length) + currentLayers.length) % currentLayers.length;
      const candidate = currentLayers[safeIdx];
      hoveredCandidate = candidate;
      const r = candidate.getBoundingClientRect();
      overlay.style.setProperty('display', 'block', 'important');
      overlay.style.setProperty('top', `${r.top}px`, 'important');
      overlay.style.setProperty('left', `${r.left}px`, 'important');
      overlay.style.setProperty('width', `${r.width}px`, 'important');
      overlay.style.setProperty('height', `${r.height}px`, 'important');

      const layerTag = currentLayers.length > 1 ? `[圖層 ${safeIdx + 1}/${currentLayers.length}] ` : '';
      banner.textContent = `${layerTag}${describeElementWithSize(candidate)}（點擊鎖定 · 滾輪換層 · Esc 取消）`;
    };

    const onMouseMove = (e) => {
      const nextLayers = collectLayersAtPoint(e.clientX, e.clientY);
      const prevPrimary = currentLayers[0];
      currentLayers = nextLayers;
      if (nextLayers[0] !== prevPrimary) {
        layerIdx = 0;
      }
      renderHighlight();
    };

    const onWheel = (e) => {
      if (currentLayers.length <= 1) return;
      e.preventDefault();
      e.stopPropagation();
      layerIdx += e.deltaY > 0 ? 1 : -1;
      renderHighlight();
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('wheel', onWheel, { capture: true });
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      banner.remove();
      pickerCleanup = null;
    };

    const onClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const target = hoveredCandidate || collectLayersAtPoint(e.clientX, e.clientY)[0] || document.body;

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
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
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
