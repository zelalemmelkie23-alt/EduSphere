const express = require("express");
const multer = require("multer");
const createAuthenticate = require("../../middleware/authenticate");
const requirePermission = require("../../middleware/authorize");
const createSubmissionRateLimit = require("../../middleware/submissionRateLimit");
const createVerifyOrigin = require("../../middleware/verifyOrigin");
const AppError = require("../../errors/AppError");

function requireAnyPermission(...permissions) {
  return function authorizeAny(req, res, next) {
    if (req.auth.roles.includes("Super Admin") || permissions.some((permission) => req.auth.permissions.includes(permission))) {
      return next();
    }
    return next(new AppError(403, "FORBIDDEN", "You do not have permission to perform this action."));
  };
}

function createAdmissionRoutes(controller, authService, config) {
  const router = express.Router();
  const authenticate = createAuthenticate(authService, config.sessionCookieName);
  const optionalAuthenticate = createAuthenticate(authService, config.sessionCookieName, { optional: true });
  const verifyOrigin = createVerifyOrigin(config.frontendOrigin);
  const submitRateLimit = createSubmissionRateLimit();
  const admissionsReview = requirePermission("admissions.review");
  const studentsRead = requireAnyPermission("students.read", "students.manage");
  const studentsManage = requirePermission("students.manage");
  const enrollmentsRead = requireAnyPermission("enrollments.read", "enrollments.manage");
  const enrollmentsManage = requirePermission("enrollments.manage");
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 5, fields: 12, fieldSize: 6000 }
  }).array("documents", 5);

  router.get("/admission-grades", controller.listGrades);
  router.get("/admission-academic-years", authenticate, requireAnyPermission("admissions.read", "admissions.review", "students.manage"), controller.listAcademicYears);

  router.post("/applications", verifyOrigin, optionalAuthenticate, submitRateLimit, (req, res, next) => {
    upload(req, res, (error) => {
      if (error) return next(error);
      next();
    });
  }, controller.submitApplication);
  router.post("/applications/track", verifyOrigin, controller.trackApplication);
  router.get("/applications", authenticate, controller.listApplications);
  router.get("/applications/:id", authenticate, controller.getApplication);
  router.post("/applications/:id/decision", authenticate, verifyOrigin, admissionsReview, controller.decideApplication);
  router.get("/application-documents/:id", optionalAuthenticate, controller.getDocument);

  router.get("/students", authenticate, studentsRead, controller.listStudents);
  router.post("/students", authenticate, verifyOrigin, studentsManage, controller.createDirectStudent);
  router.get("/students/:id", authenticate, studentsRead, controller.getStudent);
  router.patch("/students/:id", authenticate, verifyOrigin, studentsManage, controller.updateStudent);

  router.get("/enrollments", authenticate, enrollmentsRead, controller.listEnrollments);
  router.post("/enrollments", authenticate, verifyOrigin, enrollmentsManage, controller.createEnrollment);
  router.post("/enrollments/:id/transfer-section", authenticate, verifyOrigin, enrollmentsManage, controller.transferSection);

  return router;
}

module.exports = createAdmissionRoutes;
