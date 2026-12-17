export function computeNotchedCardGeometry({
  width = 0,
  height = 0,
  borderWidth = 2,
  badgeSize = 26,
  gap = 5,
} = {}) {
  const b = Number.isFinite(borderWidth) && borderWidth >= 0 ? borderWidth : 2;
  const W = Number(width) - b;
  const H = Number(height) - b;
  const resolvedBadge = Number.isFinite(badgeSize) && badgeSize > 0 ? badgeSize : 26;
  const resolvedGap = Number.isFinite(gap) && gap >= 0 ? gap : 5;
  const r = resolvedBadge / 2 + resolvedGap;
  const c = r * Math.SQRT2;
  const a = r * (Math.SQRT2 - 1);
  const k = r / Math.SQRT2;

  if (!Number.isFinite(W) || !Number.isFinite(H) || W <= c + r || H <= c + r) {
    return null;
  }

  const f = (n) => Number(n.toFixed(3));
  const path = [
    `M0 ${f(H - r)}`,
    `V${f(c + r)}`,
    `A${f(a)} ${f(a)} 0 0 1 ${f(k)} ${f(c + k)}`,
    `A${f(r)} ${f(r)} 0 0 0 ${f(c + k)} ${f(k)}`,
    `A${f(a)} ${f(a)} 0 0 1 ${f(c + r)} 0`,
    `H${f(W - r)}`,
    `A${f(r)} ${f(r)} 0 0 1 ${f(W)} ${f(r)}`,
    `V${f(H - r)}`,
    `A${f(r)} ${f(r)} 0 0 1 ${f(W - r)} ${f(H)}`,
    `H${f(r)}`,
    `A${f(r)} ${f(r)} 0 0 1 0 ${f(H - r)}`,
    'Z',
  ].join(' ');

  return {
    width: f(W),
    height: f(H),
    borderWidth: b,
    r: f(r),
    c: f(c),
    a: f(a),
    k: f(k),
    path,
  };
}
