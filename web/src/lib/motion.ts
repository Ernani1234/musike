import type { Transition } from "motion/react";

/** Shared motion tokens: transform and opacity only, short and interruptible. */
export const spring: Transition = { type: "spring", stiffness: 500, damping: 42, mass: 0.9 };
export const springSoft: Transition = { type: "spring", stiffness: 360, damping: 36, mass: 0.9 };
export const fade: Transition = { duration: 0.16, ease: [0.16, 1, 0.3, 1] };

/** The same artwork on a tile and on its detail page, so one grows into the other. */
export const sharedArtwork = (kind: string, id: string) => `artwork-${kind}-${id}`;
