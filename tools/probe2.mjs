// Focused probe: exact envelope of statuses/sync + full item structure.
import { decrypt } from '../src/bays4.js';

const COOKIE = process.argv[2];
const BASE = 'https://apiv3.shanbay.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

async function get(path, query = {}) {
  const qs = new URLSearchParams(query).toString();
  const r = await fetch(`${BASE}${path}${qs ? '?' + qs : ''}`, {
    headers: { 'User-Agent': UA, accept: 'application/json', cookie: COOKIE, referer: 'https://web.shanbay.com/' },
  });
  const text = await r.text();
  let body; try { body = JSON.parse(text); } catch { body = { _raw: text.slice(0, 300) }; }
  return { status: r.status, body, data: unwrap(body) };
}
function unwrap(body) {
  let d = body?.data;
  if (typeof d === 'string' && d.length > 8) {
    const plain = decrypt(d);
    if (plain) { try { d = JSON.parse(plain); } catch { d = plain; } }
  }
  return d;
}

const book = await get('/wordsapp/user_material_books/current');
const bookId = book.body.materialbook_id;
console.log('bookId:', bookId, '| new_count:', book.body.new_count, '| review_count:', book.body.review_count);

const statuses = await get(`/wordsapp/user_material_books/${bookId}/learning/statuses`);
console.log('\n=== statuses raw body keys ===');
console.log(Object.keys(statuses.body || {}));
console.log('statuses.data:', JSON.stringify(statuses.data)?.slice(0, 600));

const sync = await get(`/wordsapp/user_material_books/${bookId}/learning/items/sync`);
console.log('\n=== sync GET raw body keys ===');
console.log(Object.keys(sync.body || {}));
console.log('sync.data:', JSON.stringify(sync.data)?.slice(0, 800));

const today = await get(`/wordsapp/user_material_books/${bookId}/learning/words/today_learning_items`, { ipp: 3, page: 1, type_of: 'NEW' });
console.log('\n=== today NEW envelope ===');
console.log('body keys:', Object.keys(today.body || {}), 'total:', today.data?.total);
const it = (today.data?.objects || [])[0];
if (it) {
  console.log('item keys:', Object.keys(it));
  const { vocab_with_senses, ...rest } = it;
  console.log('item sans vocab:', JSON.stringify(rest));
  if (vocab_with_senses) {
    const { senses, sound, ...vrest } = vocab_with_senses;
    console.log('vocab sans senses:', JSON.stringify(vrest).slice(0, 400));
    console.log('sound:', JSON.stringify({ ipa_uk: sound?.ipa_uk, ipa_us: sound?.ipa_us }));
    console.log('senses[0]:', JSON.stringify(senses?.[0])?.slice(0, 300));
    console.log('senses count:', senses?.length);
  }
}
