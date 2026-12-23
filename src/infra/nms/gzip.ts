import { pipeline, Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { createGunzip } from "node:zlib";

const GZIP_MAGIC = [0x1f, 0x8b];

/** Unpacks a gzipped body, and passes one the HTTP client has already unpacked as it is. */
export async function* unpacked(body: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const chunks: AsyncIterator<Uint8Array> = Readable.fromWeb(body)[Symbol.asyncIterator]();
  const first = await chunks.next();

  if (first.done) {
    return;
  }

  const whole = chain(first.value, chunks);
  const isPacked = GZIP_MAGIC.every((byte, index) => first.value[index] === byte);

  yield* isPacked ? pipeline(whole, createGunzip(), () => undefined) : whole;
}

async function* chain(first: Uint8Array, rest: AsyncIterator<Uint8Array>): AsyncGenerator<Uint8Array> {
  yield first;
  yield* { [Symbol.asyncIterator]: () => rest };
}
