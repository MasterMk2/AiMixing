# 道具ごとの読み書き

```
Codex の記録 ─ 読む ─▶ 共通の会話の形 ─ 鍵を伏せる・切り詰める ─ 書く ─▶ Claude Code の記録
 src/tools/codex.mjs    src/conversation.mjs                       src/tools/claude.mjs
```

読む側と書く側は、互いを知りません。間にあるのは、`src/conversation.mjs` の最初に書いた共通の形だけです。鍵を伏せるのと、ファイルに書くのは、間の1か所で行います。道具を足す人が忘れても、抜けません。

## 道具を足す

1. `src/tools/` に、名前を付けた `.mjs` を作ります。読める道具は `label` と `list` と `load`、書ける道具は `label` と `render` を出します。片方だけでもかまいません。
2. `src/tools/index.mjs` の `TOOLS` に足します。
3. 作り物の記録で試験を書きます。本物の会話、名前、メールアドレス、鍵は入れません。書ける道具は `test/tools.test.mjs` が約束を自動で確かめます。

道具のファイルの中では、書き込み、通信、ほかのプログラムの実行をしません。`test/safety.test.mjs` が見張っています。依存も増やしません。

## Codex（読む）

記録は `~/.codex/sessions` と `~/.codex/archived_sessions` にあります。形は公開されているソースで確かめられます。最後に照らし合わせたのは `openai/codex` の `cfbdbdc`（2026-12-28）です。

- 行の種類: `codex-rs/history/src/lib.rs` の `RolloutItem`
- 発言と道具の種類: `codex-rs/protocol/src/models.rs` の `ResponseItem`
- 先頭の行、巻き戻し、枝分かれ: `codex-rs/protocol/src/protocol.rs` の `SessionMeta` と `HistoryPosition`
- ファイルの名前: `codex-rs/rollout/src/rollout_file_name.rs`
- 差し込まれた説明の見分け方: `codex-rs/core/src/context/contextual_user_message.rs`
- Claude Code から取り込まれた会話: `codex-rs/external-agent-migration/src/sessions/` の `ledger.rs` と `records_common.rs`

形が変わると、「取り込まなかったもの」に知らない名前が出るか、「読めません」と出ます。

## Claude Code（書く）

Claude Code を更新したら、これを動かします。

```
npm run check-claude
```

作り物の会話を、パソコンの中だけの偽の API につないだ Claude Code で開いて、送られる中身を調べます。本物の API は呼ばないので、利用枠は減りません。ふだんの記録にも触りません。

NG が出たら `src/tools/claude.mjs` の `render` を直し、`TESTED` を確かめた版に書き換えます。会話を置く場所の決まりは [公式の説明](https://code.claude.com/docs/en/sessions#where-transcripts-are-stored) にあります。

## T3 Code（まだ作っていない）

`pingdotgg/t3code` の `317b7f8`（2026-12-31）で確かめたことです。

- **T3 Code へ**: 作らなくて済みます。T3 Code の設定に、Codex と Claude Code の会話を取り込む機能があります（`docs/user/install.md` の Import projects and conversations）。30日以内に動きのあった会話が対象で、文字だけが最大200件入ります。Codex の会話は、ここを通さずに直接取り込めます。
- **T3 Code から**: 作れます。書き出しの機能はありませんが、`t3 thread show` に `--json` と `--messages` を付けると、発言を JSON で取り出せます。その出力のファイルを読む側を足せば、共通の形に直せます。道具の動きと時刻は入っていません。
- **データベースは直接読まない**: 会話は `~/.t3/userdata/statev2.sqlite` にあります。形の変更がもう190回を超えていて、追いかけるのが大変です。
- **注意**: T3 Code は、返事が全部 `<synthetic>` という印の Claude Code の会話を、失敗した会話とみなして飛ばします（`AgentSessionScanner.ts`）。ここが書き出す会話も、Claude が一度答えるまでは飛ばされます。
