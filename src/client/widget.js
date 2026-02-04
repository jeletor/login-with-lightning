/**
 * Login with Lightning ⚡ — Client Widget
 * 
 * Pure vanilla JS. No framework dependencies.
 * Can be loaded via <script> tag or imported as ESM.
 * 
 * Usage:
 *   const widget = new LightningLoginWidget({
 *     endpoint: '/auth/lightning',
 *     onSuccess: (token, pubkey) => { ... }
 *   });
 *   widget.mount('#login-container');
 */

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else if (typeof define === 'function' && define.amd) {
    define(factory);
  } else {
    root.LightningLoginWidget = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  // ─── Built-in QR Code Generator (SVG) ───
  // Minimal QR encoder — generates a QR code as an SVG string.
  // Supports alphanumeric mode which is optimal for LNURL (uppercase).

  const QR = (function () {
    // Reed-Solomon GF(256) math
    const EXP = new Uint8Array(256);
    const LOG = new Uint8Array(256);
    (function initGF() {
      let x = 1;
      for (let i = 0; i < 255; i++) {
        EXP[i] = x;
        LOG[x] = i;
        x = (x << 1) ^ (x & 128 ? 0x11d : 0);
      }
      EXP[255] = EXP[0];
    })();

    function gfMul(a, b) {
      return a === 0 || b === 0 ? 0 : EXP[(LOG[a] + LOG[b]) % 255];
    }

    function polyMul(a, b) {
      const c = new Uint8Array(a.length + b.length - 1);
      for (let i = 0; i < a.length; i++)
        for (let j = 0; j < b.length; j++)
          c[i + j] ^= gfMul(a[i], b[j]);
      return c;
    }

    function rsGenPoly(n) {
      let g = new Uint8Array([1]);
      for (let i = 0; i < n; i++)
        g = polyMul(g, new Uint8Array([1, EXP[i]]));
      return g;
    }

    function rsEncode(data, ecLen) {
      const gen = rsGenPoly(ecLen);
      const msg = new Uint8Array(data.length + ecLen);
      msg.set(data);
      for (let i = 0; i < data.length; i++) {
        const coef = msg[i];
        if (coef !== 0) {
          for (let j = 0; j < gen.length; j++)
            msg[i + j] ^= gfMul(gen[j], coef);
        }
      }
      return msg.slice(data.length);
    }

    // QR version configs (version 1-10, error correction level L)
    // [totalCodewords, ecCodewords, numBlocks]
    const VERSIONS = [
      null,
      [26, 7, 1],    // v1
      [44, 10, 1],   // v2
      [70, 15, 1],   // v3
      [100, 20, 1],  // v4
      [134, 26, 1],  // v5
      [172, 18, 2],  // v6
      [196, 20, 2],  // v7
      [242, 24, 2],  // v8
      [292, 30, 2],  // v9
      [346, 18, 4],  // v10
      [404, 20, 4],  // v11
      [466, 24, 4],  // v12
      [532, 26, 4],  // v13
      [581, 30, 4],  // v14
      [655, 22, 6],  // v15
      [733, 24, 6],  // v16
      [815, 28, 6],  // v17
      [901, 30, 6],  // v18
      [991, 28, 6],  // v19
      [1085, 28, 7], // v20
    ];

    // Byte-mode capacity for EC level L per version
    const BYTE_CAP = [0, 17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367, 425, 458, 520, 586, 644, 718, 792, 858];

    function chooseVersion(dataLen) {
      for (let v = 1; v <= 20; v++) {
        if (BYTE_CAP[v] >= dataLen) return v;
      }
      throw new Error('QR: data too long');
    }

    function encode(text) {
      // Use byte mode (0100)
      const bytes = typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(text)
        : Array.from(text).map(c => c.charCodeAt(0));
      const dataLen = bytes.length;
      const version = chooseVersion(dataLen);
      const [totalCW, ecCW, numBlocks] = VERSIONS[version];
      const dataCW = totalCW - ecCW * numBlocks;

      // Build data codewords
      const bits = [];
      function pushBits(val, len) {
        for (let i = len - 1; i >= 0; i--)
          bits.push((val >> i) & 1);
      }

      pushBits(0b0100, 4); // byte mode
      pushBits(dataLen, version >= 10 ? 16 : 8); // char count

      for (const b of bytes) pushBits(b, 8);

      // Terminator
      const totalDataBits = dataCW * 8;
      const termLen = Math.min(4, totalDataBits - bits.length);
      pushBits(0, termLen);

      // Pad to byte boundary
      while (bits.length % 8 !== 0) bits.push(0);

      // Pad codewords
      const padBytes = [0xEC, 0x11];
      let padIdx = 0;
      while (bits.length < totalDataBits) {
        pushBits(padBytes[padIdx % 2], 8);
        padIdx++;
      }

      // Convert to codeword array
      const dataArr = new Uint8Array(dataCW);
      for (let i = 0; i < dataCW; i++) {
        let val = 0;
        for (let b = 0; b < 8; b++) val = (val << 1) | (bits[i * 8 + b] || 0);
        dataArr[i] = val;
      }

      // Split into blocks and generate EC
      const blockDataCW = Math.floor(dataCW / numBlocks);
      const longBlocks = dataCW % numBlocks;
      const ecPerBlock = ecCW;

      const dataBlocks = [];
      const ecBlocks = [];
      let offset = 0;

      for (let b = 0; b < numBlocks; b++) {
        const blockLen = blockDataCW + (b >= numBlocks - longBlocks ? 1 : 0);
        const block = dataArr.slice(offset, offset + blockLen);
        offset += blockLen;
        dataBlocks.push(block);
        ecBlocks.push(rsEncode(block, ecPerBlock));
      }

      // Interleave
      const final = [];
      const maxDataLen = blockDataCW + (longBlocks > 0 ? 1 : 0);
      for (let i = 0; i < maxDataLen; i++) {
        for (const blk of dataBlocks) {
          if (i < blk.length) final.push(blk[i]);
        }
      }
      for (let i = 0; i < ecPerBlock; i++) {
        for (const blk of ecBlocks) {
          if (i < blk.length) final.push(blk[i]);
        }
      }

      // Create module grid
      const size = version * 4 + 17;
      const grid = Array.from({ length: size }, () => new Uint8Array(size));
      const reserved = Array.from({ length: size }, () => new Uint8Array(size));

      function setModule(r, c, val) {
        if (r >= 0 && r < size && c >= 0 && c < size) {
          grid[r][c] = val ? 1 : 0;
          reserved[r][c] = 1;
        }
      }

      // Finder patterns
      function drawFinder(row, col) {
        for (let r = -1; r <= 7; r++) {
          for (let c = -1; c <= 7; c++) {
            const rr = row + r, cc = col + c;
            if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
            const inOuter = r === 0 || r === 6 || c === 0 || c === 6;
            const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
            setModule(rr, cc, inOuter || inInner ? 1 : 0);
          }
        }
      }

      drawFinder(0, 0);
      drawFinder(0, size - 7);
      drawFinder(size - 7, 0);

      // Timing patterns
      for (let i = 8; i < size - 8; i++) {
        setModule(6, i, i % 2 === 0);
        setModule(i, 6, i % 2 === 0);
      }

      // Alignment patterns (v2+)
      if (version >= 2) {
        const positions = getAlignmentPositions(version);
        for (const r of positions) {
          for (const c of positions) {
            if (reserved[r][c]) continue;
            for (let dr = -2; dr <= 2; dr++) {
              for (let dc = -2; dc <= 2; dc++) {
                const on = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
                setModule(r + dr, c + dc, on);
              }
            }
          }
        }
      }

      // Dark module
      setModule(size - 8, 8, 1);

      // Reserve format info areas
      for (let i = 0; i < 8; i++) {
        if (!reserved[8][i]) { reserved[8][i] = 1; grid[8][i] = 0; }
        if (!reserved[8][size - 1 - i]) { reserved[8][size - 1 - i] = 1; grid[8][size - 1 - i] = 0; }
        if (!reserved[i][8]) { reserved[i][8] = 1; grid[i][8] = 0; }
        if (!reserved[size - 1 - i][8]) { reserved[size - 1 - i][8] = 1; grid[size - 1 - i][8] = 0; }
      }
      if (!reserved[8][8]) { reserved[8][8] = 1; grid[8][8] = 0; }

      // Version info (v7+)
      if (version >= 7) {
        const vInfo = getVersionInfo(version);
        for (let i = 0; i < 18; i++) {
          const bit = (vInfo >> i) & 1;
          const r = Math.floor(i / 3);
          const c = size - 11 + (i % 3);
          setModule(r, c, bit);
          setModule(c, r, bit);
        }
      }

      // Place data bits
      const allBits = [];
      for (const byte of final) {
        for (let b = 7; b >= 0; b--) allBits.push((byte >> b) & 1);
      }

      // Add remainder bits
      const remainderBits = [0, 0, 7, 7, 7, 7, 0, 0, 0, 0, 0, 0, 0, 3, 3, 3, 3, 3, 3, 3, 4];
      for (let i = 0; i < (remainderBits[version] || 0); i++) allBits.push(0);

      let bitIdx = 0;
      let upward = true;

      for (let right = size - 1; right >= 0; right -= 2) {
        if (right === 6) right = 5; // skip timing column
        const rows = upward
          ? Array.from({ length: size }, (_, i) => size - 1 - i)
          : Array.from({ length: size }, (_, i) => i);

        for (const row of rows) {
          for (const col of [right, right - 1]) {
            if (col < 0) continue;
            if (!reserved[row][col] && bitIdx < allBits.length) {
              grid[row][col] = allBits[bitIdx++];
            }
          }
        }
        upward = !upward;
      }

      // Apply mask (mask 0: (row + col) % 2 === 0)
      // Try all 8 masks and pick the best
      const bestMask = chooseBestMask(grid, reserved, size);
      applyMask(grid, reserved, size, bestMask);

      // Write format info
      writeFormatInfo(grid, size, bestMask);

      return { grid, size };
    }

    function getAlignmentPositions(version) {
      if (version === 1) return [];
      const intervals = [
        [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
        [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54],
        [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70],
        [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86],
        [6, 34, 62, 90]
      ];
      return intervals[version] || intervals[1];
    }

    function getVersionInfo(version) {
      const TABLE = [
        0, 0, 0, 0, 0, 0, 0,
        0x07C94, 0x085BC, 0x09A99, 0x0A4D3, 0x0BBF6,
        0x0C762, 0x0D847, 0x0E60D, 0x0F928, 0x10B78,
        0x1145D, 0x12A17, 0x13532, 0x149A6
      ];
      return TABLE[version] || 0;
    }

    function applyMask(grid, reserved, size, maskNum) {
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (reserved[r][c]) continue;
          let condition;
          switch (maskNum) {
            case 0: condition = (r + c) % 2 === 0; break;
            case 1: condition = r % 2 === 0; break;
            case 2: condition = c % 3 === 0; break;
            case 3: condition = (r + c) % 3 === 0; break;
            case 4: condition = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; break;
            case 5: condition = (r * c) % 2 + (r * c) % 3 === 0; break;
            case 6: condition = ((r * c) % 2 + (r * c) % 3) % 2 === 0; break;
            case 7: condition = ((r + c) % 2 + (r * c) % 3) % 2 === 0; break;
          }
          if (condition) grid[r][c] ^= 1;
        }
      }
    }

    function scorePenalty(grid, size) {
      let penalty = 0;
      // Rule 1: consecutive same-color modules
      for (let r = 0; r < size; r++) {
        let count = 1;
        for (let c = 1; c < size; c++) {
          if (grid[r][c] === grid[r][c - 1]) {
            count++;
            if (count === 5) penalty += 3;
            else if (count > 5) penalty++;
          } else count = 1;
        }
      }
      for (let c = 0; c < size; c++) {
        let count = 1;
        for (let r = 1; r < size; r++) {
          if (grid[r][c] === grid[r - 1][c]) {
            count++;
            if (count === 5) penalty += 3;
            else if (count > 5) penalty++;
          } else count = 1;
        }
      }
      // Rule 4: proportion of dark modules
      let dark = 0;
      for (let r = 0; r < size; r++)
        for (let c = 0; c < size; c++)
          if (grid[r][c]) dark++;
      const ratio = dark / (size * size);
      const prevFive = Math.floor(ratio * 20) * 5;
      const nextFive = prevFive + 5;
      penalty += Math.min(Math.abs(prevFive - 50), Math.abs(nextFive - 50)) * 2;
      return penalty;
    }

    function chooseBestMask(grid, reserved, size) {
      let bestMask = 0, bestPenalty = Infinity;
      for (let m = 0; m < 8; m++) {
        // Clone grid
        const clone = grid.map(row => new Uint8Array(row));
        applyMask(clone, reserved, size, m);
        const p = scorePenalty(clone, size);
        if (p < bestPenalty) {
          bestPenalty = p;
          bestMask = m;
        }
      }
      return bestMask;
    }

    function writeFormatInfo(grid, size, mask) {
      // EC level L = 01, mask pattern
      const FORMAT_TABLE = [
        0x77C4, 0x72F3, 0x7DAA, 0x789D, 0x662F, 0x6318, 0x6C41, 0x6976
      ];
      const info = FORMAT_TABLE[mask];
      const bits = [];
      for (let i = 14; i >= 0; i--) bits.push((info >> i) & 1);

      // Around top-left finder
      const positions1 = [
        [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8],
        [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]
      ];
      // Along edges
      const positions2 = [
        [8, size - 1], [8, size - 2], [8, size - 3], [8, size - 4],
        [8, size - 5], [8, size - 6], [8, size - 7],
        [size - 7, 8], [size - 6, 8], [size - 5, 8], [size - 4, 8],
        [size - 3, 8], [size - 2, 8], [size - 1, 8], [8, size - 8]
      ];

      for (let i = 0; i < 15; i++) {
        const [r1, c1] = positions1[i];
        grid[r1][c1] = bits[i];
      }
      for (let i = 0; i < 15; i++) {
        const idx = 14 - i;
        const [r2, c2] = positions2[i];
        grid[r2][c2] = bits[idx];
      }
    }

    function toSVG(text, moduleSize) {
      moduleSize = moduleSize || 4;
      const { grid, size } = encode(text);
      const margin = 4; // quiet zone modules
      const svgSize = (size + margin * 2) * moduleSize;

      let paths = '';
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (grid[r][c]) {
            const x = (c + margin) * moduleSize;
            const y = (r + margin) * moduleSize;
            paths += `M${x},${y}h${moduleSize}v${moduleSize}h-${moduleSize}z`;
          }
        }
      }

      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgSize} ${svgSize}" width="${svgSize}" height="${svgSize}">` +
        `<rect width="100%" height="100%" fill="#ffffff"/>` +
        `<path d="${paths}" fill="#000000"/>` +
        `</svg>`;
    }

    return { encode, toSVG };
  })();

  // ─── Detect mobile ───
  function isMobile() {
    if (typeof navigator === 'undefined') return false;
    return /Android|iPhone|iPad|iPod|Opera Mini|IEMobile/i.test(navigator.userAgent);
  }

  // ─── Inject CSS (once) ───
  let cssInjected = false;
  function injectCSS(customCSS) {
    if (cssInjected) return;
    cssInjected = true;

    // Default CSS
    const css = `/* login-with-lightning widget styles */

.lwl-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 12px 24px;
  border: none;
  border-radius: 8px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s ease;
  line-height: 1;
}

.lwl-btn:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
}

.lwl-btn:active {
  transform: translateY(0);
}

.lwl-btn--dark {
  background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
  color: #f5a623;
}

.lwl-btn--dark:hover {
  background: linear-gradient(135deg, #222244 0%, #1a2740 100%);
}

.lwl-btn--light {
  background: linear-gradient(135deg, #fff8e1 0%, #fff3cd 100%);
  color: #1a1a2e;
  border: 1px solid #f5a623;
}

.lwl-btn--light:hover {
  background: linear-gradient(135deg, #fff3cd 0%, #ffe8a1 100%);
}

.lwl-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 99999;
  animation: lwl-fadeIn 0.2s ease;
}

@keyframes lwl-fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

.lwl-modal {
  background: #1a1a2e;
  color: #e0e0e0;
  border-radius: 16px;
  padding: 32px;
  max-width: 380px;
  width: 90vw;
  text-align: center;
  position: relative;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
  animation: lwl-slideUp 0.3s ease;
}

.lwl-modal--light {
  background: #ffffff;
  color: #1a1a2e;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.15);
}

@keyframes lwl-slideUp {
  from { opacity: 0; transform: translateY(20px); }
  to { opacity: 1; transform: translateY(0); }
}

.lwl-close {
  position: absolute;
  top: 12px;
  right: 16px;
  background: none;
  border: none;
  color: #888;
  font-size: 24px;
  cursor: pointer;
  padding: 4px 8px;
  line-height: 1;
  border-radius: 4px;
  transition: color 0.2s;
}

.lwl-close:hover {
  color: #fff;
}

.lwl-modal--light .lwl-close:hover {
  color: #1a1a2e;
}

.lwl-title {
  font-size: 20px;
  font-weight: 700;
  margin: 0 0 8px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.lwl-subtitle {
  font-size: 14px;
  color: #888;
  margin: 0 0 24px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.lwl-qr-wrap {
  background: #ffffff;
  border-radius: 12px;
  padding: 16px;
  display: inline-block;
  margin-bottom: 16px;
}

.lwl-qr-wrap svg {
  display: block;
  width: 220px;
  height: 220px;
}

.lwl-deeplink {
  display: inline-block;
  margin-top: 12px;
  padding: 10px 20px;
  background: #f5a623;
  color: #1a1a2e;
  text-decoration: none;
  border-radius: 8px;
  font-weight: 600;
  font-size: 14px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  transition: background 0.2s;
}

.lwl-deeplink:hover {
  background: #e6951e;
}

.lwl-spinner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 16px;
  font-size: 13px;
  color: #888;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.lwl-spinner-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #f5a623;
  animation: lwl-pulse 1.2s ease-in-out infinite;
}

.lwl-spinner-dot:nth-child(2) { animation-delay: 0.2s; }
.lwl-spinner-dot:nth-child(3) { animation-delay: 0.4s; }

@keyframes lwl-pulse {
  0%, 80%, 100% { transform: scale(0.6); opacity: 0.5; }
  40% { transform: scale(1); opacity: 1; }
}

.lwl-success {
  padding: 20px 0;
}

.lwl-checkmark {
  width: 64px;
  height: 64px;
  margin: 0 auto 16px;
  border-radius: 50%;
  background: #27ae60;
  display: flex;
  align-items: center;
  justify-content: center;
  animation: lwl-popIn 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

@keyframes lwl-popIn {
  from { transform: scale(0); }
  to { transform: scale(1); }
}

.lwl-checkmark svg {
  width: 32px;
  height: 32px;
  stroke: white;
  stroke-width: 3;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.lwl-checkmark svg path {
  stroke-dasharray: 40;
  stroke-dashoffset: 40;
  animation: lwl-draw 0.5s 0.3s forwards;
}

@keyframes lwl-draw {
  to { stroke-dashoffset: 0; }
}

.lwl-success-text {
  font-size: 18px;
  font-weight: 700;
  color: #27ae60;
  margin-bottom: 8px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.lwl-pubkey {
  font-size: 12px;
  color: #888;
  word-break: break-all;
  font-family: 'SF Mono', 'Fira Code', monospace;
  padding: 8px 12px;
  background: rgba(255,255,255,0.05);
  border-radius: 6px;
  margin-top: 8px;
}

.lwl-modal--light .lwl-pubkey {
  background: rgba(0,0,0,0.05);
}

.lwl-error {
  padding: 20px 0;
}

.lwl-error-icon {
  font-size: 48px;
  margin-bottom: 12px;
}

.lwl-error-text {
  font-size: 14px;
  color: #e74c3c;
  margin-bottom: 16px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.lwl-retry-btn {
  padding: 8px 20px;
  background: #f5a623;
  color: #1a1a2e;
  border: none;
  border-radius: 6px;
  font-weight: 600;
  font-size: 14px;
  cursor: pointer;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  transition: background 0.2s;
}

.lwl-retry-btn:hover {
  background: #e6951e;
}`;

    const style = document.createElement('style');
    style.id = 'lwl-styles';
    style.textContent = customCSS || css;
    document.head.appendChild(style);
  }

  // ─── Widget Class ───
  function LightningLoginWidget(opts) {
    if (!(this instanceof LightningLoginWidget)) {
      return new LightningLoginWidget(opts);
    }

    this.endpoint = opts.endpoint || '/auth/lightning';
    this.theme = opts.theme || 'dark';
    this.buttonText = opts.buttonText || 'Login with Lightning ⚡';
    this.title = opts.title || 'Login with Lightning ⚡';
    this.subtitle = opts.subtitle || 'Scan with your Lightning wallet';
    this.pollInterval = opts.pollInterval || 2000;
    this.storageKey = opts.storageKey || 'lwl_token';
    this.storeToken = opts.storeToken !== false;
    this.onSuccess = opts.onSuccess || null;
    this.onError = opts.onError || null;
    this.onCancel = opts.onCancel || null;
    this.customCSS = opts.css || null;
    this.accentColor = opts.accentColor || null;

    this._overlay = null;
    this._pollTimer = null;
    this._currentK1 = null;
    this._container = null;
    this._btn = null;
  }

  /**
   * Mount the login button into a DOM element.
   * @param {string|HTMLElement} target - CSS selector or DOM element
   */
  LightningLoginWidget.prototype.mount = function (target) {
    injectCSS(this.customCSS);

    const container = typeof target === 'string'
      ? document.querySelector(target)
      : target;

    if (!container) throw new Error('LightningLoginWidget: mount target not found');

    this._container = container;

    // Check if already authenticated
    if (this.storeToken && this.getToken()) {
      this._renderAuthenticated(container);
      return;
    }

    this._renderButton(container);
  };

  /**
   * Unmount the widget and clean up.
   */
  LightningLoginWidget.prototype.unmount = function () {
    this.closeModal();
    if (this._container) {
      this._container.innerHTML = '';
      this._container = null;
    }
  };

  /**
   * Get stored JWT token.
   * @returns {string|null}
   */
  LightningLoginWidget.prototype.getToken = function () {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(this.storageKey);
  };

  /**
   * Logout — remove stored token.
   */
  LightningLoginWidget.prototype.logout = function () {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(this.storageKey);
    }
    if (this._container) {
      this._renderButton(this._container);
    }
  };

  /**
   * Open the login modal programmatically.
   */
  LightningLoginWidget.prototype.open = function () {
    this._startAuth();
  };

  /**
   * Close the modal.
   */
  LightningLoginWidget.prototype.closeModal = function () {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
    if (this._escHandler) {
      document.removeEventListener('keydown', this._escHandler);
      this._escHandler = null;
    }
    if (this._overlay) {
      this._overlay.remove();
      this._overlay = null;
    }
    this._currentK1 = null;
  };

  // ─── Internal methods ───

  LightningLoginWidget.prototype._renderButton = function (container) {
    container.innerHTML = '';
    const btn = document.createElement('button');
    btn.className = 'lwl-btn lwl-btn--' + this.theme;
    btn.textContent = this.buttonText;
    if (this.accentColor) {
      btn.style.setProperty('color', this.accentColor);
    }
    btn.addEventListener('click', () => this._startAuth());
    container.appendChild(btn);
    this._btn = btn;
  };

  LightningLoginWidget.prototype._renderAuthenticated = function (container) {
    // If already logged in, show a subtle indicator instead of the button
    container.innerHTML = '';
    const btn = document.createElement('button');
    btn.className = 'lwl-btn lwl-btn--' + this.theme;
    btn.textContent = '⚡ Logged In';
    btn.style.opacity = '0.8';
    btn.addEventListener('click', () => {
      if (confirm('Log out?')) {
        this.logout();
      }
    });
    container.appendChild(btn);
  };

  LightningLoginWidget.prototype._startAuth = async function () {
    injectCSS(this.customCSS);

    try {
      // Fetch challenge from server
      const res = await fetch(this.endpoint);
      if (!res.ok) throw new Error('Server error: ' + res.status);
      const data = await res.json();

      if (!data.k1 || !data.lnurl) {
        throw new Error('Invalid server response: missing k1 or lnurl');
      }

      this._currentK1 = data.k1;
      this._showQRModal(data);
      this._startPolling(data.k1);
    } catch (err) {
      this._showErrorModal(err.message);
    }
  };

  LightningLoginWidget.prototype._showQRModal = function (data) {
    this.closeModal(); // clean up any existing

    const themeClass = this.theme === 'light' ? ' lwl-modal--light' : '';

    // Generate QR SVG
    const qrData = data.qr || ('lightning:' + data.lnurl);
    const qrSVG = QR.toSVG(qrData.toUpperCase(), 4);

    const overlay = document.createElement('div');
    overlay.className = 'lwl-overlay';

    overlay.innerHTML = `
      <div class="lwl-modal${themeClass}">
        <button class="lwl-close">&times;</button>
        <h2 class="lwl-title"></h2>
        <p class="lwl-subtitle"></p>
        <div class="lwl-qr-wrap">${qrSVG}</div>
        <div class="lwl-spinner">
          <span class="lwl-spinner-dot"></span>
          <span class="lwl-spinner-dot"></span>
          <span class="lwl-spinner-dot"></span>
          <span>Waiting for wallet...</span>
        </div>
      </div>
    `;

    // Set dynamic text safely via textContent to prevent XSS
    overlay.querySelector('.lwl-title').textContent = this.title;
    overlay.querySelector('.lwl-subtitle').textContent = this.subtitle;

    // Add mobile deep link safely
    if (isMobile()) {
      const link = document.createElement('a');
      link.href = qrData;
      link.className = 'lwl-deeplink';
      link.textContent = 'Open Wallet';
      const qrWrap = overlay.querySelector('.lwl-qr-wrap');
      qrWrap.parentNode.insertBefore(link, qrWrap.nextSibling);
    }

    // Event: close button
    overlay.querySelector('.lwl-close').addEventListener('click', () => {
      this.closeModal();
      if (this.onCancel) this.onCancel();
    });

    // Event: click outside modal
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        this.closeModal();
        if (this.onCancel) this.onCancel();
      }
    });

    // Event: escape key
    this._escHandler = (e) => {
      if (e.key === 'Escape') {
        this.closeModal();
        if (this.onCancel) this.onCancel();
      }
    };
    document.addEventListener('keydown', this._escHandler);

    document.body.appendChild(overlay);
    this._overlay = overlay;
  };

  LightningLoginWidget.prototype._showSuccessState = function (pubkey) {
    if (!this._overlay) return;
    const modal = this._overlay.querySelector('.lwl-modal');
    if (!modal) return;

    const closeBtn = modal.querySelector('.lwl-close');
    const themeClass = this.theme === 'light' ? ' lwl-modal--light' : '';

    modal.innerHTML = '';
    if (closeBtn) modal.appendChild(closeBtn);

    const successDiv = document.createElement('div');
    successDiv.className = 'lwl-success';
    successDiv.innerHTML = `
      <div class="lwl-checkmark">
        <svg viewBox="0 0 24 24"><path d="M5 12l5 5L19 7"/></svg>
      </div>
      <div class="lwl-success-text">Authenticated!</div>
      <div class="lwl-pubkey"></div>
    `;
    // Set pubkey safely via textContent to prevent XSS
    successDiv.querySelector('.lwl-pubkey').textContent = pubkey;
    modal.appendChild(successDiv);

    // Auto-close after 2 seconds
    setTimeout(() => this.closeModal(), 2000);
  };

  LightningLoginWidget.prototype._showErrorModal = function (message) {
    this.closeModal();

    const themeClass = this.theme === 'light' ? ' lwl-modal--light' : '';

    const overlay = document.createElement('div');
    overlay.className = 'lwl-overlay';
    overlay.innerHTML = `
      <div class="lwl-modal${themeClass}">
        <button class="lwl-close">&times;</button>
        <div class="lwl-error">
          <div class="lwl-error-icon">⚠️</div>
          <div class="lwl-error-text"></div>
          <button class="lwl-retry-btn">Try Again</button>
        </div>
      </div>
    `;
    // Set error message safely via textContent to prevent XSS
    overlay.querySelector('.lwl-error-text').textContent = message;

    overlay.querySelector('.lwl-close').addEventListener('click', () => {
      this.closeModal();
    });

    overlay.querySelector('.lwl-retry-btn').addEventListener('click', () => {
      this.closeModal();
      this._startAuth();
    });

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) this.closeModal();
    });

    document.body.appendChild(overlay);
    this._overlay = overlay;

    if (this.onError) this.onError(new Error(message));
  };

  LightningLoginWidget.prototype._startPolling = function (k1) {
    if (this._pollTimer) clearInterval(this._pollTimer);

    const statusUrl = this.endpoint + '/status/' + k1;

    this._pollTimer = setInterval(async () => {
      try {
        const res = await fetch(statusUrl);
        if (!res.ok) return;
        const data = await res.json();

        if (data.status === 'complete') {
          clearInterval(this._pollTimer);
          this._pollTimer = null;

          // Store token
          if (this.storeToken && data.token) {
            localStorage.setItem(this.storageKey, data.token);
          }

          // Show success
          this._showSuccessState(data.pubkey);

          // Callback
          if (this.onSuccess) {
            this.onSuccess(data.token, data.pubkey);
          }

          // Re-render button as authenticated
          if (this._container) {
            setTimeout(() => this._renderAuthenticated(this._container), 2200);
          }
        }
      } catch {
        // Silently retry
      }
    }, this.pollInterval);
  };

  // ─── Static helpers ───

  /**
   * Create and mount a widget in one call.
   */
  LightningLoginWidget.create = function (selector, opts) {
    const widget = new LightningLoginWidget(opts);
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => widget.mount(selector));
      } else {
        widget.mount(selector);
      }
    }
    return widget;
  };

  return LightningLoginWidget;
});
