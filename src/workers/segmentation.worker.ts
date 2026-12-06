import {
  env,
  pipeline,
  RawImage,
  type BackgroundRemovalPipeline,
} from "@huggingface/transformers";

type WorkerRequest =
  | { type: "init" }
  | {
      type: "segment";
      id: number;
      width: number;
      height: number;
      data: ArrayBuffer;
    };

type WorkerScope = {
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
};

const ctx = self as unknown as WorkerScope;

env.allowLocalModels = false;

let segmenterPromise: Promise<BackgroundRemovalPipeline> | null = null;

async function createSegmenter(): Promise<BackgroundRemovalPipeline> {
  const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;
  if (hasWebGpu) {
    try {
      const adapter = await (
        navigator as Navigator & { gpu: { requestAdapter: () => Promise<unknown> } }
      ).gpu.requestAdapter();
      if (adapter) {
        return await pipeline("background-removal", "Xenova/modnet", {
          device: "webgpu",
          dtype: "fp16",
        });
      }
    } catch {
      // Fall through to quantized WASM execution.
    }
  }

  try {
    return await pipeline("background-removal", "Xenova/modnet", {
      device: "wasm",
      dtype: "q8",
    });
  } catch {
    return await pipeline("background-removal", "Xenova/modnet", {
      dtype: "q8",
    });
  }
}

function ensureSegmenter(): Promise<BackgroundRemovalPipeline> {
  if (!segmenterPromise) {
    segmenterPromise = createSegmenter()
      .then((instance) => {
        ctx.postMessage({ type: "ready" });
        return instance;
      })
      .catch((error: unknown) => {
        segmenterPromise = null;
        const message = error instanceof Error ? error.message : String(error);
        ctx.postMessage({ type: "init-error", error: message });
        throw error;
      });
  }
  return segmenterPromise;
}

ctx.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const payload = event.data;
  if (payload.type === "init") {
    try {
      await ensureSegmenter();
    } catch {
      // Error already posted by ensureSegmenter.
    }
    return;
  }

  if (payload.type === "segment") {
    try {
      const segmenter = await ensureSegmenter();
      const input = new RawImage(
        new Uint8ClampedArray(payload.data),
        payload.width,
        payload.height,
        4,
      );
      let output = await segmenter(input);
      if (output.width !== payload.width || output.height !== payload.height) {
        output = await output.resize(payload.width, payload.height);
      }

      const pixelCount = payload.width * payload.height;
      const alphaMask = new Uint8ClampedArray(pixelCount);
      const outData = output.data;
      const channels = output.channels;
      if (channels === 4) {
        for (let i = 0; i < pixelCount; i++) {
          alphaMask[i] = outData[i * 4 + 3];
        }
      } else if (channels === 1) {
        alphaMask.set(outData.subarray(0, pixelCount));
      } else {
        for (let i = 0; i < pixelCount; i++) {
          alphaMask[i] = outData[i * channels];
        }
      }

      ctx.postMessage(
        {
          type: "result",
          id: payload.id,
          width: payload.width,
          height: payload.height,
          mask: alphaMask.buffer,
        },
        [alphaMask.buffer],
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.postMessage({ type: "error", id: payload.id, error: message });
    }
  }
};
