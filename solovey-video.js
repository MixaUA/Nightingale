(() => {
  'use strict';

  const S = (window.Solovey = window.Solovey || {});
  const { ART } = S;

  const VIDEO_PRESETS = {
    high: { shortSide: 1080, longSide: 1920, fps: 30, videoBitsPerSecond: 4500000 },
    medium: { shortSide: 720, longSide: 1280, fps: 24, videoBitsPerSecond: 2200000 },
    fast: { shortSide: 480, longSide: 854, fps: 20, videoBitsPerSecond: 1200000 },
  };

  const PLANT_SWAY = [
    { period: 2.6, phase: -0.7, ampDeg: 1.5 },
    { period: 2.0, phase: -1.3, ampDeg: 2.3 },
    { period: 2.7, phase: -2.1, ampDeg: 1.5 },
    { period: 1.9, phase: -0.4, ampDeg: 2.2 },
    { period: 2.3, phase: -1.7, ampDeg: 2.5 },
  ];

  function parseOriginInScene(part) {
    const [vx, vy, vw, vh] = part.viewBox.split(/\s+/).map(Number);
    if (!part.origin) return { x: vx + vw / 2, y: vy + vh / 2 };
    const [px, py] = part.origin.split(/\s+/).map((s) => parseFloat(s) / 100);
    return { x: vx + vw * px, y: vy + vh * py };
  }

  function noteOpacity(tSec, idx) {
    const p = tSec - idx * 0.8;
    if (p < 0) return 0;
    const u = (p % 3.2) / 3.2;
    if (u < 0.07) { const x = u / 0.07; return 1 - (1 - x) * (1 - x); }
    if (u < 0.56) return 1 - (u - 0.07) / 0.49;
    return 0;
  }

  function pickSupportedMime() {
    if (typeof MediaRecorder === 'undefined') return null;
    const list = [
      { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
      { mimeType: 'video/mp4', ext: 'mp4' },
      { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
      { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
      { mimeType: 'video/webm', ext: 'webm' },
    ];
    for (const c of list) if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    return null;
  }

  function isVideoExportSupported() {
    return (
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
      pickSupportedMime() !== null
    );
  }

  async function exportNightingaleVideo({ ctx, signal, orientation, quality, uiLang = 'uk', onProgress, abortSignal }) {
    const isEn = uiLang === 'en';
    const format = pickSupportedMime();
    if (!format) throw new Error(isEn ? 'This browser does not support video recording.' : 'Цей браузер не підтримує запис відео.');
    await ctx.resume();

    let wakeLock = null;
    if ('wakeLock' in navigator && navigator.wakeLock && navigator.wakeLock.request) {
      try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* ignore */ }
    }

    const preset = VIDEO_PRESETS[quality];
    const W = orientation === 'portrait' ? preset.shortSide : preset.longSide;
    const H = orientation === 'portrait' ? preset.longSide : preset.shortSide;
    const FPS = preset.fps;

    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d');
    if (!g) {
      if (wakeLock) wakeLock.release().catch(() => {});
      throw new Error(isEn ? 'Failed to prepare video canvas.' : 'Не вдалося підготувати відео.');
    }

    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = W; bgCanvas.height = H;
    const bg = bgCanvas.getContext('2d');

    const birdPath = new Path2D(ART.BIRD_PATH);
    const hillsPaths = ART.HILLS_PATHS.map((d) => new Path2D(d));
    const beakPath = new Path2D(ART.BEAK_DEF.d);
    const plantItems = ART.PLANTS_DEF.map((p, idx) => ({
      path: new Path2D(p.d),
      pivot: parseOriginInScene(p),
      sway: PLANT_SWAY[idx] || PLANT_SWAY[0],
    }));
    const noteItems = ART.NOTES_DEF.map((n, idx) => ({ path: new Path2D(n.d), idx }));

    const captionText = isEn ? 'Encrypted birdsong message' : 'Зашифроване звукове послання';
    const brandText = isEn ? 'SOLOVEYKO' : 'СОЛОВЕЙКО';

    let artScale, artTopPx, artLeftPx = 0, barX, barY, barW, barH;
    if (orientation === 'portrait') {
      artScale = W / ART.ART_WIDTH;
      const artHeightPx = ART.ART_HEIGHT * artScale;
      artTopPx = Math.round(H * 0.22);
      const horizonY = artTopPx + artHeightPx - 2;
      bg.fillStyle = '#F3D400'; bg.fillRect(0, 0, W, horizonY + 2);
      bg.fillStyle = '#000000'; bg.fillRect(0, horizonY, W, H - horizonY);
      barW = Math.round(W * 0.5); barX = Math.round((W - barW) / 2);
      barY = Math.round(H * 0.815); barH = Math.max(3, Math.round(H * 0.0032));
      bg.textAlign = 'center'; bg.textBaseline = 'middle';
      bg.fillStyle = 'rgba(255, 255, 255, 0.78)';
      bg.font = `500 ${Math.round(W * 0.032)}px Manrope, system-ui, sans-serif`;
      bg.fillText(captionText, W / 2, Math.round(H * 0.74));
      bg.fillStyle = 'rgba(255, 255, 255, 0.4)';
      bg.font = `600 ${Math.round(W * 0.025)}px Manrope, system-ui, sans-serif`;
      bg.fillText(brandText, W / 2, Math.round(H * 0.91));
    } else {
      const leftW = Math.round(W * 0.62);
      artScale = leftW / ART.ART_WIDTH;
      const artHeightPx = ART.ART_HEIGHT * artScale;
      artTopPx = Math.round((H - artHeightPx) * 0.56);
      const horizonY = artTopPx + artHeightPx - 2;
      bg.fillStyle = '#F3D400'; bg.fillRect(0, 0, leftW, horizonY + 2);
      bg.fillStyle = '#000000'; bg.fillRect(0, horizonY, leftW, H - horizonY);
      bg.fillRect(leftW, 0, W - leftW, H);
      const panelCenterX = leftW + (W - leftW) / 2;
      barW = Math.round((W - leftW) * 0.62); barX = Math.round(panelCenterX - barW / 2);
      barY = Math.round(H * 0.53); barH = Math.max(3, Math.round(H * 0.0045));
      bg.textAlign = 'center'; bg.textBaseline = 'middle';
      bg.fillStyle = 'rgba(255, 255, 255, 0.82)';
      bg.font = `500 ${Math.round(H * 0.032)}px Manrope, system-ui, sans-serif`;
      bg.fillText(captionText, panelCenterX, Math.round(H * 0.45));
      bg.fillStyle = 'rgba(255, 255, 255, 0.4)';
      bg.font = `600 ${Math.round(H * 0.024)}px Manrope, system-ui, sans-serif`;
      bg.fillText(brandText, panelCenterX, Math.round(H * 0.68));
    }

    bg.save();
    if (orientation === 'landscape') { bg.beginPath(); bg.rect(0, 0, Math.round(W * 0.62), H); bg.clip(); }
    bg.translate(artLeftPx, artTopPx); bg.scale(artScale, artScale);
    bg.fillStyle = '#FFFFFF';
    bg.beginPath(); bg.arc(ART.SUN_CIRCLE.cx, ART.SUN_CIRCLE.cy, ART.SUN_CIRCLE.r, 0, Math.PI * 2); bg.fill();
    bg.fillStyle = '#000000'; bg.fill(birdPath, 'evenodd');
    for (const hp of hillsPaths) bg.fill(hp, 'evenodd');
    bg.restore();
    bg.fillStyle = 'rgba(255, 255, 255, 0.16)';
    bg.fillRect(barX, barY, barW, barH);

    const audioDur = signal.length / ctx.sampleRate;
    const totalDur = audioDur + 0.35;

    const drawFrame = (tSec) => {
      const singing = tSec <= audioDur;
      g.drawImage(bgCanvas, 0, 0);
      g.save();
      if (orientation === 'landscape') { g.beginPath(); g.rect(0, 0, Math.round(W * 0.62), H); g.clip(); }
      g.translate(artLeftPx, artTopPx); g.scale(artScale, artScale);
      g.fillStyle = '#000000';

      for (const pl of plantItems) {
        const angleRad = (Math.sin(((2 * Math.PI) / pl.sway.period) * (tSec - pl.sway.phase)) * pl.sway.ampDeg * Math.PI) / 180;
        g.save();
        g.translate(pl.pivot.x, pl.pivot.y); g.rotate(angleRad); g.translate(-pl.pivot.x, -pl.pivot.y);
        g.fill(pl.path, 'evenodd');
        g.restore();
      }

      const beakDeg = singing ? 12 * (0.5 - 0.5 * Math.cos((2 * Math.PI * (tSec % 0.8)) / 0.8)) : 0;
      g.save();
      g.translate(ART.BEAK_PIVOT.x, ART.BEAK_PIVOT.y); g.rotate((beakDeg * Math.PI) / 180); g.translate(-ART.BEAK_PIVOT.x, -ART.BEAK_PIVOT.y);
      g.fill(beakPath, 'evenodd');
      g.restore();

      if (singing) {
        for (const nt of noteItems) {
          const op = noteOpacity(tSec, nt.idx);
          if (op > 0.01) {
            g.save(); g.globalAlpha = op; g.fill(nt.path, 'evenodd'); g.restore();
          }
        }
      }
      g.restore();

      const frac = Math.max(0, Math.min(1, tSec / totalDur));
      g.fillStyle = '#F3D400';
      g.fillRect(barX, barY, barW * frac, barH);
    };

    drawFrame(0);
    const canvasStream = canvas.captureStream(FPS);
    const dest = ctx.createMediaStreamDestination();
    const audioBuf = ctx.createBuffer(1, signal.length, ctx.sampleRate);
    audioBuf.copyToChannel(new Float32Array(signal), 0);
    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(dest);

    const combinedStream = new MediaStream([...canvasStream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const chunks = [];
    const recorder = new MediaRecorder(combinedStream, {
      mimeType: format.mimeType,
      videoBitsPerSecond: preset.videoBitsPerSecond,
      audioBitsPerSecond: 128000,
    });
    recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };

    return await new Promise((resolve, reject) => {
      let timer = 0, finished = false;
      const startAudioTime = ctx.currentTime + 0.05;

      const cleanup = () => {
        clearInterval(timer);
        try { src.stop(); } catch { /* ignore */ }
        src.disconnect(); dest.disconnect();
        canvasStream.getTracks().forEach((t) => t.stop());
        if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
        document.removeEventListener('visibilitychange', onVisChange);
        if (wakeLock) wakeLock.release().catch(() => {});
        wakeLock = null;
      };
      const finish = () => {
        if (finished) return;
        finished = true;
        cleanup();
        if (recorder.state !== 'inactive') recorder.stop();
      };
      const abortWith = (reason) => {
        if (finished) return;
        finished = true;
        cleanup();
        if (recorder.state !== 'inactive') {
          recorder.onstop = null;
          try { recorder.stop(); } catch { /* ignore */ }
        }
        reject(new DOMException(reason, 'AbortError'));
      };
      const onAbort = () => abortWith(isEn ? 'Recording canceled' : 'Запис скасовано');
      const onVisChange = () => {
        if (document.hidden) {
          abortWith(
            isEn
              ? 'Recording stopped because another tab was opened.'
              : 'Запис зупинено через перехід на іншу вкладку.'
          );
        }
      };

      if (abortSignal && abortSignal.aborted) { onAbort(); return; }
      if (abortSignal) abortSignal.addEventListener('abort', onAbort);
      document.addEventListener('visibilitychange', onVisChange);

      recorder.onerror = () => {
        if (finished) return;
        finished = true; cleanup();
        reject(new Error(isEn ? 'Video recording error.' : 'Помилка запису відео.'));
      };
      recorder.onstop = () => {
        if (abortSignal && abortSignal.aborted) return;
        const blob = new Blob(chunks, { type: format.mimeType });
        onProgress(1, totalDur, totalDur);
        resolve({ blob, ext: format.ext, mimeType: format.mimeType });
      };

      recorder.start(250);
      src.start(startAudioTime);
      timer = setInterval(() => {
        const elapsed = Math.max(0, ctx.currentTime - startAudioTime);
        drawFrame(elapsed);
        onProgress(Math.min(0.99, elapsed / totalDur), Math.min(elapsed, totalDur), totalDur);
        if (elapsed >= totalDur) finish();
      }, Math.round(1000 / FPS));
    });
  }

  Object.assign(S, {
    isVideoExportSupported,
    exportNightingaleVideo,
  });
})();
