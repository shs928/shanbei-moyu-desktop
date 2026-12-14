// Business API layer: wraps the Rust `api_request` command, transparently
// decrypts bays4-encrypted `data` fields, and exposes typed helpers.
import { decrypt } from './bays4.js';

const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);

/** Low-level request. Returns { status, body } with decrypted data fields. */
export async function api(method, path, { query, body } = {}) {
  const r = await invoke('api_request', {
    method,
    path,
    query: query ?? null,
    body: body ?? null,
  });
  return { status: r.status, body: decryptBody(r.body) };
}

/** If body.data is a bays4 ciphertext string, replace it with the decrypted object. */
function decryptBody(body) {
  if (body && typeof body === 'object' && typeof body.data === 'string') {
    const plain = decrypt(body.data);
    if (plain) {
      let parsed;
      try {
        parsed = JSON.parse(plain);
      } catch {
        parsed = plain;
      }
      // keep outer fields (status_code / msg) and swap in decrypted data
      return { ...body, data: parsed, _decrypted: true };
    }
  }
  return body;
}

const get = (path, query) => api('GET', path, { query });
const post = (path, body) => api('POST', path, { body });
const put = (path, body) => api('PUT', path, { body });

// ---------- auth ----------
export async function sendSms(phone) {
  return post('/bayuser/sms', { phone_number: phone, sms_type: 1 });
}

export async function loginPhone(phone, code) {
  return post('/bayuser/auth/phone', { phone_number: phone, sms_code: code });
}

export async function importCookies(cookieHeader) {
  return invoke('import_cookies', { cookieHeader });
}

export async function logout() {
  return invoke('logout');
}

/** 200 = session alive. Also returns the current book payload. */
export async function checkLogin() {
  return get('/wordsapp/user_material_books/current');
}

// ---------- study flow ----------
export async function currentBook() {
  return get('/wordsapp/user_material_books/current');
}

/**
 * Today's learning items (bays4-encrypted).
 * @param bookId material book id, e.g. "kjjoq"
 * @param typeOf "NEW" | "REVIEW"
 */
export async function todayItems(bookId, typeOf, page = 1, ipp = 50) {
  return get(`/wordsapp/user_material_books/${bookId}/learning/words/today_learning_items`, {
    ipp,
    page,
    type_of: typeOf,
  });
}

/** Word senses for up to ~10 vocab ids at a time (bays4-encrypted). */
export async function vocabSenses(vocabIds, dictId) {
  const query = { vocab_ids: vocabIds.join(',') };
  if (dictId) query.dict_id = dictId;
  return get('/wordsapp/words/vocab_senses', query);
}

/** Word examples (bays4-encrypted). */
export async function vocabExamples(vocabIds, dictId) {
  const query = { vocab_ids: vocabIds.join(',') };
  if (dictId) query.dict_id = dictId;
  return get('/wordsapp/words/vocab_examples', query);
}

/** GET baseline item states before studying. */
export async function getSync(bookId) {
  return get(`/wordsapp/user_material_books/${bookId}/learning/items/sync`);
}

/** Today's task: { a_item_ids: [...new], c_item_ids: [...review] } (official entry flow). */
export async function getLearningStatuses(bookId) {
  return get(`/wordsapp/user_material_books/${bookId}/learning/statuses`);
}

/** Push study progress. Payload built by study.js buildSyncPayload. */
export async function putSync(bookId, payload) {
  return put(`/wordsapp/user_material_books/${bookId}/learning/items/sync`, payload);
}

/** Telemetry click event, mirrors the official web client. */
export async function mlog(payload) {
  return post('/lune/mlog', payload);
}
