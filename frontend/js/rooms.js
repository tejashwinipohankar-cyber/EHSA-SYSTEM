(function () {
  "use strict";
  if (document.body.dataset.page !== "rooms" || !window.EHSA) return;
  const EHSA = window.EHSA;
  const search = document.getElementById("room-search");
  const filter = document.getElementById("room-status-filter");
  const tbody = document.getElementById("rooms-table");
  const empty = document.getElementById("rooms-empty");
  let rooms = [];

  async function api(path, options) {
    const response = await fetch(path, Object.assign({
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    }, options || {}));
    const payload = response.status === 204 ? {} : await response.json().catch(function () { return {}; });
    if (response.status === 401) location.replace("admin-login.html");
    if (!response.ok) throw new Error(payload.message || "Hall request failed.");
    return payload;
  }

  function renderLayout(room) {
    const grid = [];
    for (let row = 1; row <= Number(room.rows); row++) {
      const seats = [];
      for (let bench = 1; bench <= Number(room.benchesPerRow); bench++) {
        const seatsPerBench = Math.max(1, Number(room.seatsPerBench || 2));
        if (seatsPerBench === 1) {
          seats.push('<span class="seat">' + row + "-B" + bench + "-SINGLE</span>");
        } else {
          seats.push('<span class="seat">' + row + "-B" + bench + "-L</span>");
          seats.push('<span class="seat">' + row + "-B" + bench + "-R</span>");
        }
      }
      grid.push('<div class="seat-row"><span class="row-label">R' + row + "</span>" + seats.join("") + "</div>");
    }
    EHSA.modal("Visual hall layout · " + room.roomCode,
      "Rows and benches from the saved hall configuration.",
      [{ name: "layoutPreview", label: "Layout", full: true, type: "text", value: "Layout preview below", required: false }],
      {},
      function () { return false; });
    const modalPreview = document.querySelector(".modal-form");
    if (modalPreview) {
      const preview = document.createElement("div");
      preview.className = "seat-grid";
      preview.innerHTML = grid.join("");
      modalPreview.prepend(preview);
    }
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const rows = rooms.filter(function (room) {
      const matchesStatus = !filter.value || room.status === filter.value;
      return matchesStatus && [room.roomCode, room.name, room.building, room.floor]
        .join(" ").toLowerCase().includes(query);
    });
    tbody.innerHTML = rows.map(function (room) {
      return "<tr>" +
        "<td><span class=\"exam-name\">" + EHSA.escapeHtml(room.roomCode) + "</span>" +
        "<span class=\"exam-code\">" + EHSA.escapeHtml(room.name) + "</span></td>" +
        "<td>" + EHSA.escapeHtml(room.building) + "</td>" +
        "<td>" + EHSA.escapeHtml(room.floor) + "</td>" +
        "<td>" + EHSA.escapeHtml(room.rows) + " rows × " + EHSA.escapeHtml(room.benchesPerRow) + " benches</td>" +
        "<td>" + EHSA.escapeHtml(room.capacity) + " seats" +
        "<span class=\"cell-sub\">" + EHSA.escapeHtml(room.accessibleSeats) + " accessible</span></td>" +
        "<td><span class=\"status-pill " + (room.isActive ? "scheduled" : "cancelled") + "\">" +
        (room.isActive ? EHSA.escapeHtml(room.status) : "Inactive") + "</span></td>" +
        "<td><div class=\"row-actions\">" +
        "<button class=\"row-action\" type=\"button\" data-room-layout=\"" + EHSA.escapeHtml(room.roomCode) + "\" aria-label=\"View hall layout\"><i class=\"fa-solid fa-table-cells-large\"></i></button>" +
        "<button class=\"row-action\" type=\"button\" data-room-edit=\"" + EHSA.escapeHtml(room.roomCode) + "\" aria-label=\"Edit hall\"><i class=\"fa-solid fa-pen\"></i></button>" +
        "<button class=\"row-action delete\" type=\"button\" data-room-delete=\"" + EHSA.escapeHtml(room.roomCode) + "\" aria-label=\"Deactivate hall\"><i class=\"fa-regular fa-trash-can\"></i></button>" +
        "</div></td></tr>";
    }).join("");
    empty.classList.toggle("hidden", rows.length > 0);
    document.getElementById("room-count").textContent = rooms.length;
    document.getElementById("room-capacity").textContent =
      rooms.reduce(function (sum, room) { return sum + Number(room.capacity || 0); }, 0);
    document.getElementById("room-available-count").textContent =
      rooms.filter(function (room) { return room.isActive && room.status === "Available"; }).length;
  }

  async function loadRooms() {
    try {
      const result = await api("/api/admin/rooms");
      rooms = result.items || [];
      render();
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  async function loadFloorOverview() {
    const floor = document.getElementById("floor-overview-filter").value;
    const date = document.getElementById("floor-overview-date").value;
    const session = document.getElementById("floor-overview-session").value;
    const params = new URLSearchParams();
    if (floor) params.set("floor", floor);
    if (date) params.set("date", date);
    if (session) params.set("session", session);
    try {
      const result = await api("/api/admin/rooms/overview?" + params.toString());
      const content = document.getElementById("floor-overview-content");
      content.textContent = "";
      Object.keys(result.sections || {}).forEach(function (label) {
        const section = document.createElement("article");
        section.className = "panel";
        const heading = document.createElement("h2");
        heading.textContent = label;
        section.appendChild(heading);
        (result.sections[label] || []).forEach(function (room) {
          const row = document.createElement("div");
          row.className = "utilization-row";
          const name = document.createElement("strong");
          name.textContent = room.roomCode + " | Capacity " + room.capacity +
            " | Occupied " + room.occupied + " | Available " + room.available;
          row.appendChild(name);
          section.appendChild(row);
        });
        content.appendChild(section);
      });
      if (!Object.keys(result.sections || {}).length) {
        content.textContent = "No halls match the selected floor filters.";
      }
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  function openRoomForm(record) {
    EHSA.modal(record ? "Edit examination hall" : "Add examination hall",
      "Hall details and capacity are saved in the EHSA database.",
      [
        { name: "building", label: "Building name", placeholder: "e.g. Main Block" },
        { name: "floorCode", label: "Floor", type: "select", options: ["GF", "FF", "SF", "TF", "CUSTOM"] },
        { name: "hallNumber", label: "Hall number", type: "number", min: 1, required: false },
        { name: "roomCode", label: "Hall code", placeholder: "Auto: GF 01" },
        { name: "name", label: "Hall name", placeholder: "e.g. Main Examination Hall" },
        { name: "floor", label: "Floor", placeholder: "Ground / 1st" },
        { name: "rows", label: "Number of rows", type: "number", min: 1 },
        { name: "benchesPerRow", label: "Benches per row", type: "number", min: 1 },
        { name: "seatsPerBench", label: "Seats per bench", type: "number", min: 1, max: 2 },
        { name: "capacity", label: "Total seating capacity", type: "number", min: 1, required: false },
        { name: "accessibleSeats", label: "Accessible seats", type: "number", min: 0, required: false },
        { name: "status", label: "Status", type: "select", options: ["Available", "Occupied"] },
        { name: "isActive", label: "Active", type: "select", options: ["true", "false"], required: false }
      ],
      record ? Object.assign({}, record, { isActive: record.isActive ? "true" : "false" }) : {
        building: "",
        floorCode: "GF",
        hallNumber: 1,
        roomCode: "",
        floor: "Ground Floor",
        rows: 5,
        benchesPerRow: 10,
        seatsPerBench: 2,
        capacity: 100,
        accessibleSeats: 0,
        status: "Available",
        isActive: "true"
      },
      async function (values) {
        values.rows = Number(values.rows);
        values.benchesPerRow = Number(values.benchesPerRow);
        values.seatsPerBench = Number(values.seatsPerBench);
        values.hallNumber = values.hallNumber ? Number(values.hallNumber) : null;
        values.accessibleSeats = Number(values.accessibleSeats || 0);
        values.isActive = values.isActive !== "false";
        values.capacity = values.rows * values.benchesPerRow * values.seatsPerBench;
        if (!values.roomCode) {
          values.roomCode = values.floorCode + " " + String(values.hallNumber || 1).padStart(2, "0");
        }
        if (!values.name) values.name = values.roomCode;
        try {
          await api(record ? "/api/admin/rooms/" + encodeURIComponent(record.roomCode) : "/api/admin/rooms", {
            method: record ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(values)
          });
          EHSA.toast(record ? "Hall updated." : "Hall added.");
          await loadRooms();
        } catch (error) {
          EHSA.toast(error.message, "error");
          return false;
        }
      });
    setTimeout(function () {
      const form = document.querySelector(".modal-form");
      if (!form) return;
      const floorCode = form.elements.floorCode;
      const hallNumber = form.elements.hallNumber;
      const roomCode = form.elements.roomCode;
      const hallName = form.elements.name;
      const rows = form.elements.rows;
      const benches = form.elements.benchesPerRow;
      const seats = form.elements.seatsPerBench;
      const capacity = form.elements.capacity;
      const floor = form.elements.floor;
      if (record) {
        roomCode.dataset.edited = "true";
        hallName.dataset.edited = "true";
        floor.dataset.edited = "true";
      }
      function updateAuto(fromFloorChange) {
        const code = floorCode.value + " " + String(Number(hallNumber.value) || 1).padStart(2, "0");
        if (!roomCode.dataset.edited) roomCode.value = code;
        if (!hallName.dataset.edited) hallName.value = code;
        if (fromFloorChange || !floor.dataset.edited) {
          if (floorCode.value === "GF") floor.value = "Ground Floor";
          if (floorCode.value === "FF") floor.value = "First Floor";
          if (floorCode.value === "SF") floor.value = "Second Floor";
          if (floorCode.value === "TF") floor.value = "Third Floor";
        }
        capacity.value = (Number(rows.value) || 0) *
          (Number(benches.value) || 0) *
          (Number(seats.value) || 0);
      }
      floorCode.addEventListener("change", function () { updateAuto(true); });
      [hallNumber, rows, benches, seats].forEach(function (input) {
        input.addEventListener("change", function () { updateAuto(false); });
        input.addEventListener("input", function () { updateAuto(false); });
      });
      roomCode.addEventListener("input", function () { roomCode.dataset.edited = "true"; });
      hallName.addEventListener("input", function () { hallName.dataset.edited = "true"; });
      floor.addEventListener("input", function () { floor.dataset.edited = "true"; });
      updateAuto(false);
    }, 0);
  }

  search.addEventListener("input", render);
  filter.addEventListener("change", render);
  document.addEventListener("click", function (event) {
    const edit = event.target.closest("[data-room-edit]");
    const remove = event.target.closest("[data-room-delete]");
    const layout = event.target.closest("[data-room-layout]");
    if (edit) openRoomForm(rooms.find(function (room) { return room.roomCode === edit.dataset.roomEdit; }));
    if (layout) renderLayout(rooms.find(function (room) { return room.roomCode === layout.dataset.roomLayout; }));
    if (remove) {
      const record = rooms.find(function (room) { return room.roomCode === remove.dataset.roomDelete; });
      if (!record) return;
      EHSA.confirmDelete("Deactivate hall " + record.roomCode + "?",
        async function () {
          try {
            await api("/api/admin/rooms/" + encodeURIComponent(record.roomCode), {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ isActive: false, status: "Occupied" })
            });
            EHSA.toast("Hall deactivated.");
            await loadRooms();
          } catch (error) {
            EHSA.toast(error.message, "error");
          }
        });
    }
  });
  window.addEventListener("ehsa:open-room", function () { openRoomForm(); });
  ["floor-overview-filter", "floor-overview-date", "floor-overview-session"].forEach(function (id) {
    document.getElementById(id).addEventListener("change", loadFloorOverview);
  });
  loadRooms();
  loadFloorOverview();
})();
