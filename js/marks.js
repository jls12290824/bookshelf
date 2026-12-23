// 畫線：在書頁上選一句話，存成筆記（筆記裡多一個 quote）；下次打開再照文字找回原位、塗上顏色
//
// 三種看法（EPUB、PDF 文字、PDF 原頁）都把書頁當成「一塊一塊的文字」：EPUB 一章一塊、PDF 一頁一塊。
// 記的是「第幾塊＋那句話＋前面幾個字」，不是座標，所以換字級、換看法、重新排版都找得回來。
//
// 閱讀器要給：ctl.spot(第幾塊, 第一個字的範圍, 在這一塊的幾分之幾) → 筆記的 where；ctl.reach：找不到時往前後找幾塊
import { api } from "./data.js?v=5df2f957be";
import { sfx } from "./sound.js?v=5df2f957be";
import { h, debounce, isTouch } from "./reader-kit.js?v=5df2f957be";
import { flat, textIndex, rangeOf, spanOf, seek, seekPart, plainText } from "./textfind.js?v=5df2f957be";

const MAX = 1000; // 一次最多畫幾個字
const CSS_TEXT = "::highlight(mark){background-color:rgba(240,180,60,.42)}::highlight(found){background-color:rgba(232,110,60,.55)}";

export function markTools(ctl) {
  const id = ctl.book.id, pieces = new Map(); // 第幾塊 → { i, root, ix }
  const index = (p) => (p.ix ||= textIndex(p.root));

  // ── 塗顏色：不改書頁的內容，只告訴瀏覽器哪幾個字要有底色，所以換字級、換行時會自己跟著走
  const winOf = (r) => r.startContainer.ownerDocument.defaultView;
  const paint = (name, ranges) => {
    const by = new Map([[window, []]]); // EPUB 的書頁是另一個視窗，各塗各的
    for (const p of pieces.values()) { const w = p.root.ownerDocument.defaultView; if (w) by.set(w, []); }
    for (const r of ranges) { const l = by.get(winOf(r)); if (l) l.push(r); }
    for (const [w, list] of by) {
      const reg = w.CSS && w.CSS.highlights; if (!reg) continue;
      if (list.length) reg.set(name, new w.Highlight(...list)); else reg.delete(name);
    }
  };

  // ── 每一則畫線現在在哪裡
  const home = (w) => w.page ?? w.i;
  const locate = (n) => {
    const P = home(n.where), q = flat(n.quote).s, pre = flat(n.where.pre || "").s, live = pieces.has(P);
    const near = [...pieces.values()].filter((p) => Math.abs(p.i - P) <= (ctl.reach || 0)).sort((a, b) => Math.abs(a.i - P) - Math.abs(b.i - P));
    let best = null;
    for (const p of near) { // 段落會接到隔壁頁，所以前後幾塊也看；離得最近、前文也對得上的優先
      const f = seek(index(p), q, pre);
      if (f && (p.i === P || live || f.score > 3) && (!best || f.score > best.f.score + 2)) best = { p, f };
    }
    if (best) return [rangeOf(index(best.p), best.f.a, best.f.b)];
    if (!live) return [];
    const part = (end) => near.map((p) => ({ p, f: seekPart(index(p), q, end) })).filter((x) => x.f).sort((a, b) => b.f.size - a.f.size)[0]; // 跨頁的句子：頭尾各塗各的
    return ["head", "tail"].map(part).filter(Boolean).map((x) => rangeOf(index(x.p), x.f.a, x.f.b));
  };
  let spots = []; // [{ at, ranges }]，新的在前面
  const now = () => {
    spots = api.notes.get(id).filter((n) => n.quote && n.where).map((n) => ({ at: n.at, ranges: locate(n) })).filter((s) => s.ranges.length);
    paint("mark", spots.flatMap((s) => s.ranges));
  };
  const repaint = debounce(now, 30);

  // ── 選到字、點到畫線時跳出來的小工具列：電腦跟著字走；手機固定在下面，才不會跟系統的「拷貝」選單疊在一起
  const bar = h("div", { class: "r-pick" + (isTouch() ? " low" : ""), role: "toolbar", "aria-label": "畫線", hidden: true });
  ctl.root.append(bar);
  let anchor = null, kind = "", held = false; // kind：pick＝剛選到字，mark＝點到畫過的線；held：手指正按在按鈕上
  bar.addEventListener("pointerdown", (e) => { e.preventDefault(); held = true; }); // 按按鈕時不要把選到的字取消掉。手機還是會取消，所以按著的時候工具列先不要收
  ["pointerup", "pointercancel", "pointerleave"].forEach((k) => bar.addEventListener(k, () => setTimeout(() => { held = false; if (kind === "pick" && !grab(winOf(anchor))) hide(); }, 300)));
  const put = () => {
    if (bar.hidden || !anchor || isTouch()) return;
    const w = winOf(anchor), f = w && w.frameElement, o = f ? f.getBoundingClientRect() : { left: 0, top: 0 }, l = [...anchor.getClientRects()].filter((b) => b.width > 1), b = l[l.length - 1], box = ctl.body.getBoundingClientRect();
    if (!b) return;
    const top = o.top + b.top, bottom = o.top + b.bottom, W = bar.offsetWidth, H = bar.offsetHeight;
    bar.style.visibility = bottom < box.top || top > box.bottom ? "hidden" : ""; // 捲到畫面外就先不顯示
    bar.style.left = Math.max(8, Math.min(innerWidth - W - 8, o.left + (b.left + b.right) / 2 - W / 2)) + "px";
    bar.style.top = (bottom + 10 + H < box.bottom ? bottom + 10 : top - H - 10) + "px";
  };
  const show = (k, range, ...kids) => { kind = k; anchor = range; bar.replaceChildren(...kids.filter(Boolean)); bar.hidden = false; put(); };
  const hide = () => { bar.hidden = true; anchor = null; kind = ""; };
  const btn = (label, onclick, cls = "") => h("button", { class: "rp-btn " + cls, onclick }, label);
  ctl.body.addEventListener("scroll", put, { capture: true, passive: true });

  // ── 選字
  const grab = (win) => {
    const sel = win.getSelection(); if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0), list = [];
    for (const p of [...pieces.values()].sort((a, b) => a.i - b.i)) {
      if (p.root.ownerDocument !== win.document || !range.intersectsNode(p.root)) continue;
      const s = spanOf(index(p), range); if (s) list.push({ p, a: s[0], b: s[1] });
    }
    return list.length ? { win, range: range.cloneRange(), list } : null;
  };
  const look = debounce((win) => {
    const got = grab(win);
    if (!got) { if (kind === "pick") setTimeout(() => kind === "pick" && !held && !grab(win) && hide(), 250); return; } // 晚一點再收：手機按按鈕時，選到的字會先被取消
    if (got.list.reduce((s, x) => s + x.b - x.a, 0) > MAX) return show("pick", got.range, h("span", { class: "rp-say" }, `一次最多畫 ${MAX} 個字，請選短一點`));
    show("pick", got.range, btn("🖍 畫線", () => save(got)), btn("✎ 寫想法", () => save(got, true)));
  }, 180);
  function listen(win) {
    let had = false;
    win.document.addEventListener("selectionchange", () => {
      const sel = win.getSelection(), has = !!sel && !sel.isCollapsed;
      if (had && !has) ctl.unpicked = performance.now(); // 點一下只是取消選字，不要順便翻頁
      had = has; look(win);
    });
  }
  const save = (got, think) => {
    const layer = got.list[0].p.root.classList.contains("pdf-text"), text = got.list.map(({ p, a, b }) => plainText(rangeOf(index(p), a, b), p.root)).filter(Boolean).join(layer ? "" : "\n");
    const { p, a } = got.list[0], ix = index(p), notes = api.notes.get(id);
    const where = { ...ctl.spot(p.i, rangeOf(ix, a, a + 1), a / ix.s.length), pre: ix.s.slice(Math.max(0, a - 12), a) };
    got.win.getSelection().removeAllRanges(); hide();
    let n = notes.find((x) => x.quote === text && x.where && x.where.pre === where.pre && home(x.where) === home(where)); // 同一句畫過了就不再加一則
    if (!n) { n = { at: Date.now(), where, quote: text, text: "" }; api.notes.set(id, [n, ...notes]); }
    sfx.pencil(); now();
    if (think) ctl.openNotes(n.at);
  };

  // ── 點畫過的線：看寫了什麼、改想法、刪掉
  const under = (x, y, win) => spots.find((s) => s.ranges.some((r) => winOf(r) === win && [...r.getClientRects()].some((b) => x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2)));
  const tap = (e, win = window) => {
    const s = under(e.clientX, e.clientY, win), n = s && api.notes.get(id).find((x) => x.at === s.at); if (!n) return false;
    show("mark", s.ranges[s.ranges.length - 1], n.text ? h("p", { class: "rp-note" }, n.text) : null,
      btn(n.text ? "✎ 改想法" : "✎ 寫想法", () => { hide(); ctl.openNotes(n.at); }),
      btn("刪除", () => {
        if (n.text && !confirm("這句話有寫想法，要一起刪掉嗎？")) return;
        api.notes.set(id, api.notes.get(id).filter((x) => x.at !== n.at)); hide(); sfx.pop(); now();
      }, "danger"));
    return true;
  };

  // 只提示一次：不說的話沒人知道可以這樣用。晚幾秒再說，不要跟「點左右兩側翻頁」的提示疊在一起
  let tip = 0;
  const tipLater = () => { tip ||= setTimeout(() => {
    tip = 0; if (api.prefs.get("markHint", false) || ctl.root.querySelector(".r-hint")) return;
    api.prefs.set("markHint", true); ctl.hint(isTouch() ? "長按書頁上的一句話，就能畫線、寫想法" : "用滑鼠選一句話，就能畫線、寫想法", 6000);
  }, 6000); };

  listen(window);
  const off = api.sync.onChange(repaint); // 從別的裝置同步過來的畫線
  ctl.cleanup.push(() => { off(); clearTimeout(tip); pieces.clear(); paint("mark", []); paint("found", []); });
  if (!document.querySelector("style[data-marks]")) document.head.append(h("style", { "data-marks": true }, CSS_TEXT));

  ctl.marks = {
    /** 有一塊書頁排好了 */
    add(i, root) {
      const doc = root.ownerDocument;
      if (doc !== document && !doc.querySelector("style[data-marks]")) { // EPUB 的書頁：自成一個小框，樣式和選字都要另外接
        const st = doc.createElement("style"); st.setAttribute("data-marks", ""); st.textContent = CSS_TEXT; doc.head.append(st);
        listen(doc.defaultView);
      }
      pieces.set(i, { i, root }); repaint();
      if (!api.prefs.get("markHint", false) && root.textContent.length > 80) tipLater();
    },
    drop(i) { if (pieces.delete(i)) repaint(); },
    clear() { pieces.clear(); hide(); now(); },
    has: (i) => pieces.has(i),
    /** 在附近幾塊找一句話，回傳它在書頁上的範圍。near：先找哪一塊；ready(第幾塊)：等那一塊排好，回傳 false 就跳過 */
    async find(near, { q, pre }, ready = () => true) {
      const s = flat(q).s, before = flat(pre || "").s, ok = []; let best = null;
      for (const i of near) {
        if (!(await ready(i)) || !pieces.has(i)) continue;
        const p = pieces.get(i), f = seek(index(p), s, before); ok.push(i);
        if (f && (!best || f.score > best.f.score)) best = { p, f };
        if (best && best.f.score > 5) break; // 前文也對得上：就是這一句
      }
      if (!best) for (const i of ok) for (const end of ["head", "tail"]) { // 一句話剛好斷在兩頁中間：找比較長的那一截
        const p = pieces.get(i), f = p && seekPart(index(p), s, end); if (f && (!best || f.size > best.f.size)) best = { p, f };
      }
      return best && best.p.root.isConnected ? rangeOf(index(best.p), best.f.a, best.f.b) : null;
    },
    flash: (range) => paint("found", range ? [range] : []),
    /** 關掉點畫線跳出來的小工具列；any：選字跳出來的也一起關、取消選字。原本就沒開回傳 false */
    shut(any) {
      if (kind !== "mark" && !(any && kind)) return false;
      if (kind === "pick") winOf(anchor).getSelection().removeAllRanges();
      hide(); return true;
    },
    repaint, tap,
  };
}
