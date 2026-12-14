# Japanese Writing Guide

利用者が手順を実行し、結果を確認できる文章にします。事実や制約を先に示し、コマンドと説明を対応させてください。

## Writing Guidelines

- 一文に判断や列挙を詰め込みすぎず、長い説明は文を分けます。
- 主語と述語、修飾語と修飾先を近づけます。
- 用語と表記を文書内で揃えます。コマンド、パス、設定名はコード表記にします。
- 手順には前提条件、操作、成功の確認方法を含めます。
- 未確認の挙動を断定せず、確認できた範囲を示します。

## Linting with textlint

[開発用コマンド](USAGE.md#development-commands)に従って依存関係を導入し、リポジトリルートで実行します。

```bash
make docs-lint
mise exec -- pnpm run lint:docs:fix
```

自動修正後は差分を読み、意味が変わっていないか確認してください。

対象は README、`docs/`、`.agents/skills/` の Markdown です。英語で管理する `renodash-dashboard` と `renodash-weekly-review` は除外します。

設定は `.config/textlint/` に置きます。日本語の技術文書向けプリセットを使い、一文の長さは120文字を上限とします。上限を超えると検査はエラーになります。文体の混在、漢字の連続、弱い表現のルールは無効にしています。スキルの指示文や技術用語も扱うためです。

指摘は文脈に沿って修正してください。例外が必要な場合は、理由と対象を明確にし、除外範囲を絞ります。

### 別のリポジトリで校正する

dotfiles の依存を導入し、[textlint スキル](../.agents/skills/textlint/SKILL.md)を配布すると、作業先の Codex から次のように依頼できます。

```text
$textlint 変更した記事を校正して
$textlint gkzz/dotfiles のルールで README.md を校正して修正して
```

既定では dotfiles の設定と依存を使い、作業先の `.textlintignore` を適用します。
作業先の設定を指定する場合は、ルールや npm scripts の実行内容を確認してください。
英語では1文35語を上限とし、`write-good` で冗長な表現などを検査します。
修正を依頼しない場合は、指摘と修正案だけを返します。

### Docker

第三者の PR を調べる場合は、信頼できる dotfiles のルートで次のイメージを作成します。
依存や設定を更新したら再ビルドしてください。ビルド時にはネットワークを使います。

```bash
docker build -f .config/textlint/Dockerfile -t dotfiles-textlint:local .
```

作業先のルートから、言語と対象ファイルを指定します。

```bash
/bin/bash -p "$HOME/.agents/skills/textlint/scripts/lint-docker.sh" ja "./記事.md"
/bin/bash -p "$HOME/.agents/skills/textlint/scripts/lint-docker.sh" en "./docs/guide.md"
```

ローカルの Docker を使い、指定した文書とルートの `.textlintignore` だけを一時ディレクトリにコピーします。
対象は相対パスの `.md`、`.markdown`、`.txt` です。シンボリックリンクは指定できません。
コンテナにはコピーを読み取り専用で渡し、ネットワークを無効にして一般ユーザーで実行します。
出力の `/work/` は作業先のルートを表します。

通常版と Docker 版は、校正用の Node.js に固定の `PATH` だけを渡します。
Docker が設定するプロキシの環境変数も、Node.js の起動前に取り除きます。
通常版では、ホストのファイルや通信へのアクセス制限は実行環境に依存します。
