async function read({ minutes, limit, provider }, signal) {
  const query = new URLSearchParams({ minutes, limit });
  const store = provider === "Supabase" ? "supabase" : "upstash";
  query.set("store", store);
  const res = await fetch(`/api/replays?${query}`, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (res.headers.get("X-Relay-Storage") === "unconfigured")
    return "Storage needs setup. See Connect storage under Relay storage.";
  if (res.status === 429) return "Storage is busy. Try again later.";
  if (!res.ok) throw Error();
  const list = await res.json();
  if (!Array.isArray(list)) throw Error();
  return list.map((item) => ({ ...item, store }));
}

export function monitorStorage(
  settings,
  { report, busy, setWatching, showSessions },
) {
  if (settings.access === "Paused") {
    busy(false);
    showSessions(null);
    report("Replay access paused on this browser.");
    return { stop() {} };
  }
  let previous;
  let delay = 60000;
  let timer, timeout, pending;
  let end = 0;
  function stop() {
    end = 0;
    clearTimeout(timer);
    clearTimeout(timeout);
    pending?.abort();
    pending = null;
    busy(false);
    setWatching(false);
  }
  function start() {
    if (end) return;
    delay = 60000;
    end = Date.now() + 1800000;
    timeout = setTimeout(stop, 1800000);
    setWatching(true);
    void refresh();
  }
  async function refresh() {
    if (pending) return;
    if (end && Date.now() >= end) return stop();
    clearTimeout(timer);
    pending = new AbortController();
    const { signal } = pending;
    busy(true);
    const list = await read(settings, signal).catch(
      () => "Cannot read storage. Check your connection and sign-in.",
    );
    if (signal.aborted) return;
    pending = null;
    busy(false);
    update(list);
  }
  function update(list) {
    const ok = Array.isArray(list);
    const changed = previous && ok && list.some((row) => !previous.has(row.id));
    showSessions(ok ? list : null, Boolean(previous));
    report(
      ok
        ? `Connected · ${list.length} recent session${list.length === 1 ? "" : "s"} · Checked ${new Date().toLocaleTimeString()}`
        : list,
    );
    delay = previous && !changed && end ? Math.min(300000, delay * 2) : 60000;
    previous = ok ? new Set(list.map((row) => row.id)) : null;
    schedule(ok, changed);
  }
  function schedule(ok, changed) {
    if (!end) return;
    if (Date.now() >= end) return stop();
    if (!notify(settings.alerts, changed, ok)) {
      report("Notifications unavailable. Check browser permissions.");
      return stop();
    }
    if (!ok) return stop();
    timer = setTimeout(refresh, delay);
  }
  void refresh();
  return { start, stop, refresh };
}

function notify(rule, changed, ok) {
  if (ok ? !changed || rule === "Storage problems" : rule === "New sessions")
    return true;
  try {
    new Notification("OpenSesame relay", {
      body: ok
        ? "New sessions are available."
        : "Check the storage connection.",
      tag: "relay-status",
    });
    return true;
  } catch {
    return false;
  }
}
