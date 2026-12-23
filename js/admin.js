// 後台：書目清單與編輯、上架新書、管理背景音樂
import { api } from "./data.js?v=d222cc2bac";
import { CATEGORIES } from "./config.js?v=d222cc2bac";
import { coverEl } from "./covers.js?v=d222cc2bac";
import { readBook, guessFields, tidyAuthor, findSame } from "./bookmeta.js?v=d222cc2bac";

const $ = (s) => document.querySelector(s);
let BOOKS = [], view = [], cur = null, dirty = false, busy = false;
let SUBMAP = {}; // { 分類: [子分類…] }，存在試算表「分類」分頁
const NEW_SUB = "__new";

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false; t.classList.remove("show"); void t.offsetWidth; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2200);
}
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ───────── 子分類下拉選單：依分類列出，最後一項可以新增
function subOptions(cat, sel) {
  const list = [...(SUBMAP[cat] || [])];
  if (sel && !list.includes(sel)) list.push(sel);
  return `<option value="">（無）</option>` + list.map((x) => `<option value="${esc(x)}" ${x === sel ? "selected" : ""}>${esc(x)}</option>`).join("")
    + `<option value="${NEW_SUB}">＋ 新增子分類…</option>`;
}
function bindSubs(f) {
  const cat = f.elements.category, sub = f.elements.sub;
  let last = sub.value;
  cat.addEventListener("change", () => { sub.innerHTML = subOptions(cat.value, (SUBMAP[cat.value] || []).includes(last) ? last : ""); last = sub.value; });
  sub.addEventListener("change", async () => {
    if (sub.value !== NEW_SUB) { last = sub.value; return; }
    const name = (prompt(`在「${cat.value}」新增一個子分類：`) || "").trim();
    if (!name) { sub.value = last; return; }
    sub.disabled = true;
    try {
      SUBMAP = await api.addSub(cat.value, name);
      sub.innerHTML = subOptions(cat.value, name); last = name; dirty = true;
      toast(`已新增子分類「${name}」，記得按儲存`);
    } catch (e) { toast("新增失敗：" + e.message); sub.value = last; }
    finally { sub.disabled = false; }
  });
}

// ───────── 換封面：上傳圖片、用書的第一頁、或直接貼上（Ctrl+V）
async function toJpeg(blob, maxW = 600) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, maxW / bmp.width);
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("圖片轉檔失敗"))), "image/jpeg", 0.86));
}
async function changeCover(getBlob, source) {
  if (busy || !cur) return;
  const id = cur.id, f = $("#form"), box = f.querySelector(".fc"), note = f.querySelector(".cover-note");
  busy = true; f.querySelectorAll(".cover-tools button, .cover-tools label").forEach((b) => b.classList.add("off"));
  const say = (t) => (note.textContent = t);
  try {
    const blob = await getBlob(say);
    if (!blob) throw new Error(source === "自動產生" ? "這本書抓不到封面" : "沒有圖片");
    say("處理圖片…");
    const jpg = new File([await toJpeg(blob)], "upload-" + Date.now() + ".jpg", { type: "image/jpeg" });
    const up = await api.uploadFile(jpg, "_網站資料/covers", jpg.name, (p) => say("上傳中 " + Math.round(p * 100) + "%"));
    say("寫入書目…");
    const nb = await api.setCover({ id, coverId: up.id, coverUpload: up.path, coverSource: source });
    const i = BOOKS.findIndex((b) => b.id === id);
    const patch = { cover: nb.cover, coverSource: nb.coverSource, coverV: nb.coverV || Date.now() };
    BOOKS[i] = { ...BOOKS[i], ...patch };
    if (cur && cur.id === id) {
      Object.assign(cur, patch);
      box.innerHTML = ""; box.append(coverEl(cur, api.coverUrl(cur)));
      f.querySelector(".cover-pick").firstChild.textContent = "📷 換封面";
    }
    say(""); list(); toast("封面已更新 ✓");
  } catch (e) { say(""); toast("換封面失敗：" + e.message); }
  finally { busy = false; f.querySelectorAll(".off").forEach((b) => b.classList.remove("off")); }
}

function stats() {
  const ai = BOOKS.filter((b) => b.descStatus !== "已確認").length;
  const noCover = BOOKS.filter((b) => !b.cover).length;
  $("#stats").innerHTML = `<span class="stat"><b>${BOOKS.length}</b>本書</span>
    <span class="stat"><b>${BOOKS.length - ai}</b>本簡介已確認</span><span class="stat"><b>${ai}</b>本還是 AI 初稿</span>
    <span class="stat"><b>${noCover}</b>本沒有封面圖</span>`;
}

function list() {
  const q = $("#q").value.trim().toLowerCase(), cat = $("#cat").value, st = $("#status").value;
  view = BOOKS.filter((b) => (!cat || b.category === cat)
    && (!st || (st === "nocover" ? !b.cover : st === "已確認" ? b.descStatus === "已確認" : b.descStatus !== "已確認"))
    && (!q || [b.id, b.title, b.author, b.series].join(" ").toLowerCase().includes(q)));
  const tb = $("#rows"); tb.innerHTML = "";
  view.forEach((b) => {
    const tr = document.createElement("tr");
    tr.dataset.id = b.id; if (cur && cur.id === b.id) tr.className = "on";
    tr.innerHTML = `<td class="thumb"></td><td>${b.id}</td><td>${esc(b.title)}</td><td>${esc(b.author)}</td><td>${esc(b.category)}${b.sub ? "・" + esc(b.sub) : ""}</td>
      <td>${b.format}</td><td><span class="pill ${b.descStatus === "已確認" ? "ok" : ""}">${b.descStatus === "已確認" ? "已確認" : "AI 初稿"}</span></td>`;
    tr.firstChild.append(coverEl(b, api.coverUrl(b)));
    tr.onclick = () => edit(b.id);
    tb.append(tr);
  });
  stats();
}

function edit(id) {
  if (busy) return toast("正在上傳，請等一下");
  if (dirty && !confirm("這本還沒儲存，確定要離開嗎？")) return;
  cur = { ...BOOKS.find((b) => b.id === id) }; dirty = false;
  document.querySelectorAll("#rows tr").forEach((tr) => tr.classList.toggle("on", tr.dataset.id === id));
  const f = $("#form"); f.hidden = false;
  f.innerHTML = `
    <div class="f-head"><div class="cover-tools"><div class="fc"></div>
        <label class="btn small cover-pick">${cur.cover ? "📷 換封面" : "📷 上傳封面"}<input type="file" accept="image/*" hidden></label>
        ${cur.file ? `<button type="button" class="btn small cover-auto" title="從書檔抓第一頁（EPUB 抓書裡的封面圖）">📄 用第一頁</button>` : ""}
      </div><div><h2>${esc(cur.title)}</h2>
      <div class="meta">${cur.id} · ${cur.format}<br>${esc(cur.file || cur.audio)}</div>
      <p class="cover-note"></p><p class="hint">也可以複製網路上的封面圖，在這裡按 Ctrl+V 貼上。</p></div></div>
    <label>書名<input name="title" value="${esc(cur.title)}" required></label>
    <label>作者<input name="author" value="${esc(cur.author)}"></label>
    <div class="f-row">
      <label>分類<select name="category">${CATEGORIES.map((c) => `<option ${c.name === cur.category ? "selected" : ""}>${c.name}</option>`).join("")}</select></label>
      <label>子分類<select name="sub">${subOptions(cur.category, cur.sub)}</select></label>
    </div>
    <div class="f-row">
      <label>套書名稱<input name="series" value="${esc(cur.series)}"></label>
      <label>第幾集<input name="vol" type="number" min="1" value="${cur.vol ?? ""}"></label>
    </div>
    <label>一句話推薦<input name="tagline" value="${esc(cur.tagline)}" maxlength="40"></label>
    <label>簡介<textarea name="desc" rows="8">${esc(cur.desc)}</textarea><span class="count"></span></label>
    <label>本書金句（一行一句，後面可以加「｜章節」）<textarea name="quotes" rows="6" placeholder="句子｜第1章">${esc((cur.quotes || []).join("\n"))}</textarea></label>
    <label>標籤（用逗號分隔）<input name="tags" value="${esc((cur.tags || []).join("，"))}"></label>
    <label class="check"><input type="checkbox" name="confirmed" ${cur.descStatus === "已確認" ? "checked" : ""}> 簡介我看過了（已確認）</label>
    <label class="check"><input type="checkbox" name="read" ${cur.read ? "checked" : ""}> 我讀過這本</label>
    <label>備註（只在後台看得到）<input name="note" value="${esc(cur.note)}"></label>
    <div class="f-actions">
      <div class="grp"><button type="button" class="btn small" data-go="-1">‹ 上一本</button><button type="button" class="btn small" data-go="1">下一本 ›</button></div>
      <div class="grp"><a class="btn small" href="index.html#/?b=${cur.id}" target="_blank">前台預覽</a><button class="btn primary">儲存</button></div>
    </div>`;
  f.querySelector(".fc").append(coverEl(cur, api.coverUrl(cur)));
  const pick = f.querySelector(".cover-pick input");
  pick.addEventListener("input", (e) => e.stopPropagation()); // 換封面不算「表單沒儲存」
  pick.onchange = () => { const file = pick.files[0]; pick.value = ""; if (file) changeCover(async () => file, "上傳"); };
  const auto = f.querySelector(".cover-auto");
  if (auto) auto.onclick = () => changeCover(async (say) => {
    const name = cur.file.split("/").pop();
    const buf = await api.fetchFile(cur.file, (p) => say("讀取書檔 " + Math.round(p * 100) + "%"));
    say("產生封面…");
    return autoCover(new File([buf], name));
  }, "自動產生");
  bindSubs(f);
  const ta = f.elements.desc, cnt = f.querySelector(".count");
  const upd = () => (cnt.textContent = ta.value.length + " 字"); upd();
  ta.oninput = upd;
  f.oninput = () => (dirty = true);
  f.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => {
    const i = view.findIndex((x) => x.id === cur.id) + +b.dataset.go;
    if (view[i]) { edit(view[i].id); document.querySelector(`#rows tr[data-id="${view[i].id}"]`).scrollIntoView({ block: "nearest" }); }
  }));
  f.onsubmit = save;
}

async function save(e) {
  e.preventDefault();
  const f = $("#form");
  const upd = {
    ...cur, title: f.elements.title.value.trim(), author: tidyAuthor(f.elements.author.value), category: f.elements.category.value, sub: f.elements.sub.value,
    series: f.elements.series.value.trim(), vol: f.elements.vol.value ? +f.elements.vol.value : null, tagline: f.elements.tagline.value.trim(), desc: f.elements.desc.value.trim(),
    tags: f.elements.tags.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean), descStatus: f.elements.confirmed.checked ? "已確認" : "AI初稿",
    quotes: f.elements.quotes.value.split("\n").map((s) => s.trim()).filter(Boolean),
    read: f.elements.read.checked, note: f.elements.note.value.trim(),
  };
  try {
    await api.saveBook(upd);
    BOOKS[BOOKS.findIndex((b) => b.id === upd.id)] = upd; cur = upd; dirty = false;
    toast("已儲存 ✓"); list();
  } catch (err) { toast("儲存失敗：" + err.message); }
}

async function init() {
  CATEGORIES.forEach((c) => $("#cat").insertAdjacentHTML("beforeend", `<option>${c.name}</option>`));
  try {
    const me = await api.ready();
    if (me && me.role !== "管理者") { $("#stats").textContent = `${me.name}，後台只有管理者可以進來喔。`; return; }
    BOOKS = await api.listBooks();
    SUBMAP = await api.listSubs().catch(() => ({}));
  } catch (e) { $("#stats").textContent = "書目載入失敗：" + e.message; return; }
  // 編輯某本書時，貼上剪貼簿裡的圖片＝換封面
  document.addEventListener("paste", (e) => {
    if (!cur || $("#form").hidden || !$("#form .cover-tools")) return;
    const item = [...(e.clipboardData?.items || [])].find((x) => x.kind === "file" && x.type.startsWith("image/"));
    if (!item) return;
    e.preventDefault();
    const file = item.getAsFile();
    if (confirm(`把貼上的圖片設成《${cur.title}》的封面？`)) changeCover(async () => file, "上傳");
  });
  ["q", "cat", "status"].forEach((id) => $("#" + id).addEventListener("input", list));
  $("#btn-new").hidden = $("#btn-music").hidden = false;
  $("#btn-new").onclick = newBook;
  $("#btn-music").onclick = musicPanel;
  window.addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });
  list();
}

// ───────── 上架新書
const NEW_FOLDER = "新上架";
// 沒給封面：PDF 拿第一頁、EPUB 拿書裡的封面圖
async function autoCover(file) { return (await readBook(file)).cover; }

function closeBtn() { return `<button type="button" class="btn small f-close" title="關閉">✕</button>`; }
function bindClose(f) { f.querySelector(".f-close").onclick = () => { if (busy) return; if (dirty && !confirm("還沒儲存，確定要關閉嗎？")) return; dirty = false; f.hidden = true; cur = null; list(); }; }
function bar(f) {
  const el = f.querySelector(".up-progress"), fill = el.querySelector("i"), txt = el.querySelector("span");
  return (label, p) => { el.hidden = false; txt.textContent = label + (p == null ? "" : " " + Math.round(p * 100) + "%"); fill.style.width = (p == null ? 100 : p * 100) + "%"; };
}

async function newBook() {
  if (busy) return;
  if (dirty && !confirm("這本還沒儲存，確定要離開嗎？")) return;
  cur = null; dirty = false; list();
  const f = $("#form"); f.hidden = false;
  f.innerHTML = `
    <div class="f-title"><h2>＋ 上架新書</h2>${closeBtn()}</div>
    <label class="drop">書檔（PDF 或 EPUB）<input name="file" type="file" accept=".pdf,.epub,application/pdf,application/epub+zip" required></label>
    <p class="hint auto-hint" hidden></p>
    <div class="f-head"><div class="fc new-cover"><span>封面</span></div>
      <div class="cover-opts">
        <label>書封圖片（可以不給，會自動用第一頁）<input name="cover" type="file" accept="image/*"></label>
        <p class="hint">建議用直式圖片，上架時會自動縮小。</p>
      </div></div>
    <label>放到哪個資料夾<select name="folder"><option value="${NEW_FOLDER}">📥 ${NEW_FOLDER}（預設）</option></select></label>
    <label>書名<input name="title" required></label>
    <label>作者<input name="author"></label>
    <p class="dup-hint" role="status" hidden></p>
    <div class="f-row">
      <label>分類<select name="category">${CATEGORIES.map((c) => `<option>${c.name}</option>`).join("")}</select></label>
      <label>子分類<select name="sub">${subOptions(CATEGORIES[0].name, "")}</select></label>
    </div>
    <div class="f-row">
      <label>套書名稱<input name="series"></label>
      <label>第幾集<input name="vol" type="number" min="1"></label>
    </div>
    <label>一句話推薦<input name="tagline" maxlength="40"></label>
    <label>簡介<textarea name="desc" rows="6"></textarea></label>
    <label>標籤（用逗號分隔）<input name="tags"></label>
    <label class="check"><input type="checkbox" name="read"> 我讀過這本</label>
    <div class="up-progress" hidden><i></i><span></span></div>
    <div class="f-actions"><span></span><button class="btn primary">上架</button></div>`;
  bindClose(f); bindSubs(f);
  api.folders().then((fs) => fs.filter((n) => n !== NEW_FOLDER).forEach((n) => f.elements.folder.insertAdjacentHTML("beforeend", `<option>${esc(n)}</option>`))).catch(() => {});
  let coverBlob = null, coverFromUser = false;
  const showCover = (blob) => {
    const box = f.querySelector(".new-cover");
    box.innerHTML = blob ? `<img src="${URL.createObjectURL(blob)}" alt="">` : "<span>封面</span>";
  };
  // 書櫃裡可能已經有這本：列出來提醒，按「上架」時再確認一次
  const same = () => {
    const el = f.elements, file = el.file.files[0];
    return findSame({ title: el.title.value, author: el.author.value, series: el.series.value.trim(), vol: el.vol.value, filename: file && file.name }, BOOKS);
  };
  const nameSame = (list) => list.slice(0, 5).map((b) => `《${b.title}》（${b.id}${b.author ? "，" + b.author : ""}）`).join("、") + (list.length > 5 ? ` 等 ${list.length} 本` : "");
  const checkSame = () => {
    const list = same(), box = f.querySelector(".dup-hint");
    box.hidden = !list.length;
    box.textContent = list.length ? "⚠️ 書櫃裡可能已經有這本：" + nameSame(list) : "";
  };
  f.oninput = () => { dirty = true; checkSame(); };
  // 使用者自己動過的欄位，自動帶入就不再覆蓋
  const touched = new Set();
  f.addEventListener("input", (e) => e.isTrusted && e.target.name && touched.add(e.target.name));
  f.addEventListener("change", (e) => e.isTrusted && e.target.name && touched.add(e.target.name));
  f.elements.file.onchange = async () => {
    const file = f.elements.file.files[0]; if (!file) return;
    touched.delete("file");
    const hint = f.querySelector(".auto-hint");
    hint.hidden = false; hint.textContent = "📖 正在讀取書檔資料…";
    if (!coverFromUser) f.querySelector(".new-cover").innerHTML = "<span>封面產生中…</span>";
    const { cover, meta } = await readBook(file);
    if (f.elements.file.files[0] !== file) return; // 讀取期間又換了檔案
    if (!coverFromUser) { coverBlob = cover; showCover(coverBlob); }
    const g = guessFields(file.name, meta, BOOKS, CATEGORIES), el = f.elements, filled = [];
    const put = (name, label, v) => {
      if (v == null || v === "" || touched.has(name)) return;
      el[name].value = v; filled.push(label);
    };
    put("title", "書名", g.title);
    put("author", "作者", g.author);
    if (!touched.has("category") && g.category) {
      el.category.value = g.category; el.category.dispatchEvent(new Event("change"));
      filled.push(`分類（${g.catWhy}）`);
    }
    if (!touched.has("sub") && g.sub && (SUBMAP[el.category.value] || []).includes(g.sub)) { el.sub.value = g.sub; el.sub.dispatchEvent(new Event("change")); filled.push("子分類"); }
    put("series", "套書", g.series);
    put("vol", "集數", g.vol);
    put("tagline", "一句話推薦", g.tagline);
    put("desc", "簡介", g.desc);
    put("tags", "標籤", g.tags.join(", "));
    hint.textContent = filled.length ? `📖 已自動帶入：${filled.join("、")}。請檢查一下再上架。` : "📖 書檔裡沒有可用的資料，請手動填寫。";
    if (!g.desc) hint.textContent += " 簡介留空的話，會標成「AI 初稿」待補。";
    checkSame();
  };
  f.elements.cover.onchange = () => {
    const c = f.elements.cover.files[0]; coverFromUser = !!c;
    if (c) { coverBlob = c; showCover(c); }
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const file = f.elements.file.files[0];
    if (!file) return toast("請先選書檔");
    if (!/\.(pdf|epub)$/i.test(file.name)) return toast("只能上架 PDF 或 EPUB");
    const dup = same();
    if (dup.length && !confirm("書櫃裡可能已經有這本：\n" + nameSame(dup) + "\n\n還是要上架嗎？")) return;
    const el = f.elements, show = bar(f), btn = f.querySelector(".f-actions .btn");
    busy = true; btn.disabled = true;
    try {
      show("上傳書檔", 0);
      const up = await api.uploadFile(file, el.folder.value, file.name, (p) => show("上傳書檔", p));
      let cov = null;
      if (coverBlob) {
        show("上傳封面", 0);
        // 縮成寬 600px 的 JPG，手機開書櫃比較快；轉檔失敗就用原圖
        coverBlob = await toJpeg(coverBlob).catch(() => coverBlob);
        const ext = (coverBlob.type || "").includes("png") ? ".png" : (coverBlob.type || "").includes("webp") ? ".webp" : ".jpg";
        const tmp = new File([coverBlob], "upload-" + Date.now() + ext, { type: coverBlob.type || "image/jpeg" });
        cov = await api.uploadFile(tmp, "_網站資料/covers", tmp.name, (p) => show("上傳封面", p));
      }
      show("建立書籍資料", null);
      const book = await api.addBook({
        title: el.title.value.trim(), author: tidyAuthor(el.author.value), category: el.category.value, sub: el.sub.value,
        series: el.series.value.trim(), vol: el.vol.value ? +el.vol.value : null, tagline: el.tagline.value.trim(), desc: el.desc.value.trim(),
        tags: el.tags.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean), read: el.read.checked,
        descStatus: el.desc.value.trim() ? "已確認" : "AI初稿",
        file: up.path, fileId: up.id, coverId: cov ? cov.id : "", coverUpload: cov ? cov.path : "", coverSource: coverFromUser ? "上傳" : cov ? "自動產生" : "",
      });
      dirty = false; busy = false;
      BOOKS = await api.listBooks(); // 重新讀一次，新書的檔案對應才會進來
      toast("《" + book.title + "》上架完成 🎉");
      $("#q").value = ""; $("#cat").value = ""; $("#status").value = "";
      list(); edit(book.id);
      document.querySelector(`#rows tr[data-id="${book.id}"]`)?.scrollIntoView({ block: "nearest" });
    } catch (err) {
      busy = false; btn.disabled = false;
      show("失敗：" + err.message, null); f.querySelector(".up-progress").classList.add("err");
      toast("上架失敗：" + err.message);
    }
  };
}

// ───────── 背景音樂（純音樂）
async function musicPanel() {
  if (busy) return;
  if (dirty && !confirm("這本還沒儲存，確定要離開嗎？")) return;
  cur = null; dirty = false; list();
  const f = $("#form"); f.hidden = false;
  f.innerHTML = `<div class="f-title"><h2>🎹 背景音樂</h2>${closeBtn()}</div>
    <p class="hint">前台右上角「環境音 → 純音樂」會列出打勾上架的曲子，依照這裡的順序循環播放。</p>
    <div class="m-list"><p class="hint">讀取中…</p></div>
    <h3 class="m-sub">＋ 上傳新音樂</h3>
    <label>音樂檔（MP3、M4A…）<input name="mfile" type="file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.wav"></label>
    <label>名稱<input name="mname" placeholder="例如：Lost Stars"></label>
    <div class="up-progress" hidden><i></i><span></span></div>
    <div class="f-actions"><span></span><button class="btn primary">上傳</button></div>`;
  bindClose(f);
  const preview = new Audio();
  const render = async () => {
    const box = f.querySelector(".m-list");
    let list;
    try { list = await api.listMusic(); } catch (e) { box.innerHTML = `<p class="hint">讀取失敗：${esc(e.message)}</p>`; return; }
    if (!list.length) { box.innerHTML = `<p class="hint">還沒有音樂。</p>`; return; }
    box.innerHTML = "";
    list.forEach((m) => {
      const row = document.createElement("div"); row.className = "m-row";
      row.innerHTML = `<button type="button" class="btn small m-play" title="試聽">▶</button>
        <input class="m-name" value="${esc(m.name)}"><label class="check"><input type="checkbox" class="m-on" ${m.on !== false ? "checked" : ""}> 上架</label>
        <button type="button" class="btn small m-save">儲存</button>`;
      const play = row.querySelector(".m-play");
      play.onclick = () => {
        if (!preview.paused && preview.dataset.id === m.id) { preview.pause(); play.textContent = "▶"; return; }
        f.querySelectorAll(".m-play").forEach((b) => (b.textContent = "▶"));
        preview.src = api.musicSrc(m); preview.dataset.id = m.id; preview.play().catch(() => toast("播放失敗")); play.textContent = "❚❚";
      };
      row.querySelector(".m-save").onclick = async () => {
        try { await api.saveMusic({ id: m.id, name: row.querySelector(".m-name").value.trim(), on: row.querySelector(".m-on").checked }); toast("已儲存 ✓"); }
        catch (e) { toast("儲存失敗：" + e.message); }
      };
      box.append(row);
    });
  };
  render();
  f.elements.mfile.onchange = () => {
    const file = f.elements.mfile.files[0];
    if (file && !f.elements.mname.value) f.elements.mname.value = file.name.replace(/\.[^.]+$/, "");
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const file = f.elements.mfile.files[0], name = f.elements.mname.value.trim();
    if (!file) return toast("請先選音樂檔");
    if (!name) return toast("請填名稱");
    const show = bar(f), btn = f.querySelector(".f-actions .btn");
    busy = true; btn.disabled = true;
    try {
      const ext = (file.name.match(/\.[^.]+$/) || [".mp3"])[0];
      const safe = name.replace(/[\\/:*?"<>|]/g, "_") + ext;
      show("上傳音樂", 0);
      const up = await api.uploadFile(file, "_網站資料/music", safe, (p) => show("上傳音樂", p));
      show("寫入清單", null);
      await api.addMusic({ name, file: up.path, fileId: up.id, on: true });
      toast("「" + name + "」上架完成 🎶");
      f.elements.mfile.value = ""; f.elements.mname.value = ""; f.querySelector(".up-progress").hidden = true;
      render();
    } catch (err) {
      show("失敗：" + err.message, null); toast("上傳失敗：" + err.message);
    } finally { busy = false; btn.disabled = false; }
  };
  const obs = new MutationObserver(() => { if (!f.querySelector(".m-list")) { preview.pause(); obs.disconnect(); } });
  obs.observe(f, { childList: true });
}

init();
