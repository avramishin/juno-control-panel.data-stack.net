/** Renders dashboard dropdowns with a visible trigger and list backed by a native select. */
(() => {
  "use strict";

  let next_id = 0;

  /** Builds an option for a select whose choices are loaded from the API. */
  function option(label, value, icon_class, selected_label) {
    const item = new Option(label, value);
    item.dataset.icon = icon_class;
    if (selected_label !== undefined) {
      item.dataset.selectedLabel = selected_label;
    }
    return item;
  }

  /** Updates a decorative icon using the dashboard icon set. */
  function setIcon(node, item) {
    node.className = `select-option-icon ${item?.dataset.icon ?? ""}`;
    node.setAttribute("aria-hidden", "true");
  }

  /** Reads the label before inserting the visible control alongside the source select. */
  function fieldLabel(select) {
    if (select.hasAttribute("aria-label")) {
      return select.getAttribute("aria-label");
    }
    let text = "";
    for (const node of select.labels[0]?.childNodes ?? []) {
      if (node !== select) {
        text += node.textContent;
      }
    }
    return text.trim();
  }

  /** Adds a select-only combobox and keeps the original control for form handling. */
  function enhance(select) {
    if (select.classList.contains("icon-select-source")) {
      return;
    }
    const id = `icon-select-${next_id++}`;
    const label = fieldLabel(select);
    const wrapper = document.createElement("span");
    const trigger = document.createElement("button");
    const selected_icon = document.createElement("span");
    const selected_text = document.createElement("span");
    const menu = document.createElement("span");
    const message = document.createElement("span");

    wrapper.className = "icon-select";
    trigger.type = "button";
    trigger.className = "icon-select-trigger";
    trigger.setAttribute("role", "combobox");
    trigger.setAttribute("aria-label", label);
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", `${id}-options`);
    trigger.setAttribute("aria-describedby", `${id}-value`);
    if (select.required) {
      trigger.setAttribute("aria-required", "true");
    }

    selected_text.id = `${id}-value`;
    menu.id = `${id}-options`;
    menu.className = "autocomplete-menu icon-select-menu";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", label);
    menu.hidden = true;
    const uses_popover = typeof menu.showPopover === "function";
    if (uses_popover) {
      menu.setAttribute("popover", "manual");
    }
    message.id = `${id}-error`;
    message.className = "icon-select-error";
    message.hidden = true;

    trigger.append(selected_icon, selected_text);
    wrapper.append(trigger, menu, message);
    select.after(wrapper);
    select.classList.add("icon-select-source");

    let choices = [];
    let active = -1;
    const workspace = select.closest(".dashboard-workspace");
    const dialog = select.closest("dialog");
    select.addEventListener("change", sync);
    select.addEventListener("invalid", showError);
    select.form?.addEventListener("reset", syncAfterReset);
    select.labels[0]?.addEventListener("click", focusFromLabel);
    trigger.addEventListener("click", toggle);
    trigger.addEventListener("keydown", handleKeys);
    trigger.addEventListener("blur", close);
    menu.addEventListener("mousedown", keepTriggerFocused);
    menu.addEventListener("click", chooseWithPointer);
    new MutationObserver(sync).observe(select, {
      attributes: true,
      attributeFilter: ["disabled", "selected", "data-icon", "label", "value"],
      childList: true,
      subtree: true,
    });
    sync();

    /** Refreshes the trigger from the native field after loading, editing, or selecting. */
    function sync() {
      close();
      const item = select.selectedOptions[0];
      setIcon(selected_icon, item);
      selected_text.textContent = item?.dataset.selectedLabel ?? item?.label ?? "";
      const disabled = select.matches(":disabled");
      trigger.setAttribute("aria-disabled", String(disabled));
      trigger.tabIndex = disabled ? -1 : 0;
      if (disabled || select.validity.valid) {
        clearError();
      }
    }

    /** Reads the reset value after the form and page have finished updating it. */
    function syncAfterReset() {
      clearError();
      queueMicrotask(sync);
    }

    /** Shows native validation feedback on the visible control. */
    function showError(event) {
      event.preventDefault();
      message.textContent = select.validationMessage;
      message.hidden = false;
      trigger.setAttribute("aria-invalid", "true");
      trigger.setAttribute("aria-describedby", `${id}-value ${id}-error`);
      const first_invalid = Array.from(select.form?.elements ?? [select])
        .find(isInvalid);
      if (first_invalid === select) {
        trigger.focus();
      }
    }

    /** Identifies fields that participate in the current validation pass. */
    function isInvalid(field) {
      return field.willValidate && !field.validity.valid;
    }

    /** Clears feedback after a valid selection or form reset. */
    function clearError() {
      trigger.removeAttribute("aria-invalid");
      trigger.setAttribute("aria-describedby", `${id}-value`);
      message.hidden = true;
    }

    /** Toggles the rendered choices from the visible trigger. */
    function toggle() {
      if (select.matches(":disabled")) {
        return;
      }
      if (menu.hidden) {
        open();
      } else {
        close();
      }
    }

    /** Focuses the visible control when its field label is clicked. */
    function focusFromLabel(event) {
      if (wrapper.contains(event.target) || event.target === select) {
        return;
      }
      event.preventDefault();
      if (!select.matches(":disabled")) {
        trigger.focus();
      }
    }

    /** Opens the popup and highlights the current selection. */
    function open() {
      choices = Array.from(select.options).filter(isChoice);
      if (choices.length === 0) {
        return;
      }
      menu.replaceChildren(...choices.map(renderChoice));
      menu.hidden = false;
      if (uses_popover) {
        menu.showPopover();
      }
      trigger.setAttribute("aria-expanded", "true");
      if (!positionMenu()) {
        return;
      }
      document.addEventListener("pointerdown", closeOutside);
      window.addEventListener("resize", positionMenu);
      window.addEventListener("scroll", positionAfterScroll, true);
      workspace?.addEventListener("dashboard-window-hide", close);
      dialog?.addEventListener("close", close);
      highlight(Math.max(0, choices.indexOf(select.selectedOptions[0])));
    }

    /** Anchors the list in the viewport so a scrolling dialog cannot clip it. */
    function positionMenu() {
      const bounds = trigger.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      if (!trigger.getClientRects().length || bounds.bottom <= 0 || bounds.top >= height) {
        close();
        return false;
      }
      const edge = 8;
      const gap = 5;
      const limit = 260;
      const above = Math.max(0, bounds.top - gap - edge);
      const below = Math.max(0, height - bounds.bottom - gap - edge);
      const available_width = Math.max(0, width - 2 * edge);
      menu.style.minWidth = `${Math.min(bounds.width, available_width)}px`;
      menu.style.maxWidth = `${Math.min(available_width, Math.max(bounds.width, 512))}px`;
      const menu_width = menu.getBoundingClientRect().width;
      const menu_height = Math.min(limit, menu.scrollHeight + 2);
      const open_above = menu_height > below && above > below;
      menu.style.left = `${Math.max(edge, Math.min(bounds.left, width - edge - menu_width))}px`;
      menu.style.maxHeight = `${Math.min(limit, open_above ? above : below)}px`;
      menu.style.top = `${open_above ? bounds.top - gap - menu.offsetHeight : bounds.bottom + gap}px`;
      return true;
    }

    /** Follows its trigger while leaving the option list free to scroll. */
    function positionAfterScroll(event) {
      if (event.target !== menu) {
        positionMenu();
      }
    }

    /** Includes choices that can be selected by pointer or keyboard. */
    function isChoice(item) {
      return !item.hidden && !item.matches(":disabled");
    }

    /** Creates a text label and icon for one source option. */
    function renderChoice(item, position) {
      const row = document.createElement("span");
      const icon = document.createElement("span");
      const label = document.createElement("span");
      row.id = `${id}-option-${position}`;
      row.dataset.position = position;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(item.selected));
      setIcon(icon, item);
      label.textContent = item.label;
      row.append(icon, label);
      return row;
    }

    /** Updates keyboard focus while leaving the actual value unchanged. */
    function highlight(position) {
      active = Math.max(0, Math.min(position, choices.length - 1));
      const row = menu.children[active];
      menu.querySelector(".active")?.classList.remove("active");
      row.classList.add("active");
      trigger.setAttribute("aria-activedescendant", row.id);
      if (row.offsetTop < menu.scrollTop) {
        menu.scrollTop = row.offsetTop;
      }
      const bottom = row.offsetTop + row.offsetHeight;
      if (bottom > menu.scrollTop + menu.clientHeight) {
        menu.scrollTop = bottom - menu.clientHeight;
      }
    }

    /** Closes the popup and removes temporary keyboard focus. */
    function close() {
      if (menu.hidden) {
        return;
      }
      if (uses_popover && menu.matches(":popover-open")) {
        menu.hidePopover();
      }
      menu.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      trigger.removeAttribute("aria-activedescendant");
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", positionAfterScroll, true);
      workspace?.removeEventListener("dashboard-window-hide", close);
      dialog?.removeEventListener("close", close);
    }

    /** Commits a choice and notifies the page through the native field. */
    function choose(position) {
      const item = choices[position];
      if (!item || select.matches(":disabled")) {
        return;
      }
      const changed = !item.selected;
      item.selected = true;
      sync();
      if (!changed) {
        return;
      }
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }

    /** Keeps the trigger focused until a pointer selection is committed. */
    function keepTriggerFocused(event) {
      event.preventDefault();
    }

    /** Chooses the option under the pointer. */
    function chooseWithPointer(event) {
      const row = event.target.closest("[data-position]");
      if (!row) {
        return;
      }
      event.preventDefault();
      choose(Number(row.dataset.position));
    }

    /** Closes the list when the pointer leaves the component. */
    function closeOutside(event) {
      if (!menu.hidden && !wrapper.contains(event.target)) {
        close();
      }
    }

    /** Handles arrow navigation, selection, and cancellation in the popup. */
    function handleKeys(event) {
      if (select.matches(":disabled")) {
        return;
      }
      const { key } = event;
      if (key === "Tab") {
        close();
        return;
      }
      if (menu.hidden) {
        if (key === "ArrowDown" || key === "ArrowUp") {
          event.preventDefault();
          open();
        }
        return;
      }
      switch (key) {
        case "ArrowDown": highlight(active + 1); break;
        case "ArrowUp": highlight(active - 1); break;
        case "Home": highlight(0); break;
        case "End": highlight(choices.length - 1); break;
        case "Enter":
        case " ": choose(active); break;
        case "Escape": close(); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    }
  }

  document.querySelectorAll("select[data-icon-select]").forEach(enhance);
  window.DashboardIconSelect = { enhance, option };
})();
