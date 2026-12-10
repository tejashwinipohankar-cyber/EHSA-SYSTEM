# EHSA Complete Website Testing & Quality Audit

**Audit date:** 2026-12-08  
**Overall health:** Local application tests pass; **NOT READY for production
exam operations**  
**Scope:** Current local project, browser smoke checks, HTTP/API authorization,
automated Node/Python tests, dependency checks and read-only SQLite checks.

## 1. Executive summary

The local EHSA application starts and its homepage and service health
endpoints respond. The automated test suites pass, all 33 HTML page routes
either serve or correctly redirect to a sign-in page, the frontend reference
scan found no broken local file/fragment links, and the tested mobile/tablet/
desktop viewports had no horizontal overflow.

The audit found and fixed one configuration defect: root `requirements.txt`
omitted `pypdf`, which is imported by the PDF student-import service. It now
matches `backend/requirements.txt`. Existing short-password and debug-mode
security findings were fixed in the preceding approved pass and their
regression tests pass.

Production readiness remains blocked by actual data and unverified deployment
conditions: the exam has no assigned hall or seating, all 240 demo student
accounts remain registration-pending/passwordless, no production `.env` or
hosting/database provider is configured, and no MySQL/provider delivery/
recovery test was possible.

## 2. Project inventory and configuration

| Area | Inspected state |
|---|---|
| Frontend | 98 files; 34 non-empty HTML documents (homepage plus 33 pages) |
| Backend | 62 files across Node and Flask services |
| Database/config/docs/scripts | 7 database files, 6 documentation files, 7 scripts |
| Node dependencies | `pdfkit`, `qrcode`; `npm ls --depth=0` showed a valid tree |
| Python dependencies | Root and backend requirement manifests now match, including `pypdf>=5.0,<7` |
| Build/lint scripts | No build or lint script is configured in `package.json` |
| Supabase | No Supabase configuration or integration found; not applicable |
| Production configuration | No root `.env`; `.env.example` contains configuration keys, not live values |

Inventory found 38 zero-byte files outside dependency/runtime folders (29
frontend, 8 backend and 1 script). No HTML page was empty. Most are
placeholders; two empty frontend scripts are directly loaded by pages, and
`backend/test/seating.test.js` is empty. The page smoke checks did not show a
runtime failure from the two loaded scripts, but the other placeholders were
not exhaustively executed. The empty test module contributes no seating
assertions. These files were not deleted because intended downstream use was
not established.

## 3. Test totals

| Test group | Result |
|---|---|
| Node test runner | 20/20 runner entries passed; one entry is the empty `backend/test/seating.test.js` file, so **19 named behavioral Node cases** ran |
| Python unittest suite | **41/41 tests passed** |
| Substantive automated test cases | **60 passed, 0 failed** (19 Node behavioral cases + 41 Python cases) |
| Additional focused PDF import tests | 2/2 passed; these are included in the 41 Python cases, not added again to the total |
| JavaScript syntax | 31 non-empty JS files checked; 0 failures |
| Python syntax/dependencies | `compileall` passed; `pip check` reported no broken requirements |
| Node dependency audit | `npm audit --omit=dev`: 0 vulnerabilities reported |
| Browser/HTTP/database smoke checks | Results summarized below; separate from automated test-case totals |

## 4. Frontend and browser results

- **Homepage and navigation:** Homepage rendered with the expected landmarks,
  skip link, navigation, login menu, student lookup form and footer. Login
  dropdown exposed Admin and Student login links. Mobile navigation opened and
  exposed the expected links; the login dropdown remained usable.
- **Responsive widths:** At 390px, 768px and 1366px, the page document did not
  exceed the viewport width. No horizontal overflow was observed.
- **Forms:** Admin login, student login, student registration, registration
  status and Admin signup pages loaded. Blank required forms were invalid
  under browser constraint validation. No real credentials were submitted.
- **Recovery UI:** The Admin “Forgot password?” button opened its recovery
  instructions form. The standalone `forgot-password.html` route redirects
  to the Admin login page as designed.
- **Student lookup:** A non-real QA roll number/date sent while signed out
  received HTTP 401 and displayed “Sign in first to view your own examination
  details” with a Student sign-in link. The browser reports the expected 401
  resource response; no student details were returned.
- **Static references:** 34 HTML documents were scanned; no missing local
  files or fragment targets were found. API URLs were treated as service
  routes, not static assets.
- **Page route smoke:** All 33 `/pages/*.html` routes responded. Eleven public
  routes returned HTTP 200; 22 protected Admin/student routes returned HTTP
  302 to their corresponding sign-in page. These redirects are expected
  without an authenticated session.
- **Console/runtime:** No page JavaScript exception, failed page resource, or
  console error occurred during the initial homepage viewport pass. The
  intentional signed-out lookup produced the expected HTTP 401. One aborted
  health request occurred while the test navigated away quickly; this was
  test-induced, not an observed application failure.
- **Performance sample:** One local homepage navigation reported about
  193 ms load-event time and 7 resource entries. This is a single local
  observation, not a performance benchmark or production latency claim.

Authenticated Admin/Student dashboards and all interactions on every protected
page were not exercised in a live browser session because no test credentials
were provided. Their API workflows are covered only to the extent of the
isolated automated tests.

## 5. Backend and API results

| Check | Result |
|---|---|
| Homepage and Node/Flask health endpoints | HTTP 200 |
| Node Admin QR-exam and attendance endpoints without a session | HTTP 401 |
| Flask student profile/exam and Admin student endpoints without a session | HTTP 401 |
| Admin login/Co-Admin approval/permissions | Covered by isolated tests; pass |
| Student registration, approval, login/logout and session scope | Covered by isolated tests; pass |
| Student CRUD, branch filters and CSV/XLS/XLSX/PDF import paths | Covered by isolated tests; pass |
| Exam/hall persistence, seating modes, QR check-in and attendance export | Covered by isolated tests; pass |

The services were not used for live CRUD writes. Real admin login, real student
login, password recovery email/provider delivery, SMS delivery, and
authenticated page interactions remain unverified against institution
credentials.

## 6. Examination seating and feature gaps

The automated suite exercises single/paired seating behavior and related API
flows using isolated data. It does **not** establish the requested custom
31-bench/3-column layout, different bench counts per row, multiple floors,
multi-hall allocation or a real exam's published seat map. These scenarios
were not run against live data.

Current read-only database state:

- Node database: 1 Published exam, 1 room, 0 hall assignments, 0 seating
  plans, 0 seat allocations, 0 attendance rows, 0 Node-side student rows.
- Flask database: 240 students and users, 8 branches, 3 import batches; 30
  fictional students per branch.
- All 240 demo users have `ACTIVE` account status but `PENDING` registration
  and no password hash. They are not eligible to log in or be allocated.
- The stored exam is Sessional exam 1, subject DS, code `24DS3100`, dated
  2026-12-08. The only configured hall is FF 01 (capacity 60), and it is not
  assigned to that exam. Confirm the intended exam schedule before use.

No separate subject-management CRUD workflow, actual invigilator assignment,
or real admit-card/PDF/QR scan was validated in the browser during this audit.
The existing tests cover parts of related API behavior, but current live data
does not provide an eligible published exam workflow.

## 7. Database and security

- Both SQLite files were inspected read-only. `PRAGMA integrity_check`
  returned `ok`; each database had zero foreign-key-check errors.
- The 240 demo records had zero duplicate roll-number groups and zero
  duplicate email groups. Aggregate branch counts were 30 each for AIML, CE,
  CSE, DS, EE, ENTC, IT and ME.
- No live records were inserted, updated or deleted by the audit.
- Previously identified password-length and Flask debug-launcher findings
  have been fixed; focused regression tests passed.
- `npm audit --omit=dev` reported zero Node production dependency
  vulnerabilities. Python vulnerability scanning (`pip-audit`/Bandit) was
  unavailable; `pip check` is not a CVE scan.
- No production penetration test, SQLi/XSS scanner, proxy/TLS test, real
  MySQL policy test or secret-manager audit was performed. No secret values
  were printed or read from a live `.env`.

## 8. Bugs and findings

| Bug ID | Severity | Affected file(s) | Issue / impact | Status |
|---|---|---|---|---|
| QA-01 | LOW | `requirements.txt`; `backend/app/services/student_import.py` | Root requirements omitted `pypdf`, which PDF import imports. A root-manifest install could fail on PDF imports. | **FIXED** by adding the same bounded `pypdf` requirement as the backend manifest; focused PDF tests passed. |
| QA-02 | LOW | Empty frontend/backend/script files; `backend/test/seating.test.js` | 38 zero-byte files remain. The empty seating test file contains no behavior assertions, leaving custom hall geometry without demonstrated coverage. | **OPEN / technical debt**; no runtime failure confirmed. Review intended use and add geometry tests before deleting or replacing stubs. |
| SEC-01 | MEDIUM | `backend/app/routes/registrations.py` | Student registration accepted one-character passwords. | **FIXED**; now enforces at least 8 characters; registration tests pass. |
| SEC-02 | MEDIUM | `backend/server.js` | Co-Admin signup accepted one-character passwords. | **FIXED**; now enforces at least 8 characters; signup tests pass. |
| SEC-03 | MEDIUM | `backend/create-admin.js` | CLI provisioning accepted one-character passwords. | **FIXED**; now enforces at least 8 characters; CLI tests pass. |
| SEC-04 | MEDIUM | `backend/run.py` | Alternate Flask launcher enabled debug mode. | **FIXED**; launcher keeps debug disabled. |
| OPS-01 | HIGH release blocker, not a code defect | Current SQLite data/configuration | No hall assignment or seating; all 240 demo students are pending/passwordless; no production provider/environment. Real exam operations cannot be validated or run from this state. | **OPEN**; verify the institution's schedule, approve eligible real records, configure real halls, and test a published seating plan in staging. |

No Critical or High exploitable code vulnerability was confirmed in this QA
pass. The operational release blocker above is separate from application
security severity. The prior security audit's medium findings were fixed and
are recorded in `SECURITY_AUDIT.md`.

## 9. Remaining unverified work

- Admin/student authenticated browser workflows using authorized staging
  accounts.
- Custom bench/floor/hall allocation, regeneration, collision and
  capacity-boundary scenarios (beyond existing unit coverage).
- Real MySQL schema/migrations and recovery; MySQL was unavailable.
- Live SMS/email provider configuration and delivery callbacks.
- Cross-browser, keyboard/screen-reader accessibility and full visual review
  of all 33 pages.
- Performance/load/concurrency testing, backup restore, deployment HTTPS,
  monitoring and incident recovery.
- Static code duplication/unused-code analysis with a dedicated tool; none is
  configured. The inventory flags zero-byte files for manual disposition.

## 10. Final deployment readiness

**NOT READY for production exam operations.** Local automated testing,
unauthenticated-route authorization, homepage rendering, page routing,
responsive widths and SQLite integrity checks passed. Do not equate these
results with full production certification. Resolve OPS-01 and the remaining
deployment/security validation gates before the institution relies on EHSA.

## Files changed in this QA pass

- `requirements.txt` — added the missing PDF parser requirement.
- `reports/TEST_PLAN.md` — documented the planned cases and execution scope.
- `reports/TEST_RESULTS.md` — current test and smoke-check results.
- `reports/QUALITY_AUDIT_REPORT.md` — this report.

No frontend redesign or live-database modification was made.
