const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const createApp = require("../src/app");
const createTimetableService = require("../src/services/timetableService");
const createStudentPortalRepository = require("../src/repositories/studentPortalRepository");
const createTimetableRepository = require("../src/repositories/timetableRepository");
const AppError = require("../src/errors/AppError");

const sessionToken = "phase7-test-session";
const sessionHash = crypto.createHash("sha256").update(sessionToken).digest("hex");
const appConfig = {
  frontendOrigin: "http://localhost:5173",
  sessionCookieName: "edusphere_session",
  secureSessionCookie: false
};

function createTestApp(t, { permissions = [], roles = [], timetableService = {}, studentPortalService = {} } = {}) {
  const calls = [];
  const timetable = {
    listEntries: async (...args) => { calls.push(["listEntries", ...args]); return []; },
    createEntry: async (...args) => { calls.push(["createEntry", ...args]); return { id: 1 }; },
    updateEntry: async (...args) => { calls.push(["updateEntry", ...args]); return { id: Number(args[0]) }; },
    ...timetableService
  };
  const portal = {
    getDashboard: async (...args) => { calls.push(["getDashboard", ...args]); return { profile: {}, currentEnrollment: null, timetable: [], attendance: [], publishedResults: [], documents: [] }; },
    getProfile: async (...args) => { calls.push(["getProfile", ...args]); return { student: {}, enrollment: null }; },
    getAttendance: async (...args) => { calls.push(["getAttendance", ...args]); return []; },
    getTimetable: async (...args) => { calls.push(["getTimetable", ...args]); return { timetable: [] }; },
    getPublishedResults: async (...args) => { calls.push(["getPublishedResults", ...args]); return []; },
    getDocuments: async (...args) => { calls.push(["getDocuments", ...args]); return []; },
    createCorrectionRequest: async (...args) => { calls.push(["createCorrectionRequest", ...args]); return { id: 1 }; },
    ...studentPortalService
  };
  const app = createApp({
    database: { query: async () => [[{ ready: 1 }], []] },
    authRepository: {
      findSession: async (hash) => hash === sessionHash ? { id: 17, fullName: "Phase Seven User", roles, permissions } : null
    },
    timetableService: timetable,
    studentPortalService: portal,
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

test("timetable APIs enforce permissions", async (t) => {
  const app = createTestApp(t);
  const url = await app.url;
  assert.equal((await fetch(`${url}/api/v1/timetable`)).status, 401);
  const forbidden = await fetch(`${url}/api/v1/timetable`, {
    method: "POST",
    headers: { ...app.headers, "content-type": "application/json" },
    body: "{}"
  });
  assert.equal(forbidden.status, 403);
});

test("timetable creation passes validated values and teacher schedule view is authorized", async (t) => {
  const app = createTestApp(t, {
    roles: ["Teacher"],
    permissions: ["timetable.read", "timetable.manage"]
  });
  const result = await fetch(`${await app.url}/api/v1/timetable`, {
    method: "POST",
    headers: { ...app.headers, "content-type": "application/json" },
    body: JSON.stringify({
      teacherAssignmentId: 7,
      dayOfWeek: 2,
      periodNumber: 3,
      startTime: "09:00",
      endTime: "09:45",
      room: "A-12"
    })
  });
  assert.equal(result.status, 201);
  assert.equal(app.calls[0][0], "createEntry");
  assert.equal(app.calls[0][1].teacherAssignmentId, 7);
});

test("student portal is account-owned and cannot expose a student-id parameter", async (t) => {
  const app = createTestApp(t, { roles: ["Student"], permissions: ["students.read"] });
  const url = await app.url;
  const allowed = await fetch(`${url}/api/v1/student/dashboard`, { headers: app.headers });
  assert.equal(allowed.status, 200);
  assert.equal(app.calls[0][0], "getDashboard");
  assert.equal(app.calls[0][1], 17);

  const crossRecord = await fetch(`${url}/api/v1/student/dashboard?studentId=99`, { headers: app.headers });
  assert.equal(crossRecord.status, 200);
  assert.equal(app.calls[1][1], 17);
});

test("invalid time ranges are rejected before repository writes", async () => {
  let writes = 0;
  const service = createTimetableService({ createEntry: async () => { writes += 1; } });
  await assert.rejects(
    service.createEntry({
      teacherAssignmentId: 1,
      dayOfWeek: 1,
      periodNumber: 1,
      startTime: "10:00",
      endTime: "09:00"
    }, { id: 17, roles: [], permissions: [] }, {}),
    (error) => error instanceof AppError && error.code === "INVALID_TIME_RANGE"
  );
  assert.equal(writes, 0);
});

test("student portal repository rejects accounts not linked to a student", async () => {
  const repository = createStudentPortalRepository({
    query: async () => [[], []]
  });
  await assert.rejects(
    repository.getProfile(88),
    (error) => error instanceof AppError && error.code === "STUDENT_PROFILE_NOT_FOUND"
  );
});

test("timetable repository detects section and teacher conflicts", async () => {
  const calls = [];
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes("FROM teacher_assignments ta") && sql.includes("FOR UPDATE")) {
        return [[{
          id: 7, teacherId: 8, teacherUserId: 17, subjectId: 2,
          sectionId: 3, academicYearId: 4, assignmentStatus: "Active",
          sectionStatus: "Open", yearStatus: "Active"
        }], []];
      }
      if (sql.includes("ta.section_id = ?")) return [[{ id: 12 }], []];
      return [[], []];
    }
  };
  const repository = createTimetableRepository({ getConnection: async () => connection });
  await assert.rejects(
    repository.createEntry({
      teacherAssignmentId: 7, dayOfWeek: 1, periodNumber: 1,
      startTime: "09:00", endTime: "09:45", room: "A"
    }, { id: 17, roles: ["Super Admin"], permissions: [] }, {}),
    (error) => error instanceof AppError && error.code === "SECTION_TIME_CONFLICT"
  );
});
