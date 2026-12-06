# Gaps

Where the sources are silent, disagree, or the owner has not decided. Each entry names the
default built and where. Provisional defaults may be overturned by the owner.

## Open questions from the revision plan (build prompt section 16)

| Question | Default to build | Built in |
| --- | --- | --- |
| Which sample rate does a project use? | Set when the project is made, stored with it, imports converted once into the Library | Section 6, phase 3 |
| Does an effect on a set apply to each clip or to the set as one? | To each member with one linked setting; the sum goes through a group bus | Section 13 |
| Where does a clip's chain sit in the order? | Before the channel chain: Noise editor and Pitch first, then tape and polarity, then the rest in the channel's fixed order | Section 13 |
| Which history does a clip edit belong to? | The clip's channel. A set spanning channels writes one linked, named step on each | Section 13 |
| Which key does fine adjustment use? | ⌥ on a control, with ⌥ on an object still meaning copy. Test in phase 3 | Section 9 |
| Which letters stay? | Module letters only open a window from its strip. A/B compare takes X, Chorus takes a new letter | Sections 9, 12 |
| Where does the Master Compressor sit? | Master EQ, Master Compressor, Maximizer, Metering | Section 11 |
| Which key makes a set? | ⌘G stays | Sections 9, 10 |
| How many inputs can the browser deliver? | The interface's first two. Test more before promising them | Section 13 |
| Is dither a clip tool at all? | Yes, as a bounce option; Export applies it whenever it lowers the bit depth | Sections 11, 13 |
| Which chord opens the notes card? | ⌥⌘N, checked against browser shortcuts, left out of every key list | Section 13 |
| How big may a project grow? | Measure in phase 3, then a cache budget per channel, evicting least recently used renders | Section 7, phase 10 |
| Which export formats ship? | WAV and Opus first. Test AAC, MP3 and FLAC before promising them | Section 11 |
| How is the app installed? | The local-script route; test early whether the browser keeps folder permission between launches | Section 4, phase 1 |
| Can every gesture be done from the keyboard? | Every drawn thing gets a table route through the context strip; a screen-reader pass is part of each module's sign-off | Sections 9, 14 |

## The draft's own open questions

To be filled in from the draft in session 1: the fade interpretation, the magnet targets,
and the fixed order of modules.

## Unconfirmed proposals

See `docs/decisions.md`, "Proposals not yet confirmed by the owner".

## Build gaps found so far

- **Offline app and the isolation headers.** The installed app must get COOP/COEP when the
  local script is not running; a service worker is a second file. Phase 1 decides how the
  one-file promise is kept. Until then every feature must also work through message transfer.
