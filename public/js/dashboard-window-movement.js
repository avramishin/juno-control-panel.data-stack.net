import { readLayout, saveLayout } from "./dashboard-layout.js";

const topbar = document.querySelector(".topbar");
const windows = new Set();
const navigation_resize = new ResizeObserver(refreshWindows);
navigation_resize.observe(topbar);
window.addEventListener("resize", refreshWindows);

/** Returns the bottom of the desktop work area above the taskbar. */
export function dashboardBottom() {
  return document.querySelector("[data-window-taskbar]")?.getBoundingClientRect().top ??
    document.documentElement.clientHeight;
}

/** Rechecks open window positions when the available viewport changes. */
function refreshWindows() {
  for (const refresh of windows) {
    refresh();
  }
}

/** Lets the title bar move the window within the space below the navigation. */
export function attachWindowMovement(workspace, panel = workspace.querySelector(".dashboard-window"), signal) {
  const titlebar = panel.querySelector(".dashboard-window-header");
  const title = titlebar.querySelector("[data-window-title]");
  const isWorkWindow = panel.classList.contains("dashboard-window");
  const saved = isWorkWindow ? readLayout(workspace, "position") : {};
  let preferred = Number.isFinite(saved.left) && Number.isFinite(saved.top) ? saved : undefined;
  const keyboard_steps = {
    ArrowLeft: [-16, 0],
    ArrowRight: [16, 0],
    ArrowUp: [0, -16],
    ArrowDown: [0, 16],
  };
  let x = 0;
  let y = 0;
  let drag;

  const options = { signal };
  titlebar.addEventListener("pointerdown", beginDrag, options);
  titlebar.addEventListener("pointermove", moveDrag, options);
  titlebar.addEventListener("pointerup", endDrag, options);
  titlebar.addEventListener("pointercancel", endDrag, options);
  titlebar.addEventListener("lostpointercapture", endDrag, options);
  title.addEventListener("keydown", moveWithKeyboard, options);
  windows.add(refreshBounds);
  const panel_resize = new ResizeObserver(refreshBounds);
  panel_resize.observe(panel);
  signal?.addEventListener("abort", detach, { once: true });
  refreshBounds();
  return { refreshBounds, moveTo, savePosition, saveInitialPosition };

  /** Reanchors the window after a dimension changes its centered position. */
  function moveTo(left, top) {
    const bounds = panel.getBoundingClientRect();
    setPosition(x + left - bounds.left, y + top - bounds.top);
  }

  /** Remembers the operator's position independently of temporary viewport bounds. */
  function savePosition() {
    if (isWorkWindow) {
      const { left, top } = panel.getBoundingClientRect();
      preferred = { left, top };
      saveLayout(workspace, "position", preferred);
    }
  }

  /** Records the centered position the first time a work window becomes visible. */
  function saveInitialPosition() {
    if (!preferred && !workspace.hidden && panel.getClientRects().length) {
      savePosition();
    }
  }

  /** Stops observing a removed editor. */
  function detach() {
    windows.delete(refreshBounds);
    panel_resize.disconnect();
  }

  /** Captures the primary pointer when it starts dragging the title bar. */
  function beginDrag(event) {
    if (event.button !== 0 || !event.isPrimary || event.target.closest("a, button")) {
      return;
    }
    event.preventDefault();
    titlebar.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, start_x: event.clientX - x, start_y: event.clientY - y, x, y };
    titlebar.dataset.dragging = "";
    title.focus({ preventScroll: true });
  }

  /** Moves the window with the captured pointer. */
  function moveDrag(event) {
    if (drag?.id === event.pointerId) {
      setPosition(event.clientX - drag.start_x, event.clientY - drag.start_y);
    }
  }

  /** Ends the drag on release, cancellation, or lost capture. */
  function endDrag(event) {
    if (drag?.id === event.pointerId) {
      if (drag.x !== x || drag.y !== y) {
        savePosition();
      }
      drag = undefined;
      delete titlebar.dataset.dragging;
    }
  }

  /** Moves the focused window title with the arrow keys. */
  function moveWithKeyboard(event) {
    const step = keyboard_steps[event.key];
    if (step) {
      event.preventDefault();
      const previousX = x;
      const previousY = y;
      setPosition(x + step[0], y + step[1]);
      if (x !== previousX || y !== previousY) {
        savePosition();
      }
    }
  }

  /** Keeps the window reachable when the viewport or navigation size changes. */
  function refreshBounds() {
    workspace.style.setProperty("--dashboard-menu-height", `${topbar.offsetHeight}px`);
    if (workspace.hidden || !panel.getClientRects().length || drag || panel.querySelector(".juno-window-resize[data-resizing]")) {
      return;
    }
    if (isWorkWindow) {
      const { width, height } = panel.getBoundingClientRect();
      const viewport = document.documentElement;
      moveTo(preferred?.left ?? (viewport.clientWidth - width) / 2,
        preferred?.top ?? (viewport.clientHeight - height) / 2);
    } else if (x || y) {
      setPosition(x, y);
    }
  }

  /** Clamps the requested translation to the visible area. */
  function setPosition(next_x, next_y) {
    const bounds = panel.getBoundingClientRect();
    const left = bounds.left - x;
    const top = bounds.top - y;
    const min_x = 8 - left;
    const min_y = Math.max(8, topbar.getBoundingClientRect().bottom + 6) - top;
    const max_x = document.documentElement.clientWidth - 8 - left - bounds.width;
    const max_y = dashboardBottom() - 8 - top - bounds.height;
    x = Math.max(min_x, Math.min(next_x, max_x));
    y = Math.max(min_y, Math.min(next_y, max_y));
    panel.style.setProperty("--dashboard-window-offset-x", `${x}px`);
    panel.style.setProperty("--dashboard-window-offset-y", `${y}px`);
  }
}
