const hints = new Map([
  ["模擬 Docker", "何を何に置き換えたのか分かるように書いてください。"],
  ["実 Docker", "Docker で何を実行するのかを具体的に書いてください。"],
  ["正本とします", "編集先を特定できるように、ファイル名やパスを示してください。"],
  ["正本と照合", "比較対象を特定できるように、ファイル名やパスを示してください。"],
]);

module.exports = ({ Syntax, RuleError, report, locator, getSource }) => ({
  [Syntax.Str](node) {
    const source = getSource(node);
    for (const [phrase, message] of hints) {
      for (const { index } of source.matchAll(new RegExp(phrase, "g"))) {
        const end = index + phrase.length;
        if (/[a-zA-Z0-9_$]$/.test(source.slice(0, index)) ||
            /^[a-zA-Z0-9_$]/.test(source.slice(end))) continue;
        report(node, new RuleError(message, { padding: locator.range([index, end]) }));
      }
    }
  },
});
