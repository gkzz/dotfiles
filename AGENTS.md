README.md

## エージェント設定の変更

- このファイルには dotfiles 固有の開発ルールを記載します。全プロジェクトに配布する委譲方針と開発コマンドの選び方は `.config/codex/AGENTS.md` で管理してください。
- スキルやサブエージェントを追加・更新するときは、`docs/SKILLS.md` の管理方針に従ってください。
- 配布方法を変えるときは、`mise.toml` と関連テストを確認してください。

## dotfiles の開発

- 編集前に `git worktree list` と `ls -ld ~/.dotfiles` で日常用の参照先を確認し、開発には別の worktree または clone を使います。
- 開発用ディレクトリから日常の HOME に設定を適用・解除しません。[作業手順](docs/USAGE.md#development)を参照してください。

## エージェントによる開発コマンドの実行

`make` を使います。Makefile は実行時に作業ディレクトリを mise の信頼対象に含めます。
実行前に Makefile、`mise-operations.toml`、呼び出し先の設定やスクリプトを確認してください。
worktree だけでは実行環境を隔離できません。

| コマンド | 実行条件 |
| --- | --- |
| `make ci`、`make lint`、`make test` などの検証コマンド | `make docs-lint` などの個別ターゲットも含め、sandbox 内で実行します。 |
| `make install`、`make uninstall` | 引数や環境変数も含めて dry-run であることを確認し、sandbox 内でのみ実行します。 |
| `make setup` | 通常の開発では実行しません。 |
| `make install-apply`、`make uninstall-apply` | 通常の開発では実行しません。適用・解除の検証には、ホストから隔離した使い捨ての環境だけを使います。 |

ホスト上で `HOME` だけを変更しても、設定の適用・解除に伴う環境変更は隔離できません。
`mise bootstrap` を直接実行して、適用・解除時の作業場所の確認を省略しないでください。
