; El instalador y el desinstalador (electron-builder.yml → nsis.include).
; Para probarlo sin instalar nada: node tools/qa/compilar-instalador.mjs
;
; NSIS descomprime, registra y pone los accesos. Lo demás es OrbitSetup.exe
; (ventana/): lo que se ve, y el motor que mueve y borra archivos. La ventana y NSIS
; se hablan con eventos de Windows con nombre: «Lista», «Adelante» y «Salir» los da
; la ventana; «Fin» y «Fallo», NSIS; «Abrir», la ventana al terminar. Si la ventana no
; puede abrirse, queda el asistente de siempre. Si no puede correr el motor, no se
; instala ni se quita nada: solo su 0 quiere decir «sigue».
;
; Con qué código acaba: 0 bien · 1 cancelado · 2 no se pudo · 3 la carpeta o la
; orden no valen · 5 Orbit seguía abierto · 6 la descarga llegó mal · 7 no cabe ·
; 8 quedó a medias y no se pudo volver atrás: lo arregla abrirlo otra vez ·
; 9 ya había otro instalando o quitando.
;
; electron-builder pone este archivo al principio de sus DOS compilaciones.

ManifestDPIAware true
AutoCloseWindow true
CRCCheck off ; el cuadrito «verifying installer» sale antes que nada; el paquete lo comprueba la ventana con SHA-512
!define ORBIT_UI "${PROJECT_DIR}\build\OrbitSetup.exe"

!ifdef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.orbitVentana
!else
  !define MUI_CUSTOMFUNCTION_GUIINIT orbitVentana
!endif

; ── Páginas: ninguna de NSIS salvo la que trabaja ─────────────────────────────
!macro customInstallMode ; solo esta persona, sin administrador
  StrCpy $isForceCurrentInstall "1"
!macroend
!macro customFinishPage
!macroend
!macro customUninstallPage ; se aplica a la página final, que va después
  !define MUI_PAGE_CUSTOMFUNCTION_PRE un.orbitSaltarPagina
!macroend
!macro customPageAfterChangeDir ; se aplica a la página que instala
  !define MUI_PAGE_CUSTOMFUNCTION_PRE orbitAntesDeInstalar
!macroend

; ── Piezas pequeñas ───────────────────────────────────────────────────────────
!macro ORBIT_EVENTO NOMBRE VAR
  System::Call 'kernel32::CreateEventW(p 0, i 1, i 0, w "Local\OrbitSetup$HWNDPARENT${NOMBRE}") p .s'
  Pop ${VAR}
!macroend
!macro ORBIT_ESPERA ASA MS SALIDA ; 0 = ya ocurrió
  System::Call 'kernel32::WaitForSingleObject(p ${ASA}, i ${MS}) i .s'
  Pop ${SALIDA}
!macroend
!macro ORBIT_AVISA VAR ; en silencio no hay ventana a la que avisar
  ${If} $orbitUi <> 0
    System::Call 'kernel32::SetEvent(p ${VAR})'
  ${EndIf}
!macroend
; Mientras se espera, el asistente escondido sigue contestando a Windows: si no,
; a los cinco segundos lo daría por colgado.
!macro ORBIT_RESPIRA
  System::Call 'user32::PeekMessageW(@, p 0, i 0, i 0, i 0)'
!macroend
; Un aviso de Windows, solo cuando no está la ventana. Con /S no sale: queda el código.
!macro ORBIT_DICE ES EN
  Push $9
  IntOp $9 $LANGUAGE & 0x3FF ; el idioma sin el país: 10 es español
  ${If} $orbitUi <> 0
    !insertmacro ORBIT_AVISA $orbitEvFallo
  ${ElseIf} $9 = 10
    MessageBox MB_OK|MB_ICONEXCLAMATION "${ES}" /SD IDOK
  ${Else}
    MessageBox MB_OK|MB_ICONEXCLAMATION "${EN}" /SD IDOK
  ${EndIf}
  Pop $9
!macroend
; No se puede seguir: se dice y se acaba, con su código.
!macro ORBIT_PARA CODIGO ES EN
  !insertmacro ORBIT_DICE "${ES}" "${EN}"
  SetErrorLevel ${CODIGO}
  Quit
!macroend
; «C:\x\Orbit Studio\» es la misma carpeta que sin la barra: con ella, comparar diría que cambió.
; La de «C:\» se queda, que sin barra es otra cosa.
!macro ORBIT_SIN_BARRA VAR
  ${Do}
    StrCpy $1 ${VAR} "" -1
    StrLen $0 ${VAR}
    ${If} $1 != "\"
    ${OrIf} $0 < 4
      ${Break}
    ${EndIf}
    StrCpy ${VAR} ${VAR} -1
  ${Loop}
!macroend
; Una orden al motor. En $0 queda su código; -1 si Windows no lo dejó correr.
!macro ORBIT_MOTOR ORDEN
  Push '${ORDEN}'
  !ifdef BUILD_UNINSTALLER
    Call un.orbitMotor
  !else
    Call orbitMotor
  !endif
!macroend
; El motor falló, o murió a mitad: se deshace. $0 solo es 0 si quedó lo que había; si no,
; se deja dicho para que la ventana no asegure lo contrario.
!macro ORBIT_DEVOLVER
  !insertmacro ORBIT_MOTOR '--devolver "$INSTDIR"'
  ${IfNot} ${FileExists} "$INSTDIR\.orbit-antes\*.*"
    StrCpy $0 0 ; sin ella no hay nada movido, aunque Windows no deje correr el motor
  ${EndIf}
  ${If} $0 <> 0
    WriteINIStr "$PLUGINSDIR\orbit.ini" "fin" "porque" "a medias"
  ${EndIf}
!macroend
; Instalar y quitar, de uno en uno. Se coge al empezar a trabajar y lo suelta Windows cuando
; este proceso acaba, muera como muera. Va antes de mirar nada: lo que se mire ya no cambia.
!macro ORBIT_TURNO
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\OrbitSetupEnMarcha") p .r0 ?e'
  Pop $1
  ${If} $0 = 0
  ${OrIf} $1 = 183 ; ya existía
    InitPluginsDir
    WriteINIStr "$PLUGINSDIR\orbit.ini" "fin" "porque" "otro"
    !insertmacro ORBIT_PARA 9 "Orbit se está instalando o quitando en otra ventana. Espera a que acabe y vuelve a probar: no se ha tocado nada." "Orbit is being installed or removed in another window. Wait for it to finish and try again: nothing was changed."
  ${EndIf}
!macroend
; Borrar los datos de la persona se pide en la ventana, grupo a grupo. La orden
; de electron-builder se llevaría la carpeta entera, grabaciones incluidas.
!macro ORBIT_SIN_BORRAR_DATOS
  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "--delete-app-data" $R1
  ${IfNot} ${Errors}
    !insertmacro ORBIT_DICE "Orbit no borra tus datos con esa orden. Desinstálalo desde Windows y elige ahí qué se queda." "Orbit doesn’t delete your data that way. Uninstall it from Windows and choose there what to keep."
    SetErrorLevel 3
    Quit
  ${EndIf}
  ClearErrors
!macroend

; Una segunda copia trae delante la primera. La plantilla traería el asistente,
; que está escondido, y parecería que no pasa nada.
!macro preInit
  !ifndef BUILD_UNINSTALLER
    ${IfNot} ${Silent}
      System::Call 'kernel32::OpenEventW(i 2, i 0, w "Local\OrbitSetupDelante") p .r0'
      ${If} $0 <> 0
        System::Call 'user32::AllowSetForegroundWindow(i -1)'
        System::Call 'kernel32::SetEvent(p r0)'
        Quit
      ${EndIf}
    ${EndIf}
  !endif
!macroend

; Lo elegido la primera vez, y dónde estaba Orbit.
!macro customInit
  !insertmacro ORBIT_SIN_BORRAR_DATOS
  !insertmacro ORBIT_SIN_BARRA $INSTDIR
  ReadRegStr $orbitIdioma HKCU "${INSTALL_REGISTRY_KEY}" "Idioma"
  ReadRegStr $orbitAsociar HKCU "${INSTALL_REGISTRY_KEY}" "Asociar"
  ReadRegStr $orbitAnterior HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  !insertmacro ORBIT_SIN_BARRA $orbitAnterior
  ; Si la que consta está mal escrita, no es la de Orbit o su disco ya no está, se instala
  ; en la de siempre y el registro queda bien. Sin esto no habría forma de repararlo.
  ${If} $orbitAnterior != ""
  ${AndIf} $INSTDIR == $orbitAnterior ; con /D= manda la persona
    !insertmacro ORBIT_MOTOR '--sirve "$orbitAnterior"'
    ${If} $0 > 0 ; si Windows no lo dejó correr (-1), se dirá más adelante
      StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP_FILENAME}"
    ${EndIf}
  ${EndIf}
!macroend

; ── Lo común al instalador ("" y ".") y al desinstalador ("un." y "un.") ──────
!macro ORBIT_COMUNES UN AVISO
  ; Abre la ventana, espera a que pinte, esconde el asistente y espera la orden.
  Function ${UN}orbitVentana
    InitPluginsDir
    StrCpy $orbitUi 0
    ClearErrors
    File "/oname=$PLUGINSDIR\OrbitSetup.exe" "${ORBIT_UI}"
    !insertmacro ORBIT_EVENTO "Lista" $orbitEvLista
    !insertmacro ORBIT_EVENTO "Adelante" $orbitEvAdelante
    !insertmacro ORBIT_EVENTO "Salir" $orbitEvSalir
    !insertmacro ORBIT_EVENTO "Fin" $orbitEvFin
    !insertmacro ORBIT_EVENTO "Fallo" $orbitEvFallo
    !insertmacro ORBIT_EVENTO "Abrir" $orbitEvAbrir
    !ifdef BUILD_UNINSTALLER
      StrCpy $2 "desinstalar"
      StrCpy $4 "-"
      StrCpy $5 "0"
      ReadRegStr $orbitIdioma HKCU "${INSTALL_REGISTRY_KEY}" "Idioma"
    !else
      ReadRegStr $3 HKCU "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
      ${If} ${isUpdated}
        StrCpy $2 "actualizar" ; la pidió la app: va sola y la reabre
      ${ElseIf} $3 != ""
        StrCpy $2 "encima:$3" ; ya hay una: actualizar, reparar o avisar
      ${Else}
        StrCpy $2 "instalar"
      ${EndIf}
      StrCpy $4 "${APP_64_HASH}"
      StrCpy $5 "${ESTIMATED_SIZE}"
    !endif
    System::Call 'kernel32::SetEnvironmentVariableW(w "ORBIT_IDIOMA", w "$orbitIdioma")'
    StrCpy $2 '"$PLUGINSDIR\OrbitSetup.exe" $HWNDPARENT $2 ${VERSION} "$INSTDIR" "$PLUGINSDIR" $5 "$EXEPATH" $4'
    System::Alloc 68 ; STARTUPINFOW de 32 bits
    Pop $0
    System::Call '*$0(i 68)'
    System::Alloc 16 ; PROCESS_INFORMATION
    Pop $1
    ; Su carpeta de trabajo es la temporal de NSIS, y no la de las descargas: ahí podría haber una DLL de otro.
    System::Call 'kernel32::CreateProcessW(p 0, w r2, p 0, p 0, i 0, i 0, p 0, w "$PLUGINSDIR", p r0, p r1) i .r3'
    ${If} $3 <> 0
      System::Call '*$1(p .s, p .r4)'
      Pop $orbitUi
      System::Call 'kernel32::CloseHandle(p r4)'
    ${EndIf}
    System::Free $0
    System::Free $1
    ${If} $orbitUi = 0
      Return ; no arrancó: el asistente de siempre
    ${EndIf}
    StrCpy $0 0
    ${Do}
      !insertmacro ORBIT_ESPERA $orbitEvLista 50 $1
      ${If} $1 = 0
        ${Break}
      ${EndIf}
      !insertmacro ORBIT_RESPIRA
      !insertmacro ORBIT_ESPERA $orbitUi 0 $1
      IntOp $0 $0 + 1
      ${If} $1 = 0
      ${OrIf} $0 > 400 ; murió, o 20 s sin pintar: el asistente de siempre
        System::Call 'kernel32::TerminateProcess(p $orbitUi, i 1)'
        System::Call 'kernel32::CloseHandle(p $orbitUi)'
        StrCpy $orbitUi 0
        Return
      ${EndIf}
    ${Loop}
    ; Transparente, sin botón en la barra de tareas y sin robar el foco.
    System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -20) i .r0'
    IntOp $0 $0 | 0x08080080
    System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -20, i r0)'
    System::Call 'user32::SetLayeredWindowAttributes(p $HWNDPARENT, i 0, i 0, i 2)'
    ${Do}
      !insertmacro ORBIT_ESPERA $orbitEvAdelante 50 $1
      ${If} $1 = 0
        ${Break}
      ${EndIf}
      !insertmacro ORBIT_RESPIRA
      !insertmacro ORBIT_ESPERA $orbitEvSalir 0 $1
      !insertmacro ORBIT_ESPERA $orbitUi 0 $2
      ${If} $1 = 0
      ${OrIf} $2 = 0
        SetErrorLevel 1 ; cancelado antes de tocar nada
        Quit
      ${EndIf}
    ${Loop}
  FunctionEnd

  Function ${UN}orbitMotor
    Exch $1
    InitPluginsDir
    SetOutPath $PLUGINSDIR ; Windows no deja mover la carpeta en la que está un proceso
    ClearErrors
    File "/oname=$PLUGINSDIR\OrbitMotor.exe" "${ORBIT_UI}"
    StrCpy $0 -1
    ExecWait '"$PLUGINSDIR\OrbitMotor.exe" $1' $0
    ${If} ${Errors}
      StrCpy $0 -1
    ${EndIf}
    SetOutPath $TEMP ; y tampoco en la de NSIS, que se borra al acabar
    ClearErrors
    Pop $1
  FunctionEnd

  ; Orbit abierto: se ESPERA y nunca se le mata. La ventana, o la propia app, ya
  ; pidió el cierre por las buenas, y Orbit pregunta si hay algo sin guardar.
  Function ${UN}orbitEsperarCierre
    Push $R0
    Push $R1
    StrCpy $R1 0
    ${DoWhile} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ClearErrors
      FileOpen $R0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
      ${IfNot} ${Errors}
        FileClose $R0
        ${Break}
      ${EndIf}
      IntOp $R1 $R1 + 1
      ${If} $R1 > 240 ; 60 s: la versión de antes sigue entera
        !ifndef BUILD_UNINSTALLER
          ${If} $orbitSitio == "1"
            !insertmacro ORBIT_MOTOR '--devolver "$INSTDIR"' ; quita la nueva, que estaba descomprimida al lado
          ${EndIf}
        !endif
        !insertmacro ORBIT_DICE "Orbit sigue abierto. Ciérralo y vuelve a probar: no se ha tocado nada." "Orbit is still open. Close it and try again: nothing was changed."
        SetErrorLevel 5
        Quit
      ${EndIf}
      Sleep 250
    ${Loop}
    ClearErrors
    Pop $R1
    Pop $R0
  FunctionEnd

  Function ${AVISO}onGUIEnd
    ${If} $orbitUi <> 0
      ${If} $orbitBien != "1" ; se acabó sin llegar al final: que la ventana no espere en vano
        !insertmacro ORBIT_AVISA $orbitEvFallo
      ${EndIf}
      ; La ventana vive en $PLUGINSDIR: se la espera para poder limpiar.
      !insertmacro ORBIT_ESPERA $orbitUi -1 $1
      !ifndef BUILD_UNINSTALLER
        !insertmacro ORBIT_ESPERA $orbitEvAbrir 0 $1
        ${If} $1 = 0
          Call orbitAbrir
        ${EndIf}
      !endif
    ${EndIf}
  FunctionEnd
!macroend

!macro customHeader
  Var orbitUi ; asa de la ventana; 0 = no hay
  Var orbitBien ; «1» cuando se llegó al final
  Var orbitIdioma
  Var orbitEvLista
  Var orbitEvAdelante
  Var orbitEvSalir
  Var orbitEvFin
  Var orbitEvFallo
  Var orbitEvAbrir
  !ifdef BUILD_UNINSTALLER
    Var orbitAqui ; donde está el desinstalador
    !pragma warning disable 6020 ; un.atomicRMDir y un.restoreFiles, de la plantilla: siguen enlaces, y ya no se usan
    !insertmacro ORBIT_COMUNES "un." "un."
    Function un.orbitSaltarPagina
      ${If} $orbitUi <> 0
        Abort
      ${EndIf}
    FunctionEnd
    Function un.onUninstSuccess
      StrCpy $orbitBien "1"
      !insertmacro ORBIT_AVISA $orbitEvFin
    FunctionEnd
    Function un.onUninstFailed
      !insertmacro ORBIT_AVISA $orbitEvFallo
    FunctionEnd
    !insertmacro ORBIT_VALIDAR
  !else
    Var orbitAsociar
    Var orbitAnterior ; la carpeta que consta en el registro
    Var orbitHabia ; «1» si en la carpeta ya estaba Orbit
    Var orbitSitio ; «1» cuando «--preparar» abrió sitio para la nueva
    Var orbitPuesta ; «1» mientras la versión nueva está puesta y la de antes, apartada
    Function orbitAbrir
      StrCpy $2 ""
      ${If} ${isUpdated}
        StrCpy $2 "--updated"
      ${EndIf}
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$2"
    FunctionEnd
    !insertmacro ORBIT_COMUNES "" "."
    Function orbitAntesDeInstalar
      ; La carpeta de «Opciones», solo la primera vez. La ventana ya la validó y siempre
      ; acaba en «\Orbit Studio»; si no, no se le hace caso. «--preparar» la mira otra vez.
      ReadINIStr $0 "$PLUGINSDIR\orbit.ini" "opciones" "carpeta"
      StrCpy $1 $0 "" -13
      ${If} $1 == "\Orbit Studio"
        StrCpy $INSTDIR $0
      ${EndIf}
    FunctionEnd
    Function .onInstSuccess
      StrCpy $orbitBien "1"
      !insertmacro ORBIT_AVISA $orbitEvFin
      ${If} $orbitUi = 0
      ${AndIfNot} ${Silent} ; con el asistente de siempre no hay botón «Abrir Orbit»
        Call orbitAbrir
      ${EndIf}
    FunctionEnd
    Function .onInstFailed
      SetErrorLevel 2 ; se paró a mitad: que en silencio también se sepa
      ${If} $orbitPuesta == "1"
        !insertmacro ORBIT_DEVOLVER
        ${If} $0 <> 0
          SetErrorLevel 8
        ${EndIf}
      ${EndIf}
      !insertmacro ORBIT_AVISA $orbitEvFallo
    FunctionEnd
  !endif
!macroend

; Se llama antes de quitar la versión de antes. La ventana ya miró todo esto; sin
; ella (/S o el asistente de siempre) se mira aquí.
!macro customCheckAppRunning
  !insertmacro ORBIT_TURNO
  !ifdef BUILD_UNINSTALLER
    Call un.orbitEsperarCierre
  !else
    ${If} $orbitUi = 0
      !insertmacro ORBIT_MOTOR '--comprobar "$EXEPATH" ${APP_64_HASH} "$INSTDIR" "$PLUGINSDIR" ${ESTIMATED_SIZE}'
      ${If} $0 = 10
        !insertmacro ORBIT_DICE "La descarga llegó mal. Vuelve a bajar el instalador: no se ha tocado nada." "The download is damaged. Download the installer again: nothing was changed."
        SetErrorLevel 6
        Quit
      ${ElseIf} $0 = 11
        !insertmacro ORBIT_DICE "No cabe en el disco. Haz sitio y vuelve a probar: no se ha tocado nada." "Not enough disk space. Free some up and try again: nothing was changed."
        SetErrorLevel 7
        Quit
      ${ElseIf} $0 = 12
        !insertmacro ORBIT_PARA 3 "Orbit no se puede instalar en esa carpeta. No se ha tocado nada." "Orbit can’t be installed in that folder. Nothing was changed."
      ${ElseIf} $0 <> 0
        !insertmacro ORBIT_PARA 2 "No se pudo comprobar la descarga, quizá por el antivirus. No se ha tocado nada." "The download couldn’t be checked, maybe because of your antivirus. Nothing was changed."
      ${EndIf}
    ${EndIf}
    Call orbitEsperarCierre
    ; Mira que la carpeta valga, deshace lo que otra vez quedara a medias y abre sitio para la nueva.
    !insertmacro ORBIT_MOTOR '--preparar "$INSTDIR"'
    ${If} $0 = 3
      !insertmacro ORBIT_PARA 3 "Orbit no se puede instalar en esa carpeta. No se ha tocado nada." "Orbit can’t be installed in that folder. Nothing was changed."
    ${ElseIf} $0 <> 0
      !insertmacro ORBIT_PARA 2 "Windows no deja preparar la carpeta de Orbit, quizá por el antivirus. No se ha tocado nada." "Windows won’t let the Orbit folder be prepared, maybe because of your antivirus. Nothing was changed."
    ${EndIf}
    StrCpy $orbitSitio "1"
    ; Ahora, y no antes: si otra vez se quedó a medias, «--preparar» acaba de devolver la de entonces.
    StrCpy $orbitHabia ""
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${OrIf} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
      StrCpy $orbitHabia "1"
    ${EndIf}
    !include "${PROJECT_DIR}\instalador\poner.nsh"
  !endif
!macroend

!macro customInstall
  ; Si se instaló en otra carpeta (/D=), el de la carpeta de antes se quita: solo lo suyo.
  ${If} $orbitAnterior != ""
  ${AndIf} $orbitAnterior != $INSTDIR
    !insertmacro ORBIT_MOTOR '--quitar-otra "$orbitAnterior" "$INSTDIR"'
  ${EndIf}

  ; Idioma: el de la ventana; en silencio, el guardado; y si no hay, el de Windows.
  ReadINIStr $1 "$PLUGINSDIR\orbit.ini" "opciones" "idioma"
  ${If} $1 == ""
    StrCpy $1 $orbitIdioma
  ${EndIf}
  ${If} $1 != "en"
  ${AndIf} $1 != "es"
    IntOp $0 $LANGUAGE & 0x3FF
    ${If} $0 = 10
      StrCpy $1 "es"
    ${Else}
      StrCpy $1 "en"
    ${EndIf}
  ${EndIf}
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "Idioma" "$1"
  WriteINIStr "$INSTDIR\resources\instalacion.ini" "orbit" "idioma" "$1"

  ; Los .orbit. Si se apagó en «Opciones», se quita y se recuerda. Si no, se
  ; corrige lo que deja la plantilla: la ruta sin comillas («Orbit Studio» lleva un
  ; espacio) y los textos en un solo idioma.
  ReadINIStr $0 "$PLUGINSDIR\orbit.ini" "opciones" "asociar"
  ${If} $0 == ""
    StrCpy $0 $orbitAsociar
  ${EndIf}
  ${If} $0 == "0"
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "Asociar" "0"
    !insertmacro APP_UNASSOCIATE "orbit" "Orbit Studio Project"
  ${Else}
    ${If} $1 == "es"
      StrCpy $2 "Proyecto de Orbit Studio"
      StrCpy $3 "Abrir con Orbit Studio"
    ${Else}
      StrCpy $2 "Orbit Studio project"
      StrCpy $3 "Open with Orbit Studio"
    ${EndIf}
    WriteRegStr SHELL_CONTEXT "Software\Classes\Orbit Studio Project" "" "$2"
    WriteRegStr SHELL_CONTEXT "Software\Classes\Orbit Studio Project\shell\open" "" "$3"
    WriteRegStr SHELL_CONTEXT "Software\Classes\Orbit Studio Project\shell\open\command" "" '"$appExe" "%1"'
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)' ; las asociaciones han cambiado

  ReadINIStr $0 "$PLUGINSDIR\orbit.ini" "opciones" "escritorio"
  ${If} $0 == "0"
    WinShell::UninstShortcut "$newDesktopLink"
    Delete "$newDesktopLink"
  ${EndIf}
!macroend

; ── Quitar: solo de una carpeta de Orbit, y solo lo que Orbit puso ────────────
!macro ORBIT_NO_ES RUTA
  ${If} "$INSTDIR" == "${RUTA}"
    StrCpy $0 "no"
  ${EndIf}
!macroend
!macro ORBIT_VALIDAR
  ; Deja «si», «no» o «no se sabe» en $0, y solo «si» deja seguir. Aquí no se borra nada. Primero lo que NSIS sabe mirar
  ; solo, y después la misma función que se prueba en ventana/Rutas.cs.
  Function un.orbitValidar
    GetFullPathName $1 "$INSTDIR" ; resuelve «..» y nombres cortos
    ${If} $1 == ""
      StrCpy $INSTDIR "" ; más corta que cualquier carpeta buena: abajo sale «no»
    ${Else}
      StrCpy $INSTDIR $1
      !insertmacro ORBIT_SIN_BARRA $INSTDIR
    ${EndIf}
    StrCpy $0 "si"
    StrLen $1 "$INSTDIR"
    ${If} $1 < 8
      StrCpy $0 "no"
    ${EndIf}
    !insertmacro ORBIT_NO_ES "$PROFILE"
    !insertmacro ORBIT_NO_ES "$APPDATA"
    !insertmacro ORBIT_NO_ES "$LOCALAPPDATA"
    !insertmacro ORBIT_NO_ES "$LOCALAPPDATA\Programs"
    !insertmacro ORBIT_NO_ES "$DESKTOP"
    !insertmacro ORBIT_NO_ES "$DOCUMENTS"
    !insertmacro ORBIT_NO_ES "$MUSIC"
    !insertmacro ORBIT_NO_ES "$PROGRAMFILES"
    !insertmacro ORBIT_NO_ES "$PROGRAMFILES64"
    !insertmacro ORBIT_NO_ES "$WINDIR"
    ${IfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${AndIfNot} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
      StrCpy $0 "no"
    ${EndIf}
    ${If} $0 == "si"
      !insertmacro ORBIT_MOTOR '--carpeta "$INSTDIR"' ; deja su código en $0
      ${If} $0 = 0
        StrCpy $0 "si"
      ${ElseIf} $0 = 3
        StrCpy $0 "no"
      ${Else}
        StrCpy $0 "no se sabe" ; Windows no lo dejó correr, o falló: tampoco se borra
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend

!macro customUnInit
  StrCpy $orbitAqui $OUTDIR ; la plantilla empieza en la carpeta de este desinstalador, y luego lee el registro
  !insertmacro ORBIT_SIN_BORRAR_DATOS
  Call un.orbitValidar
  ${If} $0 == "no" ; la que consta no es la de Orbit: se prueba con esta, que pasa por lo mismo
    StrCpy $INSTDIR $orbitAqui
    Call un.orbitValidar
  ${EndIf}
  ${If} $0 == "no se sabe"
    !insertmacro ORBIT_PARA 2 "No se pudo comprobar la carpeta de Orbit, quizá por el antivirus. No se ha borrado nada." "The Orbit folder couldn’t be checked, maybe because of your antivirus. Nothing was deleted."
  ${ElseIf} $0 != "si"
    !insertmacro ORBIT_DICE "Esa no parece la carpeta de Orbit Studio. No se ha borrado nada." "That doesn’t look like the Orbit Studio folder. Nothing was deleted."
    SetErrorLevel 3
    Quit
  ${EndIf}
!macroend

; Lo hace el motor, con la lista de archivos de esa versión: uno a uno y con vuelta atrás.
; Lo que no está en la lista no es de Orbit y se queda, también dentro de los sonidos; un
; enlace se quita como enlace. La carpeta se va solo si queda vacía.
!macro customRemoveFiles
  Call un.orbitValidar
  ${If} $0 != "si"
    Abort
  ${EndIf}
  !insertmacro ORBIT_MOTOR '--quitar "$INSTDIR"'
  ${If} $0 <> 0
    SetErrorLevel 2
    !insertmacro ORBIT_DEVOLVER
    ${If} $0 <> 0
      SetErrorLevel 8
    ${EndIf}
    Abort
  ${EndIf}
!macroend
