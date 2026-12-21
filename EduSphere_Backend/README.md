# EduSphere backend

See the repository [README](../README.md) for complete setup, migration, test,
and production build instructions.

## API

- `GET /api/v1/health` checks the API and MySQL connection.
- `POST /api/v1/auth/register` creates an inactive, roleless account (passwords
  must be at least six characters);
  `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`,
  and `POST /api/v1/auth/change-password` implement cookie-based sessions.
- `/api/v1/users`, `/api/v1/roles`, `/api/v1/permissions`, and
  `/api/v1/audit-logs` enforce backend permissions.
- Approving a pending account requires assigning one or more existing roles
  and activating it in the same `PATCH /api/v1/users/:id` request. The
  `user_roles` rows record the acting administrator and assignment timestamp.
- Academic setup is available under `/api/v1/academic-years`, `/terms`,
  `/grades`, `/sections`, and `/subjects`.
- Teacher profiles and their separate teaching and attendance assignments are
  available under `/api/v1/teachers`, `/teacher-assignments`, and
  `/attendance-controller-assignments`.
- Assessment and results APIs include `/grading-schemes`,
  `/assessment-categories`, `/assessments`, `/teacher-assignments/:id/terms/:termId/submit`,
  `/results`, `/results/:id/approve`, `/results/:id/return`,
  `/results/:id/publish`, `/results/:id/history`, and `/student/results`.
- Teachers can read or change marks only within their active teaching
  assignments. Result review and publication require separate permissions;
  migration 005 grants both to Super Admin only. Students receive only their
  own published results.
- Apply migration 005 after migrations 001–004. Import
  `postman/phase6_assessments_results.postman_collection.json` for unauthorized
  and invalid-mark API checks.
- Apply migration 006 after migration 005 to add timetable period numbers,
  student profile correction requests, student documents, and timetable
  permissions. Import
  `postman/phase7_timetable_student_portal.postman_collection.json` for
  timetable and student-access API checks.
- Official result rounding, missing-mark treatment, averages, and rankings are
  deliberately deferred. Incomplete mark sets cannot be submitted, and
  published subject results remain high precision without official rounding.
- Errors use `{ "error": { "code", "message", "details?" } }`; `details` is
  included for incomplete-result submissions.
- `GET /api/health` remains as a compatibility alias; new API routes belong
  under `/api/v1`.

## Layers

- `src/routes/` — versioned HTTP route definitions.
- `src/controllers/` — HTTP request/response handling.
- `src/services/` — application/domain operations.
- `src/repositories/` — database access.
- `src/config/` — environment and MySQL pool configuration.
- `src/middleware/` — not-found and centralized error handling.
- `database/migrations/` — MySQL schema migrations.

Apply migrations 001–006 in order. Bootstrap the first administrator in an
interactive terminal with `npm run bootstrap:super-admin`; the command refuses
to run after an active Super Admin has been created. Import
`postman/phase2_auth_rbac.postman_collection.json` and
`postman/phase3_academic_staff.postman_collection.json` and
`postman/phase6_assessments_results.postman_collection.json` and
`postman/phase7_timetable_student_portal.postman_collection.json` to exercise the APIs.
