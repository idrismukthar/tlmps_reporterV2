(function () {
  let requestSerial = 0;

  function getLayout() {
    return document.querySelector(".attendance-layout");
  }

  function getPanel() {
    return document.querySelector("#attendance-panel");
  }

  function getClassUrl(className, date) {
    const layout = getLayout();
    const url = new URL(
      `/superadmin/attendance/${layout.dataset.sessionId}/${layout.dataset.termId}/class`,
      window.location.origin,
    );
    url.searchParams.set("class_name", className);
    if (date) url.searchParams.set("date", date);
    return url;
  }

  function updateActiveClass(className) {
    document.querySelectorAll("[data-attendance-class]").forEach(function (link) {
      const active = link.dataset.className === className;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  function showLoading(workspace, className) {
    workspace.setAttribute("aria-busy", "true");
    const loading = document.createElement("div");
    loading.className = "panel-loading";
    loading.setAttribute("role", "status");
    const spinner = document.createElement("span");
    spinner.className = "loading-spinner";
    const message = document.createTextNode(`Loading ${className} attendance…`);
    loading.append(spinner, message);
    workspace.replaceChildren(loading);
  }

  function showLoadError(workspace, message, url) {
    workspace.setAttribute("aria-busy", "false");
    const errorPanel = document.createElement("div");
    errorPanel.className = "panel-error";
    errorPanel.setAttribute("role", "alert");
    const description = document.createElement("p");
    description.textContent = message;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.dataset.attendanceRetry = "";
    retry.dataset.url = url;
    retry.textContent = "Try again";
    errorPanel.append(description, retry);
    workspace.replaceChildren(errorPanel);
  }

  async function loadAttendancePanel(url, options) {
    const settings = options || {};
    const workspace = document.querySelector(".attendance-workspace");
    if (!workspace) return;

    const serial = ++requestSerial;
    const requestedUrl = new URL(url, window.location.href);
    const className = requestedUrl.searchParams.get("class_name") || "class";
    showLoading(workspace, className);

    try {
      const response = await fetch(requestedUrl.href, {
        credentials: "same-origin",
        headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      if (!response.ok) throw new Error(`Attendance could not be loaded (HTTP ${response.status}).`);

      const html = await response.text();
      const parsed = new DOMParser().parseFromString(html, "text/html");
      const incomingPanel = parsed.querySelector("#attendance-panel");
      if (!incomingPanel) throw new Error("The attendance page did not return the expected class data.");
      if (serial !== requestSerial) return;

      workspace.replaceChildren(document.importNode(incomingPanel, true));
      workspace.setAttribute("aria-busy", "false");
      updateActiveClass(className);
      document.title = parsed.title;
      if (settings.pushState) window.history.pushState({}, "", requestedUrl.href);
      initializePanel();
    } catch (error) {
      if (serial !== requestSerial) return;
      showLoadError(
        workspace,
        error instanceof Error ? error.message : "Attendance could not be loaded.",
        requestedUrl.href,
      );
    }
  }

  function initializePanel() {
    const panel = getPanel();
    if (!panel) return;
    updateMarkAllButton();
    const holidayCheckbox = panel.querySelector('[name="is_holiday"]');
    if (holidayCheckbox && holidayCheckbox.checked) toggleHolidayFields(holidayCheckbox);
  }

  window.changeDate = function (date) {
    const panel = getPanel();
    if (!date || !panel) return;
    const url = getClassUrl(panel.dataset.className, date);
    window.location.assign(url.href);
  };

  window.markStudent = function (button) {
    const admissionNo = button.dataset.student;
    const panel = getPanel();
    if (!panel) return;
    panel.querySelectorAll("[data-student]").forEach(function (item) {
      if (item.dataset.student !== admissionNo) return;
      const selected = item === button;
      item.classList.toggle("selected", selected);
      item.setAttribute("aria-pressed", selected ? "true" : "false");
    });
    const input = document.getElementById(`attendance-${admissionNo}`);
    if (input) input.value = button.dataset.status;
    updateMarkAllButton();
  };

  function updateMarkAllButton() {
    const panel = getPanel();
    if (!panel) return;
    const inputs = Array.from(panel.querySelectorAll(".student input[type='hidden']"));
    const allPresent = inputs.length > 0 && inputs.every(function (input) {
      return input.value === "P";
    });
    const button = panel.querySelector(".mark-all");
    if (button) {
      button.textContent = allPresent ? "↶ Unmark all" : "✓ Mark all present";
      button.setAttribute("aria-pressed", allPresent ? "true" : "false");
    }
  }

  window.toggleMarkAll = function () {
    const panel = getPanel();
    if (!panel) return;
    const inputs = Array.from(panel.querySelectorAll(".student input[type='hidden']"));
    const allPresent = inputs.length > 0 && inputs.every(function (input) {
      return input.value === "P";
    });
    inputs.forEach(function (input) {
      input.value = allPresent ? "" : "P";
      const admissionNo = input.id.slice("attendance-".length);
      panel.querySelectorAll("[data-student]").forEach(function (button) {
        if (button.dataset.student !== admissionNo) return;
        const selected = !allPresent && button.dataset.status === "P";
        button.classList.toggle("selected", selected);
        button.setAttribute("aria-pressed", selected ? "true" : "false");
      });
    });
    updateMarkAllButton();
  };

  window.toggleHoliday = function () {
    const panel = getPanel();
    const menu = panel && panel.querySelector("#holiday-menu");
    const button = panel && panel.querySelector(".holiday-button");
    if (!menu || !button) return;
    menu.hidden = !menu.hidden;
    button.setAttribute("aria-expanded", menu.hidden ? "false" : "true");
  };

  window.toggleHolidayFields = function (checkbox) {
    const panel = getPanel();
    if (!panel) return;
    panel.querySelectorAll(".student").forEach(function (student) {
      student.style.opacity = checkbox.checked ? ".55" : "1";
    });
    panel.querySelectorAll(".actions button").forEach(function (button) {
      button.disabled = checkbox.checked;
    });
    const markAllButton = panel.querySelector(".mark-all");
    if (markAllButton) {
      const dateInput = panel.querySelector(".date-picker input");
      const validDate = dateInput && dateInput.value >= dateInput.min && dateInput.value <= dateInput.max;
      markAllButton.disabled = checkbox.checked || !validDate;
    }
  };

  window.closeEditModal = function () {
    const modal = getPanel() && getPanel().querySelector("#existing-attendance-modal");
    if (modal) modal.hidden = true;
  };

  window.viewRegister = function () {
    const panel = getPanel();
    if (!panel) return;
    const url = getClassUrl(panel.dataset.className);
    url.searchParams.set("view", "register");
    window.location.assign(url.href);
  };

  document.addEventListener("click", function (event) {
    const classLink = event.target.closest("[data-attendance-class]");
    if (classLink) {
      event.preventDefault();
      if (!classLink.classList.contains("active")) {
        loadAttendancePanel(classLink.href, { pushState: true });
      }
      return;
    }

    const retryButton = event.target.closest("[data-attendance-retry]");
    if (retryButton) loadAttendancePanel(retryButton.dataset.url);
  });

  window.addEventListener("popstate", function () {
    const url = new URL(window.location.href);
    if (url.pathname.endsWith("/class")) {
      loadAttendancePanel(url.href);
      return;
    }
    const firstClass = document.querySelector("[data-attendance-class]");
    if (firstClass) loadAttendancePanel(firstClass.href);
  });

  initializePanel();
  if (!getPanel()) {
    const firstClass = document.querySelector("[data-attendance-class]");
    if (firstClass) loadAttendancePanel(firstClass.href);
  }
})();
