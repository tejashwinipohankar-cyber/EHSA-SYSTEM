(function () {
  "use strict";
  if (document.body.dataset.page !== "invigilators" || !window.EHSA) return;
  const EHSA = window.EHSA;
  const search = document.getElementById("invigilator-search");
  const table = document.getElementById("invigilators-table");
  const empty = document.getElementById("invigilators-empty");
  let invigilators = [];

  async function api(path, options) {
    const response = await fetch(path, Object.assign({
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    }, options || {}));
    const payload = response.status === 204 ? {} : await response.json().catch(function () { return {}; });
    if (response.status === 401) location.replace("admin-login.html");
    if (!response.ok) throw new Error(payload.message || "Invigilator request failed.");
    return payload;
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const rows = invigilators.filter(function (item) {
      return [item.employeeId, item.name, item.department, item.contact]
        .join(" ").toLowerCase().includes(query);
    });
    table.innerHTML = rows.map(function (item) {
      const duty = item.assignments && item.assignments.length
        ? item.assignments.map(function (assignment) {
          return EHSA.escapeHtml(assignment.room_id) + " · " +
            EHSA.escapeHtml(assignment.exam_name);
        }).join("<br>")
        : "Unassigned";
      return "<tr>" +
        "<td><strong>" + EHSA.escapeHtml(item.name) + "</strong><span class=\"cell-sub\">" +
        EHSA.escapeHtml(item.department) + "</span></td>" +
        "<td>" + EHSA.escapeHtml(item.employeeId) + "</td>" +
        "<td>" + EHSA.escapeHtml(item.department) + "</td>" +
        "<td>" + EHSA.escapeHtml(item.contact) + "</td>" +
        "<td>" + duty + "</td>" +
        "<td><div class=\"row-actions\"><button class=\"row-action\" type=\"button\" data-invigilator-edit=\"" +
        EHSA.escapeHtml(item.employeeId) + "\" aria-label=\"Edit invigilator\"><i class=\"fa-solid fa-pen\"></i></button>" +
        "<button class=\"row-action\" type=\"button\" data-invigilator-assign=\"" +
        EHSA.escapeHtml(item.employeeId) + "\" aria-label=\"Assign duty\"><i class=\"fa-solid fa-clipboard-check\"></i></button></div></td></tr>";
    }).join("");
    empty.classList.toggle("hidden", rows.length > 0);
  }

  async function load() {
    try {
      const result = await api("/api/admin/invigilators");
      invigilators = result.items || [];
      render();
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  function openForm(record) {
    EHSA.modal(record ? "Edit invigilator" : "Add invigilator",
      "Invigilator records are saved in the EHSA database.",
      [
        { name: "employeeId", label: "Employee ID", placeholder: "e.g. EMP-1042" },
        { name: "name", label: "Full name", placeholder: "Staff member name", full: true },
        { name: "department", label: "Department", placeholder: "Department" },
        { name: "contact", label: "Contact information", placeholder: "Email or phone", full: true }
      ],
      record || {},
      async function (values) {
        try {
          await api(record ? "/api/admin/invigilators/" + encodeURIComponent(record.employeeId) : "/api/admin/invigilators", {
            method: record ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(values)
          });
          EHSA.toast(record ? "Invigilator updated." : "Invigilator added.");
          await load();
        } catch (error) {
          EHSA.toast(error.message, "error");
          return false;
        }
      });
  }

  async function openAssignment(employeeId) {
    try {
      const exams = await api("/api/admin/exams");
      const rooms = await api("/api/admin/rooms");
      EHSA.modal("Assign examination duty",
        "Overlapping invigilator assignments are blocked by the server.",
        [
          {
            name: "examId",
            label: "Examination",
            type: "select",
            options: (exams.items || []).filter(function (exam) {
              return String(exam.status).toLowerCase() !== "cancelled";
            }).map(function (exam) { return exam.id; })
          },
          {
            name: "roomId",
            label: "Hall",
            type: "select",
            options: (rooms.items || []).filter(function (room) {
              return room.isActive;
            }).map(function (room) { return room.roomCode; })
          }
        ],
        {},
        async function (values) {
          try {
            await api("/api/admin/invigilators/" + encodeURIComponent(employeeId) + "/assign", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(values)
            });
            EHSA.toast("Hall duty assigned.");
            await load();
          } catch (error) {
            EHSA.toast(error.message, "error");
            return false;
          }
        });
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  search.addEventListener("input", render);
  document.addEventListener("click", function (event) {
    const edit = event.target.closest("[data-invigilator-edit]");
    const assign = event.target.closest("[data-invigilator-assign]");
    if (edit) openForm(invigilators.find(function (item) { return item.employeeId === edit.dataset.invigilatorEdit; }));
    if (assign) openAssignment(assign.dataset.invigilatorAssign);
  });
  window.addEventListener("ehsa:open-invigilator", function () { openForm(); });
  load();
})();
