/* Naam ke peeche verify aur tester badge */
(function () {
  const SVG = `<svg viewBox="0 0 24 24" width="16" height="16" aria-label="Verified" title="Verified account" style="display:inline-block;width:16px;height:16px;flex-shrink:0;vertical-align:-2px"><defs><clipPath id="sp-vb-clip"><rect x="4" y="4" width="16" height="16" rx="3.2"/><rect x="4" y="4" width="16" height="16" rx="3.2" transform="rotate(45 12 12)"/></clipPath></defs><g fill="#0f736c"><rect x="4" y="4" width="16" height="16" rx="3.2"/><rect x="4" y="4" width="16" height="16" rx="3.2" transform="rotate(45 12 12)"/></g><path d="M7.2 12.6L10.3 15.7L21.5 4.2" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="square" stroke-linejoin="miter" clip-path="url(#sp-vb-clip)"/></svg>`;
  let ver = new Set(), test = new Set(), n = 0, started = false;
  const html = (uid) =>
    (ver.has(uid) ? '<span style="display:inline-block;margin-left:4px;vertical-align:middle">' + SVG.replace(/sp-vb-clip/g, "spb" + ++n) + "</span>" : "") +
    (test.has(uid) ? '<img src="./favicon-32.png" alt="Tester" style="width:14px;height:14px;margin:0 0 0 4px;display:inline;vertical-align:-2px;border-radius:3px">' : "");
  /* har <span data-uid="..."> mein badge bharo */
  function paint() {
    document.querySelectorAll("span[data-uid]").forEach((el) => {
      const uid = el.getAttribute("data-uid"), key = (ver.has(uid) ? "v" : "") + (test.has(uid) ? "t" : "");
      if (el.dataset.done === key) return;
      el.dataset.done = key;
      el.innerHTML = html(uid);
    });
  }
  function start() {
    if (!window.firebase || !firebase.apps.length || !firebase.auth || !firebase.firestore) return setTimeout(start, 400);
    firebase.auth().onAuthStateChanged((u) => {
      if (!u || started) return;
      started = true;
      const db = firebase.firestore();
      const watch = (name, save) => db.collection(name).onSnapshot((s) => { save(new Set(s.docs.map((d) => d.id))); paint(); }, () => {});
      watch("verified", (x) => (ver = x));
      watch("testers", (x) => (test = x));
    });
    new MutationObserver(paint).observe(document.body, { childList: true, subtree: true });
  }
  start();
})();
