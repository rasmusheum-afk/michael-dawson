// A strip's module chain scrolls inside the strip (docs/spec/rooms/desk.md), so the fader stays in
// view. Which edges hide more tiles is written on the element as `data-more` ("up", "down"), and
// the style sheet fades those edges.
import { useEffect, type RefObject } from "react";

export function useChainMore(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => {
      const up = el.scrollTop > 1;
      const down = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      const more = [up ? "up" : "", down ? "down" : ""].filter(Boolean).join(" ");
      if (more !== (el.dataset.more ?? "")) {
        if (more) el.dataset.more = more;
        else delete el.dataset.more;
      }
    };
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const size = new ResizeObserver(mark);
    size.observe(el);
    const tiles = new MutationObserver(mark);
    tiles.observe(el, { childList: true });
    return () => {
      el.removeEventListener("scroll", mark);
      size.disconnect();
      tiles.disconnect();
    };
  }, [ref]);
}
