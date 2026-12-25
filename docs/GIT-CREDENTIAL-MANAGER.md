# Git Credential Manager Configuration

Git Credential Manager (GCM) の導入・更新・認証設定は、[公式リポジトリ](https://github.com/git-ecosystem/git-credential-manager)の手順を参照してください。このリポジトリでは GCM を自動インストールしません。

- Windows（WSL2）では Windows 版 GCM を使います。[WSL の設定手順](https://github.com/git-ecosystem/git-credential-manager/blob/main/docs/wsl.md)を参照してください。
- macOS では GCM と Keychain を使います。[導入手順](https://github.com/git-ecosystem/git-credential-manager/blob/main/docs/install.md#macos)と[保存先の設定](https://github.com/git-ecosystem/git-credential-manager/blob/main/docs/credstores.md#macos-keychain)を参照してください。macOS での実機確認は未実施です。

## Configuration Locations

`~/.gitconfig` は共有設定へのシンボリックリンクです。GCM のパスや保存先など、端末固有の Git 設定は `~/.gitconfig.local` に保存します。公式手順の `git config --global` は、WSL・macOS 側では `git config --file "$HOME/.gitconfig.local"` に読み替えてください。

共有設定には `credential.helper = manager` と `credential.credentialStore = cache` があります。別の helper を指定する場合は、local ファイルで空の `credential.helper` を先に指定して既存の helper をリセットし、その後に使用する helper を追加します。macOS では保存先も `keychain` に上書きします。

WSL から呼ぶ Windows 版 GCM の実行ファイルのパスは端末ごとに確認してください。GCM 自身が読む Windows 側の Git 設定については、公式の [Shared configuration](https://github.com/git-ecosystem/git-credential-manager/blob/main/docs/wsl.md#shared-configuration)を参照してください。

## GitHub CLI

Git の HTTPS 認証には引き続き GCM を使います。WSL2 では Windows 版 GCM、macOS では GCM と Keychain を使います。
GitHub CLI（`gh`）の API 認証は端末ごとに [gh auth login](https://cli.github.com/manual/gh_auth_login) で行います。

まず、Git の認証に GCM を使っていることを確認します。

```bash
git config --show-origin --get-regexp '^credential\..*helper$'
```

次のコマンドを対話端末で実行します。

```bash
gh auth login --hostname github.com --git-protocol https --web
```

Git の認証について聞かれたら、`n`（No）を入力します。

```text
? Authenticate Git with your GitHub credentials? (Y/n) n
```

有効期限付きトークンを使う場合は、代わりに `Continue without it (you manage Git credentials yourself)` を選びます。
既存の `credential.helper` は変更せず、`gh auth setup-git` も実行しないでください。

ブラウザーで認証を終えたら、`gh auth status` でログイン状態を確認します。
ログイン前後で `credential.helper` の設定が変わらず、GitHub 向けの認証用ヘルパーに `gh auth git-credential` が追加されていないことを確認します。

```bash
gh auth status
git config --show-origin --get-regexp '^credential\..*helper$'
```

`gh` の認証情報は端末ごとに管理します。OS の認証情報ストアが利用できない場合、`gh` はトークンを平文ファイルに保存することがあります。
`~/.config/gh/hosts.yml` は Git の管理対象に含めないでください。
