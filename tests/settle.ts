import type { Page } from "@playwright/test";

/** Waits out fades, which blend text with its background and spoil contrast checks. */
export const settle = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    for (;;) {
      const running = document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === "running" &&
            Number.isFinite(a.effect?.getComputedTiming().endTime),
        );
      if (!running.length) return;
      await Promise.allSettled(running.map((a) => a.finished));
    }
  });
