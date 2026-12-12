/** Provides the shared dashboard date-time mask and UTC query conversion. */
(() => {
  "use strict";

  const separators = { 2: ".", 4: ".", 8: " ", 10: ":", 12: ":" };
  const format = "DD.MM.YYYY HH:MM:SS";

  /** Applies the Worker Logs input behavior to the form's From and To fields. */
  function attach(form) {
    const from = form.elements.namedItem("from");
    const to = form.elements.namedItem("to");
    for (const input of [from, to]) {
      input.addEventListener("input", maskInput);
      input.addEventListener("keydown", skipSeparator);
    }

    /** Replaces local form values with UTC ISO bounds and preserves open ends. */
    function writeQuery(query, focus_invalid = true) {
      const start = readBound(from, "From", focus_invalid);
      const end = readBound(to, "To", focus_invalid);
      if (start && end && start > end) {
        if (focus_invalid) {
          to.focus();
        }
        throw new Error("From must be earlier than or equal to To.");
      }
      if (start) {
        query.set("from", start.toISOString());
      } else {
        query.delete("from");
      }
      if (end) {
        query.set("to", end.toISOString());
      } else {
        query.delete("to");
      }
    }

    /** Populates the range with the supplied instants in browser-local time. */
    function setBounds(start, end) {
      from.value = formatLocalDate(start);
      to.value = formatLocalDate(end);
    }

    return { setBounds, writeQuery };
  }

  /** Parses one optional local bound and focuses invalid input when requested. */
  function readBound(input, label, focus_invalid) {
    const value = input.value.trim();
    if (!value) {
      return null;
    }
    const match = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}:\d{2}:\d{2})$/.exec(value);
    if (match && match[3] !== "0000") {
      const [, day, month, year, clock] = match;
      const date = new Date(`${year}-${month}-${day}T${clock}`);
      if (Number.isFinite(date.getTime()) && formatLocalDate(date) === value) {
        return date;
      }
    }
    if (focus_invalid) {
      input.focus();
    }
    throw new Error(`Enter a valid ${label} date and time (${format}).`);
  }

  /** Formats a Date in local time to detect normalized dates or skipped clock times. */
  function formatLocalDate(date) {
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
      .toISOString()
      .slice(0, 19)
      .replace(/^(\d{4})-(\d{2})-(\d{2})T/, "$3.$2.$1 ");
  }

  /** Inserts separators into the typed or pasted date-time digits. */
  function formatDigits(digits) {
    return Array.from(
      digits,
      /** Prepends the separator for this digit position when needed. */
      (digit, index) => (separators[index] ?? "") + digit,
    ).join("");
  }

  /** Keeps the caret by the same digit when the mask changes the input. */
  function maskInput(event) {
    const input = event.currentTarget;
    const { value, selectionStart } = input;
    const digits = value.replace(/\D/g, "").slice(0, 14);
    const formatted = formatDigits(digits);
    if (value === formatted) {
      return;
    }
    const digits_before_caret = value
      .slice(0, selectionStart)
      .replace(/\D/g, "").length;
    const caret = formatDigits(digits.slice(0, digits_before_caret)).length;
    input.value = formatted;
    input.setSelectionRange(caret, caret);
  }

  /** Lets Backspace and Delete skip a mask separator to reach the next digit. */
  function skipSeparator(event) {
    const input = event.currentTarget;
    const { value, selectionStart, selectionEnd } = input;
    if (
      selectionStart !== selectionEnd ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    if (
      event.key === "Backspace" &&
      /[. :]/.test(value.charAt(selectionStart - 1))
    ) {
      input.setSelectionRange(selectionStart - 1, selectionStart - 1);
    } else if (
      event.key === "Delete" &&
      /[. :]/.test(value.charAt(selectionStart))
    ) {
      input.setSelectionRange(selectionStart + 1, selectionStart + 1);
    }
  }

  window.DashboardDateRange = { attach };
})();
