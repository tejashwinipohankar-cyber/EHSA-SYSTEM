(function () {
  "use strict";

  const localHosts = ["localhost", "127.0.0.1", "[::1]"];
  if (location.protocol === "http:" &&
      localHosts.includes(location.hostname) &&
      location.port === "5500") {
    const destination = new URL(location.href);
    destination.port = "3000";
    location.replace(destination.href);
    return;
  }

  const page = document.body.dataset.page || "dashboard";
  const isNested = location.pathname.toLowerCase().includes("/pages/");
  const base = isNested ? "../" : "";
  let currentAdmin = null;
  const storeKeys = {
    students: "ehsa.students",
    exams: "ehsa.exams",
    rooms: "ehsa.rooms",
    invigilators: "ehsa.invigilators",
    seating: "ehsa.seating"
  };
  const seed = {
    students: [
      { id: "STU-2024-001", name: "Aarav Sharma", email: "aarav.sharma@university.edu", branch: "Computer Science", semester: "6" },
      { id: "STU-2024-002", name: "Ananya Iyer", email: "ananya.iyer@university.edu", branch: "Electronics", semester: "4" },
      { id: "STU-2024-003", name: "Rohan Mehta", email: "rohan.mehta@university.edu", branch: "Computer Science", semester: "6" },
      { id: "STU-2024-004", name: "Priya Nair", email: "priya.nair@university.edu", branch: "Mechanical", semester: "2" },
      { id: "STU-2024-005", name: "Kabir Patel", email: "kabir.patel@university.edu", branch: "Civil", semester: "4" },
      { id: "STU-2024-006", name: "Diya Kulkarni", email: "diya.kulkarni@university.edu", branch: "Computer Science", semester: "6" },
      { id: "STU-2024-007", name: "Ishaan Rao", email: "ishaan.rao@university.edu", branch: "Electronics", semester: "4" },
      { id: "STU-2024-008", name: "Meera Joshi", email: "meera.joshi@university.edu", branch: "Mechanical", semester: "2" }
    ],
    exams: [
      { id: "EX-2026-014", name: "Data Structures & Algorithms", subject: "Data Structures", date: "2026-12-12", start: "09:00", end: "12:00", branch: "Computer Science", semester: "6", status: "Scheduled" },
      { id: "EX-2026-013", name: "Digital Electronics", subject: "Digital Electronics", date: "2026-12-10", start: "13:00", end: "16:00", branch: "Electronics", semester: "4", status: "Scheduled" },
      { id: "EX-2026-012", name: "Engineering Mathematics III", subject: "Engineering Mathematics III", date: "2026-12-08", start: "09:00", end: "12:00", branch: "Computer Science", semester: "6", status: "Scheduled" },
      { id: "EX-2026-011", name: "Thermodynamics", subject: "Thermodynamics", date: "2026-11-28", start: "13:00", end: "16:00", branch: "Mechanical", semester: "2", status: "Completed" },
      { id: "EX-2026-010", name: "Structural Analysis", subject: "Structural Analysis", date: "2026-11-26", start: "09:00", end: "12:00", branch: "Civil", semester: "4", status: "Completed" }
    ],
    rooms: [
      { id: "A-101", building: "North Block", floor: "1", rows: "5", columns: "8", capacity: 40, status: "Available" },
      { id: "A-203", building: "North Block", floor: "2", rows: "6", columns: "8", capacity: 48, status: "Occupied" },
      { id: "B-105", building: "West Wing", floor: "1", rows: "5", columns: "10", capacity: 50, status: "Available" },
      { id: "C-302", building: "Science Block", floor: "3", rows: "6", columns: "10", capacity: 60, status: "Available" }
    ],
    invigilators: [
      { id: "EMP-1042", name: "Dr. Neha Kapoor", department: "Computer Science", contact: "neha.kapoor@university.edu", exam: "Data Structures & Algorithms", room: "A-101" },
      { id: "EMP-1087", name: "Prof. Vikram Shah", department: "Mathematics", contact: "+91 98765 43210", exam: "Engineering Mathematics III", room: "B-105" },
      { id: "EMP-1121", name: "Dr. Sana Thomas", department: "Electronics", contact: "sana.thomas@university.edu", exam: "Digital Electronics", room: "A-203" }
    ],
    seating: []
  };
  const nav = [
    { id: "admin-dashboard", label: "Dashboard", icon: "fa-chart-pie", href: base + "pages/admin-dashboard.html" },
    { id: "students", label: "Students", icon: "fa-user-graduate", href: base + "pages/students.html", module: "students" },
    { id: "registrations", label: "Registrations", icon: "fa-user-check", href: base + "pages/registrations.html", module: "registrations" },
    { id: "exams", label: "Examinations", icon: "fa-calendar-days", href: base + "pages/exams.html", module: "exams" },
    { id: "rooms", label: "Rooms", icon: "fa-door-open", href: base + "pages/rooms.html", module: "rooms" },
    { id: "seating", label: "Seating arrangement", icon: "fa-table-cells-large", href: base + "pages/seating.html", module: "seating" },
    { id: "qr-verification", label: "QR verification", icon: "fa-qrcode", href: base + "pages/qr-verification.html", module: "seating" },
    { id: "attendance", label: "Attendance", icon: "fa-clipboard-check", href: base + "pages/attendance.html", module: "seating" },
    { id: "invigilators", label: "Invigilators", icon: "fa-people-group", href: base + "pages/invigilators.html", module: "invigilators" },
    { id: "reports", label: "Reports", icon: "fa-chart-column", href: base + "pages/reports.html", module: "reports" },
    { id: "notices", label: "Notices", icon: "fa-bullhorn", href: base + "pages/admin-notices.html", module: "reports" },
    { id: "activity", label: "Activity log", icon: "fa-clock-rotate-left", href: base + "pages/admin-activity-log.html", module: "reports" },
    { id: "co-admins", label: "Co-Admin management", icon: "fa-user-shield", href: base + "pages/co-admins.html", mainOnly: true }
  ];

  function read(key) {
    try {
      const value = localStorage.getItem(storeKeys[key]);
      return value ? JSON.parse(value) : seed[key].map(function (item) { return Object.assign({}, item); });
    } catch (error) {
      console.error("Could not read EHSA demo data:", error);
      return seed[key] ? seed[key].map(function (item) { return Object.assign({}, item); }) : [];
    }
  }
  function write(key, data) {
    try {
      localStorage.setItem(storeKeys[key], JSON.stringify(data));
      return true;
    } catch (error) {
      console.error("Could not save EHSA demo data:", error);
      toast("Could not save data in this browser. Check available storage.", "error");
      return false;
    }
  }
  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }
  function dateLabel(date, options) {
    if (!date) return "—";
    const parsed = new Date(date + "T12:00:00");
    if (Number.isNaN(parsed.getTime())) return escapeHtml(date);
    return new Intl.DateTimeFormat("en", options || { month: "short", day: "numeric", year: "numeric" }).format(parsed);
  }
  function statusClass(status) {
    return String(status || "").toLowerCase().replace(/\s+/g, "-");
  }
  function toast(message, type) {
    const root = document.getElementById("toast-root");
    if (!root) return;
    const el = document.createElement("div");
    el.className = "toast" + (type === "error" ? " error" : "");
    el.innerHTML = '<i class="fa-solid ' + (type === "error" ? "fa-circle-exclamation" : "fa-circle-check") + '"></i><span>' + escapeHtml(message) + "</span>";
    root.appendChild(el);
    window.setTimeout(function () { el.remove(); }, 3600);
  }
  function renderShell() {
    const sidebar = document.getElementById("sidebar");
    const topbar = document.getElementById("topbar");
    const shownNav = visibleNavigation();
    const name = escapeHtml(adminDisplayName());
    const initialsText = escapeHtml(adminInitials() || "EH");
    const accountLabel = currentAdmin && currentAdmin.role === "MAIN_ADMIN" ? "Main Admin" : "Co-Admin";
    const collegeName = currentAdmin && currentAdmin.collegeName
      ? currentAdmin.collegeName
      : "Examination operations";
    if (sidebar) {
      sidebar.innerHTML =
        '<a class="brand-lockup" href="' + base + 'index.html"><span class="brand-mark"><i class="fa-solid fa-graduation-cap"></i></span><span>EHSA<small>' + escapeHtml(collegeName) + '</small></span></a>' +
        '<nav class="sidebar-nav" aria-label="Main navigation"><span class="nav-caption">WORKSPACE</span>' +
        shownNav.map(function (item) {
          return '<a class="nav-link ' + (page === item.id ? "active" : "") + '" href="' + item.href + '"' + (page === item.id ? ' aria-current="page"' : "") + '><i class="fa-solid ' + item.icon + '"></i><span>' + item.label + "</span></a>";
        }).join("") + "</nav>" +
        '<div class="sidebar-bottom"><a class="nav-link" href="' + base + 'pages/admin-login.html" data-action="logout"><i class="fa-solid fa-arrow-right-from-bracket"></i><span>Log out</span></a>' +
        '<div class="sidebar-help"><i class="fa-regular fa-circle-question"></i><div><strong>Need a hand?</strong><span>Contact your institution’s examination office.</span></div></div><div class="user-profile"><div class="avatar">' + initialsText + '</div><div class="user-details"><strong>' + name + '</strong><span>' + accountLabel + '</span></div></div></div>';
    }
    if (topbar) {
        const current = shownNav.find(function (item) { return item.id === page; });
      topbar.innerHTML = '<div class="topbar-left"><button class="icon-button menu-toggle" data-action="toggle-sidebar" aria-label="Open navigation"><i class="fa-solid fa-bars"></i></button><div class="breadcrumb">Workspace <span> / </span> <strong>' + (current ? current.label : "Dashboard") + "</strong></div></div>" +
        '<div class="topbar-right"><a class="button button-secondary" href="' + base + 'index.html"><i class="fa-solid fa-arrow-left"></i> Return to home</a><span class="topbar-date">' + new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(new Date()) + '</span><span class="topbar-separator"></span><div class="topbar-user"><div class="avatar">' + initialsText + '</div><div><strong>' + name + '</strong><span>' + accountLabel + '</span></div></div></div>';
    }
  }

  async function loadAdminProfile() {
    try {
      const response = await fetch(base + "api/admin/auth/session", {
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      if (response.status === 401) {
        const returnTo = location.pathname + location.search;
        location.replace(base + "pages/admin-login.html?next=" + encodeURIComponent(returnTo));
        return;
      }
      if (!response.ok) throw new Error("EHSA could not verify the administrator profile.");
      const result = await response.json();
      currentAdmin = Object.assign({ permissions: [] }, result);
      if (!Array.isArray(currentAdmin.permissions)) currentAdmin.permissions = [];
      renderShell();
    } catch (error) {
      console.error("Could not load the administrator profile:", error);
      toast("Administrator profile could not be verified. Reload the page or contact your institution.", "error");
    }
  }
  function modal(title, description, fields, values, onSubmit) {
    const root = document.getElementById("modal-root");
    if (!root) return;
    const inputs = fields.map(function (field) {
      const value = values && values[field.name] != null ? values[field.name] : (field.value || "");
      let control;
      if (field.type === "select") {
        control = '<select name="' + field.name + '"' + (field.required === false ? "" : " required") + '>' +
          '<option value="">Select ' + field.label.toLowerCase() + "</option>" +
          field.options.map(function (option) { return '<option value="' + escapeHtml(option) + '"' + (String(value) === option ? " selected" : "") + ">" + escapeHtml(option) + "</option>"; }).join("") + "</select>";
      } else {
        control = '<input name="' + field.name + '" type="' + (field.type || "text") + '" value="' + escapeHtml(value) + '" placeholder="' + escapeHtml(field.placeholder || "") + '"' + (field.required === false ? "" : " required") + (field.min !== undefined ? ' min="' + field.min + '"' : "") + (field.max !== undefined ? ' max="' + field.max + '"' : "") + (field.step ? ' step="' + field.step + '"' : "") + ">";
      }
      return '<label class="' + (field.full ? "full-span" : "") + '">' + escapeHtml(field.label) + control + "</label>";
    }).join("");
    root.innerHTML = '<div class="modal-backdrop" data-modal-backdrop><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-header"><div><h2 id="modal-title">' + escapeHtml(title) + '</h2><p>' + escapeHtml(description) + '</p></div><button class="modal-close" type="button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark"></i></button></header><form class="modal-form">' + inputs + '<div class="form-actions full-span"><button class="button button-secondary" type="button" data-modal-close>Cancel</button><button class="button button-primary" type="submit">Save changes</button></div></form></section></div>';
    const form = root.querySelector("form");
    const submitButton = form.querySelector('button[type="submit"]');
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const result = Object.fromEntries(new FormData(form).entries());
      if (submitButton) submitButton.disabled = true;
      let submitted;
      try {
        submitted = await onSubmit(result);
      } catch (error) {
        console.error("EHSA modal action failed:", error);
        submitted = false;
      } finally {
        if (submitButton && document.body.contains(submitButton)) submitButton.disabled = false;
      }
      if (submitted === false) return;
      if (root.contains(form)) closeModal();
    });
    root.querySelectorAll("[data-modal-close]").forEach(function (button) { button.addEventListener("click", closeModal); });
    root.querySelector("[data-modal-backdrop]").addEventListener("click", function (event) {
      if (event.target === event.currentTarget) closeModal();
    });
    document.addEventListener("keydown", handleEscape);
    const first = root.querySelector("input, select");
    if (first) first.focus();
  }
  function handleEscape(event) {
    if (event.key === "Escape") closeModal();
  }
  function closeModal() {
    const root = document.getElementById("modal-root");
    if (root) root.innerHTML = "";
    document.removeEventListener("keydown", handleEscape);
  }
  function confirmDelete(message, onConfirm) {
    const root = document.getElementById("modal-root");
    if (!root) return;
    root.innerHTML = '<div class="modal-backdrop" data-modal-backdrop><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-header"><div><h2 id="modal-title">Confirm action</h2><p>Changes are saved to the EHSA database.</p></div><button class="modal-close" type="button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark"></i></button></header><p class="confirm-copy">' + escapeHtml(message) + '</p><div class="modal-confirm-actions"><button class="button button-secondary" data-modal-close>Cancel</button><button class="button button-danger" data-confirm-delete>Confirm</button></div></section></div>';
    root.querySelectorAll("[data-modal-close]").forEach(function (button) { button.addEventListener("click", closeModal); });
    const confirmButton = root.querySelector("[data-confirm-delete]");
    confirmButton.addEventListener("click", async function () {
      confirmButton.disabled = true;
      let confirmed;
      try {
        confirmed = await onConfirm();
      } catch (error) {
        console.error("EHSA confirm action failed:", error);
        confirmed = false;
      } finally {
        if (document.body.contains(confirmButton)) confirmButton.disabled = false;
      }
      if (confirmed !== false && root.contains(confirmButton)) closeModal();
    });
    root.querySelector("[data-modal-backdrop]").addEventListener("click", function (event) { if (event.target === event.currentTarget) closeModal(); });
    document.addEventListener("keydown", handleEscape);
  }
  function safeCsvCell(cell) {
    let text = String(cell == null ? "" : cell);
    if (/^[\s\r\n]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function downloadCsv(filename, rows) {
    if (!rows || !rows.length) {
      toast("There is no data available to export.", "error");
      return;
    }
    const csv = rows.map(function (row) {
      return row.map(safeCsvCell).join(",");
    }).join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
    toast("Report downloaded.");
  }
  function makeId(prefix) {
    return prefix + "-" + Date.now().toString(36).toUpperCase();
  }
  function toggleSidebar(open) {
    document.body.classList.toggle("sidebar-open", open == null ? !document.body.classList.contains("sidebar-open") : open);
  }

  function adminDisplayName() {
    if (!currentAdmin) return "Administrator";
    return currentAdmin.fullName || currentAdmin.email || "Administrator";
  }
  function adminInitials() {
    return adminDisplayName().split(/[\s@.]+/).filter(Boolean).slice(0, 2)
      .map(function (part) { return part[0]; }).join("").toUpperCase();
  }
  function visibleNavigation() {
    return nav.filter(function (item) {
      if (!currentAdmin) return true;
      if (item.mainOnly) return currentAdmin.role === "MAIN_ADMIN";
      return !item.module || currentAdmin.role === "MAIN_ADMIN" ||
        currentAdmin.permissions.includes(item.module);
    });
  }

  function openStudentForm(record) {
    const editing = Boolean(record);
    modal(editing ? "Edit student" : "Add student", "Student details are saved in this browser.", [
      { name: "id", label: "Student ID", placeholder: "e.g. STU-2025-009", full: true },
      { name: "name", label: "Full name", placeholder: "Enter full name" },
      { name: "email", label: "Email address", type: "email", placeholder: "student@university.edu" },
      { name: "branch", label: "Branch", type: "select", options: ["Computer Science", "Electronics", "Mechanical", "Civil"] },
      { name: "semester", label: "Semester", type: "select", options: ["1", "2", "3", "4", "5", "6", "7", "8"] }
    ], record, function (values) {
      const data = read("students");
      if (editing) {
        const index = data.findIndex(function (item) { return item.id === record.id; });
        if (index >= 0) data[index] = values;
      } else data.unshift(values);
      if (write("students", data)) {
        toast(editing ? "Student record updated." : "Student added.");
        window.dispatchEvent(new CustomEvent("ehsa:data-changed", { detail: { key: "students" } }));
      }
    });
  }
  function openExamForm(record) {
    const editing = Boolean(record);
    modal(editing ? "Edit examination" : "Create examination", "Set the examination schedule and academic group.", [
      { name: "name", label: "Examination name", placeholder: "e.g. Data Structures & Algorithms", full: true },
      { name: "subject", label: "Subject", placeholder: "Subject name" },
      { name: "date", label: "Date", type: "date" },
      { name: "start", label: "Start time", type: "time" },
      { name: "end", label: "End time", type: "time" },
      { name: "branch", label: "Branch", type: "select", options: ["Computer Science", "Electronics", "Mechanical", "Civil"] },
      { name: "semester", label: "Semester", type: "select", options: ["1", "2", "3", "4", "5", "6", "7", "8"] },
      { name: "status", label: "Status", type: "select", options: ["Scheduled", "In progress", "Completed"] }
    ], Object.assign({ status: "Scheduled" }, record || {}), function (values) {
      if (values.end <= values.start) { toast("End time must be later than start time.", "error"); return false; }
      const data = read("exams");
      if (editing) {
        const index = data.findIndex(function (item) { return item.id === record.id; });
        if (index >= 0) data[index] = Object.assign({ id: record.id }, values);
      } else data.unshift(Object.assign({ id: makeId("EX") }, values));
      if (write("exams", data)) {
        toast(editing ? "Examination updated." : "Examination created.");
        window.dispatchEvent(new CustomEvent("ehsa:data-changed", { detail: { key: "exams" } }));
      }
    });
  }
  function openRoomForm(record) {
    const editing = Boolean(record);
    modal(editing ? "Edit examination room" : "Add examination room", "Define the room’s location and seating layout.", [
      { name: "id", label: "Room number", placeholder: "e.g. A-104" },
      { name: "building", label: "Building", placeholder: "e.g. North Block" },
      { name: "floor", label: "Floor", type: "number", min: 0 },
      { name: "rows", label: "Number of rows", type: "number", min: 1 },
      { name: "columns", label: "Number of columns", type: "number", min: 1 },
      { name: "capacity", label: "Total seating capacity", type: "number", min: 1 },
      { name: "status", label: "Status", type: "select", options: ["Available", "Occupied"] }
    ], Object.assign({ status: "Available" }, record || {}), function (values) {
      values.capacity = Number(values.capacity);
      values.rows = String(values.rows);
      values.columns = String(values.columns);
      const data = read("rooms");
      if (editing) {
        const index = data.findIndex(function (item) { return item.id === record.id; });
        if (index >= 0) data[index] = values;
      } else data.unshift(values);
      if (write("rooms", data)) {
        toast(editing ? "Room updated." : "Examination room added.");
        window.dispatchEvent(new CustomEvent("ehsa:data-changed", { detail: { key: "rooms" } }));
      }
    });
  }
  function openInvigilatorForm(record) {
    const editing = Boolean(record);
    const exams = read("exams");
    const rooms = read("rooms");
    modal(editing ? "Edit invigilator" : "Add invigilator", "Add staff contact details and examination assignment.", [
      { name: "name", label: "Full name", placeholder: "e.g. Dr. Neha Kapoor", full: true },
      { name: "id", label: "Employee ID", placeholder: "e.g. EMP-1042" },
      { name: "department", label: "Department", placeholder: "e.g. Computer Science" },
      { name: "contact", label: "Contact information", placeholder: "Email or phone", full: true },
      { name: "exam", label: "Assigned examination", type: "select", options: exams.map(function (exam) { return exam.name; }), required: false },
      { name: "room", label: "Assigned room", type: "select", options: rooms.map(function (room) { return room.id; }), required: false }
    ], record, function (values) {
      const data = read("invigilators");
      if (editing) {
        const index = data.findIndex(function (item) { return item.id === record.id; });
        if (index >= 0) data[index] = values;
      } else data.unshift(values);
      if (write("invigilators", data)) {
        toast(editing ? "Invigilator updated." : "Invigilator added.");
        renderInvigilators();
      }
    });
  }
  function initials(name) {
    return String(name || "").split(/\s+/).filter(Boolean).slice(0, 2).map(function (part) { return part[0]; }).join("").toUpperCase();
  }
  function renderInvigilators(query) {
    const table = document.getElementById("invigilators-table");
    if (!table) return;
    const data = read("invigilators").filter(function (item) {
      return !query || [item.name, item.id, item.department, item.contact, item.exam, item.room].join(" ").toLowerCase().includes(query.toLowerCase());
    });
    table.innerHTML = data.map(function (item) {
      return '<tr><td><div class="student-cell"><span class="avatar">' + escapeHtml(initials(item.name)) + '</span><span><strong>' + escapeHtml(item.name) + '</strong><small>' + escapeHtml(item.department) + '</small></span></div></td><td>' + escapeHtml(item.id) + '</td><td>' + escapeHtml(item.department) + '</td><td>' + escapeHtml(item.contact) + '</td><td>' + escapeHtml(item.exam || "Unassigned") + '<span class="cell-sub">' + escapeHtml(item.room || "No room assigned") + '</span></td><td><div class="row-actions"><button class="row-action" data-invigilator-edit="' + escapeHtml(item.id) + '" aria-label="Edit invigilator"><i class="fa-solid fa-pen"></i></button><button class="row-action delete" data-invigilator-delete="' + escapeHtml(item.id) + '" aria-label="Delete invigilator"><i class="fa-regular fa-trash-can"></i></button></div></td></tr>';
    }).join("");
    const empty = document.getElementById("invigilators-empty");
    if (empty) empty.classList.toggle("hidden", data.length > 0);
  }
  function initInvigilators() {
    renderInvigilators();
    const search = document.getElementById("invigilator-search");
    if (search) search.addEventListener("input", function () { renderInvigilators(search.value.trim()); });
    document.addEventListener("click", function (event) {
      const edit = event.target.closest("[data-invigilator-edit]");
      const remove = event.target.closest("[data-invigilator-delete]");
      if (edit) openInvigilatorForm(read("invigilators").find(function (item) { return item.id === edit.dataset.invigilatorEdit; }));
      if (remove) {
        const item = read("invigilators").find(function (entry) { return entry.id === remove.dataset.invigilatorDelete; });
        if (item) confirmDelete("Remove " + item.name + " from the invigilator list?", function () {
          if (write("invigilators", read("invigilators").filter(function (entry) { return entry.id !== item.id; }))) {
            toast("Invigilator removed.");
            renderInvigilators(search ? search.value.trim() : "");
          }
        });
      }
    });
  }
  function openSettings() {
    modal("Workspace settings", "Institution settings are managed through your EHSA environment and administrator profile.", [
      { name: "institution", label: "Institution", value: (currentAdmin && currentAdmin.collegeName) || "EHSA University", required: false },
      { name: "academicYear", label: "Academic year", value: "2026-27", required: false }
    ], null, function () { toast("Settings noted."); });
  }
  async function signOutAdmin() {
    try {
      const response = await fetch(base + "api/admin/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store"
      });
      if (!response.ok) throw new Error("Sign-out was not confirmed.");
      location.replace(base + "pages/admin-login.html");
    } catch (_) {
      toast("Could not confirm sign out with EHSA. Check your connection and try again.");
    }
  }

  document.addEventListener("click", function (event) {
    const action = event.target.closest("[data-action]");
    if (action) {
      const value = action.dataset.action;
      if (value === "toggle-sidebar") { event.preventDefault(); toggleSidebar(); }
      if (value === "settings") { event.preventDefault(); openSettings(); }
      if (value === "notifications") { toast("You’re all caught up."); }
      if (value === "add-student") {
        if (page === "students") window.dispatchEvent(new CustomEvent("ehsa:open-student"));
        else openStudentForm();
      }
      if (value === "create-exam" || value === "add-exam") {
        if (page === "exams") window.dispatchEvent(new CustomEvent("ehsa:open-exam"));
        else openExamForm();
      }
      if (value === "assign-exam-halls" && page === "exams") {
        window.dispatchEvent(new CustomEvent("ehsa:assign-exam-halls"));
      }
      if (value === "add-room") {
        if (page === "rooms") window.dispatchEvent(new CustomEvent("ehsa:open-room"));
        else openRoomForm();
      }
      if (value === "add-invigilator") {
        if (page === "invigilators") window.dispatchEvent(new CustomEvent("ehsa:open-invigilator"));
        else openInvigilatorForm();
      }
      if (value === "print-seating" || value === "print-reports") window.print();
      if (value === "download-seating") {
        if (page === "seating") {
          window.dispatchEvent(new CustomEvent("ehsa:download-seating"));
        } else {
          const arrangement = read("seating");
          downloadCsv("ehsa-seating-arrangement.csv", [["Seat", "Student ID", "Student Name"]].concat(arrangement.map(function (item) { return [item.seat, item.id, item.name]; })));
        }
      }
      if (value === "forgot-password") { event.preventDefault(); toast("Use Forgot password on the sign-in page to request password recovery."); }
      if (value === "logout") { event.preventDefault(); signOutAdmin(); }
      if (value === "profile-menu") toast("Use the workspace navigation to manage your session.");
    }
    if (event.target.closest("[data-close-sidebar]")) toggleSidebar(false);
  });
  document.addEventListener("click", function (event) {
    const profile = event.target.closest(".profile-menu");
    if (profile) toast("Signed in as " + adminDisplayName() + ".");
  });
  window.EHSA = {
    read: read,
    write: write,
    seed: seed,
    toast: toast,
    escapeHtml: escapeHtml,
    dateLabel: dateLabel,
    statusClass: statusClass,
    modal: modal,
    confirmDelete: confirmDelete,
    downloadCsv: downloadCsv,
    makeId: makeId,
    openStudentForm: openStudentForm,
    openExamForm: openExamForm,
    openRoomForm: openRoomForm,
    renderInvigilators: renderInvigilators,
    initInvigilators: initInvigilators
  };
  renderShell();
  loadAdminProfile();
})();
