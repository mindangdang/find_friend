import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(file) : [file];
  });
}

const files = ['frontend/app.json', ...filesUnder('frontend/src').filter((file) => /\.(?:tsx?|css|svg)$/.test(file)),
  ...filesUnder('frontend/assets').filter((file) => file.endsWith('.svg'))];
const failures = [];
const namedColors = new Set(['black', 'white', 'gray', 'grey', 'darkgray', 'darkgrey', 'lightgray', 'lightgrey',
  'dimgray', 'dimgrey', 'gainsboro', 'silver', 'transparent', 'currentcolor', 'inherit', 'none', 'initial', 'unset']);

for (const file of files) {
  const source = readFileSync(file, 'utf8');
  function flag(index, reason) {
    failures.push(`${file}:${source.slice(0, index).split('\n').length} ${reason}`);
  }

  for (const color of source.matchAll(/(?:^|[\s'"`:(,])#([\da-f]{3,8})\b/gi)) {
    const hex = color[1].toLowerCase();
    const size = hex.length <= 4 ? 1 : 2;
    const channels = hex.slice(0, 3 * size).match(size === 1 ? /./g : /../g);
    if (![3, 4, 6, 8].includes(hex.length) || new Set(channels).size !== 1) flag(color.index, 'hex color must be grayscale');
  }
  for (const color of source.matchAll(/\brgba?\s*\(([^)]+)\)/gi)) {
    const channels = color[1].trim().split(/[\s,\/]+/).slice(0, 3).map((channel) =>
      channel.endsWith('%') ? Number(channel.slice(0, -1)) * 255 / 100 : Number(channel));
    if (channels.length !== 3 || !channels.every(Number.isFinite) || new Set(channels).size !== 1) flag(color.index, 'RGB channels must match');
  }
  for (const color of source.matchAll(/\b(?:hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix)\s*\(\s*[-.\d]/gi)) {
    flag(color.index, 'use grayscale hex or RGB');
  }
  for (const color of source.matchAll(/\b(?:[\w-]*color|fill|stroke)\s*["']?\s*[:=]\s*["']([a-z]+)["']/gi)) {
    if (!namedColors.has(color[1].toLowerCase())) flag(color.index, 'named color must be grayscale');
  }
  if (/\.(?:css|svg)$/.test(file)) {
    for (const color of source.matchAll(/\b(?:[\w-]*color|fill|stroke)\s*:\s*([a-z]+)\s*(?=;|}|$)/gi)) {
      if (!namedColors.has(color[1].toLowerCase()) && color[0] !== 'accent-color: auto') flag(color.index, 'named color must be grayscale');
    }
  }
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Monochrome colors verified in ${files.length} source and configuration files.`);
}
