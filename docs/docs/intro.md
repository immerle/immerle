---
slug: /
sidebar_position: 1
title: "What is Immerle? The self-hosted music server"
sidebar_label: "Introduction"
description: "Immerle is a free, open source, self-hosted music server with its own web, desktop and Android apps, a terminal client and Subsonic support."
---

# Immerle

**Your music, self-hosted, and it sings.**

Immerle is a self-hosted music server with its own **app** (web, desktop, iOS, Android)
and a **terminal client** (`iml`) for the full feature set, plus fluent
**Subsonic / OpenSubsonic** support, so clients you already use (Supersonic,
Symfonium, DSub, and friends) work too, as a fallback.

It ships as one small **Go binary** with **SQLite** out of the box (Postgres if
you outgrow it). Drop in your music, hit play.

![The Immerle web app home screen](/img/screenshots/home.webp)

## What you get

- 📱 **Its own app + a terminal client**: the web app is embedded in the
  server binary, no separate install; `iml` plays music from a terminal
  without the memory footprint of a GUI app, good for gaming sessions.
- 🎧 **Also works with your Subsonic clients**: browsing, search, streaming,
  transcoding, playlists, scrobbling, now-playing.
- 🔁 **Multi-device playback**: pick up where another device left off, or
  cast to one and control it remotely, Spotify-Connect style.
- 🌍 **On-demand catalog**: pluggable providers (Jamendo, Internet Archive, and
  your own HTTP providers) stream tracks you don't own yet, progressively on
  first play.
- ✨ **Discovery & Hall of Fame**: auto-generated genre/decade/trending/chart
  playlists, personal "made for you" lists, recommendation mixes (ReccoBeats,
  ListenBrainz, Last.fm), a hand-curated top-tracks ranking and a yearly
  *Wrapped*.
- 🎛️ **Sonic analysis (opt-in)**: Immerle listens to your library itself
  (tempo, key, energy, timbre, all local) to power a track radio and Subsonic
  instant mix, endless queues, mood playlists, Auto-DJ, smart playlist rules
  on BPM and key, and duplicate detection.
- 📻 **Radio & podcasts**: curated internet radio stations per country, and
  podcast feeds an admin subscribes from Apple Podcasts, Podcast Index and
  other directories.
- 📡 **Scrobbling**: push your plays to ListenBrainz and/or Last.fm.
- 👯 **Social**: an activity feed with per-event privacy, a member directory,
  collaborative or public playlists, and share links.
- 🔊 **Jam sessions**: listen together, in sync, streamed live.
- 📥 **Playlist import**: bring your playlists over (Spotify and Deezer), or
  open public Spotify playlists on demand from search.
- 🛍️ **Purchase import**: bring your own purchases in from Bandcamp (connect
  your account, import the real files you paid for), with more stores planned.
- 🔗 **Federation (opt-in)**: sync editorial & recommendation playlists via an
  `immerle-hub`.
- 🎫 **Concert discovery (opt-in)**: matches your top-listened artists against
  upcoming shows near an admin-configured country, with a Home banner and a
  notification when something new turns up.
- 🎤 **Lyrics & karaoke**: reads embedded/sidecar lyrics from your files, and
  falls back to [lrclib.net](https://lrclib.net/) for synced lyrics when a
  track has none, highlighting the current line as it plays.

![Synced lyrics on the Now playing screen](/img/screenshots/now-playing.webp)

## Next steps

- [Get Started](./get-started/quick-start.md): the simplest, safest way to
  run it: Docker Compose, Postgres, no open ports, reached over a VPN.
- [Installation](./installation.md): every other way to get a server
  running: SQLite, from source, custom setups.
- [Configuration](./configuration/index.md): bootstrap settings vs. runtime settings.
- [Connecting clients](./clients/index.md): the app, `iml`, or any Subsonic client.
- [On-demand catalog](./features/on-demand-providers.md): enable built-in providers, add your own, cleanup.
- [Discovery & Hall of Fame](./features/discovery.md): auto-generated playlists and the top-tracks ranking.
- [Sonic analysis](./features/sonic.md): track radio, autoplay, mood playlists, Auto-DJ and duplicates from a local audio analysis.
- [Radio & podcasts](./features/radio-podcasts.md): internet radio stations and podcast subscriptions.
- [Scrobbling](./features/scrobbling.md): push plays to ListenBrainz and/or Last.fm.
- [Social features](./features/social.md): activity, sharing, Jam sessions.
- [Playlist import](./features/playlist-import.md): bring playlists over from Spotify or Deezer, or browse Spotify playlists from search.
- [Purchase import](./features/purchase-import.md): connect Bandcamp and import what you bought.
- [Concert discovery](./features/concert-discovery.md): upcoming shows for your top artists.
- [Federation](./features/federation.md): sync playlists via an `immerle-hub`.
- [Developers](./developers/architecture.md): architecture, the native &
  Subsonic APIs, and building a custom content provider.
