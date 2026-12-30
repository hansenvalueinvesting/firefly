# firefly

**lighting the path onwards.**

![downloads of the app, including updates](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fhansenvalueinvesting%2Ffirefly%2Fbadges%2Fdownloads.json&query=%24.downloads&label=downloads%20%28incl.%20updates%29&color=7CFFB2&labelColor=0B0B0F&cacheSeconds=3600)
![downloads of the old npm package](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fapi.npmjs.org%2Fdownloads%2Fpoint%2F2026-12-01%3A2028-05-31%2Ffirefly-memory&query=%24.downloads&label=npm%20downloads&color=FFB347&labelColor=0B0B0F&cacheSeconds=3600)

![memories remembered by all fireflies](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fuhnvmozjjjgpgaltsbwz.supabase.co%2Frest%2Fv1%2Frpc%2Fglobal_stats%3Fapikey%3Dsb_publishable_0GmClbONuhRyEoH588ArXQ__IxXW3YS&query=%24.remembered&label=memories%20remembered&color=7CFFB2&labelColor=0B0B0F&cacheSeconds=300)
![memories enlightened by all fireflies](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fuhnvmozjjjgpgaltsbwz.supabase.co%2Frest%2Fv1%2Frpc%2Fglobal_stats%3Fapikey%3Dsb_publishable_0GmClbONuhRyEoH588ArXQ__IxXW3YS&query=%24.enlightened&label=memories%20enlightened&color=FFB347&labelColor=0B0B0F&cacheSeconds=300)
![memories forgotten by all fireflies](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fuhnvmozjjjgpgaltsbwz.supabase.co%2Frest%2Fv1%2Frpc%2Fglobal_stats%3Fapikey%3Dsb_publishable_0GmClbONuhRyEoH588ArXQ__IxXW3YS&query=%24.forgotten&label=memories%20forgotten&color=FF8F8F&labelColor=0B0B0F&cacheSeconds=300)
![dreams by all fireflies](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fuhnvmozjjjgpgaltsbwz.supabase.co%2Frest%2Fv1%2Frpc%2Fglobal_stats%3Fapikey%3Dsb_publishable_0GmClbONuhRyEoH588ArXQ__IxXW3YS&query=%24.dreams&label=dreams&color=A8B4FF&labelColor=0B0B0F&cacheSeconds=300)

among all fireflies to date.

firefly is a persistent memory tool for AI agents, kept across sessions and shared across agents.

visit firefly's documentation:

**<https://hansenvalueinvesting.github.io/firefly/documentation.html>**

## install

firefly is an app for Macs with Apple silicon (macOS 13.5 or newer), Windows 10 and 11, and Linux (Ubuntu 22.04 or as recent), both on x64 processors.

1. Download firefly:
   - [Mac](https://github.com/hansenvalueinvesting/firefly/releases/latest/download/firefly.dmg): open the download and drag firefly onto Applications.
   - [Windows](https://github.com/hansenvalueinvesting/firefly/releases/latest/download/firefly-setup.exe): open the download and follow the installer.
   - [Linux](https://github.com/hansenvalueinvesting/firefly/releases/latest/download/firefly.AppImage): allow it to run with `chmod +x firefly.AppImage`.

2. Open it. The first time, a Mac says it could not check firefly: choose Done, open System Settings, then Privacy & Security, and choose Open Anyway beside firefly. Windows may say it protected your PC: choose More info, then Run anyway.

3. Connect your agent: add firefly as an MCP server of type HTTP at this address, for all your projects, then start a new session in the agent.

   ```
   http://localhost:7077/mcp/firefly
   ```

When there is a new version, an Update button appears in firefly's window. Your memories are not touched.

## licence

Copyright (C) 2026 Hansen Zheng.

firefly is released under the GNU Affero General Public License, version 3 (AGPL-3.0); see [LICENSE](LICENSE). You are free to use and share it.
