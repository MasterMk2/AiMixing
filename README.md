# AgentContact

AI の道具で行った会話を、別の道具で続けられるようにします。

今できるのは、Codex の会話を Claude Code で続けることです。道具ごとの読み書きは分けてあり、ほかの道具も足せます。

## 使い方

Node.js 22.15 以上が必要です。ほかに入れるものはありません。

### Windows（PowerShell）

どれも、書き換えずにそのまま貼れます。最初に一度だけ、置きます。

```powershell
git clone https://github.com/MasterMk2/AgentContact "$HOME\AgentContact"
```

Codex の会話を、全部のフォルダから並べます。

```powershell
node "$HOME\AgentContact\bin\cli.mjs" list codex --all
```

Codex を使っていたフォルダに移ってから、いちばん新しい会話を確かめます。これはまだ何も書きません。

```powershell
node "$HOME\AgentContact\bin\cli.mjs" copy codex claude latest --dry-run
```

よければ、写します。

```powershell
node "$HOME\AgentContact\bin\cli.mjs" copy codex claude latest
```

最後に `claude --resume` で始まる行が出ます。それを実行すると、続きから話せます。

ほかの会話を写すときは、`latest` の代わりに、一覧に出た ID を書きます。ID を使うときは、どのフォルダで動かしてもかまいません。

新しい版にするときは、これを貼ります。

```powershell
git -C "$HOME\AgentContact" pull
```

### Mac と Linux

`\` を `/` に変えれば、同じように使えます。

### 長い会話

長い会話をそのまま続けると、最初の発言で利用枠を多く使います。写すときに目安が出るので、多ければ `--last 20` のように、最後のやりとりだけにしてください。

## 安全のための決まり

- 選んだ会話だけを写します。全部をまとめて写す機能はありません。
- よくある形の鍵やパスワードは、何も指定しなくても `[伏せ字: 種類]` に置き換えます。
- もとの道具に向けた指示（AGENTS.md や環境の説明など）は、本人の発言に見える形では渡しません。
- 通信しません。ほかのプログラムも動かしません。
- もとの記録には書きません。すでにある会話も書き換えません。書くのは、新しい会話のファイル1つと、写した控え（`~/.agentcontact/copies.jsonl`）だけです。

どれも `test/` で確かめています。

## 知っておくこと

- 写した会話を続けると、その中身は続けた先の会社に送られます。
- 伏せ字の対象は、形の決まっている鍵と、`PASSWORD=` のように名前から分かるものだけです。文章の中に書いたパスワードや、個人情報は見つけられません。
- Codex には、Claude Code の会話を取り込む機能があります。そうして取り込まれた会話には、一覧と `--dry-run` で印が付きます。元の会話が残っていれば、写すよりそちらを開くほうが、道具の動きまでそろっています。
- 画像、考えている途中の記録、ウェブ検索の記録は写しません。写さなかった種類と数は、画面に出ます。
- どの道具も、会話の記録の形を公開の約束にはしていません。更新で読めなくなることがあります。確かめ方と直し方は [docs/tools.md](docs/tools.md) にあります。

## 参考にしたもの

次の2つを読んで、設計の参考にしました。コードは写していません。どちらも MIT ライセンスです。

- [codex2claude](https://github.com/MisterBrookT/codex2claude)（Yinghao Tang）
- [transession](https://github.com/inmzhang/transession)（Yiming Zhang、2026年12月に保守終了）

似た道具との違いは [docs/similar.md](docs/similar.md) にあります。

## ライセンス

[MIT](LICENSE)
