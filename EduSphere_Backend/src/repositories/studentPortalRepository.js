const AppError = require("../errors/AppError");

function createStudentPortalRepository(database) {
  async function getStudent(userId, executor = database) {
    const [rows] = await executor.query(
      `SELECT s.id, s.user_id AS userId, s.student_number AS studentNumber,
              s.legal_name AS legalName, DATE_FORMAT(s.date_of_birth, '%Y-%m-%d') AS dateOfBirth,
              s.gender, s.address, s.admission_date AS admissionDate,
              s.student_status AS studentStatus, u.full_name AS accountName,
              u.email, u.phone, u.preferred_language AS preferredLanguage
       FROM students s JOIN users u ON u.id = s.user_id
       WHERE s.user_id = ?`,
      [userId]
    );
    if (!rows[0]) throw new AppError(404, "STUDENT_PROFILE_NOT_FOUND", "No student profile is linked to this account.");
    return rows[0];
  }

  async function getCurrentEnrollment(studentId, executor = database) {
    const [rows] = await executor.query(
      `SELECT e.id AS enrollmentId, e.academic_year_id AS academicYearId,
              ay.name AS academicYearName, ay.status AS academicYearStatus,
              e.grade_id AS gradeId, g.grade_number AS gradeNumber,
              e.section_id AS sectionId, s.section_name AS sectionName,
              e.status AS enrollmentStatus
       FROM enrollments e
       JOIN academic_years ay ON ay.id = e.academic_year_id
       JOIN grades g ON g.id = e.grade_id
       JOIN sections s ON s.id = e.section_id
       WHERE e.student_id = ? AND e.status IN ('Active', 'Repeated')
         AND ay.status = 'Active'
       ORDER BY ay.start_date DESC, e.id DESC
       LIMIT 1`,
      [studentId]
    );
    return rows[0] || null;
  }

  return {
    async getProfile(userId) {
      const student = await getStudent(userId);
      const enrollment = await getCurrentEnrollment(student.id);
      return { student, enrollment };
    },

    async getDashboard(userId) {
      const student = await getStudent(userId);
      const enrollment = await getCurrentEnrollment(student.id);
      if (!enrollment) return { profile: student, currentEnrollment: null, attendance: [], timetable: [], publishedResults: [], documents: [], correctionRequests: [] };

      const [attendance] = await database.query(
        `SELECT ar.id, DATE_FORMAT(ar.attendance_date, '%Y-%m-%d') AS attendanceDate,
                ar.status, ar.updated_at AS updatedAt,
                ay.id AS academicYearId, ay.name AS academicYearName
         FROM attendance_records ar
         JOIN enrollments e ON e.id = ar.enrollment_id
         JOIN academic_years ay ON ay.id = e.academic_year_id
         WHERE e.student_id = ?
         ORDER BY ar.attendance_date DESC`,
        [student.id]
      );
      const [timetable] = await database.query(
        `SELECT te.id, te.day_of_week AS dayOfWeek, te.period_number AS periodNumber,
                DATE_FORMAT(te.start_time, '%H:%i') AS startTime,
                DATE_FORMAT(te.end_time, '%H:%i') AS endTime, te.room,
                sub.subject_code AS subjectCode, sub.name_en AS subjectName,
                sub.name_am AS subjectNameAm
         FROM timetable_entries te
         JOIN teacher_assignments ta ON ta.id = te.teacher_assignment_id
         JOIN subjects sub ON sub.id = ta.subject_id
         WHERE ta.section_id = ? AND ta.academic_year_id = ?
         ORDER BY te.day_of_week, te.start_time`,
        [enrollment.sectionId, enrollment.academicYearId]
      );
      const [publishedResults] = await database.query(
        `SELECT sr.id, tm.id AS termId, tm.name AS termName,
                ay.id AS academicYearId, ay.name AS academicYearName,
                sub.id AS subjectId, sub.name_en AS subjectName, sub.name_am AS subjectNameAm,
                sr.weighted_score AS weightedScore, sr.published_at AS publishedAt
         FROM subject_results sr
         JOIN enrollments e ON e.id = sr.enrollment_id
         JOIN terms tm ON tm.id = sr.term_id
         JOIN academic_years ay ON ay.id = tm.academic_year_id
         JOIN teacher_assignments ta ON ta.id = sr.teacher_assignment_id
         JOIN subjects sub ON sub.id = ta.subject_id
         WHERE e.student_id = ? AND sr.status = 'Published'
         ORDER BY ay.start_date DESC, tm.start_date DESC, sub.name_en`,
        [student.id]
      );
      const [documents] = await database.query(
        `SELECT id, document_type AS documentType, title, original_name AS originalName,
                mime_type AS mimeType, academic_year_id AS academicYearId, created_at AS createdAt
         FROM student_documents
         WHERE student_id = ? AND authorized = TRUE
         ORDER BY created_at DESC`,
        [student.id]
      );
      const [correctionRequests] = await database.query(
        `SELECT id, field_name AS fieldName, requested_value AS requestedValue,
                reason, status, review_note AS reviewNote, created_at AS createdAt,
                reviewed_at AS reviewedAt
         FROM student_profile_corrections
         WHERE student_id = ?
         ORDER BY created_at DESC`,
        [student.id]
      );
      return { profile: student, currentEnrollment: enrollment, attendance, timetable, publishedResults, documents, correctionRequests };
    },

    async getAttendance(userId) {
      const student = await getStudent(userId);
      const [rows] = await database.query(
        `SELECT ar.id, DATE_FORMAT(ar.attendance_date, '%Y-%m-%d') AS attendanceDate,
                ar.status, ar.updated_at AS updatedAt,
                ay.id AS academicYearId, ay.name AS academicYearName
         FROM attendance_records ar
         JOIN enrollments e ON e.id = ar.enrollment_id
         JOIN academic_years ay ON ay.id = e.academic_year_id
         WHERE e.student_id = ?
         ORDER BY ar.attendance_date DESC`,
        [student.id]
      );
      return rows;
    },

    async getTimetable(userId) {
      const student = await getStudent(userId);
      const enrollment = await getCurrentEnrollment(student.id);
      if (!enrollment) return { currentEnrollment: null, timetable: [] };
      const [rows] = await database.query(
        `SELECT te.id, te.day_of_week AS dayOfWeek, te.period_number AS periodNumber,
                DATE_FORMAT(te.start_time, '%H:%i') AS startTime,
                DATE_FORMAT(te.end_time, '%H:%i') AS endTime, te.room,
                sub.subject_code AS subjectCode, sub.name_en AS subjectName,
                sub.name_am AS subjectNameAm
         FROM timetable_entries te
         JOIN teacher_assignments ta ON ta.id = te.teacher_assignment_id
         JOIN subjects sub ON sub.id = ta.subject_id
         WHERE ta.section_id = ? AND ta.academic_year_id = ?
         ORDER BY te.day_of_week, te.start_time`,
        [enrollment.sectionId, enrollment.academicYearId]
      );
      return { currentEnrollment: enrollment, timetable: rows };
    },

    async getPublishedResults(userId) {
      const student = await getStudent(userId);
      const [rows] = await database.query(
        `SELECT sr.id, tm.id AS termId, tm.name AS termName,
                ay.id AS academicYearId, ay.name AS academicYearName,
                sub.id AS subjectId, sub.name_en AS subjectName, sub.name_am AS subjectNameAm,
                sr.weighted_score AS weightedScore, sr.published_at AS publishedAt
         FROM subject_results sr
         JOIN enrollments e ON e.id = sr.enrollment_id
         JOIN terms tm ON tm.id = sr.term_id
         JOIN academic_years ay ON ay.id = tm.academic_year_id
         JOIN teacher_assignments ta ON ta.id = sr.teacher_assignment_id
         JOIN subjects sub ON sub.id = ta.subject_id
         WHERE e.student_id = ? AND sr.status = 'Published'
         ORDER BY ay.start_date DESC, tm.start_date DESC, sub.name_en`,
        [student.id]
      );
      return rows;
    },

    async getDocuments(userId) {
      const student = await getStudent(userId);
      const [rows] = await database.query(
        `SELECT id, document_type AS documentType, title, original_name AS originalName,
                mime_type AS mimeType, academic_year_id AS academicYearId, created_at AS createdAt
         FROM student_documents
         WHERE student_id = ? AND authorized = TRUE
         ORDER BY created_at DESC`,
        [student.id]
      );
      return rows;
    },

    async getAuthorizedDocument(userId, documentId) {
      const student = await getStudent(userId);
      const [rows] = await database.query(
        `SELECT file_path AS filePath, original_name AS originalName,
                mime_type AS mimeType
         FROM student_documents
         WHERE id = ? AND student_id = ? AND authorized = TRUE`,
        [documentId, student.id]
      );
      if (!rows[0]) {
        throw new AppError(404, "STUDENT_DOCUMENT_NOT_FOUND", "The authorized document was not found.");
      }
      return rows[0];
    },

    async createCorrectionRequest(userId, input) {
      const student = await getStudent(userId);
      const allowedFields = ["legalName", "dateOfBirth", "gender", "address"];
      if (!allowedFields.includes(input.fieldName)) {
        throw new AppError(400, "INVALID_CORRECTION_FIELD", "This profile field cannot be corrected through the portal.");
      }
      if (typeof input.requestedValue !== "string" || !input.requestedValue.trim() || input.requestedValue.trim().length > 1000) {
        throw new AppError(400, "INVALID_REQUESTED_VALUE", "A requested value is required.");
      }
      if (typeof input.reason !== "string" || !input.reason.trim() || input.reason.trim().length > 1000) {
        throw new AppError(400, "CORRECTION_REASON_REQUIRED", "A reason is required.");
      }
      const [result] = await database.query(
        `INSERT INTO student_profile_corrections
         (student_id, requested_by, field_name, current_value, requested_value, reason)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [student.id, userId, input.fieldName, student[input.fieldName] ?? null,
          input.requestedValue.trim(), input.reason.trim()]
      );
      const [rows] = await database.query(
        `SELECT id, field_name AS fieldName, requested_value AS requestedValue,
                reason, status, created_at AS createdAt
         FROM student_profile_corrections WHERE id = ?`,
        [result.insertId]
      );
      return rows[0];
    }
  };
}

module.exports = createStudentPortalRepository;
