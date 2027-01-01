import type { Locator, Page } from "@playwright/test";

/**
 * Click an element at the centre of its bounding box through the mouse API.
 *
 * Why not `locator.click()`: at the bottom of a long scrolled page in
 * Chromium's phone emulation (`isMobile: true`) the visual viewport is offset
 * by 20 px. Playwright's hit-test uses DOM coordinates while its input events
 * use the offset viewport coordinates, so the hit-test lands on the row above
 * the button and `locator.click()` retries until it times out with
 * "<div> intercepts pointer events" — even though the button is unobstructed
 * and a real tap on it works. `boundingBox()` and `page.mouse.click()` share
 * the input coordinate space, so this is the same pointer event a user's tap
 * produces.
 */
export async function clickAtCenter(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("clickAtCenter: element has no bounding box");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
