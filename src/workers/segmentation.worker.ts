import {
  AutoModel,
  AutoProcessor,
  env,
  pipeline,
  RawImage,
  type PreTrainedModel,
  type Processor,
} from "@huggingface/transformers";

type WorkerRequest =
  | { type: "init" }
  | {
      type: "prewarm";
      width: number;
      height: number;
      data: ArrayBuffer;
    }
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

type SegmentationRunner = (input: RawImage) => Promise<Uint8ClampedArray>;

const ctx = self as unknown as WorkerScope;

env.allowLocalModels = false;

let runnerPromise: Promise<SegmentationRunner> | null = null;

function extractAlphaMask(output: RawImage): Uint8ClampedArray {
  const pixelCount = output.width * output.height;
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
  return alphaMask;
}

async function detectDevice(): Promise<"webgpu" | "wasm"> {
  if (typeof navigator !== "undefined" && "gpu" in navigator) {
    try {
      const adapter = await (
        navigator as Navigator & { gpu: { requestAdapter: () => Promise<unknown> } }
      ).gpu.requestAdapter();
      if (adapter) return "webgpu";
    } catch {
      // Fall back to WASM when WebGPU adapter acquisition fails.
    }
  }
  return "wasm";
}

async function createRunner(): Promise<SegmentationRunner> {
  const preferredDevice = await detectDevice();
  const attempts: Array<{ device: "webgpu" | "wasm"; dtype: "fp16" | "q8" | "fp32" }> =
    preferredDevice === "webgpu"
      ? [
          { device: "webgpu", dtype: "fp16" },
          { device: "webgpu", dtype: "q8" },
          { device: "wasm", dtype: "q8" },
        ]
      : [
          { device: "wasm", dtype: "q8" },
          { device: "wasm", dtype: "fp32" },
        ];

  let lastError: unknown = null;

  // Primary: briaai/RMBG-1.4 works directly with pipeline("background-removal").
  for (const { device, dtype } of attempts) {
    try {
      const segmenter = await pipeline("background-removal", "briaai/RMBG-1.4", {
        device,
        dtype,
      });
      console.info(`[SegmentationWorker] Model loaded (${device}, briaai/RMBG-1.4, ${dtype})`);
      return async (input: RawImage) => {
        let output = await segmenter(input);
        if (output.width !== input.width || output.height !== input.height) {
          output = await output.resize(input.width, input.height);
        }
        return extractAlphaMask(output);
      };
    } catch (error: unknown) {
      lastError = error;
      console.warn(
        `[SegmentationWorker] briaai/RMBG-1.4 (${device}/${dtype}) failed:`,
        error,
      );
    }
  }

  // Secondary fallback: Xenova/modnet via AutoModel + AutoProcessor.
  for (const { device, dtype } of attempts) {
    try {
      const [model, processor]: [PreTrainedModel, Processor] = await Promise.all([
        AutoModel.from_pretrained("Xenova/modnet", { device, dtype }),
        AutoProcessor.from_pretrained("Xenova/modnet"),
      ]);
      console.info(`[SegmentationWorker] Model loaded (${device}, Xenova/modnet, ${dtype})`);
      return async (input: RawImage) => {
        const inputs = await processor(input);
        const outputs = (await model(inputs)) as Record<
          string,
          { [index: number]: import("@huggingface/transformers").Tensor }
        >;
        const firstKey = Object.keys(outputs)[0];
        const tensor = outputs[firstKey][0];
        const maskTensor = tensor.mul(255).to("uint8");
        const maskImg = await RawImage.fromTensor(maskTensor).resize(input.width, input.height);
        return extractAlphaMask(maskImg);
      };
    } catch (error: unknown) {
      lastError = error;
      console.warn(
        `[SegmentationWorker] Xenova/modnet (${device}/${dtype}) failed:`,
        error,
      );
    }
  }

  throw lastError ?? new Error("All segmentation model attempts failed.");
}

function ensureRunner(): Promise<SegmentationRunner> {
  if (!runnerPromise) {
    runnerPromise = createRunner().catch((error: unknown) => {
      runnerPromise = null;
      const message = error instanceof Error ? error.message : String(error);
      console.warn("[SegmentationWorker] Initialization failed:", message);
      ctx.postMessage({ type: "init-error", error: message });
      throw error;
    });
  }
  return runnerPromise;
}

ctx.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const payload = event.data;

  if (payload.type === "init") {
    try {
      await ensureRunner();
      ctx.postMessage({ type: "ready" });
    } catch {
      // Error already logged & posted by ensureRunner.
    }
    return;
  }

  if (payload.type === "prewarm") {
    try {
      const run = await ensureRunner();
      const dummy = new RawImage(
        new Uint8ClampedArray(payload.data),
        payload.width,
        payload.height,
        4,
      );
      await run(dummy);
      ctx.postMessage({ type: "ready" });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn("[SegmentationWorker] Pre-warm failed:", message);
      ctx.postMessage({ type: "init-error", error: message });
    }
    return;
  }

  if (payload.type === "segment") {
    try {
      const run = await ensureRunner();
      const input = new RawImage(
        new Uint8ClampedArray(payload.data),
        payload.width,
        payload.height,
        4,
      );
      const alphaMask = await run(input);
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
      console.warn("[SegmentationWorker] Inference failed:", message);
      ctx.postMessage({ type: "error", id: payload.id, error: message });
    }
  }
};
