import assert from 'node:assert/strict';
import test from 'node:test';
import { WandChase } from '../src/wandChase.ts';

const tick = game => game.step(1 / 120, 1440, 900);

function advanceTo(game, progress) {
  for (let i = 0; i < 720; i++) {
    tick(game);
    if (game.pose.pounce >= progress) return;
  }
  assert.fail('The cat did not reach the requested pounce phase');
}

function launch(size = 168) {
  const game = new WandChase({ x: 450, y: 400 }, size);
  game.target = { x: 450 + game.bodyLength * 3.5, y: 400 };
  advanceTo(game, 0);
  return game;
}

test('either paw can catch within half a body length, once per pounce', () => {
  for (const size of [104, 168, 290]) {
    for (const side of [0, 1]) {
      const game = launch(size);
      advanceTo(game, 0.4);
      const near = { x: game.target.x, y: game.target.y + game.bodyLength * 0.499 };
      const far = { x: game.target.x, y: game.target.y + game.bodyLength * 0.501 };
      assert.equal(game.checkCatch([far, far]), null);
      const paws = [far, far];
      paws[side] = near;
      assert.deepEqual(game.checkCatch(paws), game.target);
      advanceTo(game, 0.7);
      assert.equal(game.checkCatch(paws), null);
      for (let i = 0; i < 540; i++) tick(game);
      assert.equal(game.pose.pounce, -1);
      assert.equal(game.pose.waitingForPounce, false);
      game.target = { x: 450, y: 400 };
      advanceTo(game, 0.55);
      assert.deepEqual(game.checkCatch([game.target]), game.target);
    }
  }
});

test('only the live wand and projected paws count during 40–85% of the pounce', () => {
  const game = launch();
  const aim = game.target;
  advanceTo(game, 0.35);
  assert.equal(game.checkCatch([aim]), null);
  advanceTo(game, 0.57);
  game.target = null;
  assert.equal(game.checkCatch([aim]), null);
  game.target = { x: aim.x, y: aim.y + 160 };
  assert.equal(game.checkCatch([aim]), null);
  advanceTo(game, 0.82);
  assert.deepEqual(game.checkCatch([game.target]), game.target);
  const late = launch();
  advanceTo(late, 0.86);
  assert.equal(late.checkCatch([late.target]), null);
});

test('steering follows small early movements, stays bounded and locks before contact', () => {
  for (const shift of [40, 160]) {
    const game = launch();
    const aim = game.target;
    game.target = { x: aim.x, y: aim.y + shift };
    advanceTo(game, 0.36);
    const heading = game.pose.heading;
    assert.ok(heading < Math.PI / 2);
    game.target = { x: aim.x, y: aim.y - shift };
    advanceTo(game, 1);
    assert.equal(game.pose.heading, heading);
    assert.ok(game.position.y > aim.y + 20);
    assert.ok(game.position.y <= aim.y + game.bodyLength * 0.32);
  }
});

test('only misses roll once for grooming, with a 50% threshold', (t) => {
  for (const [hit, roll, expected] of [[true, 0, false], [false, 0.4999, true], [false, 0.5, false]]) {
    const game = launch();
    advanceTo(game, 0.55);
    if (hit) assert.ok(game.checkCatch([game.target]));
    game.target = { x: 1300, y: 480 };
    const random = t.mock.method(Math, 'random', () => roll);
    advanceTo(game, 1);
    assert.equal(Boolean(game.pose.groom), expected);
    const draws = random.mock.callCount();
    assert.equal(draws, hit ? 0 : expected ? 3 : 1);
    for (let i = 0; i < 100; i++) tick(game);
    assert.equal(random.mock.callCount(), draws);
    assert.equal(game.pose.run > 0, !expected);
    random.mock.restore();
  }
});

test('grooming lasts 3–5 seconds after landing and resumes toward the latest wand', (t) => {
  for (const sample of [0, 0.5, 0.99999]) {
    const game = launch();
    const random = t.mock.method(Math, 'random', () => sample);
    random.mock.mockImplementationOnce(() => 0.1);
    game.target = { x: 1300, y: 400 };
    advanceTo(game, 1);
    random.mock.restore();
    const landing = { ...game.position };
    const duration = 3 + 2 * sample;
    assert.equal(game.pose.groom.duration, duration);
    let frames = 0;
    while (game.pose.groom && frames < 720) {
      game.target = frames < 120 ? null : { x: 70 + frames % 80, y: 400 };
      tick(game);
      assert.deepEqual(game.position, landing);
      assert.equal(game.canCatch, false);
      assert.equal(game.pose.waitingForPounce, false);
      if (game.pose.groom) assert.equal(game.pose.focus, false);
      frames++;
    }
    assert.ok(Math.abs(frames / 120 - 0.26 - duration) <= 1 / 120);
    assert.equal(game.pose.groom, null);
    for (let i = 0; i < 60; i++) tick(game);
    assert.ok(game.position.x < landing.x);
  }
});
