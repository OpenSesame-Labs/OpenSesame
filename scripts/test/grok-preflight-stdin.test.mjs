import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  envFor,
  mockBin,
  originalToken,
  root,
  workspace,
  writeToken,
} from "./grok-preflight-fixtures.mjs";

// grok runs as a background job without job control, so bash would hand it
// /dev/null as stdin. The sync lib must reattach the caller's stdin so a
// piped, file-redirected, or tty prompt still reaches grok (`grok -`,
// --prompt-file, interactive context).
const promptText = "prompt from stdin\nsecond line\n";

function catGrokBin(dir) {
  return mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
cat > "$STDIN_CAPTURE"
echo grok-ok
exit 0
`,
  });
}

test("grok-headless forwards piped stdin to grok", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const capture = join(dir.tmp, "stdin-pipe");
  const result = spawnSync(
    "bash",
    ["-c", 'printf "%s" "$PROMPT" | bash scripts/dev/grok-headless.sh -'],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env: envFor(dir, {
        PATH: catGrokBin(dir),
        OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
        PROMPT: promptText,
        STDIN_CAPTURE: capture,
      }),
    },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /grok-ok/);
  assert.equal(readFileSync(capture, "utf8"), promptText);
});

test("grok-headless forwards file-redirected stdin to grok", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const promptFile = join(dir.tmp, "prompt.txt");
  writeFileSync(promptFile, promptText);
  const capture = join(dir.tmp, "stdin-file");
  const result = spawnSync(
    "bash",
    ["-c", 'bash scripts/dev/grok-headless.sh - < "$PROMPT_FILE"'],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env: envFor(dir, {
        PATH: catGrokBin(dir),
        OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
        PROMPT_FILE: promptFile,
        STDIN_CAPTURE: capture,
      }),
    },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /grok-ok/);
  assert.equal(readFileSync(capture, "utf8"), promptText);
});

test("grok-headless still starts grok when stdin is closed", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const marker = join(dir.tmp, "grok-started");
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: '#!/bin/bash\nprintf started > "$MARKER"\necho grok-ok\nexit 0\n',
  });
  const result = spawnSync(
    "bash",
    ["-c", "exec 0<&-; bash scripts/dev/grok-headless.sh models"],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env: envFor(dir, {
        PATH: path,
        OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
        MARKER: marker,
      }),
    },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /grok-ok/);
  assert.equal(existsSync(marker), true);
});
