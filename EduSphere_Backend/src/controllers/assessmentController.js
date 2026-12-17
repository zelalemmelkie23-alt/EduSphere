const AppError = require("../errors/AppError");

const SCHEME_FILTERS = ["academicYearId", "gradeId", "subjectId", "termId", "status"];
const ASSESSMENT_FILTERS = ["teacherAssignmentId", "termId", "categoryId", "status"];
const RESULT_FILTERS = ["academicYearId", "gradeId", "sectionId", "termId", "subjectId", "status"];

function positiveId(value, label) {
  if (!/^[1-9]\d*$/.test(value || "")) {
    throw new AppError(400, "INVALID_ID", `${label} must be a positive integer.`);
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new AppError(400, "INVALID_ID", `${label} must be a positive integer.`);
  return id;
}

function paginationQuery(req, allowedFilters) {
  const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
    throw new AppError(400, "INVALID_PAGINATION", "Limit must be 1-100 and offset must be a non-negative integer.");
  }
  if (req.query.search !== undefined
    && (typeof req.query.search !== "string" || req.query.search.length > 100)) {
    throw new AppError(400, "INVALID_SEARCH", "Search must be a single value of no more than 100 characters.");
  }
  const filters = { search: typeof req.query.search === "string" ? req.query.search.trim() : "" };
  for (const key of allowedFilters) {
    const value = req.query[key];
    if (value === undefined) continue;
    if (["academicYearId", "gradeId", "subjectId", "termId", "sectionId", "teacherAssignmentId", "categoryId"].includes(key)) {
      filters[key] = positiveId(value, key);
    } else {
      if (typeof value !== "string" || value.length > 30) {
        throw new AppError(400, "INVALID_FILTER", `${key} must have one valid value.`);
      }
      filters[key] = value;
    }
  }
  return { filters, pagination: { limit, offset } };
}

function createAssessmentController(service) {
  function requestInfo(req) {
    return {
      ipAddress: req.ip,
      requestId: req.get("x-request-id")?.slice(0, 100) || null
    };
  }

  function list(method, responseKey, allowedFilters) {
    return async (req, res) => {
      const { filters, pagination } = paginationQuery(req, allowedFilters);
      const { items, total, limit, offset } = await service[method](req.auth, filters, pagination);
      res.status(200).json({ data: { [responseKey]: items, pagination: { total, limit, offset } } });
    };
  }

  function write(method, key, status = 201) {
    return async (req, res) => {
      const result = await service[method](req.params.id, req.body || {}, req.auth, requestInfo(req));
      res.status(status).json({ data: { [key]: result } });
    };
  }

  return {
    listGradingSchemes: list("listGradingSchemes", "gradingSchemes", SCHEME_FILTERS),
    async createGradingScheme(req, res) {
      const scheme = await service.createGradingScheme(req.body || {}, req.auth, requestInfo(req));
      res.status(201).json({ data: { gradingScheme: scheme } });
    },
    updateGradingScheme: write("updateGradingScheme", "gradingScheme", 200),
    async listCategories(req, res) {
      const items = await service.listCategories(req.params.id, req.auth);
      res.status(200).json({ data: { categories: items } });
    },
    async createCategory(req, res) {
      const category = await service.createCategory(req.params.id, req.body || {}, req.auth, requestInfo(req));
      res.status(201).json({ data: { category } });
    },
    updateCategory: write("updateCategory", "category", 200),
    async listAssignments(req, res) {
      const { pagination } = paginationQuery(req, []);
      const { items, total, limit, offset } = await service.listAssignments(req.auth, pagination);
      res.status(200).json({ data: { teacherAssignments: items, pagination: { total, limit, offset } } });
    },
    listAssessments: list("listAssessments", "assessments", ASSESSMENT_FILTERS),
    async createAssessment(req, res) {
      const assessment = await service.createAssessment(req.body || {}, req.auth, requestInfo(req));
      res.status(201).json({ data: { assessment } });
    },
    async listAssessmentMarks(req, res) {
      const result = await service.listAssessmentMarks(req.params.id, req.auth);
      res.status(200).json({ data: result });
    },
    async saveMarks(req, res) {
      const marks = await service.saveMarks(req.params.id, req.body || {}, req.auth, requestInfo(req));
      res.status(200).json({ data: { marks } });
    },
    async submitResults(req, res) {
      const results = await service.submitResults(
        req.params.assignmentId,
        req.params.termId,
        req.auth,
        requestInfo(req)
      );
      res.status(200).json({ message: "Results submitted for review.", data: { results } });
    },
    listResults: list("listResults", "results", RESULT_FILTERS),
    async approveResult(req, res) {
      const result = await service.transitionResult(req.params.id, "approve", req.body || {}, req.auth, requestInfo(req));
      res.status(200).json({ message: "Result approved.", data: { result } });
    },
    async returnResult(req, res) {
      const result = await service.transitionResult(req.params.id, "return", req.body || {}, req.auth, requestInfo(req));
      res.status(200).json({ message: "Result returned for correction.", data: { result } });
    },
    async publishResult(req, res) {
      const result = await service.transitionResult(req.params.id, "publish", req.body || {}, req.auth, requestInfo(req));
      res.status(200).json({ message: "Result published.", data: { result } });
    },
    async resultHistory(req, res) {
      const history = await service.resultHistory(req.params.id);
      res.status(200).json({ data: { history } });
    },
    async studentResults(req, res) {
      const { filters, pagination } = paginationQuery(req, ["academicYearId", "termId"]);
      const { items, total, limit, offset } = await service.listStudentPublishedResults(
        req.auth.id,
        filters,
        pagination
      );
      res.status(200).json({ data: { results: items, pagination: { total, limit, offset } } });
    }
  };
}

module.exports = createAssessmentController;
