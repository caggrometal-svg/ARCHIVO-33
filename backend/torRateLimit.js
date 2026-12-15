export function createRateLimiter({ windowMs = 60_000, max = 5 } = {}) {
  const buckets = new Map();

  return function rateLimit(req, res, next) {
    const key = String(req.ip || req.socket?.remoteAddress || "unknown");
    const now = Date.now();
    let bucket = buckets.get(key);

    if (!bucket || now - bucket.startedAt >= windowMs) {
      bucket = { startedAt: now, count: 0 };
      buckets.set(key, bucket);
    }

    if (bucket.count >= max) {
      const retryAfter = Math.max(1, Math.ceil((windowMs - (now - bucket.startedAt)) / 1000));
      res.set("Retry-After", String(retryAfter));
      return res.status(429).json({ status: "error", code: "TOR_RATE_LIMITED", retryAfter });
    }

    bucket.count += 1;
    if (buckets.size > 5000) {
      for (const [address, value] of buckets) {
        if (now - value.startedAt >= windowMs) buckets.delete(address);
      }
    }
    return next();
  };
}

export function createConcurrencyLimiter(maxConcurrent = 2) {
  let active = 0;

  return function limitConcurrency(_req, res, next) {
    if (active >= maxConcurrent) {
      res.set("Retry-After", "5");
      return res.status(503).json({ status: "error", code: "TOR_BUSY" });
    }

    active += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      active = Math.max(0, active - 1);
    };
    res.once("finish", release);
    res.once("close", release);
    return next();
  };
}
