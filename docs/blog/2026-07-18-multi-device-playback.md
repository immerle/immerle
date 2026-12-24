---
slug: multi-device-playback
title: "Play on one device, control it from another"
description: "Immerle v0.0.7 syncs the queue and position between your devices and lets one control another. Also new: Hall of Fame, charts and concert alerts."
authors: immerle
tags: [release, apps, discovery]
---

With Immerle v0.0.7, your devices know about each other. Start an album on your laptop, and your phone shows the same track at the same position.

{/* truncate */}

*This post is dated from the release of v0.0.7, on July 18, 2026. It was written in December 2026, from the release history.*

## Pick up where you left off

The server keeps your queue, the current track and the position. Any device you sign in on restores them, paused, ready to continue.

## Choose where the sound comes out

A button in the player lists the devices you used recently. Choose one and it becomes the only one playing, while the others go quiet instead of doubling the sound. The device in your hand stays a remote: play, pause, skip and seek all work from there. "Everywhere" goes back to independent devices.

The device that plays is always the reference. A remote sends an instruction such as "next" and the player carries it out, so two devices never argue about what is playing. More in [Connecting clients](/docs/clients#multi-device-playback).

## Hall of Fame

A ranking of your favorite tracks of all time, arranged by hand. The top three stand on a podium, and each track can carry a note, such as where you first heard it. See [Hall of Fame](/docs/features/discovery#hall-of-fame).

## Something new to play

- **Automatic playlists** by genre and decade, built from your library, with personal ones: top of your month, on repeat, forgotten favorites.
- **Weekly charts**, worldwide and for five countries.
- **Concert alerts.** Once an admin turns it on, Immerle looks for [upcoming shows](/docs/features/concert-discovery) by the artists each listener plays most.
- **Missing lyrics** are fetched from lrclib.net and kept with the track.
- **Jam invites.** Invite someone from their profile, and they join in one tap.
