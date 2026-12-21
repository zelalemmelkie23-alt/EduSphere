const express = require("express");
const createAuthenticate = require("../../middleware/authenticate");
const requirePermission = require("../../middleware/authorize");
const createVerifyOrigin = require("../../middleware/verifyOrigin");
const AppError = require("../../errors/AppError");

function createTimetableRoutes(controller, authService, config) {
  const router = express.Router();
  const authenticate = createAuthenticate(authService, config.sessionCookieName);
  const verifyOrigin = createVerifyOrigin(config.frontendOrigin);
  const timetableRead = requirePermission("timetable.read");
  function timetableManage(req, res, next) {
    if (req.auth.roles.includes("Super Admin")
      || req.auth.permissions.includes("timetable.manage")
      || req.auth.permissions.includes("academics.manage")) return next();
    return next(new AppError(403, "FORBIDDEN", "You do not have permission to manage timetables."));
  }

  router.get("/timetable", authenticate, timetableRead, controller.listEntries);
  router.post("/timetable", authenticate, verifyOrigin, timetableManage, controller.createEntry);
  router.patch("/timetable/:id", authenticate, verifyOrigin, timetableManage, controller.updateEntry);
  return router;
}

module.exports = createTimetableRoutes;
