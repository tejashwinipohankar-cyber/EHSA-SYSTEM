(function () {
  "use strict";

  function redirectLiveServerPage() {
    const localHosts = ["localhost", "127.0.0.1", "[::1]"];
    if (window.location.protocol !== "http:" ||
        !localHosts.includes(window.location.hostname) ||
        window.location.port !== "5500") {
      return false;
    }

    const destination = new URL(window.location.href);
    destination.port = "3000";
    window.location.replace(destination.href);
    return true;
  }

  if (redirectLiveServerPage()) return;

  const form = document.getElementById("admin-signup-form");
  const messageNode = document.getElementById("admin-signup-message");
  const successNode = document.getElementById("admin-signup-success");

  function showError(message) {
    messageNode.textContent = message;
    messageNode.classList.remove("student-hidden");
  }

  function setBusy(button, busy) {
    button.disabled = busy;
    button.dataset.originalLabel = button.dataset.originalLabel || button.textContent.trim();
    button.textContent = busy ? "Submitting…" : button.dataset.originalLabel;
  }

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    messageNode.classList.add("student-hidden");
    const button = form.querySelector('[type="submit"]');
    const values = {
      fullName: form.elements.fullName.value.trim(),
      staffId: form.elements.staffId.value.trim(),
      designation: form.elements.designation.value,
      email: form.elements.email.value.trim().toLowerCase(),
      mobileNumber: form.elements.mobileNumber.value.trim(),
      password: form.elements.password.value,
      confirmPassword: form.elements.confirmPassword.value
    };
    form.elements.fullName.value = values.fullName;
    form.elements.staffId.value = values.staffId;
    form.elements.email.value = values.email;
    form.elements.mobileNumber.value = values.mobileNumber;

    const allowedDesignations = ["Faculty", "HOD", "Exam Coordinator", "Clerk", "Other"];
    if (values.fullName.length < 2 || values.fullName.length > 150 ||
        /[\u0000-\u001f\u007f]/.test(values.fullName)) {
      showError("Enter your full name using 2 to 150 characters.");
      form.elements.fullName.focus();
      return;
    }
    if (!values.staffId || values.staffId.length > 64 || /[\u0000-\u001f\u007f]/.test(values.staffId)) {
      showError("Enter a valid Staff ID / Employee ID (up to 64 characters).");
      form.elements.staffId.focus();
      return;
    }
    if (!allowedDesignations.includes(values.designation)) {
      showError("Select a valid designation.");
      form.elements.designation.focus();
      return;
    }
    if (values.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
      showError("Enter a valid official email address.");
      form.elements.email.focus();
      return;
    }
    const normalizedMobileNumber = values.mobileNumber.replace(/[\s()-]/g, "");
    if (!/^\+?[0-9]{10,15}$/.test(normalizedMobileNumber)) {
      showError("Enter a valid mobile number with 10 to 15 digits.");
      form.elements.mobileNumber.focus();
      return;
    }
    values.mobileNumber = normalizedMobileNumber;
    if (values.password.length < 1 || values.password.length > 1024) {
      showError("Password must contain 1 to 1024 characters.");
      form.elements.password.focus();
      return;
    }
    if (values.password !== values.confirmPassword) {
      showError("The password and confirmation do not match.");
      form.elements.confirmPassword.focus();
      return;
    }

    setBusy(button, true);
    try {
      const response = await fetch("/api/admin/auth/signup", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify(values)
      });
      const result = await response.json().catch(function () { return {}; });
      if (!response.ok) {
        throw new Error(typeof result.message === "string"
          ? result.message
          : "The signup request could not be completed. Try again later.");
      }

      form.classList.add("student-hidden");
      successNode.classList.remove("student-hidden");
    } catch (error) {
      showError(error.message || "EHSA could not be reached. Start the EHSA service and try again.");
    } finally {
      setBusy(button, false);
    }
  });

  document.querySelectorAll("[data-password-toggle]").forEach(function (toggle) {
    toggle.addEventListener("click", function () {
      const input = document.getElementById(toggle.dataset.passwordToggle);
      const visible = input.type === "password";
      input.type = visible ? "text" : "password";
      toggle.setAttribute("aria-label", visible ? "Hide password" : "Show password");
      toggle.innerHTML = '<i class="fa-regular ' + (visible ? "fa-eye-slash" : "fa-eye") + '"></i>';
    });
  });
})();
