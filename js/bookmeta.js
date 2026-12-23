// 上架新書時，從書檔本身讀出資料、再對照書櫃裡現有的書，猜出表單各欄
//   readBook(file)  → { cover, meta: { title, author, desc, tags } }
//   guessFields(file.name, meta, BOOKS, CATEGORIES) → { title, author, category, sub, series, vol, tagline, desc, tags }
const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
const PDFJS_DATA = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/"; // 字碼對照表（cdnjs 沒有收）：少了它，有些直排書讀不到字
const JSZIP = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
const EPUBJS = "https://cdn.jsdelivr.net/npm/epubjs@0.3.93/dist/epub.min.js";
const loaded = {};
export const loadScript = (src) => (loaded[src] ||= new Promise((ok, no) => {
  const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error("載入元件失敗")); document.head.append(s);
}));

// 書裡「內容簡介」那一頁的標題
const INTRO_RE = /(內容簡介|內容介紹|內容提要|书籍简介|內容简介|内容简介|内容介绍|内容提要|本書簡介|本书简介|書籍介紹|作品簡介|作品简介|故事簡介|故事简介|關於本書|关于本书)/;
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const htmlText = (s) => clean(new DOMParser().parseFromString(String(s || ""), "text/html").body.textContent);

// 從「內容簡介」之後擷取一段文字
function introFrom(text) {
  const m = text.match(INTRO_RE);
  if (!m) return "";
  let t = text.slice(m.index + m[0].length).replace(/^[\s:：】」』\]]+/, "");
  // 到下一個段落標題就停
  const stop = t.search(/(作者簡介|作者介绍|作者介紹|作者简介|關於作者|关于作者|推薦序|推荐序|目錄|目录|名人推薦|各界推薦|版權|版权)/);
  if (stop > 40) t = t.slice(0, stop);
  return trimDesc(t);
}
// 簡介最多 300 字左右，切在句號
function trimDesc(t) {
  t = clean(t);
  if (t.length <= 300) return t;
  const cut = t.slice(0, 300), end = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"));
  return end > 120 ? cut.slice(0, end + 1) : cut + "…";
}

async function readPdf(file) {
  await loadScript(PDFJS + "pdf.min.js");
  const lib = window.pdfjsLib; lib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js";
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: PDFJS_DATA + "cmaps/", cMapPacked: true, standardFontDataUrl: PDFJS_DATA + "standard_fonts/" }).promise;
  const meta = { title: "", author: "", desc: "", tags: [] };
  let cover = null;
  try {
    const page = await doc.getPage(1), v0 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 600 / v0.width });
    const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    cover = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
  } catch (e) { console.warn("產生封面失敗", e); }
  try {
    const { info } = await doc.getMetadata();
    // PDF 的書名欄常是「Microsoft Word - xxx.docx」之類的垃圾，只收有中文的
    const ok = (s) => /[一-鿿]/.test(s || "") && !/microsoft|word|\.docx?|\.pdf|untitled|未命名/i.test(s);
    if (ok(info?.Title)) meta.title = clean(info.Title);
    if (info?.Author && !/administrator|user|owner|admin|微软|微軟|^\W*$/i.test(info.Author)) meta.author = clean(info.Author);
    if (ok(info?.Subject) && info.Subject.length > 20) meta.desc = trimDesc(info.Subject);
    if (info?.Keywords) meta.tags = info.Keywords.split(/[,，;；、]/).map(clean).filter((s) => s && s.length <= 10);
  } catch {}
  if (!meta.desc) {
    try {
      let text = "";
      for (let i = 1; i <= Math.min(doc.numPages, 8); i++) {
        const tc = await (await doc.getPage(i)).getTextContent();
        text += tc.items.map((it) => it.str).join("") + "\n";
      }
      meta.desc = introFrom(text);
    } catch {}
  }
  doc.destroy();
  return { cover, meta };
}

async function readEpub(file) {
  await loadScript(JSZIP);
  const buf = await file.arrayBuffer();
  const meta = { title: "", author: "", desc: "", tags: [] };
  try {
    const zip = await window.JSZip.loadAsync(buf);
    const container = await zip.file("META-INF/container.xml")?.async("string");
    const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
    const opfText = opfPath && await zip.file(opfPath)?.async("string");
    if (opfText) {
      const opf = new DOMParser().parseFromString(opfText, "application/xml");
      const all = (name) => [...opf.getElementsByTagNameNS("*", name)].map((n) => clean(n.textContent)).filter(Boolean);
      meta.title = all("title")[0] || "";
      meta.author = all("creator").filter((a) => !/calibre|haodoo|www\./i.test(a)).join("、");
      meta.desc = trimDesc(htmlText(all("description")[0] || ""));
      meta.tags = all("subject").flatMap((s) => s.split(/[,，;；、]/)).map(clean).filter((s) => s && s.length <= 10);
      // calibre 和 EPUB3 的套書資訊
      const metas = [...opf.getElementsByTagNameNS("*", "meta")];
      const attr = (n) => metas.find((m) => m.getAttribute("name") === n)?.getAttribute("content");
      const prop = (p) => metas.find((m) => m.getAttribute("property") === p)?.textContent;
      meta.series = clean(attr("calibre:series") || prop("belongs-to-collection") || "");
      const idx = parseFloat(attr("calibre:series_index") || prop("group-position") || "");
      meta.vol = Number.isFinite(idx) && idx > 0 ? Math.round(idx) : null;
      // 沒有 description：到前幾章找「內容簡介」
      if (!meta.desc) {
        const base = opfPath.includes("/") ? opfPath.replace(/[^/]+$/, "") : "";
        const items = Object.fromEntries([...opf.getElementsByTagNameNS("*", "item")].map((i) => [i.getAttribute("id"), i.getAttribute("href")]));
        const spine = [...opf.getElementsByTagNameNS("*", "itemref")].map((r) => items[r.getAttribute("idref")]).filter(Boolean).slice(0, 12);
        let text = "";
        for (const href of spine) {
          const f = zip.file(base + decodeURIComponent(href));
          if (f) text += htmlText(await f.async("string")) + "\n";
        }
        meta.desc = introFrom(text);
      }
    }
  } catch (e) { console.warn("讀取 EPUB 資料失敗", e); }
  let cover = null;
  try {
    await loadScript(EPUBJS);
    const book = window.ePub(buf);
    await book.ready;
    const url = await book.coverUrl();
    cover = url ? await (await fetch(url)).blob() : null;
    book.destroy();
  } catch (e) { console.warn("產生封面失敗", e); }
  return { cover, meta };
}

// 浮水印、廣告之類的標籤不要
const junkTag = (t) => /微信|公众号|公眾號|QQ|www|http|\.com|\.org|下載|下载|電子書|电子书|ebook/i.test(t);
// 簡體字轉成台灣繁體（書櫃統一用繁體）
const OPENCC = "https://cdn.jsdelivr.net/npm/opencc-js@1.0.5/dist/umd/cn2t.js";
async function toTraditional(meta) {
  if (![meta.title, meta.author, meta.desc, meta.series, ...meta.tags].join("").match(/[一-鿿]/)) return meta;
  try {
    await loadScript(OPENCC);
    const cv = window.OpenCC.Converter({ from: "cn", to: "twp" });
    return { ...meta, title: cv(meta.title || ""), author: cv(meta.author || ""), desc: cv(meta.desc || ""), series: meta.series ? cv(meta.series) : meta.series, tags: meta.tags.map(cv) };
  } catch (e) { console.warn("簡轉繁失敗", e); return meta; }
}

export async function readBook(file) {
  const r = await readBookRaw(file);
  r.meta.tags = (r.meta.tags || []).filter((t) => !junkTag(t));
  r.meta = await toTraditional(r.meta);
  return r;
}
async function readBookRaw(file) {
  try {
    if (/\.pdf$/i.test(file.name)) return await readPdf(file);
    if (/\.epub$/i.test(file.name)) return await readEpub(file);
  } catch (e) { console.warn("讀取書檔失敗", e); }
  return { cover: null, meta: { title: "", author: "", desc: "", tags: [] } };
}

// ───────── 猜欄位
const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 上: 1, 中: 2, 下: 3 };
const toNum = (s) => {
  s = String(s).replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
  if (/^\d+$/.test(s)) return +s;
  if (s.length === 1) return CN_NUM[s] || null;
  if (s[0] === "十") return 10 + (CN_NUM[s[1]] || 0);
  if (s[1] === "十") return CN_NUM[s[0]] * 10 + (CN_NUM[s[2]] || 0);
  return null;
};

// 檔名：去掉網站浮水印、日期、《》
function parseFilename(name, knownAuthors) {
  let base = name.replace(/\.[^.]+$/, "").replace(/^apk\.tw_/i, "").replace(/[\[【][^\]】]*\.(org|com|net|tw|cc)[^\]】]*[\]】]/gi, "")
    .replace(/^\d{4}[-.]\d{1,2}\s*/, "").trim();
  const quoted = base.match(/《([^》]+)》/);
  if (quoted) {
    const rest = clean(base.replace(quoted[0], "").replace(/^[\s_\-＿]+|[\s_\-＿]+$/g, "").replace(/\(\d+\)|（\d+）/g, ""));
    const vol = base.match(/[(（](\d+)[)）]/);
    return { title: quoted[1].trim() + (vol ? vol[1] : ""), author: rest };
  }
  const m = base.match(/^(.+?)[_＿](.+)$/);
  if (!m) return { title: base, author: "" };
  const [a, b] = [m[1].trim(), m[2].trim()];
  // 「作者_書名」還是「書名_作者」：看哪一段是書櫃裡已有的作者
  if (knownAuthors.has(a) && !knownAuthors.has(b)) return { title: b, author: a };
  return { title: a, author: b };
}

// 正規化作者名，方便比對（希爾扎德．查敏 / 希爾扎德.查敏）
const normAuthor = (s) => String(s || "").replace(/[\s.．・‧·•]/g, "").toLowerCase();

// 套書：先對照書櫃已有的套書，再看書名裡的「名稱+數字」
function guessSeries(title, meta, books) {
  if (meta.series) return { series: meta.series, vol: meta.vol };
  const names = [...new Set(books.map((b) => b.series).filter(Boolean))].sort((x, y) => y.length - x.length);
  const NUM = "(\\d{1,3}|[０-９]{1,3}|[一二三四五六七八九十]{1,3}|[上中下])";
  for (const s of names) {
    const i = title.indexOf(s);
    if (i < 0) continue;
    const after = title.slice(i + s.length).match(new RegExp("^\\s*(?:全集)?\\s*[（(]?第?" + NUM));
    const vol = after ? toNum(after[1]) : null;
    if (vol) return { series: s, vol };
    // 書名就是套書名本身（例如第一集沒標數字）
    if (title.trim() === s) return { series: s, vol: 1, implicit: true };
  }
  // 「名稱2」「名稱（上）」「名稱 第3集」，但避開「7個習慣」「100種方法」這種數量詞
  const m = title.match(new RegExp("^(.{2,}?)\\s*[（(]?第?" + NUM + "[)）]?\\s*(?:集|卷|部|冊)?(?![個种種天年歲堂招條件分小本週步次項位張道句堂萬千百%])\\s*[：:‧・·．.、─\\-\\s]?\\s*(.*)$"));
  // 名稱要以中文結尾，避開「蝙蝠P37」這種
  if (m && /[一-鿿]$/.test(m[1]) && !/[的之]$/.test(m[1])) {
    const vol = toNum(m[2]);
    if (vol && vol < 200) return { series: m[1].replace(/[：:‧・·．.、─\-\s]+$/, ""), vol };
  }
  return { series: "", vol: null };
}

// 書名排成書櫃的格式：「套書名N：副標」；去掉太長的括號宣傳語
function formatTitle(title, series, vol, implicit) {
  let t = clean(title).replace(/[《》]/g, "").replace(/[（(][^）)]{12,}[）)]\s*$/, "").trim();
  if (series && vol) {
    let rest = t;
    const i = rest.indexOf(series);
    if (i >= 0) rest = rest.slice(i + series.length);
    const hasNum = /^\s*(?:全集)?\s*[（(]?第?(\d|[０-９]|[一二三四五六七八九十上中下])/.test(rest);
    rest = rest.replace(/^\s*(?:全集)?\s*[（(]?第?(\d{1,3}|[０-９]{1,3}|[一二三四五六七八九十]{1,3}|[上中下])[)）]?\s*(?:集|卷|部|冊)?/, "")
      .replace(/^[\s：:‧・·．.、─\-]+/, "").replace(/[─\-]\s*.*系列\s*\d+$/, "").trim();
    // 第一集書名本來就沒寫「1」（例如「底層邏輯：看清這個世界的底牌」）就不硬加
    const head = hasNum || !implicit ? `${series}${vol}` : series;
    return rest ? `${head}：${rest}` : head;
  }
  // 「主標 副標」中間是空白：改成全形冒號
  return t.replace(/^([一-鿿]{2,})\s+([一-鿿])/, "$1：$2");
}

// 分類關鍵字（對照書櫃現有書之外，再加一點常識）
const CAT_WORDS = {
  "思維・成長": "習慣 成長 心態 自律 成功 改變 努力 思維 人生 正向 專注 時間",
  "商業・管理": "管理 商業 領導 創業 團隊 企業 經營 組織 老闆 主管 策略 職場",
  "理財・經濟": "投資 理財 股票 財報 經濟 財富 金錢 致富 基金 存錢 房地產 加密",
  "心理・決策": "心理 決策 偏誤 機率 賽局 大腦 行為 判斷 認知 直覺",
  "行銷・品牌": "行銷 品牌 銷售 文案 廣告 故事 社群 流量 顧客 公關",
  "溝通・談判": "溝通 談判 說話 對話 說服 表達 傾聽 讀心 人際 關係",
  "親子・學習": "孩子 親子 教養 父母 學習 教育 讀書 考試 兒童 青少年 媽媽",
  "歷史・人文": "歷史 文明 人類 帝國 兵法 文化 哲學 戰爭 科學 宇宙",
  "生活・人生": "生活 健康 感情 幸福 飲食 旅行 婚姻 愛 退休 斷捨離",
  "AI・未來": "AI 人工智慧 ChatGPT 生成式 機器人 未來 科技 數位 演算法",
  "小說": "小說 傳奇 全集 江湖 魔法 大陸 冒險 偵探 推理 愛情",
  "雜誌・刊物": "雜誌 月刊 週刊 期刊 天下 商周 遠見 經理人",
};
const SUB_WORDS = {
  "武俠": "武俠 江湖 劍 俠 武林 刀 門派 金庸 古龍",
  "奇幻": "奇幻 魔法 大陸 修仙 修真 異世界 龍 神 魂 地獄 玄幻",
  "科幻・懸疑": "科幻 外星 推理 偵探 謀殺 懸疑 案 謎 時空 衛斯理",
  "愛情・青春": "愛情 戀 青春 校園 初戀 喜歡你 心動",
};
const bigrams = (s) => {
  s = String(s || "").replace(/[^一-鿿A-Za-z0-9]/g, "");
  const out = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  return out;
};
// 找書櫃裡最像的 5 本書投票（用字詞重疊度），再加上關鍵字分數
// groups: { 分類: [每本書的文字…] }
function classify(text, groups, words) {
  const docs = Object.entries(groups).flatMap(([label, items]) => items.map((t) => ({ label, g: new Set(bigrams(t)) })));
  // 越少書用到的詞越有鑑別力
  const df = {};
  for (const d of docs) for (const g of d.g) df[g] = (df[g] || 0) + 1;
  const idf = (g) => Math.log((docs.length + 1) / ((df[g] || 0) + 1));
  const q = [...new Set(bigrams(text))].filter((g) => df[g]);
  const qNorm = Math.sqrt(q.reduce((a, g) => a + idf(g) ** 2, 0)) || 1;
  const sims = docs.map((d) => {
    let dot = 0;
    for (const g of q) if (d.g.has(g)) dot += idf(g) ** 2;
    return { label: d.label, s: dot / (qNorm * Math.sqrt(d.g.size || 1)) };
  }).sort((a, b) => b.s - a.s).slice(0, 5);
  const score = {};
  for (const label of Object.keys(groups)) score[label] = 0;
  const top = sims[0]?.s || 0;
  if (top > 0) for (const { label, s } of sims) score[label] += s / top;
  for (const label of Object.keys(groups))
    for (const w of (words[label] || "").split(" ")) if (w && text.includes(w)) score[label] += 1.5;
  let best = null, bestScore = 0;
  for (const [label, s] of Object.entries(score)) if (s > bestScore) { bestScore = s; best = label; }
  return best;
}

function guessCategory(text, author, series, books, categories) {
  // 同一套書、同一位作者 → 跟著放
  const same = books.find((b) => series && b.series === series) || books.find((b) => author && normAuthor(b.author) === normAuthor(author));
  if (same) return { category: same.category, sub: same.sub || "", why: series && same.series === series ? "同套書" : "同作者" };
  const groups = Object.fromEntries(categories.map((c) => [c.name, books.filter((b) => b.category === c.name).map((b) => [b.title, b.tagline, b.desc, (b.tags || []).join(" ")].join(" "))]));
  const category = classify(text, groups, CAT_WORDS) || categories[0].name;
  let sub = "";
  const subBooks = books.filter((b) => b.category === category && b.sub);
  if (subBooks.length) {
    const subGroups = {};
    for (const b of subBooks) (subGroups[b.sub] ||= []).push([b.title, b.tagline, b.desc].join(" "));
    sub = classify(text, subGroups, SUB_WORDS) || "";
  }
  return { category, sub, why: "猜的" };
}

// 一句話推薦：簡介的第一句，夠短才用
function taglineFrom(desc) {
  const first = (desc || "").split(/(?<=[。！？!?])/)[0].replace(/[。！？!?]$/, "").trim();
  return first.length >= 6 && first.length <= 40 ? first : "";
}

// 找書櫃裡可能是同一本的書：檔名相同、書名相同，或同作者而且書名互相包含
// （同一套書的不同集不算）
export function findSame({ title, author, series, vol, filename }, books) {
  const key = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const t = key(title), who = normAuthor(author), file = String(filename || "").toLowerCase();
  return books.filter((b) => {
    if (file && String(b.file || "").split("/").pop().toLowerCase() === file) return true;
    const bt = key(b.title);
    if (!t || !bt) return false;
    if (t === bt) return true;
    if (series && b.series === series && String(vol || "") !== String(b.vol || "")) return false;
    const bw = normAuthor(b.author), sameWho = who && bw && (who.includes(bw) || bw.includes(who));
    return !!sameWho && Math.min(t.length, bt.length) >= 3 && (t.includes(bt) || bt.includes(t));
  });
}

// 作者統一寫法：多位作者用「、」分開，姓名中間用「．」，中文名後面括號裡的英文原名拿掉
export function tidyAuthor(s) {
  let t = String(s || "").trim();
  if (!/[\u3400-\u9fff]/.test(t)) return t; // 純英文名字不動
  t = t.replace(/\s*[（(][^（）()\u3400-\u9fff]*[）)]/g, "");
  t = t.replace(/\s*[‧・·•]\s*/g, "．").replace(/\s*[,，;；]\s*/g, "、");
  return t.replace(/、{2,}/g, "、").replace(/^、|、$/g, "").trim();
}

export function guessFields(filename, meta, books, categories) {
  const knownAuthors = new Set(books.map((b) => b.author).filter(Boolean));
  const fromName = parseFilename(filename, knownAuthors);
  const author = tidyAuthor(meta.author || fromName.author);
  // 書名：書檔的資料優先；PDF 常沒填，就用檔名
  // 先拿掉《》，不然套書名稱會變成「《蔡康永的情商課」這樣
  const noMark = (t) => clean(String(t || "").replace(/[《》]/g, ""));
  fromName.title = noMark(fromName.title);
  if (meta.series) meta = { ...meta, series: noMark(meta.series) };
  const rawTitle = noMark(meta.title) || fromName.title;
  // 書檔的書名把集數弄丟了（例如「楚留香傳奇‧血海飄香」），而檔名有 → 用檔名猜套書
  let s = guessSeries(rawTitle, meta, books);
  if (!s.series) { s = guessSeries(fromName.title, meta, books); }
  else if (!s.vol || s.implicit) { const s2 = guessSeries(fromName.title, meta, books); if (s2.series === s.series && s2.vol && !s2.implicit) s = s2; }
  const title = formatTitle(rawTitle, s.series, s.vol, s.implicit);
  // 太短的（常只是「書名 作者：某某」）不算簡介
  const desc = (meta.desc || "").length >= 40 ? meta.desc : "";
  const cat = guessCategory([title, desc, (meta.tags || []).join(" ")].join(" "), author, s.series, books, categories);
  return { title, author, category: cat.category, sub: cat.sub, catWhy: cat.why, series: s.series, vol: s.vol, tagline: taglineFrom(desc), desc, tags: meta.tags || [] };
}
