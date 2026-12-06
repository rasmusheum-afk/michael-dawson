---
name: listening-checklist
description: Write the owner's listening and hands-on checks for a finished feature or phase gate into docs/to-try.md. Use at the end of every session that changes sound, recording, latency or feel.
---
# Listening checklist

Claude can measure sound but cannot hear it, touch the audio interface or run a second machine. At the end of each session, add to the top of `docs/to-try.md`:

- **What to open:** the exact steps from `pnpm serve` to the feature.
- **Listen for:** bypass null, extremes of every control, tails ending without a click, joins and edits without clicks, A/B (X) at matched loudness.
- **Hardware (when relevant):** record from the Scarlett at 44.1 and 48 kHz on macOS and Windows, unplug mid-take, send the diagnostics file.
- **Second system (when relevant):** run the golden hash suite in Chrome and Edge on the other OS and send the report.
- **Real-time load (when relevant):** play the heaviest project for ten minutes and send the underrun count.
- **How to report:** the notes card (⌥⌘N) once it exists; until then, a message in the project thread.

Keep each item to one or two lines.
