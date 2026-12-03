/** The SVN username check from design-preview/username-check-and-drop-zone.html; rd-store's
 * `svn_username_problem` gives the same messages before anything is stored. */

export const EMAIL_USERNAME =
  "That's an email address. SVN needs your WordPress.org username: the name in your profile link, profiles.wordpress.org/username.";
export const USERNAME_CHARACTERS = "WordPress.org usernames use only letters, numbers, spaces and - _ .";

export interface UsernameCheck {
  /** The field's new value: a pasted profile link becomes its username; `final` also trims. */
  value: string;
  error?: string;
  note?: string;
}

const PROFILE_LINK = /^(?:https?:\/\/)?profiles\.wordpress\.org\/([^/?#\s]+)\/?(?:[?#].*)?$/i;

/** `final` is for leaving the field or saving: spaces at the ends are removed then, not while typing. */
export function checkSvnUsername(raw: string, final = false): UsernameCheck {
  let value = final ? raw.trim() : raw;
  let note: string | undefined;
  const link = raw.trim().match(PROFILE_LINK);
  if (link) {
    try { value = decodeURIComponent(link[1]); } catch { value = link[1]; }
    note = "Taken from your profile link.";
  }
  const name = value.trim();
  if (!name) return { value };
  if (name.includes("@")) return { value, error: EMAIL_USERNAME };
  if (/[^A-Za-z0-9 _.-]/.test(name)) return { value, error: USERNAME_CHARACTERS };
  return { value, note };
}
