import { defineConfig } from "vitest/config";

// A Boat key on this machine would replace the registration flow under test.
for (const name of ["BOAT_API_KEY", "BOAT_API_TOKEN"])
  Reflect.deleteProperty(process.env, name);

export default defineConfig({
  test: {
    // The Boat relay fixtures bind the same fixed loopback port.
    fileParallelism: false,
  },
});
