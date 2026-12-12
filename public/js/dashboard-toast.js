/** Shows transient action feedback in the bottom-right corner of the dashboard. */
(() => {
  "use strict";

  const lifetime_ms = 5_000;
  const stack = document.createElement("div");
  stack.className = "dashboard-toast-stack";
  stack.hidden = true;

  const uses_popover = typeof stack.showPopover === "function";
  if (uses_popover) {
    stack.setAttribute("popover", "manual");
  }

  const dialog_observer = new MutationObserver(syncWithDialog);
  dialog_observer.observe(document.body, {
    attributes: true,
    attributeFilter: ["open"],
    subtree: true,
  });

  /** Shows confirmation of a completed dashboard action. */
  function success(message) {
    show("success", message);
  }

  /** Shows an error raised by a dashboard action. */
  function error(message) {
    show("error", message);
  }

  /** Adds one independently timed toast without changing the current focus. */
  function show(kind, message) {
    mount();
    const toast = document.createElement("div");
    toast.className = `dashboard-toast dashboard-toast-${kind}`;
    toast.setAttribute("role", kind === "error" ? "alert" : "status");
    toast.setAttribute("aria-atomic", "true");

    const icon = document.createElement("i");
    icon.className = `section-icon icon-status-${kind === "error" ? "failure" : "success"}`;
    icon.setAttribute("aria-hidden", "true");
    toast.append(icon);
    stack.append(toast);
    toast.append(message);
    setTimeout(expire, lifetime_ms);

    /** Removes this toast when its display time elapses. */
    function expire() {
      toast.remove();
      if (stack.childElementCount) {
        return;
      }
      unmountPopover();
      stack.hidden = true;
    }
  }

  /** Keeps active toasts visible and accessible when a modal opens or closes. */
  function syncWithDialog() {
    if (stack.childElementCount) {
      mount();
    }
  }

  /** Places the stack inside the active modal and above its content. */
  function mount() {
    const host = document.querySelector("dialog:modal") ?? document.body;
    if (stack.parentElement !== host) {
      unmountPopover();
      host.append(stack);
    }
    stack.hidden = false;
    if (uses_popover && !stack.matches(":popover-open")) {
      stack.showPopover();
    }
  }

  /** Leaves the top layer before hiding or moving the toast stack. */
  function unmountPopover() {
    if (uses_popover && stack.matches(":popover-open")) {
      stack.hidePopover();
    }
  }

  window.DashboardToast = { success, error };
})();
