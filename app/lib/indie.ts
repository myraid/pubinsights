// Mirrors the indie detection logic from the frontend
export function isIndieBook(publisher: unknown, manufacturer: unknown): boolean {
  const pub    = (typeof publisher    === 'string' ? publisher    : '').toLowerCase().trim();
  const author = (typeof manufacturer === 'string' ? manufacturer : '').toLowerCase().trim();
  if (pub.includes('independently published')) return true;
  if (!pub || !author) return false;
  const norm = (s: string) => s.replace(/[^a-z0-9\s]/g, '').trim();
  const np = norm(pub); const na = norm(author);
  if (np === na || np.includes(na) || na.includes(np)) return true;
  const wordsP = np.split(/\s+/).filter(w => w.length > 3);
  const wordsA = na.split(/\s+/).filter(w => w.length > 3);
  return wordsP.some(w => wordsA.includes(w));
}
