(function () {
  "use strict";
  if (document.body.dataset.page !== "attendance" || !window.EHSA) return;

  const examSelect = document.getElementById("attendance-exam");
  const table = document.getElementById("attendance-table");
  let attendanceItems = [];

  async function api(path, options) {
    const response = await fetch(path, Object.assign({
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    }, options || {}));
    const payload = await response.json().catch(function () { return {}; });
    if (response.status === 401) location.replace("admin-login.html");
    if (!response.ok) throw new Error(payload.message || "Attendance request failed.");
    return payload;
  }

  async function loadExams() {
    const payload = await api("/api/admin/qr/exams");
    const exams = payload.items || [];
    examSelect.innerHTML = '<option value="">Select an examination</option>' +
      exams.map(function (exam) {
        return '<option value="' + window.EHSA.escapeHtml(exam.id) + '">' +
          window.EHSA.escapeHtml(exam.name + " · " + exam.date) + "</option>";
      }).join("");
    if (exams.length) {
      examSelect.value = exams[0].id;
      await loadAttendance();
    } else {
      table.innerHTML = '<tr><td colspan="5">No published seating plans are available.</td></tr>';
    }
  }

  function renderAttendance(items) {
    const search = document.getElementById("attendance-search").value.trim().toLowerCase();
    const filtered = items.filter(function (item) {
      const haystack = [
        item.studentId, item.fullName, item.rollNumber, item.department,
        item.semester, item.hall, item.seatNumber
      ].join(" ").toLowerCase();
      return haystack.indexOf(search) !== -1;
    });
    if (!filtered.length) {
      table.innerHTML = '<tr><td colspan="5">No students match this filter.</td></tr>';
      return;
    }
    table.innerHTML = filtered.map(function (item) {
      const status = item.attendanceStatus;
      return "<tr><td><strong>" + window.EHSA.escapeHtml(item.fullName) + "</strong><br><span class=\"muted\">" +
        window.EHSA.escapeHtml(item.studentId) + " · " + window.EHSA.escapeHtml(item.rollNumber) + "</span></td>" +
        "<td>" + window.EHSA.escapeHtml(item.department) + " · " +
        window.EHSA.escapeHtml(item.semester) + "</td>" +
        "<td>" + window.EHSA.escapeHtml(item.hall) + " · " +
        window.EHSA.escapeHtml(item.seatNumber) + "</td>" +
        "<td><span class=\"status-pill " + window.EHSA.escapeHtml(status.toLowerCase().replace(/_/g, "-")) +
        "\">" + window.EHSA.escapeHtml(status.replace(/_/g, " ")) + "</span></td>" +
        "<td><div class=\"attendance-actions\"><button class=\"button button-secondary\" type=\"button\" data-attendance-status=\"PRESENT\" data-student-id=\"" +
        window.EHSA.escapeHtml(item.studentId) + "\">Present</button><button class=\"button button-secondary\" type=\"button\" data-attendance-status=\"ABSENT\" data-student-id=\"" +
        window.EHSA.escapeHtml(item.studentId) + "\">Absent</button></div></td></tr>";
    }).join("");
  }

  async function loadAttendance() {
    if (!examSelect.value) return;
    table.innerHTML = '<tr><td colspan="5">Loading attendance…</td></tr>';
    try {
      const payload = await api("/api/admin/attendance?examId=" + encodeURIComponent(examSelect.value));
      attendanceItems = payload.items || [];
      document.getElementById("attendance-total").textContent = payload.total;
      document.getElementById("attendance-present").textContent = payload.present;
      document.getElementById("attendance-absent").textContent = payload.absent;
      document.getElementById("attendance-not-marked").textContent = payload.notMarked;
      renderAttendance(attendanceItems);
    } catch (error) {
      table.innerHTML = '<tr><td colspan="5">Attendance could not be loaded.</td></tr>';
      window.EHSA.toast(error.message, "error");
    }
  }

  async function updateAttendance(studentId, status) {
    try {
      await api("/api/admin/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          examId: examSelect.value,
          studentId: studentId,
          status: status
        })
      });
      window.EHSA.toast("Attendance marked " + status.toLowerCase() + ".");
      await loadAttendance();
    } catch (error) {
      window.EHSA.toast(error.message, "error");
    }
  }

  document.getElementById("attendance-search").addEventListener("input", function () {
    renderAttendance(attendanceItems);
  });
  examSelect.addEventListener("change", loadAttendance);
  document.getElementById("attendance-export").addEventListener("click", function () {
    if (!examSelect.value) {
      window.EHSA.toast("Choose an examination to export its attendance.", "error");
      return;
    }
    window.location.assign("/api/admin/attendance/export.csv?examId=" +
      encodeURIComponent(examSelect.value));
  });
  table.addEventListener("click", function (event) {
    const button = event.target.closest("[data-attendance-status]");
    if (button) updateAttendance(button.dataset.studentId, button.dataset.attendanceStatus);
  });
  loadExams().catch(function (error) {
    table.innerHTML = '<tr><td colspan="5">Examination data is unavailable.</td></tr>';
    window.EHSA.toast(error.message, "error");
  });
})();
