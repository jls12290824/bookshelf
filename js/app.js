import { api, setGateScene } from "./data.js?v=feaa0ce8ef";
import { storefront, goOutside } from "./storefront.js?v=feaa0ce8ef";
import { bookCacheInfo, forgetBooks } from "./bookcache.js?v=feaa0ce8ef";
import { CATEGORIES, catOf } from "./config.js?v=feaa0ce8ef";
import { coverEl } from "./covers.js?v=feaa0ce8ef";
import { sfx, setAmbient, setMuted, isMuted, unlockAudio, ambientName, loadMusic, musicTracks, nowPlaying } from "./sound.js?v=feaa0ce8ef";
import { openReader } from "./reader.js?v=feaa0ce8ef";
import { openNotebook, notebookSection, noteCount } from "./notes.js?v=feaa0ce8ef";
import { graphOf, nextVol, related, suggest } from "./graph-data.js?v=feaa0ce8ef";
import { bookStrip, slip } from "./graph-ui.js?v=feaa0ce8ef";
import { isRead, readDay, setRead, isDone, thisYear, today, dayText, dayShort, dayLine, askDone } from "./finished.js?v=feaa0ce8ef";

const $ = (s, el = document) => el.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
};
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

let BOOKS = [], BY_ID = {}, SUBMAP = {};
const seriesOf = (b) => BOOKS.filter((x) => x.series && x.series === b.series).sort((a, z) => (a.vol || 0) - (z.vol || 0));
const myShelf = () => api.shelf.get();

function toast(msg, ms = 2600) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  t.classList.remove("show"); void t.offsetWidth; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms);
}

// ── 書架上的一本書（套書會疊起來）。day：讀過的勾勾旁邊寫上哪天讀完
function bookEl(b, { stack = 0, showTitle = false, day = false } = {}) {
  const seed = [...b.id].reduce((a, c) => a + c.charCodeAt(0), 0);
  const tilt = ((seed % 7) - 3) * 0.55;
  const el = h("button", {
    class: "book" + (stack ? " stack" : ""), "data-id": b.id, style: `--tilt:${tilt}deg`,
    "aria-label": `${b.title}${b.author ? "，" + b.author : ""}`,
    onmouseenter: () => sfx.hover(),
    onclick: (e) => openDetail(b.id, e.currentTarget.querySelector(".cover")),
  }, coverEl(b, api.coverUrl(b)));
  if (stack) el.append(h("span", { class: "badge stack-badge" }, `全${stack}集`));
  if (b.audio) el.append(h("span", { class: "badge audio-badge", title: "小羊說書" }, "🎧"));
  const p = api.progress.get(b.id), when = readDay(b);
  if (isRead(b)) el.append(h("span", { class: "badge read-badge", title: when ? dayText(when) : "讀過了" }, ["✓", day && dayShort(when)].filter(Boolean).join(" ")));
  if (p && p.pct > 0 && p.pct < 0.99 && !isDone(b, p)) el.append(h("span", { class: "progress-line", style: `--p:${p.pct}` }));
  el.append(h("span", { class: "book-tip" }, b.series && stack ? b.series : b.title));
  if (showTitle) el.append(h("span", { class: "book-title" }, b.title));
  return el;
}

// 同一套書只放一本（第一集）在書架上
function shelfItems(list) {
  const seen = new Set(), out = [];
  for (const b of list) {
    if (b.series) {
      if (seen.has(b.series)) continue;
      seen.add(b.series);
      const vols = list.filter((x) => x.series === b.series);
      if (vols.length > 1) { out.push({ book: vols.sort((a, z) => a.vol - z.vol)[0], stack: vols.length }); continue; }
    }
    out.push({ book: b, stack: 0 });
  }
  return out;
}

// 手繪木頭層板：木紋是底圖，這裡只畫歪歪的墨線
function drawPlank(svg) {
  const w = svg.clientWidth || svg.parentElement.clientWidth;
  if (!w || !window.rough) return;
  svg.setAttribute("viewBox", `0 0 ${w} 20`);
  svg.innerHTML = "";
  const rc = rough.svg(svg), seed = (w % 97) + 1;
  svg.appendChild(rc.line(0, 1.5, w, 1.5, { stroke: "#3b2414", strokeWidth: 1.6, roughness: 1.2, seed }));
  svg.appendChild(rc.line(0, 5, w, 5, { stroke: "rgba(255,232,190,.45)", strokeWidth: 1.4, roughness: 1.6, seed: seed + 1 }));
  svg.appendChild(rc.line(0, 18.5, w, 18.5, { stroke: "#3b2414", strokeWidth: 1.8, roughness: 1.2, seed: seed + 2 }));
}
const plankRO = new ResizeObserver((entries) => entries.forEach((e) => drawPlank(e.target)));

const shelf = (list, { items = shelfItems(list), ...opts } = {}) => onPlank(items.map(({ book, stack }) => bookEl(book, { stack, ...opts })));
// 每一格書架放一樣小擺飾，夾在書中間，位置輪流換；書不多時放在最右邊
const PROPS = [["lamp", 98, 170, 258], ["cat", 62, 250, 131], ["plant", 104, 210, 228], ["books", 76, 220, 163], ["globe", 100, 180, 250], ["sheep", 96, 200, 240], ["clock", 92, 170, 231], ["tea", 92, 190, 224]];
const PROP_SPOT = [6, 4, 7, 5];
let propAt = 0;
function prop() {
  const [name, height, w, k] = PROPS[propAt++ % PROPS.length];
  return h("img", { class: "prop", src: `img/shop/p-${name}.webp`, alt: "", loading: "lazy", width: Math.round((height * w) / k), height, draggable: "false" });
}
/** 還沒有書的空書架：背板上釘一張紙條，說明什麼會放到這裡 */
const emptyShelf = (say) => { const s = onPlank([h("p", { class: "shelf-note" }, say)]); s.classList.add("bare"); return s; };
function onPlank(els) {
  const spot = PROP_SPOT[propAt % PROP_SPOT.length], nice = prop(), mid = els.length > spot + 1;
  els[els.length - 1]?.classList.add("end");
  const row = h("div", { class: "shelf-books" }, mid ? [...els.slice(0, spot), nice, ...els.slice(spot)] : [...els, h("div", { class: "props" }, nice, els.length < 6 ? prop() : null)]);
  const plank = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  plank.setAttribute("class", "plank"); plank.setAttribute("preserveAspectRatio", "none");
  plankRO.observe(plank);
  return h("div", { class: "shelf" }, row, plank);
}

// ── 頁面
// 關係圖譜的圖示：蜘蛛網的表情符號太淡，在木頭和紙牌上都看不清楚
const webIcon = () => { const s = h("span", { class: "web-icon", "aria-hidden": "true" }); s.innerHTML = `<svg viewBox="0 0 24 24" width="1em" height="1em"><path d="M6 6.5 12.5 12M12.5 12 19 6M12.5 12 6.5 18.5M12.5 12l6 6.5M6 6.5l.5 12" fill="none" stroke="#5b3a22" stroke-width="1.7" stroke-linecap="round"/><g stroke="#3b2414" stroke-width="1.3"><circle cx="12.5" cy="12" r="3.7" fill="#f0b44c"/><circle cx="6" cy="6.3" r="2.9" fill="#8db3a0"/><circle cx="19" cy="5.8" r="2.6" fill="#d98a7c"/><circle cx="6.5" cy="18.7" r="2.6" fill="#88a4c9"/><circle cx="18.6" cy="18.6" r="2.9" fill="#b6a1cf"/></g></svg>`; return s; };
const cats = $("#cats");
function renderChips(active) {
  propAt = 0; document.body.dataset.page = active || "";
  const mk = (cls, icon, label, href, key, color) => h("a", { class: cls + (active === key ? " on" : ""), href, style: color ? `--c:${color}` : null, "aria-current": active === key ? "page" : null, onclick: () => sfx.pencil() }, h("span", { class: "ic" }, icon), label);
  // 四個主要頁面：從橫樑垂下來的木頭吊牌
  $("#chips").replaceChildren(...[["📚", "全部書架", "#/", "home"], ["📖", "全部書籍", "#/all", "all"], [webIcon(), "關係圖譜", "#/g", "graph"], ["🔖", "我的書", "#/me", "me"]].map((x) => mk("chip", ...x)));
  // 十二個分類：貼在層板邊緣的紙標籤。首頁放在店內那張圖下面，其他頁放在吊牌下面
  cats.replaceChildren(h("div", { class: "cats-in" }, CATEGORIES.map((c) => mk("cat", c.icon, c.name, "#/c/" + encodeURIComponent(c.name), c.name, c.color))));
  $("#chips").after(cats); showCat();
}
// 手機上分類是一列可以左右滑的：把目前的分類捲到中間，左右兩邊有東西時淡出提示
function showCat() {
  const row = cats.firstElementChild, on = row.querySelector(".on");
  row.addEventListener("scroll", syncCatFade, { passive: true });
  if (on && row.scrollWidth > row.clientWidth) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  syncCatFade();
}

function sectionHead(icon, title, color, sub, link) {
  return h("div", { class: "sec-head", style: `--c:${color}` },
    h("h2", { class: "sec-title" }, h("span", { class: "sec-icon" }, icon), title),
    sub ? h("span", { class: "sec-sub" }, sub) : null,
    link ? h("a", { class: "sec-more", href: link }, "看全部 →") : null);
}

function continueReading() {
  const prog = api.progress.all();
  const seen = new Set();
  return Object.entries(prog).map(([k, p]) => [k.split(":")[0], p])
    .filter(([id, p]) => BY_ID[id] && p && p.pct > 0.005 && p.pct < 0.99 && !isDone(BY_ID[id], p))
    .sort((a, z) => z[1].at - a[1].at)
    .filter(([id]) => !seen.has(id) && seen.add(id)).slice(0, 8).map(([id]) => BY_ID[id]);
}

function todayPick() {
  const d = new Date(), seed = d.getFullYear() * 1000 + d.getMonth() * 40 + d.getDate();
  const pool = BOOKS.filter((b) => !b.series || b.vol === 1);
  return pool[(seed * 2654435761 >>> 0) % pool.length];
}

// 書號就是上架順序
const bookNo = (b) => parseInt(String(b.id).replace(/\D/g, ""), 10) || 0;

// 最新上架：同一套書只放一本，標出全套幾集
function newest(n = 12) {
  const seen = new Set(), out = [];
  for (const b of [...BOOKS].sort((a, z) => bookNo(z) - bookNo(a))) {
    if (b.series && seen.has(b.series)) continue;
    if (b.series) seen.add(b.series);
    const vols = b.series ? seriesOf(b) : [];
    out.push(vols.length > 1 ? { book: vols[0], stack: vols.length } : { book: b, stack: 0 });
    if (out.length >= n) break;
  }
  return out;
}

// 走進店裡看到的樣子：店內的圖當背景，左邊黑板寫問候，右邊是今日選書
const clauses = (t) => (t.match(/[^，。？！；：]+[，。？！；：」』]*/g) || [t]).map((s) => h("span", { class: "clause" }, s)); // 要換行就換在標點後面
const hello = () => { const n = new Date().getHours(); return n < 5 ? "夜深了" : n < 11 ? "早安" : n < 18 ? "午安" : "晚安"; };
const lights = () => (document.documentElement.classList.contains("night") ? ["☀️", "看白天的書局"] : ["🌙", "看晚上的書局"]);
function heroScene(title, line, ...more) {
  const lamp = h("button", { class: "hero-lamp", title: lights()[1], "aria-label": lights()[1], onclick: () => { // 開燈、關燈：這次想看白天還是晚上
    document.documentElement.classList.toggle("night"); sfx.pop(); const [icon, say] = lights(); lamp.textContent = icon; lamp.title = say; lamp.setAttribute("aria-label", say); } }, lights()[0]);
  return h("section", { class: "hero" }, h("div", { class: "hero-room", "aria-hidden": "true" }),
    h("div", { class: "hero-in" }, h("div", { class: "hero-board" }, h("p", { class: "hero-hello" }, clauses(title)), h("p", { class: "hero-count" }, line)), more, lamp));
}
function renderHome() {
  renderChips("home");
  const v = $("#view"); v.innerHTML = "";
  const pick = todayPick(), cat = catOf(pick.category);
  v.append(heroScene(`${hello()}，今天想讀點什麼？`, `書櫃裡有 ${BOOKS.length} 本書，分成 ${CATEGORIES.length} 個書架。`,
    h("button", { class: "pick-card", onclick: (e) => openDetail(pick.id, e.currentTarget.querySelector(".cover")), onmouseenter: () => sfx.hover() },
      coverEl(pick, api.coverUrl(pick)),
      h("div", { class: "pick-info" },
        h("span", { class: "pick-label", style: `--c:${cat.color}` }, "今日小羊選書"),
        h("strong", { class: "pick-tagline" }, clauses(pick.tagline)),
        h("span", { class: "pick-title" }, `《${pick.title}》${pick.author ? " · " + pick.author : ""}`)))), cats);
  showCat();

  const cont = continueReading();
  if (cont.length) v.append(h("section", { class: "shelf-section" }, sectionHead("📖", "繼續閱讀", "#c9894b", "上次讀到一半的書"), shelf(cont)));
  v.append(h("section", { class: "shelf-section" }, sectionHead("🆕", "最新上架", "#c0623f", "剛放上書櫃的書", "#/all?sort=new"), shelf([], { items: newest() })));

  CATEGORIES.forEach((c) => {
    const list = BOOKS.filter((b) => b.category === c.name);
    if (!list.length) return;
    v.append(h("section", { class: "shelf-section", style: `--cat:${c.color}` },
      sectionHead(c.icon, c.name, c.color, `${c.blurb} · ${list.length} 本`, "#/c/" + encodeURIComponent(c.name)),
      shelf(list)));
  });
}

// 博客來風格的書卡
function card(b) {
  const c = catOf(b.category);
  return h("article", { class: "card", style: `--cat:${c.color}` },
    h("div", { class: "card-label" }, b.audio ? "🎧 小羊說書" : b.sub || c.name),
    h("div", { class: "card-body" },
      h("div", { class: "card-left" },
        bookEl(b),
        h("button", { class: "card-title", onclick: () => openDetail(b.id, null) }, b.title),
        h("div", { class: "card-author" }, b.author ? "作者：" + b.author : ""),
        h("div", { class: "card-fmt" }, b.format === "AUDIO" ? "說書音檔" : b.format)),
      h("div", { class: "card-right" },
        h("h3", { class: "card-tagline" }, b.tagline),
        h("p", { class: "card-desc" }, b.desc),
        h("button", { class: "more", onclick: () => openDetail(b.id, null) }, "…› more"))));
}

function renderList(title, icon, color, list, sub, key) {
  renderChips(key);
  const v = $("#view"); v.innerHTML = "";
  const head = sectionHead(icon, title, color, sub);
  if (!list.length) { v.append(h("section", { class: "shelf-section" }, head, emptyShelf("這裡還沒有書。"))); return; }
  const order = SUBMAP[key] || [], rank = (s) => (order.includes(s) ? order.indexOf(s) : 999);
  const subs = [...new Set(list.map((b) => b.sub).filter(Boolean))].sort((a, b) => rank(a) - rank(b));
  if (subs.length > 1) {
    v.append(head);
    const rest = list.filter((b) => !b.sub);
    [...subs, ...(rest.length ? [""] : [])].forEach((s) => {
      const part = s ? list.filter((b) => b.sub === s) : rest;
      v.append(h("section", { class: "shelf-section" }, h("h3", { class: "sub-title" }, `${s || "其他"}（${part.length}）`), shelf(part)));
    });
  } else v.append(h("section", { class: "shelf-section" }, head, shelf(list)));
  v.append(h("div", { class: "cards" }, shelfItems(list).map(({ book }) => card(book))));
}

// 全部書籍：排成格子，只放封面、書名、作者。預設依上架順序（書號），可以換排序和篩選
const SORTS = {
  old: ["上架順序（舊到新）", (a, z) => bookNo(a) - bookNo(z)],
  new: ["最新上架在前", (a, z) => bookNo(z) - bookNo(a)],
  title: ["依書名", (a, z) => a.title.localeCompare(z.title, "zh-Hant") || bookNo(a) - bookNo(z)],
  author: ["依作者", (a, z) => (a.author || "").localeCompare(z.author || "", "zh-Hant") || bookNo(a) - bookNo(z)],
};
const SHOWS = {
  all: ["讀過、沒讀過都看", () => true],
  unread: ["還沒讀過", (b) => !isRead(b)],
  read: ["讀過了", (b) => isRead(b)],
  fav: ["我的收藏", (b) => !!myShelf().fav[b.id]],
};
const allView = { sort: "old", cat: "", show: "all" };
function renderAll(sort) {
  if (SORTS[sort]) allView.sort = sort;
  renderChips("all");
  const v = $("#view"); v.innerHTML = "";
  const head = h("div"), grid = h("div");
  const pick = (key, label, opts) => {
    const el = h("select", { "aria-label": label, onchange: () => { allView[key] = el.value; sfx.pencil(); draw(); } },
      opts.map(([value, text]) => h("option", { value }, text)));
    el.value = allView[key];
    return el;
  };
  const draw = () => {
    const list = BOOKS.filter((b) => (!allView.cat || b.category === allView.cat) && SHOWS[allView.show][1](b)).sort(SORTS[allView.sort][1]);
    head.replaceChildren(sectionHead("📖", "全部書籍", "#c9894b", list.length === BOOKS.length ? `共 ${list.length} 本` : `${list.length} 本（全部 ${BOOKS.length} 本）`));
    grid.replaceChildren(list.length ? bookGrid(list) : emptyShelf("沒有符合的書，換個條件看看？"));
  };
  v.append(head, h("div", { class: "all-tools" },
    pick("sort", "排序", Object.entries(SORTS).map(([k, x]) => [k, x[0]])),
    pick("cat", "分類", [["", "全部分類"], ...CATEGORIES.map((c) => [c.name, c.name])]),
    pick("show", "閱讀狀態", Object.entries(SHOWS).map(([k, x]) => [k, x[0]]))), grid);
  draw();
}

function bookGrid(list) {
  return h("div", { class: "all-grid" }, list.map((b) => h("div", { class: "all-item" },
    bookEl(b),
    h("button", { class: "all-title", onclick: () => openDetail(b.id, null) }, b.title),
    h("div", { class: "all-author" }, b.author ? "作者：" + b.author : ""))));
}

// 關係圖譜和推薦要知道的：讀過、收藏、正在讀
const shelfView = {
  read: isRead, fav: (b) => !!myShelf().fav[b.id], busy: (b) => { const p = api.progress.get(b.id); return !!p && p.pct > .02 && p.pct < .98 && !isDone(b, p); },
  setFav(b, on) { const s = myShelf(); s.fav[b.id] = on; api.shelf.set(s); window.dispatchEvent(new Event("shelf-changed")); },
};
// 關係圖譜：書跟書怎麼連在一起。從介紹頁過來時，直接找到那本書；程式比較大，打開這頁才載入
async function renderGraph(focus, start, again) {
  renderChips("graph");
  const v = $("#view"); v.innerHTML = "";
  v.append(sectionHead(webIcon(), "關係圖譜", "#c9894b", "同標籤、同作者、書裡互相提到的書，都用線連起來"));
  const box = h("div", { class: "gr" }); v.append(box);
  const { openGraph } = await import("./graph.js?v=feaa0ce8ef");
  if (!box.isConnected) return; // 還沒載入完就換頁了
  if (focus || start) history.replaceState(history.state, "", "#/g"); // 從哪本書進來只用一次：去別頁再返回，要停在離開時的地方
  openGraph(box, { books: BOOKS, shows: SHOWS, shelf: shelfView, focus: BY_ID[focus] ? focus : null, start, again, open: (id) => openDetail(id, null),
    read: (e) => openReader(BY_ID[e.from], { mode: "book", find: { at: e.find, say: `這裡提到《${BY_ID[e.to].title}》` } }) });
}

/** 介紹頁最下面：跟這本有關的書和理由。讀完了就變成「接著可以讀」，沒讀過的排前面 */
function relatedBox(b) {
  const g = graphOf(BOOKS), me = g.nodes[g.at[b.id]], done = isRead(b), seen = (r) => g.nodes[r.i].books.every(isRead);
  const list = related(g, me.i); if (done) list.sort((a, z) => seen(a) - seen(z));
  if (!list.length) return null;
  const why = (r) => { const e = r.cites || r.citedBy; return e ? h("span", {}, h("em", {}, r.cites ? "這本提到它" : "它提到這本"), "：" + e.why) : [r.author ? slip("author", "同作者") : null, ...r.tags.slice(0, 2).map((t) => slip("tag", t))]; };
  return h("section", { class: "rel-box" }, h("div", { class: "rel-head" }, h("h4", {}, done ? "讀完這本，接著可以讀" : "跟這本有關的書"),
    h("a", { href: "#/g?f=" + b.id, onclick: (e) => { e.preventDefault(); toGraph(b.id); } }, "在圖譜裡看 ›")),
    bookStrip(list.slice(0, 8).map((r) => ({ book: nextVol(g.nodes[r.i], isRead), why: why(r) })), (id) => openDetail(id, null)));
}
const toGraph = (id) => { closeDetail(true); location.hash = "#/g?f=" + id; };
/** 我的書：從讀過、收藏、正在讀的書推薦下一本 */
function nextReads() {
  const g = graphOf(BOOKS), { list, seeds } = suggest(g, shelfView);
  if (!seeds.length || !list.length) return null;
  const why = (o) => (o.next ? `接著讀第 ${o.next.vol} 集` : o.fav ? "收藏了，還沒讀" : `和《${g.nodes[o.from[0].i].label}》有關`);
  return h("section", { class: "shelf-section" }, h("div", { class: "rel-head" }, h("h3", { class: "sub-title alone" }, "🧭 接著可以讀"), h("a", { href: "#/g?play=next" }, "看推薦的理由 ›")),
    bookStrip(list.slice(0, 10).map((o) => ({ book: nextVol(g.nodes[o.i], isRead), why: why(o) })), (id) => openDetail(id, null)));
}

// 標籤頁：同一個標籤的書，以及常一起出現的其他標籤
const tagLink = (t, n) => h("a", { class: "tag warm", href: "#/t/" + encodeURIComponent(t), title: `看所有「${t}」的書`,
  onclick: () => { sfx.pencil(); if (detailOpen) closeDetail(true); } }, n ? `${t} ${n}` : t);
function renderTag(tag) {
  renderChips(null);
  const v = $("#view"); v.innerHTML = "";
  const list = BOOKS.filter((b) => (b.tags || []).includes(tag)), near = new Map();
  list.forEach((b) => b.tags.forEach((t) => t !== tag && near.set(t, (near.get(t) || 0) + 1)));
  v.append(sectionHead("🏷️", tag, "#c9894b", `這個標籤有 ${list.length} 本`));
  const top = [...near].sort((a, z) => z[1] - a[1]).slice(0, 12);
  if (top.length) v.append(h("div", { class: "near-tags" }, h("span", {}, "相關標籤："), top.map(([t]) => tagLink(t, BOOKS.filter((b) => (b.tags || []).includes(t)).length))));
  v.append(list.length ? bookGrid(list) : emptyShelf("這個標籤還沒有書。"));
}

function renderCategory(name) {
  const c = catOf(name);
  renderList(c.name, c.icon, c.color, BOOKS.filter((b) => b.category === name), c.blurb, name);
}

function renderSearch(q) {
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = BOOKS.filter((b) => {
    const hay = [b.title, b.author, b.category, b.sub, b.series, b.tagline, b.desc, ...(b.tags || [])].join(" ").toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
  renderChips(null);
  const v = $("#view"); v.innerHTML = "";
  v.append(sectionHead("🔍", `「${q}」`, "#c9894b", `找到 ${list.length} 本`));
  if (!list.length) v.append(emptyShelf("找不到符合的書，換個關鍵字試試看？"));
  else v.append(h("div", { class: "cards" }, list.map(card)));
}

function renderMe() {
  renderChips("me");
  const v = $("#view"); v.innerHTML = "";
  const s = myShelf(), cont = continueReading();
  const fav = BOOKS.filter((b) => s.fav[b.id]);
  const read = BOOKS.filter((b) => isRead(b)), now = thisYear(read);
  // 店裡靠窗的閱讀角落，字寫在左邊那面牆上
  const nook = h("div", { class: "nook-in" }, h("h2", {}, "🔖 我的書"), h("p", { class: "nook-sum" }, `${now ? `今年讀完 ${now} 本 · ` : ""}讀過 ${read.length} 本 · 收藏 ${fav.length} 本`));
  v.append(h("section", { class: "nook" }, h("div", { class: "nook-pic", "aria-hidden": "true" }), nook), cats); showCat();
  const u = api.user();
  if (api.isGuest()) nook.append(h("p", { class: "me-user" }, "👀 目前以訪客身分瀏覽（閱讀進度只記在這台裝置）",
    h("button", { class: "btn small", onclick: () => api.signIn() }, "用 Google 帳號登入")));
  else if (u) nook.append(h("p", { class: "me-user" }, `👋 ${u.name}（${u.email}）`,
    h("button", { class: "btn small", onclick: () => api.signOut() }, "登出")));
  const kept = bookCacheInfo();
  if (kept.count) {
    const line = h("p", { class: "me-user" }, `📦 最近讀的 ${kept.count} 本書存在這台裝置（${Math.max(1, Math.round(kept.bytes / 1e6))} MB），再打開不用重新下載`,
      h("button", { class: "btn small", title: "清掉存在這台裝置的書檔；進度和筆記不受影響", onclick: async () => { await forgetBooks(); line.remove(); } }, "清掉"));
    nook.append(line);
  }
  const block = (title, list, empty) => h("section", { class: "shelf-section" }, h("h3", { class: "sub-title" }, title),
    list.length ? shelf(list) : emptyShelf(empty));
  v.append(...[block("📖 正在讀", cont, "還沒有讀到一半的書。"), nextReads(),
    block("❤️ 我的收藏", fav, "在書的介紹頁按「收藏」，就會放到這裡。"),
    read.length ? h("section", { class: "shelf-section" }, h("h3", { class: "sub-title alone" }, "✓ 讀過了"), readShelves(read)) : block("✓ 讀過了", [], "讀完的書會出現在這裡。"),
    notebookSection(BOOKS, { open: (book, at) => {
      const before = JSON.stringify(api.notes.get(book.id));
      openNotebook(book, { focusAt: at,
        onJump: (where) => openReader(book, { mode: "book", jump: where }),
        onClose: () => { if ((stale || JSON.stringify(api.notes.get(book.id)) !== before) && !document.querySelector(".reader")) route(true); } });
    } })].filter(Boolean));
}

// 讀過的書：依讀完的年份，一年一排；沒有記日期的排最後
function readShelves(read) {
  const by = new Map();
  for (const b of read) { const y = readDay(b).slice(0, 4); by.set(y, [...(by.get(y) || []), b]); }
  return [...by.keys()].sort().reverse().map((y) => {
    const list = by.get(y).sort((a, z) => readDay(z).localeCompare(readDay(a)));
    return h("div", { class: "read-year" }, h("h4", {}, y ? `${y} 年` : "沒有記日期", h("span", {}, y ? `讀完 ${list.length} 本` : `${list.length} 本，點開書可以補上日期`)),
      shelf([], { items: list.map((book) => ({ book, stack: 0 })), day: true }));
  });
}
const cheer = () => toast(`🎉 記下來了，今年讀完的第 ${thisYear(BOOKS)} 本！`, 3600);

// ── 書籍詳細頁（從書架飛出、翻開）
let detailOpen = null;
const hashPath = () => "#" + (location.hash.slice(1).split("?")[0] || "/");
function openDetail(id, fromEl) {
  const b = BY_ID[id]; if (!b) return;
  unlockAudio(); sfx.pick();
  closeDetail(true);
  const c = catOf(b.category), vols = b.series ? seriesOf(b) : [], s = myShelf();
  const prog = api.progress.get(b.id);
  const canRead = b.file && /\.(pdf|epub)$/i.test(b.file);
  const readLabel = prog && prog.pct > 0.005 && prog.pct < 0.99 ? `繼續閱讀（${Math.round(prog.pct * 100)}%）` : "開始閱讀";

  const favBtn = h("button", { class: "btn ghost", onclick: () => {
    const on = !shelfView.fav(b); shelfView.setFav(b, on); sfx.pop();
    favBtn.textContent = on ? "❤️ 已收藏" : "🤍 收藏"; } }, s.fav[b.id] ? "❤️ 已收藏" : "🤍 收藏");
  const when = dayLine(b); let kept = "";
  const readBtn = h("button", { class: "btn ghost", onclick: () => {
    const on = !isRead(b), back = kept; kept = on ? "" : readDay(b); // 不小心按掉了，再按一次，原本的日期還在
    setRead(b, on && (back || today())); sfx.pencil(); if (on && !back) cheer();
    readBtn.textContent = on ? "✓ 讀過了" : "標記讀過"; when.show(); const old = page.querySelector(".rel-box"); if (old) old.replaceWith(relatedBox(b)); } }, isRead(b) ? "✓ 讀過了" : "標記讀過");
  const noteLabel = () => { const n = noteCount(b.id); return n ? `🔖 筆記（${n}）` : "🔖 筆記"; };
  const noteBtn = h("button", { class: "btn ghost", title: "看這本書的筆記", onclick: () => openNotebook(b, {
    onJump: (where) => { closeDetail(); openReader(b, { mode: "book", jump: where }); },
    onClose: () => (noteBtn.textContent = noteLabel()),
  }) }, noteLabel());
  const dlLabel = "⬇ 下載" + (b.format && b.format !== "AUDIO" ? " " + b.format : "");
  const dlBtn = !b.file ? null : !api.canDownload()
    ? h("button", { class: "btn ghost", title: "下載書檔只開放給用 Google 帳號登入的家人", onclick: () => api.signIn() }, "🔒 登入後可下載")
    : h("button", { class: "btn ghost", title: "把書檔存到這台裝置", onclick: async () => {
    if (dlBtn.disabled) return;
    dlBtn.disabled = true; sfx.pop(); dlBtn.textContent = "下載中…";
    try {
      await api.download(b.file, (p) => (dlBtn.textContent = "下載中 " + Math.round(p * 100) + "%"));
      dlBtn.textContent = "✓ 已下載";
    } catch (e) { dlBtn.textContent = "下載失敗"; dlBtn.title = e.message; }
    setTimeout(() => { dlBtn.textContent = dlLabel; dlBtn.disabled = false; }, 2500);
  } }, dlLabel);

  const coverBox = coverEl(b, api.coverUrl(b));
  const page = h("div", { class: "detail-page right" },
    h("div", { class: "detail-label", style: `--c:${c.color}` }, `${c.icon} ${c.name}${b.sub ? " · " + b.sub : ""}`),
    h("h2", { class: "detail-tagline" }, b.tagline),
    h("h3", { class: "detail-title" }, `《${b.title}》`),
    b.author ? h("div", { class: "detail-author" }, "作者：" + b.author) : null,
    h("p", { class: "detail-desc" }, b.desc),
    (b.quotes || []).length ? h("section", { class: "quotes", "aria-label": "本書金句" },
      h("h4", { class: "quotes-title" }, "✎ 本書金句"),
      ...b.quotes.map((q) => { // 「句子｜章節」，章節可以沒有
        const i = q.lastIndexOf("｜");
        return h("blockquote", {}, i < 0 ? q : q.slice(0, i), i < 0 ? null : h("cite", {}, q.slice(i + 1)));
      })) : null,
    h("div", { class: "detail-meta" },
      h("span", { class: "tag" }, b.format === "AUDIO" ? "說書音檔" : b.format),
      b.series ? h("span", { class: "tag" }, `${b.series} 第 ${b.vol} 集`) : null,
      ...(b.tags || []).map((t) => tagLink(t))),
    h("div", { class: "detail-actions" }, favBtn, readBtn, b.format === "AUDIO" ? null : noteBtn,
      h("button", { class: "btn ghost", title: "看這本書跟哪些書有關", onclick: () => toGraph(b.id) }, webIcon(), " 關係圖譜"), dlBtn),
    when.el,
    vols.length > 1 ? h("div", { class: "vols" },
      h("div", { class: "vols-title" }, `${b.series}・共 ${vols.length} 集`),
      h("div", { class: "vols-row" }, vols.map((x) => h("button", {
        class: "vol" + (x.id === b.id ? " on" : ""), title: x.title,
        onclick: () => openDetail(x.id, null),
      }, coverEl(x, api.coverUrl(x)), h("span", {}, x.vol))))) : null, relatedBox(b));

  const book = h("div", { class: "detail-book" },
    h("div", { class: "detail-page left" }, h("div", { class: "detail-stand" }, h("div", { class: "detail-cover" }, coverBox), // 右邊再長，封面和「開始閱讀」都停在眼前
      canRead ? h("button", { class: "btn primary", onclick: () => { closeDetail(); openReader(b, { mode: "book" }); } }, "📖 " + readLabel) : null,
      b.audio ? h("button", { class: "btn primary alt", onclick: () => { closeDetail(); openReader(b, { mode: "audio" }); } }, "🎧 聆聽小羊說書") : null,
      h("div", { class: "seal" }, "小羊藏書", h("span", {}, `第 ${+b.id.slice(1)} 號`)))), page,
    h("button", { class: "detail-close", "aria-label": "關閉", onclick: () => closeDetail() }, "✕"));
  const modal = h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": b.title,
    onclick: (e) => { if (e.target === modal) closeDetail(); } }, book);
  $("#modal-root").append(modal);
  document.body.classList.add("noscroll");
  detailOpen = { modal, fromEl };
  history.replaceState(history.state, "", hashPath() + "?b=" + b.id);

  if (reduceMotion) return;
  modal.animate([{ backgroundColor: "rgba(60,45,30,0)" }, { backgroundColor: "rgba(60,45,30,.45)" }], { duration: 350, fill: "both" });
  // FLIP：封面從書架的位置飛到詳細頁
  const to = coverBox.getBoundingClientRect();
  if (fromEl) {
    const from = fromEl.getBoundingClientRect();
    const dx = from.left - to.left, dy = from.top - to.top, sx = from.width / to.width, sy = from.height / to.height;
    coverBox.animate([
      { transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})`, transformOrigin: "top left" },
      { transform: "translate(0,0) scale(1)", transformOrigin: "top left" }],
      { duration: 520, easing: "cubic-bezier(.2,.8,.2,1)" });
  } else coverBox.animate([{ transform: "translateY(30px) rotate(-3deg)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 450, easing: "ease-out" });
  // 右頁像書頁一樣翻開
  page.animate([{ transform: "perspective(1400px) rotateY(-100deg)", opacity: 0.2 }, { transform: "perspective(1400px) rotateY(0)", opacity: 1 }],
    { duration: 650, delay: 260, easing: "cubic-bezier(.3,.7,.2,1)", fill: "backwards" });
  setTimeout(() => sfx.open(), 280);
}

function closeDetail(instant) {
  if (!detailOpen) return;
  const { modal } = detailOpen; detailOpen = null;
  document.body.classList.remove("noscroll");
  history.replaceState(history.state, "", hashPath());
  if (stale && instant !== true) route(true); // 介紹頁開著的時候資料變了：現在才重畫後面的書架
  if (instant || reduceMotion) { modal.remove(); return; }
  sfx.close();
  const a = modal.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: "forwards" });
  modal.querySelector(".detail-book").animate([{ transform: "none" }, { transform: "translateY(20px) scale(.97)" }], { duration: 220, fill: "forwards" });
  a.onfinish = () => modal.remove();
}

// ── 路由
let stale = false; // 畫面上的東西舊了，等介紹頁、閱讀器關掉再重畫
const rows = () => [...document.querySelectorAll("#view .shelf-books, #view .rel-row")];
function route(keepScroll) {
  const y = window.scrollY, xs = keepScroll === true ? rows().map((e) => e.scrollLeft) : []; stale = false; shownAs = userKey();
  const [path, query] = location.hash.slice(1).split("?");
  const parts = (path || "/").split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "c" && parts[1]) renderCategory(parts[1]);
  else if (parts[0] === "s" && parts[1]) renderSearch(parts[1]);
  else if (parts[0] === "me") renderMe();
  else if (parts[0] === "all") renderAll(new URLSearchParams(query || "").get("sort"));
  else if (parts[0] === "g") { const q = new URLSearchParams(keepScroll === true ? "" : query || ""); renderGraph(q.get("f"), q.get("play"), keepScroll === true); }
  else if (parts[0] === "t" && parts[1]) renderTag(parts[1]);
  else renderHome();
  if (keepScroll === true) {
    window.scrollTo({ top: y, behavior: "instant" });
    const now = rows(); if (now.length === xs.length) now.forEach((e, k) => { if (xs[k]) e.scrollTo({ left: xs[k], behavior: "instant" }); }); // 每一排左右捲到哪裡也留著
  }
  else if (!/(^|&)b=/.test(query || "")) window.scrollTo({ top: 0, behavior: "instant" });
  const bid = new URLSearchParams(query || "").get("b");
  if (bid && BY_ID[bid] && !detailOpen) openDetail(bid, null);
}

function syncCatFade() {
  const c = cats.firstElementChild; if (!c) return;
  const max = c.scrollWidth - c.clientWidth;
  c.classList.toggle("fade-l", max > 2 && c.scrollLeft > 2);
  c.classList.toggle("fade-r", max > 2 && c.scrollLeft < max - 2);
}

function setupTools() {
  window.addEventListener("resize", syncCatFade);
  $("#btn-door").onclick = goOutside;
  const soundBtn = $("#btn-sound");
  const syncSound = () => soundBtn.classList.toggle("muted", isMuted());
  syncSound();
  soundBtn.onclick = () => { unlockAudio(); setMuted(!isMuted()); syncSound(); if (!isMuted()) sfx.pop(); };

  const menu = $("#ambient-menu"), ambBtn = $("#btn-ambient");
  const mlist = $("#music-list");
  const syncAmb = () => {
    const cur = ambientName();
    ambBtn.classList.toggle("active", cur !== "off");
    const np = nowPlaying();
    ambBtn.title = np ? "正在播放：" + np.name : "環境音";
    menu.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.amb === cur || (b.dataset.amb === "music" && cur.startsWith("music:"))));
  };
  // 純音樂清單：點「純音樂」展開，再點一首就開始播
  const fillMusic = () => {
    const list = musicTracks();
    mlist.replaceChildren(...(list.length ? list.map((m) => h("button", { "data-amb": "music:" + m.id }, "♪ " + m.name))
      : [h("p", { class: "music-empty" }, "還沒有上架的音樂")]));
  };
  ambBtn.onclick = (e) => { e.stopPropagation(); unlockAudio(); menu.hidden = !menu.hidden; sfx.pop(); if (!menu.hidden) { mlist.hidden = !ambientName().startsWith("music:"); fillMusic(); } syncAmb(); };
  menu.onclick = (e) => {
    e.stopPropagation();
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.amb === "music") { fillMusic(); mlist.hidden = !mlist.hidden; menu.classList.toggle("open", !mlist.hidden); sfx.pop(); syncAmb(); return; }
    setAmbient(b.dataset.amb); menu.hidden = true; syncAmb();
    const np = nowPlaying();
    if (np) toast("🎹 正在播放：" + np.name);
    if (b.dataset.amb !== "off" && isMuted()) toast("音效目前是關閉的，按右上角喇叭打開就聽得到");
  };
  document.addEventListener("click", () => (menu.hidden = true));

  $("#btn-random").onclick = () => {
    unlockAudio(); sfx.dice();
    const pool = BOOKS.filter((b) => !b.series || b.vol === 1);
    const b = pool[Math.floor(Math.random() * pool.length)];
    const el = document.querySelector(`.book[data-id="${b.id}"] .cover`);
    setTimeout(() => openDetail(b.id, el && el.getBoundingClientRect().top < innerHeight && el.getBoundingClientRect().bottom > 0 ? el : null), 350);
  };

  const search = $("#search");
  let t;
  search.addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(() => { const q = search.value.trim(); location.hash = q ? "#/s/" + encodeURIComponent(q) : "#/"; }, 250);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && detailOpen) closeDetail();
    if (e.key === "/" && !e.target.closest("input, textarea, select") && !document.querySelector(".reader")) { e.preventDefault(); search.focus(); }
  });
  // 第一次互動時解鎖音訊並恢復環境音
  const first = () => {
    interacted = true;
    unlockAudio();
    const amb = api.prefs.get("ambient", "off");
    if (amb !== "off") { setAmbient(amb); syncAmb(); }
    document.removeEventListener("click", first, true);
  };
  document.addEventListener("click", first, true); // 手機只有 click 才算數，pointerdown 解不了鎖
}

let interacted = false;
// 閱讀器、介紹頁、筆記開著時先不打擾，關掉再重畫
const busyNow = () => document.querySelector(".reader, .modal, .nb-modal");
const redraw = () => { if (busyNow()) stale = true; else route(true); };

/** 書目擺上書架。第一次才開始聽換頁、關書這些事 */
let begun = false;
async function putBooks(list) {
  BOOKS = list; BY_ID = Object.fromEntries(list.map((b) => [b.id, b])); SUBMAP = await api.listSubs().catch(() => ({}));
  loadMusic().then(() => { // 上次選的是純音樂、而且已經點過畫面：清單到了就接著播
    const amb = api.prefs.get("ambient", "off");
    if (amb.startsWith("music:") && interacted && !nowPlaying()) setAmbient(amb);
  });
  if (begun) return redraw();
  route(); begun = true;
  window.addEventListener("hashchange", (e) => {
    if (/#\/g\?b=/.test(e.oldURL) && hashPath() === "#/g") return; // 圖譜上的介紹頁用返回鍵關掉：後面的圖還在，不用重畫
    route();
  });
  window.addEventListener("reader-closed", ({ detail: { id, moved } }) => { route(true); if (moved && BY_ID[id]) askDone(BY_ID[id], () => { sfx.pencil(); cheer(); route(true); }); });
  window.addEventListener("shelf-changed", () => { if (detailOpen && hashPath() !== "#/g") stale = true; }); // 圖譜自己會更新
  api.sync.onChange(redraw); // 別台裝置的筆記、進度、讀過／收藏同步過來了
}

// 第一次打開，還沒有書目：先放空的書架，讓人知道正在準備
function waiting() {
  const ghosts = () => onPlank(Array.from({ length: 10 }, (_, i) => h("div", { class: "book", style: `--tilt:${((i * 5) % 7 - 3) * .5}deg` }, h("div", { class: "cover is-loading" }))));
  const home = hashPath() === "#/";
  if (home) renderChips("home");
  $("#view").replaceChildren(...(home ? [heroScene(`${hello()}，請進請進！`, "先隨意逛逛，書馬上就擺好。"), cats] : []),
    h("div", { class: "wait", role: "status" }, "🐑 小羊正在把書擺上書架，第一次打開會久一點…"), h("div", { class: "wait-shelves", "aria-hidden": "true" }, ghosts(), ghosts()));
}

/** 拿最新的書目；有新書就說一聲 */
let listAt = 0;
async function refresh() {
  const was = begun && new Set(BOOKS.map((b) => b.id)), list = await api.listBooks();
  listAt = Date.now();
  if (list !== BOOKS || !begun) await putBooks(list); else checkUser();
  const more = was ? list.filter((b) => !was.has(b.id)) : [];
  if (more.length && !busyNow()) toast(more.length > 1 ? `🆕 書櫃多了 ${more.length} 本新書，像是《${more[more.length - 1].title}》` : `🆕 新書上架：《${more[0].title}》`, 5000);
}
// 畫面是用誰的身分畫的；登入後換了人就重畫
let shownAs = "";
const userKey = () => (api.user() || {}).email || "";
const checkUser = () => { if (begun && shownAs !== userKey()) redraw(); };

async function init() {
  setGateScene(storefront); // 要登入時，先站在店門口
  setupTools();
  // 先擺出上次的書目，不用等；新的在背景拿，有變動再換上去
  try { const last = api.lastBooks(); if (last) await putBooks(last); } catch (e) { console.warn("上次的書目不能用", e); begun = false; }
  if (!begun) waiting();
  try {
    await api.ready(true); checkUser();
    api.sync.start(); // 登入的人：同步筆記、進度、讀過／收藏
    await refresh();
  } catch (e) {
    console.warn(e);
    if (begun) toast("現在連不到書櫃，先看上次的書目", 5000);
    else $("#view").replaceChildren(h("p", { class: "empty" }, "書目載入失敗：" + e.message + " ", h("button", { class: "btn small", onclick: () => location.reload() }, "再試一次")));
  }
  // 放了一陣子再回來：順便看看有沒有新書
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - listAt > 10 * 60e3 && api.online()) { listAt = Date.now(); refresh().catch(() => {}); }
  });
}
init();
