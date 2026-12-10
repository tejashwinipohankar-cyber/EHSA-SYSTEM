(function () {
  "use strict";
  if (document.body.dataset.page !== "reports" || !window.EHSA) return;
  const EHSA = window.EHSA;

  async function api(path) {
    const response = await fetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    });
    const payload = await response.json().catch(function () { return {}; });
    if (response.status === 401) location.replace("admin-login.html");
    if (!response.ok) throw new Error(payload.message || "Report could not be loaded.");
    return payload;
  }

  async function loadSummary() {
    try {
      const summary = await api("/api/admin/reports/summary");
      document.getElementById("report-students").textContent =
        summary.students == null ? "—" : summary.students;
      document.getElementById("report-exams").textContent = summary.examinations;
      document.getElementById("report-rooms").textContent = summary.rooms;
      document.getElementById("report-seats").textContent = summary.allocations;
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  document.addEventListener("click", async function (event) {
    const button = event.target.closest("[data-report]");
    if (!button) return;
    const key = button.dataset.report;
    try {
      let rows = [["Report"]];
      if (key === "exams") {
        const result = await api("/api/admin/exams");
        rows = [["Exam", "Subject", "Date", "Start", "End", "Branch", "Semester", "Status"]]
          .concat((result.items || []).map(function (item) {
            return [item.name, item.subject, item.examDate, item.startTime, item.endTime, item.branch, item.semester, item.status];
          }));
      } else if (key === "rooms") {
        const result = await api("/api/admin/rooms");
        rows = [["Hall", "Building", "Floor", "Rows", "Benches per row", "Capacity", "Accessible", "Status"]]
          .concat((result.items || []).map(function (item) {
            return [item.roomCode, item.building, item.floor, item.rows, item.benchesPerRow, item.capacity, item.accessibleSeats, item.status];
          }));
      } else if (key === "seating") {
        const result = await api("/api/admin/seating/plans");
        rows = [["Plan", "Exam", "Version", "Status", "Seat", "Student", "Hall"]];
        (result.items || []).forEach(function (plan) {
          (plan.allocations || []).forEach(function (allocation) {
            rows.push([plan.id, plan.examName, plan.version, plan.status, allocation.seatNumber, allocation.studentId, allocation.roomId]);
          });
        });
      } else if (key === "students") {
        window.location.href = "/api/admin/students/export.csv?scope=all";
        return;
      }
      EHSA.downloadCsv("ehsa-" + key + "-report.csv", rows);
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  });
  loadSummary();
})();
