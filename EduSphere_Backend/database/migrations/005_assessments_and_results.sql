USE school_db;

INSERT IGNORE INTO permissions (name, module, description) VALUES
  ('results.review', 'assessments', 'Review and approve or return submitted results.'),
  ('results.publish', 'assessments', 'Publish approved student results.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.name IN ('results.review', 'results.publish')
WHERE r.name = 'Super Admin';

ALTER TABLE grading_schemes
  ADD COLUMN term_id BIGINT UNSIGNED NULL AFTER academic_year_id,
  ADD COLUMN active_year_scope BIGINT UNSIGNED
    GENERATED ALWAYS AS (CASE WHEN status = 'Active' THEN academic_year_id ELSE NULL END) STORED,
  ADD COLUMN active_grade_scope BIGINT UNSIGNED
    GENERATED ALWAYS AS (CASE WHEN status = 'Active' THEN grade_id ELSE NULL END) STORED,
  ADD COLUMN active_subject_scope BIGINT UNSIGNED
    GENERATED ALWAYS AS (CASE WHEN status = 'Active' THEN subject_id ELSE NULL END) STORED,
  ADD COLUMN active_term_scope BIGINT UNSIGNED
    GENERATED ALWAYS AS (CASE WHEN status = 'Active' THEN term_id ELSE NULL END) STORED,
  DROP INDEX uq_grading_scheme_scope,
  ADD UNIQUE KEY uq_grading_scheme_scope
    (academic_year_id, grade_id, subject_id, term_id, name),
  ADD KEY idx_grading_schemes_term_scope (academic_year_id, grade_id, subject_id, term_id),
  ADD UNIQUE KEY uq_active_grading_scheme_scope
    (active_year_scope, active_grade_scope, active_subject_scope, active_term_scope),
  ADD CONSTRAINT fk_grading_schemes_term
    FOREIGN KEY (term_id) REFERENCES terms (id) ON DELETE RESTRICT;

ALTER TABLE assessment_categories
  ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE AFTER weight_percentage;

ALTER TABLE assessments
  ADD COLUMN created_by BIGINT UNSIGNED NULL AFTER assessment_date,
  ADD CONSTRAINT fk_assessments_created_by
    FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL;

ALTER TABLE subject_results
  MODIFY COLUMN weighted_score DECIMAL(33,30) NULL,
  ADD COLUMN grading_scheme_id BIGINT UNSIGNED NULL AFTER term_id,
  ADD CONSTRAINT fk_subject_results_scheme
    FOREIGN KEY (grading_scheme_id) REFERENCES grading_schemes (id) ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS mark_change_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  mark_id BIGINT UNSIGNED NOT NULL,
  assessment_id BIGINT UNSIGNED NOT NULL,
  enrollment_id BIGINT UNSIGNED NOT NULL,
  old_score DECIMAL(7,2) NOT NULL,
  new_score DECIMAL(7,2) NOT NULL,
  old_status VARCHAR(20) NOT NULL,
  new_status VARCHAR(20) NOT NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  change_reason VARCHAR(1000) NULL,
  result_was_published BOOLEAN NOT NULL DEFAULT FALSE,
  previous_published_at TIMESTAMP NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_mark_change_history_mark (mark_id, changed_at),
  CONSTRAINT fk_mark_change_history_mark FOREIGN KEY (mark_id) REFERENCES marks (id) ON DELETE RESTRICT,
  CONSTRAINT fk_mark_change_history_assessment FOREIGN KEY (assessment_id) REFERENCES assessments (id) ON DELETE RESTRICT,
  CONSTRAINT fk_mark_change_history_enrollment FOREIGN KEY (enrollment_id) REFERENCES enrollments (id) ON DELETE RESTRICT,
  CONSTRAINT fk_mark_change_history_actor FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS subject_result_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  subject_result_id BIGINT UNSIGNED NOT NULL,
  from_status VARCHAR(20) NULL,
  to_status VARCHAR(20) NOT NULL,
  old_weighted_score DECIMAL(33,30) NULL,
  new_weighted_score DECIMAL(33,30) NULL,
  actor_user_id BIGINT UNSIGNED NOT NULL,
  action VARCHAR(40) NOT NULL,
  reason VARCHAR(1000) NULL,
  previous_published_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_subject_result_history_result (subject_result_id, created_at),
  CONSTRAINT fk_subject_result_history_result
    FOREIGN KEY (subject_result_id) REFERENCES subject_results (id) ON DELETE RESTRICT,
  CONSTRAINT fk_subject_result_history_actor
    FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB;

DELIMITER $$

CREATE TRIGGER trg_grading_scheme_scope_before_insert
BEFORE INSERT ON grading_schemes
FOR EACH ROW
BEGIN
  DECLARE v_term_year_id BIGINT UNSIGNED;
  DECLARE v_year_status VARCHAR(20);
  SELECT tm.academic_year_id, ay.status INTO v_term_year_id, v_year_status
    FROM terms tm JOIN academic_years ay ON ay.id = tm.academic_year_id
    WHERE tm.id = NEW.term_id;
  IF v_term_year_id <> NEW.academic_year_id OR v_year_status = 'Closed' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Grading scheme term must belong to an open academic year';
  END IF;
END$$

CREATE TRIGGER trg_grading_scheme_scope_before_update
BEFORE UPDATE ON grading_schemes
FOR EACH ROW
BEGIN
  DECLARE v_term_year_id BIGINT UNSIGNED;
  DECLARE v_year_status VARCHAR(20);
  DECLARE v_active_weight DECIMAL(8,2);
  DECLARE v_active_categories BIGINT UNSIGNED;
  IF NEW.academic_year_id <> OLD.academic_year_id OR NEW.term_id <> OLD.term_id
    OR NEW.status = 'Active' THEN
    SELECT tm.academic_year_id, ay.status INTO v_term_year_id, v_year_status
      FROM terms tm JOIN academic_years ay ON ay.id = tm.academic_year_id
      WHERE tm.id = NEW.term_id;
    IF v_term_year_id <> NEW.academic_year_id
      OR (NEW.status = 'Active' AND v_year_status = 'Closed') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Grading scheme term must belong to an open academic year';
    END IF;
  END IF;
  IF NEW.status = 'Active' AND OLD.status <> 'Active' THEN
    SELECT COALESCE(SUM(weight_percentage), 0),
           SUM(CASE WHEN is_active = TRUE THEN 1 ELSE 0 END)
      INTO v_active_weight, v_active_categories
      FROM assessment_categories WHERE grading_scheme_id = OLD.id AND is_active = TRUE;
    IF v_active_weight <> 100 OR v_active_categories = 0 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Active grading scheme category weights must total 100 percent';
    END IF;
  END IF;
END$$

CREATE TRIGGER trg_assessment_scope_before_insert
BEFORE INSERT ON assessments
FOR EACH ROW
BEGIN
  DECLARE v_year_id BIGINT UNSIGNED;
  DECLARE v_grade_id BIGINT UNSIGNED;
  DECLARE v_subject_id BIGINT UNSIGNED;
  DECLARE v_term_year_id BIGINT UNSIGNED;
  DECLARE v_scheme_year_id BIGINT UNSIGNED;
  DECLARE v_scheme_grade_id BIGINT UNSIGNED;
  DECLARE v_scheme_subject_id BIGINT UNSIGNED;
  DECLARE v_scheme_term_id BIGINT UNSIGNED;
  SELECT ta.academic_year_id, s.grade_id, ta.subject_id
    INTO v_year_id, v_grade_id, v_subject_id
    FROM teacher_assignments ta
    JOIN sections s ON s.id = ta.section_id
    WHERE ta.id = NEW.teacher_assignment_id AND ta.status = 'Active';
  SELECT academic_year_id INTO v_term_year_id FROM terms WHERE id = NEW.term_id;
  SELECT gs.academic_year_id, gs.grade_id, gs.subject_id, gs.term_id
    INTO v_scheme_year_id, v_scheme_grade_id, v_scheme_subject_id, v_scheme_term_id
    FROM assessment_categories ac
    JOIN grading_schemes gs ON gs.id = ac.grading_scheme_id
    WHERE ac.id = NEW.category_id AND ac.is_active = TRUE AND gs.status = 'Active';
  IF v_year_id IS NULL OR v_term_year_id <> v_year_id
    OR v_scheme_year_id <> v_year_id OR v_scheme_grade_id <> v_grade_id
    OR v_scheme_subject_id <> v_subject_id OR v_scheme_term_id <> NEW.term_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Assessment scope does not match its assignment, category, and term';
  END IF;
END$$

CREATE TRIGGER trg_assessment_scope_before_update
BEFORE UPDATE ON assessments
FOR EACH ROW
BEGIN
  DECLARE v_year_id BIGINT UNSIGNED;
  DECLARE v_grade_id BIGINT UNSIGNED;
  DECLARE v_subject_id BIGINT UNSIGNED;
  DECLARE v_term_year_id BIGINT UNSIGNED;
  DECLARE v_scheme_year_id BIGINT UNSIGNED;
  DECLARE v_scheme_grade_id BIGINT UNSIGNED;
  DECLARE v_scheme_subject_id BIGINT UNSIGNED;
  DECLARE v_scheme_term_id BIGINT UNSIGNED;
  SELECT ta.academic_year_id, s.grade_id, ta.subject_id
    INTO v_year_id, v_grade_id, v_subject_id
    FROM teacher_assignments ta
    JOIN sections s ON s.id = ta.section_id
    WHERE ta.id = NEW.teacher_assignment_id AND ta.status = 'Active';
  SELECT academic_year_id INTO v_term_year_id FROM terms WHERE id = NEW.term_id;
  SELECT gs.academic_year_id, gs.grade_id, gs.subject_id, gs.term_id
    INTO v_scheme_year_id, v_scheme_grade_id, v_scheme_subject_id, v_scheme_term_id
    FROM assessment_categories ac
    JOIN grading_schemes gs ON gs.id = ac.grading_scheme_id
    WHERE ac.id = NEW.category_id AND ac.is_active = TRUE AND gs.status = 'Active';
  IF v_year_id IS NULL OR v_term_year_id <> v_year_id
    OR v_scheme_year_id <> v_year_id OR v_scheme_grade_id <> v_grade_id
    OR v_scheme_subject_id <> v_subject_id OR v_scheme_term_id <> NEW.term_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Assessment scope does not match its assignment, category, and term';
  END IF;
END$$

CREATE TRIGGER trg_marks_scope_before_insert
BEFORE INSERT ON marks
FOR EACH ROW
BEGIN
  DECLARE v_max_score DECIMAL(7,2);
  DECLARE v_enrollment_section_id BIGINT UNSIGNED;
  DECLARE v_enrollment_year_id BIGINT UNSIGNED;
  DECLARE v_assignment_section_id BIGINT UNSIGNED;
  DECLARE v_assignment_year_id BIGINT UNSIGNED;
  SELECT a.max_score, ta.section_id, ta.academic_year_id
    INTO v_max_score, v_assignment_section_id, v_assignment_year_id
    FROM assessments a
    JOIN teacher_assignments ta ON ta.id = a.teacher_assignment_id
    WHERE a.id = NEW.assessment_id;
  SELECT section_id, academic_year_id
    INTO v_enrollment_section_id, v_enrollment_year_id
    FROM enrollments WHERE id = NEW.enrollment_id;
  IF NEW.score < 0 OR NEW.score > v_max_score
    OR v_enrollment_section_id <> v_assignment_section_id
    OR v_enrollment_year_id <> v_assignment_year_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Mark is outside the assessment or enrollment scope';
  END IF;
END$$

CREATE TRIGGER trg_marks_scope_before_update
BEFORE UPDATE ON marks
FOR EACH ROW
BEGIN
  DECLARE v_max_score DECIMAL(7,2);
  DECLARE v_enrollment_section_id BIGINT UNSIGNED;
  DECLARE v_enrollment_year_id BIGINT UNSIGNED;
  DECLARE v_assignment_section_id BIGINT UNSIGNED;
  DECLARE v_assignment_year_id BIGINT UNSIGNED;
  SELECT a.max_score, ta.section_id, ta.academic_year_id
    INTO v_max_score, v_assignment_section_id, v_assignment_year_id
    FROM assessments a
    JOIN teacher_assignments ta ON ta.id = a.teacher_assignment_id
    WHERE a.id = NEW.assessment_id;
  SELECT section_id, academic_year_id
    INTO v_enrollment_section_id, v_enrollment_year_id
    FROM enrollments WHERE id = NEW.enrollment_id;
  IF NEW.score < 0 OR NEW.score > v_max_score
    OR v_enrollment_section_id <> v_assignment_section_id
    OR v_enrollment_year_id <> v_assignment_year_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Mark is outside the assessment or enrollment scope';
  END IF;
END$$

CREATE TRIGGER trg_subject_result_scope_before_insert
BEFORE INSERT ON subject_results
FOR EACH ROW
BEGIN
  DECLARE v_enrollment_year_id BIGINT UNSIGNED;
  DECLARE v_enrollment_grade_id BIGINT UNSIGNED;
  DECLARE v_enrollment_section_id BIGINT UNSIGNED;
  DECLARE v_assignment_year_id BIGINT UNSIGNED;
  DECLARE v_assignment_grade_id BIGINT UNSIGNED;
  DECLARE v_assignment_section_id BIGINT UNSIGNED;
  DECLARE v_assignment_subject_id BIGINT UNSIGNED;
  DECLARE v_term_year_id BIGINT UNSIGNED;
  DECLARE v_scheme_year_id BIGINT UNSIGNED;
  DECLARE v_scheme_grade_id BIGINT UNSIGNED;
  DECLARE v_scheme_subject_id BIGINT UNSIGNED;
  DECLARE v_scheme_term_id BIGINT UNSIGNED;
  SELECT academic_year_id, grade_id, section_id
    INTO v_enrollment_year_id, v_enrollment_grade_id, v_enrollment_section_id
    FROM enrollments WHERE id = NEW.enrollment_id;
  SELECT ta.academic_year_id, s.grade_id, ta.section_id, ta.subject_id
    INTO v_assignment_year_id, v_assignment_grade_id, v_assignment_section_id, v_assignment_subject_id
    FROM teacher_assignments ta JOIN sections s ON s.id = ta.section_id
    WHERE ta.id = NEW.teacher_assignment_id;
  SELECT academic_year_id INTO v_term_year_id FROM terms WHERE id = NEW.term_id;
  SELECT academic_year_id, grade_id, subject_id, term_id
    INTO v_scheme_year_id, v_scheme_grade_id, v_scheme_subject_id, v_scheme_term_id
    FROM grading_schemes WHERE id = NEW.grading_scheme_id;
  IF v_enrollment_year_id <> v_assignment_year_id
    OR v_enrollment_section_id <> v_assignment_section_id
    OR v_enrollment_grade_id <> v_assignment_grade_id
    OR v_term_year_id <> v_assignment_year_id
    OR v_scheme_year_id <> v_assignment_year_id
    OR v_scheme_grade_id <> v_enrollment_grade_id
    OR v_scheme_subject_id <> v_assignment_subject_id
    OR v_scheme_term_id <> NEW.term_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Result scope does not match its enrollment, assignment, term, and grading scheme';
  END IF;
  IF NEW.status = 'Published'
    AND (NEW.reviewed_by IS NULL OR NEW.reviewed_at IS NULL
      OR NEW.published_at IS NULL OR NEW.weighted_score IS NULL) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A result must be calculated and approved before publication';
  END IF;
  IF NEW.status = 'Published' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A result must be approved before publication';
  END IF;
END$$

CREATE TRIGGER trg_subject_result_scope_before_update
BEFORE UPDATE ON subject_results
FOR EACH ROW
BEGIN
  DECLARE v_enrollment_year_id BIGINT UNSIGNED;
  DECLARE v_enrollment_grade_id BIGINT UNSIGNED;
  DECLARE v_enrollment_section_id BIGINT UNSIGNED;
  DECLARE v_assignment_year_id BIGINT UNSIGNED;
  DECLARE v_assignment_grade_id BIGINT UNSIGNED;
  DECLARE v_assignment_section_id BIGINT UNSIGNED;
  DECLARE v_assignment_subject_id BIGINT UNSIGNED;
  DECLARE v_term_year_id BIGINT UNSIGNED;
  DECLARE v_scheme_year_id BIGINT UNSIGNED;
  DECLARE v_scheme_grade_id BIGINT UNSIGNED;
  DECLARE v_scheme_subject_id BIGINT UNSIGNED;
  DECLARE v_scheme_term_id BIGINT UNSIGNED;
  SELECT academic_year_id, grade_id, section_id
    INTO v_enrollment_year_id, v_enrollment_grade_id, v_enrollment_section_id
    FROM enrollments WHERE id = NEW.enrollment_id;
  SELECT ta.academic_year_id, s.grade_id, ta.section_id, ta.subject_id
    INTO v_assignment_year_id, v_assignment_grade_id, v_assignment_section_id, v_assignment_subject_id
    FROM teacher_assignments ta JOIN sections s ON s.id = ta.section_id
    WHERE ta.id = NEW.teacher_assignment_id;
  SELECT academic_year_id INTO v_term_year_id FROM terms WHERE id = NEW.term_id;
  SELECT academic_year_id, grade_id, subject_id, term_id
    INTO v_scheme_year_id, v_scheme_grade_id, v_scheme_subject_id, v_scheme_term_id
    FROM grading_schemes WHERE id = NEW.grading_scheme_id;
  IF v_enrollment_year_id <> v_assignment_year_id
    OR v_enrollment_section_id <> v_assignment_section_id
    OR v_enrollment_grade_id <> v_assignment_grade_id
    OR v_term_year_id <> v_assignment_year_id
    OR v_scheme_year_id <> v_assignment_year_id
    OR v_scheme_grade_id <> v_enrollment_grade_id
    OR v_scheme_subject_id <> v_assignment_subject_id
    OR v_scheme_term_id <> NEW.term_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Result scope does not match its enrollment, assignment, term, and grading scheme';
  END IF;
  IF NEW.status = 'Published'
    AND (NEW.reviewed_by IS NULL OR NEW.reviewed_at IS NULL
      OR NEW.published_at IS NULL OR NEW.weighted_score IS NULL) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A result must be calculated and approved before publication';
  END IF;
  IF NEW.status = 'Approved' AND (NEW.reviewed_by IS NULL OR NEW.reviewed_at IS NULL) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A result must have a reviewer before approval';
  END IF;
  IF NEW.status = 'Published' AND OLD.status <> 'Approved' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A result must be approved before publication';
  END IF;
END$$

CREATE TRIGGER trg_active_scheme_categories_before_insert
BEFORE INSERT ON assessment_categories
FOR EACH ROW
BEGIN
  DECLARE v_scheme_status VARCHAR(20);
  SELECT status INTO v_scheme_status FROM grading_schemes WHERE id = NEW.grading_scheme_id;
  IF v_scheme_status <> 'Draft' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Categories can only be changed on draft grading schemes';
  END IF;
END$$

CREATE TRIGGER trg_active_scheme_categories_before_update
BEFORE UPDATE ON assessment_categories
FOR EACH ROW
BEGIN
  DECLARE v_scheme_status VARCHAR(20);
  SELECT status INTO v_scheme_status FROM grading_schemes WHERE id = OLD.grading_scheme_id;
  IF v_scheme_status <> 'Draft' OR NEW.grading_scheme_id <> OLD.grading_scheme_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Categories can only be changed on draft grading schemes';
  END IF;
END$$

DELIMITER ;
