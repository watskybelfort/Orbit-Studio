// Qué archivos de la carpeta de Orbit son de Orbit. Aquí solo se lee: lo que mueve y
// borra está en Motor.cs, y nunca toca nada que no salga de una de estas listas.
//
// Cada versión lleva la suya, `resources\orbit-archivos.txt`: una línea por archivo,
// tamaño, tabulador y ruta; y al final «total» y cuántos son: sin eso, una lista cortada
// parecería entera. La escribe tools/instalador/inventario.mjs al empaquetar.
// Hasta la 4.0.0 no la había: se saca de su manifiesto de sonidos y de la cabecera del asar,
// y lo que medía cada sonido, de sonidos-de-antes.txt.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace OrbitSetup {
  static class Inventario {
    public const string Lista = @"resources\orbit-archivos.txt", Quitador = "Uninstall " + Ventana.App, Icono = "uninstallerIcon.ico", Idioma = @"resources\instalacion.ini";
    /// Lo único que Orbit pone en la raíz de su carpeta. Lo vigila tools/qa/package-smoke.mjs.
    public static readonly string[] Raiz = {
      Ventana.App, "LICENSE.electron.txt", "LICENSES.chromium.html", "chrome_100_percent.pak", "chrome_200_percent.pak", "resources.pak", "icudtl.dat",
      "snapshot_blob.bin", "v8_context_snapshot.bin", "d3dcompiler_47.dll", "dxcompiler.dll", "dxil.dll", "electron_wer.dll", "Orbit Studio_wer.dll", "ffmpeg.dll", "libEGL.dll",
      "libGLESv2.dll", "vk_swiftshader.dll", "vk_swiftshader_icd.json", "vulkan-1.dll" };

    /// ¿Puede ser esa ruta, relativa a la carpeta, un archivo de Orbit? Una lista estropeada no llega más lejos.
    public static bool Vale(string rel) {
      if (string.IsNullOrEmpty(rel) || rel.IndexOf('/') >= 0) return false;
      var trozos = rel.Split('\\');
      foreach (var t in trozos) if (t == "" || t == "." || t == ".." || t.EndsWith(" ") || t.EndsWith(".") || t.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) return false;
      if (trozos.Length == 1) return Raiz.Contains(rel, StringComparer.OrdinalIgnoreCase) || rel == Icono;
      return string.Equals(trozos[0], "resources", StringComparison.OrdinalIgnoreCase) || string.Equals(trozos[0], "locales", StringComparison.OrdinalIgnoreCase);
    }

    /// La lista que trae esa versión, o null si no la trae o no se entiende entera.
    public static Dictionary<string, long> Leer(string carpeta) {
      string[] lineas; try { lineas = File.ReadAllLines(Path.Combine(carpeta, Lista), Encoding.UTF8); } catch (IOException) { return null; } catch (UnauthorizedAccessException) { return null; }
      return Entender(lineas);
    }
    public static Dictionary<string, long> Entender(string[] lineas) {
      var d = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
      if (lineas.Length == 0) return null;
      foreach (var l in lineas.Take(lineas.Length - 1)) {
        int t = l.IndexOf('\t'); long n;
        if (t < 1 || !long.TryParse(l.Substring(0, t), NumberStyles.None, CultureInfo.InvariantCulture, out n) || !Vale(l.Substring(t + 1)) || d.ContainsKey(l.Substring(t + 1))) return null;
        d.Add(l.Substring(t + 1), n);
      }
      if (lineas[lineas.Length - 1] != "total\t" + d.Count.ToString(CultureInfo.InvariantCulture)) return null;
      return d.ContainsKey(Ventana.App) && d.ContainsKey(@"resources\app.asar") ? d : null;
    }
    /// null si están todos y miden lo suyo; si no, el primero que falla.
    public static string PorQueNoEsta(string carpeta, Dictionary<string, long> lista) {
      foreach (var x in lista) { var f = new FileInfo(Path.Combine(carpeta, x.Key)); if (!f.Exists) return "falta " + x.Key; if (f.Length != x.Value) return "no mide lo suyo " + x.Key; }
      return null;
    }

    /// Todo lo que la versión que hay ahí pudo poner. Sin el desinstalador, que va aparte.
    public static List<string> Suyos(string carpeta) {
      var s = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { Lista, Idioma };
      var lista = Leer(carpeta); foreach (var r in lista != null ? lista.Keys : DeAntes(carpeta)) s.Add(r);
      return s.Where(r => Vale(r) && !LoCambio(carpeta, r, lista)).ToList();
    }
    /// Un sonido con nombre de Orbit que no mide lo suyo lo cambió la persona: no es de Orbit. Se
    /// compara con la lista de la versión que hay puesta, nunca con la nueva; y si mide lo que en
    /// alguna versión publicada, es de Orbit y se va. Sin lista (hasta la 4.0.0) queda solo esto
    /// último, y un sonido que no esté en la tabla cuenta por el nombre.
    /// Solo los sonidos: un .dll o el asar con otro tamaño es una instalación estropeada, y
    /// guardarlo dejaría esos restos ahí para siempre cada vez que alguien la repara.
    static bool LoCambio(string carpeta, string rel, Dictionary<string, long> lista) {
      const string sonidos = @"resources\sound-library\"; if (!rel.StartsWith(sonidos, StringComparison.OrdinalIgnoreCase)) return false;
      long suyo = 0; HashSet<long> otras; bool consta = lista != null && lista.TryGetValue(rel, out suyo), antes = DeSiempre.TryGetValue(rel.Substring(sonidos.Length), out otras); if (!consta && !antes) return false;
      long mide; try { var f = new FileInfo(Path.Combine(carpeta, rel)); if (!f.Exists) return false; mide = f.Length; } catch (IOException) { return true; } catch (UnauthorizedAccessException) { return true; }
      return !(consta && mide == suyo) && !(antes && otras.Contains(mide));
    }
    static Dictionary<string, HashSet<long>> deSiempre;
    static Dictionary<string, HashSet<long>> DeSiempre { get {
      if (deSiempre != null) return deSiempre; var d = new Dictionary<string, HashSet<long>>(StringComparer.OrdinalIgnoreCase);
      using (var t = new StreamReader(typeof(Inventario).Assembly.GetManifestResourceStream("sonidos-de-antes.txt"), Encoding.UTF8)) for (string l; (l = t.ReadLine()) != null; ) {
        int i = l.IndexOf('\t'); if (i < 1) continue; var r = l.Substring(i + 1).Replace('/', '\\'); if (!d.ContainsKey(r)) d.Add(r, new HashSet<long>()); d[r].Add(long.Parse(l.Substring(0, i), CultureInfo.InvariantCulture));
      }
      return deSiempre = d;
    } }

    static IEnumerable<string> DeAntes(string carpeta) {
      var s = new List<string>(Raiz) { @"resources\app.asar", @"resources\elevate.exe", @"resources\licencias\Inter-OFL.txt", @"resources\sound-library\manifest.json" };
      try { foreach (var f in Directory.GetFiles(Path.Combine(carpeta, "locales"))) if (Regex.IsMatch(Path.GetFileName(f), @"^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?\.pak$")) s.Add(@"locales\" + Path.GetFileName(f)); } catch (IOException) { } catch (UnauthorizedAccessException) { }
      var json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 500 };
      try {
        Sonidos(json.DeserializeObject(File.ReadAllText(Path.Combine(carpeta, @"resources\sound-library\manifest.json"), Encoding.UTF8)), s);
      } catch (Exception e) { if (!DeLectura(e)) throw; }
      try {
        using (var b = new BinaryReader(File.OpenRead(Path.Combine(carpeta, @"resources\app.asar")))) {
          b.ReadUInt32(); b.ReadUInt32(); b.ReadUInt32(); uint n = b.ReadUInt32();
          if (n < 64u << 20) SinEmpaquetar(json.DeserializeObject(Encoding.UTF8.GetString(b.ReadBytes((int)n))) as IDictionary<string, object>, @"resources\app.asar.unpacked", s);
        }
      } catch (Exception e) { if (!DeLectura(e)) throw; }
      return s;
    }
    /// Cada `file` del manifiesto, también los de dentro: un instrumento trae uno por nota y por fuerza.
    static void Sonidos(object nodo, List<string> s) {
      var d = nodo as IDictionary<string, object>;
      if (d != null) foreach (var x in d) { if (x.Key == "file" && x.Value is string) s.Add(@"resources\sound-library\" + ((string)x.Value).Replace('/', '\\')); else Sonidos(x.Value, s); }
      else if (nodo is object[]) foreach (var x in (object[])nodo) Sonidos(x, s);
    }
    static bool DeLectura(Exception e) { return e is IOException || e is UnauthorizedAccessException || e is ArgumentException || e is InvalidOperationException; }
    static void SinEmpaquetar(IDictionary<string, object> nodo, string ruta, List<string> s) {
      object h; if (nodo == null || !nodo.TryGetValue("files", out h) || !(h is IDictionary<string, object>)) return;
      foreach (var x in (IDictionary<string, object>)h) {
        var hijo = x.Value as IDictionary<string, object>; if (hijo == null) continue; object u;
        if (hijo.ContainsKey("files")) SinEmpaquetar(hijo, ruta + "\\" + x.Key, s); else if (hijo.TryGetValue("unpacked", out u) && true.Equals(u)) s.Add(ruta + "\\" + x.Key);
      }
    }

    // ── Qué hay que apartar ─────────────────────────────────────────────────────
    /// De lo que es de Orbit, lo que está. Si por el camino hay un enlace a otro sitio, sale
    /// el enlace y no lo de detrás. Lo que no es suyo no sale nunca.
    public static List<string> Presentes(string carpeta, IEnumerable<string> suyos) {
      var s = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
      foreach (var rel in suyos) Recorre(carpeta, rel, delegate(string trozo, FileAttributes a, bool ultimo) {
        if ((a & FileAttributes.ReparsePoint) != 0 || (ultimo && (a & FileAttributes.Directory) == 0)) { s.Add(trozo); return false; }
        return (a & FileAttributes.Directory) != 0;
      });
      return s.ToList();
    }
    /// Lo que ocupa el sitio de un archivo nuevo, cuando lo de Orbit ya se ha apartado: es de la persona.
    public static List<string> Estorban(string carpeta, IEnumerable<string> nuevos) {
      var s = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
      foreach (var rel in nuevos) Recorre(carpeta, rel, delegate(string trozo, FileAttributes a, bool ultimo) {
        if (ultimo || (a & FileAttributes.Directory) == 0 || (a & FileAttributes.ReparsePoint) != 0) { s.Add(trozo); return false; }
        return true;
      });
      return s.ToList();
    }
    static void Recorre(string carpeta, string rel, Func<string, FileAttributes, bool, bool> cada) {
      for (int i = rel.IndexOf('\\'); ; i = rel.IndexOf('\\', i + 1)) {
        var trozo = i < 0 ? rel : rel.Substring(0, i); FileAttributes a;
        if (!Datos.Atributos(Path.Combine(carpeta, trozo), out a) || !cada(trozo, a, i < 0) || i < 0) return;
      }
    }
  }
}
