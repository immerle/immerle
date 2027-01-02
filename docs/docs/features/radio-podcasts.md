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

An admin can pick stations for everyone in **Administration > Radio**: the 10, 20
or 50 most popular of one or more countries, by genre or language if you like, or
a given station found by name. They can be taken back at any time, and users who
keep one do not lose it. A server holds up to 500 of them, but a shorter list is
easier to use in Subsonic clients.

An admin can also add, edit or delete the server's own stations there, and
switch the whole feature off (it's on by default; the app hides Radio entirely
when it's off).

### Where the stations come from

The catalogue stays on `radio.immerle.com`. Your server asks it for the stations
on your screen, about fifty at a time, and passes them on. The site sees the
address of your server and what is searched on the Radio screen, never who
searches. Your server stores:

- **The stations users keep, and those picked by the admin**, refreshed once a day, so that a fixed stream
  arrives without an update. One that leaves the catalogue stays on your server.
- **The logos it shows**, for 30 days when nobody keeps the station.

If the site or your connection is down, exploring stops, and the stations you
keep still play.

Set [`RADIO_CATALOGUE_URL`](../configuration/bootstrap.md) to an empty value to
turn the catalogue off, or to the address of your own, with the
[same API](https://github.com/immerle/radio#data). Nothing is requested either
while the radio feature is off.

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
