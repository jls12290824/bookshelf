// 沉浸式閱讀器：外框和工具列、EPUB（epub.js）、小羊說書（音檔＋文稿）；PDF 在 pdfview.js
import { api } from "./data.js?v=ba22a7188e";
import { sfx, holdMusic } from "./sound.js?v=ba22a7188e";
import { exportMd, spotOf } from "./notes.js?v=ba22a7188e";
import { h, debounce, fmtTime, need, FONT_CSS, THEMES, FONTS, LEAD, sideOf, isTouch, barBtn, themeRow, typeRows, firstChar, charTop, holdChar, chapterLevel } from "./reader-kit.js?v=ba22a7188e";
import { pdfReader } from "./pdfview.js?v=ba22a7188e";
import { markTools } from "./marks.js?v=ba22a7188e";
import { findTools } from "./find.js?v=ba22a7188e";
import { plainText, lineTop } from "./textfind.js?v=ba22a7188e";

let current = null;

export async function openReader(book, { mode = "book", jump = null, find = null } = {}) {
  if (current) current.close();
  const prefs = { theme: api.prefs.get("theme", "paper"), font: api.prefs.get("font", "kai"), size: api.prefs.get("fontSize", 100), lead: api.prefs.get("lead", 1), side: api.prefs.get("side", 1) };
  const title = h("div", { class: "r-title" }, h("strong", {}, book.title), h("span", { class: "r-where" }, ""));
  const loadMsg = h("span", {}, "正在把書從書架上拿下來…");
  const body = h("div", { class: "r-body" }, h("div", { class: "r-loading" }, h("div", { class: "r-spinner" }), loadMsg));
  const bar = h("div", { class: "r-bar" });
  const side = h("aside", { class: "r-side", hidden: true });
  const progress = h("div", { class: "r-progress" }, h("span"));
  const foot = h("footer", { class: "r-foot", hidden: mode === "audio" }, h("span", { class: "rf-where" }), h("span", { class: "rf-left" }));
  // 字級、底色這些設定：螢幕夠寬就直接排在工具列上，少用的收在「Aa」裡；螢幕不夠寬就全部收進「Aa」
  const set = h("div", { class: "r-set", role: "group", "aria-label": "閱讀設定" }), more = h("div", { class: "r-more" });
  const openSet = (on) => { set.classList.toggle("open", on); aaBtn.setAttribute("aria-expanded", on); };
  const aaBtn = h("button", { class: "r-btn r-aa", title: "字級、底色等設定", "aria-label": "字級、底色等設定", "aria-expanded": "false", onclick: () => openSet(!set.classList.contains("open")) }, "Aa");
  // 工具列可以收起來：點書頁中間、按「收起」都可以；收起後右上角留一個小按鈕叫回來
  const toggleChrome = (off = !root.classList.contains("chrome-off")) => { openSet(false); root.classList.toggle("chrome-off", off); };
  const hideBtn = barBtn("︿", "收起", () => toggleChrome(true), { class: "r-btn r-hide", title: "收起工具列（點書頁中間也可以）" });
  const showBtn = h("button", { class: "r-show", title: "顯示工具列", "aria-label": "顯示工具列", onclick: () => toggleChrome(false) }, "☰");
  const root = h("div", { class: `reader theme-${prefs.theme}`, role: "dialog", "aria-label": "閱讀 " + book.title },
    h("header", { class: "r-top" }, barBtn("←", "書架", () => close(), { title: "回到書架（Esc）" }), title, set, bar, hideBtn),
    body, foot, side, progress, showBtn);
  document.getElementById("reader-root").append(root);
  document.body.classList.add("noscroll");
  root.animate([{ opacity: 0, transform: "scale(.98)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: "ease-out" });
  sfx.open();

  const ctl = { book, root, body, bar, side, title, progress, prefs, cleanup: [], where: () => ({}), goto: () => {}, toggleChrome, closeSet: () => openSet(false) };
  ctl.rows = (main, extra = []) => { more.replaceChildren(...extra); set.replaceChildren(...main, more); aaBtn.classList.toggle("always", extra.length > 0); };
  // 面板、小工具列開著時點書頁，或是點一下取消選字：只做這件事，不要順便翻頁
  let shut = -1e9; ctl.unpicked = -1e9;
  ctl.outside = () => {
    if (set.classList.contains("open")) { openSet(false); shut = performance.now(); }
    if (ctl.marks && ctl.marks.shut()) shut = performance.now();
  };
  ctl.tapOk = () => performance.now() - Math.max(shut, ctl.unpicked) > 500;
  root.addEventListener("pointerdown", (e) => { if (!e.target.closest(".r-set, .r-aa, .r-pick")) ctl.outside(); }, true);
  ctl.hint = (text, ms = 4200) => { const tip = h("div", { class: "r-hint", style: `animation-duration:${ms}ms` }, text); root.append(tip); setTimeout(() => tip.remove(), ms); };
  ctl.say = (text) => { loadMsg.textContent = text; };
  const setWhere = (txt, pct) => {
    title.querySelector(".r-where").textContent = foot.firstChild.textContent = txt || "";
    if (pct != null) progress.firstChild.style.width = (pct * 100).toFixed(1) + "%";
  };
  ctl.setWhere = setWhere;
  // 從關係圖譜過來翻一下那一段，不算讀到那裡；接著往下讀了好幾頁，才開始記進度
  let peeks = find ? 8 : 0; ctl.peek = !!find;
  ctl.save = (v) => { if (peeks > 0 && --peeks) return; ctl.moved = true; api.progress.set(book.id, v); };
  /** 上次讀到哪裡。剛打開書櫃就開書的話，先等別台裝置的進度同步過來；書檔下載的時候就在等了，通常不用多等 */
  ctl.saved = async () => { await api.sync.settled(8000); if (ctl.closed) throw new Error("還沒打開就關掉了"); return (ctl.was = api.progress.get(book.id)); };
  ctl.onLoad = (p) => { loadMsg.textContent = "正在把書從書架上拿下來… " + Math.round(p * 100) + "%"; };

  // ── 這章還要讀多久：照這台裝置上最近讀的速度估，一開始先用每分鐘 400 字
  let speed = api.prefs.get("readSpeed", 400), lap = null;
  const pace = (key, left) => { // 連續讀超過一分鐘就算一次速度；跳頁、放著不動、翻太快的都不算
    const now = Date.now(), moved = lap && lap.left - left;
    if (!lap || lap.key !== key || moved < 0 || moved > 1500 || now - lap.at > 120e3) { lap = { key, left, at: now, t0: now, left0: left }; return; }
    lap.left = left; lap.at = now;
    const min = (now - lap.t0) / 60e3; if (min < 1) return;
    const cpm = (lap.left0 - left) / min; lap = { key, left, at: now, t0: now, left0: left };
    if (cpm > 120 && cpm < 1200) api.prefs.set("readSpeed", (speed = Math.round(speed * 0.8 + cpm * 0.2)));
  };
  /** chars：還剩幾個字（null＝不知道）；key：第幾章 */
  ctl.setLeft = (chars, what = "這章", key = 0) => {
    const ok = chars != null && isFinite(chars), m = ok ? Math.max(0, chars) / speed : 0;
    foot.lastChild.textContent = !ok ? "" : m < 1 ? what + "不到 1 分鐘" : what + "約剩 " + (m < 59.5 ? `${Math.round(m)} 分鐘` : `${Math.floor((m + 2.5) / 60)} 小時${Math.floor(((m + 2.5) % 60) / 5) ? " " + Math.floor(((m + 2.5) % 60) / 5) * 5 + " 分" : ""}`);
    if (ok) pace(what + key, chars);
  };

  // ── 回到剛才的位置：跳走之前先呼叫 ctl.leave()。一路跳來跳去時，記的是最早讀到的地方
  let home = null, walked = 0, calm = 0;
  const settle = () => { home = null; pill.hidden = true; ctl.marks && ctl.marks.flash(null); };
  const backBtn = h("button", { class: "rb-go", onclick: () => { const w = home; settle(); ctl.goto(w); } });
  const pill = h("div", { class: "r-back", hidden: true }, backBtn, h("button", { class: "rb-x", title: "不用了，留在這裡", "aria-label": "不用了，留在這裡", onclick: () => settle() }, "✕"));
  root.append(pill);
  ctl.leave = () => {
    ctl.marks.flash(null); // 上一次找到的字不用再標了
    if (ctl.fresh) { ctl.fresh = false; return; } // 還沒讀過的書直接翻到某一段：沒有「剛才的位置」
    const w = home || ctl.where(); if (!w || !(w.cfi || w.page)) return;
    home = w; walked = 0; calm = performance.now() + 1500; backBtn.textContent = `↩ 回到剛才的位置（${w.label}）`; pill.hidden = false;
  };
  const tops = new WeakMap(); // 在新的地方往下讀了三個畫面，就當作要留下來，不再提
  body.addEventListener("scroll", (e) => {
    const el = e.target, d = Math.abs(el.scrollTop - (tops.get(el) ?? el.scrollTop)); tops.set(el, el.scrollTop);
    if (home && performance.now() > calm && (walked += Math.min(d, el.clientHeight)) > el.clientHeight * 3) settle();
  }, { capture: true, passive: true });

  ctl.hot = (e) => { // Ctrl＋F：瀏覽器自己的搜尋只找得到畫面附近的字，改開書內搜尋
    if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.key || "").toLowerCase() !== "f" || !ctl.openFind) return false;
    e.preventDefault(); ctl.openFind(); return true;
  };
  const onKey = (e) => {
    if (e.target.closest && e.target.closest("textarea,input")) return;
    if (ctl.zoomed) { if (e.key === "Escape") ctl.zoomed(); return; } // 正在看放大的圖
    if (ctl.hot(e)) return;
    if (e.key === "Escape") { if (ctl.marks && ctl.marks.shut(true)) return; if (set.classList.contains("open")) openSet(false); else if (!side.hidden) side.hidden = true; else close(); }
    else if (ctl.key) ctl.key(e);
  };
  document.addEventListener("keydown", onKey);

  function close() {
    if (!current) return;
    current = null; ctl.closed = true;
    document.removeEventListener("keydown", onKey);
    ctl.release && ctl.release();
    ctl.cleanup.forEach((f) => { try { f(); } catch {} });
    sfx.close();
    const a = root.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(.98)" }], { duration: 200, fill: "forwards" });
    a.onfinish = () => { root.remove(); if (!current) document.body.classList.remove("noscroll"); window.dispatchEvent(new CustomEvent("reader-closed", { detail: { id: book.id, moved: !!ctl.moved } })); };
  }
  current = { close };

  try {
    if (mode === "audio") await audioReader(ctl);
    else {
      markTools(ctl);
      if (/\.pdf$/i.test(book.file)) await pdfReader(ctl, showSide);
      else if (/\.epub$/i.test(book.file)) await epubReader(ctl);
      findTools(ctl, showSide); addNotesTools(ctl); bar.append(aaBtn);
      if (jump) { if (ctl.was) ctl.leave(); ctl.goto(jump); } // 從筆記面板點進來：跳到那則筆記的位置
      else if (find) { // 從關係圖譜點進來：翻到提到另一本書的那一段；掃描的書沒有字可以找，直接翻到那一頁
        ctl.fresh = !ctl.was;
        if (typeof find.at === "number") { ctl.leave(); ctl.goto({ page: find.at }); ctl.hint(find.say); } else ctl.findFirst(find.at, find.say);
      }
    }
  } catch (e) {
    if (ctl.closed) return;
    console.error(e);
    body.innerHTML = "";
    // 訪客的下載被 Google 擋住：直接給登入按鈕。登入後會回到這本書的介紹頁
    const signIn = e.blocked && api.isGuest() && h("button", { class: "btn primary", onclick: () => {
      history.replaceState(history.state, "", (location.hash.split("?")[0] || "#/") + "?b=" + book.id); api.signIn(); } }, "用 Google 帳號登入");
    body.append(h("div", { class: "r-loading" }, h("span", {}, "😢 這本書打不開：" + e.message), signIn));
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
  // 直排的書要在這裡就改成橫排：epub.js 是一打開書頁就照直排或橫排決定大小，等套用我們的樣式時才改就來不及了，整頁會變空白
  const FLAT = "<style>html,body,body *{writing-mode:horizontal-tb!important}</style>";
  book.spine.hooks.serialize.register((output, section) => {
    const s = String(section.output || output).replace(/<script\b[\s\S]*?<\/script\s*>/gi, "").replace(/<script\b[^>]*\/>/gi, "");
    section.output = /<\/head>/i.test(s) ? s.replace(/<\/head>/i, FLAT + "</head>") : s.replace(/<head\b[^>]*\/>|(?=<body\b)/i, `<head>${FLAT}</head>`);
  });
  // 用「捲動閱讀」：epub.js 0.3 的分頁模式在新版 Chrome 會算錯欄寬（跳章、版面爆寬），捲動模式穩定、手機也順手
  const rendition = book.renderTo(stage, { width: "100%", height: "100%", flow: "scrolled-doc", allowScriptedContent: true });
  const applyStyle = () => {
    const t = THEMES[ctl.prefs.theme], f = FONTS[ctl.prefs.font], lead = LEAD[ctl.prefs.lead][1] + " !important", { wide, pad } = sideOf(ctl.prefs);
    rendition.themes.default({
      "html, body": { background: `${t.bg} !important`, color: `${t.fg} !important`, "font-family": `${f.css} !important`, "line-height": lead, direction: "ltr !important" },
      // 欄寬用 px：有些書的封面頁把字級設成 0，用 em 的話整頁寬度會變成 0
      body: { "max-width": wide + "px !important", margin: "0 auto !important", padding: `28px ${pad}px 80px !important`, "box-sizing": "border-box !important" },
      "p, div, span, li": { "font-family": `${f.css} !important`, color: "inherit !important" },
      "p, div, li, blockquote, dd": { "line-height": lead },
      a: { color: "#b5655a !important" }, img: { "max-width": "100% !important", height: "auto !important" },
      // 捲動模式下頁面高度跟著內容走，封面常用的 height="100%" SVG 會縮成 0，改成依比例撐開
      svg: { display: "block !important", width: "100% !important", height: "auto !important", "max-width": "100% !important" },
    });
    rendition.themes.fontSize(ctl.prefs.size + "%");
  };
  // 手機：點畫面左 30%／右 30% 翻頁，中間不動；左右滑也可以（要明顯是橫向滑，才不會跟上下捲動搶）
  const touchUI = isTouch(), TAIL = 72;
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
      if (String(contents.window.getSelection() || "").trim()) return; // 正在選字
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? next : prev)();
    });
    doc.addEventListener("click", (e) => { // 書裡的連結（註解、參見某章）：自己跳過去，才能一鍵回來
      const a = e.target.closest && e.target.closest("a[href]"), to = a && a.getAttribute("href");
      if (!to || /^[a-z][a-z\d+.-]*:/i.test(to)) return; // 外面的網站照舊開新分頁
      e.preventDefault(); e.stopPropagation(); ctl.leave();
      goToc(to[0] === "#" ? book.spine.get(contents.sectionIndex).href + to : to).catch(console.warn);
    }, true);
    doc.addEventListener("click", (e) => {
      if (String(contents.window.getSelection() || "").trim()) return; // 正在選字
      if (ctl.marks.tap(e, contents.window)) return; // 點到畫過的線
      if (!touchUI || !ctl.tapOk() || (e.target.closest && e.target.closest("a"))) return;
      const w = contents.window.innerWidth, x = e.clientX;
      if (x < w * 0.3) prev(); else if (x > w * 0.7) next(); else ctl.toggleChrome();
    });
    contents.document.addEventListener("keydown", (e) => ctl.hot(e) || (ctl.key && ctl.key(e)));
    // 章末放「下一章」按鈕：接在文字後面、跟著一起捲動，不會蓋到字（最後一章不放）。
    // 下面留 TAIL 這麼高的空白，按鈕才不會被「回到剛才的位置」蓋住（epub.js 算高度時不管 body 的 padding，所以要放一個真的方塊）
    const end = doc.createElement("div"); end.setAttribute("style", `padding:0 0 ${TAIL}px !important`);
    if (contents.sectionIndex != null && contents.sectionIndex < book.spine.length - 1) {
      const btn = doc.createElement("button");
      btn.textContent = "下一章 ›";
      btn.setAttribute("style", "display:block;margin:48px auto 8px;padding:10px 30px;font:inherit;font-size:16px;color:inherit;background:transparent;border:2px solid currentColor;border-radius:99px;cursor:pointer;opacity:.8");
      btn.addEventListener("click", (e) => { e.stopPropagation(); nextChapter(); });
      end.append(btn);
    }
    doc.body.append(end);
    ctl.marks.clear(); ctl.marks.add(contents.sectionIndex, doc.body);
  });
  applyStyle();
  const saved = await ctl.saved();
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
  /** 跳到第 i 個檔案裡的一句話，停在畫面上面三分之一的地方；找不到就回傳 false */
  const reveal = async (i, hit) => {
    ctl.release && ctl.release(); sfx.flip();
    await rendition.display(book.spine.get(i).href);
    for (let t = 0; t < 40 && !ctl.marks.has(i); t++) await new Promise((r) => setTimeout(r, 50));
    const r = await ctl.marks.find([i], hit); if (!r || !box()) return false;
    pin(() => (r.startContainer.isConnected ? lineTop(r) : null), box().clientHeight * 0.3);
    if (hit.flash) ctl.marks.flash(r);
    return true;
  };
  // 點目錄。有些書的目錄檔放在別的資料夾，路徑跟內文對不起來：改用檔名找
  const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } }, fileOf = (s) => decode((s || "").split("#")[0].split("/").pop());
  const goToc = async (href) => {
    ctl.release && ctl.release(); sfx.flip();
    const [file, id] = href.split("#"), s = book.spine.get(file) || book.spine.spineItems.find((x) => fileOf(x.href) === fileOf(file));
    await rendition.display(s ? s.href + (id ? "#" + id : "") : href);
    let el = id && pageDoc() && pageDoc().getElementById(decode(id)); if (!el) return;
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
    if (c && c.scrollTop + c.clientHeight < c.scrollHeight - TAIL - 8) { c.scrollBy({ top: c.clientHeight * 0.88, behavior: "smooth" }); sfx.flip(); }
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
  if (touchUI && !ctl.peek && !api.prefs.get("epubHint2", false)) {
    api.prefs.set("epubHint2", true); ctl.hint("點左右兩側翻頁　·　點中間收起工具列");
  }

  let here = null, pct = saved ? saved.pct || 0 : 0;
  let toc = [], chaps = []; // 目錄，照書的順序：{ i：在第幾個檔案, id, d：第幾層, label }；chaps 只留「一章」這一層
  const yOf = (id) => { const el = id && pageDoc() && pageDoc().getElementById(id); return el ? el.getBoundingClientRect().top : 0; }; // 標題在這個檔案裡的高度
  const lookAt = () => { const c = box(), t = frameTop(); return c && t != null ? c.getBoundingClientRect().top - t : 0; }; // 畫面上緣在這個檔案裡的高度
  const nowIn = (list) => { // 正在讀的是 list 裡的第幾項。一章拆成好幾個檔案、好幾章放在同一個檔案都有
    if (!here) return -1;
    const i = here.start.index, line = lookAt() + (box() ? box().clientHeight * 0.35 : 0); let k = -1;
    list.forEach((x, j) => { if (x.i < i || (x.i === i && ((list[j - 1] || {}).i !== i || yOf(x.id) <= line))) k = j; });
    return k;
  };
  const chapter = () => (toc[nowIn(toc)] || { label: "" }).label;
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
  // 某個檔案裡的字（搜尋、估還要讀多久用），直接從書檔裡讀。heads：章名從第幾個字開始
  const texts = new Map(), textOf = (i) => { if (!texts.has(i)) texts.set(i, readText(i).catch(() => ({ text: "", size: 0, heads: [] }))); return texts.get(i); };
  async function readText(i) {
    const src = (await zip.file(decodeURIComponent(book.spine.get(i).url || "").replace(/^\//, "")).async("string")), P = new DOMParser();
    let d = P.parseFromString(src, "application/xhtml+xml"); if (d.querySelector("parsererror") || !d.body) d = P.parseFromString(src, "text/html");
    const ids = new Map(toc.filter((x) => x.i === i && x.id).map((x) => [x.id, x.label])), heads = [];
    const text = plainText(null, d.body, (el, at) => { if (ids.has(el.id)) heads.push([at, ids.get(el.id)]); });
    return { text, size: text.replace(/\s/g, "").length, heads };
  }
  // 這章還剩幾個字：這個檔案裡還沒讀的，加上同一章後面的檔案
  let count = 0;
  const left = async () => {
    const d = pageDoc(), mine = ++count; if (!zip || !here || !d) return;
    const i = here.start.index, k = nowIn(chaps), next = chaps[k + 1], H = d.body.scrollHeight || 1, y = Math.max(0, lookAt());
    const end = next && next.i === i ? yOf(next.id) : H, stop = !chaps.length ? i + 1 : next ? next.i : weight.length;
    let n = ((await textOf(i)).size * Math.max(0, end - y)) / H;
    for (let j = i + 1; j < stop; j++) n += (await textOf(j)).size;
    if (mine === count) ctl.setLeft(n, "這章", k);
  };
  rendition.on("relocated", (loc) => {
    here = loc; pct = howFar(loc.start.index);
    const ch = chapter();
    ctl.setWhere(`${ch}　${Math.round(pct * 100)}%`, pct);
    ctl.save({ cfi: loc.start.cfi, pct: Math.max(pct, 0.006) });
    left().catch(console.warn);
  });
  book.loaded.navigation.then((nav) => {
    const items = [], files = book.spine.spineItems.map((s) => fileOf(s.href));
    const walk = (list, d) => list.forEach((x) => {
      const [file, id] = x.href.split("#"), i = files.indexOf(fileOf(file)), label = x.label.trim();
      if (i >= 0) toc.push({ i, id: id && decode(id), d, label });
      items.push(h("button", { class: "toc-item", style: `padding-left:${12 + d * 14}px`,
        onclick: () => { ctl.side.hidden = true; ctl.leave(); goToc(x.href).catch(console.warn); } }, label));
      if (x.subitems && d < 2) walk(x.subitems, d + 1);
    });
    walk(nav.toc || [], 0); toc.sort((a, b) => a.i - b.i); texts.clear(); // 目錄好了才知道章名在哪裡
    chaps = chapterLevel(toc, total, 60000, 3000); // 用檔案大小估：一個字大約 3～5 個位元組
    if (items.length) ctl.bar.prepend(barBtn("☰", "目錄", () => showSide(ctl, "目錄", items)));
    if (here) left().catch(console.warn);
  });
  const restyle = () => { holdTop(); applyStyle(); }, type = typeRows(ctl, restyle); // 換字級、字體、行距、邊界
  ctl.rows([...type.main, themeRow(ctl, applyStyle)], type.more);
  // 書內搜尋、畫線要的東西
  ctl.corpus = {
    ids: book.spine.spineItems.map((_, i) => i),
    async text(i) {
      const t = await textOf(i), first = toc.filter((x) => x.i < i).pop(), own = toc.find((x) => x.i === i);
      return { text: t.text, label: (o) => (t.heads.filter(([a]) => a <= o).pop() || [0, (own || first || { label: `第 ${i + 1} 部分` }).label])[1] };
    },
    go: reveal,
  };
  ctl.spot = (i, range) => { const r = range.cloneRange(); r.collapse(true); return { cfi: rendition.getContents()[0].cfiFromRange(r), i, label: chapter() || `約 ${Math.round(pct * 100)}%` }; };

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
  ctl.where = () => ({ cfi: here ? here.start.cfi : saved && saved.cfi, label: chapter() || `約 ${Math.round(pct * 100)}%` });
  ctl.goto = async (w) => { if (w.q && w.i != null && (await reveal(w.i, w).catch(() => false))) return; sfx.flip(); goCfi(w.cfi).catch(console.warn); };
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
  const editor = (nt) => { // 改一則筆記的想法。邊打邊存，沒按「存起來」就關掉也不會不見
    let t = 0;
    const put = (text) => { clearTimeout(t); const l = api.notes.get(id), x = l.find((y) => y.at === nt.at); if (x && (x.text || "") !== text) { x.text = text; x.edited = Date.now(); api.notes.set(id, l); } };
    const ta = h("textarea", { class: "note-input", rows: 4, placeholder: "寫下你的想法", oninput: () => { clearTimeout(t); t = setTimeout(() => put(ta.value.trim()), 500); } }); ta.value = nt.text || "";
    const old = nt.text || "", end = (text) => { put(text); render(); };
    return h("div", { class: "note-edit" }, ta, h("div", {}, h("button", { class: "btn primary small", onclick: () => { sfx.pencil(); end(ta.value.trim()); } }, "存起來"), h("button", { class: "btn ghost small", onclick: () => end(old) }, "取消")));
  };
  const render = (edit) => { // edit：正在寫想法的那一則
    const notes = api.notes.get(id), y = ctl.side.scrollTop;
    const input = h("textarea", { class: "note-input", rows: 3, placeholder: "在這裡寫下想法（可以留空，只當書籤）" });
    const list = notes.map((nt) => h("div", { class: "note", "data-at": nt.at },
      h("button", { class: "note-where", onclick: () => { ctl.side.hidden = true; ctl.leave(); ctl.goto(spotOf(nt)); } }, (nt.quote ? "🖍 " : "🔖 ") + nt.where.label),
      nt.quote ? h("blockquote", { class: "note-quote" }, nt.quote) : null,
      nt.at === edit ? editor(nt) : nt.text ? h("p", { class: "note-text" }, nt.text) : null,
      nt.at === edit ? null : h("div", { class: "note-foot" }, h("span", {}, new Date(nt.at).toLocaleDateString("zh-TW")),
        h("span", {}, h("button", { class: "note-del", onclick: () => render(nt.at) }, nt.text ? "編輯" : "寫想法"),
          h("button", { class: "note-del", onclick: () => {
            if (nt.text && !confirm("這則有寫想法，要刪掉嗎？刪掉就找不回來了。")) return;
            api.notes.set(id, api.notes.get(id).filter((x) => x.at !== nt.at)); ctl.marks.repaint(); render();
          } }, "刪除")))));
    showSide(ctl, `筆記與畫線（${notes.length}）`, [
      h("div", { class: "note-new" }, input,
        h("button", { class: "btn primary small", onclick: () => {
          const l = api.notes.get(id); l.unshift({ where: ctl.where(), text: input.value.trim(), at: Date.now() });
          api.notes.set(id, l); sfx.pencil(); render();
        } }, "＋ 在這裡加書籤")),
      ...list,
      notes.length ? h("button", { class: "btn ghost small export", onclick: () => exportMd(ctl.book, notes) }, "⤓ 匯出成 Markdown") : null,
    ]);
    const el = edit && ctl.side.querySelector(`[data-at="${edit}"]`);
    if (el) { el.scrollIntoView({ block: "center" }); el.querySelector("textarea").focus(); } else ctl.side.scrollTop = y;
  };
  ctl.openNotes = render;
  ctl.bar.append(barBtn("🔖", "筆記", () => render(), { title: "書籤、畫線與筆記" }));
}
