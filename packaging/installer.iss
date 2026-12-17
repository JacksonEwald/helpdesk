; Makes Helpdesk-<version>-setup.exe. Built by GitHub:
;   ISCC /DVersion=0.1.0 packaging\installer.iss
; It installs for one person, so it never needs an administrator password.

[Setup]
AppId={{00B01036-A3C3-41B0-AD84-D5A745815CE9}
AppName=Helpdesk
AppVersion={#Version}
AppVerName=Helpdesk {#Version}
AppPublisher=Jackson Ewald
AppPublisherURL=https://github.com/JacksonEwald/helpdesk
DefaultDirName={autopf}\Helpdesk
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=yes
LicenseFile=..\LICENSE
SetupIconFile=helpdesk.ico
UninstallDisplayIcon={app}\Helpdesk.exe
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
OutputDir=..\dist
OutputBaseFilename=Helpdesk-{#Version}-setup

[Tasks]
Name: desktopicon; Description: "Put a shortcut on the desktop"; Flags: unchecked

[InstallDelete]
; Old library files must not mix with the new ones. Your progress is never kept here.
Type: filesandordirs; Name: "{app}\_internal"

[Files]
Source: "..\dist\Helpdesk\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Helpdesk"; Filename: "{app}\Helpdesk.exe"
Name: "{autodesktop}\Helpdesk"; Filename: "{app}\Helpdesk.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Helpdesk.exe"; Description: "Open Helpdesk"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Helpdesk.exe"; Flags: nowait; Check: IsUpdate

[Code]
function IsUpdate: Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), '/UPDATE') = 0 then
      Result := True;
end;

function InitializeSetup: Boolean;
begin
  // Helpdesk starts this and then closes. Give it a moment to finish.
  if IsUpdate then
    Sleep(3000);
  Result := True;
end;
