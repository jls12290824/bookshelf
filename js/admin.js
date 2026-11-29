// 後台：書目清單與編輯
import { api } from "./data.js?v=2424ae084e";
import { CATEGORIES } from "./config.js?v=2424ae084e";
import { coverEl } from "./covers.js?v=2424ae084e";

const $ = (s) => document.querySelector(s);
let BOOKS = [], view = [], cur = null, dirty = false;
const SUBS = ["", "武俠", "奇幻", "科幻・懸疑", "愛情・青春"];

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false; t.classList.remove("show"); void t.offsetWidth; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2200);
}
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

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
  if (dirty && !confirm("這本還沒儲存，確定要離開嗎？")) return;
  cur = { ...BOOKS.find((b) => b.id === id) }; dirty = false;
  document.querySelectorAll("#rows tr").forEach((tr) => tr.classList.toggle("on", tr.dataset.id === id));
  const f = $("#form"); f.hidden = false;
  f.innerHTML = `
    <div class="f-head"><div class="fc"></div><div><h2>${esc(cur.title)}</h2>
      <div class="meta">${cur.id} · ${cur.format}<br>${esc(cur.file || cur.audio)}</div></div></div>
    <label>書名<input name="title" value="${esc(cur.title)}" required></label>
    <label>作者<input name="author" value="${esc(cur.author)}"></label>
    <div class="f-row">
      <label>分類<select name="category">${CATEGORIES.map((c) => `<option ${c.name === cur.category ? "selected" : ""}>${c.name}</option>`).join("")}</select></label>
      <label>子分類（小說用）<select name="sub">${SUBS.map((s) => `<option value="${s}" ${s === cur.sub ? "selected" : ""}>${s || "（無）"}</option>`).join("")}</select></label>
    </div>
    <div class="f-row">
      <label>套書名稱<input name="series" value="${esc(cur.series)}"></label>
      <label>第幾集<input name="vol" type="number" min="1" value="${cur.vol ?? ""}"></label>
    </div>
    <label>一句話推薦<input name="tagline" value="${esc(cur.tagline)}" maxlength="40"></label>
    <label>簡介<textarea name="desc" rows="8">${esc(cur.desc)}</textarea><span class="count"></span></label>
    <label>標籤（用逗號分隔）<input name="tags" value="${esc((cur.tags || []).join("，"))}"></label>
    <label class="check"><input type="checkbox" name="confirmed" ${cur.descStatus === "已確認" ? "checked" : ""}> 簡介我看過了（已確認）</label>
    <label class="check"><input type="checkbox" name="read" ${cur.read ? "checked" : ""}> 我讀過這本</label>
    <label>備註（只在後台看得到）<input name="note" value="${esc(cur.note)}"></label>
    <div class="f-actions">
      <div class="grp"><button type="button" class="btn small" data-go="-1">‹ 上一本</button><button type="button" class="btn small" data-go="1">下一本 ›</button></div>
      <div class="grp"><a class="btn small" href="index.html#/?b=${cur.id}" target="_blank">前台預覽</a><button class="btn primary">儲存</button></div>
    </div>`;
  f.querySelector(".fc").append(coverEl(cur, api.coverUrl(cur)));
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
    ...cur, title: f.elements.title.value.trim(), author: f.elements.author.value.trim(), category: f.elements.category.value, sub: f.elements.sub.value,
    series: f.elements.series.value.trim(), vol: f.elements.vol.value ? +f.elements.vol.value : null, tagline: f.elements.tagline.value.trim(), desc: f.elements.desc.value.trim(),
    tags: f.elements.tags.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean), descStatus: f.elements.confirmed.checked ? "已確認" : "AI初稿",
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
  } catch (e) { $("#stats").textContent = "書目載入失敗：" + e.message; return; }
  ["q", "cat", "status"].forEach((id) => $("#" + id).addEventListener("input", list));
  window.addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });
  list();
}
init();
