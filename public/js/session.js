/** Wraps authenticated same-origin JSON requests made by the dashboard. */
(() => {
  "use strict";

  /** Redirects to sign-in while preserving the current protected page. */
  function signIn() {
    const returnTo = location.pathname.startsWith("/dashboard/") ? location.pathname : "/";
    location.assign(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }

  /** Sends a protected JSON request without caching authentication responses. */
  async function api(path, { method = "GET", body, signal } = {}) {
    const response = await fetch(path, {
      method, signal, cache: "no-store", credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 401) {
      signIn();
      throw new Error("Administrator session expired");
    }
    if (response.status === 204) {
      return undefined;
    }
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(Array.isArray(result.message) ? result.message[0] : result.message ?? "Request failed");
      error.status = response.status;
      error.code = result.code;
      throw error;
    }
    return result;
  }

  window.AdminSession = { api, signIn, ready: api("/admin/auth/session") };
})();
