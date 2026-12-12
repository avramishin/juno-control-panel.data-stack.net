import { readLayout, saveLayout } from "./dashboard-layout.js";
import { dashboardBottom } from "./dashboard-window-movement.js";

const columnMinimum = 48;
const columnMaximum = 1600;

/** Adds right, bottom, and corner grips to a dashboard window. */
export function attachWindowResize(workspace, { moveTo, savePosition }) {
  const panel = workspace.querySelector(".dashboard-window");
  const saved = readLayout(workspace, "size");
  const size = {};
  for (const axis of ["width", "height"]) {
    if (Number.isFinite(saved[axis]) && saved[axis] > 0) {
      setSize(axis, saved[axis]);
    }
  }

  for (const [edge, axes] of [["right", ["width"]], ["bottom", ["height"]], ["corner", ["width", "height"]]]) {
    const grip = document.createElement("span");
    grip.className = "juno-window-resize";
    grip.dataset.resizeEdge = edge;
    grip.setAttribute("aria-hidden", "true");
    panel.append(grip);
    trackResize(grip, (start) => {
      const initial = panel.getBoundingClientRect();
      const changed = new Set();
      return {
        /** Resizes from the captured top-left corner and keeps it reachable. */
        move(event) {
          const viewport = document.documentElement;
          const available = { width: viewport.clientWidth - initial.left - 8, height: dashboardBottom() - initial.top - 8 };
          const delta = { width: event.clientX - start.clientX, height: event.clientY - start.clientY };
          const minimum = { width: 300, height: 220 };
          for (const axis of axes) {
            if (delta[axis] || changed.has(axis)) {
              changed.add(axis);
              setSize(axis, Math.max(Math.min(minimum[axis], available[axis]), Math.min(initial[axis] + delta[axis], available[axis])));
            }
          }
          if (changed.size) {
            moveTo(initial.left, initial.top);
          }
        },
        /** Stores only axes the operator has actually resized. */
        finish() {
          if (changed.size) {
            const actual = panel.getBoundingClientRect();
            for (const axis of changed) {
              setSize(axis, actual[axis]);
            }
            moveTo(initial.left, initial.top);
            savePosition();
            saveLayout(workspace, "size", size);
          }
        },
      };
    });
  }

  /** Updates the preferred dimension while CSS clamps it to the available viewport. */
  function setSize(axis, value) {
    size[axis] = Math.max(1, Math.round(value));
    workspace.style.setProperty(`--juno-window-${axis}`, `${size[axis]}px`);
  }
}

/** Adds draggable column dividers backed by a stable set of pixel widths. */
export function attachColumnResize(workspace, table) {
  const headers = [...table.tHead.rows[0].cells];
  const keys = headers.map((header) => header.dataset.column ?? "row-actions");
  const group = document.createElement("colgroup");
  const columns = headers.map(() => group.appendChild(document.createElement("col")));
  table.prepend(group);
  const saved = readLayout(workspace, "columns");
  let widths;
  if (keys.every((key) => Number.isFinite(saved[key]) && saved[key] > 0)) {
    widths = keys.map((key) => saved[key]);
    applyWidths();
  }

  headers.forEach((header, index) => {
    if (!header.dataset.column) {
      return;
    }
    const grip = document.createElement("span");
    grip.className = "juno-column-resize";
    grip.setAttribute("aria-hidden", "true");
    header.append(grip);
    trackResize(grip, (start) => {
      const initial = widths ?? headers.map((item) => item.getBoundingClientRect().width);
      let changed = false;
      return {
        /** Changes the selected column while preserving the other column widths. */
        move(event) {
          const delta = event.clientX - start.clientX;
          if (!delta && !changed) {
            return;
          }
          widths = [...initial];
          widths[index] = Math.max(columnMinimum, Math.min(columnMaximum, Math.round(initial[index] + delta)));
          changed = true;
          applyWidths();
        },
        /** Saves the width of each column by its stable field name. */
        finish() {
          if (changed) {
            saveLayout(workspace, "columns", Object.fromEntries(keys.map((key, index) => [key, widths[index]])));
          }
        },
      };
    });
  });

  /** Switches to fixed columns once the operator chooses their own widths. */
  function applyWidths() {
    table.dataset.columnWidths = "";
    table.style.width = `${widths.reduce((sum, width) => sum + width, 0)}px`;
    columns.forEach((column, index) => {
      column.style.width = `${widths[index]}px`;
    });
  }
}

/** Tracks a primary pointer until the resize grip loses capture. */
function trackResize(grip, startResize) {
  let drag;
  grip.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0 || drag) {
      return;
    }
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    grip.dataset.resizing = "";
    drag = { id: event.pointerId, ...startResize(event) };
  });
  grip.addEventListener("pointermove", (event) => {
    if (event.pointerId === drag?.id) {
      drag.move(event);
    }
  });
  grip.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId === drag?.id) {
      drag.finish();
      drag = undefined;
      delete grip.dataset.resizing;
    }
  });
}
