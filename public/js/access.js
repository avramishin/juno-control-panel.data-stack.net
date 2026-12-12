/** Drives the login, invitation and bootstrap pages without persisting form values. */
(() => {
  "use strict";
  const page = document.body.dataset.authPage;
  const forms = [...document.querySelectorAll("[data-auth-step]")];
  const progress = document.querySelectorAll("[data-progress-step]");
  const alert = document.querySelector("[data-auth-error]");
  const invite = location.hash.slice(1);
  let invitedEmail;
  let exchange;
  let enrollment;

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
  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    button.disabled = true;
    alert.hidden = true;
    try {
      await advance(form.dataset.authStep, Object.fromEntries(new FormData(form)));
      form.reset();
    } catch (error) {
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
      alert.textContent = messages[error.message] || (error.status === 404 && page === "setup"
        ? "An administrator already exists. Open the sign-in page." : error.message);
      alert.hidden = false;
    } finally {
      button.disabled = false;
    }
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
    form.addEventListener("submit", submit);
  }
})();
