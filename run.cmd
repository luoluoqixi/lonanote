@echo off
app_scripts --app-scripts "%~dp0app_scripts.toml" run %*
exit /b %errorlevel%
