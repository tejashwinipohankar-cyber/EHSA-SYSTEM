(function () {
  "use strict";

  const PAGE_SIZE = 20;
  const statusLabels = {
    PENDING: "Pending",
    APPROVED: "Approved",
    REJECTED: "Rejected",
    CORRECTION_REQUIRED: "Correction required"
  };
  let page = 1;
  let totalPages = 1;
  let searchTimer = null;
  let activeRegistrationId = null;

  function escape(value) {
    return window.EHSA.escapeHtml(value == null ? "" : value);
  }

  async function api(path, options) {
    const config = Object.assign({
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    }, options || {});
    config.headers = Object.assign({ Accept: "application/json" }, config.headers || {});
    const response = await fetch(path, config);
    if (response.status === 401) {
      location.replace("admin-login.html");
      throw new Error("Administrator sign-in is required.");
    }
    let payload = {};
    if (response.status !== 204) {
      try {
        payload = await response.json();
      } catch (_) {
        throw new Error("EHSA returned an unexpected response.");
      }
    }
    if (!response.ok) throw new Error(payload.message || "The registration request failed.");
    return payload;
  }

  function statusBadge(status) {
    const normalized = String(status || "").toUpperCase();
    return '<span class="registration-admin-status status-' +
      escape(normalized.toLowerCase().replace(/_/g, "-")) + '">' +
      escape(statusLabels[normalized] || normalized) + "</span>";
  }

  function renderStats(stats) {
    document.getElementById("registration-total").textContent = stats.total;
    document.getElementById("registration-pending").textContent = stats.pending;
    document.getElementById("registration-approved").textContent = stats.approved;
    document.getElementById("registration-attention").textContent =
      stats.rejected + stats.correctionRequired;
  }

  async function loadBranches() {
    const filter = document.getElementById("registration-branch-filter");
    try {
      const branches = await api("/api/admin/branches");
      filter.innerHTML = '<option value="">All branches</option>' +
        branches.map(function (branch) {
          return '<option value="' + escape(branch.code) + '">' +
            escape(branch.code + " · " + branch.name) + "</option>";
        }).join("");
    } catch (error) {
      window.EHSA.toast(error.message, "error");
    }
  }

  function renderRows(items) {
    const table = document.getElementById("registrations-table");
    const empty = document.getElementById("registrations-empty");
    empty.classList.toggle("hidden", items.length > 0);
    table.innerHTML = items.map(function (item) {
      const initials = String(item.fullName || "?").trim().split(/\s+/).slice(0, 2)
        .map(function (part) { return part.charAt(0); }).join("").toUpperCase();
      const sms = item.sms
        ? '<span class="registration-sms-status status-' + escape(item.sms.status.toLowerCase()) + '">' +
          '<i class="fa-solid ' + (item.sms.status === "Delivered" ? "fa-circle-check" : "fa-message") + '"></i>' +
          escape(item.sms.status) + '</span>' +
          (item.sms.error ? '<small class="registration-sms-error">' + escape(item.sms.error) + "</small>" : "")
        : '<span class="registration-sms-muted">Not triggered</span>';
      return "<tr>" +
        '<td><div class="registration-student-cell"><span class="registration-student-avatar">' + escape(initials) + "</span><span><strong>" + escape(item.fullName) + "</strong><small>" + escape(item.studentId) + "</small></span></div></td>" +
        "<td>" + escape(item.rollNumber) + "</td>" +
        "<td>" + escape(item.branch) + '<span class="cell-sub">Semester ' + escape(item.semester) + " · " + escape(item.division) + "</span></td>" +
        "<td>" + statusBadge(item.status) + "</td>" +
        "<td>" + sms + "</td>" +
        '<td><button class="button button-secondary registration-review-button" type="button" data-review="' + Number(item.id) + '">Review <i class="fa-solid fa-arrow-right"></i></button></td>' +
        "</tr>";
    }).join("");
  }

  async function loadRows() {
    const params = new URLSearchParams({
      page: String(page),
      per_page: String(PAGE_SIZE),
      search: document.getElementById("registration-search").value.trim(),
      status: document.getElementById("registration-filter").value,
      branch: document.getElementById("registration-branch-filter").value
    });
    document.getElementById("registration-summary").textContent = "Loading registrations…";
    try {
      const result = await api("/api/admin/registrations?" + params.toString());
      renderRows(result.items);
      totalPages = Math.max(1, result.pages);
      document.getElementById("registration-summary").textContent =
        result.total + (result.total === 1 ? " registration" : " registrations");
      document.getElementById("registration-page-label").textContent =
        "Page " + page + " of " + totalPages;
      document.getElementById("registration-prev").disabled = page <= 1;
      document.getElementById("registration-next").disabled = page >= totalPages;
    } catch (error) {
      document.getElementById("registration-summary").textContent = "Could not load registrations.";
      window.EHSA.toast(error.message, "error");
    }
  }

  async function loadStats() {
    try {
      renderStats(await api("/api/admin/registrations/stats"));
    } catch (error) {
      window.EHSA.toast(error.message, "error");
    }
  }

  function closeModal() {
    document.getElementById("modal-root").innerHTML = "";
    document.removeEventListener("keydown", handleEscape);
  }

  function handleEscape(event) {
    if (event.key === "Escape") closeModal();
  }

  function modalShell(title, body) {
    const root = document.getElementById("modal-root");
    root.innerHTML = '<div class="registration-modal-backdrop" data-modal-backdrop><section class="registration-modal" role="dialog" aria-modal="true" aria-labelledby="registration-modal-title"><header><div><h2 id="registration-modal-title">' +
      escape(title) + '</h2><button class="registration-modal-close" type="button" data-modal-close aria-label="Close dialog"><i class="fa-solid fa-xmark"></i></button></div></header>' +
      body + "</section></div>";
    root.querySelectorAll("[data-modal-close]").forEach(function (button) {
      button.addEventListener("click", closeModal);
    });
    root.querySelector("[data-modal-backdrop]").addEventListener("click", function (event) {
      if (event.target === event.currentTarget) closeModal();
    });
    document.addEventListener("keydown", handleEscape);
  }

  function renderReview(registration) {
    activeRegistrationId = registration.id;
    const documentMarkup = registration.documents.length
      ? registration.documents.map(function (document) {
        const documentStatus = escape(document.status.toLowerCase());
        return '<article class="registration-document"><div><i class="fa-regular fa-file-lines"></i><span><strong>' +
          escape(document.fileName) + '</strong><small>' + escape(document.type) + " · " +
          escape(document.status) + (document.note ? " · " + escape(document.note) : "") +
          '</small></span></div><div class="registration-document-actions"><a class="button button-secondary" href="' +
          escape(document.downloadUrl) + '" target="_blank" rel="noopener">View file</a>' +
          (document.status === "PENDING"
            ? '<button class="button button-secondary" type="button" data-document-review="' + document.id + '" data-document-status="VERIFIED">Verify</button><button class="button button-danger" type="button" data-document-review="' + document.id + '" data-document-status="REJECTED">Reject</button>'
            : "") + "</div></article>";
      }).join("")
      : '<p class="registration-admin-empty-note">No supporting documents were attached.</p>';
    const sms = registration.sms
      ? '<div class="registration-detail-sms"><span>Provider status</span><strong>' + escape(registration.sms.status) +
        (registration.sms.messageId ? " · " + escape(registration.sms.messageId) : "") +
        '</strong>' + (registration.sms.error ? "<p>" + escape(registration.sms.error) + "</p>" : "") +
        (registration.sms.status === "Failed" && registration.sms.retryable
          ? '<button class="button button-secondary" type="button" data-sms-retry="' + Number(registration.id) + '">Retry SMS</button>'
          : "") + "</div>"
      : '<div class="registration-detail-sms"><span>Provider status</span><strong>Not triggered</strong></div>';
    const canReview = registration.status === "PENDING" || registration.status === "CORRECTION_REQUIRED";
    const body = '<div class="registration-detail-scroll">' +
      '<div class="registration-detail-identity"><img src="' + escape(registration.profilePhotoUrl) + '" alt="Profile photo of ' +
      escape(registration.fullName) + '" onerror="this.hidden=true"><div><p class="student-eyebrow">STUDENT REGISTRATION</p><h3>' +
      escape(registration.fullName) + '</h3><span>' + escape(registration.rollNumber) + " · " + escape(registration.studentId) +
      "</span>" + statusBadge(registration.status) + "</div></div>" +
      '<div class="registration-detail-grid">' +
      detailField("Branch", registration.branch) + detailField("Course", registration.course) +
      detailField("Academic year", registration.academicYear) + detailField("Academic session", registration.academicSession) +
      detailField("Current year / semester", registration.currentYear + " · " + registration.semester) +
      detailField("Division", registration.division) + detailField("Date of birth", registration.dateOfBirth) +
      detailField("Gender", registration.gender) + detailField("Email", registration.email) +
      detailField("Mobile", registration.mobileNumber) + detailField("Address", registration.address) +
      detailField("City / state / PIN", [registration.city, registration.state, registration.pinCode].filter(Boolean).join(", ")) +
      "</div>" +
      (registration.rejectionReason ? '<div class="registration-admin-feedback"><strong>Rejection reason</strong><p>' + escape(registration.rejectionReason) + "</p></div>" : "") +
      (registration.correctionRequest ? '<div class="registration-admin-feedback"><strong>Correction requested</strong><p>' + escape(registration.correctionRequest) + "</p></div>" : "") +
      '<section class="registration-documents"><h3>Supporting documents</h3>' + documentMarkup + "</section>" +
      '<section class="registration-documents"><h3>Approval notification</h3>' + sms + "</section></div>" +
      (canReview ? '<footer class="registration-review-actions"><button class="button button-danger" type="button" data-decision="REJECT">Reject</button><button class="button button-secondary" type="button" data-decision="REQUEST_CORRECTIONS">Request corrections</button><button class="button button-primary" type="button" data-decision="APPROVE">Approve registration</button></footer>' : "");
    modalShell("Review registration", body);
  }

  function detailField(label, value) {
    return '<div><span>' + escape(label) + '</span><strong>' + escape(value || "—") + "</strong></div>";
  }

  async function openReview(id) {
    activeRegistrationId = Number(id);
    modalShell("Loading registration", '<div class="registration-modal-loading"><span class="student-spinner"></span>Loading protected student details…</div>');
    try {
      const registration = await api("/api/admin/registrations/" + Number(id));
      renderReview(registration);
    } catch (error) {
      closeModal();
      window.EHSA.toast(error.message, "error");
    }
  }

  function openDecision(action) {
    const labels = {
      APPROVE: ["Approve registration", "The student account will be enabled after approval."],
      REJECT: ["Reject registration", "Provide a reason. The student will see it after signing in."],
      REQUEST_CORRECTIONS: ["Request corrections", "Describe the permitted details the student should update."]
    };
    const config = labels[action];
    const required = action !== "APPROVE";
    const form = '<form class="registration-decision-form" data-decision-form data-action-value="' + action + '">' +
      '<p>' + escape(config[1]) + "</p>" +
      (action === "APPROVE" ? "" : '<label for="registration-decision-reason">Reason <textarea id="registration-decision-reason" name="reason" maxlength="2000" rows="4" required></textarea></label>') +
      '<div><button class="button button-secondary" type="button" data-modal-close>Cancel</button><button class="button button-primary" type="submit">' + escape(config[0]) + "</button></div></form>";
    modalShell(config[0], form);
    const textArea = document.getElementById("registration-decision-reason");
    if (textArea) textArea.focus();
  }

  function openDocumentDecision(documentId, status) {
    const rejected = status === "REJECTED";
    const form = '<form class="registration-decision-form" data-document-form data-document-id="' + Number(documentId) + '" data-document-result="' + status + '">' +
      '<p>' + (rejected ? "Add a reason so the student can replace or correct this document." : "Confirm this document is valid and legible.") + "</p>" +
      (rejected ? '<label for="document-review-note">Review note <textarea id="document-review-note" name="note" maxlength="1000" rows="3" required></textarea></label>' : "") +
      '<div><button class="button button-secondary" type="button" data-modal-close>Cancel</button><button class="button button-primary" type="submit">' + (rejected ? "Reject document" : "Mark verified") + "</button></div></form>";
    modalShell(rejected ? "Reject document" : "Verify document", form);
  }

  async function submitDecision(form) {
    const action = form.dataset.actionValue;
    const reason = form.elements.reason ? form.elements.reason.value.trim() : "";
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const result = await api("/api/admin/registrations/" + activeRegistrationId + "/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: action, reason: reason })
      });
      window.EHSA.toast(action === "APPROVE" ? "Registration approved. SMS status: " + (result.sms ? result.sms.status : "Pending") + "." : "Registration decision saved.");
      await Promise.all([loadRows(), loadStats()]);
      renderReview(result);
    } catch (error) {
      button.disabled = false;
      window.EHSA.toast(error.message, "error");
    }
  }

  async function submitDocumentReview(form) {
    const documentId = Number(form.dataset.documentId);
    const status = form.dataset.documentResult;
    const note = form.elements.note ? form.elements.note.value.trim() : "";
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api("/api/admin/registrations/" + activeRegistrationId + "/documents/" + documentId, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: status, note: note })
      });
      window.EHSA.toast(status === "VERIFIED" ? "Document marked verified." : "Document review note saved.");
      await openReview(activeRegistrationId);
    } catch (error) {
      button.disabled = false;
      window.EHSA.toast(error.message, "error");
    }
  }

  async function retrySms(id) {
    const button = document.querySelector("[data-sms-retry]");
    if (button) button.disabled = true;
    try {
      const result = await api("/api/admin/registrations/" + Number(id) + "/sms/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
      window.EHSA.toast("SMS retry outcome: " + result.status + ".");
      await Promise.all([loadRows(), loadStats(), openReview(id)]);
    } catch (error) {
      if (button) button.disabled = false;
      window.EHSA.toast(error.message, "error");
    }
  }

  function init() {
    loadStats();
    loadBranches();
    loadRows();
    document.getElementById("registration-search").addEventListener("input", function () {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () { page = 1; loadRows(); }, 250);
    });
    document.getElementById("registration-filter").addEventListener("change", function () {
      page = 1;
      loadRows();
    });
    document.getElementById("registration-branch-filter").addEventListener("change", function () {
      page = 1;
      loadRows();
    });
    document.getElementById("registration-prev").addEventListener("click", function () {
      if (page > 1) { page -= 1; loadRows(); }
    });
    document.getElementById("registration-next").addEventListener("click", function () {
      if (page < totalPages) { page += 1; loadRows(); }
    });
    document.addEventListener("click", function (event) {
      const review = event.target.closest("[data-review]");
      const decision = event.target.closest("[data-decision]");
      const documentReview = event.target.closest("[data-document-review]");
      const smsRetry = event.target.closest("[data-sms-retry]");
      if (review) openReview(review.dataset.review);
      else if (decision) openDecision(decision.dataset.decision);
      else if (documentReview) openDocumentDecision(documentReview.dataset.documentReview, documentReview.dataset.documentStatus);
      else if (smsRetry) retrySms(smsRetry.dataset.smsRetry);
    });
    document.getElementById("modal-root").addEventListener("submit", function (event) {
      if (event.target.matches("[data-decision-form]")) {
        event.preventDefault();
        if (event.target.reportValidity()) submitDecision(event.target);
      } else if (event.target.matches("[data-document-form]")) {
        event.preventDefault();
        if (event.target.reportValidity()) submitDocumentReview(event.target);
      }
    });
    document.getElementById("modal-root").addEventListener("click", function (event) {
      if (event.target.closest("[data-modal-close]")) closeModal();
    });
  }

  init();
})();
