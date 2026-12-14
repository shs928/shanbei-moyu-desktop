// bays4 decryptor round-trip test: builds ciphertext with the REAL internal
// codec (extracted from the bundle) and verifies src/bays4.js decrypts it.
// Run: node tests/bays4_roundtrip.test.mjs
import { createRequire } from 'module';
import fs from 'fs';
import { fileURLToPath } from 'url';

const here = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(import.meta.url);

// instrument the original decode.js to expose its internal webpack modules

const orig = fs.readFileSync(new URL('../src/bays4.js', import.meta.url), 'utf8');
// strip our ESM wrapper: take the inner UMD (between the IIFE open and "return module.exports")
const start = orig.indexOf('!function');
const end = orig.indexOf('  return module.exports;');
if (start < 0 || end < 0) throw new Error('cannot extract UMD from src/bays4.js');
let umd = orig.slice(start, end);
// re-wrap with module exposure patch
umd = umd.replace('o(o.s = 3)', 'o(o.s = 3), module.__internal = { m1: o(1), m3: o(3) }');
const wrapped = `module.exports = (function () { const module = { exports: {} }; const exports = module.exports;\n${umd}\nreturn module.exports; })();\n`;
fs.writeFileSync(new URL('./.decode_instrumented.cjs', import.meta.url), wrapped);
const inst = require('./.decode_instrumented.cjs');
const internal = inst.__internal || inst;
const Codec = internal.m1?.default;
const Top = internal.m3?.default || internal.m3;

// import our ESM decrypt
const { decrypt } = await import(new URL('../src/bays4.js', import.meta.url));

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const ci = (t) => { const e = t.charCodeAt(); return 65 <= e ? e - 65 : e - 65 + 41; };
const validSign = (s) => ((32 * ci(s[0]) + ci(s[1])) * ci(s[2]) + ci(s[3])) % 32 <= 1;

const json = { status_code: 0, data: { word: 'hope', cn: 'n. 希望', list: [1, 'a', null] } };
const b64 = Buffer.from(JSON.stringify(json)).toString('base64');

const signs = [];
const pool = 'abcdefghijklmnopqrstuvwxyz0123456789ABCXYZ';
for (let n = 0; n < 3000 && signs.length < 10; n++) {
  let s = '';
  for (let k = 0; k < 4; k++) s += pool[Math.floor(Math.random() * pool.length)];
  if (validSign(s)) signs.push(s);
}

let pass = 0, fail = 0;
for (const sign of signs) {
  const codec = new Codec();
  codec.init(sign);
  const inter = codec._inter;
  let ct = sign;
  for (const c of b64) ct += c === '=' ? '=' : inter[c];
  let out = null;
  try { out = Top.d(ct); } catch {}
  let viaEsm = null;
  try { viaEsm = decrypt(ct); } catch {}
  const ok1 = (() => { try { return JSON.stringify(JSON.parse(out)) === JSON.stringify(json); } catch { return false; } })();
  const ok2 = (() => { try { return JSON.stringify(JSON.parse(viaEsm)) === JSON.stringify(json); } catch { return false; } })();
  if (ok1 && ok2) pass++; else { fail++; console.log('FAIL sign', sign, 'top:', ok1, 'esm:', ok2); }
}
// invalid input must not throw
const bad = decrypt('BAYShelloworld!!!') === null || decrypt('BAYShelloworld!!!') === '';
console.log(`round-trip: ${pass} pass / ${fail} fail; invalid-input safe: ${bad}`);
if (fail > 0 || !bad) process.exit(1);
