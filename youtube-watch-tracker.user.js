// ==UserScript==
// @name         YouTube Watch Tracker (Userscript)
// @namespace    ywt.userscripts
// @version      1.0.0
// @description  Track clicked/partially/full watched YouTube videos and highlight thumbnails.
// @match        https://www.youtube.com/*
// @match        https://youtube.com/*
// @match        https://m.youtube.com/*
// @match        https://youtu.be/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        GM_addValueChangeListener
// @run-at       document-idle
// ==/UserScript==

(function () {
  const COLORS = { clicked: '#ffca28', partial: '#42a5f5', full: '#66bb6a' };
  const STATE_ATTR = 'data-ywt-status';
  const APPLIED_ATTR = 'data-ywt-applied';
  const SETTINGS_KEY = 'ywt_settings';
  const STORE_KEY = 'ywt_store';

  function gmGet(key, fallback) {
    try { return (typeof GM_getValue === 'function') ? GM_getValue(key, fallback) : fallback; } catch (_) { return fallback; }
  }
  function gmSet(key, value) {
    try { if (typeof GM_setValue === 'function') GM_setValue(key, value); } catch (_) {}
  }

  function readSettings() { return gmGet(SETTINGS_KEY, {}); }
  function writeSettings(next) { gmSet(SETTINGS_KEY, next); }
  function readStore() { return gmGet(STORE_KEY, {}); }
  function writeStore(next) { gmSet(STORE_KEY, next); }

  function nowISO() { return new Date().toISOString(); }

  function getVideoIdFromLocation() {
    try {
      const url = new URL(window.location.href);
      if (!/\.?(youtube)\.com$/i.test(url.hostname)) return null;
      if (url.pathname !== '/watch') return null;
      return url.searchParams.get('v');
    } catch (_) { return null; }
  }

  function getVideoIdFromHref(href) {
    try {
      if (!href) return null;
      const url = new URL(href, window.location.origin);
      if (/\.?(youtube)\.com$/i.test(url.hostname)) {
        if (url.pathname === '/watch') return url.searchParams.get('v');
        if (url.pathname.startsWith('/shorts/')) return url.pathname.split('/')[2] || null;
      }
      if (/^(.+\.)?youtu\.be$/i.test(url.hostname)) {
        const seg = url.pathname.split('/').filter(Boolean)[0];
        return seg || null;
      }
      return null;
    } catch (_) { return null; }
  }

  function setStatus(id, status, lastPosition) {
    if (!id) return;
    const store = readStore();
    const prev = store[id] || {};
    const next = {
      ...prev,
      status: prev.status === 'full' ? 'full' : status,
      lastPosition: typeof lastPosition === 'number' ? lastPosition : prev.lastPosition,
      timestamp: nowISO(),
    };
    store[id] = next;
    writeStore(store);
  }

  function ensureStyles() {
    const css = `
      .ywt-pos { position: relative !important; }
      .ywt-overlay { position: absolute; inset: 0; border: 3px solid transparent; border-radius: 12px; pointer-events: none; z-index: 2; box-sizing: border-box; }
      .ywt-overlay-clicked { border-color: ${COLORS.clicked}; }
      .ywt-overlay-partial { border-color: ${COLORS.partial}; }
      .ywt-overlay-full { border-color: ${COLORS.full}; }
    `;
    if (typeof GM_addStyle === 'function') { GM_addStyle(css); return; }
    if (!document.getElementById('ywt-styles')) {
      const style = document.createElement('style');
      style.id = 'ywt-styles';
      style.textContent = css;
      document.documentElement.appendChild(style);
    }
  }

  function isLikelyThumbnailAnchor(a) {
    if (a.closest('ytd-comment-view-model, ytd-comment-thread-renderer, ytd-comments')) return false;
    if (a.id === 'thumbnail') return true;
    if (a.closest('ytd-thumbnail')) return true;
    if (a.classList.contains('yt-lockup-view-model__content-image')) return true;
    if (a.closest('.yt-lockup-view-model')) return true;
    const img = a.querySelector('img');
    if (img) {
      const r = img.getBoundingClientRect();
      const bigEnough = r.width >= 80 && r.height >= 45;
      const src = img.currentSrc || img.src || '';
      const looksLikeThumb = /ytimg\.com\/vi\//i.test(src) || /ytimg\.com\//i.test(src);
      if (bigEnough || looksLikeThumb) return true;
    }
    if (a.closest('ytd-reel-item-renderer, ytd-rich-grid-media')) return true;
    return false;
  }

  function resolveHighlightContainerFromAnchor(a) {
    return (
      a.closest('.yt-lockup-view-model') ||
      a.closest('ytd-rich-grid-media') ||
      a.closest('ytd-video-renderer') ||
      a.closest('ytd-grid-video-renderer') ||
      a.closest('ytd-compact-video-renderer') ||
      a.closest('ytd-rich-item-renderer') ||
      a.closest('ytd-reel-item-renderer') ||
      a
    );
  }

  function ensureOverlay(el) {
    let host = el;
    const cs = window.getComputedStyle(host);
    const rect = host.getBoundingClientRect();
    const sizeZero = rect.width < 2 || rect.height < 2 || cs.display === 'contents';
    if (sizeZero) {
      const candidate = el.querySelector(':scope yt-thumbnail-view-model, :scope .ytThumbnailViewModelImage, :scope img');
      if (candidate) host = candidate;
    }
    const cs2 = window.getComputedStyle(host);
    if (cs2.position === 'static') host.classList.add('ywt-pos');
    let ov = host.querySelector(':scope > .ywt-overlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.className = 'ywt-overlay';
      host.appendChild(ov);
    }
    return ov;
  }

  function applyHighlight(el, status) {
    if (!status || !COLORS[status]) return;
    const ov = ensureOverlay(el);
    ov.classList.remove('ywt-overlay-clicked', 'ywt-overlay-partial', 'ywt-overlay-full');
    ov.classList.add(`ywt-overlay-${status}`);
    el.setAttribute(STATE_ATTR, status);
    el.setAttribute(APPLIED_ATTR, '1');
    const title = status === 'full' ? 'Fully Watched' : status === 'partial' ? 'Partially Watched' : 'Clicked';
    el.title = title;
  }

  function clearHighlight(el) {
    const ov = el.querySelector(':scope > .ywt-overlay');
    if (ov) ov.remove();
    el.classList.remove('ywt-pos');
    el.removeAttribute(STATE_ATTR);
    el.removeAttribute(APPLIED_ATTR);
    el.removeAttribute('title');
  }

  function queryThumbnailAnchors() {
    const anchors = new Set();
    document.querySelectorAll('a#thumbnail').forEach((a) => anchors.add(a));
    document.querySelectorAll('ytd-thumbnail a[href]').forEach((a) => anchors.add(a));
    document.querySelectorAll('.yt-lockup-view-model a[href]').forEach((a) => anchors.add(a));
    document.querySelectorAll('a[href^="/watch"], a[href*="://www.youtube.com/watch"], a[href*="://youtube.com/watch"]').forEach((a) => anchors.add(a));
    document.querySelectorAll('a[href^="/shorts/"], a[href*="://www.youtube.com/shorts/"], a[href*="://youtube.com/shorts/"]').forEach((a) => anchors.add(a));
    return Array.from(anchors).filter((a) => {
      const id = getVideoIdFromHref(a.getAttribute('href') || a.href);
      return !!id && isLikelyThumbnailAnchor(a);
    });
  }

  let cache = Object.create(null);
  let highlightsEnabled = true;
  let scheduleHandle = null;
  let lastStoreJSON = '';
  let lastSettingsJSON = '';

  function refreshCache(cb) {
    const all = readStore();
    const next = Object.create(null);
    for (const [k, v] of Object.entries(all || {})) {
      if (v && typeof v === 'object' && (v.status === 'clicked' || v.status === 'partial' || v.status === 'full')) {
        next[k] = v;
      }
    }
    cache = next;
    if (cb) cb();
  }

  function loadSettings(cb) {
    const s = readSettings() || {};
    highlightsEnabled = s.highlightsEnabled !== false;
    if (cb) cb();
  }

  function highlightPass() {
    if (!highlightsEnabled) {
      document.querySelectorAll(`[${APPLIED_ATTR}="1"]`).forEach((el) => clearHighlight(el));
      return;
    }
    ensureStyles();
    const anchors = queryThumbnailAnchors();
    const allowed = new Set();
    anchors.forEach((a) => {
      const id = getVideoIdFromHref(a.getAttribute('href') || a.href);
      if (!id) return;
      const entry = cache[id];
      const host = resolveHighlightContainerFromAnchor(a);
      if (!host) return;
      allowed.add(host);
      if (entry && entry.status) {
        applyHighlight(host, entry.status);
      } else if (host.hasAttribute(APPLIED_ATTR)) {
        clearHighlight(host);
      }
    });
    document.querySelectorAll(`[${APPLIED_ATTR}="1"]`).forEach((el) => {
      if (!allowed.has(el)) clearHighlight(el);
    });
  }

  function scheduleHighlight() {
    if (scheduleHandle) return;
    scheduleHandle = requestAnimationFrame(() => { scheduleHandle = null; highlightPass(); });
  }

  function observeDom() {
    const observer = new MutationObserver(() => scheduleHighlight());
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function observeVideo(id, video) {
    if (!video) return;
    const onTimeUpdate = () => {
      if (!video.duration || isNaN(video.duration) || video.duration === 0) return;
      const ratio = video.currentTime / video.duration;
      if (ratio >= 0.9) {
        setStatus(id, 'full', Math.floor(video.currentTime));
      } else if (ratio > 0.05 && ratio < 0.9) {
        setStatus(id, 'partial', Math.floor(video.currentTime));
      }
    };
    const persistProgress = () => { setStatus(id, 'partial', Math.floor(video.currentTime || 0)); };
    video.addEventListener('timeupdate', onTimeUpdate, { passive: true });
    video.addEventListener('pause', persistProgress, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistProgress(); });
    window.addEventListener('pagehide', persistProgress);
    window.addEventListener('beforeunload', persistProgress);
  }

  function initForWatchPage() {
    const id = getVideoIdFromLocation();
    if (!id) return;
    setStatus(id, 'clicked');
    const attachWhenReady = () => {
      const video = document.querySelector('video');
      if (video && !Number.isNaN(video.duration)) {
        if (video.readyState >= 1) { observeVideo(id, video); return true; }
        video.addEventListener('loadedmetadata', () => observeVideo(id, video), { once: true });
        return true;
      }
      return false;
    };
    if (!attachWhenReady()) {
      const mo = new MutationObserver(() => { if (attachWhenReady()) mo.disconnect(); });
      mo.observe(document.documentElement || document.body, { childList: true, subtree: true });
    }
  }

  (function hookPushState() {
    const origPush = history.pushState;
    const origReplace = history.replaceState;
    function fireCheck() { setTimeout(() => { initForWatchPage(); scheduleHighlight(); }, 250); }
    history.pushState = function () { const r = origPush.apply(this, arguments); fireCheck(); return r; };
    history.replaceState = function () { const r = origReplace.apply(this, arguments); fireCheck(); return r; };
    window.addEventListener('popstate', fireCheck);
  })();

  function setupMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    GM_registerMenuCommand(`Highlights: ${highlightsEnabled ? 'On' : 'Off'} (toggle)`, () => {
      const s = readSettings() || {};
      s.highlightsEnabled = !(s.highlightsEnabled !== false);
      writeSettings(s);
      loadSettings(() => scheduleHighlight());
      alert(`YouTube Watch Tracker: Highlights ${s.highlightsEnabled !== false ? 'enabled' : 'disabled'}.`);
    });
  }

  function setupValueListeners() {
    if (typeof GM_addValueChangeListener === 'function') {
      GM_addValueChangeListener(STORE_KEY, function (_name, _old, _new, remote) {
        if (!remote) return;
        refreshCache(() => scheduleHighlight());
      });
      GM_addValueChangeListener(SETTINGS_KEY, function (_name, _old, _new, remote) {
        if (!remote) return;
        loadSettings(() => scheduleHighlight());
      });
    } else {
      setInterval(() => {
        try {
          const sJSON = JSON.stringify(readSettings() || {});
          const stJSON = JSON.stringify(readStore() || {});
          if (sJSON !== lastSettingsJSON) { lastSettingsJSON = sJSON; loadSettings(() => scheduleHighlight()); }
          if (stJSON !== lastStoreJSON) { lastStoreJSON = stJSON; refreshCache(() => scheduleHighlight()); }
        } catch (_) {}
      }, 3000);
    }
  }

  function boot() {
    ensureStyles();
    loadSettings(() => {
      refreshCache(() => {
        initForWatchPage();
        highlightPass();
        observeDom();
        setupMenu();
        setupValueListeners();
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();

