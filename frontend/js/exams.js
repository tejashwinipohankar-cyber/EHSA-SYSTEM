(function () {
  "use strict";
  if (document.body.dataset.page !== "exams" || !window.EHSA) return;
  const EHSA = window.EHSA;
  const search = document.getElementById("exam-search");
  const filter = document.getElementById("exam-status-filter");
  const tbody = document.getElementById("exams-table");
  const empty = document.getElementById("exams-empty");
  let exams = [];

  async function api(path, options) {
    const response = await fetch(path, Object.assign({
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    }, options || {}));
    const payload = response.status === 204 ? {} : await response.json().catch(function () { return {}; });
    if (response.status === 401) location.replace("admin-login.html");
    if (!response.ok) throw new Error(payload.message || "Examination request failed.");
    return payload;
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const rows = exams.filter(function (exam) {
      const matchesStatus = !filter.value ||
        String(exam.status).toLowerCase() === filter.value.toLowerCase();
      return matchesStatus && [exam.id, exam.name, exam.subject, exam.branch, exam.academicYear]
        .join(" ").toLowerCase().includes(query);
    });
    tbody.innerHTML = rows.map(function (exam) {
      return "<tr>" +
        "<td><span class=\"exam-name\">" + EHSA.escapeHtml(exam.name) + "</span>" +
        "<span class=\"exam-code\">" + EHSA.escapeHtml(exam.id) + " · " + EHSA.escapeHtml(exam.subject) +
        " · " + EHSA.escapeHtml(exam.maximumMarks) + " marks</span></td>" +
        "<td>" + EHSA.escapeHtml(exam.examDate || exam.date || "Date not set") + "<span class=\"cell-sub\">" +
        EHSA.escapeHtml(exam.startTime || exam.start) + " – " + EHSA.escapeHtml(exam.endTime || exam.end) + "</span></td>" +
        "<td>" + EHSA.escapeHtml(exam.branch) + "</td>" +
        "<td>Semester " + EHSA.escapeHtml(exam.semester) + "</td>" +
        "<td><span class=\"status-pill " + EHSA.statusClass(exam.status) + "\">" +
        EHSA.escapeHtml(exam.status) + "</span></td>" +
        "<td><div class=\"row-actions\"><button class=\"row-action\" type=\"button\" data-exam-edit=\"" +
        EHSA.escapeHtml(exam.id) + "\" aria-label=\"Edit examination\"><i class=\"fa-solid fa-pen\"></i></button>" +
        "<button class=\"row-action delete\" type=\"button\" data-exam-delete=\"" +
        EHSA.escapeHtml(exam.id) + "\" aria-label=\"Delete examination\"><i class=\"fa-regular fa-trash-can\"></i></button></div></td></tr>";
    }).join("");
    empty.classList.toggle("hidden", rows.length > 0);
    document.getElementById("exam-count").textContent =
      exams.filter(function (exam) { return ["Published", "Scheduled"].includes(exam.status); }).length;
    document.getElementById("exam-active-count").textContent =
      exams.filter(function (exam) { return String(exam.status).toLowerCase() === "in progress"; }).length;
    document.getElementById("exam-completed-count").textContent =
      exams.filter(function (exam) { return String(exam.status).toLowerCase() === "completed"; }).length;
  }

  async function loadExams() {
    try {
      const result = await api("/api/admin/exams");
      exams = result.items || [];
      render();
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  function defaultSeatingMode(examType) {
    return ["SEMESTER", "END_SEMESTER"].includes(examType) ? "SINGLE" : "PAIRED";
  }

  function openExamForm(record) {
    const editing = Boolean(record);
    const formValues = Object.assign({
      examType: "SESSIONAL",
      seatingMode: "PAIRED",
      academicYear: "2026-27",
      session: "MORNING",
      startTime: "10:00",
      endTime: "12:00",
      maximumMarks: 10,
      status: "Draft"
    }, record || {});
    if (!record || !record.seatingMode) {
      formValues.seatingMode = defaultSeatingMode(formValues.examType);
    }
    EHSA.modal(editing ? "Edit examination" : "Create examination",
      "Examination records are saved in the EHSA database.",
      [
        { name: "name", label: "Examination name", full: true, placeholder: "e.g. End-Semester Examination" },
        { name: "subject", label: "Subject", placeholder: "Subject name" },
        { name: "subjectCode", label: "Subject code", placeholder: "e.g. CS501", required: false },
        { name: "maximumMarks", label: "Maximum marks", type: "number", min: 1, max: 10000 },
        { name: "examDate", label: "Examination date", type: "date" },
        { name: "startTime", label: "Start time", type: "time" },
        { name: "endTime", label: "End time", type: "time" },
        { name: "reportingTime", label: "Reporting time", type: "time", required: false },
        { name: "branch", label: "Branch", type: "select", options: ["All", "CSE", "AIML", "IT", "DS", "ENTC", "EE", "ME", "CE"] },
        { name: "semester", label: "Semester", type: "select", options: ["1", "2", "3", "4", "5", "6", "7", "8"] },
        { name: "academicYear", label: "Academic year", placeholder: "2026-27" },
        { name: "examType", label: "Examination type", type: "select",
          options: ["SESSIONAL", "SESSIONAL_1", "SESSIONAL_2", "SEMESTER", "END_SEMESTER"] },
        { name: "seatingMode", label: "Seating mode", type: "select",
          options: ["PAIRED", "SINGLE"] },
        { name: "session", label: "Session", type: "select", options: ["MORNING", "AFTERNOON", "EVENING"] },
        { name: "status", label: "Status", type: "select", options: ["Draft", "Published", "Completed", "Cancelled"] }
      ],
      formValues,
      async function (values) {
        values.semester = Number(values.semester);
        if (values.endTime <= values.startTime) {
          EHSA.toast("End time must be later than start time.", "error");
          return false;
        }
        try {
          await api(editing ? "/api/admin/exams/" + encodeURIComponent(record.id) : "/api/admin/exams", {
            method: editing ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(values)
          });
          EHSA.toast(editing ? "Examination updated." : "Examination created.");
          await loadExams();
        } catch (error) {
          EHSA.toast(error.message, "error");
          return false;
        }
      });
    const examType = document.querySelector('#modal-root select[name="examType"]');
    const seatingMode = document.querySelector('#modal-root select[name="seatingMode"]');
    let modeExplicitlyChanged = false;
    if (examType && seatingMode) {
      seatingMode.addEventListener("change", function () { modeExplicitlyChanged = true; });
      examType.addEventListener("change", function () {
        if (!modeExplicitlyChanged) seatingMode.value = defaultSeatingMode(examType.value);
      });
    }
  }

  search.addEventListener("input", render);
  filter.addEventListener("change", render);
  document.addEventListener("click", function (event) {
    const edit = event.target.closest("[data-exam-edit]");
    const remove = event.target.closest("[data-exam-delete]");
    if (edit) openExamForm(exams.find(function (exam) { return exam.id === edit.dataset.examEdit; }));
    if (remove) {
      const record = exams.find(function (exam) { return exam.id === remove.dataset.examDelete; });
      if (!record) return;
      EHSA.confirmDelete("Delete examination " + record.name + "?", async function () {
        try {
          await api("/api/admin/exams/" + encodeURIComponent(record.id), { method: "DELETE" });
          EHSA.toast("Examination deleted.");
          await loadExams();
        } catch (error) {
          EHSA.toast(error.message, "error");
        }
      });
    }
  });
  window.addEventListener("ehsa:open-exam", function () { openExamForm(); });
  window.addEventListener("ehsa:assign-exam-halls", async function () {
    try {
      const examResult = await api("/api/admin/exams");
      const roomResult = await api("/api/admin/rooms");
      const roomOptions = (roomResult.items || []).filter(function (room) { return room.isActive; });
      EHSA.modal("Assign examination halls",
        "Enter hall codes separated by commas. Available capacities are shown below.",
        [
          { name: "examId", label: "Examination", type: "select",
            options: (examResult.items || []).map(function (exam) { return exam.id; }) },
          { name: "roomIds", label: "Hall codes", full: true,
            placeholder: "GF 01, GF 02, FF 01" },
          { name: "capacityHelp", label: "Hall capacities", full: true,
            value: roomOptions.map(function (room) {
              return room.roomCode + " (" + room.capacity + " seats)";
            }).join(", "), required: false }
        ],
        {},
        async function (values) {
          const roomIds = values.roomIds.split(",").map(function (id) { return id.trim(); }).filter(Boolean);
          if (!roomIds.length) {
            EHSA.toast("Select at least one hall.", "error");
            return false;
          }
          try {
            await api("/api/admin/exams/" + encodeURIComponent(values.examId) + "/halls", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ roomIds: roomIds })
            });
            EHSA.toast("Examination halls assigned.");
          } catch (error) {
            EHSA.toast(error.message, "error");
            return false;
          }
        });
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  });
  loadExams();
})();
