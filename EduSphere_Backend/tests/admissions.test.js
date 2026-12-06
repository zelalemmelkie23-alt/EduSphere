const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const createApp = require("../src/app");
const createAdmissionRepository = require("../src/repositories/admissionRepository");
const createAdmissionService = require("../src/services/admissionService");
const AppError = require("../src/errors/AppError");

const sessionToken = "phase4-test-session";
const sessionHash = crypto.createHash("sha256").update(sessionToken).digest("hex");
const appConfig = {
  frontendOrigin: "http://localhost:5173",
  sessionCookieName: "edusphere_session",
  secureSessionCookie: false,
  privateDocumentDirectory: "C:\\temp\\edusphere-test-private"
};

function createTestApp(t, { permissions = [], roles = [], service = {} } = {}) {
  const calls = [];
  const resolvedService = {
    async listGrades() {
      calls.push({ method: "listGrades" });
      return [{ id: 1, gradeNumber: 9, name: "Grade 9" }];
    },
    async submitApplication(input, files, request, userId) {
      calls.push({ method: "submitApplication", input, fileCount: files.length, request, userId });
      return {
        id: 12,
        applicationNumber: "APP-2026-ABC123",
        status: "Pending",
        requestedGradeId: 1,
        submittedAt: "2026-01-01T00:00:00.000Z",
        accessCode: "a".repeat(64)
      };
    },
    async trackApplication(applicationNumber, accessCode) {
      calls.push({ method: "trackApplication", applicationNumber, accessCode });
      return { applicationNumber, status: "Pending" };
    },
    async decideApplication(id, input, actor) {
      calls.push({ method: "decideApplication", id, input, actor });
      return { application: { id, status: input.status }, student: null, enrollmentId: null };
    },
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
    admissionService: resolvedService,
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

test("admission review APIs require authentication and the review permission", async (t) => {
  const anonymous = createTestApp(t);
  const unauthenticated = await fetch(`${await anonymous.url}/api/v1/applications`);
  assert.equal(unauthenticated.status, 401);

  const applicant = createTestApp(t, { permissions: [] });
  const forbidden = await fetch(`${await applicant.url}/api/v1/applications/12/decision`, {
    method: "POST",
    headers: { ...applicant.headers, "content-type": "application/json" },
    body: JSON.stringify({ status: "Approved" })
  });
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).error.code, "FORBIDDEN");
});

test("public application submission accepts multipart documents and returns only a one-time tracking code", async (t) => {
  const app = createTestApp(t);
  const form = new FormData();
  form.set("applicantName", "Taylor Student");
  form.set("dateOfBirth", "2012-01-02");
  form.set("contactInformation", "parent@example.test");
  form.set("requestedGradeId", "1");
  form.append("documents", new Blob(["%PDF-1.7 test document"], { type: "application/pdf" }), "birth-certificate.pdf");
  const response = await fetch(`${await app.url}/api/v1/applications`, {
    method: "POST",
    headers: { origin: appConfig.frontendOrigin },
    body: form
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.data.application.applicationNumber, "APP-2026-ABC123");
  assert.equal(body.data.statusAccessCode, "a".repeat(64));
  assert.equal(body.data.application.statusAccessCode, undefined);
  assert.equal(app.calls[0].fileCount, 1);
});

test("application tracking is a separate endpoint and does not expose credentials", async (t) => {
  const app = createTestApp(t);
  const response = await fetch(`${await app.url}/api/v1/applications/track`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ applicationNumber: "APP-2026-ABC123", accessCode: "a".repeat(64) })
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data.application, {
    applicationNumber: "APP-2026-ABC123",
    status: "Pending"
  });
});

test("authenticated registrars can submit application decisions", async (t) => {
  const app = createTestApp(t, { permissions: ["admissions.review"] });
  const response = await fetch(`${await app.url}/api/v1/applications/12/decision`, {
    method: "POST",
    headers: { ...app.headers, "content-type": "application/json" },
    body: JSON.stringify({ status: "Requires Correction", notes: "Provide the missing document." })
  });
  assert.equal(response.status, 200);
  assert.equal(app.calls[0].input.status, "Requires Correction");
});

function validDocument() {
  const buffer = Buffer.from("%PDF-1.7 sample");
  return {
    fieldname: "documents",
    originalname: "proof.pdf",
    encoding: "7bit",
    mimetype: "application/pdf",
    size: buffer.length,
    buffer
  };
}

test("application service rejects document MIME spoofing before writing files or creating records", async () => {
  let created = false;
  const service = createAdmissionService({
    async listGrades() {
      return [{ id: 1, gradeNumber: 9 }];
    },
    async createApplication() {
      created = true;
    }
  }, {
    async save() {
      throw new Error("File store must not be called for invalid documents.");
    }
  });
  const fakePdf = validDocument();
  fakePdf.buffer = Buffer.from("not actually a PDF");
  fakePdf.size = fakePdf.buffer.length;
  await assert.rejects(service.submitApplication({
    applicantName: "Taylor Student",
    dateOfBirth: "2012-01-02",
    contactInformation: "parent@example.test",
    requestedGradeId: "1"
  }, [fakePdf], {}, null), (error) => error instanceof AppError && error.code === "UNSUPPORTED_DOCUMENT_TYPE");
  assert.equal(created, false);
});

test("application submission requires at least one supporting document before database access", async () => {
  let queried = false;
  const service = createAdmissionService({
    async listGrades() {
      queried = true;
      return [];
    }
  }, {
    async save() {
      throw new Error("File store must not be called without a document.");
    }
  });
  await assert.rejects(
    service.submitApplication({}, [], {}, null),
    (error) => error instanceof AppError && error.code === "SUPPORTING_DOCUMENT_REQUIRED"
  );
  assert.equal(queried, false);
});

test("direct student registration rejects a date of birth that is not in the past", async () => {
  const service = createAdmissionService({});
  await assert.rejects(service.createDirectStudent({
    legalName: "Taylor Student",
    dateOfBirth: new Date().toISOString().slice(0, 10)
  }, { id: 17 }, {}), (error) => error instanceof AppError && error.code === "INVALID_DATE_OF_BIRTH");
});

test("applicants can retrieve only documents guarded by their application access code", async () => {
  const accessCode = "b".repeat(64);
  const accessHash = crypto.createHash("sha256").update(accessCode).digest("hex");
  let reads = 0;
  const service = createAdmissionService({
    async getDocument() {
      return {
        id: 21,
        applicationNumber: "APP-2026-SECURE1",
        statusAccessHash: accessHash,
        storageKey: "c47a77d0-f315-4f4f-a49f-0028c83c7c25.pdf",
        originalName: "proof.pdf",
        mimeType: "application/pdf"
      };
    }
  }, {
    async read() {
      reads += 1;
      return Buffer.from("%PDF-1.7 private");
    }
  });
  const actor = { id: 8, roles: [], permissions: [] };
  await assert.rejects(
    service.getDocument(21, actor, "APP-2026-SECURE1", "d".repeat(64)),
    (error) => error instanceof AppError && error.code === "DOCUMENT_NOT_FOUND"
  );
  assert.equal(reads, 0);
  const result = await service.getDocument(21, actor, "APP-2026-SECURE1", accessCode);
  assert.equal(result.buffer.toString("ascii"), "%PDF-1.7 private");
  assert.equal(reads, 1);
});

test("application detail responses never expose tracking hashes or private storage paths", async () => {
  const repository = createAdmissionRepository({
    async query(sql) {
      if (sql.includes("FROM registration_applications")) {
        return [[{
          id: 12,
          applicationNumber: "APP-2026-SECURE1",
          applicantUserId: null,
          applicantName: "Taylor Student",
          dateOfBirth: "2012-01-02",
          requestedGradeId: 1,
          status: "Pending",
          statusAccessHash: "secret-hash"
        }], []];
      }
      if (sql.includes("FROM grades")) return [[{ requestedGrade: 9 }], []];
      if (sql.includes("FROM application_documents")) {
        return [[{ id: 21, documentType: "supporting_document", originalName: "proof.pdf" }], []];
      }
      throw new Error(`Unexpected SQL in application detail test: ${sql}`);
    }
  });
  const application = await repository.getApplication(12);
  assert.equal(application.statusAccessHash, undefined);
  assert.equal(application.documents[0].filePath, undefined);
  assert.equal(application.documents[0].storageKey, undefined);
});

test("database capacity-trigger conflicts become a consistent HTTP conflict", async () => {
  const service = createAdmissionService({
    async listGrades() {
      return [{ id: 1, gradeNumber: 9 }];
    },
    async createEnrollment() {
      const error = new Error("Section capacity has been reached");
      error.code = "ER_SIGNAL_EXCEPTION";
      error.sqlMessage = error.message;
      throw error;
    }
  });
  await assert.rejects(service.createEnrollment({
    studentId: 7,
    academicYearId: 3,
    gradeId: 1,
    enrollmentType: "Returning",
    enrollmentDate: "2026-09-01"
  }, { id: 17 }, {}), (error) => error instanceof AppError
    && error.statusCode === 409
    && error.code === "NO_SECTION_CAPACITY");
});

test("approval rolls back when duplicate official student records are detected", async () => {
  const calls = [];
  const connection = {
    async beginTransaction() { calls.push("begin"); },
    async commit() { calls.push("commit"); },
    async rollback() { calls.push("rollback"); },
    release() {},
    async query(sql) {
      if (sql.includes("FROM registration_applications")) {
        return [[{
          id: 12,
          applicationNumber: "APP-2026-ABC123",
          applicantUserId: null,
          applicantName: "Taylor Student",
          dateOfBirth: "2012-01-02",
          gender: null,
          address: null,
          requestedGradeId: 1,
          status: "Pending"
        }], []];
      }
      if (sql.includes("FROM students") && sql.includes("legal_name")) {
        return [[{ id: 4, studentNumber: "STU-2026-OLD" }], []];
      }
      throw new Error(`Unexpected SQL in rollback test: ${sql}`);
    }
  };
  const repository = createAdmissionRepository({
    async getConnection() {
      return connection;
    }
  });
  await assert.rejects(repository.decideApplication(12, {
    status: "Approved",
    admissionDate: "2026-01-02"
  }, { id: 17 }, {}), (error) => error instanceof AppError && error.code === "DUPLICATE_STUDENT");
  assert.deepEqual(calls, ["begin", "rollback"]);
});

test("approval creates the official student and commits as one transaction", async () => {
  const calls = [];
  const connection = {
    async beginTransaction() { calls.push("begin"); },
    async commit() { calls.push("commit"); },
    async rollback() { calls.push("rollback"); },
    release() {},
    async query(sql) {
      if (sql.includes("FROM registration_applications")) {
        return [[{
          id: 12,
          applicationNumber: "APP-2026-ABC123",
          applicantUserId: null,
          applicantName: "Taylor Student",
          dateOfBirth: "2012-01-02",
          gender: null,
          address: null,
          requestedGradeId: 1,
          status: "Pending"
        }], []];
      }
      if (sql.includes("FROM students") && sql.includes("legal_name")) return [[], []];
      if (sql.includes("INSERT INTO students")) return [{ insertId: 42 }, []];
      if (sql.includes("UPDATE registration_applications")) return [{ affectedRows: 1 }, []];
      if (sql.includes("INSERT INTO audit_logs")) return [{ insertId: 1 }, []];
      throw new Error(`Unexpected SQL in commit test: ${sql}`);
    }
  };
  const repository = createAdmissionRepository({
    async getConnection() {
      return connection;
    }
  });
  const result = await repository.decideApplication(12, {
    status: "Approved",
    admissionDate: "2026-01-02"
  }, { id: 17 }, {});
  assert.equal(result.student.id, 42);
  assert.equal(result.application.status, "Approved");
  assert.deepEqual(calls, ["begin", "commit"]);
});

test("admissions reviewers can see the full queue and filter by application identifiers", async () => {
  const statements = [];
  const repository = createAdmissionRepository({
    async query(sql, params) {
      statements.push({ sql, params });
      if (sql.includes("COUNT(*) AS total")) return [[{ total: 0 }], []];
      return [[], []];
    }
  });
  const result = await repository.listApplications({
    search: "Taylor",
    status: "Pending",
    limit: 10,
    offset: 0,
    actor: { id: 17, roles: [], permissions: ["admissions.review"] }
  });
  assert.equal(result.total, 0);
  assert.match(statements[0].sql, /applicant_name LIKE/);
  assert.doesNotMatch(statements[0].sql, /applicant_user_id =/);
  assert.deepEqual(statements[0].params, ["%Taylor%", "%Taylor%", "%Taylor%", "Pending", 10, 0]);
});

test("round-robin allocation preserves earlier assignments and creates a new section after capacity fills", async () => {
  const sections = [
    { id: 10, sectionName: "A", capacity: 2, status: "Open" },
    { id: 11, sectionName: "B", capacity: 2, status: "Open" }
  ];
  const allocations = [];
  const enrollmentRows = [];
  const lockedYearQueries = [];
  let nextSectionId = 12;
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(sql, params = []) {
      if (sql.includes("SELECT id FROM students WHERE id =")) return [[{ id: params[0] }], []];
      if (sql.includes("SELECT id FROM enrollments WHERE student_id")) return [[], []];
      if (sql.includes("SELECT id, status FROM academic_years")) {
        lockedYearQueries.push(sql);
        return [[{ id: 3, status: "Active" }], []];
      }
      if (sql.includes("SELECT id FROM grades")) return [[{ id: 1 }], []];
      if (sql.includes("SELECT id, section_name AS sectionName, capacity, status")) return [sections.map((section) => ({ ...section })), []];
      if (sql.includes("GROUP BY section_id")) {
        const counts = new Map();
        for (const row of enrollmentRows) counts.set(row.sectionId, (counts.get(row.sectionId) || 0) + 1);
        return [[...counts].map(([sectionId, enrolledCount]) => ({ sectionId, enrolledCount })), []];
      }
      if (sql.includes("COALESCE(MAX(allocation_order)")) {
        const total = enrollmentRows.length;
        return [[{ maxOrder: total, total }], []];
      }
      if (sql.includes("SELECT section_name AS sectionName FROM sections")) {
        return [sections.map(({ sectionName }) => ({ sectionName })), []];
      }
      if (sql.includes("INSERT INTO sections")) {
        const section = { id: nextSectionId++, sectionName: params[2], capacity: params[3], status: params[4] };
        sections.push(section);
        return [{ insertId: section.id }, []];
      }
      if (sql.includes("INSERT INTO enrollments")) {
        const row = {
          id: enrollmentRows.length + 1,
          studentId: params[0],
          academicYearId: params[1],
          gradeId: params[2],
          sectionId: params[3],
          enrollmentType: params[4],
          allocationOrder: params[5],
          allocatedAt: params[6],
          enrollmentDate: params[7],
          status: "Active"
        };
        enrollmentRows.push(row);
        allocations.push(row.sectionId);
        return [{ insertId: row.id }, []];
      }
      if (sql.includes("INSERT INTO audit_logs")) return [{ insertId: 1 }, []];
      if (sql.includes("FROM enrollments e")) {
        const row = enrollmentRows.find((item) => item.id === params[0]);
        const section = sections.find((item) => item.id === row.sectionId);
        return [[{
          id: row.id,
          studentId: row.studentId,
          studentNumber: `STU-${row.studentId}`,
          studentName: `Student ${row.studentId}`,
          academicYearId: row.academicYearId,
          academicYearName: "2026/27",
          gradeId: row.gradeId,
          gradeNumber: 9,
          sectionId: row.sectionId,
          sectionName: section.sectionName,
          enrollmentType: row.enrollmentType,
          allocationOrder: row.allocationOrder,
          allocatedAt: row.allocatedAt,
          status: row.status,
          enrollmentDate: row.enrollmentDate
        }], []];
      }
      throw new Error(`Unexpected SQL in round-robin test: ${sql}`);
    }
  };
  const repository = createAdmissionRepository({
    async getConnection() {
      return connection;
    }
  });
  for (let studentId = 1; studentId <= 5; studentId += 1) {
    await repository.createEnrollment({
      studentId,
      academicYearId: 3,
      gradeId: 1,
      enrollmentType: "New",
      enrollmentDate: "2026-09-01"
    }, { id: 17 }, {});
  }
  assert.deepEqual(allocations, [10, 11, 10, 11, 12]);
  assert.equal(sections[2].sectionName, "C");
  assert.equal(enrollmentRows[0].sectionId, 10);
  assert.equal(enrollmentRows[1].sectionId, 11);
  assert.equal(enrollmentRows[0].allocationOrder, 1);
  assert.equal(enrollmentRows[4].allocationOrder, 5);
  assert.equal(lockedYearQueries.length, 5);
  assert.ok(lockedYearQueries.every((sql) => sql.includes("FOR UPDATE")));
});
