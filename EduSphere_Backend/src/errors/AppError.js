class AppError extends Error {
  constructor(statusCode, code, message, options = {}) {
    super(message, options);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    if (options.details !== undefined) this.details = options.details;
  }
}

module.exports = AppError;
