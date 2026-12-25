export interface JarValidationResult {
  valid: boolean;
  zipValid: boolean;
  md5Verified: boolean | null;
  md5: string;
}

// 轻量 MD5。Web Crypto 不提供 MD5，CF/Node 都无法直接调用原生实现。
//
// 关键约束：
// - 每一步的和 a+f+x+t 都会超过 32 位，必须先截断再循环左移；
// - 收尾要按 MD5 规范做“初始值 + 压缩结果”，不能依赖步内变量循环方式；
// - 截断一律用 >>> 0。`(a + b) & 0xffffffff` 被去括号后会变成
//   `a + (b & 0xffffffff)`（& 优先级高于 +），语义完全变了。
const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

export function md5Hex(input: Uint8Array): string {
  const add32 = (a: number, b: number) => (a + b) >>> 0;
  const rotl = (v: number, s: number) => ((v << s) | (v >>> (32 - s))) >>> 0;

  // K[i] = floor(abs(sin(i + 1)) * 2^32)，运行时推导比抄 64 个常量更不容易写错。
  const k = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
  }

  const len = input.length;
  const padded = new Uint8Array((Math.floor((len + 8) / 64) + 1) * 64);
  padded.set(input);
  padded[len] = 0x80;
  const bitLen = len * 8;
  const dataView = new DataView(padded.buffer);
  dataView.setUint32(padded.length - 8, bitLen >>> 0, true);
  dataView.setUint32(padded.length - 4, Math.floor(bitLen / 0x100000000), true);

  const initA = 0x67452301, initB = 0xefcdab89, initC = 0x98badcfe, initD = 0x10325476;
  let a = initA, b = initB, c = initC, d = initD;
  const words = new Uint32Array(16);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = dataView.getUint32(offset + i * 4, true);
    const blockA = a, blockB = b, blockC = c, blockD = d;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (b & d) | (c & ~d);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) & 15;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) & 15;
      }
      // 规范里的“旋转”：新的 a 取旧的 d，b/c 顺移，算出的值写回 b。
      const previousD = d;
      d = c;
      c = b;
      b = add32(b, rotl(add32(add32(add32(a, f >>> 0), words[g]), k[i]), MD5_SHIFTS[i]));
      a = previousD;
    }
    a = add32(a, blockA);
    b = add32(b, blockB);
    c = add32(c, blockC);
    d = add32(d, blockD);
  }

  const out: number[] = [];
  for (const value of [a, b, c, d]) {
    out.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
  }
  return out.map((v) => v.toString(16).padStart(2, '0')).join('');
}

export function isValidZip(bytes: Uint8Array): boolean {
  if (bytes.length < 22) return false;
  // 允许标准 JAR（PK\x03\x04）和空 JAR（PK\x05\x06）两种头。
  const sig = bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24);
  if (sig !== 0x04034b50 && sig !== 0x06054b50) return false;
  if (bytes.length >= 4) {
    const end = bytes.length;
    // 有中央目录结束标记，且能取到中央目录偏移/大小。
    for (let i = Math.max(0, end - 65557); i + 22 <= end; i++) {
      if (bytes[i] === 0x50 && bytes[i+1] === 0x4b && bytes[i+2] === 0x05 && bytes[i+3] === 0x06) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const cdSize = view.getUint32(i + 12, true);
        const cdOffset = view.getUint32(i + 16, true);
        return cdOffset + cdSize <= bytes.length + 22;
      }
    }
  }
  return false;
}

export function validateJarBytes(bytes: Uint8Array, expectedMd5?: string | null): JarValidationResult {
  const md5 = md5Hex(bytes);
  const zipValid = isValidZip(bytes);
  const expected = typeof expectedMd5 === 'string' ? expectedMd5.trim().toLowerCase() : '';
  const md5Verified = expected ? md5 === expected : null;
  return {
    valid: zipValid && md5Verified !== false,
    zipValid,
    md5Verified,
    md5,
  };
}
