(() => {
  'use strict';

  const S = (window.Solovey = window.Solovey || {});

  // Pure ISO-18004 QR Code generator (Byte mode, Error Correction Level M, Versions 1..15)
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_EXP[i + 255] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(ecLen) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < ecLen; i++) {
      const next = new Uint8Array(poly.length + 1);
      const root = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeEc(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const res = new Uint8Array(data.length + ecLen);
    res.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  // [version, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] for EC Level M (00)
  const VERSION_M = [
    [1, 10, 1, 16, 0, 0],
    [2, 16, 1, 28, 0, 0],
    [3, 26, 1, 44, 0, 0],
    [4, 18, 2, 32, 0, 0],
    [5, 24, 2, 43, 0, 0],
    [6, 16, 4, 27, 0, 0],
    [7, 18, 4, 31, 0, 0],
    [8, 22, 2, 38, 2, 39],
    [9, 22, 3, 36, 2, 37],
    [10, 26, 4, 43, 1, 44],
    [11, 30, 1, 50, 4, 51],
    [12, 22, 6, 36, 2, 37],
    [13, 22, 8, 37, 1, 38],
    [14, 24, 4, 40, 5, 41],
    [15, 24, 5, 41, 5, 42],
  ];

  const ALIGN_COORDS = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
  ];

  function computeFormatBits(mask) {
    const data = mask & 7;
    let rem = data << 10;
    const poly = 0x537;
    for (let i = 14; i >= 10; i--) {
      if (rem & (1 << i)) rem ^= poly << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function computeVersionBits(version) {
    let rem = version << 12;
    const poly = 0x1f25;
    for (let i = 17; i >= 12; i--) {
      if (rem & (1 << i)) rem ^= poly << (i - 12);
    }
    return (version << 12) | rem;
  }

  function encodeDataCodewords(bytes) {
    for (const spec of VERSION_M) {
      const [ver, ecLen, g1b, g1d, g2b, g2d] = spec;
      const totalData = g1b * g1d + g2b * g2d;
      const countBits = ver <= 9 ? 8 : 16;
      const neededBits = 4 + countBits + bytes.length * 8;
      if (neededBits > totalData * 8) continue;

      const buf = new Uint8Array(totalData);
      let bitPos = 0;
      const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) {
          if ((val >>> i) & 1) {
            buf[bitPos >> 3] |= 1 << (7 - (bitPos & 7));
          }
          bitPos++;
        }
      };

      pushBits(0b0100, 4);
      pushBits(bytes.length, countBits);
      for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
      const remBits = totalData * 8 - bitPos;
      if (remBits > 0) pushBits(0, Math.min(4, remBits));
      while (bitPos & 7) bitPos++;
      let padIdx = bitPos >> 3;
      let toggle = 0;
      while (padIdx < totalData) {
        buf[padIdx++] = toggle === 0 ? 0xec : 0x11;
        toggle ^= 1;
      }

      const dataBlocks = [];
      const ecBlocks = [];
      let offset = 0;
      for (let b = 0; b < g1b; b++) {
        const blk = buf.slice(offset, offset + g1d);
        offset += g1d;
        dataBlocks.push(blk);
        ecBlocks.push(rsComputeEc(blk, ecLen));
      }
      for (let b = 0; b < g2b; b++) {
        const blk = buf.slice(offset, offset + g2d);
        offset += g2d;
        dataBlocks.push(blk);
        ecBlocks.push(rsComputeEc(blk, ecLen));
      }

      const totalCw = totalData + (g1b + g2b) * ecLen;
      const interleaved = new Uint8Array(totalCw);
      let outIdx = 0;
      const maxDataLen = Math.max(g1d, g2d);
      for (let i = 0; i < maxDataLen; i++) {
        for (const blk of dataBlocks) {
          if (i < blk.length) interleaved[outIdx++] = blk[i];
        }
      }
      for (let i = 0; i < ecLen; i++) {
        for (const ec of ecBlocks) {
          interleaved[outIdx++] = ec[i];
        }
      }
      return { spec, codewords: interleaved };
    }
    throw new Error('Повідомлення занадто довге для QR-коду.');
  }

  function buildBaseMatrix(version) {
    const size = version * 4 + 17;
    const modules = new Uint8Array(size * size);
    const reserved = new Uint8Array(size * size);

    const setFn = (x, y, dark) => {
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      modules[y * size + x] = dark ? 1 : 0;
      reserved[y * size + x] = 1;
    };

    const drawFinder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const ax = cx + dx;
          const ay = cy + dy;
          if (ax < 0 || ay < 0 || ax >= size || ay >= size) continue;
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          const dark = dist !== 2 && dist !== 4;
          setFn(ax, ay, dark);
        }
      }
    };

    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);

    for (let i = 8; i < size - 8; i++) {
      setFn(i, 6, (i & 1) === 0);
      setFn(6, i, (i & 1) === 0);
    }

    const centers = ALIGN_COORDS[version];
    for (const cy of centers) {
      for (const cx of centers) {
        if (reserved[cy * size + cx]) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            setFn(cx + dx, cy + dy, dist !== 1);
          }
        }
      }
    }

    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFn(8, i, false);
        setFn(i, 8, false);
      }
    }
    for (let i = 0; i < 8; i++) {
      setFn(size - 1 - i, 8, false);
      if (i < 7) setFn(8, size - 1 - i, false);
    }
    setFn(8, size - 8, true);

    if (version >= 7) {
      const vBits = computeVersionBits(version);
      for (let i = 0; i < 18; i++) {
        const dark = ((vBits >>> i) & 1) === 1;
        const a = Math.floor(i / 3);
        const b = (i % 3) + size - 11;
        setFn(a, b, dark);
        setFn(b, a, dark);
      }
    }

    return { size, modules, reserved };
  }

  function applyMaskAndFormat(size, baseModules, reserved, codewords, mask) {
    const m = new Uint8Array(baseModules);
    const totalBits = codewords.length * 8;
    let bitIdx = 0;
    let dirUp = true;

    for (let x = size - 1; x >= 1; x -= 2) {
      if (x === 6) x--;
      for (let step = 0; step < size; step++) {
        const y = dirUp ? size - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const col = x - dx;
          const pos = y * size + col;
          if (reserved[pos]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          let invert = false;
          switch (mask) {
            case 0: invert = ((y + col) & 1) === 0; break;
            case 1: invert = (y & 1) === 0; break;
            case 2: invert = col % 3 === 0; break;
            case 3: invert = (y + col) % 3 === 0; break;
            case 4: invert = ((Math.floor(y / 2) + Math.floor(col / 3)) & 1) === 0; break;
            case 5: invert = ((y * col) % 2) + ((y * col) % 3) === 0; break;
            case 6: invert = (((y * col) % 2) + ((y * col) % 3)) % 2 === 0; break;
            case 7: invert = (((y + col) % 2) + ((y * col) % 3)) % 2 === 0; break;
          }
          m[pos] = (bit ^ (invert ? 1 : 0)) & 1;
        }
      }
      dirUp = !dirUp;
    }

    const fmt = computeFormatBits(mask);
    for (let i = 0; i < 15; i++) {
      const dark = ((fmt >>> i) & 1) === 1 ? 1 : 0;
      if (i < 6) m[i * size + 8] = dark;
      else if (i < 8) m[(i + 1) * size + 8] = dark;
      else m[(size - 15 + i) * size + 8] = dark;

      if (i < 8) m[8 * size + (size - 1 - i)] = dark;
      else if (i < 9) m[8 * size + 7] = dark;
      else m[8 * size + (14 - i)] = dark;
    }
    return m;
  }

  function penaltyScore(size, m) {
    let score = 0;
    for (let y = 0; y < size; y++) {
      let runColor = m[y * size];
      let runLen = 1;
      for (let x = 1; x < size; x++) {
        const c = m[y * size + x];
        if (c === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runColor = c;
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }
    for (let x = 0; x < size; x++) {
      let runColor = m[x];
      let runLen = 1;
      for (let y = 1; y < size; y++) {
        const c = m[y * size + x];
        if (c === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runColor = c;
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }

    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = m[y * size + x];
        if (
          c === m[y * size + x + 1] &&
          c === m[(y + 1) * size + x] &&
          c === m[(y + 1) * size + x + 1]
        ) {
          score += 3;
        }
      }
    }

    const matchPat = (get, len) => {
      let hits = 0;
      for (let i = 0; i <= len - 11; i++) {
        const p0 = get(i), p1 = get(i + 1), p2 = get(i + 2), p3 = get(i + 3),
          p4 = get(i + 4), p5 = get(i + 5), p6 = get(i + 6), p7 = get(i + 7),
          p8 = get(i + 8), p9 = get(i + 9), p10 = get(i + 10);
        if (
          (p0 === 1 && p1 === 0 && p2 === 1 && p3 === 1 && p4 === 1 && p5 === 0 && p6 === 1 &&
            p7 === 0 && p8 === 0 && p9 === 0 && p10 === 0) ||
          (p0 === 0 && p1 === 0 && p2 === 0 && p3 === 0 && p4 === 1 && p5 === 0 && p6 === 1 &&
            p7 === 1 && p8 === 1 && p9 === 0 && p10 === 1)
        ) {
          hits += 40;
        }
      }
      return hits;
    };
    for (let y = 0; y < size; y++) score += matchPat((i) => m[y * size + i], size);
    for (let x = 0; x < size; x++) score += matchPat((i) => m[i * size + x], size);

    let darkCount = 0;
    for (let i = 0; i < m.length; i++) darkCount += m[i];
    const pct = (darkCount * 100) / m.length;
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function encodeQrMatrix(text) {
    const bytes = new TextEncoder().encode(text);
    const { spec, codewords } = encodeDataCodewords(bytes);
    const version = spec[0];
    const { size, modules: base, reserved } = buildBaseMatrix(version);

    let bestScore = Infinity;
    let bestMatrix = base;
    for (let mask = 0; mask < 8; mask++) {
      const candidate = applyMaskAndFormat(size, base, reserved, codewords, mask);
      const sc = penaltyScore(size, candidate);
      if (sc < bestScore) {
        bestScore = sc;
        bestMatrix = candidate;
      }
    }
    return { size, version, modules: bestMatrix };
  }

  function renderQrToCanvas(canvas, qr, targetPx = 560) {
    const quiet = 4;
    const totalMods = qr.size + quiet * 2;
    const scale = Math.max(4, Math.floor(targetPx / totalMods));
    const px = totalMods * scale;
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = '#000000';
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (qr.modules[y * qr.size + x]) {
          ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
        }
      }
    }
  }

  async function renderQrPngBlob(qr, sizePx = 768) {
    const canvas = document.createElement('canvas');
    renderQrToCanvas(canvas, qr, sizePx);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Не вдалося сформувати зображення QR.'))),
        'image/png'
      );
    });
  }

  Object.assign(S, {
    encodeQrMatrix,
    renderQrToCanvas,
    renderQrPngBlob,
  });
})();
