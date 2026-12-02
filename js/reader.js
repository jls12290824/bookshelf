// 沉浸式閱讀器：PDF（pdf.js）、EPUB（epub.js）、小羊說書（音檔＋文稿）
import { api } from "./data.js?v=27c148a870";
import { sfx, holdMusic } from "./sound.js?v=27c148a870";

const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
const LIBS = {
  pdf: [PDFJS + "pdf.min.js"],
  epub: ["https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js", "https://cdn.jsdelivr.net/npm/epubjs@0.3.93/dist/epub.min.js"],
};
const FONT_CSS = "https://fonts.googleapis.com/css2?family=LXGW+WenKai+TC:wght@400;700&family=Noto+Serif+TC:wght@400;700&family=Noto+Sans+TC:wght@400;700&display=swap";
const THEMES = {
  paper: { name: "羊皮紙", bg: "#f4ecd8", fg: "#4a3b2f" },
  white: { name: "亮白", bg: "#ffffff", fg: "#222222" },
  dark: { name: "夜讀", bg: "#1f1b17", fg: "#d8cfc2" },
};
const FONTS = {
  kai: { name: "霞鶩文楷", css: "'LXGW WenKai TC', serif" },
  serif: { name: "思源宋體", css: "'Noto Serif TC', serif" },
  sans: { name: "思源黑體", css: "'Noto Sans TC', sans-serif" },
};

const loaded = {};
function loadScript(src) {
  return (loaded[src] ||= new Promise((ok, fail) => {
    const s = document.createElement("script"); s.src = src; s.onload = ok;
    s.onerror = () => fail(new Error("無法載入閱讀元件，請確認網路連線")); document.head.append(s);
  }));
}
async function need(kind) { for (const s of LIBS[kind]) await loadScript(s); }

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v; else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v; else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
};
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); const m = Math.floor(s / 60); return `${m}:${String(s % 60).padStart(2, "0")}`; };

let current = null;

export async function openReader(book, { mode = "book" } = {}) {
  if (current) current.close();
  const prefs = { theme: api.prefs.get("theme", "paper"), font: api.prefs.get("font", "kai"), size: api.prefs.get("fontSize", 100) };
  const title = h("div", { class: "r-title" }, h("strong", {}, book.title), h("span", { class: "r-where" }, ""));
  const loadMsg = h("span", {}, "正在把書從書架上拿下來…");
  const body = h("div", { class: "r-body" }, h("div", { class: "r-loading" }, h("div", { class: "r-spinner" }), loadMsg));
  const bar = h("div", { class: "r-bar" });
  const side = h("aside", { class: "r-side", hidden: true });
  const progress = h("div", { class: "r-progress" }, h("span"));
  // 工具列可以收起來：點書頁中間、按「收起」都可以；收起後右上角留一個小按鈕叫回來
  const toggleChrome = (off = !root.classList.contains("chrome-off")) => root.classList.toggle("chrome-off", off);
  const hideBtn = h("button", { class: "r-btn r-hide", title: "收起工具列（點書頁中間也可以）", onclick: () => toggleChrome(true) }, "︿ 收起");
  const showBtn = h("button", { class: "r-show", title: "顯示工具列", "aria-label": "顯示工具列", onclick: () => toggleChrome(false) }, "☰");
  const root = h("div", { class: `reader theme-${prefs.theme}`, role: "dialog", "aria-label": "閱讀 " + book.title },
    h("header", { class: "r-top" },
      h("button", { class: "r-btn", title: "回到書架（Esc）", onclick: () => close() }, "← 書架"), title, bar, hideBtn),
    body, side, progress, showBtn);
  document.getElementById("reader-root").append(root);
  document.body.classList.add("noscroll");
  root.animate([{ opacity: 0, transform: "scale(.98)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: "ease-out" });
  sfx.open();

  const ctl = { book, root, body, bar, side, title, progress, prefs, cleanup: [], where: () => ({}), goto: () => {}, toggleChrome };
  const setWhere = (txt, pct) => {
    title.querySelector(".r-where").textContent = txt || "";
    if (pct != null) progress.firstChild.style.width = (pct * 100).toFixed(1) + "%";
  };
  ctl.setWhere = setWhere;
  ctl.onLoad = (p) => { loadMsg.textContent = "正在把書從書架上拿下來… " + Math.round(p * 100) + "%"; };

  const onKey = (e) => {
    if (e.target.closest && e.target.closest("textarea,input")) return;
    if (e.key === "Escape") { if (!side.hidden) side.hidden = true; else close(); }
    else if (ctl.key) ctl.key(e);
  };
  document.addEventListener("keydown", onKey);

  function close() {
    if (!current) return;
    current = null;
    document.removeEventListener("keydown", onKey);
    ctl.cleanup.forEach((f) => { try { f(); } catch {} });
    sfx.close();
    const a = root.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(.98)" }], { duration: 200, fill: "forwards" });
    a.onfinish = () => { root.remove(); document.body.classList.remove("noscroll"); window.dispatchEvent(new Event("reader-closed")); };
  }
  current = { close };

  try {
    if (mode === "audio") await audioReader(ctl);
    else if (/\.pdf$/i.test(book.file)) await pdfReader(ctl);
    else if (/\.epub$/i.test(book.file)) await epubReader(ctl);
    if (mode !== "audio") addNotesTools(ctl);
  } catch (e) {
    console.error(e);
    body.innerHTML = "";
    body.append(h("div", { class: "r-loading" }, "😢 這本書打不開：" + e.message));
  }
}

function themeButtons(ctl, onChange) {
  const sel = h("div", { class: "r-seg" }, Object.entries(THEMES).map(([k, t]) => h("button", {
    class: "r-swatch" + (ctl.prefs.theme === k ? " on" : ""), title: t.name, style: `--bg:${t.bg};--fg:${t.fg}`,
    onclick: (e) => {
      ctl.prefs.theme = k; api.prefs.set("theme", k);
      ctl.root.className = ctl.root.className.replace(/theme-\w+/, "theme-" + k);
      sel.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget));
      onChange && onChange(k); sfx.pencil();
    } }, "A")));
  return sel;
}

// ───────── PDF
async function pdfReader(ctl) {
  await need("pdf");
  const lib = window.pdfjsLib;
  lib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js";
  const src = await api.pdfSource(lib, ctl.book.file, ctl.onLoad);
  const task = lib.getDocument({ rangeChunkSize: 1 << 20, disableAutoFetch: true,
    cMapUrl: PDFJS + "cmaps/", cMapPacked: true, standardFontDataUrl: PDFJS + "standard_fonts/", ...src });
  ctl.cleanup.push(() => task.destroy());
  const doc = await task.promise;
  const n = doc.numPages;
  const first = await doc.getPage(1);
  const base = first.getViewport({ scale: 1 });
  const saved = api.progress.get(ctl.book.id);
  let zoom = api.prefs.get("pdfZoom:" + ctl.book.id, "fit");
  let curPage = saved && saved.page ? Math.min(saved.page, n) : 1;

  const scroller = h("div", { class: "pdf-scroll" });
  const pagesEl = h("div", { class: "pdf-pages" });
  scroller.append(pagesEl);
  ctl.body.innerHTML = ""; ctl.body.append(scroller);
  if (matchMedia("(pointer: coarse)").matches) scroller.addEventListener("click", (e) => {
    if (e.target.closest("a, button, input, textarea")) return;
    if (String(getSelection() || "").trim()) return;
    const r = scroller.getBoundingClientRect(), x = e.clientX - r.left;
    if (x > r.width * 0.25 && x < r.width * 0.75) ctl.toggleChrome();
  });

  const pages = [];
  for (let i = 1; i <= n; i++) {
    const p = h("div", { class: "pdf-page", "data-n": i }, h("span", { class: "pdf-num" }, i));
    pages.push(p); pagesEl.append(p);
  }
  const scaleNow = () => {
    const avail = Math.min(scroller.clientWidth - 24, 1100);
    const fit = avail / base.width;
    return zoom === "fit" ? fit : zoom === "page" ? Math.min(fit, (scroller.clientHeight - 24) / base.height) : zoom;
  };
  let scale = 1;
  const rendered = new Map(); // n -> {canvas, task}
  function layout() {
    scale = scaleNow();
    pages.forEach((p) => { p.style.width = base.width * scale + "px"; p.style.height = base.height * scale + "px"; });
    [...rendered.keys()].forEach(unrender);
    zoomLabel.textContent = Math.round(scale * 100) + "%";
    requestAnimationFrame(() => nearSet.forEach(render)); // 重新畫出目前看得到的頁面
  }
  const nearSet = new Set();
  function unrender(i) { // 釋放記憶體：取消渲染、清空 canvas
    const r = rendered.get(i); if (!r) return;
    r.task && r.task.cancel(); r.canvas.width = r.canvas.height = 0; r.canvas.remove(); rendered.delete(i);
  }
  async function render(i) {
    if (rendered.has(i)) return;
    const canvas = h("canvas"); const entry = { canvas, task: null }; rendered.set(i, entry);
    try {
      const page = await doc.getPage(i);
      if (rendered.get(i) !== entry) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: scale * dpr });
      canvas.width = vp.width; canvas.height = vp.height;
      pages[i - 1].append(canvas);
      entry.task = page.render({ canvasContext: canvas.getContext("2d"), viewport: vp });
      await entry.task.promise;
      page.cleanup();
    } catch (e) { if (e && e.name !== "RenderingCancelledException") console.warn(e); }
  }
  const near = new IntersectionObserver((ents) => {
    ents.forEach((e) => {
      const i = +e.target.dataset.n;
      if (e.isIntersecting) { nearSet.add(i); render(i); } else { nearSet.delete(i); unrender(i); }
    });
  }, { root: scroller, rootMargin: "120% 0px" });
  pages.forEach((p) => near.observe(p));
  ctl.cleanup.push(() => { near.disconnect(); [...rendered.keys()].forEach(unrender); doc.destroy(); });

  const save = debounce(() => api.progress.set(ctl.book.id, { page: curPage, pct: n > 1 ? (curPage - 1) / (n - 1) : 1 }), 400);
  const onScroll = () => {
    const mid = scroller.scrollTop + scroller.clientHeight * 0.35;
    let lo = 0, hi = n - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pages[m].offsetTop <= mid) lo = m; else hi = m - 1; }
    if (lo + 1 !== curPage) { curPage = lo + 1; pageInput.value = curPage; save(); }
    ctl.setWhere(`第 ${curPage} / ${n} 頁`, n > 1 ? (curPage - 1) / (n - 1) : 1);
  };
  scroller.addEventListener("scroll", onScroll, { passive: true });

  const go = (i, smooth) => {
    i = Math.max(1, Math.min(n, i));
    scroller.scrollTo({ top: pages[i - 1].offsetTop - 8, behavior: smooth ? "smooth" : "auto" });
    if (smooth) sfx.flip();
  };
  const pageInput = h("input", { class: "r-page", type: "number", min: 1, max: n, value: curPage,
    onchange: () => go(+pageInput.value, true) });
  const zoomLabel = h("span", { class: "r-zoom" }, "");
  const setZoom = (z) => {
    const keep = curPage; zoom = z; api.prefs.set("pdfZoom:" + ctl.book.id, z); layout(); go(keep);
  };
  ctl.bar.append(
    h("div", { class: "r-seg" },
      h("button", { class: "r-btn", title: "上一頁", onclick: () => go(curPage - 1, true) }, "‹"),
      pageInput, h("span", { class: "r-of" }, "/ " + n),
      h("button", { class: "r-btn", title: "下一頁", onclick: () => go(curPage + 1, true) }, "›")),
    h("div", { class: "r-seg" },
      h("button", { class: "r-btn", title: "縮小", onclick: () => setZoom(Math.max(0.3, scale / 1.15)) }, "－"),
      zoomLabel,
      h("button", { class: "r-btn", title: "放大", onclick: () => setZoom(Math.min(4, scale * 1.15)) }, "＋"),
      h("button", { class: "r-btn small", title: "符合寬度", onclick: () => setZoom("fit") }, "寬"),
      h("button", { class: "r-btn small", title: "整頁", onclick: () => setZoom("page") }, "頁")),
    themeButtons(ctl));

  // 目錄
  const outline = await doc.getOutline().catch(() => null);
  if (outline && outline.length) {
    const toc = async (items, depth = 0) => {
      const out = [];
      for (const it of items) {
        out.push(h("button", { class: "toc-item", style: `padding-left:${12 + depth * 14}px`, onclick: async () => {
          let dest = it.dest; if (typeof dest === "string") dest = await doc.getDestination(dest);
          if (dest) { go((await doc.getPageIndex(dest[0])) + 1, true); ctl.side.hidden = true; }
        } }, it.title));
        if (it.items && it.items.length && depth < 2) out.push(...(await toc(it.items, depth + 1)));
      }
      return out;
    };
    const items = await toc(outline);
    ctl.tocBtn = h("button", { class: "r-btn", title: "目錄", onclick: () => showSide(ctl, "目錄", items) }, "☰ 目錄");
    ctl.bar.prepend(ctl.tocBtn);
  }

  layout(); go(curPage); onScroll();
  const ro = new ResizeObserver(debounce(() => { if (zoom === "fit" || zoom === "page") { const k = curPage; layout(); go(k); } }, 200));
  ro.observe(scroller); ctl.cleanup.push(() => ro.disconnect());

  ctl.key = (e) => {
    if (["ArrowRight", "PageDown"].includes(e.key)) { e.preventDefault(); go(curPage + 1, true); }
    if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); go(curPage - 1, true); }
  };
  ctl.where = () => ({ page: curPage, label: `第 ${curPage} 頁` });
  ctl.goto = (w) => go(w.page, true);
}

// ───────── EPUB
async function epubReader(ctl) {
  await need("epub");
  const buf = await api.fetchFile(ctl.book.file, ctl.onLoad);
  const book = ePub(buf);
  ctl.cleanup.push(() => book.destroy());
  // 直排書常標成右到左翻頁：一律改成橫排、左到右
  await book.opened;
  if (book.package && book.package.metadata) book.package.metadata.direction = "ltr";
  const stage = h("div", { class: "epub-stage" });
  const prevBtn = h("button", { class: "epub-nav prev", "aria-label": "往前" }, "‹");
  const nextBtn = h("button", { class: "epub-nav next", "aria-label": "往後" }, "›");
  ctl.body.innerHTML = ""; ctl.body.append(prevBtn, stage, nextBtn);

  // iPhone（Safari）在 sandbox 沒有 allow-scripts 的 iframe 裡，不會執行我們掛上去的點擊／滑動事件，
  // 所以要開 allowScriptedContent；但書裡本身的 <script> 先全部拿掉，書檔不能執行任何程式
  book.spine.hooks.serialize.register((output, section) => {
    section.output = String(section.output || output).replace(/<script\b[\s\S]*?<\/script\s*>/gi, "").replace(/<script\b[^>]*\/>/gi, "");
  });
  // 用「捲動閱讀」：epub.js 0.3 的分頁模式在新版 Chrome 會算錯欄寬（跳章、版面爆寬），捲動模式穩定、手機也順手
  const rendition = book.renderTo(stage, { width: "100%", height: "100%", flow: "scrolled-doc", allowScriptedContent: true });
  const applyStyle = () => {
    const t = THEMES[ctl.prefs.theme], f = FONTS[ctl.prefs.font];
    rendition.themes.default({
      "html, body": { background: `${t.bg} !important`, color: `${t.fg} !important`, "font-family": `${f.css} !important`, "line-height": "1.85 !important", "writing-mode": "horizontal-tb !important", direction: "ltr !important" },
      // 欄寬用 px：有些書的封面頁把字級設成 0，用 em 的話整頁寬度會變成 0
      body: { "max-width": "680px !important", margin: "0 auto !important", padding: "28px 22px 80px !important", "box-sizing": "border-box !important" },
      "p, div, span, li": { "font-family": `${f.css} !important`, color: "inherit !important" },
      a: { color: "#b5655a !important" }, img: { "max-width": "100% !important", height: "auto !important" },
      // 捲動模式下頁面高度跟著內容走，封面常用的 height="100%" SVG 會縮成 0，改成依比例撐開
      svg: { display: "block !important", width: "100% !important", height: "auto !important", "max-width": "100% !important" },
    });
    rendition.themes.fontSize(ctl.prefs.size + "%");
  };
  // 手機：點畫面左 30%／右 30% 翻頁，中間不動；左右滑也可以（要明顯是橫向滑，才不會跟上下捲動搶）
  const touchUI = matchMedia("(pointer: coarse)").matches;
  rendition.hooks.content.register((contents) => {
    contents.addStylesheet(FONT_CSS);
    const doc = contents.document;
    let x0 = null, y0 = null;
    doc.addEventListener("touchstart", (e) => { x0 = e.changedTouches[0].clientX; y0 = e.changedTouches[0].clientY; }, { passive: true });
    doc.addEventListener("touchend", (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? next : prev)();
    });
    if (touchUI) doc.addEventListener("click", (e) => {
      if (e.target.closest && e.target.closest("a")) return;
      const sel = contents.window.getSelection();
      if (sel && String(sel).trim()) return; // 正在選字畫重點
      const w = contents.window.innerWidth, x = e.clientX;
      if (x < w * 0.3) prev(); else if (x > w * 0.7) next(); else ctl.toggleChrome();
    });
    contents.document.addEventListener("keydown", (e) => ctl.key && ctl.key(e));
    // 章末放「下一章」按鈕：接在文字後面、跟著一起捲動，不會蓋到字（最後一章不放）
    if (contents.sectionIndex != null && contents.sectionIndex < book.spine.length - 1) {
      const btn = doc.createElement("button");
      btn.textContent = "下一章 ›";
      btn.setAttribute("style", "display:block;margin:48px auto 8px;padding:10px 30px;font:inherit;font-size:16px;color:inherit;background:transparent;border:2px solid currentColor;border-radius:99px;cursor:pointer;opacity:.8");
      btn.addEventListener("click", (e) => { e.stopPropagation(); nextChapter(); });
      doc.body.append(btn);
    }
  });
  applyStyle();
  const saved = api.progress.get(ctl.book.id);
  await rendition.display(saved && saved.cfi ? saved.cfi : undefined);

  // 翻頁＝往下捲一個畫面；捲到章末就翻到下一章（有翻頁動畫）
  const box = () => stage.querySelector(".epub-container");
  const turn = (dir) => {
    stage.classList.remove("turn-next", "turn-prev"); void stage.offsetWidth;
    stage.classList.add(dir > 0 ? "turn-next" : "turn-prev"); sfx.flip();
  };
  const next = () => {
    const c = box();
    if (c && c.scrollTop + c.clientHeight < c.scrollHeight - 8) { c.scrollBy({ top: c.clientHeight * 0.88, behavior: "smooth" }); sfx.flip(); }
    else if (here && !here.atEnd) { turn(1); rendition.next().then(() => box() && (box().scrollTop = 0)); }
  };
  const nextChapter = () => { if (here && !here.atEnd) { turn(1); rendition.next().then(() => box() && (box().scrollTop = 0)); } };
  const prev = () => {
    const c = box();
    if (c && c.scrollTop > 8) { c.scrollBy({ top: -c.clientHeight * 0.88, behavior: "smooth" }); sfx.flip(); }
    else if (here && !here.atStart) { turn(-1); rendition.prev(); }
  };
  prevBtn.onclick = prev; nextBtn.onclick = next;

  // 第一次在手機上看 EPUB：提示怎麼翻頁
  if (touchUI && !api.prefs.get("epubHint2", false)) {
    api.prefs.set("epubHint2", true);
    const tip = h("div", { class: "epub-hint" }, "點左右兩側翻頁　·　點中間收起工具列");
    stage.append(tip); setTimeout(() => tip.remove(), 4200);
  }

  let toc = [], here = null, pct = saved ? saved.pct || 0 : 0;
  const chapterOf = (href) => {
    const clean = (s) => (s || "").split("#")[0].split("/").pop();
    const flat = []; const walk = (it) => it.forEach((x) => { flat.push(x); x.subitems && walk(x.subitems); }); walk(toc);
    const hit = flat.find((x) => clean(x.href) === clean(href)); return hit ? hit.label.trim() : "";
  };
  rendition.on("relocated", (loc) => {
    here = loc;
    if (book.locations.length()) pct = book.locations.percentageFromCfi(loc.start.cfi);
    const ch = chapterOf(loc.start.href);
    ctl.setWhere(`${ch}${book.locations.length() ? "　" + Math.round(pct * 100) + "%" : ""}`, pct);
    api.progress.set(ctl.book.id, { cfi: loc.start.cfi, pct: Math.max(pct, 0.006) });
  });
  book.loaded.navigation.then((nav) => {
    toc = nav.toc || [];
    const items = [];
    const walk = (list, d) => list.forEach((x) => {
      items.push(h("button", { class: "toc-item", style: `padding-left:${12 + d * 14}px`,
        onclick: () => { rendition.display(x.href); sfx.flip(); ctl.side.hidden = true; } }, x.label.trim()));
      if (x.subitems && d < 2) walk(x.subitems, d + 1);
    });
    walk(toc, 0);
    if (items.length) ctl.bar.prepend(h("button", { class: "r-btn", title: "目錄", onclick: () => showSide(ctl, "目錄", items) }, "☰ 目錄"));
  });
  // 計算全書位置（用來顯示百分比），大檔在背景慢慢算
  if (buf.byteLength < 6e6) setTimeout(() => book.locations.generate(1200).then(() => here && rendition.reportLocation()).catch(() => {}), 800);

  const sizeLabel = h("span", { class: "r-zoom" }, ctl.prefs.size + "%");
  const setSize = (d) => { ctl.prefs.size = Math.max(70, Math.min(200, ctl.prefs.size + d)); api.prefs.set("fontSize", ctl.prefs.size); sizeLabel.textContent = ctl.prefs.size + "%"; applyStyle(); };
  const fontSel = h("select", { class: "r-select", title: "字體", onchange: (e) => { ctl.prefs.font = e.target.value; api.prefs.set("font", e.target.value); applyStyle(); } },
    Object.entries(FONTS).map(([k, f]) => h("option", { value: k, selected: ctl.prefs.font === k }, f.name)));
  ctl.bar.append(
    h("div", { class: "r-seg" }, h("button", { class: "r-btn", title: "字變小", onclick: () => setSize(-10) }, "A−"), sizeLabel,
      h("button", { class: "r-btn", title: "字變大", onclick: () => setSize(10) }, "A＋"), fontSel),
    themeButtons(ctl, applyStyle));

  // 捲動閱讀只在「寬度」改變時重排（例如手機轉向）；高度變了不用管。
  // epub.js 重排會先清掉畫面，若還沒記下位置就不會自己畫回來，所以這裡補畫
  let lastW = ctl.body.clientWidth;
  const ro = new ResizeObserver(debounce(() => {
    const w = ctl.body.clientWidth;
    if (!w || Math.abs(w - lastW) < 2) return;
    lastW = w;
    const at = here && here.start ? here.start.cfi : saved && saved.cfi;
    rendition.resize();
    if (!rendition.location || !rendition.location.start) rendition.display(at || undefined);
  }, 250));
  ro.observe(ctl.body); ctl.cleanup.push(() => ro.disconnect());
  ctl.key = (e) => {
    if (["ArrowRight", "PageDown", " "].includes(e.key)) { e.preventDefault(); next(); }
    if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); prev(); }
    if (e.key === "Escape" && e.target.ownerDocument !== document) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  };
  ctl.where = () => ({ cfi: here && here.start.cfi, label: chapterOf(here && here.start.href) || `約 ${Math.round(pct * 100)}%` });
  ctl.goto = (w) => { rendition.display(w.cfi); sfx.flip(); };
}

// ───────── 小羊說書：音檔＋文稿
async function audioReader(ctl) {
  const b = ctl.book;
  const audio = h("audio", { preload: "metadata" });
  const saved = api.progress.get(b.id + ":audio");
  const playBtn = h("button", { class: "a-play", "aria-label": "播放" }, "▶");
  const seek = h("input", { class: "a-seek", type: "range", min: 0, max: 1000, value: 0 });
  const tNow = h("span", {}, "0:00"), tAll = h("span", {}, "--:--");
  const rates = [1, 1.25, 1.5, 2, 0.8];
  let ri = api.prefs.get("audioRate", 0);
  const rateBtn = h("button", { class: "r-btn small" }, rates[ri] + "×");
  const text = h("div", { class: "a-text" }, "文稿載入中…");
  ctl.body.innerHTML = "";
  ctl.body.append(h("div", { class: "audio-wrap" },
    h("div", { class: "a-card" },
      h("div", { class: "a-badge" }, "🎧 小羊說書"),
      h("h2", { class: "a-title" }, b.title), b.author ? h("div", { class: "a-author" }, b.author) : null,
      h("div", { class: "a-controls" },
        h("button", { class: "r-btn", title: "倒退 15 秒", onclick: () => (audio.currentTime -= 15) }, "↺15"),
        playBtn,
        h("button", { class: "r-btn", title: "快轉 15 秒", onclick: () => (audio.currentTime += 15) }, "15↻")),
      h("div", { class: "a-time" }, tNow, seek, tAll),
      h("div", { class: "a-rate" }, "速度 ", rateBtn)),
    h("div", { class: "a-paper" }, h("h3", {}, "說書文稿"), text)));
  ctl.bar.append(themeButtons(ctl));
  audio.playbackRate = rates[ri];
  rateBtn.onclick = () => { ri = (ri + 1) % rates.length; api.prefs.set("audioRate", ri); audio.playbackRate = rates[ri]; rateBtn.textContent = rates[ri] + "×"; };
  playBtn.onclick = () => (audio.paused ? audio.play() : audio.pause());
  audio.onplay = () => { playBtn.textContent = "❚❚"; playBtn.classList.add("on"); holdMusic(true); };
  audio.onpause = () => { playBtn.textContent = "▶"; playBtn.classList.remove("on"); holdMusic(false); };
  audio.onloadedmetadata = () => { tAll.textContent = fmtTime(audio.duration); if (saved && saved.time) audio.currentTime = saved.time; };
  const save = debounce(() => api.progress.set(b.id + ":audio", { time: audio.currentTime, pct: audio.currentTime / (audio.duration || 1) }), 1000);
  audio.ontimeupdate = () => {
    tNow.textContent = fmtTime(audio.currentTime);
    if (audio.duration) { seek.value = (audio.currentTime / audio.duration) * 1000; ctl.setWhere(fmtTime(audio.currentTime) + " / " + fmtTime(audio.duration), audio.currentTime / audio.duration); }
    save();
  };
  seek.oninput = () => audio.duration && (audio.currentTime = (seek.value / 1000) * audio.duration);
  let closed = false;
  ctl.cleanup.push(() => { closed = true; audio.pause(); holdMusic(false); if (audio.src.startsWith("blob:")) URL.revokeObjectURL(audio.src); audio.removeAttribute("src"); });
  // 音檔來源（Google 版要先下載，顯示進度）
  playBtn.disabled = true;
  api.mediaSrc(b.audio, (p) => (tAll.textContent = "下載 " + Math.round(p * 100) + "%")).then((src) => {
    if (closed) { if (src.startsWith("blob:")) URL.revokeObjectURL(src); return; }
    audio.src = src; playBtn.disabled = false;
  }).catch((e) => { tAll.textContent = "--:--"; text.textContent = "音檔載入失敗：" + e.message; });
  ctl.key = (e) => {
    if (e.key === " ") { e.preventDefault(); playBtn.click(); }
    if (e.key === "ArrowRight") audio.currentTime += 15;
    if (e.key === "ArrowLeft") audio.currentTime -= 15;
  };
  if (b.transcript) {
    const t = await api.fetchText(b.transcript);
    // 文稿是一句一行的口語稿，合併成段落比較好讀
    const paras = []; let buf = "";
    t.replace(/^﻿/, "").split(/\r?\n/).forEach((line) => {
      line = line.trim();
      if (!line) { if (buf) paras.push(buf), (buf = ""); return; }
      buf += (buf && !/[，。！？、：；」』]$/.test(buf) ? "，" : "") + line;
      if (buf.length > 140) paras.push(buf + "。"), (buf = "");
    });
    if (buf) paras.push(buf);
    text.innerHTML = ""; paras.forEach((p) => text.append(h("p", {}, p)));
  } else text.textContent = "這本沒有文稿。";
}

// ───────── 側邊欄、書籤筆記
function showSide(ctl, title, items) {
  ctl.side.innerHTML = "";
  ctl.side.append(h("div", { class: "side-head" }, h("strong", {}, title), h("button", { class: "r-btn small", onclick: () => (ctl.side.hidden = true) }, "✕")), ...items.filter(Boolean));
  ctl.side.hidden = false;
  ctl.side.animate([{ transform: "translateX(-30px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 220, easing: "ease-out" });
}

function addNotesTools(ctl) {
  const id = ctl.book.id;
  const render = () => {
    const notes = api.notes.get(id);
    const input = h("textarea", { class: "note-input", rows: 3, placeholder: "在這裡寫下想法（可以留空，只當書籤）" });
    const list = notes.map((nt, i) => h("div", { class: "note" },
      h("button", { class: "note-where", onclick: () => { ctl.goto(nt.where); ctl.side.hidden = true; } }, "🔖 " + nt.where.label),
      nt.text ? h("p", { class: "note-text" }, nt.text) : null,
      h("div", { class: "note-foot" }, h("span", {}, new Date(nt.at).toLocaleDateString("zh-TW")),
        h("button", { class: "note-del", onclick: () => { const l = api.notes.get(id); l.splice(i, 1); api.notes.set(id, l); render(); } }, "刪除"))));
    showSide(ctl, `書籤與筆記（${notes.length}）`, [
      h("div", { class: "note-new" }, input,
        h("button", { class: "btn primary small", onclick: () => {
          const l = api.notes.get(id); l.unshift({ where: ctl.where(), text: input.value.trim(), at: Date.now() });
          api.notes.set(id, l); sfx.pencil(); render();
        } }, "＋ 在這裡加書籤")),
      ...list,
      notes.length ? h("button", { class: "btn ghost small export", onclick: () => exportMd(ctl.book, notes) }, "⤓ 匯出成 Markdown") : null,
    ]);
  };
  ctl.bar.append(h("button", { class: "r-btn", title: "書籤與筆記", onclick: render }, "🔖 筆記"));
}

function exportMd(book, notes) {
  const md = [`# 《${book.title}》讀書筆記`, book.author ? `作者：${book.author}` : "", "",
    ...notes.slice().reverse().map((n) => `## ${n.where.label}\n\n${n.text || "（書籤）"}\n\n<sub>${new Date(n.at).toLocaleString("zh-TW")}</sub>\n`)].join("\n");
  const a = h("a", { href: URL.createObjectURL(new Blob([md], { type: "text/markdown" })), download: `${book.title}-筆記.md` });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
