# EHSA Website Test Plan

**Created:** 2026-12-08  
**Target:** Existing EHSA project in the local development environment  
**Safety:** Do not write to the current SQLite databases or use real student
credentials. Mutating feature tests must use the existing temporary/isolated
test fixtures. Do not send SMS, delete records, or attempt destructive
production tests.

## Test environment and scope

- Frontend: static HTML/CSS/JavaScript served by Node on port 3000.
- APIs: Node Admin/examination service on port 3000 and Flask student/
  registration service on port 5001.
- Data: inspect the two SQLite stores read-only; use the existing test suites
  for CRUD, allocation and account changes.
- Viewports: 390px mobile, 768px tablet and 1366px desktop where browser
  automation supports viewport changes.
- Dependencies/tools: use installed project dependencies and existing tests;
  do not add a browser-test package solely for this audit.

## Planned test cases

| ID | Area | Test |
|---|---|---|
| INV-01 | Project inventory | Enumerate pages, source/config files, zero-byte files, npm scripts, Python requirements and deployment config; identify placeholders and test stubs. |
| UI-01 | Homepage | Open homepage; inspect headings, landmark/navigation structure, login menu, links, student lookup form, assets, console and failed network requests. |
| UI-02 | Navigation | Exercise homepage anchors, portal links, login links and local page/asset targets; identify missing files or fragment targets. |
| UI-03 | Responsive layout | Check horizontal overflow and visible navigation/form at 390px, 768px and 1366px. |
| UI-04 | Student lookup | Submit no sensitive/real identity data; verify signed-out behavior is denied and the UI presents the expected sign-in/error state. |
| API-01 | Service health | Request Node homepage/health and Flask health endpoints; record response status. |
| API-02 | Authorization | Request protected routes without credentials and verify access is denied without exposing student/admin data. |
| API-03 | Authentication and admin | Run existing temporary-database tests for login/logout, password reset, Co-Admin approval, permissions, short-password rejection and minimum-length acceptance. |
| API-04 | Student API | Run existing isolated tests for registration, approval, CRUD, search/filter, import/export, session scoping and input validation. |
| EXAM-01 | Exam/halls/seating | Run existing isolated tests for exam/hall CRUD, single/paired seating, capacity and duplicate prevention; inspect actual live records read-only. |
| EXAM-02 | QR/attendance/admit card | Run existing tests for QR verification, one-time check-in, attendance export and student-scoped published seating; report live-data blockers separately. |
| DB-01 | Schema/integrity | Enumerate tables/columns/foreign keys; run read-only SQLite integrity and foreign-key checks. |
| DB-02 | Data consistency | Check aggregate counts, duplicate roll numbers/emails, branch totals and exam/hall/allocation relationships without reading sensitive values. |
| SEC-01 | Security regressions | Verify password-policy and debug-launcher fixes through tests; verify unauthenticated access denial. No exploit payloads or destructive requests. |
| DEP-01 | Dependencies/configuration | Run installed dependency checks and inventory build/lint/security scripts; do not install unconfigured tooling. |

## Out-of-scope without approved staging services

Real student logins, production CRUD/deletes, actual exam-day allocation,
MySQL migrations, cloud deployment, SMS/email delivery, load testing,
backup restoration, cross-browser certification and production HTTPS/proxy
validation require approved staging credentials/infrastructure and are not
to be simulated against live records.

## Execution summary

| ID group | Result |
|---|---|
| INV-01 | PASS — inventory/config checked; 38 zero-byte files identified, no empty HTML pages |
| UI-01 / UI-02 | PASS — homepage/login navigation exercised; 34 HTML references scanned with no missing local file/fragment |
| UI-03 | PASS — 390px, 768px and 1366px widths had no horizontal overflow; mobile navigation and login dropdown opened |
| UI-04 | PASS — non-real signed-out lookup was denied with HTTP 401 and a sign-in prompt |
| API-01 / API-02 | PASS — health endpoints returned 200; five protected API checks returned 401 without a session |
| API-03 / API-04 | PASS — Node and Python suites passed; see `TEST_RESULTS.md` for exact counts |
| EXAM-01 / EXAM-02 | PARTIAL — isolated suites passed; custom hall geometry and real published-exam workflows remain untested |
| DB-01 / DB-02 | PASS — both SQLite integrity checks `ok`, zero FK errors and no duplicate demo roll/email groups |
| SEC-01 | PASS for tested regressions; no production penetration test performed |
| DEP-01 | PASS — npm/Python checks passed; root and backend requirements now match |
