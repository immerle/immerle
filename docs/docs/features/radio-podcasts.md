---
sidebar_position: 9
title: "Internet radio and podcasts"
sidebar_label: "Radio & podcasts"
description: "Listen to built-in internet radio stations and subscribe to podcasts from your self-hosted music server."
---

# Radio & podcasts

Beyond music files, Immerle plays live internet radio and podcasts, both from
the app.

![The Radio screen](/img/screenshots/radio.webp)

## Internet radio

Immerle comes with the catalogue of
[radio.immerle.com](https://radio.immerle.com): about two thousand stations, from
two hundred countries. On the Radio screen, pick a country, filter by genre or
language, or search the whole catalogue. Tap the heart of a station to keep it in
**My stations**, at the top of the screen; each user has their own.

Subsonic clients show stations in one flat list, so they only get the ones the
user kept, and the ones an admin added.

An admin can add, edit or delete their own stations from the admin settings, and
switch the whole feature off (it's on by default; the app hides Radio entirely
when it's off).

### Where the stations come from

The server downloads the list from `radio.immerle.com` at startup and then once
a day, so new stations and fixed streams arrive without an update. The list is
then stored on your server. A logo is downloaded, and kept, the first time it is
shown:

- If the site or your connection is down, nothing changes: the stations you have
  keep working, and the server tries again an hour later.
- A station removed from the list is removed from your server at the next sync.
  The stations added by an admin are never touched.
- A new server needs to reach the site once to get its first stations.

Set [`RADIO_STATIONS_URL`](../configuration/bootstrap.md) to an empty value to
turn the sync off, or to the address of your own list, in the
[same format](https://github.com/immerle/radio#data). Nothing is downloaded
either while the radio feature is off.

### Add a station for everyone

Use [the form on radio.immerle.com](https://radio.immerle.com/contribute): it
opens the pull request on [immerle/radio](https://github.com/immerle/radio) for
you.

## Podcasts

Podcasts are subscribed **instance-wide by an admin**, then listened to by
everyone: the server fetches each RSS feed, keeps the episode list refreshed,
and streams episodes straight from the publisher. An episode can also be
downloaded to the server so it plays locally from then on.

To find a feed, the admin searches one of the built-in podcast directories
(discovery only, the audio always comes from the publisher's own feed), or
pastes a feed URL directly:

| Directory | Credentials |
| --------- | ----------- |
| Apple Podcasts | none |
| fyyd | none |
| gpodder.net | none |
| Podcast Index | API key + secret |
| Listen Notes | API key |

Directories are enabled and configured from the admin settings, like on-demand
providers. For the exact endpoints, see the
[OpenAPI reference](pathname:///api/) (`/podcasts*`, `/admin/podcasts*`).
