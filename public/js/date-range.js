/** Provides the shared dashboard date-time mask and UTC query conversion. */
(() => {
  "use strict";

  const separators = { 4: "-", 6: "-", 8: " ", 10: ":", 12: ":" };
  const format = "YYYY-MM-DD HH:MM:SS";

  /** Applies the shared date-time format and mask to the From and To fields. */
  function attach(form) {
    const from = form.elements.namedItem("from");
    const to = form.elements.namedItem("to");
    for (const input of [from, to]) {
      input.placeholder = format;
      input.addEventListener("input", maskInput);
      input.addEventListener("keydown", skipSeparator);
    }

    /** Replaces local form values with UTC ISO bounds and preserves open ends. */
    function writeQuery(query, focus_invalid = true) {
      const start = readBound(from);
      const end = readBound(to);
      const reversed = start != null && end != null && start > end;
      from.setAttribute("aria-invalid", String(start === undefined));
      to.setAttribute("aria-invalid", String(end === undefined || reversed));
      if (start === undefined || end === undefined) {
        const invalid = start === undefined ? from : to;
        if (focus_invalid) {
          invalid.focus();
        }
        throw new Error(`Enter a valid ${invalid === from ? "From" : "To"} date and time (${format}).`);
      }
      if (reversed) {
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

    /** Sets default bounds using calendar days relative to the operator's local time. */
    function setRelativeDays(from_days, to_days) {
      const now = new Date();
      const start = new Date(now);
      const end = new Date(now);
      start.setDate(start.getDate() + from_days);
      end.setDate(end.getDate() + to_days);
      setBounds(start, end);
    }

    return { setBounds, setRelativeDays, writeQuery };
  }

  /** Parses a local bound, distinguishing an empty field from an invalid value. */
  function readBound(input) {
    const value = input.value.trim();
    if (!value) {
      return null;
    }
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) && !value.startsWith("0000-")) {
      const date = new Date(value.replace(" ", "T"));
      if (Number.isFinite(date.getTime()) && formatLocalDate(date) === value) {
        return date;
      }
    }
    return undefined;
  }

  /** Formats a Date in local time to detect normalized dates or skipped clock times. */
  function formatLocalDate(date) {
    return formatUtcDate(new Date(date.getTime() - date.getTimezoneOffset() * 60_000));
  }

  /** Formats a Date as a UTC timestamp with second precision. */
  function formatUtcDate(date) {
    return date.toISOString().slice(0, 19).replace("T", " ");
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
      /[- :]/.test(value.charAt(selectionStart - 1))
    ) {
      input.setSelectionRange(selectionStart - 1, selectionStart - 1);
    } else if (
      event.key === "Delete" &&
      /[- :]/.test(value.charAt(selectionStart))
    ) {
      input.setSelectionRange(selectionStart + 1, selectionStart + 1);
    }
  }

  window.DashboardDateRange = { attach, formatUtcDate };
})();
