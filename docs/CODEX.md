# Codex Configuration

## Shared Configuration

mise の配布先は `~/.codex` です。`CODEX_HOME` を変更しても配布先は変わりません。
`AGENTS.override.md` がある場合、Codex は同じディレクトリの `AGENTS.md` よりそちらを優先します。

既存の設定を残したい場合は、適用前に[Codex 設定の退避と復元](TROUBLESHOOTING.md#codex-settings-backup-and-restore)を参照してください。

適用のたびに [shared.toml](../.config/codex/shared.toml) のサンドボックスと承認設定を上書きします。
承認は本人が行います。これは適用時の設定統一であり、管理者ポリシーによる強制ではありません。
CLI 引数や、優先順位の高い設定による変更は禁止しません。

[defaults.toml](../.config/codex/defaults.toml) は未設定の推論レベルやサブエージェント設定を補います。親のモデルは、`model` が未設定なら Codex が推奨モデルを選びます。
以前の適用で親のモデルが設定されている端末で自動選択を使うには、`~/.codex/config.toml` のトップレベルの `model` を削除して Codex を再起動します。
既存の値は上書きしないため、`/model` や端末の設定ファイルで変更した値は保持されます。
初回限定ではなく、キーを削除すると次回の適用で初期値に戻ります。
ソース側からキーを削除しても、マージ済みのキーは適用先に残ります。
MCP、プロジェクト信頼設定、その他の管理対象外のキーは保持します。認証ファイルは管理しません。

## Subagents

シンボリックリンクでは[定義を読み込めない場合](https://github.com/openai/codex/issues/40131)があるため、mise は定義を `~/.codex/agents/code-analysis.toml` にコピーします。
定義を変更したら[再適用](USAGE.md#apply-and-verify)し、Codex を再起動してください。

`code-analysis` は `[agents]` の既定値を使います。モデルの利用可否は認証先とアカウントに依存します。
設定済みの端末でサブエージェントのモデルを切り替えるときは、`~/.codex/config.toml` の `agents.default_subagent_model` を編集します。

## Local Settings

端末固有の指示は `~/.codex/AGENTS.md` の管理ブロック外に記載します。
端末固有設定は[設定例](../.config/codex/local.config.toml.example)を参考に、`~/.codex/config.toml` を編集します。
example 自体は読み込まれません。`file_opener` は端末側で設定し、VS Code なら `"vscode"` を指定します。
有効な設定値は[公式設定リファレンス](https://learn.chatgpt.com/docs/config-file/config-reference)を参照してください。

## Command Approval Rules

共通の承認ルールを変更するときは、[`.config/codex/shared.rules`](../.config/codex/shared.rules) を編集してください。
`~/.codex/rules/shared.rules` を直接編集すると、次回の適用時に変更が上書きされます。
端末固有の `local.rules` と、Codex が承認時に更新する `default.rules` は mise で管理しません。
[端末用のルール例](../.config/codex/local.rules.example)には GitHub の閲覧・検索用 allow を残しています。
これらはサンドボックス外での実行を許可するため、読み取り専用のサブコマンドに限定しています。
`gh api` 全体の許可は、更新操作も含むため追加していません。
既存 PC の local.rules に共通ルールが残っていても、自動削除は行いません。

サンドボックスはファイルやネットワークへのアクセスを制限し、ルールはコマンドの承認を判定します。
Codex 0.171.0 の[実装](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/core/src/exec_policy.rs)では、
一致する `prompt` ルールはサンドボックス内の操作にも承認を要求します。
`approvals_reviewer = "user"` は承認先を指定する設定であり、すべての操作を承認対象にはしません。
複数ルールの一致では `forbidden > prompt > allow` の順に制限の強い判定が優先されます。
既存の allow より prompt が優先されます。

ルールは引数の接頭辞に一致します。今回の対象は通常の `git push/rebase/reset/clean/restore`、
`git checkout --`、先頭の削除オプションを指定する `git branch`、`git stash drop/clear`、`rm` です。
`rm` は後続のオプションや順序に依存しません。次の表記や間接実行には限界があります。

- `git -C repo reset --hard` など、サブコマンド前のグローバルオプション
- `git branch --force --delete topic` や `git checkout HEAD -- file` など、異なる引数位置
- alias、スクリプト、別の削除コマンド、API やファイル編集ツールによる同等の操作
- 絶対パスの実行ファイル名。解決設定や `host_executable()` 定義によって一致が変わる

実行時には単純な shell wrapper のコマンド列を分解して評価しますが、変数展開や制御構文などは分解されない場合があります。
ルールはサンドボックスを補完するもので、完全なセキュリティ境界ではありません。
詳しくは[公式ルール仕様](https://learn.chatgpt.com/docs/agent-configuration/rules)を参照してください。

判定だけを確認するには次を使います。破壊的コマンド自体は実行しません。

```bash
codex execpolicy check --pretty --rules .config/codex/shared.rules -- git reset --hard HEAD
codex execpolicy check --pretty --rules .config/codex/shared.rules -- rm -rf directory
```

このコマンドは構文と判定の検証であり、実行時の承認 UI の検証ではありません。
直接渡した shell wrapper は実行時と同じように分解されるとは限りません。
