import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFangameShinyMod,
  computeFangameThreshold,
  FANGAME_CATALOG,
  FANGAME_MOD_FILENAME,
  FANGAME_SHINY_SPACE,
} from '../src/core/fangame.ts';

test('Fangame PC catalog & threshold calculation', () => {
  assert.equal(FANGAME_CATALOG.rejuvenation.experimental, false);
  assert.equal(FANGAME_CATALOG.reborn.experimental, true);
  assert.equal(FANGAME_CATALOG['infinite-fusion'].experimental, true);

  assert.equal(computeFangameThreshold(64, 700), 1024);
  assert.equal(computeFangameThreshold(20, 16), 3277);
  assert.equal(computeFangameThreshold(1, 16), FANGAME_SHINY_SPACE);
  assert.equal(computeFangameThreshold(0, 700), 700);
  assert.equal(computeFangameThreshold(Number.NaN, 16), 16);
  assert.equal(computeFangameThreshold(1_000_000, 16), 1);
});

test('Fangame PC mod generation: Rejuvenation, Reborn & Infinite Fusion', () => {
  const rejuv = buildFangameShinyMod('rejuvenation', 64);
  assert.equal(rejuv.filename, FANGAME_MOD_FILENAME);
  assert.equal(rejuv.constantName, 'SHINYPOKEMONCHANCE');
  assert.equal(rejuv.threshold, 1024);
  assert.match(rejuv.content, /SHINYPOKEMONCHANCE = 1024/);
  assert.match(rejuv.content, /\$VERBOSE = nil/);
  assert.match(rejuv.content, /\$VERBOSE = s/);

  const reborn = buildFangameShinyMod('reborn', 100);
  assert.equal(reborn.filename, FANGAME_MOD_FILENAME);
  assert.equal(reborn.constantName, 'SHINYPOKEMONCHANCE');
  assert.equal(reborn.threshold, 655);
  assert.match(reborn.content, /Pokémon Reborn E19\+/);
  assert.match(reborn.content, /SHINYPOKEMONCHANCE = 655/);

  const inf = buildFangameShinyMod('infinite-fusion', 128);
  assert.equal(inf.filename, FANGAME_MOD_FILENAME);
  assert.equal(inf.constantName, 'Settings::SHINY_POKEMON_CHANCE');
  assert.equal(inf.threshold, 512);
  assert.match(inf.content, /Pokémon Infinite Fusion 1 & 2 \(v6\+ \/ Hoenn\)/);
  assert.match(inf.content, /SHINYFORGE_SHINY_CHANCE = 512/);
  assert.match(inf.content, /Settings\.const_set\(:SHINY_POKEMON_CHANCE, SHINYFORGE_SHINY_CHANCE\)/);
  assert.match(inf.content, /Pokemon\.const_defined\?\(:S_CHANCE_VALIDATOR\)/);
  assert.match(inf.content, /Pokemon\.const_set\(:S_CHANCE_VALIDATOR, SHINYFORGE_SHINY_CHANCE\)/);
  assert.match(inf.content, /!defined\?\(shinyforge_orig_updateHttpSettingsFile\)/);
  assert.match(inf.content, /ensure\n  \$VERBOSE = s/);
});
