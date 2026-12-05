// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom
// A hinted badge is a native button in the tab order whose one action is its hint: keyboard focus opens it, and a
// click — what a tap, Enter and Space each deliver to a native button — opens it too. A badge without a hint is a
// plain chip that takes no focus.
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Badge, CallVerifiedBadge, TIER_DESC, TierBadge } from "../src/ui/Badge.js";
import { accessible, click, render, violations } from "./support/dom.js";

afterEach(() => {
  document.body.innerHTML = "";
});

const tip = () => document.querySelector("[role=tooltip]")!;
const isOpen = () => tip().hasAttribute("data-open");

/** Whether the element is in the tab order: a native control, enabled, with no negative tabindex. */
function tabbable(el: Element): boolean {
  const native = el instanceof HTMLButtonElement && !el.disabled;
  const t = el.getAttribute("tabindex");
  return (native || (t !== null && Number(t) >= 0)) && !(t !== null && Number(t) < 0);
}

describe("Badge with a hint", () => {
  it("is a native button in the tab order, described by its hint", async () => {
    const { host } = render(<Badge hint="Holds a short message until the station is heard">Mailbox</Badge>);
    const b = host.querySelector(".badge")!;
    expect(b.tagName).toBe("BUTTON");
    expect(b.getAttribute("type")).toBe("button");
    expect(tabbable(b)).toBe(true);
    tip().removeAttribute("popover"); // jsdom has no popover API; data-open shows the hint, as in such a browser
    expect(accessible(b)).toEqual({ name: "Mailbox", description: "Holds a short message until the station is heard" });
    expect(await violations(host, ["button-name", "nested-interactive", "aria-valid-attr-value"])).toEqual([]);
  });

  it("opens on keyboard focus and closes on Escape", () => {
    const { host } = render(<Badge hint="Last sync ok">ok</Badge>);
    const b = host.querySelector<HTMLButtonElement>(".badge")!;
    expect(isOpen()).toBe(false);
    act(() => b.focus());
    expect(isOpen()).toBe(true);
    act(() => {
      b.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(isOpen()).toBe(false);
  });

  it("opens on the click a tap, Enter or Space gives, and the next one closes it", () => {
    const { host } = render(<Badge hint="Last sync ok">ok</Badge>);
    const b = host.querySelector<HTMLButtonElement>(".badge")!;
    // a touch pointer resting on the chip opens nothing by itself: the tap's click does
    act(() => {
      b.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "touch" }));
    });
    expect(isOpen()).toBe(false);
    click(b);
    expect(isOpen()).toBe(true);
    click(b);
    expect(isOpen()).toBe(false);
  });

  it("gives TierBadge the tier's meaning and CallVerifiedBadge its proof, both reachable", () => {
    const { host } = render(
      <>
        <TierBadge tier="B" />
        <CallVerifiedBadge />
      </>,
    );
    const [tier, call] = [...host.querySelectorAll(".badge")];
    expect(tier!.tagName).toBe("BUTTON");
    expect(call!.tagName).toBe("BUTTON");
    document.querySelectorAll("[role=tooltip]").forEach((t) => t.removeAttribute("popover"));
    expect(accessible(tier!).description).toBe(TIER_DESC.B);
  });
});

describe("Badge without a hint", () => {
  it("stays a plain chip that takes no focus", () => {
    const { host } = render(
      <>
        <Badge kind="warn">suspended</Badge>
        <TierBadge tier="A" hint={null} />
      </>,
    );
    const chips = [...host.querySelectorAll(".badge")];
    expect(chips.map((c) => c.tagName)).toEqual(["SPAN", "SPAN"]);
    expect(chips.some(tabbable)).toBe(false);
    expect(host.querySelector("[role=tooltip]")).toBeNull();
  });
});
