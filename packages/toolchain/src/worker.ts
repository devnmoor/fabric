/** Worker-thread entry point: runs one build or analysis at a time for {@link BuildPool}. */
import { parentPort } from 'node:worker_threads';
import { analyzeHdl, type AnalyzeInput, type AnalyzeResult } from './analyze.js';
import { buildBitstream, type BuildInput, type BuildResult } from './build.js';

export type WorkerTask =
  { kind: 'build'; input: BuildInput } | { kind: 'analyze'; input: AnalyzeInput };

export interface WorkerRequest {
  id: number;
  task: WorkerTask;
}

export interface WorkerResponse {
  id: number;
  result: BuildResult | AnalyzeResult;
}

if (!parentPort) throw new Error('worker.js must run in a worker thread');
const port = parentPort;

port.on('message', (message: WorkerRequest) => {
  const { task } = message;
  if (task.kind === 'analyze') {
    void analyzeHdl(task.input).then((result) =>
      port.postMessage({ id: message.id, result } satisfies WorkerResponse),
    );
    return;
  }
  void buildBitstream(task.input).then((result) => {
    const transfer = result.ok ? [result.bitstream.buffer as ArrayBuffer] : [];
    port.postMessage({ id: message.id, result } satisfies WorkerResponse, transfer);
  });
});
