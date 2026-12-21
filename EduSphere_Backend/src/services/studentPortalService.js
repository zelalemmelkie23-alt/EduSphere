const AppError = require("../errors/AppError");

function createStudentPortalService(repository) {
  return {
    getProfile(userId) {
      return repository.getProfile(userId);
    },
    getDashboard(userId) {
      return repository.getDashboard(userId);
    },
    getAttendance(userId) {
      return repository.getAttendance(userId);
    },
    getTimetable(userId) {
      return repository.getTimetable(userId);
    },
    getPublishedResults(userId) {
      return repository.getPublishedResults(userId);
    },
    getDocuments(userId) {
      return repository.getDocuments(userId);
    },
    getAuthorizedDocument(userId, documentId) {
      return repository.getAuthorizedDocument(userId, documentId);
    },
    async createCorrectionRequest(userId, input) {
      if (!input || typeof input !== "object") throw new AppError(400, "INVALID_INPUT", "Provide correction request data.");
      return repository.createCorrectionRequest(userId, {
        fieldName: input.fieldName,
        requestedValue: input.requestedValue,
        reason: input.reason
      });
    }
  };
}

module.exports = createStudentPortalService;
