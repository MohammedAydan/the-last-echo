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
      // The sky and the atlas are built from different bytes - the skybox from
      // the folded, clamped result and the atlas from the source before the
      // fold - so a black sky over a lit ground means the fold produced
      // nothing, not that the sky failed to load. These are the numbers that
      // separate those two, and they are already in the build.
      setTimeout(function () {
        var sky = window.__ECHO_SKY__ || {};
        var fold = window.__ECHO_SKY_FOLD__ || {};
        var skybox = sky.skyboxIntensity === undefined ? "missing" : String(sky.skyboxIntensity);
        say("SKY global=" + (window.__ECHO_SKY__ ? "present" : "null") + " intensity=" + skybox);
        say("PRE " + String(fold.preWidth) + "x" + String(fold.preHeight) + " bytes=" + String(fold.preBytes) +
          " max=" + String(fold.preMax) + " nz=" + String(fold.preNonZero) + " exp=" + String(fold.exposure) +
          " folded=" + String(fold.folded) + " peak=" + String(fold.peakBefore) + "/" + String(fold.peakAfter));
        var load = window.__ECHO_SKY_LOAD__;
        if (load === undefined) {
          say("SKYLOAD unreported");
        } else {
          say("LOAD exit=" + String(load.exit) + " asset=" + String(load.skyAsset) + " res=" + String(load.resource) +
            " " + String(load.width) + "x" + String(load.height));
          say("DRAW branch=" + String(load.branch) + " skybox=" + String(load.skybox) + " int=" + String(load.skyboxIntensity) +
            " atlas=" + String(load.envAtlas));
          say("CAMERA layers=" + String(load.cameraLayers) + " skyboxLayer=" + String(load.skyboxLayer) +
            " enabled=" + String(load.skyboxLayerEnabled));
        }
      }, 1500);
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
