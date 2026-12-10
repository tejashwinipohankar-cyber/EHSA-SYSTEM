(function () {
  "use strict";
  if (!window.EHSA || document.body.dataset.page !== "activity") return;
  const EHSA = window.EHSA;

  async function load() {
    try {
      const response = await fetch("/api/admin/activity", {
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      const payload = await response.json().catch(function () { return {}; });
      if (response.status === 401) location.replace("admin-login.html");
      if (!response.ok) throw new Error(payload.message || "Activity log could not be loaded.");
      const items = payload.items || [];
      document.getElementById("activity-table").innerHTML = items.map(function (item) {
        return "<tr><td>" + EHSA.escapeHtml(item.createdAt) + "</td><td>" +
          EHSA.escapeHtml(item.adminName) + "</td><td>" +
          EHSA.escapeHtml(item.action) + "</td><td>" +
          EHSA.escapeHtml(item.details) + "</td></tr>";
      }).join("");
      document.getElementById("activity-empty").classList.toggle("hidden", items.length > 0);
      document.getElementById("activity-summary").textContent =
        items.length + (items.length === 1 ? " activity" : " activities");
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }
  load();
})();
