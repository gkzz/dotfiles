import assert from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { run, assertExit, repositoryRoot } from "./helpers/process.js";

function managedSymlinks() {
  const config = readFileSync(path.join(repositoryRoot, "mise.toml"), "utf8");
  return [...config.matchAll(/^"(~\/[^"]+)" = \{ source = "([^"]+)", mode = "symlink" \}$/gm)]
    .map(([, destination, source]) => ({ destination, source }));
}

test("make finds mise using its configured PATH, including paths with spaces", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-make-"));
  try {
    const bin = path.join(root, "brew bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "mise"), '#!/bin/sh\nprintf "%s\\n" "$MISE_CONFIG_FILE" "$@"\n', { mode: 0o755 });
    const result = run("make", ["install", `PATH=${bin}:/usr/bin:/bin`]);
    assertExit(result, 0, "make install with mise outside the inherited PATH");
    assert.match(result.stdout, /mise-operations\.toml\nrun\ndotfiles:install\n/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("make explains how to install missing mise while help remains available", () => {
  const options = { env: { ...process.env, MISE: "" } };
  const result = run("make", ["install", "MISE="], options);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /mise was not found; run make setup first/);
  assertExit(run("make", ["help", "MISE="], options), 0, "help without mise");
});

test("install requires an absent or matching ~/.dotfiles link", (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), "checkout test "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const link = path.join(home, ".dotfiles");
  const active = path.join(home, "daily checkout");
  mkdirSync(active);
  const check = (checkout) =>
    run("bash", ["setup/check-checkout.sh", "install"], {
      env: { HOME: home, DOTFILES: checkout },
    });

  assertExit(check(active), 0, "first install");
  symlinkSync("daily checkout", link);
  assertExit(check(active), 0, "same checkout via relative link");
  assertExit(check(home), 1, "other checkout");
  rmSync(active, { recursive: true });
  assertExit(check(home), 1, "broken link");
  rmSync(link);
  writeFileSync(link, "unmanaged");
  assertExit(check(home), 1, "unmanaged regular file");
  rmSync(link);
  mkdirSync(link);
  assertExit(check(link), 1, "unmanaged directory");
});

test("install rejects a conflicting link for every mise-managed symlink", (t) => {
  const entries = managedSymlinks();
  assert.ok(entries.some(({ destination }) => destination === "~/.bashrc"));
  for (const { destination, source } of entries) {
    const home = mkdtempSync(path.join(os.tmpdir(), "managed link "));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const managed = path.join(home, destination.slice(2));
    const sourcePath = path.join(repositoryRoot, source);
    const wrong = path.join(home, "different checkout");
    mkdirSync(path.dirname(managed), { recursive: true });
    symlinkSync(wrong, managed);

    const check = () =>
      run("bash", ["setup/check-checkout.sh", "install"], {
        env: { HOME: home, DOTFILES: repositoryRoot },
      });
    assertExit(check(), 1, "broken link: " + destination);
    mkdirSync(wrong);
    assertExit(check(), 1, "other checkout: " + destination);

    rmSync(managed);
    symlinkSync(sourcePath, managed);
    assertExit(check(), 0, destination);
  }
});

for (const [target, expected] of [
  ["install-apply", "--yes"],
  ["uninstall-apply", "dotfiles unapply --yes"],
]) {
  test(`make ${target} checks the checkout before bootstrap`, (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-apply-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const home = path.join(root, "home");
    const link = path.join(home, ".dotfiles");
    const log = path.join(home, "bootstrap.log");
    mkdirSync(home);
    mkdirSync(path.join(root, "setup"));
    for (const file of ["Makefile", "setup/check-checkout.sh"]) {
      copyFileSync(path.join(repositoryRoot, file), path.join(root, file));
    }

    // Keep the real make and mise task dispatch, replacing only bootstrap.
    const config = readFileSync(path.join(repositoryRoot, "mise-operations.toml"), "utf8");
    writeFileSync(
      path.join(root, "mise-operations.toml"),
      config.replaceAll("mise bootstrap ", "bash record-bootstrap.sh "),
    );
    writeFileSync(path.join(root, "record-bootstrap.sh"), 'echo "$*" >> "$HOME/bootstrap.log"\n');
    const invoke = () =>
      run("make", [target], {
        cwd: root,
        env: {
          HOME: home,
          PATH: process.env.PATH,
          MISE_OFFLINE: "1",
          MISE_RAW: "1",
        },
      });

    const expectBlocked = () => {
      const blocked = invoke();
      assert.notEqual(blocked.status, 0);
      assert.ok(blocked.stderr.includes(`Refusing to run ${target}:`), blocked.stderr);
      assert.equal(existsSync(log), false);
    };

    if (target === "uninstall-apply") {
      expectBlocked();
    } else {
      const bashrc = path.join(home, ".bashrc");
      writeFileSync(bashrc, "# existing shell config");
      assertExit(invoke(), 0, "first install");
      assert.equal(readFileSync(log, "utf8").trim(), expected);
      rmSync(log);
      rmSync(bashrc);
      const other = path.join(root, "different checkout");
      mkdirSync(other);
      writeFileSync(path.join(other, ".bashrc"), "");
      symlinkSync(path.join(other, ".bashrc"), bashrc);
      expectBlocked();
      rmSync(bashrc);
    }

    symlinkSync(home, link);
    expectBlocked();
    rmSync(link);
    symlinkSync(root, link);
    assertExit(invoke(), 0, target);
    assert.equal(readFileSync(log, "utf8").trim(), expected);
  });
}
