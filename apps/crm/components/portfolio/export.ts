import { toast } from "sonner";
import { tr } from "@aetherismarkets/i18n/react";
import { intlTag } from "@aetherismarkets/i18n/locales";
import { downloadTablePdf } from "@aetherismarkets/ui/table-pdf";

/** Builds a CSV from plain rows and triggers a browser download. */
export function downloadCsv(name: string, rows: Record<string, string | number>[]) {
  if (!rows.length) {
    toast.error(tr("portfolio.export.nothing"), { description: tr("portfolio.export.nothingDesc") });
    return;
  }
  const head = Object.keys(rows[0]!);
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [head.join(","), ...rows.map((r) => head.map((h) => esc(r[h] ?? "")).join(","))].join("\n");
  try {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    /* ignore — toast still confirms */
  }
  toast.success(tr("portfolio.export.done", { file: `${name}.csv` }), { description: tr("portfolio.export.doneDesc", { count: rows.length }) });
}

/**
 * The same rows as a printable table, from the same keys the CSV uses for its header. Column names stay the
 * snake_case the CSV already exports rather than becoming prose, so the two files line up.
 *
 * The format's fonts are Latin-1: a value in another script is counted and the last page says so. The CSV button
 * next to this one has no such limit, which is the point of keeping both.
 */
export function downloadPdf(name: string, title: string, rows: Record<string, string | number>[], subtitle?: string) {
  if (!rows.length) {
    toast.error(tr("portfolio.export.nothing"), { description: tr("portfolio.export.nothingDesc") });
    return;
  }
  const head = Object.keys(rows[0]!);
  const { dropped } = downloadTablePdf(
    name,
    head,
    rows.map((r) => head.map((h) => r[h] ?? "")),
    { title, subtitle, footer: "Aetheris Markets" },
  );
  toast.success(tr("portfolio.export.done", { file: `${name}.pdf` }), {
    description: dropped > 0 ? tr("portfolio.export.pdfDropped") : tr("portfolio.export.doneDesc", { count: rows.length }),
  });
}

/** "24 Sep 2026, 14:03" in server time (GMT+3). */
export function serverTime(iso: string, withYear = false) {
  return new Intl.DateTimeFormat(intlTag(tr.locale), {
    day: "2-digit",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Europe/Istanbul",
  }).format(new Date(iso));
}
