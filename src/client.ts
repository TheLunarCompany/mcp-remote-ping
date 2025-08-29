import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createChildLogger } from "./logger.js";

const logger = createChildLogger("client");

async function main() {
  const version = process.argv[2];

  if (!version) {
    logger.error("Error: mcp-remote version required");
    logger.error("Usage: npm run client <version>");
    logger.error("Example: npm run client 0.1.22");
    process.exit(1);
  }

  logger.info(`Starting MCP client via mcp-remote@${version}...`);

  const transport = new StdioClientTransport({
    command: "npx",
    args: [`mcp-remote@${version}`, "http://localhost:3000/mcp"],
  });

  const client = new Client(
    { name: "ping-test-client", version: "1.0.0" },
    { capabilities: {} }
  );

  try {
    logger.info("Connecting to server...");
    await client.connect(transport);
    logger.info("✓ Connected successfully!");

    logger.info("🟢 Client running. Press Ctrl+C to exit.");

    // Hang the process indefinitely
    await new Promise(() => {});
  } catch (error) {
    logger.error({ error }, "Connection error");
  } finally {
    await client.close();
    logger.info("Client closed.");
  }
}

main().catch((error) => logger.error({ error }, "Fatal error"));
