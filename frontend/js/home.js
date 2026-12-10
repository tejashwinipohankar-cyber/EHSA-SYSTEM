(function () {
  "use strict";

  const menuToggle = document.querySelector("[data-menu-toggle]");
  const navigation = document.getElementById("primary-navigation");
  const loginToggle = document.querySelector("[data-login-toggle]");
  const loginDropdown = document.querySelector("[data-login-dropdown]");

  function closeNavigation() {
    if (!menuToggle || !navigation) return;
    navigation.classList.remove("is-open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open navigation");
    menuToggle.innerHTML = '<i class="fa-solid fa-bars"></i>';
  }

  function setLoginMenu(open) {
    if (!loginToggle || !loginDropdown) return;
    loginToggle.setAttribute("aria-expanded", String(open));
    loginDropdown.hidden = !open;
  }

  if (menuToggle && navigation) {
    menuToggle.addEventListener("click", function () {
      const open = !navigation.classList.contains("is-open");
      navigation.classList.toggle("is-open", open);
      menuToggle.setAttribute("aria-expanded", String(open));
      menuToggle.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
      menuToggle.innerHTML = '<i class="fa-solid ' + (open ? "fa-xmark" : "fa-bars") + '"></i>';
    });

    navigation.querySelectorAll('a[href^="#"]').forEach(function (link) {
      link.addEventListener("click", closeNavigation);
    });
  }

  if (loginToggle && loginDropdown) {
    loginToggle.addEventListener("click", function (event) {
      event.stopPropagation();
      setLoginMenu(loginDropdown.hidden);
    });

    loginDropdown.addEventListener("click", function (event) {
      event.stopPropagation();
    });

    document.addEventListener("click", function (event) {
      if (!event.target.closest(".login-menu")) setLoginMenu(false);
    });
  }

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      closeNavigation();
      setLoginMenu(false);
    }
  });

  const revealItems = document.querySelectorAll("[data-reveal]");
  if ("IntersectionObserver" in window) {
    const revealObserver = new IntersectionObserver(function (entries, observer) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    revealItems.forEach(function (item) { revealObserver.observe(item); });
  } else {
    revealItems.forEach(function (item) { item.classList.add("is-visible"); });
  }
})();
