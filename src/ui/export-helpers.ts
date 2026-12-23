// Pure export & filename helpers extracted from src/main.ts for testability and download safety.

import { buildStoredZip } from '../core/zip.ts';
import type { Locale } from '../i18n/catalog.ts';

export function sanitizeFilenamePart(raw: string, fallback = 'SHINY'): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+|[._]+$/g, '');
  return (cleaned.slice(0, 32) || fallback);
}

export function build3dsSdBundleZip(
  titleId: string | null,
  ipsPatch: Uint8Array,
  targetDenominator: number,
  locale: Locale
): { zip: Uint8Array; filename: string } {
  const tid = titleId ? titleId.toUpperCase().replace(/[^0-9A-F]/g, '') || 'TITLE_ID' : 'TITLE_ID';
  const denom = Math.round(targetDenominator);
  const readmeText =
    locale === 'en'
      ? `ShinyForge — 3DS Patch (1/${denom})\n` +
        `Luma3DS (SD card): extract luma/titles/${tid}/code.ips to the SD root and enable "Enable game patching".\n` +
        `Azahar / Citra: copy code.ips into the game mods folder (load/mods/${tid}/code.ips).\n`
      : `ShinyForge — Patch 3DS (1/${denom})\n` +
        `Luma3DS (carte SD) : extraire luma/titles/${tid}/code.ips à la racine de la SD et activer "Enable game patching".\n` +
        `Azahar / Citra : copier code.ips dans le dossier mods du jeu (load/mods/${tid}/code.ips).\n`;
  const readme = new TextEncoder().encode(readmeText);
  const zip = buildStoredZip([
    { path: `luma/titles/${tid}/code.ips`, data: ipsPatch },
    { path: `load/mods/${tid}/code.ips`, data: ipsPatch },
    { path: 'README_SHINYFORGE.txt', data: readme },
  ]);
  return { zip, filename: `ShinyForge_3DS_${tid}_1-${denom}.zip` };
}
