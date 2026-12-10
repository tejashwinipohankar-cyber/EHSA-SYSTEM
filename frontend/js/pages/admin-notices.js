(function () {
  "use strict";
  if (!window.EHSA || document.body.dataset.page !== "notices") return;
  const EHSA = window.EHSA;
  let notices = [];

  async function api(path, options) {
    const response = await fetch(path, Object.assign({
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    }, options || {}));
    const payload = response.status === 204 ? {} : await response.json().catch(function () { return {}; });
    if (response.status === 401) location.replace("admin-login.html");
    if (!response.ok) throw new Error(payload.message || "Notice request failed.");
    return payload;
  }

  function render() {
    const table = document.getElementById("notice-table");
    table.innerHTML = notices.map(function (notice) {
      return "<tr><td><strong>" + EHSA.escapeHtml(notice.title) + "</strong><span class=\"cell-sub\">" +
        EHSA.escapeHtml(notice.body) + "</span></td><td>" + EHSA.escapeHtml(notice.category) +
        "</td><td><span class=\"status-pill " + (notice.isPublished ? "scheduled" : "cancelled") + "\">" +
        (notice.isPublished ? "Published" : "Draft") + "</span></td><td>" +
        EHSA.escapeHtml(notice.updatedAt) + "</td><td><div class=\"row-actions\">" +
        "<button class=\"row-action\" type=\"button\" data-notice-edit=\"" + notice.id + "\" aria-label=\"Edit notice\"><i class=\"fa-solid fa-pen\"></i></button>" +
        "<button class=\"row-action delete\" type=\"button\" data-notice-delete=\"" + notice.id + "\" aria-label=\"Delete notice\"><i class=\"fa-regular fa-trash-can\"></i></button></div></td></tr>";
    }).join("");
    document.getElementById("notice-empty").classList.toggle("hidden", notices.length > 0);
    document.getElementById("notice-summary").textContent =
      notices.length + (notices.length === 1 ? " notice" : " notices");
  }

  async function load() {
    try {
      notices = (await api("/api/admin/notices")).items || [];
      render();
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  function openForm(record) {
    EHSA.modal(record ? "Edit notice" : "Create notice",
      "Notices and guidelines are saved in the EHSA database.",
      [
        { name: "title", label: "Title", full: true },
        { name: "body", label: "Message", full: true },
        { name: "category", label: "Category", type: "select", options: ["NOTICE", "GUIDELINE"] },
        { name: "isPublished", label: "Publication", type: "select", options: ["false", "true"] }
      ],
      record ? Object.assign({}, record, { isPublished: record.isPublished ? "true" : "false" }) : { category: "NOTICE", isPublished: "false" },
      async function (values) {
        values.isPublished = values.isPublished === "true";
        try {
          await api(record ? "/api/admin/notices/" + record.id : "/api/admin/notices", {
            method: record ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(values)
          });
          EHSA.toast(record ? "Notice updated." : "Notice created.");
          await load();
        } catch (error) {
          EHSA.toast(error.message, "error");
          return false;
        }
      });
  }

  document.getElementById("notice-create").addEventListener("click", function () { openForm(); });
  document.addEventListener("click", function (event) {
    const edit = event.target.closest("[data-notice-edit]");
    const remove = event.target.closest("[data-notice-delete]");
    if (edit) openForm(notices.find(function (notice) { return notice.id === Number(edit.dataset.noticeEdit); }));
    if (remove) {
      const notice = notices.find(function (item) { return item.id === Number(remove.dataset.noticeDelete); });
      if (!notice) return;
      EHSA.confirmDelete("Delete notice " + notice.title + "?", async function () {
        try {
          await api("/api/admin/notices/" + notice.id, { method: "DELETE" });
          EHSA.toast("Notice deleted.");
          await load();
        } catch (error) {
          EHSA.toast(error.message, "error");
        }
      });
    }
  });
  load();
})();
