# Installing StrawVerse on iPhone and iPad

> [!WARNING]
> **Beta.** The iOS app is new and not tested on every device or iOS version. Please report problems on the [issue tracker](https://github.com/TheYogMehta/StrawVerse/issues).

StrawVerse for iOS is not on the App Store. It comes as an unsigned `.ipa` file that a sideloading tool signs with your own Apple ID. You need:

- an iPhone or iPad on **iOS 15 or later**;
- a free or paid **Apple ID** (a separate one for sideloading is fine);
- one of the tools below.

Download `StrawVerse-<version>.ipa` from the [iOS releases](https://github.com/TheYogMehta/StrawVerse/releases).

The app includes Mediabunny (MPL-2.0). Its source code is at https://github.com/Vanilagy/mediabunny; see [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md).

## Free Apple ID limits

- **3 apps at a time.** A free Apple ID can have at most 3 sideloaded apps active on a device. AltStore and SideStore count as one of them.
- **7-day refresh.** An app signed with a free Apple ID stops opening after 7 days. Refresh it before then (AltStore and SideStore can do this in the background; with Sideloadly, install it again). Your downloads and settings stay.
- A paid Apple Developer account removes the app limit and lasts a year.

## Developer Mode (iOS 16 and later)

The first time you install a sideloaded app, turn on **Settings > Privacy & Security > Developer Mode**, restart, and confirm. If iOS says "Untrusted Developer", go to **Settings > General > VPN & Device Management**, tap your Apple ID and **Trust** it.

## Option 1: AltStore Classic

1. Install AltServer on your computer and AltStore on your device by following [AltStore's guide](https://faq.altstore.io/).
2. In AltStore, open **Browse > Sources**, tap **+** and add this source:
   ```
   https://github.com/TheYogMehta/StrawVerse/releases/latest/download/altstore-source.json
   ```
3. Find StrawVerse in the source and tap **Free** / **Get**. AltStore shows the app's permissions; confirm to install.
4. Alternative: download the `.ipa` on the device, open **My Apps**, tap **+** and pick the file.
5. Keep AltServer running on your computer on the same Wi-Fi so AltStore can refresh the app every 7 days.

## Option 2: SideStore

SideStore signs and refreshes apps on the device itself, without a computer after the first setup. For a step-by-step walkthrough, with a Shortcuts automation that renews your apps every day, see the [SideStore guide](ios-sidestore-guide.md).

1. Set up SideStore with its [installation guide](https://docs.sidestore.io/) (this needs a computer once, for the pairing file).
2. In SideStore, open **Sources**, tap **+** and add the same source URL as above, then install StrawVerse from it. Or tap **+** in **My Apps** and pick the downloaded `.ipa`.
3. Open SideStore at least once every 7 days (with its VPN/tunnel app on, as its guide says) and tap **Refresh All**.

## Option 3: Sideloadly

[Sideloadly](https://sideloadly.io/) is a Windows and macOS app that installs the `.ipa` over USB.

1. Install Sideloadly (on Windows also iTunes and iCloud from Apple's website, not the Microsoft Store versions).
2. Connect your device with a cable and tap **Trust** on it.
3. Drag `StrawVerse-<version>.ipa` into Sideloadly, enter your Apple ID and click **Start**.
4. Trust the developer profile on the device (see Developer Mode above) and open StrawVerse.
5. Before the 7 days are up, install it again the same way. Installing over the old app keeps your data.

## Where the downloads are

Episodes and chapters are saved in the app's folder, which you can open in the **Files** app under **On My iPhone > StrawVerse** and copy to other places.
