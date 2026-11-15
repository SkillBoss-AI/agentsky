import { useLayoutEffect } from "htm/preact/standalone";
import { coveredAt } from "./native-cover.mjs";

/**
 * Keeps a native page over the element in `stage` while `shown` holds.
 * `place(bounds)` shows the page over `bounds` or hides it for null;
 * `snapshot()` resolves with a picture of the page as shown now. While a
 * sheet or a menu covers the stage the page steps aside and the stage shows
 * that picture, so the page stays in view beneath it.
 */
export function useNativeStage(stage, { shown, place, snapshot }, keys) {
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element || !shown) return undefined;
    let frame = 0;
    let last = "";
    let frozen = false;
    let round = 0;
    const still = (picture) => {
      element.style.backgroundImage = picture ? `url("${picture}")` : "";
      element.toggleAttribute("data-still", Boolean(picture));
    };
    const report = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = element.getBoundingClientRect();
        const visible = box.width > 0 && box.height > 0;
        const covered = visible && coveredAt(box);
        const bounds = visible && !covered ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
        const next = JSON.stringify([bounds, covered]);
        if (next === last) return;
        last = next;
        const turn = ++round;
        if (covered && !frozen) {
          frozen = true;
          void Promise.resolve(snapshot()).catch(() => null).then((picture) => {
            if (turn !== round) return null;
            still(picture);
            return place(null);
          }).catch(() => {});
          return;
        }
        if (covered) return;
        frozen = false;
        void Promise.resolve(place(bounds)).catch(() => {}).then(() => {
          if (turn === round) requestAnimationFrame(() => still(null));
        });
      });
    };
    const sizes = new ResizeObserver(report);
    sizes.observe(element);
    const layers = new MutationObserver(report);
    layers.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", report);
    report();
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      layers.disconnect();
      window.removeEventListener("resize", report);
      still(null);
      void Promise.resolve(place(null)).catch(() => {});
    };
  }, [shown, ...keys]);
}
