const { WebSocketServer, WebSocket } = require('ws');
const { getEmitter } = require('../services/checkEvents');
const logger = require('../utils/logger');

let wss;
const clients = new Set();

/**
 * Attach a WebSocket server to the given HTTP server and subscribe to check events.
 * Every rate-limit check event is broadcast as JSON to all connected clients.
 *
 * @param {http.Server} server - The HTTP server instance (from http.createServer(app)).
 * @returns {WebSocketServer} The WebSocket server instance.
 */
function setupWebSocketServer(server) {
  wss = new WebSocketServer({ server, path: '/ws' });

  // Subscribe to check events and broadcast to all connected WebSocket clients.
  const emitter = getEmitter();
  emitter.on('check', (event) => {
    const payload = JSON.stringify(event);
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  });

  wss.on('connection', (ws, req) => {
    clients.add(ws);
    logger.debug('WebSocket client connected', { clientCount: clients.size });

    ws.on('close', () => {
      clients.delete(ws);
      logger.debug('WebSocket client disconnected', { clientCount: clients.size });
    });

    ws.on('error', (err) => {
      logger.warn('WebSocket client error', { err: err.message });
      clients.delete(ws);
    });

    // Welcome message so the client knows the connection is established.
    ws.send(
      JSON.stringify({ type: 'connected', clientCount: clients.size, ts: Date.now() })
    );
  });

  wss.on('error', (err) => {
    logger.error('WebSocket server error', { err });
  });

  return wss;
}

/**
 * Close all client connections and shut down the WebSocket server.
 */
function closeWebSocketServer() {
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.close();
    }
  }
  clients.clear();
  if (wss) {
    wss.close();
    wss = null;
  }
}

module.exports = { setupWebSocketServer, closeWebSocketServer };
