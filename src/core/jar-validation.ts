export interface JarValidationResult {
  valid: boolean;
  zipValid: boolean;
  md5Verified: boolean | null;
  md5: string;
}

// 轻量 MD5。Web Crypto 不提供 MD5，CF/Node 都无法直接调用原生实现。
export function md5Hex(input: Uint8Array): string {
  const add32 = (a: number, b: number) => (a + b) & 0xffffffff;
  const ff = (a: number, b: number, c: number, d: number, x: number, s: number, t: number) => add32(b, ((a + ((b & c) | (~b & d)) + x + t) << s | (a + ((b & c) | (~b & d)) + x + t) >>> (32 - s)));
  const gg = (a: number, b: number, c: number, d: number, x: number, s: number, t: number) => add32(b, (((a + ((b & d) | (c & ~d)) + x + t) << s) | ((a + ((b & d) | (c & ~d)) + x + t) >>> (32 - s))));
  const hh = (a: number, b: number, c: number, d: number, x: number, s: number, t: number) => add32(b, (((a + (b ^ c ^ d) + x + t) << s) | ((a + (b ^ c ^ d) + x + t) >>> (32 - s))));
  const ii = (a: number, b: number, c: number, d: number, x: number, s: number, t: number) => add32(b, (((a + (c ^ (b | ~d)) + x + t) << s) | ((a + (c ^ (b | ~d)) + x + t) >>> (32 - s))));
  const bytes = input;
  const len = bytes.length;
  const withPadding = new Uint8Array((((len + 8) >>> 6) + 1) * 64);
  withPadding.set(bytes);
  withPadding[len] = 0x80;
  const bitLen = len * 8;
  const dataView = new DataView(withPadding.buffer);
  dataView.setUint32(withPadding.length - 8, bitLen >>> 0, true);
  dataView.setUint32(withPadding.length - 4, Math.floor(bitLen / 0x100000000), true);
  let a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476;
  const x = new Uint32Array(16);
  for (let i = 0; i < withPadding.length; i += 64) {
    for (let j = 0; j < 16; j++) x[j] = dataView.getUint32(i + j * 4, true);
    const [aa, bb, cc, dd] = [a, b, c, d];
    a = ff(a,b,c,d,x[0],7,-680876936); d = ff(d,a,b,c,x[1],12,-389564586); c = ff(c,d,a,b,x[2],17,606105819); b = ff(b,c,d,a,x[3],22,-1044525330);
    a = ff(a,b,c,d,x[4],7,-176418897); d = ff(d,a,b,c,x[5],12,1200080426); c = ff(c,d,a,b,x[6],17,-1473231341); b = ff(b,c,d,a,x[7],22,-45705983);
    a = ff(a,b,c,d,x[8],7,1770035416); d = ff(d,a,b,c,x[9],12,-1958414417); c = ff(c,d,a,b,x[10],17,-42063); b = ff(b,c,d,a,x[11],22,-1990404162);
    a = ff(a,b,c,d,x[12],7,1804603682); d = ff(d,a,b,c,x[13],12,-40341101); c = ff(c,d,a,b,x[14],17,-1502002290); b = ff(b,c,d,a,x[15],22,1236535329);
    a = gg(a,b,c,d,x[1],5,-165796510); d = gg(d,a,b,c,x[6],9,-1069501632); c = gg(c,d,a,b,x[11],14,643717713); b = gg(b,c,d,a,x[0],20,-373897302);
    a = gg(a,b,c,d,x[5],5,-701558691); d = gg(d,a,b,c,x[10],9,38016083); c = gg(c,d,a,b,x[15],14,-660478335); b = gg(b,c,d,a,x[4],20,-405537848);
    a = gg(a,b,c,d,x[9],5,568446438); d = gg(d,a,b,c,x[14],9,-1019803690); c = gg(c,d,a,b,x[3],14,-187363961); b = gg(b,c,d,a,x[8],20,1163531501);
    a = gg(a,b,c,d,x[13],5,-1444681467); d = gg(d,a,b,c,x[2],9,-51403784); c = gg(c,d,a,b,x[7],14,1735328473); b = gg(b,c,d,a,x[12],20,-1926607734);
    a = hh(a,b,c,d,x[5],4,-378558); d = hh(d,a,b,c,x[8],11,-2022574463); c = hh(c,d,a,b,x[11],16,1839030562); b = hh(b,c,d,a,x[14],23,-35309556);
    a = hh(a,b,c,d,x[1],4,-1530992060); d = hh(d,a,b,c,x[4],11,1272893353); c = hh(c,d,a,b,x[7],16,-155497632); b = hh(b,c,d,a,x[10],23,-1094730640);
    a = hh(a,b,c,d,x[13],4,681279174); d = hh(d,a,b,c,x[0],11,-358537222); c = hh(c,d,a,b,x[3],16,-722521979); b = hh(b,c,d,a,x[6],23,76029189);
    a = hh(a,b,c,d,x[9],4,-640364487); d = hh(d,a,b,c,x[12],11,-421815835); c = hh(c,d,a,b,x[15],16,530742520); b = hh(b,c,d,a,x[2],23,-995338651);
    a = ii(a,b,c,d,x[0],6,-198630844); d = ii(d,a,b,c,x[7],10,1126891415); c = ii(c,d,a,b,x[14],15,-1416354905); b = ii(b,c,d,a,x[5],21,-574340890);
    a = ii(a,b,c,d,x[12],6,-1700485571); d = ii(d,a,b,c,x[3],10,-1894986606); c = ii(c,d,a,b,x[10],15,-1051523); b = ii(b,c,d,a,x[1],21,-2054922799);
    a = ii(a,b,c,d,x[8],6,1873313359); d = ii(d,a,b,c,x[15],10,-30611744); c = ii(c,d,a,b,x[6],15,-1560198380); b = ii(b,c,d,a,x[13],21,1309151649);
    a = ii(a,b,c,d,x[4],6,-145523070); d = ii(d,a,b,c,x[11],10,-1120210379); c = ii(c,d,a,b,x[2],15,718787259); b = ii(b,c,d,a,x[9],21,-343485551);
    a = add32(a, aa); b = add32(b, bb); c = add32(c, cc); d = add32(d, dd);
  }
  const out = [a,b,c,d].flatMap(v => { const r=[]; for(let i=0;i<4;i++) r.push((v >>> (i*8)) & 0xff); return r; });
  return out.map(v => v.toString(16).padStart(2,'0')).join('');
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
