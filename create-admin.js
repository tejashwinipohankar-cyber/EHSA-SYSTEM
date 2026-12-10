"use strict";

const readline = require("node:readline/promises");
const path = require("node:path");
const { openDatabase } = require("./database");
const { hashPassword } = require("./auth-crypto");

function validateProvisioningPassword(password) {
  if (typeof password !== "string" || password.length < 8 || password.length > 1024) {
    throw new Error("The password must contain 8 to 1024 characters.");
  }
}

function readHidden(prompt) {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    return Promise.reject(new Error("Run this command in an interactive terminal so the password can be entered privately."));
  }

  return new Promise(function (resolve, reject) {
    let value = "";
    let settled = false;
    const finish = function (error) {
      if (settled) return;
      settled = true;
      input.removeListener("data", onData);
      input.setRawMode(false);
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = function (chunk) {
      for (const character of chunk) {
        if (character === "\u0003") {
          finish(new Error("Administrator setup cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          finish();
          return;
        }
        if (character === "\u007f" || character === "\b") {
          const characters = Array.from(value);
          if (characters.length > 0) {
            characters.pop();
            value = characters.join("");
            process.stdout.write("\b \b");
          }
        } else if (character >= " ") {
          value += character;
          process.stdout.write("*");
        }
      }
    };

    process.stdout.write(prompt);
    input.setEncoding("utf8");
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

async function ask(prompt, label) {
  const answer = await prompt.question(label);
  if (typeof answer !== "string") {
    throw new Error("Administrator setup was cancelled before all fields were entered.");
  }
  return answer.trim();
}

async function main() {
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  const isCoAdminRequest = process.argv.includes("--add");
  let fullName;
  let collegeName;
  let staffId = "";
  let designation = "";
  let mobileNumber;
  let email;
  try {
    fullName = await ask(prompt, "Full Name: ");
    if (isCoAdminRequest) {
      staffId = await ask(prompt, "Staff ID / Employee ID: ");
      designation = await ask(prompt, "Designation (Faculty, HOD, Exam Coordinator, Clerk, Other): ");
    } else {
      collegeName = await ask(prompt, "College Name: ");
    }
    email = (await ask(prompt, "Email: ")).toLowerCase();
    mobileNumber = (await ask(prompt, "Mobile Number: ")).replace(/[\s()-]/g, "");
  } finally {
    prompt.close();
  }

  if (fullName.length < 2 || fullName.length > 150 ||
      /[\u0000-\u001f\u007f]/.test(fullName) ||
      (!isCoAdminRequest && (collegeName.length < 2 || collegeName.length > 191)) ||
      (isCoAdminRequest && (
        staffId.length < 1 || staffId.length > 64 ||
        /[\u0000-\u001f\u007f]/.test(staffId) ||
        !["Faculty", "HOD", "Exam Coordinator", "Clerk", "Other"].includes(designation)
      )) ||
      email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^\+?[0-9]{10,15}$/.test(mobileNumber)) {
    throw new Error("Enter valid name, staff details, official email, and mobile number.");
  }

  const databasePath = process.env.EHSA_DB_PATH || path.join(__dirname, "data", "ehsa.sqlite");
  const database = openDatabase(databasePath);
  try {
    const mainAdmin = database.prepare(`
      SELECT id, college_name, status, disabled_at FROM admins
      WHERE role = 'MAIN_ADMIN'
      ORDER BY id LIMIT 1
    `).get();
    if (!isCoAdminRequest && mainAdmin) {
      throw new Error("A Main Admin already exists. Main Admin initialization is one-time.");
    }
    if (isCoAdminRequest &&
        (!mainAdmin || mainAdmin.status !== "ACTIVE" || mainAdmin.disabled_at)) {
      throw new Error("Initialize the Main Admin before adding a Co-Admin.");
    }
    if (database.prepare("SELECT id FROM admins WHERE email = ?").get(email)) {
      throw new Error("An administrator account with that email already exists.");
    }
    if (isCoAdminRequest && database.prepare(
      "SELECT id FROM admins WHERE staff_id = ? COLLATE NOCASE"
    ).get(staffId)) {
      throw new Error("An administrator account with that Staff ID already exists.");
    }

    const password = await readHidden("New Password: ");
    const confirmation = await readHidden("Confirm Password: ");
    validateProvisioningPassword(password);
    if (password !== confirmation) throw new Error("The passwords did not match.");

    const passwordHash = await hashPassword(password);
    const createdAt = new Date().toISOString();
    const role = isCoAdminRequest ? "CO_ADMIN" : "MAIN_ADMIN";
    const status = isCoAdminRequest ? "PENDING" : "ACTIVE";
    let transactionStarted = false;
    try {
      database.exec("BEGIN IMMEDIATE");
      transactionStarted = true;
      const currentMainAdmin = database.prepare(`
        SELECT id, college_name, status, disabled_at
        FROM admins WHERE role = 'MAIN_ADMIN'
        ORDER BY id LIMIT 1
      `).get();
      if (!isCoAdminRequest && currentMainAdmin) {
        throw new Error("A Main Admin already exists. Main Admin initialization is one-time.");
      }
      if (isCoAdminRequest &&
          (!currentMainAdmin || currentMainAdmin.status !== "ACTIVE" || currentMainAdmin.disabled_at)) {
        throw new Error("Initialize the Main Admin before adding a Co-Admin.");
      }
      const result = database.prepare(`
        INSERT INTO admins (
          email, password_hash, created_at, full_name, staff_id, designation,
          college_name, mobile_number, status, role, permissions
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]')
      `).run(
        email,
        passwordHash,
        createdAt,
        fullName,
        isCoAdminRequest ? staffId : null,
        isCoAdminRequest ? designation : null,
        isCoAdminRequest ? mainAdmin.college_name : collegeName,
        mobileNumber,
        status,
        role
      );
      database.prepare(`
        INSERT INTO admin_audit_log (actor_admin_id, target_admin_id, action, details, created_at)
        VALUES (NULL, ?, ?, ?, ?)
      `).run(
        result.lastInsertRowid,
        isCoAdminRequest ? "CO_ADMIN_SIGNUP_SUBMITTED" : "MAIN_ADMIN_INITIALIZED",
        JSON.stringify({ status: status }),
        createdAt
      );
      database.exec("COMMIT");
      transactionStarted = false;
    } catch (error) {
      if (transactionStarted) database.exec("ROLLBACK");
      throw error;
    }
    console.log(isCoAdminRequest
      ? "Co-Admin request saved as PENDING; a Main Admin must approve it before sign-in."
      : "Main Admin initialized. Passwords are stored as salted scrypt hashes.");
  } finally {
    database.close();
  }
}

if (require.main === module) {
  main().catch(function (error) {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { validateProvisioningPassword: validateProvisioningPassword };
