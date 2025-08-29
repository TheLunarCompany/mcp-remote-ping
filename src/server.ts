import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  isInitializeRequest,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import express from "express";
import { randomUUID } from "node:crypto";
import { createChildLogger } from "./logger.js";

const logger = createChildLogger("server");

const app = express();
app.use(express.json());

const transports: { [sessionId: string]: StreamableHTTPServerTransport } = {};

app.post("/mcp", async (req, res) => {
  logger.info("Received POST /mcp request");
  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  let transport: StreamableHTTPServerTransport;
  const clientInfo = req.body?.params?.clientInfo as
    | { name?: string; version?: string }
    | undefined;

  if (clientInfo) {
    logger.info(
      { clientInfo },
      `Client connected: ${clientInfo.name} v${clientInfo.version}`
    );
  }

  if (sessionId && transports[sessionId]) {
    transport = transports[sessionId];
  } else if (!sessionId && isInitializeRequest(req.body)) {
    transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (sessionId) => {
        transports[sessionId] = transport;
      },
    });

    const server = new Server(
      { name: "example-server", version: "1.0.0" },
      { capabilities: { tools: {} } }
    );

    server.setRequestHandler(ListToolsRequestSchema, async (_request) => {
      return { tools: [] };
    });

    await server.connect(transport).then(() => {
      logger.info(
        { sessionId: transport.sessionId },
        "Server connected to transport"
      );
    });
    const stopPing = setupPingMonitoring(server, transport, clientInfo);
    transport.onclose = () => {
      if (transport.sessionId) {
        delete transports[transport.sessionId];
      }
      stopPing();
    };
  } else {
    // Invalid request
    res.status(400).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Bad Request: No valid session ID provided",
      },
      id: null,
    });
    return;
  }

  // Handle the request
  await transport.handleRequest(req, res, req.body);
});

// Reusable handler for GET and DELETE requests
const handleSessionRequest = async (
  req: express.Request,
  res: express.Response
) => {
  logger.debug(`Received ${req.method} /mcp request`);
  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  if (!sessionId || !transports[sessionId]) {
    res.status(400).send("Invalid or missing session ID");
    return;
  }

  const transport = transports[sessionId];
  await transport.handleRequest(req, res);
};

// Handle GET requests for server-to-client notifications via SSE
app.get("/mcp", handleSessionRequest);

// Handle DELETE requests for session termination
app.delete("/mcp", handleSessionRequest);

app.listen(3000);
logger.info("🚀 MCP server listening on port 3000");

const PING_TIMEOUT_MS = 4000;
const PING_INTERVAL_MS = 5000;
const MAX_MISSED_PINGS = 3;

export function setupPingMonitoring(
  server: Server,
  transport: Transport,
  clientInfo?: { name?: string; version?: string }
): () => void {
  const pingLogger = createChildLogger("ping", {
    sessionId: transport.sessionId,
    client: clientInfo?.name || "unknown",
  });

  pingLogger.info("Starting ping monitoring");
  let missedPings = 0;

  const executePingWithTimeout = async (): Promise<boolean> => {
    const timeoutPromise = new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(false), PING_TIMEOUT_MS);
    });

    const pingPromise = server
      .ping()
      .then(() => true)
      .catch(() => false);

    pingLogger.info("Sending ping...");
    return Promise.race([pingPromise, timeoutPromise]);
  };

  let pingInProgress = false;

  const interval = setInterval(async (): Promise<void> => {
    if (pingInProgress) {
      pingLogger.debug("Ping already in progress, skipping this interval");
      return;
    }
    pingInProgress = true;
    const pong = await executePingWithTimeout().then((success) => {
      if (success) {
        pingLogger.debug("✓ Ping successful");
      } else {
        pingLogger.warn("✗ Ping failed or timed out");
      }
      return success;
    });

    if (!pong) {
      missedPings += 1;
      if (missedPings >= MAX_MISSED_PINGS) {
        pingLogger.error(
          `No pong received after ${MAX_MISSED_PINGS} attempts. Closing transport.`
        );
        await transport.close();
      }
    } else {
      missedPings = 0;
    }

    pingInProgress = false;
  }, PING_INTERVAL_MS);

  let stopped = false;
  return () => {
    if (stopped) {
      return;
    }
    pingLogger.info("Stopping ping monitoring");
    clearInterval(interval);
    stopped = true;
  };
}
