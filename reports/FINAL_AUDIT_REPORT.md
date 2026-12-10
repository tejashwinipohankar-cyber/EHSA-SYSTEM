# EHSA Final Audit Report

**Audit date:** 2026-12-08  
**Overall result:** **NOT READY for production examination operations**  
**Scope:** Local EHSA project, read-only database inspection, existing automated
tests, dependency health, and local HTTP health checks. No external targets,
real SMS deliveries, or production services were tested.

## Executive summary

The existing project is a working local application with passing Node and
Python test suites. Four source-level findings from the security review have
been fixed: the three account-creation paths now require passwords of at least
8 characters, and the alternate Flask launcher keeps debug disabled. The
application is still not production-ready: no production environment or cloud
deployment is configured, and the current exam has no assigned halls or
seating plan. All 240 demo student accounts are pending registration approval
and have no passwords, so they cannot log in or be allocated.

This audit created only the five requested Markdown reports. It did not change
application code, configuration, or database records.

## Project inspected

- **Architecture:** Static HTML/CSS/JavaScript frontend; Node.js Admin,
  examination, hall, seating, QR and attendance service; separate Flask student
  registration and management service.
- **Inventory:** 98 frontend files, 61 backend files, 7 database files, 6 docs
  files and 7 scripts files (excluding dependencies, runtime data, uploads and
  caches).
- **Runtime:** Node.js v26.8.1 and Python 3.14.8. The package requires Node
  >=22.13 and the documentation requires Python >=3.10.
- **Databases:** `backend/data/ehsa.sqlite` is the Node/Admin/exam store;
  `backend/data/ehsa-domain.sqlite` is the Flask registration store. The
  project does not use Supabase.
- **Deployment:** No root `.env`, Azure deployment files, or MySQL client were
  present. The `.azure` directory contains no files. The local setup requires
  two separately started services.
- **Repository:** The workspace is not a Git repository; no Git history,
  baseline diff or commit could be verified.

## Database and live-data findings

Both SQLite databases passed `PRAGMA integrity_check` with `ok`, and both had
zero foreign-key-check errors. These checks were read-only.

| Database | Relevant verified state |
|---|---|
| Node/Admin/exam | 2 Admin rows, 1 exam, 1 room, 0 room assignments, 0 seating plans, 0 allocations, 0 attendance rows |
| Flask registration | 240 students, 240 users, 8 branches, 3 import batches; 0 duplicate roll-number groups and 0 duplicate email groups |
| Demo accounts | 30 records in each of AIML, CE, CSE, DS, EE, ENTC, IT and ME; all account-active but registration-pending; 240 passwordless users |

The stored exam is **Sessional exam 1**, subject DS, code `24DS3100`, 10
marks, dated 2026-12-08, status Published, CSE semester 3. No hall is assigned
to it and no seating plan or allocations exist. The only configured room is
FF 01 (capacity 60; first floor), also unassigned. Confirm the date and subject
code against the institution's intended schedule before operational use.

## Feature and readiness assessment

- Existing automated coverage exercises Admin login/session protection,
  password reset, exam and hall operations, seating generation, QR check-in,
  attendance export, student lookup, registration approval, student CRUD and
  import/export. See [TEST_RESULTS.md](./TEST_RESULTS.md).
- Admin and student services both returned HTTP 200 on their local health
  endpoints. The homepage returned HTTP 200.
- QR, hall-ticket, seating, import and account workflows have automated test
  coverage, but those tests use isolated or temporary databases. This does
  **not** prove the current live database is ready for an exam.
- No empty files were found in `frontend/pages` during this inspection. The
  earlier `docs/FINAL_AUDIT_REPORT.md` is stale: it reports older test totals
  and empty pages. Use this `reports/` set for the current audit.
- Complete production browser/device, real MySQL, provider delivery,
  concurrency/load, recovery and end-to-end operational checks remain
  unverified.

## Security and release gates

Four medium-confidence findings are documented as resolved in
[SECURITY_AUDIT.md](./SECURITY_AUDIT.md): a minimum password length of 8 is
enforced in all three account-creation paths, and the alternate Flask
entrypoint runs with debug disabled. `npm audit --omit=dev` found zero Node
production dependency vulnerabilities. Python dependency vulnerability
scanning was not run because `pip-audit`, Bandit and Ruff were unavailable.

Before production, configure secrets and HTTPS, verify the database boundaries
and backup/restore process in staging, and complete pending registration
approval and real exam/hall/seating setup. The current exam has no assigned
hall or allocations; all 240 demo students remain pending and passwordless.

## Files and data changed

- Added only the five audit reports under `reports/`.
- No source, configuration, database schema, or database records were changed
  by this audit.
- No test data was inserted into either live SQLite database.
- Existing pre-startup backups from the earlier finalization pass remain:
  `backend/data/ehsa.sqlite.before-final-start-20261208-204155.bak` and
  `backend/data/ehsa-domain.sqlite.before-final-start-20261208-204155.bak`.
  They were previously integrity-checked; this audit did not create or alter
  backups because it made no database changes.

See [TEST_RESULTS.md](./TEST_RESULTS.md), [BUDGET_REPORT.md](./BUDGET_REPORT.md)
and [PENDING_WORK.md](./PENDING_WORK.md) for detailed evidence and follow-up
items.
