-- Apply after 0001_normalize_student_branches.sql.
-- Existing students are retained and treated as approved accounts.
USE ehsa_db;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email VARCHAR(191) NULL UNIQUE;

ALTER TABLE branches
  ADD COLUMN IF NOT EXISTS group_type ENUM('TECH', 'CORE') NOT NULL DEFAULT 'TECH';

ALTER TABLE students
  MODIFY COLUMN branch VARCHAR(100) NULL,
  ADD COLUMN IF NOT EXISTS gender ENUM('FEMALE', 'MALE', 'OTHER', 'PREFER_NOT_TO_SAY') NULL,
  ADD COLUMN IF NOT EXISTS course VARCHAR(100) NOT NULL DEFAULT 'Bachelor of Engineering',
  ADD COLUMN IF NOT EXISTS address VARCHAR(255) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS city VARCHAR(100) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS state VARCHAR(100) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pin_code VARCHAR(6) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS academic_session VARCHAR(20) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS registration_status
    ENUM('PENDING', 'APPROVED', 'REJECTED', 'CORRECTION_REQUIRED')
    NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS correction_request TEXT NULL,
  ADD COLUMN IF NOT EXISTS accessibility_required BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS accessibility_notes TEXT NULL;

SET @registration_index_exists = (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'students'
    AND INDEX_NAME = 'idx_student_registration_status'
);
SET @registration_index_sql = IF(
  @registration_index_exists = 0,
  'CREATE INDEX idx_student_registration_status ON students (registration_status, created_at)',
  'SELECT 1'
);
PREPARE registration_index_statement FROM @registration_index_sql;
EXECUTE registration_index_statement;
DEALLOCATE PREPARE registration_index_statement;

CREATE TABLE IF NOT EXISTS student_sessions (
  token_hash VARCHAR(64) PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_student_session_student
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  INDEX idx_student_session_expiry (expires_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS registration_documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  document_type VARCHAR(50) NOT NULL DEFAULT 'SUPPORTING',
  original_filename VARCHAR(255) NOT NULL,
  storage_path VARCHAR(255) NOT NULL UNIQUE,
  mime_type VARCHAR(100) NOT NULL,
  file_size INT UNSIGNED NOT NULL,
  verification_status ENUM('PENDING', 'VERIFIED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  verification_note TEXT NULL,
  verified_by BIGINT UNSIGNED NULL,
  verified_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_registration_document_student
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_registration_document_verifier
    FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_registration_document_status (student_id, verification_status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sms_notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  notification_type VARCHAR(50) NOT NULL,
  provider VARCHAR(30) NOT NULL DEFAULT 'MSG91',
  recipient_number VARCHAR(20) NOT NULL,
  provider_message_id VARCHAR(100) NULL UNIQUE,
  status ENUM('PENDING', 'SENT', 'DELIVERED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  attempt_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  retryable BOOLEAN NOT NULL DEFAULT FALSE,
  last_error TEXT NULL,
  last_attempt_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_sms_notification_student
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  UNIQUE KEY uq_sms_student_notification (student_id, notification_type),
  INDEX idx_sms_status_created (status, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS registration_audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  action VARCHAR(60) NOT NULL,
  from_status VARCHAR(30) NULL,
  to_status VARCHAR(30) NULL,
  notes TEXT NULL,
  ip_address VARCHAR(45) NULL,
  details JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_registration_audit_student
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL,
  CONSTRAINT fk_registration_audit_actor
    FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_registration_audit_student_created (student_id, created_at),
  INDEX idx_registration_audit_actor (actor_user_id)
) ENGINE=InnoDB;
