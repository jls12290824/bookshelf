// 關係圖譜：把書、標籤、作者畫成一張可以拖、可以放大的網，點一下就看到它連到哪裡
// 拉遠是一點一點的書（顏色是分類），拉近就變成封面。「下一本讀什麼」「帶我逛逛」這些玩法在 graph-play.js
import { api } from "./data.js?v=e52f612312";
import { CATEGORIES, catOf } from "./config.js?v=e52f612312";
import { coverEl } from "./covers.js?v=e52f612312";
import { sfx } from "./sound.js?v=e52f612312";
import { h, isTouch } from "./reader-kit.js?v=e52f612312";
import { graphOf, makeLayout, related, nextVol, hubFont, hubWidth, catFont, catLabel } from "./graph-data.js?v=e52f612312";
import { slip, whyEls } from "./graph-ui.js?v=e52f612312";
import { PLAY, findings } from "./graph-play.js?v=e52f612312";

const INK = "#3f3328", PAPER = "#fcf8f0", RUST = "#c0623f";
const HAND = '"Iansui", "LXGW WenKai TC", "Kaiti TC", serif', BODY = '"LXGW WenKai TC", "Noto Serif TC", "PingFang TC", serif';
const CHIP = { tag: "#fbe3b4", author: "#dce6e2" };
const still = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => 1 - (1 - t) ** 3;

// 分類色是給大色塊用的，畫成小點要濃一點才分得出來
const deep = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2, s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const hue = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return `hsl(${hue * 60} ${Math.min(76, s * 128)}% ${l * 84}%)`;
};

// 縮小的封面：看得到才載入，一次最多抓 6 張
const thumbs = new Map(), waiting = [], missed = {};
let loading = 0, onThumb = () => {};
function thumbOf(b) {
  if (!thumbs.has(b.id)) { thumbs.set(b.id, null); waiting.push(b); nextThumb(); }
  return thumbs.get(b.id);
}
function nextThumb() {
  while (loading < 6 && waiting.length) {
    const b = waiting.pop(), url = api.coverUrl(b); // 後面加進來的是現在正在看的，先抓
    if (!url) continue;
    loading++;
    Promise.resolve(typeof url === "function" ? url() : url).then((src) => new Promise((ok, no) => {
      const img = new Image(); img.onload = () => ok(img); img.onerror = no; img.src = src || "data:,";
    })).then((img) => {
      const c = document.createElement("canvas"), W = c.width = 144, H = c.height = 216, s = Math.max(W / img.width, H / img.height);
      c.getContext("2d").drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
      thumbs.set(b.id, c); onThumb();
    }).catch(() => { if ((missed[b.id] = (missed[b.id] || 0) + 1) < 4) setTimeout(() => { thumbs.delete(b.id); onThumb(); }, 4000); }) // 網路一時不順：過幾秒再試，最多三次
      .finally(() => { loading--; nextThumb(); });
  }
}

let kept = null; // 去看介紹、讀一本書再回來，圖還停在原本的地方

/** shows：閱讀狀態的篩選（跟「全部書籍」同一套）；shelf：讀過、收藏、正在讀；focus：直接找到這本；start：直接開始哪種玩法
 *  again：讀完一本書回來，不是重新進來；open(書號)：打開介紹頁；read(線)：打開書，翻到提到另一本書的那一段 */
export function openGraph(root, { books, shows, shelf, focus, start, again, open, read }) {
  const g = graphOf(books), { nodes, edges } = g, N = nodes.length;
  const roomFor = (top) => Math.max(Math.min(420, innerHeight - 56), innerHeight - top - 56); // 圖有多高：下面露出一點「書櫃小發現」；手機橫放時旁邊要留一點，頁面才捲得動
  if (!kept || kept.g !== g) kept = { g, pos: null, wide: 1, cam: null, own: false, sel: null, cat: "", show: "all", mode: null, full: false, shapes: new Map() }; // own：鏡頭被移動過，視窗變大小時就不要再自動看全圖
  const st = kept, size = { w: 0, h: 0, dpr: 1 }, SX = new Float64Array(N), SY = new Float64Array(N);
  const ox = new Float64Array(N), oy = new Float64Array(N), tx = new Float64Array(N), ty = new Float64Array(N); // 變成封面的書離原位多遠（現在、目標）
  const tone = new Float32Array(N).fill(1), shown = new Float32Array(N), lit = new Uint8Array(N).fill(1), glow = new Float32Array(edges.length), hot = new Uint8Array(edges.length);
  const colors = Object.fromEntries(CATEGORIES.map((c) => [c.name, deep(c.color)])), colorOf = (n) => colors[n.cat] || "#8a6f55";
  const radius = (n) => (n.kind === "book" ? 5 : 3.4) + 1.1 * Math.sqrt(n.links.length);
  const isles = CATEGORIES.map((c) => ({ color: c.color, name: c.name, books: nodes.filter((n) => n.kind === "book" && n.cat === c.name).map((n) => n.i) })).filter((c) => c.books.length);
  const lean = nodes.map((n) => ((n.key.length * 37 + n.i * 61) % 100 / 100 - .5) * .09); // 封面微微歪一點，像貼在牆上的照片
  let pos = st.pos, raf = 0, fly = null, heat = 0, grow = 1, born = 0, hover = null, peek = null, peekT = 0, on = [], chips = [], names = [], roomK = 1;
  const playing = () => (st.mode ? PLAY[st.mode.key] : null), walking = () => st.sel == null && !!st.mode && st.mode.key === "walk"; // 逛逛時小羊站在書上面，上面要多留位子

  // ── 畫面上的東西
  const canvas = h("canvas", { class: "gr-canvas", tabindex: "0", role: "img",
    "aria-label": `關係圖譜：${books.length} 本書，用標籤、作者和「書裡提到」連在一起。想用鍵盤找書，可以用上面的搜尋框。` });
  const ctx = canvas.getContext("2d");
  const tip = h("div", { class: "gr-tip", hidden: true }), panel = h("aside", { class: "gr-panel", hidden: true, "aria-label": "圖譜的說明" });
  const hint = h("p", { class: "gr-hint" }, isTouch() ? "點一下看它連到哪裡，兩指放大會變成封面" : "點一下看它連到哪裡，滾輪放大會變成封面");
  const legend = h("div", { class: "gr-legend" }, hint, h("p", {},
    h("span", {}, h("i", { class: "gr-k book" }), "書", h("em", {}, "（顏色是分類）")), h("span", {}, h("i", { class: "gr-k tag" }), "標籤"),
    h("span", {}, h("i", { class: "gr-k author" }), "作者"), h("span", {}, h("i", { class: "gr-k say" }), "書裡提到"), h("span", {}, h("i", { class: "gr-k done" }), "讀過")));
  const fullBtn = h("button", { title: "放大到整個畫面", "aria-label": "放大到整個畫面", "aria-pressed": "false", onclick: () => fill(!st.full),
    html: '<svg viewBox="0 0 20 20" aria-hidden="true"><path class="out" d="M3 7.5V3h4.5M12.5 3H17v4.5M17 12.5V17h-4.5M7.5 17H3v-4.5"/><path class="in" d="M7.5 3v4.5H3M17 7.5h-4.5V3M12.5 17v-4.5H17M3 12.5h4.5V17"/></svg>' });
  const zoom = h("div", { class: "gr-zoom" }, fullBtn,
    h("button", { title: "回到全圖", "aria-label": "回到全圖", onclick: () => { if (st.mode) play(null); else { if (st.sel != null) select(null); whole(); } } }, "全圖"),
    h("button", { class: "step", title: "放大", "aria-label": "放大", onclick: () => zoomBy(1.5) }, "＋"),
    h("button", { class: "step", title: "縮小", "aria-label": "縮小", onclick: () => zoomBy(1 / 1.5) }, "－"));
  const bar = h("div", { class: "gr-play", role: "group", "aria-label": "玩法" }, Object.entries(PLAY).map(([key, p]) =>
    h("button", { "data-key": key, "aria-pressed": "false", title: p.name, onclick: () => play(st.mode && st.mode.key === key ? null : key) }, h("span", { class: "gr-ic" }, p.icon), h("span", { class: "gr-long" }, p.name), h("span", { class: "gr-short" }, p.short))));
  const grip = h("button", { class: "gr-grip", "aria-label": "說明收低或拉高", onclick: () => low(!panel.classList.contains("low")) }); // 手機：說明卡上面的把手，點一下或上下拖
  const low = (on) => { if (panel.classList.contains("low") !== on && (on || !roomy())) { panel.classList.toggle("low", on); aim(); } };
  let gripY = null; grip.addEventListener("pointerdown", (e) => { gripY = e.clientY; grip.setPointerCapture(e.pointerId); });
  grip.addEventListener("pointermove", (e) => { const d = gripY == null ? 0 : e.clientY - gripY; if (Math.abs(d) > 24) { gripY = null; grip.moved = true; low(d > 0); } });
  grip.addEventListener("click", (e) => { if (grip.moved) { grip.moved = false; e.stopImmediatePropagation(); } }, true);
  const cap = h("p", { class: "gr-cap", hidden: true, "aria-live": "off" });
  const none = h("p", { class: "gr-none", hidden: true }, "沒有符合的書，換個篩選看看");
  const stage = h("div", { class: "gr-stage" + (isTouch() ? " touch" : "") }, canvas, none, legend, cap, bar, zoom, tip, panel);

  // ── 上面那一排：找書、分類、閱讀狀態
  const hits = h("div", { class: "gr-hits", hidden: true }), real = nodes.filter((n) => n.kind !== "cat");
  const find = h("input", { type: "search", placeholder: root.clientWidth < 600 ? "在圖裡找" : "在圖裡找書、標籤、作者", "aria-label": "在圖裡找書、標籤、作者", autocomplete: "off",
    oninput: () => search(), onfocus: () => search(), onblur: () => setTimeout(() => (hits.hidden = true), 150),
    onkeydown: (e) => {
      if (e.key === "Enter" && !e.isComposing && hits.firstChild && !hits.hidden) hits.firstChild.click();
      if (e.key === "ArrowDown" && hits.firstChild) { e.preventDefault(); hits.firstChild.focus(); }
      if (e.key === "Escape") { find.value = ""; hits.hidden = true; }
    } });
  function search() {
    const q = find.value.trim().toLowerCase();
    const list = !q ? [] : real.map((n) => {
      const names = n.kind === "book" ? n.books.flatMap((b) => [b.title, b.author]).concat(n.label) : [n.label];
      const at = Math.min(...names.map((s) => { const i = (s || "").toLowerCase().indexOf(q); return i < 0 ? 99 : i; }));
      return { n, at, vol: n.kind === "book" && n.books.length > 1 && n.books.find((b) => b.title.toLowerCase().includes(q)) };
    }).filter((r) => r.at < 99).sort((a, z) => a.at - z.at || z.n.links.length - a.n.links.length).slice(0, 8);
    hits.replaceChildren(...list.map(({ n, vol }) => h("button", { onmousedown: (e) => e.preventDefault(),
      onkeydown: (e) => { const to = e.key === "ArrowDown" ? "nextSibling" : e.key === "ArrowUp" ? "previousSibling" : ""; if (to) { e.preventDefault(); (e.currentTarget[to] || find).focus(); } },
      onblur: (e) => { if (!hits.contains(e.relatedTarget) && e.relatedTarget !== find) hits.hidden = true; },
      onclick: () => { hits.hidden = true; find.value = ""; find.blur(); goto(n.i); } },
      h("i", { class: "gr-k " + n.kind, style: n.kind === "book" ? `--c:${colorOf(n)}` : null }), h("span", {}, vol ? vol.title : n.full),
      h("small", {}, n.kind === "book" ? n.book.author : `${n.links.length} 本`))));
    if (q && !list.length) hits.append(h("p", {}, "圖裡沒有這個名字"));
    hits.hidden = !q;
  }
  const picks = {};
  const pick = (key, label, opts) => {
    const el = picks[key] = h("select", { "aria-label": label, onchange: () => filter({ [key]: el.value }) }, opts.map(([value, text]) => h("option", { value }, text)));
    el.value = st[key];
    return el;
  };
  function filter(to) {
    if (st.mode) play(null, null, true);
    for (const [key, value] of Object.entries(to)) st[key] = picks[key].value = value;
    sfx.pencil(); if (st.sel != null && !fits(nodes[st.sel])) st.sel = null;
    relight(); fillPanel(); makeRoom(st.cam.k);
    if (st.sel != null) return;
    const ids = litIds();
    if (filtering() && ids.length) { st.own = true; flyTo(fit(ids, 1.75)); } else whole();
  }
  root.append(h("div", { class: "gr-tools" }, h("div", { class: "gr-find" }, find, hits),
    pick("cat", "分類", [["", "全部分類"], ...CATEGORIES.map((c) => [c.name, c.name])]),
    pick("show", "閱讀狀態", Object.entries(shows).map(([k, x]) => [k, k === "all" ? "全部的書" : x[0]]))), stage);

  // ── 哪些要亮：4 選到的、3 直接連到的、2 隔著一個標籤連到的、1 平常、0 淡掉
  const filtering = () => !!st.cat || st.show !== "all";
  const fits = (n) => (n.kind === "cat" ? nodes.some((m) => m.kind === "book" && m.cat === n.cat && fits(m)) : n.kind === "book" ? (!st.cat || n.cat === st.cat) && n.books.some((b) => shows[st.show][1](b)) : n.links.some((l) => fits(nodes[l.to])));
  function relight() {
    const sel = st.sel, p = sel == null ? playing() : null, only = sel ?? (p ? null : peek);
    on = nodes.map(fits); none.hidden = on.some(Boolean); lit.fill(0); hot.fill(0);
    if (p && p.light) { const to = p.light(view, st.mode); to.on.forEach((v, i) => (lit[i] = v)); to.lines.forEach((v, e) => (hot[e] = v)); return wake(); }
    if (only == null) lit.forEach((_, i) => (lit[i] = on[i] ? 1 : 0));
    else if (sel == null) { lit[peek] = 1; for (const l of nodes[peek].links) if (on[l.to]) lit[l.to] = 1; } // 滑鼠停在上面：先亮出直接連到的
    else {
      lit[sel] = 4;
      for (const l of nodes[sel].links) if (on[l.to]) lit[l.to] = 3;
      for (const l of nodes[sel].links) if (lit[l.to] && nodes[l.to].kind !== "book") for (const m of nodes[l.to].links) if (on[m.to] && !lit[m.to]) lit[m.to] = 2;
    }
    edges.forEach((e, i) => {
      if (only == null) hot[i] = filtering() && lit[e.a] && lit[e.b] ? 1 : 0;
      else if (e.a === only || e.b === only) hot[i] = lit[e.a] && lit[e.b] ? 2 : 0;
      else if (sel != null) hot[i] = (lit[e.a] === 3 && nodes[e.a].kind !== "book" && lit[e.b]) || (lit[e.b] === 3 && nodes[e.b].kind !== "book" && lit[e.a]) ? 1 : 0;
    });
    wake();
  }
  const litIds = () => nodes.map((n) => n.i).filter((i) => lit[i]);

  // ── 鏡頭
  const inset = () => (panel.hidden ? { r: 0, b: 0 } : panel.offsetWidth > size.w * .7 ? { r: 0, b: panel.offsetHeight } : { r: panel.offsetWidth + 14, b: 0 });
  function fit(ids, most = 1.5) {
    const xs = ids.map((i) => pos.x[i] + tx[i]), ys = ids.map((i) => pos.y[i] + ty[i]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    // 有封面和書名時，四邊要多留一點，左邊還要避開按鈕
    const near = st.sel != null || (playing() && playing().light), { r, b: under } = inset(), px = near ? 50 : size.w < 600 ? 20 : 40, py = size.w < 600 ? 18 : 28;
    const l = near ? 42 : 0, t = bar.offsetHeight + (near ? 50 - py : 0) + (walking() ? 36 : 0), b = (under || legend.offsetHeight) + (near ? 74 - py : 0); // 上面半張封面加號碼，下面半張封面加兩行書名
    const k = clamp(Math.min((size.w - l - r - px * 2) / (x1 - x0 + 1), (size.h - b - t - py * 2) / (y1 - y0 + 1)), .2, most);
    return { x: (x0 + x1) / 2 + (r - l) / 2 / k, y: (y0 + y1) / 2 + (b - t) / 2 / k, k };
  }
  const fitAll = () => fit(nodes.map((n) => n.i)), whole = () => { st.own = false; flyTo(fitAll()); };
  const minK = () => fitAll().k * .8;
  /** 自己移動、縮放時不要跑到完全看不到圖的地方 */
  const tame = (c) => { const mx = size.w * .4 / c.k, my = size.h * .4 / c.k; return { k: c.k, x: clamp(c.x, Math.min(...pos.x) - mx, Math.max(...pos.x) + mx), y: clamp(c.y, Math.min(...pos.y) - my, Math.max(...pos.y) + my) }; };
  function flyTo(to, ms = 650) {
    if (still.matches || !st.cam) { st.cam = to; fly = null; return wake(); }
    fly = { from: { ...st.cam }, to, t0: performance.now(), ms }; wake();
  }
  function zoomBy(f, px = size.w / 2, py = size.h / 2, now) {
    const c = fly && !now ? fly.to : st.cam, k = clamp(c.k * f, minK(), 4.5), wx = c.x + (px - size.w / 2) / c.k, wy = c.y + (py - size.h / 2) / c.k;
    const to = tame({ k, x: wx - (px - size.w / 2) / k, y: wy - (py - size.h / 2) / k });
    if (now) { st.cam = to; fly = null; wake(); } else flyTo(to, 260);
    used();
  }
  const used = () => { hint.hidden = true; st.own = true; };
  /** 鏡頭移到現在該看的地方：選到的書和最有關的幾本、玩法要看的點，都沒有就看全圖。推開以後範圍會變大，縮放要多算一次 */
  function aim() {
    const n = st.sel != null && nodes[st.sel], p = playing(), most = n ? 1.9 : 1.7;
    const ids = n ? [n.i, ...n.links.map((l) => l.to), ...(n.kind === "book" ? related(g, n.i).slice(0, 6).map((r) => r.i) : [])] : p && p.ids ? p.ids(view, st.mode) : [];
    if (!ids.length) { makeRoom(st.cam.k); return whole(); }
    makeRoom(fit(ids, most).k); makeRoom(fit(ids, most).k); st.own = true; flyTo(fit(ids, most));
  }

  // ── 選一個點
  function select(i) {
    if (i === st.sel) return;
    st.sel = i; peek = null; clearTimeout(peekT); hideTip();
    if (i == null && st.mode) return show();
    relight(); fillPanel(); makeRoom(st.cam.k);
    if (i != null) { used(); sfx.pencil(); }
  }
  /** 亮著的書會變成封面、寫上書名，原本的位置太擠：從原位互相推開到不重疊（取消選取就回去） */
  function makeRoom(k) {
    tx.fill(0); ty.fill(0); roomK = k;
    const ids = litIds().filter((i) => nodes[i].kind !== "cat" && (nodes[i].kind !== "book" || lit[i] > 1));
    if (!ids.some((i) => lit[i] > 1)) return wake();
    const box = ids.map((i) => {
      const n = nodes[i]; if (n.kind !== "book") return { w: hubWidth(n) / 2 + 5, h: 14, low: 0 };
      const ch = coverH(i, k), t = lit[i] > 2 ? twoLines(n.label) : [], hat = lit[i] === 4 && walking() ? 15 : 0, low = t.length * 7.5 - hat;
      return { w: Math.max(ch / 3 + 6, ...t.map((s) => [...s].length * 6.4 + 4)), h: ch / 2 + t.length * 7.5 + hat + 5, low };
    });
    const x = ids.map((i) => pos.x[i] * k), y = ids.map((i, m) => pos.y[i] * k + box[m].low);
    for (let t = 0, hit = true; hit && t < 160; t++) {
      hit = false;
      for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) {
        const dx = x[b] - x[a], dy = y[b] - y[a], w = box[a].w + box[b].w - Math.abs(dx), hh = box[a].h + box[b].h - Math.abs(dy);
        if (w <= .5 || hh <= .5) continue;
        hit = true;
        const fa = lit[ids[a]] === 4 ? 0 : lit[ids[b]] === 4 ? 1 : .5, fb = 1 - fa; // 選到的那本不動
        if (w < hh) { const s = (dx < 0 ? -1 : 1) * w; x[a] -= s * fa; x[b] += s * fb; } else { const s = (dy < 0 ? -1 : 1) * hh; y[a] -= s * fa; y[b] += s * fb; }
      }
    }
    ids.forEach((i, m) => { tx[i] = x[m] / k - pos.x[i]; ty[i] = (y[m] - box[m].low) / k - pos.y[i]; });
    wake();
  }
  const look = () => stage.scrollIntoView({ block: "center", behavior: still.matches ? "auto" : "smooth" });
  /** 從搜尋、清單、介紹頁過來：鏡頭移過去，把它和最有關的幾本一起放進畫面 */
  function goto(i, scroll) {
    if (scroll) look();
    const p = playing(); if (p && p.pick && st.sel == null && p.pick(view, st.mode, i)) return;
    if (!fits(nodes[i])) { st.cat = picks.cat.value = ""; st.show = picks.show.value = "all"; }
    roomy(); st.sel = i; peek = null; hideTip(); relight(); fillPanel(); used(); sfx.pencil(); aim();
  }
  /** 直接在圖上點的：鏡頭不亂跑，只有被資訊卡蓋住時才讓開 */
  function reveal(i) {
    const { r, b } = inset(), c = st.cam, x = (pos.x[i] + tx[i] - c.x) * c.k + size.w / 2, y = (pos.y[i] + ty[i] - c.y) * c.k + size.h / 2, t = bar.offsetHeight + 46;
    const dx = Math.max(0, x - (size.w - r - 90)) - Math.max(0, 50 - x), dy = Math.max(0, y - (size.h - b - 60)) - Math.max(0, t - y);
    if (dx || dy) flyTo({ k: c.k, x: c.x + dx / c.k, y: c.y + dy / c.k }, 380);
  }

  // ── 玩法
  function play(key, opt, quiet) {
    const from = st.sel != null && nodes[st.sel].kind === "book" ? st.sel : null;
    view.grown = Infinity; cap.hidden = true; st.sel = null; peek = null; st.mode = null; hideTip();
    if (key) roomy();
    if (key) { st.cat = picks.cat.value = ""; st.show = picks.show.value = "all"; st.mode = { key, ...PLAY[key].start(view, opt ?? from) }; used(); }
    mark(); if (quiet) return;
    sfx.pencil(); show();
  }
  const mark = () => bar.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", !!st.mode && b.dataset.key === st.mode.key));
  /** 重新點亮、重寫資訊卡，鏡頭移到這種玩法要看的地方 */
  function show() {
    relight(); fillPanel(); aim();
  }
  const at = (i) => ({ x: SX[i], y: SY[i] }), mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const bend = (a, b) => ({ x: (a.x + b.x) / 2 + (b.y - a.y) * .13, y: (a.y + b.y) / 2 - (b.x - a.x) * .13 }); // 「書裡提到」的線彎一點，才不會跟標籤的線混在一起
  const view = {
    g, nodes, shelf, size, open, read, goto, play, show, look, wake, grown: Infinity, row: rowOf, head: headOf,
    mode: () => st.mode, leave: () => play(null), still: () => still.matches,
    only(cat, show) { look(); filter({ cat, show }); },
    caption(...text) { cap.hidden = false; cap.replaceChildren(...text.map((t, i) => h(i ? "span" : "b", {}, t))); },
    spot: (i) => ({ ...at(i), h: shown[i] > .5 ? coverH(i) : radius(nodes[i]) * 2 }),
    /** 沿著一步路走到幾成的地方 */
    along(s, p) {
      const a = at(s.from), b = at(s.to);
      if (s.hub != null) { const c = at(s.hub), d1 = Math.hypot(c.x - a.x, c.y - a.y), d2 = Math.hypot(b.x - c.x, b.y - c.y), t = p * (d1 + d2); return t < d1 ? mix(a, c, t / d1) : mix(c, b, (t - d1) / (d2 || 1)); }
      const back = s.say.a !== s.from, [u, v] = back ? [b, a] : [a, b], t = back ? 1 - p : p, m = bend(u, v);
      return mix(mix(u, m, t), mix(m, v, t), t);
    },
  };

  // ── 資訊卡
  function rowOf(j, why, { no, go = () => goto(j) } = {}) {
    const n = nodes[j];
    return h("div", { class: "gr-row", onclick: (e) => { if (!e.target.closest("button")) go(); } }, no ? h("i", { class: "gr-no" }, no) : null, coverEl(n.book, api.coverUrl(n.book)),
      h("div", {}, h("button", { class: "gr-go", onclick: go }, n.full), why));
  }
  function headOf(n, extra) {
    const b = nextVol(n, shelf.read), c = catOf(b.category), fav = () => n.books.some(shelf.fav), word = () => (fav() ? "❤️ 已收藏" : "🤍 收藏");
    const heart = h("button", { class: "btn small", onclick: () => { if (fav()) n.books.filter(shelf.fav).forEach((x) => shelf.setFav(x, false)); else shelf.setFav(b, true); heart.textContent = word(); sfx.pop(); } }, word());
    return h("div", { class: "gr-head" }, h("div", { class: "gr-book" }, coverEl(b, api.coverUrl(b)), h("div", {}, h("h3", {}, n.full), h("p", { class: "gr-sub" }, b.author || ""),
      h("p", { class: "gr-sub" }, `${c.icon} ${c.name}${n.books.length > 1 ? `・全 ${n.books.length} 集` : ""}`),
      h("div", { class: "gr-btns" }, h("button", { class: "btn small primary", onclick: () => open(b.id) }, b === n.book ? "看介紹" : `看第 ${b.vol} 集`), heart))), extra || h("p", { class: "gr-line" }, b.tagline || ""));
  }
  const chipOf = (n) => h("button", { class: "gr-slip " + n.kind, onclick: () => goto(n.i) }, (n.kind === "author" ? "✎ " : "") + n.label, h("small", {}, n.links.length));
  function hubCard(n) {
    const list = n.links.map((l) => l.to).filter((j) => fits(nodes[j]));
    return [h("p", { class: "gr-sub" }, n.kind === "tag" ? "標籤" : "作者"), h("h3", {}, n.label), h("p", { class: "gr-sub" }, `連到 ${list.length} 本（套）書`),
      h("div", { class: "gr-rows" }, list.map((j) => rowOf(j, h("small", {}, nodes[j].book.author)))),
      h("a", { class: "btn small", href: (n.kind === "tag" ? "#/t/" : "#/s/") + encodeURIComponent(n.label) }, "在書架上看這些書")];
  }
  function bookCard(n) {
    const hubs = n.links.map((l) => nodes[l.to]).filter((t) => t.kind !== "book"), near = related(g, n.i).filter((r) => fits(nodes[r.i]));
    return [headOf(n), hubs.length ? h("div", { class: "gr-slips" }, hubs.map(chipOf)) : null,
      near.length ? h("h4", {}, `跟它有關的書（${near.length}）`) : h("p", { class: "gr-sub" }, `還沒有連到其他書。它的標籤（${(n.book.tags || []).join("、") || "無"}）目前只有這本在用。`),
      h("div", { class: "gr-rows" }, near.slice(0, 15).map((r) => rowOf(r.i, whyEls(r, { read })))),
      near.length ? h("div", { class: "gr-btns" }, h("button", { class: "btn small", onclick: () => play("walk") }, "🐑 從這本開始逛"), h("button", { class: "btn small", onclick: () => play("path") }, "🔗 連到另一本書")) : null];
  }
  function fillPanel() {
    const n = st.sel != null && nodes[st.sel], p = playing(), card = n ? (n.kind === "book" ? bookCard(n) : hubCard(n)) : p && p.panel ? p.panel(view, st.mode) : null;
    panel.hidden = !card; if (!card) return panel.replaceChildren();
    const close = h("button", { class: "gr-close", "aria-label": "關閉", onclick: () => (n ? select(null) : play(null)) }, "✕");
    panel.replaceChildren(...[grip, close, n && p && p.panel ? h("button", { class: "gr-back", onclick: () => select(null) }, `‹ 回到「${p.name}」`) : null, ...card].filter(Boolean));
    panel.scrollTop = 0;
  }

  // ── 畫圖
  const pill = (x, y, w, hh, r) => { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + hh, r); ctx.arcTo(x + w, y + hh, x, y + hh, r); ctx.arcTo(x, y + hh, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); };
  const halo = (t, x, y) => { ctx.strokeStyle = PAPER; ctx.lineWidth = 4; ctx.lineJoin = "round"; ctx.strokeText(t, x, y); ctx.fillStyle = INK; ctx.fillText(t, x, y); };
  /** 拉近就從點變成封面；跟選到的有關的書，不管多遠都用封面，沒關係的退回小點，才不會搶眼（shown 是變到幾成，慢慢換才不會閃） */
  const asCover = (i) => nodes[i].kind === "book" && (lit[i] >= 2 || (st.cam.k >= 1.3 && (lit[i] === 1 || (peek != null && st.sel == null && !st.mode))));
  function coverH(i, k = st.cam.k) { return lit[i] === 4 ? Math.max(56, 40 * k) : Math.max(lit[i] === 3 ? (size.w < 600 ? 38 : 46) : lit[i] === 2 ? 32 : 0, 36 * k); } // 越要緊的封面越大
  function twoLines(t, max = 7) { const c = [...t]; return c.length <= max ? [t] : [c.slice(0, max).join(""), c.length > max * 2 ? c.slice(max, max * 2 - 1).join("") + "…" : c.slice(max).join("")]; }

  function draw(t) {
    const { w, h: H, dpr } = size, { x: cx, y: cy, k } = st.cam, fade = still.matches ? 1 : clamp(grow * 1.6 - .6, 0, 1), p = st.sel == null ? playing() : null, focused = st.sel != null || !!(p && p.light);
    const vis = (i) => (view.grown === Infinity ? 1 : clamp((view.grown - nodes[i].born) / 2, 0, 1)); // 看書櫃長大：還沒上架的先不畫
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, H);
    for (let i = 0; i < N; i++) { SX[i] = ((pos.x[i] + ox[i]) * grow - cx) * k + w / 2; SY[i] = ((pos.y[i] + oy[i]) * grow - cy) * k + H / 2; }
    ctx.textAlign = "center"; ctx.textBaseline = "middle";

    // 每一類書是一座水彩小島：外圈淡、裡面濃，疊到的地方不會變深
    for (const c of isles) {
      const strong = (focused ? .3 : 1) * (st.cat && st.cat !== c.name ? .25 : 1); ctx.fillStyle = c.color;
      for (const [r, a] of [[50, .07], [39, .08], [29, .09]]) {
        ctx.beginPath(); ctx.globalAlpha = a * strong * fade;
        for (const i of c.books) { const v = vis(i), rr = r * k * v; if (v) { ctx.moveTo(SX[i] + rr, SY[i]); ctx.arc(SX[i], SY[i], rr, 0, 7); } }
        ctx.fill();
      }
    }

    // 線：平常淡淡的，跟選到的有關才變深；「書裡提到」用紅線加箭頭
    edges.forEach((e, i) => {
      const x1 = SX[e.a], y1 = SY[e.a], x2 = SX[e.b], y2 = SY[e.b], say = e.kind === "mention", v = Math.min(vis(e.a), vis(e.b));
      if (!v || (x1 < 0 && x2 < 0) || (x1 > w && x2 > w) || (y1 < 0 && y2 < 0) || (y1 > H && y2 > H)) return;
      ctx.globalAlpha = (glow[i] > 0 ? (say ? .3 : .14) + glow[i] * .33 : (say ? .3 : .14) * Math.max(.18, Math.min(tone[e.a], tone[e.b]))) * fade * v;
      ctx.strokeStyle = say ? RUST : INK; ctx.lineWidth = say ? 1.3 + glow[i] * .5 : 1 + glow[i] * .4;
      ctx.beginPath(); ctx.moveTo(x1, y1);
      if (!say) ctx.lineTo(x2, y2);
      else {
        const m = bend(at(e.a), at(e.b)); ctx.quadraticCurveTo(m.x, m.y, x2, y2); ctx.stroke();
        const d = Math.hypot(x2 - m.x, y2 - m.y) || 1, ux = (x2 - m.x) / d, uy = (y2 - m.y) / d, ch = coverH(e.b), gap = shown[e.b] > .5 ? Math.min(ch / 2 / Math.max(.01, Math.abs(uy)), ch / 3 / Math.max(.01, Math.abs(ux))) + 3 : radius(nodes[e.b]) * Math.sqrt(k) + 3;
        const ax = x2 - ux * gap, ay = y2 - uy * gap, s = 5 + glow[i];
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax - ux * s - uy * s * .6, ay - uy * s + ux * s * .6); ctx.moveTo(ax, ay); ctx.lineTo(ax - ux * s + uy * s * .6, ay - uy * s - ux * s * .6);
      }
      ctx.stroke();
    });

    // 分類名稱：底下畫一筆那一類的顏色，兼當圖例。拉遠時用短名稱；平常寫在書的上面，選了東西就退到底下
    const nf = catFont(k); names = [];
    const writeNames = () => { ctx.font = `${nf}px ${HAND}`; for (const n of nodes) if (n.kind === "cat" && vis(n.i)) {
      const label = catLabel(n, k), x = SX[n.i], y = SY[n.i], half = label.length * nf / 2;
      ctx.globalAlpha = (focused ? .18 : .3 + .7 * tone[n.i]) * fade * vis(n.i);
      ctx.beginPath(); ctx.moveTo(x - half, y + nf * .72); ctx.quadraticCurveTo(x - half / 3, y + nf * .56, x, y + nf * .7); ctx.quadraticCurveTo(x + half / 2, y + nf * .84, x + half, y + nf * .66);
      ctx.strokeStyle = colorOf(n); ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.stroke(); ctx.lineCap = "butt";
      halo(label, x, y); names.push({ cat: n.cat, box: [x - half, y - nf * .7, x + half, y + nf * .9] });
    } };
    if (focused) writeNames();
    if (p && p.under) { ctx.globalAlpha = fade; p.under(view, st.mode, ctx, t); }

    // 書：先畫淡掉的，亮的疊在上面，選到的最上面
    const order = nodes.filter((n) => vis(n.i) && SX[n.i] > -80 && SX[n.i] < w + 80 && SY[n.i] > -110 && SY[n.i] < H + 110).sort((a, z) => lit[a.i] - lit[z.i] || a.links.length - z.links.length);
    const named = [];
    for (const n of order) {
      if (n.kind !== "book") continue;
      const i = n.i, x = SX[i], y = SY[i], cv = shown[i], col = colorOf(n), v = vis(i), r = radius(n) * Math.sqrt(k) * (v < 1 ? 1.9 - .9 * v : 1);
      const done = n.books.some(shelf.read);
      if (cv < 1) {
        if (done) { ctx.globalAlpha = tone[i] * fade * (1 - cv) * v * .75; ctx.beginPath(); ctx.arc(x, y, r + 7, 0, 7); ctx.fillStyle = "#ffd66e"; ctx.fill(); }
        ctx.globalAlpha = tone[i] * fade * (1 - cv) * v;
        ctx.beginPath(); ctx.arc(x, y, r + 2, 0, 7); ctx.fillStyle = PAPER; ctx.fill();
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = col; ctx.fill();
        if (n.books.length > 1) { ctx.beginPath(); ctx.arc(x, y, r + 2.6, 0, 7); ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.stroke(); } // 套書多一圈
      }
      if (cv > 0) {
        const ch = coverH(i), cw = ch / 1.5, left = -cw / 2, top = -ch / 2, img = thumbOf(n.book);
        ctx.save(); ctx.translate(x, y); if (lit[i] < 4 && i !== hover) ctx.rotate(lean[i]);
        ctx.globalAlpha = tone[i] * fade * cv;
        if (n.books.length > 1) for (const o of [6, 3]) { ctx.fillStyle = "#e7d6bb"; ctx.strokeStyle = "rgba(63,51,40,.45)"; ctx.lineWidth = 1; ctx.fillRect(left + o, top - o, cw, ch); ctx.strokeRect(left + o, top - o, cw, ch); }
        ctx.fillStyle = PAPER; ctx.fillRect(left - 1.5, top - 1.5, cw + 3, ch + 3);
        if (img) ctx.drawImage(img, left, top, cw, ch);
        else { ctx.fillStyle = col; ctx.globalAlpha *= .35; ctx.fillRect(left, top, cw, ch); ctx.globalAlpha = tone[i] * fade * cv; }
        ctx.fillStyle = col; ctx.fillRect(left, top + ch - 3, cw, 3); // 書底一條分類色
        ctx.strokeStyle = lit[i] === 4 || i === hover ? RUST : "rgba(63,51,40,.5)"; ctx.lineWidth = lit[i] === 4 ? 2.5 : 1; ctx.strokeRect(left, top, cw, ch);
        if (done) { // 讀過：右上角打勾
          const s = clamp(ch / 9, 5, 9), a = left + cw - 1, b = top + 1;
          ctx.beginPath(); ctx.arc(a, b, s, 0, 7); ctx.fillStyle = "#7f8f55"; ctx.fill(); ctx.strokeStyle = PAPER; ctx.lineWidth = 1.4; ctx.stroke();
          ctx.beginPath(); ctx.moveTo(a - s * .45, b); ctx.lineTo(a - s * .1, b + s * .38); ctx.lineTo(a + s * .5, b - s * .35); ctx.lineWidth = 1.7; ctx.lineCap = "round"; ctx.stroke(); ctx.lineCap = "butt";
        }
        ctx.restore();
        if (lit[i] && (k >= 1.7 || lit[i] >= 2)) named.push({ n, y: y + ch / 2 });
      } else if (i === hover) { ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, r + 3, 0, 7); ctx.strokeStyle = RUST; ctx.lineWidth = 2; ctx.stroke(); }
    }
    if (!focused) writeNames();

    // 標籤、作者：放得下就寫成小紙條，會擋到書或別的字就先縮成小圈；連得多的先放
    const taken = names.map((c) => c.box), free = (r) => !taken.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]);
    const peeking = st.sel == null && !p && peek != null; chips = [];
    const hubs = order.filter((n) => n.kind === "tag" || n.kind === "author").sort((a, z) => lit[z.i] - lit[a.i] || z.links.length - a.links.length);
    for (const n of order) if (n.kind === "book" && (lit[n.i] || (peeking && on[n.i]))) {
      const c = shown[n.i] > .5, a = c ? coverH(n.i) / 3 : radius(n) * Math.sqrt(k), b = c ? a * 1.5 : a; taken.push([SX[n.i] - a, SY[n.i] - b, SX[n.i] + a, SY[n.i] + b]);
    }
    for (const n of hubs) {
      const i = n.i, f = hubFont(n) * (k < .7 ? .92 : 1), cw = hubWidth(n) * (f / hubFont(n)), ch = f + 8, x = SX[i], y = SY[i], box = [x - cw / 2, y - ch / 2, x + cw / 2, y + ch / 2];
      ctx.globalAlpha = tone[i] * fade * vis(i);
      if (lit[i] >= 3 || ((lit[i] || (peeking && on[i])) && free([box[0] - 3, box[1] - 2, box[2] + 3, box[3] + 2]))) {
        taken.push(box); chips.push({ i, box });
        pill(box[0], box[1], cw, ch, 8); ctx.fillStyle = i === st.sel ? INK : CHIP[n.kind]; ctx.fill();
        ctx.strokeStyle = i === hover ? RUST : "rgba(63,51,40,.55)"; ctx.lineWidth = i === hover ? 2 : 1.1; ctx.stroke();
        ctx.font = `${f}px ${BODY}`; ctx.fillStyle = i === st.sel ? PAPER : INK; ctx.fillText((n.kind === "author" ? "✎ " : "") + n.label, x, y + .5);
      } else {
        const r = Math.max(2.6, radius(n) * Math.sqrt(k) * .8);
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = CHIP[n.kind]; ctx.fill(); ctx.strokeStyle = i === hover ? RUST : "rgba(63,51,40,.6)"; ctx.lineWidth = i === hover ? 2 : 1; ctx.stroke();
      }
    }

    // 書名寫在封面下面，撞到別的字就先不寫
    ctx.font = `12.5px ${BODY}`;
    for (const { n, y } of named.sort((a, z) => lit[z.n.i] - lit[a.n.i] || z.n.links.length - a.n.links.length)) {
      const lines = twoLines(n.label), tw = Math.max(...lines.map((s) => ctx.measureText(s).width)) / 2 + 2, x = SX[n.i], box = [x - tw, y + 3, x + tw, y + 5 + lines.length * 15];
      if (lit[n.i] < 4 && !free(box)) continue;
      taken.push(box); ctx.globalAlpha = tone[n.i] * fade; lines.forEach((s, m) => halo(s, x, y + 12 + m * 15));
    }
    ctx.globalAlpha = 1;
    return !!(p && p.over && p.over(view, st.mode, ctx, t));
  }

  function frame(t) {
    raf = 0; if (!canvas.isConnected || !size.w) return;
    let busy = false; const p = playing();
    if (grow < 1) { born ||= t; grow = Math.min(1, .25 + .75 * ease((t - born) / 1100)); if (t - born >= 1100) grow = 1; busy = true; }
    if (fly) {
      const f = clamp((t - fly.t0) / fly.ms, 0, 1), e = ease(f), k = fly.from.k * (fly.to.k / fly.from.k) ** e;
      st.cam = { k, x: fly.from.x + (fly.to.x - fly.from.x) * e, y: fly.from.y + (fly.to.y - fly.from.y) * e };
      if (f >= 1) fly = null; busy = true;
    }
    if (p && p.tick && p.tick(view, st.mode, t)) busy = true;
    if (heat > .01) { pos.tick(heat); heat = grab && grab.node ? .3 : heat * .95; busy = true; }
    if ((st.sel != null || p) && !fly && Math.abs(Math.log(st.cam.k / roomK)) > .15) makeRoom(st.cam.k); // 放大縮小以後，重新算要讓多開
    const step = still.matches ? 1 : .22, low = peek != null && st.sel == null && !filtering() ? .3 : .13; // 只是滑過去，其他的不要退太淡
    for (let i = 0; i < N; i++) { const dx = tx[i] - ox[i], dy = ty[i] - oy[i]; if (Math.abs(dx) + Math.abs(dy) > .1) { ox[i] += dx * step * .8; oy[i] += dy * step * .8; busy = true; } else { ox[i] = tx[i]; oy[i] = ty[i]; } }
    const near = (list, i, to, tiny) => { if (Math.abs(to - list[i]) > tiny) { list[i] += (to - list[i]) * step; busy = true; } else list[i] = to; };
    for (let i = 0; i < N; i++) { near(tone, i, lit[i] ? 1 : low, .01); near(shown, i, asCover(i) ? 1 : 0, .02); }
    for (let i = 0; i < glow.length; i++) near(glow, i, hot[i], .01);
    legend.classList.toggle("off", size.w < 600 && st.cam.k > 1.2); // 手機放大以後就不擋著書
    if (draw(t)) busy = true;
    if (busy) wake();
  }
  function wake() { if (!raf) raf = requestAnimationFrame(frame); }

  const listen = (target, type, f, first = false) => { const run = (e) => (canvas.isConnected ? f(e) : target.removeEventListener(type, run, first)); target.addEventListener(type, run, first); }; // 換頁以後自己拿掉
  // ── 滑鼠和手指
  const pts = new Map(); let grab = null, tapped = null; // tapped：上一次點的地方，用來認點兩下
  const spotOf = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const inside = (p, b) => p.x > b[0] - 2 && p.x < b[2] + 2 && p.y > b[1] - 2 && p.y < b[3] + 2;
  function hitAt(p, slack) {
    const { x, y } = p, chip = chips.find((c) => inside(p, c.box));
    if (chip) return chip.i;
    let best = null, bd = 0;
    for (let i = 0; i < N; i++) {
      const n = nodes[i]; if (n.kind === "cat" || view.grown < n.born) continue;
      const big = shown[i] > .5, ch = big ? coverH(i) : 0;
      const d = big ? Math.max(Math.abs(x - SX[i]) - ch / 3, Math.abs(y - SY[i]) - ch / 2) : Math.hypot(x - SX[i], y - SY[i]) - radius(n) * Math.sqrt(st.cam.k);
      const s = d - lit[i] * 3; // 亮著的優先
      if (d < (big ? 3 : slack) && (best == null || s < bd)) { best = i; bd = s; }
    }
    return best;
  }
  const onPet = (p) => { const s = st.sel == null && st.mode && st.mode.pet; return !!s && Math.hypot(p.x - s.x, p.y - s.y) < 22; }; // 點到小羊了
  const catAt = (p) => (st.sel == null && !st.mode ? names.find((c) => inside(p, c.box)) : null);
  const spread = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    canvas.setPointerCapture(e.pointerId); const p = spotOf(e); pts.set(e.pointerId, p); fly = null; hideTip(); find.blur();
    if (pts.size === 2) { if (grab && grab.node) pos.unpin(grab.i); grab = { pinch: spread(), moved: true }; return; }
    const i = hitAt(p, e.pointerType === "mouse" ? 8 : 16);
    if (e.pointerType === "mouse") { setHover(i); hideTip(); }
    // 手機上點很密，一根手指一律是移動畫面；想搬動哪個點，先點選它再拖
    grab = { i, p, moved: false, node: i != null && (e.pointerType === "mouse" || i === st.sel) };
  });
  canvas.addEventListener("pointermove", (e) => {
    const p = spotOf(e);
    if (!pts.has(e.pointerId)) { if (e.pointerType === "mouse") { setHover(hitAt(p, 8)); canvas.classList.toggle("point", hover != null || !!catAt(p) || onPet(p)); } return; }
    const was = pts.get(e.pointerId); pts.set(e.pointerId, p);
    if (!grab) return;
    if (grab.pinch) {
      if (pts.size < 2) return;
      const s = spread(), o = grab.pinch; grab.pinch = s;
      st.cam.x -= (s.x - o.x) / st.cam.k; st.cam.y -= (s.y - o.y) / st.cam.k; zoomBy(s.d / o.d, s.x, s.y, true); return;
    }
    if (!grab.moved && Math.hypot(p.x - grab.p.x, p.y - grab.p.y) < 5) return;
    if (!grab.moved) { grab.moved = true; canvas.classList.add("drag"); if (grab.node) hideTip(); else setHover(null); }
    if (grab.node) { pos.pin(grab.i, st.cam.x + (p.x - size.w / 2) / st.cam.k - ox[grab.i], st.cam.y + (p.y - size.h / 2) / st.cam.k - oy[grab.i]); heat = .3; }
    else { st.cam = tame({ k: st.cam.k, x: st.cam.x - (p.x - was.x) / st.cam.k, y: st.cam.y - (p.y - was.y) / st.cam.k }); used(); }
    wake();
  });
  const drop = (e) => {
    if (!pts.delete(e.pointerId) || !grab) return;
    canvas.classList.remove("drag");
    if (grab.node) pos.unpin(grab.i);
    if (!grab.moved && e.type === "pointerup") tap(grab.p, grab.i);
    grab = pts.size ? { moved: true, i: null, p: [...pts.values()][0] } : null; // 兩指放開一指：剩下那指繼續移動畫面
  };
  function tap(p, i) {
    const cat = i == null && catAt(p), m = playing(), was = tapped, now = performance.now(), twice = was && now - was.t < 340 && Math.hypot(p.x - was.p.x, p.y - was.p.y) < 26 && was.i === i;
    tapped = twice ? null : { t: now, p, i };
    if (twice && !cat && !(st.mode && st.mode.key === "grow")) { // 點兩下：空的地方就放大，書就打開介紹頁
      if (i == null) return zoomBy(1.9, p.x, p.y);
      if (st.sel === i && nodes[i].kind === "book") return open(nextVol(nodes[i], shelf.read).id);
    }
    if (st.mode && st.mode.key === "grow") return play(null); // 長大的時候點一下就停
    if (onPet(p)) return m.poke(view, st.mode);
    if (cat) return filter({ cat: st.cat === cat.cat ? "" : cat.cat }); // 點分類名稱：只看這一類，再點一次還原
    if (i == null) { if (st.sel != null) select(null); return; }
    if (m && m.pick && st.sel == null && m.pick(view, st.mode, i)) return;
    if (roomy()) { tapped = null; goto(i); } else { select(i); reveal(i); }
  }
  canvas.addEventListener("pointerup", drop); canvas.addEventListener("pointercancel", drop);
  canvas.addEventListener("pointerleave", () => { if (!pts.size) setHover(null); });
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); const p = spotOf(e); zoomBy(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 30 : 1), -240, 240) * (e.ctrlKey ? .01 : .0018)), p.x, p.y, true); setHover(null); }, { passive: false });
  canvas.addEventListener("keydown", (e) => {
    const s = 60 / st.cam.k, move = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key];
    if (move) { used(); flyTo(tame({ k: st.cam.k, x: st.cam.x + move[0], y: st.cam.y + move[1] }), 120); }
    else if (e.key === "+" || e.key === "=") zoomBy(1.4); else if (e.key === "-") zoomBy(1 / 1.4); else if (e.key === "0") whole(); else return;
    e.preventDefault();
  });
  // Esc：先關掉說明卡，再縮回原來的大小；上面還開著介紹頁、閱讀器的話是關它們，這裡不動
  const covered = () => !!document.querySelector(".modal, .reader, .nb-modal");
  listen(document, "keydown", (e) => {
    if (e.key !== "Escape" || covered() || (e.target.closest && e.target.closest("input, select"))) return;
    const inPanel = panel.contains(document.activeElement);
    if (st.sel != null) select(null); else if (st.mode) play(null); else if (st.full) fill(false);
    if (inPanel) canvas.focus({ preventScroll: true });
  }, true);

  // 滑鼠停在點上：小紙條寫全名
  function hideTip() { tip.hidden = true; }
  function setHover(i) {
    if (i === hover) return;
    hover = i; wake(); clearTimeout(peekT);
    if (st.sel == null && !st.mode) peekT = setTimeout(() => { if (peek !== hover) { peek = hover; relight(); } }, i == null ? 40 : 90);
    if (i == null) return hideTip();
    const n = nodes[i], up = shown[i] > .5 ? coverH(i) / 2 : 12;
    tip.replaceChildren(h("b", {}, n.full), h("small", {}, n.kind === "book" ? [n.book.author, n.cat].filter(Boolean).join("・") : `${n.kind === "tag" ? "標籤" : "作者"}・連到 ${n.links.length} 本（套）書`));
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight, y = SY[i] - up - th - 6;
    tip.style.left = clamp(SX[i] - tw / 2, 6, size.w - tw - 6) + "px"; tip.style.top = (y < 6 ? SY[i] + up + 8 : y) + "px";
  }

  // ── 大小跟著視窗；字體、封面晚到就再畫一次；在介紹頁改了收藏、讀過，回來要跟著變
  function measure() {
    const top = stage.getBoundingClientRect().top;
    stage.style.height = (st.full ? innerHeight - top - 10 : roomFor(top + scrollY)) + "px";
    const w = stage.clientWidth, H = stage.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (!w || (w === size.w && H === size.h && dpr === size.dpr)) return;
    const first = !size.w; Object.assign(size, { w, h: H, dpr });
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(H * dpr);
    const wide = clamp((w - 48) / (H - 140), .6, 3.2), turned = !pos || Math.abs(Math.log(wide / st.wide)) > .35; // 畫面的形狀差很多（手機轉向、放大到整個畫面）：重新排版
    if (turned) {
      const k0 = clamp((H - 140) / Math.sqrt(670000 / wide), .3, 1), key = wide.toFixed(1) + "/" + k0.toFixed(1); // 排好的圖大約有 670000 這麼大
      if (!st.shapes.has(key)) st.shapes.set(key, makeLayout(g, wide, k0)); // 同樣形狀的只排一次
      const to = st.shapes.get(key);
      if (pos) for (let i = 0; i < N; i++) { ox[i] += pos.x[i] - to.x[i]; oy[i] += pos.y[i] - to.y[i]; } // 從原本的位置慢慢滑過去
      st.pos = pos = to; st.wide = wide;
    }
    if (!st.cam) { st.cam = fitAll(); if (!still.matches && !focus && !start) grow = .25; }
    else if (turned) aim();
    else if (!first && !st.own) { st.cam = fitAll(); fly = null; }
    wake();
  }
  /** 放大到整個畫面。再按一次、按 Esc 或返回鍵就縮回來 */
  const marked = () => !!(history.state && history.state.graph);
  function fill(on, back) {
    if (on === st.full) return;
    if (on) history.pushState({ graph: true }, ""); else if (!back && marked()) return history.back();
    if (size.w < 600) panel.classList.toggle("low", !on); // 手機縮回來時圖很小，說明先收低
    st.full = on; dress(); measure(); aim(); sfx.flip();
  }
  function dress() {
    root.classList.toggle("gr-full", st.full); fullBtn.setAttribute("aria-pressed", st.full);
    fullBtn.title = st.full ? "縮回原來的大小" : "放大到整個畫面"; fullBtn.setAttribute("aria-label", fullBtn.title);
  }
  listen(window, "popstate", () => {
    if (!st.full || marked()) return;
    if (!covered()) return fill(false, true);
    history.pushState({ graph: true }, ""); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); // 上面還開著介紹頁或閱讀器：返回鍵先關掉它
  });
  /** 手機上圖只有一小塊：點開任何東西就先放大到整個畫面，圖和說明才都看得到 */
  const phone = () => root.clientWidth < 600 || innerHeight < 500; // 直拿、橫拿都算
  function roomy() { if (st.full || !phone()) return false; fill(true); return true; }
  const ro = new ResizeObserver(() => (canvas.isConnected ? measure() : ro.disconnect())); ro.observe(root); onThumb = wake;
  listen(window, "resize", measure); if (document.fonts) listen(document.fonts, "loadingdone", wake);
  const extra = findings(view); root.append(extra.el);
  listen(window, "shelf-changed", () => { extra.update(); relight(); });

  if (st.mode && PLAY[st.mode.key].resume) PLAY[st.mode.key].resume(view, st.mode);
  if (st.mode && !PLAY[st.mode.key].panel) st.mode = null;
  st.full = (!!again && st.full) || marked();
  if (!st.full && (start || focus) && phone()) { st.full = true; history.pushState({ graph: true }, ""); }
  dress();
  mark(); measure(); relight(); tone.forEach((_, i) => (tone[i] = lit[i] ? 1 : .13)); fillPanel();
  if (start && PLAY[start]) play(start);
  else if (focus && g.at[focus] != null) { if (st.mode) play(null, null, true); goto(g.at[focus]); }
  else { makeRoom(st.cam.k); ox.set(tx); oy.set(ty); shown.forEach((_, i) => (shown[i] = asCover(i) ? 1 : 0)); } // 回來時直接是離開時的樣子
}
