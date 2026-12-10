(function () {
  "use strict";

  function redirectLiveServerPage() {
    const localHosts = ["localhost", "127.0.0.1", "[::1]"];
    if (window.location.protocol !== "http:" ||
        !localHosts.includes(window.location.hostname) ||
        window.location.port !== "5500") {
      return false;
    }

    // Live Server sirf static files chalata hai, isliye EHSA API Node origin par bhejenge.
    const destination = new URL(window.location.href);
    destination.port = "3000";
    window.location.replace(destination.href);
    return true;
  }

  if (redirectLiveServerPage()) return;

  const page = document.body.dataset.registrationPage;
  const MAX_FILE_SIZE = 5 * 1024 * 1024;
  const statusLabels = {
    PENDING: ["Pending approval", "Your registration is with the college administration for review."],
    APPROVED: ["Approved", "Your student account is approved. You can now sign in to the Student Portal."],
    REJECTED: ["Registration rejected", "Review the reason below and contact the college administration if you need help."],
    CORRECTION_REQUIRED: ["Corrections requested", "Update the permitted details below and resubmit your registration."]
  };

  function showError(node, message) {
    node.textContent = message;
    node.classList.remove("student-hidden");
  }

  function clearError(node) {
    node.textContent = "";
    node.classList.add("student-hidden");
  }

  function ensureSecureOrigin() {
    const developmentHosts = ["localhost", "127.0.0.1", "[::1]"];
    if (location.protocol !== "https:" &&
        !(location.protocol === "http:" && developmentHosts.includes(location.hostname))) {
      throw new Error("EHSA registration requires a secure HTTPS connection.");
    }
  }

  async function api(path, options) {
    ensureSecureOrigin();
    const config = Object.assign({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    }, options || {});
    config.headers = Object.assign({ Accept: "application/json" }, config.headers || {});
    const response = await fetch(path, config);
    let payload = {};
    if (response.status !== 204) {
      try {
        payload = await response.json();
      } catch (_) {
        throw new Error("EHSA returned an unexpected response. Try again later.");
      }
    }
    if (!response.ok) {
      const error = new Error(payload.message || "EHSA could not complete this request.");
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function selectedFiles(input) {
    return Array.from(input.files || []);
  }

  function validateFiles(input, allowedTypes, maximumCount) {
    const files = selectedFiles(input);
    if (maximumCount && files.length > maximumCount) {
      throw new Error("Select no more than " + maximumCount + " files.");
    }
    files.forEach(function (file) {
      if (file.size < 1 || file.size > MAX_FILE_SIZE) {
        throw new Error("Each file must be smaller than 5 MB.");
      }
      if (!allowedTypes.includes(file.type)) {
        throw new Error("Select a supported JPEG, PNG or PDF file.");
      }
    });
    return files;
  }

  function buildMultipart(payload, photoInput, documentInput) {
    const body = new FormData();
    body.append("registration", JSON.stringify(payload));
    const photo = photoInput && photoInput.files[0];
    if (photo) body.append("photo", photo, photo.name);
    if (documentInput) {
      validateFiles(documentInput, ["image/jpeg", "image/png", "application/pdf"], 5)
        .forEach(function (file) {
          body.append("documents", file, file.name);
          body.append("documentTypes", "SUPPORTING");
        });
    }
    return body;
  }

  function initRegister() {
    const form = document.getElementById("registration-form");
    const errorNode = document.getElementById("registration-error");
    const steps = Array.from(form.querySelectorAll("[data-step]"));
    const indicators = Array.from(document.querySelectorAll("[data-step-indicator]"));
    const previous = document.getElementById("registration-previous");
    const next = document.getElementById("registration-next");
    const submit = document.getElementById("registration-submit");
    const photoInput = document.getElementById("registration-photo");
    const documentsInput = document.getElementById("registration-documents");
    let currentStep = 0;

    function renderStep() {
      steps.forEach(function (step, index) {
        step.classList.toggle("student-hidden", index !== currentStep);
      });
      indicators.forEach(function (indicator, index) {
        indicator.classList.toggle("is-current", index === currentStep);
        indicator.classList.toggle("is-complete", index < currentStep);
      });
      previous.disabled = currentStep === 0;
      next.classList.toggle("student-hidden", currentStep === steps.length - 1);
      submit.classList.toggle("student-hidden", currentStep !== steps.length - 1);
    }

    function currentStepIsValid() {
      const inputs = Array.from(steps[currentStep].querySelectorAll("input, select"));
      for (const input of inputs) {
        if (input.name === "photo" || input.name === "documents") continue;
        if (!input.checkValidity()) {
          input.reportValidity();
          return false;
        }
      }
      if (currentStep === 3) {
        const password = form.elements.password;
        const confirmation = form.elements.confirmPassword;
        if (password.value !== confirmation.value) {
          confirmation.setCustomValidity("Passwords do not match.");
          confirmation.reportValidity();
          confirmation.setCustomValidity("");
          return false;
        }
      }
      return true;
    }

    next.addEventListener("click", function () {
      clearError(errorNode);
      if (!currentStepIsValid()) return;
      currentStep = Math.min(currentStep + 1, steps.length - 1);
      renderStep();
      steps[currentStep].querySelector("input,select")?.focus();
    });
    previous.addEventListener("click", function () {
      clearError(errorNode);
      currentStep = Math.max(currentStep - 1, 0);
      renderStep();
      steps[currentStep].querySelector("input,select")?.focus();
    });

    photoInput.addEventListener("change", function () {
      const file = photoInput.files[0];
      const preview = document.getElementById("registration-photo-preview");
      const placeholder = document.getElementById("registration-photo-placeholder");
      if (!file) return;
      try {
        validateFiles(photoInput, ["image/jpeg", "image/png"], 1);
      } catch (error) {
        photoInput.value = "";
        showError(errorNode, error.message);
        return;
      }
      const reader = new FileReader();
      reader.addEventListener("load", function () {
        preview.src = reader.result;
        preview.classList.remove("student-hidden");
        placeholder.classList.add("student-hidden");
      });
      reader.readAsDataURL(file);
    });
    documentsInput.addEventListener("change", function () {
      const list = document.getElementById("registration-document-list");
      try {
        const files = validateFiles(documentsInput, ["image/jpeg", "image/png", "application/pdf"], 5);
        list.textContent = files.length ? files.map(function (file) { return file.name; }).join(", ") : "Up to five JPEG, PNG or PDF files, 5 MB each.";
        clearError(errorNode);
      } catch (error) {
        documentsInput.value = "";
        list.textContent = "Up to five JPEG, PNG or PDF files, 5 MB each.";
        showError(errorNode, error.message);
      }
    });

    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      clearError(errorNode);
      if (currentStep !== steps.length - 1 || !currentStepIsValid()) return;
      let documentFiles;
      try {
        documentFiles = validateFiles(documentsInput, ["image/jpeg", "image/png", "application/pdf"], 5);
      } catch (error) {
        showError(errorNode, error.message);
        return;
      }
      const payload = {
        fullName: form.elements.fullName.value.trim(),
        dateOfBirth: form.elements.dateOfBirth.value,
        gender: form.elements.gender.value,
        studentId: form.elements.studentId.value.trim(),
        rollNumber: form.elements.rollNumber.value.trim(),
        course: form.elements.course.value.trim(),
        branchCode: form.elements.branchCode.value,
        academicYear: form.elements.academicYear.value.trim(),
        currentYear: form.elements.currentYear.value,
        semester: form.elements.semester.value,
        division: form.elements.division.value.trim(),
        academicSession: form.elements.academicSession.value.trim(),
        mobileNumber: form.elements.mobileNumber.value.trim(),
        email: form.elements.email.value.trim(),
        address: form.elements.address.value.trim(),
        city: form.elements.city.value.trim(),
        state: form.elements.state.value.trim(),
        pinCode: form.elements.pinCode.value.trim(),
        password: form.elements.password.value,
        confirmPassword: form.elements.confirmPassword.value,
        termsAccepted: form.elements.termsAccepted.checked
      };
      submit.disabled = true;
      submit.setAttribute("aria-busy", "true");
      try {
        const result = await api("/api/student/registration", {
          method: "POST",
          body: buildMultipart(payload, photoInput, documentsInput)
        });
        form.classList.add("student-hidden");
        document.querySelector(".registration-stepper").classList.add("student-hidden");
        const success = document.getElementById("registration-success");
        document.getElementById("registration-success-copy").textContent =
          "Your registration for roll number " + result.rollNumber +
          " has been saved securely. You can check its status with your roll number and password.";
        success.classList.remove("student-hidden");
        success.focus();
      } catch (error) {
        showError(errorNode, error.message);
        if (error.status === 503) {
          errorNode.textContent += " Your entries remain on this page; please submit again later.";
        }
      } finally {
        submit.disabled = false;
        submit.removeAttribute("aria-busy");
      }
    });
    renderStep();
  }

  function initStatus() {
    const lookupForm = document.getElementById("status-lookup-form");
    const correctionForm = document.getElementById("correction-form");
    const errorNode = document.getElementById("status-error");
    const result = document.getElementById("status-result");
    let verifiedCredentials = null;

    function renderStatus(payload) {
      const status = payload.registrationStatus;
      const definition = statusLabels[status] || ["Status unavailable", "Contact your institution for assistance."];
      const pill = document.getElementById("status-pill");
      pill.textContent = definition[0];
      pill.className = "registration-status-pill status-" + status.toLowerCase().replace(/_/g, "-");
      document.getElementById("status-heading").textContent = definition[0];
      document.getElementById("status-message").textContent = payload.message || definition[1];
      result.classList.remove("student-hidden");
      const loginLink = document.getElementById("status-login-link");
      loginLink.classList.toggle("student-hidden", status !== "APPROVED");
      correctionForm.classList.toggle("student-hidden", status !== "CORRECTION_REQUIRED");
      if (status === "CORRECTION_REQUIRED" && payload.student) {
        const fields = payload.student;
        ["fullName", "dateOfBirth", "gender", "email", "mobileNumber", "address", "city", "state", "pinCode"].forEach(function (name) {
          if (correctionForm.elements[name]) correctionForm.elements[name].value = fields[name] || "";
        });
        correctionForm.elements.rollNumber.value = verifiedCredentials.rollNumber;
        correctionForm.elements.password.value = verifiedCredentials.password;
      }
    }

    lookupForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      clearError(errorNode);
      const button = lookupForm.querySelector('[type="submit"]');
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      const credentials = {
        rollNumber: lookupForm.elements.rollNumber.value.trim(),
        password: lookupForm.elements.password.value
      };
      try {
        const payload = await api("/api/student/registration/status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(credentials)
        });
        verifiedCredentials = credentials;
        renderStatus(payload);
      } catch (error) {
        showError(errorNode, error.message);
      } finally {
        button.disabled = false;
        button.removeAttribute("aria-busy");
      }
    });

    correctionForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      clearError(errorNode);
      if (!correctionForm.reportValidity()) return;
      const button = correctionForm.querySelector('[type="submit"]');
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      const payload = {
        rollNumber: correctionForm.elements.rollNumber.value,
        password: correctionForm.elements.password.value,
        fullName: correctionForm.elements.fullName.value.trim(),
        dateOfBirth: correctionForm.elements.dateOfBirth.value,
        gender: correctionForm.elements.gender.value,
        email: correctionForm.elements.email.value.trim(),
        mobileNumber: correctionForm.elements.mobileNumber.value.trim(),
        address: correctionForm.elements.address.value.trim(),
        city: correctionForm.elements.city.value.trim(),
        state: correctionForm.elements.state.value.trim(),
        pinCode: correctionForm.elements.pinCode.value.trim()
      };
      const photo = document.getElementById("correction-photo");
      const documents = document.getElementById("correction-documents");
      try {
        validateFiles(photo, ["image/jpeg", "image/png"], 1);
        validateFiles(documents, ["image/jpeg", "image/png", "application/pdf"], 5);
        const response = await api("/api/student/registration/resubmit", {
          method: "POST",
          body: buildMultipart(payload, photo, documents)
        });
        correctionForm.classList.add("student-hidden");
        document.getElementById("status-pill").textContent = "Pending approval";
        document.getElementById("status-pill").className = "registration-status-pill status-pending";
        document.getElementById("status-heading").textContent = "Corrections submitted";
        document.getElementById("status-message").textContent = response.message;
      } catch (error) {
        showError(errorNode, error.message);
      } finally {
        button.disabled = false;
        button.removeAttribute("aria-busy");
      }
    });
  }

  if (page === "register") initRegister();
  if (page === "status") initStatus();
})();
