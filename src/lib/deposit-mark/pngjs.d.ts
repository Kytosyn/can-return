// Minimal type declaration for pngjs (used only by the deposit-mark fixture
// measurement scripts/tests; pngjs ships no TypeScript types of its own).
declare module "pngjs" {
  export class PNG {
    width: number;
    height: number;
    data: Uint8Array;
    static sync: {
      read(buffer: Uint8Array): PNG;
    };
  }
}
