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
; orden no valen · 5 Orbit seguía abierto · 6 la descarga llegó mal · 7 no cabe.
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
; Una orden al motor. En $0 queda su código; -1 si Windows no lo dejó correr.
!macro ORBIT_MOTOR ORDEN
  Push '${ORDEN}'
  !ifdef BUILD_UNINSTALLER
    Call un.orbitMotor
  !else
    Call orbitMotor
  !endif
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
  ReadRegStr $orbitIdioma HKCU "${INSTALL_REGISTRY_KEY}" "Idioma"
  ReadRegStr $orbitAsociar HKCU "${INSTALL_REGISTRY_KEY}" "Asociar"
  ReadRegStr $orbitAnterior HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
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
    System::Call 'kernel32::CreateProcessW(p 0, w r2, p 0, p 0, i 0, i 0, p 0, p 0, p r0, p r1) i .r3'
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

  !ifndef BUILD_UNINSTALLER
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
    ClearErrors
    Pop $1
  FunctionEnd
  !endif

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
      ; La carpeta de «Opciones», solo la primera vez. La ventana ya la validó y
      ; siempre acaba en «\Orbit Studio»; si no, no se le hace caso.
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
      ${If} $orbitPuesta == "1"
        !insertmacro ORBIT_MOTOR '--devolver "$INSTDIR"'
      ${EndIf}
      !insertmacro ORBIT_AVISA $orbitEvFallo
    FunctionEnd
  !endif
!macroend

; Se llama antes de quitar la versión de antes. La ventana ya miró todo esto; sin
; ella (/S o el asistente de siempre) se mira aquí.
!macro customCheckAppRunning
  !ifdef BUILD_UNINSTALLER
    Call un.orbitEsperarCierre
  !else
    ${If} $orbitUi = 0
      InitPluginsDir
      File "/oname=$PLUGINSDIR\OrbitSetup.exe" "${ORBIT_UI}"
      ClearErrors
      StrCpy $0 0
      ExecWait '"$PLUGINSDIR\OrbitSetup.exe" --comprobar "$EXEPATH" ${APP_64_HASH} "$INSTDIR" "$PLUGINSDIR" ${ESTIMATED_SIZE}' $0
      ClearErrors ; si Windows no deja correrlo, se sigue como siempre
      ${If} $0 = 10
        !insertmacro ORBIT_DICE "La descarga llegó mal. Vuelve a bajar el instalador: no se ha tocado nada." "The download is damaged. Download the installer again: nothing was changed."
        SetErrorLevel 6
        Quit
      ${ElseIf} $0 = 11
        !insertmacro ORBIT_DICE "No cabe en el disco. Haz sitio y vuelve a probar: no se ha tocado nada." "Not enough disk space. Free some up and try again: nothing was changed."
        SetErrorLevel 7
        Quit
      ${EndIf}
    ${EndIf}
    Call orbitEsperarCierre
    StrCpy $orbitHabia ""
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${OrIf} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
      StrCpy $orbitHabia "1"
    ${EndIf}
    ; Mira que la carpeta valga, deshace lo que otra vez quedara a medias y abre sitio para la nueva.
    !insertmacro ORBIT_MOTOR '--preparar "$INSTDIR"'
    ${If} $0 = 3
      !insertmacro ORBIT_PARA 3 "Orbit no se puede instalar en esa carpeta. No se ha tocado nada." "Orbit can’t be installed in that folder. Nothing was changed."
    ${ElseIf} $0 <> 0
      !insertmacro ORBIT_PARA 2 "Windows no deja preparar la carpeta de Orbit, quizá por el antivirus. No se ha tocado nada." "Windows won’t let the Orbit folder be prepared, maybe because of your antivirus. Nothing was changed."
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
  ; Deja «si» o «no» en $0. Aquí no se borra nada. Primero lo que NSIS sabe mirar
  ; solo, y después la misma función que se prueba en ventana/Rutas.cs.
  Function un.orbitValidar
    StrCpy $0 "si"
    GetFullPathName $1 "$INSTDIR" ; resuelve «..» y nombres cortos
    ${If} $1 == ""
      StrCpy $0 "no"
    ${Else}
      StrCpy $INSTDIR $1
    ${EndIf}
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
    ; Si alguna de sus dos carpetas es un enlace a otro sitio, no se entra.
    System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\resources") i .r1'
    System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\locales") i .r2'
    ${If} $1 <> -1
      IntOp $1 $1 & 0x400
      ${If} $1 <> 0
        StrCpy $0 "no"
      ${EndIf}
    ${EndIf}
    ${If} $2 <> -1
      IntOp $2 $2 & 0x400
      ${If} $2 <> 0
        StrCpy $0 "no"
      ${EndIf}
    ${EndIf}
    ${If} $0 == "si"
      InitPluginsDir
      File "/oname=$PLUGINSDIR\OrbitRuta.exe" "${ORBIT_UI}"
      ClearErrors
      StrCpy $1 0
      ExecWait '"$PLUGINSDIR\OrbitRuta.exe" --carpeta "$INSTDIR"' $1
      ClearErrors
      ${If} $1 = 3
        StrCpy $0 "no"
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend

!macro customUnInit
  !insertmacro ORBIT_SIN_BORRAR_DATOS
  Call un.orbitValidar
  ${If} $0 != "si"
    !insertmacro ORBIT_DICE "Esa no parece la carpeta de Orbit Studio. No se ha borrado nada." "That doesn’t look like the Orbit Studio folder. Nothing was deleted."
    SetErrorLevel 3
    Quit
  ${EndIf}
!macroend

; Cada archivo se aparta a la carpeta temporal del desinstalador. Si uno está en
; uso, vuelven todos: o se quita entero o se queda como estaba.
!macro ORBIT_APARTA NOMBRE
  ${If} $R8 = 0
  ${AndIf} ${FileExists} "$INSTDIR\${NOMBRE}"
    ClearErrors
    Rename "$INSTDIR\${NOMBRE}" "$PLUGINSDIR\old-install\${NOMBRE}"
    ${If} ${Errors}
      StrCpy $R8 1
    ${EndIf}
  ${EndIf}
!macroend
!macro ORBIT_APARTA_CARPETA NOMBRE
  ${If} $R8 = 0
  ${AndIf} ${FileExists} "$INSTDIR\${NOMBRE}\*.*"
    CreateDirectory "$PLUGINSDIR\old-install\${NOMBRE}"
    Push "\${NOMBRE}"
    Call un.atomicRMDir
    Pop $R0
    ${If} $R0 != 0
      StrCpy $R8 1
    ${EndIf}
  ${EndIf}
!macroend
; La lista de lo que Orbit pone en su carpeta. La vigila tools/qa/package-smoke.mjs:
; si una versión de Electron trae otro archivo, el paquete no pasa hasta que esté aquí.
; Lo que no está en la lista no es nuestro y se queda.
!macro customRemoveFiles
  Call un.orbitValidar
  ${If} $0 != "si"
    Abort
  ${EndIf}
  SetOutPath $TEMP
  CreateDirectory "$PLUGINSDIR\old-install"
  StrCpy $R8 0
  !insertmacro ORBIT_APARTA "${APP_EXECUTABLE_FILENAME}"
  !insertmacro ORBIT_APARTA_CARPETA "resources"
  !insertmacro ORBIT_APARTA_CARPETA "locales"
  !insertmacro ORBIT_APARTA "LICENSE.electron.txt"
  !insertmacro ORBIT_APARTA "LICENSES.chromium.html"
  !insertmacro ORBIT_APARTA "chrome_100_percent.pak"
  !insertmacro ORBIT_APARTA "chrome_200_percent.pak"
  !insertmacro ORBIT_APARTA "resources.pak"
  !insertmacro ORBIT_APARTA "icudtl.dat"
  !insertmacro ORBIT_APARTA "snapshot_blob.bin"
  !insertmacro ORBIT_APARTA "v8_context_snapshot.bin"
  !insertmacro ORBIT_APARTA "d3dcompiler_47.dll"
  !insertmacro ORBIT_APARTA "dxcompiler.dll"
  !insertmacro ORBIT_APARTA "dxil.dll"
  !insertmacro ORBIT_APARTA "electron_wer.dll"
  !insertmacro ORBIT_APARTA "ffmpeg.dll"
  !insertmacro ORBIT_APARTA "libEGL.dll"
  !insertmacro ORBIT_APARTA "libGLESv2.dll"
  !insertmacro ORBIT_APARTA "vk_swiftshader.dll"
  !insertmacro ORBIT_APARTA "vk_swiftshader_icd.json"
  !insertmacro ORBIT_APARTA "vulkan-1.dll"
  !insertmacro ORBIT_APARTA "uninstallerIcon.ico"
  ${If} $R8 <> 0
    Push ""
    Call un.restoreFiles
    Pop $R0
    Abort
  ${EndIf}
  Rename "$INSTDIR\${UNINSTALL_FILENAME}" "$PLUGINSDIR\old-install\${UNINSTALL_FILENAME}"
  ClearErrors
  ; Quedan las dos carpetas sin nada dentro. La de Orbit se quita solo si está vacía.
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  RMDir "$INSTDIR"
  ClearErrors
!macroend
