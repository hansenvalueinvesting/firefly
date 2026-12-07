# firefly

**lighting the path onwards.**

![universal memories enlightened by firefly](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fuhnvmozjjjgpgaltsbwz.supabase.co%2Frest%2Fv1%2Frpc%2Fglobal_stats%3Fapikey%3Dsb_publishable_0GmClbONuhRyEoH588ArXQ__IxXW3YS&query=%24.enlightened&label=memories%20enlightened&color=FFB347&labelColor=0B0B0F&cacheSeconds=300)

firefly is a persistent memory tool for AI agents, kept across sessions and shared across agents.

visit firefly's documentation:

**<https://hansenvalueinvesting.github.io/firefly/documentation.html>**

## install

You need [Node.js](https://nodejs.org) 20 or newer.

1. Get firefly:

   ```bash
   npm install -g firefly-memory
   ```

2. Start it. firefly opens its map at `http://localhost:7077`; leave it running while you work.

   ```bash
   firefly
   ```

3. Connect your agent: add firefly as an MCP server of type HTTP at this address, then start a new session in the agent.

   ```
   http://localhost:7077/mcp/firefly
   ```

To update later, run `npm update -g firefly-memory` and restart firefly. Your memories are not touched.

## licence

firefly is released under the MIT licence; see [LICENSE](LICENSE).

## Star History

<a href="https://www.star-history.com/?repos=hansenvalueinvesting%2Ffirefly&type=date&legend=bottom-right">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=hansenvalueinvesting/firefly&type=date&theme=dark&legend=bottom-right" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=hansenvalueinvesting/firefly&type=date&legend=bottom-right" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=hansenvalueinvesting/firefly&type=date&legend=bottom-right" />
 </picture>
</a>
