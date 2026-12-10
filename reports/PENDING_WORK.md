# EHSA Pending Work

**Status date:** 2026-12-08  
This is a release-readiness checklist based on the inspected project and test
evidence. The four source-level password/debug findings in
[SECURITY_AUDIT.md](./SECURITY_AUDIT.md) are fixed; the remaining items are
operational or deployment work.

## Production blockers

- [x] **Enforce a minimum password length of 8 characters** in student
  registration, Co-Admin signup and CLI provisioning; existing maximum
  lengths and password hashing are preserved.
- [x] **Keep debug disabled in the alternate Flask launcher.** `backend/run.py`
  starts Flask with `debug=False`.
- [ ] **Confirm the institution's actual exam schedule and subject code.**
  The live database contains a Published DS exam (`24DS3100`) dated
  2026-12-08; verify this against the intended exam before relying on it.
- [ ] **Configure real halls and assign them to the exam.** The current single
  hall, FF 01 (capacity 60), is not assigned.
- [ ] **Review and approve eligible students through the existing workflow.**
  All 240 demo accounts are registration-pending and passwordless. Do not
  bypass approval or create passwords for demo data as a shortcut.
- [ ] Generate, review and publish a seating plan only after exam date,
  eligibility, halls and real capacity are confirmed. Verify unallocated
  students and prevent duplicate/capacity errors using staging data first.

## Deployment and data safeguards

- [ ] Select an approved hosting/database provider and document the intended
  boundary between Node's SQLite Admin/exam store and Flask's registration
  store.
- [ ] Configure production secrets, HTTPS/reverse proxy, secure cookies,
  private Flask API access, upload/database permissions, monitoring and
  incident response. The current root `.env` is absent.
- [ ] Initialize and test a staging database; apply the MySQL schema/migrations
  only to an approved staging target before production. Verify rollback and
  restore from a protected backup. MySQL was not available during this audit.
- [x] Root `requirements.txt` now matches `backend/requirements.txt`,
  including the required `pypdf` package for PDF student import.
- [ ] Add/execute a Python dependency vulnerability scanner in the approved
  build environment. `npm audit --omit=dev` is clean; Python CVEs were not
  scanned here.

## Operational verification

- [ ] Test live login, logout, approval/rejection, student identity lookup,
  exam/hall CRUD, allocation, admit card/PDF, QR scan and attendance with
  authorized fictional staging accounts.
- [ ] Configure MSG91, approved DLT sender/templates and webhook security only
  if SMS is required; verify accepted and delivered states with a sandbox
  before contacting students. No real SMS was sent in this audit.
- [ ] Verify real student import/export, file privacy, actual print/PDF output,
  browser console, keyboard/accessibility, and a complete supported
  desktop/tablet/mobile/browser matrix.
- [ ] Measure load/concurrency and test backup restoration, monitoring,
  rollback and recovery procedures.
- [ ] Replace or clearly mark stale `docs/FINAL_AUDIT_REPORT.md` results. It
  contains older test totals and page-completeness observations; use the
  current reports in this folder for the 2026-12-08 audit.

## Completion status

Automated Node and Python test suites pass, local services respond on their
health endpoints, and both SQLite files pass integrity checks. The code-level
password/debug findings are resolved, but production launch, actual exam-day
seating, live provider integrations and the listed release gates remain
pending. The exam has no assigned hall or allocations, and all 240 demo
students remain registration-pending and passwordless.
