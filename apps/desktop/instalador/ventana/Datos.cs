// Lo que la persona puede quitar además del programa. Tres grupos, cada uno con sus
// nombres. Lo que no está en una lista no se toca: nunca se borra «todo menos».
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;

namespace OrbitSetup {
  sealed class Grupo {
    public string Id; public string[] Nombres; public bool Papelera;
  }

  static class Datos {
    public const string Final = @"@orbit\desktop";
    public const string FinalLocal = "Local", Descargas = "@orbitdesktop-updater";
#if PRUEBAS
    // En las pruebas no hay carpeta por defecto: o la pone la prueba, o no hay nada que borrar.
    public static string Raiz, Local;
#else
    public static readonly string Raiz = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), Final);
    public static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
#endif
    public static readonly Grupo Trabajo = new Grupo { Id = "trabajo", Papelera = true, Nombres = new[] { "recordings", "autosave", "versions", "collab-rooms" } };
    public static readonly Grupo Ajustes = new Grupo { Id = "ajustes", Nombres = new[] {
      "settings.json", "Local Storage", "Session Storage", "Preferences", "Local State", "Network", "plugins", "packs", "logs" } };
    public static readonly Grupo Cache = new Grupo { Id = "cache", Nombres = new[] {
      "models", "Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache", "blob_storage", "Shared Dictionary", "SharedStorage", "DIPS" } };

    static bool EsEnlace(string ruta) { return (File.GetAttributes(ruta) & FileAttributes.ReparsePoint) != 0; }
    static bool Hay(string ruta) { return File.Exists(ruta) || Directory.Exists(ruta); }
    /// Los del propio enlace, aunque lo de detrás ya no exista. `false` si ahí no hay nada.
    public static bool Atributos(string ruta, out FileAttributes a) {
      a = 0; try { a = File.GetAttributes(ruta); return true; } catch (FileNotFoundException) { return false; } catch (DirectoryNotFoundException) { return false; }
    }

    /// Lo que ocupa. Un enlace no cuenta: lo que hay detrás no se va a borrar.
    public static double Ocupa(string ruta) {
      try {
        if (!Hay(ruta) || EsEnlace(ruta)) return 0;
        if (File.Exists(ruta)) return new FileInfo(ruta).Length;
        double s = 0; foreach (var hijo in Directory.EnumerateFileSystemEntries(ruta)) s += Ocupa(hijo); return s;
      } catch (IOException) { return 0; } catch (UnauthorizedAccessException) { return 0; }
    }
    public static double Ocupa(Grupo g) {
      double s = 0; if (Raiz == null) return 0;
      foreach (var n in g.Nombres) s += Ocupa(Path.Combine(Raiz, n));
      if (g == Cache && Local != null) s += Ocupa(Path.Combine(Local, Descargas));
      return s;
    }

    /// Quita un grupo. Devuelve lo que no se pudo quitar. Se para en cuanto algo no cuadra.
    public static List<string> Quitar(Grupo g, Action<string> apunta) {
      var quedan = new List<string>();
      foreach (var n in g.Nombres) if (!Uno(Raiz, Final, n, g, apunta, quedan)) return quedan;
      if (g == Cache) Uno(Local, FinalLocal, Descargas, new Grupo { Id = "descargas", Nombres = new[] { Descargas } }, apunta, quedan);
      return quedan;
    }

    static bool Uno(string raiz, string final, string nombre, Grupo g, Action<string> apunta, List<string> quedan) {
      var no = Rutas.PorQueNoBorrar(raiz, final, nombre, g.Nombres);
      if (no != null) { apunta("no se borra nada más de «" + g.Id + "»: " + no); quedan.Add(nombre); return false; }
      var ruta = Path.Combine(Rutas.Limpia(raiz), nombre);
      if (!Directory.Exists(raiz) || !Hay(ruta)) return true;
      // La carpeta de datos ha de ser la de verdad: si es un enlace a otro sitio, no se entra.
      if (EsEnlace(raiz) || EsEnlace(Path.GetDirectoryName(Rutas.Limpia(raiz)))) { apunta("la carpeta de datos es un enlace: no se borra nada"); quedan.Add(nombre); return false; }
      bool bien = g.Papelera && !EsEnlace(ruta) ? ALaPapelera(ruta, apunta) : Borrar(ruta, apunta);
      apunta((bien ? "quitado " : "se queda ") + g.Id + "/" + nombre); if (!bien) quedan.Add(nombre);
      return true;
    }

    /// Un enlace se quita como enlace. Un archivo en uso se queda, y se sigue con el resto.
    public static bool Borrar(string ruta, Action<string> apunta) {
      try {
        var a = File.GetAttributes(ruta); bool carpeta = (a & FileAttributes.Directory) != 0;
        if (carpeta && (a & FileAttributes.ReparsePoint) == 0) {
          bool todo = true; foreach (var hijo in Directory.GetFileSystemEntries(ruta)) todo &= Borrar(hijo, apunta);
          if (!todo) return false;
        }
        if ((a & FileAttributes.ReadOnly) != 0) File.SetAttributes(ruta, a & ~FileAttributes.ReadOnly);
        if (carpeta) Directory.Delete(ruta, false); else File.Delete(ruta);
        return true;
      } catch (IOException e) { apunta("en uso: " + e.GetType().Name); return false; } catch (UnauthorizedAccessException) { apunta("sin permiso"); return false; }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Orden {
      public IntPtr ventana; public uint que; public string de; public string a; public ushort como; [MarshalAs(UnmanagedType.Bool)] public bool parado; public IntPtr nombres; public string titulo;
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHFileOperationW(ref Orden o);
    /// Borrar a la Papelera, en silencio. Si no cabe en ella, Windows pregunta antes de perderlo (0x4000).
    public static Func<string, bool> Papelera = delegate(string ruta) {
      var o = new Orden { que = 3, de = ruta + "\0\0", como = 0x40 | 0x10 | 0x400 | 0x4 | 0x4000 };
      return SHFileOperationW(ref o) == 0 && !o.parado;
    };
    static bool ALaPapelera(string ruta, Action<string> apunta) { return Papelera(ruta) && !Hay(ruta); }
  }
}
