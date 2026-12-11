const test = require('node:test');
const assert = require('node:assert/strict');

const {
  mergeTranscriptFragments,
  isUtteranceLikelyComplete,
  getAutoReplyDelayMs,
} = require('../src/renderer/turn-buffer');

test('isUtteranceLikelyComplete detects unfinished clauses and trailing connectors', () => {
  assert.equal(isUtteranceLikelyComplete(''), false);
  assert.equal(isUtteranceLikelyComplete('Okay'), false);
  assert.equal(isUtteranceLikelyComplete('Wait, how do you...'), false);
  assert.equal(isUtteranceLikelyComplete('I was thinking about switching to'), false);
  assert.equal(isUtteranceLikelyComplete('If we do that, and'), false);
  assert.equal(isUtteranceLikelyComplete('So when you deploy it,'), false);
  assert.equal(isUtteranceLikelyComplete('I need to scale'), false);
});

test('isUtteranceLikelyComplete accepts complete questions and sentences', () => {
  assert.equal(isUtteranceLikelyComplete('Why?'), false);
  assert.equal(isUtteranceLikelyComplete('How does caching speed things up?'), true);
  assert.equal(isUtteranceLikelyComplete('I think we should keep the monolith.'), true);
});

test('mergeTranscriptFragments joins split speech chunks cleanly', () => {
  assert.equal(
    mergeTranscriptFragments('Wait, how do you...', 'fix sour espresso?'),
    'Wait, how do you fix sour espresso?'
  );
  assert.equal(mergeTranscriptFragments('', 'Hello there'), 'Hello there');
});

test('getAutoReplyDelayMs waits longer for incomplete fragments', () => {
  assert.equal(getAutoReplyDelayMs('Should I buy a used Toyota?'), 450);
  assert.equal(getAutoReplyDelayMs('I was wondering if we should'), 1600);
});
