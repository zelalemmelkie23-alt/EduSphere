const AppError = require("../errors/AppError");

const LISTS = {
  academicYears: { key: "academicYears", filters: ["status"] },
  terms: { key: "terms", filters: ["academicYearId", "status"] },
  grades: { key: "grades", filters: [] },
  sections: { key: "sections", filters: ["academicYearId", "gradeId", "status"] },
  subjects: { key: "subjects", filters: ["isActive"] },
  teachers: { key: "teachers", filters: ["employmentStatus"] },
  teacherAssignments: { key: "teacherAssignments", filters: ["teacherId", "subjectId", "sectionId", "academicYearId", "status"] },
  attendanceAssignments: { key: "attendanceAssignments", filters: ["teacherId", "sectionId", "academicYearId", "active"] }
};

function positiveId(value, label) {
  if (!/^[1-9]\d*$/.test(value || "")) {
    throw new AppError(400, "INVALID_ID", `${label} must be a positive integer.`);
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new AppError(400, "INVALID_ID", `${label} must be a positive integer.`);
  return id;
}

function listQuery(req, definition) {
  if ((req.query.limit !== undefined && typeof req.query.limit !== "string")
    || (req.query.offset !== undefined && typeof req.query.offset !== "string")) {
    throw new AppError(400, "INVALID_PAGINATION", "Limit and offset must each have one integer value.");
  }
  const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
    throw new AppError(400, "INVALID_PAGINATION", "Limit must be 1-100 and offset must be a non-negative integer.");
  }
  if (typeof req.query.search !== "undefined" && (typeof req.query.search !== "string" || req.query.search.length > 100)) {
    throw new AppError(400, "INVALID_SEARCH", "Search must be no more than 100 characters.");
  }
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const filters = {};
  for (const key of definition.filters) {
    const value = req.query[key];
    if (value !== undefined) {
      if (typeof value !== "string") {
        throw new AppError(400, "INVALID_FILTER", `${key} must have one value.`);
      }
      if (["academicYearId", "gradeId", "teacherId", "subjectId", "sectionId"].includes(key)) {
        filters[key] = positiveId(value, key);
      } else if (["active", "isActive"].includes(key)) {
        if (!["true", "false", "0", "1"].includes(value)) {
          throw new AppError(400, "INVALID_FILTER", `${key} must be true or false.`);
        }
        filters[key] = value === "true" || value === "1" ? 1 : 0;
      } else {
        filters[key] = value;
      }
    }
  }
  return { search, filters, limit, offset };
}

function createAcademicController(service) {
  function requestInfo(req) {
    return {
      ipAddress: req.ip,
      requestId: req.get("x-request-id")?.slice(0, 100) || null
    };
  }

  function list(entity) {
    return async (req, res) => {
      const query = listQuery(req, entity);
      const permissions = req.auth.permissions || [];
      const isSuperAdmin = (req.auth.roles || []).includes("Super Admin");
      const canManageAcademics = isSuperAdmin || permissions.includes("academics.manage");
      const canManageTeachers = isSuperAdmin || permissions.includes("teachers.manage");
      const canManageAttendance = isSuperAdmin || permissions.includes("attendance.assign");
      if (entity.key === "sections" && !canManageAcademics) {
        query.filters.teacherUserId = req.auth.id;
      }
      if (entity.key === "subjects" && !canManageTeachers) {
        query.filters.teacherUserId = req.auth.id;
      }
      if (entity.key === "teacherAssignments" && !canManageTeachers) {
        query.filters.teacherUserId = req.auth.id;
        query.filters.status = "Active";
      }
      if (entity.key === "attendanceAssignments" && !canManageAttendance) {
        query.filters.teacherUserId = req.auth.id;
        query.filters.active = 1;
      }
      const { items, total, limit, offset } = await service.list(entity.key, query);
      res.status(200).json({ data: { [entity.key]: items, pagination: { total, limit, offset } } });
    };
  }

  function create(method, key, label) {
    return async (req, res) => {
      const result = await service[method](req.body || {}, req.auth, requestInfo(req));
      res.status(201).json({ message: `${label} created.`, data: { [key]: result } });
    };
  }

  function update(method, key, label) {
    return async (req, res) => {
      const id = positiveId(req.params.id, `${label} ID`);
      const result = await service[method](id, req.body || {}, req.auth, requestInfo(req));
      res.status(200).json({ message: `${label} updated.`, data: { [key]: result } });
    };
  }

  return {
    lists: Object.fromEntries(Object.entries(LISTS).map(([name, definition]) => [name, list(definition)])),
    async listTeacherAccounts(req, res) {
      const { search, limit, offset } = listQuery(req, { filters: [] });
      const { items, total } = await service.listTeacherAccounts({ search, limit, offset });
      res.status(200).json({ data: { teacherAccounts: items, pagination: { total, limit, offset } } });
    },
    createAcademicYear: create("createAcademicYear", "academicYear", "Academic year"),
    updateAcademicYear: update("updateAcademicYear", "academicYear", "Academic year"),
    createTerm: create("createTerm", "term", "Term"),
    updateTerm: update("updateTerm", "term", "Term"),
    createSection: create("createSection", "section", "Section"),
    updateSection: update("updateSection", "section", "Section"),
    createSubject: create("createSubject", "subject", "Subject"),
    updateSubject: update("updateSubject", "subject", "Subject"),
    createTeacher: create("createTeacher", "teacher", "Teacher"),
    updateTeacher: update("updateTeacher", "teacher", "Teacher"),
    createTeacherAssignment: create("createTeacherAssignment", "assignment", "Teacher assignment"),
    updateTeacherAssignment: update("updateTeacherAssignment", "assignment", "Teacher assignment"),
    createAttendanceAssignment: create("createAttendanceAssignment", "assignment", "Attendance-controller assignment"),
    updateAttendanceAssignment: update("updateAttendanceAssignment", "assignment", "Attendance-controller assignment")
  };
}

module.exports = createAcademicController;
