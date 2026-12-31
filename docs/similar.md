# 似た道具との違い

2026-12-31 に、README とソースを読んで比べました。どれも動かしてはいません。

| 道具 | できること | ここと違う所 |
|---|---|---|
| [hopsesh](https://github.com/roeehrl/hopsesh)（Apache-2.0） | Codex、Claude Code などの会話を、別の道具や別のパソコンで続ける。Windows にも対応 | いちばん近く、できることはずっと多い。鍵は探して知らせるが、伏せるのは `--redact` を付けたとき。大きな道具で、ssh やクラウドも扱う |
| [harness-convert](https://pypi.org/project/harness-convert/)（MIT） | 会話の変換。何も付けなければ確認だけ | 鍵を伏せる処理は見当たらない |
| [agent-session-bridge](https://github.com/connectwithprakash/agent-session-bridge)（MIT） | Claude Code、Codex、Hermes の間の変換 | 同上 |
| [Hikitsugi](https://github.com/Rijurajx/Hikitsugi)（MIT） | 目標、変えたファイル、試験の結果を MCP で引き継ぐ | 会話そのものは移さない |
| [agent-session](https://github.com/anaknegeri/agent-session)（MIT） | 作業の状態、決めたこと、次の一手を MCP で引き継ぐ | 同上 |
| [agent-session-center](https://github.com/fatedawn/agent-session-center)（Apache-2.0） | 8つの道具の会話を1つの画面で探し、再開する | 画面が中心 |
| [agent-sessions](https://github.com/tanujarun/agents-sessions)（ライセンスなし） | 会話の一覧と、ほかのディスクからの持ち込み | ライセンスがまだ決まっていないので、コードは使えない |

この道具で大事にするのは、次の3つです。ほかで足りることは広げません。

1. 何も指定しなくても鍵を伏せ、通信も依存もないこと。全部を自分で読める大きさに保つこと。
2. T3 Code の会話を読めるようにすること。上のどれも対応していません。
3. 作業の状態の引き継ぎや、別のパソコンへの移動は、ほかの道具に任せること。
