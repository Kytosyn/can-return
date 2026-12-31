import { get, set } from "idb-keyval";

/**
 * Report upload opt-in.
 *
 * Sharing a report to the public reports API is OFF unless the user
 * explicitly turns it on in Settings → Share reports. The flag is stored
 * under the `bcrs:` IndexedDB prefix so "Delete Local Data" clears it and
 * resets the default (off).
 */
const OPT_IN_KEY = "bcrs:report-upload-opt-in";

export async function isReportUploadEnabled(): Promise<boolean> {
  try {
    return (await get<boolean>(OPT_IN_KEY)) === true;
  } catch {
    return false;
  }
}

export async function setReportUploadEnabled(enabled: boolean): Promise<void> {
  await set(OPT_IN_KEY, enabled === true);
}
