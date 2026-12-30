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

function Command({ label, path, ...props }) {
  return (
    <button type="button" aria-label={label} title={label} {...props}>
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
      >
        <path d={path} />
      </svg>
    </button>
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
      <Command
        label="Test connection"
        path="M2 12h5l3-8 4 16 3-8h5"
        disabled={props.busy || props.paused || props.dirty}
        onClick={props.refresh}
      />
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
      <Command
        label={watching ? "Stop notifications" : "Start notifications"}
        path={
          watching
            ? "M3 3l18 18M6 6v7l-2 4h13M9 4q9-3 9 6v3M10 20h4"
            : "M6 10a6 6 0 0 1 12 0v3l2 4H4l2-4zM10 20h4M12 2v2"
        }
        disabled={!watching && (props.dirty || props.busy || props.paused)}
        onClick={watch}
      />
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
        <Command
          label="Save settings"
          path="M3 3h14l4 4v14H3zM7 3v6h9V3M7 21v-8h10v8"
          className="primary"
          disabled={!dirty || busy || watching}
          onClick={save}
        />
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
