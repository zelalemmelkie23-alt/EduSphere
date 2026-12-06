USE school_db;

ALTER TABLE registration_applications
  ADD COLUMN gender VARCHAR(20) NULL AFTER date_of_birth,
  ADD COLUMN address TEXT NULL AFTER gender,
  ADD COLUMN status_access_hash CHAR(64) NULL AFTER review_notes;

ALTER TABLE application_documents
  ADD COLUMN file_size BIGINT UNSIGNED NULL AFTER mime_type,
  ADD COLUMN sha256 CHAR(64) NULL AFTER file_size;

ALTER TABLE students
  ADD COLUMN registration_application_id BIGINT UNSIGNED NULL AFTER user_id,
  ADD UNIQUE KEY uq_students_application (registration_application_id),
  ADD CONSTRAINT fk_students_application
    FOREIGN KEY (registration_application_id)
    REFERENCES registration_applications (id) ON DELETE RESTRICT;

ALTER TABLE enrollments
  ADD COLUMN enrollment_type VARCHAR(20) NOT NULL DEFAULT 'New' AFTER grade_id,
  ADD COLUMN allocated_at TIMESTAMP NULL AFTER allocation_order,
  ADD UNIQUE KEY uq_enrollments_year_grade_order
    (academic_year_id, grade_id, allocation_order),
  ADD CONSTRAINT chk_enrollments_type
    CHECK (enrollment_type IN ('New', 'Returning', 'Repeated', 'Transfer'));

CREATE TABLE IF NOT EXISTS enrollment_section_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  enrollment_id BIGINT UNSIGNED NOT NULL,
  previous_section_id BIGINT UNSIGNED NOT NULL,
  new_section_id BIGINT UNSIGNED NOT NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  request_id VARCHAR(100) NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_enrollment_section_history_enrollment (enrollment_id, changed_at),
  CONSTRAINT fk_enrollment_section_history_enrollment
    FOREIGN KEY (enrollment_id) REFERENCES enrollments (id) ON DELETE RESTRICT,
  CONSTRAINT fk_enrollment_section_history_previous_section
    FOREIGN KEY (previous_section_id) REFERENCES sections (id) ON DELETE RESTRICT,
  CONSTRAINT fk_enrollment_section_history_new_section
    FOREIGN KEY (new_section_id) REFERENCES sections (id) ON DELETE RESTRICT,
  CONSTRAINT fk_enrollment_section_history_actor
    FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB;

INSERT IGNORE INTO permissions (name, module, description) VALUES
  ('admissions.review', 'admissions', 'Review applications and record admission decisions.'),
  ('students.manage', 'students', 'Create and update official student records.'),
  ('students.link-account', 'students', 'Link an authorized student account to an official record.'),
  ('enrollments.read', 'enrollments', 'View enrollment records within the permitted student scope.'),
  ('enrollments.manage', 'enrollments', 'Create and transfer year-specific enrollments.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.name = 'Super Admin';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.name IN (
  'admissions.review',
  'students.manage',
  'students.link-account',
  'enrollments.read',
  'enrollments.manage'
)
WHERE r.name = 'Registrar';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.name IN ('students.read', 'enrollments.read')
WHERE r.name = 'Student';
