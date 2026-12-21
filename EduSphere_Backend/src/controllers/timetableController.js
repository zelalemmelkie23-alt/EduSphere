function createTimetableController(service) {
  function requestInfo(req) {
    return { ipAddress: req.ip, requestId: req.get("x-request-id")?.slice(0, 100) || null };
  }
  return {
    async listEntries(req, res) {
      const entries = await service.listEntries(req.auth, req.query);
      res.status(200).json({ data: { timetableEntries: entries } });
    },
    async createEntry(req, res) {
      const entry = await service.createEntry(req.body || {}, req.auth, requestInfo(req));
      res.status(201).json({ data: { timetableEntry: entry } });
    },
    async updateEntry(req, res) {
      const entry = await service.updateEntry(req.params.id, req.body || {}, req.auth, requestInfo(req));
      res.status(200).json({ data: { timetableEntry: entry } });
    }
  };
}

module.exports = createTimetableController;
