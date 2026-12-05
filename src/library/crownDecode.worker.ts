import { decodeCrown } from "./crownCodec";
import type { UserCrownOptions, UserCrownQuality } from "./types";

export type CrownDecodeRequest = { original: Blob; name: string; options: Omit<UserCrownOptions, "signal">; quality: UserCrownQuality; expectedHash?: string };
export type CrownDecodeReply =
  | { ok: true; value: Awaited<ReturnType<typeof decodeCrown>> }
  | { ok: false; message: string };

self.onmessage = async ({ data }: MessageEvent<CrownDecodeRequest>) => {
  try {
    const result = await decodeCrown(data.original, data.name, data.options, data.quality, data.expectedHash);
    self.postMessage({ ok: true, value: result } satisfies CrownDecodeReply);
  } catch (e) {
    self.postMessage({ ok: false, message: e instanceof Error ? e.message : "This crown cannot be opened." } satisfies CrownDecodeReply);
  }
};
