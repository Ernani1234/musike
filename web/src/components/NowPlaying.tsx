import {
  CaretDownIcon,
  MagnifyingGlassIcon,
  QueueIcon,
  RadioIcon,
  VideoCameraSlashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { AnimatePresence, motion, useDragControls, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { sharedArtwork, spring, springSoft } from "../lib/motion";
import type { Track } from "../lib/types";
import { selectCurrent, usePlayer, useStatusText } from "../player/player";
import { useUi, type PanelTab } from "../stores/ui";
import { ArtistLink } from "./ArtistLink";
import { Artwork } from "./Artwork";
import { FavoriteButton, ModeSwitch, Scrubber, Transport } from "./Controls";
import { IconButton } from "./IconButton";
import { LyricsButton, LyricsView, useLyricsNavigation } from "./Lyrics";
import { SleepTimerButton } from "./SleepTimer";
import { QueueList } from "./Queue";
import { SLOT, VideoSlot } from "./Video";

/** Artwork or the live video, with a soft ambient glow from the cover behind it. */
function Stage({ track, slot, className, layoutId, onMorphDone }: { track: Track; slot: number; className?: string; layoutId?: string; onMorphDone?: () => void }) {
  const t = useT();
  const showsVideo = usePlayer((s) => s.mediaKind === "video");
  const aspect = usePlayer((s) => s.videoAspect);
  // In Video mode on a song: say we're looking for its clip, or that it has none.
  const note = usePlayer((s) =>
    s.preferVideo ? (s.videoNote ?? (s.statusText === "findingClip" ? s.statusText : null)) : null,
  );
  if (showsVideo) {
    const portrait = aspect < 1;
    return (
      <div className="flex justify-center">
        <VideoSlot
          priority={slot}
          expandable
          className={cn("rounded-[16px]", portrait ? "h-[min(52dvh,560px)]" : "w-full")}
          style={{ aspectRatio: Math.min(16 / 9, Math.max(9 / 16, aspect)) }}
        />
      </div>
    );
  }
  return (
    <div className={cn("relative mx-auto aspect-square w-full", className)}>
      <img
        src={track.thumb}
        alt=""
        aria-hidden="true"
        className="absolute inset-[8%] h-[84%] w-[84%] scale-105 transform-gpu rounded-full object-cover opacity-45 blur-xl"
      />
      <motion.div layoutId={layoutId} transition={springSoft} onLayoutAnimationComplete={onMorphDone} className="relative size-full">
        <Artwork
          src={track.art}
          fallback={track.thumb}
          alt={t.nowPlaying.coverOf(track.title)}
          iconSize={48}
          className="size-full rounded-[18px] shadow-[0_16px_40px_rgb(0_0_0/0.45)]"
        />
      </motion.div>
      {note && (
        <span className="absolute inset-x-3 bottom-3 flex items-center justify-center gap-2 rounded-full bg-black/65 px-3 py-2 text-center text-[13px] font-medium text-white backdrop-blur-md">
          {note === "findingClip" ? (
            <MagnifyingGlassIcon size={16} className="shrink-0" />
          ) : (
            <VideoCameraSlashIcon size={16} className="shrink-0" />
          )}{" "}
          {note === "findingClip" ? t.player.status.findingClip : t.player.noClip}
        </span>
      )}
    </div>
  );
}

function TrackHeading({ track, large = false }: { track: Track; large?: boolean }) {
  const statusText = useStatusText();
  const status = usePlayer((s) => s.status);
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <h2 className={cn("truncate font-semibold tracking-tight", large ? "text-[22px] leading-tight" : "text-lg")}>{track.title}</h2>
        <p className={cn("truncate", large ? "text-base" : "text-sm", status === "error" ? "text-danger" : "text-fg-2")}>
          {statusText ?? (
            <>
              {/* `large` is the phone sheet: the artist page replaces it in history, so Back doesn't reopen it. */}
              <ArtistLink track={track} replace={large} />
              {track.album && ` · ${track.album}`}
            </>
          )}
        </p>
      </div>
      <FavoriteButton track={track} size={large ? "lg" : "md"} />
    </div>
  );
}

function usePanelTab(): { tab: PanelTab; showLyrics: boolean } {
  const tab = useUi((s) => s.panelTab);
  const { atLyrics } = useLyricsNavigation();
  if (!atLyrics) return { tab, showLyrics: true };
  // The lyrics already fill the middle column: repeating them here would just be a smaller copy.
  return { tab: tab === "lyrics" ? "playing" : tab, showLyrics: false };
}

function PanelBody({ tab, slot }: { tab: PanelTab; slot: number }) {
  const track = usePlayer(selectCurrent);
  const startRadio = usePlayer((s) => s.startRadio);
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const t = useT();

  if (tab === "queue")
    return (
      <motion.div key="queue" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={spring}>
        <QueueList />
      </motion.div>
    );
  if (tab === "lyrics")
    return (
      <motion.div key="lyrics" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={spring} className="h-full">
        <LyricsView className="h-full" />
      </motion.div>
    );
  if (!track) {
    return <p className="px-2 py-16 text-center text-sm text-fg-2">{t.nowPlaying.playSomething}</p>;
  }
  const nextUp = queue[index + 1];
  return (
    <motion.div
      key="playing"
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -12 }}
      transition={spring}
      className="flex flex-col gap-5 px-1 pb-4"
    >
      <Stage track={track} slot={slot} />
      <TrackHeading track={track} />
      <ModeSwitch />
      <button
        type="button"
        onClick={() => void startRadio(track)}
        className="flex h-11 items-center justify-center gap-2 rounded-full bg-surface-1 text-sm font-medium ring-1 ring-line transition-colors hover:bg-surface-3 active:scale-[0.98]"
      >
        <RadioIcon size={18} /> {t.nowPlaying.startRadio}
      </button>
      {nextUp && (
        <div className="rounded-[14px] bg-surface-1 p-3 ring-1 ring-line">
          <p className="pb-2 text-xs font-medium text-fg-3">{t.nowPlaying.upNext}</p>
          <div className="flex items-center gap-3">
            <Artwork src={nextUp.thumb} className="size-10 rounded-[8px]" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{nextUp.title}</p>
              <p className="truncate text-xs text-fg-2">{nextUp.artist}</p>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}

function PanelTabs({ tab, showLyrics, onTab }: { tab: PanelTab; showLyrics: boolean; onTab: (t: PanelTab) => void }) {
  const t = useT();
  const tabs = [
    ["playing", t.nowPlaying.tabPlaying],
    ["lyrics", t.nowPlaying.tabLyrics],
    ["queue", t.nowPlaying.tabQueue],
  ] as const;
  return (
    <div role="tablist" className="flex gap-1">
      {tabs
        .filter(([id]) => showLyrics || id !== "lyrics")
        .map(([id, label]) => (
        <button
          key={id}
          role="tab"
          type="button"
          aria-selected={tab === id}
          onClick={() => onTab(id)}
          className={cn(
            "relative h-9 rounded-full px-4 text-sm font-medium transition-colors",
            tab === id ? "text-fg" : "text-fg-2 hover:text-fg",
          )}
        >
          {tab === id && <motion.span layoutId="panel-tab" transition={spring} className="absolute inset-0 rounded-full bg-surface-4" />}
          <span className="relative">{label}</span>
        </button>
      ))}
    </div>
  );
}

/** Docked right column (≥1280px). */
export function SidePanel() {
  const reducePanel = useReducedMotion();
  const { tab, showLyrics } = usePanelTab();
  const openPanel = useUi((s) => s.openPanel);
  const togglePanel = useUi((s) => s.togglePanel);
  const t = useT();
  return (
    <motion.aside
      initial={reducePanel ? { opacity: 0 } : { opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={reducePanel ? { opacity: 0 } : { opacity: 0, x: 24 }}
      transition={springSoft}
      className="island hidden w-[360px] shrink-0 xl:flex"
      aria-label={t.nowPlaying.panel}
    >
      <div className="island-core flex w-full flex-col overflow-hidden">
        <div className="flex h-16 items-center justify-between px-3">
          <PanelTabs tab={tab} showLyrics={showLyrics} onTab={openPanel} />
          <IconButton label={t.nowPlaying.closePanel} size="sm" onClick={() => togglePanel(tab)}>
            <XIcon size={18} />
          </IconButton>
        </div>
        <div className="scroll-area flex-1 overflow-y-auto px-2">
          <AnimatePresence initial={false} mode="wait">
            <PanelBody key={tab} tab={tab} slot={SLOT.panel} />
          </AnimatePresence>
        </div>
      </div>
    </motion.aside>
  );
}

/** Same content as an overlay drawer for tablets and small laptops (768-1279px). */
export function PanelDrawer() {
  const open = useUi((s) => s.drawerOpen);
  const { tab, showLyrics } = usePanelTab();
  const openPanel = useUi((s) => s.openPanel);
  const close = useUi((s) => s.closePanel);
  const reduce = useReducedMotion();
  const t = useT();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-40 hidden md:block xl:hidden">
          <motion.div className="absolute inset-0 bg-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
          <motion.aside
            aria-label={t.nowPlaying.panel}
            data-escape-closes
            initial={reduce ? { opacity: 0 } : { x: "105%" }}
            animate={{ x: 0, opacity: 1 }}
            exit={reduce ? { opacity: 0 } : { x: "105%" }}
            transition={springSoft}
            className="island drawer-top absolute right-2 bottom-2 flex w-[380px] max-w-[calc(100vw-16px)]"
          >
            <div className="island-core flex w-full flex-col overflow-hidden">
              <div className="flex h-16 items-center justify-between px-3">
                <PanelTabs tab={tab} showLyrics={showLyrics} onTab={openPanel} />
                <IconButton label={t.common.close} size="sm" onClick={close}>
                  <XIcon size={18} />
                </IconButton>
              </div>
              <div className="scroll-area flex-1 overflow-y-auto px-2">
                <AnimatePresence initial={false} mode="wait">
                  <PanelBody key={tab} tab={tab} slot={SLOT.panel} />
                </AnimatePresence>
              </div>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Full-screen Now Playing for phones. Drag down (or Back) to close. */
export function NowPlayingSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const track = usePlayer(selectCurrent);
  const reduce = useReducedMotion();
  const drag = useDragControls();
  const [view, setView] = useState<"player" | "queue">("player");
  const [entered, setEntered] = useState(false);
  const t = useT();

  return createPortal(
    <AnimatePresence
      onExitComplete={() => {
        setView("player");
        setEntered(false);
      }}
    >
      {open && track && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={t.nowPlaying.title}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: "6%" }}
          animate={{ y: 0, opacity: 1 }}
          exit={reduce ? { opacity: 0 } : { y: "100%" }}
          transition={springSoft}
          drag="y"
          dragListener={false}
          dragControls={drag}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.9 }}
          onDragEnd={(_, info) => {
            if (info.offset.y > 120 || info.velocity.y > 700) onClose();
          }}
          className="fixed inset-0 z-40 flex transform-gpu flex-col overflow-hidden bg-bg will-change-transform md:hidden"
        >
          <img
            src={track.thumb}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-1/3 w-full scale-110 transform-gpu object-cover opacity-20 blur-xl"
          />
          <div className="pointer-events-none absolute inset-0 bg-linear-to-b from-transparent via-bg/70 to-bg" />

          <div className="overlay-top relative flex flex-1 flex-col px-5">
            <div className="flex h-14 touch-none items-center justify-between" onPointerDown={(e) => drag.start(e)}>
              <IconButton label={t.common.close} onClick={onClose} className="-ml-2 text-fg">
                <CaretDownIcon size={24} />
              </IconButton>
              <div className="mx-auto mt-0 h-1 w-10 rounded-full bg-fg-3/50" />
              <div className="-mr-2 flex items-center" onPointerDown={(e) => e.stopPropagation()}>
                <SleepTimerButton size="md" />
                <LyricsButton size="md" />
                <IconButton
                  label={view === "queue" ? t.nowPlaying.backToPlayer : t.nowPlaying.showQueue}
                  active={view === "queue"}
                  onClick={() => setView(view === "queue" ? "player" : "queue")}
                >
                  <QueueIcon size={22} />
                </IconButton>
              </div>
            </div>

            <AnimatePresence initial={false} mode="wait">
            {view === "queue" ? (
              <motion.div
                key="queue"
                initial={{ opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -16 }}
                transition={spring}
                className="scroll-area -mx-3 flex-1 overflow-y-auto pb-6"
              >
                <QueueList />
              </motion.div>
            ) : (
              <motion.div
                key="player"
                initial={{ opacity: 0, x: -16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -16 }}
                transition={spring}
                className="flex flex-1 flex-col justify-evenly gap-4 pb-[calc(16px+env(safe-area-inset-bottom))]"
              >
                <div className="touch-none" onPointerDown={(e) => drag.start(e)}>
                  <Stage
                    track={track}
                    slot={SLOT.sheet}
                    className="max-w-[min(100%,46dvh)]"
                    layoutId={entered ? undefined : sharedArtwork("now-playing", track.id)}
                    onMorphDone={() => setEntered(true)}
                  />
                </div>
                <div className="flex flex-col gap-4">
                  <TrackHeading track={track} large />
                  <Scrubber touch />
                  <Transport big />
                  <ModeSwitch className="justify-center" />
                </div>
              </motion.div>
            )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
