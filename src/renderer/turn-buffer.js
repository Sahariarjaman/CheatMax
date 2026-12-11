(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TurnBuffer = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const INCOMPLETE_TRAILING_WORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'because', 'but', 'can', 'could',
    'did', 'do', 'does', 'for', 'from', 'had', 'has', 'have', 'how', 'if',
    'in', 'into', 'is', 'like', 'my', 'of', 'on', 'or', 'our', 'should',
    'so', 'that', 'the', 'their', 'then', 'there', 'this', 'to', 'uh', 'um',
    'was', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'why',
    'will', 'with', 'would', 'your',
  ]);

  /**
   * Merge an incoming speech fragment onto an incomplete utterance.
   * @param {string} existing
   * @param {string} next
   * @returns {string}
   */
  function mergeTranscriptFragments(existing, next) {
    const a = typeof existing === 'string' ? existing.trim() : '';
    const b = typeof next === 'string' ? next.trim() : '';
    if (!a) return b;
    if (!b) return a;
    const cleanedA = a.replace(/\.{3,}$/, '').trim();
    return `${cleanedA} ${b}`.replace(/\s+/g, ' ').trim();
  }

  /**
   * Heuristic check whether a spoken transcript looks like a finished thought/question.
   * @param {string} text
   * @returns {boolean}
   */
  function isUtteranceLikelyComplete(text) {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (!trimmed) {
      return false;
    }
    if (/[,;:\-]$|\.{2,}$/.test(trimmed)) {
      return false;
    }
    const words = trimmed.split(/\s+/).filter(Boolean);
    if (words.length < 3 && !trimmed.endsWith('?')) {
      return false;
    }
    if (words.length < 6 && !/[.?!]$/.test(trimmed)) {
      return false;
    }
    const lastToken = words[words.length - 1]
      .toLowerCase()
      .replace(/^[("'“‘]+|[)"'”’.,?!]+$/g, '');
    if (INCOMPLETE_TRAILING_WORDS.has(lastToken)) {
      return false;
    }
    return true;
  }

  /**
   * Return grace delay (ms) before Auto-reply fires after SpeechEnd.
   * Complete sentences trigger quickly; incomplete fragments wait for continuation.
   * @param {string} text
   * @returns {number}
   */
  function getAutoReplyDelayMs(text) {
    return isUtteranceLikelyComplete(text) ? 450 : 1600;
  }

  return {
    INCOMPLETE_TRAILING_WORDS,
    mergeTranscriptFragments,
    isUtteranceLikelyComplete,
    getAutoReplyDelayMs,
  };
});
