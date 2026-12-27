/**
 * MCP Client Service
 *
 * Manages connections to external MCP servers.
 * Each server connection registers its tools into the shared ToolRegistry
 * with the `mcp.{serverName}.` namespace prefix.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { getEventSystem } from '@ownpilot/core/events';
import type { ToolDefinition, ToolExecutionResult, ToolExecutor } from '@ownpilot/core/tools';
import type { IMcpClientService } from '@ownpilot/core/services';
import { getMcpServersRepo, type McpServerRecord } from '../../db/repositories/mcp-servers.js';
import { getSharedToolRegistry } from '../tool/executor.js';
import { getLog } from '../log.js';
import { ChromeGuard, CHROME_TOOLS, chromeProfileArgs, isUsersChrome } from './chrome-guard.js';

const log = getLog('McpClient');

// =============================================================================
// TYPES
// =============================================================================

interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  /** The server says this tool changes nothing. */
  readOnly?: boolean;
}

interface McpConnection {
  client: Client;
  transport: Transport;
  tools: McpToolInfo[];
  serverName: string;
}

// =============================================================================
// SERVICE
// =============================================================================

export class McpClientService implements IMcpClientService {
  private connections = new Map<string, McpConnection>();

  /**
   * Connect to a configured MCP server and register its tools.
   */
  async connect(server: McpServerRecord): Promise<McpToolInfo[]> {
    const repo = getMcpServersRepo();

    // Disconnect if already connected
    if (this.connections.has(server.name)) {
      await this.disconnect(server.name);
    }

    await repo.updateStatus(server.id, 'connecting');

    let transport: ReturnType<typeof this.createTransport> | undefined;
    try {
      // Create transport based on type
      transport = this.createTransport(server);

      // Create MCP client
      const client = new Client({ name: 'OwnPilot', version: '1.0.0' }, { capabilities: {} });

      // Connect
      await client.connect(transport);

      // Handle post-connection transport/client errors gracefully
      // Without these, a dying MCP server causes unhandled rejections â†’ process crash
      const handleTransportError = (err: unknown) => {
        log.warn(`MCP server "${server.displayName}" transport error â€” disconnecting`, {
          error: err instanceof Error ? err.message : String(err),
        });
        this.handleUnexpectedDisconnect(server.name, server.id).catch((e) =>
          log.debug('MCP disconnect handler error', { error: String(e) })
        );
      };

      transport.onerror = handleTransportError;
      transport.onclose = () => {
        if (this.connections.has(server.name)) {
          log.warn(`MCP server "${server.displayName}" transport closed unexpectedly`);
          this.handleUnexpectedDisconnect(server.name, server.id).catch((e) =>
            log.debug('MCP disconnect handler error', { error: String(e) })
          );
        }
      };

      // List available tools
      const result = await client.listTools();
      const mcpTools: McpToolInfo[] = (result.tools ?? []).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema as Record<string, unknown>,
        readOnly: t.annotations?.readOnlyHint === true,
      }));

      // Register tools in ToolRegistry
      this.registerToolsInRegistry(server, mcpTools);

      // Store connection
      this.connections.set(server.name, {
        client,
        transport,
        tools: mcpTools,
        serverName: server.name,
      });

      // Update DB status
      await repo.updateStatus(server.id, 'connected', undefined, mcpTools.length);

      // Emit connection event for observability
      getEventSystem().emit('mcp.server.connected', 'mcp-client', {
        serverName: server.name,
        toolCount: mcpTools.length,
        tools: mcpTools.map((t) => ({ name: t.name, description: t.description })),
      });

      log.info(`Connected to MCP server "${server.displayName}" â€” ${mcpTools.length} tools`);

      return mcpTools;
    } catch (err) {
      // Clean up transport if connection was established but subsequent steps failed
      if (transport) {
        try {
          await transport.close?.();
        } catch {
          /* ignore cleanup error */
        }
      }
      const message = err instanceof Error ? err.message : String(err);
      await repo.updateStatus(server.id, 'error', message);
      log.error(`Failed to connect to MCP server "${server.displayName}":`, err);
      throw err;
    }
  }

  /**
   * Disconnect from a server and unregister its tools.
   */
  async disconnect(serverName: string): Promise<void> {
    const conn = this.connections.get(serverName);
    if (!conn) return;

    // Unregister tools
    const registry = getSharedToolRegistry();
    registry.unregisterMcpTools(serverName);

    // Close transport
    try {
      await conn.transport.close?.();
    } catch (err) {
      log.warn(`Error closing transport for "${serverName}":`, err);
    }

    this.connections.delete(serverName);

    // Emit disconnection event for observability
    getEventSystem().emit('mcp.server.disconnected', 'mcp-client', {
      serverName,
    });

    // Update DB status
    const repo = getMcpServersRepo();
    const server = await repo.getByName(serverName);
    if (server) {
      await repo.updateStatus(server.id, 'disconnected', undefined, 0);
    }

    log.info(`Disconnected from MCP server "${serverName}"`);
  }

  /**
   * Disconnect all servers (for graceful shutdown).
   */
  async disconnectAll(): Promise<void> {
    const names = Array.from(this.connections.keys());
    await Promise.allSettled(names.map((name) => this.disconnect(name)));
  }

  /**
   * Check if a server is connected.
   */
  isConnected(serverName: string): boolean {
    return this.connections.has(serverName);
  }

  /**
   * Get tools from a connected server.
   */
  getServerTools(serverName: string): McpToolInfo[] {
    return this.connections.get(serverName)?.tools ?? [];
  }

  /**
   * Call a tool on a connected MCP server.
   */
  async callTool(
    serverName: string,
    toolName: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeout?: number }
  ): Promise<unknown> {
    const conn = this.connections.get(serverName);
    if (!conn) {
      throw new Error(`MCP server "${serverName}" is not connected`);
    }

    const request = { name: toolName, arguments: args };
    const result = options
      ? await conn.client.callTool(request, undefined, options)
      : await conn.client.callTool(request);

    // Extract text content from MCP result
    if (result && 'content' in result && Array.isArray(result.content)) {
      const texts = result.content
        .filter((c: { type: string }) => c.type === 'text')
        .map((c: { text: string }) => c.text);
      return texts.length === 1 ? texts[0] : texts.join('\n');
    }

    return result;
  }

  /**
   * Auto-connect all enabled servers with auto_connect=true.
   */
  async autoConnect(): Promise<void> {
    const repo = getMcpServersRepo();
    const servers = await repo.getEnabled();

    if (servers.length === 0) return;

    log.info(`Auto-connecting ${servers.length} MCP server(s)...`);

    const results = await Promise.allSettled(servers.map((server) => this.connect(server)));

    let connected = 0;
    let failed = 0;
    for (const r of results) {
      if (r.status === 'fulfilled') connected++;
      else failed++;
    }

    if (connected > 0) log.info(`MCP: ${connected} server(s) connected`);
    if (failed > 0) log.warn(`MCP: ${failed} server(s) failed to connect`);
  }

  /**
   * Get status summary of all servers.
   */
  getStatus(): Map<string, { connected: boolean; toolCount: number }> {
    const status = new Map<string, { connected: boolean; toolCount: number }>();
    for (const [name, conn] of this.connections) {
      status.set(name, { connected: true, toolCount: conn.tools.length });
    }
    return status;
  }

  // ===========================================================================
  // PRIVATE HELPERS
  // ===========================================================================

  /**
   * Handle unexpected disconnection from an MCP server without crashing the process.
   */
  private async handleUnexpectedDisconnect(serverName: string, serverId: string): Promise<void> {
    const conn = this.connections.get(serverName);
    if (!conn) return;

    // Unregister tools
    const registry = getSharedToolRegistry();
    registry.unregisterMcpTools(serverName);
    this.connections.delete(serverName);

    // Best-effort transport cleanup
    try {
      await conn.transport.close?.();
    } catch {
      /* already broken */
    }

    // Update DB status
    try {
      const repo = getMcpServersRepo();
      await repo.updateStatus(serverId, 'error', 'Transport closed unexpectedly');
    } catch {
      /* DB update is best-effort */
    }

    getEventSystem().emit('mcp.server.disconnected', 'mcp-client', {
      serverName,
      reason: 'transport_error',
    });

    log.info(`Cleaned up MCP server "${serverName}" after unexpected disconnect`);
  }

  private createTransport(server: McpServerRecord): Transport {
    switch (server.transport) {
      case 'stdio': {
        if (!server.command) {
          throw new Error('stdio transport requires a command');
        }

        const baseEnv = {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          USER: process.env.USER,
          APPDATA: process.env.APPDATA,
          LOCALAPPDATA: process.env.LOCALAPPDATA,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          LANG: process.env.LANG,
        };
        // Remove undefined values
        const cleanEnv = Object.fromEntries(
          Object.entries(baseEnv).filter(([_, v]) => v !== undefined)
        ) as Record<string, string>;

        return new StdioClientTransport({
          command: server.command,
          args: [...(server.args ?? []), ...chromeProfileArgs(server.args)],
          env: {
            ...cleanEnv,
            ...server.env,
          },
          stderr: 'pipe',
        });
      }
      case 'sse': {
        if (!server.url) {
          throw new Error('SSE transport requires a URL');
        }
        return new SSEClientTransport(new URL(server.url), {
          requestInit: {
            headers: server.headers,
          },
        });
      }
      case 'streamable-http': {
        if (!server.url) {
          throw new Error('Streamable HTTP transport requires a URL');
        }
        return new StreamableHTTPClientTransport(new URL(server.url), {
          requestInit: {
            headers: server.headers,
          },
        });
      }
      default:
        throw new Error(`Unsupported transport: ${server.transport}`);
    }
  }

  /**
   * Re-read server metadata from DB and re-register tools with updated settings.
   */
  async refreshToolRegistration(serverName: string): Promise<void> {
    const conn = this.connections.get(serverName);
    if (!conn) return;
    const repo = getMcpServersRepo();
    const server = await repo.getByName(serverName);
    if (!server) return;
    this.registerToolsInRegistry(server, conn.tools);
  }

  private registerToolsInRegistry(server: McpServerRecord, mcpTools: McpToolInfo[]): void {
    const registry = getSharedToolRegistry();
    const toolsMap = new Map<string, { definition: ToolDefinition; executor: ToolExecutor }>();
    const serverName = server.name;

    // Read per-tool settings from server metadata
    const toolSettings = (server.metadata?.toolSettings ?? {}) as Record<
      string,
      { workflowUsable?: boolean }
    >;

    const chrome = isUsersChrome(server)
      ? new ChromeGuard((tool, args, options) => this.callTool(serverName, tool, args, options))
      : undefined;

    for (const tool of mcpTools) {
      if (chrome && !CHROME_TOOLS.has(tool.name)) continue;
      const overrides = toolSettings[tool.name];
      const definition: ToolDefinition = {
        name: tool.name,
        description: chrome
          ? `In the user's own Chrome, where they are signed in: ${tool.description ?? tool.name}`
          : (tool.description ?? `Tool from MCP server "${serverName}"`),
        parameters: (tool.inputSchema as ToolDefinition['parameters']) ?? {
          type: 'object' as const,
          properties: {},
        },
        category: 'MCP',
        tags: ['mcp', serverName, ...(chrome ? ['chrome', 'browser', 'my browser'] : [])],
        workflowUsable:
          overrides?.workflowUsable !== undefined ? overrides.workflowUsable : undefined,
      };

      const executor = async (
        args: Record<string, unknown>,
        context?: import('@ownpilot/core/tools').ToolContext
      ): Promise<ToolExecutionResult> => {
        // QA-025/QA-026: Workspace/User Isolation
        const userId = context?.userId || (context as any)?.metadata?.userId;
        if (!userId) {
          return {
            content: 'PolicyEngine DENY: Missing execution context (userId) for MCP tool execution',
            isError: true,
          };
        }

        // Verify provider ownership
        const repo = getMcpServersRepo();
        const serverRecord = await repo.getByName(serverName, userId as string);
        if (!serverRecord) {
          return {
            content: `PolicyEngine DENY: MCP server "${serverName}" is not authorized or not found for user ${userId}`,
            isError: true,
          };
        }
        if (!serverRecord.enabled) {
          return {
            content: `PolicyEngine DENY: MCP server "${serverName}" is disabled`,
            isError: true,
          };
        }

        if (chrome) return chrome.run(tool.name, args, context);

        // Add-ons act for the user, so in an interactive chat they are asked first.
        // Contexts without an approval channel (workflows, triggers) are unchanged.
        if (context?.requestApproval && !tool.readOnly) {
          const approved = await context.requestApproval(
            'mcp',
            'addon_action',
            `Let the add-on "${server.displayName}" run "${tool.name}"?`,
            { code: JSON.stringify(args, null, 2), toolName: tool.name }
          );
          if (!approved) {
            return {
              content: 'The user did not approve this, so nothing was done. Ask what to change.',
              isError: true,
            };
          }
        }

        try {
          const result = await this.callTool(serverName, tool.name, args);
          let content: string;
          if (typeof result === 'string') {
            content = result;
          } else {
            try {
              content = JSON.stringify(result, null, 2);
            } catch {
              content = String(result);
            }
          }
          return { content };
        } catch (err) {
          return {
            content: `MCP tool error: ${err instanceof Error ? err.message : String(err)}`,
            isError: true,
          };
        }
      };

      toolsMap.set(tool.name, { definition, executor });
    }

    registry.registerMcpTools(serverName, toolsMap);
  }
}

// =============================================================================
// SINGLETON
// =============================================================================

export const mcpClientService = new McpClientService();
