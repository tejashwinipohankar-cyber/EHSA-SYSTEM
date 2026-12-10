(function () {
  "use strict";
  if (document.body.dataset.page !== "students" || !window.EHSA) return;
  const EHSA = window.EHSA;
  const table = document.getElementById("students-table");
  const search = document.getElementById("student-search");
  const branchFilter = document.getElementById("student-branch-filter");
  const semesterFilter = document.getElementById("student-semester-filter");
  const divisionFilter = document.getElementById("student-division-filter");
  const academicYearFilter = document.getElementById("student-academic-year-filter");
  const statusFilter = document.getElementById("student-status-filter");
  const registrationStatusFilter = document.getElementById("student-registration-status-filter");
  const sortFilter = document.getElementById("student-sort");
  const empty = document.getElementById("students-empty");
  const selectedStudentIds = new Set();
  const importInput = document.getElementById("student-import");
  const pdfImportInput = document.getElementById("student-pdf-import");
  const importPanel = document.getElementById("student-import-panel");
  const importRows = document.getElementById("student-import-rows");
  const importMapping = document.getElementById("student-import-mapping");
  const importCommit = document.getElementById("student-import-commit");
  let selectedImportFile = null;
  let importPreview = null;
  let page = 1;
  let totalPages = 1;
  let students = [];
  let configuredBranches = ["CSE", "AIML", "IT", "DS", "ENTC", "EE", "ME", "CE"];
  let searchTimer = null;

  async function api(path, options) {
    const response = await fetch(path, Object.assign({
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    }, options || {}));
    const payload = response.status === 204 ? {} : await response.json().catch(function () { return {}; });
    if (response.status === 401) location.replace("admin-login.html");
    if (!response.ok) throw new Error(payload.message || "Student request failed.");
    return payload;
  }

  function render() {
    table.innerHTML = students.map(function (student) {
      const initials = String(student.fullName || "?").trim().split(/\s+/).slice(0, 2)
        .map(function (part) { return part.charAt(0); }).join("").toUpperCase();
      const registrationStatus = String(student.registrationStatus || "").toUpperCase();
      const acceptAction = ["PENDING", "CORRECTION_REQUIRED"].includes(registrationStatus)
        ? "<button class=\"button button-primary student-accept-button\" type=\"button\" data-student-approve=\"" +
          student.id + "\" aria-label=\"Accept registration for " + EHSA.escapeHtml(student.fullName) +
          "\"><i class=\"fa-solid fa-check\"></i> Accept</button>"
        : "";
      return "<tr><td><input type=\"checkbox\" data-student-select=\"" + student.id +
        "\" aria-label=\"Select " + EHSA.escapeHtml(student.fullName) + "\"" +
        (selectedStudentIds.has(student.id) ? " checked" : "") + "></td>" +
        "<td><div class=\"student-cell\"><span class=\"avatar\">" + EHSA.escapeHtml(initials) +
        "</span><span><strong>" + EHSA.escapeHtml(student.fullName) + "</strong><small>" +
        EHSA.escapeHtml(student.collegeEmail) + "</small></span></div></td>" +
        "<td>" + EHSA.escapeHtml(student.rollNumber) + "</td>" +
        "<td>" + EHSA.escapeHtml(student.dateOfBirth || "—") + "</td>" +
        "<td>" + EHSA.escapeHtml(student.branchCode) + "</td>" +
        "<td>Semester " + EHSA.escapeHtml(student.semester) + "</td>" +
        "<td>" + EHSA.escapeHtml(student.division) + "</td>" +
        "<td><span class=\"status-pill " + EHSA.statusClass(student.accountStatus) + "\">" +
        EHSA.escapeHtml(student.accountStatus) + "</span></td>" +
        "<td><div class=\"row-actions\">" + acceptAction + "<button class=\"row-action\" type=\"button\" data-student-view=\"" +
        student.id + "\" aria-label=\"View student\"><i class=\"fa-solid fa-eye\"></i></button>" +
        "<button class=\"row-action\" type=\"button\" data-student-edit=\"" +
        student.id + "\" aria-label=\"Edit student\"><i class=\"fa-solid fa-pen\"></i></button>" +
        "<button class=\"row-action delete\" type=\"button\" data-student-deactivate=\"" +
        student.id + "\" aria-label=\"Deactivate student\"><i class=\"fa-solid fa-user-slash\"></i></button></div></td></tr>";
    }).join("");
    empty.classList.toggle("hidden", students.length > 0);
    const selectAll = document.getElementById("student-select-all");
    const visibleSelected = students.filter(function (student) {
      return selectedStudentIds.has(student.id);
    }).length;
    selectAll.checked = students.length > 0 && visibleSelected === students.length;
    selectAll.indeterminate = visibleSelected > 0 && visibleSelected < students.length;
    document.getElementById("student-export-selected").disabled = selectedStudentIds.size === 0;
  }

  async function loadBranches() {
    try {
      const branches = await api("/api/admin/branches");
      if (Array.isArray(branches) && branches.length) {
        configuredBranches = branches.map(function (branch) { return branch.code; });
      }
      branchFilter.innerHTML = '<option value="">All branches</option>' +
        branches.map(function (branch) {
          return '<option value="' + EHSA.escapeHtml(branch.code) + '">' +
            EHSA.escapeHtml(branch.code + " · " + branch.name) + "</option>";
        }).join("");
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  async function loadStats() {
    try {
      const stats = await api("/api/admin/students/stats");
      document.getElementById("student-count").textContent = stats.total;
      document.getElementById("active-count").textContent = stats.active;
      document.getElementById("branch-count").textContent = stats.branches.length;
      const branchStatList = document.getElementById("branch-stat-list");
      if (branchStatList && Array.isArray(stats.branches)) {
        branchStatList.innerHTML = stats.branches.map(function (branch) {
          return "<span><strong>" + Number(branch.count || 0) + "</strong> " +
            EHSA.escapeHtml(branch.code) + "</span>";
        }).join("");
      }
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  async function loadStudents() {
    const sortParts = sortFilter.value.split(":");
    const params = new URLSearchParams({
      page: String(page),
      per_page: "25",
      search: search.value.trim(),
      branch: branchFilter.value,
      division: divisionFilter.value,
      status: statusFilter.value,
      registration_status: registrationStatusFilter.value,
      academic_year: academicYearFilter.value,
      semester: semesterFilter.value,
      sort: sortParts[0],
      direction: sortParts[1]
    });
    document.getElementById("student-result-summary").textContent = "Loading student records…";
    try {
      const result = await api("/api/admin/students?" + params.toString());
      students = result.items || [];
      totalPages = Math.max(1, result.pages);
      render();
      document.getElementById("student-result-summary").textContent =
        result.total + (result.total === 1 ? " student record" : " student records");
      document.getElementById("student-page-label").textContent =
        "Page " + result.page + " of " + totalPages;
      document.getElementById("student-prev").disabled = result.page <= 1;
      document.getElementById("student-next").disabled = result.page >= totalPages;
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  const importFields = [
    ["student_id", "Student ID"],
    ["roll_number", "Roll Number"],
    ["full_name", "Full Name"],
    ["gender", "Gender"],
    ["course", "Course"],
    ["branch", "Branch"],
    ["academic_year", "Academic Year"],
    ["admission_year", "Admission Year"],
    ["current_year", "Current Year"],
    ["semester", "Semester"],
    ["division", "Division"],
    ["date_of_birth", "Date of Birth"],
    ["college_email", "College Email"],
    ["contact_number", "Contact Number"],
    ["address", "Address"],
    ["city", "City"],
    ["state", "State"],
    ["pin_code", "PIN Code"],
    ["academic_session", "Academic Session"],
    ["college_name", "College Name"]
  ];

  function formatFileSize(size) {
    return size < 1024 * 1024
      ? Math.max(1, Math.round(size / 1024)) + " KB"
      : (size / (1024 * 1024)).toFixed(2) + " MB";
  }

  function renderImportMapping() {
    if (!importPreview) return;
    importMapping.innerHTML = importFields.map(function (field) {
      const selected = importPreview.mapping[field[0]];
      return "<label>" + EHSA.escapeHtml(field[1]) +
        "<select data-import-map=\"" + field[0] + "\"><option value=\"\">Not mapped</option>" +
        importPreview.headers.map(function (header) {
          return "<option value=\"" + header.index + "\"" +
            (selected === header.index ? " selected" : "") + ">" +
            EHSA.escapeHtml(header.label) + "</option>";
        }).join("") + "</select></label>";
    }).join("");
  }

  function renderImportRows() {
    if (!importPreview) return;
    const counts = {
      valid: importPreview.rows.filter(function (row) { return row.status === "valid"; }).length,
      invalid: importPreview.rows.filter(function (row) { return row.status === "invalid"; }).length,
      duplicates: importPreview.rows.filter(function (row) { return row.status === "duplicate"; }).length
    };
    document.getElementById("student-import-summary").innerHTML =
      "<span><strong>" + importPreview.total + "</strong> total rows</span>" +
      "<span><strong>" + counts.valid + "</strong> valid</span>" +
      "<span><strong>" + counts.invalid + "</strong> invalid</span>" +
      "<span><strong>" + counts.duplicates + "</strong> duplicates</span>" +
      "<span><strong>" + importPreview.missingRequiredFields +
      "</strong> missing required fields</span>";
    importRows.innerHTML = importPreview.rows.map(function (row) {
      const values = row.values || {};
      const issues = row.errors.concat(row.duplicateReasons || []);
      const result = row.include ? row.status : "excluded";
      const messages = issues.length
        ? issues.map(EHSA.escapeHtml).join("<br>")
        : "Ready to import";
      return "<tr class=\"student-import-" + EHSA.escapeHtml(result) + "\">" +
        "<td>" + row.sourceRow + "</td>" +
        "<td>" + EHSA.escapeHtml(values.full_name || "") + "</td>" +
        "<td>" + EHSA.escapeHtml(values.roll_number || "") + "</td>" +
        "<td>" + EHSA.escapeHtml(values.branch || "") + "</td>" +
        "<td><span class=\"status-pill " + EHSA.statusClass(result) + "\">" +
        EHSA.escapeHtml(result.toUpperCase()) + "</span></td>" +
        "<td class=\"student-import-issues\">" + messages + "</td>" +
        "<td><div class=\"row-actions\"><button class=\"row-action\" type=\"button\" data-import-edit=\"" +
        row.sourceRow + "\" aria-label=\"Edit row " + row.sourceRow + "\"><i class=\"fa-solid fa-pen\"></i></button>" +
        "<button class=\"row-action\" type=\"button\" data-import-toggle=\"" + row.sourceRow +
        "\" aria-label=\"" + (row.include ? "Exclude" : "Include") + " row " + row.sourceRow +
        "\"><i class=\"fa-solid " + (row.include ? "fa-eye-slash" : "fa-eye") + "\"></i></button>" +
        "</div></td></tr>";
    }).join("");
    importCommit.disabled = !importPreview.rows.some(function (row) {
      return row.status === "valid" && row.include;
    });
  }

  async function loadImportPreview(mapping) {
    const form = new FormData();
    form.append("file", selectedImportFile);
    if (mapping) form.append("mapping", JSON.stringify(mapping));
    const response = await fetch("/api/admin/students/import/preview", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      body: form
    });
    const payload = await response.json().catch(function () { return {}; });
    if (response.status === 401) location.replace("admin-login.html");
    if (!response.ok) throw new Error(payload.message || "Student file preview failed.");
    importPreview = payload;
    renderImportMapping();
    renderImportRows();
    document.getElementById("student-import-file-summary").textContent =
      payload.filename + " · " + formatFileSize(payload.fileSize) +
      " · " + payload.total + " data rows";
    importPanel.classList.remove("hidden");
  }

  function importRowPayload() {
    return importPreview.rows.map(function (row) {
      return {
        sourceRow: row.sourceRow,
        values: row.values,
        formulaFields: row.formulaFields || [],
        include: row.include
      };
    });
  }

  async function validateEditedRows() {
    const metadata = importPreview;
    const result = await api("/api/admin/students/import/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        previewToken: metadata.previewToken,
        rows: importRowPayload()
      })
    });
    importPreview = Object.assign({}, metadata, result, {
      headers: metadata.headers,
      mapping: metadata.mapping,
      fileSize: metadata.fileSize
    });
    renderImportRows();
  }

  function editImportRow(sourceRow) {
    const row = importPreview.rows.find(function (item) { return item.sourceRow === sourceRow; });
    if (!row) return;
    const fields = importFields.map(function (field) {
      return {
        name: field[0],
        label: field[1],
        type: field[0] === "date_of_birth" ? "date" : "text",
        full: ["full_name", "address", "college_name"].includes(field[0]),
        required: false
      };
    });
    EHSA.modal(
      "Correct file row " + sourceRow,
      "Fields are revalidated before they can be imported.",
      fields,
      row.values,
      async function (values) {
        row.values = values;
        row.formulaFields = [];
        try {
          await validateEditedRows();
        } catch (error) {
          EHSA.toast(error.message, "error");
          return false;
        }
      }
    );
  }

  async function loadImportHistory() {
    const body = document.getElementById("student-import-history-rows");
    const emptyHistory = document.getElementById("student-import-history-empty");
    try {
      const result = await api("/api/admin/students/import-history?per_page=20");
      body.innerHTML = result.items.map(function (item) {
        return "<tr><td>" + EHSA.escapeHtml(item.filename) + "</td>" +
          "<td>" + EHSA.escapeHtml(item.createdAt ? new Date(item.createdAt).toLocaleString() : "") + "</td>" +
          "<td>" + EHSA.escapeHtml(item.adminName) + "</td>" +
          "<td>" + item.total + "</td><td>" + item.imported + "</td>" +
          "<td>" + item.duplicates + "</td><td>" + item.failed + "</td><td>" +
          (item.errorReportUrl
            ? "<a class=\"text-link\" href=\"" + EHSA.escapeHtml(item.errorReportUrl) + "\">Download</a>"
            : "—") + "</td></tr>";
      }).join("");
      emptyHistory.classList.toggle("hidden", result.items.length > 0);
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  function openStudentForm(record) {
    const editing = Boolean(record);
    EHSA.modal(editing ? "Edit student" : "Add student",
      "Student records are saved in the EHSA database.",
      [
        { name: "studentId", label: "Student ID", full: true },
        { name: "rollNumber", label: "Roll number" },
        { name: "fullName", label: "Full name", full: true },
        { name: "branchCode", label: "Branch", type: "select", options: configuredBranches },
        { name: "admissionYear", label: "Admission year", type: "number", min: 2000, max: 2100 },
        { name: "academicYear", label: "Academic year", placeholder: "2026-27" },
        { name: "currentYear", label: "Current year", type: "select", options: ["First Year", "Second Year", "Third Year", "Fourth Year"] },
        { name: "semester", label: "Semester", type: "select", options: ["1", "2", "3", "4", "5", "6", "7", "8"] },
        { name: "division", label: "Division", placeholder: "A" },
        { name: "dateOfBirth", label: "Date of birth", type: "date" },
        { name: "collegeEmail", label: "College email", type: "email" },
        { name: "contactNumber", label: "Contact number", full: true },
        { name: "collegeName", label: "College name", full: true }
      ],
      record ? Object.assign({}, record, { semester: String(record.semester) }) : {
        admissionYear: new Date().getFullYear(),
        academicYear: "2026-27",
        currentYear: "First Year",
        semester: "1",
        collegeName: "Govindrao Wanjari College of Engineering and Technology, Nagpur"
      },
      async function (values) {
        values.admissionYear = Number(values.admissionYear);
        values.semester = Number(values.semester);
        try {
          await api(editing ? "/api/admin/students/" + record.id : "/api/admin/students", {
            method: editing ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(values)
          });
          EHSA.toast(editing ? "Student updated." : "Student added.");
          await Promise.all([loadStudents(), loadStats()]);
        } catch (error) {
          EHSA.toast(error.message, "error");
          return false;
        }
      });
  }

  async function viewStudent(student) {
    EHSA.modal("Student profile",
      "Protected registration and academic information.",
      [
        { name: "studentId", label: "Student ID", value: student.studentId, required: false },
        { name: "rollNumber", label: "Roll number", value: student.rollNumber, required: false },
        { name: "fullName", label: "Full name", value: student.fullName, required: false },
        { name: "branch", label: "Branch", value: student.branchCode, required: false },
        { name: "academicYear", label: "Academic year", value: student.academicYear, required: false },
        { name: "semester", label: "Semester", value: String(student.semester), required: false },
        { name: "division", label: "Division", value: student.division, required: false },
        { name: "dateOfBirth", label: "Date of birth", value: student.dateOfBirth, required: false },
        { name: "collegeEmail", label: "College email", value: student.collegeEmail, required: false },
        { name: "accountStatus", label: "Account status", value: student.accountStatus, required: false },
        { name: "registrationStatus", label: "Registration status", value: student.registrationStatus, required: false }
      ],
      {},
      function () { return false; });
  }

  async function deactivateStudent(student) {
    EHSA.confirmDelete("Deactivate " + student.fullName + " (" + student.rollNumber + ")?",
      async function () {
        try {
          await api("/api/admin/students/" + student.id + "/status", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ accountStatus: "INACTIVE" })
          });
          EHSA.toast("Student account deactivated.");
          await Promise.all([loadStudents(), loadStats()]);
        } catch (error) {
          EHSA.toast(error.message, "error");
        }
      });
  }

  async function acceptStudentRegistration(student, button) {
    if (!window.confirm(
      "Accept the registration for " + student.fullName + " (" + student.rollNumber +
      ")? This enables the student's account. Submitted documents must be verified and secure account setup must be complete."
    )) return;
    button.disabled = true;
    try {
      const result = await api("/api/admin/registrations/" + student.id + "/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "APPROVE", reason: "" })
      });
      const smsStatus = result.sms && result.sms.status
        ? " SMS status: " + result.sms.status + "."
        : "";
      EHSA.toast("Registration accepted." + smsStatus);
      await Promise.all([loadStudents(), loadStats()]);
    } catch (error) {
      EHSA.toast(error.message, "error");
    } finally {
      button.disabled = false;
    }
  }

  search.addEventListener("input", function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { page = 1; loadStudents(); }, 250);
  });
  [branchFilter, semesterFilter, divisionFilter, academicYearFilter, statusFilter, registrationStatusFilter, sortFilter].forEach(function (control) {
    control.addEventListener("change", function () { page = 1; loadStudents(); });
  });
  document.getElementById("student-prev").addEventListener("click", function () {
    if (page > 1) { page -= 1; loadStudents(); }
  });
  document.getElementById("student-next").addEventListener("click", function () {
    if (page < totalPages) { page += 1; loadStudents(); }
  });
  document.getElementById("student-export-all").addEventListener("click", function () {
    window.location.href = "/api/admin/students/export.csv?scope=all";
  });
  document.getElementById("student-export-filtered").addEventListener("click", function () {
    const params = new URLSearchParams({
      scope: "filtered",
      branch: branchFilter.value,
      semester: semesterFilter.value,
      academic_year: academicYearFilter.value
    });
    window.location.href = "/api/admin/students/export.csv?" + params.toString();
  });
  document.getElementById("student-export-selected").addEventListener("click", function () {
    if (!selectedStudentIds.size) return;
    if (selectedStudentIds.size > 500) {
      EHSA.toast("Select no more than 500 students for one export.", "error");
      return;
    }
    const params = new URLSearchParams({
      scope: "selected",
      ids: Array.from(selectedStudentIds).join(",")
    });
    window.location.href = "/api/admin/students/export.csv?" + params.toString();
  });
  document.getElementById("student-select-all").addEventListener("change", function (event) {
    students.forEach(function (student) {
      if (event.target.checked) selectedStudentIds.add(student.id);
      else selectedStudentIds.delete(student.id);
    });
    render();
  });
  document.getElementById("students-table").addEventListener("change", function (event) {
    const checkbox = event.target.closest("[data-student-select]");
    if (!checkbox) return;
    const id = Number(checkbox.dataset.studentSelect);
    if (checkbox.checked) selectedStudentIds.add(id);
    else selectedStudentIds.delete(id);
    render();
  });
  async function handleImportSelection(input) {
    const file = input.files[0];
    if (!file) return;
    const extension = file.name.split(".").pop().toLowerCase();
    const allowedExtensions = input === pdfImportInput
      ? ["pdf"]
      : ["csv", "xls", "xlsx"];
    if (!allowedExtensions.includes(extension)) {
      EHSA.toast(input === pdfImportInput
        ? "Choose a PDF file."
        : "Choose an Excel (.xlsx or .xls) or CSV file.", "error");
      input.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      EHSA.toast("Student import files must be 5 MB or smaller.", "error");
      input.value = "";
      return;
    }
    selectedImportFile = file;
    importPreview = null;
    importPanel.classList.remove("hidden");
    document.getElementById("student-import-file-summary").textContent =
      file.name + " · " + formatFileSize(file.size) + " · Reading file…";
    try {
      await loadImportPreview(null);
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }
  importInput.addEventListener("change", function () {
    handleImportSelection(importInput);
  });
  pdfImportInput.addEventListener("change", function () {
    handleImportSelection(pdfImportInput);
  });
  document.getElementById("student-import-refresh").addEventListener("click", async function () {
    if (!selectedImportFile) return;
    const mapping = {};
    importMapping.querySelectorAll("[data-import-map]").forEach(function (select) {
      mapping[select.dataset.importMap] = select.value === "" ? null : Number(select.value);
    });
    try {
      await loadImportPreview(mapping);
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  });
  importCommit.addEventListener("click", async function () {
    if (!importPreview || !window.confirm(
      "Import valid rows? Existing student records will not be overwritten. " +
      "Imported student logins will stay pending and inactive."
    )) return;
    importCommit.disabled = true;
    try {
      const result = await api("/api/admin/students/import/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          previewToken: importPreview.previewToken,
          rows: importRowPayload()
        })
      });
      EHSA.toast(
        result.imported + " imported · " + result.duplicates +
        " duplicates skipped · " + result.failed + " failed."
      );
      selectedImportFile = null;
      importPreview = null;
      importInput.value = "";
      pdfImportInput.value = "";
      importPanel.classList.add("hidden");
      await Promise.all([loadStudents(), loadStats(), loadImportHistory()]);
    } catch (error) {
      EHSA.toast(error.message, "error");
      importCommit.disabled = false;
    }
  });
  document.getElementById("student-import-close").addEventListener("click", function () {
    selectedImportFile = null;
    importPreview = null;
    importInput.value = "";
    pdfImportInput.value = "";
    importPanel.classList.add("hidden");
  });
  document.addEventListener("click", function (event) {
    const view = event.target.closest("[data-student-view]");
    const edit = event.target.closest("[data-student-edit]");
    const deactivate = event.target.closest("[data-student-deactivate]");
    const approve = event.target.closest("[data-student-approve]");
    const importEdit = event.target.closest("[data-import-edit]");
    const importToggle = event.target.closest("[data-import-toggle]");
    if (view) viewStudent(students.find(function (student) { return student.id === Number(view.dataset.studentView); }));
    if (edit) openStudentForm(students.find(function (student) { return student.id === Number(edit.dataset.studentEdit); }));
    if (deactivate) deactivateStudent(students.find(function (student) { return student.id === Number(deactivate.dataset.studentDeactivate); }));
    if (approve) acceptStudentRegistration(
      students.find(function (student) { return student.id === Number(approve.dataset.studentApprove); }),
      approve
    );
    if (importEdit) editImportRow(Number(importEdit.dataset.importEdit));
    if (importToggle && importPreview) {
      const row = importPreview.rows.find(function (item) {
        return item.sourceRow === Number(importToggle.dataset.importToggle);
      });
      if (row) {
        row.include = !row.include;
        renderImportRows();
      }
    }
  });
  window.addEventListener("ehsa:open-student", function () { openStudentForm(); });
  loadBranches();
  loadStats();
  loadStudents();
  loadImportHistory();
})();
