StudioPlan 2026
StudioPlan is a project by 14M28 ECO.
Live application: https://14m28eco.github.io/StudioPlan/
Source repository: https://github.com/14m28eco/StudioPlan
Project licence: See LICENSE.
Contributor terms: See CONTRIBUTOR-AGREEMENT.md.
Using the project
You may access and use the official live application for personal, educational, and permitted internal purposes, subject to the applicable project licence and any third-party terms.
The source code is made visible so that people can inspect the project and contribute improvements through the repository's accepted contribution process. Public visibility of source code does not, by itself, grant permission to independently republish, rehost, rebrand, sell, or distribute the project or modified versions.
Before using, copying, modifying, or distributing any part of the project, read the current LICENSE. Components supplied by third parties remain subject to their own licences and notices.
Contributing
Contributions are welcome through GitHub Pull Requests.
Read the CONTRIBUTOR-AGREEMENT.md in full.
Make sure you have the right to submit every part of your contribution.
Before submitting your Pull Request, include the agreement acceptance statement specified in the agreement in your PR description or as a comment on the PR.
Submit your code through a Pull Request: https://github.com/14m28eco/StudioPlan/compare
A maintainer may review, request changes, accept, or decline a contribution.
Submitting a Pull Request alone does not mean the project has accepted the contribution. The contribution is covered by the agreement only when the contributor has made the stated acceptance and the contribution is submitted to the project.
Copyright and attribution
Contributors retain copyright in their own original contributions. By accepting the Contributor Agreement, they grant 14M28 ECO the specific licence described in that agreement. This is a licence grant, not a transfer of copyright ownership.
Project names, logos, branding, and other protected marks are not automatically licensed for independent use.
Disclaimer
The project is provided on an “AS IS” and “AS AVAILABLE” basis, to the extent permitted by applicable law. See the project licence for the full terms and limitations.





StudioPlan Backend Starter (2026-27 Rules)
Is bundle mein sabhi 11 backend/server rules ke ready-to-deploy templates hain jo StudioPlan HTML ke naye window.SP_BACKEND_CONNECTOR se directly connect hote hain.
Quick Connect (HTML ke saath)
Backend deploy karein (Docker Compose, Cloudflare Worker, ya Firebase Cloud Functions).
Browser console (ya script config) mein apna deployed backend URL set karein:
SP_BACKEND_CONNECTOR.setBaseUrl("https://api.yourdomain.com");
SP_BACKEND_CONNECTOR.runDiagnostics().then(console.log);
Jab tak URL set nahi hai, StudioPlan HTML apne GitHub Pages / local / Firebase mode par bina kisi error ke chalta rahega.
Files Included
server.js — Stateless Node.js/Express API (Redis, Argon2id, Parameterized SQL, Rate Limit, Secure Cookies, AI Key Proxy, Circuit Breaker, Structured Logs, Trace ID, Timeout, p95)
worker.js — BullMQ background job queue worker
cloudflare-worker.js — Edge Worker adapter
functions-index.js — Firebase Cloud Functions adapter
nginx.conf — Load Balancer + Brotli/Gzip + Rate Limit
Dockerfile & docker-compose.yml — Horizontal scaling (app1, app2, worker, redis, postgres, nginx)
_headers — CDN security & caching headers
scripts/backup.sh, scripts/rollback.sh, scripts/integration-test.js
