const AppError = require("../errors/AppError");

function positiveId(value, label) {
  if (!/^[1-9]\d*$/.test(value || "")) {
    throw new AppError(400, "INVALID_ID", `${label} must be a positive integer.`);
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new AppError(400, "INVALID_ID", `${label} must be a positive integer.`);
  return id;
}

function listQuery(req, allowedFilters) {
  const scalar = (name) => {
    const value = req.query[name];
    if (value !== undefined && typeof value !== "string") {
      throw new AppError(400, "INVALID_FILTER", `${name} must have one value.`);
    }
    return value;
  };
  const limitValue = scalar("limit");
  const offsetValue = scalar("offset");
  const limit = limitValue === undefined ? 50 : Number(limitValue);
  const offset = offsetValue === undefined ? 0 : Number(offsetValue);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
    throw new AppError(400, "INVALID_PAGINATION", "Limit must be 1-100 and offset must be a non-negative integer.");
  }
  const search = scalar("search") || "";
  if (search.length > 100) throw new AppError(400, "INVALID_SEARCH", "Search must be no more than 100 characters.");
  const filters = {};
  for (const [key, type] of Object.entries(allowedFilters)) {
    const value = scalar(key);
    if (value === undefined || value === "") continue;
    if (type === "id") {
      filters[key] = positiveId(value, key);
    } else {
      filters[key] = value;
    }
  }
  return { limit, offset, search: search.trim(), filters, status: filters.status };
}

function requestInfo(req) {
  return {
    ipAddress: req.ip,
    requestId: req.get("x-request-id")?.slice(0, 100) || null
  };
}

function createAdmissionController(service) {
  return {
    async listGrades(req, res) {
      res.status(200).json({ data: { grades: await service.listGrades() } });
    },

    async listAcademicYears(req, res) {
      res.status(200).json({ data: { academicYears: await service.listAcademicYears() } });
    },

    async submitApplication(req, res) {
      const application = await service.submitApplication(
        req.body || {},
        req.files || [],
        requestInfo(req),
        req.auth?.id || null
      );
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json({
        message: "Application submitted.",
        data: {
          application: {
            id: application.id,
            applicationNumber: application.applicationNumber,
            status: application.status,
            requestedGradeId: application.requestedGradeId,
            submittedAt: application.submittedAt
          },
          statusAccessCode: application.accessCode,
          statusAccessInstructions: "Save this access code; it is shown only once and is required to track the application."
        }
      });
    },

    async trackApplication(req, res) {
      const application = await service.trackApplication(req.body?.applicationNumber, req.body?.accessCode);
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ data: { application } });
    },

    async listApplications(req, res) {
      const query = listQuery(req, { status: "string" });
      const result = await service.listApplications(query, req.auth);
      res.status(200).json({ data: { applications: result.items, pagination: {
        total: result.total,
        limit: result.limit,
        offset: result.offset
      } } });
    },

    async getApplication(req, res) {
      const id = positiveId(req.params.id, "Application ID");
      const application = await service.getApplication(id, req.auth);
      res.status(200).json({ data: { application } });
    },

    async decideApplication(req, res) {
      const id = positiveId(req.params.id, "Application ID");
      const result = await service.decideApplication(id, req.body || {}, req.auth, requestInfo(req));
      res.status(200).json({
        message: result.alreadyApproved ? "Application was already approved." : "Application decision recorded.",
        data: result
      });
    },

    async getDocument(req, res) {
      const id = positiveId(req.params.id, "Document ID");
      const document = await service.getDocument(
        id,
        req.auth || null,
        req.get("x-application-number"),
        req.get("x-application-access-code")
      );
      const filename = document.originalName.replace(/[^\x20-\x7e]|["\\;]/g, "_").slice(0, 180) || "document";
      res.setHeader("Content-Type", document.mimeType);
      res.setHeader("Content-Length", document.buffer.length);
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "no-store");
      res.status(200).send(document.buffer);
    },

    async listStudents(req, res) {
      const query = listQuery(req, {
        studentStatus: "string",
        gradeId: "id",
        sectionId: "id",
        academicYearId: "id"
      });
      const result = await service.listStudents(query, req.auth);
      res.status(200).json({ data: { students: result.items, pagination: {
        total: result.total,
        limit: result.limit,
        offset: result.offset
      } } });
    },

    async getStudent(req, res) {
      const student = await service.getStudent(positiveId(req.params.id, "Student ID"), req.auth);
      res.status(200).json({ data: { student } });
    },

    async createDirectStudent(req, res) {
      const student = await service.createDirectStudent(req.body || {}, req.auth, requestInfo(req));
      res.status(201).json({ message: "Student registered.", data: { student } });
    },

    async updateStudent(req, res) {
      const student = await service.updateStudent(
        positiveId(req.params.id, "Student ID"),
        req.body || {},
        req.auth,
        requestInfo(req)
      );
      res.status(200).json({ message: "Student updated.", data: { student } });
    },

    async listEnrollments(req, res) {
      const query = listQuery(req, {
        studentId: "id",
        academicYearId: "id",
        gradeId: "id",
        sectionId: "id",
        status: "string",
        enrollmentType: "string"
      });
      const result = await service.listEnrollments(query, req.auth);
      res.status(200).json({ data: { enrollments: result.items, pagination: {
        total: result.total,
        limit: result.limit,
        offset: result.offset
      } } });
    },

    async createEnrollment(req, res) {
      const enrollment = await service.createEnrollment(req.body || {}, req.auth, requestInfo(req));
      res.status(201).json({ message: "Enrollment created.", data: { enrollment } });
    },

    async transferSection(req, res) {
      const enrollment = await service.transferSection(
        positiveId(req.params.id, "Enrollment ID"),
        req.body || {},
        req.auth,
        requestInfo(req)
      );
      res.status(200).json({ message: "Enrollment section transferred.", data: { enrollment } });
    }
  };
}

module.exports = createAdmissionController;
