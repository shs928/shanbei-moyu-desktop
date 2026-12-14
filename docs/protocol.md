# 扇贝 wordsapp 协议逆向笔记

> 本笔记用于互操作性研究与项目维护，基于对官方 Web 客户端（web.shanbay.com/wordsweb）的公开行为观察整理，不含任何账号隐私数据。所有接口均需登录 Cookie。

## 总览

| 项 | 值 |
|---|---|
| API 基址 | `https://apiv3.shanbay.com` |
| 鉴权 | Cookie（`auth_token` 为 JWT，配合 `csrftoken`） |
| CSRF | 写操作需 `X-CSRFToken` 头（取自 `csrftoken` cookie） |
| UA | 浏览器 UA（官方 Web 端为 Chrome） |
| 加密 | 部分 GET 的 `data` 字段为 bays4 密文（见下） |
| 限流 | 偶发 `412`，官方前端重试 20 次 × 500ms |

## 学习流（官方 Web 端实际调用序列，抓包实测）

```
GET  /wordsapp/user_material_books/current
     → 明文 JSON：{ materialbook_id, materialbook: { name, dictionary_id }, user_id, ... }
       ※ 学习类路径用的是 materialbook_id（如 "bklsbu"），不是顶层 id

GET  /wordsapp/user_material_books/{bookId}/learning/items/sync
     → 明文 JSON：{ a_not_finished_items, c_not_finished_items, date, learning_time }
       item = { item_id, schedule, failed_count, unknown_count }
       ※ item_id == vocabulary_id；a=今日新词队列，c=今日复习队列
       ※ 这就是今日任务队列的来源（today_learning_items 是旧接口，官方已不用）

GET  /wordsapp/user_material_books/{bookId}/learning/statuses
     → 明文 JSON：{ a_count, a_finished_count, c_count, c_finished_count, remaining_count, ... }

GET  /wordsapp/words/vocab_senses?vocab_ids=id1,id2,...&dict_id=...
     → bays4 加密；objects: [{ vocabulary_id, word,
        sound: { ipa_uk, ipa_us, audio_uk_urls[], audio_us_urls[] },
        senses: [{ pos, definition_cn, definition_en }] }]

PUT  /wordsapp/user_material_books/{bookId}/learning/items/sync
     → 回传学习进度（见下）

POST /lune/mlog
     → 行为埋点（官方连 user_id 都发 {}、word_type 恒为 "0"）
```

词表还配套 `vocab_examples`、`ext_examples`、`vocabulary_freqs`（例句/词频），本项目 MVP 未使用。

## sync PUT 语义（真实抓包校准）

```json
{
  "a_items":       [ { "item_id": "…", "schedule": 0, "failed_count": 0 } ],
  "a_items_known": [ { "item_id": "…", "schedule": 3, "failed_count": 0 } ],
  "c_items":       [],
  "c_items_known": [],
  "date": "2026-12-14",
  "learning_time": 225
}
```

- 调度枚举：`INIT=0, UNKNOWN=1, TEST=2, KNOWN=3`（来自官方 bundle 的 `rr` 枚举）
- 答「认识」→ 进 `*_items_known`，`schedule: 3`，`failed_count` 保留历史失败数
- 答「不认识」→ 留在 `*_items`（未完成队列），`failed_count + 1`，官方客户端将其在今日轮末重现
- `*_items` 必须携带**全部**未完成项（原样透传 baseline），不是只发答错的
- **没有** `updated_at`、没有 `ca_items_unknown / cc_items_unknown`（与部分 API 文档示例不同）
- `learning_time` 为累计秒数；整轮结束或定期 flush

## bays4 响应加密

密文 = 4 字符 `sign` + 符号串（符号表仅 `A-Z2-7` 与 `=`）。

- 前 4 字符须通过版本校验：`((32·i(c₀)+i(c₁))·i(c₂)+i(c₃)) mod 32 ≤ 1`（`i` 为字符编码映射）
- `sign` 作为 PRNG 种子（TinyMT 变体）生成一棵 trie，把标准 Base64 的 64 个字符逐一映射为 1–6 个 base32 符号
- 解密：trie 反查符号 → 还原 Base64 → 解码得到 UTF-8 JSON
- 实现：`src/bays4.js`（官方脚本原样嵌入）；回环测试 `tests/bays4_roundtrip.test.mjs`（用官方内部 codec 生成密文验证解密，10/10 通过）

## 登录（为什么用 Cookie 导入）

- `POST /bayuser/sms` 发验证码需要阿里云 nvc 人机验证 token（`X-API-AFS-NVC` / `X-API-AFS-SCENE: nvc_message_h5`），无头客户端无法生成 → 短信登录不可行
- `POST /bayuser/auth/phone {phone_number, sms_code}` 本身可用（前提是拿到验证码）
- `auth_token` 是账号级 JWT（有效期数年），与机器无关 → Cookie 导入一次长期有效

## 抓包方法（如何复现本笔记）

1. 浏览器登录 web.shanbay.com，进入 wordsweb 学习页
2. DevTools → Network 过滤 `apiv3.shanbay.com`
3. 学习若干词，观察 PUT items/sync 的载荷演化
4. 也可用 `tools/` 下的脚本离线探测（`node tools/probe_api.mjs "Cookie: …"`）

## 风险与合规

- 与官方 Web 端同端点、同埋点、同 UA，仅操作本人账号
- 服务端可能随时调整协议或风控策略；遇到失效优先检查本笔记对应接口的返回结构变化
