// 閱讀器共用的小工具：建立元素、載入元件、底色與字體設定、改字級時記住讀到哪個字
import { api } from "./data.js?v=adc707e68d";
import { sfx } from "./sound.js?v=adc707e68d";

export const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
// 字碼對照表和標準字型 cdnjs 沒有收，要從 jsdelivr 拿；拿不到的話，有些直排書的內文會是空白的
export const PDFJS_DATA = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/";
const LIBS = {
  pdf: [PDFJS + "pdf.min.js"],
  epub: ["https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js", "https://cdn.jsdelivr.net/npm/epubjs@0.3.93/dist/epub.min.js"],
};
export const FONT_CSS = "https://fonts.googleapis.com/css2?family=LXGW+WenKai+TC:wght@400;700&family=Noto+Serif+TC:wght@400;700&family=Noto+Sans+TC:wght@400;700&display=swap";
export const THEMES = {
  paper: { name: "羊皮紙", bg: "#f4ecd8", fg: "#4a3b2f" },
  white: { name: "亮白", bg: "#ffffff", fg: "#222222" },
  dark: { name: "夜讀", bg: "#1f1b17", fg: "#d8cfc2" },
};
export const FONTS = {
  kai: { name: "霞鶩文楷", css: "'LXGW WenKai TC', serif" },
  serif: { name: "思源宋體", css: "'Noto Serif TC', serif" },
  sans: { name: "思源黑體", css: "'Noto Sans TC', sans-serif" },
};

/** 目錄的哪一層算「一章」（估還要讀多久用）：先用第一層；第一層平均太長，表示那是「卷、部」，才往下一層。
 *  toc：[{ d：第幾層 }]，size：全書多長，long、short：平均多長算太長、太短 */
export function chapterLevel(toc, size, long, short) {
  let best = toc.filter((x) => !x.d);
  for (const d of [1, 2]) { const l = toc.filter((x) => x.d <= d); if (size / best.length > long && l.length > best.length && size / l.length > short) best = l; }
  return best;
}
// 行距、邊界：[名稱, …數值]。邊界的數值：文字欄最寬幾 px、左右至少留幾 px（電腦、手機）
export const LEAD = [["緊", 1.6], ["中", 1.85], ["鬆", 2.2]];
export const SIDE = [["窄", 820, 12, 8], ["中", 680, 22, 16], ["寬", 540, 40, 30]];
export const sideOf = (prefs) => { const [, wide, pad, phone] = SIDE[prefs.side]; return { wide, pad: isPhone() ? phone : pad }; };

const loaded = {};
export function loadScript(src) {
  return (loaded[src] ||= new Promise((ok, fail) => {
    const s = document.createElement("script"); s.src = src; s.onload = ok;
    s.onerror = () => { delete loaded[src]; fail(new Error("無法載入閱讀元件，請確認網路連線")); }; document.head.append(s);
  }));
}
export async function need(kind) { for (const s of LIBS[kind]) await loadScript(s); }
export function needFonts() { // 文字模式的字體（EPUB 的書頁自成一個小框，另外載入）
  if (document.querySelector("link[data-reader-fonts]")) return;
  document.head.append(h("link", { rel: "stylesheet", href: FONT_CSS, "data-reader-fonts": true }));
}

export const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v; else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v; else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
};
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); const m = Math.floor(s / 60); return `${m}:${String(s % 60).padStart(2, "0")}`; };

export const isTouch = () => matchMedia("(pointer: coarse)").matches;
export const isPhone = () => isTouch() && Math.min(innerWidth, innerHeight) < 600;

// ───────── 工具列
// 工具列按鈕：窄螢幕只留圖示，文字藏起來（但 title 和讀螢幕的說明都還在）
export const barBtn = (icon, label, onclick, attrs = {}) => h("button", { class: "r-btn", title: label, "aria-label": label, onclick, ...attrs },
  h("span", { class: "ic" }, icon), h("span", { class: "lb" }, label));
// 設定面板的一列：窄螢幕顯示左邊的說明，寬螢幕只排控制項
export const row = (label, ...kids) => h("div", { class: "r-row" }, h("span", { class: "r-k" }, label), h("div", { class: "r-seg" }, ...kids));

export function themeRow(ctl, onChange) {
  const btns = Object.entries(THEMES).map(([k, t]) => h("button", {
    class: "r-swatch" + (ctl.prefs.theme === k ? " on" : ""), title: t.name, "aria-label": "底色：" + t.name, style: `--bg:${t.bg};--fg:${t.fg}`,
    onclick: (e) => {
      ctl.prefs.theme = k; api.prefs.set("theme", k);
      ctl.root.className = ctl.root.className.replace(/theme-\w+/, "theme-" + k);
      btns.forEach((b) => b.classList.toggle("on", b === e.currentTarget));
      onChange && onChange(k); sfx.pencil();
    } }, "A"));
  return row("底色", btns);
}
const choice = (ctl, label, key, list, onChange) => { // 三選一的設定
  const btns = list.map(([name], k) => h("button", { class: "r-btn", "aria-label": label + name, onclick: () => { ctl.prefs[key] = k; api.prefs.set(key, k); mark(); onChange(); sfx.pencil(); } }, name));
  const mark = () => btns.forEach((b, k) => { b.classList.toggle("on", ctl.prefs[key] === k); b.setAttribute("aria-pressed", ctl.prefs[key] === k); });
  mark(); return row(label, ...btns);
};
// 字級、字體、行距、邊界：EPUB 和 PDF 文字模式共用同一組設定。main 常用，more 收在「Aa」裡
export function typeRows(ctl, onChange) {
  const label = h("span", { class: "r-zoom" }, ctl.prefs.size + "%");
  const size = (d) => {
    ctl.prefs.size = Math.max(70, Math.min(200, ctl.prefs.size + d)); api.prefs.set("fontSize", ctl.prefs.size);
    label.textContent = ctl.prefs.size + "%"; onChange();
  };
  return { main: [
    row("字級", h("button", { class: "r-btn", title: "字變小", "aria-label": "字變小", onclick: () => size(-10) }, "A−"), label,
      h("button", { class: "r-btn", title: "字變大", "aria-label": "字變大", onclick: () => size(10) }, "A＋")),
  ], more: [
    row("字體", h("select", { class: "r-select", title: "字體", "aria-label": "字體", onchange: (e) => { ctl.prefs.font = e.target.value; api.prefs.set("font", e.target.value); onChange(); } },
      Object.entries(FONTS).map(([k, f]) => h("option", { value: k, selected: ctl.prefs.font === k }, f.name)))),
    choice(ctl, "行距", "lead", LEAD, onChange),
    choice(ctl, "邊界", "side", SIDE, onChange),
  ] };
}

// ───────── 記住畫面最上面的那個字
// 改字級、換字體會讓整頁重排，照原本的捲動距離會跳到別段；所以先記下最上面是哪個字，重排後把它捲回原位
const hit = (node, i, j) => { const r = node.ownerDocument.createRange(); r.setStart(node, i); r.setEnd(node, j); return r.getBoundingClientRect(); };
/** root 裡，第一個底部超過 top（root 所在視窗的座標）的字 */
export function firstChar(root, top) {
  const walk = root.ownerDocument.createTreeWalker(root, 4 /* 文字節點 */);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.data.trim()) continue;
    const box = hit(n, 0, n.length);
    if (!box.height || box.bottom <= top + 2) continue;
    let lo = 0, hi = n.length - 1; // 同一段文字裡，越後面的字越下面：對半找
    while (lo < hi) { const m = (lo + hi) >> 1; if (hit(n, m, m + 1).bottom > top + 2) hi = m; else lo = m + 1; }
    return { node: n, at: lo };
  }
  return null;
}
export const charTop = (c) => (c && c.node.isConnected && c.at < c.node.length ? hit(c.node, c.at, c.at + 1).top : null);

/** 重排後的一小段時間內，一直把那個字拉回原位（字體是慢慢載入的，會再動好幾次）；使用者自己一動就放手。
 *  find() 找出要抓住的字，topOf(字) 回傳它現在的高度；want 是要拉到的高度，沒給就是留在原位；拉動之後會呼叫 after() */
export function holdChar(ctl, scroller, find, topOf, { want, after, ms = 2500 } = {}) {
  if (ctl.held) { ctl.held.end = performance.now() + ms; return; } // 連按好幾下「字變大」：一直抓著同一個字，才不會越跳越遠
  const c = find(), y0 = c ? want ?? topOf(c) : null; if (y0 == null) return;
  let told = 0;
  const held = (ctl.held = { end: performance.now() + ms }), evs = ["wheel", "touchstart", "pointerdown", "keydown"];
  const stop = () => { evs.forEach((e) => removeEventListener(e, user, true)); if (ctl.held === held) ctl.held = ctl.release = null; };
  const user = (e) => { if (!(e.target.closest && e.target.closest(".r-top"))) stop(); }; // 按工具列的按鈕不算
  const tick = () => {
    if (ctl.held !== held) return;
    const y = topOf(c), box = scroller();
    if (y != null && box && Math.abs(y - y0) > 1) {
      const was = box.scrollTop; box.scrollTop += y - y0;
      if (after && Math.abs(box.scrollTop - was) > 1) { clearTimeout(told); told = setTimeout(after, 200); }
    }
    if (performance.now() < held.end) requestAnimationFrame(tick); else stop();
  };
  evs.forEach((e) => addEventListener(e, user, { capture: true, passive: true }));
  ctl.release = stop; requestAnimationFrame(tick);
}
