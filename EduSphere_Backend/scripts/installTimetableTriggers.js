const fs = require("node:fs");
const path = require("node:path");
require("../src/config/env");
const database = require("../src/config/database");

async function main() {
  const migrationPath = path.join(__dirname, "..", "database", "migrations", "006_timetable_student_portal.sql");
  const migration = fs.readFileSync(migrationPath, "utf8");
  const triggerBodies = migration
    .split("$$")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("CREATE TRIGGER"));

  await database.query("DROP TRIGGER IF EXISTS trg_timetable_entries_conflict_before_insert");
  await database.query("DROP TRIGGER IF EXISTS trg_timetable_entries_conflict_before_update");
  for (const trigger of triggerBodies) {
    await database.query(trigger);
  }
  console.log(`Installed ${triggerBodies.length} timetable conflict triggers.`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => database.end());
