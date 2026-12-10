-- Migration 0001: Normalize student branch names into a dedicated branches table.
USE ehsa_db;

CREATE TABLE IF NOT EXISTS branches (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

INSERT IGNORE INTO branches (code, name)
VALUES
  ('CSE', 'Computer Science and Engineering'),
  ('AIML', 'Artificial Intelligence and Machine Learning'),
  ('IT', 'Information Technology'),
  ('DS', 'Data Science'),
  ('ENTC', 'Electronics and Telecommunication Engineering'),
  ('EE', 'Electrical Engineering'),
  ('ME', 'Mechanical Engineering'),
  ('CE', 'Civil Engineering');

ALTER TABLE students
  ADD COLUMN IF NOT EXISTS branch_id BIGINT UNSIGNED NULL AFTER full_name;

UPDATE students AS s
JOIN branches AS b ON b.name = s.branch
SET s.branch_id = b.id
WHERE s.branch_id IS NULL;

SET @student_branch_fk_exists = (
  SELECT COUNT(*)
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'students'
    AND CONSTRAINT_NAME = 'fk_student_branch'
);
SET @student_branch_fk_sql = IF(
  @student_branch_fk_exists = 0,
  'ALTER TABLE students ADD CONSTRAINT fk_student_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT',
  'SELECT 1'
);
PREPARE student_branch_fk_statement FROM @student_branch_fk_sql;
EXECUTE student_branch_fk_statement;
DEALLOCATE PREPARE student_branch_fk_statement;
