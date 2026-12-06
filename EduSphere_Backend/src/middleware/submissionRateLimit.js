const AppError = require("../errors/AppError");

function createSubmissionRateLimit({ limit = 5, windowMs = 60 * 60 * 1000, now = Date.now } = {}) {
  const attempts = new Map();
  return function submissionRateLimit(req, res, next) {
    const time = now();
    for (const [ip, entry] of attempts) {
      if (entry.resetAt <= time) attempts.delete(ip);
    }
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const entry = attempts.get(ip);
    if (entry && entry.count >= limit) {
      return next(new AppError(429, "APPLICATION_RATE_LIMITED", "Too many application submissions. Please try again later."));
    }
    attempts.set(ip, entry
      ? { count: entry.count + 1, resetAt: entry.resetAt }
      : { count: 1, resetAt: time + windowMs });
    return next();
  };
}

module.exports = createSubmissionRateLimit;
