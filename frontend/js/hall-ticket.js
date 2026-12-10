(function () {
  "use strict";
  if (document.body.dataset.studentPage !== "ticket" || !window.EHSAStudent) return;
  const EHSAStudent = window.EHSAStudent;
  const query = new URLSearchParams(window.location.search);
  const examId = query.get("examId") || "";
  const loading = document.getElementById("ticket-loading");
  const unavailable = document.getElementById("ticket-unavailable");
  const errorState = document.getElementById("ticket-error");
  const ticket = document.getElementById("hall-ticket");
  let ticketData = null;

  function toggleState(state) {
    loading.classList.toggle("student-hidden", state !== "loading");
    unavailable.classList.toggle("student-hidden", state !== "unavailable");
    errorState.classList.toggle("student-hidden", state !== "error");
    ticket.classList.toggle("student-hidden", state !== "ticket");
  }
  function text(id, value, fallback) {
    const element = document.getElementById(id);
    element.textContent = value == null || value === "" ? (fallback || "—") : String(value);
  }
  function safeImage(imageId, placeholderId, url, alt) {
    const safeUrl = EHSAStudent.safeImageUrl(url);
    if (!safeUrl) return;
    const image = document.getElementById(imageId);
    const placeholder = document.getElementById(placeholderId);
    image.alt = alt;
    image.onload = function () { image.classList.remove("student-hidden"); placeholder.classList.add("student-hidden"); };
    image.onerror = function () { image.classList.add("student-hidden"); placeholder.classList.remove("student-hidden"); };
    image.src = safeUrl;
  }
  function render(data) {
    const student = data.student || {};
    const exam = data.exam || {};
    const seating = data.seating || {};
    text("ticket-college-name", data.collegeName, "Institution");
    text("ticket-academic-year", data.academicYear || student.academicYear);
    safeImage("ticket-college-logo", "ticket-logo-placeholder", data.collegeLogoUrl, "College logo");
    text("ticket-student-name", student.fullName || student.name);
    text("ticket-roll-number", student.rollNumber);
    text("ticket-student-id", student.studentId);
    text("ticket-branch", student.branch);
    text("ticket-semester", student.semester ? "Semester " + student.semester : "");
    safeImage("ticket-student-photo", "ticket-photo-placeholder", student.photoUrl, "Photograph of " + (student.fullName || student.name || "student"));
    text("ticket-exam-name", exam.name);
    text("ticket-subject", exam.subject);
    text("ticket-subject-code", exam.subjectCode);
    text("ticket-exam-date", EHSAStudent.formatDate(exam.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
    text("ticket-exam-time", exam.startTime ? exam.startTime + (exam.endTime ? " – " + exam.endTime : "") : "");
    text("ticket-reporting-time", seating.reportingTime || exam.reportingTime);
    text("ticket-year", data.academicYear || student.academicYear);
    text("ticket-room", seating.roomNumber);
    text("ticket-building", seating.building);
    text("ticket-floor", seating.floor);
    text("ticket-seat-number", seating.seatNumber);

    const verification = data.verification || {};
    const qrUrl = EHSAStudent.safeImageUrl(verification.qrCodeUrl);
    const qrImage = document.getElementById("ticket-qr-image");
    const qrPlaceholder = document.getElementById("ticket-qr-placeholder");
    if (qrUrl) {
      qrImage.onload = function () { qrImage.classList.remove("student-hidden"); qrPlaceholder.classList.add("student-hidden"); };
      qrImage.onerror = function () { qrImage.classList.add("student-hidden"); qrPlaceholder.classList.remove("student-hidden"); };
      qrImage.src = qrUrl;
    }
    text("ticket-verification-code", verification.code || "Verification provided by institution");
    const instructions = Array.isArray(data.instructions) ? data.instructions : [];
    document.getElementById("ticket-instructions").innerHTML = instructions.length
      ? instructions.map(function (instruction) { return "<li>" + EHSAStudent.escapeHtml(instruction) + "</li>"; }).join("")
      : "<li>Follow the examination instructions issued by your institution.</li>";
    text("ticket-generated-at", data.generatedAt ? "Issued " + new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" }).format(new Date(data.generatedAt)) : "");
  }
  function showLoadError(message) {
    document.getElementById("ticket-error-message").textContent = message;
    toggleState("error");
  }
  async function loadTicket() {
    if (!examId || examId.length > 128) {
      toggleState("unavailable");
      return;
    }
    toggleState("loading");
    try {
      const data = await EHSAStudent.request("/api/student/examinations/" + encodeURIComponent(examId) + "/hall-ticket");
      if (!data || data.generated !== true || !data.exam || !data.student || !data.seating || !data.seating.roomNumber || !data.seating.seatNumber) {
        toggleState("unavailable");
        return;
      }
      ticketData = data;
      render(data);
      document.querySelector("[data-ticket-print]").disabled = false;
      document.querySelector("[data-ticket-download]").disabled = false;
      toggleState("ticket");
    } catch (error) {
      if (error.code === "UNAUTHENTICATED") {
        EHSAStudent.sessionRedirect(error, document.getElementById("ticket-page-alert"));
        showLoadError("Your session has expired. Redirecting to sign in…");
        return;
      }
      if (error.status === 404 || error.code === "HALL_TICKET_NOT_GENERATED" || error.code === "SEATING_NOT_PUBLISHED") {
        toggleState("unavailable");
        return;
      }
      showLoadError(error.code === "NETWORK"
        ? "The authenticated EHSA service is unavailable. A hall ticket cannot be displayed until the institution service is connected."
        : error.message);
    }
  }
  async function downloadPdf() {
    if (!examId) {
      showLoadError("Select an examination from your dashboard first.");
      toggleState("error");
      return;
    }
    try {
      EHSAStudent.ensureSecureOrigin();
    } catch (error) {
      document.getElementById("ticket-page-alert").innerHTML = '<i class="fa-solid fa-circle-exclamation"></i>' + EHSAStudent.escapeHtml(error.message);
      document.getElementById("ticket-page-alert").classList.remove("student-hidden");
      return;
    }
    const button = document.querySelector("[data-ticket-download]");
    button.disabled = true;
    const previous = button.innerHTML;
    button.innerHTML = '<span class="student-spinner" aria-hidden="true"></span> Preparing PDF…';
    try {
      const response = await fetch(new URL("/api/student/examinations/" + encodeURIComponent(examId) + "/hall-ticket.pdf", window.location.origin), {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/pdf" }
      });
      if (response.status === 401) {
        const error = new Error("Your session has expired. Sign in again to continue.");
        error.code = "UNAUTHENTICATED";
        throw error;
      }
      if (response.status === 404) {
        toggleState("unavailable");
        return;
      }
      if (!response.ok) throw new Error("PDF download is unavailable. Please try printing the hall ticket.");
      if (!(response.headers.get("content-type") || "").toLowerCase().includes("application/pdf")) {
        throw new Error("The institution service did not return a PDF. Use Print to save this ticket as a PDF.");
      }
      const blob = await response.blob();
      const link = document.createElement("a");
      const objectUrl = URL.createObjectURL(blob);
      link.href = objectUrl;
      link.download = "EHSA-hall-ticket-" + (ticketData && ticketData.student && ticketData.student.rollNumber ? ticketData.student.rollNumber : "student") + ".pdf";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 1000);
    } catch (error) {
      if (error.code === "UNAUTHENTICATED") {
        EHSAStudent.sessionRedirect(error, document.getElementById("ticket-page-alert"));
      } else {
        document.getElementById("ticket-page-alert").innerHTML = '<i class="fa-solid fa-circle-exclamation"></i>' + EHSAStudent.escapeHtml(error.message);
        document.getElementById("ticket-page-alert").classList.remove("student-hidden");
      }
    } finally {
      button.disabled = false;
      button.innerHTML = previous;
    }
  }
  document.querySelector("[data-ticket-print]").addEventListener("click", function () {
    if (!ticketData) return;
    window.print();
  });
  document.querySelector("[data-ticket-download]").addEventListener("click", downloadPdf);
  document.querySelector("[data-ticket-retry]").addEventListener("click", loadTicket);
  loadTicket();
})();
