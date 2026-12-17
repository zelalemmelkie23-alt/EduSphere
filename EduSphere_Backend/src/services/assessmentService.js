const AppError = require("../errors/AppError");

function positiveInteger(value, label) {
  if ((typeof value === "string" && !/^[1-9]\d*$/.test(value))
    || !Number.isSafeInteger(Number(value)) || Number(value) < 1) {
    throw new AppError(400, "INVALID_INPUT", `${label} must be a positive integer.`);
  }
  return Number(value);
}

function requiredString(value, label, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new AppError(400, "INVALID_INPUT", `${label} is required and must be no more than ${maxLength} characters.`);
  }
  return value.trim();
}

function optionalReason(value) {
  if (value === undefined || value === null || value === "") return null;
  return requiredString(value, "Reason", 1000);
}

function decimalValue(value, label, { minimum = 0, maximum } = {}) {
  const text = String(value);
  const maximumValue = maximum === undefined ? 99999.99 : maximum;
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text)) {
    throw new AppError(400, "INVALID_DECIMAL", `${label} must be a non-negative decimal with at most two fractional digits.`);
  }
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < minimum || amount > maximumValue) {
    throw new AppError(400, "INVALID_DECIMAL", `${label} must be between ${minimum} and ${maximumValue}.`);
  }
  return text;
}

function booleanValue(value, label) {
  if (typeof value !== "boolean" && value !== 0 && value !== 1) {
    throw new AppError(400, "INVALID_INPUT", `${label} must be a boolean.`);
  }
  return Boolean(value);
}

function dateValue(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(400, "INVALID_DATE", "Assessment date must use YYYY-MM-DD format.");
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new AppError(400, "INVALID_DATE", "Assessment date must be a valid calendar date.");
  }
  return value;
}

function mapDatabaseError(error, entity) {
  if (error.code === "ER_DUP_ENTRY") {
    throw new AppError(409, `${entity}_ALREADY_EXISTS`, `A conflicting ${entity.replace(/_/g, " ")} already exists.`);
  }
  if (error.code === "ER_NO_REFERENCED_ROW_2") {
    throw new AppError(400, "INVALID_REFERENCE", "One or more selected records do not exist.");
  }
  if (error.code === "ER_SIGNAL_EXCEPTION") {
    throw new AppError(409, "ACADEMIC_SCOPE_CONFLICT", "The operation conflicts with the configured academic or assessment scope.");
  }
  throw error;
}

function createAssessmentService(repository) {
  async function run(entity, operation) {
    try {
      return await operation();
    } catch (error) {
      mapDatabaseError(error, entity);
    }
  }

  return {
    listGradingSchemes(actor, filters, pagination) {
      return repository.listGradingSchemes(filters, pagination, actor);
    },
    async createGradingScheme(input, actor, request) {
      const scheme = {
        name: requiredString(input.name, "Grading scheme name", 100),
        academicYearId: positiveInteger(input.academicYearId, "Academic year ID"),
        gradeId: positiveInteger(input.gradeId, "Grade ID"),
        subjectId: positiveInteger(input.subjectId, "Subject ID"),
        termId: positiveInteger(input.termId, "Term ID")
      };
      return run("grading_scheme", () => repository.createGradingScheme(scheme, actor.id, request));
    },
    async updateGradingScheme(id, input, actor, request) {
      const schemeId = positiveInteger(id, "Grading scheme ID");
      if (!["Active", "Archived"].includes(input.status)) {
        throw new AppError(400, "INVALID_SCHEME_STATUS", "A draft grading scheme can only be activated or archived.");
      }
      return run("grading_scheme", () =>
        repository.updateGradingScheme(schemeId, { status: input.status }, actor.id, request));
    },
    listCategories(schemeId, actor) {
      return repository.listCategories(positiveInteger(schemeId, "Grading scheme ID"), actor);
    },
    async createCategory(schemeId, input, actor, request) {
      const category = {
        name: requiredString(input.name, "Category name", 100),
        weightPercentage: decimalValue(input.weightPercentage, "Category weight", { minimum: 0.01, maximum: 100 }),
        isActive: input.isActive === undefined ? true : booleanValue(input.isActive, "isActive")
      };
      return run("assessment_category", () =>
        repository.createCategory(positiveInteger(schemeId, "Grading scheme ID"), category, actor.id, request));
    },
    async updateCategory(id, input, actor, request) {
      const updates = {};
      if (input.name !== undefined) updates.name = requiredString(input.name, "Category name", 100);
      if (input.weightPercentage !== undefined) {
        updates.weightPercentage = decimalValue(input.weightPercentage, "Category weight", { minimum: 0.01, maximum: 100 });
      }
      if (input.isActive !== undefined) updates.isActive = booleanValue(input.isActive, "isActive");
      if (!Object.keys(updates).length) throw new AppError(400, "EMPTY_UPDATE", "Provide at least one category field to update.");
      return run("assessment_category", () =>
        repository.updateCategory(positiveInteger(id, "Category ID"), updates, actor.id, request));
    },
    listAssignments(actor, pagination) {
      return repository.listAssignments(actor, pagination);
    },
    listAssessments(actor, filters, pagination) {
      return repository.listAssessments(actor, filters, pagination);
    },
    async createAssessment(input, actor, request) {
      const assessment = {
        teacherAssignmentId: positiveInteger(input.teacherAssignmentId, "Teacher assignment ID"),
        categoryId: positiveInteger(input.categoryId, "Category ID"),
        termId: positiveInteger(input.termId, "Term ID"),
        title: requiredString(input.title, "Assessment title", 150),
        maxScore: decimalValue(input.maxScore, "Maximum score", { minimum: 0.01 }),
        assessmentDate: dateValue(input.assessmentDate)
      };
      return run("assessment", () => repository.createAssessment(assessment, actor, request));
    },
    listAssessmentMarks(assessmentId, actor) {
      return repository.listAssessmentMarks(positiveInteger(assessmentId, "Assessment ID"), actor);
    },
    async saveMarks(assessmentId, input, actor, request) {
      if (!Array.isArray(input.marks) || input.marks.length === 0 || input.marks.length > 500) {
        throw new AppError(400, "INVALID_MARKS", "Provide between 1 and 500 marks.");
      }
      const seen = new Set();
      const marks = input.marks.map((item) => {
        const enrollmentId = positiveInteger(item.enrollmentId, "Enrollment ID");
        if (seen.has(enrollmentId)) {
          throw new AppError(400, "DUPLICATE_MARK_IN_REQUEST", "Each enrollment can appear only once in a mark-entry request.");
        }
        seen.add(enrollmentId);
        return {
          enrollmentId,
          score: decimalValue(item.score, "Mark", { minimum: 0 })
        };
      });
      const reason = optionalReason(input.reason);
      return run("mark", () =>
        repository.saveMarks(positiveInteger(assessmentId, "Assessment ID"), marks, actor, reason, request));
    },
    async submitResults(assignmentId, termId, actor, request) {
      return run("result", () =>
        repository.submitResults(
          positiveInteger(assignmentId, "Teacher assignment ID"),
          positiveInteger(termId, "Term ID"),
          actor,
          request
        ));
    },
    listResults(actor, filters, pagination) {
      return repository.listResults(actor, filters, pagination);
    },
    async transitionResult(id, action, input, actor, request) {
      const reason = optionalReason(input.reason);
      if (action === "return" && !reason) {
        throw new AppError(400, "REVIEW_REASON_REQUIRED", "Provide a reason when returning a result.");
      }
      return run("result", () =>
        repository.transitionResult(positiveInteger(id, "Result ID"), action, actor, reason, request));
    },
    resultHistory(id) {
      return repository.resultHistory(positiveInteger(id, "Result ID"));
    },
    listStudentPublishedResults(userId, filters, pagination) {
      return repository.listStudentPublishedResults(userId, filters, pagination);
    }
  };
}

module.exports = createAssessmentService;
