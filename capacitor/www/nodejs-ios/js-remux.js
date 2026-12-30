"use strict";
// iOS only: nodejs-mobile is jitless (no WebAssembly, no child_process), so ffmpeg can't remux there.
// This copies packets into MP4 with Mediabunny, with the same track mapping as backend/utils/ffmpeg/remux.js.
const fs = require("node:fs");
const path = require("node:path");
const { WritableStream } = require("node:stream/web");
require("./no-icu-text-decoder.js").installTextDecoder(); // before Mediabunny loads
const mb = require("mediabunny");

// A jump forward by more than this starts a new splice (see findSplices).
const JUMP_SEC = 10;

// Downloads carry ISO 639-1 codes; MP4 wants ISO 639-2. Anything else becomes "und".
const LANG3 = {
  ar: "ara", de: "deu", en: "eng", es: "spa", fr: "fra", hi: "hin", id: "ind", it: "ita", ja: "jpn", ko: "kor",
  ms: "msa", nl: "nld", pl: "pol", pt: "por", ru: "rus", th: "tha", tr: "tur", vi: "vie", zh: "zho",
};
const lang3 = (lang) => {
  const code = String(lang || "").toLowerCase();
  return /^[a-z]{3}$/.test(code) ? code : LANG3[code] || "und";
};

function abortError() {
  const err = new Error("Remux aborted");
  err.code = "ABORTED";
  return err;
}

const openInput = (file) => new mb.Input({ source: new mb.FilePathSource(file), formats: mb.ALL_FORMATS });

async function avTracks(input) {
  return (await input.getTracks()).filter((t) => t.type === "video" || t.type === "audio");
}

async function span(tracks) {
  let start = Infinity;
  let end = -Infinity;
  for (const t of tracks) {
    start = Math.min(start, await t.getFirstTimestamp());
    end = Math.max(end, await t.computeDuration());
  }
  return { start, end };
}

async function probeDuration(inputPath) {
  let input = null;
  try {
    input = openInput(inputPath);
    const { start, end } = await span(await avTracks(input));
    return end > start ? end - start : null;
  } catch {
    return null;
  } finally {
    input?.dispose();
  }
}

// The WebVTT conversion is shared with the iOS m3u8 proxy's side-loaded subtitles.
const { toWebVtt } = require("../../../backend/utils/ios/hlsSubtitles.js");

// Around a splice Mediabunny reports a duration of the whole gap or of 0, so such durations reuse the previous one.
function durationFixer() {
  let last = 0;
  return (duration) => (last = duration > 0 && duration <= JUMP_SEC ? duration : last);
}

// B-frame reordering moves a delta packet back by far less than this. It is also the tolerance for matching a splice.
const REORDER_SEC = 1;
const near = (a, b) => Math.abs(a - b) <= REORDER_SEC;

// Splices are found on the reference track (the first video track) only, in a metadata pass before the copy.
// A splice is a key packet earlier than any packet before it, a delta packet more than REORDER_SEC earlier, or any
// packet more than JUMP_SEC after the previous end; its shift makes the track continue at its previous end.
// Times are relative to the input's start.
async function findSplices(track, start, signal) {
  const fixDuration = durationFixer();
  const splices = [];
  let shift = 0;
  let maxTs = -Infinity;
  let maxEnd = -Infinity;
  let prevRel = null;
  let index = 0;
  for await (const packet of new mb.EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) {
    if (signal?.aborted) throw abortError();
    const duration = fixDuration(packet.duration);
    const rel = packet.timestamp - start;
    let ts = rel + shift;
    if (prevRel !== null && (ts < maxTs - (packet.type === "key" ? 0 : REORDER_SEC) || ts - maxEnd > JUMP_SEC)) {
      shift += maxEnd - ts;
      ts = maxEnd;
      splices.push({ index, prevRel, rel, shift });
    }
    maxTs = Math.max(maxTs, ts);
    maxEnd = Math.max(maxEnd, ts + duration);
    prevRel = rel;
    index++;
  }
  return { splices, end: maxEnd };
}

// The reference track takes each splice's shift at its packet index. Another track takes it when it makes the
// same jump (its previous and next timestamps within REORDER_SEC of the reference's, same direction), so audio and
// video get the same shift; a track without that jump keeps its timeline, gap included. As a last guard, a key
// packet that would land before an earlier packet (the muxer refuses that) moves to the track's previous end.
function shifter(isReference, splices, start) {
  const fixDuration = durationFixer();
  let shift = 0;
  let next = 0;
  let maxTs = -Infinity;
  let maxEnd = -Infinity;
  let prevRel = null;
  let index = 0;
  return (packet) => {
    const duration = fixDuration(packet.duration);
    const rel = packet.timestamp - start;
    if (isReference) {
      if (splices[next]?.index === index) shift = splices[next++].shift;
    } else if (prevRel !== null && !(rel >= prevRel && rel - prevRel < REORDER_SEC)) {
      const back = rel < prevRel;
      const m = splices.findIndex((s, i) => i >= next && near(prevRel, s.prevRel) && near(rel, s.rel) && s.rel < s.prevRel === back);
      if (m !== -1) {
        shift = splices[m].shift;
        next = m + 1;
      }
    }
    prevRel = rel;
    index++;
    let ts = rel + shift;
    if (packet.type === "key" && ts < maxTs) {
      shift += maxEnd - ts;
      ts = maxEnd;
    }
    maxTs = Math.max(maxTs, ts);
    maxEnd = Math.max(maxEnd, ts + duration);
    return { timestamp: ts, duration };
  };
}

// A StreamTarget that opens `file` on the first write, so a failure before that creates nothing. close() can repeat.
function lazyFileTarget(file) {
  let handle = null;
  const close = async () => {
    const h = handle;
    handle = null;
    await h?.close();
  };
  const writable = new WritableStream({
    write: async (chunk) => {
      handle ??= await fs.promises.open(file, "w");
      await handle.write(chunk.data, 0, chunk.data.byteLength, chunk.position);
    },
    close,
    abort: close,
  });
  return { target: new mb.StreamTarget(writable, { chunked: true }), close };
}

async function jsRemux({ videoInput, audioInput = null, subtitles = [], outputPath, signal = null, onProgress = null }) {
  if (signal?.aborted) throw abortError();
  // Written next to the output and renamed on success, so a failure never leaves a partial or truncated file.
  const partPath = `${outputPath}.part`;
  const inputs = [];
  let output = null;
  let file = null;
  try {
    // As remux.js maps it: -map 0:v -map 0:a?, or -map 0:v -map 1:a:0 with a separate audio file.
    inputs.push(openInput(videoInput));
    const mainTracks = await avTracks(inputs[0]);
    const groups = [audioInput ? mainTracks.filter((t) => t.type === "video") : mainTracks];
    if (!mainTracks.some((t) => t.type === "video")) throw new Error("No video track in the input");
    if (audioInput) {
      inputs.push(openInput(audioInput));
      const audio = (await avTracks(inputs[1])).find((t) => t.type === "audio");
      if (!audio) throw new Error("No audio track in the audio input");
      groups.push([audio]);
    }

    const subs = [];
    for (const sub of subtitles) {
      const vtt = toWebVtt(await fs.promises.readFile(sub.path, "utf8"));
      if (vtt === null) throw new Error(`Unsupported subtitle format (${path.extname(sub.path) || "no extension"})`);
      subs.push({ sub, vtt });
    }

    // Each input starts at 0, like ffmpeg without -copyts.
    const copies = [];
    for (const tracks of groups) {
      const { start } = await span(tracks);
      for (const track of tracks) copies.push({ track, start });
    }
    const reference = copies.find((c) => c.track.type === "video");
    const { splices, end: total } = await findSplices(reference.track, reference.start, signal);
    if (signal?.aborted) throw abortError();

    file = lazyFileTarget(partPath);
    output = new mb.Output({ format: new mb.Mp4OutputFormat(), target: file.target });
    for (const copy of copies) {
      const isVideo = copy.track.type === "video";
      copy.source = isVideo ? new mb.EncodedVideoPacketSource(copy.track.codec) : new mb.EncodedAudioPacketSource(copy.track.codec);
      const meta = { languageCode: lang3(copy.track.languageCode) };
      if (isVideo) output.addVideoTrack(copy.source, meta);
      else output.addAudioTrack(copy.source, meta);
    }
    const subSources = subs.map(({ sub, vtt }) => {
      const source = new mb.TextSubtitleSource("webvtt");
      output.addSubtitleTrack(source, { languageCode: lang3(sub.lang), ...(sub.title ? { name: String(sub.title) } : {}) });
      return { source, vtt };
    });

    await output.start();
    for (const { source, vtt } of subSources) {
      await source.add(vtt);
      source.close();
    }

    let lastPercent;
    const report = (outTimeSec, end) => {
      if (typeof onProgress !== "function") return;
      const percent = end ? 100 : total > 0 ? Math.max(0, Math.min(99, Math.floor((outTimeSec / total) * 100))) : null;
      if (percent === lastPercent) return;
      lastPercent = percent;
      try {
        onProgress({ percent, outTimeSec, speed: null, bitrate: null, end });
      } catch {}
    };

    let videoPackets = 0;
    let audioPackets = 0;
    let durationSec = 0;
    await Promise.all(
      copies.map(async (copy) => {
        const shift = shifter(copy === reference, splices, copy.start);
        const decoderConfig = await copy.track.getDecoderConfig();
        let first = true;
        for await (const packet of new mb.EncodedPacketSink(copy.track).packets()) {
          if (signal?.aborted) throw abortError();
          const { timestamp, duration } = shift(packet);
          if (first && packet.type !== "key") continue; // the muxer needs a key packet first; these can't be decoded
          await copy.source.add(packet.clone({ timestamp, duration }), first ? { decoderConfig } : undefined);
          first = false;
          if (copy.track.type === "video") videoPackets++;
          else audioPackets++;
          durationSec = Math.max(durationSec, timestamp + duration);
          if (copy === reference) report(timestamp, false);
        }
        copy.source.close();
      }),
    );
    if (signal?.aborted) throw abortError();
    await output.finalize();
    await file.close();
    if (signal?.aborted) throw abortError();
    await fs.promises.rename(partPath, outputPath);
    report(durationSec, true);
    return { durationSec, videoPackets, audioPackets };
  } catch (err) {
    if (output) await output.cancel().catch(() => {});
    if (file) {
      await file.close().catch(() => {});
      await fs.promises.rm(partPath, { force: true }).catch(() => {});
    }
    throw signal?.aborted ? abortError() : err;
  } finally {
    for (const input of inputs) input.dispose();
  }
}

module.exports = { jsRemux, probeDuration, toWebVtt };
