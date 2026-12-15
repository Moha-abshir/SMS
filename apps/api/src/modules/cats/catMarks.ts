export function recordedCatMark(value: string | number | null | undefined, maximum: number) {
  if (value == null || String(value).trim() === '' || !Number.isFinite(maximum) || maximum <= 0) return null;
  const mark = Number(value);
  return Number.isFinite(mark) && mark >= 0 && mark <= maximum ? mark : null;
}
