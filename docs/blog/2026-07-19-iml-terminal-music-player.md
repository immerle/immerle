---
slug: iml-terminal-music-player
title: "iml, a music player for your terminal"
description: "iml plays the music of your Immerle server from a terminal, on macOS, Linux and Windows. Ready-made binaries now come with every release."
authors: immerle
tags: [release, apps]
---

Sometimes you want music while a game or a heavy build needs the whole machine. `iml` is an Immerle player made of text, and since v0.0.9 you can download it ready to run.

{/* truncate */}

*This post is dated from the release of v0.0.9, on July 19, 2026. It was written in December 2026, from the release history.*

## Music without a window

Type to search songs, albums and playlists, then press Enter to play. `iml` has shuffle, repeat and volume, and adapts to the size of your terminal. There is no browser engine behind it, just one small binary.

```bash
iml          # sign in once, then search and play
iml logout   # forget the session
```

Start a search with `/song`, `/album` or `/playlist` to look for one kind of result only. The keys are listed in [the `iml` guide](/docs/clients#iml-terminal-client).

## Download it

Every [release](https://github.com/immerle/immerle/releases/latest) now carries `iml` for macOS, Linux and Windows, on Intel and ARM processors, next to the desktop installers. [Choosing a client](/docs/get-started/choosing-a-client) has the command for your system.

## How the server is delivered

The server itself is published as a Docker image, for amd64 and arm64. If you prefer to run the binary directly, you can [build it from source](/docs/installation#from-source).
