// Pruebas de la ventana, sin instalar nada. Es OTRO programa: el que viaja en el instalador no lleva esto.
//   OrbitPruebas.exe --validar <carpeta>    las rutas malas, contra las funciones que validan (no hay nada que borrar)
//   OrbitPruebas.exe --pintar <carpeta>     cada pantalla a PNG, en dos idiomas y tres escalas, y mira que nada se corte
//   OrbitPruebas.exe --mover <carpeta>      poner, actualizar y quitar, con un Orbit de mentira
//   OrbitPruebas.exe --cortar <carpeta>     lo mismo, fallando y muriendo en cada paso
//   OrbitPruebas.exe --recorrer <carpeta>   el recorrido entero, con un NSIS de mentira y carpetas de mentira
//   OrbitPruebas.exe --escondido <args…>    lo mismo, en un escritorio de Windows aparte: no se ve nada
// <carpeta> ha de ser nueva, estar en la temporal y llamarse «orbit-ventana-…».
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Path = System.IO.Path;

namespace OrbitSetup {
  static class Pruebas {
    static int mal; internal static string caso = "";
    internal static void Dice(bool bien, string que) { if (!bien) mal++; Console.WriteLine((bien ? "bien  " : "MAL   ") + caso + que); }
    static string Mia(string c) {
      var r = Rutas.Limpia(c); var t = Rutas.Limpia(Path.GetTempPath());
      if (r == null || !r.StartsWith(t + "\\", StringComparison.OrdinalIgnoreCase) || !Path.GetFileName(r).StartsWith("orbit-ventana-", StringComparison.Ordinal) || !Directory.Exists(r)) throw new ArgumentException("esa carpeta no es de pruebas");
      return r;
    }

    [STAThread] static int Main(string[] a) {
      Console.OutputEncoding = Encoding.UTF8;
      try {
        if (a[0] == "--escondido") return Escondido(a.Skip(1).ToArray());
        var c = Mia(a[1]); Registro.Archivo = Path.Combine(c, "registro.log");
        if (a[0] == "--validar") Validar(c); else if (a[0] == "--pintar") Pintar(c); else if (a[0] == "--mover") PruebasMotor.Todo(c, false); else if (a[0] == "--cortar") PruebasMotor.Todo(c, true); else if (a[0] == "--recorrer") Recorrer(c); else if (a[0] == "--morir") { PruebasMotor.Morir(c, a[2], int.Parse(a[3]), a[4]); return 0; } else if (a[0] == "--orbit") { OrbitDeMentira(a.Contains("terco")); return 0; } else return 2;
      } catch (Exception e) { Console.WriteLine("MAL   " + caso + e); return 1; }
      Console.WriteLine(mal == 0 ? "todo bien" : mal + " mal"); return mal == 0 ? 0 : 1;
    }

    // ── Rutas ───────────────────────────────────────────────────────────────────
    static void Validar(string c) {
      var casa = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile); var con = new[] { Ventana.App, "resources" };
      string[] malas = { null, "", " ", ".", "..", "\\", "/", "C:", "C:\\", "C:/", "c:\\\\", "D:\\", "Orbit Studio", "..\\Orbit Studio", "C:\\a\\..\\Orbit Studio", "C:\\a\\.\\Orbit Studio", "\\\\servidor\\x\\Orbit Studio", "\\\\?\\C:\\Orbit Studio",
        "C:\\*\\Orbit Studio", "C:\\a:b\\Orbit Studio", casa, casa + "\\", casa.ToUpperInvariant(), casa + "\\.", Path.GetDirectoryName(casa), Environment.GetFolderPath(Environment.SpecialFolder.Windows), Environment.GetFolderPath(Environment.SpecialFolder.MyMusic),
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) + "\\Programs", Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Path.GetTempPath() };
      foreach (var m in malas) {
        caso = "«" + (m == null ? "(nada)" : m.Length > 40 ? "…" + m.Substring(m.Length - 24) : m).Replace(Environment.UserName, "yo") + "»: ";
        Dice(Rutas.PorQueNoQuitar(m, con, Ventana.App) != null, "no se quita el programa de ahí");
        Dice(Rutas.PorQueNoInstalar(m, null, Ventana.App) != null, "no se instala ahí");
        Dice(Rutas.PorQueNoBorrar(m, Datos.Final, "models", Datos.Cache.Nombres) != null, "no es la carpeta de datos");
        Dice(Rutas.PorQueNoBorrar("C:\\x\\@orbit\\desktop", Datos.Final, m, Datos.Cache.Nombres) != null, "no es un nombre que se borre");
      }
      caso = "nombre corto de Windows: "; var corto = new StringBuilder(300); GetShortPathNameW(casa, corto, 300);
      Dice(Rutas.PorQueNoQuitar(corto.ToString(), con, Ventana.App) != null && string.Equals(Rutas.Limpia(corto.ToString()), casa, StringComparison.OrdinalIgnoreCase), "la carpeta de la persona se reconoce también así");
      caso = "buenas: ";
      Dice(Rutas.PorQueNoQuitar("C:\\Programas\\Señal Ñ\\Orbit Studio", con, Ventana.App) == null, "la de Orbit, con espacios y eñes");
      Dice(Rutas.PorQueNoQuitar("C:\\x\\@orbitdesktop\\", con, Ventana.App) == null, "la de las versiones de antes");
      Dice(Rutas.PorQueNoInstalar("D:\\Música\\Orbit Studio", null, Ventana.App) == null, "una nueva"); Dice(Rutas.PorQueNoInstalar("D:\\x\\Orbit Studio", con, Ventana.App) == null, "encima de Orbit");
      foreach (var g in new[] { Datos.Trabajo, Datos.Ajustes, Datos.Cache }) foreach (var n in g.Nombres) Dice(Rutas.PorQueNoBorrar("C:\\x\\@orbit\\desktop", Datos.Final, n, g.Nombres) == null, g.Id + "/" + n);
      caso = "se niega: ";
      Dice(Rutas.PorQueNoQuitar("C:\\x\\Orbit Studio", new[] { "cancion.wav" }, Ventana.App) != null, "dentro no está Orbit"); Dice(Rutas.PorQueNoQuitar("C:\\x\\Orbit Studio", null, Ventana.App) != null, "no existe");
      Dice(Rutas.PorQueNoInstalar("C:\\x\\Orbit Studio", new[] { "cancion.wav" }, Ventana.App) != null, "carpeta con cosas de otro"); Dice(Rutas.PorQueNoInstalar("C:\\x\\Musica", null, Ventana.App) != null && Rutas.PorQueNoInstalar("C:\\x\\Musica", new string[0], Ventana.App) != null, "no acaba en Orbit Studio");
      Dice(Rutas.PorQueNoInstalar("C:\\x\\Programa viejo", con, Ventana.App) == null && Rutas.PorQueNoInstalar("C:\\x\\Programa viejo", new[] { "Uninstall " + Ventana.App, "a.wav" }, Ventana.App) == null, "acaba en otra cosa, pero Orbit ya está ahí"); foreach (var m in new[] { "C:\\", casa, Path.GetTempPath(), Path.GetDirectoryName(casa) }) Dice(Rutas.PorQueNoInstalar(m, con, Ventana.App) != null, "aunque dentro haya un Orbit.exe suelto");
      Dice(Rutas.PorQueNoInstalar("C:\\" + new string('x', 120) + "\\Orbit Studio", null, Ventana.App) != null, "ruta larguísima");
      foreach (var n in new[] { "Models", "models\\..", "models/x", "..\\models", "cancion.orbit", "*", "models " }) Dice(Rutas.PorQueNoBorrar("C:\\x\\@orbit\\desktop", Datos.Final, n, Datos.Cache.Nombres) != null, "«" + n + "»");
      Dice(Rutas.PorQueNoBorrar("C:\\x\\desktop", Datos.Final, "models", Datos.Cache.Nombres) != null, "otra carpeta de datos");
      Dice(!Datos.Trabajo.Nombres.Intersect(Datos.Ajustes.Nombres.Concat(Datos.Cache.Nombres)).Any(), "ningún nombre en dos grupos");
      caso = "versiones: ";
      Dice(Version_.Comparar("3.24.0", "4.0.0") < 0 && Version_.Comparar("4.10.0", "4.9.0") > 0 && Version_.Comparar("4.1.0", "4.1.0") == 0 && Version_.Comparar("4.1.0-beta.1", "4.1.0") < 0, "orden");
      caso = "paquete: "; long mide; string hash; var exe = InstaladorDeMentira(c, out hash);
      Dice(Paquete.PorQueNo(exe, hash, out mide) == null && mide > 32, "entero"); Dice(Paquete.PorQueNo(exe, hash.Replace('A', 'B'), out mide) != null, "otro SHA-512");
      var b = File.ReadAllBytes(exe); b[b.Length - 200] ^= 1; File.WriteAllBytes(exe + "2", b); Dice(Paquete.PorQueNo(exe + "2", hash, out mide) != null, "un byte cambiado");
      File.WriteAllBytes(exe + "3", b.Take(b.Length - 3000).ToArray()); Dice(Paquete.PorQueNo(exe + "3", hash, out mide) != null, "cortado"); Dice(Paquete.PorQueNo(exe + "no", hash, out mide) != null, "no está");
      foreach (var m in new[] { "C:\\", "..", "", casa, "D:\\Musica" }) Dice(Programa.Comprobar(new[] { "--comprobar", exe, hash, m, c, "1" }) == 12, "en silencio también se mira la carpeta"); Dice(Programa.Comprobar(new[] { "--comprobar", exe, hash, Path.Combine(c, "Orbit Studio"), c, "1" }) == 0, "y una buena sigue");
      caso = "la que consta en el registro: "; foreach (var m in new[] { "C:\\", "", "\"", "..\\Orbit Studio", casa, "C:\\x\\Musica", "?:\\x\\Orbit Studio" }) Dice(Programa.Sirve(m) == 3, "«" + (m == casa ? "la persona" : m) + "» no sirve, y se vuelve a la de siempre");
      { var letra = "ZYXWVUTSRQPONM".FirstOrDefault(l => !Directory.Exists(l + ":\\")); if (letra != 0) Dice(Programa.Sirve(letra + ":\\Orbit Studio") == 3, "un disco que ya no está, tampoco"); } Dice(Programa.Sirve(Path.Combine(c, "Orbit Studio")) == 0, "una buena, sí");
      caso = "sitio: "; var hace = Disco.Hace("C:\\t", "C:\\p", "C:\\l", 201, 498, 202); Dice(hace.Count == 1 && hace["C:\\"] == 201 + 498 + 202, "todo en el mismo disco");
      hace = Disco.Hace("C:\\t", "D:\\p", "C:\\l", 201, 498, 202); Dice(hace["D:\\"] == 498 && hace["C:\\"] == 403, "en dos");
      double pide, queda; var libre = Disco.Libre; Disco.Libre = r => r == "D:\\" ? 100 : 1e12; Dice(Disco.Falta(hace, out pide, out queda) && pide == 498 && queda == 100, "falta en el segundo"); Disco.Libre = libre;
      caso = "Windows: "; Dice(ElegirCarpeta.Sirve(), "el selector de carpetas se puede crear");
      Dice(T.EsEspanol("es-CO") && T.EsEspanol("es") && !T.EsEspanol("en-US") && !T.EsEspanol("est-EE"), "idioma"); caso = "";
    }

    [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern int GetShortPathNameW(string l, StringBuilder s, int n);
    static string InstaladorDeMentira(string c, out string hash) {
      var al = new Random(7); var cuerpo = new byte[70000]; al.NextBytes(cuerpo); var p = new MemoryStream(); var cab = new byte[20];
      BitConverter.GetBytes((long)60000).CopyTo(cab, 0); BitConverter.GetBytes((long)10000).CopyTo(cab, 8);
      uint crc = 0xFFFFFFFF; foreach (var x in cab) { crc ^= x; for (int k = 0; k < 8; k++) crc = (crc & 1) != 0 ? (crc >> 1) ^ 0xEDB88320 : crc >> 1; }
      p.Write(new byte[] { 0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C, 0, 4 }, 0, 8); p.Write(BitConverter.GetBytes(~crc), 0, 4); p.Write(cab, 0, 20); p.Write(cuerpo, 0, cuerpo.Length);
      using (var h = SHA512.Create()) hash = BitConverter.ToString(h.ComputeHash(p.ToArray())).Replace("-", "");
      var f = Path.Combine(c, "instalador.bin");
      using (var s = File.Create(f)) { var ruido = new byte[(1 << 20) - 9]; al.NextBytes(ruido); s.Write(ruido, 0, ruido.Length); s.Write(new byte[] { 0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C, 1, 1 }, 0, 8); s.Write(p.ToArray(), 0, (int)p.Length); s.Write(ruido, 0, 100); }
      return f;
    }

    // ── Imágenes ────────────────────────────────────────────────────────────────
    static IEnumerable<KeyValuePair<string, Pantalla>> Pantallas() {
      Func<string, Pantalla, KeyValuePair<string, Pantalla>> x = (n, p) => new KeyValuePair<string, Pantalla>(n, p); const string v = "4.10.0";
      yield return x("01-bienvenida", Catalogo.Bienvenida(v, 497.8e6)); yield return x("02-encima", Catalogo.Encima(v, "3.24.0")); yield return x("03-reparar", Catalogo.Reparar()); yield return x("04-masnueva", Catalogo.MasNueva(v, "4.11.0"));
      yield return x("05-opciones", Catalogo.Opciones(@"D:\Programas\Orbit Studio", true, false)); yield return x("06-abierto", Catalogo.OrbitAbierto()); yield return x("07-esperando", Catalogo.EsperandoCierre()); yield return x("08-sigueabierto", Catalogo.SigueAbierto());
      yield return x("09-instalando", Catalogo.Trabajando(false)); yield return x("10-actualizando", Catalogo.Trabajando(false)); yield return x("11-listo", Catalogo.Listo(v)); yield return x("12-sinsitio", Catalogo.SinSitio(1.4e9, 640e6)); yield return x("13-danado", Catalogo.Danado());
      yield return x("14-carpeta", Catalogo.CarpetaNoVale()); yield return x("15-fallo", Catalogo.Fallo(false)); yield return x("15b-amedias", Catalogo.Fallo(false, "a medias")); yield return x("17b-quitaramedias", Catalogo.Fallo(true, "a medias")); yield return x("15c-otro", Catalogo.Fallo(false, "otro")); yield return x("16-quitar", Catalogo.Quitar(9.6e9, 41e6, 1.1e9, true, true, false)); yield return x("17-nopudoquitar", Catalogo.Fallo(true)); yield return x("18-adios", Catalogo.Adios(false, false)); yield return x("19-adios-papelera", Catalogo.Adios(true, true));
    }
    static IEnumerable<DependencyObject> Todo(DependencyObject o) { yield return o; for (int i = 0; i < VisualTreeHelper.GetChildrenCount(o); i++) foreach (var h in Todo(VisualTreeHelper.GetChild(o, i))) yield return h; }
    static void Pintar(string c) {
      Recursos.SacarLetra(c); double principal = -1;
      foreach (var modo in new[] { "", "contraste-" }) foreach (var en in new[] { false, true }) {
        T.En = en; Recursos.Contraste = modo != "";
        foreach (var x in Pantallas()) {
          var p = x.Value; var v = new Vista(); if (p.Porcentaje) { p.Progreso = x.Key.StartsWith("09", StringComparison.Ordinal) ? 0.64 : 0.38; }
          v.Poner(p); if (p.Porcentaje) v.Avance(p.Progreso, x.Key.StartsWith("09", StringComparison.Ordinal) ? T.R("Copiando Orbit", "Copying Orbit") : T.R("Actualizando a la 4.10.0. Se abre solo al terminar.", "Updating to 4.10.0. It reopens by itself."));
          v.Measure(new Size(Vista.Ancho, Vista.Alto)); v.Arrange(new Rect(0, 0, Vista.Ancho, Vista.Alto)); v.UpdateLayout();
          foreach (var f in p.Filas) if (f.Llave != null) { var on = (Border)f.Llave.Template.FindName("On", f.Llave); var t = (TranslateTransform)f.Llave.Template.FindName("X", f.Llave); bool si = f.Llave.IsChecked == true; on.BeginAnimation(UIElement.OpacityProperty, null); on.Opacity = si ? 1 : 0; t.BeginAnimation(TranslateTransform.XProperty, null); t.X = si ? 14 : 0; }
          v.UpdateLayout(); caso = modo + x.Key + "-" + (en ? "en" : "es") + ": "; int antes = mal; var cajas = new List<KeyValuePair<string, Rect>>();
          foreach (var t in Todo(v).OfType<TextBlock>().Where(t => t.Text != "")) {
            var r = t.TransformToAncestor(v).TransformBounds(new Rect(0, 0, t.ActualWidth, t.ActualHeight)); cajas.Add(new KeyValuePair<string, Rect>(t.Text, r));
            if (r.Left < 12 || r.Right > Vista.Ancho - 12 || r.Top < 0 || r.Bottom > Vista.Alto - 6) Dice(false, "se sale «" + t.Text + "»");
            var libre = new TextBlock { Text = t.Text, FontFamily = t.FontFamily, FontSize = t.FontSize, FontWeight = t.FontWeight }; libre.Measure(new Size(9999, 9999));
            if (t.TextWrapping == TextWrapping.NoWrap && libre.DesiredSize.Width > t.ActualWidth + 1) Dice(false, "se corta «" + t.Text + "»");
            // Una palabra sola en la última línea: se ve a descuido.
            if (t.TextWrapping == TextWrapping.Wrap && t.ActualHeight > t.LineHeight * 3.5) Dice(false, "más de tres líneas «" + t.Text + "»");
          }
          for (int i = 0; i < cajas.Count; i++) for (int k = i + 1; k < cajas.Count; k++) { var r = Rect.Intersect(cajas[i].Value, cajas[k].Value); if (!r.IsEmpty && r.Width > 1 && r.Height > 1) Dice(false, "se pisan «" + cajas[i].Key + "» y «" + cajas[k].Key + "»"); }
          if (v.Principal != null) { double y = v.Principal.TransformToAncestor(v).Transform(new Point(0, 0)).Y; if (principal < 0) principal = y; if (Math.Abs(y - principal) > 0.6) Dice(false, "el botón salta de " + principal + " a " + y); }
          if (mal == antes) Dice(true, "cabe todo, en su sitio");
          foreach (var esc in modo == "" ? new[] { 1.0, 1.5, 2.0 } : new[] { 1.0 }) {
            var b = new RenderTargetBitmap((int)(Vista.Ancho * esc), (int)(Vista.Alto * esc), 96 * esc, 96 * esc, PixelFormats.Pbgra32); b.Render(v); var e = new PngBitmapEncoder(); e.Frames.Add(BitmapFrame.Create(b));
            using (var s = File.Create(Path.Combine(c, modo + x.Key + "-" + (en ? "en" : "es") + "-" + (int)(esc * 100) + ".png"))) e.Save(s);
          }
        }
      }
      caso = "";
    }

    // ── El recorrido, con todo de mentira ───────────────────────────────────────
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    static void OrbitDeMentira(bool terco) {
      var w = new Window { Title = "Orbit Studio", Width = 300, Height = 200, ShowActivated = false }; if (terco) w.Closing += (s, e) => e.Cancel = true;
      w.Loaded += delegate { Console.WriteLine(new WindowInteropHelper(w).Handle.ToInt64()); Console.Out.Flush(); };
      var t = new DispatcherTimer { Interval = TimeSpan.FromSeconds(60) }; t.Tick += delegate { Environment.Exit(9); }; t.Start(); new Application().Run(w);
    }
    static Process Lanzar(string exe, string args, string c, out string hwnd) {
      // En el mismo escritorio que esta prueba: hereda el suyo.
      var p = Process.Start(new ProcessStartInfo(exe, "--orbit \"" + c + "\" " + args) { UseShellExecute = false, RedirectStandardOutput = true }); hwnd = p.StandardOutput.ReadLine(); return p;
    }

    sealed class Mundo {
      public string Raiz, Temporal, Destino, Exe, Hash, Hwnd; public Dictionary<string, EventWaitHandle> Ev = new Dictionary<string, EventWaitHandle>(); public List<string> Abiertos = new List<string>(), Vistas = new List<string>(); public List<double> Avances = new List<double>();
      public bool Dio(string n) { return Ev[n].WaitOne(0); }
      public void Suelta() { foreach (var e in Ev.Values) e.Dispose(); }
    }
    static int cuenta;
    static Mundo Nuevo(string c, string nombre, string hwnd = null) {
      caso = nombre + ": "; var m = new Mundo { Raiz = Path.Combine(c, "caso" + ++cuenta), Hwnd = hwnd ?? "0" + cuenta }; m.Temporal = Path.Combine(m.Raiz, "ns ñ"); m.Destino = Path.Combine(m.Raiz, "Programas ñ", "Orbit Studio");
      Directory.CreateDirectory(m.Temporal); Directory.CreateDirectory(m.Destino); m.Exe = InstaladorDeMentira(m.Raiz, out m.Hash);
      foreach (var n in new[] { "Lista", "Adelante", "Salir", "Fin", "Fallo", "Abrir" }) m.Ev[n] = new EventWaitHandle(false, EventResetMode.ManualReset, "Local\\OrbitSetup" + m.Hwnd + n);
      Ventana.Abrir = q => m.Abiertos.Add(q); Datos.Raiz = null; Datos.Local = null; Datos.Papelera = r => { throw new InvalidOperationException("sin papelera en esta prueba"); };
      return m;
    }
    static void Copia(Mundo m, int kb) { // lo que haría NSIS: descomprimir, poner en su sitio, avisar
      var z = Path.Combine(m.Destino, Motor.Nueva); Directory.CreateDirectory(z);
      for (int i = 0; i < 4; i++) { File.WriteAllBytes(Path.Combine(z, "f" + i), new byte[kb * 256]); Thread.Sleep(150); }
      for (int i = 0; i < 4; i++) { File.Move(Path.Combine(z, "f" + i), Path.Combine(m.Destino, "f" + i)); Thread.Sleep(40); }
    }
    static void Pulsar(Button b) { b.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent, b)); }

    /// Abre la ventana de verdad y va contestando en cada pantalla hasta que se cierra.
    static void Correr(Mundo m, string modo, int kb, Action<Ventana, string> alVer, Action nsis) {
      var v = new Ventana(Encargo.De(new[] { m.Hwnd, modo, "4.1.0", m.Destino, m.Temporal, kb.ToString(), m.Exe, m.Hash })); string ultima = null; var limite = Stopwatch.StartNew();
      var hilo = new Thread(() => { if (m.Ev["Adelante"].WaitOne(25000) && nsis != null) nsis(); }) { IsBackground = true }; hilo.Start();
      var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(40) };
      t.Tick += delegate {
        var id = v.V.Actual.Id; if (id == "instalando") m.Avances.Add(v.V.Emb.Pista >= 1 ? v.V.Emb.Progreso : 0);
        if (limite.Elapsed.TotalSeconds > 25) { Dice(false, "no acaba; se quedó en " + id); Environment.Exit(1); }
        if (id == ultima || !v.IsLoaded || !m.Dio("Lista")) return; ultima = id; m.Vistas.Add(id); alVer(v, id);
      };
      t.Start(); v.ShowDialog(); t.Stop();
    }
    static void Datitos(Mundo m) {
      Datos.Raiz = Path.Combine(m.Raiz, "Roaming", "@orbit", "desktop"); Datos.Local = Path.Combine(m.Raiz, "Local");
      foreach (var n in Datos.Trabajo.Nombres.Concat(Datos.Ajustes.Nombres).Concat(Datos.Cache.Nombres).Concat(new[] { "algo-nuevo", "mis-beats" })) { var d = Path.Combine(Datos.Raiz, n); if (n.Contains(".") || n == "DIPS" || n == "Preferences") { Directory.CreateDirectory(Datos.Raiz); File.WriteAllText(d, "x"); } else { Directory.CreateDirectory(Path.Combine(d, "sub")); File.WriteAllText(Path.Combine(d, "sub", "a.bin"), "x"); } }
      File.WriteAllText(Path.Combine(Datos.Raiz, "cancion.orbit"), "x"); foreach (var n in new[] { Datos.Descargas, "Otra app" }) { Directory.CreateDirectory(Path.Combine(Datos.Local, n)); File.WriteAllText(Path.Combine(Datos.Local, n, "installer.exe"), "x"); }
    }
    static bool Hay(string r) { return File.Exists(r) || Directory.Exists(r); }
    static bool Estan(IEnumerable<string> n) { return n.All(x => Hay(Path.Combine(Datos.Raiz, x))); }
    static bool Ninguno(IEnumerable<string> n) { return !n.Any(x => Hay(Path.Combine(Datos.Raiz, x))); }

    [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool WritePrivateProfileStringW(string s, string k, string v, string f); // lo que usa WriteINIStr
    static void Recorrer(string c) {
      Recursos.SacarLetra(c); Recursos.Quieto = false; Mundo m; new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown }; Ventana.EsperaCierre = 2; const int KB = 512;
      m = Nuevo(c, "instalar"); var elegida = Path.Combine(m.Raiz, "Mi carpeta ñ");
      { bool carpeta = false; Correr(m, "instalar", KB, (v, id) => {
          if (id == "bienvenida") Pulsar(v.V.Secundario);
          else if (id == "opciones" && !carpeta) { carpeta = true; v.V.Actual.Filas[1].Llave.IsChecked = false; v.V.Actual.Filas[1].Llave.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent)); v.Cambiar(elegida); m.Destino = Path.Combine(elegida, "Orbit Studio"); v.Dispatcher.BeginInvoke(DispatcherPriority.Background, (Action)delegate { Pulsar(v.V.Principal); }); }
          else if (id == "listo") Pulsar(v.V.Principal);
        }, delegate { Directory.CreateDirectory(m.Destino); Copia(m, KB); m.Ev["Fin"].Set(); }); }
      Dice(m.Vistas.Last() == "listo" && m.Dio("Abrir") && !m.Dio("Salir"), "llega a «Todo listo» y pide abrir Orbit");
      var ini = File.ReadAllBytes(Path.Combine(m.Temporal, "orbit.ini")); var texto = Encoding.Unicode.GetString(ini);
      Dice(ini[0] == 0xFF && ini[1] == 0xFE && texto.Contains("carpeta=" + m.Destino + "\r\n") && texto.Contains("escritorio=0") && texto.Contains("asociar=1"), "orbit.ini en UTF-16, con la carpeta y las opciones");
      Dice(m.Avances.Count > 10 && m.Avances.Where(x => x > 0).Zip(m.Avances.Where(x => x > 0).Skip(1), (a, b) => b >= a - 1e-9).All(x => x), "el avance nunca retrocede (" + m.Avances.Count + " lecturas)"); m.Suelta();

      m = Nuevo(c, "cancelar"); Correr(m, "instalar", KB, (v, id) => v.Close(), null); Dice(m.Dio("Salir") && !m.Dio("Adelante") && !Directory.EnumerateFileSystemEntries(m.Destino).Any(), "no se toca nada"); m.Suelta();
      m = Nuevo(c, "carpeta ajena"); { var ajena = Path.Combine(m.Raiz, "x", "Orbit Studio"); Directory.CreateDirectory(ajena); File.WriteAllText(Path.Combine(ajena, "cancion.wav"), "x"); Correr(m, "instalar", KB, (v, id) => { if (id == "bienvenida") v.Cambiar(ajena); else v.Close(); }, null); Dice(m.Vistas.Contains("carpeta") && !m.Dio("Adelante"), "se rechaza"); m.Suelta(); }
      foreach (var modo in new[] { "instalar", "encima:4.0.0", "actualizar" }) { m = Nuevo(c, "carpeta mala desde fuera, " + modo); m.Destino = Path.Combine(m.Raiz, "Mi musica"); Directory.CreateDirectory(m.Destino); File.WriteAllText(Path.Combine(m.Destino, "a.wav"), "x"); Correr(m, modo, KB, (v, id) => { if (id == "bienvenida" || id == "encima") Pulsar(v.V.Principal); else v.Close(); }, null); Dice(m.Vistas.Last() == "carpeta" && !m.Dio("Adelante") && m.Dio("Salir"), "se rechaza sin pasar por «Cambiar»"); m.Suelta(); }
      m = Nuevo(c, "descarga dañada"); m.Hash = new string('0', 128); Correr(m, "encima:4.0.0", KB, (v, id) => { if (id == "encima" || id == "danado") Pulsar(v.V.Principal); }, null); Dice(m.Vistas.Last() == "danado" && !m.Dio("Adelante") && m.Dio("Salir") && m.Abiertos.Count == 1, "avisa antes de tocar nada y lleva a la descarga"); m.Suelta();
      m = Nuevo(c, "no cabe"); { var libre = Disco.Libre; Disco.Libre = r => 1000; Correr(m, "encima:4.0.0", KB, (v, id) => { if (id == "encima") Pulsar(v.V.Principal); else if (id == "sinsitio") { Disco.Libre = libre; Pulsar(v.V.Principal); } else if (id == "listo") v.Close(); }, delegate { Copia(m, KB); m.Ev["Fin"].Set(); }); Disco.Libre = libre; Dice(m.Vistas.Contains("sinsitio") && m.Vistas.Last() == "listo" && !m.Dio("Abrir"), "avisa, y «Reintentar» sigue cuando hay sitio"); m.Suelta(); }
      m = Nuevo(c, "misma versión"); Correr(m, "encima:4.1.0", KB, (v, id) => Pulsar(v.V.Secundario), null); Dice(m.Vistas[0] == "reparar" && m.Dio("Salir"), "ofrece reparar"); m.Suelta();
      m = Nuevo(c, "más nueva"); Correr(m, "encima:4.2.0", KB, (v, id) => Pulsar(v.V.Principal), null); Dice(m.Vistas[0] == "masnueva" && m.Dio("Salir") && !m.Dio("Adelante"), "el botón grande no vuelve atrás"); m.Suelta();

      foreach (var terco in new[] { false, true }) {
        m = Nuevo(c, terco ? "Orbit no se cierra" : "Orbit abierto"); var exe = Path.Combine(m.Destino, Ventana.App); File.Copy(System.Reflection.Assembly.GetExecutingAssembly().Location, exe); string h; var p = Lanzar(exe, terco ? "terco" : "", c, out h); bool vivo = false;
        Correr(m, "encima:4.0.0", KB, (v, id) => { if (id == "encima" || id == "abierto") Pulsar(v.V.Principal); else if (id == "sigueabierto" || id == "listo") { vivo = !p.HasExited; v.Close(); } }, delegate { m.Ev["Fin"].Set(); });
        if (terco) Dice(vivo && m.Vistas.Last() == "sigueabierto" && !m.Dio("Adelante"), "no se le mata: se avisa y no se toca nada"); else Dice(!vivo && p.WaitForExit(2000) && p.ExitCode == 0 && m.Vistas.Last() == "listo", "se le pide que se cierre y se sigue");
        if (!p.HasExited) p.Kill(); p.WaitForExit(); m.Suelta();
      }
      m = Nuevo(c, "actualizar"); Correr(m, "actualizar", KB, (v, id) => { }, delegate { Copia(m, KB); m.Ev["Fin"].Set(); }); Dice(m.Vistas.All(x => x == "instalando") && m.Dio("Abrir"), "va sola y pide reabrir"); Dice(File.ReadAllText(Path.Combine(m.Temporal, "orbit.ini")).Contains("idioma") == (T.Guardado == ""), "no cambia el idioma elegido la primera vez"); m.Suelta();
      m = Nuevo(c, "NSIS no puede"); Correr(m, "encima:4.0.0", KB, (v, id) => { if (id == "encima") Pulsar(v.V.Principal); else if (id == "fallo") v.Close(); }, delegate { m.Ev["Fallo"].Set(); }); Dice(m.Vistas.Last() == "fallo", "lo dice"); m.Suelta();
      foreach (var x in new[] { "encima:4.0.0/a medias/Orbit quedó a medias", "desinstalar/a medias/Orbit quedó a medias", "encima:4.0.0/otro/Ya hay otro en marcha", "desinstalar/otro/Ya hay otro en marcha", "desinstalar//No se pudo quitar" }) {
        var t = x.Split('/'); m = Nuevo(c, "falla con «" + t[1] + "», " + t[0]); string dice = null; T.En = false;
        Correr(m, t[0], KB, (v, id) => { if (id == "encima" || id == "desinstalar") Pulsar(v.V.Principal); else if (id == "fallo") { dice = v.V.Actual.Titulo; v.Close(); } }, delegate { if (t[1] != "") WritePrivateProfileStringW("fin", "porque", t[1], Path.Combine(m.Temporal, "orbit.ini")); m.Ev["Fallo"].Set(); }); Dice(dice == t[2], "dice «" + dice + "»"); m.Suelta();
      }
      { string h; var copia = Path.Combine(c, "nsis-de-mentira.exe"); File.Copy(System.Reflection.Assembly.GetExecutingAssembly().Location, copia); var p = Lanzar(copia, "", c, out h); m = Nuevo(c, "NSIS se muere", h); Correr(m, "encima:4.0.0", KB, (v, id) => { if (id == "encima") Pulsar(v.V.Principal); else if (id == "fallo") v.Close(); }, delegate { p.Kill(); }); Dice(m.Vistas.Last() == "fallo", "no se queda esperando para siempre"); m.Suelta(); }

      m = Nuevo(c, "quitar"); Datitos(m); { var fuera = Path.Combine(m.Raiz, "fuera"); Directory.CreateDirectory(fuera); File.WriteAllText(Path.Combine(fuera, "tesoro.wav"), "x"); Union(Path.Combine(Datos.Raiz, "models", "sub", "enlace"), fuera); File.WriteAllText(Path.Combine(m.Destino, Ventana.App), "x");
        bool foco = false, intro = true; Correr(m, "desinstalar", KB, (v, id) => { if (id == "desinstalar") v.Dispatcher.BeginInvoke(DispatcherPriority.Background, (Action)delegate { foco = System.Windows.Input.FocusManager.GetFocusedElement(v) == v.V.Secundario; intro = v.V.Principal.IsDefault; Pulsar(v.V.Principal); }); else if (id == "adios") Pulsar(v.V.Principal); }, delegate { File.Delete(Path.Combine(m.Destino, Ventana.App)); m.Ev["Fin"].Set(); });
        Dice(foco && !intro, "el foco va en Cancelar e Intro no desinstala"); Dice(Ninguno(Datos.Cache.Nombres) && !Hay(Path.Combine(Datos.Local, Datos.Descargas)), "de fábrica se va la caché y la copia del instalador");
        Dice(Estan(Datos.Trabajo.Nombres) && Estan(Datos.Ajustes.Nombres) && Estan(new[] { "algo-nuevo", "mis-beats", "cancion.orbit" }) && Hay(Path.Combine(Datos.Local, "Otra app")), "lo demás sigue, también lo que no conoce"); Dice(File.Exists(Path.Combine(fuera, "tesoro.wav")), "un enlace se quita como enlace: lo de fuera sigue"); m.Suelta(); }
      m = Nuevo(c, "quitar todo"); Datitos(m); { var alaPapelera = new List<string>(); Datos.Papelera = r => { alaPapelera.Add(Path.GetFileName(r)); Directory.Move(r, Path.Combine(m.Raiz, "papelera-" + Path.GetFileName(r))); return true; }; var cogido = new FileStream(Path.Combine(Datos.Raiz, "packs", "sub", "a.bin"), FileMode.Open, FileAccess.Read, FileShare.Read); string cuerpo = null, pie = null;
        Correr(m, "desinstalar", KB, (v, id) => { if (id == "desinstalar") { foreach (var i in new[] { 0, 1 }) { var l = v.V.Actual.Filas[i].Llave; l.IsChecked = false; l.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent)); } Pulsar(v.V.Principal); } else if (id == "adios") { cuerpo = v.V.Actual.Cuerpo; pie = v.V.Actual.Pie; v.Close(); } }, delegate { m.Ev["Fin"].Set(); }); cogido.Dispose();
        Dice(alaPapelera.OrderBy(x => x).SequenceEqual(Datos.Trabajo.Nombres.OrderBy(x => x)), "las grabaciones van a la Papelera, no se borran"); Dice(Ninguno(Datos.Trabajo.Nombres.Concat(Datos.Cache.Nombres).Concat(Datos.Ajustes.Nombres.Where(x => x != "packs"))), "se va lo elegido"); Dice(Hay(Path.Combine(Datos.Raiz, "packs", "sub", "a.bin")) && pie != null, "lo que está en uso se queda y se dice"); Dice(Estan(new[] { "algo-nuevo", "mis-beats", "cancion.orbit" }), "lo que no está en la lista no se toca"); m.Suelta(); }
      m = Nuevo(c, "no se pudo quitar"); Datitos(m); Correr(m, "desinstalar", KB, (v, id) => { if (id == "desinstalar") Pulsar(v.V.Principal); else v.Close(); }, delegate { m.Ev["Fallo"].Set(); }); Dice(Estan(Datos.Cache.Nombres), "si el programa sigue, los datos también"); m.Suelta();
      caso = "datos: "; m = Nuevo(c, "datos por un enlace"); Datitos(m); { var real = Datos.Raiz; var otra = Path.Combine(m.Raiz, "Otra", "@orbit"); Directory.CreateDirectory(otra); Union(Path.Combine(otra, "desktop"), real); Datos.Raiz = Path.Combine(otra, "desktop"); int n = Datos.Quitar(Datos.Cache, x => { }).Count; Datos.Raiz = real; Dice(n > 0 && Estan(Datos.Cache.Nombres), "si la carpeta de datos es un enlace, no se entra"); m.Suelta(); }
      m = Nuevo(c, "sin datos"); Datos.Raiz = Path.Combine(m.Raiz, "nada", "@orbit", "desktop"); Datos.Local = Path.Combine(m.Raiz, "nada", "Local"); Dice(Datos.Quitar(Datos.Cache, x => { }).Count == 0 && Datos.Ocupa(Datos.Cache) == 0, "no hay nada que hacer"); m.Suelta(); caso = "";
    }
    internal static void Union(string enlace, string a) { // una unión de carpetas, como las que hace mklink /J
      using (var p = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), "/c mklink /J \"" + enlace + "\" \"" + a + "\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true })) { p.StandardOutput.ReadToEnd(); p.WaitForExit(); if (p.ExitCode != 0) throw new IOException("no se pudo crear la unión"); }
    }

    // ── Otro escritorio de Windows: nada se ve ni roba el foco ──────────────────
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r, desk, title; public int x, y, xs, ys, xc, yc, fa, fl; public short sw, cb2; public IntPtr r2, i, o, e; }
    [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr p, t; public int pid, tid; }
    [DllImport("user32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktopW(string n, IntPtr a, IntPtr b, int f, uint acc, IntPtr sa);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string a, StringBuilder c, IntPtr x, IntPtr y, bool i, int f, IntPtr env, string dir, ref SI si, out PI pi);
    [DllImport("kernel32")] static extern int WaitForSingleObject(IntPtr h, int ms); [DllImport("kernel32")] static extern bool GetExitCodeProcess(IntPtr h, out int c); [DllImport("kernel32")] static extern IntPtr GetStdHandle(int n); [DllImport("kernel32")] static extern bool TerminateProcess(IntPtr h, int c);
    static int Escondido(string[] a) {
      var nombre = "OrbitQA" + Process.GetCurrentProcess().Id; if (CreateDesktopW(nombre, IntPtr.Zero, IntPtr.Zero, 0, 0x1FF, IntPtr.Zero) == IntPtr.Zero) { Console.WriteLine("MAL   sin escritorio aparte"); return 1; }
      var si = new SI { desk = "WinSta0\\" + nombre, fl = 0x100, i = GetStdHandle(-10), o = GetStdHandle(-11), e = GetStdHandle(-12) }; si.cb = Marshal.SizeOf(typeof(SI)); PI pi;
      var orden = new StringBuilder("\"" + System.Reflection.Assembly.GetExecutingAssembly().Location + "\" " + string.Join(" ", a.Select(x => "\"" + x + "\"")));
      if (!CreateProcessW(null, orden, IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, null, ref si, out pi)) { Console.WriteLine("MAL   no arranca"); return 1; }
      if (WaitForSingleObject(pi.p, 170000) != 0) { TerminateProcess(pi.p, 1); Console.WriteLine("MAL   no acabó a tiempo"); return 1; }
      int c; GetExitCodeProcess(pi.p, out c); return c;
    }
  }
}
