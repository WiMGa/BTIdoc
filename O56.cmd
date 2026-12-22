@echo off
title CCL O56 (Opus 5.6)
if exist "%USERPROFILE%\deck-tube-tracker" (cd /d "%USERPROFILE%\deck-tube-tracker") else (cd /d "%USERPROFILE%\source\repos\BTIdoc")
set "CLAUDE_CODE_MAX_OUTPUT_TOKENS=64000"
rem keep background runs (synthesis, training) alive on low RAM while idle - 25.10.2026, #3239
set "CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1"
"%USERPROFILE%\.local\bin\claude.exe" --model "claude-opus-5-6" --effort high --append-system-prompt-file "%USERPROFILE%\source\repos\BTIdoc\O56.md" %*
