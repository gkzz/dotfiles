import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  cpSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

const repo = path.resolve(import.meta.dirname, "..");

function startShell({
  platform = "Linux",
  wsl = false,
  tools = true,
  localMise = true,
} = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-shell-"));
  try {
    const home = path.join(root, "home");
    const bin = path.join(root, "bin");
    const dotfiles = path.join(root, "dotfiles");
    for (const dir of [home, bin, `${home}/.local/bin`, `${dotfiles}/bash`])
      mkdirSync(dir, { recursive: true });
    writeFileSync(`${root}/osrelease`, wsl ? "microsoft" : "linux");
    const script = (file, body) =>
      writeFileSync(file, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    // Keep the dispatch and platform scripts intact apart from fixed host tool paths.
    for (const file of [
      ".bashrc",
      "bash/linux.bash",
      "bash/wsl.bash",
      "bash/mac.bash",
    ]) {
      let source = readFileSync(path.join(repo, file), "utf8");
      source = source
        .replaceAll("/proc/sys/kernel/osrelease", `${root}/osrelease`)
        .replaceAll("/home/linuxbrew/.linuxbrew/bin/brew", `${bin}/brew`)
        .replaceAll("/opt/homebrew/bin/brew", `${bin}/brew`)
        .replaceAll("/usr/local/bin/brew", `${bin}/brew`)
        .replaceAll("/usr/bin/dircolors", `${bin}/dircolors`)
        .replaceAll("/usr/bin/lesspipe", `${bin}/lesspipe`);
      writeFileSync(path.join(dotfiles, file), source);
    }
    // Retain PATH setup; omit unrelated completion and prompt dependencies on the host.
    writeFileSync(
      `${dotfiles}/bash/path.bash`,
      readFileSync(`${repo}/bash/path.bash`),
    );
    script(`${bin}/uname`, `echo '${platform}'`);
    script(`${bin}/grep`, '/usr/bin/grep "$@"');
    script(`${bin}/dirname`, '/usr/bin/dirname "$@"');
    if (tools) {
      script(
        `${bin}/brew`,
        'echo brew >> "$CALLS"; echo "export BREW_READY=1"',
      );
      script(
        localMise ? `${home}/.local/bin/mise` : `${bin}/mise`,
        'echo "mise:$*:brew=$BREW_READY" >> "$CALLS"; echo \'export PATH="$HOME/managed/bin:$PATH"\'',
      );
      mkdirSync(`${home}/managed/bin`, { recursive: true });
      script(`${home}/managed/bin/managed-tool`, "echo managed-ok");
      script(`${bin}/direnv`, 'echo "direnv:$*" >> "$CALLS"');
      script(`${bin}/dircolors`, 'echo dircolors >> "$CALLS"');
      script(`${bin}/lesspipe`, 'echo lesspipe >> "$CALLS"');
      // No real agent or key access is allowed by this fixture.
      script(`${bin}/ssh-agent`, 'echo ssh-agent >> "$CALLS"');
      script(`${bin}/ssh-add`, 'echo ssh-add >> "$CALLS"; exit 0');
      mkdirSync(`${home}/.ssh`);
    }
    writeFileSync(`${home}/.bashrc.local`, 'echo local >> "$CALLS"\n');
    const result = spawnSync(
      "/bin/bash",
      [
        "--noprofile",
        "--rcfile",
        `${dotfiles}/.bashrc`,
        "-ic",
        tools ? "managed-tool" : "echo shell-ok",
      ],
      {
        env: { HOME: home, PATH: bin, CALLS: `${root}/calls`, TERM: "dumb" },
        encoding: "utf8",
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const calls = readFileSync(`${root}/calls`, "utf8").trim().split("\n");
    return { calls, stdout: result.stdout };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// Check required ordering without coupling to incidental calls or SSH probe counts.
function assertToolInitialization(calls) {
  const required = [
    "brew",
    "mise:activate bash:brew=1",
    "direnv:hook bash",
    "local",
  ];
  let previous = -1;
  for (const call of required) {
    const index = calls.indexOf(call);
    assert.ok(
      index > previous,
      `${call} must follow ${required[required.indexOf(call) - 1] ?? "startup"}`,
    );
    assert.equal(
      calls.filter((entry) => entry === call).length,
      1,
      `${call} runs once`,
    );
    previous = index;
  }
}

describe("shell initialization", () => {
  describe("platform dispatch and tools", () => {
    for (const localMise of [true, false]) {
      it(`activates Linux tools with mise in ${localMise ? "HOME" : "PATH"}`, () => {
        const { calls, stdout } = startShell({ localMise });
        assertToolInitialization(calls);
        assert.ok(calls.includes("dircolors"));
        assert.ok(calls.includes("lesspipe"));
        assert.ok(!calls.includes("ssh-add"));
        assert.ok(!calls.includes("ssh-agent"));
        assert.equal(stdout.trim(), "managed-ok");
      });
    }

    it("initializes common WSL tools once before SSH and local settings", () => {
      const { calls, stdout } = startShell({ wsl: true });
      assertToolInitialization(calls);
      assert.ok(calls.indexOf("ssh-add") > calls.indexOf("direnv:hook bash"));
      assert.ok(calls.lastIndexOf("ssh-add") < calls.indexOf("local"));
      assert.equal(stdout.trim(), "managed-ok");
    });

    it("activates macOS tools without Linux or WSL initialization", () => {
      const { calls, stdout } = startShell({ platform: "Darwin" });
      assertToolInitialization(calls);
      for (const call of ["dircolors", "lesspipe", "ssh-add", "ssh-agent"])
        assert.ok(!calls.includes(call), call);
      assert.equal(stdout.trim(), "managed-ok");
    });
  });

  describe("optional tools are absent", () => {
    for (const options of [{}, { wsl: true }, { platform: "Darwin" }]) {
      it(`starts the shell and loads local settings: ${JSON.stringify(options)}`, () => {
        const { calls, stdout } = startShell({ ...options, tools: false });
        assert.deepEqual(calls, ["local"]);
        assert.equal(stdout.trim(), "shell-ok");
      });
    }
  });
});

function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "core.hooksPath",
      GIT_CONFIG_VALUE_0: "/dev/null",
      GIT_CONFIG_KEY_1: "commit.gpgsign",
      GIT_CONFIG_VALUE_1: "false",
    },
    ...options,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function createWorktreeFixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-worktree-"));
  const repo = path.join(root, "ghq", "github.com", "gkzz", "vee");
  const remote = path.join(root, "vee.git");
  const bin = path.join(root, "bin");
  const ghqArgsFile = path.join(root, "ghq-args");
  mkdirSync(path.dirname(repo), { recursive: true });
  mkdirSync(bin);
  runCommand("git", ["init", "--bare", "--initial-branch=main", remote]);
  runCommand("git", ["init", "--initial-branch=main", repo]);
  runCommand("git", ["-C", repo, "config", "user.name", "Test User"]);
  runCommand("git", ["-C", repo, "config", "user.email", "test@example.com"]);
  writeFileSync(path.join(repo, "README.md"), "fixture\n");
  runCommand("git", ["-C", repo, "add", "README.md"]);
  runCommand("git", ["-C", repo, "commit", "-m", "initial"]);
  runCommand("git", ["-C", repo, "remote", "add", "origin", remote]);
  runCommand("git", ["-C", repo, "push", "origin", "main"]);
  runCommand("git", ["-C", repo, "fetch", "origin"]);
  runCommand("git", ["-C", repo, "remote", "set-head", "origin", "main"]);
  const ghq = path.join(bin, "ghq");
  writeFileSync(
    ghq,
    '#!/bin/sh\nif [ -n "$GHQ_ARGS_FILE" ]; then printf "%s\\0" "$@" > "$GHQ_ARGS_FILE"; fi\nprintf "%s\\n" "$GHQ_MATCHES"\n',
    { mode: 0o755 },
  );
  return { root, repo, bin, ghqArgsFile };
}

function worktreeEnvironment({ bin, repo, matches = repo, ghqArgsFile }) {
  return {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    GHQ_MATCHES: matches,
    GHQ_ARGS_FILE: ghqArgsFile,
  };
}

function invokeWorktree(fixture, args = ["create", "vee"]) {
  const aliases = path.join(repo, "bash/aliases.bash");
  return spawnSync(
    "/bin/bash",
    ["--noprofile", "--norc", "-c", `. "${aliases}"; worktree "$@"; status=$?; printf 'cwd=%s\\n' "$PWD"; exit "$status"`, "worktree-test", ...args],
    {
      cwd: fixture.repo,
      env: worktreeEnvironment(fixture),
      encoding: "utf8",
    },
  );
}

function invokeWorktreeCli(fixture, args, cwd = fixture.repo) {
  const script = path.join(repo, "bin/worktree");
  return spawnSync(script, args, {
    cwd,
    env: worktreeEnvironment(fixture),
    encoding: "utf8",
  });
}

function createCleanupFixture(t, response = "MERGED\tfalse\tfeat/cleanup\tdeadbeef") {
  const fixture = createWorktreeFixture();
  t.after(() => rmSync(fixture.root, { recursive: true, force: true }));
  const target = `${fixture.repo}-cleanup`;
  runCommand("git", ["-C", fixture.repo, "remote", "set-url", "origin", "https://github.com/example/project.git"]);
  runCommand("git", ["-C", fixture.repo, "worktree", "add", "-b", "feat/cleanup", target, "origin/main"]);
  runCommand("git", ["-C", target, "commit", "--allow-empty", "-m", "cleanup branch"]);
  const sha = runCommand("git", ["-C", target, "rev-parse", "HEAD"]);
  const gh = path.join(fixture.bin, "gh");
  writeFileSync(gh, `#!/bin/sh
printf "%s\\0" "$@" > "$GH_ARGS_FILE"
set -e
case "$GH_ACTION" in
  tracked) printf 'changed\\n' > "$GH_TARGET/README.md" ;;
  untracked) printf 'added\\n' > "$GH_TARGET/untracked.txt" ;;
  ignored) printf 'ignored\\n' > "$GH_TARGET/ignored.txt" ;;
  head) git -C "$GH_TARGET" -c core.hooksPath=/dev/null -c commit.gpgsign=false commit --quiet --allow-empty -m 'changed during cleanup' ;;
  branch) git -C "$GH_TARGET" -c core.hooksPath=/dev/null switch -c feat/other ;;
  marker) mkdir -- "$GH_MARKER" ;;
esac
[ "$GH_RESPONSE" != __fail ] || exit 1
printf "%s\\n" "$GH_RESPONSE"
`, { mode: 0o755 });
  const common = runCommand("git", ["-C", fixture.repo, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return { ...fixture, target, sha, marker: path.join(common, "worktree-cleanup.incomplete"), ghArgsFile: path.join(fixture.root, "gh-args"), response: response.replace("deadbeef", sha) };
}

function invokeCleanup(fixture, apply = false, cwd = fixture.repo, action = "") {
  const script = path.join(repo, "bin/worktree");
  return spawnSync(script, ["cleanup", ".", ...(apply ? ["--apply"] : [])], {
    cwd,
    env: { ...worktreeEnvironment(fixture), GH_RESPONSE: fixture.response, GH_ARGS_FILE: fixture.ghArgsFile, GH_TARGET: fixture.target, GH_MARKER: fixture.marker, GH_ACTION: action },
    encoding: "utf8",
  });
}

describe("worktree cleanup", () => {
  for (const flag of ["assume-unchanged", "skip-worktree"]) {
    it(`preserves edits hidden by ${flag} in preview and apply`, (t) => {
      const fixture = createCleanupFixture(t);
      const git = (...args) => runCommand("git", ["-C", fixture.target, ...args]);
      git("update-index", `--${flag}`, "README.md");
      const index = git("ls-files", "-v");
      const file = path.join(fixture.target, "README.md");
      writeFileSync(file, "local edit\n");
      assert.equal(git("status", "--porcelain"), "");

      for (const apply of [false, true]) {
        const result = invokeCleanup(fixture, apply);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, "");
        assert.ok(!existsSync(fixture.ghArgsFile));
        assert.equal(readFileSync(file, "utf8"), "local edit\n");
        assert.equal(git("ls-files", "-v"), index);
      }
    });
  }

  it("skips the checkout if listing the index fails", (t) => {
    const fixture = createCleanupFixture(t);
    writeFileSync(path.join(fixture.bin, "git"), `#!/bin/sh
if [ "$3" = ls-files ]; then
  printf 'H README.md\\0'
  exit 1
fi
PATH="\${PATH#*:}" exec git "$@"
`, { mode: 0o755 });
    const result = invokeCleanup(fixture, true);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!existsSync(fixture.ghArgsFile));
    assert.ok(existsSync(fixture.target));
  });

  it("lists merged worktrees as candidates by default", (t) => {
    const fixture = createCleanupFixture(t);
    const result = invokeCleanup(fixture);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /feat\/cleanup/);
    assert.deepEqual(readFileSync(fixture.ghArgsFile, "utf8").split("\0").filter(Boolean), [
      "pr", "list", "--repo", "github.com/example/project", "--head", "feat/cleanup",
      "--state", "all", "--limit", "1", "--json", "state,isCrossRepository,headRefName,headRefOid",
      "--jq", ".[] | [.state,.isCrossRepository,.headRefName,.headRefOid] | @tsv",
    ]);
    assert.ok(existsSync(fixture.target));
    assert.equal(runCommand("git", ["-C", fixture.repo, "branch", "--show-current"]), "main");
  });

  it("removes the merged linked worktree while preserving its branch", (t) => {
    const fixture = createCleanupFixture(t);
    const result = invokeCleanup(fixture, true);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!existsSync(fixture.target));
    assert.equal(runCommand("git", ["-C", fixture.repo, "rev-parse", "refs/heads/feat/cleanup"]), fixture.sha);
  });

  it("keeps a merged worktree when Git reports tracked, untracked, or ignored files", (t) => {
    for (const kind of ["tracked", "untracked", "ignored"]) {
      const fixture = createCleanupFixture(t);
      if (kind === "tracked") writeFileSync(path.join(fixture.target, "README.md"), "changed\n");
      if (kind === "untracked") writeFileSync(path.join(fixture.target, "untracked.txt"), "kept\n");
      if (kind === "ignored") {
        runCommand("git", ["-C", fixture.repo, "config", "core.excludesFile", path.join(fixture.root, "ignore")]);
        writeFileSync(path.join(fixture.root, "ignore"), "ignored.txt\n");
        writeFileSync(path.join(fixture.target, "ignored.txt"), "kept\n");
      }
      const result = invokeCleanup(fixture, true);
      assert.equal(result.status, 0, `${kind}: ${result.stderr}`);
      assert.ok(existsSync(fixture.target), `${kind} worktree was removed`);
    }
  });

  it("skips the current worktree", (t) => {
    const fixture = createCleanupFixture(t);
    const result = invokeCleanup(fixture, true, fixture.target);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(fixture.target));
  });

  it("skips a worktree whose cleanup lock is held", (t) => {
    const fixture = createCleanupFixture(t);
    const common = runCommand("git", ["-C", fixture.repo, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
    mkdirSync(path.join(common, "worktree-cleanup.lock"));
    const result = invokeCleanup(fixture, true);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(fixture.target));
  });

  it("rechecks worktree state after the PR lookup before removing it", (t) => {
    for (const action of ["tracked", "untracked", "ignored", "head", "branch", "marker"]) {
      const fixture = createCleanupFixture(t);
      if (action === "ignored") {
        runCommand("git", ["-C", fixture.repo, "config", "core.excludesFile", path.join(fixture.root, "ignore")]);
        writeFileSync(path.join(fixture.root, "ignore"), "ignored.txt\n");
      }
      const result = invokeCleanup(fixture, true, fixture.repo, action);
      assert.equal(result.status, 1, `${action}: ${result.stderr}`);
      assert.match(result.stderr, action === "marker" ? /Incomplete checkout/ : /Checkout changed/);
      assert.ok(existsSync(fixture.target), `${action} worktree was removed`);
      if (action === "head") assert.notEqual(runCommand("git", ["-C", fixture.target, "rev-parse", "HEAD"]), fixture.sha);
      if (action === "branch") assert.equal(runCommand("git", ["-C", fixture.target, "branch", "--show-current"]), "feat/other");
    }
  });

  it("skips unmerged, mismatched, or unverifiable PR results", (t) => {
    for (const response of [
      "OPEN\tfalse\tfeat/cleanup\tdeadbeef",
      "MERGED\tfalse\tfeat/other\tdeadbeef",
      "MERGED\tfalse\tfeat/cleanup\t00000000",
      "MERGED\ttrue\tfeat/cleanup\tdeadbeef",
      "__fail",
    ]) {
      const fixture = createCleanupFixture(t, response);
      const result = invokeCleanup(fixture, true);
      assert.equal(result.status, response === "__fail" ? 1 : 0, result.stderr);
      assert.ok(existsSync(fixture.target), `${response} worktree was removed`);
    }
  });
});

describe("worktree create", () => {
  it("creates a detached sibling worktree from origin/HEAD and moves into it", () => {
    const { root, repo, bin } = createWorktreeFixture();
    try {
      writeFileSync(path.join(repo, "trunk.txt"), "different commit\n");
      runCommand("git", ["-C", repo, "checkout", "-b", "trunk"]);
      runCommand("git", ["-C", repo, "add", "trunk.txt"]);
      runCommand("git", ["-C", repo, "commit", "-m", "trunk commit"]);
      runCommand("git", ["-C", repo, "push", "origin", "trunk"]);
      runCommand("git", ["-C", repo, "fetch", "origin"]);
      runCommand("git", ["-C", repo, "remote", "set-head", "origin", "trunk"]);
      const result = invokeWorktree({ bin, matches: repo, repo });
      assert.equal(result.status, 0, result.stderr);
      const target = `${repo}-dev`;
      assert.ok(result.stdout.includes(`cwd=${target}`));
      assert.equal(runCommand("git", ["-C", target, "rev-parse", "--is-inside-work-tree"]), "true");
      assert.match(runCommand("git", ["-C", target, "status", "--short", "--branch"]), /HEAD \(no branch\)/);
      assert.equal(runCommand("git", ["-C", target, "rev-parse", "HEAD"]), runCommand("git", ["-C", repo, "rev-parse", "origin/trunk"]));
      assert.notEqual(runCommand("git", ["-C", target, "rev-parse", "HEAD"]), runCommand("git", ["-C", repo, "rev-parse", "origin/main"]));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("falls back to origin/main when fetch leaves origin/HEAD unset", () => {
    const { root, repo, bin } = createWorktreeFixture();
    try {
      runCommand("git", ["-C", repo, "config", "remote.origin.followRemoteHEAD", "never"]);
      runCommand("git", ["-C", repo, "remote", "set-head", "origin", "-d"]);
      const result = invokeWorktree({ bin, matches: repo, repo });
      assert.equal(result.status, 0, result.stderr);
      const target = `${repo}-dev`;
      assert.ok(result.stdout.includes(`cwd=${target}`));
      assert.equal(runCommand("git", ["-C", target, "rev-parse", "HEAD"]), runCommand("git", ["-C", repo, "rev-parse", "origin/main"]));
      const originHead = spawnSync("git", ["-C", repo, "symbolic-ref", "-q", "refs/remotes/origin/HEAD"], { encoding: "utf8" });
      assert.equal(originHead.status, 1, originHead.stderr);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reuses an existing worktree and moves into it", () => {
    const { root, repo, bin } = createWorktreeFixture();
    try {
      const target = `${repo}-dev`;
      runCommand("git", ["-C", repo, "worktree", "add", "--detach", target, "origin/main"]);
      const result = invokeWorktree({ bin, matches: repo, repo });
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.includes(`cwd=${target}`));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reuses a worktree without fetching and preserves branch and file states", () => {
    const { root, repo, bin, ghqArgsFile } = createWorktreeFixture();
    try {
      const target = `${repo}-dev`;
      runCommand("git", ["-C", repo, "worktree", "add", "-b", "feature/preserve", target, "origin/main"]);
      runCommand("git", ["-C", repo, "remote", "set-url", "origin", path.join(root, "missing-remote.git")]);
      writeFileSync(path.join(target, "README.md"), "staged version\n");
      runCommand("git", ["-C", target, "add", "README.md"]);
      writeFileSync(path.join(target, "README.md"), "unstaged version\n");
      writeFileSync(path.join(target, "untracked.txt"), "untracked version\n");

      const result = invokeWorktree({ bin, matches: repo, repo, ghqArgsFile });
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.includes(`cwd=${target}`));
      assert.equal(runCommand("git", ["-C", target, "branch", "--show-current"]), "feature/preserve");
      assert.equal(runCommand("git", ["-C", target, "show", ":README.md"]), "staged version");
      assert.equal(readFileSync(path.join(target, "README.md"), "utf8"), "unstaged version\n");
      assert.equal(readFileSync(path.join(target, "untracked.txt"), "utf8"), "untracked version\n");
      assert.deepEqual(
        runCommand("git", ["-C", target, "status", "--porcelain"]).split("\n").sort(),
        ["MM README.md", "?? untracked.txt"].sort(),
      );
      assert.deepEqual(readFileSync(ghqArgsFile, "utf8").split("\0").filter(Boolean), [
        "list", "--exact", "--full-path", "--", "vee",
      ]);

      const ownerRepo = invokeWorktree({ bin, matches: repo, repo, ghqArgsFile }, ["create", "gkzz/vee"]);
      assert.equal(ownerRepo.status, 0, ownerRepo.stderr);
      assert.ok(ownerRepo.stdout.includes(`cwd=${target}`));
      assert.deepEqual(readFileSync(ghqArgsFile, "utf8").split("\0").filter(Boolean), [
        "list", "--exact", "--full-path", "--", "gkzz/vee",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects a copied registered worktree and keeps the current directory", () => {
    const { root, repo, bin } = createWorktreeFixture();
    try {
      const target = `${repo}-dev`;
      const registered = path.join(root, "registered");
      runCommand("git", ["-C", repo, "worktree", "add", "--detach", registered, "origin/main"]);
      cpSync(registered, target, { recursive: true });

      const result = invokeWorktree({ bin, matches: repo, repo });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Not a worktree/);
      assert.equal(result.stdout.trim(), `cwd=${repo}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects a .git file pointing directly to the main repository and keeps the current directory", () => {
    const { root, repo, bin } = createWorktreeFixture();
    try {
      const target = `${repo}-dev`;
      mkdirSync(target);
      writeFileSync(path.join(target, ".git"), `gitdir: ${repo}/.git\n`);
      const result = invokeWorktree({ bin, matches: repo, repo });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Not a worktree/);
      assert.equal(result.stdout.trim(), `cwd=${repo}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects a registered target whose .git file points at another worktree", () => {
    const { root, repo, bin } = createWorktreeFixture();
    try {
      const target = `${repo}-dev`;
      const other = path.join(root, "other-worktree");
      runCommand("git", ["-C", repo, "worktree", "add", "--detach", target, "origin/main"]);
      runCommand("git", ["-C", repo, "worktree", "add", "--detach", other, "origin/main"]);
      copyFileSync(path.join(other, ".git"), path.join(target, ".git"));

      const result = invokeWorktree({ bin, matches: repo, repo });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Not a worktree/);
      assert.equal(result.stdout.trim(), `cwd=${repo}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects multiple ghq matches and a non-worktree destination", () => {
    const { root, repo, bin } = createWorktreeFixture();
    try {
      const ambiguous = invokeWorktree({
        bin,
        matches: `${repo}\n${repo}-other`,
        repo,
      });
      assert.notEqual(ambiguous.status, 0);
      assert.match(ambiguous.stderr, /Multiple repositories/);

      const target = `${repo}-dev`;
      mkdirSync(target);
      const occupied = invokeWorktree({ bin, matches: repo, repo });
      assert.notEqual(occupied.status, 0);
      assert.match(occupied.stderr, /Not a worktree/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("task worktrees", () => {
  function taskFixture(t) {
    const fixture = createWorktreeFixture();
    t.after(() => rmSync(fixture.root, { recursive: true, force: true }));
    return fixture;
  }

  it("does not create a missing worktree during path lookup", (t) => {
    const fixture = taskFixture(t);
    const result = invokeWorktreeCli(fixture, ["path", ".", "issue_1"]);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
    assert.notEqual(result.stderr, "");
    assert.ok(!existsSync(`${fixture.repo}-issue_1`));
    assert.ok(!existsSync(fixture.ghqArgsFile));
  });

  it("resolves a linked ghq match and dot to the main repository's task sibling", (t) => {
    const fixture = taskFixture(t);
    const linked = path.join(fixture.root, "vee-one");
    runCommand("git", ["-C", fixture.repo, "worktree", "add", "--detach", linked, "origin/main"]);
    const linkedFixture = { ...fixture, matches: linked };

    const created = invokeWorktreeCli(linkedFixture, ["create", "vee-one", "two"]);
    assert.equal(created.status, 0, created.stderr);
    assert.equal(created.stdout, `${fixture.repo}-two\n`);
    assert.ok(existsSync(`${fixture.repo}-two/.git`));
    assert.ok(!existsSync(`${linked}-two`));

    const fromDot = invokeWorktreeCli(linkedFixture, ["path", ".", "two"], linked);
    assert.equal(fromDot.status, 0, fromDot.stderr);
    assert.equal(fromDot.stdout, `${fixture.repo}-two\n`);
  });

  it("rejects no-checkout worktrees without an index for create and path", (t) => {
    const fixture = taskFixture(t);
    const target = `${fixture.repo}-issue_1`;
    runCommand("git", ["-C", fixture.repo, "worktree", "add", "--no-checkout", "-b", "issue_1", target, "origin/main"]);
    const index = runCommand("git", ["-C", target, "rev-parse", "--path-format=absolute", "--git-path", "index"]);
    assert.equal(existsSync(index), false);

    for (const args of [["create", "vee", "issue_1"], ["path", "vee", "issue_1"]]) {
      const result = invokeWorktreeCli(fixture, args);
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, "");
      assert.notEqual(result.stderr, "");
      assert.ok(existsSync(path.join(target, ".git")));
    }
    assert.equal(existsSync(index), false);
  });

  it("rejects branch hierarchy conflicts before creating an incomplete marker", (t) => {
    const fixture = taskFixture(t);
    const git = (...args) => runCommand("git", ["-C", fixture.repo, ...args]);
    const common = git("rev-parse", "--path-format=absolute", "--git-common-dir");

    for (const [existing, requested] of [
      ["docs", "docs/update-guide"],
      ["docs/update-guide", "docs"],
    ]) {
      git("branch", existing, "origin/main");
      const suffix = requested.includes("/") ? requested.split("/").at(-1) : requested;
      const marker = path.join(common, `worktree-${suffix}.incomplete`);
      const target = `${fixture.repo}-${suffix}`;
      const result = invokeWorktreeCli(fixture, ["create", ".", requested]);

      assert.notEqual(result.status, 0, `${existing} should conflict with ${requested}`);
      assert.equal(result.stdout, "");
      assert.ok(!existsSync(marker), `unexpected incomplete marker for ${requested}`);
      assert.ok(!existsSync(target));
      git("branch", "-D", existing);
    }
  });

  it("rejects HEAD before creating a marker and accepts fix/HEAD", (t) => {
    const fixture = taskFixture(t);
    const common = runCommand("git", ["-C", fixture.repo, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const marker = path.join(common, "worktree-HEAD.incomplete");
    const invalid = invokeWorktreeCli(fixture, ["create", ".", "HEAD"]);
    assert.notEqual(invalid.status, 0);
    assert.equal(invalid.stdout, "");
    assert.ok(!existsSync(marker));
    assert.ok(!existsSync(`${fixture.repo}-HEAD`));

    const target = `${fixture.repo}-HEAD`;
    const valid = invokeWorktreeCli(fixture, ["create", ".", "fix/HEAD"]);
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(valid.stdout, `${target}\n`);
    assert.equal(runCommand("git", ["-C", target, "branch", "--show-current"]), "fix/HEAD");
  });

  it("rejects failed post-checkout worktrees on first create, retry, and path while preserving hook changes", (t) => {
    const fixture = taskFixture(t);
    const hooks = path.join(fixture.root, "hooks");
    const target = `${fixture.repo}-issue_1`;
    mkdirSync(hooks);
    writeFileSync(
      path.join(hooks, "post-checkout"),
      "#!/bin/sh\nprintf 'hook change\\n' > hook-change.txt\nexit 1\n",
      { mode: 0o755 },
    );
    runCommand("git", ["-C", fixture.repo, "config", "core.hooksPath", hooks]);

    for (const args of [
      ["create", "vee", "issue_1"],
      ["create", "vee", "issue_1"],
      ["path", "vee", "issue_1"],
    ]) {
      const result = invokeWorktreeCli(fixture, args);
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, "");
      assert.equal(readFileSync(path.join(target, "hook-change.txt"), "utf8"), "hook change\n");
    }
  });

  it("creates independent task worktrees and exposes only absolute paths to noninteractive callers", (t) => {
    const fixture = taskFixture(t);
    const first = `${fixture.repo}-issue-123`;
    const second = `${fixture.repo}-issue-124`;
    for (const [task, target] of [["issue-123", first], ["issue-124", second]]) {
      const created = invokeWorktreeCli(fixture, ["create", "vee", task]);
      assert.equal(created.status, 0, created.stderr);
      assert.equal(created.stdout, `${target}\n`);
      assert.equal(runCommand("git", ["-C", target, "branch", "--show-current"]), task);
    }

    const paths = invokeWorktreeCli(fixture, ["list", "vee"]);
    assert.equal(paths.status, 0, paths.stderr);
    assert.ok(paths.stdout.includes(first));
    assert.ok(paths.stdout.includes(second));
    assert.equal(invokeWorktreeCli(fixture, ["path", "vee", "issue-123"]).stdout, `${first}\n`);
    assert.equal(invokeWorktreeCli(fixture, ["path", ".", "issue-123"], second).stdout.trim(), first);
    assert.match(invokeWorktreeCli(fixture, ["list", "."], second).stdout, /issue-123/);
  });

  it("reuses the matching task branch without fetching and preserves all file states", (t) => {
    const fixture = taskFixture(t);
    const target = `${fixture.repo}-issue-123`;
    const created = invokeWorktreeCli(fixture, ["create", "vee", "issue-123"]);
    assert.equal(created.status, 0, created.stderr);
    runCommand("git", ["-C", target, "remote", "set-url", "origin", path.join(fixture.root, "missing-remote.git")]);
    writeFileSync(path.join(target, "README.md"), "staged version\n");
    runCommand("git", ["-C", target, "add", "README.md"]);
    writeFileSync(path.join(target, "README.md"), "unstaged version\n");
    writeFileSync(path.join(target, "untracked.txt"), "untracked version\n");

    const reused = invokeWorktreeCli(fixture, ["create", "vee", "issue-123"]);
    assert.equal(reused.status, 0, reused.stderr);
    assert.equal(reused.stdout.trim(), target);
    assert.equal(runCommand("git", ["-C", target, "branch", "--show-current"]), "issue-123");
    assert.equal(runCommand("git", ["-C", target, "show", ":README.md"]), "staged version");
    assert.equal(readFileSync(path.join(target, "README.md"), "utf8"), "unstaged version\n");
    assert.equal(readFileSync(path.join(target, "untracked.txt"), "utf8"), "untracked version\n");
  });

  it("uses a Conventional Commits type as the branch prefix and reuses the matching typed branch", (t) => {
    const fixture = taskFixture(t);
    const target = `${fixture.repo}-issue-123`;
    const created = invokeWorktreeCli(fixture, ["create", "vee", "fix/issue-123"]);
    assert.equal(created.status, 0, created.stderr);
    assert.equal(created.stdout, `${target}\n`);
    assert.equal(runCommand("git", ["-C", target, "branch", "--show-current"]), "fix/issue-123");

    const reused = invokeWorktreeCli(fixture, ["create", "vee", "fix/issue-123"]);
    assert.equal(reused.status, 0, reused.stderr);
    assert.equal(reused.stdout, `${target}\n`);
    assert.equal(runCommand("git", ["-C", target, "branch", "--show-current"]), "fix/issue-123");
    assert.equal(invokeWorktreeCli(fixture, ["path", ".", "fix/issue-123"]).stdout, `${target}\n`);

    const mismatch = invokeWorktreeCli(fixture, ["create", "vee", "feat/issue-123"]);
    assert.notEqual(mismatch.status, 0);
  });

  it("reuses an explicit legacy task branch name and preserves its changes", (t) => {
    const fixture = taskFixture(t);
    const target = `${fixture.repo}-issue-123`;
    const created = invokeWorktreeCli(fixture, ["create", "vee", "task/issue-123"]);
    assert.equal(created.status, 0, created.stderr);
    assert.equal(created.stdout, `${target}\n`);
    assert.equal(runCommand("git", ["-C", target, "branch", "--show-current"]), "task/issue-123");
    writeFileSync(path.join(target, "README.md"), "legacy branch changes\n");
    const reused = invokeWorktreeCli(fixture, ["create", "vee", "task/issue-123"]);
    assert.equal(reused.status, 0, reused.stderr);
    assert.equal(reused.stdout, `${target}\n`);
    assert.equal(readFileSync(path.join(target, "README.md"), "utf8"), "legacy branch changes\n");
    assert.equal(invokeWorktreeCli(fixture, ["path", "vee", "task/issue-123"]).stdout, `${target}\n`);
  });

  it("moves for the legacy shell function while the command line create operation stays noninteractive", (t) => {
    const fixture = taskFixture(t);
    const created = invokeWorktree(fixture, ["create", "vee", "issue-123"]);
    assert.equal(created.status, 0, created.stderr);
    assert.equal(created.stdout, `cwd=${fixture.repo}-issue-123\n`);
    const pathResult = invokeWorktreeCli(fixture, ["create", ".", "issue-124"], `${fixture.repo}-issue-123`);
    assert.equal(pathResult.status, 0, pathResult.stderr);
    assert.equal(pathResult.stdout, `${fixture.repo}-issue-124\n`);
  });

  it("rejects invalid names, the reserved dev name, occupied sibling repositories, and lock collisions", (t) => {
    const fixture = taskFixture(t);
    for (const task of ["", "dev", "Dev", "開発", "-issue-1", "../escape", "issue/123", "issue.123", "unknown/issue-1", "feat/issue/1", "feat/dev"]) {
      const invalid = invokeWorktreeCli(fixture, ["create", "vee", task]);
      assert.notEqual(invalid.status, 0, `accepted invalid task ${task}`);
      assert.equal(invalid.stdout, "");
      assert.notEqual(invalid.stderr, "");
    }

    const occupied = `${fixture.repo}-issue-123`;
    mkdirSync(occupied);
    runCommand("git", ["init", "--initial-branch=main", occupied]);
    const collision = invokeWorktreeCli(fixture, ["create", "vee", "issue-123"]);
    assert.notEqual(collision.status, 0);
    assert.equal(runCommand("git", ["-C", occupied, "rev-parse", "--show-toplevel"]), occupied);

    rmSync(occupied, { recursive: true, force: true });
    const common = runCommand("git", ["-C", fixture.repo, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const lock = path.join(common, "worktree-issue-123.lock");
    mkdirSync(lock);
    const busy = invokeWorktreeCli(fixture, ["create", "vee", "issue-123"]);
    assert.notEqual(busy.status, 0);
    assert.equal(busy.stdout, "");
    assert.ok(!existsSync(`${fixture.repo}-issue-123`));
  });

  it("rejects a task branch already checked out elsewhere without deleting the existing worktree", (t) => {
    const fixture = taskFixture(t);
    const existing = path.join(fixture.root, "existing-issue-123");
    runCommand("git", ["-C", fixture.repo, "worktree", "add", "-b", "issue-123", existing, "origin/main"]);
    const result = invokeWorktreeCli(fixture, ["create", "vee", "issue-123"]);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
    assert.equal(runCommand("git", ["-C", existing, "branch", "--show-current"]), "issue-123");
    assert.equal(existsSync(`${fixture.repo}-issue-123`), false);
  });

  it("rejects an existing task branch when the expected target worktree is absent", (t) => {
    const fixture = taskFixture(t);
    runCommand("git", ["-C", fixture.repo, "branch", "issue-123", "origin/main"]);
    const result = invokeWorktreeCli(fixture, ["create", "vee", "issue-123"]);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Branch already exists/);
    assert.equal(existsSync(`${fixture.repo}-issue-123`), false);
  });

  it("rejects a task path whose registered worktree has a different branch", (t) => {
    const fixture = taskFixture(t);
    const target = `${fixture.repo}-issue-123`;
    assert.equal(invokeWorktreeCli(fixture, ["create", "vee", "issue-123"]).status, 0);
    runCommand("git", ["-C", target, "switch", "-c", "other"]);
    const retry = invokeWorktree(fixture, ["create", "vee", "issue-123"]);
    assert.notEqual(retry.status, 0);
    assert.equal(retry.stdout, `cwd=${fixture.repo}\n`);
    const result = invokeWorktreeCli(fixture, ["path", "vee", "issue-123"]);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
    assert.notEqual(result.stderr, "");
    assert.equal(runCommand("git", ["-C", target, "branch", "--show-current"]), "other");
  });
});
