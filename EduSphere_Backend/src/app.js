const express = require("express");
const cors = require("cors");
const config = require("./config/env");
const createHealthController = require("./controllers/healthController");
const createErrorHandler = require("./middleware/errorHandler");
const notFound = require("./middleware/notFound");
const createAuthController = require("./controllers/authController");
const createAccessController = require("./controllers/accessController");
const createAuthRepository = require("./repositories/authRepository");
const createAuthService = require("./services/authService");
const createAuthRoutes = require("./routes/v1/authRoutes");
const createAccessRoutes = require("./routes/v1/accessRoutes");
const createHealthRepository = require("./repositories/healthRepository");
const createHealthRoutes = require("./routes/v1/healthRoutes");
const createHealthService = require("./services/healthService");
const createAcademicController = require("./controllers/academicController");
const createAcademicRepository = require("./repositories/academicRepository");
const createAcademicService = require("./services/academicService");
const createAcademicRoutes = require("./routes/v1/academicRoutes");
const createAdmissionController = require("./controllers/admissionController");
const createAdmissionRepository = require("./repositories/admissionRepository");
const createAdmissionService = require("./services/admissionService");
const createAdmissionRoutes = require("./routes/v1/admissionRoutes");
const createAssessmentController = require("./controllers/assessmentController");
const createAssessmentRepository = require("./repositories/assessmentRepository");
const createAssessmentService = require("./services/assessmentService");
const createAssessmentRoutes = require("./routes/v1/assessmentRoutes");
const { createPrivateFileStore } = require("./utils/privateFileStore");
const createTimetableController = require("./controllers/timetableController");
const createTimetableRepository = require("./repositories/timetableRepository");
const createTimetableService = require("./services/timetableService");
const createTimetableRoutes = require("./routes/v1/timetableRoutes");
const createStudentPortalController = require("./controllers/studentPortalController");
const createStudentPortalRepository = require("./repositories/studentPortalRepository");
const createStudentPortalService = require("./services/studentPortalService");
const createStudentPortalRoutes = require("./routes/v1/studentPortalRoutes");

function createApp({
  database = require("./config/database"),
  authRepository,
  academicService,
  admissionService,
  assessmentService,
  timetableService,
  studentPortalService,
  privateFileStore,
  logger = console,
  appConfig = config
} = {}) {
  const app = express();
  const resolvedAuthRepository = authRepository || createAuthRepository(database);
  const authService = createAuthService(resolvedAuthRepository);
  const authController = createAuthController(authService, {
    cookieName: appConfig.sessionCookieName,
    secureCookie: appConfig.secureSessionCookie
  });
  const healthController = createHealthController(
    createHealthService(createHealthRepository(database))
  );
  const resolvedPrivateFileStore = privateFileStore
    || createPrivateFileStore(appConfig.privateDocumentDirectory || config.privateDocumentDirectory);
  const resolvedAcademicService = academicService || createAcademicService(createAcademicRepository(database));
  const academicController = createAcademicController(resolvedAcademicService);
  const resolvedAdmissionService = admissionService || createAdmissionService(
    createAdmissionRepository(database),
    resolvedPrivateFileStore
  );
  const admissionController = createAdmissionController(resolvedAdmissionService);
  const resolvedAssessmentService = assessmentService
    || createAssessmentService(createAssessmentRepository(database));
  const assessmentController = createAssessmentController(resolvedAssessmentService);
  const resolvedTimetableService = timetableService
    || createTimetableService(createTimetableRepository(database));
  const timetableController = createTimetableController(resolvedTimetableService);
  const resolvedStudentPortalService = studentPortalService
    || createStudentPortalService(createStudentPortalRepository(database));
  const studentPortalController = createStudentPortalController(resolvedStudentPortalService, resolvedPrivateFileStore);

  app.disable("x-powered-by");
  app.use(cors({ origin: appConfig.frontendOrigin, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/v1", createAuthRoutes(
    authController,
    authService,
    appConfig
  ));
  app.use("/api/v1", createAccessRoutes(
    createAccessController(authService, authController.clearSessionCookie),
    authService,
    appConfig
  ));
  app.use("/api/v1", createAdmissionRoutes(admissionController, authService, appConfig));
  app.use("/api/v1", createAcademicRoutes(academicController, authService, appConfig));
  app.use("/api/v1", createAssessmentRoutes(assessmentController, authService, appConfig));
  app.use("/api/v1", createTimetableRoutes(timetableController, authService, appConfig));
  app.use("/api/v1", createStudentPortalRoutes(studentPortalController, authService, appConfig));
  app.use("/api/v1", createHealthRoutes(healthController));
  app.get("/api/health", healthController);
  app.use(notFound);
  app.use(createErrorHandler(logger));

  return app;
}

module.exports = createApp;
