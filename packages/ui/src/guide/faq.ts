// The Help and FAQ window's articles (owner's notes, 2026-12-19: "Add a window with an elaborate
// FAQ and a search bar. Put real effort into making this"). Each article answers one question a
// person asks while working, in the app's own words: what to do, step by step, the keys, and what
// to try when it refuses. `guide` names the Guide entries it explains, so H's card can point to
// it and ⇧H opens it from the card. Everything here describes the app as built; what is not built
// is said so, never promised.

import { TERMS } from "./terms.ts";

export interface FaqArticle {
  readonly id: string;
  readonly topic: string;
  readonly q: string;
  /** The answer, a paragraph each. */
  readonly a: readonly string[];
  readonly steps?: readonly string[];
  readonly keys?: readonly string[];
  /** Words people search with that the text may not use. */
  readonly tags?: readonly string[];
  /** The Guide entries this article explains. */
  readonly guide?: readonly string[];
  readonly see?: readonly string[];
}

export const FAQ_TOPICS = ["Getting started", "Words MD uses", "Editing on the Deck", "Timing and the grid", "Swapping and sets", "Crossfades", "Effects on clips and sets", "Pitch guide", "Mixing on the Desk", "Pan+ and binaural", "Automation", "Listening and the master", "Recording", "Projects and files", "Troubleshooting", "Help, keys and fixes"] as const;

const ARTICLES: readonly FaqArticle[] = [
  // Getting started
  {
    id: "start",
    topic: "Getting started",
    q: "Where do I start?",
    a: [
      "Michael Dawson has three rooms: the Deck, where clips are edited on a timeline; the Desk, where channels are mixed; and Automation, where lanes record how controls move over time. The project is the same in all three; @ steps through them.",
      "Bring audio in with Import audio (or drop files on the timeline). Each file is copied into the Audio Library once and placed on a new channel at bar 1, after two bars of pre-roll. The original file is never changed.",
      "There is one smart tool and no tool palette: what a drag does depends on where the pointer is on a clip. The hint line under the timeline always says what a drag there would do, and H shows a card for anything you point at.",
    ],
    steps: ["Click Import audio and pick one or more files.", "Press Space to play, Space again to stop.", "Point at a clip and read the hint line, then drag.", "Press H whenever you are unsure what something does."],
    keys: ["Space play or stop", "@ next room", "H the Guide", "⇧H this window", "? every key"],
    tags: ["begin", "new", "first", "tutorial", "how to use", "basics", "overview"],
    guide: ["rooms", "import", "timeline"],
    see: ["smart-tool", "guide", "projects"],
  },
  {
    id: "smart-tool",
    topic: "Getting started",
    q: "How does the one smart tool know what I want to do?",
    a: [
      "The zone under the pointer decides the drag. On a clip: the upper half selects it (dragging there highlights an area across channels), the lower half moves it, the very edge trims it, the square at a top corner makes a fade, and the line across the middle near the top is the clip's gain. Where two clips meet, the bottom of the seam is the crossfade zone.",
      "The pointer's shape and the hint line change with the zone, so you can always see what will happen before you press. Modifiers work the same everywhere: ⌘ turns the magnet off, ⇧ keeps the time (or adds to a selection), ⌥ copies (or fine-tunes a control), and holding A arms automation.",
    ],
    keys: ["⌘ magnet off while dragging", "⇧ keep the time", "⌥ copy", "hold A arm automation"],
    tags: ["tool", "cursor", "pointer", "zones", "palette", "modifier", "drag"],
    guide: ["zone:select", "zone:grab", "zone:trim", "zone:fade", "zone:gain", "zone:xfade", "deck-hint"],
    see: ["trim", "fades", "move-copy"],
  },
  {
    id: "undo",
    topic: "Getting started",
    q: "How do I undo something, or take back one change but keep the later ones?",
    a: [
      "Every action is one named undo step: ⌘Z takes it back and the Undo button names it. ⇧⌘Z or ⌘Y does it again. A whole drag is one step, however long it was.",
      "Y opens History, which lists every step by channel. There a single step can be switched off without undoing the ones after it, for example a fade you made ten edits ago.",
      "When something is refused, nothing changes: the status line says why in plain words, outlined in red, and there is nothing to undo.",
    ],
    keys: ["⌘Z undo", "⇧⌘Z or ⌘Y redo", "Y History"],
    tags: ["mistake", "revert", "back", "history", "redo"],
    guide: ["undo", "redo", "history", "status"],
  },
  // Editing on the Deck
  {
    id: "trim",
    topic: "Editing on the Deck",
    q: "How do I shorten or lengthen a clip without moving it?",
    a: [
      "Point at the clip's left or right edge, below the fade corner, until the pointer turns into the trim arrows and the hint line says Clip edge. Drag inwards to shorten, outwards to bring back recording that was trimmed off. The audio stays exactly in time; only the edge moves.",
      "The trim reaches a few pixels either side of the edge, so it is hard to miss. With the magnet on the edge lands on the grid; hold ⌘ to place it freely. If a trim leaves the clip overlapping its neighbour, a small card asks how they should meet: edge to edge, a crossfade, or a magic crossfade.",
    ],
    keys: ["⌘ magnet off while trimming"],
    tags: ["cut", "length", "edge", "shorten", "extend", "resize", "crop"],
    guide: ["zone:trim", "seam-chip"],
    see: ["fades", "split"],
  },
  {
    id: "fades",
    topic: "Editing on the Deck",
    q: "How do I fade a clip, or a whole set, in or out?",
    a: [
      "Each top corner of a clip holds a small square: drag it inwards to make a fade and set its length. Once a fade exists it has three parts: its inner end sets the length, its outer end can be pulled outwards (the clip grows) or inwards (the fade starts later, with silence before it), and its ramp slides the whole fade.",
      "Fades are shaped so the level never jumps, and they stay off the grid. While you drag, the hint line shows where the fade starts and ends in milliseconds.",
      "On a set in tier 2 or above, the fade applies at the set's edges, to every clip it touches, so a set fades as one.",
    ],
    tags: ["fade in", "fade out", "ramp", "volume", "set fade"],
    guide: ["zone:fade"],
    see: ["sets", "crossfade"],
  },
  {
    id: "move-copy",
    topic: "Editing on the Deck",
    q: "How do I move or copy clips, or a part of them?",
    a: [
      "Drag a clip's lower half to move it in time or onto another channel; hold ⌥ to copy instead, ⇧ to keep its time while changing channel, and ⌘ to move freely without the magnet. A clip near another snaps its edge to the other clip's edge.",
      "To move only a stretch, highlight it first (drag across the upper half), then drag the highlight's lower half: the clips are cut exactly at the area's edges and that stretch moves as one step.",
      "⌘C, ⌘X and ⌘V copy, cut and paste. ⌘V pastes by the playhead on the selected channel; ⇧⌘V pastes in place. ⌘D duplicates right after itself.",
    ],
    keys: ["⌥ copy", "⇧ keep time", "⌘C / ⌘X / ⌘V", "⇧⌘V paste in place", "⌘D duplicate"],
    tags: ["drag", "duplicate", "paste", "clipboard", "relocate"],
    guide: ["zone:grab", "zone:area-grab"],
    see: ["split", "smart-tool"],
  },
  {
    id: "split",
    topic: "Editing on the Deck",
    q: "How do I split a clip, delete part of it, or join pieces back?",
    a: [
      "Select the clip and put the playhead inside it: Split on the context strip cuts it in two there, and so does C. With an area highlighted, it makes that audio a clip of its own instead. Zoom in for finer grid lines, down to thirty-seconds: the highlight and the playhead hold to the lines you see.",
      "Delete or Backspace removes the selected clips, or the highlighted area (leaving a gap). ⇧⌘X is a ripple cut: it takes the highlighted beats out of every channel and moves later material and the grid up.",
      "⌘J merges the selected pieces of one recording back into one clip.",
    ],
    keys: ["C split", "Delete remove", "⇧⌘X ripple cut", "⌘J merge"],
    tags: ["cut", "razor", "divide", "remove", "ripple", "join", "glue", "merge"],
    guide: ["context-strip"],
    see: ["move-copy"],
  },
  {
    id: "nudge-trim-mark",
    topic: "Editing on the Deck",
    q: "How do I nudge a clip, trim it to the playhead, or mark an area by ear?",
    a: [
      "⌥← and ⌥→ nudge the selected clips one grid step: the first of them lands on the next eighth line that way. Hold ⌘ as well (the magnet off) to nudge by 1 ms. Each press is one step in History, and the status line says how far it went.",
      "Select one clip and put the playhead inside it: Trim start here and Trim end here on the context strip move that edge to the playhead. The audio stays in time, as when you drag the edge.",
      "To mark an area you can hear but not see, click the channel's name, then press , where the area should start and . where it should end, while the song plays or not. A bracket on the ruler shows the start until you press . (the mark lands where you heard it).",
      "To close a gap, select the clip and press [ to pull it up against the previous clip, or ] against the next one. They meet exactly, without a crossfade.",
    ],
    keys: ["⌥← ⌥→ nudge", "⌥⌘← ⌥⌘→ 1 ms", ", start", ". end", "[ ] meet the previous or next clip"],
    tags: ["nudge", "shift", "move", "trim", "playhead", "mark", "in", "out", "ear", "range", "return"],
    guide: ["context-strip"],
    see: ["split"],
  },
  {
    id: "highlight",
    topic: "Editing on the Deck",
    q: "Why does my highlight stop at the end of the audio?",
    a: [
      "A highlight drawn past the end of a clip is trimmed to the audio inside the clip, so an effect or a split never asks for audio that is not there. Drag the area's edge if you need a different stretch; ⌘A highlights every channel, the whole length.",
    ],
    tags: ["selection", "area", "past the hit", "error"],
    guide: ["zone:area-edge"],
  },
  {
    id: "zoom",
    topic: "Editing on the Deck",
    q: "How do I zoom and scroll, even with no clips?",
    a: [
      "+ and − zoom, 0 fits the session, and ⌘ with the wheel zooms around the pointer. The wheel scrolls; ⇧ with the wheel scrolls sideways. The slider under the timeline scrolls, and the zoom buttons beside it do the same as the keys.",
      "The timeline reaches 30 seconds past the last clip, and at least two minutes even in an empty project, so you can zoom and scroll both ways before anything is imported.",
    ],
    keys: ["+ / − zoom", "0 fit", "⌘ + wheel zoom at the pointer", "⇧ + wheel scroll sideways"],
    tags: ["view", "scroll", "navigate", "fit", "empty"],
    guide: ["deck-zoom", "deck-scroll"],
  },
  {
    id: "play-from",
    topic: "Editing on the Deck",
    q: "Where does playback start from?",
    a: [
      "From the playhead. Any click on a timeline puts it there, on a clip, on empty space, on the ruler or in a module's window, and if the song is playing it goes on from the click.",
      "Space plays on from where you paused. ⌘Space goes back to where you last clicked, which is what you want when you listen to one spot again and again. ⌥Space plays only one second from there, to check an edit, and ⌃Space plays at half speed, an octave down, to hear what somebody played.",
      "With a clip or an area highlighted on the Deck, Space plays it round and round until you press Space again. Click the clip again, or click inside the area, and nothing is highlighted: Space then follows the timeline.",
      "A Mac uses ⌘Space for Spotlight and sometimes ⌃Space for switching keyboards, and then the browser never sees them. ⇧Space does the same as ⌘Space. For ⌃Space, turn the shortcut off in System Settings, Keyboard, Keyboard Shortcuts, Input Sources.",
    ],
    keys: ["Space play on, or stop", "⌘Space or ⇧Space from the last click", "⌥Space one second", "⌃Space half speed", "Esc stop"],
    tags: ["playhead", "start", "transport", "resume", "click to play"],
    guide: ["play", "zone:ruler"],
  },
  {
    id: "colours",
    topic: "Editing on the Deck",
    q: "Can I give a channel its own colour?",
    a: [
      "Yes. On the Desk, click the small round swatch beside a channel's name and pick one of the eight named colours. One step, so ⌘Z takes it back. Colour is never the only cue: every channel also carries its name, and the swatch names its colour for screen readers.",
    ],
    guide: ["strip-colour"],
    tags: ["color", "colour", "hue", "label"],
  },
  // Timing
  {
    id: "grid",
    topic: "Timing and the grid",
    q: "How do I make the grid follow my drums?",
    a: [
      "Select the drum clips (or the drum channel) and press ⌥K, or click Grid to beat. It listens to them, finds the beats they play, tempo changes and all, and lines the grid up with them in one step. The magnet, Snap, Quantize and the click then follow the band. The tempo and swing lanes show how the time moves.",
      "Beats it was unsure of are marked with an amber ?: N jumps to the next one. Reset grid returns to a straight grid.",
      "To pin one beat by hand, highlight a hit and press K (⌘K for a subdivision, with a card to say which note it is).",
    ],
    keys: ["⌥K grid to beat", "N next doubtful beat", "K pin a beat to a hit", "⌘K a subdivision"],
    tags: ["tempo", "bpm", "beat detection", "click", "metronome", "tempo map"],
    guide: ["grid-bar", "lane-tempo", "k-card"],
    see: ["snap"],
  },
  {
    id: "snap",
    topic: "Timing and the grid",
    q: "How do I fix timing: snap, quantize or line up with the band?",
    a: [
      "Hold G with clips selected to see where their hit lands on the grid; release to apply, Esc cancels. ⇧G and ⌥G snap to the earlier or later line. With part of a clip highlighted, G makes its strongest hit the clip's anchor first.",
      "Q quantizes each note onto the grid (⇧Q halfway) without stretching anything. T syncs the selected clip's channel with the band; ⇧T only the selected clips or stretch; ⌥T lets you tap along with Space, first with the band and then with the part.",
    ],
    keys: ["hold G snap", "⇧G / ⌥G earlier / later line", "Q / ⇧Q quantize", "T / ⇧T / ⌥T sync"],
    tags: ["quantise", "align", "tighten", "groove", "timing", "tap"],
    guide: ["tap-strip"],
    see: ["grid"],
  },
  {
    id: "lanes",
    topic: "Timing and the grid",
    q: "What are the lanes above the channels?",
    a: [
      "Tempo, time signature, swing, key, chords and melody: slim until you click one, then open to edit. A click elsewhere or Esc closes them again.",
      "The chord lane takes typed chords (C Am | F G7), one bar each, or a MIDI file. The melody lane holds a melody from a MIDI file or drawn by hand; the Pitch guide follows it.",
    ],
    tags: ["tempo lane", "key", "time signature", "chords", "melody", "swing"],
    guide: ["lane-meter", "lane-swing", "lane-key"],
    see: ["melody-lane", "chords-midi"],
  },
  {
    id: "chords-midi",
    topic: "Timing and the grid",
    q: "How do I fill the chord lane, and change a chord's length?",
    a: [
      "Open the chord lane and click an empty stretch (or + at the left), then type chords from that bar: C Am | F G7. Import a MIDI file to fill the lane from its notes, named in the song's key.",
      "A chord block's start and end drag like a clip's edges. Click a chord to pick it, Enter or double-click retypes it, Delete takes it off.",
    ],
    keys: ["Enter retype", "Delete remove", "← → step between chords"],
    tags: ["harmony", "chord names", "midi import", "progression"],
    guide: ["chord-lane"],
  },
  // Takes
  {
    id: "takes",
    topic: "Swapping and sets",
    q: "How do I swap a clip for another take?",
    a: [
      "Highlight the part you want to replace (double-click a clip for all of it) and press ↓ or ↑. The same moment from another file goes in, and what goes in is an ordinary clip: trim it, move it, crossfade it. A run of presses is one ⌘Z.",
      "It lands in time because every audio file remembers where it belongs in the song. The first clip you make from a file sets that, where you leave it; Sync… in the Library sets it by hand. Two files recorded to the same song therefore line up without any work.",
      "The files filed under this channel in the Library come first, then the other channels' files, then everything else. File the recordings that belong together under one channel and the right one is usually a press or two away.",
      "Rendering an effect also makes a new file, with the same place in the song, so ↑ ↓ swaps between the treated and the untreated clip.",
    ],
    keys: ["↓ ↑ swap in the next or previous file", "Double-click highlights a whole clip"],
    tags: ["take", "takes", "comp", "comping", "alternative", "playlist", "best take", "swap", "replace"],
    guide: ["library-channels", "sync-window"],
    see: ["fx"],
  },
  {
    id: "sets",
    topic: "Swapping and sets",
    q: "What is a set, and what are the tiers 1 to 9?",
    a: [
      "A set groups clips across channels so they are selected, moved, faded and processed together. ⌘G makes a set of the selected clips (or of the pieces of the highlighted area); ⇧⌘G breaks it.",
      "Tier 1 is every clip on its own. Each tier from 2 to 9 is a different way of cutting the clips into sets; press 1 to 9 to switch. In a tier above 1, clicking a clip picks up its whole set.",
    ],
    keys: ["⌘G make a set", "⇧⌘G break it", "1 … 9 switch tier"],
    tags: ["group", "grouping", "tier", "link clips"],
    guide: ["tier-bar"],
    see: ["fades", "fx"],
  },
  // Crossfades
  {
    id: "crossfade",
    topic: "Crossfades",
    q: "How do I crossfade two clips?",
    a: [
      "Where two clips meet on a channel, point at the bottom of the seam until the crossfade pointer shows, and drag. Drag either way to make it longer or shorter, and to nothing for edge to edge. Nothing else makes a crossfade: a clip moved or trimmed over another covers it. It refuses, in words, when a clip has no more recording to overlap with.",
      "After the drag, the strip How should they meet? offers Edge to edge, Crossfade or ✦ Magic.",
    ],
    tags: ["xfade", "blend", "join", "seam", "overlap"],
    guide: ["zone:xfade", "seam-chip"],
    see: ["mxf"],
  },
  {
    id: "mxf",
    topic: "Crossfades",
    q: "What does the Magic crossfade (MXF) do, and why does it sometimes refuse?",
    a: [
      "MXF joins two clips of the same held sound so the join cannot be heard. Highlight an area on one channel covering the join (or select the first clip) and press ⌥X. It finds the note both share and works in a short lock region around the join: eight periods of that note, at least 60 ms, clear of note starts.",
      "Three steps happen there. Pitch: each clip moves half the difference, gliding on S-curves so both share one pitch inside the region. Phase: the latter clip slides a few milliseconds so the waves rise and fall together, within a cap (5 ms by default). Crossfade: a raised cosine inside the region only. It then measures the result again and shows what is left.",
      "It refuses, and says why, when the clips share no note, when every stretch around the join has a note starting in it, or when the area is too short or holds one clip. The ✦ clip cannot be trimmed or cut; undo it to change the join. Select it and open ✦ How it worked to read each step.",
    ],
    keys: ["⌥X magic crossfade", "⌘Z undo"],
    tags: ["magic", "mxf", "phase", "pitch match", "seamless", "glide", "lock region"],
    guide: ["magic-crossfade", "mxf-card", "chip-magic", "chip-how"],
    see: ["crossfade"],
  },
  // Effects
  {
    id: "fx",
    topic: "Effects on clips and sets",
    q: "How do effects on clips and sets work?",
    a: [
      "Every clip effect is rendered into the audio it is used on: one clip, a set, or a highlighted area (cut at its edges first). Select it, open FX on the context strip and pick an effect: its window opens and you hear it on the selection.",
      "Render writes the processed audio to a new file in the channel's Library folder and puts it in over exactly the selection, with any reverb or echo tail after it. The original stays underneath: ↑ ↓ on the selection switches between them. Nothing stays switched on afterwards, so the same audio can be rendered again as often as you like.",
      "Auto-gain, on unless switched off, keeps what you try and render as loud as the selection was, so an effect never sounds better just because it is louder.",
    ],
    steps: ["Select a clip, a set or highlight an area.", "Click FX on the context strip and choose an effect.", "Set it in its window while listening.", "Click Render, or Discard to leave the audio as it was."],
    tags: ["plugin", "process", "render", "effect", "bounce", "insert"],
    guide: ["fx-card"],
    see: ["takes", "pitch-guide"],
  },
  {
    id: "fx-stale",
    topic: "Effects on clips and sets",
    q: "I split a clip and added an effect: why did I hear an older processed version?",
    a: [
      "That was a fault in an earlier build: an id freed by undo could be given to a new clip, which then found the old clip's render in the cache. Ids are no longer reused after undo, and a file loaded again is matched by its contents, so a split clip only ever plays its own render.",
      "If a render looks out of date, its window shows Hatched (out of date) and renders again 250 ms after the last change.",
    ],
    tags: ["bug", "wrong audio", "old version", "cache", "split", "big mistake"],
    see: ["fx"],
  },
  // Pitch guide
  {
    id: "pitch-guide",
    topic: "Pitch guide",
    q: "How do I tune a voice with the Pitch guide?",
    a: [
      "The Pitch guide pulls a single voice or instrument toward the melody on a melody lane. It is a clip effect: it renders a new clip in the same place, and the original stays one ↑ or ↓ away.",
      "Choose a mode. Auto-Dip makes the voice quieter the further it strays from the melody, which suits stacked voices. Auto-Wow plays each phrase slightly faster or slower so the centre of each note moves toward the melody, never past it, and pays the time back in the pause after it. Pivot decides phrase by phrase: a phrase Auto-Wow can retune with little change in timing is retuned, any other is dipped.",
      "The status line says what it did, for example 3 phrases: 2 with Auto-Wow, 1 with Auto-Dip. Timing moves by up to 3 ms. The roll shows the melody, the voice as sung (dotted where it was skipped) and as corrected in green.",
    ],
    steps: ["Select the vocal clip, open FX and add Pitch.", "Give it a melody: Open MIDI file in its panel, or draw notes in its roll (Draw, then click).", "Press Match melody to audio if the melody sits early or late.", "Pick Auto-Dip, Auto-Wow or Pivot and set the sliders while listening; Melody tone plays the melody under the voice.", "Click a note in the roll to tune it by ear if it sounds better a little off.", "Render."],
    tags: ["autotune", "tuning", "intonation", "vocal", "correct pitch", "retune", "wow", "dip", "pivot"],
    guide: ["pitch", "pitch-controls", "pitch-mode", "pitch-roll", "pitch-lane", "pitch-bar", "pitch-align"],
    see: ["melody-lane", "midi-melody", "melody-bank", "tune-by-ear", "pitch-fine"],
  },
  {
    id: "melody-lane",
    topic: "Pitch guide",
    q: "How do I draw a melody with fine pitch and glides?",
    a: [
      "In the Pitch guide's roll, or on the melody lane (click it to open it). In the roll, Draw adds a note with a click (drag to set its length) and Select adds one with a double-click; on the lane, double-click empty space to draw a note of half a second. Click a note to pick it (⇧ adds more), drag it to move it in time and by semitones, or with ⌥ by cents.",
      "From the keyboard: , and . pick the previous or next note; ↑ ↓ move a semitone, ⇧ 10 cents, ⌥ 1 cent; ← → move 10 ms, ⇧ 100 ms; Delete removes. Fine pitch goes to ±50 cents; past that the note moves into the next key (C4 +60¢ becomes C♯4 −40¢). Notes are named with their fine pitch, like C4 +20¢.",
      "A + appears between two neighbours less than 0.6 s and at least half a semitone apart: click it to add a glide, centred on the gap. Click the glide to pick it, then drag its two round handles to bend it. Delete removes a picked glide.",
    ],
    keys: [", . pick notes", "↑ ↓ semitone, ⇧ 10 ¢, ⌥ 1 ¢", "← → 10 ms, ⇧ 100 ms", "Delete remove", "Esc let go"],
    tags: ["microtonal", "microtonality", "cents", "glissando", "glide", "portamento", "slide", "piano roll", "midi notes"],
    guide: ["lane-melody", "pitch-roll", "pitch-sel"],
    see: ["pitch-guide", "midi-melody"],
  },
  {
    id: "midi-melody",
    topic: "Pitch guide",
    q: "How does a MIDI file become the melody, and can I adjust it?",
    a: [
      "Open MIDI file (in the Pitch guide's panel) or Import puts one melody line on the melody lane: the track most likely to carry the tune (one named for a voice or lead, like Lead vocal or Melody, otherwise the one with the most single-line notes in the middle and upper register), the highest note where notes start together, each note ending where the next begins, notes under 40 ms left out. The pitch bend at a note's start becomes its fine pitch, so a file with microtonal bends keeps them.",
      "For a file with several tracks, Track lists them with how many notes each gives; choosing one puts its line on the lane instead, one step. Every note can then be moved, resized, tuned in cents and joined by glides in the roll or on the lane.",
    ],
    tags: ["midi", "import", "track", "pitch bend", "microtonal", "glissando", "lead"],
    guide: ["pitch-track", "pitch-sel"],
    see: ["melody-lane", "melody-bank"],
  },
  {
    id: "melody-bank",
    topic: "Pitch guide",
    q: "How do I reuse a melody under another clip?",
    a: [
      "Save to bank (in the Pitch guide's panel, with nothing selected) keeps the melody under this clip by name, with its fine pitch and glides. Under another clip, open the bank and press Use: it goes under that clip in place of the notes there and is matched to the voice, one step. What you tuned by ear for a clip is not saved.",
      "The bank is kept in this browser. Export bank file saves it as a file in the Pitch guide's own format; Import bank file adds the melodies from one, leaving out those already there.",
    ],
    tags: ["template", "reuse", "save melody", "bank", "export"],
    guide: ["pitch-bank"],
    see: ["pitch-guide"],
  },
  {
    id: "tune-by-ear",
    topic: "Pitch guide",
    q: "What is Tune by ear?",
    a: [
      "Sometimes the melody is right but this voice sounds better a little off it: a blue note, a bright lead. Click the note in the Pitch guide's roll and move Tune by ear up to 50 cents either way. It changes this clip only; the melody lane stays as it is.",
      "[ and ] nudge the picked note by 1 cent, ⇧ by 5. The line beside the slider says how the note was sung and what the last render made of it. Reset takes the trim away.",
    ],
    keys: ["[ ] nudge 1 ¢", "⇧[ ⇧] nudge 5 ¢"],
    tags: ["trim", "detune", "per clip", "nudge cents"],
    guide: ["pitch-trim"],
  },
  {
    id: "pitch-fine",
    topic: "Pitch guide",
    q: "What do the Pitch guide's Fine tuning settings do?",
    a: [
      "Ignore gaps under: a voice this close to the melody is left alone by Auto-Dip. Full effect from: the gap at which Auto-Dip reaches its full depth. Largest timing shift: how far Auto-Wow may move a note in time; past it, part of the correction is held back and the status line says so. Pause that ends a phrase: a silence this long starts a new phrase, where timing is paid back. Leave alone within: Auto-Wow does not move a note this close. Largest correction: past it Auto-Wow does less and less, and past twice it nothing. Any octave counts as in tune: a voice an octave from the melody is judged against the nearest octave.",
      "Quiet passages, creaky voice and unsteady readings are skipped automatically. Not built yet: the spectral Keep timing exactly engine and the formant control.",
    ],
    tags: ["settings", "advanced", "threshold", "phrase", "timing shift"],
    guide: ["pitch-fine", "pitch-speed", "pitch-intensity", "pitch-pivot"],
  },
  // Desk
  {
    id: "desk",
    topic: "Mixing on the Desk",
    q: "How is the Desk laid out?",
    a: [
      "Channels on the left, then the master, group buses and auxes. Each strip has its modules (tiles), its Send and Pan+, then its fader. ← → select the strip before or after, ↑ ↓ move the selected fader 1 dB (⌥ 0.1 dB), 0 sets 0 dB, M and S mute and solo.",
      "Drag a strip by its name to move it among its kind (⌥ ← → with the strip focused does the same). With many strips the Desk scrolls sideways, with the wheel too.",
    ],
    keys: ["← → select strip", "↑ ↓ fader 1 dB", "0 fader to 0 dB", "M / S mute / solo", "U Utility", "N new channel"],
    tags: ["mixer", "strips", "faders", "reorder", "drag and drop", "scroll"],
    guide: ["add-channel", "add-group", "add-aux", "remove-strip", "output", "strip-drag"],
    see: ["modules", "groups"],
  },
  {
    id: "modules",
    topic: "Mixing on the Desk",
    q: "How do I add EQ, compression or saturation to a channel, group or aux?",
    a: [
      "Click the + slot on any strip (channel, group bus or aux) and pick EQ, Compressor, Smart-rider or Saturation. Click a tile to open its window; ⌥-click bypasses it; drag it to reorder the chain; ⌥-drag onto another strip copies its settings.",
      "The EQ draws its curve over an analyser: double-click to add a point, drag to move it, scroll to change its width. The Compressor shows input along the bottom and output up the side: drag the round handle sideways for the threshold and up or down for the ratio, the squares for the knee and the teal square for the gate.",
      "Auto-gain on EQ and Compressor keeps the output as loud as the input, so you judge the sound, not the level.",
    ],
    keys: ["⌥-click bypass", "Delete remove", "⌥-drag copy settings", "⌘C / ⌘V settings"],
    tags: ["eq", "equaliser", "equalizer", "compressor", "saturation", "insert", "plugin", "dynamics", "bezier"],
    guide: ["tile:eq", "tile:comp", "tile:sat", "eq-graph", "comp-transfer", "auto-gain", "add-menu"],
  },
  {
    id: "groups",
    topic: "Mixing on the Desk",
    q: "How do group buses and auxes work?",
    a: [
      "A group bus sums channels: send a channel to it from its → M button and it goes through the group's own modules to the master. Muting or soloing the group mutes or solos everything it sums. If the group is panned (or placed binaurally), its pan overrides the channels' own, so the whole group sits where you put it.",
      "An aux is fed by channels' Send tiles; its reverb is rendered rather than run live. Send compensation can correct a channel's level and tone for what its send adds.",
    ],
    tags: ["bus", "subgroup", "submix", "aux", "send", "reverb bus", "return"],
    guide: ["add-group", "add-aux", "output", "tile:send", "send-comp"],
    see: ["pan"],
  },
  // Pan+
  {
    id: "pan",
    topic: "Pan+ and binaural",
    q: "How do Pan+, its matrix and binaural placement work?",
    a: [
      "Pan+ places a channel. Its matrix has six cells: a mono or stereo source, in the Mono, Stereo or Binaural format. The channel's own row is live, the cell in use is marked and opens below with only the settings that count there. Clicking a cell in the row switches the project's format (1 2 3 do the same).",
      "In Binaural, choose whether a mono source stays in the middle of the head or is placed binaurally, and whether a stereo source keeps its left and right or is placed around the head. Placed, the channel has an angle, height and distance.",
      "Spread is no longer tied so that 120° means side only: at its widest it gives an even balance of mid and side.",
    ],
    keys: ["1 2 3 switch format"],
    tags: ["panning", "3d", "hrtf", "spatial", "width", "spread", "mid side", "matrix"],
    guide: ["tile:pan", "pan-matrix", "pan-choice"],
    see: ["binaural-auto", "groups"],
  },
  // Automation
  {
    id: "automation",
    topic: "Automation",
    q: "How do I automate a fader, a pan or a send?",
    a: [
      "Ride it live: hold A and click a fader, a pan or a send on the Desk, play, and move it. Return keeps the ride, Esc discards it.",
      "Or draw it in the Automation room: click adds a point (held to the grid's eighths), drag moves a point, drag on empty space picks the points it covers, Delete removes them. Each change is one step. On the Deck, the Lanes toggle shows a channel's lanes beneath its row.",
    ],
    keys: ["hold A + click arm", "Return keep ride", "Esc discard", "Delete remove points"],
    tags: ["envelope", "ride", "write", "lane", "volume automation"],
    guide: ["lane", "lanes-toggle"],
    see: ["binaural-auto"],
  },
  {
    id: "binaural-auto",
    topic: "Automation",
    q: "Where is binaural movement automated?",
    a: [
      "In the Automation room, add the lane Binaural position for the channel. It draws the angle as a solid line, the height dashed and the distance dotted. Click to add a point at the time and angle under the pointer, drag a point to move it, and use the keys on a focused point. Each change is one named step.",
    ],
    tags: ["binaural automation", "motion", "angle", "height", "distance", "surround"],
    guide: ["auto-binaural"],
    see: ["pan", "automation"],
  },
  // Listening
  {
    id: "monitoring",
    topic: "Listening and the master",
    q: "What do Mix Cubes, NS10s, Bedroom, Kitchen and Stairwell do?",
    a: [
      "They change what you listen through, never the mix or an export. Flat is the mix as it is. Mix Cubes and NS10s are speaker curves: the Cube a small full-range box with little below 90 Hz and a forward middle; the NS10 a sealed near-field with less bass, forward mids and a harsh top.",
      "Bedroom, Kitchen and Stairwell rebuild a room on headphones: in Stereo, crossfeed (each side to the far ear, slightly later and duller), then the room's reverb (0.3, 0.7 and 3 seconds) and its bass resonances. The figures are typical estimates, not measurements of any product.",
      "The choice is kept in this browser and is not an undo step. Check the middle on Mix Cubes, how it survives a real space on a room, then go back to Flat.",
    ],
    keys: ["← → next setup"],
    tags: ["monitor", "speakers", "headphones", "room", "reference", "ns10", "auratone", "crossfeed"],
    guide: ["monitor", "monitor-setups", "monitor-display"],
  },
  {
    id: "master",
    topic: "Listening and the master",
    q: "What happens on the master, and what does Export bounce?",
    a: [
      "The master is the final sum: Master EQ, Master Compressor, Maximizer and Master Metrics render over the whole song in the background, and until the render is ready the mix plays without them (the strip says so).",
      "Format chooses Mono, Stereo or Binaural: what you hear and what Export bounces. Export renders the mix, or the highlighted area, to a WAV file and reports its loudness and true peak. The listening setups are never in an export.",
    ],
    tags: ["mastering", "bounce", "wav", "loudness", "lufs", "true peak", "limiter"],
    guide: ["master", "master-format", "master-link", "export"],
    see: ["monitoring"],
  },
  // Recording
  {
    id: "record",
    topic: "Recording",
    q: "How do I record or punch in?",
    a: [
      "Arm a channel with its R button; the first arm asks for the input, with the browser's speech processing switched off. Highlight the stretch and press ⇧R to punch in over it. The recording is a new audio file and an ordinary clip, which you can move, trim and crossfade; what was there before is one ↑ or ↓ away.",
      "The Record panel shows the interface that opened, which inputs are recorded, the input levels and the measured round trip.",
    ],
    keys: ["⇧R punch in"],
    tags: ["microphone", "input", "arm", "punch", "overdub", "latency"],
    guide: ["record-arm", "audio-input"],
    see: ["takes"],
  },
  // Projects
  {
    id: "projects",
    topic: "Projects and files",
    q: "How do I save, open or start a project?",
    a: [
      "Click Projects (or press ⌘O) for every project in the workspace with its versions; opening one saves the current project first, so nothing is lost. ⌘S saves the open version, ⇧⌘S saves a new version with a note, ⌘N starts a new project.",
      "Delete beside a project moves it, with all its versions, to Deleted at the bottom of the list, where Put back returns it. Delete for good empties Deleted and cannot be undone.",
      "A few seconds after each change the project is autosaved; after a crash, reopening offers it back.",
      "The project file holds recipes (what was done), never audio. The audio lives once in the Audio Library and is never changed; renders are a cache that can always be made again.",
    ],
    keys: ["⌘O Projects", "⌘S save", "⇧⌘S new version", "⌘N new project"],
    tags: ["save", "open", "load", "version", "autosave", "file", "new project", "delete", "remove"],
    guide: ["project", "projects-button", "projects-panel", "workspace"],
    see: ["library"],
  },
  {
    id: "library",
    topic: "Projects and files",
    q: "How does the Audio Library work, and what happens when I delete a file?",
    a: [
      "I opens the Library. Each channel has a folder with its name and colour: the files on the channel, and those ready to swap in there with ↑ ↓. Add files puts files in the open folder without making a channel or a clip; drag a file onto the Deck to place all of it, or onto a channel's folder to file it there. The Library lists files, not clips: click a file's uses to see the clips that play it.",
      "Delete moves a file to Deleted (refused while a clip still plays it); Put back returns it. Each upload is matched by its contents, so after deleting files a new upload always brings in the file you picked.",
    ],
    keys: ["I open or close", "↑ ↓ pick", "Enter place", "Delete delete"],
    tags: ["files", "audio pool", "browser", "import", "deleted", "upload"],
    guide: ["library", "import"],
  },
  {
    id: "workspace",
    topic: "Projects and files",
    q: "Where are my files kept? Does it go online?",
    a: [
      "Never online: Michael Dawson is one HTML file that runs offline and never touches a network. Until you choose a workspace folder, everything stays in the browser's private storage. Choose a folder to keep the Audio Library, projects, renders and notes on your disk.",
    ],
    tags: ["offline", "privacy", "storage", "folder", "disk", "internet"],
    guide: ["workspace"],
  },
  // Help
  {
    id: "guide",
    topic: "Help, keys and fixes",
    q: "How do I find out what a control does?",
    a: [
      "Press H (or F1) and point at anything: a card next to the pointer names it, says what it does and lists its keys. It works on the keyboard focus too. Nothing is clicked or changed while you read. On the timeline the card follows the smart tool's zone, so it describes exactly the drag you would make.",
      "When the card has more to say, it names an article here: press ⇧H to open it. ? opens the list of every key, with a search field.",
    ],
    keys: ["H or F1 the Guide", "⇧H this window", "? every key", "Esc close"],
    tags: ["help", "manual", "documentation", "tooltip", "explain", "faq"],
    guide: ["guide-bar", "help-button", "faq"],
    see: ["start"],
  },
  {
    id: "refusals",
    topic: "Help, keys and fixes",
    q: "Something was refused in red. What now?",
    a: [
      "A refusal always says why and changes nothing, so there is nothing to undo. Read the status line: it names what is missing (no audio to overlap, notes too close, a value out of range). Fix that and try again. Every refusal also goes to the status pill at the top.",
      "If a refusal keeps coming back after you changed what it named, write a note with ⌥⌘N: it is saved with where you were.",
    ],
    tags: ["error", "red", "refused", "can't", "cannot", "not working", "problem"],
    guide: ["status", "notes"],
  },
  {
    id: "timeline-error",
    topic: "Help, keys and fixes",
    q: "\"1.1 already falls on that hit\" stays after I reset the timeline",
    a: [
      "That was a fault in an earlier build: K's marker kept its old message after Reset grid. The marker now clears when the grid is reset, so the message only appears while it is true.",
    ],
    tags: ["k", "pin beat", "already falls", "stuck message", "reset grid"],
    guide: ["grid-bar", "k-card"],
  },
];

/** Troubleshooting (owner's list for version 8: "Add a comprehensive troubleshooting guide in
 *  the FAQ"). Each answer leads with the likely cause, then what to check in order. */
const TROUBLE: readonly FaqArticle[] = [
  {
    id: "ts-no-sound",
    topic: "Troubleshooting",
    q: "I press Space and hear nothing",
    a: [
      "Most often the browser is still waiting for a first click: it lets no page make sound until you have clicked in it. Click anywhere in Michael Dawson, then press Space again.",
      "If the playhead moves but there is no sound, check in this order: your computer's output device and volume; a soloed strip elsewhere (an S lit on any strip means only soloed strips play); muted strips (M); the master fader; and whether the clips are where the playhead is. The status line names any device problem in words.",
    ],
    steps: ["Click once in the app, then press Space.", "Look for a lit S on any strip in the Desk and press it off.", "Check the master fader is not at −∞.", "Check your computer's sound output is the device you are listening on."],
    keys: ["Space play or stop", "S, M on the selected strip"],
    tags: ["silent", "silence", "no audio", "nothing plays", "mute", "cannot hear", "sound"],
    see: ["ts-device", "ts-solo"],
  },
  {
    id: "ts-dropouts",
    topic: "Troubleshooting",
    q: "Playback drops out or crackles",
    a: [
      "A dropout means the computer could not make the next block of sound in time. The status bar counts them (Dropouts: N), and the status line says so in words each time; nothing in the project changes.",
      "Renders in progress share the computer with playback. Let hatched parts finish, close other tabs and programs, and if it persists use Settings › Clear cache, which drops every render and makes only what the project uses. Bluetooth headphones add their own gaps: try wired ones.",
    ],
    steps: ["Wait for hatched parts to turn solid.", "Close other tabs and heavy programs.", "Settings › Clear cache.", "Use a wired output instead of Bluetooth."],
    tags: ["dropout", "glitch", "crackle", "stutter", "clicks", "underrun", "xrun", "cpu", "pops"],
    guide: ["dropouts"],
    see: ["ts-hatched"],
  },
  {
    id: "ts-hatched",
    topic: "Troubleshooting",
    q: "A part stays hatched and never finishes",
    a: [
      "Hatched means its render is out of date and a new one is being made. It normally clears within seconds. If it does not, the status line says why: a setting the module cannot render, a missing impulse file, or the renderer having stopped.",
      "If the renderer stopped, Michael Dawson starts a new one and makes every render again by itself. If a part still stays hatched, Settings › Clear cache drops every render and starts over from the recipes; nothing in the project is lost.",
    ],
    steps: ["Read the status line for a reason.", "Wait a few seconds: long songs take longer.", "Settings › Clear cache."],
    tags: ["stripes", "striped", "stuck", "rendering", "out of date", "never ready", "draft"],
    guide: ["clear-cache"],
    see: ["term-hatched", "term-paths"],
  },
  {
    id: "ts-device",
    topic: "Troubleshooting",
    q: "My interface was unplugged, or the sample rate changed",
    a: [
      "Playback stops at once and the status line says which: the output went away, the input went away, or the device's rate changed. The project is kept and nothing in it changed; a recording under way is kept up to the moment the input went.",
      "Plug the interface back in, or choose another output in your computer's sound settings, then press Space. For a rate change, set the device back to the project's rate (shown in the message); a project never changes its own rate.",
    ],
    steps: ["Reconnect the interface.", "Set its sample rate to the project's rate in your computer's sound settings.", "Press Space; for recording, arm the channel again with R."],
    tags: ["interface", "unplugged", "disconnected", "usb", "sample rate", "44.1", "48", "device", "audio interface"],
    see: ["ts-no-sound"],
  },
  {
    id: "ts-missing-audio",
    topic: "Troubleshooting",
    q: "A project opened with silent clips: audio is missing",
    a: [
      "A project holds recipes and finds its audio in the Audio Library by each file's fingerprint, not by its name. If a file was deleted or the workspace folder changed, the status line says how many are missing and those clips stay silent; nothing else is affected.",
      "Choose the workspace folder that holds the project's Audio Library (Folder on the top bar), or import the original files again: a file with the same content is found by its fingerprint whatever it is called, and the clips sound again.",
    ],
    steps: ["Check Folder on the top bar is the workspace you used.", "Import the original files again; renamed is fine.", "Reopen the project."],
    tags: ["missing", "offline", "silent clips", "lost files", "relink", "not found", "moved"],
    guide: ["workspace", "import"],
    see: ["term-recipe", "term-library"],
  },
  {
    id: "ts-save",
    topic: "Troubleshooting",
    q: "Saving fails, or the disk is full",
    a: [
      "The status line says which: the disk is full, or the browser refused to write. Either way everything saved before is kept and the project in front of you is unchanged.",
      "For a full disk, free space (Clear cache in Settings frees the renders) and press ⌘S. For a refusal, choose the workspace folder again from Folder on the top bar, which asks the browser for permission again, then press ⌘S.",
    ],
    steps: ["Read the status line.", "Full: free space, then ⌘S.", "Refused: choose the folder again, then ⌘S."],
    keys: ["⌘S save"],
    tags: ["save", "cannot save", "quota", "disk full", "permission", "write", "storage"],
    guide: ["workspace", "project"],
    see: ["ts-lost-work"],
  },
  {
    id: "ts-lost-work",
    topic: "Troubleshooting",
    q: "I closed the tab or the browser crashed. Is my work gone?",
    a: [
      "No. A few seconds after each change the project is autosaved. When you open it again and the autosave is newer than the saved version, Michael Dawson offers to restore it.",
      "A project never named lives as the last session: Projects › Reopen last session brings it back. New project saves the one before it first.",
    ],
    steps: ["Open Projects (⌘O).", "Open the project; accept the restore offer if shown.", "Or Reopen last session for an unnamed one."],
    keys: ["⌘O Projects"],
    tags: ["crash", "closed", "lost", "recover", "autosave", "restore", "gone"],
    guide: ["projects-button"],
    see: ["ts-save"],
  },
  {
    id: "ts-solo",
    topic: "Troubleshooting",
    q: "Solo plays more, or less, than I expect",
    a: [
      "Soloing keeps the auxes heard, so a soloed vocal keeps its reverb. A soloed channel inside a group bus plays through that group's modules and fader, even when the group is muted, so you hear it as it sits in the mix.",
      "If nothing plays, another strip may be soloed out of view: look along the Desk for a lit S.",
    ],
    keys: ["S solo the selected strip", "M mute it"],
    tags: ["solo", "reverb still", "group muted", "hear only"],
    guide: ["solo", "mute"],
    see: ["term-group-bus", "term-aux-send"],
  },
  {
    id: "ts-ride-not-heard",
    topic: "Troubleshooting",
    q: "My automation does not play back",
    a: [
      "A lane plays its chosen pass. If you rode a control and pressed Esc, the ride was discarded; Return keeps it. In Automation, check the lane has the pass you want chosen.",
      "To change a ride, ride the control again (Touch, Latch or Trim on the context strip while it is armed), or drag its points in Automation.",
    ],
    keys: ["hold A + click arm a control", "Return keep, Esc discard"],
    tags: ["automation", "lane", "ride", "not working", "fader moves back", "envelope"],
    see: ["term-lanes", "term-ride-modes"],
  },
  {
    id: "ts-sidechain",
    topic: "Troubleshooting",
    q: "The sidechain does not duck anything",
    a: [
      "Check the Compressor tile names its key (keyed from …). If not, drag the key channel's strip by its head onto the tile, on the Desk.",
      "If it is keyed but nothing moves, the key may be quieter than the Compressor's threshold, or the key channel muted earlier in the song. Open the Compressor and watch its gain reduction while the key plays.",
    ],
    tags: ["sidechain", "duck", "ducking", "pump", "key", "not working"],
    guide: ["tile:comp"],
    see: ["term-key-sidechain"],
  },
  {
    id: "ts-refused",
    topic: "Troubleshooting",
    q: "An action was refused in red",
    a: [
      "A refusal says why and changes nothing, so there is nothing to undo. The status line names the one thing that is missing or out of range.",
      "Common ones: a module that belongs on another strip (Reverb goes on an aux), a crossfade with no audio either side to overlap, a value outside its range, or a channel that cannot key its own Compressor. Do that one thing and try again.",
    ],
    tags: ["error", "refused", "red", "cannot", "not allowed", "won't"],
    guide: ["status"],
    see: ["term-refusal"],
  },
  {
    id: "ts-loud-export",
    topic: "Troubleshooting",
    q: "My export sounds louder or quieter than playback",
    a: [
      "An export renders exactly the mix you hear on Flat. If it sounds different, you were probably listening through a listening setup other than Flat, or with a reference or B held. Those change only what you hear.",
      "The export report gives the file's loudness and true peak, so you can compare it with the master's meters before sending it on.",
    ],
    tags: ["export", "bounce", "different", "louder", "quieter", "level", "render"],
    guide: ["export"],
    see: ["term-flat"],
  },
  {
    id: "ts-preview",
    topic: "Troubleshooting",
    q: "Clicking a Library file plays nothing",
    a: [
      "A click previews the file from the next beat while the song plays, or at once when it does not. A second click on the same file stops it. If nothing is heard, the browser may still be waiting for a first click on the page, or the output device may be off.",
      "Previews play beside the song, not through any strip, so mutes and solos do not affect them.",
    ],
    keys: ["Click preview", "Double-click place"],
    tags: ["library", "preview", "audition", "click file", "no sound"],
    guide: ["lib-preview"],
    see: ["ts-no-sound"],
  },
  {
    id: "ts-text-small",
    topic: "Troubleshooting",
    q: "The text is too small or hard to read",
    a: [
      "Settings › Text size makes every label larger without zooming the timeline. It is kept for the next visit. Every text colour passes WCAG AA contrast on its background.",
      "If the clips themselves are too small, zoom the timeline instead: + and −, or ⌘ + wheel around the pointer, and E makes the selected channel taller. That changes the timeline, never the text.",
    ],
    tags: ["text", "font", "small", "read", "contrast", "accessibility", "size"],
    guide: ["text-size"],
  },
  {
    id: "ts-latency",
    topic: "Troubleshooting",
    q: "My recordings land late",
    a: [
      "Every interface takes a little time from speaker to input and back: the round trip. Michael Dawson measures it per interface and rate, and places each recording earlier by that much.",
      "If recordings still land late, measure the round trip again in Record, or type the figure your interface reports. A recording you already have is a clip like any other: drag it into place, or nudge it by 1 ms with ⌥⌘← and ⌥⌘→.",
    ],
    tags: ["latency", "late", "delay", "offset", "round trip", "recording"],
    guide: ["audio-input"],
  },
];

/** Every term as an article: lead first, then the body (owner's list for version 8). */
const WORDS: readonly FaqArticle[] = TERMS.map((t) => ({
  id: `term-${t.id}`,
  topic: "Words MD uses",
  q: `What does “${t.term}” mean?`,
  a: [t.lead, ...t.body],
  ...(t.keys.length ? { keys: t.keys } : {}),
  tags: [t.term.toLowerCase(), ...(t.tags ?? [])],
}));

export const FAQ: readonly FaqArticle[] = [...ARTICLES, ...TROUBLE, ...WORDS];

/** Articles that explain a Guide entry, by its key. */
export function faqFor(guideKey: string | null): FaqArticle | null {
  if (!guideKey) return null;
  return FAQ.find((a) => a.guide?.includes(guideKey)) ?? null;
}

const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  autotune: ["pitch", "tune"],
  tune: ["pitch"],
  tuning: ["pitch"],
  loud: ["loudness", "level", "gain"],
  volume: ["level", "gain", "fader"],
  quiet: ["level", "dip"],
  crossfade: ["xfade", "mxf"],
  delete: ["remove"],
  remove: ["delete"],
  colour: ["color"],
  color: ["colour"],
  record: ["recording", "arm", "punch"],
  save: ["project", "version"],
  open: ["project"],
  speaker: ["monitor", "monitoring"],
  speakers: ["monitor", "monitoring"],
  headphones: ["monitoring", "room"],
  glide: ["glissando", "slide"],
  microtonal: ["fine", "cents"],
  eq: ["equaliser", "equalizer"],
  pan: ["panning", "binaural"],
};

const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9♯#+]+/).filter((w) => w.length > 0);

/** The articles that answer a search, best first: every word must be found (in the question,
 *  the tags, the answer or the keys, or as a synonym); the question and tags weigh most. */
export function searchFaq(query: string): FaqArticle[] {
  const q = words(query);
  if (q.length === 0) return [...FAQ];
  const scored: { a: FaqArticle; s: number; i: number }[] = [];
  FAQ.forEach((a, i) => {
    const title = a.q.toLowerCase();
    const tags = (a.tags ?? []).join(" ").toLowerCase();
    const body = [...a.a, ...(a.steps ?? []), ...(a.keys ?? []), a.topic].join(" ").toLowerCase();
    let s = 0;
    for (const w of q) {
      const alts = [w, ...(SYNONYMS[w] ?? [])];
      let best = 0;
      for (const x of alts) {
        const weight = x === w ? 1 : 0.6;
        if (title.includes(x)) best = Math.max(best, 6 * weight);
        else if (tags.includes(x)) best = Math.max(best, 4 * weight);
        else if (body.includes(x)) best = Math.max(best, 1 * weight);
      }
      if (best === 0) return;
      s += best;
    }
    scored.push({ a, s, i });
  });
  return scored.sort((x, y) => y.s - x.s || x.i - y.i).map((x) => x.a);
}
