import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { resetFixture } from "./reset-fixture";

async function check(idCase: number) {
  const fixture = await resetFixture(idCase);
  const { standard, base, origin, recover, initial, times } = fixture;
  if (!standard || !recover) throw Error("Expected local service");
  const child = spawn(
    process.env.AUTH_PYTHON ?? "python3",
    ["tests/firefox-install.py"],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const exit = once(child, "exit");
  try {
    child.stdin.write(
      `${JSON.stringify({
        base,
        forgot: recover.forgot,
        profile: {
          origin,
          username: "person@example.test",
          password: initial,
          loginUrl: standard.login,
          accountUrl: standard.account,
          changeUrl: standard.change,
        },
      })}\n`,
    );
    const deadline = Date.now() + 40000;
    while (
      child.exitCode === null &&
      Date.now() < deadline &&
      !fixture.status().failure &&
      fixture.status().seq !== fixture.total &&
      !times.privateDenied
    )
      await delay(20);
    const ms = Date.now() - (times.begin ?? Date.now());
    const tokenInvalid = await recover.audit();
    const row = fixture.status();
    const ok =
      tokenInvalid &&
      row.seq === fixture.total &&
      !row.failure &&
      row.changed &&
      row.logins === 1 &&
      row.attempts === 1 &&
      row.submissions === 1 &&
      "requests" in row &&
      row.requests === 1 &&
      "redemptions" in row &&
      row.redemptions === 1 &&
      "accountViews" in row &&
      row.accountViews === 1 &&
      "emails" in row &&
      row.emails === 1;
    console.log(
      JSON.stringify({
        idCase,
        browser: "Firefox",
        ok,
        ms,
        tokenInvalid,
        events: Object.keys(times),
        ...row,
      }),
    );
    if (!ok) process.exitCode = 1;
  } finally {
    child.stdin.end();
    await exit;
    await fixture.close();
  }
}
(async () => {
  for (const id of process.argv.slice(2)) await check(Number(id));
})();
