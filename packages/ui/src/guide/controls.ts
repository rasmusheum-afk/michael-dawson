// What H's card says about a single button, dial or choice inside a part of Michael Dawson (owner's
// notes, 2026-12-21: "the description for «handoff bundle» is «a choice in what to export»! Duh.").
// Keyed by the part's Guide key, then by how the control's name begins, the longest first. "*"
// holds the controls every window shares. A control without a text here shows its tooltip when that
// says something, else the part's own card; it never shows only what kind of control it is.

type Texts = Readonly<Record<string, string>>;

const MUTE = "Silences this engine so you can hear what the sound loses without it. If you don't miss it, leave it off.";
const EVEN = "Gives every engine the same share again, as a fresh start when the borders have become a tangle.";
const PLAY = "Plays from where the playhead is, and stops. Space does the same. The changes you make are heard while it plays.";

export const CONTROL_CARDS: Readonly<Record<string, Texts>> = {
  "*": {
    "Close ": "Closes the window. What you set stays set, and you can open it again from its tile or the top bar.",
    "Bypass ": "Switches the effect off without losing its settings, for as long as you like. Unlike holding B, this is part of the song and of the export.",
    "On: bypass ": "The effect is on. Click to switch it off without losing its settings. Unlike holding B, this is part of the song and of the export.",
    "Remove ": "Takes the effect off the strip, with its settings. ⌘Z brings it back as it was. To hear the song without it for a moment, hold B instead.",
    "Mute ": MUTE,
    "Solo ": "Lets you hear this engine alone while you set it. Judge the result with all of them on again.",
    "Trim, ": "How loud this engine is against the others. Use it when one is right in character but too strong or too weak.",
    "Playhead in the song": "Where you are in the song. Drag to move, or use ← → for 5 seconds at a time.",
    "Reset all": "Puts every setting in this window back to where it started, in one step you can undo.",
  },
  "rooms": {
    "Deck": "Where the song is put together: recording, cutting, moving, swapping and crossfading clips along the timeline.",
    "Desk": "Where the song is mixed: one strip per channel with its level, place, effects and reverb sends, and the master at the end.",
    "Automation": "Where controls are made to move as the song plays: a fader that rises into the chorus, a reverb that opens on the last word. What you ride live on the Desk is drawn here.",
  },
  "tier-bar": {
    "Tier 1,": "Every clip on its own, with no groups. Go here when you want to edit one clip that belongs to a set, without breaking the set.",
    "Tier ": "One way of grouping your clips. The number shows how many sets it has. Press ⌘G with some clips selected to make a set here, and clicking any of them then picks up all.",
  },
  "deck-zoom": {
    "Zoom out": "Shows more of the song at once, to see its shape or find another part. Key −.",
    "Zoom in": "Shows less of the song in more detail, for precise cuts. Finer grid lines appear, and the magnet holds to them. Key +.",
    "Fit the session": "Zooms so that the whole song fits the screen. The quickest way back when you are lost. Key 0.",
  },
  "context-strip": {
    "FX": "Effects for this piece of audio only. Try one, press Render, and the result takes the clip's place. The untreated clip is one ↑ or ↓ away. Key F.",
    "Snap": "Moves the clip so that its first hit lands on the nearest grid line, for a part that came in slightly early or late. Hold G to see where it would go before you let go.",
    "Quantize": "Tightens a loose performance by cutting it into notes and putting each on the grid. Nothing is stretched, so it sounds natural, but some looseness is what makes it human: ⇧Q goes halfway.",
    "Sync": "Lines a whole part up with the rest of the band when it was recorded late or early throughout. It moves the part in one piece, so the player's own timing is kept. Key T.",
    "Normalize": "Sets the clip to a standard loudness, so clips from different recordings start out even and the channel's effects react alike. Only the level changes. Key L.",
    "Swap": "Replaces what you highlighted with the same moment from another recording. Press ↑ or ↓ until you hear the one you want. What goes in is an ordinary clip.",
    "In library": "Shows the audio file this clip was cut from, so you can see what else you have from that session, or where it is filed.",
    "All uses": "Selects every clip cut from the same file, so you can mute, move or treat them all at once.",
    "Split": "Cuts here, so the two pieces can be moved, faded or replaced separately. It sounds the same until you change one of them. With an area highlighted, it cuts that part out as its own clip. Key C.",
    "Trim start here": "Removes what comes before the playhead from this clip. Play up to the moment you want it to start, stop, and press.",
    "Trim end here": "Removes what comes after the playhead from this clip. The recording itself is kept, so you can pull the edge out again.",
    "Meet previous": "Pulls the clip up against the end of the one before, closing the gap or the overlap between them. Key [.",
    "Meet next": "Pushes the clip up against the start of the one after, closing the gap or the overlap between them. Key ].",
    "Crossfade": "Blends the clip into the one next to it, to hide the cut between them.",
  },
  "fx-card": {
    "Tape start": "The sound gets up to speed, like a tape machine being switched on. A way into a phrase that people notice.",
    "Tape stop": "The sound slows down and sinks to a halt, like a tape machine being switched off. Often used on the last beat before a break.",
    "Clip gain": "Draws the level along the clip by hand: hide a cough, lift the end of a line. It comes before the channel's effects, so the compressor gets an easier job.",
    "Reverse": "Turns the audio backwards. On a cymbal or a piano chord it makes a swell that leads into the next beat.",
    "Ø Polarity": "Turns the waveform upside down. If two microphones on the same source sound thin together, flip one of them and see if the body comes back.",
    "Noise editor": "Removes hiss, hum and other steady noise, after you have shown it a pause where only the noise is heard.",
    "Pitch": "Helps an out-of-tune voice towards the melody you have written on a melody lane.",
    "EQ": "Changes the tone of this clip alone. Use it when one phrase sounds different from the rest because the singer moved.",
    "Spectral Attenuator": "Takes the pain out of whistling, ringing and harsh notes without dulling the rest.",
    "Saturation": "Adds warmth or grit. On one word it draws attention to it; on a thin clip it adds body.",
    "Bloom": "Lets piano strings ring along with the clip, for a halo that is in key.",
    "Chorus": "Turns one voice or instrument into several, or sets it moving.",
    "Delay": "Echoes on just this clip. On the last word of a line they fill the pause that follows.",
    "Reverb": "A space around this clip only. For a whole channel, use a Send to an aux instead, so everything shares the same room.",
    "Dither": "Lowers the bit depth so you can hear the grit of old samplers. For ordinary exports you don't need it.",
    "Render": "Writes the result as a new audio file and puts it in place of the selection. Until you press it, you are only trying the effect. ↑ or ↓ brings back the untreated clip.",
    "Discard": "Drops the effect you are trying and leaves the clip as it was.",
  },
  "window": {
    "Auto-gain": "Plays the effect at the same loudness as the untreated clip. Otherwise the louder of the two would win, whether it sounds better or not.",
    "Render": "Writes the result as a new audio file and puts it in place of the selection. Until you press it, you are only trying the effect. ↑ or ↓ brings back the untreated clip.",
    "Discard": "Drops the effect you are trying and leaves the clip as it was.",
  },
  // ---- Export ----
  "export-what": {
    "Mix": "The finished song as one file, the way you hear it, master included. This is what you send to listeners, streaming services or a mastering engineer.",
    "Stems": "One file per channel, all equally long, so they line up in any program. For a remix, a live show or a mix engineer. They are taken before the master, so whoever gets them can finish the song their own way.",
    "Handoff bundle": "For someone who will carry on with the song in Logic, Pro Tools or another program. They get every channel as audio, the tempo and chords as MIDI, your notes and the original recordings, in one folder. Everything starts at bar 1, so it lines up when they drop it in.",
  },
  "export-mixes": {
    "Mono": "Everything in one channel, as heard from a phone, a kitchen radio or many club systems. Useful as a check, and some venues ask for it.",
    "Stereo": "Left and right, for speakers and headphones. The version nearly everybody will hear, and the one distributors want.",
    "Binaural": "For headphones only: the instruments sit around the listener's head. On speakers it sounds coloured, so send it as an extra version and not as the main one.",
  },
  "export-format": {
    "WAV": "Uncompressed, with nothing lost. Send this to distributors, mastering and other studios. About 15 MB a minute at 24-bit.",
    "MP3": "Small, and it plays on everything. Good for sending a mix to the band. It is written at 320 kbps, where few people can hear the difference, but don't use it for further work: each round loses a little more.",
    "Opus": "A newer format that sounds better than MP3 at the same size, and is smaller here. Browsers and most phones play it; some older players and cars don't.",
  },
  "export-panel": {
    "Close Export": "Closes Export. Files you have already saved are safe; ones you have only rendered are dropped.",
    "Whole project": "From the start of the song until the last echo has died away.",
    "Highlighted area": "Only the stretch you highlighted on the Deck, for sending a chorus for comments or making a loop.",
    "16-bit": "CD quality and the smallest WAV. Fine as a finished file, but leaves less room for further work.",
    "24-bit": "What studios and distributors expect. Choose this if you aren't sure.",
    "32-bit float": "Cannot clip, even if the mix goes over the top. For handing the mix to somebody who will process it further; not for listeners.",
    "Render": "Calculates the files and shows how loud they are and how high they peak. Nothing is saved to the disk until you press Save.",
  },
  // ---- Projects, library, history, settings ----
  "projects-panel": {
    "New project": "Starts an empty song. The one you have open is saved first.",
    "Reopen last session": "Opens the song you were working on last time, with changes that were only autosaved.",
    "Save new version": "Keeps the song as it is now under a new version number, with a note if you like. Do it before you try something drastic.",
    "Open": "Opens this version. The song you have open is saved first, and newer versions stay where they are.",
  },
  "save-dialog": {
    "Close save": "Closes without saving a version. Your work is still autosaved.",
    "Project name": "What the song is called in your list of projects, and what its folder is named.",
    "Version note": "What is special about this version. “Before cutting verse 2” is worth more in a month than a date.",
    "Save": "Writes the version. Earlier versions are never overwritten.",
  },
  "library": {
    "Not in a channel": "Files that aren't filed under any channel. They can still be swapped in, but come last. Drag one onto a channel's folder to bring it forward.",
    "AudioLibrary": "The folder on disk as it really is, with every file whatever channel it belongs to.",
    "Rename": "Gives the folder another name on disk. Clips that use its files keep working.",
    "Deleted": "Files you deleted, kept until you empty them out. If you miss a recording, look here first.",
    "Search the whole library": "Finds files by name in every folder, not only the open one.",
    "Move the picked file to a channel's folder": "Files the recording under a channel, so ↑ ↓ on that channel offers it early. The clips that use it don't change.",
    "New folder": "A folder on disk to keep things in order. Only folders belonging to channels affect what ↑ ↓ offers first.",
    "Add files": "Copies files in without putting them in the song. They wait here until you drag them out or swap them in with ↑ ↓.",
    "Sync": "Opens the file against the song's bars and chords, so you can say where it belongs. After that, any piece of it you swap in is in time.",
    "Place on": "Puts the whole file on the channel as one clip, at its place in the song if it has one.",
    "Delete": "Moves the file to Deleted, where you can get it back. It is refused while a clip in the song plays the file.",
    "Show the ": "Lists the clips cut from this file and where they are in the song. Clips aren't shown in the Library until you ask for them here.",
    "Hide the ": "Folds the list of clips away again.",
  },
  "library-channels": { "": "The recordings filed under this channel. When you press ↑ or ↓ over a highlight there, these are offered before anything else. Drag files in to file them." },
  "history-window": {
    "In order": "Shows the steps as you took them, latest first.",
    "By kind": "Groups the steps by what they did: edits, timing, levels. Good for finding “that fade I made”.",
    "By channel": "Groups the steps by channel, so you can see everything that was done to the voice, for example.",
    "Edits": "Shows only cutting, moving, copying and deleting.",
    "Timing": "Shows only what moved audio in time: snap, quantize, sync and the grid.",
    "Takes": "Shows only the clips that were swapped for another recording.",
    "Fades": "Shows only fades and changes of clip level.",
    "Crossfades": "Shows only the joins between clips, ordinary and magic.",
    "Groups": "Shows only the sets you made and broke.",
    "Switch off": "Takes this one step out of the song and keeps everything you did after it. Switch it on again to compare. If a later step depends on it, MD tells you.",
    "Switch on": "Puts this step back into the song.",
    "Go back": "Returns the song to how it was just before this step. The later steps can be brought back with ⇧⌘Z until you make a new change.",
  },
  "settings-panel": { "Measure again": "Counts the memory and disk space in use right now." },
  "text-size": {
    "100": "The standard size, with the most room for the song.",
    "115": "A little larger. A good first step if you find yourself leaning towards the screen.",
    "130": "Clearly larger, for a big screen at a distance.",
    "150": "The largest. Panels take more space, so you may have to scroll in some windows.",
  },
  // ---- Recording ----
  "input-panel": { "Arm the selected": "Gets the selected channel ready, so the next press of Space records on it. Key R." },
  "input-choice": {
    "Input 1 (mono)": "One microphone or instrument in the first socket. A single voice should be recorded in mono; you place it left or right later.",
    "Input 2 (mono)": "One microphone or instrument in the second socket of your interface.",
    "Inputs 1 + 2": "Two sources that belong together as left and right, such as a keyboard or a pair of microphones on a piano. Not for two different singers: then you couldn't treat them separately.",
  },
  "round-trip": {
    "Calibrate": "Plays a click and times its way through your interface and back. Connect an output to an input with a cable first. Do it once for each interface.",
    "Round trip": "The delay of your equipment, in samples. Recordings are moved earlier by this much. If they still sound late, raise it a little.",
  },
  // ---- Desk ----
  "-": {
    "Utility gain": "How strong the signal is when it enters the chain. Lower it if everything after it seems to overreact.",
    "Send to": "How much of this channel goes to that reverb or echo. Turn it up until you hear the effect, then back a little.",
    "Filter lanes by name": "Shows only the lanes whose names match, when a song has more of them than fit on the screen.",
    "Add a lane": "Chooses a control you want to have move over time. Its lane appears with the value it has now.",
    "Choose a file": "Copies a record from your computer into the References folder, so you can compare your mix with it in any song.",
  },
  "master-format": {
    "Mono": "Hear the song as a phone or a single speaker plays it. If something disappears here, it is too wide or out of phase.",
    "Stereo": "The normal mix, for speakers and headphones. The dot tells you whether it is up to date.",
    "Binaural": "Hear the instruments placed around your head. Put on headphones; on speakers it doesn't work.",
  },
  "monitor-setups": {
    "Flat": "The mix as it is. Make your decisions here, and use the others to check them.",
    "Mix Cubes": "A small speaker with no real bass and a lot of middle. If the voice and the melody hold up here, they will on a phone or a TV too.",
    "NS10s": "The harsh little studio speakers half the world's hits were mixed on. They are unkind to bad middles, and that is the point.",
    "Bedroom": "A small, dull room with a boom in the bass, as most people have. Hear whether the low end gets out of hand.",
    "Kitchen": "A hard, bright room with echo between the walls. Hear whether the words are still clear.",
    "Stairwell": "Three seconds of echo, the worst case. What still stands out here is what your mix is really about.",
  },
  "auto-gain": {
    "": "Keeps the output as loud as the input, so you judge the tone and not the volume. The number is how much it corrects right now.",
  },
  "add-menu": {
    "EQ": "Shapes the tone: remove rumble, clear mud, add air. Usually the first thing a channel needs.",
    "Compressor": "Evens out the level so that the part stays in place in the mix. Also has a gate for noise between phrases.",
    "Smart-rider": "Follows a voice and moves its level, so every word is heard, and holds back breaths and sharp “s” sounds.",
    "Saturation": "Adds overtones as tape or tubes do. Gives body to thin sounds and helps bass be heard on small speakers.",
    "Chorus": "Makes one sound seem like several, or sets it moving. For guitars, organs, pads and backing vocals.",
    "Delay": "Echoes. In tempo they fill the gaps between phrases, and they leave words clearer than reverb does.",
    "Volume shaper": "Ducks this channel whenever another one hits, so that the bass makes room for the kick, for example.",
    "Bloom": "Piano strings that ring along in the key of the song. A tuned halo, more musical than a room.",
    "Reverb": "Four kinds of space in one. On an aux, many channels can share it and sound as if they are in the same room.",
    "Master EQ": "Broad tone corrections for the finished mix, with other records drawn behind it for comparison.",
    "Master Compressor": "Holds the whole mix together. A decibel or two is enough.",
    "Maximizer": "Makes the song loud and stops peaks from distorting. Goes last.",
    "Master Metrics": "Measures loudness, balance and width of the finished song. It changes nothing you hear.",
  },
  // ---- EQ ----
  "eq-range": {
    "±6": "For fine work: small moves look as large as they sound.",
    "±12": "Covers what most sounds need.",
    "±18": "For heavier shaping.",
    "±36": "Shows everything, including steep cuts and notches.",
  },
  "eq-view": {
    "All": "Work on the whole sound. Use this unless you have a reason not to.",
    "Mid": "Work on what is in the centre, usually voice, bass, kick and snare, against the sides.",
    "Side": "Work on what makes the sound wide, against the centre. Cutting lows here tightens the bass.",
    "Left": "Work on the left channel against the right, for a recording that is duller on one side.",
    "Right": "Work on the right channel against the left, for a recording that is duller on one side.",
  },
  "eq-listen": {
    "Output": "Back to hearing everything. If the sound seems hollow or one-sided, check that this is the one that's lit.",
    "Mono": "Left and right added together. If the sound gets thinner, its two sides are working against each other.",
    "Mid": "Only the centre. Hold ⌥M to hear it for a moment.",
    "Side": "Only what makes it wide, mostly room and reverb. Hold ⌥S to hear it for a moment.",
    "Left": "Only the left channel. Hold ⌥L to hear it for a moment.",
    "Right": "Only the right channel. Hold ⌥R to hear it for a moment.",
  },
  "eq-chips": { "+ Add point": "Puts a new point at 1 kHz, for you to drag to where you need it. Double-clicking the graph does it where you point." },
  "eq-sweep": {
    "Listen to the sweep": "Plays the channel through a narrow window you can move along the spectrum. Search for the place where the sound gets unpleasant.",
    "Sweep frequency value": "The frequency you are listening at. Type one if you know it, 50 Hz for mains hum for example.",
    "Sweep frequency": "Drag along until the ringing or boom is at its strongest. The bumps in the picture are good places to try.",
    "Width": "How much on either side is included. Narrow it until only the problem is left, so that the cut does no harm around it.",
    "Depth of the cut": "How much is taken away. Start at 6 dB; more than 10 usually leaves a hole.",
    "The difference": "Hear only what the cut would remove. It should sound ugly. If it sounds like the instrument, move on.",
    "With the cut": "Hear the sound with the problem removed, and decide if it is better.",
    "Make it a static cut": "Turns what you found into a point that always cuts. For ringing that never stops.",
    "Make it a dynamic cut": "Turns what you found into a point that cuts only when it gets too loud. For a note that rings now and then.",
    "‹ Peak": "Jumps to the next bump below. A quick way through the likely suspects.",
    "Peak ›": "Jumps to the next bump above. A quick way through the likely suspects.",
  },
  // ---- Compressor ----
  "comp-controls": {
    "Threshold": "How loud the sound must be before it is turned down. Lower it until the loud words are caught and the quiet ones aren't.",
    "Ratio": "How firmly loud moments are held. 2:1 is a gentle hand on a voice, 4:1 is firm, 10:1 and up is a wall.",
    "Knee level": "How gradually it starts working around the threshold. Wide is hard to notice, narrow is more definite.",
    "Knee Q": "The shape of that transition, from an even curve to a sharper one. A matter of taste, and small.",
    "Attack": "How quickly it reacts. Slow lets the start of a drum or a consonant through and keeps the punch; fast softens it.",
    "Release": "How quickly it lets go. In time with the music it breathes; too quick and it flutters, too slow and it never lets go.",
    "Lookahead": "Lets it see what is coming, so that even sudden peaks are caught gently. MD makes up for the delay.",
    "Gate threshold": "Everything below this is turned down. Set it between the noise in the pauses and the softest note you want to keep.",
    "Gate range": "How far down the pauses go. Six to twelve decibels sounds natural; total silence draws attention to itself.",
    "Gate knee width": "How gradually the gate closes around its threshold. Wider keeps soft endings from being chopped.",
    "Gate attack": "How fast the gate opens when the sound returns. Too slow and the first consonant is lost.",
    "Gate release": "How slowly the gate closes. Long enough for a note to die away on its own.",
    "What the compressor reads": "Loudness follows what the ear hears and suits most things. RMS follows energy, and peak catches the sharpest moments.",
    "Measuring window": "How long a stretch of sound each reading covers. Short follows syllables and hits, long follows phrases.",
    "Dry/wet": "Blends in the untouched sound. Compress hard and mix half of it back for density with the life left in.",
    "Manual makeup": "Raises the level again after it has been turned down. Only in use when automatic gain-match is off.",
  },
  "presets": {
    "Load": "Uses the preset you chose. Your current settings are replaced, and ⌘Z brings them back.",
    "Save as preset": "Keeps these settings under a name, to use on other channels and in other songs.",
    "": "Settings saved for this effect. Choose one, then press Load.",
  },
  // ---- Smart-rider ----
  "smart-rider": {
    "All": "Everything Smart-rider found, in the order it comes in the song.",
    "Sibilants": "Only the sharp “s”, “sh” and “t” sounds. If one sounds lisping, press Delete on it.",
    "Breaths": "Only the breaths. Some of them carry feeling, so keep the ones that do.",
    "Tails": "Only the ends of phrases that were lifted so that the last word isn't lost.",
    "Pops": "Only the pops and clicks, from the mouth or the microphone.",
    "Events": "Step through with N and P while you listen. Return keeps a decision for good, Delete undoes it.",
    "": "One thing Smart-rider did: when, what, and by how much. Return keeps it, Delete undoes it.",
  },
  // ---- Saturation ----
  "sat-dials": {
    "Amount": "How hard the sound is driven. Turn it up until you hear it, then back until you only feel it.",
    "Color": "Whether the added overtones are dark or bright. Dark for warmth, bright to cut through.",
    "Mix": "Blends the clean sound back in. Drive it hard and keep a third for grit with the clarity intact.",
    "Output": "The level after saturation. Leave it at 0 unless the next effect needs more or less.",
  },
  "sat-detail": {
    "Amount": "The drive as an exact number, for matching two channels.",
    "Color": "The tone of the overtones, from dark at −100 to bright at 100.",
    "Mix": "How much of the saturated sound you hear, in percent.",
    "Output": "The level afterwards, in decibels.",
    "Hardness": "How abruptly peaks are flattened. Soft is like tape, hard like a clipped amplifier.",
    "Calibration level": "What counts as a normal level going in. Lower it if a quiet sound hardly reacts, raise it if a loud one distorts too soon.",
  },
  "sat-autogain": { "": "Keeps the level the same whatever the drive, so that you choose by sound. The number is how much it corrects." },
  // ---- Volume shaper ----
  "shaper-blend": { "": "Slide to the left to see the channel that triggers, to the right to see the one that ducks. You want the dip to begin with the hit." },
  "shaper-adsr": {
    "Attack": "How fast the channel ducks. A few milliseconds clears the way for a kick without a click.",
    "Decay": "How quickly it comes back to the sustain level after the first dip.",
    "Sustain": "How far down it stays while the trigger keeps sounding. Matters for long triggers such as a voice.",
    "Hold": "How long it stays down before it starts coming back. Match it to the length of the kick.",
    "Release": "How slowly it returns. Short is discreet; long enough to last until the next beat gives the pumping of dance music.",
  },
  "shaper-trigger": {
    "Threshold": "How loud the other channel must be to set it off. Raise it until only the hits you mean count.",
    "Depth": "How far the channel ducks. Three to six decibels makes room without being heard, twelve and up is an effect.",
  },
  // ---- Delay ----
  "delay-mode": {
    "Mono": "The same echo on both sides. It stays behind the sound and leaves the stereo picture alone.",
    "Stereo": "Left and right have their own echo times. Slightly different times make a wide, loose echo.",
    "Ping-pong": "The echo bounces from side to side. Lively, and clearly an effect.",
  },
  "delay-mix": { "": "How much echo against the sound, as an exact number." },
  "delay-time": {
    "Left time": "Ties the left echo to a note length, so it follows the tempo, or lets you set it in milliseconds.",
    "Right time": "Ties the right echo to a note length. A different one from the left makes a pattern between them.",
  },
  "delay-feedback": {
    "Feedback": "How much of each echo is fed back to make the next. 20% gives one or two, 60% goes on for a long time.",
    "Low cut": "Thins the echoes for each round, so they don't pile up in the bass. Around 200 Hz is common.",
    "High cut": "Darkens the echoes for each round, so they fall behind the voice instead of competing with it.",
  },
  // ---- Chorus ----
  "cq-timeline": { "Flatten lanes": "Removes everything you have drawn and leaves each engine at a steady level." },
  "cq-transport": { "Play": PLAY, "Stop": PLAY },
  "cq-dbl-row": {
    "Tape": "The copy drifts all the time, as from a second tape machine. The classic sound of a doubled voice.",
    "Natural": "The copy is only moved in the pauses, as when somebody sings it twice. More discreet than Tape.",
  },
  "cq-dbl": {
    "Delay": "How far behind the double sings. 20 to 40 ms thickens; more is heard as an echo. Below zero it comes first.",
    "Wow rate": "How often the slow drift swings.",
    "Wow": "How far the pitch wanders slowly. A little is warmth, a lot is a worn-out cassette.",
    "Age": "Makes the double sound older: darker, with some hiss. It also keeps it out of the lead's way.",
    "Pan": "Which side the double is on. Off to one side widens, in the middle it thickens.",
    "Flutter": "Fast, small trembling in the pitch, from a tape machine that needs service.",
    "Scatter": "How much each phrase of the double is early or late.",
    "Slew": "How quickly it may move from one offset to another between phrases.",
  },
  "cq-cho-row": {
    "Previous take": "Back to the singers you heard before.",
    "Next take": "Forward to the next group of singers you have tried.",
  },
  "cq-cho": {
    "Voices": "How many singers. Four is a backing group, twenty a crowd.",
    "Detune": "How far they are from each other in pitch. About 10 cents is a trained group.",
    "Timing": "How far they are from each other in time. More of it smears the consonants.",
    "Vibrato": "How much each singer trembles on long notes.",
    "Vib rate": "How fast that trembling is. Five or six times a second is natural.",
    "Formant": "Makes the singers' voices different in size, so they don't sound like copies of one person.",
    "Width": "How far the group is spread between left and right.",
    "Air": "Brightens the group so it floats above the lead instead of thickening it.",
  },
  "cq-chr": {
    "Rate": "How fast the copies move. Below 1 Hz it breathes, above 3 Hz it warbles.",
    "Depth": "How far they move, heard as how much out of tune it gets. Turn it down when you raise the rate.",
    "Delay": "How late the copies are on average. Short is tight and slightly metallic, long is looser.",
    "Voices": "How many copies. More is smoother, fewer has more character.",
    "Stereo": "How differently left and right move. This is where the width comes from, and what suffers in mono.",
    "Colour": "From clean to the dark, slightly dirty sound of old chorus pedals.",
    "Feedback": "Feeds the sound back in, for a sharper, flanger-like whoosh.",
  },
  "cq-les-row": {
    "Stop": "The horns stand still. It still has the colour of the cabinet, and starting from here is dramatic.",
    "Slow": "A calm swaying, for verses and long chords.",
    "Fast": "A quick shimmer, for solos and climaxes. The run-up to it is part of the effect.",
    "Split at playhead": "Changes speed here, so you can go from slow to fast exactly where the music lifts.",
    "Remove change": "Takes this change of speed away.",
  },
  "cq-les": {
    "Inertia": "How long the speaker takes to change speed. Long is like the real thing, short is more to the point.",
    "Horn / drum": "The balance between the bright horn and the dark drum.",
    "Drive": "Pushes the cabinet's amplifier until it growls, as rock organists do.",
    "Crossover": "The pitch at which the drum hands over to the horn. 800 Hz is as in the original.",
  },
  "cq-mono-safe": { "": "How much of the width is held back to protect the sound in mono. Raise it until the line says the loss is small." },
  "cq-output": {
    "Mix": "How much of the effect you hear against the clip.",
    "Low cut": "Keeps the effect out of the bass, which should stay firm and centred.",
    "High cut": "Softens the effect's treble, so it doesn't hiss or draw attention to itself.",
    "Width": "How wide the effect is spread. The dry sound stays where it was.",
  },
  "cq-territory": { "Even": EVEN },
  // ---- PAN+ ----
  "pan-match": { "": "Mono and binaural are quieter by nature. This plays all three equally loud, so you compare placement and not level." },
  "pan-range": {
    "±30°": "A hard-panned sound sits where a stereo speaker would. Close to the ordinary mix.",
    "±60°": "Clearly to the side without being in the ear. A good starting point.",
    "±90°": "Straight out from the ear. Dramatic, and tiring for a whole song.",
  },
  "pan-stereo-card": {
    "Balance": "Turns down the opposite side of a stereo recording. The two sides are not moved, only made uneven.",
    "Left gain": "The level of the left side alone, for a recording that leans to one side.",
    "Right gain": "The level of the right side alone, for a recording that leans to one side.",
    "Mid / Side": "Towards mid makes the recording narrower and firmer, towards side wider and airier.",
    "Pan": "Where the channel sits between the speakers. Keep bass, kick and lead voice in the middle and spread the rest.",
  },
  "pan-width": { "": "The width of the whole stereo mix. Above 100% feels bigger, but check mono, since that is where it costs." },
  "pan-law": {
    "−3 dB": "Even loudness as a sound moves across, which is what nearly every program does.",
    "−4.5 dB": "A compromise between speakers and mono, as on some older mixing desks.",
    "−6 dB": "Even loudness in mono. The middle feels a bit weak on speakers.",
  },
  "pan-plus-older": { "Pan": "Where the strip sits between left and right." },
  // ---- Reverb ----
  "rq-presets": {
    "Warm hall": "A soft, dark hall of a comfortable length. A safe first choice for voices and ballads.",
    "Small booth": "A small, dry room. Adds closeness and life without anyone noticing a reverb.",
    "Steel plate": "Bright and dense, as on countless records from the sixties and seventies. For voices and snares.",
    "Cathedral": "Several seconds of space. For few notes and slow music.",
    "Cinematic swell": "Rises towards the note as if time ran backwards. For transitions and drama, not for a whole song.",
  },
  "rq-stage-tabs": {
    "Song": "Shows the reverb around your music, so you can see where it fills the pauses.",
    "Impulse": "Shows the reverb itself, as if you had clapped your hands once in the room.",
  },
  "rq-transport": { "Play": PLAY, "Stop": PLAY },
  "rq-room": {
    "Size": "How big the room is. Small is close and boxy, large is distant.",
    "Absorb": "How much the walls swallow: bare tiles at one end, thick curtains at the other.",
    "Spread": "How differently your two ears hear the room. More is wider.",
  },
  "rq-hall": {
    "Decay": "How many seconds the tail lasts. It should have faded before the next phrase begins.",
    "Density": "How closely the echoes are packed. High is smooth, low lets you hear them one by one.",
    "Motion": "A slow movement in the tail that keeps it from ringing like metal.",
    "Low decay": "How long the bass rings. Shorten this first when the mix gets muddy.",
    "High decay": "How long the treble rings. Real rooms swallow treble, so shorter sounds more natural.",
    "Build": "How slowly the tail grows. Slow leaves the note itself clear before the hall answers.",
  },
  "rq-plate-mode": {
    "Plate": "A big sheet of steel, smooth and shining. For voices, snares and strings.",
    "Spring": "The coil in a guitar amp. It drips and twangs, and suits guitars and dub.",
  },
  "rq-plate": {
    "Decay": "How long the plate rings. 1 to 2 seconds suits most voices.",
    "Tone": "How bright it is. Darker sinks behind the voice, brighter gives it shine.",
    "Splash": "How much it crashes when it is struck hard, on a snare for example.",
    "Colour": "How much of the metal you hear, from neutral to clearly a plate.",
  },
  "rq-space-menu": { "": "Which place is used. Your own rooms appear here if you put impulse responses in the Library's Impulses folder." },
  "rq-space": {
    "Stretch": "Makes the place bigger or smaller than it was.",
    "Swell": "Turns the start around, so that the reverb rises towards the note.",
    "Tone": "Darker or brighter than the place was.",
    "Pitch": "Tunes the place up or down. Lower seems larger and more threatening.",
  },
  "rq-negotiate": {
    "Carve": "How firmly the less important reverbs give way to the first. More is clearer, less is richer.",
    "Clarity": "How much the reverb steps back while somebody sings or plays. It keeps words clear without making the reverb smaller in the pauses.",
    "Hold": "How long it waits before coming back. Longer keeps it from bobbing between words.",
  },
  "rq-macros": {
    "Size": "Makes all four spaces larger or smaller together.",
    "Tone": "Makes all four darker or brighter together. Dark sits behind the music.",
  },
  "rq-output": {
    "Mix": "How much reverb against the dry sound. On an aux it should be all reverb, since the channel already plays the dry one.",
    "Pre-delay": "A pause before the reverb starts. 20 to 40 ms keeps words clear even with a long tail. Below zero it starts before the note.",
    "Low cut": "Removes bass from the reverb. Try 200 Hz: the mix gets clearer and nobody misses it.",
    "High cut": "Removes treble from the reverb, so “s” sounds don't splash.",
    "Width": "How wide the reverb is. Narrow stays with its instrument, wide surrounds the whole mix.",
  },
  "rq-territory": { "Even": EVEN },
  "rq-priority": {
    "Raise priority": "Lets this engine keep more of its sound. The ones below it make room.",
    "Lower priority": "Lets this engine give way more to the others.",
  },
  // ---- Bloom ----
  "bloom-strings": {
    "All": "Frees every string. Rich, and sometimes cloudy.",
    "None": "Silences every string, so you can pick just a few by hand.",
    "Invert": "Swaps the strings that ring for the ones that don't.",
    "Clear automation": "Removes what you have drawn in the lanes, so the dials decide alone.",
    "String ": "One of the piano's strings. When it is on, it rings along each time the clip plays something it recognises.",
  },
  "bloom-blend": {
    "Wet/dry": "How much of the strings you hear against the clip.",
    "Gain": "How strong the strings are. Raise it if the clip hardly sets them going.",
  },
  "bloom-harmonics": { "": "How many overtones each string answers with. Few is soft, many is bright." },
  "bloom-resonance": {
    "Bias note": "The note around which the strings ring most. Low gives warmth, high gives glitter.",
    "Q": "How narrow that region is. Narrow gives a clear note, wide a whole chord.",
    "Decay time": "How many seconds a string rings. Longer than the time between chords, and they begin to blend.",
  },
  "bloom-dampers": { "": "Stops the strings, like lifting your foot off a piano pedal. Off, they ring freely." },
  // ---- Master EQ ----
  "meq-transport": { "Play": PLAY, "Stop": PLAY },
  "meq-process": {
    "Left/Right": "The same curve on both sides. The normal choice.",
    "Mid/Side": "Lets each band work on the centre or on the width alone, such as more air at the sides without a sharper voice.",
  },
  "meq-amount": { "": "The whole EQ at once. 100% is as you drew it, 50% half of it. Often half is the better mix." },
  "meq-refs": { "Genre": "Which kind of music your tone is compared with. It is an average, so use it as a direction and not a target." },
  "meq-add-ref": { "": "Draws a finished record behind your mix. If the list is empty, put a file in the Library's References folder." },
  "meq-display": {
    "0": "The spectrum as measured. Music always falls off towards the treble here, so it looks darker than it sounds.",
    "3": "Tilted so that a sound with equal energy in each octave lies flat.",
    "4.5": "Tilted so that a typical finished mix lies nearly flat, which makes problems easy to see.",
    "±": "How many decibels the curve's scale covers. Smaller for fine work; it doesn't change the sound.",
    "40": "Shows only the strongest parts of the spectrum.",
    "60": "Shows what matters in most mixes.",
    "90": "Shows even the very faint parts, such as noise at the top.",
  },
  "meq-add": {
    "Bell": "Lifts or cuts around one frequency. Wide for tone, narrow for one ringing note.",
    "Low shelf": "Raises or lowers everything below a point: more or less weight.",
    "High shelf": "Raises or lowers everything above a point: more or less air.",
    "Low cut": "Removes everything below a point. At 25 to 30 Hz it clears rumble nobody hears but that eats loudness.",
    "High cut": "Removes everything above a point, for hiss, or for a softer, older sound.",
  },
  "meq-output": {
    "Output": "The level passed on to the next stage. Turn it down if the peak reading is amber.",
    "Match loudness": "Holds the loudness as it was before the EQ, so you hear the tone change and nothing else.",
  },
  // ---- Maximizer ----
  "max-transport": { "Play": PLAY, "Stop": PLAY },
  "max-feel": {
    "Tight": "Reacts to single hits. Energetic, and suits drums and pop, but pumps if you push it.",
    "Natural": "In between. Start here.",
    "Slow": "Follows whole phrases. Discreet, for acoustic music and ballads.",
  },
  "max-lift": {
    "Lift on": "Switches Lift off, to hear whether raising the quiet parts helps or only brings up noise.",
    "Lift amount": "How much the quiet passages are raised. A third of the way is often plenty.",
    "Lift threshold": "How quiet something must be to be raised.",
    "Lift floor": "Anything quieter than this is left alone, so that pauses stay silent and noise isn't raised.",
  },
  "max-squeeze": {
    "Squeeze on": "Switches Squeeze off, to hear whether the loud parts need to be held back.",
    "Squeeze amount": "How much loud passages are eased down. Too much, and the chorus loses its lift.",
    "Squeeze threshold": "How loud something must be to be eased down.",
  },
  "max-limit": {
    "Push": "Decide with your ears: raise the level until it is as loud as you want or begins to suffer.",
    "Target": "Decide by number: say how loud the song should be, and MD works out the push. −14 LUFS is what Spotify and YouTube play at, −9 is loud pop.",
    "Ceiling": "The highest peak allowed. −1 dB leaves room for the small overshoots that appear when the file becomes an MP3 or a stream.",
    "Softness": "How gently peaks are rounded. Soft hides the limiter, hard keeps more of the attack until it breaks.",
    "Limit on": "Switches the limiter and the push off, to hear the song at its natural level.",
  },
  "max-match": { "": "Plays the louder version at the original's loudness while you compare. The export keeps its full level." },
  // ---- Metrics ----
  "met-transport": { "Play": PLAY, "Stop": PLAY },
  "met-profile": { "": "The kind of release you compare with. It sets what counts as typical, and never changes the sound." },
  "met-vocal": { "": "Which channel is the lead voice. With it chosen, the table can tell you how far the voice is above the band." },
  "met-scope": {
    "Live": "What is playing now, as it happens.",
    "Selection": "The stretch you have marked on the timeline below.",
    "Whole song": "From start to end, which is what streaming services measure when they set the volume.",
  },
  "met-stereo": {
    "Correlation": "Whether the two sides agree. Near 1 is safe in mono; below 0 they cancel.",
    "L − R": "Whether one side is louder. More than a decibel or two pulls the mix to one side.",
    "S − M": "How much is at the sides against the middle. The higher, the wider.",
  },
  "met-tonal": { "Compensate": "Draws your mix as the distance from what is typical, so a flat line means it matches." },
  "met-dyn": {
    "Peak per": "How long a stretch each measurement covers. Short shows hits, long shows phrases.",
    "Peak": "Follows the highest points, where drums stand out.",
    "RMS": "Follows the average energy, closer to how loud it feels.",
  },
  "met-res": { "": "How far a note must stick out to be marked. Raise it to see only the worst ones." },
  "met-reslist": { "": "Marks this frequency in all three graphs, so you can see whether it is also too loud or too steady." },
  "met-timeline": { "Clear selection": "Goes back to measuring the whole song." },
  // ---- Noise editor ----
  "noise-transport": { "Play": PLAY, "Stop": PLAY },
  "noise-draw": {
    "Noise sample": "Drag over a pause where only the noise is heard. It is how MD learns what to remove, and it has to come first.",
    "Treat area": "Drag over the part that should be cleaned, if you don't want to touch the rest. Without one, the whole clip is cleaned.",
    "Delete area": "Removes the area you have selected. The sound there goes back to what it was.",
  },
  "noise-zoom": {
    "Zoom in on time": "Stretches the picture sideways, to find a clean pause between two words.",
    "Zoom out on time": "Shows more of the clip at once.",
    "Zoom in on pitch": "Stretches the picture upwards, to separate a single whistle or hum.",
    "Zoom out on pitch": "Shows more of the range from bass to treble.",
    "Whole clip": "Shows all of it again.",
  },
  "noise-display": {
    "Floor": "How quiet something must be to be drawn black. Lower it to see faint noise.",
    "Ceiling": "How loud something must be to be drawn brightest.",
  },
  "noise-settings": {
    "Reduction": "How much quieter the noise gets. 12 dB is often enough; past 24 the voice may begin to sound watery.",
    "Sensitivity": "How readily something is taken for noise. Raise it if noise remains, lower it if the ends of words disappear.",
    "Smoothing": "Holds each decision a little longer, which removes the chirping that noise reduction can leave behind.",
    "Edge, time": "Fades the cleaning in and out at the sides of an area, so you don't hear it switch.",
    "Edge, pitch": "Fades the cleaning at the top and bottom of an area.",
    "Linked": "Treats left and right alike, so that the stereo picture stays still.",
    "Independent": "Treats each side for itself, for when the noise is only on one.",
    "Extend 1 octave": "Assumes that the noise goes on a little above and below what your sample covered.",
    "Leave alone": "Touches only the pitches your sample covered.",
    "Reset settings": "Puts these back to where they started. Your samples and areas stay.",
  },
  // ---- Spectral Attenuator ----
  "spectral-transport": { "Play": PLAY, "Stop": PLAY },
  "spectral-match": { "": "Plays both versions equally loud, so you compare the tone. The number is the correction." },
  "spectral-range": {
    "Lower edge": "Nothing below this is touched. Keep it above the body of the voice.",
    "Upper edge": "Nothing above this is touched.",
  },
  "spectral-knobs": {
    "Depth": "How much is taken off what sticks out. Raise it until the harshness goes, and stop.",
    "Sensitivity": "How little something has to stick out to be caught. High finds more, and also things you like.",
    "Speed": "How fast it follows. Quick catches single notes, smooth is harder to notice.",
  },
  "spectral-mode": {
    "Live": "A quicker, slightly coarser analysis.",
    "Print": "The precise one. Use it for the final sound.",
  },
  "spectral-detail": {
    "Sharpness": "How narrow a note must be to count. Narrow catches whistles, broad catches general harshness as well.",
    "Coupled": "Cuts both sides alike, so the sound stays in place.",
    "Independent": "Cuts each side for itself, for harshness on one side only.",
    "Output trim": "The level afterwards.",
  },
  // ---- Pitch guide ----
  "pitch": { "Open a MIDI file": "Gets the melody from a file, if you have it from a score or another program. It ends up on the melody lane, where you can change it." },
  "pitch-bar": {
    "Play": PLAY, "Pause": PLAY, "Stop": PLAY,
    "Zoom out": "Shows more of the clip at once.",
    "Zoom in": "Shows fewer notes in more detail.",
    "Fit to window": "Shows the whole clip again.",
  },
  "pitch-hear": {
    "Original": "The voice as it was sung.",
    "Processed": "The voice with the guide's help. If it sounds corrected, turn it down.",
  },
  "pitch-tool": {
    "Select": "For picking notes and moving them, several at once if you like.",
    "Draw": "For adding notes: click for one, drag for a longer one.",
  },
  "pitch-mode": {
    "Auto-Dip": "Turns notes down when they are out of tune. For stacks and choirs, where a missing voice is noticed less than a sour one.",
    "Auto-Wow": "Bends notes into tune by changing the speed a little, as on tape. For leads, since it leaves the character of the voice alone.",
    "Pivot": "Chooses for each phrase: retune when it can be done unnoticed, turn down when it can't.",
  },
  "pitch-pivot": { "": "How far the timing may shift before Pivot turns the phrase down instead of retuning it." },
  "pitch-speed": { "": "How quickly a note is pulled into tune. Slow sounds natural, fast sounds corrected." },
  "pitch-intensity": { "": "How far out-of-tune notes are turned down. In a big choir you can go all the way." },
  "pitch-fine": {
    "Ignore gaps under": "How far off a note may be before anything happens. Small errors are part of singing.",
    "Full effect from": "How far off a note must be to be turned down all the way.",
    "Largest timing shift": "The most a note may move in time for the sake of its pitch. Lower keeps the rhythm.",
    "Pause that ends a phrase": "How long a silence must be to count as a new phrase. The timing is caught up in these pauses.",
    "Leave alone within": "How far off a note may be before Auto-Wow touches it.",
    "Largest correction": "Mistakes larger than this are left alone more and more, since they were probably another note.",
    "Any octave": "Lets a voice sing the melody an octave up or down without being called out of tune.",
  },
  "pitch-sel": {
    "Clear": "Removes every note of the melody. ⌘Z brings them back.",
    "Open MIDI file": "Replaces the melody with one from a file.",
    "Save to bank": "Keeps the melody, so you can use it under other takes and harmonies.",
  },
  // ---- Tape and dither ----
  "tape-lengths": {
    "Start": "The sound gets up to speed at the beginning of the selection.",
    "Stop": "The sound slows to a halt at the end of the selection.",
    "Tape": "How long it takes, in milliseconds. 500 is a quick gesture, 2000 is a long, drawn-out one.",
  },
  "dither-depth": {
    "8 bit": "Coarse and noisy, like an old sampler or a game console.",
    "12 bit": "The slightly rough sound of drum machines from the eighties.",
    "16 bit": "CD quality. You will hardly hear a difference.",
    "24 bit": "Studio quality. Makes no audible change.",
  },
};

/** The text for a control called `name` in the part `key`, or null. */
export function controlCard(key: string | null, name: string): string | null {
  for (const k of [key ?? "-", "*"]) {
    const texts = CONTROL_CARDS[k];
    if (!texts) continue;
    const hit = Object.keys(texts).filter((p) => name.startsWith(p)).sort((a, b) => b.length - a.length)[0];
    if (hit !== undefined) return texts[hit]!;
  }
  return null;
}
