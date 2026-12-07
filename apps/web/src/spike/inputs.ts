// The inputs a take can record from, for any interface (owner's request, 2026-12-07).
/** Which inputs a take records: one input ("3") as a mono take, or a neighbouring pair
 *  ("3+4") as a stereo take. Numbered from 1, as on the interface. */
export type InputChoice = string;
/** Most inputs a browser opens from one interface. */
export const MAX_INPUTS = 32;

/** The zero-based inputs a choice records, or null when it is not a choice. */
export function sourcesOf(choice: InputChoice): readonly number[] | null {
  const parts = choice.split("+").map((x) => Number(x) - 1);
  if (parts.length > 2 || parts.some((n) => !Number.isInteger(n) || n < 0 || n >= MAX_INPUTS)) return null;
  if (parts.length === 2 && parts[1] !== parts[0]! + 1) return null;
  return parts;
}

/** Every choice for an interface that opened `count` inputs: each input alone, then each pair 1+2, 3+4… */
export function inputChoices(count: number): { readonly value: InputChoice; readonly label: string }[] {
  const out: { value: InputChoice; label: string }[] = [];
  for (let i = 1; i <= count; i++) out.push({ value: String(i), label: `Input ${i} (mono)` });
  for (let i = 1; i + 1 <= count; i += 2) out.push({ value: `${i}+${i + 1}`, label: `Inputs ${i} + ${i + 1} (stereo)` });
  return out;
}
