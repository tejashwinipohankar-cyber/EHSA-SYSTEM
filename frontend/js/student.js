(function () {
  "use strict";

  const page = document.body.dataset.studentPage;
  const endpoints = {
    login: "/api/student/auth/login",
    logout: "/api/student/auth/logout",
    forgotPassword: "/api/student/auth/forgot-password",
    profile: "/api/student/me",
    examinations: "/api/student/examinations",
    notices: "/api/student/notices"
  };
  const localServiceOrigin = "http://127.0.0.1:3000";
  const localDevelopmentHosts = ["localhost", "127.0.0.1", "[::1]"];

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }
  function redirectToLocalService() {
    const isLocalHost = localDevelopmentHosts.includes(window.location.hostname);
    const isLocalServiceOrigin = window.location.protocol === "http:" &&
      window.location.hostname === "127.0.0.1" &&
      window.location.port === "3000";
    if (window.location.protocol !== "file:" &&
        (!isLocalHost || isLocalServiceOrigin)) return false;

    const path = window.location.pathname.startsWith("/pages/")
      ? window.location.pathname
      : "/pages/student-login.html";
    const destination = new URL(path, localServiceOrigin);
    destination.search = window.location.search;
    destination.hash = window.location.hash;
    window.location.replace(destination.href);
    return true;
  }
  function apiUrl(path) {
    return new URL(path, window.location.origin).toString();
  }
  function ensureSecureOrigin() {
    if (redirectToLocalService()) {
      const error = new Error("Opening EHSA through its application server.");
      error.code = "NETWORK";
      throw error;
    }
    if (window.location.protocol === "file:") {
      const error = new Error("Open EHSA through its web server; a file:// page cannot sign in.");
      error.code = "NETWORK";
      throw error;
    }
    if (window.location.protocol !== "https:" && !(window.location.protocol === "http:" && localDevelopmentHosts.includes(window.location.hostname))) {
      const error = new Error("Student sign-in requires a secure HTTPS connection.");
      error.code = "HTTPS_REQUIRED";
      throw error;
    }
  }
  async function request(path, options) {
    ensureSecureOrigin();
    const config = Object.assign({ credentials: "same-origin", cache: "no-store" }, options || {});
    config.headers = Object.assign({ Accept: "application/json" }, config.headers || {});
    let response;
    try {
      response = await fetch(apiUrl(path), config);
    } catch (error) {
      const wrapped = new Error("EHSA could not be reached. Check your connection or contact your institution.");
      wrapped.code = "NETWORK";
      throw wrapped;
    }
    if (response.status === 401) {
      const error = new Error("Your session has expired. Sign in again to continue.");
      error.code = "UNAUTHENTICATED";
      throw error;
    }
    if (!response.ok) {
      let payload = {};
      try { payload = await response.json(); } catch (_) { /* Response may not include a JSON error body. */ }
      const error = new Error(typeof payload.message === "string" ? payload.message : "The request could not be completed.");
      error.status = response.status;
      error.code = typeof payload.code === "string" ? payload.code : "";
      error.registrationStatus = typeof payload.registrationStatus === "string" ? payload.registrationStatus : "";
      throw error;
    }
    if (response.status === 204) return null;
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      const error = new Error("EHSA returned an unexpected response. Please contact your institution.");
      error.code = "INVALID_RESPONSE";
      throw error;
    }
    return response.json();
  }
  function showMessage(element, message, icon) {
    if (!element) return;
    element.innerHTML = '<i class="' + (icon || "fa-solid fa-circle-info") + '"></i>' + escapeHtml(message);
    element.classList.remove("student-hidden");
  }
  function toast(message) {
    const region = document.getElementById("student-toast-region");
    if (!region) return;
    const item = document.createElement("div");
    item.className = "student-toast";
    item.innerHTML = '<i class="fa-solid fa-circle-exclamation"></i><span>' + escapeHtml(message) + "</span>";
    region.appendChild(item);
    window.setTimeout(function () { item.remove(); }, 4200);
  }
  function formatDate(value, options) {
    if (!value) return "—";
    const date = new Date(value.length === 10 ? value + "T12:00:00" : value);
    if (Number.isNaN(date.getTime())) return escapeHtml(value);
    return new Intl.DateTimeFormat("en", options || { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(date);
  }
  function formatTime(start, end) {
    if (!start) return "—";
    return escapeHtml(start) + (end ? " – " + escapeHtml(end) : "");
  }
  function safeImageUrl(value) {
    if (typeof value !== "string" || !value.trim()) return "";
    try {
      const url = new URL(value, window.location.origin);
      if (url.protocol !== "https:" && url.protocol !== "http:") return "";
      if (url.origin !== window.location.origin) return "";
      return url.href;
    } catch (_) {
      return "";
    }
  }
  function sessionRedirect(error, alertNode) {
    if (!error || error.code !== "UNAUTHENTICATED") return false;
    if (alertNode) showMessage(alertNode, error.message, "fa-solid fa-lock");
    const target = new URL("student-login.html", window.location.href);
    target.searchParams.set("returnTo", window.location.pathname + window.location.search + window.location.hash);
    window.setTimeout(function () { window.location.replace(target.toString()); }, 900);
    return true;
  }
  function initials(name) {
    return String(name || "").trim().split(/\s+/).slice(0, 2).map(function (part) { return part.charAt(0); }).join("").toUpperCase();
  }
  function safeStatus(value) {
    return String(value || "").trim();
  }
  function updateImage(image, placeholder, source, alt) {
    const url = safeImageUrl(source);
    if (!url || !image || !placeholder) return;
    image.alt = alt;
    image.onload = function () { image.classList.remove("student-hidden"); placeholder.classList.add("student-hidden"); };
    image.onerror = function () { image.classList.add("student-hidden"); placeholder.classList.remove("student-hidden"); };
    image.src = url;
  }
  function dateAtCurrentLocale() {
    const output = document.querySelector("[data-current-date]");
    if (output) output.textContent = new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(new Date());
  }
  function renderProfile(student) {
    const name = student.fullName || student.name || "";
    document.getElementById("student-profile-name").textContent = name || "Student";
    document.getElementById("student-profile-roll").textContent = student.rollNumber ? "Roll number · " + student.rollNumber : "";
    document.getElementById("student-id").textContent = student.studentId || "—";
    document.getElementById("student-branch").textContent = student.branch || "—";
    document.getElementById("student-semester").textContent = student.semester ? "Semester " + student.semester : "—";
    document.getElementById("student-academic-year").textContent = student.academicYear || "—";
    const status = document.getElementById("student-status");
    const registrationStatus = student.registrationStatus || student.status;
    const statusLabels = {
      PENDING: "Pending approval",
      APPROVED: "Approved",
      REJECTED: "Rejected",
      CORRECTION_REQUIRED: "Correction required"
    };
    status.textContent = statusLabels[registrationStatus] || safeStatus(registrationStatus);
    if (registrationStatus) {
      status.classList.add("is-visible");
      if (registrationStatus !== "APPROVED" && !/active|enrolled/i.test(registrationStatus)) status.classList.add("is-inactive");
    }
    const firstName = document.querySelector("[data-student-first-name]");
    if (firstName && name) firstName.textContent = ", " + name.trim().split(/\s+/)[0];
    const placeholder = document.getElementById("student-photo-placeholder");
    placeholder.textContent = initials(name) || "—";
    updateImage(document.getElementById("student-photo"), placeholder, student.photoUrl, "Profile photograph of " + name);
  }
  function statusClass(status) {
    const normalized = String(status || "").toLowerCase();
    if (normalized.includes("complete")) return "status-completed";
    if (normalized.includes("progress") || normalized.includes("ongoing")) return "status-in-progress";
    return "";
  }
  function renderExams(exams) {
    const list = document.getElementById("student-exam-list");
    document.getElementById("exam-count").textContent = exams.length + (exams.length === 1 ? " examination" : " examinations");
    if (!exams.length) {
      list.innerHTML = '<div class="student-empty-state"><i class="fa-regular fa-calendar-xmark"></i><div><strong>No examinations listed</strong><p>Your institution has not published an examination schedule for your account.</p></div></div>';
      return;
    }
    list.innerHTML = exams.map(function (exam) {
      const examId = encodeURIComponent(exam.examId);
      return '<article class="student-exam-card"><div class="student-exam-card-top"><div><h3>' + escapeHtml(exam.name || exam.subject || "Examination") + '</h3><p class="student-subject-code">' + escapeHtml(exam.subject || "") + (exam.subjectCode ? " · " + escapeHtml(exam.subjectCode) : "") + '</p></div><span class="student-exam-status ' + statusClass(exam.status) + '">' + escapeHtml(exam.status || "Scheduled") + '</span></div><div class="student-exam-meta"><span><i class="fa-regular fa-calendar"></i>' + formatDate(exam.date, { day: "numeric", month: "short", year: "numeric" }) + '</span><span><i class="fa-regular fa-clock"></i>' + formatTime(exam.startTime, exam.endTime) + '</span></div><div class="student-exam-card-actions"><a href="hall-ticket.html?examId=' + examId + '">Open hall ticket <i class="fa-solid fa-arrow-right"></i></a></div></article>';
    }).join("");
  }
  function renderNotices(items) {
    const list = document.getElementById("student-notice-list");
    if (!Array.isArray(items) || !items.length) {
      list.innerHTML = '<div class="student-empty-state"><i class="fa-regular fa-bell-slash"></i><div><strong>No published notices</strong><p>New updates from your examination office will appear here.</p></div></div>';
      return;
    }
    list.innerHTML = items.map(function (item) {
      return '<article class="student-panel student-notice-card"><div class="student-notice-heading"><span class="student-notice-category">' +
        escapeHtml(item.category || "NOTICE") + '</span><time>' +
        formatDate(item.createdAt, { day: "numeric", month: "short", year: "numeric" }) +
        '</time></div><h3>' + escapeHtml(item.title) + '</h3><p>' +
        escapeHtml(item.body) + "</p></article>";
    }).join("");
  }
  async function loadNotices() {
    const list = document.getElementById("student-notice-list");
    const alertNode = document.getElementById("student-page-alert");
    try {
      const payload = await request(endpoints.notices);
      if (!payload || !Array.isArray(payload.items)) {
        throw new Error("Published notices could not be read.");
      }
      renderNotices(payload.items);
    } catch (error) {
      if (sessionRedirect(error, alertNode)) return;
      list.innerHTML = '<div class="student-empty-state"><i class="fa-solid fa-triangle-exclamation"></i><div><strong>Notices unavailable</strong><p>Try again later or contact your examination office.</p></div></div>';
      showMessage(alertNode, error.message, "fa-solid fa-triangle-exclamation");
    }
  }
  function seatingEndpoint(examId) {
    return "/api/student/examinations/" + encodeURIComponent(examId) + "/seating";
  }
  function emptySeatingMarkup(exam, message) {
    return '<article class="student-seat-card"><div class="student-seat-card-header"><div><h3>' + escapeHtml(exam.name || exam.subject || "Examination") + '</h3><div class="student-seat-date">' + formatDate(exam.date, { day: "numeric", month: "short", year: "numeric" }) + '</div></div></div><div class="student-empty-state" style="margin-top:12px"><i class="fa-regular fa-hourglass-half"></i><div><strong>Seating Arrangement Not Yet Published</strong><p>' + escapeHtml(message) + '</p></div></div></article>';
  }
  function renderSeatCard(exam, seating) {
    if (!seating || seating.published === false || !seating.seatNumber || !seating.roomNumber) {
      return emptySeatingMarkup(exam, "Your seat details will appear here once they are published by your institution.");
    }
    return '<article class="student-seat-card"><div class="student-seat-card-header"><div><h3>' + escapeHtml(seating.examName || exam.name || exam.subject || "Examination") + '</h3><div class="student-seat-date">' + formatDate(seating.date || exam.date, { day: "numeric", month: "short", year: "numeric" }) + '</div></div><span class="student-exam-status">Published</span></div><div class="student-seat-card-body"><div><span>Examination hall</span><strong>' + escapeHtml(seating.roomNumber) + '</strong></div><div><span>Building & floor</span><strong>' + escapeHtml([seating.building, seating.floor].filter(Boolean).join(" · ") || "—") + '</strong></div><div class="seat-highlight"><span>Your seat</span><strong>' + escapeHtml(seating.seatNumber) + '</strong></div></div><div class="student-seat-card-body"><div><span>Reporting time</span><strong>' + escapeHtml(seating.reportingTime || exam.reportingTime || "—") + '</strong></div></div><div class="student-seat-card-actions"><a href="hall-ticket.html?examId=' + encodeURIComponent(exam.examId) + '">View hall ticket <i class="fa-solid fa-arrow-right"></i></a></div></article>';
  }
  let dashboardExams = [];
  let seatingRefreshInFlight = false;
  async function loadSeats(exams) {
    const list = document.getElementById("student-seating-list");
    if (!exams.length) {
      list.innerHTML = '<div class="student-empty-state"><i class="fa-solid fa-chair"></i><div><strong>Seating Arrangement Not Yet Published</strong><p>Your seating details will appear when the examination office publishes them.</p></div></div>';
      return;
    }
    const results = await Promise.all(exams.map(async function (exam) {
      try {
        return { exam: exam, seating: await request(seatingEndpoint(exam.examId)) };
      } catch (error) {
        if (error.code === "UNAUTHENTICATED") throw error;
        if (error.status === 404 || error.code === "SEATING_NOT_PUBLISHED") return { exam: exam, seating: null };
        return { exam: exam, error: error };
      }
    }));
    if (results.some(function (item) { return item.error && !item.exam; })) throw new Error("Seating details could not be loaded.");
    list.innerHTML = results.map(function (item) {
      return item.error
        ? '<article class="student-seat-card"><div class="student-empty-state"><i class="fa-solid fa-triangle-exclamation"></i><div><strong>Could not load seating details</strong><p>Retry later or contact your examination office.</p></div></div></article>'
        : renderSeatCard(item.exam, item.seating);
    }).join("");
  }
  async function refreshPublishedSeating() {
    if (!dashboardExams.length || seatingRefreshInFlight || document.hidden) return;
    seatingRefreshInFlight = true;
    try {
      await loadSeats(dashboardExams);
    } catch (error) {
      if (sessionRedirect(error, document.getElementById("student-page-alert"))) return;
      showMessage(document.getElementById("student-page-alert"), error.message, "fa-solid fa-triangle-exclamation");
    } finally {
      seatingRefreshInFlight = false;
    }
  }
  function watchPublishedSeating() {
    window.setInterval(refreshPublishedSeating, 30000);
    document.addEventListener("visibilitychange", refreshPublishedSeating);
  }
  async function loadDashboard() {
    const alertNode = document.getElementById("student-page-alert");
    const examsNode = document.getElementById("student-exam-list");
    const seatsNode = document.getElementById("student-seating-list");
    let student;
    try {
      student = await request(endpoints.profile);
      if (!student || !student.studentId || !student.rollNumber) throw new Error("Student profile is incomplete. Contact your institution.");
      renderProfile(student);
      loadNotices();
    } catch (error) {
      if (sessionRedirect(error, alertNode)) return;
      showMessage(alertNode, error.code === "NETWORK"
        ? "EHSA’s authenticated student service is unavailable. Student information is not shown until the institution’s service is connected."
        : error.message, "fa-solid fa-triangle-exclamation");
      document.getElementById("student-profile-name").textContent = "Profile unavailable";
      document.getElementById("student-profile-roll").textContent = "No student details loaded";
      examsNode.innerHTML = '<div class="student-empty-state"><i class="fa-solid fa-lock"></i><div><strong>Your student data is protected</strong><p>Sign-in and student records must be provided by the institution’s authenticated EHSA service.</p></div></div>';
      seatsNode.innerHTML = '<div class="student-empty-state"><i class="fa-solid fa-lock"></i><div><strong>Seating status unavailable</strong><p>Sign in through the institution service to check seating published for your account.</p></div></div>';
      return;
    }

    let exams;
    try {
      exams = await request(endpoints.examinations);
      if (!Array.isArray(exams)) throw new Error("Examination data could not be read.");
      if (exams.some(function (exam) { return !exam || typeof exam.examId !== "string" || !exam.examId.trim(); })) {
        throw new Error("Examination data is missing an identifier. Contact your institution.");
      }
    } catch (error) {
      if (sessionRedirect(error, alertNode)) return;
      showMessage(alertNode, error.code === "NETWORK"
        ? "EHSA’s examination service is unavailable. Your examination schedule is not displayed."
        : error.message, "fa-solid fa-triangle-exclamation");
      examsNode.innerHTML = '<div class="student-empty-state"><i class="fa-solid fa-triangle-exclamation"></i><div><strong>Examinations unavailable</strong><p>Try again later or contact your examination office.</p></div></div>';
      seatsNode.innerHTML = '<div class="student-empty-state"><i class="fa-solid fa-triangle-exclamation"></i><div><strong>Seating status unavailable</strong><p>Examination details are needed to check published seating.</p></div></div>';
      return;
    }

    renderExams(exams);
    dashboardExams = exams;
    try {
      await loadSeats(exams);
      watchPublishedSeating();
    } catch (error) {
      if (sessionRedirect(error, alertNode)) return;
      showMessage(alertNode, error.message, "fa-solid fa-triangle-exclamation");
      seatsNode.innerHTML = '<div class="student-empty-state"><i class="fa-solid fa-triangle-exclamation"></i><div><strong>Seating status unavailable</strong><p>Try again later or contact your examination office.</p></div></div>';
    }
  }
  function setBusy(button, busy, text) {
    if (!button) return;
    button.disabled = busy;
    if (busy) {
      button.dataset.originalContent = button.innerHTML;
      button.innerHTML = '<span class="student-spinner" aria-hidden="true"></span><span>' + escapeHtml(text || "Please wait…") + "</span>";
    } else if (button.dataset.originalContent) {
      button.innerHTML = button.dataset.originalContent;
      delete button.dataset.originalContent;
    }
  }
  function validRollNumber(value) {
    return /^[A-Za-z0-9][A-Za-z0-9/_-]{1,63}$/.test(value);
  }
  async function submitLogin(form) {
    const rollNumber = form.elements.rollNumber.value.trim();
    const password = form.elements.password.value;
    const errorNode = document.getElementById("student-login-error");
    const button = form.querySelector('[type="submit"]');
    errorNode.classList.add("student-hidden");
    if (!validRollNumber(rollNumber) || !password) {
      showMessage(errorNode, "Enter a valid roll number and password.", "fa-solid fa-circle-exclamation");
      return;
    }
    setBusy(button, true, "Signing in…");
    try {
      await request(endpoints.login, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rollNumber: rollNumber, password: password, rememberMe: form.elements.remember.checked })
      });
      form.elements.password.value = "";
      const requestedReturn = new URLSearchParams(window.location.search).get("returnTo") || "student-dashboard.html";
      const destination = safeReturnPath(requestedReturn);
      window.location.replace(destination);
    } catch (error) {
      showMessage(errorNode, error.code === "REGISTRATION_STATUS"
        ? error.message
        : error.status === 401 || error.status === 403
          ? "The roll number or password was not accepted."
          : error.message, "fa-solid fa-circle-exclamation");
      setBusy(button, false);
    }
  }
  function safeReturnPath(path) {
    if (!path || path.startsWith("//") || path.includes("://")) return "student-dashboard.html";
    const parsed = new URL(path, window.location.href);
    const allowedPath = parsed.pathname === "/" || parsed.pathname === "/index.html" ||
      /\/pages\/student-(dashboard|login)\.html$|\/pages\/hall-ticket\.html$/.test(parsed.pathname);
    if (parsed.origin !== window.location.origin || !allowedPath) return "student-dashboard.html";
    return parsed.pathname + parsed.search + parsed.hash;
  }
  async function submitForgotPassword(form) {
    const rollNumber = form.elements.rollNumber.value.trim();
    const errorNode = document.getElementById("student-login-error");
    const button = form.querySelector('[type="submit"]');
    errorNode.classList.add("student-hidden");
    if (!validRollNumber(rollNumber)) {
      showMessage(errorNode, "Enter a valid roll number.", "fa-solid fa-circle-exclamation");
      return;
    }
    setBusy(button, true, "Submitting…");
    try {
      await request(endpoints.forgotPassword, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rollNumber: rollNumber })
      });
      form.classList.add("student-hidden");
      document.getElementById("student-login-form").classList.remove("student-hidden");
      showMessage(errorNode, "If the roll number is registered, password-reset instructions will be provided by your institution.", "fa-solid fa-circle-check");
    } catch (error) {
      showMessage(errorNode, error.message, "fa-solid fa-circle-exclamation");
    } finally {
      setBusy(button, false);
    }
  }
  async function signOut() {
    try {
      await request(endpoints.logout, { method: "POST" });
      window.location.replace("student-login.html");
    } catch (error) {
      if (error.code === "UNAUTHENTICATED") {
        window.location.replace("student-login.html");
        return;
      }
      toast("Could not confirm sign out with EHSA. Please check your connection and try again.");
    }
  }
  function initLogin() {
    const login = document.getElementById("student-login-form");
    const forgot = document.getElementById("student-forgot-form");
    login.addEventListener("submit", function (event) { event.preventDefault(); submitLogin(login); });
    forgot.addEventListener("submit", function (event) { event.preventDefault(); submitForgotPassword(forgot); });
    document.querySelector("[data-forgot-open]").addEventListener("click", function () {
      login.classList.add("student-hidden");
      forgot.classList.remove("student-hidden");
      document.getElementById("student-login-error").classList.add("student-hidden");
      forgot.elements.rollNumber.focus();
    });
    document.querySelector("[data-forgot-cancel]").addEventListener("click", function () {
      forgot.classList.add("student-hidden");
      login.classList.remove("student-hidden");
      document.getElementById("student-login-error").classList.add("student-hidden");
    });
    document.querySelector("[data-password-toggle]").addEventListener("click", function (event) {
      const input = document.getElementById("student-password");
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      event.currentTarget.setAttribute("aria-label", show ? "Hide password" : "Show password");
      event.currentTarget.innerHTML = '<i class="fa-regular ' + (show ? "fa-eye-slash" : "fa-eye") + '"></i>';
    });
    const loginError = new URLSearchParams(window.location.search).get("error");
    if (loginError === "session") showMessage(document.getElementById("student-login-error"), "Your session has ended. Sign in to continue.");
  }
  function initShell() {
    dateAtCurrentLocale();
    document.querySelectorAll("[data-sidebar-toggle]").forEach(function (button) {
      button.addEventListener("click", function () { document.body.classList.toggle("student-sidebar-open"); });
    });
    document.querySelectorAll("[data-sidebar-close]").forEach(function (button) {
      button.addEventListener("click", function () { document.body.classList.remove("student-sidebar-open"); });
    });
    document.querySelectorAll("[data-student-logout]").forEach(function (button) { button.addEventListener("click", signOut); });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") document.body.classList.remove("student-sidebar-open");
    });
  }

  window.EHSAStudent = {
    request: request,
    ensureSecureOrigin: ensureSecureOrigin,
    escapeHtml: escapeHtml,
    formatDate: formatDate,
    safeImageUrl: safeImageUrl,
    showMessage: showMessage,
    sessionRedirect: sessionRedirect
  };
  if (!redirectToLocalService()) {
    if (page === "login") initLogin();
    if (page === "dashboard") { initShell(); loadDashboard(); }
    if (page === "ticket") initShell();
  }
})();
