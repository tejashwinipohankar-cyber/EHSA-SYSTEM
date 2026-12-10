(function () {
  "use strict";
  if (!window.EHSA) return;
  const EHSA = window.EHSA;

  if (document.body.dataset.page === "admin-dashboard") {
    const statNodes = Array.from(document.querySelectorAll("[data-dashboard-stat]"));
    const message = document.getElementById("dashboard-message");
    const status = document.getElementById("dashboard-data-status");
    const updated = document.getElementById("dashboard-updated");
    const refresh = document.getElementById("dashboard-refresh");

    async function loadDatabaseStats() {
      refresh.disabled = true;
      status.textContent = "Loading";
      updated.textContent = "Requesting current database totals…";
      message.classList.add("hidden");
      try {
        const response = await fetch("../api/admin/dashboard/stats", {
          credentials: "same-origin",
          cache: "no-store",
          headers: { Accept: "application/json" }
        });
        const result = await response.json().catch(function () { return {}; });
        if (!response.ok) {
          throw new Error(typeof result.message === "string"
            ? result.message
            : "Dashboard statistics could not be loaded.");
        }

        statNodes.forEach(function (node) {
          const value = result[node.dataset.dashboardStat];
          node.textContent = value === null || value === undefined
            ? "—"
            : new Intl.NumberFormat("en").format(value);
        });
        const unavailable = statNodes.some(function (node) {
          return result[node.dataset.dashboardStat] === null;
        });
        status.textContent = unavailable ? "Partial access" : "Connected";
        status.className = "status-pill " + (unavailable ? "in-progress" : "completed");
        updated.textContent = "Last updated " + new Intl.DateTimeFormat("en", {
          dateStyle: "medium",
          timeStyle: "short"
        }).format(new Date());
        if (unavailable) {
          message.textContent = "Some totals are hidden because your Co-Admin role does not have permission to those modules.";
          message.classList.remove("hidden");
        }
      } catch (error) {
        statNodes.forEach(function (node) { node.textContent = "—"; });
        status.textContent = "Unavailable";
        status.className = "status-pill status-error";
        updated.textContent = "Statistics could not be verified.";
        message.textContent = error.message || "Dashboard statistics are unavailable. Check that the Node and Flask services are running.";
        message.classList.remove("hidden");
      } finally {
        refresh.disabled = false;
      }
    }

    refresh.addEventListener("click", loadDatabaseStats);
    loadDatabaseStats();
    return;
  }

  if (document.body.dataset.page !== "dashboard") return;

  function render() {
    const greeting = document.querySelector("[data-greeting]");
    if (greeting) {
      const hour = new Date().getHours();
      greeting.textContent = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
    }
    const exams = EHSA.read("exams");
    const rooms = EHSA.read("rooms");
    const students = EHSA.read("students");
    const recent = document.getElementById("recent-exams");
    const schedule = document.getElementById("upcoming-schedule");
    const utilization = document.getElementById("room-utilization");
    if (recent) {
      recent.innerHTML = exams.slice(0, 4).map(function (exam) {
        return "<tr><td><span class=\"exam-name\">" + EHSA.escapeHtml(exam.name) + "</span><span class=\"exam-code\">" + EHSA.escapeHtml(exam.id) + "</span></td><td>" + EHSA.dateLabel(exam.date, { month: "short", day: "numeric" }) + "</td><td>" + EHSA.escapeHtml(exam.branch) + "</td><td><span class=\"status-pill " + EHSA.statusClass(exam.status) + "\">" + EHSA.escapeHtml(exam.status) + "</span></td></tr>";
      }).join("");
    }
    if (schedule) {
      const upcoming = exams.filter(function (exam) { return exam.status !== "Completed"; }).slice(0, 3);
      schedule.innerHTML = upcoming.map(function (exam) {
        const date = new Date(exam.date + "T12:00:00");
        return '<div class="schedule-item"><div class="schedule-date">' + new Intl.DateTimeFormat("en", { month: "short" }).format(date) + "<strong>" + String(date.getDate()).padStart(2, "0") + '</strong></div><div class="schedule-info"><strong>' + EHSA.escapeHtml(exam.name) + "</strong><span>" + EHSA.escapeHtml(exam.branch) + " · Semester " + EHSA.escapeHtml(exam.semester) + '</span></div><span class="schedule-time">' + EHSA.escapeHtml(exam.start) + "</span></div>";
      }).join("") || '<p class="muted">No upcoming examinations scheduled.</p>';
    }
    if (utilization) {
      utilization.innerHTML = rooms.slice(0, 4).map(function (room) {
        const occupied = room.status === "Occupied";
        const percent = occupied ? 82 : Math.min(95, 48 + Number(room.capacity) % 42);
        return '<div class="utilization-row"><strong>' + EHSA.escapeHtml(room.id) + " · " + EHSA.escapeHtml(room.building) + '</strong><div class="utilization-track"><span style="width:' + percent + '%"></span></div><span>' + percent + "%</span></div>";
      }).join("");
    }
    const studentMetric = document.querySelector('[data-metric="students"]');
    const examMetric = document.querySelector('[data-metric="exams"]');
    const roomMetric = document.querySelector('[data-metric="rooms"]');
    if (studentMetric) studentMetric.textContent = new Intl.NumberFormat("en").format(students.length);
    if (examMetric) examMetric.textContent = String(exams.filter(function (item) { return item.status !== "Completed"; }).length);
    if (roomMetric) roomMetric.textContent = String(rooms.length);
    const seating = EHSA.read("seating");
    const capacity = rooms.reduce(function (sum, room) { return sum + Number(room.capacity || 0); }, 0);
    const allocatedMetric = document.querySelector('[data-metric="allocated"]');
    const capacityMetric = document.querySelector('[data-metric="capacity"]');
    const progress = document.querySelector('[data-metric="seat-progress"]');
    if (allocatedMetric) allocatedMetric.textContent = String(seating.length);
    if (capacityMetric) capacityMetric.textContent = String(capacity);
    if (progress) progress.style.width = (capacity ? Math.min(100, seating.length / capacity * 100) : 0) + "%";
  }
  render();
  window.addEventListener("ehsa:data-changed", render);
})();
