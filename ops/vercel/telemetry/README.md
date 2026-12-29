# Relay dashboard

The dashboard belongs to the private replay deployment. Require Vercel Authentication on **all deployments**, including production, before deploying the viewer or connecting storage. The public intake has no dashboard or replay API.

## Operate the relay

Under **Integrations → Upstash Redis**, use **Test connection** to read the session index. A successful read can show zero sessions. To verify the decryption key, open a known synthetic session and play it.

Choose a 5, 15 or 30 minute window and a maximum of 25, 100 or 200 sessions. **Save settings** applies the choices in this browser. **Paused** clears the viewer and stops reads in this tab. Reload other open tabs to apply saved settings there. These controls leave collection consent and the server’s fixed 30-minute expiry unchanged.

Under **Browser notifications**, choose new sessions, storage problems or both, then save and select **Start notifications**. Allow notifications in the browser. The open tab checks the index for up to 30 minutes, backing off to five minutes between checks when nothing changes. Stop checks with **Stop notifications**. A failed read, reload or closing the tab also stops them. The browser displays generic alerts without session identifiers or event details.

Preferences use the same encrypted browser storage package as other OpenSesame clients. They are scoped to the browser profile. If storage is blocked, the dashboard reports that changes apply only to the open tab.

## Deployment

Run the following in the repository root after installing workspace dependencies.

```sh
node ops/vercel/telemetry/package-release.mjs events
node ops/vercel/telemetry/package-release.mjs replays
```

Each command prints a Vercel deployment file array. Deploy the first to the intake project and the second to the authentication-protected viewer. The viewer build bundles the shared Integrations components with Vite. Keep all three settings in server-only production variables.

| Variable | Intake | Dashboard |
| --- | --- | --- |
| STORE_URL | Upstash HTTPS REST endpoint | Same endpoint |
| STORE_TOKEN | Write-enabled REST token | Read-only REST token |
| EVENT_KEY | 32 random bytes encoded as 64 hexadecimal characters | Same key |

Use a dedicated US East database. Keep backups and automatic paid upgrades disabled. Redeploy after changing variables. Leave the Pages relay origin unset until synthetic verification passes. The browser must never receive storage credentials or the encryption key.

## Tests

Run `node --test ops/vercel/telemetry/*.test.mjs` with Playwright Chromium installed or set `PLAYWRIGHT_CHROMIUM` to a local Chromium executable. The tests intercept requests, simulate browser permission changes and exercise the packaged viewer without a live provider.
