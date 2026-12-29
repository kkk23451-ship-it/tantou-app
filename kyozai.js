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
const missStore = {
  get() {
    try {
      const v = JSON.parse(localStorage.getItem("kz.miss") || "{}");
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  },
  set(v) { try { localStorage.setItem("kz.miss", JSON.stringify(v)); } catch {} },
};
const missCountOf = (map, key) => Math.max(0, Math.floor(Number(map[key]) || 0));
const missLevelOf = (c) => (c >= 2 ? "2" : (c === 1 ? "1" : "0"));

const CS_EXAM_DATE = new Date(2027, 4, 30).getTime(); // 2027-05-30 ローカル0:00（試験日連動）
const CS_SLEEP_MIN = 1;
const CS_SLEEP_MAX = 3;
const CS_DAY = 86400000;
const CS_MIGRATE_TS_BASE = Date.UTC(2026, 11, 25, 0, 0, 0);
const CS_DAILY_CAPS = [10, 15, 20, 30];
const CS_VALID_KEY = /^(consama|consama_kigyo)\/[A-Za-z0-9_-]+#[A-Za-z0-9_-]+$/;
const CS_VALID_CHAP_KEY = /^(consama|consama_kigyo)\/[A-Za-z0-9_-]+$/;
const CS_IMP_RE = /〔([ＡＢＣABC])〕/;
const CS_ZAIRI_INITIAL_QUEUE = ["c09", "c03", "c07", "c05", "c10", "c11", "c28", "c22", "c27", "c01", "c02", "c04", "c06", "c08", "c21", "c26"];
const CS_ZAIRI_INITIAL_SET = new Set(CS_ZAIRI_INITIAL_QUEUE);
const CS_ZAIRI_NO_QUIZ = new Set(["c00", "c20"]);
const CS_NEW_GOAL_BASE = 12;
const CS_NEW_GOAL_SLOW = 6;
const CS_BRAKE_WEAK_DUE = 15;
const CS_BRAKE_OVERFLOW = 25;
const CS_CHECK_RATIO = 0.8;
const CS_CHECK_LIMIT_BASE = 20;
const CS_CHECK_LIMIT_BOOST = 30;
const CS_SEED_SCORE_TODAY = 0.95;
const CS_SEED_SCORE_MAX = 1.45;
const normImp = (c) => (c === "Ａ" || c === "A" ? "A" : c === "Ｃ" || c === "C" ? "C" : c === "Ｂ" || c === "B" ? "B" : null);

const csStore = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
let csDevice = csStore.get("tt.device", null);
if (!csDevice || typeof csDevice !== "string") {
  csDevice = "d" + Math.random().toString(36).slice(2, 10);
  csStore.set("tt.device", csDevice);
}
let csLogs = (() => {
  const v = csStore.get("kz.csLogs", {});
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
})();
let csPending = (() => {
  const v = csStore.get("kz.csPending", []);
  return Array.isArray(v) ? v : [];
})();
let csMeta = (() => {
  const v = csStore.get("kz.csMeta", { shas: {} });
  return v && typeof v === "object" && v.shas && typeof v.shas === "object" ? v : { shas: {} };
})();
let csImpMap = (() => {
  const v = csStore.get("kz.csImp", {});
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
})();
let csDailyCap = (() => {
  const n = Number(csStore.get("kz.dailyCap", 20));
  return CS_DAILY_CAPS.includes(n) ? n : 20;
})();
let csIndexMeta = (() => {
  const v = csStore.get("kz.csIndexMeta", {});
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
})();
let csSecMeta = (() => {
  const v = csStore.get("kz.csSecMeta", {});
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
})();
let csHideCtx = (() => {
  const v = csStore.get("kz.hideCtx", true);
  return v !== false;
})();

const csLogKey = (x) => `${x.t}|${x.i}|${x.act ? "a" + x.act : (x.u !== undefined ? "u" + x.u : "r" + x.r)}`;
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const daysBetween = (a, b) => Math.round((dayStart(a) - dayStart(b)) / CS_DAY);
function dayHash(dayMs, key) {
  const s = `${dayMs}:${key}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
let lastCsTs = 0;
(() => {
  const arr = csLogs[csDevice];
  const now = Date.now();
  if (Array.isArray(arr)) {
    for (const x of arr) if (x && typeof x.t === "number" && x.t > lastCsTs && x.t <= now + 60000) lastCsTs = x.t;
  }
})();
const nextCsTs = () => { const n = Date.now(); lastCsTs = n > lastCsTs ? n : lastCsTs + 1; return lastCsTs; };
const stemOfKey = (key) => { const s = key.indexOf("/"); const h = key.indexOf("#"); return s >= 0 && h > s ? key.slice(s + 1, h) : ""; };

let curRoute = null;     // { root, relPath, anchor }
let showGen = 0;         // 非同期遷移の世代カウンタ（古い読み込み完了による上書き防止）
const rootDefaultTitle = (root) => (root === "consama" ? "財理コンサマ" : root === "consama_kigyo" ? "企業法コンサマ" : "財計の教材");
let imgURLs = [];
let target = "";         // 飛んだ先。図が後から読み込まれて位置がずれたら、読み手が動かすまで合わせ直す
let notionLinks = null;  // 財計用 notion_links.json
let notionRefreshed = false;
let csNoteLinks = {};    // root → { key: url }
let csMode = "red";      // "off" | "red" | "all"
let csFilter = "all";    // "all" | "due" | "m1" | "m2"
let csStats = new Map();
let csActs = new Map();       // "root/stem" → { unlockTs, lockTs, qstartTs, qdoneTs }
let csDoneToday = new Set();
let csTodayOkEntry = new Map();
let csTodayFailEntry = new Map();
let csTodayHardEntry = new Map();
let csQuotaCache = {};   // root → quota state
let csExtraCap = {};     // root → extra items added today
let csBrakeBypassDay = {}; // root → dayStart(now) when manual override active
let csQuizChMap = null;  // Map<chNum, Set<qid>> from tantou-app questions.json cache (read-only)
let csQuizChLoading = false;
let csSeedBusy = false;
let csSeedFetchGen = 0;
let csSeedFailedStems = new Set();
let csLastDay = dayStart(Date.now());
let csSyncing = false;
let csSyncTimer = null;
let csInFlightKeys = new Set();
let csRevQueue = [];
let csRevHistory = [];
let csRevStats = { ok: 0, hard: 0, fail: 0, recheckDone: 0 };
let csRevSkippedChaps = 0;
let csRevRoot = null;
let csRevCtxShown = false;
let csRevStyles = [];
let toastTimer = null;
let csUndoFn = null;
let hitTimer = null;
let px = 0, py = 0, pActive = false;

["touchstart", "wheel", "keydown"].forEach((ev) => window.addEventListener(ev, () => { target = ""; }, { passive: true }));

function clearToastUI() {
  const el = $("#ktoast");
  clearTimeout(toastTimer);
  csUndoFn = null;
  if (!el) return;
  el.classList.remove("on", "has-action");
  el.textContent = "";
}
function dismissUndoToast() {
  if (!csUndoFn) return;
  clearToastUI();
}
function toast(t, ms = 1800) {
  const el = $("#ktoast");
  if (!el) return;
  clearTimeout(toastTimer);
  csUndoFn = null;
  el.classList.remove("has-action");
  el.textContent = t;
  el.classList.add("on");
  toastTimer = setTimeout(() => { el.classList.remove("on"); }, ms);
}
function showUndoToast(t, onUndo, ms = 5000) {
  const el = $("#ktoast");
  if (!el) return;
  clearTimeout(toastTimer);
  csUndoFn = onUndo;
  el.textContent = "";
  const sp = document.createElement("span");
  sp.className = "ktoast-msg";
  sp.textContent = t;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ktoast-undo";
  btn.textContent = "元に戻す";
  btn.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const fn = csUndoFn;
    clearToastUI();
    if (fn) fn();
  };
  el.append(sp, btn);
  el.classList.add("on", "has-action");
  toastTimer = setTimeout(() => { clearToastUI(); }, ms);
}
function msg(t) { $("#kmsg").textContent = t || ""; $("#kmsg").style.display = t ? "block" : "none"; }

// ---------- コンサマ自動復習（移行・統計・同期・取消） ----------
function migrateLegacyMisses() {
  try {
    if (localStorage.getItem("kz.missMigrated") === "1") return;
  } catch { return; }
  const old = missStore.get();
  const mine = Array.isArray(csLogs[csDevice]) ? csLogs[csDevice].slice() : [];
  const existing = new Set(mine.map(csLogKey));
  let added = 0;
  for (const [mk, raw] of Object.entries(old)) {
    if (!CS_VALID_KEY.test(mk)) continue;
    const c = Math.min(50, Math.max(0, Math.floor(Number(raw) || 0)));
    for (let k = 0; k < c; k++) {
      const entry = { i: mk, t: CS_MIGRATE_TS_BASE + k, r: 0 };
      const ek = csLogKey(entry);
      if (existing.has(ek)) continue;
      existing.add(ek);
      mine.push(entry);
      csPending.push(entry);
      added++;
    }
  }
  if (added > 0) {
    csLogs[csDevice] = mine;
    csStore.set("kz.csLogs", csLogs);
    csStore.set("kz.csPending", csPending);
  }
  try { localStorage.setItem("kz.missMigrated", "1"); } catch {}
}

// 重要度解決の優先順位：目次C論点メタ(kz.csIndexMeta) ＞ 最新HTML解析値(kz.csImp) ＞ 同期ログ最新 p ＞ 既定 "B"
function isCItem(root, stem, itemId, st = null) {
  const cList = csIndexMeta[root] && csIndexMeta[root].cIds && csIndexMeta[root].cIds[stem];
  if (Array.isArray(cList) && cList.includes(itemId)) return true;
  const key = `${root}/${stem}#${itemId}`;
  return getItemImp(key, st) === "C";
}
function isCKey(key, st = null) {
  const sl = key.indexOf("/");
  const hs = key.indexOf("#");
  if (sl > 0 && hs > sl) {
    return isCItem(key.slice(0, sl), key.slice(sl + 1, hs), key.slice(hs + 1), st);
  }
  return getItemImp(key, st) === "C";
}
function getItemImp(key, st = null) {
  const sl = key.indexOf("/");
  const hs = key.indexOf("#");
  if (sl > 0 && hs > sl) {
    const root = key.slice(0, sl);
    const stem = key.slice(sl + 1, hs);
    const itemId = key.slice(hs + 1);
    const cList = csIndexMeta[root] && csIndexMeta[root].cIds && csIndexMeta[root].cIds[stem];
    if (Array.isArray(cList) && cList.includes(itemId)) return "C";
  }
  const cached = csImpMap[key];
  if (cached === "A" || cached === "B" || cached === "C") return cached;
  const fromLog = st && st.lastImp;
  if (fromLog === "A" || fromLog === "B" || fromLog === "C") return fromLog;
  return "B";
}
function extractItemImp(itemEl, secImp = null, chImp = null) {
  const headTextEl = itemEl.querySelector(":scope > .item-head .item-head-text");
  const hm = headTextEl && CS_IMP_RE.exec(headTextEl.textContent || "");
  if (hm) return normImp(hm[1]) || "B";
  const bm = CS_IMP_RE.exec(itemEl.textContent || "");
  if (bm) return normImp(bm[1]) || "B";
  return secImp || chImp || "B";
}
function isEmptyMemoItem(itemEl) {
  if (!itemEl) return false;
  if (itemEl.querySelector(".mask, .mask-cell, table, figure, ul, ol")) return false;
  const headEl = itemEl.querySelector(":scope > .item-head .item-head-text");
  const headTxt = (headEl ? headEl.textContent : "").replace(/\s+/g, "").trim();
  if (!/^【(?:ＭＥＭＯ|MEMO)】$/i.test(headTxt)) return false;
  const clone = itemEl.cloneNode(true);
  clone.querySelectorAll(".item-head, .pg, .gen").forEach((el) => el.remove());
  return (clone.textContent || "").replace(/\s+/g, "").trim() === "";
}
function extractDocSections(root, stem, doc) {
  extractDocImps(root, stem, doc);
  const secs = [];
  doc.querySelectorAll("section.cs-sec[id]").forEach((secEl) => {
    const h2 = secEl.querySelector(":scope > h2");
    const badgeEl = h2 && h2.querySelector(".sec-badge");
    const titleEl = h2 && h2.querySelector(".sec-title-text");
    const secTitle = h2
      ? `${badgeEl ? badgeEl.textContent.trim() + " " : ""}${titleEl ? titleEl.textContent.trim() : h2.textContent.trim()}`.replace(/〔[ＡＢＣABC]〕/g, "").trim()
      : secEl.id;
    const items = [];
    secEl.querySelectorAll(".cs-item[id]").forEach((itemEl) => {
      const key = `${root}/${stem}#${itemEl.id}`;
      const imp = getItemImp(key);
      if (imp === "C" || isCItem(root, stem, itemEl.id)) return;
      if (isEmptyMemoItem(itemEl)) return;
      items.push({ id: itemEl.id, imp });
    });
    if (items.length) secs.push({ id: secEl.id, title: secTitle, items });
  });
  const cacheKey = `${root}/${stem}`;
  csSecMeta[cacheKey] = secs;
  csStore.set("kz.csSecMeta", csSecMeta);
  return secs;
}
function extractDocImps(root, stem, doc) {
  let dirty = false;
  const h1 = doc.querySelector("h1");
  const chM = h1 && CS_IMP_RE.exec(h1.textContent || "");
  const chImp = chM ? normImp(chM[1]) : null;
  const map = new Map();
  doc.querySelectorAll(".cs-item[id]").forEach((itemEl) => {
    const sec = itemEl.closest("section.cs-sec[id]");
    const h2 = sec && sec.querySelector(":scope > h2");
    const secM = h2 && CS_IMP_RE.exec(h2.textContent || "");
    const secImp = secM ? normImp(secM[1]) : null;
    const imp = extractItemImp(itemEl, secImp, chImp);
    const key = `${root}/${stem}#${itemEl.id}`;
    map.set(key, imp);
    if (csImpMap[key] !== imp) { csImpMap[key] = imp; dirty = true; }
  });
  if (dirty) csStore.set("kz.csImp", csImpMap);
  return map;
}

// 試験日連動・重要度重み付きの目標間隔（日）
function csTargetInterval(st, imp = "B", now = Date.now()) {
  const s = Math.max(0, (st && st.s) || 0);
  const dExam = daysBetween(CS_EXAM_DATE, now);
  const rem = Math.max(dExam, 14);
  let baseIv;
  if (s === 0) baseIv = 2;
  else if (s === 1) baseIv = 7;
  else if (s === 2) baseIv = Math.min(21, Math.max(Math.round(rem * 0.15), 10));
  else if (s === 3) baseIv = Math.min(30, Math.max(Math.round(rem * 0.20), 14));
  else baseIv = Math.min(45, Math.max(Math.round(rem * 0.25), 21));

  const impIvMult = imp === "A" ? 0.85 : (imp === "C" ? 1.4 : 1.0);
  let rawIv = Math.max(s === 0 ? 2 : 5, Math.round(baseIv * impIvMult));
  // 直前90日〜試験当日：試験日前に連続的に収束させる上限キャップ（境界の崖を作らない）
  if (dExam >= 0 && dExam <= 90) {
    rawIv = Math.min(rawIv, Math.max(2, Math.min(45, Math.round(dExam * 0.6))));
  }
  if (st && st.lastHard) return Math.min(4, rawIv);
  return rawIv;
}

// 自動漸減手がかり：習得フェーズ(s<2)は「赤」（部分隠し）、定着フェーズ(s>=2)は「全」（全隠し）
const csAutoModeFor = (s) => ((s || 0) >= 2 ? "all" : "red");

function buildCsStats(until = Infinity) {
  const dedup = new Map();
  for (const arr of Object.values(csLogs)) {
    if (!Array.isArray(arr)) continue;
    for (const x of arr) {
      if (!x || typeof x.i !== "string" || typeof x.t !== "number" || x.t >= until) continue;
      const k = csLogKey(x);
      if (!dedup.has(k)) dedup.set(k, x);
    }
  }
  // 墓石（u）自体が新しい墓石で取り消されている場合は無効化する
  const tombstones = [];
  for (const x of dedup.values()) if (x.u !== undefined) tombstones.push(x);
  const tombKeys = new Set(tombstones.map((x) => `${x.i}|${x.t}`));
  const tombCanceled = new Set();
  for (const x of tombstones) {
    // 同一時刻墓石の自己取消を防止する
    if (x.u !== x.t && tombKeys.has(`${x.i}|${x.u}`)) tombCanceled.add(`${x.i}|${x.u}`);
  }
  const canceled = new Set();
  for (const x of tombstones) {
    if (!tombCanceled.has(`${x.i}|${x.t}`)) canceled.add(`${x.i}|${x.u}`);
  }
  const events = [];
  const actMap = new Map();
  const actEvents = [];
  for (const x of dedup.values()) {
    if (x.u !== undefined) continue;
    if (typeof x.act === "string" && CS_VALID_CHAP_KEY.test(x.i)) {
      if (!canceled.has(`${x.i}|${x.t}`)) actEvents.push(x);
      continue;
    }
    if (x.r !== 0 && x.r !== 1 && x.r !== 2 && x.r !== 3) continue;
    if (canceled.has(`${x.i}|${x.t}`)) continue;
    events.push(x);
  }
  actEvents.sort((a, b) => a.t - b.t || (a.i < b.i ? -1 : a.i > b.i ? 1 : 0));
  for (const x of actEvents) {
    let a = actMap.get(x.i);
    if (!a) { a = { unlockTs: 0, lockTs: 0, qstartTs: 0, qdoneTs: 0 }; actMap.set(x.i, a); }
    if (x.act === "unlock" && x.t > a.unlockTs) a.unlockTs = x.t;
    else if (x.act === "lock" && x.t > a.lockTs) a.lockTs = x.t;
    else if (x.act === "qstart" && x.t > a.qstartTs) a.qstartTs = x.t;
    else if (x.act === "qdone" && x.t > a.qdoneTs) a.qdoneTs = x.t;
  }
  events.sort((a, b) => a.t - b.t || (a.i < b.i ? -1 : a.i > b.i ? 1 : 0));

  const stMap = new Map();
  for (const x of events) {
    let st = stMap.get(x.i);
    if (!st) {
      st = {
        n: 0, w: 0, h: 0, s: 0, l: null, last: null, firstTs: null, lastHard: false, lastImp: null,
        seeded: false, seedTs: null,
        lastOkLogDay: null, lastFailLogDay: null, lastHardLogDay: null,
        lastFailEntry: null, lastOkEntry: null, lastHardEntry: null, failEntries: [],
      };
      stMap.set(x.i, st);
    }
    if (x.p === "A" || x.p === "B" || x.p === "C") st.lastImp = x.p;
    if (x.r === 3) {
      // 既習シード（評価前予約）：すでに実評価済みの状態は巻き戻さない
      if (!st.n) {
        st.seeded = true;
        if (st.seedTs == null || x.t < st.seedTs) st.seedTs = x.t;
      }
      continue;
    }
    if (st.firstTs == null || x.t < st.firstTs) st.firstTs = x.t;
    const logDay = dayStart(x.t);
    if (x.r === 0) {
      st.n++;
      st.w++;
      st.s = 0;
      st.l = 0;
      st.last = x.t;
      st.lastHard = false;
      st.lastFailLogDay = logDay;
      st.lastFailEntry = x;
      st.failEntries.push(x);
    } else if (x.r === 2) {
      // △ 曖昧（低自信正解）：wは厳密な×回数のまま維持し、hを加算して短縮再出題
      st.n++;
      st.h++;
      st.l = 2;
      st.lastHardEntry = x;
      if (st.lastFailLogDay !== logDay) {
        st.s = Math.min(st.s || 0, 1);
        st.last = x.t;
        st.lastHard = true;
        st.lastHardLogDay = logDay;
      }
    } else if (x.r === 1) {
      const imp = getItemImp(x.i, st);
      const prevIv = st.n > 0 ? csTargetInterval(st, imp, x.t) : 0;
      const D = st.last == null ? 0 : Math.max(0, daysBetween(x.t, st.last));
      const isFirst = st.n === 0;
      const dueNow = st.last != null && D >= prevIv;
      st.n++;
      st.l = 1;
      st.lastOkEntry = x;
      if (isFirst) {
        st.s = 1;
        st.last = x.t;
        st.lastHard = false;
        st.lastOkLogDay = logDay;
      } else if (st.lastFailLogDay !== logDay && st.lastOkLogDay !== logDay && st.lastHardLogDay !== logDay && dueNow) {
        st.s = (st.s || 0) + 1;
        st.last = x.t;
        st.lastHard = false;
        st.lastOkLogDay = logDay;
      }
    }
  }
  return { stMap, events, actMap };
}

function rebuildCsStats(now = Date.now()) {
  const d = dayStart(now);
  csLastDay = d;
  const { stMap, events, actMap } = buildCsStats(Infinity);
  csStats = stMap;
  csActs = actMap;
  csDoneToday = new Set();
  csTodayOkEntry = new Map();
  csTodayFailEntry = new Map();
  csTodayHardEntry = new Map();
  for (const x of events) {
    if (x.r === 3) continue;
    if (dayStart(x.t) !== d) continue;
    csDoneToday.add(x.i);
    if (x.r === 0) csTodayFailEntry.set(x.i, x);
    else if (x.r === 2) csTodayHardEntry.set(x.i, x);
    else if (x.r === 1) csTodayOkEntry.set(x.i, x);
  }
  csQuotaCache = {};
}

function csReachRatio(st, key = "", now = Date.now()) {
  if (!st || !st.n || st.last == null) return 0;
  const D = Math.max(0, daysBetween(now, st.last));
  if (D <= 0) return 0;
  const iv = csTargetInterval(st, getItemImp(key, st), now);
  return D / iv;
}
function csPriority(st, key = "", now = Date.now()) {
  const r = csReachRatio(st, key, now);
  if (r < 1) return 0;
  const rCapped = Math.min(r, 10);
  const phaseBoost = st.s === 0 ? 1.5 : (st.lastHard ? 1.25 : 1.0);
  const weakMult = 1 + 0.5 * ((st.w + 0.5 * (st.h || 0)) / (st.n + 2));
  const imp = getItemImp(key, st);
  const impMult = imp === "A" ? 1.25 : (imp === "C" ? 0.7 : 1.0);
  return rCapped * phaseBoost * weakMult * impMult;
}
function csSeedPriority(st, key = "", now = Date.now()) {
  if (!st || !st.seeded || st.seedTs == null) return 0;
  const imp = getItemImp(key, st);
  const impMult = imp === "A" ? 1.25 : (imp === "C" ? 0.7 : 1.0);
  const dSeed = Math.max(0, daysBetween(now, st.seedTs));
  if (dSeed <= 0) return CS_SEED_SCORE_TODAY * impMult;
  return Math.min(CS_SEED_SCORE_MAX, 0.85 + 0.15 * dSeed) * impMult;
}
function csRemainDays(st, key = "", now = Date.now()) {
  if (!st || !st.n || st.last == null) return 0;
  const iv = csTargetInterval(st, getItemImp(key, st), now);
  const D = Math.max(0, daysBetween(now, st.last));
  return Math.max(1, iv - D);
}

// 交互配置ソート（同章連続を可能な限り回避して高優先度順に並べる）
function interleaveKeys(keys, scoreMap) {
  const byStem = new Map();
  for (const key of keys) {
    const stem = stemOfKey(key);
    let arr = byStem.get(stem);
    if (!arr) { arr = []; byStem.set(stem, arr); }
    arr.push(key);
  }
  for (const arr of byStem.values()) {
    arr.sort((a, b) => (scoreMap.get(b) || 0) - (scoreMap.get(a) || 0) || (a < b ? -1 : a > b ? 1 : 0));
  }
  const out = [];
  let prevStem = null;
  while (true) {
    let bestStem = null;
    let bestScore = -1;
    let fallbackStem = null;
    let fallbackScore = -1;
    for (const [stem, arr] of byStem.entries()) {
      if (!arr.length) continue;
      const sc = scoreMap.get(arr[0]) || 0;
      if (sc > fallbackScore || (sc === fallbackScore && (fallbackStem == null || stem < fallbackStem))) {
        fallbackStem = stem;
        fallbackScore = sc;
      }
      if (stem !== prevStem && (sc > bestScore || (sc === bestScore && (bestStem == null || stem < bestStem)))) {
        bestStem = stem;
        bestScore = sc;
      }
    }
    const pick = bestStem !== null ? bestStem : fallbackStem;
    if (pick === null) break;
    out.push(byStem.get(pick).shift());
    prevStem = pick;
  }
  return out;
}

function getCsQuotaState(root, now = Date.now()) {
  const d = dayStart(now);
  const cached = csQuotaCache[root];
  if (cached && cached.d === d) return cached;
  const { stMap: base } = buildCsStats(d);
  const prefix = root + "/";
  const activeCand = [], sleepCand = [];
  const scoreMap = new Map();
  for (const [key, st] of base.entries()) {
    if (!key.startsWith(prefix)) continue;
    const sc = st.n > 0 ? csPriority(st, key, now) : (st.seeded ? csSeedPriority(st, key, now) : 0);
    if (sc <= 0) continue;
    scoreMap.set(key, sc);
    const item = { key, sc, bucket: Math.floor(sc * 4), hash: dayHash(d, key) };
    if (st.n > 0 && (st.s || 0) >= 4) sleepCand.push(item);
    else activeCand.push(item);
  }
  const cmp = (a, b) => b.bucket - a.bucket || a.hash - b.hash || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  activeCand.sort(cmp);
  sleepCand.sort(cmp);

  const cap = csDailyCap + (csExtraCap[root] || 0);
  const allDueOrdered = activeCand.concat(sleepCand).sort(cmp).map((x) => x.key);
  const allDueCount = allDueOrdered.length;
  const slpGuar = sleepCand.slice(0, CS_SLEEP_MIN);
  const slpRest = sleepCand.slice(CS_SLEEP_MIN, CS_SLEEP_MAX);
  let slpIdx = 0, actIdx = 0;
  const quotaList = slpGuar.map((x) => x.key);
  while (quotaList.length < cap && actIdx < activeCand.length) quotaList.push(activeCand[actIdx++].key);
  while (quotaList.length < cap && slpIdx < slpRest.length) quotaList.push(slpRest[slpIdx++].key);
  const cappedBase = quotaList.slice(0, cap);

  // 当日ワンタップ追加したシード論点：既存枠を押し退けず当日枠へ確実編入（当日評価済もスロット残留してcap崩壊を防止）
  const cappedBaseSet = new Set(cappedBase);
  const todaySeedKeys = [];
  for (const [key, st] of csStats.entries()) {
    if (!key.startsWith(prefix) || !st.seeded || st.seedTs == null) continue;
    if (dayStart(st.seedTs) !== d) continue;
    const baseSt = base.get(key);
    if (baseSt && baseSt.n > 0) continue;
    if (cappedBaseSet.has(key)) continue;
    todaySeedKeys.push(key);
    scoreMap.set(key, csSeedPriority(st, key, now));
  }
  todaySeedKeys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const cappedList = cappedBase.concat(todaySeedKeys);

  const quotaSet = new Set(cappedList);
  const remainingSet = new Set();
  const remainingByChap = new Map();
  let pendingSeedCount = 0;
  for (const key of cappedList) {
    if (csDoneToday.has(key)) continue;
    remainingSet.add(key);
    const curSt = csStats.get(key);
    if (curSt && curSt.seeded && !curSt.n) pendingSeedCount++;
    const stem = stemOfKey(key);
    let info = remainingByChap.get(stem);
    const sc = scoreMap.get(key) || 0;
    if (!info) { info = { stem, count: 0, maxScore: sc, keys: [] }; remainingByChap.set(stem, info); }
    info.count++;
    if (sc > info.maxScore) info.maxScore = sc;
    info.keys.push(key);
  }
  const sortedChaps = [...remainingByChap.values()].sort((a, b) => b.maxScore - a.maxScore || (a.stem < b.stem ? -1 : a.stem > b.stem ? 1 : 0));

  let learnedCount = 0;
  let totalUnratedSeedCount = 0;
  const learnedByChap = new Map();
  let doneTodayCount = 0;
  for (const [key, st] of csStats.entries()) {
    if (!key.startsWith(prefix)) continue;
    if (st.n > 0) {
      learnedCount++;
      const stem = stemOfKey(key);
      learnedByChap.set(stem, (learnedByChap.get(stem) || 0) + 1);
    } else if (st.seeded) {
      totalUnratedSeedCount++;
    }
  }
  for (const key of csDoneToday) {
    if (key.startsWith(prefix)) doneTodayCount++;
  }

  const state = {
    d, cap, allDueCount, allDueOrdered, scoreMap,
    overflowCount: Math.max(0, allDueCount - cappedBase.length),
    quotaList: cappedList, quotaSet, remainingSet, remainingByChap, sortedChaps,
    learnedCount, learnedByChap, doneTodayCount,
    pendingSeedCount, totalUnratedSeedCount,
  };
  csQuotaCache[root] = state;
  return state;
}

function saveCsState() {
  csStore.set("kz.csLogs", csLogs);
  csStore.set("kz.csPending", csPending);
  csStore.set("kz.csMeta", csMeta);
}
function csOtherDevicesHaveKey(k) {
  for (const [id, arr] of Object.entries(csLogs)) {
    if (id === csDevice || !Array.isArray(arr)) continue;
    for (const x of arr) if (x && csLogKey(x) === k) return true;
  }
  return false;
}
function canDropLocally(entry) {
  const k = csLogKey(entry);
  if (!csPending.some((x) => csLogKey(x) === k)) return false;
  if (csInFlightKeys.has(k)) return false;
  if (csOtherDevicesHaveKey(k)) return false;
  return true;
}
function appendCsEntries(entries, syncDelayMs = 1500) {
  if (!entries.length) return [];
  const mine = Array.isArray(csLogs[csDevice]) ? csLogs[csDevice].slice() : [];
  const added = [];
  for (const e of entries) {
    mine.push(e);
    csPending.push(e);
    added.push(e);
  }
  csLogs[csDevice] = mine;
  saveCsState();
  rebuildCsStats();
  scheduleCsSync(syncDelayMs);
  return added;
}
function undoCsEntries(entries, syncDelayMs = 1500) {
  if (!entries.length) return { dropped: [], tombstones: [] };
  const dropKeys = new Set();
  const dropped = [];
  const tombstones = [];
  for (const entry of entries) {
    const k = csLogKey(entry);
    if (canDropLocally(entry)) {
      dropKeys.add(k);
      dropped.push(entry);
    } else {
      const tbTs = Math.max(nextCsTs(), entry.t + 1);
      lastCsTs = Math.max(lastCsTs, tbTs);
      tombstones.push({ i: entry.i, t: tbTs, u: entry.t });
    }
  }
  const mine = (Array.isArray(csLogs[csDevice]) ? csLogs[csDevice] : []).filter((x) => !dropKeys.has(csLogKey(x)));
  csPending = csPending.filter((x) => !dropKeys.has(csLogKey(x)));
  for (const tb of tombstones) {
    mine.push(tb);
    csPending.push(tb);
  }
  csLogs[csDevice] = mine;
  saveCsState();
  rebuildCsStats();
  scheduleCsSync(syncDelayMs);
  return { dropped, tombstones };
}
function restoreCsUndo(res) {
  if (res.dropped.length) appendCsEntries(res.dropped, 1500);
  if (res.tombstones.length) undoCsEntries(res.tombstones, 1500);
}

function csSyncLabel() {
  if (!token()) return DEV ? "ローカル" : "未設定";
  if (csSyncing) return "同期中…";
  if (csPending.length) return `未送信 ${csPending.length}`;
  return navigator.onLine ? "同期済み" : "オフライン";
}
function updateCsSyncUI() {
  const btn = $("#cs-sync-status");
  if (btn) btn.textContent = csSyncLabel();
}
function scheduleCsSync(delayMs = 1500) {
  clearTimeout(csSyncTimer);
  updateCsSyncUI();
  if (DEV || !token()) return;
  csSyncTimer = setTimeout(() => { runCsSync(false); }, delayMs);
}
function b64Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function ghCs(path, opts = {}) {
  const t = token();
  return fetch(`${API_BASE}/app/consama_logs${path}`, {
    cache: "no-store", ...opts,
    headers: {
      Authorization: `Bearer ${t}`,
      Accept: opts.raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
      ...(opts.headers || {}),
    },
  });
}
async function runCsSync(verbose = false) {
  if (DEV || !token() || csSyncing || !navigator.onLine) {
    updateCsSyncUI();
    if (verbose && DEV) toast("ローカル試験モードでは同期しません");
    else if (verbose && !token()) toast("トークン未設定のため同期できません");
    else if (verbose && !navigator.onLine) toast("オフラインのため同期できません");
    return;
  }
  csSyncing = true;
  updateCsSyncUI();
  let changed = false;
  try {
    // 1. 他端末のログ取得（ディレクトリ未作成の初回 404 は空配列扱い）
    const lr = await ghCs("");
    let lfiles = [];
    if (lr.ok) {
      const parsed = await lr.json();
      if (Array.isArray(parsed)) lfiles = parsed;
    } else if (lr.status !== 404) {
      throw new Error(`一覧 ${lr.status}`);
    }
    for (const f of lfiles) {
      if (!f || typeof f.name !== "string" || !f.name.endsWith(".json")) continue;
      const id = f.name.slice(0, -5);
      if (id === csDevice || csMeta.shas[id] === f.sha) continue;
      const r = await ghCs(`/${f.name}`, { raw: true });
      if (!r.ok) continue;
      const parsed = JSON.parse(await r.text());
      if (Array.isArray(parsed)) {
        csLogs[id] = parsed;
        csMeta.shas[id] = f.sha;
        changed = true;
      }
    }
    // 2. 当端末のログ送信（409/422 リトライ＋通信中追加分保全）
    if (csPending.length) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const cur0 = await ghCs(`/${csDevice}.json`);
        let sha, remote = [];
        if (cur0.ok) {
          const j = await cur0.json();
          sha = j.sha;
          const decoded = new TextDecoder().decode(Uint8Array.from(atob((j.content || "").replace(/\n/g, "")), (c) => c.charCodeAt(0)));
          const parsed = JSON.parse(decoded);
          if (Array.isArray(parsed)) remote = parsed;
        } else if (cur0.status !== 404) {
          throw new Error(`取得 ${cur0.status}`);
        }
        const seen = new Set(remote.map(csLogKey));
        const localSnap = (Array.isArray(csLogs[csDevice]) ? csLogs[csDevice] : []).slice();
        const merged = remote.concat(localSnap.filter((x) => !seen.has(csLogKey(x)))).sort((a, b) => a.t - b.t);
        const sentKeys = new Set(merged.map(csLogKey));
        csInFlightKeys = sentKeys;
        const put = await ghCs(`/${csDevice}.json`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: `consama log ${csDevice}`, content: b64Utf8(JSON.stringify(merged)), ...(sha ? { sha } : {}) }),
        });
        if (put.ok) {
          const pj = await put.json().catch(() => null);
          if (pj && pj.content && pj.content.sha) csMeta.shas[csDevice] = pj.content.sha;
          const addedLocal = (Array.isArray(csLogs[csDevice]) ? csLogs[csDevice] : []).filter((x) => !sentKeys.has(csLogKey(x)));
          csLogs[csDevice] = merged.concat(addedLocal).sort((a, b) => a.t - b.t);
          csPending = csPending.filter((x) => !sentKeys.has(csLogKey(x)));
          changed = true;
          if (csPending.length) scheduleCsSync(1500);
          break;
        }
        if (put.status !== 409 && put.status !== 422) throw new Error(`送信 ${put.status}`);
      }
    }
    saveCsState();
    if (changed) {
      rebuildCsStats();
      if (curRoute && isConsamaRoot(curRoute.root)) {
        if (curRoute.relPath === "index.html") renderConsamaIndex($("#kmain"), curRoute);
        else if (curRoute.relPath !== "__review__") applyCsState();
      }
    }
    if (verbose) toast("同期しました");
  } catch (e) {
    if (verbose) toast(`同期できませんでした（${e.message}）`, 2600);
  } finally {
    csInFlightKeys = new Set();
    csSyncing = false;
    updateCsSyncUI();
  }
}

migrateLegacyMisses();
rebuildCsStats();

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
      if (parts[1] === "review") return { root, relPath: "__review__", anchor: "" };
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
  if (route.relPath === "__review__") return `${route.root}/review`;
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

    const missBtn = document.createElement("button");
    missBtn.id = "cs-miss-filter";
    missBtn.className = "cs-act";
    missBtn.type = "button";
    missBtn.textContent = "×のみ 0/0";
    missBtn.onclick = () => cycleMissFilter();

    csbarEl.append(seg, toggleAll, missBtn);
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
  const gen = ++showGen;
  ensureChrome();
  const route = parseHash();
  const isCs = isConsamaRoot(route.root);
  const isCsReview = isCs && route.relPath === "__review__";
  const isCsChapter = isCs && route.relPath !== "index.html" && !isCsReview;
  const isZaikeiIndex = route.root === "zaikei" && route.relPath === "index.html";

  // 短答アプリからの逆引き着地時：即座に読める状態へ強制解除
  let fromQuizJump = false;
  let fromNewStart = false;
  if (isCsChapter) {
    try {
      if (sessionStorage.getItem("tt.csJump") === "1") {
        sessionStorage.removeItem("tt.csJump");
        sessionStorage.removeItem("kz.startDue");
        sessionStorage.removeItem("kz.startNew");
        csMode = "off";
        csFilter = "all";
        fromQuizJump = true;
      } else if (sessionStorage.getItem("kz.startDue") === "1") {
        sessionStorage.removeItem("kz.startDue");
        sessionStorage.removeItem("kz.startNew");
        csMode = "red";
        csFilter = "due";
      } else if (sessionStorage.getItem("kz.startNew") === "1") {
        sessionStorage.removeItem("kz.startNew");
        csMode = "red";
        csFilter = "all";
        fromNewStart = true;
      } else if (routeKeyOf(route) !== routeKeyOf(curRoute)) {
        csFilter = "all";
      }
    } catch {}
  }

  // 日付またぎ検知でキャッシュ更新
  if (dayStart(Date.now()) !== csLastDay) rebuildCsStats();
  if (routeKeyOf(route) !== routeKeyOf(curRoute) || isCsReview) dismissUndoToast();

  msg("");
  await ensureStyle(route.root);
  if (gen !== showGen) return;
  document.body.classList.toggle("is-zaikei-index", isZaikeiIndex);

  if (isCsReview) {
    curRoute = route;
    $("#ktoc").style.visibility = "hidden";
    if (csbarEl) csbarEl.classList.remove("on");
    const subj = route.root === "consama_kigyo" ? "企業法" : "財理";
    $("#ktitle").textContent = `今日の復習（${subj}）`;
    document.title = `今日の復習（${subj}）`;
    await startConsamaReview(route, gen);
    return;
  }

  if (routeKeyOf(route) !== routeKeyOf(curRoute)) {
    curRoute = null;
    $("#ktoc").style.visibility = "hidden";
    if (csbarEl) csbarEl.classList.remove("on");
    $("#kmain").innerHTML = '<p class="kmute">読み込み中…</p>';
    let text;
    try { text = await getText(route.root, route.relPath); }
    catch (e) {
      if (gen !== showGen) return;
      curRoute = null;
      $("#ktoc").style.visibility = "hidden";
      const fallbackTitle = rootDefaultTitle(route.root);
      $("#ktitle").textContent = fallbackTitle;
      document.title = fallbackTitle;
      $("#kmain").innerHTML = "";
      if (csbarEl) csbarEl.classList.remove("on");
      if (token() || DEV) { msg(`読み込めませんでした（${e.message}）。通信の状態を確かめてください。`); return; }
      askToken();
      return;
    }
    if (gen !== showGen) return;
    curRoute = route;
    render(text, route);
    if (isCsChapter) {
      loadConsamaNoteLinks(route);
      refreshIfChanged(route.root, route.relPath, "note_links.json").then(async ({ htmlChanged, noteChanged }) => {
        if (gen !== showGen || routeKeyOf(curRoute) !== routeKeyOf(route)) return;
        if (htmlChanged) {
          try {
            const t = await getText(route.root, route.relPath);
            if (gen !== showGen || routeKeyOf(curRoute) !== routeKeyOf(route)) return;
            const prevY = window.scrollY;
            render(t, route);
            injectConsamaNoteLinks($("#kmain"), route);
            if (target) jump(parseHash().anchor, false, false, true);
            else window.scrollTo(0, prevY);
            toast("新しい版にしました");
          } catch {}
        } else if (noteChanged) {
          try {
            csNoteLinks[route.root] = JSON.parse(await getText(route.root, "note_links.json", "application/json; charset=utf-8"));
            if (gen !== showGen || routeKeyOf(curRoute) !== routeKeyOf(route)) return;
            injectConsamaNoteLinks($("#kmain"), route);
          } catch {}
        }
      });
    } else if (isCs) {
      refreshIfChanged(route.root, route.relPath).then(async ({ htmlChanged }) => {
        if (!htmlChanged || gen !== showGen || routeKeyOf(curRoute) !== routeKeyOf(route)) return;
        try {
          const t = await getText(route.root, route.relPath);
          if (gen !== showGen || routeKeyOf(curRoute) !== routeKeyOf(route)) return;
          const prevY = window.scrollY;
          render(t, route);
          window.scrollTo(0, prevY);
          toast("新しい版にしました");
        } catch {}
      });
    } else if (route.root === "zaikei") {
      loadNotionLinks(route);
      refreshIfChanged(route.root, route.relPath).then(async ({ htmlChanged }) => {
        if (!htmlChanged || gen !== showGen || routeKeyOf(curRoute) !== routeKeyOf(route)) return;
        try {
          const t = await getText(route.root, route.relPath);
          if (gen !== showGen || routeKeyOf(curRoute) !== routeKeyOf(route)) return;
          const prevY = window.scrollY;
          render(t, route);
          if (parseHash().anchor) jump(parseHash().anchor, false);
          else window.scrollTo(0, prevY);
          toast("新しい版にしました");
        } catch {}
      });
    }
  } else if (fromQuizJump && isCsChapter) {
    applyCsState();
  }

  let anchorToJump = route.anchor;
  if (!anchorToJump && fromNewStart && isCsChapter) {
    anchorToJump = findFirstUnseenABItemId($("#kmain"), route);
  }
  jump(anchorToJump, true, false, isCsChapter);
  setTimeout(() => { if (gen === showGen && target) jump(target, false, true, false); }, 300);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (gen === showGen && target) jump(target, false, true, false); });
}

function askToken() {
  $("#ktoc").style.visibility = "hidden";
  $("#ktitle").textContent = "教材";
  document.title = "教材";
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
  box.removeAttribute("data-cs-filter");
  if (isCs && route.relPath === "index.html") {
    renderConsamaIndex(box, route);
    return;
  }
  if (!isZaikei) return;

  // 財計目次ページにも教材切替バーを動的注入（既存HTML非破壊・コンサマへの復帰導線）
  if (route.relPath === "index.html" && !box.querySelector("nav.cs-root-nav")) {
    const navEl = document.createElement("nav");
    navEl.className = "cs-root-nav gen";
    navEl.setAttribute("aria-label", "教材切替");
    [
      ["../consama/index.html", "財理コンサマ", false],
      ["../consama_kigyo/index.html", "企業法コンサマ", false],
      ["../zaikei/index.html", "財計教材", true],
    ].forEach(([href, label, on]) => {
      const a = document.createElement("a");
      a.href = href;
      a.textContent = label;
      if (on) a.className = "on";
      navEl.appendChild(a);
    });
    const h1 = box.querySelector("h1");
    if (h1) h1.after(navEl);
    else box.prepend(navEl);
  }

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

// ---------- コンサマ自動進行（解放・新規12論点・短答アプリ検算連携） ----------
function stemToChNum(stem) {
  const m = /^c(\d{2})$/.exec(stem || "");
  return m ? Number(m[1]) : null;
}
function isInitialUnlockedChap(root, stem) {
  return root === "consama" && CS_ZAIRI_INITIAL_SET.has(stem);
}
function getChapUnlockState(root, stem, now = Date.now()) {
  if (stem === "c00") return { unlocked: false, ready: false, pendingTomorrow: false };
  const a = csActs.get(`${root}/${stem}`);
  const unlockTs = a ? a.unlockTs : 0;
  const lockTs = a ? a.lockTs : 0;
  if (isInitialUnlockedChap(root, stem)) {
    if (lockTs > unlockTs) return { unlocked: false, ready: false, pendingTomorrow: false };
    return { unlocked: true, ready: true, pendingTomorrow: false };
  }
  if (!unlockTs || lockTs > unlockTs) return { unlocked: false, ready: false, pendingTomorrow: false };
  const ready = daysBetween(now, unlockTs) >= 1;
  return { unlocked: true, ready, pendingTomorrow: !ready };
}
function getChapCheckAct(root, stem) {
  const a = csActs.get(`${root}/${stem}`);
  const qstartTs = a ? a.qstartTs : 0;
  const qdoneTs = a ? a.qdoneTs : 0;
  const inProgress = qstartTs > 0 && qstartTs > qdoneTs;
  const done = qdoneTs > 0 && qdoneTs >= qstartTs;
  return { qstartTs, qdoneTs, inProgress, done };
}
function recordChapAct(root, stem, act) {
  const key = `${root}/${stem}`;
  if (!CS_VALID_CHAP_KEY.test(key)) return null;
  const entry = { i: key, t: nextCsTs(), act };
  appendCsEntries([entry], 1500);
  return entry;
}
function syncIndexMetaFromDOM(box, root) {
  const order = [];
  const ab = {};
  const cIds = {};
  box.querySelectorAll("ul.idx li").forEach((li) => {
    const a = li.querySelector("a");
    if (!a) return;
    const m = /^([A-Za-z0-9_-]+)\.html/.exec(a.getAttribute("href") || "");
    if (!m) return;
    const stem = m[1];
    order.push(stem);
    const rawAb = Number(li.dataset.ab);
    if (Number.isFinite(rawAb) && rawAb >= 0) ab[stem] = rawAb;
    const rawC = (li.dataset.cIds || "").trim();
    if (rawC) cIds[stem] = rawC.split(",").map((s) => s.trim()).filter(Boolean);
  });
  if (order.length) {
    csIndexMeta[root] = { order, ab, cIds };
    csStore.set("kz.csIndexMeta", csIndexMeta);
  }
}
async function ensureQuizChMapLoaded() {
  if (csQuizChMap || csQuizChLoading) return;
  csQuizChLoading = true;
  try {
    let text = null;
    try {
      const c = await caches.open("data");
      const r = await c.match("questions.json");
      if (r) text = await r.text();
    } catch {}
    if (!text && DEV) {
      try {
        const r = await fetch("dev/questions.json", { cache: "no-store" });
        if (r.ok) text = await r.text();
      } catch {}
    }
    if (text) {
      const d = JSON.parse(text);
      const map = new Map();
      for (const q of (d.questions || [])) {
        let set = map.get(q.ch);
        if (!set) { set = new Set(); map.set(q.ch, set); }
        set.add(q.id);
      }
      csQuizChMap = map;
      if (curRoute && curRoute.root === "consama" && curRoute.relPath === "index.html") {
        renderConsamaIndex($("#kmain"), curRoute);
      }
    }
  } catch {}
  finally { csQuizChLoading = false; }
}
function readQuizCheckProgress(chNum, sinceTs, now = Date.now()) {
  const qSet = csQuizChMap ? csQuizChMap.get(chNum) : null;
  const chapTotal = qSet ? qSet.size : null;
  if (!sinceTs || chNum == null) return { chapTotal, chapDone: 0, todayDone: 0 };
  let ttLogs = {};
  try {
    const v = JSON.parse(localStorage.getItem("tt.logs") || "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) ttLogs = v;
  } catch {}
  const d0 = dayStart(now);
  const prefix = `${chNum}-`;
  const chapSolved = new Set();
  const todaySolved = new Set();
  for (const arr of Object.values(ttLogs)) {
    if (!Array.isArray(arr)) continue;
    for (const x of arr) {
      if (!x || x.m !== undefined || typeof x.i !== "string" || typeof x.t !== "number") continue;
      if (x.t < sinceTs) continue;
      const inChap = qSet ? qSet.has(x.i) : x.i.startsWith(prefix);
      if (!inChap) continue;
      chapSolved.add(x.i);
      if (dayStart(x.t) === d0) todaySolved.add(x.i);
    }
  }
  return { chapTotal, chapDone: chapSolved.size, todayDone: todaySolved.size };
}
function orderedStemsForRoot(root) {
  const meta = csIndexMeta[root] || {};
  const baseOrder = Array.isArray(meta.order) ? meta.order : [];
  if (root !== "consama") return baseOrder.slice();
  const set = new Set(baseOrder);
  const out = [];
  for (const s of CS_ZAIRI_INITIAL_QUEUE) if (!baseOrder.length || set.has(s)) out.push(s);
  const used = new Set(out);
  for (const s of baseOrder) if (!used.has(s)) out.push(s);
  return out;
}
function readQuizStudiedStems() {
  const chNums = new Set();
  try {
    const raw = JSON.parse(localStorage.getItem("tt.logs") || "{}");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const arr of Object.values(raw)) {
        if (!Array.isArray(arr)) continue;
        for (const x of arr) {
          if (!x || x.m !== undefined || typeof x.i !== "string") continue;
          const m = /^(\d+)-/.exec(x.i);
          if (m) chNums.add(Number(m[1]));
        }
      }
    }
  } catch {}
  return [...chNums].sort((a, b) => a - b).map((n) => `c${String(n).padStart(2, "0")}`);
}
function isChapExplicitlyLocked(root, stem) {
  const a = csActs.get(`${root}/${stem}`);
  return !!(a && a.lockTs > a.unlockTs);
}
function getStudiedChapOrder(root, now = Date.now()) {
  if (root !== "consama") return [];
  const meta = csIndexMeta[root] || {};
  const abMap = meta.ab || {};
  const validSet = Array.isArray(meta.order) && meta.order.length ? new Set(meta.order) : null;
  const out = [];
  const seen = new Set();
  const add = (stem) => {
    if (!stem || seen.has(stem) || stem === "c00" || stem === "c20") return;
    if (validSet && !validSet.has(stem)) return;
    if ((Number(abMap[stem]) || 0) <= 0) return;
    if (isChapExplicitlyLocked(root, stem)) return;
    seen.add(stem);
    out.push(stem);
  };
  for (const s of CS_ZAIRI_INITIAL_QUEUE) add(s);
  for (const s of readQuizStudiedStems()) add(s);
  for (const s of (Array.isArray(meta.order) ? meta.order : [])) {
    if (getChapUnlockState(root, s, now).unlocked) add(s);
  }
  return out;
}
function isItemTouched(key) {
  const st = csStats.get(key);
  return !!(st && (st.n > 0 || st.seeded));
}
function findFirstUnseededSectionInCache(root, stem) {
  const secs = csSecMeta[`${root}/${stem}`];
  if (!Array.isArray(secs)) return null;
  for (const sec of secs) {
    const valid = (sec.items || []).filter((it) => !isCItem(root, stem, it.id));
    if (!valid.length) continue;
    const unseeded = valid.filter((it) => !isItemTouched(`${root}/${stem}#${it.id}`));
    if (unseeded.length) {
      return {
        stem,
        secId: sec.id,
        secTitle: sec.title || sec.id,
        items: unseeded,
        partial: unseeded.length < valid.length,
      };
    }
  }
  return { exhausted: true };
}
function pickNextSeedTarget(root, flow, now = Date.now()) {
  if (root !== "consama") return null;
  const studied = getStudiedChapOrder(root, now);
  const abMap = (csIndexMeta[root] && csIndexMeta[root].ab) || {};
  const inProgress = [];
  const untouched = [];
  for (const stem of studied) {
    const abTotal = Number(abMap[stem]) || 0;
    const touched = flow.abTouchedByChap.get(stem) || 0;
    if (touched >= abTotal) continue;
    if (touched > 0) inProgress.push(stem);
    else untouched.push(stem);
  }
  const ordered = inProgress.concat(untouched);
  for (const stem of ordered) {
    const res = findFirstUnseededSectionInCache(root, stem);
    if (res && res.exhausted) continue;
    if (res) return { ready: true, ...res };
    return { ready: false, stem };
  }
  return null;
}
async function prefetchSeedChap(root, stem) {
  if (!stem || csSeedFailedStems.has(stem)) return;
  const gen = ++csSeedFetchGen;
  try {
    const html = await getText(root, `${stem}.html`);
    const doc = new DOMParser().parseFromString(html, "text/html");
    extractDocSections(root, stem, doc);
    if (gen !== csSeedFetchGen) return;
    if (curRoute && curRoute.root === root && curRoute.relPath === "index.html") {
      renderConsamaIndex($("#kmain"), curRoute);
    }
  } catch {
    csSeedFailedStems.add(stem);
  }
}
function shortChapLabel(fullLabel, stem) {
  if (!fullLabel) return stem;
  const m = /^(第[０-９0-9]+章)\s*(.*)$/.exec(fullLabel.trim());
  if (!m) return fullLabel.length > 14 ? fullLabel.slice(0, 14) + "…" : fullLabel;
  const rest = m[2].trim();
  return rest.length > 10 ? `${m[1]} ${rest.slice(0, 10)}…` : `${m[1]} ${rest}`;
}
async function handleSeedNextSection(box, route, labels) {
  if (csSeedBusy) return;
  const root = route.root;
  const now = Date.now();
  csSeedBusy = true;
  const btn = box.querySelector("button.cs-rp-seed");
  if (btn) btn.disabled = true;
  try {
    let flow = getCsFlowState(root, now);
    let target = pickNextSeedTarget(root, flow, now);
    if (!target) {
      toast("追加できる既習の未登録節はありません");
      renderConsamaIndex(box, route);
      return;
    }
    let guard = 0;
    while (target && !target.ready && guard < 5) {
      guard++;
      try {
        const html = await getText(root, `${target.stem}.html`);
        const doc = new DOMParser().parseFromString(html, "text/html");
        extractDocSections(root, target.stem, doc);
        csSeedFailedStems.delete(target.stem);
      } catch {
        toast("オフライン未取得のため追加できません（オンライン時にお試しください）", 2600);
        return;
      }
      flow = getCsFlowState(root, Date.now());
      target = pickNextSeedTarget(root, flow, Date.now());
    }
    if (!target || !target.ready || !target.items.length) {
      toast("追加できる既習の未登録節はありません");
      renderConsamaIndex(box, route);
      return;
    }
    const entries = target.items.map((it) => ({
      i: `${root}/${target.stem}#${it.id}`,
      t: nextCsTs(),
      r: 3,
      p: it.imp || "B",
    }));
    const batch = appendCsEntries(entries, 5500);
    csQuotaCache = {};
    renderConsamaIndex(box, route);
    const chTxt = shortChapLabel(labels.get(target.stem) || target.stem, target.stem);
    showUndoToast(`${chTxt} ${target.secTitle}（${batch.length}論点）を復習候補に追加`, () => {
      undoCsEntries(batch, 1500);
      csQuotaCache = {};
      if (curRoute && curRoute.root === root && curRoute.relPath === "index.html") {
        renderConsamaIndex($("#kmain"), curRoute);
      }
      toast("追加を取り消しました", 1500);
    }, 5000);
  } finally {
    csSeedBusy = false;
    const b2 = $("#kmain") && $("#kmain").querySelector("button.cs-rp-seed");
    if (b2) b2.disabled = false;
  }
}
function getCsFlowState(root, now = Date.now()) {
  const d = dayStart(now);
  const quota = getCsQuotaState(root, now);
  const meta = csIndexMeta[root] || {};
  const abMap = meta.ab || {};
  const prefix = root + "/";

  // 苦手未定着（s===0 || lastHard）の期限到来数を算出（未実評価シードは含めない）
  let weakDueCount = 0;
  for (const key of quota.allDueOrdered) {
    const st = csStats.get(key);
    if (st && st.n > 0 && (st.s === 0 || st.lastHard)) weakDueCount++;
  }
  const brakeTriggered = weakDueCount > CS_BRAKE_WEAK_DUE || quota.overflowCount >= CS_BRAKE_OVERFLOW;
  const brakeBypassed = csBrakeBypassDay[root] === d;
  const brakeActive = brakeTriggered && !brakeBypassed;
  const newGoal = brakeActive ? CS_NEW_GOAL_SLOW : CS_NEW_GOAL_BASE;

  // 非C論点の章別集計：abLearned（実評価済 n>0）、abTouched（n>0 またはシード済）、abS2（s>=2）
  const abLearnedByChap = new Map();
  const abTouchedByChap = new Map();
  const abS2ByChap = new Map();
  let newTodayCount = 0;
  for (const [key, st] of csStats.entries()) {
    if (!key.startsWith(prefix)) continue;
    if (isCKey(key, st)) continue;
    const stem = stemOfKey(key);
    if (st.n > 0 || st.seeded) {
      abTouchedByChap.set(stem, (abTouchedByChap.get(stem) || 0) + 1);
    }
    if (!st.n) continue;
    abLearnedByChap.set(stem, (abLearnedByChap.get(stem) || 0) + 1);
    if ((st.s || 0) >= 2) abS2ByChap.set(stem, (abS2ByChap.get(stem) || 0) + 1);
    if (st.firstTs && dayStart(st.firstTs) === d) newTodayCount++;
  }

  const order = orderedStemsForRoot(root);
  let nextNew = null;
  let hasValidChap = false;
  let allChaptersRegistered = true;
  let pendingUnlockCount = 0;
  for (const stem of order) {
    if (stem === "c00") continue;
    const abTotal = Number(abMap[stem]) || 0;
    if (abTotal <= 0) continue;
    hasValidChap = true;
    const abTouched = abTouchedByChap.get(stem) || 0;
    if (abTouched < abTotal) allChaptersRegistered = false;
    const u = getChapUnlockState(root, stem, now);
    if (u.pendingTomorrow) pendingUnlockCount++;
    if (!nextNew && u.ready && abTouched < abTotal) {
      nextNew = { stem, abTotal, abLearned: abTouched, abRem: abTotal - abTouched };
    }
  }
  allChaptersRegistered = hasValidChap && allChaptersRegistered;

  // 短答アプリ検算（財理のみ）：進行中章を最優先、次に発火条件（全A・B実評価済＆s>=2 80%以上）達成章
  const checkQueue = [];
  if (root === "consama") {
    for (const stem of order) {
      if (CS_ZAIRI_NO_QUIZ.has(stem)) continue;
      const chNum = stemToChNum(stem);
      if (chNum == null) continue;
      const abTotal = Number(abMap[stem]) || 0;
      if (abTotal <= 0) continue;
      const abLearned = abLearnedByChap.get(stem) || 0;
      const abS2 = abS2ByChap.get(stem) || 0;
      const ca = getChapCheckAct(root, stem);
      if (ca.done) continue;
      const eligible = abLearned >= abTotal && (abS2 / abTotal) >= CS_CHECK_RATIO;
      if (!ca.inProgress && !eligible) continue;
      const prog = readQuizCheckProgress(chNum, ca.inProgress ? ca.qstartTs : 0, now);
      checkQueue.push({
        stem, chNum, abTotal, abS2, inProgress: ca.inProgress, qstartTs: ca.qstartTs,
        chapTotal: prog.chapTotal, chapDone: prog.chapDone, todayDone: prog.todayDone,
      });
    }
    checkQueue.sort((a, b) => (a.inProgress === b.inProgress ? 0 : (a.inProgress ? -1 : 1)));
  }

  const checkDailyLimit = allChaptersRegistered ? CS_CHECK_LIMIT_BOOST : CS_CHECK_LIMIT_BASE;
  const nextCheck = checkQueue.length ? checkQueue[0] : null;
  return {
    quota, weakDueCount, brakeTriggered, brakeActive, newGoal, newTodayCount,
    abLearnedByChap, abTouchedByChap, abS2ByChap, nextNew, allChaptersRegistered, pendingUnlockCount,
    checkQueue, nextCheck, checkDailyLimit,
  };
}
function findFirstUnseenABItemId(box, route) {
  if (!box || !route) return "";
  const items = box.querySelectorAll(".cs-item[id]");
  for (const it of items) {
    const mk = missKeyOf(route, it.id);
    if (isCKey(mk, csStats.get(mk)) || isEmptyMemoItem(it)) continue;
    const st = csStats.get(mk);
    if (!st || (!st.n && !st.seeded)) return it.id;
  }
  return "";
}
function consumePendingQuizDone(root) {
  if (root !== "consama") return;
  try {
    const stem = sessionStorage.getItem("kz.qdoneStem");
    if (!stem) return;
    sessionStorage.removeItem("kz.qdoneStem");
    if (!/^c\d{2}$/.test(stem)) return;
    const ca = getChapCheckAct(root, stem);
    if (!ca.done) {
      recordChapAct(root, stem, "qdone");
      toast(`${stem.toUpperCase()} の検算完了を記録しました`);
    }
  } catch {}
}

// ---------- コンサマ目次ページ（直列3ステップ・自動進行パネル・章バッジ） ----------
function readIndexChapLabels(box) {
  const labels = new Map();
  box.querySelectorAll("ul.idx li a").forEach((a) => {
    const href = a.getAttribute("href") || "";
    const m = /^([A-Za-z0-9_-]+)\.html/.exec(href);
    if (m) labels.set(m[1], (a.textContent || "").trim());
  });
  return labels;
}
function renderConsamaIndex(box, route) {
  if (!box) return;
  const root = route.root;
  syncIndexMetaFromDOM(box, root);
  consumePendingQuizDone(root);
  if (root === "consama") ensureQuizChMapLoaded();

  const now = Date.now();
  const flow = getCsFlowState(root, now);
  const quota = flow.quota;
  const labels = readIndexChapLabels(box);

  box.querySelectorAll(".cs-review-panel, .cs-idx-badges, .cs-idx-unlock").forEach((el) => el.remove());

  const panel = document.createElement("section");
  panel.className = "cs-review-panel gen";
  panel.setAttribute("aria-label", "今日の進め方");

  const head = document.createElement("div");
  head.className = "cs-rp-head";
  const title = document.createElement("span");
  title.className = "cs-rp-title";
  title.textContent = "🎯 今日の進め方";

  const controls = document.createElement("span");
  controls.className = "cs-rp-controls";
  const syncBtn = document.createElement("button");
  syncBtn.id = "cs-sync-status";
  syncBtn.className = "cs-rp-sync";
  syncBtn.type = "button";
  syncBtn.textContent = csSyncLabel();
  syncBtn.onclick = () => runCsSync(true);

  const capSel = document.createElement("select");
  capSel.id = "cs-daily-cap";
  capSel.className = "cs-rp-cap";
  capSel.setAttribute("aria-label", "1日の復習上限");
  CS_DAILY_CAPS.forEach((n) => {
    const opt = document.createElement("option");
    opt.value = String(n);
    opt.textContent = `${n}論点/日`;
    if (n === csDailyCap) opt.selected = true;
    capSel.appendChild(opt);
  });
  capSel.onchange = () => {
    const val = Number(capSel.value);
    if (!CS_DAILY_CAPS.includes(val)) return;
    csDailyCap = val;
    csStore.set("kz.dailyCap", csDailyCap);
    csExtraCap[root] = 0;
    csQuotaCache = {};
    renderConsamaIndex(box, route);
  };

  controls.append(syncBtn, capSel);
  head.append(title, controls);
  panel.appendChild(head);

  const step1Pending = quota.remainingSet.size > 0;
  const step2TargetExists = !!flow.nextNew;
  const step2Done = flow.newTodayCount >= flow.newGoal;
  const step2Pending = !step2Done && step2TargetExists;

  // --- Step 1：今日の復習（交互出題） ---
  const s1 = document.createElement("div");
  s1.className = "cs-step" + (step1Pending ? " is-active" : " is-done");
  if (step1Pending) {
    const sum = document.createElement("p");
    sum.className = "cs-rp-sum";
    const seedTxt = quota.pendingSeedCount > 0 ? `（うち初回 ${quota.pendingSeedCount}）` : "";
    sum.textContent = `① 復習：残り ${quota.remainingSet.size} / ${quota.quotaList.length} 論点${seedTxt}` + (quota.overflowCount > 0 ? `（ほか期限到来 +${quota.overflowCount}）` : "");
    s1.appendChild(sum);

    const startBtn = document.createElement("button");
    startBtn.type = "button";
    startBtn.className = "cs-rp-start";
    startBtn.textContent = `▶ ① 今日の復習を始める（交互出題・残り${quota.remainingSet.size}）`;
    startBtn.onclick = () => { location.hash = `${root}/review`; };
    s1.appendChild(startBtn);

    if (quota.sortedChaps.length) {
      const det = document.createElement("details");
      det.className = "cs-rp-details";
      const sm = document.createElement("summary");
      sm.textContent = `章ごとの内訳（${quota.sortedChaps.length}章）`;
      det.appendChild(sm);
      const list = document.createElement("ul");
      list.className = "cs-rp-list";
      quota.sortedChaps.forEach((ch) => {
        const li = document.createElement("li");
        const a = document.createElement("button");
        a.type = "button";
        a.className = "cs-rp-chap";
        const name = document.createElement("span");
        name.className = "cs-rp-chap-name";
        name.textContent = labels.get(ch.stem) || ch.stem;
        const cnt = document.createElement("span");
        cnt.className = "cs-rp-chap-cnt";
        cnt.textContent = `今日 ${ch.count}`;
        a.append(name, cnt);
        a.onclick = () => {
          try { sessionStorage.setItem("kz.startDue", "1"); } catch {}
          location.hash = `${root}/${ch.stem}`;
        };
        li.appendChild(a);
        list.appendChild(li);
      });
      det.appendChild(list);
      s1.appendChild(det);
    }
  } else {
    const doneRow = document.createElement("div");
    doneRow.className = "cs-step-done-row";
    const done = document.createElement("span");
    done.textContent = quota.learnedCount > 0
      ? `✓ ① 今日の復習は完了（本日 ${quota.doneTodayCount} 論点）`
      : "✓ ① 今日の復習なし（まだ登録論点がありません）";
    doneRow.appendChild(done);
    if (quota.overflowCount > 0) {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "cs-step-subbtn";
      moreBtn.textContent = `+10論点追加（残+${quota.overflowCount}）`;
      moreBtn.onclick = () => {
        csExtraCap[root] = (csExtraCap[root] || 0) + 10;
        csQuotaCache = {};
        renderConsamaIndex(box, route);
      };
      doneRow.appendChild(moreBtn);
    }
    s1.appendChild(doneRow);
  }

  // --- 既習範囲ワンタップ1節追加（財理コンサマのみ・常時操作可） ---
  if (root === "consama") {
    const seedTarget = pickNextSeedTarget(root, flow, now);
    const seedWrap = document.createElement("div");
    seedWrap.className = "cs-seed-wrap";
    if (seedTarget) {
      const seedBtn = document.createElement("button");
      seedBtn.type = "button";
      seedBtn.className = "cs-rp-seed";
      seedBtn.disabled = csSeedBusy;
      const chShort = shortChapLabel(labels.get(seedTarget.stem) || seedTarget.stem, seedTarget.stem);
      if (seedTarget.ready) {
        const cntLabel = `${seedTarget.partial ? "残" : ""}${seedTarget.items.length}論点`;
        seedBtn.textContent = `＋ 既習から1節を復習候補に追加（次：${chShort} ${seedTarget.secTitle}・${cntLabel}）`;
      } else {
        seedBtn.textContent = `＋ 既習から1節を復習候補に追加（次：${chShort}・取得して追加）`;
        if (!csSeedFailedStems.has(seedTarget.stem)) prefetchSeedChap(root, seedTarget.stem);
      }
      seedBtn.onclick = () => handleSeedNextSection(box, route, labels);
      seedWrap.appendChild(seedBtn);
      if (quota.remainingSet.size >= quota.cap || quota.totalUnratedSeedCount >= 15) {
        const hint = document.createElement("p");
        hint.className = "cs-seed-hint";
        hint.textContent = `※現在 復習残り ${quota.remainingSet.size} 論点` + (quota.totalUnratedSeedCount > 0 ? `（初回待機 ${quota.totalUnratedSeedCount} 論点）` : "");
        seedWrap.appendChild(hint);
      }
    } else {
      const doneSeed = document.createElement("p");
      doneSeed.className = "cs-seed-hint";
      doneSeed.textContent = "✓ 既習範囲の全節を復習候補へ追加済み";
      seedWrap.appendChild(doneSeed);
    }
    s1.appendChild(seedWrap);
  }
  panel.appendChild(s1);

  // --- Step 2：今日の新規投入 ---
  const s2 = document.createElement("div");
  const s2Active = !step1Pending && step2Pending;
  s2.className = "cs-step" + (step1Pending ? " is-locked" : (s2Active ? " is-active" : " is-done"));
  if (step1Pending) {
    const lockP = document.createElement("p");
    lockP.className = "cs-step-lock";
    if (step2Done) lockP.textContent = `✓ ② 今日の新規は完了（${flow.newTodayCount} / ${flow.newGoal} 論点）`;
    else if (flow.nextNew) lockP.textContent = `🔒 ② ①完了後に開始：新規 ${labels.get(flow.nextNew.stem) || flow.nextNew.stem}（目標 ${flow.newGoal}論点）`;
    else lockP.textContent = "🔒 ② 対象の新規章なし";
    s2.appendChild(lockP);
  } else if (step2Done) {
    const doneRow = document.createElement("div");
    doneRow.className = "cs-step-done-row";
    const sp = document.createElement("span");
    sp.textContent = `✓ ② 今日の新規は完了（本日 ${flow.newTodayCount} / ${flow.newGoal} 論点）`;
    doneRow.appendChild(sp);
    if (flow.brakeActive) {
      const ov = document.createElement("button");
      ov.type = "button";
      ov.className = "cs-step-subbtn";
      ov.textContent = "12論点まで進める";
      ov.onclick = () => { csBrakeBypassDay[root] = dayStart(Date.now()); renderConsamaIndex(box, route); };
      doneRow.appendChild(ov);
    }
    s2.appendChild(doneRow);
  } else if (flow.nextNew) {
    const nn = flow.nextNew;
    const chLabel = labels.get(nn.stem) || nn.stem;
    const sum = document.createElement("p");
    sum.className = "cs-rp-sum";
    sum.textContent = `② 新規：本日 ${flow.newTodayCount} / ${flow.newGoal} 論点（この章あと ${nn.abRem} 論点）`;
    s2.appendChild(sum);
    if (flow.brakeActive) {
      const note = document.createElement("div");
      note.className = "cs-step-brake";
      const sp = document.createElement("span");
      sp.textContent = `復習滞留中のため目標を ${CS_NEW_GOAL_SLOW} 論点へ自動減速中`;
      const ov = document.createElement("button");
      ov.type = "button";
      ov.className = "cs-step-subbtn";
      ov.textContent = "12論点に戻す";
      ov.onclick = () => { csBrakeBypassDay[root] = dayStart(Date.now()); renderConsamaIndex(box, route); };
      note.append(sp, ov);
      s2.appendChild(note);
    }
    const newBtn = document.createElement("button");
    newBtn.type = "button";
    newBtn.className = "cs-rp-start cs-rp-new";
    newBtn.textContent = `➕ ② 今日の新規を始める：${chLabel}`;
    newBtn.onclick = () => {
      try { sessionStorage.setItem("kz.startNew", "1"); } catch {}
      location.hash = `${root}/${nn.stem}`;
    };
    s2.appendChild(newBtn);
  } else {
    const emptyP = document.createElement("p");
    emptyP.className = "cs-step-lock";
    if (quota.totalUnratedSeedCount > 0) {
      emptyP.textContent = `✓ ② 新規待ちなし（復習キューに初回待機 ${quota.totalUnratedSeedCount} 論点あり）`;
    } else if (flow.allChaptersRegistered) {
      emptyP.textContent = "✓ ② 全章のA・B論点が登録済みです";
    } else if (flow.pendingUnlockCount > 0) {
      emptyP.textContent = `✓ ② 本日の新規章なし（本日解放した ${flow.pendingUnlockCount} 章は明日から自動で出題されます）`;
    } else {
      emptyP.textContent = "② 新規待ちなし：講義・ノートを読み終えた章を下の目次で「解放」すると翌日から自動出題されます";
    }
    s2.appendChild(emptyP);
  }
  panel.appendChild(s2);

  // --- Step 3：短答アプリ検算（財理のみ） ---
  if (root === "consama") {
    const nc = flow.nextCheck;
    const s3 = document.createElement("div");
    const lockedByPrior = step1Pending || step2Pending;
    const todayCheckDone = nc && nc.todayDone >= flow.checkDailyLimit;
    const chapCheckComplete = nc && nc.chapTotal != null && nc.chapTotal > 0 && nc.chapDone >= nc.chapTotal;
    const s3Active = !lockedByPrior && !!nc && (!todayCheckDone || chapCheckComplete);
    s3.className = "cs-step" + (lockedByPrior ? " is-locked" : (s3Active ? " is-active" : " is-done"));

    if (lockedByPrior) {
      const lockP = document.createElement("p");
      lockP.className = "cs-step-lock";
      if (nc) {
        const chLabel = labels.get(nc.stem) || nc.stem;
        lockP.textContent = `🔒 ③ ①②完了後に開始：短答アプリ検算 ${chLabel}（目安 ${flow.checkDailyLimit}問）`;
      } else {
        lockP.textContent = "🔒 ③ 短答アプリ検算待ちなし（章のA・B 80%が s>=2 到達で自動出現）";
      }
      s3.appendChild(lockP);
    } else if (!nc) {
      const doneP = document.createElement("p");
      doneP.className = "cs-step-lock";
      doneP.textContent = "✓ ③ 検算待ちの章はありません（定着した章から自動で出現します）";
      s3.appendChild(doneP);
    } else {
      const chLabel = labels.get(nc.stem) || nc.stem;
      const progTxt = nc.chapTotal != null ? `${nc.chapDone}/${nc.chapTotal}問` : `${nc.chapDone}問済`;
      if (chapCheckComplete) {
        const sum = document.createElement("p");
        sum.className = "cs-rp-sum";
        sum.textContent = `③ 短答アプリ検算：${chLabel}（全${nc.chapTotal}問 解答済）`;
        const finBtn = document.createElement("button");
        finBtn.type = "button";
        finBtn.className = "cs-rp-start cs-rp-ok";
        finBtn.textContent = `✓ ③ ${chLabel} の検算完了を記録する`;
        finBtn.onclick = () => {
          recordChapAct(root, nc.stem, "qdone");
          toast("検算完了を記録しました");
          renderConsamaIndex(box, route);
        };
        s3.append(sum, finBtn);
      } else if (todayCheckDone) {
        const doneRow = document.createElement("div");
        doneRow.className = "cs-step-done-row";
        const sp = document.createElement("span");
        sp.textContent = `✓ ③ 今日の検算は完了（本日 ${nc.todayDone}問・${chLabel} ${progTxt}）`;
        const contBtn = document.createElement("button");
        contBtn.type = "button";
        contBtn.className = "cs-step-subbtn";
        contBtn.textContent = "続けて解く";
        contBtn.onclick = () => launchQuizCheck(root, nc, flow.checkDailyLimit);
        const markBtn = document.createElement("button");
        markBtn.type = "button";
        markBtn.className = "cs-step-subbtn";
        markBtn.textContent = "検算済にする";
        markBtn.onclick = () => {
          recordChapAct(root, nc.stem, "qdone");
          toast("検算完了を記録しました");
          renderConsamaIndex(box, route);
        };
        doneRow.append(sp, contBtn, markBtn);
        s3.appendChild(doneRow);
      } else {
        const remToday = Math.max(1, flow.checkDailyLimit - nc.todayDone);
        const sum = document.createElement("p");
        sum.className = "cs-rp-sum";
        sum.textContent = `③ 短答アプリ検算：${chLabel}（章進捗 ${progTxt}・今日あと ${remToday}問）`;
        const chkBtn = document.createElement("button");
        chkBtn.type = "button";
        chkBtn.className = "cs-rp-start cs-rp-check";
        chkBtn.textContent = `🔍 ③ 短答アプリ検算を始める（今日あと${remToday}問）`;
        chkBtn.onclick = () => launchQuizCheck(root, nc, flow.checkDailyLimit);
        const subRow = document.createElement("div");
        subRow.className = "cs-step-subrow";
        const queueHint = document.createElement("span");
        queueHint.className = "cs-step-hint";
        queueHint.textContent = flow.checkQueue.length > 1 ? `ほか検算待ち ${flow.checkQueue.length - 1} 章` : "時間がない日は②までで終了してOK";
        const markBtn = document.createElement("button");
        markBtn.type = "button";
        markBtn.className = "cs-step-subbtn";
        markBtn.textContent = "✓ 検算済にする";
        markBtn.title = "別端末で完了した場合などに手動で完了にします";
        markBtn.onclick = () => {
          recordChapAct(root, nc.stem, "qdone");
          toast("検算完了を記録しました");
          renderConsamaIndex(box, route);
        };
        subRow.append(queueHint, markBtn);
        s3.append(sum, chkBtn, subRow);
      }
    }
    panel.appendChild(s3);
  }

  // 全ステップ完了バナー
  const ncDonePendingRecord = flow.nextCheck && flow.nextCheck.chapTotal != null && flow.nextCheck.chapTotal > 0 && flow.nextCheck.chapDone >= flow.nextCheck.chapTotal;
  const allDoneToday = !step1Pending && !step2Pending && (root !== "consama" || !flow.nextCheck || (flow.nextCheck.todayDone >= flow.checkDailyLimit && !ncDonePendingRecord));
  if (allDoneToday && (quota.doneTodayCount > 0 || flow.newTodayCount > 0 || (flow.nextCheck && flow.nextCheck.todayDone > 0))) {
    const fin = document.createElement("p");
    fin.className = "cs-rp-alldone";
    fin.textContent = "🎉 今日のタスクはすべて完了しました！";
    panel.appendChild(fin);
  }

  const nav = box.querySelector("nav.cs-root-nav");
  if (nav) nav.after(panel);
  else {
    const h1 = box.querySelector("h1");
    if (h1) h1.after(panel);
    else box.prepend(panel);
  }

  // 各章行へバッジ＆1タップ解放トグルを追加
  box.querySelectorAll("ul.idx li").forEach((li) => {
    const a = li.querySelector("a");
    if (!a) return;
    const m = /^([A-Za-z0-9_-]+)\.html/.exec(a.getAttribute("href") || "");
    if (!m) return;
    const stem = m[1];
    const dueInfo = quota.remainingByChap.get(stem);
    const dueCnt = dueInfo ? dueInfo.count : 0;
    const abLearned = flow.abLearnedByChap.get(stem) || 0;
    const abTouched = flow.abTouchedByChap.get(stem) || 0;
    const abSeedWait = Math.max(0, abTouched - abLearned);
    const abTotal = Number(li.dataset.ab) || 0;
    const ca = root === "consama" ? getChapCheckAct(root, stem) : { done: false };
    const u = getChapUnlockState(root, stem, now);

    const wrap = document.createElement("span");
    wrap.className = "cs-idx-badges gen";
    if (dueCnt > 0) {
      const b = document.createElement("span");
      b.className = "cs-idx-due";
      b.textContent = `今日 ${dueCnt}`;
      wrap.appendChild(b);
    }
    if (abSeedWait > 0 && dueCnt === 0) {
      const b = document.createElement("span");
      b.className = "cs-idx-seed";
      b.textContent = `初回待 ${abSeedWait}`;
      wrap.appendChild(b);
    }
    if (abLearned > 0) {
      const b = document.createElement("span");
      b.className = "cs-idx-learned";
      b.textContent = abTotal > 0 ? `${abLearned}/${abTotal}` : `済 ${abLearned}`;
      wrap.appendChild(b);
    }
    if (ca.done) {
      const b = document.createElement("span");
      b.className = "cs-idx-qdone";
      b.textContent = "検算済";
      wrap.appendChild(b);
    }
    if (stem !== "c00" && abTotal > 0 && abLearned < abTotal && !isInitialUnlockedChap(root, stem)) {
      const ub = document.createElement("button");
      ub.type = "button";
      ub.className = "cs-idx-unlock gen" + (u.unlocked ? " on" : "");
      ub.textContent = u.pendingTomorrow ? "明日から" : (u.unlocked ? "解放済" : "解放");
      ub.title = u.unlocked ? "タップで未習に戻す" : "講義・ノート読了後にタップ（翌日から自動出題）";
      ub.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (u.unlocked) {
          recordChapAct(root, stem, "lock");
          toast("未習に戻しました");
        } else {
          recordChapAct(root, stem, "unlock");
          toast("解放しました（明日から自動で②新規に出ます）", 2200);
        }
        renderConsamaIndex(box, route);
      };
      wrap.appendChild(ub);
    }

    if (wrap.childElementCount > 0) {
      const cntEl = li.querySelector(".cnt");
      if (cntEl) cntEl.before(wrap);
      else li.appendChild(wrap);
    }
  });
}
function launchQuizCheck(root, nc, dailyLimit) {
  let since = nc.inProgress ? nc.qstartTs : 0;
  if (!since) {
    const entry = recordChapAct(root, nc.stem, "qstart");
    since = entry ? entry.t : Date.now();
  }
  location.href = `./#check=${nc.chNum}&since=${since}&limit=${dailyLimit}`;
}

// ---------- 交互出題・自動漸減・同セッション再確認（#consama/review） ----------
const recheckKeyOf = (root) => `kz.recheck.${root}`;
function loadRecheckPending(root) {
  try {
    const raw = sessionStorage.getItem(recheckKeyOf(root));
    if (!raw) return [];
    const obj = JSON.parse(raw);
    if (!obj || obj.d !== dayStart(Date.now()) || !Array.isArray(obj.keys)) return [];
    return obj.keys.filter((k) => typeof k === "string" && k.startsWith(root + "/"));
  } catch { return []; }
}
function saveRecheckPending(root, keys) {
  try {
    const uniq = [...new Set(keys)];
    sessionStorage.setItem(recheckKeyOf(root), JSON.stringify({ d: dayStart(Date.now()), keys: uniq }));
  } catch {}
}
function addRecheckPending(root, key) {
  const cur = loadRecheckPending(root);
  if (!cur.includes(key)) { cur.push(key); saveRecheckPending(root, cur); }
}
function removeRecheckPending(root, key) {
  saveRecheckPending(root, loadRecheckPending(root).filter((k) => k !== key));
}
function hashCssText(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
function addAllBlkClasses(item) {
  item.querySelectorAll("p, li, .kakomi, tbody tr, figure.zh").forEach((el) => {
    if (el.closest(".item-head") || el.closest(".cs-gap-basis")) return;
    if (el.tagName === "P" && el.closest(".kakomi, li, td, th, figure.zh")) return;
    if (el.tagName === "LI" && el.closest("figure.zh")) return;
    el.classList.add("cs-all-blk");
  });
}

async function startConsamaReview(route, gen = showGen) {
  const box = $("#kmain");
  box.innerHTML = '<p class="kmute">今日の復習キューを読み込み中…</p>';
  const root = route.root;
  csRevRoot = root;
  csRevQueue = [];
  csRevHistory = [];
  csRevStats = { ok: 0, hard: 0, fail: 0, recheckDone: 0 };
  csRevSkippedChaps = 0;
  csRevStyles = [];

  if (!csNoteLinks[root]) {
    try {
      const nlText = await getText(root, "note_links.json", "application/json; charset=utf-8");
      const parsed = JSON.parse(nlText);
      csNoteLinks[root] = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch { csNoteLinks[root] = {}; }
    if (gen !== showGen) return;
  }

  const quota = getCsQuotaState(root);
  const recheckSaved = loadRecheckPending(root);
  const targetKeys = [...quota.remainingSet];
  const recheckOnlyKeys = recheckSaved.filter((k) => !quota.remainingSet.has(k));
  const allNeededKeys = targetKeys.concat(recheckOnlyKeys);

  if (!allNeededKeys.length) {
    renderReviewComplete(box, route);
    return;
  }

  const stems = [...new Set(allNeededKeys.map(stemOfKey).filter(Boolean))];
  const chapDocs = new Map();
  const failedStems = new Set();
  await Promise.allSettled(stems.map(async (stem) => {
    try {
      const html = await getText(root, `${stem}.html`);
      const doc = new DOMParser().parseFromString(html, "text/html");
      extractDocImps(root, stem, doc);
      chapDocs.set(stem, doc);
    } catch {
      failedStems.add(stem);
    }
  }));
  if (gen !== showGen) return;
  csRevSkippedChaps = failedStems.size;

  // 未取得章があった場合、キャッシュ済みの次順位期限到来分で不足枠を補充
  const loadedTargetKeys = targetKeys.filter((k) => chapDocs.has(stemOfKey(k)));
  if (failedStems.size > 0 && loadedTargetKeys.length < targetKeys.length) {
    const used = new Set(loadedTargetKeys);
    for (const cand of quota.allDueOrdered) {
      if (loadedTargetKeys.length >= quota.cap) break;
      if (used.has(cand) || csDoneToday.has(cand)) continue;
      const st = stemOfKey(cand);
      if (failedStems.has(st)) continue;
      if (!chapDocs.has(st)) {
        const hit = await fromCache(cacheKeyOf(root, `${st}.html`));
        if (gen !== showGen) return;
        if (!hit) continue;
        try {
          const doc = new DOMParser().parseFromString(await hit.text(), "text/html");
          if (gen !== showGen) return;
          extractDocImps(root, st, doc);
          chapDocs.set(st, doc);
        } catch { continue; }
      }
      loadedTargetKeys.push(cand);
      used.add(cand);
    }
  }
  if (gen !== showGen) return;

  // スタイル重複排除収集（ハッシュ単位）
  const seenStyleHash = new Set();
  for (const doc of chapDocs.values()) {
    doc.querySelectorAll("style").forEach((stEl) => {
      const css = (stEl.textContent || "").trim();
      if (!css) return;
      const h = hashCssText(css);
      if (!seenStyleHash.has(h)) { seenStyleHash.add(h); csRevStyles.push(css); }
    });
  }

  const ordered = interleaveKeys(loadedTargetKeys, quota.scoreMap);
  const buildQueueItem = (key, isRecheck) => {
    const stem = stemOfKey(key);
    const hashPos = key.indexOf("#");
    const itemId = hashPos >= 0 ? key.slice(hashPos + 1) : "";
    const doc = chapDocs.get(stem);
    if (!doc || !itemId) return null;
    const rawEl = doc.getElementById(itemId);
    if (!rawEl) return null;
    const clone = rawEl.cloneNode(true);
    const sec = rawEl.closest("section.cs-sec[id]");
    const secId = sec ? sec.id : "";
    const h2 = sec && sec.querySelector(":scope > h2");
    const secTitleEl = h2 && h2.querySelector(".sec-title-text");
    const secBadgeEl = h2 && h2.querySelector(".sec-badge");
    const secTitle = h2 ? `${secBadgeEl ? secBadgeEl.textContent + " " : ""}${secTitleEl ? secTitleEl.textContent : h2.textContent}`.trim() : "";
    const h1 = doc.querySelector("h1");
    const chapTitle = h1 ? (h1.textContent || "").trim() : stem;
    const st = csStats.get(key);
    const imp = getItemImp(key, st);
    return {
      key, root, stem, itemId, secId, chapTitle, secTitle, imp,
      s: st ? (st.s || 0) : 0,
      w: st ? (st.w || 0) : 0,
      h: st ? (st.h || 0) : 0,
      isSeededFirst: !!(st && st.seeded && !st.n),
      clone,
      isRecheck: !!isRecheck,
      requeuedOnce: !!isRecheck,
    };
  };

  csRevQueue = ordered.map((k) => buildQueueItem(k, false)).filter(Boolean);
  for (const k of recheckOnlyKeys) {
    if (chapDocs.has(stemOfKey(k))) {
      const qi = buildQueueItem(k, true);
      if (qi) csRevQueue.push(qi);
    }
  }

  if (!csRevQueue.length) {
    renderReviewComplete(box, route);
    return;
  }
  renderReviewCard(box, route);
}

function renderReviewComplete(box, route) {
  if (csbarEl) csbarEl.classList.remove("on");
  box.removeAttribute("data-cs-mode");
  box.removeAttribute("data-cs-filter");
  box.textContent = "";
  const quota = getCsQuotaState(route.root);
  const doneCard = document.createElement("div");
  doneCard.className = "cs-rev-done gen";
  const h = document.createElement("h2");
  h.textContent = "🎉 今日の復習完了！";
  const p = document.createElement("p");
  const total = csRevStats.ok + csRevStats.hard + csRevStats.fail;
  p.textContent = total > 0
    ? `処理 ${total} 論点（○ ${csRevStats.ok} / △ ${csRevStats.hard} / × ${csRevStats.fail}${csRevStats.recheckDone ? `・再確認 ${csRevStats.recheckDone}` : ""}）`
    : `本日処理済み ${quota.doneTodayCount} 論点`;
  doneCard.append(h, p);

  if (csRevSkippedChaps > 0) {
    const warn = document.createElement("p");
    warn.className = "cs-rev-warn";
    warn.textContent = `※オフライン未取得の ${csRevSkippedChaps} 章はスキップしました。オンライン時に再開できます。`;
    doneCard.appendChild(warn);
  }

  const actions = document.createElement("div");
  actions.className = "cs-rev-done-actions";
  if (quota.overflowCount > 0) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "cs-rp-start";
    more.textContent = `さらに10論点続ける（ほか期限到来 +${quota.overflowCount}）`;
    more.onclick = () => {
      csExtraCap[route.root] = (csExtraCap[route.root] || 0) + 10;
      csQuotaCache = {};
      startConsamaReview(route);
    };
    actions.appendChild(more);
  }
  const home = document.createElement("button");
  home.type = "button";
  home.className = "cs-rp-more";
  home.textContent = "目次へ戻る";
  home.onclick = () => { location.hash = route.root; };
  actions.appendChild(home);
  if (csRevHistory.length > 0) {
    const undoLast = document.createElement("button");
    undoLast.type = "button";
    undoLast.className = "cs-rev-undo";
    undoLast.textContent = "↩ 最後の評価を戻す";
    undoLast.onclick = () => handleReviewUndo(box, route);
    actions.appendChild(undoLast);
  }
  doneCard.appendChild(actions);
  box.appendChild(doneCard);
}

function renderReviewCard(box, route) {
  if (!csRevQueue.length) {
    renderReviewComplete(box, route);
    return;
  }
  const item = csRevQueue[0];
  csRevCtxShown = !csHideCtx;
  csMode = csAutoModeFor(item.s);

  box.textContent = "";
  box.dataset.csMode = csMode;
  box.dataset.csFilter = "review";

  // 必要な図用 <style> を #kmain 内のみへ注入（画面遷移で自動破棄・他画面非汚染）
  csRevStyles.forEach((css) => {
    const stEl = document.createElement("style");
    stEl.className = "gen cs-rev-style";
    stEl.textContent = css;
    box.appendChild(stEl);
  });

  if (csRevSkippedChaps > 0) {
    const banner = document.createElement("div");
    banner.className = "cs-rev-offline gen";
    banner.textContent = `オフライン未取得の ${csRevSkippedChaps} 章をスキップし、取得済み章から出題しています`;
    box.appendChild(banner);
  }

  // 進捗・メタ情報バー
  const top = document.createElement("div");
  top.className = "cs-rev-top gen";
  const prog = document.createElement("span");
  prog.className = "cs-rev-prog";
  const recheckCount = csRevQueue.filter((q) => q.isRecheck).length;
  prog.textContent = `残り ${csRevQueue.length} 論点` + (recheckCount ? `（再確認 ${recheckCount}）` : "");
  const chips = document.createElement("span");
  chips.className = "cs-rev-chips";
  if (item.isRecheck) {
    const rc = document.createElement("span");
    rc.className = "cs-rev-chip cs-chip-recheck";
    rc.textContent = "🔁 再確認";
    chips.appendChild(rc);
  }
  const ic = document.createElement("span");
  ic.className = `cs-rev-chip cs-chip-imp-${item.imp}`;
  ic.textContent = `〔${item.imp}〕`;
  const pc = document.createElement("span");
  pc.className = item.isSeededFirst ? "cs-rev-chip cs-chip-seed" : "cs-rev-chip";
  pc.textContent = item.isSeededFirst ? "初回" : (item.s >= 2 ? `定着 s=${item.s}` : `習得 s=${item.s}`);
  chips.append(ic, pc);
  if (item.w > 0) {
    const wc = document.createElement("span");
    wc.className = "cs-rev-chip cs-chip-miss";
    wc.textContent = `×${item.w}`;
    chips.appendChild(wc);
  }
  top.append(prog, chips);
  box.appendChild(top);

  // 章・節コンテキスト（既定で隠す：Delayed Cue-Only JOL）
  const ctxWrap = document.createElement("div");
  ctxWrap.className = "cs-rev-ctx gen";
  const renderCtx = () => {
    ctxWrap.textContent = "";
    if (!csRevCtxShown) {
      const hideBtn = document.createElement("button");
      hideBtn.type = "button";
      hideBtn.className = "cs-rev-ctx-hide";
      hideBtn.textContent = "章・節を隠しています（タップで表示）";
      hideBtn.onclick = () => { csRevCtxShown = true; renderCtx(); };
      ctxWrap.appendChild(hideBtn);
      return;
    }
    const line = document.createElement("div");
    line.className = "cs-rev-ctx-text";
    line.textContent = item.secTitle ? `${item.chapTitle} / ${item.secTitle}` : item.chapTitle;
    const links = document.createElement("div");
    links.className = "cs-rev-ctx-links";
    const chBtn = document.createElement("button");
    chBtn.type = "button";
    chBtn.className = "cs-rev-link";
    chBtn.textContent = "📖 章で周辺確認";
    chBtn.onclick = () => {
      try { sessionStorage.setItem("tt.csJump", "1"); } catch {}
      location.hash = `${item.root}/${item.stem}/${item.itemId}`;
    };
    links.appendChild(chBtn);
    const nMap = csNoteLinks[item.root];
    const nUrl = nMap && safeNotionUrl((item.secId && nMap[`${item.stem}/${item.secId}`]) || nMap[item.stem]);
    if (nUrl) {
      const na = document.createElement("a");
      na.className = "cs-rev-link";
      na.href = nUrl;
      na.target = "_blank";
      na.rel = "noopener noreferrer";
      na.textContent = "📝 ノート";
      links.appendChild(na);
    }
    ctxWrap.append(line, links);
  };
  renderCtx();
  box.appendChild(ctxWrap);

  // 本文カード
  const card = document.createElement("div");
  card.className = "cs-rev-card";
  const bodyNode = document.importNode(item.clone, true);
  bodyNode.removeAttribute("id");
  addAllBlkClasses(bodyNode);
  card.appendChild(bodyNode);
  card.querySelectorAll("figure.zh").forEach((fig) => {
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
  box.appendChild(card);

  // 評価アクション群
  const actions = document.createElement("div");
  actions.className = "cs-rev-actions gen";
  if (item.isRecheck) {
    const row = document.createElement("div");
    row.className = "cs-rev-btns cs-rev-btns-2";
    const failBtn = document.createElement("button");
    failBtn.type = "button";
    failBtn.className = "cs-ev-btn cs-ev-fail";
    failBtn.textContent = "× まだ曖昧";
    const subF = document.createElement("small"); subF.textContent = "2日後へ（終了）"; failBtn.appendChild(subF);
    failBtn.onclick = () => handleReviewRecheck(box, route, item, false);

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "cs-ev-btn cs-ev-ok";
    okBtn.textContent = "✓ 思い出せた";
    const subO = document.createElement("small"); subO.textContent = "2日後復帰で完了"; okBtn.appendChild(subO);
    okBtn.onclick = () => handleReviewRecheck(box, route, item, true);
    row.append(failBtn, okBtn);
    actions.appendChild(row);
  } else {
    const row = document.createElement("div");
    row.className = "cs-rev-btns cs-rev-btns-3";
    const bFail = document.createElement("button");
    bFail.type = "button";
    bFail.className = "cs-ev-btn cs-ev-fail";
    bFail.textContent = "× できず";
    const sF = document.createElement("small"); sF.textContent = "2日後+再確認"; bFail.appendChild(sF);
    bFail.onclick = () => handleReviewEval(box, route, item, 0);

    const bHard = document.createElement("button");
    bHard.type = "button";
    bHard.className = "cs-ev-btn cs-ev-hard";
    bHard.textContent = "△ 曖昧";
    const sH = document.createElement("small"); sH.textContent = "4日後"; bHard.appendChild(sH);
    bHard.onclick = () => handleReviewEval(box, route, item, 2);

    const bOk = document.createElement("button");
    bOk.type = "button";
    bOk.className = "cs-ev-btn cs-ev-ok";
    bOk.textContent = "○ 完璧";
    const nextIv = csTargetInterval({ s: item.s + 1, lastHard: false }, item.imp, Date.now());
    const sO = document.createElement("small"); sO.textContent = `${nextIv}日後`; bOk.appendChild(sO);
    bOk.onclick = () => handleReviewEval(box, route, item, 1);
    row.append(bFail, bHard, bOk);
    actions.appendChild(row);
  }

  const subRow = document.createElement("div");
  subRow.className = "cs-rev-subrow";
  const undoBtn = document.createElement("button");
  undoBtn.type = "button";
  undoBtn.className = "cs-rev-undo";
  undoBtn.textContent = "↩ 1つ戻す";
  undoBtn.disabled = csRevHistory.length === 0;
  undoBtn.onclick = () => handleReviewUndo(box, route);
  const hint = document.createElement("span");
  hint.className = "cs-rev-modehint";
  hint.textContent = item.s >= 2 ? "定着期：全隠し自動" : "習得期：赤シート自動";
  subRow.append(undoBtn, hint);
  actions.appendChild(subRow);
  box.appendChild(actions);

  if (csbarEl) csbarEl.classList.add("on");
  syncReviewCsbar(box);
  window.scrollTo(0, 0);
}

function handleReviewEval(box, route, item, r) {
  csRevQueue.shift();
  const entry = { i: item.key, t: nextCsTs(), r, p: item.imp };
  appendCsEntries([entry], 1500);
  let recheckKey = null;
  if (r === 0) {
    csRevStats.fail++;
    if (!item.requeuedOnce) {
      const recheckItem = { ...item, isRecheck: true, requeuedOnce: true };
      const insertAt = Math.min(csRevQueue.length, 3);
      csRevQueue.splice(insertAt, 0, recheckItem);
      recheckKey = item.key;
      addRecheckPending(item.root, item.key);
    }
  } else if (r === 2) {
    csRevStats.hard++;
  } else {
    csRevStats.ok++;
  }
  csRevHistory.push({ type: "eval", item, entry, r, recheckKey });
  renderReviewCard(box, route);
}

function handleReviewRecheck(box, route, item, remembered) {
  csRevQueue.shift();
  removeRecheckPending(item.root, item.key);
  csRevStats.recheckDone++;
  csRevHistory.push({ type: "recheck", item, remembered });
  renderReviewCard(box, route);
}

function handleReviewUndo(box, route) {
  const act = csRevHistory.pop();
  if (!act) return;
  if (act.type === "eval") {
    undoCsEntries([act.entry], 1500);
    if (act.r === 0) csRevStats.fail = Math.max(0, csRevStats.fail - 1);
    else if (act.r === 2) csRevStats.hard = Math.max(0, csRevStats.hard - 1);
    else csRevStats.ok = Math.max(0, csRevStats.ok - 1);
    if (act.recheckKey) {
      const idx = csRevQueue.findIndex((q) => q.isRecheck && q.key === act.recheckKey);
      if (idx >= 0) csRevQueue.splice(idx, 1);
      removeRecheckPending(act.item.root, act.recheckKey);
    }
    csRevQueue.unshift(act.item);
  } else if (act.type === "recheck") {
    // ログには一切触れず、再確認カードのみ先頭へ戻す
    csRevStats.recheckDone = Math.max(0, csRevStats.recheckDone - 1);
    addRecheckPending(act.item.root, act.item.key);
    csRevQueue.unshift(act.item);
  }
  renderReviewCard(box, route);
  toast("1つ前に戻しました", 1400);
}

function syncReviewCsbar(box) {
  if (!csbarEl) return;
  box.dataset.csMode = csMode;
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
  const missBtn = $("#cs-miss-filter");
  if (missBtn) {
    missBtn.classList.remove("on", "on-lv2");
    missBtn.classList.toggle("on-due", csHideCtx);
    missBtn.textContent = csHideCtx ? "章名隠ON" : "章名表示";
  }
}

// ---------- コンサマ章描画（赤シート・SRS・間違い回数・一括完了・図ズーム） ----------
const missKeyOf = (route, itemId) => `${route.root}/${route.relPath.replace(/\.html$/, "")}#${itemId}`;

function isEligibleForBulkOk(mk, now = Date.now(), imp = null) {
  const rank = imp || getItemImp(mk, csStats.get(mk));
  if (rank === "C") return false;
  if (csDoneToday.has(mk)) return false;
  const st = csStats.get(mk);
  if (!st || !st.n) return true;
  return csReachRatio(st, mk, now) >= 1;
}
function runBulkOk(keys) {
  if (!keys.length) return;
  const entries = keys.map((i) => ({ i, t: nextCsTs(), r: 1, p: getItemImp(i, csStats.get(i)) }));
  const batch = appendCsEntries(entries, 5500);
  applyCsState();
  showUndoToast(`${batch.length}論点を○で記録しました`, () => {
    undoCsEntries(batch, 1500);
    applyCsState();
    toast("一括記録を取り消しました", 1500);
  }, 5000);
}

function renderConsamaChapter(box, route) {
  const stem = route.relPath.replace(/\.html$/, "");
  extractDocSections(route.root, stem, box);

  // 1. 節見出し（h2）へ 🔗 コピーボタン（ノートボタンは injectConsamaNoteLinks で差し込む）
  box.querySelectorAll("section.cs-sec[id] > h2").forEach((h2) => {
    const secId = h2.closest("section.cs-sec").id;
    const tools = document.createElement("span");
    tools.className = "cs-head-tools gen";
    tools.appendChild(button("🔗", "リンクをコピー", () => copy(linkTo(route, secId), "リンク")));
    h2.appendChild(tools);
  });

  // 2. 論点（.cs-item[id]、補完枠 aside.cs-gap.cs-item 含む）へ SRS ○/状態ピル・− / × N ボタン
  box.querySelectorAll(".cs-item[id]").forEach((item) => {
    const mk = missKeyOf(route, item.id);
    const imp = getItemImp(mk);
    item.dataset.imp = imp;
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

    const srsBtn = document.createElement("button");
    srsBtn.type = "button";
    srsBtn.className = "srs-btn gen";
    srsBtn.dataset.mk = mk;
    srsBtn.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (csTodayFailEntry.has(mk)) {
        toast("本日は × 記録済みです（取り消す場合は −）", 1800);
        return;
      }
      const hardToday = csTodayHardEntry.get(mk);
      if (hardToday) {
        undoCsEntries([hardToday], 1500);
        applyCsState();
        toast("本日の △ を取り消しました", 1500);
        return;
      }
      const okToday = csTodayOkEntry.get(mk);
      if (okToday) {
        undoCsEntries([okToday], 1500);
        applyCsState();
        toast("本日の ○ を取り消しました", 1500);
        return;
      }
      const st = csStats.get(mk);
      const isEarly = st && st.n > 0 && csReachRatio(st, mk, Date.now()) < 1;
      appendCsEntries([{ i: mk, t: nextCsTs(), r: 1, p: getItemImp(mk, st) }], 1500);
      applyCsState();
      toast(isEarly ? "期限前確認を記録（次回予定は維持）" : "○ を記録しました", 1600);
    };

    const decBtn = document.createElement("button");
    decBtn.type = "button";
    decBtn.className = "miss-dec gen";
    decBtn.textContent = "−";
    decBtn.setAttribute("aria-label", "間違い回数を1減らす");
    decBtn.title = "最新の × を1件取り消す";
    decBtn.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const st = csStats.get(mk);
      const targetEntry = st && st.lastFailEntry;
      if (!targetEntry) return;
      const isToday = dayStart(targetEntry.t) === dayStart(Date.now());
      const res = undoCsEntries([targetEntry], isToday ? 1500 : 5500);
      applyCsState();
      if (isToday) {
        toast("本日の × を取り消しました", 1500);
      } else {
        showUndoToast("過去の × を1件取り消しました", () => {
          restoreCsUndo(res);
          applyCsState();
          toast("取り消しを戻しました", 1500);
        }, 5000);
      }
    };

    const missBtn = document.createElement("button");
    missBtn.type = "button";
    missBtn.className = "miss-btn gen";
    missBtn.dataset.mk = mk;
    missBtn.setAttribute("aria-label", "間違い回数を1増やす");
    missBtn.title = "タップで × を記録（2日後復習へ）";
    missBtn.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      appendCsEntries([{ i: mk, t: nextCsTs(), r: 0, p: getItemImp(mk) }], 1500);
      applyCsState();
      toast("× を記録しました（2日後復習へ）", 1500);
    };

    tools.append(srsBtn, decBtn, missBtn);
    head.appendChild(tools);

    // 全隠しモード用ブロック付与（見出し・th は除外）
    addAllBlkClasses(item);
  });

  // 3. 節末一括完了バー
  const secs = [...box.querySelectorAll("section.cs-sec[id]")];
  if (secs.length) {
    secs.forEach((sec) => {
      if (!sec.querySelector(".cs-item[id]")) return;
      const bar = document.createElement("div");
      bar.className = "cs-sec-done-bar gen";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cs-bulk-btn";
      btn.onclick = (ev) => {
        ev.preventDefault();
        const now = Date.now();
        const keys = [...sec.querySelectorAll(".cs-item[id]:not(.cs-hidden)")]
          .filter((it) => !isEmptyMemoItem(it))
          .map((it) => missKeyOf(route, it.id))
          .filter((mk) => isEligibleForBulkOk(mk, now));
        runBulkOk(keys);
      };
      bar.appendChild(btn);
      sec.appendChild(bar);
    });
  } else if (box.querySelector(".cs-item[id]")) {
    const bar = document.createElement("div");
    bar.className = "cs-sec-done-bar gen";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cs-bulk-btn";
    btn.onclick = (ev) => {
      ev.preventDefault();
      const now = Date.now();
      const keys = [...box.querySelectorAll(".cs-item[id]:not(.cs-hidden)")]
        .filter((it) => !isEmptyMemoItem(it))
        .map((it) => missKeyOf(route, it.id))
        .filter((mk) => isEligibleForBulkOk(mk, now));
      runBulkOk(keys);
    };
    bar.appendChild(btn);
    box.appendChild(bar);
  }

  // 4. 「今日のみ」フィルタ専用の上部完了バナー・新規進捗バナー＆末尾一括完了バー
  const dueBanner = document.createElement("div");
  dueBanner.className = "cs-due-banner gen cs-hidden";
  const newBanner = document.createElement("div");
  newBanner.className = "cs-new-banner gen cs-hidden";
  const h1 = box.querySelector("h1");
  if (h1) h1.after(dueBanner, newBanner);
  else box.prepend(dueBanner, newBanner);

  const dueBar = document.createElement("div");
  dueBar.className = "cs-due-done-bar gen cs-hidden";
  const dueBtn = document.createElement("button");
  dueBtn.type = "button";
  dueBtn.className = "cs-bulk-btn cs-bulk-due";
  dueBtn.onclick = (ev) => {
    ev.preventDefault();
    const now = Date.now();
    const quota = getCsQuotaState(route.root, now);
    const keys = [...box.querySelectorAll(".cs-item[id]")]
      .map((it) => missKeyOf(route, it.id))
      .filter((mk) => quota.remainingSet.has(mk) && isEligibleForBulkOk(mk, now));
    runBulkOk(keys);
  };
  dueBar.appendChild(dueBtn);
  box.appendChild(dueBar);

  // 5. 図HTML（figure.zh > .wide）へ原寸/縮小トグルボタン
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

  // 6. 既知の note_links があれば即反映
  if (csNoteLinks[route.root]) injectConsamaNoteLinks(box, route);
}

function cycleMissFilter() {
  const box = $("#kmain");
  if (!box || !curRoute || !isConsamaRoot(curRoute.root) || curRoute.relPath === "index.html") return;
  if (curRoute.relPath === "__review__") {
    csHideCtx = !csHideCtx;
    csStore.set("kz.hideCtx", csHideCtx);
    csRevCtxShown = !csHideCtx;
    const ctxWrap = box.querySelector(".cs-rev-ctx");
    if (ctxWrap) renderReviewCard(box, curRoute);
    else syncReviewCsbar(box);
    return;
  }
  const quota = getCsQuotaState(curRoute.root);
  const items = [...box.querySelectorAll(".cs-item[id]")];
  let dueRem = 0, cnt1 = 0, cnt2 = 0;
  items.forEach((item) => {
    const mk = missKeyOf(curRoute, item.id);
    if (quota.remainingSet.has(mk)) dueRem++;
    const st = csStats.get(mk);
    const w = st ? st.w : 0;
    if (w >= 1) cnt1++;
    if (w >= 2) cnt2++;
  });
  const modes = ["all"];
  if (dueRem > 0 || csFilter === "due") modes.push("due");
  if (cnt1 > 0) modes.push("m1");
  if (cnt2 > 0) modes.push("m2");
  const idx = modes.indexOf(csFilter);
  csFilter = modes[(idx + 1) % modes.length];
  applyCsState();
}

function applyCsState() {
  const box = $("#kmain");
  if (!box || !curRoute || !isConsamaRoot(curRoute.root) || curRoute.relPath === "index.html") return;
  if (curRoute.relPath === "__review__") {
    syncReviewCsbar(box);
    return;
  }
  const now = Date.now();
  if (dayStart(now) !== csLastDay) rebuildCsStats(now);
  const quota = getCsQuotaState(curRoute.root, now);
  box.dataset.csMode = csMode;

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

  // 各論点の状態・間違い回数集計
  const items = [...box.querySelectorAll(".cs-item[id]")];
  let cnt1 = 0, cnt2 = 0, dueRem = 0;
  const metaList = items.map((item) => {
    const mk = missKeyOf(curRoute, item.id);
    const st = csStats.get(mk);
    const w = st ? st.w : 0;
    const lv = missLevelOf(w);
    const inDue = quota.remainingSet.has(mk);
    if (w >= 1) cnt1++;
    if (w >= 2) cnt2++;
    if (inDue) dueRem++;
    item.dataset.missLv = lv;

    const sb = item.querySelector(":scope > .item-head button.srs-btn");
    if (sb) {
      if (csTodayFailEntry.has(mk)) {
        sb.dataset.srs = "fail";
        sb.textContent = "×済";
        sb.title = "本日 × 記録済み（− で取消）";
      } else if (csTodayHardEntry.has(mk)) {
        sb.dataset.srs = "hard";
        sb.textContent = "△済";
        sb.title = "本日 △ 記録済み（タップで取消）";
      } else if (csTodayOkEntry.has(mk)) {
        sb.dataset.srs = "ok";
        sb.textContent = "✓";
        sb.title = "本日 ○ 記録済み（タップで取消）";
      } else if (inDue || (st && st.n > 0 && csReachRatio(st, mk, now) >= 1)) {
        sb.dataset.srs = "due";
        sb.textContent = "今日";
        sb.title = (st && st.seeded && !st.n) ? "復習候補（タップで初回 ○ を記録）" : "期限到来（タップで ○ を記録）";
      } else if (st && st.seeded && !st.n) {
        sb.dataset.srs = "due";
        sb.textContent = "候補";
        sb.title = "復習候補（待機中・タップで初回 ○ を記録）";
      } else if (!st || !st.n) {
        sb.dataset.srs = "new";
        sb.textContent = "未";
        sb.title = "タップで ○（初回学習）を記録";
      } else {
        sb.dataset.srs = "wait";
        sb.textContent = `あと${csRemainDays(st, mk, now)}日`;
        sb.title = "期限前確認を記録（次回予定は維持）";
      }
    }

    const mb = item.querySelector(":scope > .item-head button.miss-btn");
    if (mb) {
      mb.dataset.missLv = lv;
      mb.textContent = `× ${w}`;
    }
    const db = item.querySelector(":scope > .item-head button.miss-dec");
    if (db) db.classList.toggle("show", w >= 1);
    return { item, mk, w, inDue };
  });

  if (csFilter === "m2" && cnt2 === 0) csFilter = cnt1 > 0 ? "m1" : "all";
  if (csFilter === "m1" && cnt1 === 0) csFilter = "all";
  box.dataset.csFilter = csFilter;

  metaList.forEach(({ item, w, inDue }) => {
    const visible = csFilter === "all"
      || (csFilter === "due" && inDue)
      || (csFilter === "m1" && w >= 1)
      || (csFilter === "m2" && w >= 2);
    item.classList.toggle("cs-hidden", !visible);
  });
  box.querySelectorAll("section.cs-sec[id]").forEach((sec) => {
    if (csFilter === "all") { sec.classList.remove("cs-hidden"); return; }
    const hasVisible = sec.querySelector(".cs-item[id]:not(.cs-hidden)");
    sec.classList.toggle("cs-hidden", !hasVisible);
  });

  // 節末一括完了バー更新
  box.querySelectorAll(".cs-sec-done-bar").forEach((bar) => {
    if (csFilter === "due") { bar.classList.add("cs-hidden"); return; }
    bar.classList.remove("cs-hidden");
    const scope = bar.closest("section.cs-sec[id]") || box;
    const visItems = [...scope.querySelectorAll(".cs-item[id]:not(.cs-hidden)")];
    let elig = 0, failToday = 0, skippedC = 0;
    visItems.forEach((it) => {
      if (isEmptyMemoItem(it)) return;
      const mk = missKeyOf(curRoute, it.id);
      const imp = getItemImp(mk, csStats.get(mk));
      if (imp === "C" && !csDoneToday.has(mk)) { skippedC++; return; }
      if (isEligibleForBulkOk(mk, now, imp)) elig++;
      else if (csTodayFailEntry.has(mk)) failToday++;
    });
    const btn = bar.querySelector("button.cs-bulk-btn");
    if (!btn) return;
    btn.disabled = elig === 0;
    const notes = [];
    if (failToday > 0) notes.push(`本日×${failToday}保持`);
    if (skippedC > 0) notes.push(`C${skippedC}除外`);
    btn.textContent = elig > 0
      ? `✓ この節を完了（${elig}論点を○${notes.length ? `・${notes.join("/")}` : ""}）`
      : `✓ この節は処理済み${notes.length ? `（${notes.join("/")}）` : ""}`;
  });

  // 「今日のみ」フィルタ専用バー・完了バナー更新
  const dueBar = box.querySelector(".cs-due-done-bar");
  if (dueBar) {
    if (csFilter === "due" && dueRem > 0) {
      dueBar.classList.remove("cs-hidden");
      const btn = dueBar.querySelector("button.cs-bulk-due");
      if (btn) btn.textContent = `✓ 表示中の今日分を完了（残り ${dueRem} 論点を○）`;
    } else {
      dueBar.classList.add("cs-hidden");
    }
  }
  const dueBanner = box.querySelector(".cs-due-banner");
  if (dueBanner) {
    if (csFilter === "due" && dueRem === 0) {
      dueBanner.textContent = "";
      dueBanner.classList.remove("cs-hidden");
      const curStem = curRoute.relPath.replace(/\.html$/, "");
      const nextChap = quota.sortedChaps.find((c) => c.stem !== curStem);
      const t = document.createElement("span");
      if (nextChap) {
        t.textContent = "この章の今日分は完了しました！";
        const nb = document.createElement("button");
        nb.type = "button";
        nb.textContent = `次の章へ（${nextChap.stem}・残り${nextChap.count}）→`;
        nb.onclick = () => {
          try { sessionStorage.setItem("kz.startDue", "1"); } catch {}
          location.hash = `${curRoute.root}/${nextChap.stem}`;
        };
        dueBanner.append(t, nb);
      } else {
        t.textContent = "🎉 今日の復習完了！";
        const actions = document.createElement("span");
        actions.className = "cs-due-banner-actions";
        if (quota.overflowCount > 0) {
          const more = document.createElement("button");
          more.type = "button";
          more.textContent = `さらに10論点続ける（+${quota.overflowCount}）`;
          more.onclick = () => {
            csExtraCap[curRoute.root] = (csExtraCap[curRoute.root] || 0) + 10;
            csQuotaCache = {};
            const q2 = getCsQuotaState(curRoute.root);
            const nc = q2.sortedChaps[0];
            if (nc && nc.stem !== curStem) {
              try { sessionStorage.setItem("kz.startDue", "1"); } catch {}
              location.hash = `${curRoute.root}/${nc.stem}`;
            } else {
              applyCsState();
            }
          };
          actions.appendChild(more);
        }
        const home = document.createElement("button");
        home.type = "button";
        home.textContent = "目次へ戻る";
        home.onclick = () => { location.hash = curRoute.root; };
        actions.appendChild(home);
        dueBanner.append(t, actions);
      }
    } else {
      dueBanner.classList.add("cs-hidden");
      dueBanner.textContent = "";
    }
  }

  // 章上部：今日の新規進捗バー＆未習解放トグル更新
  const newBanner = box.querySelector(".cs-new-banner");
  if (newBanner) {
    const stem = curRoute.relPath.replace(/\.html$/, "");
    const flow = getCsFlowState(curRoute.root, now);
    let unseenAB = 0;
    items.forEach((it) => {
      if (isEmptyMemoItem(it)) return;
      const mk = missKeyOf(curRoute, it.id);
      if (isCKey(mk, csStats.get(mk))) return;
      const st = csStats.get(mk);
      if (!st || (!st.n && !st.seeded)) unseenAB++;
    });
    const u = getChapUnlockState(curRoute.root, stem, now);
    const showNewBar = csFilter !== "due" && stem !== "c00" && (unseenAB > 0 || flow.newTodayCount > 0);
    if (showNewBar) {
      newBanner.classList.remove("cs-hidden");
      newBanner.textContent = "";
      const reached = flow.newTodayCount >= flow.newGoal;
      newBanner.classList.toggle("is-done", reached);
      const sp = document.createElement("span");
      if (reached) {
        sp.textContent = `🎉 今日の新規目標（${flow.newTodayCount}/${flow.newGoal}論点）達成！` + (unseenAB > 0 ? `（この章の未登録あと${unseenAB}）` : "");
      } else {
        sp.textContent = `今日の新規：${flow.newTodayCount} / ${flow.newGoal} 論点` + (unseenAB > 0 ? `（この章の未登録あと${unseenAB}）` : "（この章は全A・B登録済）");
      }
      newBanner.appendChild(sp);
      const actWrap = document.createElement("span");
      actWrap.className = "cs-new-banner-actions";
      if (!isInitialUnlockedChap(curRoute.root, stem) && unseenAB > 0) {
        const ub = document.createElement("button");
        ub.type = "button";
        ub.textContent = u.unlocked ? (u.pendingTomorrow ? "明日から自動出題 ✓" : "解放済 ✓") : "学習済にする（明日から自動出題）";
        ub.onclick = () => {
          recordChapAct(curRoute.root, stem, u.unlocked ? "lock" : "unlock");
          toast(u.unlocked ? "未習に戻しました" : "解放しました（明日から自動で②新規に出ます）", 2000);
          applyCsState();
        };
        actWrap.appendChild(ub);
      }
      if (reached || unseenAB === 0) {
        const home = document.createElement("button");
        home.type = "button";
        home.className = "is-primary";
        home.textContent = "目次へ戻る";
        home.onclick = () => { location.hash = curRoute.root; };
        actWrap.appendChild(home);
      }
      if (actWrap.childElementCount > 0) newBanner.appendChild(actWrap);
    } else {
      newBanner.classList.add("cs-hidden");
      newBanner.textContent = "";
    }
  }

  // 下部フィルタボタン表示
  const missBtn = $("#cs-miss-filter");
  if (missBtn) {
    missBtn.classList.toggle("on", csFilter === "m1");
    missBtn.classList.toggle("on-lv2", csFilter === "m2");
    missBtn.classList.toggle("on-due", csFilter === "due");
    if (csFilter === "due") missBtn.textContent = `今日 (${dueRem})`;
    else if (csFilter === "m1") missBtn.textContent = `×1+ (${cnt1})`;
    else if (csFilter === "m2") missBtn.textContent = `×2+ (${cnt2})`;
    else missBtn.textContent = dueRem > 0 ? `今日${dueRem}/×${cnt1}` : `× ${cnt1}/${items.length}`;
  }

  // 絞り込み0件案内バナー（due は上の専用完了バナーを使う）
  box.querySelectorAll(".cs-empty-miss").forEach((el) => el.remove());
  const matchCnt = csFilter === "m1" ? cnt1 : (csFilter === "m2" ? cnt2 : items.length);
  if ((csFilter === "m1" || csFilter === "m2") && matchCnt === 0) {
    const banner = document.createElement("div");
    banner.className = "cs-empty-miss gen";
    const span = document.createElement("span");
    span.textContent = "この章で間違えた論点はまだありません";
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.textContent = "すべて表示に戻す";
    resetBtn.onclick = () => { csFilter = "all"; applyCsState(); };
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
  if (el && curRoute && isConsamaRoot(curRoute.root) && csFilter !== "all" && el.closest(".cs-hidden")) {
    csFilter = "all";
    applyCsState();
    toast("絞り込みを解除しました");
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
  if (ev.target.closest("a, button, .zh-bar")) return;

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
  const parsed = parseHash();
  const activeRoot = (curRoute && curRoute.root) || parsed.root;
  const targetHash = isConsamaRoot(activeRoot) ? activeRoot : "";
  const curHash = location.hash.replace(/^#/, "");
  if (curRoute && curRoute.root === activeRoot && curRoute.relPath === "index.html") {
    if (curHash !== targetHash) location.hash = targetHash;
    else window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  if (curHash === targetHash) {
    show();
    return;
  }
  location.hash = targetHash;
};
$("#ktoc").onclick = () => {
  const nav = $("#kmain nav.toc");
  if (!nav) return;
  nav.classList.toggle("hidden");
  if (!nav.classList.contains("hidden")) nav.scrollIntoView({ block: "start" });
};
window.addEventListener("hashchange", show);
window.addEventListener("online", () => { runCsSync(false); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    dismissUndoToast();
    if (csPending.length) {
      clearTimeout(csSyncTimer);
      runCsSync(false);
    }
  } else if (document.visibilityState === "visible") {
    if (dayStart(Date.now()) !== csLastDay) {
      rebuildCsStats();
      if (curRoute && isConsamaRoot(curRoute.root)) {
        if (curRoute.relPath === "index.html") renderConsamaIndex($("#kmain"), curRoute);
        else if (curRoute.relPath !== "__review__") applyCsState();
      }
    }
    runCsSync(false);
  }
});
window.addEventListener("pagehide", () => {
  dismissUndoToast();
  if (csPending.length) {
    clearTimeout(csSyncTimer);
    runCsSync(false);
  }
});
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
if ("serviceWorker" in navigator && !DEV) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
show();
runCsSync(false);
