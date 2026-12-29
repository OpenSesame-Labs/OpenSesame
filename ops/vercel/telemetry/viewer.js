const get = (id) => document.getElementById(id);
let timer = null,
  expiry,
  rows = [],
  index = 0,
  request = 0;
const play = get("play"),
  restart = get("restart"),
  events = get("events"),
  sessions = get("sessions");
function pause() {
  clearTimeout(timer);
  timer = null;
  play.textContent = "Play";
}
function reset() {
  pause();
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
  play.textContent = "Pause";
  step();
};
restart.onclick = () => {
  pause();
  index = 0;
  play.click();
};
async function load(options) {
  const response = await fetch("/api/replays", {
    ...options,
    cache: "no-store",
  });
  if (!response.ok) throw Error("Unavailable");
  return response.json();
}
async function select(item, button) {
  reset();
  const seq = request;
  for (const b of sessions.children)
    b.setAttribute("aria-pressed", String(b === button));
  get("title").textContent = "Loading…";
  try {
    const data = await load({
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
    expiry = setTimeout(refresh, item.start + 1800000 - Date.now());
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
async function refresh() {
  reset();
  const seq = request;
  sessions.textContent = "Loading…";
  try {
    const list = await load();
    if (request !== seq) return;
    sessions.textContent = list.length ? "" : "No recent sessions";
    for (const item of list) {
      const b = document.createElement("button");
      b.textContent = new Date(item.start).toLocaleTimeString();
      const id = document.createElement("code");
      id.textContent = item.id;
      b.append(id);
      b.onclick = () => select(item, b);
      sessions.append(b);
    }
  } catch {
    if (request === seq)
      sessions.textContent = "Storage unavailable or sign-in required.";
  }
}
get("refresh").onclick = refresh;
refresh();
