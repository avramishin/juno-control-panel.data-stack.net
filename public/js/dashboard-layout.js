/** Uses the same preference key for the standalone and floating versions of a window. */
function storageKey(workspace, part) {
  return `juno.dashboard.${workspace.dataset.layoutKey}.${part}`;
}

/** Reads saved layout preferences when browser storage is available. */
export function readLayout(workspace, part) {
  try {
    return JSON.parse(localStorage.getItem(storageKey(workspace, part))) ?? {};
  } catch {
    return {};
  }
}

/** Preserves the layout across window closures and page reloads. */
export function saveLayout(workspace, part, value) {
  try {
    localStorage.setItem(storageKey(workspace, part), JSON.stringify(value));
  } catch {
    // The resized layout remains usable for the current page.
  }
}
