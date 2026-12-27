"use strict";
// 財理 短答アプリ
// 問題と記録は非公開リポジトリに置き、端末にため込んで使う。このファイルに教材の文章は入れない。

const REPO = "kkk23451-ship-it/account_general";
const DIR = "app";
const API = `https://api.github.com/repos/${REPO}/contents/${DIR}`;
const DEV = ["localhost", "127.0.0.1"].includes(location.hostname);

// ---------- 端末への保存 ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem("tt." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("tt." + k, JSON.stringify(v)); } catch {} },
};
const cacheData = {
  async get(name) { try { const r = await (await caches.open("data")).match(name); return r ? r.text() : null; } catch { return null; } },
  async set(name, text) { try { await (await caches.open("data")).put(name, new Response(text)); } catch {} },
};

let device = store.get("device", null);
if (!device) { device = "d" + Math.random().toString(36).slice(2, 10); store.set("device", device); }

let Q = [];                 // 問題
let byId = new Map();
let titles = {};
let logs = store.get("logs", {});        // 端末ID → [{i, t, r}]
let pending = store.get("pending", []);  // この端末の未送信の記録
let meta = store.get("meta", { qsha: null, shas: {} });
let scope = store.get("scope", { type: "all" });
let cur = store.get("cur", null);        // {id, stage: "q"|"a", ok, gradSetOn?}
let recent = [];                          // この回に解いた問題（すぐ同じ問題を出さない）
let view = "quiz";
let openState = store.get("open", {});    // 一覧で開いている章・節
let gradSet = new Set(Array.isArray(store.get("grad", [])) ? store.get("grad", []).filter((x) => typeof x === "string") : []);
let hideHead = !!store.get("hideHead", false);
let grpCursor = {};                       // 混同G全問当日済時のラウンドロビン進行位置
let checkMode = null;                     // 揮発メモリ専用：{ ch, since, limit, extra }（localStorage不書込）

// 混同しやすい4グループ（章番号定数）
const GROUPS = [
  { id: "reorg", name: "組織再編・グループ会計", chs: [35, 36, 38, 39] },
  { id: "fair",  name: "時価・評価・表示",       chs: [28, 29, 32, 37] },
  { id: "asset", name: "資産評価・固定資産",     chs: [21, 23, 25, 31] },
  { id: "core",  name: "総論・概念",             chs: [1, 2, 3, 4, 5, 6, 12] },
];
const groupById = (id) => GROUPS.find((g) => g.id === id) || null;
const isGrad = (id) => gradSet.has(id);
function setGrad(id, on) {
  if (on) gradSet.add(id); else gradSet.delete(id);
  store.set("grad", [...gradSet]);
  quotaCache = null;
}
function setHideHead(on) {
  hideHead = !!on;
  store.set("hideHead", hideHead);
}

// ---------- 到達度ベースの復習間隔・ノルマ ----------
const INTERVALS = [1, 6, 18, 45, 90];     // 連続正答数 s=0,1,2,3,4+(休眠) の目標間隔（日）
const QUOTA_TOTAL = 35;                   // 1日の合計目安（復習＋新規）
const QUOTA_REV_MIN = 25;                 // 復習ノルマの最低上限（新規10問消化時）
const NEW_GOAL = 10;                      // 1日の新規目安
const SLEEP_MIN = 2;                      // 期限到達した休眠問題の最低復帰枠/日
const SLEEP_MAX = 5;                      // 休眠問題の最大復帰枠/日
const DAY = 86400000;
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const daysBetween = (a, b) => Math.round((dayStart(a) - dayStart(b)) / DAY);
const parseDay = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d).getTime(); };
let stats = new Map();   // id → {n, w, s, l, last, x}
let memos = new Map();   // id → メモ（いちばん新しいもの）

// 日付と問題IDから決定的ハッシュを作る（同日中は順序固定、日替わりでシャッフル）
function dayHash(dayMs, id) {
  const s = `${dayMs}:${id}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function initStreak(i) {
  if (i.s != null) return i.s;
  const n = i.n || 0, w = i.w || 0;
  return (i.l === 1 || (i.l == null && n > 0 && w === 0)) ? Math.min(3, Math.max(1, n - w)) : 0;
}
function targetInterval(q, s) {
  const base = INTERVALS[Math.min(Math.max(0, s), INTERVALS.length - 1)];
  return base * (q.imp === "Ａ" ? 1.0 : 1.25);
}

// 記録から集計する。until を渡すと、その時刻より前の記録だけを使う
function buildStats(until = Infinity) {
  const st = new Map();
  for (const q of Q) {
    const i = q.init;
    if (i) st.set(q.id, { n: i.n || 0, w: i.w || 0, s: initStreak(i), l: i.l ?? null, last: i.d ? parseDay(i.d) : null, lastOkLogDay: null, x: !!i.x });
  }
  const all = [];
  for (const arr of Object.values(logs)) for (const x of arr) if (x.m === undefined && x.t < until) all.push(x);
  all.sort((a, b) => a.t - b.t);
  for (const x of all) {
    const s = st.get(x.i) || { n: 0, w: 0, s: 0, l: null, last: null, lastOkLogDay: null, x: false };
    const logDay = dayStart(x.t);
    s.n++;
    if (!x.r) {
      s.w++;
      s.s = 0;
    } else if (s.lastOkLogDay !== logDay) {
      // 同日2回目以降の○では連続正答数を増やさない（init.dとは独立）
      s.s = (s.s || 0) + 1;
      s.lastOkLogDay = logDay;
    }
    s.l = x.r; s.last = x.t; s.x = false;
    st.set(x.i, s);
  }
  return st;
}
function rebuildStats() {
  stats = buildStats();
  const ms = [];
  for (const arr of Object.values(logs)) for (const x of arr) if (x.m !== undefined) ms.push(x);   // メモの記録
  ms.sort((a, b) => a.t - b.t);
  memos = new Map(ms.map((x) => [x.i, x.m]));
  quotaCache = null;
}
// 到達度 = 経過日数 D / 目標間隔。未着手・x・手動卒業は0。
function reachRatio(q, now = Date.now(), st = stats) {
  if (isGrad(q.id)) return 0;
  const s = st.get(q.id);
  if (!s || !s.n || s.x) return 0;
  const D = s.last == null ? 0 : Math.max(0, daysBetween(now, s.last));
  return D / targetInterval(q, s.s || 0);
}
// 優先スコア（現役の s=0 は 1.5倍で最優先復帰）
function priority(q, now = Date.now(), st = stats) {
  const r = reachRatio(q, now, st);
  if (r <= 0) return 0;
  const s = st.get(q.id);
  return (s && s.s === 0) ? r * 1.5 : r;
}
const bucketOf = (score) => Math.floor(score * 4); // 0.25刻みバケット
const seen = (q) => { const s = stats.get(q.id); return !!(s && s.n); };
const isSleep = (q, st = stats) => { const s = st.get(q.id); return !!(s && s.n && !s.x && !isGrad(q.id) && (s.s || 0) >= 4); };

// 今日のノルマ状態（朝0:00基準の固定リスト quotaBase と当日消化・新規数を分離キャッシュ）
let quotaBase = null;
let quotaCache = null;
function getQuotaBase(d, now) {
  if (quotaBase && quotaBase.d === d) return quotaBase;
  const base = buildStats(d);
  const activeCand = [], sleepCand = [];
  Q.forEach((q, k) => {
    if (isGrad(q.id)) return;
    const s = base.get(q.id);
    if (!s || !s.n || s.x || (s.last != null && daysBetween(now, s.last) <= 0)) return;
    const r = reachRatio(q, now, base);
    if (r < 1) return;
    const sc = (s.s === 0) ? r * 1.5 : r;
    const item = { id: q.id, bucket: bucketOf(sc), hash: dayHash(d, q.id), k };
    if ((s.s || 0) >= 4) sleepCand.push(item); else activeCand.push(item);
  });
  const cmp = (a, b) => b.bucket - a.bucket || a.hash - b.hash || a.k - b.k;
  activeCand.sort(cmp);
  sleepCand.sort(cmp);
  // index 0..24: 保証休眠(最大2) + 上位現役(不足時は追加休眠、休眠計最大5)
  // index 25..34: 次点現役(不足時は追加休眠、休眠計最大5)
  const slpGuar = sleepCand.slice(0, SLEEP_MIN);
  const slpRest = sleepCand.slice(SLEEP_MIN, SLEEP_MAX);
  let slpIdx = 0, actIdx = 0;
  const front = slpGuar.map((x) => x.id);
  while (front.length < QUOTA_REV_MIN && actIdx < activeCand.length) front.push(activeCand[actIdx++].id);
  while (front.length < QUOTA_REV_MIN && slpIdx < slpRest.length) front.push(slpRest[slpIdx++].id);
  const back = [];
  while (front.length + back.length < QUOTA_TOTAL && actIdx < activeCand.length) back.push(activeCand[actIdx++].id);
  while (front.length + back.length < QUOTA_TOTAL && slpIdx < slpRest.length) back.push(slpRest[slpIdx++].id);
  const list = front.concat(back);
  const rank = new Map(list.map((id, idx) => [id, idx]));
  quotaBase = { d, base, list, rank };
  return quotaBase;
}
function getQuotaState(now = Date.now()) {
  const d = dayStart(now);
  if (quotaCache && quotaCache.d === d) return quotaCache;
  const { base, list, rank } = getQuotaBase(d, now);

  // 今日の解答ユニーク数・新規解答数（朝0:00時点で未着手だった問題）
  const doneSet = new Set();
  const doneNewSet = new Set();
  for (const arr of Object.values(logs)) {
    for (const x of arr) {
      if (x.m !== undefined || x.t < d) continue;
      doneSet.add(x.i);
      const bs = base.get(x.i);
      if (!bs || !bs.n) doneNewSet.add(x.i);
    }
  }
  const doneNew = doneNewSet.size;
  const target = Math.min(list.length, Math.max(QUOTA_REV_MIN, QUOTA_TOTAL - doneNew));
  let settled = 0;
  const remaining = [];
  for (const id of list) {
    const q = byId.get(id);
    if (!q || isGrad(id) || solvedToday(q, now)) settled++;
    else remaining.push(id);
  }
  const left = Math.max(0, target - settled);
  const activeSet = new Set(remaining.slice(0, left));
  quotaCache = { d, list, rank, activeSet, left: activeSet.size, done: doneSet.size, doneNew };
  return quotaCache;
}
function inQuota(q, now = Date.now()) {
  return getQuotaState(now).activeSet.has(q.id);
}
// 習熟度（ゲージ）：連続正答3回で到達（計画.md準拠）。未着手は0。卒業・xは1。
function mastery(q) {
  if (isGrad(q.id)) return 1;
  const s = stats.get(q.id);
  if (!s || !s.n) return 0;
  if (s.x) return 1;
  return Math.min(s.s ?? (s.l ? 1 : 0), 3) / 3;
}

// この問題を解いた記録（古い順）
function answersOf(id) {
  const out = [];
  for (const arr of Object.values(logs)) for (const x of arr) if (x.i === id && x.m === undefined) out.push(x);
  return out.sort((a, b) => a.t - b.t);
}
const md = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
function historyLine(q) {
  const a = answersOf(q.id);
  const init = q.init && q.init.n ? `<span class="muted">Notion ${q.init.n}回</span> ` : "";
  if (!a.length && !init) return "";
  const marks = a.slice(-12).map((x) => `<span class="${x.r ? "hok" : "hng"}">${md(x.t)}${x.r ? "○" : "×"}</span>`).join(" ");
  return `<div class="hline">履歴 ${init}${a.length > 12 ? "… " : ""}${marks}</div>`;
}

// ---------- 範囲と出題 ----------
function grpPool(gid) {
  const g = groupById(gid);
  if (!g) return { qs: [], chCount: 0 };
  const chSet = new Set(g.chs), seenChs = new Set(), qs = [];
  for (const q of Q) {
    if (!chSet.has(q.ch) || isGrad(q.id)) continue;
    const s = stats.get(q.id);
    if (!s || !s.n || s.x) continue;
    qs.push(q);
    seenChs.add(q.ch);
  }
  return { qs, chCount: seenChs.size };
}
function grpOrder(gid, now = Date.now()) {
  const g = groupById(gid);
  if (!g) return [];
  const d = dayStart(now);
  const byCh = new Map();
  for (const ch of g.chs) byCh.set(ch, []);
  for (const q of grpPool(gid).qs) byCh.get(q.ch).push(q);
  const chKeys = [...byCh.keys()].filter((ch) => byCh.get(ch).length > 0);
  chKeys.sort((a, b) => dayHash(d, `gch:${gid}:${a}`) - dayHash(d, `gch:${gid}:${b}`));
  for (const ch of chKeys) byCh.get(ch).sort((a, b) => dayHash(d, `gq:${gid}:${a.id}`) - dayHash(d, `gq:${gid}:${b.id}`));
  // 章ラウンドロビンで均等抽出
  const out = [];
  let idx = 0, added = true;
  while (added) {
    added = false;
    for (const ch of chKeys) {
      const arr = byCh.get(ch);
      if (idx < arr.length) { out.push(arr[idx]); added = true; }
    }
    idx++;
  }
  return out;
}
const isGrpValid = (gid) => grpPool(gid).chCount >= 2;

function inScope(q, sc = scope) {
  if (checkMode) return q.ch === checkMode.ch;
  if (sc.type === "ch") return q.ch === sc.ch;
  if (sc.type === "sec") return q.ch === sc.ch && q.sec === sc.sec;
  if (sc.type === "one") return q.id === sc.id;
  if (sc.type === "grp") {
    const g = groupById(sc.id);
    if (!g || !g.chs.includes(q.ch) || isGrad(q.id)) return false;
    const s = stats.get(q.id);
    return !!(s && s.n && !s.x);
  }
  return !isGrad(q.id) && !(stats.get(q.id)?.x);
}
function scopeLabel(sc = scope) {
  if (checkMode) return `🔍 検算：第${checkMode.ch}章 ${titles[checkMode.ch] || ""}`;
  if (sc.type === "ch") return `第${sc.ch}章 ${titles[sc.ch] || ""}`;
  if (sc.type === "sec") return `第${sc.ch}章 ${sc.sec}`;
  if (sc.type === "one") return `この問題だけ`;
  if (sc.type === "grp") { const g = groupById(sc.id); return g ? `混同G：${g.name}` : "おまかせ（到達度の高い順）"; }
  return "おまかせ（到達度の高い順）";
}
function getCheckProgress(now = Date.now()) {
  if (!checkMode) return null;
  const chapQs = Q.filter((q) => q.ch === checkMode.ch);
  const idSet = new Set(chapQs.map((q) => q.id));
  const chapSolved = new Set();
  const todaySolved = new Set();
  const d0 = dayStart(now);
  for (const arr of Object.values(logs)) {
    if (!Array.isArray(arr)) continue;
    for (const x of arr) {
      if (!x || x.m !== undefined || typeof x.t !== "number" || x.t < checkMode.since) continue;
      if (!idSet.has(x.i)) continue;
      chapSolved.add(x.i);
      if (dayStart(x.t) === d0) todaySolved.add(x.i);
    }
  }
  return { chapQs, chapTotal: chapQs.length, chapSolved, chapDone: chapSolved.size, todayDone: todaySolved.size };
}
function parseCheckHash() {
  const h = location.hash || "";
  const m = /^#check=(\d+)&since=(\d+)(?:&limit=(\d+))?$/.exec(h);
  if (!m) return null;
  const ch = Number(m[1]);
  const since = Number(m[2]);
  const limit = m[3] ? Number(m[3]) : 20;
  if (!Number.isInteger(ch) || ch < 1 || ch > 40) return null;
  if (!Number.isFinite(since) || since <= 0) return null;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return null;
  return { ch, since, limit, extra: 0 };
}
function solvedToday(q, now) { const s = stats.get(q.id); return !!(s && s.n && s.last != null && daysBetween(now, s.last) <= 0); }

function pickNext() {
  const now = Date.now(), d = dayStart(now);
  if (checkMode) {
    const prog = getCheckProgress(now);
    if (!prog || !prog.chapTotal) return null;
    return prog.chapQs.find((q) => !prog.chapSolved.has(q.id)) || null;
  }
  if (scope.type === "grp") {
    const order = grpOrder(scope.id, now);
    if (!order.length) return null;
    const pickFrom = (skipSet) => {
      const fresh = order.find((q) => !solvedToday(q, now) && !skipSet.has(q.id));
      if (fresh) return fresh;
      const start = grpCursor[scope.id] || 0;
      for (let step = 0; step < order.length; step++) {
        const idx = (start + step) % order.length;
        const q = order[idx];
        if (!skipSet.has(q.id)) { grpCursor[scope.id] = (idx + 1) % order.length; return q; }
      }
      return null;
    };
    let hit = pickFrom(new Set(recent));
    if (hit) return hit;
    const lastId = recent[recent.length - 1];
    recent = lastId ? [lastId] : [];
    hit = pickFrom(new Set(recent));
    if (hit) return hit;
    recent = [];
    return pickFrom(new Set());
  }

  const qsState = getQuotaState(now);
  const select = (skipSet) => {
    let bestQ = null, bestKey = null;
    Q.forEach((q, k) => {
      if (!inScope(q) || skipSet.has(q.id)) return;
      const grad = isGrad(q.id) ? 1 : 0;
      const inQ = qsState.activeSet.has(q.id);
      const sc = priority(q, now);
      const isSeen = seen(q) && sc > 0;
      let key;
      if (scope.type === "all") {
        // ノルマ問は quotaList の順序でそのまま出題。ノルマ外は既習を0.25バケット×日次ハッシュ、未着手は問題集順
        key = [
          solvedToday(q, now) ? 1 : 0,
          inQ ? 0 : 1,
          inQ ? (qsState.rank.get(q.id) ?? 9999) : (isSeen ? 0 : 1),
          inQ ? 0 : (isSeen ? -bucketOf(sc) : 0),
          inQ ? 0 : (isSeen ? dayHash(d, q.id) : k),
        ];
      } else {
        // 章・節・1問：当日未解答→未卒業→ノルマ→既習(到達度バケット×日次ハッシュ)→未着手(問題集順)
        key = [
          solvedToday(q, now) ? 1 : 0,
          grad,
          inQ ? 0 : 1,
          isSeen ? 0 : 1,
          isSeen ? -bucketOf(sc) : 0,
          isSeen ? dayHash(d, q.id) : k,
        ];
      }
      const diff = bestKey ? key.findIndex((v, j) => v !== bestKey[j]) : -1;
      if (!bestKey || (diff >= 0 && key[diff] < bestKey[diff])) { bestQ = q; bestKey = key; }
    });
    return bestQ;
  };
  let best = select(new Set(recent));
  if (best) return best;
  const lastId = recent[recent.length - 1];
  recent = lastId ? [lastId] : [];
  best = select(new Set(recent));
  if (best) return best;
  recent = [];
  return select(new Set());
}
function quota() {
  const st = getQuotaState(Date.now());
  return { left: st.left, done: st.done, doneNew: st.doneNew };
}

// ---------- 表示の部品 ----------
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function rich(text) {
  return String(text || "").split(/\n{2,}/).filter((p) => p.trim()).map((p) =>
    "<p>" + esc(p).replace(/\*\*([\s\S]+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>") + "</p>").join("");
}
// 解説：「▸ 」の行はトグルのタイトル、「▸▸ 」の行は直前の「▸ 」の中の子のトグル。
// 中身は次のタイトルの行か終わりまで。最初のタイトルより前の段落は常に表示する。タイトルの行が無ければ rich() と同じ。
const TOGGLE = /^(▸▸?)[ 　]+(.*)$/;
function explain(text) {
  const lines = String(text || "").split(/\r?\n/);
  if (!lines.some((l) => TOGGLE.test(l))) return rich(text);
  const lead = [], tops = [];
  let body = lead;
  for (const l of lines) {
    const m = l.match(TOGGLE);
    if (!m) { body.push(l); continue; }
    const t = { title: m[2].trim(), body: [], kids: [] };
    if (m[1] === "▸▸" && tops.length) tops[tops.length - 1].kids.push(t);
    else tops.push(t);                       // 親の無い「▸▸ 」は「▸ 」として扱う
    body = t.body;
  }
  const part = (ls) => rich(ls.join("\n").replace(/^\s*\n|\n\s*$/g, ""));   // タイトルの直後の改行を段落に入れない
  const title = (s) => esc(s).replace(/\*\*([\s\S]+?)\*\*/g, "<b>$1</b>");
  const box = (t, cls) => `<details class="${cls}"><summary>${title(t.title)}</summary><div class="kt-body">${part(t.body)}`
    + t.kids.map((k) => box(k, "kt kt2")).join("") + `</div></details>`;
  return part(lead) + tops.map((t) => box(t, "kt")).join("");
}
const plain = (t) => String(t || "").replace(/\*\*/g, "").replace(/\s+/g, "");
function chips(q) {
  return `${q.imp ? `<span class="chip">重要度${esc(q.imp)}</span>` : ""}`
    + (q.pk || []).map((k) => `<span class="chip">${k === "類題" ? "過去問類題" : "過去問"}</span>`).join("")
    + (q.src ? `<span class="chip ai">AI問題</span>` : "");
}
function gauge(v) {
  const pct = Math.round(v * 100);
  return `<span class="gauge" title="習熟度 ${pct}%"><span style="width:${pct}%"></span></span>`;
}
const CS_RE = /^c\d{2}(?:-\d{2})?(?:\/[A-Za-z0-9_-]+)?$/;
function answerHtml(q) {
  const tf = q.v === "正しい" || q.v === "誤り";
  const ans = tf ? q.v : (q.b || q.v || "");
  return `${ans ? `<div class="head">解答：${esc(ans)}</div>` : ""}
    ${tf && q.b ? `<div class="basis">${esc(q.b)}</div>` : ""}
    <div class="qtext">${explain(q.e) || '<p class="muted">（解説なし）</p>'}</div>`;
}
function setCur(c) { cur = c; if (!checkMode) store.set("cur", c); }
function setScope(sc) { checkMode = null; scope = sc; store.set("scope", sc); updateBar(); }
function updateBar() {
  $("#scope-label").textContent = scopeLabel();
  if (checkMode && Q.length) {
    const prog = getCheckProgress(Date.now());
    const lim = checkMode.limit + checkMode.extra;
    $("#quota").innerHTML = `検算進捗 <b>${prog.chapDone}</b>/${prog.chapTotal}問・今日 <b>${prog.todayDone}</b>/${lim}問 <button id="to-consama" class="link">← コンサマへ戻る</button>`;
    const tc = $("#to-consama");
    if (tc) tc.onclick = () => {
      if (prog.chapTotal > 0 && prog.chapDone >= prog.chapTotal) {
        try { sessionStorage.setItem("kz.qdoneStem", "c" + String(checkMode.ch).padStart(2, "0")); } catch {}
      }
      location.href = "kyozai.html#consama";
    };
    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.v === view));
    return;
  }
  const { left, done, doneNew } = quota();
  let inSc = "";
  if (scope.type !== "all" && Q.length) {
    const now = Date.now(); let k = 0;
    for (const q of Q) if (inScope(q) && inQuota(q, now)) k++;
    inSc = `（この範囲 ${k}）<button id="to-all" class="link">おまかせに戻す</button>`;
  }
  $("#quota").innerHTML = Q.length ? `復習 残り<b>${left}</b>${inSc}・新規 <b>${doneNew}</b>/${NEW_GOAL}・今日 ${done}問` : "";
  const ta = $("#to-all");
  if (ta) ta.onclick = () => { setScope({ type: "all" }); recent = []; if (cur && cur.stage === "q") setCur(null); renderQuiz(); window.scrollTo(0, 0); };
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.v === view));
}

// ---------- 解く画面 ----------
function renderQuiz() {
  view = "quiz";
  if (Q.length && scope.type === "grp" && (!cur || cur.stage === "q") && !isGrpValid(scope.id)) {
    scope = { type: "all" }; store.set("scope", scope);
    if (cur && cur.stage === "q") setCur(null);
  }
  updateBar();
  const main = $("#main");
  if (!Q.length) { main.innerHTML = `<p class="muted pad">問題がまだ読み込まれていません。⚙ から設定してください。</p>`; return; }
  if (checkMode && (!cur || cur.stage === "q")) {
    const prog = getCheckProgress(Date.now());
    const lim = checkMode.limit + checkMode.extra;
    const stem = "c" + String(checkMode.ch).padStart(2, "0");
    if (prog.chapTotal > 0 && prog.chapDone >= prog.chapTotal) {
      main.innerHTML = `<div class="card check-done"><h3>🎉 第${checkMode.ch}章の検算が完了しました</h3>
        <p class="note">全 ${prog.chapTotal} 問の検算が終わりました。コンサマへ戻って完了を記録します。</p>
        <div class="btn-row"><button id="chk-finish" class="btn">コンサマへ戻って完了にする</button></div></div>`;
      $("#chk-finish").onclick = () => {
        try { sessionStorage.setItem("kz.qdoneStem", stem); } catch {}
        location.href = "kyozai.html#consama";
      };
      return;
    }
    if (prog.todayDone >= lim) {
      const rem = Math.max(0, prog.chapTotal - prog.chapDone);
      main.innerHTML = `<div class="card check-done"><h3>🎉 今日の検算（${prog.todayDone}問）が完了しました</h3>
        <p class="note">第${checkMode.ch}章の進捗：${prog.chapDone} / ${prog.chapTotal} 問（残り ${rem} 問は明日へ繰り越せます）</p>
        <div class="btn-row"><button id="chk-back" class="btn">コンサマへ戻る</button><button id="chk-more" class="btn sub">さらに10問続ける</button></div></div>`;
      $("#chk-back").onclick = () => { location.href = "kyozai.html#consama"; };
      $("#chk-more").onclick = () => { checkMode.extra += 10; setCur(null); renderQuiz(); window.scrollTo(0, 0); };
      return;
    }
  }
  let q = cur && byId.get(cur.id);
  if (!q || (cur.stage === "q" && !inScope(q))) {
    q = pickNext();
    if (!q) { main.innerHTML = `<p class="muted pad">この範囲に問題がありません。</p>`; return; }
    setCur({ id: q.id, stage: "q" });
  }
  const s = stats.get(q.id);
  const r = reachRatio(q);
  const tf = q.v === "正しい" || q.v === "誤り";
  const maskHead = cur.stage === "q" && (checkMode ? true : (hideHead && (scope.type === "all" || scope.type === "grp" || scope.type === "ch")));
  const headChip = maskHead ? "" : `<span class="chip">第${q.ch}章 ${q.no ? "問題" + q.no : esc(q.id)}</span>`;
  const secLine = maskHead ? "" : `<div class="meta">${esc(q.sec)}</div>`;
  let body = `<div class="card"><div class="meta">${headChip}${chips(q)}${inQuota(q) ? '<span class="chip quota">ノルマ</span>' : ""}${isGrad(q.id) ? '<span class="chip grad">卒業</span>' : ""}</div>
    ${secLine}<div class="qtext">${rich(q.q)}</div></div>`;
  // 答えは「正誤のスイッチ」で選ぶ。押した瞬間に判定と解答を出し、スイッチは残す（後から切り替えられる）。
  // 記録するのは「次へ」を押したとき。そのときのスイッチの向きで ○ か × を記録する。
  if (cur.stage === "a" && cur.ok !== undefined && cur.pick === undefined) {      // 前の版で記録済みの状態
    setCur({ ...cur, pick: tf ? (cur.ok ? q.v : (q.v === "正しい" ? "誤り" : "正しい")) : cur.ok, done: true });
  }
  const picked = cur.pick !== undefined;
  const sw = (opts) => `<div class="sw">${opts.map(([v, label]) =>
    `<button data-a="pick" data-v="${v}" class="${picked && String(cur.pick) === String(v) ? "on" : ""}">${label}</button>`).join("")}</div>`;
  const swHtml = tf ? sw([["正しい", "正しい"], ["誤り", "誤り"]]) : sw([["1", "○ できた"], ["0", "× できず"]]);
  let buttons;
  if (cur.stage === "q") {
    buttons = tf ? swHtml : `<button class="primary" data-a="show">解答を見る</button>`;
  } else {
    const gradNow = isGrad(q.id);
    const willAutoUngrad = gradNow && picked && cur.ok === 0 && !cur.gradSetOn;
    const csLink = q.cs && CS_RE.test(q.cs) ? `<a id="cs-jump" class="cs-btn" href="kyozai.html#consama/${esc(q.cs)}">📖 コンサマ</a>` : "";
    body += `<div class="result ${picked ? (cur.ok ? "ok" : "ng") : ""}">
      ${picked && tf ? `<div class="mark">${cur.ok ? "○ 正解" : "× 不正解"}</div>` : ""}${answerHtml(q)}</div>
      <div class="grad-row"><button id="grad-toggle" class="grad-btn${gradNow ? " on" : ""}">${gradNow ? "卒業を解除" : "この問題を卒業"}</button>${csLink}${willAutoUngrad ? `<span class="note">×で記録すると卒業が解除されます</span>` : ""}</div>
      <label class="f" for="memo">メモ</label><textarea id="memo" rows="3" placeholder="この問題のメモ">${esc(memos.get(q.id) || "")}</textarea>`;
    // 「次へ」はスイッチの上に足す。スイッチは下端に固定なので、答える前と位置も大きさも変わらない
    buttons = `<button class="primary next" data-a="next"${picked ? "" : " disabled"}>次へ</button>` + swHtml;
  }
  const tag = isGrad(q.id) ? "（卒業）" : (isSleep(q) ? "（休眠）" : "");
  if (s && s.n) body += `<div class="stats">${s.n}回・誤り${s.w}回・連続正答${s.s ?? "-"}・最後 ${s.last ? new Date(s.last).toLocaleDateString("ja-JP") : "-"}・到達度 ${r.toFixed(2)}${tag}</div>`;
  else body += `<div class="stats">未着手・到達度 0${isGrad(q.id) ? "（卒業）" : ""}</div>`;
  body += historyLine(q);
  // 同じ問題を描き直すとき（自己採点など）は、開いていた解説のトグルを開いたままにする
  const kept = main.querySelector(".result") && main.dataset.qid === q.id ? [...main.querySelectorAll("details.kt")].map((d) => d.open) : [];
  main.innerHTML = body + `<div class="answers">${buttons}</div>`;
  main.dataset.qid = q.id;
  main.querySelectorAll("details.kt").forEach((d, i) => { if (kept[i]) d.open = true; });
  main.querySelectorAll(".answers button").forEach((b) => b.addEventListener("click", () => { saveMemo(q); onAnswer(q, b.dataset.a, b.dataset.v); }));
  const gt = $("#grad-toggle");
  if (gt) gt.onclick = () => {
    saveMemo(q);
    const next = !isGrad(q.id);
    setGrad(q.id, next);
    setCur({ ...cur, gradSetOn: next });
    renderQuiz();
  };
  const cj = $("#cs-jump");
  if (cj) cj.addEventListener("click", () => {
    saveMemo(q);
    try {
      sessionStorage.setItem("tt.csJump", "1");
      sessionStorage.setItem("tt.retState", JSON.stringify({ recent, grpCursor, fromView: view }));
    } catch {}
  });
  const m = $("#memo");
  if (m) { m.addEventListener("blur", () => saveMemo(q)); m.addEventListener("input", () => store.set("memoDraft", { id: q.id, m: m.value })); const d = store.get("memoDraft", null); if (d && d.id === q.id) m.value = d.m; }
}
function saveMemo(q) {
  const m = $("#memo");
  if (!m) return;
  const v = m.value.replace(/\s+$/, "");
  store.set("memoDraft", null);
  if (v === (memos.get(q.id) || "")) return;
  const x = { i: q.id, t: Date.now(), m: v };
  (logs[device] ||= []).push(x); pending.push(x);
  memos.set(q.id, v);
  store.set("logs", logs); store.set("pending", pending);
  showSync(); scheduleSync();
}

function onAnswer(q, a, v) {
  if (a === "next") {
    if (cur.pick === undefined) return;
    commitCur();
    recent = [...recent.slice(-4), q.id];
    if (scope.type === "one") setScope({ type: "all" });
    if (scope.type === "grp" && !isGrpValid(scope.id)) setScope({ type: "all" });
    const n = pickNext();
    setCur(n ? { id: n.id, stage: "q" } : null);
    renderQuiz(); window.scrollTo(0, 0); return;
  }
  if (a === "show") { setCur({ id: q.id, stage: "a" }); renderQuiz(); return; }
  if (a === "pick") {
    const tf = q.v === "正しい" || q.v === "誤り";
    const pick = tf ? v : Number(v);
    const ok = tf ? (pick === q.v ? 1 : 0) : pick;
    setCur({ ...cur, id: q.id, stage: "a", pick, ok, t: cur.t || Date.now() });   // 解いた時刻は最初に選んだとき
    renderQuiz();
  }
}
// 選んだまま記録していない答えを記録する（「次へ」のほか、一覧などから別の問題へ移るときにも）
function commitCur() {
  if (!cur || cur.stage !== "a" || cur.pick === undefined || cur.done) return;
  record(cur.id, cur.ok, cur.t);
  setCur({ ...cur, done: true });
}

function record(id, r, t = Date.now()) {
  if (r === 0 && isGrad(id) && !(cur && cur.id === id && cur.gradSetOn)) {
    setGrad(id, false);
  }
  const x = { i: id, t, r };
  (logs[device] ||= []).push(x);
  pending.push(x);
  store.set("logs", logs); store.set("pending", pending);
  rebuildStats(); showSync(); scheduleSync();
}

// ---------- 一覧（章＞節＞問題＞本文と解答、習熟度のゲージ） ----------
function groupQ() {
  const chs = new Map();
  for (const q of Q) {
    let c = chs.get(q.ch);
    if (!c) { c = { qs: [], secs: new Map() }; chs.set(q.ch, c); }
    c.qs.push(q);
    if (!c.secs.has(q.sec)) c.secs.set(q.sec, []);
    c.secs.get(q.sec).push(q);
  }
  return chs;
}
function summary(qs, now) {
  let m = 0, left = 0, nw = 0;
  for (const q of qs) {
    m += mastery(q);
    if (isGrad(q.id)) continue;
    if (!seen(q)) nw++; else if (inQuota(q, now)) left++;
  }
  return { m: qs.length ? m / qs.length : 0, left, nw, n: qs.length };
}
const cnt = (o) => `<span class="count">${o.left ? `<b>ノルマ${o.left}</b> ` : ""}未${o.nw}/${o.n}</span>`;
const solveBtn = (sc) => `<button class="solve" data-sc='${esc(JSON.stringify(sc))}'>解く</button>`;

function renderList() {
  view = "list"; updateBar();
  const now = Date.now();
  const chs = groupQ();
  const all = summary(Q, now);
  const grpBtns = GROUPS.map((g) => {
    const p = grpPool(g.id);
    const ok = p.chCount >= 2;
    const sub = ok ? `${p.qs.length}問・${p.chCount}章` : `${p.chCount}章のみ既習`;
    return `<button class="grp-btn" data-sc='${esc(JSON.stringify({ type: "grp", id: g.id }))}'${ok ? "" : " disabled"}><span>${esc(g.name)}</span><small>${esc(sub)}</small></button>`;
  }).join("");
  let html = `<div class="card total"><div class="row0"><span class="name">全体</span>${gauge(all.m)}<span class="pct">${Math.round(all.m * 100)}%</span></div>
    <div class="top-actions"><button data-sc='{"type":"all"}'>今日のノルマから解く（残り${all.left}）</button></div>
    <div class="cs-links"><a class="cs-link-btn" href="kyozai.html#consama">📖 財理コンサマ</a><a class="cs-link-btn" href="kyozai.html#consama_kigyo">📖 企業法コンサマ</a></div>
    <label class="toggle-row"><input id="hide-head-list" type="checkbox"${hideHead ? " checked" : ""}><span>解答前に章・節・問番を隠す（おまかせ／混同G／章）</span></label>
    <div class="grp-head">混同グループ演習（既習2章以上で起動）</div>
    <div class="grp-grid">${grpBtns}</div></div>`;
  for (const [ch, c] of chs) {
    const o = summary(c.qs, now);
    const key = "c" + ch;
    html += `<details class="ch" data-k="${key}" ${openState[key] ? "open" : ""}><summary><span class="ch-title">第${ch}章 ${esc(titles[ch] || "")}</span>${gauge(o.m)}${cnt(o)}</summary>
      <div class="row"><span class="name">この章ぜんぶ</span>${solveBtn({ type: "ch", ch })}</div>`;
    for (const [sec, qs] of c.secs) {
      const so = summary(qs, now);
      const sk = key + "|" + sec;
      html += `<details class="sec" data-k="${esc(sk)}" data-ch="${ch}" data-sec="${esc(sec)}" ${openState[sk] ? "open" : ""}>
        <summary><span class="name">${esc(sec || "（節なし）")}</span>${gauge(so.m)}${cnt(so)}</summary><div class="qs"></div></details>`;
    }
    html += `</details>`;
  }
  const main = $("#main");
  main.innerHTML = html;
  const hh = $("#hide-head-list");
  if (hh) hh.onchange = () => setHideHead(hh.checked);
  main.querySelectorAll("details[data-k]").forEach((d) => {
    d.addEventListener("toggle", () => {
      if (d.open) openState[d.dataset.k] = 1; else delete openState[d.dataset.k];
      store.set("open", openState);
      if (d.classList.contains("sec") && d.open) fillSection(d);
    });
    if (d.classList.contains("sec") && d.open) fillSection(d);
  });
  main.onclick = onListClick;
}
function fillSection(d) {
  const box = d.querySelector(".qs");
  if (box.dataset.done) return;
  const ch = Number(d.dataset.ch), sec = d.dataset.sec, now = Date.now();
  let html = `<div class="row"><span class="name">この節ぜんぶ</span>${solveBtn({ type: "sec", ch, sec })}</div>`;
  for (const q of Q) {
    if (q.ch !== ch || q.sec !== sec) continue;
    const title = `${q.no ? "問題" + q.no : "AI問題"}　${esc(plain(q.q).slice(0, 26))}…`;
    const badge = isGrad(q.id) ? '<span class="chip grad">卒業</span>' : (inQuota(q, now) ? '<span class="count"><b>ノルマ</b></span>' : "");
    html += `<details class="q"><summary><span class="name">${title}</span>${gauge(mastery(q))}${badge}</summary>
      <div class="qbody" data-id="${esc(q.id)}"></div></details>`;
  }
  box.innerHTML = html; box.dataset.done = 1;
  box.querySelectorAll("details.q").forEach((qd) => qd.addEventListener("toggle", () => {
    const b = qd.querySelector(".qbody");
    if (!qd.open || b.dataset.done) return;
    renderQBody(b);
  }));
}
function renderQBody(b) {
  const q = byId.get(b.dataset.id);
  const s = stats.get(q.id);
  const gradNow = isGrad(q.id);
  b.innerHTML = `<div class="meta">${chips(q)}${gradNow ? '<span class="chip grad">卒業</span>' : ""}</div><div class="qtext">${rich(q.q)}</div>
    <details class="ans"><summary>解答と解説</summary>${answerHtml(q)}</details>
    ${memos.get(q.id) ? `<div class="memo-view"><span class="muted">メモ</span>${rich(memos.get(q.id))}</div>` : ""}
    <div class="stats">${s && s.n ? `${s.n}回・誤り${s.w}回・連続正答${s.s ?? "-"}${gradNow ? "（卒業）" : (isSleep(q) ? "（休眠）" : "")}` : `未着手${gradNow ? "（卒業）" : ""}`}</div>
    ${historyLine(q)}
    <div class="qbody-actions">${solveBtn({ type: "one", id: q.id })}<button class="grad-btn${gradNow ? " on" : ""}" data-grad="${esc(q.id)}">${gradNow ? "卒業を解除" : "卒業"}</button></div>`;
  b.dataset.done = 1;
}
function onListClick(e) {
  const gb = e.target.closest("[data-grad]");
  if (gb) {
    e.preventDefault();
    const id = gb.dataset.grad;
    setGrad(id, !isGrad(id));
    renderList();
    return;
  }
  const b = e.target.closest("[data-sc]");
  if (!b || b.disabled) return;
  e.preventDefault();
  commitCur();
  const sc = JSON.parse(b.dataset.sc);
  if (sc.type === "grp" && !isGrpValid(sc.id)) return;
  setScope(sc);
  recent = [];
  // 範囲を選び直したら、表示中の問題を引き継がず、その範囲でいちばん優先度の高い問題から出す
  setCur(sc.type === "one" ? { id: sc.id, stage: "q" } : null);
  renderQuiz(); window.scrollTo(0, 0);
}

// ---------- 履歴（解いた記録を新しい順に） ----------
let histFilter = store.get("histFilter", "all");   // all | ng
let histLimit = 100;
function renderHistory() {
  view = "history"; updateBar();
  const all = [];
  for (const arr of Object.values(logs)) for (const x of arr) if (x.m === undefined && byId.has(x.i)) all.push(x);
  all.sort((a, b) => b.t - a.t);
  const rows = histFilter === "ng" ? all.filter((x) => !x.r) : all;
  const wk = ["日", "月", "火", "水", "木", "金", "土"];
  // 日ごとの集計（絞り込みに関係なく、その日に解いた数）
  const perDay = new Map();
  for (const x of all) { const k = dayStart(x.t); const o = perDay.get(k) || { n: 0, ok: 0 }; o.n++; if (x.r) o.ok++; perDay.set(k, o); }
  let html = `<div class="filter"><button data-f="all" class="${histFilter === "all" ? "on" : ""}">すべて</button><button data-f="ng" class="${histFilter === "ng" ? "on" : ""}">× だけ</button></div>`;
  if (!rows.length) html += `<p class="muted pad">${all.length ? "× の記録はありません。" : "まだ記録がありません。解くとここに残ります。"}</p>`;
  let day = null;
  for (const x of rows.slice(0, histLimit)) {
    const k = dayStart(x.t);
    if (k !== day) {
      if (day !== null) html += `</div>`;
      day = k; const d = new Date(k), o = perDay.get(k);
      html += `<div class="hday"><div class="hhead">${d.getMonth() + 1}月${d.getDate()}日（${wk[d.getDay()]}）<span class="count">${o.n}問・○${o.ok} ×${o.n - o.ok}</span></div>`;
    }
    const q = byId.get(x.i), t = new Date(x.t);
    const hm = `${t.getHours()}:${String(t.getMinutes()).padStart(2, "0")}`;
    html += `<details class="q h"><summary><span class="${x.r ? "hok" : "hng"} hm">${x.r ? "○" : "×"}</span><span class="name">${esc(`第${q.ch}章 ${q.no ? "問題" + q.no : "AI問題"}　${plain(q.q).slice(0, 22)}…`)}</span><span class="count">${hm}</span></summary>
      <div class="qbody" data-id="${esc(q.id)}"></div></details>`;
  }
  if (day !== null) html += `</div>`;
  if (rows.length > histLimit) html += `<button class="btn sub" id="more">もっと見る（あと${rows.length - histLimit}件）</button>`;
  const main = $("#main");
  main.innerHTML = html;
  main.querySelectorAll(".filter button").forEach((b) => b.onclick = () => { histFilter = b.dataset.f; store.set("histFilter", histFilter); histLimit = 100; renderHistory(); });
  const more = $("#more"); if (more) more.onclick = () => { histLimit += 100; renderHistory(); };
  main.querySelectorAll("details.q").forEach((qd) => qd.addEventListener("toggle", () => {
    const b = qd.querySelector(".qbody");
    if (!qd.open || b.dataset.done) return;
    const q = byId.get(b.dataset.id);
    b.innerHTML = `<div class="meta"><span class="chip">${esc(q.sec)}</span>${chips(q)}</div><div class="qtext">${rich(q.q)}</div>
      <details class="ans"><summary>解答と解説</summary>${answerHtml(q)}</details>
      ${memos.get(q.id) ? `<div class="memo-view"><span class="muted">メモ</span>${rich(memos.get(q.id))}</div>` : ""}
      ${historyLine(q)}${solveBtn({ type: "one", id: q.id })}`;
    b.dataset.done = 1;
  }));
  main.onclick = onListClick;
}

// ---------- 設定 ----------
function renderSettings() {
  view = "settings"; updateBar();
  const token = store.get("token", "");
  const n = Object.values(logs).reduce((a, x) => a + x.length, 0);
  const seeded = Q.filter((q) => q.init).length;
  const gradJson = JSON.stringify([...gradSet]);
  $("#main").innerHTML = `<div class="card">
    <label class="f">GitHub のトークン（account_general の読み書きだけに絞ったもの）</label>
    <input id="tok" type="password" autocomplete="off" value="${esc(token)}" placeholder="github_pat_…">
    <button class="btn" id="save">保存して同期</button>
    <p class="note">トークンはこの端末の中だけに保存されます。</p>
    <p class="note">記録 ${n}件（未送信 ${pending.length}件）・問題 ${Q.length}問（Notion の記録を初期値にした問題 ${seeded}問）・卒業 ${gradSet.size}問・この端末 ${esc(device)}</p>
    <p class="note" id="msg"></p>
    <button class="btn sub" id="sync-now">今すぐ同期</button></div>
    <div class="card mt12">
      <label class="toggle-row"><input id="hide-head-set" type="checkbox"${hideHead ? " checked" : ""}><span>解答前に章・節・問番を隠す（おまかせ／混同G／章）</span></label>
      <label class="f" for="grad-io">手動卒業の控え（端末ローカル保存のJSON配列）</label>
      <textarea id="grad-io" rows="3" placeholder='["1-1","2-3"]'>${esc(gradJson)}</textarea>
      <div class="btn-row"><button class="btn sub" id="grad-copy">控えをコピー</button><button class="btn sub" id="grad-load">この内容で復元</button></div>
      <p class="note" id="grad-msg"></p>
    </div>`;
  $("#save").onclick = () => { store.set("token", $("#tok").value.trim()); meta = { qsha: null, shas: {} }; store.set("meta", meta); runSync(true); };
  $("#sync-now").onclick = () => runSync(true);
  $("#hide-head-set").onchange = (e) => setHideHead(e.target.checked);
  $("#grad-copy").onclick = async () => {
    const el = $("#grad-io"), gm = $("#grad-msg");
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(el.value);
      else { el.select(); document.execCommand("copy"); }
      gm.textContent = `コピーしました（${gradSet.size}問）。`;
    } catch { gm.textContent = "テキスト欄から手動でコピーしてください。"; }
  };
  $("#grad-load").onclick = () => {
    const gm = $("#grad-msg");
    try {
      const arr = JSON.parse($("#grad-io").value.trim() || "[]");
      if (!Array.isArray(arr) || !arr.every((x) => typeof x === "string" && x.trim())) throw new Error("文字列の配列ではありません");
      const valid = Q.length ? arr.filter((id) => byId.has(id)) : arr;
      gradSet = new Set(valid);
      store.set("grad", [...gradSet]);
      quotaCache = null;
      updateBar();
      const dropped = arr.length - valid.length;
      gm.textContent = `復元しました（${gradSet.size}問${dropped ? `・対象外${dropped}件を除外` : ""}）。`;
    } catch (e) { gm.textContent = "復元できませんでした：" + e.message; }
  };
}

// ---------- 同期 ----------
function showSync(text) {
  const el = $("#sync");
  if (text) { el.textContent = text; return; }
  if (!store.get("token", "")) { el.textContent = DEV ? "試験用" : "未設定"; return; }
  el.textContent = pending.length ? `未送信 ${pending.length}` : (navigator.onLine ? "同期済み" : "オフライン");
}
let syncTimer = null, syncing = false;
function scheduleSync() { clearTimeout(syncTimer); syncTimer = setTimeout(runSync, 1500); }

async function gh(path, opts = {}) {
  const token = store.get("token", "");
  return fetch(API + path, {
    cache: "no-store", ...opts,
    headers: { Authorization: `Bearer ${token}`, Accept: opts.raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", ...(opts.headers || {}) },
  });
}
function b64(text) {
  const bytes = new TextEncoder().encode(text);
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function rerender() { if (view === "list") renderList(); else if (view === "history") renderHistory(); else if (view === "settings") renderSettings(); else if (!cur || cur.stage === "q") renderQuiz(); else updateBar(); }

async function runSync(verbose) {
  const msg = (t) => { const m = $("#msg"); if (m) m.textContent = t; };
  if (!store.get("token", "") || syncing || !navigator.onLine) { showSync(); return; }
  syncing = true; showSync("同期中…");
  let changed = false;
  try {
    // 1. 問題（変わったときだけ取り直す）
    const list = await gh("");
    if (!list.ok) throw new Error(`一覧 ${list.status}`);
    const files = await list.json();
    const qf = files.find((f) => f.name === "questions.json");
    if (qf && (qf.sha !== meta.qsha || !Q.length)) {   // 端末の問題が消えていたら取り直す
      const r = await gh("/questions.json", { raw: true });
      if (!r.ok) throw new Error(`問題 ${r.status}`);
      const text = await r.text();
      await cacheData.set("questions.json", text);
      loadQuestions(text);
      meta.qsha = qf.sha; store.set("meta", meta); changed = true;
    }
    // 2. ほかの端末の記録
    const lr = await gh("/logs");
    const lfiles = lr.ok ? await lr.json() : [];
    for (const f of lfiles) {
      const id = f.name.replace(/\.json$/, "");
      if (id === device || meta.shas[id] === f.sha) continue;
      const r = await gh(`/logs/${f.name}`, { raw: true });
      if (!r.ok) continue;
      logs[id] = JSON.parse(await r.text()); meta.shas[id] = f.sha; changed = true;
    }
    // 3. この端末の記録を送る
    if (pending.length) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const cur0 = await gh(`/logs/${device}.json`);
        let sha, remote = [];
        if (cur0.ok) { const j = await cur0.json(); sha = j.sha; remote = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(j.content.replace(/\n/g, "")), (c) => c.charCodeAt(0)))); }
        const logKey = (x) => `${x.t}|${x.i}|${x.m !== undefined ? "m" : "r"}`;
        const seen = new Set(remote.map(logKey));
        const localSnap = (logs[device] || []).slice();
        const merged = remote.concat(localSnap.filter((x) => !seen.has(logKey(x)))).sort((a, b) => a.t - b.t);
        const sentKeys = new Set(merged.map(logKey));
        const put = await gh(`/logs/${device}.json`, {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: `log ${device}`, content: b64(JSON.stringify(merged)), ...(sha ? { sha } : {}) }),
        });
        if (put.ok) {
          const addedLocal = (logs[device] || []).filter((x) => !sentKeys.has(logKey(x)));
          logs[device] = merged.concat(addedLocal).sort((a, b) => a.t - b.t);
          pending = pending.filter((x) => !sentKeys.has(logKey(x)));
          changed = true;
          if (pending.length) scheduleSync();
          break;
        }
        if (put.status !== 409 && put.status !== 422) throw new Error(`送信 ${put.status}`);
      }
    }
    store.set("logs", logs); store.set("pending", pending); store.set("meta", meta);
    if (changed) { quotaBase = null; rebuildStats(); rerender(); }
    if (verbose) msg("同期しました。");
  } catch (e) {
    if (verbose) msg("同期できませんでした：" + e.message);
  } finally {
    syncing = false; showSync();
  }
}

function loadQuestions(text) {
  const d = JSON.parse(text);
  Q = d.questions; titles = d.titles || {};
  byId = new Map(Q.map((q) => [q.id, q]));
  quotaBase = null;
  rebuildStats();
}

// ---------- 起動 ----------
async function boot() {
  const parsedCheck = parseCheckHash();
  if (parsedCheck) {
    checkMode = parsedCheck;
    cur = null;
    try { history.replaceState(null, "", location.pathname + location.search); } catch {}
  }
  document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => {
    const v = b.dataset.v;
    if (v !== "quiz") checkMode = null;
    if (v === "quiz") renderQuiz(); else if (v === "list") renderList(); else if (v === "history") renderHistory(); else renderSettings();
    window.scrollTo(0, 0);
  }));
  let text = await cacheData.get("questions.json");
  if (DEV && !store.get("token", "")) {
    try { const r = await fetch("dev/questions.json", { cache: "no-store" }); if (r.ok) { text = await r.text(); await cacheData.set("questions.json", text); } } catch {}
  }
  if (text) loadQuestions(text);
  try {
    const rawRet = sessionStorage.getItem("tt.retState");
    if (rawRet) {
      sessionStorage.removeItem("tt.retState");
      const ret = JSON.parse(rawRet);
      if (!checkMode) {
        if (Array.isArray(ret.recent)) recent = ret.recent;
        if (ret.grpCursor && typeof ret.grpCursor === "object") grpCursor = ret.grpCursor;
        if (ret.fromView) view = ret.fromView;
      }
    }
  } catch {}
  if (checkMode) view = "quiz";
  showSync();
  if (!text && !store.get("token", "")) renderSettings();
  else if (view === "list") renderList();
  else if (view === "history") renderHistory();
  else if (view === "settings") renderSettings();
  else renderQuiz();
  runSync();
  addEventListener("online", () => runSync());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { runSync(); if (view !== "settings") updateBar(); } });
  if ("serviceWorker" in navigator && !DEV) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
boot();
