Unicode true
!include "MUI2.nsh"

Name "Bubble Todo 0.4.2"
OutFile "BubbleTodo-0.4.2-x64-setup.exe"
InstallDir "$LOCALAPPDATA\BubbleTodo"
InstallDirRegKey HKCU "Software\BubbleTodo" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ICON "..\src-tauri\icons\icon.ico"
!define MUI_UNICON "..\src-tauri\icons\icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\bubble-todo.exe"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 Bubble Todo"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Section "Bubble Todo Core & MCP" SecMain
  SetOutPath "$INSTDIR"
  File "..\releases\bubble-todo.exe"
  File "..\releases\bubble-todo-mcp.exe"

  WriteRegStr HKCU "Software\BubbleTodo" "InstallDir" "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateDirectory "$SMPROGRAMS\Bubble Todo"
  CreateShortcut "$SMPROGRAMS\Bubble Todo\Bubble Todo.lnk" "$INSTDIR\bubble-todo.exe"
  CreateShortcut "$SMPROGRAMS\Bubble Todo\Uninstall Bubble Todo.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\Bubble Todo.lnk" "$INSTDIR\bubble-todo.exe"

  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BubbleTodo" "DisplayName" "Bubble Todo (多栏便签)"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BubbleTodo" "DisplayVersion" "0.3.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BubbleTodo" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BubbleTodo" "InstallLocation" "$INSTDIR"
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Bubble Todo.lnk"
  Delete "$SMPROGRAMS\Bubble Todo\Bubble Todo.lnk"
  Delete "$SMPROGRAMS\Bubble Todo\Uninstall Bubble Todo.lnk"
  RMDir "$SMPROGRAMS\Bubble Todo"
  Delete "$INSTDIR\bubble-todo.exe"
  Delete "$INSTDIR\bubble-todo-mcp.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "BubbleTodo"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BubbleTodo"
  DeleteRegKey HKCU "Software\BubbleTodo"
SectionEnd
