import { ArrowRightIcon, CalendarStarIcon, MusicNotesIcon, PlayIcon, PlaylistIcon, SparkleIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Artwork } from "../components/Artwork";
import { PlayDisc } from "../components/IconButton";
import { BackButton, EmptyState, PageHeader } from "../components/Page";
import { TrackListSkeleton } from "../components/TrackList";
import { useRemote } from "../hooks/useRemote";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { cn } from "../lib/format";
import { paths } from "../lib/routes";
import type { Recap as RecapData } from "../lib/types";
import { usePlayer } from "../player/player";
import { useLibrary } from "../stores/library";

/** Parts of the day, for "you're a night listener": [first hour, last hour]. */
const DAY_PARTS = [
  ["night", 0, 5],
  ["morning", 6, 11],
  ["afternoon", 12, 17],
  ["evening", 18, 23],
] as const;

function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <section className={cn("rounded-[20px] bg-surface-2 p-5 ring-1 ring-line md:p-6", className)}>{children}</section>;
}

function CardTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-4 text-xs font-medium tracking-wide text-fg-3 uppercase">{children}</h2>;
}

/**
 * Minutes per month: one series, so no legend (the card's title names it). The best month wears the accent, the
 * rest stay neutral; every bar has its value on hover and focus, and a table carries the same for screen readers.
 */
function MonthBars({ minutes, locale, label }: { minutes: number[]; locale: string; label: (m: number) => string }) {
  const max = Math.max(1, ...minutes);
  const best = minutes.indexOf(Math.max(...minutes));
  const month = (i: number, style: "short" | "long") => new Date(2000, i, 1).toLocaleDateString(locale, { month: style });
  return (
    <>
      <div aria-hidden="true" className="flex h-36 items-end gap-[2px]">
        {minutes.map((m, i) => (
          <div key={i} className="group relative flex h-full flex-1 flex-col items-center justify-end">
            <span className="pointer-events-none absolute -top-1 z-10 -translate-y-full rounded-md bg-surface-4 px-2 py-1 text-xs whitespace-nowrap text-fg opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
              {month(i, "long")}: {label(m)}
            </span>
            <span
              className={cn("w-full max-w-7 rounded-t-[4px]", i === best && m > 0 ? "bg-accent" : "bg-surface-4 group-hover:bg-fg-3")}
              style={{ height: m > 0 ? `${Math.max(3, (m / max) * 100)}%` : "0" }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="mt-2 flex gap-[2px] border-t border-line pt-1.5">
        {minutes.map((_, i) => (
          <span key={i} className={cn("flex-1 text-center text-[10px] text-fg-3 capitalize", i === best && "font-semibold text-fg")}>
            {month(i, "short").slice(0, 3)}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <tbody>
          {minutes.map((m, i) => (
            <tr key={i}>
              <th scope="row">{month(i, "long")}</th>
              <td>{label(m)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function RecapBody({ recap }: { recap: RecapData }) {
  const t = useT();
  const r = t.recap;
  const locale = t.locale;
  const playList = usePlayer((s) => s.playList);
  const createPlaylist = useLibrary((s) => s.createPlaylist);
  const [saved, setSaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const number = (n: number) => n.toLocaleString(locale);
  const top = recap.topTracks[0];
  const tracks = recap.topTracks.map((x) => x.track);
  const bestMonth = recap.months.indexOf(Math.max(...recap.months));
  const part = DAY_PARTS.map(([key, from, to]) => ({ key, minutes: recap.hours.slice(from, to + 1).reduce((a, b) => a + b, 0) })).sort(
    (a, b) => b.minutes - a.minutes,
  )[0]!;
  // Counting started this year after its first week: say so, so a short recap isn't mistaken for a whole year.
  const since = new Date(recap.since);
  const partial = since.getFullYear() === recap.year && since > new Date(recap.year, 0, 8);

  const save = async () => {
    setSaving(true);
    const p = await createPlaylist(r.playlistName(recap.year), tracks);
    setSaving(false);
    if (p) setSaved(p.id);
  };

  return (
    <div className="flex flex-col gap-4 px-4 md:px-6">
      <section className="relative overflow-hidden rounded-[24px] bg-accent p-6 text-accent-ink md:p-10">
        <SparkleIcon aria-hidden="true" size={160} weight="fill" className="absolute -top-6 -right-6 opacity-15" />
        <p className="text-sm font-semibold">{r.title(recap.year)}</p>
        <p className="mt-6 text-6xl leading-none font-bold tracking-tight tabular-nums md:text-8xl">{number(recap.minutes)}</p>
        <p className="mt-2 text-lg font-semibold">{r.minutesListened}</p>
        <p className="mt-4 max-w-[48ch] text-sm opacity-80">
          {r.summary(number(recap.trackCount), number(recap.artistCount), number(recap.plays))}
          {partial && ` ${r.since(since.toLocaleDateString(locale, { day: "numeric", month: "long" }))}`}
        </p>
      </section>

      {top && (
        <Card className="flex flex-col items-center gap-5 text-center md:flex-row md:text-left">
          <Artwork src={top.track.art} fallback={top.track.thumb} iconSize={48} className="size-40 shrink-0 rounded-[16px] shadow-[0_16px_40px_rgb(0_0_0/0.35)]" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium tracking-wide text-fg-3 uppercase">{r.topSong}</p>
            <p className="mt-1 text-2xl font-bold tracking-tight break-words">{top.track.title}</p>
            <p className="text-fg-2">{top.track.artist}</p>
            <p className="mt-2 font-mono text-[13px] text-fg-2">{r.playsAndMinutes(number(top.plays), number(top.minutes))}</p>
          </div>
          <PlayDisc label={t.common.playX(top.track.title)} px={56} onClick={() => playList(tracks, 0)}>
            <PlayIcon size={24} weight="fill" />
          </PlayDisc>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>{r.topSongs}</CardTitle>
          <ol className="flex flex-col gap-1">
            {recap.topTracks.slice(0, 5).map((x, i) => (
              <li key={x.track.id}>
                <button
                  type="button"
                  onClick={() => playList(tracks, i)}
                  aria-label={t.common.playX(x.track.title)}
                  className="flex w-full items-center gap-3 rounded-xl p-1.5 text-left transition-colors hover:bg-surface-3"
                >
                  <span className="w-5 shrink-0 text-center font-mono text-sm font-semibold text-fg-2">{i + 1}</span>
                  <Artwork src={x.track.thumb} className="size-11 shrink-0 rounded-[10px]" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{x.track.title}</span>
                    <span className="block truncate text-[13px] text-fg-2">{x.track.artist}</span>
                  </span>
                  <span className="shrink-0 font-mono text-xs text-fg-3 tabular-nums">{r.minutesShort(number(x.minutes))}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="mt-4 flex flex-wrap gap-2">
            {saved ? (
              <Link
                to={paths.playlist(saved)}
                className="flex h-10 items-center gap-2 rounded-full bg-accent-soft px-4 text-sm font-medium text-accent-text"
              >
                {t.album.openPlaylist} <ArrowRightIcon size={16} />
              </Link>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="flex h-10 items-center gap-2 rounded-full bg-surface-3 px-4 text-sm font-medium transition-transform hover:bg-surface-4 active:scale-[0.97] disabled:opacity-60"
              >
                <PlaylistIcon size={18} /> {r.savePlaylist(tracks.length)}
              </button>
            )}
          </div>
        </Card>

        <Card>
          <CardTitle>{r.topArtists}</CardTitle>
          <ol className="flex flex-col gap-1">
            {recap.topArtists.map((a, i) => {
              const row = (
                <>
                  <span className="w-5 shrink-0 text-center font-mono text-sm font-semibold text-fg-2">{i + 1}</span>
                  <Artwork src={a.art} className="size-11 shrink-0 rounded-full" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{a.name}</span>
                    <span className="block truncate text-[13px] text-fg-2">{r.plays(number(a.plays))}</span>
                  </span>
                  <span className="shrink-0 font-mono text-xs text-fg-3 tabular-nums">{r.minutesShort(number(a.minutes))}</span>
                </>
              );
              const style = "flex w-full items-center gap-3 rounded-xl p-1.5";
              return (
                <li key={a.name}>
                  {a.artistId ? (
                    <Link to={paths.artist(a.artistId)} state={{ name: a.name }} className={cn(style, "transition-colors hover:bg-surface-3")}>
                      {row}
                    </Link>
                  ) : (
                    <div className={style}>{row}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </Card>
      </div>

      <Card>
        <CardTitle>{r.byMonth}</CardTitle>
        <p className="mb-5 text-lg font-semibold tracking-tight">
          {r.bestMonth(new Date(recap.year, bestMonth, 1).toLocaleDateString(locale, { month: "long" }))}
        </p>
        <MonthBars minutes={recap.months} locale={locale} label={(m) => r.minutesShort(number(m))} />
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardTitle>{r.when}</CardTitle>
          <p className="text-xl font-semibold tracking-tight">{r.dayPart[part.key]}</p>
          <p className="mt-1 text-sm text-fg-2">{r.dayPartBody(number(part.minutes))}</p>
        </Card>
        {recap.topDay && (
          <Card>
            <CardTitle>{r.topDay}</CardTitle>
            <p className="text-xl font-semibold tracking-tight">
              {new Date(recap.year, recap.topDay.month - 1, recap.topDay.day).toLocaleDateString(locale, { day: "numeric", month: "long" })}
            </p>
            <p className="mt-1 text-sm text-fg-2">{r.topDayBody(number(recap.topDay.minutes))}</p>
          </Card>
        )}
        <Card>
          <CardTitle>{r.streak}</CardTitle>
          <p className="text-xl font-semibold tracking-tight">{r.streakDays(recap.streak)}</p>
          <p className="mt-1 text-sm text-fg-2">{r.streakBody}</p>
        </Card>
      </div>
    </div>
  );
}

/** The year in review: what was heard the most, by whom, and when. */
export default function Recap() {
  const [params, setParams] = useSearchParams();
  const t = useT();
  const current = new Date().getFullYear();
  const year = Number(params.get("year")) || current;
  const page = useRemote<RecapData | null>(`recap:${year}`, (signal) => api.recap(year, signal));
  const recap = page.status === "ok" ? page.data : null;
  const years = recap?.years ?? [];

  return (
    <div className="pb-8">
      <PageHeader title={t.recap.pageTitle} actions={<BackButton fallback={paths.library} />} />

      {years.length > 1 && (
        <div role="tablist" aria-label={t.recap.year} className="no-scrollbar flex gap-2 overflow-x-auto px-4 pb-4 md:px-6">
          {years.map((y) => (
            <button
              key={y}
              type="button"
              role="tab"
              aria-selected={y === year}
              onClick={() => setParams(y === current ? {} : { year: String(y) }, { replace: true })}
              className={cn(
                "h-9 shrink-0 rounded-full px-4 text-sm font-medium transition-colors",
                y === year ? "bg-fg text-bg" : "bg-surface-3 text-fg-2 hover:text-fg",
              )}
            >
              {y}
            </button>
          ))}
        </div>
      )}

      {page.status === "loading" && <TrackListSkeleton rows={6} />}

      {page.status === "error" && (
        <EmptyState
          icon={<WarningCircleIcon size={28} />}
          title={t.recap.openFailed}
          body={page.message}
          action={
            <button type="button" onClick={page.retry} className="mt-2 h-11 rounded-full bg-surface-3 px-6 text-sm font-medium hover:bg-surface-4">
              {t.common.retry}
            </button>
          }
        />
      )}

      {page.status === "ok" &&
        (recap ? (
          <RecapBody recap={recap} />
        ) : (
          <EmptyState
            icon={year === current ? <CalendarStarIcon size={28} /> : <MusicNotesIcon size={28} />}
            title={t.recap.emptyTitle(year)}
            body={t.recap.emptyBody}
          />
        ))}
    </div>
  );
}
