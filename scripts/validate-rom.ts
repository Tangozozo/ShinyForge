// Local ROM validation CLI (never uploads or commits ROMs).
// Usage: node scripts/validate-rom.ts <path-to-rom> [denom=100]

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { analyze3dsCode, autoDecompress3dsCode, type CtrContainerInfo } from '../src/core/ctr/patcher.ts';
import { analyzeGbaRom, patchGbaRom } from '../src/core/gba/patcher.ts';
import { analyzeGbcRom, patchGbcRom } from '../src/core/gbc/patcher.ts';
import { isLegalShinyPid, lcrngNext } from '../src/core/legality.ts';
import { analyzeNdsArm9, parseNdsHeader, patchNdsArm9 } from '../src/core/nds/patcher.ts';
import { isNsoBuffer } from '../src/core/nx/nso.ts';
import { analyzeSwitchNso, patchSwitchNso } from '../src/core/nx/patcher.ts';
import { ThumbVm } from '../tests/vm/thumb-vm.ts';

const filePath = process.argv[2];
const denom = Number(process.argv[3] ?? 100);

if (!filePath || !Number.isInteger(denom) || denom < 1 || denom > 8192) {
  console.error('Usage: node scripts/validate-rom.ts <chemin-rom> [denominateur 1..8192]');
  process.exit(1);
}

const raw = new Uint8Array(readFileSync(filePath));
const sha1 = createHash('sha1').update(raw).digest('hex').toUpperCase();
const sha256 = createHash('sha256').update(raw).digest('hex').toUpperCase();
const ext = basename(filePath).toLowerCase();
const date = new Date().toISOString().slice(0, 10);

console.log(`Fichier  : ${basename(filePath)} (${(raw.length / 1024 / 1024).toFixed(2)} Mo)`);
console.log(`SHA-1    : ${sha1}`);
console.log(`SHA-256  : ${sha256}`);
console.log(`Taux     : 1/${denom}\n`);

let platform = 'Inconnu';
let game = basename(filePath);
let status = 'Échec analyse';
let details = '';

if (ext.endsWith('.gba')) {
  platform = 'G3 GBA';
  const an = analyzeGbaRom(raw);
  game = `${an.header.gameName ?? an.header.title} (${an.header.gameCode})`;
  if (an.readyToPatch) {
    const res = patchGbaRom(raw, an, 1); // Execute 1/1 in VM to prove shiny generation + AAPCS
    const codeBase = (0x08000000 + an.freeSpaceOffset!) >>> 0;
    const randAddr = (0x08000000 + an.randomOffset!) >>> 0;
    const retAddr = (0x08000000 + an.returnOffset!) >>> 0;
    let seed = 0x13579bdf;
    const ramBase = 0x02000000;
    const rBase = an.stubRegisters?.rBase ?? 2;
    const vm = new ThumbVm({
      codeBase,
      code: res.stub.bytes,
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
    const pid = vm.readU32(ramBase + 0x800);
    const ok = isLegalShinyPid(12345, 54321, pid, 8) && out.regs[13] === ramBase + 0x2000;
    patchGbaRom(raw, an, denom);
    status = ok ? 'Testé VM ✓' : 'Échec VM';
    details = `hook=0x${an.hookOffset!.toString(16)} cave=0x${an.freeSpaceOffset!.toString(16)} (${out.steps} instr. VM)`;
  } else {
    details = an.warnings.join(' ; ');
  }
} else if (ext.endsWith('.gbc') || ext.endsWith('.gb')) {
  platform = 'G2 GBC';
  const an = analyzeGbcRom(raw);
  game = an.header.gameName ?? an.header.title;
  if (an.readyToPatch) {
    const res = patchGbcRom(raw, an, denom);
    status = 'Patché OK';
    details = `${res.hunks.length} hunks, IPS=${res.ipsPatch.length} o`;
  } else {
    details = an.warnings.join(' ; ');
  }
} else if (ext.endsWith('.nds')) {
  platform = 'G4/G5 NDS';
  const hdr = parseNdsHeader(raw.subarray(0, 0x200), raw.length);
  const arm9 = raw.subarray(hdr.arm9Offset, hdr.arm9Offset + hdr.arm9Size);
  const an = analyzeNdsArm9(hdr, arm9);
  game = `${hdr.title} (${hdr.gameCode})`;
  if (an.readyToPatch) {
    const res = patchNdsArm9(raw.subarray(0, 0x200), arm9, an, denom);
    status = 'Patché OK';
    details = `mode=${an.mode}, BLZ=${an.arm9Compressed}, ${res.hunks.length} hunks`;
  } else {
    details = an.warnings.join(' ; ');
  }
} else if (isNsoBuffer(raw)) {
  platform = 'G8/G9 Switch';
  const an = analyzeSwitchNso(raw);
  game = `NSO ${an.header.buildId.slice(0, 16)}…`;
  if (an.readyToPatch) {
    const res = patchSwitchNso(an, denom);
    status = 'Patché OK (exp.)';
    details = `${an.sites.length} boucle(s), IPS32=${res.ips32Patch.length} o`;
  } else {
    details = an.warnings.join(' ; ');
  }
} else if (ext.endsWith('.bin')) {
  platform = 'G6/G7 3DS';
  const dec = autoDecompress3dsCode(raw);
  const info: CtrContainerInfo = {
    sourceKind: 'code.bin',
    titleId: null,
    productCode: null,
    gameName: basename(filePath),
    gen: null,
    encrypted: false,
    codeCompressed: dec.wasCompressed,
    codeOffsetInFile: 0,
    codeSizeInFile: raw.length,
    fileSize: raw.length,
  };
  const an = analyze3dsCode(info, dec.code);
  status = an.readyToPatch ? 'Patché OK' : 'Échec analyse';
  details = an.readyToPatch ? `${an.sites.length} site(s) ARM11` : an.warnings.join(' ; ');
} else {
  console.error('Extension non reconnue (.gba, .gbc, .nds, .bin, ou fichier NSO0 main).');
  process.exit(1);
}

console.log('Ligne prête pour docs/validation.md :');
console.log(`| ${game} | ${platform} | \`${sha1.slice(0, 12)}…\` | ${status} | 1/${denom} | ${date} | ${details} |`);
