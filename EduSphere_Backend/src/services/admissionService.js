const crypto = require("node:crypto");
const AppError = require("../errors/AppError");
const { detectMimeType } = require("../utils/privateFileStore");

const APPLICATION_STATUSES = ["Pending", "Under Review", "Requires Correction", "Approved", "Rejected"];
const ENROLLMENT_TYPES = ["New", "Returning", "Repeated", "Transfer"];
const STUDENT_STATUSES = ["Active", "Transferred", "Completed", "Withdrawn"];
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_FILES = 5;

function positiveInteger(value, label) {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || (typeof value === "string" && !/^[1-9]\d*$/.test(value))) {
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

function optionalString(value, label, maxLength) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > maxLength) {
    throw new AppError(400, "INVALID_INPUT", `${label} must be no more than ${maxLength} characters.`);
  }
  return value.trim() || null;
}

function dateValue(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(400, "INVALID_DATE", `${label} must use YYYY-MM-DD format.`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new AppError(400, "INVALID_DATE", `${label} must be a valid date in YYYY-MM-DD format.`);
  }
  return value;
}

function pastDateOfBirth(value) {
  const date = dateValue(value, "Date of birth");
  if (date >= new Date().toISOString().slice(0, 10)) {
    throw new AppError(400, "INVALID_DATE_OF_BIRTH", "Date of birth must be in the past.");
  }
  return date;
}

function requestScope(actor, permission) {
  return actor.roles.includes("Super Admin") || actor.permissions.includes(permission);
}

function mapEnrollmentConflict(error) {
  if (error.code === "ER_DUP_ENTRY" && error.message.includes("uq_enrollments_student_year")) {
    throw new AppError(409, "STUDENT_ALREADY_ENROLLED", "The student already has an enrollment for this academic year.");
  }
  const databaseMessage = error.sqlMessage || error.message || "";
  if (error.code === "ER_SIGNAL_EXCEPTION" && /Section capacity has been reached/i.test(databaseMessage)) {
    throw new AppError(409, "NO_SECTION_CAPACITY", "The selected section no longer has room for this enrollment.");
  }
  throw error;
}

function createAdmissionService(repository, fileStore) {
  async function validateApplication(input, applicantUserId) {
    const applicantName = requiredString(input.applicantName, "Applicant name", 150);
    const dateOfBirth = pastDateOfBirth(input.dateOfBirth);
    const contactInformation = requiredString(input.contactInformation, "Contact information", 255);
    const requestedGradeId = positiveInteger(input.requestedGradeId, "Requested grade ID");
    const gender = optionalString(input.gender, "Gender", 20);
    const address = optionalString(input.address, "Address", 5000);
    const previousSchool = optionalString(input.previousSchool, "Previous school", 200);
    const grades = await repository.listGrades();
    if (!grades.some((grade) => Number(grade.id) === requestedGradeId)) {
      throw new AppError(400, "INVALID_GRADE", "Select one of the configured Grades 9–12.");
    }
    return {
      applicantName,
      dateOfBirth,
      gender,
      address,
      contactInformation,
      requestedGradeId,
      previousSchool,
      applicantUserId
    };
  }

  function validateDocuments(files, documentTypes) {
    if (!Array.isArray(files) || files.length === 0) {
      throw new AppError(400, "SUPPORTING_DOCUMENT_REQUIRED", "Upload at least one supporting document.");
    }
    if (files.length > MAX_FILES) {
      throw new AppError(400, "TOO_MANY_DOCUMENTS", `Upload no more than ${MAX_FILES} documents.`);
    }
    const types = documentTypes === undefined ? files.map(() => "supporting_document")
      : Array.isArray(documentTypes) ? documentTypes : [documentTypes];
    if (types.length !== files.length) {
      throw new AppError(400, "DOCUMENT_TYPE_MISMATCH", "Provide one document type for each uploaded file.");
    }

    return files.map((file, index) => {
      if (!Buffer.isBuffer(file.buffer) || file.buffer.length === 0 || file.size !== file.buffer.length) {
        throw new AppError(400, "INVALID_DOCUMENT", "The uploaded document is empty or has invalid metadata.");
      }
      if (file.size > MAX_FILE_SIZE) {
        throw new AppError(413, "DOCUMENT_TOO_LARGE", "Each document must be no larger than 5 MB.");
      }
      const mimeType = detectMimeType(file.buffer);
      if (!mimeType || file.mimetype !== mimeType) {
        throw new AppError(400, "UNSUPPORTED_DOCUMENT_TYPE", "Documents must be valid PDF, JPEG, or PNG files.");
      }
      const documentType = requiredString(types[index], "Document type", 80);
      const originalName = requiredString(file.originalname, "File name", 255)
        .replace(/[\\/\r\n"]/g, "_");
      return {
        documentType,
        originalName,
        mimeType,
        size: file.size,
        sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
        buffer: file.buffer
      };
    });
  }

  function validateActor(actor) {
    if (!actor) throw new AppError(401, "UNAUTHENTICATED", "Authentication is required.");
    return actor;
  }

  return {
    async listGrades() {
      return repository.listGrades();
    },

    async listAcademicYears() {
      return repository.listAcademicYears();
    },

    async submitApplication(input, files, request, applicantUserId) {
      const prepared = validateDocuments(files, input.documentTypes);
      const application = await validateApplication(input, applicantUserId);
      const savedKeys = [];
      try {
        const documents = [];
        for (const document of prepared) {
          const storageKey = await fileStore.save(document.buffer, document.mimeType);
          savedKeys.push(storageKey);
          const { buffer, ...metadata } = document;
          documents.push({ ...metadata, storageKey });
        }
        const accessCode = crypto.randomBytes(32).toString("hex");
        const result = await repository.createApplication(
          application,
          documents,
          crypto.createHash("sha256").update(accessCode).digest("hex"),
          request
        );
        return { ...result, accessCode };
      } catch (error) {
        const cleanup = await Promise.allSettled(savedKeys.map((key) => fileStore.remove(key)));
        const cleanupFailure = cleanup.find((result) => result.status === "rejected");
        if (cleanupFailure) {
          throw new AppError(500, "DOCUMENT_CLEANUP_FAILED", "The application could not be saved and uploaded files could not be fully removed.", { cause: cleanupFailure.reason });
        }
        throw error;
      }
    },

    async listApplications(query, actor) {
      validateActor(actor);
      if (query.status && !APPLICATION_STATUSES.includes(query.status)) {
        throw new AppError(400, "INVALID_APPLICATION_STATUS", "Select one of the supported application statuses.");
      }
      return repository.listApplications({ ...query, actor });
    },

    async getApplication(id, actor) {
      validateActor(actor);
      const application = await repository.getApplication(id);
      if (!application) throw new AppError(404, "APPLICATION_NOT_FOUND", "The requested application was not found.");
      if (
        !requestScope(actor, "admissions.read")
        && !requestScope(actor, "admissions.review")
        && application.applicantUserId !== actor.id
      ) {
        throw new AppError(404, "APPLICATION_NOT_FOUND", "The requested application was not found.");
      }
      return application;
    },

    async trackApplication(applicationNumber, accessCode) {
      const number = requiredString(applicationNumber, "Application number", 40);
      if (typeof accessCode !== "string" || !/^[a-f0-9]{64}$/.test(accessCode)) {
        throw new AppError(404, "APPLICATION_NOT_FOUND", "The application could not be found.");
      }
      const hash = crypto.createHash("sha256").update(accessCode).digest("hex");
      const application = await repository.getTrackedApplication(number, hash);
      if (!application) throw new AppError(404, "APPLICATION_NOT_FOUND", "The application could not be found.");
      return application;
    },

    async getDocument(id, actor, applicationNumber, accessCode) {
      const document = await repository.getDocument(id);
      if (!document) throw new AppError(404, "DOCUMENT_NOT_FOUND", "The requested document was not found.");
      if (actor && (
        requestScope(actor, "admissions.read")
        || requestScope(actor, "admissions.review")
        || document.applicantUserId === actor.id
      )) {
        return { ...document, buffer: await fileStore.read(document.storageKey) };
      }
      if (applicationNumber === document.applicationNumber && typeof accessCode === "string") {
        const supplied = crypto.createHash("sha256").update(accessCode).digest("hex");
        const stored = Buffer.from(document.statusAccessHash || "");
        const candidate = Buffer.from(supplied);
        if (stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate)) {
          return { ...document, buffer: await fileStore.read(document.storageKey) };
        }
      }
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "The requested document was not found.");
    },

    async decideApplication(id, input, actor, request) {
      validateActor(actor);
      const status = input.status;
      if (!APPLICATION_STATUSES.slice(1).includes(status)) {
        throw new AppError(400, "INVALID_APPLICATION_STATUS", "Decision status must be Under Review, Requires Correction, Approved, or Rejected.");
      }
      if (input.notes !== undefined && input.notes !== null && (typeof input.notes !== "string" || input.notes.length > 5000)) {
        throw new AppError(400, "INVALID_REVIEW_NOTES", "Review notes must be no more than 5000 characters.");
      }
      const notes = input.notes?.trim() || null;
      const decision = { status, notes };
      if (status === "Approved") {
        const years = await repository.listAcademicYears();
        if (input.academicYearId !== undefined && input.academicYearId !== "") {
          decision.academicYearId = positiveInteger(input.academicYearId, "Academic year ID");
          if (!years.some((year) => Number(year.id) === decision.academicYearId)) {
            throw new AppError(400, "INVALID_ACADEMIC_YEAR", "Select an active academic year.");
          }
        }
        decision.admissionDate = input.admissionDate === undefined
          ? new Date().toISOString().slice(0, 10)
          : dateValue(input.admissionDate, "Admission date");
        if (input.enrollmentType !== undefined) {
          if (!ENROLLMENT_TYPES.includes(input.enrollmentType)) {
            throw new AppError(400, "INVALID_ENROLLMENT_TYPE", `Enrollment type must be one of: ${ENROLLMENT_TYPES.join(", ")}.`);
          }
          decision.enrollmentType = input.enrollmentType;
        }
        if (input.userId !== undefined && input.userId !== "") {
          if (!requestScope(actor, "students.link-account")) {
            throw new AppError(403, "FORBIDDEN", "You do not have permission to link a student account.");
          }
          decision.userId = positiveInteger(input.userId, "User ID");
        }
        if (decision.userId && !decision.academicYearId) {
          throw new AppError(400, "ACADEMIC_YEAR_REQUIRED_FOR_ACCOUNT_LINK", "Select an academic year before linking the student account.");
        }
      }

      try {
        return await repository.decideApplication(id, decision, actor, request);
      } catch (error) {
        mapEnrollmentConflict(error);
      }
    },

    async createDirectStudent(input, actor, request) {
      validateActor(actor);
      const legalName = requiredString(input.legalName, "Student name", 150);
      const dateOfBirth = pastDateOfBirth(input.dateOfBirth);
      const admissionDate = input.admissionDate === undefined
        ? new Date().toISOString().slice(0, 10)
        : dateValue(input.admissionDate, "Admission date");
      const gender = optionalString(input.gender, "Gender", 20);
      const address = optionalString(input.address, "Address", 5000);
      const status = input.status === undefined ? "Active" : input.status;
      if (!STUDENT_STATUSES.includes(status)) {
        throw new AppError(400, "INVALID_STUDENT_STATUS", `Student status must be one of: ${STUDENT_STATUSES.join(", ")}.`);
      }
      const hasYear = input.academicYearId !== undefined && input.academicYearId !== "";
      const hasGrade = input.gradeId !== undefined && input.gradeId !== "";
      if (hasYear !== hasGrade) {
        throw new AppError(400, "INCOMPLETE_ENROLLMENT", "Academic year and grade must be provided together.");
      }
      const academicYearId = hasYear ? positiveInteger(input.academicYearId, "Academic year ID") : null;
      const gradeId = hasGrade ? positiveInteger(input.gradeId, "Grade ID") : null;
      const enrollmentType = input.enrollmentType || "New";
      if (!ENROLLMENT_TYPES.includes(enrollmentType)) {
        throw new AppError(400, "INVALID_ENROLLMENT_TYPE", `Enrollment type must be one of: ${ENROLLMENT_TYPES.join(", ")}.`);
      }
      let userId = null;
      if (input.userId !== undefined && input.userId !== "") {
        if (!requestScope(actor, "students.link-account")) {
          throw new AppError(403, "FORBIDDEN", "You do not have permission to link a student account.");
        }
        userId = positiveInteger(input.userId, "User ID");
      }
      const grades = await repository.listGrades();
      if (gradeId && !grades.some((grade) => Number(grade.id) === gradeId)) {
        throw new AppError(400, "INVALID_GRADE", "Select one of the configured Grades 9–12.");
      }
      try {
        return await repository.createDirectStudent({
          legalName,
          dateOfBirth,
          admissionDate,
          gender,
          address,
          status,
          academicYearId,
          gradeId,
          enrollmentType,
          userId
        }, actor, request);
      } catch (error) {
        mapEnrollmentConflict(error);
      }
    },

    async listStudents(query, actor) {
      validateActor(actor);
      return repository.listStudents({ ...query, actor });
    },

    async getStudent(id, actor) {
      validateActor(actor);
      const student = await repository.getStudent(id);
      if (!student) throw new AppError(404, "STUDENT_NOT_FOUND", "The requested student was not found.");
      if (!requestScope(actor, "students.manage") && student.userId !== actor.id) {
        throw new AppError(404, "STUDENT_NOT_FOUND", "The requested student was not found.");
      }
      return student;
    },

    async updateStudent(id, input, actor, request) {
      validateActor(actor);
      const updates = {};
      if (input.legalName !== undefined) updates.legalName = requiredString(input.legalName, "Student name", 150);
      if (input.dateOfBirth !== undefined) updates.dateOfBirth = pastDateOfBirth(input.dateOfBirth);
      if (input.gender !== undefined) updates.gender = optionalString(input.gender, "Gender", 20);
      if (input.address !== undefined) updates.address = optionalString(input.address, "Address", 5000);
      if (input.status !== undefined) {
        if (!STUDENT_STATUSES.includes(input.status)) {
          throw new AppError(400, "INVALID_STUDENT_STATUS", `Student status must be one of: ${STUDENT_STATUSES.join(", ")}.`);
        }
        updates.status = input.status;
      }
      if (!Object.keys(updates).length) throw new AppError(400, "EMPTY_UPDATE", "Provide at least one student field to update.");
      return repository.updateStudent(id, updates, actor, request);
    },

    async listEnrollments(query, actor) {
      validateActor(actor);
      return repository.listEnrollments({ ...query, actor });
    },

    async createEnrollment(input, actor, request) {
      const studentId = positiveInteger(input.studentId, "Student ID");
      const academicYearId = positiveInteger(input.academicYearId, "Academic year ID");
      const gradeId = positiveInteger(input.gradeId, "Grade ID");
      const enrollmentType = input.enrollmentType || "Returning";
      if (!ENROLLMENT_TYPES.includes(enrollmentType)) {
        throw new AppError(400, "INVALID_ENROLLMENT_TYPE", `Enrollment type must be one of: ${ENROLLMENT_TYPES.join(", ")}.`);
      }
      const enrollmentDate = input.enrollmentDate === undefined
        ? new Date().toISOString().slice(0, 10)
        : dateValue(input.enrollmentDate, "Enrollment date");
      const grades = await repository.listGrades();
      if (!grades.some((grade) => Number(grade.id) === gradeId)) {
        throw new AppError(400, "INVALID_GRADE", "Select one of the configured Grades 9–12.");
      }
      try {
        return await repository.createEnrollment({
          studentId,
          academicYearId,
          gradeId,
          enrollmentType,
          enrollmentDate
        }, actor, request);
      } catch (error) {
        mapEnrollmentConflict(error);
      }
    },

    async transferSection(id, input, actor, request) {
      const sectionId = positiveInteger(input.sectionId, "Section ID");
      try {
        return await repository.transferSection(id, sectionId, actor, request);
      } catch (error) {
        mapEnrollmentConflict(error);
      }
    },

    async status() {
      return { statuses: APPLICATION_STATUSES, enrollmentTypes: ENROLLMENT_TYPES };
    }
  };
}

module.exports = createAdmissionService;
