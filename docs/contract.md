# TapeTwin file contract

Version 0.1.0 uses journal schema 1. [Machine-readable description](../tool.json) · [Journal and replay](core.md)

## Inputs

Use the original UTF-8 `NAME.diar2.json` produced by diar2-merge and one WAV, MP3 or M4A with the same time origin. For each file the SHA-256 covers all bytes. Audio and JSON may have different basenames. The browser reports an unfamiliar tool version and attempts structural validation. An unknown speaker assignment may be null.

| Field | Role |
| --- | --- |
| `tool`, `meta`, `language`, `alignment`, `thresholds` | Source provenance and settings. The opening role check lasts `CHECK_HEAD_S` seconds, default 60, limited to audio duration. |
| `speakers` | Unique acoustic labels and display names. An explicit `Interviewer` identifies the role, otherwise the first record does. |
| `words` | Array in sentence order. Each entry has a numeric index, text, start and end in seconds, sentence index and speaker. Scores may be null. Acoustic labels, overlap, timing source and interjection flags are retained for aligned words. |
| `sentences`, `turns` | Timed speech and membership. Corrections regenerate these projections for downstream readers. |
| `hoerliste` | Ordered review items with `art`, `start` and `end`. Padded intervals use two seconds before and one second after. Overlapping intervals form one playback window. |
| `hoerliste_ausgeblendet` | Original suppressed flags, retained in the working file. |

## Review inputs and decisions

The optional [profile](../schemas/profile.schema.json) is a UTF-8 JSON object. Start from [Einfach](../src/einfach.json), based on Dresing and Pehl. The six required notation fields select fixed signs and placeholders for durations and text. The display name stays in the editor. TXT, QDA, SRT and WebVTT use the selected notation. TEI uses the semantic mark types. Profiles and temporary name lists are session inputs. A UTF-8 name list has one entry per line and can include multiword names. Rules offer candidates for manual protection.

[Editing events](core.md#editing-events-and-state-binding) cover `marke_setzen`, `marke_entfernen`, `satz_verbinden`, `ersetzen` and `audio_intervall`. Each includes the SHA-256 of the affected sentences before the operation in `after.basis`. The journal holds annotations and audio decisions. The working transcript projects joins and replacements. A read-only second review requires both original SHA-256 bindings and a verified replay. The comparison uses outcomes, including linked replacement groups, independently of event order and local IDs.

## Storage

The database `tapetwin-journal` uses a pair key composed of the demo or user namespace, JSON digest and recording digest. A Web Lock limits writes to one tab per key. A strict IndexedDB transaction adds journal rows and updates the active branch seal. The UI advances after the commit. The original media stays outside IndexedDB. A journal can contain sensitive excerpts and filenames. Browser-local data can be cleared or evicted.

A journal import checks canonical bytes, schema, sequence, hashes, both source digests and replay before storage. Divergent tips are retained as separate branches, identified by their final hash. An import alone cannot detect a missing suffix. Compare a separately trusted seal through the verifier.

## Output

`NAME.tapetwin.zip` is a confidential ZIP with four fixed entries, selected text outputs and an optional protected WAV. Text payloads use UTF-8. ZIP comments and entry extra fields are empty. The stem derives from the transcript filename, with path separators and unsafe characters replaced. Keep the source name neutral.

| Entry | Contract |
| --- | --- |
| `arbeitsfassung/NAME.diar2.json` | Editable working transcript, including source extensions, original review evidence and a [correction block](../schemas/correction.schema.json). Its `open` field counts unchecked or deferred hints plus an unreviewed role check. A separate folder preserves the basename expected by diar2meta. |
| `NAME.tapetwin.journal.jsonl` | One [canonical row](../schemas/journal-line.schema.json) per line, header first. |
| `NAME.tapetwin.seal.json` | [Row count and terminal SHA-256](../schemas/seal.schema.json) for the journal. |
| `NAME.ersetzungen.json` | Confidential warning and protection decisions with source words, original values and assigned replacements. |
| `geschuetzt/KENNUNG.txt` | The same UTF-8 text displayed in the preview. Each turn starts with a timestamp to tenths of a second and a generic role. Interjections are inline. |
| `geschuetzt/KENNUNG.srt` | Sequential SubRip cues with millisecond timestamps, speaker prefix and inline bracketed interjections. |
| `geschuetzt/KENNUNG.vtt` | WebVTT with a voice span per cue and a separate cue for each interjection. |
| `geschuetzt/KENNUNG.tei.xml` | TEI P5 speech with linked speakers, timeline and revision summary. |
| `geschuetzt/KENNUNG.qda.txt` | Profile codes and turn-end timestamps as specified below. |
| `geschuetzt/KENNUNG.wav` | Optional [protected recording](audio.md). Each current interval requires confirmation for the selected masking method. |
| `arbeitsfassung/NAME.<format>` | Optional unprotected text in the same selection of formats. Original transcript wording is retained here after editing. |

Choose one or more formats. All five are selected initially. `KENNUNG` matches `^[a-z0-9-]+$` and defaults to `transkript`. It is independent of the source name. It also supplies the TEI title. Working text copies are disabled by default. The separate `transcript.txt` download contains the protected preview.

The protected renderer constructs output from times, role mappings and corrected words. It substitutes accepted spans and omits the original marked tokens. Marks must stay inside one sentence. Numbers are assigned per category. Other exact occurrences require a decision. A damaged span needs another review. Pending or invalid decisions block the ZIP and separate text download. Rejected spans remain literal. The browser never treats the entire ZIP as safe for sharing.

### Shared output view

[Output view schema](../schemas/output-view.schema.json) · [Annotated example](../fixtures/synth/view.json) · [Expected format readings](../fixtures/synth/formats.expected.json)

Every adapter maps a fresh, closed projection to UTF-8 bytes with no BOM. Its fields are a neutral identifier, a role table, counts by action type and ordered turns containing timed sentences. Parts describe words, grouped interjections, protected names or marks. Times are seconds relative to the original recording. Protected name tokens carry a public category, placeholder, boundary punctuation and time range. The role table is generated from role position. `Interviewer` takes precedence over the first listed speaker. Other original names and acoustic labels stay out of this table.

Only resolved words and accepted replacements enter the protected content. A mark attached inside a protected word range is absorbed by that replacement. Elsewhere, the protected renderer also replaces accepted names in descriptive mark text, including capitalization and spacing variants. Joining sentences prompts a new check for protected names across the previous boundary. Original filenames, reviewer IDs, action values, replacement records, profile labels, media metadata and extension fields are excluded. The optional working projection deliberately retains unmasked words. The output adapters are shared.

TXT and QDA use inline interjections. SRT uses `[Role: text]` and the diar2 default seven-second cue limit at word boundaries. VTT emits an individual cue per sentence with a `<v Role>` voice span and separate interjection cues, ordered by start time. A sentence consisting entirely of an interjection contributes only the interjection. Millisecond rounding uses a minimum cue length of one millisecond.

### TEI P5

The header provides a title, role IDs `interviewer`, `befragt` and `sprecher-n`, and a count for each action type in `revisionDesc`. Each `u` points to a participant through `who` and to timeline entries through `start` and `end`. Each distinct boundary is recorded once. Nonzero `when` entries store intervals in seconds relative to `T0`. Overlapping utterances and interjections share this timeline.

| Notation | XML |
| --- | --- |
| `(3)` | `<pause dur="PT3S"/>` |
| `(unv.)` | `<gap reason="unintelligible"/>` |
| `(Wort?)` | `<unclear>Wort</unclear>` |
| `(lacht)` | `<vocal><desc>lacht</desc></vocal>` |
| `(Tür fällt zu)` | `<incident><desc>Tür fällt zu</desc></incident>` |
| `ab/` | `ab<pc type="abbruch">/</pc>` |
| `[Person 1]` | `<name type="person">[Person 1]</name>` |

The [full TEI schema](../schemas/tei/README.md) is pinned locally. The marked example exercises each mapping independently of the editor. Plain text in the transcript is never interpreted as an XML fragment.

### QDA text

UTF-8, no BOM. The default profile uses `I` for Interviewer, `B` for Interviewee and `S3`, `S4` and so on for additional speakers. Each paragraph ends with the turn end rounded to the nearest tenth of a second, ties up. The last paragraph ends in one LF. ABNF uses `SP`, `LF` and `DIGIT` from RFC 5234 and `UTF8-2`, `UTF8-3`, `UTF8-4` from RFC 3629.

```abnf
file      = paragraph *(LF LF paragraph) LF
paragraph = code ":" SP body SP stamp
body      = item *(SP item)
item      = aside / token
aside     = "(" code ":" SP token *(SP token) ")"
token     = 1*(%x21-7E / UTF8-2 / UTF8-3 / UTF8-4)
code      = %x49 / %x42 / (%x53 (%x33-39 / (%x31-39 1*DIGIT)))
stamp     = "#" 2DIGIT ":" ms ":" ms "-" DIGIT "#"
ms        = %x30-35 DIGIT
```

At an item boundary, `(` followed by an ASCII letter, optional ASCII letters or digits and `:` is reserved for an aside. It takes precedence over tokens. Its role must be valid, its parentheses balanced, and the closing parenthesis must end an item. Nested speaker labels are invalid. Ordinary profile marks such as `(3)` remain text. The independent grammar test checks these rules. Import into MAXQDA and ATLAS.ti has not been tested in either application.

## Measurements and limits

The report counts confirmed and corrected flags as decided and reports corrected flags as a subset. Its text metric uses word-level Levenshtein distance between raw and reviewed text divided by reviewed words. Word midpoints must fall in the union of decided flag intervals. Disjoint intervals are aligned separately. The comparison retains punctuation and case, normalizes NFC and excludes protection replacements. The speaker fraction uses aligned pairs. Empty denominators display as unavailable. These values describe edits in reviewed spans.

Supported WAV files use chunked peak scans. Compressed inputs up to 20 minutes and 120 MiB use a downsampled overview. The speaker timeline and native player remain available when the overview is unavailable. Speaker colors annotate one mixed recording.

The optional WAV uses silence or a 1 kHz tone with a peak of −20 dBFS. Accepted text spans yield clipped, merged intervals with 150 ms padding on each side. Audio review shows estimates first and lets the reviewer correct boundaries in 10 ms steps. The application plays the rendered result before enabling confirmation. Changed intervals require another review. The [audio contract](audio.md) defines supported RIFF formats, block processing, removed metadata and MP3/M4A decoding up to 30 minutes. Packaging feeds WAV bytes into a stored ZIP entry in 1 MiB blocks. The complete archive including headers and other entries must fit below the ZIP32 limit of 4,294,967,295 bytes. Keep the original media separately.

## Examples

[Valid schema records](../schemas/valid.json) and [invalid records](../schemas/invalid.json) are exercised by the test suite. [The sample](../fixtures/synth/synth.diar2.json), its [reference journal](../fixtures/synth/synth.journal.jsonl) and the [expected state](../fixtures/synth/synth.expected.json) form a deterministic replay test.

The [extended journal](../fixtures/synth/extended.journal.jsonl) covers every event kind. Run `npm --prefix "$H" run check:extended` for replay and negative cases, then `npm --prefix "$H" run check:audio` for sample checks, rejection cases and the hour-long synthetic render.
