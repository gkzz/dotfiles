const { createRequire } = require("node:module");
const path = require("node:path");

// Register on the same resolver instance as the CLI, including with pnpm.
const fromTextlint = createRequire(require.resolve("textlint"));
const { registerResolveHook } = fromTextlint("@textlint/resolver");
const root = process.cwd();
const project = createRequire(path.join(root, "package.json"));

// The CLI joins candidate names to --rules-base-directory. Keep that base
// at the project root for relative files, but look up packages through Node.
registerResolveHook((candidate, { parentModule }) => {
  if (parentModule !== "config-loader" || !path.isAbsolute(candidate)) return;
  const name = path.relative(root, candidate);
  if (!name || name.startsWith("..")) return;
  // textlint tries the prefixed candidate first. Only this candidate still
  // distinguishes "textlint-rule-./rules/x" from "textlint-rule-rules/x".
  const file = /^textlint-(?:rule|filter-rule|plugin)-(\.{1,2}\/.*)$/.exec(name);
  if (file) {
    const absolute = path.resolve(root, file[1]);
    try {
      return { url: project.resolve(absolute) };
    } catch {
      // A thrown hook error makes textlint try the bare package name.
      // Keep the file path so import reports the missing or invalid file.
      return { url: absolute };
    }
  }
  try {
    return { url: project.resolve(name) };
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    // Let textlint resolve the original absolute file path.
  }
});
