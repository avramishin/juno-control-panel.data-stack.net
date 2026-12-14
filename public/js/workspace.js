import { attachWindowMovement } from "./dashboard-window-movement.js";
import { attachColumnResize } from "./dashboard-resize.js";
import { attachAutocomplete } from "./dashboard-autocomplete.js";

const api = (...args) => window.AdminSession.api(...args);
const roles = [
  ["viewer", "Viewer", "icon-details"],
  ["treasurer", "Treasurer", "icon-amounts"],
  ["super_admin", "Super admin", "icon-lock"],
];
const pageSize = 25;
let nextEditorFormId = 0;
const columns = {
  balances: [["currency_id", "Currency"], ["free_balance", "Available", "number"],
    ["exposed_balance", "Exposed", "number"], ["total_balance", "Total", "number"]],
  conversions: [["created_at_iso", "Time (UTC)"], ["wallet_id", "Wallet", "stretch"], ["source_currency_id", "From"],
    ["source_currency_amount", "Amount sent", "number"], ["target_currency_id", "To"], ["target_currency_amount", "Amount received", "number"],
    ["status", "Status", "", conversionStatus]],
  orders: [["created_at_iso", "Time (UTC)"], ["wallet_id", "Wallet"], ["instrument_id", "Instrument", "label"],
    ["side", "Side", "", orderLabel], ["type", "Type", "", orderLabel], ["time_in_force", "TIF", "", orderLabel],
    ["quantity", "Quantity", "number"], ["quantity_mode", "Quantity mode", "", orderLabel],
    ["price", "Price", "number"], ["status", "Status", "", orderStatusBadge]],
  tickers: [["name", "Symbol", "label"], ["ask", "Ask", "number"], ["bid", "Bid", "number"], ["spread", "Spread", "number"],
    ["price_24h_change", "24h change", "number", tickerChange], ["ts", "Updated (UTC)"]],
  admins: [["email", "Email", "label"], ["role", "Role", "", roleLabel], ["active", "Status"], ["created_at", "Created (UTC)"]],
  invites: [["email", "Email", "label"], ["role", "Role", "", roleLabel], ["expires_at", "Expires (UTC)"]],
  audit: [["occurred_at", "Time (UTC)"], ["admin_email", "Administrator", "label"], ["ip_address", "IP address"],
    ["action", "Action"], ["summary", "Change", "audit-change"]],
};

/** Creates a UI node and inserts server data as text. */
function node(tag, className = "", text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

/** Creates an icon-labeled action button. */
function button(label, icon, className = "ghost-button", type = "button") {
  const element = node("button", className);
  element.type = type;
  const graphic = node("i", "button-icon icon-" + icon);
  graphic.setAttribute("aria-hidden", "true");
  element.append(graphic, label);
  return element;
}

/** Creates a compact dashboard toolbar button with an accessible action label. */
function toolbarButton(label, icon, className = "ghost-button") {
  const control = button("", icon, `${className} dashboard-window-toolbar-button`);
  control.setAttribute("aria-label", label);
  control.title = label;
  return control;
}

/** Creates a visible form label containing its associated input. */
function field(name, label, options = {}) {
  const wrapper = node("label", options.className);
  const input = node(options.choices ? "select" : "input");
  input.name = name;
  input.required = options.required ?? true;
  if (options.choices) {
    setOptions(input, options.choices);
  } else {
    input.type = options.type ?? "text";
    input.maxLength = options.maxLength ?? 256;
    input.autocomplete = options.autocomplete ?? "off";
    if (input.type === "number") {
      input.step = "any";
      input.min = "0";
    }
    if (options.value) {
      input.value = options.value;
    }
  }
  wrapper.append(node("span", "", label), input);
  return { wrapper, input };
}

/** Replaces select options while preserving the previous choice when possible. */
function setOptions(select, choices) {
  const previous = select.value;
  select.replaceChildren(...choices.map((choice) => {
    const [value, label, icon = "icon-operations", selectedLabel] = choice;
    return window.DashboardIconSelect.option(label, value, icon, selectedLabel);
  }));
  if (choices.some(([value]) => value === previous)) {
    select.value = previous;
  }
}

/** Creates the filter and action toolbar shared by work windows. */
function toolbar(parent) {
  const element = node("div", "filter-bar juno-toolbar");
  parent.append(element);
  return element;
}

/** Applies the same alignment and width policy to a column's header and cells. */
function tableCell(tag, key, kind) {
  const classes = kind === "number" ? "table-compact table-number" :
    ["label", "stretch", "audit-change"].includes(kind) ? "" : "table-compact";
  const cell = node(tag, classes);
  cell.dataset.column = key;
  return cell;
}

/** Creates a sticky-header table and returns a renderer for its rows. */
function table(parent, definitions, rowAction) {
  const scroll = node("div", "table-container asset-table-scroll juno-ledger");
  scroll.tabIndex = 0;
  const table = node("table", "asset-table");
  const row = table.createTHead().insertRow();
  for (const [key, label, kind] of definitions) {
    const heading = tableCell("th", key, kind);
    heading.title = label;
    heading.append(node("span", "juno-column-title", label));
    heading.scope = "col";
    row.append(heading);
  }
  if (rowAction) {
    const heading = node("th", "table-actions-column");
    heading.setAttribute("aria-label", "Actions");
    heading.scope = "col";
    row.append(heading);
  }
  const body = table.createTBody();
  const emptyState = node("p", "juno-table-empty");
  emptyState.setAttribute("role", "status");
  emptyState.hidden = true;
  scroll.append(table, emptyState);
  parent.append(scroll);
  attachColumnResize(parent.closest(".dashboard-workspace"), table);

  /** Replaces the visible rows while retaining the table and scroll container. */
  return function render(items, empty = "No results") {
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const row = node("tr");
      for (const [key, , kind, format = display] of definitions) {
        const cell = tableCell("td", key, kind);
        if (kind === "audit-change") {
          cell.append(node("span", "juno-audit-change", item[key]));
          row.append(cell);
          continue;
        }
        const value = format(item[key], key);
        const label = node("span", kind === "label" ? "juno-cell-label" : "juno-cell-value");
        label.append(value);
        label.title = label.textContent;
        cell.append(label);
        row.append(cell);
      }
      if (rowAction) {
        row.append(rowAction(item));
      }
      fragment.append(row);
    }
    body.replaceChildren(fragment);
    emptyState.hidden = items.length > 0;
    emptyState.textContent = items.length === 0 ? empty : "";
  };
}

/** Formats display-only values and keeps nulls visually distinct from zeros. */
function display(value, key) {
  if (value === null || value === undefined) {
    return "—";
  }
  if (key === "active") {
    return value ? "Active" : "Inactive";
  }
  if (key === "ts" || key.endsWith("_at") || key.endsWith("_iso")) {
    const utc = new Date(String(value).replace(" ", "T") + (/^\d{4}-\d{2}-\d{2}[ T][0-9:.]+$/.test(value) ? "Z" : ""));
    return Number.isNaN(utc.getTime()) ? String(value) : window.DashboardDateRange.formatUtcDate(utc);
  }
  return String(value);
}

/** Displays the same role label used by the role selector. */
function roleLabel(value) {
  /** Matches the role identifier returned by the API. */
  const choice = roles.find(([id]) => id === value);
  return choice?.[1] ?? display(value, "role").replaceAll("_", " ");
}

/** Formats ticker changes with a visible sign and a row color for gains and losses. */
function tickerChange(value) {
  if (value === null || value === undefined) {
    return "—";
  }
  if (value > 0) {
    return node("span", "juno-ticker-rise", `+${value}%`);
  }
  if (value < 0) {
    return node("span", "juno-ticker-fall", `${value}%`);
  }
  return `${value}%`;
}

/** Computes the displayed spread at the decimal precision of the quoted prices. */
function tickerSpread(ask, bid) {
  if (!Number.isFinite(ask) || !Number.isFinite(bid)) {
    return null;
  }
  /** Accounts for quotes represented in scientific notation. */
  function decimalPlaces(price) {
    const [digits, exponent = "0"] = String(price).split("e");
    return Math.max(0, (digits.split(".")[1]?.length ?? 0) - Number(exponent));
  }
  const difference = ask - bid;
  const precision = Math.max(decimalPlaces(ask), decimalPlaces(bid));
  return precision <= 100 ? Number(difference.toFixed(precision)) : difference;
}

/** Loads a collection with one-based pagination and aborts superseded reads. */
function paged(parent, bar, endpoint, definitions, filters = () => ({}), rowAction, { emptyMessage } = {}) {
  const render = table(parent, definitions, rowAction);
  const footer = node("div", "juno-pager");
  const label = node("span", "juno-status");
  label.setAttribute("role", "status");
  const previous = button("Previous", "previous");
  const next = button("Next", "next");
  const refresh = toolbarButton("Refresh", "reload");
  bar.append(refresh);
  footer.append(previous, label, next);
  parent.append(footer);
  let page = 1;
  let controller;

  /** Fetches the current page with the active filters. */
  async function load() {
    controller?.abort();
    const request = new AbortController();
    controller = request;
    previous.disabled = next.disabled = true;
    try {
      const entries = Object.entries(filters()).filter(([, value]) => value);
      const query = new URLSearchParams([...entries, ["page", page], ["limit", pageSize]]);
      const result = await api(`/admin/v1/${endpoint}?${query}`, { signal: request.signal });
      if (controller !== request) {
        return;
      }
      render(result.items, emptyMessage);
      previous.disabled = page < 2;
      next.disabled = !(result.has_more ?? page * pageSize < result.total);
      label.textContent = result.total === undefined ? `Page ${page}` : `Page ${page} · ${result.total} results`;
    } catch (error) {
      if (!request.signal.aborted) {
        render([], "Could not load results");
        label.textContent = `Page ${page}`;
        showError(error);
        previous.disabled = page < 2;
      }
    }
  }

  previous.addEventListener("click", () => { page--; void load(); });
  next.addEventListener("click", () => { page++; void load(); });
  refresh.addEventListener("click", load);
  void load();
  return {
    load,
    /** Applies new filters starting at the first page. */
    reset: () => { page = 1; void load(); },
  };
}

/** Applies a filter after the user pauses typing or changes a selection. */
function debounce(element, run) {
  let timer;
  element.addEventListener("input", schedule);
  element.addEventListener("change", schedule);

  /** Coalesces typing and the corresponding native change event. */
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(run, 250);
  }
}

/** Opens an editor with close and status controls. */
function editor(parent, title, icon, modal = false) {
  const workspace = parent.closest(".dashboard-workspace");
  const opener = document.activeElement;
  const dialog = node("dialog", "juno-editor compact-editor");
  const header = node("header", "dashboard-window-header");
  const titleGroup = node("div", "title-with-icon panel-title");
  const heading = node("h2", "", title);
  const graphic = node("i", "section-icon icon-" + icon);
  graphic.setAttribute("aria-hidden", "true");
  heading.dataset.windowTitle = "";
  titleGroup.append(graphic, heading);
  const dismiss = button("", "close", "details-button");
  dismiss.setAttribute("aria-label", "Close " + title);
  dismiss.addEventListener("click", () => dialog.close());
  header.append(titleGroup, dismiss);
  dialog.setAttribute("aria-label", title);
  const body = node("div", "juno-editor-body");
  const form = node("form", "juno-form");
  form.id = `${workspace.dataset.dashboardWindow}-editor-form-${nextEditorFormId++}`;
  form.method = "post";
  const status = node("p", "juno-status");
  status.setAttribute("role", "status");
  const controls = node("div", "juno-actions");
  const secondaryActions = node("div", "juno-actions-secondary");
  const primaryActions = node("div", "juno-actions-primary");
  const close = button("Close", "close");
  close.addEventListener("click", () => dialog.close());
  primaryActions.append(close);
  controls.append(secondaryActions, primaryActions);
  body.append(form, status);
  dialog.append(header, body, controls);
  workspace.append(dialog);
  const movement = new AbortController();
  let moveTo;
  dialog.addEventListener("close", () => {
    movement.abort();
    dialog.remove();
    if (opener?.isConnected && !workspace.hidden) {
      opener.focus({ preventScroll: true });
    }
  }, { once: true });
  if (modal) {
    dialog.showModal();
  } else {
    dialog.dataset.windowEditor = "";
    heading.tabIndex = 0;
    heading.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight ArrowUp ArrowDown");
    heading.title = "Drag to move or use the arrow keys";
    dialog.show();
    ({ moveTo } = attachWindowMovement(workspace, dialog, movement.signal));
    heading.focus({ preventScroll: true });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        dialog.close();
      }
    });
  }
  /** Places an action in the footer and links external submit buttons to the form. */
  function addAction(action, { primary = false } = {}) {
    if (action.type === "submit") {
      action.setAttribute("form", form.id);
    }
    (primary ? primaryActions : secondaryActions).append(action);
  }

  /** Centers a populated work editor over its originating window. */
  function centerInWorkspace() {
    const panel = workspace.querySelector(":scope > .dashboard-window").getBoundingClientRect();
    const bounds = dialog.getBoundingClientRect();
    moveTo?.(panel.left + (panel.width - bounds.width) / 2, panel.top + (panel.height - bounds.height) / 2);
  }

  return { dialog, heading, form, status, close, addAction, centerInWorkspace };
}

/** Runs a form action while disabling duplicate submits. */
function onSubmit(form, status, submit, execute) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.form !== form || submit.disabled || submit.hidden) {
      return;
    }
    submit.disabled = true;
    status.textContent = "";
    try {
      await execute(Object.fromEntries(new FormData(form)));
    } catch (error) {
      showError(error);
    } finally {
      submit.disabled = false;
    }
  });
}

/** Translates stable API failure codes used in the operator workflows. */
function friendly(message) {
  const labels = {
    LAST_ACTIVE_SUPER_ADMIN: "At least one active super administrator is required.",
    ACTIVE_INVITE_ALREADY_EXISTS: "An active invitation already exists for this email.",
    INVITE_UNAVAILABLE: "This invitation is no longer available.",
    ADMIN_EMAIL_ALREADY_EXISTS: "This email already belongs to an administrator.",
    SAME_TRADER_ACCOUNT_REQUIRED: "Use a key belonging to the configured trader account.",
    TRADER_AUTHENTICATOR_REQUIRED: "Enter the current code from the trader account’s authenticator.",
    CONVERSION_QUOTE_UNAVAILABLE: "This quote expired, was already submitted, or belongs to the previous exchange configuration.",
    CRYPTO_DESTINATION_REQUIRED: "Enter the destination address and the network memo or tag when required.",
    FIAT_DESTINATION_REQUIRED: "Enter the beneficiary name and an IBAN or account number.",
    DISTINCT_WALLETS_REQUIRED: "Choose two different wallets.",
    DISTINCT_CURRENCIES_REQUIRED: "Choose two different currencies.",
  };
  return labels[message] ?? message;
}

/** Uses the API message for error feedback and translates local codes when needed. */
function showError(error) {
  window.DashboardToast.error(error.code ? error.message : friendly(error.message));
}

/** Builds selector choices from the active trader wallets. */
async function walletChoices() {
  return (await loadWallets()).map(walletChoice);
}

/** Reads the active wallets for the configured trader. */
async function loadWallets() {
  const { items } = await api("/admin/v1/wallets");
  return items;
}

/** Gives each wallet its display name and its type's icon. */
function walletChoice({ wallet_id, name, type }) {
  const main = wallet_id === "MAIN";
  return [wallet_id, main ? "MAIN" : name || wallet_id,
    main ? "icon-assets" : type === "DERIVATIVES" ? "icon-market" : "icon-package"];
}

/** Reads the latest balances for the selected trader wallet. */
async function walletBalances(walletId, signal) {
  const { items } = await api("/admin/v1/balances?" + new URLSearchParams({ wallet_id: walletId }), { signal });
  return items;
}

/** Sends the operation and checks its recorded state if the submission response is lost. */
async function requestOperation(path, data, id) {
  try {
    const result = await api(path, { method: "POST", body: { ...data, operation_id: id } });
    return { result };
  } catch (error) {
    if (error.code || (error.status && error.status < 500)) {
      throw error;
    }
    /** Keeps the original error when the local operation status cannot be read. */
    const result = await api("/admin/v1/operations/" + id).catch(() => ({ status: "unknown", operation_id: id }));
    return { result, transportError: error };
  }
}

/** Turns a recorded rejection or authenticator challenge into a form error. */
function requireOperationNotRejected(result) {
  if (result.status === "trader_authenticator_required" || result.status === "rejected") {
    const error = new Error(result.failure?.message ?? (result.status === "trader_authenticator_required"
      ? "TRADER_AUTHENTICATOR_REQUIRED" : "The exchange rejected the request. Review the inputs before trying again."));
    error.code = result.failure?.code;
    throw error;
  }
}

/** Presents the conversion result and allows a status check when needed. */
async function submitOperation(path, data, view, refresh) {
  const id = crypto.randomUUID();
  const statusPath = "/admin/v1/operations/" + id;
  const { result } = await requestOperation(path, data, id);
  requireOperationNotRejected(result);
  if (result.failure) {
    window.DashboardToast.error(result.failure.message);
  }

  /** Updates the recorded status without submitting the financial move again. */
  function showResult(current) {
    if (current.status === "submitted") {
      view.status.textContent = `Accepted by exchange · ${current.exchange_id}`;
      refresh();
    } else {
      view.status.textContent = `${current.status === "pending" ? "Awaiting confirmation" : "Exchange outcome unknown"}. Reference ${id}. Check the exchange before submitting again.`;
    }
  }
  showResult(result);
  if (result.status !== "submitted") {
    const check = button("Check status", "reload", "primary-button");
    check.addEventListener("click", async () => {
      check.disabled = true;
      try {
        const current = await api(statusPath + "/reconcile", { method: "POST" });
        showResult(current);
        if (current.status === "submitted") {
          check.remove();
          view.close.focus({ preventScroll: true });
        }
      } catch (error) {
        showError(error);
      } finally {
        check.disabled = false;
      }
    });
    view.addAction(check, { primary: true });
    return check;
  }
}

/** Keeps one operation ID per form until the submission is accepted or rejected. */
function directSubmission(path, unconfirmedMessage) {
  let unconfirmed;

  /** Checks an earlier submission before sending the operation again with the same ID. */
  return async (data) => {
    const id = unconfirmed?.id ?? crypto.randomUUID();
    let result;
    let transportError;
    if (unconfirmed) {
      try {
        result = await api(`/admin/v1/operations/${id}/reconcile`, { method: "POST" });
      } catch (error) {
        if (error.status !== 404 || error.message !== "OPERATION_NOT_FOUND") {
          throw error;
        }
      }
    }
    if (!result) {
      ({ result, transportError } = await requestOperation(path, data, id));
    }
    if (result.status === "submitted") {
      unconfirmed = undefined;
      return result;
    }
    if (result.status === "rejected" || result.status === "trader_authenticator_required") {
      unconfirmed = undefined;
      requireOperationNotRejected(result);
    }
    const error = result.failure?.message ? new Error(result.failure.message) :
      transportError ?? unconfirmed?.error ?? new Error(unconfirmedMessage);
    unconfirmed = { id, error };
    throw error;
  };
}

/** Checks whether an available balance can be used as an amount. */
function hasAvailableAmount(balance) {
  const amount = Number(balance);
  return Number.isFinite(amount) && amount > 0;
}

/** Places MAX next to Amount and invokes the form's maximum-amount action. */
function amountWithMax(amount, applyMaximum, title) {
  const maxAmount = button("MAX", "amounts");
  maxAmount.title = title;
  maxAmount.disabled = true;
  const amountControls = node("div", "juno-amount-with-max");
  amountControls.append(amount.wrapper, maxAmount);
  maxAmount.addEventListener("click", applyMaximum);
  return { amountControls, maxAmount };
}

/** Displays both withdrawal types and the trader-specific MFA prompt. */
async function withdrawal(parent, refresh) {
  const [routeData, wallets] = await Promise.all([api("/admin/v1/withdrawal-routes"), walletChoices()]);
  const view = editor(parent, "Create withdrawal", "prices");
  view.form.classList.add("juno-form-columns");
  const kind = field("kind", "Withdrawal type", { choices: [["crypto", "Crypto", "icon-assets"], ["fiat", "Fiat", "icon-prices"]] });
  const route = field("payment_route_id", "Payment route", { choices: [], className: "juno-wide-field" });
  const wallet = field("wallet_id", "Wallet", { choices: wallets });
  const amount = field("amount", "Amount", { type: "number" });
  let walletAccounts;
  let previousRouteId;
  let emptyRouteLabel;
  const { amountControls, maxAmount } = amountWithMax(amount, applyMaximum, "Use the available balance after the estimated fee");
  const available = node("div", "juno-withdrawal-balance");
  const balanceValue = node("span", "juno-withdrawal-balance-value");
  balanceValue.id = `${view.form.id}-available-balance`;
  balanceValue.setAttribute("role", "status");
  available.append(node("span", "juno-withdrawal-balance-label", "Available balance"), balanceValue);
  const feeSummary = node("div", "juno-withdrawal-balance");
  const feeLabel = node("span", "juno-withdrawal-balance-label", "Estimated fee");
  const feeValue = node("span", "juno-withdrawal-balance-value");
  feeValue.id = `${view.form.id}-estimated-fee`;
  feeValue.setAttribute("role", "status");
  feeSummary.append(feeLabel, feeValue);
  const debitSummary = node("div", "juno-withdrawal-balance");
  const debitValue = node("strong", "juno-withdrawal-balance-value", "—");
  debitValue.id = `${view.form.id}-total-debit`;
  debitValue.setAttribute("role", "status");
  debitSummary.append(node("span", "juno-withdrawal-balance-label", "Estimated total debit"), debitValue);
  const summaries = node("div", "juno-balance-summary");
  summaries.append(available, feeSummary, debitSummary);
  summaries.hidden = true;
  amount.input.setAttribute("aria-describedby", `${balanceValue.id} ${feeValue.id} ${debitValue.id}`);
  let balanceRequest;
  let feeRequest;
  let feeTimer;
  let calculatingMaximum = false;
  const submitWithdrawal = directSubmission("/admin/v1/withdrawals", "The exchange did not confirm the withdrawal.");
  const address = field("crypto_address", "Destination address", { maxLength: 512, className: "juno-wide-field" });
  const tag = field("crypto_address_tag_value", "Routing tag", { required: false, maxLength: 128, className: "juno-wide-field" });
  const tagLabels = new Map([
    ["destination_tag", "Destination tag"],
    ["memo_id", "Memo ID"],
    ["note", "Note"],
    ["tag", "Tag"],
  ]);
  tag.input.pattern = ".*\\S.*";
  const traderCode = field("trader_totp", "Trader account authenticator code",
    { maxLength: 6, required: routeData.payments_mfa, className: "juno-wide-field" });
  const showCode = button("Enter trader authenticator code", "lock");
  traderCode.wrapper.hidden = !routeData.payments_mfa;
  showCode.hidden = routeData.payments_mfa;
  /** Reveals the trader account's separate authenticator field. */
  function revealTraderCode() {
    showCode.hidden = true;
    traderCode.wrapper.hidden = false;
    traderCode.input.focus();
  }
  showCode.addEventListener("click", revealTraderCode);
  traderCode.input.inputMode = "numeric";
  traderCode.input.pattern = "[0-9]{6}";
  traderCode.wrapper.append(node("small", "", "Enter the code from the authenticator linked to the trader account on the exchange. This is separate from your Juno sign-in code."));
  const fiat = [
    field("fiat_beneficiary_name", "Beneficiary name"),
    field("fiat_bank_iban", "IBAN", { required: false }),
    field("fiat_beneficiary_account_number", "Account number", { required: false }),
    field("fiat_bank_bic", "Bank BIC / SWIFT", { required: false }),
    field("fiat_routing_number", "Routing number", { required: false }),
    field("fiat_bank_name", "Bank name", { required: false }),
    field("fiat_beneficiary_country", "Beneficiary country", { required: false }),
    field("fiat_beneficiary_address_line_1", "Beneficiary address", { required: false }),
  ];
  const submit = button("Submit withdrawal", "check", "primary-button", "submit");
  view.form.append(kind.wrapper, wallet.wrapper, route.wrapper, amountControls, summaries, address.wrapper, tag.wrapper,
    ...fiat.map(({ wrapper }) => wrapper), traderCode.wrapper);
  view.addAction(showCode);
  view.addAction(submit, { primary: true });

  /** Finds the route within its withdrawal type. */
  function findRoute(withdrawalKind, id) {
    return routeData.items.find((item) => item.kind === withdrawalKind && item.payment_route_id === id);
  }

  /** Returns the selected route currency's available balance in the current wallet. */
  function selectedRouteBalance() {
    const currency = findRoute(kind.input.value, route.input.value)?.currency_id;
    return walletAccounts?.get(currency);
  }

  /** Cancels estimates for previous form values and restores actions after an interrupted MAX. */
  function cancelFeeEstimate() {
    clearTimeout(feeTimer);
    feeRequest?.abort();
    if (calculatingMaximum) {
      maxAmount.disabled = submit.disabled = !hasAvailableAmount(selectedRouteBalance());
      calculatingMaximum = false;
    }
  }

  /** Refreshes the fee for the entered amount or previews the fee at the full balance. */
  function scheduleFeeEstimate() {
    cancelFeeEstimate();
    if (summaries.hidden) {
      return;
    }
    const hasAmount = hasAvailableAmount(amount.input.value);
    feeLabel.textContent = hasAmount ? "Estimated fee (added separately)" : "Estimated fee at full balance";
    feeValue.textContent = "Estimating…";
    debitValue.textContent = hasAmount ? "Estimating…" : "—";
    /** Waits until the operator pauses before requesting the fee. */
    feeTimer = setTimeout(() => estimateFee(false), 300);
  }

  /** Requests the maximum without allowing submission of the previous amount while it loads. */
  function applyMaximum() {
    cancelFeeEstimate();
    calculatingMaximum = maxAmount.disabled = submit.disabled = true;
    feeLabel.textContent = "Estimated fee (added separately)";
    feeValue.textContent = "Estimating…";
    debitValue.textContent = "Estimating…";
    return estimateFee(true);
  }

  /** Applies a quote only while its route, destination, and amount are still current. */
  async function estimateFee(maximum) {
    const request = new AbortController();
    feeRequest = request;
    const enteredAmount = Number(amount.input.value);
    const balance = Number(selectedRouteBalance());
    const showDebit = maximum || hasAvailableAmount(enteredAmount);
    const quoteAmount = maximum || !showDebit ? balance : enteredAmount;
    const body = { kind: kind.input.value, payment_route_id: route.input.value, amount: quoteAmount, maximum };
    if (!address.input.disabled && address.input.value.trim()) {
      body.crypto_address = address.input.value.trim();
    }
    if (!tag.input.disabled && tag.input.value.trim()) {
      body.crypto_address_tag_value = tag.input.value;
    }
    try {
      const estimate = await api("/admin/v1/withdrawal-fees", { method: "POST", body, signal: request.signal });
      if (request.signal.aborted || !view.dialog.open) {
        return;
      }
      feeValue.textContent = amountWithCurrency(estimate.fee_amount, estimate.fee_currency_id);
      if (showDebit) {
        const currency = findRoute(body.kind, body.payment_route_id)?.currency_id;
        debitValue.textContent = amountWithCurrency(estimate.total_debit, currency);
      }
      if (maximum) {
        if (!hasAvailableAmount(estimate.amount)) {
          window.DashboardToast.error("The available balance does not cover the withdrawal and its estimated fee.");
          return;
        }
        amount.input.value = String(estimate.amount);
        amount.input.focus({ preventScroll: true });
      }
    } catch (error) {
      if (!request.signal.aborted && view.dialog.open) {
        feeValue.textContent = "Unavailable";
        debitValue.textContent = showDebit ? "Unavailable" : "—";
        showError(error);
      }
    } finally {
      if (maximum && !request.signal.aborted && view.dialog.open) {
        calculatingMaximum = maxAmount.disabled = submit.disabled = false;
      }
    }
  }

  /** Updates destination fields and the amount controls for the selected route. */
  function updateDestination() {
    const selected = findRoute(kind.input.value, route.input.value);
    const isCrypto = kind.input.value === "crypto";
    address.wrapper.hidden = address.input.disabled = !isCrypto;
    const tagType = isCrypto ? selected?.crypto_address_tag_type : undefined;
    if (selected?.payment_route_id !== previousRouteId) {
      tag.input.value = "";
    }
    tag.wrapper.firstElementChild.textContent = tagLabels.get(tagType) ?? "Routing tag";
    tag.input.required = !!tagType;
    tag.wrapper.hidden = tag.input.disabled = !tagType;
    for (const entry of fiat) {
      entry.wrapper.hidden = entry.input.disabled = isCrypto;
    }
    const balance = selectedRouteBalance();
    summaries.hidden = maxAmount.disabled = submit.disabled = !hasAvailableAmount(balance);
    balanceValue.textContent = summaries.hidden ? "" : amountWithCurrency(balance, selected.currency_id);
    amount.input.value = "";
    if (selected) {
      previousRouteId = selected.payment_route_id;
    }
    scheduleFeeEstimate();
  }

  /** Lists routes of the current type whose currency has a positive available balance. */
  function filterRoutes() {
    /** Keeps routes for the current type whose currency can be withdrawn from this wallet. */
    const fundedRoutes = routeData.items.filter((item) =>
      item.kind === kind.input.value && hasAvailableAmount(walletAccounts?.get(item.currency_id)));
    /** Shows the currency, route name, and network in the dropdown. */
    const choices = fundedRoutes.map((item) =>
      [item.payment_route_id, [item.currency_id, item.name, item.crypto_network].filter(Boolean).join(" · "),
        item.kind === "crypto" ? "icon-globe" : "icon-prices"]);
    route.input.disabled = choices.length === 0;
    setOptions(route.input, choices.length ? choices : [["", emptyRouteLabel ?? "No routes with available balance", "icon-filter"]]);
    /** Checks whether the previous route is still eligible. */
    const previousRouteAvailable = fundedRoutes.some((item) => item.payment_route_id === previousRouteId);
    if (previousRouteAvailable) {
      route.input.value = previousRouteId;
    }
    updateDestination();
  }

  /** Refreshes route eligibility once per wallet change and ignores superseded reads. */
  async function loadWalletAccounts() {
    balanceRequest?.abort();
    walletAccounts = undefined;
    const walletId = wallet.input.value;
    emptyRouteLabel = walletId ? "Loading balances…" : "Select a wallet";
    filterRoutes();
    if (!walletId) {
      return;
    }
    const request = new AbortController();
    balanceRequest = request;
    try {
      const items = await walletBalances(walletId, request.signal);
      if (!request.signal.aborted && view.dialog.open) {
        /** Indexes the wallet's available balances by currency. */
        walletAccounts = new Map(items.map(({ currency_id, free_balance }) => [currency_id, free_balance]));
        emptyRouteLabel = undefined;
        filterRoutes();
      }
    } catch (error) {
      if (!request.signal.aborted && view.dialog.open) {
        emptyRouteLabel = "Balances unavailable";
        filterRoutes();
        showError(error);
      }
    }
  }

  kind.input.addEventListener("change", filterRoutes);
  route.input.addEventListener("change", updateDestination);
  wallet.input.addEventListener("change", loadWalletAccounts);
  amount.input.addEventListener("input", scheduleFeeEstimate);
  address.input.addEventListener("input", scheduleFeeEstimate);
  tag.input.addEventListener("input", scheduleFeeEstimate);
  /** Cancels pending reads when the withdrawal form closes. */
  view.dialog.addEventListener("close", () => {
    balanceRequest?.abort();
    cancelFeeEstimate();
  }, { once: true });
  enhance(kind, wallet, route);
  void loadWalletAccounts();

  /** Submits the withdrawal and clears the fields only after confirmed acceptance. */
  onSubmit(view.form, view.status, submit, async (values) => {
    cancelFeeEstimate();
    const { kind, payment_route_id, wallet_id, amount, crypto_address, crypto_address_tag_value, trader_totp, ...bank } = values;
    const data = { kind, payment_route_id, wallet_id, amount: Number(amount), fees_included: "off",
      ...(trader_totp ? { trader_totp } : {}) };
    if (kind === "crypto") {
      Object.assign(data, { crypto_address, ...(crypto_address_tag_value ? { crypto_address_tag_value } : {}) });
    } else {
      data.properties = Object.entries(bank).filter(([, value]) => value.trim()).map(([name, value]) => ({ name, value }));
    }
    view.status.textContent = "Submitting withdrawal…";
    view.form.inert = true;
    showCode.disabled = true;
    let needsTraderCode = false;
    try {
      const result = await submitWithdrawal(data);
      balanceRequest?.abort();
      view.form.replaceChildren();
      submit.remove();
      showCode.remove();
      view.status.textContent = `Accepted by exchange · ${result.exchange_id}`;
      refresh();
      if (view.dialog.open) {
        view.close.focus({ preventScroll: true });
      }
    } catch (error) {
      view.status.textContent = "";
      scheduleFeeEstimate();
      needsTraderCode = (error.code ?? error.message) === "TRADER_AUTHENTICATOR_REQUIRED";
      throw error;
    } finally {
      view.form.inert = false;
      showCode.disabled = false;
      if (needsTraderCode && view.dialog.open) {
        traderCode.input.value = "";
        traderCode.input.required = true;
        revealTraderCode();
      }
    }
  });
}

/** Opens the wallet-to-wallet transfer form. */
async function transfer(parent, selected, refresh) {
  const choices = await walletChoices();
  if (choices.length < 2) {
    throw new Error("The exchange returned fewer than two wallets.");
  }
  const view = editor(parent, "Transfer between wallets", "conversions");
  view.form.classList.add("juno-form-columns");
  const from = field("from_wallet_id", "From wallet", { choices });
  from.input.value = choices.some(([id]) => id === selected) ? selected : choices[0][0];
  const to = field("to_wallet_id", "To wallet", { choices });
  to.input.value = choices.find(([id]) => id !== from.input.value)[0];
  const prompt = ["", "Select currency", "icon-filter"];
  const currency = field("currency_id", "Currency", { choices: [prompt], className: "juno-wide-field" });
  const amount = field("amount", "Amount", { type: "number" });
  let fromAccounts;
  /** Fills Amount with the source wallet's available balance at its original precision. */
  function applyMaximum() {
    amount.input.value = String(fromAccounts.get(currency.input.value)).trim();
    amount.input.focus({ preventScroll: true });
  }
  const { amountControls, maxAmount } = amountWithMax(amount, applyMaximum, "Use the available balance in the source wallet");
  amountControls.classList.add("juno-wide-field");
  const submit = button("Submit transfer", "check", "primary-button", "submit");
  const submitTransfer = directSubmission("/admin/v1/transfers", "The exchange did not confirm the transfer.");
  const fromBalance = walletBalanceField(from, "from");
  const toBalance = walletBalanceField(to, "to");
  amount.input.setAttribute("aria-describedby", fromBalance.value.id);
  view.form.append(fromBalance.group, toBalance.group, currency.wrapper, amountControls);
  view.addAction(submit, { primary: true });
  enhance(from, to, currency);
  let balanceRequest;
  let toAccounts;

  /** Groups a wallet selector with its live available-balance readout. */
  function walletBalanceField(wallet, side) {
    const group = node("div", "juno-balance-summary");
    const summary = node("div", "juno-withdrawal-balance");
    const value = node("span", "juno-withdrawal-balance-value");
    value.id = `${view.form.id}-${side}-balance`;
    value.setAttribute("role", "status");
    wallet.input.setAttribute("aria-describedby", value.id);
    summary.append(node("span", "juno-withdrawal-balance-label", "Available balance"), value);
    group.append(wallet.wrapper, summary);
    return { group, value };
  }

  /** Keeps missing currency accounts distinct from zero balances and failed reads. */
  function balanceText(accounts, id) {
    if (!accounts) {
      return "Unavailable";
    }
    if (!id) {
      return accounts.size ? "Choose a currency" : "No currency accounts";
    }
    if (!accounts.has(id)) {
      return "No account";
    }
    const balance = accounts.get(id);
    return balance == null ? "Unavailable" : amountWithCurrency(balance, id);
  }

  /** Updates both balance readouts after a currency is selected. */
  function showSelectedBalances() {
    const id = currency.input.value;
    fromBalance.value.textContent = balanceText(fromAccounts, id);
    toBalance.value.textContent = balanceText(toAccounts, id);
    maxAmount.disabled = !id;
  }

  /** Indexes a successful balance read and reports a failure without blocking the other wallet. */
  function readAccounts(result) {
    if (result.status === "rejected") {
      showError(result.reason);
      return undefined;
    }
    /** Keeps one available amount per currency. */
    return new Map(result.value.map(({ currency_id, free_balance }) => [currency_id, free_balance]));
  }

  /** Reads the selected wallets together and discards results for an older pair. */
  async function loadBalances() {
    balanceRequest?.abort();
    const request = new AbortController();
    balanceRequest = request;
    currency.input.disabled = maxAmount.disabled = submit.disabled = true;
    fromBalance.value.textContent = toBalance.value.textContent = "Loading…";
    const fromId = from.input.value;
    const toId = to.input.value;
    const source = walletBalances(fromId, request.signal);
    const destination = fromId === toId ? source : walletBalances(toId, request.signal);
    const [sourceResult, destinationResult] = await Promise.allSettled([source, destination]);
    if (request.signal.aborted || !view.dialog.open) {
      return;
    }
    fromAccounts = readAccounts(sourceResult);
    toAccounts = source === destination ? fromAccounts : readAccounts(destinationResult);
    /** Includes only currencies with a positive available balance in the source wallet. */
    const availableAccounts = Array.from(fromAccounts ?? []).filter(([, balance]) => hasAvailableAmount(balance));
    /** Shows both wallet balances while keeping the currency code as the form value. */
    const options = availableAccounts.map(([id]) =>
      [id, `${id} · From: ${balanceText(fromAccounts, id)} · To: ${balanceText(toAccounts, id)}`, "icon-amounts", id]);
    const previousCurrency = currency.input.value;
    const placeholder = options.length || !fromAccounts ? prompt : ["", "No currencies with available balance", "icon-filter"];
    setOptions(currency.input, [placeholder, ...options]);
    if (currency.input.value !== previousCurrency) {
      amount.input.value = "";
    }
    currency.input.disabled = submit.disabled = options.length === 0;
    showSelectedBalances();
    if (fromAccounts && options.length === 0) {
      fromBalance.value.textContent = "No available balance";
    }
  }

  /** Requires an explicit amount for the newly selected currency. */
  currency.input.addEventListener("change", () => {
    amount.input.value = "";
    showSelectedBalances();
  });
  from.input.addEventListener("change", loadBalances);
  to.input.addEventListener("change", loadBalances);
  /** Cancels any pending balance updates when the transfer form closes. */
  view.dialog.addEventListener("close", () => balanceRequest?.abort(), { once: true });
  void loadBalances();

  /** Sends the transfer from the original form and closes it only after acceptance. */
  onSubmit(view.form, view.status, submit, async (values) => {
    view.status.textContent = "Submitting transfer…";
    view.form.inert = true;
    try {
      const { exchange_id } = await submitTransfer({ ...values, amount: Number(values.amount) });
      view.dialog.close();
      window.DashboardToast.success(`Transfer accepted by exchange · ${exchange_id}`);
      refresh();
    } finally {
      view.status.textContent = "";
      view.form.inert = false;
    }
  });
}

/** Requests a quote, shows its terms, and submits only after explicit confirmation. */
async function conversion(parent, refresh) {
  const choices = await walletChoices();
  const view = editor(parent, "Create conversion", "conversions");
  view.dialog.classList.add("juno-conversion-editor");
  const wallet = field("wallet_id", "Wallet");
  const source = field("source_currency_id", "Sell currency");
  const target = field("target_currency_id", "Buy currency");
  const sellAmount = field("source_currency_amount", "Sell amount", { type: "number" });
  const buyAmount = field("target_currency_amount", "Buy amount", { type: "number" });
  const sell = conversionSide("Sell", source, sellAmount);
  const buy = conversionSide("Buy", target, buyAmount);
  sell.mode.checked = true;
  const balanceMessage = node("p", "juno-status juno-conversion-balances");
  balanceMessage.setAttribute("role", "status");
  const retryBalances = toolbarButton("Reload wallet balances", "reload");
  retryBalances.hidden = true;
  const request = button("Get quote", "details", "primary-button", "submit");
  view.form.append(wallet.wrapper, balanceMessage, sell.group, buy.group);
  view.addAction(retryBalances);
  view.addAction(request, { primary: true });
  wallet.input.placeholder = "Search wallets";
  source.input.placeholder = target.input.placeholder = "Search currency";
  const wallets = attachAutocomplete(wallet.input, loadBalances);
  const sellCurrency = attachAutocomplete(source.input);
  const buyCurrency = attachAutocomplete(target.input);
  wallets.setChoices(choices, choices.find(([id]) => id === "MAIN")?.[0] ?? choices[0]?.[0]);
  let loadingBalances;
  sell.mode.addEventListener("change", syncAmountMode);
  buy.mode.addEventListener("change", syncAmountMode);
  retryBalances.addEventListener("click", () => loadBalances(wallets.value));
  view.dialog.addEventListener("close", () => loadingBalances?.abort(), { once: true });
  syncAmountMode();
  void loadBalances(wallets.value);

  /** Enables the exact amount for the selected side and clears the opposite input. */
  function syncAmountMode() {
    for (const [mode, amount] of [[sell.mode, sellAmount.input], [buy.mode, buyAmount.input]]) {
      amount.disabled = !mode.checked;
      amount.required = mode.checked;
      if (!mode.checked) {
        amount.value = "";
      }
    }
  }

  /** Loads both currency suggestion lists from the current wallet and ignores superseded reads. */
  async function loadBalances(walletId) {
    loadingBalances?.abort();
    const pending = new AbortController();
    loadingBalances = pending;
    sellCurrency.setChoices([]);
    buyCurrency.setChoices([]);
    sellAmount.input.value = buyAmount.input.value = "";
    source.input.disabled = target.input.disabled = request.disabled = true;
    retryBalances.hidden = true;
    if (!walletId) {
      balanceMessage.textContent = "No wallets available";
      return;
    }
    balanceMessage.textContent = "Loading wallet balances…";
    try {
      const items = await walletBalances(walletId, pending.signal);
      if (pending.signal.aborted) {
        return;
      }
      const options = items.map(({ currency_id, free_balance }) =>
        [currency_id, `${currency_id} - ${free_balance ?? "—"}`, "icon-amounts"]);
      sellCurrency.setChoices(options);
      buyCurrency.setChoices(options);
      source.input.disabled = target.input.disabled = request.disabled = options.length === 0;
      balanceMessage.textContent = options.length ? "" : "No currency accounts in this wallet";
    } catch (error) {
      if (!pending.signal.aborted) {
        balanceMessage.textContent = "Wallet balances unavailable";
        retryBalances.hidden = false;
        showError(error);
      }
    }
  }

  onSubmit(view.form, view.status, request, async () => {
    const wallet_id = wallets.value;
    if (!sellCurrency.value || !buyCurrency.value || sellCurrency.value === buyCurrency.value) {
      throw new Error("DISTINCT_CURRENCIES_REQUIRED");
    }
    const amount = (sell.mode.checked ? sellAmount : buyAmount).input;
    if (!(amount.valueAsNumber > 0)) {
      throw new Error("Enter an amount greater than zero.");
    }
    let quote;
    view.form.inert = true;
    try {
      quote = await api("/admin/v1/conversion-quotes", { method: "POST", body: {
        source_currency_id: sellCurrency.value, target_currency_id: buyCurrency.value, [amount.name]: amount.valueAsNumber,
      } });
    } finally {
      view.form.inert = false;
    }
    if (!view.dialog.open) {
      return;
    }
    const expires = new Date(quote.expires_at_iso).getTime();
    const accept = button("Confirm conversion", "check", "primary-button");
    const back = button("New quote", "reload");
    const { review, expiry, timerLabel } = conversionQuoteReview(quote, wallet.input.value);
    view.form.hidden = true;
    request.hidden = true;
    view.heading.textContent = "Review conversion";
    view.dialog.setAttribute("aria-label", view.heading.textContent);
    view.dialog.classList.add("juno-conversion-reviewing");
    view.status.before(review);
    view.addAction(back);
    view.addAction(accept, { primary: true });
    let sending = false;
    let statusCheck;

    /** Shows the remaining quote lifetime and prevents late confirmation. */
    function tick() {
      const seconds = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
      const remaining = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      const message = sending ? "Submitting…" : seconds ? `Expires in ${remaining}` : "Quote expired";
      if (timerLabel.textContent !== message) {
        timerLabel.textContent = message;
      }
      expiry.dataset.state = sending ? "submitting" : !seconds ? "expired" : seconds <= 10 ? "expiring" : "active";
      accept.disabled = !seconds || sending;
    }
    const timer = setInterval(tick, 250);
    tick();
    (accept.disabled ? back : accept).focus({ preventScroll: true });
    view.dialog.addEventListener("close", () => clearInterval(timer), { once: true });
    /** Returns to the original inputs and discards the displayed quote. */
    back.addEventListener("click", () => {
      clearInterval(timer);
      for (const element of [review, accept, back]) {
        element.remove();
      }
      statusCheck?.remove();
      view.dialog.classList.remove("juno-conversion-reviewing");
      view.heading.textContent = "Create conversion";
      view.dialog.setAttribute("aria-label", view.heading.textContent);
      view.form.hidden = false;
      request.hidden = false;
      view.status.textContent = "";
      request.focus();
    });
    /** Submits the displayed quote once and leaves the outcome visible. */
    accept.addEventListener("click", async () => {
      if (sending || Date.now() >= expires) {
        return;
      }
      sending = true;
      back.disabled = true;
      tick();
      try {
        statusCheck = await submitOperation("/admin/v1/conversions",
          { conversion_quote_id: quote.conversion_quote_id, wallet_id }, view, refresh);
      } catch (error) {
        showError(error);
      } finally {
        back.disabled = false;
        clearInterval(timer);
        expiry.hidden = true;
        accept.remove();
        if (view.dialog.open) {
          (statusCheck ?? back).focus({ preventScroll: true });
        }
      }
    });
  });
}

/** Presents the exchanged amounts first and groups the quote's supporting terms below. */
function conversionQuoteReview(quote, walletLabel) {
  const review = node("div", "juno-quote-review");
  const amounts = node("dl", "juno-quote-amounts");
  const direction = node("i", "section-icon icon-next juno-quote-direction");
  direction.setAttribute("aria-hidden", "true");
  const sell = detailValue("You sell", amountWithCurrency(quote.source_currency_amount, quote.source_currency_id));
  const buy = detailValue("You buy", amountWithCurrency(quote.target_currency_amount, quote.target_currency_id));
  buy.classList.add("juno-quote-receive");
  amounts.append(sell, buy);
  const terms = node("dl", "juno-quote-terms");
  terms.append(
    detailValue("Quoted rate", display(quote.price, "price")),
    detailValue("Fee", amountWithCurrency(quote.fee_currency_amount, quote.fee_currency_id)),
    detailValue("Wallet", walletLabel),
  );
  const expiry = node("p", "juno-quote-expiry");
  const clock = node("i", "section-icon icon-clock");
  clock.setAttribute("aria-hidden", "true");
  const timerLabel = node("span");
  timerLabel.setAttribute("role", "timer");
  expiry.append(clock, timerLabel);
  const exchange = node("div", "juno-quote-exchange");
  exchange.append(amounts, direction);
  review.append(exchange, terms, expiry);
  return { review, expiry, timerLabel };
}

/** Groups one currency and amount under a mutually exclusive exact-amount selector. */
function conversionSide(label, currency, amount) {
  const group = node("fieldset", "juno-conversion-side");
  const legend = node("legend");
  const selector = node("label");
  const mode = node("input");
  mode.type = "radio";
  mode.name = "conversion_amount_side";
  mode.value = label.toLowerCase();
  selector.append(mode, node("span", "", `Specify ${label.toLowerCase()} amount`));
  legend.append(selector);
  group.append(legend, currency.wrapper, amount.wrapper);
  return { group, mode };
}

/** Opens an editor from its toolbar button. */
function createAction(bar, label, run, { icon = "add", style = "primary-button" } = {}) {
  const trigger = toolbarButton(label, icon, style);
  /** Shows errors from opening the editor and ignores concurrent clicks. */
  trigger.addEventListener("click", async () => {
    trigger.disabled = true;
    try {
      await run();
    } catch (error) {
      showError(error);
    } finally {
      trigger.disabled = false;
    }
  });
  bar.prepend(trigger);
}

/** Adds the dashboard's fixed-choice icon dropdown to a form field. */
function enhance(...fields) {
  for (const field of fields) {
    window.DashboardIconSelect.enhance(field.input);
  }
}

/** Mounts payment history, exchange-side filters and the role-gated withdrawal action. */
async function payments(parent, trade) {
  const wallets = await walletChoices().catch((error) => {
    showError(error);
    return [];
  });
  if (!wallets.some(([id]) => id === "MAIN")) {
    wallets.unshift(["MAIN", "MAIN", "icon-assets"]);
  }
  const walletNames = new Map(wallets);
  /** Resolves a wallet name and keeps an unknown historical wallet identifiable. */
  function walletName(id) {
    return walletNames.get(id) ?? id ?? "MAIN";
  }
  const definitions = [
    ["created_at_iso", "Time (UTC)"], ["type", "Type", "", paymentTypeBadge], ["currency_id", "Currency"],
    ["amount", "Amount", "number"], ["fee_amount", "Fee", "number"], ["wallet_id", "Wallet", "label", walletName],
    ["status", "Status", "", paymentStatusBadge],
  ];
  const bar = toolbar(parent);
  const form = node("form", "juno-toolbar juno-payment-filters");
  const search = field("search", "Search payments", { type: "search", required: false, maxLength: 100, className: "juno-search" });
  const type = field("type", "Type", {
    choices: [["", "All types", "icon-filter"], ["deposit", "Deposit", "icon-assets"], ["withdrawal", "Withdrawal", "icon-prices"]],
    required: false, className: "juno-payment-type-filter",
  });
  const currency = field("currency_id", "Currency", { required: false, maxLength: 32, className: "juno-payment-currency-filter" });
  currency.input.placeholder = "e.g. BTC";
  const wallet = field("wallet_id", "Wallet", {
    choices: [["", "All wallets", "icon-filter"], ...wallets], required: false, className: "juno-payment-wallet-filter",
  });
  const from = field("from", "From (local time)", { required: false, maxLength: 19, className: "juno-payment-date-filter" });
  const to = field("to", "To (local time)", { required: false, maxLength: 19, className: "juno-payment-date-filter" });
  const reset = button("Reset", "remove");
  form.append(search.wrapper, type.wrapper, currency.wrapper, wallet.wrapper, from.wrapper, to.wrapper, reset);
  bar.append(form);
  enhance(type, wallet);
  const range = window.DashboardDateRange.attach(form);
  const rangeError = node("p", "juno-status juno-conversion-range-notice juno-conversion-range-error");
  rangeError.id = "payments-date-range-error";
  rangeError.setAttribute("role", "status");
  rangeError.hidden = true;
  from.input.setAttribute("aria-describedby", rangeError.id);
  to.input.setAttribute("aria-describedby", rangeError.id);
  bar.append(rangeError);
  range.setRelativeDays(-7, 1);
  const initialQuery = new URLSearchParams();
  range.writeQuery(initialQuery);
  let filters = Object.fromEntries(initialQuery);
  const page = paged(parent, bar, "payments", definitions, () => filters, (item) =>
    detailsAction("View payment details", () => paymentDetails(parent, item, walletName(item.wallet_id))));
  if (trade) {
    createAction(bar, "Create withdrawal", () => withdrawal(parent, page.load));
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    update(true);
  });
  /** Clears other filters and restores the default date range. */
  reset.addEventListener("click", () => {
    form.reset();
    range.setRelativeDays(-7, 1);
    update();
  });
  debounce(form, update);

  /** Applies changed filters from the first page, preserving valid dates during edits. */
  function update(focusInvalid = false) {
    const query = new URLSearchParams(filters);
    for (const [key, value] of Object.entries({
      search: search.input.value.trim(), type: type.input.value,
      currency_id: currency.input.value.trim().toUpperCase(), wallet_id: wallet.input.value,
    })) {
      if (value) {
        query.set(key, value);
      } else {
        query.delete(key);
      }
    }
    writeDateFilters(range, query, rangeError, focusInvalid);
    const next = Object.fromEntries(query);
    if (JSON.stringify(filters) !== JSON.stringify(next)) {
      filters = next;
      page.reset();
    }
  }
}

/** Opens the wallet creation editor for the configured trader. */
function createWalletEditor(parent, onCreated) {
  const view = editor(parent, "Create wallet", "assets");
  view.dialog.classList.add("juno-create-wallet-editor");
  const name = field("name", "Wallet name", { maxLength: 20 });
  name.input.minLength = 2;
  const type = field("type", "Wallet type", { choices: [
    ["PERSONAL", "Personal", "icon-package"],
    ["DERIVATIVES", "Derivatives", "icon-market"],
  ] });
  const submit = button("Create wallet", "add", "primary-button", "submit");
  const createWallet = directSubmission("/admin/v1/wallets", "The exchange did not confirm wallet creation.");
  view.form.append(name.wrapper, type.wrapper);
  view.addAction(submit, { primary: true });
  enhance(type);
  view.centerInWorkspace();
  name.input.focus({ preventScroll: true });

  /** Adds the new wallet to Balances after the exchange accepts it. */
  onSubmit(view.form, view.status, submit, async (values) => {
    const name = values.name.trim();
    view.status.textContent = "Creating wallet…";
    view.form.inert = true;
    try {
      const { exchange_id } = await createWallet({ name, type: values.type });
      view.dialog.close();
      onCreated({ wallet_id: exchange_id, name, type: values.type });
      window.DashboardToast.success(`Created wallet “${name}”.`);
    } finally {
      view.status.textContent = "";
      view.form.inert = false;
    }
  });
}

/** Opens a prefilled name editor for the selected personal wallet. */
function renameWalletEditor(parent, wallet, onRenamed) {
  const view = editor(parent, "Rename wallet", "edit");
  view.dialog.classList.add("juno-wallet-editor");
  const name = field("name", "Wallet name", { value: wallet.name, maxLength: 20 });
  name.input.minLength = 2;
  const submit = button("Save name", "save", "primary-button", "submit");
  const rename = directSubmission(`/admin/v1/wallets/${encodeURIComponent(wallet.wallet_id)}/rename`,
    "The exchange did not confirm the wallet rename.");
  view.form.append(name.wrapper);
  view.addAction(submit, { primary: true });
  view.centerInWorkspace();
  name.input.focus({ preventScroll: true });

  /** Applies a changed name after the exchange accepts it. */
  onSubmit(view.form, view.status, submit, async (values) => {
    const name = values.name.trim();
    if (name === wallet.name) {
      view.dialog.close();
      return;
    }
    view.form.inert = true;
    try {
      await rename({ name });
      view.dialog.close();
      onRenamed({ ...wallet, name });
      window.DashboardToast.success(`Renamed wallet to “${name}”.`);
    } finally {
      view.form.inert = false;
    }
  });
}

/** Requires confirmation before removing the selected wallet from active use. */
function deactivateWalletDialog(parent, wallet, onDeactivated) {
  const view = editor(parent, "Deactivate wallet", "lock", true);
  const submit = button("Deactivate wallet", "lock", "ghost-button registry-danger-button", "submit");
  const deactivate = directSubmission(`/admin/v1/wallets/${encodeURIComponent(wallet.wallet_id)}/deactivate`,
    "The exchange did not confirm wallet deactivation.");
  view.form.append(node("p", "", `Deactivate “${wallet.name || wallet.wallet_id}”? Transfer any remaining funds before deactivating.`));
  view.addAction(submit, { primary: true });

  /** Removes the wallet from Balances after the exchange confirms it. */
  onSubmit(view.form, view.status, submit, async () => {
    await deactivate({});
    view.dialog.close();
    onDeactivated(wallet.wallet_id);
    window.DashboardToast.success("Wallet deactivated.");
  });
}

/** Mounts wallet balances and filters the selected wallet's full result locally. */
async function balances(parent, trade) {
  const bar = toolbar(parent);
  /** Indexes the wallets so menu items can use their current names and types. */
  const wallets = new Map((await loadWallets()).map((item) => [item.wallet_id, item]));
  const wallet = field("wallet_id", "Wallet", { choices: Array.from(wallets.values(), walletChoice) });
  wallet.input.value = "MAIN";
  const walletActions = toolbarButton("Wallet actions", "gear");
  walletActions.hidden = true;
  const currency = field("currency_id", "Currency", { type: "search", required: false, maxLength: 32 });
  currency.input.placeholder = "e.g. BTC";
  const zeroFilter = node("label", "juno-balance-zero-filter");
  const showZero = node("input");
  showZero.type = "checkbox";
  showZero.checked = true;
  showZero.setAttribute("role", "switch");
  zeroFilter.append(showZero, node("span", "", "Show zero balances"));
  const refresh = toolbarButton("Refresh", "reload");
  bar.append(wallet.wrapper, walletActions, currency.wrapper, zeroFilter, refresh);
  enhance(wallet);
  const render = table(parent, columns.balances);
  let current;
  let items;

  /** Hides only rows with explicitly zero amounts in all three balance columns. */
  function isZeroBalance({ free_balance, exposed_balance, total_balance }) {
    /** Accepts numeric zero and its decimal string forms from the exchange. */
    return [free_balance, exposed_balance, total_balance].every((amount) =>
      amount === 0 || (typeof amount === "string" && amount.trim() !== "" && Number(amount) === 0));
  }

  /** Applies a case-insensitive currency search and the zero-balance switch together. */
  function renderFiltered() {
    if (!items) {
      return;
    }
    const query = currency.input.value.trim().toUpperCase();
    /** Keeps balances that match the search and the selected visibility. */
    const filtered = items.filter((item) =>
      (!query || item.currency_id?.toUpperCase().includes(query)) && (showZero.checked || !isZeroBalance(item)));
    render(filtered, "No matching balances");
  }

  /** Refreshes only the last selected wallet. */
  async function load() {
    walletActions.hidden = !trade || !wallet.input.value || wallet.input.value === "MAIN";
    current?.abort();
    const request = new AbortController();
    current = request;
    items = undefined;
    try {
      const result = await walletBalances(wallet.input.value, request.signal);
      if (current === request) {
        items = result;
        renderFiltered();
      }
    } catch (error) {
      if (!request.signal.aborted) {
        render([], "Could not load balances");
        showError(error);
      }
    }
  }

  /** Rebuilds the selector from the active wallets and refreshes the current balances. */
  function refreshWallets(selectedId) {
    setOptions(wallet.input, Array.from(wallets.values(), walletChoice));
    wallet.input.value = selectedId;
    void load();
  }

  /** Selects a wallet after the exchange confirms creation. */
  function showCreatedWallet(created) {
    wallets.set(created.wallet_id, created);
    refreshWallets(created.wallet_id);
  }

  /** Updates the name while preserving the operator's current selection. */
  function showRenamedWallet(renamed) {
    wallets.set(renamed.wallet_id, renamed);
    refreshWallets(wallet.input.value);
  }

  /** Selects MAIN if the wallet that was removed is still selected. */
  function removeWallet(id) {
    const wasSelected = wallet.input.value === id;
    wallets.delete(id);
    refreshWallets(wasSelected ? "MAIN" : wallet.input.value);
    if (wasSelected) {
      wallet.input.nextElementSibling?.querySelector("[role=combobox]")?.focus({ preventScroll: true });
    }
  }

  /** Offers the actions Vakotrade supports for the currently selected wallet. */
  function availableWalletActions() {
    const selected = wallets.get(wallet.input.value);
    if (!selected || selected.wallet_id === "MAIN") {
      return [];
    }
    const actions = [];
    if (!selected.type || selected.type === "PERSONAL") {
      /** Opens an editor for the selected personal wallet. */
      const rename = () => renameWalletEditor(parent, selected, showRenamedWallet);
      actions.push({ label: "Rename wallet", icon: "icon-edit", run: rename });
    }
    /** Opens the confirmation for the selected wallet. */
    const deactivate = () => deactivateWalletDialog(parent, selected, removeWallet);
    actions.push({ label: "Deactivate wallet", icon: "icon-lock", danger: true, run: deactivate });
    return actions;
  }
  debounce(currency.input, renderFiltered);
  debounce(showZero, renderFiltered);
  wallet.input.addEventListener("change", load);
  refresh.addEventListener("click", load);
  if (trade) {
    window.TableActions.attach(walletActions, "Wallet actions", availableWalletActions);
    /** Opens the existing transfer form for the active wallet. */
    createAction(bar, "Transfer between wallets", () => transfer(parent, wallet.input.value, load),
      { icon: "conversions", style: "ghost-button" });
    /** Opens the creation form from the primary plus action. */
    createAction(bar, "Create wallet", () => createWalletEditor(parent, showCreatedWallet));
  }
  await load();
}

/** Mounts search, date filters, history, and the role-gated creation action. */
function conversions(parent, trade) {
  const bar = toolbar(parent);
  const form = node("form", "juno-toolbar juno-conversion-filters");
  const search = field("search", "Search", { type: "search", required: false, maxLength: 100, className: "juno-search" });
  search.input.placeholder = "Currency, instrument or reference";
  const from = field("from", "From (local time)", { required: false, maxLength: 19, className: "juno-conversion-date" });
  const to = field("to", "To (local time)", { required: false, maxLength: 19, className: "juno-conversion-date" });
  const reset = button("Reset", "remove");
  form.append(search.wrapper, from.wrapper, to.wrapper, reset);
  bar.append(form);
  const rangeError = node("p", "juno-status juno-conversion-range-notice juno-conversion-range-error");
  rangeError.id = "conversions-date-range-error";
  rangeError.setAttribute("role", "status");
  rangeError.hidden = true;
  from.input.setAttribute("aria-describedby", rangeError.id);
  to.input.setAttribute("aria-describedby", rangeError.id);
  bar.append(rangeError);
  const range = window.DashboardDateRange.attach(form);
  range.setRelativeDays(-7, 1);
  const initialQuery = new URLSearchParams({ search: "" });
  range.writeQuery(initialQuery);
  let filters = Object.fromEntries(initialQuery);
  const page = paged(parent, bar, "conversions", columns.conversions, () => filters, (item) =>
    detailsAction("View conversion details", () => conversionDetails(parent, item)),
  { emptyMessage: "No conversions in this date range" });
  if (trade) {
    createAction(bar, "Create conversion", () => conversion(parent, page.load));
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    update(true);
  });
  /** Clears search and restores the default date range. */
  reset.addEventListener("click", () => {
    search.input.value = "";
    range.setRelativeDays(-7, 1);
    update(true);
  });
  debounce(form, update);

  /** Applies search independently while retaining the last valid date range during edits. */
  function update(focusInvalid = false) {
    const query = new URLSearchParams(filters);
    query.set("search", search.input.value.trim());
    writeDateFilters(range, query, rangeError, focusInvalid);
    const next = Object.fromEntries(query);
    if (JSON.stringify(next) !== JSON.stringify(filters)) {
      filters = next;
      page.reset();
    }
  }
}

/** Updates valid date bounds and explains when the current request keeps the previous range. */
function writeDateFilters(range, query, notice, focusInvalid) {
  try {
    range.writeQuery(query, focusInvalid);
    notice.textContent = "";
    notice.hidden = true;
  } catch (error) {
    notice.hidden = false;
    notice.textContent = `${error.message} Using the last valid date range.`;
    if (focusInvalid) {
      showError(error);
    }
  }
}

/** Provides the details action at the right edge of a history row. */
function detailsAction(label, open) {
  const cell = node("td", "table-actions-column");
  const details = button("", "details", "details-button");
  details.setAttribute("aria-label", label);
  details.title = label;
  details.addEventListener("click", open);
  cell.append(details);
  return cell;
}

/** Renders exchange labels as uppercase text with a styling key. */
function historyBadge(value, category, className) {
  const code = String(value ?? "unknown").toLowerCase();
  const badge = node("span", className, code.replaceAll("_", " ").toUpperCase());
  badge.dataset[category] = code;
  return badge;
}

/** Colors the two kinds of payment independently of their status. */
function paymentTypeBadge(value) {
  return historyBadge(value, "type", "juno-history-badge juno-payment-type");
}

/** Uses the shared history colors for payment statuses. */
function paymentStatusBadge(value) {
  return historyBadge(value, "status", "juno-history-badge juno-payment-status");
}

/** Uses color and text together to communicate the exchange's conversion status. */
function conversionStatus(value) {
  return historyBadge(value, "status", "juno-history-badge juno-conversion-status");
}

/** Formats the exchange's order parameters as uppercase labels. */
function orderLabel(value, key) {
  return display(value, key).replaceAll("_", " ").toUpperCase();
}

/** Identifies the order state through both its text and color. */
function orderStatusBadge(value) {
  return historyBadge(value, "status", "juno-history-badge juno-order-status");
}

/** Identifies the kind of ledger operation in the table and details dialog. */
function transactionClassBadge(value) {
  return historyBadge(value, "transactionClass", "juno-history-badge");
}

/** Distinguishes credits from debits in the table and details dialog. */
function transactionDirectionBadge(value) {
  return historyBadge(value, "direction", "juno-history-badge");
}

/** Groups the payment amount, handling terms, optional network data and references. */
function paymentDetails(parent, item, walletName) {
  const view = editor(parent, "Payment details", "prices", true);
  view.dialog.classList.add("juno-conversion-details");
  const summary = node("div", "juno-conversion-summary");
  const badges = node("div", "juno-payment-badges");
  badges.append(paymentTypeBadge(item.type), paymentStatusBadge(item.status));
  summary.append(badges, node("span", "", `${display(item.created_at_iso, "created_at_iso")} UTC`));
  const terms = node("dl", "juno-conversion-terms");
  terms.append(
    detailValue("Amount", amountWithCurrency(item.amount, item.currency_id)),
    detailValue("Fee", amountWithCurrency(item.fee_amount, item.currency_id)),
    detailValue("Wallet", walletName),
  );
  view.form.append(summary, terms);
  if (item.error_message || item.message) {
    view.form.append(detailsGroup("Exchange message", [
      ...(item.error_message ? [["Error", item.error_message]] : []),
      ...(item.message ? [["Message", item.message]] : []),
    ]));
  }
  view.form.append(detailsGroup("Processing", [
    ["Payment route", item.payment_route?.name ?? "—"],
    ["Net amount", amountWithCurrency(item.body_amount, item.currency_id)],
    ["Fees included", item.fees_included == null ? "—" : item.fees_included === "on" ? "Yes" : "No"],
    ["Updated (UTC)", display(item.updated_at_iso, "updated_at_iso")],
  ]));
  const address = item.type === "deposit" ? item.deposit_address ?? item.crypto_address : item.crypto_address;
  const network = [
    ["Network", item.crypto_network],
    [item.type === "deposit" ? "Deposit address" : "Destination address", address],
    ["Transaction ID", item.crypto_transaction_id],
  ].filter(([, value]) => value);
  if (network.length) {
    view.form.append(detailsGroup("Blockchain", network));
  }
  view.form.append(detailsGroup("References", [
    ["Payment ID", display(item.payment_id, "payment_id")],
    ...(item.reference ? [["Reference", item.reference]] : []),
    ...(item.remote_txid ? [["Provider transaction ID", item.remote_txid]] : []),
  ]));
}

/** Presents the order outcome, execution information and tracking identifiers. */
function closedOrderDetails(parent, item) {
  const view = editor(parent, "Order details", "operations", true);
  view.dialog.classList.add("juno-conversion-details");
  const summary = node("div", "juno-conversion-summary");
  summary.append(orderStatusBadge(item.status), node("span", "", `${display(item.created_at_iso, "created_at_iso")} UTC`));
  const terms = node("dl", "juno-conversion-terms");
  terms.append(
    detailValue("Instrument", display(item.instrument_id, "instrument_id")),
    detailValue("Quantity", display(item.quantity, "quantity")),
    detailValue("Price", display(item.price, "price")),
  );
  view.form.append(
    summary, terms,
    detailsGroup("Order terms", [
      ["Wallet", display(item.wallet_id, "wallet_id")],
      ["Side", orderLabel(item.side, "side")],
      ["Type", orderLabel(item.type, "type")],
      ["Time in force", orderLabel(item.time_in_force, "time_in_force")],
      ["Quantity mode", orderLabel(item.quantity_mode, "quantity_mode")],
      ...(item.stop_price == null ? [] : [["Stop price", display(item.stop_price, "stop_price")]]),
      ...(item.expires_at_iso ? [["Expires (UTC)", display(item.expires_at_iso, "expires_at_iso")]] : []),
    ]),
    detailsGroup("Execution", [
      ["Executed quantity", display(item.executed_quantity, "executed_quantity")],
      ["Remaining quantity", display(item.remaining_quantity, "remaining_quantity")],
      ["Updated (UTC)", display(item.updated_at_iso, "updated_at_iso")],
    ]),
    detailsGroup("References", [
      ["Order ID", display(item.order_id, "order_id")],
      ...(item.client_order_id ? [["Client order ID", item.client_order_id]] : []),
    ]),
  );
  if (item.message) {
    view.form.append(detailsGroup("Exchange message", [["Message", item.message]]));
  }
}

/** Shows the ledger movement, resulting balance and full transaction references. */
function accountTransactionDetails(parent, item, walletName) {
  const view = editor(parent, "Account transaction details", "references", true);
  view.dialog.classList.add("juno-conversion-details");
  const summary = node("div", "juno-conversion-summary");
  const badges = node("div", "juno-payment-badges");
  badges.append(transactionClassBadge(item.transaction_class), transactionDirectionBadge(item.type));
  summary.append(badges, node("span", "", `${display(item.created_at_iso, "created_at_iso")} UTC`));
  const terms = node("dl", "juno-conversion-terms");
  terms.append(
    detailValue("Amount", amountWithCurrency(item.amount, item.currency_id)),
    detailValue("Balance after", amountWithCurrency(item.post_balance, item.currency_id)),
    detailValue("Wallet", walletName),
  );
  view.form.append(summary, terms, detailsGroup("References", [
    ["Transaction ID", display(item.account_transaction_id, "account_transaction_id")],
  ]));
  if (item.comment) {
    const comment = node("section", "juno-conversion-group");
    comment.append(node("h3", "", "Comment"), node("p", "juno-account-transaction-comment", item.comment));
    view.form.append(comment);
  }
}

/** Displays the conversion outcome and financial terms before tracking references. */
function conversionDetails(parent, item) {
  const view = editor(parent, "Conversion details", "conversions", true);
  view.dialog.classList.add("juno-conversion-details");
  const summary = node("div", "juno-conversion-summary");
  summary.append(conversionStatus(item.status), node("span", "", `${display(item.created_at_iso, "created_at_iso")} UTC`));
  const terms = node("dl", "juno-conversion-terms");
  terms.append(
    detailValue("Source amount", amountWithCurrency(item.source_currency_amount, item.source_currency_id)),
    detailValue("Target amount", amountWithCurrency(item.target_currency_amount, item.target_currency_id)),
    detailValue("Exchange rate", display(item.price, "price")),
  );
  view.form.append(summary, terms);
  if (item.error_message || item.message) {
    view.form.append(detailsGroup("Exchange message", [
      ...(item.error_message ? [["Error", item.error_message]] : []),
      ...(item.message ? [["Message", item.message]] : []),
    ]));
  }
  view.form.append(
    detailsGroup("Execution", [
      ["Instrument", display(item.instrument_id, "instrument_id")],
      ["Wallet", display(item.wallet_id, "wallet_id")],
      ["Fee", amountWithCurrency(item.fee_currency_amount, item.fee_currency_id)],
      ["Updated (UTC)", display(item.updated_at_iso, "updated_at_iso")],
    ]),
    detailsGroup("References", [
      ["Conversion ID", display(item.conversion_id, "conversion_id")],
      ["Quote ID", display(item.conversion_quote_id, "conversion_quote_id")],
      ["Reference", display(item.reference, "reference")],
    ]),
  );
}

/** Formats amounts without treating zero as a missing value. */
function amountWithCurrency(amount, currency) {
  return amount == null ? "—" : [amount, currency].filter((value) => value != null && value !== "").join(" ");
}

/** Renders a compact label/value pair in the read-only detail form. */
function detailValue(label, value) {
  const pair = node("div", "juno-conversion-detail");
  pair.append(node("dt", "", label), node("dd", "", value));
  return pair;
}

/** Groups related conversion fields under a visible section heading. */
function detailsGroup(title, entries) {
  const group = node("section", "juno-conversion-group");
  const fields = node("dl", "juno-conversion-fields");
  fields.append(...entries.map(([label, value]) => detailValue(label, value)));
  group.append(node("h3", "", title), fields);
  return group;
}

/** Mounts closed orders with a local date range and exchange-side pagination. */
function closedOrders(parent) {
  const bar = toolbar(parent);
  const form = node("form", "juno-toolbar juno-closed-order-filters");
  const from = field("from", "From (local time)", { required: false, maxLength: 19, className: "filter-date-field" });
  const to = field("to", "To (local time)", { required: false, maxLength: 19, className: "filter-date-field" });
  const reset = button("Reset", "remove");
  form.append(from.wrapper, to.wrapper, reset);
  bar.append(form);
  const range = window.DashboardDateRange.attach(form);
  range.setRelativeDays(-7, 1);
  const initialQuery = new URLSearchParams();
  range.writeQuery(initialQuery);
  let filters = Object.fromEntries(initialQuery);
  /** Opens the details of the order selected in the table. */
  const rowAction = (item) => detailsAction("View order details", () => closedOrderDetails(parent, item));
  const page = paged(parent, bar, "closed-orders", columns.orders, () => filters, rowAction,
    { emptyMessage: "No closed orders in this date range" });
  const rangeError = node("p", "juno-status juno-conversion-range-notice juno-conversion-range-error");
  rangeError.id = "closed-orders-date-range-error";
  rangeError.setAttribute("role", "status");
  rangeError.hidden = true;
  from.input.setAttribute("aria-describedby", rangeError.id);
  to.input.setAttribute("aria-describedby", rangeError.id);
  bar.append(rangeError);

  /** Applies a valid date range from page one. */
  function update(focusInvalid = false) {
    const query = new URLSearchParams(filters);
    writeDateFilters(range, query, rangeError, focusInvalid);
    const next = Object.fromEntries(query);
    if (JSON.stringify(filters) !== JSON.stringify(next)) {
      filters = next;
      page.reset();
    }
  }

  /** Validates the dates without navigating when Enter is pressed. */
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    update(true);
  });
  /** Restores the default date range. */
  reset.addEventListener("click", () => {
    range.setRelativeDays(-7, 1);
    update();
  });
  debounce(form, update);
}

/** Mounts the trader's ledger with exchange-side filters and pagination. */
async function accountTransactions(parent) {
  const bar = toolbar(parent);
  const wallets = await walletChoices().catch(showError) ?? [];
  const walletNames = new Map(wallets);
  const form = node("form", "juno-toolbar juno-transaction-filters");
  const search = field("search", "Search", { type: "search", required: false, maxLength: 100, className: "juno-search" });
  search.input.placeholder = "Transaction ID or comment";
  const currency = field("currency_id", "Currency", { required: false, maxLength: 32, className: "juno-transaction-currency" });
  currency.input.placeholder = "e.g. BTC";
  const wallet = field("wallet_id", "Wallet", {
    choices: [["", "All wallets", "icon-filter"], ...wallets], required: false, className: "juno-transaction-wallet",
  });
  const from = field("from", "From (local time)", { required: false, maxLength: 19, className: "juno-transaction-date" });
  const to = field("to", "To (local time)", { required: false, maxLength: 19, className: "juno-transaction-date" });
  form.append(search.wrapper, currency.wrapper, wallet.wrapper, from.wrapper, to.wrapper);
  bar.append(form);
  enhance(wallet);
  const range = window.DashboardDateRange.attach(form);
  const rangeError = node("p", "juno-status juno-conversion-range-notice juno-conversion-range-error");
  rangeError.id = "account-transactions-date-error";
  rangeError.setAttribute("role", "status");
  rangeError.hidden = true;
  from.input.setAttribute("aria-describedby", rangeError.id);
  to.input.setAttribute("aria-describedby", rangeError.id);
  bar.append(rangeError);

  /** Shows the known wallet name and keeps an unlisted wallet identifiable. */
  function walletName(id) {
    return walletNames.get(id) ?? display(id, "wallet_id");
  }

  const definitions = [
    ["created_at_iso", "Time (UTC)"], ["wallet_id", "Wallet", "label", walletName],
    ["currency_id", "Currency"], ["transaction_class", "Class", "", transactionClassBadge],
    ["type", "Direction", "", transactionDirectionBadge],
    ["amount", "Amount", "number"], ["post_balance", "Balance after", "number"],
    ["comment", "Comment", "label"],
  ];
  range.setRelativeDays(-7, 1);
  const initialQuery = new URLSearchParams();
  range.writeQuery(initialQuery);
  let filters = Object.fromEntries(initialQuery);
  /** Opens the transaction shown in this row. */
  const rowAction = (item) => detailsAction("View account transaction details", () =>
    accountTransactionDetails(parent, item, walletName(item.wallet_id)));
  const page = paged(parent, bar, "account-transactions", definitions, () => filters, rowAction,
    { emptyMessage: "No account transactions found" });
  /** Applies a valid filter set from page one and leaves existing results visible during invalid edits. */
  function update() {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({
      search: search.input.value.trim(), currency_id: currency.input.value.trim().toUpperCase(), wallet_id: wallet.input.value,
    })) {
      if (value) {
        query.set(key, value);
      }
    }
    try {
      range.writeQuery(query, false);
    } catch (error) {
      rangeError.textContent = error.message;
      rangeError.hidden = false;
      return;
    }
    rangeError.hidden = true;
    const next = Object.fromEntries(query);
    if (JSON.stringify(filters) !== JSON.stringify(next)) {
      filters = next;
      page.reset();
    }
  }

  /** Keeps Enter in a filter field from navigating away from the work window. */
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    update();
  });
  debounce(form, update);
}

/** Streams live spot prices while the active ticker window is visible. */
function tickers(workspace, parent) {
  const bar = toolbar(parent);
  const filter = field("instrument", "Filter symbols", { type: "search", required: false, className: "juno-search" });
  const status = node("p", "juno-status", "Connecting…");
  status.setAttribute("role", "status");
  bar.append(filter.wrapper, status);
  const render = table(parent, columns.tickers);
  render([], "Waiting for spot prices");
  const snapshot = new Map();
  let socket;
  let retry;
  let animation;

  /** Renders the latest snapshot once per animation frame. */
  function repaint() {
    if (animation) {
      return;
    }
    animation = requestAnimationFrame(() => {
      animation = undefined;
      const term = filter.input.value.trim().toLowerCase();
      const items = [...snapshot.values()].filter((item) =>
        `${item.instrument_id} ${item.name || ""}`.toLowerCase().includes(term))
        .sort((a, b) => a.instrument_id.localeCompare(b.instrument_id));
      /** Adds the displayed spread without changing the streamed snapshot. */
      const rows = items.map((item) => ({ ...item, spread: tickerSpread(item.ask, item.bid) }));
      render(rows, term ? "No symbols match" : "Waiting for spot prices");
    });
  }

  /** Connects using the existing authenticated cookie. */
  function connect() {
    if (socket || workspace.hidden) {
      return;
    }
    const url = new URL("/admin/ws", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const current = new WebSocket(url);
    socket = current;
    current.addEventListener("message", ({ data }) => {
      if (socket !== current) {
        return;
      }
      const message = JSON.parse(data);
      if (message.event === "tickers.status") {
        const state = message.data.state;
        status.dataset.state = state;
        status.textContent = { live: "", connecting: "Connecting…", reconnecting: "Reconnecting · prices may be stale",
          empty: "No instruments available" }[state] ?? state;
      } else if (message.event === "tickers.error") {
        window.DashboardToast.error(message.data.message);
      } else if (message.event === "tickers.snapshot") {
        snapshot.clear();
        for (const tick of message.data) {
          snapshot.set(tick.instrument_id, tick);
        }
        repaint();
      } else if (message.event === "tickers.price") {
        snapshot.set(message.data.instrument_id, message.data);
        repaint();
      }
    });
    current.addEventListener("close", ({ code }) => {
      if (socket !== current) {
        return;
      }
      socket = undefined;
      if (code === 4401) {
        window.AdminSession.signIn();
        return;
      }
      status.dataset.state = "reconnecting";
      status.textContent = "Reconnecting · prices may be stale";
      retry = setTimeout(connect, 2000);
    });
  }

  /** Releases the socket while a price window is hidden. */
  function disconnect() {
    clearTimeout(retry);
    const previous = socket;
    socket = undefined;
    previous?.close();
  }
  filter.input.addEventListener("input", repaint);
  workspace.addEventListener("dashboard-window-show", connect);
  workspace.addEventListener("dashboard-window-hide", disconnect);
  window.addEventListener("pagehide", disconnect);
  connect();
}

/** Writes an invitation URL to the clipboard and confirms completion. */
async function copyInvitationUrl(url) {
  await navigator.clipboard.writeText(url);
  window.DashboardToast.success("Invitation link copied");
}

/** Provides a selectable URL and a copy button in the invitation dialog. */
function showInvitationLink(view, result) {
  const link = field("invite_link", "Invitation link", { value: new URL(result.path, location.origin).href });
  link.input.readOnly = true;
  const copy = button("Copy link", "references", "primary-button");
  /** Selects the link for manual copying if clipboard access is unavailable. */
  copy.addEventListener("click", async () => {
    try {
      await copyInvitationUrl(link.input.value);
    } catch {
      link.input.select();
    }
  });
  view.form.replaceChildren(link.wrapper);
  view.addAction(copy, { primary: true });
  view.status.textContent = `Expires ${display(result.expires_at, "expires_at")} UTC. Send this link to the invited administrator.`;
  link.input.select();
}

/** Creates an invitation and presents its copyable link. */
function inviteEditor(parent, refresh) {
  const view = editor(parent, "Invite administrator", "users");
  view.dialog.classList.add("juno-invite-editor");
  const email = field("email", "Email", { type: "email", maxLength: 254 });
  const role = field("role", "Role", { choices: roles });
  const submit = button("Create invitation", "add", "primary-button", "submit");
  view.form.append(email.wrapper, role.wrapper);
  view.addAction(submit, { primary: true });
  enhance(role);
  view.centerInWorkspace();
  /** Shows the link and refreshes the originating list after creation. */
  onSubmit(view.form, view.status, submit, async (input) => {
    const result = await api("/admin/v1/invites", { method: "POST", body: input });
    submit.remove();
    showInvitationLink(view, result);
    refresh();
  });
}

/** Copies one active invitation, offering a selectable URL if the browser blocks copying. */
async function copyInvitation(parent, id) {
  try {
    const result = await api(`/admin/v1/invites/${id}/link`);
    const url = new URL(result.path, location.origin).href;
    try {
      await copyInvitationUrl(url);
    } catch {
      if (!parent.closest(".dashboard-workspace").hidden) {
        showInvitationLink(editor(parent, "Invitation link", "references"), result);
      }
    }
  } catch (error) {
    showError(error);
  }
}

/** Asks for explicit confirmation before an access revocation or MFA reset. */
function confirmAccess(parent, title, caption, method, endpoint, input, refresh) {
  const view = editor(parent, title, "lock", true);
  const submit = button("Confirm", "check", "primary-button", "submit");
  view.form.append(node("p", "", caption));
  view.addAction(submit, { primary: true });
  onSubmit(view.form, view.status, submit, async () => {
    await api("/admin/v1/" + endpoint, { method, body: input });
    view.dialog.close();
    window.DashboardToast.success("Access updated");
    refresh();
  });
}

/** Opens the role editor for an existing administrator. */
function roleEditor(parent, admin, refresh) {
  const view = editor(parent, "Change administrator role", "users");
  const role = field("role", admin.email, { choices: roles });
  role.input.value = admin.role;
  const submit = button("Save role", "save", "primary-button", "submit");
  view.form.append(role.wrapper);
  view.addAction(submit, { primary: true });
  enhance(role);
  onSubmit(view.form, view.status, submit, async (input) => {
    await api(`/admin/v1/administrators/${admin.id}/role`, { method: "PATCH", body: input });
    view.dialog.close();
    window.DashboardToast.success("Role updated");
    refresh();
  });
}

/** Mounts administrator membership management. */
function administrators(parent) {
  const adminBar = toolbar(parent);
  const admins = paged(parent, adminBar, "administrators", columns.admins, undefined, (admin) =>
    window.TableActions.cell("Actions for " + admin.email, [
      { label: "Change role", icon: "icon-edit", run: () => roleEditor(parent, admin, admins.load) },
      { label: admin.active ? "Deactivate" : "Reactivate", icon: "icon-lock", danger: admin.active,
        run: () => confirmAccess(parent, admin.active ? "Deactivate administrator" : "Reactivate administrator",
          `${admin.active ? "Deactivate" : "Reactivate"} ${admin.email}?`, "PATCH",
          `administrators/${admin.id}/status`, { active: !admin.active }, admins.load) },
      { label: "Reset MFA", icon: "icon-remove", danger: true,
        run: () => confirmAccess(parent, "Reset administrator MFA",
          `End sessions for ${admin.email} and require authenticator enrollment at their next sign-in?`, "POST",
          `administrators/${admin.id}/reset-mfa`, undefined, admins.load) },
    ]));
}

/** Mounts active invitation management with its own pagination. */
function invitations(parent) {
  const inviteBar = toolbar(parent);
  const invites = paged(parent, inviteBar, "invites", columns.invites, undefined, (invite) =>
    window.TableActions.cell("Actions for " + invite.email, [
      ...(invite.can_copy ? [{ label: "Copy invitation link", icon: "icon-references",
        /** Retrieves the link for the selected invitation. */
        run: () => copyInvitation(parent, invite.id) }] : []),
      { label: "Revoke invitation", icon: "icon-remove", danger: true,
        run: () => confirmAccess(parent, "Revoke invitation", `Revoke the invitation for ${invite.email}?`,
          "DELETE", `invites/${invite.id}`, undefined, invites.load) },
    ]));
  createAction(inviteBar, "Create invitation", () => inviteEditor(parent, invites.load));
}

/** Mounts the secure replacement form for the active exchange connection. */
async function exchange(parent) {
  const current = await api("/admin/v1/exchange");
  const form = node("form", "juno-form juno-form-columns");
  form.id = "exchange-connection-form";
  /** Uses server-provided labels and keeps the submitted values as environment identifiers. */
  const choices = current.environments.map(({ id, label }) => [id, label, "icon-globe"]);
  const environment = field("environment", "Environment", {
    choices: [["", "Select an environment", "icon-globe"], ...choices], className: "juno-wide-field",
  });
  environment.input.value = current.environment ?? "";
  const key = field("api_key", "Trader API key", { type: "password", maxLength: 512 });
  const secret = field("api_secret", "Trader API secret", { type: "password", maxLength: 512 });
  const status = node("p", "juno-status");
  status.setAttribute("role", "status");
  const submit = button("Verify and save connection", "save", "primary-button", "submit");
  submit.setAttribute("form", form.id);
  const footer = node("div", "juno-actions juno-exchange-actions");
  const actions = node("div", "juno-actions-primary");
  actions.append(submit);
  footer.append(actions);
  form.append(environment.wrapper, key.wrapper, secret.wrapper, status);
  parent.append(form);
  parent.after(footer);
  enhance(environment);
  /** Verifies the new credentials and clears the credential fields after acceptance. */
  onSubmit(form, status, submit, async (input) => {
    const saved = await api("/admin/v1/exchange", { method: "PUT", body: input });
    document.dispatchEvent(new CustomEvent("juno-exchange-updated", { detail: saved.environment_label }));
    key.input.value = secret.input.value = "";
    window.DashboardToast.success("Exchange connection updated");
  });
}

/** Shows audit filters, pagination, and explicitly selected record details. */
async function audit(parent) {
  const bar = toolbar(parent);
  const form = node("form", "juno-toolbar juno-audit-filters");
  const email = field("email", "Administrator email", { type: "email", required: false, maxLength: 254 });
  const actions = (await api("/admin/v1/audit/actions")).items;
  const type = field("action", "Action", {
    choices: [["", "All actions", "icon-filter"], ...actions.map((action) => [action, action.replaceAll("_", " "), "icon-clock"])],
    required: false,
  });
  const from = field("from", "From (local time)", { required: false, maxLength: 19 });
  const to = field("to", "To (local time)", { required: false, maxLength: 19 });
  form.append(email.wrapper, type.wrapper, from.wrapper, to.wrapper);
  bar.append(form);
  enhance(type);
  const range = window.DashboardDateRange.attach(form);
  let filters = { email: "", action: "" };
  const page = paged(parent, bar, "audit", columns.audit, () => filters, (entry) =>
    window.TableActions.cell("Audit details", [{ label: "View details", icon: "icon-details", run: () => {
      const view = editor(parent, "Audit entry details", "clock", true);
      view.form.append(node("p", "", entry.summary), node("p", "", `${entry.admin_email} · ${entry.ip_address} · ${display(entry.occurred_at, "occurred_at")} UTC`),
        node("pre", "", JSON.stringify(entry.details ?? {}, null, 2)));
      } }]));
  /** Validates the local date range and applies filters as a single request. */
  function update(focusInvalid = false) {
    if (!email.input.validity.valid) {
      return;
    }
    try {
      const query = new URLSearchParams({ email: email.input.value, action: type.input.value });
      range.writeQuery(query, focusInvalid);
      const next = Object.fromEntries(query);
      if (JSON.stringify(filters) !== JSON.stringify(next)) {
        filters = next;
        page.reset();
      }
    } catch (error) {
      if (focusInvalid) {
        window.DashboardToast.error(error.message);
      }
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    update(true);
  });
  debounce(form, update);
}

/** Mounts the standalone or floating version of a dashboard feature. */
export async function mountWindowContent(workspace) {
  const admin = await window.AdminSession.ready;
  const parent = workspace.querySelector("[data-content]");
  const trade = admin.role === "treasurer" || admin.role === "super_admin";
  const mounts = {
    payments: () => payments(parent, trade),
    balances: () => balances(parent, trade),
    "account-transactions": () => accountTransactions(parent),
    conversions: () => conversions(parent, trade),
    "closed-orders": () => closedOrders(parent),
    tickers: () => tickers(workspace, parent),
    administrators: () => administrators(parent),
    invites: () => invitations(parent),
    exchange: () => exchange(parent),
    audit: () => audit(parent),
  };
  try {
    await mounts[workspace.dataset.dashboardWindow]();
  } catch (error) {
    showError(error);
  }
}
