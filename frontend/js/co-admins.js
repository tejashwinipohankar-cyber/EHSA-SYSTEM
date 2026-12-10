(function () {
  "use strict";
  if (!window.EHSA || document.body.dataset.page !== "co-admins") return;

  const EHSA = window.EHSA;
  const table = document.getElementById("co-admins-table");
  const search = document.getElementById("co-admin-search");
  const summary = document.getElementById("co-admin-summary");
  const empty = document.getElementById("co-admins-empty");
  const modules = [
    ["students", "Students"],
    ["registrations", "Registrations"],
    ["exams", "Examinations"],
    ["rooms", "Rooms"],
    ["seating", "Seating"],
    ["invigilators", "Invigilators"],
    ["reports", "Reports"]
  ];
  let accounts = [];

  function statusLabel(status) {
    return String(status || "").toLowerCase().replace(/_/g, " ");
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const filtered = accounts.filter(function (account) {
      return [
        account.fullName,
        account.staffId,
        account.designation,
        account.email,
        account.collegeName,
        account.mobileNumber,
        account.status
      ].join(" ").toLowerCase().includes(query);
    });

    summary.textContent = accounts.length + (accounts.length === 1 ? " Co-Admin account" : " Co-Admin accounts");
    empty.classList.toggle("hidden", filtered.length > 0);
    table.innerHTML = filtered.map(function (account) {
      const permissions = Array.isArray(account.permissions) ? account.permissions : [];
      const permissionControls = account.status === "PENDING"
        ? '<fieldset class="co-admin-permissions"><legend>Grant access</legend>' +
          modules.map(function (module) {
            return '<label><input type="checkbox" name="permissions" value="' + module[0] + '"><span>' + module[1] + "</span></label>";
          }).join("") + "</fieldset>"
        : '<div class="co-admin-permission-list">' +
          (permissions.length
            ? permissions.map(function (permission) {
              const label = modules.find(function (module) { return module[0] === permission; });
              return '<span class="co-admin-permission">' + EHSA.escapeHtml(label ? label[1] : permission) + "</span>";
            }).join("")
            : '<span class="muted">No modules assigned</span>') + "</div>";

      let actionButtons = "";
      if (account.status === "PENDING") {
        actionButtons += '<button class="button button-primary" type="button" data-co-admin-action="approve" data-id="' + account.id + '">Approve</button>' +
          '<button class="button button-secondary" type="button" data-co-admin-action="reject" data-id="' + account.id + '">Reject</button>';
      } else if (account.status === "ACTIVE") {
        actionButtons += '<button class="button button-secondary" type="button" data-co-admin-action="suspend" data-id="' + account.id + '">Deactivate</button>';
      } else if (account.status === "SUSPENDED") {
        actionButtons += '<button class="button button-secondary" type="button" data-co-admin-action="activate" data-id="' + account.id + '">Activate</button>';
      }
      actionButtons += '<button class="button button-danger" type="button" data-co-admin-action="remove" data-id="' + account.id + '">Remove</button>';

      return '<tr data-co-admin-row="' + account.id + '">' +
        '<td><div class="co-admin-identity"><strong>' + EHSA.escapeHtml(account.fullName || "Name not provided") + '</strong>' +
        '<span>' + EHSA.escapeHtml(account.email) + '</span><small>Staff ID: ' +
        EHSA.escapeHtml(account.staffId || "Not provided") + " · " +
        EHSA.escapeHtml(account.designation || "Not provided") + "</small><small>" +
        EHSA.escapeHtml(account.collegeName) +
        (account.mobileNumber ? " · " + EHSA.escapeHtml(account.mobileNumber) : "") + "</small></div></td>" +
        '<td><span class="status-pill ' + EHSA.statusClass(statusLabel(account.status)) + '">' +
        EHSA.escapeHtml(statusLabel(account.status)) + "</span></td>" +
        "<td>" + permissionControls + "</td>" +
        '<td><div class="co-admin-actions">' + actionButtons + "</div></td></tr>";
    }).join("");
  }

  async function loadAccounts() {
    summary.textContent = "Loading accounts…";
    try {
      const response = await fetch("../api/admin/co-admins", {
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      const result = await response.json().catch(function () { return {}; });
      if (!response.ok) {
        throw new Error(typeof result.message === "string"
          ? result.message
          : "Co-Admin accounts could not be loaded.");
      }
      accounts = Array.isArray(result.items) ? result.items : [];
      render();
    } catch (error) {
      accounts = [];
      render();
      summary.textContent = error.message || "Co-Admin accounts could not be loaded.";
      EHSA.toast(summary.textContent, "error");
    }
  }

  async function applyAction(button) {
    const id = button.dataset.id;
    const action = button.dataset.coAdminAction;
    if (action === "remove" &&
        !window.confirm("Remove this Co-Admin account? This cannot be undone.")) {
      return;
    }

    const options = { method: action === "remove" ? "DELETE" : "PATCH" };
    if (action !== "remove") {
      const row = table.querySelector('[data-co-admin-row="' + id + '"]');
      const selectedPermissions = action === "approve"
        ? Array.from(row.querySelectorAll('input[name="permissions"]:checked')).map(function (input) {
          return input.value;
        })
        : undefined;
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify({
        action: action.toUpperCase(),
        permissions: selectedPermissions
      });
    }

    button.disabled = true;
    try {
      const response = await fetch("../api/admin/co-admins/" + encodeURIComponent(id), Object.assign({
        credentials: "same-origin",
        cache: "no-store",
        headers: Object.assign({ Accept: "application/json" }, options.headers || {})
      }, options));
      const result = response.status === 204 ? {} : await response.json().catch(function () { return {}; });
      if (!response.ok) {
        throw new Error(typeof result.message === "string"
          ? result.message
          : "The Co-Admin change could not be saved.");
      }
      EHSA.toast("Co-Admin account updated.");
      await loadAccounts();
    } catch (error) {
      button.disabled = false;
      EHSA.toast(error.message || "The Co-Admin change could not be saved.", "error");
    }
  }

  table.addEventListener("click", function (event) {
    const button = event.target.closest("[data-co-admin-action]");
    if (button) applyAction(button);
  });
  search.addEventListener("input", render);
  document.getElementById("co-admin-refresh").addEventListener("click", loadAccounts);
  loadAccounts();
})();
