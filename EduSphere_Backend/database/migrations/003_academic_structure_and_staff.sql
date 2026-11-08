USE school_db;

INSERT IGNORE INTO permissions (name, module, description) VALUES
  ('academics.manage', 'academics', 'Create and update academic years, terms, sections, and subjects.'),
  ('teachers.manage', 'teaching', 'Manage teacher profiles and teaching assignments.'),
  ('attendance.assign', 'attendance', 'Assign and reassign attendance controllers to sections.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.name = 'Super Admin'
  AND p.name IN ('academics.manage', 'teachers.manage', 'attendance.assign');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.name IN ('academics.manage', 'teachers.manage', 'attendance.assign')
WHERE r.name = 'Registrar';

ALTER TABLE attendance_controller_assignments
  ADD COLUMN active_section_scope BIGINT UNSIGNED
    GENERATED ALWAYS AS (CASE WHEN active = TRUE THEN section_id ELSE NULL END) STORED,
  ADD UNIQUE KEY uq_active_attendance_controller_section_year (academic_year_id, active_section_scope);

ALTER TABLE teacher_assignments
  ADD COLUMN active_subject_scope BIGINT UNSIGNED
    GENERATED ALWAYS AS (CASE WHEN status = 'Active' THEN subject_id ELSE NULL END) STORED,
  ADD UNIQUE KEY uq_active_teacher_subject_section_year (section_id, academic_year_id, active_subject_scope);

DELIMITER $$

CREATE TRIGGER trg_terms_year_dates_before_insert
BEFORE INSERT ON terms
FOR EACH ROW
BEGIN
  DECLARE v_year_start DATE;
  DECLARE v_year_end DATE;
  DECLARE v_year_status VARCHAR(20);
  SELECT start_date, end_date, status INTO v_year_start, v_year_end, v_year_status
    FROM academic_years WHERE id = NEW.academic_year_id FOR UPDATE;
  IF v_year_status = 'Closed' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Terms cannot be added to a closed academic year';
  END IF;
  IF NEW.start_date < v_year_start OR NEW.end_date > v_year_end THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Term dates must fall within the academic year';
  END IF;
END$$

CREATE TRIGGER trg_terms_year_dates_before_update
BEFORE UPDATE ON terms
FOR EACH ROW
BEGIN
  DECLARE v_year_start DATE;
  DECLARE v_year_end DATE;
  DECLARE v_year_status VARCHAR(20);
  SELECT start_date, end_date, status INTO v_year_start, v_year_end, v_year_status
    FROM academic_years WHERE id = NEW.academic_year_id FOR UPDATE;
  IF v_year_status = 'Closed' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Terms cannot be updated in a closed academic year';
  END IF;
  IF NEW.start_date < v_year_start OR NEW.end_date > v_year_end THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Term dates must fall within the academic year';
  END IF;
END$$

CREATE TRIGGER trg_academic_year_terms_before_update
BEFORE UPDATE ON academic_years
FOR EACH ROW
BEGIN
  DECLARE v_outside_term_count BIGINT UNSIGNED;
  SELECT COUNT(*) INTO v_outside_term_count
    FROM terms
    WHERE academic_year_id = OLD.id
      AND (start_date < NEW.start_date OR end_date > NEW.end_date);
  IF v_outside_term_count > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Academic year dates cannot exclude existing terms';
  END IF;
END$$

CREATE TRIGGER trg_sections_capacity_before_update
BEFORE UPDATE ON sections
FOR EACH ROW
BEGIN
  DECLARE v_enrollment_count BIGINT UNSIGNED;
  IF NEW.capacity < OLD.capacity THEN
    SELECT COUNT(*) INTO v_enrollment_count
      FROM enrollments
      WHERE section_id = OLD.id
        AND academic_year_id = OLD.academic_year_id
        AND status IN ('Active', 'Repeated');
    IF NEW.capacity < v_enrollment_count THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Section capacity cannot be lower than active enrollment';
    END IF;
  END IF;
END$$

CREATE TRIGGER trg_enrollments_capacity_before_insert
BEFORE INSERT ON enrollments
FOR EACH ROW
BEGIN
  DECLARE v_capacity SMALLINT UNSIGNED;
  DECLARE v_enrollment_count BIGINT UNSIGNED;
  IF NEW.status IN ('Active', 'Repeated') THEN
    SELECT capacity INTO v_capacity
      FROM sections
      WHERE id = NEW.section_id AND academic_year_id = NEW.academic_year_id
      FOR UPDATE;
    SELECT COUNT(*) INTO v_enrollment_count
      FROM enrollments
      WHERE section_id = NEW.section_id
        AND academic_year_id = NEW.academic_year_id
        AND status IN ('Active', 'Repeated');
    IF v_capacity IS NOT NULL AND v_enrollment_count >= v_capacity THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Section capacity has been reached';
    END IF;
  END IF;
END$$

CREATE TRIGGER trg_enrollments_capacity_before_update
BEFORE UPDATE ON enrollments
FOR EACH ROW
BEGIN
  DECLARE v_capacity SMALLINT UNSIGNED;
  DECLARE v_enrollment_count BIGINT UNSIGNED;
  IF NEW.status IN ('Active', 'Repeated')
    AND (OLD.status NOT IN ('Active', 'Repeated')
      OR NEW.section_id <> OLD.section_id
      OR NEW.academic_year_id <> OLD.academic_year_id) THEN
    SELECT capacity INTO v_capacity
      FROM sections
      WHERE id = NEW.section_id AND academic_year_id = NEW.academic_year_id
      FOR UPDATE;
    SELECT COUNT(*) INTO v_enrollment_count
      FROM enrollments
      WHERE section_id = NEW.section_id
        AND academic_year_id = NEW.academic_year_id
        AND status IN ('Active', 'Repeated')
        AND id <> OLD.id;
    IF v_capacity IS NOT NULL AND v_enrollment_count >= v_capacity THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Section capacity has been reached';
    END IF;
  END IF;
END$$

DELIMITER ;
