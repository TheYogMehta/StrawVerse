# js-remux test fixtures

Small media for `capacitor/www/nodejs-ios/js-remux.test.js` (kept outside `www/` so it is not copied into the app bundles). Tests read these files only and never download anything.

## Video and audio: Big Buck Bunny

(c) copyright 2008, Blender Foundation / www.bigbuckbunny.org

Licensed under the Creative Commons Attribution 3.0 licence: https://creativecommons.org/licenses/by/3.0/
(licence statement: https://peach.blender.org/about/, "License information").

The segments come from the public Mux test stream https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8,
320x184 rendition (`url_2/193039199_mp4_h264_aac_ld_7.m3u8`), H.264 Baseline + AAC, 10 s per segment.

| File | What it is |
| --- | --- |
| `bbb-a.ts` | Segment `url_526/193039199_mp4_h264_aac_ld_7.ts` as downloaded (MPEG-TS, 10-20 s of the stream timeline). |
| `bbb-b.ts` | Segment `url_530/193039199_mp4_h264_aac_ld_7.ts` as downloaded (50-60 s). Joined after or before `bbb-a.ts` it makes a 30 s forward or 40 s backward timestamp jump. |
| `bbb-video-only.ts` | The video packets of `bbb-a.ts` up to 15 s, written as MPEG-TS by Mediabunny 1.66.8 (packet copy, no encoding). |
| `bbb-audio-only.ts` | The audio packets of `bbb-a.ts` up to 15 s, written the same way. |
| `bbb-fmp4.ts` | The video and audio packets of `bbb-a.ts` up to 15 s, written as fragmented MP4 by Mediabunny (packet copy), saved with a `.ts` name like an `#EXT-X-MAP` download. |

## Subtitles

`sample.srt`, `sample.vtt` and `sample.ass` were written by hand for these tests. `sample.srt` keeps a UTF-8 BOM and
CRLF line ends on purpose; `.gitattributes` stops git from changing them.
