"use strict";

(() => {
  const button = document.getElementById("install-app");
  const guide = document.getElementById("install-dialog");
  const standalone = window.matchMedia("(display-mode: standalone)");
  let pendingPrompt;

  function updateButton() {
    button.hidden = !window.isSecureContext || window.location.protocol === "file:"
      || standalone.matches || navigator.standalone === true;
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    pendingPrompt = event;
    updateButton();
  });

  window.addEventListener("appinstalled", () => {
    pendingPrompt = null;
    button.hidden = true;
  });

  standalone.addEventListener("change", updateButton);
  document.getElementById("close-install").addEventListener("click", () => guide.close());
  button.addEventListener("click", async () => {
    const prompt = pendingPrompt;
    pendingPrompt = null;
    if (!prompt) {
      guide.showModal();
      return;
    }
    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === "accepted") button.hidden = true;
    } catch {
      guide.showModal();
    }
  });

  updateButton();
  if ("serviceWorker" in navigator && window.isSecureContext && /^https?:$/.test(window.location.protocol)) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch((error) => {
        console.error("Service worker registration failed", error);
      });
    }, { once: true });
  }
})();
