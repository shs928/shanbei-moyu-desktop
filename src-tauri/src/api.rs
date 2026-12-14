// HTTP layer: reqwest + persistent cookie jar, mirrors the official web client
// (web.shanbay.com/wordsweb) request shape: JSON bodies, X-CSRFToken from the
// csrftoken cookie, Edge UA, and 412 retry-with-backoff like the web app does.
use reqwest::{Client, Method};
use reqwest_cookie_store::{CookieStore, CookieStoreMutex};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Arc, time::Duration};
use tauri::{AppHandle, Manager, State};

const BASE: &str = "https://apiv3.shanbay.com";
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
const REFERER: &str = "https://web.shanbay.com/wordsweb/";
const ORIGIN: &str = "https://web.shanbay.com";
const MAX_412_RETRIES: u32 = 20;

pub struct ApiState {
    client: Client,
    jar: Arc<CookieStoreMutex>,
    cookie_path: PathBuf,
}

pub fn init(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&dir)?;
    let cookie_path = dir.join("cookies.json");

    let store = load_store(&cookie_path);
    let jar = Arc::new(CookieStoreMutex::new(store));
    let client = Client::builder()
        .user_agent(UA)
        .cookie_provider(jar.clone())
        .timeout(Duration::from_secs(30))
        .build()?;

    app.manage(ApiState {
        client,
        jar,
        cookie_path,
    });
    Ok(())
}

fn load_store(path: &PathBuf) -> CookieStore {
    match std::fs::read_to_string(path) {
        Ok(s) if !s.trim().is_empty() => serde_json::from_str(&s).unwrap_or_default(),
        _ => CookieStore::default(),
    }
}

fn save_store(state: &ApiState) {
    if let Ok(store) = state.jar.lock() {
        if let Ok(s) = serde_json::to_string_pretty(&*store) {
            let _ = std::fs::write(&state.cookie_path, s);
        }
    }
}

/// csrftoken cookie value for the X-CSRFToken header (PUT/POST).
fn csrf_token(state: &ApiState) -> Option<String> {
    let store = state.jar.lock().ok()?;
    for cookie in store.iter_any() {
        if cookie.name() == "csrftoken" {
            return Some(cookie.value().to_string());
        }
    }
    None
}

fn build_request(
    state: &ApiState,
    method: &str,
    path: &str,
    query: Option<&Value>,
    body: Option<&Value>,
) -> Result<reqwest::RequestBuilder, String> {
    let m = Method::from_bytes(method.to_uppercase().as_bytes())
        .map_err(|e| format!("invalid method: {e}"))?;
    let url = if path.starts_with("http") {
        path.to_string()
    } else {
        format!("{BASE}{path}")
    };
    let mut req = state.client.request(m, &url);
    if let Some(q) = query {
        let pairs = flatten_query(q);
        if !pairs.is_empty() {
            req = req.query(&pairs);
        }
    }
    if let Some(b) = body {
        req = req.json(b);
    }
    req = req.header(reqwest::header::REFERER, REFERER);
    req = req.header(reqwest::header::ORIGIN, ORIGIN);
    if let Some(csrf) = csrf_token(state) {
        req = req.header("X-CSRFToken", csrf);
    }
    Ok(req)
}

fn flatten_query(v: &Value) -> Vec<(String, String)> {
    let mut out = Vec::new();
    match v {
        Value::Object(map) => {
            for (k, val) in map {
                let s = match val {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                out.push((k.clone(), s));
            }
        }
        _ => {}
    }
    out
}

/// Generic passthrough: returns { status, body } with the raw JSON body
/// (bays4-encrypted `data` fields are decrypted on the JS side).
/// Retries on 412 with 500ms backoff, matching the official web client.
#[tauri::command]
pub async fn api_request(
    state: State<'_, ApiState>,
    method: String,
    path: String,
    query: Option<Value>,
    body: Option<Value>,
) -> Result<Value, String> {
    let mut attempt: u32 = 0;
    loop {
        let req = build_request(&state, &method, &path, query.as_ref(), body.as_ref())?;
        let resp = req
            .send()
            .await
            .map_err(|e| format!("network error: {e}"))?;
        let status = resp.status().as_u16();
        let text = resp
            .text()
            .await
            .map_err(|e| format!("read error: {e}"))?;
        save_store(&state);

        if status == 412 && attempt < MAX_412_RETRIES {
            attempt += 1;
            tokio::time::sleep(Duration::from_millis(500)).await;
            continue;
        }

        let body_json: Value = serde_json::from_str(&text)
            .unwrap_or_else(|_| json!({ "_raw": text }));
        return Ok(json!({ "status": status, "body": body_json }));
    }
}

/// POST /bayuser/sms {phone_number, sms_type: 1}
#[tauri::command]
pub async fn send_sms(state: State<'_, ApiState>, phone: String) -> Result<Value, String> {
    api_request(
        state,
        "POST".into(),
        "/bayuser/sms".into(),
        None,
        Some(json!({ "phone_number": phone, "sms_type": 1 })),
    )
    .await
}

/// POST /bayuser/auth/phone {phone_number, sms_code}
#[tauri::command]
pub async fn login_phone(
    state: State<'_, ApiState>,
    phone: String,
    code: String,
) -> Result<Value, String> {
    let r = api_request(
        state,
        "POST".into(),
        "/bayuser/auth/phone".into(),
        None,
        Some(json!({ "phone_number": phone, "sms_code": code })),
    )
    .await?;
    // login sets fresh cookies; persist immediately
    Ok(r)
}

/// Import a browser Cookie request header ("k=v; k2=v2; ...") for shanbay.
/// set_cookies() parses each value as a *Set-Cookie*, so the whole request
/// header must NOT be passed in one piece (only the first pair would survive
/// and the rest would be swallowed as ignored attributes). Instead each
/// k=v pair is inserted as a Domain=.shanbay.com cookie.
#[tauri::command]
pub async fn import_cookies(
    state: State<'_, ApiState>,
    cookie_header: String,
) -> Result<Value, String> {
    use reqwest::cookie::CookieStore as _;
    // tolerate "Cookie:" prefix and cmd-escaped curl pastes (^%^7B -> %7B)
    let mut raw = cookie_header.trim().to_string();
    if let Some(stripped) = raw.strip_prefix("Cookie:") {
        raw = stripped.trim().to_string();
    }
    if raw.contains('^') && (raw.contains("^%^") || raw.contains("^^")) {
        raw = raw.replace('^', "");
    }
    let url: reqwest::Url = "https://apiv3.shanbay.com/"
        .parse()
        .map_err(|e| format!("bad url: {e}"))?;
    let mut imported = 0usize;
    for pair in raw.split(';') {
        let pair = pair.trim();
        if !pair.contains('=') || pair.is_empty() {
            continue;
        }
        // pass Set-Cookie-style input through unchanged, else add Domain/Path
        let set_cookie = if pair.to_ascii_lowercase().contains("domain=") {
            pair.to_string()
        } else {
            format!("{pair}; Domain=.shanbay.com; Path=/")
        };
        let Ok(hv) = reqwest::header::HeaderValue::from_str(&set_cookie) else {
            continue; // non-ASCII cookie values etc.
        };
        let values = vec![hv];
        let mut iter = values.iter();
        state.jar.set_cookies(&mut iter, &url);
        imported += 1;
    }
    save_store(&state);
    Ok(json!({ "ok": true, "imported": imported }))
}

/// Wipe persisted session.
#[tauri::command]
pub async fn logout(state: State<'_, ApiState>) -> Result<Value, String> {
    {
        let mut store = state
            .jar
            .lock()
            .map_err(|e| format!("cookie store lock: {e}"))?;
        store.clear();
    }
    save_store(&state);
    Ok(json!({ "ok": true }))
}

/// Quick session probe: 200 = logged in.
#[tauri::command]
pub async fn check_login(state: State<'_, ApiState>) -> Result<Value, String> {
    api_request(
        state,
        "GET".into(),
        "/wordsapp/user_material_books/current".into(),
        None,
        None,
    )
    .await
}
