# King Ledley

Status: audio quality scored by its faults, 2026-12-31 (build 5). Proved by `cargo test -p ledley`, `packages/ledley` and
`apps/ledley` (vitest) and `tests/ledley` (Chromium). The owner has not yet heard it on real recordings.

A second application beside Michael Dawson: it builds stems out of hundreds or thousands of
recordings of the same pieces. MIDI is the reference by which recordings are recognised, lined up,
sorted, processed and summed. Source: the owner's plan and answers of 2026-12-30, cited here as
"plan" and "answer N", and the notes on the first build of the same day, cited as "revision". Notes of 2026-12-31
are cited as "major", and the word on audio quality of the same day as "quality".

## Where it lives
- `crates/ledley` (engine), `crates/ledley-wasm` (its boundary), `packages/ledley` (session,
  sorting, song time, plans, engine calls) and `apps/ledley` (window, workers, one-file build, local script).
- It uses Michael Dawson's `dsp-core` and `modules` crates and its WAV and MP3 code as they are.
  Keys and chords come from `@md/project`, cursors and the trackpad's reading from
  `packages/ui/src/deck`. Nothing of Michael Dawson's was changed.
- `pnpm build:ledley`, `pnpm serve:ledley` (port 4183), `pnpm e2e:ledley`.
- The local script's worker keeps a copy of the app for when the script is not running, and answers before that
  copy is kept: Chromium 159 never shows a page over 2 MB otherwise. The start scripts open `/start`, which
  puts this worker in the place of one from builds 1 to 4 and goes on to the app.

## Songs
- A session holds songs, and a song holds parts: MIDI tracks, each a single line, polyphonic,
  chords or percussion (plan 1). The kind is guessed on import and can be changed.
- Parts lie on one timeline as on the Deck. Notes opens a part on the grammar of the Pitch window
  (answer 20): move, stretch, cents, just intonation over a tonic, and glides with Bézier
  handles. "View other parts" fades the others in behind. A plain synthesizer plays it. Velocity
  decides nothing and is not shown (revision).
- **Time** (revision): the ruler counts bars or minutes and seconds; tempo, signature, swing of the
  grid and key; and a lane of chords, typed, dragged, stretched, or read from a part. A typed tempo
  moves the notes with the bars, so recordings are read again. The magnet follows the signature's
  own beats: eighths in 7/8.
- **Moving a MIDI file** (revision): a drag on the timeline moves it by beats, ⇧ only that part, ⌘
  without the magnet; arrows and a typed start do the same. Recordings, splice lines and takes follow
  without being read again. The chord lane and the backing track stay.

- **Quantize** (second revision): Q brings notes to the grid as it swings, ⇧Q halfway: the chosen
  notes, all of the part open in Notes, or every part of the song. Straight notes swing when the grid
  does: which line a note belongs to is told by the swing it was written with. Two notes never take
  one line, and none passes one that stays. Recordings are then analysed again.
- **Groove** (second revision): the song follows its lead tracks' leads, in order. Where the
  first is silent for more than a beat the next tells the time, brought to the first one's feel.
  Unless chosen, the largest percussion part leads; none is the MIDI's own time. The grid, the
  chords, the notes and the synthesizer then lie where the leads play. The notes stay as written in
  the session, so the groove can always be taken away or changed without reading anything again.

## Sort
- Recordings are read where they are, never copied or changed. WAV and AIFF are read by the workers;
  FLAC, MP3, M4A, OGG and Opus by the browser.
- **Match.** Pitch classes and rises are compared with every part at every place, then read note by
  note: heard or not, early or late, cents off, level. A recording below the fit set in Sort is
  without a part (0.50; true matches in the tests lie at 0.62 to 0.97, wrong ones at most 0.46).
- **Places** (revision): a recording of some of a part's notes lies where it fits best. Where it fits
  several places, whole bars apart, it is flagged; a click moves it, ⇧-click or Copy to all lays it at
  more, never over itself. Places count from the part's first note.
- **Split by notes** (plan 2.3, answer 4): only the upper or lower halves of chords, one stretch of
  the song, or some of the drums. More than 10 % of the part's recordings, and at least two.
- **Split by name** (plan 2.4, answer 6): a bank in English, Norwegian, Swedish, Danish, German,
  French and Spanish with abbreviations, compounds and misspellings. Small groups join their family.
- **Tiers** (plan 2.5, answers 7 and 8): 5, 10, 15, 15, 15 and 40 % within each part. The score is
  audio 50, timing 25 and pitch 25 (percussion: audio 65, timing 35), and the sliders change it.
- **To check** (answers 3 and 9): too clean a floor, evenly spaced spectral peaks, a potential AI voice
  (quality), a near tie between two parts, or several places that fit. Shown as a red flag, its reasons
  under the pointer and on the chosen row (revision), and in full under the table. Nothing is left out by
  itself.

## Audio quality
Faults are scored, never merits (quality): loud, bright and dense earn nothing. The score starts at 1 and
each fault takes its share of what the others left, so one bad fault pulls a file far down. The
worst is named in Sort, and the line under the table tells all of the chosen one, with what each took.

| Fault | How it is found | Takes at most |
| --- | --- | --- |
| Clipped | Waves whose tops are flat at one ceiling, in each channel before mixing and at the file's own sample rate, compressed files too. Also when the file was turned down, equalized or made an MP3 later. A limiter's peaks end at one height too, but keep their shape. | 90 % |
| Fizzy highs | Noise between the harmonics of held notes, and all there is, from 9 to 15.5 kHz, against the sound below 5 kHz. Noise from 5 to 9 kHz only adds to it, so distorted guitars are left alone (quality). What the rests hold is taken off. | 90 % |
| Noisy rests | The steady floor where the part rests, K-weighted, under the playing: none from 56 dB, all at 18. What still falls 200 ms on is a tail, not a floor. | 90 % |
| Cut off at … kHz | A fall of 20 dB or more within a few hundred hertz, under 20.2 kHz, after which nothing comes back. Below 10 kHz it takes more, 35 dB at 4, for voices and loudspeakers end steeply by themselves. What lies between the harmonics must be cut there too, by 15 dB: over the last harmonic of a whistle, an organ or a bell there is simply nothing. Less where there is hardly anything under it. | 85 % |
| Squashed | Peaks over level, more than 3 dB less than the part's median. | 40 % |
| Drop-outs | Holes and clicks inside held notes, by the minute. Least, for they drown in a sum (quality). | 25 % |

- Fizz is judged among the part's own recordings, because a violin's bow and a singer's breath are noise as
  well: free up to 9 dB over the cleaner ones, more where they differ much by nature, 22 dB at most.
- A part that never rests hides its floor: the part's median stands in for it.
- Weighed on clean recordings of 17 real instruments, each with 39 kinds of damage; 22 singers with 13;
  576 stems of 144 finished songs; and 48 made-up tones with nothing between their harmonics. No clean one
  counted as clipped, but a saxophone by 0.01 of 1. No instrument and no tone counted as cut off; the singers
  and songs did, rightly, for their files end at 17 kHz. Two things that are told poorly: fizz on a voice,
  unless it is strong, since singers differ by 20 dB themselves; and fizz on percussion, which is not
  measured, since cymbals are noise.
- Recordings read by an earlier version are out of date until Analyse is pressed.

## Splicer
- **Two fingers scroll the view, both ways** (major). ⌘ zooms in time, ⌥ in height, ⇧ is gain. A mouse
  wheel zooms in time. Nothing is drawn, no fader and no lane, before there is audio for it.
- A part made a lead opens as one channel over its MIDI (revision). M or a double-click sets a
  splice line, which is dragged, and removed by a double-click. A click highlights a stretch, ⇧ adds.
  ↑ and ↓ go through tier 1 in the highlighted stretches, or the one under the playhead; ⌥ ↑ and ⌥ ↓
  through the other tiers, tier 2 first (answer 10). Highlighted stretches go round.
- **Loudness** (revision): every take is brought to −23 LUFS within its stretch, by at most 9 dB, from
  400 ms blocks with the gate of the integrated measure; so takes match each other and their
  neighbours. The gain set by two fingers, the pill or keys (−24 to +12 dB) comes on top, and the
  finished lead is held under −1 dBFS.
- **Crossfades** are 10 ms unless dragged at a line's foot, linear and centred on the line.
- **Magic crossfade** (major): Michael Dawson's, over 700 ms or what there is room for, made from the
  finished takes. Pitch, Phase and Blend can be turned off, and the slide capped (5 ms). Where the takes
  hold no note in common it says so and changes nothing. One that can no longer be made after a change
  is a plain 10 ms cut, and says so.
- **Listening** (revision): a backing track, two faders and three EQ bands each. They never reach a
  stem, and the backing track holds to neither MIDI nor lines (major). The backing track stays where it is on the computer; only its name is in the session.
- Takes are rendered to the end of step six before they are comped (answer 12). The result is the
  lead composite: the lead unless another is chosen, with a box of its own in Export.

## Chain
In order, each with a switch, settings for all, and settings for one part:
1. **Low cut**, a semitone below the part's lowest note; percussion 20 Hz.
2. **Top roll-off** (quality), only on recordings whose highs end at a wall under 19 kHz: three high shelves
   that only cut lead down to it. Half an octave under the wall they take 2 to 6 dB, at the wall about 15,
   above it 24 (Depth, 6 to 48).
3. **Noise editor**, Michael Dawson's, taught by the recording's own pauses. Skipped without pauses.
4. **Pitch**, the Pitch guide on single lines: pivot in every tier (major), one mode for all. Chords and polyphony only dip, note by note. Every note is looked for where this recording plays
   it, not where the MIDI has it (second revision), and so are the noise editor's pauses.
5. **Quantize**, phrase by phrase (hits one by one), to where the song's groove has its
   notes (answer 13, second revision). Steps 7 and 8 find them there. A lead that is one recording
   keeps its own time; the takes of a comp follow the comp.
6. **Smart-rider** on single lines (answer 12).
7. **Match lead**: 3 to 10 bells that only cut, gliding every 10 ms, toward the Bark
   spectrum of the lead sent to it. The aim is a spread of ±4 dB; freedom from artifacts comes first (answer 14).
8. **Phase**: each phrase moves up to ±8 ms, percussion ±2 ms (answer 15).
9. **Gate** (major), after everything that moves the sound: open from each MIDI note, or from where the
   player came in early, to its end; opened over 20 ms before it in an S-shaped curve; falling over
   500 ms into rests of 300 ms or more. Hits ring out.
10. **Level** between steps and at the end: −23 LUFS with a soft limiter.

**Leads have their own chains** (major): the same steps one to six, on their own settings, auto-wow as
before, and neither match, phase nor gate. **Side-chain** (major): each part is matched to its own lead,
another part's, or nobody's. Toward another part's lead only the spectrum is matched, not the phase. Two
parts may be matched to each other's leads.

## Export
- **Cut what the lead uses from its part** (major, on from the start): a phrase used in a part's lead is
  silent in that recording where the part is summed, with 10 ms ramps centred on the lines. It counts for
  leads put together in the splicer, and for single ones whose box is ticked. With longer crossfades in
  the lead the ramps stay 10 ms, as asked, so lead and rest overlap a little there.
- **Preview** (major): any stem, summed exactly as it would be written, heard and measured before Export.
  It is marked when something changed since. The files differ from it only by the format's rounding.
- **Names** (major): each stem's name can be typed. It belongs to what the stem is made of.
- Every song has its own matrix (revision): parts down, tiers across, leads beside them.
  **All ticked boxes become one stem**, without the rest. Split by part and Split by tier make
  several. Export writes the song shown; Export all songs appears when others have ticks.
- A lead that is also one of the ticked files is summed once, in the middle.
- Every stem is levelled again to its target (−18 LUFS, −1 dBTP), whatever is ticked (answer 16).
- Stems of a song start at its first sample and are equally long: the last note and four seconds.
- Mono, or stereo with two dials (revision): how many files leave the middle (70 %), and the variation
  (0.1; 0.01 to 1, its dial logarithmic) that each file's number from −1 to 1 is raised to: 0.01 is
  hard left, centre and right, 1 an even spread. Numbers are drawn once for the song (answer 18), in
  an order that keeps both sides about balanced. Draw again gives others. Leads stay centred.
- Files without a part make one stem of their own, only levelled (answer 17).

## Decided on the way
- **Potential AI voice** (quality; answer 3 had left it out) is a flag and touches no score. NISQA-TTS and
  DNSMOS listen to files named as voices, or on tracks named so. Neither was made for this, and their own
  scores tell nothing about singers, so both were taught further on real and made singing. The flag goes
  up when their mean passes a threshold, and never for a file whose highs end below 6 kHz: real singers
  through a telephone fooled them. `crates/ledley/voice/README.md` tells how they were taught, how often
  they are right, and that NISQA's part may not be used commercially.
- One sample rate, 48 kHz. Recordings are read as a mono sum.
- Renders are named by everything that shapes them, engine included, so an old one is never used
  after a change. They are kept as 24-bit mono in the browser's storage and can be freed at any time.
- Sessions are kept in the browser as you work, and saved to a `.ledley` file on request.
- A mark, a take, a note and a setting are each one named undo step.
- An export never writes over a file: the same boxes exported again get a number after the name.
- A recording sent to another part and back returns to what the matching had found, without being read again.
- While a lead track's own notes are edited by hand the last groove stays in view, and nothing is
  rendered until its recordings are read on them. Quantized anew, a lead has no groove until then.
- One hit unlike the same place a beat before and after moves nothing; a swing that comes back does.
- The Coda stands where Michael Dawson has the Dal Segno (answer 19). Background #1C1D22.

- In a near tie between two tracks (0.03) the file's name decides: two tracks with the same chords fit alike.
- One or two hits say nothing about where a recording belongs.
- The session still stores parts as `categories` and leads as `masters`, so that earlier sessions open.
- The Guide is Michael Dawson's in form: H cards by the pointer or the focus, ⇧H Help and FAQ, ? all keys.
  A test fails when a control has no card.
- "Don't show audio before audio is added" (major) was read as the splicer's lanes and faders.

## Gaps
- An even shaker fits on every sixteenth, so its place can be some beats off: it is flagged, not solved.
- The test bundle is made up: General MIDI instruments and synthetic singers.
- A recording must play at the MIDI's tempo: its place is matched, not its speed. Drift within it is
  corrected phrase by phrase up to the furthest move.
- A start more than 85 ms from its note (percussion 60 ms) is not read. A hard swing played over
  straight MIDI needs the swing typed and Q first, then Analyse.
- The Grid chosen is not kept on reload.
- With a groove and the magnet off, a chord or a single part dragged in the lanes can land a few
  milliseconds beside the pointer, and a copied note keeps its heard length, not its written one.
- The Pitch guide moves sound by at most 50 ms, so a long phrase that is far off is only partly tuned.
- Chords are never retuned, only dipped.
- Phase never flips polarity.
- A part that was moved has its files rendered again, though only their place changed.
- Highlighted stretches that do not touch are gone round with what lies between them.
- A tempo that changes along the song can be read from MIDI and typed as a mean, not drawn.
- The engine has no golden test yet; adding one needs the owner's word.
- Potential AI voice misses two in three AI voices of kinds it never met, some kinds nearly always, and
  flags one real singer in twenty. Suno and Udio are untried. The owner's own recordings, once marked as
  the one or the other, could teach it more (`crates/ledley/voice/teach.py`).
- Nothing has been tried on real recordings. The thresholds for fit, splits and hints come from
  generated ones and are the first thing to adjust.
