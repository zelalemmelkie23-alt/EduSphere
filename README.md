# EduSphere Smart School Management System

EduSphere is a school management system for a single high school serving Grades
9–12. The supplied SRS and SDD are in [documentation/](./documentation/).
Phases 2–4 implement authentication, access control, academic configuration,
admissions, student records, enrollment, and role-aware navigation; other school
workflows remain incomplete.

## Project layout

- `EduSphere_frontend/` — Vue 3, Vite, Vue Router, public landing page and role-aware workspaces.
- `EduSphere_Backend/` — Express API, layered health check and MySQL access.
- `EduSphere_Backend/database/migrations/` — versioned MySQL migration scripts.
- `documentation/` — supplied SRS and SDD.

The backend separates HTTP routes/controllers, services, repositories, and
infrastructure/configuration. Business workflows should be implemented in
services, with database access confined to repositories.

## Requirements

- Node.js 22.18 or newer (the frontend Vite configuration specifies its engine
  requirement).
- MySQL 8 or newer, reachable from the backend machine.
- npm (bundled with Node.js).

## Local setup

### 1. Configure MySQL and environment

Copy the backend environment example:

```powershell
Copy-Item EduSphere_Backend\.env.example EduSphere_Backend\.env
```

Set `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` in
`EduSphere_Backend\.env` for a least-privilege application account. The current
example uses port `3036`; change it if your MySQL server listens elsewhere.
Do not commit `.env` or put real credentials in source control.

Apply these migrations in order to your MySQL server using an administrative
account (for example, open and execute them in MySQL Workbench):

1. [`001_initial_schema.sql`](./EduSphere_Backend/database/migrations/001_initial_schema.sql)
   creates `school_db`, the school tables, Grades 9–12, and built-in roles.
2. [`002_authentication_and_rbac.sql`](./EduSphere_Backend/database/migrations/002_authentication_and_rbac.sql)
   adds server-side sessions and seeds Phase 2 permissions and role grants.
3. [`003_academic_structure_and_staff.sql`](./EduSphere_Backend/database/migrations/003_academic_structure_and_staff.sql)
   adds Phase 3 configuration permissions, term-date checks, section capacity
   enforcement, and one active attendance controller per section/year.
4. [`004_admissions_enrollment.sql`](./EduSphere_Backend/database/migrations/004_admissions_enrollment.sql)
   adds application tracking credentials, supporting-document metadata,
   student/application linkage, enrollment type and allocation timestamps,
   section-transfer history, and Registrar/Student permissions.
5. [`005_assessments_and_results.sql`](./EduSphere_Backend/database/migrations/005_assessments_and_results.sql)
   adds term-scoped grading schemes, category activity, assessment creation
   metadata, mark/result correction history, scope constraints, and separate
   result-review and publication permissions.

Then grant the configured application account only the privileges it needs on
that database. Migrations do not create database credentials or a default
administrator.

### 2. Install dependencies

In PowerShell, from the repository root:

```powershell
Push-Location EduSphere_Backend
npm ci
Pop-Location

Push-Location EduSphere_frontend
npm ci
Pop-Location
```

### 3. Bootstrap the first Super Admin

After applying the schema migrations and configuring the backend `.env`, run
`npm run bootstrap:super-admin` from `EduSphere_Backend` in an interactive
terminal. It securely prompts for the initial account credentials and refuses
to create another initial administrator when an active Super Admin exists.
Additional Super Admin accounts are created through the authorized API.

### 4. Run development servers

Use two terminals from the repository root.

Backend:

```powershell
Set-Location EduSphere_Backend
npm run dev
```

Frontend:

```powershell
Set-Location EduSphere_frontend
npm run dev
```

Open `http://localhost:5173/` for the public EduSphere home page. Users can
sign in at `/login` or request an account at `/signup`; passwords must be at
least six characters. New registrations remain inactive and roleless until a
Super Admin reviews the request, assigns one or more roles, and approves it in
the User Management workspace. Pending accounts cannot sign in or access
protected workspaces. Existing built-in roles and permissions determine access
after approval. Visit `http://localhost:5173/health` for the standalone
connectivity page.

Authentication uses an eight-hour opaque server-side session. The browser
receives only an `HttpOnly`, `SameSite=Strict` cookie, marked `Secure` in
production. Do not expose the API without HTTPS in production. Login attempts
are rate-limited, and login, account, role, permission, and logout events are
written to `audit_logs`.

To change the browser API target, set `VITE_API_URL` in
`EduSphere_frontend\.env` (copy it from `.env.example`). Set `FRONTEND_ORIGIN`
and `PORT` in the backend `.env` when your local frontend origin or API port
differs from the example.

## Phase 2 APIs and Postman

Authentication endpoints include public `POST /api/v1/auth/register` (creates
an account without roles), `POST /api/v1/auth/login`,
`POST /api/v1/auth/logout`, `GET /api/v1/auth/me`, and
`POST /api/v1/auth/change-password`. Registration requires a password of at
least six characters and creates an inactive account without roles. User
administration uses
`GET/POST /api/v1/users`, `PATCH /api/v1/users/:id`, and
`POST /api/v1/users/:id/password`. Role and permission endpoints include
`GET/POST /api/v1/roles`, `PATCH /api/v1/roles/:id`,
`PUT /api/v1/roles/:id/permissions`, and `GET/POST /api/v1/permissions`.
`GET /api/v1/audit-logs` is permission-protected. Management operations enforce
permissions on the backend; hiding frontend navigation is not an authorization
control. Approving a pending account requires `PATCH /api/v1/users/:id` with
`isActive: true` and one or more existing `roleIds`; the role assignment and
activation are committed together, recording the acting administrator in
`user_roles.assigned_by` and the database assignment time in
`user_roles.assigned_at`.

Phase 3 academic setup endpoints are `GET/POST /api/v1/academic-years`,
`PATCH /api/v1/academic-years/:id`, `GET/POST /api/v1/terms`,
`PATCH /api/v1/terms/:id`, `GET /api/v1/grades`, `GET/POST /api/v1/sections`,
`PATCH /api/v1/sections/:id`, and `GET/POST /api/v1/subjects` with
`PATCH /api/v1/subjects/:id`. Staff endpoints include
`GET /api/v1/teacher-accounts`, `/api/v1/teachers`,
`/api/v1/teacher-assignments`, and
`/api/v1/attendance-controller-assignments`; each supports `GET`, while
profiles and assignments support `POST` and scoped `PATCH` operations. List
endpoints accept `search`, `limit`, `offset`, and resource-specific filters.
Configuration changes are audited. Academic years, terms, sections, subjects,
teacher profiles, teaching assignments, and attendance-controller assignments
require their corresponding management permissions.

## Phase 4 admissions and enrollment

Public applicants can use `GET /api/v1/admission-grades`,
`POST /api/v1/applications` (multipart upload), and
`POST /api/v1/applications/track`. The submission response includes a
one-time 256-bit tracking code; save it securely because it is not returned
again. Supporting documents are restricted to PDF, JPEG, or PNG, are limited
to 5 MB each and five files per application, and are stored under the backend's
private `private_uploads/` directory by default. Set
`PRIVATE_DOCUMENT_DIRECTORY` to use another non-public location.

Authenticated endpoints provide Registrar application review and approval,
protected document retrieval, direct student registration, student search and
updates, year-specific enrollment, and section transfer. Approval creates the
official student and optional initial enrollment in one database transaction.
Backend permissions and record ownership are enforced independently of the
frontend route guards. Section allocation follows the project owner's
confirmed rule: confirmed-order round-robin across sections, skipping full
sections without reshuffling existing allocations.

## Phase 6 assessments and results

Apply migration 005 after migration 004. `GET/POST /api/v1/grading-schemes`
and `/grading-schemes/:id/categories` configure per-year, grade, term, and
subject schemes; active category weights must total 100%. Teachers create
`POST /api/v1/assessments` only within their teaching assignments and enter
marks through `PUT /api/v1/assessments/:id/marks`. Submit a complete assignment
and term with
`POST /api/v1/teacher-assignments/:id/terms/:termId/submit`.

Reviewers use `GET /api/v1/results`, `POST /api/v1/results/:id/approve` or
`/return`, and publishers use `/results/:id/publish`. Correction history is
available to reviewers at `/results/:id/history`. Students retrieve only their
own published results at `GET /api/v1/student/results`; the page supports
printing/downloading a report card.

The configured calculation uses category earned/possible percentages and
percentage weights, retaining high precision without official rounding.
Incomplete mark sets block submission. Official rounding, missing-mark
treatment, averages, rankings, tie handling, and pass/promotion thresholds
remain deferred; no policy defaults are applied.

Import
[`phase6_assessments_results.postman_collection.json`](./EduSphere_Backend/postman/phase6_assessments_results.postman_collection.json)
for authorization and invalid-mark requests. Set a test teacher's credentials
and assessment/enrollment identifiers before running authenticated requests.

Import
[`phase4_admissions_enrollment.postman_collection.json`](./EduSphere_Backend/postman/phase4_admissions_enrollment.postman_collection.json)
and run it against a test database after applying migration 004. Set
`adminEmail` and `adminPassword`, and choose a local PDF/JPEG/PNG file for the
multipart submission request. The collection creates a roleless test account,
checks the forbidden decision response, approves the application, and verifies
protected document and enrollment APIs.

Import
[`phase3_academic_staff.postman_collection.json`](./EduSphere_Backend/postman/phase3_academic_staff.postman_collection.json)
in Postman to exercise Phase 3. Set `adminEmail` and `adminPassword`; the
collection creates a test teacher account, so run it against a test database.

Import
[`phase2_auth_rbac.postman_collection.json`](./EduSphere_Backend/postman/phase2_auth_rbac.postman_collection.json)
in Postman, set `baseUrl`, `adminEmail`, and `adminPassword`, and run requests in
order. Postman retains the session cookie automatically.

## Tests and production builds

Backend tests (database-independent API, validation, authentication, and health tests):

```powershell
Set-Location EduSphere_Backend
npm test
```

Build and locally preview the frontend production bundle:

```powershell
Set-Location EduSphere_frontend
npm run build
npm run preview
```

For production, run the API with `npm start` in `EduSphere_Backend` and serve
the frontend `dist/` output through the deployment's static server or reverse
proxy. Configure production environment variables and HTTPS at deployment;
Vite's preview server is for local verification, not production hosting.

## Current scope and decisions

Phases 2–4 implement authentication/access control, academic configuration,
admissions, student records, and enrollment workflows. Assessment/mark entry,
weighted subject-result review, publication, and student report cards are
implemented in Phase 6. Other SRS modules remain incomplete; do not expose the
application as a complete production school system.

Remaining policy decisions in the SRS/SDD include official result rounding,
missing-mark treatment, averages/rankings and tie handling, grading/promotion
thresholds, attendance correction policy, school calendar, and section
naming/capacity exceptions. Until approved, incomplete results cannot be
submitted, official rounding and rankings are not applied, and no pass,
letter-grade, or promotion thresholds are inferred. The SRS requires round-robin section
allocation while the SDD illustrates fill-first allocation; the project owner
confirmed round-robin for this implementation. The sample MySQL port is
`3036`; confirm that it matches the intended local server.

The existing schema should not yet be treated as a final SRS/SDD
reconciliation. For example, the SRS grading-scheme scope differs from the
SDD's subject-based scheme, and some summary/audit/transfer field names and
status values differ. Migration 004 is additive; if migration 001 has already
been applied to a shared database, preserve it and make future corrections in
a new migration.
