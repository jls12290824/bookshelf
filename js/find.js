// 書內搜尋：在一本書裡找字，邊找邊列出來，點一下就跳過去
//
// 閱讀器要給 ctl.corpus：
//   ids             這本書分成哪幾塊（EPUB 一個檔案一塊，PDF 一頁一塊），照書的順序
//   ready()         可以不給；不能搜尋時回傳原因
//   text(第幾塊)    → { text, label(第幾個字) }，label 是要顯示的章名或頁碼
//   go(第幾塊, { q, pre, f, flash })   跳到那句話；pre：前面幾個字，f：在這一塊的幾分之幾
import { h, debounce, barBtn, loadScript } from "./reader-kit.js?v=87d38d8360";
import { flat } from "./textfind.js?v=87d38d8360";

const MAX = 300; // 最多列幾處
const OPENCC = "https://cdn.jsdelivr.net/npm/opencc-js@1.0.5/dist/umd/cn2t.js";
const CN = /[们这说时对会来为过还没样进动开关门问间]/g, TW = /[們這說時對會來為過還沒樣進動開關門問間]/g;

export function findTools(ctl, showSide) {
  const src = ctl.corpus, texts = new Map();
  let turn = 0, done = "", top = 0, conv = null, prep = null, closed = false, auto = null; // auto：找到第一處就直接翻過去，並說明是什麼
  ctl.cleanup.push(() => { closed = true; });

  const load = (i) => {
    if (!texts.has(i)) texts.set(i, src.text(i).then((t) => { const c = conv ? conv(t.text) : t.text; return { ...t, ...flat(c.length === t.text.length ? c : t.text) }; })
      .catch((e) => { console.warn(e); return { text: "", s: "", at: [], label: () => "" }; }));
    return texts.get(i);
  };
  const prepare = () => (prep ||= simplified().catch((e) => { console.warn(e); prep = null; }));
  async function simplified() { // 簡體書：用繁體字也要找得到，所以先轉成繁體再比對
    let cn = 0, tw = 0;
    for (const f of [0.3, 0.5, 0.7]) { const { text } = await src.text(src.ids[Math.floor(src.ids.length * f)]); cn += (text.match(CN) || []).length; tw += (text.match(TW) || []).length; }
    if (cn > 15 && cn > tw * 3) { await loadScript(OPENCC); conv = window.OpenCC.Converter({ from: "cn", to: "tw" }); }
  }

  const say = h("p", { class: "find-say", "aria-live": "polite" }), list = h("div", { class: "find-list" });
  const input = h("input", { class: "find-input", type: "search", enterkeyhint: "search", placeholder: "找這本書裡的字", "aria-label": "找這本書裡的字",
    oninput: (e) => { if (!e.isComposing) later(); }, oncompositionend: () => later(), // 注音還沒選好字時先不找
    onkeydown: (e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); ctl.side.hidden = true; } } });
  const box = h("div", { class: "find" }, h("form", { class: "find-form", onsubmit: (e) => { e.preventDefault(); input.blur(); run(); } }, input, h("button", { class: "btn primary small" }, "找")), say, list);

  function hitEl(i, t, j, len) {
    const a = t.at[j], z = t.at[j + len - 1], b = z + (t.text.codePointAt(z) > 0xffff ? 2 : 1), from = Math.max(0, a - 16), tidyUp = (s) => s.replace(/\s+/g, " ");
    const el = h("button", { class: "find-hit", onclick: () => {
      list.querySelectorAll(".on").forEach((x) => x.classList.remove("on")); el.classList.add("on");
      ctl.side.hidden = true; ctl.leave();
      Promise.resolve(src.go(i, { q: t.text.slice(a, b), pre: t.text.slice(from, a), f: a / t.text.length, flash: true })).catch(console.warn);
    } }, h("span", { class: "fh-where" }, t.label(a)),
      h("span", { class: "fh-text" }, (from ? "…" : "") + tidyUp(t.text.slice(from, a)), h("mark", {}, tidyUp(t.text.slice(a, b))), tidyUp(t.text.slice(b, b + 36)) + (b + 36 < t.text.length ? "…" : "")));
    return el;
  }
  async function run() {
    const q = input.value.trim(); if (q === done) return;
    const mine = ++turn, stale = () => mine !== turn || closed; done = q; top = 0; list.replaceChildren(); say.textContent = "";
    if (!flat(q).s) return;
    say.textContent = "找找看…";
    let why = "";
    try { why = src.ready && (await src.ready()); } catch (e) { console.warn(e); why = "讀不到這本書的文字，請再試一次。"; done = ""; }
    if (stale()) return;
    if (why) { say.textContent = why; return; }
    await prepare(); if (stale()) return;
    const key = flat(conv ? conv(q) : q).s, n = src.ids.length; let hits = 0, shown = performance.now();
    for (let x = 0; x < n && hits <= MAX; x++) {
      for (let k = x + 1; k < Math.min(n, x + 5); k++) load(src.ids[k]); // 後面幾塊先開始準備
      const t = await load(src.ids[x]); if (stale()) return;
      for (let j = t.s.indexOf(key); j >= 0 && ++hits <= MAX; j = t.s.indexOf(key, j + key.length)) list.append(hitEl(src.ids[x], t, j, key.length));
      if (auto && hits) { list.firstChild.click(); if (auto.say) ctl.hint(auto.say); auto = null; }
      if (performance.now() - shown > 150) { say.textContent = (hits ? `找到 ${hits} 處，` : "") + `還在找… ${Math.round(((x + 1) / n) * 100)}%`; await new Promise((r) => setTimeout(r)); shown = performance.now(); if (stale()) return; }
    }
    say.textContent = hits > MAX ? `超過 ${MAX} 處，只列出前面的。多打幾個字會更準。` : hits ? `找到 ${hits} 處` : `這本書裡找不到「${q}」` + (conv ? "。這是簡體書，用詞可能不一樣，例如「機率」會寫成「概率」" : "");
  }
  const later = debounce(run, 500);

  ctl.side.addEventListener("scroll", () => { if (box.isConnected && !ctl.side.hidden) top = ctl.side.scrollTop; }, { passive: true });
  /** 從關係圖譜過來：找這幾個字，翻到第一次出現的地方 */
  ctl.findFirst = (q, say) => { showSide(ctl, "書內搜尋", [box]); input.value = q; auto = { say }; run(); };
  ctl.openFind = () => {
    showSide(ctl, "書內搜尋", [box]);
    if (list.childElementCount) ctl.side.scrollTop = top; else input.focus(); // 找過了就回到剛才的清單
  };
  ctl.bar.append(barBtn("🔍", "搜尋", ctl.openFind, { title: "在這本書裡找字（Ctrl＋F）" }));
}
