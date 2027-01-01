# Usage

## WSL2 (Ubuntu 24.04)

Ubuntu 24.04 を初めてセットアップする場合は、この節の手順だけで導入できます。

### 作業先を確認する

Windows の PowerShell でディストリビューションの名前と `VERSION` が `2` であることを確認します。
次の例では、一覧にある `Ubuntu-24.04` を起動します。名前が異なる場合は読み替えてください。

```powershell
wsl --list --verbose
wsl --distribution Ubuntu-24.04
```

以降は Ubuntu の Bash で操作します。`echo "$WSL_DISTRO_NAME"` が起動した名前を表示することを確認してください。
ghq は適用時に導入するため、先に Git で ghq の標準のディレクトリへ clone します。

```bash
sudo apt update
sudo apt install git make curl
git clone https://github.com/gkzz/dotfiles.git ~/ghq/github.com/gkzz/dotfiles
cd ~/ghq/github.com/gkzz/dotfiles
make setup
```

### Ubuntu の .bashrc を保護する

Ubuntu が作成した `~/.bashrc` があると、`make install` が `refusing to overwrite existing files` で停止することがあります。
ファイルがなければ、次の「適用して動作を確認する」へ進みます。

```bash
diff -u /etc/skel/.bashrc ~/.bashrc
```

比較に失敗した場合や `~/.bashrc` がシンボリックリンクの場合は、ここで止めてファイルやリンク先を確認してください。
比較できた場合は、次のどちらか一方を実行します。退避先がすでにある場合は `backup` に別の名前を指定してください。

#### 差分がない場合

```bash
backup=~/.bashrc.before-dotfiles
if [ -f ~/.bashrc ] && [ ! -L ~/.bashrc ] &&
   [ ! -e "$backup" ] && [ ! -L "$backup" ] &&
   diff -u /etc/skel/.bashrc ~/.bashrc; then
  mv -nT ~/.bashrc "$backup"
else
  echo "退避していません。元のファイルと退避先を確認してください。"
fi
```

#### 独自の変更がある場合

差分を読み、退避してよいことを確認してから実行してください。
適用後に必要な設定だけを退避先から `~/.bashrc.local` に移せます。

```bash
backup=~/.bashrc.before-dotfiles
if [ -f ~/.bashrc ] && [ ! -L ~/.bashrc ] &&
   [ ! -e "$backup" ] && [ ! -L "$backup" ]; then
  mv -nT ~/.bashrc "$backup"
else
  echo "退避していません。元のファイルと退避先を確認してください。"
fi
```

### 適用して動作を確認する

まず dry-run で変更予定を確認します。

```bash
make install
```

既存ファイルとの競合があれば、解消してから再実行してください。
初回の dry-run で mise の trust 警告が出た例を確認しています。このときは手動で信頼設定を変えずに、適用後に警告が消えました。

すでに Codex を利用している場合は、適用前に [Codex の設定をバックアップ](TROUBLESHOOTING.md#codex-settings-backup-and-restore)してください。
`~/.codex/config.toml` にマージした設定は、解除後も残ります。

dry-run が成功し、変更内容に問題がなければ、次のコマンドを順に実行します。

```bash
make install-apply
make verify
```

`make verify` が終了コード 0 で完了し、未適用の項目がなければ、ログインシェルを起動し直します。

```bash
exec bash -l
```

ホームディレクトリで mise の警告が残っていないか確認します。
`ghq list` に `github.com/gkzz/dotfiles` があれば、先ほどの clone を ghq が認識しています。

```bash
cd ~
mise doctor
ghq list
```

`~/.bashrc.local` と `~/.gitconfig.local` は導入後に用意できます。
必要に応じて [Git と GitHub CLI の認証](GIT-CREDENTIAL-MANAGER.md)、[コミットの署名](https://docs.github.com/ja/authentication/managing-commit-signature-verification/signing-commits)を設定してください。
コミットする前に [Docker とフックの動作](#docker)も確認してください。
設定を取り外す場合は[解除と結果の確認](#uninstall)へ進みます。

## Getting Started

macOS で Git と make を利用できない場合は、先に Command Line Tools を導入してください。

```bash
xcode-select --install
```

macOS の Homebrew は `/opt/homebrew` を利用します。macOS で Homebrew を初めて導入する場合は、ターミナルで `sudo -v` を実行してから次の手順へ進んでください。

リポジトリを任意の場所に clone し、ルートで準備、適用内容の確認、適用、状態確認の順に進めます。

```bash
git clone https://github.com/gkzz/dotfiles.git
cd dotfiles
make setup
make install       # 適用内容を確認（dry-run）
make install-apply # 適用
make verify        # 状態を確認
```

macOS の標準シェルが zsh でも make の各コマンドは実行できます。適用したシェル設定を利用するときは、ターミナルで `/bin/bash -l` を起動してください。

Homebrew のインストール時に OS や権限の確認を求められる場合があります。

GitHub CLI（`gh`）を使う場合は、適用後に[端末ごとの初回認証](GIT-CREDENTIAL-MANAGER.md#github-cli)を行ってください。

## Docker

Git のグローバルな `pre-commit` フックは、ステージした内容を Docker 版 Secretlint で検査します。
`make setup` では Docker を導入しません。コミットするユーザーで、まず次のコマンドを実行してください。

```bash
bash setup/docker.sh --check
```

`--check` は `docker context inspect` で接続先を調べ、ローカルの Unix ソケット（`unix:///` で始まるパス）の場合だけ `docker info` を実行します。
フックは一時ディレクトリをコンテナにマウントするため、SSH や TCP の接続先は使えません。
`DOCKER_CONTEXT` と `DOCKER_HOST` は、`docker context use` で保存した設定より優先されます。
Ubuntu の標準の Docker Engine に切り替える場合は、現在のシェルで次のように実行します。

```bash
unset DOCKER_HOST DOCKER_CONTEXT
docker context ls
docker context use default
bash setup/docker.sh --check
```

`docker context use` の選択は次回以降も残ります。接続できたら「フックの動作確認」へ進みます。

### WSL2 の Ubuntu 24.04 に Docker Engine を導入する

Windows で Docker Desktop を使う場合は、[WSL 連携](https://docs.docker.com/desktop/features/wsl/)を有効にしてください。
この場合、Ubuntu 側に Docker Engine を重ねて導入しないでください。
macOS では [Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/) を起動します。

Ubuntu 内で Engine を動かす場合は、[systemd](https://learn.microsoft.com/windows/wsl/systemd) を有効にしてから次のコマンドを実行します。
引数を省略すると、実行予定のコマンドだけを表示します。

```bash
bash setup/docker.sh
bash setup/docker.sh --apply
```

`--apply` は Ubuntu の [docker.io](https://packages.ubuntu.com/noble/docker.io) パッケージを導入し、サービスの自動起動を有効にして起動します。
導入済みならパッケージの操作を省きます。最後に一般ユーザーで接続を確認します。
Docker CLI がある場合、`--apply` は接続先が `unix:///var/run/docker.sock` または `unix:///run/docker.sock` のときだけサービスを操作します。
ソケット自体がシンボリックリンクの場合も停止します。Rootless Docker や Docker Desktop を使う場合は `--check` だけを実行してください。
`--apply` を実行するときは、`DOCKER_HOST` と `DOCKER_CONTEXT` を未設定にしてください。

### 接続を拒否されたとき

サービスの起動後も `permission denied` で終わる場合は、`docker context show` と `ls -l /var/run/docker.sock` で接続先と所有グループを確認します。
Ubuntu のローカルソケットを所有する [docker グループ](https://docs.docker.com/engine/install/linux-postinstall/)に参加すると、ホストの root に相当する権限を得ます。
この権限を付与してよい場合だけ、対象ユーザーで次のコマンドを実行してください。

```bash
sudo usermod -aG docker "$(id -un)"
```

ログアウトして再ログインし、`id -nG` に `docker` が含まれることを確認します。
エージェントの隔離環境にはホストの Docker ソケットを共有しません。

### フックの動作確認

開発用ディレクトリで、普段 Git を使うユーザーのまま実行します。初回はイメージの取得に通信が必要です。

```bash
bash setup/docker.sh --check
mise exec -- node --test tests/git-hooks-docker.test.js
```

[統合テスト](TESTING.md)は最初に `--check` を実行し、失敗した場合は停止します。
接続できたら一時リポジトリでコミットを試し、通常の変更は通り、秘密鍵をステージした変更は拒否されることを確認します。

## Development

`~/.dotfiles` が指すディレクトリでは、ブランチを切り替えるだけでも Bash、Git、mise、スキルの設定が変わります。
日常用のディレクトリは main に保ち、開発用の worktree を別に用意します。

```bash
git worktree list
ls -ld ~/.dotfiles
# 開発用のディレクトリがない場合だけ、日常用のルートから作成
git worktree add -b chore/dotfiles-worktree ../dotfiles-dev main
cd ../dotfiles-dev
git status -sb
```

### Worktree

通常の clone と、そこから作成した linked worktree を対象とします。
bare リポジトリ、submodule、`--separate-git-dir` などで Git 管理ディレクトリを分離した構成は動作保証の対象外です。

この dotfiles の Bash 設定を使っている場合は、`worktree create` でも ghq 管理下のリポジトリに開発用の worktree を用意できます。
たとえば次のコマンドで `vee` の隣に `vee-dev` を作成し、そこへ移動します。同名のリポジトリが複数ある場合は `gkzz/vee` のように所有者を指定します。

```bash
worktree create vee
```

初回は `git fetch origin` の後、`origin/HEAD` の参照先（未設定なら `origin/main`）から detached HEAD で作成します。
作業を始める前に `git switch -c feat/example` などでブランチを作成してください。
同じコマンドを再実行すると、既存の worktree のブランチや変更を保ったまま移動します。`ghql vee-dev` でも移動できます。

タスクごとに分ける場合は第2引数にタスク名を指定します。
次の例では `vee` の隣に2つの worktree を作成します。

```bash
worktree create vee fix/issue-123
worktree create . issue-124
worktree list .
worktree path vee fix/issue-123
```

- `.` は現在のリポジトリを指します。リンクされた worktree を名前で指定しても、そこで `.` を指定しても、メインの作業ディレクトリを基準にします。
- タスク名には半角英数字、`-`、`_` を使えます。空文字、先頭の `-`、予約名 `dev`（大文字と小文字を区別しません）は使えません。
- 指定した名前がそのままブランチ名になります。`fix/issue-123` は `vee-issue-123`、`issue-124` は `vee-issue-124` に作成します。
- タスク名の前に `feat`、`fix`、`docs`、`refactor`、`test`、`ci`、`chore`、`build`、`perf`、`style`、`revert` のいずれかと `/` を付けられます。既存の `task/issue-123` を再利用するときは `task/` も含めて指定してください。
- ブランチ名には Git の命名規則も適用します。`HEAD` は使えませんが、`fix/HEAD` は使えます。
- `docs` と `docs/update-guide` のように名前が衝突する場合は、どちらを先に作成しても、後の作成は `.incomplete` を作る前に停止します。
- 登録先のリポジトリとタスクのブランチが両方一致する場合だけ再利用します。別のディレクトリが占有している場合や、ブランチだけが残っている場合は停止します。
- 同じタスクを同時に作成すると、ロックを取得できなかった側が失敗します。異常終了でロックが残った場合は、作成処理が終了したことを確認してから、エラーに表示された空のロックディレクトリを `rmdir` で削除してください。
- `list` は Git に登録された worktree を一覧表示します。`path` は作成や移動をせず、登録を確認して絶対パスを返します。

非対話シェルでは、設定の適用後に `~/.local/bin/worktree` を使えます。
実行ファイルの `create` と `path` は成功時に絶対パスだけを標準出力に返します。失敗時は標準エラー出力に理由を示し、非ゼロで終了します。
移動するのは対話 Bash の関数で `create` を呼んだときだけです。

```bash
target="$(~/.local/bin/worktree create . fix/issue-123)" && git -C "$target" status -sb
```

#### マージ済みの worktree を削除する

GitHub CLI（`gh`）で認証してから、対象のリポジトリで候補を確認します。
他の端末やエージェントが候補を使っていないことを確認してから、`--apply` を付けて実行してください。

```bash
worktree cleanup .
worktree cleanup . --apply
```

`origin` が github.com を指し、`worktree create` の命名規則に合う隣接ディレクトリが対象です。
同じリポジトリの同名ブランチで最新の PR がマージ済みで、PR の先端とローカルの HEAD が一致する場合だけ候補にします。
このため、squash merge にも対応します。

メイン、実行中のディレクトリを含む worktree、detached HEAD、ロック中や作成途中の worktree は除外します。
変更や未追跡ファイルがある場合も除外します。`.gitignore` で無視したファイルも含みます。
追跡ファイルに `assume-unchanged` または `skip-worktree` が設定されていると、Git が変更を見落とすことがあります。
どちらかのフラグがある worktree は、ファイルの内容にかかわらず除外します。フラグは解除しません。
`--apply` は候補を再検索し、順番に `git worktree remove` を実行します。途中で失敗しても削除済みのディレクトリは復元しません。
ローカルとリモートのブランチは残ります。同じブランチで作業を再開するには `git worktree add <パス> <ブランチ名>` を使います。

#### Issue やタスクを指定して作業先を準備する

[prepare-worktree](../.agents/skills/prepare-worktree/SKILL.md) と `~/.local/bin/worktree` の配布後は、次のように依頼できます。
番号だけなら現在のリポジトリを使います。別のリポジトリの Issue は URL で指定します。

```text
$prepare-worktree #123
$prepare-worktree https://github.com/gkzz/vee/issues/123
Issue #123 の作業場所を準備して
gkzz/vee のタスク docs-update の作業場所を準備して
```

実在する Issue に置き換えてください。スキルは [git-command](../.agents/skills/git-command/SKILL.md) のコミットの型を参考にブランチ名を決めます。たとえば Issue #123 が不具合修正なら `fix/issue-123` になります。
報告された絶対パス、ブランチ、未追跡を含む変更状態を確認し、表示された移動と起動のコマンドを自分で実行します。

動作確認には信頼できる検証用リポジトリを使います。

1. 番号と URL で同じ Issue を順に指定し、`worktree path . <報告されたブランチ名>` の結果と報告されたパスが一致することを確認します。コマンドは対象リポジトリで実行します。
2. 作業先に未追跡ファイルと追跡済みファイルの変更を用意して再度依頼します。同じ作業先で変更が保持され、報告が `git status --short --branch --untracked-files=all` と一致することを確認します。
3. Issue のないタスクでも準備できることを確認します。調査だけの依頼と予約名 `dev` の指定では、`worktree list .` の一覧が変わらず、実装も始まらないことを確認します。

#### 作成に失敗した場合

`git worktree add` が失敗すると、Git に登録されていてもファイルの展開やフックの処理が終わっていない場合があります。
`create` と `path` は、作成中に設けた `.incomplete` ディレクトリが残っている場合や、作業先に Git のインデックスがない場合に停止します。

まず作成処理が終了したことを確認し、元のリポジトリで `worktree list .` を実行します。

- **作業先がある場合**は、登録先とブランチを照合し、変更を保全してから失敗の原因を調べます。インデックスがないと、追跡ファイルがすべて削除されたように見えることがあります。そのままコミットせず、チェックアウトと必要なフックの処理が完了したことを確認してください。
- **作業先がない場合**も、Git の登録と対象のローカルブランチを確認します。たとえば `git branch --list fix fix/issue-123` で、作成を妨げる `fix` と作成予定の `fix/issue-123` を確認できます。名前の衝突などの原因を解消し、作業ディレクトリ、登録、作成予定のブランチがどれも残っていないことを確認してください。

該当する確認を終えたら、エラーに表示された空の `.incomplete` ディレクトリだけを `rmdir` で削除し、再試行します。
状態を確認できない場合はマーカーを残してください。

### 開発用ディレクトリでの作業

次回からは開発用のディレクトリへ移動し、そこで Codex を起動します。
日常用に戻るときは `cd -P ~/.dotfiles` で移動できます。作業途中の変更は開発用に残ります。

開発用では日常の HOME に設定を適用したり、解除したりしません。
レビュー後に日常用の main を更新し、必要に応じて[適用と状態確認](#apply-and-verify)を行います。
更新時点でリンク先の内容が変わるため、更新前に差分を確認してください。

`make install-apply` と `make uninstall-apply` は、既存の `~/.dotfiles` が実行元を指すリンクでなければ停止します。
停止したらリンクを削除せず、参照先と作業場所を確認してください。
`~/.dotfiles` がない場合、`make install-apply` は Bash、Git、mise、worktree コマンド、スキルの配布先に残ったシンボリックリンクを確認します。
別の場所を指すリンクやリンク切れがあれば、該当するパスを表示して停止します。
リンクが残っていない場合や、残ったリンクがすべて実行元の対応するファイルやディレクトリを指す場合は、適用に進みます。
`make uninstall-apply` は日常用の参照先を確認できないため停止します。
リンクだけが消えた場合は、日常用のディレクトリを確認し、リンクを復元してから `make uninstall` で解除対象を確認してください。
`mise bootstrap` を直接実行すると、この確認を通りません。

worktree 間では Git の設定や認証環境を共有します。
worktree 自体はファイルへのアクセスやコマンドの実行を制限しません。必要に応じて sandbox で権限を制限してください。
フックの参照先は `git config --show-origin --get-all core.hooksPath` で確認できます。
`~/.gitconfig.local` で上書きしている場合は、最後の値が有効です。

## Migration

既存の設定やリンクを確認してから適用します。

| 対象 | 対応 |
| --- | --- |
| 独自の `XDG_CONFIG_HOME` | 下記の手順で既定の設定先へ移行 |
| `~/.dotfiles` | 同じ checkout へのリンクなら継続利用。別の checkout なら内容と参照先を確認して手動で解除 |
| `~/.agents/skills/` の管理対象スキル | 実ディレクトリや別のリンクがあれば、内容と参照先を確認して退避 |

独自の `XDG_CONFIG_HOME` を使っている場合は、次の順に移行してください。

1. 旧設定内の必要な内容を保存し、旧設定先の管理リンクを手動で解除します。
2. シェル起動ファイルや `~/.bashrc.local` を確認し、`XDG_CONFIG_HOME` の独自指定を外します。
3. 新しいシェルで適用します。mise の設定先は[管理対象](ARCHITECTURE.md#managed-files-and-tools)を参照してください。

## Local Settings

端末固有の Git 設定は `~/.gitconfig.local`、シェル設定は `~/.bashrc.local` に置きます。
Codex は[設定ガイド](CODEX.md)、HTTPS での Git 認証は [GCM の設定](GIT-CREDENTIAL-MANAGER.md)を参照してください。

## Apply and Verify

リポジトリルートから Makefile の target を実行します。`setup` 以外は `mise-operations.toml` に定義したタスクを呼ぶラッパーです。たとえば `make install` は `MISE_CONFIG_FILE="$PWD/mise-operations.toml" mise run dotfiles:install` を実行します。

```bash
make install         # 適用内容を確認（dry-run）
make install-apply   # 適用
make verify          # bootstrap 全体の状態を確認
make verify-dotfiles # dotfile の状態を確認
```

適用前に dry-run の出力を確認してください。bootstrap は宣言されたパッケージ、dotfile、ツールを順に適用します。失敗時の対応は[トラブルシューティング](TROUBLESHOOTING.md#apply-failures)を参照してください。同じ HOME への適用・解除は同時に実行しないでください。

## Uninstall

[WSL2 の初回導入](#wsl2-ubuntu-2404)の例に従って clone した場合は、次のコマンドでリポジトリに戻ります。

```bash
cd ~/ghq/github.com/gkzz/dotfiles
```

リポジトリのルートで `make uninstall` の出力を確認し、問題がなければ解除します。
解除の検証には `jq` が必要です。`command -v jq` で見つからない場合は、Ubuntu では `sudo apt install jq` で導入できます。

```bash
make uninstall       # 解除内容を確認
make uninstall-apply # 解除
make verify-uninstalled
```

`make verify-uninstalled` は管理対象のファイルと管理ブロックがすべて `missing` なら終了コード 0 で完了します。
手動で退避した `~/.bashrc` は自動で復元されません。元に戻す場合は、解除の成功と `~/.bashrc` が存在しないことを確認してから、
Ubuntu で `mv -nT ~/.bashrc.before-dotfiles ~/.bashrc` を実行します。退避名を変えた場合は読み替えてください。

| 解除するもの | 残るもの |
| --- | --- |
| 管理対象の dotfile と worktree コマンドのリンク、コピーしたサブエージェント定義 | Homebrew、mise 本体、リポジトリ、パッケージ、開発ツール、Codex にマージした設定 |
| `~/.codex/AGENTS.md` の委譲方針と開発コマンドの選び方 | `~/.codex/AGENTS.md` に記述した端末固有の指示 |

変更されたファイルなど mise が識別できない対象は、診断に従って個別に対応してください。
インストール前の状態へ戻す処理はありません。`setup` で準備した環境の削除は、利用状況に応じて判断してください。
Codex の設定を戻す場合は[バックアップからの復元](TROUBLESHOOTING.md#codex-settings-backup-and-restore)を参照してください。

## mise Installation and Version Checks

`make setup` は mise が見つからない場合、固定バージョンを導入します。手動で導入する場合は次を実行してください。

```bash
./setup/mise-install.sh --dry-run
./setup/mise-install.sh --apply
```

導入するバージョンは `mise.toml` の `min_version` から取得します。OS と CPU に応じた SHA-256 checksum を検証します。リポジトリが指定する導入バージョンと、現在使用している mise は次のコマンドで確認できます。

```bash
./setup/mise-version.sh
type -a mise
mise version
```

mise 本体は Renovate が `min_version` と `mise.env` の3環境分の SHA-256 checksum を同じ PR で更新します。共有設定の公開後14日間の待機期間と Dependency Dashboard での事前承認が適用されます。手動で更新する場合も、`min_version`、各 checksum、その直前のバージョンコメントを合わせて更新してください。

### Updating mise

`min_version` は mise の最低要求バージョンです。このリポジトリでは、初回導入と本体更新のバージョン指定にも使います。

更新 PR をチェックアウトしたら、リポジトリルートで次を実行してください。このリポジトリのセットアップで導入した mise が対象です。

```bash
mise self-update --no-plugins "$(./setup/mise-version.sh)"
mise version
mise install --locked
make ci
```

`mise version` の出力が `./setup/mise-version.sh` の指定と一致することを確認します。`mise install --locked` は `mise.lock` に固定された開発ツールを導入し、`make ci` は lint とテストを実行します。

[`mise self-update`](https://mise.jdx.dev/cli/self-update.html) は mise 本体を更新します。`--no-plugins` を付けると、プラグインは更新しません。Homebrew などのパッケージマネージャーで導入した mise は、そのパッケージマネージャーで更新してください。

`make setup` は既にインストール済みの mise を更新しません。`./setup/mise-install.sh --apply` も初回導入用で、インストール先にファイルが存在するとエラーになります。また、`mise upgrade` は管理対象ツールの更新用であり、mise 本体の更新には使いません。

## Dependency Vulnerability Checks

[Lint ワークフロー](../.github/workflows/lint.yml)は、main への push、pull request、手動実行時に、独立したジョブで `pnpm audit` を実行します。
textlint 用の開発依存も含め、重大度による絞り込みや例外を指定せず、既定の失敗条件に該当する脆弱性があればジョブを失敗させます。
この検査は `make lint` と `make ci` には含まれません。

ローカルでは、リポジトリルートで次のコマンドを実行します。

```bash
mise install --locked node pnpm
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm audit
```

検査には脆弱性データベースへのネットワーク接続が必要です。検出内容を確認してから、依存パッケージの更新や例外の必要性を判断してください。
Bash には依存パッケージの定義がなく、Go・Python のモジュールや依存ファイルもないため、これらの依存検査は追加していません。

## GitHub Actions Dependency Updates

[共有プリセット](../renovate.json5)を使い、Action の依存関係を `.github/workflows/actions.lock` に記録します。
導入・手動更新・検証の共通手順は、[共有ガイド](https://github.com/gkzz/renovate-config/blob/main/docs/actions-lock.md)を参照してください。

- 最初の Renovate による Action 更新 PR では、ロックファイルも更新され、検証に成功していることをマージ前に確認します。
- ワークフローとロックファイルに記録されたコミットの差分を合わせて確認します。
- [検証ワークフロー](../.github/workflows/verify-lockfile.yml)は、main への push、pull request、手動実行時にロックファイルの整合性と依存先を検証します。
- 共通 Action の参照には `$/` を使い、内部の `actions/cache` もロック対象にしています。

## Development Commands

初回と依存関係の更新後は、固定したツールとパッケージを導入します。

```bash
mise install --locked node pnpm
mise exec -- pnpm install --frozen-lockfile --ignore-scripts
```

文章の検査・自動修正は[日本語の執筆ガイド](writing.ja.md#linting-with-textlint)、lint とテストの実行方法・確認範囲は[テスト](TESTING.md)を参照してください。

タスクは checkout のルートで実行されます。`MISE_BOOTSTRAP_ARGS` は導入タスクへ渡せます（例：`make install MISE_BOOTSTRAP_ARGS="--only dotfiles"`）。

操作用設定を指定すれば、Makefile を使わずにタスクを直接実行できます。

```bash
MISE_CONFIG_FILE="$PWD/mise-operations.toml" mise run dotfiles:install
```

`mise-operations.toml` では `task.run_auto_install = false` にしているため、直接呼んでもタスク実行前にツールを自動導入しません。管理対象の `mise.toml` は引き続きグローバル設定へリンクしますが、操作用設定はリンクせず、ほかのプロジェクトのタスクには影響させません。従来のグローバルタスク呼び出しは、上記の操作用設定の指定に切り替えてください。
