Var newStartMenuLink
Var oldStartMenuLink
Var newDesktopLink
Var oldDesktopLink
Var oldShortcutName
Var oldMenuDirectory

!include "common.nsh"
!include "MUI2.nsh"
!include "multiUser.nsh"
!include "${BUILD_RESOURCES_DIR}\allowOnlyOneInstallerInstance.nsh"

!ifmacrodef customUnInstallSection
  !define MUI_COMPONENTSPAGE_NODESC
  !insertmacro MUI_UNPAGE_COMPONENTS
!endif

!ifdef INSTALL_MODE_PER_ALL_USERS
  RequestExecutionLevel admin
!else
  RequestExecutionLevel user
!endif

Var appExe
Var launchLink
ShowUninstDetails nevershow

!ifdef ONE_CLICK
  !include "oneClick.nsh"
!else
  !include "assistedInstaller.nsh"
!endif

# Uninstall UI (needed because we WriteUninstaller at install time instead of embedding a prebuilt stub)
!ifndef removeDefaultUninstallWelcomePage
  !ifmacrodef customUnWelcomePage
    !insertmacro customUnWelcomePage
  !else
    !insertmacro MUI_UNPAGE_WELCOME
  !endif
!endif
!insertmacro MUI_UNPAGE_INSTFILES
!ifmacrodef customUninstallPage
  !insertmacro customUninstallPage
!endif

!insertmacro addLangs

!ifmacrodef customHeader
  !insertmacro customHeader
!endif

Function .onInit
  Call setInstallSectionSpaceRequired

  SetOutPath $INSTDIR
  ${LogSet} on

  !ifmacrodef preInit
    !insertmacro preInit
  !endif

  !ifdef DISPLAY_LANG_SELECTOR
    !insertmacro MUI_LANGDLL_DISPLAY
  !endif

  !insertmacro check64BitAndSetRegView

  !ifdef ONE_CLICK
    !insertmacro ALLOW_ONLY_ONE_INSTALLER_INSTANCE
  !else
    ${IfNot} ${UAC_IsInnerInstance}
      !insertmacro ALLOW_ONLY_ONE_INSTALLER_INSTANCE
    ${EndIf}
  !endif

  !insertmacro initMultiUser

  !ifmacrodef customInit
    !insertmacro customInit
  !endif

  !ifmacrodef addLicenseFiles
    InitPluginsDir
    !insertmacro addLicenseFiles
  !endif
FunctionEnd

!include "installUtil.nsh"

Section "install" INSTALL_SECTION_ID
  !ifndef INSTALL_MODE_PER_ALL_USERS
    !ifndef ONE_CLICK
        ${if} $hasPerMachineInstallation == "1"
        ${andIf} ${Silent}
          ${ifNot} ${UAC_IsAdmin}
            ShowWindow $HWNDPARENT ${SW_HIDE}
            !insertmacro UAC_RunElevated
            ${Switch} $0
              ${Case} 0
                ${Break}
              ${Case} 1223 ;user aborted
                ${Break}
              ${Default}
                MessageBox mb_IconStop|mb_TopMost|mb_SetForeground "Unable to elevate, error $0"
                ${Break}
            ${EndSwitch}
            Quit
          ${else}
            !insertmacro setInstallModePerAllUsers
          ${endIf}
        ${endIf}
    !endif
  !endif
  !include "${BUILD_RESOURCES_DIR}\installSection.nsh"
SectionEnd

Function setInstallSectionSpaceRequired
  !insertmacro setSpaceRequired ${INSTALL_SECTION_ID}
FunctionEnd

# Minimal uninstall section (full uninstaller.nsh can't share CHECK_APP_RUNNING with install in one script)
Function un.onInit
  !insertmacro check64BitAndSetRegView
  !insertmacro initMultiUser
FunctionEnd

Section "un.Uninstall"
  SectionIn RO
  !insertmacro setLinkVars

  SetOutPath $TEMP
  RMDir /r $INSTDIR

  WinShell::UninstAppUserModelId "${APP_ID}"
  !ifndef DO_NOT_CREATE_DESKTOP_SHORTCUT
    WinShell::UninstShortcut "$oldDesktopLink"
    Delete "$oldDesktopLink"
  !endif
  !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT
    WinShell::UninstShortcut "$oldStartMenuLink"
    Delete "$oldStartMenuLink"
    ReadRegStr $R1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" MenuDirectory
    ${ifNot} $R1 == ""
      RMDir "$SMPROGRAMS\$R1"
    ${endIf}
  !endif

  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'

  DeleteRegKey SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}"
  !ifdef UNINSTALL_REGISTRY_KEY_2
    DeleteRegKey SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}"
  !endif
  DeleteRegKey SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}"
SectionEnd