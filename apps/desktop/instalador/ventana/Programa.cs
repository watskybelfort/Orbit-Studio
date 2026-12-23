// Así lo llama NSIS. Todo lo que no sea 0 quiere decir «no se sigue»:
//   OrbitSetup.exe --comprobar <instalador> <SHA-512> <carpeta> <temporal> <KB>   sin ventana (/S): 0 bien, 10 llegó mal, 11 no cabe, 12 la carpeta no vale
//   OrbitSetup.exe --sirve <carpeta>        ¿se puede instalar ahí? 0 sí, 3 no. Para la que consta en el registro
//   OrbitSetup.exe --carpeta <carpeta>      ¿se puede quitar el programa de ahí? 0 sí, 3 no
//   OrbitSetup.exe --preparar | --poner | --confirmar | --devolver | --quitar <carpeta>   los archivos (Motor.cs)
//   OrbitSetup.exe --quitar-otra <vieja> <nueva>   si cambió de carpeta, quita Orbit de la de antes
//   OrbitSetup.exe <ventana de NSIS> …      la ventana (Ventana.cs)
using System;
using System.Globalization;
using System.IO;
using System.Windows;

namespace OrbitSetup {
  static class Programa {
    public static int Comprobar(string[] a) {
      long mide; double kb, pide, queda; double.TryParse(a[5], NumberStyles.Float, CultureInfo.InvariantCulture, out kb);
      if (Instalar(a[3]) != null) return 12;
      if (Paquete.PorQueNo(a[1], a[2], out mide) != null) return 10;
      return Disco.Falta(Disco.Hace(a[4], a[3], Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), mide, kb * 1024, new FileInfo(a[1]).Length), out pide, out queda) ? 11 : 0;
    }
    /// null si se puede instalar en esa carpeta, venga de donde venga: la ventana, /D= o el registro.
    public static string Instalar(string c) { var r = Rutas.Limpia(c); return Rutas.PorQueNoInstalar(c, r == null ? null : Ventana.Contenido(r), Ventana.App); }
    public static int Sirve(string c) { return Instalar(c) == null && Ventana.PorQueNoEscribe(Rutas.Limpia(c)) == null ? 0 : 3; }
    public static int Carpeta(string c) { return Rutas.PorQueNoQuitar(c, Rutas.Limpia(c) == null ? null : Ventana.Contenido(c), Ventana.App) == null ? 0 : 3; }
#if !PRUEBAS
    [STAThread] static int Main(string[] a) {
      try {
        if (a.Length == 6 && a[0] == "--comprobar") return Comprobar(a);
        if (a.Length == 2 && a[0] == "--sirve") return Sirve(a[1]);
        if (a.Length == 2 && a[0] == "--carpeta") return Carpeta(a[1]);
        if (a.Length == 2) switch (a[0]) {
          case "--preparar": return Motor.Preparar(a[1]); case "--poner": return Motor.Poner(a[1]); case "--confirmar": return Motor.Confirmar(a[1]);
          case "--devolver": return Rutas.Limpia(a[1]) != null && Motor.Devolver(Rutas.Limpia(a[1])) ? 0 : 2; case "--quitar": return Motor.Quitar(a[1]);
        }
        if (a.Length == 3 && a[0] == "--quitar-otra") return Motor.QuitarOtra(a[1], a[2]);
        if (a.Length != 8) return 2;
        Recursos.SacarLetra(a[4]); new Application().Run(new Ventana(Encargo.De(a))); return 0;
      } catch (Exception e) { Registro.Apunta(e.ToString()); return 4; }
    }
#endif
  }
}
