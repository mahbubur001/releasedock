import { useState } from "react";
import { checkSvnUsername } from "./svnUsername";

/** Props for a username input plus the message to show under it (design-preview/username-check-and-drop-zone.html). */
export function useSvnUsername(value: string, onChange: (value: string) => void) {
  const [note, setNote] = useState<string>();
  const { error } = checkSvnUsername(value);
  const update = (raw: string, final: boolean) => {
    const check = checkSvnUsername(raw, final);
    // Leaving the field keeps the profile-link note; editing it clears the note.
    if (check.note || raw !== value) setNote(check.note);
    if (check.value !== value) onChange(check.value);
  };
  return {
    error,
    message: error ?? note,
    inputProps: {
      className: `field${error ? " invalid" : ""}`,
      spellCheck: false,
      autoComplete: "off",
      autoCapitalize: "off",
      "aria-invalid": !!error,
      value,
      onChange: (e: { target: { value: string } }) => update(e.target.value, false),
      onBlur: (e: { target: { value: string } }) => update(e.target.value, true),
    },
  };
}
