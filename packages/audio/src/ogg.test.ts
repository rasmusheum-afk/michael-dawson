import { describe, expect, it } from "vitest";
import { oggCrc, oggOpusFile, opusHead } from "./ogg.ts";

describe("Ogg Opus files", () => {
  it("computes Ogg's CRC and writes pages a reader can walk, ending on the kept length", () => {
    // The CRC of "OggS" plus zeros is fixed by the polynomial; check a known value.
    expect(oggCrc(new TextEncoder().encode("123456789"))).toBe(0x89a1897f);
    const head = opusHead(2, 312, 44_100);
    const pk = Array.from({ length: 5 }, (_, i) => ({ data: new Uint8Array(300 + i).fill(i), samples48: 960 }));
    const f = oggOpusFile(head, pk, 4_000);
    const v = new DataView(f.buffer);
    let at = 0;
    const pages: { flags: number; granule: bigint; size: number }[] = [];
    while (at < f.length) {
      expect(String.fromCharCode(...f.subarray(at, at + 4))).toBe("OggS");
      const n = f[at + 26]!;
      let size = 0;
      for (let k = 0; k < n; k++) size += f[at + 27 + k]!;
      const len = 27 + n + size;
      // The stored CRC is the CRC of the page with its CRC field zeroed.
      const copy = f.slice(at, at + len);
      new DataView(copy.buffer).setUint32(22, 0, true);
      expect(v.getUint32(at + 22, true)).toBe(oggCrc(copy));
      pages.push({ flags: f[at + 5]!, granule: v.getBigUint64(at + 6, true), size });
      at += len;
    }
    expect(pages.length).toBe(7);
    expect(pages[0]).toMatchObject({ flags: 2, size: 19 });
    expect(pages[6]!.flags).toBe(4);
    expect(pages[6]!.granule).toBe(312n + 4_000n);
    expect(pages[2]!.granule).toBe(312n + 960n);
  });
});
