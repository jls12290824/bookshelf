// 網站設定
// backend：在自己電腦（localhost）用本機伺服器；放到網路上就改用 Google。
//          本機想測 Google 版，網址加上 ?backend=google
const isLocalHost = ["localhost", "127.0.0.1"].includes(location.hostname);
const forced = new URLSearchParams(location.search).get("backend");
export const CONFIG = {
  backend: forced || (isLocalHost ? "local" : "google"),
  libraryBase: "/library/",
  google: {
    clientId: "377610384644-ieqk5sjs6j85cqq6j2mbvluov9eh3g08.apps.googleusercontent.com", // Google Cloud → OAuth 用戶端 ID（xxxx.apps.googleusercontent.com）
    // 訪客用的 API 金鑰：只限 Drive API、只限本網站網址使用，所以放在網頁裡是安全的
    apiKey: "AIzaSyBcXXnyubsyC_z948Uv2e0tMP9cvqnA6Jc",
    gasUrl:"https://script.google.com/macros/s/AKfycbwKS0Q_O9AOhZ_CSlh9Hnq08XGGeZpKt-Sns4CSPXmEfMvntoiClaCle01GLAYyqi8uPA/exec",   // Apps Script 網頁應用程式網址（https://script.google.com/macros/s/…/exec）
  },
};

// 分類：順序、圖示、代表色（手繪水彩色）
export const CATEGORIES = [
  { name: "思維・成長", icon: "🌱", color: "#8fa66a", blurb: "心態、習慣與自我成長" },
  { name: "商業・管理", icon: "💼", color: "#7d9bb5", blurb: "創業、領導與團隊" },
  { name: "理財・經濟", icon: "💰", color: "#d4a24c", blurb: "投資、財報與經濟學" },
  { name: "心理・決策", icon: "🧠", color: "#b88aa8", blurb: "偏誤、機率與賽局" },
  { name: "行銷・品牌", icon: "📣", color: "#d9825b", blurb: "故事行銷、品牌與銷售" },
  { name: "溝通・談判", icon: "💬", color: "#6fa7a0", blurb: "說話、談判與讀心" },
  { name: "親子・學習", icon: "👨‍👩‍👧", color: "#e3a2a0", blurb: "教養與學習方法" },
  { name: "歷史・人文", icon: "🏛️", color: "#a98b6d", blurb: "歷史、文化與科普" },
  { name: "生活・人生", icon: "☕", color: "#c49a6c", blurb: "生活、感情與健康" },
  { name: "AI・未來", icon: "🤖", color: "#8590c4", blurb: "AI 工具與未來趨勢" },
  { name: "小說", icon: "⚔️", color: "#b5655a", blurb: "武俠、奇幻、科幻懸疑與愛情" },
  { name: "雜誌・刊物", icon: "📰", color: "#6f8f9a", blurb: "商業雜誌與期刊" },
];
export const catOf = (name) => CATEGORIES.find((c) => c.name === name) || { name, icon: "📚", color: "#a98b6d" };
