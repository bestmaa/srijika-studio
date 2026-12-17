@echo off
setlocal

set "PLUGIN_ROOT=%~dp0.."
set "ENTRY_POINT=%PLUGIN_ROOT%\scripts\run-mcp.mjs"

if not exist "%ENTRY_POINT%" (
  >&2 echo Srijika Studio MCP bundle is missing. Rebuild the plugin package.
  exit /b 1
)

if defined SRIJIKA_STUDIO_MCP_NODE goto launch

where node.exe >nul 2>&1
if not errorlevel 1 (
  set "SRIJIKA_STUDIO_MCP_NODE=node.exe"
  goto launch
)

if defined ProgramFiles if exist "%ProgramFiles%\nodejs\node.exe" set "SRIJIKA_STUDIO_MCP_NODE=%ProgramFiles%\nodejs\node.exe"
if defined SRIJIKA_STUDIO_MCP_NODE goto launch
if defined LOCALAPPDATA if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "SRIJIKA_STUDIO_MCP_NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if defined SRIJIKA_STUDIO_MCP_NODE goto launch

>&2 echo Install Node.js 22 or set SRIJIKA_STUDIO_MCP_NODE to the absolute path to node.exe.
exit /b 1

:launch
"%SRIJIKA_STUDIO_MCP_NODE%" "%ENTRY_POINT%"
exit /b %errorlevel%
