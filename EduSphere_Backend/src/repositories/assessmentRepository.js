const AppError = require("../errors/AppError");
const { calculateWeightedPercentage, minorUnits } = require("../services/resultCalculator");

const SCHEME_SELECT = `gs.id, gs.name, gs.academic_year_id AS academicYearId,
  ay.name AS academicYearName, gs.grade_id AS gradeId, g.grade_number AS gradeNumber,
  gs.subject_id AS subjectId, sub.subject_code AS subjectCode, sub.name_en AS subjectName,
  gs.term_id AS termId, tm.name AS termName, gs.status, gs.created_by AS createdBy`;

const RESULT_SELECT = `sr.id, sr.enrollment_id AS enrollmentId, e.student_id AS studentId,
  st.student_number AS studentNumber, st.legal_name AS studentName,
  e.academic_year_id AS academicYearId, ay.name AS academicYearName,
  e.grade_id AS gradeId, g.grade_number AS gradeNumber, e.section_id AS sectionId,
  s.section_name AS sectionName, ta.id AS teacherAssignmentId,
  t.id AS teacherId, u.full_name AS teacherName, ta.subject_id AS subjectId,
  sub.name_en AS subjectName, sr.term_id AS termId, tm.name AS termName,
  sr.grading_scheme_id AS gradingSchemeId, sr.weighted_score AS weightedScore,
  sr.status, sr.reviewed_by AS reviewedBy, sr.reviewed_at AS reviewedAt,
  sr.published_at AS publishedAt`;

function createAssessmentRepository(database) {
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
      [actorId, action, entityType, entityId || null, request.requestId || null, JSON.stringify(summary), request.ipAddress || null]
    );
  }

  async function getAssignment(connection, assignmentId, actor, lock = false) {
    const [rows] = await connection.query(
      `SELECT ta.id, ta.teacher_id AS teacherId, t.user_id AS teacherUserId,
              t.employment_status AS employmentStatus, u.is_active AS teacherAccountActive,
              ta.subject_id AS subjectId, ta.section_id AS sectionId,
              ta.academic_year_id AS academicYearId, s.grade_id AS gradeId,
              ta.status AS assignmentStatus, s.status AS sectionStatus,
              ay.status AS yearStatus
       FROM teacher_assignments ta
       JOIN teachers t ON t.id = ta.teacher_id JOIN users u ON u.id = t.user_id
       JOIN sections s ON s.id = ta.section_id AND s.academic_year_id = ta.academic_year_id
       JOIN academic_years ay ON ay.id = ta.academic_year_id
       WHERE ta.id = ?${lock ? " FOR UPDATE" : ""}`,
      [assignmentId]
    );
    const assignment = rows[0];
    if (!assignment) throw new AppError(404, "TEACHER_ASSIGNMENT_NOT_FOUND", "The teaching assignment was not found.");
    const canManageAll = actor.roles.includes("Super Admin")
      || actor.permissions.includes("teachers.manage");
    if (!canManageAll && Number(assignment.teacherUserId) !== Number(actor.id)) {
      throw new AppError(403, "ASSIGNMENT_SCOPE_FORBIDDEN", "The teaching assignment is outside your assigned scope.");
    }
    if (assignment.employmentStatus !== "Active" || !assignment.teacherAccountActive) {
      throw new AppError(409, "TEACHER_NOT_ACTIVE", "Marks and assessments require an active teacher profile and account.");
    }
    if (assignment.assignmentStatus !== "Active" || assignment.sectionStatus === "Closed" || assignment.yearStatus === "Closed") {
      throw new AppError(409, "ASSIGNMENT_INACTIVE", "The teaching assignment is not active.");
    }
    return assignment;
  }

  async function findResult(connection, id, lock = false) {
    if (lock) {
      const [lockedRows] = await connection.query(
        "SELECT id FROM subject_results WHERE id = ? FOR UPDATE",
        [id]
      );
      if (!lockedRows[0]) return null;
    }
    const [rows] = await connection.query(
      `SELECT ${RESULT_SELECT}
       FROM subject_results sr
       JOIN enrollments e ON e.id = sr.enrollment_id
       JOIN students st ON st.id = e.student_id
       JOIN academic_years ay ON ay.id = e.academic_year_id
       JOIN grades g ON g.id = e.grade_id
       JOIN sections s ON s.id = e.section_id AND s.academic_year_id = e.academic_year_id
       JOIN teacher_assignments ta ON ta.id = sr.teacher_assignment_id
       JOIN teachers t ON t.id = ta.teacher_id
       JOIN users u ON u.id = t.user_id
       JOIN subjects sub ON sub.id = ta.subject_id
       JOIN terms tm ON tm.id = sr.term_id
       WHERE sr.id = ?`,
      [id]
    );
    return rows[0] || null;
  }

  async function recordResultHistory(connection, result, actorId, action, toStatus, reason = null, newScore = null) {
    await connection.query(
      `INSERT INTO subject_result_history
       (subject_result_id, from_status, to_status, old_weighted_score, new_weighted_score,
        actor_user_id, action, reason, previous_published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [result.id, result.status, toStatus, result.weightedScore, newScore, actorId, action, reason, result.publishedAt]
    );
  }

  return {
    async listGradingSchemes(filters, pagination, actor) {
      const clauses = [];
      const params = [];
      const canReview = actor.roles.includes("Super Admin")
        || actor.permissions.includes("results.review")
        || actor.permissions.includes("results.publish");
      const canManageAll = actor.roles.includes("Super Admin") || actor.permissions.includes("teachers.manage");
      if (!canReview && !canManageAll) {
        clauses.push(`gs.status = 'Active' AND EXISTS (
          SELECT 1 FROM teacher_assignments ta
          JOIN teachers t ON t.id = ta.teacher_id
          WHERE t.user_id = ? AND ta.status = 'Active'
            AND ta.academic_year_id = gs.academic_year_id
            AND ta.subject_id = gs.subject_id
            AND ta.section_id IN (SELECT id FROM sections WHERE grade_id = gs.grade_id)
        )`);
        params.push(actor.id);
      }
      for (const [key, column] of Object.entries({
        academicYearId: "gs.academic_year_id",
        gradeId: "gs.grade_id",
        subjectId: "gs.subject_id",
        termId: "gs.term_id",
        status: "gs.status"
      })) {
        if (filters[key] !== undefined) {
          clauses.push(`${column} = ?`);
          params.push(filters[key]);
        }
      }
      if (filters.search) {
        clauses.push("(gs.name LIKE ? OR sub.name_en LIKE ? OR tm.name LIKE ?)");
        params.push(...Array(3).fill(`%${filters.search}%`));
      }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const from = `grading_schemes gs
        JOIN academic_years ay ON ay.id = gs.academic_year_id
        JOIN grades g ON g.id = gs.grade_id
        JOIN subjects sub ON sub.id = gs.subject_id
        LEFT JOIN terms tm ON tm.id = gs.term_id`;
      const [rows] = await database.query(
        `SELECT ${SCHEME_SELECT} FROM ${from} ${where}
         ORDER BY ay.start_date DESC, g.grade_number, sub.name_en, tm.start_date
         LIMIT ? OFFSET ?`,
        [...params, pagination.limit, pagination.offset]
      );
      const [count] = await database.query(`SELECT COUNT(*) AS total FROM ${from} ${where}`, params);
      return { items: rows, total: Number(count[0].total), ...pagination };
    },

    async createGradingScheme(input, actorId, request) {
      return transaction(async (connection) => {
        const [scope] = await connection.query(
          `SELECT ay.id FROM academic_years ay
           JOIN terms tm ON tm.academic_year_id = ay.id
           JOIN grades g ON g.id = ?
           JOIN subjects sub ON sub.id = ?
           WHERE ay.id = ? AND tm.id = ? AND ay.status <> 'Closed' AND tm.status <> 'Closed'
             AND g.grade_number BETWEEN 9 AND 12 AND sub.is_active = TRUE
           FOR UPDATE`,
          [input.gradeId, input.subjectId, input.academicYearId, input.termId]
        );
        if (!scope[0]) throw new AppError(400, "INVALID_GRADING_SCHEME_SCOPE", "Select an open academic year, its term, a Grade 9–12, and an active subject.");
        const [created] = await connection.query(
          `INSERT INTO grading_schemes
           (academic_year_id, term_id, grade_id, subject_id, name, status, created_by)
           VALUES (?, ?, ?, ?, ?, 'Draft', ?)`,
          [input.academicYearId, input.termId, input.gradeId, input.subjectId, input.name, actorId]
        );
        await audit(connection, actorId, "grading_scheme.created", "grading_scheme", created.insertId, request, input);
        const [rows] = await connection.query(
          `SELECT ${SCHEME_SELECT}
           FROM grading_schemes gs JOIN academic_years ay ON ay.id = gs.academic_year_id
           JOIN grades g ON g.id = gs.grade_id JOIN subjects sub ON sub.id = gs.subject_id
           JOIN terms tm ON tm.id = gs.term_id WHERE gs.id = ?`,
          [created.insertId]
        );
        return rows[0];
      });
    },

    async updateGradingScheme(id, updates, actorId, request) {
      return transaction(async (connection) => {
        const [rows] = await connection.query(
          "SELECT id, status FROM grading_schemes WHERE id = ? FOR UPDATE",
          [id]
        );
        if (!rows[0]) throw new AppError(404, "GRADING_SCHEME_NOT_FOUND", "The grading scheme was not found.");
        if (rows[0].status === "Archived") {
          throw new AppError(409, "SCHEME_ARCHIVED", "An archived grading scheme cannot be reactivated.");
        }
        if (rows[0].status === "Active" && updates.status !== "Archived") {
          throw new AppError(409, "ACTIVE_SCHEME_LOCKED", "An active grading scheme can only be archived.");
        }
        if (rows[0].status === "Active" && updates.status === "Archived") {
          const [usage] = await connection.query(
            `SELECT
              (SELECT COUNT(*) FROM assessments a
               JOIN assessment_categories ac ON ac.id = a.category_id
               WHERE ac.grading_scheme_id = ?) +
              (SELECT COUNT(*) FROM subject_results WHERE grading_scheme_id = ?) AS total`,
            [id, id]
          );
          if (Number(usage[0].total)) {
            throw new AppError(409, "SCHEME_ALREADY_IN_USE", "An active scheme with assessments or results cannot be archived.");
          }
        }
        if (updates.status === "Active") {
          const [categories] = await connection.query(
            `SELECT COALESCE(SUM(CASE WHEN is_active = TRUE THEN weight_percentage ELSE 0 END), 0) AS totalWeight,
                    COUNT(*) AS categoryCount,
                    SUM(CASE WHEN is_active = TRUE THEN 1 ELSE 0 END) AS activeCount
             FROM assessment_categories WHERE grading_scheme_id = ?`,
            [id]
          );
          if (!Number(categories[0].categoryCount) || !Number(categories[0].activeCount)
            || minorUnits(categories[0].totalWeight, "Category weights") !== 10000n) {
            throw new AppError(409, "CATEGORY_WEIGHTS_NOT_100", "Active category weights must total exactly 100% before activating the scheme.");
          }
          const [assessmentCount] = await connection.query(
            `SELECT COUNT(*) AS total FROM assessments a
             JOIN assessment_categories ac ON ac.id = a.category_id
             WHERE ac.grading_scheme_id = ? AND a.status <> 'Draft'`,
            [id]
          );
          if (Number(assessmentCount[0].total)) {
            throw new AppError(409, "SCHEME_ALREADY_IN_USE", "A scheme with submitted assessments cannot be activated or replaced.");
          }
        }
        const [result] = await connection.query(
          "UPDATE grading_schemes SET status = ? WHERE id = ?",
          [updates.status, id]
        );
        if (!result.affectedRows) throw new AppError(404, "GRADING_SCHEME_NOT_FOUND", "The grading scheme was not found.");
        await audit(connection, actorId, "grading_scheme.status_changed", "grading_scheme", id, request, updates);
        const [updated] = await connection.query(
          `SELECT ${SCHEME_SELECT} FROM grading_schemes gs
           JOIN academic_years ay ON ay.id = gs.academic_year_id
           JOIN grades g ON g.id = gs.grade_id JOIN subjects sub ON sub.id = gs.subject_id
           JOIN terms tm ON tm.id = gs.term_id WHERE gs.id = ?`,
          [id]
        );
        return updated[0];
      });
    },

    async listCategories(schemeId, actor) {
      const canReview = actor.roles.includes("Super Admin") || actor.permissions.includes("results.review");
      const canManageAll = actor.roles.includes("Super Admin") || actor.permissions.includes("teachers.manage");
      if (!canReview && !canManageAll) {
        const [allowed] = await database.query(
          `SELECT gs.id FROM grading_schemes gs
           WHERE gs.id = ? AND gs.status = 'Active' AND EXISTS (
             SELECT 1 FROM teacher_assignments ta JOIN teachers t ON t.id = ta.teacher_id
             JOIN sections s ON s.id = ta.section_id
             WHERE t.user_id = ? AND ta.status = 'Active'
               AND ta.academic_year_id = gs.academic_year_id
               AND ta.subject_id = gs.subject_id AND s.grade_id = gs.grade_id
           )`,
          [schemeId, actor.id]
        );
        if (!allowed[0]) throw new AppError(403, "GRADING_SCHEME_SCOPE_FORBIDDEN", "The grading scheme is outside your assigned teaching scope.");
      }
      const [rows] = await database.query(
        `SELECT id, grading_scheme_id AS gradingSchemeId, name,
                weight_percentage AS weightPercentage, is_active AS isActive
         FROM assessment_categories WHERE grading_scheme_id = ?
         ORDER BY name, id`,
        [schemeId]
      );
      return rows;
    },

    async createCategory(schemeId, input, actorId, request) {
      return transaction(async (connection) => {
        const [schemes] = await connection.query(
          "SELECT status FROM grading_schemes WHERE id = ? FOR UPDATE",
          [schemeId]
        );
        if (!schemes[0]) throw new AppError(404, "GRADING_SCHEME_NOT_FOUND", "The grading scheme was not found.");
        if (schemes[0].status !== "Draft") throw new AppError(409, "ACTIVE_SCHEME_LOCKED", "Categories can only be changed on a draft scheme.");
        const [created] = await connection.query(
          `INSERT INTO assessment_categories (grading_scheme_id, name, weight_percentage, is_active)
           VALUES (?, ?, ?, ?)`,
          [schemeId, input.name, input.weightPercentage, input.isActive]
        );
        await audit(connection, actorId, "assessment_category.created", "assessment_category", created.insertId, request, input);
        const [rows] = await connection.query(
          `SELECT id, grading_scheme_id AS gradingSchemeId, name,
                  weight_percentage AS weightPercentage, is_active AS isActive
           FROM assessment_categories WHERE id = ?`,
          [created.insertId]
        );
        return rows[0];
      });
    },

    async updateCategory(id, updates, actorId, request) {
      return transaction(async (connection) => {
        const [categories] = await connection.query(
          `SELECT ac.id, ac.grading_scheme_id AS gradingSchemeId, gs.status AS schemeStatus
           FROM assessment_categories ac JOIN grading_schemes gs ON gs.id = ac.grading_scheme_id
           WHERE ac.id = ? FOR UPDATE`,
          [id]
        );
        if (!categories[0]) throw new AppError(404, "ASSESSMENT_CATEGORY_NOT_FOUND", "The assessment category was not found.");
        if (categories[0].schemeStatus !== "Draft") throw new AppError(409, "ACTIVE_SCHEME_LOCKED", "Categories can only be changed on a draft scheme.");
        const columns = { name: "name", weightPercentage: "weight_percentage", isActive: "is_active" };
        const entries = Object.entries(updates).map(([key, value]) => [columns[key], value]);
        await connection.query(
          `UPDATE assessment_categories SET ${entries.map(([key]) => `${key} = ?`).join(", ")} WHERE id = ?`,
          [...entries.map(([, value]) => value), id]
        );
        await audit(connection, actorId, "assessment_category.updated", "assessment_category", id, request, updates);
        const [rows] = await connection.query(
          `SELECT id, grading_scheme_id AS gradingSchemeId, name,
                  weight_percentage AS weightPercentage, is_active AS isActive
           FROM assessment_categories WHERE id = ?`,
          [id]
        );
        return rows[0];
      });
    },

    async listAssignments(actor, pagination) {
      const canManageAll = actor.roles.includes("Super Admin") || actor.permissions.includes("teachers.manage");
      const where = canManageAll
        ? "WHERE ta.status = 'Active' AND s.status <> 'Closed' AND ay.status <> 'Closed' AND t.employment_status = 'Active' AND u.is_active = TRUE"
        : "WHERE u.id = ? AND ta.status = 'Active' AND s.status <> 'Closed' AND ay.status <> 'Closed' AND t.employment_status = 'Active' AND u.is_active = TRUE";
      const params = canManageAll ? [] : [actor.id];
      const from = `teacher_assignments ta
        JOIN teachers t ON t.id = ta.teacher_id JOIN users u ON u.id = t.user_id
        JOIN sections s ON s.id = ta.section_id JOIN grades g ON g.id = s.grade_id
        JOIN academic_years ay ON ay.id = ta.academic_year_id
        JOIN subjects sub ON sub.id = ta.subject_id`;
      const [rows] = await database.query(
        `SELECT ta.id, ta.teacher_id AS teacherId, u.full_name AS teacherName,
          ta.subject_id AS subjectId, sub.subject_code AS subjectCode, sub.name_en AS subjectName,
          ta.section_id AS sectionId, s.section_name AS sectionName, s.grade_id AS gradeId,
          g.grade_number AS gradeNumber, ta.academic_year_id AS academicYearId,
          ay.name AS academicYearName, ta.status
         FROM ${from} ${where} ORDER BY ay.start_date DESC, g.grade_number, s.section_name
         LIMIT ? OFFSET ?`,
        [...params, pagination.limit, pagination.offset]
      );
      const [count] = await database.query(`SELECT COUNT(*) AS total FROM ${from} ${where}`, params);
      return { items: rows, total: Number(count[0].total), ...pagination };
    },

    async createAssessment(input, actor, request) {
      return transaction(async (connection) => {
        const assignment = await getAssignment(connection, input.teacherAssignmentId, actor, true);
        const [term] = await connection.query(
          "SELECT id, academic_year_id AS academicYearId, status FROM terms WHERE id = ? FOR UPDATE",
          [input.termId]
        );
        if (!term[0] || Number(term[0].academicYearId) !== Number(assignment.academicYearId)
          || term[0].status === "Closed") {
          throw new AppError(400, "TERM_ASSIGNMENT_MISMATCH", "The term must belong to the assigned academic year and remain open.");
        }
        if (assignment.sectionStatus === "Closed" || assignment.yearStatus === "Closed") {
          throw new AppError(409, "ASSIGNMENT_INACTIVE", "Assessments cannot be created for a closed section or academic year.");
        }
        const [category] = await connection.query(
          `SELECT ac.id FROM assessment_categories ac
           JOIN grading_schemes gs ON gs.id = ac.grading_scheme_id
           WHERE ac.id = ? AND ac.is_active = TRUE AND gs.status = 'Active'
             AND gs.academic_year_id = ? AND gs.grade_id = ? AND gs.subject_id = ? AND gs.term_id = ?
           FOR UPDATE`,
          [input.categoryId, assignment.academicYearId, assignment.gradeId, assignment.subjectId, input.termId]
        );
        if (!category[0]) throw new AppError(400, "CATEGORY_ASSIGNMENT_MISMATCH", "The category is not active in a grading scheme for this assignment and term.");
        const [results] = await connection.query(
          `SELECT COUNT(*) AS total FROM subject_results
           WHERE teacher_assignment_id = ? AND term_id = ?`,
          [input.teacherAssignmentId, input.termId]
        );
        if (Number(results[0].total)) {
          throw new AppError(409, "ASSESSMENT_SCOPE_LOCKED", "Assessments cannot be added after results have been submitted or published.");
        }
        const [created] = await connection.query(
          `INSERT INTO assessments
           (teacher_assignment_id, category_id, term_id, title, max_score, assessment_date, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [input.teacherAssignmentId, input.categoryId, input.termId, input.title, input.maxScore, input.assessmentDate, actor.id]
        );
        await audit(connection, actor.id, "assessment.created", "assessment", created.insertId, request, input);
        const [rows] = await connection.query(
          `SELECT a.id, a.teacher_assignment_id AS teacherAssignmentId, a.category_id AS categoryId,
            ac.name AS categoryName, ac.grading_scheme_id AS gradingSchemeId,
            a.term_id AS termId, a.title, a.max_score AS maxScore,
            DATE_FORMAT(a.assessment_date, '%Y-%m-%d') AS assessmentDate, a.status,
            a.created_by AS createdBy
           FROM assessments a JOIN assessment_categories ac ON ac.id = a.category_id
           WHERE a.id = ?`,
          [created.insertId]
        );
        return rows[0];
      });
    },

    async listAssessments(actor, filters, pagination) {
      const canReview = actor.roles.includes("Super Admin") || actor.permissions.includes("results.review");
      const canManageAll = actor.roles.includes("Super Admin") || actor.permissions.includes("teachers.manage");
      const clauses = [];
      const params = [];
      if (!canReview && !canManageAll) {
        clauses.push("u.id = ?");
        params.push(actor.id);
      }
      for (const [key, column] of Object.entries({
        teacherAssignmentId: "a.teacher_assignment_id",
        termId: "a.term_id",
        categoryId: "a.category_id",
        status: "a.status"
      })) {
        if (filters[key] !== undefined) {
          clauses.push(`${column} = ?`);
          params.push(filters[key]);
        }
      }
      if (filters.search) {
        clauses.push("(a.title LIKE ? OR u.full_name LIKE ? OR sub.name_en LIKE ?)");
        params.push(...Array(3).fill(`%${filters.search}%`));
      }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const from = `assessments a
        JOIN assessment_categories ac ON ac.id = a.category_id
        JOIN teacher_assignments ta ON ta.id = a.teacher_assignment_id
        JOIN teachers t ON t.id = ta.teacher_id JOIN users u ON u.id = t.user_id
        JOIN subjects sub ON sub.id = ta.subject_id JOIN sections s ON s.id = ta.section_id
        JOIN grades g ON g.id = s.grade_id JOIN terms tm ON tm.id = a.term_id`;
      const [rows] = await database.query(
        `SELECT a.id, a.teacher_assignment_id AS teacherAssignmentId, a.category_id AS categoryId,
          ac.name AS categoryName, ac.grading_scheme_id AS gradingSchemeId,
          ta.subject_id AS subjectId, sub.name_en AS subjectName, ta.section_id AS sectionId,
          s.section_name AS sectionName, g.grade_number AS gradeNumber,
          ta.academic_year_id AS academicYearId, a.term_id AS termId, tm.name AS termName,
          u.full_name AS teacherName, a.title, a.max_score AS maxScore,
          DATE_FORMAT(a.assessment_date, '%Y-%m-%d') AS assessmentDate, a.status
         FROM ${from} ${where}
         ORDER BY tm.start_date DESC, a.assessment_date DESC, a.id DESC LIMIT ? OFFSET ?`,
        [...params, pagination.limit, pagination.offset]
      );
      const [count] = await database.query(`SELECT COUNT(*) AS total FROM ${from} ${where}`, params);
      return { items: rows, total: Number(count[0].total), ...pagination };
    },

    async listAssessmentMarks(assessmentId, actor) {
      const [assessments] = await database.query(
        `SELECT a.id, a.max_score AS maxScore, a.term_id AS termId, a.status,
          ta.id AS teacherAssignmentId,
          ta.teacher_id AS teacherId, t.user_id AS teacherUserId, ta.section_id AS sectionId,
          ta.academic_year_id AS academicYearId
         FROM assessments a JOIN teacher_assignments ta ON ta.id = a.teacher_assignment_id
         JOIN teachers t ON t.id = ta.teacher_id WHERE a.id = ?`,
        [assessmentId]
      );
      const assessment = assessments[0];
      if (!assessment) throw new AppError(404, "ASSESSMENT_NOT_FOUND", "The assessment was not found.");
      const canManageAll = actor.roles.includes("Super Admin") || actor.permissions.includes("teachers.manage");
      const canReview = actor.roles.includes("Super Admin") || actor.permissions.includes("results.review");
      if (!canManageAll && !canReview && Number(assessment.teacherUserId) !== Number(actor.id)) {
        throw new AppError(403, "ASSESSMENT_SCOPE_FORBIDDEN", "The assessment is outside your assigned scope.");
      }
      const [rows] = await database.query(
        `SELECT e.id AS enrollmentId, e.student_id AS studentId,
          st.student_number AS studentNumber, st.legal_name AS studentName,
          m.id AS markId, m.score, m.status AS markStatus,
          m.entered_by AS enteredBy, m.updated_by AS updatedBy, m.updated_at AS updatedAt,
          sr.status AS resultStatus, sr.published_at AS resultPublishedAt
         FROM enrollments e JOIN students st ON st.id = e.student_id
         LEFT JOIN marks m ON m.enrollment_id = e.id AND m.assessment_id = ?
         LEFT JOIN subject_results sr ON sr.enrollment_id = e.id
           AND sr.teacher_assignment_id = ? AND sr.term_id = ?
         WHERE e.section_id = ? AND e.academic_year_id = ?
           AND e.status IN ('Active', 'Repeated')
         ORDER BY st.legal_name, st.student_number`,
        [assessmentId, assessment.teacherAssignmentId, assessment.termId, assessment.sectionId, assessment.academicYearId]
      );
      return { assessment, marks: rows };
    },

    async saveMarks(assessmentId, marks, actor, reason, request) {
      return transaction(async (connection) => {
        const [scopeRows] = await connection.query(
          "SELECT teacher_assignment_id AS teacherAssignmentId FROM assessments WHERE id = ?",
          [assessmentId]
        );
        if (!scopeRows[0]) throw new AppError(404, "ASSESSMENT_NOT_FOUND", "The assessment was not found.");
        await getAssignment(connection, scopeRows[0].teacherAssignmentId, actor, true);
        const [rows] = await connection.query(
          `SELECT a.id, a.max_score AS maxScore, a.term_id AS termId, a.status,
                  ta.id AS teacherAssignmentId, ta.teacher_id AS teacherId,
                  t.user_id AS teacherUserId, ta.section_id AS sectionId,
                  ta.academic_year_id AS academicYearId
           FROM assessments a JOIN teacher_assignments ta ON ta.id = a.teacher_assignment_id
           JOIN teachers t ON t.id = ta.teacher_id WHERE a.id = ? FOR UPDATE`,
          [assessmentId]
        );
        const assessment = rows[0];
        if (!assessment) throw new AppError(404, "ASSESSMENT_NOT_FOUND", "The assessment was not found.");
        if (assessment.status !== "Draft" && assessment.status !== "Returned") {
          throw new AppError(409, "ASSESSMENT_LOCKED", "Marks can only be edited while the assessment is draft or returned.");
        }
        const maxScore = minorUnits(assessment.maxScore, "Maximum score");
        for (const mark of marks) {
          if (minorUnits(mark.score, "Mark") > maxScore) {
            throw new AppError(400, "MARK_EXCEEDS_MAXIMUM", "A mark cannot exceed the assessment maximum score.");
          }
        }
        const ids = marks.map((mark) => mark.enrollmentId);
        const placeholders = ids.map(() => "?").join(",");
        const [enrollments] = await connection.query(
          `SELECT id FROM enrollments
           WHERE id IN (${placeholders}) AND section_id = ? AND academic_year_id = ?
             AND status IN ('Active', 'Repeated') FOR UPDATE`,
          [...ids, assessment.sectionId, assessment.academicYearId]
        );
        if (enrollments.length !== ids.length) {
          throw new AppError(403, "ENROLLMENT_SCOPE_FORBIDDEN", "One or more students are not actively enrolled in this assignment's section and academic year.");
        }
        const saved = [];
        const changedEnrollmentIds = [];
        for (const mark of marks) {
          const [resultRows] = await connection.query(
            `SELECT id, status, weighted_score AS weightedScore, published_at AS publishedAt
             FROM subject_results
             WHERE enrollment_id = ? AND teacher_assignment_id = ? AND term_id = ?
             FOR UPDATE`,
            [mark.enrollmentId, assessment.teacherAssignmentId, assessment.termId]
          );
          const result = resultRows[0];
          const [existingRows] = await connection.query(
            `SELECT id, score, status, entered_by AS enteredBy FROM marks
             WHERE assessment_id = ? AND enrollment_id = ? FOR UPDATE`,
            [assessmentId, mark.enrollmentId]
          );
          const existing = existingRows[0];
          if (result && ["Submitted", "Approved"].includes(result.status)) {
            throw new AppError(409, "RESULT_LOCKED", "Submitted or approved results must be returned by a reviewer before marks can be changed.");
          }
          if (existing && !["Draft", "Returned", "Approved"].includes(existing.status)) {
            throw new AppError(409, "MARK_LOCKED", "This mark cannot be changed in its current status.");
          }
          if (existing && minorUnits(existing.score, "Existing mark") === minorUnits(mark.score, "Mark")) {
            saved.push({ id: Number(existing.id), enrollmentId: mark.enrollmentId, status: existing.status });
            continue;
          }
          if (result?.status === "Published" && !reason) {
            throw new AppError(400, "CORRECTION_REASON_REQUIRED", "Provide a reason when correcting a published result.");
          }
          if (existing) {
            const nextStatus = "Draft";
            await connection.query(
              `INSERT INTO mark_change_history
               (mark_id, assessment_id, enrollment_id, old_score, new_score, old_status,
                new_status, changed_by, change_reason, result_was_published, previous_published_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [existing.id, assessmentId, mark.enrollmentId, existing.score, mark.score,
                existing.status, nextStatus, actor.id, reason, result?.status === "Published" ? 1 : 0,
                result?.publishedAt || null]
            );
            await connection.query(
              `UPDATE marks SET score = ?, status = 'Draft', updated_by = ? WHERE id = ?`,
              [mark.score, actor.id, existing.id]
            );
            saved.push({ id: Number(existing.id), enrollmentId: mark.enrollmentId, status: nextStatus });
          } else {
            const [created] = await connection.query(
              `INSERT INTO marks
               (assessment_id, enrollment_id, score, status, entered_by)
               VALUES (?, ?, ?, 'Draft', ?)`,
              [assessmentId, mark.enrollmentId, mark.score, actor.id]
            );
            saved.push({ id: Number(created.insertId), enrollmentId: mark.enrollmentId, status: "Draft" });
          }
          changedEnrollmentIds.push(mark.enrollmentId);
          if (result?.status === "Published") {
            const resultRecord = {
              id: result.id, status: result.status, weightedScore: result.weightedScore,
              publishedAt: result.publishedAt
            };
            await recordResultHistory(connection, resultRecord, actor.id, "published_correction", "Draft", reason, null);
            await connection.query(
              `UPDATE subject_results
               SET status = 'Draft', weighted_score = NULL, reviewed_by = NULL,
                   reviewed_at = NULL, published_at = NULL
               WHERE id = ?`,
              [result.id]
            );
          } else if (result && result.status === "Returned") {
            const resultRecord = {
              id: result.id, status: result.status, weightedScore: result.weightedScore,
              publishedAt: result.publishedAt
            };
            await recordResultHistory(connection, resultRecord, actor.id, "returned_result_updated", "Draft", reason, null);
            await connection.query(
              `UPDATE subject_results SET status = 'Draft', weighted_score = NULL WHERE id = ?`,
              [result.id]
            );
          }
        }
        if (changedEnrollmentIds.length) {
          await audit(connection, actor.id, "marks.saved", "assessment", assessmentId, request, {
            enrollmentIds: changedEnrollmentIds,
            updatedBy: actor.id,
            correctionReason: reason || null
          });
        }
        return saved;
      });
    },

    async submitResults(assignmentId, termId, actor, request) {
      return transaction(async (connection) => {
        const assignment = await getAssignment(connection, assignmentId, actor, true);
        const [terms] = await connection.query(
          "SELECT id FROM terms WHERE id = ? AND academic_year_id = ? AND status <> 'Closed' FOR UPDATE",
          [termId, assignment.academicYearId]
        );
        if (!terms[0]) throw new AppError(400, "TERM_ASSIGNMENT_MISMATCH", "Select an open term in the assigned academic year.");
        const [schemes] = await connection.query(
          `SELECT id FROM grading_schemes WHERE academic_year_id = ? AND grade_id = ?
           AND subject_id = ? AND term_id = ? AND status = 'Active' FOR UPDATE`,
          [assignment.academicYearId, assignment.gradeId, assignment.subjectId, termId]
        );
        if (!schemes[0]) throw new AppError(409, "ACTIVE_GRADING_SCHEME_REQUIRED", "An active grading scheme is required before submitting results.");
        const schemeId = Number(schemes[0].id);
        const [categories] = await connection.query(
          `SELECT id, weight_percentage AS weightPercentage
           FROM assessment_categories WHERE grading_scheme_id = ? AND is_active = TRUE
           ORDER BY id FOR UPDATE`,
          [schemeId]
        );
        const totalWeight = categories.reduce((sum, category) => sum + minorUnits(category.weightPercentage, "Category weight"), 0n);
        if (!categories.length || totalWeight !== 10000n) {
          throw new AppError(409, "CATEGORY_WEIGHTS_NOT_100", "Active assessment category weights must total exactly 100%.");
        }
        const [assessments] = await connection.query(
          `SELECT a.id, a.category_id AS categoryId, a.max_score AS maxScore, a.status
           FROM assessments a WHERE a.teacher_assignment_id = ? AND a.term_id = ?
             AND a.status IN ('Draft', 'Returned', 'Submitted')
           ORDER BY a.category_id, a.id FOR UPDATE`,
          [assignmentId, termId]
        );
        const categoryIds = new Set(categories.map((category) => Number(category.id)));
        const applicableAssessments = assessments.filter((assessment) => categoryIds.has(Number(assessment.categoryId)));
        const categoriesWithoutAssessments = categories.filter((category) =>
          !applicableAssessments.some((assessment) => Number(assessment.categoryId) === Number(category.id)));
        if (!applicableAssessments.length || categoriesWithoutAssessments.length) {
          throw new AppError(409, "CATEGORY_ASSESSMENTS_INCOMPLETE", "Every active category must have at least one assessment before results can be submitted.");
        }
        const [enrollments] = await connection.query(
          `SELECT id FROM enrollments
           WHERE section_id = ? AND academic_year_id = ? AND grade_id = ?
             AND status IN ('Active', 'Repeated') ORDER BY id FOR UPDATE`,
          [assignment.sectionId, assignment.academicYearId, assignment.gradeId]
        );
        if (!enrollments.length) throw new AppError(409, "NO_ACTIVE_ENROLLMENTS", "There are no active enrollments to submit results for.");
        const [existingResults] = await connection.query(
          `SELECT id, enrollment_id AS enrollmentId, status,
                  weighted_score AS weightedScore, published_at AS publishedAt
           FROM subject_results
           WHERE teacher_assignment_id = ? AND term_id = ?
             AND enrollment_id IN (${enrollments.map(() => "?").join(",")})
           FOR UPDATE`,
          [assignmentId, termId, ...enrollments.map((enrollment) => enrollment.id)]
        );
        const resultByEnrollment = new Map(existingResults.map((result) =>
          [Number(result.enrollmentId), result]));
        const pendingEnrollments = enrollments.filter((enrollment) => {
          const result = resultByEnrollment.get(Number(enrollment.id));
          return !result || ["Draft", "Returned"].includes(result.status);
        });
        if (!pendingEnrollments.length) {
          throw new AppError(409, "NO_RESULTS_TO_SUBMIT", "There are no draft or returned results waiting for submission.");
        }
        const [marks] = await connection.query(
          `SELECT m.id, m.enrollment_id AS enrollmentId, m.assessment_id AS assessmentId,
                  m.score, m.status
           FROM marks m JOIN assessments a ON a.id = m.assessment_id
           WHERE a.teacher_assignment_id = ? AND a.term_id = ?
             AND m.enrollment_id IN (${pendingEnrollments.map(() => "?").join(",")})
           FOR UPDATE`,
          [assignmentId, termId, ...pendingEnrollments.map((enrollment) => enrollment.id)]
        );
        const marksByKey = new Map(marks.map((mark) =>
          [`${mark.enrollmentId}:${mark.assessmentId}`, mark]));
        const missing = [];
        const calculations = [];
        for (const enrollment of pendingEnrollments) {
          const byCategory = categories.map((category) => ({
            id: Number(category.id),
            weightPercentage: category.weightPercentage,
            assessments: []
          }));
          const categoryById = new Map(byCategory.map((category) => [category.id, category]));
          for (const assessment of applicableAssessments) {
            const mark = marksByKey.get(`${enrollment.id}:${assessment.id}`);
            if (!mark) {
              missing.push({ enrollmentId: Number(enrollment.id), assessmentId: Number(assessment.id) });
              continue;
            }
            if (!["Draft", "Returned", "Submitted", "Approved"].includes(mark.status)) {
              throw new AppError(409, "MARK_STATUS_INVALID", "Marks must be draft, returned, or previously submitted to submit results.");
            }
            categoryById.get(Number(assessment.categoryId)).assessments.push({
              score: mark.score,
              maxScore: assessment.maxScore
            });
          }
          calculations.push({
            enrollmentId: Number(enrollment.id),
            categories: byCategory
          });
        }
        if (missing.length) {
          throw new AppError(409, "RESULTS_INCOMPLETE", "Results cannot be finalized until every active enrollment has a mark for every assessment.", {
            details: { missing }
          });
        }
        const results = [];
        for (const item of calculations) {
          const calculated = calculateWeightedPercentage(item.categories);
          const existing = resultByEnrollment.get(item.enrollmentId);
          let resultId;
          if (existing) {
            await recordResultHistory(connection, existing, actor.id, "resubmitted", "Submitted", null, calculated.percentage);
            await connection.query(
              `UPDATE subject_results SET grading_scheme_id = ?, weighted_score = ?,
                status = 'Submitted', reviewed_by = NULL, reviewed_at = NULL, published_at = NULL
               WHERE id = ?`,
              [schemeId, calculated.percentage, existing.id]
            );
            resultId = Number(existing.id);
          } else {
            const [created] = await connection.query(
              `INSERT INTO subject_results
               (enrollment_id, teacher_assignment_id, term_id, grading_scheme_id,
                weighted_score, status)
               VALUES (?, ?, ?, ?, ?, 'Submitted')`,
              [item.enrollmentId, assignmentId, termId, schemeId, calculated.percentage]
            );
            resultId = Number(created.insertId);
            await connection.query(
              `INSERT INTO subject_result_history
               (subject_result_id, from_status, to_status, new_weighted_score,
                actor_user_id, action)
               VALUES (?, NULL, 'Submitted', ?, ?, 'submitted')`,
              [resultId, calculated.percentage, actor.id]
            );
          }
          results.push({ id: resultId, enrollmentId: item.enrollmentId, weightedScore: calculated.percentage, status: "Submitted" });
          await connection.query(
            `UPDATE marks m JOIN assessments a ON a.id = m.assessment_id
             SET m.status = 'Submitted'
             WHERE m.enrollment_id = ? AND a.teacher_assignment_id = ? AND a.term_id = ?`,
            [item.enrollmentId, assignmentId, termId]
          );
        }
        await audit(connection, actor.id, "results.submitted", "teacher_assignment", assignmentId, request, {
          termId,
          gradingSchemeId: schemeId,
          resultIds: results.map((result) => result.id)
        });
        return results;
      });
    },

    async listResults(actor, filters, pagination) {
      const canReview = actor.roles.includes("Super Admin")
        || actor.permissions.includes("results.review")
        || actor.permissions.includes("results.publish");
      const clauses = [];
      const params = [];
      if (!canReview) {
        clauses.push("u.id = ?");
        params.push(actor.id);
      }
      if (filters.status) {
        clauses.push("sr.status = ?");
        params.push(filters.status);
      }
      for (const [key, column] of Object.entries({
        academicYearId: "e.academic_year_id",
        gradeId: "e.grade_id",
        sectionId: "e.section_id",
        termId: "sr.term_id",
        subjectId: "ta.subject_id"
      })) {
        if (filters[key] !== undefined) {
          clauses.push(`${column} = ?`);
          params.push(filters[key]);
        }
      }
      if (filters.search) {
        clauses.push("(st.legal_name LIKE ? OR st.student_number LIKE ? OR sub.name_en LIKE ?)");
        params.push(...Array(3).fill(`%${filters.search}%`));
      }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const from = `subject_results sr JOIN enrollments e ON e.id = sr.enrollment_id
        JOIN students st ON st.id = e.student_id JOIN academic_years ay ON ay.id = e.academic_year_id
        JOIN grades g ON g.id = e.grade_id JOIN sections s ON s.id = e.section_id
        JOIN teacher_assignments ta ON ta.id = sr.teacher_assignment_id
        JOIN teachers t ON t.id = ta.teacher_id JOIN users u ON u.id = t.user_id
        JOIN subjects sub ON sub.id = ta.subject_id JOIN terms tm ON tm.id = sr.term_id`;
      const [rows] = await database.query(
        `SELECT ${RESULT_SELECT}
         FROM ${from} ${where}
         ORDER BY ay.start_date DESC, g.grade_number, s.section_name, st.legal_name, sub.name_en
         LIMIT ? OFFSET ?`,
        [...params, pagination.limit, pagination.offset]
      );
      const [count] = await database.query(`SELECT COUNT(*) AS total FROM ${from} ${where}`, params);
      return { items: rows, total: Number(count[0].total), ...pagination };
    },

    async transitionResult(id, action, actor, reason, request) {
      return transaction(async (connection) => {
        const result = await findResult(connection, id, true);
        if (!result) throw new AppError(404, "RESULT_NOT_FOUND", "The result was not found.");
        const nextByAction = { approve: "Approved", return: "Returned", publish: "Published" };
        const expectedStatus = { approve: "Submitted", return: "Submitted", publish: "Approved" }[action];
        if (result.status !== expectedStatus) {
          const actionLabel = { approve: "approved", return: "returned", publish: "published" }[action];
          throw new AppError(409, "RESULT_STATUS_CONFLICT", `A result must be ${expectedStatus.toLowerCase()} before it can be ${actionLabel}.`);
        }
        if (action === "return" && !reason) {
          throw new AppError(400, "REVIEW_REASON_REQUIRED", "Provide a reason when returning a result.");
        }
        const nextStatus = nextByAction[action];
        await recordResultHistory(connection, result, actor.id, action, nextStatus, reason, result.weightedScore);
        if (action === "approve") {
          await connection.query(
            `UPDATE subject_results SET status = 'Approved', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [actor.id, id]
          );
          await connection.query(
            `UPDATE marks m JOIN assessments a ON a.id = m.assessment_id
             JOIN subject_results sr ON sr.enrollment_id = m.enrollment_id
             SET m.status = 'Approved'
             WHERE sr.id = ? AND a.teacher_assignment_id = sr.teacher_assignment_id
               AND a.term_id = sr.term_id`,
            [id]
          );
        } else if (action === "return") {
          await connection.query(
            `UPDATE subject_results SET status = 'Returned', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [actor.id, id]
          );
          await connection.query(
            `UPDATE marks m JOIN assessments a ON a.id = m.assessment_id
             SET m.status = 'Returned'
             WHERE m.enrollment_id = ? AND a.teacher_assignment_id = ? AND a.term_id = ?`,
            [result.enrollmentId, result.teacherAssignmentId, result.termId]
          );
        } else {
          if (!result.reviewedBy || !result.reviewedAt || !result.weightedScore || !result.gradingSchemeId) {
            throw new AppError(409, "RESULT_NOT_APPROVED", "Only a calculated, reviewed result can be published.");
          }
          await connection.query(
            "UPDATE subject_results SET status = 'Published', published_at = CURRENT_TIMESTAMP WHERE id = ?",
            [id]
          );
        }
        const auditAction = { approve: "result.approved", return: "result.returned", publish: "result.published" }[action];
        await audit(connection, actor.id, auditAction, "subject_result", id, request, {
          reason: reason || null,
          priorStatus: result.status,
          nextStatus
        });
        return findResult(connection, id);
      });
    },

    async resultHistory(id) {
      const [result] = await database.query(
        `SELECT id, enrollment_id AS enrollmentId, teacher_assignment_id AS teacherAssignmentId,
                term_id AS termId
         FROM subject_results WHERE id = ?`,
        [id]
      );
      if (!result[0]) throw new AppError(404, "RESULT_NOT_FOUND", "The result was not found.");
      const [transitions] = await database.query(
        `SELECT h.id, h.from_status AS fromStatus, h.to_status AS toStatus,
                h.old_weighted_score AS oldWeightedScore, h.new_weighted_score AS newWeightedScore,
                h.action, h.reason, h.previous_published_at AS previousPublishedAt,
                h.created_at AS createdAt, u.full_name AS actorName
         FROM subject_result_history h JOIN users u ON u.id = h.actor_user_id
         WHERE h.subject_result_id = ? ORDER BY h.created_at, h.id`,
        [id]
      );
      const [markChanges] = await database.query(
        `SELECT h.id, h.assessment_id AS assessmentId, a.title AS assessmentTitle,
                h.old_score AS oldScore, h.new_score AS newScore,
                h.old_status AS oldStatus, h.new_status AS newStatus,
                h.change_reason AS reason, h.result_was_published AS resultWasPublished,
                h.previous_published_at AS previousPublishedAt,
                h.changed_at AS changedAt, u.full_name AS actorName
         FROM mark_change_history h JOIN assessments a ON a.id = h.assessment_id
         JOIN users u ON u.id = h.changed_by
         WHERE h.enrollment_id = ? AND a.teacher_assignment_id = ? AND a.term_id = ?
         ORDER BY h.changed_at, h.id`,
        [result[0].enrollmentId, result[0].teacherAssignmentId, result[0].termId]
      );
      return { resultId: Number(id), transitions, markChanges };
    },

    async listStudentPublishedResults(userId, filters, pagination) {
      const clauses = ["st.user_id = ?", "sr.status = 'Published'"];
      const params = [userId];
      for (const [key, column] of Object.entries({
        academicYearId: "e.academic_year_id",
        termId: "sr.term_id"
      })) {
        if (filters[key] !== undefined) {
          clauses.push(`${column} = ?`);
          params.push(filters[key]);
        }
      }
      const where = `WHERE ${clauses.join(" AND ")}`;
      const from = `subject_results sr JOIN enrollments e ON e.id = sr.enrollment_id
        JOIN students st ON st.id = e.student_id JOIN academic_years ay ON ay.id = e.academic_year_id
        JOIN grades g ON g.id = e.grade_id JOIN sections s ON s.id = e.section_id
        JOIN teacher_assignments ta ON ta.id = sr.teacher_assignment_id
        JOIN teachers t ON t.id = ta.teacher_id JOIN users u ON u.id = t.user_id
        JOIN subjects sub ON sub.id = ta.subject_id JOIN terms tm ON tm.id = sr.term_id`;
      const [rows] = await database.query(
        `SELECT ${RESULT_SELECT}
         FROM ${from} ${where}
         ORDER BY ay.start_date DESC, tm.start_date, sub.name_en
         LIMIT ? OFFSET ?`,
        [...params, pagination.limit, pagination.offset]
      );
      const [count] = await database.query(`SELECT COUNT(*) AS total FROM ${from} ${where}`, params);
      if (!Number(count[0].total)) {
        const [student] = await database.query("SELECT id FROM students WHERE user_id = ?", [userId]);
        if (!student[0]) throw new AppError(404, "STUDENT_PROFILE_NOT_FOUND", "No student profile is linked to this account.");
      }
      return { items: rows, total: Number(count[0].total), ...pagination };
    }
  };
}

module.exports = createAssessmentRepository;
