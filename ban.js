/* Add before </body> in messages.html: <script src="./ban.js"></script> */
(function start() {
  // Chat-only ban: never cover the main application, even if this file is included there
  if (!/messages/i.test(location.pathname)) return;
  if (!window.firebase || !firebase.apps.length || !firebase.auth || !firebase.firestore) return setTimeout(start, 500);

  const TEAM = "14m28eco@gmail.com";
  let stop = null, host = null, watcher = null, timer = null;

  function unlock() {
    if (watcher) watcher.disconnect();
    clearInterval(timer);
    watcher = timer = null;
    if (host) { host.remove(); host = null; if (document.body) document.body.inert = false; }
  }

  function lock(userEmail) {
    unlock();
    host = document.createElement("div");
    const css = "all:initial;position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important;visibility:visible!important;opacity:1!important;pointer-events:auto!important";
    host.style.cssText = css;
    const mail = "mailto:" + TEAM + "?subject=" + encodeURIComponent("Chat unban request") +
      "&body=" + encodeURIComponent("Please unban my chat account.\nMy email: " + (userEmail || "") + "\n\nReason: ");
    // Closed shadow root: page scripts and styles cannot reach inside
    host.attachShadow({ mode: "closed" }).innerHTML =
      '<style>div{position:absolute;inset:0;overflow:auto;background:#b91c1c;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;font:16px system-ui,sans-serif}' +
      'a{display:block;width:100%;max-width:280px;margin:8px 0;padding:14px;border-radius:999px;font-weight:700;text-decoration:none;background:#fff;color:#b91c1c;border:2px solid #fff}' +
      'a.back{background:transparent;color:#fff}p{max-width:320px;line-height:1.5}</style>' +
      '<div role="alertdialog" aria-label="Chat banned"><h1>Chat Banned</h1><p>Your chat access has been banned by the app team. You can still use the main application.</p>' +
      '<a href="' + mail + '">Email the team</a><a class="back" href="./index.html">Back to app</a><p>To request an unban, write to<br><b>' + TEAM + '</b></p></div>';

    // Put the screen back if someone removes it, restyles it or re-enables the chat behind it
    const guard = () => {
      if (!host) return;
      if (!host.isConnected) document.documentElement.appendChild(host);
      if (host.getAttribute("style") !== fixed) host.setAttribute("style", fixed);
      for (const a of ["hidden", "class", "id"]) if (host.hasAttribute(a)) host.removeAttribute(a);
      if (document.body && !document.body.inert) document.body.inert = true;
    };
    document.documentElement.appendChild(host);
    const fixed = host.getAttribute("style");
    watcher = new MutationObserver(guard);
    watcher.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "hidden", "id", "inert"] });
    timer = setInterval(guard, 1000);
    if (document.activeElement) document.activeElement.blur();
    guard();
  }

  firebase.auth().onAuthStateChanged((u) => {
    if (stop) { stop(); stop = null; }
    unlock();
    if (!u) return;
    stop = firebase.firestore().collection("bans").doc(u.uid).onSnapshot((d) => {
      if (d.exists) { if (!host) lock(u.email); }
      else unlock();
    }, () => {});
  });
})();
