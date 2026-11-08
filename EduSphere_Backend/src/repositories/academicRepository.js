const AppError = require("../errors/AppError");

const NOT_FOUND_CODES = {
  academicYears: "ACADEMIC_YEAR_NOT_FOUND",
  terms: "TERM_NOT_FOUND",
  sections: "SECTION_NOT_FOUND",
  subjects: "SUBJECT_NOT_FOUND",
  teachers: "TEACHER_NOT_FOUND",
  teacherAssignments: "TEACHER_ASSIGNMENT_NOT_FOUND",
  attendanceAssignments: "ATTENDANCE_ASSIGNMENT_NOT_FOUND"
};
const BOOLEAN_FIELDS = {
  subjects: ["isActive"],
  teachers: ["accountActive"],
  attendanceAssignments: ["active"]
};

function normalize(entity, row) {
  if (!row) return null;
  for (const field of BOOLEAN_FIELDS[entity] || []) {
    row[field] = Boolean(row[field]);
  }
  return row;
}

const LISTS = {
  academicYears: {
    from: "academic_years",
    select: "id, name, DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate, status, created_at AS createdAt",
    search: ["name"],
    filters: { status: "status" },
    order: "start_date DESC, id DESC"
  },
  terms: {
    from: "terms t JOIN academic_years ay ON ay.id = t.academic_year_id",
    select: "t.id, t.academic_year_id AS academicYearId, ay.name AS academicYearName, t.name, DATE_FORMAT(t.start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(t.end_date, '%Y-%m-%d') AS endDate, t.status",
    search: ["t.name", "ay.name"],
    filters: { academicYearId: "t.academic_year_id", status: "t.status" },
    order: "t.start_date DESC, t.id DESC"
  },
  grades: {
    from: "grades",
    select: "id, grade_number AS gradeNumber, name",
    search: ["name"],
    filters: {},
    order: "grade_number ASC"
  },
  sections: {
    from: `sections s
      JOIN grades g ON g.id = s.grade_id
      JOIN academic_years ay ON ay.id = s.academic_year_id`,
    select: `s.id, s.academic_year_id AS academicYearId, ay.name AS academicYearName,
      s.grade_id AS gradeId, g.grade_number AS gradeNumber, s.section_name AS sectionName,
      s.capacity, s.status,
      (SELECT COUNT(*) FROM enrollments e
       WHERE e.section_id = s.id AND e.academic_year_id = s.academic_year_id
         AND e.status IN ('Active', 'Repeated')) AS enrolledCount`,
    search: ["s.section_name", "ay.name"],
    filters: { academicYearId: "s.academic_year_id", gradeId: "s.grade_id", status: "s.status", teacherUserId: "teacherUserId" },
    order: "g.grade_number ASC, s.section_name ASC"
  },
  subjects: {
    from: "subjects",
    select: "id, subject_code AS subjectCode, name_en AS nameEn, name_am AS nameAm, is_active AS isActive",
    search: ["subject_code", "name_en", "name_am"],
    filters: { isActive: "is_active", teacherUserId: "teacherUserId" },
    order: "name_en ASC"
  },
  teachers: {
    from: "teachers t JOIN users u ON u.id = t.user_id",
    select: `t.id, t.user_id AS userId, t.employee_number AS employeeNumber,
      t.employment_status AS employmentStatus, u.full_name AS fullName, u.email, u.phone,
      u.is_active AS accountActive`,
    search: ["t.employee_number", "u.full_name", "u.email"],
    filters: { employmentStatus: "t.employment_status" },
    order: "u.full_name ASC"
  },
  teacherAssignments: {
    from: `teacher_assignments ta
      JOIN teachers t ON t.id = ta.teacher_id
      JOIN users u ON u.id = t.user_id
      JOIN subjects sub ON sub.id = ta.subject_id
      JOIN sections s ON s.id = ta.section_id
      JOIN grades g ON g.id = s.grade_id
      JOIN academic_years ay ON ay.id = ta.academic_year_id`,
    select: `ta.id, ta.teacher_id AS teacherId, u.full_name AS teacherName,
      ta.subject_id AS subjectId, sub.subject_code AS subjectCode, sub.name_en AS subjectName,
      ta.section_id AS sectionId, s.section_name AS sectionName, g.grade_number AS gradeNumber,
      ta.academic_year_id AS academicYearId, ay.name AS academicYearName, ta.status`,
    search: ["u.full_name", "sub.name_en", "s.section_name", "ay.name"],
    filters: { teacherId: "ta.teacher_id", teacherUserId: "u.id", subjectId: "ta.subject_id", sectionId: "ta.section_id", academicYearId: "ta.academic_year_id", status: "ta.status" },
    order: "ay.start_date DESC, g.grade_number ASC, s.section_name ASC"
  },
  attendanceAssignments: {
    from: `attendance_controller_assignments aca
      JOIN teachers t ON t.id = aca.teacher_id
      JOIN users u ON u.id = t.user_id
      JOIN sections s ON s.id = aca.section_id
      JOIN grades g ON g.id = s.grade_id
      JOIN academic_years ay ON ay.id = aca.academic_year_id`,
    select: `aca.id, aca.teacher_id AS teacherId, u.full_name AS teacherName,
      aca.section_id AS sectionId, s.section_name AS sectionName, g.grade_number AS gradeNumber,
      aca.academic_year_id AS academicYearId, ay.name AS academicYearName,
      aca.active, aca.assigned_at AS assignedAt`,
    search: ["u.full_name", "s.section_name", "ay.name"],
    filters: { teacherId: "aca.teacher_id", teacherUserId: "u.id", sectionId: "aca.section_id", academicYearId: "aca.academic_year_id", active: "aca.active" },
    order: "ay.start_date DESC, g.grade_number ASC, s.section_name ASC"
  }
};

function createAcademicRepository(database) {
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

  async function audit(connection, actorId, action, entityType, entityId, request) {
    await connection.query(
      `INSERT INTO audit_logs
       (actor_user_id, action, entity_type, entity_id, request_id, summary, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [actorId, action, entityType, entityId, request.requestId, JSON.stringify(request.summary || {}), request.ipAddress]
    );
  }

  async function list(entity, { search, filters, limit, offset }) {
    const definition = LISTS[entity];
    const clauses = [];
    const params = [];
    if (search) {
      clauses.push(`(${definition.search.map((column) => `${column} LIKE ?`).join(" OR ")})`);
      for (let i = 0; i < definition.search.length; i += 1) params.push(`%${search}%`);
    }
    for (const [key, column] of Object.entries(definition.filters)) {
      if (filters[key] !== undefined && filters[key] !== "") {
        if (key === "teacherUserId" && entity === "sections") {
          clauses.push(`(
            EXISTS (
              SELECT 1 FROM teacher_assignments ta
              JOIN teachers t ON t.id = ta.teacher_id
              WHERE ta.section_id = s.id AND ta.academic_year_id = s.academic_year_id
                AND ta.status = 'Active' AND t.user_id = ?
            ) OR EXISTS (
              SELECT 1 FROM attendance_controller_assignments aca
              JOIN teachers t ON t.id = aca.teacher_id
              WHERE aca.section_id = s.id AND aca.academic_year_id = s.academic_year_id
                AND aca.active = TRUE AND t.user_id = ?
            )
          )`);
          params.push(filters[key], filters[key]);
        } else if (key === "teacherUserId" && entity === "subjects") {
          clauses.push(`EXISTS (
            SELECT 1 FROM teacher_assignments ta
            JOIN teachers t ON t.id = ta.teacher_id
            WHERE ta.subject_id = subjects.id AND ta.status = 'Active' AND t.user_id = ?
          )`);
          params.push(filters[key]);
        } else {
          clauses.push(`${column} = ?`);
          params.push(filters[key]);
        }
      }
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const [rows] = await database.query(
      `SELECT ${definition.select} FROM ${definition.from} ${where}
       ORDER BY ${definition.order} LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const [count] = await database.query(
      `SELECT COUNT(*) AS total FROM ${definition.from} ${where}`,
      params
    );
    return { items: rows.map((row) => normalize(entity, row)), total: Number(count[0].total), limit, offset };
  }

  async function find(entity, id, executor = database) {
    const definition = LISTS[entity];
    const [rows] = await executor.query(
      `SELECT ${definition.select} FROM ${definition.from} WHERE ${
        entity === "academicYears" ? "id" :
          entity === "terms" ? "t.id" :
            entity === "sections" ? "s.id" :
              entity === "subjects" ? "id" :
                entity === "teachers" ? "t.id" :
                  entity === "teacherAssignments" ? "ta.id" : "aca.id"
      } = ?`,
      [id]
    );
    return normalize(entity, rows[0]);
  }

  async function create(entity, table, columns, values, actorId, request) {
    return transaction(async (connection) => {
      const [result] = await connection.query(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        values
      );
      await audit(connection, actorId, `${entity}.created`, entity, result.insertId, request);
      return find(entity, result.insertId, connection);
    });
  }

  async function update(entity, table, id, updates, actorId, request, extra) {
    return transaction(async (connection) => {
      const existing = await find(entity, id, connection);
      if (!existing) throw new AppError(404, NOT_FOUND_CODES[entity], `The requested ${entity} was not found.`);
      if (extra) await extra(connection, existing, updates);
      const entries = Object.entries(updates);
      if (entries.length) {
        await connection.query(
          `UPDATE ${table} SET ${entries.map(([column]) => `${column} = ?`).join(", ")} WHERE id = ?`,
          [...entries.map(([, value]) => value), id]
        );
      }
      await audit(connection, actorId, `${entity}.updated`, entity, id, { ...request, summary: { fields: entries.map(([column]) => column) } });
      return find(entity, id, connection);
    });
  }

  return {
    list,
    async listTeacherAccounts({ search, limit, offset }) {
      const params = [];
      let where = `WHERE u.is_active = TRUE AND r.name = 'Teacher'
        AND NOT EXISTS (SELECT 1 FROM teachers t WHERE t.user_id = u.id)`;
      if (search) {
        where += " AND (u.full_name LIKE ? OR u.email LIKE ?)";
        params.push(`%${search}%`, `%${search}%`);
      }
      const [rows] = await database.query(
        `SELECT u.id, u.full_name AS fullName, u.email, u.phone
         FROM users u JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         ${where} ORDER BY u.full_name ASC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      const [count] = await database.query(
        `SELECT COUNT(DISTINCT u.id) AS total
         FROM users u JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         ${where}`,
        params
      );
      return { items: rows, total: Number(count[0].total), limit, offset };
    },
    findAcademicYear: (id) => find("academicYears", id),
    findSection: (id) => find("sections", id),
    findTeacher: (id) => find("teachers", id),
    async createAcademicYear(input, actorId, request) {
      return create("academicYears", "academic_years", ["name", "start_date", "end_date", "status"], [input.name, input.startDate, input.endDate, input.status], actorId, request);
    },
    async updateAcademicYear(id, updates, actorId, request) {
      return update("academicYears", "academic_years", id, {
        ...(updates.name !== undefined ? { name: updates.name } : {}),
        ...(updates.startDate !== undefined ? { start_date: updates.startDate } : {}),
        ...(updates.endDate !== undefined ? { end_date: updates.endDate } : {}),
        ...(updates.status !== undefined ? { status: updates.status } : {})
      }, actorId, request);
    },
    async findTerm(id) { return find("terms", id); },
    async createTerm(input, actorId, request) {
      return create("terms", "terms", ["academic_year_id", "name", "start_date", "end_date", "status"], [input.academicYearId, input.name, input.startDate, input.endDate, input.status], actorId, request);
    },
    async updateTerm(id, updates, actorId, request) {
      return update("terms", "terms", id, {
        ...(updates.academicYearId !== undefined ? { academic_year_id: updates.academicYearId } : {}),
        ...(updates.name !== undefined ? { name: updates.name } : {}),
        ...(updates.startDate !== undefined ? { start_date: updates.startDate } : {}),
        ...(updates.endDate !== undefined ? { end_date: updates.endDate } : {}),
        ...(updates.status !== undefined ? { status: updates.status } : {})
      }, actorId, request, async (connection, existing, values) => {
        const yearId = values.academic_year_id ?? existing.academicYearId;
        const startDate = values.start_date ?? existing.startDate;
        const endDate = values.end_date ?? existing.endDate;
        const [years] = await connection.query(
          "SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate, DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate, status FROM academic_years WHERE id = ? FOR UPDATE",
          [yearId]
        );
        if (years[0]?.status === "Closed") {
          throw new AppError(409, "ACADEMIC_YEAR_CLOSED", "Terms cannot be added or changed in a closed academic year.");
        }
        if (!years[0] || startDate < years[0].startDate || endDate > years[0].endDate) {
          throw new AppError(400, "TERM_OUTSIDE_ACADEMIC_YEAR", "Term dates must fall within the selected academic year.");
        }
      });
    },
    async createSection(input, actorId, request) {
      return transaction(async (connection) => {
        const [years] = await connection.query(
          "SELECT status FROM academic_years WHERE id = ? FOR UPDATE",
          [input.academicYearId]
        );
        if (!years[0]) throw new AppError(400, "ACADEMIC_YEAR_NOT_FOUND", "The selected academic year does not exist.");
        if (years[0].status === "Closed") throw new AppError(409, "ACADEMIC_YEAR_CLOSED", "Sections cannot be added to a closed academic year.");
        const [result] = await connection.query(
          `INSERT INTO sections (academic_year_id, grade_id, section_name, capacity, status)
           VALUES (?, ?, ?, ?, ?)`,
          [input.academicYearId, input.gradeId, input.sectionName, input.capacity, input.status]
        );
        await audit(connection, actorId, "section.created", "section", result.insertId, request);
        return find("sections", result.insertId, connection);
      });
    },
    async updateSection(id, updates, actorId, request) {
      return update("sections", "sections", id, {
        ...(updates.academicYearId !== undefined ? { academic_year_id: updates.academicYearId } : {}),
        ...(updates.gradeId !== undefined ? { grade_id: updates.gradeId } : {}),
        ...(updates.sectionName !== undefined ? { section_name: updates.sectionName } : {}),
        ...(updates.capacity !== undefined ? { capacity: updates.capacity } : {}),
        ...(updates.status !== undefined ? { status: updates.status } : {})
      }, actorId, request, async (connection, existing, values) => {
        const [sections] = await connection.query("SELECT id FROM sections WHERE id = ? FOR UPDATE", [id]);
        if (values.academic_year_id !== undefined) {
          const [years] = await connection.query("SELECT status FROM academic_years WHERE id = ? FOR UPDATE", [values.academic_year_id]);
          if (!years[0]) throw new AppError(400, "ACADEMIC_YEAR_NOT_FOUND", "The selected academic year does not exist.");
          if (years[0].status === "Closed") throw new AppError(409, "ACADEMIC_YEAR_CLOSED", "Sections cannot be moved into a closed academic year.");
        }
        const [enrollments] = await connection.query(
          `SELECT COUNT(*) AS total FROM enrollments
           WHERE section_id = ? AND academic_year_id = ? AND status IN ('Active', 'Repeated')`,
          [id, existing.academicYearId]
        );
        if (values.capacity !== undefined && values.capacity < Number(enrollments[0].total)) {
          throw new AppError(409, "CAPACITY_BELOW_ENROLLMENT", "Section capacity cannot be lower than its current active enrollment.");
        }
        if ((values.academic_year_id !== undefined || values.grade_id !== undefined) && Number(enrollments[0].total) > 0) {
          throw new AppError(409, "SECTION_HAS_ENROLLMENTS", "A section with active enrollment cannot change its academic year or grade.");
        }
        if (values.academic_year_id !== undefined || values.grade_id !== undefined) {
          const [assignments] = await connection.query(
            `SELECT
              (SELECT COUNT(*) FROM teacher_assignments WHERE section_id = ? AND academic_year_id = ?) +
              (SELECT COUNT(*) FROM attendance_controller_assignments WHERE section_id = ? AND academic_year_id = ?) AS total`,
            [id, existing.academicYearId, id, existing.academicYearId]
          );
          if (Number(assignments[0].total) > 0) {
            throw new AppError(409, "SECTION_HAS_ASSIGNMENTS", "A section with teacher or attendance assignments cannot change its academic year or grade.");
          }
        }
        if (!sections[0]) throw new AppError(404, "SECTION_NOT_FOUND", "The requested section was not found.");
      });
    },
    async createSubject(input, actorId, request) {
      return create("subjects", "subjects", ["subject_code", "name_en", "name_am", "is_active"], [input.subjectCode, input.nameEn, input.nameAm, input.isActive], actorId, request);
    },
    async updateSubject(id, updates, actorId, request) {
      return update("subjects", "subjects", id, {
        ...(updates.subjectCode !== undefined ? { subject_code: updates.subjectCode } : {}),
        ...(updates.nameEn !== undefined ? { name_en: updates.nameEn } : {}),
        ...(updates.nameAm !== undefined ? { name_am: updates.nameAm } : {}),
        ...(updates.isActive !== undefined ? { is_active: updates.isActive } : {})
      }, actorId, request);
    },
    async createTeacher(input, actorId, request) {
      return transaction(async (connection) => {
        const [users] = await connection.query(
          `SELECT u.id FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id
           WHERE u.id = ? AND u.is_active = TRUE AND r.name = 'Teacher'
           FOR UPDATE`,
          [input.userId]
        );
        if (!users[0]) throw new AppError(400, "TEACHER_ACCOUNT_REQUIRED", "Select an active user account with the Teacher role.");
        const [result] = await connection.query(
          "INSERT INTO teachers (user_id, employee_number, employment_status) VALUES (?, ?, ?)",
          [input.userId, input.employeeNumber, input.employmentStatus]
        );
        await audit(connection, actorId, "teacher.created", "teacher", result.insertId, request);
        return find("teachers", result.insertId, connection);
      });
    },
    async updateTeacher(id, updates, actorId, request) {
      return update("teachers", "teachers", id, {
        ...(updates.employeeNumber !== undefined ? { employee_number: updates.employeeNumber } : {}),
        ...(updates.employmentStatus !== undefined ? { employment_status: updates.employmentStatus } : {})
      }, actorId, request);
    },
    async createTeacherAssignment(input, actorId, request) {
      return transaction(async (connection) => {
        await validateAssignmentScope(connection, input);
        const [result] = await connection.query(
          `INSERT INTO teacher_assignments
           (teacher_id, subject_id, section_id, academic_year_id, status)
           VALUES (?, ?, ?, ?, ?)`,
          [input.teacherId, input.subjectId, input.sectionId, input.academicYearId, input.status]
        );
        await audit(connection, actorId, "teacher_assignment.created", "teacher_assignment", result.insertId, request);
        return find("teacherAssignments", result.insertId, connection);
      });
    },
    async updateTeacherAssignment(id, status, actorId, request) {
      return update("teacherAssignments", "teacher_assignments", id, { status }, actorId, request, async (connection, existing) => {
        if (status !== "Active") return;
        const [teachers] = await connection.query(
          `SELECT t.id FROM teachers t JOIN users u ON u.id = t.user_id
           WHERE t.id = ? AND t.employment_status = 'Active' AND u.is_active = TRUE FOR UPDATE`,
          [existing.teacherId]
        );
        if (!teachers[0]) throw new AppError(409, "TEACHER_NOT_ACTIVE", "An inactive teacher profile cannot be assigned.");
        const [sections] = await connection.query(
          `SELECT s.id FROM sections s
           JOIN academic_years ay ON ay.id = s.academic_year_id
           WHERE s.id = ? AND s.status <> 'Closed' AND ay.status <> 'Closed'
           FOR UPDATE`,
          [existing.sectionId]
        );
        if (!sections[0]) throw new AppError(409, "ACADEMIC_SCOPE_CLOSED", "Assignments cannot be activated for a closed section or academic year.");
      });
    },
    async createAttendanceAssignment(input, actorId, request) {
      return transaction(async (connection) => {
        const [section] = await connection.query(
          `SELECT s.id FROM sections s
           JOIN academic_years ay ON ay.id = s.academic_year_id
           WHERE s.id = ? AND s.academic_year_id = ?
             AND s.status <> 'Closed' AND ay.status <> 'Closed'
           FOR UPDATE`,
          [input.sectionId, input.academicYearId]
        );
        const [teacher] = await connection.query(
          `SELECT t.id FROM teachers t JOIN users u ON u.id = t.user_id
           WHERE t.id = ? AND t.employment_status = 'Active' AND u.is_active = TRUE FOR UPDATE`,
          [input.teacherId]
        );
        if (!section[0]) throw new AppError(400, "SECTION_YEAR_MISMATCH", "The section does not belong to the selected academic year or is closed.");
        if (!teacher[0]) throw new AppError(400, "TEACHER_NOT_ACTIVE", "Select an active teacher profile.");
        const [active] = await connection.query(
          `SELECT id, teacher_id AS teacherId FROM attendance_controller_assignments
           WHERE section_id = ? AND academic_year_id = ? AND active = TRUE FOR UPDATE`,
          [input.sectionId, input.academicYearId]
        );
        if (active[0]) {
          if (Number(active[0].teacherId) !== input.teacherId) {
            throw new AppError(409, "ATTENDANCE_CONTROLLER_ALREADY_ASSIGNED", "This section already has an active attendance controller for the academic year.");
          }
          return find("attendanceAssignments", active[0].id, connection);
        }
        const [existing] = await connection.query(
          `SELECT id FROM attendance_controller_assignments
           WHERE teacher_id = ? AND section_id = ? AND academic_year_id = ? FOR UPDATE`,
          [input.teacherId, input.sectionId, input.academicYearId]
        );
        let id;
        if (existing[0]) {
          id = existing[0].id;
          await connection.query(
            "UPDATE attendance_controller_assignments SET active = TRUE, assigned_by = ?, assigned_at = CURRENT_TIMESTAMP WHERE id = ?",
            [actorId, id]
          );
        } else {
          const [result] = await connection.query(
            `INSERT INTO attendance_controller_assignments
             (teacher_id, section_id, academic_year_id, active, assigned_by)
             VALUES (?, ?, ?, TRUE, ?)`,
            [input.teacherId, input.sectionId, input.academicYearId, actorId]
          );
          id = result.insertId;
        }
        await audit(connection, actorId, "attendance_controller.assigned", "attendance_controller_assignment", id, request);
        return find("attendanceAssignments", id, connection);
      });
    },
    async updateAttendanceAssignment(id, updates, actorId, request) {
      return transaction(async (connection) => {
        const existing = await find("attendanceAssignments", id, connection);
        if (!existing) throw new AppError(404, "ATTENDANCE_ASSIGNMENT_NOT_FOUND", "The requested attendance assignment was not found.");
        if (updates.active === false) {
          await connection.query("UPDATE attendance_controller_assignments SET active = FALSE WHERE id = ?", [id]);
          await audit(connection, actorId, "attendance_controller.deactivated", "attendance_controller_assignment", id, request);
          return find("attendanceAssignments", id, connection);
        }
        if (updates.teacherId !== undefined || updates.active === true) {
          const teacherId = updates.teacherId ?? Number(existing.teacherId);
          const [section] = await connection.query(
            `SELECT s.id FROM sections s
             JOIN academic_years ay ON ay.id = s.academic_year_id
             WHERE s.id = ? AND s.academic_year_id = ?
               AND s.status <> 'Closed' AND ay.status <> 'Closed'
             FOR UPDATE`,
            [existing.sectionId, existing.academicYearId]
          );
          if (!section[0]) throw new AppError(409, "ACADEMIC_SCOPE_CLOSED", "Attendance assignments cannot be activated for a closed section or academic year.");
          const [teacher] = await connection.query(
            `SELECT t.id FROM teachers t JOIN users u ON u.id = t.user_id
             WHERE t.id = ? AND t.employment_status = 'Active' AND u.is_active = TRUE FOR UPDATE`,
            [teacherId]
          );
          if (!teacher[0]) throw new AppError(400, "TEACHER_NOT_ACTIVE", "Select an active teacher profile.");
          const [active] = await connection.query(
            `SELECT id, teacher_id AS teacherId FROM attendance_controller_assignments
             WHERE section_id = ? AND academic_year_id = ? AND active = TRUE AND id <> ? FOR UPDATE`,
            [existing.sectionId, existing.academicYearId, id]
          );
          if (active[0]) {
            throw new AppError(409, "ATTENDANCE_CONTROLLER_ALREADY_ASSIGNED", "This section already has an active attendance controller for the academic year.");
          }
          const [target] = await connection.query(
            `SELECT id FROM attendance_controller_assignments
             WHERE teacher_id = ? AND section_id = ? AND academic_year_id = ? FOR UPDATE`,
            [teacherId, existing.sectionId, existing.academicYearId]
          );
          let assignedId = id;
          if (Number(existing.teacherId) === teacherId) {
            await connection.query(
              "UPDATE attendance_controller_assignments SET active = TRUE, assigned_by = ?, assigned_at = CURRENT_TIMESTAMP WHERE id = ?",
              [actorId, id]
            );
          } else {
            await connection.query("UPDATE attendance_controller_assignments SET active = FALSE WHERE id = ?", [id]);
            if (target[0]) {
              assignedId = target[0].id;
              await connection.query(
                "UPDATE attendance_controller_assignments SET active = TRUE, assigned_by = ?, assigned_at = CURRENT_TIMESTAMP WHERE id = ?",
                [actorId, assignedId]
              );
            } else {
              const [result] = await connection.query(
                `INSERT INTO attendance_controller_assignments
                 (teacher_id, section_id, academic_year_id, active, assigned_by)
                 VALUES (?, ?, ?, TRUE, ?)`,
                [teacherId, existing.sectionId, existing.academicYearId, actorId]
              );
              assignedId = result.insertId;
            }
          }
          await audit(connection, actorId, "attendance_controller.reassigned", "attendance_controller_assignment", assignedId, request);
          return find("attendanceAssignments", assignedId, connection);
        }
        throw new AppError(400, "EMPTY_UPDATE", "Provide a replacement teacher ID or deactivate the assignment.");
      });
    }
  };
}

async function validateAssignmentScope(connection, input) {
  const [sections] = await connection.query(
    `SELECT s.id FROM sections s
     JOIN academic_years ay ON ay.id = s.academic_year_id
     WHERE s.id = ? AND s.academic_year_id = ?
       AND s.status <> 'Closed' AND ay.status <> 'Closed'
     FOR UPDATE`,
    [input.sectionId, input.academicYearId]
  );
  const [teachers] = await connection.query(
    `SELECT t.id FROM teachers t JOIN users u ON u.id = t.user_id
     WHERE t.id = ? AND t.employment_status = 'Active' AND u.is_active = TRUE FOR UPDATE`,
    [input.teacherId]
  );
  const [subjects] = await connection.query("SELECT id FROM subjects WHERE id = ? AND is_active = TRUE FOR UPDATE", [input.subjectId]);
  if (!sections[0]) throw new AppError(400, "SECTION_YEAR_MISMATCH", "The section does not belong to the selected academic year or is closed.");
  if (!teachers[0]) throw new AppError(400, "TEACHER_NOT_ACTIVE", "Select an active teacher profile.");
  if (!subjects[0]) throw new AppError(400, "SUBJECT_NOT_ACTIVE", "Select an active subject.");
}

module.exports = createAcademicRepository;
