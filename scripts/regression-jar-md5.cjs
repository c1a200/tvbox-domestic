const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildSync } = require('esbuild');

// md5Hex 是纯 JS 实现，曾被“累加后未截断到 32 位就循环左移”的 bug 让所有
// 摘要全部出错，进而把 HTTP 200、ZIP 正常的 JAR 判成 md5 不匹配。这里用
// Node 原生 crypto 做逐字节对照，并固定几个公开的已知向量。
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, 'jar-md5.cjs');
buildSync({
  entryPoints: [path.join(root, 'src/core/jar-validation.ts')],
  bundle: true, platform: 'node', target: 'node18', format: 'cjs', outfile,
});

const { md5Hex, validateJarBytes } = require(outfile);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function nodeMd5(bytes) {
  return crypto.createHash('md5').update(Buffer.from(bytes)).digest('hex');
}

function check(label, bytes) {
  const actual = md5Hex(bytes);
  const expected = nodeMd5(bytes);
  assert(actual === expected, `${label}: expected ${expected}, got ${actual}`);
}

// 公开已知向量。
const knownVectors = [
  ['', 'd41d8cd98f00b204e9800998ecf8427e'],
  ['abc', '900150983cd24fb0d6963f7d28e17f72'],
  ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
  ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
  ['12345678901234567890123456789012345678901234567890123456789012345678901234567890',
    '57edf4a22be3c955ac49da2e2107b67a'],
];
for (const [text, expected] of knownVectors) {
  const actual = md5Hex(new TextEncoder().encode(text));
  assert(actual === expected, `known vector ${JSON.stringify(text)}: expected ${expected}, got ${actual}`);
}

// 覆盖 padding 边界：55/56 触发额外分组，63/64/65 跨块，以及多块大输入。
const lengths = [0, 1, 2, 3, 7, 8, 15, 31, 32, 54, 55, 56, 57, 63, 64, 65, 119, 120, 121,
  127, 128, 129, 1000, 4096, 65535, 65536, 100000, 1000003, 4000000];
for (const len of lengths) {
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = (i * 31 + (i >>> 8) * 17 + (i >>> 16)) & 0xff;
  check(`length ${len}`, bytes);
}

// 随机数据，确保高位字节、全 0xff、全 0x00 都不会让符号位处理出错。
for (let round = 0; round < 20; round++) {
  const len = crypto.randomInt(0, 5000);
  check(`random #${round}`, crypto.randomBytes(len));
}
check('all 0x00', new Uint8Array(2048));
check('all 0xff', new Uint8Array(2048).fill(0xff));

// 子视图不能读错 offset：JAR 下载后可能来自共享 ArrayBuffer 的切片。
const backing = new Uint8Array(300);
for (let i = 0; i < backing.length; i++) backing[i] = i & 0xff;
const view = backing.subarray(37, 211);
assert(md5Hex(view) === nodeMd5(view), 'subarray md5 mismatch');

// validateJarBytes 的结论必须和真实摘要一致。
const abc = new TextEncoder().encode('abc');
assert(validateJarBytes(abc, '900150983cd24fb0d6963f7d28e17f72').md5Verified === true, 'md5 match not verified');
assert(validateJarBytes(abc, '00000000000000000000000000000000').md5Verified === false, 'md5 mismatch not detected');
assert(validateJarBytes(abc, ' 900150983CD24FB0D6963F7D28E17F72 ').md5Verified === true, 'md5 compare must ignore case/space');
assert(validateJarBytes(abc, null).md5Verified === null, 'missing md5 must be unknown, not false');

console.log('jar md5 regression passed');
