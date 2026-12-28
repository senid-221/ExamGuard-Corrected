export function normalizeRwandaProvinceName(value: string): string {
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (/^estern province$/i.test(normalized)) return 'Eastern Province';
  return normalized;
}
