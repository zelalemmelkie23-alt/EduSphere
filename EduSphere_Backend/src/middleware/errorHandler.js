const AppError = require("../errors/AppError");

function createErrorHandler(logger = console) {
  return function errorHandler(error, req, res, next) {
    if (res.headersSent) {
      return next(error);
    }

    const malformedJson = error.type === "entity.parse.failed";
    const multerFileTooLarge = error.code === "LIMIT_FILE_SIZE";
    const multerLimit = error.name === "MulterError";
    const statusCode = error instanceof AppError
      ? error.statusCode
      : multerFileTooLarge ? 413 : malformedJson || multerLimit ? 400 : 500;
    const code = error instanceof AppError
      ? error.code
      : multerFileTooLarge ? "DOCUMENT_TOO_LARGE"
        : malformedJson ? "INVALID_JSON"
          : multerLimit ? "INVALID_UPLOAD" : "INTERNAL_SERVER_ERROR";
    const message = error instanceof AppError
      ? error.message
      : multerFileTooLarge ? "Each document must be no larger than 5 MB."
        : malformedJson ? "The request body contains invalid JSON."
          : multerLimit ? "The uploaded documents exceed the allowed upload limits."
            : "An unexpected error occurred.";

    if (statusCode >= 500) {
      logger.error("Request failed:", error.cause || error);
    }

    const responseError = { code, message };
    if (error instanceof AppError && error.details !== undefined) responseError.details = error.details;
    res.status(statusCode).json({ error: responseError });
  };
}

module.exports = createErrorHandler;
