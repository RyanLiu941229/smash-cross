@echo off
cd /d "%~dp0"
python serve.py 8174 --lan --no-browser
pause
