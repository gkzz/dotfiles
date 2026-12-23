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

### 操作や比較の対象が分かりにくい表現

日本語の設定では、`模擬 Docker`、`実 Docker`、`正本とします`、`正本と照合` に警告を出します。
警告だけで CI が失敗することはありません。既存のエラーは引き続き修正が必要です。

textlint は位置と理由、書き直すためのヒントを示します。自動修正はしません。
AI エージェントは前後の文と関連する設定やコードを読み、対象が曖昧なら修正案を示します。
たとえば、テストが `docker` コマンドをスクリプトに置き換えるなら、その操作を具体的に書きます。
対象がすでに明確なら、原文を残す理由を説明します。
執筆者は操作の対象、手順、条件が変わらないことを確認して採否を決めます。

#### 検出する表現を追加するには

1. 実際の用例を挙げ、読者が何を判断しにくいかを説明します。元の意味を保った修正例も用意してください。AI がよく使うという理由だけでは追加しません。
2. `.config/textlint/technical-target.cjs` の `hints` に語句と説明を追加します。他のプロジェクトでも使えるように、固有のパスを説明に含めません。
3. `tests/textlint.test.js` に検出例と、修正例や自然な用例など検出しない例を追加します。識別子やコード内でも誤検出しないことを確かめます。
4. `node --test tests/textlint.test.js` を実行します。JSON 出力に含まれる指摘の位置、メッセージ、警告レベルを確認します。`--fix` を指定しても原文が変わらないことも確かめます。
5. [Docker イメージ](#docker)を再ビルドし、`TEXTLINT_TEST_DOCKER=1 node --test tests/textlint.test.js` で通常版と結果を比較します。
6. `make docs-lint` で既存文書を検査し、新たな警告の件数と誤検出の内容を PR に記録します。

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
