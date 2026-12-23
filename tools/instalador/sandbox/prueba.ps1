# El instalador de verdad, de principio a fin, dentro de Windows Sandbox y solo ahí.
# Lo abre el .wsb que escribe preparar.mjs. No lo lances a mano: fuera del Sandbox se niega.
# No borra nada: quitar es cosa del desinstalador, que es lo que se prueba.
. "$PSScriptRoot\piezas.ps1"
$yo = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (Test-Dentro ([Environment]::UserName) $yo.User.Value $env:USERPROFILE $PSCommandPath)) {
  Write-Host 'Esto solo corre dentro de Windows Sandbox. No se ha hecho nada.'
  exit 9
}

$ErrorActionPreference = 'Stop'
$informe = 'C:\orbit\informe\informe.txt'
$script:mal = 0
function Write-Informe([string]$t) { Write-Host $t; [IO.File]::AppendAllText($informe, "$t`r`n", [Text.Encoding]::UTF8) }
function Confirm-Que([bool]$bien, [string]$que, $detalle = $null) {
  if (-not $bien) { $script:mal++ }
  $d = @($detalle | Where-Object { $_ }) | Select-Object -First 8
  Write-Informe ("$(if ($bien) { 'bien ' } else { 'MAL  ' }) $que" + $(if (-not $bien -and $d) { ': ' + ($d -join '; ') }))
}
# Arranca y devuelve el proceso, con su asa cogida: sin ella, Windows PowerShell pierde el código de salida.
function Start-Uno([string]$exe, [string]$ordenes = '/S') { $p = Start-Process -FilePath $exe -ArgumentList $ordenes -PassThru; $null = $p.Handle; return $p }
function Wait-Uno($p, [int]$segundos = 300) { if (-not $p.WaitForExit($segundos * 1000)) { return 'no acaba' }; return $p.ExitCode }
function Get-Registro { Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Orbit Studio*' } | Select-Object -First 1 }
function Get-Quitador { if ((Get-Registro).UninstallString -match '^"?([^"]+?\.exe)') { return $Matches[1] } }
function Get-Restos { @(Get-ChildItem -LiteralPath $orbit -Force -Filter '.orbit-*' | ForEach-Object Name) }
# Lo que es de la persona, esté donde esté, tiene que seguir con su contenido.
function Get-Perdido { foreach ($r in $mio.Keys) { $f = Join-Path $orbit $r; if (-not (Test-Path -LiteralPath $f)) { "falta $r" } elseif ((Get-FileHash -LiteralPath $f).Hash -ne $mio[$r]) { "cambia $r" } }
  if (-not ((Get-Item -LiteralPath $enlace -Force -ErrorAction SilentlyContinue).Attributes -band [IO.FileAttributes]::ReparsePoint)) { 'falta el enlace' }
  if (-not (Test-Path -LiteralPath "$fuera\tesoro.wav")) { 'falta lo de detrás del enlace' } }
function Confirm-Entero([string]$cuando) {
  Confirm-Que (@(Test-Entero $orbit).Count -eq 0) "$cuando, Orbit está entero" (Test-Entero $orbit)
  Confirm-Que (@(Get-Perdido).Count -eq 0) "$cuando, lo de la persona sigue" (Get-Perdido)
  Confirm-Que (@(Get-Restos).Count -eq 0) "$cuando, no quedan carpetas de trabajo" (Get-Restos)
}
# Espera a que el motor esté cambiando archivos y devuelve su proceso; nada si acabó antes.
function Wait-AMedias($p) {
  while (-not $p.HasExited) {
    if ([IO.Directory]::Exists("$orbit\.orbit-antes")) { return Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.Id) AND Name='OrbitMotor.exe'" | Select-Object -First 1 }
    Start-Sleep -Milliseconds 5
  }
}

try {
  Write-Informe "Prueba del instalador · Windows $([Environment]::OSVersion.Version)"
  $aqui = 'C:\orbit-prueba'; $fuera = 'C:\orbit-fuera'
  $null = New-Item -ItemType Directory $aqui, $fuera
  Copy-Item 'C:\orbit\entrada\vieja.exe', 'C:\orbit\entrada\nueva.exe' $aqui
  $vieja = "$aqui\vieja.exe"; $nueva = "$aqui\nueva.exe"
  $null = Get-CimInstance Win32_Process -Filter "ProcessId=$PID" # la primera consulta tarda; en el paso 7 no hay tiempo
  $esperada = (Get-Content 'C:\orbit\entrada\version.txt' -Raw).Trim()

  Write-Informe "`r`n1. Instalar la 4.0.0"
  $c = Wait-Uno (Start-Uno $vieja); Confirm-Que ($c -eq 0) "acaba en 0 (dio $c)"
  $quitador = Get-Quitador; if (-not $quitador) { throw 'la 4.0.0 no quedó registrada' }
  $orbit = Split-Path $quitador; Confirm-Que (Test-Path -LiteralPath "$orbit\Orbit Studio.exe") "está en $orbit"

  Write-Informe "`r`n2. Cosas de la persona dentro de su carpeta"
  $sonidos = "$orbit\resources\sound-library"; $enlace = "$sonidos\enlace"; $suyo = '808s\808-As-short'
  [IO.File]::WriteAllText("$orbit\cancion.orbit", 'mi proyecto'); [IO.File]::WriteAllText("$sonidos\mio.wav", 'mi grabacion'); [IO.File]::WriteAllText("$fuera\tesoro.wav", 'de otro sitio')
  if (-not (Test-Path -LiteralPath "$sonidos\$suyo.wav")) { throw "la 4.0.0 no trae $suyo.wav" }
  [IO.File]::WriteAllText("$sonidos\$suyo.wav", 'mi bajo, con el nombre del de Orbit')
  $null = New-Item -ItemType Junction -Path $enlace -Target $fuera
  $mio = @{}; foreach ($r in 'cancion.orbit', 'resources\sound-library\mio.wav') { $mio[$r] = (Get-FileHash -LiteralPath "$orbit\$r").Hash }
  $mio["resources\sound-library\$suyo (tuyo).wav"] = (Get-FileHash -LiteralPath "$sonidos\$suyo.wav").Hash # así quedará al actualizar
  Write-Informe 'hecho: un proyecto, un WAV, un sonido de Orbit cambiado y un enlace a otra carpeta'

  Write-Informe "`r`n3. Actualizar a la $esperada"
  $c = Wait-Uno (Start-Uno $nueva); Confirm-Que ($c -eq 0) "acaba en 0 (dio $c)"; Confirm-Entero 'al actualizar'
  Confirm-Que ((Get-Registro).DisplayVersion -eq $esperada) "Windows dice que es la $esperada"
  Confirm-Que ((Get-Quitador) -and (Test-Path -LiteralPath (Get-Quitador)) -and (Split-Path (Get-Quitador)) -eq $orbit) 'el desinstalador registrado existe y es el de esa carpeta'
  $buena = Get-Foto $orbit

  Write-Informe "`r`n4. Con la barra del final"
  $c = Wait-Uno (Start-Uno $nueva "/S /D=$orbit\"); Confirm-Que ($c -eq 0) "acaba en 0 (dio $c)"; Confirm-Entero 'con la barra'

  Write-Informe "`r`n5. Quitar mientras se instala"
  $p = Start-Uno $nueva; while (-not $p.HasExited -and -not [IO.Directory]::Exists("$orbit\.orbit-nueva")) { Start-Sleep -Milliseconds 20 }
  $c = Wait-Uno (Start-Uno (Get-Quitador) "/S _?=$orbit"); Confirm-Que ($c -eq 9) "el desinstalador se niega con 9 (dio $c)"
  $c = Wait-Uno $p; Confirm-Que ($c -eq 0) "y el instalador acaba en 0 (dio $c)"; Confirm-Entero 'tras los dos a la vez'

  Write-Informe "`r`n6. Orbit abierto (el programa cogido, sin abrirlo)"
  $cogido = [IO.File]::Open("$orbit\Orbit Studio.exe", 'Open', 'Read', 'Read')
  try { $c = Wait-Uno (Start-Uno $nueva) } finally { $cogido.Dispose() }
  Confirm-Que ($c -eq 5) "espera y acaba en 5 (dio $c)"; Confirm-Entero 'con Orbit abierto'

  Write-Informe "`r`n7. Muere el motor a mitad"
  $c = 0; for ($i = 0; $i -lt 6 -and $c -eq 0; $i++) { $p = Start-Uno $nueva; $motor = Wait-AMedias $p; if ($motor) { Stop-Process -Id $motor.ProcessId -Force -ErrorAction SilentlyContinue }; $c = Wait-Uno $p }
  Confirm-Que ($c -ne 0) 'se le pudo matar a mitad' # con 0, acabó antes las seis veces
  if ($c -ne 0) { Confirm-Que ($c -eq 2) "vuelve atrás y acaba en 2 (dio $c)"; Confirm-Entero 'al volver'; $d = Compare-Foto $buena (Get-Foto $orbit); Confirm-Que (-not $d) 'la carpeta es la de antes' $d }

  Write-Informe "`r`n8. Muere todo a mitad, y se repara"
  for ($i = 0; $i -lt 6 -and @(Get-Restos) -notcontains '.orbit-antes'; $i++) { $p = Start-Uno $nueva; $motor = Wait-AMedias $p; if ($motor) { Stop-Process -Id $p.Id, $motor.ProcessId -Force -ErrorAction SilentlyContinue }; $null = Wait-Uno $p; Start-Sleep 1 }
  Confirm-Que (@(Get-Restos) -contains '.orbit-antes') 'quedó a medias, como con un apagón'
  $c = Wait-Uno (Start-Uno $nueva); Confirm-Que ($c -eq 0) "abrirlo otra vez acaba en 0 (dio $c)"; Confirm-Entero 'al reparar'

  Write-Informe "`r`n9. Desinstalar"
  $null = Start-Uno (Get-Quitador) # se copia a la temporal y sigue desde allí: se espera a que desaparezca del registro
  for ($i = 0; $i -lt 240 -and (Get-Registro); $i++) { Start-Sleep -Milliseconds 500 }
  Confirm-Que (-not (Get-Registro)) 'ya no consta en Windows'; Confirm-Que (@(Get-Perdido).Count -eq 0) 'lo de la persona sigue' (Get-Perdido)
  $sobra = @((Get-Foto $orbit).Keys | Where-Object { -not $mio.ContainsKey($_) -and $_ -ne 'resources\sound-library\enlace' }); Confirm-Que ($sobra.Count -eq 0) 'de Orbit no queda nada' $sobra
} catch {
  $script:mal++; Write-Informe "MAL   se paró: $($_.Exception.Message) ($($_.InvocationInfo.ScriptLineNumber))"
}
foreach ($l in Get-ChildItem $env:TEMP -Filter 'OrbitSetup*.log' -ErrorAction SilentlyContinue) { Copy-Item -LiteralPath $l.FullName 'C:\orbit\informe' -Force }
Write-Informe "`r`n$(if ($script:mal) { "$($script:mal) MAL" } else { 'TODO BIEN' }). Ya puedes cerrar el Sandbox."
