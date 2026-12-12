import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { assertExit, repositoryRoot, run } from "./helpers/process.js";

describe("documentation lint integration", () => {
  it("respects the calling project's .textlintignore through the skill link", (t) => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), "textlint project "));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const skill = path.join(cwd, "skill");
    symlinkSync(path.join(repositoryRoot, ".agents/skills/textlint"), skill, "dir");
    writeFileSync(path.join(cwd, ".textlintignore"), "skip.md\n");
    writeFileSync(path.join(cwd, "skip.md"), "作業を行う。\n");
    const included = path.join(cwd, "keep article.md");
    // Fail if the launcher resolves node from the caller's PATH.
    writeFileSync(path.join(cwd, "node"), "#!/bin/sh\nexit 87\n", { mode: 0o755 });
    writeFileSync(path.join(cwd, ".textlintrc.json"), '{"rules":{"missing-rule":true}}');
    const lint = (expected, ...files) => {
      const result = run("bash", [path.join(skill, "scripts/lint-ja.sh"), ...files], {
        cwd,
        env: {
          ...process.env,
          PATH: cwd + path.delimiter + process.env.PATH,
          MISE_NODE_VERSION: "18.0.0",
        },
      });
      assertExit(result, expected, "dotfiles Japanese rules");
      return JSON.parse(result.stdout);
    };

    assert.deepEqual(lint(0, "./skip.md"), []);
    writeFileSync(included, "作業する。\n");
    assert.deepEqual(lint(0, "./keep article.md", "./skip.md"), [
      { filePath: realpathSync(included), messages: [] },
    ]);
    const article = "作業を行う。\n";
    writeFileSync(included, article);
    const findings = lint(1, "./keep article.md", "./skip.md");
    assert.deepEqual(findings.map((item) => item.filePath), [realpathSync(included)]);
    assert.match(findings[0].messages[0].ruleId, /ja-no-redundant-expression/);
    assert.equal(readFileSync(included, "utf8"), article);
  });

  it("explains how to install missing dotfiles dependencies", (t) => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), "textlint missing "));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const script = ".agents/skills/textlint/scripts/lint-ja.sh";
    mkdirSync(path.dirname(path.join(cwd, script)), { recursive: true });
    copyFileSync(path.join(repositoryRoot, script), path.join(cwd, script));
    const result = run("bash", [script, "README.md"], { cwd });
    assertExit(result, 2, "missing dependencies");
    assert.match(result.stderr, /mise exec -- pnpm install --frozen-lockfile/);
  });

  it("uses the production script and ignore file to select documentation", (t) => {
    // macOS temporary paths can resolve from /var to /private/var.
    const cwd = realpathSync(
      mkdtempSync(path.join(os.tmpdir(), "dotfiles-textlint-")),
    );
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    for (const name of [
      "README.md",
      "docs/nested/guide.md",
      ".agents/skills/example/SKILL.md",
      ".agents/skills/renodash-dashboard/SKILL.md",
      ".agents/skills/renodash-weekly-review/SKILL.md",
      "other/note.md",
      "node_modules/example/skip.md",
      ".git/skip.md",
    ]) {
      const file = path.join(cwd, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, "テストです。\n");
    }
    for (const name of [".textlintrc.ja.json", ".textlintignore"]) {
      const relative = path.join(".config/textlint", name);
      mkdirSync(path.dirname(path.join(cwd, relative)), { recursive: true });
      writeFileSync(
        path.join(cwd, relative),
        readFileSync(path.join(repositoryRoot, relative)),
      );
    }
    // Resolve the production rules and executable without installing dependencies.
    symlinkSync(
      path.join(repositoryRoot, "node_modules/textlint"),
      path.join(cwd, "node_modules/textlint"),
      "dir",
    );
    symlinkSync(
      path.join(
        repositoryRoot,
        "node_modules/textlint-rule-preset-ja-technical-writing",
      ),
      path.join(cwd, "node_modules/textlint-rule-preset-ja-technical-writing"),
      "dir",
    );
    const { scripts } = JSON.parse(
      readFileSync(path.join(repositoryRoot, "package.json"), "utf8"),
    );
    const result = run(
      "/bin/sh",
      [
        "-c",
        `${scripts["lint:docs"]} --format json --output-file results.json`,
      ],
      {
        cwd,
        env: {
          ...process.env,
          PATH: `${path.join(repositoryRoot, "node_modules/.bin")}${path.delimiter}${process.env.PATH}`,
        },
      },
    );
    assertExit(result, 0, "production documentation lint command");
    assert.deepEqual(
      JSON.parse(readFileSync(path.join(cwd, "results.json"), "utf8"))
        .map((entry) =>
          path.relative(cwd, entry.filePath).split(path.sep).join("/"),
        )
        .sort(),
      [".agents/skills/example/SKILL.md", "README.md", "docs/nested/guide.md"],
    );
  });
});
