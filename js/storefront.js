// 店門口：登入畫面的佈景。登入成功就推開門走進書局，最後停在首頁上面那張店內的圖
import { sfx } from "./sound.js?v=feaa0ce8ef";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
/** 手機登入時 Google 開在另一個分頁：等畫面回到書櫃再推門，才看得到 */
const inSight = () => !document.hidden || new Promise((ok) => {
  const look = () => { if (document.hidden) return; document.removeEventListener("visibilitychange", look); ok(); };
  document.addEventListener("visibilitychange", look); setTimeout(ok, 5000);
});
const el = (cls, tag = "div") => { const e = document.createElement(tag); e.className = cls; return e; };
const loaded = (cssUrl) => new Promise((ok) => { // 圖下載好、也解開了，動畫才不會頓一下
  const src = (/url\("?([^")]+)/.exec(cssUrl) || [])[1]; if (!src) return ok(false);
  const im = new Image(); im.onload = () => (im.decode ? im.decode() : Promise.resolve()).then(() => ok(true), () => ok(true)); im.onerror = () => ok(false); im.src = src;
});
const RATIO = 1320 / 742; // 店內那張圖的寬高比
/** 圖用 cover 的方式放進一個框，實際畫在哪裡 */
function cover({ left, top, width, height }, [px, py]) {
  const w = Math.max(width, height * RATIO), h = w / RATIO;
  return { left: left + (width - w) * px, top: top + (height - h) * py, width: w, height: h };
}
/** 走路的快慢：慢慢起步、輕輕停下。t：0～1 */
const stride = (t) => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** 走進門的每一格：門口越來越大，店內跟著靠近，而且隨時都要填滿門洞，不能露出底色。
    H：門洞、V：畫面、F：店內的圖鋪滿畫面時的位置 */
function walkIn(H, V, F, steps = 48) {
  const cx = H.left + H.width / 2, cy = H.top + H.height / 2, vx = V.width / 2, vy = V.height / 2;
  const S = Math.max(Math.max(cx, V.width - cx) / (H.width / 2), Math.max(cy, V.height - cy) / (H.height / 2)) * 1.08;
  const s0 = Math.min(1, Math.max(H.height / F.height, H.width / F.width) * 1.14), wall = [], room = []; let s = s0;
  for (let i = 0; i <= steps; i++) {
    const e = stride(i / steps), k = 1 + (S - 1) * e; let x, y;
    const top = Math.max(0, cy - H.height / 2 * k), bottom = Math.min(V.height, cy + H.height / 2 * k), left = Math.max(0, cx - H.width / 2 * k), right = Math.min(V.width, cx + H.width / 2 * k);
    s = Math.max(s, s0 + (1.07 - s0) * e);
    for (let n = 0; n < 6; n++) { // 圖的中心從門洞移到畫面中央；不夠蓋住就再放大一點
      const m = s0 < 1 ? Math.min(1, (s - s0) / (1 - s0)) : 1; x = cx + (vx - cx) * m; y = cy + (vy - cy) * m;
      s = Math.max(s, Math.min(1, 1.01 * Math.max((y - top) / (F.height / 2), (bottom - y) / (F.height / 2), (x - left) / (F.width / 2), (right - x) / (F.width / 2))));
    }
    wall.push({ transform: `scale(${k})` });
    room.push({ transform: `translate(${x - F.left - F.width / 2}px, ${y - F.top - F.height / 2}px) scale(${s})` });
  }
  return { wall, room };
}
const spot = (e) => getComputedStyle(e).backgroundPosition.split(",")[0].split(" ").map((v) => parseFloat(v) / 100);

/** gate：登入卡片外面那一層。回傳 enter()：推門走進去，走完自己收掉 */
export function storefront(gate) {
  gate.classList.add("front");
  const room = el("front-room"), pic = el("front-room-pic"), dim = el("front-dim"), wall = el("front-wall"), sign = el("front-sign"), hole = el("front-hole");
  const doors = [el("front-door l"), el("front-door r")];
  room.append(pic, dim);
  const logo = document.querySelector(".logo-sheep");
  if (logo) { const c = logo.cloneNode(true); c.className = ""; c.removeAttribute("width"); c.removeAttribute("height"); sign.append(c); }
  sign.append(document.createTextNode("小羊的書櫃"));
  wall.append(el("front-pic"), hole, ...doors, sign);
  gate.prepend(room, wall);
  gate.querySelectorAll(".front-room, .front-wall").forEach((e) => e.setAttribute("aria-hidden", "true"));
  const ready = nap(0).then(() => loaded(getComputedStyle(wall.firstChild).backgroundImage)).then((ok) => {
    gate.classList.add(ok ? "seen" : "plain"); // 圖好了才淡入；載不到就是素色的底和一般的標題，一樣能登入
    loaded(getComputedStyle(pic).backgroundImage); // 店內的圖先拿好，推門時才不用等
    return ok;
  });
  let going = null;
  return { ready, enter: () => (going ||= enter()) };

  async function enter() {
    const bye = async (ms) => { gate.classList.add("bye"); await nap(ms); gate.remove(); };
    if (calm() || !gate.classList.contains("seen")) return bye(400);
    await inSight(); if (document.hidden) return bye(400);
    const all = [], go = (e, frames, o) => { const a = e.animate(frames, { fill: "both", ...o }); all.push(a); return a; };
    const done = (list) => Promise.race([Promise.all(list.map((a) => a.finished.catch(() => {}))), nap(4000)]);
    let hurry = false; // 點一下或按任何鍵：直接進去
    const skip = () => { hurry = true; all.forEach((a) => { try { a.finish(); } catch {} }); };
    const V = gate.getBoundingClientRect(), F = cover(V, spot(pic)), path = walkIn(hole.getBoundingClientRect(), V, F);
    Object.assign(pic.style, { left: F.left + "px", top: F.top + "px", width: F.width + "px", height: F.height + "px", right: "auto", bottom: "auto", backgroundSize: "100% 100%" });
    gate.classList.add("open");
    const early = setTimeout(() => { gate.addEventListener("click", skip); document.addEventListener("keydown", skip, true); }, 80); // 等一下再聽：按按鈕的那一下不算
    sfx.bell();
    go(gate.querySelector(".gate-card"), [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(34px) scale(.96)" }], { duration: 300, easing: "ease-in" });
    go(doors[0], [{ transform: "rotateY(0)" }, { transform: "rotateY(84deg)" }], { delay: 170, duration: 980, easing: "cubic-bezier(.4, .04, .3, 1)" });
    go(doors[1], [{ transform: "rotateY(0)" }, { transform: "rotateY(-84deg)" }], { delay: 230, duration: 980, easing: "cubic-bezier(.4, .04, .3, 1)" });
    go(dim, [{ opacity: 1 }, { opacity: 0 }], { delay: 260, duration: 1000, easing: "ease-out" });
    const walk = { delay: 420, duration: 1450 };
    go(wall, path.wall, walk); go(pic, path.room, walk);
    go(wall, [{ opacity: 1 }, { opacity: 0 }], { delay: 1420, duration: 380, easing: "linear" });
    await done(all);
    clearTimeout(early); gate.removeEventListener("click", skip); document.removeEventListener("keydown", skip, true);

    // 走到店裡了：這張圖縮成首頁上面的那一張，書架從下面露出來
    const hero = document.querySelector(".hero-room"), T = hero && hero.getBoundingClientRect();
    if (hurry || !hero || T.bottom < 80 || T.top > V.height * .6) { await bye(400); arrive(); return; }
    const G = cover(T, spot(hero)), k = G.width / F.width;
    gate.classList.add("inside");
    const land = { duration: 620, easing: "cubic-bezier(.6, 0, .2, 1)" };
    const last = [
      go(room, [{ clipPath: "inset(0 0 0 0)" }, { clipPath: `inset(${T.top}px ${Math.max(0, V.width - T.right)}px ${Math.max(0, V.height - T.bottom)}px ${Math.max(0, T.left)}px)` }], land),
      go(pic, [path.room[path.room.length - 1], { transform: `translate(${G.left + G.width / 2 - F.left - F.width / 2}px, ${G.top + G.height / 2 - F.top - F.height / 2}px) scale(${k})` }], land),
    ];
    setTimeout(arrive, 590);
    await done(last);
    await bye(200);
  }
}
/** 進門那陣風：吊牌晃一晃，黑板和今日選書掛上來 */
function arrive() {
  const r = document.documentElement; r.classList.add("arrive"); setTimeout(() => r.classList.remove("arrive"), 1600);
}

/** 已經在店裡的人想再看一次：走出去，再推一次門 */
export function goOutside() {
  if (document.querySelector(".gate")) return;
  if (!document.querySelector(".hero-room")) location.hash = "#/"; // 進門後會走到首頁
  const gate = el("gate"), card = el("gate-card"), text = el("gate-text", "p"), btn = el("btn primary gate-btn", "button");
  gate.setAttribute("role", "dialog"); gate.setAttribute("aria-label", "書店門口");
  text.textContent = "歡迎光臨，慢慢逛！"; btn.textContent = "推門進來"; card.append(text, btn); gate.append(card);
  const shop = storefront(gate), behind = [...document.body.children].filter((x) => !x.inert);
  behind.forEach((x) => (x.inert = true)); document.body.append(gate);
  const enter = () => { window.scrollTo({ top: 0, behavior: "instant" }); shop.enter().finally(() => behind.forEach((x) => (x.inert = false))); };
  btn.onclick = (e) => { e.stopPropagation(); btn.disabled = true; enter(); };
  shop.ready.then(() => btn.focus({ preventScroll: true }));
}
