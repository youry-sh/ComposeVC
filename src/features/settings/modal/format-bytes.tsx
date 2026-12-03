

function formatBytes(bytes: number): string {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${Math.max(0, Math.round(value))} Б`;
  const units = ["КБ", "МБ", "ГБ", "ТБ"];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size >= 10 ? size.toFixed(0) : size.toFixed(1)} ${units[index]}`;
}
export { formatBytes };
