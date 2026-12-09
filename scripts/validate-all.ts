// Batch local ROM validator (read-only, never uploads or writes ROMs).
// Usage: node scripts/validate-all.ts <dossier-roms> [denom=100]

import { createHash } from 'node:crypto';
import { closeSync, createReadStream, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import {
  analyze3dsCode,
  autoDecompress3dsCode,
  parse3dsHeaderFromSlices,
  patch3dsCode,
  type CtrContainerInfo,
} from '../src/core/ctr/patcher.ts';
import { analyzeGbaRom, patchGbaRom } from '../src/core/gba/patcher.ts';
import { analyzeGbcRom, patchGbcRom } from '../src/core/gbc/patcher.ts';
import { isLegalShinyPid, lcrngNext } from '../src/core/legality.ts';
import { analyzeNdsArm9, parseNdsHeader, patchNdsArm9 } from '../src/core/nds/patcher.ts';
import { isNsoBuffer } from '../src/core/nx/nso.ts';
import { analyzeSwitchNso, patchSwitchNso } from '../src/core/nx/patcher.ts';
import { verifyIpsRoundTrip } from '../src/core/patch-validator.ts';
import { ThumbVm } from '../tests/vm/thumb-vm.ts';

const dirPath = process.argv[2];
const denom = Number(process.argv[3] ?? 100);

if (!dirPath || !Number.isInteger(denom) || denom < 1 || denom > 8192) {
  console.error('Usage: node scripts/validate-all.ts <dossier-roms> [denominateur 1..8192]');
  process.exit(1);
}

const VALID_EXTS = new Set(['.gba', '.gbc', '.gb', '.nds', '.3ds', '.bin']);
const files: string[] = [];

function sha1Stream(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha1');
    const stream = createReadStream(filePath, { highWaterMark: 4 * 1024 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toUpperCase()));
    stream.on('error', reject);
  });
}

function readFileRange(fd: number, start: number, end: number): Uint8Array {
  const len = end - start;
  const buf = new Uint8Array(len);
  let pos = 0;
  while (pos < len) {
    const n = readSync(fd, buf, pos, len - pos, start + pos);
    if (n <= 0) break;
    pos += n;
  }
  return buf.subarray(0, pos);
}

function walk(dir: string) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full);
    } else if (VALID_EXTS.has(extname(name).toLowerCase()) || name.toLowerCase() === 'main') {
      files.push(full);
    }
  }
}

walk(dirPath);
if (files.length === 0) {
  console.error(`Aucune ROM trouvée dans ${dirPath}`);
  process.exit(1);
}

const date = new Date().toISOString().slice(0, 10);
console.log(`| Jeu | Plateforme | SHA-1 (No-Intro) | Statut (1/${denom}) | Date | Détails |`);
console.log('| :--- | :--- | :---: | :--- | :---: | :--- |');

for (const file of files) {
  try {
    const ext = extname(file).toLowerCase();
    let game = basename(file);
    let platform = 'Inconnu';
    let status = 'Non reconnu';
    let details = '';

    if (ext === '.3ds') {
      platform = 'G6/G7 3DS';
      const totalSize = statSync(file).size;
      const fd = openSync(file, 'r');
      let info: CtrContainerInfo;
      let codeBytes: Uint8Array | null = null;
      try {
        info = await parse3dsHeaderFromSlices(async (s, e) => readFileRange(fd, s, e), totalSize);
        if (!info.encrypted && info.codeSizeInFile > 0) {
          codeBytes = readFileRange(fd, info.codeOffsetInFile, info.codeOffsetInFile + info.codeSizeInFile);
        }
      } finally {
        closeSync(fd);
      }
      const sha1 = await sha1Stream(file);
      game = info.gameName ? `${info.gameName} (${info.titleId ?? ''})` : `${basename(file)} (${info.titleId ?? ''})`;
      if (info.encrypted) {
        status = 'Chiffrée (non déchiffrée)';
        details = 'NCCH chiffré — déchiffrer via GodMode9';
      } else if (codeBytes) {
        const dec = info.codeCompressed ? autoDecompress3dsCode(codeBytes) : { data: codeBytes, wasCompressed: false };
        const an = analyze3dsCode(info, dec.data);
        if (an.readyToPatch) {
          const res = patch3dsCode(dec.data, an, denom);
          status = 'Patché ARM11 ✓';
          details = `${an.sites.length} site(s), code.ips=${res.ipsPatch.length} o${an.noRareBranchOffset !== null ? ', shiny-lock détecté' : ''}`;
        } else {
          details = an.warnings.join(' ; ');
        }
      }
      console.log(`| ${game} | ${platform} | \`${sha1}\` | ${status} | ${date} | ${details} |`);
      continue;
    }

    const raw = new Uint8Array(readFileSync(file));
    const sha1 = createHash('sha1').update(raw).digest('hex').toUpperCase();

    if (ext === '.gba') {
      platform = 'G3 GBA';
      const an = analyzeGbaRom(raw);
      game = `${an.header.gameName ?? an.header.title} (${an.header.gameCode})`;
      if (an.readyToPatch) {
        const res1 = patchGbaRom(raw, an, 1);
        const resK = patchGbaRom(raw, an, denom);
        const ipsOk = resK.ipsPatch ? verifyIpsRoundTrip(raw, resK.patched, resK.ipsPatch) : true;
        // Execute real GBA v5 stub in ThumbVm
        const codeBase = (0x08000000 + an.freeSpaceOffset!) >>> 0;
        const randAddr = (0x08000000 + an.randomOffset!) >>> 0;
        const retAddr = (0x08000000 + an.returnOffset!) >>> 0;
        let seed = 0x13579bdf;
        const ramBase = 0x02000000;
        const rBase = an.stubRegisters?.rBase ?? 2;
        const vm = new ThumbVm({
          codeBase,
          code: res1.stub.bytes,
          ramBase,
          ramSize: 0x3000,
          initialRegs: { [rBase]: ramBase + 0x400, 7: ramBase + 0x800 },
          initialSp: ramBase + 0x2000,
          stopAddresses: [retAddr],
          hooks: {
            [randAddr]: (m) => {
              seed = lcrngNext(seed);
              m.regs[0] = (seed >>> 16) & 0xffff;
            },
          },
        });
        const otid = (12345 | (54321 << 16)) >>> 0;
        vm.writeBytes(ramBase + 0x40a, new Uint8Array([otid & 0xff, (otid >>> 8) & 0xff, (otid >>> 16) & 0xff, (otid >>> 24) & 0xff]));
        vm.writeU32(ramBase + 0x800, 0x11223344);
        const out = vm.run(1_000_000);
        const vmOk = isLegalShinyPid(12345, 54321, vm.readU32(ramBase + 0x800), 8) && out.regs[13] === ramBase + 0x2000;
        status = vmOk && ipsOk ? 'Testé VM + IPS ✓' : 'Échec vérif';
        details = `hook=0x${an.hookOffset!.toString(16)} (${out.steps} instr.)`;
      } else {
        details = an.warnings.join(' ; ');
      }
    } else if (ext === '.gbc' || ext === '.gb') {
      platform = 'G2 GBC';
      const an = analyzeGbcRom(raw);
      game = an.header.gameName ?? an.header.title;
      if (an.readyToPatch) {
        const res = patchGbcRom(raw, an, denom);
        const ipsOk = verifyIpsRoundTrip(raw, res.patched, res.ipsPatch);
        status = ipsOk ? 'Patché + IPS ✓' : 'Échec IPS';
        details = `${res.hunks.length} hunks`;
      } else {
        details = an.warnings.join(' ; ');
      }
    } else if (ext === '.nds') {
      platform = 'G4/G5 NDS';
      const hdr = parseNdsHeader(raw.subarray(0, 0x200), raw.length);
      const arm9 = raw.subarray(hdr.arm9Offset, hdr.arm9Offset + hdr.arm9Size);
      const an = analyzeNdsArm9(hdr, arm9);
      game = `${hdr.title} (${hdr.gameCode})`;
      if (an.readyToPatch) {
        const res = patchNdsArm9(raw.subarray(0, 0x200), arm9, an, denom);
        status = 'Patché BLZ ✓';
        details = `${an.mode}, ${res.hunks.length} hunks`;
      } else {
        details = an.warnings.join(' ; ');
      }
    } else if (isNsoBuffer(raw)) {
      platform = 'G8/G9 Switch';
      const an = analyzeSwitchNso(raw);
      game = `NSO ${an.header.buildId.slice(0, 16)}…`;
      if (an.readyToPatch) {
        const res = patchSwitchNso(an, denom);
        status = 'Patché (exp.) ✓';
        details = `${an.sites.length} boucle(s), IPS32=${res.ips32Patch.length} o`;
      } else {
        details = an.warnings.join(' ; ');
      }
    } else if (ext === '.bin') {
      platform = 'G6/G7 3DS';
      const dec = autoDecompress3dsCode(raw);
      const info: CtrContainerInfo = {
        sourceKind: 'code.bin',
        titleId: null,
        productCode: null,
        gameName: basename(file),
        gen: null,
        encrypted: false,
        codeCompressed: dec.wasCompressed,
        codeOffsetInFile: 0,
        codeSizeInFile: raw.length,
        fileSize: raw.length,
      };
      const an = analyze3dsCode(info, dec.data);
      if (an.readyToPatch) {
        const res = patch3dsCode(dec.data, an, denom);
        status = 'Patché ARM11 ✓';
        details = `${an.sites.length} site(s), code.ips=${res.ipsPatch.length} o`;
      } else {
        details = an.warnings.join(' ; ');
      }
    }

    console.log(`| ${game} | ${platform} | \`${sha1}\` | ${status} | ${date} | ${details} |`);
  } catch (err) {
    console.log(`| ${basename(file)} | Erreur | — | Échec | ${date} | ${err instanceof Error ? err.message : String(err)} |`);
  }
}
