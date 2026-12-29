import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const intake = process.argv[2] === "events";
if (!intake && process.argv[2] !== "replays")
  throw Error("Select events or replays");
const files = [];
function add(file, data) {
  files.push({ file, data, encoding: "utf-8" });
}
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
add(
  "package.json",
  JSON.stringify({ private: true, type: "module", engines: { node: "24.x" } }),
);
add("lib/supabase.mjs", read("supabase.mjs"));
add("lib/storage.mjs", read("storage.mjs"));
const boundary = "@opensesame/pages/server/json-boundary.mjs";
add("lib/json-boundary.mjs", read(import.meta.resolve(boundary)));
const route = intake ? "events" : "replays";
add(`api/${route}.js`, `export {default} from "../lib/${route}.mjs";`);
add(
  `lib/${route}.mjs`,
  read(`${route}.mjs`).replace(boundary, "./json-boundary.mjs"),
);
if (intake) {
  add("public/robots.txt", "User-agent: *\nDisallow: /\n");
} else {
  const css = read(
    import.meta.resolve("@opensesame/integration-ui/providers.css"),
  );
  add(
    "public/index.html",
    read("index.html").replace("/* provider grid */", css),
  );
  const { build } = await import("vite");
  const bundle = await build({
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: "silent",
    build: {
      write: false,
      rolldownOptions: {
        input: fileURLToPath(new URL("dashboard.jsx", import.meta.url)),
        output: { codeSplitting: false },
      },
    },
  });
  add("public/viewer.js", bundle.output[0].code);
}
add(
  "vercel.json",
  JSON.stringify({
    regions: ["iad1"],
    rewrites: intake ? [{ source: "/events", destination: "/api/events" }] : [],
    headers: [
      {
        source: "/(.*)",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex" },
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          },
        ],
      },
    ],
  }),
);
process.stdout.write(JSON.stringify(files));
