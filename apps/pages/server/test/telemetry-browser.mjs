import assert from "node:assert/strict";
export async function interceptReports(page, origin, store) {
  await page.route("https://relay.example/events", (route) => {
    const request = route.request();
    if (request.method() === "POST")
      assert.ok(store.record(request.postDataJSON()));
    return route.fulfill({
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "Content-Type",
      },
    });
  });
}
