// La ventana, hablando con NSIS. NSIS hace el trabajo; esto mira, pregunta y dibuja.
//   OrbitSetup.exe <ventana de NSIS> <modo> <versión> <carpeta> <temporal> <KB> <instalador> <SHA-512>
// Los avisos entre los dos son eventos de Windows con nombre: ver installer.nsh.
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Threading;

namespace OrbitSetup {
  static class Registro {
    public static string Archivo = Path.Combine(Path.GetTempPath(), "OrbitSetup.log"); static readonly object llave = new object(); static readonly Stopwatch reloj = Stopwatch.StartNew();
    public static void Empezar(string s) { try { File.WriteAllText(Archivo, "", Encoding.UTF8); } catch (IOException) { } catch (UnauthorizedAccessException) { } Apunta(s); }
    public static void Apunta(string s) { lock (llave) try { File.AppendAllText(Archivo, reloj.ElapsedMilliseconds.ToString(CultureInfo.InvariantCulture).PadLeft(7) + " ms  " + s + "\r\n", Encoding.UTF8); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
  }

  sealed class Encargo {
    public string Hwnd, Modo, Version, Hay, Carpeta, Temporal, Exe, Hash; public double Total;
    public bool Quitando { get { return Modo == "desinstalar"; } }
    public static Encargo De(string[] a) {
      var e = new Encargo { Hwnd = a[0], Modo = a[1], Version = a[2], Carpeta = a[3], Temporal = a[4], Exe = a[6], Hash = a[7] };
      double kb; double.TryParse(a[5], NumberStyles.Float, CultureInfo.InvariantCulture, out kb); e.Total = kb * 1024;
      if (e.Modo.StartsWith("encima:", StringComparison.Ordinal)) { e.Hay = e.Modo.Substring(7); e.Modo = "encima"; }
      return e;
    }
  }

  sealed class Ventana : Window {
    public const string App = "Orbit Studio.exe";
    public static double EsperaCierre = 60;
    public static Action<string> Abrir = delegate(string que) { try { Process.Start(que); } catch (Win32Exception) { } catch (FileNotFoundException) { } };
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int s);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool ShutdownBlockReasonCreate(IntPtr h, string s);
    [DllImport("user32.dll")] static extern bool ShutdownBlockReasonDestroy(IntPtr h);

    public readonly Vista V = new Vista(); public readonly Encargo E; readonly Process nsis; readonly Stopwatch reloj = Stopwatch.StartNew();
    volatile bool vista, trabajando, decidido; volatile string fase = ""; double real, visto, vistoFin, finDesde = -1, desde; TimeSpan ultimo; bool terminado, fallido;
    Thread paquete; string paqueteMal; long paqueteMide; string carpeta; bool escritorio = true, asociar = true;
    bool conTrabajo = true, conAjustes = true, conCache; double[] ocupan = { -1, -1, -1 }; bool quedaAlgo, grabacionesFuera;
    string Exe { get { return Path.Combine(E.Carpeta, App); } }

    EventWaitHandle Evento(string n) { try { return EventWaitHandle.OpenExisting("Local\\OrbitSetup" + E.Hwnd + n); } catch (WaitHandleCannotBeOpenedException) { return null; } }
    bool Avisar(string n) { using (var e = Evento(n)) { Registro.Apunta("aviso " + n + (e == null ? " (no hay quien lo oiga)" : "")); if (e == null) return false; e.Set(); return true; } }

    public Ventana(Encargo encargo) {
      E = encargo; carpeta = E.Carpeta; nsis = Abierto.ProcesoDe(E.Hwnd);
      Registro.Empezar(E.Modo + " " + E.Version + (E.Hay == null ? "" : " sobre " + E.Hay));
      Width = Vista.Ancho; Height = Vista.Alto; WindowStyle = WindowStyle.None; ResizeMode = ResizeMode.CanMinimize; WindowStartupLocation = WindowStartupLocation.CenterScreen;
      Background = V.Background; Content = V; TaskbarItemInfo = new TaskbarItemInfo(); Rotular();
      // Otra copia del instalador avisa aquí, y esta pasa delante.
      var delante = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\OrbitSetupDelante");
      new Thread(() => { while (delante.WaitOne()) Dispatcher.BeginInvoke((Action)delegate { if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal; Activate(); }); }) { IsBackground = true }.Start();
      SourceInitialized += delegate {
        var h = new WindowInteropHelper(this).Handle; int ronda = 2, oscuro = 1; DwmSetWindowAttribute(h, 33, ref ronda, 4); DwmSetWindowAttribute(h, 20, ref oscuro, 4);
        // Apagar Windows a media copia dejaría Orbit a medias: se le dice que espere.
        HwndSource.FromHwnd(h).AddHook(delegate(IntPtr w, int m, IntPtr a, IntPtr b, ref bool hecho) { if (m == 0x11 && trabajando) { hecho = true; return IntPtr.Zero; } return IntPtr.Zero; });
      };
      ContentRendered += delegate { if (vista) return; vista = true; Avisar("Lista"); Activate(); if (E.Modo == "actualizar") Preparar(); };
      Closing += delegate(object s, CancelEventArgs e) { if (trabajando) e.Cancel = true; else if (!decidido) { decidido = true; Avisar("Salir"); if (E.Modo == "actualizar" && File.Exists(Exe)) Abrir(Exe); } };
      PreviewKeyDown += delegate(object s, KeyEventArgs e) { if (e.Key != Key.Escape || trabajando) return; e.Handled = true; if (V.Actual.Id == "opciones" || V.Actual.Id == "carpeta") Inicio(); else Close(); };
      V.Cerrar.Click += delegate { Close(); };
      V.Idioma.Click += delegate { T.En = !T.En; Rotular(); Inicio(); };
      if (E.Quitando) new Thread(MedirDatos) { IsBackground = true }.Start();
      else { paquete = new Thread(() => { paqueteMal = Paquete.PorQueNo(E.Exe, E.Hash, out paqueteMide); Registro.Apunta("paquete: " + (paqueteMal ?? "entero") + ", " + paqueteMide + " bytes"); }) { IsBackground = true }; paquete.Start(); }
      if (E.Modo == "actualizar") { V.Poner(Catalogo.Trabajando(true)); V.Avance(0, FaseDe(0)); } else Inicio();
    }
    void Rotular() { Title = E.Modo == "actualizar" || E.Modo == "encima" ? T.R("Actualizar Orbit Studio", "Update Orbit Studio") : E.Quitando ? T.R("Quitar Orbit Studio", "Remove Orbit Studio") : T.R("Instalar Orbit Studio", "Install Orbit Studio"); }

    /// Pone una pantalla con lo que hace cada botón, y el foco donde toca.
    void Poner(Pantalla p, Action principal, Action secundario) {
      Registro.Apunta("pantalla " + p.Id); V.Poner(p);
      if (V.Principal != null) V.Principal.Click += delegate { principal(); };
      if (V.Secundario != null) V.Secundario.Click += delegate { secundario(); };
      var foco = p.Peligro || V.Principal == null ? V.Secundario : V.Principal;
      if (foco != null) Dispatcher.BeginInvoke(DispatcherPriority.Input, (Action)delegate { foco.Focus(); });
      TaskbarItemInfo.ProgressState = p.Id == "fallo" ? TaskbarItemProgressState.Error : TaskbarItemProgressState.None;
    }

    void Inicio() {
      if (E.Quitando) { PantallaQuitar(); return; }
      if (E.Modo != "encima") { Poner(Catalogo.Bienvenida(E.Version, E.Total), Preparar, PantallaOpciones); return; }
      int c = Version_.Comparar(E.Hay, E.Version);
      if (c < 0) Poner(Catalogo.Encima(E.Version, E.Hay), Preparar, Close);
      else if (c == 0) Poner(Catalogo.Reparar(), Preparar, Close);
      else Poner(Catalogo.MasNueva(E.Version, E.Hay), Close, Preparar);
    }

    void PantallaOpciones() {
      var p = Catalogo.Opciones(carpeta, escritorio, asociar); Poner(p, Preparar, Inicio);
      p.Filas[1].Llave.Click += delegate { escritorio = p.Filas[1].Llave.IsChecked == true; }; p.Filas[2].Llave.Click += delegate { asociar = p.Filas[2].Llave.IsChecked == true; };
      p.Filas[0].Accion.Click += delegate { var c = ElegirCarpeta.Preguntar(this, T.R("Dónde instalar Orbit Studio", "Where to install Orbit Studio")); if (c != null) Cambiar(c); };
    }
    /// La elegida, con «\Orbit Studio» siempre detrás: nunca se instala encima de la música de nadie.
    public void Cambiar(string elegida) {
      var c = Rutas.Limpia(elegida.TrimEnd('\\') + "\\"); if (c != null && !c.EndsWith("\\Orbit Studio", StringComparison.OrdinalIgnoreCase)) c += "\\Orbit Studio";
      var no = c == null ? "no es una ruta de disco" : Rutas.PorQueNoInstalar(c, Contenido(c), App) ?? PorQueNoEscribe(c);
      if (no == null) { carpeta = c; PantallaOpciones(); } else { Registro.Apunta("carpeta rechazada: " + no); Poner(Catalogo.CarpetaNoVale(), PantallaOpciones, null); }
    }
    public static string[] Contenido(string c) {
      if (!Directory.Exists(c)) return null;
      try { return Array.ConvertAll(Directory.GetFileSystemEntries(c), Path.GetFileName); } catch (IOException) { return new[] { "?" }; } catch (UnauthorizedAccessException) { return new[] { "?" }; }
    }
    public static string PorQueNoEscribe(string c) {
      var d = c; while (d != null && !Directory.Exists(d)) d = Path.GetDirectoryName(d); if (d == null) return "ese disco no está";
      try { using (new FileStream(Path.Combine(d, "orbit-" + Guid.NewGuid().ToString("N") + ".tmp"), FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) return null; }
      catch (IOException) { return "no se puede escribir ahí"; } catch (UnauthorizedAccessException) { return "no se puede escribir ahí"; }
    }

    // ── Antes de tocar nada: ¿llegó entero?, ¿cabe?, ¿está abierto? ─────────────
    void Preparar() {
      if (E.Quitando) { SiEstaCerrado(); return; }
      // Siempre, y no solo al pulsar «Cambiar»: la carpeta puede venir de /D= o del registro.
      var no = Programa.Instalar(carpeta); if (no != null) { Registro.Apunta("la carpeta no vale: " + no); if (E.Modo == "instalar") Poner(Catalogo.CarpetaNoVale(), PantallaOpciones, null); else Poner(Catalogo.CarpetaNoVale(false), Close, null); return; }
      if (paquete.IsAlive) {
        if (V.Actual.Id != "instalando") V.Poner(Catalogo.Trabajando(true)); V.Avance(0, T.R("Comprobando la descarga", "Checking the download"));
        Luego(120, Preparar); return;
      }
      if (paqueteMal != null) { Poner(Catalogo.Danado(), delegate { Abrir("https://github.com/watskybelfort/Orbit-Studio/releases/latest"); Close(); }, Close); return; }
      double pide, queda;
      if (Disco.Falta(Disco.Hace(E.Temporal, carpeta, Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), paqueteMide, E.Total, Mide(E.Exe)), out pide, out queda)) {
        Registro.Apunta("no cabe: pide " + pide.ToString("0", CultureInfo.InvariantCulture) + " y quedan " + queda.ToString("0", CultureInfo.InvariantCulture)); Poner(Catalogo.SinSitio(pide, queda), Preparar, VerRegistro); return;
      }
      SiEstaCerrado();
    }
    static double Mide(string f) { try { return new FileInfo(f).Length; } catch (IOException) { return 0; } }
    void Luego(int ms, Action que) { var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(ms) }; t.Tick += delegate { t.Stop(); if (!decidido) que(); }; t.Start(); }
    void VerRegistro() { Abrir(Registro.Archivo); }

    void SiEstaCerrado() {
      if (!Abierto.Esta(Exe)) { Empezar(); return; }
      if (E.Modo == "actualizar") { Esperar(reloj.Elapsed.TotalSeconds + EsperaCierre); return; } // ya se está cerrando: lo pidió ella
      Poner(Catalogo.OrbitAbierto(), PedirYEsperar, Close);
    }
    void PedirYEsperar() { Registro.Apunta("se pide el cierre a " + Abierto.PedirCierre(Exe) + " ventana(s)"); Esperar(reloj.Elapsed.TotalSeconds + EsperaCierre); }
    void Esperar(double hasta) {
      if (!Abierto.Esta(Exe)) { Empezar(); return; }
      if (reloj.Elapsed.TotalSeconds > hasta) { Poner(Catalogo.SigueAbierto(), PedirYEsperar, Close); return; }
      if (V.Actual.Id != "esperando") Poner(Catalogo.EsperandoCierre(), null, Close);
      var esta = V.Actual; Luego(250, delegate { if (V.Actual == esta) Esperar(hasta); });
    }

    // ── El trabajo lo hace NSIS; aquí se mide ───────────────────────────────────
    void Empezar() {
      if (decidido) return;
      if (!E.Quitando) EscribirOpciones();
      decidido = trabajando = true; Registro.Apunta("empieza"); V.Poner(Catalogo.Trabajando(false)); fase = FaseDe(0); V.Avance(0, fase);
      TaskbarItemInfo.ProgressState = TaskbarItemProgressState.Normal;
      ShutdownBlockReasonCreate(new WindowInteropHelper(this).Handle, E.Quitando ? T.R("Quitando Orbit Studio", "Removing Orbit Studio") : T.R("Instalando Orbit Studio", "Installing Orbit Studio"));
      desde = reloj.Elapsed.TotalSeconds; double antes = E.Quitando ? Medir(E.Carpeta) : 0;
      if (!Avisar("Adelante")) { Fallar(); return; }
      CompositionTarget.Rendering += Fotograma; new Thread(() => Mirar(antes)) { IsBackground = true }.Start();
    }
    /// En UTF-16 con su marca: sin ella, NSIS lee mal una carpeta con eñes o tildes.
    void EscribirOpciones() {
      File.WriteAllText(Path.Combine(E.Temporal, "orbit.ini"), "[opciones]\r\ncarpeta=" + (E.Modo == "instalar" && carpeta != E.Carpeta ? carpeta : "") + "\r\n" +
        (E.Modo == "instalar" ? "escritorio=" + (escritorio ? 1 : 0) + "\r\nasociar=" + (asociar ? 1 : 0) + "\r\n" : "") + (E.Modo == "actualizar" && T.Guardado != "" ? "" : "idioma=" + (T.En ? "en" : "es") + "\r\n"), Encoding.Unicode);
    }
    string FaseDe(int etapa) {
      if (E.Quitando) return T.R("Quitando Orbit", "Removing Orbit");
      if (E.Modo == "actualizar") return T.R("Actualizando a la " + E.Version + ". Se abre solo al terminar.", "Updating to " + E.Version + ". It reopens by itself.");
      return etapa == 0 ? T.R("Preparando los archivos", "Unpacking") : etapa == 1 ? T.R("Copiando Orbit", "Copying Orbit") : T.R("Últimos detalles", "Finishing up");
    }
    static double Medir(string d) { double s = 0; try { foreach (var f in new DirectoryInfo(d).EnumerateFiles("*", SearchOption.AllDirectories)) s += f.Length; } catch (IOException) { } catch (UnauthorizedAccessException) { } return s; }
    // Por bytes en disco: hasta el 94 % descomprimir; cambiar una versión por otra y registrar, el resto.
    void Mirar(double antes) {
      var fin = Evento("Fin"); var mal = Evento("Fallo"); var cuales = fin == null || mal == null ? null : new WaitHandle[] { fin, mal };
      while (true) {
        double hecho;
        if (E.Quitando) hecho = antes <= 0 ? 0.5 : 0.9 * (1 - Math.Min(1, Medir(E.Carpeta) / antes));
        else { hecho = 0.94 * Math.Min(1, Medir(Path.Combine(carpeta, Motor.Nueva)) / Math.Max(1, E.Total)); }
        if (hecho > real) real = hecho; // nunca hacia atrás
        fase = FaseDe(real <= 0 ? 0 : real < 0.93 ? 1 : 2);
        int r = cuales == null ? 1 : WaitHandle.WaitAny(cuales, 120);
        if (r == WaitHandle.WaitTimeout && nsis != null && nsis.HasExited) r = fin.WaitOne(0) ? 0 : 1; // se fue sin decir nada
        if (r == WaitHandle.WaitTimeout) continue;
        if (r == 0 && E.Quitando) QuitarDatos();
        Registro.Apunta(r == 0 ? "terminado" : "NSIS no pudo"); if (r == 0) { real = 1; terminado = true; } else { fallido = true; } return;
      }
    }
    void Fotograma(object s, EventArgs e) {
      var t = ((RenderingEventArgs)e).RenderingTime; if (t == ultimo) return; double dt = Math.Max(0, Math.Min(0.25, (t - ultimo).TotalSeconds)); ultimo = t; double ahora = reloj.Elapsed.TotalSeconds;
      if (fallido) { CompositionTarget.Rendering -= Fotograma; Fallar(); return; }
      double entrada = Recursos.Quieto ? 1 : Math.Min(1, (ahora - desde) / 0.5); entrada = 1 - Math.Pow(1 - entrada, 3);
      if (terminado && finDesde < 0) { finDesde = ahora; vistoFin = visto; }
      if (Recursos.Quieto) visto = real;
      else if (finDesde < 0) visto += Math.Max(0, real - visto) * (1 - Math.Exp(-dt / 0.22));
      else visto = Math.Max(visto, vistoFin + (1 - vistoFin) * (1 - Math.Pow(1 - Math.Min(1, (ahora - finDesde) / 0.6), 3)));
      V.Emb.Progreso = entrada < 1 ? 1 - entrada + visto * entrada : visto; V.Emb.Pista = entrada; V.Emb.Pulso = Recursos.Quieto ? 0 : entrada; V.Emb.Pintar(ahora); V.Avance(visto, fase); TaskbarItemInfo.ProgressValue = visto;
      if (visto >= 1 && terminado && (Recursos.Quieto || ahora - desde > 1.2)) { CompositionTarget.Rendering -= Fotograma; Terminar(); }
    }
    void Soltar() { trabajando = false; ShutdownBlockReasonDestroy(new WindowInteropHelper(this).Handle); }
    void Terminar() {
      Soltar();
      if (E.Quitando) Poner(Catalogo.Adios(grabacionesFuera, quedaAlgo), Close, VerRegistro);
      else if (E.Modo == "actualizar") { Avisar("Abrir"); Close(); }
      else Poner(Catalogo.Listo(E.Version), delegate { Avisar("Abrir"); Close(); }, Close);
    }
    void Fallar() { Soltar(); Poner(Catalogo.Fallo(E.Quitando, Porque()), Close, VerRegistro); }
    /// Lo que NSIS dejó dicho al fallar: «a medias», «otro», o nada si todo quedó como estaba.
    string Porque() { // al quitar, orbit.ini lo crea Windows y sale sin marca, en ANSI
      try { var m = Regex.Match(File.ReadAllText(Path.Combine(E.Temporal, "orbit.ini"), Encoding.Default), @"^\[fin\]\r?\nporque=(.*?)\r?$", RegexOptions.Multiline); return m.Success ? m.Groups[1].Value : ""; }
      catch (IOException) { return ""; } catch (UnauthorizedAccessException) { return ""; }
    }

    // ── Quitar ──────────────────────────────────────────────────────────────────
    void PantallaQuitar() {
      var p = Catalogo.Quitar(ocupan[0], ocupan[1], ocupan[2], conTrabajo, conAjustes, conCache); Poner(p, Preparar, Close);
      p.Filas[0].Llave.Click += delegate { conTrabajo = p.Filas[0].Llave.IsChecked == true; }; p.Filas[1].Llave.Click += delegate { conAjustes = p.Filas[1].Llave.IsChecked == true; }; p.Filas[2].Llave.Click += delegate { conCache = p.Filas[2].Llave.IsChecked == true; };
    }
    void MedirDatos() {
      var g = new[] { Datos.Trabajo, Datos.Ajustes, Datos.Cache };
      for (int i = 0; i < 3; i++) {
        ocupan[i] = Datos.Ocupa(g[i]); int k = i;
        Dispatcher.BeginInvoke((Action)delegate { if (V.Actual.Id != "desinstalar") return; var l = V.Actual.Filas[k].Letra; l.Text = k == 0 ? Catalogo.DetalleTrabajo(ocupan[0]) : k == 1 ? Catalogo.DetalleAjustes(ocupan[1]) : Catalogo.DetalleCache(ocupan[2]); });
      }
    }
    /// Solo después de que NSIS haya quitado el programa, y solo lo que se apagó en la pantalla.
    void QuitarDatos() {
      if (!conCache) quedaAlgo |= Datos.Quitar(Datos.Cache, Registro.Apunta).Count > 0;
      if (!conAjustes) quedaAlgo |= Datos.Quitar(Datos.Ajustes, Registro.Apunta).Count > 0;
      if (!conTrabajo) { var quedan = Datos.Quitar(Datos.Trabajo, Registro.Apunta); quedaAlgo |= quedan.Count > 0; grabacionesFuera = !quedan.Contains("recordings"); }
    }
  }

  /// El selector de carpetas de Windows, el moderno.
  static class ElegirCarpeta {
    [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class Dialogo { }
    [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDialogo {
      [PreserveSig] int Show(IntPtr h); void SetFileTypes(uint n, IntPtr t); void SetFileTypeIndex(uint i); void GetFileTypeIndex(out uint i); void Advise(IntPtr e, out uint c); void Unadvise(uint c);
      void SetOptions(uint o); void GetOptions(out uint o); void SetDefaultFolder(IElemento e); void SetFolder(IElemento e); void GetFolder(out IElemento e); void GetCurrentSelection(out IElemento e);
      void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string s); void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string s); void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string s);
      void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string s); void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string s); void GetResult(out IElemento e);
    }
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IElemento {
      void BindToHandler(IntPtr c, ref Guid b, ref Guid i, out IntPtr o); void GetParent(out IElemento e); void GetDisplayName(uint n, [MarshalAs(UnmanagedType.LPWStr)] out string s);
    }
    static IDialogo Nuevo(string titulo) { var d = (IDialogo)new Dialogo(); uint o; d.GetOptions(out o); d.SetOptions(o | 0x20 | 0x40); d.SetTitle(titulo); return d; }
    /// Sin enseñarlo: ¿sabe Windows crearlo con estas opciones? Lo usan las pruebas.
    public static bool Sirve() { uint o; Nuevo("Orbit").GetOptions(out o); return (o & 0x20) != 0; }
    public static string Preguntar(Window w, string titulo) {
      var d = Nuevo(titulo); if (d.Show(new WindowInteropHelper(w).Handle) != 0) return null;
      IElemento e; string s; d.GetResult(out e); e.GetDisplayName(0x80058000, out s); return s;
    }
  }
}
