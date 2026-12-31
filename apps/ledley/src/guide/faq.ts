// Help and FAQ: each article answers one question asked while working, in the app's own words. It
// describes the app as built. `guide` names the cards it goes deeper into.

export interface Article {
  readonly id: string;
  readonly topic: string;
  readonly q: string;
  readonly a: readonly string[];
  readonly steps?: readonly string[];
  readonly keys?: readonly string[];
  /** Words people search with that the text may not use. */
  readonly tags?: readonly string[];
  readonly guide?: readonly string[];
  readonly see?: readonly string[];
}

export const TOPICS = ["Getting started", "Words it uses", "MIDI, time and groove", "Sorting recordings", "The splicer", "Processing", "Stems and export", "Files and sessions", "When something is wrong"] as const;

export const FAQ: readonly Article[] = [
  {
    id: "start", topic: "Getting started", q: "Where do I start?",
    a: ["King Ledley needs two things: the MIDI of the music, and the recordings of it. It finds out by itself which recording plays what, and where. Then you listen, choose, and write stems."],
    steps: ["In Songs, drop the song's MIDI file. Each instrument should have its own track.", "In Sort, add the folder with the recordings and press Analyse.", "Look through To check, and listen to a few of each part.", "Make a lead of the parts that need one, in the splicer.", "In Export, tick boxes, listen to the preview, and write the stems."],
    keys: ["@ next room", "Space play or stop", "H the Guide"], tags: ["begin", "first", "tutorial", "how to", "overview", "workflow"], guide: ["app", "rooms"], see: ["what-midi", "lead", "preview"],
  },
  {
    id: "test-bundle", topic: "Getting started", q: "How do I try it without my own recordings?",
    a: ["Use the test bundle that came with this version. It has the MIDI of two songs, a backing track for each, and many recordings that differ in noise, dynamics, timbre, pitch and timing, singers included.", "Its README lists what each file is and what is wrong with it, so that you can check what King Ledley made of it."],
    steps: ["Unpack the bundle.", "In Songs, add Harbour lights.mid. Make a second song, and add Paper moon.mid to it.", "Add its Recordings folder in Sort, and press Analyse.", "Open the splicer for a singer, and add the backing track there."],
    tags: ["demo", "example", "sample", "trial"], see: ["start"],
  },
  {
    id: "guide", topic: "Getting started", q: "How do I find out what something does?",
    a: ["Press H and point at it, or move the keyboard's focus to it. A card says what it is and which keys belong to it. Press H again to put the Guide away.", "This window answers longer questions. Its search looks through every answer and every card."],
    keys: ["H the Guide", "⇧H this window", "? every key"], tags: ["help", "explain", "tooltip"], guide: ["guide", "faq"],
  },
  {
    id: "undo", topic: "Getting started", q: "How do I take something back?",
    a: ["Every action is one step with a name, and ⌘Z takes the last one back. A whole drag is one step, however long it was. The last 200 steps are kept while the session is open.", "When something is refused, nothing was changed and there is nothing to take back."],
    keys: ["⌘Z undo", "⇧⌘Z redo"], tags: ["mistake", "revert", "history"], guide: ["undo", "redo", "message"],
  },
  {
    id: "words", topic: "Words it uses", q: "What are a track, a part, a lead, a tier and a stem?",
    a: ["A track is one line of the MIDI. A part is all recordings that play the same track, such as every take of the violin. One track can become several parts when many recordings play only some of its notes or another instrument.", "A tier is a rank inside a part, from 1, the best 5 %, to 6. A lead is the one performance of a part that stands in front, and that the others are matched to. A stem is the finished file you export."],
    tags: ["category", "master lead", "glossary", "terms", "meaning"], guide: ["part-item", "col-tier", "lead-choice", "stems"], see: ["tiers", "lead"],
  },
  {
    id: "render", topic: "Words it uses", q: "What does it mean that something is rendered?",
    a: ["A rendered file is a recording that has gone through its chain. King Ledley keeps it in the browser, so that the next preview or export need not make it again. Your own files are never touched.", "A render is used only while everything it was made from is the same. Change a note, a setting or a lead, and new ones are made when they are needed."],
    tags: ["cache", "freeze", "bounce", "solid", "outlined"], guide: ["export-legend", "free", "lead-render"], see: ["space"],
  },
  {
    id: "what-midi", topic: "MIDI, time and groove", q: "What does the MIDI have to look like?",
    a: ["One track for each thing that was recorded, at the tempo it was played. It is the reference for everything: recordings are recognised by it, tuned to it, timed by it and gated by it, so wrong notes in the MIDI become wrong corrections.", "Check the kind of each track, because it decides how recordings are read. A melody is a single line. A guitar or piano part is polyphonic or chords. Drums are percussion, with General MIDI's keys for kick, snare and so on."],
    tags: ["reference", "tracks", "import", "kind", "format"], guide: ["add-midi", "kind", "lanes"], see: ["not-found", "groove"],
  },
  {
    id: "groove", topic: "MIDI, time and groove", q: "What does Groove follows do?",
    a: ["It says whose playing is the clock. The grid, the MIDI and every other recording are moved to go with that lead, so that a band that breathes keeps breathing together. By itself it takes the largest percussion part.", "Where the first lead is silent for more than a beat, the next in line tells the time. With none, everything goes with the MIDI as written."],
    tags: ["rhythm", "drums", "timing", "feel", "tempo", "follow"], guide: ["groove", "groove-lead", "groove-add"], see: ["quantize"],
  },
  {
    id: "quantize", topic: "MIDI, time and groove", q: "How do I tighten or swing the timing?",
    a: ["Set the grid and the swing in Songs and press Q. The notes move to the grid, and every recording is then moved to where its notes went. ⇧Q goes only halfway.", "How far recordings follow is set in Chain, under Quantize: Strength for how much, Furthest move for how far. After notes were moved, Sort asks you to analyse again."],
    keys: ["Q quantize", "⇧Q halfway"], tags: ["grid", "snap", "straight", "triplet"], guide: ["quantize", "swing", "grid", "step-time"], see: ["groove"],
  },
  {
    id: "move-midi", topic: "MIDI, time and groove", q: "How do I move the MIDI in time?",
    a: ["Drag a track's block in Songs. Its whole MIDI file moves by beats, and the recordings that belong to it move along without being read again. ⇧ moves only that track, and ⌘ turns the magnet off."],
    keys: ["← → by a beat", "⌥← ⌥→ by a millisecond"], tags: ["offset", "align", "shift", "start"], guide: ["lanes", "track-start"],
  },
  {
    id: "tuning", topic: "MIDI, time and groove", q: "Can I use other tunings and glides?",
    a: ["Yes. Open Notes. Cents tunes single notes, and Just tunes them to pure ratios over a tonic. Glide to next draws a slide into the next note, which you can shape by its handles. Pitch correction follows all of it exactly."],
    tags: ["microtonal", "just intonation", "portamento", "slide", "bend"], guide: ["cents", "just", "equal", "glide", "glide-length"], see: ["pitch"],
  },
  {
    id: "how-sort", topic: "Sorting recordings", q: "How does it know what a recording is?",
    a: ["It compares the notes it hears with every track, at every place. The best fit wins if it is good enough. The file's name is only used to tell instruments apart that play the same track.", "How well a recording must fit is a slider in Sort. What fits nothing is put under Without a part."],
    tags: ["match", "recognise", "detect", "identify", "analyse"], guide: ["analyse", "strict", "col-fit"], see: ["not-found", "names"],
  },
  {
    id: "tiers", topic: "Sorting recordings", q: "How are the tiers decided?",
    a: ["Each recording gets three marks from 0 to 1: audio for how sound it is, timing for how its notes lie against the MIDI, and pitch for how well it is in tune. The sliders above the table say how much each counts, and together they make the score.", "In each part the best 5 % become tier 1, then 10, 15, 15, 15 and 40 %. A small part always has at least one in tier 1."],
    tags: ["rank", "score", "best", "percent"], guide: ["col-tier", "col-score", "weights"], see: ["words", "quality"],
  },
  {
    id: "quality", topic: "Sorting recordings", q: "What makes a good audio score?",
    a: ["Nothing being wrong. Every recording starts at 1 and only loses by its faults, so a quiet, clean take beats a loud, crunchy one. Each fault takes its share of what the others left, so one bad fault is enough to pull a recording far down.", "Clipping is found by flat-topped waves at any level, also in a file that was turned down or made an MP3 afterwards. Fizz is noise and overtones above 9 kHz that come and go with the notes, more than others of its kind have: a distorted guitar's own noise lies lower and counts for nothing. A hard cut-off, noise in the rests and squashed dynamics are measured too, and holes and clicks count the least.", "The most each can take: clipping, fizz and noise 90 %, a cut-off 85 %, squashed dynamics 40 % and drop-outs 25 %. What is usual for the instrument is judged by the other recordings of the part. On percussion fizz is not measured, because cymbals are noise themselves."],
    tags: ["audio quality", "clipping", "distortion", "crunchy", "digital", "fizz", "noise floor", "hiss", "cutoff", "mp3", "dropout", "crest"], guide: ["col-audio", "col-fault", "faults", "weight-audio"], see: ["tiers", "roll-off"],
  },
  {
    id: "flags", topic: "Sorting recordings", q: "Why is a recording flagged?",
    a: ["A flag asks for your ears, and nothing else: the recording is still used. Too clean means that every one of its pauses is quieter than a microphone gives. AI trace? means that its spectrum has evenly spaced peaks. Potential AI voice means that two networks hear a machine sing. Near tie means that it fits another track about as well. Several places means that it could lie in more than one spot.", "Listen, then press Checked, keep, or Leave out."],
    tags: ["red", "warning", "check", "noise floor", "ai", "too clean"], guide: ["show-check", "col-check", "checked", "leave-out"], see: ["ai-voice", "places"],
  },
  {
    id: "ai-voice", topic: "Sorting recordings", q: "How far can I trust Potential AI voice?",
    a: ["Not far. Take it as a reason to listen, never as proof. Two networks, NISQA and DNSMOS, listen to each recording that is named as a voice, or lies on a track that is. They were made to judge speech, and taught further on singers, real ones and ones made by machines.", "Tried on AI voices of kinds they had never heard, they flagged a third of them, and a fifth once the voice was produced like a record. One kind slipped through nearly always. Of real singers they flagged one in twenty, and more where the way of singing was new to them.", "Suno and Udio have not been tried. A recording whose highs end below 6 kHz, as through a telephone, is not judged. The flag changes no score, and NISQA's part may not be used commercially."],
    tags: ["ai", "suno", "udio", "deepfake", "clone", "rvc", "synthetic", "fake", "generated", "nisqa", "dnsmos"], guide: ["col-check"], see: ["flags"],
  },
  {
    id: "places", topic: "Sorting recordings", q: "What about loops and riffs that fit in several places?",
    a: ["Choose the recording. Above the table you see every place it fits. Click one to lay it there, ⇧-click to add a copy, or copy it to all of them. With many recordings chosen you can do the same to all at once."],
    keys: ["⇧-click adds or removes a copy"], tags: ["repeat", "copy", "duplicate", "chorus", "loop"], guide: ["places"],
  },
  {
    id: "names", topic: "Sorting recordings", q: "Do the files need certain names?",
    a: ["No. The notes decide. Names help only to split a track into parts, for instance when both clarinets and violins played it. Misspellings and many languages are understood."],
    tags: ["filename", "naming", "language"], guide: ["part-item", "col-name"], see: ["how-sort"],
  },
  {
    id: "lead", topic: "The splicer", q: "How do I put a lead together?",
    a: ["In Sort, choose a part and press Make a lead. The splicer opens with the part's best recording from start to end. Splice lines divide it into stretches, and each stretch plays the take you choose.", "Every take is brought to one loudness first, so that you judge the performance and not the level. Press Render lead to hear the takes with their pitch, timing and noise already taken care of."],
    steps: ["Press Render lead.", "Play, and press M where one phrase ends and the next begins.", "Click a stretch. It goes round while it is highlighted.", "Go through the takes with ↑ and ↓, and with ⌥ for the other tiers.", "Click a splice line if its crossfade needs care."],
    keys: ["M splice line", "↑ ↓ takes", "⌥↑ ⌥↓ other tiers", "⇧ and two fingers gain"], tags: ["comp", "composite", "comping", "best take", "vocal", "master lead"], guide: ["make-lead", "lead-lane", "lead-stretch", "lead-render", "splice-here"], see: ["crossfade", "magic", "promote"],
  },
  {
    id: "crossfade", topic: "The splicer", q: "How do I make a splice that cannot be heard?",
    a: ["Put the line where both takes are quiet or a new note starts. Each splice has a 10 ms crossfade that keeps it from clicking. It is too short to be drawn.", "Click a line for its crossfade and type a length, or drag at the line's foot. In the middle of a held note a plain crossfade often wobbles; there a Magic crossfade does better."],
    keys: [". longer", ", shorter", "⌥← ⌥→ moves the line"], tags: ["click", "pop", "fade", "seam", "ramp", "10 ms"], guide: ["lead-fade", "lead-line", "splice-length", "splice-short"], see: ["magic"],
  },
  {
    id: "magic", topic: "The splicer", q: "What is a Magic crossfade, and why does it refuse?",
    a: ["It joins two takes inside one held note, as Michael Dawson's MXF does. Both glide to a common pitch, the later one slides a few milliseconds so that the waves run together, and they blend in the shape that keeps the level.", "It needs a note that both takes hold where the line is. If they are on different notes, if there is nothing steady to follow, or if a new note starts in the way, it says so and leaves the splice as it was. If you later choose takes that cannot be joined, the splice becomes a plain 10 ms cut and the strip below says why."],
    steps: ["Press Render lead.", "Click the splice line and press ⌥X.", "Read below how far apart the takes were, and listen.", "Turn Pitch, Phase or Blend off to hear what each does."],
    keys: ["⌥X on or off"], tags: ["mxf", "magic crossfade", "phase", "phasing", "held note"], guide: ["splice-magic", "magic-pitch", "magic-phase", "magic-blend", "magic-cap", "magic-result"], see: ["crossfade"],
  },
  {
    id: "view", topic: "The splicer", q: "How do I move and zoom in the splicer?",
    a: ["Two fingers move the view, sideways and, when you are zoomed in, up and down. ⌘ with two fingers, or a pinch, zooms in time. ⌥ with two fingers zooms in height. Fit shows everything again.", "Only ⇧ with two fingers changes sound: it turns the stretch under the pointer up or down. A mouse wheel zooms in time."],
    keys: ["two fingers move", "⌘ zoom in time", "⌥ zoom in height", "⇧ gain"], tags: ["scroll", "trackpad", "mouse", "wheel", "silent", "gain changed"], guide: ["lead-lane", "fit", "ruler"], see: ["silent"],
  },
  {
    id: "backing", topic: "The splicer", q: "How do I hear the lead against the band?",
    a: ["Add a backing track beside the splicer, such as a rough mix, and drag it into place by ear. It has its own fader and EQ. It is for listening only: it holds to no notes, changes no take, and is in no stem."],
    tags: ["reference track", "mix", "audition", "playback"], guide: ["back-add", "back-lane", "back-start", "lead-mixer"],
  },
  {
    id: "promote", topic: "The splicer", q: "Is a phrase heard twice when it is used in the lead?",
    a: ["No, unless you want it to be. A phrase that the lead uses is cut out of that recording in the summed part, as if it had been promoted. The rest of the recording stays in the sum. Each cut has a 10 ms ramp.", "This holds when the lead was made in the splicer, or when the part's lead is ticked in Export. Turn it off in Export with Cut what the lead uses."],
    tags: ["cut", "paste", "promotion", "double", "exclude", "duplicate"], guide: ["promote", "export-lead"], see: ["lead"],
  },
  {
    id: "chain", topic: "Processing", q: "What happens to a recording before it is summed?",
    a: ["It goes through its part's strip in Chain from top to bottom: low cut, top roll-off, noise, pitch, time, Smart-rider for single lines, match to the lead, phase, gate, and level. A switch turns a step off, and its name opens the settings.", "The first strip holds for all. Change something on another strip and only that one differs; a gold dot marks it."],
    tags: ["order", "steps", "effects", "processing", "strip"], guide: ["strip-part", "strip-all", "step-level", "follow-all"], see: ["lead-chain", "gate", "pitch"],
  },
  {
    id: "roll-off", topic: "Processing", q: "What happens to files with a hard cut-off in the highs?",
    a: ["Small MP3s and many AI generators stop dead at some frequency, often near 16 kHz. Sort finds that wall and takes it off the audio score, and Top roll-off softens it: a short slope lets the highs down before it. Where many files are summed, their edges then no longer pile up at one frequency.", "It works only on the recordings that need it, both summed and as leads. Files whose highs end at 19 kHz or above are left alone. Depth says how far the highs are let down; turn the step off to hear the difference."],
    tags: ["mp3", "16 khz", "high shelf", "low-pass", "treble", "wall", "cutoff"], guide: ["step-top", "top-depth", "col-fault"], see: ["quality", "chain"],
  },
  {
    id: "lead-chain", topic: "Processing", q: "How are leads processed?",
    a: ["Leads have strips of their own: choose Leads at the top of Chain. They take low cut, top roll-off, noise, pitch, time and Smart-rider. They are what the others are matched to, so they have no match, phase or gate."],
    tags: ["master lead", "chain", "vocal chain"], guide: ["chain-leads", "strip-lead"], see: ["side-chain", "chain"],
  },
  {
    id: "side-chain", topic: "Processing", q: "How do I choose which lead shapes which part?",
    a: ["Each part's recordings take on the spectrum of one lead, which is sent to them like a side-chain. By default that is the part's own lead.", "On a lead's strip, tick the parts it is sent to. On a part's strip, choose where its side-chain comes from. Both say the same thing from two sides. A part can also have none. Phase works only toward a part's own lead, since another part plays other notes."],
    tags: ["sidechain", "send", "match eq", "spectrum", "key"], guide: ["side-to", "side-from", "step-shape", "step-phase"], see: ["lead-chain"],
  },
  {
    id: "gate", topic: "Processing", q: "How does the gate work?",
    a: ["It reads the MIDI, so it knows where the part rests. Before each note it opens over 20 ms in an S-shaped curve. When a player came in early it opens early enough to keep the attack. Where the MIDI moves into a rest, the sound fades out slowly.", "With hundreds of files in a sum, the noise between the notes adds up, and this is what takes it away. Pauses shorter than the shortest rest stay open. Leads are never gated."],
    tags: ["noise", "silence", "hiss", "rests", "fade"], guide: ["step-gate", "gate-fall", "gate-rest"], see: ["chain", "tails"],
  },
  {
    id: "tails", topic: "Processing", q: "The ends of notes are cut off. What can I do?",
    a: ["Open Gate in Chain and make Fades out over longer, or turn the gate off for that part. Check too that the MIDI's notes are as long as they were played, because the gate begins to fall where they end."],
    tags: ["decay", "reverb", "ring", "release", "short"], guide: ["gate-fall", "step-gate"], see: ["gate"],
  },
  {
    id: "pitch", topic: "Processing", q: "What do auto-wow, pivot and auto-dip do?",
    a: ["Auto-wow turns the pitch smoothly toward the note all the time; leads use it. Pivot moves each note as a whole round its centre and keeps its vibrato; summed parts use it in every tier. Auto-dip only lowers what is too high, which leaves the fewest traces.", "Chords cannot be turned note by note, so they are only lowered as a whole."],
    tags: ["tune", "autotune", "correction", "intonation", "vibrato"], guide: ["step-pitch", "pitch-mode", "pitch-intensity", "pitch-speed"], see: ["tuning"],
  },
  {
    id: "artifacts", topic: "Processing", q: "Something sounds watery or metallic. Which step is it?",
    a: ["Turn steps off one at a time and listen to the lead or the preview again. Watery sound mostly comes from the noise editor: lower its reduction. Metallic sound mostly comes from pitch: lower its intensity or speed. A flutter at the start of phrases can come from Quantize: lower the furthest move."],
    tags: ["artefact", "robotic", "glitch", "quality"], guide: ["noise-amount", "pitch-intensity", "time-most"], see: ["pitch", "chain"],
  },
  {
    id: "preview", topic: "Stems and export", q: "How do I hear a stem before I export it?",
    a: ["Tick boxes in Export. Below them, choose a stem and press Make preview. It is rendered and summed exactly as it would be written, and Space plays it. You see its loudness, its peak and how hard the limiter worked.", "When you change boxes or settings the preview says that it is out of date. Writing it afterwards is quick, because what was rendered is kept. An MP3 is previewed as it is before it is packed."],
    keys: ["Space play or stop"], tags: ["listen", "audition", "bounce", "check"], guide: ["preview", "preview-make", "preview-wave", "preview-numbers"], see: ["boxes"],
  },
  {
    id: "boxes", topic: "Stems and export", q: "How do the boxes become stems?",
    a: ["All ticked boxes are summed into one stem. Split by part gives one for each part, split by tier one for each tier, and both together one for each box.", "Every stem is levelled to the same loudness, whatever is in it. All stems of a song start together and are equally long, so they line up when you drop them into a mixer at the start."],
    tags: ["matrix", "tick", "sum", "split", "one stem"], guide: ["export-box", "split", "export-tier", "export-row"], see: ["preview", "stem-names"],
  },
  {
    id: "stem-names", topic: "Stems and export", q: "How do I name my bounces?",
    a: ["In Export, every stem that will be written has its name in a field above the Export button. Click it and type. Clear the field, and it is named by what is in it again.", "Your name stays with that stem when you tick other boxes. Nothing on the disk is written over: if a name is taken, a number is added."],
    tags: ["filename", "rename", "bounce"], guide: ["stem-name", "export-go"], see: ["boxes"],
  },
  {
    id: "pan", topic: "Stems and export", q: "How are the files spread from left to right?",
    a: ["Choose Stereo. Panned says how many files leave the middle. Variation says how much they differ in how far out they sit: at 1 they are spread evenly, at 0.01 they all sit hard left or hard right.", "The spread is drawn once for the whole song, so stems of the same song fit together. Draw again makes another. Leads stay in the middle."],
    tags: ["stereo", "width", "exponent", "panning", "balance"], guide: ["channels", "panned", "variation", "pan-field", "draw-again"],
  },
  {
    id: "loudness", topic: "Stems and export", q: "How loud are the stems?",
    a: ["As loud as you set, −18 LUFS to begin with, and no peak goes above the ceiling. If the limiter had to work hard, the table of written stems and the preview say by how much. Lower the loudness if it is more than a few dB."],
    tags: ["lufs", "level", "volume", "peak", "limiter", "dbtp"], guide: ["loudness", "ceiling", "written"],
  },
  {
    id: "where", topic: "Files and sessions", q: "Where are my files, and are they safe?",
    a: ["Your recordings stay where they are and are only read. The session, what was measured and what was rendered are kept in this browser, on this computer. Nothing is sent anywhere.", "Save to file writes a small file with everything you decided. Keep it with the recordings as a backup, because clearing the browser's data removes what it holds."],
    keys: ["⌘S save to a file"], tags: ["storage", "privacy", "backup", "offline", "cloud"], guide: ["sessions", "session-save"], see: ["moved", "space"],
  },
  {
    id: "moved", topic: "Files and sessions", q: "I moved or renamed the recordings. What now?",
    a: ["Add their folder again in Sort. Recordings are found by the folder's name and their own, and everything you decided comes back with them. A renamed file counts as a new one."],
    tags: ["missing", "relink", "cannot be reached", "folder", "moved"], guide: ["add-folder", "unread"], see: ["where"],
  },
  {
    id: "space", topic: "Files and sessions", q: "It says that there is no room left.",
    a: ["Rendered files take room in the browser. Free up, at the foot of Export, deletes them; they are made again when needed. With very many recordings, tick a few boxes at a time and export in between."],
    tags: ["disk", "storage", "quota", "full"], guide: ["free", "export-needs"], see: ["render"],
  },
  {
    id: "not-found", topic: "When something is wrong", q: "Good recordings ended up without a part. Why?",
    a: ["Mostly because the MIDI does not have what they play, or has it at another tempo. Check that the track exists, that its notes are right and that the tempo is the one it was played at.", "Very short or very noisy recordings may fit too loosely: lower How well a recording must fit. Or choose them and use Move to, and they are read on the part you say."],
    tags: ["uncategorized", "unmatched", "wrong", "loose", "recognise"], guide: ["show-loose", "strict", "move-to"], see: ["how-sort", "what-midi"],
  },
  {
    id: "silent", topic: "When something is wrong", q: "I hear nothing in the splicer. Why?",
    a: ["Look at the stretch under the playhead. If nothing is drawn, the take has no sound there: choose another with ↑ and ↓. If its gain is far below 0 dB, press 0. Check the Lead fader too.", "If a message says that a recording cannot be reached, add its folder again in Sort. While a take is being read, its name says so."],
    keys: ["0 sets the gain back", "↑ ↓ another take"], tags: ["no sound", "mute", "quiet", "stops", "audio stopped"], guide: ["lead-gain", "lead-now", "lead-level"], see: ["view", "moved"],
  },
  {
    id: "old", topic: "When something is wrong", q: "What does out of date mean?",
    a: ["Something changed after a thing was made. A hatched recording was read on notes that have changed since: press Analyse in Sort, or Read again in the splicer. A preview that is out of date has to be made again."],
    tags: ["hatched", "stale", "read again"], guide: ["read-again", "col-check", "export-legend", "preview-make"], see: ["render"],
  },
  {
    id: "slow", topic: "When something is wrong", q: "It takes long. Can I go on working?",
    a: ["Yes. The bar at the top shows how far it is and about how long is left. Keep the page open. Stop keeps everything that is finished, and the next run goes on from there.", "The first preview or export of many recordings takes the longest. After that only what changed is made again."],
    tags: ["speed", "waiting", "progress", "stop", "hours"], guide: ["task"], see: ["render"],
  },
];

const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9⌘⌥⇧]+/).filter(Boolean);

/** The best matches for a search: every word has to be in it, and the title counts most. */
export function search<T>(query: string, all: readonly T[], text: (x: T) => { readonly title: string; readonly tags?: string; readonly body: string }): T[] {
  const q = words(query);
  if (!q.length) return [];
  return all.flatMap((x) => {
    const t = text(x);
    const [title, tags, body] = [words(t.title), words(t.tags ?? ""), words(t.body)];
    let s = 0;
    for (const w of q) {
      const has = (list: readonly string[]) => list.some((v) => v.startsWith(w));
      const v = (has(title) ? 4 : 0) + (has(tags) ? 3 : 0) + (has(body) ? 1 : 0);
      if (!v) return [];
      s += v;
    }
    return [{ x, s }];
  }).sort((a, b) => b.s - a.s).map((r) => r.x);
}
/** The article that goes deeper into a card. */
export const articleFor = (key: string | null): Article | null => (key === null ? null : (FAQ.find((a) => a.guide?.[0] === key) ?? FAQ.find((a) => a.guide?.includes(key)) ?? null));
