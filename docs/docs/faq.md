---
sidebar_position: 12
title: "Questions and answers about Immerle"
sidebar_label: "FAQ"
description: "Short answers about Immerle: price, supported devices, audio formats, Subsonic clients, Raspberry Pi, iOS, Spotify import, privacy and backups."
---

# Questions and answers

## What is Immerle?

Immerle is an open source music server that you run yourself. You point it at a
folder of music and listen from its web, desktop and Android apps, from a
terminal, or from any Subsonic client. It also adds what streaming services are
known for: discovery playlists, listening together, a yearly recap and playback
that follows you between devices.

## Is it free?

Yes. The code is on [GitHub](https://github.com/immerle/immerle) under the
AGPL-3.0 license. There is no paid version and no account to create with us.

## Can it replace Spotify?

For the music you own, yes. Immerle does not come with a commercial catalog: it
plays your files, plus free and legal sources such as Jamendo, Internet Archive
and Free Music Archive through its [on-demand providers](./features/on-demand-providers.md).
You can [import your public Spotify playlists](./features/playlist-import.md):
each track is then searched on the providers you enabled, and the ones that are
not found are listed for you to review.

## What do I need to run it?

A machine that runs Docker, on amd64 or arm64. SQLite is built in, and Postgres
is supported. To build from source you need Go and ffmpeg. See
[Installation](./installation.md).

## Does it run on a Raspberry Pi?

The Docker image is published for arm64, so it runs on a Pi with a 64-bit
system. The optional [sonic analysis](./features/sonic.md) takes a few seconds
per track there and works through the library in the background.

## Which audio formats are supported?

MP3, FLAC, Ogg Vorbis, Opus, AAC, M4A, WAV, WMA, AIFF, APE and WavPack files are
added to the library. The server converts them with ffmpeg when a lower quality
is requested.

## Which apps can I use?

The web app needs no install. There are installers for macOS, Windows and Linux
and an APK for Android on the
[releases page](https://github.com/immerle/immerle/releases/latest), plus
[`iml`](./clients/index.md#iml-terminal-client) for the terminal. Subsonic
clients such as Symfonium, DSub and Supersonic work too.
[Compare them](./clients/compare.md).

## Is there an iOS app?

It is not on the App Store yet. You can build it yourself, open the web app in
Safari, or use a Subsonic client for iOS.

## Can I listen offline?

Yes, in the Immerle app: download tracks, albums or playlists and play them
without a connection. Many Subsonic clients have their own offline mode too.

## Can several people use the same server?

Yes. Each person has an account with their own playlists, history and
recommendations. Accounts can also come from [LDAP](./configuration/ldap.md).

## What data leaves my server?

Your library, history and playlists stay on your server. Some features talk to
outside services to do their job, for example fetching missing lyrics from
lrclib.net or charts and recommendations. Sending your plays elsewhere is always
a choice: [scrobbling](./features/scrobbling.md) is set up by each user, while
[immerle discover](./features/discovery.md#immerle-discover) and
[federation](./features/federation.md) are off until an admin turns them on.

## Should I open it to the internet?

Prefer a VPN such as Tailscale. If you do expose it, put a reverse proxy with
HTTPS in front. [The 5 commandments of security](./get-started/security.md)
explain why.

## What does the name mean?

It is a nod to Immich, the self-hosted photo server, crossed with *merle*, the
French word for blackbird: a server that sings.
