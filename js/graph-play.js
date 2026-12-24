// 關係圖譜的四種玩法：下一本讀什麼、帶我逛逛、兩本書怎麼連、看書櫃長大；還有圖下面的「書櫃小發現」
//
// 每種玩法：
//   start(view, 從哪一本開始)  → 玩到哪裡了（只放資料，去看介紹、讀一本書再回來可以接著玩）
//   light(view, m)            → { on: Map(點 → 亮度), lines: Map(線 → 亮度) }；亮度 4 最大的封面、3 封面加書名、2 封面、1 小點
//   ids(view, m)              → 鏡頭要看到哪些點
//   panel(view, m)            → 資訊卡的內容
//   pick(view, m, 點)         → 點了圖上的點要做什麼；回傳 true 表示處理好了，不用打開那本書的資訊卡
//   poke(view, m)             → 點了小羊
//   under、over(view, m, ctx, 時間)  → 畫在書的下面、最上面的東西；over 回傳 true 表示還在動
//   tick(view, m, 時間)       → 自己會動的玩法，每一格叫一次
import { api } from "./data.js?v=ba22a7188e";
import { CATEGORIES, catOf } from "./config.js?v=ba22a7188e";
import { coverEl } from "./covers.js?v=ba22a7188e";
import { sfx } from "./sound.js?v=ba22a7188e";
import { h } from "./reader-kit.js?v=ba22a7188e";
import { discover, findPath, nextStops, related, stepTo, suggest, writers } from "./graph-data.js?v=ba22a7188e";
import { slip, stepEls, stepText, whyEls, share } from "./graph-ui.js?v=ba22a7188e";

const RUST = "#c0623f", PAPER = "#fcf8f0", INK = "#3f3328";
const any = (list) => list[Math.floor(Math.random() * list.length)];
const cover = (n) => coverEl(n.book, api.coverUrl(n.book));
const isBook = (n) => n.kind === "book", last = (list) => list[list.length - 1];
/** 一步路要亮的點和線 */
const lightStep = (on, lines, s, v) => { if (s.hub != null) on.set(s.hub, 3); s.lines.forEach((e) => lines.set(e, Math.max(v, lines.get(e) || 0))); };
const listText = (g, first, steps) => [`1.《${g.nodes[first].full}》${g.nodes[first].book.author || ""}`, ...steps.flatMap((s, k) => [`   ↓ ${stepText(g, s)}`, `${k + 2}.《${g.nodes[s.to].full}》${g.nodes[s.to].book.author || ""}`])].join("\n");

// ── 下一本讀什麼
const BATCH = 5, batch = (m) => m.list.slice(m.at, m.at + BATCH);
const next = {
  icon: "🧭", name: "下一本讀什麼", short: "下一本",
  start({ g, shelf }) {
    const { list, seeds } = suggest(g, shelf);
    return { at: 0, seeds, list: seeds.length ? list : discover(g).cited.filter((c) => !g.nodes[c.i].books.some(shelf.read)).map((c) => ({ i: c.i, from: [], by: c.by.length })) };
  },
  light({ g }, m) {
    const on = new Map(m.seeds.map((i) => [i, 1])), lines = new Map();
    for (const o of batch(m)) for (const f of o.from.slice(0, 2)) { on.set(f.i, 2); lightStep(on, lines, stepTo(g, f.i, f.r), 2); }
    for (const o of batch(m)) on.set(o.i, 3);
    return { on, lines };
  },
  ids: ({ g }, m) => batch(m).flatMap((o) => [o.i, ...o.from.slice(0, 1).flatMap((f) => { const s = stepTo(g, f.i, f.r); return s.hub == null ? [f.i] : [f.i, s.hub]; })]),
  panel(view, m) {
    const { g } = view, now = batch(m);
    const why = (o) => {
      const n = g.nodes[o.i];
      if (o.next) return [h("span", { class: "gr-say" }, `這套讀到第 ${n.books[n.books.indexOf(o.next) - 1].vol} 集了，接著讀第 ${o.next.vol} 集`)];
      if (o.by) return [h("span", { class: "gr-say" }, `書櫃裡有 ${o.by} 本書提到它`)];
      return [o.fav ? h("span", { class: "gr-say" }, "❤️ 收藏了，還沒讀") : null, ...o.from.slice(0, 2).flatMap((f) => { const self = `《${g.nodes[f.i].label}》`; return whyEls({ ...f.r, tags: f.r.cites || f.r.citedBy ? [] : f.r.tags }, { self, lead: `和${self}一樣：`, max: 2 }).slice(0, 1); })];
    };
    return [h("h3", {}, "🧭 下一本讀什麼"),
      h("p", { class: "gr-sub" }, m.seeds.length ? `從讀過、收藏和正在讀的 ${m.seeds.length} 本（套）書出發，挑最有關、還沒讀的。` : "還不知道你的口味，先看看最常被其他書提到的。在介紹頁按「收藏」或「標記讀過」，推薦就會照你的喜好來。"),
      now.length ? h("div", { class: "gr-rows" }, now.map((o, k) => view.row(o.i, why(o), { no: k + 1 }))) : h("p", { class: "gr-sub" }, "有關的書都讀過了，換「帶我逛逛」去遠一點的地方看看吧！"),
      m.list.length > BATCH ? h("button", { class: "btn small", onclick: () => { m.at = m.at + BATCH < m.list.length ? m.at + BATCH : 0; sfx.flip(); view.show(); } }, "換一批") : null];
  },
  over(view, m, ctx) { // 封面左上角的號碼，對得上清單
    batch(m).forEach((o, k) => {
      const p = view.spot(o.i), x = p.x - p.h / 3, y = p.y - p.h / 2;
      ctx.beginPath(); ctx.arc(x, y, 9.5, 0, 7); ctx.fillStyle = RUST; ctx.fill(); ctx.strokeStyle = PAPER; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = PAPER; ctx.font = "bold 12px system-ui, sans-serif"; ctx.fillText(k + 1, x, y + .5);
    });
  },
};

// ── 帶我逛逛：小羊帶路，每一站給三條岔路
const WALK = 1500, BAA = ["咩～", "咩～這本我也想看", "書櫃好大，慢慢逛", "想去遠一點的書架嗎？", "腳有點痠，還能走！", "聽說前面那本很好看"];
const walk = {
  icon: "🐑", name: "帶我逛逛", short: "逛逛",
  start(view, from) { const m = { trail: [], been: new Set(), ways: [], go: null }; this.arrive(view, m, from ?? any(view.nodes.filter((n) => isBook(n) && related(view.g, n.i).length > 5)).i, null); return m; },
  arrive({ g }, m, i, step) {
    const said = g.nodes[i].books.flatMap((b) => b.quotes || []);
    m.been.add(i); m.trail.push({ i, step, quote: said.length ? any(said) : "" }); m.go = null; m.hop = performance.now();
    m.ways = nextStops(g, i, m.been);
  },
  back(view, m) { m.trail.pop(); m.ways = nextStops(view.g, last(m.trail).i, m.been); m.hop = performance.now(); sfx.flip(); view.show(); },
  go(view, m, r) {
    if (m.go) return;
    m.go = { r, step: stepTo(view.g, last(m.trail).i, r), t0: performance.now() }; sfx.pencil();
    view.show();
    setTimeout(() => { if (view.mode() === m && m.go && m.go.r === r) { this.arrive(view, m, r.i, m.go.step); sfx.pop(); view.show(); } }, view.still() ? 60 : WALK);
  },
  light({ g }, m) {
    const on = new Map(), lines = new Map(), now = last(m.trail).i;
    m.trail.forEach((s) => { on.set(s.i, 2); if (s.step) lightStep(on, lines, s.step, 1); });
    for (const r of m.go ? [m.go.r] : m.ways) { on.set(r.i, 3); lightStep(on, lines, stepTo(g, now, r), 2); }
    on.set(now, 4);
    return { on, lines };
  },
  ids(view, m) { const now = last(m.trail).i, go = m.go ? [m.go.r] : m.ways; return [now, ...go.flatMap((r) => { const s = stepTo(view.g, now, r); return s.hub == null ? [r.i] : [r.i, s.hub]; })]; },
  pick(view, m, i) { const r = m.ways.find((w) => w.i === i); if (r) this.go(view, m, r); return !!r; },
  panel(view, m) {
    const { g } = view, s = last(m.trail), n = g.nodes[s.i], cut = s.quote.lastIndexOf("｜");
    if (m.go) return [h("h3", {}, "🐑 小羊出發了"), h("p", { class: "gr-sub" }, `往《${g.nodes[m.go.r.i].label}》走……`), h("p", {}, stepEls(g, m.go.step))];
    return [h("h3", {}, `🐑 第 ${m.trail.length} 站`), s.step ? h("p", { class: "gr-from" }, stepEls(g, s.step, view.read)) : h("p", { class: "gr-sub" }, "從這本開始逛，想往哪裡走都可以。"),
      view.head(n, s.quote ? h("blockquote", { class: "gr-quote" }, cut < 0 ? s.quote : s.quote.slice(0, cut)) : null),
      m.ways.length ? h("h4", {}, "接下來往哪走？") : h("p", { class: "gr-sub" }, "這附近都逛完了。"),
      h("div", { class: "gr-rows" }, m.ways.map((r) => view.row(r.i, whyEls(r, { max: 2 }), { go: () => this.go(view, m, r) }))),
      h("div", { class: "gr-btns" }, m.ways.length > 1 ? h("button", { class: "btn small primary", onclick: () => this.go(view, m, any(m.ways)) }, "🐑 讓小羊決定") : null,
        m.trail.length > 1 ? h("button", { class: "btn small", onclick: () => this.back(view, m) }, "回上一站") : null,
        m.ways.length ? null : h("button", { class: "btn small primary", onclick: () => view.play("walk") }, "換個地方重新開始")),
      m.trail.length > 1 ? [h("h4", {}, "走過的書"), h("div", { class: "gr-trail" }, m.trail.map((x) => h("button", { title: g.nodes[x.i].full, "aria-label": g.nodes[x.i].full, onclick: () => view.goto(x.i) }, cover(g.nodes[x.i])))),
        h("button", { class: "btn small", onclick: (e) => share(`在小羊的書櫃逛了 ${m.trail.length} 站：\n${listText(g, m.trail[0].i, m.trail.slice(1).map((x) => x.step))}`, e.currentTarget) }, "分享走過的路")] : null].flat();
  },
  poke(view, m) { m.say = { text: any(BAA.filter((t) => !m.say || t !== m.say.text)), until: performance.now() + 2400 }; m.hop = performance.now(); sfx.pop(); view.wake(); },
  resume(view, m) { if (m.go) this.arrive(view, m, m.go.r.i, m.go.step); }, // 走到一半離開又回來：直接到站
  far: (m, t) => { const p = m.go ? Math.min(1, (t - m.go.t0) / WALK) : 0; return p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2; },
  under(view, m, ctx, t) { // 走過的路：一點一點的腳印
    ctx.setLineDash([1, 9]); ctx.lineCap = "round"; ctx.lineWidth = 4.5; ctx.strokeStyle = RUST;
    const trace = (s, upTo) => { ctx.beginPath(); for (let k = 0; k <= 24; k++) { const p = view.along(s, upTo * k / 24); k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); } ctx.stroke(); };
    m.trail.forEach((s) => s.step && trace(s.step, 1)); if (m.go) trace(m.go.step, this.far(m, t));
    ctx.setLineDash([]); ctx.lineCap = "butt";
  },
  over(view, m, ctx, t) {
    const e = this.far(m, t), here = view.spot(last(m.trail).i), a = m.go ? view.along(m.go.step, e) : here, b = m.go && view.along(m.go.step, Math.min(1, e + .02));
    const since = t - m.hop, hop = !m.go && !view.still() && since < 700 ? Math.abs(Math.sin(since / 700 * Math.PI * 2)) * 9 * (1 - since / 700) : 0; // 到站跳兩下
    const x = a.x, y = a.y - 15 - (here.h / 2 - 1) * (m.go ? 1 - Math.sin(Math.PI * e) : 1) - hop; // 平常站在書上面，走路時沿著線
    if (b) m.face = b.x < a.x ? -1 : 1;
    drawSheep(ctx, x, y, 30, m.go ? t / 70 : 0, m.face || 1); m.pet = m.go ? null : { x, y };
    const say = m.say && t < m.say.until;
    if (say && !m.go) {
      ctx.font = '14px "LXGW WenKai TC", "PingFang TC", serif'; const w = ctx.measureText(m.say.text).width + 22, bx = Math.max(6, Math.min(view.size.w - w - 6, x - w / 2)), by = y - 52;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bx, by, w, 28, 12) : ctx.rect(bx, by, w, 28); ctx.moveTo(x - 5, by + 28); ctx.lineTo(x, by + 35); ctx.lineTo(x + 5, by + 28);
      ctx.fillStyle = PAPER; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 1.4; ctx.stroke(); ctx.fillStyle = PAPER; ctx.fillRect(x - 4.4, by + 26.6, 8.8, 2.4); ctx.fillStyle = INK; ctx.fillText(m.say.text, bx + w / 2, by + 14.5);
    }
    return !!m.go || hop > 0 || since < 700 || say;
  },
};
/** 一隻小羊：羊毛是幾個疊在一起的圓，走路時腳會擺、身體一上一下 */
function drawSheep(ctx, x, y, s, step, dir) {
  const dot = (a, b, r) => { ctx.beginPath(); ctx.arc(a, b, r, 0, 7); ctx.fill(); }, egg = (a, b, rx, ry, rot) => { ctx.beginPath(); ctx.ellipse(a, b, rx, ry, rot, 0, 7); ctx.fill(); };
  const wool = [[-.36, .02, .25], [-.2, -.2, .25], [.06, -.25, .26], [.28, -.1, .24], [.24, .14, .23], [0, .18, .25], [-.24, .18, .23], [0, 0, .33]];
  ctx.save(); ctx.translate(x, y - Math.abs(Math.sin(step)) * s * .09); ctx.scale(s * dir, s); ctx.strokeStyle = INK; ctx.lineWidth = .085; ctx.lineCap = "round";
  for (const [lx, ph] of [[-.26, 0], [-.1, Math.PI], [.12, Math.PI], [.26, 0]]) { ctx.beginPath(); ctx.moveTo(lx, .3); ctx.lineTo(lx + Math.sin(step + ph) * .15, .6); ctx.stroke(); }
  ctx.fillStyle = INK; wool.forEach(([a, b, r]) => dot(a, b, r + .055)); ctx.fillStyle = "#fffdf6"; wool.forEach(([a, b, r]) => dot(a, b, r));
  ctx.fillStyle = "#54453a"; egg(.36, -.2, .14, .06, -.45); egg(.52, -.1, .17, .22, -.25); // 耳朵、臉
  ctx.fillStyle = INK; dot(.44, -.33, .135); ctx.fillStyle = "#fffdf6"; dot(.44, -.33, .09); dot(.57, -.13, .038); // 頭上的毛、眼睛
  ctx.restore();
}

// ── 兩本書怎麼連
const path = {
  icon: "🔗", name: "兩本書怎麼連", short: "連連看",
  start({ g }, from) { const m = { a: null, b: null, steps: null, ...(from && typeof from === "object" ? from : { a: from ?? null }) }; this.find(g, m); return m; },
  find(g, m) { m.steps = m.a != null && m.b != null ? findPath(g, m.a, m.b) : null; },
  dice(view, m) { // 隨便挑兩本：不同分類、中間隔一到四本，才有意思
    const pool = view.nodes.filter((n) => isBook(n) && n.links.length && n.cat !== "雜誌・刊物");
    for (let t = 0; t < 40; t++) { const a = any(pool), b = any(pool); if (a.cat === b.cat) continue; m.a = a.i; m.b = b.i; this.find(view.g, m); if (m.steps && m.steps.length > 1 && m.steps.length < 6) break; }
    sfx.flip(); view.show();
  },
  light(view, m) {
    const on = new Map(), lines = new Map();
    if (m.steps) for (const s of m.steps) { on.set(s.from, 3); on.set(s.to, 3); lightStep(on, lines, s, 2); }
    else view.nodes.forEach((n) => on.set(n.i, 1)); // 還在挑：每本都要看得到
    for (const i of [m.a, m.b]) if (i != null) on.set(i, 4);
    return { on, lines };
  },
  ids: (view, m) => (m.steps ? m.steps.flatMap((s) => (s.hub == null ? [s.from, s.to] : [s.from, s.hub, s.to])) : []),
  pick(view, m, i) {
    if (!isBook(view.nodes[i]) || (m.a != null && m.b != null) || i === m.a || i === m.b) return false;
    if (m.a == null) m.a = i; else m.b = i;
    this.find(view.g, m); sfx.pencil(); view.show(); return true;
  },
  panel(view, m) {
    const { g } = view, out = [h("h3", {}, "🔗 兩本書怎麼連")], full = m.a != null && m.b != null;
    const end = (key, word) => h("div", { class: "gr-end" }, h("span", {}, word), m[key] == null ? h("em", {}, "點圖上的書，或用上面的框找") : [cover(g.nodes[m[key]]), h("b", {}, g.nodes[m[key]].label),
      h("button", { class: "gr-swap", title: "換一本", "aria-label": `${word}的這本換一本`, onclick: () => { m[key] = null; this.find(g, m); view.show(); } }, "✕")]);
    if (!full) out.push(h("p", { class: "gr-sub" }, "挑兩本看起來沒關係的書，看看中間隔了哪幾本。"), end("a", "從"), end("b", "到"));
    else if (!m.steps) out.push(end("a", "從"), end("b", "到"), h("p", { class: "gr-sub" }, "這兩本目前還連不起來。其中一本的標籤只有自己在用，加上共同的標籤就會有路了。"));
    else {
      const mid = m.steps.length - 1;
      out.push(h("p", { class: "gr-sub" }, mid ? `中間隔了 ${mid} 本。照順序讀，就能從這本慢慢走到那本。` : "這兩本直接連在一起！"), end("a", "從"));
      m.steps.forEach((s, k) => out.push(h("div", { class: "gr-step" }, stepEls(g, s, view.read)), k < mid ? view.row(s.to, []) : end("b", "到")));
    }
    out.push(h("div", { class: "gr-btns" }, h("button", { class: "btn small primary", onclick: () => this.dice(view, m) }, full ? "🎲 再挑兩本" : "🎲 隨便挑兩本"),
      m.steps ? h("button", { class: "btn small", onclick: (e) => share(`從《${g.nodes[m.a].label}》讀到《${g.nodes[m.b].label}》：\n${listText(g, m.a, m.steps)}\n（小羊的書櫃）`, e.currentTarget) }, "分享這份書單") : null));
    return out;
  },
};

// ── 看書櫃長大：照上架的順序，一本一本長出來
const GROW = 15000;
const grow = {
  icon: "🌱", name: "看書櫃長大", short: "長大",
  start(view) { view.caption("🌱 從第一本書開始……"); return { t0: 0 }; },
  tick(view, m, t) {
    m.t0 ||= t + 700;
    const total = view.g.books.length, p = Math.max(0, (t - m.t0) / GROW), n = Math.min(total, total * p ** 1.5);
    view.grown = n + (p > 1 ? 9 : 0);
    if (p > 1.22) { view.leave(); return true; }
    const b = view.g.books[Math.min(total, Math.max(1, Math.ceil(n))) - 1];
    if (p >= 1) view.caption(`${total} 本書，連成了 ${view.g.edges.length} 條線`); else if (p > 0) view.caption(`第 ${Math.max(1, Math.ceil(n))} 本`, `《${b.title}》`);
    return true;
  },
};

export const PLAY = { next, walk, path, grow };

// ── 書櫃小發現
export function findings(view) {
  const { g, shelf } = view, { cited, odd } = discover(g), most = cited[0] ? cited[0].by.length : 1;
  const rank = h("div", { class: "gr-card" }, h("h4", {}, "最常被其他書提到"), h("p", { class: "gr-sub" }, "作者寫書時會想到的書，通常值得一讀。"),
    h("ol", { class: "gr-ranks" }, cited.slice(0, 5).map((c) => h("li", {}, h("button", { onclick: () => view.goto(c.i, true) }, cover(g.nodes[c.i]),
      h("span", {}, h("b", {}, g.nodes[c.i].label), h("i", { style: `width:${Math.round(c.by.length / most * 100)}%;--c:${catOf(g.nodes[c.i].cat).color}` })), h("small", {}, `${c.by.length} 本`))))));

  const pair = h("div", { class: "gr-card gr-pair" }), SOME = 3; let at = Math.floor(Date.now() / 864e5) * SOME; // 每天先看到不一樣的幾組
  const show = () => {
    const list = [...new Set(Array.from({ length: SOME }, (_, k) => odd[(at + k) % odd.length]))];
    pair.replaceChildren(h("h4", {}, "想不到它們有關"), h("p", { class: "gr-sub" }, "放在不同的書架，卻有共同的地方。"),
      h("div", { class: "gr-twos" }, list.map((p) => { const a = g.nodes[p.a], b = g.nodes[p.b]; return h("button", { class: "gr-two", title: "在圖上看它們怎麼連", onclick: () => { view.look(); view.play("path", { a: a.i, b: b.i }); } },
        h("span", { class: "gr-duo" }, cover(a), cover(b)), h("span", {}, h("b", {}, a.label), h("small", {}, " 和 "), h("b", {}, b.label), h("span", { class: "gr-slips" }, p.r.tags.slice(0, 2).map((t) => slip("tag", t))))); })),
      odd.length > SOME ? h("button", { class: "btn small", onclick: () => { at += SOME; sfx.flip(); show(); } }, "換幾組") : null);
  };
  if (odd.length) show();

  // 作者排行榜：三本以上的一位一排，長度就是本數；其他的寫成小紙條
  const all = writers(g), rows = all.filter((w) => w.books.length > 2).slice(0, 10), rest = all.slice(rows.length), see = (w) => ({ title: "在圖上看這位作者的書", onclick: () => view.goto(w.i, true) });
  const author = h("div", { class: "gr-card gr-authors" }, h("h4", {}, "作者排行榜"), h("p", { class: "gr-sub" }, `書櫃裡收了兩本以上的 ${all.length} 位作者。套書一集算一本，雜誌不算。`),
    rows.length ? h("ol", { class: "gr-writers", style: "--most:" + rows[0].books.length }, rows.map((w) => h("li", {}, h("button", { "aria-label": `第 ${w.no} 名，${w.name}，${w.books.length} 本`, ...see(w) },
      h("span", { class: "gr-medal" + (w.no < 4 ? " top" : "") }, ["🥇", "🥈", "🥉"][w.no - 1] || w.no), h("span", {}, h("b", {}, w.name), h("small", {}, `${w.books.length} 本`)), h("span", { class: "gr-pile" }, w.books.map((b) => coverEl(b, api.coverUrl(b)))))))) : null,
    rest.length ? h("div", { class: "gr-slips" }, rows.length ? h("span", {}, "還有") : null, rest.map((w) => h("button", { class: "gr-slip author", ...see(w) }, "✎ " + w.name, h("small", {}, w.books.length)))) : null);

  const mine = h("div", { class: "gr-card gr-mine" }), map = () => {
    const rows = CATEGORIES.map((c) => { const l = g.books.filter((b) => b.category === c.name); return { c, all: l.length, read: l.filter(shelf.read).length }; }).filter((r) => r.all);
    const total = rows.reduce((s, r) => s + r.read, 0), lit = rows.filter((r) => r.read).length;
    mine.replaceChildren(h("h4", {}, "我的閱讀版圖"), h("p", { class: "gr-sub" }, total ? `讀過 ${total} 本，走進了 ${lit} 個書架${lit < rows.length ? `，還有 ${rows.length - lit} 個沒去過` : ""}。` : "讀完一本，在介紹頁按「標記讀過」，版圖就會亮起來。"),
      h("div", { class: "gr-lands" }, rows.map(({ c, all, read }) => h("button", { title: `看${c.name}還沒讀的書`, onclick: () => view.only(c.name, "unread") },
        h("span", {}, `${c.icon} ${c.name.split("・")[0]}`), h("i", { style: `--c:${c.color}` }, h("i", { style: `width:${read ? Math.max(4, read / all * 100) : 0}%` })), h("small", {}, `${read}/${all}`)))));
  };
  map();
  return { el: h("section", { class: "gr-finds", "aria-label": "書櫃小發現" }, h("h3", {}, "✎ 書櫃小發現"), h("div", { class: "gr-cards" }, rank, odd.length ? pair : null, mine, all.length ? author : null)), update: map };
}
