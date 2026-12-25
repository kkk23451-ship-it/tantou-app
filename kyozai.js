"use strict";
// 教材の閲覧ページ（財計 zaikei・財理コンサマ consama・企業法コンサマ consama_kigyo）
// 教材の HTML は非公開リポジトリ（account_general）にあり、短答アプリと同じトークンで読む。
// このファイルに教材の文章は入れない。読んだ HTML と図は端末に保存し、通信なしでも開けるようにする。
// URL の形：
//   財計（従来互換・ルート省略）: kyozai.html#text/c25/rei12（zaikei/text/c25.html#rei12）
//   コンサマ: kyozai.html#consama/c29/s3-2, kyozai.html#consama_kigyo/c03-05

const REPO = "kkk23451-ship-it/account_general";
const API_BASE = `https://api.github.com/repos/${REPO}/contents`;
const DEV = ["localhost", "127.0.0.1"].includes(location.hostname);
const DEV_BASE = "dev/";                   // 手元で試すときの置き場所（公開しない）
const CACHE = "kyozai-data";               // 端末の保存先（アプリの枠の入れ物とは別）
const ROOTS = { zaikei: "zaikei", consama: "consama", consama_kigyo: "consama_kigyo" };
const CONSAMA_ROOTS = new Set(["consama", "consama_kigyo"]);
const isConsamaRoot = (root) => CONSAMA_ROOTS.has(root);
const NAME = /^[A-Za-z0-9_-]+$/;
const ASSET_EXT = /\.(html|png|jpg|jpeg|svg)$/i;
const NOTION_BASE = "https://www.notion.so/";

const $ = (s) => document.querySelector(s);
const token = () => { try { return JSON.parse(localStorage.getItem("tt.token") || '""'); } catch { return ""; } };
const shas = {
  get() { try { return JSON.parse(localStorage.getItem("kz.shas") || "{}"); } catch { return {}; } },
  set(v) { try { localStorage.setItem("kz.shas", JSON.stringify(v)); } catch {} },
};
const starsStore = {
  get() {
    try {
      const v = JSON.parse(localStorage.getItem("kz.stars") || "{}");
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  },
  set(v) { try { localStorage.setItem("kz.stars", JSON.stringify(v)); } catch {} },
};

let curRoute = null;     // { root, relPath, anchor }
let imgURLs = [];
let target = "";         // 飛んだ先。図が後から読み込まれて位置がずれたら、読み手が動かすまで合わせ直す
let notionLinks = null;  // 財計用 notion_links.json
let notionRefreshed = false;
let csNoteLinks = {};    // root → { key: url }
let csMode = "red";      // "off" | "red" | "all"
let csStarOnly = false;
let csQuestionsCache = null; // 財理コンサマ × バッジ用の questions 配列
let csQuestionsPromise = null;
let toastTimer = null;
let hitTimer = null;
let px = 0, py = 0, pActive = false;

["touchstart", "wheel", "keydown"].forEach((ev) => window.addEventListener(ev, () => { target = ""; }, { passive: true }));

function toast(t, ms = 1800) {
  const el = $("#ktoast");
  el.textContent = t;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), ms);
}
function msg(t) { $("#kmsg").textContent = t || ""; $("#kmsg").style.display = t ? "block" : "none"; }

// ---------- パス・キャッシュ名前空間 ----------
const netPathOf = (root, relPath) => `${root}/${relPath}`;
// 既存財計のキャッシュ／shasキーは relPath のままにしてオフライン互換を100%保全する
const cacheKeyOf = (root, relPath) => (root === "zaikei" ? relPath : `${root}/${relPath}`);
const routeKeyOf = (r) => (r ? `${r.root}/${r.relPath}` : "");

// ---------- 取ってくる ----------
async function fromCache(key) {
  try { const r = await (await caches.open(CACHE)).match(key); return r || null; } catch { return null; }
}
async function toCache(key, resp) {
  try { await (await caches.open(CACHE)).put(key, resp); } catch {}
}
async function fetchNet(root, relPath) {
  const np = netPathOf(root, relPath);
  if (DEV) {
    const r = await fetch(DEV_BASE + np, { cache: "no-store" });
    if (!r.ok) throw new Error(`${r.status}`);
    return r;
  }
  const t = token();
  if (!t) throw new Error("トークンがありません");
  const r = await fetch(`${API_BASE}/${np}`, {
    cache: "no-store",
    headers: { Authorization: `Bearer ${t}`, Accept: "application/vnd.github.raw+json" },
  });
  if (!r.ok) throw new Error(`${r.status}`);
  return r;
}
async function getText(root, relPath, contentType = "text/html; charset=utf-8") {
  const ck = cacheKeyOf(root, relPath);
  const hit = await fromCache(ck);
  if (hit) return hit.text();
  const r = await fetchNet(root, relPath);
  const text = await r.text();
  await toCache(ck, new Response(text, { headers: { "Content-Type": contentType } }));
  return text;
}
async function getBlob(root, relPath) {
  const ck = cacheKeyOf(root, relPath);
  const hit = await fromCache(ck);
  if (hit) return hit.blob();
  const r = await fetchNet(root, relPath);
  const blob = await r.blob();
  await toCache(ck, new Response(blob, { headers: { "Content-Type": blob.type || "image/png" } }));
  return blob;
}

// フォルダー一覧の sha と比べて更新されていたら取り直す
// 戻り値：{ htmlChanged: boolean, noteChanged: boolean }
async function refreshIfChanged(root, relPath, extraFile = null) {
  const result = { htmlChanged: false, noteChanged: false };
  if (DEV || !navigator.onLine || !token()) return result;
  const dir = relPath.includes("/") ? relPath.slice(0, relPath.lastIndexOf("/")) : "";
  const name = relPath.slice(relPath.lastIndexOf("/") + 1);
  try {
    const r = await fetch(`${API_BASE}/${root}${dir ? "/" + dir : ""}`, {
      cache: "no-store",
      headers: { Authorization: `Bearer ${token()}`, Accept: "application/vnd.github+json" },
    });
    if (!r.ok) return result;
    const list = await r.json();
    if (!Array.isArray(list)) return result;
    const s = shas.get();
    let sDirty = false;

    const syncOne = async (fName, relTarget, cType) => {
      const f = list.find((x) => x && x.name === fName);
      if (!f || !f.sha) return false;
      const ck = cacheKeyOf(root, relTarget);
      if (s[ck] === f.sha) return false;
      const known = s[ck] !== undefined;
      const resp = await fetchNet(root, relTarget);
      const text = await resp.text();
      await toCache(ck, new Response(text, { headers: { "Content-Type": cType } }));
      s[ck] = f.sha;
      sDirty = true;
      return known;
    };

    result.htmlChanged = await syncOne(name, relPath, "text/html; charset=utf-8");
    if (extraFile && !dir) {
      result.noteChanged = await syncOne(extraFile, extraFile, "application/json; charset=utf-8");
    }
    if (sDirty) shas.set(s);
    return result;
  } catch { return result; }
}

// ---------- ルート解析・リンク検証 ----------
function parseHash() {
  const home = { root: "zaikei", relPath: "index.html", anchor: "" };
  let h = "";
  try { h = decodeURIComponent(location.hash.replace(/^#/, "")); } catch { return home; }
  if (!h) return home;
  const parts = h.split("/");
  if (CONSAMA_ROOTS.has(parts[0])) {
    const root = parts[0];
    const csHome = { root, relPath: "index.html", anchor: "" };
    if (parts.length === 1) return csHome;
    if (parts.length === 2) {
      return NAME.test(parts[1]) ? { root, relPath: `${parts[1]}.html`, anchor: "" } : csHome;
    }
    if (parts.length === 3 && NAME.test(parts[1]) && NAME.test(parts[2])) {
      return { root, relPath: `${parts[1]}.html`, anchor: parts[2] };
    }
    return csHome;
  }
  // 財計（従来互換・ルート省略）
  if (parts.length >= 2) {
    if (!NAME.test(parts[0]) || !NAME.test(parts[1]) || parts.length > 3) return home;
    const anchor = parts.length === 3 ? parts[2] : "";
    if (anchor && !NAME.test(anchor)) return home;
    return { root: "zaikei", relPath: `${parts[0]}/${parts[1]}.html`, anchor };
  }
  if (!NAME.test(parts[0])) return home;
  return { root: "zaikei", relPath: `${parts[0]}.html`, anchor: "" };
}

function routeOf(route) {
  const f = route.relPath.replace(/\.html$/, "");
  if (route.root === "zaikei") {
    return f === "index" ? "" : (route.anchor ? `${f}/${route.anchor}` : f);
  }
  if (f === "index") return route.root;
  return route.anchor ? `${route.root}/${f}/${route.anchor}` : `${route.root}/${f}`;
}
function linkTo(route, anchor = "") {
  return `${location.origin}${location.pathname}#${routeOf({ root: route.root, relPath: route.relPath, anchor })}`;
}

function resolve(href, baseRoute) {
  if (!href || href.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  if (href.startsWith("#")) {
    const a = href.slice(1);
    if (a && !NAME.test(a)) return null;
    return { root: baseRoute.root, relPath: baseRoute.relPath, anchor: a };
  }
  let u;
  try { u = new URL(href, `https://x/${baseRoute.root}/${baseRoute.relPath}`); } catch { return null; }
  if (u.origin !== "https://x") return null;
  const segs = u.pathname.replace(/^\/+/, "").split("/").filter(Boolean);
  if (segs.length < 2) return null;
  const targetRoot = segs[0];
  if (!Object.prototype.hasOwnProperty.call(ROOTS, targetRoot)) return null;
  const relSegs = segs.slice(1);
  // クロスルート遷移は index.html 間の切替リンクのみ許可
  if (targetRoot !== baseRoute.root && !(relSegs.length === 1 && relSegs[0] === "index.html")) return null;
  for (let i = 0; i < relSegs.length; i++) {
    const seg = relSegs[i];
    const check = i === relSegs.length - 1 ? seg.replace(ASSET_EXT, "") : seg;
    if (!NAME.test(check)) return null;
  }
  const anchor = u.hash.replace(/^#/, "");
  if (anchor && !NAME.test(anchor)) return null;
  return { root: targetRoot, relPath: relSegs.join("/"), anchor };
}

// ---------- 動的UI初期化（kyozai.html 静的DOM非依存） ----------
let kbackEl = null;
let csbarEl = null;
function ensureChrome() {
  if (!kbackEl) {
    kbackEl = document.createElement("button");
    kbackEl.id = "kback";
    kbackEl.className = "kbtn";
    kbackEl.type = "button";
    kbackEl.textContent = "← 短答";
    kbackEl.title = "短答アプリに戻る";
    kbackEl.onclick = () => { location.href = "./"; };
    const bar = $("#kbar");
    if (bar) bar.prepend(kbackEl);
  }
  if (!csbarEl) {
    csbarEl = document.createElement("div");
    csbarEl.id = "csbar";
    csbarEl.setAttribute("role", "toolbar");
    csbarEl.setAttribute("aria-label", "赤シート操作");

    const seg = document.createElement("div");
    seg.className = "cs-seg";
    [["off", "表示"], ["red", "赤"], ["all", "全"]].forEach(([mode, label]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.mode = mode;
      b.textContent = label;
      b.onclick = () => { csMode = mode; applyCsState(); };
      seg.appendChild(b);
    });

    const toggleAll = document.createElement("button");
    toggleAll.id = "cs-all-toggle";
    toggleAll.className = "cs-act";
    toggleAll.type = "button";
    toggleAll.textContent = "全開";
    toggleAll.onclick = () => toggleAllCurrentMode();

    const starBtn = document.createElement("button");
    starBtn.id = "cs-star-filter";
    starBtn.className = "cs-act";
    starBtn.type = "button";
    starBtn.textContent = "★のみ (0/0)";
    starBtn.onclick = () => { csStarOnly = !csStarOnly; applyCsState(); };

    csbarEl.append(seg, toggleAll, starBtn);
    document.body.appendChild(csbarEl);
  }
}

let zaikeiStyleEl = null;
let zaikeiStyleLoaded = false;
async function ensureStyle(root) {
  const isCs = isConsamaRoot(root);
  document.body.classList.toggle("is-consama", isCs);
  if (isCs) {
    if (zaikeiStyleEl) zaikeiStyleEl.disabled = true;
    return;
  }
  if (!zaikeiStyleLoaded) {
    try {
      const css = await getText("zaikei", "style.css", "text/css; charset=utf-8");
      zaikeiStyleEl = document.createElement("style");
      zaikeiStyleEl.id = "kstyle";
      zaikeiStyleEl.textContent = css;
      document.head.prepend(zaikeiStyleEl);
      zaikeiStyleLoaded = true;
    } catch {}
  }
  if (zaikeiStyleEl) zaikeiStyleEl.disabled = false;
}

// ---------- 表示メイン ----------
async function show() {
  ensureChrome();
  const route = parseHash();
  const isCs = isConsamaRoot(route.root);
  const isCsChapter = isCs && route.relPath !== "index.html";

  // 短答アプリからの逆引き着地時：即座に読める状態へ強制解除
  let fromQuizJump = false;
  if (isCsChapter) {
    try {
      if (sessionStorage.getItem("tt.csJump") === "1") {
        sessionStorage.removeItem("tt.csJump");
        csMode = "off";
        csStarOnly = false;
        fromQuizJump = true;
      }
    } catch {}
  }

  msg("");
  await ensureStyle(route.root);

  if (routeKeyOf(route) !== routeKeyOf(curRoute)) {
    $("#kmain").innerHTML = '<p class="kmute">読み込み中…</p>';
    let text;
    try { text = await getText(route.root, route.relPath); }
    catch (e) {
      curRoute = null;
      $("#kmain").innerHTML = "";
      if (csbarEl) csbarEl.classList.remove("on");
      if (token() || DEV) { msg(`読み込めませんでした（${e.message}）。通信の状態を確かめてください。`); return; }
      askToken();
      return;
    }
    curRoute = route;
    render(text, route);
    if (isCsChapter) {
      loadConsamaNoteLinks(route);
      if (route.root === "consama") applyConsamaXBadges(route);
      refreshIfChanged(route.root, route.relPath, "note_links.json").then(async ({ htmlChanged, noteChanged }) => {
        if (routeKeyOf(curRoute) !== routeKeyOf(route)) return;
        if (htmlChanged) {
          const prevY = window.scrollY;
          const t = await getText(route.root, route.relPath);
          if (routeKeyOf(curRoute) !== routeKeyOf(route)) return;
          render(t, route);
          injectConsamaNoteLinks($("#kmain"), route);
          if (route.root === "consama") applyConsamaXBadges(route);
          if (target) jump(parseHash().anchor, false, false, true);
          else window.scrollTo(0, prevY);
          toast("新しい版にしました");
        } else if (noteChanged) {
          try {
            csNoteLinks[route.root] = JSON.parse(await getText(route.root, "note_links.json", "application/json; charset=utf-8"));
            injectConsamaNoteLinks($("#kmain"), route);
          } catch {}
        }
      });
    } else if (route.root === "zaikei") {
      loadNotionLinks(route);
      refreshIfChanged(route.root, route.relPath).then(async ({ htmlChanged }) => {
        if (htmlChanged && routeKeyOf(curRoute) === routeKeyOf(route)) {
          const t = await getText(route.root, route.relPath);
          if (routeKeyOf(curRoute) !== routeKeyOf(route)) return;
          render(t, route);
          jump(parseHash().anchor, false);
          toast("新しい版にしました");
        }
      });
    }
  } else if (fromQuizJump && isCsChapter) {
    applyCsState();
  }

  jump(route.anchor, true, false, isCsChapter);
  setTimeout(() => { if (target) jump(target, false, true, false); }, 300);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (target) jump(target, false, true, false); });
}

function askToken() {
  $("#ktitle").textContent = "教材";
  $("#kmain").innerHTML = `<div class="ktok"><p>この画面では、まだトークンが入っていません。短答アプリで使っている GitHub のトークン（account_general だけに絞ったもの）を貼り付けてください。この端末のこのアプリの中だけに保存されます。</p>
    <input id="ktok" type="password" autocomplete="off" placeholder="github_pat_…">
    <button id="ktoksave" class="kbtn" type="button">保存して開く</button></div>`;
  $("#ktoksave").onclick = () => {
    const v = $("#ktok").value.trim();
    if (!v) return;
    try { localStorage.setItem("tt.token", JSON.stringify(v)); } catch {}
    curRoute = null; show();
  };
}

function render(text, route) {
  imgURLs.forEach((u) => URL.revokeObjectURL(u)); imgURLs = [];
  const doc = new DOMParser().parseFromString(text, "text/html");
  const main = doc.querySelector("main") || doc.body;
  const title = (doc.querySelector("h1") || {}).textContent || doc.title || "教材";
  $("#ktitle").textContent = title;
  document.title = title;
  const box = $("#kmain");
  box.innerHTML = main.innerHTML;

  const isZaikei = route.root === "zaikei";
  const isCs = isConsamaRoot(route.root);
  const isCsChapter = isCs && route.relPath !== "index.html";

  // 目次は上のボタンで開く
  const nav = box.querySelector("nav.toc");
  $("#ktoc").style.visibility = nav ? "visible" : "hidden";
  if (nav) nav.classList.add("hidden");

  // 図は保存したものか、取ってきたものを見せる
  const io = "IntersectionObserver" in window ? new IntersectionObserver((ents) => {
    ents.forEach((en) => { if (en.isIntersecting) { io.unobserve(en.target); loadImg(en.target, route); } });
  }, { rootMargin: "600px" }) : null;
  box.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src");
    img.removeAttribute("src");
    img.dataset.src = src;
    if (io) io.observe(img); else loadImg(img, route);
  });

  if (isCsChapter) {
    renderConsamaChapter(box, route);
    if (csbarEl) csbarEl.classList.add("on");
    applyCsState();
    return;
  }

  // コンサマ目次ページ or 財計
  if (csbarEl) csbarEl.classList.remove("on");
  box.removeAttribute("data-cs-mode");
  box.removeAttribute("data-cs-stars");
  if (!isZaikei) return;

  // ---------- 以下、既存財計の描画処理（100%非破壊維持） ----------
  const isMondai = route.relPath.startsWith("contre/") || route.relPath.startsWith("kobetsu/");
  box.querySelectorAll("h2[id], h3[id], section.rei[id] > h4, .pg[id]").forEach((el) => {
    const id = el.id || el.parentElement.id;
    if (isMondai && /^(mon|kai)[\d-]+$/.test(id)) {
      el.appendChild(button("📋", "問題文と回答をコピー", () => copy(contreText(box, id.slice(3)), "問題文と回答")));
    } else {
      el.appendChild(button("🔗", "リンクをコピー", () => copy(linkTo(route, id), "リンク")));
    }
  });
  box.querySelectorAll("p.jump").forEach((el) => el.remove());
  if (route.relPath.startsWith("text/")) {
    box.querySelectorAll("section.rei[id]").forEach((sec) => {
      const mon = sec.querySelector(":scope > .mon");
      const kaito = sec.querySelector(":scope > p.kaito");
      const t = sec.querySelector(":scope > h4");
      if (!mon || !kaito || !t) return;
      kaito.id = `${sec.id}-kai`;
      t.appendChild(button("📋", "問題文と回答をコピー", () => copy(reiText(sec), "問題文と回答")));
    });
  }
  if (route.relPath.startsWith("contre/")) maskContreJournals(box);
  if (notionLinks) injectNotionLinks(box, route.relPath);
}

// ---------- コンサマ章描画（赤シート・★弱点・図ズーム・見出しボタン） ----------
const starKeyOf = (route, itemId) => `${route.root}/${route.relPath.replace(/\.html$/, "")}#${itemId}`;

function renderConsamaChapter(box, route) {
  // 1. 節見出し（h2）へ 🔗 コピーボタン（ノートボタンは injectConsamaNoteLinks で差し込む）
  box.querySelectorAll("section.cs-sec[id] > h2").forEach((h2) => {
    const secId = h2.closest("section.cs-sec").id;
    const tools = document.createElement("span");
    tools.className = "cs-head-tools gen";
    tools.appendChild(button("🔗", "リンクをコピー", () => copy(linkTo(route, secId), "リンク")));
    h2.appendChild(tools);
  });

  // 2. 論点（.cs-item[id]、補完枠 aside.cs-gap.cs-item 含む）へ ☆/★ ボタン
  const stars = starsStore.get();
  box.querySelectorAll(".cs-item[id]").forEach((item) => {
    const sk = starKeyOf(route, item.id);
    let head = item.querySelector(":scope > .item-head");
    if (!head) {
      head = document.createElement("div");
      head.className = "item-head gen";
      const sp = document.createElement("span");
      sp.className = "item-head-text";
      head.appendChild(sp);
      item.prepend(head);
    }
    const tools = document.createElement("span");
    tools.className = "cs-head-tools gen";
    const sb = document.createElement("button");
    sb.type = "button";
    sb.className = "cs-star gen";
    sb.dataset.sk = sk;
    const on = !!stars[sk];
    sb.textContent = on ? "★" : "☆";
    sb.setAttribute("aria-pressed", on ? "true" : "false");
    sb.title = on ? "★を外す" : "弱点に★を付ける";
    sb.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const cur = starsStore.get();
      const next = !cur[sk];
      if (next) cur[sk] = 1; else delete cur[sk];
      starsStore.set(cur);
      sb.textContent = next ? "★" : "☆";
      sb.setAttribute("aria-pressed", next ? "true" : "false");
      sb.title = next ? "★を外す" : "弱点に★を付ける";
      applyCsState();
    };
    tools.appendChild(sb);
    head.appendChild(tools);

    // 全隠しモード用ブロック付与（見出し・th は除外）
    item.querySelectorAll("p, li, .kakomi, tbody tr, figure.zh").forEach((el) => {
      if (el.closest(".item-head") || el.closest(".cs-gap-basis")) return;
      if (el.tagName === "P" && el.closest(".kakomi, li, td, th, figure.zh")) return;
      if (el.tagName === "LI" && el.closest("figure.zh")) return;
      el.classList.add("cs-all-blk");
    });
  });

  // 3. 図HTML（figure.zh > .wide）へ原寸/縮小トグルボタン
  box.querySelectorAll("figure.zh").forEach((fig) => {
    if (!fig.querySelector(".wide")) return;
    const bar = document.createElement("div");
    bar.className = "zh-bar gen";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "zh-zoom-btn";
    btn.textContent = "原寸で拡大";
    btn.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const free = fig.classList.toggle("zoom-free");
      btn.textContent = free ? "画面幅に縮小" : "原寸で拡大";
    };
    bar.appendChild(btn);
    fig.before(bar);
  });

  // 4. 既知の note_links があれば即反映
  if (csNoteLinks[route.root]) injectConsamaNoteLinks(box, route);
}

function applyCsState() {
  const box = $("#kmain");
  if (!box || !curRoute || !isConsamaRoot(curRoute.root) || curRoute.relPath === "index.html") return;
  box.dataset.csMode = csMode;
  box.dataset.csStars = csStarOnly ? "1" : "0";

  // 下部バーボタン状態更新
  if (csbarEl) {
    csbarEl.querySelectorAll(".cs-seg button").forEach((b) => {
      b.classList.toggle("on", b.dataset.mode === csMode);
    });
    const allBtn = $("#cs-all-toggle");
    if (allBtn) {
      allBtn.disabled = csMode === "off";
      allBtn.style.opacity = csMode === "off" ? ".4" : "1";
      const targets = getModeTargets(box);
      const anyClosed = targets.some((el) => !el.classList.contains("is-open"));
      allBtn.textContent = anyClosed ? "全開" : "全閉";
    }
  }

  // ★のみフィルタと件数更新
  const stars = starsStore.get();
  const items = [...box.querySelectorAll(".cs-item[id]")];
  let starredCnt = 0;
  items.forEach((item) => {
    const on = !!stars[starKeyOf(curRoute, item.id)];
    if (on) starredCnt++;
    item.classList.toggle("cs-hidden", csStarOnly && !on);
  });
  box.querySelectorAll("section.cs-sec[id]").forEach((sec) => {
    if (!csStarOnly) { sec.classList.remove("cs-hidden"); return; }
    const hasVisible = sec.querySelector(".cs-item[id]:not(.cs-hidden)");
    sec.classList.toggle("cs-hidden", !hasVisible);
  });
  const starBtn = $("#cs-star-filter");
  if (starBtn) {
    starBtn.textContent = `★のみ (${starredCnt}/${items.length})`;
    starBtn.classList.toggle("on", csStarOnly);
  }
  // ★0件案内バナー
  box.querySelectorAll(".cs-empty-star").forEach((el) => el.remove());
  if (csStarOnly && starredCnt === 0) {
    const banner = document.createElement("div");
    banner.className = "cs-empty-star gen";
    const span = document.createElement("span");
    span.textContent = "この章に★はありません";
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.textContent = "すべて表示に戻す";
    resetBtn.onclick = () => { csStarOnly = false; applyCsState(); };
    banner.append(span, resetBtn);
    box.prepend(banner);
  }
}

function getModeTargets(box) {
  if (csMode === "red") {
    return [...box.querySelectorAll(".mask, td.mask-cell")].filter((el) => {
      if (el.classList.contains("mask") && el.closest("td.mask-cell")) return false;
      return true;
    });
  }
  if (csMode === "all") return [...box.querySelectorAll(".cs-all-blk")];
  return [];
}

function toggleAllCurrentMode() {
  const box = $("#kmain");
  if (!box || csMode === "off") return;
  const targets = getModeTargets(box);
  const openAll = targets.some((el) => !el.classList.contains("is-open"));
  targets.forEach((el) => el.classList.toggle("is-open", openAll));
  applyCsState();
}

// ---------- コンサマ2段目リンク（note_links.json・#kmain 非再描画差し替え） ----------
function safeNotionUrl(raw) {
  if (typeof raw !== "string") return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const h = u.hostname.toLowerCase();
  if (h === "app.notion.com" || h === "www.notion.so" || h === "notion.so" || h.endsWith(".notion.site")) {
    return u.href;
  }
  return null;
}

function injectConsamaNoteLinks(box, route) {
  box.querySelectorAll("a.klink-note").forEach((el) => el.remove());
  const map = csNoteLinks[route.root];
  if (!map || typeof map !== "object") return;
  const stem = route.relPath.replace(/\.html$/, "");

  const secs = [...box.querySelectorAll("section.cs-sec[id] > h2")];
  if (secs.length) {
    secs.forEach((h2) => {
      const secId = h2.closest("section.cs-sec").id;
      const url = safeNotionUrl(map[`${stem}/${secId}`] || map[stem]);
      if (!url) return;
      const tools = h2.querySelector(".cs-head-tools") || h2;
      const a = document.createElement("a");
      a.className = "gen klink-note";
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = "📝 ノート";
      a.onclick = (ev) => ev.stopPropagation();
      tools.prepend(a);
    });
  } else {
    const url = safeNotionUrl(map[stem]);
    const h1 = box.querySelector("h1");
    if (url && h1) {
      const a = document.createElement("a");
      a.className = "gen klink-note";
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = "📝 ノート";
      a.style.marginLeft = "8px";
      a.onclick = (ev) => ev.stopPropagation();
      h1.appendChild(a);
    }
  }
}

async function loadConsamaNoteLinks(route) {
  try {
    const text = await getText(route.root, "note_links.json", "application/json; charset=utf-8");
    const parsed = JSON.parse(text);
    csNoteLinks[route.root] = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    csNoteLinks[route.root] = {};
  }
  if (routeKeyOf(curRoute) === routeKeyOf(route)) {
    injectConsamaNoteLinks($("#kmain"), route);
  }
}

// ---------- コンサマ × 回数バッジ（route.root === "consama" のみに厳格限定） ----------
async function loadQuestionsForX() {
  if (csQuestionsCache) return csQuestionsCache;
  if (csQuestionsPromise) return csQuestionsPromise;
  csQuestionsPromise = (async () => {
    let text = null;
    if (DEV) {
      try {
        const r = await fetch("dev/questions.json", { cache: "no-store" });
        if (r.ok) text = await r.text();
      } catch {}
      if (!text) {
        try {
          const hit = await (await caches.open("data")).match("questions.json");
          if (hit) text = await hit.text();
        } catch {}
      }
    } else {
      try {
        const hit = await (await caches.open("data")).match("questions.json");
        if (hit) text = await hit.text();
      } catch {}
      if (!text && token() && navigator.onLine) {
        try {
          const r = await fetch(`${API_BASE}/app/questions.json`, {
            cache: "no-store",
            headers: { Authorization: `Bearer ${token()}`, Accept: "application/vnd.github.raw+json" },
          });
          if (r.ok) {
            text = await r.text();
            try { await (await caches.open("data")).put("questions.json", new Response(text)); } catch {}
          }
        } catch {}
      }
    }
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      csQuestionsCache = Array.isArray(parsed.questions) ? parsed.questions : [];
      return csQuestionsCache;
    } catch { return []; }
  })();
  const res = await csQuestionsPromise;
  csQuestionsPromise = null;
  return res;
}

async function applyConsamaXBadges(route) {
  if (route.root !== "consama") return;
  const box = $("#kmain");
  box.querySelectorAll("button.cs-xbadge").forEach((el) => el.remove());
  const questions = await loadQuestionsForX();
  if (routeKeyOf(curRoute) !== routeKeyOf(route) || !questions.length) return;

  let logs = {};
  try { logs = JSON.parse(localStorage.getItem("tt.logs") || "{}") || {}; } catch {}
  const wrongByQ = new Map();
  for (const arr of Object.values(logs)) {
    if (!Array.isArray(arr)) continue;
    for (const x of arr) {
      if (x && x.m === undefined && !x.r && x.i) {
        wrongByQ.set(x.i, (wrongByQ.get(x.i) || 0) + 1);
      }
    }
  }

  const stem = route.relPath.replace(/\.html$/, "");
  const agg = new Map(); // anchor -> { totalW, items: [{ id, w }] }
  for (const q of questions) {
    if (!q.cs || !q.cs.startsWith(stem + "/")) continue;
    const w = (q.init && q.init.w ? Number(q.init.w) : 0) + (wrongByQ.get(q.id) || 0);
    if (w <= 0) continue;
    const anchor = q.cs.slice(stem.length + 1);
    if (!agg.has(anchor)) agg.set(anchor, { totalW: 0, items: [] });
    const entry = agg.get(anchor);
    entry.totalW += w;
    entry.items.push({ id: q.id, w });
  }

  for (const [anchor, entry] of agg.entries()) {
    const targetEl = document.getElementById(anchor);
    if (!targetEl || !box.contains(targetEl)) continue;
    const host = targetEl.querySelector(":scope > .item-head > .cs-head-tools")
      || targetEl.querySelector(":scope > h2 > .cs-head-tools")
      || targetEl.querySelector(":scope > .item-head")
      || targetEl;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "gen cs-xbadge";
    b.textContent = `×${entry.totalW}`;
    b.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const detail = entry.items.map((x) => `${x.id}:×${x.w}`).join(" / ");
      toast(`誤答内訳：${detail}`, 2800);
    };
    host.prepend(b);
  }
}

// ---------- 既存財計用（コントレ仕訳隠し・Notionリンク・コピー） ----------
function maskContreJournals(box) {
  box.querySelectorAll("h2[id]").forEach((h) => {
    if (!/^mon[\d-]+$/.test(h.id)) return;
    const tables = [];
    for (let el = h.nextElementSibling; el; el = el.nextElementSibling) {
      if (el.tagName === "H2" || el.tagName === "H1") break;
      if (el.tagName === "TABLE" && el.classList.contains("sw")) tables.push(el);
      else if (el.querySelectorAll) el.querySelectorAll("table.sw").forEach((t) => tables.push(t));
    }
    if (!tables.length) return;
    const bar = document.createElement("p");
    bar.className = "sw-bar gen";
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "sw-all-btn";
    bar.appendChild(allBtn);
    const items = tables.map((tbl) => {
      tbl.classList.add("sw-hidden");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sw-mask gen";
      btn.setAttribute("aria-expanded", "false");
      btn.textContent = "仕訳を隠しています（タップで表示）";
      tbl.before(btn);
      const setOpen = (open) => {
        tbl.classList.toggle("sw-hidden", !open);
        btn.classList.toggle("is-open", open);
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        btn.textContent = open ? "仕訳を隠す" : "仕訳を隠しています（タップで表示）";
      };
      btn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        setOpen(tbl.classList.contains("sw-hidden"));
        syncAllBtn();
      };
      return { tbl, setOpen };
    });
    const syncAllBtn = () => {
      const hasHidden = items.some((x) => x.tbl.classList.contains("sw-hidden"));
      allBtn.textContent = hasHidden ? "仕訳をすべて表示" : "仕訳をすべて隠す";
    };
    allBtn.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const openAll = items.some((x) => x.tbl.classList.contains("sw-hidden"));
      items.forEach((x) => x.setOpen(openAll));
      syncAllBtn();
    };
    syncAllBtn();
    h.after(bar);
  });
}

function injectNotionLinks(box, file) {
  box.querySelectorAll(".notion-bar, .klink-notion").forEach((el) => el.remove());
  if (!notionLinks) return;
  const stem = file.replace(/\.html$/, "");
  const makeNotionBar = (key) => {
    const v = notionLinks[key];
    if (!v) return null;
    const ids = (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string" && /^[0-9a-f]{32}$/i.test(x));
    if (!ids.length) return null;
    const p = document.createElement("p");
    p.className = "notion-bar gen";
    ids.forEach((id, i) => {
      const a = document.createElement("a");
      a.className = "notion-btn";
      a.href = `${NOTION_BASE}${id}`;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.title = "Notionの問題ページを開く";
      a.textContent = ids.length === 1 ? "Notionを開く ↗" : `Notionを開く ${i + 1} ↗`;
      a.onclick = (ev) => { ev.stopPropagation(); };
      p.appendChild(a);
    });
    return p;
  };
  if (file.startsWith("text/")) {
    box.querySelectorAll("section.rei[id]").forEach((sec) => {
      const key = `${stem}/${sec.id}`;
      const mon = sec.querySelector(":scope > .mon");
      const kaito = sec.querySelector(":scope > p.kaito");
      if (mon || kaito) {
        if (mon) { const b = makeNotionBar(key); if (b) mon.before(b); }
        if (kaito) { const b = makeNotionBar(key); if (b) kaito.after(b); }
      } else {
        const h = sec.querySelector(":scope > h4");
        if (h) { const b = makeNotionBar(key); if (b) h.after(b); }
      }
    });
  } else if (file.startsWith("contre/") || file.startsWith("kobetsu/")) {
    box.querySelectorAll("h2[id]").forEach((h) => {
      const m = /^(mon|kai)([\d-]+)$/.exec(h.id);
      if (!m) return;
      const b = makeNotionBar(`${stem}/mon${m[2]}`);
      if (b) h.after(b);
    });
  }
}

async function loadNotionLinks(route) {
  try {
    if (!notionLinks) {
      notionLinks = JSON.parse(await getText("zaikei", "notion_links.json", "application/json; charset=utf-8"));
    }
    if (routeKeyOf(curRoute) === routeKeyOf(route)) injectNotionLinks($("#kmain"), route.relPath);
  } catch {}
  if (!notionRefreshed) {
    notionRefreshed = true;
    refreshIfChanged("zaikei", "notion_links.json").then(async ({ htmlChanged }) => {
      if (!htmlChanged) return;
      try {
        notionLinks = JSON.parse(await getText("zaikei", "notion_links.json", "application/json; charset=utf-8"));
        if (curRoute && curRoute.root === "zaikei") injectNotionLinks($("#kmain"), curRoute.relPath);
      } catch {}
    }).catch(() => {});
  }
}

function button(label, title, onclick) {
  const b = document.createElement("button");
  b.className = "klink"; b.type = "button"; b.textContent = label; b.title = title;
  b.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); onclick(); };
  return b;
}

function reiText(sec) {
  const parts = [];
  let prevBox = false;
  const push = (txt, isBox, isHead) => {
    if (!txt) return;
    parts.push((parts.length === 0 ? "" : (isBox || isHead || prevBox ? "\n\n" : "\n")) + txt);
    prevBox = isBox;
  };
  const walk = (el) => {
    if (el.classList.contains("gen") || el.classList.contains("klink") || el.classList.contains("cs-gap") || el.tagName === "STYLE") return;
    if (el.classList.contains("kaito")) { push("---", false, true); push(inlineText(el).trim(), false, false); return; }
    if (el.tagName === "TABLE") { push(tableText(el), true, false); return; }
    if (el.tagName === "FIGURE" && !el.classList.contains("zh")) {
      const cap = el.querySelector("figcaption");
      push(cap ? inlineText(cap).trim() : "", true, false);
      return;
    }
    if (/^(DIV|FIGURE|SECTION)$/.test(el.tagName) && el.querySelector("table, p, div")) {
      Array.from(el.children).forEach(walk);
      return;
    }
    push(inlineText(el).trim(), false, /^H[1-4]$/.test(el.tagName));
  };
  Array.from(sec.children).forEach(walk);
  return parts.join("");
}

async function loadImg(img, route) {
  const r = resolve(img.dataset.src, route);
  if (!r) return;
  try {
    const blob = await getBlob(r.root, r.relPath);
    const u = URL.createObjectURL(blob); imgURLs.push(u);
    img.onload = () => { if (target) jump(target, false, true, false); };
    img.src = u;
  } catch { img.alt = "図（通信できないため表示できません）"; }
}

function jump(anchor, smooth, again, highlight) {
  if (!again) target = anchor;
  if (!anchor) { window.scrollTo(0, 0); return; }
  let el = document.getElementById(anchor);
  if (el && curRoute && isConsamaRoot(curRoute.root) && csStarOnly && el.closest(".cs-hidden")) {
    csStarOnly = false;
    applyCsState();
    toast("★のみを解除しました");
  }
  if (el) {
    el.scrollIntoView({ block: "start", behavior: smooth ? "auto" : "auto" });
    if (highlight && curRoute && isConsamaRoot(curRoute.root)) {
      $("#kmain").querySelectorAll(".cs-hit").forEach((x) => x.classList.remove("cs-hit"));
      void el.offsetWidth;
      el.classList.add("cs-hit");
      clearTimeout(hitTimer);
      hitTimer = setTimeout(() => el.classList.remove("cs-hit"), 2600);
    }
  }
}

function inlineText(node) {
  if (node.nodeType === 3) return node.nodeValue.replace(/[ \t\r\n]+/g, " ");
  if (node.nodeType !== 1) return "";
  if (node.classList.contains("gen") || node.classList.contains("klink") || node.classList.contains("cs-gap")) return "";
  const tag = node.tagName;
  if (tag === "STYLE" || tag === "SCRIPT" || tag === "IMG") return "";
  if (tag === "BR") return "\n";
  if (node.classList.contains("fr") && node.children.length >= 2) {
    return `(${inlineText(node.children[0]).trim()})／(${inlineText(node.children[1]).trim()})`;
  }
  let out = "";
  for (const ch of node.childNodes) out += inlineText(ch);
  return out;
}

function tlText(tl) {
  const lines = ["[タイム・テーブル]"];
  const joinRow = (el, sep) => Array.from(el.children)
    .map((c) => inlineText(c).replace(/\n+/g, "").trim()).filter(Boolean).join(sep);
  const addRow = (row) => {
    const boxes = row.querySelector(".tl-boxes");
    if (boxes) {
      const name = boxes.querySelector(".tl-name, .tl-sub");
      const parts = Array.from(boxes.querySelectorAll(".tl-box")).map((b) => inlineText(b).trim()).filter(Boolean);
      const tot = boxes.querySelector(".tl-total");
      const head = name ? inlineText(name).trim() + ": " : "";
      const body = parts.join(" | ") + (tot ? ` (計 ${inlineText(tot).trim()})` : "");
      if (head || body) lines.push(head + body);
    }
    const f = row.querySelector(".tl-formula");
    if (f) {
      for (const d of f.children) {
        const s = inlineText(d).trim();
        if (s) lines.push(s);
      }
    }
  };
  for (const ch of tl.children) {
    if (ch.classList.contains("tl-line")) continue;
    if (ch.classList.contains("tl-marks")) { const s = joinRow(ch, " / "); if (s) lines.push(s); }
    else if (ch.classList.contains("tl-dates") || ch.classList.contains("tl-months") || ch.classList.contains("tl-noteline")) {
      const s = joinRow(ch, "  "); if (s) lines.push(s);
    } else if (ch.classList.contains("tl-row")) {
      addRow(ch);
    } else if (ch.classList.contains("tl-grp")) {
      const gn = ch.querySelector(".tl-gname");
      if (gn) lines.push(inlineText(gn).trim());
      ch.querySelectorAll(":scope > .tl-row").forEach(addRow);
    }
  }
  return lines.join("\n");
}

function tableText(tbl) {
  const rows = Array.from(tbl.querySelectorAll("tr"));
  if (rows.length === 1) {
    const cells = rows[0].querySelectorAll("td, th");
    if (cells.length === 1 && cells[0].querySelector("p")) {
      return Array.from(cells[0].querySelectorAll("p")).map((p) => inlineText(p).trim()).filter(Boolean).join("\n");
    }
  }
  return rows.map((tr) => Array.from(tr.querySelectorAll("td, th"))
    .map((td) => inlineText(td).replace(/\n+/g, " ").replace(/\s+/g, " ").trim())
    .join(" | ")).filter(Boolean).join("\n");
}

function sectionText(box, id) {
  const head = document.getElementById(id);
  if (!head || !box.contains(head)) return "";
  const parts = [];
  let prevBox = false;
  for (let el = head; el; el = el.nextElementSibling) {
    if (el !== head && (el.tagName === "H2" || el.tagName === "H1")) break;
    if (el.classList.contains("gen") || el.classList.contains("cs-gap") || el.tagName === "STYLE" || el.tagName === "SCRIPT" || el.tagName === "NAV") continue;
    let txt = "";
    if (el.tagName === "TABLE") txt = tableText(el);
    else if (el.classList.contains("tl")) txt = tlText(el);
    else if (el.tagName === "FIGURE") {
      const cap = el.querySelector("figcaption");
      txt = cap ? inlineText(cap).trim() : "";
    } else {
      txt = inlineText(el).trim();
    }
    if (!txt) continue;
    const isBox = el.tagName === "H2" || el.tagName === "TABLE" || el.classList.contains("tl");
    const isBreak = isBox || el.tagName === "H3" || el.tagName === "H4";
    parts.push({ txt, gap: parts.length > 0 && (isBreak || prevBox) });
    prevBox = isBox;
  }
  return parts.map((p, i) => (i === 0 ? "" : (p.gap ? "\n\n" : "\n")) + p.txt).join("");
}

function contreText(box, num) {
  return [sectionText(box, `mon${num}`), sectionText(box, `kai${num}`)].filter(Boolean).join("\n\n---\n\n");
}

async function copy(text, label = "リンク") {
  try { await navigator.clipboard.writeText(text); toast(`${label}をコピーしました`); }
  catch {
    const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
    try { ta.setSelectionRange(0, text.length); } catch {}
    try { document.execCommand("copy"); toast(`${label}をコピーしました`); } catch { prompt(label, text); }
    ta.remove();
  }
}

// ---------- コンサマ赤シート開閉（誤爆防止：移動 < 10px かつ選択文字なし） ----------
const kmainEl = $("#kmain");
kmainEl.addEventListener("pointerdown", (ev) => {
  if (!curRoute || !isConsamaRoot(curRoute.root) || curRoute.relPath === "index.html") return;
  px = ev.clientX; py = ev.clientY; pActive = true;
});
kmainEl.addEventListener("pointerup", (ev) => {
  if (!pActive) return;
  pActive = false;
  if (!curRoute || !isConsamaRoot(curRoute.root) || curRoute.relPath === "index.html") return;
  if (csMode === "off") return;
  if (Math.hypot(ev.clientX - px, ev.clientY - py) >= 10) return;
  const sel = window.getSelection ? window.getSelection().toString() : "";
  if (sel) return;
  if (ev.target.closest("a, button, .cs-xbadge, .zh-bar")) return;

  if (csMode === "red") {
    const raw = ev.target.closest(".mask, td.mask-cell");
    if (!raw || !kmainEl.contains(raw)) return;
    // 二重マスク防止：親に td.mask-cell があれば親 td を開閉する
    const cell = raw.closest("td.mask-cell");
    const targetEl = cell && kmainEl.contains(cell) ? cell : raw;
    targetEl.classList.toggle("is-open");
    applyCsState();
  } else if (csMode === "all") {
    const blk = ev.target.closest(".cs-all-blk");
    if (!blk || !kmainEl.contains(blk)) return;
    blk.classList.toggle("is-open");
    applyCsState();
  }
});

// 本文の中のリンク：同じ閲覧ページの中で開く
document.addEventListener("click", (ev) => {
  const a = ev.target.closest("a");
  if (!a || !$("#kmain").contains(a)) return;
  if (a.classList.contains("img")) { ev.preventDefault(); return; }
  const href = a.getAttribute("href") || "";
  const r = resolve(href, curRoute || { root: "zaikei", relPath: "index.html", anchor: "" });
  if (!r) return;
  ev.preventDefault();
  const nav = $("#kmain nav.toc");
  if (nav && nav.contains(a)) nav.classList.add("hidden");
  const route = routeOf(r);
  if (location.hash.replace(/^#/, "") === route) jump(r.anchor, true, false, isConsamaRoot(r.root));
  else location.hash = route;
});

$("#khome").onclick = () => {
  location.hash = (curRoute && isConsamaRoot(curRoute.root)) ? curRoute.root : "";
};
$("#ktoc").onclick = () => {
  const nav = $("#kmain nav.toc");
  if (!nav) return;
  nav.classList.toggle("hidden");
  if (!nav.classList.contains("hidden")) nav.scrollIntoView({ block: "start" });
};
window.addEventListener("hashchange", show);
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
if ("serviceWorker" in navigator && !DEV) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
show();
