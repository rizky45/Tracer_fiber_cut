# Branch `deploy-dist` — Siap Pakai di Raspberry Pi 3

Branch ini otomatis dibuat oleh GitHub Actions dari branch `main`.
Berisi `frontend/dist/` (hasil build production), `backend/` (tanpa `.env` & `node_modules`), `database/`, dan `devops/`.

## Update Cepat di Raspberry Pi 3
```bash
rm -rf /tmp/tfc-update
git clone --depth 1 --branch deploy-dist https://github.com/<USERNAME>/<REPO>.git /tmp/tfc-update
cp -r /tmp/tfc-update/frontend/dist/. /var/www/html/tracer_fiber_cut/frontend/dist/
cp -r /tmp/tfc-update/backend/src/. /var/www/html/tracer_fiber_cut/backend/src/
cp /tmp/tfc-update/backend/package.json /var/www/html/tracer_fiber_cut/backend/package.json
cp /tmp/tfc-update/backend/ecosystem.config.js /var/www/html/tracer_fiber_cut/backend/ecosystem.config.js
cd /var/www/html/tracer_fiber_cut/backend
npm install --omit=dev
pm2 restart tracer-fiber
rm -rf /tmp/tfc-update
```
