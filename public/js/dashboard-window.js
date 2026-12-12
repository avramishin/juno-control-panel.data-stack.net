import { attachWindowMovement } from "./dashboard-window-movement.js";
import { attachWindowResize } from "./dashboard-resize.js";

const mounts = new Map();
const visibleWindows = new Set();
const taskbar = document.createElement("nav");
taskbar.className = "juno-taskbar";
taskbar.dataset.windowTaskbar = "";
taskbar.setAttribute("aria-label", "Open windows");
document.body.append(taskbar);
let host;
let frontmost;
let layer = 0;
let latest_open = 0;
let next_namespace = 0;
let next_window_id = 0;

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
  workspace.dataset.floating = "";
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
  const panel = workspace.querySelector(".dashboard-window");
  const title = panel?.querySelector("[data-window-title]");
  const closeControl = panel?.querySelector("[data-close-window]");
  if (!title || !closeControl) {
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
  const label = title.textContent.trim();
  panel.id ||= `juno-work-window-${++next_window_id}`;
  const controls = document.createElement("div");
  controls.className = "juno-window-actions";
  const minimizeControl = document.createElement("button");
  minimizeControl.type = "button";
  minimizeControl.className = "details-button juno-window-minimize";
  minimizeControl.dataset.minimizeWindow = "";
  minimizeControl.setAttribute("aria-label", `Minimize ${label}`);
  minimizeControl.title = `Minimize ${label}`;
  closeControl.before(controls);
  controls.append(minimizeControl, closeControl);

  const task = document.createElement("button");
  task.type = "button";
  task.className = "juno-window-task";
  task.dataset.windowTask = workspace.dataset.dashboardWindow;
  task.setAttribute("aria-controls", panel.id);
  const icon = title.parentElement.querySelector(".section-icon");
  if (icon) {
    task.append(icon.cloneNode(false));
  }
  const text = document.createElement("span");
  text.textContent = label;
  task.append(text);

  let opener;
  const instance = { show, close, raise, updateTask };
  workspace.addEventListener("pointerdown", raise);
  workspace.addEventListener("focusin", raise);
  workspace.addEventListener("keydown", closeOnEscape);
  closeControl.addEventListener("click", close);
  minimizeControl.addEventListener("click", minimize);
  task.addEventListener("click", toggleTask);
  if (!workspace.hidden) {
    show(undefined, false);
  }
  return instance;

  /** Restores the existing window with its own position, filters, and page. */
  function show(trigger, activate) {
    opener = trigger ?? opener;
    if (!task.isConnected) {
      taskbar.append(task);
    }
    if (workspace.hidden) {
      workspace.hidden = false;
      workspace.dispatchEvent(new Event("dashboard-window-show"));
    }
    visibleWindows.add(instance);
    refreshBounds();
    saveInitialPosition();
    if (activate || !frontmost) {
      raise();
    }
    if (activate) {
      title.focus({ preventScroll: true });
    }
    updateTask();
  }

  /** Brings an activated window to the front and marks its taskbar entry. */
  function raise() {
    if (workspace.hidden || frontmost === instance) {
      return;
    }
    const previous = frontmost;
    frontmost = instance;
    visibleWindows.delete(instance);
    visibleWindows.add(instance);
    workspace.style.zIndex = String(++layer);
    previous?.updateTask();
    updateTask();
  }

  /** Shows whether a task is active, visible behind another window, or minimized. */
  function updateTask() {
    const active = frontmost === instance;
    task.dataset.state = workspace.hidden ? "minimized" : active ? "active" : "open";
    task.setAttribute("aria-pressed", String(active));
    task.title = `${workspace.hidden ? "Restore" : active ? "Minimize" : "Switch to"} ${label}`;
  }

  /** Clicking the active task minimizes it; clicking another task brings it to the front. */
  function toggleTask() {
    if (frontmost === instance) {
      minimize();
    } else {
      show(undefined, true);
    }
  }

  /** Keeps a hidden window available from the taskbar without resetting its content. */
  function minimize() {
    hide();
    updateTask();
    task.focus({ preventScroll: true });
  }

  /** Suspends visible-only features and activates the next window. */
  function hide() {
    if (workspace.hidden) {
      return;
    }
    window.TableActions?.close();
    workspace.hidden = true;
    workspace.dispatchEvent(new Event("dashboard-window-hide"));
    visibleWindows.delete(instance);
    if (frontmost === instance) {
      frontmost = undefined;
      [...visibleWindows].at(-1)?.raise();
    }
  }

  /** Closes the window and removes its taskbar entry. */
  function close(event) {
    event?.preventDefault();
    if (canClose && !canClose()) {
      return;
    }
    const active = document.activeElement;
    const restore_focus = workspace.contains(active) || active === task || active === document.body;
    hide();
    task.remove();
    workspace.dispatchEvent(new Event("dashboard-window-close"));
    onClose?.();
    if (restore_focus) {
      (opener ?? document.querySelector(".topbar .brand"))?.focus({ preventScroll: true });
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
  const mount = mountInlineDashboardWindow(standalone);
  mounts.set(key, mount);
  void mount.catch(reportMountError);
}

/** Reports initialization errors on a directly opened dashboard page. */
function reportMountError() {
  window.DashboardToast.error("Could not initialize the dashboard window. Reload the page to try again.");
}
