// PDF「文字模式」的核心：把 PDF 文字層裡一個一個的字，依座標還原成行、再接成段落，讓閱讀器重新排版
//
// 座標一律換成「行內方向 u、行與行方向 v」：橫排 u = x、v = y；直排 u = y、v = 從右邊算起的距離。
// 這樣橫排和直排的書可以用同一套規則找段落。
//
// 用法：info = await inspectPdf(lib, doc)            先抽幾頁，看這本適不適合、版面長什麼樣
//       page = await readLines(lib, doc, n, info)    某一頁的文字行（呼叫的人自己快取，同一頁要給同一個物件）
//       blocks = await composePage(n, get, info)     某一頁的段落；get(k) 給第 k 頁的 readLines 結果，超出範圍給 null
//
// 段落文字裡會夾幾個記號，畫到畫面上時再換掉：
//   \x01…\x02 是右上角的小字（註解編號）；\x03 是檔案沒記下是什麼字的字，要從頁面上剪圖，位置依序放在 gl

export const TEXT_VER = 2; // 規則改了就加一，讓各裝置記住的判斷結果重新算

// ───────── 字的整理
// 直排用的標點 → 一般標點
const VFORM = { "︐": "，", "︑": "、", "︒": "。", "︓": "：", "︔": "；", "︕": "！", "︖": "？", "︗": "〖", "︘": "〗", "︙": "…",
  "︰": "：", "︱": "—", "︲": "–", "︳": "＿", "︵": "（", "︶": "）", "︷": "｛", "︸": "｝", "︹": "〔", "︺": "〕", "︻": "【", "︼": "】",
  "︽": "《", "︾": "》", "︿": "〈", "﹀": "〉", "﹁": "「", "﹂": "」", "﹃": "『", "﹄": "』", "﹇": "［", "﹈": "］" };
// 有些 PDF 把常用字存成「部首」的代碼，看起來一樣但換字體會變怪
const RADICAL = { "⺁": "厂", "⺇": "几", "⺌": "小", "⺎": "兀", "⺒": "巳", "⺓": "幺", "⺝": "月", "⺟": "母", "⺠": "民", "⺩": "王", "⺪": "疋",
  "⺫": "目", "⺬": "示", "⺮": "竹", "⺶": "羊", "⺷": "羊", "⺻": "聿", "⺼": "肉", "⺽": "臼", "⻁": "虎", "⻄": "西", "⻅": "见", "⻆": "角",
  "⻇": "角", "⻉": "贝", "⻊": "足", "⻋": "车", "⻑": "長", "⻓": "长", "⻔": "门", "⻗": "雨", "⻘": "青", "⻙": "韦", "⻚": "页", "⻛": "风",
  "⻜": "飞", "⻝": "食", "⻞": "食", "⻡": "首", "⻢": "马", "⻣": "骨", "⻤": "鬼", "⻥": "鱼", "⻦": "鸟", "⻧": "卤", "⻨": "麦", "⻩": "黃",
  "⻬": "齐", "⻮": "齿", "⻯": "竜", "⻰": "龙", "⻱": "龜", "⻲": "亀", "⻳": "龟" };
export const tidy = (s) => s
  .replace(/[\uf06c\uf09f\uf0b7]/g, "•")
  .replace(/[\u0000\ufffd\ue000-\uf8ff]/g, "\x03") // 沒有記下是什麼字
  .replace(/[\u0001\u0002\u0005-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060\ufeff]/g, "")
  .replace(/[\ufe10-\ufe19\ufe30-\ufe48]/g, (c) => VFORM[c] || c)
  .replace(/[\u2e80-\u2eff]/g, (c) => RADICAL[c] || c)
  .replace(/[\u2f00-\u2fdf\uf900-\ufaff\ufb00-\ufb06]/g, (c) => c.normalize("NFKC"));
const CJK = /[\x03\x04\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const isCjk = (c) => !!c && CJK.test(c);
const SUP = /\x01[^\x02]*\x02/g;
const bareEnd = (t) => t.replace(SUP, "").replace(/\s+$/, "").replace(/([。！？!?…」』”’）)])\s*[\[［(（]?\d{1,3}[\]］)）]?$/, "$1"); // 句尾的註解編號不算
const END = /[。！？!?…」』”’）)】》〉：:；;.～~—♪]$/; // 一段話講完時，最後一個字通常是這些
const ended = (l) => END.test(bareEnd(l.text));

const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

// 出現最多次的數值（以 step 為一格，w 是份量）。回傳 [數值, 占比]
function mode(pairs, step) {
  const m = new Map(); let total = 0;
  for (const [v, w] of pairs) { const k = Math.round(v / step); m.set(k, (m.get(k) || 0) + w); total += w; }
  let best = null, bw = 0;
  for (const [k, w] of m) if (w > bw) { bw = w; best = k; }
  return best == null ? [0, 0] : [best * step, bw / total];
}

// ───────── 補回檔案沒記下的字
// 轉檔軟體 calibre 做的直排 PDF，直排標點沒有記下是什麼字，連原頁都會印錯；但代碼的順序是固定的，可以換回來
const DROID = "、。〈〉《》「」『』【】〔〕〖〗";
async function lostGlyphs(lib, page) { // 依出現順序，列出這一頁每個「沒記下的字」真正是什麼（不知道就 null）
  const ops = await page.getOperatorList(), out = [];
  let name = "";
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i];
    if (fn === lib.OPS.setFont) { try { name = page.commonObjs.get(a[0]).name || ""; } catch { name = ""; } }
    else if (fn === lib.OPS.showText) for (const g of a[0]) {
      if (!g || typeof g !== "object" || g.unicode !== "\u0000") continue;
      const k = g.originalCharCode - 38538;
      out.push(/DroidSansFallback/.test(name) && DROID[k] ? DROID[k] : /DejaVu/.test(name) && !g.originalCharCode ? "\x04" : null); // \x04：〈 或 〉，看先後決定
    }
  });
  return out;
}

// ───────── 一頁：字 → 行
async function rawItems(lib, doc, n) {
  const page = await doc.getPage(n), vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
  let fix = null, at = 0;
  if (tc.items.some((it) => it.str.includes("\u0000"))) {
    fix = await lostGlyphs(lib, page).catch(() => null);
    if (fix && fix.length !== tc.items.reduce((s, it) => s + it.str.split("\u0000").length - 1, 0)) fix = null; // 對不上就不猜
  }
  const items = [];
  for (const it of tc.items) {
    const str = fix ? it.str.replace(/\u0000/g, () => fix[at++] || "\u0000") : it.str;
    const m = mul(vp.transform, it.transform), fs = Math.hypot(m[2], m[3]) || Math.hypot(m[0], m[1]);
    if (!str || fs < 2) { if (str) items.push({ sp: true }); continue; }
    const s = tidy(str);
    if (!s.trim()) { items.push({ sp: true }); continue; }
    const a = Math.atan2(m[1], m[0]), vf = !!(tc.styles[it.fontName] || {}).vertical;
    // turn：0 正的、1 順時針轉 90 度、-1 逆時針轉 90 度、9 斜的（通常是浮水印）
    const turn = Math.abs(a) < 0.2 ? 0 : Math.abs(a - Math.PI / 2) < 0.2 ? 1 : Math.abs(a + Math.PI / 2) < 0.2 ? -1 : 9;
    items.push({ s, x: m[4], y: m[5], w: it.width, h: it.height, fs, turn, vf, font: it.fontName });
  }
  page.cleanup();
  return { n, W: vp.width, H: vp.height, items };
}

// 直排時，b 是不是緊接在 a 的下面
const below = (a, b) => {
  if (!a || !b || a.sp || b.sp) return false;
  if (b.turn === 1 || b.vf) return Math.abs(a.x + a.w / 2 - b.x - (b.vf ? 0 : b.fs * 0.35)) < a.fs * 0.6 && b.y - a.y > -a.fs * 0.3 && b.y - a.y < a.fs * 1.8;
  return b.turn === 0 && Math.abs(a.x + a.w / 2 - b.x - b.w / 2) < a.fs * 0.35 && b.y - a.y > a.fs * 0.7 && b.y - a.y < a.fs * 1.7;
};
// 這一頁的字是橫著走（h）、直著往下（v，直排），還是整頁逆時針轉了 90 度（c）
function voteDir(items, votes) {
  let prev = null;
  for (const it of items) {
    if (it.sp) continue;
    const L = it.s.length;
    if (it.vf || it.turn === 1) votes.v += L;
    else if (it.turn === -1) votes.c += L;
    else if (it.turn === 0) {
      if (L > 1) votes.h += L;
      else if (prev && prev.turn === 0 && prev.s.length === 1) {
        if (below(prev, it)) votes.v += 1;
        else if (Math.abs(it.y - prev.y) < it.fs * 0.35) votes.h += 1;
      }
    }
    prev = it;
  }
}

function toLines({ n, W, H, items }, dir) {
  const lines = []; let cur = null, gap = false;
  const real = items.filter((it) => !it.sp && it.turn !== 9), nextOf = new Map(real.map((it, i) => [it, real[i + 1]]));
  for (const it of items) {
    if (it.sp) { gap = true; continue; }
    if (it.turn === 9) continue;
    const L = it.s.length;
    let u0, u1, v, flat = false; // flat：直排頁面裡的橫排字（頁碼、頁眉）
    if (dir === "v") {
      if (it.vf) { u0 = it.y; u1 = u0 + (it.h || it.fs * L); v = W - it.x; }
      else if (it.turn === 1) { u0 = it.y; u1 = u0 + it.w; v = W - (it.x + it.fs * 0.35); }
      else if (it.turn === 0) {
        flat = it.w > it.fs * 1.7 || (L > 1 && !below(cur && cur.last, it) && !below(it, nextOf.get(it)));
        u0 = it.y - it.fs * 0.88; u1 = u0 + it.fs; v = W - (it.x + it.w / 2);
      } else continue;
    } else if (dir === "c") {
      if (it.turn !== -1) continue;
      u0 = H - it.y; u1 = u0 + it.w; v = it.x;
    } else {
      if (it.turn !== 0) continue;
      u0 = it.x; u1 = u0 + it.w; v = it.y;
    }
    // 沒記下的字在頁面上的位置（左、上、寬、高），之後剪圖用
    const gl = [];
    for (let i = it.s.indexOf("\x03"); i >= 0; i = it.s.indexOf("\x03", i + 1)) {
      if (dir === "v" && (it.vf || it.turn === 1)) gl.push([it.x - it.fs / 2, it.y + (i * (it.h || it.w)) / L, it.fs, it.fs]);
      else gl.push([it.x + (i * it.w) / L, it.y - it.fs * 0.88, it.w / L, it.fs]);
    }
    if (flat) { // 直排頁面的橫排字自成一行
      if (cur && cur.flat && Math.abs(cur.y - it.y) < it.fs * 0.5) { cur.text += (gap ? " " : "") + it.s; cur.gl.push(...gl); }
      else lines.push((cur = { flat: true, u0, u1, v, y: it.y, fs: it.fs, text: it.s, gl }));
      gap = false; continue;
    }
    // 同一個字畫兩次（假粗體）：只留一次
    if (cur && cur.last && cur.last.s === it.s && Math.abs(cur.last.x - it.x) < 1.2 && Math.abs(cur.last.y - it.y) < 1.2) { cur.bold = true; continue; }
    const big = cur ? Math.max(cur.fs, it.fs) : 0;
    const same = cur && !cur.flat && Math.abs(v - cur.v) < big * 0.5 && u0 > cur.u1 - big * 0.8;
    if (!same) { cur = { u0, u1, v, y: it.y, fs: it.fs, text: "", gl: [], most: 0, fonts: {} }; lines.push(cur); gap = false; }
    const space = u0 - cur.u1, prevCh = cur.text.replace(/[\x01\x02]/g, "").slice(-1), ch = it.s[0];
    if (cur.text && !(isCjk(prevCh) && isCjk(ch)) && (space > it.fs * 0.18 || (gap && space > it.fs * 0.05)) && !/\s$/.test(cur.text)) cur.text += " ";
    else if (cur.text && isCjk(prevCh) && isCjk(ch) && space > it.fs * 1.6) cur.text += "　";
    if (cur.text && it.fs < cur.fs * 0.8 && v < cur.v - cur.fs * 0.12 && /^[\d*†‡\[\]［］()（）\s]+$/.test(it.s)) cur.text += "\x01" + it.s.trim() + "\x02";
    else {
      if (it.fs > cur.fs * 1.15 && L > cur.most) { cur.fs = it.fs; cur.v = v; }
      cur.most = Math.max(cur.most, L); cur.text += it.s;
    }
    cur.fonts[it.font] = (cur.fonts[it.font] || 0) + L;
    cur.gl.push(...gl); cur.u1 = Math.max(cur.u1, u1); cur.last = it; gap = false;
  }
  for (const l of lines) {
    if (l.fonts) l.font = Object.keys(l.fonts).sort((a, b) => l.fonts[b] - l.fonts[a])[0]; // 這一行主要用的字型
    delete l.last; delete l.most; delete l.fonts;
    const lead = l.text.length - l.text.replace(/^[\s\u3000]+/, "").length; // 行首用全形空白縮排：算進縮排的距離
    if (lead) { l.u0 += l.fs * lead * (l.text[0] === "\u3000" ? 1 : 0.4); l.text = l.text.slice(lead); }
    l.text = l.text.replace(/\x02\x01/g, "").replace(/([\x03\x04\u3000-\u303f\u3400-\u9fff\uff00-\uffef]) +(?=[\x03\x04\u3000-\u303f\u3400-\u9fff\uff00-\uffef])/g, "$1").replace(/\s+$/, "");
    l.len = l.text.replace(SUP, "").length;
  }
  // 整行畫兩次（標題的假粗體）：只留一行
  const twice = (l, i, all) => all.some((m, j) => j < i && m.text === l.text && Math.abs(m.v - l.v) < l.fs * 0.3 && Math.abs(m.u0 - l.u0) < l.fs * 0.3 && (m.bold = true));
  return { n, W, H, dir, lines: order(lines.filter((l) => l.text.trim()).filter((l, i, all) => !twice(l, i, all))) };
}
// 有些 PDF 畫字的順序跟閱讀順序不同：單欄的頁面依位置重新排好（多欄的不動，免得左右欄混在一起）
function order(lines) {
  let back = 0, side = 0;
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1], b = lines[i];
    if (a.flat || b.flat) continue;
    if (Math.abs(a.v - b.v) < a.fs * 0.5) side++; else if (b.v < a.v) back++;
  }
  return back && !side ? lines.slice().sort((a, b) => a.v - b.v) : lines;
}

const pickDir = (r, votes = { h: 0, v: 0, c: 0 }) => { voteDir(r.items, votes); return votes; };
const topDir = (t) => (t.v > t.h && t.v >= t.c ? "v" : t.c > t.h ? "c" : "h");

export async function readLines(lib, doc, n, info) {
  const raw = await rawItems(lib, doc, n), t = pickDir(raw), own = topDir(t), sum = t.h + t.v + t.c;
  // 直排書裡夾著橫排的頁面（例如書末的參考資料），反過來也一樣：這一頁用自己的方向和邊界
  if (own !== info.dir && sum > 40 && t[own] > sum * 0.75) {
    const p = toLines(raw, own);
    p.alt = { ...info, ...measure([p, { ...p, n: n + 1 }]), dir: own };
    return p;
  }
  return toLines(raw, info.dir);
}

// ───────── 整本：抽幾頁看版面，判斷適不適合用文字模式
export async function inspectPdf(lib, doc) {
  const N = doc.numPages, picks = new Set();
  // 每次抽連續三頁，單雙頁的邊界不同也量得到
  for (const f of N > 12 ? [0.12, 0.3, 0.5, 0.7, 0.86] : [0.5]) { const s = Math.max(1, Math.round(N * f)); for (let i = 0; i < 3; i++) if (s + i <= N) picks.add(s + i); }
  const raw = []; const votes = { h: 0, v: 0, c: 0 };
  for (const n of picks) { const r = await rawItems(lib, doc, n); raw.push(r); pickDir(r, votes); }
  const dir = topDir(votes), same = raw.filter((r) => { const t = pickDir(r); return topDir(t) === dir || t.h + t.v + t.c < 40; });
  const pages = same.map((r) => toLines(r, dir));
  let chars = 0, lost = 0, common = 0, han = 0, marks = 0, beside = 0, total = 0;
  for (const p of pages) p.lines.forEach((l, i) => {
    const cnt = (re) => (l.text.match(re) || []).length;
    chars += l.len; lost += cnt(/\x03/g); han += cnt(/[\u3400-\u9fff]/g); marks += cnt(/[，。、！？,.!?]/g);
    common += cnt(/[的是不我了一在人有這这中大來来上個个們们到說说就時时要也你會会]/g);
    if (!l.flat) { total++; const b = p.lines[i + 1]; if (b && !b.flat && (b.v < l.v - l.fs * 2 || Math.abs(b.v - l.v) < l.fs * 0.5)) beside++; }
  });
  const m = measure(pages);
  const info = { v: TEXT_VER, dir, n: N, cpp: Math.round(chars / Math.max(pages.length, 1)), ...m };
  const latin = han < chars * 0.2; // 外文書不看常用字比例
  info.why = chars < pages.length * 60 ? "scan" : lost > chars * 0.15 ? "lost" : !latin && (common < han * 0.1 || marks < han * 0.02) ? "garbled"
    : m.align < 0.45 || beside > total * 0.2 ? "layout" : "";
  info.ok = !info.why;
  info.stat = [chars, lost, +(common / Math.max(han, 1)).toFixed(2), +(marks / Math.max(han, 1)).toFixed(2), +(beside / Math.max(total, 1)).toFixed(2)];
  return info;
}

// 量內文的字級、行距、左右邊界。
// 訣竅：先找「寫滿的行」（右邊對齊的那些），它的下一行一定是同一段的續行，續行的起點和行距才是真正的內文邊界和行距；
// 直接數最常見的起點，會被「每段都只有一行」的對話小說騙到。
function measure(pages) {
  const all = []; for (const p of pages) p.lines.forEach((l, i) => { if (!l.flat) all.push([p, i, l]); });
  // 每一頁投一票選內文字級，才不會被一整頁的註解小字帶走
  const votes = pages.map((p) => { const [f] = mode(p.lines.filter((l) => !l.flat).map((l) => [l.fs, l.len]), 0.5); return [f, Math.min(1, p.lines.reduce((s, l) => s + l.len, 0) / 150)]; });
  const fs = mode(votes.filter(([f]) => f), 0.5)[0] || 12;
  const body = all.filter(([, , l]) => Math.abs(l.fs - fs) < fs * 0.12);
  const edges = (set) => {
    const ends = set.map(([, , l]) => l.u1).sort((a, z) => z - a), needN = Math.max(3, set.length * 0.02);
    let right = ends[0] || 0;
    for (let i = 0; i < ends.length; i++) { let c = 0; for (let j = i; j < ends.length && ends[i] - ends[j] < fs * 1.2; j++) c++; if (c >= needN) { right = ends[i]; break; } }
    const starts = [], gaps = [];
    for (const [p, i, l] of set) {
      const nx = p.lines[i + 1];
      if (!nx || nx.flat || Math.abs(nx.fs - fs) > fs * 0.12 || l.u1 < right - fs * 1.6) continue;
      const g = nx.v - l.v; if (g > fs * 0.8 && g < fs * 4) { starts.push([nx.u0, 1]); gaps.push([g, 1]); }
    }
    const few = starts.length < 5;
    return { few, left: mode(few ? set.map(([, , l]) => [l.u0, 1]) : starts, 2)[0], right: +right.toFixed(1), gaps };
  };
  const whole = edges(body);
  const m = [0, 1].map((k) => { const e = edges(body.filter(([p]) => p.n % 2 === k)); return e.few || Math.abs(e.left - whole.left) < fs * 0.35 ? [whole.left, whole.right] : [e.left, e.right]; });
  const pitch = whole.gaps.length >= 5 ? mode(whole.gaps, 0.5)[0] : fs * 1.6;
  const off = (p, l) => (l.u0 - m[p.n % 2][0]) / fs;
  const indented = body.filter(([p, , l]) => off(p, l) > 0.7 && off(p, l) < 2.6).length;
  // 起點對得齊的比例：食譜、圖解這種版面很花的書，重新排版會亂掉
  const near = body.filter(([p, , l]) => { const d = off(p, l); return Math.abs(d) < 0.35 || (d > 0.7 && d < 2.6); }).length;
  return { fs, m, pitch: +pitch.toFixed(1), indent: indented > body.length * 0.08, align: +(near / Math.max(body.length, 1)).toFixed(2) };
}

// ───────── 頁眉、頁尾、頁碼
const numish = (t) => /^[\s\d\-–—・·.|/~〜()（）第頁页pPivxlcIVXLC]+$/.test(t) && /[\divxlcIVXLC]/.test(t) && t.trim().length <= 12;
const norm = (t) => t.replace(/[\d\s]+/g, "#");
function isFurniture(l, page, near, info) {
  const y = l.y / page.H, rim = l.flat ? 0.12 : 0.1; // 只看頁面最上面和最下面
  if (y > rim && y < 1 - rim) return false;
  if (numish(l.text)) return l.fs < info.fs * 1.3;
  if (l.len > 40 || l.fs > info.fs * 1.05) return false; // 比內文大的是標題，不是頁眉
  const k = norm(l.text);
  return near.some((p) => p && p.lines.some((o) => Math.abs(o.y - l.y) < 4 && Math.abs(o.fs - l.fs) < 0.6 && norm(o.text) === k));
}
// calibre 轉出來的直排 PDF，換頁時會把上一頁最後一行再畫一次，而且常常缺字：兩行幾乎一樣就只留完整的那行
const bare = (t) => t.replace(/[^\u3400-\u9fffA-Za-z0-9]/g, "");
function sameLine(a, b) {
  let s = bare(a.text), t = bare(b.text); if (s.length > t.length) [s, t] = [t, s];
  if (s.length < 3 || s.length < t.length * 0.4) return false;
  let i = 0; for (const c of t) if (c === s[i]) i++;
  return i >= s.length * 0.9;
}
async function bodyOf(n, get, info) { // 去掉頁眉頁尾之後的行，還有接好的段落
  const p = await get(n); if (!p) return null;
  if (p.paras) return p;
  const near = await Promise.all([get(n - 1), get(n + 1), get(n - 2), get(n + 2)]);
  const keep = (q, ns) => q.lines.filter((l, i) => !(i < 3 || i >= q.lines.length - 3 || l.flat) || !isFurniture(l, q, ns, info));
  let out = keep(p, near);
  if (p.dir === "v") {
    const pv = near[0] && keep(near[0], []).pop(), nx = near[1] && keep(near[1], [])[0];
    if (pv && out[0] && sameLine(pv, out[0]) && pv.len >= out[0].len) out = out.slice(1);
    const z = out[out.length - 1];
    if (nx && z && sameLine(z, nx) && nx.len > z.len) out = out.slice(0, -1);
  }
  const my = p.alt || info;
  frame(out, my, my.m[n % 2]);
  p.body = out; p.paras = paragraphs(out, my);
  return p;
}

// ───────── 行 → 段落
const BULLET = /^(?:[•●○◎■□◆◇▪▫▶►‧※★☆✓✔➤．・·①-⓿❶-➓]|[-–—]\s)/;
const ITEM = /^(?:[•●○◎■□◆◇▪▫▶►‧※★☆✓✔➤．・·①-⓿❶-➓]|[-–—]\s|[(（]?[\d一二三四五六七八九十]{1,3}[.、)）．])/;
const itemNo = (t) => +(/^[(（]?(\d{1,3})[.、)）．]/.exec(t) || [])[1]; // 不是數字編號就是 NaN
const SPEAKER = /^[^，。：:]{1,5}[：:]/; // 「人名：」開頭的對白
// 下一行開頭「不能拆開」的那一小塊有多寬：一個中文字連同後面的標點，或一整個英文單字
function chunk(t) {
  const m = /^[（「『《〈【“‘(\[\s]*(?:[A-Za-z0-9\u00c0-\u024f.,'’\-%$&@#\/:_]+|[^\s])[）」』》〉】”’)\]、，。；：！？,.;:!?…]*/.exec(t.replace(SUP, ""));
  let w = 0; for (const c of m ? m[0] : "") w += isCjk(c) || /[“”‘’…—]/.test(c) ? 1 : 0.52;
  return w;
}
// 上一行右邊剩下的空間，如果放得下下一行開頭那一塊，卻還是換了行，就表示上一段已經講完
const roomLeft = (l, b, right, fs) => right - l.u1 > (chunk(b.text) + 0.45) * fs;
const apart = (a, b, info) => { // 兩行之間空了一截、換了字級或換了欄
  const g = b.v - a.v;
  return a.flat || b.flat || Math.abs(a.fs - b.fs) > Math.max(1, info.fs * 0.13) || g < -a.fs * 0.5 || g > Math.max(a.fs < info.fs * 0.9 ? 0 : info.pitch, a.fs * 1.15) * 1.32 + (a.fs < info.fs * 0.9 ? a.fs * 0.6 : 0);
};
// 幫每一行標上它的左右邊界。引文這種整塊往內縮的，要用自己的邊界，不然每一行都會被當成一段
function frame(lines, info, [left, right]) {
  const fs = info.fs, inner = (l) => l.u0 > left + fs * 0.7;
  let s = 0;
  for (let i = 1; i <= lines.length; i++) {
    if (i < lines.length && !apart(lines[i - 1], lines[i], info) && inner(lines[i - 1]) === inner(lines[i])) continue;
    const seg = lines.slice(s, i); s = i;
    const R = Math.max(...seg.map((l) => l.u1)), Lf = Math.min(...seg.map((l) => l.u0));
    // 整塊往內縮、沒有一行寫到底，而且有「寫滿了但話沒講完」的行，才是引文；不然只是一句一句的對話
    const inset = seg.length > 1 && inner(seg[0]) && R - Lf > fs * 8 && right - R > fs * 1.2 && seg.some((l, k) => seg[k + 1] && !roomLeft(l, seg[k + 1], R, fs) && !ended(l));
    for (const l of seg) { l.L = inset ? Lf : left; l.R = inset ? R : right; l.inset = inset; }
  }
}
function breaks(a, b, info, head) { // a 的下一行 b 是不是新的一段；head 是這一段的第一行
  const fs = info.fs, ia = a.u0 - a.L, ib = b.u0 - a.L, open = !ended(a);
  const room = roomLeft(a, b, a.R - Math.max(0, fs - a.fs), a.fs); // 右邊界是用內文的字量的，圖說、註解這種小字要多留一點
  if (BULLET.test(b.text)) return true;
  if (ITEM.test(b.text) && ITEM.test(head.text) && Math.abs(b.u0 - head.u0) < fs * 0.35 && (!open || itemNo(b.text) === itemNo(head.text) + 1)) return true; // 編號的下一項
  if (apart(a, b, info)) { // 直排 PDF 常在段落中間莫名空一截：上一行寫滿、下一行沒縮排，就還是同一段
    const g = b.v - a.v;
    return !(info.dir === "v" && !a.flat && !b.flat && Math.abs(a.fs - b.fs) < 1 && g > 0 && g < info.pitch * 3.2 && !room && Math.abs(ib) < fs * 0.35);
  }
  if (ib - ia > fs * 2.6 && !room && open) return false; // 第一行凸出去的排法（人名：對白）
  if (ITEM.test(head.text) && b.u0 - head.u0 > fs * 0.4 && b.u0 - head.u0 < fs * 3.2 && !ITEM.test(b.text) && (!room || open)) return false; // 條列的第二行
  if (ib - ia > fs * 0.7 && ib > fs * 0.7) return true; // 縮排＝新的一段
  // 兩行都縮排、上一行也講完了：剛好寫滿的一行對話。縮得很深的是繞著圖排的字，要真的有句號才算講完
  if (info.indent && !a.inset && ib > fs * 0.7 && Math.abs(ib - ia) < fs * 0.35 && (ib < fs * 2.6 ? !open : /[。！？!?…][」』）)”’]*$/.test(a.text))) return true;
  if (a.fs > fs * 1.15) return false; // 標題太長折成兩行
  if (room && info.indent && !a.inset && ib < fs * 0.35 && open && a.u1 - a.L > (a.R - a.L) * 0.6) return false; // 段落開頭會縮排的書：沒縮排、上一行又沒講完，就是同一段
  return room;
}
function join(cur, l) { // 把一行接到段落後面：中文直接接，英文字之間補空白，行尾連字號拿掉
  const p = cur.text.replace(SUP, "").slice(-1), c = l.text.replace(SUP, "")[0];
  if (/(?:^|[\s(“"'])[A-Za-z]{2,}-$/.test(cur.text) && /[a-z]/.test(c)) cur.text = cur.text.slice(0, -1); // 網址裡的連字號不動
  else if (!(isCjk(p) || isCjk(c) || /[\s(（「『“‘\/-]$/.test(p) || /[\s,.;:!?)）」』”’\/]/.test(c))) cur.text += " ";
  cur.text += l.text; cur.gl.push(...l.gl); 
}
function paragraphs(lines, info) {
  const out = []; let cur = null;
  lines.forEach((l, i) => {
    if (cur && !breaks(lines[i - 1], l, info, cur.first)) { join(cur, l); cur.lines.push(l); cur.last = l; cur.count++; }
    else out.push((cur = { text: l.text, gl: l.gl.slice(), first: l, last: l, lines: [l], count: 1, gap: !i || apart(lines[i - 1], l, info), space: i ? l.v - lines[i - 1].v : 0 }));
  });
  // 粗體、或跟內文用不同字型的一行，多半是小標題
  const used = new Map(); let sum = 0, thick = 0;
  for (const p of out) if (p.count > 1 || p.text.length > 40) for (const l of p.lines) { used.set(l.font, (used.get(l.font) || 0) + l.len); sum += l.len; if (l.bold) thick += l.len; }
  const who = out.map((p) => (SPEAKER.exec(p.text) || [""])[0]), talk = who.filter(Boolean).length > 2; // 「人名：」一再出現的是對白；「故事一：」「故事二：」不是
  out.forEach((p, i) => { p.says = (talk && who[i] && who.filter((w) => w === who[i]).length > 1) || /[：:]\s*[「『“"]|[，。！？!?…][」』”"]$/.test(p.text); }); // 對白
  if (sum > 60) out.forEach((p) => { p.strong = !p.says && p.lines.every((l) => (l.bold && thick < sum * 0.2) || (l.font && (used.get(l.font) || 0) < sum * 0.02)); });
  // 段落開頭都會縮排的書：前面空一截、又沒縮排的一行，也是小標題
  if (info.indent) out.forEach((p) => { p.flush = p.gap && !p.first.inset && p.first.u0 - p.first.L < info.fs * 0.35; });
  // 有些書每一段之間都空一截：那樣的書，空得比別段多，或是夾在兩段中間、沒有任何標點的短句，才算是小標題
  const gaps = out.slice(1).filter((p) => p.gap).map((p) => p.space).sort((a, b) => a - b);
  if (gaps.length > 2 && gaps.length > (out.length - 1) * 0.6) { const usual = gaps[gaps.length >> 1]; const bare = (p, q) => p.text.length <= 16 && !/[，,：:？?]/.test(p.text) && q.text.length > 28 && ended(q.last); out.forEach((p, i) => { p.gap = p.gap && (i ? p.space > usual * 1.2 || bare(p, out[i - 1]) : !/[？?]$/.test(p.text)); }); }
  return out;
}
// 第 n 頁最前面的字，是不是接著上一頁最後那一段
function flows(prev, first, info) {
  if (!prev || !first || prev.flat || first.flat) return false;
  if (Math.abs(prev.fs - first.fs) > Math.max(1, info.fs * 0.13) || Math.abs(first.fs - info.fs) > info.fs * 0.15 || BULLET.test(first.text)) return false;
  const inset = prev.inset && (first.inset ? Math.abs(first.R - prev.R) < info.fs * 1.5 : first.u1 <= prev.R + info.fs);
  if (first.u0 - (inset ? (first.inset ? first.L : prev.L) : first.L) > info.fs * 0.7)
    return Math.abs(first.u0 - prev.u0) < info.fs * 0.35 && !ended(prev) && !roomLeft(prev, first, prev.R, prev.fs); // 只有左邊內縮的引文
  if (prev.inset && !inset) return false;
  if (roomLeft(prev, first, prev.R, prev.fs)) return info.indent && !prev.inset && !ended(prev) && prev.u1 - prev.L > (prev.R - prev.L) * 0.6;
  return info.indent || !ended(prev); // 這本書的段落開頭會縮排：沒縮排就是接著講；不縮排的書，句子沒講完才接
}
const REACH = 4; // 一段最多接幾頁
// 第 n 頁開頭的字屬於哪一頁起頭的段落（自己就是第一段時回傳 n）
async function ownerOf(n, get, info, depth = 0) {
  const p = await bodyOf(n, get, info), q = await bodyOf(n - 1, get, info);
  if (!p || !q || !p.body.length || p.dir !== q.dir || !flows(q.body[q.body.length - 1], p.body[0], p.alt || info)) return n;
  if (q.paras.length > 1 || depth >= REACH) return n - 1;
  const o = await ownerOf(n - 1, get, info, depth + 1);
  return n - o >= REACH ? n : o;
}
function kindOf(p, next, info) {
  const r = p.first.fs / info.fs, len = p.text.length;
  if (r >= 1.55 && len <= 60) return "h2";
  if (r >= 1.12 && len <= 70) return "h3";
  if (r <= 0.84) return "small";
  // 跟內文一樣大、前面空一截、獨立一行又沒有句尾標點的短句，後面接著長段落：小標題
  if (p.count === 1 && len >= 2 && len <= (p.strong || p.flush ? 40 : 28) && !/[，。、；,;：:」』）)…！!.]$/.test(bareEnd(p.text)) && next && next.text.length > 40 && !p.first.flat && /[A-Za-z\u3400-\u9fff]/.test(p.text)
    && (p.strong || (!ITEM.test(p.text) && (p.flush || p.gap) && !p.says))) return "h4";
  return "p";
}
function area(p, W, dir) { // 這一段在頁面上佔的範圍
  const b = [1e9, 1e9, -1e9, -1e9];
  for (const l of p.lines) {
    const f = l.fs, r = l.flat ? [W - l.v - f, l.y - f, W - l.v + f, l.y] : dir === "v" ? [W - l.v - f / 2, l.u0, W - l.v + f / 2, l.u1] : [l.u0, l.v - f * 0.9, l.u1, l.v + f * 0.2];
    b[0] = Math.min(b[0], r[0]); b[1] = Math.min(b[1], r[1]); b[2] = Math.max(b[2], r[2]); b[3] = Math.max(b[3], r[3]);
  }
  return b;
}
function finish(p, next, info, W) {
  let open = false; // 〈〉沒有記下是哪一個：一開一關輪流
  const text = p.text.replace(/\x04/g, () => ((open = !open) ? "〈" : "〉")).replace(/ {2,}/g, " ");
  return { kind: kindOf(p, next, info), text, gl: p.gl, inset: !!p.first.inset, item: ITEM.test(text), v: p.first.v, box: area(p, W, info.dir) };
}

/** 第 n 頁排好的段落：[{ kind: "p"|"h2"|"h3"|"h4"|"small", text, gl, inset, item, v, box }]
 *  gl 的每一項是 [頁碼, 左, 上, 寬, 高]；box 是這一段在這一頁的範圍 [左, 上, 右, 下]；
 *  陣列另外帶 flowed：這一頁開頭有幾個字接到前面的頁去了 */
export async function composePage(n, get, info) {
  const p = await bodyOf(n, get, info);
  if (!p || !p.body.length) return [];
  const tag = (q) => q.gl.map((g) => [q.page, ...g]);
  let ps = p.paras.map((q) => ({ ...q, gl: tag({ gl: q.gl, page: n }) }));
  const flowed = ps.length && (await ownerOf(n, get, info)) !== n ? ps[0].text.replace(SUP, "").length : 0;
  if (flowed) ps = ps.slice(1);
  const tail = ps[ps.length - 1];
  if (tail) for (let k = n + 1; k < n + REACH; k++) { // 最後一段沒講完：把後面幾頁的續文接過來
    if ((await ownerOf(k, get, info)) !== n) break;
    const q = await bodyOf(k, get, info), head = q.paras[0];
    join(tail, { text: head.text, gl: tag({ gl: head.gl, page: k }) });
    if (q.paras.length > 1) break;
  }
  return Object.assign(ps.map((q, i) => finish(q, ps[i + 1], p.alt || info, p.W)), { flowed });
}
