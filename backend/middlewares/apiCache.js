const crypto = require('crypto');

/**
 * Auth-Isolated In-Memory GET Cache Middleware (TTL 30s)
 * - Isolates cache keys per Authorization token hash (zero cross-user data leak).
 * - Never caches auth, SSE streams, live GPS, or non-200 responses.
 * - Immediately invalidates cache on any mutating request (POST/PUT/PATCH/DELETE).
 */
const CACHE_TTL_MS = 30 * 1000;
const MAX_CACHE_ENTRIES = 200;
const responseCache = new Map();

const SKIP_PATTERNS = [
  '/auth',
  '/health',
  '/stream',
  '/seat-locks',
  '/seat-lock-config',
  '/live-gps',
  '/chat',
  '/system/redis',
  '/payment/webhook'
];

const hashAuth = (authHeader) => {
  if (!authHeader) return 'anon';
  return crypto.createHash('sha256').update(String(authHeader)).digest('hex').slice(0, 16);
};

const shouldSkipCache = (url) => {
  const lower = (url || '').toLowerCase();
  return SKIP_PATTERNS.some((p) => lower.includes(p));
};

const clearApiCache = () => {
  responseCache.clear();
};

const apiCacheMiddleware = (req, res, next) => {
  const method = (req.method || 'GET').toUpperCase();

  // Any write operation immediately invalidates cached GET responses
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        responseCache.clear();
      }
    });
    return next();
  }

  if (method !== 'GET' || shouldSkipCache(req.originalUrl)) {
    return next();
  }

  // Respect explicit no-cache requests from client
  if (req.headers['cache-control'] === 'no-cache') {
    return next();
  }

  const key = `${req.originalUrl}|${hashAuth(req.headers.authorization)}`;
  const cached = responseCache.get(key);
  if (cached && Date.now() < cached.expiresAt) {
    res.setHeader('X-Cache', 'HIT');
    return res.status(200).json(cached.body);
  }

  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode === 200 && body && body.success !== false) {
      if (responseCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = responseCache.keys().next().value;
        if (oldestKey) responseCache.delete(oldestKey);
      }
      responseCache.set(key, {
        body,
        expiresAt: Date.now() + CACHE_TTL_MS
      });
    }
    res.setHeader('X-Cache', 'MISS');
    return originalJson(body);
  };

  return next();
};

module.exports = { apiCacheMiddleware, clearApiCache };
