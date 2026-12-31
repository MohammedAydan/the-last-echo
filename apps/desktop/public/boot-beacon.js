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
      // A strip along the top, never the whole window: a full-screen panel
      // hides the thing it was sent to observe, and the photograph then proves
      // the boot and destroys the evidence of the frame.
      el.style.cssText =
        "position:fixed;top:0;left:0;right:0;margin:0;padding:10px 16px;background:#000;color:#fff;" +
        "font:700 22px/1.4 ui-monospace,monospace;white-space:pre-wrap;z-index:2147483647";
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent = lines.join("\n");
  }
  function say(line) {
    lines.push(line);
    paint();
    // Once the app has drawn a frame, get out of the way so the photograph is
    // of the game and not of the diagnostic.
    if (line === "first frame") {
      setTimeout(function () {
        if (el) el.style.display = "none";
      }, 4000);
    }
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
