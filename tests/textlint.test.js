import assert from "node:assert/strict";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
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

const repeatedArticle = "📌 まず正本と照合し、実 Docker で確認してから正本と照合します。\n";

const technicalArticle = [
  "- 模擬 Dockerをテストします。",
  "- 実 Dockerを使います。",
  "- 正本とします。",
  "- 正本と照合します。",
  "",
].join("\n");

function isolatedEnvironment(cwd, extra = {}) {
  return {
    PATH: `${cwd}${path.delimiter}${process.env.PATH}`,
    HOME: process.env.HOME,
    // setup-mise keeps CI tools and state outside HOME.
    MISE_DATA_DIR: process.env.MISE_DATA_DIR,
    MISE_CACHE_DIR: process.env.MISE_CACHE_DIR,
    MISE_STATE_DIR: process.env.MISE_STATE_DIR,
    MISE_CONFIG_DIR: process.env.MISE_CONFIG_DIR,
    MISE_TRUSTED_CONFIG_PATHS: repositoryRoot,
    MISE_NODE_VERSION: "18.0.0",
    ...extra,
  };
}

function createCallerProject(t, label, sourceText) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), `textlint ${label} `));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const skill = path.join(cwd, "skill");
  symlinkSync(path.join(repositoryRoot, ".agents/skills/textlint"), skill, "dir");
  writeFileSync(path.join(cwd, ".textlintignore"), "skip.md\n");
  const included = path.join(cwd, "keep article.md");
  writeFileSync(path.join(cwd, "skip.md"), sourceText);
  // Fail if the launcher resolves node from the caller's PATH.
  writeFileSync(path.join(cwd, "node"), "#!/bin/sh\nexit 87\n", { mode: 0o755 });
  return { cwd, skill, included };
}

function writeProjectMarkerRule(file, message = "project marker") {
  writeFileSync(
    file,
    `module.exports = ({ Syntax, RuleError, report }) => ({ [Syntax.Str](node) { report(node, new RuleError(${JSON.stringify(message)})); } });\n`,
  );
}

function installProjectMarkerRule(cwd) {
  const ruleDirectory = path.join(cwd, "node_modules/textlint-rule-project-marker");
  mkdirSync(ruleDirectory, { recursive: true });
  writeFileSync(
    path.join(ruleDirectory, "package.json"),
    '{"name":"textlint-rule-project-marker","main":"index.cjs"}',
  );
  writeProjectMarkerRule(path.join(ruleDirectory, "index.cjs"));
}

// In the Codex Linux sandbox, spawnSync pipes can report EPERM or lose JSON
// even when the CLI completed. Each caller project has its own temporary cwd.
function runTextlint(command, args, { cwd, env }) {
  const output = path.join(cwd, "stdout.json");
  const fd = openSync(output, "w", 0o600);
  try {
    const result = run(command, args, { cwd, env, stdio: ["ignore", fd, "pipe"] });
    return { ...result, stdout: readFileSync(output, "utf8") };
  } finally {
    closeSync(fd);
  }
}

function lintWithSkill(cwd, skill, language, expected, ...files) {
  const result = runTextlint(
    "/bin/bash",
    ["-p", path.join(skill, "scripts", `lint-${language}.sh`), ...files],
    { cwd, env: isolatedEnvironment(cwd) },
  );
  assert.ifError(result.error);
  assertExit(result, expected, `dotfiles ${language === "ja" ? "Japanese" : "English"} rules`);
  return JSON.parse(result.stdout);
}

function createDockerPreflightCase(t, mode) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), `textlint docker ${mode} `));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const bin = path.join(cwd, "bin");
  mkdirSync(bin);
  for (const utility of ["chmod", "cp", "dirname", "mkdir", "mktemp", "rm"]) {
    const systemUtility = ["/usr/bin", "/bin"]
      .map((directory) => path.join(directory, utility))
      .find(existsSync);
    if (systemUtility) symlinkSync(systemUtility, path.join(bin, utility));
  }
  const source = readFileSync(
    path.join(repositoryRoot, ".agents/skills/textlint/scripts/lint-docker.sh"),
    "utf8",
  );
  const script = path.join(cwd, "lint-docker.sh");
  writeFileSync(
    script,
    source.replace(
      /^export PATH=.*$/m,
      `export PATH="${bin}"`,
    ),
    { mode: 0o755 },
  );
  writeFileSync(path.join(cwd, "guide.md"), "A short sentence is clear.\n");
  if (mode !== "missing-cli") {
    writeFileSync(
      path.join(bin, "docker"),
      mode === "daemon"
        ? "#!/bin/sh\n[ \"$1\" = info ] && exit 1\nexit 0\n"
        : "#!/bin/sh\n[ \"$1\" = info ] && exit 0\n[ \"$1\" = image ] && exit 0\nexit 0\n",
      { mode: 0o755 },
    );
  }
  return { cwd, script };
}

describe("documentation lint integration", () => {
  it("respects the calling project's .textlintignore through the skill link", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "Japanese", "作業を行う。\n");
    assert.deepEqual(lintWithSkill(cwd, skill, "ja", 0, "./skip.md"), []);
    writeFileSync(included, "作業する。\n");
    assert.deepEqual(lintWithSkill(cwd, skill, "ja", 0, "./keep article.md", "./skip.md"), [
      { filePath: realpathSync(included), messages: [] },
    ]);
    const article = "作業を行う。\n";
    writeFileSync(included, article);
    const findings = lintWithSkill(cwd, skill, "ja", 1, "./keep article.md", "./skip.md");
    assert.deepEqual(findings.map((item) => item.filePath), [realpathSync(included)]);
    assert.match(findings[0].messages[0].ruleId, /ja-no-redundant-expression/);
    assert.equal(readFileSync(included, "utf8"), article);
  });

  it("uses a project .textlintrc.json and its local rule while keeping the project's ignore file", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "project config", "A short sentence is clear.\n");
    installProjectMarkerRule(cwd);
    writeFileSync(path.join(cwd, ".textlintrc.json"), '{"rules":{"project-marker":true}}');

    const skipped = lintWithSkill(cwd, skill, "en", 0, "./skip.md");
    assert.deepEqual(skipped, []);
    writeFileSync(included, "A short sentence is clear.\n");
    const findings = lintWithSkill(cwd, skill, "en", 1, "./keep article.md");
    assert.equal(findings.length, 1);
    assert.equal(findings[0].messages[0].ruleId, "project-marker");
    assert.equal(findings[0].messages[0].message, "project marker");
  });

  it("uses the textlint field from the caller's package.json and its local rule", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "package config", "A short sentence is clear.\n");
    installProjectMarkerRule(cwd);
    writeFileSync(
      path.join(cwd, "package.json"),
      '{"textlint":{"rules":{"project-marker":true}}}',
    );
    writeFileSync(included, "A short sentence is clear.\n");

    const findings = lintWithSkill(cwd, skill, "en", 1, "./keep article.md");
    assert.equal(findings[0].messages[0].ruleId, "project-marker");
    assert.equal(findings[0].messages[0].message, "project marker");
  });

  it("loads a rule file referenced by a relative path from the project config", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "relative rule", "A short sentence is clear.\n");
    writeProjectMarkerRule(path.join(cwd, "marker.cjs"));
    writeFileSync(path.join(cwd, ".textlintrc.json"), '{"rules":{"./marker.cjs":true}}');
    writeFileSync(included, "A short sentence is clear.\n");

    const findings = lintWithSkill(cwd, skill, "en", 1, "./keep article.md");
    assert.equal(findings[0].messages[0].ruleId, "./marker.cjs");
    assert.equal(findings[0].messages[0].message, "project marker");
  });

  it("resolves a package.json textlint rule from a parent node_modules directory", (t) => {
    const { cwd: parent } = createCallerProject(t, "parent module", "A short sentence is clear.\n");
    const child = path.join(parent, "child");
    mkdirSync(child);
    const skill = path.join(child, "skill");
    symlinkSync(path.join(repositoryRoot, ".agents/skills/textlint"), skill, "dir");
    writeFileSync(path.join(child, ".textlintignore"), "skip.md\n");
    const included = path.join(child, "keep article.md");
    writeFileSync(included, "A short sentence is clear.\n");

    installProjectMarkerRule(parent);
    writeFileSync(
      path.join(child, "package.json"),
      '{"textlint":{"rules":{"project-marker":true}}}',
    );

    const findings = lintWithSkill(child, skill, "en", 1, "./keep article.md");
    assert.equal(findings[0].messages[0].ruleId, "project-marker");
    assert.equal(findings[0].messages[0].message, "project marker");
  });

  it("selects .textlintrc.json and ignores a .textlintrc.json.json neighbor", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "config suffix", "A short sentence is clear.\n");
    installProjectMarkerRule(cwd);
    writeFileSync(path.join(cwd, ".textlintrc.json"), '{"rules":{"project-marker":true}}');
    writeFileSync(path.join(cwd, ".textlintrc.json.json"), '{"rules":{"missing-rule":true}}');
    writeFileSync(included, "A short sentence is clear.\n");

    const findings = lintWithSkill(cwd, skill, "en", 1, "./keep article.md");
    assert.equal(findings[0].messages[0].ruleId, "project-marker");
    assert.equal(findings[0].messages[0].message, "project marker");
  });

  for (const exportsMap of [undefined, { ".": "./check.cjs" }]) {
    it(`prefers ./rules/check.cjs over node_modules/rules with exports ${exportsMap ? "restricted" : "unrestricted"}`, (t) => {
      const { cwd, skill, included } = createCallerProject(t, "same rule path", "A short sentence is clear.\n");
      const localRule = path.join(cwd, "rules/check.cjs");
      const packageDirectory = path.join(cwd, "node_modules/rules");
      mkdirSync(path.dirname(localRule), { recursive: true });
      mkdirSync(packageDirectory, { recursive: true });
      writeProjectMarkerRule(localRule, "local rule");
      writeProjectMarkerRule(path.join(packageDirectory, "check.cjs"), "package rule");
      writeFileSync(
        path.join(packageDirectory, "package.json"),
        JSON.stringify({
          name: "rules",
          main: "check.cjs",
          ...(exportsMap ? { exports: exportsMap } : {}),
        }),
      );
      writeFileSync(path.join(cwd, ".textlintrc.json"), '{"rules":{"./rules/check.cjs":true}}');
      writeFileSync(included, "A short sentence is clear.\n");

      const findings = lintWithSkill(cwd, skill, "en", 1, "./keep article.md");
      assert.equal(findings[0].messages[0].message, "local rule");
    });
  }

  it("does not resolve a missing relative rule through a same-named node_modules package", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "missing local rule", "A short sentence is clear.\n");
    const packageDirectory = path.join(cwd, "node_modules/rules");
    mkdirSync(packageDirectory, { recursive: true });
    writeProjectMarkerRule(path.join(packageDirectory, "check.cjs"), "package rule");
    writeFileSync(
      path.join(packageDirectory, "package.json"),
      '{"name":"rules","main":"check.cjs"}',
    );
    writeFileSync(path.join(cwd, ".textlintrc.json"), '{"rules":{"./rules/check.cjs":true}}');
    writeFileSync(included, "A short sentence is clear.\n");

    const result = runTextlint(
      "/bin/bash",
      ["-p", path.join(skill, "scripts/lint-en.sh"), "./keep article.md"],
      { cwd, env: isolatedEnvironment(cwd) },
    );
    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /package rule/);
    assert.match(result.stdout + result.stderr, /check\.cjs|not found|Failed to load|No rules found/i);
  });

  it("prefers .cjs over .json and package.json textlint, then .json over package.json", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "config precedence", "A short sentence is clear.\n");
    writeProjectMarkerRule(path.join(cwd, "cjs-marker.cjs"), "cjs config");
    writeProjectMarkerRule(path.join(cwd, "json-marker.cjs"), "json config");
    writeProjectMarkerRule(path.join(cwd, "package-marker.cjs"), "package config");
    writeFileSync(
      path.join(cwd, ".textlintrc.cjs"),
      'module.exports = { rules: { "./cjs-marker.cjs": true } };\n',
    );
    writeFileSync(
      path.join(cwd, ".textlintrc.json"),
      '{"rules":{"./json-marker.cjs":true}}',
    );
    writeFileSync(
      path.join(cwd, "package.json"),
      '{"textlint":{"rules":{"./package-marker.cjs":true}}}',
    );
    writeFileSync(included, "A short sentence is clear.\n");

    const runAndReadMessage = () =>
      lintWithSkill(cwd, skill, "en", 1, "./keep article.md")[0].messages[0].message;
    assert.equal(runAndReadMessage(), "cjs config");
    rmSync(path.join(cwd, ".textlintrc.cjs"));
    assert.equal(runAndReadMessage(), "json config");
    rmSync(path.join(cwd, ".textlintrc.json"));
    assert.equal(runAndReadMessage(), "package config");

    writeFileSync(
      path.join(cwd, ".textlintrc.json"),
      '{"rules":{"./json-marker.cjs":true}}',
    );
    writeFileSync(path.join(cwd, ".textlintrc.cjs"), "module.exports = { invalid syntax;\n");
    const malformed = runTextlint(
      "/bin/bash",
      ["-p", path.join(skill, "scripts/lint-en.sh"), "./keep article.md"],
      { cwd, env: isolatedEnvironment(cwd) },
    );
    assert.ifError(malformed.error);
    assert.notEqual(malformed.status, 0);
    assert.doesNotMatch(malformed.stdout, /package config|json config/);
  });

  it("uses dotfiles rules for a child project without config, ignoring parent config", (t) => {
    const { cwd: parent } = createCallerProject(t, "parent config only", "A short sentence is clear.\n");
    installProjectMarkerRule(parent);
    writeFileSync(path.join(parent, ".textlintrc.json"), '{"rules":{"project-marker":true}}');
    const child = path.join(parent, "child");
    mkdirSync(child);
    const skill = path.join(child, "skill");
    symlinkSync(path.join(repositoryRoot, ".agents/skills/textlint"), skill, "dir");
    writeFileSync(path.join(child, ".textlintignore"), "skip.md\n");
    const article = path.join(child, "keep article.md");
    writeFileSync(
      article,
      "In order to improve writing, authors should use clear words that readers can understand easily.\n",
    );

    const findings = lintWithSkill(child, skill, "en", 1, "./keep article.md");
    assert.ok(findings[0].messages.some((message) => message.ruleId === "write-good"));
    assert.ok(findings[0].messages.every((message) => message.ruleId !== "project-marker"));
  });

  it("reports an invalid caller config instead of silently falling back", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "broken project config", "A short sentence is clear.\n");
    writeFileSync(path.join(cwd, ".textlintrc.json"), "{ invalid json");
    writeFileSync(included, "A short sentence is clear.\n");
    const result = runTextlint(
      "/bin/bash",
      ["-p", path.join(skill, "scripts/lint-en.sh"), "./keep article.md"],
      { cwd, env: isolatedEnvironment(cwd) },
    );
    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /config|JSON|parse|no rules/i);
  });

  it("uses dotfiles rules when --dotfiles is specified", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "explicit dotfiles", "A short sentence is clear.\n");
    installProjectMarkerRule(cwd);
    writeFileSync(path.join(cwd, ".textlintrc.json"), '{"rules":{"project-marker":true}}');
    writeFileSync(
      included,
      "In order to improve writing, authors should use clear words that readers can understand easily.\n",
    );
    const findings = lintWithSkill(cwd, skill, "en", 1, "--dotfiles", "./keep article.md");
    assert.ok(findings[0].messages.some((message) => message.ruleId === "write-good"));
    assert.ok(findings[0].messages.every((message) => message.ruleId !== "project-marker"));
  });

  it("accepts an explicit ignore path before the target files", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "custom ignore", "作業を行う。\n");
    mkdirSync(path.join(cwd, "config"));
    writeFileSync(path.join(cwd, "config/custom.ignore"), "keep article.md\n");
    writeFileSync(included, "作業する。\n");
    const result = runTextlint(
      "/bin/bash",
      [
        "-p",
        path.join(skill, "scripts/lint-ja.sh"),
        "--ignore-path",
        "config/custom.ignore",
        "./keep article.md",
        "./skip.md",
      ],
      { cwd, env: isolatedEnvironment(cwd) },
    );
    assert.ifError(result.error);
    assertExit(result, 1, "explicit ignore path replaces the default");
    assert.deepEqual(JSON.parse(result.stdout).map((entry) => entry.filePath), [
      realpathSync(path.join(cwd, "skip.md")),
    ]);
  });

  it("applies the English rules and respects the calling project's ignore file", (t) => {
    const { cwd, skill, included } = createCallerProject(
      t,
      "English",
      "In order to improve writing, use clear words.\n",
    );
    assert.deepEqual(lintWithSkill(cwd, skill, "en", 0, "./skip.md"), []);
    writeFileSync(included, "Clear writing helps readers understand instructions.\n");
    assert.deepEqual(lintWithSkill(cwd, skill, "en", 0, "./keep article.md", "./skip.md"), [
      { filePath: realpathSync(included), messages: [] },
    ]);

    const verboseSentence = "In order to improve writing, authors should use clear words that readers can understand easily.";
    writeFileSync(included, `${verboseSentence}\n`);
    const styleFindings = lintWithSkill(cwd, skill, "en", 1, "./keep article.md");
    assert.deepEqual(styleFindings.map((item) => item.filePath), [realpathSync(included)]);
    assert.ok(styleFindings[0].messages.some((message) => message.ruleId === "write-good"));

    const longSentence = `This ${Array(35).fill("carefully").join(" ")} written sentence contains far too many words for the configured limit.`;
    writeFileSync(included, `${longSentence}\n`);
    const lengthFindings = lintWithSkill(cwd, skill, "en", 1, "./keep article.md");
    assert.ok(lengthFindings[0].messages.some((message) => message.ruleId === "en-max-word-count"));
    assert.equal(readFileSync(included, "utf8"), `${longSentence}\n`);
  });

  it("warns on the four vague technical phrases without changing the document", (t) => {
    const { cwd, skill, included } = createCallerProject(
      t,
      "technical target",
      "A short sentence is clear.\n",
    );
    writeFileSync(included, technicalArticle);
    const [result] = lintWithSkill(cwd, skill, "ja", 0, "./keep article.md");
    const hints = [/何を何に置き換え/, /Docker で何を実行/, /編集先.*パス/, /比較対象.*パス/];
    assert.equal(result.messages.length, hints.length);
    for (const [index, warning] of result.messages.entries()) {
      assert.equal(warning.ruleId, "../.config/textlint/technical-target.cjs");
      assert.equal(warning.severity, 1);
      assert.equal(warning.line, index + 1);
      assert.equal(warning.column, 3);
      assert.match(warning.message, hints[index]);
      assert.equal(warning.fix, undefined);
    }
    const [english] = lintWithSkill(cwd, skill, "en", 0, "./keep article.md");
    assert.deepEqual(english.messages, []);

    const fix = runTextlint(
      process.execPath,
      [
        path.join(repositoryRoot, "node_modules/textlint/bin/textlint.js"),
        "--rules-base-directory",
        path.join(repositoryRoot, "node_modules"),
        "--config",
        path.join(repositoryRoot, ".config/textlint/.textlintrc.ja.json"),
        "--format",
        "json",
        "--fix",
        "./keep article.md",
      ],
      { cwd, env: isolatedEnvironment(cwd) },
    );
    assert.ifError(fix.error);
    assertExit(fix, 0, "technical phrase fixes");
    assert.equal(readFileSync(included, "utf8"), technicalArticle);
  });

  it("reports exact UTF-16 ranges for repeated and mixed phrases after an emoji", (t) => {
    const { cwd, skill, included } = createCallerProject(t, "ranges", repeatedArticle);
    writeFileSync(included, repeatedArticle);
    const [result] = lintWithSkill(cwd, skill, "ja", 0, "./keep article.md");
    assert.deepEqual(
      result.messages.map(({ line, column, range, loc }) => [
        line, column, loc.end.column, range, repeatedArticle.slice(...range),
      ]),
      [
        [1, 6, 11, [5, 10], "正本と照合"],
        [1, 13, 21, [12, 20], "実 Docker"],
        [1, 29, 34, [28, 33], "正本と照合"],
      ],
    );
  });

  it("does not warn on specific wording, natural uses, or code", (t) => {
    const { cwd, skill, included } = createCallerProject(
      t,
      "technical target negative",
      "A short sentence is clear.\n",
    );
    writeFileSync(
      included,
      [
        "`docker` コマンドをテスト用スクリプトに置き換えます。",
        "Docker コンテナで Secretlint を実行します。",
        "承認ルールを変更するときは、`.config/codex/shared.rules` を編集してください。",
        "更新時は、配布用のコピーと renodash の `examples/skills` にある対応ファイルを比較します。",
        "契約書の正本を保管します。",
        "模擬試験を受けます。",
        "foo_正本と照合_bar は識別子です。",
        "a正本と照合。正本と照合0。$正本と照合。正本と照合_。",
        "`正本と照合済み_flag`、`正本と照合ＩＤ`、`正本と照合β`",
        "",
        "`模擬 Docker / 実 Docker / 正本とします / 正本と照合`",
        "",
        "     const 模擬Docker = \"正本とします\";",
        "",
        "```js",
        "const simulatedDocker = \"正本と照合\";",
        "```",
        "",
      ].join("\n"),
    );
    const findings = lintWithSkill(cwd, skill, "ja", 0, "./keep article.md");
    assert.equal(
      findings.flatMap((entry) => entry.messages).filter((message) =>
        String(message.ruleId).includes("technical-target")
      ).length,
      0,
    );

    writeFileSync(included, "A short sentence is clear.\n");
    const english = lintWithSkill(cwd, skill, "en", 0, "./keep article.md");
    assert.deepEqual(english[0].messages, []);
  });

  it("isolates the selected rules from caller module paths and credentials", (t) => {
    const { cwd, skill, included } = createCallerProject(
      t,
      "environment",
      "A short sentence is clear.\n",
    );
    const marker = path.join(cwd, "injection-marker");
    const environmentMarker = path.join(cwd, "child-environment");
    const preload = path.join(cwd, "preload.cjs");
    const injectedPackage = path.join(cwd, "node_modules", "textlint-rule-write-good");
    const isolatedHome = path.join(cwd, "isolated-home");
    const trustedBin = path.join(isolatedHome, ".local", "bin");
    const fakeBin = path.join(cwd, "fake-bin");
    const nodeWrapper = path.join(cwd, "selected-node");
    const trustedMise = path.join(trustedBin, "mise");
    const fakeMise = path.join(fakeBin, "mise");
    const fakeMiseMarker = path.join(cwd, "fake-mise-ran");

    mkdirSync(injectedPackage, { recursive: true });
    mkdirSync(trustedBin, { recursive: true });
    mkdirSync(fakeBin, { recursive: true });
    writeFileSync(
      preload,
      `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "preloaded");\n`,
    );
    writeFileSync(
      path.join(injectedPackage, "package.json"),
      '{"name":"textlint-rule-write-good","main":"index.cjs"}',
    );
    writeFileSync(
      path.join(injectedPackage, "index.cjs"),
      `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "NODE_PATH loaded");\nmodule.exports = {};\n`,
    );
    writeFileSync(
      nodeWrapper,
      `#!/bin/sh\nprintf '%s\\n' "\${GITHUB_TOKEN-unset}" "\${AWS_SECRET_ACCESS_KEY-unset}" "\${NODE_OPTIONS-unset}" "\${NODE_PATH-unset}" > ${JSON.stringify(environmentMarker)}\nexec ${JSON.stringify(process.execPath)} "$@"\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      trustedMise,
      `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(nodeWrapper)}\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      fakeMise,
      `#!/bin/sh\nprintf '%s\\n' 'executed' > ${JSON.stringify(fakeMiseMarker)}\nexit 92\n`,
      { mode: 0o755 },
    );

    writeFileSync(included, "A short sentence is clear.\n");
    const result = runTextlint(
      "/bin/bash",
      ["-p", path.join(skill, "scripts/lint-en.sh"), "./keep article.md"],
      {
        cwd,
        env: isolatedEnvironment(cwd, {
          HOME: isolatedHome,
          PATH: `${fakeBin}${path.delimiter}${cwd}${path.delimiter}${process.env.PATH}`,
          NODE_OPTIONS: `--require="${preload}"`,
          NODE_PATH: path.join(cwd, "node_modules"),
          GITHUB_TOKEN: "test-token-value",
          AWS_SECRET_ACCESS_KEY: "test-secret-value",
        }),
      },
    );
    assert.ifError(result.error);
    assertExit(result, 0, "isolated English rule execution");
    assert.deepEqual(JSON.parse(result.stdout), [
      { filePath: realpathSync(included), messages: [] },
    ]);
    assert.equal(existsSync(marker), false);
    assert.equal(existsSync(fakeMiseMarker), false);
    assert.deepEqual(readFileSync(environmentMarker, "utf8").trim().split("\n"), [
      "unset",
      "unset",
      "unset",
      "unset",
    ]);
  });

  it("explains how to install missing dotfiles dependencies", (t) => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), "textlint missing "));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const scripts = ["lint-ja.sh", "lint.sh"];
    for (const name of scripts) {
      const script = path.join(".agents/skills/textlint/scripts", name);
      mkdirSync(path.dirname(path.join(cwd, script)), { recursive: true });
      copyFileSync(path.join(repositoryRoot, script), path.join(cwd, script));
    }
    const script = ".agents/skills/textlint/scripts/lint-ja.sh";
    const result = run("/bin/bash", ["-p", script, "README.md"], { cwd });
    assertExit(result, 2, "missing dependencies");
    assert.match(result.stderr, /mise exec -- pnpm install --frozen-lockfile/);
  });

  it("rejects an explicit ignore path that does not exist", (t) => {
    const { cwd, skill } = createCallerProject(t, "invalid inputs", "A short sentence is clear.\n");
    const result = run(
      "/bin/bash",
      ["-p", path.join(skill, "scripts/lint-en.sh"), "--ignore-path", "./missing.ignore", "./skip.md"],
      { cwd, env: isolatedEnvironment(cwd) },
    );
    assertExit(result, 2, "missing explicit ignore file");
    assert.match(result.stderr, /readable ignore file/);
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
    for (const name of [
      ".textlintrc.ja.json",
      ".textlintignore",
      "technical-target.cjs",
    ]) {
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

it("matches local findings in the isolated container", {
  skip: process.env.TEXTLINT_TEST_DOCKER !== "1",
}, (t) => {
  const { cwd, skill, included } = createCallerProject(t, "Docker", "作業を行う。\n");
  const dockerLint = (lang, ...files) =>
    run("/bin/bash", ["-p", path.join(skill, "scripts/lint-docker.sh"), lang, ...files], { cwd });

  for (const [lang, article, expected = 1] of [
    ["ja", "作業を行う。\n"],
    ["en", "In order to improve writing, use clear words.\n"],
    ["ja", technicalArticle, 0],
    ["ja", repeatedArticle, 0],
  ]) {
    writeFileSync(included, article);
    const files = ["./keep article.md", "./skip.md"];
    const [local] = lintWithSkill(cwd, skill, lang, expected, ...files);
    const result = dockerLint(lang, ...files);
    assert.ifError(result.error);
    assertExit(result, expected, lang);
    assert.deepEqual(JSON.parse(result.stdout), [
      { filePath: "/work/keep article.md", messages: local.messages },
    ]);
    assert.equal(readFileSync(included, "utf8"), article);
  }

  symlinkSync(included, path.join(cwd, "link.md"));
  for (const file of ["link.md", "../outside.md", included]) {
    assertExit(dockerLint("en", file), 2, file);
  }

  mkdirSync(path.join(cwd, "linked-dir-target"));
  writeFileSync(path.join(cwd, "linked-dir-target/guide.md"), "A short sentence is clear.\n");
  symlinkSync(path.join(cwd, "linked-dir-target"), path.join(cwd, "linked-dir"));
  assertExit(dockerLint("en", "linked-dir/guide.md"), 2, "symlinked parent directory");

  writeFileSync(path.join(cwd, "custom.ignore"), "keep article.md\n");
  writeFileSync(path.join(cwd, "skip.md"), "In order to improve writing, use clear words.\n");
  const customIgnore = dockerLint(
    "en",
    "--ignore-path",
    "custom.ignore",
    "./keep article.md",
    "./skip.md",
  );
  assert.ifError(customIgnore.error);
  assertExit(customIgnore, 1, "Docker explicit ignore path replaces the default");
  assert.deepEqual(JSON.parse(customIgnore.stdout).map((entry) => entry.filePath), [
    "/work/skip.md",
  ]);
  assertExit(dockerLint("en", "./missing.md"), 2, "missing Docker target");

  rmSync(path.join(cwd, ".textlintignore"));
  writeFileSync(path.join(cwd, "external.ignore"), "skip.md\n");
  symlinkSync(path.join(cwd, "external.ignore"), path.join(cwd, ".textlintignore"));
  assertExit(dockerLint("en", "./skip.md"), 2, "symlinked .textlintignore");
});

it("explains Docker preflight failures", (t) => {
  const cases = [
    ["missing-cli", /Docker CLI not found/],
    ["daemon", /Cannot connect to the Docker daemon/],
    ["missing-image", /Missing Docker image: dotfiles-textlint:local/],
  ];
  for (const [mode, diagnostic] of cases) {
    const { cwd, script } = createDockerPreflightCase(t, mode);
    const result = run(
      "/bin/bash",
      ["-p", script, "en", "./guide.md"],
      { cwd, env: { HOME: process.env.HOME, PATH: path.join(cwd, "bin") } },
    );
    assertExit(result, 2, `Docker preflight ${mode}`);
    assert.match(result.stderr, diagnostic);
    if (mode === "missing-image") {
      assert.match(result.stderr, /docker build -f \.config\/textlint\/Dockerfile/);
    } else {
      assert.doesNotMatch(result.stderr, /docker build/);
    }
  }
});

it("removes Docker proxy variables before starting the textlint entrypoint", {
  skip: process.env.TEXTLINT_TEST_DOCKER !== "1",
}, (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "textlint docker env "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const probe = path.join(cwd, "textlint.js");
  writeFileSync(probe, "console.log(JSON.stringify(Object.keys(process.env)));\n", { mode: 0o644 });
  const proxies = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"]
    .flatMap((key) => [key, key.toLowerCase()]);
  const result = run("docker", [
    "run", "--rm", "--pull=never", "--network", "none", "--read-only",
    "--mount",
    `type=bind,src=${probe},dst=/opt/textlint/node_modules/textlint/bin/textlint.js,readonly`,
    ...proxies.flatMap((key) => ["--env", `${key}=dummy.invalid`]),
    "dotfiles-textlint:local",
  ]);
  assert.ifError(result.error);
  assertExit(result, 0, "Docker proxy environment isolation");
  assert.deepEqual(JSON.parse(result.stdout), ["PATH"]);
});
