const express = require("express");
const createAuthenticate = require("../../middleware/authenticate");
const requirePermission = require("../../middleware/authorize");
const createVerifyOrigin = require("../../middleware/verifyOrigin");

function requireAnyPermission(...permissions) {
  return function authorizeAny(req, res, next) {
    if (req.auth.roles.includes("Super Admin") || permissions.some((permission) => req.auth.permissions.includes(permission))) {
      return next();
    }
    return requirePermission(permissions[0])(req, res, next);
  };
}

function createAcademicRoutes(controller, authService, config) {
  const router = express.Router();
  const authenticate = createAuthenticate(authService, config.sessionCookieName);
  const verifyOrigin = createVerifyOrigin(config.frontendOrigin);
  const academicRead = requireAnyPermission("academics.read", "academics.manage");
  const academicManage = requirePermission("academics.manage");
  const teacherRead = requireAnyPermission("teaching.read", "teachers.manage");
  const teacherProfileRead = requireAnyPermission("teachers.manage", "attendance.assign");
  const teacherManage = requirePermission("teachers.manage");
  const attendanceRead = requireAnyPermission("attendance.read", "attendance.assign");
  const attendanceAssign = requirePermission("attendance.assign");

  router.get("/academic-years", authenticate, academicRead, controller.lists.academicYears);
  router.post("/academic-years", authenticate, verifyOrigin, academicManage, controller.createAcademicYear);
  router.patch("/academic-years/:id", authenticate, verifyOrigin, academicManage, controller.updateAcademicYear);

  router.get("/terms", authenticate, academicRead, controller.lists.terms);
  router.post("/terms", authenticate, verifyOrigin, academicManage, controller.createTerm);
  router.patch("/terms/:id", authenticate, verifyOrigin, academicManage, controller.updateTerm);

  router.get("/grades", authenticate, academicRead, controller.lists.grades);

  router.get("/sections", authenticate, academicRead, controller.lists.sections);
  router.post("/sections", authenticate, verifyOrigin, academicManage, controller.createSection);
  router.patch("/sections/:id", authenticate, verifyOrigin, academicManage, controller.updateSection);

  router.get("/subjects", authenticate, academicRead, controller.lists.subjects);
  router.post("/subjects", authenticate, verifyOrigin, academicManage, controller.createSubject);
  router.patch("/subjects/:id", authenticate, verifyOrigin, academicManage, controller.updateSubject);

  router.get("/teachers", authenticate, teacherProfileRead, controller.lists.teachers);
  router.get("/teacher-accounts", authenticate, teacherManage, controller.listTeacherAccounts);
  router.post("/teachers", authenticate, verifyOrigin, teacherManage, controller.createTeacher);
  router.patch("/teachers/:id", authenticate, verifyOrigin, teacherManage, controller.updateTeacher);

  router.get("/teacher-assignments", authenticate, teacherRead, controller.lists.teacherAssignments);
  router.post("/teacher-assignments", authenticate, verifyOrigin, teacherManage, controller.createTeacherAssignment);
  router.patch("/teacher-assignments/:id", authenticate, verifyOrigin, teacherManage, controller.updateTeacherAssignment);

  router.get("/attendance-controller-assignments", authenticate, attendanceRead, controller.lists.attendanceAssignments);
  router.post("/attendance-controller-assignments", authenticate, verifyOrigin, attendanceAssign, controller.createAttendanceAssignment);
  router.patch("/attendance-controller-assignments/:id", authenticate, verifyOrigin, attendanceAssign, controller.updateAttendanceAssignment);

  return router;
}

module.exports = createAcademicRoutes;
