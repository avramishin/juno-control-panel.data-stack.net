import { attachWindowMovement } from "./dashboard-window-movement.js";
import { attachWindowResize } from "./dashboard-resize.js";

const mounts = new Map();
let host;
let frontmost;
let layer = 0;
let latest_open = 0;
let next_namespace = 0;

/** Opens or focuses the requested window without leaving the current dashboard. */
export async function openDashboardWindow(link, opener) {
  const url = new URL(link.href);
  const key = instanceKey(link.dataset.openWindow, url, link.hasAttribute("data-window-scoped"));
  const activation = ++latest_open;
  if (!mounts.has(key)) {
    mounts.set(key, fetchWindow(link, url));
  }

  let instance;
  try {
    instance = await mounts.get(key);
  } catch (error) {
    mounts.delete(key);
    if (activation === latest_open) {
      throw error;
    }
    return;
  }
  instance.show(opener, activation === latest_open);
}

/** Registers a floating window already present in the page markup. */
export async function mountInlineDashboardWindow(workspace, lifecycle) {
  host ??= createHost();
  host.append(workspace);
  return mountWindow(workspace, new URL(location.href), lifecycle);
}

/** Keeps query-scoped views independent while reusing links with reordered parameters. */
function instanceKey(key, url, scoped) {
  if (!scoped) {
    return key;
  }
  const params = new URLSearchParams(url.search);
  params.sort();
  return `${key}?${params}`;
}

/** Loads the window markup from its authenticated standalone page. */
async function fetchWindow(link, url) {
  await window.AdminSession.ready;
  const response = await fetch(url);
  if (!response.ok || response.redirected) {
    throw new Error("Could not load dashboard window");
  }

  const page = new DOMParser().parseFromString(await response.text(), "text/html");
  const source = page.querySelector("main[data-dashboard-window]");
  const scoped = link.hasAttribute("data-window-scoped");
  if (source?.dataset.dashboardWindow !== link.dataset.openWindow ||
    source.hasAttribute("data-window-scoped") !== scoped) {
    throw new Error("Dashboard window does not match the navigation link");
  }

  const workspace = document.createElement("div");
  workspace.className = source.className;
  workspace.dataset.dashboardWindow = source.dataset.dashboardWindow;
  workspace.dataset.windowModule = source.dataset.windowModule ?? "";
  workspace.toggleAttribute("data-window-scoped", scoped);
  workspace.dataset.floating = "";
  workspace.hidden = true;
  workspace.append(...source.children);
  if (scoped) {
    namespaceWindowIds(workspace);
  }
  host ??= createHost();
  host.append(workspace);
  try {
    return await mountWindow(workspace, url);
  } catch (error) {
    workspace.remove();
    throw error;
  }
}

/** Gives concurrent instances distinct IDs while preserving their labels and form links. */
function namespaceWindowIds(workspace) {
  const prefix = `window-${++next_namespace}-`;
  const ids = new Map();
  for (const element of workspace.querySelectorAll("[id]")) {
    ids.set(element.id, prefix + element.id);
    element.id = prefix + element.id;
  }
  workspace.dataset.windowIdPrefix = prefix;
  for (const attribute of ["for", "form", "aria-labelledby", "aria-describedby", "aria-controls"]) {
    for (const element of workspace.querySelectorAll(`[${attribute}]`)) {
      const references = element.getAttribute(attribute).split(/\s+/).map(
        /** Replaces local references and keeps references to the surrounding dashboard. */
        (id) => ids.get(id) ?? id,
      );
      element.setAttribute(attribute, references.join(" "));
    }
  }
}

/** Gives floating windows their own stacking order below dashboard navigation and popups. */
function createHost() {
  const element = document.createElement("div");
  element.className = "dashboard-window-host";
  document.body.append(element);
  return element;
}

/** Connects the shared window lifecycle to the page's feature module. */
async function mountWindow(workspace, url, { canClose, onClose } = {}) {
  await window.AdminSession.ready;
  await window.layoutReady?.catch(() => undefined);
  workspace.dataset.layoutKey = instanceKey(workspace.dataset.dashboardWindow, url, workspace.hasAttribute("data-window-scoped"));
  const title = workspace.querySelector("[data-window-title]");
  const close_controls = workspace.querySelectorAll("[data-close-window]");
  if (!title || !close_controls.length) {
    throw new Error("Dashboard window is missing its title or close control");
  }
  if (workspace.dataset.windowModule) {
    const { mountWindowContent } = await import(workspace.dataset.windowModule);
    await mountWindowContent(workspace, url);
  }

  const movement = attachWindowMovement(workspace);
  const { refreshBounds, saveInitialPosition } = movement;
  attachWindowResize(workspace, movement);
  refreshBounds();
  saveInitialPosition();
  for (const editor of workspace.querySelectorAll("dialog[data-window-editor]")) {
    attachWindowMovement(workspace, editor);
    editor.addEventListener("keydown", closeEditorOnEscape);
  }
  let opener;
  if (workspace.hasAttribute("data-floating")) {
    workspace.addEventListener("pointerdown", raise);
    workspace.addEventListener("focusin", raise);
    for (const control of close_controls) {
      control.addEventListener("click", close);
    }
    workspace.addEventListener("keydown", closeOnEscape);
  }
  return { show, close };

  /** Restores the existing window with its own position, filters, and page. */
  function show(trigger, activate) {
    opener = trigger;
    workspace.hidden = false;
    workspace.dispatchEvent(new Event("dashboard-window-show"));
    refreshBounds();
    saveInitialPosition();
    if (activate) {
      title.focus({ preventScroll: true });
    }
  }

  /** Brings an activated window in front of other floating windows. */
  function raise() {
    if (frontmost !== workspace) {
      frontmost = workspace;
      workspace.style.zIndex = String(++layer);
    }
  }

  /** Hides the window and restores focus to its opener. */
  function close(event) {
    event?.preventDefault();
    if (canClose && !canClose()) {
      return;
    }
    const active = document.activeElement;
    const restore_focus = workspace.contains(active) || active === document.body;
    window.TableActions?.close();
    workspace.hidden = true;
    workspace.dispatchEvent(new Event("dashboard-window-close"));
    onClose?.();
    if (restore_focus) {
      opener?.focus({ preventScroll: true });
    }
  }

  /** Lets open dialogs and dropdowns handle Escape before closing the window. */
  function closeOnEscape(event) {
    if (event.key === "Escape" && !event.defaultPrevented && !workspace.querySelector("dialog[open]")) {
      close(event);
    }
  }
}

/** Gives a focused editor the first opportunity to handle Escape. */
function closeEditorOnEscape(event) {
  if (event.key === "Escape" && !event.defaultPrevented) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.requestClose();
  }
}

const standalone = document.querySelector("main[data-dashboard-window]");
if (standalone) {
  const url = new URL(location.href);
  const key = instanceKey(standalone.dataset.dashboardWindow, url, standalone.hasAttribute("data-window-scoped"));
  const mount = mountWindow(standalone, url);
  mounts.set(key, mount);
  void mount.catch(reportMountError);
}

/** Reports initialization errors on a directly opened dashboard page. */
function reportMountError() {
  window.DashboardToast.error("Could not initialize the dashboard window. Reload the page to try again.");
}
