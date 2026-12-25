// #25 Automated integration test check
const BASE = process.env.API_BASE_URL || "http://localhost:8080";
(async () => {
  const r = await fetch(BASE + "/api/health");
  const j = await r.json();
  if (!r.ok || !j.ok) {
    console.error("FAIL /api/health", r.status, j);
    process.exit(1);
  }
  console.log("PASS /api/health", j);
})();
