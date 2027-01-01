# ZahPlayer

A desktop video player that can also download videos and fix, shrink or convert them. Built with Electron, no UI framework.

It was written by Omar Mahmoud Hosny at Zahran Software.

## What it does

- **Download** a video or a whole playlist from YouTube, TikTok, Instagram, X, Vimeo and about a thousand other sites (it uses yt-dlp). You pick video or audio only, the quality, the format and subtitles. In a playlist you can set a different quality per video, and "Download missing" fetches whatever failed or isn't in the folder yet.
- **Play** almost anything. Files the browser engine can't play directly get remuxed or transcoded on the fly with FFmpeg (MKV, AVI, WMV, FLV, TS, HEVC and so on).
- **Folders are playlists.** Any folder in your library that contains videos shows up as a playlist and remembers where you stopped. Single videos you download stay on their own under Videos. The History page lists everything you've watched or are in the middle of.
- **Repair** broken files, **compress** them by quality or to a target size, **convert** them (video, GIF, audio) and **trim** them (fast cut or frame-accurate).
- The player works like YouTube's, including chapters, hover preview, speed control, subtitles, A-B loop, theater and mini player, picture in picture and screenshots.
- **Descriptions.** The description, channel, date and views are saved with each download and shown under the player, with clickable links, hashtags, mentions and times.
- **Study tools:** notes tied to a moment in the video, saved as text whenever you want them, a search over the subtitles, skipping silent parts and a volume boost for quiet recordings.
- Arabic and English interface (full right-to-left layout), six themes and a custom accent color.

## Keyboard shortcuts

These are the defaults. All of them can be changed in Settings, Shortcuts.

| Key | Action |
|---|---|
| Space or K | Play / pause. Hold Space to play at 2x until you let go |
| Left / Right | Back / forward 5 seconds |
| J / L | Back / forward 10 seconds |
| Up / Down | Volume |
| M | Mute |
| F | Full screen |
| T | Theater mode |
| I | Mini player |
| C | Subtitles on / off |
| Shift+. / Shift+, | Faster / slower |
| , / . | Previous / next frame while paused |
| 0 to 9 | Jump to 0% to 90% of the video |
| Shift+N / Shift+P | Next / previous video |
| R | Loop the video |
| B | A-B loop |
| Alt+P | Picture in picture |
| N | Write a note at this moment |
| Alt+S | Screenshot |
| Ctrl++ / Ctrl+- / Ctrl+0 | Zoom in / out / reset in full screen (or pinch on the touchpad and move with two fingers) |
| Home / End | Jump to the start / end |
| / | Focus the search box |

The skip lengths and the hold-to-speed-up rate are adjustable too.

## Install

Grab the latest installer from the [Releases page](https://github.com/eduomarmh/ZahPlayer/releases) and run it. The first time you open the app, go to Settings, Engines and install yt-dlp and FFmpeg with one click. Without them the player still works, but downloading, repair, compress and convert won't.

The installer isn't code-signed, so Windows SmartScreen may warn you on the first run. Choose "More info", then "Run anyway".

After that it keeps itself up to date: new versions download in the background (only the parts that changed) and install when you close the app. You can turn that off in Settings, General, or check by hand in Settings, About. The portable version only tells you that an update exists.

## Run from source

You need Node.js 20 or newer.

```
npm install
npm start
```

On Linux use `npm run start:linux`. On Windows you can also double-click `Run from source (Windows).bat`.

To run the engine tests (repair, compress, convert, trim and so on):

```
npm test
```

## Build the installer

```
npm run dist:win
```

The output goes to `dist/`. The same build runs on GitHub Actions: pushing a tag like `v1.6.0` builds the installer and attaches it to a release. The release text and the "What's new" list in the app both come from `src/shared/changes.json`, so add an entry there for each version.

## Project layout

```
src/main/       main process: library, jobs, yt-dlp, FFmpeg, tools, IPC
src/preload/    the bridge between the UI and the main process
src/renderer/   the UI, the player and the translation files (locales/)
src/shared/     default settings and shortcuts
scripts/        icon build, self test, engine staging, locale generator
```

The files in `src/renderer/locales/` are generated. Edit the table in `scripts/gen-locales.py` and run `python3 scripts/gen-locales.py` from the repo root.

## Notes

- Only download content you have the right to download, and follow each site's terms.
- An MP4 that was cut off before the recording finished has no index, and nothing can rebuild it without a healthy file recorded the same way.
