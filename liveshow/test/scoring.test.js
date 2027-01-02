"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { scoreAnswer, rankPlayers } = require("../lib/scoring");

const opts = {
  limitMs: 10000,
  maxPoints: 1000,
  minCorrectPoints: 500,
};

describe("scoreAnswer", () => {
  it("awards max points for an instant correct answer", () => {
    assert.equal(scoreAnswer({ ...opts, correct: true, elapsedMs: 0 }), 1000);
  });

  it("awards fewer points for a slower correct answer", () => {
    const fast = scoreAnswer({ ...opts, correct: true, elapsedMs: 1000 });
    const slow = scoreAnswer({ ...opts, correct: true, elapsedMs: 8000 });
    assert.ok(fast > slow);
    assert.equal(scoreAnswer({ ...opts, correct: true, elapsedMs: 10000 }), 500);
  });

  it("awards 0 for wrong or late answers", () => {
    assert.equal(scoreAnswer({ ...opts, correct: false, elapsedMs: 200 }), 0);
    assert.equal(scoreAnswer({ ...opts, correct: true, elapsedMs: 10001 }), 0);
  });
});

describe("rankPlayers", () => {
  it("sorts by score descending", () => {
    const ranked = rankPlayers([
      { nickname: "Bea", score: 400 },
      { nickname: "Ada", score: 900 },
    ]);
    assert.equal(ranked[0].nickname, "Ada");
  });
});
