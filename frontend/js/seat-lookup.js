(function () {
  "use strict";

  const form = document.getElementById("seat-lookup-form");
  const messageNode = document.getElementById("seat-lookup-message");
  const resultsNode = document.getElementById("seat-lookup-results");
  if (!form || !messageNode || !resultsNode) return;

  const submitButton = form.querySelector('[type="submit"]');
  const buttonLabel = form.querySelector("[data-seat-lookup-button-label]");
  const spinner = form.querySelector(".seat-lookup-spinner");

  function showMessage(message, isError) {
    messageNode.textContent = message;
    messageNode.classList.toggle("is-error", isError);
    messageNode.hidden = false;
  }

  function showSignInPrompt() {
    messageNode.replaceChildren();
    messageNode.classList.remove("is-error");
    const text = document.createTextNode(
      "Sign in first to view your own examination details. "
    );
    const link = document.createElement("a");
    link.className = "seat-lookup-login-link";
    link.href = "/pages/student-login.html?returnTo=%2F%23seat-lookup";
    link.textContent = "Student sign in";
    messageNode.append(text, link);
    messageNode.hidden = false;
  }

  function clearMessage() {
    messageNode.textContent = "";
    messageNode.classList.remove("is-error");
    messageNode.hidden = true;
  }

  function setLoading(loading) {
    submitButton.disabled = loading;
    spinner.hidden = !loading;
    buttonLabel.textContent = loading ? "Searching..." : "Get My Exam Details";
    submitButton.querySelector("i").hidden = loading;
    form.setAttribute("aria-busy", String(loading));
  }

  function formatDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value || "Not specified";
    const date = new Date(value + "T00:00:00");
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  }

  function formatTime(value) {
    if (typeof value !== "string" || !value) return "Not specified";
    const match = value.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    if (!match) return value;
    const date = new Date();
    date.setHours(Number(match[1]), Number(match[2]), 0, 0);
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  function appendDetail(list, label, value) {
    const wrapper = document.createElement("div");
    wrapper.className = "seat-lookup-detail";
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value == null || value === "" ? "Not specified" : String(value);
    wrapper.append(term, description);
    list.append(wrapper);
  }

  function appendHighlight(list, iconClass, label, value) {
    const card = document.createElement("div");
    card.className = "seat-lookup-highlight";
    const icon = document.createElement("span");
    icon.className = "seat-lookup-highlight-icon";
    icon.setAttribute("aria-hidden", "true");
    const iconElement = document.createElement("i");
    iconElement.className = iconClass;
    icon.append(iconElement);
    const title = document.createElement("span");
    title.className = "seat-lookup-highlight-label";
    title.textContent = label;
    const content = document.createElement("strong");
    content.className = "seat-lookup-highlight-value";
    content.textContent = value == null || value === "" ? "Not specified" : String(value);
    card.append(icon, title, content);
    list.append(card);
  }

  async function downloadAdmitCardPdf(examId, button) {
    const previousLabel = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing PDF…';
    try {
      const response = await fetch("/api/student/seat-lookup.pdf", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          Accept: "application/pdf",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          rollNumber: form.elements.rollNumber.value.trim(),
          dateOfBirth: form.elements.dateOfBirth.value,
          examId: examId
        })
      });
      if (!response.ok) {
        const payload = await response.json().catch(function () { return {}; });
        if (response.status === 401) {
          showSignInPrompt();
          return;
        }
        throw new Error(payload.message || "The admit card PDF could not be generated.");
      }
      if (!(response.headers.get("content-type") || "").toLowerCase().includes("application/pdf")) {
        throw new Error("EHSA did not return a PDF document.");
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeRoll = form.elements.rollNumber.value.trim().replace(/[^A-Za-z0-9_-]/g, "_");
      link.href = objectUrl;
      link.download = "EHSA-admit-card-" + safeRoll + ".pdf";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 1000);
    } catch (error) {
      showMessage(error.message || "The admit card PDF could not be downloaded.", true);
    } finally {
      button.disabled = false;
      button.innerHTML = previousLabel;
    }
  }

  function renderStudentRecord(student) {
    resultsNode.replaceChildren();
    const card = document.createElement("article");
    card.className = "seat-lookup-result-card";
    const title = document.createElement("h3");
    title.className = "seat-lookup-results-title";
    title.textContent = "Student record found";
    card.append(title);

    const details = document.createElement("dl");
    details.className = "seat-lookup-details";
    appendDetail(details, "Student ID", student.studentId);
    appendDetail(details, "Student Name", student.fullName);
    appendDetail(details, "Roll Number", student.rollNumber);
    appendDetail(details, "Branch", student.branchCode || student.department);
    appendDetail(details, "Academic Year", student.academicYear);
    appendDetail(details, "Semester", student.semester);
    appendDetail(details, "Division", student.division);
    card.append(details);
    resultsNode.append(card);
    resultsNode.hidden = false;
  }

  function renderResults(student, items, result) {
    resultsNode.replaceChildren();
    const title = document.createElement("h3");
    title.className = "seat-lookup-results-title";
    title.textContent = "Your digital examination admit card";
    resultsNode.append(title);

    items.forEach(function (item) {
      const card = document.createElement("article");
      card.className = "seat-lookup-result-card admit-card";
      const cardHeader = document.createElement("header");
      cardHeader.className = "admit-card-header";
      const institution = document.createElement("div");
      institution.className = "admit-card-institution";
      institution.innerHTML = '<span class="admit-card-brand-mark" aria-hidden="true"><i class="fa-solid fa-graduation-cap"></i></span>';
      const institutionCopy = document.createElement("div");
      const institutionLabel = document.createElement("span");
      institutionLabel.className = "admit-card-eyebrow";
      institutionLabel.textContent = "EXAMINATION ADMIT CARD";
      const institutionName = document.createElement("strong");
      institutionName.textContent = result.collegeName || student.collegeName || "EHSA";
      const institutionSubline = document.createElement("small");
      institutionSubline.textContent = "Exam Hall Seating Arrangement System";
      institutionCopy.append(institutionLabel, institutionName, institutionSubline);
      institution.append(institutionCopy);
      cardHeader.append(institution);

      const qrFrame = document.createElement("div");
      qrFrame.className = "admit-card-qr";
      if (typeof item.qrCodeDataUrl === "string" &&
          item.qrCodeDataUrl.startsWith("data:image/png;base64,")) {
        const qrImage = document.createElement("img");
        qrImage.src = item.qrCodeDataUrl;
        qrImage.alt = "Secure examination ticket verification QR code";
        qrFrame.append(qrImage);
        const ticketLabel = document.createElement("small");
        ticketLabel.textContent = item.ticketNumber ? "Ticket " + item.ticketNumber : "Secure verification";
        qrFrame.append(ticketLabel);
      } else {
        const qrUnavailable = document.createElement("span");
        qrUnavailable.className = "admit-card-qr-unavailable";
        qrUnavailable.textContent = "QR unavailable";
        qrFrame.append(qrUnavailable);
      }
      cardHeader.append(qrFrame);
      card.append(cardHeader);

      const heading = document.createElement("h3");
      heading.className = "admit-card-exam-name";
      heading.textContent = item.examName || "Examination";
      const meta = document.createElement("p");
      meta.className = "seat-lookup-result-meta";
      meta.textContent = [formatDate(item.examDate), item.subject || ""].filter(Boolean).join(" · ");
      card.append(heading, meta);

      const candidate = document.createElement("div");
      candidate.className = "admit-card-candidate";
      if (typeof student.photoDataUrl === "string" &&
          student.photoDataUrl.length <= 7 * 1024 * 1024 &&
          /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(student.photoDataUrl)) {
        const photo = document.createElement("img");
        photo.className = "admit-card-student-photo";
        photo.src = student.photoDataUrl;
        photo.alt = "Student photo";
        candidate.append(photo);
      }
      const candidateCopy = document.createElement("div");
      candidateCopy.className = "admit-card-candidate-copy";
      const candidateLabel = document.createElement("span");
      candidateLabel.textContent = "STUDENT";
      const candidateName = document.createElement("strong");
      candidateName.textContent = student.fullName || "Not specified";
      candidateCopy.append(candidateLabel, candidateName);
      candidate.append(candidateCopy);
      card.append(candidate);

      const highlights = document.createElement("div");
      highlights.className = "seat-lookup-highlights";
      appendHighlight(highlights, "fa-solid fa-building", "HALL NUMBER", item.hallNumber);
      appendHighlight(highlights, "fa-solid fa-chair", "BENCH NUMBER", item.benchNumber);
      appendHighlight(highlights, "fa-solid fa-location-dot", "SEAT NUMBER", item.seatNumber);
      card.append(highlights);

      const details = document.createElement("dl");
      details.className = "seat-lookup-details";
      appendDetail(details, "Student Name", student.fullName);
      appendDetail(details, "Roll Number", student.rollNumber);
      appendDetail(details, "Branch", student.branchCode || student.department);
      appendDetail(details, "Semester", student.semester);
      appendDetail(details, "Division", student.division);
      appendDetail(details, "Subject", item.subject);
      appendDetail(details, "Subject Code", item.subjectCode);
      appendDetail(details, "Maximum Marks", item.maximumMarks == null ? "" : item.maximumMarks + " marks");
      appendDetail(details, "Examination Date", formatDate(item.examDate));
      appendDetail(details, "Reporting Time", formatTime(item.reportingTime));
      appendDetail(details, "Exam Starting Time", formatTime(item.startTime));
      appendDetail(details, "Exam Ending Time", formatTime(item.endTime));
      appendDetail(details, "Examination Hall", item.hallName || item.hallNumber);
      appendDetail(details, "Building", item.building);
      appendDetail(details, "Floor", item.floor);
      appendDetail(details, "Academic Year", student.academicYear);
      card.append(details);

      const reminder = document.createElement("p");
      reminder.className = "seat-lookup-reminder";
      const reminderIcon = document.createElement("i");
      reminderIcon.className = "fa-solid fa-circle-info";
      reminderIcon.setAttribute("aria-hidden", "true");
      const reminderText = document.createElement("span");
      reminderText.textContent = Array.isArray(result.instructions) && result.instructions.length
        ? result.instructions.join(" ")
        : "Follow the examination instructions issued by your institution.";
      reminder.append(reminderIcon, reminderText);
      card.append(reminder);

      const actions = document.createElement("div");
      actions.className = "admit-card-actions";
      const printButton = document.createElement("button");
      printButton.className = "seat-lookup-print";
      printButton.type = "button";
      printButton.innerHTML = '<i class="fa-solid fa-print" aria-hidden="true"></i> Print / Save as PDF';
      printButton.addEventListener("click", function () { window.print(); });
      const downloadButton = document.createElement("button");
      downloadButton.className = "seat-lookup-print seat-lookup-download";
      downloadButton.type = "button";
      downloadButton.innerHTML = '<i class="fa-solid fa-download" aria-hidden="true"></i> Download PDF';
      downloadButton.addEventListener("click", function () {
        downloadAdmitCardPdf(item.examId, downloadButton);
      });
      actions.append(printButton, downloadButton);
      card.append(actions);
      resultsNode.append(card);
    });
    resultsNode.hidden = false;
  }

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    clearMessage();
    resultsNode.replaceChildren();
    resultsNode.hidden = true;
    if (!form.reportValidity()) return;

    setLoading(true);
    try {
      const response = await fetch("/api/student/seat-lookup", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          rollNumber: form.elements.rollNumber.value.trim(),
          dateOfBirth: form.elements.dateOfBirth.value
        }),
        signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(10000)
          : undefined
      });

      let payload;
      try {
        payload = await response.json();
      } catch (_) {
        throw new Error("The lookup service returned an invalid response. Please try again.");
      }
      if (response.status === 401) {
        showSignInPrompt();
        return;
      }
      if (!response.ok) {
        throw new Error(typeof payload.message === "string"
          ? payload.message
          : "We could not verify those details. Please check and try again.");
      }
      if (payload.status === "not_published") {
        showMessage("Your seating arrangement has not been published yet.", false);
        if (payload.student) renderStudentRecord(payload.student);
        return;
      }
      if (payload.status !== "published" || !payload.student ||
          !Array.isArray(payload.items) || payload.items.length === 0) {
        throw new Error("No published examination details were returned. Please try again later.");
      }

      renderResults(payload.student, payload.items, payload);
    } catch (error) {
      showMessage(error.message || "The lookup service could not be reached. Please try again later.", true);
    } finally {
      setLoading(false);
    }
  });
})();
