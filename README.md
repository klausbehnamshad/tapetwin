# TapeTwin

[Deutsch](README.de.md)

TapeTwin helps oral historians and digital humanities researchers check a transcript against the recording, correct it and protect sensitive passages in text and audio.

![English review screen with the waveform, two speaker flags, highlighted names and transcript marks](docs/img/review.png)

## What it does

- Navigate flagged passages, listen at different speeds and review the speaker roles.
- Assign speakers, edit text, split sentences and join adjacent contributions by the same speaker.
- Mark pauses, inaudible speech, uncertain words, vocal sounds, events and cuts using a transcription profile.
- Find and replace whole words or phrases while skipping protected passages.
- Find possible names and dates using local rules and an optional name list.
- Replace marked text with numbered labels and mask the corresponding audio with silence or a tone.
- Export TXT, WebVTT, SRT, TEI P5 and QDA text, with an optional protected WAV.
- Resume a review, verify its journal and seal, compare two reviews and see a report of corrections.
- Switch between English and German.

## Input

Open a UTF-8 `NAME.diar2.json` file from a local speech recognition workflow and the corresponding WAV, MP3 or M4A. Both files need the same time origin. Filenames may differ.

The diar2 file groups words into sentences and speaker turns. Each word has timestamps, a speaker assignment and a recognition score that may be unknown. The `hoerliste` array flags passages to check, such as a possible speaker change. See the [file contract](docs/contract.md) and [sample input](fixtures/synth/synth.diar2.json).

## Quick start

If TapeTwin is already running, select **EN** and **Try the sample**. In the 15-second interview, listen for a question after “Am Fluss.” and decide where the speaker changes.

To run it locally, use Node.js 24.12 or newer and npm. Set `H` to the absolute path of this checkout.

```sh
H=/absolute/path/to/tapetwin
npm --prefix "$H" ci
npm --prefix "$H" run build
npm --prefix "$H" run preview -- --host 127.0.0.1
```

Open the local address printed by Vite. For your own interview, use **Choose files** or drop both files onto the page. To reproduce the screenshots in a new session, open [extended.diar2.json](fixtures/synth/extended.diar2.json) and [extended.wav](fixtures/synth/extended.wav), then import the [extended journal](fixtures/synth/extended.journal.jsonl) in **Journal**.

## Review workflow

1. Enter your **Initials** and listen to the opening. Confirm the roles or preview a swap. Check roles even if the review list is empty.
2. Sort the review list by length or time, then select a flag. Nearby flags can share one playback window. Decide each flag separately. Use **Defer** to keep one on the remaining list.
3. Click a word to play from there. Adjust the threshold with **Low score below**. A wavy underline marks a low score, `?` an unknown score and `≈` an estimated time. The strips below the waveform show the speakers in the mixed recording.
4. Choose **Edit** or change the sentence speaker. In the sample, select the speaker change flag, click “War”, choose **Split** and assign the question to the interviewer. Splitting a sentence that overlaps the active flag marks that flag as corrected. For other edits, choose **Mark as corrected**. **Join** previews the next sentence by the same speaker.
5. Under **Marks**, place a mark at the sentence start or after a word. To change a mark, remove it and insert the new one. Choose **Simple** (based on Dresing and Pehl) or **Compact**, or load a [custom JSON profile](schemas/profile.schema.json) based on the [template](src/einfach.json). Profiles control notation in text and captions. TEI and the journal retain the underlying decisions.
6. In **Replace**, check the context and select one or several matches. Searches stay within sentences and skip accepted protections. Undo reverses the whole set.
7. Check remaining flags and the **Report**. It compares the original and corrected words and speakers in confirmed or corrected intervals before masking. Open **Export** to inspect the text. See [Keyboard](#keyboard) for shortcuts.

## Protecting names in text

Pseudonymization is manual. Click the first word, choose **Protect**, select the last word in the same sentence and choose Person, Place, Organization, Date or Other. The preview substitutes a label such as `[Person 1]`.

Review proposed repetitions. Matching requires the same words and case, ignoring surrounding punctuation. Confirm only occurrences that refer to the same person, place or other item. Reject a namesake and mark that occurrence separately to give it another label. **Rejected matches remain visible.** Pending or invalid protections block export.

**Suggestions** uses local rules to flag a capitalized word after *Herr*, *Herrn*, *Frau*, *Dr*, *Prof* or *Doktor* as a possible name. It flags a capitalized word after *in*, *nach*, *aus*, *bei* or *von* in the same sentence as a possible place. It also finds words containing digits and dates such as *4. April 1976*.

You can load a UTF-8 list with one name per line. This list is held in memory for the session and matched case-insensitively. Inspect each candidate before protecting it. Keep the replacement key `NAME.ersetzungen.json` confidential.

## Protecting names in audio

1. Open **Audio review** after resolving text protections. Each accepted span supplies its word times plus 150 ms on each side, clipped to the recording. Overlapping ranges merge. Estimated times appear first.
2. Choose silence or a 1 kHz tone. The waveform shows the original. Select **Listen to result** and listen for remaining syllables and clipped neighboring words. Adjust either boundary or move the interval in 10 ms steps.
3. Listen again after each adjustment. **Confirm interval** becomes available when playback finishes. Changes to text, speakers, structure or protection, including a role swap, clear audio decisions. WAV export stays locked until all current intervals are confirmed for the chosen mode.
4. Include **Protected WAV** in the package. Check the finished recording before sharing.

![Audio review showing three confirmed intervals, mask boundaries on the original waveform and 10 ms controls](docs/img/audio-review.png)

For mono or stereo RIFF/WAVE, TapeTwin accepts 16- or 24-bit PCM and 32-bit float. It processes WAV in blocks, preserves samples outside the intervals byte for byte and strips metadata chunks. It rejects 8-bit PCM, compressed WAV, RF64 and WAV files over 4 GiB.

MP3 and M4A require a browser decoder and are limited to 30 minutes for audio protection. The result is a 16-bit WAV. Outside the intervals the reference is the browser's decoded audio rounded to 16-bit samples. See [audio details](docs/audio.md).

## Outputs

In **Export**, choose a neutral file ID using lowercase letters a to z, digits and hyphens. It also appears in the TEI title. All five text formats are selected by default. **Text only** downloads `transcript.txt` separately.

| Format | Contents |
| --- | --- |
| TXT | Timestamped speaker turns with inline interjections |
| WebVTT | Voice labels and separate cues for interjections, including overlaps |
| SRT | Numbered subtitles with speaker prefixes and inline interjections |
| TEI P5 | Linked speakers, timeline, transcription marks and revision summary |
| QDA text | Speaker codes and turn-end times such as `#00:00:04-2#` |

**Keep the entire `NAME.tapetwin.zip` confidential.** The ZIP is not encrypted. Review individual files before sharing them.

- `geschuetzt/` contains selected protected texts and the optional reviewed WAV.
- `arbeitsfassung/` contains the corrected diar2 file, including source fields, and any requested unprotected text copies.
- The ZIP root contains `NAME.tapetwin.journal.jsonl`, `NAME.tapetwin.seal.json` and `NAME.ersetzungen.json`. Original names and excerpts can appear in the journal and replacement key.

## Journal and verification

The journal header records SHA-256 hashes of the original JSON and audio files. Each decision links to the previous hash. Replay applies the decisions in order to the original transcript. Undo adds a new event. The seal records the row count and final hash. Keep a trusted copy separately to detect a truncated journal. A hash chain alone cannot prove who made an edit.

Use **Journal** to save the journal and seal. **Import** checks both inputs, the chain and replay. Conflicting histories are kept separately and the active one stays open. **Compare with a second review** shows differences in outcomes for the same pair, ignoring initials and edit order. Both histories stay intact.

Run the [verifier](docs/core.md#verification) on the sample after installation.

```sh
F="$H/fixtures/synth"
node "$H/tools/verify.mjs" --journal "$F/synth.journal.jsonl" \
  --diar2 "$F/synth.diar2.json" --audio "$F/synth.wav" \
  --seal "$F/synth.seal.json" --expect "$F/synth.expected.json"
```

For your own review, use the exported journal, both originals and a trusted seal. Omit `--expect` unless you have an independently prepared expected state.

## Privacy and security model

TapeTwin processes the pair locally. The browser loads the app and, if selected, the sample from the host. Reviewing local files makes no network requests. The Content Security Policy restricts connections and media to the same origin and local blob URLs. `check:offline` scans the built app and checks the policy. Browser tests also watch for requests during review.

IndexedDB keeps the journal and seals. Keep both original files yourself. The sample and local files use separate sessions. A Web Lock allows one writing tab per session. A second tab opens read-only. Reopen the files after closing the first tab. To resume at the first remaining flag, reopen the same files in the same browser profile at the same origin (protocol, host and port). Back up the journal and seal before clearing site data. Treat the browser profile as confidential.

## Integration

Serve the contents of `dist/` on a trusted static host, including under a URL prefix. Use HTTPS or localhost with IndexedDB and Web Locks available. No application server is required.

[tool.json](tool.json) describes file types, default selections, confidentiality, schemas and verification tools for integrators. Use the [file contract](docs/contract.md) for handoff. For diar2meta, unpack into a fresh private directory and pass only `arbeitsfassung/NAME.diar2.json` to a fresh output directory. Keep the originals separate.

## Keyboard

Use these shortcuts outside dialogs and input fields. See **Help** for the in-app list.

| Keys | Action |
| --- | --- |
| J / K | Next / previous flag |
| Space / R | Play or pause / replay the window |
| Enter / O | Confirm roles or flag / defer flag |
| 1 to 9 | Assign speaker by menu number |
| E / S | Edit sentence / split before the selected word |
| M / B / F | Marks / join / find and replace |
| P / U / L / A | Three-second pause / inaudible / laughter / cut |
| V / N | Enter an uncertain word / describe an event |
| Ctrl+Z or Cmd+Z | Undo the last decision |

## Limitations

- Exact matches miss variants. Suggestions may miss names or flag unrelated words. Check the whole transcript, including rejected matches.
- Only protected text spans create audio intervals. Estimated timings need listening checks. Voices and surrounding context may still identify people.
- MP3 and M4A protection stops at 30 minutes and depends on codec support and memory. Their waveform overview is limited to 20 minutes and 120 MiB. Use a supported WAV for longer recordings.
- The complete ZIP, including headers and all files, must be smaller than 4,294,967,295 bytes (ZIP32). The WAV input limit is 4 GiB.
- Browser storage can be cleared or evicted. Keep independent backups. Review metrics describe only passages you have confirmed or corrected.
- Import and synchronized playback in MAXQDA and ATLAS.ti have not been tested in either application.

## Development and checks

Install dependencies and build as shown in Quick start before the browser and offline checks. The table lists the tools used for each check. For Chromium, use Playwright's browser, a local Chrome installation on macOS or `CHROMIUM_PATH`. For diar2meta, set `DIAR2META_PYTHON` and `DIAR2META_SCRIPT` to absolute paths in the environment or `.env.local`.

| Requires | Command | Purpose |
| --- | --- | --- |
| Node.js | `npm --prefix "$H" run build` | Type checking and static build |
| Node.js | `npm --prefix "$H" run check:offline` | External addresses in the build and CSP directives |
| Node.js | `npm --prefix "$H" run check:verify-negative` | Rejection of altered journals and inputs |
| Node.js | `npm --prefix "$H" run check:extended` | Extended replay, speech boundaries and failure cases |
| Node.js | `npm --prefix "$H" run check:qda` | QDA grammar, turns and timestamps |
| Chromium | `npm --prefix "$H" run test:e2e` | Review, storage, export and network behavior |
| Chromium | `npm --prefix "$H" run check:vtt` | Browser parsing of WebVTT cues |
| Chromium | `node "$H/tools/screenshots.mjs"` | Regenerate both screenshots from the extended sample |
| ffmpeg | `npm --prefix "$H" run check:fixtures` | Clip hashes, silence, timing and signal similarity |
| ffmpeg | `npm --prefix "$H" run check:srt` | Convert SRT to WebVTT and compare cues |
| ffmpeg + Chromium | `npm --prefix "$H" run check:audio` | Masking, sample preservation and a one-hour WAV render |
| ffmpeg + ffprobe + Chromium + ps | `npm --prefix "$H" run check:long` | Playback, seeking and memory on an hour of synthetic audio |
| Python 3 | `npm --prefix "$H" test` | Unit tests and schema checks |
| Python 3 + Chromium | `npm --prefix "$H" run check:protection` | Synthetic identifiers in protected files and ZIP metadata |
| Python 3 + xmllint | `npm --prefix "$H" run check:tei` | Local RELAX NG validation and reference resolution |
| diar2meta | `npm --prefix "$H" run check:diar2meta` | Speaker counts and date evidence from the working file |

## Sample data

Both German interviews are fictional. The interviewer uses `de+m3` and the interviewee `de+f2` from eSpeak NG 1.52.0. All sample audio, including the clips, is distributed under GPL-3.0-or-later. See [sources, license and reproduction](fixtures/synth/README.md). Node.js can rebuild both WAV files byte for byte from the clips. The expected results were written independently.

## Credits and license

Klaus Behnam Shad directs the project. Claude coordinated the specification. Codex contributed plan review, implementation and tests. The code is licensed under Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). `dist/LICENSES.txt` includes notices for the bundled dependencies and the [sample audio license](LICENSES/GPL-3.0-or-later.txt).
