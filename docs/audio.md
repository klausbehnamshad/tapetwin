# Audio review and protected WAV

A protected transcript can still leave a name audible. Review every proposed interval against the recording before including audio in the ZIP.

## Listening and approval

1. Confirm the text spans that need protection. Each accepted span contributes the earliest start and latest end among its words, extended by 150 ms on each side and clipped to the recording. Overlapping spans form one interval.
2. Select silence or the 1 kHz tone. The waveform shows the original signal with the proposed boundaries. Listen to the **rendered** excerpt and check both edges for audible syllables. Intervals with estimated word times appear first.
3. Adjust the start, end or the entire interval in 10 ms steps. Listen again after each change. Confirm the interval only after playback finishes.
4. Choose audio in the export dialog. The ZIP writer requires at least one interval and confirmation of every current interval for the selected masking method. It renders from the reviewed times. The edited WAV appears under `geschuetzt/` with the chosen neutral identifier.

The original recording remains untouched. Voices and surrounding speech may still identify people. Review the finished audio before sharing. Keep the complete ZIP private because its working files and journal retain original information.

## Timing and replay

Times use seconds. Each `audio_intervall` entry records the covered protection IDs in `spanne`, plus `start`, `ende`, `bestaetigt` and the digest `basis` of the affected sentences. A missing `modus` means silence. A combined interval joins IDs with `+`. The latest adjustment supersedes earlier decisions for those IDs. New overlaps or clipped adjustments require confirmation again. The package checks the current method independently of the preview.

Each output frame covers a half-open time interval. The renderer rounds the start down and the end up to complete frames. It applies the mask to every channel. Silence sets all bytes in those frames to zero. The tone has a peak of −20 dBFS and requires a sample rate of at least 2 kHz. At lower rates, use silence.

## File handling

| Input | Processing |
| --- | --- |
| RIFF/WAVE PCM | Signed 16- or 24-bit little-endian samples. Format tag 1 or WAVE_FORMAT_EXTENSIBLE with the PCM subtype. |
| RIFF/WAVE float | 32-bit little-endian floating point, format tag 3. |
| M4A or MP3 | Up to 30 minutes, subject to browser codec support and available memory. Longer recordings require WAV. |

The WAV path accepts one or two channels. It reads the RIFF and chunk headers, keeps the `fmt ` payload byte for byte and creates a single `data` chunk of the same length. The renderer reuses unedited byte ranges as file slices and generates replacement blocks up to 256 KiB. It pads odd-length chunks to even boundaries. Incomplete trailing frame bytes remain unchanged and the review shows their count. All other chunks are omitted, including `LIST`, `bext` and `iXML`. The review lists their identifiers. The renderer rejects ambiguous or truncated structures, unsigned 8-bit PCM, compressed WAV, RF64 and WAV files larger than 4 GiB.

For compressed inputs, the browser decodes the complete recording into an audio buffer. The output uses the decoded sample rate, channel count and frame count. Each channel sample is multiplied by 32768, rounded with `Math.round` and clamped to −32768 through 32767 before writing interleaved 16-bit PCM. The same masking procedure operates on this PCM. Outside the mask, compare with the browser's decoded and quantized samples. Codec delay and resampling can differ between browsers.

## Reproducible checks

Run the following command with the absolute checkout path and the development dependencies installed. It requires FFmpeg and a Chromium or Chrome installation supported by Playwright.

```sh
npm --prefix /absolute/path/to/tapetwin run check:audio
```

The check uses only synthetic speech. It verifies the source sample ranges against the fixture, independently parses the rendered WAVs, checks unchanged bytes outside the intervals and measures silence and tone over the known name samples on each channel. It also checks a 400 ms timing error, the ZIP approval gate, mode changes, clipping, merging and explicit rejections. For M4A and MP3, it independently decodes each source in the same browser and checks every output sample.

The one-hour test repeats the synthetic speech in a temporary WAV. An isolated Node process reads a file-backed Blob, renders silence and streams the result to disk. The reported duration covers preparation, rendering and writing. Peak RSS covers the whole Node process. The test prints the temporary output path.
