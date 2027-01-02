<div align="center">

<img src="assets/header_banner.webp" alt="StrawVerse: fast open-source anime and manga downloader" width="100%">

# StrawVerse

**A fast, open-source anime and manga downloader and player for Windows, macOS, Linux, Android and iOS.**

[![Latest release](https://img.shields.io/github/v/release/TheYogMehta/StrawVerse?style=for-the-badge&logo=github&color=3b82f6)](https://github.com/TheYogMehta/StrawVerse/releases)
[![Stars](https://img.shields.io/github/stars/TheYogMehta/StrawVerse?style=for-the-badge&logo=github&color=eab308)](https://github.com/TheYogMehta/StrawVerse/stargazers)
[![License: GPL-3.0](https://img.shields.io/github/license/TheYogMehta/StrawVerse?style=for-the-badge&color=22c55e)](LICENSE)
[![Discord](https://img.shields.io/discord/1514335663875555470?style=for-the-badge&logo=discord&logoColor=white&label=Discord&color=5865f2)](https://discord.gg/PzfUBgQ2gt)

![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4?style=flat-square&logo=windows11&logoColor=white)
![macOS](https://img.shields.io/badge/macOS-12%2B-111111?style=flat-square&logo=apple&logoColor=white)
![Linux](https://img.shields.io/badge/Linux-AppImage%20%7C%20deb-f59e0b?style=flat-square&logo=linux&logoColor=white)
![Android](https://img.shields.io/badge/Android-7.0%2B-34a853?style=flat-square&logo=android&logoColor=white)
![iOS](<https://img.shields.io/badge/iOS-15%2B%20(beta)-a855f7?style=flat-square&logo=apple&logoColor=white>)

[**⬇️ Download**](#download) · [✨ Features](#features) · [🚀 Install](#install) · [🎬 Use it](#use-it) · [👥 Watch Together](#watch-together) · [⌨️ Command line](#command-line) · [🛠️ Build](#build) · [🌐 Website](https://strawverse.theyogmehta.online)

</div>

StrawVerse lets you search, stream, read and download anime and manga from many sources in one app. Batch-download whole seasons in up to 1080p with Sub, Dub and subtitles, read manga offline, and keep your MyAnimeList up to date automatically. No ads, no locked features: free and open source under GPL-3.0.

<a id="download"></a>

## ⬇️ Download

Get the latest version from [**Releases**](https://github.com/TheYogMehta/StrawVerse/releases).

| Platform          | File                                          | Works on                               |
| :---------------- | :-------------------------------------------- | :------------------------------------- |
| 🪟 **Windows**    | `StrawVerse.Setup.<version>.exe`              | Windows 10 and 11 (64-bit)             |
| 🍎 **macOS**      | `StrawVerse-<version>-mac-arm64.zip` / `.dmg` | macOS 12+ on Apple Silicon (M1 to M4)  |
| 🐧 **Linux**      | `StrawVerse-<version>.AppImage` / `.deb`      | Ubuntu, Debian, Arch, Fedora           |
| 🤖 **Android**    | `StrawVerse-<version>.apk`                    | Android 7.0+                           |
| 📱 **iOS** (beta) | `StrawVerse-<version>.ipa`                    | iOS 15+ on iPhone and iPad, sideloaded |

> [!TIP]
> **macOS first launch:** StrawVerse is an ad-hoc signed community release, so Gatekeeper may ask you to confirm. Right-click `StrawVerse.app` in `/Applications` and choose **Open**, or run `xattr -cr /Applications/StrawVerse.app`.
>
> **iOS:** the `.ipa` is installed with AltStore, SideStore or Sideloadly. See the [iOS install guide](docs/ios-install.md).

<a id="features"></a>

## ✨ Features

| Feature                   | What it does                                                                                                |
| :------------------------ | :---------------------------------------------------------------------------------------------------------- |
| 📦 **Batch downloads**    | Whole series, seasons or the episodes you pick, downloaded in parallel from a queue.                        |
| 📚 **Manga chapters**     | Download volumes and chapters as CBZ or as image folders for offline reading.                               |
| ⚡ **Fast engine**        | Multi-threaded downloads that make the most of your connection.                                             |
| 🎚️ **Quality choice**     | 360p, 480p, 720p or 1080p, with automatic fallback when a quality is missing.                               |
| 🗣️ **Sub and Dub**        | Japanese audio with subtitles, or English dubbed releases.                                                  |
| 💬 **Subtitles your way** | Save soft subtitles as `.vtt` / `.ass` files, or merge them into the `.mp4`.                                |
| ▶️ **Player and reader**  | Stream in the built-in player or read manga in the app. Your position and layout are remembered.            |
| 👥 **Watch Together**     | Watch in sync with friends, with text and voice chat, end-to-end encrypted. [How it works](#watch-together) |
| 📈 **MyAnimeList sync**   | Sign in once and watched episodes and read chapters are tracked for you.                                    |
| 🎮 **Discord status**     | Shows what you are watching or reading on your Discord profile.                                             |
| ⌨️ **Command line**       | Search, download and run the queue from a terminal. [Commands](#command-line)                               |
| 🌙 **Tray mode**          | On desktop, close the window and downloads and episode checks keep going from the tray (opt-in).            |
| 🎨 **Your own app icon**  | Your own image for the window, taskbar, tray and shortcuts; on Android, a launcher icon colour.             |
| 🗂️ **Download All**       | One button that queues every title of a source (opt-in, Settings → Anime → Downloads & Media Server).       |

> [!IMPORTANT]
> **Legal disclaimer:** StrawVerse is an open-source local media manager and indexing application designed for developers and researchers. The developers of this application do not host, store, stream, or distribute any copyrighted media (video, audio, or images). The application functions solely as a client-side parser and downloader wrapper utilizing publicly available web resource links. We do not condone, promote, or encourage copyright infringement. By using this software, you acknowledge and agree that all download and media-access activities are conducted at your own risk and responsibility, and that you are solely responsible for ensuring compliance with all local, national, and international copyright laws and terms of service.

<a id="install"></a>

## 🚀 Install

<details>
<summary><b>🪟 Windows</b></summary>

1. Download `StrawVerse.Setup.<version>.exe` from [Releases](https://github.com/TheYogMehta/StrawVerse/releases).
2. Run the installer and start StrawVerse.

</details>

<details>
<summary><b>🍎 macOS (Apple Silicon)</b></summary>

1. Download `StrawVerse-<version>-mac-arm64.zip` (or `.dmg`) from [Releases](https://github.com/TheYogMehta/StrawVerse/releases).
2. Unzip it and drag `StrawVerse.app` into `/Applications`.
3. On first launch macOS may show a developer verification notice. Either:
   - right-click (or Control-click) `StrawVerse.app`, choose **Open**, then **Open** again; or
   - clear the quarantine flag in Terminal:
     ```bash
     xattr -cr /Applications/StrawVerse.app
     ```

</details>

<details>
<summary><b>🐧 Linux</b></summary>

1. Download `StrawVerse-<version>.AppImage` (or the `.deb` / `.zip`) from [Releases](https://github.com/TheYogMehta/StrawVerse/releases).
2. For the AppImage, make it executable and run it:
   ```bash
   chmod +x StrawVerse-<version>.AppImage
   ./StrawVerse-<version>.AppImage
   ```

</details>

<details>
<summary><b>🤖 Android</b></summary>

1. Download `StrawVerse-<version>.apk` from [Releases](https://github.com/TheYogMehta/StrawVerse/releases).
2. Open it on your phone and install it.

</details>

<details>
<summary><b>📱 iOS (beta)</b></summary>

1. Download `StrawVerse-<version>.ipa` from [Releases](https://github.com/TheYogMehta/StrawVerse/releases).
2. Install it with AltStore, SideStore or Sideloadly. The steps and the free Apple ID limits (3 apps, refresh every 7 days) are in the [iOS install guide](docs/ios-install.md).

</details>

<a id="use-it"></a>

## 🎬 Use it

1. **Search:** use the Discover page to search anime or manga; switch between them with the toggle in the header.
2. **Watch or read:** open a title to stream it in the built-in player, or read its chapters in the manga reader.
3. **Download:** select episodes or chapters, pick Sub, Dub or HSUB, and follow the queue in the Downloads tab.
4. **Watch with friends:** open **Watch Together** in the sidebar (on Android: **More** → **Watch Together**). See [Watch Together](#watch-together).

<details>
<summary><b>📺 Video guide: downloading and using StrawVerse</b></summary>

[![Watch the guide on YouTube](https://img.youtube.com/vi/ZmcE-LrofgQ/0.jpg)](https://www.youtube.com/watch?v=ZmcE-LrofgQ)

https://github.com/user-attachments/assets/9042f0f9-be25-4705-a6a5-dace3a3539e0

</details>

### ⚙️ Settings

| Setting                  | What it does                                                                                                       |
| :----------------------- | :----------------------------------------------------------------------------------------------------------------- |
| **MyAnimeList**          | Sign in with MAL (OAuth) to track plan-to-watch and plan-to-read lists automatically.                              |
| **Player**               | Subtitle style and download preferences. Save subtitle tracks as separate files or merge them into the MP4.        |
| **Quality**              | Your preferred resolution and the fallbacks when a source does not have it.                                        |
| **Server & mapping URL** | Change or reset the mapping server address, and test the connection.                                               |
| **Storage & cache**      | Size limit for cached posters (default 5 GB). The oldest are removed first; anything older than 6 days is cleared. |

<a id="watch-together"></a>

## 👥 Watch Together

Watch an episode together: the host plays, pauses, seeks and changes the speed, and everyone's player follows. You can chat and talk in the room, also from inside the player.

> [!NOTE]
> **It needs a server.** Rooms run on a small server one of you hosts: a home PC, a Raspberry Pi or a cheap VPS. [Selfhosting/WatchTogether](Selfhosting/WatchTogether/README.md) has a `setup.sh` that installs it. Rooms are end-to-end encrypted: the server can't read the chat, hear the voices or see which episode you watch, and it stores nothing.

1. Open **Watch Together** in the sidebar (on Android: **More** → **Watch Together**).
2. **Host:** enter your name and the server address `setup.sh` printed, then press **Create a room**. Copy the `strawverse://` invite link and send it to your friends.
3. **Friends:** open the link (or paste it into the panel) and press **Join**. Everyone needs the source extension the host watches with.
4. The host opens an episode. Everyone else's player opens it too and stays in sync.

| Topic              | Details                                                                                                                                                                       |
| :----------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 💬 **Player chat** | On desktop, Enter opens the chat and T is the talk key. On Android, the player has chat and mic buttons.                                                                      |
| 🎙️ **Voice**       | Your mic is off when you join. Use headphones, or the episode's sound gets into your mic. **Push to talk** makes you talk only while you hold the talk key or the mic button. |
| 👑 **Host**        | The host can remove people or end the room. If the host leaves, someone else becomes the host.                                                                                |
| 🔑 **Invite link** | Anyone with the invite link can join, so only share it with people you want in the room.                                                                                      |

<a id="command-line"></a>

## ⌨️ Command line

Search and download anime from a terminal, without the app window. It uses the app's settings, library, queue and download folder, so close the app first.

### Menus

Run `npm run cli` (from source) without a command to get menus you steer with the arrow keys:

- **Search:** find a title, then download the whole season, only the missing episodes, or the episodes you tick.
- **Download queue:** see what is waiting and download or resume it.
- **Settings:** the app's download settings (anime source, quality, folder, file naming, container).
- **Get more sources** (in Settings): install, update, remove or switch source extensions, like the app's Marketplace.
- **Download everything:** shows up when the app's Download All setting is on.

| Key             | Does                                     |
| :-------------- | :--------------------------------------- |
| `↑` `↓` `Enter` | Move, choose                             |
| `Space`         | Tick an episode                          |
| `Esc`           | Back; while downloading: cancel or pause |
| `q`             | Quit                                     |

Slow servers are normal: a segment that fails is tried again, and the progress line says how many are being retried.

### Commands

```sh
strawverse-cli search frieren                     # find a title
strawverse-cli info 52991                         # title, episodes, what is downloaded
strawverse-cli download 52991 --episodes 1-4      # --dub, --quality 720p, --dry-run
strawverse-cli download-all frieren --dry-run     # every matching title + size estimate
strawverse-cli queue run                          # finish what is in the queue
```

| Where                | How to run it                                                                                                                                                   |
| :------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🪟 **Windows**       | `strawverse-cli.cmd` in the install folder (`%LOCALAPPDATA%\Programs\strawverse`), from cmd or PowerShell. Commands only; the menus need `npm run cli` for now. |
| 🐧 **Linux / macOS** | Run the app with `--cli --`, e.g. `./StrawVerse.AppImage --cli -- search frieren`. With no command you get the menus.                                           |
| 🧑‍💻 **From source**   | `npm run cli -- search frieren`                                                                                                                                 |

Run `--help` for all options. When a source shows a Cloudflare "Verify you are human" check, a small StrawVerse window opens for the click, like in the app.

## 🗑️ Uninstall

<details>
<summary><b>🪟 Windows</b></summary>

Open **Settings → Apps**, or run `Uninstall StrawVerse.exe` in `%LOCALAPPDATA%\Programs\strawverse`.

</details>

<details>
<summary><b>🍎 macOS</b></summary>

1. Drag `StrawVerse.app` from `/Applications` to the Trash and empty it.
2. _(Optional)_ Delete the settings and cache too:
   ```bash
   rm -rf ~/Library/Application\ Support/strawverse
   ```

</details>

<details>
<summary><b>🐧 Linux</b></summary>

- **AppImage:** delete the `.AppImage` file.
- **deb:** `sudo apt remove strawverse`
- _(Optional)_ Delete the settings and the local database:
  ```bash
  rm -rf ~/.config/strawverse
  ```

</details>

<a id="build"></a>

## 🛠️ Build

<details>
<summary><b>🖥️ Desktop (Windows, macOS, Linux)</b></summary>

**You need:** [Node.js](https://nodejs.org/), [Git](https://git-scm.com/) and [Python](https://www.python.org/downloads/). On Windows also the C++ build tools for the native SQLite module: tick **"Automatically install the necessary tools"** while installing Node.js, or install [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the **Desktop development with C++** workload.

```bash
git clone https://github.com/TheYogMehta/StrawVerse.git
cd StrawVerse/electron
npm install
npm run start      # run the app from source
npm run package    # build the installers into electron/dist
```

`npm run package` makes `.exe` (Windows), `.AppImage` / `.deb` (Linux) and `.zip` / `.dmg` (macOS).

</details>

<details>
<summary><b>🤖 Android</b></summary>

**You need:** Node.js, the Android SDK (or Android Studio), and a phone with USB debugging on or a running emulator.

```bash
npm install                  # in the repository root
cd capacitor
npm install
npm run sync:android         # build the GUI, bundle the backend, sync Capacitor
npm run package:android      # signed release APK
npx cap run android          # or: npx cap open android (Android Studio)
```

The APK is written to `capacitor/android/app/build/outputs/apk/release/app-release.apk`.

</details>

More for developers: [architecture](docs/ARCHITECTURE.md), [backend](docs/BACKEND.md), [frontend](docs/FRONTEND.md), [desktop](docs/DESKTOP_ELECTRON.md), [Android](docs/ANDROID_CAPACITOR.md) and [development](docs/DEVELOPMENT.md).

---

<div align="center">

**Questions or problems?** Open an [issue](https://github.com/TheYogMehta/StrawVerse/issues) or ask on [Discord](https://discord.gg/PzfUBgQ2gt).

</div>
