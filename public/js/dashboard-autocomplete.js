let nextId = 0;

/** Turns a labeled text input into a selection-only autocomplete backed by canonical IDs. */
export function attachAutocomplete(input, onSelect) {
  const menu = document.createElement("span");
  const label = input.labels[0].textContent;
  menu.id = `dashboard-autocomplete-${nextId++}`;
  menu.className = "autocomplete-menu icon-select-menu juno-autocomplete-menu";
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", label);
  menu.setAttribute("popover", "manual");
  menu.hidden = true;
  input.after(menu);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-label", label);
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", menu.id);
  input.setAttribute("aria-expanded", "false");
  let choices = [];
  let matches = [];
  let selection;
  let active = -1;
  const workspace = input.closest(".dashboard-workspace");
  const dialog = input.closest("dialog");
  input.addEventListener("focus", open);
  input.addEventListener("click", reopen);
  input.addEventListener("input", search);
  input.addEventListener("blur", close);
  input.addEventListener("keydown", handleKeys);
  menu.addEventListener("mousedown", keepFocus);
  menu.addEventListener("click", chooseWithPointer);

  /** Replaces suggestions and optionally selects the default choice. */
  function setChoices(items, defaultValue) {
    choices = items;
    selection = items.find(([value]) => value === defaultValue);
    close();
    menu.replaceChildren();
  }

  /** Shows every choice when opening an already selected field. */
  function open() {
    if (menu.hidden && !input.disabled) {
      input.select();
      show(selection ? "" : input.value);
    }
  }

  /** Selects the committed label when the user clicks into a newly opened field. */
  function reopen() {
    if (selection?.[1] === input.value) {
      input.select();
    }
    open();
  }

  /** Searches the current options while requiring a committed choice for submission. */
  function search(event) {
    if (!event.isComposing) {
      input.setCustomValidity("Choose an option from the list.");
      show(input.value);
    }
  }

  /** Renders case-insensitive matches and anchors the popup above the dashboard windows. */
  function show(query) {
    const term = query.trim().toLowerCase();
    matches = choices.filter(([value, label]) => value.toLowerCase().includes(term) || label.toLowerCase().includes(term));
    menu.replaceChildren(...matches.map(render));
    if (!matches.length) {
      const empty = document.createElement("span");
      empty.className = "autocomplete-empty";
      empty.textContent = "No matches";
      menu.append(empty);
    }
    menu.scrollTop = 0;
    active = -1;
    input.removeAttribute("aria-activedescendant");
    if (menu.hidden) {
      menu.hidden = false;
      menu.showPopover?.();
      input.setAttribute("aria-expanded", "true");
      window.addEventListener("resize", position);
      window.addEventListener("scroll", position, true);
      workspace?.addEventListener("dashboard-window-hide", close);
      dialog?.addEventListener("close", close);
    }
    position();
  }

  /** Keeps the list within the viewport and opens upward near its lower edge. */
  function position(event) {
    if (event?.target === menu) {
      return;
    }
    const bounds = input.getBoundingClientRect();
    const viewport = document.documentElement;
    if (!bounds.width || bounds.bottom <= 0 || bounds.top >= viewport.clientHeight) {
      close();
      return;
    }
    const width = Math.min(bounds.width, viewport.clientWidth - 16);
    const above = Math.max(0, bounds.top - 13);
    const below = Math.max(0, viewport.clientHeight - bounds.bottom - 13);
    menu.style.width = `${width}px`;
    menu.style.left = `${Math.max(8, Math.min(bounds.left, viewport.clientWidth - width - 8))}px`;
    const upward = Math.min(240, menu.scrollHeight + 2) > below && above > below;
    menu.style.maxHeight = `${Math.min(240, upward ? above : below)}px`;
    menu.style.top = `${upward ? bounds.top - 5 - menu.offsetHeight : bounds.bottom + 5}px`;
  }

  /** Renders a text option with its dashboard icon. */
  function render(choice, index) {
    const [value, label, icon] = choice;
    const row = document.createElement("span");
    const glyph = document.createElement("span");
    row.id = `${menu.id}-option-${index}`;
    row.dataset.index = index;
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(value === selection?.[0]));
    glyph.className = `select-option-icon ${icon}`;
    glyph.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.textContent = label;
    row.append(glyph, text);
    return row;
  }

  /** Restores the committed ID and removes transient listeners when the popup closes. */
  function close() {
    if (!menu.hidden) {
      menu.hidePopover?.();
      menu.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      workspace?.removeEventListener("dashboard-window-hide", close);
      dialog?.removeEventListener("close", close);
    }
    input.value = selection?.[1] ?? "";
    input.setCustomValidity("");
  }

  /** Prevents a pointer selection from blurring the combobox prematurely. */
  function keepFocus(event) {
    event.preventDefault();
  }

  /** Commits the option chosen with the pointer. */
  function chooseWithPointer(event) {
    event.preventDefault();
    const row = event.target.closest("[data-index]");
    if (row) {
      choose(Number(row.dataset.index));
    }
  }

  /** Commits an option and only notifies consumers when the selected ID changes. */
  function choose(index) {
    const changed = selection?.[0] !== matches[index][0];
    selection = matches[index];
    close();
    if (changed) {
      onSelect?.(selection[0]);
    }
  }

  /** Supports navigating, committing, and dismissing suggestions from the keyboard. */
  function handleKeys(event) {
    const { key } = event;
    if (event.isComposing) {
      return;
    }
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      open();
      if (matches.length) {
        const start = active < 0 && key === "ArrowUp" ? matches.length : active;
        menu.children[active]?.classList.remove("active");
        active = Math.max(0, Math.min(start + (key === "ArrowDown" ? 1 : -1), matches.length - 1));
        const row = menu.children[active];
        row.classList.add("active");
        input.setAttribute("aria-activedescendant", row.id);
        menu.scrollTop += Math.max(0, row.offsetTop + row.offsetHeight - menu.scrollTop - menu.clientHeight);
        menu.scrollTop = Math.min(menu.scrollTop, row.offsetTop);
      }
    } else if (key === "Enter" && !menu.hidden) {
      event.preventDefault();
      if (matches.length) {
        choose(Math.max(active, 0));
      }
    } else if (key === "Escape" && !menu.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return {
    setChoices,
    /** Returns the committed ID independently of the visible option label. */
    get value() { return selection?.[0] ?? ""; },
  };
}
