/*
 * The boot beacon, for diagnostic builds only.
 *
 * It is an external classic script, not an inline one, because the app's own
 * content security policy is `script-src 'self'` and that blocks inline
 * scripts. The first version was inline and it was in the built page - the
 * build step counted one occurrence - and it still painted nothing, because
 * the policy refused to run it. A same-origin file is allowed.
 *
 * It paints what it knows, large white on black, so a photograph of the window
 * can read it: html, any error or rejection with its position, then the stages
 * the module reports.
 */
(function () {
  var lines = [];
  var el = null;
  function paint() {
    if (!el) {
      el = document.createElement("pre");
      el.style.cssText =
        "position:fixed;inset:0;margin:0;padding:28px;background:#000;color:#fff;" +
        "font:700 28px/1.6 ui-monospace,monospace;white-space:pre-wrap;z-index:2147483647";
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent = lines.join("\n");
  }
  function say(line) {
    lines.push(line);
    paint();
  }
  window.__BOOT_BEACON__ = say;
  window.addEventListener("error", function (e) {
    say("ERROR " + (e.message || e.error) + " @ " + (e.filename || "?") + ":" + (e.lineno || 0));
  });
  window.addEventListener("unhandledrejection", function (e) {
    say("REJECTION " + ((e.reason && (e.reason.stack || e.reason.message)) || e.reason));
  });
  say("html");
})();
