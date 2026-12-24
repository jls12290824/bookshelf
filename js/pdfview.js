// PDF 閱讀，有兩種看法，隨時可以切換，會停在同一頁：
//   原頁＝照原本的版面（可以裁掉白邊；夜讀時頁面真的變深色）
//   文字＝把字抽出來重新排版，像 EPUB 一樣能調字級、字體、底色
import { api } from "./data.js?v=0691344842";
import { sfx } from "./sound.js?v=0691344842";
import { h, debounce, need, needFonts, PDFJS, PDFJS_DATA, FONTS, THEMES, LEAD, sideOf, isTouch, isPhone, barBtn, row, themeRow, typeRows, firstChar, charTop, holdChar, chapterLevel } from "./reader-kit.js?v=0691344842";
import { TEXT_VER, inspectPdf, readLines, composePage } from "./pdftext.js?v=0691344842";
import { lineTop } from "./textfind.js?v=0691344842";

const WHY = {
  scan: "這本是掃描檔，沒有文字可以重新排版",
  other: "這本的版面比較特別，重新排版會亂掉，請看原頁",
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const canvasOf = (w, hh) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hh)); return c; };
const free = (c) => { if (c) { c.width = c.height = 0; c.remove(); } };

export async function pdfReader(ctl, showSide) {
  await need("pdf");
  const lib = window.pdfjsLib, id = ctl.book.id;
  lib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js";
  const src = await api.pdfSource(lib, ctl.book.file, ctl.onLoad);
  const task = lib.getDocument({ rangeChunkSize: 1 << 20, disableAutoFetch: true,
    cMapUrl: PDFJS_DATA + "cmaps/", cMapPacked: true, standardFontDataUrl: PDFJS_DATA + "standard_fonts/", ...src });
  let closed = false, dirty = false; // dirty：位置動過、還沒記下來
  ctl.cleanup.push(() => { if (dirty) store(); closed = true; view && view.destroy(); task.destroy(); });
  const doc = await task.promise, n = doc.numPages;
  const saved = api.progress.get(id) || {};
  const at = { page: clamp(saved.page || 1, 1, n), off: saved.off || 0 }; // 讀到第幾頁、畫面上緣在那一頁的幾分之幾

  // ── 兩種看法共用的東西
  const store = () => { dirty = false; ctl.save({ page: at.page, off: +at.off.toFixed(3), pct: n > 1 ? (at.page - 1) / (n - 1) : 1 }); };
  const save = debounce(() => { if (!closed && dirty) store(); }, 400);
  const pageInput = h("input", { class: "r-page", type: "number", min: 1, max: n, value: at.page, "aria-label": "跳到第幾頁", onchange: () => { ctl.leave(); jumpTo(+pageInput.value); } });
  const env = { ctl, lib, doc, n, id, at, info: null, lines: new Map(),
    get(k) { // 第 k 頁的文字行：讀過的留著，文字模式和搜尋共用
      if (k < 1 || k > n) return null;
      if (!env.lines.has(k)) env.lines.set(k, readLines(lib, doc, k, env.info));
      return env.lines.get(k);
    },
    moved(page, off) {
      const same = page === at.page && Math.abs(off - at.off) < 0.002;
      at.page = page; at.off = off;
      if (document.activeElement !== pageInput) pageInput.value = page;
      ctl.setWhere(`第 ${page} / ${n} 頁`, n > 1 ? (page - 1) / (n - 1) : 1); left();
      if (!same) { dirty = true; save(); }
    } };
  const jumpTo = (p, v) => { ctl.release && ctl.release(); view.go(clamp(p || 1, 1, n), 0, { v, smooth: true }); };
  let aim = 0, aimed = -1e9; // 連按好幾下：從還沒滑到的那一頁接著算
  const turn = (d) => { aim = clamp((performance.now() - aimed < 450 ? aim : at.page) + d, 1, n); aimed = performance.now(); jumpTo(aim); };
  env.turn = turn;
  // 這章還要讀多久：還有幾頁 × 一頁大約幾個字
  let chaps = null; // 每一章從第幾頁開始（可以是小數）；沒有目錄的書是空的，改算全書
  const left = () => {
    if (!chaps || !env.info || !env.info.cpp || env.info.why === "scan") return ctl.setLeft(null);
    const pos = at.page - 1 + clamp(at.off, -1, 1), k = chaps.findIndex((p) => p > pos + 0.05);
    ctl.setLeft(((k < 0 ? n : chaps[k]) - pos) * env.info.cpp, chaps.length ? "這章" : "全書", k);
  };

  // ── 切換看法
  let view = null, kind = "";
  const known = api.prefs.get("pdfText:" + id, null);
  if (known && known.v === TEXT_VER && known.n === n) env.info = known;
  let learning = null;
  const learn = async () => { // 這本能不能用文字模式：第一次要抽幾頁來看，之後記在這台裝置
    if (!env.info) { env.info = await (learning ||= inspectPdf(lib, doc).catch((e) => { learning = null; throw e; })); api.prefs.set("pdfText:" + id, env.info); left(); }
    return env.info.ok;
  };
  const textBtn = h("button", { class: "r-btn", title: "重新排版成文字，可以調字級", onclick: async () => {
    if (kind === "text") return;
    textBtn.disabled = true; textBtn.textContent = "整理中…";
    const ok = await learn().catch(() => false);
    if (closed) return;
    textBtn.disabled = false; textBtn.textContent = "文字";
    if (ok) { api.prefs.set("pdfMode:" + id, "text"); show("text"); ctl.closeSet(); } else refuse();
  } }, "文字");
  const pageBtn = h("button", { class: "r-btn", title: "照原本的版面", onclick: () => { if (kind !== "page") { api.prefs.set("pdfMode:" + id, "page"); show("page"); ctl.closeSet(); } } }, "原頁");
  const note = h("div", { class: "r-note", hidden: true });
  const refuse = () => {
    if (!env.info || env.info.ok) return;
    textBtn.disabled = true; note.hidden = false; note.textContent = textBtn.title = WHY[env.info.why] || WHY.other;
  };
  function show(k) {
    const a = (view && view.anchor()) || { page: at.page, off: clamp(at.off, -1, 1) }; // 切換看法時，停在同一段
    view && view.destroy();
    kind = k; view = k === "text" ? textView(env) : pageView(env);
    ctl.body.replaceChildren(...view.els);
    [textBtn, pageBtn].forEach((b, i) => { const on = (k === "text") === !i; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    ctl.rows([
      row("看法", textBtn, pageBtn), note,
      row("頁碼", h("button", { class: "r-btn", title: "上一頁", "aria-label": "上一頁", onclick: () => turn(-1) }, "‹"), pageInput, h("span", { class: "r-of" }, "/ " + n),
        h("button", { class: "r-btn", title: "下一頁", "aria-label": "下一頁", onclick: () => turn(1) }, "›")),
      ...view.rows], view.more);
    refuse();
    view.go(a.page, a.off || 0, { v: a.v });
  }
  ctl.key = (e) => view.key(e);
  ctl.where = () => ({ page: at.page, off: +at.off.toFixed(3), label: `第 ${at.page} 頁` });
  ctl.goto = async (w) => { ctl.release && ctl.release(); if (w.q && (await view.reveal(clamp(w.page, 1, n), w).catch(() => false))) return; view.go(clamp(w.page, 1, n), w.off || 0, { smooth: true }); };
  // 畫線要的東西
  ctl.reach = 3;
  ctl.spot = (i, range, f) => {
    const page = view.pageOf ? view.pageOf(i, f) : i, box = view.box(i).getBoundingClientRect();
    return { page, off: page === i ? +clamp((range.getBoundingClientRect().top - box.top) / (box.height || 1), 0, 1).toFixed(3) : 0, label: `第 ${page} 頁` };
  };
  // 書內搜尋要的東西：用排好的段落來找，一句話斷在行尾、頁尾也找得到
  const blocks = new Map(), blocksOf = (i) => { if (i > n) return null; if (!blocks.has(i)) blocks.set(i, composePage(i, env.get, env.info)); return blocks.get(i); };
  ctl.corpus = {
    ids: Array.from({ length: n }, (_, i) => i + 1),
    async ready() { await learn(); return { scan: "這本是掃描檔，沒有文字可以搜尋。", garbled: "這本書檔裡記的文字是亂碼，沒辦法搜尋。" }[env.info.why] || ""; },
    async text(i) {
      const text = (await blocksOf(i)).map((b) => b.text.replace(/\x01[^\x02]*\x02/g, "").replace(/\x03/g, "□")).join("\n"), tails = [];
      for (let k = i + 1; ; k++) { const b = await blocksOf(k); if (!b || !b.flowed) break; tails.push(b.flowed); if (b.length) break; } // 最後一段接到後面幾頁
      return { text, label: (o) => `第 ${printedOn(i, text.length - o, tails)} 頁` };
    },
    go: async (i, hit) => { ctl.release && ctl.release(); (await view.reveal(i, hit)) || view.go(i, clamp((hit.f || 0) - 0.1, 0, 0.95), { smooth: true }); }, // 找不到就到差不多的高度
  };

  // 手機的原頁字太小，能重新排版的書就先用文字模式；電腦螢幕夠大，先看原頁
  let want = api.prefs.get("pdfMode:" + id, isPhone() ? "text" : "page");
  if (src.range && !env.info) want = "page"; // 超大的檔案是分段下載的，檢查版面要等很久：先給人看原頁
  if (want === "text" && !env.info) ctl.say("正在把字重新排好…");
  const asText = want === "text" && (await learn().catch(() => false));
  if (closed) return;
  show(asText ? "text" : "page");
  if (asText && isTouch() && !ctl.peek && !api.prefs.get("textHint", false)) {
    api.prefs.set("textHint", true);
    ctl.hint("這本已經重新排版，字比較好讀。\n點左右兩側翻頁，點中間收起工具列，\n點圖可以放大。\n想看原本的頁面，按上面的「Aa」切換。", 7000);
  }

  // ── 目錄
  const outline = (await doc.getOutline().catch(() => null)) || [];
  if (closed) return;
  const placeOf = async (dest) => { // 目錄的一項指到哪裡：[第幾頁, 頁面上的高度, 那一頁多高]
    if (typeof dest === "string") dest = await doc.getDestination(dest);
    if (!dest) return null;
    const p = typeof dest[0] === "number" ? dest[0] + 1 : (await doc.getPageIndex(dest[0])) + 1;
    const how = dest[1] && dest[1].name, y = how === "XYZ" ? dest[3] : /^FitB?H$/.test(how) ? dest[2] : null; if (y == null) return [p, null, 1];
    const vp = (await doc.getPage(p)).getViewport({ scale: 1 }); return [p, vp.convertToViewportPoint(0, y)[1], vp.height];
  };
  const all = [];
  const walk = (list, d) => list.forEach((it) => { all.push({ it, d }); if (it.items && it.items.length && d < 2) walk(it.items, d + 1); });
  walk(outline, 0);
  if (all.length) {
    const items = all.map(({ it, d }) => h("button", { class: "toc-item", style: `padding-left:${12 + d * 14}px`, onclick: async () => {
      const to = await placeOf(it.dest).catch(() => null); if (!to) return;
      ctl.side.hidden = true; ctl.leave(); jumpTo(to[0], to[1]);
    } }, it.title));
    ctl.bar.prepend(barBtn("☰", "目錄", () => showSide(ctl, "目錄", items)));
  }
  const main = chapterLevel(all, n, 40, 3);
  (async () => {
    const at = main.length > 1 ? await Promise.all(main.map(({ it }) => placeOf(it.dest).catch(() => null))) : [];
    if (closed) return;
    chaps = at.filter(Boolean).map(([p, v, H]) => p - 1 + (v ? clamp(v / H, 0, 1) : 0)).sort((a, b) => a - b); left();
    if (!env.info && !src.range) setTimeout(() => closed || learn().then(() => closed || refuse()).catch(() => {}), 1200); // 先讓人看到書，再看看這本適不適合文字模式
  })().catch(console.warn);
}

// 段落接到後面幾頁時，後半段其實印在後面那一頁。rest：離這一塊結尾還有幾個字；tails：後面每一頁各接了幾個字過來
function printedOn(i, rest, tails) {
  let sum = 0;
  for (let k = tails.length - 1; k >= 0; k--) { sum += tails[k]; if (rest <= sum) return i + k + 1; }
  return i;
}

// 正在讀第幾頁：畫面上面三分之一的地方是哪一頁；捲到底就是最後一頁
const pageNow = (els, box) => (box.scrollTop + box.clientHeight >= box.scrollHeight - 4 ? els.length : pageAt(els, box.scrollTop + box.clientHeight * 0.35));
// 捲動位置 → 第幾頁：找最後一個開頭在 y 之前的頁
function pageAt(els, y) {
  let lo = 0, hi = els.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (els[m].offsetTop <= y) lo = m; else hi = m - 1; }
  return lo + 1;
}
// 滑到下一個位置。不用瀏覽器內建的平滑捲動：途中只要上方有一頁長高、補了捲動距離，內建的就會停在半路
function glider(el) {
  let id = 0, left = 0;
  const stop = () => { cancelAnimationFrame(id); left = 0; };
  ["wheel", "touchstart", "pointerdown"].forEach((k) => el.addEventListener(k, stop, { passive: true }));
  return { stop, by(dist, after) {
    dist += left; stop(); // 連按好幾下：把還沒滑完的一起算進去
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { el.scrollTop += dist; return after && after(); }
    let t0 = 0, went = 0, pos = el.scrollTop, seen = pos; left = dist;
    const tick = (t) => {
      t0 ||= t;
      const k = Math.min(1, (t - t0) / 280), go = dist * (1 - (1 - k) ** 3);
      pos += el.scrollTop - seen + go - went; went = go; left = dist - go;
      el.scrollTop = pos; seen = el.scrollTop;
      if (k < 1) id = requestAnimationFrame(tick); else { left = 0; after && after(); }
    };
    id = requestAnimationFrame(tick);
  } };
}
const picking = () => !!String(getSelection() || "").trim(); // 正在選字
// 點左右兩側翻頁、點中間收起工具列、左右滑翻頁（和 EPUB 一樣）
function gestures(ctl, el, step) {
  if (!isTouch()) { el.addEventListener("click", (e) => picking() || ctl.marks.tap(e)); return; } // 電腦只要管「點到畫過的線」
  let x0 = null, y0 = 0;
  el.addEventListener("touchstart", (e) => { const t = e.changedTouches[0]; x0 = e.touches.length > 1 ? null : t.clientX; y0 = t.clientY; }, { passive: true });
  if (step) el.addEventListener("touchend", (e) => {
    if (x0 == null) return;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0; x0 = null;
    if (picking()) return;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  }, { passive: true });
  el.addEventListener("click", (e) => {
    if (picking() || ctl.marks.tap(e) || !ctl.tapOk() || e.target.closest("a, button, input, textarea")) return;
    const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, f = e.target.closest("figure");
    if (f && f.zoom && (!f.whole || (x > 0.25 && x < 0.75))) return f.zoom(e); // 整頁都是圖的話，兩側還是翻頁
    if (step && x < 0.3) step(-1); else if (step && x > 0.7) step(1); else if (x > 0.25 && x < 0.75) ctl.toggleChrome();
  });
}

// ───────── 原頁
function pageView({ ctl, lib, doc, n, id, at, moved, turn }) {
  const scroller = h("div", { class: "pdf-scroll", tabindex: "-1" }), pagesEl = h("div", { class: "pdf-pages" });
  scroller.append(pagesEl);
  const pages = Array.from({ length: n }, (_, i) => h("div", { class: "pdf-page", "data-n": i + 1 }, h("span", { class: "pdf-num" }, i + 1)));
  pagesEl.append(...pages);
  let zoom = api.prefs.get("pdfZoom:" + id, "fit"), trim = api.prefs.get("pdfTrim:" + id, isPhone());
  let base = [595, 842], crop = null, dead = false, ready = false; const first = {};
  const size = new Map(), whole = new Set(); // size：已知的頁面大小；whole：裁掉白邊會切到內容的頁，整頁都顯示
  const ALL = [0, 0, 1, 1];
  const cut = (i) => (trim && crop && !whole.has(i) ? crop[i % 2] : ALL); // 單頁、雙頁的白邊常常左右相反
  const dim = (i) => size.get(i) || base;
  const scaleOf = (i) => {
    const [W, H] = dim(i), c = cut(i), fit = Math.min(scroller.clientWidth - (isPhone() ? 12 : 24), 1100) / (W * (c[2] - c[0]));
    return zoom === "fit" ? fit : zoom === "page" ? Math.min(fit, (scroller.clientHeight - 24) / (H * (c[3] - c[1]))) : zoom;
  };
  const place = (i) => { // 一頁的外框大小，還有畫布在框裡的位置（裁白邊＝把畫布往左上推、框縮小）
    const [W, H] = dim(i), c = cut(i), s = scaleOf(i), el = pages[i - 1], cv = el.querySelector("canvas"), tx = el.querySelector(".pdf-text");
    if (tx) { tx.style.left = -W * c[0] * s + "px"; tx.style.top = -H * c[1] * s + "px"; tx.style.setProperty("--scale-factor", s); }
    el.style.width = W * (c[2] - c[0]) * s + "px"; el.style.height = H * (c[3] - c[1]) * s + "px";
    if (cv) cv.style.cssText = `left:${-W * c[0] * s}px;top:${-H * c[1] * s}px;width:${W * s}px;height:${H * s}px`;
  };
  const resized = (i, change) => { // 某一頁的大小變了：讀的地方（畫面上面三分之一）以上的頁變高變矮時，補回捲動距離，才不會跳
    const el = pages[i - 1], top = el.offsetTop, was = el.offsetHeight;
    change(); place(i);
    const d = el.offsetHeight - was;
    if (d && top + was <= scroller.scrollTop + scroller.clientHeight * 0.3 + 1) scroller.scrollTop += d;
  };

  // 原頁只是一張圖：上面疊一層看不見的字，才能選字、畫線、標出找到的字
  const layers = new Map(); // 頁碼 → 正在做或做好的文字層
  const layer = (i) => {
    if (!layers.has(i)) { const job = {}; layers.set(i, job); job.el = cover(i, () => dead || layers.get(i) !== job).catch((e) => { console.warn(e); return null; }); }
    return layers.get(i).el;
  };
  async function cover(i, gone) { // gone：做到一半，這一頁已經捲走了
    const page = await doc.getPage(i), vp = page.getViewport({ scale: 1 }), text = await page.getTextContent();
    if (gone() || !text.items.length) return null;
    const el = h("div", { class: "pdf-text", lang: "zh-Hant", style: "--scale-factor:1" });
    await lib.renderTextLayer({ textContentSource: text, container: el, viewport: vp }).promise; if (gone()) return null;
    const end = h("div", { class: "pdf-end" }); el.append(end); // 拖著選字時，滑鼠移到空白處也不會突然選到整頁
    el.addEventListener("pointerdown", (e) => { const r = el.getBoundingClientRect(); end.style.top = e.target === el ? "0" : ((e.clientY - r.top) / r.height) * 100 + "%"; });
    ["pointerup", "pointercancel"].forEach((k) => el.addEventListener(k, () => { end.style.top = ""; }));
    if (!size.has(i)) resized(i, () => size.set(i, [vp.width, vp.height]));
    pages[i - 1].append(el); place(i); ctl.marks.add(i, el);
    return el;
  }
  const uncover = (i) => { if (!layers.delete(i)) return; const el = pages[i - 1].querySelector(".pdf-text"); if (el) el.remove(); ctl.marks.drop(i); };

  const live = new Map(), near = new Set(); // live：頁碼 → 畫好或正在畫的畫布；near：畫面附近的頁
  const drop = (i) => { uncover(i); const j = live.get(i); if (!j) return; live.delete(i); j.task && j.task.cancel(); free(j.canvas); free(j.old); };
  async function draw(i, again) {
    const last = live.get(i); if (dead || (last && !again)) return;
    const job = { old: last ? (last.done ? last.canvas : last.old) : null }; live.set(i, job); // old：重畫時先留著舊的畫面，畫好才換掉，才不會閃一下空白
    if (last) { last.task && last.task.cancel(); if (!last.done) free(last.canvas); }
    const on = () => live.get(i) === job && !dead;
    try {
      const page = await doc.getPage(i); if (!on()) return;
      const vp1 = page.getViewport({ scale: 1 }), [W, H] = dim(i);
      if (Math.abs(vp1.width - W) > 1 || Math.abs(vp1.height - H) > 1 || !size.has(i)) resized(i, () => size.set(i, [vp1.width, vp1.height]));
      const dark = ctl.prefs.theme === "dark";
      const k = Math.min(scaleOf(i) * Math.min(devicePixelRatio || 1, 3), Math.sqrt(12e6 / (vp1.width * vp1.height))); // 畫布太大手機會畫不出來
      const vp = page.getViewport({ scale: k }), cv = canvasOf(vp.width, vp.height); job.canvas = cv;
      const put = () => { pages[i - 1].append(cv); free(job.old); job.old = null; place(i); };
      const now = !dark && !job.old; if (now) put(); // 夜讀要等換好顏色才放上去，不然會先閃一下白
      job.task = page.render({ canvasContext: cv.getContext("2d"), viewport: vp });
      await job.task.promise; job.task = null; if (!on()) return;
      if (trim && crop && !whole.has(i) && spills(cv, crop[i % 2])) resized(i, () => whole.add(i));
      if (dark) { const pics = await pictures(page).catch(() => []); if (!on()) return; nightify(cv, pics.map((b) => [b.x * k, b.y * k, b.w * k, b.h * k])); }
      if (!now) put();
      job.done = true; await layer(i); page.cleanup();
    } catch (e) { if (!e || e.name !== "RenderingCancelledException") console.warn(e); }
  }
  const redraw = () => { [...live.keys()].forEach((i) => near.has(i) || drop(i)); near.forEach((i) => draw(i, true)); };
  const io = new IntersectionObserver((ents) => ents.forEach((e) => {
    const i = +e.target.dataset.n;
    if (e.isIntersecting) { near.add(i); if (ready) draw(i); } else { near.delete(i); drop(i); }
  }), { root: scroller, rootMargin: "120% 0px" });

  const layout = () => {
    for (let i = 1; i <= n; i++) place(i);
    zoomLabel.textContent = Math.round(scaleOf(at.page) * 100) + "%";
  };
  const relayout = () => { const a = anchor(); layout(); go(a.page, a.off || 0, { v: a.v, lead: 0 }); redraw(); }; // 停在同一行
  const onScroll = () => {
    const p = pageNow(pages, scroller), el = pages[p - 1];
    moved(p, clamp((scroller.scrollTop + 8 - el.offsetTop) / (el.offsetHeight || 1), -1, 1));
  };
  function anchor() { // 畫面最上面是哪一頁的哪個高度（頁面原始座標）
    const y = scroller.scrollTop + 8, p = pageAt(pages, y), el = pages[p - 1], c = cut(p), k = (y - el.offsetTop) / (el.offsetHeight || 1);
    return k > 1 && p < n ? { page: p + 1, off: 0 } : { page: p, v: k < 0.01 ? 0 : (c[1] + k * (c[3] - c[1])) * dim(p)[1] };
  }
  function go(p, off, { v, lead = 0.02, smooth }) {
    const el = pages[p - 1], c = cut(p), H = dim(p)[1];
    if (v != null) off = clamp((v / H - c[1]) / (c[3] - c[1]) - lead, 0, 1); // v：頁面上的高度；lead：上面多留一點，標題才不會貼著邊
    const top = el.offsetTop + off * el.offsetHeight - 8;
    // 隔壁頁才用滑動的；跳很遠的時候直接到，不然會一路經過幾百頁
    glide.stop();
    if (smooth) sfx.flip();
    if (smooth && Math.abs(top - scroller.scrollTop) < scroller.clientHeight * 2.2) glide.by(top - scroller.scrollTop);
    else { scroller.scrollTop = top; onScroll(); }
  }
  const glide = glider(scroller);

  const zoomLabel = h("span", { class: "r-zoom" }, "");
  const setZoom = (z) => { zoom = z; api.prefs.set("pdfZoom:" + id, z); relayout(); };
  const trimBtn = h("button", { class: "r-btn", title: "裁掉四周的白邊，字會大一點", "aria-pressed": !!trim, onclick: async () => {
    trim = !trim; api.prefs.set("pdfTrim:" + id, trim); mark(); sfx.pencil();
    if (trim && !crop) { trimBtn.textContent = "量量看…"; await learnCrop(); trimBtn.textContent = "裁白邊"; }
    if (!dead) relayout();
  } }, "裁白邊");
  const mark = () => { trimBtn.classList.toggle("on", !!trim); trimBtn.setAttribute("aria-pressed", !!trim); };
  mark();
  const learnCrop = async () => { // 白邊有多寬：抽幾頁來量，記在這台裝置
    const known = api.prefs.get("pdfCrop:" + id, null);
    crop = known && known.v === CROP_VER ? known.box : await findCrop(doc, () => dead).catch(() => null);
    if (dead) return;
    api.prefs.set("pdfCrop:" + id, { v: CROP_VER, box: crop });
    if (!crop) { trimBtn.disabled = true; trimBtn.title = "這本沒有白邊可以裁"; trim = false; mark(); }
  };

  const ro = new ResizeObserver(debounce(() => { if (!dead && ready && (zoom === "fit" || zoom === "page")) relayout(); }, 200));
  gestures(ctl, scroller, null);
  (async () => {
    // 用正在讀的那一頁當預設大小（封面常常跟內頁不一樣大）
    const vp = (await doc.getPage(at.page)).getViewport({ scale: 1 }); if (dead) return;
    base = [vp.width, vp.height];
    const known = (api.prefs.get("pdfCrop:" + id, null) || {}).v === CROP_VER;
    if (trim && known) await learnCrop();
    layout(); ready = true; go(at.page, at.off, { v: first.v });
    pages.forEach((p) => io.observe(p)); ro.observe(scroller);
    scroller.addEventListener("scroll", onScroll, { passive: true }); scroller.focus({ preventScroll: true });
    if (trim && !known) { // 第一次開這本：先讓人看到書，再慢慢量白邊
      for (let t = 0; t < 60 && !dead && !(live.get(at.page) || {}).done; t++) await new Promise((r) => setTimeout(r, 100));
      if (!dead) await learnCrop(); if (!dead && crop && trim) relayout();
    }
  })().catch(console.warn);

  return {
    els: [scroller],
    rows: [
      row("縮放", h("button", { class: "r-btn", title: "縮小", "aria-label": "縮小", onclick: () => setZoom(Math.max(0.3, scaleOf(at.page) / 1.15)) }, "－"), zoomLabel,
        h("button", { class: "r-btn", title: "放大", "aria-label": "放大", onclick: () => setZoom(Math.min(4, scaleOf(at.page) * 1.15)) }, "＋"),
        h("button", { class: "r-btn small", title: "符合寬度", onclick: () => setZoom("fit") }, "寬"),
        h("button", { class: "r-btn small", title: "整頁", onclick: () => setZoom("page") }, "頁")),
      row("版面", trimBtn),
      themeRow(ctl, redraw),
    ],
    go: (p, off, o) => { if (ready) go(p, off, o); else { at.page = p; at.off = off; first.v = o.v; } }, // 還沒排好版面：先記下要去哪裡
    box: (i) => pages[i - 1],
    async reveal(p, hit) { // 跳到某句話，停在畫面上面三分之一的地方
      for (let t = 0; t < 60 && !ready && !dead; t++) await new Promise((r) => setTimeout(r, 50));
      if (dead) return false; go(p, 0, {}); sfx.flip();
      const r = await ctl.marks.find([p, p + 1, p - 1, p + 2], hit, (k) => k >= 1 && k <= n && !dead && layer(k)); // 一段話會接到隔壁頁
      if (!r || dead) return false;
      const box = scroller.getBoundingClientRect(); scroller.scrollTop += lineTop(r) - box.top - box.height * 0.3; onScroll();
      if (hit.flash) ctl.marks.flash(r);
      return true;
    },
    anchor: () => (ready ? anchor() : null),
    key(e) {
      if (["ArrowRight", "PageDown"].includes(e.key)) { e.preventDefault(); turn(1); }
      if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); turn(-1); }
    },
    destroy() { dead = true; glide.stop(); io.disconnect(); ro.disconnect(); [...live.keys()].forEach(drop); ctl.marks.clear(); },
  };
}

// ───────── 文字模式
function textView({ ctl, doc, n, at, info, get, moved }) {
  needFonts();
  const scroller = h("div", { class: "pt-scroll", tabindex: "-1" }), col = h("div", { class: "pt-col", lang: "zh-Hant" });
  scroller.append(col);
  const secs = Array.from({ length: n }, (_, i) => h("section", { class: "pt-page", "data-n": i + 1 }));
  col.append(...secs);
  const prevBtn = h("button", { class: "epub-nav prev", "aria-label": "往前", onclick: () => step(-1) }, "‹");
  const nextBtn = h("button", { class: "epub-nav next", "aria-label": "往後", onclick: () => step(1) }, "›");
  let dead = false, ready = false, seen = 0, tall = 0; // seen、tall：排好的頁數和總高度，用來估其他頁大概多高

  const dress = () => {
    const f = FONTS[ctl.prefs.font], { wide, pad } = sideOf(ctl.prefs);
    Object.assign(col.style, { fontFamily: f.css, fontSize: 17 * (ctl.prefs.size / 100) + "px", lineHeight: LEAD[ctl.prefs.lead][1], maxWidth: wide + "px", paddingLeft: pad + "px", paddingRight: pad + "px" });
    col.classList.toggle("nums", scroller.clientWidth - Math.min(wide, scroller.clientWidth) + pad * 2 > 110); // 左邊空得夠，才標原書第幾頁
  };
  const guess = () => { // 還沒排的頁先佔一個大概的高度，捲軸才不會亂跳
    const px = parseFloat(col.style.fontSize), w = Math.max(200, col.clientWidth - sideOf(ctl.prefs).pad * 2);
    const est = seen > 2 ? tall / seen : Math.max(60, ((info.cpp || 400) * 1.12 * px * px * LEAD[ctl.prefs.lead][1]) / w);
    secs.forEach((s) => { if (!s.dataset.ok) s.style.minHeight = Math.round(est) + "px"; });
  };

  // ── 一次排一頁；離畫面近的先排
  const done = new Map(), wait = new Set(); let busy = false;
  const fill = (i) => { if (!done.has(i)) done.set(i, make(i).catch((e) => { console.warn(e); done.delete(i); })); return done.get(i); };
  const pump = async () => {
    if (busy) return; busy = true;
    while (wait.size && !dead) { const i = [...wait].sort((a, b) => Math.abs(a - at.page) - Math.abs(b - at.page))[0]; wait.delete(i); await fill(i); }
    busy = false;
  };
  async function make(i) {
    const [blocks, page] = await Promise.all([composePage(i, get, info), doc.getPage(i)]);
    const { W, H, body } = await get(i), got = body.reduce((s, l) => s + l.len, 0);
    const pics = await pictures(page).catch(() => []); if (dead) return;
    // 蓋滿整頁的圖：頁面幾乎沒字就整頁當一張圖，有字的話那只是底圖
    const back = pics.some((b) => b.w * b.h > W * H * 0.8);
    const wholePage = back ? got < 60 : !pics.length && got < 25 && !blocks.flowed && pics.paths > 8;
    let figs = [{ x: 0, y: 0, w: W, h: H, whole: true }];
    if (!wholePage) {
      const some = back ? [] : pics.filter((b) => b.w > 24 && b.h > 24 && b.w * b.h > W * H * 0.006 && !(b.shared && b.w * b.h < W * H * 0.05)), alone = [], joined = [];
      for (const b of some) { const j = info.dir === "v" ? await rejoin(b, i, W) : b; if (j) (j.rest ? joined : alone).push(j); }
      figs = [...merge(alone), ...joined];
      for (const f of figs) await tighten(page, f).catch(console.warn);
      if (dead) return;
    }
    const cuts = new Map(); // 缺字的字形，先剪好再放進文字裡
    for (const k of new Set(blocks.flatMap((b) => b.gl.map((g) => g[0])))) cuts.set(k, await sheet(k).catch(() => null));
    if (dead) return;
    const inFig = (b) => figs.some((f) => b.box && b.box[0] > f.x - 4 && b.box[2] < f.x + f.w + 4 && b.box[1] > f.y - 4 && b.box[3] < f.y + f.h + 4);
    const parts = blocks.filter((b) => !inFig(b)).map((b) => ({ v: b.v, el: blockEl(b, cuts) })); // 圖裡面的字已經在圖上了
    for (const f of figs) {
      const v = info.dir === "v" ? W - (Math.max(f.x, f.rest ? f.edge : 0) + f.x + f.w) / 2 : f.y + f.h / 2, at = parts.findIndex((p) => p.v > v), el = figureEl(page, f, W);
      parts.splice(at < 0 ? parts.length : at, 0, { v, el });
    }
    secs[i - 1].flowed = blocks.flowed;
    put(i, parts.map((p) => p.el));
    if (figs.length) secs[i - 1].querySelectorAll("figure").forEach((f) => figIO.observe(f)); else page.cleanup();
  }
  function put(i, els) { // 放進畫面；如果是上方的頁，補回捲動距離，正在讀的地方才不會跳
    const s = secs[i - 1], top = s.offsetTop, was = s.offsetHeight, y = scroller.scrollTop;
    s.replaceChildren(...els); s.style.minHeight = ""; s.dataset.ok = "1"; ctl.marks.add(i, s);
    const now = s.offsetHeight; seen++; tall += now;
    if (!ready || now === was) return;
    if (top + was <= y + 1) scroller.scrollTop = y + now - was;
    else if (top < y) scroller.scrollTop = top + ((y - top) / (was || 1)) * now;
  }
  function blockEl(b, cuts) {
    const tag = { h2: "h2", h3: "h3", h4: "h4" }[b.kind] || "p";
    const el = h(tag, { class: [b.kind === "small" && "sm", b.inset && "in", b.item && "it"].filter(Boolean).join(" ") || null, "data-v": Math.round(b.v) });
    let k = 0;
    for (const part of b.text.split(/(\x01[^\x02]*\x02|\x03)/)) {
      if (!part) continue;
      if (part[0] === "\x01") { const t = part.slice(1, -1); k += t.split("\x03").length - 1; el.append(h("sup", {}, t.replace(/\x03/g, "□"))); }
      else if (part === "\x03") {
        const g = b.gl[k++], s = cuts.get(g[0]), j = s ? s.where.get(key(g)) : null, css = j == null ? "" : `url(${s.url}) -${j}em 0 / ${s.n}em 1em no-repeat`;
        const i = h("i", { class: "pt-gl", role: "img", "aria-label": "檔案沒記下這個字", style: css && `-webkit-mask:${css};mask:${css}` });
        const before = el.lastChild;
        if (!css || !s.dots.has(j) || !before) el.append(i);
        else if (before.nodeType !== 3) { const nb = h("span", { class: "nb" }); before.replaceWith(nb); nb.append(before, i); }
        else { const c = [...before.data].pop(); before.data = before.data.slice(0, -c.length); el.append(h("span", { class: "nb" }, c, i)); } // 逗號、句號跟前一個字綁在一起，才不會跑到行首
      }
      else el.append(part);
    }
    return el;
  }

  // ── 檔案沒記下是什麼字的字：從原頁把字形剪下來，跟著文字一起變色、變大
  const key = (g) => Math.round(g[1]) + "," + Math.round(g[2]);
  const sheets = new Map(), urls = [];
  const sheet = (k) => { if (!sheets.has(k)) sheets.set(k, cutGlyphs(k)); return sheets.get(k); };
  async function cutGlyphs(k) {
    const { W, H, lines: ls } = await get(k), list = new Map();
    for (const l of ls) for (const g of l.gl) list.set(key([k, ...g]), g);
    if (!list.size) return null;
    const S = clamp(46 / info.fs, 1, 2600 / W), page = await doc.getPage(k), vp = page.getViewport({ scale: S }), cv = canvasOf(vp.width, vp.height);
    await page.render({ canvasContext: cv.getContext("2d", { willReadFrequently: true }), viewport: vp }).promise;
    const Q = 44, strip = canvasOf(Q * list.size, Q), sx = strip.getContext("2d", { willReadFrequently: true });
    let j = 0; const where = new Map(), dots = new Set();
    for (const [name, [x, y, w, hh]] of list) { sx.drawImage(cv, x * S, y * S, w * S, hh * S, j * Q, 0, Q, Q); where.set(name, j++); }
    const im = sx.getImageData(0, 0, strip.width, Q), d = im.data;
    for (let q = 0; q < d.length; q += 4) { d[q + 3] = 255 - (d[q] * 0.3 + d[q + 1] * 0.59 + d[q + 2] * 0.11); d[q] = d[q + 1] = d[q + 2] = 0; } // 越黑越不透明
    sx.putImageData(im, 0, 0);
    for (let c = 0; c < list.size; c++) { // 墨跡很小、不到半格的是標點
      let x0 = Q, x1 = 0, y0 = Q, y1 = 0;
      for (let y = 0; y < Q; y++) for (let x = 0; x < Q; x++) if (d[(y * strip.width + c * Q + x) * 4 + 3] > 110) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      if (x1 >= x0 && x1 - x0 < Q * 0.42 && y1 - y0 < Q * 0.42) dots.add(c);
    }
    const url = URL.createObjectURL(await new Promise((ok) => strip.toBlob(ok))); urls.push(url); free(cv); free(strip);
    return { url, where, dots, n: list.size };
  }
  // ── 圖：先照比例留好位置，再把原頁那一塊畫進去
  // 直排的 PDF 常把一張圖切成兩半，左半邊掉到下一頁。找到另一半就拼回一張；回傳 null 表示這是前一頁那張圖的左半邊
  async function rejoin(b, i, W) {
    const other = async (k) => (k < 1 || k > n ? null : (await pictures(await doc.getPage(k)).catch(() => [])).find((c) => [1, 2, 3].every((q) => Math.abs(c.raw[q] - b.raw[q]) < 1.5)));
    const [x, y, w, hh] = b.raw;
    if (x + w > W * 0.84) { const o = await other(i - 1); if (o && o.raw[0] < W * 0.16 && o.raw[0] < x) return null; }
    if (x < W * 0.16) { const o = await other(i + 1), dx = o ? o.raw[0] - x : 0; if (dx > W * 0.4) return { x, y, w, h: hh, edge: (W - dx) / 2, rest: { page: i + 1, dx } }; }
    return b;
  }
  async function shoot(page, f, k) { // 把圖的那一塊畫成一張畫布，k 是放大倍數
    const one = async (pg, x) => {
      const cv = canvasOf(f.w * k, f.h * k);
      await pg.render({ canvasContext: cv.getContext("2d", { willReadFrequently: k < 1 }), viewport: pg.getViewport({ scale: k, offsetX: -x * k, offsetY: -f.y * k }) }).promise;
      pg.cleanup(); return cv;
    };
    const cv = await one(page, f.x), cut = f.rest ? Math.round((f.edge - f.x) * k) : 0;
    if (cut > 0) { const b = await one(await doc.getPage(f.rest.page), f.x + f.rest.dx); cv.getContext("2d").drawImage(b, 0, 0, cut, cv.height, 0, 0, cut, cv.height); free(b); }
    return cv;
  }
  async function tighten(page, f) { // 去掉圖四周的留白
    const cv = await shoot(page, f, 260 / Math.max(f.w, f.h)), b = inkBox(cv, 0, [255, 255, 255]); free(cv);
    if (!b || (b[2] - b[0] > 0.97 && b[3] - b[1] > 0.97)) return;
    const [x0, y0, x1, y1] = [Math.max(0, b[0] - 0.006), Math.max(0, b[1] - 0.006), Math.min(1, b[2] + 0.006), Math.min(1, b[3] + 0.006)];
    Object.assign(f, { x: f.x + x0 * f.w, y: f.y + y0 * f.h, w: (x1 - x0) * f.w, h: (y1 - y0) * f.h });
  }
  function figureEl(page, f, W) {
    const text = info.dir === "h" ? Math.max(100, info.m[0][1] - info.m[0][0]) : W * 0.76;
    const pct = f.whole ? 100 : clamp((f.w / text) * (isPhone() ? 150 : 105), 22, 100);
    const el = h("figure", { class: "pt-fig", style: `width:${pct.toFixed(0)}%;aspect-ratio:${f.w.toFixed(1)}/${f.h.toFixed(1)}` });
    let job = 0;
    el.whole = !!f.whole; el.title = "點一下放大"; el.zoom = (e) => enlarge(page, f, el, e).catch(console.warn);
    if (!isTouch()) el.addEventListener("click", el.zoom); // 觸控螢幕由 gestures 判斷是翻頁還是放大
    el.wipe = () => { job++; el.querySelectorAll("canvas").forEach(free); };
    el.paint = async () => {
      if (el.firstChild) return; const mine = ++job;
      const px = Math.max(160, ((col.clientWidth - 40) * pct) / 100) * Math.min(devicePixelRatio || 1, 2), k = Math.min(px / f.w, 4, Math.sqrt(9e6 / (f.w * f.h)));
      const cv = await shoot(page, f, k); if (dead || mine !== job) return free(cv);
      el.classList.add(isPhoto(cv, [0, 0, cv.width, cv.height]) ? "photo" : "art"); el.append(cv);
    };
    return el;
  }
  // 圖裡的小字常常看不清楚：點圖放大，可以拖著看，再點一下關掉
  async function enlarge(page, f, el, e) {
    const r = el.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height, photo = el.classList.contains("photo");
    const box = h("div", { class: "pt-zoom " + (photo ? "photo" : "art"), role: "dialog", "aria-label": "放大的圖，點一下關掉", tabindex: "-1" });
    const close = () => { box.querySelectorAll("canvas").forEach(free); box.remove(); if (ctl.zoomed === close) ctl.zoomed = null; if (!dead) scroller.focus({ preventScroll: true }); };
    box.addEventListener("click", close); ctl.zoomed && ctl.zoomed(); ctl.zoomed = close;
    ctl.body.append(box); box.focus({ preventScroll: true });
    const w = box.clientWidth, hh = box.clientHeight, s = Math.max(Math.min(w / f.w, hh / f.h, 3), (photo ? 20 : 24) / info.fs); // 至少放大到「跟內文一樣大的字」有 24px，圖裡的小字才看得清楚
    const cv = await shoot(page, f, Math.min(s * Math.min(devicePixelRatio || 1, 2), Math.sqrt(14e6 / (f.w * f.h))));
    if (dead || ctl.zoomed !== close) return free(cv);
    cv.style.cssText = `width:${Math.round(f.w * s)}px;height:${Math.round(f.h * s)}px`; box.append(cv);
    box.scrollLeft = fx * f.w * s - w / 2; box.scrollTop = fy * f.h * s - hh / 2; // 點哪裡就先看哪裡
  }
  const figIO = new IntersectionObserver((ents) => ents.forEach((e) => (e.isIntersecting ? e.target.paint().catch(console.warn) : e.target.wipe())), { root: scroller, rootMargin: "220% 0px" });

  // ── 捲動、翻頁
  const onScroll = () => {
    if (!ready) return;
    const p = pageNow(secs, scroller), s = secs[p - 1];
    moved(p, clamp((scroller.scrollTop - s.offsetTop) / (s.offsetHeight || 1), -1, 1));
  };
  const glide = glider(scroller);
  const step = (dir) => { glide.by(dir * scroller.clientHeight * 0.88); sfx.flip(); };
  let trip = 0;
  async function go(p, off, { v, smooth }) {
    const mine = ++trip;
    await fill(p); if (p < n) await fill(p + 1); if (dead || mine !== trip) return; // 排版途中又要去別頁：以最後一次為準
    const s = secs[p - 1];
    let top = s.offsetTop + off * s.offsetHeight;
    const el = v > 0 ? [...s.children].find((e) => +e.dataset.v > v - info.fs * 0.6) : null;
    if (el && el !== s.firstChild) top = s.offsetTop + el.offsetTop - 14; // 目錄指到頁面中間的標題
    else if (!off && s.flowed && s.firstChild) { // 這一頁開頭幾行接在前一頁的段落後面：從那幾行開始看
      let k = p - 1; while (k > 0 && p - k < 5 && (await fill(k), !secs[k - 1].lastElementChild)) k--;
      const last = k > 0 && secs[k - 1].lastElementChild; if (dead || mine !== trip) return;
      if (last && last.textContent.length > s.flowed) top = secs[k - 1].offsetTop + last.offsetTop + last.offsetHeight * (1 - s.flowed / last.textContent.length) - 14;
      else top = s.offsetTop;
    }
    glide.stop(); ready = true; scroller.scrollTop = top; if (smooth) sfx.flip();
    onScroll();
  }
  const io = new IntersectionObserver((ents) => {
    ents.forEach((e) => { const i = +e.target.dataset.n; if (e.isIntersecting && !done.has(i)) wait.add(i); else wait.delete(i); });
    if (ready) pump();
  }, { root: scroller, rootMargin: "160% 0px" });
  const restyle = () => { // 換字級、字體：讓畫面最上面那個字留在原位
    holdChar(ctl, () => scroller, () => firstChar(col, scroller.getBoundingClientRect().top), charTop);
    dress(); seen = tall = 0; guess();
  };
  let lastW = 0;
  const ro = new ResizeObserver(debounce(() => { // 手機轉向
    const w = scroller.clientWidth; if (!w || Math.abs(w - lastW) < 2) return;
    const first = !lastW; lastW = w; if (!first) { const { page, off } = at; dress(); seen = tall = 0; guess(); go(page, off, {}); }
  }, 200));

  const start = async (p, off, o) => {
    if (!lastW) { dress(); guess(); lastW = scroller.clientWidth; }
    await go(p, off, o);
    if (!dead) { secs.forEach((s) => io.observe(s)); ro.observe(scroller); if (!o.smooth) scroller.focus({ preventScroll: true }); pump(); }
  };

  gestures(ctl, scroller, step);
  scroller.addEventListener("scroll", onScroll, { passive: true });
  const type = typeRows(ctl, restyle);
  return {
    els: [prevBtn, h("div", { class: "epub-stage pt-stage" }, scroller), nextBtn],
    rows: [...type.main, themeRow(ctl)], more: type.more,
    go: start,
    box: (i) => secs[i - 1],
    pageOf(i, f) { // 第 i 塊的這個位置，其實印在原書第幾頁
      const tails = []; for (let k = i; k < n && secs[k].flowed; k++) { tails.push(secs[k].flowed); if (secs[k].firstChild) break; }
      return printedOn(i, secs[i - 1].textContent.length * (1 - f), tails);
    },
    async reveal(p, hit) { // 跳到某句話，停在畫面上面三分之一的地方
      await start(p, 0, { smooth: true }); const mine = trip, gone = () => dead || mine !== trip;
      const r = await ctl.marks.find([p, p - 1, p + 1, p - 2, p + 2], hit, async (k) => { if (k < 1 || k > n || gone()) return false; await fill(k); return !gone(); }); // 一段話會接到隔壁頁
      if (gone()) return true; // 途中又要去別的地方
      if (!r) return false;
      const box = scroller.getBoundingClientRect(), c = { node: r.startContainer, at: r.startOffset };
      scroller.scrollTop += lineTop(r) - box.top - box.height * 0.3; onScroll();
      holdChar(ctl, () => scroller, () => c, charTop, { want: box.top + box.height * 0.3, ms: 1500 }); // 附近的頁、字體還在排：拉住，不要跑掉
      if (hit.flash) ctl.marks.flash(r);
      return true;
    },
    anchor() { // 畫面最上面那一段在原書的哪一頁、哪個高度；直排的書只對到頁
      const y = scroller.scrollTop, p = pageAt(secs, y + 1), s = secs[p - 1], el = [...s.children].find((e) => s.offsetTop + e.offsetTop + e.offsetHeight > y + 12);
      if (!ready) return null;
      return !el ? { page: Math.min(n, p + 1), off: 0 } : { page: p, v: info.dir === "h" && el.dataset.v && el !== s.firstChild ? +el.dataset.v : 0 };
    },
    key(e) {
      if (["ArrowRight", "PageDown", " "].includes(e.key)) { e.preventDefault(); step(1); }
      if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); step(-1); }
    },
    destroy() { dead = true; ctl.marks.clear(); ctl.zoomed && ctl.zoomed(); ctl.release && ctl.release(); glide.stop(); io.disconnect(); figIO.disconnect(); ro.disconnect(); urls.forEach((u) => URL.revokeObjectURL(u)); col.querySelectorAll("canvas").forEach(free); },
  };
}

// ───────── 頁面上的圖在哪裡（單位：頁面原始大小）。回傳的陣列另外帶 paths：畫了幾筆線條
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
async function pictures(page) {
  const { OPS } = window.pdfjsLib;
  // 這一頁剛畫過的話，直接用畫的時候那份繪圖指令；沒有才另外要一份
  const drawn = [...(page._intentStates ? page._intentStates.values() : [])].map((s) => s.operatorList).find((o) => o && o.lastChunk && o.fnArray.length);
  const ops = drawn || (await page.getOperatorList());
  const vp = page.getViewport({ scale: 1 }), out = [], stack = [];
  let m = vp.transform; out.paths = 0;
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i];
    if (fn === OPS.save || fn === OPS.beginGroup) stack.push(m);
    else if (fn === OPS.restore || fn === OPS.endGroup || fn === OPS.paintFormXObjectEnd) m = stack.pop() || m;
    else if (fn === OPS.transform) m = mul(m, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (a[0]) m = mul(m, a[0]); }
    else if (fn === OPS.constructPath) out.paths++;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
      const xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]], ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]];
      const X = Math.min(...xs), Y = Math.min(...ys), X2 = Math.max(...xs), Y2 = Math.max(...ys);
      const x = Math.max(0, X), y = Math.max(0, Y), x2 = Math.min(vp.width, X2), y2 = Math.min(vp.height, Y2); // raw：沒有切掉超出頁面的部分
      if (x2 - x > 2 && y2 - y > 2) out.push({ x, y, w: x2 - x, h: y2 - y, raw: [X, Y, X2 - X, Y2 - Y], shared: typeof a[0] === "string" && a[0].startsWith("g_") }); // g_ 開頭＝很多頁共用的圖（花邊、商標）
    }
  });
  return out;
}
function merge(list) { // 切成好幾條的圖、疊在一起的圖，合成一張
  const out = list.map((b) => ({ ...b }));
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < out.length && !again; i++) for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j];
      if (a.x > b.x + b.w + 3 || b.x > a.x + a.w + 3 || a.y > b.y + b.h + 3 || b.y > a.y + a.h + 3) continue;
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      out[i] = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; out.splice(j, 1); again = true; break;
    }
  }
  return out;
}

// ───────── 裁白邊
const CROP_VER = 2, RIM = 0.015; // RIM：最外圍一小圈不看，掃描檔的邊緣常有黑線、髒點
function shrink(cv, w) { // 縮小來看就夠了：一次縮太多會漏掉細字，所以分段縮
  let c = cv;
  while (c.width > w * 2.2) { const d = canvasOf(c.width / 2, c.height / 2); d.getContext("2d").drawImage(c, 0, 0, d.width, d.height); if (c !== cv) free(c); c = d; }
  const d = canvasOf(w, (cv.height / cv.width) * w); d.getContext("2d", { willReadFrequently: true }).drawImage(c, 0, 0, d.width, d.height); if (c !== cv) free(c);
  return d;
}
function ink(cv, rim = 0, paper) { // 哪些點有東西（跟底色差很多，而且旁邊也有，單獨一點的是雜訊）。沒說底色是什麼，就看上下兩邊
  const { width: w, height: hh } = cv, d = cv.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, hh).data;
  const edge = []; for (let x = 0; x < w; x += 4) edge.push(x * 4, ((hh - 1) * w + x) * 4);
  const mid = (k) => edge.map((p) => d[p + k]).sort((a, b) => a - b)[edge.length >> 1], bg = paper || [mid(0), mid(1), mid(2)], m = new Uint8Array(w * hh);
  for (let q = 0, p = 0; q < m.length; q++, p += 4) m[q] = Math.abs(d[p] - bg[0]) + Math.abs(d[p + 1] - bg[1]) + Math.abs(d[p + 2] - bg[2]) > 90 ? 1 : 0;
  const x0 = Math.max(1, Math.round(w * rim)), y0 = Math.max(1, Math.round(hh * rim)), spots = [];
  for (let y = y0; y < hh - y0; y++) for (let x = x0; x < w - x0; x++) {
    const q = y * w + x;
    if (m[q] && m[q - 1] + m[q + 1] + m[q - w] + m[q + w] + m[q - w - 1] + m[q - w + 1] + m[q + w - 1] + m[q + w + 1] > 1) spots.push([x, y]);
  }
  return { w, hh, spots };
}
function inkBox(cv, rim, paper) {
  const { w, hh, spots } = ink(cv, rim, paper); if (!spots.length) return null;
  let x0 = w, y0 = hh, x1 = 0, y1 = 0;
  for (const [x, y] of spots) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0 / w, y0 / hh, (x1 + 1) / w, (y1 + 1) / hh];
}
/** 回傳 [雙頁的範圍, 單頁的範圍]，每個範圍是 [左, 上, 右, 下]（0～1）；沒什麼白邊就回傳 null */
async function findCrop(doc, stop) {
  const N = doc.numPages, picks = new Set(), boxes = [[], []];
  for (const f of [0.14, 0.32, 0.5, 0.68, 0.84]) for (const d of [0, 1]) picks.add(clamp(Math.round(N * f) + d, 1, N));
  for (const i of picks) {
    if (stop()) return null;
    const page = await doc.getPage(i), w1 = page.getViewport({ scale: 1 }).width, vp = page.getViewport({ scale: 420 / w1 }), cv = canvasOf(vp.width, vp.height);
    await page.render({ canvasContext: cv.getContext("2d", { willReadFrequently: true }), viewport: vp }).promise;
    const b = inkBox(cv, RIM); if (b) boxes[i % 2].push(b); free(cv); page.cleanup();
    await new Promise((r) => setTimeout(r, 30)); // 讓正在看的頁先畫
  }
  // 左右容許一頁例外（章名頁、整頁的圖），那幾頁之後會自己顯示完整的一頁；上下就照最滿的那頁，因為很多頁本來就沒寫滿
  const edge = (list, k) => { const v = list.map((b) => b[k]).sort((a, b) => (k < 2 ? a - b : b - a)); return v[k % 2 === 0 && v.length > 3 ? 1 : 0]; };
  const all = boxes.map((l) => (l.length ? [0, 1, 2, 3].map((k) => edge(l, k)) : null)); if (!all[0] || !all[1]) return null;
  const [a, b] = all, top = Math.min(a[1], b[1]), bottom = Math.max(a[3], b[3]);
  const twin = Math.abs(a[0] - b[0]) < 0.02 && Math.abs(a[2] - b[2]) < 0.02;
  if (twin) a[0] = b[0] = Math.min(a[0], b[0]), a[2] = b[2] = Math.max(a[2], b[2]);
  const wide = Math.max(a[2] - a[0], b[2] - b[0]);
  const out = all.map(([l, , r]) => { const more = (wide - (r - l)) / 2; return [clamp(l - more - 0.02, 0, 0.25), clamp(top - 0.015, 0, 0.2), clamp(r + more + 0.02, 0.75, 1), clamp(bottom + 0.015, 0.8, 1)].map((v) => +v.toFixed(4)); });
  return out.every((o) => o[2] - o[0] > 0.95 && o[3] - o[1] > 0.95) ? null : out;
}
function spills(cv, c) { // 裁切線外面還有沒有東西
  const s = shrink(cv, 420), { w, hh, spots } = ink(s, RIM); free(s);
  return spots.filter(([x, y]) => x < c[0] * w - 1 || x > c[2] * w || y < c[1] * hh - 1 || y > c[3] * hh).length > 6;
}

// ───────── 夜讀
function isPhoto(cv, [x, y, w, hh]) { // 照片（保留原色）還是線稿、圖表、掃描的文字（可以反相）
  const s = canvasOf(40, 40), sx = s.getContext("2d", { willReadFrequently: true });
  sx.imageSmoothingEnabled = true; sx.drawImage(cv, x, y, w, hh, 0, 0, 40, 40);
  const d = sx.getImageData(0, 0, 40, 40).data; let white = 0, plain = 0;
  for (let p = 0; p < d.length; p += 4) { const hi = Math.max(d[p], d[p + 1], d[p + 2]), lo = Math.min(d[p], d[p + 1], d[p + 2]); if (hi - lo < 34) { plain++; if (lo > 205) white++; } }
  free(s); return !(white > 1600 * 0.45 && plain > 1600 * 0.8);
}
function nightify(cv, pics) { // 白底黑字變成深底淺字；彩色的字保持原本的色調；照片不反相，只調暗
  const W = cv.width, H = cv.height, c = cv.getContext("2d"), raw = canvasOf(W, H), { bg, fg } = THEMES.dark;
  raw.getContext("2d").drawImage(cv, 0, 0);
  const scan = pics.find((b) => b[2] * b[3] > W * H * 0.6), mask = scan ? photoMask(raw) : null; // 整頁一張圖＝掃描的書
  const photos = scan ? (mask === "all" ? [scan] : []) : pics.filter((b) => b[2] > 20 && b[3] > 20 && isPhoto(raw, b));
  const paint = (how, color) => { c.globalCompositeOperation = how; c.fillStyle = color; c.fillRect(0, 0, W, H); };
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1;
  paint("difference", "#fff"); c.globalCompositeOperation = "color"; c.drawImage(raw, 0, 0); paint("multiply", fg); paint("lighten", bg);
  c.globalCompositeOperation = "source-over";
  for (const [x, y, w, hh] of photos) { c.globalAlpha = 1; c.fillStyle = "#000"; c.fillRect(x, y, w, hh); c.globalAlpha = 0.8; c.drawImage(raw, x, y, w, hh, x, y, w, hh); }
  if (mask && mask !== "all") {
    const top = canvasOf(W, H), t = top.getContext("2d"); t.imageSmoothingEnabled = true; t.drawImage(mask, 0, 0, W, H);
    t.globalCompositeOperation = "source-in"; t.drawImage(raw, 0, 0);
    t.globalCompositeOperation = "source-atop"; t.fillStyle = "rgba(0,0,0,.2)"; t.fillRect(0, 0, W, H);
    c.globalAlpha = 1; c.drawImage(top, 0, 0); free(top); free(mask);
  }
  c.restore(); free(raw);
}
// 整頁掃描的書，照片和字都在同一張圖裡：自己找出哪些地方是照片，回傳一張小遮罩（沒有照片回傳 null、整頁都是照片回傳 "all"）。
// 文字的字距、行距之間一定會露出紙的顏色，照片則是一整片連在一起
function photoMask(raw) {
  const w = 320, hh = Math.round(raw.height / raw.width * w), N = w * hh, R = 5, s = canvasOf(w, hh), c = s.getContext("2d", { willReadFrequently: true });
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high"; c.drawImage(raw, 0, 0, w, hh);
  const img = c.getImageData(0, 0, w, hh), d = img.data, hist = new Map(), far = new Uint8Array(N).fill(99);
  // 紙的顏色：最多的那種淺色（不一定是白的，也有米色的紙）；其他佔了不少面積的淺色底也算
  for (let p = 0; p < d.length; p += 4) if (d[p] + d[p + 1] + d[p + 2] > 540) { const t = (d[p] >> 3 << 10) | (d[p + 1] >> 3 << 5) | (d[p + 2] >> 3); hist.set(t, (hist.get(t) || 0) + 1); }
  let most = 0, tint = 0x7fff; hist.forEach((v, t) => { if (v > most) { most = v; tint = t; } });
  const rgb = (t) => [t >> 10, (t >> 5) & 31, t & 31].map((v) => v * 8 + 4), paper = rgb(tint), also = [...hist].filter(([t, v]) => t !== tint && v > N * 0.04).map(([t]) => rgb(t));
  const isPaper = (p) => (d[p] > paper[0] - 24 && d[p + 1] > paper[1] - 24 && d[p + 2] > paper[2] - 24) || also.some((q) => Math.abs(d[p] - q[0]) < 20 && Math.abs(d[p + 1] - q[1]) < 20 && Math.abs(d[p + 2] - q[2]) < 20);
  const near = (i) => { // 上下左右
    const x = i % w, r = []; if (x) r.push(i - 1); if (x < w - 1) r.push(i + 1); if (i >= w) r.push(i - w); if (i < N - w) r.push(i + w); return r;
  };
  // far：離最近的紙幾格
  let bare = 0; for (let i = 0; i < N; i++) if (isPaper(i * 4)) { far[i] = 0; bare++; }
  if (bare < N * 0.2 || most < N * 0.08) { free(s); return "all"; } // 幾乎沒有露出紙，或是漸層的底：整頁當成一張照片
  for (let i = 0; i < N; i++) if (far[i]) far[i] = Math.min(far[i], i % w ? far[i - 1] + 1 : 99, i >= w ? far[i - w] + 1 : 99);
  for (let i = N - 1; i >= 0; i--) if (far[i]) far[i] = Math.min(far[i], (i + 1) % w ? far[i + 1] + 1 : 99, i < N - w ? far[i + w] + 1 : 99);
  const seen = new Uint8Array(N), keep = new Uint8Array(N); let any = false;
  for (let k = 0; k < N; k++) {
    if (seen[k] || far[k] <= R) continue;
    const blob = [k]; seen[k] = 1;
    for (let a = 0; a < blob.length; a++) for (const j of near(blob[a])) if (!seen[j] && far[j] > R) { seen[j] = 1; blob.push(j); }
    if (blob.length < N * 0.004) continue;
    // 單一顏色的色塊、圖表照樣反相；顏色有變化的才是照片
    const tone = new Map(); for (const i of blob) { const t = (d[i * 4] >> 5 << 6) | (d[i * 4 + 1] >> 5 << 3) | (d[i * 4 + 2] >> 5); tone.set(t, (tone.get(t) || 0) + 1); }
    const top = [...tone.values()].sort((a, b) => b - a);
    if (top[0] + (top[1] || 0) > blob.length * 0.7) continue;
    // 往外長回邊緣
    any = true; blob.forEach((i) => { keep[i] = 1; });
    for (let r = 0, a = 0; r < R; r++) for (const z = blob.length; a < z; a++) for (const j of near(blob[a])) if (!keep[j] && far[j]) { keep[j] = 1; blob.push(j); }
    let x0 = w, x1 = 0, y0 = hh, y1 = 0; for (const i of blob) { const x = i % w, y = (i - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const full = blob.length / ((x1 - x0 + 1) * (y1 - y0 + 1));
    if (full < 0.72 && blob.length > N * 0.25) { free(s); return "all"; } // 又大又不規則：分不清楚哪裡是紙，整頁調暗就好，不要弄得一塊一塊的
    if (full >= 0.72) for (let y = y0; y <= y1; y++) keep.fill(1, y * w + x0, y * w + x1 + 1); // 方形的照片：亮的地方（天空、白衣服）也算進去
  }
  if (!any) { free(s); return null; }
  // 被照片整個圍住的亮處也是照片
  const out = new Uint8Array(N), q = []; const visit = (i) => { if (!keep[i] && !out[i]) { out[i] = 1; q.push(i); } };
  for (let x = 0; x < w; x++) { visit(x); visit(N - 1 - x); } for (let y = 0; y < hh; y++) { visit(y * w); visit(y * w + w - 1); }
  for (let a = 0; a < q.length; a++) near(q[a]).forEach(visit);
  for (let i = 0; i < N; i++) d[i * 4 + 3] = out[i] ? 0 : 255;
  c.putImageData(img, 0, 0); return s;
}
