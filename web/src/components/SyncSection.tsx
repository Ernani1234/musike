import { ArrowsClockwiseIcon, CheckCircleIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { loadSyncSettings, saveSyncSettings, syncNow, useSync, type SyncSettings } from "../lib/sync/sync";
import { toast } from "../stores/ui";
import { SwitchRow } from "./PlaybackSection";

/** Settings: keep playlists and favorites in step between devices through a private GitHub repository. */
export function SyncSection() {
  const t = useT();
  const status = useSync((s) => s.status);
  const lastSyncAt = useSync((s) => s.lastSyncAt);
  const lastReport = useSync((s) => s.lastReport);
  const errorKind = useSync((s) => s.errorKind);
  const [draft, setDraft] = useState<SyncSettings>(() => loadSyncSettings());
  const [busy, setBusy] = useState(false);

  const missing = draft.enabled && (!draft.owner.trim() || !draft.repo.trim() || !draft.token.trim());
  const syncing = status === "syncing" || busy;

  const field = (key: keyof SyncSettings) => ({
    value: String(draft[key]),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => ({ ...d, [key]: e.target.value })),
  });

  const onSave = async () => {
    saveSyncSettings({ ...draft, owner: draft.owner.trim(), repo: draft.repo.trim(), token: draft.token.trim() });
    if (!draft.enabled) return;
    setBusy(true);
    try {
      await syncNow();
      const s = useSync.getState();
      if (s.status === "ok") toast(s.lastReport ? t.sync.synced(summaryParts(s.lastReport, t)) : t.sync.upToDate);
      else if (s.status === "error") toast(t.sync.errors[s.errorKind ?? "http"], "error");
    } finally {
      setBusy(false);
    }
  };

  const onSyncNow = async () => {
    setBusy(true);
    try {
      await syncNow();
      const s = useSync.getState();
      if (s.status === "ok") toast(s.lastReport ? t.sync.synced(summaryParts(s.lastReport, t)) : t.sync.upToDate);
      else if (s.status === "error") toast(t.sync.errors[s.errorKind ?? "http"], "error");
    } finally {
      setBusy(false);
    }
  };

  const inputClass = "h-11 w-full rounded-[12px] bg-surface-2 px-3 text-sm ring-1 ring-line outline-none focus:ring-accent/60";
  const labelClass = "flex flex-col gap-1.5 text-xs font-medium text-fg-2";

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-xs font-medium text-fg-3">{t.sync.title}</h3>
      <p className="text-sm text-fg-2">{t.sync.body}</p>

      <SwitchRow
        label={t.sync.enable}
        body={t.sync.enableBody}
        checked={draft.enabled}
        onChange={(enabled) => setDraft((d) => ({ ...d, enabled }))}
      />

      {draft.enabled && (
        <div className="flex flex-col gap-3 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
          <div className="grid grid-cols-2 gap-3">
            <label className={labelClass}>
              {t.sync.owner}
              <input {...field("owner")} autoComplete="off" spellCheck={false} placeholder="mirconegri" className={inputClass} />
            </label>
            <label className={labelClass}>
              {t.sync.repo}
              <input {...field("repo")} autoComplete="off" spellCheck={false} placeholder="musike-library" className={inputClass} />
            </label>
            <label className={labelClass}>
              {t.sync.branch}
              <input {...field("branch")} autoComplete="off" spellCheck={false} placeholder="main" className={inputClass} />
            </label>
            <label className={labelClass}>
              {t.sync.path}
              <input {...field("path")} autoComplete="off" spellCheck={false} placeholder="library.json" className={inputClass} />
            </label>
          </div>

          <label className={labelClass}>
            {t.sync.token}
            <input {...field("token")} type="password" autoComplete="off" spellCheck={false} placeholder="github_pat_…" className={inputClass} />
          </label>
          <p className="text-xs text-fg-2">
            {t.sync.tokenHelp}{" "}
            <a
              href="https://github.com/settings/personal-access-tokens/new"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-accent-text underline underline-offset-2"
            >
              {t.sync.tokenLink}
            </a>
          </p>

          <label className={labelClass}>
            {t.sync.device}
            <input {...field("deviceName")} autoComplete="off" className={inputClass} />
          </label>

          <p className="text-xs text-fg-2">{t.sync.privateNote}</p>
          {missing && (
            <p role="alert" className="text-sm text-danger">
              {t.sync.missing}
            </p>
          )}

          <div className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-fg-2">
              {status === "error" ? (
                <WarningCircleIcon size={16} weight="fill" className="shrink-0 text-danger" />
              ) : (
                <CheckCircleIcon size={16} weight="fill" className="shrink-0 text-accent-text" />
              )}
              <span className="truncate">
                {syncing
                  ? t.sync.syncing
                  : status === "error"
                    ? t.sync.errors[errorKind ?? "http"]
                    : lastSyncAt
                      ? t.sync.lastSync(
                          new Date(lastSyncAt).toLocaleDateString(t.locale),
                          new Date(lastSyncAt).toLocaleTimeString(t.locale, { hour: "2-digit", minute: "2-digit" }),
                        )
                      : t.sync.never}
              </span>
            </span>
            <span className="flex shrink-0 gap-2">
              <button
                type="button"
                onClick={() => void onSyncNow()}
                disabled={syncing || missing}
                className="flex h-11 items-center gap-2 rounded-full bg-surface-2 px-4 text-sm font-medium ring-1 ring-line transition-transform active:scale-[0.98] disabled:opacity-50"
              >
                <ArrowsClockwiseIcon size={16} className={cn(syncing && "animate-spin")} /> {t.sync.syncNow}
              </button>
              <button
                type="button"
                onClick={() => void onSave()}
                disabled={syncing}
                className="h-11 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink transition-transform active:scale-[0.97] disabled:opacity-50"
              >
                {t.sync.save}
              </button>
            </span>
          </div>

          {lastReport && status === "ok" && <p className="text-xs text-fg-2">{t.sync.synced(summaryParts(lastReport, t))}</p>}
        </div>
      )}

      {!draft.enabled && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void onSave()}
            className="h-11 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink transition-transform active:scale-[0.97]"
          >
            {t.sync.save}
          </button>
        </div>
      )}
    </section>
  );
}

function summaryParts(report: NonNullable<ReturnType<typeof useSync.getState>["lastReport"]>, t: ReturnType<typeof useT>): string[] {
  return [
    report.playlistsAdded && t.sync.playlistsAdded(report.playlistsAdded),
    report.playlistsDeleted && t.sync.playlistsRemoved(report.playlistsDeleted),
    report.playlistsMerged && t.sync.playlistsUpdated(report.playlistsMerged),
    report.tracksAdded && t.sync.tracksAdded(report.tracksAdded),
    report.tracksRemoved && t.sync.tracksRemoved(report.tracksRemoved),
    report.favoritesAdded && t.sync.favoritesAdded(report.favoritesAdded),
    report.favoritesRemoved && t.sync.favoritesRemoved(report.favoritesRemoved),
    report.conflicts.length && t.sync.conflicts(report.conflicts.length),
  ].filter((p): p is string => !!p);
}
