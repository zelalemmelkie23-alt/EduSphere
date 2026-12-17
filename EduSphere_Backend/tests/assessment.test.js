const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const createApp = require("../src/app");
const createAssessmentRepository = require("../src/repositories/assessmentRepository");
const createAssessmentService = require("../src/services/assessmentService");
const { calculateWeightedPercentage } = require("../src/services/resultCalculator");
const AppError = require("../src/errors/AppError");

const sessionToken = "phase6-test-session";
const sessionHash = crypto.createHash("sha256").update(sessionToken).digest("hex");
const appConfig = {
  frontendOrigin: "http://localhost:5173",
  sessionCookieName: "edusphere_session",
  secureSessionCookie: false
};

function createTestApp(t, { permissions = [], roles = [], service = {} } = {}) {
  const calls = [];
  const resolvedService = {
    listGradingSchemes: async (...args) => { calls.push(["listGradingSchemes", ...args]); return { items: [], total: 0, limit: 50, offset: 0 }; },
    createGradingScheme: async (...args) => { calls.push(["createGradingScheme", ...args]); return { id: 1 }; },
    updateGradingScheme: async (...args) => { calls.push(["updateGradingScheme", ...args]); return { id: Number(args[0]), status: args[1].status }; },
    listCategories: async (...args) => { calls.push(["listCategories", ...args]); return []; },
    createCategory: async (...args) => { calls.push(["createCategory", ...args]); return { id: 2 }; },
    updateCategory: async (...args) => { calls.push(["updateCategory", ...args]); return { id: Number(args[0]) }; },
    listAssignments: async (...args) => { calls.push(["listAssignments", ...args]); return { items: [], total: 0, limit: 50, offset: 0 }; },
    listAssessments: async (...args) => { calls.push(["listAssessments", ...args]); return { items: [], total: 0, limit: 50, offset: 0 }; },
    createAssessment: async (...args) => { calls.push(["createAssessment", ...args]); return { id: 3 }; },
    listAssessmentMarks: async (...args) => { calls.push(["listAssessmentMarks", ...args]); return { assessment: {}, marks: [] }; },
    saveMarks: async (...args) => { calls.push(["saveMarks", ...args]); return []; },
    submitResults: async (...args) => { calls.push(["submitResults", ...args]); return []; },
    listResults: async (...args) => { calls.push(["listResults", ...args]); return { items: [], total: 0, limit: 50, offset: 0 }; },
    transitionResult: async (...args) => { calls.push(["transitionResult", ...args]); return { id: Number(args[0]), status: args[1] }; },
    resultHistory: async (...args) => { calls.push(["resultHistory", ...args]); return { resultId: Number(args[0]), transitions: [], markChanges: [] }; },
    listStudentPublishedResults: async (...args) => { calls.push(["listStudentPublishedResults", ...args]); return { items: [], total: 0, limit: 50, offset: 0 }; },
    ...service
  };
  const app = createApp({
    database: { query: async () => [[{ ready: 1 }], []] },
    authRepository: {
      findSession: async (hash) => hash === sessionHash ? {
        id: 17,
        fullName: "Test User",
        roles,
        permissions
      } : null
    },
    assessmentService: resolvedService,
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

test("assessment and result APIs require authentication and permissions", async (t) => {
  const app = createTestApp(t);
  const url = await app.url;
  assert.equal((await fetch(`${url}/api/v1/assessments`)).status, 401);
  const forbidden = await fetch(`${url}/api/v1/results/1/approve`, {
    method: "POST",
    headers: { ...app.headers, "content-type": "application/json" },
    body: "{}"
  });
  assert.equal(forbidden.status, 403);
});

test("assessment creation and marks APIs pass authenticated teacher scope", async (t) => {
  const app = createTestApp(t, { permissions: ["assessments.read"] });
  const headers = { ...app.headers, "content-type": "application/json" };
  const created = await fetch(`${await app.url}/api/v1/assessments`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      teacherAssignmentId: 7,
      categoryId: 3,
      termId: 2,
      title: "Unit test",
      maxScore: "20.00",
      assessmentDate: "2026-10-10"
    })
  });
  assert.equal(created.status, 201);
  assert.equal(app.calls[0][0], "createAssessment");
  assert.equal(app.calls[0][1].teacherAssignmentId, 7);
  const marks = await fetch(`${await app.url}/api/v1/assessments/3/marks`, { headers: app.headers });
  assert.equal(marks.status, 200);
  assert.equal(app.calls[1][0], "listAssessmentMarks");
  assert.equal(app.calls[1][2].id, 17);
  const assignments = await fetch(`${await app.url}/api/v1/assessment-assignments?limit=100&offset=0`, {
    headers: app.headers
  });
  assert.equal(assignments.status, 200);
  assert.deepEqual((await assignments.json()).data.teacherAssignments, []);
});

test("invalid and duplicate marks are rejected before persistence", async () => {
  let writes = 0;
  const service = createAssessmentService({
    saveMarks: async () => { writes += 1; return []; }
  });
  const actor = { id: 4, roles: [], permissions: [] };
  await assert.rejects(
    service.saveMarks(3, { marks: [{ enrollmentId: 5, score: "-1" }] }, actor, {}),
    (error) => error instanceof AppError && error.code === "INVALID_DECIMAL"
  );
  await assert.rejects(
    service.saveMarks(3, { marks: [{ enrollmentId: 5, score: "10" }, { enrollmentId: 5, score: "9" }] }, actor, {}),
    (error) => error instanceof AppError && error.code === "DUPLICATE_MARK_IN_REQUEST"
  );
  assert.equal(writes, 0);
});

test("repository rejects assignment scope violations and marks above the assessment maximum", async () => {
  const statements = [];
  let assignmentTeacherUserId = 99;
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(sql) {
      statements.push(sql);
      if (sql.includes("FROM teacher_assignments ta") && sql.includes("WHERE ta.id = ?")) {
        return [[{
          id: 7, teacherId: 8, teacherUserId: assignmentTeacherUserId,
          employmentStatus: "Active", teacherAccountActive: 1,
          subjectId: 2, sectionId: 3, academicYearId: 4, gradeId: 9,
          assignmentStatus: "Active", sectionStatus: "Open", yearStatus: "Active"
        }], []];
      }
      if (sql.includes("FROM assessments a JOIN teacher_assignments ta") && sql.includes("WHERE a.id = ?")) {
        return [[{
          id: 11, maxScore: "20.00", termId: 5, status: "Draft",
          teacherAssignmentId: 7, teacherId: 8, teacherUserId: assignmentTeacherUserId,
          sectionId: 3, academicYearId: 4
        }], []];
      }
      if (sql.includes("FROM assessments WHERE id = ?")) return [[{ teacherAssignmentId: 7 }], []];
      return [[], []];
    }
  };
  const repository = createAssessmentRepository({ getConnection: async () => connection });
  const actor = { id: 17, roles: [], permissions: ["assessments.read"] };
  await assert.rejects(
    repository.createAssessment({
      teacherAssignmentId: 7, categoryId: 1, termId: 5, title: "Test", maxScore: "20", assessmentDate: null
    }, actor, {}),
    (error) => error instanceof AppError && error.code === "ASSIGNMENT_SCOPE_FORBIDDEN"
  );
  assert.equal(statements.length, 1);

  assignmentTeacherUserId = 17;
  await assert.rejects(
    repository.saveMarks(11, [{ enrollmentId: 21, score: "20.01" }], actor, null, {}),
    (error) => error instanceof AppError && error.code === "MARK_EXCEEDS_MAXIMUM"
  );
  assert.ok(statements.some((sql) => sql.includes("FROM assessments a JOIN teacher_assignments ta")));
});

test("incomplete active-enrollment marks block result submission without imputation", async () => {
  const statements = [];
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(sql) {
      statements.push(sql);
      if (sql.includes("FROM teacher_assignments ta") && sql.includes("WHERE ta.id = ?")) {
        return [[{
          id: 7, teacherId: 8, teacherUserId: 17,
          employmentStatus: "Active", teacherAccountActive: 1,
          subjectId: 2, sectionId: 3, academicYearId: 4, gradeId: 9,
          assignmentStatus: "Active", sectionStatus: "Open", yearStatus: "Active"
        }], []];
      }
      if (sql.includes("FROM terms WHERE id = ?")) return [[{ id: 5 }], []];
      if (sql.includes("FROM grading_schemes WHERE")) return [[{ id: 6 }], []];
      if (sql.includes("FROM assessment_categories WHERE grading_scheme_id")) {
        return [[{ id: 10, weightPercentage: "100.00" }], []];
      }
      if (sql.includes("FROM assessments a WHERE")) {
        return [[{ id: 12, categoryId: 10, maxScore: "20.00", status: "Draft" }], []];
      }
      if (sql.includes("FROM enrollments") && sql.includes("status IN")) return [[{ id: 21 }], []];
      if (sql.includes("FROM marks m JOIN assessments")) return [[], []];
      return [[], []];
    }
  };
  const repository = createAssessmentRepository({ getConnection: async () => connection });
  await assert.rejects(
    repository.submitResults(7, 5, { id: 17, roles: [], permissions: ["assessments.read"] }, {}),
    (error) => error instanceof AppError
      && error.code === "RESULTS_INCOMPLETE"
      && error.details.missing[0].enrollmentId === 21
  );
  assert.equal(statements.some((sql) => sql.includes("INSERT INTO subject_results")), false);
});

test("resubmitting corrected results leaves already-published classmates unchanged", async () => {
  const statements = [];
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(sql) {
      statements.push(sql);
      if (sql.includes("FROM teacher_assignments ta") && sql.includes("WHERE ta.id = ?")) {
        return [[{
          id: 7, teacherId: 8, teacherUserId: 17,
          employmentStatus: "Active", teacherAccountActive: 1,
          subjectId: 2, sectionId: 3, academicYearId: 4, gradeId: 9,
          assignmentStatus: "Active", sectionStatus: "Open", yearStatus: "Active"
        }], []];
      }
      if (sql.includes("FROM terms WHERE id = ?")) return [[{ id: 5 }], []];
      if (sql.includes("FROM grading_schemes WHERE")) return [[{ id: 6 }], []];
      if (sql.includes("FROM assessment_categories WHERE grading_scheme_id")) {
        return [[{ id: 10, weightPercentage: "100.00" }], []];
      }
      if (sql.includes("FROM assessments a WHERE")) {
        return [[{ id: 12, categoryId: 10, maxScore: "20.00", status: "Draft" }], []];
      }
      if (sql.includes("FROM enrollments") && sql.includes("status IN")) {
        return [[{ id: 21 }, { id: 22 }], []];
      }
      if (sql.includes("FROM subject_results") && sql.includes("teacher_assignment_id = ?")) {
        return [[{
          id: 41, enrollmentId: 21, status: "Published",
          weightedScore: "95.000000000000000000000000000000",
          publishedAt: "2026-10-10 10:00:00"
        }], []];
      }
      if (sql.includes("FROM marks m JOIN assessments")) {
        return [[{
          id: 30, enrollmentId: 22, assessmentId: 12, score: "18.00", status: "Draft"
        }], []];
      }
      if (sql.includes("INSERT INTO subject_results")) return [{ insertId: 42 }, []];
      if (sql.includes("INSERT INTO subject_result_history")) return [{ insertId: 43 }, []];
      return [{ affectedRows: 1 }, []];
    }
  };
  const repository = createAssessmentRepository({ getConnection: async () => connection });
  const results = await repository.submitResults(
    7,
    5,
    { id: 17, roles: [], permissions: ["assessments.read"] },
    {}
  );
  assert.deepEqual(results.map((result) => result.enrollmentId), [22]);
  assert.equal(statements.some((sql) => sql.includes("UPDATE subject_results")), false);
  assert.equal(statements.some((sql) => sql.includes("INSERT INTO subject_results")), true);
});

test("grading schemes cannot activate unless active category weights total 100 percent", async () => {
  const statements = [];
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(sql) {
      statements.push(sql);
      if (sql.includes("SELECT id, status FROM grading_schemes")) return [[{ id: 6, status: "Draft" }], []];
      if (sql.includes("FROM assessment_categories WHERE grading_scheme_id")) {
        return [[{ totalWeight: "99.99", categoryCount: 2, activeCount: 2 }], []];
      }
      return [[], []];
    }
  };
  const repository = createAssessmentRepository({ getConnection: async () => connection });
  await assert.rejects(
    repository.updateGradingScheme(6, { status: "Active" }, 17, {}),
    (error) => error instanceof AppError && error.code === "CATEGORY_WEIGHTS_NOT_100"
  );
  assert.equal(statements.some((sql) => sql.startsWith("UPDATE grading_schemes")), false);
});

test("weighted result math uses category earned/possible percentages and weights", () => {
  const result = calculateWeightedPercentage([
    { id: 1, weightPercentage: "40.00", assessments: [{ score: "80.00", maxScore: "100.00" }] },
    { id: 2, weightPercentage: "60.00", assessments: [{ score: "90.00", maxScore: "100.00" }] }
  ]);
  assert.equal(result.percentage, `86.${"0".repeat(30)}`);
  assert.deepEqual(result.categories.map((category) => category.weightedContribution), [
    `32.${"0".repeat(30)}`,
    `54.${"0".repeat(30)}`
  ]);

  const repeating = calculateWeightedPercentage([
    { id: 3, weightPercentage: "100.00", assessments: [{ score: "1.00", maxScore: "3.00" }] }
  ]);
  assert.equal(repeating.exactNumerator, "100");
  assert.equal(repeating.exactDenominator, "3");
  assert.equal(repeating.percentage, `33.${"3".repeat(30)}`);
});

test("review approval is required before publication and publisher permission is separate", async (t) => {
  const reviewApp = createTestApp(t, { permissions: ["results.review"] });
  const headers = { ...reviewApp.headers, "content-type": "application/json" };
  const approved = await fetch(`${await reviewApp.url}/api/v1/results/9/approve`, {
    method: "POST",
    headers,
    body: "{}"
  });
  assert.equal(approved.status, 200);
  const publishDenied = await fetch(`${await reviewApp.url}/api/v1/results/9/publish`, {
    method: "POST",
    headers,
    body: "{}"
  });
  assert.equal(publishDenied.status, 403);

  let state = "Submitted";
  const workflow = {
    transitionResult: async (id, action) => {
      const expected = { approve: "Submitted", return: "Submitted", publish: "Approved" }[action];
      if (state !== expected) {
        throw new AppError(409, "RESULT_STATUS_CONFLICT", "The result is not in the required state.");
      }
      state = { approve: "Approved", return: "Returned", publish: "Published" }[action];
      return { id: Number(id), status: state };
    }
  };
  const publishApp = createTestApp(t, { permissions: ["results.review", "results.publish"], service: workflow });
  const beforeApproval = await fetch(`${await publishApp.url}/api/v1/results/9/publish`, {
    method: "POST",
    headers: { ...publishApp.headers, "content-type": "application/json" },
    body: "{}"
  });
  assert.equal(beforeApproval.status, 409);
  const approval = await fetch(`${await publishApp.url}/api/v1/results/9/approve`, {
    method: "POST",
    headers: { ...publishApp.headers, "content-type": "application/json" },
    body: "{}"
  });
  assert.equal((await approval.json()).data.result.status, "Approved");
  const published = await fetch(`${await publishApp.url}/api/v1/results/9/publish`, {
    method: "POST",
    headers: { ...publishApp.headers, "content-type": "application/json" },
    body: "{}"
  });
  assert.equal((await published.json()).data.result.status, "Published");
});

test("student results endpoint binds the query to the authenticated user", async (t) => {
  const app = createTestApp(t, { permissions: ["students.read"] });
  const response = await fetch(`${await app.url}/api/v1/student/results?userId=99&limit=10`, {
    headers: app.headers
  });
  assert.equal(response.status, 200);
  const call = app.calls[0];
  assert.equal(call[0], "listStudentPublishedResults");
  assert.equal(call[1], 17);
  assert.equal(call[2].userId, undefined);
});
