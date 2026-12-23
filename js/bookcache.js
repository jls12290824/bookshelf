// 記住最近讀的幾本：書檔存在這台裝置，再打開就不用重新下載。滿了就先清掉最久沒讀的
const STORE = "books-v1", INDEX = "bookcache", COUNT = 5, TOTAL = 150e6, ONE = 90e6;
const urlOf = (key) => location.origin + "/__books/" + encodeURIComponent(key);
const load = () => { try { return JSON.parse(localStorage.getItem(INDEX)) || []; } catch { return []; } };
const keep = (list) => { try { localStorage.setItem(INDEX, JSON.stringify(list)); } catch {} };
const open = async () => { try { return "caches" in window ? await caches.open(STORE) : null; } catch { return null; } }; // 無痕模式可能不給存

export async function forgetBook(key) {
  keep(load().filter((x) => x.key !== key));
  const c = await open(); if (c) await c.delete(urlOf(key)).catch(() => {});
}
export async function forgetBooks() {
  keep([]);
  try { if ("caches" in window) await caches.delete(STORE); } catch {}
}
export const bookCacheInfo = () => { const l = load(); return { count: l.length, bytes: l.reduce((s, x) => s + x.size, 0) }; };

/** 這台裝置有存就回傳 ArrayBuffer，沒有就回傳 null */
export async function cachedBook(key) {
  const it = load().find((x) => x.key === key); if (!it) return null;
  try {
    const c = await open(), r = c && (await c.match(urlOf(key))), buf = r && (await r.arrayBuffer());
    if (!buf || buf.byteLength !== it.size) { await forgetBook(key); return null; } // 被瀏覽器清掉或沒存完整
    keep(load().map((x) => (x.key === key ? { ...x, at: Date.now() } : x)));
    return buf;
  } catch { return null; }
}

/** 存一本書；在背景慢慢寫，存不下就算了，不影響看書 */
export async function rememberBook(key, bytes) {
  const size = bytes.byteLength; if (!size || size > ONE) return;
  const blob = new Blob([bytes]); // 要馬上複製一份：pdf.js 接手後，原本那份就不能用了
  const c = await open(); if (!c) return;
  const old = load().filter((x) => x.key !== key).sort((a, b) => b.at - a.at), stay = [];
  let sum = size;
  for (const x of old) if (stay.length < COUNT - 1 && sum + x.size <= TOTAL) { stay.push(x); sum += x.size; } else await forgetBook(x.key);
  for (;;) {
    try { await c.put(urlOf(key), new Response(blob)); break; }
    catch { const x = stay.pop(); if (!x) return; await forgetBook(x.key); } // 裝置空間不夠：再清掉一本試試
  }
  keep([{ key, size, at: Date.now() }, ...load().filter((x) => x.key !== key)]);
}

/** 雲端硬碟上的檔案換過了（大小或修改時間不同），就丟掉這台裝置存的舊檔，下次打開會重新下載 */
export async function checkBook(key, { size, modifiedTime }) {
  const it = load().find((x) => x.key === key); if (!it) return;
  if (Number(size) !== it.size || (it.time && it.time !== modifiedTime)) return forgetBook(key);
  if (!it.time) keep(load().map((x) => (x.key === key ? { ...x, time: modifiedTime } : x)));
}
