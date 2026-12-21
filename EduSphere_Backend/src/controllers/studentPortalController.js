function createStudentPortalController(service, privateFileStore) {
  function positiveDocumentId(value) {
    if (!/^[1-9]\d*$/.test(value || "")) {
      const AppError = require("../errors/AppError");
      throw new AppError(400, "INVALID_ID", "Document ID must be a positive integer.");
    }
    return Number(value);
  }

  return {
    async dashboard(req, res) {
      res.status(200).json({ data: await service.getDashboard(req.auth.id) });
    },
    async profile(req, res) {
      res.status(200).json({ data: await service.getProfile(req.auth.id) });
    },
    async attendance(req, res) {
      res.status(200).json({ data: { attendance: await service.getAttendance(req.auth.id) } });
    },
    async timetable(req, res) {
      res.status(200).json({ data: await service.getTimetable(req.auth.id) });
    },
    async results(req, res) {
      res.status(200).json({ data: { results: await service.getPublishedResults(req.auth.id) } });
    },
    async documents(req, res) {
      res.status(200).json({ data: { documents: await service.getDocuments(req.auth.id) } });
    },
    async downloadDocument(req, res) {
      const documentId = positiveDocumentId(req.params.id);
      const document = await service.getAuthorizedDocument(req.auth.id, documentId);
      if (!privateFileStore) {
        const AppError = require("../errors/AppError");
        throw new AppError(503, "DOCUMENT_STORE_UNAVAILABLE", "The authorized document store is unavailable.");
      }
      const buffer = await privateFileStore.read(document.filePath);
      res.setHeader("Content-Type", document.mimeType);
      res.setHeader("Content-Disposition", `inline; filename="${document.originalName.replace(/[^\w.-]/g, "_")}"`);
      res.status(200).send(buffer);
    },
    async createCorrection(req, res) {
      const correction = await service.createCorrectionRequest(req.auth.id, req.body || {});
      res.status(201).json({ data: { correctionRequest: correction } });
    }
  };
}

module.exports = createStudentPortalController;
