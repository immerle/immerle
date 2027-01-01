---
slug: /clients
sidebar_position: 1
title: Connecting clients
description: "Connect to Immerle from its web, desktop and Android apps, the iml terminal client, or Subsonic clients such as Symfonium, Supersonic and DSub."
---

# Connecting clients

Immerle ships two clients of its own: the **app** (web, desktop, iOS, Android) and
**`iml`** (terminal), both built against Immerle's native API. That's where
the full feature set lives: on-demand catalog & providers, Jam sessions,
federation, Hall of Fame, discovery playlists, radio & podcasts, playlist and
purchase import, offline downloads, live admin tools, and everything else this site documents.

Subsonic/OpenSubsonic is also fully supported, so any client for that
ecosystem works too, but the Subsonic API is an older, fixed protocol that
was never designed for most of the above, so a Subsonic client only ever sees
the "plain music server" subset. Treat it as a fallback for when you'd rather
keep using an app you already have.

See [Compare clients](./compare.md) for a side-by-side of what each option
gets you, and [Choosing a client](../get-started/choosing-a-client.md) for
install links per platform.

## The Immerle app (recommended)

One codebase for **web, desktop (macOS, Windows, Linux), iOS and Android**.

- **Web** needs nothing extra: the server embeds and serves it directly at
  `http://<host>:4533`. Sign in with the account you created during
  [installation](../installation.md) and you're done.
- **Desktop and Android** installers are attached to every
  [release](https://github.com/immerle/immerle/releases/latest) (`.dmg`,
  `.exe`, `.AppImage`/`.deb`, `immerle.apk`).
- **iOS** isn't published to the App Store yet; build it yourself with EAS
  (`npx eas build --profile production --platform ios`) or run a dev client
  locally. See `ui/README.md` in the repo for the exact commands.

### Signing in a phone

On iOS and Android the app opens on **Sign in with a QR code**, so there is
no server address or password to type:

1. On a computer or phone where you already use Immerle, open Immerle.
2. Tap your picture at the top right, then **Sign in a phone**. The same
   entry is in **Settings** and on **Connected devices**.
3. On the phone, tap **Scan the QR code** and point it at the screen. The
   phone shows the server and the account, and signs in once you tap
   **Sign in**.

The phone's own camera app works too: it opens the code as a web page that
offers to continue in the Immerle app or in the browser.

The QR code holds a one-time code, valid 3 minutes and replaced every 2
minutes while the screen stays open, never your password. The phone gets its
own sign-in, listed under **Connected devices** where you can sign it out.
Once it is signed in, the screen says so, with **Not you? Sign it out** in
case someone else scanned it first, so don't leave the code on screen
unattended.

If the phone can't reach the server (the address is `localhost`, or a name
only your computer knows), open **Phone can't connect?** under the code and
enter an address the phone can reach, such as `http://192.168.1.20:4533`.
Not signed in anywhere yet? Sign in once in a web browser first, or use
**Use a password instead** on the phone.

It's *capability-aware*: it probes the server on connect and only shows the
features that instance actually has enabled, so it degrades gracefully
against an older server or one with things turned off, no broken buttons.

### Multi-device playback

Sign in on more than one device and the app keeps them in sync: the
play queue, current track and position are shared, so picking up your phone
resumes wherever your laptop left off. From the player, "cast to device"
picks one device as the sole active player (the others pause instead of
doubling audio), and the picking device keeps play/pause/skip/seek control
over it remotely, same idea as Spotify Connect. Pick "Everywhere" to go back
to every device playing independently.

### Crossfade

Under **Settings → Playback quality**, each listener picks how long one track
blends into the next: off, or 2 to 12 seconds (4 by default, remembered per
device). On web and desktop the two tracks overlap; on iOS and Android, where
the player handles one track at a time, the end fades out and the next track
fades in. Only a track ending on its own blends: skipping, seeking or
pausing cuts the fade.

## `iml`: terminal client

A UI-less TUI: search songs/albums/playlists and play them without ever
leaving the terminal. It renders text, not a GUI, so it barely touches memory
or CPU, handy for just having music running in the background without
competing with a game or anything else demanding for resources.

Install it (Go 1.26+ needed to build), or grab a prebuilt binary from the
[latest release](https://github.com/immerle/immerle/releases/latest), see
[Choosing a client](../get-started/choosing-a-client.md):

```bash
make install-cli   # go install ./cmd/iml, lands `iml` on your $GOBIN/$PATH
```

Run `iml`, enter your server URL and credentials once, the session is saved
to `~/.immerle/config.json` and reused after that (`iml logout` clears it).

| Key | Does |
| --- | --- |
| type | search (matches songs, albums *and* playlists, "Liked Songs" / "J'aime" included) |
| `/song`, `/album`, `/playlist` | scope the search to one type |
| `↑` / `↓`, `Enter` | move the selection, play it |
| `Esc` / `/` | leave / focus the search bar (playback keys below only work outside it) |
| `Space` | play / pause |
| `n` | next track |
| `+` / `-` | volume up / down |
| `r` | cycle repeat: off → all → one |
| `s` | toggle shuffle |
| `q` | quit |

## Subsonic / OpenSubsonic clients

Point any compatible client at:

- **Server / URL:** `http://<host>:4533`
- **Username / Password:** your Immerle credentials

Tested:

- [Supersonic](https://github.com/dweymouth/supersonic) (desktop)
- [Symfonium](https://symfonium.app/) (Android)
- [DSub](https://github.com/daneren2005/Subsonic) (Android)

Any other Subsonic/OpenSubsonic client should work for browsing, search,
streaming, transcoding, playlists and scrobbling, just without the
Immerle-only features listed above. If something doesn't work,
[open an issue](https://github.com/immerle/immerle/issues).
