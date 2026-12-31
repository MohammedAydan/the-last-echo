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
      // Read the sky repeatedly rather than once. The app's update loop is
      // running while the level's assets are still loading, so the first
      // "first frame" arrives BEFORE buildScene has run - and a single read
      // 1.5 s later reported the scene as "undefined" on a frame where the
      // level was already drawn. The read repeats until the scene has
      // reported, and the strip is rewritten in place, so the photograph is
      // always of the latest state and never of a duplicate.
      var bootCount = lines.length;
      var tries = 0;
      var read = function () {
        tries += 1;
        var sky = window.__ECHO_SKY__ || {};
        var fold = window.__ECHO_SKY_FOLD__ || {};
        var load = window.__ECHO_SKY_LOAD__ || null;
        lines.length = bootCount;
        // Five short lines instead of one wide one: the frame is cropped at
        // both edges, and a record that runs off the screen cannot be read.
        var box = window.__ECHO_SKY_BOX__;
        if (box === undefined) {
          say("BOXREC unreported");
        } else {
          var clip = function (value, n) {
            var text = String(value);
            return text.length > n ? text.slice(0, n) + "..." : text;
          };
          say("B1 url " + clip(box.url, 30));
          say("B2 st " + String(box.fetchStatus) + " " + String(box.fetchBytes));
          say("B3 head " + clip((box.fetchHead || "").split(",").slice(0, 6).join(","), 30));
          say("B4 type " + String(box.urlType) + " ok " + String(box.resolvedOk));
          say("B5 file " + clip(box.requireFileType, 20) + " ct " + clip(box.contentType, 12));
        }
        if (load === null) {
          say("SKYLOAD unreported");
        } else {
          say("LOAD exit=" + String(load.exit) + " asset=" + String(load.skyAsset) + " res=" + String(load.resource) +
            " " + String(load.width) + "x" + String(load.height));
          say("BOX drawn=" + String(load.skyboxDrawnFrom) + " res=" + String(load.skyboxResource) +
            " " + String(load.skyboxWidth) + "x" + String(load.skyboxHeight) +
            " lv=" + String(load.skyboxLevels) + " px=" + String(load.skyboxPixels));
          say("PRE " + String(fold.preWidth) + "x" + String(fold.preHeight) + " bytes=" + String(fold.preBytes) +
            " max=" + String(fold.preMax) + " nz=" + String(fold.preNonZero) + " exp=" + String(fold.exposure) +
            " folded=" + String(fold.folded) + " peak=" + String(fold.peakBefore) + "/" + String(fold.peakAfter));
          say("SKY global=" + (window.__ECHO_SKY__ ? "present" : "null") +
            " intensity=" + (sky.skyboxIntensity === undefined ? "missing" : String(sky.skyboxIntensity)));
          say("DRAW branch=" + String(load.branch) + " skybox=" + String(load.skybox) +
            " int=" + String(load.skyboxIntensity) + " atlas=" + String(load.envAtlas));
          say("CAMERA layers=" + String(load.cameraLayers) + " skyboxLayer=" + String(load.skyboxLayer) +
            " enabled=" + String(load.skyboxLayerEnabled));
        }
        // Stop once the scene has answered, or after 60 seconds, whichever
        // comes first: the read is a diagnostic and must not outlive the
        // frame it is explaining.
        if (load !== null && load.branch !== undefined) return;
        if (tries < 100) setTimeout(read, 600);
      };
      setTimeout(read, 300);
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
