(async () => {
  const spec = await (
    await fetch(`${globalThis.fixtureOrigin}/current`)
  ).json();
  const signal = async (result) =>
    fetch(`${globalThis.fixtureOrigin}/result`, {
      method: "POST",
      body: JSON.stringify(result),
    });
  const review = document.querySelector("#route-review");
  const wait = async (text) => {
    for (let i = 0; i < 90; i++) {
      if (review.innerText.includes(text)) return;
      await new Promise((r) => setTimeout(r, 60));
    }
    throw Error(review.innerText || "timeout");
  };
  const click = (label) => {
    const button = [...document.querySelectorAll("button")].find((b) =>
      (b.getAttribute("aria-label") ?? b.textContent).startsWith(label),
    );
    if (!button) throw Error(`missing ${label}`);
    button.click();
  };
  try {
    if (spec.done) return;
    const field = document.querySelector("input[name=start]");
    field.value = spec.url;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    click("Check route");
    if (spec.phase === "change") {
      await wait("needs your help");
      click("Reader desk");
    }
    if (spec.phase === "cold" || spec.phase === "change") {
      await wait("Remember this route");
      click("Confirm and save");
    }
    if (spec.phase === "challenge") await wait("Stopped");
    else {
      await wait("Open sign-in page");
      if (review.querySelector("a").href !== spec.goal)
        throw Error("destination");
      if (!/Route saved|Saved route checked/.test(review.innerText))
        throw Error("storage");
    }
    const steps = [...document.querySelectorAll("#route-history li")].map(
      (item) => item.textContent.split(" → ")[0],
    );
    await signal({ steps, phase: spec.phase });
    location.reload();
  } catch (err) {
    await signal({ error: err.message });
  }
})();
