(() => {
  'use strict';

  const S = (window.Solovey = window.Solovey || {});
  const {
    ART,
    SEP,
    LOW_CONF,
    MAX_SING_CHARS,
    MAX_RAIN_LEVEL,
    DEFAULT_RAIN_LEVEL,
    resolveDecodedMessage,
    saveCachedScore,
    loadCachedScore,
    generateDemoScore,
    buildSecretUrl,
    parseSecretHash,
    rainLevelToGain,
    getCachedRainAmbienceLoop,
    getRainAmbienceLoop,
    preloadForestAmbience,
    mixForestAmbience,
    SoloveyEngine,
    isVideoExportSupported,
    exportNightingaleVideo,
    encodeQrMatrix,
    renderQrToCanvas,
    renderQrPngBlob,
  } = S;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const LOAD_MESSAGES = [
    [15, 'Вистежуємо пташку, чекайте'],
    [30, 'Ловимо перші трелі, чекайте'],
    [50, 'Знову ці цвіркуни, чекайте'],
    [70, 'Фільтруємо спів, чекайте'],
    [88, 'Соловей, це ти? Чекайте'],
    [101, 'Перевіряємо ще раз, чекайте'],
  ];

  const WAVE_AMP = 0.052;
  function filledAt(b) {
    let s = 0, tot = 0;
    for (let i = 0; i < 96; i++) {
      const y = (i + 0.5) / 96;
      const w = Math.sqrt(Math.max(0, 0.25 - (y - 0.5) * (y - 0.5)));
      const u = (y - b) / WAVE_AMP;
      const p = u <= -1 ? 0 : u >= 1 ? 1 : 0.5 + Math.asin(u) / Math.PI;
      s += w * p; tot += w;
    }
    return s / tot;
  }
  function levelY(f) {
    if (f <= 0) return (1 + WAVE_AMP + 0.005) * 100;
    if (f >= 1) return (-WAVE_AMP - 0.005) * 100;
    let lo = -WAVE_AMP, hi = 1 + WAVE_AMP;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (filledAt(m) > f) lo = m;
      else hi = m;
    }
    return ((lo + hi) / 2) * 100;
  }

  const makeExportFilename = (ext) => `solovey_${ext}_${Math.floor(1000 + Math.random() * 9000)}.${ext}`;
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  const ICONS = {
    mic: '<svg class="ico-main ico-lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>',
    stop: '<svg class="ico-stop" viewBox="0 0 24 24" fill="white" stroke="white" stroke-width="2" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/></svg>',
    search: '<svg class="ico-search" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
    play: '<svg class="ico-lg play-nudge" viewBox="0 0 24 24" fill="black" stroke="black" stroke-width="1.5" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>',
    copy: '<svg class="ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg><span>Скопіювати</span>',
    check: '<svg class="ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg><span>Скопійовано</span>',
    copyLink: '<svg class="ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg><span>Копіювати лінк</span>',
  };

  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  function buildHeroScene() {
    const baseSvg = document.getElementById('heroBaseSvg');
    baseSvg.setAttribute('viewBox', `0 0 ${ART.ART_WIDTH} ${ART.ART_HEIGHT}`);
    const gBase = svgEl('g', { id: 'Layer_Base' });
    gBase.appendChild(svgEl('rect', { id: 'Sky', fill: '#F3D400', x: '-0.72', y: '-1.01', width: ART.ART_WIDTH, height: '995.75' }));
    gBase.appendChild(svgEl('circle', { id: 'Sun', fill: 'white', cx: ART.SUN_CIRCLE.cx, cy: ART.SUN_CIRCLE.cy, r: ART.SUN_CIRCLE.r }));
    const gBird = svgEl('g', { id: 'Layer_Bird' });
    gBird.appendChild(svgEl('path', { id: 'Bird', fill: 'black', d: ART.BIRD_PATH }));
    const gGrass = svgEl('g', { id: 'Grass' });
    ART.HILLS_PATHS.forEach((d, i) => gGrass.appendChild(svgEl('path', { id: `Hill_${i + 1}`, fill: 'black', d })));
    gBird.appendChild(gGrass);
    baseSvg.append(gBase, gBird);

    const plantsLayer = document.getElementById('plantsLayer');
    for (const p of ART.PLANTS_DEF) {
      const s = svgEl('svg', { class: `part plant-part ${p.cls || ''}`, 'fill-rule': 'evenodd', 'clip-rule': 'evenodd', viewBox: p.viewBox });
      s.style.left = p.left; s.style.top = p.top; s.style.width = p.width; s.style.transformOrigin = p.origin || '';
      s.appendChild(svgEl('path', { id: p.id, fill: 'black', d: p.d }));
      plantsLayer.appendChild(s);
    }

    const voice = document.getElementById('voice');
    const beakSvg = svgEl('svg', { class: 'part beak-part', 'fill-rule': 'evenodd', 'clip-rule': 'evenodd', viewBox: ART.BEAK_DEF.viewBox });
    beakSvg.style.left = ART.BEAK_DEF.left; beakSvg.style.top = ART.BEAK_DEF.top; beakSvg.style.width = ART.BEAK_DEF.width; beakSvg.style.transformOrigin = ART.BEAK_DEF.origin || '';
    beakSvg.appendChild(svgEl('path', { id: 'Beak_Bottom', class: 'beak', fill: 'black', d: ART.BEAK_DEF.d }));
    voice.appendChild(beakSvg);

    for (const note of ART.NOTES_DEF) {
      const ns = svgEl('svg', { class: 'part note-part', 'fill-rule': 'evenodd', 'clip-rule': 'evenodd', viewBox: note.viewBox });
      ns.style.left = note.left; ns.style.top = note.top; ns.style.width = note.width;
      ns.style.setProperty('--i', String(note.index || 0));
      ns.appendChild(svgEl('path', { id: note.id, class: 'note', fill: 'black', d: note.d }));
      voice.appendChild(ns);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    buildHeroScene();

    const engine = new SoloveyEngine();
    const state = {
      mode: 'listen',
      engineState: 'loading',
      scoreSource: null,
      loadFrac: 0,
      loadDots: 0,
      popping: false,
      statusMessage: '',
      decodedChars: [],
      manualLangOverride: null,
      chunkLangOverrides: {},
      toggledCharIds: new Set(),
      noisy: false,
      modalOpen: false,
      singLang: 'uk',
      forestEnabled: false,
      rainLevel: DEFAULT_RAIN_LEVEL,
      inputText: '',
      playing: false,
      playSegments: [],
      activeSegIdx: -1,
      singFeedback: '',
      isComposing: false,
      videoModalOpen: false,
      videoOrientation: 'portrait',
      videoQuality: 'medium',
      videoEstimatedSec: 0,
      exportingVideo: false,
      videoFrac: 0,
      videoElapsedSec: 0,
      videoTotalSec: 0,
      readyVideo: null,
      videoShareNote: '',
      qrModalOpen: false,
      qrUrl: '',
      qrMatrix: null,
      qrError: '',
      secretPayload: parseSecretHash(window.location.hash),
      pendingMic: false,
      cancelStart: false,
      videoAbort: null,
    };

    // Elements
    const scoreInput = document.getElementById('scoreInput');
    const audioInput = document.getElementById('audioInput');
    const voiceEl = document.getElementById('voice');
    const modeNav = document.getElementById('modeNav');
    const tabListen = document.getElementById('tabListen');
    const tabSing = document.getElementById('tabSing');
    const needsScoreSection = document.getElementById('needsScoreSection');
    const secretSection = document.getElementById('secretSection');
    const secretSubtitle = document.getElementById('secretSubtitle');
    const btnSecretPlay = document.getElementById('btnSecretPlay');
    const secretLiquidLoader = document.getElementById('secretLiquidLoader');
    const secretLiquidLevel = document.getElementById('secretLiquidLevel');
    const secretPlayIconWindow = document.getElementById('secretPlayIconWindow');
    const btnSecretAudio = document.getElementById('btnSecretAudio');
    const btnSecretVideo = document.getElementById('btnSecretVideo');
    const btnExitSecret = document.getElementById('btnExitSecret');
    const listenSection = document.getElementById('listenSection');
    const singSection = document.getElementById('singSection');
    const btnPickScore = document.getElementById('btnPickScore');
    const btnDemoScore = document.getElementById('btnDemoScore');
    const tickerWrap = document.getElementById('tickerWrap');
    const tickerBox = document.getElementById('tickerBox');
    const singleMeasure = document.getElementById('singleMeasure');
    const unitMeasure = document.getElementById('unitMeasure');
    const tickerRun = document.getElementById('tickerRun');
    const tickerOpenHint = document.getElementById('tickerOpenHint');
    const noisyHint = document.getElementById('noisyHint');
    const btnListen = document.getElementById('btnListen');
    const liquidLoader = document.getElementById('liquidLoader');
    const liquidLevel = document.getElementById('liquidLevel');
    const listenIconWindow = document.getElementById('listenIconWindow');
    const btnDecodeFile = document.getElementById('btnDecodeFile');
    const btnClearListen = document.getElementById('btnClearListen');
    const btnSingUk = document.getElementById('btnSingUk');
    const btnSingEn = document.getElementById('btnSingEn');
    const btnForestToggle = document.getElementById('btnForestToggle');
    const rainSliderRow = document.getElementById('rainSliderRow');
    const rainSlider = document.getElementById('rainSlider');
    const rainLevelValue = document.getElementById('rainLevelValue');
    const singTextarea = document.getElementById('singTextarea');
    const singCharCount = document.getElementById('singCharCount');
    const playSegmentsEl = document.getElementById('playSegments');
    const singFeedbackEl = document.getElementById('singFeedback');
    const btnPlay = document.getElementById('btnPlay');
    const playIconWindow = document.getElementById('playIconWindow');
    const btnSaveAudio = document.getElementById('btnSaveAudio');
    const btnOpenVideo = document.getElementById('btnOpenVideo');
    const btnOpenQr = document.getElementById('btnOpenQr');
    const scoreFooter = document.getElementById('scoreFooter');
    const btnChangeScore = document.getElementById('btnChangeScore');

    const messageModal = document.getElementById('messageModal');
    const btnModalAuto = document.getElementById('btnModalAuto');
    const btnModalUk = document.getElementById('btnModalUk');
    const btnModalEn = document.getElementById('btnModalEn');
    const btnCloseMsg = document.getElementById('btnCloseMsg');
    const modalBody = document.getElementById('modalBody');
    const modalUncertainHint = document.getElementById('modalUncertainHint');
    const btnModalClear = document.getElementById('btnModalClear');
    const btnModalCopy = document.getElementById('btnModalCopy');
    const copyBtnContent = document.getElementById('copyBtnContent');

    const videoModal = document.getElementById('videoModal');
    const videoModalTitle = document.getElementById('videoModalTitle');
    const btnCloseVideo = document.getElementById('btnCloseVideo');
    const videoSetupView = document.getElementById('videoSetupView');
    const videoProgressView = document.getElementById('videoProgressView');
    const optPortrait = document.getElementById('optPortrait');
    const optLandscape = document.getElementById('optLandscape');
    const qualityBtns = Array.from(document.querySelectorAll('[data-quality]'));
    const videoDurationEst = document.getElementById('videoDurationEst');
    const btnStartVideo = document.getElementById('btnStartVideo');
    const videoProgOrient = document.getElementById('videoProgOrient');
    const videoProgPct = document.getElementById('videoProgPct');
    const videoProgBar = document.getElementById('videoProgBar');
    const videoProgRem = document.getElementById('videoProgRem');
    const btnCancelVideo = document.getElementById('btnCancelVideo');
    const videoReadyView = document.getElementById('videoReadyView');
    const videoPreview = document.getElementById('videoPreview');
    const videoReadyInfo = document.getElementById('videoReadyInfo');
    const btnVideoReset = document.getElementById('btnVideoReset');
    const videoShareNoteEl = document.getElementById('videoShareNote');
    const btnShareVideo = document.getElementById('btnShareVideo');
    const btnDownloadVideo = document.getElementById('btnDownloadVideo');
    const videoNoShareHint = document.getElementById('videoNoShareHint');

    const qrModal = document.getElementById('qrModal');
    const btnCloseQr = document.getElementById('btnCloseQr');
    const qrErrorBox = document.getElementById('qrErrorBox');
    const qrBody = document.getElementById('qrBody');
    const qrCanvas = document.getElementById('qrCanvas');
    const qrLocalHint = document.getElementById('qrLocalHint');
    const btnSaveQr = document.getElementById('btnSaveQr');
    const btnCopyQrLink = document.getElementById('btnCopyQrLink');

    const videoSupported = isVideoExportSupported();
    if (!videoSupported) {
      btnOpenVideo.disabled = true;
      btnOpenVideo.title = 'Запис відео не підтримується цим браузером';
      btnSecretVideo.disabled = true;
    }

    function getActiveSingText() { return state.secretPayload ? state.secretPayload.text : state.inputText; }
    function getActiveSingLang() { return state.secretPayload ? state.secretPayload.lang : state.singLang; }
    function getActiveForest() { return state.secretPayload ? state.secretPayload.forest : state.forestEnabled; }
    function getActiveRainLevel() { return state.secretPayload ? state.secretPayload.rainLevel : state.rainLevel; }

    function getLoadPhrase() {
      const loadPct = Math.max(0, Math.min(100, Math.round(state.loadFrac * 100)));
      const match = LOAD_MESSAGES.find(([limit]) => loadPct < limit);
      const base = match ? match[1] : LOAD_MESSAGES[LOAD_MESSAGES.length - 1][1];
      return base + '.'.repeat(state.loadDots) + '\u2008'.repeat(3 - state.loadDots);
    }

    // Marquee state
    const DOT = '\u2003•\u2003';
    const TICKER_SPEED = 45;
    let marqueeScrolling = false;
    let marqueeUnitW = 0;
    let marqueeOffset = 0;
    let marqueePrevDisplay = '';
    let marqueeRaf = 0;
    let marqueeLastTs = 0;

    function stopMarqueeLoop() {
      if (marqueeRaf) { cancelAnimationFrame(marqueeRaf); marqueeRaf = 0; }
    }
    function startMarqueeLoop() {
      if (marqueeRaf) return;
      marqueeLastTs = performance.now();
      const frame = (now) => {
        if (!marqueeScrolling) { marqueeRaf = 0; return; }
        const dt = Math.min(now - marqueeLastTs, 100);
        marqueeLastTs = now;
        if (marqueeUnitW > 0) {
          marqueeOffset = (marqueeOffset + (TICKER_SPEED * dt) / 1000) % marqueeUnitW;
          tickerRun.style.transform = `translateX(${-marqueeOffset.toFixed(2)}px)`;
        }
        marqueeRaf = requestAnimationFrame(frame);
      };
      marqueeRaf = requestAnimationFrame(frame);
    }

    function getResolved() {
      return resolveDecodedMessage(state.decodedChars, state.manualLangOverride, state.toggledCharIds, state.chunkLangOverrides);
    }

    function updateTickerDisplay() {
      if (state.secretPayload && state.engineState === 'loading') {
        secretSubtitle.textContent = getLoadPhrase();
      }
      const loadPhrase = getLoadPhrase();
      const resolved = getResolved();
      const decodedRaw = resolved.chars.map((c) => c.sym).join('');

      let text = '';
      if (state.engineState === 'loading') text = loadPhrase;
      else if (state.engineState === 'decoding') text = 'Читаю спів соловейка…';
      else if (decodedRaw) text = decodedRaw;
      else if (state.statusMessage) text = state.statusMessage;
      else if (state.engineState === 'listening') text = 'Слухаю соловейка…';

      const placeholder = 'Натисніть на мікрофон і піднесіть до джерела співу';
      const formatted = text.replace(/~+$/, '').replace(/~/g, DOT);
      const display = (formatted || placeholder).replace(/^\u2003|\u2003$/g, '');
      const isPlaceholder = !formatted;

      if (!marqueePrevDisplay || !display.startsWith(marqueePrevDisplay)) marqueeOffset = 0;
      marqueePrevDisplay = display;

      singleMeasure.textContent = display;
      unitMeasure.textContent = display + DOT;
      tickerRun.classList.toggle('placeholder', isPlaceholder);

      const clickable = decodedRaw.length > 0 && !!formatted;
      tickerWrap.classList.toggle('clickable', clickable);
      tickerWrap.setAttribute('role', clickable ? 'button' : '');
      tickerWrap.tabIndex = clickable ? 0 : -1;

      const singleW = singleMeasure.getBoundingClientRect().width;
      const unitW = unitMeasure.getBoundingClientRect().width;
      const boxW = tickerBox.clientWidth;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (display && boxW > 0 && singleW > boxW - 20 && !reduced) {
        marqueeUnitW = unitW > 0 ? unitW : singleW;
        marqueeOffset = marqueeOffset % Math.max(1, marqueeUnitW);
        marqueeScrolling = true;
        tickerBox.classList.add('scrolling');
        tickerRun.innerHTML = '';
        const s1 = document.createElement('span'); s1.textContent = display + DOT;
        const s2 = document.createElement('span'); s2.textContent = display + DOT;
        tickerRun.append(s1, s2);
        startMarqueeLoop();
      } else {
        marqueeScrolling = false;
        marqueeOffset = 0;
        stopMarqueeLoop();
        tickerBox.classList.remove('scrolling');
        tickerRun.style.transform = '';
        tickerRun.innerHTML = '';
        const s1 = document.createElement('span'); s1.textContent = display;
        tickerRun.appendChild(s1);
      }
    }

    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => updateTickerDisplay()).observe(tickerBox);
    }

    function renderCharNode(c) {
      if (c.sym === SEP) {
        const sep = document.createElement('span');
        sep.className = 'modal-sep'; sep.textContent = '•';
        return sep;
      }
      if (c.sym !== '?' && c.ratio < LOW_CONF && c.second && c.second !== '?') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'uncertain-btn';
        btn.title = `Натисніть, щоб замінити на «${c.second}»`;
        btn.textContent = c.sym === ' ' ? '␣' : c.sym;
        btn.onclick = () => {
          if (state.toggledCharIds.has(c.id)) state.toggledCharIds.delete(c.id);
          else state.toggledCharIds.add(c.id);
          render();
        };
        return btn;
      }
      return document.createTextNode(c.sym);
    }

    function renderMessageModal() {
      messageModal.hidden = !state.modalOpen;
      if (!state.modalOpen) return;

      const resolved = getResolved();
      const isMultiChunk = resolved.chunks.length >= 2;
      btnModalAuto.hidden = !isMultiChunk;
      btnModalAuto.classList.toggle('active', resolved.isAutoMode);
      btnModalAuto.setAttribute('aria-pressed', String(resolved.isAutoMode));

      const ukActive = isMultiChunk ? state.manualLangOverride === 'uk' : resolved.lang === 'uk';
      const enActive = isMultiChunk ? state.manualLangOverride === 'en' : resolved.lang === 'en';
      btnModalUk.classList.toggle('active', ukActive);
      btnModalEn.classList.toggle('active', enActive);
      btnModalUk.setAttribute('aria-pressed', String(ukActive));
      btnModalEn.setAttribute('aria-pressed', String(enActive));

      let endTrim = resolved.chars.length;
      while (endTrim > 0 && resolved.chars[endTrim - 1].sym === SEP) endTrim--;
      const visible = resolved.chars.slice(0, endTrim);
      const plainText = resolved.plainText;

      modalBody.innerHTML = '';
      if (!visible.length) {
        const sp = document.createElement('span');
        sp.className = 'modal-empty';
        sp.textContent = 'Поки що порожньо';
        modalBody.appendChild(sp);
      } else if (isMultiChunk) {
        const wrap = document.createElement('div');
        wrap.className = 'modal-chunks';
        for (const chunk of resolved.chunks) {
          const row = document.createElement('div');
          row.className = 'modal-chunk-row';
          const badge = document.createElement('button');
          badge.type = 'button';
          badge.className = 'chunk-lang-btn' + (chunk.lang !== chunk.autoLang ? ' custom' : '');
          badge.title = `Перемкнути мову фрази (${chunk.lang === 'uk' ? 'ENG' : 'УКР'})`;
          badge.textContent = chunk.lang === 'en' ? 'ENG' : 'УКР';
          badge.onclick = () => {
            const nextLang = chunk.lang === 'uk' ? 'en' : 'uk';
            if (state.manualLangOverride) {
              const seeded = {};
              for (const c of resolved.chunks) seeded[c.index] = c.lang;
              seeded[chunk.index] = nextLang;
              state.chunkLangOverrides = seeded;
              state.manualLangOverride = null;
            } else if (nextLang === chunk.autoLang) {
              delete state.chunkLangOverrides[chunk.index];
            } else {
              state.chunkLangOverrides[chunk.index] = nextLang;
            }
            render();
          };
          const p = document.createElement('p');
          p.className = 'modal-chunk-text';
          for (const c of chunk.chars) p.appendChild(renderCharNode(c));
          row.append(badge, p);
          wrap.appendChild(row);
        }
        modalBody.appendChild(wrap);
      } else {
        const p = document.createElement('p');
        p.style.margin = '0';
        for (const c of visible) p.appendChild(renderCharNode(c));
        modalBody.appendChild(p);
      }

      const hasUncertain = visible.some((c) => c.sym !== SEP && c.sym !== '?' && c.ratio < LOW_CONF && c.second && c.second !== '?');
      modalUncertainHint.hidden = !hasUncertain;
      btnModalCopy.disabled = !plainText;
      btnModalCopy.dataset.plain = plainText;
      copyBtnContent.innerHTML = ICONS.copy;
    }

    function formatSizeMb(bytes) {
      const mb = bytes / (1024 * 1024);
      return mb >= 0.1 ? `${mb.toFixed(1)} МБ` : `${Math.max(1, Math.round(bytes / 1024))} КБ`;
    }

    function clearReadyVideo() {
      if (state.readyVideo && state.readyVideo.previewUrl) {
        URL.revokeObjectURL(state.readyVideo.previewUrl);
      }
      if (videoPreview && videoPreview.getAttribute('src')) {
        videoPreview.pause();
        videoPreview.removeAttribute('src');
        videoPreview.load();
      }
      state.readyVideo = null;
      state.videoShareNote = '';
    }

    function renderVideoModal() {
      videoModal.hidden = !state.videoModalOpen;
      if (!state.videoModalOpen) return;

      const rv = state.readyVideo;
      videoModalTitle.textContent = state.exportingVideo ? 'Запис відео' : rv ? 'Відео готове' : 'Зберегти відео';
      btnCloseVideo.setAttribute('aria-label', state.exportingVideo ? 'Скасувати запис' : 'Закрити');
      videoSetupView.hidden = state.exportingVideo || !!rv;
      videoProgressView.hidden = !state.exportingVideo;
      videoReadyView.hidden = state.exportingVideo || !rv;

      if (state.exportingVideo) {
        const pct = Math.max(0, Math.min(100, Math.round(state.videoFrac * 100)));
        const remSec = Math.max(0, Math.ceil(state.videoTotalSec - state.videoElapsedSec));
        videoProgOrient.textContent = state.videoOrientation === 'portrait' ? 'Вертикальне 9:16' : 'Широкоформатне 16:9';
        videoProgPct.textContent = `${pct}%`;
        videoProgBar.style.width = `${pct}%`;
        videoProgRem.textContent = remSec > 0 ? `Залишилось близько ${remSec} с` : 'Майже готово…';
      } else if (rv) {
        if (videoPreview.getAttribute('src') !== rv.previewUrl) {
          videoPreview.src = rv.previewUrl;
        }
        videoReadyInfo.textContent = `${rv.ext.toUpperCase()} · ${formatSizeMb(rv.blob.size)}`;
        videoShareNoteEl.hidden = !state.videoShareNote;
        videoShareNoteEl.textContent = state.videoShareNote;
        btnShareVideo.hidden = !rv.canShare;
        btnDownloadVideo.className = rv.canShare ? 'btn-outline flex-1' : 'btn-primary full';
        videoNoShareHint.hidden = rv.canShare;
      } else {
        optPortrait.classList.toggle('active', state.videoOrientation === 'portrait');
        optLandscape.classList.toggle('active', state.videoOrientation === 'landscape');
        qualityBtns.forEach((b) => b.classList.toggle('active', b.dataset.quality === state.videoQuality));
        videoDurationEst.textContent = `Тривалість запису — близько ${Math.max(1, Math.ceil(state.videoEstimatedSec))} с`;
      }
    }

    function renderQrModal() {
      qrModal.hidden = !state.qrModalOpen;
      if (!state.qrModalOpen) return;
      if (state.qrError) {
        qrErrorBox.hidden = false;
        qrErrorBox.textContent = state.qrError;
        qrBody.hidden = true;
      } else {
        qrErrorBox.hidden = true;
        qrBody.hidden = false;
        if (state.qrMatrix) {
          renderQrToCanvas(qrCanvas, state.qrMatrix, 560);
        }
        qrLocalHint.hidden = window.location.protocol !== 'file:';
        btnCopyQrLink.innerHTML = ICONS.copyLink;
      }
    }

    function render() {
      const isSecret = !!state.secretPayload;
      modeNav.hidden = isSecret;

      const lockNav = state.engineState === 'loading' || state.engineState === 'needs-score';
      tabListen.disabled = lockNav;
      tabSing.disabled = lockNav;
      tabListen.classList.toggle('active', state.mode === 'listen');
      tabSing.classList.toggle('active', state.mode === 'sing');
      tabListen.setAttribute('aria-pressed', String(state.mode === 'listen'));
      tabSing.setAttribute('aria-pressed', String(state.mode === 'sing'));

      const heroSinging = isSecret
        ? state.playing || state.exportingVideo
        : state.mode === 'listen'
          ? state.engineState === 'listening' || state.engineState === 'decoding'
          : state.playing || state.exportingVideo;
      voiceEl.classList.toggle('singing', heroSinging);

      needsScoreSection.hidden = state.engineState !== 'needs-score';
      secretSection.hidden = state.engineState === 'needs-score' || !isSecret;
      listenSection.hidden = state.engineState === 'needs-score' || isSecret || state.mode !== 'listen';
      singSection.hidden = state.engineState === 'needs-score' || isSecret || state.mode !== 'sing';

      const loadPct = Math.max(0, Math.min(100, Math.round(state.loadFrac * 100)));
      const levelCss = `${levelY(loadPct / 100).toFixed(2)}%`;
      liquidLevel.style.setProperty('--y', levelCss);
      secretLiquidLevel.style.setProperty('--y', levelCss);

      btnListen.disabled = state.engineState === 'loading' || state.engineState === 'decoding' || state.engineState === 'failed';
      btnListen.classList.toggle('loading', state.engineState === 'loading');
      btnListen.classList.toggle('rec', state.engineState === 'listening' || state.engineState === 'decoding');
      btnListen.classList.toggle('dim', state.engineState === 'failed');
      btnListen.classList.toggle('pop', state.popping);
      btnListen.setAttribute('aria-pressed', String(state.engineState === 'listening'));
      btnListen.setAttribute('aria-label',
        state.engineState === 'loading' ? `Завантаження: ${loadPct}%`
        : state.engineState === 'listening' ? 'Зупинити розпізнавання'
        : state.engineState === 'decoding' ? 'Розпізнавання аудіофайлу' : 'Розпочати розпізнавання'
      );

      liquidLoader.hidden = state.engineState !== 'loading';
      listenIconWindow.hidden = state.engineState === 'loading';
      if (state.engineState !== 'loading') {
        listenIconWindow.innerHTML =
          state.engineState === 'decoding' ? ICONS.search
          : state.engineState === 'listening' ? ICONS.stop
          : ICONS.mic;
      }

      const resolvedNow = getResolved();
      const showNoisy = state.engineState === 'listening' && state.noisy;
      noisyHint.hidden = !showNoisy;
      tickerOpenHint.hidden = showNoisy || resolvedNow.chars.length === 0;
      btnDecodeFile.disabled = state.engineState !== 'idle';
      btnClearListen.hidden = !(state.decodedChars.length > 0 && state.engineState === 'idle');

      // Secret recipient controls
      const singDisabled = state.engineState !== 'idle' || state.exportingVideo;
      if (isSecret) {
        secretSubtitle.textContent = state.engineState === 'loading'
          ? getLoadPhrase()
          : 'Прослухайте спів, щоб розпізнати його, або збережіть запис на свій пристрій.';
        btnSecretPlay.disabled = singDisabled;
        btnSecretPlay.classList.toggle('loading', state.engineState === 'loading');
        btnSecretPlay.classList.toggle('rec', state.playing);
        btnSecretPlay.classList.toggle('dim', state.engineState !== 'idle' && state.engineState !== 'loading');
        btnSecretPlay.classList.toggle('pop', state.popping);
        btnSecretPlay.setAttribute('aria-label',
          state.engineState === 'loading' ? `Завантаження: ${loadPct}%`
          : state.playing ? 'Зупинити спів' : 'Прослухати послання'
        );
        secretLiquidLoader.hidden = state.engineState !== 'loading';
        secretPlayIconWindow.hidden = state.engineState === 'loading';
        if (state.engineState !== 'loading') {
          secretPlayIconWindow.innerHTML = state.playing ? ICONS.stop : ICONS.play;
        }
        btnSecretAudio.disabled = singDisabled;
        btnSecretVideo.disabled = singDisabled || !videoSupported;
      }

      // Sing controls
      const singInputDisabled = state.engineState === 'loading' || state.engineState === 'failed';
      btnSingUk.disabled = singInputDisabled;
      btnSingEn.disabled = singInputDisabled;
      btnForestToggle.disabled = singInputDisabled;
      btnSingUk.classList.toggle('active', state.singLang === 'uk');
      btnSingEn.classList.toggle('active', state.singLang === 'en');
      btnSingUk.setAttribute('aria-pressed', String(state.singLang === 'uk'));
      btnSingEn.setAttribute('aria-pressed', String(state.singLang === 'en'));
      btnForestToggle.classList.toggle('active', state.forestEnabled);
      btnForestToggle.setAttribute('aria-pressed', String(state.forestEnabled));
      rainSliderRow.hidden = !state.forestEnabled;
      rainSlider.disabled = singInputDisabled;
      if (Number(rainSlider.value) !== state.rainLevel) rainSlider.value = String(state.rainLevel);
      rainLevelValue.textContent = `${state.rainLevel}%`;

      singTextarea.disabled = singInputDisabled;
      singTextarea.placeholder = state.singLang === 'en' ? 'ENTER TEXT TO TRANSLATE…' : 'ВВЕДІТЬ ТЕКСТ ДЛЯ ПЕРЕКЛАДУ…';
      if (singTextarea.value !== state.inputText) singTextarea.value = state.inputText;
      singCharCount.textContent = `${state.inputText.length}/${MAX_SING_CHARS}`;
      singCharCount.classList.toggle('limit', state.inputText.length >= MAX_SING_CHARS);

      playSegmentsEl.hidden = !(state.playing && state.playSegments.length > 0);
      if (!playSegmentsEl.hidden) {
        playSegmentsEl.innerHTML = '';
        state.playSegments.forEach((seg, idx) => {
          if ((idx === 0 || idx === state.playSegments.length - 1) && seg.sym === SEP) return;
          const span = document.createElement('span');
          span.className = 'seg-pill' + (idx === state.activeSegIdx ? ' active' : idx < state.activeSegIdx ? ' done' : '');
          span.textContent = seg.sym === SEP ? '•' : seg.sym === ' ' ? '␣' : seg.sym.toLocaleUpperCase(state.singLang === 'en' ? 'en' : 'uk');
          playSegmentsEl.appendChild(span);
        });
      }

      singFeedbackEl.hidden = !state.singFeedback;
      singFeedbackEl.textContent = state.singFeedback;

      btnPlay.disabled = singDisabled;
      btnPlay.classList.toggle('rec', state.playing);
      btnPlay.classList.toggle('dim', singDisabled);
      btnPlay.setAttribute('aria-label', state.playing ? 'Зупинити спів' : 'Заспівати');
      playIconWindow.innerHTML = state.playing ? ICONS.stop : ICONS.play;
      btnSaveAudio.disabled = singDisabled;
      btnOpenVideo.disabled = singDisabled || !videoSupported;
      btnOpenQr.disabled = singDisabled;

      const showFooter = state.scoreSource !== null && state.scoreSource !== 'server' && state.engineState !== 'needs-score' && state.engineState !== 'loading';
      scoreFooter.hidden = !showFooter;
      if (showFooter) {
        btnChangeScore.textContent = state.scoreSource === 'demo' ? 'Демо-голос · завантажити solovey-score.json' : 'Змінити партитуру';
      }

      updateTickerDisplay();
      renderMessageModal();
      renderVideoModal();
      renderQrModal();
    }

    let dotsTimer = 0;
    function startDotsTimer() {
      clearInterval(dotsTimer);
      dotsTimer = setInterval(() => {
        if (state.engineState !== 'loading') { clearInterval(dotsTimer); return; }
        state.loadDots = (state.loadDots + 1) % 4;
        updateTickerDisplay();
      }, 450);
    }

    async function buildLibrary(score, source, cacheName) {
      state.engineState = 'loading';
      state.loadFrac = 0;
      state.statusMessage = '';
      state.popping = false;
      startDotsTimer();
      render();

      try {
        await engine.buildFromScore(score, (f) => {
          state.loadFrac = f;
          const pct = Math.max(0, Math.min(100, Math.round(f * 100)));
          const levelCss = `${levelY(pct / 100).toFixed(2)}%`;
          liquidLevel.style.setProperty('--y', levelCss);
          secretLiquidLevel.style.setProperty('--y', levelCss);
          updateTickerDisplay();
        });
        if (cacheName && source === 'file') await saveCachedScore(score, cacheName);
        state.scoreSource = source;
        state.loadFrac = 1;
        render();
        setTimeout(() => {
          state.engineState = 'idle';
          state.popping = true;
          render();
          setTimeout(() => { state.popping = false; render(); }, 960);
        }, 380);
      } catch (err) {
        state.statusMessage = (err && err.message) || 'Не вдалося підготувати розпізнавання. Спробуйте іншу партитуру.';
        state.engineState = 'failed';
        render();
      }
    }

    async function stopAllActivity() {
      if (state.videoAbort) state.videoAbort.abort();
      clearReadyVideo();
      state.videoModalOpen = false;
      state.qrModalOpen = false;
      if (state.playing) { engine.stopPlayback(); state.playing = false; state.activeSegIdx = -1; }
      if (state.engineState === 'listening') { await engine.liveStop(); state.engineState = 'idle'; }
    }

    async function switchMode(next) {
      if (next === state.mode || state.engineState === 'loading' || state.engineState === 'needs-score') return;
      await stopAllActivity();
      state.singFeedback = '';
      state.mode = next;
      render();
    }

    window.addEventListener('hashchange', () => {
      state.secretPayload = parseSecretHash(window.location.hash);
      if (state.playing) { engine.stopPlayback(); state.playing = false; state.activeSegIdx = -1; }
      state.qrModalOpen = false;
      render();
    });

    // Event wiring
    document.addEventListener('visibilitychange', () => engine.handleVisibilityChange());
    tabListen.addEventListener('click', () => void switchMode('listen'));
    tabSing.addEventListener('click', () => void switchMode('sing'));
    btnPickScore.addEventListener('click', () => scoreInput.click());
    btnChangeScore.addEventListener('click', () => scoreInput.click());
    btnDemoScore.addEventListener('click', () => void buildLibrary(generateDemoScore(), 'demo'));

    scoreInput.addEventListener('change', async () => {
      const file = scoreInput.files && scoreInput.files[0];
      scoreInput.value = '';
      if (!file) return;
      try {
        const json = JSON.parse(await file.text());
        if (!json || typeof json !== 'object' || !json.t) throw new Error('Файл не схожий на партитуру solovey-score.json.');
        await buildLibrary(json, 'file', file.name);
      } catch (err) {
        state.statusMessage = (err && err.message) || 'Не вдалося прочитати файл партитури.';
        state.engineState = 'failed';
        render();
      }
    });

    btnListen.addEventListener('click', async () => {
      if (state.pendingMic) { state.cancelStart = true; state.engineState = 'idle'; render(); return; }
      if (state.engineState === 'listening') { await engine.liveStop(); state.engineState = 'idle'; render(); return; }
      if (state.engineState !== 'idle') return;

      state.pendingMic = true; state.cancelStart = false;
      state.statusMessage = ''; state.decodedChars = [];
      state.manualLangOverride = null; state.chunkLangOverrides = {}; state.toggledCharIds = new Set();
      state.engineState = 'listening';
      render();

      const res = await engine.liveStart({
        onChars: (chars) => { state.decodedChars = chars; render(); },
        onTelemetry: (t) => {
          if (state.noisy !== t.noisy) {
            state.noisy = t.noisy;
            const showNoisy = state.engineState === 'listening' && state.noisy;
            noisyHint.hidden = !showNoisy;
            tickerOpenHint.hidden = showNoisy || state.decodedChars.length === 0;
          }
        },
        onMicLost: (hadText) => {
          state.engineState = 'idle';
          if (!hadText) state.statusMessage = 'Мікрофон вимкнувся. Спробуйте ще раз.';
          render();
        },
      });
      state.pendingMic = false;
      if (state.cancelStart) {
        if (res.ok) await engine.liveStop();
        state.engineState = 'idle'; render(); return;
      }
      if (!res.ok) {
        state.engineState = 'idle';
        state.statusMessage = res.errorMessage || 'Не вдалося почати слухання. Спробуйте ще раз.';
        render();
      }
    });

    btnDecodeFile.addEventListener('click', () => audioInput.click());
    audioInput.addEventListener('change', async () => {
      const file = audioInput.files && audioInput.files[0];
      audioInput.value = '';
      if (!file || state.engineState !== 'idle') return;

      state.engineState = 'decoding'; state.statusMessage = ''; state.decodedChars = [];
      state.manualLangOverride = null; state.chunkLangOverrides = {}; state.toggledCharIds = new Set();
      render();
      try {
        const items = await engine.decodeAudioFile(file);
        const rawText = items.map((c) => c.sym).join('');
        if (!rawText || /^\?+$/.test(rawText)) state.statusMessage = 'У цьому записі не вдалося розпізнати спів. Спробуйте інший файл.';
        else state.decodedChars = items;
      } catch {
        state.statusMessage = 'Не вдалося відкрити цей файл. Спробуйте інший запис.';
      } finally {
        state.engineState = 'idle';
        render();
      }
    });

    async function copyToClipboard(txt) {
      if (!txt) return false;
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(txt);
          return true;
        }
      } catch { /* fallback below */ }
      try {
        const ta = document.createElement('textarea');
        ta.value = txt;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }

    btnClearListen.addEventListener('click', () => {
      state.decodedChars = []; state.manualLangOverride = null; state.chunkLangOverrides = {}; state.toggledCharIds = new Set();
      state.statusMessage = ''; render();
    });
    tickerOpenHint.addEventListener('click', () => {
      if (state.decodedChars.some((c) => c.sym)) { state.modalOpen = true; render(); }
    });
    tickerWrap.addEventListener('click', () => {
      if (state.decodedChars.some((c) => c.sym)) { state.modalOpen = true; render(); }
    });
    tickerWrap.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && state.decodedChars.some((c) => c.sym)) {
        e.preventDefault(); state.modalOpen = true; render();
      }
    });

    btnModalAuto.addEventListener('click', () => { state.manualLangOverride = null; state.chunkLangOverrides = {}; render(); });
    btnModalUk.addEventListener('click', () => { state.manualLangOverride = 'uk'; state.chunkLangOverrides = {}; render(); });
    btnModalEn.addEventListener('click', () => { state.manualLangOverride = 'en'; state.chunkLangOverrides = {}; render(); });
    btnCloseMsg.addEventListener('click', () => { state.modalOpen = false; render(); });
    messageModal.addEventListener('click', (e) => { if (e.target === messageModal) { state.modalOpen = false; render(); } });
    btnModalClear.addEventListener('click', () => {
      state.decodedChars = []; state.manualLangOverride = null; state.chunkLangOverrides = {}; state.toggledCharIds = new Set();
      state.statusMessage = ''; state.modalOpen = false; render();
    });
    btnModalCopy.addEventListener('click', async () => {
      const txt = btnModalCopy.dataset.plain || '';
      if (await copyToClipboard(txt)) {
        copyBtnContent.innerHTML = ICONS.check;
        setTimeout(() => { copyBtnContent.innerHTML = ICONS.copy; }, 1800);
      }
    });

    function switchSingLang(nextLang) {
      if (nextLang === state.singLang) return;
      if (state.playing) { engine.stopPlayback(); state.playing = false; state.activeSegIdx = -1; }
      state.singLang = nextLang;
      state.inputText = '';
      state.singFeedback = '';
      render();
    }
    btnSingUk.addEventListener('click', () => switchSingLang('uk'));
    btnSingEn.addEventListener('click', () => switchSingLang('en'));

    function syncLiveRain() {
      if (!state.playing) return;
      const ctx = engine.getAudioContext();
      const gain = state.forestEnabled ? rainLevelToGain(state.rainLevel) : 0;
      const cached = getCachedRainAmbienceLoop(ctx.sampleRate);
      if (cached || gain <= 0) {
        engine.setLiveAmbience(gain, cached);
      } else {
        void getRainAmbienceLoop(ctx).then((loop) => {
          const latestGain = state.forestEnabled ? rainLevelToGain(state.rainLevel) : 0;
          engine.setLiveAmbience(latestGain, loop);
        });
      }
    }

    btnForestToggle.addEventListener('click', () => {
      const next = !state.forestEnabled;
      state.forestEnabled = next;
      if (next) preloadForestAmbience(engine.getAudioContext());
      syncLiveRain();
      render();
    });

    rainSlider.addEventListener('input', () => {
      state.rainLevel = Math.max(0, Math.min(MAX_RAIN_LEVEL, Number(rainSlider.value) || 0));
      rainLevelValue.textContent = `${state.rainLevel}%`;
      syncLiveRain();
    });

    function applySanitized(raw) {
      const { text, rejected } = engine.sanitizeUppercaseText(raw, state.singLang);
      state.inputText = text.slice(0, MAX_SING_CHARS);
      if (rejected.length > 0) {
        const sepHint = engine.supportsSep() ? ', ~' : '';
        state.singFeedback = state.singLang === 'en'
          ? `Доступні лише латинські літери, пробіл, '${sepHint}`
          : `Доступні лише українські літери, пробіл, '${sepHint}`;
      } else {
        state.singFeedback = '';
      }
      render();
    }
    singTextarea.addEventListener('compositionstart', () => { state.isComposing = true; });
    singTextarea.addEventListener('compositionend', () => { state.isComposing = false; applySanitized(singTextarea.value); });
    singTextarea.addEventListener('input', () => {
      if (state.isComposing) {
        state.inputText = singTextarea.value.slice(0, MAX_SING_CHARS);
        singCharCount.textContent = `${state.inputText.length}/${MAX_SING_CHARS}`;
        singCharCount.classList.toggle('limit', state.inputText.length >= MAX_SING_CHARS);
        return;
      }
      applySanitized(singTextarea.value);
    });

    async function buildOutputSignal() {
      const text = getActiveSingText();
      const lang = getActiveSingLang();
      const forest = getActiveForest();
      const rain = getActiveRainLevel();
      const assembled = engine.assemble(text, lang);
      if (!assembled.y.length || !forest || rain <= 0) return assembled;
      return { ...assembled, y: await mixForestAmbience(assembled.y, engine.getAudioContext(), rain) };
    }
    function emptyTextMsg() {
      return state.singLang === 'en'
        ? 'Напишіть хоча б одну англійську літеру.'
        : 'Напишіть хоча б одну українську літеру.';
    }

    async function togglePlayAction() {
      if (!engine.isReady()) return;
      if (state.playing) { engine.stopPlayback(); state.playing = false; state.activeSegIdx = -1; render(); return; }
      state.singFeedback = '';
      const text = getActiveSingText();
      const lang = getActiveSingLang();
      const forest = getActiveForest();
      const rain = getActiveRainLevel();

      const assembled = engine.assemble(text, lang);
      if (!assembled.y.length) { state.singFeedback = emptyTextMsg(); render(); return; }
      const ctx = engine.getAudioContext();
      const rainLoop = forest
        ? await getRainAmbienceLoop(ctx)
        : getCachedRainAmbienceLoop(ctx.sampleRate);
      if (!rainLoop) preloadForestAmbience(ctx);
      const liveGain = forest ? rainLevelToGain(rain) : 0;

      state.playSegments = state.secretPayload ? [] : assembled.segments;
      state.playing = true; state.activeSegIdx = 0;
      render();
      await engine.playSignal(
        assembled.y,
        1.0,
        (elapsed) => {
          if (state.secretPayload) return;
          const idx = state.playSegments.findIndex((s) => elapsed >= s.t0 && elapsed < s.t1);
          if (idx >= 0 && idx !== state.activeSegIdx) { state.activeSegIdx = idx; render(); }
        },
        () => { state.playing = false; state.activeSegIdx = -1; render(); },
        { loop: rainLoop, gain: liveGain }
      );
    }

    async function downloadWavAction() {
      if (!engine.isReady()) return;
      state.singFeedback = '';
      const assembled = await buildOutputSignal();
      if (!assembled.y.length) { state.singFeedback = emptyTextMsg(); render(); return; }
      const bytes = engine.toWavBytes(assembled.y);
      downloadBlob(new Blob([bytes.buffer], { type: 'audio/wav' }), makeExportFilename('wav'));
    }

    function openVideoModalAction() {
      if (!engine.isReady() || state.exportingVideo) return;
      state.singFeedback = '';
      clearReadyVideo();
      if (getActiveForest()) preloadForestAmbience(engine.getAudioContext());
      const assembled = engine.assemble(getActiveSingText(), getActiveSingLang());
      if (!assembled.y.length) { state.singFeedback = emptyTextMsg(); render(); return; }
      if (state.playing) { engine.stopPlayback(); state.playing = false; state.activeSegIdx = -1; }
      state.videoEstimatedSec = assembled.y.length / engine.getSampleRate() + 0.35;
      state.videoModalOpen = true;
      render();
    }

    btnPlay.addEventListener('click', () => void togglePlayAction());
    btnSecretPlay.addEventListener('click', () => void togglePlayAction());
    btnSaveAudio.addEventListener('click', () => void downloadWavAction());
    btnSecretAudio.addEventListener('click', () => void downloadWavAction());
    btnOpenVideo.addEventListener('click', openVideoModalAction);
    btnSecretVideo.addEventListener('click', openVideoModalAction);

    btnExitSecret.addEventListener('click', async () => {
      await stopAllActivity();
      if (window.location.hash) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      state.secretPayload = null;
      state.singFeedback = '';
      render();
    });

    btnOpenQr.addEventListener('click', () => {
      if (!engine.isReady() || state.exportingVideo) return;
      state.singFeedback = '';
      const assembled = engine.assemble(state.inputText, state.singLang);
      if (!assembled.y.length) { state.singFeedback = emptyTextMsg(); render(); return; }
      const url = buildSecretUrl({
        text: state.inputText,
        lang: state.singLang,
        forest: state.forestEnabled,
        rainLevel: state.rainLevel,
      });
      if (!url) { state.singFeedback = emptyTextMsg(); render(); return; }
      state.qrUrl = url;
      try {
        state.qrMatrix = encodeQrMatrix(url);
        state.qrError = '';
      } catch (err) {
        state.qrMatrix = null;
        state.qrError = (err && err.message) || 'Не вдалося згенерувати QR-код.';
      }
      state.qrModalOpen = true;
      render();
    });

    btnCloseQr.addEventListener('click', () => { state.qrModalOpen = false; render(); });
    qrModal.addEventListener('click', (e) => { if (e.target === qrModal) { state.qrModalOpen = false; render(); } });
    btnSaveQr.addEventListener('click', async () => {
      if (!state.qrMatrix) return;
      const blob = await renderQrPngBlob(state.qrMatrix, 768);
      const rnd = Math.floor(1000 + Math.random() * 9000);
      downloadBlob(blob, `solovey_qr_${rnd}.png`);
    });
    btnCopyQrLink.addEventListener('click', async () => {
      if (await copyToClipboard(state.qrUrl)) {
        btnCopyQrLink.innerHTML = ICONS.check;
        setTimeout(() => { btnCopyQrLink.innerHTML = ICONS.copyLink; }, 1800);
      }
    });

    optPortrait.addEventListener('click', () => { state.videoOrientation = 'portrait'; renderVideoModal(); });
    optLandscape.addEventListener('click', () => { state.videoOrientation = 'landscape'; renderVideoModal(); });
    qualityBtns.forEach((b) => b.addEventListener('click', () => { state.videoQuality = b.dataset.quality; renderVideoModal(); }));

    function closeOrCancelVideo() {
      if (state.exportingVideo && state.videoAbort) state.videoAbort.abort();
      clearReadyVideo();
      state.videoModalOpen = false;
      render();
    }
    btnCloseVideo.addEventListener('click', closeOrCancelVideo);
    btnCancelVideo.addEventListener('click', closeOrCancelVideo);
    videoModal.addEventListener('click', (e) => { if (e.target === videoModal) closeOrCancelVideo(); });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (state.qrModalOpen) { state.qrModalOpen = false; render(); }
        else if (state.videoModalOpen) closeOrCancelVideo();
        else if (state.modalOpen) { state.modalOpen = false; render(); }
      }
    });

    btnVideoReset.addEventListener('click', () => { clearReadyVideo(); renderVideoModal(); });
    btnDownloadVideo.addEventListener('click', () => {
      if (state.readyVideo) downloadBlob(state.readyVideo.blob, state.readyVideo.filename);
    });
    btnShareVideo.addEventListener('click', async () => {
      const rv = state.readyVideo;
      if (!rv) return;
      state.videoShareNote = '';
      renderVideoModal();
      const shareMime = rv.ext === 'mp4' ? 'video/mp4' : 'video/webm';
      try {
        const file = new File([rv.blob], rv.filename, { type: shareMime });
        await navigator.share({ files: [file], title: 'Соловейко' });
      } catch (err) {
        if (!err || err.name !== 'AbortError') {
          state.videoShareNote = 'Не вдалося відкрити меню надсилання. Можна завантажити файл.';
          renderVideoModal();
        }
      }
    });

    btnStartVideo.addEventListener('click', async () => {
      if (!engine.isReady() || state.exportingVideo) return;
      clearReadyVideo();
      const assembled = await buildOutputSignal();
      if (!assembled.y.length) {
        state.videoModalOpen = false;
        state.singFeedback = emptyTextMsg();
        render(); return;
      }
      const ac = new AbortController();
      state.videoAbort = ac;
      state.exportingVideo = true;
      state.videoFrac = 0; state.videoElapsedSec = 0;
      state.videoTotalSec = assembled.y.length / engine.getSampleRate() + 0.35;
      render();

      try {
        const result = await exportNightingaleVideo({
          ctx: engine.getAudioContext(),
          signal: assembled.y,
          orientation: state.videoOrientation,
          quality: state.videoQuality,
          onProgress: (f, el, tot) => {
            state.videoFrac = f; state.videoElapsedSec = el; state.videoTotalSec = tot;
            renderVideoModal();
          },
          abortSignal: ac.signal,
        });
        const filename = makeExportFilename(result.ext);
        const shareMime = result.ext === 'mp4' ? 'video/mp4' : 'video/webm';
        let canShare = false;
        try {
          const probeFile = new File([result.blob], filename, { type: shareMime });
          canShare = typeof navigator.share === 'function' && (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [probeFile] }));
        } catch {
          canShare = false;
        }
        state.readyVideo = {
          blob: result.blob,
          ext: result.ext,
          filename,
          previewUrl: URL.createObjectURL(result.blob),
          canShare,
        };
      } catch (err) {
        if (err && err.name === 'AbortError') {
          if (err.message && err.message.includes('вкладку')) state.singFeedback = err.message;
        } else {
          state.singFeedback = (err && err.message) || 'Не вдалося зберегти відео.';
        }
        state.videoModalOpen = false;
      } finally {
        state.videoAbort = null;
        state.exportingVideo = false;
        state.videoFrac = 0; state.videoElapsedSec = 0;
        render();
      }
    });

    // Boot score loading: silent ./solovey-score.json -> IndexedDB -> interactive fallback
    (async () => {
      render();
      try {
        const res = await fetch('./solovey-score.json', { cache: 'no-cache' });
        if (res.ok) {
          const data = await res.json();
          if (data && data.t) { await buildLibrary(data, 'server'); return; }
        }
      } catch { /* ignore */ }

      const cached = await loadCachedScore();
      if (cached) { await buildLibrary(cached.score, 'cached'); return; }

      state.engineState = 'needs-score';
      render();
    })();
  });
})();
