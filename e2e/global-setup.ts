import { ensureMedia } from "./helpers/media";

/** Build the camera fixtures (Y4M frames) before any spec runs. */
export default async function globalSetup(): Promise<void> {
  ensureMedia();
}
