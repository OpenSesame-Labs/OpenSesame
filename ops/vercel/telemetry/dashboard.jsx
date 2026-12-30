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
  return null;
}

function Choice({ label, name, draft, change, busy, watching, providers }) {
  return (
    <label>
      {label}
      <select
        disabled={busy || watching || !providers.includes(draft.provider)}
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
  const { providers } = props;
  return (
    <>
      <p>Encrypted events expire after 30 minutes.</p>
      {providers.map((provider) => {
        const active = !props.paused && props.draft.provider === provider;
        const label = active ? "Pause reads" : `Connect ${provider}`;
        return (
          <label key={provider} htmlFor={provider.replace(" ", "-")}>
            <span>
              <strong>{provider}</strong> · {active ? "Pause reads" : "Connect"}
            </span>
            <Command
              label={label}
              id={provider.replace(" ", "-")}
              path={active ? "M8 4v16M16 4v16" : "M4 12h16M12 4v16"}
              disabled={props.busy || (props.watching && !active)}
              onClick={() =>
                props.change({
                  ...props.draft,
                  provider,
                  access: active ? "Paused" : "Read sessions",
                })
              }
            />
          </label>
        );
      })}
      {!providers.length && (
        <label htmlFor="check">
          Check for storage again
          <Command
            id="check"
            label="Check for storage"
            path="M20 4v6h-6M20 10a8 8 0 1 0 0 5"
            onClick={() => location.reload()}
          />
        </label>
      )}
      <details>
        <summary>Session filters</summary>
        <Choice label="Time range (minutes)" name="minutes" {...props} />
        <Choice label="Maximum sessions" name="limit" {...props} />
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
      <label htmlFor="alerts-toggle">
        {watching ? "Stop notifications" : "Start notifications"}
        <Command
          id="alerts-toggle"
          label={watching ? "Stop notifications" : "Start notifications"}
          path={
            watching
              ? "M3 3l18 18M6 6v7l-2 4h13M9 4q9-3 9 6v3M10 20h4"
              : "M6 10a6 6 0 0 1 12 0v3l2 4H4l2-4zM10 20h4M12 2v2"
          }
          disabled={!watching && (props.busy || props.paused)}
          onClick={watch}
        />
      </label>
      <details>
        <summary>Notification preferences</summary>
        <Choice
          label="Notify me about"
          name="alerts"
          watching={watching}
          {...props}
        />
      </details>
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

async function savePreferences(next) {
  try {
    return (await store?.set(key, JSON.stringify(next))) === "stored";
  } catch {
    return false;
  }
}

const refreshButton = document.getElementById("refresh");
function Dashboard({ initial, providers }) {
  const [settings, setSettings] = useState(initial);
  const [message, say] = useState("");
  const [health, report] = useState("Checking storage…");
  const [busy, setBusy] = useState(true);
  const [watching, setWatching] = useState(false);
  const monitor = useRef(null);

  const paused =
    settings.access === "Paused" || !providers.includes(settings.provider);

  useEffect(() => {
    refreshButton.disabled = busy || paused;
  }, [busy, paused]);
  useEffect(() => {
    showSessions(null);
    if (!providers.includes(settings.provider)) {
      setBusy(false);
      report(
        providers.length
          ? "Choose storage to read sessions."
          : "No storage available.",
      );

      return;
    }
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
  }, [settings, providers]);
  async function change(next) {
    monitor.current?.stop();
    monitor.current = null;
    showSessions(null);
    setBusy(true);

    const stored = await savePreferences(next);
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
          {...{
            watching,
            watch,
            draft: settings,
            change,
            providers,
            busy,
            paused,
          }}
        />
        <output>
          {watching ? "Stop notifications to change preferences." : message}
        </output>
      </div>
    </>
  );
}

async function availableProviders() {
  try {
    const res = await fetch("/api/replays?providers=1", {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    const ids = res.ok && (await res.json());
    if (Array.isArray(ids))
      return options.provider.filter((name) =>
        ids.includes(name === "Supabase" ? "supabase" : "upstash"),
      );
  } catch {
    // No provider is safe to select until the private API confirms it.
  }
  return [];
}

async function start() {
  const [saved, providers] = await Promise.all([
    readSettings(),
    availableProviders(),
  ]);
  const initial = saved ?? {
    ...defaults,
    provider: providers.length === 1 ? providers[0] : "",
  };
  createRoot(document.getElementById("dashboard")).render(
    <Dashboard initial={initial} providers={providers} />,
  );
}
void start();
