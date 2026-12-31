---
slug: radio-podcasts-offline
title: "Radio, podcasts and offline listening"
description: "Immerle v0.0.5 adds internet radio, podcasts, offline downloads, smart playlists, synced lyrics, a yearly Wrapped and LDAP sign-in."
authors: immerle
tags: [release, apps]
---

Three days after the first release, Immerle v0.0.5 goes beyond music files: live radio, podcasts, and downloads for when there is no network.

{/* truncate */}

*This post is dated from the release of v0.0.5, on June 21, 2026. It was written in December 2026, from the release history.*

## Internet radio

A selection of stations is built into the server, and an admin can add others. No scrobble is sent while a station plays, and the feature can be switched off for the whole server.

## Podcasts

An admin subscribes the server to a podcast, and everyone on it can listen. Feeds can be found through Apple Podcasts, fyyd, gpodder.net, Podcast Index or Listen Notes, or added by URL. An episode can also be saved on the server. The details are in [Radio & podcasts](/docs/features/radio-podcasts).

## Offline downloads

Download a track, an album or a whole playlist and play it without a connection. A setting keeps downloads on Wi-Fi only. The web app can be installed too, and stores its downloads in the browser.

## Smart playlists

Describe a playlist with rules instead of picking tracks: most played house, added this month, never played. It is worked out again each time you open it.

## Also in this release

- **Lyrics** scroll in time with the music when your files contain synced lyrics.
- **Wrapped** sums up a year of listening: top tracks, artists, genres and a month by month chart. See [Discovery](/docs/features/discovery#wrapped).
- **Your own uploads** get their own space, apart from the shared library.
- **Deezer playlists** can be [imported](/docs/features/playlist-import), like Spotify ones.
- **LDAP sign-in** for people who already run a directory. See [LDAP authentication](/docs/configuration/ldap).
