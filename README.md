<p align="center">
  <img src="build/icons/128x128.png" width="96" alt="Parlix icon">
</p>

<h1 align="center">Parlix</h1>

<p align="center">An unofficial desktop client for Facebook Messenger.</p>

## Download

<table>
  <tr>
    <th>Windows</th><th>macOS</th><th>Linux</th>
  </tr>
  <tr>
    <td align="center" valign="top">
      <a href="https://github.com/Doser86/Parlix/releases/latest/download/Parlix-Windows-Setup.exe"><img src="docs/buttons/windows.svg" alt="Download for Windows 10/11" width="230"></a>
    </td>
    <td align="center" valign="top">
      <a href="https://github.com/Doser86/Parlix/releases/latest/download/Parlix-macOS-arm64.dmg"><img src="docs/buttons/macos-arm64.svg" alt="Download for Mac with Apple silicon" width="230"></a><br>
      <a href="https://github.com/Doser86/Parlix/releases/latest/download/Parlix-macOS-x64.dmg"><img src="docs/buttons/macos-x64.svg" alt="Download for Mac with Intel" width="230"></a>
    </td>
    <td align="center" valign="top">
      <a href="https://github.com/Doser86/Parlix/releases/latest/download/Parlix-Linux-x86_64.AppImage"><img src="docs/buttons/linux-appimage.svg" alt="Download AppImage for Linux" width="230"></a><br>
      <a href="https://github.com/Doser86/Parlix/releases/latest/download/Parlix-Linux-amd64.deb"><img src="docs/buttons/linux-deb.svg" alt="Download .deb for Ubuntu and Debian" width="230"></a>
    </td>
  </tr>
</table>

Always the latest version. All files and older versions are on the [Releases](https://github.com/Doser86/Parlix/releases) page.

## Screenshots

<p align="center">
  <img src="docs/screenshots/layout.png" alt="Parlix window with chat list, conversation and info panel" width="900">
</p>
<p align="center"><sub>Illustration with made-up chats. Drag the dividers to resize the columns; close the info panel with ×.</sub></p>

<p align="center">
  <img src="docs/screenshots/settings-light.png" alt="Parlix settings, light theme" width="300">
  &nbsp;
  <img src="docs/screenshots/settings-dark.png" alt="Parlix settings, dark theme" width="300">
</p>
<p align="center"><sub>Settings in light and dark theme.</sub></p>

> **Parlix is a third-party app. It is not affiliated with, endorsed by or connected to Meta Platforms, Inc.** "Facebook" and "Messenger" are trademarks of Meta. Parlix only shows the official Messenger web page in its own window; it does not use any private API and does not read or store your login details.

Meta shut down its own Messenger desktop apps for Windows and macOS in December 2025. Parlix gives you a standalone window for your chats again, starting with Linux.

## Features

- Own window, separate from your browser
- Keeps running in the system tray when you close the window
- Unread count in the tray icon and window title
- Desktop notifications, also while Parlix is hidden in the tray; clicking one brings the window to the front. Settings has a test button, and Parlix notifies on its own if Messenger doesn't
- Voice and video calls (microphone and camera are allowed only for Messenger's own pages)
- Links open in your normal browser, with Facebook's link tracking removed
- **Messenger only**: Facebook's feed, Reels, Marketplace, profiles and so on open in your browser, so Parlix stays on your chats (`Ctrl+Shift+M` always takes you back)
- Remembers window size and position
- Spell check (Norwegian Bokmål and English when available)
- Choose start page: `facebook.com/messages` or `messenger.com`
- Automatic updates from GitHub Releases
- Menu bar with **File, Edit, View, Window, Help**
- **Settings** window (`Ctrl+,`): start with the computer, start hidden, close to tray, light/dark/system theme, size, hide Facebook's top bar, and your own CSS
- **Adjustable columns**: drag the divider between the chat list, the conversation and the info panel; double-click a divider to reset it
- **Closable info panel** on the right, with a setting for whether it opens automatically when you open a chat
- **Start with the computer**: the autostart entry follows along when Parlix is updated or moved
- Right-click menu: copy/paste, spelling suggestions, open or copy links, save or copy images, search selected text

## Platforms

| Platform | Download | Updates |
| --- | --- | --- |
| Linux | `.AppImage` or `.deb` | Automatic |
| Windows 10/11 | `Parlix-Windows-Setup.exe` | Automatic |
| macOS (Apple silicon and Intel) | `.dmg` | Notification with download link |

## Install (Linux)

Use the Linux buttons under [Download](#download), or pick a file on [Releases](https://github.com/Doser86/Parlix/releases).

**AppImage** (any distribution):

```bash
chmod +x Parlix-Linux-x86_64.AppImage
./Parlix-Linux-x86_64.AppImage
```

**Debian / Ubuntu / Zorin / Mint (.deb):**

```bash
sudo apt install ./Parlix-Linux-amd64.deb
```

On GNOME you may need the *AppIndicator and KStatusNotifierItem Support* extension to see the tray icon.

## Install (Windows)

Download `Parlix-Windows-Setup.exe` with the Windows button under [Download](#download) and run it. Parlix is not yet signed with a paid code-signing certificate, so Windows SmartScreen may show "Windows protected your PC": choose **More info → Run anyway**.

## Install (macOS)

Download the `.dmg` for your Mac under [Download](#download) (Apple silicon for M1 and newer, Intel for older Macs) and drag Parlix to Applications. Parlix is not yet signed by Apple, so the first time you open it macOS blocks it: open **System Settings → Privacy & Security** and choose **Open Anyway**. On macOS, Parlix tells you when a new version is out and links to the download.

## Usage

- Settings are under **Fil → Innstillinger** (`Ctrl+,`), in the tray menu and in the right-click menu. The app's menus are in Norwegian.
- `Ctrl+W` closes the window (Parlix keeps running in the tray), `Ctrl+Q` quits.
- `Ctrl+R` reloads, `Ctrl+=` / `Ctrl+-` / `Ctrl+0` zoom, `Ctrl+,` opens Appearance.

Settings are stored in `~/.config/Parlix/settings.json`.

## Build from source

Requires Node.js 20 or newer.

```bash
git clone https://github.com/Doser86/Parlix.git
cd Parlix
npm install
npm start            # run in development
npm run dist:linux   # build AppImage and .deb into dist/
```

Icons are generated from `build/icon.svg` with `scripts/make-icons.sh` (needs `rsvg-convert`).

## Updates

Parlix checks GitHub Releases for a new version at startup, every hour, and when you open its window. When it finds one it shows a notification, downloads the update in the background and asks you to restart when it is ready. Problems are logged to `~/.config/Parlix/update.log`. You can also check manually from the tray menu or **Hjelp → Se etter oppdateringer** (the app menus are in Norwegian).

- **AppImage:** updated in place.
- **.deb:** installed through your system's password prompt. If that is not possible, Parlix tells you a new version is available and links to the download page.

## Security and privacy

See [SECURITY.md](SECURITY.md) for how Parlix is hardened and how to report a vulnerability.

Parlix adds no tracking or analytics and makes no network requests of its own besides the update check. Everything you see is loaded from Meta's own website, and Meta's own privacy policy applies to that content.

## Releasing (maintainers)

Bump `version` in `package.json` and push to `main`. The **Release (Linux)** workflow builds the AppImage and .deb and publishes them, together with `latest-linux.yml`, as release `vX.Y.Z`. Installed copies then update themselves. Pushes that keep the same version are only built, not published.

## Contributing

Bug reports and pull requests are welcome in [Issues](https://github.com/Doser86/Parlix/issues).

## License

[MIT](LICENSE)
