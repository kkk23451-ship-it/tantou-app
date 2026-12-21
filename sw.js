// アプリの枠を端末に保存し、通信なしでも開けるようにする。
// オンライン時は新しい版を優先して取得し（1.5秒でタイムアウト）、オフライン時や低速時は保存した枠を返す。
// GitHub への問い合わせ（問題と記録、教材）はここでは扱わない。問題を保存した "data" と教材を保存した "kyozai-data" の入れ物は消さない。
const CACHE = "shell-v20";
const SHELL = ["./", "index.html", "app.js", "style.css", "manifest.json", "icon-180.png", "icon-512.png",
  "kyozai.html", "kyozai.js", "kyozai.css"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) =>
      Promise.all(SHELL.map(async (u) => {
        const r = await fetch(new Request(u, { cache: "reload" }));
        if (!r.ok) throw new Error(`${u}: ${r.status}`);
        await c.put(u, r);
      }))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("shell-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/dev/")) return;
  const cacheKey = url.origin + url.pathname;
  const net = fetch(url.href, { cache: "no-cache" }).then(async (r) => {
    if (r.ok) {
      const c = await caches.open(CACHE);
      await c.put(cacheKey, r.clone());
    }
    return r;
  }).catch(() => null);
  e.waitUntil(net);
  e.respondWith(
    (async () => {
      const c = await caches.open(CACHE);
      const hit = await c.match(e.request, { ignoreSearch: true });
      if (!hit) return (await net) || new Response("offline", { status: 503 });
      const raced = await Promise.race([
        net,
        new Promise((res) => setTimeout(() => res(null), 1500))
      ]);
      return (raced && raced.ok) ? raced : hit;
    })()
  );
});
