// Light, line-by-line syntax colouring shared by every diff (research P2 #14). Never changes the text.
import type { ReactNode } from "react";

export type Lang = "php" | "js" | "css" | "json" | "readme" | undefined;

export function langOf(path: string): Lang {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "php") return "php";
  if (["js", "jsx", "ts", "tsx", "mjs", "cjs"].includes(ext)) return "js";
  if (["css", "scss"].includes(ext)) return "css";
  if (ext === "json") return "json";
  if (["txt", "md"].includes(ext)) return "readme";
  return undefined;
}

const KEYWORDS: Partial<Record<NonNullable<Lang>, RegExp>> = {
  php: /^(?:function|return|if|else|elseif|foreach|for|while|class|public|private|protected|static|new|use|namespace|echo|array|null|true|false|const|define|require_once|include_once|extends|implements|try|catch|throw|fn|match)$/i,
  js: /^(?:function|return|if|else|for|while|const|let|var|class|new|import|export|from|default|async|await|null|undefined|true|false|this|try|catch|throw)$/,
};

// Groups: 1 comment, 2 string, 3 number, 4 $variable (PHP) or property (CSS), 5 word.
const CODE_TOKEN = /(\/\/.*$|\/\*.*?\*\/|\/\*.*$|(?<![\w$])#(?![[{]).*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|(\$[A-Za-z_]\w*)|([A-Za-z_]\w*)/g;
const CSS_TOKEN = /(\/\*.*?\*\/|\/\*.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%)?)|([a-z-]+)(?=\s*:)()/g;

/** Light, line-by-line colouring for the review diff (research P2 #14). Never changes the text. */
export function highlight(code: string, lang: Lang): ReactNode {
  if (!lang || code.length > 2000) return code;
  if (lang === "readme") return /^\s*(=+|#+)\s/.test(code) ? <span className="hl-h">{code}</span> : code;
  const token = new RegExp(lang === "css" ? CSS_TOKEN : CODE_TOKEN);
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (let m = token.exec(code); m; m = token.exec(code)) {
    const [text, comment, str, num, varOrProp, word] = m;
    if (text.length === 0) { token.lastIndex++; continue; }
    if (m.index > last) out.push(code.slice(last, m.index));
    // `#` starts a comment in PHP only.
    const cls = comment && !(lang === "js" && text.startsWith("#")) ? "hl-c"
      : str ? "hl-s" : num ? "hl-n"
      : varOrProp ? (lang === "css" ? "hl-k" : "hl-v")
      : word && KEYWORDS[lang]?.test(word) ? "hl-k" : undefined;
    out.push(cls ? <span key={key++} className={cls}>{text}</span> : text);
    last = m.index + text.length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}
