// Los textos y las pantallas. Cada frase, en los dos idiomas y en el mismo sitio.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Windows.Controls;

namespace OrbitSetup {
  static class T {
    public static readonly string Guardado = Environment.GetEnvironmentVariable("ORBIT_IDIOMA") ?? ""; // el de la vez anterior: lo pasa NSIS
    public static bool En = Guardado == "en" || (Guardado != "es" && !HablaEspanol());
    /// Español si está entre los idiomas de Windows, aunque no sea el primero.
    static bool HablaEspanol() {
      try {
        using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Control Panel\International\User Profile")) {
          var l = k == null ? null : k.GetValue("Languages") as string[];
          if (l != null && l.Length > 0) return l.Any(EsEspanol);
        }
      } catch (System.Security.SecurityException) { }
      return EsEspanol(CultureInfo.CurrentUICulture.Name);
    }
    public static bool EsEspanol(string idioma) { return idioma.Equals("es", StringComparison.OrdinalIgnoreCase) || idioma.StartsWith("es-", StringComparison.OrdinalIgnoreCase); }
    public static string R(string es, string en) { return En ? en : es; }
    /// «498 MB», «1,4 GB». El espacio no se parte.
    public static string Tam(double bytes) {
      var c = CultureInfo.GetCultureInfo(En ? "en-US" : "es-ES");
      if (bytes >= 1e9) return (bytes / 1e9).ToString("0.0", c) + "\u00a0GB";
      return Math.Round(bytes / 1e6).ToString("0", c) + "\u00a0MB";
    }
  }

  sealed class Fila { public string Titulo, Detalle; public CheckBox Llave; public Button Accion; public TextBlock Letra; }
  sealed class Pantalla {
    public string Id, Titulo, Cuerpo, Pie, Principal, Secundario;
    /// Peligro: el botón es rojo, no es el de Intro y el foco va al otro. Marca: el nombre va dibujado.
    public bool Peligro, Compacta, Porcentaje, Marca, Cerrable = true;
    public double Progreso = 1, Pista, Pulso; public readonly List<Fila> Filas = new List<Fila>();
  }

  static class Catalogo {
    static CheckBox Ch(bool v) { return new CheckBox { IsChecked = v }; }
    static string Intactos { get { return T.R("Tus proyectos y grabaciones no se han tocado.", "Your projects and recordings were not touched."); } }

    public static Pantalla Bienvenida(string v, double b) {
      return new Pantalla { Id = "bienvenida", Marca = true, Titulo = "Orbit Studio", Cuerpo = T.R("Haz el beat. Canta encima.", "Make the beat. Sing over it."),
        Pie = T.R("Versión " + v + " · Ocupa " + T.Tam(b) + " · Sin permisos de administrador", "Version " + v + " · Takes up " + T.Tam(b) + " · No admin rights needed"),
        Principal = T.R("Instalar", "Install"), Secundario = T.R("Opciones", "Options") };
    }
    // Ya hay un Orbit instalado: tres casos según la versión.
    public static Pantalla Encima(string v, string hay) {
      return new Pantalla { Id = "encima", Titulo = T.R("Ya tienes Orbit " + hay, "You have Orbit " + hay),
        Cuerpo = T.R("Esta es la " + v + ". Tus proyectos, tus voces y tus ajustes se quedan como están.", "This is " + v + ". Your projects, vocals and settings stay as they are."),
        Principal = T.R("Actualizar a la " + v, "Update to " + v), Secundario = T.R("Ahora no", "Not now") };
    }
    public static Pantalla Reparar() {
      return new Pantalla { Id = "reparar", Titulo = T.R("Ya tienes esta versión", "You already have this one"),
        Cuerpo = T.R("Si algo no va bien, repararla vuelve a poner los archivos de Orbit. Lo tuyo no se toca.", "If something is off, repairing puts Orbit’s files back. Your work isn’t touched."),
        Principal = T.R("Reparar", "Repair"), Secundario = T.R("Dejarlo así", "Leave it") };
    }
    public static Pantalla MasNueva(string v, string hay) {
      return new Pantalla { Id = "masnueva", Titulo = T.R("Tienes una más nueva", "Yours is newer"),
        Cuerpo = T.R("En tu PC está la " + hay + " y este instalador es la " + v + ".", "Your PC has " + hay + " and this installer is " + v + "."),
        Principal = T.R("Seguir con la " + hay, "Keep " + hay), Secundario = T.R("Volver a la " + v, "Go back to " + v) };
    }
    public static Pantalla Opciones(string dir, bool escritorio, bool asociar) {
      return new Pantalla { Id = "opciones", Compacta = true, Titulo = T.R("Opciones", "Options"), Filas = {
          new Fila { Titulo = T.R("Carpeta", "Folder"), Detalle = dir, Accion = new Button { Content = T.R("Cambiar", "Change") } },
          new Fila { Titulo = T.R("Icono en el escritorio", "Desktop shortcut"), Llave = Ch(escritorio) },
          new Fila { Titulo = T.R("Abrir los .orbit con Orbit", "Open .orbit files with Orbit"), Detalle = T.R("Doble clic en un proyecto y se abre aquí", "Double-click a project to open it here"), Llave = Ch(asociar) } },
        Principal = T.R("Instalar", "Install"), Secundario = T.R("Volver", "Back") };
    }
    public static Pantalla OrbitAbierto() {
      return new Pantalla { Id = "abierto", Titulo = T.R("Orbit está abierto", "Orbit is open"),
        Cuerpo = T.R("Hay que cerrarlo para seguir. Si tienes algo sin guardar, Orbit te preguntará antes.", "It needs to close first. If anything is unsaved, Orbit will ask you before closing."),
        Principal = T.R("Cerrar Orbit y seguir", "Close Orbit and continue"), Secundario = T.R("Cancelar", "Cancel") };
    }
    public static Pantalla EsperandoCierre() {
      return new Pantalla { Id = "esperando", Titulo = T.R("Esperando a Orbit", "Waiting for Orbit"),
        Cuerpo = T.R("Si te pregunta por los cambios, contesta en su ventana. Esto sigue solo.", "If it asks about your changes, answer in its window. This continues by itself."), Secundario = T.R("Cancelar", "Cancel") };
    }
    public static Pantalla SigueAbierto() {
      return new Pantalla { Id = "sigueabierto", Titulo = T.R("Orbit sigue abierto", "Orbit is still open"), Cuerpo = T.R("Ciérralo y vuelve a probar. La versión que tenías está entera.", "Close it and try again. The version you had is intact."),
        Pie = Intactos, Principal = T.R("Reintentar", "Try again"), Secundario = T.R("Cancelar", "Cancel") };
    }
    public static Pantalla Trabajando(bool cerrable) { return new Pantalla { Id = "instalando", Porcentaje = true, Progreso = 0, Pista = 1, Pulso = 1, Cerrable = cerrable }; }
    public static Pantalla Listo(string v) {
      return new Pantalla { Id = "listo", Titulo = T.R("Todo listo", "You’re all set"), Cuerpo = T.R("Orbit Studio " + v + " ya está en tu PC.", "Orbit Studio " + v + " is on your PC."),
        Principal = T.R("Abrir Orbit", "Open Orbit"), Secundario = T.R("Cerrar", "Close") };
    }
    static Pantalla Error(string id, string titulo, string cuerpo, string principal, string secundario) {
      return new Pantalla { Id = id, Titulo = titulo, Cuerpo = cuerpo, Pie = Intactos, Progreso = 0.38, Pista = 1, Principal = principal, Secundario = secundario };
    }
    public static Pantalla SinSitio(double pide, double queda) {
      return Error("sinsitio", T.R("No cabe en el disco", "Not enough space"), T.R("Hacen falta " + T.Tam(pide) + " libres y quedan " + T.Tam(queda) + ". Haz sitio y vuelve a probar.", "It needs " + T.Tam(pide) + " free and you have " + T.Tam(queda) + ". Free up some space and try again."),
        T.R("Reintentar", "Try again"), T.R("Ver el registro", "View log"));
    }
    public static Pantalla Danado() {
      return Error("danado", T.R("La descarga llegó mal", "The download is damaged"), T.R("Vuelve a bajar el instalador. Tu PC sigue como estaba.", "Download the installer again. Your PC is unchanged."),
        T.R("Ir a la descarga", "Go to the download"), T.R("Cerrar", "Close"));
    }
    /// `elegir`: si se puede cambiar desde aquí. Con Orbit ya instalado, no.
    public static Pantalla CarpetaNoVale(bool elegir = true) {
      return Error("carpeta", T.R("Esa carpeta no sirve", "That folder won’t work"), T.R("Ya tiene otros archivos, es del sistema o su ruta es muy larga. Elige otra.", "It has other files, belongs to the system or its path is too long. Pick another one."),
        elegir ? T.R("Volver", "Back") : T.R("Cerrar", "Close"), null);
    }
    public static Pantalla Fallo(bool quitando, string porque = "") {
      if (porque == "a medias") return Error("fallo", T.R("Orbit quedó a medias", "Orbit is half done"), quitando
        ? T.R("Se paró mientras se quitaba y no se pudo volver atrás. Reinicia el PC y vuelve a quitarlo.", "It stopped while being removed and couldn’t be undone. Restart your PC and remove it again.")
        : T.R("Se paró a mitad y no se pudo volver atrás. Reinicia el PC y vuelve a abrir el instalador: lo deja bien.", "It stopped halfway and couldn’t be undone. Restart your PC and open the installer again to fix it."), T.R("Cerrar", "Close"), T.R("Ver el registro", "View log"));
      if (porque == "otro") return Error("fallo", T.R("Ya hay otro en marcha", "Another one is running"), T.R("Orbit se está instalando o quitando en otra ventana. Espera a que acabe y vuelve a probar.", "Orbit is being installed or removed in another window. Wait for it to finish and try again."), T.R("Cerrar", "Close"), T.R("Ver el registro", "View log"));
      return quitando
        ? Error("fallo", T.R("No se pudo quitar", "Couldn’t remove it"), T.R("Otro programa tiene ocupados los archivos de Orbit. Cierra lo que tengas abierto y vuelve a probar.", "Another program is holding Orbit’s files. Close what you have open and try again."), T.R("Cerrar", "Close"), T.R("Ver el registro", "View log"))
        : Error("fallo", T.R("No se pudo instalar", "Couldn’t install"), T.R("Otro programa, quizá el antivirus, tiene ocupados los archivos de Orbit. Vuelve a abrir el instalador.", "Another program, maybe your antivirus, is holding Orbit’s files. Open the installer again."), T.R("Cerrar", "Close"), T.R("Ver el registro", "View log"));
    }
    static string Con(double b, string es, string en) { return (b < 0 ? T.R("Midiendo…", "Measuring…") : T.Tam(b)) + (es == null ? "" : " · " + T.R(es, en)); }
    public static string DetalleTrabajo(double b) { return Con(b, "voces, autoguardados y versiones", "vocals, autosaves and versions"); }
    public static string DetalleAjustes(double b) { return Con(b, null, null); }
    public static string DetalleCache(double b) { return Con(b, "se vuelven a bajar solos", "downloaded again if needed"); }
    public static Pantalla Quitar(double trabajo, double ajustes, double cache, bool a, bool b, bool c) {
      return new Pantalla { Id = "desinstalar", Compacta = true, Titulo = T.R("Quitar Orbit Studio", "Remove Orbit Studio"),
        Cuerpo = T.R("Tus proyectos .orbit no se tocan. Elige qué más se queda.", "Your .orbit projects stay where they are. Choose what else to keep."), Filas = {
          new Fila { Titulo = T.R("Conservar grabaciones y copias", "Keep recordings and backups"), Detalle = DetalleTrabajo(trabajo), Llave = Ch(a) },
          new Fila { Titulo = T.R("Conservar ajustes, plugins y packs", "Keep settings, plugins and packs"), Detalle = DetalleAjustes(ajustes), Llave = Ch(b) },
          new Fila { Titulo = T.R("Conservar modelos de IA y caché", "Keep AI models and cache"), Detalle = DetalleCache(cache), Llave = Ch(c) } },
        Peligro = true, Principal = T.R("Desinstalar", "Uninstall"), Secundario = T.R("Cancelar", "Cancel") };
    }
    public static Pantalla Adios(bool trabajoFuera, bool quedaAlgo) {
      var c = trabajoFuera ? T.R("Tus proyectos siguen en su sitio. Las grabaciones están en la Papelera.", "Your projects are still where they were. The recordings are in the Recycle Bin.") : T.R("Tus proyectos y tus grabaciones siguen en su sitio.", "Your projects and recordings are still where they were.");
      return new Pantalla { Id = "adios", Titulo = T.R("Orbit se ha quitado", "Orbit was removed"), Cuerpo = c, Pie = quedaAlgo ? T.R("Algo de lo que querías borrar estaba en uso y se ha quedado.", "Something you wanted deleted was in use and is still there.") : null,
        Progreso = 0, Pista = 0.6, Principal = T.R("Cerrar", "Close"), Secundario = quedaAlgo ? T.R("Ver el registro", "View log") : null };
    }
  }
}
