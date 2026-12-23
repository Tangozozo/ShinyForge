// Minimal Node.js built-in ambient types for CLI scripts (keeps zero @types/node devDependency).

declare const process: {
  argv: string[];
  exit(code?: number): never;
};

declare module 'node:crypto' {
  export interface Hash {
    update(data: Uint8Array | string): this;
    digest(encoding: 'hex'): string;
    digest(): Uint8Array;
  }
  export function createHash(algorithm: string): Hash;
}

declare module 'node:fs' {
  export interface Stats {
    size: number;
    isDirectory(): boolean;
  }
  export interface ReadStream {
    on(event: 'data', listener: (chunk: Uint8Array) => void): this;
    on(event: 'end', listener: () => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
  }
  export function readFileSync(path: string): Uint8Array;
  export function readdirSync(path: string): string[];
  export function statSync(path: string): Stats;
  export function openSync(path: string, flags: string): number;
  export function closeSync(fd: number): void;
  export function readSync(
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number | null
  ): number;
  export function createReadStream(
    path: string,
    options?: { highWaterMark?: number }
  ): ReadStream;
}

declare module 'node:path' {
  export function basename(p: string): string;
  export function extname(p: string): string;
  export function join(...paths: string[]): string;
}
