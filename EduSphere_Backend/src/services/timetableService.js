const AppError = require("../errors/AppError");

function positiveInteger(value, label) {
  if (!/^[1-9]\d*$/.test(String(value))) throw new AppError(400, "INVALID_INPUT", `${label} must be a positive integer.`);
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new AppError(400, "INVALID_INPUT", `${label} must be a positive integer.`);
  return number;
}

function timeValue(value, label) {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new AppError(400, "INVALID_TIME", `${label} must use HH:mm format.`);
  }
  return value;
}

function createTimetableService(repository) {
  function normalizeInput(input) {
    const dayOfWeek = positiveInteger(input.dayOfWeek, "Day of week");
    if (dayOfWeek > 7) throw new AppError(400, "INVALID_DAY_OF_WEEK", "Day of week must be between 1 and 7.");
    const periodNumber = positiveInteger(input.periodNumber, "Period number");
    if (periodNumber > 20) throw new AppError(400, "INVALID_PERIOD", "Period number must be between 1 and 20.");
    const startTime = timeValue(input.startTime, "Start time");
    const endTime = timeValue(input.endTime, "End time");
    if (endTime <= startTime) throw new AppError(400, "INVALID_TIME_RANGE", "End time must be later than start time.");
    const room = input.room === undefined || input.room === null ? null : String(input.room).trim();
    if (room && room.length > 50) throw new AppError(400, "INVALID_ROOM", "Room must be no more than 50 characters.");
    return { dayOfWeek, periodNumber, startTime, endTime, room: room || null };
  }

  return {
    async listEntries(actor, filters) {
      return repository.listEntries(actor, {
        academicYearId: filters.academicYearId ? positiveInteger(filters.academicYearId, "Academic year ID") : null,
        sectionId: filters.sectionId ? positiveInteger(filters.sectionId, "Section ID") : null,
        dayOfWeek: filters.dayOfWeek ? positiveInteger(filters.dayOfWeek, "Day of week") : null
      });
    },
    async createEntry(input, actor, request) {
      const normalized = normalizeInput(input);
      normalized.teacherAssignmentId = positiveInteger(input.teacherAssignmentId, "Teacher assignment ID");
      return repository.createEntry(normalized, actor, request);
    },
    async updateEntry(id, input, actor, request) {
      return repository.updateEntry(
        positiveInteger(id, "Timetable entry ID"),
        normalizeInput(input),
        actor,
        request
      );
    }
  };
}

module.exports = createTimetableService;
