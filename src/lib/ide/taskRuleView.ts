/** A project AI rule as the settings page reads it. */
export function mapRule(row: {
  _id: { toString(): string };
  mode: string;
  title: string;
  body: string;
  enabled: boolean;
  sortOrder: number;
  updatedAt?: Date;
  createdAt?: Date;
}) {
  return {
    id: String(row._id),
    mode: row.mode,
    title: row.title,
    body: row.body,
    enabled: row.enabled,
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt?.toISOString?.() ?? null,
    createdAt: row.createdAt?.toISOString?.() ?? null,
  };
}
