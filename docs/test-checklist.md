# Test checklist

Every feature of revision 7 (build ea4fb91), one check per line, for the owner to test methodically. The same list, with a Result column and a summary per area, is the Sheet "Michael Dawson test checklist" (https://claude.ai/artifact/1rsbaBhmA2m7hKmbLvG5ZW). Built from the build's Guide cards, key sheet and Help, `docs/to-try.md` and the revision 5 to 7 notes. Kind: Function, Listen, Look, Keys, Undo/refusal.


## 01 Start-up and build

- [ ] **01.01 Correct build** (Function). Unzip revision 7, start it with the Start file, open Settings › About. *Pass if:* Build reads ea4fb91; nothing else is out of date.
- [ ] **01.02 Opening card** (Look). Watch the first seconds after the page opens. *Pass if:* The segno icon and the opening card show for about 2 s, then the Deck.
- [ ] **01.03 Shared memory** (Function). Hover the Shared memory indicator with H on. *Pass if:* Says the browser gave shared memory (cross-origin isolated) when started from the local script.
- [ ] **01.04 Offline copy notice** (Function). Close the text window (local script), reload the page. *Pass if:* Status says "This is the offline copy"; restarting the script brings the new build back.
- [ ] **01.05 Older window closed** (Function). Start Michael Dawson twice. *Pass if:* The script closes the older Michael Dawson window by itself; only one is live.
- [ ] **01.06 No network** (Function). Open DevTools › Network, use the app for 5 minutes (import, render, export). *Pass if:* No request leaves 127.0.0.1; nothing is fetched online.
- [ ] **01.07 Fonts** (Look). Look at titles, labels and numbers. *Pass if:* The draft's three typefaces show (serif titles), no fallback system font.
- [ ] **01.08 Phase 2 spike page** (Function). Open http://127.0.0.1:4173/?spike. *Pass if:* The recording test page still loads.
- [ ] **01.09 Console clean** (Function). Open DevTools › Console while you work through this list. *Pass if:* No red errors appear; note any that do with what you were doing.

## 02 Top bar and global

- [ ] **02.01 Rooms with @** (Keys). Press @ three times. *Pass if:* Cycles Deck → Desk → Automation → Deck; the project is the same in each.
- [ ] **02.02 Rooms button** (Function). Click the Rooms control. *Pass if:* Switches room the same way as @.
- [ ] **02.03 Play button** (Function). Click Play, then click again. *Pass if:* Plays from the playhead, then stops.
- [ ] **02.04 Space** (Keys). Press Space twice. *Pass if:* Play, then stop.
- [ ] **02.05 Esc while playing** (Keys). Play, select a clip, press Esc twice. *Pass if:* First Esc stops playback, second clears the selection.
- [ ] **02.06 Undo button names the step** (Undo/refusal). Make any edit, hover Undo. *Pass if:* The button names the exact step (e.g. "Move clip").
- [ ] **02.07 Redo** (Undo/refusal). ⌘Z, then ⇧⌘Z, then ⌘Z and ⌘Y. *Pass if:* Redo brings the step back with both shortcuts.
- [ ] **02.08 Playhead time** (Look). Move the playhead around. *Pass if:* Shows bar.beat on the 100 bpm grid and seconds, both correct.
- [ ] **02.09 Status line** (Look). Do a few edits. *Pass if:* Each one writes a plain-words line of what happened.
- [ ] **02.10 Refusal outline** (Undo/refusal). Press ⌥→ with nothing selected. *Pass if:* Red-outlined refusal saying why; nothing changes; nothing to undo.
- [ ] **02.11 Refusal fades** (Look). After a refusal, wait. *Pass if:* It leaves the status line after 6 s, or sooner on Esc, a click or another channel.
- [ ] **02.12 Status pill** (Look). Trigger a refusal. *Pass if:* It also goes to the status pill at the top.
- [ ] **02.13 Only one panel open** (Function). Open Export, then Record. *Pass if:* Only one panel stays open.
- [ ] **02.14 Settings › About** (Function). Open Settings. *Pass if:* Build and memory details live under About.
- [ ] **02.15 Settings figures** (Look). Open Settings in a busy session. *Pass if:* Memory for renders, engines and browser storage look sensible.
- [ ] **02.16 Clear cache** (Function). Clear cache while playing. *Pass if:* Playback stops, says how much was freed; parts come back hatched, then up to date; originals, project and History untouched.
- [ ] **02.17 Memory stays flat** (Function). Do 20 add, render, undo cycles of an effect; reopen Settings. *Pass if:* Render memory returns near where it started.
- [ ] **02.18 Workspace folder** (Function). Choose a workspace folder (use a test folder). *Pass if:* AudioLibrary, projects, renders and Notes appear there.
- [ ] **02.19 Without workspace** (Function). New browser profile, no folder chosen. *Pass if:* Everything still works, kept in browser storage.

## 03 Projects and saving

- [ ] **03.01 New project ⌘N** (Function). Press ⌘N. *Pass if:* A new empty project; the status says where the last project went.
- [ ] **03.02 Save ⌘S** (Function). Edit, press ⌘S. *Pass if:* Saves the open version; Project shows saved.
- [ ] **03.03 Save new version ⇧⌘S** (Function). Press ⇧⌘S, type a note. *Pass if:* A new version with the note; older versions are not overwritten.
- [ ] **03.04 Projects ⌘O** (Function). Press ⌘O. *Pass if:* Lists every project with its versions.
- [ ] **03.05 Open saves first** (Function). Edit, then open another project from Projects. *Pass if:* The current project is saved first; nothing lost.
- [ ] **03.06 Autosave** (Function). Edit, wait a few seconds, close the tab without saving, reopen. *Pass if:* Restore autosave is offered; Restore is one step and ⌘Z goes back to the saved version.
- [ ] **03.07 Old project migration** (Function). Open a project saved with an older build. *Pass if:* It opens brought forward; the old file is unchanged until you save.
- [ ] **03.08 Older modules sound the same** (Listen). Open an old project with Reverb, Chorus, Spectral, Master EQ, Maximizer, Smart-rider. *Pass if:* Each keeps its old sound and shows its "Use the …" button.
- [ ] **03.09 Project holds no audio** (Function). Look at the saved project file size. *Pass if:* Small; recipes only, no audio inside.
- [ ] **03.10 Empty project timeline** (Function). New project, zoom and scroll. *Pass if:* At least two minutes of timeline even with no clips.

## 04 Import and the Audio Library

- [ ] **04.01 Import one file** (Function). Import audio, pick one WAV. *Pass if:* A new channel, the clip at Bar 1 after two bars of pre-roll.
- [ ] **04.02 Import several** (Undo/refusal). Import three files at once. *Pass if:* Three channels; one ⌘Z ("Import · 3 files") takes all three back.
- [ ] **04.03 Drop on timeline** (Function). Drag a file from Finder/Explorer onto the timeline. *Pass if:* Imported and placed the same way.
- [ ] **04.04 Import as takes** (Function). ⌥-click Import with a channel selected. *Pass if:* Files come in as takes of that channel, no new channel.
- [ ] **04.05 Originals untouched** (Function). Compare the original file's date and hash after editing. *Pass if:* Never changed.
- [ ] **04.06 Channel name from file** (Function). Import a file whose name matches an existing channel. *Pass if:* The new channel never repeats a name.
- [ ] **04.07 Open the Library** (Keys). Press I, then I again. *Pass if:* Opens and closes the Audio Library.
- [ ] **04.08 Channel folders** (Look). Open the Library with three channels. *Pass if:* One folder per channel, with its name and colour.
- [ ] **04.09 On the channel vs Takes** (Look). Open a channel's folder. *Pass if:* Files its clips play are listed apart from its takes; clear at a glance which is which.
- [ ] **04.10 Not in a channel** (Function). Open "Not in a channel". *Pass if:* Lists files that no channel uses.
- [ ] **04.11 On disk** (Function). Open "On disk". *Pass if:* Shows the folder tree as on disk.
- [ ] **04.12 Add takes to a channel** (Function). In Lead's folder, Add takes to Lead…. *Pass if:* Files become Lead's takes in one step; no clip or channel appears.
- [ ] **04.13 Add files** (Function). In Not in a channel, Add files…. *Pass if:* Files added; no channel or clip is made.
- [ ] **04.14 Drop on a folder** (Function). Drag a file onto a channel's folder. *Pass if:* It becomes a take of that channel, one step.
- [ ] **04.15 Move to** (Function). Use Move to on a file. *Pass if:* Moves it; its clips still play.
- [ ] **04.16 Delete refused while used** (Undo/refusal). Delete a file a clip plays. *Pass if:* Refused, saying why; nothing changes.
- [ ] **04.17 Delete a take's file** (Function). Delete an unused take's file. *Pass if:* Moves to Deleted (AudioLibrary/Deleted/), not destroyed.
- [ ] **04.18 Undo delete** (Undo/refusal). ⌘Z after Delete. *Pass if:* The file returns.
- [ ] **04.19 Put back** (Function). Open Deleted, Put back. *Pass if:* The file returns to its folder.
- [ ] **04.20 Delete inside Deleted** (Undo/refusal). Try Delete on a file already in Deleted. *Pass if:* Says why it can't.
- [ ] **04.21 Same file after delete** (Function). Delete a file, upload a new one with the same name. *Pass if:* The new file you picked comes in (matched by contents).
- [ ] **04.22 Lengths for outside files** (Look). Look at files not in the project. *Pass if:* Show their length (read from the WAV header).
- [ ] **04.23 Library keyboard** (Keys). Tab through the Library, ↑ ↓ and Enter. *Pass if:* Every button and file reachable; picks are announced.
- [ ] **04.24 Sync window opens** (Function). Double-click a separate recording. *Pass if:* Opens large in the sync window.
- [ ] **04.25 Sync: hit from a transient** (Function). Drag across a clear hit. *Pass if:* Its strongest onset becomes the file's hit.
- [ ] **04.26 Sync: hit by hand** (Function). Click to set the hit exactly. *Pass if:* The hit lands where you clicked.
- [ ] **04.27 Sync: type where it falls** (Function). Type 5.1 (bar.beat), then 12.5 s. *Pass if:* The hit lands on that bar.beat, then that time.
- [ ] **04.28 Sync: play over the mix** (Listen). Space in the sync window. *Pass if:* Plays the file over the mix.
- [ ] **04.29 Sync: nudge** (Keys). ← → while playing, with ⇧ (10 ms) and ⌥ (one sample). *Pass if:* Moves the file; a run of presses is one step.
- [ ] **04.30 Sync: Mix slider** (Function). Move Mix under it; Space and Esc on the slider. *Pass if:* Balances file vs mix; Space and Esc behave as in the rest of the app.
- [ ] **04.31 Sync: zoom buttons** (Function). Use the zoom buttons. *Pass if:* Zoom works; the buttons have names for screen readers.
- [ ] **04.32 Sync: place as take** (Listen). Place, or drag the synced file onto the channel. *Pass if:* Lands as a take exactly on the typed beat, every time.
- [ ] **04.33 Presets folder** (Function). Save as preset… in a module window. *Pass if:* File appears under AudioLibrary/Presets/<Module>/; Load is one step; never overwrites.
- [ ] **04.34 Preset across workspaces** (Function). Copy a preset file to another workspace, Load it there. *Pass if:* Loads the same settings.
- [ ] **04.35 References folder** (Function). Put two songs in AudioLibrary/References/. *Pass if:* They appear in Master EQ and Metrics reference menus.
- [ ] **04.36 Impulses folder** (Function). Put an impulse response in AudioLibrary/Impulses/. *Pass if:* It appears in Reverb's Space menu.
- [ ] **04.37 Missing impulse** (Undo/refusal). Remove that IR file and reopen the project. *Pass if:* Refused in words; nothing breaks.

## 05 Deck: view and navigation

- [ ] **05.01 Zoom keys** (Keys). Press + and −. *Pass if:* Zoom in and out around the playhead (or the middle).
- [ ] **05.02 Fit** (Keys). Press 0. *Pass if:* Fits the whole session.
- [ ] **05.03 Zoom buttons** (Function). Click − Fit + beside the scroll slider. *Pass if:* Same as the keys.
- [ ] **05.04 ⌘ + wheel** (Function). ⌘ + wheel over the timeline. *Pass if:* Zooms around the pointer.
- [ ] **05.05 Wheel and ⇧ + wheel** (Function). Wheel, then ⇧ + wheel, then a sideways trackpad stroke. *Pass if:* Scroll; ⇧ and sideways scroll in time.
- [ ] **05.06 Double-click a clip** (Function). Double-click a clip. *Pass if:* Zooms until the clip fills the view.
- [ ] **05.07 Double-click empty or ruler** (Function). Double-click an empty stretch, then the ruler. *Pass if:* Fits the session.
- [ ] **05.08 Scroll slider** (Function). Drag the slider under the timeline. *Pass if:* Moves the view.
- [ ] **05.09 Page while playing** (Look). Play past the right edge. *Pass if:* View pages when the playhead passes about 94 % of the width.
- [ ] **05.10 Room past the end** (Function). Scroll to the end. *Pass if:* Timeline reaches 30 s past the last clip.
- [ ] **05.11 Channel height** (Keys). E a few times, then ⇧E. *Pass if:* Steps the selected channel's height; ⇧E resets all.
- [ ] **05.12 Bar numbers** (Look). Zoom in and out. *Pass if:* Bars numbered, beats where there is room; pre-roll numbered 0, −1, −2.
- [ ] **05.13 Hint line** (Look). Move the pointer over each zone of a clip. *Pass if:* Hint line names what a drag would do.
- [ ] **05.14 Pointer shapes** (Look). Same as above. *Pass if:* The pointer shape changes with the zone.
- [ ] **05.15 Lanes button** (Function). Click Lanes beside a channel's name. *Pass if:* Shows or hides its automation lanes beneath it.
- [ ] **05.16 Channel colour cue** (Look). Look at channels. *Pass if:* Each has its name too; colour is never the only cue.

## 06 Deck: playback and marking

- [ ] **06.01 Click ruler** (Function). Click the ruler. *Pass if:* Places the playhead.
- [ ] **06.02 Click timeline while playing** (Function). Play, click an empty stretch. *Pass if:* Playback continues from there.
- [ ] **06.03 From stop** (Function). Set ⏸ From stop; play, stop, click elsewhere, Space. *Pass if:* Plays on from where it stopped.
- [ ] **06.04 From click** (Function). Set ⌖ From click; click on the timeline; Space. *Pass if:* Plays from where you clicked; a hollow triangle on the ruler shows it.
- [ ] **06.05 Past the end** (Function). Put the playhead past the last clip, Space. *Pass if:* Replays from the cue.
- [ ] **06.06 Loop a highlight** (Listen). Highlight a stretch, ⇧Space. *Pass if:* Loops it; a green band on the ruler; ⇧Space again stops.
- [ ] **06.07 Loop clips or set** (Listen). Select clips or a set, ⇧Space. *Pass if:* Loops exactly them.
- [ ] **06.08 Loop seams** (Listen). Listen to the loop point. *Pass if:* No click at the loop point.
- [ ] **06.09 Mark by ear** (Keys). Click a channel's name, play, press , then .. *Pass if:* The area lands where you heard it; a bracket shows the start until ..
- [ ] **06.10 Mark while stopped** (Keys). Same, stopped. *Pass if:* Works the same.
- [ ] **06.11 Follows edits** (Listen). Edit while playing. *Pass if:* Playback follows every edit at once.

## 07 Deck: selection

- [ ] **07.01 Select a clip** (Function). Click a clip's upper half. *Pass if:* Selected.
- [ ] **07.02 Add to selection** (Function). ⇧-click other clips. *Pass if:* Each toggles in and out.
- [ ] **07.03 Highlight across channels** (Function). Drag across the upper half over several channels. *Pass if:* Highlights an area on each channel.
- [ ] **07.04 Highlight from empty** (Function). Drag on an empty stretch. *Pass if:* Highlights an area too.
- [ ] **07.05 Highlight stops at audio** (Function). Drag a highlight past a clip's end. *Pass if:* Trimmed to the audio inside the clip.
- [ ] **07.06 Area edge** (Function). Drag the highlight's edge, with and without ⌘. *Pass if:* Edge moves; magnet off with ⌘.
- [ ] **07.07 ⇧-drag selects clips** (Function). ⇧-drag across clips. *Pass if:* Selects every clip the area touches, with their sets.
- [ ] **07.08 ⌘A** (Keys). Press ⌘A. *Pass if:* Highlights every channel, the whole length.
- [ ] **07.09 Click empty** (Function). Click an empty stretch of a channel. *Pass if:* Selects the channel, lets go of clips, playhead goes there.
- [ ] **07.10 ← → pick clips** (Keys). Select a channel, press ← →. *Pass if:* Picks the previous / next clip on it.
- [ ] **07.11 Delete selection** (Undo/refusal). Select clips, Delete (and Backspace). *Pass if:* Removed; ⌘Z brings them back.
- [ ] **07.12 Delete area** (Function). Highlight an area, Delete. *Pass if:* Removes it, leaving a gap.

## 08 Deck: the smart tool on clips

- [ ] **08.01 Move a clip** (Function). Drag a clip's lower half in time. *Pass if:* Moves; one undo step.
- [ ] **08.02 Move to another channel** (Function). Drag the lower half to another channel. *Pass if:* Moves there.
- [ ] **08.03 ⇧ keeps time** (Function). ⇧-drag to another channel. *Pass if:* Changes channel without moving in time.
- [ ] **08.04 ⌥ copies** (Function). ⌥-drag a clip. *Pass if:* A copy is made; the original stays.
- [ ] **08.05 ⌘ magnet off** (Function). Drag with ⌘. *Pass if:* Lands freely, off the grid.
- [ ] **08.06 Magnet on grid** (Function). Drag slowly near a grid line. *Pass if:* Snaps to the line.
- [ ] **08.07 Clip magnet** (Function). Drag a clip near another clip's edge. *Pass if:* Its edge snaps to that edge; ⌘ slides freely.
- [ ] **08.08 Trim edge** (Function). Drag a clip's left / right edge inwards. *Pass if:* Shortens; audio stays in time.
- [ ] **08.09 Trim outward** (Function). Drag an edge outwards. *Pass if:* Brings back trimmed recording.
- [ ] **08.10 Trim outward plays it** (Listen). Play over the revealed part. *Pass if:* You hear the audio it reveals.
- [ ] **08.11 Trim to grid** (Function). Trim with magnet on, then with ⌘. *Pass if:* Lands on grid; free with ⌘.
- [ ] **08.12 Trim target size** (Function). Aim a few px either side of the edge. *Pass if:* Trim still catches.
- [ ] **08.13 Clip gain** (Function). Drag the gain line up and down. *Pass if:* Clip louder / quieter; level readout.
- [ ] **08.14 Clip gain 0 dB** (Function). ⌥-click the gain line. *Pass if:* Back to 0 dB.
- [ ] **08.15 Make a fade** (Function). Drag a top corner square inwards. *Pass if:* Fade made; hint line shows start and end in ms.
- [ ] **08.16 Fade length** (Function). Drag a fade's inner end. *Pass if:* Changes its length.
- [ ] **08.17 Fade outer end out** (Function). Drag the outer end outwards past the edge. *Pass if:* Clip grows.
- [ ] **08.18 Fade outer end in** (Function). Drag the outer end inwards. *Pass if:* Fade starts later with silence before it.
- [ ] **08.19 Slide a fade** (Function). Drag the ramp. *Pass if:* The whole fade slides.
- [ ] **08.20 Fades off the grid** (Function). Make fades with magnet on. *Pass if:* Fades stay off the grid.
- [ ] **08.21 Fades at every zoom** (Look). Fit a whole song, look at fades. *Pass if:* Drawn at every zoom; waveform follows the fade.
- [ ] **08.22 Fade sound** (Listen). Play long fade in and out. *Pass if:* Smooth; no jump or dip at the end.
- [ ] **08.23 Fade on a set** (Function). In tier 2+, fade a set. *Pass if:* The fade applies at the set's edges to every clip it touches.
- [ ] **08.24 Crossfade at seam** (Function). Where two clips meet, drag across the bottom of the seam. *Pass if:* They overlap by twice the distance; the overlap crossfades.
- [ ] **08.25 Crossfade drawing** (Look). Look at the crossfade. *Pass if:* Drawn as an X with its length in the middle.
- [ ] **08.26 Crossfade sound** (Listen). Play through it. *Pass if:* No click, no dip.
- [ ] **08.27 Back to edge to edge** (Function). Drag the crossfade back to the middle. *Pass if:* Edge to edge again.
- [ ] **08.28 Crossfade refusal** (Undo/refusal). Crossfade where a clip has no more recording. *Pass if:* Refused in words.
- [ ] **08.29 How should they meet?** (Function). Trim a clip over its neighbour. *Pass if:* The card offers Edge to edge, Crossfade and ✦ Magic.
- [ ] **08.30 Edge to edge choice** (Function). Choose Edge to edge. *Pass if:* Overlap goes; trimmed clip keeps its new edge.
- [ ] **08.31 Lift out an area** (Function). Highlight a stretch, drag its lower half to another time. *Pass if:* Clips cut exactly at the area's edges; that stretch moves; one step.
- [ ] **08.32 Lift to another channel** (Function). Same, onto another channel. *Pass if:* Moves there.
- [ ] **08.33 Lift with modifiers** (Function). Repeat with ⌥ (copy), ⇧ (keep time), ⌘ (magnet off). *Pass if:* Each modifier works.
- [ ] **08.34 Slip a take** (Function). Drag a take's lower half. *Pass if:* Its audio slides underneath; the take stays in place; free of the grid.
- [ ] **08.35 Zone card under H** (Look). H on, point at each zone. *Pass if:* The card describes exactly the drag you would make.

## 09 Deck: editing commands

- [ ] **09.01 Split at playhead** (Function). Select a clip, playhead inside, Split on the context strip. *Pass if:* Cut in two at the playhead.
- [ ] **09.02 Split an area** (Function). Highlight an area, Split. *Pass if:* That audio becomes a clip of its own.
- [ ] **09.03 Split no gap** (Listen). Play across a split. *Pass if:* Sounds exactly as before.
- [ ] **09.04 Trim start here** (Function). Select one clip, playhead inside, Trim start here. *Pass if:* Start moves to the playhead; audio in time.
- [ ] **09.05 Trim end here** (Function). Same with Trim end here. *Pass if:* End moves to the playhead.
- [ ] **09.06 Copy ⌘C** (Keys). Select a clip, ⌘C. *Pass if:* Copied as it plays.
- [ ] **09.07 Cut ⌘X** (Keys). Highlight an area, ⌘X. *Pass if:* Copied, then removed leaving a gap.
- [ ] **09.08 Paste ⌘V** (Keys). Select another channel, playhead by a beat, ⌘V. *Pass if:* Pasted as takes by the playhead; keeps its offset against the grid's eighths.
- [ ] **09.09 Paste sounds same** (Listen). Play the pasted copy. *Pass if:* Sounds the same as the original.
- [ ] **09.10 Paste in place ⇧⌘V** (Keys). ⇧⌘V on another channel. *Pass if:* Same time, selected channel.
- [ ] **09.11 Duplicate ⌘D** (Keys). ⌘D. *Pass if:* Copy right after itself.
- [ ] **09.12 Merge ⌘J** (Keys). Split a clip, select the pieces, ⌘J. *Pass if:* Back to one clip.
- [ ] **09.13 Merge refusal** (Undo/refusal). ⌘J on pieces of different recordings. *Pass if:* Refused, saying why.
- [ ] **09.14 Ripple cut** (Keys). Highlight some beats, ⇧⌘X. *Pass if:* Beats removed from every channel; later material and the grid move up.
- [ ] **09.15 Nudge grid step** (Keys). Select a clip, ⌥→ and ⌥←. *Pass if:* Moves one grid step to the next eighth; status says how far.
- [ ] **09.16 Nudge 1 ms** (Keys). ⌥⌘→ and ⌥⌘←. *Pass if:* Moves 1 ms.
- [ ] **09.17 Nudge undo** (Undo/refusal). Several nudges, then ⌘Z. *Pass if:* Each press is one step in History.
- [ ] **09.18 Normalize L** (Keys). Select a clip, press L. *Pass if:* Normalizes it; one step.
- [ ] **09.19 Context strip** (Look). Select a clip, a set, an area. *Pass if:* Strip shows only that selection's options; hides while dragging.
- [ ] **09.20 Polarity chip** (Function). Select a clip, flip polarity from the strip / FX. *Pass if:* Only that clip flips; its entry flips it back.

## 10 Sets and tiers

- [ ] **10.01 Make a set** (Keys). Select clips on several channels, ⌘G. *Pass if:* One set.
- [ ] **10.02 Set from an area** (Keys). Highlight an area, ⌘G. *Pass if:* A set of the pieces.
- [ ] **10.03 Break a set** (Keys). Select a set, ⇧⌘G. *Pass if:* Broken back into clips.
- [ ] **10.04 Switch tiers** (Keys). Press 1 to 9. *Pass if:* Tier changes; tier bar shows counts per tier.
- [ ] **10.05 Tier 1** (Function). Tier 1, click a clip in a set. *Pass if:* Only that clip.
- [ ] **10.06 Tier 2+ click** (Function). Tier 2, click a clip. *Pass if:* Picks up its whole set.
- [ ] **10.07 Add or remove from set** (Function). With a set selected, ⇧-click a clip. *Pass if:* Adds it to / removes it from the set.
- [ ] **10.08 Move a set** (Function). Drag a set. *Pass if:* Every member moves together.
- [ ] **10.09 Tiers are independent** (Function). Make different sets in tiers 2 and 3. *Pass if:* Each tier keeps its own cut.

## 11 Takes and comping

- [ ] **11.01 Takes label** (Look). Record or import extra takes on a channel. *Pass if:* The channel shows Takes.
- [ ] **11.02 Next take** (Keys). Highlight a stretch, ↓. *Pass if:* Next take plays there; only that stretch changes.
- [ ] **11.03 Previous / Original** (Keys). ↑ repeatedly. *Pass if:* Steps back to Original.
- [ ] **11.04 One undo per run** (Undo/refusal). Press ↓ five times, then ⌘Z. *Pass if:* One ⌘Z undoes the whole run.
- [ ] **11.05 Other channels' folders** (Keys). ⌥↓ / ⌥↑. *Pass if:* Tries audio from other channels' folders of this project.
- [ ] **11.06 Skips short files** (Function). ⌥↓ where a file doesn't cover the stretch. *Pass if:* That file is skipped.
- [ ] **11.07 No click at edges** (Listen). Listen across the swapped stretch. *Pass if:* No click at its edges.
- [ ] **11.08 Delete a take** (Function). Select a take, Delete. *Pass if:* Removed; the original is back underneath.
- [ ] **11.09 Only this project** (Function). Swap takes after switching projects. *Pass if:* Only this project's audio is offered.
- [ ] **11.10 Take naming** (Look). Punch in, look at the take name. *Pass if:* "Take N (punch …)".

## 12 Timing: grid, snap, quantize, sync

- [ ] **12.01 Grid to beat** (Function). Select drums, ⌥K (or Grid to beat button). *Pass if:* Grid follows the beats, tempo changes and all; one step.
- [ ] **12.02 Grid to selected channel** (Keys). ⇧⌥K. *Pass if:* Grid takes the selected channel's beat.
- [ ] **12.03 Grid on a drifting band** (Listen). Grid to beat on a live, drifting recording. *Pass if:* Tempo readout follows the drift; click stays on the hits all the way.
- [ ] **12.04 Bar 1 placement** (Look). After Grid to beat. *Pass if:* Bar 1 lands on the first downbeat; bars −1 and 0 before it.
- [ ] **12.05 Doubtful beats** (Keys). Look for amber ?, press N. *Pass if:* N jumps to the next doubtful beat.
- [ ] **12.06 Reset grid** (Function). Reset grid. *Pass if:* Back to a straight grid; K's old message cleared.
- [ ] **12.07 Click** (Listen). Turn on Click on the grid bar, play. *Pass if:* Click lands on the hits.
- [ ] **12.08 Hold G snap** (Keys). Select clips, hold G. *Pass if:* Shows where the hit lands; release applies; Esc cancels.
- [ ] **12.09 ⇧G / ⌥G** (Keys). Press ⇧G, then ⌥G. *Pass if:* Snap to the earlier / later line.
- [ ] **12.10 G with highlight** (Keys). Highlight part of a clip, G. *Pass if:* Its strongest hit becomes the anchor and it snaps by it.
- [ ] **12.11 Quantize Q** (Keys). Select a clip with loose notes, Q. *Pass if:* Each note onto the grid; nothing stretched.
- [ ] **12.12 Quantize halfway** (Keys). ⇧Q. *Pass if:* Halfway to the grid.
- [ ] **12.13 Quantize sound** (Listen). Listen to quantized audio. *Pass if:* No glitches at the cuts.
- [ ] **12.14 Sync T** (Keys). Select a clip, T. *Pass if:* Its channel lines up with the band.
- [ ] **12.15 Sync ⇧T** (Keys). Highlight a stretch, ⇧T. *Pass if:* Only that stretch / those clips.
- [ ] **12.16 Sync by tapping** (Keys). ⌥T, tap Space with the band, then with the part. *Pass if:* With 4+ taps each, the part moves by the difference; Esc cancels.
- [ ] **12.17 Sync confidence** (Look). Sync a loose part. *Pass if:* Low confidence is said in words.

## 13 Lanes above the channels

- [ ] **13.01 Lanes always shown** (Look). Look above the channels. *Pass if:* Tempo, Time signature, Swing, Key, Chords, Melody; slim and quiet, each in its colour.
- [ ] **13.02 Starting values** (Look). Read the lane names. *Pass if:* Starting values in their names.
- [ ] **13.03 Open one lane** (Function). Click a lane. *Pass if:* Opens; only one open at a time.
- [ ] **13.04 Close lane** (Function). Click elsewhere, then Esc. *Pass if:* Closes.
- [ ] **13.05 Tempo curve** (Look). Open Tempo after Grid to beat; point along it. *Pass if:* Smooth curve without steps; bpm under the pointer.
- [ ] **13.06 Pin with K** (Keys). Highlight a hit, K. *Pass if:* Nearest beat pinned; a flag names the beat; the flag isn't under the grid bar.
- [ ] **13.07 K: other beat** (Keys). ← → before confirming. *Pass if:* Flag moves to another beat.
- [ ] **13.08 K: confirm** (Keys). Enter, or a click elsewhere. *Pass if:* Sets it; click follows.
- [ ] **13.09 ⌘K subdivision** (Keys). Highlight an offbeat, ⌘K. *Pass if:* Card counts a subdivision: note symbols, which, tuplets.
- [ ] **13.10 Tempo ticks** (Function). ⇧-drag a tick, then ⌥-drag a tick. *Pass if:* ⇧ moves every later beat; ⌥ only that beat.
- [ ] **13.11 Delete tempo node** (Keys). Focus a node, Delete. *Pass if:* Removed.
- [ ] **13.12 Time signature** (Function). Double-click a block, type 3/4, then 6/8 from a later bar. *Pass if:* Blocks change from their first bar.
- [ ] **13.13 Time sig keys** (Keys). Enter retypes, Delete removes, ← → steps, Esc cancels typing. *Pass if:* Each works.
- [ ] **13.14 Swing node** (Function). Click the open swing lane. *Pass if:* Node added between straight and swung lines.
- [ ] **13.15 Swing modifiers** (Keys). Drag with ⌘ (free), ⌥ (fine); ↑ ↓, ← →, Delete on a focused node. *Pass if:* Each works; focus stays after moving.
- [ ] **13.16 Swing sound** (Listen). Play swung eighths with Click. *Pass if:* Swung where the curve says.
- [ ] **13.17 Key lane** (Function). Pick the start key; + or double-click a later bar, type Am, F♯, E♭ major, none. *Pass if:* Key blocks as typed.
- [ ] **13.18 Chord typing** (Function). Open Chords, click an empty stretch, type: C Am | F G7. *Pass if:* One chord per bar.
- [ ] **13.19 Chord between chords** (Function). Click between two chords. *Pass if:* New chord starts on the beat clicked; the field never covers the next chord.
- [ ] **13.20 Chord edges** (Function). Drag a chord block's start and end. *Pass if:* Resize like clip edges.
- [ ] **13.21 Chord retype and delete** (Keys). Click a chord, Enter or double-click, retype; Delete. *Pass if:* Works.
- [ ] **13.22 MIDI chords: blocks** (Function). Import a MIDI file with block chords. *Pass if:* Chords on the file's own beats; triads first.
- [ ] **13.23 MIDI chords: arpeggios** (Function). Import a MIDI file with arpeggios. *Pass if:* Extensions only when clearly there; doubtful stretches empty.
- [ ] **13.24 MIDI tempo** (Function). Import MIDI with its own tempo. *Pass if:* Chords land where the file puts them.
- [ ] **13.25 Melody lane from MIDI** (Function). Import MIDI on a melody lane. *Pass if:* Piano roll of the melody.
- [ ] **13.26 More melody lanes** (Function). + melody lane, give a label. *Pass if:* Several labelled lanes.
- [ ] **13.27 Melody draw** (Function). Double-click empty space. *Pass if:* Draws a half-second note.
- [ ] **13.28 Melody box select** (Function). Drag on empty space. *Pass if:* Picks notes in the box.
- [ ] **13.29 Melody move** (Function). Drag a note; ⌥-drag. *Pass if:* Moves in time and semitones; ⌥ by cents.
- [ ] **13.30 Melody resize** (Function). Drag a note's start / end. *Pass if:* Resizes.
- [ ] **13.31 Melody keys** (Keys). , . pick notes; ↑ ↓ (⇧ 10 ¢, ⌥ 1 ¢); ← → (⇧ 100 ms); Delete. *Pass if:* Each works; notes named like C4 +20¢.
- [ ] **13.32 Fine pitch wrap** (Function). Move a note past +50 ¢. *Pass if:* Becomes the next key (C4 +60¢ → C♯4 −40¢).
- [ ] **13.33 Glide** (Function). Click + between close notes; drag its handles. *Pass if:* Glide added and bent; Delete removes.
- [ ] **13.34 ⌥K follow selection** (Keys). Select clips / set / channel, ⌥K. *Pass if:* Grid follows that.
- [ ] **13.35 Lane refusals** (Undo/refusal). Make a refused lane edit. *Pass if:* Refusal never followed by words of success.

## 14 Recording

- [ ] **14.01 Arm with R** (Keys). Press R. *Pass if:* Arms; adds an "Audio" channel if there is none.
- [ ] **14.02 First arm asks input** (Function). Arm the first time. *Pass if:* Browser asks for the input; speech processing (echo, noise, gain) off.
- [ ] **14.03 Record with Space** (Function). Armed, press Space, sing, Space. *Pass if:* Records; the take is drawn live in red.
- [ ] **14.04 Punch in ⇧R** (Function). Highlight a stretch, ⇧R. *Pass if:* Punch-in over exactly that stretch; the new recording becomes a take.
- [ ] **14.05 Old take kept** (Function). ↑ after a punch. *Pass if:* Old recording one ↑ away.
- [ ] **14.06 Round trip placement** (Listen). Record along with a click. *Pass if:* Take is placed earlier by the round trip; lands in time.
- [ ] **14.07 Punch edges** (Listen). Listen to the punch edges. *Pass if:* 5 ms fades; no click.
- [ ] **14.08 Record panel** (Function). Open Record. *Pass if:* Shows interface, inputs, levels, round trip.
- [ ] **14.09 Input choice** (Function). Choose input 1, 2, then 1+2. *Pass if:* Mono take, mono take, stereo take.
- [ ] **14.10 Input meters** (Look). Sing into each input. *Pass if:* Levels move before recording.
- [ ] **14.11 Calibrate** (Function). Calibrate with a loopback cable. *Pass if:* Measures the round trip in samples; stored per interface and rate.
- [ ] **14.12 Unplug while recording** (Function). Unplug the interface mid-take. *Pass if:* The take so far is kept.
- [ ] **14.13 More than two inputs** (Function). Arm with a multi-input interface, Inputs 3 + 4. *Pass if:* Inputs line says how many opened; take holds those two.
- [ ] **14.14 Long take** (Listen). Record 10 minutes. *Pass if:* No dropouts; sample-continuous.
- [ ] **14.15 Diagnostics** (Function). Look for the diagnostics file after recording. *Pass if:* Present.

## 15 Magic crossfade (MXF)

- [ ] **15.01 MXF by keys** (Function). Two takes of a held note, highlight across the join, ⌥X. *Pass if:* Joined; glitter and sparks for 1.5 s; toast "done on …".
- [ ] **15.02 MXF from the card** (Function). Trim a take over another, How should they meet? › ✦ Magic. *Pass if:* Same result.
- [ ] **15.03 MXF from first clip** (Function). Select the first clip, ⌥X. *Pass if:* Works the same.
- [ ] **15.04 MXF sound** (Listen). Play through the join. *Pass if:* No beating or chorus, no pitch jump, no level dip, no click.
- [ ] **15.05 How it worked** (Function). Select the ✦ clip, ✦ How it worked. *Pass if:* Steps card opens under the chip; chip reads Hide steps.
- [ ] **15.06 Step switches** (Listen). Switch 1 · Pitch off and on in the card. *Pass if:* You hear what each step adds.
- [ ] **15.07 Card closes** (Keys). Esc, or Hide steps. *Pass if:* Card closes.
- [ ] **15.08 MXF vs crossfade** (Listen). Compare with the chip's Crossfade on the same overlap. *Pass if:* MXF sounds smoother on held notes.
- [ ] **15.09 MXF refuses: no shared note** (Undo/refusal). ⌥X on two unrelated notes. *Pass if:* Refused, says the takes share no note.
- [ ] **15.10 MXF refuses: note starts** (Undo/refusal). ⌥X where every stretch has a note starting. *Pass if:* Refused, says why.
- [ ] **15.11 MXF refuses: too short / one clip** (Undo/refusal). ⌥X on a tiny area or one clip. *Pass if:* Refused, says why.
- [ ] **15.12 ✦ clip locked** (Undo/refusal). Try to trim or cut the ✦ clip. *Pass if:* Refused; undo to change the join.

## 16 FX on clips, sets and areas (shared)

- [ ] **16.01 FX card** (Keys). Select a clip, press F. *Pass if:* FX card opens; F or Esc closes.
- [ ] **16.02 FX on an area** (Function). Highlight a stretch, F, pick an effect. *Pass if:* Area is cut at its edges first; works on exactly that.
- [ ] **16.03 FX on a set** (Function). Select a set, F. *Pass if:* Effect applies across the set.
- [ ] **16.04 Try before render** (Listen). Pick an effect. *Pass if:* Its window opens; you hear it on the selection.
- [ ] **16.05 FX card follows selection** (Function). With the card open, select another clip. *Pass if:* Card moves to the new selection.
- [ ] **16.06 Loop in the window** (Listen). Play or Space in an effect window. *Pass if:* Loops only the audio the effect works on.
- [ ] **16.07 Render** (Function). Press Render. *Pass if:* New take over exactly the selection, tail included; file in the channel's Library folder.
- [ ] **16.08 Original one away** (Function). ↑ ↓ on the rendered stretch. *Pass if:* Switches render and original.
- [ ] **16.09 Nothing stays on** (Function). After render, look at the card. *Pass if:* Nothing stays switched on; can render again.
- [ ] **16.10 Set renders as one** (Function). Set of two clips on one channel (⌘G), Reverb, render. *Pass if:* Renders as one stretch, gaps included; lands as a new take on that channel.
- [ ] **16.11 Tail under next clip** (Listen). Reverb on a clip followed by another. *Pass if:* Tail tucks behind the next clip.
- [ ] **16.12 Auto-gain default** (Listen). Push an EQ or Saturation hard. *Pass if:* Level stays put; only tone changes.
- [ ] **16.13 Auto-gain off** (Listen). Switch auto-gain off. *Pass if:* Level changes with the effect.
- [ ] **16.14 Render states** (Look). Change a setting. *Pass if:* Hatched (out of date) → progress (rendering) → solid (ready).
- [ ] **16.15 Re-render delay** (Function). Change a setting and stop. *Pass if:* Renders again about 250 ms after the last change.
- [ ] **16.16 Split then effect** (Listen). Split a clip, add an effect to one piece. *Pass if:* Only that piece's own render is heard (no older version).
- [ ] **16.17 Reverse** (Listen). F, Reverse, render. *Pass if:* Plays backwards; its entry plays forwards again.
- [ ] **16.18 Polarity** (Listen). F, Ø Polarity on a copy lined up on another channel. *Pass if:* That copy cancels the original.
- [ ] **16.19 Tape stop** (Listen). Highlight last 1–2 s, Tape stop, render. *Pass if:* Holds pitch most of the way, then drops fast.
- [ ] **16.20 Tape start** (Listen). First 1–2 s, Tape start. *Pass if:* Rises fast, then settles in time.
- [ ] **16.21 Tape lengths** (Function). Set start and stop lengths up to 4 s; 0 turns off. *Pass if:* Lengths honoured; overlapping edges share the clip.
- [ ] **16.22 Dither** (Listen). F, Dither, 8/12/16/24 bit. *Pass if:* Hear the depth; same clip always gets the same noise.
- [ ] **16.23 Effect bypass on tile** (Function). ⌥-click an effect tile. *Pass if:* Bypassed.
- [ ] **16.24 Effect remove** (Function). Delete on an effect tile; Remove by the name in its window. *Pass if:* Removed; Remove sits away from ×.
- [ ] **16.25 Effect order** (Function). Drag a tile in the chain. *Pass if:* Order changes; sound follows.

## 17 Pitch guide

- [ ] **17.01 Open** (Look). Select a sung clip, F, Pitch. *Pass if:* Window: roll, lane under it, bar and status left, settings right.
- [ ] **17.02 Mode Auto-Dip** (Listen). Choose Auto-Dip, play. *Pass if:* Voice quieter where it strays from the melody.
- [ ] **17.03 Mode Auto-Wow** (Listen). Choose Auto-Wow. *Pass if:* Phrases slightly faster/slower toward the melody, never past; time paid back in the pause.
- [ ] **17.04 Mode Pivot** (Function). Choose Pivot. *Pass if:* Decided phrase by phrase; status like "3 phrases: 2 with Auto-Wow, 1 with Auto-Dip".
- [ ] **17.05 Mode keys** (Keys). ← → on Mode. *Pass if:* Switches modes.
- [ ] **17.06 Use Auto-Dip above** (Listen). Move it in Pivot. *Pass if:* Lower is stricter, more phrases dipped.
- [ ] **17.07 Retune speed** (Listen). Move from low to 100 %. *Pass if:* Faster closing; above 70 % vibrato pulled in.
- [ ] **17.08 Intensity** (Listen). Move to 100 % on a note a semitone off. *Pass if:* Drops up to 48 dB; no audible switching.
- [ ] **17.09 Fine tuning** (Function). Change each Fine tuning setting. *Pass if:* Each acts as described; status warns when correction held back.
- [ ] **17.10 Octave counts** (Function). Any octave counts as in tune on, sing an octave off. *Pass if:* Judged against the nearest octave.
- [ ] **17.11 Roll keys** (Listen). Click a key on the roll's side. *Pass if:* You hear it.
- [ ] **17.12 Roll ruler** (Function). Click / drag the seconds ruler. *Pass if:* Moves the playhead.
- [ ] **17.13 Draw tool** (Function). Draw, click; drag right after the click. *Pass if:* Adds a note; drag sets length.
- [ ] **17.14 Select tool** (Function). Select, drag a box; double-click. *Pass if:* Selects notes; double-click adds one.
- [ ] **17.15 Move note** (Function). Drag up/down; ⌥-drag. *Pass if:* Semitones; ⌥ by cents.
- [ ] **17.16 Resize note** (Function). Drag a note's right edge. *Pass if:* Resizes.
- [ ] **17.17 Glide** (Function). + between close notes; click glide, drag round handles and square ends. *Pass if:* Glide added, bent, ends moved; Length, Reset curve, Remove glide in panel.
- [ ] **17.18 Fine pitch keys** (Keys). Note selected: ↑ ↓ (⇧ 10 ¢, ⌥ 1 ¢), ← →, Delete. *Pass if:* Each works.
- [ ] **17.19 Tune by ear** (Keys). Pick a note, [ and ] (⇧ 5 ¢). *Pass if:* Trims ±50 ¢ for this clip only; melody lane unchanged; Reset clears.
- [ ] **17.20 Tune by ear moved note** (Function). Move a trimmed note. *Pass if:* Loses its trim (as logged).
- [ ] **17.21 Melody tone** (Listen). Turn Melody tone on, play. *Pass if:* Soft tone follows fine pitch and glides; never rendered.
- [ ] **17.22 Original / Processed** (Listen). Switch while playing. *Pass if:* Clean switch, no click.
- [ ] **17.23 Open MIDI file** (Function). With nothing selected, Open MIDI file (multi-track). *Pass if:* Lead picked; pitch bend as fine pitch (e.g. G4 +25¢).
- [ ] **17.24 Track menu** (Function). Choose another Track. *Pass if:* Its line replaces the lane, one step; drums skipped.
- [ ] **17.25 Melody starts** (Function). Type a time. *Pass if:* Whole melody moves, one step.
- [ ] **17.26 Match melody to audio** (Function). Press it. *Pass if:* Melody slides up to 4 s to where the voice agrees.
- [ ] **17.27 Melody lane choice** (Function). With two melody lanes, change Melody lane. *Pass if:* Guide follows the chosen lane.
- [ ] **17.28 Save to bank** (Function). Save to bank by name. *Pass if:* Kept; same name replaces.
- [ ] **17.29 Use from bank** (Function). Under another clip, Use. *Pass if:* Goes under that clip and is matched, one step.
- [ ] **17.30 Export / import bank** (Function). Export bank file, Import bank file. *Pass if:* Round trip works; duplicates left out.
- [ ] **17.31 Legend** (Look). Look top right of roll. *Pass if:* Voice solid, Skipped dotted, Corrected green dashed.
- [ ] **17.32 Lane under roll** (Look). Look at the lane per mode. *Pass if:* Dip hangs from top; Wow about the middle.
- [ ] **17.33 Render** (Function). Render. *Pass if:* New take in place; original one ↑ away.
- [ ] **17.34 Sound quality** (Listen). Listen to long notes and consonants. *Pass if:* No warble or phasiness; consonants and breaths untouched; no click at edges.
- [ ] **17.35 Undo every change** (Undo/refusal). Make several roll edits, ⌘Z each. *Pass if:* Each is one step.

## 18 Noise editor

- [ ] **18.01 Open** (Function). Select a noisy clip, F, Noise editor. *Pass if:* Large window; plays on opening.
- [ ] **18.02 Set opens whole** (Function). Open on a T2 set. *Pass if:* Shows the whole set, first to last clip.
- [ ] **18.03 Noise sample** (Function). Draw a Noise sample over quiet noise. *Pass if:* Dashed cyan, tagged N.
- [ ] **18.04 Treat area** (Function). Draw a Treat area. *Pass if:* Solid amber, tagged T.
- [ ] **18.05 No treat area** (Function). Only noise samples. *Pass if:* Whole clip treated.
- [ ] **18.06 Area gestures** (Function). Click selects smallest; drag moves; handles resize. *Pass if:* Only the selected area moves.
- [ ] **18.07 Area keys** (Keys). Arrows move, ⇧ resizes, ⌥ finer; Enter adds at playhead. *Pass if:* Each works.
- [ ] **18.08 12-area cap** (Undo/refusal). Add a 13th area. *Pass if:* Refused in words.
- [ ] **18.09 Areas table** (Function). Type a start/end/pitch, Return. *Pass if:* Area changes, one step; Remove deletes.
- [ ] **18.10 Reduction** (Listen). 6 → 60 dB. *Pass if:* Noise down further; no watery sound at moderate settings.
- [ ] **18.11 Sensitivity** (Listen). −6 → +6 dB. *Pass if:* Model raised/lowered.
- [ ] **18.12 Smoothing** (Listen). 20 → 400 ms. *Pass if:* Decisions held longer.
- [ ] **18.13 Linked / Independent / Extend** (Function). Toggle each. *Pass if:* Behaves as described.
- [ ] **18.14 What you hear** (Listen). 1 Original, 2 Processed, 3 Removed noise. *Pass if:* Removed noise holds only noise.
- [ ] **18.15 X, B, D** (Listen). X switches, hold B, hold D while playing. *Pass if:* No click.
- [ ] **18.16 Edges of treat areas** (Listen). Listen at area edges. *Pass if:* No step.
- [ ] **18.17 Floor and Ceiling** (Look). Move them. *Pass if:* Only the picture changes.
- [ ] **18.18 Zoom** (Keys). Wheel, ⌥ wheel, + − ⌥+ ⌥− 0. *Pass if:* Time / pitch zoom; 0 whole clip.
- [ ] **18.19 Overview** (Function). Drag overview, arrows. *Pass if:* Moves the view.
- [ ] **18.20 Spectrum strip** (Look). Play. *Pass if:* Original grey, processed teal / removed pink, model blue.
- [ ] **18.21 Readout** (Look). Point at the spectrogram. *Pass if:* Pitch, nearest note, time, level.
- [ ] **18.22 Results tiles** (Look). After a render. *Pass if:* Noise reduction, frames, cover, level.
- [ ] **18.23 Follows selection** (Function). Select another clip with it open. *Pass if:* Moves there.
- [ ] **18.24 Matches the artifact** (Listen). Same file and areas in the artifact. *Pass if:* Same result.

## 19 Spectral Attenuator (High-End Tamer)

- [ ] **19.01 Open** (Look). Bright vocal, F, Spectral Attenuator. *Pass if:* Three cards, large and centred.
- [ ] **19.02 Depth** (Listen). 0 → max. *Pass if:* 0 leaves the clip unchanged.
- [ ] **19.03 Sensitivity** (Listen). Low, Medium, High. *Pass if:* More resonances caught.
- [ ] **19.04 Speed** (Listen). Both ends. *Pass if:* Cut follows faster / slower.
- [ ] **19.05 Mode** (Listen). Live vs Print. *Pass if:* Print sharper on narrow resonances.
- [ ] **19.06 Range sliders** (Function). Slide low and high edges. *Pass if:* Processing limited to range; 10 Hz steps.
- [ ] **19.07 Range by dragging** (Function). Drag the edges on the display. *Pass if:* Edges move.
- [ ] **19.08 Range kept wide enough** (Function). Push high edge near low edge. *Pass if:* Stays at least half as high again.
- [ ] **19.09 Hear** (Listen). 1, 2, 3; X; hold B, hold D. *Pass if:* Original, Processed, Delta; Delta holds only ringing bands.
- [ ] **19.10 Delta during render** (Listen). Play Delta while a render lands. *Pass if:* No click.
- [ ] **19.11 Match level** (Listen). On / off. *Pass if:* Processed as loud as Original; figure shown.
- [ ] **19.12 Output trim** (Listen). Change with Match on and off. *Pass if:* Heard on top; not rendered.
- [ ] **19.13 Readout and marks** (Look). Point at the display. *Pass if:* Frequency, in/out, cut; up to four resonances found.
- [ ] **19.14 Sharpness / Stereo** (Listen). Broad → Narrow; Coupled / Independent. *Pass if:* Acts as described.
- [ ] **19.15 Use the High-End Tamer** (Undo/refusal). Old project's module, press the button. *Pass if:* Switches in one step; ⌘Z undoes.

## 20 Chorus (Quad Chorus)

- [ ] **20.01 Open** (Look). Sung phrase, F, Chorus. *Pass if:* Presets, timeline, transport, four cards.
- [ ] **20.02 Presets** (Listen). Everything, Revolver double, Organ swell, Gospel choir, Juno shimmer, Wide pad. *Pass if:* Each one step; sounds like its name.
- [ ] **20.03 Module switches** (Function). On, ← Feed, M, S, Trim on each card. *Pass if:* Series feed, mute, solo, level work.
- [ ] **20.04 Solo keys** (Keys). 1 to 4, then 0. *Pass if:* Solo a module; 0 clears.
- [ ] **20.05 Doubler Tape / Natural** (Listen). Switch modes; New wobble. *Pass if:* Tape wanders; Natural retimes in gaps; same seed same wobble.
- [ ] **20.06 Doubler delay below 0** (Listen). Set Delay below 0. *Pass if:* Double plays ahead of the lead.
- [ ] **20.07 Choir** (Listen). Change voices up to 24, Detune, Timing, Air; New take, ‹ ›. *Pass if:* New singers; last four takes kept.
- [ ] **20.08 Chorus engine** (Listen). Depth, Rate, Stereo, Colour, Feedback. *Pass if:* Sweep changes; Feedback sharpens.
- [ ] **20.09 Sync to tempo** (Listen). Sync on, change the tempo map. *Pass if:* Sweep follows the tempo.
- [ ] **20.10 Leslie** (Listen). Stop / Slow / Fast; Inertia; Horn/drum; Drive. *Pass if:* Rotors speed up and slow down smoothly.
- [ ] **20.11 Leslie speed lane** (Function). Split at playhead, set speed, Remove change. *Pass if:* Lane parts change.
- [ ] **20.12 Microphones** (Listen). Drag a mic; arrows (⌥ finer). *Pass if:* Image changes.
- [ ] **20.13 Level lanes** (Function). Drag a node; double-click to add / remove. *Pass if:* Lane changes; no click.
- [ ] **20.14 Timeline keys** (Keys). ↑ ↓ pick lane; ← → node; ⇧ arrows move; Return adds; Delete. *Pass if:* Each works.
- [ ] **20.15 Blend puck** (Listen). Drag; arrows; Home / double-click centres. *Pass if:* Shares shown in corners; no level jump.
- [ ] **20.16 Territory** (Function). Drag nodes; Even. *Pass if:* Spectrum shared.
- [ ] **20.17 Negotiate** (Listen). Centre, Separate. *Pass if:* On the beat; combs apart.
- [ ] **20.18 Mono-safe** (Listen). On; hold M. *Pass if:* Fold-down line says what's lost; mono keeps the chorus.
- [ ] **20.19 Output** (Listen). Mix 0 %, Low/High cut, Width. *Pass if:* Mix 0 = exactly the clip.
- [ ] **20.20 Transport** (Listen). X, hold B, hold D, hold M. *Pass if:* Original, chorus only, mono.
- [ ] **20.21 Match loudness** (Listen). On / off. *Pass if:* Not louder for being processed.
- [ ] **20.22 Edges and tail** (Listen). Clip start / end. *Pass if:* No click; tail ends cleanly.
- [ ] **20.23 Detail** (Function). Show / hide Detail. *Pass if:* Hiding changes nothing heard.
- [ ] **20.24 Use the Quad Chorus** (Undo/refusal). Older project's Chorus. *Pass if:* Old sound until pressed; one step.

## 21 Reverb (Quad Reverb) on a clip

- [ ] **21.01 Open on a clip** (Function). F, Reverb. *Pass if:* 30 % mix on a clip.
- [ ] **21.02 Presets** (Listen). Warm hall, Small booth, Steel plate, Cathedral, Cinematic swell. *Pass if:* Each one step.
- [ ] **21.03 Engine switches** (Keys). M, S, Trim; 1 to 4, 0. *Pass if:* Mute, solo, level.
- [ ] **21.04 Room** (Listen). Size, Absorb; drag S and L; arrows. *Pass if:* Reflections change.
- [ ] **21.05 Hall** (Listen). Decay, Density. *Pass if:* Tail changes.
- [ ] **21.06 Plate / Spring** (Listen). Switch; drag D and P. *Pass if:* Plate vs spring.
- [ ] **21.07 Space** (Listen). Menu: Stairwell, Church, Tunnel, Tiled room, Cave, or an IR. *Pass if:* Each different.
- [ ] **21.08 Space shaping** (Listen). Trim handles; envelope dots. *Pass if:* Response shaped.
- [ ] **21.09 Balance puck** (Listen). Drag across corners. *Pass if:* No level jump.
- [ ] **21.10 Territory** (Function). Age and Frequency nodes; Even. *Pass if:* Shares change.
- [ ] **21.11 Priority** (Function). ‹ › order. *Pass if:* Carve follows the order.
- [ ] **21.12 Carve, Align, Clarity, Hold** (Listen). Toggle / move. *Pass if:* Less masking; lows add.
- [ ] **21.13 Size, Tone** (Listen). Move. *Pass if:* All engines together.
- [ ] **21.14 Pre-delay** (Listen). −200 ms to +300 ms. *Pass if:* Negative builds before the note.
- [ ] **21.15 Stage** (Look). Song vs Impulse. *Pass if:* Colours where each engine is heard.
- [ ] **21.16 Transport** (Listen). X, hold B, hold D. *Pass if:* Original, reverb only.
- [ ] **21.17 Match loudness** (Listen). On a clip. *Pass if:* Not louder for being processed.
- [ ] **21.18 First 5 ms** (Listen). Reverb starting before the clip. *Pass if:* Comes in without a click.
- [ ] **21.19 Tail** (Listen). End of clip. *Pass if:* Dies away cleanly.
- [ ] **21.20 Use the Quad Reverb** (Undo/refusal). Older project's Reverb. *Pass if:* Old sound until switched; one step.

## 22 Delay

- [ ] **22.01 Add** (Function). F, Delay. *Pass if:* Delay window opens.
- [ ] **22.02 Modes** (Listen). Mono, Stereo, Ping-pong. *Pass if:* As described.
- [ ] **22.03 Time ms** (Listen). 1 to 2000 ms. *Pass if:* Echo at that time.
- [ ] **22.04 Tempo note** (Listen). 1/16 to 1 bar; change the tempo map. *Pass if:* Echoes follow tempo.
- [ ] **22.05 Feedback** (Listen). Up to 90 %. *Pass if:* Each repeat down by the feedback.
- [ ] **22.06 Cuts in the loop** (Listen). Low and High cut. *Pass if:* Repeats thin and darken.
- [ ] **22.07 Repeats view** (Look). Look at stems. *Pass if:* Time between and fall match.
- [ ] **22.08 Mix 0 % / 100 %** (Listen). Set Mix. *Pass if:* 0 = original exactly; 100 = echoes only.
- [ ] **22.09 Tail** (Listen). End of clip. *Pass if:* Echoes ring past the clip.

## 23 Saturation (clip and channel)

- [ ] **23.01 Add on channel** (Function). Desk, + Saturation. *Pass if:* Tile appears; click opens.
- [ ] **23.02 Add on clip** (Function). F, Saturation. *Pass if:* Works on the clip.
- [ ] **23.03 Starting points** (Listen). Subtle, Warm, Edgy, Crunchy. *Pass if:* One step; sounds like its name.
- [ ] **23.04 Amount / Color / Mix** (Listen). Both ends; wheel; double-click resets. *Pass if:* Character changes; level held.
- [ ] **23.05 Balance** (Listen). Across centre; ⌥ no detent; double-click resets. *Pass if:* Odd ↔ even.
- [ ] **23.06 Even/odd bars** (Look). Move Balance. *Pass if:* Bars follow.
- [ ] **23.07 Views** (Look). 1 Wave, 2 Curve, 3 Harmonics. *Pass if:* Wave still and flattening as Amount rises.
- [ ] **23.08 Quality** (Listen). Eco → Max. *Pass if:* Less aliasing; latency made up.
- [ ] **23.09 Bypass / Delta** (Listen). Bypass; X; hold B; hold D. *Pass if:* Delta holds only what is added; no click.
- [ ] **23.10 Match loudness on channel** (Listen). Near −12 dBFS, move Amount. *Pass if:* Level stays put.
- [ ] **23.11 Match over (clip)** (Listen). Short-term 3 s vs Whole clip. *Pass if:* 3 s keeps ups and downs.
- [ ] **23.12 Output** (Listen). +3 dB. *Pass if:* 3 dB louder than matched.
- [ ] **23.13 Loudness line** (Look). Play. *Pass if:* Short-term in/out and integrated.
- [ ] **23.14 Peak warning** (Look). Push Output. *Pass if:* Warns over 0 dBFS.
- [ ] **23.15 Detail** (Function). Hardness, Calibration level. *Pass if:* Typed values work.

## 24 Bloom

- [ ] **24.01 Open** (Look). Piano/guitar clip, F, Bloom. *Pass if:* Lanes, transport, 88 keys.
- [ ] **24.02 Strings** (Listen). None, then click keys of the song's key; All, Invert. *Pass if:* Only lit strings ring.
- [ ] **24.03 Follow chords** (Listen). Chords on lane, Follow chords on. *Pass if:* Shared notes ring on, dropped notes damped, empty lane damps all.
- [ ] **24.04 Damper** (Listen). Damper lane point at a phrase end. *Pass if:* Ring stops within a few ms, no click.
- [ ] **24.05 Lanes** (Listen). Draw Bias note, Q, Decay. *Pass if:* Ring follows; no zipper.
- [ ] **24.06 Blend / Gain** (Listen). Move. *Pass if:* Resonance level.
- [ ] **24.07 Harmonics** (Listen). 1 to 16. *Pass if:* More partials.
- [ ] **24.08 Hear** (Listen). X, hold B, hold D. *Pass if:* Original, Blend, Resonance only.
- [ ] **24.09 Trim keeps lanes** (Function). Trim the clip's start. *Pass if:* Lanes stay on the same notes.
- [ ] **24.10 Tail** (Listen). After clip. *Pass if:* Ring dies away; no cut.
- [ ] **24.11 Use Loom B** (Undo/refusal). Old project's Bloom. *Pass if:* One step.

## 25 Desk: layout and strips

- [ ] **25.01 Layout** (Look). Open the Desk (@). *Pass if:* Channels left, then master, group buses, auxes.
- [ ] **25.02 Only channels scroll** (Look). Add 12+ channels, scroll sideways (wheel too). *Pass if:* Master and right side stay; every fader on one baseline.
- [ ] **25.03 Scroll bars shown** (Look). With scroll bars always on (macOS setting / Windows). *Pass if:* Faders still on one line.
- [ ] **25.04 Add channel** (Function). + Channel, or N. *Pass if:* New strip, selected.
- [ ] **25.05 Add group** (Function). + Group. *Pass if:* G1 with blue-teal fader, selected.
- [ ] **25.06 Add aux** (Function). + Aux. *Pass if:* Aux strip, selected.
- [ ] **25.07 Fader colours** (Look). Look at kinds. *Pass if:* White, crimson, blue-teal, green; strips tinted by kind.
- [ ] **25.08 Text readable** (Look). Read every tinted strip. *Pass if:* Readable everywhere.
- [ ] **25.09 Strip select keys** (Keys). ← → across all strips. *Pass if:* Selects channels, master, groups, auxes.
- [ ] **25.10 Fader keys** (Keys). ↑ ↓ (⌥ 0.1 dB), 0. *Pass if:* Moves 1 dB; 0 sets 0 dB.
- [ ] **25.11 Utility key** (Keys). U. *Pass if:* Opens / closes Utility.
- [ ] **25.12 Mute / Solo keys** (Keys). M, S on a channel and on a group. *Pass if:* Mute / solo.
- [ ] **25.13 Rename** (Function). Double-click the name, or Return. *Pass if:* Renames.
- [ ] **25.14 Colour swatch** (Function). Click swatch, pick one of eight. *Pass if:* Colour changes, one step; name read for screen readers.
- [ ] **25.15 Reorder strip** (Function). Drag by name; ⌥ ← →. *Pass if:* Moves among its kind, one step.
- [ ] **25.16 Remove strip** (Undo/refusal). Remove. *Pass if:* Removed with what feeds it; ⌘Z brings it back.
- [ ] **25.17 Mute seamless** (Listen). Mute and unmute while playing. *Pass if:* No click; plug-ins keep running.
- [ ] **25.18 Solo keeps aux** (Listen). Solo a channel with a reverb send. *Pass if:* Reverb still heard.
- [ ] **25.19 Wire flows** (Look). Play. *Pass if:* The wire animates.

## 26 Desk: faders and meters

- [ ] **26.01 Drag** (Function). Drag a fader slowly through 0 dB. *Pass if:* Sticks at 0 dB; one step.
- [ ] **26.02 ⌘ drag** (Function). Drag with ⌘. *Pass if:* Passes 0 dB freely.
- [ ] **26.03 Jump click** (Function). Click the track off the knob. *Pass if:* Jumps there; one step.
- [ ] **26.04 Double-click** (Function). Double-click fader or readout. *Pass if:* 0 dB.
- [ ] **26.05 ⌥-click** (Function). ⌥-click fader. *Pass if:* 0 dB.
- [ ] **26.06 Wheel** (Function). Wheel over a fader; slow trackpad scroll. *Pass if:* Moves; a run is one step.
- [ ] **26.07 No click on jumps** (Listen). Jump / double-click while playing. *Pass if:* No click.
- [ ] **26.08 Undo each** (Undo/refusal). ⌘Z after each. *Pass if:* One press each.
- [ ] **26.09 Click then key** (Undo/refusal). Fader click then 0 or ⌘Z at once. *Pass if:* Click settles first.
- [ ] **26.10 Master fader** (Function). Drag master to top. *Pass if:* Reaches +12 dB on its own scale.
- [ ] **26.11 Meter colours** (Look). Play loud. *Pass if:* Green, amber from ~−11 dB, red from 0 dB.
- [ ] **26.12 Peak hold** (Look). Steady note, then stop. *Pass if:* Peak line falls on its own and goes at Stop.
- [ ] **26.13 H on meter** (Look). H, point at a meter. *Pass if:* Its card shows.

## 27 Desk: tiles, menus and routing

- [ ] **27.01 Add menu** (Function). + on a strip. *Pass if:* Main (EQ, Compressor, Smart-rider), then Extra.
- [ ] **27.02 Dim items** (Look). Look at dim items. *Pass if:* Each says where it goes instead.
- [ ] **27.03 Menu keys** (Keys). ↑ ↓, Enter, Esc, Tab. *Pass if:* Navigates; Esc/Tab closes.
- [ ] **27.04 Menu traps keys** (Keys). With menu open press M, N, U, Space. *Pass if:* Nothing on the Desk moves.
- [ ] **27.05 Menu over toast** (Look). Open a menu while a toast shows. *Pass if:* Menu above.
- [ ] **27.06 Tile click** (Function). Click a tile. *Pass if:* Its window opens.
- [ ] **27.07 Tile bypass** (Function). ⌥-click. *Pass if:* Bypassed.
- [ ] **27.08 Tile reorder** (Listen). Drag in the chain. *Pass if:* Order changes; no gap in sound.
- [ ] **27.09 Tile copy** (Function). ⌥-drag onto another strip; ⌘C then ⌘V. *Pass if:* Settings copied.
- [ ] **27.10 Tile delete** (Function). Delete. *Pass if:* Removed.
- [ ] **27.11 Output menu** (Function). → M, pick G1. *Pass if:* Channel goes into the group; radio items.
- [ ] **27.12 Group sums** (Listen). Two channels to G1. *Pass if:* Group sums them; its modules act on both.
- [ ] **27.13 Group mute/solo** (Listen). Mute / solo G1. *Pass if:* Mutes / solos all it sums.
- [ ] **27.14 Group pan** (Listen). Pan G1. *Pass if:* Overrides channels' pans.
- [ ] **27.15 Send tile** (Listen). Send a channel to an aux. *Pass if:* Aux hears it.
- [ ] **27.16 Send compensation** (Function). Turn on compensation. *Pass if:* Corrects level/tone; reading makes sense.
- [ ] **27.17 Aux reverb rendered** (Look). Change aux reverb. *Pass if:* Hatched → rendering → solid.
- [ ] **27.18 Aux Original / Reverb only** (Listen). In aux's Reverb, X and hold D. *Pass if:* Mix without aux / aux alone.
- [ ] **27.19 Aux preset keeps mix** (Function). Pick a preset on aux. *Pass if:* Mix stays 100 %.

## 28 Utility

- [ ] **28.01 Gain** (Listen). Open Utility, change gain. *Pass if:* Trim before everything.
- [ ] **28.02 Unity** (Listen). 0 dB. *Pass if:* Exactly unchanged.
- [ ] **28.03 Bypass and copy** (Function). ⌥-click; ⌥-drag; ⌘C ⌘V. *Pass if:* Work.

## 29 Channel EQ

- [ ] **29.01 Open** (Look). Click EQ tile. *Pass if:* Covers most of the screen; moves by its header.
- [ ] **29.02 Analyser** (Look). Play. *Pass if:* Analyser matches what you hear; same shape as the artifact a moment after opening.
- [ ] **29.03 Add point** (Function). Double-click. *Pass if:* Point added; below 100 Hz low shelf, above 5 kHz high shelf.
- [ ] **29.04 Move point** (Function). Drag. *Pass if:* Frequency and gain.
- [ ] **29.05 Width** (Function). Wheel over a point. *Pass if:* Width changes.
- [ ] **29.06 Pick points** (Keys). 1 to 8. *Pass if:* Picks points.
- [ ] **29.07 Point chips** (Function). Click; ⇧-click. *Pass if:* Select; add to selection.
- [ ] **29.08 Selected point panel** (Function). Sliders and typed values. *Pass if:* Several points show mixed.
- [ ] **29.09 Cut slopes** (Listen). 12, 24, 48 dB/oct while playing. *Pass if:* Fades into the new slope.
- [ ] **29.10 Range** (Look). ±6, 12, 18, 36. *Pass if:* Only the view.
- [ ] **29.11 Room for** (Look). Click a region. *Pass if:* Gets ~60 % width; Equal for all resets.
- [ ] **29.12 View / pairs** (Function). Mid / Side, Left / Right, double-click. *Pass if:* Complementary pair; hollow partner dot.
- [ ] **29.13 Mid boost** (Listen). Boost Mid. *Pass if:* Centre fuller, sides narrower by the same.
- [ ] **29.14 Placement** (Listen). Cut on Side only. *Pass if:* Tightens low end without touching centre.
- [ ] **29.15 Presets** (Function). Hover (dashed preview), click. *Pass if:* Points in, one step.
- [ ] **29.16 A / B** (Listen). Switch. *Pass if:* Two settings; playback follows at once.
- [ ] **29.17 Bypass, X, B, D** (Listen). While playing. *Pass if:* No click; Delta only what EQ changes.
- [ ] **29.18 Listen** (Listen). Mid, Side, Left, Right, Mono (⌥M, ⌥S). *Pass if:* Frame amber; hears that image.
- [ ] **29.19 Solo / Mute point** (Listen). While playing. *Pass if:* No click.
- [ ] **29.20 Dynamic point** (Listen). Make a bell dynamic; Reacts, Threshold, Range, Auto. *Pass if:* "now x dB" moves; follows the voice smoothly.
- [ ] **29.21 Dynamic off while cutting** (Listen). Switch Dynamic off. *Pass if:* Glides back without click.
- [ ] **29.22 Point after delete** (Listen). Delete a point, add one. *Pass if:* No thump.
- [ ] **29.23 Tighten the low end** (Listen). On a stereo pair; Below 40–300 Hz. *Pass if:* Below mono.
- [ ] **29.24 Readouts** (Look). Play. *Pass if:* Correlation, low correlation, width.
- [ ] **29.25 Sweep** (Listen). Listen to the sweep, move slider. *Pass if:* Hear what a narrow cut removes (~0.4 s behind).
- [ ] **29.26 Make a cut from Sweep** (Function). Make it a static / dynamic cut. *Pass if:* Point created at that frequency.
- [ ] **29.27 Peak buttons** (Function). ‹ Peak, Peak ›. *Pass if:* Land on real resonances.
- [ ] **29.28 Options** (Function). Analyser before/after, smoothing, snap to notes, gain steps. *Pass if:* Work.
- [ ] **29.29 Auto-gain** (Listen). Boost a lot. *Pass if:* Level held.
- [ ] **29.30 No stutter** (Listen). Open window, move points while playing. *Pass if:* Playback never stutters.
- [ ] **29.31 Older EQ** (Listen). Open old project. *Pass if:* Sounds as before.

## 30 Compressor

- [ ] **30.01 Open** (Look). Click Compressor tile. *Pass if:* Lanes, curve, controls.
- [ ] **30.02 Lanes** (Look). Play. *Pass if:* Waveform, before/after levels, thresholds, gain.
- [ ] **30.03 Transfer curve** (Function). Drag round handle sideways / up-down; knee squares; teal gate square. *Pass if:* Threshold, ratio, knee, gate.
- [ ] **30.04 Controls keys** (Keys). ← → (⇧ four, ⌥ fine), Home, End. *Pass if:* Steps.
- [ ] **30.05 Measure** (Listen). Momentary, RMS 10/50/300 ms, Peak 1/10/100 ms. *Pass if:* Peak catches transients; RMS 300 rides body; no click switching.
- [ ] **30.06 Lookahead / Dry-wet** (Listen). Change while playing. *Pass if:* No jump.
- [ ] **30.07 Auto gain-match** (Listen). Compress hard. *Pass if:* Level put.
- [ ] **30.08 Hear** (Listen). X, hold B, hold D. *Pass if:* Original, only what changes.
- [ ] **30.09 Bypass (On)** (Listen). Switch off. *Pass if:* Original back.
- [ ] **30.10 Figures** (Look). After measuring. *Pass if:* Mean, deviation, gain-match, deepest reduction, peak.
- [ ] **30.11 Fixed latency** (Listen). Move lookahead. *Pass if:* Channel never moves in time.
- [ ] **30.12 Older Compressor** (Listen). Old project. *Pass if:* Keeps its curve.

## 31 Smart-rider

- [ ] **31.01 Add** (Function). + Smart-rider on a vocal. *Pass if:* Tile; window opens.
- [ ] **31.02 Layout** (Look). Open window. *Pass if:* Leveling, then Sibilance and breaths, then the Ride; curve and detectors under closed Detail.
- [ ] **31.03 Leveling** (Listen). Amount, Speed, Tail-lift. *Pass if:* Loud phrases down, soft up, slowly, no pumping.
- [ ] **31.04 Sibilance and breaths** (Listen). Balance tonal and non-tonal. *Pass if:* Tucked under the voice.
- [ ] **31.05 Ride** (Listen). Amount, Range. *Pass if:* Ride depth.
- [ ] **31.06 Ride lane** (Look). Look at fader lane. *Pass if:* Cuts fill down, lifts up; ticks for events.
- [ ] **31.07 Step events** (Keys). N, Return to pin. *Pass if:* Pins; pinned survive re-analysis.
- [ ] **31.08 Unpin** (Function). ⌥-click a pinned region. *Pass if:* Given back.
- [ ] **31.09 Hear** (Listen). X, hold B, hold D. *Pass if:* D only what ride removes.
- [ ] **31.10 Setting while playing** (Listen). Move a setting. *Pass if:* Glides over 20 ms, no click.
- [ ] **31.11 Lanes navigation** (Keys). Click, drag, wheel, + − 0, ← →. *Pass if:* Seek, pan, zoom.
- [ ] **31.12 Older rider** (Undo/refusal). Old project. *Pass if:* Use Balance / Use Tail-lift buttons; old sound.
- [ ] **31.13 Refusal shake** (Look). Trigger a refusal. *Pass if:* Toast shakes.

## 32 PAN+

- [ ] **32.01 Open** (Look). Click Pan+ on a mono voice. *Pass if:* Artifact's page layout.
- [ ] **32.02 Source menu** (Look). Top menu. *Pass if:* Says which source and bounce you edit (no channel box).
- [ ] **32.03 Format tabs** (Listen). 1, 2, 3 while playing. *Pass if:* Master's icons; glides 20 ms, no level jump.
- [ ] **32.04 Hold for mono** (Listen). Hold M. *Pass if:* Mono bounce while held; with Maximizer, Mono master.
- [ ] **32.05 Channel switch** (Keys). [ and ]. *Pass if:* Previous / next channel.
- [ ] **32.06 Link** (Keys). L; ⌘ moves one alone. *Pass if:* Pan and angle together.
- [ ] **32.07 Pan range** (Function). ±30, 60, 90°. *Pass if:* Linked angles move.
- [ ] **32.08 Pan law** (Listen). 3, 4.5, 6 dB. *Pass if:* Centre level changes.
- [ ] **32.09 Stereo balance** (Listen). Pan a stereo pair hard. *Pass if:* One side down, not both.
- [ ] **32.10 Mono fold** (Listen). Stereo pair in Mono; Fold; Keep level. *Pass if:* No hollow sound.
- [ ] **32.11 Match loudness** (Listen). On / off while playing. *Pass if:* Mono and Binaural as loud as Stereo; glides.
- [ ] **32.12 Width** (Listen). Drag Width while playing. *Pass if:* Glides; one step on release.
- [ ] **32.13 Binaural angle** (Listen). 60° on headphones. *Pass if:* Outside the head.
- [ ] **32.14 Height** (Keys). ↑ ↓ (⇧ 10°, ⌥ 1°), Home. *Pass if:* Height changes.
- [ ] **32.15 Distance** (Listen). 0.5, 1.2, 8 m. *Pass if:* Room and top change, not level.
- [ ] **32.16 Spread** (Listen). Stereo source, Spread dial only. *Pass if:* Width around head.
- [ ] **32.17 Room** (Function). New channels. *Pass if:* No Room on new channels.
- [ ] **32.18 Back to the middle** (Undo/refusal). Back to the middle (mono). *Pass if:* Mono in one step.
- [ ] **32.19 Puck and pan follow** (Function). Drag puck in Binaural; then pan. *Pass if:* Each follows the other.
- [ ] **32.20 Automate position** (Function). Hold A, click scene or Angle. *Pass if:* "Automate position" armed.
- [ ] **32.21 Motion pass** (Listen). Record a slow circle, one that stops. *Pass if:* Glides without steps; stopped part sounds still.
- [ ] **32.22 Doppler** (Listen). Fast pass. *Pass if:* Pitch bends per ear.
- [ ] **32.23 Stand-in** (Listen). Grab puck while playing. *Pass if:* Short colour change (stand-in), then render.
- [ ] **32.24 Render status** (Look). Binaural status. *Pass if:* Names no stand-in once ready.
- [ ] **32.25 Timeline fold row** (Look). Look. *Pass if:* Fold-down safety per half second.
- [ ] **32.26 Goniometer and bridge** (Look). Look. *Pass if:* Readings plausible.
- [ ] **32.27 Older panner** (Undo/refusal). Old channel. *Pass if:* Use PAN+'s panner button.

## 33 Master and monitoring

- [ ] **33.01 Master strip** (Look). Look. *Pass if:* 172 px, graphite and amber, monitoring block.
- [ ] **33.02 Format** (Look). Mono / Stereo / Binaural on master. *Pass if:* Dot per bounce ● ◐ ○.
- [ ] **33.03 Format switch** (Listen). Switch while playing. *Pass if:* Finished bounce plays at once.
- [ ] **33.04 Link** (Function). Link off, edit, switch formats; Link on. *Pass if:* Off keeps each; on keeps current.
- [ ] **33.05 Add master module** (Function). + on master. *Pass if:* One each, in master order; dim if on.
- [ ] **33.06 Plays without modules** (Look). Change master module. *Pass if:* Mix plays without until render ready; strip says so.
- [ ] **33.07 Master M / S** (Undo/refusal). Press them. *Pass if:* Says not built; changes nothing.
- [ ] **33.08 Monitor setups** (Listen). Flat, Mix Cubes, NS10s, Bedroom, Kitchen, Stairwell. *Pass if:* Each changes only listening.
- [ ] **33.09 Monitor not exported** (Listen). Export with NS10s on. *Pass if:* Export sounds Flat.
- [ ] **33.10 Monitor not undo** (Undo/refusal). Change setup, ⌘Z. *Pass if:* Not an undo step; kept in browser.
- [ ] **33.11 Monitoring Mono / Side** (Listen). Press while playing. *Pass if:* Changes only what you hear.

## 34 Master EQ

- [ ] **34.01 Open** (Look). + Master EQ, click tile. *Pass if:* Two cards.
- [ ] **34.02 Add band** (Function). Double-click; Add buttons. *Pass if:* Bell 1 kHz, shelves, cuts; max 8.
- [ ] **34.03 Drag band** (Function). Drag; ⇧ half dB; wheel width. *Pass if:* Works.
- [ ] **34.04 Process** (Listen). Left/Right vs Mid/Side; Edit Both/Mid/Side. *Pass if:* Side band leaves Mid untouched.
- [ ] **34.05 Presets** (Function). Flat, Fix the mix, Wider and airier. *Pass if:* Replace bands.
- [ ] **34.06 Amount** (Listen). 0–200 %. *Pass if:* Scales all.
- [ ] **34.07 Dynamic band** (Listen). Dashed handle, threshold tick; Set threshold from this mix. *Pass if:* Dips only where harsh; active share.
- [ ] **34.08 Strip** (Function). Dynamic gains over song. *Pass if:* Click moves playhead.
- [ ] **34.09 Zero phase** (Listen). Kick and bass. *Pass if:* Stay tight.
- [ ] **34.10 Compare** (Listen). X, hold B, hold D, What changed (latch). *Pass if:* No click, also while switching format.
- [ ] **34.11 Render landing** (Listen). Change while playing. *Pass if:* No jump.
- [ ] **34.12 References** (Look). + Add a track, genre average. *Pass if:* Spectra drawn, matched.
- [ ] **34.13 Display** (Look). Tilt, Gain, Level span. *Pass if:* View only.
- [ ] **34.14 Output / Match** (Look). Output up. *Pass if:* Peak tile warns.
- [ ] **34.15 Older Master EQ** (Undo/refusal). Old project. *Pass if:* Use the linear-phase EQ.

## 35 Master Compressor

- [ ] **35.01 Add** (Function). + Master Compressor. *Pass if:* Tile; same settings as channel Compressor.
- [ ] **35.02 Sound** (Listen). Compress the mix. *Pass if:* Rendered over the song; lookahead made up.
- [ ] **35.03 Compare on master** (Function). X, B, D. *Pass if:* Status explains how to compare.

## 36 Maximizer

- [ ] **36.01 Open** (Look). + Maximizer, click tile. *Pass if:* Artifact layout.
- [ ] **36.02 Presets** (Function). Glue, Clean, Loud, All stages off (arrows don't apply passing). *Pass if:* Applied on choose.
- [ ] **36.03 Feel** (Listen). Tight → Slow. *Pass if:* No pumping at Slow.
- [ ] **36.04 Lift** (Listen). Amount, threshold, floor. *Pass if:* Quiet passages up ≤12 dB.
- [ ] **36.05 Squeeze** (Listen). Amount. *Pass if:* Loud passages down.
- [ ] **36.06 Push vs Target** (Listen). Set by Push, then Target. *Pass if:* Target lands on loudness.
- [ ] **36.07 Ceiling** (Listen). Drag ceiling. *Pass if:* True peak under ceiling.
- [ ] **36.08 Graph handles** (Function). Drag L, S, floor, rings, knee; arrows with ⌥. *Pass if:* Work.
- [ ] **36.09 Stage off** (Listen). Switch a stage off. *Pass if:* That stage stops.
- [ ] **36.10 Compare** (Listen). X, hold B, hold D; Match loudness when comparing. *Pass if:* Maximized at input loudness; no click.
- [ ] **36.11 Link** (Function). Link off, 1 2 3. *Pass if:* Per-format settings.
- [ ] **36.12 Readouts** (Look). After render. *Pass if:* Loudness, true peak, LRA, PLR.
- [ ] **36.13 Older Maximizer** (Undo/refusal). Old project. *Pass if:* Same sound until switched.

## 37 Master Metrics

- [ ] **37.01 Open** (Look). + Master Metrics, click tile. *Pass if:* Artifact layout.
- [ ] **37.02 Profile** (Look). Streaming, Loud pop, Dynamic. *Pass if:* Ranges change.
- [ ] **37.03 Reference** (Look). Pick from References. *Pass if:* Ref column, dotted lines.
- [ ] **37.04 Mix / Reference** (Listen). X, hold B. *Pass if:* Level-matched; no click; fades at its end.
- [ ] **37.05 Vocal** (Function). Pick lead channel; back to estimate. *Pass if:* Vocal − rest rows.
- [ ] **37.06 Scope** (Keys). L, S, W. *Pass if:* Live, Selection, Whole.
- [ ] **37.07 Timeline** (Function). Drag, edges, ⇧→. *Pass if:* Selection; all panels read it.
- [ ] **37.08 Resonances** (Keys). Chip, Esc twice. *Pass if:* Cursor holds, releases.
- [ ] **37.09 Formats** (Function). 1, 2, 3 while playing. *Pass if:* Readings per format.
- [ ] **37.10 Numbers plausible** (Look). Compare with the artifact on the same mix. *Pass if:* Same numbers.
- [ ] **37.11 Read-only** (Listen). Toggle Metrics. *Pass if:* Changes no sample.

## 38 Automation

- [ ] **38.01 Ride a fader** (Function). Hold A, click a fader, play, move it; Return. *Pass if:* Ride kept as a lane take.
- [ ] **38.02 Discard a ride** (Function). Same, Esc. *Pass if:* Ride discarded.
- [ ] **38.03 Ride pan and send** (Function). Hold A on pan, then a send. *Pass if:* Each rides.
- [ ] **38.04 Ring and ghost** (Look). Look at an automated control. *Pass if:* Ring and ghost on the Desk.
- [ ] **38.05 Automation room** (Look). @ to Automation. *Pass if:* Lanes on the Deck's time axis.
- [ ] **38.06 Add point** (Function). Click a lane. *Pass if:* Point held to the grid's eighths; one step.
- [ ] **38.07 Move point** (Function). Drag. *Pass if:* Moves.
- [ ] **38.08 Box pick** (Function). Drag empty space; Delete. *Pass if:* Picks; removes.
- [ ] **38.09 Lane sets** (Keys). Click lane names (⇧-click more), press 1–9. *Pass if:* Overlay moves points together.
- [ ] **38.10 Lane set overlay** (Function). Drag a stretch, drag inside. *Pass if:* Moves the set's points.
- [ ] **38.11 Binaural position lane** (Function). Add for a channel. *Pass if:* Angle solid, height dashed, distance dotted; click adds.
- [ ] **38.12 Lanes on Deck** (Function). Lanes button on a channel. *Pass if:* Lanes below its row.
- [ ] **38.13 Playback follows** (Listen). Play over a ride. *Pass if:* Smooth; no zipper.

## 39 Export

- [ ] **39.01 Open** (Function). Export. *Pass if:* Mixes, range, format, bit depth.
- [ ] **39.02 Mixes** (Function). Mono, Stereo, Binaural, any or all. *Pass if:* One file per mix.
- [ ] **39.03 Range** (Function). Highlight an area, export. *Pass if:* Only the area.
- [ ] **39.04 WAV depths** (Function). 16, 24 (dithered), 32 float. *Pass if:* Correct files.
- [ ] **39.05 Opus** (Function). Opus. *Pass if:* Smaller Ogg; decodes to length.
- [ ] **39.06 Report** (Look). After render. *Pass if:* Hash, loudness, true peak per file.
- [ ] **39.07 Repeat export** (Function). Export twice. *Pass if:* Same hash.
- [ ] **39.08 Null test** (Function). Run the null test. *Pass if:* Cancels.
- [ ] **39.09 Binaural tail** (Listen). Binaural export. *Pass if:* Room rings on after the song.
- [ ] **39.10 Match in export** (Listen). Mono / Binaural export. *Pass if:* As loud as Stereo.
- [ ] **39.11 Plays in other apps** (Function). Open exports elsewhere. *Pass if:* Play correctly.

## 40 Help, Guide, History and Notes

- [ ] **40.01 Guide H** (Look). H, point at things. *Pass if:* Card next to pointer, follows it.
- [ ] **40.02 Guide F1** (Keys). F1. *Pass if:* Same.
- [ ] **40.03 Guide on focus** (Keys). Tab with H on. *Pass if:* Card for the focused control.
- [ ] **40.04 Short cards** (Look). Point at single sliders and buttons. *Pass if:* Own short card.
- [ ] **40.05 More in Help** (Function). Card with More in Help, ⇧H. *Pass if:* Opens the article.
- [ ] **40.06 Help ⇧H** (Keys). Search "crossfade", "autotune", "undo". *Pass if:* Results; ↑ ↓ Enter; Esc clears then closes.
- [ ] **40.07 Key sheet ?** (Function). ?. *Pass if:* All keys with search.
- [ ] **40.08 Tour** (Function). Open Tour. *Pass if:* Step done when the feature is used.
- [ ] **40.09 History Y** (Function). Y. *Pass if:* Steps by channel and category.
- [ ] **40.10 Switch one step off** (Undo/refusal). Toggle a step from ten edits ago. *Pass if:* Later steps keep effect.
- [ ] **40.11 Go back** (Undo/refusal). Go back. *Pass if:* Undoes it and after.
- [ ] **40.12 Notes** (Function). ⌥⌘N, type, Return. *Pass if:* Saved to Notes/usability.md with where you were.
- [ ] **40.13 Notes Esc** (Keys). Esc. *Pass if:* Closes.

## 41 Windows (all module windows)

- [ ] **41.01 One at a time** (Function). Open EQ, then Library. *Pass if:* Opening one closes the other.
- [ ] **41.02 Move by header** (Function). Drag a window's header. *Pass if:* Moves.
- [ ] **41.03 Esc closes** (Keys). Esc in a window. *Pass if:* Closes.
- [ ] **41.04 Keys stay in window** (Keys). Digits, numpad, bare letters inside a window. *Pass if:* Don't reach the Deck/Desk.
- [ ] **41.05 Space on Detail** (Keys). Focus Detail, Space. *Pass if:* Opens Detail, doesn't play.
- [ ] **41.06 Return in field** (Keys). Type in a field, Return. *Pass if:* Keeps focus in the window.
- [ ] **41.07 Dial wheel** (Function). Wheel on a dial. *Pass if:* Turns it; window doesn't scroll.
- [ ] **41.08 Dial reset** (Function). Double-click a dial. *Pass if:* Default.
- [ ] **41.09 Stepped dials ⌥** (Keys). ⌥ arrows on stepped dial. *Pass if:* At least one step.
- [ ] **41.10 Quick release** (Function). Drag a dial and release quickly. *Pass if:* Keeps the last move.
- [ ] **41.11 Disabled look** (Look). Look at disabled buttons. *Pass if:* Look disabled.
- [ ] **41.12 Hovered primary** (Look). Hover a primary button. *Pass if:* Readable.
- [ ] **41.13 Glass** (Look). Floating windows. *Pass if:* Blur, readable text.

## 42 Accessibility and look

- [ ] **42.01 Keyboard only** (Keys). Mouse away: Tab to timeline, ← →, context strip, Effects, module, Esc, ⌘Z. *Pass if:* All reachable.
- [ ] **42.02 Screen reader** (Keys). VoiceOver or NVDA, same path. *Pass if:* Sensible names; status announced.
- [ ] **42.03 Colour not only cue** (Look). Look across. *Pass if:* Shapes, dashes, names too.
- [ ] **42.04 Dark plum only** (Look). Look across rooms. *Pass if:* No stray light colours.
- [ ] **42.05 Contrast** (Look). Read small text. *Pass if:* Readable.

## 43 Robustness and edge cases

- [ ] **43.01 Refusals change nothing** (Undo/refusal). Each refusal. *Pass if:* Nothing changed; nothing to undo.
- [ ] **43.02 Every action named** (Undo/refusal). Do 20 different things, read Undo. *Pass if:* Each is named.
- [ ] **43.03 Long undo chain** (Undo/refusal). 50 steps, ⌘Z all, ⇧⌘Z all. *Pass if:* Back exactly.
- [ ] **43.04 44.1 vs 48 kHz** (Listen). Projects at both rates. *Pass if:* Same behaviour.
- [ ] **43.05 Long song** (Listen). 10-minute session. *Pass if:* Renders finish; no stutter.
- [ ] **43.06 Many channels** (Listen). 24 channels with modules. *Pass if:* Playback steady.
- [ ] **43.07 Reload mid-render** (Function). Reload while rendering. *Pass if:* Recovers.
- [ ] **43.08 Tab in background** (Function). Background tab, return. *Pass if:* Plays on; state intact.
- [ ] **43.09 Write a note on failure** (Function). Any failure. *Pass if:* Note with ⌥⌘N.
