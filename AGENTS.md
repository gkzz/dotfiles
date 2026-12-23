README.md

## エージェント設定の変更

- このファイルには dotfiles 固有の開発ルールを記載します。全プロジェクトに配布する委譲方針は `.config/codex/AGENTS.md` で管理してください。
- スキルやサブエージェントを追加・更新するときは、`docs/SKILLS.md` の管理方針に従ってください。
- 配布方法を変えるときは、`mise.toml` と関連テストを確認してください。

## dotfiles の開発

- 編集前に `git worktree list` と `ls -ld ~/.dotfiles` で日常用の参照先を確認し、開発には別の worktree または clone を使います。
- 開発用ディレクトリから日常の HOME に設定を適用・解除しません。[作業手順](docs/USAGE.md#development)を参照してください。
