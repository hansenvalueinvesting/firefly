/**
 * Connecting an agent to firefly. The steps are the same for every agent:
 * add an HTTP MCP server at firefly's address.
 */

export interface ConnectInfo {
  mcpUrl: string;
  /** The config block most MCP agents accept. */
  json: string;
}

export function connectInfo(mcpUrl: string): ConnectInfo {
  return {
    mcpUrl,
    json: JSON.stringify({ mcpServers: { firefly: { type: "http", url: mcpUrl } } }, null, 2),
  };
}
