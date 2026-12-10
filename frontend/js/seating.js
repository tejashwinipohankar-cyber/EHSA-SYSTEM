(function () {
  "use strict";
  if (document.body.dataset.page !== "seating" || !window.EHSA) return;
  const EHSA = window.EHSA;
  const examSelect = document.getElementById("seating-exam");
  const roomSelect = document.getElementById("seating-room");
  const dateInput = document.getElementById("seating-date");
  const pairingPanel = document.getElementById("pairing-controls");
  const pairingGroupsContainer = document.getElementById("pairing-groups");
  const pairingsForm = document.getElementById("pairings-form");
  const branchSelect = document.getElementById("seating-branch");
  let latestPlan = null;
  let branchOptions = [];
  let pairingLocked = false;
  let examsById = new Map();
  let roomsByCode = new Map();

  async function api(path, options) {
    const response = await fetch(path, Object.assign({
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    }, options || {}));
    const payload = response.status === 204 ? {} : await response.json().catch(function () { return {}; });
    if (response.status === 401) location.replace("admin-login.html");
    if (!response.ok) throw new Error(payload.message || "Seating request failed.");
    return payload;
  }

  async function loadOptions() {
    try {
      const [exams, rooms, branches, plans] = await Promise.all([
        api("/api/admin/exams"),
        api("/api/admin/rooms"),
        api("/api/admin/branches"),
        api("/api/admin/seating/plans")
      ]);
      examsById = new Map((exams.items || []).map(function (exam) { return [exam.id, exam]; }));
      roomsByCode = new Map((rooms.items || []).map(function (room) { return [room.roomCode, room]; }));
      branchOptions = Array.isArray(branches) ? branches : [];
      examSelect.innerHTML = '<option value="">Select an examination</option>' +
        (exams.items || []).map(function (exam) {
          return '<option value="' + EHSA.escapeHtml(exam.id) + '">' +
            EHSA.escapeHtml(exam.name) + '</option>';
        }).join("");
      branchSelect.innerHTML = '<option value="">All branches</option>' +
        branchOptions.map(function (branch) {
          return '<option value="' + EHSA.escapeHtml(branch.code) + '">' +
            EHSA.escapeHtml(branch.name + " (" + branch.code + ")") + '</option>';
        }).join("");
      roomSelect.innerHTML = '<option value="">Select a hall</option>' +
        (rooms.items || []).filter(function (room) { return room.isActive; }).map(function (room) {
          return '<option value="' + EHSA.escapeHtml(room.roomCode) +
            '" data-rows="' + EHSA.escapeHtml(room.rows) +
            '" data-columns="' + EHSA.escapeHtml(room.benchesPerRow) + '">' +
            EHSA.escapeHtml(room.roomCode + " · " + room.name + " · " + room.capacity + " seats") +
            '</option>';
        }).join("");
      const existingPlans = plans.items || [];
      if (existingPlans.length) {
        const initialPlan = existingPlans.find(function (item) { return item.status === "PUBLISHED"; }) || existingPlans[0];
        examSelect.value = initialPlan.examId;
        await loadExamState();
      }
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  function renderPlan(plan) {
    latestPlan = plan;
    const allocations = plan.allocations || [];
    const pending = plan.pendingPairingStudents || [];
    const roomNames = Array.from(new Set(allocations.map(function (item) { return item.roomId; })));
    const seenRooms = new Set();
    let computedCapacity = 0;
    allocations.forEach(function (item) {
      if (seenRooms.has(item.roomId)) return;
      seenRooms.add(item.roomId);
      const roomInfo = roomsByCode.get(item.roomId);
      if (roomInfo) {
        const perBench = plan.seatingMode === "SINGLE" ? 1 : Math.min(2, Number(roomInfo.seatsPerBench || 2));
        computedCapacity += Number(roomInfo.rows) * Number(roomInfo.benchesPerRow) * perBench;
      }
    });
    if (computedCapacity > 0) {
      document.getElementById("total-seats").textContent = computedCapacity;
    }
    const totalSeats = Number(document.getElementById("total-seats").textContent || 0);
    document.getElementById("allocated-seats").textContent = allocations.length;
    document.getElementById("available-seats").textContent =
      Math.max(0, totalSeats - allocations.length);
    document.getElementById("seating-room-name").textContent =
      roomNames.length ? roomNames.join(", ") : roomSelect.value;
    document.getElementById("seatmap-subtitle").textContent =
      plan.examName + " · Plan v" + plan.version + " · " + plan.status;
    const grid = document.getElementById("seat-grid");
    grid.textContent = "";
    const rooms = new Map();
    allocations.forEach(function (item) {
      if (!rooms.has(item.roomId)) {
        rooms.set(item.roomId, {
          rows: Number(item.roomRows) || 1,
          columns: Number(item.benchesPerRow) || 1,
          benches: new Map()
        });
      }
      const room = rooms.get(item.roomId);
      const key = item.rowNumber + "-" + item.columnNumber;
      if (!room.benches.has(key)) room.benches.set(key, []);
      room.benches.get(key).push(item);
    });
    rooms.forEach(function (room, roomId) {
      const roomSection = document.createElement("section");
      roomSection.className = "seatmap-room";
      const roomHeading = document.createElement("h3");
      roomHeading.textContent = roomId;
      roomSection.appendChild(roomHeading);
      const roomGrid = document.createElement("div");
      roomGrid.className = "seat-grid";
      for (let row = 1; row <= room.rows; row++) {
        const rowElement = document.createElement("div");
        rowElement.className = "seat-row";
        const label = document.createElement("span");
        label.className = "row-label";
        label.textContent = row <= 26 ? String.fromCharCode(64 + row) : "R" + row;
        rowElement.appendChild(label);
        for (let column = 1; column <= room.columns; column++) {
          const benchNumber = "T" + String(column).padStart(2, "0");
          const occupants = room.benches.get(row + "-" + column) || [];
          const bench = document.createElement("span");
          bench.className = "seat" + (occupants.length ? " allocated" : "") +
            (occupants.length === 1 && plan.seatingMode === "PAIRED" ? " partially-allocated" : "");
          bench.textContent = benchNumber;
          bench.title = occupants.length
            ? occupants.map(function (item) { return item.seatNumber + ": " + item.studentId; }).join("\n")
            : "Available bench";
          rowElement.appendChild(bench);
        }
        roomGrid.appendChild(rowElement);
      }
      roomSection.appendChild(roomGrid);
      grid.appendChild(roomSection);
    });
    const table = document.getElementById("allocation-table");
    table.innerHTML = allocations.map(function (item) {
      return "<tr><td><strong>" + EHSA.escapeHtml(item.seatNumber) + "</strong></td>" +
        "<td>" + EHSA.escapeHtml(item.studentId) + "</td>" +
        "<td>" + EHSA.escapeHtml(item.roomId) + "</td>" +
        "<td><button class=\"row-action\" type=\"button\" data-allocation-edit=\"" + item.id +
        "\" aria-label=\"Edit allocation\"><i class=\"fa-solid fa-pen\"></i></button></td></tr>";
    }).join("");
    const pendingPanel = document.getElementById("pending-pairing");
    const pendingTable = document.getElementById("pending-pairing-table");
    pendingPanel.classList.toggle("hidden", pending.length === 0);
    document.getElementById("pending-pairing-count").textContent = pending.length + " pending";
    pendingTable.innerHTML = pending.map(function (student) {
      return "<tr><td><strong>" + EHSA.escapeHtml(student.rollNumber) + "</strong></td>" +
        "<td>" + EHSA.escapeHtml(student.fullName) + "</td>" +
        "<td>" + EHSA.escapeHtml(student.branchCode) + "</td>" +
        '<td><span class="status-badge">Awaiting pair</span></td></tr>';
    }).join("");
    document.getElementById("seating-results").classList.remove("hidden");
    document.getElementById("seating-empty-state").classList.add("hidden");
  }

  function clearPlanView() {
    latestPlan = null;
    document.getElementById("seating-results").classList.add("hidden");
    document.getElementById("seating-empty-state").classList.remove("hidden");
  }

  function branchSelectOptions(groupType, selectedCode) {
    const filtered = branchOptions.filter(function (branch) {
      return branch.groupType === groupType;
    });
    return '<option value="">Select ' + groupType.toLowerCase() + ' branch</option>' +
      filtered.map(function (branch) {
        const selected = branch.code === selectedCode ? " selected" : "";
        const count = Number(branch.studentCount) || 0;
        return '<option value="' + EHSA.escapeHtml(branch.code) + '"' + selected + '>' +
          EHSA.escapeHtml(branch.name + " (" + branch.code + ", " + count + " students)") +
          '</option>';
      }).join("");
  }

  function refreshPairingPriorities() {
    Array.from(pairingGroupsContainer.children).forEach(function (row, index) {
      row.querySelector(".pairing-priority").textContent = "Priority " + (index + 1);
      row.querySelector(".pairing-remove").disabled = pairingLocked;
      row.querySelectorAll("select").forEach(function (select) {
        select.disabled = pairingLocked;
      });
    });
    document.getElementById("add-pairing-group").disabled = pairingLocked;
    pairingsForm.querySelector('button[type="submit"]').disabled = pairingLocked;
  }

  function addPairingRow(group) {
    const row = document.createElement("div");
    row.className = "pairing-group-row";
    row.innerHTML =
      '<span class="pairing-priority"></span>' +
      '<label>Technical branch<select class="pairing-technical" required>' +
      branchSelectOptions("TECH", group && group.technicalBranch) + '</select></label>' +
      '<label>Core branch<select class="pairing-core" required>' +
      branchSelectOptions("CORE", group && group.coreBranch) + '</select></label>' +
      '<button class="button button-danger pairing-remove" type="button" aria-label="Remove pairing"><i class="fa-solid fa-trash"></i></button>';
    pairingGroupsContainer.appendChild(row);
    refreshPairingPriorities();
  }

  async function loadExamState() {
    const examId = examSelect.value;
    if (!examId) {
      pairingPanel.classList.add("hidden");
      document.getElementById("seating-branch-filter").classList.remove("hidden");
      dateInput.value = "";
      clearPlanView();
      return;
    }
    const exam = examsById.get(examId);
    if (exam && exam.examDate) dateInput.value = exam.examDate;
    const isPaired = exam && exam.seatingMode !== "SINGLE";
    pairingPanel.classList.toggle("hidden", !isPaired);
    document.getElementById("seating-branch-filter").classList.toggle("hidden", isPaired);
    pairingGroupsContainer.textContent = "";
    pairingLocked = false;
    refreshPairingPriorities();

    const plans = await api("/api/admin/seating/plans?examId=" + encodeURIComponent(examId));
    const examPlans = plans.items || [];
    if (isPaired) {
      const data = await api("/api/admin/exams/" + encodeURIComponent(examId) + "/pairings");
      branchOptions = data.branches || [];
      (data.groups || []).forEach(addPairingRow);
      pairingLocked = examPlans.length > 0;
      if (!(data.groups || []).length) addPairingRow();
      refreshPairingPriorities();
      document.getElementById("pairing-help").textContent = pairingLocked
        ? "Pairings are locked because a seating plan has already been generated."
        : "Configure at least one group before generating a paired seating plan. Pairing rules lock when a seating plan is generated.";
    }
    if (examPlans.length) {
      const preferred = examPlans.find(function (item) { return item.status === "PUBLISHED"; }) || examPlans[0];
      renderPlan(preferred);
    } else {
      clearPlanView();
    }
  }

  async function savePairings(event) {
    event.preventDefault();
    if (pairingLocked) return;
    const groups = Array.from(pairingGroupsContainer.children).map(function (row) {
      return {
        technicalBranch: row.querySelector(".pairing-technical").value,
        coreBranch: row.querySelector(".pairing-core").value
      };
    });
    if (!groups.length) {
      EHSA.toast("Add at least one Technical/Core pairing group.", "error");
      return;
    }
    try {
      await api("/api/admin/exams/" + encodeURIComponent(examSelect.value) + "/pairings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groups: groups })
      });
      EHSA.toast("Ordered branch pairings saved.");
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  async function generatePlan(event) {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    const branch = document.getElementById("seating-branch").value;
    const semester = document.getElementById("seating-semester").value;
    const roomIds = Array.from(roomSelect.selectedOptions).map(function (option) {
      return option.value;
    });
    if (!roomIds.length) {
      EHSA.toast("Select at least one examination hall.", "error");
      return;
    }
    try {
      const created = await api("/api/admin/seating/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          examId: examSelect.value,
          roomIds: roomIds,
          branch: branch,
          semester: semester
        })
      });
      document.getElementById("total-seats").textContent = created.capacity;
      const plans = await api("/api/admin/seating/plans?examId=" + encodeURIComponent(examSelect.value));
      const plan = (plans.items || []).find(function (item) { return item.id === created.planId; });
      if (plan) renderPlan(plan);
      pairingLocked = true;
      refreshPairingPriorities();
      document.getElementById("pairing-help").textContent =
        "Pairings are locked because a seating plan has been generated.";
      EHSA.toast(created.allocated + " students allocated" +
        (created.pendingPairing ? "; " + created.pendingPairing + " awaiting compatible pairs" : "") +
        " in plan v" + created.version + ".");
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  async function publishPlan() {
    if (!latestPlan) {
      EHSA.toast("Generate a seating plan first.", "error");
      return;
    }
    try {
      await api("/api/admin/seating/plans/" + latestPlan.id + "/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
      latestPlan.status = "PUBLISHED";
      renderPlan(latestPlan);
      EHSA.toast("Seating plan published.");
    } catch (error) {
      EHSA.toast(error.message, "error");
    }
  }

  async function editAllocation(allocationId) {
    if (!latestPlan) return;
    const allocation = (latestPlan.allocations || []).find(function (item) {
      return item.id === allocationId;
    });
    if (!allocation) return;
    EHSA.modal("Edit seat allocation",
      "The database prevents duplicate student or seat assignments.",
      [
        { name: "roomId", label: "Hall", value: allocation.roomId },
        { name: "seatNumber", label: "Seat number", value: allocation.seatNumber },
        { name: "rowNumber", label: "Row number", type: "number", min: 1, value: allocation.rowNumber },
        { name: "columnNumber", label: "Column number", type: "number", min: 1, value: allocation.columnNumber }
      ],
      allocation,
      async function (values) {
        values.rowNumber = Number(values.rowNumber);
        values.columnNumber = Number(values.columnNumber);
        try {
          await api("/api/admin/seating/allocations/" + allocationId, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(values)
          });
          EHSA.toast("Seat allocation updated.");
          const plans = await api("/api/admin/seating/plans?examId=" + encodeURIComponent(latestPlan.examId));
          const refreshed = (plans.items || []).find(function (item) { return item.id === latestPlan.id; });
          if (refreshed) renderPlan(refreshed);
        } catch (error) {
          EHSA.toast(error.message, "error");
          return false;
        }
      });
  }

  document.getElementById("seating-form").addEventListener("submit", generatePlan);
  examSelect.addEventListener("change", function () {
    loadExamState().catch(function (error) { EHSA.toast(error.message, "error"); });
  });
  document.getElementById("add-pairing-group").addEventListener("click", function () {
    if (!pairingLocked) addPairingRow();
  });
  pairingGroupsContainer.addEventListener("click", function (event) {
    const remove = event.target.closest(".pairing-remove");
    if (remove && !pairingLocked) {
      remove.closest(".pairing-group-row").remove();
      refreshPairingPriorities();
    }
  });
  pairingsForm.addEventListener("submit", savePairings);
  const publishButton = document.createElement("button");
  publishButton.type = "button";
  publishButton.className = "button button-primary";
  publishButton.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> Publish plan';
  publishButton.addEventListener("click", publishPlan);
  document.querySelector(".seating-controls .panel-heading").appendChild(publishButton);
  document.addEventListener("click", function (event) {
    const edit = event.target.closest("[data-allocation-edit]");
    if (edit) editAllocation(Number(edit.dataset.allocationEdit));
  });
  window.addEventListener("ehsa:download-seating", function () {
    if (!latestPlan || !(latestPlan.allocations || []).length) {
      EHSA.toast("Generate or select a seating plan first.", "error");
      return;
    }
    const rows = [["Plan ID", "Exam", "Version", "Status", "Hall", "Seat Number", "Student ID"]]
      .concat(latestPlan.allocations.map(function (item) {
        return [latestPlan.id, latestPlan.examName, latestPlan.version, latestPlan.status, item.roomId, item.seatNumber, item.studentId];
      }));
    EHSA.downloadCsv("ehsa-seating-v" + latestPlan.version + ".csv", rows);
  });
  loadOptions();
})();
