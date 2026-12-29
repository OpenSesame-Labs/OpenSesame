// ADR 0212: reproducible kit archives and agreement with the standalone bridge.
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

const script = join(repoRootFromHere(), "scripts/release/kit-archive.sh");
const TEST_BUILD = "opensesame-surrogate-proxy-TEST-upstream-override";

// The script uses GNU tar's --sort, --mtime and --owner; macOS ships bsdtar.
const gnuTar = /GNU tar/.test(
  spawnSync("tar", ["--version"], { encoding: "utf8" }).stdout ?? "",
);

const env = { ...process.env, SOURCE_DATE_EPOCH: "1760000000" };
const target = "x86_64-unknown-linux-gnu";
const bridgeName = "opensesame-env-parse.mjs";

function workspace() {
  const work = mkdtempSync(join(tmpdir(), "kit-archive-"));
  onTestFinished(() => rmSync(work, { recursive: true, force: true }));
  return work;
}

function kit(bridgeText = "#!/usr/bin/env node\n") {
  const work = workspace();
  const bins = join(work, "bins");
  mkdirSync(bins);
  const put = (name, text) => {
    const path = join(bins, name);
    writeFileSync(path, text);
    chmodSync(path, 0o755);
  };
  put("opensesame", "stand-in for opensesame\n");
  put("opensesame-surrogate-proxy", "plugin_not_active\n");
  put(TEST_BUILD, "OPENSESAME_SURROGATE_TEST_UPSTREAM\n");
  const bridge = join(work, bridgeName);
  writeFileSync(bridge, bridgeText);

  function pack(out, umask) {
    const args = [script, "pack", "v0.1.0", target, bins, bridge, out];
    if (umask) args.unshift("-c", `umask ${umask} && exec "$0" "$@"`);
    return spawnSync("bash", args, { env, encoding: "utf8" });
  }
  return { work, put, bridge, pack };
}

describe.skipIf(!gnuTar)(
  gnuTar
    ? "kit-archive.sh"
    : "kit-archive.sh (skipped: tar here is not GNU tar, which the script needs)",
  () => {
    it("packs the same bytes twice, whatever the umask", () => {
      const { work, bridge, pack } = kit();
      const outs = ["022", "077"].map((umask) => {
        const out = join(work, `out-${umask}`);
        expect(pack(out, umask).status).toBe(0);
        writeFileSync(join(out, bridgeName), readFileSync(bridge));
        execFileSync("bash", [script, "sums", out], { env });
        return out;
      });
      const files = readdirSync(outs[0]).sort();
      expect(files).toEqual([
        "SHA256SUMS",
        "opensesame-env-parse.mjs",
        `opensesame-kit_v0.1.0_${target}.tar.gz`,
        `${TEST_BUILD}_v0.1.0_${target}.tar.gz`,
      ]);
      for (const file of files) {
        expect(readFileSync(join(outs[1], file))).toEqual(
          readFileSync(join(outs[0], file)),
        );
      }
      const listing = execFileSync(
        "tar",
        ["-tvzf", join(outs[0], `opensesame-kit_v0.1.0_${target}.tar.gz`)],
        { encoding: "utf8" },
      );
      expect(listing).toMatch(
        /^-rw-r--r-- 0\/0 .* opensesame-kit_v0\.1\.0_[^/]+\/opensesame-env-parse\.mjs$/m,
      );
      expect(listing).toMatch(
        /^-rwxr-xr-x 0\/0 .* opensesame-kit_v0\.1\.0_[^/]+\/opensesame$/m,
      );
      expect(listing).not.toContain(TEST_BUILD);
    });

    it("refuses a shipped plugin carrying the override, and a test build without it", () => {
      for (const [bin, content, message] of [
        [
          "opensesame-surrogate-proxy",
          "OPENSESAME_SURROGATE_TEST_UPSTREAM\n",
          "a test build is not shipped",
        ],
        [
          TEST_BUILD,
          "plugin_not_active\n",
          "it is not the upstream-override build",
        ],
      ]) {
        const { put, work, pack } = kit();
        put(bin, content);
        const result = pack(join(work, "refused"), "022");
        expect(result.status).toBe(2);
        expect(result.stderr).toContain(message);
      }
    });

    it.skipIf(
      process.platform !== "linux" || !["x64", "arm64"].includes(process.arch),
    )("smokes a kit when node is a version-manager shim", () => {
      const area = join(workspace(), "smoke");
      const targetArch = process.arch === "arm64" ? "aarch64" : "x86_64";
      const name = `opensesame-kit_v0.1.0_${targetArch}-unknown-linux-gnu`;
      const kit = join(area, name);
      const shim = join(area, "shim");
      mkdirSync(kit, { recursive: true });
      mkdirSync(shim);
      writeFileSync(
        join(shim, "mise"),
        [
          "#!/bin/sh",
          'if [ "${0##*/}" != node ]; then echo "shim invoked as mise" >&2; exit 1; fi',
          'exec "$REAL_NODE" "$@"',
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
      symlinkSync("mise", join(shim, "node"));
      writeFileSync(
        join(kit, "opensesame"),
        [
          "#!/bin/sh",
          '[ "$1" = --version ] && { echo "opensesame 0.1.0"; exit; }',
          'bridge="$(dirname "$0")/opensesame-env-parse.mjs"',
          'case "$(stat -c %a "$bridge")" in',
          "  644) ;;",
          '  666) echo "writable by others" >&2; exit 1 ;;',
          '  *) echo "unexpected bridge mode" >&2; exit 1 ;;',
          "esac",
          'exec "$OPENSESAME_NODE" "$bridge"',
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
      writeFileSync(
        join(kit, "opensesame-env-parse.mjs"),
        'console.log(JSON.stringify({ items: [{ key: "WORKOS_API_KEY" }] }));\n',
      );
      const archive = join(area, `${name}.tar.gz`);
      execFileSync("tar", ["-czf", archive, "-C", area, name]);
      const smoke = spawnSync(
        "bash",
        [join(repoRootFromHere(), "scripts/release/smoke-kit.sh"), archive],
        {
          cwd: area,
          env: {
            ...process.env,
            PATH: `${shim}:${process.env.PATH}`,
            REAL_NODE: process.execPath,
          },
          encoding: "utf8",
        },
      );
      expect({ status: smoke.status, stderr: smoke.stderr }).toEqual({
        status: 0,
        stderr: "",
      });
      expect(smoke.stdout).toContain("writable by others");
    });
  },
);

describe.skipIf(!gnuTar)("kit-archive.sh sums", () => {
  const source = "#!/usr/bin/env node\n// the bridge\n";
  function packForSums() {
    const { work, pack } = kit(source);
    const out = join(work, "out");
    const packed = pack(out);
    expect(packed.status, packed.stderr).toBe(0);
    return (standalone) => {
      writeFileSync(join(out, bridgeName), standalone);
      return spawnSync("bash", [script, "sums", out], {
        env,
        encoding: "utf8",
      });
    };
  }

  it("writes the sums when the bridge on its own is the one in the kit", () => {
    const sums = packForSums();
    const run = sums(source);
    expect({ status: run.status, err: run.stderr }).toEqual({
      status: 0,
      err: "",
    });
    expect(run.stdout).toContain("opensesame-env-parse.mjs");
  });

  it("refuses a bridge that is not the one inside the kit, naming both digests", () => {
    const sums = packForSums();
    // A previous checksum file must not conceal a changed bridge.
    expect(sums(source).status).toBe(0);
    const run = sums("// another bridge\n");
    expect(run.status).toBe(2);
    expect(run.stderr).toMatch(
      /opensesame-kit_v0\.1\.0_x86_64-unknown-linux-gnu\.tar\.gz holds an opensesame-env-parse\.mjs \([0-9a-f]{64}\) that is not the one on its own \([0-9a-f]{64}\)/,
    );
  });
});
