import { ClockCounterClockwiseIcon, HeartIcon } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useMemo } from "react";
import { cn } from "../lib/format";
import { spring } from "../lib/motion";
import type { Track } from "../lib/types";
import { Artwork } from "./Artwork";

export type CoverKind = "playlist" | "favorites" | "history";

/** Playlist cover: a 2x2 mosaic from the first distinct covers, or a single cover / icon tile. */
export function Cover({
  kind,
  tracks,
  className,
  iconSize = 40,
  layoutId,
}: {
  kind: CoverKind;
  tracks: Track[];
  className?: string;
  iconSize?: number;
  /** Shared-element id: the cover grows from its tile into the collection header. */
  layoutId?: string;
}) {
  const arts = useMemo(() => [...new Map(tracks.map((t) => [t.thumb, t])).values()].slice(0, 4), [tracks]);
  const cls = cn("relative block shrink-0 overflow-hidden", className);
  const inner = (
    <>
      {kind === "favorites" ? (
        <span className="grid size-full place-items-center bg-accent text-accent-ink">
          <HeartIcon size={iconSize} weight="fill" />
        </span>
      ) : kind === "history" ? (
        <span className="grid size-full place-items-center bg-surface-4 text-fg">
          <ClockCounterClockwiseIcon size={iconSize} />
        </span>
      ) : arts.length < 4 ? (
        <Artwork src={arts[0]?.art} fallback={arts[0]?.thumb} className="size-full" iconSize={iconSize} />
      ) : (
        <span className="grid size-full grid-cols-2 grid-rows-2">
          {arts.map((t) => (
            <Artwork key={t.id} src={t.thumb} className="size-full" />
          ))}
        </span>
      )}
    </>
  );
  if (!layoutId) return <span className={cls}>{inner}</span>;
  return (
    <motion.span layoutId={layoutId} transition={spring} className={cls}>
      {inner}
    </motion.span>
  );
}
