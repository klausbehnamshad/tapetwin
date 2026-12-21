# Synthetic interviews

These two invented German conversations exercise the editor and exports. The WAV and the matching `.diar2.json` form the inputs bound by each reference journal. The shorter recording includes overlapping speech and a speaker change inside one sentence. In the longer recording the speaker says April twice, while the initial transcript says März. The separate date fragments yield no date in the metadata check. Joining them yields 1976-03-04. Correcting the month then yields 1976-04-04. The third März stays protected.

## Audio license and sources

The following recordings and their individual clips are distributed under [GPL-3.0-or-later](../../LICENSES/GPL-3.0-or-later.txt). The TapeTwin code is licensed under [Apache-2.0](../../LICENSE). See [NOTICE](../../NOTICE).

| Recording | WAV | MP3 | M4A |
| --- | --- | --- | --- |
| Short, 15 s | [synth.wav](synth.wav) | [synth.mp3](synth.mp3) | [synth.m4a](synth.m4a) |
| Extended, 24 s | [extended.wav](extended.wav) | [extended.mp3](extended.mp3) | [extended.m4a](extended.m4a) |

The TapeTwin contributors generated the audio with [eSpeak NG 1.52.0](https://github.com/espeak-ng/espeak-ng/tree/1.52.0) by the eSpeak and eSpeak NG contributors, commit [4870adfa25b1a32b4361592f1be8a40337c58d6c](https://github.com/espeak-ng/espeak-ng/tree/4870adfa25b1a32b4361592f1be8a40337c58d6c). The interviewer uses `de+m3` and the interviewee uses `de+f2`. The distribution includes the [upstream license](https://github.com/espeak-ng/espeak-ng/blob/4870adfa25b1a32b4361592f1be8a40337c58d6c/COPYING).

The [source manifest](clips/clips.json) records the exact input text and settings, placement, PCM hashes, WAV hashes, encoder version and compressed file hashes. Each clip below is a separate source file.

| Clip | Voice | Spoken text |
| --- | --- | --- |
| [clips/synth-01.wav](clips/synth-01.wav) | `de+m3` | Wo stand der alte Bahnhof? |
| [clips/synth-02.wav](clips/synth-02.wav) | `de+f2` | Am Fluss. |
| [clips/synth-03.wav](clips/synth-03.wav) | `de+m3` | War das vor dem Umbau? |
| [clips/synth-04.wav](clips/synth-04.wav) | `de+f2` | Ja. |
| [clips/synth-05.wav](clips/synth-05.wav) | `de+f2` | Henrike Wallbrunn |
| [clips/synth-06.wav](clips/synth-06.wav) | `de+f2` | hat sehr sehr früh dort gearbeitet. |
| [clips/synth-07.wav](clips/synth-07.wav) | `de+f2` | Im Winter |
| [clips/synth-08.wav](clips/synth-08.wav) | `de+m3` | Mhm. |
| [clips/synth-09.wav](clips/synth-09.wav) | `de+f2` | hat |
| [clips/synth-10.wav](clips/synth-10.wav) | `de+f2` | Henrike Wallbrunn |
| [clips/synth-11.wav](clips/synth-11.wav) | `de+f2` | Fahrkarten verkauft. |
| [clips/synth-12.wav](clips/synth-12.wav) | `de+m3` | Danke. |
| [clips/extended-01.wav](clips/extended-01.wav) | `de+m3` | Wann begann der Umbau? |
| [clips/extended-02.wav](clips/extended-02.wav) | `de+f2` | Am vierten |
| [clips/extended-03.wav](clips/extended-03.wav) | `de+f2` | April |
| [clips/extended-04.wav](clips/extended-04.wav) | `de+f2` | neunzehnhundertsechsundsiebzig. |
| [clips/extended-05.wav](clips/extended-05.wav) | `de+f2` | Im |
| [clips/extended-06.wav](clips/extended-06.wav) | `de+f2` | April |
| [clips/extended-07.wav](clips/extended-07.wav) | `de+f2` | traf ich Frau |
| [clips/extended-08.wav](clips/extended-08.wav) | `de+f2` | Henrike Wallbrunn. |
| [clips/extended-09.wav](clips/extended-09.wav) | `de+m3` | Wer betreute den Bahnhof? |
| [clips/extended-10.wav](clips/extended-10.wav) | `de+f2` | Henrike Wallbrunn |
| [clips/extended-11.wav](clips/extended-11.wav) | `de+f2` | war dort. |
| [clips/extended-12.wav](clips/extended-12.wav) | `de+f2` | Und der |
| [clips/extended-13.wav](clips/extended-13.wav) | `de+f2` | März |
| [clips/extended-14.wav](clips/extended-14.wav) | `de+f2` | blieb kalt. |
| [clips/extended-15.wav](clips/extended-15.wav) | `de+f2` | Im Win |

## Reproduction

Set `H` to the absolute path of this checkout. Only Node.js is needed to reconstruct the two WAV files from the committed clips and manifest. Choose a fresh directory outside `fixtures/`. The commands refuse to overwrite existing files.

```sh
OUT="$(mktemp -d)"
node "$H/tools/make-fixture.mjs" --assemble --out "$OUT"
cmp "$OUT/synth.wav" "$H/fixtures/synth/synth.wav"
cmp "$OUT/extended.wav" "$H/fixtures/synth/extended.wav"
```

The clips contain mono signed 16-bit little-endian PCM at 16,000 Hz. The assembler adds samples at zero-based `start` positions, leaving every uncovered sample at zero. Only the short interjection “Mhm.” and “hat” overlap. Each name and each spoken month has a separate clip with at least 200 ms of digital silence on both sides.

For optional synthesis, install eSpeak NG and ffmpeg. Each text is passed as one argument to `espeak-ng --stdout -D -v VOICE -s SPEED -p PITCH -a AMPLITUDE -g GAP`. The deterministic mode is enabled. ffmpeg resamples the stream to the clip format, then Node trims only exact zero samples from the two edges. Different versions or platforms may yield different samples. The command writes individual WAV clips to the chosen directory and prints a comparison with the manifest.

```sh
node "$H/tools/make-fixture.mjs" --synthesize --out "$OUT/clips"
for name in synth extended; do
  ffmpeg -v error -n -nostdin -i "$OUT/$name.wav" -ar 48000 -c:a libmp3lame -b:a 128k "$OUT/$name.mp3"
  ffmpeg -v error -n -nostdin -i "$OUT/$name.wav" -ar 48000 -c:a aac -b:a 128k "$OUT/$name.m4a"
done
npm --prefix "$H" run check:fixtures
```

The compressed files are encoded once from the assembled WAV with ffmpeg 8.1.1. Only assembly from committed PCM promises byte identity. The check verifies the committed hashes and decodes each compressed file to mono at 16 kHz. Length difference and best offset must each be within 100 ms. Normalized cross-correlation must reach 0.95.

## Timing and reference data

Clip ranges use an inclusive start sample and an exclusive end. The fields `first` and `last` are inclusive, zero-based indices in `words`. Split the spoken text on whitespace. Each word's weight is its count of Unicode letters and digits, using the spoken spelling even for “vierten” and the year. Place an internal boundary at the start sample plus the clip length times the cumulative weight fraction, rounded to the nearest millisecond. Round the first start down and the last end up to milliseconds. Sentence and turn bounds enclose their members. These are estimated timings.

The reference journals and seals come from [make-fixture.mjs](../../tools/make-fixture.mjs). After `npm ci`, run it once with no arguments and once with `--extended` to compare the checked-in bytes. The expected states and format examples were edited by hand independently of replay and the export adapters.
