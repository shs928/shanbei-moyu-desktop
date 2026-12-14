// Learning session — rewritten against the REAL protocol observed from the
// official web client (captured via network tracing on web.shanbay.com/wordsweb):
//
//   GET /wordsapp/user_material_books/current            (plain JSON, no .data)
//     -> { materialbook_id, materialbook: { name, dictionary_id }, user_id, ... }
//   GET /wordsapp/user_material_books/{bookId}/learning/items/sync   (plain JSON)
//     -> { a_not_finished_items, c_not_finished_items, date, learning_time }
//        item = { item_id, schedule, failed_count, unknown_count }   // item_id == vocabulary_id
//   GET .../learning/statuses                            (plain JSON, progress counts)
//   GET /wordsapp/words/vocab_senses?vocab_ids=...&dict_id=...      (bays4 encrypted)
//     -> objects: [{ id, vocabulary_id, word, sound: { ipa_uk, ipa_us, audio_uk_urls, audio_us_urls }, senses: [{ pos, definition_cn, definition_en }] }]
//
//   PUT .../learning/items/sync  (flushed periodically + at round end):
//     { a_items: [unfinished...], a_items_known: [{ item_id, schedule: 3, failed_count }],
//       c_items: [], c_items_known: [], date: "YYYY-MM-DD", learning_time: seconds }
//     认识 -> schedule 3 (KNOWN); 不认识 -> stays unfinished, failed_count+1, re-queued today.
import { currentBook, vocabSenses, getSync, getLearningStatuses } from './api.js';

export function pick(obj, ...keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
}

/** bays4-encrypted endpoints wrap the payload in body.data; plain ones don't. */
function payloadOf(resp) {
  const b = resp && resp.body;
  if (!b) return null;
  return b._decrypted ? b.data : b.data !== undefined ? b.data : b;
}

/**
 * Load a study session from the real flow.
 * @returns { bookId, bookName, dictId, userId, date, learningTime, queue, statuses }
 */
export async function loadSession() {
  const bookResp = await currentBook();
  if (bookResp.status !== 200) throw new Error(`获取词书失败 (${bookResp.status})`);
  const book = payloadOf(bookResp) || {};
  console.debug('[study] current book raw:', bookResp.body);

  const bookId = pick(book, 'materialbook_id', 'id');
  if (!bookId) throw new Error('未能解析词书 ID，请查看控制台 [study] current book raw');
  const materialbook = book.materialbook || {};
  const bookName = pick(materialbook, 'name') || '词书';
  const dictId = pick(materialbook, 'dictionary_id', 'dict_id') || undefined;
  const userId = pick(book, 'user_id') ?? undefined;

  // today's queue: not-finished items (GET sync is plain JSON, no bays4)
  const syncResp = await getSync(bookId);
  if (syncResp.status !== 200) throw new Error(`获取今日任务失败 (${syncResp.status})`);
  const sync = payloadOf(syncResp) || {};
  console.debug('[study] sync baseline raw:', syncResp.body);
  const aItems = Array.isArray(sync.a_not_finished_items) ? sync.a_not_finished_items : [];
  const cItems = Array.isArray(sync.c_not_finished_items) ? sync.c_not_finished_items : [];

  // progress counts (plain JSON)
  let statuses = null;
  try {
    const st = await getLearningStatuses(bookId);
    if (st.status === 200) {
      statuses = payloadOf(st);
      console.debug('[study] statuses raw:', st.body);
    }
  } catch (e) {
    console.warn('[study] statuses failed:', e);
  }

  // word details (bays4 encrypted), batched like the official client
  const allIds = [...aItems, ...cItems].map((i) => pick(i, 'item_id', 'id')).filter(Boolean);
  const sensesByVocab = {};
  for (let i = 0; i < allIds.length; i += 10) {
    try {
      const r = await vocabSenses(allIds.slice(i, i + 10), dictId);
      const d = payloadOf(r);
      for (const o of (d && d.objects) || []) {
        const vid = String(pick(o, 'vocabulary_id', 'id'));
        if (vid) sensesByVocab[vid] = o;
      }
    } catch (e) {
      console.warn('[study] senses batch failed:', e);
    }
  }
  console.debug('[study] senses sample:', Object.values(sensesByVocab)[0]);

  const mkCard = (it, isReview) => {
    const vid = String(pick(it, 'item_id', 'id'));
    const v = sensesByVocab[vid] || {};
    const sound = v.sound || {};
    return {
      isReview,
      itemId: vid,
      word: v.word || vid,
      ipaUk: sound.ipa_uk || '',
      ipaUs: sound.ipa_us || '',
      audioUk: (sound.audio_uk_urls || [])[0] || '',
      audioUs: (sound.audio_us_urls || [])[0] || '',
      senses: (v.senses || []).map((s) => ({
        pos: s.pos || '',
        cn: s.definition_cn || s.definition || '',
        en: s.definition_en || '',
      })),
      cnDef:
        (v.senses || []).map((s) => [s.pos, s.definition_cn].filter(Boolean).join('. ')).join('\n') ||
        (v.senses || []).map((s) => s.definition_cn).filter(Boolean).join('\n') ||
        '（无释义）',
      schedule: pick(it, 'schedule') ?? 0,
      failedCount: pick(it, 'failed_count') ?? 0,
    };
  };

  const queue = [
    ...aItems.map((it) => mkCard(it, false)),
    ...cItems.map((it) => mkCard(it, true)),
  ];

  return {
    bookId,
    bookName,
    dictId,
    userId,
    date: sync.date,
    learningTime: sync.learning_time || 0,
    statuses,
    queue,
  };
}

/**
 * Build the PUT sync payload with the exact official semantics.
 * - known answers   -> *_items_known: { item_id, schedule: 3, failed_count }
 * - unknown answers -> *_items (unfinished): { item_id, schedule (kept), failed_count +1 }
 * - untouched items pass through in *_items unchanged
 */
export function buildSyncPayload(answers, session, learningTime) {
  const answeredKnown = new Map();
  const answeredUnknown = new Map();
  for (const { card, known } of answers) {
    if (known) answeredKnown.set(card.itemId, card);
    else answeredUnknown.set(card.itemId, card);
  }

  // rebuild the full unfinished lists from the queue (passed through + unknowns)
  const unfinished = [];
  for (const card of session.queue) {
    if (answeredKnown.has(card.itemId)) continue;
    if (answeredUnknown.has(card.itemId)) {
      unfinished.push({
        item_id: card.itemId,
        schedule: card.schedule ?? 0,
        failed_count: (card.failedCount || 0) + 1,
      });
    } else {
      unfinished.push({
        item_id: card.itemId,
        schedule: card.schedule ?? 0,
        failed_count: card.failedCount || 0,
      });
    }
  }

  const a_items = [];
  const c_items = [];
  for (const it of unfinished) {
    const card = session.queue.find((c) => c.itemId === it.item_id);
    (card && card.isReview ? c_items : a_items).push(it);
  }
  const a_items_known = [];
  const c_items_known = [];
  for (const [, card] of answeredKnown) {
    (card.isReview ? c_items_known : a_items_known).push({
      item_id: card.itemId,
      schedule: 3,
      failed_count: card.failedCount || 0,
    });
  }

  return {
    a_items,
    a_items_known,
    c_items,
    c_items_known,
    date: (session.date || new Date().toISOString().slice(0, 10)).slice(0, 10),
    learning_time: Math.round(learningTime),
  };
}

/** Telemetry event — mirrors the official web client exactly (user_id:{}, word_type:"0"). */
export function buildMlog(card, known) {
  return {
    action: 'user_word_learning_click',
    biz: 'mdefault',
    data: {
      user_id: {},
      word: card.word,
      word_type: '0',
      clk_too_easy: '0',
      clk_hint: '0',
      clk_know: known ? '1' : '0',
      clk_not_known: known ? '0' : '1',
    },
  };
}
