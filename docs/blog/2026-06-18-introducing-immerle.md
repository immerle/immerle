---
slug: introducing-immerle
title: "Introducing Immerle, a self-hosted music server"
description: "The first release of Immerle: an open source music server with its own web app, Subsonic support, an on-demand catalog and listening sessions."
authors: immerle
tags: [release]
---

Immerle v0.0.1 is the first public release of a music server that you host yourself. Give it a folder of music, open your browser and press play.

{/* truncate */}

*This post is dated from the release of v0.0.1, on June 18, 2026. It was written in December 2026, from the release history.*

## Why another music server

Self-hosted servers are good at serving files. Streaming services are good at everything around them: finding something to play, sharing it, listening with someone else. Immerle wants both, on a machine you own.

## What is in the first release

- **One small server.** A single Go binary with the web app inside. SQLite works out of the box, and Postgres is supported.
- **Desktop apps** for macOS, Windows and Linux, next to the web app.
- **Your current apps keep working.** Immerle speaks the Subsonic and OpenSubsonic protocols, so clients such as Symfonium, DSub or Supersonic can [connect to it](/docs/clients).
- **An on-demand catalog.** [Providers](/docs/features/on-demand-providers) such as Jamendo, Internet Archive and Free Music Archive let you search and stream music you do not own yet. The first play streams at once while the file is saved for next time.
- **Jam sessions.** Several people [listen to the same track](/docs/features/social#jam-sessions) at the same moment, and the host picks what plays.
- **Playlist import.** Bring your public Spotify playlists over. Each track is matched against your providers, and doubtful matches wait for your review.
- **Optional federation.** Servers can [exchange public playlists](/docs/features/federation) through a hub. Nothing is shared until an admin links the server.

## About the name

It is a nod to Immich, the self-hosted photo server, crossed with *merle*, French for blackbird. A server that sings.

## Try it

The [quick start](/docs/get-started/quick-start) gives you a complete Docker Compose file. The code is on [GitHub](https://github.com/immerle/immerle) under the AGPL-3.0 license.
