import { unzlibSync } from "fflate";

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const ZZC_P1 = [23, 14, 6, 36, 16, 7, 19];
const ZZC_P2 = [16, 1, 32, 12, 19, 27, 8, 5];
const ZZC_SCRAMBLE = [
  89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179,
];

// Standard FIPS 46-3 DES bit-permutation and S-box tables (reversed bit indexing
// matching QQ Music's 32-bit word-swapped QRC lyric framing).
const QRC_IP = [
  6, 14, 22, 30, 38, 46, 54, 62, 4, 12, 20, 28, 36, 44, 52, 60, 2, 10, 18, 26, 34, 42, 50, 58, 0, 8,
  16, 24, 32, 40, 48, 56, 7, 15, 23, 31, 39, 47, 55, 63, 5, 13, 21, 29, 37, 45, 53, 61, 3, 11, 19,
  27, 35, 43, 51, 59, 1, 9, 17, 25, 33, 41, 49, 57,
];
const QRC_FP = [
  24, 56, 16, 48, 8, 40, 0, 32, 25, 57, 17, 49, 9, 41, 1, 33, 26, 58, 18, 50, 10, 42, 2, 34, 27, 59,
  19, 51, 11, 43, 3, 35, 28, 60, 20, 52, 12, 44, 4, 36, 29, 61, 21, 53, 13, 45, 5, 37, 30, 62, 22,
  54, 14, 46, 6, 38, 31, 63, 23, 55, 15, 47, 7, 39,
];
const QRC_E = [
  0, 31, 30, 29, 28, 27, 28, 27, 26, 25, 24, 23, 24, 23, 22, 21, 20, 19, 20, 19, 18, 17, 16, 15, 16,
  15, 14, 13, 12, 11, 12, 11, 10, 9, 8, 7, 8, 7, 6, 5, 4, 3, 4, 3, 2, 1, 0, 31,
];
const QRC_P = [
  16, 25, 12, 11, 3, 20, 4, 15, 31, 17, 9, 6, 27, 14, 1, 22, 30, 24, 8, 18, 0, 5, 29, 23, 13, 19, 2,
  26, 10, 21, 28, 7,
];
const QRC_PC1 = [
  7, 15, 23, 31, 39, 47, 55, 63, 6, 14, 22, 30, 38, 46, 54, 62, 5, 13, 21, 29, 37, 45, 53, 61, 4,
  12, 20, 28, 1, 9, 17, 25, 33, 41, 49, 57, 2, 10, 18, 26, 34, 42, 50, 58, 3, 11, 19, 27, 35, 43,
  51, 59, 36, 44, 52, 60,
];
const QRC_PC2 = [
  42, 39, 45, 32, 55, 51, 53, 28, 41, 50, 35, 46, 33, 37, 44, 52, 30, 48, 40, 49, 29, 36, 43, 54,
  15, 4, 25, 19, 9, 1, 26, 16, 5, 11, 23, 8, 12, 7, 17, 0, 22, 3, 10, 14, 6, 20, 27, 24,
];
const QRC_SBOXES = [
  [
    [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7],
    [0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8],
    [4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0],
    [15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
  ],
  [
    [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10],
    [3, 13, 4, 7, 15, 2, 8, 15, 12, 0, 1, 10, 6, 9, 11, 5],
    [0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15],
    [13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
  ],
  [
    [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8],
    [13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1],
    [13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7],
    [1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
  ],
  [
    [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15],
    [13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9],
    [10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4],
    [3, 15, 0, 6, 10, 10, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
  ],
  [
    [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9],
    [14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6],
    [4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14],
    [11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
  ],
  [
    [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11],
    [10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8],
    [9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6],
    [4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
  ],
  [
    [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1],
    [13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6],
    [1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2],
    [6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
  ],
  [
    [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7],
    [1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2],
    [7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8],
    [2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11],
  ],
];
const QRC_ROTATIONS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const QRC_KEY_SEEDS = ["!@#)(*$%", "123ZXC!@", "!@#)(NHL"] as const;

export function utf8Encode(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(++i);
      const cp = 0x10000 + (((code - 0xd800) << 10) | (low - 0xdc00));
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

export function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder === "function") {
    return new TextDecoder("utf-8").decode(bytes);
  }
  let out = "";
  for (let i = 0; i < bytes.length;) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const cp =
        (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 | (cp >> 10), 0xdc00 | (cp & 0x3ff));
    }
  }
  return out;
}

export function bytesToHex(bytes: ArrayLike<number>): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] & 0xff).toString(16).padStart(2, "0");
  }
  return out;
}

export function bytesToBase64(bytes: ArrayLike<number>): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] & 0xff;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] & 0xff : 0;
    const b2 = has2 ? bytes[i + 2] & 0xff : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out +=
      B64_ALPHABET[(triplet >>> 18) & 63] +
      B64_ALPHABET[(triplet >>> 12) & 63] +
      (has1 ? B64_ALPHABET[(triplet >>> 6) & 63] : "=") +
      (has2 ? B64_ALPHABET[triplet & 63] : "=");
  }
  return out;
}

export function base64ToBytes(input: string): Uint8Array {
  const clean = input.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c1 = B64_ALPHABET.indexOf(clean[i] ?? "");
    const c2 = B64_ALPHABET.indexOf(clean[i + 1] ?? "");
    const c3 = clean[i + 2] === "=" ? -1 : B64_ALPHABET.indexOf(clean[i + 2] ?? "");
    const c4 = clean[i + 3] === "=" ? -1 : B64_ALPHABET.indexOf(clean[i + 3] ?? "");
    if (c1 < 0 || c2 < 0) break;
    out.push((c1 << 2) | (c2 >> 4));
    if (c3 >= 0) out.push(((c2 & 15) << 4) | (c3 >> 2));
    if (c4 >= 0) out.push(((c3 & 3) << 6) | c4);
  }
  return new Uint8Array(out);
}

export function decodeBase64Utf8(input: string): string {
  if (!input) return "";
  return utf8Decode(base64ToBytes(input));
}

export function hash33(text: string, seed = 5381): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h = (h * 33 + text.charCodeAt(i)) >>> 0;
  }
  return h & 0x7fffffff;
}

export function secureRandomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(buf);
    return buf;
  }
  for (let i = 0; i < length; i++) {
    buf[i] = Math.floor(Math.random() * 256);
  }
  return buf;
}

export function randomHex(byteLength: number): string {
  return bytesToHex(secureRandomBytes(byteLength));
}

export function randomDigits(length: number): string {
  let out = "";
  while (out.length < length) {
    const chunk = secureRandomBytes(length - out.length);
    for (let i = 0; i < chunk.length && out.length < length; i++) {
      if (chunk[i] < 250) out += String(chunk[i] % 10);
    }
  }
  return out;
}

export function randomUUID(): string {
  const bytes = secureRandomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytesToHex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function md5Hex(text: string): string {
  if (typeof host !== "undefined" && typeof host.crypto?.md5 === "function") {
    return host.crypto.md5(text);
  }
  const a = Array.from(utf8Encode(text));
  const bitLen = a.length * 8;
  a.push(0x80);
  while (a.length % 64 !== 56) a.push(0);
  for (let i = 0; i < 8; i++) a.push(Math.floor(bitLen / 2 ** (8 * i)) & 0xff);
  const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let off = 0; off < a.length; off += 64) {
    const w: number[] = [];
    for (let i = 0; i < 16; i++) {
      w.push(
        a[off + i * 4] |
          (a[off + i * 4 + 1] << 8) |
          (a[off + i * 4 + 2] << 16) |
          (a[off + i * 4 + 3] << 24),
      );
    }
    let [x, y, z, t] = h;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (y & z) | (~y & t);
        g = i;
      } else if (i < 32) {
        f = (t & y) | (~t & z);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = y ^ z ^ t;
        g = (3 * i + 5) % 16;
      } else {
        f = z ^ (y | ~t);
        g = (7 * i) % 16;
      }
      const v = (x + f + w[g] + Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296)) | 0;
      const n = shifts[(i >> 4) * 4 + (i % 4)];
      x = t;
      t = z;
      z = y;
      y = (y + ((v << n) | (v >>> (32 - n)))) | 0;
    }
    h = [(h[0] + x) | 0, (h[1] + y) | 0, (h[2] + z) | 0, (h[3] + t) | 0];
  }
  return bytesToHex(
    h.flatMap((v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]),
  );
}

export function sha1HexUpper(text: string): string {
  const src = utf8Encode(text);
  const bytes = Array.from(src);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  bytes.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
  bytes.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Array<number>(80);
  const rotl = (x: number, n: number) => ((x << n) | (x >>> (32 - n))) >>> 0;

  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = ((b & c) | (~b & d)) >>> 0;
        k = 0x5a827999;
      } else if (i < 40) {
        f = (b ^ c ^ d) >>> 0;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = ((b & c) | (b & d) | (c & d)) >>> 0;
        k = 0x8f1bbcdc;
      } else {
        f = (b ^ c ^ d) >>> 0;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  const hex = (n: number) => n.toString(16).padStart(8, "0");
  return (hex(h0) + hex(h1) + hex(h2) + hex(h3) + hex(h4)).toUpperCase();
}

export function zzcSign(payload: string): string {
  const digest = sha1HexUpper(payload);
  let head = "";
  for (const idx of ZZC_P1) head += digest.charAt(idx);
  let tail = "";
  for (const idx of ZZC_P2) tail += digest.charAt(idx);
  const mixed = new Uint8Array(ZZC_SCRAMBLE.length);
  for (let i = 0; i < ZZC_SCRAMBLE.length; i++) {
    mixed[i] = ZZC_SCRAMBLE[i] ^ parseInt(digest.slice(i * 2, i * 2 + 2), 16);
  }
  const body = bytesToBase64(mixed).replace(/[/\\+=]/g, "");
  return `zzc${head}${body}${tail}`.toLowerCase();
}

function gfMul(a: number, b: number): number {
  let r = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) r ^= a;
    a = ((a << 1) ^ (a & 0x80 ? 0x11b : 0)) & 0xff;
    b >>= 1;
  }
  return r;
}

const AES_SBOX: number[] = (() => {
  const box = new Array<number>(256);
  for (let x = 0; x < 256; x++) {
    let inv = x === 0 ? 0 : 1;
    if (x !== 0) {
      for (let i = 0; i < 254; i++) inv = gfMul(inv, x);
    }
    const rot = (n: number) => ((inv << n) | (inv >> (8 - n))) & 0xff;
    box[x] = inv ^ rot(1) ^ rot(2) ^ rot(3) ^ rot(4) ^ 0x63;
  }
  return box;
})();

export function aes128CbcEncrypt(keyBytes: Uint8Array, plainBytes: Uint8Array): Uint8Array {
  const rk = Array.from(keyBytes);
  let rc = 1;
  while (rk.length < 176) {
    let t = rk.slice(-4);
    if (rk.length % 16 === 0) {
      t = [AES_SBOX[t[1]] ^ rc, AES_SBOX[t[2]], AES_SBOX[t[3]], AES_SBOX[t[0]]];
      rc = gfMul(rc, 2);
    }
    for (let i = 0; i < 4; i++) rk.push(rk[rk.length - 16] ^ t[i]);
  }
  const pad = 16 - (plainBytes.length % 16);
  const data = new Uint8Array(plainBytes.length + pad);
  data.set(plainBytes);
  data.fill(pad, plainBytes.length);

  const out = new Uint8Array(data.length);
  let prev = Array.from(keyBytes);
  for (let off = 0; off < data.length; off += 16) {
    let state = new Array<number>(16);
    for (let i = 0; i < 16; i++) state[i] = data[off + i] ^ prev[i] ^ rk[i];
    for (let r = 1; r <= 10; r++) {
      state = state.map((v) => AES_SBOX[v]);
      const shifted = new Array<number>(16);
      for (let i = 0; i < 16; i++) {
        shifted[i] = state[(i % 4) + 4 * ((Math.floor(i / 4) + (i % 4)) % 4)];
      }
      state = shifted;
      if (r < 10) {
        for (let c = 0; c < 4; c++) {
          const i = c * 4;
          const [a, b, d, e] = [state[i], state[i + 1], state[i + 2], state[i + 3]];
          state[i] = gfMul(a, 2) ^ gfMul(b, 3) ^ d ^ e;
          state[i + 1] = a ^ gfMul(b, 2) ^ gfMul(d, 3) ^ e;
          state[i + 2] = a ^ b ^ gfMul(d, 2) ^ gfMul(e, 3);
          state[i + 3] = gfMul(a, 3) ^ b ^ d ^ gfMul(e, 2);
        }
      }
      for (let i = 0; i < 16; i++) state[i] ^= rk[r * 16 + i];
    }
    for (let i = 0; i < 16; i++) out[off + i] = state[i];
    prev = state;
  }
  return out;
}

export function rsaPkcs1EncryptBase64(modulusHex: string, message: string): string {
  const msgBytes = utf8Encode(message);
  const padLen = 128 - 3 - msgBytes.length;
  if (padLen < 8) throw new Error("RSA message too long");
  const pad: number[] = [];
  while (pad.length < padLen) {
    for (const b of secureRandomBytes(padLen - pad.length)) {
      if (b !== 0 && pad.length < padLen) pad.push(b);
    }
  }
  const block = new Uint8Array(128);
  block[0] = 0x00;
  block[1] = 0x02;
  block.set(pad, 2);
  block[2 + padLen] = 0x00;
  block.set(msgBytes, 3 + padLen);

  let base = BigInt(`0x${bytesToHex(block)}`);
  const mod = BigInt(`0x${modulusHex}`);
  let exp = 65537n;
  let result = 1n;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  const hexOut = result.toString(16).padStart(256, "0");
  const out = new Uint8Array(128);
  for (let i = 0; i < 128; i++) out[i] = parseInt(hexOut.slice(i * 2, i * 2 + 2), 16);
  return bytesToBase64(out);
}

function permuteBits(value: bigint, positions: readonly number[]): bigint {
  let out = 0n;
  for (const pos of positions) {
    out = (out << 1n) | ((value >> BigInt(pos)) & 1n);
  }
  return out;
}

function swapWordBytes(value: bigint): bigint {
  let res = 0n;
  for (let group = 0; group < 2; group++) {
    const word = (value >> BigInt((1 - group) * 32)) & 0xffffffffn;
    let rev = 0n;
    for (let i = 0; i < 4; i++) rev = (rev << 8n) | ((word >> BigInt(i * 8)) & 0xffn);
    res = (res << 32n) | rev;
  }
  return res;
}

function deriveDesSubkeys(seed: string): bigint[] {
  let key = 0n;
  for (let i = 0; i < 8; i++) key = (key << 8n) | BigInt(seed.charCodeAt(i));
  const bits = permuteBits(swapWordBytes(key), QRC_PC1);
  let left = Number(bits >> 28n);
  let right = Number(bits & 0xfffffffn);
  return QRC_ROTATIONS.map((shift) => {
    left = ((left << shift) | (left >>> (28 - shift))) & 0xfffffff;
    right = ((right << shift) | (right >>> (28 - shift))) & 0xfffffff;
    let subkey = 0n;
    for (let j = 0; j < 48; j++) {
      const pos = QRC_PC2[j];
      const bit = j < 24 ? (left >>> (pos - 28)) & 1 : pos > 0 ? (right >>> (pos - 1)) & 1 : 0;
      subkey = (subkey << 1n) | BigInt(bit);
    }
    return subkey;
  });
}

const QRC_SUBKEYS = QRC_KEY_SEEDS.map(deriveDesSubkeys);

function desBlock(block: bigint, subkeys: readonly bigint[], decrypt: boolean): bigint {
  const initial = permuteBits(block, QRC_IP);
  let left = initial >> 32n;
  let right = initial & 0xffffffffn;
  for (let round = 0; round < 16; round++) {
    const x = permuteBits(right, QRC_E) ^ subkeys[decrypt ? 15 - round : round];
    let sub = 0n;
    for (let box = 0; box < 8; box++) {
      const chunk = Number((x >> BigInt(42 - 6 * box)) & 63n);
      const row = ((chunk & 32) >> 4) | (chunk & 1);
      const col = (chunk >> 1) & 15;
      sub = (sub << 4n) | BigInt(QRC_SBOXES[box][row][col]);
    }
    const next = left ^ permuteBits(sub, QRC_P);
    left = right;
    right = next;
  }
  return permuteBits((right << 32n) | left, QRC_FP);
}

export function decryptQrcHex(hexCipher: string): string {
  const trimmed = hexCipher.trim();
  if (!trimmed) return "";
  if (!/^(?:[0-9a-fA-F]{16})+$/.test(trimmed)) {
    throw new Error("Invalid QRC ciphertext");
  }
  const bytes = new Uint8Array(trimmed.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
  }
  for (let i = 0; i < bytes.length; i += 8) {
    let block = 0n;
    for (let j = 0; j < 8; j++) block = (block << 8n) | BigInt(bytes[i + j]);
    block = swapWordBytes(block);
    block = desBlock(block, QRC_SUBKEYS[2], true);
    block = desBlock(block, QRC_SUBKEYS[1], false);
    block = swapWordBytes(desBlock(block, QRC_SUBKEYS[0], true));
    for (let j = 7; j >= 0; j--) {
      bytes[i + j] = Number(block & 0xffn);
      block >>= 8n;
    }
  }
  const inflated = unzlibSync(bytes);
  return utf8Decode(inflated);
}
