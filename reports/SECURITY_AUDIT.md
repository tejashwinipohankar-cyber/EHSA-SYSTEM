# EHSA Security Audit

**Audit date:** 2026-12-08  
**Assessment:** The four reviewed medium findings are resolved in source. This
does not establish production readiness or constitute a penetration test.
This is a source review and local test run, not a penetration test or
certification. No production service or third-party target was tested.

## Findings

| # | Severity | File | Lines | Finding and resolution | Confidence | Status |
|---|----------|------|-------|-------------------------|------------|--------|
| 1 | 🟡 MEDIUM | `backend/app/routes/registrations.py` | 189-192 | Student registration previously accepted passwords shorter than 8 characters. Validation now enforces 8-128 characters; existing hashing is unchanged. | 10/10 | **Resolved** |
| 2 | 🟡 MEDIUM | `backend/server.js` | 771 | Co-Admin signup previously accepted passwords shorter than 8 characters. Validation now enforces 8-1024 characters; existing hashing is unchanged. | 10/10 | **Resolved** |
| 3 | 🟡 MEDIUM | `backend/create-admin.js` | 8-11, 134 | CLI account provisioning previously accepted passwords shorter than 8 characters. Validation now enforces 8-1024 characters; existing hashing is unchanged. | 10/10 | **Resolved** |
| 4 | 🟡 MEDIUM | `backend/run.py` | 8-11 | This alternate Flask launcher previously enabled debug mode. It now explicitly starts with `debug=False`. | 8/10 | **Resolved** |

No Critical or High findings were confirmed in the reviewed scope. This is not
proof that no other vulnerabilities exist.

## Existing controls and test evidence

- Admin passwords use the project's scrypt-based storage method; student
  authentication and session behavior have focused regression tests. Focused
  regression tests reject passwords shorter than 8 and accept an 8-character
  password in registration, Co-Admin signup and CLI validation.
- `backend/run.py` keeps Flask debug disabled.
- Admin writes and student-sensitive workflows include same-origin/session
  controls; the automated suites cover cross-origin rejection and
  student-scoped access.
- `npm audit --omit=dev` completed with **0 reported vulnerabilities**.
- `python -m pip check` passed, but it checks installed dependency
  consistency, not known CVEs. No Python vulnerability scanner was available
  in the environment.
- Database files were inspected read-only. Both SQLite integrity checks
  returned `ok`; no live records were changed.

## Previously resolved findings

The existing audit history documents fixes for spreadsheet-formula handling
in student exports, requiring a production QR secret, and removing an unused
vulnerable Node dependency tree. The current Node audit remains clean. These
are recorded as resolved history, not open findings in this report.

## Limits

No live penetration testing, production HTTPS/proxy validation, real MySQL
deployment, actual SMS delivery, external account-recovery test, Python CVE
scan, or independent review of a production deployment was performed. The
local `.env` file is absent; secret values were not inspected or disclosed.

The fixes above address the four findings only. Operational deployment gates
remain open: the exam has no assigned hall or allocations, all 240 demo
students remain registration-pending and passwordless, and production
configuration/provider/recovery checks remain unverified. See
[PENDING_WORK.md](./PENDING_WORK.md) and
[DEPLOYMENT_CHECKLIST.md](../docs/DEPLOYMENT_CHECKLIST.md).
