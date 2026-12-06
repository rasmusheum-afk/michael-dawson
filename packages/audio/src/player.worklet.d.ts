export declare class Ring {
  constructor(buffer: ArrayBuffer | SharedArrayBuffer, capacity: number);
  static bytes(capacity: number): number;
  readonly capacity: number;
  available(): number;
  free(): number;
  write(src: Float32Array): number;
  end(): void;
  readonly ended: boolean;
  readonly underruns: number;
  readInto(out: Float32Array): number;
}
