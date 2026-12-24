// 資料層：介面固定，背後可以是本機伺服器（local）或 Google（GAS + Drive）
import { CONFIG } from "./config.js?v=87d38d8360";
import { cachedBook, rememberBook, checkBook, forgetBook, forgetBooks } from "./bookcache.js?v=87d38d8360";

const encPath = (p) => p.split("/").map(encodeURIComponent).join("/");
const fileName = (p) => String(p).split("/").pop();
// 讓瀏覽器把網址存成檔案
function saveAs(url, name) {
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
  document.body.append(a); a.click(); a.remove();
}
// 把一段檔案轉成 base64（上傳用）
const toBase64 = (blob) => new Promise((ok, no) => {
  const fr = new FileReader();
  fr.onload = () => ok(String(fr.result).split(",")[1] || "");
  fr.onerror = () => no(new Error("讀不到這個檔案"));
  fr.readAsDataURL(blob);
});
const joinPath = (folder, name) => [String(folder || "").split("/").filter(Boolean).join("/"), name].filter(Boolean).join("/");
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, v) { localStorage.setItem(key, JSON.stringify(v)); },
};

const local = {
  async ready() { return null; },
  user: () => null,
  whoami: async () => "",
  async listBooks() {
    const r = await fetch("/api/books");
    if (!r.ok) throw new Error("讀取書目失敗");
    return r.json();
  },
  async saveBook(book) {
    const r = await fetch("/api/books/" + book.id, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(book),
    });
    if (!r.ok) throw new Error("儲存失敗");
  },
  fileUrl(path) { return CONFIG.libraryBase + encPath(path); },
  async pdfSource(lib, path) { return { url: this.fileUrl(path) }; },
  async fetchFile(path) {
    const r = await fetch(this.fileUrl(path)); if (!r.ok) throw new Error("找不到書檔"); return r.arrayBuffer();
  },
  async fetchText(path) { const r = await fetch(this.fileUrl(path)); return r.ok ? r.text() : ""; },
  async mediaSrc(path) { return this.fileUrl(path); },
  async download(path) { saveAs(this.fileUrl(path), fileName(path)); },
  coverUrl(b) { return b.cover ? this.fileUrl(b.cover) + (b.coverV ? "?v=" + b.coverV : "") : ""; },
  async listSubs() { const r = await fetch("/api/subs"); return r.ok ? r.json() : {}; },
  canSync: () => true, // 本機測試：個人資料存到 dev server
  async userGet() { const r = await fetch("/api/userdata"); return r.ok ? r.json() : {}; },
  async userPut(items) { return postJson("/api/userdata", { items }); },
  async addSub(category, name) { return postJson("/api/subs", { category, name }); },
  async setCover(req) { return { ...(await postJson("/api/cover", req)), coverV: Date.now() }; },
  async listMusic() { const r = await fetch("/api/music"); return r.ok ? r.json() : []; },
  musicSrc(m) { return this.fileUrl(m.file); },
  // ── 後台上架（本機版：直接寫進電腦裡的書櫃資料夾）
  async folders() { return (await fetch("/api/folders")).json(); },
  uploadFile(file, folder, name, onProgress) {
    const path = joinPath(folder, name);
    return new Promise((ok, no) => {
      const x = new XMLHttpRequest();
      x.open("POST", "/api/upload?path=" + encodeURIComponent(path));
      x.upload.onprogress = (e) => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
      x.onload = () => {
        if (x.status === 409) { const e = new Error("這個資料夾已經有同名檔案：" + name); e.code = "dup"; return no(e); }
        x.status < 300 ? ok({ path, id: "" }) : no(new Error("上傳失敗（" + x.status + "）"));
      };
      x.onerror = () => no(new Error("上傳失敗，請檢查網路"));
      x.send(file);
    });
  },
  async addBook(book) { return postJson("/api/books", book); },
  async addMusic(m) { return postJson("/api/music", m); },
  async saveMusic(m) {
    const r = await fetch("/api/music/" + m.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(m) });
    if (!r.ok) throw new Error("儲存失敗"); return r.json();
  },
  signOut() {},
};
async function postJson(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "儲存失敗"); return j;
}

// 登入畫面的佈景：書櫃首頁佈置成店門口（storefront.js），後台沒有
let scene = null;
export const setGateScene = (fn) => (scene = fn);

// ───────── Google：Google 帳號登入 → Apps Script 給書目 → 用自己的權限直接讀雲端硬碟的書檔
const gdrive = (() => {
  const G = CONFIG.google;
  const DRIVE = "https://www.googleapis.com/drive/v3/files/";
  const SCOPES = "openid email profile https://www.googleapis.com/auth/drive.readonly";
  let tok = store.get("gtoken", null); // { t, exp, hint, who }。who：確認過這次登入的是誰；重新登入就要再確認一次
  let musicList = null, subsMap = null;
  let guest = store.get("guest", false); // 訪客：不登入，用 API 金鑰讀「知道連結的人可檢視」的書檔
  const GUEST = { email: "", name: "訪客", role: "訪客" };
  let me = null;
  const ids = new Map(); // 書目裡的路徑 → 雲端硬碟檔案 ID
  const valid = (min = 2) => !!(tok && tok.t && tok.exp - Date.now() > min * 60e3);

  const hasGis = () => !!(window.google && window.google.accounts && window.google.accounts.oauth2);
  let gis = null;
  const loadGis = () => (gis ||= new Promise((ok, no) => {
    if (hasGis()) return ok();
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.onload = ok;
    s.onerror = () => { gis = null; s.remove(); no(new Error("連不到 Google 登入服務，請檢查網路")); };
    document.head.append(s);
  }));

  // 要在使用者「點一下」的當下呼叫，瀏覽器才會讓登入視窗跳出來
  const requestToken = (prompt) => new Promise((ok, no) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: G.clientId, scope: SCOPES,
      callback: (r) => {
        if (r.error) return no(new Error("登入沒有完成（" + r.error + "）"));
        tok = { t: r.access_token, exp: Date.now() + (Number(r.expires_in) - 60) * 1000, hint: tok && tok.hint };
        store.set("gtoken", tok); ok();
      },
      error_callback: (e) => no(new Error(e.type === "popup_closed" ? "登入視窗被關掉了，再試一次吧" :
        e.type === "popup_failed_to_open" ? "登入視窗被瀏覽器擋住了，請允許彈出視窗" : (e.message || e.type))),
    });
    client.requestAccessToken({ prompt, login_hint: (tok && tok.hint) || "" });
  });

  // 登入卡片（也用在登入過期時）。按鈕按下去登入成功才 resolve("login")；
  // allowGuest 時多一個「以訪客身分進入」，按了 resolve("guest")。
  // front：剛打開網站、還沒進門。書櫃首頁會佈置成店門口，登入後推門走進去
  let gating = null, walking = null;
  function gate(text, label, prompt = "", allowGuest = true, front = false) {
    if (gating) return gating;
    if (walking) return walking.then(() => gate(text, label, prompt, allowGuest, front)); // 正在走進門，走完再說
    gating = new Promise((resolve) => {
      const el = document.createElement("div");
      el.className = "gate";
      el.innerHTML = `<div class="gate-card"><div class="gate-logo"></div><h1>小羊的書櫃</h1>
        <p class="gate-text"></p><button class="btn primary gate-btn"></button>
        <button class="btn ghost gate-guest">以訪客身分進入</button>
        <p class="gate-note">訪客也能看書；用 Google 帳號登入的家人還可以下載書檔、使用後台。</p>
        <p class="gate-err" role="alert"></p></div>`;
      const shop = front && scene ? scene(el) : null;
      if (last && !shop) el.classList.add("soft"); // 書架已經擺出來了：半透明，看得到後面的書
      const logo = document.querySelector(".logo-sheep");
      if (logo) { const c = logo.cloneNode(true); c.className = ""; c.src = "img/logo-512.png"; el.querySelector(".gate-logo").append(c); }
      el.querySelector(".gate-text").textContent = text;
      const btn = el.querySelector(".gate-btn"), err = el.querySelector(".gate-err"), gbtn = el.querySelector(".gate-guest");
      if (!allowGuest || !G.apiKey) { gbtn.remove(); el.querySelector(".gate-note").remove(); }
      const behind = [...document.body.children].filter((x) => !x.inert); behind.forEach((x) => (x.inert = true)); // 卡片開著時，後面的書架先不能按
      const free = () => behind.forEach((x) => (x.inert = false));
      const done = (how) => {
        gating = null; resolve(how); // 推門走進去的同時，後面已經在準備書目
        if (shop) { walking = shop.enter().catch(() => el.remove()).then(() => { walking = null; free(); }); return; }
        free(); el.classList.add("bye"); setTimeout(() => el.remove(), 400);
      };
      btn.textContent = label;
      // 登入視窗要在按下去的當下打開，所以 Google 的登入程式要先載好，按鈕才能按
      const prepare = () => { btn.disabled = true; return loadGis().catch((e) => (err.textContent = e.message)).finally(() => (btn.disabled = false)); };
      btn.onclick = async () => {
        err.textContent = "";
        if (!hasGis()) return prepare(); // 剛才沒載到：再載一次
        btn.disabled = true;
        try { await requestToken(prompt); done("login"); }
        catch (e) { err.textContent = e.message; btn.disabled = false; }
      };
      gbtn.onclick = () => done("guest");
      document.body.append(el); prepare();
    });
    return gating;
  }
  // 登入過期：家人可以點一下續登，也可以改用訪客繼續看
  const relogin = async () => {
    const how = await gate("登入過期了，點一下就能繼續。", "繼續");
    if (how === "guest") becomeGuest();
  };
  function becomeGuest() {
    guest = true; store.set("guest", true);
    tok = null; store.set("gtoken", null);
    me = GUEST;
  }

  /** 這次登入的是誰（email）；訪客是空字串 */
  async function whoami() {
    if (!guest && !(tok && tok.who)) await ask("me");
    return guest ? "" : tok.who;
  }

  async function call(action, extra = {}, retry = true, who = tok && tok.who) {
    if (!guest && !valid(1)) await relogin();
    // 重新登入時可能換了人：個人資料要確認是同一個人，才不會存到別人那裡
    if (!guest && action.startsWith("user") && (await whoami()) !== who) throw new Error("換了另一個帳號登入");
    const used = tok;
    const r = await fetch(G.gasUrl, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, // text/plain：不觸發 CORS 預檢
      body: JSON.stringify({ action, token: guest ? "" : tok.t, ...extra }),
    });
    if (!r.ok) throw new Error("連不到書櫃後端（" + r.status + "）");
    const j = await r.json();
    if (j.error) {
      if (j.error === "auth" && retry && !guest) { tok.exp = 0; await relogin(); return call(action, extra, false, who); }
      const e = new Error(j.message); e.code = j.error; throw e;
    }
    if (j.user && !guest && tok === used) { me = j.user; tok.hint = tok.who = me.email; store.set("gtoken", tok); } // 後端說了這次登入的是誰
    return j;
  }
  // 跟後端拿資料；不在名單上的帳號可以換一個，或改用訪客
  async function ask(action) {
    for (;;) {
      const used = tok;
      try { return await call(action); }
      catch (e) {
        if (e.code !== "denied" || guest) throw e;
        if (tok !== used) continue; // 另一個請求已經請他換過帳號了
        tok = null; store.set("gtoken", null);
        if ((await gate(e.message, "換一個帳號登入", "select_account", true, !last)) === "guest") becomeGuest();
      }
    }
  }

  // ── 上次的書目存在這台裝置：打開書櫃先擺出來，同時在背景拿新的
  const LAST = "lastbooks";
  let last = null; // 畫面上那份：{ sig, books }
  const sigOf = (r) => JSON.stringify([r.books, r.music, r.subs]);
  const slim = ({ note, ...b }) => b; // 備註只給後台看，不用存
  const keepLast = (r) => { try { localStorage.setItem(LAST, JSON.stringify(r)); } catch {} }; // 空間不夠就算了，下次照舊等後端
  function unpack({ books, music, subs }) { // 檔案 ID 另外收好
    musicList = music || []; subsMap = subs || {}; ids.clear();
    return books.map(({ ids: m = {}, ...b }) => {
      [[b.file, m.file], [b.audio, m.audio], [b.transcript, m.transcript], [b.cover, m.cover]].forEach(([p, id]) => p && id && ids.set(p, id));
      return b;
    });
  }
  function patchLast(change) { // 後台改了東西：存著的那份也跟著改，回到書櫃馬上就是新的
    const r = store.get(LAST, null); if (!r) return;
    change(r); keepLast(r);
  }
  const patchBook = (book) => book && patchLast((r) => { r.books = r.books.map((b) => (b.id === book.id ? slim(book) : b)); });

  // 讀雲端硬碟的檔案。silent：不跳登入卡片；cover：封面，登入過期也讀得到，還是失敗就畫手繪封面
  async function driveGet(id, { headers = {}, query = "alt=media", silent = false, cover = false, signal } = {}) {
    if (!id) throw new Error("在雲端硬碟找不到這個檔案");
    for (let i = 0; i < 2; i++) {
      if (!guest && !cover && !valid(1)) { if (silent) throw new Error("not signed in"); await relogin(); }
      // 家人用自己的登入權限讀；訪客用 API 金鑰讀（書檔已設成「知道連結的人可檢視」，不帶登入資訊也不會觸發預檢）
      const open = guest || !valid(1);
      const q = open ? query + "&key=" + encodeURIComponent(G.apiKey) : query;
      const auth = open ? {} : { Authorization: "Bearer " + tok.t };
      const r = await fetch(DRIVE + encodeURIComponent(id) + "?" + q, { headers: { ...headers, ...auth }, signal });
      if (r.status === 401 && !open) { tok.exp = 0; if (silent && !cover) throw new Error("expired"); continue; }
      if (r.status === 403 || r.status === 404) throw Object.assign(new Error(guest
        ? "這本書還沒開放給訪客（請小羊在 Apps Script 執行 syncFileIds）"
        : "沒有讀取這個檔案的權限，請小羊把書櫃資料夾分享給你"), { denied: true });
      if (!r.ok) throw new Error("讀取檔案失敗（" + r.status + "）");
      return r;
    }
    throw new Error("登入沒有成功");
  }
  // 把整個回應讀完，邊讀邊回報進度（onProgress 收到 0～1）
  async function readAll(r, onProgress) {
    const total = Number(r.headers.get("Content-Length")) || 0;
    if (!r.body || !total || !onProgress) return new Uint8Array(await r.arrayBuffer());
    const reader = r.body.getReader(), parts = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      parts.push(value); got += value.length; onProgress(Math.min(got / total, 1));
    }
    const out = new Uint8Array(got); let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  // ── 讀整個檔案。直接跟雲端硬碟拿最快，但同一個網路短時間下載太多，Google 會當成機器人，擋一陣子才放行
  // （公司、學校這種很多人共用的網路最容易遇到；擋下來的時候，瀏覽器只會說「Failed to fetch」）。
  // 所以直接拿不到，或等了 7 秒還沒開始傳，就請後端用小羊的權限代讀，哪邊先好就用哪邊
  const WAIT = 7000, PART = 4 << 20, LANES = 10; // PART 要跟後端的 FILE_PART 一樣大
  let viaBackend = store.get("viaBackend", 0); // 被擋過一次，接下來一小時直接走後端，不用每本都先等它失敗
  const waiting = new Set(); // 正在等直接下載回應的書：只要有一個發現被擋，就一起改走後端，不用各等各的
  const blocked = () => { store.set("viaBackend", (viaBackend = Date.now() + 3600e3)); waiting.forEach((go) => go()); };
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  // 檔案多大。下載被擋的時候也問得到；連這個都問不到（0），就是連不上雲端硬碟
  const sizeOf = (id) => fetch(DRIVE + encodeURIComponent(id) + "?fields=size&key=" + encodeURIComponent(G.apiKey))
    .then((r) => r.json()).then((j) => Number(j.size) || 0).catch(() => 0);

  /** 訪客一進門，先拿一張封面的原檔試試看有沒有被擋：等他挑好書，就知道該走哪邊了 */
  function scout(id) {
    if (!guest || !id || viaBackend > Date.now()) return;
    driveGet(id, { silent: true, cover: true }).then((r) => r.arrayBuffer()).catch((e) => { if (e instanceof TypeError) blocked(); });
  }

  /** 請後端代讀：一段 4MB，十段同時拿 */
  async function relay(id, tell, signal) {
    const part = async (start) => { // 後端偶爾會忙不過來：等一下再試，最多五次
      for (let t = 1; ; t++) {
        try { return await call("file", { id, start }); }
        catch (e) { if (t > 4 || !navigator.onLine || signal.aborted || e.code === "denied" || e.code === "bad") throw e; }
        await sleep(t * 800);
      }
    };
    let out = null, type = "", got = 0, next = 0;
    const take = async () => {
      const at = next; next += PART;
      const r = await part(at), bin = r.bytes; // 一個字就是一個位元組
      out ||= new Uint8Array(r.size); type ||= r.type;
      for (let i = 0; i < bin.length; i++) out[at + i] = bin.charCodeAt(i);
      tell((got += bin.length) / out.length);
    };
    const size = await Promise.race([sizeOf(id), sleep(1500)]); // 先知道多大，一開始就能好幾段同時拿；問不到就先拿第一段
    if (size) out = new Uint8Array(size); else await take();
    const lane = async () => { while (next < out.length && !signal.aborted) await take(); };
    await Promise.all(Array.from({ length: LANES }, lane));
    if (got !== out.length) throw new Error("書檔沒有收完整，請再打開一次");
    return { size: got, type, data: out };
  }

  /** 回傳 { data, type, size }。比 limit 還大的檔案不讀完，只說多大 */
  async function readFile(id, onProgress, limit = Infinity) {
    const ctrl = new AbortController(), { signal } = ctrl; let top = 0, go, why;
    const tell = (p) => { if (onProgress && p > top) onProgress((top = p)); };
    let backend = () => relay(id, tell, signal);
    if (viaBackend > Date.now()) try { return await backend(); }
    catch (e) { console.warn("後端讀不到，改成直接下載", e); viaBackend = top = 0; backend = () => { throw e; }; } // 後端剛試過，等一下不用再試
    // 後端什麼時候上場（go）：直接下載失敗、等太久還沒開始傳，或別的下載發現被擋了。已經開始傳就不用（calm），傳到一半斷掉再叫它
    const turn = new Promise((ok) => (go = ok)), timer = setTimeout(go, WAIT), calm = () => { clearTimeout(timer); waiting.delete(go); };
    waiting.add(go);
    const direct = (async () => {
      const r = await driveGet(id, { signal }), size = Number(r.headers.get("Content-Length")) || 0; calm();
      return size > limit ? { size } : { size, type: r.headers.get("Content-Type"), data: await readAll(r, tell) };
    })();
    direct.catch((e) => { why = e; go(); });
    const standby = turn.then(backend).then((r) => { if (why instanceof TypeError) blocked(); return r; });
    try { return await Promise.any([direct, standby]); }
    catch { throw await explain(id, why); }
    finally { calm(); ctrl.abort(); } // 另外那邊不用再讀了
  }
  // 兩條路都走不通：說清楚是被 Google 擋了，還是網路不通
  async function explain(id, e) {
    if (!(e instanceof TypeError)) return e;
    if (!(await sizeOf(id))) return new Error("連不到雲端硬碟，請檢查網路");
    return Object.assign(new Error(guest
      ? "Google 暫時不讓訪客從這個網路下載書檔。請用 Google 帳號登入再打開，或過一陣子再試"
      : "Google 暫時擋住了這個網路的下載，請過一陣子再試，或換一個網路"), { blocked: true });
  }

  const idOf = (path) => { const id = ids.get(path); if (!id) throw new Error("這本書的檔案還沒對應到雲端硬碟（請在 Apps Script 執行 syncFileIds）"); return id; };

  // 最近讀的書存在這台裝置：有存就直接用，同時在背景看看雲端硬碟上的檔案有沒有換過、還能不能看
  async function localCopy(id) {
    const buf = await cachedBook(id);
    if (buf) driveGet(id, { silent: true, query: "fields=size,modifiedTime" }).then((r) => r.json()).then((m) => checkBook(id, m))
      .catch((e) => { if (e.denied) forgetBook(id); });
    return buf;
  }

  // 封面先抓 Google 做好的縮圖（600px 寬，介紹頁在高解析螢幕上也夠清楚），抓不到才下載原檔。
  // 縮圖比較快，也不算下載檔案：首頁捲到底就要上百張封面，全部用下載的，訪客很容易被 Google 擋下來
  async function coverBlob(id) {
    try {
      const r = await fetch("https://lh3.googleusercontent.com/d/" + encodeURIComponent(id) + "=w600", { referrerPolicy: "no-referrer" });
      const blob = r.ok && (await r.blob());
      if (blob && blob.type.startsWith("image/")) return blob;
    } catch {}
    return (await driveGet(id, { silent: true, cover: true })).blob();
  }

  // 封面：看到才下載，下載過的存在瀏覽器快取。coverReady：這次已經讀好的，重畫時直接用，畫面才不會閃
  const coverMem = new Map(), coverReady = new Map();
  const coverBlobUrl = (id) => {
    if (!coverMem.has(id)) coverMem.set(id, (async () => {
      const key = location.origin + "/__covers/" + id;
      const cache = "caches" in window ? await caches.open("covers-v1").catch(() => null) : null; // 無痕模式可能不給存
      let res = cache && (await cache.match(key));
      if (!res) {
        const blob = await coverBlob(id);
        if (cache) cache.put(key, new Response(blob, { headers: { "Content-Type": blob.type || "image/jpeg" } })).catch(() => {});
        return URL.createObjectURL(blob);
      }
      return URL.createObjectURL(await res.blob());
    })().then((url) => { coverReady.set(id, url); return url; }).catch(() => { coverMem.delete(id); return ""; }));
    return coverMem.get(id);
  };

  return {
    /** 需要登入就請他登入。quick：不等後端確認是誰，拿書目和同步的時候會一起確認 */
    async ready(quick) {
      if (!G.clientId || !G.gasUrl) throw new Error("還沒設定 Google 用戶端 ID 或 Apps Script 網址（js/config.js）");
      if (guest) return (me = GUEST); // 上次選了訪客，直接進來
      loadGis().catch(() => {}); // 先載好，要登入時才不用等
      if (!valid(5)) {
        const how = await gate(tok ? "好久不見！點一下就能繼續看書。" : "歡迎來到小羊的書櫃！", "用 Google 帳號登入", "", true, true);
        if (how === "guest") { becomeGuest(); return me; }
      }
      if (!quick) await ask("me");
      return me;
    },
    user: () => me,
    whoami,
    online: () => guest || valid(1), // 現在跟後端拿資料，不會跳出登入卡片
    isGuest: () => guest,
    canDownload: () => !guest, // 下載只給登入的家人
    canSync: () => !guest && !!(tok && tok.who), // 個人資料同步只給登入、而且確認過是誰的人
    async userGet() { return (await call("userGet")).data || {}; },
    async userPut(items) { return (await call("userPut", { items })).data || {}; },
    // 訪客改用 Google 帳號登入：清掉訪客記號重新整理，登入卡片就會出現
    signIn() { store.set("guest", false); location.reload(); },
    /** 上次看到的書目，馬上就有；這台裝置沒存過就是 null */
    lastBooks() {
      const r = store.get(LAST, null);
      if (!r || r.v !== 1 || !(r.books || []).length) return null;
      if (guest) me = GUEST; else if (tok && tok.who && r.user && r.user.email === tok.who) me = r.user;
      return (last = { sig: sigOf(r), books: unpack(r) }).books;
    },
    /** 最新的書目。跟畫面上的一模一樣時，回傳的就是同一份，不用重畫 */
    async listBooks() {
      const r = await ask("books"), lite = { v: 1, user: guest ? null : r.user, books: r.books.map(slim), music: r.music, subs: r.subs }, sig = sigOf(lite);
      keepLast(lite);
      if (!last || last.sig !== sig) last = { sig, books: unpack(r) };
      scout(ids.get((last.books.find((b) => ids.get(b.cover)) || {}).cover));
      return last.books;
    },
    async saveBook(book) { patchBook((await call("save", { book })).book); },
    async listMusic() { return musicList || (musicList = (await call("music")).music || []); },
    // 音樂檔已設成「知道連結的人可檢視」，用 API 金鑰直接串流，邊下載邊播
    musicSrc(m) { return m.fileId ? DRIVE + encodeURIComponent(m.fileId) + "?alt=media&key=" + encodeURIComponent(G.apiKey) : ""; },
    // ── 後台上架：檔案切成 4MB 一段交給 Apps Script，再轉存到雲端硬碟
    async folders() { return (await call("folders")).folders; },
    async uploadFile(file, folder, name, onProgress) {
      const CHUNK = 4 << 20; // 必須是 256KB 的倍數
      const st = await call("uploadStart", { folder, name, mime: file.type || "application/octet-stream", size: file.size });
      for (let at = 0; ; ) {
        const part = file.slice(at, at + CHUNK);
        const r = await call("uploadChunk", { session: st.session, start: at, total: file.size, data: await toBase64(part) });
        at += part.size; onProgress && onProgress(at / file.size);
        if (r.done) return { path: st.path, id: r.id };
        if (at >= file.size) throw new Error("上傳沒有完成，請再試一次");
      }
    },
    async addBook(book) { return (await call("addBook", { book })).book; },
    async listSubs() { return subsMap || (subsMap = (await call("books")).subs || {}); },
    async addSub(category, name) { subsMap = (await call("addSub", { category, name })).subs; patchLast((r) => { r.subs = subsMap; }); return subsMap; },
    // 換封面：書目改好後，順便把新封面的檔案 ID 記起來，不用整份書目重讀
    async setCover(req) {
      const book = (await call("setCover", req)).book; patchBook({ ...book });
      if (book.ids && book.ids.cover) ids.set(book.cover, book.ids.cover);
      delete book.ids; return book;
    },
    async addMusic(m) { const x = (await call("addMusic", { music: m })).music; musicList = null; return x; },
    async saveMusic(m) { const x = (await call("saveMusic", { music: m })).music; musicList = null; return x; },
    fileUrl() { return ""; },
    // PDF：雲端硬碟每個請求都要等 3～4 秒才開始傳，但傳輸本身很快，
    // 所以一般大小的書整本一次下載最快；超大的檔案（> 80MB）才改成分段讀取
    async pdfSource(lib, path, onProgress) {
      const id = idOf(path), BIG = 80e6, CHUNK = 4 << 20, mine = await localCopy(id);
      if (mine) return { data: new Uint8Array(mine) };
      const { data, size } = await readFile(id, onProgress, BIG);
      if (data) { rememberBook(id, data); return { data }; }
      const first = await readAll(await driveGet(id, { headers: { Range: `bytes=0-${CHUNK - 1}` } }));
      class DriveRange extends lib.PDFDataRangeTransport {
        requestDataRange(begin, end) {
          driveGet(id, { headers: { Range: `bytes=${begin}-${end - 1}` } }).then((r) => r.arrayBuffer())
            .then((b) => this.onDataRange(begin, new Uint8Array(b))).catch((e) => console.warn("PDF 片段讀取失敗", e));
        }
      }
      return { range: new DriveRange(size, first), rangeChunkSize: CHUNK };
    },
    async fetchFile(path, onProgress) {
      const id = idOf(path), mine = await localCopy(id); if (mine) return mine;
      const { data } = await readFile(id, onProgress); rememberBook(id, data); return data.buffer;
    },
    async fetchText(path) { try { return new TextDecoder().decode((await readFile(idOf(path))).data); } catch { return ""; } },
    // 音檔：<audio> 沒辦法帶登入資訊，所以整個下載下來再播放（onProgress 回報 0～1）
    async mediaSrc(path, onProgress) {
      const { data, type } = await readFile(idOf(path), onProgress);
      return URL.createObjectURL(new Blob([data], { type: type || "audio/mpeg" }));
    },
    async download(path, onProgress) {
      const { data, type } = await readFile(idOf(path), onProgress);
      const url = URL.createObjectURL(new Blob([data], { type: type || "application/octet-stream" }));
      saveAs(url, fileName(path));
      setTimeout(() => URL.revokeObjectURL(url), 60e3);
    },
    coverUrl(b) { const id = b.cover && ids.get(b.cover); return id ? coverReady.get(id) || (() => coverBlobUrl(id)) : ""; },
    signOut() {
      if (tok && tok.t && hasGis()) window.google.accounts.oauth2.revoke(tok.t, () => {});
      localStorage.removeItem(LAST); store.set("gtoken", null); forgetBooks().finally(() => location.reload()); // 登出就把存在這台裝置的書一起清掉
    },
  };
})();

const backend = CONFIG.backend === "google" ? gdrive : local;

// ───────── 個人資料同步：筆記、閱讀進度、讀過／收藏
// 先存在這台裝置（localStorage），登入的人再同步到雲端；每個 key 記最後修改時間，新的蓋掉舊的。
// 從沒同步過的資料第一次遇到雲端版本時用「合併」，才不會把手機、電腦各自寫的筆記蓋掉。
const SYNC_RE = /^(notes:|progress:|myshelf$)/;
// 讀過、收藏：{ read: { 書號: 讀完的日期／true／false }, fav: { 書號: true／false }, t: { "read:書號": 什麼時候改的 } }
// 一本一本合併，後改的為準；以前沒記修改時間的，有日期的比「讀過」好，「讀過」比「沒讀過」好。書號排好順序，兩台裝置合起來才會一模一樣
const rank = (v) => (typeof v === "string" ? 3 : v ? 2 : v === false ? 1 : 0);
function mergeShelf(key, mine, theirs) {
  const a = mine || {}, b = theirs || {}, out = { read: {}, fav: {}, t: {} };
  for (const box of ["read", "fav"]) for (const id of Object.keys({ ...a[box], ...b[box] }).sort()) {
    const k = box + ":" + id, ta = (a.t || {})[k] || 0, tb = (b.t || {})[k] || 0, va = (a[box] || {})[id], vb = (b[box] || {})[id];
    out[box][id] = (ta !== tb ? ta > tb : rank(va) !== rank(vb) ? rank(va) > rank(vb) : String(va) >= String(vb)) ? va : vb;
    if (ta || tb) out.t[k] = Math.max(ta, tb);
  }
  return out;
}
const sync = (() => {
  let meta = store.get("sync:meta", {}); // key → 這台裝置最後修改（或從雲端拿到）的時間
  let dirty = new Set(store.get("sync:dirty", []));
  let timer = null, pushing = null, lastPull = 0;
  const listeners = new Set();
  const saveMeta = () => { store.set("sync:meta", meta); store.set("sync:dirty", [...dirty]); };
  const on = () => !!(backend.canSync && backend.canSync());
  const localKeys = () => { const out = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (SYNC_RE.test(k)) out.push(k); } return out; };

  function set(key, v) {
    store.set(key, v);
    meta[key] = Date.now(); dirty.add(key); saveMeta();
    schedule();
  }
  function schedule(ms = 4000) { if (!on()) return; clearTimeout(timer); timer = setTimeout(push, ms); }

  // 筆記和畫線：一則一則合併，同一則以後改的為準；刪掉的記在 notes:<書>-gone，才不會從另一台裝置又跑回來
  const isNotes = (k) => k.startsWith("notes:"), isGone = (k) => isNotes(k) && k.endsWith("-gone");
  function mergeNotes(key, mine, theirs) {
    if (isGone(key)) return { ...(theirs || {}), ...(mine || {}) };
    const gone = store.get(key + "-gone", null) || {}, by = new Map();
    for (const n of [...(theirs || []), ...(mine || [])]) {
      const old = n && by.get(n.at);
      if (n && !gone[n.at] && (!old || (n.edited || 0) > (old.edited || 0))) by.set(n.at, n);
    }
    return [...by.values()].sort((a, z) => z.at - a.at);
  }
  const joinOf = (k) => (isNotes(k) ? mergeNotes : k === "myshelf" ? mergeShelf : null); // 這些每次都合併，不是誰新就整份蓋掉
  // 閱讀進度第一次遇到雲端版本：讀得比較近的那份
  const later = (mine, theirs) => ((mine && theirs && (mine.at || 0) > (theirs.at || 0)) ? mine : theirs);

  function take(remote) { // 把雲端的資料併進這台裝置，回傳有沒有變
    let changed = false;
    const all = Object.entries(remote || {}).filter(([k, it]) => SYNC_RE.test(k) && it);
    for (const [k, it] of all.sort(([a], [b]) => isGone(b) - isGone(a))) { // 先看刪掉了哪些
      const mine = store.get(k, null), mt = meta[k], join = joinOf(k);
      if (join) {
        const m = join(k, mine, it.v), now = JSON.stringify(m);
        if (now !== JSON.stringify(mine)) { store.set(k, m); changed = true; }
        if (now !== JSON.stringify(it.v)) { meta[k] = Math.max(Date.now(), it.t + 1); dirty.add(k); } else { meta[k] = it.t; dirty.delete(k); }
        continue;
      }
      if (mt && mt >= it.t) continue; // 這台的比較新，等一下推上去
      if (!mt && mine != null) {
        const m = later(mine, it.v);
        store.set(k, m); meta[k] = Date.now();
        if (JSON.stringify(m) !== JSON.stringify(it.v)) dirty.add(k); else meta[k] = it.t;
      } else { store.set(k, it.v); meta[k] = it.t; dirty.delete(k); }
      changed = true;
    }
    return changed;
  }
  const tell = () => listeners.forEach((f) => { try { f(); } catch {} });

  // 這台裝置上的進度和筆記是誰的。換了另一個人登入：原本的整包收起來，等他回來再放回去，兩個人的才不會混在一起
  async function own() {
    const who = await backend.whoami(), was = store.get("sync:who", null), bag = (w) => "sync:bag:" + w;
    if (!who || was === who) return;
    if (was) {
      const mine = Object.fromEntries(localKeys().map((k) => [k, store.get(k, null)]));
      store.set(bag(was), { mine, meta, dirty: [...dirty] });
      Object.keys(mine).forEach((k) => localStorage.removeItem(k));
      const back = store.get(bag(who), { mine: {}, meta: {}, dirty: [] });
      Object.entries(back.mine).forEach(([k, v]) => store.set(k, v)); localStorage.removeItem(bag(who));
      meta = back.meta; dirty = new Set(back.dirty); saveMeta(); tell();
    }
    store.set("sync:who", who);
  }

  async function pull() {
    if (!on()) return false;
    lastPull = Date.now();
    await own();
    const remote = await backend.userGet(), changed = take(remote);
    // 這台有、雲端沒有、也從沒同步過的資料：推上去
    for (const k of localKeys()) if (!meta[k] && !(remote && remote[k])) { meta[k] = Date.now(); dirty.add(k); }
    saveMeta();
    if (dirty.size) await push(true);
    if (changed) tell();
    return changed;
  }

  async function push(fresh) { // fresh：剛剛才拿過雲端的資料
    clearTimeout(timer);
    if (!on() || !dirty.size) return;
    if (pushing) return pushing.then(() => push());
    pushing = (async () => {
      try {
        await own();
        if (!fresh && [...dirty].some(joinOf) && take(await backend.userGet())) tell(); // 先跟雲端的合在一起再存，才不會蓋掉另一台裝置剛加的
        const keys = [...dirty], items = {};
        for (const k of keys) items[k] = { v: store.get(k, null), t: meta[k] || Date.now() };
        if (keys.length) await backend.userPut(items);
        for (const k of keys) if (items[k].t === meta[k]) dirty.delete(k); // 推的途中又改過的，下次再推
        saveMeta();
      } catch (e) { console.warn("同步失敗，稍後再試", e); schedule(30000); }
    })();
    try { await pushing; } finally { pushing = null; }
  }

  // 切回這個分頁時拿一次雲端的新資料；離開時把還沒推的推上去
  document.addEventListener("visibilitychange", () => {
    if (!on()) return;
    if (document.visibilityState === "hidden") push();
    else if (Date.now() - lastPull > 30000) pull().catch(() => {});
  });
  // 打開書櫃後的第一次同步。書目是先擺出來的，閱讀器開書時要等它，才不會拿這台的舊進度蓋掉別台剛讀到的
  let arrived; const first = new Promise((ok) => (arrived = ok));
  const start = () => (async () => { await backend.whoami(); await pull(); })().catch((e) => console.warn("同步失敗", e)).finally(arrived);
  const settled = (ms) => Promise.race([first, new Promise((ok) => setTimeout(ok, ms))]);
  return { set, pull, push, start, settled, onChange: (f) => { listeners.add(f); return () => listeners.delete(f); }, enabled: on };
})();

export const api = {
  ready: (quick) => backend.ready(quick),
  online: () => !backend.online || backend.online(),
  user: () => backend.user(),
  signOut: () => backend.signOut(),
  signIn: () => backend.signIn && backend.signIn(),
  isGuest: () => !!(backend.isGuest && backend.isGuest()),
  canDownload: () => !backend.canDownload || backend.canDownload(),
  lastBooks: () => (backend.lastBooks ? backend.lastBooks() : null),
  listBooks: () => backend.listBooks(),
  saveBook: (b) => backend.saveBook(b),
  pdfSource: (lib, p, onProgress) => backend.pdfSource(lib, p, onProgress),
  fetchFile: (p, onProgress) => backend.fetchFile(p, onProgress),
  // 把書檔存到使用者的裝置（onProgress 收到 0～1）
  download: (p, onProgress) => backend.download(p, onProgress),
  fetchText: (p) => backend.fetchText(p),
  mediaSrc: (p, onProgress) => backend.mediaSrc(p, onProgress),
  // 本機：網址字串；Google：一個「需要時才去下載」的函式
  coverUrl: (b) => backend.coverUrl(b),
  listMusic: () => backend.listMusic(),
  musicSrc: (m) => backend.musicSrc(m),
  folders: () => backend.folders(),
  uploadFile: (file, folder, name, onProgress) => backend.uploadFile(file, folder, name, onProgress),
  addBook: (b) => backend.addBook(b),
  // 子分類 { 分類: [子分類] }、新增子分類、換封面
  listSubs: () => backend.listSubs(),
  addSub: (category, name) => backend.addSub(category, name),
  setCover: (req) => backend.setCover(req),
  addMusic: (m) => backend.addMusic(m),
  saveMusic: (m) => backend.saveMusic(m),

  // 個人資料（閱讀進度、書籤筆記、讀過、最愛）：先存在本機，登入的人同步到雲端
  sync: { start: () => sync.start(), settled: (ms) => sync.settled(ms), pull: () => sync.pull(), push: () => sync.push(), onChange: (f) => sync.onChange(f), enabled: () => sync.enabled() },
  progress: {
    get: (id) => store.get("progress:" + id, null),
    set: (id, v) => { sync.set("progress:" + id, { ...v, at: Date.now() }); },
    all() {
      const out = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith("progress:")) out[k.slice(9)] = store.get(k);
      }
      return out;
    },
  },
  notes: {
    get: (id) => store.get("notes:" + id, []) || [],
    set(id, list) {
      const left = new Set(list.map((n) => n.at)), lost = this.get(id).filter((n) => !left.has(n.at));
      if (lost.length) sync.set(`notes:${id}-gone`, { ...store.get(`notes:${id}-gone`, null), ...Object.fromEntries(lost.map((n) => [n.at, 1])) }); // 記下刪了哪幾則
      sync.set("notes:" + id, list);
    },
    // 所有有筆記的書：{ id: [筆記…] }
    all() {
      const out = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith("notes:")) { const l = store.get(k, []); if (l && l.length) out[k.slice(6)] = l; }
      }
      return out;
    },
  },
  shelf: {
    get: () => ({ read: {}, fav: {}, ...store.get("myshelf", null) }),
    set(v) { // 有改的那幾本記下時間，跟別台裝置合併時才知道誰比較新
      const old = this.get(), t = { ...old.t }, now = Date.now();
      for (const box of ["read", "fav"]) for (const id of Object.keys({ ...old[box], ...v[box] })) if (v[box][id] !== old[box][id]) t[box + ":" + id] = now;
      sync.set("myshelf", mergeShelf("", { ...v, t }, null));
    },
    readAt(id) { return (this.get().t || {})["read:" + id] || 0; }, // 什麼時候標成讀過的
  },
  prefs: {
    get: (k, d) => store.get("pref:" + k, d),
    set: (k, v) => store.set("pref:" + k, v),
  },
};
