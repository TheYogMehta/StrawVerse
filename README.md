<h6 align="right">Supports Android, Windows, Linux & macOS</h6>
<h1 align="center">
  <img src="assets/header_banner.webp" alt="StrawVerse Header - Fast Open Source Anime & Manga Downloader" width="100%">
</h1>

# StrawVerse

> **A fast, open-source anime and manga downloader for Windows, Linux, macOS, and Android with batch downloads, subtitles, multiple sources, quality selection, and MyAnimeList integration.**

<p align="center">
  <a href="https://github.com/TheYogMehta/StrawVerse/stargazers">
    <img src="https://img.shields.io/github/stars/TheYogMehta/StrawVerse?style=for-the-badge&logo=github&color=gold" alt="GitHub Stars">
  </a>
  <a href="https://github.com/TheYogMehta/StrawVerse/releases">
    <img src="https://img.shields.io/github/v/release/TheYogMehta/StrawVerse?style=for-the-badge&logo=github&color=blue" alt="Latest Release">
  </a>
  <a href="https://github.com/TheYogMehta/StrawVerse/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/TheYogMehta/StrawVerse?style=for-the-badge&color=green" alt="License">
  </a>
  <a href="https://discord.gg/PzfUBgQ2gt">
    <img src="https://img.shields.io/discord/1514335663875555470?color=7289da&label=Discord&logo=discord&style=for-the-badge" alt="Discord">
  </a>
</p>

StrawVerse is a fast, open-source **anime downloader** and **manga downloader** designed for Windows, Linux, macOS, and Android. Built for speed, versatility, and offline media management, StrawVerse enables you to search, stream, read, and perform **batch anime downloads** and manga chapter downloads across multiple high-speed sources.

Whether you want high-speed **anime download** queues in 1080p, full Sub and Dub subtitle extraction, or automatic MyAnimeList synchronization, StrawVerse brings your entire **anime & manga** library together under one powerful open-source platform.

<p align="center">
  <a href="https://github.com/TheYogMehta/StrawVerse/releases"><b>Download StrawVerse</b></a> • 
  <a href="https://strawverse.theyogmehta.online"><b>Official Website</b></a> • 
  <a href="https://discord.gg/PzfUBgQ2gt"><b>Join Community Discord</b></a>
</p>

---

## Quick Download

| Platform    | Download Link                                                                  | Format                                    | OS Compatibility                      |
| :---------- | :----------------------------------------------------------------------------- | :---------------------------------------- | :------------------------------------ |
| **macOS**   | [StrawVerse-mac-arm64.zip](https://github.com/TheYogMehta/StrawVerse/releases) | Application (`.zip` / `.dmg`)             | macOS 12+ (Apple Silicon M1/M2/M3/M4) |
| **Windows** | [StrawVerse.Setup.exe](https://github.com/TheYogMehta/StrawVerse/releases)     | Installer (`.exe`)                        | Windows 10, 11 (64-bit)               |
| **Linux**   | [StrawVerse.AppImage](https://github.com/TheYogMehta/StrawVerse/releases)      | Portable & Package (`.AppImage` / `.deb`) | Ubuntu, Debian, Arch, Fedora          |
| **Android** | [StrawVerse.apk](https://github.com/TheYogMehta/StrawVerse/releases)           | Mobile APK (`.apk`)                       | Android 7.0+                          |
| **iOS** (beta) | [StrawVerse.ipa](https://github.com/TheYogMehta/StrawVerse/releases) | Unsigned IPA (`.ipa`), sideloaded: see [the iOS install guide](docs/ios-install.md) | iOS 15+ (iPhone, iPad) |

> [!NOTE]
> **macOS (Apple Silicon) First Launch:** Because StrawVerse is an open-source, ad-hoc signed community release, macOS Gatekeeper may ask you to confirm opening the app on first launch. Right-click `StrawVerse.app` in `/Applications` and select **Open**, or run:
>
> ```bash
> xattr -cr /Applications/StrawVerse.app
> ```

---

## Features

- **Batch Anime Episode Downloads:** Download complete anime series, seasons, or selected episodes in bulk with parallel queue processing.
- **Manga Chapter Downloads:** Download manga volumes and chapters into CBZ format or structured image directories for offline reading.
- **Fast Parallel Engine:** Multi-threaded download acceleration optimized for minimum wait times and max bandwidth usage.
- **Multiple Video Qualities:** Seamless quality selection (360p, 480p, 720p, 1080p FHD) with automatic resolution fallback.
- **Sub & Dub Support:** Full access to Japanese audio streams with subtitles (Sub) and English Dubbed anime releases.
- **Flexible Subtitle Handling:** Extract soft subtitles as raw `.vtt` / `.ass` files or merge them directly into `.mp4` containers.
- **In-App Player & Reader:** Stream anime directly with a built-in HTML5 video player or read manga with customizable layouts.
- **MyAnimeList Integration:** Authenticate via MAL OAuth to automatically track watched episodes, read chapters, and sync lists.
- **Command Line:** Search, download and manage the queue from a terminal, with arrow-key menus or plain commands.
- **Cross-Platform Support:** Unified desktop and mobile client experience across Windows, Linux, macOS, and Android.
- **Free & Open Source:** 100% community-driven under GPL-3.0 without advertisements or locked features.

---

> [!IMPORTANT]
> **Legal Disclaimer:** StrawVerse is an open-source local media manager and indexing application designed for developers and researchers. The developers of this application do not host, store, stream, or distribute any copyrighted media (video, audio, or images). The application functions solely as a client-side parser and downloader wrapper utilizing publicly available web resource links. We do not condone, promote, or encourage copyright infringement. By using this software, you acknowledge and agree that all download and media-access activities are conducted at your own risk and responsibility, and that you are solely responsible for ensuring compliance with all local, national, and international copyright laws and terms of service.

## Table of Contents

- [Overview](#overview)
- [Key Features](#key-features)
- [System Requirements](#system-requirements)
- [Installation](#installation)
- [Usage](#usage)
  - [Command Line](#command-line)
- [Videos](#videos)
- [Configuration](#configuration)
- [Watch Together](#watch-together)
- [Uninstalling the Application](#uninstalling-the-application)
- [Build the Application](#build-the-application)
  - [Prerequisites](#prerequisites)
  - [Steps to Build](#steps-to-build)

---

## Overview

**StrawVerse** is a cross-platform application built with Electron, Capacitor, React, and Vite that allows you to stream, read, download, and track your anime and manga collections. It uses a local SQLite database to manage your library and watch history.

Beyond standard downloading, StrawVerse includes real-time playback synchronization with friends (Watch Together), automatic MyAnimeList synchronization, a built-in media player, and a manga reader.

---

## Key Features

- **Watch Together:** Watch an episode in sync with friends, with text and voice chat, also inside the player. End-to-end encrypted, on a server you host yourself ([how it works](#watch-together)).
- **In-App Player & Reader:** Stream anime directly or read manga chapters in the app. Remembers your playback position and layout preferences.
- **Bulk Downloading:** Download entire seasons of anime or manga volumes at once, with support for merging subtitles directly into video files.
- **Library Tracker:** Tracks your progress (time watched, chapters read) and automatically updates your MyAnimeList account.
- **Discord Status:** Shows your current show or manga on your Discord profile.
- **Keep Running in the Background (desktop):** Close or minimize the window and StrawVerse stays in the tray, so downloads and episode checks continue. Off by default (Settings > General > Keep Running in Background).
- **Your Own App Icon:** Use your own image for the window, taskbar, tray and shortcuts on desktop; on Android, pick a launcher icon color or add a home screen shortcut with your image.
- **Download All (opt-in):** A button that queues every title of a source. Turn it on under Settings > Anime > Downloads & Media Server.

---

## System Requirements

- **Operating System:** Android, Windows, Linux & macOS

## Installation

### For macOS (Apple Silicon M1/M2/M3/M4)

1. Go to [StrawVerse Releases](https://github.com/TheYogMehta/StrawVerse/releases).
2. Download `StrawVerse-<version>-mac-arm64.zip` (or `.dmg`).
3. Unzip the downloaded archive and drag `StrawVerse.app` into your `/Applications` folder.
4. **First Launch (Gatekeeper bypass):** Because StrawVerse is an open-source, ad-hoc signed community release, macOS may show a developer verification notice on first launch:
   - **Option 1 (Right-click):** Right-click (or Control-click) `StrawVerse.app` in `/Applications`, select **Open**, and then click **Open** on the confirmation prompt.
   - **Option 2 (Terminal):** Clear the quarantine attribute by running:
     ```bash
     xattr -cr /Applications/StrawVerse.app
     ```

### For Windows

1. Go to [StrawVerse Releases](https://github.com/TheYogMehta/StrawVerse/releases).
2. Download the setup file `StrawVerse.Setup.<version>.exe`.
3. Run the installer to install the application, and enjoy!

### For Linux

1. Go to [StrawVerse Releases](https://github.com/TheYogMehta/StrawVerse/releases).
2. Download the AppImage `StrawVerse-<version>.AppImage` or the deb / zip package.
3. For AppImage: Make it executable using `chmod +x StrawVerse-<version>.AppImage` and run it.

### For Android

1. Go to [StrawVerse Releases](https://github.com/TheYogMehta/StrawVerse/releases).
2. Download the APK file `StrawVerse-<version>.apk`.
3. Open and install the APK on your Android device!

### For iOS (beta)

1. Go to the [iOS releases](https://github.com/TheYogMehta/StrawVerse/releases) and download `StrawVerse-<version>.ipa`.
2. Install it with AltStore, SideStore or Sideloadly. The steps and the free Apple ID limits (3 apps, refresh every 7 days) are in the [iOS install guide](docs/ios-install.md).

## Usage

1. Run the application (`StrawVerse.exe` on Windows, `StrawVerse.app` on macOS, or `StrawVerse.AppImage` on Linux).
2. **Search and Discover:** Use the unified Discover page to search across anime or manga, switching search modes with the header toggle slider.
3. **Stream or Read:** Select a title to watch instantly in the custom HTML5 video player, or read chapters in the built-in manga reader.
4. **Synchronized Playback:** Open **Watch Together** in the sidebar (on Android: **More** > **Watch Together**) to host or join a room with friends. See [Watch Together](#watch-together).
5. **Bulk Download:** Select episodes/chapters from the detail view, choose your format (Sub/Dub/HSUB), and track queues in the Downloads tab.

### Command Line

Search and download anime from a terminal, without the app window. It uses the app's settings, library, queue and download folder, so close the app first.

#### Menus

Run `npm run cli` (from source) without a command and you get menus you steer with the arrow keys:

- **Search:** find a title, then download the whole season, only the missing episodes, or the episodes you tick.
- **Download queue:** see what is waiting and download or resume it.
- **Settings:** the app's download settings (anime source, quality, folder, file naming, container).
- **Get more sources** (in Settings): install, update, remove or switch source extensions, like the app's Marketplace.
- **Download everything:** shows up when the app's Download All setting is on.

| Key        | Does                                     |
| ---------- | ---------------------------------------- |
| ↑ ↓, Enter | Move, choose                             |
| Space      | Tick an episode                          |
| Esc        | Back; while downloading: cancel or pause |
| q          | Quit                                     |

Slow servers are normal: a segment that fails is tried again, and the progress line says how many are being retried.

#### Commands

```sh
strawverse-cli search frieren                     # Windows (installed): cmd or PowerShell
strawverse-cli info 52991                         # title, episodes, what is downloaded
strawverse-cli download 52991 --episodes 1-4      # --dub, --quality 720p, --dry-run
strawverse-cli download-all frieren --dry-run     # every matching title + size estimate
strawverse-cli queue run                          # finish what is in the queue
```

- **Windows:** `strawverse-cli.cmd` is in the install folder (`%LOCALAPPDATA%\Programs\strawverse`). It runs commands only; the menus need `npm run cli` for now.
- **Linux / macOS:** run the app binary with `--cli --`, e.g. `./StrawVerse.AppImage --cli -- search frieren`. With no command you get the menus.
- **From source:** `npm run cli -- search frieren`.

Run `--help` for all options. When a source shows a Cloudflare "Verify you are human" check, a small StrawVerse window opens for the click, like in the app.

## Videos

### How to download and use `StrawVerse.exe`?

[Download Guide Video]

[![Watch the YT demo](https://img.youtube.com/vi/ZmcE-LrofgQ/0.jpg)](https://www.youtube.com/watch?v=ZmcE-LrofgQ)

https://github.com/user-attachments/assets/9042f0f9-be25-4705-a6a5-dace3a3539e0

## Configuration

Navigate to the settings tab to configure your StrawVerse application:

1. **MyAnimeList Integration:** Authenticate your MAL account via OAuth to enable plan-to-watch/plan-to-read automatic list tracking.
2. **Player Settings:** Configure subtitle styling and downloading preferences. Hianime provider streams support subtitle track extraction—choose to save subtitle tracks as raw external files or merge them directly into the output MP4 container.
3. **Quality Preferences:** Customize preferred resolution fallbacks for scrapers.
4. **Server & Mapping URL:** Reset or configure the address of the central mapping server. Verify connection endpoints with the integrated health test control.
5. **Storage & Cache:** Set size limits for poster image disk caching (default 5GB). The app implements LRU cache eviction and automatically purges cached assets older than 6 days.

## Watch Together

Watch an episode together with friends: the host plays, pauses, seeks and changes the speed, and everyone's player follows. You can chat and talk in the room, also from inside the player.

**It needs a server.** Rooms run on a small server that one of you hosts: a home PC, a Raspberry Pi or a cheap VPS. [Selfhosting/WatchTogether](Selfhosting/WatchTogether/README.md) has a `setup.sh` that installs it. Rooms are end-to-end encrypted: the server can't read the chat, hear the voices or see which episode you watch, and it stores nothing.

1. Open **Watch Together** in the sidebar (on Android: **More** > **Watch Together**).
2. **Host:** enter your name and the server address that `setup.sh` printed, then press **Create a room**. Copy the `strawverse://` invite link and send it to your friends.
3. **Friends:** open the link (or paste it into the panel) and press **Join**. Everyone needs the source extension the host watches with.
4. The host opens an episode. Everyone else's player opens it too and stays in sync.

- **In the player:** on desktop, Enter opens the chat and T is the talk key. On Android, the player has chat and mic buttons.
- **Voice:** your mic is off when you join. Use headphones, because the episode's sound gets into your microphone. **Push to talk** makes you talk only while you hold the talk key or the mic button.
- **Host:** the host can remove people or end the room. If the host leaves, someone else becomes the host.
- **The link is the key:** anyone with the invite link can join, so only share it with people you want in the room.

## Uninstalling the Application

### For macOS

1. Drag `StrawVerse.app` from your `/Applications` folder to the **Trash** (and empty Trash).
2. _(Optional)_ To completely delete application settings and local cache:
   ```bash
   rm -rf ~/Library/Application\ Support/strawverse
   ```

### For Windows

To delete the application, navigate to the following directory:

```
C:\Users\USERNAME\AppData\Local\Programs\StrawVerse
```

Then, run `Uninstall StrawVerse.exe`.

### For Linux

- **AppImage:** Simply delete the downloaded `.AppImage` file.
- **DEB Package:** Run the following command in your terminal:
  ```bash
  sudo apt remove strawverse
  ```
- _(Optional)_ To delete application configuration and local database files:
  ```bash
  rm -rf ~/.config/strawverse
  ```

---

# Build the Application

Follow these steps to build application:

## Prerequisites

1. **Download and install Node.js**:
   - [Node.js Download](https://nodejs.org/)

2. **Download and install Git**:
   - [Git Download](https://git-scm.com/)

3. **Download and install Python**
   - [Python Download](https://www.python.org/downloads/)

4. **C++ Build Tools (Windows only, required for compiling native SQLite node modules via node-gyp)**
   - During the Node.js installation on Windows, make sure you check the box that says **"Automatically install the necessary tools"** (this installs Python and the necessary VS Build Tools via Chocolatey automatically).
   - Alternatively, you can manually download and install **[Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)** (be sure to select the **Desktop development with C++** workload during setup).

## Steps to Build

1. Clone the repository:

   ```bash
   git clone https://github.com/TheYogMehta/StrawVerse.git
   ```

2. Navigate to the project directory:

   ```bash
   cd StrawVerse/electron
   ```

3. Install dependencies:

   ```bash
   npm install
   ```

4. For Building the application:

   ```bash
   npm run package
   ```

5. Run the application for testing:
   ```bash
   npm run start
   ```

## Notes

- Build (package): Creates installer/executable files for Windows (`.exe`), Linux (`.AppImage`, `.deb`), and macOS (`.zip`, `.dmg`) in the `dist` directory.
- Start: Runs the app locally in the Electron environment without building an executable.
- Ensure that your system has the latest versions of Node.js and Git installed for compatibility.
- If you encounter any issues, feel free to open an issue or join our [Discord Server](https://discord.gg/PzfUBgQ2gt) for support and chat!

---

# Build and Run the Android Application

Follow these steps to build and run the application on Android:

## Prerequisites

1. **Android SDK / Android Studio** installed.
2. A connected **Android device** (with USB Debugging enabled) or an **emulator** running.
3. Node.js & npm installed.

## Steps to Build and Run

1. **Install Dependencies**:

   In the repository root:

   ```bash
   npm install
   ```

   Go into the `capacitor` folder and install its dependencies:

   ```bash
   cd capacitor
   npm install
   ```

2. **Sync Android Project**:

   Build GUI, bundle backend, fetch dependencies, and sync with Capacitor:

   ```bash
   npm run sync:android
   ```

3. **Build Android APK**:

   ```bash
   npm run package:android
   ```

   _(Outputs signed release APK to `capacitor/android/app/build/outputs/apk/release/app-release.apk`)_

4. **Run the Application**:
   - **Option A**: Directly from the terminal:
     ```bash
     npx cap run android
     ```
   - **Option B**: Using Android Studio:
     ```bash
     npx cap open android
     ```
