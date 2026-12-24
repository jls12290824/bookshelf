// 筆記面板：不用打開書，就能看、改、刪一本書的筆記，或點某一則直接跳到那個位置繼續讀
// 介紹頁的「🔖 筆記」和「我的書 → 📒 筆記本」都用這個面板
import { api } from "./data.js?v=ba22a7188e";
import { coverEl } from "./covers.js?v=ba22a7188e";
import { sfx } from "./sound.js?v=ba22a7188e";

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
};
const fmtDate = (t) => new Date(t).toLocaleDateString("zh-TW", { year: "numeric", month: "numeric", day: "numeric" });
const whereLabel = (n) => (n.where && n.where.label) || "書籤";
const icon = (n) => (n.quote ? "🖍 " : "🔖 "); // 畫線、書籤
/** 一則筆記要跳去哪裡：畫線的會帶著那句話，才能停在那一句上 */
export const spotOf = (n) => (n.quote && n.where ? { ...n.where, q: n.quote } : n.where || null);

export const noteCount = (id) => api.notes.get(id).length;

// 把筆記存成 Markdown 檔（依閱讀時間由舊到新）
export function exportMd(book, notes) {
  const md = [`# 《${book.title}》讀書筆記`, book.author ? `作者：${book.author}` : "", "",
    ...notes.slice().reverse().map((n) => `## ${whereLabel(n)}\n\n${[n.quote && n.quote.split("\n").map((l) => "> " + l).join("\n>\n"), n.text].filter(Boolean).join("\n\n") || "（書籤）"}\n\n<sub>${new Date(n.at).toLocaleString("zh-TW")}</sub>\n`)].join("\n");
  const a = h("a", { href: URL.createObjectURL(new Blob([md], { type: "text/markdown" })), download: `${book.title}-筆記.md` });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// 在一則筆記裡標出搜尋字
function highlight(text, q) {
  if (!q) return [text];
  const out = [], low = text.toLowerCase(), ql = q.toLowerCase();
  let i = 0, j;
  while ((j = low.indexOf(ql, i)) >= 0) { out.push(text.slice(i, j), h("mark", {}, text.slice(j, j + q.length))); i = j + q.length; }
  out.push(text.slice(i));
  return out;
}

/**
 * 打開一本書的筆記面板
 * onJump(where)：按某則筆記的位置（或「開始閱讀」時 where 為 null）
 * onClose()：關掉面板時（讓呼叫的地方更新筆記數）
 */
export function openNotebook(book, { onJump, onClose, focusAt } = {}) {
  const id = book.id;
  const listEl = h("div", { class: "nb-list" });
  const countEl = h("span", { class: "nb-count" });
  const exportBtn = h("button", { class: "btn ghost small", onclick: () => { exportMd(book, api.notes.get(id)); sfx.pop(); } }, "⤓ 匯出成 Markdown");

  const save = (list) => { api.notes.set(id, list); render(); };
  function noteEl(n) {
    const textBox = h("div", { class: "nb-text" }, n.text ? n.text : n.quote ? null : h("span", { class: "nb-empty-text" }, "（只有書籤，沒有文字）"));
    const editBtn = h("button", { class: "nb-mini", onclick: () => {
      const ta = h("textarea", { class: "note-input", rows: 4 }); ta.value = n.text || "";
      const done = (keep) => {
        if (keep) { const l = api.notes.get(id), x = l.find((y) => y.at === n.at); if (x) { x.text = ta.value.trim(); x.edited = Date.now(); save(l); sfx.pencil(); return; } }
        render();
      };
      textBox.replaceChildren(ta, h("div", { class: "nb-edit-actions" },
        h("button", { class: "btn primary small", onclick: () => done(true) }, "儲存"),
        h("button", { class: "btn ghost small", onclick: () => done(false) }, "取消")));
      ta.focus();
    } }, n.quote && !n.text ? "寫想法" : "編輯");
    const delBtn = h("button", { class: "nb-mini danger", onclick: () => {
      if (!confirm(n.quote ? "刪除這則畫線？刪除後就找不回來了。" : "刪除這則筆記？刪除後就找不回來了。")) return;
      save(api.notes.get(id).filter((y) => y.at !== n.at)); sfx.pop();
    } }, "刪除");
    const el = h("article", { class: "nb-note", "data-at": n.at },
      h("button", { class: "nb-where", title: "打開書，跳到這個位置", onclick: () => { close(); onJump && onJump(spotOf(n)); } }, icon(n) + whereLabel(n) + " ›"),
      n.quote ? h("blockquote", { class: "note-quote" }, n.quote) : null, textBox,
      h("div", { class: "nb-foot" }, h("span", {}, fmtDate(n.at)), h("span", { class: "nb-tools" }, editBtn, delBtn)));
    return el;
  }
  function render() {
    const notes = api.notes.get(id);
    countEl.textContent = notes.length ? `${notes.length} 則` : "";
    exportBtn.hidden = !notes.length;
    listEl.replaceChildren(...(notes.length ? notes.map(noteEl)
      : [h("div", { class: "nb-none" }, h("p", {}, "這本書還沒有筆記。"), h("p", { class: "nb-hint" }, "讀書時選一句話就能畫線；按上方工具列的「🔖 筆記」，可以在讀到的地方記下想法。"))]));
  }

  const panel = h("div", { class: "nb-panel", role: "dialog", "aria-modal": "true", "aria-label": `《${book.title}》的筆記` },
    h("header", { class: "nb-head" },
      h("div", { class: "nb-cover" }, coverEl(book, api.coverUrl(book))),
      h("div", { class: "nb-info" }, h("div", { class: "nb-kicker" }, "📒 讀書筆記 ", countEl), h("h3", {}, `《${book.title}》`), book.author ? h("div", { class: "nb-author" }, book.author) : null),
      h("button", { class: "detail-close nb-close", "aria-label": "關閉", onclick: () => close() }, "✕")),
    listEl,
    h("footer", { class: "nb-actions" },
      book.file && /\.(pdf|epub)$/i.test(book.file) ? h("button", { class: "btn primary small", onclick: () => { close(); onJump && onJump(null); } }, "📖 打開這本書") : null,
      exportBtn));
  const wrap = h("div", { class: "nb-modal", onclick: (e) => { if (e.target === wrap) close(); } }, panel);
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  function close() {
    if (!wrap.isConnected) return;
    document.removeEventListener("keydown", onKey, true);
    wrap.remove();
    if (!document.querySelector(".modal, .nb-modal")) document.body.classList.remove("noscroll");
    onClose && onClose();
  }
  render();
  document.body.append(wrap);
  document.body.classList.add("noscroll");
  document.addEventListener("keydown", onKey, true);
  sfx.pop();
  panel.animate([{ opacity: 0, transform: "translateY(16px) scale(.98)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: "ease-out" });
  if (focusAt) { const el = listEl.querySelector(`[data-at="${focusAt}"]`); if (el) { el.classList.add("flash"); setTimeout(() => el.scrollIntoView({ block: "center" }), 60); } }
  return { close };
}

/**
 * 「我的書」裡的筆記本：列出有筆記的書（最近寫的在前），加上搜尋全部筆記
 * books：全部書目；open(book, focusAt)：打開某本書的筆記面板
 */
export function notebookSection(books, { open }) {
  const byId = Object.fromEntries(books.map((b) => [b.id, b]));
  const all = Object.entries(api.notes.all())
    .filter(([id]) => byId[id])
    .map(([id, notes]) => ({ book: byId[id], notes, last: Math.max(...notes.map((n) => n.edited || n.at)) }))
    .sort((a, z) => z.last - a.last);
  const total = all.reduce((s, x) => s + x.notes.length, 0);
  const sec = h("section", { class: "shelf-section notebook" },
    h("h3", { class: "sub-title alone" }, "📒 筆記本", all.length ? h("span", { class: "nb-sum" }, `${all.length} 本書 · ${total} 則筆記`) : null));
  if (!all.length) {
    sec.append(h("p", { class: "empty" }, "讀書時畫的線，還有在「🔖 筆記」寫下的想法，會整理在這裡。"));
    return sec;
  }
  const results = h("div", { class: "nb-results" });
  const grid = h("div", { class: "nb-grid" }, all.map(({ book, notes }) => {
    const latest = notes.find((n) => n.text || n.quote) || notes[0];
    return h("button", { class: "nb-card", onclick: () => open(book) },
      h("div", { class: "nb-card-cover" }, coverEl(book, api.coverUrl(book))),
      h("div", { class: "nb-card-body" },
        h("strong", {}, book.title),
        h("span", { class: "nb-card-count" }, `🔖 ${notes.length} 則 · ${fmtDate(Math.max(...notes.map((n) => n.edited || n.at)))}`),
        h("p", { class: "nb-card-text" }, latest.text || latest.quote || `書籤：${whereLabel(latest)}`)));
  }));
  const search = h("input", { class: "nb-search", type: "search", placeholder: "🔍 搜尋所有筆記，例如「習慣」", "aria-label": "搜尋筆記",
    oninput: () => {
      const q = search.value.trim();
      grid.hidden = !!q; results.hidden = !q;
      if (!q) return;
      const ql = q.toLowerCase(), hits = [];
      for (const { book, notes } of all) for (const n of notes)
        if (`${n.quote || ""}\n${n.text || ""}`.toLowerCase().includes(ql) || whereLabel(n).toLowerCase().includes(ql) || book.title.toLowerCase().includes(ql)) hits.push({ book, n });
      results.replaceChildren(h("p", { class: "nb-hit-sum" }, hits.length ? `找到 ${hits.length} 則筆記` : "沒有找到符合的筆記"),
        ...hits.map(({ book, n }) => h("button", { class: "nb-hit", onclick: () => open(book, n.at) },
          h("span", { class: "nb-hit-book" }, `《${book.title}》 · ${whereLabel(n)}`),
          h("span", { class: "nb-hit-text" }, ...highlight([n.quote, n.text].filter(Boolean).join("\n") || "（書籤）", q)))));
    } });
  results.hidden = true;
  sec.append(search, grid, results);
  return sec;
}
