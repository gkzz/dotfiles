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
      if (!phrase) continue;
      let from = 0;
      while (true) {
        const index = source.indexOf(phrase, from);
        if (index === -1) break;
        const end = index + phrase.length;
        from = end;
        const neighbors = source.charAt(index - 1) + source.charAt(end);
        if (/[a-zA-Z0-9_$]/.test(neighbors)) continue;
        report(node, new RuleError(message, { padding: locator.range([index, end]) }));
      }
    }
  },
});
