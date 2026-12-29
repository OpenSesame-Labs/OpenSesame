const get = (id) => document.getElementById(id);
let selected, prune;
let timer = null,
  expiry,
  rows = [],
  index = 0,
  request = 0;
const play = get("play"),
  restart = get("restart"),
  events = get("events"),
  sessions = get("sessions");
function playbackKey(playing) {
  const label = playing ? "Pause" : "Play";
  play.title = label;
  play.setAttribute("aria-label", label);
  play
    .querySelector("path")
    .setAttribute("d", playing ? "M8 4v16M16 4v16" : "M6 4l13 8-13 8z");
}
function pause() {
  clearTimeout(timer);
  timer = null;
  playbackKey(false);
}
function reset() {
  pause();
  selected = undefined;
  sessions
    .querySelector('[aria-pressed="true"]')
    ?.setAttribute("aria-pressed", "false");
  clearTimeout(expiry);
  rows = [];
  index = 0;
  request++;
  play.disabled = restart.disabled = true;
  events.replaceChildren();
  get("summary").textContent = "";
  get("title").textContent = "Select a session";
}
function step() {
  if (index === rows.length) {
    pause();
    return;
  }
  const gap = rows[index].elapsed - (rows[index - 1]?.elapsed ?? 0);
  timer = setTimeout(
    () => {
      events.querySelector("[aria-current]")?.removeAttribute("aria-current");
      const line = events.children[index++];
      line.setAttribute("aria-current", "true");
      line.scrollIntoView({ block: "nearest" });
      step();
    },
    Math.min(2000, gap) / Number(get("speed").value),
  );
}
play.onclick = () => {
  if (timer !== null) return pause();
  if (index === rows.length) index = 0;
  playbackKey(true);
  step();
};
restart.onclick = () => {
  pause();
  index = 0;
  play.click();
};
async function load(store, options) {
  const response = await fetch(`/api/replays?store=${store}`, {
    ...options,
    cache: "no-store",
  });
  if (!response.ok) throw Error("Unavailable");
  return response.json();
}
async function select(item, button) {
  reset();
  selected = item.id;
  const seq = request;
  for (const b of sessions.children)
    b.setAttribute("aria-pressed", String(b === button));
  get("title").textContent = "Loading…";
  try {
    const data = await load(item.store, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id }),
    });
    if (request !== seq) return;
    if (!data.length || item.start + 1800000 <= Date.now()) {
      get("title").textContent = "Session expired";
      return;
    }
    rows = data;
    expiry = setTimeout(reset, item.start + 1800000 - Date.now());
    get("title").textContent = new Date(item.start).toLocaleString();
    const errors = rows.filter((e) =>
      ["error", "rejection"].includes(e.action),
    ).length;
    get("summary").textContent =
      `${rows.length} events · ${errors} errors · ${rows.filter((e) => e.action === "slow").length} slow tasks`;
    for (const row of rows) {
      const li = document.createElement("li");
      for (const value of [
        `+${(row.elapsed / 1000).toFixed(1)}s`,
        row.screen,
        row.action + (row.ready === undefined ? "" : ` · ready ${row.ready}ms`),
      ]) {
        const cell = document.createElement("span");
        cell.textContent = value;
        li.append(cell);
      }
      events.append(li);
    }
    play.disabled = restart.disabled = false;
  } catch {
    if (seq === request)
      get("title").textContent = "Unable to load this session";
  }
}
export function showSessions(list, preserve) {
  if (!preserve || !list?.some((item) => item.id === selected)) reset();
  clearTimeout(prune);
  sessions.replaceChildren();
  if (!list) {
    sessions.textContent = "No sessions to display. Check storage above.";
    return;
  }
  sessions.textContent = list.length ? "" : "No recent sessions";
  if (list.length) {
    const lifetime = 1800000;
    const oldest = Math.min(...list.map((item) => item.start));
    prune = setTimeout(
      () => {
        showSessions(
          list.filter((item) => item.start + lifetime > Date.now()),
          true,
        );
      },
      Math.max(0, oldest + lifetime - Date.now()),
    );
  }
  for (const item of list) {
    const b = document.createElement("button");
    b.textContent = new Date(item.start).toLocaleTimeString();
    const id = document.createElement("code");
    id.textContent = item.id;
    b.append(id);
    b.setAttribute("aria-pressed", String(item.id === selected));
    b.onclick = () => select(item, b);
    sessions.append(b);
  }
}
