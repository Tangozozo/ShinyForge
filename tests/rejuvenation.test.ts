import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REJUV_DEFAULT_THRESHOLD,
  REJUV_MOD_FILENAME,
  REJUV_SHINY_SPACE,
  buildRejuvShinyMod,
  computeRejuvThreshold,
} from '../src/core/rejuvenation.ts';

test('Pokémon Rejuvenation: computeRejuvThreshold & buildRejuvShinyMod', () => {
  assert.equal(computeRejuvThreshold(64), 1024);
  assert.equal(computeRejuvThreshold(1), REJUV_SHINY_SPACE);
  assert.equal(computeRejuvThreshold(70), 936);
  assert.equal(computeRejuvThreshold(0), REJUV_DEFAULT_THRESHOLD);
  assert.equal(computeRejuvThreshold(Number.NaN), REJUV_DEFAULT_THRESHOLD);
  assert.equal(computeRejuvThreshold(1_000_000), 1);

  const mod64 = buildRejuvShinyMod(64);
  assert.equal(mod64.filename, REJUV_MOD_FILENAME);
  assert.equal(mod64.threshold, 1024);
  assert.equal(mod64.actualDenom, 64);
  assert.match(mod64.content, /SHINYPOKEMONCHANCE = 1024/);
  assert.match(mod64.content, /\$VERBOSE = nil/);
  assert.match(mod64.content, /\$VERBOSE = s/);
});
