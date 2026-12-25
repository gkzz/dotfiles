import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";

import { dockerTestEnv } from "./helpers/docker.js";
import { repositoryRoot } from "./helpers/process.js";

const check = spawnSync("bash", [path.join(repositoryRoot, "setup/docker.sh"), "--check"], {
  encoding: "utf8",
  env: { ...process.env },
});
assert.equal(check.status, 0, check.stderr || check.error?.message);

const hooksPath = path.join(repositoryRoot, "git/hooks");
const { privateKey: testKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
});

const cases = [
  { name: "accepts clean staged content" },
  { name: "rejects a staged private key", stagedKey: true },
  {
    name: "rejects a staged private key in a path with brackets",
    file: "nested/[param].txt",
    stagedKey: true,
  },
  {
    name: "rejects a staged private key despite HOME and repository ignores",
    file: "nested/content.txt",
    stagedKey: true,
    ignoreFiles: true,
  },
  { name: "accepts clean staged content with an unstaged key", unstagedKey: true },
];

for (const scenario of cases) {
  it(scenario.name, (context) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-hook-docker."));
    context.after(() => rmSync(root, { recursive: true, force: true }));
    const home = path.join(root, "home");
    const repository = path.join(root, "repository");
    mkdirSync(home);
    mkdirSync(path.join(repository, "nested"), { recursive: true });
    const env = dockerTestEnv(home);

    function git(args, expectedStatus = 0) {
      const result = spawnSync("git", args, {
        cwd: repository,
        env,
        encoding: "utf8",
        timeout: 120_000,
      });
      assert.ifError(result.error);
      const output = result.stdout + result.stderr;
      assert.equal(result.status, expectedStatus, output);
      return output;
    }

    git(["init", "--quiet"]);
    git(["config", "user.name", "Test User"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "commit.gpgsign", "false"]);

    if (scenario.ignoreFiles) {
      writeFileSync(path.join(home, ".secretlintignore"), "nested/**\n");
      writeFileSync(path.join(repository, ".secretlintignore"), "nested/**\n");
      writeFileSync(path.join(repository, "nested/.secretlintignore"), "*.txt\n");
      git(["add", "--", ".secretlintignore", "nested/.secretlintignore"]);
    }

    const file = scenario.file ?? "content.txt";
    const filePath = path.join(repository, file);
    writeFileSync(filePath, scenario.stagedKey ? testKey : "clean content\n");
    git(["--literal-pathspecs", "add", "--", file]);
    if (scenario.unstagedKey) writeFileSync(filePath, testKey);

    const output = git(
      ["-c", `core.hooksPath=${hooksPath}`, "commit", "--quiet", "-m", "fixture"],
      scenario.stagedKey ? 1 : 0,
    );
    assert.match(output, /pre-commit: checking staged files with secretlint/);
    if (scenario.stagedKey) {
      assert.ok(output.includes(file), output);
      assert.match(output, /@secretlint\/secretlint-rule-privatekey/);
    }
  });
}
