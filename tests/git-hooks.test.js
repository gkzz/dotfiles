import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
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
import { afterEach, describe, it } from "node:test";
import { Worker } from "node:worker_threads";
import { once } from "node:events";

import { repositoryRoot } from "./helpers/process.js";
import { dockerTestEnv } from "./helpers/docker.js";

const hook = path.join(repositoryRoot, "git/hooks/pre-commit");
const temporaryRoots = [];

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", ...options });
}

function git(repository, ...args) {
  const result = run("git", args, { cwd: repository });
  assert.equal(
    result.status,
    0,
    `git ${args.join(" ")}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
}

function executable(file, contents) {
  writeFileSync(file, contents);
  chmodSync(file, 0o755);
}

function hookEnvironment(root, values = {}) {
  const home = path.join(root, "home");
  mkdirSync(home, { recursive: true });
  return { ...process.env, HOME: home, ...values };
}

function repository() {
  const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-hook-test."));
  temporaryRoots.push(root);
  git(root, "init", "--quiet");
  git(root, "config", "user.name", "Test User");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "commit.gpgsign", "false");
  return root;
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("global pre-commit hook", () => {
  describe("Docker setup helper", () => {
    const dockerSetup = path.join(repositoryRoot, "setup/docker.sh");

    function installDockerStub(fakeBin) {
      executable(
        path.join(fakeBin, "docker"),
        `#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  context)
    [[ "$2" == inspect && "$3" == --format && "$4" == '{{.Endpoints.docker.Host}}' ]] || exit 98
    [[ \${INSPECT_STATUS:-0} == 0 ]] || exit "$INSPECT_STATUS"
    printf '%s' "$DOCKER_ENDPOINT"
    ;;
  info)
    touch "$INFO_MARKER"
    exit "\${DOCKER_STATUS:-0}"
    ;;
  *) exit 98 ;;
esac
`,
      );
    }

    it("sets an isolated HOME and preserves or defaults DOCKER_CONFIG", () => {
      const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-docker-env."));
      temporaryRoots.push(root);
      const home = path.join(root, "test-home");
      const originalHome = path.join(root, "original-home");
      const explicitConfig = path.join(root, "custom-docker-config");

      const defaultEnv = dockerTestEnv(home, { HOME: originalHome });
      assert.equal(defaultEnv.HOME, home);
      assert.equal(defaultEnv.DOCKER_CONFIG, path.join(originalHome, ".docker"));
      assert.equal(defaultEnv.GIT_CONFIG_NOSYSTEM, "1");
      const explicitEnv = dockerTestEnv(home, {
        HOME: originalHome,
        DOCKER_CONFIG: explicitConfig,
      });
      assert.equal(explicitEnv.HOME, home);
      assert.equal(explicitEnv.DOCKER_CONFIG, explicitConfig);
    });

    it("prints install commands by default and with --dry-run", () => {
      const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-docker-setup."));
      temporaryRoots.push(root);
      const fakeBin = path.join(root, "bin");
      mkdirSync(fakeBin);
      executable(path.join(fakeBin, "sudo"), "#!/usr/bin/env bash\nexit 99\n");

      for (const args of [[], ["--dry-run"]]) {
        const result = run("bash", [dockerSetup, ...args], {
          env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH}` },
        });
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /sudo apt-get install docker\.io/);
        assert.match(result.stdout, /sudo systemctl enable --now docker\.service/);
      }
    });

    it("accepts a local Docker context and returns docker info status", () => {
      const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-docker-check."));
      temporaryRoots.push(root);
      const fakeBin = path.join(root, "bin");
      mkdirSync(fakeBin);
      installDockerStub(fakeBin);
      const infoMarker = path.join(root, "info-ran");
      const env = dockerTestEnv(root, {
        ...process.env,
        DOCKER_CONTEXT: "",
        DOCKER_HOST: "",
        DOCKER_ENDPOINT: "unix:///var/run/docker.sock",
        INFO_MARKER: infoMarker,
        PATH: `${fakeBin}:${process.env.PATH}`,
      });

      assert.equal(run("bash", [dockerSetup, "--check"], { env }).status, 0);
      assert.equal(existsSync(infoMarker), true);
      rmSync(infoMarker);
      assert.equal(
        run("bash", [dockerSetup, "--check"], {
          env: { ...env, DOCKER_STATUS: "17" },
        }).status,
        17,
      );
    });

    it("rejects saved SSH and TCP endpoints before running docker info", () => {
      const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-docker-remote."));
      temporaryRoots.push(root);
      const fakeBin = path.join(root, "bin");
      mkdirSync(fakeBin);
      const infoMarker = path.join(root, "info-ran");
      installDockerStub(fakeBin);
      const env = dockerTestEnv(root, {
        ...process.env,
        DOCKER_CONTEXT: "",
        DOCKER_HOST: "",
        INFO_MARKER: infoMarker,
        PATH: `${fakeBin}:${process.env.PATH}`,
      });

      for (const endpoint of ["ssh://docker.example", "tcp://docker.example:2375"]) {
        const result = run("bash", [dockerSetup, "--check"], {
          env: { ...env, DOCKER_ENDPOINT: endpoint },
        });
        assert.notEqual(result.status, 0);
        assert.equal(existsSync(infoMarker), false);
      }
    });

    it("does not run docker info when context inspection fails", () => {
      const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-docker-inspect."));
      temporaryRoots.push(root);
      const fakeBin = path.join(root, "bin");
      mkdirSync(fakeBin);
      const infoMarker = path.join(root, "info-ran");
      installDockerStub(fakeBin);
      const result = run("bash", [dockerSetup, "--check"], {
        env: dockerTestEnv(root, {
          ...process.env,
          DOCKER_CONTEXT: "",
          DOCKER_HOST: "",
          INSPECT_STATUS: "23",
          DOCKER_ENDPOINT: "unix:///var/run/docker.sock",
          INFO_MARKER: infoMarker,
          PATH: `${fakeBin}:${process.env.PATH}`,
        }),
      });
      assert.notEqual(result.status, 0);
      assert.equal(existsSync(infoMarker), false);
    });

    it("stops standalone Docker tests on SSH and TCP contexts before running git", async () => {
      const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-docker-standalone."));
      temporaryRoots.push(root);
      const fakeBin = path.join(root, "bin");
      mkdirSync(fakeBin);
      const infoMarker = path.join(root, "info-ran");
      const gitMarker = path.join(root, "git-ran");
      installDockerStub(fakeBin);
      executable(
        path.join(fakeBin, "git"),
        `#!/usr/bin/env bash
touch "$GIT_MARKER"
exit 71
`,
      );
      const env = dockerTestEnv(root, {
        ...process.env,
        DOCKER_CONTEXT: "",
        DOCKER_HOST: "",
        GIT_MARKER: gitMarker,
        INFO_MARKER: infoMarker,
        PATH: `${fakeBin}:${process.env.PATH}`,
      });
      delete env.NODE_TEST_CONTEXT;
      for (const endpoint of ["ssh://docker.example", "tcp://docker.example:2375"]) {
        const worker = new Worker(path.join(repositoryRoot, "tests/git-hooks-docker.test.js"), {
          env: { ...env, DOCKER_ENDPOINT: endpoint },
        });
        await assert.rejects(once(worker, "exit"), /Select a local Docker Unix socket/);
        assert.equal(existsSync(gitMarker), false);
        assert.equal(existsSync(infoMarker), false);
      }
    });

    function applyFixture({ version = "24.04", systemd = true, installed = true,
      endpoint = "unix:///var/run/docker.sock", linked = false } = {}) {
      const root = mkdtempSync(path.join(os.tmpdir(), "dotfiles-docker-apply."));
      temporaryRoots.push(root);
      mkdirSync(path.join(root, "etc"));
      writeFileSync(path.join(root, "etc/os-release"), `ID=ubuntu\nVERSION_ID=${version}\n`);
      if (systemd) mkdirSync(path.join(root, "run/systemd/system"), { recursive: true });
      if (linked) symlinkSync("desktop.sock", path.join(root, "run/docker.sock"));

      // Only stub commands are reachable, even if a guard regresses.
      const bin = path.join(root, "bin");
      mkdirSync(bin);
      const log = path.join(root, "sudo.log");
      executable(path.join(bin, "sudo"), '#!/bin/bash\necho "$*" >> "$LOG"\n');
      executable(path.join(bin, "dpkg-query"), installed
        ? "#!/bin/bash\necho 'install ok installed'\n" : "#!/bin/bash\nexit 1\n");
      executable(path.join(bin, "docker"), `#!/bin/bash
case "$1" in
  context) echo "$ENDPOINT" ;;
  info) exit 0 ;;
  *) exit 98 ;;
esac
`);
      const result = run("/bin/bash", [
        "-c", 'source "$1"; apply_engine "$2"', "test", dockerSetup, root,
      ], { env: { PATH: bin, LOG: log, ENDPOINT: endpoint } });
      return { ...result, sudo: existsSync(log) ? readFileSync(log, "utf8") : "" };
    }

    it("rejects unsupported hosts and other Docker installations before sudo", () => {
      for (const [options, reason] of [
        [{ version: "22.04" }, /Ubuntu 24\.04/],
        [{ systemd: false }, /Enable systemd/],
        [{ installed: false }, /Existing Docker installation/],
        [{ linked: true }, /symbolic link/],
        [{ endpoint: "unix:///run/user/1000/docker.sock" }, /system Docker socket/],
        [{ endpoint: "unix:///home/me/.docker/run/docker.sock" }, /system Docker socket/],
        [{ endpoint: "ssh://docker.example" }, /local Docker Unix socket/],
      ]) {
        const result = applyFixture(options);
        assert.equal(result.status, 1);
        assert.match(result.stderr, reason);
        assert.equal(result.sudo, "");
      }
    });

    it("only starts the installed service for both system socket paths", () => {
      for (const endpoint of ["unix:///var/run/docker.sock", "unix:///run/docker.sock"]) {
        const result = applyFixture({ endpoint });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.sudo, "systemctl enable --now docker.service\n");
      }
    });

    it("rejects unknown options", () => {
      const result = run("bash", [dockerSetup, "--unknown"]);
      assert.notEqual(result.status, 0);
    });
  });

  describe("hook integration", () => {
    it("repository hookを先に実行し、その失敗時はSecretlintを起動しない", () => {
      const root = repository();
      const fakeBin = path.join(root, "fake-bin");
      const dockerMarker = path.join(root, "docker-ran");
      mkdirSync(fakeBin);
      mkdirSync(path.join(root, ".git/hooks"), { recursive: true });
      executable(
        path.join(root, ".git/hooks/pre-commit"),
        "#!/usr/bin/env bash\nprintf '%s\\n' 'repository hook failure' >&2\nexit 29\n",
      );
      executable(
        path.join(fakeBin, "docker"),
        '#!/usr/bin/env bash\nprintf ran >"$DOCKER_MARKER"\n',
      );
      writeFileSync(path.join(root, "content.txt"), "content\n");
      git(root, "add", "content.txt");

      const result = run(hook, [], {
        cwd: root,
        env: hookEnvironment(root, {
          DOCKER_MARKER: dockerMarker,
          PATH: `${fakeBin}:${process.env.PATH}`,
        }),
      });

      assert.equal(result.status, 29);
      assert.match(result.stderr, /repository hook failure/);
      assert.equal(existsSync(dockerMarker), false);
    });

    it("runs the repository hook first and scans only staged contents", () => {
      const root = repository();
      const fakeBin = path.join(root, "fake-bin");
      const marker = path.join(root, "local-hook-ran");
      mkdirSync(fakeBin);

      writeFileSync(path.join(root, "space name.txt"), "baseline content\n");
      writeFileSync(path.join(root, "deleted.txt"), "remove me\n");
      git(root, "add", "space name.txt", "deleted.txt");
      git(root, "commit", "--quiet", "--no-verify", "-m", "fixture");
      writeFileSync(path.join(root, "space name.txt"), "staged content\n");
      git(root, "add", "space name.txt");
      writeFileSync(path.join(root, "space name.txt"), "unstaged content\n");
      rmSync(path.join(root, "deleted.txt"));
      git(root, "add", "deleted.txt");

      mkdirSync(path.join(root, ".git/hooks"), { recursive: true });
      executable(
        path.join(root, ".git/hooks/pre-commit"),
        '#!/usr/bin/env bash\nprintf local >"$HOOK_MARKER"\n',
      );
      executable(
        path.join(fakeBin, "docker"),
        `#!/usr/bin/env bash
set -euo pipefail
[ -f "$HOOK_MARKER" ]
mount=
for argument in "$@"; do
  case "$argument" in
    type=bind,source=*,target=/scan,readonly) mount=$argument ;;
  esac
done
[ -n "$mount" ]
source=\${mount#type=bind,source=}
source=\${source%,target=/scan,readonly}
[ "$(cat "$source/repository/space name.txt")" = "staged content" ]
[ ! -e "$source/repository/deleted.txt" ]
printf '%s\\n' "$*" >"$DOCKER_ARGUMENTS"
`,
      );

      const dockerArguments = path.join(root, "docker-arguments");
      const result = run(hook, [], {
        cwd: root,
        env: {
          ...hookEnvironment(root),
          DOCKER_ARGUMENTS: dockerArguments,
          HOOK_MARKER: marker,
          PATH: `${fakeBin}:${process.env.PATH}`,
        },
      });

      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(marker, "utf8"), "local");
      assert.match(
        readFileSync(dockerArguments, "utf8"),
        /--network none .*target=\/scan,readonly --workdir \/scan\/repository secretlint\/secretlint:v\d+\.\d+\.\d+@sha256:[a-f0-9]{64} secretlint --no-glob --no-gitignore \.\/space name\.txt/,
      );
      assert.doesNotMatch(result.stderr, /ignored null byte/);
    });

    it("is discovered by Git through the installed core.hooksPath", () => {
      const root = repository();
      const fakeBin = path.join(root, "fake-bin");
      const marker = path.join(root, "global-hook-ran");
      const env = hookEnvironment(root, {
        DOCKER_MARKER: marker,
        GIT_CONFIG_NOSYSTEM: "1",
        PATH: `${fakeBin}:${process.env.PATH}`,
      });
      mkdirSync(fakeBin);
      symlinkSync(repositoryRoot, path.join(env.HOME, ".dotfiles"), "dir");
      writeFileSync(
        path.join(env.HOME, ".gitconfig"),
        readFileSync(path.join(repositoryRoot, ".gitconfig")),
      );
      executable(
        path.join(fakeBin, "docker"),
        '#!/usr/bin/env bash\nprintf ran >"$DOCKER_MARKER"\n',
      );
      writeFileSync(path.join(root, "committed.txt"), "content\n");
      git(root, "add", "committed.txt");

      const result = run("git", ["commit", "--quiet", "-m", "exercise hook"], {
        cwd: root,
        env,
      });

      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(marker, "utf8"), "ran");
    });
  });

  describe("staged file selection", () => {
    it("materializes a staged path beginning with a colon", () => {
      const root = repository();
      const fakeBin = path.join(root, "fake-bin");
      mkdirSync(fakeBin);
      writeFileSync(path.join(root, ":secret.txt"), "staged colon path\n");
      git(root, "add", "./:secret.txt");

      executable(
        path.join(fakeBin, "docker"),
        `#!/usr/bin/env bash
set -euo pipefail
mount=
for argument in "$@"; do
  case "$argument" in
    type=bind,source=*,target=/scan,readonly) mount=$argument ;;
  esac
done
[ -n "$mount" ]
source=\${mount#type=bind,source=}
source=\${source%,target=/scan,readonly}
[ "$(cat "$source/repository/:secret.txt")" = "staged colon path" ]
[ "\${@: -1}" = "./:secret.txt" ]
`,
      );

      const result = run(hook, [], {
        cwd: root,
        env: {
          ...hookEnvironment(root),
          PATH: `${fakeBin}:${process.env.PATH}`,
        },
      });

      assert.equal(result.status, 0, result.stderr);
    });

    it("does not require Docker when no files are staged", () => {
      const root = repository();
      const result = run(hook, [], { cwd: root, env: hookEnvironment(root) });
      assert.equal(result.status, 0, result.stderr);
    });

    it("scans a staged type change", () => {
      const root = repository();
      const fakeBin = path.join(root, "fake-bin");
      const marker = path.join(root, "docker-ran");
      mkdirSync(fakeBin);
      writeFileSync(path.join(root, "changed-type"), "regular file\n");
      git(root, "add", "changed-type");
      git(root, "commit", "--quiet", "--no-verify", "-m", "fixture");
      rmSync(path.join(root, "changed-type"));
      symlinkSync("target", path.join(root, "changed-type"));
      git(root, "add", "changed-type");

      executable(
        path.join(fakeBin, "docker"),
        '#!/usr/bin/env bash\nprintf ran >"$DOCKER_MARKER"\n',
      );

      const result = run(hook, [], {
        cwd: root,
        env: hookEnvironment(root, {
          DOCKER_MARKER: marker,
          PATH: `${fakeBin}:${process.env.PATH}`,
        }),
      });

      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(marker, "utf8"), "ran");
    });

    it("skips Secretlint when only a gitlink is staged", () => {
      const root = repository();
      const minimalBin = path.join(root, "minimal-bin");
      mkdirSync(minimalBin);
      symlinkSync("/usr/bin/git", path.join(minimalBin, "git"));
      symlinkSync("/usr/bin/mktemp", path.join(minimalBin, "mktemp"));
      writeFileSync(path.join(root, "content.txt"), "baseline\n");
      git(root, "add", "content.txt");
      git(root, "commit", "--quiet", "--no-verify", "-m", "fixture");
      const commit = run("git", ["rev-parse", "HEAD"], {
        cwd: root,
      }).stdout.trim();
      git(
        root,
        "update-index",
        "--add",
        "--cacheinfo",
        `160000,${commit},vendor/example`,
      );

      const result = run("/bin/bash", [hook], {
        cwd: root,
        env: hookEnvironment(root, { PATH: minimalBin }),
      });

      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, "");
    });
  });

  describe("failure handling and cleanup", () => {
    it("returns the secretlint container status and removes staged snapshots", () => {
      const root = repository();
      const fakeBin = path.join(root, "fake-bin");
      const snapshot = path.join(root, "snapshot-path");
      mkdirSync(fakeBin);
      writeFileSync(path.join(root, "secret.txt"), "credential\n");
      git(root, "add", "secret.txt");

      executable(
        path.join(fakeBin, "docker"),
        `#!/usr/bin/env bash
for argument in "$@"; do
  case "$argument" in
    type=bind,source=*,target=/scan,readonly)
      source=\${argument#type=bind,source=}
      source=\${source%,target=/scan,readonly}
      printf '%s' "$source" >"$SNAPSHOT_PATH"
      ;;
  esac
done
exit 23
`,
      );

      const result = run(hook, [], {
        cwd: root,
        env: {
          ...hookEnvironment(root),
          PATH: `${fakeBin}:${process.env.PATH}`,
          SNAPSHOT_PATH: snapshot,
        },
      });

      assert.equal(result.status, 23);
      assert.equal(existsSync(readFileSync(snapshot, "utf8")), false);
    });

    it("fails closed when listing staged files fails", () => {
      const root = repository();
      const fakeBin = path.join(root, "fake-bin");
      const diffCount = path.join(root, "diff-count");
      const dockerMarker = path.join(root, "docker-ran");
      mkdirSync(fakeBin);
      writeFileSync(path.join(root, "staged.txt"), "staged\n");
      git(root, "add", "staged.txt");

      executable(
        path.join(fakeBin, "git"),
        `#!/usr/bin/env bash
if [ "$1" = diff ]; then
  count=0
  [ ! -f "$DIFF_COUNT" ] || count=$(cat "$DIFF_COUNT")
  count=$((count + 1))
  printf '%s' "$count" >"$DIFF_COUNT"
  if [ "$count" -eq 2 ]; then
    exit 23
  fi
fi
exec /usr/bin/git "$@"
`,
      );
      executable(
        path.join(fakeBin, "docker"),
        '#!/usr/bin/env bash\nprintf ran >"$DOCKER_MARKER"\n',
      );

      const result = run(hook, [], {
        cwd: root,
        env: hookEnvironment(root, {
          DIFF_COUNT: diffCount,
          DOCKER_MARKER: dockerMarker,
          PATH: `${fakeBin}:${process.env.PATH}`,
        }),
      });

      assert.equal(result.status, 1);
      assert.match(result.stderr, /failed to list staged files/);
      assert.equal(existsSync(dockerMarker), false);
    });

    it("explains that Docker is required when staged files exist", () => {
      const root = repository();
      const minimalBin = path.join(root, "minimal-bin");
      mkdirSync(minimalBin);
      symlinkSync("/usr/bin/git", path.join(minimalBin, "git"));
      symlinkSync("/usr/bin/mktemp", path.join(minimalBin, "mktemp"));
      writeFileSync(path.join(root, "staged.txt"), "staged\n");
      git(root, "add", "staged.txt");

      const result = run("/bin/bash", [hook], {
        cwd: root,
        env: hookEnvironment(root, { PATH: minimalBin }),
      });

      assert.equal(result.status, 1);
      assert.match(result.stderr, /Docker is required to run secretlint/);
    });
  });

  describe("ignore rules", () => {
    it("scans staged content despite HOME, root, and nested ignore files", () => {
      const root = repository();
      const fakeBin = path.join(root, "fake-bin");
      const marker = path.join(root, "scan-marker");
      const env = hookEnvironment(root, {
        PATH: `${fakeBin}:${process.env.PATH}`,
        SCAN_MARKER: marker,
      });
      mkdirSync(fakeBin);
      mkdirSync(path.join(root, "nested"));
      writeFileSync(path.join(env.HOME, ".secretlintignore"), "nested/**\n");
      writeFileSync(path.join(root, ".secretlintignore"), "nested/**\n");
      writeFileSync(path.join(root, "nested/.secretlintignore"), "content.txt\n");
      writeFileSync(path.join(root, "nested/content.txt"), "staged content\n");
      git(root, "add", ".secretlintignore", "nested");

      executable(
        path.join(fakeBin, "docker"),
        `#!/usr/bin/env bash
set -euo pipefail
for argument in "$@"; do
  case "$argument" in
    --secretlintignore|--secretlintignore=*|*/.secretlintignore) exit 1 ;;
    type=bind,source=*,target=/scan,readonly)
      source=\${argument#type=bind,source=}
      source=\${source%,target=/scan,readonly}
      [ ! -e "$source/repository/.secretlintignore" ]
      [ ! -e "$source/repository/nested/.secretlintignore" ]
      [ "$(cat "$source/repository/nested/content.txt")" = "staged content" ]
      ;;
  esac
done
[ "\${@: -1}" = "./nested/content.txt" ]
printf scanned >"$SCAN_MARKER"
`,
      );

      const result = run(hook, [], { cwd: root, env });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(marker, "utf8"), "scanned");
    });
  });

  describe("Secretlint configuration", () => {
    it("uses committed Secretlint configuration from the index", () => {
      const root = repository();
      const fakeBin = path.join(root, "fake-bin");
      const marker = path.join(root, "config-found");
      mkdirSync(fakeBin);
      writeFileSync(
        path.join(root, ".secretlintrc.json"),
        '{"rules":[{"id":"@secretlint/secretlint-rule-preset-recommend"}]}\n',
      );
      writeFileSync(path.join(root, "content.txt"), "baseline\n");
      git(root, "add", ".secretlintrc.json", "content.txt");
      git(root, "commit", "--quiet", "--no-verify", "-m", "fixture");
      writeFileSync(path.join(root, ".secretlintrc.json"), '{"rules":[]}\n');
      writeFileSync(path.join(root, "content.txt"), "staged\n");
      git(root, "add", "content.txt");

      executable(
        path.join(fakeBin, "docker"),
        `#!/usr/bin/env bash
set -euo pipefail
for argument in "$@"; do
  case "$argument" in
    type=bind,source=*,target=/scan,readonly)
      source=\${argument#type=bind,source=}
      source=\${source%,target=/scan,readonly}
      [ "$(cat "$source/repository/.secretlintrc.json")" = '{"rules":[{"id":"@secretlint/secretlint-rule-preset-recommend"}]}' ]
      [ "$(cat "$source/repository/content.txt")" = "staged" ]
      printf found >"$CONFIG_MARKER"
      ;;
  esac
done
`,
      );

      const result = run(hook, [], {
        cwd: root,
        env: hookEnvironment(root, {
          CONFIG_MARKER: marker,
          PATH: `${fakeBin}:${process.env.PATH}`,
        }),
      });

      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(marker, "utf8"), "found");
    });
  });
});
