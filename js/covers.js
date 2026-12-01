// 沒有封面的書：自動畫一張手繪風封面（書名直排、水彩色塊、手繪邊框）
import { catOf } from "./config.js?v=1c568cc8ba";

function hash(s) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0), 16777619); return h >>> 0; }
function rng(seed) { return () => ((seed = Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x6d2b79f5) >>> 0) / 4294967296; }
const SVGNS = "http://www.w3.org/2000/svg";
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function drawCover(book) {
  const r = rng(hash(book.id));
  const base = catOf(book.category).color;
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 200 300");
  svg.setAttribute("class", "gen-cover");
  svg.innerHTML = `<rect width="200" height="300" fill="#fbf5e8"/>
    <circle cx="${40 + r() * 120}" cy="${60 + r() * 60}" r="${70 + r() * 30}" fill="${base}" opacity=".35" filter="url(#wobble)"/>
    <circle cx="${30 + r() * 140}" cy="${200 + r() * 60}" r="${50 + r() * 30}" fill="${base}" opacity=".22" filter="url(#wobble)"/>`;
  if (window.rough) {
    const rc = rough.svg(svg), seed = Math.floor(r() * 1000) + 1;
    svg.appendChild(rc.rectangle(10, 10, 180, 280, { roughness: 1.6, stroke: "#3f3328", strokeWidth: 1.6, seed }));
    svg.appendChild(rc.line(24, 256, 176, 258, { roughness: 1.4, stroke: base, strokeWidth: 2.4, seed }));
  }
  // 書名：去掉「楚留香傳奇1：」這類前綴後直排
  let title = book.title.replace(/[（(].*?[)）]/g, "");
  const parts = title.split(/[：:]/);
  const main = parts.length > 1 && book.series ? parts[1] : parts[0];
  const chars = [...main.replace(/[，,、。！!？?…\s]/g, "")].slice(0, 14);
  const perCol = chars.length > 7 ? Math.ceil(chars.length / 2) : chars.length;
  const size = Math.min(34, 190 / perCol);
  const cols = [];
  for (let i = 0; i < chars.length; i += perCol) cols.push(chars.slice(i, i + perCol));
  const x0 = 100 + ((cols.length - 1) * size * 1.15) / 2;
  cols.forEach((col, ci) => {
    col.forEach((ch, i) => {
      const t = document.createElementNS(SVGNS, "text");
      t.setAttribute("x", x0 - ci * size * 1.15);
      t.setAttribute("y", 44 + size + i * size * 1.05);
      t.setAttribute("text-anchor", "middle");
      t.setAttribute("font-size", size);
      t.setAttribute("class", "gen-title");
      t.textContent = ch;
      svg.appendChild(t);
    });
  });
  const sub = book.series && book.vol ? `${book.series}・${book.vol}` : "";
  svg.insertAdjacentHTML("beforeend",
    (sub ? `<text x="22" y="34" font-size="11" class="gen-sub">${esc(sub)}</text>` : "") +
    `<text x="176" y="280" font-size="13" text-anchor="end" class="gen-author">${esc(book.author || "")}</text>`);
  return svg;
}

// 封面元素：有圖用圖，沒圖畫一張
// 看到才載入（Google 版的封面要下載）
const lazyIO = "IntersectionObserver" in window ? new IntersectionObserver((ents) => ents.forEach((e) => {
  if (e.isIntersecting) { lazyIO.unobserve(e.target); e.target._load && e.target._load(); }
}), { rootMargin: "300px 600px" }) : null;

// url：網址字串，或 Google 版的「需要時才下載」函式（回傳 Promise<網址>）
export function coverEl(book, url) {
  const wrap = document.createElement("div");
  wrap.className = "cover";
  const fallback = () => { wrap.classList.remove("is-loading"); wrap.replaceChildren(drawCover(book)); };
  const setImg = (src) => {
    if (!src) return fallback();
    const img = new Image();
    img.loading = "lazy"; img.decoding = "async"; img.alt = book.title; img.src = src;
    img.onload = () => wrap.classList.remove("is-loading");
    img.onerror = fallback;
    wrap.replaceChildren(img);
  };
  if (typeof url === "function") {
    wrap.classList.add("is-loading");
    wrap._load = () => url().then(setImg, fallback);
    if (lazyIO) lazyIO.observe(wrap); else wrap._load();
  } else if (url) setImg(url);
  else wrap.appendChild(drawCover(book));
  return wrap;
}
