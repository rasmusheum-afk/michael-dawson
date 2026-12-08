// The Guide's text (draft p. 37; build prompt §8–9; docs/spec/panels/guide.md). Entries are keyed
// by the element's data-guide key, and on the timeline canvas by the smart tool's zone
// ("zone:<kind>"), so the card describes exactly what a drag there would do. Every feature adds
// its entries here. The notes chord is never listed (build prompt §13).

export interface GuideEntry {
  readonly name: string;
  /** What it does, in one or two sentences. */
  readonly does: string;
  readonly keys?: readonly string[];
  readonly tip?: string;
}

export const GUIDE: Readonly<Record<string, GuideEntry>> = {
  // Top bar
  "project": { name: "Project", does: "The open project, its version and whether it is saved. Click for the list of projects and their versions.", keys: ["⌘S save", "⇧⌘S new version", "⌘O projects", "⌘N new project"], tip: "A few seconds after each change the project is autosaved; after a crash, reopening offers it back." },
  "rooms": { name: "Rooms", does: "Switches between the Deck, where clips are edited, and the Desk, where channels are mixed. The project is the same in both.", keys: ["@ switches room"] },
  "play": { name: "Play", does: "Plays from the playhead, or stops. Playback follows every edit at once.", keys: ["Space play or stop", "Esc stops"] },
  "undo": { name: "Undo", does: "Takes back the last step. Every action is one named step, and the button names it.", keys: ["⌘Z"] },
  "redo": { name: "Redo", does: "Does the undone step again.", keys: ["⇧⌘Z", "⌘Y"] },
  "time": { name: "Playhead time", does: "Where the playhead is, in bars and beats on the fixed 100 bpm grid, and in seconds." },
  "history": { name: "History", does: "Lists every step by channel. A single step can be switched off without undoing the ones after it.", keys: ["Y"] },
  "import": { name: "Import audio", does: "Copies audio files into the Audio Library once and places each on a new channel. The originals are never changed.", keys: ["⌥-click imports as takes of the selected channel"], tip: "Dropping files on the timeline does the same; dropped on a channel's name they become its takes, tried with ↑ ↓ on a stretch." },
  "audio-input": { name: "Audio input", does: "Shows the interface that opened, which inputs a take records from, the input levels and the measured round trip.", tip: "The input opens when a channel is armed for recording." },
  "export": { name: "Export", does: "Renders the mix, or the highlighted area, to a WAV file and reports its loudness and true peak." },
  "workspace": { name: "Workspace folder", does: "The folder where the Audio Library, projects, renders and notes live. Until one is chosen, everything stays in the browser's private storage." },
  "isolation": { name: "Shared memory", does: "Says whether the browser gave the app shared memory. Without it, audio still plays, passed between threads in messages." },
  "build": { name: "Build", does: "Which build of the app this is, for notes and reports." },
  "status": { name: "Status", does: "The last thing that happened, in plain words. A refusal is outlined in red and says why nothing changed." },
  // The Deck
  "channel-header": { name: "Channel", does: "One channel of the Deck. Clicking selects it.", keys: ["E height step", "⇧E reset all heights"] },
  "mute": { name: "Mute", does: "Silences the channel. Its plug-ins keep running, so unmuting is seamless.", keys: ["M on the Desk"] },
  "solo": { name: "Solo", does: "Plays only the soloed channels. Auxes stay heard so reverb is not lost.", keys: ["S on the Desk"] },
  "record-arm": { name: "Arm for recording", does: "Arms the channel for punch-in recording. The first arm asks for the input, with the speech processing switched off.", keys: ["⇧R punches in over the highlighted area"] },
  "timeline": { name: "Timeline", does: "The clips on their channels. The zone under the pointer decides what a drag does; the line under the timeline says so too.", keys: ["+ − zoom", "0 fit", "⌘A highlight all", "Delete removes"] },
  "zone:none": { name: "Timeline", does: "Empty space below the channels." },
  "zone:ruler": { name: "Ruler and tempo lane", does: "Click to place the playhead. Double-click fits the session. The tempo lane under the ruler says what the grid follows and its tempo at the playhead; once it follows the music, a tick marks each beat and an amber ? marks a beat the grid was unsure of.", keys: ["0 fit", "N next doubtful beat"] },
  "zone:area-edge": { name: "Edge of the area", does: "Drag to move the highlighted area's edge.", keys: ["⌘ magnet off while dragging"] },
  "zone:fade": { name: "Fade handle", does: "A fade has three parts. Drag its inner end to set its length, its outer end in either direction, or the ramp itself to slide it. Pulled outwards past the edge, the clip grows; pulled inwards, the fade starts later with silence before it. Fades are shaped so the level never jumps.", tip: "While you drag, the hint line shows where the fade starts and ends, in ms. Fades stay off the grid." },
  "zone:gain": { name: "Clip gain", does: "Drag up or down to change the clip's gain.", keys: ["⌥-click sets 0 dB"], tip: "Within 0.5 dB of 0 it snaps to 0." },
  "zone:trim": { name: "Clip edge", does: "Drag to trim the clip. The audio stays in time; only the edge moves.", keys: ["⌘ magnet off while dragging"] },
  "zone:select": { name: "Upper half of a clip", does: "Click selects the clip. Dragging highlights an area across channels.", keys: ["⇧-click adds to the selection", "⇧-drag selects every clip the area touches"] },
  "zone:slip": { name: "Lower half of a take", does: "A take put into a channel stays where it is; dragging its lower half slides its audio into line underneath it, free of the grid.", tip: "Delete removes the take and the original is back underneath. ↑ ↓ tries the other takes for its stretch." },
  "grid-bar": { name: "Grid", does: "Follow the music listens to the first channel (Shift: the selected one), finds the beats the band played and lets the grid, the magnet, Snap, Quantize and the click follow them, in one step. The amber ? marks beats it was unsure of. Reset grid returns to the straight 100 bpm grid. Click plays the metronome on the grid.", keys: ["⌥K follow the music", "⇧⌥K follow the selected channel", "N next doubtful beat", "⌘Z undo"] },
  "tap-strip": { name: "Sync by tapping", does: "The band plays once over the stretch while you tap Space on every beat you feel; then the part plays alone, a little louder, and you tap the same beats. With four taps or more in each, the part moves by the difference, as one step. If not, it goes round again, up to three times.", keys: ["Space tap", "Esc cancel"], tip: "Let a virtual listener tap does the tapping for you from the hits it hears." },
  "magic-crossfade": { name: "Magic crossfade", does: "Joins two takes of the same held sound into one. Highlight an area on one channel that covers the join (or select the first clip) and press ⌥X: it finds the note both takes share, glides their pitch together, lines up their waves and blends one into the other, in one step. The join plays with a little either side. The new purple clip with a ✦ cannot be trimmed, faded or cut; undo it to change the join.", keys: ["⌥X magic crossfade", "⌘Z undo"], tip: "It refuses, in red, when the takes share no note, or the area is too short or has only one clip." },
  "mxf-card": { name: "How it worked", does: "The magic crossfade's three steps, each with what it did here: 1 · Pitch glides the two takes onto the shared note, 2 · Phase moves the second take so the waves line up, up to the cap, 3 · Crossfade blends them. Switch a step off to hear what it adds; each change is one step and the join plays again.", keys: ["Esc close", "⌘Z undo a change"], tip: "If Phase says it hit the cap, try a larger cap." },
  "notes": { name: "Notes", does: "Your bank of notes, outside the rooms: every note written so far, newest first, and a line to write the next. Return saves it to Notes/usability.md in the workspace with where you were when you wrote it.", keys: ["⌥⌘N open or close", "Return save", "Esc close"] },
  "fx-card": { name: "Effects", does: "The effects on the selected clip or set. + Noise editor, + EQ and + Reverb add one; a name opens its window, the same as on the Desk. A clip's effects run before the channel's modules and are rendered into the clip's own audio, so its reverb rings on past the clip's end. On a set, one setting runs on every clip of the set.", keys: ["Esc close"], tip: "Badges on the clip say which effects it runs; hatching means its audio is being made again." },
  "noise-editor": { name: "Noise editor", does: "A picture of the clip's sound: time left to right, pitch low to high, brighter where it is louder. ⌘ or Ctrl + wheel zooms time, ⌥ + wheel zooms pitch, ⇧ + wheel scrolls; the strip above shows the whole clip and the ruler moves the playhead. Pick Noise sample and drag a box over a stretch where only the noise is heard; the editor learns that noise and takes it out. Pick Treat area and drag where it should be taken out; with no treat area the whole clip is treated, and outside a treat area nothing changes. Click a box to pick it, drag to move it, Delete to remove it, or type exact edges in the table. The tiles say how far the noise went down and how sure the model is.", keys: ["Delete remove the picked box", "⌘Z undo"], tip: "A longer noise sample gives a steadier model. If the voice sounds watery, lower Reduction." },
  "tier-bar": { name: "Set tiers", does: "Tier 1 is every clip on its own. Each tier from 2 to 9 is one way of cutting the clips into sets; a small number counts a tier's sets. In a tier above 1, clicking a clip picks up its whole set.", keys: ["1 … 9 switch tier", "⌘G make a set", "⇧⌘G break it"] },
  "context-strip": { name: "Context strip", does: "The options for what is selected, and only those. It hides while you drag.", tip: "After ⌘G it asks for the set's name: type and press Return, or just carry on to keep the suggestion." },
  "takes-label": { name: "Takes", does: "This channel has other takes. Highlight a stretch on it, or select a clip, and press ↓ or ↑ to hear each take there, or Original. A run of presses is one ⌘Z.", tip: "Comping is doing this stretch by stretch. Recording over the channel with ⇧R adds a take." },
  "send-comp": { name: "Send compensation", does: "A send adds its return to the mix, so the channel gets louder and its tone shifts. Compensation measures that from two renders and corrects the channel: Tone with three broad EQ bands (at most ±4 dB), Tone + Level with a fader offset too (at most ±3 dB). Several sends on one channel are solved together. Strength scales the result. While something changes it keeps the last solve and shows as out of date, then solves again; Lock keeps the solve as it is. Limited means the return is as loud as the dry somewhere, so the EQ cannot fix it.", keys: [], tip: "A loudness match is not a perceptual match: lower Strength if the dry sound feels too far forward." },
  "lanes-toggle": { name: "Lanes beneath the channel", does: "Shows or hides the channel's automation lanes in a band beneath its row on the Deck: the fader, the pan and each send, as their active pass. Edit them in the Automation room.", keys: ["hold A and click the channel"] },
  "lane": { name: "Automation lane", does: "How a control moves over time, on the Deck's time axis. Click adds a point (held to the grid's eighths), drag a point to move it, drag on empty space to pick the points it covers, Delete removes the picked points. Each change is one step. The head shows the value at the playhead.", keys: ["⌘ magnet off", "⇧ keeps time", "⌥ copies", "Delete remove", "⌘Z undo"], tip: "Ride a control live instead: hold A and click a fader, a pan or a send in the Desk, then play and move it." },
  "zone:beat": { name: "Beat tick", does: "One beat of the grid in the tempo lane. Drag it to where the beat really falls: its neighbours follow, fading out over about two beats, and the moved beat gets a dot and holds still from then on. Beats stay at least 120 ms apart. Each drag is one step.", keys: ["⇧ every later beat moves too", "⌥ only this beat", "⌘Z undo"], tip: "Fix the doubtful beats (amber ?) this way after Follow the music; N visits them." },
  "zone:grab": { name: "Lower half of a clip", does: "Drag to move the clip, in time or to another channel.", keys: ["⇧ keeps the time", "⌥ copies", "⌘ magnet off"] },
  "deck-scroll": { name: "Scroll slider", does: "Moves the view along the session. While playing, the view pages when the playhead passes 94 % of the width.", keys: ["⇧ + wheel scrolls", "sideways wheel scrolls"] },
  "deck-zoom": { name: "Zoom", does: "− and + zoom out and in around the playhead (or the middle); Fit shows the whole session. Double-click a clip to fill the view with it.", keys: ["+ − zoom", "0 fits", "⌘ + wheel zooms around the pointer"] },
  "deck-hint": { name: "Hint line", does: "Says what a drag in the zone under the pointer would do." },
  // The Desk
  "add-channel": { name: "New channel", does: "Adds an empty channel strip." },
  "add-aux": { name: "New aux", does: "Adds an aux strip. Channels feed it through their Send tile, and its reverb is rendered rather than run live." },
  "remove-strip": { name: "Remove strip", does: "Removes the strip and what feeds it. One step, so ⌘Z brings it back." },
  "master": { name: "Master", does: "The final sum. Its modules (the Maximizer for now) render over the whole song in the background; until the render is ready the mix plays without them, and the strip says so. Its fader comes after them.", tip: "The master order is Master EQ, Master Compressor, Maximizer, then Metering." },
  "add-master-module": { name: "Add master module", does: "Adds a module to the master, in its place in the master order. One of each." },
  "tile:meq": { name: "Master EQ", does: "One set of bands on the whole mix. Each band acts on Both sides, the Middle or the Sides, and is static or dynamic: a dynamic band moves by its Range while its part of the mix is louder (or quieter) than its Threshold, and says how much of the song it was active.", keys: ["Double-click the graph adds a bell", "Arrows nudge the selected band, ⌥ finer", "Delete removes it", "⌥-click the tile bypasses"] },
  "tile:metrics": { name: "Master Metrics", does: "Reads the whole song as the master's modules leave it, before the master fader: loudness (integrated, range, short-term maximum), true and sample peak, RMS, peak to loudness, crest factor, DC offset, mono-fold loss, L − R and S − M. It never changes a sample and never judges.", keys: ["⌥-click bypasses", "Delete removes"] },
  "tile:mcomp": { name: "Master Compressor", does: "The Compressor on the whole mix: the same curve, timing and measure, rendered over the whole song with the rest of the master.", keys: ["⌥-click bypasses", "Delete removes"] },
  "tile:maximizer": { name: "Maximizer", does: "Lift raises quiet material, Squeeze gently lowers loud material, then a soft limiter keeps every true peak under the ceiling (−1 dBTP by default). With every stage at 0 only the ceiling acts.", keys: ["⌥-click bypasses", "Delete removes"] },
  "add-module": { name: "Add module", does: "Adds a module to the strip at its usual place in the chain. Its window opens from its tile." },
  "tile:U": { name: "Utility", does: "Trim gain before everything else on the strip. Click opens its window.", keys: ["⌥-click bypasses", "⌥-drag onto another strip copies its settings", "⌘C copies, ⌘V pastes on the selected strip"] },
  "tile:eq": { name: "EQ", does: "Shapes the tone with up to eight bands. Runs on the live path. Click opens its window.", keys: ["⌥-click bypasses", "Delete removes", "drag moves it in the chain", "⌥-drag onto another strip copies its settings", "⌘C copies, ⌘V pastes on the selected strip"] },
  "tile:comp": { name: "Compressor", does: "Evens out the level with a drawn curve. Runs on the live path. Click opens its window.", keys: ["⌥-click bypasses", "Delete removes", "drag moves it in the chain", "⌥-drag onto another strip copies its settings", "⌘C copies, ⌘V pastes on the selected strip"] },
  "tile:reverb": { name: "Reverb", does: "A hall on an aux, rendered in the background. Hatched means out of date, a moving bar means rendering, solid means ready.", keys: ["⌥-click bypasses", "Delete removes", "drag moves it in the chain", "⌥-drag onto another strip copies its settings", "⌘C copies, ⌘V pastes on the selected strip"] },
  "tile:rider": { name: "Smart-rider", does: "Rides the channel's level for you. It reads the signal at its place in the chain (after the Compressor, if there is one) and writes a ride into the fader lane, applied at the fader after the whole chain. It finds pops and clicks, sibilants and breaths, and levels phrases toward the whole performance (the Leveler). Hatched means the analysis is out of date, a moving bar means it is running, solid means ready.", keys: ["⌥-click bypasses", "Delete removes", "drag moves it in the chain"] },
  "smart-rider": { name: "Smart-rider", does: "Intensity scales every ride (0 to 200 %); Range is a limit, not a target. Each detector card switches its detector, sets how readily it reacts and how strongly it rides. The Reading shows the ride over the whole song, with the events above it and pinned regions as solid bars. The events list is the review: step with N and P, Return accepts a ride (pins it as it is), Delete dismisses it (pins it flat). A pinned region is never overwritten when Smart-rider runs again; ⌥-click it to give it back. Type a depth for the picked event to set it by hand.", keys: ["N / P next and previous event", "Return accept", "Delete dismiss, or give back a pinned one", "hold B hear without the ride", "hold D hear only what it removes"], tip: "Check the biggest rides first and leave the rest." },
  "ride-lane": { name: "Smart-rider ride", does: "The ride Smart-rider writes into this channel's fader lane, around 0 dB: cuts fill down, lifts fill up. Ticks above mark what it found (tallest for pops and clicks, middle for sibilants and breaths, lowest for phrases); a solid bar with a pin marks a pinned region, which a new analysis never changes. Click to place the playhead.", keys: ["⌥-click a pinned region to give it back to Smart-rider"], tip: "Review and edit the rides in Smart-rider's window on the Desk." },
  "tile:send": { name: "Send", does: "How much of this channel feeds each aux. Click opens its window." },
  "tile:pan": { name: "Pan+", does: "Places the channel: between the speakers in Stereo, and around the head by angle, height and distance in Binaural. Click opens its window.", keys: ["⌥-drag onto another strip copies it"] },
  "pan-plus": { name: "Pan+", does: "The Mono, Stereo and Binaural tabs choose what you hear and what Export bounces, for the whole project. Link ties the binaural angle to the pan; Reset puts the place back. In Binaural, drag the puck on the scene for angle and distance and use the height strip beside it. With Motion armed, play and drag: the puck writes a path, kept as a pass when you let go, gliding back to the old path over half a second. Until a channel's binaural render is ready it plays a stand-in, a plain azimuth pan, and the status line names it.", keys: ["← / → turn 5° (⌥ 1°)", "↑ / ↓ nearer or further", "Home ahead at the default distance"], tip: "Listen to Binaural on headphones only." },
  "fader": { name: "Fader", does: "The channel's level, from −∞ to +6 dB. A drag is one step.", keys: ["↑↓ steps 0.5 dB", "⌥ fine", "Home 0 dB", "hold A and click to arm automation"], tip: "Moving an armed fader while playing records a ride; Return keeps it, Esc discards it." },
  "meter": { name: "Meter", does: "The strip's peak level after the fader, left and right." },
  "name": { name: "Strip name", does: "The strip's name.", keys: ["double-click or Return renames"] },
  "eq-graph": { name: "EQ graph", does: "The EQ's response. Drag a band's point to change its frequency and gain." },
  "comp-curve": { name: "Compressor curve", does: "Input level against output level. Drag a node to bend the curve; the ends stay fixed." },
  // Panels
  "input-choice": { name: "Record from", does: "Which input a take records: input 1 or 2 as a mono take, or inputs 1 and 2 as a stereo take." },
  "input-meter": { name: "Input level", does: "The level coming in on each input, before anything is recorded. Keep the loudest moments below the top." },
  "round-trip": { name: "Round trip", does: "How late the recorded sound comes back after it was played, in samples. Takes are placed earlier by this much.", tip: "Calibrate with a cable from an output to the input; the result is kept for this interface and rate." },
  "save-dialog": { name: "Save", does: "Saves a new version with an optional note. Older versions are never overwritten." },
  "projects-panel": { name: "Projects", does: "Every project in the workspace with its versions. Opening one saves the current project first, so nothing is lost." },
  "restore": { name: "Restore autosave", does: "An autosave newer than the saved version was found. Restore puts it back as one step, so ⌘Z returns to the saved version." },
  "history-window": { name: "History window", does: "Every step, by channel and category. A switch turns one step off while the steps after it keep their effect; Go back undoes it and everything after.", keys: ["Y opens or closes", "⌘Z undoes a switch"] },
  "export-panel": { name: "Export", does: "Choose the range and bit depth, render, then save. The file's hash, loudness and true peak are shown before saving." },
  "input-panel": { name: "Audio input", does: "The interface that opened, which inputs a take records, the input levels and the round trip. Calibrate sends a click out and measures how late it comes back.", tip: "Connect an output to the input with a cable before calibrating." },
  "guide-bar": { name: "Guide", does: "While the Guide is on, pointing at anything shows what it is. Nothing is clicked or changed by pointing.", keys: ["H or F1 on or off", "? shortcut sheet", "Esc closes"] },
  "tour": { name: "Tour", does: "Short tasks that teach one feature each. A step is marked done when the feature is actually used." },
};

/** The shortcut sheet (?), in the draft's groups (p. 37). Only keys that work in this build. */
export const SHORTCUTS: readonly { readonly group: string; readonly keys: readonly (readonly [string, string])[] }[] = [
  { group: "Playing and listening", keys: [["Space", "Play or stop"], ["Esc", "Stop playback, then clear the selection"]] },
  { group: "On the timeline (mouse)", keys: [["⌘ while dragging", "Magnet off"], ["⇧ while dragging", "Keep the time"], ["⌥ while dragging", "Copy instead of moving"], ["⇧-click", "Add or remove a clip from the selection"], ["⌥-click on gain", "Set 0 dB"]] },
  { group: "Copy, cut and paste", keys: [["⌘C", "Copy the highlighted area or the selected clips, as they play"], ["⌘X", "Cut: copy, then remove (an area leaves the gap)"], ["⌘V", "Paste at the playhead on the selected channel, as takes"], ["⇧⌘V", "Paste in place: same time, the selected channel"], ["⇧⌘X", "Ripple cut: take the highlighted beats out of every channel; later material and the grid move up"], ["⌘D", "Duplicate right after itself"], ["Delete or Backspace", "Delete the selected clips or area"], ["⌘A", "Highlight every channel, the whole length"]] },
  { group: "Fixing timing", keys: [["hold G", "Snap: see where the selected clips' hit lands; release to apply, Esc cancels"], ["⇧G / ⌥G", "Snap to the earlier / later line"], ["G with part of a clip highlighted", "Make its strongest hit the clip's anchor and snap by it"], ["Q / ⇧Q", "Quantize each note onto the grid, or halfway; nothing is stretched"], ["T", "Sync: line the selected clip's channel up with the band"], ["⇧T", "Sync only the selected clips or the highlighted stretch"], ["⌥T", "Sync by tapping Space along with the band, then the part"], ["⌥K", "Follow the music: the grid takes the beats of the first channel"], ["⇧⌥K", "Follow the selected channel"], ["N", "Show the next doubtful beat"]] },
  { group: "Sets and tiers", keys: [["⌘G", "Make a set of the selected clips, or of the pieces of the highlighted area"], ["⇧⌘G", "Break the selected set"], ["1 … 9", "Switch set tier"], ["⇧-click", "Add a clip with its set; with a set selected, add it to or remove it from the set"], ["⇧-drag", "Select every clip the area touches, with their sets"]] },
  { group: "Takes", keys: [["↓ / ↑", "Next / previous take for the highlighted stretch or selected clip, then Original"], ["Delete on a take", "Remove it; the original is back underneath"]] },
  { group: "Undo", keys: [["⌘Z", "Undo"], ["⇧⌘Z or ⌘Y", "Redo"], ["Y", "History window"]] },
  { group: "The mouse, view and recording", keys: [["+ / −", "Zoom in, zoom out"], ["0", "Fit the session"], ["⌘ + wheel", "Zoom around the pointer; ⇧ + wheel scrolls sideways"], ["Double-click a clip", "Zoom until it fills the view"], ["E / ⇧E", "Channel height step / reset all"], ["⇧R", "Punch-in record on or off"]] },
  { group: "The Desk", keys: [["@", "Switch between the Deck and the Desk"], ["⌥-drag a tile", "Copy its settings onto another strip"], ["⌘C on a tile, ⌘V", "Copy its settings onto the selected strip"], ["M / S", "Mute / solo the selected strip"], ["hold A + click", "Arm a fader's automation"], ["Return / Esc", "Keep / discard a recorded ride"], ["⌥-click a tile", "Bypass the module"]] },
  { group: "The project", keys: [["⌘S", "Save the open version"], ["⇧⌘S", "Save a new version with a note"], ["⌘O", "Projects"], ["⌘N", "New project"]] },
  { group: "Help", keys: [["H or F1", "The Guide"], ["?", "This sheet"]] },
];

/** The Deck's tour (p. 37). A step is available once its feature is built. */
export interface TourStep {
  readonly n: number;
  readonly step: string;
  readonly setsUp: string;
  readonly teaches: string;
  readonly available: boolean;
}

export const TOUR: readonly TourStep[] = [
  { n: 1, step: "Make the grid follow the drums", setsUp: "Whole session in view, nothing selected", teaches: "Follow the music", available: false },
  { n: 2, step: "Snap the bass onto the beat", setsUp: "First bass clip selected", teaches: "Hold G; ⇧G, ⌥G", available: false },
  { n: 3, step: "Line the pulse up with the band", setsUp: "First pulse clip selected", teaches: "T, ⇧T, ⌥T, dragging the clip", available: false },
  { n: 4, step: "Crossfade the two keys takes", setsUp: "The area around the join selected", teaches: "Magic crossfade", available: false },
  { n: 5, step: "Ask the same of the bass join", setsUp: "The area around the bass join selected", teaches: "A refusal that explains itself", available: false },
  { n: 6, step: "Tighten the guitar without stretching", setsUp: "First guitar clip selected", teaches: "Quantize, ⇧Q, the automatic group", available: false },
  { n: 7, step: "Group clips across channels", setsUp: "Three clips on three channels selected", teaches: "⌘G, naming, tiers, Shift editing", available: false },
  { n: 8, step: "Level things out with one key", setsUp: "Guitar clip selected", teaches: "L, ⇧L, ⌥L", available: false },
  { n: 9, step: "Put one bar of guitar from take 2", setsUp: "Bar 4 of guitar highlighted", teaches: "↓, ↑, Original; one ⌘Z", available: false },
  { n: 10, step: "Comp the lead from three takes", setsUp: "Bar 1 of the empty lead highlighted", teaches: "Comping; automatic line-up", available: false },
  { n: 11, step: "Nudge a take by hand", setsUp: "A take on the lead selected", teaches: "Dragging the audio; Shift", available: false },
  { n: 12, step: "Copy an area between channels", setsUp: "Bars 1–2 of guitar highlighted", teaches: "Dragging an area, Option, Shift", available: false },
  { n: 13, step: "Punch in on the lead", setsUp: "The selected channel armed, bars 3–4 highlighted", teaches: "⇧R", available: true },
  { n: 14, step: "Switch one edit off without undoing the rest", setsUp: "History window open", teaches: "History", available: true },
  { n: 15, step: "Listen at half speed, and hold B", setsUp: "Half speed playing", teaches: "⇧Space, Pitch kept / Tape, hold B", available: false },
];
