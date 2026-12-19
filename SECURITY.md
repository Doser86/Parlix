# Security policy

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Use GitHub's private
reporting instead: **Security → Report a vulnerability** on this repository.

Include what you found, how to reproduce it and which version you use. You will get a
reply as soon as possible, and a fix will be released before details are made public.

## Supported versions

Only the latest release gets security fixes. Parlix updates itself automatically, so
keep automatic updates on.

## How Parlix protects you

- **Only Messenger's own sites run inside the app.** Pages on `facebook.com` and
  `messenger.com` are shown; every other link, redirect or popup opens in your normal
  browser instead. User-uploaded file hosts are never opened as pages.
- **No access to your computer from the web page.** The page runs sandboxed with context
  isolation and no Node.js access. The only thing exposed to it is "bring the window to
  the front" when a notification is clicked.
- **Minimal permissions.** Only notifications, microphone/camera (for calls), clipboard
  write and fullscreen are granted, and only to Messenger's own pages. Everything else
  (location, USB, serial and so on) is refused. Screen sharing always asks you first.
- **Encrypted login cookies.** Session cookies are encrypted with your system keyring
  (GNOME Keyring / KWallet), so copying the profile folder does not give access to your
  account. If no keyring is running, Chromium falls back to a weaker built-in key.
- **Hardened Electron build.** The `RunAsNode`, `NODE_OPTIONS` and `--inspect` entry
  points are switched off, the app only loads its own code from its own archive,
  and archive integrity is checked at startup.
- **No developer tools in releases**, to protect against "paste this code" scams.
- **Verified updates.** Updates are downloaded only from this repository's GitHub
  Releases and checked against a SHA-512 hash before they are installed.
- **No tracking.** Parlix makes no network requests of its own besides the update check.
