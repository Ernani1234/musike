import { CheckIcon, MoonStarsIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { cn, formatTime } from "../lib/format";
import { usePlayer, type SleepTimer } from "../player/player";
import { useUi } from "../stores/ui";
import { IconButton } from "./IconButton";
import { Modal } from "./Modal";

const MINUTES = [15, 30, 45, 60];

/** Seconds left on a timed timer, ticking only while one is set. */
function useRemaining(timer: SleepTimer | null): number {
  const [now, setNow] = useState(Date.now());
  const timed = timer?.kind === "minutes" ? timer.endsAt : null;
  useEffect(() => {
    if (timed === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [timed]);
  if (timed === null) return 0;
  return Math.max(0, Math.ceil((timed - now) / 1000));
}

/** The label for a timer: the countdown on a timed one, "end of track" on the other. */
function useTimerLabel(): string {
  const t = useT();
  const timer = usePlayer((s) => s.sleepTimer);
  const remaining = useRemaining(timer);
  if (timer?.kind === "track") return t.sleep.atEnd;
  if (timer?.kind === "minutes") return t.sleep.active(formatTime(remaining));
  return t.sleep.show;
}

/** The moon: opens the sleep timer, and counts down in its tooltip once one is set. */
export function SleepTimerButton({ size = "sm", className }: { size?: "sm" | "md"; className?: string }) {
  const open = useUi((s) => s.sleepOpen);
  const setOpen = useUi((s) => s.setSleepOpen);
  const active = usePlayer((s) => !!s.sleepTimer);
  const label = useTimerLabel();
  return (
    <IconButton label={label} size={size} active={active || open} onClick={() => setOpen(true)} className={className}>
      <MoonStarsIcon size={18} />
    </IconButton>
  );
}

function Choice({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        "flex h-11 items-center justify-between rounded-[12px] px-3 text-sm transition-colors",
        active ? "bg-surface-3 text-fg" : "text-fg-2 hover:bg-surface-3 hover:text-fg",
      )}
    >
      <span className={active ? "font-medium" : undefined}>{label}</span>
      {active && <CheckIcon size={16} className="text-accent-text" />}
    </button>
  );
}

/** Where the timer is set: a number of minutes, or "end of track". */
export function SleepTimerDialog() {
  const open = useUi((s) => s.sleepOpen);
  const setOpen = useUi((s) => s.setSleepOpen);
  const timer = usePlayer((s) => s.sleepTimer);
  const setSleepTimer = usePlayer((s) => s.setSleepTimer);
  const t = useT();
  const remaining = useRemaining(timer);

  const choose = (choice: number | "track" | null) => {
    setSleepTimer(choice);
    setOpen(false);
  };

  const status =
    timer?.kind === "track"
      ? t.sleep.atEnd
      : timer?.kind === "minutes"
        ? t.sleep.remaining(formatTime(remaining))
        : t.sleep.hint;

  return (
    <Modal open={open} onClose={() => setOpen(false)} title={t.sleep.title}>
      <p className="pb-3 text-sm text-fg-2">{status}</p>
      <div role="menu" className="flex flex-col gap-1">
        {MINUTES.map((minutes) => (
          <Choice
            key={minutes}
            label={t.sleep.minutes(minutes)}
            active={timer?.kind === "minutes" && timer.minutes === minutes}
            onClick={() => choose(minutes)}
          />
        ))}
        <Choice label={t.sleep.endOfTrack} active={timer?.kind === "track"} onClick={() => choose("track")} />
        <Choice label={t.sleep.off} active={!timer} onClick={() => choose(null)} />
      </div>
    </Modal>
  );
}
