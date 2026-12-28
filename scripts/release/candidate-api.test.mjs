import assert from "node:assert/strict";
import test from "node:test";
import { GitHub } from "./lib/candidate-api.mjs";

const ctx = { repository: "owner/repo", token: "test" };
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const refused = (status) => ({ ok: false, status });

function answers(...list) {
  const urls = [];
  const fetcher = async (url) => {
    urls.push(new URL(url));
    const answer = list[Math.min(urls.length, list.length) - 1];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { urls, api: new GitHub(ctx, fetcher, 0) };
}

test("a job list is read in pages GitHub can build in time, and read whole", async () => {
  const jobs = Array.from({ length: 76 }, (_, id) => ({ id }));
  const sizes = [];
  const api = new GitHub(ctx, async (url) => {
    const query = new URL(url).searchParams;
    const size = Number(query.get("per_page"));
    const start = (Number(query.get("page")) - 1) * size;
    sizes.push(size);
    return ok({ jobs: jobs.slice(start, start + size) });
  });
  assert.deepEqual(await api.jobs("1", "3"), jobs);
  assert.deepEqual(sizes, [30, 30, 30]);
});

test("a gateway error or a dropped connection is read again", async () => {
  const { api, urls } = answers(
    refused(502),
    new TypeError("terminated"),
    ok({ id: 1 }),
  );
  assert.deepEqual(await api.get("/releases"), { id: 1 });
  assert.equal(urls.length, 3);
});

test("a lasting gateway error still fails", async () => {
  const { api, urls } = answers(refused(502));
  await assert.rejects(api.get("/releases"), /failed \(502\): \/releases/);
  assert.equal(urls.length, 3);
});

test("a refusal is not tried again", async () => {
  for (const status of [401, 403, 404, 500]) {
    const { api, urls } = answers(refused(status), ok({}));
    await assert.rejects(api.get("/releases"), new RegExp(`\\(${status}\\)`));
    assert.equal(urls.length, 1);
  }
});
