const express = require("express");
const createAuthenticate = require("../../middleware/authenticate");
const requirePermission = require("../../middleware/authorize");
const createVerifyOrigin = require("../../middleware/verifyOrigin");

function createStudentPortalRoutes(controller, authService, config) {
  const router = express.Router();
  const authenticate = createAuthenticate(authService, config.sessionCookieName);
  const verifyOrigin = createVerifyOrigin(config.frontendOrigin);
  const studentRead = requirePermission("students.read");

  router.get("/student/dashboard", authenticate, studentRead, controller.dashboard);
  router.get("/student/profile", authenticate, studentRead, controller.profile);
  router.get("/student/attendance", authenticate, studentRead, controller.attendance);
  router.get("/student/timetable", authenticate, studentRead, controller.timetable);
  router.get("/student/results", authenticate, studentRead, controller.results);
  router.get("/student/documents", authenticate, studentRead, controller.documents);
  router.get("/student/documents/:id", authenticate, studentRead, controller.downloadDocument);
  router.post("/student/profile-corrections", authenticate, verifyOrigin, studentRead, controller.createCorrection);
  return router;
}

module.exports = createStudentPortalRoutes;
