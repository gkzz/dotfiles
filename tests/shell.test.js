import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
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

function invokeWorktree({ bin, matches, repo, ghqArgsFile }, args = ["create", "vee"]) {
  const aliases = path.join(path.resolve(import.meta.dirname, ".."), "bash/aliases.bash");
  return spawnSync(
    "/bin/bash",
    ["--noprofile", "--norc", "-c", `. "${aliases}"; worktree "$@"; status=$?; printf 'cwd=%s\\n' "$PWD"; exit "$status"`, "worktree-test", ...args],
    {
      cwd: repo,
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        GHQ_MATCHES: matches,
        GHQ_ARGS_FILE: ghqArgsFile,
      },
      encoding: "utf8",
    },
  );
}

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
