# Review journal and replay contract

TapeTwin keeps the imported diar2 file and audio fixed. The working transcript, review status and protection marks are derived from the original transcript and the journal. Both the browser and the command-line verifier use [the same replay function](../src/core.ts).

## File identity and integrity

The first line has `seq = 0`, `action = "header"`, schema version `1`, tool version `0.1.0`, start time `ts`, `diar2Name`, `audioName`, `diar2Hash` and `audioHash`. File digests are lowercase SHA-256 of the entire original byte streams. A filename is descriptive. Resuming depends on the pair of hashes.

Each row uses canonical UTF-8 JSON with a line feed. Sort object keys recursively by UTF-16 code unit. Preserve array order. Use ECMAScript `JSON.stringify` for strings, booleans, null and finite numbers. Omit whitespace outside strings. A row is hashed before adding its `hash` field. The character between the previous hash and the unsigned row is a single LF. The trailing LF used for file storage is excluded from that calculation.

```text
prev[0] = 64 ASCII zeroes
prev[n] = hash[n-1]
unsigned = canonical(row excluding hash, including prev)
hash = lowercase_hex(SHA256(UTF8(prev + "\n" + unsigned)))
```

The [seal](../schemas/seal.schema.json) contains the total row count `lines`, including the header, and the final `lastHash`. Keep a trusted copy separately to detect truncation or replacement. The hashes provide integrity checks. An actor code is self-declared and the seal is unsigned. Anyone able to change both journal and seal can recompute them.

## Events

The [journal row schema](../schemas/journal-line.schema.json) references the [header](../schemas/header.schema.json) and [action variants](../schemas/action.schema.json). Every decision carries the next contiguous `seq`, `prev`, `hash`, a nonblank `actor`, a timezone-qualified ISO timestamp `ts`, `action`, `target` and `after`. The table shows payload examples. In addition to structural checks, replay requires the referenced objects to exist in the state at that step.

| action | target | after | Effect |
| --- | --- | --- | --- |
| `rolle_geprueft` | `rolle` | `{}` | Confirm roles before reviewing hints. |
| `rollen_getauscht` | `rolle` | `{}` | Swap the first two roles and confirm. |
| `hinweis_entschieden` | `h:2` | `{"status":"deferred"}` | Change exactly one hint. Choices are `confirmed`, `corrected` and `deferred`. |
| `satz_teilen` | `s:1` | `{"word":"w:7","hint":"h:1"}` | Start the right half at this word. An optional overlapping hint is marked corrected. |
| `satz_sprecher` | `s:n3.1` | `{"speaker":"Interviewer"}` | Set the sentence speaker by display name. Embedded interjections retain their speakers. |
| `satz_text` | `s:0` | `{"text":"When?"}` | Replace one sentence and align unchanged words. |
| `schutz_setzen` | `w:13` | `{"end":"w:14","category":"Person"}` | Accept an inclusive, contiguous range in one sentence and propose matching occurrences. |
| `schutz_bestaetigen` | `m:n6.2` | `{}` | Accept this suggestion. Use `all` for all pending suggestions. |
| `schutz_verwerfen` | `m:n6.2` | `{}` | Reject this suggestion, or dismiss an individual invalid mark. `all` rejects pending suggestions. |
| `rueckgaengig` | `seq:7` | `{"seq":7}` | Restore the state immediately before the most recent active decision. Earlier rows remain in the journal. |

## Identity and derived views

Original words, sentences, turns and hints use `w:`, `s:`, `t:` and `h:` followed by their zero-based source array position. Two hints can refer to the same time interval and keep separate IDs. Each starts as `open`. A deferred hint also counts as unfinished. Role review has its own flag and can be completed even when the list is empty.

A new object's ID contains the creating event's sequence number and a one-based local counter. For example, splitting at sequence 3 retains the original ID on the left and assigns `s:n3.1` on the right. Mark IDs use `m:n6.1` and similar values. A turn keeps its ID when its first sentence survives in that turn. A change in the initial grouping can create turn IDs under sequence 0.

Each edit rebuilds the sentence and turn projection. Word-to-sentence links and turn membership refer to the current numeric sentence index. Timing bounds contain every constituent word. Each standalone interjection retains its sentence membership and appears once in its parent turn's interjection list. Short answers form separate turns, including next to a contribution by the same speaker. The working export keeps source extension fields on surviving objects and removes the private IDs. The source review list remains a record of what prompted the review.

Role changes preserve acoustic labels, including `speaker_raw` and the word-level second opinion. For standard roles, the display names are exchanged throughout the working transcript. With custom names and no explicit `Interviewer`, swapping the first two speaker records changes the role inferred from list order while preserving individual names.

Text edits retain matching tokens in order. Exact prefix and suffix matches take precedence. The remaining alignment uses a longest common subsequence. New tokens share the available gap between unchanged neighbors, using the old sentence bounds at either edge. A gap of zero duration gives a boundary estimate. These words have `time_source = "korrektur"`, `timed = false` and `score = null`.

## Protection decisions

The permitted categories are `Person`, `Ort`, `Organisation`, `Datum` and `Sonstiges`. The first accepted selection assigns a numbered replacement, such as `[Person 1]`. Matching is case-sensitive and compares equal-length sequences of words within sentences after removing enclosing punctuation. Punctuation is restored around the replacement. Review each proposed match, reject it or select it separately to assign another identity. Edited sentences are checked for new occurrences. A changed or split range that loses its contiguous word IDs becomes invalid and requires review. Both pending and invalid marks block package creation.

Only the protected text uses these replacements. The editable JSON, journal and replacement key can contain original names and other private details. The [correction block](../schemas/correction.schema.json) records the header, final hash, tool version and number of unfinished decisions.

## Editing events and state binding

Five event kinds carry a mandatory `after.basis`. Before each event, resolve aliases, collect the affected sentence objects from `state.doc.sentences` in document order, and include each affected sentence once. Hash the resulting array, even for one sentence. Use lowercase SHA-256 over the UTF-8 bytes of the same canonical JSON encoding used for journal records. Include internal sentence IDs and current numeric indices. Exclude the journal row, aliases, timing corrections for audio and display profile from the basis. Replay checks the basis before applying the edit. A journal with valid row hashes can still fail this check.

| Event | Target | Other fields inside `after` | Sentences covered by the basis |
| --- | --- | --- | --- |
| `marke_setzen` | `m:<seq>` | `marke`, `typ`, `satz`, `nach_wort`, `zeit`, and type-specific parameters | The anchor sentence |
| `marke_entfernen` | Existing annotation ID | `marke` | The current anchor sentence |
| `satz_verbinden` | ID of the first sentence | `erster`, `zweiter` | All sentences in the inclusive range |
| `ersetzen` | `transkript` | `suche`, `ersatz`, `gross_klein`, `ziele`, `uebersprungen` | Sentences containing selected targets |
| `audio_intervall` | One protected range ID or several joined with `+` | `spanne`, `start`, `ende`, `bestaetigt`, optional `modus` | Sentences containing those accepted protection marks |

### Annotations

An annotation is distinct from a protection mark. Its ID is `m:` followed by the decimal sequence of the event that created it. `nach_wort` is a stable word ID or `null` at sentence start. `zeit` is in seconds. A `pause` has a positive duration in seconds in `dauer`. The `unclear`, `vocal` and `incident` kinds require nonblank `text`. The `cut` and `gap` kinds have no additional payload. The journal stores the semantic annotation. A profile controls the rendered notation.

A surviving anchor follows its word through a split or join. If an edit removes that word, the annotation moves to the nearest preceding surviving original word in the same sentence. If there is none, it moves to the beginning of that sentence. A marker at the beginning of a sentence being joined follows the preceding part of the merged sentence.

### Joining and replacing

Both endpoints of a join must have the same known speaker. A standalone interjection by another speaker may lie between them. The combined sentence uses the left ID, keeps word IDs and maps all absorbed sentence IDs to the surviving ID. Alias chains are flattened. The interjection keeps its own speaker. Undo restores the previous IDs, turns and anchors. Splitting later creates a fresh right-hand ID.

Search compares whole words or phrases within sentences in NFC. `gross_klein = true` selects case-sensitive comparison. Surrounding punctuation can match implicitly and is retained around a nonempty replacement. Matches are non-overlapping in text order. The preview excludes matches touching accepted protection and reports the number in `uebersprungen`.

Each selected target records `satz`, the inclusive word IDs `von` and `bis`, and the exact original word texts joined with a single space in `vorher`. A single event can select targets in many sentences. Replay checks that every target is still a unique, eligible occurrence, with the original wording, correct bounds and matching protected count. Alignment operates separately within each selected range. New word IDs use a single counter per event in source order. A replacement cannot empty a sentence. One undo restores every target.

### Audio decisions

An interval stores start and end in seconds and a boolean confirmation. `modus` accepts `silence` or `tone`. The default is `silence`. Grouping uses distinct protection IDs, for example `m:n6.1+m:n6.2`. A new decision supersedes all previous groups sharing at least one of its IDs. Timing overlap alone does not supersede a decision. Changes to the text, transcript structure, speaker assignment or protection selections clear audio decisions. Undo restores the exact previous decisions.

The [extended reference](../fixtures/synth/extended.expected.json) exercises the additional state alongside the original replay fields.

## Verification

Run the verifier with absolute file paths. `J` is the exported journal and `D` the original diar2 file. Supply the original audio `A` and a trusted seal `S` to check both bindings and completeness. Optional `E` is a separately authored expected state.

```sh
node "$H/tools/verify.mjs" --journal "$J" --diar2 "$D" --audio "$A" --seal "$S" --expect "$E"
```

Each expected object specifies the fields to compare. Arrays require equal length and order. Primitive values must match exactly. Include a nonempty `doc.sentences` array. The [sample reference](../fixtures/synth/synth.expected.json) covers the role flag, all hint statuses, sentence and word identities, speakers, turn membership, an extension field and protection decisions. A failed check exits with code 1 and identifies the check and physical journal line, counted from 1. A final state mismatch refers to the last row.

[Valid examples](../schemas/valid.json) and [invalid examples](../schemas/invalid.json) provide one entry per schema. The `action` array holds independent examples for each variant. Schema checks test structure. The verifier additionally checks hashes, sequencing, bindings, action semantics and optional evidence.
