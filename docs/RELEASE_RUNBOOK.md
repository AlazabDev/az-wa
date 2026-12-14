# Release runbook — merge, deploy, verify

Local machine: Windows PowerShell, project at `F:\apps\az-wa`. Server: `/opt/apps/az-wa` (PM2 app `azwa-app`).
Configuration lives in Supabase (see RUNTIME_SETTINGS.md); the server env file only holds the Supabase bootstrap keys.
Never paste secrets into chat/tickets. Never run `supabase db push` (see supabase/MIGRATIONS.md).

## A. Local

### A1. Merge the release into the working copy
```powershell
cd F:\apps
Expand-Archive -Path "$HOME\Downloads\az-wa-final.zip" -DestinationPath F:\apps\_incoming -Force
robocopy F:\apps\_incoming\az-wa-main F:\apps\az-wa /E `
  /XD node_modules .git .output _isolated_legacy _archived_legacy "F:\apps\az-wa\storage" `
  /XF .env
Remove-Item F:\apps\_incoming -Recurse -Force
Remove-Item F:\apps\az-wa\src\lib\storage\minio.server.ts -ErrorAction SilentlyContinue
```
robocopy exit codes 0-7 are success. `storage` is excluded by full path because its bare name would also match `src\lib\storage`.

### A2. Verify
```powershell
cd F:\apps\az-wa
bun install --frozen-lockfile
bun run typecheck; bun run lint
bun run test:guards; bun run test:design; bun run test:integration; bun run test:security; bun run test:routes; bun run test:storage
node scripts/security-scan.mjs
bun run build
```
(`bun run verify:production` runs the same gates in one go; it needs bash, Node 24+ and the pinned Bun.)

### A3. Commit and push
```powershell
git status --short            # review: no .env, no storage/, no node_modules
git checkout -b release/supabase-settings-nextcloud
git add -A
git commit -m "feat: runtime settings in Supabase, Nextcloud storage with per-number folders, server-side org checks" `
  -m "- Runtime config (Nextcloud, cron secrets, Graph version, URLs) read from Supabase system_settings/Vault only" `
  -m "- Media stored in Nextcloud under <number>/<year>/<month>/<type>; legacy local files migrated by script" `
  -m "- Org membership and Meta tables read with the server client after RPC permission checks" `
  -m "- Operational scripts, deploy gate, contract tests, runbooks"
git push -u origin release/supabase-settings-nextcloud
git checkout main; git pull --ff-only; git merge --no-ff release/supabase-settings-nextcloud; git push origin main
```

## B. Server

### B1. Backup (code + env; the database is untouched)
```bash
cd /opt/apps/az-wa
TS=$(date +%Y%m%d_%H%M%S); mkdir -p /root/backups
tar --exclude=node_modules --exclude=.output --exclude=_isolated_legacy --exclude=storage \
    -czf /root/backups/az-wa_$TS.tgz -C /opt/apps az-wa
install -m 600 /etc/az-wa/az-wa.env /root/backups/az-wa.env_$TS
ls -lh /root/backups | tail -3; du -sh storage/media 2>/dev/null     # legacy local media: do not delete
node -v; bun -v; pm2 -v                                              # Node must be 24+
```

### B2. Get the code (pick ONE)
```bash
# Option 1 - the server is a git repo:
git -C /opt/apps/az-wa rev-parse --is-inside-work-tree && {
  cd /opt/apps/az-wa && git fetch origin && git status --short | head
  git reset --hard origin/main      # storage/ and the env file are untracked/ignored and are not touched
}

# Option 2 - no git: copy the archive (note: '/storage' is anchored on purpose)
cd /tmp && rm -rf az-wa-main && unzip -q az-wa-final.zip
rsync -a --exclude='/.env' --exclude='node_modules' --exclude='.output' \
  --exclude='_isolated_legacy' --exclude='_archived_legacy' --exclude='/storage' --exclude='.git' \
  /tmp/az-wa-main/ /opt/apps/az-wa/
rm -f /opt/apps/az-wa/src/lib/storage/minio.server.ts
```

### B3. Verify the code on the server (read-only)
```bash
cd /opt/apps/az-wa
for f in src/lib/config.server.ts src/lib/storage/nextcloud.server.ts src/lib/storage/number-folder.ts \
         scripts/check-runtime-settings.mjs scripts/create-number-folders.mjs deploy/deploy.sh; do
  [ -f "$f" ] && echo "ok       $f" || echo "MISSING  $f"; done
grep -rl "minio.server" src                                                                  # expect no output
grep -rn "process.env" src --include=*.ts --include=*.tsx | grep -vE "client.server|auth-middleware|translate" | grep -v "\.test\."   # expect no output
stat -c '%a %n' /etc/az-wa/az-wa.env                                                         # expect 600
node scripts/check-runtime-settings.mjs                                                      # expect: Runtime settings OK
```

### B4. Clean build and deploy
```bash
cd /opt/apps/az-wa
rm -rf node_modules                       # forces reinstall from bun.lock; the running app uses .output
./deploy/deploy.sh --archive-build 2>&1 | tee /tmp/deploy_$(date +%Y%m%d_%H%M).log
```
Gates, `bun install --frozen-lockfile`, build, typecheck, lint, `pm2 startOrReload azwa-app`, health probes; automatic rollback on failure.

### B5. Verify after deploy
```bash
pm2 reset azwa-app; sleep 5; pm2 status azwa-app
curl -s https://wa.alazab.com/readyz; echo
curl -s -o /dev/null -w "cron without auth: HTTP %{http_code}  (401 = secret loaded from Supabase, 500 = settings unreadable)\n" -X POST https://wa.alazab.com/api/public/jobs/runtime
curl -s -o /dev/null -w "bogus file token:  HTTP %{http_code}  (404 expected)\n" https://wa.alazab.com/api/public/files/$(printf 'a%.0s' {1..48})
pm2 logs azwa-app --lines 30 --nostream
```

### B6. One folder per number, then move legacy media
```bash
cd /opt/apps/az-wa
node scripts/create-number-folders.mjs            # dry run
node scripts/create-number-folders.mjs --apply
node scripts/migrate-local-to-nextcloud.mjs                      # dry run: verifies every local file, changes nothing
node scripts/migrate-local-to-nextcloud.mjs --apply --limit 5    # then open them from the Files page
node scripts/migrate-local-to-nextcloud.mjs --apply
```
The script never deletes local files. Delete `storage/media` yourself only after the Files page opens migrated files.

### B7. Optional cleanup of the env file (only the Supabase keys are needed there)
```bash
cp -p /etc/az-wa/az-wa.env /root/backups/az-wa.env.before-cleanup
node scripts/check-runtime-settings.mjs && \
sed -i -E '/^(NEXTCLOUD_|AZWA_CRON_|META_|PUBLIC_APP_URL|LOCAL_STORAGE_DIR|LOVABLE_)/d' /etc/az-wa/az-wa.env
grep -oE '^[A-Z_]+=' /etc/az-wa/az-wa.env     # expect SUPABASE_*, VITE_*, NODE_ENV/HOST/PORT only
pm2 reload azwa-app --update-env && curl -s https://wa.alazab.com/readyz; echo
history -c && history -w
```

### B8. Manual rollback
```bash
cd /opt/apps/az-wa
LAST=$(ls -1 _isolated_legacy/build-artifacts | tail -1)
rm -rf .output && cp -a _isolated_legacy/build-artifacts/$LAST/.output .output
pm2 startOrReload deploy/ecosystem.config.cjs --update-env
```
Builds from before the Supabase-settings change read their config from the env file: restore
`/root/backups/az-wa.env_<TS>` first if you ran B7.

## C. In the app (as admin@alazab.com)
1. **Webhooks → Nextcloud Storage → Test connection** (expects "Connected and authenticated").
2. **Meta App**: confirm *System User Token* is the permanent token and *App Access Token* is `APP_ID|APP_SECRET` (not the user token).
3. **Sync Doctor / Numbers**: run the sync so number statuses match Meta.
4. **Files**: retry the media rows that failed while the old token was invalid (Meta keeps media ~30 days).
