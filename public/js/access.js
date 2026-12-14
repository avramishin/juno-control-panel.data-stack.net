/** Drives the login, invitation and bootstrap pages without persisting form values. */
(() => {
  "use strict";
  void import("/js/particles-background.js");
  const page = document.body.dataset.authPage;
  const forms = [...document.querySelectorAll("[data-auth-step]")];
  const progress = document.querySelectorAll("[data-progress-step]");
  const alert = document.querySelector("[data-auth-error]");
  const invite = location.hash.slice(1);
  let invitedEmail;
  let exchange;
  let enrollment;

  /** Loads the fixed environment choices before enabling the exchange step. */
  async function loadSetupEnvironments() {
    const form = forms[0];
    const environment = form.elements.namedItem("environment");
    const button = form.querySelector('button[type="submit"]');
    try {
      const response = await fetch("/admin/setup/environments", { cache: "no-store" });
      if (!response.ok) {
        throw new Error("Could not load exchange environments. Reload the page to try again.");
      }
      const { items } = await response.json();
      const select = window.DashboardIconSelect;
      /** Uses the exchange label returned by the server and submits its identifier. */
      environment.replaceChildren(...items.map(({ id, label }) => select.option(label, id, "icon-globe")));
      environment.disabled = false;
      select.enhance(environment);
      button.disabled = false;
    } catch (error) {
      environment.options[0].textContent = "Environments unavailable";
      window.DashboardToast.error(error.message);
    }
  }

  /** Displays the server addresses beside the trader credentials during bootstrap. */
  async function loadSetupPublicIp() {
    const status = document.querySelector("[data-setup-public-ip]");
    try {
      const response = await fetch("/admin/setup/public-ip", { cache: "no-store" });
      if (response.ok) {
        const { ipv4, ipv6 } = await response.json();
        if (ipv4 || ipv6) {
          status.textContent = `IPv4: ${ipv4 ?? "Unavailable"}\nIPv6: ${ipv6 ?? "Unavailable"}`;
          return;
        }
      }
    } catch {
      // Keep the manual setup path available even when the lookup fails.
    }
    status.textContent = "Public IP addresses unavailable. Ask your deployment administrator for Juno's outbound IP.";
  }

  /** Renders six cells over the native OTP input and submits complete codes automatically. */
  function enhanceOtp(form, input) {
    const length = input.maxLength;
    const button = form.querySelector('button[type="submit"]');
    const control = document.createElement("span");
    const hint = document.createElement("span");
    control.className = "juno-otp";
    hint.className = "juno-otp-status";
    hint.setAttribute("role", "status");
    input.before(control);
    input.classList.add("juno-otp-input");
    control.append(input);
    const cells = [];
    for (let index = 0; index < length; index++) {
      const cell = document.createElement("span");
      cell.setAttribute("aria-hidden", "true");
      cell.className = "juno-otp-cell";
      control.append(cell);
      cells.push(cell);
    }
    control.closest("label").after(hint);
    button.hidden = true;
    input.addEventListener("input", update);
    input.addEventListener("paste", paste);
    input.addEventListener("focus", paint);
    input.addEventListener("keyup", paint);
    input.addEventListener("select", paint);
    input.addEventListener("click", positionCaret);

    /** Keeps the digit cells and focus indicator in sync with the input value and selection. */
    function paint() {
      const active = Math.min(input.selectionStart ?? input.value.length, length - 1);
      for (let index = 0; index < length; index++) {
        cells[index].textContent = input.value[index] ?? "";
        cells[index].toggleAttribute("data-active", index === active);
      }
    }

    /** Submits once six digits are present, including when a browser fills the native input. */
    function update() {
      const digits = input.value.replace(/\D/g, "").slice(0, length);
      if (input.value !== digits) {
        input.value = digits;
      }
      paint();
      if (digits.length === length && !button.disabled) {
        form.requestSubmit(button);
      }
    }

    /** Accepts full codes with separators and uses the native selection for partial pastes. */
    function paste(event) {
      const digits = event.clipboardData?.getData("text").replace(/\D/g, "");
      event.preventDefault();
      if (!digits || input.readOnly) {
        return;
      }
      if (digits.length >= length) {
        input.value = digits.slice(0, length);
      } else {
        input.setRangeText(digits, input.selectionStart, input.selectionEnd, "end");
      }
      update();
    }

    /** Moves the native caret to the clicked visual cell. */
    function positionCaret(event) {
      if (event.detail === 1) {
        const index = cells.findIndex((cell) => event.clientX <= cell.getBoundingClientRect().right);
        const position = index < 0 ? length : index;
        input.setSelectionRange(position, position);
      }
      paint();
    }

    /** Updates the verification feedback and clears the code when its request ends. */
    return (pending) => {
      input.readOnly = pending;
      hint.textContent = pending ? "Verifying code…" : "";
      if (!pending) {
        input.value = "";
      }
      paint();
    };
  }

  /** Shows the current stage and focuses its instructions or first field. */
  function show(step, qr) {
    for (const item of progress) {
      if (item.dataset.progressStep === step) {
        item.setAttribute("aria-current", "step");
      } else {
        item.removeAttribute("aria-current");
      }
    }
    for (const form of forms) {
      form.hidden = form.dataset.authStep !== step;
      if (!form.hidden) {
        if (qr) {
          form.querySelector("[data-qr]").src = qr;
        }
        (form.querySelector("[data-step-focus]") ?? form.querySelector("input")).focus();
      }
    }
  }

  /** Posts wizard data over the current origin. */
  async function post(url, data) {
    const result = await fetch(url, {
      method: "POST", cache: "no-store", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (result.status === 204) {
      return undefined;
    }
    const response = await result.json();
    if (!result.ok) {
      const error = new Error(Array.isArray(response.message) ? response.message[0] : response.message || "Request failed");
      error.status = result.status;
      throw error;
    }
    return response;
  }

  /** Restricts sign-in redirects to dashboard documents on the current origin. */
  function returnToWorkspace() {
    const next = new URLSearchParams(location.search).get("returnTo");
    location.replace(/^\/dashboard\/[a-z-]+$/.test(next ?? "") ? next : "/");
  }

  /** Advances the standalone authorization wizard after the server verifies its current stage. */
  async function advance(step, values) {
    if (page === "login") {
      if (step === "password") {
        const result = await post("/admin/auth/password", values);
        if (result.enrollment_required) {
          const pending = await post("/admin/auth/enrollment", {});
          enrollment = pending.enrollment;
          show("enrollment", pending.qr_code);
        } else {
          show("totp");
        }
        return;
      }
      const path = step === "totp" ? "totp" : "enrollment/complete";
      await post("/admin/auth/" + path, step === "totp" ? values : { enrollment, ...values });
      returnToWorkspace();
      return;
    }
    if (page === "setup" && step === "exchange") {
      await post("/admin/setup/exchange", values);
      exchange = values;
      show("account");
      return;
    }
    if (page === "invite" && step === "email") {
      await post("/admin/invite/email", { code: invite, ...values });
      invitedEmail = values.email;
      show("account");
      return;
    }
    const isSetup = page === "setup";
    const prefix = isSetup ? "/admin/setup" : "/admin/invite";
    if (step === "account") {
      const input = isSetup ? values : { code: invite, email: invitedEmail, ...values };
      const pending = await post(prefix + "/enrollment", input);
      enrollment = pending.enrollment;
      show("totp", pending.qr_code);
      return;
    }
    const input = isSetup ? { exchange, enrollment, ...values } : { code: invite, enrollment, ...values };
    await post(prefix + "/complete", input);
    location.replace("/login");
  }

  /** Disables duplicate submissions and presents a safe workflow error. */
  async function submit(event, setOtpPending) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    if (button.disabled) {
      return;
    }
    button.disabled = true;
    setOtpPending?.(true);
    alert.hidden = true;
    let failed = false;
    try {
      await advance(form.dataset.authStep, Object.fromEntries(new FormData(form)));
      form.reset();
    } catch (error) {
      failed = true;
      const messages = {
        INVALID_CREDENTIALS: "Email or password is incorrect.",
        INVALID_AUTHENTICATOR_CODE: "The authenticator code is invalid or was already used. Try the next code.",
        EXCHANGE_URL_NOT_ALLOWED: "This HTTPS exchange URL is outside the configured host list.",
        ENROLLMENT_EXPIRED: "Enrollment expired. Reload to restart.",
        MFA_CHALLENGE_EXPIRED: "Your session challenge expired. Sign in again.",
        INVITE_UNAVAILABLE: "The invitation is unavailable or the email does not match.",
        PASSWORDS_DO_NOT_MATCH: "The passwords do not match.",
        TOO_MANY_ATTEMPTS: "Too many attempts. Try again in ten minutes.",
      };
      window.DashboardToast.error(messages[error.message] || (error.status === 404 && page === "setup"
        ? "An administrator already exists. Open the sign-in page." : error.message));
    } finally {
      setOtpPending?.(false);
      button.disabled = false;
      if (failed && setOtpPending) {
        form.elements.namedItem("totp").focus();
      }
    }
  }

  if (page === "setup") {
    void loadSetupEnvironments();
    void loadSetupPublicIp();
  }
  if (page === "invite") {
    history.replaceState(null, "", "/invite");
    if (!/^[A-Za-z0-9_-]{43}$/.test(invite)) {
      forms[0].hidden = true;
      alert.textContent = "Open the complete invitation link sent by your administrator.";
      alert.hidden = false;
      return;
    }
  }
  for (const form of forms) {
    const otp = form.elements.namedItem("totp");
    const setOtpPending = otp ? enhanceOtp(form, otp) : undefined;
    /** Uses one submit handler for manual wizard steps and automatic OTP verification. */
    form.addEventListener("submit", (event) => submit(event, setOtpPending));
  }
})();
