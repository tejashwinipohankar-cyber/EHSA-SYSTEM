"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes
} = require("node:crypto");

const DEVELOPMENT_QR_SECRET = "ehsa-dev-qr-hmac-secret-change-in-production";

function getQrSecret(override) {
  if (typeof override === "string" && override) return override;
  if (process.env.QR_SECRET_KEY) return process.env.QR_SECRET_KEY;
  const envFile = path.resolve(__dirname, "..", ".env");
  if (fs.existsSync(envFile)) {
    const line = fs.readFileSync(envFile, "utf8")
      .split(/\r?\n/)
      .find(function (entry) { return /^\s*QR_SECRET_KEY\s*=/.test(entry); });
    if (line) {
      const value = line.replace(/^\s*QR_SECRET_KEY\s*=\s*/, "").trim();
      const unquoted = value.replace(/^(['"])(.*)\1$/, "$2");
      if (unquoted) return unquoted;
    }
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("QR_SECRET_KEY must be set in production.");
  }
  return DEVELOPMENT_QR_SECRET;
}

function hashQrToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function validateQrSecret(override) {
  getQrSecret(override);
}

function encryptQrToken(token, secret) {
  const key = createHash("sha256").update(getQrSecret(secret)).digest();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final()
  ]);
  return [
    "v1",
    nonce.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url")
  ].join(".");
}

function decryptQrToken(ciphertext, secret) {
  const parts = String(ciphertext || "").split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("The stored QR ticket cannot be decoded.");
  }
  const key = createHash("sha256").update(getQrSecret(secret)).digest();
  const nonce = Buffer.from(parts[1], "base64url");
  const tag = Buffer.from(parts[2], "base64url");
  const encrypted = Buffer.from(parts[3], "base64url");
  if (nonce.length !== 12 || tag.length !== 16 || encrypted.length === 0) {
    throw new Error("The stored QR ticket cannot be decoded.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(encrypted),
    decipher.final()
  ]).toString("utf8");
}

function ticketExpiry(examDate, endTime) {
  const end = Date.parse(String(examDate) + "T" + String(endTime) + ":00+05:30");
  return Number.isFinite(end)
    ? new Date(end + 24 * 60 * 60 * 1000).toISOString()
    : null;
}

function backupBeforePortalUpgrade(database, resolvedPath) {
  const table = database.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='examinations'"
  ).get();
  if (!table) return false;

  const columns = database.prepare("PRAGMA table_info(examinations)").all();
  const hasMaximumMarks = columns.some(function (column) {
    return column.name === "max_marks";
  });
  const examinationCount = database.prepare(
    "SELECT COUNT(*) AS count FROM examinations"
  ).get().count;
  if (hasMaximumMarks && examinationCount > 0) return false;

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  let backupPath = resolvedPath + ".before-portal-upgrade-" + timestamp + ".bak";
  let suffix = 1;
  while (fs.existsSync(backupPath)) {
    backupPath = resolvedPath + ".before-portal-upgrade-" + timestamp +
      "-" + suffix + ".bak";
    suffix += 1;
  }
  const sqlPath = "'" + backupPath.replace(/'/g, "''") + "'";
  database.exec("VACUUM INTO " + sqlPath);
  return true;
}

function backupLegacyAdminDatabase(database, resolvedPath) {
  const adminsTable = database.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'admins'"
  ).get();
  if (!adminsTable) return false;

  const columns = database.prepare("PRAGMA table_info(admins)").all();
  if (columns.some(function (column) { return column.name === "role"; })) return false;

  const backupPath = resolvedPath + ".pre-admin-roles.bak";
  if (!fs.existsSync(backupPath)) {
    const sqlPath = "'" + backupPath.replace(/'/g, "''") + "'";
    database.exec("VACUUM INTO " + sqlPath);
  }
  return true;
}

function openDatabase(databasePath, options) {
  const resolvedPath = path.resolve(databasePath);
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

  const database = new DatabaseSync(resolvedPath);
  backupLegacyAdminDatabase(database, resolvedPath);
  backupBeforePortalUpgrade(database, resolvedPath);
  database.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      disabled_at TEXT,
      full_name TEXT,
      staff_id TEXT,
      designation TEXT,
      college_name TEXT,
      mobile_number TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE'
        CHECK (status IN ('PENDING', 'ACTIVE', 'REJECTED', 'SUSPENDED')),
      role TEXT NOT NULL DEFAULT 'CO_ADMIN'
        CHECK (role IN ('MAIN_ADMIN', 'CO_ADMIN')),
      permissions TEXT NOT NULL DEFAULT '[]',
      reviewed_by INTEGER REFERENCES admins(id),
      reviewed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS admin_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      target_admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS admin_sessions_expiry
      ON admin_sessions(expires_at);

    CREATE TABLE IF NOT EXISTS students (
      student_id TEXT PRIMARY KEY,
      roll_number TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT,
      branch TEXT,
      class_year TEXT,
      division TEXT,
      semester TEXT,
      academic_year TEXT,
      college_name TEXT,
      photo_path TEXT,
      status TEXT NOT NULL DEFAULT 'Active',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS student_sessions (
      token_hash TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS student_sessions_expiry
      ON student_sessions(expires_at);

    CREATE TABLE IF NOT EXISTS examinations (
      exam_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      subject TEXT NOT NULL,
      subject_code TEXT,
      max_marks INTEGER NOT NULL DEFAULT 10 CHECK(max_marks > 0),
      exam_date TEXT NOT NULL,
      reporting_time TEXT,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      branch TEXT NOT NULL,
      semester TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Scheduled',
      seating_published INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      seating_mode TEXT NOT NULL DEFAULT 'PAIRED'
    );

    CREATE TABLE IF NOT EXISTS rooms (
      room_id TEXT PRIMARY KEY,
      building TEXT NOT NULL,
      floor TEXT NOT NULL,
      rows INTEGER NOT NULL,
      columns INTEGER NOT NULL,
      capacity INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Available',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invigilators (
      employee_id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      department TEXT NOT NULL,
      contact TEXT NOT NULL,
      exam_id TEXT,
      room_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS seating_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
      room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
      plan_id INTEGER REFERENCES seating_plans(id) ON DELETE SET NULL,
      seat_number TEXT NOT NULL,
      row_number INTEGER NOT NULL,
      column_number INTEGER NOT NULL,
      is_published INTEGER NOT NULL DEFAULT 0,
      ticket_number TEXT NOT NULL UNIQUE,
      qr_token TEXT NOT NULL UNIQUE,
      qr_token_ciphertext TEXT,
      qr_expires_at TEXT,
      generated_at TEXT NOT NULL,
      UNIQUE(plan_id, student_id),
      UNIQUE(plan_id, room_id, seat_number)
    );

    CREATE INDEX IF NOT EXISTS seating_exam_idx
      ON seating_allocations(exam_id, is_published);

    CREATE TABLE IF NOT EXISTS qr_scan_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id TEXT,
      student_id TEXT,
      room_id TEXT,
      seat_number TEXT,
      ticket_number TEXT,
      scan_status TEXT NOT NULL,
      detail TEXT,
      scanned_by TEXT,
      scanned_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
      room_id TEXT,
      seat_number TEXT,
      attendance_status TEXT NOT NULL DEFAULT 'PRESENT',
      marked_by TEXT,
      marked_at TEXT NOT NULL,
      UNIQUE(exam_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS seating_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT'
        CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUPERSEDED')),
      branch_sequence TEXT NOT NULL DEFAULT 'MIXED',
      created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      published_at TEXT,
      UNIQUE(exam_id, version)
    );

    CREATE TABLE IF NOT EXISTS exam_branch_pairings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
      technical_branch TEXT NOT NULL,
      core_branch TEXT NOT NULL,
      priority INTEGER NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE(exam_id, priority),
      UNIQUE(exam_id, technical_branch, core_branch)
    );

    CREATE TABLE IF NOT EXISTS pending_pairing_students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id INTEGER NOT NULL REFERENCES seating_plans(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
      roll_number TEXT NOT NULL,
      full_name TEXT NOT NULL,
      branch_code TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(plan_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS invigilator_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT NOT NULL REFERENCES invigilators(employee_id) ON DELETE CASCADE,
      exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
      room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE(employee_id, exam_id, room_id)
    );

    CREATE TABLE IF NOT EXISTS examination_halls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
      room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
      assigned_at TEXT NOT NULL,
      UNIQUE(exam_id, room_id)
    );

    CREATE TABLE IF NOT EXISTS notices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'NOTICE',
      is_published INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_password_reset_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
  `);

  const missingAdminColumns = {
    full_name: "TEXT",
    staff_id: "TEXT",
    designation: "TEXT",
    college_name: "TEXT",
    mobile_number: "TEXT",
    status: "TEXT NOT NULL DEFAULT 'ACTIVE'",
    role: "TEXT NOT NULL DEFAULT 'CO_ADMIN'",
    permissions: "TEXT NOT NULL DEFAULT '[]'",
    reviewed_by: "INTEGER REFERENCES admins(id)",
    reviewed_at: "TEXT"
  };
  let migrationStarted = false;
  try {
    database.exec("BEGIN IMMEDIATE");
    migrationStarted = true;
    const adminColumns = new Set(
      database.prepare("PRAGMA table_info(admins)").all().map(function (column) {
        return column.name;
      })
    );
    const operationColumns = {
      examinations: {
        max_marks: "INTEGER NOT NULL DEFAULT 10 CHECK(max_marks > 0)",
        exam_type: "TEXT NOT NULL DEFAULT 'SESSIONAL'",
        seating_mode: "TEXT NOT NULL DEFAULT 'PAIRED'",
        academic_year: "TEXT NOT NULL DEFAULT '2026-27'",
        session: "TEXT NOT NULL DEFAULT 'MORNING'",
        branch: "TEXT NOT NULL DEFAULT 'All'",
        semester: "TEXT NOT NULL DEFAULT '1'",
        status: "TEXT NOT NULL DEFAULT 'Draft'"
      },
      rooms: {
        hall_code: "TEXT",
        hall_name: "TEXT",
        benches_per_row: "INTEGER NOT NULL DEFAULT 1",
        seats_per_bench: "INTEGER NOT NULL DEFAULT 2",
        floor_code: "TEXT",
        hall_number: "INTEGER",
        accessible_seats: "INTEGER NOT NULL DEFAULT 0",
        is_active: "INTEGER NOT NULL DEFAULT 1"
      },
      invigilators: {
        is_active: "INTEGER NOT NULL DEFAULT 1"
      },
      seating_allocations: {
        plan_id: "INTEGER REFERENCES seating_plans(id) ON DELETE SET NULL",
        qr_token_ciphertext: "TEXT",
        qr_expires_at: "TEXT"
      }
    };
    let addedSeatingModeColumn = false;
    let addedBenchesPerRowColumn = false;
    for (const [tableName, columns] of Object.entries(operationColumns)) {
      const tableColumns = new Set(
        database.prepare("PRAGMA table_info(" + tableName + ")").all().map(function (column) {
          return column.name;
        })
      );
      for (const [name, definition] of Object.entries(columns)) {
        if (!tableColumns.has(name)) {
          database.exec("ALTER TABLE " + tableName + " ADD COLUMN " + name + " " + definition);
          if (tableName === "examinations" && name === "seating_mode") {
            addedSeatingModeColumn = true;
          }
          if (tableName === "rooms" && name === "benches_per_row") {
            addedBenchesPerRowColumn = true;
          }
        }
      }
    }
    if (addedBenchesPerRowColumn) {
      database.exec("UPDATE rooms SET benches_per_row=columns");
    }
    if (addedSeatingModeColumn) {
      database.prepare(`
        UPDATE examinations
        SET seating_mode = CASE
          WHEN UPPER(exam_type) IN ('SEMESTER', 'END_SEMESTER') THEN 'SINGLE'
          ELSE 'PAIRED'
        END
      `).run();
    }
    const allocationTableSchema = database.prepare(`
      SELECT sql FROM sqlite_master WHERE type='table' AND name='seating_allocations'
    `).get();
    if (allocationTableSchema && typeof allocationTableSchema.sql === "string" &&
        allocationTableSchema.sql.includes("UNIQUE(exam_id")) {
      database.exec(`
        CREATE TABLE seating_allocations_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
          room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
          plan_id INTEGER REFERENCES seating_plans(id) ON DELETE SET NULL,
          seat_number TEXT NOT NULL,
          row_number INTEGER NOT NULL,
          column_number INTEGER NOT NULL,
          is_published INTEGER NOT NULL DEFAULT 0,
          ticket_number TEXT NOT NULL UNIQUE,
          qr_token TEXT NOT NULL UNIQUE,
          qr_token_ciphertext TEXT,
          qr_expires_at TEXT,
          generated_at TEXT NOT NULL,
          UNIQUE(plan_id, student_id),
          UNIQUE(plan_id, room_id, seat_number)
        );
        INSERT INTO seating_allocations_migrated (
          id, exam_id, student_id, room_id, plan_id, seat_number, row_number,
          column_number, is_published, ticket_number, qr_token, qr_token_ciphertext,
          qr_expires_at, generated_at
        )
        SELECT id, exam_id, student_id, room_id, plan_id, seat_number, row_number,
          column_number, is_published, ticket_number, qr_token, qr_token_ciphertext,
          qr_expires_at, generated_at
        FROM seating_allocations;
        DROP TABLE seating_allocations;
        ALTER TABLE seating_allocations_migrated RENAME TO seating_allocations;
        CREATE INDEX IF NOT EXISTS seating_exam_idx
          ON seating_allocations(exam_id, is_published);
      `);
    }
    const legacyTokens = database.prepare(`
      SELECT seating_allocations.id, seating_allocations.qr_token,
        examinations.exam_date, examinations.end_time
      FROM seating_allocations
      JOIN examinations ON examinations.exam_id=seating_allocations.exam_id
      WHERE seating_allocations.qr_token_ciphertext IS NULL
         OR seating_allocations.qr_token_ciphertext=''
    `).all();
    const updateLegacyToken = database.prepare(`
      UPDATE seating_allocations
      SET qr_token=?, qr_token_ciphertext=?, qr_expires_at=?
      WHERE id=? AND (qr_token_ciphertext IS NULL OR qr_token_ciphertext='')
    `);
    const revokeUnrecoverableToken = database.prepare(`
      UPDATE seating_allocations SET is_published=0 WHERE id=?
    `);
    for (const row of legacyTokens) {
      const token = String(row.qr_token || "");
      if (!token || /^[a-f0-9]{64}$/i.test(token)) {
        revokeUnrecoverableToken.run(row.id);
        continue;
      }
      updateLegacyToken.run(
        hashQrToken(token),
        encryptQrToken(token, options && options.qrSecretKey),
        ticketExpiry(row.exam_date, row.end_time),
        row.id
      );
    }
    database.prepare(`
      UPDATE rooms
      SET hall_code = COALESCE(NULLIF(hall_code, ''), room_id),
          hall_name = COALESCE(NULLIF(hall_name, ''), room_id)
      WHERE NULLIF(hall_code, '') IS NULL OR NULLIF(hall_name, '') IS NULL
    `).run();
    database.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS rooms_unique_hall_code
      ON rooms(hall_code COLLATE NOCASE)
      WHERE hall_code IS NOT NULL AND TRIM(hall_code) <> '';
    `);
    const legacyBenchNumbers = database.prepare(`
      SELECT id, exam_id, plan_id, room_id, seat_number
      FROM seating_allocations
      WHERE seat_number LIKE '%-B%'
    `).all();
    const checkBenchCollision = database.prepare(`
      SELECT id FROM seating_allocations
      WHERE exam_id=? AND COALESCE(plan_id, -1)=COALESCE(?, -1)
        AND room_id=? AND seat_number=? AND id<>?
    `);
    const updateBenchNumber = database.prepare(
      "UPDATE seating_allocations SET seat_number=? WHERE id=?"
    );
    for (const allocation of legacyBenchNumbers) {
      const legacySeat = allocation.seat_number.match(
        /-R(\d{2,})-B(\d{2,})-(LEFT|RIGHT|SINGLE)$/
      );
      if (!legacySeat) continue;
      const seatNumber = allocation.seat_number.replace(
        /-R(\d{2,})-B(\d{2,})-(LEFT|RIGHT|SINGLE)$/,
        "-R$1-T$2-$3"
      );
      if (checkBenchCollision.get(
        allocation.exam_id,
        allocation.plan_id,
        allocation.room_id,
        seatNumber,
        allocation.id
      )) {
        throw new Error(
          "A legacy bench number conflicts with a T-prefixed allocation in exam " +
          allocation.exam_id + ". Resolve the duplicate before starting EHSA."
        );
      }
      updateBenchNumber.run(seatNumber, allocation.id);
    }
    const legacyAdminSchema = !adminColumns.has("role");
    for (const [name, definition] of Object.entries(missingAdminColumns)) {
      if (!adminColumns.has(name)) {
        database.exec("ALTER TABLE admins ADD COLUMN " + name + " " + definition);
      }
    }
    database.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS admins_staff_id_unique
      ON admins(staff_id COLLATE NOCASE)
      WHERE staff_id IS NOT NULL AND TRIM(staff_id) <> ''
    `);

    if (legacyAdminSchema) {
      const legacyPermissions = JSON.stringify([
        "students",
        "registrations",
        "exams",
        "rooms",
        "seating",
        "invigilators",
        "reports"
      ]);
      database.prepare(`
        UPDATE admins
        SET permissions = ?
        WHERE role = 'CO_ADMIN' AND permissions = '[]'
      `).run(legacyPermissions);
      database.prepare(`
        UPDATE admins
        SET role = 'MAIN_ADMIN', permissions = '[]'
        WHERE id = (SELECT id FROM admins ORDER BY id LIMIT 1)
          AND NOT EXISTS (SELECT 1 FROM admins WHERE role = 'MAIN_ADMIN')
      `).run();
    }

    database.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS admins_single_main_admin
        ON admins(role) WHERE role = 'MAIN_ADMIN';
      CREATE INDEX IF NOT EXISTS admin_status_role
        ON admins(status, role);
    `);
    database.exec("COMMIT");
    migrationStarted = false;
  } catch (error) {
    if (migrationStarted) database.exec("ROLLBACK");
    database.close();
    throw error;
  }

  return database;
}

module.exports = {
  decryptQrToken,
  encryptQrToken,
  hashQrToken,
  openDatabase,
  ticketExpiry,
  validateQrSecret
};
