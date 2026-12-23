// Qué carpetas se pueden usar y cuáles se pueden borrar. Aquí solo se mira: nada de
// este archivo escribe ni borra, y por eso las rutas malas se prueban contra él.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace OrbitSetup {
  static class Rutas {
    /// La ruta entera y sin barra final, o null si no es una ruta de disco en la que confiar.
    public static string Limpia(string ruta) {
      if (string.IsNullOrWhiteSpace(ruta)) return null;
      ruta = ruta.Trim().Trim('"');
      if (ruta.Length < 3 || !char.IsLetter(ruta[0]) || ruta[1] != ':' || (ruta[2] != '\\' && ruta[2] != '/')) return null;
      if (ruta.IndexOfAny(new[] { '*', '?', '<', '>', '|', '"' }) >= 0 || ruta.IndexOf(':', 2) >= 0) return null;
      foreach (var trozo in ruta.Substring(3).Split('\\', '/')) if (trozo == "." || trozo == ".." || trozo.EndsWith(" ") || trozo.EndsWith(".")) return null;
      try { return Path.GetFullPath(ruta).TrimEnd('\\'); } catch (Exception e) { if (e is ArgumentException || e is IOException || e is NotSupportedException) return null; throw; }
    }

    static bool Igual(string a, string b) { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }
    static bool Dentro(string hija, string madre) { return hija.StartsWith(madre + "\\", StringComparison.OrdinalIgnoreCase); }

    /// Carpetas que nunca son «la de Orbit»: las del sistema y las de la persona.
    public static IEnumerable<string> Ajenas() {
      foreach (Environment.SpecialFolder c in new[] {
        Environment.SpecialFolder.UserProfile, Environment.SpecialFolder.ApplicationData, Environment.SpecialFolder.LocalApplicationData,
        Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.MyDocuments, Environment.SpecialFolder.MyMusic,
        Environment.SpecialFolder.MyPictures, Environment.SpecialFolder.MyVideos, Environment.SpecialFolder.Programs,
        Environment.SpecialFolder.StartMenu, Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86,
        Environment.SpecialFolder.CommonApplicationData, Environment.SpecialFolder.Windows, Environment.SpecialFolder.System }) {
        var r = Limpia(Environment.GetFolderPath(c)); if (r != null) yield return r;
      }
      var locales = Limpia(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)); if (locales != null) yield return locales + "\\Programs";
      var temporal = Limpia(Path.GetTempPath()); if (temporal != null) yield return temporal;
    }

    static string Programas() { return Limpia(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)) + "\\Programs"; }
    /// ¿Está Orbit? El desinstalador también vale: una instalación a la que le falta el .exe se tiene
    /// que poder reparar y quitar. Y una a medias, que se quedó con la versión de antes apartada.
    static bool Hay(string[] contenido, string exe) { return contenido.Any(n => Igual(n, exe) || Igual(n, "Uninstall " + exe) || Igual(n, ".orbit-antes")); }

    /// null si se puede instalar ahí; si no, por qué. `contenido`: lo que ya hay dentro, o null si no existe.
    public static string PorQueNoInstalar(string ruta, string[] contenido, string exe) {
      var r = Limpia(ruta);
      if (r == null) return "no es una ruta de disco";
      if (Path.GetPathRoot(r).TrimEnd('\\').Length >= r.Length) return "es la raíz de un disco";
      bool esta = contenido != null && Hay(contenido, exe); // si Orbit ya vive ahí, se puede poner al día aunque hoy no se elegiría
      if (!esta && r.Length > 110) return "la ruta es demasiado larga";
      if (!esta && !Igual(Path.GetFileName(r), "Orbit Studio")) return "no acaba en «Orbit Studio»";
      if (Ajenas().Any(a => Igual(a, r) || Dentro(a, r))) return "es una carpeta del sistema o de la persona";
      var windows = Limpia(Environment.GetFolderPath(Environment.SpecialFolder.Windows));
      if (windows != null && Dentro(r, windows)) return "está dentro de Windows";
      // En la de siempre puede quedar algo de la persona tras desinstalar: el motor no lo toca.
      if (contenido != null && !esta && !Igual(Path.GetDirectoryName(r), Programas()) && !contenido.All(n => n.StartsWith(".orbit-", StringComparison.Ordinal) || n == Inventario.Icono)) return "ya tiene archivos que no son de Orbit";
      return null;
    }

    /// null si de esa carpeta se puede quitar el programa; si no, por qué.
    public static string PorQueNoQuitar(string ruta, string[] contenido, string exe) {
      var r = Limpia(ruta);
      if (r == null) return "no es una ruta de disco";
      if (r.Length < 8 || Path.GetPathRoot(r).TrimEnd('\\').Length >= r.Length) return "es la raíz de un disco";
      foreach (var a in Ajenas()) if (Igual(a, r) || Dentro(a, r)) return "es una carpeta del sistema o de la persona";
      if (contenido == null || !Hay(contenido, exe)) return "dentro no está Orbit";
      return null;
    }

    /// null si `nombre` es algo que se puede borrar de `raiz`; si no, por qué. `raiz` tiene
    /// que acabar en `final` («@orbit\desktop») y `nombre` estar en `lista`, letra por letra.
    public static string PorQueNoBorrar(string raiz, string final, string nombre, ICollection<string> lista) {
      var r = Limpia(raiz);
      if (r == null) return "la carpeta de datos no es una ruta de disco";
      if (string.IsNullOrEmpty(final) || !r.EndsWith("\\" + final, StringComparison.OrdinalIgnoreCase)) return "no es la carpeta de datos de Orbit";
      if (string.IsNullOrWhiteSpace(nombre) || nombre == "." || nombre == ".." || nombre.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) return "el nombre no vale";
      if (!lista.Contains(nombre)) return "no está en la lista";
      var entera = Limpia(r + "\\" + nombre);
      if (entera == null || !Igual(Path.GetDirectoryName(entera), r)) return "no cuelga de la carpeta de datos";
      return null;
    }
  }
}
