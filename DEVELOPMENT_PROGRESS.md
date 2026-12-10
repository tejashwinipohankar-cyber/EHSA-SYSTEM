# EHSA Development Progress

## Current architecture

- The Node.js service owns Admin authentication and the examination, room,
  seating, invigilator, notice, audit, and legacy student-mirror tables in
  `backend/data/ehsa.sqlite`.
- Flask/SQLAlchemy owns authoritative student and registration records in
  `backend/data/ehsa-domain.sqlite` by default. Seat generation reads eligible
  students through the Flask API; imported student records are already wired
  into that flow.
- Student Portal authentication and published allocation reads are handled by
  Flask, which reads the Node SQLite file for examination and seating data.
- Several alternate page names are redirects to canonical functional pages.
  Admin notices and activity log have database-backed pages.
- QR ticket plaintext is not stored for new allocations: Node stores a SHA-256
  token hash for verification and an AES-GCM payload for authenticated Student
  Portal QR/PDF rendering. Both services must use the same `QR_SECRET_KEY`.

## Completed before this continuation

- Student CSV/XLS/XLSX import with column mapping, preview, correction,
  exclusion, duplicate checks, transactional insert, history, error reports,
  and exports.
- Imported students remain pending, inactive, and password-less until the
  secure registration/document-review process.
- Student Portal examination, published seating, QR image, and PDF ticket
  endpoints; seat generation pagination; MySQL import-history migration.
- Backend test suite: 28 tests passing. The Node seating test passes. The full
  Node suite has one existing room-capacity assertion mismatch (expected 50,
  actual 100).

## Completed in the current continuation

- Added QR token encryption/hash/expiry persistence and legacy-token migration
  in both Node and Flask SQLite initialization paths. Hash-only legacy entries
  without recoverable token ciphertext are revoked instead of trusted.
- Added authenticated QR verification with same-origin checks, plan/publication
  and expiry validation, wrong-exam outcomes, scan logging, atomic single
  check-in, and duplicate-check-in responses.
- Student hall-ticket QR and PDF endpoints decrypt the stored payload and
  verify it against the hash; the plaintext token is not returned in JSON.
- Added Admin native camera QR scanning with manual-token fallback, plus a
  database-backed attendance register, present/absent corrections, summary
  counts, and formula-safe CSV export.
- Added an authenticated Student Portal notices endpoint that returns only
  published Admin notices; the dashboard renders notice content as escaped
  text and excludes drafts.
- Added focused Node coverage for authentication, legacy-token migration,
  expiry, wrong-exam checks, duplicate scans, manual attendance, and exports.
- The full Python backend suite passes: 29 tests. The focused Node QR test
  passes.
- The full Node test command still has the known unrelated room-capacity
  assertion mismatch (expected 50, actual 100).

## Completed on 2026-12-06

- Added per-examination `PAIRED`/`SINGLE` seating mode with server validation
  and defaults: sessional types use paired seating; semester and end-semester
  types use single occupancy. Admins can explicitly choose the mode.
- Seating capacity and position assignment now respect that mode, reject halls
  without enough physical seats per bench, and use zero-padded `T01` bench IDs.
- Added a safe SQLite migration from legacy `B` bench labels to `T` labels;
  startup reports a collision instead of overwriting seat records.
- Corrected the seating-plan query that selected hall columns without joining
  the rooms table, and updated the visual map to show each allocated hall's
  actual `T` bench IDs and partial paired occupancy.
- Added integration coverage for both seating modes and migration-compatible
  published seat lookup. The Node test files pass: 13 tests total.
- The latest Python discovery run executed 22 tests successfully but had one
  module import error because Windows Application Control blocked SQLAlchemy's
  native extension in the available system interpreter; the configured
  `.venv` points to a missing base Python executable.

## Completed in the current continuation

- Exposed the existing Flask branch `group_type` through the Admin branch API
  and added ordered, per-examination Technical/Core pairing configuration in
  the Node database. Server validation rejects missing, duplicate, or
  category-mismatched groups; configuration locks once a seating plan exists.
- Paired plan generation now requires configured groups and seats only matched
  Technical/Core students. Unmatched students are persisted with their draft
  plan and appear in the Admin preview; a plan with no assigned students cannot
  be published.
- Added Admin pairing controls, dynamic branch choices/counts, pending-student
  preview, API documentation, and focused coverage for category validation,
  configuration requirements, matched allocation, pending records, and locking.
- `npm.cmd test` passes: 13 tests, 0 failures. Python syntax compilation and
  real-browser verification remain outstanding.

## Audit findings for the approved master scope

- The canonical exams, rooms, seating, invigilators, notices, student
  management, dashboard, reports, and student dashboard pages already exist.
- The alternate `admin-*.html` names mostly redirect to those canonical pages.
- Seat locator and seat-engine scripts remain empty or placeholders.
- Forgot-password currently redirects to Admin login; no secure recovery
  delivery workflow is configured.
- The Flask `admin_operations.py` route module is empty; Node currently owns
  examination operations.
- Legacy `app.js` still contains browser-local demo seed/read/write helpers;
  database-backed canonical pages should not use these as student or exam
  sources.
- Invigilators are managed as records and assignments, but do not yet have
  authenticated, scoped portal sessions.

## Remaining phases

1. Implement a secure invigilator account setup/login flow with assignment-
   scoped access; do not create passwords during roster imports.
2. Replace remaining placeholder pages/scripts with functional canonical
   flows or explicit, accessible links to the working canonical pages.
3. Reconcile legacy browser-local demo helpers so authoritative features always
   use the backend, preserving any unrelated working UX.
4. Run Python and Node suites, resolve feature-related failures, and document
   setup, migration, and verification limits.

## Immediate next steps

- Add Admin management for Technical/Core branch categories and a workflow to
  resolve pending pairings; the current UI surfaces pending students but does
  not approve or reassign them.
- Implement assignment-scoped invigilator accounts and access, then replace
  remaining placeholders and reconcile legacy localStorage demo helpers.
- Complete hall-specific layouts, blocked seats/benches, minimum hall
  selection, manual-allocation validation/versioning, and required exports.
- Re-run the Python suite after restoring the configured `.venv` base
  interpreter (`C:\Program Files\Python314\python.exe` is missing here) and
  perform a live browser check with real student data.
