# Relay dashboard

The dashboard belongs to the private replay deployment. Require Vercel Authentication on **all deployments**, including production, before deploying the viewer or connecting storage. The public intake has no dashboard or replay API.

## Operate the relay

Under **Integrations → Relay storage**, a single available provider opens automatically on first use. With multiple providers, choose **Connect** beside the one to read. A missing saved provider never redirects reads to a different store. A successful read can show zero sessions. To verify the decryption key, open a known synthetic session and play it.

Open **Session filters** to choose a 5, 15 or 30 minute window and a maximum of 25, 100 or 200 sessions. Changes apply immediately in this browser. **Pause reads** clears the viewer and stops reads in this tab. Reload other open tabs to apply saved settings there. These controls leave collection consent and the server’s fixed 30-minute expiry unchanged.

Under **Browser notifications**, select **Start notifications**. To customize alerts first, open **Notification preferences** and choose new sessions, storage problems or both. Allow notifications in the browser. The open tab checks the index for up to 30 minutes, backing off to five minutes between checks when nothing changes. Stop checks with **Stop notifications**. A failed read, reload or closing the tab also stops them. The browser displays generic alerts without session identifiers or event details.

Preferences use the same encrypted browser storage package as other OpenSesame clients. They are scoped to the browser profile. If storage is blocked, the dashboard reports that changes apply only to the open tab.

## Deployment

Run the following in the repository root after installing workspace dependencies.

```sh
node ops/vercel/telemetry/package-release.mjs events
node ops/vercel/telemetry/package-release.mjs replays
```

Each command prints a Vercel deployment file array. Deploy the first to the intake project and the second to the authentication-protected viewer. The viewer build bundles the shared Integrations components with Vite. Keep credentials in server-only production variables. For Upstash use these settings.

| Variable | Intake | Dashboard |
| --- | --- | --- |
| STORE_URL | Upstash HTTPS REST endpoint | Same endpoint |
| STORE_TOKEN | Write-enabled REST token | Read-only REST token |
| EVENT_KEY | 32 random bytes encoded as 64 hexadecimal characters | Same key |

Use a dedicated US East database. Keep backups and automatic paid upgrades disabled. Redeploy after changing variables. Leave the Pages relay origin unset until synthetic verification passes. The browser must never receive storage credentials or the encryption key.

### Supabase Free

Confirm a $0 project in US East (Northern Virginia) with no paid upgrades. Enable Cron and run `supabase.sql` once in a dedicated project. The Data API exposes only the three relay RPCs for this schema. The private tables are outside the exposed public schema.

Generate two independent random 32-byte tokens encoded as lowercase hex. Insert just the lowercase SHA-256 digests of the **text** tokens in `relay.credentials`, with purposes `read` and `write`. Do not include the trailing newline when hashing. Configure both deployments with `RELAY_SUPABASE_URL` (the project HTTPS origin), `RELAY_PUBLISHABLE_KEY` and the same `EVENT_KEY` as above. Set `RELAY_TOKEN` to the original write token for intake and the original read token for the dashboard. Never configure an admin key.

The database enforces a 30-minute cutoff from first receipt on both list and detail reads. Cron purges expired rows every 30 seconds. Check the job history after setup. Physical deletion can lag during downtime, including a paused free project. Verify provider backup policies separately.

### User choices

The Pages sender in #3774 supports both providers. Older Pages builds send bare events to Upstash.

Publish only verified stores in the Pages build variable `VITE_OPENSESAME_TELEMETRY_STORES` as `supabase`, `upstash`, or `supabase,upstash`. Set `VITE_OPENSESAME_TELEMETRY_RELAY` to the intake origin only after an encrypted synthetic round trip. On the hosted relay an empty list disables the offer. No automatic failover or replication occurs.

The official Pages origin using this relay with Supabase alone defaults eligible personal-local users to Session replay. Unchecking the visible replay notice stops reports in this browser across tabs and reloads. Closing the notice leaves the choice unchanged. Other configurations require opt-in. In **Settings → Features → Usage reports**, select a destination and choose errors only, errors and performance, or session replay. The first two send independent reports with a fresh ID per event and no screen category. Only replay links events. Turn sharing off before changing either selection. Only the official Supabase setup remembers the choice across reloads.

For each source address per half hour the intake admits up to 60 independent reports and 10 new replay sessions. The two counters are separate. Of the 200 active timelines, at most 100 can hold independent reports. The shared limit of 180 events per minute still applies. Install the six-argument relay_write function from supabase.sql before deploying the intake.

## Tests

Run `node --test ops/vercel/telemetry/*.test.mjs` with Playwright Chromium installed or set `PLAYWRIGHT_CHROMIUM` to a local Chromium executable. The tests intercept requests, simulate browser permission changes and exercise the packaged viewer without a live provider.
