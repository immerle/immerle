---
slug: import-bandcamp-purchases
title: "Import your Bandcamp purchases into your own library"
description: "Connect your Bandcamp account to Immerle and bring the albums you bought into your self-hosted library, in FLAC when it is available."
authors: immerle
tags: [release, library]
---

You bought the album. It should be in your library without a trip through a downloads folder. Immerle v0.0.8 can fetch your Bandcamp purchases for you.

{/* truncate */}

*This post is dated from the release of v0.0.8, on July 19, 2026. It was written in December 2026, from the release history.*

## How it works

Open the Bandcamp screen and your purchases appear, read live from your account. Press Import on an album or a track, and the server downloads it, unpacks it, reads the tags and adds it to your library. Imports run one at a time in the background, and asking twice does not create a duplicate.

The best format on offer is picked for you: FLAC first, then MP3 320 and the others.

## These are your files

This is different from [playlist import](/docs/features/playlist-import), which looks for matching tracks on other sources. Here you get the exact files you paid for.

## Connecting your account

Bandcamp has no official way to let an app read your collection, so you paste the session cookie from your browser. Immerle checks it at once, stores it encrypted and never shows it again. It is still a live session: treat it like a password, and disconnect if you have any doubt.

If Bandcamp ends the session, for example after a password change, Immerle asks you to connect again.

The steps are in [Purchase import](/docs/features/purchase-import). Other stores may follow.
