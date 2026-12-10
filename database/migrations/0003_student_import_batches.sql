CREATE TABLE student_import_batches (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(255) NOT NULL,
  imported_by VARCHAR(254) NOT NULL,
  total_records INT UNSIGNED NOT NULL,
  imported_count INT UNSIGNED NOT NULL,
  duplicate_count INT UNSIGNED NOT NULL,
  failed_count INT UNSIGNED NOT NULL,
  error_report JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_student_import_created (created_at)
) ENGINE=InnoDB;
