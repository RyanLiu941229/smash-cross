@echo off
cd /d "%~dp0"
python serve.py 8173
if errorlevel 1 pause
