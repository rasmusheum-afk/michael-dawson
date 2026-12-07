export declare class Ring {
  constructor(buffer: ArrayBuffer | SharedArrayBuffer, capacity: number);
  static bytes(capacity: number): number;
  readonly capacity: number;
  available(): number;
  free(): number;
  write(src: Float32Array, from?: number): number;
  end(): void;
  readonly ended: boolean;
  readonly underruns: number;
  readonly dropped: number;
  addDropped(n: number): void;
  reset(): void;
  writeFrames(channels: Float32Array[], frames: number): number;
  readUpTo(out: Float32Array): number;
  readInto(out: Float32Array): number;
}
