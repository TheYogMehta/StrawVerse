# Installing StrawVerse on iPhone with SideStore

StrawVerse for iOS is not on the App Store. You install the `.ipa` file yourself with **SideStore**, a free app that signs apps with an Apple Account and renews them on the iPhone.

An app signed with a free Apple Account stops opening after **7 days** unless it is renewed. This guide sets SideStore up once, then lets your iPhone renew everything automatically.

**You need:**
- An iPhone on iOS 15 or later.
- A Windows PC, Mac or Linux computer, and a USB cable. You only need these for the first setup.
- Wi-Fi. Mobile data does not work for SideStore.
- A free **burner Apple Account**: a new account just for sideloading. Don't use your main Apple Account.
  - Make one at [account.apple.com](https://account.apple.com).
  - Turn on two-factor authentication.
  - Remember the exact email and password. Sign-in is case-sensitive.

---

## Part 1: One-time setup (with a computer)

### On the computer

1. **Windows only:** install **iTunes** from Apple's website (recommended), or from the Microsoft Store. If neither works, install the **Apple Devices** app. Mac and Linux users can skip this step.
2. Download and install **iloader** from [iloader.app](https://iloader.app).
3. Plug the iPhone into the computer. On the iPhone, tap **Trust** and enter your passcode.
4. Open iloader and sign in with your **burner Apple Account**.
5. Select your iPhone, then click **Install SideStore (Stable)**. Wait until it says it is done.
6. In iloader, click **Manage Pairing File**, then click **Place** next to **SideStore**. You should see "Pairing file placed successfully!" in green.

### On the iPhone

7. **Trust the app:** go to **Settings > General > VPN & Device Management**. Tap your burner Apple Account under **Developer App**, then tap **Trust**.
8. **Turn on Developer Mode:**
   - Go to **Settings > Privacy & Security** and scroll to the bottom.
   - Open **Developer Mode** and turn it on.
   - The iPhone restarts. Afterwards, tap **Turn On** and enter your passcode.
9. **Install the local VPN:**
   - Get **StosVPN** from the App Store. LocalDevVPN or WireGuard work too; see the SideStore docs.
   - Open it and allow it to add a VPN configuration.
   - Turn it on.
   - This VPN never leaves your iPhone. SideStore needs it on whenever it installs or renews apps.
10. Open **SideStore** and allow **local network** access.
11. Sign in to SideStore with the **same burner Apple Account**.
12. Go to **My Apps** and tap the **7 DAYS** button next to SideStore. This refreshes SideStore itself. If SideStore asks about a certificate, tap **Yes** or **Refresh Now**.

   Do this before installing anything else.

You can unplug the iPhone now. You won't need the computer again unless you update or reset your iPhone (see Part 4).

---

## Part 2: Install an app (.ipa) on the iPhone

1. Download the `.ipa` file on your iPhone, for example `StrawVerse-x.y.z.ipa` from the [iOS releases](https://github.com/TheYogMehta/StrawVerse/releases). Safari saves it in the **Files** app, under **Downloads**.
2. Connect to **Wi-Fi** and turn on **StosVPN**.
3. Open **SideStore** and go to **My Apps**.
4. Tap the **+** at the top, then pick the `.ipa` file in Files.
5. Wait for the install to finish. The app appears on your Home Screen.

**Updating StrawVerse later:** install the new `.ipa` the same way. It replaces the old version and keeps your data.

---

## Part 3: Renew apps before the 7 days run out

### Option A: Manually

1. Connect to **Wi-Fi** and turn on **StosVPN**.
2. Open **SideStore** and go to **My Apps**.
3. Tap **Refresh All**, or tap the **days left** button next to one app.
4. When it's done, you can turn StosVPN off again.

Do this at least once every 7 days. Every 2–3 days is safer.

### Option B: Automatically, with a Shortcuts automation

This makes the iPhone renew everything by itself on a schedule.

1. Open the **Shortcuts** app and go to the **Automation** tab.
2. Tap **+** (or **New Automation**) and choose **Time of Day**.
3. Pick a time when the iPhone is usually on Wi-Fi, such as 3:00 AM.
   - Set it to **Daily**.
   - Choose **Run Immediately**, and turn off **Notify When Run**.
   - Tap **Next**.
4. Tap **New Blank Automation**, then add these actions in this order:
   1. **Set VPN**: set it to **Connect** and choose **StosVPN**. This is Apple's own Shortcuts action, so it works with any VPN app.
   2. **Wait**: **5 seconds**.
   3. **Refresh All Apps**: this is SideStore's action. Search "SideStore" in the action list.
   4. **Wait**: **5 seconds**.
   5. **Set VPN**: set it to **Disconnect** and choose **StosVPN**.
5. Tap **Done**.

Test it once: tap the automation and run it. Then open SideStore and check that the days counter went back up to 7.

---

## Part 4: Important things to know

- **3 apps max:** a free Apple Account can have only **3 sideloaded apps at once, and SideStore counts as one of them**. That leaves room for 2 apps, such as StrawVerse plus one more. You can also register only **10 new apps per week**.
- **Wi-Fi is required:** installing and renewing only work on Wi-Fi with the VPN on. If your iPhone isn't on Wi-Fi when the automation runs, the refresh fails. Renew by hand the next time you're on Wi-Fi.
- **Keep SideStore itself refreshed:** SideStore also expires after 7 days. If it expires, it can't renew anything, including itself, and you have to repeat Part 1 with the computer. **Refresh All** and the automation renew SideStore too.
- **When an app expires,** it won't open, but its data stays on the iPhone. Renew it and it opens again.
- **After an iOS update or a reset,** SideStore may show a pairing file error. Connect the iPhone to the computer, open iloader, and do these in order:
  1. Click **Delete Stored Pairing**.
  2. Select the iPhone and tap **Trust** on it.
  3. Click **Manage Pairing File**, then **Place** next to SideStore.
- **If sign-in fails in SideStore,** go to SideStore **Settings** and change the **Anisette** server.
- **For help,** see the official SideStore docs: [docs.sidestore.io](https://docs.sidestore.io).
