/**
 * Circuit breaker for Redis dependency.
 *
 * States:
 *  - closed:   Redis is healthy, requests pass through.
 *  - open:     Redis has failed N times consecutively; requests are short-circuited.
 *  - half-open: After cooldown, one trial request is allowed to test recovery.
 *
 * When the breaker is open and FAIL_MODE=closed, /check returns 503.
 * When FAIL_MODE=open (default), requests are allowed even when Redis is down.
 */
class CircuitBreaker {
  constructor({
    threshold = parseInt(process.env.CIRCUIT_BREAKER_THRESHOLD || '5', 10),
    cooldownMs = parseInt(process.env.CIRCUIT_BREAKER_COOLDOWN_MS || '30000', 10),
  } = {}) {
    this.threshold = threshold;
    this.cooldownMs = cooldownMs;
    this.failures = 0;
    this.state = 'closed'; // 'closed' | 'open' | 'half-open'
    this.lastFailureTime = null;
  }

  recordSuccess() {
    this.failures = 0;
    this.state = 'closed';
  }

  recordFailure() {
    this.failures++;
    this.lastFailureTime = Date.now();
    if (this.failures >= this.threshold) {
      this.state = 'open';
    }
  }

  canExecute() {
    if (this.state === 'closed') return true;
    if (this.state === 'open') {
      if (Date.now() - this.lastFailureTime >= this.cooldownMs) {
        this.state = 'half-open';
        return true;
      }
      return false;
    }
    // half-open: allow one trial request
    return true;
  }
}

const redisCircuitBreaker = new CircuitBreaker();

module.exports = { CircuitBreaker, redisCircuitBreaker };
