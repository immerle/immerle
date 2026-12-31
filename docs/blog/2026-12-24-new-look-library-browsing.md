---
slug: new-look-library-browsing
title: "A new look, and your whole library in view"
description: "Immerle v0.0.17 brings a new design, pages for all your albums, artists and genres, instant library search and keyboard control on the web."
authors: immerle
tags: [release, apps, library]
---

Immerle v0.0.17 is out. The app finally takes its colors from the bird in its logo, and browsing a large library is much easier.

{/* truncate */}

## A look of its own

Black background, warm yellow accent, and one color for each place: red for liked songs, green for local music, blue for radio, pink for Jams, yellow for the Hall of Fame. The light theme was reworked too, with text that stays readable over covers. If you had chosen an accent color, it is kept.

## All your albums, artists and genres

The library now has a page for each, so you can wander through everything you own instead of searching for it.

## Search that answers at once

Results from your own library appear first, without waiting for online catalogs, which arrive after. If something fails, the app says so instead of claiming there are no results.

## At home on a desktop

- Control playback from the keyboard.
- Open albums and artists in a new tab, like any link.
- Right-click a track to open its menu where your pointer is.
- See the album of each track in lists.

## Safer and lighter

- Deleting a playlist, an account or a track now asks for confirmation on the web.
- The web app loads faster: its main script is now sent compressed, 0.8 MB instead of 3.3 MB.
- Screen readers get proper headings, names and landmarks.

## In the terminal

[`iml`](/docs/clients#iml-terminal-client) can now search artists, open your own playlists and liked songs, and like the current track with `l`. A track that cannot be played is skipped instead of stopping the queue.

## Update

Run `docker compose pull && docker compose up -d`, or download the apps from the [releases page](https://github.com/immerle/immerle/releases/tag/v0.0.17). There is no database migration in this version.
