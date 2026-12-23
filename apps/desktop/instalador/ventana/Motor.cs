// Pone, actualiza y quita los archivos de Orbit. NSIS descomprime y registra; mover y
// borrar se hace aquí, y solo con lo que sale de Inventario.cs.
//
// La versión nueva se descomprime en `.orbit-nueva`, dentro de la carpeta de Orbit, y se
// comprueba entera. Solo entonces la de antes se aparta a `.orbit-antes`, archivo a archivo
// y sin copiar nada, y la nueva ocupa su sitio. Si algo falla, todo vuelve. Lo mismo si se va
// la luz: mientras exista `.orbit-antes`, el siguiente que pase la devuelve antes de empezar.
// Al final cambia de nombre a `.orbit-basura-…`, y ya no hay vuelta atrás: entonces se borra.
//
// Un archivo que no es de Orbit no se mueve. Si está justo donde va uno nuevo, acaba al
// lado, con «(tuyo)» en el nombre. Un enlace se quita como enlace: lo de detrás ni se mira.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace OrbitSetup {
  static class Motor {
    public const int Bien = 0, NoPudo = 2, NoVale = 3;
    public const string Nueva = ".orbit-nueva", Antes = ".orbit-antes", Basura = ".orbit-basura-";
    const string Nuevos = "nuevos.txt", Devolviendo = "devolviendo.txt", Ajenos = "ajenos.txt";
    /// Uno cada vez en la sesión de Windows: si matan a NSIS, su motor puede seguir un rato. El nombre no es el que coge NSIS, que lo espera.
    public static string Turno = @"Local\OrbitSetupMotor"; public static int Espera = 30000;
    public static int Intentos = 15; // de 200 ms: un antivirus mirando un archivo lo suelta enseguida
#if PRUEBAS
    public static Action<string> Paso = delegate { };
    public sealed class Corte : Exception { }
#endif
    /// Se vuelve atrás ante cualquier fallo, también uno que nadie esperaba. Lo único que pasa de
    /// largo es el corte de las pruebas, que hace de proceso muerto: ahí no queda quien vuelva.
    static bool SeFueLaLuz(Exception e) {
#if PRUEBAS
      return e is Corte;
#else
      return false;
#endif
    }
    static string Que(Exception e) { return Previsto(e) ? e.GetType().Name + " " + e.Message : e.ToString(); }
    static void AlPaso(string que) {
#if PRUEBAS
      Paso(que);
#endif
    }

    static bool Hay(string r) { FileAttributes a; return Datos.Atributos(r, out a); }
    static bool EsCarpeta(string r) { FileAttributes a; return Datos.Atributos(r, out a) && (a & (FileAttributes.Directory | FileAttributes.ReparsePoint)) == FileAttributes.Directory; }
    static bool Previsto(Exception e) { return e is IOException || e is UnauthorizedAccessException; }

    /// Cambia de sitio dentro del mismo disco. Nunca pisa: si el destino existe, falla.
    static void Mover(string de, string a) {
      AlPaso("mover"); Directory.CreateDirectory(Path.GetDirectoryName(a));
      for (int i = 1; ; i++) try {
        FileAttributes at; if (!Datos.Atributos(de, out at)) throw new FileNotFoundException("no está", de);
        if ((at & FileAttributes.Directory) != 0) Directory.Move(de, a); else File.Move(de, a); return;
      } catch (Exception e) { if (!Previsto(e) || i >= Intentos || e is FileNotFoundException || Hay(a)) throw; Thread.Sleep(200); }
    }
    /// Quita de `carpeta` una de las tres carpetas de trabajo, por su nombre. Ninguna otra.
    static void BorrarNuestra(string carpeta, string nombre) {
      if (Rutas.Limpia(carpeta) == null || !(nombre == Nueva || Regex.IsMatch(nombre, @"^\.orbit-basura-[0-9a-f]{8}\z"))) throw new ArgumentException("esa carpeta no es de trabajo");
      var r = Path.Combine(carpeta, nombre); if (!Hay(r)) return;
      // Con lo ajeno no se entra a borrar: si quedara algo ahí, la carpeta se queda.
      if (nombre == Nueva || !EsCarpeta(r)) { Datos.Borrar(r, Registro.Apunta); return; }
      foreach (var n in new[] { "orbit", Nuevos, Ajenos }) if (Hay(Path.Combine(r, n))) Datos.Borrar(Path.Combine(r, n), Registro.Apunta);
      Vaciar(Path.Combine(r, "ajeno"), null); SiVacia(r);
    }
    static void SiVacia(string r) { try { if (EsCarpeta(r) && !Directory.EnumerateFileSystemEntries(r).Any()) Directory.Delete(r, false); } catch (Exception e) { if (!Previsto(e)) throw; } }
    static void Vacias(string carpeta, IEnumerable<string> rels) {
      var s = new HashSet<string>(StringComparer.OrdinalIgnoreCase); foreach (var r in rels) for (var d = Path.GetDirectoryName(r); !string.IsNullOrEmpty(d); d = Path.GetDirectoryName(d)) s.Add(d);
      foreach (var d in s.OrderByDescending(x => x.Length)) if (Inventario.Presentes(carpeta, new[] { d + "\\x" }).Count == 0) SiVacia(Path.Combine(carpeta, d));
    }
    static List<string> Archivos(string raiz, string rel = "") {
      var s = new List<string>(); var aqui = Path.Combine(raiz, rel); if (!EsCarpeta(aqui)) return s;
      foreach (var h in Directory.GetFileSystemEntries(aqui)) { var r = rel == "" ? Path.GetFileName(h) : rel + "\\" + Path.GetFileName(h); if (EsCarpeta(h)) s.AddRange(Archivos(raiz, r)); else s.Add(r); }
      return s;
    }
    static void Escribir(string f, IEnumerable<string> lineas) {
      AlPaso("escribir"); Directory.CreateDirectory(Path.GetDirectoryName(f));
      // Al disco de verdad antes de mover nada: es lo que permite volver si se va la luz.
      using (var s = new FileStream(f, FileMode.CreateNew)) { var b = Encoding.UTF8.GetBytes(string.Concat(lineas.Select(l => l + "\n"))); s.Write(b, 0, b.Length); s.Flush(true); }
    }
    /// Un nombre libre al lado de `rel`, que tampoco vaya a ocupar un archivo nuevo.
    static string AlLado(string c, string rel, ICollection<string> nuevos) {
      for (int i = 1; ; i++) { var r = Path.Combine(Path.GetDirectoryName(rel), Path.GetFileNameWithoutExtension(rel) + (i == 1 ? " (tuyo)" : " (tuyo " + i + ")") + Path.GetExtension(rel)); if (!Hay(Path.Combine(c, r)) && !nuevos.Contains(r, StringComparer.OrdinalIgnoreCase)) return r; }
    }
    /// Cada cosa de la persona que se apartó: dónde estaba y con qué nombre va a quedar.
    static List<string[]> Apartados(string antes) {
      var f = Path.Combine(antes, Ajenos); return File.Exists(f) ? File.ReadAllLines(f, Encoding.UTF8).Select(l => l.Split('\t')).Where(x => x.Length == 2).ToList() : new List<string[]>();
    }

    static int Intenta(string que, string carpeta, Func<string, int> hacer) {
      var c = Rutas.Limpia(carpeta); if (c == null) return NoVale;
      using (var turno = new Mutex(false, Turno)) {
        try { if (!turno.WaitOne(Espera)) { Registro.Apunta(que + ": hay otro motor trabajando"); return NoPudo; } } catch (AbandonedMutexException) { } // el otro murió: el turno es de este
        try { return ConTurno(que, c, hacer); } finally { turno.ReleaseMutex(); }
      }
    }
    static int ConTurno(string que, string c, Func<string, int> hacer) {
      try { int r = hacer(c); Registro.Apunta(que + ": " + r); return r; } catch (Exception e) { if (SeFueLaLuz(e)) throw; Registro.Apunta(que + ": " + Que(e)); return NoPudo; }
    }

    /// NSIS espera a que se cierre, pero entre eso y mover pasa un rato: se mira otra vez aquí.
    static bool EnUso(string c) { if (!Abierto.Esta(Path.Combine(c, Ventana.App))) return false; Registro.Apunta("Orbit está abierto: no se toca"); return true; }
    static IEnumerable<string> ElPrimero(IEnumerable<string> rels) { return rels.OrderBy(r => string.Equals(r, Ventana.App, StringComparison.OrdinalIgnoreCase) ? 0 : 1); }

    /// Antes de descomprimir: deshace lo que otro dejó a medias y abre `.orbit-nueva`, vacía.
    public static int Preparar(string carpeta) {
      return Intenta("preparar", carpeta, delegate(string c) {
        var no = Programa.Instalar(c); if (no != null) { Registro.Apunta("la carpeta no vale: " + no); return NoVale; }
        Recuperar(c); BorrarNuestra(c, Nueva); if (Hay(Path.Combine(c, Nueva))) return NoPudo;
        Directory.CreateDirectory(Path.Combine(c, Nueva)); return Bien;
      });
    }

    /// Cambia la versión de antes por la de `.orbit-nueva`. O entera, o se queda la que había.
    public static int Poner(string carpeta) {
      return Intenta("poner", carpeta, delegate(string c) {
        if (Programa.Instalar(c) != null) return NoVale; if (EnUso(c)) return NoPudo;
        var nueva = Path.Combine(c, Nueva); var antes = Path.Combine(c, Antes); if (Hay(antes)) return NoPudo;
        var lista = EsCarpeta(nueva) ? Inventario.Leer(nueva) : null; var no = lista == null ? "no trae su lista" : Inventario.PorQueNoEsta(nueva, lista);
        if (no != null) { Registro.Apunta("la nueva no está entera: " + no); BorrarNuestra(c, Nueva); SiVacia(c); return NoPudo; }
        // El programa es lo primero que se aparta y lo último que se pone: mientras se cambia no hay qué abrir.
        var nuevos = lista.Keys.Where(r => r != Ventana.App).Concat(new[] { Inventario.Lista, Ventana.App }).ToList();
        // El icono y el idioma los escribe NSIS encima; el desinstalador sí se aparta: así no puede quedar el viejo sin que se note.
        var viejos = Inventario.Suyos(c).Where(r => r != Inventario.Icono && r != Inventario.Idioma).ToList();
        try {
          Escribir(Path.Combine(antes, Nuevos), ElPrimero(nuevos).Select(r => new FileInfo(Path.Combine(nueva, r)).Length.ToString(CultureInfo.InvariantCulture) + "\t" + r));
          foreach (var r in ElPrimero(Inventario.Presentes(c, viejos))) Mover(Path.Combine(c, r), Path.Combine(antes, "orbit", r));
          if (Hay(Path.Combine(c, Inventario.Quitador))) Mover(Path.Combine(c, Inventario.Quitador), Path.Combine(antes, "orbit", Inventario.Quitador));
          var estorban = Inventario.Estorban(c, nuevos); if (estorban.Count > 0) Escribir(Path.Combine(antes, Ajenos), estorban.Select(r => r + "\t" + AlLado(c, r, nuevos)));
          foreach (var r in estorban) Mover(Path.Combine(c, r), Path.Combine(antes, "ajeno", r));
          foreach (var r in nuevos) Mover(Path.Combine(nueva, r), Path.Combine(c, r));
          no = Inventario.PorQueNoEsta(c, lista); if (no != null) throw new IOException(no);
        } catch (Exception e) {
          if (SeFueLaLuz(e)) throw; Registro.Apunta("se vuelve a la de antes: " + Que(e));
          if (Devolver(c)) { BorrarNuestra(c, Nueva); SiVacia(c); } return NoPudo; // si no volvió todo, la nueva dice qué faltaba por poner
        }
        BorrarNuestra(c, Nueva); return Bien;
      });
    }

    /// Lo último, cuando ya está el desinstalador nuevo. A partir de aquí no se vuelve. Si no puede, no
    /// deshace nada: lo pide NSIS con «--devolver». Así, que ya no haya `.orbit-antes` solo quiere decir
    /// que la nueva quedó por buena, también si este proceso murió justo después.
    public static int Confirmar(string carpeta) {
      return Intenta("confirmar", carpeta, delegate(string c) {
        var antes = Path.Combine(c, Antes); if (!EsCarpeta(antes)) return NoPudo;
        try {
          var lista = Inventario.Leer(c); var no = lista == null ? "no está su lista" : Inventario.PorQueNoEsta(c, lista) ?? (File.Exists(Path.Combine(c, Inventario.Quitador)) ? null : "falta el desinstalador");
          if (no != null) throw new IOException("no quedó entera: " + no);
          if (File.Exists(Path.Combine(antes, Ajenos))) foreach (var x in Apartados(antes)) { var de = Path.Combine(antes, "ajeno", x[0]); if (Hay(de)) Mover(de, Path.Combine(c, x[1])); }
          Tirar(c); return Bien;
        } catch (Exception e) { if (SeFueLaLuz(e)) throw; Registro.Apunta("no se da por buena: " + Que(e)); return NoPudo; }
      });
    }
    static void Tirar(string c) {
      var antes = Path.Combine(c, Antes); var viejos = Archivos(Path.Combine(antes, "orbit")); var basura = Basura + Guid.NewGuid().ToString("N").Substring(0, 8);
      Mover(antes, Path.Combine(c, basura)); // hecho: lo que siga aquí ya es basura, y si algo no se deja borrar, la quita la próxima vez
      try { BorrarNuestra(c, basura); Vacias(c, viejos); } catch (Exception e) { if (SeFueLaLuz(e)) throw; Registro.Apunta("queda basura: " + Que(e)); }
    }

    /// Lo que pide NSIS cuando «--poner», «--confirmar» o «--quitar» no dan 0, también porque el
    /// proceso muriera a mitad. Bien solo si queda lo que había.
    public static int Vuelve(string carpeta) {
      return Intenta("devolver", carpeta, delegate(string c) { if (!Devolver(c)) return NoPudo; BorrarNuestra(c, Nueva); SiVacia(c); return Bien; });
    }
    /// Vuelve la versión de antes. Se puede repetir desde donde se quedara.
    public static bool Devolver(string c) {
      var antes = Path.Combine(c, Antes); var nueva = Path.Combine(c, Nueva); if (!Hay(antes)) return true; if (!EsCarpeta(antes)) return false;
      try {
        var f = Path.Combine(antes, Nuevos); var quitados = new List<string>();
        if (File.Exists(f)) {
          foreach (var l in File.ReadAllLines(f, Encoding.UTF8)) {
            int t = l.IndexOf('\t'); if (t < 1) continue; var r = l.Substring(t + 1); if (!Inventario.Vale(r)) continue; quitados.Add(r);
            // Si aún está en la nueva, nunca llegó a ponerse: lo que haya en su sitio es de antes.
            if (Hay(Path.Combine(nueva, r)) || !Inventario.Presentes(c, new[] { r }).Contains(r, StringComparer.OrdinalIgnoreCase)) continue;
            var puesto = Path.Combine(c, r); AlPaso("quitar el nuevo");
            if (new FileInfo(puesto).Length.ToString(CultureInfo.InvariantCulture) != l.Substring(0, t)) Mover(puesto, Path.Combine(c, AlLado(c, r, new string[0]))); // alguien lo cambió: se le guarda
            else if (!Datos.Borrar(puesto, Registro.Apunta)) throw new IOException("no se deja quitar " + r);
          }
          Vacias(c, quitados); Mover(f, Path.Combine(antes, Devolviendo));
        }
        // Lo de la persona que ya había quedado al lado recupera su nombre.
        foreach (var x in Apartados(antes)) if (!Hay(Path.Combine(antes, "ajeno", x[0])) && !Hay(Path.Combine(c, x[0])) && Hay(Path.Combine(c, x[1]))) Mover(Path.Combine(c, x[1]), Path.Combine(c, x[0]));
        foreach (var de in new[] { "orbit", "ajeno" }) foreach (var r in ElPrimero(Archivos(Path.Combine(antes, de))).Reverse()) {
          if (r == Inventario.Quitador && File.Exists(Path.Combine(c, r))) Datos.Borrar(Path.Combine(c, r), Registro.Apunta); // el nuevo, que ya no va con esta versión
          // Alguien puso algo en su sitio mientras tanto: se queda al lado, y no deja a Orbit a medias.
          foreach (var x in Inventario.Estorban(c, new[] { r })) { var a = AlLado(c, x, new string[0]); Registro.Apunta("ocupado: " + x + " pasa a ser " + a); Mover(Path.Combine(c, x), Path.Combine(c, a)); }
          Mover(Path.Combine(antes, de, r), Path.Combine(c, r));
        }
        // Ya no queda ningún archivo dentro: solo se quitan carpetas vacías y las dos listas.
        foreach (var de in new[] { "orbit", "ajeno" }) Vaciar(Path.Combine(antes, de), de == "ajeno" ? c : null);
        foreach (var n in new[] { Ajenos, Devolviendo }) if (File.Exists(Path.Combine(antes, n))) Datos.Borrar(Path.Combine(antes, n), Registro.Apunta);
        SiVacia(antes); return !Hay(antes);
      } catch (Exception e) { if (SeFueLaLuz(e)) throw; Registro.Apunta("no se pudo devolver todo: " + Que(e)); return false; }
    }
    /// Quita las carpetas vacías de `de`. Con `rehacer`, antes las deja también ahí: estaban.
    static void Vaciar(string de, string rehacer) {
      if (!EsCarpeta(de)) return;
      foreach (var h in Directory.GetDirectories(de)) if (EsCarpeta(h)) { var d = rehacer == null ? null : Path.Combine(rehacer, Path.GetFileName(h)); if (d != null && !Hay(d)) Directory.CreateDirectory(d); Vaciar(h, d); }
      SiVacia(de);
    }
    static void Recuperar(string c) {
      if (Hay(Path.Combine(c, Antes))) Registro.Apunta("alguien se quedó a medias: se deshace");
      if (!Devolver(c)) throw new IOException("no se pudo deshacer lo de antes");
      if (Directory.Exists(c)) foreach (var d in Directory.GetDirectories(c, Basura + "*")) if (Regex.IsMatch(Path.GetFileName(d), @"^\.orbit-basura-[0-9a-f]{8}\z")) BorrarNuestra(c, Path.GetFileName(d));
    }

    /// Quita el programa: lo suyo y nada más. O entero, o se queda como estaba.
    public static int Quitar(string carpeta) {
      return Intenta("quitar", carpeta, delegate(string c) {
        if (Rutas.PorQueNoQuitar(c, Ventana.Contenido(c), Ventana.App) != null) return NoVale; if (EnUso(c)) return NoPudo;
        Recuperar(c); BorrarNuestra(c, Nueva); var suyos = Inventario.Suyos(c); suyos.Add(Inventario.Icono); var antes = Path.Combine(c, Antes);
        try {
          Escribir(Path.Combine(antes, Nuevos), new string[0]);
          foreach (var r in ElPrimero(Inventario.Presentes(c, suyos))) Mover(Path.Combine(c, r), Path.Combine(antes, "orbit", r));
          Tirar(c);
        } catch (Exception e) { if (SeFueLaLuz(e)) throw; Registro.Apunta("no se quita: " + Que(e)); Devolver(c); return NoPudo; }
        // El desinstalador se va el último: hasta aquí, si algo falla, se puede volver a intentar.
        var q = Path.Combine(c, Inventario.Quitador); if (File.Exists(q)) Datos.Borrar(q, Registro.Apunta);
        SiVacia(c); return Bien;
      });
    }

    /// ¿Son la misma carpeta, aunque se escriban distinto? Se mira dejando un archivo en una y buscándolo en la otra.
    static bool LaMisma(string a, string b) {
      if (string.Equals(a, b, StringComparison.OrdinalIgnoreCase)) return true;
      var n = ".orbit-" + Guid.NewGuid().ToString("N");
      using (new FileStream(Path.Combine(b, n), FileMode.CreateNew, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete, 1, FileOptions.DeleteOnClose)) return Hay(Path.Combine(a, n));
    }
    /// Orbit se ha instalado en `nueva` y había otro en `vieja`: se quita, como hacía su desinstalador.
    public static int QuitarOtra(string vieja, string nueva) {
      return Intenta("quitar la otra", vieja, delegate(string v) {
        var n = Rutas.Limpia(nueva); if (n == null || !Directory.Exists(n)) return NoVale; if (!Directory.Exists(v) || LaMisma(v, n)) return Bien;
        return Quitar(v);
      });
    }
  }
}
