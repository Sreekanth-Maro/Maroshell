# Installing MaroShell on a Mac

MaroShell runs on **macOS 13 (Ventura) or newer**, on both Apple Silicon (M1, M2, M3, M4 and later) and Intel Macs.

> **Why you will see security warnings.** Apple only removes the "unidentified developer" warnings for apps that are signed with an Apple Developer ID and *notarized* by Apple, which costs the developer US$99 a year. MaroShell is not (yet). The app is the same free program that runs on Windows and Linux (its source code is public); nothing is wrong with the file. Your Mac is simply asking you to confirm, once, that you trust it. The steps below take about three minutes.

**In short:** download the zip for your Mac → unzip → run the setup script in Terminal → allow it under *Privacy & Security* if macOS asks → type your Mac password when the Keychain asks, and choose *Always Allow*.

---

## Before you start

| You need | Notes |
|---|---|
| macOS 13 or newer | Apple menu → *About This Mac* shows your version. |
| About 450 MB free | The zip is about 130 MB and the app is about 280 MB once unzipped; you can delete the zip afterwards. |
| Your Mac login password | Needed for two prompts below (Open Anyway, Keychain). |

---

## Step 1 · Download the right file

1. Find your chip: Apple menu → **About This Mac**. Look at *Chip* (or *Processor*).
   - **Apple M1, M2, M3, M4 …** → you need the **arm64** file.
   - **Intel** → you need the **x64** file.
2. Download from the [Releases page](https://github.com/Sreekanth-Maro/Maroshell/releases/latest):
   - Apple Silicon: `MaroShell-<version>-mac-arm64.zip`
   - Intel: `MaroShell-<version>-mac-x64.zip`

> **"x64" does not mean "64-bit".** Every Mac is 64-bit. `x64` is the file for old **Intel** Macs only. If your Mac says *Apple M1 / M2 / M3 / M4* (any Mac from late 2020 on), you need **arm64**. The x64 file also works on Apple Silicon (through Apple's Rosetta), but it is slower and has **no built-in RDP**.

Safari may say it is "not commonly downloaded" or ask you to confirm the download. Allow it.

**Optional: check that the download is genuine.** In Terminal run:

```
shasum -a 256 ~/Downloads/MaroShell-*-mac-arm64.zip
```

and compare the long code with the line for the same file name in `SHA256SUMS.txt` on the release page. They must be identical. (That list is digitally signed by the MaroShell release key.)

---

## Step 2 · Unzip

Double-click the zip in your *Downloads* folder (Safari usually unzips it for you). You get a folder containing:

- `MaroShell.app` — the application
- `open-maroshell.command` — the one-time setup script
- `README-FIRST.txt` — a short version of these steps

> Use Finder's unzip (double-click). Do not use the `unzip` command in Terminal: it can damage the app's internal links and the app then will not start.

---

## Step 3 · Run the one-time setup script

macOS puts a "downloaded from the internet" flag on everything you download, and Apple Silicon Macs refuse to run programs that carry no signature. The script removes the flag and signs the app **on your own Mac**, using only tools that come with macOS. It sends nothing anywhere.

1. Press **⌘ Space**, type **Terminal**, press **Return**.
2. In the Terminal window type `bash` followed by **one space**. Do not press Return yet.
3. In Finder, **drag the file `open-maroshell.command`** from the unzipped folder **into the Terminal window**. Its path appears after `bash `.
4. Press **Return**.

You should see `signed (ad hoc)` and MaroShell opens.

> **If macOS asks "Terminal would like to access files in your Downloads folder"**, click **Allow**. The script needs that to clear the flag.

*Prefer to type it yourself?* Open Terminal, `cd` into the unzipped folder, then:

```
xattr -cr MaroShell.app
codesign --force --deep --sign - MaroShell.app
open MaroShell.app
```

---

## Step 4 · If macOS still blocks the app (the security warning)

Depending on your macOS version the message reads *"MaroShell" cannot be opened because Apple cannot check it for malicious software*, or *Apple could not verify "MaroShell" is free of malware that may harm your Mac*. This is the "downloaded from the internet, not from the App Store or a known developer" warning.

1. Click **Done**. (Do **not** click *Move to Bin*.)
2. Open **System Settings → Privacy & Security**.
3. Scroll down to the **Security** section. You will see: *"MaroShell" was blocked to protect your Mac.*
4. Click **Open Anyway**.
5. Enter your **Mac password** (or use Touch ID).
6. In the next box click **Open**.

Do this right after the blocked attempt: the *Open Anyway* button is only offered for a short while. If it is not there, open MaroShell once more (so macOS blocks it again) and go back to *Privacy & Security*.

You only have to do this once for each version you install.

---

## Step 5 · Put it in Applications (optional)

Drag `MaroShell.app` into the **Applications** folder (do this *after* Step 3). From then on, start it from Launchpad or Spotlight (⌘ Space, type *MaroShell*) like any other app. You can delete the unzipped folder and the zip afterwards.

To keep it in the Dock: open it, right-click its Dock icon → **Options → Keep in Dock**.

---

## Step 6 · Allow the Keychain (this protects your saved passwords)

The first time MaroShell starts, or the first time you save a password, macOS shows a box like this:

> **MaroShell wants to use your confidential information stored in "… Safe Storage" in your keychain.**
> To allow this, enter the "login" keychain password.

1. Type your **Mac login password** (the one you use to unlock your Mac).
2. Click **Always Allow**.

**Why:** MaroShell creates one random secret key in your *login Keychain*. It uses that key to **encrypt every password and key passphrase you save** — the sessions file on disk only contains encrypted text. Only your Mac account can unlock that key.

**Good to know**
- Choose **Always Allow**. *Allow* works too, but then the box appears every time.
- If you click **Deny**, MaroShell cannot protect saved passwords and will tell you. You can still use it by typing passwords each time.
- After you install a **new version**, macOS treats the new app file as a new program and may ask once more. Enter your password and choose *Always Allow* again.
- Want an extra layer? In MaroShell open **Settings → Encryption password…** and set your own password. Then saved passwords need that password as well (it asks once per start).

---

## Step 7 · Optional extras (Homebrew)

Some features use free tools that are not part of macOS. Install [Homebrew](https://brew.sh) if you do not have it, then paste the command into Terminal:

| Feature | Command | Notes |
|---|---|---|
| **RDP** (Windows Remote Desktop) | *nothing to install on Apple Silicon* | FreeRDP is **built into the Apple Silicon download**; the remote desktop opens in its own window. The Intel download does not include it yet: run `brew install freerdp`. |
| **X11 forwarding** (graphical programs from a Linux server) | `brew install --cask xquartz` | Log out and in once afterwards. Then tick *X11 forwarding* in the session. |
| **Mosh** sessions | `brew install mosh` | |

Everything else — SSH, SFTP, FTP/FTPS, S3, Telnet, VNC, serial ports, RDP (Apple Silicon), the built-in editor, macros, themes — works without extras.

---

## Using MaroShell on a Mac

| Action | Shortcut |
|---|---|
| New session | **⌘ N** |
| Local terminal | **⌘ T** (the arrow beside *Local* chooses the shell) |
| Close pane | **⌘ W** |
| Split right / down | **⌘ D** / **⌘ ⇧ D** |
| Find | **⌘ F** |
| Clear screen | **⌘ K** |
| Larger / smaller text | **⌘ +** / **⌘ −** |
| Copy / paste | **⌘ C** / **⌘ V** (selecting text also copies it) |
| Next tab | **⌃ Tab** |

`Ctrl+C` and every other **Ctrl** key are sent to the program running on the server, exactly like a normal terminal.

---

## Updating and removing

**Update.** MaroShell updates itself, like on Windows and Linux: when the **⬆ Update** badge appears, click it and choose **Update now**. It downloads the right file for your Mac, checks it, installs it and restarts. Keep the app in your **Applications** folder (or any folder you can write to) for this to work; if it was opened straight from the downloaded folder or a disk image, drag it into Applications first. Afterwards macOS may ask for your Keychain password once more (choose *Always Allow*). Your sessions and settings are kept. If an update cannot be applied, the dialog says why, and you can always download the zip from the release page and repeat Steps 2–6.

**Remove.** Drag `MaroShell.app` to the Bin. Your saved sessions and settings stay in `~/Library/Application Support/maroshell`; delete that folder too if you want them gone. To remove the Keychain key, open **Keychain Access**, search for *Safe Storage* and delete the MaroShell item.

---

## Troubleshooting

| What you see | What to do |
|---|---|
| *"MaroShell" is damaged and can't be opened* | The setup script has not run yet, or the zip was unzipped with Terminal. Unzip again with a double-click and repeat Step 3. |
| *"MaroShell" cannot be opened because the developer cannot be verified* | Step 4 (**Open Anyway**). |
| Nothing happens, or the app closes at once | Run Step 3 again, then open the app from Terminal with `open -a MaroShell` or from the unzipped folder. Check that you chose the right file: **arm64** for M-series, **x64** for Intel. |
| `bash: open-maroshell.command: No such file or directory` | You typed the name instead of dragging the file. Drag it into Terminal after `bash ` (Step 3). |
| *Operation not permitted* in Terminal | Allow Terminal to access your Downloads folder, or move the unzipped folder to your Desktop and run the script again. |
| The Keychain box appears every time | You clicked *Allow* instead of *Always Allow*. Open **Keychain Access → login → Passwords**, find the *Safe Storage* item for MaroShell, **Get Info → Access Control**, and add MaroShell, or just choose *Always Allow* next time. |
| RDP says FreeRDP is missing | You are probably on the Intel download. Run `brew install freerdp` (Step 7). Apple Silicon downloads have it built in. |
| A graphical program from a server does not open | Step 7: install **XQuartz**, log out and in, and tick *X11 forwarding* for that session. |

Still stuck? Open an issue at <https://github.com/Sreekanth-Maro/Maroshell/issues> and include your macOS version, whether your Mac is Apple Silicon or Intel, and the text of any message you saw.

---

## FAQ

**Is it safe?** The program is the same code that runs on Windows and Linux, and its source is public (free to use, but not for resale). You can read it in the repository and check your download against the signed checksum list (Step 1). The warnings only mean Apple has not reviewed it.

**Does it send my data anywhere?** No telemetry. MaroShell connects only to the servers you choose. Once at start it asks GitHub whether a newer version exists; that request carries nothing about you or your sessions.

**Why not the App Store?** Apps in the Mac App Store must be sandboxed in ways that a terminal and SSH client cannot work, and both the store and notarization need a paid Apple Developer membership.

**Will the warnings go away later?** Yes, if MaroShell is notarized with an Apple Developer ID. Until then every download needs the steps above once.
