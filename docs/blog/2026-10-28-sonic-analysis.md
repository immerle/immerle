---
slug: sonic-analysis
title: "Immerle now listens to your music"
description: "Sonic analysis measures tempo, key and energy on your own server, and powers track radio, mood playlists, endless queues and Auto-DJ."
authors: immerle
tags: [release, discovery]
---

Tags say who recorded a track. They do not say what it sounds like. Immerle v0.0.15 can analyze the audio itself, and use it to choose what comes next.

{/* truncate */}

*This post is dated from the release of v0.0.15, on October 28, 2026. It was written in December 2026, from the release history.*

## On your server only

For each track, the server decodes three excerpts of 30 seconds and measures tempo, key, energy, danceability and timbre. No audio is stored and none is sent anywhere. It takes well under a second per track on a desktop processor and a few seconds on a Raspberry Pi, and runs in the background.

## What it makes possible

- **Track radio.** Start from a track, an album or an artist and hear what sounds close to it in your library. Subsonic clients get it through their instant mix.
- **Autoplay.** When the queue is about to end, similar tracks are added.
- **Mood playlists.** Calm, Focus, Melancholy, Energy, Party and Workout. The limits adapt to your library: Calm is the calmest part of your music.
- **Auto-DJ.** Orders a playlist so that tempo, key and energy flow from one track to the next.
- **Smart playlist rules** on tempo, key, energy and danceability.
- **Duplicates.** Finds recordings that sound identical, even with different tags or formats, and leaves the decision to you.

All of it is off by default. An admin turns on the analysis, then the features they want. [Sonic analysis](/docs/features/sonic) explains each one, including where it gets things wrong: a tempo can be read as half or double the real one.

## Crossfade

Tracks can now blend into each other, for 4 seconds by default or from 2 to 12. On the web and desktop the two tracks overlap. On phones, one fades out before the next fades in. See [Crossfade](/docs/clients#crossfade).

## Immerle discover

[Immerle discover](/docs/features/discovery#immerle-discover) is an optional shared catalog that suggests music from what you play. It stays off until an admin enables it, and listeners are sent as anonymous references, without names or emails.
