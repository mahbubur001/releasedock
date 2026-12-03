/** Splits text into plain parts and links: web addresses, and `#123` as a GitHub issue when the product has a
 *  GitHub repository (research feature #25). */
export type LinkPart = { text: string; href?: string };

const URL_OR_ISSUE = /(https?:\/\/[^\s<>"']+)|(^|[\s(])#(\d{1,7})\b/g;

export function linkParts(text: string, github?: string): LinkPart[] {
  const repo = github?.replace(/\.git$/, "").replace(/\/+$/, "");
  const parts: LinkPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_OR_ISSUE)) {
    const at = m.index ?? 0;
    if (m[1]) {
      // A sentence's closing punctuation isn't part of the address.
      const url = m[1].replace(/[.,;:!?)\]]+$/, "");
      if (at > last) parts.push({ text: text.slice(last, at) });
      parts.push({ text: url, href: url });
      last = at + url.length;
    } else if (repo && /^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(repo)) {
      const start = at + m[2].length;
      if (start > last) parts.push({ text: text.slice(last, start) });
      parts.push({ text: `#${m[3]}`, href: `${repo}/issues/${m[3]}` });
      last = start + 1 + m[3].length;
    }
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts.filter((p) => p.text);
}
