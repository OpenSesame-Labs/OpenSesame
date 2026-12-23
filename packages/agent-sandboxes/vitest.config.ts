import { configDefaults, defineConfig } from "vitest/config";

// A Boat key on this machine would replace the registration flow under test.
for (const name of ["BOAT_API_KEY", "BOAT_API_TOKEN"])
  Reflect.deleteProperty(process.env, name);

export default defineConfig({
  test: {
    // The Boat relay fixtures bind the same fixed loopback port.
    fileParallelism: false,
    // Playwright runs these (test:e2e). Excluded here, not on the command line,
    // so a run that loads this package as a project skips them too.
    exclude: [...configDefaults.exclude, "e2e/**"],
  },
});
