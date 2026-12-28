#define MyAppName "ExamGuard Windows Kiosk"
#define MyAppVersion "1.1.0"
#define PackageDir "..\\dist\\public\\downloads\\examguard-kiosk"
#define InstallerDir "..\\dist\\installer"

[Setup]
AppId={{A40D0A78-5E91-4A38-9A6A-3B1D6F84BCE1}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher=ExamGuard
DefaultDirName={autopf}\\ExamGuard\\Installer
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyMemo=yes
PrivilegesRequired=admin
OutputDir={#InstallerDir}
OutputBaseFilename=ExamGuard_Setup
SetupIconFile=..\\dist\\installer\\ExamGuard.ico
WizardImageFile=..\\dist\\installer\\ExamGuard-Wizard.bmp
WizardStyle=modern
WizardSizePercent=110
Compression=lzma2
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64
Uninstallable=no
CloseApplications=no
RestartIfNeededByRun=no
DisableWelcomePage=no
DisableFinishedPage=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
WelcomeLabel1=Welcome to [name]
WelcomeLabel2=This setup prepares this Windows device for secure ExamGuard exam sessions.%n%nYou will be asked for your ExamGuard server address and a one-time device enrollment token.
FinishedHeadingLabel=ExamGuard setup step completed
FinishedLabel=The kiosk agent has been installed and configured.%n%nNext, sign in to Windows using the dedicated ExamGuardStudent account and open the ExamGuard desktop shortcut.

[Files]
Source: "{#PackageDir}\\Install-ExamGuard-Kiosk.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PackageDir}\\ExamGuard-Kiosk-Preflight.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PackageDir}\\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PackageDir}\\INSTALLATION-GUIDE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PackageDir}\\logo.png"; DestDir: "{app}"; Flags: ignoreversion

[Run]
Filename: "{sys}\\WindowsPowerShell\\v1.0\\powershell.exe"; Parameters: "-NoLogo -NoProfile -ExecutionPolicy Bypass -File ""{app}\\Install-ExamGuard-Kiosk.ps1"""; StatusMsg: "Configuring ExamGuard. A secure PowerShell window will ask for your server details and one-time token..."; Flags: runascurrentuser waituntilterminated
