(() => {
  'use strict';

  const S = (window.Solovey = window.Solovey || {});
  const { MAP, SEP, EN_TO_UK, IS_EN_LETTER, IS_UK_LETTER, detectTextScript, RAIN_B64, MAX_RAIN_LEVEL, DEFAULT_RAIN_LEVEL, sy, ub64, yieldUi } = S;

  const M = 24;
  const NFFT = 1024;
  const HOPS = 0.02;
  const FMIN = 1000;
  const FMAX = 7000;
  const TRIM_DB = 35;
  const FLOOR_DB = 42;
  const BAND = 0.25;
  const HOP = 0.005;
  const WIN = 0.01;
  const NOISE_DB = 12;
  const REJECT_RATIO = 1.4;
  const PAD = 0.1;
  const ACCEPT_DIST_MAX = 25;
  const DUR_MAX = 1.7;
  const DTW_LAM = 0.25;
  const LIVE_SEC = 40;
  const PRM = { gap: 1200, depth: 35, hp: 1000, lp: 7000, tgt: -15, pmax: 0.5, boost: 12 };
  const HP_Q = [0.5412, 1.3066];

  const HANN = new Float32Array(NFFT);
  for (let i = 0; i < NFFT; i++) {
    HANN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (NFFT - 1));
  }

  // ===== DSP Helpers =====
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let b = n >> 1;
      for (; j & b; b >>= 1) j ^= b;
      j ^= b;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const a = (-2 * Math.PI) / len;
      const wr = Math.cos(a);
      const wi = Math.sin(a);
      const h = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let j = 0; j < h; j++) {
          const u = i + j, v = u + h;
          const vr = re[v] * cr - im[v] * ci;
          const vi = re[v] * ci + im[v] * cr;
          re[v] = re[u] - vr; im[v] = im[u] - vi;
          re[u] += vr; im[u] += vi;
          const t = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = t;
        }
      }
    }
  }

  function buildBank(sr) {
    const h2m = (f) => 2595 * Math.log10(1 + f / 700);
    const m2h = (m) => 700 * (Math.pow(10, m / 2595) - 1);
    const fmax = Math.min(FMAX, (sr / 2) * 0.95);
    const m0 = h2m(FMIN), m1 = h2m(fmax);
    const pts = [];
    for (let i = 0; i < M + 2; i++) pts.push(m2h(m0 + ((m1 - m0) * i) / (M + 1)));
    const bins = NFFT / 2 + 1;
    const bk = [];
    for (let m = 0; m < M; m++) {
      const l = pts[m], c = pts[m + 1], r = pts[m + 2];
      const k0 = Math.max(0, Math.floor((l * NFFT) / sr));
      const k1 = Math.min(bins - 1, Math.ceil((r * NFFT) / sr));
      const w = new Float32Array(k1 - k0 + 1);
      for (let k = k0; k <= k1; k++) {
        const f = (k * sr) / NFFT;
        w[k - k0] = Math.max(0, f <= c ? (f - l) / (c - l) : (r - f) / (r - c));
      }
      bk.push({ k0, w });
    }
    return bk;
  }

  function features(x, sr, bank) {
    const hop = Math.round(HOPS * sr);
    const nf = Math.floor((x.length - NFFT) / hop) + 1;
    if (nf < 3) return null;

    const re = new Float32Array(NFFT);
    const im = new Float32Array(NFFT);
    const pw = new Float32Array(NFFT / 2 + 1);
    const mel = new Float32Array(nf * M);
    const tot = new Float32Array(nf);

    for (let f = 0; f < nf; f++) {
      const o = f * hop;
      for (let i = 0; i < NFFT; i++) {
        re[i] = x[o + i] * HANN[i];
        im[i] = 0;
      }
      fft(re, im);
      for (let k = 0; k <= NFFT / 2; k++) pw[k] = re[k] * re[k] + im[k] * im[k];
      let sum = 0;
      for (let m = 0; m < M; m++) {
        const b = bank[m];
        let s = 0;
        for (let k = 0; k < b.w.length; k++) s += b.w[k] * pw[b.k0 + k];
        mel[f * M + m] = 10 * Math.log10(s + 1e-12);
        sum += s;
      }
      tot[f] = 10 * Math.log10(sum + 1e-12);
    }

    let mx = -Infinity;
    for (let f = 0; f < nf; f++) if (tot[f] > mx) mx = tot[f];
    const noise = Array.from(tot).sort((a, b) => a - b)[Math.floor(nf * 0.2)];

    let a = 0, z = nf - 1;
    const trim = (t) => {
      a = 0; while (a < nf && tot[a] < t) a++;
      z = nf - 1; while (z > a && tot[z] < t) z--;
      return z - a + 1;
    };
    let n = trim(Math.max(mx - TRIM_DB, noise + 10));
    if (n < 3) n = trim(mx - TRIM_DB);
    if (n < 3) return null;

    let mm = -Infinity;
    for (let i = a * M; i < (z + 1) * M; i++) if (mel[i] > mm) mm = mel[i];

    const floor = mm - FLOOR_DB;
    const out = new Float32Array(n * M);
    const mean = new Float32Array(M);

    for (let f = 0; f < n; f++) {
      for (let m = 0; m < M; m++) {
        const v = Math.max(mel[(a + f) * M + m], floor);
        out[f * M + m] = v;
        mean[m] += v / n;
      }
    }

    for (let f = 0; f < n; f++) {
      for (let m = 0; m < M; m++) out[f * M + m] -= mean[m];
    }
    return { f: out, n };
  }

  function dtw(a, b) {
    const n = a.n, m = b.n;
    if (n > 2.5 * m || m > 2.5 * n) return 1e6;
    const band = Math.max(Math.abs(n - m), Math.ceil(BAND * Math.max(n, m)));
    let prev = new Float64Array(m + 1).fill(Infinity);
    let cur = new Float64Array(m + 1);
    prev[0] = 0;
    for (let i = 1; i <= n; i++) {
      cur.fill(Infinity);
      const lo = Math.max(1, i - band);
      const hi = Math.min(m, i + band);
      const ao = (i - 1) * M;
      for (let j = lo; j <= hi; j++) {
        const bo = (j - 1) * M;
        let d = 0;
        for (let q = 0; q < M; q++) {
          const t = a.f[ao + q] - b.f[bo + q];
          d += t < 0 ? t * t : DTW_LAM * t * t;
        }
        d /= M;
        cur[j] = d + Math.min(prev[j], prev[j - 1], cur[j - 1]);
      }
      const t = prev; prev = cur; cur = t;
    }
    return prev[m] / (n + m);
  }

  async function envelope(x, sr) {
    const h = Math.round(HOP * sr);
    const w = Math.round(WIN * sr);
    const n = Math.max(0, Math.floor((x.length - w) / h) + 1);
    const e = new Float32Array(n);
    let ts = performance.now();
    for (let i = 0; i < n; i++) {
      let s = 0;
      const o = i * h;
      for (let j = 0; j < w; j++) {
        const v = x[o + j];
        s += v * v;
      }
      e[i] = 10 * Math.log10(s / w + 1e-12);
      if ((i & 127) === 127 && performance.now() - ts > 6) {
        await yieldUi();
        ts = performance.now();
      }
    }
    return e;
  }

  async function bandpass(x, sr, hp, lp) {
    if (!(hp > 0) && !(lp > 0)) return x;
    const oc = new OfflineAudioContext(1, x.length, sr);
    const s = oc.createBufferSource();
    const b = oc.createBuffer(1, x.length, sr);
    b.copyToChannel(new Float32Array(x), 0);
    s.buffer = b;
    let node = s;
    if (hp > 0) {
      for (const q of HP_Q) {
        const fl = oc.createBiquadFilter();
        fl.type = 'highpass';
        fl.frequency.value = hp;
        fl.Q.value = 20 * Math.log10(q);
        node.connect(fl);
        node = fl;
      }
    }
    if (lp > 0 && lp < sr * 0.45) {
      const fl = oc.createBiquadFilter();
      fl.type = 'lowpass';
      fl.frequency.value = lp;
      fl.Q.value = 20 * Math.log10(Math.SQRT1_2);
      node.connect(fl);
      node = fl;
    }
    node.connect(oc.destination);
    s.start();
    return new Float32Array((await oc.startRendering()).getChannelData(0));
  }

  async function findKneesFiltered(flt, sr, p) {
    const e = await envelope(flt, sr);
    const h = Math.round(HOP * sr);
    const w = Math.round(WIN * sr);
    let ref = -Infinity;
    for (const v of e) if (v > ref) ref = v;
    const noise = Array.from(e).sort((a, b) => a - b)[Math.floor(e.length * 0.2)] || -120;
    const thr = Math.max(ref - p.depth, noise + NOISE_DB);
    const kn = [];
    let k = null;
    let gs = -1;

    for (let i = 0; i < e.length; i++) {
      if (e[i] >= thr) {
        if (!k) {
          k = { s: i, e: i, dip: 0 };
          kn.push(k);
        } else {
          if (gs >= 0) {
            const ms = (i - gs + 1) * HOP * 1000;
            if (ms >= p.gap) {
              k = { s: i, e: i, dip: 0 };
              kn.push(k);
              gs = -1;
              continue;
            }
            if (ms > k.dip) k.dip = ms;
          }
          k.e = i;
        }
        gs = -1;
      } else if (k && gs < 0) {
        gs = i;
      }
    }
    return {
      kn: kn.map((q) => ({ ss: q.s * h, se: Math.min(flt.length, q.e * h + w), dip: q.dip })),
      thr,
      ref,
    };
  }

  function lvl(y, sr) {
    let pk = 0;
    for (let i = 0; i < y.length; i++) {
      const a = Math.abs(y[i]);
      if (a > pk) pk = a;
    }
    const w = Math.round(0.05 * sr);
    let r = -Infinity;
    for (let o = 0; o + w <= y.length; o += w) {
      let s = 0;
      for (let j = 0; j < w; j++) s += y[o + j] * y[o + j];
      const d = 10 * Math.log10(s / w + 1e-12);
      if (d > r) r = d;
    }
    return { pk, r50: r };
  }

  function applyLookAheadLimiter(x, sr, ceiling = 0.82) {
    const n = x.length;
    if (n === 0) return x;
    const L = Math.max(8, Math.round(0.004 * sr));
    const relCoef = Math.exp(-1 / (0.055 * sr));
    const rel = new Float32Array(n);
    let gHold = 1;
    for (let i = 0; i < n; i++) {
      const ax = Math.abs(x[i]);
      const req = ax > ceiling ? ceiling / (ax + 1e-12) : 1;
      gHold = req < gHold ? req : 1 - relCoef * (1 - gHold);
      rel[i] = gHold;
    }
    const hold = new Float32Array(n);
    const dq = new Int32Array(n);
    let head = 0, tail = 0, r = 0;
    for (let i = 0; i < n; i++) {
      const end = Math.min(n - 1, i + L);
      while (r <= end) {
        const v = rel[r];
        while (tail > head && rel[dq[tail - 1]] >= v) tail--;
        dq[tail++] = r;
        r++;
      }
      while (head < tail && dq[head] < i) head++;
      hold[i] = rel[dq[head]];
    }
    const out = new Float32Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += hold[i];
      if (i >= L) sum -= hold[i - L];
      const avg = i >= L ? sum / L : (sum + (L - 1 - i)) / L;
      out[i] = x[i] * Math.min(avg, rel[i]);
    }
    return out;
  }

  function masterOutputKnee(rawKnee, sr) {
    const CEIL = 0.85;
    const TARGET_RMS_DB = -13.5;
    const MAX_GAIN_DB = 10;
    const v1 = lvl(rawKnee, sr);
    const g1 = Math.min(
      Math.pow(10, (TARGET_RMS_DB - v1.r50) / 20),
      CEIL / (v1.pk + 1e-9),
      Math.pow(10, MAX_GAIN_DB / 20)
    );
    const safeGain = g1 > 0 && isFinite(g1) ? g1 : 1;
    const scaled = new Float32Array(rawKnee.length);
    for (let i = 0; i < rawKnee.length; i++) scaled[i] = rawKnee[i] * safeGain;
    return scaled;
  }

  // ===== Real Woodland Rain Ambience =====
  function rainLevelToGain(level) {
    const clamped = Math.max(0, Math.min(MAX_RAIN_LEVEL, level));
    if (clamped <= 0) return 0;
    return Math.pow(clamped / MAX_RAIN_LEVEL, 1.7) * 0.398107;
  }
  const forestLoopCache = new Map();
  const forestPending = new Map();

  function smoothRainLoopEdge(samples, sr) {
    const fade = Math.min(Math.round(0.004 * sr), Math.floor(samples.length / 16));
    if (fade < 4) return samples;
    const out = new Float32Array(samples);
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      out[i] = samples[i] * Math.sin(k * Math.PI * 0.5) + samples[samples.length - fade + i] * Math.cos(k * Math.PI * 0.5);
    }
    return out;
  }

  async function decodeRainLoop(ctx) {
    const sr = ctx.sampleRate;
    if (forestLoopCache.has(sr)) return forestLoopCache.get(sr);
    if (forestPending.has(sr)) return forestPending.get(sr);
    const job = (async () => {
      try {
        let arr;
        if (RAIN_B64) {
          arr = ub64(RAIN_B64).buffer;
        } else {
          const res = await fetch('./assets/aistudio/rain_Cplus_64k_ca4f4fee.webm', { cache: 'force-cache' });
          if (!res.ok) return null;
          arr = await res.arrayBuffer();
        }
        const audioBuf = await ctx.decodeAudioData(arr.slice(0));
        const mono = new Float32Array(audioBuf.length);
        for (let c = 0; c < audioBuf.numberOfChannels; c++) {
          const ch = audioBuf.getChannelData(c);
          for (let i = 0; i < audioBuf.length; i++) mono[i] += ch[i] / audioBuf.numberOfChannels;
        }
        const smoothed = smoothRainLoopEdge(mono, sr);
        forestLoopCache.set(sr, smoothed);
        return smoothed;
      } catch {
        return null;
      } finally {
        forestPending.delete(sr);
      }
    })();
    forestPending.set(sr, job);
    return job;
  }

  function getCachedRainAmbienceLoop(sr) {
    return forestLoopCache.get(sr) || null;
  }

  function getRainAmbienceLoop(ctx) {
    return decodeRainLoop(ctx);
  }

  function preloadForestAmbience(ctx) {
    void decodeRainLoop(ctx);
  }

  async function mixForestAmbience(song, ctx, level = DEFAULT_RAIN_LEVEL) {
    const gain = rainLevelToGain(level);
    if (!song.length || gain <= 0) return song;
    const loop = await decodeRainLoop(ctx);
    if (!loop || !loop.length) return song;
    const sr = ctx.sampleRate;
    const out = new Float32Array(song.length);
    const fadeIn = Math.min(Math.round(0.22 * sr), Math.floor(song.length / 3));
    const fadeOut = Math.min(Math.round(0.35 * sr), Math.floor(song.length / 3));
    for (let i = 0; i < song.length; i++) {
      let env = 1;
      if (i < fadeIn) env = Math.sin((Math.PI * 0.5 * i) / Math.max(1, fadeIn));
      else if (i >= song.length - fadeOut) env = Math.sin((Math.PI * 0.5 * (song.length - 1 - i)) / Math.max(1, fadeOut));
      out[i] = song[i] + loop[i % loop.length] * gain * env;
    }
    return applyLookAheadLimiter(out, sr, 0.88);
  }

  function resampleLinear(input, fromSr, toSr) {
    if (fromSr === toSr || input.length === 0) return input;
    const ratio = fromSr / toSr;
    const outLen = Math.max(1, Math.round(input.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = input[idx] ?? 0;
      const b = input[Math.min(input.length - 1, idx + 1)] ?? a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  function readLines(d, n, maxAmp, fade) {
    const u = ub64(d);
    const dv = new DataView(u.buffer);
    const tr = [];
    let off = 0;
    for (let k = 0; k < n; k++) {
      const pn = dv.getUint16(off, true); off += 2;
      let fr = dv.getInt32(off, true); off += 4;
      const F = [], Q = [], A = [];
      for (let i = 0; i < pn; i++) {
        fr += dv.getUint8(off); off += 1;
        F.push(fr);
        Q.push(dv.getUint16(off, true) / 4); off += 2;
        A.push(maxAmp * Math.pow(10, dv.getInt16(off, true) / 100 / 20)); off += 2;
      }
      F.unshift(F[0] - fade); Q.unshift(Q[0]); A.unshift(0);
      F.push(F[F.length - 1] + fade); Q.push(Q[Q.length - 1]); A.push(0);
      tr.push({ fr: F, fq: Q, am: A });
    }
    return tr;
  }

  async function synthKnee(tr, len, fx, sc, sr, pause) {
    const out = new Float32Array(len);
    const thr = fx.compThresh * sc.maxAmp;
    for (const t of tr) {
      const am = t.am.map((v, i) => {
        const q = v <= thr ? v : thr * Math.pow(v / thr, fx.compPower);
        const k = Math.max(0, Math.min(1, (t.fq[i] - (fx.brightHz - 1000)) / 2000));
        return q * (1 + (fx.brightGain - 1) * k * k * (3 - 2 * k));
      });
      let ph = 0;
      for (let p = 0; p < t.fr.length - 1; p++) {
        const s0 = t.fr[p] * sc.hop + sc.fft / 2;
        const s1 = t.fr[p + 1] * sc.hop + sc.fft / 2;
        const L = s1 - s0;
        for (let i = s0; i < s1; i++) {
          if (i < 0 || i >= len) continue;
          const u = (i - s0) / L;
          const f = t.fq[p] + (t.fq[p + 1] - t.fq[p]) * u;
          const a = am[p] + (am[p + 1] - am[p]) * u;
          ph += (2 * Math.PI * f) / sr;
          out[i] += a * Math.sin(ph);
        }
        if (pause) await pause();
      }
    }
    return out;
  }

  function makeIR(fx, sr) {
    const sec = Math.max(0.28, fx.roomSec || 0.28);
    const len = Math.max(1, Math.floor(sec * sr));
    const pre = Math.floor(0.012 * sr);
    const fadeIn = Math.max(1, Math.floor(0.018 * sr));
    const ir = new Float32Array(len);
    let seed = 12345, lp = 0;
    for (let i = pre; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const n = (seed / 4294967296) * 2 - 1;
      const t = (i - pre) / Math.max(1, len - pre);
      lp += Math.max(0.06, 0.35 * (1 - 0.82 * t)) * (n - lp);
      const onset = i - pre < fadeIn ? Math.sin((Math.PI * 0.5 * (i - pre)) / fadeIn) : 1;
      ir[i] = lp * onset * (1 - t) * Math.exp(-5.8 * t);
    }
    return ir;
  }

  async function roomify(dry, fx, sr) {
    const oc = new OfflineAudioContext(1, dry.length, sr);
    const b = oc.createBuffer(1, dry.length, sr);
    b.copyToChannel(new Float32Array(dry), 0);
    const s = oc.createBufferSource();
    s.buffer = b;
    const ir = makeIR(fx, sr);
    const ib = oc.createBuffer(1, ir.length, sr);
    ib.copyToChannel(new Float32Array(ir), 0);
    const cv = oc.createConvolver();
    cv.normalize = true;
    cv.buffer = ib;
    const w = oc.createGain();
    w.gain.value = fx.roomMix;

    const mixBus = oc.createGain();
    const subClean = oc.createBiquadFilter();
    subClean.type = 'highpass'; subClean.frequency.value = 180; subClean.Q.value = 0.7;

    s.connect(mixBus);
    s.connect(cv);
    cv.connect(w);
    w.connect(mixBus);
    mixBus.connect(subClean);
    subClean.connect(oc.destination);

    s.start();
    return new Float32Array((await oc.startRendering()).getChannelData(0));
  }

  function decim(ft) {
    const n = Math.floor(ft.n / 2);
    if (n < 3) return ft;
    const f = new Float32Array(n * M);
    for (let i = 0; i < n; i++) {
      for (let q = 0; q < M; q++) {
        f[i * M + q] = (ft.f[2 * i * M + q] + ft.f[(2 * i + 1) * M + q]) / 2;
      }
    }
    return { f, n };
  }

  const LIVE_WORKLET = `
class Cap extends AudioWorkletProcessor{
  constructor(){super();this.n=4096;this.b=new Float32Array(this.n);this.k=0}
  process(inputs){
    const c=inputs[0][0];if(!c)return true;
    for(let i=0;i<c.length;i++){this.b[this.k++]=c[i];if(this.k===this.n){const o=this.b;this.b=new Float32Array(this.n);this.k=0;this.port.postMessage(o,[o.buffer])}}
    return true;
  }
}
registerProcessor('cap',Cap);`;

  // ===== SoloveyEngine =====
  class SoloveyEngine {
    constructor() {
      this.ctx = null;
      this.bank = [];
      this.lib = null;
      this.syms = Object.keys(MAP);
      this.hasSep = false;
      this.playSrc = null;
      this.playGain = null;
      this.lv = null;
      this.liveStream = null;
      this.liveNode = null;
      this.liveSp = null;
      this.liveSrc = null;
      this.liveMute = null;
      this.workletReady = false;
      this.liveBusy = false;
      this.liveQ = Promise.resolve();
      this.liveBusyN = 0;
      this.wlLock = null;
      this.wlWant = false;
      this.onDecodedChar = null;
      this.onTelemetry = null;
      this.onMicLost = null;
      this.telemetryTimer = 0;
      this.HIST = new Uint16Array(640);
      this.playAmbSrc = null;
      this.playAmbToggleGain = null;
      this.playStartTime = 0;
      this.playDuration = 0;
    }

    getAudioContext() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        try {
          this.ctx = new AC({ latencyHint: 'playback', sampleRate: 48000 });
        } catch {
          this.ctx = new AC({ latencyHint: 'playback' });
        }
      }
      return this.ctx;
    }

    getSampleRate() { return this.getAudioContext().sampleRate; }
    isReady() { return this.lib !== null; }
    supportsSep() { return this.hasSep; }

    async buildFromScore(o, onProgress) {
      const ctx = this.getAudioContext();
      const targetSr = ctx.sampleRate;
      const scoreSr = o.sr || 48000;
      const p = PRM;

      this.bank = buildBank(targetSr);
      this.lib = null;

      const syms = Object.keys(MAP);
      const hasSep = !!(o.t && o.t[SEP]);
      if (hasSep) syms.push(SEP);
      this.syms = syms;
      this.hasSep = hasSep;

      const fx = o.fx;
      const sc = { fft: o.fft, hop: o.hop, maxAmp: o.maxAmp };
      const L = {};
      let bt = performance.now();
      const brk = async () => {
        if (performance.now() - bt > 8) {
          await yieldUi();
          bt = performance.now();
        }
      };

      for (let n = 0; n < syms.length; n++) {
        const s = syms[n];
        const t = o.t && o.t[s];
        if (!t) throw new Error(`У партитурі відсутній символ «${sy(s)}»`);

        const dry = await synthKnee(readLines(t.d, t.n, o.maxAmp, 2), t.len, fx, sc, scoreSr, brk);
        await brk();
        let y = await roomify(dry, fx, scoreSr);
        if (scoreSr !== targetSr) y = resampleLinear(y, scoreSr, targetSr);
        await brk();

        const fd = Math.round(0.02 * targetSr);
        for (let i = 0; i < fd && i < y.length; i++) {
          const k = i / fd;
          y[i] *= k;
          y[y.length - 1 - i] *= k;
        }

        const yPlay = masterOutputKnee(y, targetSr);

        const V = lvl(y, targetSr);
        await brk();
        let g = Math.min(Math.pow(10, (p.tgt - V.r50) / 20), p.pmax / (V.pk + 1e-9), Math.pow(10, p.boost / 20));
        if (!(g > 0 && isFinite(g))) g = 1;
        for (let i = 0; i < y.length; i++) y[i] *= g;
        await brk();

        const yFlt = await bandpass(y, targetSr, p.hp, p.lp);
        const { kn } = await findKneesFiltered(yFlt, targetSr, p);
        if (!kn.length) throw new Error(`У кліпі «${sy(s)}» не знайдено коліна`);

        let longest = kn[0];
        for (const q of kn) if (q.se - q.ss > longest.se - longest.ss) longest = q;

        const a = Math.max(0, longest.ss - Math.round(PAD * targetSr));
        const z = Math.min(yFlt.length, longest.se + Math.round(PAD * targetSr));
        const ft = features(yFlt.subarray(a, z), targetSr, this.bank);
        await brk();
        if (!ft) throw new Error(`Кліп «${sy(s)}» закороткий для розпізнавання`);

        const fts = [];
        for (let j = 1; j < 4; j++) {
          const f = features(yFlt.subarray(a + j * Math.round(targetSr * 0.005), z), targetSr, this.bank);
          if (f) fts.push(f);
          await brk();
        }

        L[s] = { idx: t.idx, y: yPlay, ft, fts };
        onProgress((n + 1) / syms.length);
        if (document.hidden) await yieldUi();
        else await new Promise((r) => setTimeout(r, 14));
        bt = performance.now();
      }
      this.lib = L;
    }

    normalizeInput(raw, lang = 'uk') {
      const clean = raw.toLowerCase().replace(/[ʼ’‘`´]/g, "'").replace(/[∼～˜]/g, SEP).replace(/\s+/g, ' ');
      const valid = [], display = [];
      const skipped = new Set();
      for (const ch of clean) {
        const mapped = lang === 'en' ? (ch === SEP ? SEP : EN_TO_UK[ch]) : ch;
        if (mapped && this.lib && this.lib[mapped]) {
          valid.push(mapped);
          display.push(ch);
        } else {
          skipped.add(ch);
        }
      }
      return { valid, display, skipped: Array.from(skipped) };
    }

    sanitizeUppercaseText(raw, lang = 'uk') {
      const pre = raw
        .replace(/[ʼ’‘`´]/g, "'")
        .replace(/[∼～˜]/g, SEP)
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/ {2,}/g, ' ');
      let out = '';
      const rejected = new Set();
      for (const ch of pre) {
        const low = ch.toLowerCase();
        let ok = false;
        if (lang === 'en') {
          const mapped = low === SEP ? SEP : EN_TO_UK[low];
          ok = !!mapped && (this.lib ? !!this.lib[mapped] : mapped === SEP || mapped in MAP);
        } else {
          ok = this.lib ? !!this.lib[low] : low in MAP;
        }
        if (ok) out += ch.toLocaleUpperCase(lang === 'en' ? 'en' : 'uk');
        else rejected.add(ch);
      }
      return { text: out, rejected: Array.from(rejected) };
    }

    sanitizeAutoText(raw) {
      const pre = raw
        .replace(/[ʼ’‘`´]/g, "'")
        .replace(/[∼～˜]/g, SEP)
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/ {2,}/g, ' ');
      let out = '';
      const rejected = new Set();
      for (const ch of pre) {
        const low = ch.toLowerCase();
        if (IS_EN_LETTER.test(low)) {
          const mapped = EN_TO_UK[low];
          const ok = !!mapped && (this.lib ? !!this.lib[mapped] : mapped in MAP);
          if (ok) out += ch.toLocaleUpperCase('en');
          else rejected.add(ch);
        } else if (low === SEP) {
          const ok = this.lib ? !!this.lib[SEP] : false;
          if (ok) out += SEP;
          else rejected.add(ch);
        } else if (low === ' ' || low === "'" || IS_UK_LETTER(low)) {
          const ok = this.lib ? !!this.lib[low] : low in MAP;
          if (ok) out += ch.toLocaleUpperCase('uk');
          else rejected.add(ch);
        } else {
          rejected.add(ch);
        }
      }
      return { text: out, rejected: Array.from(rejected) };
    }

    assemble(rawText, lang = 'auto') {
      if (!this.lib) throw new Error('Партитуру ще не завантажено');

      const effectiveLang =
        lang === 'auto'
          ? (() => {
              const s = detectTextScript(rawText);
              return s === 'en' ? 'en' : s === 'mixed' ? 'auto' : 'uk';
            })()
          : lang;

      let valid = [];
      let display = [];
      let skipped = [];

      if (effectiveLang === 'auto' && this.lib[SEP]) {
        const clean = rawText
          .toLowerCase()
          .replace(/[ʼ’‘`´]/g, "'")
          .replace(/[∼～˜]/g, SEP)
          .replace(/\s+/g, ' ');
        const skipSet = new Set();
        const runs = [];

        let firstLetterLang = 'uk';
        for (const ch of clean) {
          if (IS_EN_LETTER.test(ch)) { firstLetterLang = 'en'; break; }
          if (IS_UK_LETTER(ch)) { firstLetterLang = 'uk'; break; }
        }
        let curRun = { lang: firstLetterLang, items: [] };
        const flushRun = (trimTrailingSpaces) => {
          if (trimTrailingSpaces) {
            while (curRun.items.length > 0 && curRun.items[curRun.items.length - 1].disp === ' ') {
              curRun.items.pop();
            }
          }
          if (curRun.items.length > 0) runs.push(curRun);
        };

        for (const ch of clean) {
          if (ch === SEP) {
            flushRun(true);
            curRun = { lang: curRun.lang, items: [] };
            continue;
          }
          if (IS_EN_LETTER.test(ch)) {
            const mapped = EN_TO_UK[ch];
            if (mapped && this.lib[mapped]) {
              if (curRun.lang !== 'en') {
                flushRun(true);
                curRun = { lang: 'en', items: [] };
              }
              curRun.items.push({ sym: mapped, disp: ch });
            } else {
              skipSet.add(ch);
            }
          } else if (IS_UK_LETTER(ch)) {
            if (this.lib[ch]) {
              if (curRun.lang !== 'uk') {
                flushRun(true);
                curRun = { lang: 'uk', items: [] };
              }
              curRun.items.push({ sym: ch, disp: ch });
            } else {
              skipSet.add(ch);
            }
          } else if (ch === ' ' || ch === "'") {
            if (ch === ' ' && curRun.items.length === 0) continue;
            if (this.lib[ch]) curRun.items.push({ sym: ch, disp: ch });
            else skipSet.add(ch);
          } else {
            skipSet.add(ch);
          }
        }
        flushRun(true);
        skipped = Array.from(skipSet);

        if (runs.length > 0) {
          for (let r = 0; r < runs.length; r++) {
            const run = runs[r];
            if (r === 0) {
              if (run.lang === 'en') { valid.push(SEP); display.push(SEP); }
            } else {
              valid.push(SEP); display.push(SEP);
              if (run.lang === 'en') { valid.push(SEP); display.push(SEP); }
            }
            for (const it of run.items) { valid.push(it.sym); display.push(it.disp); }
          }
          if (valid.length > 0 && valid[valid.length - 1] !== SEP) {
            valid.push(SEP);
            display.push(SEP);
          }
        }
      } else {
        const singleLang = effectiveLang === 'en' ? 'en' : 'uk';
        const norm = this.normalizeInput(rawText, singleLang);
        valid = norm.valid;
        display = norm.display;
        skipped = norm.skipped;
        if (valid.length) {
          if (singleLang === 'en' && this.lib[SEP] && valid[0] !== SEP) { valid.unshift(SEP); display.unshift(SEP); }
          if (this.lib[SEP] && valid[valid.length - 1] !== SEP) { valid.push(SEP); display.push(SEP); }
        }
      }

      if (!valid.length) return { y: new Float32Array(0), segments: [], encodedText: '', skipped };

      let totalLen = 0;
      for (const c of valid) totalLen += this.lib[c].y.length;
      const y = new Float32Array(totalLen);
      const segments = [];
      const sr = this.getSampleRate();
      let offset = 0;
      for (let i = 0; i < valid.length; i++) {
        const c = valid[i], clip = this.lib[c].y;
        segments.push({ sym: display[i], t0: offset / sr, t1: (offset + clip.length) / sr });
        y.set(clip, offset);
        offset += clip.length;
      }
      return { y, segments, encodedText: display.join(''), skipped };
    }

    attachAmbienceSource(ctx, loop, initialGain, startTime, endTime) {
      if (!this.playGain) return null;
      const now = ctx.currentTime;
      if (endTime - now <= 0.04) return null;
      if (this.playAmbSrc) {
        try { this.playAmbSrc.stop(); } catch { /* ignore */ }
        this.playAmbSrc = null;
        this.playAmbToggleGain = null;
      }
      const ambBuf = ctx.createBuffer(1, loop.length, ctx.sampleRate);
      ambBuf.copyToChannel(new Float32Array(loop), 0);
      const ambSrc = ctx.createBufferSource();
      ambSrc.buffer = ambBuf;
      ambSrc.loop = true;

      const toggleGain = ctx.createGain();
      toggleGain.gain.setValueAtTime(Math.max(0, initialGain), now);

      const envGain = ctx.createGain();
      const fadeInEnd = Math.min(endTime, startTime + 0.22);
      const fadeOutStart = Math.max(fadeInEnd, endTime - 0.35);
      if (now <= startTime + 0.01) {
        envGain.gain.setValueAtTime(0, startTime);
        envGain.gain.linearRampToValueAtTime(1, fadeInEnd);
      } else if (now < fadeOutStart) {
        envGain.gain.setValueAtTime(1, now);
      } else {
        const frac = Math.max(0, (endTime - now) / Math.max(0.01, endTime - fadeOutStart));
        envGain.gain.setValueAtTime(frac, now);
      }
      if (now < fadeOutStart) envGain.gain.setValueAtTime(1, fadeOutStart);
      envGain.gain.linearRampToValueAtTime(0, endTime);

      ambSrc.connect(toggleGain);
      toggleGain.connect(envGain);
      envGain.connect(this.playGain);

      this.playAmbSrc = ambSrc;
      this.playAmbToggleGain = toggleGain;
      ambSrc.start(Math.max(startTime, now));
      ambSrc.stop(endTime + 0.02);
      return toggleGain;
    }

    setLiveAmbience(targetGain, loop) {
      if (!this.playSrc || !this.playGain || !this.ctx) return;
      const g = Math.max(0, targetGain);
      const ctx = this.ctx, now = ctx.currentTime;
      if (this.playAmbToggleGain) {
        this.playAmbToggleGain.gain.cancelScheduledValues(now);
        this.playAmbToggleGain.gain.setValueAtTime(this.playAmbToggleGain.gain.value, now);
        this.playAmbToggleGain.gain.setTargetAtTime(g, now, 0.035);
      } else if (g > 0 && loop && loop.length > 0) {
        const toggleGain = this.attachAmbienceSource(ctx, loop, 0, this.playStartTime, this.playStartTime + this.playDuration);
        if (toggleGain) {
          toggleGain.gain.setValueAtTime(0, now);
          toggleGain.gain.setTargetAtTime(g, now, 0.035);
        }
      }
    }

    async playSignal(y, volume, onProgress, onEnded, ambience) {
      this.stopPlayback();
      const ctx = this.getAudioContext();
      await ctx.resume();
      const buf = ctx.createBuffer(1, y.length, ctx.sampleRate);
      buf.copyToChannel(new Float32Array(y), 0);

      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0.05, Math.min(1, volume));
      src.buffer = buf;
      src.connect(gain);
      gain.connect(ctx.destination);

      const t0 = ctx.currentTime;
      const dur = y.length / ctx.sampleRate;
      this.playSrc = src;
      this.playGain = gain;
      this.playStartTime = t0;
      this.playDuration = dur;

      if (ambience && ambience.loop && ambience.loop.length > 0) {
        this.attachAmbienceSource(ctx, ambience.loop, ambience.gain, t0, t0 + dur);
      }

      let rafId = 0;
      const tick = () => {
        if (this.playSrc !== src) return;
        onProgress(ctx.currentTime - t0);
        rafId = requestAnimationFrame(tick);
      };
      src.onended = () => {
        cancelAnimationFrame(rafId);
        if (this.playSrc === src) {
          this.playSrc = null;
          this.playGain = null;
          if (this.playAmbSrc) {
            try { this.playAmbSrc.stop(); } catch { /* ignore */ }
            this.playAmbSrc = null;
          }
          this.playAmbToggleGain = null;
          onEnded();
        }
      };
      src.start(t0);
      rafId = requestAnimationFrame(tick);
    }

    stopPlayback() {
      if (this.playSrc) {
        const s = this.playSrc;
        this.playSrc = null;
        try { s.stop(); } catch { /* ignore */ }
      }
      if (this.playAmbSrc) {
        const a = this.playAmbSrc;
        this.playAmbSrc = null;
        try { a.stop(); } catch { /* ignore */ }
      }
      this.playAmbToggleGain = null;
    }

    toWavBytes(y) {
      const sr = this.getSampleRate();
      const buf = new ArrayBuffer(44 + y.length * 2);
      const d = new DataView(buf);
      const writeStr = (o, t) => { for (let i = 0; i < t.length; i++) d.setUint8(o + i, t.charCodeAt(i)); };
      writeStr(0, 'RIFF'); d.setUint32(4, 36 + y.length * 2, true);
      writeStr(8, 'WAVEfmt '); d.setUint32(16, 16, true);
      d.setUint16(20, 1, true); d.setUint16(22, 1, true);
      d.setUint32(24, sr, true); d.setUint32(28, sr * 2, true);
      d.setUint16(32, 2, true); d.setUint16(34, 16, true);
      writeStr(36, 'data'); d.setUint32(40, y.length * 2, true);
      for (let i = 0; i < y.length; i++) {
        const v = Math.max(-1, Math.min(1, y[i]));
        d.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(v * 32768))), true);
      }
      return new Uint8Array(buf);
    }

    async extractMediaElementAudio(ctx, file) {
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.preload = 'auto';
      video.playsInline = true;
      video.muted = false;
      video.volume = 1;
      video.src = url;

      return await new Promise((resolve, reject) => {
        let srcNode = null, workletNode = null, spNode = null, muteGain = null;
        let settled = false, flushTimer = 0, timeoutTimer = 0;
        const chunks = [];

        const cleanup = () => {
          clearTimeout(flushTimer); clearTimeout(timeoutTimer);
          try { video.pause(); } catch { /* ignore */ }
          video.removeAttribute('src'); video.load();
          URL.revokeObjectURL(url);
          if (srcNode) srcNode.disconnect();
          if (workletNode) workletNode.disconnect();
          if (spNode) spNode.disconnect();
          if (muteGain) muteGain.disconnect();
        };
        const fail = (err) => { if (!settled) { settled = true; cleanup(); reject(err); } };
        const finish = () => {
          if (settled) return;
          settled = true;
          cleanup();
          let total = 0;
          for (const c of chunks) total += c.length;
          if (total < 128) { reject(new Error('У файлі відсутня звукова доріжка.')); return; }
          const out = new Float32Array(total);
          let off = 0;
          for (const c of chunks) { out.set(c, off); off += c.length; }
          resolve(out);
        };

        video.onerror = () => fail(new Error('Не вдалося відкрити медіафайл.'));
        video.onended = () => { flushTimer = setTimeout(finish, 120); };

        (async () => {
          try {
            srcNode = ctx.createMediaElementSource(video);
            muteGain = ctx.createGain();
            muteGain.gain.value = 0;
            try {
              if (!this.workletReady) {
                await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([LIVE_WORKLET], { type: 'application/javascript' })));
                this.workletReady = true;
              }
              workletNode = new AudioWorkletNode(ctx, 'cap');
              workletNode.port.onmessage = (ev) => { if (!settled) chunks.push(ev.data); };
              srcNode.connect(workletNode);
              workletNode.connect(muteGain);
              muteGain.connect(ctx.destination);
            } catch {
              spNode = ctx.createScriptProcessor(2048, 1, 1);
              spNode.onaudioprocess = (ev) => { if (!settled) chunks.push(ev.inputBuffer.getChannelData(0).slice()); };
              srcNode.connect(spNode);
              spNode.connect(muteGain);
              muteGain.connect(ctx.destination);
            }
            await video.play();
            const maxMs = Number.isFinite(video.duration) && video.duration > 0 ? Math.ceil((video.duration + 3) * 1000) : 180000;
            timeoutTimer = setTimeout(finish, maxMs);
          } catch (err) {
            fail(err instanceof Error ? err : new Error('Помилка читання аудіо з відео.'));
          }
        })();
      });
    }

    async decodeAudioFile(file) {
      if (!this.lib) throw new Error('Бібліотеку ще не збудовано');
      const ctx = this.getAudioContext();
      await ctx.resume();

      let mono;
      try {
        const rawBuf = await file.arrayBuffer();
        const buf = await ctx.decodeAudioData(rawBuf.slice(0));
        mono = new Float32Array(buf.length);
        for (let c = 0; c < buf.numberOfChannels; c++) {
          const ch = buf.getChannelData(c);
          for (let i = 0; i < buf.length; i++) mono[i] += ch[i] / buf.numberOfChannels;
        }
      } catch {
        mono = await this.extractMediaElementAudio(ctx, file);
      }

      const sr = ctx.sampleRate;
      const flt = await bandpass(mono, sr, PRM.hp, PRM.lp);
      const { kn } = await findKneesFiltered(flt, sr, PRM);

      let minK = Infinity;
      for (const c of this.syms) minK = Math.min(minK, this.lib[c].ft.n * HOPS);
      const minDur = Math.max(0.3, 0.5 * minK);

      const items = [];
      let ts = performance.now();
      const slice = async () => {
        if (performance.now() - ts > 6) {
          await yieldUi();
          ts = performance.now();
        }
      };

      for (let idx = 0; idx < kn.length; idx++) {
        const k = kn[idx];
        await slice();
        if ((k.se - k.ss) / sr < minDur) continue;
        const a = Math.max(0, k.ss - Math.round(PAD * sr));
        const z = Math.min(flt.length, k.se + Math.round(PAD * sr));
        const ft = features(flt.subarray(a, z), sr, this.bank);
        const it = { id: `file-${idx}-${Math.round(a)}`, sym: '?', second: '', ratio: 0, dist: Infinity, t0: a / sr, t1: z / sr };

        if (ft) {
          const ds = [];
          for (const c of this.syms) { ds.push([dtw(ft, this.lib[c].ft), c]); await slice(); }
          ds.sort((u, v) => u[0] - v[0]);

          const fs = [];
          for (let j = 1; j < 8; j++) {
            const f = features(flt.subarray(a + j * Math.round(sr * 0.0025), z), sr, this.bank);
            if (f) fs.push(f);
            await slice();
          }
          for (const q of ds.slice(0, 4)) {
            for (const f of fs) {
              const d = dtw(f, this.lib[q[1]].ft);
              if (d < q[0]) q[0] = d;
              await slice();
            }
          }
          ds.sort((u, v) => u[0] - v[0]);

          if (ds[0][0] < 1e5) {
            it.sym = ds[0][1];
            it.second = (ds[1] && ds[1][1]) || '';
            it.dist = ds[0][0];
            it.ratio = ds[1] ? ds[1][0] / ds[0][0] : Infinity;
          }
        }
        items.push(it);
      }
      return items;
    }

    ft2(c) {
      const entry = this.lib[c];
      if (!entry.ft2) entry.ft2 = decim(entry.ft);
      return entry.ft2;
    }

    async matchKnee(x, sr, fast) {
      let ts = performance.now();
      const slice = async () => { if (performance.now() - ts > 6) { await yieldUi(); ts = performance.now(); } };
      const ft = features(x, sr, this.bank);
      if (!ft) return null;
      await slice();

      const fd = decim(ft);
      const co = [];
      for (const c of this.syms) { co.push([dtw(fd, this.ft2(c)), c]); await slice(); }
      co.sort((a, b) => a[0] - b[0]);

      const kmax = fast ? 4 : 10;
      let k = 0;
      while (k < co.length && k < kmax && (k < Math.min(4, kmax) || co[k][0] <= 2 * co[0][0])) k++;

      const ds = [];
      for (const q of co.slice(0, k)) { ds.push([dtw(ft, this.lib[q[1]].ft), q[1]]); await slice(); }
      ds.sort((a, b) => a[0] - b[0]);

      if (!fast) {
        for (const q of ds.slice(0, 3)) {
          for (const f of this.lib[q[1]].fts || []) {
            const d = dtw(ft, f);
            if (d < q[0]) q[0] = d;
            await slice();
          }
        }
        ds.sort((a, b) => a[0] - b[0]);
      }

      if (ds[0][0] >= 1e5) return { sym: '?', second: '', ratio: 0, dist: Infinity };
      return { sym: ds[0][1], second: (ds[1] && ds[1][1]) || '', ratio: ds[1] ? ds[1][0] / ds[0][0] : Infinity, dist: ds[0][0] };
    }

    liveReset() {
      const sr = this.getSampleRate();
      const p = PRM;
      const cap = Math.round(LIVE_SEC * sr);
      let minK = Infinity;
      for (const c of this.syms) minK = Math.min(minK, this.lib[c].ft.n * HOPS);

      const hp = [];
      if (p.hp > 0) {
        for (const Q of HP_Q) {
          const w0 = (2 * Math.PI * p.hp) / sr, al = Math.sin(w0) / (2 * Q), cs = Math.cos(w0), a0 = 1 + al;
          hp.push({ b0: (1 + cs) / 2 / a0, b1: -(1 + cs) / a0, b2: (1 + cs) / 2 / a0, a1: (-2 * cs) / a0, a2: (1 - al) / a0, x1: 0, x2: 0, y1: 0, y2: 0 });
        }
      }
      if (p.lp > 0 && p.lp < sr * 0.45) {
        const w0 = (2 * Math.PI * p.lp) / sr, al = Math.sin(w0) / (2 * Math.SQRT1_2), cs = Math.cos(w0), a0 = 1 + al;
        hp.push({ b0: (1 - cs) / 2 / a0, b1: (1 - cs) / a0, b2: (1 - cs) / 2 / a0, a1: (-2 * cs) / a0, a2: (1 - al) / a0, x1: 0, x2: 0, y1: 0, y2: 0 });
      }

      this.lv = {
        sr, p, cap, h: Math.round(HOP * sr), w: Math.round(WIN * sr),
        raw: new Float32Array(cap), flt: new Float32Array(cap), n: 0,
        hp: hp.length ? hp : null, E: [], eBase: 0, nextHop: 0, thr: null, kn: null, quiet: 0,
        minDur: Math.max(0.3, 0.5 * minK), chars: [], level: -120, noiseFloor: -90, refLevel: -60, songLv: [], songT: 0,
      };
    }

    liveFeed(chunk) {
      const L = this.lv;
      if (!L) return;
      let k = L.n % L.cap;
      for (let i = 0; i < chunk.length; i++) {
        const x = chunk[i];
        let y = x;
        L.raw[k] = x;
        if (L.hp) {
          for (const f of L.hp) {
            const u = y;
            y = f.b0 * u + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
            f.x2 = f.x1; f.x1 = u; f.y2 = f.y1; f.y1 = y;
          }
        }
        L.flt[k] = y;
        L.n++;
        if (++k === L.cap) k = 0;
      }
      while (L.nextHop * L.h + L.w <= L.n) {
        const o = L.nextHop * L.h;
        let s = 0, ix = o % L.cap;
        for (let j = 0; j < L.w; j++) {
          const v = L.flt[ix];
          s += v * v;
          if (++ix === L.cap) ix = 0;
        }
        L.E.push(10 * Math.log10(s / L.w + 1e-12));
        this.liveStep(L.nextHop);
        L.nextHop++;
      }
      if (L.E.length > 8000) { L.E.splice(0, 2000); L.eBase += 2000; }
    }

    liveStep(i) {
      const L = this.lv;
      const e = L.E[i - L.eBase];
      L.level = e;

      if (i % 20 === 0 && L.E.length >= 100) {
        const HMIN = -140, HSTEP = 0.25, HN = 640;
        const E = L.E, end = E.length, st = Math.max(0, end - 4000), cnt = end - st;
        this.HIST.fill(0);
        for (let q = st; q < end; q++) {
          let b = Math.floor((E[q] - HMIN) / HSTEP);
          b = b < 0 ? 0 : b >= HN ? HN - 1 : b;
          this.HIST[b]++;
        }
        const k1 = Math.floor(cnt * 0.995), k2 = Math.floor(cnt * 0.2);
        let acc = 0, ref = HMIN, noise = HMIN, gotN = false;
        for (let b = 0; b < HN; b++) {
          const c = this.HIST[b];
          if (!c) continue;
          acc += c;
          const v = HMIN + (b + 0.5) * HSTEP;
          if (!gotN && acc > k2) { noise = v; gotN = true; }
          if (acc > k1) { ref = v; break; }
        }
        L.noiseFloor = noise;
        L.refLevel = ref;
        if (L.songLv.length >= 3 && L.n - L.songT < 60 * L.sr) {
          const sv = L.songLv.slice().sort((a, b) => a - b);
          ref = Math.min(ref, sv[sv.length >> 1] + 3);
        }
        L.thr = Math.max(ref - L.p.depth, noise + NOISE_DB);
      }

      if (L.thr === null) return;
      if (e >= L.thr) {
        if (!L.kn) L.kn = { s: i, e: i };
        else L.kn.e = i;
        L.quiet = 0;
        if ((i - L.kn.s) * HOP > 25) L.kn = null;
      } else if (L.kn) {
        L.quiet += HOP * 1000;
        if (L.quiet >= L.p.gap) {
          const k = L.kn; L.kn = null; L.quiet = 0;
          this.liveClose(k);
        }
      }
    }

    async liveTry(L, a0, b0, fast, minRatio = REJECT_RATIO) {
      const dur = (b0 - a0 + 1) * HOP + WIN;
      const pad = Math.round(PAD * L.sr);
      const ss = a0 * L.h, se = Math.min(L.n, b0 * L.h + L.w);
      const a = Math.max(0, ss - pad), z = Math.min(L.n, se + pad);
      if (a < L.n - L.cap) return { dur, why: 'memory' };
      const x = new Float32Array(z - a);
      for (let j = 0; j < x.length; j++) x[j] = L.flt[(a + j) % L.cap];

      const r = await this.matchKnee(x, L.sr, fast);
      if (!r) return { dur, why: 'short' };
      if (r.sym === '?' || r.ratio < minRatio) return { r, dur, why: 'ratio' };
      if (r.dist > ACCEPT_DIST_MAX) return { r, dur, why: 'dist' };
      const dr = (dur + 2 * PAD) / (this.lib[r.sym].ft.n * HOPS);
      if (dr > DUR_MAX) return { r, dur, dr, why: 'dur' };
      return { r, dur, dr, why: '', a0, b0 };
    }

    liveAccept(L, t) {
      let pk = -Infinity;
      for (let q = Math.max(0, t.a0 - L.eBase); q <= t.b0 - L.eBase; q++) {
        const v = L.E[q];
        if (v !== undefined && v > pk) pk = v;
      }
      if (pk > -Infinity) {
        L.songLv.push(pk);
        if (L.songLv.length > 5) L.songLv.shift();
        L.songT = L.n;
      }
      L.chars.push({ id: `live-${L.chars.length}-${t.a0}`, sym: t.r.sym, second: t.r.second, ratio: t.r.ratio, dist: t.r.dist });
      if (this.onDecodedChar) this.onDecodedChar([...L.chars]);
    }

    async liveRescue(L, k) {
      if (k.s - L.eBase < 0) return false;
      const RESCUE_SPLIT = 250, RESCUE_RATIO = 1.6, RESCUE_MIN_RATIO = 1.25, RESCUE_DIST = 16;
      const RESCUE_MAX_BURSTS = 18, RESCUE_MAX_CALLS = 140, RESCUE_BUDGET_MS = 4500;
      const RESCUE_LEVELS = [0, 6, 12, 18];
      const ev = L.E.slice(k.s - L.eBase, k.e - L.eBase + 1);
      const thr0 = L.thr;
      const sp = Math.round(RESCUE_SPLIT / 1000 / HOP);

      let minT = Infinity, maxT = 0;
      for (const c of this.syms) {
        const t = this.lib[c].ft.n * HOPS;
        minT = Math.min(minT, t);
        maxT = Math.max(maxT, t);
      }

      let calls = 0;
      const memo = new Map();
      const tStart = performance.now();

      const burstsRange = (fromS, toE, up) => {
        let bs = [], cur = null;
        const q0 = Math.max(0, fromS - k.s);
        const q1 = Math.min(ev.length - 1, toE - k.s);
        for (let q = q0; q <= q1; q++) {
          if (ev[q] >= thr0 + up) {
            const i = k.s + q;
            if (cur && i - cur.e <= sp) cur.e = i;
            else { cur = { s: i, e: i }; bs.push(cur); }
          }
        }
        bs = bs.filter((b) => (b.e - b.s + 1) * HOP + WIN >= 0.08);
        if (bs.length > RESCUE_MAX_BURSTS) {
          const keep = new Set(bs.slice().sort((a, b) => (b.e - b.s) - (a.e - a.s)).slice(0, RESCUE_MAX_BURSTS));
          bs = bs.filter((b) => keep.has(b));
        }
        return bs;
      };

      const evalG = async (a, b, full) => {
        const key = `${a}-${b}${full ? 'f' : ''}`;
        if (memo.has(key)) return memo.get(key);
        if (!full) {
          if (calls >= RESCUE_MAX_CALLS || performance.now() - tStart > RESCUE_BUDGET_MS) return null;
          calls++;
        }
        const t = await this.liveTry(L, a, b, !full, RESCUE_MIN_RATIO);
        memo.set(key, t);
        return t;
      };

      const okT = (t) => {
        if (!t || t.why || !t.r || !t.dr || t.dr < 0.7) return false;
        return (
          t.r.ratio >= RESCUE_RATIO ||
          (t.r.ratio >= RESCUE_MIN_RATIO && t.r.dist <= RESCUE_DIST) ||
          (t.r.ratio >= REJECT_RATIO && t.r.dist <= ACCEPT_DIST_MAX)
        );
      };

      const found = [];

      const go = async (arr, upIdx, skipFullRoot) => {
        if (!arr.length) return false;
        const cands = [];
        for (let i = 0; i < arr.length; i++) {
          for (let j = i; j < arr.length; j++) {
            if (skipFullRoot && i === 0 && j === arr.length - 1) continue;
            const w = (arr[j].e - arr[i].s + 1) * HOP + WIN + 2 * PAD;
            if (w < 0.75 * minT || w > DUR_MAX * maxT) continue;
            const t = await evalG(arr[i].s, arr[j].e, false);
            if (t && okT(t)) cands.push({ i, j, t });
          }
        }
        cands.sort((a, b) => ((b.t.r && b.t.r.ratio) || 0) - ((a.t.r && a.t.r.ratio) || 0));
        for (const c of cands.slice(0, 3)) {
          const f = await evalG(arr[c.i].s, arr[c.j].e, true);
          if (f && okT(f)) {
            found.push({ s: arr[c.i].s, t: f });
            await go(arr.slice(0, c.i), upIdx, false);
            await go(arr.slice(c.j + 1), upIdx, false);
            return true;
          }
        }
        if (upIdx + 1 < RESCUE_LEVELS.length) {
          const sub = burstsRange(arr[0].s, arr[arr.length - 1].e, RESCUE_LEVELS[upIdx + 1]);
          if (sub.length >= 1) {
            return await go(sub, upIdx + 1, false);
          }
        }
        return false;
      };

      for (let upIdx = 0; upIdx < RESCUE_LEVELS.length; upIdx++) {
        const up = RESCUE_LEVELS[upIdx];
        const bs = burstsRange(k.s, k.e, up);
        if (bs.length < 1 || (up === 0 && bs.length < 2)) continue;
        await go(bs, upIdx, up === 0);
        if (found.length) {
          found.sort((a, b) => a.s - b.s);
          for (const f of found) {
            if (f.t.r && f.t.a0 !== undefined && f.t.b0 !== undefined) {
              this.liveAccept(L, { r: f.t.r, a0: f.t.a0, b0: f.t.b0 });
            }
          }
          return true;
        }
      }
      return false;
    }

    liveClose(k) {
      const L = this.lv;
      if (!L) return;
      this.liveBusyN++;
      this.liveQ = this.liveQ.then(() => this.liveJob(L, k)).catch(() => {}).then(() => { this.liveBusyN--; });
    }

    async liveJob(L, k) {
      const dur = (k.e - k.s + 1) * HOP + WIN;
      if (dur < L.minDur) return;
      const t = await this.liveTry(L, k.s, k.e, false);
      if (!t.why && t.r && t.a0 !== undefined && t.b0 !== undefined) {
        this.liveAccept(L, { r: t.r, a0: t.a0, b0: t.b0 });
        return;
      }
      if (this.liveBusyN > 8) return;
      await this.liveRescue(L, k);
    }

    async liveStart(callbacks) {
      const isEn = callbacks.uiLang === 'en';
      if (!this.lib) return { ok: false, errorMessage: isEn ? 'Score is not loaded yet.' : 'Партитуру ще не завантажено.' };
      if (this.liveStream || this.liveBusy) return { ok: false };

      this.liveBusy = true;
      this.onDecodedChar = callbacks.onChars;
      this.onTelemetry = callbacks.onTelemetry;
      this.onMicLost = callbacks.onMicLost;

      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          return {
            ok: false,
            errorMessage: isEn
              ? 'The browser blocks microphone access on this page. A secure connection (HTTPS) is required.'
              : "Браузер не дає доступу до мікрофона на цій сторінці. Потрібне захищене з'єднання (HTTPS).",
          };
        }
        const ctx = this.getAudioContext();
        await ctx.resume();

        try {
          this.liveStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          });
        } catch (e) {
          return { ok: false, errorMessage: this.micErrorMessage(e && e.name, callbacks.uiLang) };
        }

        this.liveReset();
        void this.acquireWakeLock();

        const st = this.liveStream;
        st.getAudioTracks().forEach((tr) =>
          tr.addEventListener('ended', () => {
            if (this.liveStream !== st) return;
            const had = !!(this.lv && this.lv.chars.length > 0);
            void this.liveStop();
            if (this.onMicLost) this.onMicLost(had);
          })
        );

        this.liveSrc = ctx.createMediaStreamSource(st);
        this.liveMute = ctx.createGain();
        this.liveMute.gain.value = 0;

        try {
          if (!this.workletReady) {
            await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([LIVE_WORKLET], { type: 'application/javascript' })));
            this.workletReady = true;
          }
          this.liveNode = new AudioWorkletNode(ctx, 'cap');
          this.liveNode.port.onmessage = (e) => this.liveFeed(e.data);
          this.liveSrc.connect(this.liveNode);
          this.liveNode.connect(this.liveMute);
          this.liveMute.connect(ctx.destination);
        } catch {
          this.liveSp = ctx.createScriptProcessor(2048, 1, 1);
          this.liveSp.onaudioprocess = (ev) => this.liveFeed(ev.inputBuffer.getChannelData(0).slice());
          this.liveSrc.connect(this.liveSp);
          this.liveSp.connect(this.liveMute);
          this.liveMute.connect(ctx.destination);
        }

        clearInterval(this.telemetryTimer);
        this.telemetryTimer = setInterval(() => {
          const L = this.lv;
          if (!L) return;
          const norm = Math.max(0, Math.min(1, (L.level - (L.noiseFloor + 2)) / 32));
          const noisy = L.E.length >= 160 && L.refLevel - L.noiseFloor < 13 && L.noiseFloor > -52;
          if (this.onTelemetry) this.onTelemetry({ energyNorm: norm, inKnee: !!L.kn, noisy });
        }, 65);

        return { ok: true };
      } finally {
        this.liveBusy = false;
      }
    }

    async liveStop() {
      const L = this.lv;
      if (this.liveStream && L && L.kn) {
        const k = L.kn; L.kn = null; L.quiet = 0;
        try { this.liveClose(k); } catch { /* ignore */ }
      }
      this.releaseWakeLock();
      clearInterval(this.telemetryTimer);
      this.telemetryTimer = 0;
      try {
        if (this.liveNode) { this.liveNode.disconnect(); this.liveNode.port.onmessage = null; }
        if (this.liveSp) { this.liveSp.disconnect(); this.liveSp.onaudioprocess = null; }
        if (this.liveSrc) this.liveSrc.disconnect();
        if (this.liveMute) this.liveMute.disconnect();
      } catch { /* ignore */ }
      if (this.liveStream) this.liveStream.getTracks().forEach((t) => t.stop());
      this.liveNode = null; this.liveSp = null; this.liveSrc = null; this.liveMute = null; this.liveStream = null;
      if (this.onTelemetry) this.onTelemetry({ energyNorm: 0, inKnee: false, noisy: false });
      await this.liveQ;
      return L ? [...L.chars] : [];
    }

    micErrorMessage(name, uiLang = 'uk') {
      const isEn = uiLang === 'en';
      let embedded = false;
      try { embedded = window.self !== window.top; } catch { embedded = true; }
      if (embedded && (name === 'NotAllowedError' || name === 'SecurityError')) {
        return isEn
          ? 'This page is embedded without microphone permission. Open it in a separate tab.'
          : 'Сторінка відкрита всередині іншої сторінки без доступу до мікрофона. Відкрийте її окремо.';
      }
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        return isEn
          ? 'Microphone access denied. Allow it in browser settings and try again.'
          : 'Немає доступу до мікрофона. Дозвольте його в налаштуваннях браузера й спробуйте ще раз.';
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        return isEn
          ? 'Microphone not found. Connect one and try again.'
          : 'Мікрофон не знайдено. Підключіть його й спробуйте ще раз.';
      }
      if (name === 'NotReadableError' || name === 'AbortError') {
        return isEn
          ? 'Microphone is currently busy in another app.'
          : 'Мікрофон зараз зайнятий іншою програмою.';
      }
      return isEn
        ? 'Could not enable microphone. Please try again.'
        : 'Не вдалося увімкнути мікрофон. Спробуйте ще раз.';
    }

    async acquireWakeLock() {
      this.wlWant = true;
      if (this.wlLock && !this.wlLock.released) return;
      if ('wakeLock' in navigator && navigator.wakeLock && navigator.wakeLock.request) {
        try {
          const l = await navigator.wakeLock.request('screen');
          if (!this.wlWant) { l.release().catch(() => {}); return; }
          this.wlLock = l;
        } catch { /* ignore */ }
      }
    }

    releaseWakeLock() {
      this.wlWant = false;
      if (this.wlLock) this.wlLock.release().catch(() => {});
      this.wlLock = null;
    }

    handleVisibilityChange() {
      if (document.hidden) return;
      if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
        this.ctx.resume().catch(() => {});
      }
      if (this.liveStream && this.liveStream.getAudioTracks().every((t) => t.readyState === 'ended')) {
        const had = !!(this.lv && this.lv.chars.length > 0);
        void this.liveStop().then(() => { if (this.onMicLost) this.onMicLost(had); });
        return;
      }
      if (this.wlWant) void this.acquireWakeLock();
    }
  }

  Object.assign(S, {
    rainLevelToGain,
    getCachedRainAmbienceLoop,
    getRainAmbienceLoop,
    preloadForestAmbience,
    mixForestAmbience,
    SoloveyEngine,
  });
})();
