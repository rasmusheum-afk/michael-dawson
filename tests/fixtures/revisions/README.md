# Projects saved by each revision

One project per delivered revision of Michael Dawson, each saved by that revision's own build
(`/mnt/project-files/builds/michael-dawson-revision*.zip`): Bass.wav and Keys.wav imported
(`sineWav(4, 110)` and `sineWav(4, 330)` from `tests/browser/support/wav.ts`), an EQ added to
Bass on the Desk, then ⌘S. The files are exactly as those builds wrote them.

`tests/browser/v8-old-projects.spec.ts` opens, plays and exports each one;
`packages/project/src/revisions.test.ts` reads each and brings it forward. Add the next
revision's project here when it ships.
