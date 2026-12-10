(function () {
  "use strict";
  if (document.body.dataset.page !== "qr-verification" || !window.EHSA) return;

  const examSelect = document.getElementById("qr-exam");
  const tokenInput = document.getElementById("qr-token");
  const video = document.getElementById("qr-video");
  let cameraStream = null;
  let animationFrame = 0;
  let scanInProgress = false;

  async function api(path, options) {
    const response = await fetch(path, Object.assign({
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    }, options || {}));
    const payload = await response.json().catch(function () { return {}; });
    if (response.status === 401) location.replace("admin-login.html");
    if (!response.ok) {
      const error = new Error(payload.message || "QR verification request failed.");
      error.payload = payload;
      throw error;
    }
    return payload;
  }

  function showResult(payload, error) {
    const result = document.getElementById("qr-result");
    const code = payload.verificationStatus || payload.code || "ERROR";
    const content = {
      VALID: ["Ticket verified", "Attendance recorded as present.", "success"],
      VALID_TICKET: ["Ticket verified", "Attendance recorded as present.", "success"],
      ALREADY_CHECKED_IN: ["Already checked in", "This student's attendance was already recorded.", "warning"],
      INVALID: ["Invalid ticket", "This token does not match a valid ticket.", "error"],
      INVALID_TICKET: ["Invalid ticket", payload.message, "error"],
      WRONG_EXAM: ["Wrong examination", payload.message, "error"],
      EXPIRED: ["Ticket expired", payload.message, "error"],
      TICKET_EXPIRED: ["Ticket expired", payload.message, "error"],
      REVOKED: ["Ticket revoked", payload.message, "error"],
      TICKET_REVOKED: ["Ticket revoked", payload.message, "error"]
    }[code] || ["Verification failed", (error && error.message) || payload.message || "The ticket could not be verified.", "error"];
    document.getElementById("qr-result-title").textContent = content[0];
    document.getElementById("qr-result-message").textContent = payload.message || content[1];
    result.dataset.state = content[2];
    result.classList.remove("hidden");

    const details = document.getElementById("qr-result-details");
    if (payload.student) {
      document.getElementById("qr-student").textContent = payload.student.name || "—";
      document.getElementById("qr-roll").textContent = payload.student.rollNumber || "—";
      document.getElementById("qr-examination").textContent =
        payload.examination && payload.examination.name || "—";
      document.getElementById("qr-seat").textContent =
        payload.hall ? payload.hall.number + " · " + payload.hall.seatNumber : "—";
      document.getElementById("qr-attendance").textContent = payload.attendanceStatus || "—";
      details.classList.remove("hidden");
    } else {
      details.classList.add("hidden");
    }
  }

  async function verifyToken(token) {
    const examId = examSelect.value;
    if (!examId) {
      window.EHSA.toast("Choose an examination before scanning a ticket.", "error");
      examSelect.focus();
      return;
    }
    if (!token || token.length > 128) {
      window.EHSA.toast("Enter a valid ticket token.", "error");
      tokenInput.focus();
      return;
    }
    scanInProgress = true;
    try {
      const payload = await api("/api/admin/qr/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ examId: examId, token: token })
      });
      showResult(payload);
    } catch (error) {
      showResult(error.payload || {}, error);
    } finally {
      scanInProgress = false;
    }
  }

  async function loadExams() {
    const payload = await api("/api/admin/qr/exams");
    const items = payload.items || [];
    examSelect.innerHTML = '<option value="">Select an examination</option>' +
      items.map(function (exam) {
        return '<option value="' + window.EHSA.escapeHtml(exam.id) + '">' +
          window.EHSA.escapeHtml(exam.name + " · " + exam.date) + "</option>";
      }).join("");
    if (!items.length) {
      document.getElementById("qr-camera-help").textContent =
        "No published seating plans are available. Publish a seating plan before verifying tickets.";
    }
  }

  function stopCamera() {
    if (animationFrame) window.cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    if (cameraStream) {
      cameraStream.getTracks().forEach(function (track) { track.stop(); });
      cameraStream = null;
    }
    video.srcObject = null;
    document.getElementById("qr-video-wrap").classList.add("hidden");
    document.getElementById("qr-camera-start").classList.remove("hidden");
    document.getElementById("qr-camera-stop").classList.add("hidden");
  }

  async function startCamera() {
    if (!examSelect.value) {
      window.EHSA.toast("Choose an examination before starting the scanner.", "error");
      examSelect.focus();
      return;
    }
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      document.getElementById("qr-camera-help").textContent =
        "Camera access requires HTTPS or localhost. You can still enter the ticket token manually.";
      return;
    }
    if (!("BarcodeDetector" in window)) {
      document.getElementById("qr-camera-help").textContent =
        "This browser does not support native QR detection. Use the manual token field instead.";
      return;
    }
    try {
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false
      });
      video.srcObject = cameraStream;
      await video.play();
      document.getElementById("qr-video-wrap").classList.remove("hidden");
      document.getElementById("qr-camera-start").classList.add("hidden");
      document.getElementById("qr-camera-stop").classList.remove("hidden");
      document.getElementById("qr-camera-help").textContent = "Point the camera at the student's EHSA QR ticket.";

      async function scanFrame() {
        if (!cameraStream) return;
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !scanInProgress) {
          try {
            const detected = await detector.detect(video);
            if (detected.length && detected[0].rawValue) {
              const token = detected[0].rawValue.trim();
              tokenInput.value = token;
              stopCamera();
              await verifyToken(token);
              return;
            }
          } catch (error) {
            stopCamera();
            document.getElementById("qr-camera-help").textContent =
              "The camera could not read this QR code. Check camera access or enter the token manually.";
            return;
          }
        }
        animationFrame = window.requestAnimationFrame(scanFrame);
      }
      animationFrame = window.requestAnimationFrame(scanFrame);
    } catch (error) {
      stopCamera();
      document.getElementById("qr-camera-help").textContent =
        "Camera access failed. Allow camera permission or use the manual token field.";
    }
  }

  document.getElementById("qr-verification-form").addEventListener("submit", function (event) {
    event.preventDefault();
    verifyToken(tokenInput.value.trim());
  });
  document.getElementById("qr-camera-start").addEventListener("click", startCamera);
  document.getElementById("qr-camera-stop").addEventListener("click", stopCamera);
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) stopCamera();
  });
  window.addEventListener("pagehide", stopCamera);
  loadExams().catch(function (error) {
    window.EHSA.toast(error.message, "error");
    examSelect.innerHTML = '<option value="">Examinations unavailable</option>';
  });
})();
