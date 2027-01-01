# Testing

プルリクエストと `main` への push では、Linux で自動テストを実行します。
macOS Arm64 ランナーの割り当てが不安定なため、macOS の CI は当面、手動実行に限ります。
[GitHub Community の報告](https://github.com/orgs/community/discussions/211885)を参照してください。

macOS で確認する場合は、GitHub の Actions タブで **Test** を選び、**Run workflow** で対象ブランチを指定します。
`include_macos` を有効にすると、macOS で dotfiles の適用・解除と Bash のログイン起動を確認できます。

## Running Tests

リポジトリルートで実行します。

```bash
make ci                              # lint とテスト
make test                            # bootstrap dry-run と各種自動テスト
make test-bootstrap-packages-dry-run # パッケージの dry-run
```

`make test` の dry-run は packages と dotfiles を除いて実行します。パッケージの宣言と解決は別の dry-run で、一時 HOME への dotfile の適用・状態確認・解除は GitHub Actions で確認します。

### GitHub CLI を使った worktree の結合テスト

`make test-worktree-github` は通常の `make test` から独立しています。
GitHub に接続できる使い捨ての sandbox で、読み取り専用の `GH_TOKEN` を設定して実行します。
GitHub Actions の Test でも実行します。

一時リポジトリに [PR #172](https://github.com/gkzz/dotfiles/pull/172) の先端を取得します。
認証情報がないときに作業先が残ること、認証後に候補を表示できること、削除後にブランチが残ることを確認します。
同じブランチ名で新しい PR を作成した場合は、テスト用の PR 番号とブランチ名、作業先の名前を見直してください。

## Automated Tests

textlint のテストには依存パッケージが必要です。初回は `mise exec -- pnpm install --frozen-lockfile --ignore-scripts` を実行してください。

| レイヤー | テスト | 確認内容 |
| --- | --- | --- |
| Lint | `make lint` | hook、setup、補助スクリプトの Bash 構文と日本語の文章 |
| Makefile | `mise run dotfiles:test:make`（操作用設定を指定） | 追加した PATH からの mise 検出、空白を含むパス、mise 未導入時の案内 |
| シェル起動 | `mise run dotfiles:test:shell`（操作用設定を指定） | [起動テスト7件](#shell-startup-tests)で OS ごとの初期化と PATH を確認 |
| Git hook（Docker なし） | `make test-git-hooks` | Docker 導入スクリプトの表示と接続確認、ステージ済み内容、ignore、設定、失敗時の処理、Git からのフック実行を確認 |
| Git hook（Docker あり） | `mise exec -- node --test tests/git-hooks-docker.test.js` | 5ケースで Git からフックを起動し、Secretlint がステージ済みの秘密鍵を検出してコミットを拒否することを確認 |
| textlint | `mise run dotfiles:test:textlint`（操作用設定を指定） | 本番コマンドと設定による README・docs・隠しディレクトリ内のスキルの選択、ignore と対象外ファイルの除外、スキルの Node.js 選択、全件・一部除外時の JSON 出力、依存未導入時の案内 |
| textlint（Docker 版） | `TEXTLINT_TEST_DOCKER=1 mise exec -- node tests/textlint.test.js` | [イメージ作成](writing.ja.md#docker)後、日英の指摘と除外結果が通常版と一致し、シンボリックリンクや対象外のパスを拒否することを確認 |
| Codex | `mise run dotfiles:test:codex`（操作用設定を指定） | 共通設定の上書き、モデル初期値の補完、端末固有設定の保持、通常ファイルと権限、再適用・解除、共有承認ルールの判定 |
| Help | [test.yml](../.github/workflows/test.yml) | Makefile と補助スクリプトの help 出力 |
| Dry-run | [test.yml](../.github/workflows/test.yml) | packages と dotfiles を除いた bootstrap の dry-run が完了すること |
| Package dry-run | [test.yml](../.github/workflows/test.yml) | Homebrew package bootstrap の dry-run が完了すること |
| Dotfiles lifecycle | [test.yml](../.github/workflows/test.yml) | 一時 HOME で install の dry-run/apply 後に `status --missing` が成功し、unapply 後はリンクが missing と判定され、Codex のマージ済み設定が残ること |
| macOS Bash 起動 | [test.yml](../.github/workflows/test.yml) | 一時 HOME への適用後、`/bin/bash -ilc` で `DOTFILES`、`ll` alias、mise のシェル関数が読み込まれること |

Linux CI では、`make test` の Git フックのテストで `docker` コマンドをテスト用スクリプトに置き換えます。続いて、Docker コンテナで Secretlint を実行する統合テストを行います。
統合テストでは、角括弧を含むパスや ignore 設定がある場合も、ステージ済みの秘密鍵を検出することを確認します。ステージ済みの内容に秘密鍵がなければ、作業ツリーに秘密鍵があってもコミットは成功します。

mise と textlint のテストは、このリポジトリの宣言・設定と本番コマンドの組み合わせを確認します。
不正な TOML や外部シンボリックリンクに対する mise の保護処理は、外部ツールの仕様として扱います。

## Shell Startup Tests

[tests/shell.test.js](../tests/shell.test.js) は、一時 HOME と制御した PATH で対話 Bash を起動します。
親シェルの環境変数は引き継がず、OS 判定と外部コマンドを代替してホスト環境への依存を抑えます。
共通設定のうち PATH 設定は読み込み、無関係な補完やプロンプト設定は読み込みません。

| 条件 | 件数 | 確認内容 |
| --- | --- | --- |
| 通常の Linux。mise を HOME 配下または PATH に配置 | 2 | Homebrew → mise → direnv の順序、管理対象ツールの実行、SSH 処理が動かないこと |
| WSL | 1 | Linux 共通処理が一度だけ動き、その後に SSH 処理が動くこと |
| macOS | 1 | macOS の初期化が動き、Linux・WSL 固有処理が動かないこと |
| ツール未導入の Linux、WSL、macOS | 3 | シェルが起動できること |

全ケースで `~/.bashrc.local` が最後に読み込まれることも確認します。
このテストは分岐とコマンドの呼び出しを検証し、実際のツールや SSH agent の動作は検証しません。
macOS で適用したファイルからの起動は、表中の「macOS Bash 起動」で別途確認します。

## Out of Scope

次の処理は自動テストの対象外です。

- `make setup` による Homebrew・mise の実導入
- 全パッケージのインストール成功
- mise 自身による競合解決や unapply の実装

実環境に bootstrap を適用する前に dry-run を確認してください。
