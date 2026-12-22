// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Receipt — a find as the instance recorded it: how it arrived and when, the packet or the log line, what the
 * instance checked, and the tier it earned. The same dark radio-log block on the landing page, in the cache
 * page and on the project's own sites, in every theme (styles/components/receipt.css).
 */
import type { ReactNode } from "react";
import { TIER_NAME } from "./Badge.js";
import { TierChip, type Tier } from "./operator.js";

export function Receipt(props: {
  /** How the find arrived ("RF · 144.800 MHz"). */
  heard: ReactNode;
  when: ReactNode;
  /** The lines of the record; wrap a sending station in <b> and the instance's own remarks in <i>. */
  children: ReactNode;
  tier: Tier;
  /** The figure's accessible name. */
  label: string;
}) {
  return (
    <figure className="receipt" aria-label={props.label}>
      <div className="receipt-bar">
        <span>{props.heard}</span>
        <span>{props.when}</span>
      </div>
      <div className="receipt-body">{props.children}</div>
      <div className="receipt-tier">
        <TierChip tier={props.tier} />
        {TIER_NAME[props.tier]}
      </div>
    </figure>
  );
}
