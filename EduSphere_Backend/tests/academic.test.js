const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const createApp = require("../src/app");
const createAcademicRepository = require("../src/repositories/academicRepository");
const createAcademicService = require("../src/services/academicService");
const AppError = require("../src/errors/AppError");

const sessionToken = "phase3-test-session";
const sessionHash = crypto.createHash("sha256").update(sessionToken).digest("hex");
const appConfig = {
  frontendOrigin: "http://localhost:5173",
  sessionCookieName: "edusphere_session",
  secureSessionCookie: false
};

function createTestApp(t, { permissions = [], roles = [], service } = {}) {
  const calls = [];
  const resolvedService = service || {
    async list(entity, query) {
      calls.push({ method: "list", entity, query });
      return { items: [], total: 0, limit: query.limit, offset: query.offset };
    },
    async listTeacherAccounts(query) {
      calls.push({ method: "listTeacherAccounts", query });
      return { items: [], total: 0, limit: query.limit, offset: query.offset };
    },
    async createAcademicYear(input) {
      calls.push({ method: "createAcademicYear", input });
      return { id: 2, ...input };
    },
    async createAttendanceAssignment(input) {
      calls.push({ method: "createAttendanceAssignment", input });
      return { id: 8, ...input, active: true };
    }
  };
  const app = createApp({
    database: { query: async () => [[{ ready: 1 }], []] },
    authRepository: {
      findSession: async (hash) => hash === sessionHash ? {
        id: 17,
        fullName: "Test Admin",
        roles,
        permissions
      } : null
    },
    academicService: resolvedService,
    appConfig,
    logger: { error() {} }
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
  return {
    calls,
    url: new Promise((resolve) => server.once("listening", () => resolve(`http://127.0.0.1:${server.address().port}`))),
    headers: { cookie: `edusphere_session=${sessionToken}` }
  };
}

test("academic API requires authentication", async (t) => {
  const app = createTestApp(t);
  const response = await fetch(`${await app.url}/api/v1/academic-years`);
  assert.equal(response.status, 401);
});

test("academic API enforces the requested permission", async (t) => {
  const app = createTestApp(t, { permissions: ["academics.read"] });
  const response = await fetch(`${await app.url}/api/v1/academic-years`, {
    method: "POST",
    headers: { ...app.headers, "content-type": "application/json" },
    body: JSON.stringify({ name: "2026/27" })
  });
  assert.equal(response.status, 403);
});

test("authorized academic configuration writes return the created record", async (t) => {
  const app = createTestApp(t, { permissions: ["academics.manage"] });
  const response = await fetch(`${await app.url}/api/v1/academic-years`, {
    method: "POST",
    headers: { ...app.headers, "content-type": "application/json" },
    body: JSON.stringify({ name: "2026/27", startDate: "2026-09-01", endDate: "2027-06-30", status: "Planned" })
  });
  assert.equal(response.status, 201);
  assert.equal(app.calls[0].method, "createAcademicYear");
  assert.equal((await response.json()).data.academicYear.id, 2);
});

test("academic list API applies search, filters, and pagination", async (t) => {
  const app = createTestApp(t, { permissions: ["academics.read"] });
  const response = await fetch(`${await app.url}/api/v1/sections?search=North&gradeId=9&limit=10&offset=20`, {
    headers: app.headers
  });
  assert.equal(response.status, 200);
  assert.deepEqual(app.calls[0], {
    method: "list",
    entity: "sections",
    query: { search: "North", filters: { gradeId: 9, teacherUserId: 17 }, limit: 10, offset: 20 }
  });
  assert.deepEqual((await response.json()).data.pagination, { total: 0, limit: 10, offset: 20 });
});

test("teachers and attendance controllers only see their own active assignments", async (t) => {
  const teachingApp = createTestApp(t, { permissions: ["teaching.read"] });
  const teachingResponse = await fetch(`${await teachingApp.url}/api/v1/teacher-assignments?teacherId=99`, {
    headers: teachingApp.headers
  });
  assert.equal(teachingResponse.status, 200);
  assert.equal(teachingApp.calls[0].query.filters.teacherUserId, 17);
  assert.equal(teachingApp.calls[0].query.filters.status, "Active");
  const profileResponse = await fetch(`${await teachingApp.url}/api/v1/teachers`, {
    headers: teachingApp.headers
  });
  assert.equal(profileResponse.status, 403);

  const attendanceApp = createTestApp(t, { permissions: ["attendance.read"] });
  const attendanceResponse = await fetch(`${await attendanceApp.url}/api/v1/attendance-controller-assignments`, {
    headers: attendanceApp.headers
  });
  assert.equal(attendanceResponse.status, 200);
  assert.equal(attendanceApp.calls[0].query.filters.teacherUserId, 17);
  assert.equal(attendanceApp.calls[0].query.filters.active, 1);
});

test("attendance-controller assignments use their own permission and API", async (t) => {
  const app = createTestApp(t, { permissions: ["attendance.assign"] });
  const response = await fetch(`${await app.url}/api/v1/attendance-controller-assignments`, {
    method: "POST",
    headers: { ...app.headers, "content-type": "application/json" },
    body: JSON.stringify({ teacherId: 4, sectionId: 6, academicYearId: 2 })
  });
  assert.equal(response.status, 201);
  assert.equal(app.calls[0].method, "createAttendanceAssignment");
  assert.deepEqual(app.calls[0].input, { teacherId: 4, sectionId: 6, academicYearId: 2 });
  assert.equal((await response.json()).data.assignment.active, true);
});

test("list API rejects invalid pagination and filters", async (t) => {
  const app = createTestApp(t, { permissions: ["academics.read"] });
  const url = await app.url;
  const paginationResponse = await fetch(`${url}/api/v1/sections?limit=500`, { headers: app.headers });
  assert.equal(paginationResponse.status, 400);
  assert.equal((await paginationResponse.json()).error.code, "INVALID_PAGINATION");
  const filterResponse = await fetch(`${url}/api/v1/sections?gradeId=0`, { headers: app.headers });
  assert.equal(filterResponse.status, 400);
  assert.equal((await filterResponse.json()).error.code, "INVALID_ID");
});

function createService(repository = {}) {
  return createAcademicService({
    list: async () => ({ items: [{ id: 1, gradeNumber: 9 }, { id: 2, gradeNumber: 10 }, { id: 3, gradeNumber: 11 }, { id: 4, gradeNumber: 12 }], total: 4 }),
    findAcademicYear: async () => ({ id: 1, name: "2026/27", startDate: "2026-09-01", endDate: "2027-06-30", status: "Active" }),
    findTerm: async () => ({ id: 1, academicYearId: 1, startDate: "2026-09-01", endDate: "2026-12-31" }),
    ...repository
  });
}

test("academic year and term dates are validated against the school calendar", async () => {
  const service = createService({
    createAcademicYear: async (input) => input,
    createTerm: async (input) => input
  });
  const actor = { id: 1 };
  const request = {};
  await assert.rejects(
    service.createAcademicYear({ name: "2026/27", startDate: "2026-04-31", endDate: "2027-06-30" }, actor, request),
    (error) => error instanceof AppError && error.code === "INVALID_DATE"
  );
  await assert.rejects(
    service.createTerm({ academicYearId: 1, name: "Term 1", startDate: "2026-08-31", endDate: "2026-12-31" }, actor, request),
    (error) => error instanceof AppError && error.code === "TERM_OUTSIDE_ACADEMIC_YEAR"
  );
});

test("sections are limited to Grades 9-12 and capacity cannot exceed 50", async () => {
  const service = createService();
  await assert.rejects(
    service.createSection({ academicYearId: 1, gradeId: 1, sectionName: "A", capacity: 51 }, { id: 1 }, {}),
    (error) => error instanceof AppError && error.code === "CAPACITY_EXCEEDS_POLICY"
  );
  await assert.rejects(
    service.createSection({ academicYearId: 1, gradeId: 5, sectionName: "A" }, { id: 1 }, {}),
    (error) => error instanceof AppError && error.code === "INVALID_GRADE"
  );
});

test("teacher and attendance assignments retain their separate scopes", async () => {
  const captured = {};
  const service = createService({
    createTeacherAssignment: async (input) => { captured.teacher = input; return input; },
    createAttendanceAssignment: async (input) => { captured.attendance = input; return input; }
  });
  const actor = { id: 1 };
  await service.createTeacherAssignment({
    teacherId: "3", subjectId: "4", sectionId: "5", academicYearId: "1"
  }, actor, {});
  await service.createAttendanceAssignment({
    teacherId: "3", sectionId: "5", academicYearId: "1"
  }, actor, {});
  assert.deepEqual(captured.teacher, { teacherId: 3, subjectId: 4, sectionId: 5, academicYearId: 1, status: "Active" });
  assert.deepEqual(captured.attendance, { teacherId: 3, sectionId: 5, academicYearId: 1 });
});

function createSectionUpdateRepository({ yearStatus = "Active", enrollmentCount = 0 } = {}) {
  const statements = [];
  const section = {
    id: 8,
    academicYearId: 1,
    academicYearName: "2026/27",
    gradeId: 3,
    gradeNumber: 9,
    sectionName: "A",
    capacity: 50,
    status: "Open",
    enrolledCount: enrollmentCount
  };
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(sql) {
      statements.push(sql);
      if (sql.includes("FROM sections s") && sql.includes("WHERE s.id = ?")) return [[section], []];
      if (sql.includes("SELECT id FROM sections WHERE id = ? FOR UPDATE")) return [[{ id: section.id }], []];
      if (sql.includes("FROM academic_years WHERE id = ? FOR UPDATE")) return [[{ status: yearStatus }], []];
      if (sql.includes("FROM enrollments")) return [[{ total: enrollmentCount }], []];
      if (sql.includes("FROM teacher_assignments WHERE")) return [[{ total: 0 }], []];
      if (sql.startsWith("UPDATE sections")) return [{ affectedRows: 1 }, []];
      if (sql.includes("INSERT INTO audit_logs")) return [{ affectedRows: 1 }, []];
      return [[], []];
    }
  };
  return {
    repository: createAcademicRepository({ getConnection: async () => connection }),
    statements
  };
}

test("section updates check closed target years and current enrollment", async () => {
  const request = { requestId: "test", ipAddress: "127.0.0.1" };
  const closedYear = createSectionUpdateRepository({ yearStatus: "Closed" });
  await assert.rejects(
    closedYear.repository.updateSection(8, { academicYearId: 2 }, 1, request),
    (error) => error instanceof AppError && error.code === "ACADEMIC_YEAR_CLOSED"
  );
  assert.ok(closedYear.statements.some((sql) => sql.includes("FROM academic_years WHERE id = ? FOR UPDATE")));

  const fullSection = createSectionUpdateRepository({ enrollmentCount: 5 });
  await assert.rejects(
    fullSection.repository.updateSection(8, { capacity: 4 }, 1, request),
    (error) => error instanceof AppError && error.code === "CAPACITY_BELOW_ENROLLMENT"
  );
  assert.ok(fullSection.statements.some((sql) => sql.includes("FROM enrollments")));
});
