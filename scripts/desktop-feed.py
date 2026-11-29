#!/usr/bin/env python3
"""Update feed for the Tauri app (desktop/), run by .github/workflows/desktop-release.yml.

Writes updates/desktop/latest-beta.json (or latest.json) in the Tauri updater's format and adds
the version's notes to updates/desktop/releases.json, which the update window shows. Desktop
entries never go into updates/releases.json: the Swift release script turns that file into the
Sparkle appcast, so a desktop entry there would be offered to Swift users.

Before anything is written, every updater signature is checked against the public key built into
the app (as scripts/verify-ed-signature.swift does for Sparkle): an update signed with the wrong
key would be refused by every installed copy.

Usage:
  scripts/desktop-feed.py check-version <version>
      Exits non-zero unless <version> is newer than every version in updates/desktop/releases.json.
  scripts/desktop-feed.py notes <version> [fallback]
      Prints the version's CHANGELOG.md section, or the fallback text.
  scripts/desktop-feed.py verify <pubkey> <file>...
      Checks <file>.sig for each file.
  scripts/desktop-feed.py publish --version V --channel beta|stable --assets DIR --pubkey KEY
                                  [--notes TEXT] [--repo owner/name]
      Verifies, then writes both feed files. Only the stdlib is needed, plus the `cryptography`
      package for Ed25519.
"""

import argparse
import base64
import email.utils
import hashlib
import html
import json
import os
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FEED_DIR = os.path.join(ROOT, "updates", "desktop")
CHANGELOG = os.path.join(ROOT, "CHANGELOG.md")
TAG_PREFIX = "desktop-v"

# Asset file name (after the workflow renames the bundles) for each updater platform key.
# The macOS build is universal, so both darwin keys get the same archive.
PLATFORMS = {
    "darwin-aarch64": "ReleaseDock-{v}-macos-universal.app.tar.gz",
    "darwin-x86_64": "ReleaseDock-{v}-macos-universal.app.tar.gz",
    "windows-x86_64": "ReleaseDock-{v}-windows-x64-setup.exe",
    "linux-x86_64": "ReleaseDock-{v}-linux-x86_64.AppImage",
}

VERSION_RE = re.compile(r"^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$")


def fail(message):
    print(f"desktop-feed: {message}", file=sys.stderr)
    sys.exit(1)


# --- Versions (SemVer precedence, as the Tauri updater compares them) -------------------------

def version_key(version):
    match = VERSION_RE.match(version)
    if not match:
        fail(f"Version must look like 1.2.3 or 1.2.3-beta.1, not {version!r}")
    major, minor, patch, pre = match.groups()
    core = (int(major), int(minor), int(patch))
    if pre is None:
        return core, (1,)  # a release sorts after all of its pre-releases
    parts = tuple((0, int(p), "") if p.isdigit() else (1, 0, p) for p in pre.split("."))
    return core, (0, parts)


def load_history():
    path = os.path.join(FEED_DIR, "releases.json")
    return json.load(open(path)) if os.path.exists(path) else []


def check_version(version):
    for entry in load_history():
        if version_key(entry["version"]) >= version_key(version):
            fail(f"{version} must be newer than {entry['version']}, already in updates/desktop/releases.json")


# --- Notes (same CHANGELOG rules as scripts/publish-github-release.sh) -------------------------

def changelog_section(version):
    text = open(CHANGELOG).read() if os.path.exists(CHANGELOG) else ""
    match = re.search(r"^## \[" + re.escape(version) + r"\][^\n]*\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    return match.group(1).strip() if match else ""


def inline(markdown):
    s = html.escape(markdown, quote=False)
    s = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", s)
    s = re.sub(r"`([^`]+)`", r"<code>\1</code>", s)
    return re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", r'<a href="\2">\1</a>', s)


def notes_html(section):
    """### headings and "- " items (with indented continuation lines) as <h3>/<ul><li>."""
    parts, items = [], []

    def flush():
        if items:
            parts.append("<ul>" + "".join(f"<li>{inline(i)}</li>" for i in items) + "</ul>")
            items.clear()

    for line in section.splitlines():
        if line.startswith("### "):
            flush()
            parts.append(f"<h3>{inline(line[4:].strip())}</h3>")
        elif re.match(r"^[-*] ", line):
            items.append(line[2:].strip())
        elif line.strip() and items:
            items[-1] += " " + line.strip()
        elif line.strip():
            flush()
            parts.append(f"<p>{inline(line.strip())}</p>")
    flush()
    return "".join(parts)


# --- Signatures (minisign format, as written by `tauri signer`) --------------------------------

def minisign_text(value):
    """Tauri stores keys and signatures as base64 of the minisign text; accept either form."""
    value = value.strip()
    if value.startswith("untrusted comment:"):
        return value
    try:
        decoded = base64.b64decode(value, validate=False).decode()
    except (ValueError, UnicodeDecodeError):
        fail("The updater key or signature is neither minisign text nor base64 of it")
    return decoded.strip()


def verify(pubkey, path):
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    key_lines = minisign_text(pubkey).splitlines()
    key = base64.b64decode(key_lines[1])
    if len(key) != 42 or key[:2] != b"Ed":
        fail("The updater public key is not an Ed25519 minisign key")
    key_id, public = key[2:10], Ed25519PublicKey.from_public_bytes(key[10:])

    sig_path = path + ".sig"
    if not os.path.exists(sig_path):
        fail(f"{os.path.basename(sig_path)} is missing: was TAURI_SIGNING_PRIVATE_KEY set for the build?")
    lines = minisign_text(open(sig_path).read()).splitlines()
    if len(lines) < 4 or not lines[2].startswith("trusted comment: "):
        fail(f"{os.path.basename(sig_path)} is not a minisign signature")
    signature = base64.b64decode(lines[1])
    algorithm, signed_id, signature_bytes = signature[:2], signature[2:10], signature[10:]
    if signed_id != key_id:
        fail(f"{os.path.basename(path)} was signed with key {signed_id.hex()}, not the app's key {key_id.hex()}")
    data = open(path, "rb").read()
    if algorithm == b"ED":
        data = hashlib.blake2b(data, digest_size=64).digest()
    elif algorithm != b"Ed":
        fail(f"{os.path.basename(sig_path)} uses an unknown signature algorithm")
    try:
        public.verify(signature_bytes, data)
        public.verify(base64.b64decode(lines[3]), signature_bytes + lines[2][len("trusted comment: "):].encode())
    except InvalidSignature:
        fail(f"The signature of {os.path.basename(path)} does not verify with the app's public key")
    return open(sig_path).read().strip()


# --- Feed ---------------------------------------------------------------------------------------

def publish(args):
    version_key(args.version)
    check_version(args.version)
    section = changelog_section(args.version)
    notes = section or args.notes or "See the ReleaseDock changelog for details."
    tag = TAG_PREFIX + args.version

    platforms = {}
    for platform, pattern in PLATFORMS.items():
        name = pattern.format(v=args.version)
        path = os.path.join(args.assets, name)
        if not os.path.exists(path):
            fail(f"{name} is missing from {args.assets}")
        platforms[platform] = {
            "signature": verify(args.pubkey, path),
            "url": f"https://github.com/{args.repo}/releases/download/{tag}/{name}",
        }

    os.makedirs(FEED_DIR, exist_ok=True)
    latest = {
        "version": args.version,
        "notes": notes,
        "pub_date": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "platforms": platforms,
    }
    # A stable release goes to both feeds, so beta users move up to it too.
    feeds = ["latest-beta.json"] if args.channel == "beta" else ["latest.json", "latest-beta.json"]
    for feed in feeds:
        with open(os.path.join(FEED_DIR, feed), "w") as f:
            json.dump(latest, f, indent=2)
            f.write("\n")

    history = [r for r in load_history() if r["version"] != args.version]
    history.append({
        "version": args.version,
        "channel": "beta" if args.channel == "beta" else "",
        "notes": args.notes or notes,
        "date": email.utils.formatdate(time.time(), usegmt=True),
        "html": notes_html(section) if section else f"<p>{html.escape(notes)}</p>",
    })
    history.sort(key=lambda r: version_key(r["version"]), reverse=True)
    with open(os.path.join(FEED_DIR, "releases.json"), "w") as f:
        json.dump(history, f, indent=2)
        f.write("\n")
    print(f"Wrote updates/desktop/{' and '.join(feeds)} and releases.json for {args.version}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("check-version")
    p.add_argument("version")
    p = sub.add_parser("notes")
    p.add_argument("version")
    p.add_argument("fallback", nargs="?", default="")
    p = sub.add_parser("verify")
    p.add_argument("pubkey")
    p.add_argument("files", nargs="+")
    p = sub.add_parser("publish")
    p.add_argument("--version", required=True)
    p.add_argument("--channel", choices=["beta", "stable"], required=True)
    p.add_argument("--assets", required=True)
    p.add_argument("--pubkey", required=True)
    p.add_argument("--notes", default="")
    p.add_argument("--repo", default="mahbubur001/releasedock")
    args = parser.parse_args()

    if args.command == "check-version":
        version_key(args.version)
        check_version(args.version)
    elif args.command == "notes":
        print(changelog_section(args.version) or args.fallback or "See the ReleaseDock changelog for details.")
    elif args.command == "verify":
        for path in args.files:
            verify(args.pubkey, path)
            print(f"{os.path.basename(path)}: signature OK")
    else:
        publish(args)


if __name__ == "__main__":
    main()
