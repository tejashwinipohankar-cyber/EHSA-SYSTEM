"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const readline = require("node:readline/promises");
const { DatabaseSync } = require("node:sqlite");
const { hashPassword } = require("./auth-crypto");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 1024;

function getDatabasePath() {
  return path.resolve(
    process.env.EHSA_DB_PATH || path.join(__dirname, "data", "ehsa.sqlite")
  );
}

function createBackupPath(databasePath) {
  const timestamp = new Date().toISOString().replace(/[-:.]/g, "");
  const suffix = randomBytes(4).toString("hex");
  return databasePath + ".password-reset-" + timestamp + "-" + suffix + ".bak";
}

function readHidden(prompt) {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    return Promise.reject(new Error(
      "Run this command in an interactive PowerShell terminal to enter the password privately."
    ));
  }

  return new Promise(function (resolve, reject) {
    let value = "";
    let settled = false;
    const finish = function (error) {
      if (settled) return;
      settled = true;
      input.removeListener("data", onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = function (chunk) {
      for (const character of chunk) {
        if (character === "\u0003") {
          finish(new Error("Password reset cancelled."));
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

async function askVisible(question) {
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await prompt.question(question);
  } finally {
    prompt.close();
  }
}

function readAdmin(database, email) {
  const adminColumns = database.prepare("PRAGMA table_info(admins)").all();
  const availableColumns = new Set(adminColumns.map(function (column) {
    return column.name;
  }));
  if (!availableColumns.has("id") || !availableColumns.has("email") ||
      !availableColumns.has("password_hash")) {
    throw new Error("The Admin database is missing its expected account table or columns.");
  }

  const matches = database.prepare(
    "SELECT id, email FROM admins WHERE email = ? COLLATE NOCASE"
  ).all(email);
  if (matches.length === 0) {
    throw new Error("No Admin account was found for that email address.");
  }
  if (matches.length !== 1) {
    throw new Error("More than one Admin account matches that email; no changes were made.");
  }
  return matches[0];
}

async function resetAdminPassword(databasePath, email, password) {
  if (typeof email !== "string" || !EMAIL_PATTERN.test(email.trim()) ||
      email.length > 254) {
    throw new Error("Enter a valid Admin email address.");
  }
  if (typeof password !== "string" ||
      password.length < MIN_PASSWORD_LENGTH ||
      password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(
      "The new password must contain between " + MIN_PASSWORD_LENGTH +
      " and " + MAX_PASSWORD_LENGTH + " characters."
    );
  }

  const resolvedDatabasePath = path.resolve(databasePath);
  if (!fs.existsSync(resolvedDatabasePath) ||
      !fs.statSync(resolvedDatabasePath).isFile()) {
    throw new Error("Admin database not found: " + resolvedDatabasePath);
  }

  const database = new DatabaseSync(resolvedDatabasePath);
  let transactionStarted = false;
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    const normalizedEmail = email.trim().toLowerCase();
    const admin = readAdmin(database, normalizedEmail);
    const passwordHash = await hashPassword(password);
    const backupPath = createBackupPath(resolvedDatabasePath);
    const quotedBackupPath = backupPath.replace(/'/g, "''");
    database.exec("VACUUM INTO '" + quotedBackupPath + "'");

    database.exec("BEGIN IMMEDIATE");
    transactionStarted = true;
    const currentAdmin = readAdmin(database, normalizedEmail);
    if (currentAdmin.id !== admin.id) {
      throw new Error("The matching Admin account changed; no password was updated.");
    }

    const update = database.prepare(
      "UPDATE admins SET password_hash = ? WHERE id = ? AND email = ? COLLATE NOCASE"
    ).run(passwordHash, admin.id, normalizedEmail);
    if (update.changes !== 1) {
      throw new Error("The Admin password was not updated; no other records were changed.");
    }

    database.exec("COMMIT");
    transactionStarted = false;
    return { email: admin.email, backupPath: backupPath };
  } catch (error) {
    if (transactionStarted) database.exec("ROLLBACK");
    throw error;
  } finally {
    database.close();
  }
}

async function main() {
  const email = (await askVisible("Existing Admin email: ")).trim();

  if (!EMAIL_PATTERN.test(email) || email.length > 254) {
    throw new Error("Enter a valid Admin email address.");
  }
  const confirmation = await askVisible("Type the Admin email again to confirm: ");
  if (confirmation.trim().toLowerCase() !== email.toLowerCase()) {
    throw new Error("Email confirmation did not match; no changes were made.");
  }

  let password = "";
  let repeatedPassword = "";
  try {
    password = await readHidden("New password (8-1024 characters): ");
    repeatedPassword = await readHidden("Confirm new password: ");
    if (password !== repeatedPassword) {
      throw new Error("Passwords did not match; no changes were made.");
    }
    const result = await resetAdminPassword(getDatabasePath(), email, password);
    console.log("Admin password reset successfully for " + result.email + ".");
    console.log("Database backup saved to: " + result.backupPath);
    console.log("Only the selected Admin password hash was changed.");
  } finally {
    password = "";
    repeatedPassword = "";
  }
}

if (require.main === module) {
  main().catch(function (error) {
    console.error("Admin password reset failed: " + error.message);
    process.exitCode = 1;
  });
}

module.exports = { getDatabasePath, resetAdminPassword };
