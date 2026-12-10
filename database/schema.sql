CREATE DATABASE IF NOT EXISTS ehsa_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE ehsa_db;

CREATE TABLE users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(100) NOT NULL UNIQUE,
  email VARCHAR(191) NULL UNIQUE,
  password_hash VARCHAR(255) NULL,
  role ENUM('ADMIN', 'STUDENT', 'INVIGILATOR') NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_users_role_active (role, is_active)
) ENGINE=InnoDB;

CREATE TABLE branches (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL UNIQUE,
  group_type ENUM('TECH', 'CORE') NOT NULL DEFAULT 'TECH',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE departments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(20) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE admins (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  employee_id VARCHAR(50) NOT NULL UNIQUE,
  department_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_admin_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_admin_department FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE invigilators (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  employee_id VARCHAR(50) NOT NULL UNIQUE,
  department_id BIGINT UNSIGNED NULL,
  contact_number VARCHAR(30) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_invigilator_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_invigilator_department FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE classes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  department_id BIGINT UNSIGNED NOT NULL,
  division VARCHAR(20) NULL,
  academic_year VARCHAR(20) NOT NULL,
  UNIQUE KEY uq_class_department (name, department_id, division, academic_year),
  CONSTRAINT fk_class_department FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE students (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  student_id VARCHAR(50) NOT NULL UNIQUE,
  roll_number VARCHAR(50) NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  gender ENUM('FEMALE', 'MALE', 'OTHER', 'PREFER_NOT_TO_SAY') NULL,
  course VARCHAR(100) NOT NULL DEFAULT 'Bachelor of Engineering',
  branch VARCHAR(100) NULL,
  branch_id BIGINT UNSIGNED NULL,
  admission_year SMALLINT UNSIGNED NOT NULL,
  academic_year VARCHAR(9) NOT NULL,
  current_year VARCHAR(20) NOT NULL,
  semester TINYINT UNSIGNED NOT NULL,
  division VARCHAR(10) NOT NULL,
  date_of_birth DATE NOT NULL,
  college_email VARCHAR(191) NOT NULL UNIQUE,
  contact_number VARCHAR(30) NOT NULL,
  address VARCHAR(255) NOT NULL DEFAULT '',
  city VARCHAR(100) NOT NULL DEFAULT '',
  state VARCHAR(100) NOT NULL DEFAULT '',
  pin_code VARCHAR(6) NOT NULL DEFAULT '',
  academic_session VARCHAR(20) NOT NULL DEFAULT '',
  college_name VARCHAR(191) NOT NULL,
  profile_photo VARCHAR(255) NOT NULL,
  account_status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  registration_status ENUM('PENDING', 'APPROVED', 'REJECTED', 'CORRECTION_REQUIRED')
    NOT NULL DEFAULT 'APPROVED',
  rejection_reason TEXT NULL,
  correction_request TEXT NULL,
  accessibility_required BOOLEAN NOT NULL DEFAULT FALSE,
  accessibility_notes TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_student_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_student_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT,
  INDEX idx_student_branch_semester (branch_id, semester),
  INDEX idx_student_name (full_name),
  INDEX idx_student_status (account_status),
  INDEX idx_student_registration_status (registration_status, created_at)
) ENGINE=InnoDB;

CREATE TABLE student_sessions (
  token_hash VARCHAR(64) PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_student_session_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  INDEX idx_student_session_expiry (expires_at)
) ENGINE=InnoDB;

CREATE TABLE registration_documents (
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
  CONSTRAINT fk_registration_document_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_registration_document_verifier FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_registration_document_status (student_id, verification_status)
) ENGINE=InnoDB;

CREATE TABLE sms_notifications (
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
  CONSTRAINT fk_sms_notification_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  UNIQUE KEY uq_sms_student_notification (student_id, notification_type),
  INDEX idx_sms_status_created (status, created_at)
) ENGINE=InnoDB;

CREATE TABLE registration_audit_logs (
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
  CONSTRAINT fk_registration_audit_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL,
  CONSTRAINT fk_registration_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_registration_audit_student_created (student_id, created_at),
  INDEX idx_registration_audit_actor (actor_user_id)
) ENGINE=InnoDB;

CREATE TABLE subjects (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  department_id BIGINT UNSIGNED NULL,
  name VARCHAR(150) NOT NULL,
  code VARCHAR(50) NOT NULL UNIQUE,
  CONSTRAINT fk_subject_department FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE examinations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  examination_type VARCHAR(50) NOT NULL,
  examination_date DATE NOT NULL,
  reporting_time TIME NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  duration_minutes INT UNSIGNED NULL,
  status ENUM('DRAFT', 'SCHEDULED', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
  seating_published BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_exam_date_status (examination_date, status)
) ENGINE=InnoDB;

CREATE TABLE exam_subjects (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  examination_id BIGINT UNSIGNED NOT NULL,
  subject_id BIGINT UNSIGNED NOT NULL,
  department_id BIGINT UNSIGNED NULL,
  class_id BIGINT UNSIGNED NULL,
  semester VARCHAR(20) NULL,
  UNIQUE KEY uq_exam_subject (examination_id, subject_id, department_id, class_id, semester),
  CONSTRAINT fk_exam_subject_exam FOREIGN KEY (examination_id) REFERENCES examinations(id) ON DELETE CASCADE,
  CONSTRAINT fk_exam_subject_subject FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE RESTRICT,
  CONSTRAINT fk_exam_subject_department FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
  CONSTRAINT fk_exam_subject_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE exam_rooms (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  room_number VARCHAR(50) NOT NULL UNIQUE,
  building VARCHAR(100) NOT NULL,
  floor VARCHAR(50) NOT NULL,
  row_count INT UNSIGNED NOT NULL,
  column_count INT UNSIGNED NOT NULL,
  capacity INT UNSIGNED NOT NULL,
  status ENUM('AVAILABLE', 'OCCUPIED', 'MAINTENANCE') NOT NULL DEFAULT 'AVAILABLE',
  INDEX idx_room_location (building, floor)
) ENGINE=InnoDB;

CREATE TABLE seats (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  room_id BIGINT UNSIGNED NOT NULL,
  seat_number VARCHAR(20) NOT NULL,
  row_number INT UNSIGNED NOT NULL,
  column_number INT UNSIGNED NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE KEY uq_room_seat (room_id, seat_number),
  UNIQUE KEY uq_room_position (room_id, row_number, column_number),
  CONSTRAINT fk_seat_room FOREIGN KEY (room_id) REFERENCES exam_rooms(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE seating_allocations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  examination_id BIGINT UNSIGNED NOT NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  room_id BIGINT UNSIGNED NOT NULL,
  seat_id BIGINT UNSIGNED NOT NULL,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  allocated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_exam_seat (examination_id, seat_id),
  UNIQUE KEY uq_exam_student (examination_id, student_id),
  CONSTRAINT fk_allocation_exam FOREIGN KEY (examination_id) REFERENCES examinations(id) ON DELETE CASCADE,
  CONSTRAINT fk_allocation_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_allocation_room FOREIGN KEY (room_id) REFERENCES exam_rooms(id) ON DELETE RESTRICT,
  CONSTRAINT fk_allocation_seat FOREIGN KEY (seat_id) REFERENCES seats(id) ON DELETE RESTRICT,
  INDEX idx_allocation_exam_published (examination_id, is_published)
) ENGINE=InnoDB;

CREATE TABLE hall_tickets (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  seating_allocation_id BIGINT UNSIGNED NOT NULL UNIQUE,
  ticket_number VARCHAR(100) NOT NULL UNIQUE,
  pdf_path VARCHAR(255) NULL,
  generated_at TIMESTAMP NULL,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT fk_ticket_allocation FOREIGN KEY (seating_allocation_id) REFERENCES seating_allocations(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE qr_tokens (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  seating_allocation_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMP NOT NULL,
  revoked_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_qr_allocation FOREIGN KEY (seating_allocation_id) REFERENCES seating_allocations(id) ON DELETE CASCADE,
  INDEX idx_qr_expiry_revoked (expires_at, revoked_at)
) ENGINE=InnoDB;

CREATE TABLE qr_scan_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  qr_token_id BIGINT UNSIGNED NULL,
  student_id BIGINT UNSIGNED NULL,
  examination_id BIGINT UNSIGNED NULL,
  invigilator_id BIGINT UNSIGNED NULL,
  scan_status ENUM('VALID', 'INVALID', 'EXPIRED', 'WRONG_EXAMINATION') NOT NULL,
  scanned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  detail VARCHAR(255) NULL,
  CONSTRAINT fk_scan_token FOREIGN KEY (qr_token_id) REFERENCES qr_tokens(id) ON DELETE SET NULL,
  CONSTRAINT fk_scan_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL,
  CONSTRAINT fk_scan_exam FOREIGN KEY (examination_id) REFERENCES examinations(id) ON DELETE SET NULL,
  CONSTRAINT fk_scan_invigilator FOREIGN KEY (invigilator_id) REFERENCES invigilators(id) ON DELETE SET NULL,
  INDEX idx_scan_student_exam (student_id, examination_id)
) ENGINE=InnoDB;

CREATE TABLE attendance (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT UNSIGNED NOT NULL,
  examination_id BIGINT UNSIGNED NOT NULL,
  room_id BIGINT UNSIGNED NULL,
  invigilator_id BIGINT UNSIGNED NULL,
  attendance_status ENUM('PRESENT', 'ABSENT') NOT NULL,
  scan_timestamp TIMESTAMP NULL,
  marked_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_attendance_student_exam (student_id, examination_id),
  CONSTRAINT fk_attendance_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_attendance_exam FOREIGN KEY (examination_id) REFERENCES examinations(id) ON DELETE CASCADE,
  CONSTRAINT fk_attendance_room FOREIGN KEY (room_id) REFERENCES exam_rooms(id) ON DELETE SET NULL,
  CONSTRAINT fk_attendance_invigilator FOREIGN KEY (invigilator_id) REFERENCES invigilators(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(150) NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notification_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_notification_user_read (user_id, is_read)
) ENGINE=InnoDB;

CREATE TABLE audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(100) NULL,
  entity_id VARCHAR(100) NULL,
  ip_address VARCHAR(45) NULL,
  details JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_audit_action_created (action, created_at)
) ENGINE=InnoDB;
