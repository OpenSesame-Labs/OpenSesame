import { chooseType, listedTypes } from "./editor-type.mjs";

/** Exercise native Tab order across native and manifest-defined forms. */
export async function checkEditorTabOrder(page, check) {
  await page.getByRole("link", { name: "New item", exact: true }).click();
  await page.getByLabel("Type", { exact: true }).waitFor({ state: "visible" });
  const kinds = await listedTypes(page);
  if (kinds.length === 0) throw new Error("No item types were checked");
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  for (const kind of kinds) {
    await page.getByRole("link", { name: "New item", exact: true }).click();
    if (kind !== "account") await chooseType(page, kind);
    const form = page.locator("form.editor");
    if (kind === "account") {
      // An authenticator is a login method: the + beside "Login methods"
      // offers it, and the new block takes focus on its field.
      await form
        .getByRole("button", { name: "Add login method", exact: true })
        .click();
      await form
        .getByRole("button", { name: "Authenticator", exact: true })
        .click();
      check(
        await form
          .getByLabel("Authenticator secret", { exact: true })
          .evaluate((node) => node === document.activeElement),
        "Add login method › Authenticator reveals and focuses its field",
      );
      for (const [command, label] of [
        ["Add notes", "Notes"],
        ["Add custom field", "Field name"],
      ]) {
        check(
          (await form.getByLabel(label, { exact: true }).count()) === 0,
          `${label} is absent before its Add command`,
        );
        await form.getByRole("button", { name: command, exact: true }).click();
        await form
          .getByLabel(label, { exact: true })
          .waitFor({ state: "visible" });
        check(
          await form
            .getByLabel(label, { exact: true })
            .evaluate((node) => node === document.activeElement),
          `${command} reveals and focuses its field`,
        );
      }
    }
    await form.getByLabel("Folder", { exact: true }).focus();
    const controls = form.locator(
      "input:visible, select:visible, textarea:visible, summary:visible, button:enabled:visible, a[href]:visible",
    );
    const count = await controls.count();
    check(
      (await controls.first().getAttribute("aria-label")) === "Folder",
      `${kind}: folder starts the title before the name`,
    );
    // A new item ends Save, "Save and add another" (#3020), Cancel.
    check(
      (await controls.nth(count - 3).getAttribute("type")) === "submit" &&
        (await controls.nth(count - 2).getAttribute("aria-label")) ===
          "Save and add another",
      `${kind}: save follows all fields, then save and add another`,
    );
    check(
      (await controls.last().getAttribute("aria-label")) === "Cancel",
      `${kind}: cancel ends the form`,
    );
    check(
      (await form.locator("[tabindex]").count()) === 0,
      `${kind}: no artificial tab ordering`,
    );
    for (let index = 0; index < count; index += 1) {
      check(
        await controls
          .nth(index)
          .evaluate((node) => node === document.activeElement),
        `${kind}: Tab reaches control ${index + 1} in document order`,
      );
      await page.keyboard.press("Tab");
    }
    check(
      !(await form.evaluate((node) => node.contains(document.activeElement))),
      `${kind}: Tab leaves after cancel`,
    );
    await form.getByRole("link", { name: "Cancel", exact: true }).click();
  }
}
