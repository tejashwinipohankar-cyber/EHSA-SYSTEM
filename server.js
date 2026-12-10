"use strict";

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");
const {
  decryptQrToken,
  encryptQrToken,
  hashQrToken,
  openDatabase,
  ticketExpiry,
  validateQrSecret
} = require("./database");
const { hashPassword, verifyPassword } = require("./auth-crypto");

const FRONTEND_ROOT = path.resolve(__dirname, "..", "frontend");
const SESSION_COOKIE = "ehsa_admin_session";
const SECURE_SESSION_COOKIE = "__Host-ehsa_admin_session";
const SHORT_SESSION_MS = 8 * 60 * 60 * 1000;
const REMEMBERED_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 5;
const SEAT_LOOKUP_WINDOW_MS = 15 * 60 * 1000;
const SEAT_LOOKUP_MAX_ATTEMPTS = 20;
const BODY_LIMIT = 16 * 1024;
const PROXY_BODY_LIMIT = 16 * 1024 * 1024;
const ADMIN_PAGE_MODULES = {
  "admin-students": "students",
  "admin-exams": "exams",
  "admin-halls": "rooms",
  "admin-allocation": "seating",
  "admin-invigilators": "invigilators",
  "admin-activity-log": "reports",
  "admin-notices": "reports",
  "admin-print-center": "seating",
  "qr-verification": "seating",
  attendance: "seating",
  students: "students",
  registrations: "registrations",
  exams: "exams",
  rooms: "rooms",
  seating: "seating",
  invigilators: "invigilators",
  reports: "reports"
};
const ADMIN_DESTINATION = /^\/pages\/(admin-dashboard|admin-students|admin-exams|admin-halls|admin-allocation|admin-invigilators|admin-activity-log|admin-notices|admin-print-center|admin-guidelines|qr-verification|attendance|co-admins|students|registrations|exams|rooms|seating|invigilators|reports)\.html$/;
const ADMIN_MODULES = new Set(Object.values(ADMIN_PAGE_MODULES));

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function sendJson(response, status, value, headers) {
  const body = JSON.stringify(value);
  response.writeHead(status, Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store"
  }, headers || {}));
  response.end(body);
}

function sendPdf(response, filename, body) {
  response.writeHead(200, {
    "Content-Type": "application/pdf",
    "Content-Length": body.length,
    "Content-Disposition": 'attachment; filename="' + filename + '"',
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(body);
}

function createPdfBuffer(render) {
  return new Promise(function (resolve, reject) {
    const document = new PDFDocument({ size: "A4", margin: 48 });
    const chunks = [];
    document.on("data", function (chunk) { chunks.push(chunk); });
    document.on("end", function () { resolve(Buffer.concat(chunks)); });
    document.on("error", reject);
    try {
      render(document);
      document.end();
    } catch (error) {
      reject(error);
    }
  });
}

function formatPdfValue(value) {
  return value == null || value === "" ? "Not specified" : String(value);
}

function addPdfField(document, label, value, x, y, width) {
  document.font("Helvetica").fontSize(8).fillColor("#718096").text(label, x, y, { width: width });
  document.font("Helvetica-Bold").fontSize(10).fillColor("#24374f")
    .text(formatPdfValue(value), x, y + 12, { width: width, height: 28 });
}

async function createAdmitCardPdf(result, item) {
  const qrData = String(item.qrCodeDataUrl || "").match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!qrData) throw new Error("The admit-card QR image is unavailable.");
  const qrBuffer = Buffer.from(qrData[1], "base64");
  const student = result.student || {};
  const photoData = typeof student.photoDataUrl === "string" &&
    student.photoDataUrl.length <= 7 * 1024 * 1024
    ? student.photoDataUrl.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/)
    : null;
  const photoBuffer = photoData ? Buffer.from(photoData[2], "base64") : null;
  return createPdfBuffer(function (document) {
    const left = 48;
    const right = document.page.width - 48;
    const width = right - left;
    const collegeName = result.collegeName || student.collegeName || "EHSA";
    const detailOffset = photoBuffer ? 40 : 0;
    const candidateNameX = photoBuffer ? left + 76 : left;

    document.fillColor("#244f83").font("Helvetica-Bold").fontSize(20).text("EHSA", left, 42);
    document.fillColor("#64748b").font("Helvetica").fontSize(8)
      .text("EXAM HALL SEATING ARRANGEMENT SYSTEM", left, 67);
    document.fillColor("#17395f").font("Helvetica-Bold").fontSize(12)
      .text(collegeName, left, 85, { width: width - 125 });
    document.fillColor("#315c91").font("Helvetica-Bold").fontSize(15)
      .text("EXAMINATION ADMIT CARD", left, 112);
    document.image(qrBuffer, right - 104, 40, { width: 96, height: 96 });
    document.moveTo(left, 145).lineTo(right, 145).lineWidth(1.5).stroke("#d8e4f2");

    document.fillColor("#64748b").font("Helvetica-Bold").fontSize(8)
      .text("CANDIDATE", left, 160);
    if (photoBuffer) {
      document.image(photoBuffer, left, 174, { fit: [60, 72] });
    }
    document.fillColor("#17395f").font("Helvetica-Bold").fontSize(18)
      .text(formatPdfValue(student.fullName), candidateNameX, 173, {
        width: width - (candidateNameX - left) - 125
      });
    addPdfField(document, "Roll number", student.rollNumber, left, 209 + detailOffset, 155);
    addPdfField(document, "Student ID", student.studentId, left + 180, 209 + detailOffset, 155);
    addPdfField(document, "Branch", student.branchCode || student.department, left + 360, 209 + detailOffset, 135);
    addPdfField(document, "Semester / Division",
      [student.semester ? "Semester " + student.semester : "", student.division]
        .filter(Boolean).join(" / "), left, 249 + detailOffset, 200);
    addPdfField(document, "Academic year", student.academicYear, left + 225, 249 + detailOffset, 200);

    const seatTop = 296 + detailOffset;
    document.roundedRect(left, seatTop, width, 54, 7).fill("#eaf2fd");
    document.fillColor("#526e93").font("Helvetica-Bold").fontSize(8)
      .text("ASSIGNED SEAT", left + 14, seatTop + 9);
    document.fillColor("#123d72").font("Helvetica-Bold").fontSize(17)
      .text(formatPdfValue(item.seatNumber), left + 14, seatTop + 22, { width: width - 28 });

    document.fillColor("#17395f").font("Helvetica-Bold").fontSize(11)
      .text(formatPdfValue(item.examName), left, 372 + detailOffset, { width: width });
    const fields = [
      ["Subject", item.subject],
      ["Subject code", item.subjectCode],
      ["Maximum marks", item.maximumMarks == null ? "" : item.maximumMarks],
      ["Examination date", item.examDate],
      ["Reporting time", item.reportingTime],
      ["Start time", item.startTime],
      ["End time", item.endTime],
      ["Examination hall", item.hallName || item.hallNumber],
      ["Hall number", item.hallNumber],
      ["Building", item.building],
      ["Floor", item.floor],
      ["Ticket number", item.ticketNumber]
    ];
    const colWidth = (width - 24) / 3;
    fields.forEach(function (field, index) {
      const column = index % 3;
      const row = Math.floor(index / 3);
      addPdfField(
        document,
        field[0],
        field[0] === "Maximum marks" && field[1] !== "" ? field[1] + " marks" : field[1],
        left + column * (colWidth + 12),
        399 + detailOffset + row * 42,
        colWidth
      );
    });

    const instructionsOffset = 574 + detailOffset;
    document.moveTo(left, instructionsOffset).lineTo(right, instructionsOffset)
      .lineWidth(1).stroke("#d8e4f2");
    document.fillColor("#17395f").font("Helvetica-Bold").fontSize(9)
      .text("EXAMINATION INSTRUCTIONS", left, instructionsOffset + 13);
    const instructions = Array.isArray(result.instructions) ? result.instructions : [];
    instructions.forEach(function (instruction, index) {
      document.fillColor("#45566c").font("Helvetica").fontSize(8)
        .text((index + 1) + ". " + String(instruction), left, instructionsOffset + 30 + index * 16, {
          width: width,
          lineBreak: false
        });
    });
    document.fillColor("#718096").font("Helvetica").fontSize(7)
      .text("The QR code contains a secure verification reference and does not include date of birth.", left, 742, {
        width: width,
        align: "center"
      });
  });
}

function sendRedirect(response, location, status) {
  response.writeHead(status || 302, { Location: location, "Cache-Control": "no-store" });
  response.end();
}

function cookieName() {
  return process.env.NODE_ENV === "production" ? SECURE_SESSION_COOKIE : SESSION_COOKIE;
}

function sessionCookie(token, maxAgeSeconds) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  const age = Number.isInteger(maxAgeSeconds) ? "; Max-Age=" + maxAgeSeconds : "";
  return cookieName() + "=" + token + "; Path=/; HttpOnly; SameSite=Strict" + age + secure;
}

function clearSessionCookie() {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return cookieName() + "=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0" + secure;
}

function getCookie(request, name) {
  const rawCookies = request.headers.cookie || "";
  for (const part of rawCookies.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return "";
}

function requestHasSameOrigin(request) {
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (typeof origin !== "string" || typeof host !== "string") return false;
  try {
    const parsedOrigin = new URL(origin);
    const expectedProtocol = process.env.NODE_ENV === "production" ? "https:" : "http:";
    return parsedOrigin.protocol === expectedProtocol &&
      parsedOrigin.host.toLowerCase() === host.toLowerCase();
  } catch (_) {
    return false;
  }
}

function parseAdminPermissions(value) {
  try {
    const permissions = JSON.parse(value || "[]");
    return Array.isArray(permissions)
      ? permissions.filter(function (permission) { return ADMIN_MODULES.has(permission); })
      : [];
  } catch (_) {
    return [];
  }
}

function canAccessModule(admin, moduleName) {
  return admin.role === "MAIN_ADMIN" ||
    (moduleName && parseAdminPermissions(admin.permissions).includes(moduleName));
}

function moduleForAdminApi(pathname) {
  const apiModules = [
    ["/api/admin/branches", "exams"],
    ["/api/admin/students", "students"],
    ["/api/admin/registrations", "registrations"],
    ["/api/admin/exams", "exams"],
    ["/api/admin/rooms", "rooms"],
    ["/api/admin/seating", "seating"],
    ["/api/admin/qr", "seating"],
    ["/api/admin/attendance", "seating"],
    ["/api/admin/invigilators", "invigilators"],
    ["/api/admin/notices", "reports"],
    ["/api/admin/activity", "reports"],
    ["/api/admin/reports", "reports"]
  ];
  const match = apiModules.find(function (entry) {
    return pathname === entry[0] || pathname.startsWith(entry[0] + "/");
  });
  return match ? match[1] : null;
}

async function readJson(request) {
  const contentType = request.headers["content-type"] || "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    const error = new Error("Send this request as JSON.");
    error.status = 415;
    throw error;
  }

  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > BODY_LIMIT) {
      const error = new Error("Request is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (_) {
    const error = new Error("Request contains invalid JSON.");
    error.status = 400;
    throw error;
  }
}

async function readRequestBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > PROXY_BODY_LIMIT) {
      const error = new Error("Request is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function studentApiUrl(request, pathname) {
  const host = request.headers.host || "localhost";
  const incomingUrl = new URL(request.url, "http://" + host);
  const upstreamBase = request.ehsaStudentApiUrl || process.env.STUDENT_API_URL || "http://127.0.0.1:5001";
  return new URL(pathname + incomingUrl.search, upstreamBase);
}

function studentSessionCookie(request) {
  const cookieNames = process.env.NODE_ENV === "production"
    ? ["__Host-ehsa_student_session", "ehsa_student_session"]
    : ["ehsa_student_session", "__Host-ehsa_student_session"];
  for (const name of cookieNames) {
    const token = getCookie(request, name);
    if (/^[A-Za-z0-9_-]{40,64}$/.test(token)) {
      return name + "=" + token;
    }
  }
  return "";
}

async function fetchStudentApi(request, pathname, body, options) {
  const headers = new Headers({ Accept: request.headers.accept || "application/json" });
  ["content-type", "origin"].forEach(function (name) {
    if (request.headers[name]) headers.set(name, request.headers[name]);
  });
  if (pathname.startsWith("/api/admin/")) {
    const adminCookieName = cookieName();
    const adminToken = getCookie(request, adminCookieName);
    if (adminToken) {
      // Sirf Admin cookie upstream Flask ko bhejte hain; student/Admin cookies ka mix nahi.
      headers.set("Cookie", adminCookieName + "=" + adminToken);
    }
  } else if (options && options.studentSessionOnly) {
    const cookie = studentSessionCookie(request);
    if (cookie) headers.set("Cookie", cookie);
  } else if ((!options || options.forwardCookies !== false) && request.headers.cookie) {
    headers.set("Cookie", request.headers.cookie);
  }
  if (request.headers.host) headers.set("X-Forwarded-Host", request.headers.host);
  headers.set("X-Forwarded-Proto",
    process.env.NODE_ENV === "production" ? "https" : (request.socket.encrypted ? "https" : "http"));
  if (request.socket.remoteAddress) headers.set("X-Forwarded-For", request.socket.remoteAddress);

  return fetch(studentApiUrl(request, pathname), {
    method: request.method,
    headers: headers,
    body: body && body.length ? body : undefined,
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(5000)
  });
}

async function proxyStudentApi(request, response) {
  const body = request.method === "GET" || request.method === "HEAD"
    ? undefined
    : await readRequestBody(request);
  const upstream = await fetchStudentApi(request, new URL(request.url, "http://" + request.headers.host).pathname, body);
  const headers = {
    "Cache-Control": "no-store"
  };
  const contentType = upstream.headers.get("content-type");
  if (contentType) headers["Content-Type"] = contentType;
  const cookies = typeof upstream.headers.getSetCookie === "function"
    ? upstream.headers.getSetCookie()
    : (upstream.headers.get("set-cookie") ? [upstream.headers.get("set-cookie")] : []);
  if (cookies.length) headers["Set-Cookie"] = cookies;

  const responseBody = Buffer.from(await upstream.arrayBuffer());
  if (upstream.status !== 204 && upstream.status !== 304) headers["Content-Length"] = responseBody.length;
  response.writeHead(upstream.status, headers);
  response.end(request.method === "HEAD" ? undefined : responseBody);
}

function safeAdminDestination(value) {
  return typeof value === "string" && ADMIN_DESTINATION.test(value)
    ? value
    : "/pages/admin-dashboard.html";
}

function mimeType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".ico": "image/x-icon",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp"
  }[extension] || "application/octet-stream";
}

function createAuthServer(options) {
  const config = options || {};
  const databasePath = config.dbPath || process.env.EHSA_DB_PATH ||
    path.join(__dirname, "data", "ehsa.sqlite");
  if (process.env.NODE_ENV === "production") {
    validateQrSecret(config.qrSecretKey);
  }
  const database = openDatabase(databasePath, {
    qrSecretKey: config.qrSecretKey
  });
  if (config.autoCreateFirstExam === true) {
    try {
      ensureInitialExam(database);
    } catch (error) {
      database.close();
      throw error;
    }
  }
  const loginAttempts = new Map();
  const signupAttempts = new Map();
  const seatLookupAttempts = new Map();
  const dummyHashPromise = hashPassword(randomBytes(32).toString("hex"));

  const findSession = database.prepare(`
    SELECT admins.id, admins.email, admins.full_name, admins.college_name,
      admins.role, admins.status, admins.permissions, admin_sessions.expires_at
    FROM admin_sessions
    JOIN admins ON admins.id = admin_sessions.admin_id
    WHERE admin_sessions.token_hash = ? AND admin_sessions.expires_at > ?
      AND admins.disabled_at IS NULL AND admins.status = 'ACTIVE'
  `);
  const deleteSession = database.prepare("DELETE FROM admin_sessions WHERE token_hash = ?");
  const createSession = database.prepare(`
    INSERT INTO admin_sessions (token_hash, admin_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `);
  const findAdmin = database.prepare(`
    SELECT id, password_hash, disabled_at, status
    FROM admins WHERE email = ?
  `);
  const pruneSessions = database.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?");
  const insertAudit = database.prepare(`
    INSERT INTO admin_audit_log (actor_admin_id, target_admin_id, action, details, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  function getAdmin(request) {
    const token = getCookie(request, cookieName());
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
    const tokenHash = hashToken(token);
    const admin = findSession.get(tokenHash, Date.now());
    if (!admin) deleteSession.run(tokenHash);
    return admin || null;
  }

  function checkLoginRate(address) {
    const now = Date.now();
    for (const [key, record] of loginAttempts) {
      if (record.expiresAt <= now) loginAttempts.delete(key);
    }
    const record = loginAttempts.get(address);
    if (record && record.expiresAt > now && record.count >= LOGIN_MAX_ATTEMPTS) return false;
    return true;
  }

  function recordLoginFailure(address) {
    const now = Date.now();
    const existing = loginAttempts.get(address);
    const record = existing && existing.expiresAt > now
      ? existing
      : { count: 0, expiresAt: now + LOGIN_WINDOW_MS };
    record.count += 1;
    loginAttempts.set(address, record);
  }

  function checkSignupRate(address) {
    const now = Date.now();
    for (const [key, record] of signupAttempts) {
      if (record.expiresAt <= now) signupAttempts.delete(key);
    }
    const record = signupAttempts.get(address);
    return !record || record.expiresAt <= now || record.count < 5;
  }

  function recordSignupAttempt(address) {
    const now = Date.now();
    const existing = signupAttempts.get(address);
    const record = existing && existing.expiresAt > now
      ? existing
      : { count: 0, expiresAt: now + 60 * 60 * 1000 };
    record.count += 1;
    signupAttempts.set(address, record);
  }

  function checkSeatLookupRate(address) {
    const now = Date.now();
    for (const [key, record] of seatLookupAttempts) {
      if (record.expiresAt <= now) seatLookupAttempts.delete(key);
    }
    const record = seatLookupAttempts.get(address);
    if (record && record.expiresAt > now && record.count >= SEAT_LOOKUP_MAX_ATTEMPTS) {
      return false;
    }
    const next = record && record.expiresAt > now
      ? record
      : { count: 0, expiresAt: now + SEAT_LOOKUP_WINDOW_MS };
    next.count += 1;
    seatLookupAttempts.set(address, next);
    return true;
  }

  async function handleStudentSeatLookup(request, response, options) {
    const pdfMode = Boolean(options && options.pdf);
    if (!checkSeatLookupRate(request.socket.remoteAddress || "unknown")) {
      sendJson(response, 429, { message: "Too many lookup attempts. Wait and try again later." }, {
        "Retry-After": String(Math.ceil(SEAT_LOOKUP_WINDOW_MS / 1000))
      });
      return;
    }
    if (!requestHasSameOrigin(request)) {
      sendJson(response, 403, { message: "Request origin was not accepted." });
      return;
    }

    let body;
    try {
      body = await readJson(request);
    } catch (error) {
      sendJson(response, error.status || 400, { message: error.message });
      return;
    }
    const rollNumber = typeof body.rollNumber === "string" ? body.rollNumber.trim() : "";
    const dateOfBirth = typeof body.dateOfBirth === "string" ? body.dateOfBirth : "";
    const requestedExamId = typeof body.examId === "string" ? body.examId.trim() : "";
    if (!/^[A-Za-z0-9][A-Za-z0-9/_-]{1,63}$/.test(rollNumber) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) ||
        (pdfMode && !/^[A-Za-z0-9._-]{1,128}$/.test(requestedExamId))) {
      sendJson(response, 400, {
        message: pdfMode
          ? "Select an examination and enter a valid roll number and date of birth."
          : "Enter a valid roll number and date of birth."
      });
      return;
    }
    const parsedDate = new Date(dateOfBirth + "T00:00:00.000Z");
    if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== dateOfBirth) {
      sendJson(response, 400, { message: "Enter a valid roll number and date of birth." });
      return;
    }

    let identityResponse;
    try {
      identityResponse = await fetchStudentApi(
        request,
        "/internal/seat-lookup/identity",
        Buffer.from(JSON.stringify({ rollNumber: rollNumber, dateOfBirth: dateOfBirth })),
        { studentSessionOnly: true }
      );
    } catch (_) {
      sendJson(response, 503, { message: "Student records are temporarily unavailable. Please try again later." });
      return;
    }
    if (identityResponse.status === 401) {
      sendJson(response, 401, { message: "Sign in to your student account to view your examination details." });
      return;
    }
    if (identityResponse.status === 403) {
      sendJson(response, 403, { message: "Request origin was not accepted." });
      return;
    }
    if (identityResponse.status === 404) {
      sendJson(response, 404, { message: "Roll number or date of birth was not accepted." });
      return;
    }
    if (identityResponse.status === 429) {
      sendJson(response, 429, { message: "Too many lookup attempts. Wait and try again later." }, {
        "Retry-After": identityResponse.headers.get("retry-after") || "900"
      });
      return;
    }
    if (!identityResponse.ok) {
      sendJson(response, 503, { message: "Student records are temporarily unavailable. Please try again later." });
      return;
    }

    let identity;
    try {
      identity = await identityResponse.json();
    } catch (_) {
      sendJson(response, 503, { message: "Student records are temporarily unavailable. Please try again later." });
      return;
    }
    const student = identity && identity.student;
    if (!student || typeof student.studentId !== "string" || !student.studentId) {
      sendJson(response, 503, { message: "Student records are temporarily unavailable. Please try again later." });
      return;
    }

    const publicStudent = {
      studentId: student.studentId,
      fullName: typeof student.fullName === "string" ? student.fullName : "",
      rollNumber: typeof student.rollNumber === "string" ? student.rollNumber : rollNumber,
      department: typeof student.department === "string" ? student.department : "",
      branchCode: typeof student.branchCode === "string" ? student.branchCode : "",
      academicYear: typeof student.academicYear === "string" ? student.academicYear : "",
      semester: student.semester == null ? "" : String(student.semester),
      division: typeof student.division === "string" ? student.division : "",
      collegeName: typeof student.collegeName === "string" ? student.collegeName : ""
    };
    if (typeof student.photoDataUrl === "string" &&
        student.photoDataUrl.length <= 7 * 1024 * 1024 &&
        /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(student.photoDataUrl)) {
      publicStudent.photoDataUrl = student.photoDataUrl;
    }

    const allocations = database.prepare(`
      SELECT e.exam_id, e.name AS exam_name, e.subject, e.subject_code, e.max_marks,
        e.exam_date, e.reporting_time, e.start_time, e.end_time,
        a.seat_number, a.column_number, a.ticket_number, a.qr_token_ciphertext,
        r.room_id, r.hall_name, r.building, r.floor,
        COALESCE(NULLIF(r.hall_code, ''), NULLIF(r.hall_name, ''), r.room_id) AS hall_number
      FROM seating_allocations AS a
      JOIN seating_plans AS p
        ON p.id=a.plan_id AND p.status='PUBLISHED'
      JOIN examinations AS e ON e.exam_id=a.exam_id
      JOIN rooms AS r ON r.room_id=a.room_id
      WHERE a.student_id=? AND a.is_published=1
        AND e.seating_published=1 AND LOWER(e.status) <> 'cancelled'
        AND (? IS NULL OR e.exam_id=?)
      ORDER BY e.exam_date, e.start_time, e.exam_id
    `).all(
      student.studentId,
      pdfMode ? requestedExamId : null,
      pdfMode ? requestedExamId : null
    );
    if (!allocations.length) {
      if (pdfMode) {
        sendJson(response, 404, {
          message: "A published admit card was not found for this examination."
        });
        return;
      }
      sendJson(response, 200, {
        status: "not_published",
        message: "Your seating arrangement has not been published yet.",
        student: publicStudent
      });
      return;
    }

    let items;
    try {
      items = await Promise.all(allocations.map(async function (allocation) {
        const qrToken = decryptQrToken(
          allocation.qr_token_ciphertext,
          config.qrSecretKey
        );
        const qrCodeDataUrl = await QRCode.toDataURL(qrToken, {
          errorCorrectionLevel: "M",
          margin: 2,
          width: 240
        });
        return {
          examId: allocation.exam_id,
          examName: allocation.exam_name,
          subject: allocation.subject,
          subjectCode: allocation.subject_code || "",
          maximumMarks: allocation.max_marks,
          examDate: allocation.exam_date,
          reportingTime: allocation.reporting_time || "",
          startTime: allocation.start_time,
          endTime: allocation.end_time,
          hallNumber: allocation.hall_number,
          hallName: allocation.hall_name || allocation.hall_number,
          building: allocation.building,
          floor: allocation.floor,
          benchNumber: "T" + String(allocation.column_number).padStart(2, "0"),
          seatNumber: allocation.seat_number,
          ticketNumber: allocation.ticket_number,
          qrCodeDataUrl: qrCodeDataUrl
        };
      }));
    } catch (error) {
      console.error("Could not generate the student admit-card QR code:", error.message);
      sendJson(response, 503, { message: "Your admit card could not be generated right now." });
      return;
    }

    const result = {
      status: "published",
      student: publicStudent,
      collegeName: publicStudent.collegeName,
      instructions: [
        "Arrive at the reporting time shown on this admit card.",
        "Carry this admit card and your college identity card.",
        "Follow the instructions issued by the examination invigilator."
      ],
      items: items
    };
    if (pdfMode) {
      try {
        const pdf = await createAdmitCardPdf(result, items[0]);
        const rollNumberForFilename = publicStudent.rollNumber.replace(/[^A-Za-z0-9_-]/g, "_");
        sendPdf(response, "EHSA-admit-card-" + rollNumberForFilename + ".pdf", pdf);
      } catch (error) {
        console.error("Could not create the student admit-card PDF:", error.message);
        sendJson(response, 503, { message: "Your admit card PDF could not be generated right now." });
      }
      return;
    }
    sendJson(response, 200, result);
  }

  async function handleSignup(request, response) {
    if (!requestHasSameOrigin(request)) {
      sendJson(response, 403, { message: "Request origin was not accepted." });
      return;
    }

    const address = request.socket.remoteAddress || "unknown";
    if (!checkSignupRate(address)) {
      sendJson(response, 429, { message: "Too many signup attempts. Wait and try again later." });
      return;
    }
    recordSignupAttempt(address);

    const body = await readJson(request);
    const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
    const staffId = typeof body.staffId === "string" ? body.staffId.trim() : "";
    const designation = typeof body.designation === "string" ? body.designation.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const mobileNumber = typeof body.mobileNumber === "string"
      ? body.mobileNumber.replace(/[\s()-]/g, "")
      : "";
    const password = typeof body.password === "string" ? body.password : "";
    const confirmPassword = typeof body.confirmPassword === "string" ? body.confirmPassword : "";

    if (fullName.length < 2 || fullName.length > 150 ||
        /[\u0000-\u001f\u007f]/.test(fullName) ||
        staffId.length < 1 || staffId.length > 64 ||
        /[\u0000-\u001f\u007f]/.test(staffId) ||
        !["Faculty", "HOD", "Exam Coordinator", "Clerk", "Other"].includes(designation) ||
        email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !/^\+?[0-9]{10,15}$/.test(mobileNumber) ||
        password.length < 8 || password.length > 1024 ||
        password !== confirmPassword) {
      sendJson(response, 400, { message: "Check your name, Staff ID, designation, official email, mobile number, and matching passwords." });
      return;
    }

    const institution = database.prepare(`
      SELECT college_name FROM admins
      WHERE role = 'MAIN_ADMIN' AND status = 'ACTIVE' AND disabled_at IS NULL
      ORDER BY id LIMIT 1
    `).get();
    if (!institution) {
      sendJson(response, 503, { message: "Admin signup is not configured yet. Contact your institution administrator." });
      return;
    }

    const existingEmail = database.prepare("SELECT id FROM admins WHERE email = ?").get(email);
    if (existingEmail) {
      sendJson(response, 409, { message: "An administrator account with that email already exists." });
      return;
    }
    const existingStaffId = database.prepare(`
      SELECT id FROM admins WHERE staff_id = ? COLLATE NOCASE
    `).get(staffId);
    if (existingStaffId) {
      sendJson(response, 409, { message: "An administrator account with that Staff ID already exists." });
      return;
    }

    const passwordHash = await hashPassword(password);
    const createdAt = new Date().toISOString();
    let signupTransactionStarted = false;
    try {
      database.exec("BEGIN IMMEDIATE");
      signupTransactionStarted = true;
      const result = database.prepare(`
        INSERT INTO admins (
          email, password_hash, created_at, full_name, staff_id, designation,
          college_name, mobile_number, status, role, permissions
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'CO_ADMIN', '[]')
      `).run(
        email,
        passwordHash,
        createdAt,
        fullName,
        staffId,
        designation,
        institution.college_name,
        mobileNumber
      );
      insertAudit.run(
        null,
        result.lastInsertRowid,
        "CO_ADMIN_SIGNUP_SUBMITTED",
        JSON.stringify({ status: "PENDING" }),
        createdAt
      );
      database.exec("COMMIT");
      signupTransactionStarted = false;
    } catch (error) {
      if (signupTransactionStarted) database.exec("ROLLBACK");
      if (String(error.message).includes("admins_staff_id_unique") ||
          String(error.message).includes("admins.staff_id")) {
        sendJson(response, 409, { message: "An administrator account with that Staff ID already exists." });
        return;
      }
      if (String(error.message).includes("UNIQUE constraint failed: admins.email")) {
        sendJson(response, 409, { message: "An administrator account with that email already exists." });
        return;
      }
      throw error;
    }

    sendJson(response, 201, {
      status: "PENDING",
      message: "Your Co-Admin request was submitted. A Main Admin must approve it before you can sign in."
    });
  }

  async function handleLogin(request, response, url) {
    if (!requestHasSameOrigin(request)) {
      sendJson(response, 403, { message: "Request origin was not accepted." });
      return;
    }

    const address = request.socket.remoteAddress || "unknown";
    if (!checkLoginRate(address)) {
      sendJson(response, 429, { message: "Too many sign-in attempts. Wait a few minutes and try again." });
      return;
    }

    const body = await readJson(request);
    const email = body && typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = body && typeof body.password === "string" ? body.password : "";
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        password.length < 1 || password.length > 1024) {
      recordLoginFailure(address);
      sendJson(response, 401, {
        code: "INVALID_CREDENTIALS",
        message: "Invalid email or password."
      });
      return;
    }

    const admin = findAdmin.get(email);
    const encodedHash = admin ? admin.password_hash : await dummyHashPromise;
    const passwordMatches = await verifyPassword(password, encodedHash);
    if (!admin || !passwordMatches) {
      recordLoginFailure(address);
      sendJson(response, 401, {
        code: "INVALID_CREDENTIALS",
        message: "Invalid email or password."
      });
      return;
    }
    if (!admin.disabled_at && admin.status === "PENDING") {
      sendJson(response, 403, {
        code: "ADMIN_PENDING",
        message: "Your administrator account is awaiting approval."
      });
      return;
    }
    if (admin.disabled_at || admin.status !== "ACTIVE") {
      recordLoginFailure(address);
      sendJson(response, 401, {
        code: "INVALID_CREDENTIALS",
        message: "Invalid email or password."
      });
      return;
    }

    loginAttempts.delete(address);
    const oldToken = getCookie(request, cookieName());
    if (/^[A-Za-z0-9_-]{40,64}$/.test(oldToken)) deleteSession.run(hashToken(oldToken));

    const remember = body.remember === true;
    const duration = remember ? REMEMBERED_SESSION_MS : SHORT_SESSION_MS;
    const token = randomBytes(32).toString("base64url");
    const expiresAt = Date.now() + duration;
    pruneSessions.run(Date.now());
    createSession.run(hashToken(token), admin.id, expiresAt, new Date().toISOString());

    sendJson(response, 200, { redirectTo: safeAdminDestination(body.returnTo) }, {
      "Set-Cookie": sessionCookie(token, remember ? duration / 1000 : undefined)
    });
  }

  async function handleLogout(request, response) {
    if (!requestHasSameOrigin(request)) {
      sendJson(response, 403, { message: "Request origin was not accepted." });
      return;
    }
    const token = getCookie(request, cookieName());
    if (/^[A-Za-z0-9_-]{40,64}$/.test(token)) deleteSession.run(hashToken(token));
    response.writeHead(204, { "Cache-Control": "no-store", "Set-Cookie": clearSessionCookie() });
    response.end();
  }

  function isMainAdmin(request, response) {
    const admin = getAdmin(request);
    if (!admin) {
      sendJson(response, 401, { message: "Administrator sign-in is required." });
      return null;
    }
    if (admin.role !== "MAIN_ADMIN") {
      sendJson(response, 403, { message: "Only the Main Admin can manage Co-Admin accounts." });
      return null;
    }
    return admin;
  }

  function handleCoAdminList(request, response) {
    if (!isMainAdmin(request, response)) return;
    const rows = database.prepare(`
      SELECT id, email, full_name, staff_id, designation, college_name, mobile_number, status,
        permissions, created_at, reviewed_at
      FROM admins
      WHERE role = 'CO_ADMIN'
      ORDER BY CASE status WHEN 'PENDING' THEN 0 WHEN 'ACTIVE' THEN 1 ELSE 2 END,
        created_at DESC, id DESC
    `).all();
    sendJson(response, 200, {
      items: rows.map(function (row) {
        return {
          id: row.id,
          email: row.email,
          fullName: row.full_name || "",
          staffId: row.staff_id || "",
          designation: row.designation || "",
          collegeName: row.college_name || "",
          mobileNumber: row.mobile_number || "",
          status: row.status,
          permissions: parseAdminPermissions(row.permissions),
          createdAt: row.created_at,
          reviewedAt: row.reviewed_at
        };
      })
    });
  }

  async function handleCoAdminDecision(request, response, adminId) {
    if (!requestHasSameOrigin(request)) {
      sendJson(response, 403, { message: "Request origin was not accepted." });
      return;
    }
    const actor = isMainAdmin(request, response);
    if (!actor) return;
    const targetId = Number(adminId);
    if (!Number.isSafeInteger(targetId) || targetId < 1) {
      sendJson(response, 400, { message: "Co-Admin ID is invalid." });
      return;
    }

    const body = await readJson(request);
    const action = typeof body.action === "string" ? body.action.toUpperCase() : "";
    const target = database.prepare(
      "SELECT id, role, status, permissions FROM admins WHERE id = ?"
    ).get(targetId);
    if (!target || target.role !== "CO_ADMIN") {
      sendJson(response, 404, { message: "Co-Admin account was not found." });
      return;
    }

    const now = new Date().toISOString();
    let status;
    let permissions = parseAdminPermissions(target.permissions);
    if (action === "APPROVE" && target.status === "PENDING") {
      if (!Array.isArray(body.permissions) ||
          body.permissions.some(function (value) { return !ADMIN_MODULES.has(value); })) {
        sendJson(response, 400, { message: "Choose valid module permissions before approving this request." });
        return;
      }
      permissions = Array.from(new Set(body.permissions));
      status = "ACTIVE";
    } else if (action === "REJECT" && target.status === "PENDING") {
      status = "REJECTED";
    } else if (action === "SUSPEND" && target.status === "ACTIVE") {
      status = "SUSPENDED";
    } else if (action === "ACTIVATE" && target.status === "SUSPENDED") {
      status = "ACTIVE";
    } else {
      sendJson(response, 409, { message: "That action is not available for the account's current status." });
      return;
    }

    let decisionTransactionStarted = false;
    try {
      database.exec("BEGIN IMMEDIATE");
      decisionTransactionStarted = true;
      database.prepare(`
        UPDATE admins
        SET status = ?, permissions = ?, reviewed_by = ?, reviewed_at = ?,
          disabled_at = CASE WHEN ? = 'SUSPENDED' THEN ? WHEN ? = 'ACTIVE' THEN NULL ELSE disabled_at END
        WHERE id = ?
      `).run(
        status,
        JSON.stringify(permissions),
        actor.id,
        now,
        status,
        now,
        status,
        targetId
      );
      if (status !== "ACTIVE") {
        database.prepare("DELETE FROM admin_sessions WHERE admin_id = ?").run(targetId);
      }
      insertAudit.run(
        actor.id,
        targetId,
        "CO_ADMIN_" + action,
        JSON.stringify({ status: status, permissions: permissions }),
        now
      );
      database.exec("COMMIT");
      decisionTransactionStarted = false;
    } catch (error) {
      if (decisionTransactionStarted) database.exec("ROLLBACK");
      throw error;
    }

    sendJson(response, 200, { id: targetId, status: status, permissions: permissions });
  }

  async function handleCoAdminRemoval(request, response, adminId) {
    if (!requestHasSameOrigin(request)) {
      sendJson(response, 403, { message: "Request origin was not accepted." });
      return;
    }
    const actor = isMainAdmin(request, response);
    if (!actor) return;
    const targetId = Number(adminId);
    if (!Number.isSafeInteger(targetId) || targetId < 1 || targetId === actor.id) {
      sendJson(response, 400, { message: "Choose a different valid Co-Admin account." });
      return;
    }
    const target = database.prepare("SELECT id, role, email FROM admins WHERE id = ?").get(targetId);
    if (!target || target.role !== "CO_ADMIN") {
      sendJson(response, 404, { message: "Co-Admin account was not found." });
      return;
    }

    const now = new Date().toISOString();
    let removalTransactionStarted = false;
    try {
      database.exec("BEGIN IMMEDIATE");
      removalTransactionStarted = true;
      insertAudit.run(
        actor.id,
        targetId,
        "CO_ADMIN_REMOVED",
        JSON.stringify({ targetAdminId: targetId, email: target.email }),
        now
      );
      database.prepare("DELETE FROM admins WHERE id = ?").run(targetId);
      database.exec("COMMIT");
      removalTransactionStarted = false;
    } catch (error) {
      if (removalTransactionStarted) database.exec("ROLLBACK");
      throw error;
    }
    response.writeHead(204, { "Cache-Control": "no-store" });
    response.end();
  }

  function auditAdmin(actor, action, details) {
    if (!actor) return;
    insertAudit.run(actor.id, null, action, JSON.stringify(details || {}), new Date().toISOString());
  }

  function normalizeExamStatus(value) {
    const status = String(value || "Draft").toLowerCase();
    const statuses = {
      draft: "Draft",
      published: "Published",
      completed: "Completed",
      cancelled: "Cancelled",
      scheduled: "Scheduled",
      "in progress": "In progress"
    };
    return statuses[status] || null;
  }

  function defaultSeatingMode(examType) {
    return ["SEMESTER", "END_SEMESTER"].includes(examType) ? "SINGLE" : "PAIRED";
  }

  function ensureInitialExam(database) {
    let transactionStarted = false;
    try {
      database.exec("BEGIN IMMEDIATE");
      transactionStarted = true;
      const existing = database.prepare(
        "SELECT 1 FROM examinations LIMIT 1"
      ).get();
      if (!existing) {
        database.prepare(`
          INSERT INTO examinations (
            exam_id, name, subject, subject_code, max_marks, exam_date,
            reporting_time, start_time, end_time, branch, semester, status,
            seating_published, exam_type, seating_mode, academic_year, session,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
        `).run(
          "EX-" + randomUUID().toUpperCase(),
          "Sessional Exam 1",
          "FF",
          "",
          10,
          "",
          null,
          "10:00",
          "12:00",
          "All",
          "3",
          "Draft",
          "SESSIONAL_1",
          "SINGLE",
          "2026-27",
          "MORNING",
          new Date().toISOString()
        );
      }
      database.exec("COMMIT");
      transactionStarted = false;
    } catch (error) {
      if (transactionStarted) database.exec("ROLLBACK");
      throw error;
    }
  }

  async function handleExamApi(request, response, url) {
    if (request.method === "GET" && url.pathname === "/api/admin/exams") {
      const search = (url.searchParams.get("search") || "").trim().toLowerCase();
      const status = (url.searchParams.get("status") || "").trim();
      const rows = database.prepare("SELECT * FROM examinations ORDER BY exam_date DESC, start_time DESC").all();
      const items = rows.filter(function (row) {
        const matchesStatus = !status || String(row.status).toLowerCase() === status.toLowerCase();
        const matchesSearch = !search || [row.exam_id, row.name, row.subject, row.branch, row.academic_year]
          .join(" ").toLowerCase().includes(search);
        return matchesStatus && matchesSearch;
      }).map(function (row) {
        return {
          id: row.exam_id,
          name: row.name,
          subject: row.subject,
          subjectCode: row.subject_code || "",
          maximumMarks: row.max_marks,
          examType: row.exam_type || "SESSIONAL",
          seatingMode: row.seating_mode || defaultSeatingMode(row.exam_type || "SESSIONAL"),
          academicYear: row.academic_year || "",
          semester: row.semester,
          branch: row.branch,
          examDate: row.exam_date,
          date: row.exam_date,
          startTime: row.start_time,
          start: row.start_time,
          endTime: row.end_time,
          end: row.end_time,
          reportingTime: row.reporting_time || "",
          session: row.session || "MORNING",
          status: row.status,
          seatingPublished: Boolean(row.seating_published)
        };
      });
      sendJson(response, 200, { items: items, total: items.length });
      return;
    }

    const pairingMatch = url.pathname.match(/^\/api\/admin\/exams\/([^/]+)\/pairings$/);
    if (pairingMatch) {
      const examId = decodeURIComponent(pairingMatch[1]);
      const exam = database.prepare(
        "SELECT exam_id FROM examinations WHERE exam_id=?"
      ).get(examId);
      if (!exam) {
        sendJson(response, 404, { message: "Examination was not found." });
        return;
      }
      if (request.method === "GET") {
        try {
          const [branchResponse, countResponse] = await Promise.all([
            fetchStudentApi(request, "/api/admin/branches"),
            fetchStudentApi(request, "/api/admin/students/branch-stats")
          ]);
          if (!branchResponse.ok || !countResponse.ok) {
            sendJson(response, 503, { message: "Configured branches could not be loaded." });
            return;
          }
          const branches = await branchResponse.json();
          const branchCounts = await countResponse.json();
          const countByCode = new Map((Array.isArray(branchCounts) ? branchCounts : [])
            .map(function (item) { return [String(item.code).toUpperCase(), Number(item.count) || 0]; }));
          const groups = database.prepare(`
            SELECT id, technical_branch, core_branch, priority, is_active
            FROM exam_branch_pairings
            WHERE exam_id=?
            ORDER BY priority, id
          `).all(examId);
          sendJson(response, 200, {
            groups: groups.map(function (group) {
              return {
                id: group.id,
                technicalBranch: group.technical_branch,
                coreBranch: group.core_branch,
                priority: group.priority,
                isActive: Boolean(group.is_active)
              };
            }),
            branches: (Array.isArray(branches) ? branches : []).map(function (branch) {
              return {
                code: branch.code,
                name: branch.name,
                groupType: branch.groupType,
                studentCount: countByCode.get(String(branch.code).toUpperCase()) || 0
              };
            })
          });
        } catch (error) {
          console.error("Could not load branch-pairing options:", error.message);
          sendJson(response, 503, { message: "Branch-pairing options are unavailable." });
        }
        return;
      }
      if (request.method === "PUT") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const body = await readJson(request);
        if (!body || !Array.isArray(body.groups) || body.groups.length > 32) {
          sendJson(response, 400, { message: "Send up to 32 ordered branch-pairing groups." });
          return;
        }
        let configuredBranches;
        try {
          const branchResponse = await fetchStudentApi(request, "/api/admin/branches");
          configuredBranches = await branchResponse.json();
          if (!branchResponse.ok || !Array.isArray(configuredBranches)) {
            sendJson(response, 503, { message: "Configured branches could not be verified." });
            return;
          }
        } catch (error) {
          sendJson(response, 503, { message: "Configured branches could not be verified." });
          return;
        }
        const branchByCode = new Map(configuredBranches.map(function (branch) {
          return [String(branch.code).toUpperCase(), branch];
        }));
        const normalizedGroups = [];
        const seenPairs = new Set();
        for (const group of body.groups) {
          const technical = typeof group.technicalBranch === "string"
            ? group.technicalBranch.trim().toUpperCase()
            : "";
          const core = typeof group.coreBranch === "string"
            ? group.coreBranch.trim().toUpperCase()
            : "";
          const technicalRecord = branchByCode.get(technical);
          const coreRecord = branchByCode.get(core);
          const key = technical + ":" + core;
          if (!technicalRecord || !coreRecord ||
              technicalRecord.groupType !== "TECH" || coreRecord.groupType !== "CORE" ||
              technical === core || seenPairs.has(key)) {
            sendJson(response, 400, {
              message: "Each pairing must use a configured Technical branch and a different Core branch; duplicate pairs are not allowed."
            });
            return;
          }
          seenPairs.add(key);
          normalizedGroups.push({ technical: technical, core: core });
        }
        if (database.prepare(
          "SELECT 1 FROM seating_plans WHERE exam_id=? LIMIT 1"
        ).get(examId)) {
          sendJson(response, 409, {
            message: "Branch pairings are locked after a seating plan has been generated."
          });
          return;
        }
        let transactionStarted = false;
        try {
          database.exec("BEGIN IMMEDIATE");
          transactionStarted = true;
          database.prepare("DELETE FROM exam_branch_pairings WHERE exam_id=?").run(examId);
          const insertPairing = database.prepare(`
            INSERT INTO exam_branch_pairings (
              exam_id, technical_branch, core_branch, priority, is_active, created_at
            ) VALUES (?, ?, ?, ?, 1, ?)
          `);
          normalizedGroups.forEach(function (group, index) {
            insertPairing.run(
              examId,
              group.technical,
              group.core,
              index + 1,
              new Date().toISOString()
            );
          });
          database.exec("COMMIT");
          transactionStarted = false;
        } catch (error) {
          if (transactionStarted) database.exec("ROLLBACK");
          console.error("Could not save examination branch pairings:", error.message);
          sendJson(response, 503, { message: "Branch pairings could not be saved." });
          return;
        }
        auditAdmin(getAdmin(request), "EXAM_BRANCH_PAIRINGS_UPDATED", {
          examId: examId,
          groups: normalizedGroups
        });
        sendJson(response, 200, { groups: normalizedGroups, total: normalizedGroups.length });
        return;
      }
      sendJson(response, 405, { message: "Method not allowed." }, { Allow: "GET, PUT" });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/admin/exams") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      const body = await readJson(request);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const subject = typeof body.subject === "string" ? body.subject.trim() : "";
      const branch = typeof body.branch === "string" ? body.branch.trim() : "";
      const examDate = typeof body.examDate === "string" ? body.examDate.trim() : "";
      const session = typeof body.session === "string" ? body.session.trim().toUpperCase() : "MORNING";
      const defaultTimes = session === "AFTERNOON"
        ? { startTime: "14:00", endTime: "17:00" }
        : session === "EVENING"
          ? { startTime: "17:00", endTime: "20:00" }
          : { startTime: "10:00", endTime: "12:00" };
      const startTime = typeof body.startTime === "string" && body.startTime.trim()
        ? body.startTime.trim()
        : defaultTimes.startTime;
      const endTime = typeof body.endTime === "string" && body.endTime.trim()
        ? body.endTime.trim()
        : defaultTimes.endTime;
      const semester = Number(body.semester);
      const maximumMarks = body.maximumMarks == null ? 10 : Number(body.maximumMarks);
      const status = normalizeExamStatus(body.status);
      const examType = typeof body.examType === "string" ? body.examType.trim().toUpperCase() : "SESSIONAL";
      const seatingMode = typeof body.seatingMode === "string"
        ? body.seatingMode.trim().toUpperCase()
        : defaultSeatingMode(examType);
      if (!name || !subject || !branch || !/^\d{4}-\d{2}-\d{2}$/.test(examDate) ||
          !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime) ||
          endTime <= startTime || !Number.isInteger(semester) || semester < 1 || semester > 8 ||
          !Number.isInteger(maximumMarks) || maximumMarks < 1 || maximumMarks > 10000 ||
          !status || !["SESSIONAL", "SESSIONAL_1", "SESSIONAL_2", "SEMESTER", "END_SEMESTER"].includes(examType) ||
          !["PAIRED", "SINGLE"].includes(seatingMode)) {
        sendJson(response, 400, { message: "Examination details are incomplete or invalid." });
        return;
      }
      const actor = getAdmin(request);
      const examId = "EX-" + Date.now().toString(36).toUpperCase();
      try {
        database.prepare(`
          INSERT INTO examinations (
            exam_id, name, subject, subject_code, max_marks, exam_date, reporting_time,
            start_time, end_time, branch, semester, status, seating_published,
            exam_type, seating_mode, academic_year, session, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
        `).run(
          examId, name, subject, typeof body.subjectCode === "string" ? body.subjectCode.trim() : "",
          maximumMarks, examDate, typeof body.reportingTime === "string" ? body.reportingTime.trim() : null,
          startTime, endTime, branch, semester, status,
          examType, seatingMode,
          typeof body.academicYear === "string" ? body.academicYear.trim() : "",
          session,
          new Date().toISOString()
        );
        auditAdmin(actor, "EXAMINATION_CREATED", { examId: examId, name: name });
      } catch (error) {
        sendJson(response, 503, { message: "Examination could not be saved." });
        return;
      }
      sendJson(response, 201, { id: examId, name: name, status: status });
      return;
    }

    const examMatch = url.pathname.match(/^\/api\/admin\/exams\/([^/]+)$/);
    if (examMatch) {
      const examId = decodeURIComponent(examMatch[1]);
      if (request.method === "PATCH") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const existing = database.prepare("SELECT * FROM examinations WHERE exam_id = ?").get(examId);
        if (!existing) {
          sendJson(response, 404, { message: "Examination was not found." });
          return;
        }
        const body = await readJson(request);
        const next = {
          name: typeof body.name === "string" ? body.name.trim() : existing.name,
          subject: typeof body.subject === "string" ? body.subject.trim() : existing.subject,
          subjectCode: typeof body.subjectCode === "string" ? body.subjectCode.trim() : (existing.subject_code || ""),
          maximumMarks: body.maximumMarks == null ? existing.max_marks : Number(body.maximumMarks),
          examDate: typeof body.examDate === "string" ? body.examDate.trim() : existing.exam_date,
          reportingTime: typeof body.reportingTime === "string" ? body.reportingTime.trim() : (existing.reporting_time || ""),
          startTime: typeof body.startTime === "string" ? body.startTime.trim() : existing.start_time,
          endTime: typeof body.endTime === "string" ? body.endTime.trim() : existing.end_time,
          branch: typeof body.branch === "string" ? body.branch.trim() : existing.branch,
          semester: body.semester == null ? Number(existing.semester) : Number(body.semester),
          examType: typeof body.examType === "string" ? body.examType.trim().toUpperCase() : (existing.exam_type || "SESSIONAL"),
          seatingMode: typeof body.seatingMode === "string"
            ? body.seatingMode.trim().toUpperCase()
            : (existing.seating_mode || defaultSeatingMode(existing.exam_type || "SESSIONAL")),
          academicYear: typeof body.academicYear === "string" ? body.academicYear.trim() : (existing.academic_year || ""),
          session: typeof body.session === "string" ? body.session.trim().toUpperCase() : (existing.session || "MORNING"),
          status: normalizeExamStatus(body.status == null ? existing.status : body.status)
        };
        if (!next.name || !next.subject || !next.branch || !/^\d{4}-\d{2}-\d{2}$/.test(next.examDate) ||
            !/^\d{2}:\d{2}$/.test(next.startTime) || !/^\d{2}:\d{2}$/.test(next.endTime) ||
            next.endTime <= next.startTime || !Number.isInteger(next.semester) || next.semester < 1 || next.semester > 8 ||
            !Number.isInteger(next.maximumMarks) || next.maximumMarks < 1 || next.maximumMarks > 10000 ||
            !next.status || !["SESSIONAL", "SESSIONAL_1", "SESSIONAL_2", "SEMESTER", "END_SEMESTER"].includes(next.examType) ||
            !["PAIRED", "SINGLE"].includes(next.seatingMode)) {
          sendJson(response, 400, { message: "Examination details are invalid." });
          return;
        }
        database.prepare(`
          UPDATE examinations SET name=?, subject=?, subject_code=?, max_marks=?, exam_date=?, reporting_time=?,
            start_time=?, end_time=?, branch=?, semester=?, status=?, exam_type=?, seating_mode=?,
            academic_year=?, session=?
          WHERE exam_id=?
        `).run(next.name, next.subject, next.subjectCode, next.maximumMarks, next.examDate,
          next.reportingTime || null, next.startTime, next.endTime, next.branch,
          next.semester, next.status, next.examType, next.seatingMode,
          next.academicYear, next.session, examId);
        auditAdmin(getAdmin(request), "EXAMINATION_UPDATED", { examId: examId });
        sendJson(response, 200, { id: examId });
        return;
      }
      if (request.method === "DELETE") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const result = database.prepare("DELETE FROM examinations WHERE exam_id=?").run(examId);
        if (result.changes === 0) {
          sendJson(response, 404, { message: "Examination was not found." });
          return;
        }
        auditAdmin(getAdmin(request), "EXAMINATION_DELETED", { examId: examId });
        response.writeHead(204, { "Cache-Control": "no-store" });
        response.end();
        return;
      }
    }

    const hallMatch = url.pathname.match(/^\/api\/admin\/exams\/([^/]+)\/halls$/);
    if (hallMatch) {
      const examId = decodeURIComponent(hallMatch[1]);
      const exam = database.prepare("SELECT * FROM examinations WHERE exam_id=?").get(examId);
      if (!exam) {
        sendJson(response, 404, { message: "Examination was not found." });
        return;
      }
      if (request.method === "GET") {
        const rooms = database.prepare(`
          SELECT rooms.*, examination_halls.assigned_at
          FROM examination_halls
          JOIN rooms ON rooms.room_id = examination_halls.room_id
          WHERE examination_halls.exam_id=?
          ORDER BY rooms.floor_code, rooms.hall_number, rooms.room_id
        `).all(examId);
        sendJson(response, 200, {
          items: rooms.map(function (room) {
            return {
              roomCode: room.hall_code || room.room_id,
              name: room.hall_name || room.room_id,
              building: room.building,
              floor: room.floor,
              floorCode: room.floor_code || "",
              capacity: room.capacity,
              seatsPerBench: room.seats_per_bench || 2,
              assignedAt: room.assigned_at
            };
          })
        });
        return;
      }
      if (request.method === "POST") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const body = await readJson(request);
        const roomIds = Array.isArray(body.roomIds)
          ? Array.from(new Set(body.roomIds.map(function (id) { return String(id).trim().toUpperCase(); }).filter(Boolean)))
          : [];
        if (!roomIds.length) {
          sendJson(response, 400, { message: "Select at least one examination hall." });
          return;
        }
        const now = new Date().toISOString();
        try {
          database.exec("BEGIN IMMEDIATE");
          for (const roomId of roomIds) {
            const room = database.prepare("SELECT * FROM rooms WHERE room_id=? OR hall_code=? COLLATE NOCASE")
              .get(roomId, roomId);
            if (!room || !room.is_active) {
              database.exec("ROLLBACK");
              sendJson(response, 400, { message: "One selected hall is invalid or inactive." });
              return;
            }
            const conflict = database.prepare(`
              SELECT examinations.exam_id, examinations.name
              FROM examination_halls
              JOIN examinations ON examinations.exam_id = examination_halls.exam_id
              WHERE examination_halls.room_id=?
                AND examination_halls.exam_id<>?
                AND examinations.exam_date=?
                AND examinations.status NOT IN ('Cancelled', 'CANCELLED')
                AND examinations.start_time < ?
                AND examinations.end_time > ?
            `).get(room.room_id, examId, exam.exam_date, exam.end_time, exam.start_time);
            if (conflict) {
              database.exec("ROLLBACK");
              sendJson(response, 409, {
                message: "Hall " + (room.hall_code || room.room_id) +
                  " overlaps examination " + conflict.name + " at the selected date and time."
              });
              return;
            }
            database.prepare(`
              INSERT OR IGNORE INTO examination_halls (exam_id, room_id, assigned_at)
              VALUES (?, ?, ?)
            `).run(examId, room.room_id, now);
          }
          database.exec("COMMIT");
        } catch (error) {
          try { database.exec("ROLLBACK"); } catch (_) {}
          sendJson(response, 503, { message: "Hall assignments could not be saved." });
          return;
        }
        auditAdmin(getAdmin(request), "EXAMINATION_HALLS_ASSIGNED", { examId: examId, roomIds: roomIds });
        sendJson(response, 200, { examId: examId, assigned: roomIds.length });
        return;
      }
      if (request.method === "DELETE") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const roomId = (url.searchParams.get("roomId") || "").trim();
        if (!roomId) {
          sendJson(response, 400, { message: "Hall code is required." });
          return;
        }
        const room = database.prepare("SELECT room_id FROM rooms WHERE room_id=? OR hall_code=? COLLATE NOCASE")
          .get(roomId, roomId);
        if (room) database.prepare("DELETE FROM examination_halls WHERE exam_id=? AND room_id=?").run(examId, room.room_id);
        auditAdmin(getAdmin(request), "EXAMINATION_HALL_REMOVED", { examId: examId, roomId: roomId });
        response.writeHead(204, { "Cache-Control": "no-store" });
        response.end();
        return;
      }
    }

    sendJson(response, 404, { message: "Examination endpoint was not found." });
  }

  async function handleRoomApi(request, response, url) {
    if (request.method === "GET" && url.pathname === "/api/admin/rooms/overview") {
      const floorFilter = (url.searchParams.get("floor") || "").trim().toUpperCase();
      const examId = (url.searchParams.get("examId") || "").trim();
      const dateFilter = (url.searchParams.get("date") || "").trim();
      const sessionFilter = (url.searchParams.get("session") || "").trim().toUpperCase();
      let rooms = database.prepare("SELECT * FROM rooms ORDER BY floor_code, hall_number, room_id").all();
      const sections = {};
      rooms.forEach(function (room) {
        const floorCode = (room.floor_code || room.floor || "CUSTOM").toUpperCase();
        if (floorFilter && floorCode !== floorFilter) return;
        let occupied = 0;
        if (examId) {
          occupied = database.prepare(`
            SELECT COUNT(*) AS count FROM seating_allocations
            WHERE room_id=? AND exam_id=? AND is_published=1
          `).get(room.room_id, examId).count;
        } else if (dateFilter || sessionFilter) {
          let query = `
            SELECT COUNT(*) AS count
            FROM seating_allocations
            JOIN examinations ON examinations.exam_id = seating_allocations.exam_id
            WHERE seating_allocations.room_id=? AND seating_allocations.is_published=1
          `;
          const params = [room.room_id];
          if (dateFilter) { query += " AND examinations.exam_date=?"; params.push(dateFilter); }
          if (sessionFilter) { query += " AND examinations.session=?"; params.push(sessionFilter); }
          occupied = database.prepare(query).get(...params).count;
        } else {
          occupied = database.prepare(`
            SELECT COUNT(*) AS count FROM seating_allocations
            WHERE room_id=? AND is_published=1
          `).get(room.room_id).count;
        }
        let available = Math.max(0, room.capacity - occupied);
        const label = floorCode === "GF" ? "GROUND FLOOR" :
          floorCode === "FF" ? "FIRST FLOOR" :
          floorCode === "SF" ? "SECOND FLOOR" :
          floorCode === "TF" ? "THIRD FLOOR" : floorCode + " FLOOR";
        if (!sections[label]) sections[label] = [];
        sections[label].push({
          roomCode: room.hall_code || room.room_id,
          name: room.hall_name || room.room_id,
          floorCode: floorCode,
          capacity: room.capacity,
          occupied: occupied,
          available: available,
          isActive: Boolean(room.is_active)
        });
      });
      sendJson(response, 200, { sections: sections, examId: examId, date: dateFilter, session: sessionFilter });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/admin/rooms") {
      const search = (url.searchParams.get("search") || "").trim().toLowerCase();
      const rows = database.prepare("SELECT * FROM rooms ORDER BY room_id").all();
      const items = rows.filter(function (room) {
        return !search || [room.room_id, room.hall_code, room.hall_name, room.building, room.floor]
          .join(" ").toLowerCase().includes(search);
      }).map(function (room) {
        return {
          id: room.room_id,
          roomCode: room.hall_code || room.room_id,
          name: room.hall_name || room.room_id,
          building: room.building,
          floor: room.floor,
          floorCode: room.floor_code || room.floor,
          hallNumber: room.hall_number || null,
          rows: room.rows,
          columns: room.columns,
          benchesPerRow: room.benches_per_row || room.columns,
          seatsPerBench: room.seats_per_bench || 2,
          capacity: room.capacity,
          accessibleSeats: room.accessible_seats || 0,
          status: room.status,
          isActive: Boolean(room.is_active)
        };
      });
      sendJson(response, 200, { items: items, total: items.length });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/admin/rooms") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      const body = await readJson(request);
      const floorCodeInput = typeof body.floorCode === "string" ? body.floorCode.trim().toUpperCase() : "";
      const hallNumber = Number(body.hallNumber);
      const floorCode = floorCodeInput || "GF";
      const generatedCode = Number.isInteger(hallNumber) && hallNumber > 0
        ? floorCode + " " + String(hallNumber).padStart(2, "0")
        : "";
      const roomCode = typeof body.roomCode === "string" && body.roomCode.trim()
        ? body.roomCode.trim().toUpperCase()
        : generatedCode;
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const building = typeof body.building === "string" ? body.building.trim() : "";
      const floor = typeof body.floor === "string" && body.floor.trim()
        ? body.floor.trim()
        : (floorCode === "GF" ? "Ground Floor" :
          floorCode === "FF" ? "First Floor" :
          floorCode === "SF" ? "Second Floor" :
          floorCode === "TF" ? "Third Floor" : floorCode);
      const rows = Number(body.rows);
      const columns = Number(body.benchesPerRow == null ? body.columns : body.benchesPerRow);
      const seatsPerBench = Number(body.seatsPerBench == null ? 2 : body.seatsPerBench);
      const accessibleSeats = Number(body.accessibleSeats || 0);
      if (!roomCode || !building || !floor || !Number.isInteger(rows) || rows < 1 ||
          !Number.isInteger(columns) || columns < 1 ||
          !Number.isInteger(seatsPerBench) || seatsPerBench < 1 || accessibleSeats < 0) {
        sendJson(response, 400, { message: "Room details are incomplete or invalid." });
        return;
      }
      const capacity = rows * columns * seatsPerBench;
      if (accessibleSeats > capacity) {
        sendJson(response, 400, { message: "Accessible seats cannot exceed hall capacity." });
        return;
      }
      try {
        database.prepare(`
          INSERT INTO rooms (
            room_id, building, floor, rows, columns, capacity, status,
            hall_code, hall_name, benches_per_row, seats_per_bench, floor_code,
            hall_number, accessible_seats, is_active, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'Available', ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `).run(roomCode, building, floor, rows, columns, capacity, roomCode,
          name || roomCode, columns, seatsPerBench, floorCode,
          Number.isInteger(hallNumber) ? hallNumber : null,
          accessibleSeats, new Date().toISOString());
        auditAdmin(getAdmin(request), "HALL_CREATED", { roomId: roomCode, name: name || roomCode });
      } catch (error) {
        sendJson(response, 409, { message: "A room with that hall code already exists." });
        return;
      }
      sendJson(response, 201, { id: roomCode });
      return;
    }

    const roomMatch = url.pathname.match(/^\/api\/admin\/rooms\/([^/]+)$/);
    if (roomMatch) {
      const roomId = decodeURIComponent(roomMatch[1]);
      if (request.method === "PATCH") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const existing = database.prepare("SELECT * FROM rooms WHERE room_id=?").get(roomId);
        if (!existing) {
          sendJson(response, 404, { message: "Room was not found." });
          return;
        }
        const body = await readJson(request);
        const rows = body.rows == null ? existing.rows : Number(body.rows);
        const columns = body.benchesPerRow == null
          ? (body.columns == null ? existing.columns : Number(body.columns))
          : Number(body.benchesPerRow);
        const seatsPerBench = body.seatsPerBench == null
          ? (existing.seats_per_bench || 2)
          : Number(body.seatsPerBench);
        const capacity = body.capacity == null
          ? rows * columns * seatsPerBench
          : Number(body.capacity);
        const name = typeof body.name === "string" ? body.name.trim() : (existing.hall_name || existing.room_id);
        const building = typeof body.building === "string" ? body.building.trim() : existing.building;
        const floor = typeof body.floor === "string" ? body.floor.trim() : existing.floor;
        const accessibleSeats = body.accessibleSeats == null ? (existing.accessible_seats || 0) : Number(body.accessibleSeats);
        const status = typeof body.status === "string" ? body.status : existing.status;
        const nextHallNumber = body.hallNumber === undefined
          ? existing.hall_number
          : (body.hallNumber === null || body.hallNumber === "" ? null : Number(body.hallNumber));
        if (!building || !floor || !["Available", "Occupied"].includes(status) ||
            !Number.isInteger(rows) || rows < 1 || !Number.isInteger(columns) || columns < 1 ||
            !Number.isInteger(seatsPerBench) || seatsPerBench < 1 ||
            (nextHallNumber != null && (!Number.isInteger(nextHallNumber) || nextHallNumber < 1)) ||
            accessibleSeats < 0 || accessibleSeats > capacity) {
          sendJson(response, 400, { message: "Room details are invalid." });
          return;
        }
        const nextRoomCode = typeof body.roomCode === "string" && body.roomCode.trim()
          ? body.roomCode.trim().toUpperCase()
          : (existing.hall_code || roomId);
        const duplicate = database.prepare(
          "SELECT room_id FROM rooms WHERE hall_code=? COLLATE NOCASE AND room_id<>?"
        ).get(nextRoomCode, roomId);
        if (duplicate) {
          sendJson(response, 409, { message: "That hall code is already in use." });
          return;
        }
        const nextFloorCode = typeof body.floorCode === "string" ? body.floorCode.trim().toUpperCase() : (existing.floor_code || "");
        const nextIsActive = body.isActive == null ? existing.is_active : (body.isActive ? 1 : 0);
        try {
          database.exec("BEGIN IMMEDIATE");
          if (nextRoomCode !== roomId) {
            if (database.prepare("SELECT 1 FROM rooms WHERE room_id=?").get(nextRoomCode)) {
              database.exec("ROLLBACK");
              sendJson(response, 409, { message: "That hall code is already in use." });
              return;
            }
            database.prepare("UPDATE rooms SET hall_code=NULL WHERE room_id=?").run(roomId);
            database.prepare(`
              INSERT INTO rooms (
                room_id, building, floor, rows, columns, capacity, status,
                hall_code, hall_name, benches_per_row, seats_per_bench,
                floor_code, hall_number, accessible_seats, is_active, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(nextRoomCode, building, floor, rows, columns, capacity, status,
              nextRoomCode, name || nextRoomCode, columns, seatsPerBench,
              nextFloorCode, nextHallNumber, accessibleSeats, nextIsActive, existing.created_at);
            database.prepare("UPDATE seating_allocations SET room_id=? WHERE room_id=?").run(nextRoomCode, roomId);
            database.prepare("UPDATE invigilator_assignments SET room_id=? WHERE room_id=?").run(nextRoomCode, roomId);
            database.prepare("UPDATE examination_halls SET room_id=? WHERE room_id=?").run(nextRoomCode, roomId);
            database.prepare("UPDATE attendance SET room_id=? WHERE room_id=?").run(nextRoomCode, roomId);
            database.prepare("UPDATE invigilators SET room_id=? WHERE room_id=?").run(nextRoomCode, roomId);
            database.prepare("DELETE FROM rooms WHERE room_id=?").run(roomId);
          } else {
            database.prepare(`
              UPDATE rooms SET building=?, floor=?, rows=?, columns=?, capacity=?, status=?,
                hall_code=?, hall_name=?, benches_per_row=?, seats_per_bench=?,
                floor_code=?, hall_number=?, accessible_seats=?,
                is_active=? WHERE room_id=?
            `).run(building, floor, rows, columns, capacity, status,
              nextRoomCode, name || nextRoomCode, columns, seatsPerBench,
              nextFloorCode, nextHallNumber, accessibleSeats, nextIsActive, roomId);
          }
          database.exec("COMMIT");
        } catch (error) {
          try { database.exec("ROLLBACK"); } catch (_) {}
          sendJson(response, 409, { message: "That hall code is already in use or the hall is linked to existing records." });
          return;
        }
        auditAdmin(getAdmin(request), "HALL_UPDATED", { roomId: nextRoomCode });
        sendJson(response, 200, { id: nextRoomCode });
        return;
      }
      if (request.method === "DELETE") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const result = database.prepare("DELETE FROM rooms WHERE room_id=?").run(roomId);
        if (result.changes === 0) {
          sendJson(response, 404, { message: "Room was not found." });
          return;
        }
        auditAdmin(getAdmin(request), "HALL_DELETED", { roomId: roomId });
        response.writeHead(204, { "Cache-Control": "no-store" });
        response.end();
        return;
      }
    }
    sendJson(response, 404, { message: "Room endpoint was not found." });
  }

  async function handleInvigilatorApi(request, response, url) {
    if (request.method === "GET" && url.pathname === "/api/admin/invigilators") {
      const search = (url.searchParams.get("search") || "").trim().toLowerCase();
      const rows = database.prepare("SELECT * FROM invigilators ORDER BY full_name").all();
      const items = rows.filter(function (row) {
        return !search || [row.employee_id, row.full_name, row.department, row.contact]
          .join(" ").toLowerCase().includes(search);
      }).map(function (row) {
        const assignments = database.prepare(`
          SELECT invigilator_assignments.exam_id, invigilator_assignments.room_id,
            examinations.name AS exam_name, examinations.exam_date,
            examinations.start_time, examinations.end_time
          FROM invigilator_assignments
          JOIN examinations ON examinations.exam_id = invigilator_assignments.exam_id
          WHERE invigilator_assignments.employee_id=?
          ORDER BY examinations.exam_date, examinations.start_time
        `).all(row.employee_id);
        return {
          id: row.employee_id,
          employeeId: row.employee_id,
          name: row.full_name,
          department: row.department,
          contact: row.contact,
          isActive: Boolean(row.is_active),
          assignments: assignments
        };
      });
      sendJson(response, 200, { items: items, total: items.length });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/admin/invigilators") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      const body = await readJson(request);
      const employeeId = typeof body.employeeId === "string" ? body.employeeId.trim() : "";
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const department = typeof body.department === "string" ? body.department.trim() : "";
      const contact = typeof body.contact === "string" ? body.contact.trim() : "";
      if (!employeeId || !name || !department || !contact) {
        sendJson(response, 400, { message: "Invigilator details are incomplete." });
        return;
      }
      try {
        database.prepare(`
          INSERT INTO invigilators (
            employee_id, full_name, department, contact, exam_id, room_id, is_active, created_at
          ) VALUES (?, ?, ?, ?, NULL, NULL, 1, ?)
        `).run(employeeId, name, department, contact, new Date().toISOString());
        auditAdmin(getAdmin(request), "INVIGILATOR_CREATED", { employeeId: employeeId });
      } catch (error) {
        sendJson(response, 409, { message: "An invigilator with that employee ID already exists." });
        return;
      }
      sendJson(response, 201, { id: employeeId });
      return;
    }

    const match = url.pathname.match(/^\/api\/admin\/invigilators\/([^/]+)(?:\/assign)?$/);
    if (match) {
      const employeeId = decodeURIComponent(match[1]);
      if (request.method === "PATCH") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const existing = database.prepare("SELECT * FROM invigilators WHERE employee_id=?").get(employeeId);
        if (!existing) {
          sendJson(response, 404, { message: "Invigilator was not found." });
          return;
        }
        const body = await readJson(request);
        database.prepare(`
          UPDATE invigilators SET full_name=?, department=?, contact=?, is_active=?
          WHERE employee_id=?
        `).run(
          typeof body.name === "string" ? body.name.trim() : existing.full_name,
          typeof body.department === "string" ? body.department.trim() : existing.department,
          typeof body.contact === "string" ? body.contact.trim() : existing.contact,
          body.isActive == null ? existing.is_active : (body.isActive ? 1 : 0),
          employeeId
        );
        auditAdmin(getAdmin(request), "INVIGILATOR_UPDATED", { employeeId: employeeId });
        sendJson(response, 200, { id: employeeId });
        return;
      }
      if (request.method === "DELETE") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const result = database.prepare("DELETE FROM invigilators WHERE employee_id=?").run(employeeId);
        if (result.changes === 0) {
          sendJson(response, 404, { message: "Invigilator was not found." });
          return;
        }
        auditAdmin(getAdmin(request), "INVIGILATOR_DELETED", { employeeId: employeeId });
        response.writeHead(204, { "Cache-Control": "no-store" });
        response.end();
        return;
      }
      if (request.method === "POST" && url.pathname.endsWith("/assign")) {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const invigilator = database.prepare("SELECT * FROM invigilators WHERE employee_id=?").get(employeeId);
        if (!invigilator) {
          sendJson(response, 404, { message: "Invigilator was not found." });
          return;
        }
        if (!invigilator.is_active) {
          sendJson(response, 409, { message: "Inactive invigilators cannot be assigned examination duty." });
          return;
        }
        const body = await readJson(request);
        const examId = typeof body.examId === "string" ? body.examId.trim() : "";
        const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
        const exam = database.prepare("SELECT * FROM examinations WHERE exam_id=?").get(examId);
        const room = database.prepare("SELECT * FROM rooms WHERE room_id=? OR hall_code=? COLLATE NOCASE").get(roomId, roomId);
        if (!exam || !room || !room.is_active || String(exam.status).toLowerCase() === "cancelled") {
          sendJson(response, 400, { message: "Select a valid active examination and hall." });
          return;
        }
        const conflict = database.prepare(`
          SELECT examinations.exam_id
          FROM invigilator_assignments
          JOIN examinations ON examinations.exam_id = invigilator_assignments.exam_id
          WHERE invigilator_assignments.employee_id=?
            AND examinations.exam_date=? 
            AND examinations.start_time < ?
            AND examinations.end_time > ?
        `).get(employeeId, exam.exam_date, exam.end_time, exam.start_time);
        if (conflict) {
          sendJson(response, 409, { message: "This invigilator is already assigned during overlapping timings." });
          return;
        }
        try {
          database.prepare(`
            INSERT INTO invigilator_assignments (
              employee_id, exam_id, room_id, created_at
            ) VALUES (?, ?, ?, ?)
          `).run(employeeId, examId, room.room_id, new Date().toISOString());
        } catch (error) {
          sendJson(response, 409, { message: "This hall duty is already assigned." });
          return;
        }
        auditAdmin(getAdmin(request), "INVIGILATOR_ASSIGNED", { employeeId: employeeId, examId: examId, roomId: room.room_id });
        sendJson(response, 201, { employeeId: employeeId, examId: examId, roomId: room.room_id });
        return;
      }
    }
    sendJson(response, 404, { message: "Invigilator endpoint was not found." });
  }

  async function handleNoticeApi(request, response, url) {
    if (request.method === "GET" && url.pathname === "/api/admin/notices") {
      const items = database.prepare("SELECT * FROM notices ORDER BY is_published DESC, created_at DESC").all()
        .map(function (row) {
          return {
            id: row.id,
            title: row.title,
            body: row.body,
            category: row.category,
            isPublished: Boolean(row.is_published),
            createdAt: row.created_at,
            updatedAt: row.updated_at
          };
        });
      sendJson(response, 200, { items: items, total: items.length });
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/admin/notices") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      const body = await readJson(request);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const noticeBody = typeof body.body === "string" ? body.body.trim() : "";
      if (!title || !noticeBody) {
        sendJson(response, 400, { message: "Notice title and body are required." });
        return;
      }
      const now = new Date().toISOString();
      const actor = getAdmin(request);
      const result = database.prepare(`
        INSERT INTO notices (
          title, body, category, is_published, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(title, noticeBody,
        typeof body.category === "string" ? body.category.trim().toUpperCase() : "NOTICE",
        body.isPublished ? 1 : 0, actor ? actor.id : null, now, now);
      auditAdmin(actor, "NOTICE_CREATED", { noticeId: result.lastInsertRowid, title: title });
      sendJson(response, 201, { id: result.lastInsertRowid });
      return;
    }
    const noticeMatch = url.pathname.match(/^\/api\/admin\/notices\/([1-9]\d*)$/);
    if (noticeMatch) {
      const noticeId = Number(noticeMatch[1]);
      const existing = database.prepare("SELECT * FROM notices WHERE id=?").get(noticeId);
      if (!existing) {
        sendJson(response, 404, { message: "Notice was not found." });
        return;
      }
      if (request.method === "PATCH") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        const body = await readJson(request);
        const now = new Date().toISOString();
        database.prepare(`
          UPDATE notices SET title=?, body=?, category=?, is_published=?, updated_at=? WHERE id=?
        `).run(
          typeof body.title === "string" ? body.title.trim() : existing.title,
          typeof body.body === "string" ? body.body.trim() : existing.body,
          typeof body.category === "string" ? body.category.trim().toUpperCase() : existing.category,
          body.isPublished == null ? existing.is_published : (body.isPublished ? 1 : 0),
          now, noticeId
        );
        auditAdmin(getAdmin(request), "NOTICE_UPDATED", { noticeId: noticeId });
        sendJson(response, 200, { id: noticeId });
        return;
      }
      if (request.method === "DELETE") {
        if (!requestHasSameOrigin(request)) {
          sendJson(response, 403, { message: "Request origin was not accepted." });
          return;
        }
        database.prepare("DELETE FROM notices WHERE id=?").run(noticeId);
        auditAdmin(getAdmin(request), "NOTICE_DELETED", { noticeId: noticeId });
        response.writeHead(204, { "Cache-Control": "no-store" });
        response.end();
        return;
      }
    }
    sendJson(response, 404, { message: "Notice endpoint was not found." });
  }

  function handleActivityApi(request, response, url) {
    if (request.method !== "GET" || url.pathname !== "/api/admin/activity") {
      sendJson(response, 404, { message: "Activity endpoint was not found." });
      return;
    }
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
    const rows = database.prepare(`
      SELECT admin_audit_log.id, admin_audit_log.action, admin_audit_log.details,
        admin_audit_log.created_at, admins.email, admins.full_name
      FROM admin_audit_log
      LEFT JOIN admins ON admins.id = admin_audit_log.actor_admin_id
      ORDER BY admin_audit_log.created_at DESC, admin_audit_log.id DESC
      LIMIT ?
    `).all(limit);
    sendJson(response, 200, {
      items: rows.map(function (row) {
        return {
          id: row.id,
          action: row.action,
          details: row.details,
          createdAt: row.created_at,
          adminName: row.full_name || row.email || "System"
        };
      })
    });
  }

  async function handleSeatingApi(request, response, url) {
    if (request.method === "GET" && url.pathname === "/api/admin/seating/plans") {
      const examId = url.searchParams.get("examId") || "";
      let plans = database.prepare(`
        SELECT seating_plans.*, examinations.name AS exam_name,
          examinations.seating_mode AS seating_mode
        FROM seating_plans
        JOIN examinations ON examinations.exam_id = seating_plans.exam_id
        ORDER BY seating_plans.created_at DESC
      `).all();
      if (examId) plans = plans.filter(function (plan) { return plan.exam_id === examId; });
      sendJson(response, 200, {
        items: plans.map(function (plan) {
          const allocations = database.prepare(`
            SELECT seating_allocations.*, rooms.building, rooms.room_id,
              rooms.rows AS room_rows, rooms.benches_per_row,
              rooms.columns AS room_columns
            FROM seating_allocations
            JOIN rooms ON rooms.room_id=seating_allocations.room_id
            WHERE exam_id=? AND plan_id=?
            ORDER BY seating_allocations.row_number, seating_allocations.column_number
          `).all(plan.exam_id, plan.id);
          const pendingPairingStudents = database.prepare(`
            SELECT roll_number, full_name, branch_code, reason
            FROM pending_pairing_students
            WHERE plan_id=?
            ORDER BY branch_code, roll_number
          `).all(plan.id);
          return {
            id: plan.id,
            examId: plan.exam_id,
            examName: plan.exam_name,
            seatingMode: plan.seating_mode || "PAIRED",
            version: plan.version,
            status: plan.status,
            createdAt: plan.created_at,
            publishedAt: plan.published_at,
            pendingPairingStudents: pendingPairingStudents.map(function (student) {
              return {
                rollNumber: student.roll_number,
                fullName: student.full_name,
                branchCode: student.branch_code,
                reason: student.reason
              };
            }),
            allocations: allocations.map(function (allocation) {
              return {
                id: allocation.id,
                studentId: allocation.student_id,
                roomId: allocation.room_id,
                seatNumber: allocation.seat_number,
                rowNumber: allocation.row_number,
                columnNumber: allocation.column_number,
                roomRows: allocation.room_rows,
                benchesPerRow: allocation.benches_per_row || allocation.room_columns
              };
            })
          };
        })
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/admin/seating/generate") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      const body = await readJson(request);
      const examId = typeof body.examId === "string" ? body.examId.trim() : "";
      const requestedRoomIds = Array.isArray(body.roomIds)
        ? body.roomIds.map(function (id) { return String(id).trim().toUpperCase(); }).filter(Boolean)
        : (typeof body.roomId === "string" && body.roomId.trim() ? [body.roomId.trim().toUpperCase()] : []);
      const exam = database.prepare("SELECT * FROM examinations WHERE exam_id=?").get(examId);
      if (!exam || !requestedRoomIds.length) {
        sendJson(response, 400, { message: "Select a valid examination and at least one hall." });
        return;
      }
      if (new Set(requestedRoomIds).size !== requestedRoomIds.length) {
        sendJson(response, 400, { message: "A hall can only be selected once." });
        return;
      }
      const studentsPerBench = (exam.seating_mode || defaultSeatingMode(exam.exam_type)) === "SINGLE" ? 1 : 2;
      const pairingGroups = studentsPerBench === 2
        ? database.prepare(`
          SELECT technical_branch, core_branch, priority
          FROM exam_branch_pairings
          WHERE exam_id=? AND is_active=1
          ORDER BY priority, id
        `).all(examId)
        : [];
      if (studentsPerBench === 2 && pairingGroups.length === 0) {
        sendJson(response, 409, {
          message: "Configure at least one Admin-approved Technical/Core branch pairing before generating paired seating."
        });
        return;
      }
      const rooms = [];
      for (const roomId of requestedRoomIds) {
        const room = database.prepare("SELECT * FROM rooms WHERE room_id=? OR hall_code=? COLLATE NOCASE")
          .get(roomId, roomId);
        if (!room || !room.is_active) {
          sendJson(response, 400, { message: "One selected hall is invalid or inactive." });
          return;
        }
        if (Number(room.seats_per_bench || 2) < studentsPerBench) {
          sendJson(response, 409, {
            message: "Hall " + (room.hall_code || room.room_id) +
              " does not have enough seats per bench for this examination's seating mode."
          });
          return;
        }
        rooms.push(room);
      }

      const studentItems = [];
      try {
        let page = 1;
        let pages = 1;
        do {
          const params = new URLSearchParams({
            page: String(page),
            per_page: "100",
            sort: "roll_number",
            direction: "asc"
          });
          if (studentsPerBench === 1 && typeof body.branch === "string" && body.branch.trim()) {
            params.set("branch", body.branch.trim());
          }
          if (body.semester != null && String(body.semester).trim()) params.set("semester", String(body.semester).trim());
          const upstream = await fetchStudentApi(request, "/api/admin/students?" + params.toString());
          const studentPayload = await upstream.json();
          if (!upstream.ok) throw new Error(studentPayload.message || "Student records could not be loaded.");
          studentItems.push.apply(studentItems, studentPayload.items || []);
          pages = Number(studentPayload.pages) || 1;
          page += 1;
          if (page > 1001) throw new Error("Student list exceeds the seating planning limit.");
        } while (page <= pages);
      } catch (error) {
        sendJson(response, 503, { message: "Eligible students could not be loaded from the student database." });
        return;
      }

      const participatingBranches = new Set();
      pairingGroups.forEach(function (group) {
        participatingBranches.add(group.technical_branch.toUpperCase());
        participatingBranches.add(group.core_branch.toUpperCase());
      });
      const eligible = studentItems.filter(function (student) {
        const branchCode = String(student.branchCode || "").toUpperCase();
        const registrationOk = !student.registrationStatus || student.registrationStatus === "APPROVED";
        return student.accountStatus === "ACTIVE" && registrationOk &&
          (studentsPerBench === 2
            ? participatingBranches.has(branchCode)
            : (!body.branch || branchCode === String(body.branch).toUpperCase())) &&
          (!body.semester || String(student.semester) === String(body.semester));
      });
      if (eligible.length === 0) {
        sendJson(response, 409, {
          message: "No eligible active students matched the selected examination filters."
        });
        return;
      }
      let allocationStudents = eligible;
      let pendingStudents = [];
      if (studentsPerBench === 2) {
        const unassigned = new Set(eligible.map(function (student) {
          return String(student.studentId || student.rollNumber);
        }));
        allocationStudents = [];
        pairingGroups.forEach(function (group) {
          const technicalStudents = eligible.filter(function (student) {
            return unassigned.has(String(student.studentId || student.rollNumber)) &&
              String(student.branchCode || "").toUpperCase() === group.technical_branch.toUpperCase();
          });
          const coreStudents = eligible.filter(function (student) {
            return unassigned.has(String(student.studentId || student.rollNumber)) &&
              String(student.branchCode || "").toUpperCase() === group.core_branch.toUpperCase();
          });
          const pairs = Math.min(technicalStudents.length, coreStudents.length);
          for (let index = 0; index < pairs; index += 1) {
            allocationStudents.push(technicalStudents[index], coreStudents[index]);
            unassigned.delete(String(technicalStudents[index].studentId || technicalStudents[index].rollNumber));
            unassigned.delete(String(coreStudents[index].studentId || coreStudents[index].rollNumber));
          }
        });
        pendingStudents = eligible.filter(function (student) {
          return unassigned.has(String(student.studentId || student.rollNumber));
        });
      }
      const roomCapacities = rooms.map(function (room) {
        const benchesPerRow = Math.max(1, Number(room.benches_per_row) || Number(room.columns) || 1);
        const benchCount = Math.max(1, Number(room.rows) || 1) * benchesPerRow;
        const physicalCapacity = Number(room.capacity) || benchCount * Number(room.seats_per_bench || 2);
        const usableCapacity = Math.min(physicalCapacity, benchCount * studentsPerBench);
        return studentsPerBench === 2 ? Math.floor(usableCapacity / 2) * 2 : usableCapacity;
      });
      const capacity = roomCapacities.reduce(function (total, roomCapacity) {
        return total + roomCapacity;
      }, 0);
      if (allocationStudents.length > capacity) {
        sendJson(response, 409, { message:
          "Hall capacity is insufficient. " + allocationStudents.length + " eligible students require " +
          allocationStudents.length + " seats but this hall has " + capacity + "."
        });
        return;
      }

      const latest = database.prepare(
        "SELECT COALESCE(MAX(version), 0) AS version FROM seating_plans WHERE exam_id=?"
      ).get(examId);
      const version = latest.version + 1;
      const now = new Date().toISOString();
      const placeholderPasswordHash = await dummyHashPromise;
      let planId;
      try {
        database.exec("BEGIN IMMEDIATE");
        const planResult = database.prepare(`
          INSERT INTO seating_plans (exam_id, version, status, branch_sequence, created_by, created_at)
          VALUES (?, ?, 'DRAFT', ?, ?, ?)
        `).run(
          examId,
          version,
          studentsPerBench === 2 ? JSON.stringify(pairingGroups) : "SINGLE",
          getAdmin(request).id,
          now
        );
        planId = planResult.lastInsertRowid;
        database.prepare("UPDATE seating_allocations SET is_published=0 WHERE exam_id=?").run(examId);
        eligible.forEach(function (student) {
          const studentId = student.studentId || student.rollNumber;
          const rollNumber = student.rollNumber || studentId;
          const existingNodeStudent = database.prepare(
            "SELECT student_id FROM students WHERE student_id=?"
          ).get(studentId);
          if (!existingNodeStudent) {
            database.prepare(`
              INSERT INTO students (
                student_id, roll_number, password_hash, full_name, email, branch,
                division, semester, academic_year, college_name, status, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Inactive', ?)
            `).run(
              studentId,
              rollNumber,
              placeholderPasswordHash,
              student.fullName || rollNumber,
              student.collegeEmail || student.email || null,
              student.branchCode || student.branch || "",
              student.division || "",
              student.semester || "",
              student.academicYear || "",
              student.collegeName || "",
              now
            );
          }
        });
        const insertPending = database.prepare(`
          INSERT INTO pending_pairing_students (
            plan_id, student_id, roll_number, full_name, branch_code, reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        pendingStudents.forEach(function (student) {
          const studentId = student.studentId || student.rollNumber;
          insertPending.run(
            planId,
            studentId,
            student.rollNumber || studentId,
            student.fullName || student.rollNumber || studentId,
            student.branchCode || "",
            "NO_AVAILABLE_COUNTERPART_IN_ADMIN_PAIRING_GROUPS",
            now
          );
        });
        allocationStudents.forEach(function (student, index) {
          let remainingIndex = index;
          let selectedRoom = rooms[0];
          let rowNumber = 1;
          let columnNumber = 1;
          let seatPosition = "LEFT";
          for (let roomIndex = 0; roomIndex < rooms.length; roomIndex += 1) {
            const candidateRoom = rooms[roomIndex];
            const candidateCapacity = roomCapacities[roomIndex];
            if (remainingIndex < candidateCapacity) {
              selectedRoom = candidateRoom;
              const benchesPerRow = Math.max(1, Number(candidateRoom.benches_per_row) || candidateRoom.columns || 1);
              const rowIndex = Math.floor(remainingIndex / (benchesPerRow * studentsPerBench));
              const withinRow = remainingIndex % (benchesPerRow * studentsPerBench);
              const benchIndex = Math.floor(withinRow / studentsPerBench);
              const seatIndex = withinRow % studentsPerBench;
              rowNumber = rowIndex + 1;
              columnNumber = benchIndex + 1;
              seatPosition = studentsPerBench >= 2
                ? (seatIndex === 0 ? "LEFT" : "RIGHT")
                : "SINGLE";
              break;
            }
            remainingIndex -= candidateCapacity;
          }
          const seatNumber =
            (selectedRoom.hall_code || selectedRoom.room_id) + "-R" +
            String(rowNumber).padStart(2, "0") + "-T" +
            String(columnNumber).padStart(2, "0") + "-" + seatPosition;
          const ticketNumber = "T-" + examId + "-V" + version + "-" + String(index + 1).padStart(3, "0");
          const qrToken = randomBytes(32).toString("base64url");
          const qrTokenHash = hashQrToken(qrToken);
          const qrTokenCiphertext = encryptQrToken(qrToken, config.qrSecretKey);
          const qrExpiresAt = ticketExpiry(exam.exam_date, exam.end_time);
          database.prepare(`
            INSERT INTO seating_allocations (
              exam_id, student_id, room_id, seat_number, row_number, column_number,
              is_published, ticket_number, qr_token, qr_token_ciphertext,
              qr_expires_at, plan_id, generated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
          `).run(examId, student.studentId || student.rollNumber,
            selectedRoom.room_id, seatNumber, rowNumber, columnNumber,
            ticketNumber, qrTokenHash, qrTokenCiphertext, qrExpiresAt, planId, now);
        });
        database.exec("COMMIT");
      } catch (error) {
        try { database.exec("ROLLBACK"); } catch (_) {}
        sendJson(response, 503, { message: "Seating plan could not be saved." });
        return;
      }
      auditAdmin(getAdmin(request), "SEATING_PLAN_GENERATED", {
        examId: examId,
        roomIds: rooms.map(function (room) { return room.room_id; }),
        version: version,
        allocated: allocationStudents.length,
        pendingPairing: pendingStudents.length
      });
      sendJson(response, 201, {
        planId: planId,
        version: version,
        allocated: allocationStudents.length,
        pendingPairing: pendingStudents.length,
        capacity: capacity
      });
      return;
    }

    const allocationMatch = url.pathname.match(/^\/api\/admin\/seating\/allocations\/([1-9]\d*)$/);
    if (allocationMatch && request.method === "PATCH") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      const allocationId = Number(allocationMatch[1]);
      const allocation = database.prepare("SELECT * FROM seating_allocations WHERE id=?").get(allocationId);
      if (!allocation) {
        sendJson(response, 404, { message: "Seat allocation was not found." });
        return;
      }
      const body = await readJson(request);
      const roomId = typeof body.roomId === "string" ? body.roomId.trim() : allocation.room_id;
      const seatNumber = typeof body.seatNumber === "string" ? body.seatNumber.trim().toUpperCase() : allocation.seat_number;
      const rowNumber = body.rowNumber == null ? allocation.row_number : Number(body.rowNumber);
      const columnNumber = body.columnNumber == null ? allocation.column_number : Number(body.columnNumber);
      const room = database.prepare("SELECT * FROM rooms WHERE room_id=?").get(roomId);
      const exam = database.prepare(
        "SELECT seating_mode FROM examinations WHERE exam_id=?"
      ).get(allocation.exam_id);
      const benchesPerRow = room
        ? Math.max(1, Number(room.benches_per_row) || Number(room.columns) || 1)
        : 0;
      const seatMatch = seatNumber.match(/-R(\d{2,})-T(\d{2,})-(LEFT|RIGHT|SINGLE)$/);
      const seatPosition = seatMatch ? seatMatch[3] : "";
      const canonicalSeatNumber = room
        ? (room.hall_code || room.room_id).toUpperCase() + "-R" +
          String(rowNumber).padStart(2, "0") + "-T" +
          String(columnNumber).padStart(2, "0") + "-" + seatPosition
        : "";
      if (!room || !room.is_active || !exam ||
          !Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > Number(room.rows) ||
          !Number.isInteger(columnNumber) || columnNumber < 1 || columnNumber > benchesPerRow ||
          !seatMatch || Number(seatMatch[1]) !== rowNumber ||
          Number(seatMatch[2]) !== columnNumber ||
          (exam.seating_mode === "SINGLE" && seatPosition !== "SINGLE") ||
          (exam.seating_mode !== "SINGLE" && !["LEFT", "RIGHT"].includes(seatPosition)) ||
          (exam.seating_mode === "SINGLE" && Number(room.seats_per_bench || 2) < 1) ||
          (exam.seating_mode !== "SINGLE" && Number(room.seats_per_bench || 2) < 2)) {
        sendJson(response, 400, { message: "Manual allocation details are invalid." });
        return;
      }
      try {
        database.prepare(`
          UPDATE seating_allocations
          SET room_id=?, seat_number=?, row_number=?, column_number=?
          WHERE id=?
        `).run(roomId, canonicalSeatNumber, rowNumber, columnNumber, allocationId);
      } catch (error) {
        sendJson(response, 409, { message: "That student or seat is already allocated." });
        return;
      }
      auditAdmin(getAdmin(request), "SEATING_ALLOCATION_UPDATED", {
        allocationId: allocationId,
        examId: allocation.exam_id,
        roomId: roomId,
        seatNumber: canonicalSeatNumber
      });
      sendJson(response, 200, { id: allocationId, roomId: roomId, seatNumber: canonicalSeatNumber });
      return;
    }

    const publishMatch = url.pathname.match(/^\/api\/admin\/seating\/plans\/([1-9]\d*)\/publish$/);
    if (publishMatch && request.method === "POST") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      const planId = Number(publishMatch[1]);
      const plan = database.prepare("SELECT * FROM seating_plans WHERE id=?").get(planId);
      if (!plan) {
        sendJson(response, 404, { message: "Seating plan was not found." });
        return;
      }
      const allocationCount = database.prepare(
        "SELECT COUNT(*) AS count FROM seating_allocations WHERE plan_id=?"
      ).get(planId).count;
      if (allocationCount === 0) {
        sendJson(response, 409, {
          message: "A seating plan with no assigned students cannot be published."
        });
        return;
      }
      const now = new Date().toISOString();
      try {
        database.exec("BEGIN IMMEDIATE");
        database.prepare("UPDATE seating_plans SET status='SUPERSEDED' WHERE exam_id=? AND status='PUBLISHED'").run(plan.exam_id);
        database.prepare("UPDATE seating_plans SET status='PUBLISHED', published_at=? WHERE id=?").run(now, planId);
        database.prepare("UPDATE examinations SET seating_published=1 WHERE exam_id=?").run(plan.exam_id);
        database.prepare("UPDATE seating_allocations SET is_published=0 WHERE exam_id=?").run(plan.exam_id);
        database.prepare("UPDATE seating_allocations SET is_published=1 WHERE plan_id=?").run(planId);
        database.exec("COMMIT");
      } catch (error) {
        try { database.exec("ROLLBACK"); } catch (_) {}
        sendJson(response, 503, { message: "Seating plan could not be published." });
        return;
      }
      auditAdmin(getAdmin(request), "SEATING_PLAN_PUBLISHED", { planId: planId, examId: plan.exam_id });
      sendJson(response, 200, { id: planId, status: "PUBLISHED" });
      return;
    }
    sendJson(response, 404, { message: "Seating endpoint was not found." });
  }

  function attendanceRows(examId) {
    return database.prepare(`
      SELECT a.exam_id, a.student_id, a.room_id, a.seat_number, a.row_number,
        a.ticket_number, s.roll_number, s.full_name, s.branch, s.semester,
        r.building, r.floor, COALESCE(t.attendance_status, 'NOT_MARKED') AS attendance_status,
        t.marked_by, t.marked_at
      FROM seating_allocations AS a
      JOIN seating_plans AS p
        ON p.id=a.plan_id AND p.status='PUBLISHED'
      JOIN students AS s ON s.student_id=a.student_id
      JOIN rooms AS r ON r.room_id=a.room_id
      LEFT JOIN attendance AS t
        ON t.exam_id=a.exam_id AND t.student_id=a.student_id
      WHERE a.exam_id=? AND a.is_published=1
      ORDER BY r.room_id, a.row_number, a.column_number
    `).all(examId);
  }

  function attendanceCsvCell(value) {
    let text = String(value == null ? "" : value);
    if (/^[\s]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function handleQrAttendanceApi(request, response, url) {
    if (request.method === "GET" && url.pathname === "/api/admin/qr/exams") {
      const items = database.prepare(`
        SELECT DISTINCT e.exam_id AS id, e.name, e.exam_date AS date,
          e.start_time AS startTime, e.end_time AS endTime
        FROM examinations AS e
        JOIN seating_plans AS p
          ON p.exam_id=e.exam_id AND p.status='PUBLISHED'
        JOIN seating_allocations AS a
          ON a.plan_id=p.id AND a.is_published=1
        WHERE e.seating_published=1 AND LOWER(e.status) <> 'cancelled'
        ORDER BY e.exam_date DESC, e.start_time
      `).all();
      sendJson(response, 200, { items: items });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/admin/qr/verify") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      readJson(request).then(function (body) {
        const examId = typeof body.examId === "string" ? body.examId.trim() : "";
        const token = typeof body.token === "string" ? body.token.trim() : "";
        if (!/^[A-Za-z0-9._-]{1,128}$/.test(examId) ||
            !/^[A-Za-z0-9_-]{20,128}$/.test(token)) {
          sendJson(response, 400, { message: "Select an examination and scan a valid QR token." });
          return;
        }

        const scannedAt = new Date().toISOString();
        const logScan = function (status, record, detail) {
          database.prepare(`
            INSERT INTO qr_scan_logs (
              exam_id, student_id, room_id, seat_number, ticket_number,
              scan_status, detail, scanned_by, scanned_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            examId,
            record ? record.student_id : null,
            record ? record.room_id : null,
            record ? record.seat_number : null,
            record ? record.ticket_number : null,
            status,
            detail,
            getAdmin(request).email,
            scannedAt
          );
        };

        try {
          database.exec("BEGIN IMMEDIATE");
          const allocation = database.prepare(`
            SELECT a.id, a.exam_id, a.student_id, a.room_id, a.seat_number,
              a.ticket_number, a.qr_expires_at, a.is_published, p.status AS plan_status,
              e.name AS exam_name, e.exam_date, e.end_time,
              e.status AS exam_status, e.seating_published,
              s.full_name, s.roll_number, s.branch, s.semester,
              r.building, r.floor
            FROM seating_allocations AS a
            JOIN seating_plans AS p ON p.id=a.plan_id
            JOIN examinations AS e ON e.exam_id=a.exam_id
            JOIN students AS s ON s.student_id=a.student_id
            JOIN rooms AS r ON r.room_id=a.room_id
            WHERE a.qr_token=?
          `).get(hashQrToken(token));
          if (!allocation) {
            logScan("INVALID", null, "Unknown ticket token.");
            database.exec("COMMIT");
            sendJson(response, 404, {
              code: "INVALID_TICKET",
              verificationStatus: "INVALID",
              message: "This ticket is invalid."
            });
            return;
          }
          if (!allocation.is_published || allocation.plan_status !== "PUBLISHED" ||
              !allocation.seating_published ||
              String(allocation.exam_status).toLowerCase() === "cancelled") {
            logScan("REVOKED", allocation, "Ticket allocation is no longer published.");
            database.exec("COMMIT");
            sendJson(response, 410, {
              code: "TICKET_REVOKED",
              verificationStatus: "REVOKED",
              message: "This ticket has been revoked because the seating plan changed."
            });
            return;
          }
          if (allocation.exam_id !== examId) {
            logScan("WRONG_EXAM", allocation, "Ticket belongs to another examination.");
            database.exec("COMMIT");
            sendJson(response, 409, {
              code: "WRONG_EXAM",
              verificationStatus: "WRONG_EXAM",
              message: "This ticket belongs to a different examination."
            });
            return;
          }
          const expiry = allocation.qr_expires_at ||
            ticketExpiry(allocation.exam_date, allocation.end_time);
          if (!expiry || Date.parse(expiry) <= Date.now()) {
            logScan("EXPIRED", allocation, "Ticket validity period has expired.");
            database.exec("COMMIT");
            sendJson(response, 410, {
              code: "TICKET_EXPIRED",
              verificationStatus: "EXPIRED",
              message: "This ticket has expired."
            });
            return;
          }

          const existingAttendance = database.prepare(`
            SELECT attendance_status, marked_at
            FROM attendance WHERE exam_id=? AND student_id=?
          `).get(examId, allocation.student_id);
          if (existingAttendance) {
            logScan("ALREADY_CHECKED_IN", allocation, "Attendance was already recorded.");
            database.exec("COMMIT");
            sendJson(response, 200, {
              code: "ALREADY_CHECKED_IN",
              verificationStatus: "ALREADY_CHECKED_IN",
              attendanceStatus: existingAttendance.attendance_status,
              markedAt: existingAttendance.marked_at,
              student: {
                name: allocation.full_name,
                rollNumber: allocation.roll_number,
                department: allocation.branch
              },
              examination: { id: allocation.exam_id, name: allocation.exam_name },
              hall: {
                number: allocation.room_id,
                building: allocation.building,
                floor: allocation.floor,
                seatNumber: allocation.seat_number
              }
            });
            return;
          }

          database.prepare(`
            INSERT INTO attendance (
              exam_id, student_id, room_id, seat_number, attendance_status,
              marked_by, marked_at
            ) VALUES (?, ?, ?, ?, 'PRESENT', ?, ?)
          `).run(
            examId,
            allocation.student_id,
            allocation.room_id,
            allocation.seat_number,
            getAdmin(request).email,
            scannedAt
          );
          logScan("VALID", allocation, "Ticket verified and attendance recorded.");
          database.exec("COMMIT");
          auditAdmin(getAdmin(request), "QR_ATTENDANCE_RECORDED", {
            examId: examId,
            studentId: allocation.student_id
          });
          sendJson(response, 200, {
            code: "VALID_TICKET",
            verificationStatus: "VALID",
            attendanceStatus: "PRESENT",
            markedAt: scannedAt,
            student: {
              name: allocation.full_name,
              rollNumber: allocation.roll_number,
              department: allocation.branch
            },
            examination: { id: allocation.exam_id, name: allocation.exam_name },
            hall: {
              number: allocation.room_id,
              building: allocation.building,
              floor: allocation.floor,
              seatNumber: allocation.seat_number
            }
          });
        } catch (error) {
          try { database.exec("ROLLBACK"); } catch (_) {}
          console.error("QR verification or attendance write failed:", error.message);
          sendJson(response, 503, { message: "The ticket could not be verified right now." });
        }
      }).catch(function (error) {
        sendJson(response, error.status || 400, {
          message: error.message || "QR verification request is invalid."
        });
      });
      return;
    }

    if (url.pathname === "/api/admin/attendance" && request.method === "GET") {
      const examId = url.searchParams.get("examId") || "";
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(examId)) {
        sendJson(response, 400, { message: "Select a valid examination." });
        return;
      }
      const exam = database.prepare(
        "SELECT exam_id, name, exam_date FROM examinations WHERE exam_id=?"
      ).get(examId);
      if (!exam) {
        sendJson(response, 404, { message: "Examination was not found." });
        return;
      }
      const rows = attendanceRows(examId);
      sendJson(response, 200, {
        exam: { id: exam.exam_id, name: exam.name, date: exam.exam_date },
        total: rows.length,
        present: rows.filter(function (row) { return row.attendance_status === "PRESENT"; }).length,
        absent: rows.filter(function (row) { return row.attendance_status === "ABSENT"; }).length,
        notMarked: rows.filter(function (row) { return row.attendance_status === "NOT_MARKED"; }).length,
        items: rows.map(function (row) {
          return {
            studentId: row.student_id,
            fullName: row.full_name,
            rollNumber: row.roll_number,
            department: row.branch,
            semester: row.semester,
            hall: row.room_id,
            building: row.building,
            floor: row.floor,
            seatNumber: row.seat_number,
            rowNumber: row.row_number,
            attendanceStatus: row.attendance_status,
            markedBy: row.marked_by,
            markedAt: row.marked_at
          };
        })
      });
      return;
    }

    if (url.pathname === "/api/admin/attendance" && request.method === "POST") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      readJson(request).then(function (body) {
        const examId = typeof body.examId === "string" ? body.examId.trim() : "";
        const studentId = typeof body.studentId === "string" ? body.studentId.trim() : "";
        const status = typeof body.status === "string" ? body.status.toUpperCase() : "";
        if (!/^[A-Za-z0-9._-]{1,128}$/.test(examId) ||
            !/^[A-Za-z0-9._/-]{2,64}$/.test(studentId) ||
            !["PRESENT", "ABSENT"].includes(status)) {
          sendJson(response, 400, { message: "Examination, student, or attendance status is invalid." });
          return;
        }
        const admin = getAdmin(request);
        const markedAt = new Date().toISOString();
        try {
          database.exec("BEGIN IMMEDIATE");
          const allocation = database.prepare(`
            SELECT a.room_id, a.seat_number
            FROM seating_allocations AS a
            JOIN seating_plans AS p
              ON p.id=a.plan_id AND p.status='PUBLISHED'
            WHERE a.exam_id=? AND a.student_id=? AND a.is_published=1
          `).get(examId, studentId);
          if (!allocation) {
            database.exec("ROLLBACK");
            sendJson(response, 404, {
              message: "No published seat exists for this student and examination."
            });
            return;
          }
          database.prepare(`
            INSERT INTO attendance (
              exam_id, student_id, room_id, seat_number, attendance_status,
              marked_by, marked_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(exam_id, student_id) DO UPDATE SET
              room_id=excluded.room_id,
              seat_number=excluded.seat_number,
              attendance_status=excluded.attendance_status,
              marked_by=excluded.marked_by,
              marked_at=excluded.marked_at
          `).run(
            examId,
            studentId,
            allocation.room_id,
            allocation.seat_number,
            status,
            admin.email,
            markedAt
          );
          database.exec("COMMIT");
          auditAdmin(admin, "ATTENDANCE_MANUALLY_MARKED", {
            examId: examId,
            studentId: studentId,
            status: status
          });
          sendJson(response, 200, {
            examId: examId,
            studentId: studentId,
            status: status,
            markedAt: markedAt
          });
        } catch (error) {
          try { database.exec("ROLLBACK"); } catch (_) {}
          console.error("Manual attendance update failed:", error.message);
          sendJson(response, 503, { message: "Attendance could not be saved." });
        }
      }).catch(function (error) {
        sendJson(response, error.status || 400, {
          message: error.message || "Attendance request is invalid."
        });
      });
      return;
    }

    if (url.pathname === "/api/admin/attendance/export.csv" && request.method === "GET") {
      const examId = url.searchParams.get("examId") || "";
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(examId)) {
        sendJson(response, 400, { message: "Select a valid examination." });
        return;
      }
      const exam = database.prepare(
        "SELECT name FROM examinations WHERE exam_id=?"
      ).get(examId);
      if (!exam) {
        sendJson(response, 404, { message: "Examination was not found." });
        return;
      }
      const headers = [
        "Student ID", "Roll Number", "Full Name", "Department", "Semester",
        "Examination", "Hall", "Seat", "Attendance Status", "Marked By", "Marked At"
      ];
      const output = [headers.map(attendanceCsvCell).join(",")];
      for (const row of attendanceRows(examId)) {
        output.push([
          row.student_id, row.roll_number, row.full_name, row.branch, row.semester,
          exam.name, row.room_id, row.seat_number, row.attendance_status,
          row.marked_by, row.marked_at
        ].map(attendanceCsvCell).join(","));
      }
      const csv = "\ufeff" + output.join("\r\n");
      response.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="ehsa-attendance-' +
          encodeURIComponent(examId) + '.csv"',
        "Content-Length": Buffer.byteLength(csv),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(csv);
      return;
    }

    sendJson(response, 404, { message: "QR or attendance endpoint was not found." });
  }

  async function handleReportsApi(request, response, url) {
    if (request.method !== "GET" ||
        !["/api/admin/reports/summary", "/api/admin/reports/summary.pdf"].includes(url.pathname)) {
      sendJson(response, 404, { message: "Report endpoint was not found." });
      return;
    }
    if (url.pathname === "/api/admin/reports/summary.pdf") {
      try {
        const upstream = await fetchStudentApi(request, "/api/admin/students/stats");
        const studentStats = await upstream.json();
        if (!upstream.ok || typeof studentStats.total !== "number" ||
            typeof studentStats.branchCount !== "number") {
          throw new Error(studentStats.message || "Student statistics could not be verified.");
        }
        const summary = [
          ["Total students", studentStats.total],
          ["Total branches", studentStats.branchCount],
          ["Total examinations", database.prepare("SELECT COUNT(*) AS count FROM examinations").get().count],
          ["Total examination halls", database.prepare("SELECT COUNT(*) AS count FROM rooms").get().count],
          ["Allocated seats", database.prepare("SELECT COUNT(*) AS count FROM seating_allocations").get().count],
          ["Pending allocations", database.prepare(`
            SELECT COUNT(*) AS count
            FROM pending_pairing_students AS pending
            JOIN seating_plans AS plan ON plan.id=pending.plan_id
            WHERE plan.status <> 'SUPERSEDED'
              AND plan.version=(
                SELECT MAX(latest.version)
                FROM seating_plans AS latest
                WHERE latest.exam_id=plan.exam_id
              )
          `).get().count]
        ];
        const pdf = await createPdfBuffer(function (document) {
          document.fillColor("#244f83").font("Helvetica-Bold").fontSize(20).text("EHSA");
          document.fillColor("#17395f").font("Helvetica-Bold").fontSize(15)
            .text("Examination Management Summary", { continued: false });
          document.fillColor("#64748b").font("Helvetica").fontSize(9)
            .text("Generated " + new Date().toLocaleString());
          document.moveDown(2);
          summary.forEach(function (item) {
            document.fillColor("#52657d").font("Helvetica").fontSize(10).text(item[0], {
              continued: true,
              width: 360
            });
            document.fillColor("#17395f").font("Helvetica-Bold").fontSize(12)
              .text(String(item[1]), { align: "right" });
            document.moveDown(1);
          });
          document.moveDown(1);
          document.fillColor("#718096").font("Helvetica").fontSize(8)
            .text("Counts are read from the configured EHSA databases. Pending allocations count unmatched students in the latest seating plan for each examination.");
        });
        sendPdf(response, "EHSA-examination-summary.pdf", pdf);
      } catch (error) {
        console.error("Could not generate the examination summary PDF:", error.message);
        sendJson(response, 503, { message: "The examination summary PDF could not be generated." });
      }
      return;
    }
    let studentsCount = null;
    try {
      const upstream = await fetchStudentApi(request, "/api/admin/students/stats");
      if (upstream.ok) {
        const statsPayload = await upstream.json();
        if (statsPayload && typeof statsPayload.total === "number") {
          studentsCount = statsPayload.total;
        }
      }
    } catch (_) {
      studentsCount = null;
    }
    sendJson(response, 200, {
      students: studentsCount,
      examinations: database.prepare("SELECT COUNT(*) AS count FROM examinations").get().count,
      rooms: database.prepare("SELECT COUNT(*) AS count FROM rooms").get().count,
      allocations: database.prepare("SELECT COUNT(*) AS count FROM seating_allocations").get().count,
      invigilators: database.prepare("SELECT COUNT(*) AS count FROM invigilators").get().count,
      notices: database.prepare("SELECT COUNT(*) AS count FROM notices").get().count
    });
  }

  async function handleDashboardStats(request, response) {
    const admin = getAdmin(request);
    if (!admin) {
      sendJson(response, 401, { message: "Administrator sign-in is required." });
      return;
    }

    const stats = {
      totalStudents: null,
      totalBranches: null,
      pendingRegistrations: null,
      approvedStudents: null,
      totalExaminations: null,
      totalRooms: null,
      assignedSeats: null,
      pendingAllocations: null,
      availableSeats: null,
      activeInvigilators: null,
      upcomingExaminations: null
    };

    async function readFlaskStats(pathname) {
      const upstream = await fetchStudentApi(request, pathname);
      let payload = {};
      try {
        payload = await upstream.json();
      } catch (_) {
        throw new Error("The Flask API returned an invalid statistics response.");
      }
      if (!upstream.ok) {
        const error = new Error(
          typeof payload.message === "string"
            ? payload.message
            : "The Flask API could not provide dashboard statistics."
        );
        error.status = upstream.status;
        throw error;
      }
      return payload;
    }

    try {
      if (canAccessModule(admin, "students")) {
        const studentStats = await readFlaskStats("/api/admin/students/stats");
        stats.totalStudents = studentStats.total;
        stats.totalBranches = studentStats.branchCount;
      }
      if (canAccessModule(admin, "registrations")) {
        const registrationStats = await readFlaskStats("/api/admin/registrations/stats");
        stats.pendingRegistrations = registrationStats.pending;
        stats.approvedStudents = registrationStats.approved;
      }
      if (canAccessModule(admin, "exams")) {
        stats.totalExaminations = database.prepare(
          "SELECT COUNT(*) AS count FROM examinations"
        ).get().count;
      }
      if (canAccessModule(admin, "rooms")) {
        stats.totalRooms = database.prepare("SELECT COUNT(*) AS count FROM rooms").get().count;
      }
      if (canAccessModule(admin, "seating")) {
        stats.assignedSeats = database.prepare(
          "SELECT COUNT(*) AS count FROM seating_allocations"
        ).get().count;
        stats.pendingAllocations = database.prepare(`
          SELECT COUNT(*) AS count
          FROM pending_pairing_students AS pending
          JOIN seating_plans AS plan ON plan.id=pending.plan_id
          WHERE plan.status <> 'SUPERSEDED'
            AND plan.version=(
              SELECT MAX(latest.version)
              FROM seating_plans AS latest
              WHERE latest.exam_id=plan.exam_id
            )
        `).get().count;
        const totalCapacity = database.prepare(
          "SELECT COALESCE(SUM(capacity), 0) AS total FROM rooms"
        ).get().total;
        stats.availableSeats = Math.max(0, totalCapacity - stats.assignedSeats);
      }
      if (canAccessModule(admin, "invigilators")) {
        stats.activeInvigilators = database.prepare(
          "SELECT COUNT(*) AS count FROM invigilators WHERE is_active = 1"
        ).get().count;
      }
      if (canAccessModule(admin, "exams")) {
        const today = new Date().toISOString().slice(0, 10);
        stats.upcomingExaminations = database.prepare(`
          SELECT COUNT(*) AS count FROM examinations
          WHERE exam_date >= ? AND status NOT IN ('Completed', 'Cancelled')
        `).get(today).count;
      }
    } catch (error) {
      console.error("Could not load administrator dashboard statistics:", error.message);
      sendJson(response, error.status || 503, {
        message: "Dashboard statistics are unavailable. Start the Flask service and check its configured database."
      });
      return;
    }

    sendJson(response, 200, stats);
  }

  function applySecurityHeaders(response) {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    response.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
    response.setHeader("Content-Security-Policy", [
      "default-src 'self'",
      "script-src 'self' https://cdnjs.cloudflare.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
      "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com",
      "img-src 'self' data: https:",
      "connect-src 'self'",
      "media-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'"
    ].join("; "));
  }

  async function serveStatic(request, response, pathname) {
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch (_) {
      sendJson(response, 400, { message: "Invalid path." });
      return;
    }
    const relativePath = decodedPath === "/" ? "index.html" : "." + decodedPath;
    const filePath = path.resolve(FRONTEND_ROOT, relativePath);
    if (filePath !== FRONTEND_ROOT && !filePath.startsWith(FRONTEND_ROOT + path.sep)) {
      sendJson(response, 404, { message: "Not found." });
      return;
    }

    let content;
    try {
      content = await fs.promises.readFile(filePath);
    } catch (_) {
      const accept = String(request.headers.accept || "");
      if (accept.includes("text/html") || decodedPath.endsWith(".html") || decodedPath.endsWith("/")) {
        try {
          const notFoundPage = await fs.promises.readFile(path.join(FRONTEND_ROOT, "pages", "404.html"));
          response.writeHead(404, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": notFoundPage.length,
            "Cache-Control": "no-store"
          });
          response.end(request.method === "HEAD" ? undefined : notFoundPage);
          return;
        } catch (_fallbackError) {
          // fall through to JSON 404
        }
      }
      sendJson(response, 404, { message: "Not found." });
      return;
    }
    response.writeHead(200, {
      "Content-Type": mimeType(filePath),
      "Content-Length": content.length,
      "Cache-Control": "no-store"
    });
    response.end(request.method === "HEAD" ? undefined : content);
  }

  async function handle(request, response) {
    applySecurityHeaders(response);
    const host = request.headers.host || "localhost";
    let url;
    try {
      url = new URL(request.url, "http://" + host);
    } catch (_) {
      sendJson(response, 400, { message: "Invalid request URL." });
      return;
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      try {
        database.prepare("SELECT 1 AS ready").get();
        sendJson(response, 200, {
          status: "ok",
          checks: { database: "ok" }
        });
      } catch (error) {
        console.error("EHSA health check failed:", error.message);
        sendJson(response, 503, {
          status: "unavailable",
          checks: { database: "unavailable" }
        });
      }
      return;
    }

    if (url.pathname === "/api/admin/auth/login" && request.method === "POST") {
      try {
        await handleLogin(request, response, url);
      } catch (error) {
        if (error.status) {
          sendJson(response, error.status, { message: error.message });
          return;
        }
        console.error("Admin sign-in request failed:", error.message);
        sendJson(response, 500, { message: "EHSA could not complete sign-in. Please try again later." });
      }
      return;
    }

    if (url.pathname === "/api/admin/auth/signup" && request.method === "POST") {
      try {
        await handleSignup(request, response);
      } catch (error) {
        if (error.status) {
          sendJson(response, error.status, { message: error.message });
          return;
        }
        console.error("Admin signup request failed:", error.message);
        sendJson(response, 503, { message: "EHSA could not save this signup. Please try again later." });
      }
      return;
    }

    if (url.pathname === "/api/admin/auth/session" && request.method === "GET") {
      const admin = getAdmin(request);
      if (!admin) {
        sendJson(response, 401, { message: "Administrator sign-in is required." });
        return;
      }
      sendJson(response, 200, {
        id: admin.id,
        email: admin.email,
        fullName: admin.full_name || "",
        collegeName: admin.college_name || "",
        role: admin.role,
        permissions: parseAdminPermissions(admin.permissions)
      });
      return;
    }

    if (url.pathname === "/api/admin/auth/logout" && request.method === "POST") {
      await handleLogout(request, response);
      return;
    }

    if (url.pathname === "/api/admin/auth/forgot-password" && request.method === "POST") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      sendJson(response, 503, {
        code: "PASSWORD_RESET_NOT_CONFIGURED",
        message: "Admin email recovery is not configured. Contact the Main Admin or use the secure administrator password reset procedure."
      });
      return;
    }

    if (url.pathname === "/api/admin/auth/reset-password" && request.method === "POST") {
      if (!requestHasSameOrigin(request)) {
        sendJson(response, 403, { message: "Request origin was not accepted." });
        return;
      }
      const body = await readJson(request);
      const token = typeof body.token === "string" ? body.token.trim() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (!/^[A-Za-z0-9_-]{40,64}$/.test(token) || password.length < 1 || password.length > 1024) {
        sendJson(response, 400, { message: "The reset token or password is invalid." });
        return;
      }
      const reset = database.prepare(`
        SELECT * FROM admin_password_reset_tokens
        WHERE token_hash=? AND used_at IS NULL AND expires_at>?
      `).get(hashToken(token), Date.now());
      if (!reset) {
        sendJson(response, 400, { message: "The reset token is invalid or expired." });
        return;
      }
      const passwordHash = await hashPassword(password);
      const now = new Date().toISOString();
      database.exec("BEGIN IMMEDIATE");
      database.prepare("UPDATE admins SET password_hash=? WHERE id=?").run(passwordHash, reset.admin_id);
      database.prepare("UPDATE admin_password_reset_tokens SET used_at=? WHERE id=?").run(now, reset.id);
      database.prepare("DELETE FROM admin_sessions WHERE admin_id=?").run(reset.admin_id);
      insertAudit.run(reset.admin_id, reset.admin_id, "PASSWORD_RESET_COMPLETED", "{}", now);
      database.exec("COMMIT");
      sendJson(response, 200, { message: "Password updated. Please sign in again." });
      return;
    }

    if (url.pathname === "/api/admin/co-admins" && request.method === "GET") {
      handleCoAdminList(request, response);
      return;
    }

    const coAdminDecisionMatch = url.pathname.match(/^\/api\/admin\/co-admins\/([1-9][0-9]*)$/);
    if (coAdminDecisionMatch && request.method === "PATCH") {
      try {
        await handleCoAdminDecision(request, response, coAdminDecisionMatch[1]);
      } catch (error) {
        if (error.status) {
          sendJson(response, error.status, { message: error.message });
          return;
        }
        console.error("Co-Admin decision failed:", error.message);
        sendJson(response, 503, { message: "The Co-Admin decision could not be saved." });
      }
      return;
    }

    if (coAdminDecisionMatch && request.method === "DELETE") {
      try {
        await handleCoAdminRemoval(request, response, coAdminDecisionMatch[1]);
      } catch (error) {
        if (error.status) {
          sendJson(response, error.status, { message: error.message });
          return;
        }
        console.error("Co-Admin removal failed:", error.message);
        sendJson(response, 503, { message: "The Co-Admin account could not be removed." });
      }
      return;
    }

    if (url.pathname === "/api/student/seat-lookup" ||
        url.pathname === "/api/student/seat-lookup.pdf") {
      if (request.method !== "POST") {
        sendJson(response, 405, { message: "Method not allowed." }, { Allow: "POST" });
        return;
      }
      await handleStudentSeatLookup(request, response, {
        pdf: url.pathname.endsWith(".pdf")
      });
      return;
    }

    if (url.pathname.startsWith("/api/student/")) {
      try {
        await proxyStudentApi(request, response);
      } catch (error) {
        const status = error.status || 503;
        const message = status === 413
          ? error.message
          : "Student authentication service is unavailable. Start the Flask service with `npm run student-api`.";
        sendJson(response, status, { message: message });
      }
      return;
    }

    if (url.pathname === "/api/admin/dashboard/stats" && request.method === "GET") {
      await handleDashboardStats(request, response);
      return;
    }

    if (url.pathname === "/api/admin/exams" || url.pathname.startsWith("/api/admin/exams/")) {
      const admin = getAdmin(request);
      if (!admin) { sendJson(response, 401, { message: "Administrator sign-in is required." }); return; }
      if (!canAccessModule(admin, "exams")) { sendJson(response, 403, { message: "This administrator cannot use examinations." }); return; }
      await handleExamApi(request, response, url);
      return;
    }
    if (url.pathname === "/api/admin/rooms" || url.pathname.startsWith("/api/admin/rooms/")) {
      const admin = getAdmin(request);
      if (!admin) { sendJson(response, 401, { message: "Administrator sign-in is required." }); return; }
      if (!canAccessModule(admin, "rooms")) { sendJson(response, 403, { message: "This administrator cannot use rooms." }); return; }
      await handleRoomApi(request, response, url);
      return;
    }
    if (url.pathname === "/api/admin/invigilators" || url.pathname.startsWith("/api/admin/invigilators/")) {
      const admin = getAdmin(request);
      if (!admin) { sendJson(response, 401, { message: "Administrator sign-in is required." }); return; }
      if (!canAccessModule(admin, "invigilators")) { sendJson(response, 403, { message: "This administrator cannot use invigilators." }); return; }
      await handleInvigilatorApi(request, response, url);
      return;
    }
    if (url.pathname.startsWith("/api/admin/seating")) {
      const admin = getAdmin(request);
      if (!admin) { sendJson(response, 401, { message: "Administrator sign-in is required." }); return; }
      if (!canAccessModule(admin, "seating")) { sendJson(response, 403, { message: "This administrator cannot use seating." }); return; }
      await handleSeatingApi(request, response, url);
      return;
    }
    if (url.pathname.startsWith("/api/admin/qr/") ||
        url.pathname === "/api/admin/attendance" ||
        url.pathname.startsWith("/api/admin/attendance/")) {
      const admin = getAdmin(request);
      if (!admin) { sendJson(response, 401, { message: "Administrator sign-in is required." }); return; }
      if (!canAccessModule(admin, "seating")) { sendJson(response, 403, { message: "This administrator cannot use QR verification or attendance." }); return; }
      handleQrAttendanceApi(request, response, url);
      return;
    }
    if (url.pathname === "/api/admin/notices" || url.pathname.startsWith("/api/admin/notices/")) {
      const admin = getAdmin(request);
      if (!admin) { sendJson(response, 401, { message: "Administrator sign-in is required." }); return; }
      if (!canAccessModule(admin, "reports")) { sendJson(response, 403, { message: "This administrator cannot use notices." }); return; }
      await handleNoticeApi(request, response, url);
      return;
    }
    if (url.pathname === "/api/admin/activity") {
      const admin = getAdmin(request);
      if (!admin) { sendJson(response, 401, { message: "Administrator sign-in is required." }); return; }
      if (!canAccessModule(admin, "reports")) { sendJson(response, 403, { message: "This administrator cannot use activity logs." }); return; }
      handleActivityApi(request, response, url);
      return;
    }
    if (url.pathname === "/api/admin/reports/summary" ||
        url.pathname === "/api/admin/reports/summary.pdf") {
      const admin = getAdmin(request);
      if (!admin) { sendJson(response, 401, { message: "Administrator sign-in is required." }); return; }
      if (!canAccessModule(admin, "reports")) { sendJson(response, 403, { message: "This administrator cannot use reports." }); return; }
      await handleReportsApi(request, response, url);
      return;
    }

    if (url.pathname.startsWith("/api/admin/") && !url.pathname.startsWith("/api/admin/auth/")) {
      const admin = getAdmin(request);
      if (!admin) {
        sendJson(response, 401, { message: "Administrator sign-in is required." });
        return;
      }
      const moduleName = moduleForAdminApi(url.pathname);
      if (moduleName && !canAccessModule(admin, moduleName)) {
        sendJson(response, 403, { message: "Your administrator account is not permitted to use this module." });
        return;
      }
      try {
        await proxyStudentApi(request, response);
      } catch (error) {
        const status = error.status || 503;
        const message = status === 413
          ? error.message
          : "EHSA Flask API is unavailable. Start it with `npm.cmd run student-api`.";
        sendJson(response, status, { message: message });
      }
      return;
    }

    if (url.pathname.startsWith("/api/webhooks/")) {
      try {
        await proxyStudentApi(request, response);
      } catch (error) {
        const status = error.status || 503;
        const message = status === 413
          ? error.message
          : "EHSA webhook service is unavailable. Start it with `npm.cmd run student-api`.";
        sendJson(response, status, { message: message });
      }
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      sendJson(response, 404, { message: "API endpoint not found." });
      return;
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(response, 405, { message: "Method not allowed." });
      return;
    }

    const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
    const studentPageMatch = requestedPath.match(/^\/pages\/(student-dashboard|hall-ticket)\.html$/);
    if (studentPageMatch) {
      try {
        const sessionResponse = await fetchStudentApi(request, "/api/student/auth/session");
        await sessionResponse.arrayBuffer();
        if (sessionResponse.status === 401) {
          const returnTo = requestedPath + url.search;
          sendRedirect(response, "/pages/student-login.html?returnTo=" + encodeURIComponent(returnTo), 302);
          return;
        }
        if (!sessionResponse.ok) {
          sendJson(response, 503, { message: "Student authentication service is unavailable." });
          return;
        }
      } catch (_) {
        sendJson(response, 503, { message: "Student authentication service is unavailable. Start the Flask service with `npm run student-api`." });
        return;
      }
    }

    const adminMatch = requestedPath.match(/^\/pages\/(admin-dashboard|admin-students|admin-exams|admin-halls|admin-allocation|admin-invigilators|admin-activity-log|admin-notices|admin-print-center|admin-guidelines|qr-verification|attendance|co-admins|students|registrations|exams|rooms|seating|invigilators|reports)\.html$/);
    if (adminMatch) {
      const admin = getAdmin(request);
      if (!admin) {
        sendRedirect(response, "/pages/admin-login.html?next=" + encodeURIComponent(requestedPath), 302);
        return;
      }
      if (adminMatch[1] === "co-admins" && admin.role !== "MAIN_ADMIN") {
        sendJson(response, 403, { message: "Only the Main Admin can manage Co-Admin accounts." });
        return;
      }
      const moduleName = ADMIN_PAGE_MODULES[adminMatch[1]];
      if (moduleName && !canAccessModule(admin, moduleName)) {
        sendJson(response, 403, { message: "Your administrator account is not permitted to use this module." });
        return;
      }
    } else if (requestedPath === "/pages/admin-login.html" && getAdmin(request)) {
      sendRedirect(response, "/pages/admin-dashboard.html", 302);
      return;
    }

    await serveStatic(request, response, requestedPath);
  }

  const server = http.createServer(function (request, response) {
    if (typeof config.studentApiUrl === "string") {
      request.ehsaStudentApiUrl = config.studentApiUrl;
    }
    handle(request, response).catch(function (error) {
      console.error("EHSA request failed:", error.message);
      if (!response.headersSent) sendJson(response, 500, { message: "EHSA could not complete the request." });
      else response.destroy();
    });
  });

  server.authReady = dummyHashPromise;
  server.on("close", function () { database.close(); });
  return server;
}

if (require.main === module) {
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 3000);
  const version = process.versions.node.split(".").map(Number);
  if (version[0] < 22 || (version[0] === 22 && version[1] < 13)) {
    console.error("EHSA requires Node.js >=22.13.0; found " + process.versions.node + ".");
    process.exitCode = 1;
  } else if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error("Could not start EHSA: PORT must be a valid TCP port.");
    process.exitCode = 1;
  } else {
    let server;
    try {
      server = createAuthServer({ autoCreateFirstExam: true });
      server.once("error", function (error) {
        if (error.code === "EADDRINUSE") {
          console.error("Could not start EHSA: port " + port + " is already in use.");
        } else {
          console.error("Could not start EHSA: " + error.message);
        }
        process.exitCode = 1;
      });
      server.authReady.then(function () {
        try {
          server.listen(port, host, function () {
            const address = server.address();
            console.log("EHSA is running at http://127.0.0.1:" + address.port);
            console.log("Create an administrator with: npm.cmd run admin:create");
          });
        } catch (error) {
          console.error("Could not start EHSA:", error.message);
          process.exitCode = 1;
        }
      }).catch(function (error) {
        console.error("Could not initialize EHSA:", error.message);
        process.exitCode = 1;
      });
    } catch (error) {
      console.error("Could not initialize EHSA:", error.message);
      process.exitCode = 1;
    }
  }
}

module.exports = { createAuthServer, safeAdminDestination };
