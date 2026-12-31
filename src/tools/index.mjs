// 道具の一覧。足し方は docs/tools.md。
//
// 読める道具: list({ cwd }) と load(id) を持つ。ファイルは読むだけで、何も書かない。
// 書ける道具: render(conversation, { cwd }) を持つ。何をどこに書くかを返すだけで、自分では書かない。
//             実際に書くのは src/cli.mjs の1か所で、上書きもそこで防ぐ。
import * as claude from "./claude.mjs";
import * as codex from "./codex.mjs";

export const TOOLS = { codex, claude };
export const readable = Object.keys(TOOLS).filter((name) => TOOLS[name].load);
export const writable = Object.keys(TOOLS).filter((name) => TOOLS[name].render);
