@echo off
rem StrawVerse command line for cmd and PowerShell: waits for the app and shows its output.
"%~dp0strawverse.exe" --cli -- %*
exit /b %ERRORLEVEL%
