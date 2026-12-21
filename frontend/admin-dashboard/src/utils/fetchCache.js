/**
 * Safe Client-Side GET Fetch Cache (TTL 25s)
 * - Speeds up tab switching in Admin Dashboard to 0ms.
 * - Keyed by URL + Authorization header (no cross-user cache leak).
 * - Never caches auth, SSE streams, live GPS, or external routing requests.
 * - Immediately clears cache on any POST / PUT / PATCH / DELETE request.
 */
const TTL_MS = 25 * 1000;
const MAX_ENTRIES = 120;
const getCache = new Map();

const SKIP_PATTERNS = [
  '/auth/',
  '/stream',
  '/seat-locks',
  '/seat-lock-config',
  '/live-gps',
  '/health',
  '/face-models',
  'project-osrm.org',
  'openstreetmap.org'
];

const shouldSkip = (url) => {
  const lower = String(url || '').toLowerCase();
  return SKIP_PATTERNS.some((p) => lower.includes(p));
};

const getAuthHeader = (headers) => {
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    return headers.get('Authorization') || headers.get('authorization') || '';
  }
  return headers.Authorization || headers.authorization || '';
};

export function installFetchCache() {
  if (typeof window === 'undefined' || window.__anbinhFetchCacheInstalled) return;
  window.__anbinhFetchCacheInstalled = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
    const method = (init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase();

    // Clear GET cache on any mutating request so UI always sees fresh data after edits
    if (method !== 'GET' && method !== 'HEAD') {
      getCache.clear();
      return originalFetch(input, init);
    }

    if (shouldSkip(url)) {
      return originalFetch(input, init);
    }

    const auth = getAuthHeader(init.headers);
    const cacheKey = `${url}|${auth}`;
    const cached = getCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.response.clone();
    }

    const res = await originalFetch(input, init);
    if (res && res.ok && res.status === 200) {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        if (getCache.size >= MAX_ENTRIES) {
          const firstKey = getCache.keys().next().value;
          if (firstKey) getCache.delete(firstKey);
        }
        getCache.set(cacheKey, {
          response: res.clone(),
          expiresAt: Date.now() + TTL_MS
        });
      }
    }
    return res;
  };
}
