const AppError = require("../errors/AppError");

const ENTRY_SELECT = `te.id, te.teacher_assignment_id AS teacherAssignmentId,
  ta.teacher_id AS teacherId, t.user_id AS teacherUserId, u.full_name AS teacherName,
  ta.subject_id AS subjectId, sub.subject_code AS subjectCode, sub.name_en AS subjectName,
  sub.name_am AS subjectNameAm, ta.section_id AS sectionId, s.section_name AS sectionName,
  g.grade_number AS gradeNumber, ta.academic_year_id AS academicYearId, ay.name AS academicYearName,
  te.day_of_week AS dayOfWeek, te.period_number AS periodNumber,
  DATE_FORMAT(te.start_time, '%H:%i') AS startTime, DATE_FORMAT(te.end_time, '%H:%i') AS endTime,
  te.room`;

function createTimetableRepository(database) {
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

  async function audit(connection, actorId, action, id, request) {
    await connection.query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, request_id, summary, ip_address)
       VALUES (?, ?, 'timetable_entry', ?, ?, '{}', ?)`,
      [actorId, action, id, request.requestId || null, request.ipAddress || null]
    );
  }

  async function getAssignment(connection, assignmentId) {
    const [rows] = await connection.query(
      `SELECT ta.id, ta.teacher_id AS teacherId, t.user_id AS teacherUserId,
              ta.subject_id AS subjectId, ta.section_id AS sectionId,
              ta.academic_year_id AS academicYearId, ta.status AS assignmentStatus,
              s.status AS sectionStatus, ay.status AS yearStatus
       FROM teacher_assignments ta
       JOIN teachers t ON t.id = ta.teacher_id
       JOIN sections s ON s.id = ta.section_id AND s.academic_year_id = ta.academic_year_id
       JOIN academic_years ay ON ay.id = ta.academic_year_id
       WHERE ta.id = ? FOR UPDATE`,
      [assignmentId]
    );
    return rows[0] || null;
  }

  async function findEntry(connection, id) {
    const [rows] = await connection.query(
      `SELECT ${ENTRY_SELECT} FROM timetable_entries te
       JOIN teacher_assignments ta ON ta.id = te.teacher_assignment_id
       JOIN teachers t ON t.id = ta.teacher_id JOIN users u ON u.id = t.user_id
       JOIN subjects sub ON sub.id = ta.subject_id
       JOIN sections s ON s.id = ta.section_id
       JOIN grades g ON g.id = s.grade_id
       JOIN academic_years ay ON ay.id = ta.academic_year_id
       WHERE te.id = ?`,
      [id]
    );
    return rows[0] || null;
  }

  async function detectConflict(connection, entry, excludeId = null) {
    const exclude = excludeId ? "AND te.id <> ?" : "";
    const [sectionConflicts] = await connection.query(
      `SELECT te.id FROM timetable_entries te
       JOIN teacher_assignments ta ON ta.id = te.teacher_assignment_id
       WHERE ta.academic_year_id = ? AND ta.section_id = ? AND te.day_of_week = ?
         AND te.start_time < ? AND te.end_time > ? ${exclude}
       LIMIT 1`,
      [entry.academicYearId, entry.sectionId, entry.dayOfWeek, entry.endTime, entry.startTime, ...(excludeId ? [excludeId] : [])]
    );
    if (sectionConflicts[0]) return "SECTION_TIME_CONFLICT";
    const [teacherConflicts] = await connection.query(
      `SELECT te.id FROM timetable_entries te
       JOIN teacher_assignments ta ON ta.id = te.teacher_assignment_id
       WHERE ta.academic_year_id = ? AND ta.teacher_id = ? AND te.day_of_week = ?
         AND te.start_time < ? AND te.end_time > ? ${exclude}
       LIMIT 1`,
      [entry.academicYearId, entry.teacherId, entry.dayOfWeek, entry.endTime, entry.startTime, ...(excludeId ? [excludeId] : [])]
    );
    if (teacherConflicts[0]) return "TEACHER_TIME_CONFLICT";
    return null;
  }

  return {
    async listEntries(actor, filters) {
      const clauses = [];
      const params = [];
      if (filters.academicYearId) { clauses.push("ta.academic_year_id = ?"); params.push(filters.academicYearId); }
      if (filters.sectionId) { clauses.push("ta.section_id = ?"); params.push(filters.sectionId); }
      if (filters.dayOfWeek) { clauses.push("te.day_of_week = ?"); params.push(filters.dayOfWeek); }
      const canManageAll = actor.roles.includes("Super Admin") || actor.permissions.includes("timetable.manage") || actor.permissions.includes("academics.manage");
      if (!canManageAll) {
        clauses.push("t.user_id = ?");
        params.push(actor.id);
      }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const [rows] = await database.query(
        `SELECT ${ENTRY_SELECT} FROM timetable_entries te
         JOIN teacher_assignments ta ON ta.id = te.teacher_assignment_id
         JOIN teachers t ON t.id = ta.teacher_id JOIN users u ON u.id = t.user_id
         JOIN subjects sub ON sub.id = ta.subject_id JOIN sections s ON s.id = ta.section_id
         JOIN grades g ON g.id = s.grade_id JOIN academic_years ay ON ay.id = ta.academic_year_id
         ${where}
         ORDER BY ay.start_date DESC, te.day_of_week, te.start_time, te.period_number`,
        params
      );
      return rows;
    },

    async createEntry(input, actor, request) {
      return transaction(async (connection) => {
        const assignment = await getAssignment(connection, input.teacherAssignmentId);
        if (!assignment) throw new AppError(404, "TEACHER_ASSIGNMENT_NOT_FOUND", "The teacher assignment was not found.");
        if (assignment.assignmentStatus !== "Active" || assignment.sectionStatus === "Closed" || assignment.yearStatus === "Closed") {
          throw new AppError(409, "TIMETABLE_SCOPE_CLOSED", "Timetable entries require an active assignment, section, and academic year.");
        }
        const entry = {
          ...input,
          sectionId: assignment.sectionId,
          teacherId: assignment.teacherId,
          academicYearId: assignment.academicYearId
        };
        const conflict = await detectConflict(connection, entry);
        if (conflict) throw new AppError(409, conflict, conflict === "SECTION_TIME_CONFLICT"
          ? "The section already has a timetable entry in this time range."
          : "The teacher already has a timetable entry in this time range.");
        const [result] = await connection.query(
          `INSERT INTO timetable_entries
           (teacher_assignment_id, day_of_week, period_number, start_time, end_time, room)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [entry.teacherAssignmentId, entry.dayOfWeek, entry.periodNumber, entry.startTime, entry.endTime, entry.room]
        );
        await audit(connection, actor.id, "timetable_entry.created", result.insertId, request);
        return findEntry(connection, result.insertId);
      });
    },

    async updateEntry(id, input, actor, request) {
      return transaction(async (connection) => {
        const existing = await findEntry(connection, id);
        if (!existing) throw new AppError(404, "TIMETABLE_ENTRY_NOT_FOUND", "The timetable entry was not found.");
        const assignment = await getAssignment(connection, existing.teacherAssignmentId);
        if (assignment.assignmentStatus !== "Active" || assignment.sectionStatus === "Closed" || assignment.yearStatus === "Closed") {
          throw new AppError(409, "TIMETABLE_SCOPE_CLOSED", "Timetable entries cannot be changed in a closed scope.");
        }
        const entry = {
          teacherAssignmentId: existing.teacherAssignmentId,
          sectionId: assignment.sectionId,
          teacherId: assignment.teacherId,
          academicYearId: assignment.academicYearId,
          dayOfWeek: input.dayOfWeek,
          periodNumber: input.periodNumber,
          startTime: input.startTime,
          endTime: input.endTime,
          room: input.room
        };
        const conflict = await detectConflict(connection, entry, id);
        if (conflict) throw new AppError(409, conflict, "The updated timetable entry conflicts with another schedule.");
        await connection.query(
          `UPDATE timetable_entries
           SET day_of_week = ?, period_number = ?, start_time = ?, end_time = ?, room = ?
           WHERE id = ?`,
          [entry.dayOfWeek, entry.periodNumber, entry.startTime, entry.endTime, entry.room, id]
        );
        await audit(connection, actor.id, "timetable_entry.updated", id, request);
        return findEntry(connection, id);
      });
    }
  };
}

module.exports = createTimetableRepository;
