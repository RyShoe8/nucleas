const GAP = 6, BUBBLE = 34, EDGE = 17, CROSS = 52;
function displayKey(displays) {
  return displays.map(d => `${d.id}:${d.bounds.x},${d.bounds.y},${d.bounds.width},${d.bounds.height}@${d.scaleFactor}`).sort().join('|');
}
function fit(position, vertical, count, area) {
  const length = EDGE * 2 + (4 + count) * (BUBBLE + GAP) + (count ? 10 : 0);
  const width = Math.min(vertical ? CROSS : length, area.width);
  const height = Math.min(vertical ? length : CROSS, area.height);
  const x = Number.isFinite(position?.x) ? position.x : area.x + (area.width - width) / 2;
  const y = Number.isFinite(position?.y) ? position.y : area.y + area.height - height - 24;
  return { x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - width))), y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - height))), width, height };
}
function orientation(vertical, dx, dy) {
  // Deliberate cross-axis movement prevents small grab-handle jitters rotating the bar.
  if (vertical && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.4) return false;
  if (!vertical && Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 1.4) return true;
  return vertical;
}
module.exports = { displayKey, fit, orientation };
