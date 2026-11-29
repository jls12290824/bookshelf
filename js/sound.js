// 音效全部用 Web Audio 即時合成：紙張摩擦、抽書、翻頁、鉛筆，以及環境音
import { api } from "./data.js?v=2424ae084e";

let ctx, master, ambBus;
let muted = api.prefs.get("muted", false);
const VOL = 0.55;
const buffers = {};

function ac() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : VOL;
    master.connect(ctx.destination);
    ambBus = ctx.createGain();
    ambBus.gain.value = 0;
    ambBus.connect(master);
  }
  // iOS 切到別的 App 再回來會變成 "interrupted"，所以只要不是 running 就叫醒
  if (ctx.state !== "running") ctx.resume().catch(() => {});
  return ctx;
}

function noise(color = "white") {
  if (buffers[color]) return buffers[color];
  const c = ac(), len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (color === "pink") {
      b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
    } else if (color === "brown") {
      last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2;
    } else d[i] = w;
  }
  return (buffers[color] = buf);
}

function burst({ dur = 0.2, f1 = 2000, f2 = 1000, q = 1, gain = 0.2, type = "bandpass", attack = 0.006, color = "white", delay = 0, out }) {
  const c = ac(), t = c.currentTime + delay;
  const src = c.createBufferSource(); src.buffer = noise(color);
  const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f1, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, f2), t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out || master);
  src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
}

function tone({ freq = 200, freq2, dur = 0.15, gain = 0.15, type = "sine", delay = 0, out }) {
  const c = ac(), t = c.currentTime + delay;
  const o = c.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (freq2) o.frequency.exponentialRampToValueAtTime(freq2, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out || master); o.start(t); o.stop(t + dur + 0.05);
}

let lastHover = 0;
export const sfx = {
  hover() { // 指尖輕擦書背
    const now = performance.now(); if (now - lastHover < 70) return; lastHover = now;
    burst({ dur: 0.08, f1: 3200, f2: 2200, q: 2.5, gain: 0.05 });
  },
  pick() { // 從書架抽出一本書
    burst({ dur: 0.26, f1: 700, f2: 2600, q: 0.9, gain: 0.16, color: "pink" });
    tone({ freq: 140, freq2: 90, dur: 0.12, gain: 0.08, delay: 0.2 });
  },
  open() { // 翻開封面
    burst({ dur: 0.38, f1: 3800, f2: 700, q: 0.7, gain: 0.22 });
    burst({ dur: 0.2, f1: 1800, f2: 600, q: 0.6, gain: 0.08, delay: 0.16 });
  },
  close() { // 闔上書
    burst({ dur: 0.16, f1: 1500, f2: 400, q: 0.7, gain: 0.12 });
    tone({ freq: 110, freq2: 60, dur: 0.18, gain: 0.14, delay: 0.06 });
  },
  flip() { // 翻頁
    burst({ dur: 0.22, f1: 4200, f2: 1100, q: 0.6, gain: 0.13 });
  },
  pencil() { // 鉛筆劃記
    for (let i = 0; i < 3; i++) burst({ dur: 0.05, f1: 5200, f2: 3800, q: 4, gain: 0.07, delay: i * 0.06 });
  },
  pop() { // 小提示
    tone({ freq: 660, freq2: 990, dur: 0.12, gain: 0.07, type: "triangle" });
  },
  dice() {
    for (let i = 0; i < 5; i++) tone({ freq: 500 + Math.random() * 700, dur: 0.05, gain: 0.05, type: "triangle", delay: i * 0.07 });
  },
};

// ── 環境音
let ambNodes = [], ambTimer = null, ambName = "off";
function stopAmbient() {
  ambNodes.forEach((n) => { try { n.stop(); } catch {} });
  ambNodes = []; clearInterval(ambTimer); ambTimer = null;
}
function loop(color, filters, gain) {
  const c = ac(), src = c.createBufferSource();
  src.buffer = noise(color); src.loop = true;
  let node = src;
  for (const [type, freq, q] of filters) {
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q || 0.7;
    node.connect(f); node = f;
  }
  const g = c.createGain(); g.gain.value = gain;
  node.connect(g).connect(ambBus); src.start(); ambNodes.push(src);
}
export function setAmbient(name) {
  const c = ac(); stopAmbient(); ambName = name; api.prefs.set("ambient", name);
  ambBus.gain.cancelScheduledValues(c.currentTime);
  if (name === "off") { ambBus.gain.value = 0; return; }
  ambBus.gain.setValueAtTime(0, c.currentTime); ambBus.gain.linearRampToValueAtTime(1, c.currentTime + 2);
  if (name === "rain") {
    loop("pink", [["highpass", 400], ["lowpass", 5000]], 0.35);
    loop("brown", [["lowpass", 400]], 0.25);
    ambTimer = setInterval(() => {
      for (let i = 0; i < 3; i++) if (Math.random() < 0.6)
        burst({ dur: 0.03, f1: 3000 + Math.random() * 3000, f2: 2000, q: 3, gain: 0.03, delay: Math.random() * 0.2, out: ambBus });
    }, 180);
  } else if (name === "fire") {
    loop("brown", [["lowpass", 600]], 0.5);
    loop("pink", [["bandpass", 1200, 0.5]], 0.06);
    ambTimer = setInterval(() => {
      if (Math.random() < 0.45) burst({ dur: 0.02 + Math.random() * 0.04, f1: 2500 + Math.random() * 3000, f2: 1500, q: 1, gain: 0.08 + Math.random() * 0.12, type: "highpass", out: ambBus });
    }, 120);
  } else if (name === "night") {
    loop("pink", [["lowpass", 900]], 0.08);
    ambTimer = setInterval(() => { // 蟲鳴：短促的高頻顫音
      if (Math.random() < 0.5) {
        const f = 4200 + Math.random() * 900, d = Math.random() * 0.3;
        for (let i = 0; i < 4; i++) tone({ freq: f, dur: 0.03, gain: 0.012, type: "sine", delay: d + i * 0.05, out: ambBus });
      }
    }, 260);
  }
}
export const ambientName = () => ambName;

export function setMuted(m) {
  muted = m; api.prefs.set("muted", m);
  if (ctx) master.gain.setTargetAtTime(m ? 0 : VOL, ctx.currentTime, 0.05);
}
export const isMuted = () => muted;
// 瀏覽器規定要使用者互動後才能出聲
export function unlockAudio() {
  const c = ac();
  if (c.state === "running") return;
  // 舊版 iOS 要在點擊當下真的播一個聲音才算解鎖：播一個極短的無聲片段
  const src = c.createBufferSource(); src.buffer = c.createBuffer(1, 1, 22050);
  src.connect(c.destination); src.start(0);
}

// iPhone：讓音效走「媒體」聲道，側邊靜音鍵打開時也聽得到（iOS 17 以上支援）
try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}

// 手機的解鎖只認 touchend / click（不認 pointerdown），而且第一次可能失敗，
// 所以每次點擊都檢查，直到音訊真的開始運作為止
const tryUnlock = () => {
  unlockAudio();
  if (ctx && ctx.state === "running") ["touchend", "click", "keydown"].forEach((t) => document.removeEventListener(t, tryUnlock, true));
};
["touchend", "click", "keydown"].forEach((t) => document.addEventListener(t, tryUnlock, true));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !ctx || ctx.state === "running") return;
  ["touchend", "click", "keydown"].forEach((t) => document.addEventListener(t, tryUnlock, true)); // 回到頁面後再點一下就恢復
});
