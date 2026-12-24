// 關係圖譜的小零件：圖譜頁、書的介紹頁、我的書都會用到
import { api } from "./data.js?v=feaa0ce8ef";
import { coverEl } from "./covers.js?v=feaa0ce8ef";
import { h, isTouch } from "./reader-kit.js?v=feaa0ce8ef";

/** 小紙條：標籤是黃的、作者是藍的，跟圖上的樣子一樣 */
export const slip = (kind, text) => h("span", { class: "gr-slip " + kind }, (kind === "author" ? "✎ " : "") + text);

/** 為什麼有關。self：怎麼稱呼出發的那本書；lead：小紙條前面的字；read：給了就多一顆「翻到那一段」 */
export function whyEls(r, { self = "這本書", lead = "", read, max = 3 } = {}) {
  const out = [], say = (e, who, whom) => out.push(h("span", { class: "gr-say" }, h("b", {}, `${who}提到${whom}`), "：" + e.why, " ",
    read ? h("button", { class: "gr-jump", onclick: (ev) => { ev.stopPropagation(); read(e); } }, "翻到那一段") : null));
  if (r.cites) say(r.cites, self, "它");
  if (r.citedBy) say(r.citedBy, "它", self);
  const slips = [r.author ? slip("author", "同作者") : null, ...r.tags.slice(0, max).map((t) => slip("tag", t))].filter(Boolean);
  if (slips.length) out.push(h("span", { class: "gr-slips" }, lead, slips));
  return out;
}
/** 走一步的理由（找路、逛逛用） */
export function stepEls(g, s, read) {
  const name = (i) => `《${g.nodes[i].label}》`, hub = s.hub != null && g.nodes[s.hub];
  if (hub) return h("span", { class: "gr-slips" }, hub.kind === "author" ? "都是 " : "都有 ", slip(hub.kind, hub.label), hub.kind === "author" ? " 寫的" : null);
  return h("span", { class: "gr-say" }, h("b", {}, `${name(s.say.a)}提到${name(s.say.b)}`), "：" + s.say.why, " ", read ? h("button", { class: "gr-jump", onclick: () => read(s.say) }, "翻到那一段") : null);
}
export function stepText(g, s) {
  const hub = s.hub != null && g.nodes[s.hub], name = (i) => `《${g.nodes[i].label}》`;
  return hub ? (hub.kind === "author" ? `都是${hub.label}寫的` : `都有「${hub.label}」`) : `${name(s.say.a)}提到${name(s.say.b)}：${s.say.why}`;
}

/** 一排有關的書：封面、書名、為什麼。items：[{ book, why }] */
export const bookStrip = (items, open) => h("div", { class: "rel-row" }, items.map(({ book, why }) =>
  h("button", { class: "rel", title: book.title, onclick: () => open(book.id) }, coverEl(book, api.coverUrl(book)), h("strong", {}, book.title), h("span", { class: "rel-why" }, why))));

/** 把書單傳給家人：手機打開分享選單，電腦就複製起來 */
export async function share(text, btn) {
  const was = btn.textContent;
  try {
    if (isTouch() && navigator.share) return await navigator.share({ text });
    await navigator.clipboard.writeText(text); btn.textContent = "✓ 複製好了，貼給家人吧";
  } catch (e) { if (e.name === "AbortError") return; btn.textContent = "這個瀏覽器不能複製"; }
  setTimeout(() => (btn.textContent = was), 2400);
}
