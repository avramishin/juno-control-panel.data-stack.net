/** Loads shared page chrome and marks the current navigation link. */
(() => {
  "use strict";

  /** Loads one shared HTML fragment into its placeholder. */
  async function load_fragment(element, url) {
    if (!element) {
      return;
    }
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) {
      throw new Error(`Unable to load ${url}: ${response.status}`);
    }
    element.innerHTML = await response.text();
  }

  /** Normalizes a path for navigation matching. */
  function normalize_path(pathname) {
    const path = pathname.replace(/\/+$/, "").replace(/\.html$/, "") || "/";
    return path;
  }

  /** Mounts shared fragments and updates navigation for this page. */
  async function initializeLayout() {
    const topbar = document.querySelector('[data-layout="topbar"]');
    const footer = document.querySelector('[data-layout="footer"]');

    await Promise.all([
      load_fragment(topbar, "/partials/topbar.html"),
      load_fragment(footer, "/partials/footer.html"),
    ]);

    const current_path = normalize_path(location.pathname);
    for (const link of document.querySelectorAll(".topnav a")) {
      const link_path = normalize_path(new URL(link.href).pathname);
      const is_current = link_path === current_path;
      const contains_page = link_path !== "/" && current_path.startsWith(`${link_path}/`);
      link.classList.toggle("active", is_current || contains_page);
      if (is_current) {
        link.setAttribute("aria-current", "page");
      }
    }
    const admin = await window.AdminSession.ready;
    for (const link of topbar.querySelectorAll("[data-manage]")) {
      link.hidden = admin.role !== "super_admin";
    }
    topbar.querySelector("[data-session-email]").textContent = admin.email;
    topbar.querySelector("[data-logout]").addEventListener("click", async () => {
      try {
        await window.AdminSession.api("/admin/auth/logout", { method: "POST" });
        location.assign("/login");
      } catch {
        window.DashboardToast.error("Could not sign out. Try again.");
      }
    });
    document.addEventListener("click", openWorkWindow);

    const footer_label = footer?.querySelector("[data-footer-label]");
    if (footer_label) {
      footer_label.textContent =
        footer.dataset.footerLabel || "ADMIN SESSION ACTIVE";
    }
  }

  /** Opens work-window links in the dashboard and preserves native modified-click behavior. */
  async function openWorkWindow(event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const link = event.target.closest("a[data-open-window]");
    if (!link) {
      return;
    }
    event.preventDefault();
    const menu = link.closest(".asset-nav");
    const opener = menu?.querySelector("summary") ?? link;
    if (menu) {
      menu.open = false;
      const submenu = link.closest(".asset-nav-submenu");
      if (submenu) {
        submenu.open = false;
      }
      opener.focus();
    }
    try {
      const { openDashboardWindow } = await import("/js/dashboard-window.js");
      await openDashboardWindow(link, opener);
    } catch {
      location.assign(link.href);
    }
  }

  window.layoutReady = initializeLayout();
})();
