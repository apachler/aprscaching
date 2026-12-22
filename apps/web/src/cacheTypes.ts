// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CacheType } from "@aprscaching/shared";
import type { IconName } from "./ui/Icon.js";

/** `icon` = the type's line icon; `cog` = the CP437/ASCII glyph Phosphor draws in its place;
 *  `help` = the one line a hider reads when picking the type. */
interface TypeMeta {
  label: string;
  help: string;
  icon: IconName;
  cog: string;
}

/** Label, help and icon per cache type; the colours are the
 *  `--type-*` tokens, chosen in CSS by `data-ctype`. */
export const TYPE_META: Record<CacheType, TypeMeta> = {
  traditional: {
    label: "Traditional",
    help: "One container at the pinned spot.",
    icon: "box",
    cog: "●",
  },
  multi: {
    label: "Multi-stage",
    help: "Several stages; each one reveals where the next is.",
    icon: "stages",
    cog: "M",
  },
  aprs_living: {
    label: "Living (APRS)",
    help: "Moves with a beaconing APRS station — found by meeting it.",
    icon: "radio",
    cog: "*",
  },
  audio: { label: "Audio", help: "A stage unlocked by an audio clue.", icon: "wave", cog: "♪" },
  virtual: { label: "Virtual", help: "A place to visit, with no container.", icon: "target", cog: "○" },
  sota: { label: "SOTA summit", help: "A Summits on the Air summit.", icon: "summit", cog: "▲" },
  pota: { label: "POTA park", help: "A Parks on the Air park.", icon: "park", cog: "♣" },
  wwff: { label: "WWFF reserve", help: "A WWFF nature reserve.", icon: "reserve", cog: "♠" },
  bunker: { label: "Bunker", help: "A bunker landmark.", icon: "bunker", cog: "■" },
  castle: { label: "Castle", help: "A castle landmark.", icon: "castle", cog: "#" },
};

/** The types the hide form offers. Heritage places come from the sysop's import, never from the form. */
export const TYPE_ORDER: CacheType[] = ["traditional", "multi", "aprs_living", "audio", "virtual"];
/** Every type a cache on the map can have, for the type filter and offline packs: imported heritage places too. */
export const FILTER_TYPES: CacheType[] = [...TYPE_ORDER, "sota", "pota", "wwff", "bunker", "castle"];

export function typeMeta(t: string): TypeMeta {
  return TYPE_META[t as CacheType] ?? { label: t, help: "", icon: "box", cog: "●" };
}
