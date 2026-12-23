# Lo que usa prueba.ps1 y se puede probar fuera del Sandbox: aquí solo se lee.

# ¿Estamos dentro de Windows Sandbox? Tiene que cuadrar todo: su cuenta (la 504 de Windows, que
# en un PC normal está apagada y no puede entrar), su perfil y la carpeta que monta el .wsb.
function Test-Dentro([string]$Usuario, [string]$Sid, [string]$Perfil, [string]$Guion) {
  return ($Usuario -ceq 'WDAGUtilityAccount') -and ($Sid -match '^S-1-5-21-\d+-\d+-\d+-504$') -and
    ($Perfil -eq 'C:\Users\WDAGUtilityAccount') -and ($Guion -eq 'C:\orbit\entrada\prueba.ps1')
}

# Cada archivo con su tamaño y su huella. Un enlace sale como enlace: no se entra.
function Get-Foto([string]$Carpeta, [string]$Dentro = '') {
  $foto = @{}
  $aqui = if ($Dentro) { Join-Path $Carpeta $Dentro } else { $Carpeta }
  if (-not (Test-Path -LiteralPath $aqui)) { return $foto }
  foreach ($h in Get-ChildItem -LiteralPath $aqui -Force) {
    $r = if ($Dentro) { "$Dentro\$($h.Name)" } else { $h.Name }
    if ($h.Attributes -band [IO.FileAttributes]::ReparsePoint) { $foto[$r] = 'enlace' }
    elseif ($h.PSIsContainer) { $mas = Get-Foto $Carpeta $r; foreach ($k in $mas.Keys) { $foto[$k] = $mas[$k] } }
    else { $foto[$r] = (Get-FileHash -LiteralPath $h.FullName -Algorithm SHA256).Hash }
  }
  return $foto
}

# En qué se diferencian dos fotos; nada si son iguales.
function Compare-Foto($Antes, $Ahora) {
  foreach ($k in $Antes.Keys) { if (-not $Ahora.ContainsKey($k)) { "falta $k" } elseif ($Ahora[$k] -ne $Antes[$k]) { "cambia $k" } }
  foreach ($k in $Ahora.Keys) { if (-not $Antes.ContainsKey($k)) { "sobra $k" } }
}

# Por qué Orbit no está entero en esa carpeta, según la lista que trae; nada si lo está.
function Test-Entero([string]$Carpeta) {
  $lista = Join-Path $Carpeta 'resources\orbit-archivos.txt'
  if (-not (Test-Path -LiteralPath $lista)) { return 'no trae su lista' }
  $lineas = [IO.File]::ReadAllLines($lista, [Text.Encoding]::UTF8)
  if ($lineas[-1] -ne "total`t$($lineas.Length - 1)") { return 'la lista está cortada' }
  foreach ($l in $lineas[0..($lineas.Length - 2)]) {
    $mide, $r = $l -split "`t", 2
    $f = New-Object IO.FileInfo (Join-Path $Carpeta $r)
    if (-not $f.Exists) { "falta $r" } elseif ($f.Length -ne [long]$mide) { "no mide lo suyo $r" }
  }
}
