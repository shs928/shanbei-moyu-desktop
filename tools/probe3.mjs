// Final probe: sync baseline item structure + learning_items mapping + REVIEW shape.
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
  let data = body.data;
  if (typeof data === 'string' && data.length > 8) {
    const plain = decrypt(data);
    if (plain) { try { data = JSON.parse(plain); } catch { data = plain; } }
  }
  return { status: r.status, body, data };
}

const book = await get('/wordsapp/user_material_books/current');
const bookId = book.body.materialbook_id;

const sync = await get(`/wordsapp/user_material_books/${bookId}/learning/items/sync`);
console.log('=== a_not_finished_items[0] ===');
console.log(JSON.stringify(sync.body.a_not_finished_items?.[0]));
console.log('a count:', sync.body.a_not_finished_items?.length, 'c count:', sync.body.c_not_finished_items?.length);
console.log('\n=== c_not_finished_items[0] ===');
console.log(JSON.stringify(sync.body.c_not_finished_items?.[0]));

const review = await get(`/wordsapp/user_material_books/${bookId}/learning/words/today_learning_items`, { ipp: 2, page: 1, type_of: 'REVIEW' });
console.log('\n=== today REVIEW first item (full) ===');
console.log(JSON.stringify((review.data?.objects || [])[0])?.slice(0, 700));

const li = await get(`/wordsapp/user_material_books/${bookId}/learning/words/learning_items`, { ipp: 2, page: 1 });
console.log('\n=== learning/words/learning_items ===');
console.log('status:', li.status, 'data keys:', li.data && Object.keys(li.data));
const litem = (li.data?.objects || [])[0];
if (litem) {
  console.log('item keys:', Object.keys(litem));
  console.log(JSON.stringify(litem).slice(0, 500));
}
