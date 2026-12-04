/**
 * "Export observed data" for the company analytics view, as a formatted .csv,
 * a laid-out .pdf overview, or a .jpg image of the stat tiles.
 */

export interface ExportMetric {
    key: string;
    label: string;
    unit: 'count' | 'money' | 'percent' | 'position';
    series: { date: string; value: number }[];
    current: number;
    previous: number | null;
    change: number | null;
    source?: string;
    currency?: string;
    warning?: string;
}

export interface ObservedReport {
    /** e.g. "Dwight's Gutters" or "dwightsgutters.com". */
    title: string;
    metrics: ExportMetric[];
    generatedAt?: Date;
}

export type ExportFormat = 'csv' | 'pdf' | 'jpg';

const nf = new Intl.NumberFormat('en-US');
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

export function formatValue(unit: ExportMetric['unit'], value: number | null | undefined): string {
    if (value == null || !Number.isFinite(value)) return '–';
    if (unit === 'money') return usd.format(value / 100);
    return nf.format(Math.round(value));
}

export function formatChange(change: number | null): string {
    if (change == null || !Number.isFinite(change)) return '–';
    const pct = Math.round(change * 100);
    return `${pct > 0 ? '+' : ''}${pct}%`;
}

/** Metrics worth exporting: no warnings, in the order shown on screen. */
export function exportableMetrics(metrics: ExportMetric[]): ExportMetric[] {
    return metrics.filter((m) => !m.warning);
}

export function reportPeriod(metrics: ExportMetric[]): { first: string; last: string } | null {
    const dates = metrics.flatMap((m) => m.series.map((p) => p.date)).sort();
    return dates.length ? { first: dates[0], last: dates.at(-1)! } : null;
}

function periodLabel(metrics: ExportMetric[]): string {
    const period = reportPeriod(metrics);
    return period ? (period.first === period.last ? period.first : `${period.first} to ${period.last}`) : 'No dated values';
}

export function exportFileName(title: string, format: ExportFormat, date = new Date()): string {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'company';
    return `${slug}-observed-data-${date.toISOString().slice(0, 10)}.${format}`;
}

// ---------- CSV ----------

const csvCell = (v: unknown) => `"${String(v ?? '').replaceAll('"', '""').replace(/^[=+@-](?![\d.,]+%?$)/, "'$&")}"`;
/** Plain numbers so spreadsheets can sum them; money in dollars. */
const rawValue = (m: ExportMetric, v: number | null) => (v == null ? '' : m.unit === 'money' ? (v / 100).toFixed(2) : String(v));
const columnName = (m: ExportMetric) => (m.unit === 'money' ? `${m.label} (${m.currency ?? 'USD'})` : m.label);

/** A summary block, then one row per day with one column per metric. */
export function observedCsv(report: ObservedReport): string {
    const metrics = exportableMetrics(report.metrics);
    const generated = report.generatedAt ?? new Date();
    const dates = [...new Set(metrics.flatMap((m) => m.series.map((p) => p.date)))].sort();
    const byDate = metrics.map((m) => new Map(m.series.map((p) => [p.date, p.value])));
    const rows: unknown[][] = [
        ['Observed data', report.title],
        ['Period', periodLabel(metrics)],
        ['Exported', generated.toLocaleString('en-US')],
        [],
        ['Summary'],
        ['Metric', 'Current', 'Previous period', 'Change', 'Source'],
        ...metrics.map((m) => [columnName(m), rawValue(m, m.current), rawValue(m, m.previous), formatChange(m.change), m.source ?? '']),
        [],
        ['Daily values'],
        ['Date', ...metrics.map(columnName)],
        ...dates.map((date) => [date, ...metrics.map((m, i) => rawValue(m, byDate[i].get(date) ?? null))]),
    ];
    // Excel opens a UTF-8 BOM file with the right encoding.
    return '﻿' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

// ---------- shared drawing ----------

const COLORS = { ink: '#111827', muted: '#6b7280', border: '#e5e7eb', tile: '#f9fafb', line: '#4f46e5', up: '#047857', down: '#b91c1c' };

function sparkPoints(series: { value: number }[], x: number, y: number, w: number, h: number): [number, number][] {
    if (series.length < 2) return [];
    const values = series.map((p) => p.value);
    const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
    return values.map((v, i) => [x + (i / (values.length - 1)) * w, y + h - ((v - min) / span) * h]);
}

const changeColor = (change: number | null) => (change == null || !Number.isFinite(change) || Math.round(change * 100) === 0 ? COLORS.muted : change > 0 ? COLORS.up : COLORS.down);

// ---------- JPG ----------

/** Draws the stat tiles onto a canvas and returns a JPEG. */
export async function observedJpg(report: ObservedReport): Promise<Blob> {
    const metrics = exportableMetrics(report.metrics);
    const cols = 4, tileW = 360, tileH = 170, gap = 20, pad = 40, headerH = 120;
    const rows = Math.max(1, Math.ceil(metrics.length / cols));
    const width = pad * 2 + cols * tileW + (cols - 1) * gap;
    const height = headerH + rows * tileH + (rows - 1) * gap + pad + 30;
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot draw images.');
    ctx.scale(scale, scale);
    const font = (size: number, weight = 400) => `${weight} ${size}px Inter, system-ui, -apple-system, "Segoe UI", sans-serif`;
    const fit = (text: string, max: number) => {
        let t = text;
        while (t.length > 1 && ctx.measureText(t).width > max) t = t.slice(0, -2) + '…';
        return t;
    };

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = COLORS.ink;
    ctx.font = font(30, 700);
    ctx.fillText(fit(report.title, width - pad * 2), pad, 58);
    ctx.fillStyle = COLORS.muted;
    ctx.font = font(16);
    ctx.fillText(`Observed data · ${periodLabel(metrics)} · change vs. the preceding equal period`, pad, 88);

    metrics.forEach((m, i) => {
        const x = pad + (i % cols) * (tileW + gap), y = headerH + Math.floor(i / cols) * (tileH + gap);
        ctx.fillStyle = COLORS.tile;
        ctx.strokeStyle = COLORS.border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x, y, tileW, tileH, 12);
        ctx.fill();
        ctx.stroke();
        ctx.font = font(15, 500);
        const change = formatChange(m.change);
        const changeW = ctx.measureText(change).width;
        ctx.fillStyle = COLORS.muted;
        ctx.fillText(fit(m.label, tileW - 48 - changeW), x + 18, y + 32);
        ctx.fillStyle = changeColor(m.change);
        ctx.fillText(change, x + tileW - 18 - changeW, y + 32);
        ctx.fillStyle = COLORS.ink;
        ctx.font = font(32, 700);
        ctx.fillText(fit(formatValue(m.unit, m.current), tileW - 36), x + 18, y + 74);
        const pts = sparkPoints(m.series, x + 18, y + 96, tileW - 36, 52);
        if (pts.length) {
            ctx.strokeStyle = COLORS.line;
            ctx.lineWidth = 2;
            ctx.lineJoin = 'round';
            ctx.beginPath();
            pts.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
            ctx.stroke();
        } else {
            ctx.fillStyle = COLORS.muted;
            ctx.font = font(13);
            ctx.fillText('No daily trend', x + 18, y + 128);
        }
    });
    if (!metrics.length) {
        ctx.fillStyle = COLORS.muted;
        ctx.font = font(16);
        ctx.fillText('No observed data for this period.', pad, headerH + 30);
    }
    ctx.fillStyle = COLORS.muted;
    ctx.font = font(12);
    ctx.fillText(`Exported ${(report.generatedAt ?? new Date()).toLocaleString('en-US')} from Nucleas`, pad, height - 20);

    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not create the image.'))), 'image/jpeg', 0.92));
}

// ---------- PDF ----------

/** A letter-size overview: stat tiles with trends, then a summary table. */
export async function observedPdf(report: ObservedReport): Promise<Blob> {
    const { jsPDF } = await import('jspdf');
    const metrics = exportableMetrics(report.metrics);
    const doc = new jsPDF({ unit: 'pt', format: 'letter' });
    const pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
    const margin = 40, contentW = pageW - margin * 2;
    const ascii = (s: string) => s.replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/[^\x20-\x7e]/g, '');
    const text = (s: string, x: number, y: number, opts?: { align?: 'left' | 'right' }) => doc.text(ascii(s), x, y, opts);
    const fit = (s: string, max: number) => {
        let t = ascii(s);
        while (t.length > 1 && doc.getTextWidth(t) > max) t = t.slice(0, -4) + '...';
        return t;
    };
    const color = (hex: string) => doc.setTextColor(hex);
    let y = margin;
    const footer = () => {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        color(COLORS.muted);
        text(`Exported ${(report.generatedAt ?? new Date()).toLocaleString('en-US')} from Nucleas`, margin, pageH - 20);
    };
    const ensure = (needed: number) => {
        if (y + needed <= pageH - margin) return;
        footer();
        doc.addPage();
        y = margin;
    };

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    color(COLORS.ink);
    text(fit(report.title, contentW), margin, y + 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    color(COLORS.muted);
    text(`Observed data - ${periodLabel(metrics)} - change vs. the preceding equal period`, margin, y + 34);
    y += 54;

    // Tiles, three per row.
    const cols = 3, gap = 10, tileW = (contentW - gap * (cols - 1)) / cols, tileH = 84;
    metrics.forEach((m, i) => {
        if (i % cols === 0) {
            if (i) y += tileH + gap;
            ensure(tileH);
        }
        const x = margin + (i % cols) * (tileW + gap);
        doc.setFillColor(COLORS.tile);
        doc.setDrawColor(COLORS.border);
        doc.roundedRect(x, y, tileW, tileH, 6, 6, 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        const change = formatChange(m.change);
        const changeW = doc.getTextWidth(change);
        color(COLORS.muted);
        text(fit(m.label, tileW - 30 - changeW), x + 10, y + 16);
        color(changeColor(m.change));
        text(change, x + tileW - 10, y + 16, { align: 'right' });
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(16);
        color(COLORS.ink);
        text(fit(formatValue(m.unit, m.current), tileW - 20), x + 10, y + 38);
        const pts = sparkPoints(m.series, x + 10, y + 48, tileW - 20, 26);
        if (pts.length) {
            doc.setDrawColor(COLORS.line);
            doc.setLineWidth(1.2);
            for (let j = 1; j < pts.length; j++) doc.line(pts[j - 1][0], pts[j - 1][1], pts[j][0], pts[j][1]);
            doc.setLineWidth(0.5);
        }
    });
    y += metrics.length ? tileH + 26 : 10;
    if (!metrics.length) {
        color(COLORS.muted);
        text('No observed data for this period.', margin, y);
        y += 20;
    }

    // Summary table.
    if (metrics.length) {
        const columns = [
            { title: 'Metric', x: margin + 6, w: 200 },
            { title: 'Current', x: margin + 300, align: 'right' as const },
            { title: 'Previous', x: margin + 390, align: 'right' as const },
            { title: 'Change', x: margin + 450, align: 'right' as const },
            { title: 'Source', x: margin + 462, w: contentW - 466 },
        ];
        const header = () => {
            ensure(40);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(12);
            color(COLORS.ink);
            text('Summary', margin, y);
            y += 14;
            doc.setFillColor('#eef2ff');
            doc.rect(margin, y, contentW, 18, 'F');
            doc.setFontSize(8.5);
            columns.forEach((c) => text(c.title, c.x, y + 12, { align: c.align }));
            y += 18;
        };
        header();
        doc.setFont('helvetica', 'normal');
        metrics.forEach((m, i) => {
            if (y + 18 > pageH - margin) {
                ensure(Infinity);
                header();
                doc.setFont('helvetica', 'normal');
            }
            if (i % 2) {
                doc.setFillColor(COLORS.tile);
                doc.rect(margin, y, contentW, 18, 'F');
            }
            const cells = [m.label, formatValue(m.unit, m.current), formatValue(m.unit, m.previous), formatChange(m.change), m.source ?? ''];
            columns.forEach((c, j) => {
                color(j === 3 ? changeColor(m.change) : j === 4 ? COLORS.muted : COLORS.ink);
                text(c.w ? fit(cells[j], c.w) : cells[j], c.x, y + 12, { align: c.align });
            });
            y += 18;
        });
    }
    footer();
    return doc.output('blob');
}

export async function buildObservedExport(format: ExportFormat, report: ObservedReport): Promise<Blob> {
    if (format === 'csv') return new Blob([observedCsv(report)], { type: 'text/csv;charset=utf-8' });
    return format === 'pdf' ? observedPdf(report) : observedJpg(report);
}
