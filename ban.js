/* Add before </body> in messages.html and index.html: <script src="./ban.js"></script> */
(function start() {
  if (!window.firebase || !firebase.apps.length || !firebase.auth || !firebase.firestore) return setTimeout(start, 500);
  let stop = null;
  firebase.auth().onAuthStateChanged((u) => {
    if (stop) stop();
    document.getElementById("spBan")?.remove();
    if (!u) return;
    stop = firebase.firestore().collection("bans").doc(u.uid).onSnapshot((d) => {
      document.getElementById("spBan")?.remove();
      if (!d.exists) return;
      const o = document.createElement("div");
      o.id = "spBan";
      o.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#b91c1c;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;font:16px system-ui";
      o.innerHTML = '<h1>Account Banned</h1><p>This account has been banned by the app team.</p><a style="background:#fff;color:#b91c1c;padding:14px 24px;border-radius:999px;font-weight:700;text-decoration:none" href="mailto:14m28eco@gmail.com?subject=Ban%20appeal">Email the team</a><p>14m28eco@gmail.com</p>';
      document.body.appendChild(o);
    }, () => {});
  });
})();
