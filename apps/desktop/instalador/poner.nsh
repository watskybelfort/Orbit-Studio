; Cambia tres piezas de electron-builder, al instalar. Lo incluye customCheckAppRunning, que
; va justo antes de que se usen. Si una versión nueva les cambia el nombre, no compila.
;
; La plantilla quita la versión de antes EJECUTANDO su desinstalador, y el de la 3.24 y la
; 4.0.0 se lleva la carpeta entera: también un proyecto que alguien guardara ahí. Aquí no se
; ejecuta nunca. La versión nueva se descomprime al lado, se comprueba, y ocupa el sitio de la
; otra archivo a archivo, con vuelta atrás (ventana/Motor.cs).

!macroundef uninstallOldVersion
!macroundef handleUninstallResult
!macroundef extractEmbeddedAppPackage
!pragma warning disable 6010 ; las funciones que llamaban esas piezas ya no las llama nadie

!macro uninstallOldVersion RAIZ
!macroend
!macro handleUninstallResult RAIZ
!macroend

!macro extractEmbeddedAppPackage
  !ifndef APP_64
    !error "Orbit solo se instala en Windows de 64 bits: falta su paquete"
  !endif
  !ifdef COMPRESS
    SetCompress off ; ya va comprimido
  !endif
  File "/oname=$PLUGINSDIR\app-64.7z" "${APP_64}"
  !ifdef COMPRESS
    SetCompress "${COMPRESS}"
  !endif
  SetOutPath "$INSTDIR\.orbit-nueva" ; la abrió «--preparar», en el mismo disco: luego basta cambiar de sitio
  Nsis7z::Extract "$PLUGINSDIR\app-64.7z"
  SetOutPath $PLUGINSDIR
  Delete "$PLUGINSDIR\app-64.7z"

  Call orbitEsperarCierre ; descomprimir tarda, y mientras tanto se puede haber abierto otra vez
  !insertmacro ORBIT_MOTOR '--poner "$INSTDIR"'
  ${If} $0 = 0
    ; La versión de antes sigue apartada. Falta su desinstalador; con él, se da por buena.
    StrCpy $orbitPuesta "1"
    SetOutPath $INSTDIR
    File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"
    !insertmacro ORBIT_MOTOR '--confirmar "$INSTDIR"'
    ${If} $0 <> 0
    ${AndIfNot} ${FileExists} "$INSTDIR\.orbit-antes\*.*"
      StrCpy $0 0 ; murió limpiando: ya había dado por buena la nueva, y está entera
    ${EndIf}
    StrCpy $orbitPuesta ""
  ${EndIf}
  ${If} $0 <> 0
    ; El motor vuelve solo si puede. Si murió a mitad no pudo: se le pide aquí.
    !insertmacro ORBIT_DEVOLVER
    ${If} $0 <> 0
      !insertmacro ORBIT_PARA 8 "No se pudo instalar y Orbit quedó a medias. Reinicia el PC y vuelve a abrir el instalador: lo deja bien. Tus proyectos siguen en su sitio." "Couldn’t install, and Orbit was left half done. Restart your PC and open the installer again to fix it. Your projects are where they were."
    ${EndIf}
    ${If} $orbitHabia != "1" ; no había Orbit: tampoco se queda a medias
      Delete "$INSTDIR\${UNINSTALL_FILENAME}"
      Delete "$INSTDIR\uninstallerIcon.ico"
      RMDir "$INSTDIR"
    ${EndIf}
    !insertmacro ORBIT_PARA 2 "No se pudo instalar: algo tiene ocupados los archivos de Orbit. Lo que tenías sigue igual. Reinicia el PC y vuelve a probar." "Couldn’t install: something is holding Orbit’s files. What you had is unchanged. Restart your PC and try again."
  ${EndIf}
  SetOutPath $INSTDIR
!macroend
