# drive

A website that browses several Google Drives under one address. It runs on
Cloudflare Workers, built with [Void](https://void.cloud) and Vue.

Each drive has its own path, such as `/0/`. Folders list as a grid. Files open
in a viewer. Large files stream with range requests, so video and audio seek.
Search finds files by name in one drive or in all of them.

```text
/                         the first drive's root folder
/1/                       the second drive's root folder
/0/Lectures/week-1/       a folder
/0/Lectures/week-1/a.mp4  a file, shown in the video player
/search?q=week            files whose name contains "week"
```

## Run it

```sh
mise install
bun install --frozen-lockfile
bun run dev                  # needs .env with DRIVES and the two secrets
```

`mise install` provides the Bun and Node versions pinned in
[mise.toml](mise.toml); Vite+ (`vp`) comes from `node_modules`. The dev server
applies the D1 migrations and prints its local URL.
[Configuration](docs/configuration.md) explains each variable.

## Features

- Several drives at once: a personal Drive, a shared (Team) drive, or a single
  shared folder.
- Viewers for video, audio, images, PDF, Markdown and highlighted code.
- Google Docs, Sheets, Slides and Drawings download as `.docx`, `.xlsx`, `.pptx`
  and `.svg`.
- Name search over metadata synced into D1. A cron job syncs on a schedule and a
  Drive push webhook can sync on change.
- Password-protected folders, unlocked with a cookie.
- Signed links for streaming and download that expire.
- Stable short `/s/<code>` links for sharing, with social-preview metadata.

## Documentation

- [Manual](docs/README.md): configuration, browsing, sync, folder passwords,
  deploying.
- [Contributing](docs/development.md): layout, checks and tests.
- [Architecture](docs/architecture.md): how the code is organized.
