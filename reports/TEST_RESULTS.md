# EHSA Test Results

**Run date:** 2026-12-08  
**Environment:** Windows PowerShell, Node.js v26.8.1, Python 3.14.8

## Commands executed

| Command/check | Result | Evidence |
|---|---|---|
| `npm.cmd test` | **PASS** | 20 tests passed; 0 failed |
| `python -m unittest discover -s backend\tests -v` | **PASS** | 41 tests passed |
| Node syntax check | **PASS** | 31 non-empty JavaScript files checked; 0 syntax failures |
| `python -m compileall -q backend scripts` | **PASS** | Backend and script Python files compiled |
| `npm.cmd audit --omit=dev` | **PASS** | 0 production dependency vulnerabilities reported |
| `python -m pip check` | **PASS** | No broken requirements found |
| `http://localhost:3000/` | **PASS** | HTTP 200 |
| `http://localhost:3000/api/health` | **PASS** | HTTP 200 |
| `http://127.0.0.1:5001/api/health` | **PASS** | HTTP 200 |
| Read-only SQLite integrity checks | **PASS** | Both databases returned `ok`; zero foreign-key-check errors |
| Live duplicate-data checks | **PASS** | Zero duplicate roll-number groups and zero duplicate email groups among the 240 demo students |
| HTML route smoke | **PASS** | 33 pages: 11 public routes returned 200; 22 protected routes redirected to sign-in with 302 |
| HTML/CSS local-reference scan | **PASS** | 34 HTML documents scanned; no missing local files or fragment targets |
| Browser responsive smoke | **PASS** | 390px, 768px and 1366px: no horizontal overflow |
| Protected API smoke | **PASS** | Five unauthenticated protected API checks returned 401 as expected |
| Root/backend requirements parity | **PASS** | Both manifests now match, including the PDF parser dependency |

The automated suites cover Admin authentication and password reset, exam/hall
operations, seating generation, QR verification and check-in, attendance,
student lookup, registration approval, student CRUD, import/export and
security-related regression cases. New regression tests confirm that short
passwords are rejected and 8-character passwords are accepted in student
registration, Co-Admin signup and CLI password validation. They use temporary
or isolated test data for their write workflows; no new records were inserted
into the live databases by these commands.

The Node runner reports 20 successful entries, but one entry is the empty
`backend/test/seating.test.js` file and contains no assertions. Therefore this
represents 19 named behavioral Node cases plus 41 Python cases: **60
substantive automated cases passed, 0 failed**. The two focused PDF tests
were rerun after the root requirements fix and are included in the 41 Python
tests.

## Current operational-data checks

| Check | Result |
|---|---|
| Demo students | 240 total; 30 in each of 8 branches |
| Student account status | 240 ACTIVE; registration remains PENDING |
| Student credentials | 240 users have no password hash |
| Exam records | 1 Published exam; code `24DS3100`, subject DS, date 2026-12-08 |
| Hall assignments | 0 |
| Seating plans / allocations | 0 / 0 |
| Attendance entries | 0 |

These are database-state observations, not proof that real students can log in
or be seated. Pending, passwordless demo users cannot use the student portal.
The existing exam also has no assigned hall or published seating.

## Not tested or not fully verified

- MySQL schema/migrations and MySQL recovery: no MySQL client/service was
  available.
- Real MSG91 SMS sends, DLT/template approval, webhook delivery, email, and
  provider billing: not configured or tested; automated SMS tests use mocks.
- Full browser-console and end-to-end test of every page/button, browser
  compatibility, accessibility, and full desktop/tablet/mobile matrix: not
  run in this audit.
- Homepage, login/recovery controls and navigation were exercised in the
  integrated browser; authenticated dashboard interactions and every control
  on every page were not tested.
- The signed-out homepage lookup intentionally returned HTTP 401 and showed a
  sign-in prompt. The browser records the expected unauthorized response.
- Real exam publication, hall assignment, student seating, admit-card/PDF
  download, QR scan and attendance against the current live data: blocked by
  the absence of an assigned hall and seating plan.
- Custom multi-floor hall geometry, per-row bench counts and the example
  FF 20 / 31 benches / 3 columns: NOT TESTED; no live configured hall or
  dedicated geometry regression case was exercised.
- Load/performance, concurrency, production HTTPS/proxy/cookie behavior,
  backup restoration, incident recovery and operational monitoring.
- Python CVE scanning: `pip-audit`, Bandit and Ruff were not available.
- Build/lint: `package.json` defines no build or lint script; `npm.cmd run`
  lists only start/dev, student API, admin CLI and test scripts.

## Test conclusion

**Automated tests: PASS. Local health checks: PASS. Production and live
examination workflows: NOT TESTED / NOT READY.** Do not interpret the passing
isolated test suites as deployment approval.
