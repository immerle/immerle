---
slug: scrobbling-recommendation-mixes
title: "Scrobbling and recommendation mixes"
description: "Immerle v0.0.10 sends your plays to ListenBrainz and Last.fm, and brings daily mixes picked from what you listen to."
authors: immerle
tags: [release, discovery]
---

Your listening history is worth more when it follows you, and when it helps you find the next track. Immerle v0.0.10 does both.

{/* truncate */}

*This post is dated from the release of v0.0.10, on October 8, 2026. It was written in December 2026, from the release history.*

## Scrobble to ListenBrainz and Last.fm

Each listener can connect ListenBrainz, Last.fm or both. The server sends the plays, so it works the same from the web app, your phone or a Subsonic client.

ListenBrainz only needs your personal token. Last.fm asks the admin for an API key first, then each person approves the connection. [Scrobbling](/docs/features/scrobbling) covers both.

## Mixes made for you

Three sources can now fill private playlists, refreshed every day:

- **Découvertes**, from ReccoBeats, based on your top tracks. It needs no account.
- **Daily Jams, Weekly Jams and Weekly Exploration**, the playlists ListenBrainz makes for you.
- **Mix Last.fm**, built from tracks and artists similar to the ones you play most.

The tracks you own play from your library. The others are looked up on your [on-demand providers](/docs/features/on-demand-providers) when you press play. The source is always credited on the playlist. See [Recommendation mixes](/docs/features/discovery#recommendation-mixes).

## Safer sign-in

After 10 failed passwords in 15 minutes, both the account name and the address they came from are locked until that time is over. Devices that are already signed in are not affected. If your server is reachable from the internet, read [the 5 commandments of security](/docs/get-started/security) too.

## Meet the other listeners

The Social screen now lists the members of the server, so you can open a profile without waiting for that person to appear in the feed.

## An Android app to download

Releases now include `immerle.apk`, the Immerle app for Android. It is not on the Play Store yet: download it on your phone and allow the install. See [Choosing a client](/docs/get-started/choosing-a-client).
