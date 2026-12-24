// 在書頁上找字：把文字整理成一長串來比對，找到之後再換回書頁上的位置（畫線和書內搜尋共用）
import { tidy } from "./pdftext.js?v=ba22a7188e";

// 比對時不管空白、全形半形、大小寫；直排標點、「部首」代碼這些看起來一樣的字，先換成同一個
const memo = new Map();
const norm = (ch) => {
  let v = memo.get(ch);
  if (v === undefined) memo.set(ch, (v = tidy(ch).normalize("NFKC").toLowerCase().replace(/[\s\x00-\x1f□]/g, "")));
  return v;
};
/** 一段文字 → { s：整理過的字, at：每個字在原文的第幾個位置 } */
export function flat(text) {
  let s = "", o = 0; const at = [];
  for (const ch of text) { const v = norm(ch); s += v; for (let k = 0; k < v.length; k++) at.push(o); o += ch.length; }
  return { s, at };
}
const SKIP = "button, script, style, sup"; // 註解編號、我們自己加的按鈕不算書裡的字
/** 畫面上的一塊文字 → { s：整理過的字, node、off：每個字在哪個文字節點的第幾個位置 } */
export function textIndex(root) {
  const walk = root.ownerDocument.createTreeWalker(root, 4 /* 文字節點 */), node = [], off = []; let s = "";
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.parentElement.closest(SKIP)) continue;
    let o = 0;
    for (const ch of n.data) { const v = norm(ch); s += v; for (let k = 0; k < v.length; k++) { node.push(n); off.push(o); } o += ch.length; }
  }
  return { s, node, off };
}
const tail = (ix, k) => ix.off[k] + (ix.node[k].data.codePointAt(ix.off[k]) > 0xffff ? 2 : 1); // 第 k 個字結束的位置
/** 第 a 個字到第 b 個字（不含）在書頁上的範圍 */
export function rangeOf(ix, a, b) {
  const r = ix.node[a].ownerDocument.createRange();
  r.setStart(ix.node[a], ix.off[a]); r.setEnd(ix.node[b - 1], tail(ix, b - 1));
  return r;
}
/** 這個範圍第一行的高度。不能用整個範圍的外框：原頁文字層的換行符號都疊在左上角，跨行的句子會量錯 */
export const lineTop = (r) => (r.getClientRects()[0] || r.getBoundingClientRect()).top;
/** 反過來：書頁上選到的範圍，是第幾個字到第幾個字。沒有碰到就回傳 null */
export function spanOf(ix, range) {
  const first = (test) => { let lo = 0, hi = ix.s.length; while (lo < hi) { const m = (lo + hi) >> 1; if (test(m)) hi = m; else lo = m + 1; } return lo; };
  const a = first((k) => range.comparePoint(ix.node[k], ix.off[k]) >= 0), b = first((k) => range.comparePoint(ix.node[k], tail(ix, k)) > 0);
  return b > a ? [a, b] : null;
}

// 同一句話出現好幾次：挑前面幾個字也一樣的那一次
function nearest(s, q, pre) {
  let best = -1, score = -1;
  for (let j = s.indexOf(q); j >= 0; j = s.indexOf(q, j + 1)) {
    let k = 0; while (k < pre.length && k < j && s[j - 1 - k] === pre[pre.length - 1 - k]) k++;
    if (k > score) { best = j; score = k; }
  }
  return best < 0 ? null : { a: best, b: best + q.length, score };
}
// 只留字，不看標點和數字：同一句話在「原頁」和「文字」裡，標點和註解編號常常不太一樣
const LETTER = /[a-z\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
function loosen(s) { let t = ""; const at = []; for (let k = 0; k < s.length; k++) if (LETTER.test(s[k])) { t += s[k]; at.push(k); } return { t, at }; }
/** 在一塊文字裡找一句話（q、pre 都要先用 flat 整理過）。回傳 { a, b, score }，score 是前文對上幾個字；找不到就 null */
export function seek(ix, q, pre = "") {
  if (!q) return null;
  const hit = nearest(ix.s, q, pre); if (hit) return hit;
  const lq = loosen(q).t, z = (ix.loose ||= loosen(ix.s)); if (lq.length < 4 || lq.length < q.length * 0.5) return null;
  const near = nearest(z.t, lq, loosen(pre).t);
  return near && { a: z.at[near.a], b: z.at[near.b - 1] + 1, score: near.score };
}
/** 一句話跨到下一頁時，這一塊只有它的頭或尾：回傳找得到的最長一截（至少 6 個字） */
export function seekPart(ix, q, end) {
  const lq = loosen(q).t, z = (ix.loose ||= loosen(ix.s)), cut = (m) => (end === "head" ? lq.slice(0, m) : lq.slice(-m));
  let lo = 0, hi = lq.length; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (z.t.includes(cut(m))) lo = m; else hi = m - 1; }
  if (lo < 6) return null;
  const j = end === "head" ? z.t.lastIndexOf(cut(lo)) : z.t.indexOf(cut(lo));
  return { a: z.at[j], b: z.at[j + lo - 1] + 1, size: lo };
}

const BLOCK = "p, li, h1, h2, h3, h4, h5, h6, blockquote, dd, dt, td, th, figcaption, div, section";
const word = (c) => /[A-Za-z0-9À-ɏ]/.test(c || "");
/** 選到的範圍（null＝整塊）→ 純文字：去掉註解編號，段落之間換行；原頁的文字層一行一行是分開的，直接接起來。
 *  onEl(元素, 前面有幾個字)：經過每個元素時呼叫，用來記章名在哪裡 */
export function plainText(range, root, onEl) {
  const walk = root.ownerDocument.createTreeWalker(root, 5 /* 元素＋文字節點 */), layer = root.classList.contains("pdf-text"); let out = "", last = null;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (range && !range.intersectsNode(n)) continue;
    let t = "";
    if (n.nodeType === 1) { onEl && onEl(n, out.length); if (n.classList.contains("pt-gl")) t = "□"; else continue; } // 檔案沒記下是什麼字的字
    else {
      if (n.parentElement.closest(SKIP)) continue;
      t = range ? n.data.slice(n === range.startContainer ? range.startOffset : 0, n === range.endContainer ? range.endOffset : n.length) : n.data;
    }
    t = tidy(t).replace(/\x03/g, "□").replace(/\s+/g, " "); if (!t) continue;
    const box = layer ? null : (n.nodeType === 1 ? n : n.parentElement).closest(BLOCK);
    if (out && t.trim()) { if (box !== last) out = out.trimEnd() + "\n"; else if (layer && word(out[out.length - 1]) && word(t[0])) out += " "; }
    out += out.endsWith("\n") ? t.trimStart() : t; if (t.trim()) last = box;
  }
  return range ? out.trim() : out;
}
