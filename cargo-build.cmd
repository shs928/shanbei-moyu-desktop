@echo off
rem Cargo debug build: loads the VS Build Tools environment so cargo finds the real
rem MSVC link.exe (Git Bash's coreutils link.exe otherwise shadows it).
rem VS location is auto-detected via vswhere; falls back to the default path.
setlocal
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "VCVARS=%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if exist "%VSWHERE%" (
  for /f "usebackq tokens=*" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2^>nul`) do set "VCVARS=%%i\VC\Auxiliary\Build\vcvars64.bat"
)
call "%VCVARS%" >nul
set PATH=%USERPROFILE%\.cargo\bin;%PATH%
cd /d "%~dp0src-tauri"
cargo build %*
