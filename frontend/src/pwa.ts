// Use the service worker lifecycle's normal update boundary so a release cannot reload a recording run.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener(
    "load",
    () => {
      navigator.serviceWorker
        .register("/sw.js")
        .catch((error) =>
          console.warn("Offline shell registration failed", error),
        );
    },
    { once: true },
  );
}
