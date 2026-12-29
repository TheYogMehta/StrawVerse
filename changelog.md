# Changelog

# [14.0.0] - 2026-12-28

### Features

- **Watch Together (Desktop & Android):**
  - Watch anime together with friends using self-hosted Watch Together rooms featuring synchronized playback, text chat, and voice chat / mic controls directly inside the Desktop and Android video players (including keeping rooms alive in the background on Android), plus a setup guide in the README.
- **Material 3 Liquid Glass UI & Cosmic Theme:**
  - Redesigned the app with Material 3 Liquid Glass styling and added a new **Cosmic** theme preset.
- **Local AI Subtitle Generation:**
  - Added built-in local subtitle generation (powered by Whisper) with a guided setup wizard, GPU/CPU support, live progress tracking, and automatic subtitle generation for downloaded episodes when source subtitles are unavailable.
- **Multi-Audio & Multi-Subtitle Downloads + In-Player Audio Selector:**
  - Added an **Audio Language** menu directly inside the video player so you can switch between embedded audio languages on the fly, remembering your preferred audio language (falling back to Japanese when unavailable) and showing all available subtitle languages in the **Subtitles** menu.
  - Added multi-select **Audio Tracks** and **Subtitles** pickers in the Download Options dialog—automatically checking the episode's available tracks, remembering your choices for future downloads, and defaulting to Japanese audio and English subtitles.
- **Catalog Filters & Related Anime:**
  - Added offline anime relations syncing along with new catalog filters and sorts: **New Series Only**, **Unwatched Sequels / Related**, multi-genre include & exclude, and **Oldest** / **Least Popular** sorting.
- **System Tray, Custom App Icon & CLI:**
  - Added background system tray support on Desktop when closed or minimized.
  - Added custom app icon support on Desktop and launcher icon presets on Android.
  - Added a command-line interface to search, download, and manage the download queue from a terminal.
- **Local Extensions in Extensions Tab:**
  - Locally installed extensions not listed in remote repositories now appear in the **Extensions** tab with **Use Provider** and **Remove** options.

### Fixes

- **Multi-Audio & Subtitle Download Fixes:** Fixed sub downloads picking dub audio on multi-audio streams, fixed subtitle downloads saving with wrong file extensions, cleaned up temporary audio files after merging, and ensured all downloaded subtitle languages show up in the player.
- **Download & Season Folder Fixes:** Fixed skipping already-downloaded anime episodes inside season folders, and fixed hidden-title filtering in the catalog.
- **Tracker Fixes:** Fixed MyAnimeList remove errors and prevented declined or untracked titles from being auto-added to your list.

### Special Thanks to Contributors

- Special thanks to **@AmarilloNL** for contributing **Watch Together** (server, Desktop & Android sync, voice/text chat), **System Tray** background mode, **Custom App Icon**, the **Cosmic** theme preset, the **CLI**, and download/multi-audio fixes!
- Special thanks to **@artiriart** for contributing the **M3 Liquid Glass UI** redesign and **Local AI Subtitle Generation**!

# [13.2.0] - 2026-12-20

### Features

- **Scan Missing Episodes:** Added missing-episode scanning in **Settings → Library Tags** (under **Anime Tags**) with live progress, cancel support, and a confirmation prompt before queueing missing episodes for shows with downloaded folders.
- **Optional "Download All" Catalog Button:** Added an opt-in **Download All** button (off by default in **Settings → Anime → Downloads & Media Server**) that scans all pages of the current Anime or Movies & Series catalog or search, shows a size/count warning, and queues all unqueued episodes.
- **Library Progress & Show Overview:** Cards now show downloaded episode counts (with a check icon when complete), and show pages display a `Watched / Downloaded / Missing` summary line.
- **Unified Watch/Reading Status & "Not in List" Filter:** Updated the Catalog status filter to work across MyAnimeList, AniList, MangaBaka, and local library tags, and added a **Not in List** option.

### UI & Layout

- **Tidier Desktop Layout:** Standardized desktop control heights and corner radii, compacted episode rows to single lines with aligned action buttons, widened the catalog filter bar, aligned page titles and Settings controls, and kept Schedule tabs on one line.
- **Settings Button Icon Spacing:** Added proper spacing so icons in Settings buttons like **Sync All Trackers** and **Sync** don't touch the label.

### Fixes

- **AniList Session Persistence:** Fixed an issue where AniList appeared logged out after restarting the app.
- **Tracker Cross-Sync Speed:** Stopped re-fetching the first page of your MyAnimeList list after every single item during **Sync All Trackers**.
- **Download-Only History Rows:** Stopped treating unwatched download-only entries as watched/started in the local library, Continue Watching, and episode progress bars.
- **Settings > Release Notes Crash:** Fixed a crash when opening **Settings → Release Notes**.
- **What's New Popup:** Fixed the What's New popup showing on every launch even when disabled.
- **History Healing After Provider Changes:** Fixed errors when repairing watch and read history after a provider changes IDs.
- **Doubled `.mp4.mp4` Extension:** Fixed anime files saving with a doubled `.mp4.mp4` extension under custom naming schemes.
- **Discord RPC Artwork:** Fixed Discord Rich Presence artwork loading.

### Special Thanks to Contributors

- Special thanks to **@AmarilloNL** for contributing the optional **Download All** catalog button, library & show-page progress indicators, the desktop layout polish, and fixes for Release Notes, What's New, history repair, and doubled `.mp4` extensions!
- Special thanks to **@thevenomviper1234** for their first contribution adding the library missing-episode scanner!

# [13.1.0] - 2026-12-18

### Features

- **Schedule & Auto-Check Downloads:**
  - Added a **Schedule** page in the sidebar featuring an **Auto-Check Queue** (next-check countdown, last-checked time, **Check Now**, and remove controls) and a **Weekly Airing Schedule** view matching Discover's Airing Calendar.
  - Added an **Auto-Check** button on ongoing Anime Info pages to automatically check your selected provider 1 hour after airing, retry every 1 hour until the episode appears, queue new episodes with download-queue rate limiting, schedule the next check for the following episode's air date (or 1 week if not posted yet), and automatically stop once the series is completed.
- **Hide Anime Filter:** Added per-title hide/unhide support and a **Hidden** filter in Filters so unwanted titles can be tucked away cleanly.
- **Direct Provider Search on Unmapped Entries:** Added a **Search Providers** mode alongside **Database Mapping** on unmapped Info pages so you can search all installed providers directly and link or open entries right away.
- **WebSocket Sync & Distributed Schedule Updates:** Added persistent auto-reconnecting WebSocket support across Desktop & Android for instant sync notifications, mapping/report RPCs, and distributed LiveChart schedule/info resolution.

### Fixes

- **Downloaded Filter & Pagination:** Fixed **Hide Downloaded**, **Downloaded Only**, and **Not Downloaded** filters to return full paginated results across the entire catalog rather than filtering only the current page, and persisted filter selections across app restarts.
- **Local Library Folder Scanner & Semi-Manual Mapping:** Added local library folder discovery across all configured Anime, Manga, and Movies library paths (matching normalized titles, stripping `(year)` suffixes, and reading saved metadata IDs) with a refresh progress indicator, an Unlink All confirmation action, and an Unmapped view for manual linking.
- **Open Folder & Info Navigation Fixes:** Fixed **Open Folder** for season subfolders, preserved Schedule tab/day/scroll state when navigating back from Info pages, and fixed legacy library references.

# [13.0.2] - 2026-12-18

### Fixes

- **Android Startup Crash:** Fixed a crash on Android startup when loading title matching.
- **Android Access Denied on Launch:** Fixed an issue where the Android app could show an "Access Denied" error on launch.

# [13.0.1] - 2026-12-16

### Features & Fixes

- **Separate Multiple Library Paths:** Added **Anime Library Paths**, **Manga Library Paths**, and **Movies & Series Library Paths** in Settings so you can read from one or more master library folders without mixing in new downloads from your Download Location. Defaults to reading from the Download Location when left empty.
- **Active Download Progress UI Fix:** Fixed an issue where active downloads ran in the background but remained stuck under **Upcoming Queue** / **"No Active Downloads"**.
- **Verification Window ("Embed Only") Fix:** Prevented the verification window from popping up and stalling on blocked player pages.

# [13.0.0] - 2026-12-15

### Multi-Tracker Sync & Linking (MyAnimeList, AniList, MangaBaka)

- **AniList & MangaBaka Support:** Connect your **AniList** and **MangaBaka** accounts alongside **MyAnimeList** to sync your watch/read progress, status, and library entries automatically.
- **Sync All Trackers (`MAL ↔ AniList ↔ MangaBaka`):** Added one-click cross-syncing so all your connected trackers stay in sync with each other.
- **In-Player Tracker Prompt:** When you start watching an anime that isn't in your connected tracker list yet, a prompt now appears directly inside the **Desktop MPV** and **Android** video players asking if you'd like to add it to **Watching** (with keyboard `Y`/`N` support on Desktop).
- **Faster Tracker Search & Linking:** Searching to link a MAL, AniList, or MangaBaka title is now instant without freezing the app, and MangaBaka search now falls back online if a title isn't found locally.
- **Android Login Fixes:** Fixed MyAnimeList OAuth login URL errors on Android after logging out or on expired sessions, and ensured AniList and MangaBaka logins redirect cleanly back into the app.

### Anime Relations, Watch Order & Manga ↔ Anime Mapping

- **Related Anime & Watch Order:** Info pages now show related anime (sequels, prequels, side stories) and recommended watch order with your watched progress highlighted.
- **Manga ↔ Anime Adaptation Linking:** Link any manga to its anime adaptation (and vice versa) directly from the Info page so you can jump between reading and watching seamlessly.

### Discover, Cloud Sync, Media Server & Fixes

- **Discover & Filter Improvements:** Improved filtering and cleaner Discover UI—providers without custom filters no longer show an empty Filters button.
- **Media Server Volumes (Jellyfin-style Libraries):** Add and manage multiple local storage folders/volumes for your Anime, Manga, and Movies & Series libraries in Settings.
- **Cloud Sync (Watch Time & Extensions):** Watch time and installed extensions now sync across all your devices alongside your library and history.
- **Persistent Library Covers:** Saved library cover images are now stored separately so they aren't lost when the temporary image cache clears.
- **Mapping & Auto-Healing Improvements:** Faster mapping updates and automatic healing when AnimePahe rotates title URLs in Discover or on playback.
- **App-Only Access Security:** Locked down the built-in server so it is only accessible from within the StrawVerse app itself (a dedicated standalone server release will arrive in a future update).
- **Discord Rich Presence, Streaming & Extension Fixes:** Fixed Discord Rich Presence issues, restored Comix chapter/page loading, improved AnimePahe stream reliability on slow CDNs, and removed the legacy web video player.

# [12.2.0] - 2026-12-08

### Performance & App Size Optimizations (Android & Desktop)

- **Smaller Android APK & Faster Startup:** Cut the Android APK size nearly in half (from **99 MB** to **54 MB**) for faster downloads and startup.
- **Smaller Desktop Installers:** Stripped unused cross-platform binaries from Desktop builds, reducing installer sizes by ~96–120 MB (`Setup.exe`: **261 MB → 141 MB**, `.deb`: **271 MB → 172 MB**, `.AppImage`: **302 MB → 206 MB**).
- **Lower Idle Memory Usage:** Verification windows now open only when needed and close automatically after 60 seconds of inactivity.
- **Smoother Catalog Scrolling:** Improved cover image loading for smoother scrolling in the catalog.

# [12.1.2] - 2026-12-08

### Fixes

- **Movies Cloud Sync:** Fixed an error when syncing Movies & Series library entries across devices.
- **Missing Extensions UI:** Fixed the missing-extensions prompt overlapping the header on Android/mobile, and allowed closing the prompt while downloads are running.

# [12.1.1] - 2026-12-07

### Fixes & Improvements

- **Sync QR Deep Linking:** Scanning the Sync QR code in Settings with a phone camera now opens StrawVerse and links your sync account automatically.
- **Cloud Sync Key Parsing:** Fixed `"Missing or invalid sync key."` errors when clicking **Sync Now**.
- **Linux Deep-Linking & Update Check:** Fixed deep-link registration on Linux and ensured update checks on Linux builds never hang on `"Checking for updates..."`.

# [12.1.0] - 2026-12-07

### Cross-Device Cloud Sync (Anime, Movies & Series, Manga)

- **Anonymous Cloud Sync:** Added cross-device sync for watch/read history, library items, custom tags, tag ordering/visibility, and custom extension repositories—with Sync Key login/recovery and real-time updates.
- **Sync Key QR Code & Settings UI:** Added the **Sync List & History** card in Settings with **Create Account**, **Login into Existing Account**, **Logout**, reveal/copy Sync Key, and a scannable **QR code** for linking Android and Desktop devices.
- **Missing Extensions Prompt & One-Click Batch Download:** When a synced device is missing extensions installed on another device, StrawVerse notifies you and lets you batch-download all missing extensions in one click.
- **Smart Merge & Local Exclusion:** Skips local-only download entries, preserves completed status across devices, and fills in missing titles and covers automatically.

### Media Players (MPV, WebPlayer, Android)

- **MPV Next-Episode Subtitle Fix:** Fixed subtitles not updating properly when advancing to the next episode or switching servers in the Desktop player.
- **MPV Sub/Dub Selection Fix:** Fixed watch history overriding explicit **Sub** clicks back to **Dub**.
- **Picture-in-Picture (PiP) & Media Controls:** Added Picture-in-Picture support, Android headset/media controls, PC `PgUp`/`PgDn` & media key bindings, subtitle delay/settings controls, and duplicate auto-play skip prevention.
- **Protected Stream Playback:** Improved verification and playback reliability for protected streams.

### Universal Smart TV & DLNA / UPnP Casting

- **Cast to Any Smart TV (Toggleable in Settings):** Added DLNA/UPnP Smart TV casting with automatic TV discovery, pre-cast quality/subtitle selection, and a **Cast to TV** toggle in General Settings (disabled by default).
- **Hardware-Accelerated Subtitle Burning:** Added on-the-fly subtitle burning with multi-GPU hardware acceleration when casting, plus direct pass-through when casting without subtitles.
- **Samsung Tizen & Stream Compatibility:** Fixed Samsung Tizen TV playback errors and improved subtitle format and stream compatibility when casting.

### Library, Downloads, History & UI

- **Single-Movie & Series Handling:** Added standalone movie detection (preventing unnecessary `Season 1` folders), improved episode detection, unnumbered movie scanning/deletion, and a separate **Movies & Series Watch Time** stats card.
- **Download Quality & Stream Fixes:** Improved lower-quality fallback selection and rejected broken error responses so failed streams don't corrupt downloads.
- **Provider Switching & External Folders:** Added full history/tag migration when switching providers, allowed viewing/playing external Manga and Movies/Series folders without mapping, and cleaned up community provider labels.
- **Discover, Mapping & Stability Fixes:** Fixed image/stream 403 errors, prevented startup freezes, aggregated bulk mark-read notifications, and fixed Marketplace icon sizing.

### Builds & Platform

- **Video Engine & FFmpeg Settings UI:** Added Video Engine & FFmpeg status and settings in Settings, numeric season folder support, Linux AppImage/deb packages with bundled FFmpeg, and Android build improvements.

### Special Thanks to Contributors

- Special thanks to **@Buff-alo** (Kwadwo Boakye) for single-movie detection & library handling, modular FFmpeg, multi-GPU casting, subtitle merging, provider switching, and Video Engine / FFmpeg settings UI!
- Special thanks to **@cyber-winner** (Suraj Sarkar) for architecting Universal Smart TV DLNA/UPnP casting, LAN media proxying, subtitle burning, relative `.m3u8` URI resolution, and startup DB stability fixes!
- Special thanks to **@charleswereangoye** (Charles Were) for fixing download quality selection & `#EXT-X-I-FRAME-STREAM-INF` parsing, MPV sub/dub selection, scoped community provider labels, and Marketplace icon layout!

# [12.0.2] - 2026-11-16

### Anime Format & Category Fixes

- **Anime Media Format Normalization:** Fixed an issue where TV anime titles from certain extensions were misclassified instead of being treated as Anime.
- **Database Stability:** Fixed errors when opening info, library lists, downloads, or tags for titles with non-standard media types.
- **Consistent Player & History Tracking:** Ensured watch progress across the Android player and Desktop MPV player always records properly to your watch history.

### Crash Diagnostics & Application Stability

- **Android Memory & Streaming Stability:** Prevented Android out-of-memory crashes when fetching large video or audio streams by enforcing buffer limits and streaming directly.
- **Movie Migration Startup Fix:** Fixed a startup error during automatic movie library migration.
- **Persistent Session Logs:** Resolved an issue where logs were wiped on app launch; the previous session's log is now preserved and viewable in the in-app Logs tab under **Previous Session**.
- **Crash Logging & Android Heap:** Added crash logging for unexpected errors and increased Android memory capacity for heavy video streaming and manga reading.

# [12.0.1] - 2026-11-16

### Media Player & Background Audio Fixes

- **Instant Audio Termination on Close:** Fixed a critical bug where audio or video continued playing in the background after closing the player, which previously forced users to close the entire app to stop playback.
- **Clean Player Exit (Desktop & Android):** Ensured closing or backing out of the player immediately stops playback and cleans up background stream tasks on both Android and Desktop.

### Movie & TV Series Isolation

- **Extension Routing Fix:** Fixed an issue where Movies and TV series were accidentally routed through Anime extensions, causing stream errors.
- **Automatic History & Library Migration:** Automatically moves any misplaced movie or series entries into the Movies & Series library and history on startup across Desktop and Android.
- **Preserved Content Types in Navigation:** Ensured Movies & Series stay properly identified when starting playback or opening items from Continue Watching.

### Special Thanks to Contributors

- Special thanks to **@cyber-winner** for architecting and developing the Movies & Series section, scraper isolation & routing, multi-repository marketplace support, and media player background audio fixes!

# [12.0.0] - 2026-11-15

### Brand New "Movies & Series" Section

- **Dedicated Movies & TV Shows Section:** StrawVerse now includes a dedicated "Movies & Series" category alongside Anime and Manga! Browse, stream, and download movies and television shows.
- **Full Multi-Season Support:** Watch and track multi-season TV shows effortlessly. Enjoy season selectors, season badges, and season-aware episode progress tracking that remembers where you left off.
- **Custom Download Location:** Set an independent download directory for Movies & Series (`Downloads/MoviesSeries` on desktop or mobile) without cluttering your Anime or Manga folders.
- **Separate Library Statistics:** Your Home page now displays separate watch time, episode counts, and total series counters for Movies & Series.
- **Custom Tags for Series:** Organize your collection with custom tags created specifically for movies and TV shows.

### Video Quality Selection & Smarter Downloads

- **Choose Video Quality per Download:** When downloading an episode, a clean prompt lets you choose your preferred video resolution (1080p, 720p, 480p, 360p) along with audio language (Sub/Dub).
- **Resolution-Aware Server Matching:** The downloader automatically searches for and selects the server that actually provides your chosen quality instead of defaulting to lower-resolution streams.
- **Minimum Download Speed Floor:** Set a minimum download speed in Settings. If a download server throttles or slows down, StrawVerse automatically boosts parallel connections and switches to a faster mirror without failing your download.
- **Detailed Queue Notifications:** Adding multiple episodes now clearly tells you if any were skipped and why (e.g. _"Ep 2 was not added as it's already in queue. 4 other episodes added to queue!"_), avoiding false error alerts.

### Multi-Repository Extensions & Marketplace

- **Multiple Extension Repositories:** You can now add multiple custom extension repositories from different GitHub developers or sources to expand your provider catalog.
- **Repository Manager & Filtering:** Easily view all added repositories, see extension counts, filter extensions by repository, or remove custom repositories directly from the new "Repos" menu.
- **Clean Extension Catalog:** Resolved ghost cards and duplicates so your marketplace stays clean, organized, and reliable.

### Refined UI & Mobile Experience

- **Custom Settings-Style Dropdowns:** Replaced standard browser dropdown boxes across Home, Discover, Airing Calendar, Filters, and Extensions with sleek, dark custom dropdown menus matching the app's modern aesthetic.
- **Clean Header Layout:** Moved the media type selector to the top right of the header bar for quicker switching and a more balanced view on both desktop and mobile.
- **Fitted Mobile Library Stats:** Redesigned mobile library stat cards so all three stats (Watch Time, Episodes, and Total Series) fit comfortably side-by-side without horizontal scrolling or text cutoff.
- **Smooth Mobile Settings Navigation:** Swiping or tapping tabs in Settings now automatically scrolls the active tab into view smoothly.
- **Mobile Filter Drawer:** Fixed the Filters toggle button on phones in Discover and Filters views so you can easily filter genres and release seasons on mobile devices.

### Playback & Performance Improvements

- **Cleaner Linux Player Experience:** Suppressed background updater checks and log spam for MPV AppImage packages on Linux.
- **Separate Audio Track Downloads:** Fixed downloads for streams that host audio on a separate track.
- **Unreleased Episode Safety:** Prevented scraper retries and rate limiting when attempting to download projected episodes that have not yet aired or have no stream sources.

### Special Thanks to Contributors

- Special thanks to **@cyber-winner** for architecting the Movies & Series section, multi-repository marketplace support, and download queue stability fixes!
- Special thanks to **@Buff-alo** for implementing download video quality selection, smart server matching, and the minimum download speed mirror failover system!

# [11.2.1] - 2026-11-09

### Android & Database Stability Fixes

- **Mapping & Manga Database Stability:** Fixed crashes during cloud mapping updates and library queries caused by missing database columns.
- **Android Cloudflare Bypass Fix:** Fixed an issue where Discover failed to load on Android with repeated verification loops.

# [11.2.0] - 2026-11-09

### Manga Reader Improvements

- **Accurate Online vs. Downloaded Chapter Routing:** Fixed an issue where reading an online chapter (e.g. Chapter 3) when earlier chapters were downloaded locally incorrectly labeled the chapter as local and served Chapter 1's pages. Online streams now strictly fetch and display the requested online chapter.
- **Android & Mobile Reader Optimization:** Immersive fullscreen reading experience on mobile by hiding the bottom app navigation bar while reading, eliminating layout overlap with the floating page pill. Compacted top bar controls so chapter and page selectors fit cleanly without overflowing on narrow screens.
- **Simplified Chapter Selector:** Removed redundant `(Downloaded)` labels from the chapter selector dropdown since local/online status is already clearly badged on the right.
- **Background Image Preloading:** Single-page and double-page modes now preload upcoming (5 pages ahead) and previous (2 pages) images in the background so you can flip through pages smoothly without loading spinners.
- **Pinch to Zoom on Mobile:** You can now smoothly pinch with two fingers to zoom in and out of manga pages on your phone or tablet. Your preferred zoom size is saved automatically.
- **Keyboard Zoom Shortcuts:** Easily adjust page width on desktop with `Ctrl +` and `Ctrl -`.
- **Cleaner Reading View:** Removed extra title text from the top bar to give you more room to read, and added convenient previous/next buttons plus a page jump menu to hop straight to any page.
- **Help & Shortcuts Guide:** Tap the new info icon in the top right (or press `?` on your keyboard) to open a handy guide showing all gestures and keyboard shortcuts.

### Settings & Download Locations

- **Separate Anime & Manga Settings Tabs:** Split the combined settings view into two dedicated navigation tabs for Anime Settings and Manga Settings for cleaner organization.
- **Independent Download Folders:** Set custom download directories independently for anime and manga. By default, media saves to `<Downloads>/Anime` and `<Downloads>/Manga` (or `/StrawVerse/Anime` and `/StrawVerse/Manga` on Android).
- **Direct Custom Folder Saving & File Manager Opener:** Choosing a custom download folder (e.g. `Downloads/MyFolder`) downloads media directly inside that folder without generating redundant subdirectories. Fixed the folder opener in the library/details view to properly resolve custom download locations.
- **Downloads Tab Custom Location Scanning:** Enhanced the Library "Downloads" tag filter to scan across custom download directories, ensuring downloaded anime and manga reliably display under the Downloads tab.
- **Android Custom Locations:** Android users can now customize download directories for both anime and manga directly from the mobile app.
- **Download File Naming Schemes & Automatic Migration:** Choose your preferred file naming pattern for anime and manga (.cbz formatting). Changing the manga naming scheme in Settings now automatically renames existing downloaded chapters to match the selected scheme, and ensures all subsequent downloads strictly follow the new format.

### Extensions & Marketplace

- **Quick "In Use" Provider Switcher:** Activate and switch your default anime and manga providers directly from the Extensions / Marketplace view without having to open Settings.
- **Faster, Lighter Extension Updates:** The app now only downloads what has actually changed for each of your installed extensions rather than re-downloading entire databases, saving data and keeping syncing fast.
- **Smoother Extension Installs:** Handled extension installation errors gracefully with automatic rollback to keep your extensions folder clean and reliable.

### Details & Info Page

- **Single-Line Desktop Toolbar:** Aligned the in-page search box, sort selector, language controls, and bulk selection controls onto a single row on desktop viewports.
- **Select & Copy Title & Description:** Easily select and copy text from anime and manga titles and descriptions via keyboard (`Ctrl + C`) or mobile text selection.

### Catalog, Discover & Filters

- **Airing Calendar:** Discover and keep track of currently airing anime with the new weekly release schedule calendar.
- **Genre Filters & Scroll Position Retention:** Filter titles effortlessly by genre, and seamlessly return to your exact browsing position when navigating back to the catalog.
- **More Poster Columns & Layout Options:** Expanded grid layout options to support up to 12 columns on wide screens, along with adjustable poster height settings so your library looks great on any display.
- **Dedicated Watch & Reading Filters:** Distinct "Watching" status for anime and "Reading" status for manga with accurate MyAnimeList account syncing and a helpful sign-in prompt when disconnected.

### Smarter History & Progress Tracking

- **Smarter "Continue" Button:** The app now intelligently figures out your next chapter or episode, seamlessly recognizing whether you are picking up where you left off or re-reading an earlier chapter.
- **Mark Multiple Episodes / Chapters at Once:** Easily select several episodes or chapters to mark them all as watched, read, unwatched, or unread in a single click.
- **Edit Watch Dates & Progress:** Click the new clock icon on any episode or chapter to tweak your progress or change the date and time you completed it, with handy "Now" and "Yesterday" quick buttons.
- **Restore Hidden Continue Shelf Titles:** Accidentally hid a show from your Continue Watching or Continue Reading shelf? You can now view and restore hidden titles anytime directly in Settings.

### Jellyfin & Plex Media Server Integration

- **Jellyfin & Plex Compatibility Mode:** Added a toggle in Anime Settings (Desktop). When enabled, anime downloads automatically follow standard Jellyfin and Plex naming conventions.
- **Automatic Metadata & Artwork:** When enabled, StrawVerse automatically generates show summaries, episode details, and poster artwork in your download folders so titles display properly in Jellyfin and Plex without needing online scrapers.
- **External Subtitle Detection:** Subtitle files are automatically matched so Jellyfin, Plex, and local players detect and load them seamlessly.
- **Automatic Background Sync:** Turning the setting on automatically updates your existing downloads in the background, and newly completed downloads are prepared automatically. Existing files remain untouched if turned off.

### Recommended Media Server Plugins / Extensions

- **For Jellyfin Users:**
  - Install the **Jellyfin Anime Plugin** (or community MyAnimeList / AniList metadata plugins via Jellyfin Dashboard -> Plugins -> Catalog) to utilize MyAnimeList IDs embedded in StrawVerse's `tvshow.nfo`.
  - In your Jellyfin Library settings, ensure the **Nfo** metadata reader is enabled so Jellyfin prioritizes your local artwork and synopsis.
- **For Plex Users:**
  - In your Plex Library settings (`Manage Library -> Edit -> Advanced`), set **Local Assets** to _Prefer local metadata_ so Plex uses the local `poster.jpg` and metadata files directly.

### macOS Apple Silicon Support

- **Native macOS (arm64) Desktop Support:** StrawVerse now runs natively on macOS Apple Silicon (M1/M2/M3/M4) Macs with dedicated DMG installer and portable ZIP packages.
- **macOS Window Lifecycle & Deep-Linking:** Full macOS integration with dock click handling (reopening minimized windows), clean window close behavior, and custom protocol (`strawverse://`) deep-linking.

### Speed, Stability & Engine

- **Database & Dynamic Provider Query Hardening:** Dynamic provider mapping queries now validate schemas and handle missing tables safely without sync errors.
- **Cleaned Internal Server Configuration:** Streamlined internal server settings and standardized internal bridge ports for a lighter, faster app.

### Security & Safety

- **Media Streaming Protection:** Fixed a security vulnerability in how video streams and subtitle files are accessed to keep local files strictly protected (GHSA-g8jx-jpcr-7jp6).
- **Safer Android File Extraction:** Updated internal app packages on Android to eliminate potential security risks during archive and file extraction.

### New Contributors & Special Thanks

- Special thanks to **@AmarilloNL** for their contributions to Jellyfin & Plex media server integration, NFO metadata generation, and sidecar subtitle support!
- Special thanks to **@cyber-winner** for their contributions to extension installation error handling and scraper loading rollback!
- Special thanks to **@satoridev01** for responsibly disclosing the media/subtitles security vulnerability!
- Special thanks to **@Buff-alo** for their contributions to native macOS Apple Silicon (arm64) support, MPV and FFmpeg binary packaging, and macOS window lifecycle integration!

# [11.1.1] - 2026-10-26

### Android Updates & Notifications

- **Tap to Install from Notification Bar:** When an app update finishes downloading, you can now tap the notification directly in your Android notification shade to open the installer immediately

### Mobile & Marketplace

- **Fixed Broken Mobile Marketplace Layout:** extension cards were cut off on the left with blank space on the right on mobile screens. The header buttons and tabs now wrap neatly to fit your phone.

### Database & Mapping Stability

- **Fixed Mapping Sync Errors:** Fixed an issue where mapping database updates would fail on mobile due to missing unmapped tables and schema differences, ensuring updates apply smoothly.

# [11.1.0] - 2026-10-25

### Discover, Filters & Browsing

- **New Dedicated Filters Page:** Added a full-featured Filters page allowing you to easily browse and discover anime and manga by Genre (Action, Romance, Isekai, etc.), Release Season, Year, Format (TV, Movie, OVA, Manga, Manhwa), Airing Status, and your MyAnimeList watch status.
- **Filter by Extension / Mapped Status:** You can now filter specifically for titles linked to MyAnimeList or browse unmapped titles unique to your installed community extensions.
- **Better Discover Covers:** Fixed an issue where new episode releases on the Discover tab would display wide video screenshots instead of vertical poster covers ( pahe ).

### Library & Organization

- **Added "Completed" Status:** You can now mark your anime and manga as "Completed" directly from the library tags dropdown, matching the rest of your watching and reading lists.
- **Cleaner Library Menu:** Streamlined the library tags list so internal download labels no longer clutter your status selection.

### Extensions & Sources

- **Fixed Extension Icons:** Fixed community extension icons (.ico) not displaying in Settings and player source dropdowns so they show up everywhere consistently just like in the Marketplace.
- **Smarter Source Linking:** AnimePahe links now lock onto the anime's title so your library and watch history stay connected even when provider links or IDs change behind the scenes.
- **Synced Custom Mappings:** When linking an anime or manga manually, detailed titles, episode counts, and poster art now link seamlessly across providers and your library.
- **Scoped Extension Mapping & Instant Cleanup:** Installing an extension now only fetches mapping and unmapped metadata for that specific provider instead of transferring unnecessary database records. Deleting an extension immediately purges its mapping tables, unmapped items, and settings from your device.
- **Compacted Delta Sync & Auto-Reconciliation:** Delta mapping updates are squashed to transmit only the latest net state for installed extensions. Local manual links and unmapped entries are automatically reconciled and pruned when server mappings arrive, eliminating duplicate metadata.
- **Dynamic Catalog Filters & Clean Metadata:** The Catalog source dropdown now strictly shows installed extensions that have unmapped results.

# [11.0.4] - 2026-10-25

### Android Extensions & Marketplace

- **Fixed Extension Downloads on Android:** Fixed a bug where installing or updating anime and manga extensions on Android would show a false "App Update Required" error or refuse to download.
- **Custom Repositories on Android:** You can now add and remove community extension repositories directly in the mobile app.
- **Smoother & Faster Mobile Downloads:** Extension files, icons, and marketplace updates on Android now download through your phone's native network connection, making them much faster and more reliable.

### Video Player & Streaming Improvements

- **Fixed Anime Playback Issues:** Resolved stream failures on sources like Anikoto where episodes would get stuck on a loading screen or fail to play.
- **Instant Video Loading:** Fixed internal player communication so that video streams, quality options, and subtitles load immediately without errors.

# [11.0.3] - 2026-10-24

### Video Player & Streaming Fixes

- **Anikoto & Stream Buffering Fix:** Fixed an issue where streams (such as from Anikoto) failed to buffer or load in the Desktop player, adding smoother seeking and automatic recovery from temporary server blocks.
- **Security & Stability Updates:** Updated internal dependencies to their latest stable versions.

# [11.0.2] - 2026-10-16

### Video Player & Streaming

- **Faster Video Playback:** Direct video streams (`.mp4`, `.mkv`) and local files now open and seek instantly in MPV without buffering delays.
- **Fixed Crash on Titles with Commas:** Fixed an issue where anime titles or folder paths containing commas caused the video player to fail on launch.
- **Instant Local File Playback:** Fixed an issue where locally downloaded files would show a loading spinner on startup instead of playing immediately.
- **Subtitle Fixes:** Subtitle tracks now load reliably and display correctly for preferred languages.
- **Protected Stream Support:** Improved playback reliability for protected media hosts, preventing 403 playback errors.

### Downloads & Library

- **Fast Multi-Part Downloads:** Direct video files (`.mp4`, `.mkv`) now download in parallel chunks with automatic resume support and accurate speed and progress tracking.
- **Protected Server Downloads:** Fixed download failures and 403 errors on protected video servers.
- **Open in File Manager:** Clicking the folder button on downloaded episodes and chapters now opens your system file manager (Explorer, Thunar/Dolphin, or Android Files) instead of opening a media player like VLC.

### User Interface

- **Clean Source Switcher:** The source provider selector now only displays providers that have verified mappings for the current title, hiding unmapped extensions.

### Android Mobile

- **Engine Boot Fix:** Resolved an engine crash on Android during app startup.

### Background Checks

- **Fewer Verification Windows:** Background site integrity checks now run only for your active providers, preventing inactive scrapers from opening Cloudflare verification windows while watching videos.

# [11.0.1] - 2026-10-15

### Downloader & Network Improvements

- **More Reliable Downloads:** Fixed network request errors and 403 blocks across video hosts, improved direct `.mp4`/`.mkv`/`.webm` video downloads, and added automatic Cloudflare retry handling when a server fails.
- **Scoped Extension Icons:** Extension icons are now stored per-creator to prevent icon collisions across repositories, and obsolete icons are cleaned up automatically.
- **Network Stability:** Improved connection reliability when syncing the mapping database from cloud servers.

# [11.0.0] - 2026-10-14

### Decentralized Extensions & Multi-Repo Marketplace

- **Decentralized Extension Repositories:** Anyone can create and host their own StrawVerse extensions repository on GitHub. Add third-party repositories via GitHub URL or direct manifest link using **+ Add Repo** in Extensions.
- **Creator Scoping & Repository Manager:** Extensions from different creators stay separated without conflicts, display `@creator` badges, and can be inspected or removed from the **Repos** manager.

### Extension Security & Compatibility

- **Extension Safety Checks:** Extensions are automatically checked for safety before installation and at runtime to block unauthorized system access.
- **Compatibility & Cleanup:** Extensions now check minimum app version compatibility, and obsolete legacy extension files are cleaned up automatically.

# [10.1.2] - 2026-10-07

### Downloads

- **Custom Download Location:** Pick your own download folder from Settings, with one-click reset to the default.
- **Manga Discover Filters:** Genre, status, and sort filters for manga, matching the anime experience.
- **Tougher Downloads:** Segment downloads recover through clearance refresh, carry CDN session cookies, and mirror the working streaming path, fixing vault 403 failures.
- **Quieter Logs:** Download speed tuning now logs one summary per domain every 30 seconds instead of every batch.

### Logging

- **External Log Files:** Per-session log files in a folder outside the app, with a setting for how many to keep (1–10, default 5, total under 500 MB). Available on Desktop and Android.

### Extensions & Maintenance

- **Scraper Remove Fix:** Removing a scraper from the marketplace works again.
- **Mapping Sync Hardening:** Collision-safe history healing and an hourly directory sync that can no longer wedge the app.

# [10.0.0] - 2026-10-06

### Desktop & Android Unified

- **Shared App Experience:** Android and Desktop now share the exact same modern interface and features. No more missing features, outdated layouts, or mismatched settings on mobile.
- **Polished UI:** Cleaner menus, dropdowns, and smoother navigation across all screen sizes.

### Fixed Broken AnimePahe Episodes & History

- **Auto-Fix Broken Anime & 404s:** Fixed an issue where AnimePahe shows would suddenly stop working or throw 404 errors when the site changed its internal links.
- **Automatic History & Library Repair:** Your watch history, saved library bookmarks, custom tags, and downloads now automatically repair themselves in the background, so you never lose your progress or have to re-add your anime.

### Smarter Downloads

- **Automatic Server Switching:** Downloads no longer get stuck on dead or slow download links—the app now automatically detects stalled downloads and switches to faster working servers.
- **Android Download Fixes:** Fixed download freezes, database lockups, and crashes on Android during heavy downloads.

### Discover Filters

- **Filter Anime on Anikoto:** Find what to watch faster with new filters in Discover. Filter by Genre, Airing Status (Airing, Completed), Media Type (TV, Movie, OVA, Special), and Sort order (Trending, Rating, Latest, Popular).

### Video Player & Streaming

- **Smoother Playback:** Better video streaming performance with improved subtitle and audio track switching on both Desktop and Android.
- **Cloudflare Verification Fix:** Resolved issues where Cloudflare checks would fail or get stuck when loading video streams.

### New Contributors

- Special thanks to **@RavenGod1** for their contributions to download engine optimizations, discover catalog filters!

# [9.5.3] - 2026-08-14

### Downloads Tracker

- **Live Speed & Time Remaining:** Active download cards now show real-time download speeds (e.g. `2.4 MB/s`) and estimated time remaining (ETA).
- **Clearer Status Messages:** Downloads now display `"Resolving stream links..."` while preparing episodes instead of showing confusing `0 of 0` segment counters.
- **Faster Download Recovery:** Downloads automatically retry faster if your connection hiccups, reducing stuck downloads.

### Video Player & Streaming Fixes

- **Auto-Save Watch Progress:** Your watch progress is now automatically saved every 10 seconds, as well as whenever you seek or pause, so you won't lose your place if the app or video player closes.
- **Fixed Video Loading & Freezing:** Resolved video loading errors on streams (such as Anikoto and Anineko) where videos would freeze or fail to load.
- **Accurate Subtitle Track Selection:** Fixed an issue where French or other subtitle tracks were accidentally selected instead of English, and cleaned up duplicate subtitle track options.
- **English DUB Server Fix:** Fixed English Dub servers on Anikoto and Anineko so Dub episodes load and play correctly.
- **Automatic Extension Updates:** Extension updates now automatically apply as soon as you launch the app.

# [9.5.2] - 2026-08-09

### Stream Proxy & MPV Playback

- **HLS Segment PNG Header Stripping:** Fixed MPV stream playback failure on HLS streams (e.g. Anineko, Anikoto). The local stream proxy now buffers segment responses and strips obfuscated PNG headers before sending video segments to MPV, resolving `Video: png` format misdetection and demuxer error crashes.

# [9.5.1] - 2026-08-09

### UI

- **Transparent Icon Styling:** Made the + icon and library icon transparent for a cleaner, more polished look.

### Platform Stability

- **Windows FFmpeg Fix:** Fixed FFmpeg binary not found on Windows. The build now downloads a dedicated Windows `ffmpeg.exe` during packaging, resolving cross-platform build issues when compiling from Linux.

# [9.5.0] - 2026-08-08

### Dynamic Theme Engine & Preset Colors

- **Custom Color Themes & Presets:** Added a full dynamic theme engine with selectable color presets: Midnight Obsidian (Default), Cyberpunk Neon, Emerald Forest, Sunset Romance, Crimson Royale, and Rose Gold.
- **Custom Accent & Background Tuning:** Customize individual UI color tokens including Primary Accent, Secondary Accent, Sidebar Active item, Text color, and Background color with live preview cards.

### Info View & Catalog Management

- **Expandable Cover Image Modal:** View high-resolution cover art with interactive Pan & Zoom controls (Zoom In, Zoom Out, Drag/Pan, and Reset).
- **Manual Mapping & Linking Tool:** Search and link titles directly to MyAnimeList / central mapping entries from the InfoView details panel. Automatically resolves provider IDs and updates local watch/read history and intro skip references.
- **Smart Library Deletion & Disk Cleanup:** Removing a title from your library now prompts with an optional confirmation to delete all downloaded files, episode folders on disk, and database entries in one clean action.
- **Live Download Status Sync:** InfoView episode and chapter lists now reflect active and queued download statuses in real-time with quick actions to view or open completed files.

### Downloader & Download Tracker

- **Multi-Domain Parallel Queue & Serial FFmpeg Merge Lock:** Queue items on unique server domains now download segments in parallel (up to 5 parallel downloads), while items on identical domains queue up sequentially to avoid rate limits. Heavy post-processing (file concatenation, subtitle remuxing, and FFmpeg execution) is protected by a global mutex lock and runs strictly 1 by 1.
- **Dynamic Speed-Aware Concurrency & Root-Domain Normalization:** Segment concurrency now automatically auto-tunes per domain based on real-time WiFi download throughput (MB/s) rather than scaling up blindly. Automatically holds concurrency at optimal levels when user connection bandwidth is saturated, steps down on socket congestion, and normalizes CDN subdomains (e.g. `s1.megap.mikora.top` -> `mikora.top`) so subdomains share rate limits across identical server IPs.
- **Live Segment Retry Countdown:** Displays a live countdown indicator (e.g. "Retrying in X s") when segment downloads fail or encounter rate limits.
- **Active Task Telemetry & Concurrency Info:** Active download cards now show live worker concurrency, last tested concurrency limits, and dynamic scaling metrics.

# [9.1.5] - 2026-08-03

### Downloader & Queue Management

- **Reliable Segment Retries:** Eliminated segment skipping and empty dummy files; failed segments now retry on a 10s → 30s → 60s schedule.
- **Error Popup & Queue Cleanup:** If all retries fail, the download stops cleanly, shows an error popup, and removes the failed item from the queue to prevent corrupted video files.

# [9.1.4] - 2026-08-03

- Fixed video engine (FFmpeg) detection across Desktop and Android.

# [9.1.3] - 2026-08-03

### Downloads & Stability

- **Smarter Rate-Limit Handling:** Added automatic per-site download speed limits and lowered starting connections for AnimePahe/Kwik to prevent 429 rate-limit errors.
- **Startup Fix:** Fixed a startup race condition that could show a `"Missing Provider!"` error.

# [9.1.2] - 2026-08-03

### Video Player & Playback

- **Saved Playback Speed:** Your preferred playback speed (1.25x, 1.5x, 2x, etc.) is now saved and automatically reapplied across episodes and new series in the Desktop player.
- **Subtitle & Buffering Fixes:** Subtitle tracks now load reliably and smooth seeking/buffering is improved across streams.

# [9.1.1] - 2026-08-03

### Anime Streaming & Video Playback

- **Fixed Wrong Video Playing Bug:** Fixed a bug where clicking any anime episode kept playing the video from the last anime you watched.

### Downloads & Library Management

- **Adaptive Download Speed & AnimePahe Fix:** Added automatic per-site download speed scaling so AnimePahe/Kwik downloads recover smoothly from rate limits.

### Settings & UI Fixes

- **Watch Together Settings Cleanup:** Removed unused Watch Together server settings from the Settings panel.
- **Image Cache Stats Fix:** Fixed an error when displaying image cache size and file count in Settings.

# [9.1.0] - 2026-08-03

### Mobile (Android)

- **Native Video Player & Touch Gestures**: Added Picture-in-Picture (PiP) mode, double-tap to seek 10s backward/forward, vertical swipe gesture for brightness/volume control, and smooth timeline drag seeking.
- **Offline Batch Downloads & Notifications**: Download full series or selected episodes directly to your device, with real-time download progress and error notifications.
- **Gallery Auto-Hide**: Keeps app media assets and downloaded covers hidden from your device photo gallery.
- **Signed Android APK Releases**: Added automated release signing and packaging for production Android APKs (`StrawVerse-<version>.apk`).

### Desktop (Electron)

- **Player Loading Overlay**: Added a smooth loading card and progress indicator when launching the MPV video player engine.
- **Playback & Track Sync**: Improved audio/subtitle track selection and settings synchronization in MPV player sessions.

### Core Streaming & Scrapers

- **Faster Cloudflare Bypass**: Optimized Cloudflare challenge resolution for faster stream loading across all providers.
- **Subtitle Language Preference**: Automatic filtering of subtitle tracks based on your preferred subtitle languages.

### Downloads & Library Management

- **Download Error Toast Notifications**: Displays real-time error toasts whenever a download fails or encounters an issue.
- **Directory Conflict Fixes & Smart Cleanup**: Added media ID identification to prevent folder name collisions and improved empty folder removal.

### User Interface & Metadata

- **MyAnimeList Cover Fallbacks**: Reliable loading for catalog and history thumbnails using MyAnimeList and local cover art fallbacks.
- **Improved Chapter Action Controls**: Redesigned manga chapter buttons with smooth hover states and visual feedback.

# [9.0.1] - 2026-08-02

### Video Player & Playback

- **Stream Security & Referrer Sync**: Fixed video loading and buffering errors on protected sources with automatic header and cookie management.
- **Subtitle & Audio Track Controls**: Improved subtitle track selection and audio track switching during playback.

### Settings Fixes

- **Enhanced Show Information**: Added expandable show description toggle, updated language format tags (Sub, Dub, Softsub, Softdub), and improved episode download tracking accuracy.

# [9.0.0] - 2026-08-02

### Native MPV Video Player

- **MPV Player Integration**: Integrated native MPV player engine for Windows and Linux desktop environments, delivering smooth hardware-accelerated video playback.

### Scrapers & Cloudflare Bypass Engine

- **Turnstile & CF Bypass Engine**: Overhauled scraper infrastructure with automated session-based Cloudflare Turnstile challenge resolution and header persistence.
- **Provider Reliability Fixes**: Resolved video streaming, image loading, and cookie persistence issues for Pahe, Anikoto, AniNeko, and AllManga providers.
- **Stream Proxy Segment Fix**: Fixed stream segment proxy delivery errors for smoother buffering.
- **Automatic Extension Selection**: Automatically selects the first installed provider extension when no default is set.

### Library & Catalog Management

- **MAL Cover Image Prioritization**: Media fetching and metadata routes now prioritize high-resolution MyAnimeList cover art with automatic fallback to scraper sources.
- **Quick Tag Management**: Introduced `TagPickerModal` allowing users to quickly apply and customize tags for catalog items.
- **Bulk Episode Selection Filters**: Added "Unwatched", "Watched", "Read", and "Unread" selection filters in InfoView to streamline bulk operations.
- **Quick Catalog & Home Actions**: Added direct quick-delete buttons on library catalog cards and a remove button to clean up items directly from the Home view.
- **Open Download File Location**: Added IPC handler and UI action to open downloaded media files and folders directly in the system file manager.
- **Folder Name Sanitization**: Enhanced folder name sanitization for downloaded series to avoid invalid path errors on disk.
- **Storage Optimization**: Removed redundant image disk caching during metadata downloads to conserve local disk space.

### Architecture & Refactoring

- **Workspace Decoupling**: Renamed core source directory to `/electron` to clearly isolate desktop code from mobile Capacitor builds.

# [8.0.3] - 2026-07-10

### App Updates & Installer

- **App Updater**: app updater flow under the Settings > About tab.
- **Real-Time Download Progress**: Displays real-time download speed and progress percentages directly inside a clean SweetAlert2 dialog during updates.

# [8.0.2] - 2026-07-10

### Website & Branding

- **New Landing Page**: Launched a dedicated landing page at [strawverse.theyogmehta.online](https://strawverse.theyogmehta.online/).
- **Mapping URL Migration**: Updated the mapping server URL from `mapping.theyogmehta.online` to [strawverse.theyogmehta.online](https://strawverse.theyogmehta.online/).

### Bug Fixes

- **Dropdown Z-Index Fix**: Fixed dropdown menus in Settings and Watch Together getting covered by other UI elements. Dropdowns now properly elevate above surrounding cards and panels when opened.
- **Manga Chapter Splash Color Fix**: Fixed the chapter title text on the manga reader splash screen rendering with a bright white background block instead of the intended gradient text effect. The CSS `-webkit-background-clip` and `-webkit-text-fill-color` properties were incorrectly written in kebab-case, preventing the gradient from clipping to the text.
- **Back Button Navigation Fix**: Fixed the back button not navigating correctly when returning from detail or reader views.

# [8.0.1] - 2026-07-09

updated watch together episode api with new one

# [8.0.0] - 2026-07-09

### Downloader & Performance

- **Instant Pause & Cancel**: Fixed downloads not stopping immediately when you click cancel or pause. It now cleans up unfinished temp files from your disk and stops right away.
- **Fixed Lag and Freeze**: Fixed the app freezing and lagging when a download starts or is running in the background.
- **Fast Download Starts**: Made downloads start instantly by avoiding loading details from the web if they are already saved in your library.
- **Fixed Cancelled Items Reappearing**: Fixed a bug where cancelled downloads would sometimes reappear in the list as "retrying".

### Airing Calendar

- **Weekly Airing Calendar**: Introduced a brand new airing calendar feed showing scheduled anime releases.

### Video Player & Navigation

- **Timeline Skip Markers**: Added skip indicators on the timeline progress bar to visualize the exact duration of intros and outros and skip button.
- **Auto-Skip**: Added a global "Auto-Skip Intro & Outro" Yes/No toggle in Settings > Anime Settings.
- **Offline Skip Times Cache**: Automatically saves intro/outro timestamps directly to the database.
- **Picture-in-Picture (PiP) Mode**: Added a PiP toggle button.

### Manga Reader & Settings

- **Multiple Layout Modes Supported**: Fully supports Long Strip, Single Page, and Double Page layouts, all selectable globally inside Settings.
- **Fluid Page Width Control**: Replaced standard Minimize and Maximize size toggle buttons with a fluid range slider (400px to 1600px) inside the reader header and Settings panel to customize display width dynamically for all layout modes.
- **Improved Side-Click Navigation**: In Single and Double page layouts, click directly on the left half of the screen to go back, and the right half to go forward. In Long Strip layout, click the top half to scroll up, and the bottom half to scroll down.

### Watch Together

- **Session Metadata Sync Fix**: Corrected active media tracking inside the Watch Together panel. Restricted metadata overrides to only allow title, ID, and episode matches that align with the currently playing media or active session to prevent mismatching data.

# [7.5.0] - 2026-07-08

### Watch Together

- **UI Overhaul (by artiriart)**: Redesigned the collapsed sidebar into a vertical rail with active highlights.
- Added padding spacing around the main layout area.
- Redesigned the Create and Join watch room landing cards with symmetric layouts.
- Aligned heights and text sizes for the episode filter controls row.
- Replaced the browser range-error alert dialog with a dark-themed SweetAlert2 box.
- Removed the user count indicator from the header top bar.
- Stopped search selections from automatically playing if a video is active or in queue.

### Player & Sidebar

- The sidebar will now hide automatically when a video is playing so you can watch in full screen, and you can bring it back just by moving your mouse to the left side.
- Thickened the video progress bar and made it glow purple when you hover over it.
- Replaced the bulky exit player button with a clean and light back button.

### Details Page & Styling

- Show your last watched time (like `4:10 / 24:02`) or last page read on individual episode and chapter rows.
- The details page will now remember if you sorted episodes ascending or descending.
- Redesigned the episode range select box to match the other inputs next to it.
- Aligned catalog cards so their titles line up perfectly.
- Made text on cover badges easier to read on bright backgrounds by adding a dark shadow behind them.

### History & Stats

- Added a switch next to your history list to filter by all, only anime, or only manga.

### Library

- Starting a video or reading a chapter now automatically adds the series to your library under "Watching" or "Reading".
- Custom MyAnimeList manga mapping link and unlink updates are now automatically sent to the mapping server.

# [7.4.4] - 2026-07-07

### Stream Downloader & Subtitles

- **AniNeko Subtitle Fixed:** Fixed a crash when downloading AniNeko subtitles.

### Library Catalog & Folder Operations

- **Delete All Downloads Fix:** Fixed **Delete All Downloads** and episode deletion for folders with `_sub`, `_dub`, or `_hsub` suffixes.

# [7.4.3] - 2026-07-07

### Features & Synchronization

- **Delta Updates**: Implemented incremental sync for mapping updates. The app now pings the server with its current version tag and downloads only database changes (inserts, updates, deletes) in a small JSON payload rather than redownloading the entire database.
- **Server Update Source**: Moved the update checks and downloads from GitHub Releases to the self-hosted mapper server endpoints.

### Safety & Compliance

- **Legal Disclaimers**: Added a prominent legal disclaimer block at the top of the repository `README.md` and extensions `README.md`.
- **About & Disclaimer Panel**: Integrated a dedicated "About & Legal Disclaimer" tab inside the Settings panel to declare the software as an indexing tool.
- **Monetization Removal**: Removed the donation links.

# [7.4.2] - 2026-07-07

### Bug Fixes

- **Anikoto Subtitles**: Fixed subtitle download and extraction failing for Anikoto sources.
- **AnimePahe Cookie Headers**: Fixed cookie headers not being sent correctly in AnimePahe scraper requests.
- **Duplicate Download Folder Names**: Fixed download titles appending a redundant SubDub suffix when the title already ends with it.
- **Download Performance Lag:** Fixed severe UI lag during active downloads by throttling progress updates.
- **Merged Subtitles Local Playback:** Fixed subtitles not playing for local files when subtitle merging is enabled.

### Improvements

- **Anineko Mapping**: Added Anineko as a new provider mapping source.
  **Auto Library Tagging**: Starting a download now automatically adds the title to your library as "Downloads" if it wasn't already added.
- **Smart Tag Cleanup**: If all downloaded files are deleted and nothing is queued, the library tag automatically reverts back to "None".

# [7.4.1] - 2026-07-06

### Centralized Mapping Synchronization

- **Forward Custom MAL Mappings**: Custom MyAnimeList mapping link and unlink updates are now automatically forwarded to a central mapping server (`https://mapper.theyogmehta.online/mapping`) to keep community mappings up to date.
- **Payload Simplification**: Streamlined the central mapping API payload to send the media ID directly.

### Scraper & Network Patches

- **Case-Insensitive Request Headers**: Scraper utilities and Axios request interceptors now handle headers case-insensitively to prevent duplicates (`Referer`, `Origin`, `User-Agent`, `Cookie`), fixing request errors with AnimePahe.

# [7.4.0] - 2026-07-06

### Redesigned Settings & Layout

- Redesigned Settings panel into a responsive full-width row layout.
- Moved Watch Together settings card to the General tab, simplifying the Server URL input to show only the plain domain.
- Added Reset and HTTP `/health` connection verification controls to the Server URL config.
- Developer Mode changes to show/hide the Logs tab.
- Centered version headings in Release Notes with fade-gradient lines.

### Consolidated Navigation

- Merged Local Anime/Manga tabs into a unified **Home** view.
- Merged Discover Anime/Manga tabs into a unified **Discover** view.
- Centered the main header search bar and added a sliding content-type selector toggle to the far right.

### Subtitle & Download Improvements

- Supported raw VTT downloading and preserved overlapping sign/dialogue subtitle cues.
- Prompted Sub/Dub/HSUB version selection dialogs on bulk and single downloads.
- Patched AnimePahe scraper requests with Referer headers to prevent Cloudflare 403 blocks.
- Fixed Info view Select All / Deselect All logic to target only available released items.

### Bug Fixes & Deduplication

- Deduplicated Watch History entries using base media IDs.
- Fixed cover art scaling stretch on details view.
- Fixed sidebar logo clipping on collapsed state.

# [7.3.1] - 2026-07-04

fixes: download queue freeze, animepahe scraper, library tagging, and player volume resetting

# [7.3.0] - 2026-07-04

### Watch Together

- **Real-Time Synced Watching:** Host or join rooms to watch anime synchronously with friends.
- **Zero-Desync Episode Loading:** Automatic background buffering ensures all clients unpause simultaneously when switching episodes.
- **Binary WebSockets Protocol:** Ultra-fast, minimal bandwidth synchronization.
- **Live Ephemeral Chat & Shared Queue:** Chat in real-time and queue up episodes together.
- **Floating Session Bar:** Quick-access room status bar while watching.
- **Verified MyAnimeList Token Auth:** Secured room connections with direct server-side MyAnimeList token verification to prevent username spoofing.
- **Host Controls:** Added quick-play buttons next to queue items and a native "Skip Episode" control in the player header for room hosts.
- **Watch Together Settings Box:** Extracted and separated Watch Together options into a dedicated card tab under settings with proper input text styling.
- **UI & Player Cleanups:** Removed duplicate episode title labels in the queue list and cards, and hid the navigation toolbar when in watch-together mode.

### Download Manager Improvements

- **Pause & Resume Queue:** Pause all active downloads and resume them whenever you're ready.
- **Queue Status Indicator:** Added visual pause banners and updated task indicators.

### Manga Reader Sizing Controls

- **Compact & Full Width Modes:** Minimize or Maximize reader width to suit your screen size.
- **Preference Persistence:** Automatically saves your favorite reader size setting.

### Backend & Scraping Refinements

- Improved anime stream resolution fallback and proxy header handling.
- Enhanced metadata fetching and download queue reliability.

# [7.2.2] - 2026-06-29

### Bulk Selection & Keybinds

- **Selection Controls**: Select items with a single click, or select a range with **Ctrl + Click** (Shift+Click is disabled).
- **Sticky Actions Bar**: The selection controls now stick to the top of your screen as you scroll down the episode list.
- **Clear Selections**: Quickly clear all active checkmarks using the new red "Clear Selected" button.
- **Range Input Validation**: Displays a red border glow when you type invalid characters in the range selector.

### Custom Dropdowns & Sorting

- **Custom Sort Dropdowns**: Replaced the native sort button with a premium custom dropdown selector that matches the Source Provider dropdown.
- **Downloaded Sort Filter**: Added a new **Sort: DOWNLOADED** option that filters the view to show only downloaded episodes/chapters.

### Bug Fixes

- **Local Deletion Resolution**: Fixed an issue where deleting local files failed with a "folder not found on disk" error after switching active provider tabs.
- **Subtitle Auto-Cleanup**: Automatically deletes downloaded subtitle files after they have been successfully merged into the video file.

# [7.2.1] - 2026-06-29

### Performance & Idle CPU Optimizations

- **Lower Idle CPU & Memory Usage:** Reduced background CPU and memory usage when minimized or idle, letting your computer sleep when no downloads are active.

### Audio & Player Engine Fixes

- **Audio & Pahe/Kwik Streaming Fixes:** Fixed AAC audio playback issues and improved streaming reliability for Pahe/Kwik sources.

### Storage & Cleanup

- **Smaller App Database & Auto-Cleanup:** Moved cached cover images to disk to shrink database size, and automatically cleans up orphaned watch/read history when titles are deleted.
- **Local Playback Path Fix:** Fixed an error when playing locally downloaded anime.

# [7.2.0] - 2026-06-28

### Image Caching & Optimization

- Implement disk-based image caching for external posters and metadata images.
- Add startup cleanup to automatically purge orphaned files and cache records older than 6 days.
- Add configurable image cache size limits (default 5 GB) with LRU (least-recently-used) eviction.
- Move cached cover images to disk to shrink database size.

### Library Stats & History

- Add a Library Stats Dashboard to the local Catalog showing total time spent, completed episodes, and chapters read.
- Add settings to clear all watch/read history and manage image cache storage.
- Automatically clean up history entries when their corresponding local metadata is deleted.

### Subtitle Merging

- Integrate subtitles directly into output MP4 files using FFmpeg copy/codec mappings during segment merge.
- Support language and title metadata mapping for multiple subtitle tracks in MP4.

# [7.1.2] - 2026-06-16

- fix playback/downloading issues regarding animepahe

# [7.1.1] - 2026-06-15

- fix playback/downloading issues regarding anikoto
- moved changelog.md location

# [7.1.0] - 2026-06-11

### Scraper & Video Player Optimizations

- Generalize player CDN rules (.buzz/.click/.club) to fix sparkora.buzz block.
- Add double-click to fullscreen and idle mouse cursor hiding to video player.
- Add standard keyboard shortcuts:
  - F: Toggle fullscreen
  - Space / K: Toggle Play/Pause
  - M: Toggle Mute/Unmute
  - ArrowLeft / J: Seek backward 10s
  - ArrowRight / L: Seek forward 10s
  - ArrowUp / ArrowDown: Increase/decrease volume by 10%

### Catalog & Metadata

- Add upcoming episode release countdowns to Catalog cards and InfoView details.
- Implement auto-sorting of local anime:
  - Unwatched aired episodes first.
  - Active watching shows next.
  - Not started shows (0 episodes watched) next.
  - Caught-up shows waiting for next release next.
  - Fully completed shows at the bottom.
- Map animepahe/anikoto to MAL IDs with options to manually correct mappings.

### Database & Network

- Split user and mapping databases, add mapping updater, and LiveChart schedules weekly.
- Implement HLS segment retry backoff and empty fallback on failure.
- Add Discord links, external link handling, and Release Notes settings tab.
- Add custom "What's New" startup release notes modal with version tracking.

### Discord RPC

- Add Litterbox integration for temporary Discord status thumbnails.
- Uploads Discord RPC thumbnails to Litterbox temporarily (expires in 1 hour).
- Caches the uploaded URLs locally for 1 hour to prevent redundant uploads.

# [7.0.0] - 2026-06-05

### Modern UI Overhaul

- **Brand New App Interface:** Completely rebuilt the app interface for faster navigation across Catalog, Downloads, Info, Manga Reader, Marketplace, Settings, and Video Player.

### Faster Storage & Local Tracking

- **Faster Library & History:** Upgraded local storage for faster loading and added real-time watch/read progress tracking (episode/chapter number, watch time, completion status, and last activity).
- **Improved MyAnimeList (MAL) Support:** Added full Anime and Manga tracking, list fetching, and automatic local syncing.
- **Improved Bypass & Desktop Packaging:** Improved Cloudflare bypass reliability and added custom `strawverse://` deep-linking support.

# [6.0.1] - 2026-05-31

- Removed `better-sqlite3` and `electron-rebuild` dependencies

# [6.0.0] - 2026-05-31

- Added ability to delete individual downloaded episodes directly from the UI
- Added option to remove local downloads and database entries entirely
- Added new Anime provider **Anikoto** with Cloudflare bypass
- Fixed **AnimePahe** downloader and streaming issues
- Added new Manga provider **AllManga** to the marketplace
- Fixed headers issue and bumped version for **WeebCentral** Manga provider
- Added pagination, improved error handling, and new UI elements for Anime & Manga sections
- Improved backend robustness to handle missing download directories and fallback provider configs
- Updated site addresses and fixed routing issues
- Added support and documentation for Linux (AppImage & Snap packaging) alongside Windows

# [5.0.3] - 2025-06-24

- Added Changelogs
- Removed unused legacy dependencies

# [5.0.2] - 2025-06-24

- Added info logs for scrapers
- Added support for `.mpd` (KAA) file format

# [5.0.1] - 2025-06-14

- fixed downloads skipping due to duplicate -dub or -sub in episode links [(#69)](https://github.com/TheYogMehta/StrawVerse/issues/69)

# [5.0.0] - 2025-06-13

- Rebranded to StrawVerse

# [4.0.1] - 2025-06-11

- Fixed MarketPlace Download Logic
- Fixed version mismatch logic in Marketplace
- Fixed error when loading providers
- Fixed missing sort option on search results

# [4.0.0] - 2025-06-07

- Added MarketPlace ( Settings > Anime > Provider )

# [3.2.0] - 2025-06-07

- Fixed custom location resetting issue it no longer changes unexpectedly
- Removed Merge Subtitles and Subtitle Format settings
- Subtitles are now saved by default in the subs folder
- Subtitles auto-detect in VLC
- Subtitle files are saved in SRT format by default
- Fixed Animepahe extractor and resolved related CORS issues
- Updated HiAnimez.to to Hianime.bz
- Fixed loading of local subtitles in the app
- Disabled Animekai

# [3.1.2] - 2025-05-16

- Resolved issue with duplicate subtitle buttons after switching episodes.
- MyAnimeList (MAL) auto-tracking now triggers correctly once an episode is 90% watched.
- Improved intro skip detection for HiAnime episodes.
- Fixed download page not rendering properly.
- Fixed local anime not showing up
- New Features : Keyboard Hotkeys added to the player for a smoother experience:
  `Space`: Play / Pause
  `→`: Skip forward 5 seconds
  `←`: Rewind 5 seconds
  `↑`: Increase volume
  `↓`: Decrease volume
  `F`: Toggle fullscreen
  `M`: Mute / Unmute
  `S`: Skip intro (if available)

# [3.1.1] - 2025-05-15

- Added Back Button ( [#51](https://github.com/TheYogMehta/StrawVerse/issues/51) )
- Added Discord Rich Presence (RPC)

# [3.0.6] - 2025-05-14

- Fixed Local Source Not Opening

# [3.0.5] - 2025-05-13

- Fixed HiAnime episode list issue
- Changed HiAnime base URL to hianimez.to
- Fixed some local anime so they show up in local sources
- Added Filters ( [#53](https://github.com/TheYogMehta/StrawVerse/issues/53) )

# [3.0.4] - 2025-04-10

- Fixed Animekai Extractor
- Enhanced downloader Utils by making it fast
- Added Timestamp in myanimelist page if it has next episode date

# [3.0.3] - 2025-04-10

- Animekai extractor fixes
- fixed downloads overall
- fixed watching now text
- Fixed Mal episodes being ??
- Fixed extractor
- Fixed Local Anime not playing / downloading
- Fixed download starts with Reversed order ( [#40](https://github.com/TheYogMehta/StrawVerse/issues/40) )

# [3.0.2] - Skipped By Mistake

# [3.0.1] - 2025-03-20

- fixed settings page not opening

# [3.0.0] - 2025-03-20

- Ui Changes
- Added Mal Support ( Can add anime to list & update anime entry with controls in info page )
- HiAnime fixed
- Animepahe fixed
- download concurrency set to 1
- overall app will feel fast :3
- Note :
  - manga download wont be loaded from downloads will be fixed in later versions sorry 🙏🙇‍♂️

# [2.8.9] - 2025-03-07

- Minor UI Change

# [2.8.8] - 2025-03-07

- Added Image Proxy For AnimeKai
- Added Failed To Load Error Image
- Removed Unwanted Images
- Downloads Starts From 5 Concurrency Instead of 10
- Downloader Remove Files If Download Failed
- Creates Mp4 After Downloading All Segments
- Logs Concurrency & Download Speed ( in logs page )
- fixed pagination & search results issue

# [2.8.7] - 2025-03-04

- Starts downloading from 5 files, with a maximum of 100 files per episode.
- If a download fails, it waits for 5 seconds before retrying and notifies the user.
- Reduced PC load on the downloads page by preventing frequent data fetching with ipcRenderer.
- Re-added MAL login.
  - Currently, nothing else works with MyAnimeList. A future update will include automatic anime tracking and a dedicated MAL page where users can view their anime updates and continue watching directly.
