/** Provides one keyboard-accessible action menu for dashboard tables and selections. */
(() => {
  "use strict";

  const menu = document.createElement("div");
  menu.id = "table-actions-menu";
  menu.className = "table-actions-menu";
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  document.body.append(menu);

  let trigger = null;

  document.addEventListener("pointerdown", closeOutside);
  document.addEventListener("focusin", closeOutside);
  window.addEventListener("scroll", closeOnScroll, true);
  window.addEventListener("resize", closeOnResize);
  menu.addEventListener("keydown", handleMenuKeys);

  /** Creates the right-aligned cell with a single gear for the row's actions. */
  function cell(label, actions) {
    const cell = document.createElement("td");
    cell.className = "table-actions-column";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "details-button table-actions-trigger";
    button.append(icon("icon-gear"));
    attach(button, label, actions);
    cell.append(button);
    return cell;
  }

  /** Connects a row or selection button to the shared menu. */
  function attach(button, label, actions) {
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", menu.id);
    button.addEventListener("click", toggle);
    button.addEventListener("keydown", openWithArrow);

    /** Toggles the menu when its button is activated. */
    function toggle() {
      if (trigger === button) {
        close();
      } else {
        open(button, actions);
      }
    }

    /** Opens the menu from the trigger with focus at the requested end. */
    function openWithArrow(event) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
        return;
      }
      event.preventDefault();
      open(button, actions, event.key === "ArrowUp");
    }
  }

  /** Reuses the page-level menu so table overflow cannot clip it. */
  function open(button, actions, focus_last = false) {
    close();
    const items = typeof actions === "function" ? actions() : actions;
    if (!items.length) {
      return;
    }
    trigger = button;
    trigger.setAttribute("aria-expanded", "true");
    menu.setAttribute("aria-label", trigger.getAttribute("aria-label"));
    menu.replaceChildren(...items.map(menuItem));
    menu.hidden = false;
    positionMenu();
    (focus_last ? menu.lastElementChild : menu.firstElementChild)?.focus({ preventScroll: true });
  }

  /** Creates a menu item that closes the menu before running the row action. */
  function menuItem(action) {
    const item = document.createElement("button");
    item.type = "button";
    item.tabIndex = -1;
    item.className = "table-action-item";
    item.classList.toggle("table-action-danger", action.danger === true);
    item.setAttribute("role", "menuitem");
    item.append(icon(action.icon), action.label);
    item.addEventListener("click", select);
    return item;

    /** Restores focus to the row before opening a dialog or running another action. */
    function select() {
      close(true);
      action.run();
    }
  }

  /** Creates a decorative icon using the dashboard icon set. */
  function icon(name) {
    const node = document.createElement("i");
    node.className = `section-icon ${name}`;
    node.setAttribute("aria-hidden", "true");
    return node;
  }

  /** Aligns the menu with the gear and flips it above when needed. */
  function positionMenu() {
    const edge = 8;
    const gap = 4;
    const bounds = trigger.getBoundingClientRect();
    const right = document.documentElement.clientWidth - menu.offsetWidth - edge;
    const bottom = window.innerHeight - menu.offsetHeight - edge;
    const below = bounds.bottom + gap;
    const top = below <= bottom ? below : bounds.top - menu.offsetHeight - gap;
    menu.style.left = `${Math.max(edge, Math.min(bounds.right - menu.offsetWidth, right))}px`;
    menu.style.top = `${Math.max(edge, Math.min(top, bottom))}px`;
  }

  /** Hides the menu and optionally restores focus to its gear. */
  function close(restore_focus = false) {
    if (!trigger) {
      return;
    }
    const previous = trigger;
    trigger = null;
    previous.setAttribute("aria-expanded", "false");
    menu.hidden = true;
    if (restore_focus) {
      previous.focus({ preventScroll: true });
    }
  }

  /** Dismisses the menu when the pointer or focus moves outside its row control. */
  function closeOutside(event) {
    if (trigger && !trigger.contains(event.target) && !menu.contains(event.target)) {
      close();
    }
  }

  /** Dismisses the menu when scrolling moves the anchor. */
  function closeOnScroll(event) {
    if (event.target === window || !menu.contains(event.target)) {
      close();
    }
  }

  /** Dismisses the menu before the table changes viewport dimensions. */
  function closeOnResize() {
    close();
  }

  /** Supports arrow navigation, Home, End, Escape, and normal Tab order. */
  function handleMenuKeys(event) {
    if (event.key === "Tab") {
      close(true);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
      return;
    }
    const items = Array.from(menu.children);
    const index = items.indexOf(document.activeElement);
    const destinations = {
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    };
    if (!Object.hasOwn(destinations, event.key)) {
      return;
    }
    event.preventDefault();
    items[destinations[event.key]]?.focus({ preventScroll: true });
  }

  window.TableActions = { attach, cell, close };
})();
