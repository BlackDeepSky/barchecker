/**
 * Раскладка меню по колонкам 1–3, как в бумажной карте бара.
 * Колонки пустые не выводим: на телефоне они всё равно схлопываются в одну.
 */
export function splitColumns<T extends { column_no?: number }>(rows: T[]): T[][] {
  const cols: T[][] = [[], [], []]
  rows.forEach((row) => {
    const no = Math.min(3, Math.max(1, Number(row.column_no) || 1))
    cols[no - 1].push(row)
  })
  return cols.filter((col) => col.length > 0)
}

/** Русское склонение: 1 раздел, 2 раздела, 5 разделов. */
export function plural(n: number, forms: [string, string, string]): string {
  const mod100 = Math.abs(n) % 100
  const mod10 = mod100 % 10
  if (mod100 > 10 && mod100 < 20) return forms[2]
  if (mod10 > 1 && mod10 < 5) return forms[1]
  if (mod10 === 1) return forms[0]
  return forms[2]
}

/** Объём упаковки по-русски: 0.7 -> «0,7 л». */
export function volumeText(volume: number | null | undefined, unit: string): string {
  return volume == null ? '' : `${volume.toLocaleString('ru-RU')} ${unit}`
}
