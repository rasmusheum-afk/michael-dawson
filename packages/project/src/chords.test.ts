import { describe, expect, it } from "vitest";
import { chordNotes, chordSpans, chordsOf, editChord, parseChord, placeChord, removeChord, setChords, typeChords } from "./chords.ts";
import { chordsFromNotes, nameChord, readMidi } from "./midi.ts";
import { melodyLine, pickMelodyTrack } from "./musical.ts";
import { createProject, PROJECT_FORMAT, type Edit, type Project } from "./model.ts";
import { parseProject } from "./file.ts";

// The shared chord lane (build prompt §13, "Chord and MIDI input"; draft p. 55).

const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
const notes = (s: string) => chordNotes(parseChord(s)!);

describe("chord symbols", () => {
  it("stack thirds up to the 13th, as the draft's Dm13 example", () => {
    expect(notes("Dm13")).toBe("D E F G A B C");
    expect(notes("C")).toBe("C E G");
    expect(notes("Am")).toBe("A C E");
    expect(notes("G7")).toBe("G B D F");
    expect(notes("Fmaj7")).toBe("F A C E");
    expect(notes("Bm7b5")).toBe("B D F A");
    expect(notes("Bø")).toBe("B D F A");
    expect(notes("Cdim7")).toBe("C E♭ F♯ A");
    expect(notes("Caug")).toBe("C E A♭");
    expect(notes("Dsus4")).toBe("D G A");
    expect(notes("Csus2")).toBe("C D G");
    expect(notes("C6")).toBe("C E G A");
    expect(notes("Cadd9")).toBe("C D E G");
    expect(notes("C7#9")).toBe("C E♭ E G B♭");
    expect(notes("F♯maj9")).toBe("F♯ A♭ B♭ C♯ F");
    expect(notes("G7/B")).toBe("G B D F");
    expect(parseChord("G7/B")!.bass).toBe(11);
    // The chord tones and the extensions are apart.
    const d = parseChord("Dm13")!;
    expect(d.tones).toBe((1 << 2) | (1 << 5) | (1 << 9) | (1 << 0));
  });

  it("refuses what does not read", () => {
    for (const s of ["", "H7", "Cxyz", "Cmaj7q", "7"]) expect(parseChord(s), s).toBeNull();
  });
});

describe("the chord lane", () => {
  it("typed chords take a bar each from the bar that holds the playhead; one step", () => {
    let p = createProject(48_000);
    // 100 bpm straight grid: a bar is 4 × 0.6 s = 115 200 samples.
    const r = typeChords(p, 120_000, "C Am | F G7");
    p = ok(r);
    expect(chordsOf(p).map((b) => [b.start, b.length, b.symbol])).toEqual([
      [115_200, 115_200, "C"],
      [230_400, 115_200, "Am"],
      [345_600, 115_200, "F"],
      [460_800, 115_200, "G7"],
    ]);
    const bad = typeChords(p, 0, "C Hm");
    expect(bad.ok ? "" : bad.reason).toBe("“Hm” is not a chord this lane reads. Type a root and a quality, such as Dm7, F♯maj9 or G7/B.");
    // Typing over a chord replaces it; the neighbours stay.
    const q = ok(typeChords(p, 240_000, "Em"));
    expect(chordsOf(q).map((b) => b.symbol)).toEqual(["C", "Em", "F", "G7"]);
    // A shortened block leaves room; an edit that overlaps cuts the neighbour back.
    const id = chordsOf(q)[1]!.id;
    const longer = ok(editChord(q, id, { length: 115_200 + 57_600 }));
    expect(chordsOf(longer).map((b) => [b.symbol, b.start, b.length])).toEqual([["C", 115_200, 115_200], ["Em", 230_400, 172_800], ["F", 403_200, 57_600], ["G7", 460_800, 115_200]]);
    expect(chordsOf(ok(removeChord(q, id))).map((b) => b.symbol)).toEqual(["C", "F", "G7"]);
    // Spans for Pitch and Bloom: tones and extensions as one mask.
    expect(chordSpans(q, 0, 240_000)).toEqual([
      { from: 115_200, to: 230_400, mask: (1 << 0) | (1 << 4) | (1 << 7) },
      { from: 230_400, to: 345_600, mask: (1 << 4) | (1 << 7) | (1 << 11) },
    ]);
  });

  it("Pitch's strip places a chord that lasts until the next one, taking over the chord it lands in; one step", () => {
    // The pitch graph artifact: "Click the strip above the ruler to place the chosen chord on the
    // nearest beat"; a chord lasts until the next.
    let p = createProject(48_000);
    p = ok(placeChord(p, 28_800, "Dm7", 200_000));
    expect(chordsOf(p).map((b) => [b.start, b.length, b.symbol])).toEqual([[28_800, 171_200, "Dm7"]]);
    // A second chord before it runs up to it; one inside it takes over the rest of it.
    p = ok(placeChord(p, 0, "C", 100));
    p = ok(placeChord(p, 115_200, "G7", 120_000));
    expect(chordsOf(p).map((b) => [b.start, b.length, b.symbol])).toEqual([[0, 28_800, "C"], [28_800, 86_400, "Dm7"], [115_200, 84_800, "G7"]]);
    // Placed where a chord starts, it replaces it.
    p = ok(placeChord(p, 28_800, "F♯m7b5", 0));
    expect(chordsOf(p).map((b) => b.symbol)).toEqual(["C", "F♯m7b5", "G7"]);
    expect(chordsOf(p)[1]!.length).toBe(86_400);
    const bad = placeChord(p, 0, "Hmaj", 1_000);
    expect(bad.ok ? "" : bad.reason).toBe("“Hmaj” is not a chord this lane reads. Type a root and a quality, such as Dm7, F♯maj9 or G7/B.");
    // Every quality the strip offers reads.
    for (const q of ["", "min", "dim", "aug", "sus2", "sus4", "6", "m6", "7", "maj7", "m7", "m7b5", "dim7", "9", "maj9", "m9", "11", "m11", "13", "maj13"]) expect(parseChord(`C♯${q}`), q).not.toBeNull();
  });

  it("is saved in format 18 and an older file opens with no chords", () => {
    const p = ok(typeChords(createProject(48_000), 0, "Dm7 G7 Cmaj7"));
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(back.ok && back.value.chords).toEqual(p.chords);
    const old = parseProject({ ...JSON.parse(JSON.stringify(createProject(48_000))), format: 14 });
    expect(old.ok && old.value.format).toBe(PROJECT_FORMAT);
    expect(old.ok && old.value.chords).toBeUndefined();
    const broken = parseProject({ ...JSON.parse(JSON.stringify(p)), chords: [{ id: "x", start: 0, length: 10, symbol: "Q" }] });
    expect(broken.ok ? "" : broken.reason).toBe("The project file is damaged: The chord “Q” does not read. Nothing was opened.");
  });
});

/** A format-1 MIDI file at 480 ticks a beat: a tempo track and one track of chords. */
function smf(tempoUs: number, chords: readonly (readonly number[])[], beats = 4, drums = false): Uint8Array {
  const vlq = (n: number) => {
    const out = [n & 0x7f];
    while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
    return out;
  };
  const chunk = (tag: string, body: number[]) => [...tag].map((c) => c.charCodeAt(0)).concat([(body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255], body);
  const t0 = [0, 0xff, 0x51, 3, (tempoUs >> 16) & 255, (tempoUs >> 8) & 255, tempoUs & 255, 0, 0xff, 0x2f, 0];
  const t1: number[] = [];
  for (const c of chords) {
    c.forEach((k) => t1.push(0, 0x90, k, 90));
    c.forEach((k, i) => t1.push(...vlq(i === 0 ? 480 * beats : 0), 0x80, k, 0));
  }
  if (drums) t1.push(0, 0x99, 36, 100, 10, 0x89, 36, 0);
  t1.push(0, 0xff, 0x2f, 0);
  return new Uint8Array([...chunk("MThd", [0, 1, 0, 2, 0x01, 0xe0]), ...chunk("MTrk", t0), ...chunk("MTrk", t1)]);
}

describe("MIDI import", () => {
  it("names each stretch's chord and places it with the file's own tempo", () => {
    // 120 bpm: a bar of 4 beats is 2 s. C, Am7, F/A, G7.
    const r = readMidi(smf(500_000, [[48, 64, 67, 72], [57, 60, 64, 67], [57, 60, 65], [43, 59, 62, 65]], 4, true));
    expect(r.ok && r.drums).toBe(1);
    const blocks = chordsFromNotes(r.ok ? r.notes : [], 48_000);
    expect(blocks).toEqual([
      { start: 0, length: 96_000, symbol: "C" },
      { start: 96_000, length: 96_000, symbol: "Am7" },
      { start: 192_000, length: 96_000, symbol: "F/A" },
      { start: 288_000, length: 96_000, symbol: "G7" },
    ]);
    const p = ok(setChords(createProject(48_000), blocks));
    expect(chordsOf(p).map((b) => b.symbol)).toEqual(["C", "Am7", "F/A", "G7"]);
  });

  it("follows a tempo change and refuses what is not a MIDI file", () => {
    const r = readMidi(smf(1_000_000, [[60, 64, 67]], 2));
    // 60 bpm: 2 beats are 2 s.
    expect(chordsFromNotes(r.ok ? r.notes : [], 44_100)).toEqual([{ start: 0, length: 88_200, symbol: "C" }]);
    const bad = readMidi(new TextEncoder().encode("RIFF....WAVE"));
    expect(bad.ok ? "" : bad.reason).toBe("This is not a MIDI file this app reads: it has no MIDI header.");
    const cut = readMidi(smf(500_000, [[60, 64, 67]]).slice(0, 40));
    expect(cut.ok).toBe(false);
  });

  it("names the common chords from their notes", () => {
    const m = (...k: number[]) => k.reduce((a, x) => a | (1 << (x % 12)), 0);
    expect(nameChord(m(60, 64, 67), 0)).toBe("C");
    expect(nameChord(m(57, 60, 64), 9)).toBe("Am");
    expect(nameChord(m(62, 65, 69, 72), 2)).toBe("Dm7");
    expect(nameChord(m(67, 71, 74, 77), 7)).toBe("G7");
    expect(nameChord(m(65, 69, 72, 76), 5)).toBe("Fmaj7");
    expect(nameChord(m(60, 64), 0)).toBe("C");
    expect(nameChord(m(60), 0)).toBeNull();
  });
});

import { nameChord as nameInKey } from "./midi.ts";
describe("chord names read in the key (owner's list, 2026-12-19)", () => {
  const mask = (...pcs: number[]) => pcs.reduce((m, k) => m | (1 << k), 0);
  it("spells roots with flats in a flat key and sharps in a sharp key", () => {
    expect(nameInKey(mask(10, 2, 5), 10, "F major")).toBe("Bb");
    expect(nameInKey(mask(6, 10, 1), 6, "B major")).toBe("F#");
    expect(nameInKey(mask(6, 10, 1), 6, "E♭ minor")).toBe("Gb");
  });
  it("settles an ambiguous stack toward the key", () => {
    // A C E G with no clear bass: Am7 in A minor.
    expect(nameInKey(mask(9, 0, 4, 7), 4, "A minor")).toBe("Am7/E");
    expect(nameInKey(mask(9, 0, 4, 7), 9)).toBe("Am7");
  });
});

describe("MIDI as a melody (the owner's Pitch guide)", () => {
  // Two tracks at 120 bpm (480 ticks a beat): "Pads" with a chord, and "Lead vocal" with a
  // line whose second note is bent up a quarter tone and overlaps the third.
  const chunk2 = (id: string, body: number[]) => [...id].map((c) => c.charCodeAt(0)).concat([(body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255], body);
  const name = (s: string) => [0, 0xff, 0x03, s.length, ...[...s].map((c) => c.charCodeAt(0))];
  const file = () => {
    const tempo = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0xff, 0x2f, 0];
    const pads = [...name("Pads"), 0, 0x90, 48, 90, 0, 0x90, 52, 90, 0, 0x90, 55, 90, 0x83, 0x60, 0x80, 48, 0, 0, 0x80, 52, 0, 0, 0x80, 55, 0, 0, 0xff, 0x2f, 0];
    // Lead: C4 for a beat; then a bend of +1/4 semitone (value 8192 + 1024), D4 for a beat and a
    // half; E4 starts after one beat of D4 (overlap); a 10 ms note is too short to keep.
    const lead = [...name("Lead vocal"),
      0, 0x91, 60, 90, 0x83, 0x60, 0x81, 60, 0,
      0, 0xe1, 0, 72, 0, 0x91, 62, 90, 0x83, 0x60, 0x91, 64, 90, 0x81, 0x70, 0x81, 62, 0, 0x81, 0x70, 0x81, 64, 0,
      0, 0x91, 65, 90, 10, 0x81, 65, 0, 0, 0xff, 0x2f, 0];
    return new Uint8Array([...chunk2("MThd", [0, 1, 0, 3, 0x01, 0xe0]), ...chunk2("MTrk", tempo), ...chunk2("MTrk", pads), ...chunk2("MTrk", lead)]);
  };

  it("lists the tracks by name, picks the lead and makes one line with fine pitch from the bend", () => {
    const r = readMidi(file());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tracks.map((t) => t.name)).toEqual(["Pads", "Lead vocal"]);
    const pick = pickMelodyTrack(r.tracks);
    expect(r.tracks[pick]!.name).toBe("Lead vocal");
    const line = melodyLine(r.tracks[pick]!.notes, 48_000, 0);
    // C4 0–0.5 s; D4 +25 ¢ cut where E4 begins (0.5–1 s); E4 1–1.5 s; the 10 ms note dropped.
    expect(line.map((n) => [n.key, n.fine ?? 0, n.start, n.length])).toEqual([
      [60, 0, 0, 24_000],
      [62, 25, 24_000, 24_000],
      [64, 25, 48_000, 24_000],
    ]);
    // The pads' chord becomes its top note alone.
    expect(melodyLine(r.tracks[0]!.notes, 48_000, 0).map((n) => n.key)).toEqual([55]);
  });
});
