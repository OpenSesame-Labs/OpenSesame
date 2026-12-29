// Test copy only. Firefox restricts WebDriver on extension pages. Exercise
// setup controls from inside those pages, never on a site or inbox.
(async function setup(config) {
  const $ = (id) => document.getElementById(id);
  const wait = async (fn) => {
    for (let i = 0; i < 200; i++) {
      if (fn()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error("Setup timeout");
  };
  const signal = (stage) => fetch(`${config.base}/test/${stage}`);
  if ($("host")) {
    await signal("popup");
    await wait(() => !$("host").disabled);
    $("host").value = config.base;
    $("host").dispatchEvent(new Event("input"));
    $("save").click();
    await wait(() => $("save-hint").textContent === "Address saved.");
    location.assign("options.html");
    return;
  }
  await signal(
    (await browser.extension.isAllowedIncognitoAccess())
      ? "options"
      : "privateDenied",
  );
  $("token").value = "loopback-fixture";
  $("token-save").click();
  await wait(() => $("hint").textContent.includes("Session saved"));
  $("recovery-create").click();
  await wait(() => $("hint").textContent.includes("Recovery key pinned"));
  $("vault-app-url").value = config.base;
  $("vault-app-save").click();
  await wait(() => !$("vault-security-open").hidden);
  for (const [key, value] of Object.entries(config.profile))
    $("credential").elements.namedItem(key).value = value;
  $("credential").requestSubmit();
  await wait(() =>
    $("credentials").textContent.includes(config.profile.origin),
  );
  $("forgot-url").value = config.forgot;
  $("email-recovery").open = true;
  await new Promise((resolve) => setTimeout(resolve, 250));
  await signal("begin");
  $("request-reset").click();
  const action = (name) =>
    document.querySelector(
      `dialog[open][aria-label="${name}"] button:not(.secondary)`,
    );
  await wait(() => action("Site access"));
  action("Site access").click();
  await wait(() => action("Confirm reset"));
  const verdict = await signal("confirmation");
  if (verdict.ok && (await verdict.json()).confirmed)
    action("Confirm reset").click();
})(config);
