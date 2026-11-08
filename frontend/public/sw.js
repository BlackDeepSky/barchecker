const CACHE = "barchecker-v1"
// Cap on runtime-cached entries. Hashed build assets accumulate across deploys (each build
// produces new filenames), so without a cap the cache would grow without bound; we evict the
// oldest entries once over the limit.
const MAX_ENTRIES = 60

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/"])))
  self.skipWaiting()
})

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  )
})

async function trimCache(cache) {
  const keys = await cache.keys()
  // cache.keys() preserves insertion order, so the front of the list is the oldest.
  for (let i = 0; i < keys.length - MAX_ENTRIES; i++) {
    await cache.delete(keys[i])
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request
  if (req.method !== "GET" || req.url.includes("/api/")) return
  // Only ever cache our own assets; cross-origin requests pass straight through.
  if (new URL(req.url).origin !== self.location.origin) return
  // Network-first so users get fresh content, falling back to cache when offline.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const clone = res.clone()
          caches.open(CACHE).then((c) => c.put(req, clone).then(() => trimCache(c)))
        }
        return res
      })
      .catch(() => caches.match(req))
  )
})
