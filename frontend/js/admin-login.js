(function () {
  "use strict";

  const endpoints = {
    login: "/api/admin/auth/login",
    forgotPassword: "/api/admin/auth/forgot-password",
    health: "/api/health"
  };
  const localServiceOrigin = "http://127.0.0.1:3000";
  const localHosts = ["localhost", "127.0.0.1", "[::1]"];
  const messageNode = document.getElementById("admin-login-message");
  const loginForm = document.getElementById("admin-login-form");
  const forgotForm = document.getElementById("admin-forgot-form");
  const unavailableMessage =
    "Cannot reach EHSA at " + localServiceOrigin +
    ". Start the application with npm.cmd start from the EHSA SYSTEM folder.";

  function timeoutSignal() {
    return typeof AbortSignal !== "undefined" &&
      typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(5000)
      : undefined;
  }

  function showMessage(message, isError) {
    messageNode.textContent = message;
    messageNode.classList.toggle("student-alert-error", isError);
    messageNode.classList.toggle("student-alert-info", !isError);
    messageNode.classList.remove("student-hidden");
  }

  function isLocalHost() {
    return localHosts.includes(window.location.hostname);
  }

  function isCanonicalLocalOrigin() {
    return window.location.protocol === "http:" &&
      window.location.hostname === "127.0.0.1" &&
      window.location.port === "3000";
  }

  function localLoginDestination() {
    const path = window.location.pathname.startsWith("/pages/")
      ? window.location.pathname
      : "/pages/admin-login.html";
    const destination = new URL(path, localServiceOrigin);
    destination.search = window.location.search;
    destination.hash = window.location.hash;
    return destination.href;
  }

  async function checkBackendAvailability() {
    if (window.location.protocol === "file:" ||
        (isLocalHost() && !isCanonicalLocalOrigin())) {
      window.location.replace(localLoginDestination());
      return false;
    }

    if (window.location.protocol !== "https:" && !isCanonicalLocalOrigin()) {
      showMessage(
        "Open the admin sign-in through the EHSA application server. Live Server only serves static files.",
        true
      );
      return false;
    }

    let response;
    try {
      response = await fetch(endpoints.health, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: timeoutSignal()
      });
    } catch (error) {
      showMessage(
        error.name === "TimeoutError" || error.name === "AbortError"
          ? "EHSA did not respond to its health check within 5 seconds. Check the Node server."
          : unavailableMessage,
        true
      );
      return false;
    }

    let health = {};
    if (response.headers.get("content-type") &&
        response.headers.get("content-type").toLowerCase().includes("application/json")) {
      try {
        health = await response.json();
      } catch (_) {
        showMessage("EHSA returned an invalid health-check response. Check the Node server logs.", true);
        return false;
      }
    }
    if (response.ok) {
      if (health.status === "ok") return true;
      if (health.checks && health.checks.database === "unavailable") {
        showMessage(
          "EHSA is running, but its database is unavailable. Check backend/data/ehsa.sqlite and the Node server logs.",
          true
        );
        return false;
      }
      showMessage("EHSA responded, but its health check is not ready.", true);
      return false;
    }
    if (response.status === 404) {
      showMessage(
        "The server is reachable, but the EHSA API was not found. Open the Node app at " +
          localServiceOrigin + " instead of Live Server.",
        true
      );
    } else if (response.status === 503) {
      showMessage(
        health.checks && health.checks.database === "unavailable"
          ? "EHSA is running, but its database is unavailable. Check backend/data/ehsa.sqlite and the Node server logs."
          : "EHSA is running but unavailable (HTTP 503). Check the Node server logs.",
        true
      );
    } else {
      showMessage("EHSA health check failed (HTTP " + response.status + "). Check the Node server logs.", true);
    }
    return false;
  }

  async function request(path, payload) {
    if (window.location.protocol !== "https:" && !isCanonicalLocalOrigin()) {
      throw new Error(
        "Open the admin sign-in through the EHSA application server. Live Server only serves static files."
      );
    }

    let response;
    try {
      response = await fetch(path, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload),
        signal: timeoutSignal()
      });
    } catch (error) {
      throw new Error(
        error.name === "TimeoutError" || error.name === "AbortError"
          ? "EHSA did not respond to the sign-in request within 5 seconds. Check the Node server logs."
          : unavailableMessage
      );
    }

    let result = {};
    const contentType = response.headers.get("content-type") || "";
    if (contentType.toLowerCase().includes("application/json")) {
      try {
        result = await response.json();
      } catch (_) {
        throw new Error("EHSA returned an invalid response. Please contact your institution.");
      }
    }

    if (!response.ok) {
      if (path === endpoints.login && response.status === 401) {
        throw new Error("Invalid email or password.");
      }
      if (path === endpoints.login && response.status === 403 &&
          result.code === "ADMIN_PENDING") {
        throw new Error("Your administrator account is awaiting approval.");
      }
      if (response.status === 429) {
        throw new Error("Too many sign-in attempts. Please try again shortly.");
      }
      if (path === endpoints.forgotPassword &&
          result.code === "PASSWORD_RESET_NOT_CONFIGURED") {
        throw new Error(result.message);
      }
      if (response.status === 404) {
        throw new Error("The EHSA API endpoint was not found. Check the Node server and application URL.");
      }
      if (response.status >= 500) {
        throw new Error(
          result.message ||
            "EHSA returned a server error (HTTP " + response.status + "). Check the Node server logs."
        );
      }
      throw new Error(result.message || "The request could not be completed (HTTP " + response.status + ").");
    }

    return result;
  }

  function setBusy(button, busy, label) {
    if (busy) {
      if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.innerHTML = '<span class="admin-login-spinner" aria-hidden="true"></span><span>' +
        label + "</span>";
    } else {
      button.disabled = false;
      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
        delete button.dataset.originalHtml;
      }
    }
  }

  loginForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    messageNode.classList.add("student-hidden");
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

    const button = form.querySelector('[type="submit"]');
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;
    if (!email || !password) {
      showMessage("Enter your email address and password.", true);
      return;
    }

    setBusy(button, true, "Checking server…");
    try {
      if (!await checkBackendAvailability()) return;
      setBusy(button, true, "Signing in…");
      const result = await request(endpoints.login, {
        email: email,
        password: password,
        remember: form.elements.remember.checked,
        returnTo: new URLSearchParams(window.location.search).get("next")
      });
      if (typeof result.redirectTo !== "string") {
        throw new Error("Sign-in could not be completed. Please try again.");
      }
      const destination = new URL(result.redirectTo, window.location.origin);
      if (destination.origin !== window.location.origin) {
        throw new Error("Sign-in could not be completed. Please try again.");
      }
      window.location.assign(destination.href);
    } catch (error) {
      showMessage(error.message, true);
    } finally {
      setBusy(button, false);
    }
  });

  forgotForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    messageNode.classList.add("student-hidden");
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

    const button = form.querySelector('[type="submit"]');
    const email = form.elements.email.value.trim();
    if (!email) {
      showMessage("Enter your administrator email address.", true);
      return;
    }

    setBusy(button, true, "Sending…");
    try {
      await request(endpoints.forgotPassword, { email: email });
      showMessage("If the email is registered, password-reset instructions will be provided by your institution.", false);
      form.classList.add("student-hidden");
      loginForm.classList.remove("student-hidden");
    } catch (error) {
      showMessage(error.message, true);
    } finally {
      setBusy(button, false);
    }
  });

  document.querySelector("[data-admin-forgot-open]").addEventListener("click", function () {
    loginForm.classList.add("student-hidden");
    forgotForm.classList.remove("student-hidden");
    messageNode.classList.add("student-hidden");
    document.getElementById("admin-forgot-email").focus();
  });

  document.querySelector("[data-admin-forgot-cancel]").addEventListener("click", function () {
    forgotForm.classList.add("student-hidden");
    loginForm.classList.remove("student-hidden");
    messageNode.classList.add("student-hidden");
  });

  document.querySelector("[data-admin-password-toggle]").addEventListener("click", function (event) {
    const input = document.getElementById("admin-password");
    const visible = input.type === "password";
    input.type = visible ? "text" : "password";
    event.currentTarget.setAttribute("aria-label", visible ? "Hide password" : "Show password");
    event.currentTarget.innerHTML = '<i class="fa-regular ' + (visible ? "fa-eye-slash" : "fa-eye") + '"></i>';
  });

  checkBackendAvailability();
})();
