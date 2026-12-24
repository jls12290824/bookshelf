// 讀完的日期：記在「讀過」裡。介紹頁可以改、讀到最後關上書會問一聲、「我的書」依年份排
import { api } from "./data.js?v=ba22a7188e";
import { h } from "./reader-kit.js?v=ba22a7188e";
import { sfx } from "./sound.js?v=ba22a7188e";

const two = (n) => String(n).padStart(2, "0");
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

export const isRead = (b) => !!(api.shelf.get().read[b.id] ?? b.read);
/** 哪天讀完的：「2026-12-24」；只記得年月就是「2024-08」「2024」；沒有記日期是空字串 */
export const readDay = (b) => { const v = api.shelf.get().read[b.id]; return typeof v === "string" ? v : ""; };
/** v：讀完的日期、true（讀過，不記得哪天）、false（還沒讀過） */
export function setRead(b, v) { const s = api.shelf.get(); s.read[b.id] = v; api.shelf.set(s); window.dispatchEvent(new Event("shelf-changed")); }
/** 讀完了，而且之後沒有再翻開來讀：不算「正在讀」。p：閱讀進度 */
export const isDone = (b, p) => isRead(b) && (p.pct >= 0.95 || (p.at || 0) <= api.shelf.readAt(b.id));
/** 今年讀完幾本 */
export const thisYear = (books) => books.filter((b) => readDay(b).startsWith(today().slice(0, 4))).length;

/** 「2026/12/24 讀完」「2024 年 8 月讀完」「2024 年讀完」 */
export function dayText(day) {
  const [y, m, d] = day.split("-").map(Number);
  return (d ? `${y}/${m}/${d} ` : m ? `${y} 年 ${m} 月` : `${y} 年`) + "讀完";
}
/** 封面上的小字：「12/24」「8 月」，只有年份就不寫 */
export function dayShort(day) { const [, m, d] = day.split("-").map(Number); return d ? `${m}/${d}` : m ? `${m} 月` : ""; }

/** 介紹頁：讀過的書多一行「哪天讀完的」，可以改；只記得哪一年也可以 */
export function dayLine(b) {
  const el = h("div", { class: "day-line" }), link = (text, onclick) => h("button", { class: "day-link", onclick }, text);
  const show = () => {
    const day = readDay(b), now = day === today(); el.hidden = !isRead(b);
    el.replaceChildren(h("span", {}, "📅 " + (now ? "今天讀完" : day ? dayText(day) : "沒有記哪天讀完")), link(now ? "不是今天？" : day ? "改日期" : "補上日期", edit));
  };
  const edit = () => {
    const [Y, M, D] = today().split("-").map(Number), [y0, m0, d0] = (readDay(b) || String(Y)).split("-");
    const pick = (label) => h("select", { "aria-label": label }), y = pick("哪一年讀完"), m = pick("幾月讀完"), d = pick("幾號讀完");
    const fill = (sel, none, list, keep) => { sel.replaceChildren(h("option", { value: "" }, none), ...list.map(([v, t]) => h("option", { value: v }, t))); sel.value = list.some(([v]) => v === keep) ? keep : ""; sel.disabled = !list.length; };
    const upTo = (n, unit) => Array.from({ length: n }, (_, i) => [two(i + 1), `${i + 1} ${unit}`]);
    const refit = (mm = m.value, dd = d.value) => { // 年份決定有哪些月份，月份決定有幾天；還沒到的日子不能選
      const yy = +y.value; fill(m, "不記得幾月", yy ? upTo(yy === Y ? M : 12, "月") : [], mm);
      const mo = +m.value; fill(d, "不記得幾號", mo ? upTo(yy === Y && mo === M ? D : new Date(yy, mo, 0).getDate(), "日") : [], dd);
    };
    fill(y, "不記得哪年", Array.from({ length: 70 }, (_, i) => [String(Y - i), `${Y - i} 年`]), y0); refit(m0, d0);
    y.onchange = m.onchange = () => refit();
    el.replaceChildren(y, m, d, h("button", { class: "btn small", onclick: () => { setRead(b, [y.value, m.value, d.value].filter(Boolean).join("-") || true); sfx.pencil(); show(); } }, "好"), link("取消", show));
    y.focus({ preventScroll: true });
  };
  show();
  return { el, show };
}

// ── 讀到最後面才關上書：問一聲讀完了沒，順手把日期記下來
let card = null;
const hide = () => { if (card) card.remove(); card = null; };
window.addEventListener("hashchange", hide);
window.addEventListener("shelf-changed", hide);
/** 說「還沒」就先不問，讀得更後面才再問；都到最後一頁了還說「還沒」，就不再問。done()：記下來之後要做的事 */
export function askDone(b, done) {
  hide();
  const p = api.progress.get(b.id), later = api.prefs.get("askedDone", {});
  if (!p || readDay(b) || p.pct < Math.max(0.95, later[b.id] || 0)) return;
  card = h("div", { class: "ask-done", role: "region", "aria-label": "讀完了嗎" }, h("p", {}, `《${b.title}》讀完了嗎？`),
    h("button", { class: "btn primary small", onclick: () => { setRead(b, today()); done(); } }, "🎉 讀完了"),
    h("button", { class: "btn small", onclick: () => { api.prefs.set("askedDone", { ...later, [b.id]: p.pct >= 0.99 ? 2 : Math.min(0.99, p.pct + 0.02) }); hide(); sfx.pop(); } }, "還沒"));
  document.body.append(card);
}
