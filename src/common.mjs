// どの道具の読み書きでも使う小物。
import fs from "node:fs";
import path from "node:path";

/** この道具の名前。仮の名前なので、変えるときは package.json の name と bin だけを直せば済むようにしてある。 */
export const NAME = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).name;

/** 使う人に見せて終わる失敗。これ以外の例外は、作りの間違いとして扱う。 */
export class UserError extends Error {}

export const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** 1行に1つの JSON を読む。読めない行は飛ばして数える。 */
export function parseJsonLines(text) {
  const records = [];
  let broken = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      // 書いている途中の行など
    }
    if (record && typeof record === "object") records.push(record);
    else broken += 1;
  }
  return { records, broken };
}

/** Windows の `\\?\D:\...` を、ふつうの `D:\...` に直す。 */
export function plainPath(place) {
  return String(place ?? "").replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}

export function samePlace(a, b) {
  const normal = (place) => {
    const plain = plainPath(place).replace(/[\\/]+$/, "");
    return /^[a-z]:/i.test(plain) ? plain.replaceAll("/", "\\").toLowerCase() : plain;
  };
  return normal(a) === normal(b);
}

/** 記録の中の文字を画面に出せる形にする。画面を操る文字や、並びを逆にする文字を除く。 */
export function printable(text) {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").trim();
}

/**
 * 新しいファイルを1つ作る。すでにあれば書かない。
 * 途中で止まっても壊れたファイルが残らないように、別の名前で書き終えてから置く。
 */
export function writeNewFile(file, text) {
  if (fs.existsSync(file)) throw new UserError(`すでにファイルがあります: ${file}`);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, text, { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}
