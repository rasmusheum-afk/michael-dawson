// The words Michael Dawson uses in its own way (owner's list for version 8: "Make sure phrases and
// concepts which are idiomatic to MD are explained exceptionally well, with a high-level and
// succinct lead paragraph, and more detailed information in body text"). H's card names the
// terms its entry uses with their lead; Help and FAQ has each term as an article, lead first,
// then the body, then its keys. Everything here describes the app as built.

export interface Term {
  readonly id: string;
  /** The word as the interface writes it. */
  readonly term: string;
  /** How the word is found in a Guide entry's text. Case matters where the word is also plain
   *  English ("Set" the noun, never "set" the verb). */
  readonly match: RegExp;
  /** One or two sentences: what it is and why it matters. */
  readonly lead: string;
  /** The detail: how it behaves, where it shows, what it is not. */
  readonly body: readonly string[];
  readonly keys: readonly string[];
  /** Words people search with. */
  readonly tags?: readonly string[];
}

export const TERMS: readonly Term[] = [
  {
    id: "rooms",
    term: "Rooms",
    match: /\b(Deck|Desk|Automation room)\b/,
    lead: "Michael Dawson has three rooms over one project: the Deck for editing clips, the Desk for mixing channels, and Automation for lanes that move controls over time.",
    body: [
      "A room is a view, not a copy. A clip trimmed on the Deck is trimmed on the Desk's channel too; a fader moved on the Desk draws its lane in Automation. Switching rooms never stops playback and never makes an undo step.",
      "Each room keeps its own selection and scroll, so going to the Desk and back finds the Deck as you left it.",
    ],
    keys: ["@ next room", "Click Deck, Desk or Automation in the top bar"],
    tags: ["room", "view", "page", "tab", "switch"],
  },
  {
    id: "smart-tool",
    term: "Smart tool",
    match: /\b(smart tool|zone under the pointer)\b/i,
    lead: "There is one tool, and where the pointer is decides what a drag does. Nothing needs choosing first, so there is no tool palette and no tool key.",
    body: [
      "On a clip, the upper half selects and highlights, the lower half moves, the edges trim, the top corners fade, the middle line sets the clip's gain and the seam between two clips crossfades. Off the clips, a drag highlights an area across channels.",
      "The hint line under the timeline says what the next drag will do before you press, and the pointer changes shape with it. Modifiers adjust any drag the same way everywhere: ⌘ turns the magnet off, ⇧ keeps (the time, or the other axis), ⌥ copies or fine-tunes.",
    ],
    keys: ["⌘ magnet off while dragging", "⇧ keeps", "⌥ copies or fine-tunes"],
    tags: ["tool", "pointer", "cursor", "drag", "palette", "zones"],
  },
  {
    id: "magnet",
    term: "Magnet",
    match: /\bmagnet\b/i,
    lead: "The magnet pulls what you drag onto the nearest beat, bar or clip edge, so edits land in time without zooming in. Hold ⌘ to drag freely.",
    body: [
      "The magnet follows the grid, so after Grid to beat it pulls to the band's real beats, not to a straight 100 bpm. It also pulls to other clips' edges and the playhead.",
      "Holding ⌘ turns it off for that drag only. There is no magnet setting to forget.",
    ],
    keys: ["⌘ while dragging: magnet off"],
    tags: ["snap", "snapping", "grid", "free"],
  },
  {
    id: "pre-roll",
    term: "Pre-roll and bar 1",
    match: /\b(pre-roll|bar 1)\b/i,
    lead: "Every song starts with two bars of pre-roll before bar 1, so a count-in, a pickup note or a breath has room before the downbeat.",
    body: [
      "The ruler numbers the pre-roll 0 and −1. Imported audio lands on bar 1 in an empty song; in a song with audio it lands where the song's audio starts, so stems from one session stay lined up.",
      "Bar 1 can be moved to the real downbeat of a recording; the grid, the click and every bar number follow.",
    ],
    keys: ["Click the ruler to place the playhead"],
    tags: ["count-in", "start", "downbeat", "beginning"],
  },
  {
    id: "set",
    term: "Set",
    match: /\b(Sets?|set tiers?|tiers?)\b/,
    lead: "A Set is clips on any channels grouped on the Deck so they move, trim and take effects as one thing. Sets live in tiers 1 to 9, so the same clips can be grouped several ways at once.",
    body: [
      "Tier 1 is every clip on its own. Tier 2 might group each verse across drums, bass and vocal; tier 3 might group just the drum kit for the whole song. Press a number to switch tier: in a tier above 1, clicking a clip picks up its whole set.",
      "A Set can carry clip effects of its own, rendered over the set as one piece. It is not a Group bus: a Set is for editing on the Deck, a Group bus sums channels on the Desk.",
    ],
    keys: ["⌘G make a set of the selected clips", "⇧⌘G break it", "1 … 9 switch tier"],
    tags: ["group clips", "grouping", "tier", "edit group"],
  },
  {
    id: "group-bus",
    term: "Group bus",
    match: /\bgroup bus(es)?\b/i,
    lead: "A Group bus is a Desk strip that sums several channels so one fader, one EQ or one Compressor works on all of them together, then goes on to the master.",
    body: [
      "A channel goes to a group from its output button (→ M). The group's fader moves them all; its mute and solo mute or solo every channel it sums. A soloed channel inside a group plays through the group's modules even when the group is muted, so you hear it as it sits in the mix.",
      "A Group bus is not a Set: it changes how channels are mixed, never how clips are edited.",
    ],
    keys: ["→ M on a strip chooses its group", "M, S on the selected strip"],
    tags: ["bus", "submix", "subgroup", "summing"],
  },
  {
    id: "aux-send",
    term: "Aux and Send",
    match: /\b(aux(es)?|Send tile|sends?)\b/i,
    lead: "An aux is a shared effect strip, usually a Reverb, and a Send is the tile on a channel that feeds it. One reverb then serves every channel that sends to it.",
    body: [
      "The Send tile names the auxes it feeds, in the aux's green. Its window sets how much goes to each, and a send's shape can be filtered so only part of the sound reaches the reverb.",
      "An aux returns to the master. Soloing a channel keeps the auxes heard, so its reverb is not lost; holding ⇧B leaves the aux returns out, for the dry mix.",
    ],
    keys: ["Click the Send tile to open it", "A + click a send arms its lane"],
    tags: ["reverb bus", "effect send", "return", "fx bus"],
  },
  {
    id: "take",
    term: "Take",
    match: /\b(takes?|comping)\b/,
    lead: "A take is not a special kind of clip. It is a way of working: replacing a clip with the same moment from another recording, quickly and in time, by pressing ↑ or ↓.",
    body: [
      "Highlight a stretch, or double-click a clip, and press ↓ or ↑. What goes in is an ordinary clip cut from another audio file. Only the highlighted stretch changes, and a run of presses is one undo step.",
      "It fits because each audio file has a hidden time stamp that says where in the song it belongs. The first clip you make from a file sets it, and the Sync window in the Library changes it. A file made by rendering an effect inherits the stamp of the file it came from, so the treated and untreated versions swap places too.",
    ],
    keys: ["↓ ↑ swap in the next or previous file", "Double-click highlights a whole clip", "⇧R punch in a new recording"],
    tags: ["comp", "alternative", "playlist", "version", "performance"],
  },
  {
    id: "mxf",
    term: "MXF (Magic crossfade)",
    match: /\b(MXF|magic crossfade)\b/i,
    lead: "MXF joins two clips so the join cannot be heard: it lines up their pitch and phase in a short lock region around the join, rather than just fading one into the other.",
    body: [
      "Where an ordinary crossfade can beat or dip when two clips are a few cents apart or out of phase, MXF glides each clip half the pitch difference, slides the latter by a few milliseconds to match phase, and blends them in the lock region.",
      "It refuses, in words, when it cannot do better than a crossfade: no shared note to lock to, or not enough audio either side. ✦ How it worked shows each step it took.",
    ],
    keys: ["Select the area around a join, then Magic crossfade on the context strip", "⌘Z undo"],
    tags: ["magic", "crossfade", "join", "seamless", "edit"],
  },
  {
    id: "paths",
    term: "Live path and rendered path",
    match: /\b(live path|rendered path|rendered|renders?)\b/i,
    lead: "A module runs one of two ways. On the live path it runs as you play; on the rendered path it is worked out in the background and played from a cache.",
    body: [
      "Fast modules (EQ, Compressor, Saturation on the Desk) run live, so a change is heard at once. Heavy ones (Reverb, Chorus, Bloom, the master's linear-phase EQ, clip effects) render: a change starts a new render and you hear the old one until the new one is ready.",
      "Which path a module takes is fixed by the module, not a setting. Either way the project keeps only the recipe; the cache can be cleared and is made again from it.",
    ],
    keys: ["Settings › Clear cache drops every render"],
    tags: ["realtime", "offline", "bounce", "freeze", "render", "latency"],
  },
  {
    id: "hatched",
    term: "Hatched",
    match: /\b(hatched|outlined|solid)\b/i,
    lead: "Hatched means out of date: the part's recipe changed and its new render is not ready yet. What you hear meanwhile is the last good render, or the dry sound.",
    body: [
      "A render goes through three looks. Progress fills the part while it renders; outlined means a draft is ready to listen to; solid means the final render is in place.",
      "Nothing is lost while a part is hatched, and playback never waits for it. If a part stays hatched, the status line says why, and Help › Troubleshooting has what to try.",
    ],
    keys: [],
    tags: ["stripes", "out of date", "pending", "rendering", "draft", "final"],
  },
  {
    id: "recipe",
    term: "Recipe",
    match: /\brecipes?\b/i,
    lead: "A project holds recipes, never audio: which file, which stretch, which settings. Every sound you hear is made from them, so the project file stays small and your originals are never changed.",
    body: [
      "Audio lives once in the Audio Library; clips point at it by fingerprint. Renders are a cache made from recipes and can be deleted at any time; they are never the only copy of anything.",
      "Because the engine is deterministic, the same recipe on the same engine version makes the same bits on any machine.",
    ],
    keys: ["⌘S save the recipes", "Settings › Clear cache"],
    tags: ["project file", "non-destructive", "cache", "originals"],
  },
  {
    id: "library",
    term: "Audio Library",
    match: /\bAudio Library\b|\bLibrary\b/,
    lead: "The Audio Library is the one folder where every audio file the project uses is kept, each once, however many clips use it.",
    body: [
      "Importing copies a file in and leaves your original where it was. A click on a file in the Library plays it from the next beat, in time with the song, without stopping playback; a double-click or a drag puts it on a channel.",
      "Each channel has a folder in the Library; files there are the first that ↑ ↓ offer on that channel. References for the master live in the References folder.",
    ],
    keys: ["I opens or closes the Library", "Click previews, double-click places"],
    tags: ["files", "browser", "samples", "pool", "media"],
  },
  {
    id: "lanes",
    term: "Lane, pass and lane set",
    match: /\b(lanes?|pass(es)?|lane sets?)\b/i,
    lead: "A lane is one control drawn over time. Every ride you record is a pass; the lane keeps them all and plays the one you choose.",
    body: [
      "Hold A and click any control that shapes the sound, a fader, a pan, a send, a module's dial, to arm it: its lane appears in Automation. Ride the control while playing and the movement is drawn as points you can then drag.",
      "Each recording is a new pass, so a better ride never erases the last. Select lanes and press 1 to 9 to keep them as a lane set and call them back together.",
    ],
    keys: ["hold A + click a control: arm its lane", "Return keep a ride, Esc discard", "1 … 9 lane sets in Automation"],
    tags: ["automation", "envelope", "ride", "curve", "breakpoints"],
  },
  {
    id: "ride-modes",
    term: "Touch, Latch and Trim",
    match: /\b(Touch|Latch|Trim mode|ride modes?)\b/,
    lead: "How a ride writes over a lane. Touch writes only while you hold the control, Latch keeps your last value until Stop, and Trim moves the existing lane up or down instead of replacing it.",
    body: [
      "Touch suits fixing one word: let go and the lane carries on as it was. Latch suits a fade out: leave the fader low and it stays there. Trim suits \"the whole chorus a bit louder\": the shape of the old ride stays and moves by as much as your hand does.",
      "The mode is chosen on the context strip while a control is armed, and applies to every ride after it.",
    ],
    keys: ["Context strip while armed: Touch, Latch, Trim"],
    tags: ["write", "automation mode", "overwrite", "relative"],
  },
  {
    id: "hold-b",
    term: "Hold B",
    match: /\b(hold B|B held|holding B)\b/i,
    lead: "B is always a hold: while it is down you hear things without their processing, and letting go brings it back. It is for honest before-and-after listening, never a setting.",
    body: [
      "In a module window, B plays that module's Original. Outside a window, B bypasses the selected strip's whole chain, and ⇧B every strip and the master's modules too, leaving out the aux returns: the dry mix.",
      "Nothing in the project changes and no undo step is made. If something sounds wrong while B is up, it is the processing.",
    ],
    keys: ["hold B: original or bypassed chain", "hold ⇧B: every strip"],
    tags: ["bypass", "compare", "before after", "original"],
  },
  {
    id: "x-compare",
    term: "X compare",
    match: /\bX (switches|compare)|\bA\/B\b/,
    lead: "X switches between two versions, such as the original and the processed sound, at matched loudness, so you judge the change and not the level.",
    body: [
      "Louder always sounds better at first. X plays both sides at the same loudness and shows the offset it applied, so an EQ that only made things louder is found out.",
      "The switch glides over a few milliseconds, so it never clicks, and it is never an undo step.",
    ],
    keys: ["X switch sides"],
    tags: ["A/B", "compare", "loudness matched", "level matched"],
  },
  {
    id: "d-difference",
    term: "D difference",
    match: /\b(hold D|D held|Delta)\b/,
    lead: "Holding D plays only the difference: what a module adds or takes away, with the rest of the sound removed.",
    body: [
      "Saturation's difference is its harmonics; a Compressor's is the level it took off; an EQ's is the bands it moved. Listening to the difference is the quickest way to hear whether a change is doing what you meant, or adding something you did not want.",
      "Like B, D is a hold, changes nothing and makes no undo step.",
    ],
    keys: ["hold D"],
    tags: ["delta", "difference", "what changed", "null"],
  },
  {
    id: "detail",
    term: "Detail",
    match: /\bDetail\b/,
    lead: "Detail shows a module's every dial. There is one Detail control per window and no Simple or Advanced mode; hiding the dials changes nothing that is heard.",
    body: [
      "The window opens with the few controls that matter most for most material. Detail opens the rest in place, under the same headings, so nothing moves from where you learned it.",
    ],
    keys: ["Click Detail in a module window"],
    tags: ["advanced", "more settings", "expert"],
  },
  {
    id: "leveler",
    term: "Leveler",
    match: /\b(Leveler|Smart-rider)\b/,
    lead: "The Leveler is Smart-rider's loudness leveling, measured in LUFS: it rides a voice's level on slow curves so loud and quiet passages sit closer together. It is not a second compressor.",
    body: [
      "Where a compressor reacts to peaks in milliseconds and changes the tone, the Leveler looks ahead and moves the level gently, as a person on a fader would. It is the first of the window's three dials and works before the dips, so they are found in a voice that is already even. In a Smart-rider from revision 10 it is the stage called Ride.",
      "Its ride is drawn as a lane you can see and edit, so nothing it does is hidden.",
    ],
    keys: ["X Original or Smart-rider", "hold B for the original"],
    tags: ["rider", "vocal rider", "leveling", "gain riding"],
  },
  {
    id: "flat",
    term: "Flat",
    match: /\bFlat\b/,
    lead: "Flat is the neutral listening setup: the mix as it is, with no speaker or room modelled, so you hear it plainly before deciding anything.",
    body: [
      "The master's listening setups (Mix Cubes, NS10s, Bedroom, Kitchen, Stairwell) let you hear the mix as it would sound elsewhere. They change only what you hear, never the mix or an export. Flat is where to return to.",
    ],
    keys: [],
    tags: ["neutral", "monitoring", "listening", "reference"],
  },
  {
    id: "key-sidechain",
    term: "Key (sidechain)",
    match: /\b(sidechain|keyed|keys? (it|from))\b/i,
    lead: "A Compressor can listen to another channel, its key, to decide when to turn its own channel down, so a bass can dip under every kick.",
    body: [
      "On the Desk, drag a channel's strip by its head onto another strip's Compressor tile to key it. The tile then names its key. The Volume shaper uses a key the same way, to draw its envelope on each hit.",
      "The key is only listened to; it is not heard through the channel.",
    ],
    keys: ["Drag a strip's head onto a Compressor or Volume shaper tile", "⌘Z takes the key back"],
    tags: ["ducking", "side chain", "pump", "trigger"],
  },
  {
    id: "refusal",
    term: "Refusal",
    match: /\brefus(al|es|ed)\b/i,
    lead: "When Michael Dawson cannot do something it refuses in words, says why, and changes nothing, so there is never anything to undo after a refusal.",
    body: [
      "The status line turns red-outlined and names what is missing: no audio to overlap, a value out of range, a module that goes on a different strip. Fix that one thing and try again.",
      "The same holds for every failure of the engine or the audio device: it is said in plain words with what was kept and what to try.",
    ],
    keys: [],
    tags: ["error", "red", "cannot", "won't", "failed"],
  },
  {
    id: "undo-steps",
    term: "Named undo step",
    match: /\b(undo step|one step|⌘Z)\b/i,
    lead: "Every action is one named undo step: ⌘Z takes back exactly that action, and the Undo button names it before you press.",
    body: [
      "A drag, a run of arrow presses or an import of several files is one step. Listening (B, D, X, solo while previewing) is never a step.",
      "History (Y) lists every step by channel and can switch one off without undoing the ones after it.",
    ],
    keys: ["⌘Z undo", "⇧⌘Z redo", "Y History"],
    tags: ["undo", "history", "revert", "step"],
  },
];

/** Terms so broad that many entries use them: named only when nothing more particular is. */
const BROAD = new Set(["rooms", "paths", "lanes", "recipe", "library", "undo-steps", "refusal", "take"]);

/** The terms an entry's text uses, the particular ones first, at most `max`. A term is not
 *  named on its own card (`skip`). */
export function termsIn(text: string, max = 2, skip?: string): Term[] {
  const hit = TERMS.filter((t) => t.id !== skip && t.match.test(text));
  return [...hit.filter((t) => !BROAD.has(t.id)), ...hit.filter((t) => BROAD.has(t.id))].slice(0, max);
}

/** The term an entry is itself about, when its name is the term's word. */
export function termOf(name: string): Term | null {
  const n = name.toLowerCase();
  return TERMS.find((t) => t.term.toLowerCase() === n || t.term.toLowerCase().startsWith(`${n} `)) ?? null;
}
