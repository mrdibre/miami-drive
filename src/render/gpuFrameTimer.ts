declare const GPUBufferUsage: { QUERY_RESOLVE: number; COPY_SRC: number; COPY_DST: number; MAP_READ: number };
declare const GPUMapMode: { READ: number };

export interface GpuFrameTimer {
  begin(): void;
  end(): void;
  frameMs(): number | null;
  freshMs(): number | null;
}

export const unsupportedGpuTimer: GpuFrameTimer = { begin() {}, end() {}, frameMs: () => null, freshMs: () => null };

const TIMESTAMP_BYTES = 16;
const READBACK_BUFFERS = 3;
const MARKER_SHADER = '@compute @workgroup_size(1) fn main() {}';

// Timestamps around each of three's passes overlap on tile-based GPUs, so summing them overstates the frame; bracketing the whole frame with two no-op passes (empty ones write no timestamps) measures its span instead.
export function createGpuFrameTimer(device: GPUDevice): GpuFrameTimer {
  const querySet = device.createQuerySet({ type: 'timestamp', count: 2 });
  const resolveBuffer = device.createBuffer({ size: TIMESTAMP_BYTES, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const idle = Array.from({ length: READBACK_BUFFERS }, () =>
    device.createBuffer({ size: TIMESTAMP_BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
  );
  const marker = device.createComputePipeline({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: MARKER_SHADER }), entryPoint: 'main' },
  });
  let latest: number | null = null;
  let fresh = false;

  const submitMarker = (timestampWrites: GPUComputePassTimestampWrites, readback?: GPUBuffer) => {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass({ timestampWrites });
    pass.setPipeline(marker);
    pass.dispatchWorkgroups(1);
    pass.end();
    if (readback) {
      encoder.resolveQuerySet(querySet, 0, 2, resolveBuffer, 0);
      encoder.copyBufferToBuffer(resolveBuffer, 0, readback, 0, TIMESTAMP_BYTES);
    }
    device.queue.submit([encoder.finish()]);
  };

  return {
    begin() {
      submitMarker({ querySet, beginningOfPassWriteIndex: 0 });
    },
    end() {
      const readback = idle.pop();
      submitMarker({ querySet, endOfPassWriteIndex: 1 }, readback);
      if (!readback) return;
      readback.mapAsync(GPUMapMode.READ).then(
        () => {
          const [start, finish] = new BigUint64Array(readback.getMappedRange());
          if (finish > start) {
            latest = Number(finish - start) / 1e6;
            fresh = true;
          }
          readback.unmap();
          idle.push(readback);
        },
        () => idle.push(readback),
      );
    },
    frameMs: () => latest,
    freshMs() {
      if (!fresh) return null;
      fresh = false;
      return latest;
    },
  };
}
