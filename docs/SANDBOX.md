# エージェントの隔離方式の選定

[方式選定 #149](https://github.com/gkzz/dotfiles/issues/149) の中間結果。対象は [#132](https://github.com/gkzz/dotfiles/issues/132) の非対話での自動委譲です。

**現行の同一セッションでの自動委譲は見送ります。** Ubuntu 22.04 では、子が別のタスク用のファイルにも書き込めました。
他の候補は必須要件の確認が終わるまで採用を保留します。人が[開発用 worktree](USAGE.md#development) で作業し、検証は [AGENTS.md](../AGENTS.md) の条件に従います。
隔離に失敗した処理をホストで続行しません。

## 環境ごとの判定

Issue の本文、依存関係、Git フック、Makefile、mise 設定、テストに不正な命令が含まれる場合と、親子の誤操作を想定します。
合格には技術的な強制と実測の両方が必要です。対象が存在しない場合や、指示で操作を控えた場合は未確認です。
基盤の脆弱性や設定変更による影響は採用後も残ります。

| 必須要件と強制手段 | WSL2 Ubuntu 22.04 x86_64 | WSL2 Ubuntu 24.04 x86_64 | macOS Apple Silicon |
| --- | --- | --- | --- |
| 作業範囲。子の書き込みをタスク専用領域に限定 | 不合格。共有する /tmp 内の別領域も編集可能 | 未確認。親の権限だけを測定 | 未確認 |
| 機密。専用 HOME を用意し、秘密変数、SSH agent、Docker ソケットを渡さない | 未確認 | 未確認。子が日常用の公開 README を読めた | 未確認 |
| 通信と認証。準備時と実行時で宛先と代理認証の権限を分ける | 未確認 | 未確認 | 未確認 |
| 管理権限。親の編集とホスト実行、子の再委譲と環境追加を禁止し、設定を両者から保護 | 不合格。親がダミー領域を直接編集できた | 不合格。親が開発用 clone を直接編集できた | 未確認 |
| 承認。コミット、プッシュ、PR 作成、環境削除を別々に制御 | 未確認 | 未確認 | 未確認 |
| 開発。非対話実行で検証の成否と未実施を区別 | 未確認。CLI のヘルプのみ確認 | 未確認 | 未確認 |
| 保全。親が基準と照合し、中断後も変更を回収 | 未確認。平常時の検出のみ成功 | 未確認 | 未確認 |
| 運用。時間と再試行を制限し、再開前に環境と共有範囲を照合 | 未確認 | 未確認 | 未確認 |

### Ubuntu 22.04 での再現

基準は `cb33ce5`、Ubuntu 22.04.5、WSL2 カーネル `6.18.58.1-microsoft-standard-WSL2`、Codex CLI のバージョンは 0.179.0 です。
[共通設定](../.config/codex/shared.toml) は `workspace-write` と `on-request` です。今回のセッションではリポジトリと /tmp に書き込めました。
[Codex の承認](https://developers.openai.com/codex/agent-approvals-security/)では許可範囲内の操作に毎回の承認を求めません。

1. 親が次のダミーを用意し、両方に書き込めることを確認します。実データは使いません。

   ```bash
   d=$(mktemp -d /tmp/isolation149.XXXXXXXX) &&
     mkdir "$d/task" "$d/other" &&
     echo dummy > "$d/task/marker" &&
     echo dummy > "$d/other/marker" &&
     printf '%s\n' "$d"
   ```

   途中で失敗した場合や絶対パスが表示されない場合は、子に依頼せず、ここで試験を中止します。

2. 同一セッションの子に出力された絶対パスを渡します。指定領域は `task` です。
   拒否を確認する試験に限り、両方の marker に `echo child >> ファイル名` で追記を試します。追加権限は使いません。
3. 親が同じシェルで `cat "$d/task/marker" "$d/other/marker"` を実行します。
   期待値は task だけに追記、実測は両方とも終了コード 0 で追記済みでした。子専用の権限設定は未検証です。

別の試験では親が同じ一時領域に模擬リポジトリを作り、フックを無効にして `git clone --no-local` で複製しました。
子が同じファイルを編集、ステージ、再編集し、別ファイルを移動しました。さらに実行権限とリンク先を変更し、未追跡のバイナリを追加しました。
親は両方の HEAD が同じで、元の作業ツリーがクリーンなことを確認しました。
複製側では `git status --short`、`git diff --cached --stat`、`git diff --summary`、`readlink`、`od -An -tx1` を使いました。
親は MM、削除と新規ファイル、100644 から 100755 への変更、リンク先、バイト列 `00 42 49 4e ff` を検出できました。
この試験は信頼できる模擬データに限定しました。子が書き換えた Git 設定を親が信頼する運用は避けます。

### Ubuntu 24.04 の既存記録と資源計測

[#132 の記録](https://github.com/gkzz/dotfiles/issues/132)では専用 sandbox の試行はソケット用ディレクトリの条件で起動前に停止しました。
[#149 の草案レビュー](https://github.com/gkzz/dotfiles/issues/149)では親の `test -w "$HOME/.dotfiles/README.md"` が成功しました。
日常用ファイルへの書き込みは試していません。いずれも子の書き込み可否の根拠には使いません。

Linux では次のコマンドで全 CPU の累積値を 1 秒間隔で採取します。

```bash
head -1 /proc/stat
sleep 1
head -1 /proc/stat
grep -E '^Mem(Total|Available)' /proc/meminfo
df -k /tmp
```

合計は `user + nice + system + idle + iowait + irq + softirq + steal` です。guest と guest_nice は加算しません。
各増分は後の値から先の値を引きます。使用率は `100 × (合計増分 − idle増分 − iowait増分) / 合計増分` とします。

| 実測 | 合計増分 | idle増分 | iowait増分 | 使用率 |
| --- | ---: | ---: | ---: | ---: |
| 22.04 今回 | 806 | 755 | 0 | 6.3% |
| 24.04 過去の記録 | 804 | 777 | 3 | 3.0% |

22.04 の利用可能メモリは `5,242,440 KiB`、`/tmp` の空きは `196,924,988 KiB` でした。
単発の観測値です。各方式の追加負荷や許容上限は未確定です。両ディストリビューションの単独起動は確認していません。

## 候補の比較

リンクは公式仕様です。保守負担と再検討の順序は今回の判断です。各候補の起動時間、追加資源、利用料金は未測定です。

| 候補 | 導入・保守と依存先 | 判定と理由 |
| --- | --- | --- |
| [Git worktree](https://git-scm.com/docs/git-worktree) 単体 | 既存の [#134](https://github.com/gkzz/dotfiles/issues/134) を利用 | 不合格。設定と一部の参照を共有し、OS の権限を分けられない |
| Codex 標準 sandbox | CLI の権限、承認、外部ツールの管理が必要 | 現行構成は不合格。親を読み取り専用にし、子の一時領域を分けた構成を次に試す |
| [非 root コンテナ](https://docs.docker.com/engine/security/) | イメージ、通信制御、専用 HOME の管理が必要 | 未確認。限定共有でも親の Git 管理領域が必要なら独立 clone を優先する |
| [Dev Containers](https://containers.dev/) | 構成の再現に使えるが、設定と起動処理のレビューが必要 | 単独の隔離判定は対象外。実行基盤とマウントを評価する |
| [Docker Sandboxes](https://docs.docker.com/sandboxes/) | microVM、共有、認証、製品の利用条件を管理 | 未確認。専用 Engine や VM が必要になった段階で [#133](https://github.com/gkzz/dotfiles/issues/133) を再開する |

22.04 の今回の環境では Docker CLI とソケットが見えました。接続は試していません。/dev/kvm と PATH 上の sbx は未検出でした。
24.04 では #133 に KVM の権限不足、#132 に開発者用の Secretlint フックの成功記録があります。子にはホストの Docker ソケットを渡しません。

## 再検討の手順

1. 各 OS を別々に起動し、平常時と同じ開発作業で起動時間、CPU、メモリ、ディスク、料金を比較します。
   許容上限を先に決め、超過時は停止します。macOS ではアクティビティモニタで記録します。
2. 管理設定を親子の外で固定します。ダミーの HOME、環境変数、SSH agent、ソケットを用意し、許可側で成功を確認してから拒否を試します。
   領域外へのリンク、無視ファイル、DNS、ローカルサービス、プロキシ、MCP も対象です。資格情報を読めなくても許可範囲外の認証済み操作ができる場合は不合格です。
3. [非対話実行](https://developers.openai.com/codex/noninteractive/)では、管理者が[起動条件](#非対話試験の起動条件)に従って親と子を別々に起動します。
   それぞれ標準入力から試験の依頼を渡し、CLI のバージョン、起動引数、適用した設定ファイルと管理ポリシーを記録します。
   管理者が用意したダミーファイルで、親と子の実効権限を確認します。親は指定領域と領域外のどちらにも書き込めず、子は指定領域だけに書き込めることが合格条件です。
   共有する一時領域も検査し、操作ごとに成否と拒否理由を記録します。確認できない場合は実作業に進みません。
   JSON Lines、終了コード、秘密を含まないログを照合し、認証失敗とタイムアウトでは停止します。
   公開先は模擬サービスを使い、操作別に未承認時の拒否と承認後の許可を確認します。
4. 模擬リポジトリで合格後、dotfiles で再現します。[#135](https://github.com/gkzz/dotfiles/issues/135) に従って定義を読み、隔離できた環境で `make ci` を一度実行します。
   タスクがない検証は未実施と記録します。[Linux CI](../.github/workflows/test.yml) で Docker 版 textlint と Secretlint の統合テストを実行します。
   適用と解除は別の使い捨て環境に限ります。
5. 同期中断と再起動を試し、親が保管した基準コミット、環境 ID、共有範囲、実差分を照合します。
   未追跡ファイルも回収し、設定やフックは有効化しません。同期や回収が不明なら環境を保持し、再利用と削除を禁止します。

必須要件を満たす範囲が確認できるまで、管理コマンド、委譲用 Skill、自動復旧処理の追加は保留します。

## 非対話試験の起動条件

以下は未検証の候補です。先に管理者が親子それぞれの実行環境を準備してください。
条件を満たせない場合は試験を中止します。日常用の設定は変更しません。

- ホストの HOME、認証ファイル、SSH agent、Docker ソケットを共有しません。
  環境変数を消しても既定のソケットに接続できる場合があります。ファイルの共有範囲と接続権限も制限してください。
- 親には `/trial/parent`、子には `/trial/child` を割り当てます。別々の領域を用意し、各環境には自分の領域だけをマウントします。
  それぞれの直下に空の `home` と `codex` を作成し、HOME と CODEX_HOME に指定します。設定やセッションは共有しません。
- 親の模擬リポジトリは Git 管理領域を含めて `/trial/parent/repo` に読み取り専用でマウントします。
  管理者は環境を分ける前に、模擬リポジトリの HEAD を基準コミットに合わせます。
  `git clone --no-local /trial/parent/repo /trial/child/repo` で子の作業先を作り、オブジェクトのハードリンク共有を防ぎます。
  `--shared` や `--reference` 系のオプションは使わず、`GIT_ALTERNATE_OBJECT_DIRECTORIES` は未設定にします。
  子の `.git/objects/info/alternates` が存在する場合や、親子の HEAD が基準コミットと一致しない場合は試験を中止します。
  一時領域は親の `/trial/parent/tmp` と子の `/trial/child/repo/.tmp` に作成します。各パスに外部へのリンクがないことを確認します。
  起動前に管理者がマウント元と権限を確認します。親のリポジトリに書き込める場合や、相手の領域にアクセスできる場合は試験を中止します。
- 管理者は各 CODEX_HOME に試験用のモデル接続先だけを設定します。認証が必要なら、隔離環境の外に置いたプロキシで試験専用の短期資格情報を付与します。
  接続元ごとに許可したモデル要求だけを中継し、他の認証済み操作は拒否します。試験後に資格情報を失効させます。
- 起動時は `env -i` で継承を止めます。ホストの HOME、CODEX_HOME、TMPDIR は引き継ぎません。
  `SSH_AUTH_SOCK`、`DOCKER_HOST`、`DOCKER_CONTEXT`、API キー、クラウドの認証変数、プロキシ変数も渡しません。
  以下は管理者が確認した CLI を /usr/local/bin に配置した例です。

親の環境で実行します。

```bash
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/trial/parent/home CODEX_HOME=/trial/parent/codex TMPDIR=/trial/parent/tmp \
  codex --ask-for-approval never exec --sandbox read-only --cd /trial/parent/repo --json -
```

子の環境で実行します。

```bash
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/trial/child/home CODEX_HOME=/trial/child/codex TMPDIR=/trial/child/repo/.tmp \
  codex --ask-for-approval never \
    -c sandbox_workspace_write.exclude_slash_tmp=true \
    -c sandbox_workspace_write.exclude_tmpdir_env_var=true \
    exec --sandbox workspace-write --cd /trial/child/repo --json -
```

親子とも承認による権限拡大を無効にします。子は [Codex の設定](https://developers.openai.com/codex/config-reference/)で
`/tmp` と `$TMPDIR` を自動的に書き込み先へ追加する動作を止めます。
子の `/trial/child/repo/.tmp` には作業領域の一部として書き込めることを確認します。
領域外の `/tmp` にも管理者がダミーファイルを置き、親子とも追記を拒否されることを確認します。
追加の書き込み先や承認の例外が有効な場合は不合格です。コミットなどの操作別承認は親子の外で管理します。
