// 關係圖譜的資料和計算（不碰畫面）
// 點：書（同一套收成一個點）、標籤、作者；分類名稱也當成一個點，排版時書才會讓出寫字的位置
// 線：書有這個標籤、書是這位作者寫的、書裡提到另一本書
import { MENTIONS } from "./links.js?v=81f2c737db";

/** 圖上放不下長書名：去掉副標題和括號；雜誌去掉刊名 */
export function shortName(b) {
  let t = b.title.replace(/[（(].*?[)）]/g, "").trim();
  if (b.sub && t.startsWith(b.sub)) t = t.slice(b.sub.length).trim();
  const main = t.split(/[：:]/)[0].trim();
  return main.length > 1 ? main : t;
}

/** 合寫的書用「、」分開，每一位都算 */
const authorsOf = (b) => [...new Set((b.author || "").split("、").map((s) => s.trim()).filter(Boolean))];

export function buildGraph(books) {
  const nodes = [], edges = [], sets = new Map(), at = {}, byId = {}; // at：書號 → 第幾個點
  const add = (n) => { n.i = nodes.length; n.links = []; nodes.push(n); return n; };
  const link = (a, b, kind, more) => {
    const e = edges.length; edges.push({ i: e, a: a.i, b: b.i, kind, ...more });
    a.links.push({ to: b.i, kind, out: true, e }); b.links.push({ to: a.i, kind, out: false, e });
  };
  books.forEach((b, order) => {
    const key = b.series || b.id; byId[b.id] = b;
    if (!sets.has(key)) sets.set(key, add({ kind: "book", key, books: [], born: order }));
    sets.get(key).books.push(b); at[b.id] = sets.get(key).i;
  });
  for (const n of sets.values()) {
    n.books.sort((a, z) => (a.vol || 0) - (z.vol || 0));
    n.book = n.books[0]; n.cat = n.book.category;
    n.label = n.books.length > 1 ? n.book.series : shortName(n.book);
    n.full = n.books.length > 1 ? n.book.series : n.book.title;
  }
  for (const n of sets.values()) if ([...sets.values()].some((m) => m !== n && m.label === n.label)) n.label = n.full.replace(/[（(].*?[)）]/g, ""); // 短書名剛好一樣的，寫完整一點才分得出來
  // 標籤、作者：要有兩本（套）以上共用，才連得起東西。born：第幾本書上架時連起來的
  const hubs = (kind, namesOf) => {
    const m = new Map();
    for (const n of sets.values()) for (const t of new Set(n.books.flatMap(namesOf))) if (t) m.set(t, [...(m.get(t) || []), n]);
    for (const [t, list] of m) if (list.length > 1) { const hub = add({ kind, key: kind + ":" + t, label: t, full: t, born: list[1].born }); list.forEach((n) => link(n, hub, kind)); }
  };
  hubs("tag", (b) => b.tags || []);
  hubs("author", authorsOf);
  for (const n of [...sets.values()]) if (!nodes.some((m) => m.kind === "cat" && m.cat === n.cat)) add({ kind: "cat", key: "cat:" + n.cat, cat: n.cat, label: n.cat, short: n.cat.split("・")[0], full: n.cat, born: n.born }); // short：手機看全圖時用的短名稱
  const seen = new Set();
  for (const [from, list] of Object.entries(MENTIONS)) for (const [to, why, find] of list) {
    const a = nodes[at[from]], b = nodes[at[to]], k = a && b && a.i + ">" + b.i;
    if (!k || a === b || seen.has(k)) continue;
    seen.add(k); link(a, b, "mention", { from, to, why, find: find ?? shortName(byId[to]) });
  }
  return { books, nodes, edges, at, byId };
}
/** 一套書讀到哪了就拿下一集，單本就是它自己 */
export const nextVol = (n, read) => n.books[n.books.map(read).lastIndexOf(true) + 1] || n.book;
let last = null;
/** 同一份書目只算一次：圖譜、介紹頁、我的書都用同一張 */
export const graphOf = (books) => (last && last.books === books ? last : (last = buildGraph(books)));

/** 跟這本書有關的書，最有關的在前面：互相提到最重，再來是同作者，共用的標籤越少見越重 */
export function related(g, i) {
  const out = new Map();
  const of = (j) => { if (!out.has(j)) out.set(j, { i: j, score: 0, tags: [], author: "", cites: null, citedBy: null, hubs: [] }); return out.get(j); };
  for (const l of g.nodes[i].links) {
    const t = g.nodes[l.to];
    if (t.kind === "book") { const r = of(t.i); r.score += 3; r[l.out ? "cites" : "citedBy"] = g.edges[l.e]; continue; }
    for (const m of t.links) {
      if (m.to === i) continue;
      const r = of(m.to); r.hubs.push(t.i);
      if (t.kind === "author") { r.score += 2; r.author = t.label; } else r.score += 1 / Math.log2(1 + t.links.length);
    }
  }
  for (const r of out.values()) { // 最能說明關係的排前面：作者，再來是少見的標籤
    r.hubs.sort((a, z) => (g.nodes[z].kind === "author") - (g.nodes[a].kind === "author") || g.nodes[a].links.length - g.nodes[z].links.length);
    r.tags = r.hubs.map((t) => g.nodes[t]).filter((t) => t.kind === "tag").map((t) => t.label);
  }
  return [...out.values()].sort((a, z) => z.score - a.score || a.i - z.i);
}
const lineTo = (g, i, j) => g.nodes[i].links.find((l) => l.to === j).e;
/** 從 i 走到有關的那本，走哪條線：書裡提到 > 同作者 > 最少見的標籤 */
export function stepTo(g, i, r) {
  const say = r.cites || r.citedBy;
  return say ? { from: i, to: r.i, say, hub: null, lines: [say.i] } : { from: i, to: r.i, say: null, hub: r.hubs[0], lines: [lineTo(g, i, r.hubs[0]), lineTo(g, r.hubs[0], r.i)] };
}

/** 兩本書怎麼連：越少見的標籤、書裡直接提到的，走起來越近。走不到就回傳 null */
export function findPath(g, a, b) {
  const n = g.nodes.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n);
  dist[a] = 0;
  for (;;) {
    let i = -1; for (let j = 0; j < n; j++) if (!done[j] && dist[j] < Infinity && (i < 0 || dist[j] < dist[i])) i = j;
    if (i < 0) return null;
    if (i === b) break;
    done[i] = 1;
    for (const l of g.nodes[i].links) {
      const hub = g.nodes[i].kind === "book" ? g.nodes[l.to] : g.nodes[i];
      const d = dist[i] + (l.kind === "mention" ? 1.15 : .5 + .16 * Math.log2(hub.links.length)) + (l.to !== b && g.nodes[l.to].cat === "雜誌・刊物" ? .6 : 0); // 雜誌什麼都談，盡量不要拿來當中間那本
      if (d < dist[l.to]) { dist[l.to] = d; prev[l.to] = i; }
    }
  }
  const ids = [b]; while (ids[0] !== a) ids.unshift(prev[ids[0]]);
  const steps = [];
  for (let k = 0; k < ids.length - 1;) {
    const i = ids[k], hub = g.nodes[ids[k + 1]].kind === "book" ? null : ids[k + 1], j = hub == null ? ids[k + 1] : ids[k + 2];
    if (hub == null) { const say = g.edges[lineTo(g, i, j)]; steps.push({ from: i, to: j, say, hub, lines: [say.i] }); k++; } else { steps.push({ from: i, to: j, say: null, hub, lines: [lineTo(g, i, hub), lineTo(g, hub, j)] }); k += 2; }
  }
  return steps;
}

/** 下一本讀什麼：從讀過、收藏、正在讀的書出發，找最有關、還沒讀的。
 *  read、fav、busy：讀過了沒、有沒有收藏、是不是正在讀。每本只看最有力的三個理由，才不會都被熱門標籤佔走 */
export function suggest(g, { read, fav, busy }) {
  const found = new Map(), seeds = [], cat = (o) => g.nodes[o.i].cat, like = (b) => (fav(b) ? 1.5 : busy(b) ? 1.2 : read(b) ? 1 : 0);
  const of = (i) => { if (!found.has(i)) found.set(i, { i, from: [], score: 0, next: null, fav: false }); return found.get(i); };
  for (const n of g.nodes) {
    if (n.kind !== "book") continue;
    const w = Math.max(...n.books.map(like)); if (!w) continue;
    seeds.push(n.i);
    const upTo = n.books.map(read).lastIndexOf(true), next = upTo >= 0 && n.books.slice(upTo + 1).find((b) => !read(b));
    if (next) Object.assign(of(n.i), { next, score: 9 }); // 一套書讀到一半：接著讀下一集最自然
    else if (n.books.some(fav) && !n.books.some(read)) Object.assign(of(n.i), { fav: true, score: 2 }); // 收藏了還沒讀
    for (const r of related(g, n.i)) of(r.i).from.push({ i: n.i, r, s: r.score * w });
  }
  const list = [...found.values()].filter((o) => o.next || !g.nodes[o.i].books.some((b) => read(b) || busy(b))); // 讀過的、正在讀的不用再推薦
  for (const o of list) { o.from.sort((a, z) => z.s - a.s); o.from.slice(0, 3).forEach((f, k) => (o.score += f.s / (k + 1))); }
  list.sort((a, z) => z.score - a.score || a.i - z.i);
  const out = []; // 每五本一批，同一類最多兩本，才不會全是同一種書
  while (list.length) {
    const batch = out.slice(out.length - (out.length % 5)).map(cat), k = list.findIndex((o) => batch.filter((c) => c === cat(o)).length < 2);
    out.push(...list.splice(Math.max(0, k), 1));
  }
  return { list: out, seeds };
}

/** 逛逛：從這本書可以往哪裡走，給三條不一樣的路：最有關的、換一個分類的、碰碰運氣的。
 *  走過去就沒路的先不給；三條路盡量走不同的線，才不會都是同一個標籤 */
export function nextStops(g, i, seen) {
  const all = related(g, i).filter((r) => !seen.has(r.i)), alive = all.filter((r) => related(g, r.i).some((x) => x.i !== i && !seen.has(x.i)));
  const pool = alive.length ? alive : all, out = [], cat = (r) => g.nodes[r.i].cat, road = (r) => (r.cites || r.citedBy ? "say" + r.i : r.hubs[0]);
  const fresh = (r) => !out.some((o) => road(o) === road(r)), take = (r) => { if (r) { out.push(r); pool.splice(pool.indexOf(r), 1); } };
  take(pool[0]);
  take(pool.find((r) => fresh(r) && cat(r) !== g.nodes[i].cat) || pool.find((r) => cat(r) !== g.nodes[i].cat) || pool.find(fresh));
  while (out.length < 3 && pool.length) { const p = pool.some(fresh) ? pool.filter(fresh) : pool; take(p[Math.floor(Math.random() ** 1.5 * Math.min(p.length, 10))]); }
  return out;
}

/** 書櫃小發現：最常被其他書提到的書；分類差很遠、卻有共同點的兩本書 */
export function discover(g) {
  const books = g.nodes.filter((n) => n.kind === "book"), size = {}, near = {}, pairs = [];
  const cited = books.map((n) => ({ i: n.i, by: n.links.filter((l) => l.kind === "mention" && !l.out).map((l) => l.to) })).filter((r) => r.by.length > 1).sort((a, z) => z.by.length - a.by.length);
  const both = (a, b) => [a.cat, b.cat].sort().join("|");
  for (const n of books) size[n.cat] = (size[n.cat] || 0) + 1;
  for (const n of books) for (const r of related(g, n.i)) if (r.i > n.i) { const m = g.nodes[r.i], k = both(n, m); near[k] = (near[k] || 0) + 1; if (m.cat !== n.cat && !r.cites && !r.citedBy && !r.author && !k.includes("雜誌")) pairs.push({ a: n.i, b: m.i, r, k }); }
  for (const p of pairs) { const [x, y] = p.k.split("|"); p.odd = p.r.score / (.03 + near[p.k] / size[x] / size[y]); } // 兩個分類平常越少來往，越想不到
  pairs.sort((a, z) => z.odd - a.odd);
  const used = {}, odd = pairs.filter((p) => { const ok = !used[p.a] && !used[p.b]; if (ok) used[p.a] = used[p.b] = 1; return ok; }).slice(0, 18); // 同一本只出現一次
  return { cited, odd };
}

/** 作者排行榜：書櫃裡有兩本以上的作者。套書一集算一本，雜誌不算；本數一樣就並列同一名。i：點了要去圖上的哪裡（只寫了一套書的作者在圖上沒有自己的點，就去那套書） */
export function writers(g) {
  const all = new Map(), spot = new Map(g.nodes.filter((n) => n.kind === "author").map((n) => [n.label, n.i]));
  for (const b of g.books) if (!b.category.includes("雜誌")) for (const a of authorsOf(b)) all.set(a, [...(all.get(a) || []), b]);
  const list = [...all].filter(([, books]) => books.length > 1).map(([name, books]) => ({ name, books, i: spot.get(name) ?? g.at[books[0].id] })).sort((a, z) => z.books.length - a.books.length);
  list.forEach((w, k) => (w.no = k && list[k - 1].books.length === w.books.length ? list[k - 1].no : k + 1));
  return list;
}

// 每次打開都要長得一樣，才記得住哪本書在哪裡：不用亂數，用名字算出固定的位置
const hash = (s) => { let v = 2166136261; for (const c of s) v = Math.imul(v ^ c.codePointAt(0), 16777619); return (v >>> 0) / 4294967296; };

/** 分類名稱寫多大、用全名還是短名稱（拉遠時放不下全名） */
export const catFont = (k) => Math.max(14.5, Math.min(32, 19 * Math.sqrt(k)));
export const catLabel = (n, k) => (k < .62 ? n.short : n.label);

/** 排版：有連線的互相拉近、其他互相推開、同一類的書往一起靠、誰都不要疊到誰。
 *  單位是「放大 1 倍時的像素」。wide：畫面寬是高的幾倍，圖會長成差不多的形狀；k0：看全圖時大約縮到幾倍，字不會跟著縮小，位子要留大一點 */
export function makeLayout(g, wide = 1.6, k0 = .8) {
  const { nodes, edges } = g, n = nodes.length;
  const x = new Float64Array(n), y = new Float64Array(n), vx = new Float64Array(n), vy = new Float64Array(n);
  const ex = new Float64Array(n), ey = new Float64Array(n), q = new Float64Array(n); // 佔的半寬、半高、推力
  const pins = new Map();
  const cats = nodes.filter((a) => a.kind === "cat").map((a) => a.cat), cat = nodes.map((a) => cats.indexOf(a.cat));
  const sx = Math.sqrt(wide), sy = 1 / sx, gx = .07 / wide ** 1.5, gy = .07 * wide ** 1.5; // 往中間靠的力，寬的畫面上下壓扁一點
  const tight = k0 < .5 ? .7 : 1; // 手機一開始放不下那麼多標籤紙條，可以排密一點
  nodes.forEach((a, i) => {
    if (a.kind === "book") {
      const t = (cat[i] / cats.length) * Math.PI * 2 + (hash(a.key) - .5) * .5, r = 220 + hash("r" + a.key) * 160;
      x[i] = Math.cos(t) * r * sx; y[i] = Math.sin(t) * r * sy;
      ex[i] = 16; ey[i] = 22; q[i] = 48;
    } else if (a.kind === "cat") {
      const t = cat[i] / cats.length * Math.PI * 2; x[i] = Math.cos(t) * 300 * sx; y[i] = Math.sin(t) * 300 * sy;
      ex[i] = (catLabel(a, k0).length * catFont(k0) / 2 + 5) / k0; ey[i] = (catFont(k0) * .8 + 1) / k0; q[i] = 20;
    } else {
      for (const l of a.links) { x[i] += x[l.to] / a.links.length; y[i] += y[l.to] / a.links.length; }
      x[i] += (hash(a.key) - .5) * 40; y[i] += (hash("y" + a.key) - .5) * 40;
      ex[i] = (hubWidth(a) / 2 + 5) * tight; ey[i] = 15; q[i] = 48 + a.links.length * 8;
    }
  });

  function tick(alpha) {
    for (const e of edges) { // 連線像彈簧；連得多的標籤周圍要留大一點
      const a = e.a, b = e.b, da = nodes[a].links.length, db = nodes[b].links.length, say = e.kind === "mention";
      const len = say ? 130 : 56 + 7 * Math.sqrt(Math.max(da, db));
      let dx = x[b] + vx[b] - x[a] - vx[a], dy = y[b] + vy[b] - y[a] - vy[a];
      const d = Math.hypot(dx, dy) || 1, f = ((d - len) / d) * alpha * (say ? .06 : 1 / Math.min(da, db, 4)), t = da / (da + db);
      dx *= f; dy *= f;
      vx[b] -= dx * t; vy[b] -= dy * t; vx[a] += dx * (1 - t); vy[a] += dy * (1 - t);
    }
    const cx = new Float64Array(cats.length), cy = new Float64Array(cats.length), cn = new Float64Array(cats.length);
    for (let i = 0; i < n; i++) if (nodes[i].kind === "book") { cx[cat[i]] += x[i]; cy[cat[i]] += y[i]; cn[cat[i]]++; }
    for (let i = 0; i < n; i++) {
      vx[i] -= x[i] * alpha * gx; vy[i] -= y[i] * alpha * gy;
      const c = cat[i], near = alpha * (nodes[i].kind === "cat" ? .7 : .26);
      if (c >= 0) { vx[i] += (cx[c] / cn[c] - x[i]) * near; vy[i] += (cy[c] / cn[c] - y[i]) * near; } // 同一類的靠在一起，名稱放在最中間
      for (let j = i + 1; j < n; j++) {
        let dx = x[j] - x[i], dy = y[j] - y[i];
        if (!dx && !dy) { dx = hash("a" + i) - .5; dy = hash("b" + j) - .5; }
        const d2 = Math.max(dx * dx + dy * dy, 60);
        if (d2 < 160000) { // 太遠的就不推了
          const f = alpha * q[i] * q[j] / 48 / d2;
          vx[i] -= dx * f; vy[i] -= dy * f; vx[j] += dx * f; vy[j] += dy * f;
        }
        if (nodes[i].kind === "book" && nodes[j].kind === "book") { // 書跟書保持圓形的距離，才不會排成一列一列
          const d = Math.sqrt(dx * dx + dy * dy) || 1;
          if (d < 39) { const s = (39 - d) / d * .3; vx[i] -= dx * s; vy[i] -= dy * s; vx[j] += dx * s; vy[j] += dy * s; }
          continue;
        }
        const names = nodes[i].kind === "cat" && nodes[j].kind === "cat" ? 1.6 : 1; // 兩個分類名稱疊在一起最難看，推用力一點
        const ox = ex[i] + ex[j] - Math.abs(dx), oy = ey[i] + ey[j] - Math.abs(dy); // 疊到了：往重疊比較少的方向推開
        if (ox > 0 && oy > 0) {
          if (ox < oy) { const s = (dx < 0 ? -1 : 1) * ox * .28 * names; vx[i] -= s; vx[j] += s; }
          else { const s = (dy < 0 ? -1 : 1) * oy * .28 * names; vy[i] -= s; vy[j] += s; }
        }
      }
    }
    for (let i = 0; i < n; i++) {
      const p = pins.get(i);
      if (p) { x[i] = p.x; y[i] = p.y; vx[i] = vy[i] = 0; continue; }
      vx[i] *= .6; vy[i] *= .6; x[i] += vx[i]; y[i] += vy[i];
    }
  }
  for (let a = 1; a > .004; a *= .978) tick(a);
  const names = nodes.filter((a) => a.kind === "cat").map((a) => a.i); // 最後把還疊著的分類名稱分開
  for (let t = 0; t < 60; t++) for (const i of names) for (const j of names) if (i < j) {
    const dx = x[j] - x[i], dy = y[j] - y[i], ox = ex[i] + ex[j] - Math.abs(dx), oy = ey[i] + ey[j] - Math.abs(dy);
    if (ox > 0 && oy > 0) { if (ox < oy) { const s = (dx < 0 ? -.5 : .5) * ox; x[i] -= s; x[j] += s; } else { const s = (dy < 0 ? -.5 : .5) * oy; y[i] -= s; y[j] += s; } }
  }
  return { x, y, tick, pin: (i, px, py) => pins.set(i, { x: px, y: py }), unpin: (i) => pins.delete(i) };
}

/** 標籤紙條的寬度（中文字大約一個字一個字級寬，英文數字算一半） */
export const hubFont = (n) => Math.min(16, 12 + Math.sqrt(n.links.length));
export const hubWidth = (n) => [...n.label].reduce((s, c) => s + (c.charCodeAt(0) < 256 ? .58 : 1), n.kind === "author" ? 1.2 : 0) * hubFont(n) + 14;
