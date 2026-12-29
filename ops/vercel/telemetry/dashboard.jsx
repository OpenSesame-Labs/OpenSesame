import { sealedStorage } from "@opensesame/browser-at-rest";
import {
  IntegrationGroup,
  IntegrationPanel,
  ProviderGrid,
  ProviderTile,
  groupProviders,
} from "@opensesame/integration-ui";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { monitorStorage } from "./monitor.js";
import { showSessions } from "./viewer.js";

const controls = [
  { category: "storage", title: "Relay storage", Panel: Storage },
  { category: "alerts", title: "Browser notifications", Panel: Alerts },
];
const groups = groupProviders(controls, new Set(["storage", "alerts"]), (p) =>
  Boolean(p.Panel),
);
const options = {
  provider: ["Upstash Redis", "Supabase"],
  access: ["Read sessions", "Paused"],
  minutes: ["5", "15", "30"],
  limit: ["25", "100", "200"],
  alerts: ["New sessions", "Storage problems", "Sessions and storage"],
};
const defaults = {
  provider: "Upstash Redis",
  access: "Read sessions",
  minutes: "30",
  limit: "200",
  alerts: "Sessions and storage",
};
const key = "relay.preferences";
function preferences() {
  try {
    return sealedStorage(window.localStorage, "operator-dashboard");
  } catch {
    return null;
  }
}
const store = preferences();

async function readSettings() {
  try {
    const saved = JSON.parse(await store?.get(key));
    if (Object.keys(options).every((k) => options[k].includes(saved?.[k])))
      return saved;
  } catch {
    /* A blocked or invalid store leaves the dashboard usable. */
  }
  return defaults;
}

function Choice({ label, name, draft, change }) {
  return (
    <label>
      {label}
      <select
        value={draft[name]}
        onChange={(e) => change({ ...draft, [name]: e.target.value })}
      >
        {options[name].map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
}

function Storage(props) {
  return (
    <>
      <p>
        Pause reads on this browser or choose which sessions to list. Events
        expire after 30 minutes.
      </p>
      <Choice label="Storage provider" name="provider" {...props} />
      <Choice label="Replay access" name="access" {...props} />
      <Choice label="Time range (minutes)" name="minutes" {...props} />
      <Choice label="Maximum sessions" name="limit" {...props} />
      <button
        type="button"
        disabled={props.busy || props.paused || props.dirty}
        onClick={props.refresh}
      >
        Test connection
      </button>
      <details>
        <summary>Connect storage</summary>
        <p>
          {props.draft.provider === "Supabase" ? (
            "Install supabase.sql with Cron in US East. Set RELAY_SUPABASE_URL, RELAY_PUBLISHABLE_KEY and EVENT_KEY on both Vercel projects. Use separate RELAY_TOKEN values for intake (write) and this dashboard (read). Redeploy both."
          ) : (
            <>
              In Vercel, set STORE_URL, STORE_TOKEN and EVENT_KEY for
              opensesame-telemetry and opensesame-replays. Use the same HTTPS
              endpoint and encryption key, with a read-only token for this
              dashboard and a write token for intake. Redeploy both projects.
            </>
          )}
        </p>
      </details>
    </>
  );
}

function Alerts({ watching, watch, ...props }) {
  return (
    <>
      <p>
        Check every 1–5 minutes for 30 minutes in this tab. Alerts omit session
        details.
      </p>
      <Choice label="Notify me about" name="alerts" {...props} />
      <button
        type="button"
        disabled={!watching && (props.dirty || props.busy || props.paused)}
        onClick={watch}
      >
        {watching ? "Stop notifications" : "Start notifications"}
      </button>
      <p>
        {watching
          ? "Monitoring this tab. Closing it stops checks."
          : "Checks are off."}
      </p>
    </>
  );
}

function Integrations(props) {
  return (
    <IntegrationPanel>
      {[...groups].map(([category, items]) => (
        <IntegrationGroup key={category} id={category} title={items[0].title}>
          <ProviderGrid
            category={category}
            label={items[0].title}
            items={items}
            render={({ Panel, title }) => (
              <ProviderTile key={title}>
                <Panel {...props} />
              </ProviderTile>
            )}
          />
        </IntegrationGroup>
      ))}
    </IntegrationPanel>
  );
}

const refreshButton = document.getElementById("refresh");
function Dashboard({ initial }) {
  const [settings, setSettings] = useState(initial);
  const [draft, change] = useState(initial);
  const [message, say] = useState("");
  const [health, report] = useState("Checking storage…");
  const [busy, setBusy] = useState(true);
  const [watching, setWatching] = useState(false);
  const monitor = useRef(null);
  const dirty = Object.keys(options).some((k) => draft[k] !== settings[k]);
  const paused = settings.access === "Paused";
  const refresh = () => monitor.current.refresh();
  useEffect(() => {
    refreshButton.disabled = busy || paused;
  }, [busy, paused]);
  useEffect(() => {
    showSessions(null);
    const current = monitorStorage(settings, {
      report,
      busy: setBusy,
      setWatching,
      showSessions,
    });
    monitor.current = current;
    refreshButton.onclick = current.refresh;
    return () => {
      current.stop();
      refreshButton.onclick = null;
    };
  }, [settings]);
  async function save() {
    setBusy(true);
    const next = draft;
    let stored = false;
    try {
      stored = (await store?.set(key, JSON.stringify(next))) === "stored";
    } catch {
      stored = false;
    }
    setSettings(next);
    say(
      stored
        ? "Saved in this browser."
        : "Applied to this tab only. Browser storage is unavailable.",
    );
  }
  async function watch() {
    if (watching) return monitor.current.stop();
    const active = monitor.current;
    try {
      if (
        (await Notification.requestPermission()) === "granted" &&
        active === monitor.current
      ) {
        say("");
        return monitor.current.start();
      }
    } catch {
      /* Some browsers do not offer desktop notifications. */
    }
    say(
      "Allow notifications for this site in a supported browser to start checks.",
    );
  }
  return (
    <>
      <div
        id="health"
        role="status"
        data-error={!busy && !health.startsWith("Connected")}
      >
        <strong>{health}</strong>
        {busy && <span>Checking…</span>}
      </div>
      <div className="preferences">
        <Integrations
          {...{ watching, watch, draft, change, refresh, busy, dirty, paused }}
        />
        <button
          type="button"
          className="primary"
          disabled={!dirty || busy || watching}
          onClick={save}
        >
          Save settings
        </button>
        <output>
          {dirty
            ? watching
              ? "Stop notifications before saving."
              : "Save to apply your changes."
            : message}
        </output>
      </div>
    </>
  );
}

async function start() {
  const initial = await readSettings();
  createRoot(document.getElementById("dashboard")).render(
    <Dashboard initial={initial} />,
  );
}
void start();
