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
let nextConversionFormId = 0;
const columns = {
  payments: [["created_at_iso", "Time (UTC)"], ["payment_id", "Payment", "stretch"], ["type", "Type"], ["currency_id", "Currency"],
    ["amount", "Amount", "number"], ["fee_amount", "Fee", "number"], ["wallet_id", "Wallet"], ["status", "Status"]],
  balances: [["currency_id", "Currency"], ["free_balance", "Available", "number"],
    ["exposed_balance", "Exposed", "number"], ["total_balance", "Total", "number"]],
  conversions: [["created_at_iso", "Time (UTC)"], ["source_currency_id", "From"],
    ["source_currency_amount", "Amount sent", "number"], ["target_currency_id", "To"], ["target_currency_amount", "Amount received", "number"],
    ["wallet_id", "Wallet", "stretch"], ["status", "Status", "conversion-status"]],
  orders: [["created_at_iso", "Time (UTC)"], ["order_id", "Order", "stretch"], ["instrument_id", "Instrument"], ["side", "Side"],
    ["type", "Type"], ["quantity", "Quantity", "number"], ["price", "Price", "number"], ["wallet_id", "Wallet"], ["status", "Status"]],
  tickers: [["instrument_id", "Instrument"], ["name", "Name", "label"], ["ask", "Ask", "number"], ["bid", "Bid", "number"],
    ["price_24h_change", "24h change", "number"], ["ts", "Updated (UTC)"]],
  admins: [["email", "Email", "label"], ["role", "Role"], ["active", "Status"], ["created_at", "Created (UTC)"]],
  invites: [["email", "Email", "label"], ["role", "Role"], ["expires_at", "Expires (UTC)"]],
  audit: [["occurred_at", "Time (UTC)"], ["admin_email", "Administrator", "label"], ["ip_address", "IP address"],
    ["action", "Action"], ["summary", "Change", "label"]],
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
    const [value, label, icon = "icon-operations"] = choice;
    return window.DashboardIconSelect.option(label, value, icon);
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
    kind === "label" || kind === "stretch" ? "" : "table-compact";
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
  scroll.append(table);
  parent.append(scroll);
  attachColumnResize(parent.closest(".dashboard-workspace"), table);

  /** Replaces the visible rows while retaining the table and scroll container. */
  return function render(items, empty = "No results") {
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const row = node("tr");
      for (const [key, , kind] of definitions) {
        const cell = tableCell("td", key, kind);
        const value = display(item[key], key);
        const label = node("span", kind === "label" ? "juno-cell-label" : "juno-cell-value");
        if (kind === "conversion-status") {
          label.append(conversionStatus(item[key]));
          label.title = label.textContent;
        } else {
          label.textContent = value;
          label.title = value;
        }
        cell.append(label);
        row.append(cell);
      }
      if (rowAction) {
        row.append(rowAction(item));
      }
      fragment.append(row);
    }
    if (items.length === 0) {
      const emptyRow = node("tr");
      const cell = node("td", "", empty);
      cell.colSpan = definitions.length + Number(!!rowAction);
      emptyRow.append(cell);
      fragment.append(emptyRow);
    }
    body.replaceChildren(fragment);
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
  if (key === "price_24h_change") {
    return `${value}%`;
  }
  return String(value);
}

/** Loads a collection with one-based pagination and aborts superseded reads. */
function paged(parent, bar, endpoint, definitions, filters = () => ({}), rowAction, { onEmpty, emptyMessage } = {}) {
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
      /** Reads this page with the supplied filters and shared cancellation signal. */
      function fetchPage(values) {
        const entries = Object.entries(values).filter(([, value]) => value);
        const query = new URLSearchParams([...entries, ["page", page], ["limit", pageSize]]);
        return api(`/admin/v1/${endpoint}?${query}`, { signal: request.signal });
      }

      let result = await fetchPage(filters());
      if (controller === request && page === 1 && !result.items.length && onEmpty) {
        result = await onEmpty(fetchPage, request.signal) ?? result;
      }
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
  form.method = "post";
  const status = node("p", "juno-status");
  status.setAttribute("role", "status");
  const controls = node("div", "juno-actions");
  const close = button("Close", "close");
  close.addEventListener("click", () => dialog.close());
  controls.append(close);
  body.append(form, status);
  dialog.append(header, body, controls);
  workspace.append(dialog);
  const movement = new AbortController();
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
    attachWindowMovement(workspace, dialog, movement.signal);
    heading.focus({ preventScroll: true });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        dialog.close();
      }
    });
  }
  return { dialog, heading, form, status, controls };
}

/** Runs a form action while disabling duplicate submits. */
function onSubmit(form, status, submit, execute) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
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
  const result = await api("/admin/v1/wallets");
  return result.items.map(({ wallet_id, name, type }) => {
    const main = wallet_id === "MAIN";
    return [wallet_id, main ? "MAIN" : name || wallet_id, main ? "icon-assets" : type === "DERIVATIVES" ? "icon-market" : "icon-package"];
  });
}

/** Submits a financial move once and checks its recorded state if the response is lost. */
async function submitOperation(path, data, status, controls, refresh) {
  const id = crypto.randomUUID();
  const statusPath = "/admin/v1/operations/" + id;
  let result;
  try {
    result = await api(path, { method: "POST", body: { ...data, operation_id: id } });
  } catch (error) {
    if (error.code || (error.status && error.status < 500)) {
      throw error;
    }
    result = await api(statusPath).catch(() => ({ status: "unknown", operation_id: id }));
  }
  if (result.status === "trader_authenticator_required" || result.status === "rejected") {
    const error = new Error(result.failure?.message ?? (result.status === "trader_authenticator_required"
      ? "TRADER_AUTHENTICATOR_REQUIRED" : "The exchange rejected the request. Review the inputs before trying again."));
    error.code = result.failure?.code;
    throw error;
  }
  if (result.failure) {
    window.DashboardToast.error(result.failure.message);
  }

  /** Updates the recorded status without submitting the financial move again. */
  function showResult(current) {
    if (current.status === "submitted") {
      status.textContent = `Accepted by exchange · ${current.exchange_id}`;
      refresh();
    } else {
      status.textContent = `${current.status === "pending" ? "Awaiting confirmation" : "Exchange outcome unknown"}. Reference ${id}. Check the exchange before submitting again.`;
    }
  }
  showResult(result);
  if (result.status !== "submitted") {
    const check = button("Check status", "reload");
    check.addEventListener("click", async () => {
      try {
        showResult(await api(statusPath + "/reconcile", { method: "POST" }));
      } catch (error) {
        showError(error);
      }
    });
    controls.prepend(check);
  }
  return result;
}

/** Adds a confirmation stage before sending a financial mutation. */
function confirm(form, submit, summary) {
  const review = node("p", "juno-status", summary);
  const confirmButton = button("Confirm submission", "check", "primary-button", "submit");
  const back = button("Edit", "edit");
  const actions = node("div", "juno-review-actions");
  actions.append(confirmButton, back);
  const previous = [...form.children].map((element) => [element, element.hidden]);
  for (const [element] of previous) {
    element.hidden = true;
  }
  form.append(review, actions);
  confirmButton.focus();
  back.addEventListener("click", () => {
    review.remove();
    actions.remove();
    for (const [element, hidden] of previous) {
      element.hidden = hidden;
    }
    submit.focus();
  });
  return { confirmButton, back };
}

/** Connects a two-stage financial form to an operation endpoint. */
function financialForm(view, path, submit, prepare, refresh) {
  let review;
  view.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    view.status.textContent = "";
    const values = Object.fromEntries(new FormData(view.form));
    if (!review?.confirmButton.isConnected) {
      const { summary } = prepare(values);
      review = confirm(view.form, submit, summary);
      return;
    }
    review.confirmButton.disabled = true;
    review.back.disabled = true;
    try {
      const { data } = prepare(values);
      await submitOperation(path, data, view.status, view.controls, refresh);
      view.form.replaceChildren();
      if (view.dialog.open) {
        view.controls.lastElementChild.focus({ preventScroll: true });
      }
    } catch (error) {
      showError(error);
      review.back.disabled = false;
      review.back.click();
      if ((error.code ?? error.message) === "TRADER_AUTHENTICATOR_REQUIRED") {
        const input = view.form.elements.namedItem("trader_totp");
        if (input) {
          input.value = "";
          input.closest("label").hidden = false;
          input.focus();
        }
      }
    }
  });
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
  const address = field("crypto_address", "Destination address", { maxLength: 512, className: "juno-wide-field" });
  const tag = field("crypto_address_tag_value", "Network memo or tag", { required: false });
  const traderCode = field("trader_totp", "Trader account authenticator code",
    { maxLength: 6, required: routeData.payments_mfa, className: "juno-wide-field" });
  const showCode = button("Enter trader authenticator code", "lock");
  traderCode.wrapper.hidden = !routeData.payments_mfa;
  showCode.hidden = routeData.payments_mfa;
  showCode.addEventListener("click", () => {
    showCode.hidden = true;
    traderCode.wrapper.hidden = false;
    traderCode.input.focus();
  });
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
  const continueButton = button("Review withdrawal", "details", "primary-button", "submit");
  view.form.append(kind.wrapper, wallet.wrapper, route.wrapper, amount.wrapper, address.wrapper, tag.wrapper,
    ...fiat.map(({ wrapper }) => wrapper), showCode, traderCode.wrapper, continueButton);

  /** Applies the route's destination requirements to the form. */
  function updateDestination() {
    const isCrypto = kind.input.value === "crypto";
    address.wrapper.hidden = address.input.disabled = !isCrypto;
    const tagType = routeData.items.find((item) => item.payment_route_id === route.input.value)?.crypto_address_tag_type;
    tag.input.required = !!tagType;
    tag.wrapper.hidden = tag.input.disabled = !isCrypto || !tagType;
    for (const entry of fiat) {
      entry.wrapper.hidden = entry.input.disabled = isCrypto;
    }
    continueButton.disabled = !route.input.value;
    if (!route.input.value) {
      view.status.textContent = "No enabled withdrawal routes for this type.";
    } else {
      view.status.textContent = "";
    }
  }

  /** Shows only active routes for the selected withdrawal type. */
  function filterRoutes() {
    const choices = routeData.items.filter((item) => item.kind === kind.input.value)
      .map((item) => [item.payment_route_id, [item.currency_id, item.name, item.crypto_network].filter(Boolean).join(" · "),
        item.kind === "crypto" ? "icon-globe" : "icon-prices"]);
    setOptions(route.input, choices);
    updateDestination();
  }
  kind.input.addEventListener("change", filterRoutes);
  route.input.addEventListener("change", updateDestination);
  filterRoutes();
  enhance(kind, wallet, route);
  financialForm(view, "/admin/v1/withdrawals", continueButton, (values) => {
    const { kind, payment_route_id, wallet_id, amount, crypto_address, crypto_address_tag_value, trader_totp, ...bank } = values;
    const data = { kind, payment_route_id, wallet_id, amount: Number(amount), ...(trader_totp ? { trader_totp } : {}) };
    let destination;
    if (kind === "crypto") {
      Object.assign(data, { crypto_address, ...(crypto_address_tag_value ? { crypto_address_tag_value } : {}) });
      destination = crypto_address + (crypto_address_tag_value ? ` · tag ${crypto_address_tag_value}` : "");
    } else {
      data.properties = Object.entries(bank).filter(([, value]) => value.trim()).map(([name, value]) => ({ name, value }));
      destination = `${bank.fiat_beneficiary_name} · ${bank.fiat_bank_iban || bank.fiat_beneficiary_account_number || "missing account number"}`;
    }
    const selected = routeData.items.find((item) => item.payment_route_id === payment_route_id);
    return { data, summary: `Withdraw ${amount} ${selected?.currency_id ?? ""} from ${wallet_id} to ${destination}.` };
  }, refresh);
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
  from.input.value = selected;
  const to = field("to_wallet_id", "To wallet", { choices });
  to.input.value = choices.find(([id]) => id !== selected)[0];
  const currency = field("currency_id", "Currency", { maxLength: 32 });
  const amount = field("amount", "Amount", { type: "number" });
  const submit = button("Review transfer", "details", "primary-button", "submit");
  view.form.append(from.wrapper, to.wrapper, currency.wrapper, amount.wrapper, submit);
  enhance(from, to);
  financialForm(view, "/admin/v1/transfers", submit, (values) => ({
    data: { ...values, amount: Number(values.amount) },
    summary: `Transfer ${values.amount} ${values.currency_id} from ${values.from_wallet_id} to ${values.to_wallet_id}.`,
  }), refresh);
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
  const balanceMessage = node("p", "juno-status");
  balanceMessage.setAttribute("role", "status");
  const retryBalances = toolbarButton("Reload wallet balances", "reload");
  retryBalances.hidden = true;
  const balanceStatus = node("div", "juno-conversion-balances");
  balanceStatus.append(balanceMessage, retryBalances);
  const request = button("Get quote", "details", "primary-button", "submit");
  view.form.id = `conversion-quote-form-${nextConversionFormId++}`;
  request.setAttribute("form", view.form.id);
  view.form.append(wallet.wrapper, balanceStatus, sell.group, buy.group);
  view.controls.append(request);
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
      const { items } = await api("/admin/v1/balances?" + new URLSearchParams({ wallet_id: walletId }),
        { signal: pending.signal });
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
    view.controls.classList.add("juno-quote-actions");
    view.controls.prepend(back);
    view.controls.append(accept);
    let sending = false;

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
      view.controls.classList.remove("juno-quote-actions");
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
        await submitOperation("/admin/v1/conversions", { conversion_quote_id: quote.conversion_quote_id, wallet_id },
          view.status, view.controls, refresh);
      } catch (error) {
        showError(error);
      } finally {
        back.disabled = false;
        clearInterval(timer);
        expiry.hidden = true;
        accept.remove();
        if (view.dialog.open) {
          back.focus({ preventScroll: true });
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

/** Opens a creation editor from the shared plus button. */
function createAction(bar, label, run) {
  const trigger = toolbarButton(label, "add", "primary-button");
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

/** Mounts payment history with the role-gated withdrawal action. */
function payments(parent, trade) {
  const bar = toolbar(parent);
  const search = field("search", "Search payments", { type: "search", required: false, className: "juno-search" });
  bar.append(search.wrapper);
  let term = "";
  const page = paged(parent, bar, "payments", columns.payments, () => ({ search: term }));
  debounce(search.input, () => {
    const next = search.input.value.trim();
    if (next !== term) {
      term = next;
      page.reset();
    }
  });
  if (trade) {
    createAction(bar, "Create withdrawal", () => withdrawal(parent, page.load));
  }
}

/** Mounts current balances with MAIN selected and live wallet switching. */
async function balances(parent, trade) {
  const bar = toolbar(parent);
  const wallet = field("wallet_id", "Wallet", { choices: await walletChoices() });
  wallet.input.value = "MAIN";
  const refresh = toolbarButton("Refresh", "reload");
  bar.append(wallet.wrapper, refresh);
  enhance(wallet);
  const render = table(parent, columns.balances);
  let current;

  /** Refreshes only the last selected wallet. */
  async function load() {
    current?.abort();
    const request = new AbortController();
    current = request;
    try {
      const result = await api("/admin/v1/balances?wallet_id=" + encodeURIComponent(wallet.input.value),
        { signal: request.signal });
      if (current === request) {
        render(result.items);
      }
    } catch (error) {
      if (!request.signal.aborted) {
        render([], "Could not load balances");
        showError(error);
      }
    }
  }
  wallet.input.addEventListener("change", load);
  refresh.addEventListener("click", load);
  if (trade) {
    createAction(bar, "Transfer between wallets", () => transfer(parent, wallet.input.value, load));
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
  const notice = node("p", "juno-status juno-conversion-range-notice");
  notice.setAttribute("role", "status");
  notice.hidden = true;
  const rangeError = node("p", "juno-status juno-conversion-range-notice juno-conversion-range-error");
  rangeError.id = "conversions-date-range-error";
  rangeError.setAttribute("role", "status");
  rangeError.hidden = true;
  from.input.setAttribute("aria-describedby", rangeError.id);
  to.input.setAttribute("aria-describedby", rangeError.id);
  bar.append(notice, rangeError);
  const range = window.DashboardDateRange.attach(form);
  setDefaultRange();
  const initialQuery = new URLSearchParams({ search: "" });
  range.writeQuery(initialQuery);
  let filters = Object.fromEntries(initialQuery);
  let initialFiltersUntouched = true;
  let triedOlderHistory = false;
  const page = paged(parent, bar, "conversions", columns.conversions, () => filters, (item) => {
    const cell = node("td", "table-actions-column");
    const details = button("", "details", "details-button");
    details.setAttribute("aria-label", "View conversion details");
    details.title = "View conversion details";
    details.addEventListener("click", () => conversionDetails(parent, item));
    cell.append(details);
    return cell;
  }, { onEmpty: showOlderHistory, emptyMessage: "No conversions in this date range" });
  if (trade) {
    createAction(bar, "Create conversion", () => conversion(parent, page.load));
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    update(true);
  });
  reset.addEventListener("click", () => {
    search.input.value = "";
    setDefaultRange();
    update(true);
  });
  form.addEventListener("input", () => { initialFiltersUntouched = false; });
  debounce(form, update);

  /** Initializes the range with calendar days relative to the operator's local time. */
  function setDefaultRange() {
    const now = new Date();
    const start = new Date(now);
    const end = new Date(now);
    start.setDate(start.getDate() - 30);
    end.setDate(end.getDate() + 1);
    range.setBounds(start, end);
  }

  /** Tries older history once when the untouched default range has no conversions. */
  async function showOlderHistory(fetchPage, signal) {
    if (!initialFiltersUntouched || triedOlderHistory) {
      return;
    }
    triedOlderHistory = true;
    const start = new Date(filters.from);
    start.setDate(start.getDate() - 30);
    const extended = { ...filters, from: start.toISOString() };
    const result = await fetchPage(extended);
    if (!initialFiltersUntouched || signal.aborted || !result?.items.length) {
      return;
    }
    initialFiltersUntouched = false;
    filters = extended;
    range.setBounds(start, new Date(filters.to));
    notice.textContent = "No conversions in the last 30 days. Showing the last 60 days.";
    notice.hidden = false;
    return result;
  }

  /** Applies search independently while retaining the last valid date range during edits. */
  function update(focusInvalid = false) {
    initialFiltersUntouched = false;
    notice.hidden = true;
    const query = new URLSearchParams(filters);
    query.set("search", search.input.value.trim());
    try {
      range.writeQuery(query, focusInvalid);
      rangeError.textContent = "";
      rangeError.hidden = true;
    } catch (error) {
      rangeError.hidden = false;
      rangeError.textContent = `${error.message} Using the last valid date range.`;
      if (focusInvalid) {
        showError(error);
      }
    }
    const next = Object.fromEntries(query);
    if (JSON.stringify(next) !== JSON.stringify(filters)) {
      filters = next;
      page.reset();
    }
  }
}

/** Uses color and text together to communicate the exchange's conversion status. */
function conversionStatus(value) {
  const status = String(value ?? "unknown").toLowerCase();
  const badge = node("span", "juno-conversion-status", status.toUpperCase());
  badge.dataset.status = status;
  return badge;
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

/** Mounts the closed orders window with its own pagination. */
function closedOrders(parent) {
  const bar = toolbar(parent);
  paged(parent, bar, "closed-orders", columns.orders);
}

/** Streams live spot prices while the active ticker window is visible. */
function tickers(workspace, parent) {
  const bar = toolbar(parent);
  const filter = field("instrument", "Filter instruments", { type: "search", required: false, className: "juno-search" });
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
      render(items, term ? "No instruments match" : "Waiting for spot prices");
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
        status.textContent = { live: "Live", connecting: "Connecting…", reconnecting: "Reconnecting · prices may be stale",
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

/** Creates an invitation and presents its one-time copyable link. */
function inviteEditor(parent, refresh) {
  const view = editor(parent, "Invite administrator", "users");
  const email = field("email", "Email", { type: "email", maxLength: 254 });
  const role = field("role", "Role", { choices: roles });
  const submit = button("Create invitation", "add", "primary-button", "submit");
  view.form.append(email.wrapper, role.wrapper, submit);
  enhance(role);
  onSubmit(view.form, view.status, submit, async (input) => {
    const result = await api("/admin/v1/invites", { method: "POST", body: input });
    const link = field("invite_link", "Invitation link", { value: new URL(result.path, location.origin).href });
    link.input.readOnly = true;
    const copy = button("Copy link", "references", "primary-button");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(link.input.value);
        window.DashboardToast.success("Invitation link copied");
      } catch {
        link.input.select();
      }
    });
    view.form.replaceChildren(link.wrapper, copy);
    view.status.textContent = `Expires ${display(result.expires_at, "expires_at")} UTC. Send this link to the invited administrator.`;
    link.input.select();
    refresh();
  });
}

/** Asks for explicit confirmation before an access revocation or MFA reset. */
function confirmAccess(parent, title, caption, method, endpoint, input, refresh) {
  const view = editor(parent, title, "lock", true);
  const submit = button("Confirm", "check", "primary-button", "submit");
  view.form.append(node("p", "", caption), submit);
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
  view.form.append(role.wrapper, submit);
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
      { label: "Revoke invitation", icon: "icon-remove", danger: true,
        run: () => confirmAccess(parent, "Revoke invitation", `Revoke the invitation for ${invite.email}?`,
          "DELETE", `invites/${invite.id}`, undefined, invites.load) },
    ]));
  createAction(inviteBar, "Create invitation", () => inviteEditor(parent, invites.load));
}

/** Mounts the secure replacement form for the active exchange connection. */
async function exchange(parent) {
  const current = await api("/admin/v1/exchange");
  const form = node("form", "juno-form juno-form-columns juno-exchange-form");
  const name = field("name", "Exchange name", { value: current.name, maxLength: 100, className: "juno-wide-field" });
  const url = field("graphql_url", "GraphQL URL", { value: current.graphql_url, type: "url", maxLength: 1024, className: "juno-wide-field" });
  const key = field("api_key", "Trader API key", { type: "password", maxLength: 512 });
  const secret = field("api_secret", "Trader API secret", { type: "password", maxLength: 512 });
  const status = node("p", "juno-status");
  status.setAttribute("role", "status");
  const submit = button("Verify and save connection", "save", "primary-button", "submit");
  form.append(name.wrapper, url.wrapper, key.wrapper, secret.wrapper, submit, status);
  parent.append(form);
  onSubmit(form, status, submit, async (input) => {
    await api("/admin/v1/exchange", { method: "PUT", body: input });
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
