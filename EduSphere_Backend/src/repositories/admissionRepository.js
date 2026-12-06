const AppError = require("../errors/AppError");
const crypto = require("node:crypto");

const ENROLLMENT_SELECT = `
  e.id, e.student_id AS studentId, st.student_number AS studentNumber,
  st.legal_name AS studentName, e.academic_year_id AS academicYearId,
  ay.name AS academicYearName, e.grade_id AS gradeId, g.grade_number AS gradeNumber,
  e.section_id AS sectionId, s.section_name AS sectionName,
  e.enrollment_type AS enrollmentType, e.allocation_order AS allocationOrder,
  e.allocated_at AS allocatedAt, e.status, e.enrollment_date AS enrollmentDate`;

function createAdmissionRepository(database) {
  async function transaction(work) {
    const connection = await database.getConnection();
    try {
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async function audit(connection, actorId, action, entityType, entityId, request, summary = {}) {
    await connection.query(
      `INSERT INTO audit_logs
       (actor_user_id, action, entity_type, entity_id, request_id, summary, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [actorId || null, action, entityType, entityId || null, request.requestId || null, JSON.stringify(summary), request.ipAddress || null]
    );
  }

  async function findApplication(connection, id, lock = false) {
    const [rows] = await connection.query(
      `SELECT id, application_number AS applicationNumber, applicant_user_id AS applicantUserId,
              applicant_name AS applicantName, DATE_FORMAT(date_of_birth, '%Y-%m-%d') AS dateOfBirth,
              gender, address, contact_information AS contactInformation,
              requested_grade_id AS requestedGradeId, previous_school AS previousSchool,
              status, reviewed_by AS reviewedBy, reviewed_at AS reviewedAt,
              review_notes AS reviewNotes, status_access_hash AS statusAccessHash
       FROM registration_applications WHERE id = ?${lock ? " FOR UPDATE" : ""}`,
      [id]
    );
    return rows[0] || null;
  }

  async function getActiveYear(connection, academicYearId) {
    const [rows] = await connection.query(
      "SELECT id, status FROM academic_years WHERE id = ? FOR UPDATE",
      [academicYearId]
    );
    if (!rows[0]) throw new AppError(400, "ACADEMIC_YEAR_NOT_FOUND", "The selected academic year does not exist.");
    if (rows[0].status === "Closed") throw new AppError(409, "ACADEMIC_YEAR_CLOSED", "Enrollments cannot be added to a closed academic year.");
    return rows[0];
  }

  async function nextSectionName(connection, academicYearId, gradeId) {
    const [rows] = await connection.query(
      "SELECT section_name AS sectionName FROM sections WHERE academic_year_id = ? AND grade_id = ?",
      [academicYearId, gradeId]
    );
    const existing = new Set(rows.map((row) => row.sectionName.toUpperCase()));
    for (let index = 0; index < 702; index += 1) {
      let number = index + 1;
      let label = "";
      while (number > 0) {
        number -= 1;
        label = String.fromCharCode(65 + number % 26) + label;
        number = Math.floor(number / 26);
      }
      if (!existing.has(label)) return label;
    }
    throw new AppError(409, "SECTION_NAMES_EXHAUSTED", "No section name is available for automatic allocation.");
  }

  async function allocateSection(connection, academicYearId, gradeId, request, actorId) {
    await getActiveYear(connection, academicYearId);
    const [gradeRows] = await connection.query("SELECT id FROM grades WHERE id = ?", [gradeId]);
    if (!gradeRows[0]) throw new AppError(400, "GRADE_NOT_FOUND", "The selected grade does not exist.");

    const [sectionRows] = await connection.query(
      `SELECT id, section_name AS sectionName, capacity, status
       FROM sections
       WHERE academic_year_id = ? AND grade_id = ? AND status <> 'Closed'
       ORDER BY section_name ASC, id ASC
       FOR UPDATE`,
      [academicYearId, gradeId]
    );
    const [counts] = await connection.query(
      `SELECT section_id AS sectionId, COUNT(*) AS enrolledCount
       FROM enrollments
       WHERE academic_year_id = ? AND grade_id = ? AND status IN ('Active', 'Repeated')
       GROUP BY section_id`,
      [academicYearId, gradeId]
    );
    const countBySection = new Map(counts.map((row) => [Number(row.sectionId), Number(row.enrolledCount)]));
    const [sequenceRows] = await connection.query(
      `SELECT COALESCE(MAX(allocation_order), 0) AS maxOrder, COUNT(*) AS total
       FROM enrollments WHERE academic_year_id = ? AND grade_id = ?`,
      [academicYearId, gradeId]
    );
    let order = Math.max(Number(sequenceRows[0].maxOrder), Number(sequenceRows[0].total)) + 1;
    let sections = sectionRows.map((section) => ({ ...section, enrolledCount: countBySection.get(Number(section.id)) || 0 }));
    let allocation = sections.length ? selectRoundRobin(sections, order) : null;

    if (!allocation) {
      const sectionName = await nextSectionName(connection, academicYearId, gradeId);
      const [created] = await connection.query(
        `INSERT INTO sections (academic_year_id, grade_id, section_name, capacity, status)
         VALUES (?, ?, ?, 50, 'Open')`,
        [academicYearId, gradeId, sectionName]
      );
      await audit(connection, actorId, "section.created_for_enrollment", "section", created.insertId, request, {
        academicYearId,
        gradeId,
        sectionName
      });
      sections = [...sections, {
        id: Number(created.insertId),
        sectionName,
        capacity: 50,
        status: "Open",
        enrolledCount: 0
      }].sort((a, b) => a.sectionName.localeCompare(b.sectionName, "en"));
      allocation = selectRoundRobin(sections, order);
    }

    if (!allocation) {
      throw new AppError(409, "NO_SECTION_CAPACITY", "No section has room for this enrollment.");
    }
    if (allocation.status === "Planned") {
      await connection.query("UPDATE sections SET status = 'Open' WHERE id = ?", [allocation.id]);
    }
    return { sectionId: Number(allocation.id), allocationOrder: order, allocatedAt: new Date() };
  }

  function selectRoundRobin(sections, order) {
    if (!sections.length) return null;
    const start = (order - 1) % sections.length;
    for (let offset = 0; offset < sections.length; offset += 1) {
      const section = sections[(start + offset) % sections.length];
      if (section.enrolledCount < Number(section.capacity)) return section;
    }
    return null;
  }

  async function insertEnrollment(connection, {
    studentId,
    academicYearId,
    gradeId,
    enrollmentType,
    enrollmentDate,
    actorId,
    request
  }) {
    const allocation = await allocateSection(connection, academicYearId, gradeId, request, actorId);
    const [result] = await connection.query(
      `INSERT INTO enrollments
       (student_id, academic_year_id, grade_id, section_id, enrollment_type,
        allocation_order, allocated_at, status, enrollment_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [studentId, academicYearId, gradeId, allocation.sectionId, enrollmentType, allocation.allocationOrder, allocation.allocatedAt, enrollmentDate]
    );
    return { id: Number(result.insertId), ...allocation };
  }

  async function insertStudent(connection, input) {
    const studentNumber = `STU-${new Date().getUTCFullYear()}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
    const [result] = await connection.query(
      `INSERT INTO students
       (user_id, registration_application_id, student_number, legal_name, date_of_birth,
        gender, address, admission_date, student_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.userId || null,
        input.applicationId || null,
        studentNumber,
        input.legalName,
        input.dateOfBirth,
        input.gender || null,
        input.address || null,
        input.admissionDate,
        input.status || "Active"
      ]
    );
    return { id: Number(result.insertId), studentNumber };
  }

  async function findLikelyApplicationDuplicate(connection, input, excludeId) {
    const [rows] = await connection.query(
      `SELECT id, application_number AS applicationNumber, status
       FROM registration_applications
       WHERE id <> COALESCE(?, 0)
         AND LOWER(TRIM(applicant_name)) = LOWER(TRIM(?))
         AND date_of_birth = ?
         AND LOWER(TRIM(contact_information)) = LOWER(TRIM(?))
         AND status <> 'Rejected'
       ORDER BY id DESC LIMIT 1`,
      [excludeId || null, input.applicantName, input.dateOfBirth, input.contactInformation]
    );
    return rows[0] || null;
  }

  async function findStudentDuplicate(connection, input) {
    const [rows] = await connection.query(
      `SELECT id, student_number AS studentNumber
       FROM students
       WHERE LOWER(TRIM(legal_name)) = LOWER(TRIM(?)) AND date_of_birth = ?
       LIMIT 1 FOR UPDATE`,
      [input.legalName, input.dateOfBirth]
    );
    return rows[0] || null;
  }

  async function validateUserLink(connection, userId) {
    if (!userId) return null;
    const [rows] = await connection.query(
      `SELECT u.id
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       WHERE u.id = ? AND u.is_active = TRUE AND r.name = 'Student'
       FOR UPDATE`,
      [userId]
    );
    if (!rows[0]) throw new AppError(400, "STUDENT_ACCOUNT_REQUIRED", "Link an active account with the Student role.");
    const [students] = await connection.query("SELECT id FROM students WHERE user_id = ? FOR UPDATE", [userId]);
    if (students[0]) throw new AppError(409, "STUDENT_ACCOUNT_ALREADY_LINKED", "The student account is already linked to an official record.");
    return Number(userId);
  }

  async function loadStudent(connection, id) {
    const [rows] = await connection.query(
      `SELECT id, user_id AS userId, student_number AS studentNumber,
              legal_name AS legalName, DATE_FORMAT(date_of_birth, '%Y-%m-%d') AS dateOfBirth,
              gender, address, DATE_FORMAT(admission_date, '%Y-%m-%d') AS admissionDate,
              student_status AS status, created_at AS createdAt, updated_at AS updatedAt
       FROM students WHERE id = ?`,
      [id]
    );
    return rows[0] || null;
  }

  async function loadEnrollment(connection, id) {
    const [rows] = await connection.query(
      `SELECT ${ENROLLMENT_SELECT}
       FROM enrollments e
       JOIN students st ON st.id = e.student_id
       JOIN academic_years ay ON ay.id = e.academic_year_id
       JOIN grades g ON g.id = e.grade_id
       JOIN sections s ON s.id = e.section_id
       WHERE e.id = ?`,
      [id]
    );
    return rows[0] || null;
  }

  return {
    async listGrades() {
      const [rows] = await database.query("SELECT id, grade_number AS gradeNumber, name FROM grades ORDER BY grade_number");
      return rows;
    },

    async listAcademicYears() {
      const [rows] = await database.query(
        `SELECT id, name, DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate,
                DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate, status
         FROM academic_years WHERE status <> 'Closed' ORDER BY start_date DESC`
      );
      return rows;
    },

    async createApplication(input, documents, statusAccessHash, request) {
      return transaction(async (connection) => {
        const duplicate = await findLikelyApplicationDuplicate(connection, input, null);
        if (duplicate) {
          throw new AppError(409, "POSSIBLE_DUPLICATE_APPLICATION", "A likely matching application already exists.");
        }
        const applicationNumber = `APP-${new Date().getUTCFullYear()}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
        const [result] = await connection.query(
          `INSERT INTO registration_applications
           (application_number, applicant_user_id, applicant_name, date_of_birth, gender,
            address, contact_information, requested_grade_id, previous_school, status,
            status_access_hash)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?)`,
          [
            applicationNumber,
            input.applicantUserId || null,
            input.applicantName,
            input.dateOfBirth,
            input.gender || null,
            input.address || null,
            input.contactInformation,
            input.requestedGradeId,
            input.previousSchool || null,
            statusAccessHash
          ]
        );
        for (const document of documents) {
          await connection.query(
            `INSERT INTO application_documents
             (application_id, document_type, file_path, original_name, mime_type,
              file_size, sha256, uploaded_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              result.insertId,
              document.documentType,
              document.storageKey,
              document.originalName,
              document.mimeType,
              document.size,
              document.sha256,
              input.applicantUserId || null
            ]
          );
        }
        await audit(connection, input.applicantUserId, "application.submitted", "registration_application", result.insertId, request, {
          documentCount: documents.length,
          requestedGradeId: input.requestedGradeId
        });
        return {
          id: Number(result.insertId),
          applicationNumber,
          applicantName: input.applicantName,
          status: "Pending",
          requestedGradeId: input.requestedGradeId,
          submittedAt: new Date().toISOString()
        };
      });
    },

    async findApplicationDuplicate(input, excludeId) {
      return findLikelyApplicationDuplicate(database, input, excludeId);
    },

    async listApplications({ limit, offset, search, status, actor }) {
      const clauses = [];
      const params = [];
      if (search) {
        clauses.push("(a.applicant_name LIKE ? OR a.application_number LIKE ? OR a.contact_information LIKE ?)");
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      if (status) {
        clauses.push("a.status = ?");
        params.push(status);
      }
      if (
        !actor.permissions.includes("admissions.read")
        && !actor.permissions.includes("admissions.review")
        && !actor.roles.includes("Super Admin")
      ) {
        clauses.push("a.applicant_user_id = ?");
        params.push(actor.id);
      }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const [rows] = await database.query(
        `SELECT a.id, a.application_number AS applicationNumber, a.applicant_name AS applicantName,
                DATE_FORMAT(a.date_of_birth, '%Y-%m-%d') AS dateOfBirth,
                a.contact_information AS contactInformation, a.requested_grade_id AS requestedGradeId,
                g.grade_number AS requestedGrade, a.status, a.review_notes AS reviewNotes,
                a.submitted_at AS submittedAt, a.reviewed_at AS reviewedAt,
                (SELECT COUNT(*) FROM application_documents d WHERE d.application_id = a.id) AS documentCount
         FROM registration_applications a JOIN grades g ON g.id = a.requested_grade_id
         ${where} ORDER BY a.submitted_at DESC, a.id DESC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      const [counts] = await database.query(
        `SELECT COUNT(*) AS total FROM registration_applications a ${where}`,
        params
      );
      return { items: rows, total: Number(counts[0].total), limit, offset };
    },

    async getApplication(id) {
      const application = await findApplication(database, id);
      if (!application) return null;
      delete application.statusAccessHash;
      const [gradeRows] = await database.query("SELECT grade_number AS requestedGrade FROM grades WHERE id = ?", [application.requestedGradeId]);
      const [documents] = await database.query(
        `SELECT id, document_type AS documentType, original_name AS originalName,
                mime_type AS mimeType, file_size AS size, verification_status AS verificationStatus,
                created_at AS uploadedAt
         FROM application_documents WHERE application_id = ? ORDER BY id`,
        [id]
      );
      return { ...application, requestedGrade: gradeRows[0]?.requestedGrade, documents };
    },

    async getApplicationForApplicant(id, applicantUserId) {
      const [rows] = await database.query(
        `SELECT id, application_number AS applicationNumber, applicant_name AS applicantName,
                DATE_FORMAT(date_of_birth, '%Y-%m-%d') AS dateOfBirth,
                requested_grade_id AS requestedGradeId, status, review_notes AS reviewNotes,
                submitted_at AS submittedAt, reviewed_at AS reviewedAt
         FROM registration_applications WHERE id = ? AND applicant_user_id = ?`,
        [id, applicantUserId]
      );
      return rows[0] || null;
    },

    async getTrackedApplication(applicationNumber, accessHash) {
      const [rows] = await database.query(
        `SELECT id, application_number AS applicationNumber, applicant_name AS applicantName,
                requested_grade_id AS requestedGradeId, status, review_notes AS reviewNotes,
                submitted_at AS submittedAt, reviewed_at AS reviewedAt
         FROM registration_applications
         WHERE application_number = ? AND status_access_hash = ?`,
        [applicationNumber, accessHash]
      );
      if (!rows[0]) return null;
      const [documents] = await database.query(
        `SELECT id, document_type AS documentType, original_name AS originalName,
                mime_type AS mimeType, file_size AS size
         FROM application_documents WHERE application_id = ? ORDER BY id`,
        [rows[0].id]
      );
      return { ...rows[0], documents };
    },

    async getDocument(id) {
      const [rows] = await database.query(
        `SELECT d.id, d.file_path AS storageKey, d.original_name AS originalName,
                d.mime_type AS mimeType, d.file_size AS size,
                a.id AS applicationId, a.applicant_user_id AS applicantUserId,
                a.application_number AS applicationNumber, a.status_access_hash AS statusAccessHash
         FROM application_documents d
         JOIN registration_applications a ON a.id = d.application_id
         WHERE d.id = ?`,
        [id]
      );
      return rows[0] || null;
    },

    async getReviewApplication(id, connection = database) {
      return findApplication(connection, id);
    },

    async decideApplication(id, decision, actor, request) {
      return transaction(async (connection) => {
        const application = await findApplication(connection, id, true);
        if (!application) throw new AppError(404, "APPLICATION_NOT_FOUND", "The requested application was not found.");
        if (application.status === "Approved") {
          const [students] = await connection.query(
            "SELECT id, student_number AS studentNumber FROM students WHERE registration_application_id = ?",
            [id]
          );
          const [enrollments] = students[0]
            ? await connection.query("SELECT id FROM enrollments WHERE student_id = ? ORDER BY id DESC LIMIT 1", [students[0].id])
            : [[]];
          return {
            application: { id, applicationNumber: application.applicationNumber, status: "Approved" },
            student: students[0] || null,
            enrollmentId: enrollments[0] ? Number(enrollments[0].id) : null,
            alreadyApproved: true
          };
        }
        if (!["Pending", "Under Review", "Requires Correction"].includes(application.status)) {
          throw new AppError(409, "APPLICATION_NOT_REVIEWABLE", "The application is not in a reviewable state.");
        }

        let student = null;
        let enrollment = null;
        if (decision.status === "Approved") {
          const duplicate = await findStudentDuplicate(connection, {
            legalName: application.applicantName,
            dateOfBirth: application.dateOfBirth
          });
          if (duplicate) {
            throw new AppError(409, "DUPLICATE_STUDENT", "A student record with the same name and date of birth already exists.");
          }
          const userId = await validateUserLink(connection, decision.userId);
          student = await insertStudent(connection, {
            applicationId: id,
            userId,
            legalName: application.applicantName,
            dateOfBirth: application.dateOfBirth,
            gender: application.gender,
            address: application.address,
            admissionDate: decision.admissionDate
          });
          if (decision.academicYearId) {
            enrollment = await insertEnrollment(connection, {
              studentId: student.id,
              academicYearId: decision.academicYearId,
              gradeId: Number(application.requestedGradeId),
              enrollmentType: decision.enrollmentType || "New",
              enrollmentDate: decision.admissionDate,
              actorId: actor.id,
              request
            });
          }
        }

        await connection.query(
          `UPDATE registration_applications
           SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, review_notes = ?
           WHERE id = ?`,
          [decision.status, actor.id, decision.notes || null, id]
        );
        await audit(connection, actor.id, `application.${decision.status.toLowerCase().replaceAll(" ", "_")}`, "registration_application", id, request, {
          studentId: student?.id || null,
          enrollmentId: enrollment?.id || null,
          linkedUserId: decision.userId || null
        });
        return {
          application: {
            id,
            applicationNumber: application.applicationNumber,
            status: decision.status,
            reviewNotes: decision.notes || null
          },
          student,
          enrollmentId: enrollment?.id || null,
          alreadyApproved: false
        };
      });
    },

    async createDirectStudent(input, actor, request) {
      return transaction(async (connection) => {
        const duplicate = await findStudentDuplicate(connection, input);
        if (duplicate) throw new AppError(409, "DUPLICATE_STUDENT", "A student record with the same name and date of birth already exists.");
        const userId = await validateUserLink(connection, input.userId);
        const student = await insertStudent(connection, {
          ...input,
          userId,
          admissionDate: input.admissionDate
        });
        let enrollment = null;
        if (input.academicYearId) {
          enrollment = await insertEnrollment(connection, {
            studentId: student.id,
            academicYearId: input.academicYearId,
            gradeId: input.gradeId,
            enrollmentType: input.enrollmentType,
            enrollmentDate: input.admissionDate,
            actorId: actor.id,
            request
          });
        }
        await audit(connection, actor.id, "student.registered_directly", "student", student.id, request, {
          enrollmentId: enrollment?.id || null
        });
        return { ...student, enrollmentId: enrollment?.id || null };
      });
    },

    async listStudents({ limit, offset, search, filters, actor }) {
      const clauses = [];
      const params = [];
      if (search) {
        clauses.push("(st.legal_name LIKE ? OR st.student_number LIKE ?)");
        params.push(`%${search}%`, `%${search}%`);
      }
      for (const [field, column] of Object.entries({
        studentStatus: "st.student_status",
        gradeId: "e.grade_id",
        sectionId: "e.section_id",
        academicYearId: "e.academic_year_id"
      })) {
        if (filters[field] !== undefined) {
          clauses.push(`${column} = ?`);
          params.push(filters[field]);
        }
      }
      if (!actor.permissions.includes("students.manage") && !actor.roles.includes("Super Admin")) {
        clauses.push("st.user_id = ?");
        params.push(actor.id);
      }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const from = `FROM students st
         LEFT JOIN enrollments e ON e.id = (
           SELECT e2.id
           FROM enrollments e2
           JOIN academic_years ay2 ON ay2.id = e2.academic_year_id
           WHERE e2.student_id = st.id AND e2.status IN ('Active', 'Repeated')
           ORDER BY (ay2.status = 'Active') DESC, ay2.start_date DESC, e2.id DESC
           LIMIT 1
         )
         LEFT JOIN academic_years ay ON ay.id = e.academic_year_id
         LEFT JOIN grades g ON g.id = e.grade_id
         LEFT JOIN sections s ON s.id = e.section_id`;
      const [rows] = await database.query(
        `SELECT st.id, st.user_id AS userId, st.student_number AS studentNumber,
                st.legal_name AS legalName, DATE_FORMAT(st.date_of_birth, '%Y-%m-%d') AS dateOfBirth,
                st.gender, st.address, DATE_FORMAT(st.admission_date, '%Y-%m-%d') AS admissionDate,
                st.student_status AS status,
                e.id AS enrollmentId, e.academic_year_id AS academicYearId,
                ay.name AS academicYearName, e.grade_id AS gradeId, g.grade_number AS gradeNumber,
                e.section_id AS sectionId, s.section_name AS sectionName, e.enrollment_type AS enrollmentType
         ${from} ${where}
         ORDER BY st.legal_name, st.id DESC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      const [counts] = await database.query(`SELECT COUNT(DISTINCT st.id) AS total ${from} ${where}`, params);
      return { items: rows, total: Number(counts[0].total), limit, offset };
    },

    async getStudent(id) {
      const student = await loadStudent(database, id);
      if (!student) return null;
      const [enrollments] = await database.query(
        `SELECT ${ENROLLMENT_SELECT}
         FROM enrollments e
         JOIN students st ON st.id = e.student_id
         JOIN academic_years ay ON ay.id = e.academic_year_id
         JOIN grades g ON g.id = e.grade_id
         JOIN sections s ON s.id = e.section_id
         WHERE e.student_id = ? ORDER BY ay.start_date DESC, e.id DESC`,
        [id]
      );
      return { ...student, enrollments };
    },

    async updateStudent(id, updates, actor, request) {
      return transaction(async (connection) => {
        const student = await loadStudent(connection, id);
        if (!student) throw new AppError(404, "STUDENT_NOT_FOUND", "The requested student was not found.");
        const columns = {
          legalName: "legal_name",
          dateOfBirth: "date_of_birth",
          gender: "gender",
          address: "address",
          status: "student_status"
        };
        const entries = Object.entries(updates).map(([field, value]) => [columns[field], value]);
        await connection.query(
          `UPDATE students SET ${entries.map(([column]) => `${column} = ?`).join(", ")} WHERE id = ?`,
          [...entries.map(([, value]) => value), id]
        );
        await audit(connection, actor.id, "student.updated", "student", id, request, { fields: Object.keys(updates) });
        return loadStudent(connection, id);
      });
    },

    async listEnrollments({ limit, offset, filters, search, actor }) {
      const clauses = [];
      const params = [];
      if (search) {
        clauses.push("(st.legal_name LIKE ? OR st.student_number LIKE ?)");
        params.push(`%${search}%`, `%${search}%`);
      }
      for (const [field, column] of Object.entries({
        studentId: "e.student_id",
        academicYearId: "e.academic_year_id",
        gradeId: "e.grade_id",
        sectionId: "e.section_id",
        status: "e.status",
        enrollmentType: "e.enrollment_type"
      })) {
        if (filters[field] !== undefined) {
          clauses.push(`${column} = ?`);
          params.push(filters[field]);
        }
      }
      if (!actor.permissions.includes("enrollments.manage") && !actor.roles.includes("Super Admin")) {
        clauses.push("st.user_id = ?");
        params.push(actor.id);
      }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const from = `FROM enrollments e
        JOIN students st ON st.id = e.student_id
        JOIN academic_years ay ON ay.id = e.academic_year_id
        JOIN grades g ON g.id = e.grade_id
        JOIN sections s ON s.id = e.section_id`;
      const [rows] = await database.query(
        `SELECT ${ENROLLMENT_SELECT} ${from} ${where}
         ORDER BY ay.start_date DESC, e.allocation_order ASC, e.id DESC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      const [counts] = await database.query(`SELECT COUNT(*) AS total ${from} ${where}`, params);
      return { items: rows, total: Number(counts[0].total), limit, offset };
    },

    async createEnrollment(input, actor, request) {
      return transaction(async (connection) => {
        const [students] = await connection.query("SELECT id FROM students WHERE id = ? FOR UPDATE", [input.studentId]);
        if (!students[0]) throw new AppError(404, "STUDENT_NOT_FOUND", "The requested student was not found.");
        const [existing] = await connection.query(
          "SELECT id FROM enrollments WHERE student_id = ? AND academic_year_id = ? FOR UPDATE",
          [input.studentId, input.academicYearId]
        );
        if (existing[0]) throw new AppError(409, "STUDENT_ALREADY_ENROLLED", "The student already has an enrollment for this academic year.");
        const enrollment = await insertEnrollment(connection, { ...input, actorId: actor.id, request });
        await audit(connection, actor.id, "enrollment.created", "enrollment", enrollment.id, request, {
          studentId: input.studentId,
          academicYearId: input.academicYearId,
          enrollmentType: input.enrollmentType
        });
        return loadEnrollment(connection, enrollment.id);
      });
    },

    async transferSection(id, sectionId, actor, request) {
      return transaction(async (connection) => {
        const [rows] = await connection.query(
          `SELECT id, student_id AS studentId, academic_year_id AS academicYearId,
                  grade_id AS gradeId, section_id AS sectionId, status
           FROM enrollments WHERE id = ? FOR UPDATE`,
          [id]
        );
        const enrollment = rows[0];
        if (!enrollment) throw new AppError(404, "ENROLLMENT_NOT_FOUND", "The requested enrollment was not found.");
        if (!["Active", "Repeated"].includes(enrollment.status)) {
          throw new AppError(409, "ENROLLMENT_NOT_ACTIVE", "Only active enrollments can be moved to another section.");
        }
        if (Number(enrollment.sectionId) === sectionId) {
          throw new AppError(400, "SAME_SECTION", "The enrollment is already assigned to that section.");
        }
        await getActiveYear(connection, Number(enrollment.academicYearId));
        const [sections] = await connection.query(
          `SELECT id FROM sections
           WHERE id = ? AND academic_year_id = ? AND grade_id = ? AND status <> 'Closed'
           FOR UPDATE`,
          [sectionId, enrollment.academicYearId, enrollment.gradeId]
        );
        if (!sections[0]) throw new AppError(400, "SECTION_SCOPE_MISMATCH", "The selected section is not open for this grade and academic year.");
        await connection.query(
          `INSERT INTO enrollment_section_history
           (enrollment_id, previous_section_id, new_section_id, changed_by, request_id)
           VALUES (?, ?, ?, ?, ?)`,
          [id, enrollment.sectionId, sectionId, actor.id, request.requestId || null]
        );
        await connection.query("UPDATE enrollments SET section_id = ? WHERE id = ?", [sectionId, id]);
        await audit(connection, actor.id, "enrollment.section_transferred", "enrollment", id, request, {
          previousSectionId: Number(enrollment.sectionId),
          newSectionId: sectionId
        });
        return loadEnrollment(connection, id);
      });
    }
  };
}

module.exports = createAdmissionRepository;
