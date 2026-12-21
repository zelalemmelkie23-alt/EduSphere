USE school_db;

ALTER TABLE timetable_entries
  ADD COLUMN period_number SMALLINT UNSIGNED NULL AFTER day_of_week,
  ADD CONSTRAINT chk_timetable_period CHECK (period_number IS NULL OR period_number BETWEEN 1 AND 20);

CREATE TABLE IF NOT EXISTS student_profile_corrections (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  student_id BIGINT UNSIGNED NOT NULL,
  requested_by BIGINT UNSIGNED NOT NULL,
  field_name VARCHAR(80) NOT NULL,
  current_value TEXT NULL,
  requested_value TEXT NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Pending',
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at TIMESTAMP NULL,
  review_note VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_profile_corrections_student_status (student_id, status, created_at),
  CONSTRAINT fk_profile_corrections_student FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE RESTRICT,
  CONSTRAINT fk_profile_corrections_requested_by FOREIGN KEY (requested_by) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_profile_corrections_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT chk_profile_correction_status CHECK (status IN ('Pending', 'Approved', 'Rejected'))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS student_documents (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  student_id BIGINT UNSIGNED NOT NULL,
  document_type VARCHAR(80) NOT NULL,
  title VARCHAR(150) NOT NULL,
  file_path VARCHAR(500) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  academic_year_id BIGINT UNSIGNED NULL,
  authorized BOOLEAN NOT NULL DEFAULT FALSE,
  uploaded_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_student_documents_student_authorized (student_id, authorized, academic_year_id),
  CONSTRAINT fk_student_documents_student FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE RESTRICT,
  CONSTRAINT fk_student_documents_year FOREIGN KEY (academic_year_id) REFERENCES academic_years (id) ON DELETE RESTRICT,
  CONSTRAINT fk_student_documents_uploader FOREIGN KEY (uploaded_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

INSERT IGNORE INTO permissions (name, module, description) VALUES
  ('timetable.manage', 'timetable', 'Create and update timetable entries and resolve schedule conflicts.'),
  ('timetable.read', 'timetable', 'View authorized timetable schedules.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r CROSS JOIN permissions p
WHERE r.name = 'Super Admin'
  AND p.name IN ('timetable.manage', 'timetable.read');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r JOIN permissions p ON p.name IN ('timetable.manage', 'timetable.read')
WHERE r.name = 'Registrar';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r JOIN permissions p ON p.name = 'timetable.read'
WHERE r.name IN ('Teacher', 'Student');

DELIMITER $$

CREATE TRIGGER trg_timetable_entries_conflict_before_insert
BEFORE INSERT ON timetable_entries
FOR EACH ROW
BEGIN
  DECLARE v_teacher_id BIGINT UNSIGNED;
  DECLARE v_section_id BIGINT UNSIGNED;
  DECLARE v_academic_year_id BIGINT UNSIGNED;
  DECLARE v_section_conflicts BIGINT UNSIGNED;
  DECLARE v_teacher_conflicts BIGINT UNSIGNED;

  SELECT ta.teacher_id, ta.section_id, ta.academic_year_id
    INTO v_teacher_id, v_section_id, v_academic_year_id
    FROM teacher_assignments ta
    WHERE ta.id = NEW.teacher_assignment_id;

  SELECT COUNT(*) INTO v_section_conflicts
  FROM timetable_entries te
  JOIN teacher_assignments ta ON ta.id = te.teacher_assignment_id
  WHERE ta.academic_year_id = v_academic_year_id
    AND ta.section_id = v_section_id
    AND te.day_of_week = NEW.day_of_week
    AND te.start_time < NEW.end_time
    AND te.end_time > NEW.start_time;

  IF v_section_conflicts > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'SECTION_TIME_CONFLICT';
  END IF;

  SELECT COUNT(*) INTO v_teacher_conflicts
  FROM timetable_entries te
  JOIN teacher_assignments ta ON ta.id = te.teacher_assignment_id
  WHERE ta.academic_year_id = v_academic_year_id
    AND ta.teacher_id = v_teacher_id
    AND te.day_of_week = NEW.day_of_week
    AND te.start_time < NEW.end_time
    AND te.end_time > NEW.start_time;

  IF v_teacher_conflicts > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'TEACHER_TIME_CONFLICT';
  END IF;
END$$

CREATE TRIGGER trg_timetable_entries_conflict_before_update
BEFORE UPDATE ON timetable_entries
FOR EACH ROW
BEGIN
  DECLARE v_teacher_id BIGINT UNSIGNED;
  DECLARE v_section_id BIGINT UNSIGNED;
  DECLARE v_academic_year_id BIGINT UNSIGNED;
  DECLARE v_section_conflicts BIGINT UNSIGNED;
  DECLARE v_teacher_conflicts BIGINT UNSIGNED;

  SELECT ta.teacher_id, ta.section_id, ta.academic_year_id
    INTO v_teacher_id, v_section_id, v_academic_year_id
    FROM teacher_assignments ta
    WHERE ta.id = NEW.teacher_assignment_id;

  SELECT COUNT(*) INTO v_section_conflicts
  FROM timetable_entries te
  JOIN teacher_assignments ta ON ta.id = te.teacher_assignment_id
  WHERE te.id <> OLD.id
    AND ta.academic_year_id = v_academic_year_id
    AND ta.section_id = v_section_id
    AND te.day_of_week = NEW.day_of_week
    AND te.start_time < NEW.end_time
    AND te.end_time > NEW.start_time;

  IF v_section_conflicts > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'SECTION_TIME_CONFLICT';
  END IF;

  SELECT COUNT(*) INTO v_teacher_conflicts
  FROM timetable_entries te
  JOIN teacher_assignments ta ON ta.id = te.teacher_assignment_id
  WHERE te.id <> OLD.id
    AND ta.academic_year_id = v_academic_year_id
    AND ta.teacher_id = v_teacher_id
    AND te.day_of_week = NEW.day_of_week
    AND te.start_time < NEW.end_time
    AND te.end_time > NEW.start_time;

  IF v_teacher_conflicts > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'TEACHER_TIME_CONFLICT';
  END IF;
END$$

DELIMITER ;
