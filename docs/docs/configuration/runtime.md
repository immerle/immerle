---
sidebar_position: 3
title: "Runtime settings"
sidebar_label: "Runtime (admin API)"
description: "Settings Immerle applies without a restart: providers, library scans, transcoding, CORS and token lifetime, managed by an admin."
---

# Runtime (admin API)

Everything beyond [bootstrap](./bootstrap.md): providers, scan cadence,
transcoding, CORS, device-token TTL, federation… Managed by an admin via the
API and persisted in `data/configuration.yaml`. No restart needed.

| Area      | Endpoint                |
| --------- | ----------------------- |
| Settings  | `GET/POST /admin/settings`  |
| Providers | `GET/POST /admin/providers` |
| Cleanup   | `GET/POST /admin/cleanup`   |

## Library scans

A scan lists every file but only reads the new and changed ones: a file whose
size, modification time and `.lrc` lyrics are the same as last time is skipped.
The first scan after an update can read every file once more, when Immerle has
learned to read something new from them.

These are under `scan` in the settings, and in the admin UI under **Library**:

| Setting           | Default | Meaning                                                      |
| ----------------- | ------- | ------------------------------------------------------------ |
| `onStartup`       | `true`  | Scan each time the server starts                             |
| `intervalSeconds` | `600`   | Time between two automatic scans, `0` to disable them        |
| `watch`           | `true`  | Pick up file changes as they happen. Needs a restart, and automatic scans need it too |
| `workers`         | `4`     | Files read at once (1 to 32). More can help on a network share, fewer spares a slow disk |

To read every file again, use **Full rescan** in the admin UI, or
`POST /admin/library/scan?full=true`. You need it if a tool edits your files
while keeping both their size and modification time.

## Providers

Providers (including built-ins like Jamendo and their credentials) are **not**
set in `.env`. Jamendo, for instance, is seeded disabled with a
`{"params":{"client_id":"<token>"}}` config to fill in and enable from the admin
UI. See [On-demand catalog](../features/on-demand-providers.md) for how
providers work, or
[Building a custom content provider](../developers/custom-provider.md) for
the config schema and the `/capabilities` contract used to add an HTTP
provider.
