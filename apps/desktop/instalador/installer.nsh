; Lo que electron-builder no deja bien en Windows (electron-builder.yml → nsis.include).
; Para probarlo sin instalar nada: node tools/qa/compilar-instalador.mjs

; Los .orbit. La plantilla apunta el programa SIN comillas, y con un espacio en la
; ruta («Orbit Studio» lo tiene siempre) Windows ha de adivinar dónde acaba. Los
; textos los deja en un solo idioma, y no avisa al Explorador de que cambia el
; icono. Esto se ejecuta justo detrás de su registro y lo corrige.
!macro customInstall
  IntOp $0 $LANGUAGE & 0x3FF ; el idioma sin el país: 10 es español
  ${If} $0 = 10
    StrCpy $1 "Proyecto de Orbit Studio"
    StrCpy $2 "Abrir con Orbit Studio"
  ${Else}
    StrCpy $1 "Orbit Studio project"
    StrCpy $2 "Open with Orbit Studio"
  ${EndIf}
  WriteRegStr SHELL_CONTEXT "Software\Classes\Orbit Studio Project" "" "$1"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Orbit Studio Project\shell\open" "" "$2"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Orbit Studio Project\shell\open\command" "" '"$appExe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)' ; las asociaciones han cambiado
!macroend
