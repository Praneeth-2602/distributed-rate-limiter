const { EventEmitter } = require('events');

const checkEvents = new EventEmitter();

// Cap listeners so a burst of WebSocket clients doesn't trigger warnings.
checkEvents.setMaxListeners(100);

/**
 * Publish a rate-limit check event to any subscribers (e.g. WebSocket clients).
 * Fire-and-forget: errors here are swallowed by callers so the hot path is never blocked.
 *
 * @param {object} event - Check event payload.
 * @param {string} event.tenantId - Tenant UUID.
 * @param {string} event.tenantPlan - Tenant plan (free/pro/enterprise).
 * @param {string} event.identifier - End-user identifier (IP, userId, etc.).
 * @param {string} event.endpoint - Protected endpoint (e.g. "POST /api/checkout").
 * @param {string} event.algorithm - Rate limit algorithm used.
 * @param {number} event.limit - Request limit for the window.
 * @param {number} event.windowMs - Window size in milliseconds.
 * @param {boolean} event.allowed - Whether the request was allowed.
 * @param {number} event.remaining - Remaining requests in the window.
 * @param {number} event.retryAfterMs - Milliseconds until next request allowed.
 * @param {string} [event.reason] - Denial reason (e.g. 'tenant_inactive').
 * @param {number} event.timestamp - Epoch milliseconds when the check occurred.
 */
function emitCheckEvent(event) {
  checkEvents.emit('check', event);
}

function getEmitter() {
  return checkEvents;
}

module.exports = { emitCheckEvent, getEmitter };
