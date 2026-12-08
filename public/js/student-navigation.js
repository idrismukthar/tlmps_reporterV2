(() => {
  const menuToggle = document.querySelector(".student-menu-toggle");
  const drawerId = menuToggle?.getAttribute("aria-controls");
  const drawer = drawerId ? document.getElementById(drawerId) : null;
  const navLinks = drawer?.querySelector(".student-nav-links");

  if (menuToggle && drawer) {
    const backdrop = document.createElement("button");
    backdrop.type = "button";
    backdrop.className = "student-nav-backdrop";
    backdrop.setAttribute("aria-label", "Close navigation menu");
    backdrop.tabIndex = -1;
    document.body.append(backdrop);

    const closeMenu = () => {
      drawer.classList.remove("is-open");
      navLinks?.classList.remove("is-open");
      menuToggle.setAttribute("aria-expanded", "false");
      document.body.classList.remove("student-nav-open");
      backdrop.classList.remove("is-visible");
    };

    menuToggle.addEventListener("click", () => {
      const isOpen = drawer.classList.toggle("is-open");
      navLinks?.classList.toggle("is-open", isOpen);
      menuToggle.setAttribute("aria-expanded", String(isOpen));
      document.body.classList.toggle("student-nav-open", isOpen);
      backdrop.classList.toggle("is-visible", isOpen);
    });
    backdrop.addEventListener("click", closeMenu);
    drawer.addEventListener("click", (event) => {
      if (event.target.closest("a")) closeMenu();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeMenu();
    });
    window.addEventListener("resize", () => {
      if (window.innerWidth > 991) closeMenu();
    });
  }

  const currentDate = document.getElementById("currentDate");
  if (currentDate) {
    currentDate.textContent = new Date().toLocaleDateString("en-US", {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  const revealButton = document.querySelector("[data-contact-toggle]");
  if (!revealButton) return;

  const fields = Array.from(document.querySelectorAll("[data-contact-field]"));
  const status = document.querySelector("[data-contact-status]");
  const hiddenLabel = "********";
  let visible = false;
  revealButton.addEventListener("click", async () => {
    if (visible) {
      fields.forEach((field) => {
        field.textContent = hiddenLabel;
        field.classList.add("is-hidden");
        field.setAttribute("aria-label", "Contact detail hidden");
      });
      visible = false;
      revealButton.textContent = "Reveal contact details";
      if (status) status.textContent = "Contact details are hidden.";
      return;
    }

    revealButton.disabled = true;
    revealButton.setAttribute("aria-busy", "true");
    if (status) status.textContent = "Loading contact details…";
    try {
      const response = await fetch("/profile/contact-details", {
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("Unable to load contact details.");
      const details = await response.json();
      fields.forEach((field) => {
        field.textContent = details[field.dataset.contactField] || "Not recorded";
        field.classList.remove("is-hidden");
        field.removeAttribute("aria-label");
      });
      visible = true;
      revealButton.textContent = "Hide contact details";
      if (status) status.textContent = "Contact details are visible.";
    } catch {
      if (status) status.textContent = "Unable to load details. Please try again.";
    } finally {
      revealButton.disabled = false;
      revealButton.removeAttribute("aria-busy");
    }
  });
})();
