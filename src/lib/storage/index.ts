import type { RuntimeConfig } from "@/config/runtime";
import { LocalFsStorageProvider } from "./local";
import type { StorageProvider } from "./types";
import { VercelBlobStorageProvider } from "./vercel-blob";

export function createStorageProvider(config: RuntimeConfig): StorageProvider {
  if (config.storageProvider === "vercel_blob") {
    return new VercelBlobStorageProvider({ token: config.blobReadWriteToken });
  }
  return new LocalFsStorageProvider(config.photoStorageDir);
}

export * from "./types";
export * from "./validation";
export { LocalFsStorageProvider } from "./local";
export { VercelBlobStorageProvider } from "./vercel-blob";
