const express = require("express");
const createAuthenticate = require("../../middleware/authenticate");
const requirePermission = require("../../middleware/authorize");
const createVerifyOrigin = require("../../middleware/verifyOrigin");
const AppError = require("../../errors/AppError");

function requireAnyPermission(...permissions) {
  return function authorizeAny(req, res, next) {
    if (req.auth.roles.includes("Super Admin")
      || permissions.some((permission) => req.auth.permissions.includes(permission))) {
      return next();
    }
    return next(new AppError(403, "FORBIDDEN", "You do not have permission to perform this action."));
  };
}

function createAssessmentRoutes(controller, authService, config) {
  const router = express.Router();
  const authenticate = createAuthenticate(authService, config.sessionCookieName);
  const verifyOrigin = createVerifyOrigin(config.frontendOrigin);
  const assessmentAccess = requireAnyPermission("assessments.read", "results.review");
  const schemeRead = requireAnyPermission("assessments.read", "results.review");
  const assignmentRead = requireAnyPermission("assessments.read", "teachers.manage");
  const resultRead = requireAnyPermission("assessments.read", "results.review", "results.publish");
  const resultReview = requirePermission("results.review");
  const resultPublish = requirePermission("results.publish");
  const studentRead = requirePermission("students.read");

  router.get("/grading-schemes", authenticate, schemeRead, controller.listGradingSchemes);
  router.post("/grading-schemes", authenticate, verifyOrigin, resultReview, controller.createGradingScheme);
  router.patch("/grading-schemes/:id", authenticate, verifyOrigin, resultReview, controller.updateGradingScheme);
  router.get("/grading-schemes/:id/categories", authenticate, schemeRead, controller.listCategories);
  router.post("/grading-schemes/:id/categories", authenticate, verifyOrigin, resultReview, controller.createCategory);
  router.patch("/assessment-categories/:id", authenticate, verifyOrigin, resultReview, controller.updateCategory);

  router.get("/assessment-assignments", authenticate, assignmentRead, controller.listAssignments);
  router.get("/assessments", authenticate, assessmentAccess, controller.listAssessments);
  router.post("/assessments", authenticate, verifyOrigin, requirePermission("assessments.read"), controller.createAssessment);
  router.get("/assessments/:id/marks", authenticate, assessmentAccess, controller.listAssessmentMarks);
  router.put("/assessments/:id/marks", authenticate, verifyOrigin, requirePermission("assessments.read"), controller.saveMarks);
  router.post(
    "/teacher-assignments/:assignmentId/terms/:termId/submit",
    authenticate,
    verifyOrigin,
    requirePermission("assessments.read"),
    controller.submitResults
  );

  router.get("/results", authenticate, resultRead, controller.listResults);
  router.post("/results/:id/approve", authenticate, verifyOrigin, resultReview, controller.approveResult);
  router.post("/results/:id/return", authenticate, verifyOrigin, resultReview, controller.returnResult);
  router.post("/results/:id/publish", authenticate, verifyOrigin, resultPublish, controller.publishResult);
  router.get("/results/:id/history", authenticate, resultReview, controller.resultHistory);
  router.get("/student/results", authenticate, studentRead, controller.studentResults);

  return router;
}

module.exports = createAssessmentRoutes;
