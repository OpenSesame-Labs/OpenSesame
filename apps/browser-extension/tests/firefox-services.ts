import { spawn } from "node:child_process";
import { once } from "node:events";
import { resetFixture } from "./reset-fixture";

type Fixture = Awaited<ReturnType<typeof resetFixture>>;
function singleRecovery(row: ReturnType<Fixture["status"]>) {
  return (
    "requests" in row &&
    row.requests === 1 &&
    "redemptions" in row &&
    row.redemptions === 1 &&
    "accountViews" in row &&
    row.accountViews === 1 &&
    "emails" in row &&
    row.emails === 1
  );
}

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
    await Promise.race([
      exit,
      fixture.waitForFinish(40000),
      fixture.waitForDenial(40000),
    ]).catch((error) => {
      if (error.name !== "AbortError") throw error;
    });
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
      singleRecovery(row);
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
