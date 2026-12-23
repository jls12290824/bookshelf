// 沉浸式閱讀器：外框和工具列、EPUB（epub.js）、小羊說書（音檔＋文稿）；PDF 在 pdfview.js
import { api } from "./data.js?v=d222cc2bac";
import { sfx, holdMusic } from "./sound.js?v=d222cc2bac";
import { exportMd } from "./notes.js?v=d222cc2bac";
import { h, debounce, fmtTime, need, FONT_CSS, THEMES, FONTS, isTouch, barBtn, themeRow, typeRows, firstChar, charTop, holdChar } from "./reader-kit.js?v=d222cc2bac";
import { pdfReader } from "./pdfview.js?v=d222cc2bac";

let current = null;

export async function openReader(book, { mode = "book", jump = null } = {}) {
  if (current) current.close();
  const prefs = { theme: api.prefs.get("theme", "paper"), font: api.prefs.get("font", "kai"), size: api.prefs.get("fontSize", 100) };
  const title = h("div", { class: "r-title" }, h("strong", {}, book.title), h("span", { class: "r-where" }, ""));
  const loadMsg = h("span", {}, "正在把書從書架上拿下來…");
  const body = h("div", { class: "r-body" }, h("div", { class: "r-loading" }, h("div", { class: "r-spinner" }), loadMsg));
  const bar = h("div", { class: "r-bar" });
  const side = h("aside", { class: "r-side", hidden: true });
  const progress = h("div", { class: "r-progress" }, h("span"));
  // 字級、底色這些設定：螢幕夠寬就直接排在工具列上；不夠寬就收進「Aa」，按了才打開
  const set = h("div", { class: "r-set", role: "group", "aria-label": "閱讀設定" });
  const openSet = (on) => { set.classList.toggle("open", on); aaBtn.setAttribute("aria-expanded", on); };
  const aaBtn = h("button", { class: "r-btn r-aa", title: "字級、底色等設定", "aria-label": "字級、底色等設定", "aria-expanded": "false", onclick: () => openSet(!set.classList.contains("open")) }, "Aa");
  // 工具列可以收起來：點書頁中間、按「收起」都可以；收起後右上角留一個小按鈕叫回來
  const toggleChrome = (off = !root.classList.contains("chrome-off")) => { openSet(false); root.classList.toggle("chrome-off", off); };
  const hideBtn = barBtn("︿", "收起", () => toggleChrome(true), { title: "收起工具列（點書頁中間也可以）" });
  const showBtn = h("button", { class: "r-show", title: "顯示工具列", "aria-label": "顯示工具列", onclick: () => toggleChrome(false) }, "☰");
  const root = h("div", { class: `reader theme-${prefs.theme}`, role: "dialog", "aria-label": "閱讀 " + book.title },
    h("header", { class: "r-top" }, barBtn("←", "書架", () => close(), { title: "回到書架（Esc）" }), title, set, bar, hideBtn),
    body, side, progress, showBtn);
  document.getElementById("reader-root").append(root);
  document.body.classList.add("noscroll");
  root.animate([{ opacity: 0, transform: "scale(.98)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: "ease-out" });
  sfx.open();

  const ctl = { book, root, body, bar, set, side, title, progress, prefs, cleanup: [], where: () => ({}), goto: () => {}, toggleChrome, closeSet: () => openSet(false) };
  // 設定面板開著時點書頁：只把面板關掉，不要順便翻頁
  let shut = -1e9;
  ctl.outside = () => { if (set.classList.contains("open")) { openSet(false); shut = performance.now(); } };
  ctl.tapOk = () => performance.now() - shut > 500;
  root.addEventListener("pointerdown", (e) => { if (!e.target.closest(".r-set, .r-aa")) ctl.outside(); }, true);
  ctl.hint = (text, ms = 4200) => { const tip = h("div", { class: "r-hint", style: `animation-duration:${ms}ms` }, text); root.append(tip); setTimeout(() => tip.remove(), ms); };
  ctl.say = (text) => { loadMsg.textContent = text; };
  const setWhere = (txt, pct) => {
    title.querySelector(".r-where").textContent = txt || "";
    if (pct != null) progress.firstChild.style.width = (pct * 100).toFixed(1) + "%";
  };
  ctl.setWhere = setWhere;
  ctl.onLoad = (p) => { loadMsg.textContent = "正在把書從書架上拿下來… " + Math.round(p * 100) + "%"; };

  const onKey = (e) => {
    if (e.target.closest && e.target.closest("textarea,input")) return;
    if (ctl.zoomed) { if (e.key === "Escape") ctl.zoomed(); return; } // 正在看放大的圖
    if (e.key === "Escape") { if (set.classList.contains("open")) openSet(false); else if (!side.hidden) side.hidden = true; else close(); }
    else if (ctl.key) ctl.key(e);
  };
  document.addEventListener("keydown", onKey);

  function close() {
    if (!current) return;
    current = null;
    document.removeEventListener("keydown", onKey);
    ctl.release && ctl.release();
    ctl.cleanup.forEach((f) => { try { f(); } catch {} });
    sfx.close();
    const a = root.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(.98)" }], { duration: 200, fill: "forwards" });
    a.onfinish = () => { root.remove(); if (!current) document.body.classList.remove("noscroll"); window.dispatchEvent(new Event("reader-closed")); };
  }
  current = { close };

  try {
    if (mode === "audio") await audioReader(ctl);
    else if (/\.pdf$/i.test(book.file)) await pdfReader(ctl, showSide);
    else if (/\.epub$/i.test(book.file)) await epubReader(ctl);
    if (mode !== "audio") { addNotesTools(ctl); bar.append(aaBtn); }
    if (jump && mode !== "audio") ctl.goto(jump); // 從筆記面板點進來：跳到那則筆記的位置
  } catch (e) {
    console.error(e);
    body.innerHTML = "";
    body.append(h("div", { class: "r-loading" }, "😢 這本書打不開：" + e.message));
  }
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
  const touchUI = isTouch();
  rendition.hooks.content.register((contents) => {
    contents.addStylesheet(FONT_CSS);
    const doc = contents.document;
    let x0 = null, y0 = null;
    // 書頁在另一個小框裡，外面收不到這裡的動作：點書頁要關掉設定面板、使用者一捲動就不要再拉住位置
    doc.addEventListener("pointerdown", () => ctl.outside(), { passive: true });
    ["wheel", "touchstart", "pointerdown", "keydown"].forEach((k) => doc.addEventListener(k, () => ctl.release && ctl.release(), { passive: true }));
    doc.addEventListener("touchstart", (e) => { x0 = e.changedTouches[0].clientX; y0 = e.changedTouches[0].clientY; }, { passive: true });
    doc.addEventListener("touchend", (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? next : prev)();
    });
    if (touchUI) doc.addEventListener("click", (e) => {
      if (!ctl.tapOk() || (e.target.closest && e.target.closest("a"))) return;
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
  const box = () => stage.querySelector(".epub-container"), pageDoc = () => (rendition.getContents()[0] || {}).document;
  const frameTop = () => { const w = pageDoc() && pageDoc().defaultView, f = w && w.frameElement; return f ? f.getBoundingClientRect().top : null; }; // 換章、關書的瞬間沒有書頁
  // 字體是慢慢載入的，載入時整章會重排：把畫面最上面那個字拉住一下，不然會跳到別段
  const tell = () => { if (box()) rendition.reportLocation(); }; // 畫面被拉動過：更新章名和進度
  const holdTop = () => {
    const c = box(); if (!c || !pageDoc()) return;
    holdChar(ctl, box, () => firstChar(pageDoc().body, c.getBoundingClientRect().top - frameTop()), (ch) => { const y = charTop(ch), t = frameTop(); return y == null || t == null ? null : y + t; }, { after: tell });
  };
  // epub.js 跳過去的當下，書頁常常還沒長到該有的高度，會捲不到：自己盯著要去的那個字，一路拉到畫面最上面
  const pin = (topOf, gap) => {
    const c = box(), top = () => { const t = frameTop(), y = topOf(); return t == null || y == null ? null : y + t; };
    if (c && top() != null) holdChar(ctl, box, () => true, top, { want: c.getBoundingClientRect().top + gap, after: tell, ms: 6000 });
  };
  const goCfi = async (cfi) => {
    ctl.release && ctl.release();
    await rendition.display(cfi);
    let r = null; try { r = rendition.getRange(cfi); } catch {}
    const node = r && r.startContainer, el = node && (node.nodeType === 3 ? node.parentElement : node);
    if (el) pin(() => (node.isConnected ? charTop({ node, at: r.startOffset }) ?? el.getBoundingClientRect().top : null), 0);
  };
  // 點目錄。有些書的目錄檔放在別的資料夾，路徑跟內文對不起來：改用檔名找
  const fileOf = (s) => { const f = (s || "").split("#")[0].split("/").pop(); try { return decodeURIComponent(f); } catch { return f; } };
  const goToc = async (href) => {
    ctl.release && ctl.release(); sfx.flip();
    const [file, id] = href.split("#"), s = book.spine.get(file) || book.spine.spineItems.find((x) => fileOf(x.href) === fileOf(file));
    await rendition.display(s ? s.href + (id ? "#" + id : "") : href);
    let el = id && pageDoc() && pageDoc().getElementById(decodeURIComponent(id)); if (!el) return;
    if (!el.getClientRects().length) el = el.parentElement; // 看不見的記號：以它所在的段落為準
    pin(() => (el.isConnected ? el.getBoundingClientRect().top : null), 14); // 標題停在畫面最上面
  };
  await (saved && saved.cfi ? goCfi(saved.cfi).catch((e) => { console.warn(e); return rendition.display(); }) : rendition.display()); // 記下的位置找不到（換過檔案）就從頭開始

  // 翻頁＝往下捲一個畫面；捲到章末就翻到下一章（有翻頁動畫）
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
    api.prefs.set("epubHint2", true); ctl.hint("點左右兩側翻頁　·　點中間收起工具列");
  }

  let here = null, pct = saved ? saved.pct || 0 : 0;
  const inFile = new Map(); // 檔名 → 這個檔案裡有哪幾章
  const chapter = () => {
    if (!here) return "";
    for (let i = here.start.index; i >= 0; i--) { // 一章拆成好幾個檔案時，後面的檔案不在目錄裡：往前找
      const list = inFile.get(fileOf((book.spine.get(i) || {}).href)); if (!list) continue;
      let hit = i < here.start.index ? list[list.length - 1] : list[0];
      const c = box();
      if (i === here.start.index && list.length > 1 && pageDoc() && c) { // 好幾章放在同一個檔案裡：看畫面上是哪一章
        const line = c.getBoundingClientRect().top + c.clientHeight * 0.35 - frameTop();
        for (const x of list) { const el = pageDoc().getElementById(decodeURIComponent(x.href.split("#")[1] || "")); if (el && el.getBoundingClientRect().top <= line) hit = x; }
      }
      return hit.label.trim();
    }
    return "";
  };
  // 讀到全書的幾成：每一章用檔案大小當比重，再加上這一章捲到哪裡。開書馬上就有，很大的書也算得出來
  const zip = book.archive && book.archive.zip;
  const weight = book.spine.spineItems.map((s) => {
    const f = zip && zip.file(decodeURIComponent(s.url || "").replace(/^\//, "")); return (f && f._data && f._data.uncompressedSize) || 1000;
  });
  const total = weight.reduce((a, b) => a + b, 0) || 1;
  const howFar = (i) => {
    const c = box(), room = c ? c.scrollHeight - c.clientHeight : 0, last = i >= weight.length - 1;
    const part = room > 8 ? Math.min(1, c.scrollTop / room) : last ? 1 : 0;
    return (weight.slice(0, i).reduce((a, b) => a + b, 0) + (weight[i] || 0) * part) / total;
  };
  rendition.on("relocated", (loc) => {
    here = loc; pct = howFar(loc.start.index);
    const ch = chapter();
    ctl.setWhere(`${ch}　${Math.round(pct * 100)}%`, pct);
    api.progress.set(ctl.book.id, { cfi: loc.start.cfi, pct: Math.max(pct, 0.006) });
  });
  book.loaded.navigation.then((nav) => {
    const items = [];
    const walk = (list, d) => list.forEach((x) => {
      const f = fileOf(x.href); inFile.has(f) ? inFile.get(f).push(x) : inFile.set(f, [x]);
      items.push(h("button", { class: "toc-item", style: `padding-left:${12 + d * 14}px`,
        onclick: () => { ctl.side.hidden = true; goToc(x.href).catch(console.warn); } }, x.label.trim()));
      if (x.subitems && d < 2) walk(x.subitems, d + 1);
    });
    walk(nav.toc || [], 0);
    if (items.length) ctl.bar.prepend(barBtn("☰", "目錄", () => showSide(ctl, "目錄", items)));
  });
  const restyle = () => { holdTop(); applyStyle(); }; // 換字級、字體
  ctl.set.append(...typeRows(ctl, restyle), themeRow(ctl, applyStyle));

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
  ctl.where = () => ({ cfi: here && here.start.cfi, label: chapter() || `約 ${Math.round(pct * 100)}%` });
  ctl.goto = (w) => { sfx.flip(); goCfi(w.cfi).catch(console.warn); };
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
  ctl.bar.append(themeRow(ctl));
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
  ctl.bar.append(barBtn("🔖", "筆記", render, { title: "書籤與筆記" }));
}
