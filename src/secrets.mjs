// 鍵らしい文字列を伏せる。
//
// 見つけられるのは、形の決まっている鍵と、PASSWORD= のように名前から分かるものだけ。
// 文章の中のパスワードや個人情報は見つけられない。README にもそう書いてある。

const NAME =
  "[\\w.-]{0,40}(?:passw(?:or)?d|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)[\\w.-]{0,40}";

export const SECRET_KEY = new RegExp(`^${NAME}$`, "i");

// [種類, 形, 残す部分があるか]。残す部分は1つ目のかっこ。
const PATTERNS = [
  ["秘密鍵", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ["Anthropicの鍵", /\bsk-ant-[\w-]{16,}/g],
  ["OpenAIの鍵", /\bsk-[\w-]{20,}/g],
  ["GitHubの鍵", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})/g],
  ["AWSの鍵", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ["Googleの鍵", /\b(?:AIza[\w-]{30,}|ya29\.[\w-]{20,}|GOCSPX-[\w-]{20,})/g],
  ["Slackの鍵", /\bxox[a-z]-[\w-]{10,}/g],
  ["Discordの鍵", /\b[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,}/g],
  ["JWT", /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g],
  ["認証ヘッダー", /(\b(?:bearer|basic)\s+)[A-Za-z0-9+/_.~=-]{16,}/gi, true],
  ["URLのパスワード", /(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@]{1,100}:)[^\s/@]{1,200}(?=@)/gi, true],
  // name = "値"、"name": "値"、\"name\": \"値\"
  ["パスワードなど", new RegExp(`(\\b${NAME}\\\\?["']?\\s{0,4}[:=]\\s{0,4}(\\\\?["']))(?:(?!\\2)[^\\r\\n]){6,}(?=\\2)`, "gi"), true],
  // .env の NAME=値
  ["パスワードなど", new RegExp(`(^[ \\t]*(?:export |set |\\$env:|- )?${NAME} ?= ?)[^\\s"'(){}<>;]{6,}(?=\\r?$)`, "gim"), true],
  // YAML の name: 値。型の宣言などを巻き込まないように、数字を含むものだけ
  ["パスワードなど", new RegExp(`(^[ \\t]*(?:- )?${NAME}: ?)(?=\\S*\\d)[^\\s"'(){}<>;]{6,}(?=\\r?$)`, "gim"), true],
  // 終わりの行が切れた秘密鍵。後ろに続く別の鍵の頭まで飲み込まないように、最後に探す
  ["秘密鍵", /-----BEGIN [A-Z ]*PRIVATE KEY-----[A-Za-z0-9+/=\s\\]*/g],
];

export function redact(text, counts = {}) {
  for (const [label, pattern, keep] of PATTERNS) {
    text = text.replace(pattern, (...match) => {
      counts[label] = (counts[label] ?? 0) + 1;
      return `${keep ? match[1] : ""}[伏せ字: ${label}]`;
    });
  }
  return text;
}
