/** Worker-thread entry point: runs one build at a time for {@link BuildPool}. */
import { parentPort } from 'node:worker_threads';
import { buildBitstream, type BuildInput, type BuildResult } from './build.js';

export interface WorkerRequest {
  id: number;
  input: BuildInput;
}

export interface WorkerResponse {
  id: number;
  result: BuildResult;
}

if (!parentPort) throw new Error('worker.js must run in a worker thread');
const port = parentPort;

port.on('message', (message: WorkerRequest) => {
  void buildBitstream(message.input).then((result) => {
    const transfer = result.ok ? [result.bitstream.buffer as ArrayBuffer] : [];
    port.postMessage({ id: message.id, result } satisfies WorkerResponse, transfer);
  });
});
