"""Independent stdio integration test using the Python MCP SDK."""
import asyncio
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def smoke():
    params = StdioServerParameters(command="node", args=[str(Path(__file__).with_name("mcp.js"))])
    async with stdio_client(params) as (reader, writer):
        async with ClientSession(reader, writer) as client:
            init = await client.initialize()
            assert init.serverInfo.name == "valkyrie-ai"
            await client.send_ping()
            listing = await client.list_tools()
            assert len(listing.tools) == 5
            assert all(t.annotations.readOnlyHint for t in listing.tools)
            cases = (await client.call_tool("list_scenarios", {})).structuredContent["scenarios"]
            for case in cases:
                for tool in ["inspect_incident", "simulate_recovery", "traffic_limits", "forecast_failure"]:
                    r = await client.call_tool(tool, {"scenario": case})
                    assert not r.isError and r.structuredContent["scenario"] == case
            print(f"{init.protocolVersion}: {len(cases)} scenarios, 5 tools, 21 calls passed")


if __name__ == "__main__":
    asyncio.run(smoke())
