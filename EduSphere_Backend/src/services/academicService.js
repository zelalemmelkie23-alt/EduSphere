const AppError = require("../errors/AppError");

const STATUSES = ["Planned", "Active", "Closed"];
const SECTION_STATUSES = ["Planned", "Open", "Closed"];
const EMPLOYMENT_STATUSES = ["Active", "Inactive", "On Leave"];
const ASSIGNMENT_STATUSES = ["Active", "Inactive"];

function positiveInteger(value, label) {
  if (typeof value === "string" && !/^[1-9]\d*$/.test(value)) {
    throw new AppError(400, "INVALID_INPUT", `${label} must be a positive integer.`);
  }
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new AppError(400, "INVALID_INPUT", `${label} must be a positive integer.`);
  }
  return number;
}

function requiredString(value, label, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new AppError(400, "INVALID_INPUT", `${label} is required and must be no more than ${maxLength} characters.`);
  }
  return value.trim();
}

function dateValue(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(400, "INVALID_DATE", `${label} must be a valid date in YYYY-MM-DD format.`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new AppError(400, "INVALID_DATE", `${label} must be a valid date in YYYY-MM-DD format.`);
  }
  return value;
}

function enumValue(value, allowed, label) {
  if (!allowed.includes(value)) {
    throw new AppError(400, "INVALID_INPUT", `${label} must be one of: ${allowed.join(", ")}.`);
  }
  return value;
}

function booleanValue(value, label) {
  if (typeof value !== "boolean" && value !== 0 && value !== 1) {
    throw new AppError(400, "INVALID_INPUT", `${label} must be a boolean.`);
  }
  return Boolean(value);
}

function validateDateRange(startDate, endDate, label, strictlyAfter = false) {
  if (strictlyAfter ? endDate <= startDate : endDate < startDate) {
    throw new AppError(400, "INVALID_DATE_RANGE", `${label} end date must be ${strictlyAfter ? "after" : "on or after"} the start date.`);
  }
}

function mapDuplicate(error, entity) {
  if (error.code === "ER_DUP_ENTRY") {
    throw new AppError(409, `${entity.toUpperCase()}_ALREADY_EXISTS`, `A conflicting ${entity.replaceAll("_", " ")} already exists.`);
  }
  if (error.code === "ER_NO_REFERENCED_ROW_2") {
    throw new AppError(400, "INVALID_REFERENCE", "One or more selected records do not exist.");
  }
  if (error.code === "ER_SIGNAL_EXCEPTION") {
    if (/closed academic year/i.test(error.message)) {
      throw new AppError(409, "ACADEMIC_YEAR_CLOSED", "Academic-year configuration is closed.");
    }
    if (/capacity/i.test(error.message)) {
      throw new AppError(409, "SECTION_CAPACITY_REACHED", "The operation would exceed the section's configured capacity.");
    }
    if (/term dates/i.test(error.message)) {
      throw new AppError(400, "TERM_OUTSIDE_ACADEMIC_YEAR", "Term dates must fall within the selected academic year.");
    }
    if (/academic year dates/i.test(error.message)) {
      throw new AppError(409, "ACADEMIC_YEAR_HAS_TERMS", "Academic year dates cannot exclude existing terms.");
    }
  }
  throw error;
}

function createAcademicService(repository) {
  async function run(entity, operation) {
    try {
      return await operation();
    } catch (error) {
      mapDuplicate(error, entity);
    }
  }

  async function requireAcademicYear(id) {
    const year = await repository.findAcademicYear(id);
    if (!year) throw new AppError(400, "ACADEMIC_YEAR_NOT_FOUND", "The selected academic year does not exist.");
    return year;
  }

  async function requireTermDates(yearId, startDate, endDate) {
    const year = await requireAcademicYear(yearId);
    if (year.status === "Closed") {
      throw new AppError(409, "ACADEMIC_YEAR_CLOSED", "Terms cannot be added or changed in a closed academic year.");
    }
    if (startDate < year.startDate || endDate > year.endDate) {
      throw new AppError(400, "TERM_OUTSIDE_ACADEMIC_YEAR", "Term dates must fall within the selected academic year.");
    }
  }

  return {
    list(entity, query) {
      return repository.list(entity, query);
    },
    listTeacherAccounts(query) {
      return repository.listTeacherAccounts(query);
    },

    async createAcademicYear(input, actor, request) {
      const name = requiredString(input.name, "Academic year name", 50);
      const startDate = dateValue(input.startDate, "Start date");
      const endDate = dateValue(input.endDate, "End date");
      validateDateRange(startDate, endDate, "Academic year", true);
      const status = input.status === undefined ? "Planned" : enumValue(input.status, STATUSES, "Academic year status");
      return run("academic_year", () => repository.createAcademicYear({ name, startDate, endDate, status }, actor.id, request));
    },

    async updateAcademicYear(id, input, actor, request) {
      const updates = {};
      if (input.name !== undefined) updates.name = requiredString(input.name, "Academic year name", 50);
      if (input.startDate !== undefined) updates.startDate = dateValue(input.startDate, "Start date");
      if (input.endDate !== undefined) updates.endDate = dateValue(input.endDate, "End date");
      if (input.status !== undefined) updates.status = enumValue(input.status, STATUSES, "Academic year status");
      if (!Object.keys(updates).length) throw new AppError(400, "EMPTY_UPDATE", "Provide at least one academic year field to update.");
      const current = await repository.findAcademicYear(id);
      if (!current) throw new AppError(404, "ACADEMIC_YEAR_NOT_FOUND", "The requested academic year was not found.");
      validateDateRange(updates.startDate || current.startDate, updates.endDate || current.endDate, "Academic year", true);
      return run("academic_year", () => repository.updateAcademicYear(id, updates, actor.id, request));
    },

    async createTerm(input, actor, request) {
      const academicYearId = positiveInteger(input.academicYearId, "Academic year ID");
      const name = requiredString(input.name, "Term name", 50);
      const startDate = dateValue(input.startDate, "Start date");
      const endDate = dateValue(input.endDate, "End date");
      validateDateRange(startDate, endDate, "Term");
      await requireTermDates(academicYearId, startDate, endDate);
      const status = input.status === undefined ? "Planned" : enumValue(input.status, STATUSES, "Term status");
      return run("term", () => repository.createTerm({ academicYearId, name, startDate, endDate, status }, actor.id, request));
    },

    async updateTerm(id, input, actor, request) {
      const current = await repository.findTerm(id);
      if (!current) throw new AppError(404, "TERM_NOT_FOUND", "The requested term was not found.");
      const updates = {};
      if (input.academicYearId !== undefined) updates.academicYearId = positiveInteger(input.academicYearId, "Academic year ID");
      if (input.name !== undefined) updates.name = requiredString(input.name, "Term name", 50);
      if (input.startDate !== undefined) updates.startDate = dateValue(input.startDate, "Start date");
      if (input.endDate !== undefined) updates.endDate = dateValue(input.endDate, "End date");
      if (input.status !== undefined) updates.status = enumValue(input.status, STATUSES, "Term status");
      if (!Object.keys(updates).length) throw new AppError(400, "EMPTY_UPDATE", "Provide at least one term field to update.");
      const yearId = updates.academicYearId || current.academicYearId;
      const startDate = updates.startDate || current.startDate;
      const endDate = updates.endDate || current.endDate;
      validateDateRange(startDate, endDate, "Term");
      await requireTermDates(yearId, startDate, endDate);
      return run("term", () => repository.updateTerm(id, updates, actor.id, request));
    },

    async createSection(input, actor, request) {
      const academicYearId = positiveInteger(input.academicYearId, "Academic year ID");
      const gradeId = positiveInteger(input.gradeId, "Grade ID");
      const year = await requireAcademicYear(academicYearId);
      if (year.status === "Closed") throw new AppError(409, "ACADEMIC_YEAR_CLOSED", "Sections cannot be added to a closed academic year.");
      const grades = await repository.list("grades", { search: "", filters: {}, limit: 100, offset: 0 });
      if (!grades.items.some((grade) => Number(grade.id) === gradeId && grade.gradeNumber >= 9 && grade.gradeNumber <= 12)) {
        throw new AppError(400, "INVALID_GRADE", "Sections can only be configured for Grades 9–12.");
      }
      const sectionName = requiredString(input.sectionName, "Section name", 20).toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9 -]*$/.test(sectionName)) {
        throw new AppError(400, "INVALID_SECTION_NAME", "Section names may contain uppercase letters, numbers, spaces, and hyphens.");
      }
      const capacity = input.capacity === undefined ? 50 : positiveInteger(input.capacity, "Section capacity");
      if (capacity > 50) throw new AppError(400, "CAPACITY_EXCEEDS_POLICY", "Section capacity cannot exceed 50 students.");
      const status = input.status === undefined ? "Planned" : enumValue(input.status, SECTION_STATUSES, "Section status");
      return run("section", () => repository.createSection({ academicYearId, gradeId, sectionName, capacity, status }, actor.id, request));
    },

    async updateSection(id, input, actor, request) {
      const current = await repository.findSection(id);
      if (!current) throw new AppError(404, "SECTION_NOT_FOUND", "The requested section was not found.");
      const updates = {};
      if (input.academicYearId !== undefined) {
        updates.academicYearId = positiveInteger(input.academicYearId, "Academic year ID");
        const year = await requireAcademicYear(updates.academicYearId);
        if (year.status === "Closed") throw new AppError(409, "ACADEMIC_YEAR_CLOSED", "Sections cannot be moved into a closed academic year.");
      }
      if (input.gradeId !== undefined) {
        updates.gradeId = positiveInteger(input.gradeId, "Grade ID");
        const grades = await repository.list("grades", { search: "", filters: {}, limit: 100, offset: 0 });
        if (!grades.items.some((grade) => Number(grade.id) === updates.gradeId && grade.gradeNumber >= 9 && grade.gradeNumber <= 12)) {
          throw new AppError(400, "INVALID_GRADE", "Sections can only be configured for Grades 9–12.");
        }
      }
      if (input.sectionName !== undefined) {
        updates.sectionName = requiredString(input.sectionName, "Section name", 20).toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9 -]*$/.test(updates.sectionName)) {
          throw new AppError(400, "INVALID_SECTION_NAME", "Section names may contain uppercase letters, numbers, spaces, and hyphens.");
        }
      }
      if (input.capacity !== undefined) {
        updates.capacity = positiveInteger(input.capacity, "Section capacity");
        if (updates.capacity > 50) throw new AppError(400, "CAPACITY_EXCEEDS_POLICY", "Section capacity cannot exceed 50 students.");
      }
      if (input.status !== undefined) updates.status = enumValue(input.status, SECTION_STATUSES, "Section status");
      if (!Object.keys(updates).length) throw new AppError(400, "EMPTY_UPDATE", "Provide at least one section field to update.");
      return run("section", () => repository.updateSection(id, updates, actor.id, request));
    },

    async createSubject(input, actor, request) {
      const subjectCode = requiredString(input.subjectCode, "Subject code", 30).toUpperCase();
      if (!/^[A-Z0-9_-]+$/.test(subjectCode)) throw new AppError(400, "INVALID_SUBJECT_CODE", "Subject codes may contain letters, numbers, underscores, and hyphens.");
      const nameEn = requiredString(input.nameEn, "English subject name", 150);
      const nameAm = input.nameAm === undefined || input.nameAm === null || input.nameAm === ""
        ? null : requiredString(input.nameAm, "Amharic subject name", 150);
      const isActive = input.isActive === undefined ? true : booleanValue(input.isActive, "isActive");
      return run("subject", () => repository.createSubject({ subjectCode, nameEn, nameAm, isActive }, actor.id, request));
    },

    async updateSubject(id, input, actor, request) {
      const updates = {};
      if (input.subjectCode !== undefined) {
        updates.subjectCode = requiredString(input.subjectCode, "Subject code", 30).toUpperCase();
        if (!/^[A-Z0-9_-]+$/.test(updates.subjectCode)) throw new AppError(400, "INVALID_SUBJECT_CODE", "Subject codes may contain letters, numbers, underscores, and hyphens.");
      }
      if (input.nameEn !== undefined) updates.nameEn = requiredString(input.nameEn, "English subject name", 150);
      if (input.nameAm !== undefined) updates.nameAm = input.nameAm === null || input.nameAm === "" ? null : requiredString(input.nameAm, "Amharic subject name", 150);
      if (input.isActive !== undefined) updates.isActive = booleanValue(input.isActive, "isActive");
      if (!Object.keys(updates).length) throw new AppError(400, "EMPTY_UPDATE", "Provide at least one subject field to update.");
      return run("subject", () => repository.updateSubject(id, updates, actor.id, request));
    },

    async createTeacher(input, actor, request) {
      const userId = positiveInteger(input.userId, "User ID");
      const employeeNumber = requiredString(input.employeeNumber, "Employee number", 30);
      const employmentStatus = input.employmentStatus === undefined ? "Active" : enumValue(input.employmentStatus, EMPLOYMENT_STATUSES, "Employment status");
      return run("teacher", () => repository.createTeacher({ userId, employeeNumber, employmentStatus }, actor.id, request));
    },

    async updateTeacher(id, input, actor, request) {
      const updates = {};
      if (input.employeeNumber !== undefined) updates.employeeNumber = requiredString(input.employeeNumber, "Employee number", 30);
      if (input.employmentStatus !== undefined) updates.employmentStatus = enumValue(input.employmentStatus, EMPLOYMENT_STATUSES, "Employment status");
      if (!Object.keys(updates).length) throw new AppError(400, "EMPTY_UPDATE", "Provide at least one teacher field to update.");
      return run("teacher", () => repository.updateTeacher(id, updates, actor.id, request));
    },

    async createTeacherAssignment(input, actor, request) {
      const teacherId = positiveInteger(input.teacherId, "Teacher ID");
      const subjectId = positiveInteger(input.subjectId, "Subject ID");
      const sectionId = positiveInteger(input.sectionId, "Section ID");
      const academicYearId = positiveInteger(input.academicYearId, "Academic year ID");
      const status = input.status === undefined ? "Active" : enumValue(input.status, ASSIGNMENT_STATUSES, "Assignment status");
      return run("teacher_assignment", () => repository.createTeacherAssignment({ teacherId, subjectId, sectionId, academicYearId, status }, actor.id, request));
    },

    async updateTeacherAssignment(id, input, actor, request) {
      const status = enumValue(input.status, ASSIGNMENT_STATUSES, "Assignment status");
      return run("teacher_assignment", () => repository.updateTeacherAssignment(id, status, actor.id, request));
    },

    async createAttendanceAssignment(input, actor, request) {
      const teacherId = positiveInteger(input.teacherId, "Teacher ID");
      const sectionId = positiveInteger(input.sectionId, "Section ID");
      const academicYearId = positiveInteger(input.academicYearId, "Academic year ID");
      return run("attendance_controller_assignment", () => repository.createAttendanceAssignment({ teacherId, sectionId, academicYearId }, actor.id, request));
    },

    async updateAttendanceAssignment(id, input, actor, request) {
      const updates = {};
      if (input.active !== undefined) updates.active = booleanValue(input.active, "active");
      if (input.teacherId !== undefined) updates.teacherId = positiveInteger(input.teacherId, "Teacher ID");
      if (updates.active === false && updates.teacherId !== undefined) {
        throw new AppError(400, "INVALID_ASSIGNMENT_UPDATE", "A controller cannot be replaced and deactivated in the same request.");
      }
      if (!Object.keys(updates).length) throw new AppError(400, "EMPTY_UPDATE", "Provide an active flag or replacement teacher ID.");
      return run("attendance_controller_assignment", () => repository.updateAttendanceAssignment(id, updates, actor.id, request));
    }
  };
}

module.exports = createAcademicService;
