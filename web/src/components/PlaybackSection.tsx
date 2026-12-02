import { useT } from "../i18n";
import { desktop } from "../lib/desktop";
import { cn } from "../lib/format";
import { usePlayer } from "../player/player";

/** An on/off setting with a line saying what it does. Same look as "Autoplay radio" in the queue. */
export function SwitchRow({
  label,
  body,
  checked,
  onChange,
}: {
  label: string;
  body: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface-1 px-3 py-2.5 ring-1 ring-line">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-fg-2">{body}</span>
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className={cn(
          "relative h-6 w-10 shrink-0 rounded-full transition-colors duration-200 peer-focus-visible:outline-2 peer-focus-visible:outline-accent",
          checked ? "bg-accent" : "bg-surface-4",
        )}
      >
        <span
          className={cn(
            "absolute top-1 left-1 size-4 rounded-full transition-transform duration-200 ease-out-expo",
            checked ? "translate-x-4 bg-accent-ink" : "bg-fg-2",
          )}
        />
      </span>
    </label>
  );
}

/** Settings: how tracks play (per device, like the rest of the player's choices). */
export function PlaybackSection() {
  const t = useT();
  const normalize = usePlayer((s) => s.normalize);
  const setNormalize = usePlayer((s) => s.setNormalize);
  const skipNonMusic = usePlayer((s) => s.skipNonMusic);
  const setSkipNonMusic = usePlayer((s) => s.setSkipNonMusic);
  const discord = usePlayer((s) => s.discord);
  const setDiscord = usePlayer((s) => s.setDiscord);
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-fg-3">{t.settings.playback}</h3>
      <SwitchRow label={t.settings.normalize} body={t.settings.normalizeBody} checked={normalize} onChange={setNormalize} />
      <SwitchRow label={t.settings.skipNonMusic} body={t.settings.skipNonMusicBody} checked={skipNonMusic} onChange={setSkipNonMusic} />
      {desktop?.setPresence && <SwitchRow label={t.settings.discord} body={t.settings.discordBody} checked={discord} onChange={setDiscord} />}
    </section>
  );
}
