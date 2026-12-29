// Invoked by the ignored Rust test pages_extension_roundtrip, which owns
// the test operator, the temporary sealed store and the loopback listener.
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { openLogin } from "./harness/pages.mjs";
import {
  WORDS,
  openPopup,
  pressFill,
  switchOnAndPair,
  waitMark,
} from "./harness/popup.mjs";
import { startSession } from "./harness/session.mjs";

// Synthetic records. The login uses the RFC 6238 test seed.
const digest = (value) => createHash("sha256").update(value).digest("hex");
const existingPassword = "Existing-fixture-6Z!";
const standalonePassword = "Standalone-fixture-8X!";
const card = {
  cardholder: "Casey Example",
  expMonth: "09",
  expYear: "2032",
  code: "123",
};
const number = "4111111111111111";
// Independent RFC 6238 calculation. Admit a rollover only if it happened
// between pressing the approved Fill button and reading the field.
function validCode(name, actual, start, end) {
  const key =
    name === "Existing"
      ? Buffer.from("12345678901234567890")
      : Buffer.from("48656c6c6f21deadbeef", "hex");
  for (
    let tick = Math.floor(start / 30000);
    tick <= Math.floor(end / 30000);
    tick++
  ) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(tick));
    const mac = createHmac("sha1", key).update(counter).digest();
    const value = (mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1000000;
    if (actual === String(value).padStart(6, "0")) return true;
  }
  return false;
}

function checks(host, generated) {
  const users =
    host === "app.test"
      ? ["Fresh", "Existing"]
      : ["Fresh", "Existing", "Scoped"];
  const passwords = [...users, "Standalone"];
  const codes = ["Authenticator", "Existing"];
  const results = [];
  for (const name of users)
    results.push([
      "user",
      "username",
      users,
      name,
      (value) => value === name.toLowerCase(),
    ]);
  for (const name of passwords)
    results.push([
      "pass",
      "password",
      passwords,
      name,
      (value) => {
        if (name === "Existing") return value === existingPassword;
        if (name === "Standalone") return value === standalonePassword;
        return digest(value) === generated[name];
      },
    ]);
  for (const name of codes)
    results.push([
      "otp",
      "one_time_code",
      codes,
      name,
      (...args) => validCode(name, ...args),
    ]);
  for (const [id, field, expected] of [
    ["holder", "cc_name", card.cardholder],
    ["number", "cc_number", number],
    ["month", "cc_exp_month", card.expMonth],
    ["year", "cc_exp_year", card.expYear],
    ["expiry", "cc_exp", "09/2032"],
    ["csc", "cc_csc", card.code],
  ])
    results.push([
      id,
      field,
      ["Payment"],
      "Payment",
      (value) => value === expected,
    ]);
  return results;
}

function approvalFor(session, host, operator) {
  return async (reference = null, field = null) => {
    const pending = (await operator("requests")).filter((r) => !r.approved);
    assert.equal(pending.length, 1);
    const [request] = pending;
    assert.equal(request.extension_origin, `chrome-extension://${session.id}`);
    assert.equal(request.origin, session.sites.origin(host));
    assert.equal(request.reference, reference);
    assert.equal(request.field, field);
    await operator("authorize", { id: request.id });
  };
}
function operatorFor(token) {
  return async (route, body) => {
    const response = await fetch(`http://127.0.0.1:18790/v1/fill/${route}`, {
      method: body ? "POST" : "GET",
      redirect: "error",
      headers: {
        "x-opensesame-operator": token,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    assert.ok(response.ok, `${route} ${response.status}`);
    if (route === "requests") return (await response.json()).requests;
  };
}
function take(key) {
  const value = process.env[key];
  assert.ok(value);
  Reflect.deleteProperty(process.env, key);
  return value;
}
async function checkEmpty(page, except = null) {
  const filled = await page
    .locator("input")
    .evaluateAll((inputs) =>
      inputs.filter((el) => el.value).map((el) => el.id),
    );
  assert.deepEqual(filled, except ? [except] : []);
}
async function extension() {
  const generated = JSON.parse(take("E2E_GENERATED_DIGESTS"));
  let nextFill = 0;
  const operator = operatorFor(take("E2E_OPERATOR"));
  const session = await startSession({
    externalDaemon: {
      state: { requireApproval: true },
      approve: (code) => operator("pair/approve", { code }),
      close: async () => {},
    },
  });
  try {
    for (const host of ["app.test", "cart.shop.test"]) {
      const page = await openLogin(session, "/checkout", {
        host,
        focus: "#pass",
      });
      const approve = approvalFor(session, host, operator);
      let popup = await openPopup(session, page);
      if (host === "app.test") await switchOnAndPair(session, popup);
      else {
        await popup.click("#site");
        await waitMark(popup, WORDS.approval);
      }
      await approve();
      await popup.close();
      for (const [id, field, expected, name, verify] of checks(
        host,
        generated,
      )) {
        // Opening the popup and both Fill clicks each check names. Space
        // cases to respect the daemon's one-lookup-per-second budget.
        const delay = nextFill - Date.now();
        if (delay > 0)
          await new Promise((resolve) => setTimeout(resolve, delay));
        nextFill = Date.now() + 3300;
        const target = page.locator(`#${id}`);
        await target.focus();
        popup = await openPopup(session, page);
        await waitMark(popup, WORDS.ready);
        const refs = await popup.evaluate(() =>
          [...document.querySelectorAll("#refs input")].map((el) => el.value),
        );
        assert.deepEqual(refs.sort(), [...expected].sort());
        if (refs.length > 1) await popup.click(`input[value="${name}"]`);
        assert.deepEqual(await pressFill(popup), {
          outcome: "approval_required",
        });
        await checkEmpty(page);
        await approve(name, field);
        const start = Date.now();
        const pepper = field === "password" && name === "Fresh";
        assert.deepEqual(await pressFill(popup), {
          outcome: pepper ? "pepper_next" : "filled",
        });
        if (pepper)
          await waitMark(popup, "Filled. Type your part of the password now");
        assert.ok(
          verify(await target.inputValue(), start, Date.now()),
          `${name} ${field} did not match the fixture`,
        );
        await checkEmpty(page, id);
        await popup.close();
        await target.clear();
      }
      await page.close();
    }
  } finally {
    await session.close();
  }
}

await extension();
