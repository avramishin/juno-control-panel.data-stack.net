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
let next_window_id = 0;

/** Opens or focuses the requested window without leaving the current dashboard. */
export async function openDashboardWindow(link, opener) {
  const url = new URL(link.href);
  const key = link.dataset.openWindow;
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
async function mountInlineDashboardWindow(workspace) {
  host ??= createHost();
  workspace.dataset.floating = "";
  host.append(workspace);
  return mountWindow(workspace);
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
  if (source?.dataset.dashboardWindow !== link.dataset.openWindow) {
    throw new Error("Dashboard window does not match the navigation link");
  }

  const workspace = document.createElement("div");
  workspace.className = source.className;
  workspace.dataset.dashboardWindow = source.dataset.dashboardWindow;
  workspace.dataset.windowModule = source.dataset.windowModule ?? "";
  workspace.dataset.floating = "";
  workspace.hidden = true;
  workspace.append(...source.children);
  host ??= createHost();
  host.append(workspace);
  try {
    return await mountWindow(workspace);
  } catch (error) {
    workspace.remove();
    throw error;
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
async function mountWindow(workspace) {
  await window.AdminSession.ready;
  await window.layoutReady?.catch(() => undefined);
  workspace.dataset.layoutKey = workspace.dataset.dashboardWindow;
  const panel = workspace.querySelector(".dashboard-window");
  const title = panel?.querySelector("[data-window-title]");
  const closeControl = panel?.querySelector("[data-close-window]");
  if (!title || !closeControl) {
    throw new Error("Dashboard window is missing its title or close control");
  }
  if (workspace.dataset.windowModule) {
    const { mountWindowContent } = await import(workspace.dataset.windowModule);
    await mountWindowContent(workspace);
  }

  const movement = attachWindowMovement(workspace);
  const { refreshBounds, saveInitialPosition } = movement;
  attachWindowResize(workspace, movement);
  refreshBounds();
  saveInitialPosition();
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
  const instance = { show, raise, updateTask };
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
    const active = document.activeElement;
    const restore_focus = workspace.contains(active) || active === task || active === document.body;
    hide();
    task.remove();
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

const standalone = document.querySelector("main[data-dashboard-window]");
if (standalone) {
  const mount = mountInlineDashboardWindow(standalone);
  mounts.set(standalone.dataset.dashboardWindow, mount);
  void mount.catch(reportMountError);
}

/** Reports initialization errors on a directly opened dashboard page. */
function reportMountError() {
  window.DashboardToast.error("Could not initialize the dashboard window. Reload the page to try again.");
}
