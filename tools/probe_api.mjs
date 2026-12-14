// Offline API probe: fetches the real endpoints with the imported cookie and
// decrypts bays4 responses using the project's own decryptor.
import { decrypt } from '../src/bays4.js';

const COOKIE = process.argv[2];
const BASE = 'https://apiv3.shanbay.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

async function get(path, query = {}) {
  const qs = new URLSearchParams(query).toString();
  const url = `${BASE}${path}${qs ? '?' + qs : ''}`;
  const r = await fetch(url, {
    headers: {
      'User-Agent': UA,
      accept: 'application/json',
      cookie: COOKIE,
      referer: 'https://web.shanbay.com/',
    },
  });
  const text = await r.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { _raw: text.slice(0, 200) }; }
  let data = body.data;
  if (typeof data === 'string' && data.length > 8) {
    const plain = decrypt(data);
    if (plain) {
      try { data = JSON.parse(plain); } catch { data = plain; }
    }
  }
  return { status: r.status, body, data };
}

const show = (name, v, depth = 2) =>
  console.log(`\n=== ${name} ===\n` + JSON.stringify(v, null, depth).slice(0, 2600));

const book = await get('/wordsapp/user_material_books/current');
show('current book', { status: book.status, keys: Object.keys(book.body || {}), id: book.body?.id, materialbook_keys: book.body?.materialbook && Object.keys(book.body.materialbook), name: book.body?.materialbook?.name, dict: book.body?.materialbook?.dictionary_id, user: book.body?.user_id ?? book.body?.user });

const bookId = book.body?.materialbook_id || book.body?.id;
const dictId = book.body?.materialbook?.dictionary_id;

const statuses = await get(`/wordsapp/user_material_books/${bookId}/learning/statuses`);
show('statuses', { status: statuses.status, data: statuses.data });

const today = await get(`/wordsapp/user_material_books/${bookId}/learning/words/today_learning_items`, { ipp: 5, page: 1, type_of: 'NEW' });
const items = today.data?.objects || [];
show('today NEW', { status: today.status, dataKeys: today.data && Object.keys(today.data), firstItem: items[0], count: items.length }, 3);

// vocab ids from today items — try common field names
const ids = items.map((i) => i.vocabulary_id || i.vocab_id || i.id).filter(Boolean).slice(0, 5);
if (ids.length) {
  const senses = await get('/wordsapp/words/vocab_senses', { vocab_ids: ids.join(','), dict_id: dictId });
  show('vocab_senses', { status: senses.status, first: (senses.data?.objects || [])[0] }, 3);
}

const sync = await get(`/wordsapp/user_material_books/${bookId}/learning/items/sync`);
show('items/sync GET', { status: sync.status, data: sync.data }, 2);
