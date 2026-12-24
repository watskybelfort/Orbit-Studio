// El motor (ventana/Motor.cs) con un Orbit de mentira, siempre dentro de la carpeta de la
// prueba: nueva, en la temporal y con ruta absoluta. Las rutas y las listas malas van solo
// contra las funciones que validan, donde no hay nada que borrar.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;

namespace OrbitSetup {
  static class PruebasMotor {
    static int cuenta; static string raiz;
    static void Dice(bool bien, string que) { Pruebas.Dice(bien, que); }

    static void Pon(string c, string rel, string que) {
      var f = Path.GetFullPath(Path.Combine(c, rel)); if (!f.StartsWith(raiz + "\\", StringComparison.OrdinalIgnoreCase)) throw new ArgumentException("fuera de la prueba");
      Directory.CreateDirectory(Path.GetDirectoryName(f)); File.WriteAllText(f, que);
    }
    static readonly string[] Comunes = { Ventana.App, "resources.pak", @"locales\es.pak", @"resources\elevate.exe" };
    static readonly string[] Viejos = { @"resources\sound-library\drums\kick.wav", @"resources\sound-library\viejos\antiguo.wav" };
    static readonly string[] Nuevos = { @"resources\sound-library\drums\kick.wav", @"resources\sound-library\drums\nuevo.wav", @"resources\sound-library\nuevos\uno.wav" };
    static string Manifiesto(string[] wavs) { return "{\"entries\":[" + string.Join(",", wavs.Select(w => "{\"id\":1,\"samples\":[{\"file\":\"" + w.Substring(@"resources\sound-library\".Length).Replace('\\', '/') + "\"}]}")) + "]}"; }
    static void Archivos(string c, string v, string[] wavs) {
      foreach (var r in Comunes.Concat(wavs)) Pon(c, r, v + " " + r); Pon(c, @"resources\sound-library\manifest.json", Manifiesto(wavs));
      Pon(c, @"resources\app.asar.unpacked\nm\onnx.node", v);
      // La cabecera de un asar: cuatro enteros y el JSON con lo que va fuera.
      var json = Encoding.UTF8.GetBytes("{\"files\":{\"out\":{\"files\":{\"main.js\":{\"size\":1,\"offset\":\"0\"}}},\"nm\":{\"files\":{\"onnx.node\":{\"size\":2,\"unpacked\":true}}}}}"); var asar = new MemoryStream();
      foreach (var n in new[] { 4, json.Length + 8, json.Length + 4, json.Length }) asar.Write(BitConverter.GetBytes(n), 0, 4); asar.Write(json, 0, json.Length); var cola = Encoding.UTF8.GetBytes(v); asar.Write(cola, 0, cola.Length);
      Pon(c, @"resources\app.asar", ""); File.WriteAllBytes(Path.Combine(c, @"resources\app.asar"), asar.ToArray());
    }
    static void Registrados(string c, string v) { Pon(c, Inventario.Quitador, "quitador " + v); Pon(c, Inventario.Icono, "icono"); Pon(c, Inventario.Idioma, "es"); }
    static void Lista(string c) {
      var s = new List<string>(); foreach (var f in Directory.GetFiles(c, "*", SearchOption.AllDirectories)) { var r = f.Substring(c.Length + 1); if (r != Inventario.Lista) s.Add(new FileInfo(f).Length + "\t" + r); }
      Pon(c, Inventario.Lista, string.Join("\n", s) + "\ntotal\t" + s.Count + "\n");
    }
    /// Un Orbit como los de antes: sin su lista. `ajenos`: cosas de la persona por dentro.
    static string Vieja(string nombre, bool ajenos) {
      Pruebas.caso = nombre + ": "; var c = Path.Combine(raiz, "m" + ++cuenta, "Programas ñ", "Orbit Studio"); Archivos(c, "v1", Viejos); Registrados(c, "v1"); if (ajenos) Ajeno(c); return c;
    }
    static void Ajeno(string c) {
      Pon(c, "cancion.orbit", "mía"); Pon(c, @"resources\sound-library\drums\mia.wav", "mía"); Pon(c, @"resources\sound-library\drums\nuevo.wav", "mía, con el nombre de uno que vendrá"); Pon(c, @"resources\sound-library\mis voces\toma.wav", "mía");
      var fuera = Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(c)), "fuera"); Pon(fuera, "tesoro.wav", "tesoro"); Pruebas.Union(Path.Combine(c, @"resources\sound-library\drums\enlace"), fuera);
    }
    static bool Tesoro(string c) { return File.Exists(Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(c)), "fuera", "tesoro.wav")); }
    /// Todo lo que hay, con su contenido. En un enlace no se entra.
    static List<string> Foto(string c, string rel = "") {
      var s = new List<string>(); if (!Directory.Exists(Path.Combine(c, rel))) return s;
      foreach (var h in Directory.GetFileSystemEntries(Path.Combine(c, rel))) {
        var r = Path.Combine(rel, Path.GetFileName(h)); var a = File.GetAttributes(h); if (r == Motor.Nueva) continue;
        if ((a & FileAttributes.ReparsePoint) != 0) s.Add(r + " (enlace)"); else if ((a & FileAttributes.Directory) != 0) { s.Add(r + "\\"); s.AddRange(Foto(c, r)); } else s.Add(r + " = " + Convert.ToBase64String(File.ReadAllBytes(h)));
      }
      s.Sort(StringComparer.Ordinal); return s;
    }
    static bool Igual(List<string> a, List<string> b) { return a.SequenceEqual(b); }
    static string Difiere(List<string> a, List<string> b) { return string.Join(", ", a.Except(b).Select(x => "-" + x.Split('=')[0]).Concat(b.Except(a).Select(x => "+" + x.Split('=')[0])).Take(6)); }

    /// Lo que hace NSIS: preparar, descomprimir, poner, dejar el desinstalador, confirmar.
    static int Actualizar(string c, Action<string> tocar = null) {
      int r = Motor.Preparar(c); if (r != 0) return r; var n = Path.Combine(c, Motor.Nueva); Archivos(n, "v2-más-larga", Nuevos); Lista(n); if (tocar != null) tocar(n);
      r = Motor.Poner(c); if (r != 0) return r; Pon(c, Inventario.Quitador, "quitador v2"); Pon(c, Inventario.Icono, "icono"); return Confirma(c);
    }
    /// Como poner.nsh: si no da 0 pero ya no hay nada apartado, quedó bien; y si lo hay, se devuelve.
    static int Confirma(string c) {
      int r = Motor.Confirmar(c); if (r == 0) return 0; if (!Directory.Exists(Path.Combine(c, Motor.Antes))) return 0; Motor.Vuelve(c); return r;
    }
    static void Falla(int en, Exception con, bool siempre = false) { int n = 0; Motor.Paso = q => { n++; if (n == en || (siempre && n > en)) throw con; }; }
    static void Bien() { Motor.Paso = delegate { }; }
    static bool SinRestos(string c) { return !Directory.Exists(c) || !Directory.GetFileSystemEntries(c, ".orbit-*").Any(); }

    public static void Todo(string c, bool cortes) {
      raiz = c; Motor.Intentos = 1; Motor.Turno = @"Local\OrbitPruebas" + Process.GetCurrentProcess().Id; if (cortes) { CadaPaso(); Muere(); } else { Listas(); Actualiza(); Turnos(); Quita(); OtraCarpeta(); } Pruebas.caso = "";
    }

    static void Listas() {
      Pruebas.caso = "listas: ";
      foreach (var mala in new[] { null, "", ".", "..", "\\", "/", @"..\x", @"resources\..\x", @"resources\..", @"resources\", @"resources\\x", "resources/x", @"C:\x", @"C:x", @"resources\a:b", @"\\s\x", @"resources\a*", "cancion.orbit", "resources", "locales", "mis voces", @"mis voces\a.wav", Motor.Antes, Motor.Nueva + @"\x", @"resources\x ", @"resources\x.", Inventario.Quitador })
        Dice(!Inventario.Vale(mala), "no vale «" + mala + "»");
      foreach (var r in Inventario.Raiz.Concat(Nuevos).Concat(new[] { Inventario.Lista })) Dice(Inventario.Vale(r), "vale " + r);
      Func<string, bool> si = t => Inventario.Entender((t + "total\t" + t.Count(x => x == '\n')).Split('\n')) != null; const string b = "3\tOrbit Studio.exe\n4\tresources\\app.asar\n";
      Dice(si(b), "una lista buena"); Dice(!si(b + "3\t..\\x\n"), "una ruta mala la invalida entera"); Dice(!si(b + "x\tresources\\a\n") && !si(b + "-1\tresources\\a\n") && !si(b + "resources\\a\n"), "un tamaño malo también"); Dice(!si("3\tOrbit Studio.exe\n") && !si("4\tresources\\app.asar\n") && !si(""), "sin el programa no vale"); Dice(!si(b + "3\torbit studio.EXE\n"), "ni repetida");
      { var entera = (b + "1\tresources\\a\ntotal\t3\n").TrimEnd('\n'); int cuela = 0; for (int i = 0; i < entera.Length; i++) if (Inventario.Entender(entera.Substring(0, i).Split('\n')) != null) cuela++;
        Dice(Inventario.Entender(entera.Split('\n')) != null && cuela == 0, "cortada por cualquier sitio, no vale"); Dice(Inventario.Entender((b + "total\t3").Split('\n')) == null && Inventario.Entender((b + "total\t2\n1\tresources\\a").Split('\n')) == null && Inventario.Entender(new string[0]) == null, "ni si no cuadra el total, ni con algo detrás"); }
    }

    static void Actualiza() {
      var c = Vieja("actualizar desde una versión sin lista", true); int r = Actualizar(c); var f = Foto(c);
      Dice(r == 0 && File.ReadAllText(Path.Combine(c, Ventana.App)).StartsWith("v2") && File.ReadAllText(Path.Combine(c, Inventario.Quitador)) == "quitador v2", "queda la nueva, con su desinstalador (" + r + ")");
      Dice(!f.Any(x => x.Contains("antiguo.wav") || x.Contains("viejos")), "lo de la vieja que ya no viene se va");
      Dice(File.ReadAllText(Path.Combine(c, "cancion.orbit")) == "mía" && File.Exists(Path.Combine(c, @"resources\sound-library\drums\mia.wav")) && File.Exists(Path.Combine(c, @"resources\sound-library\mis voces\toma.wav")), "lo de la persona sigue");
      Dice(File.ReadAllText(Path.Combine(c, @"resources\sound-library\drums\nuevo.wav")).StartsWith("v2") && File.ReadAllText(Path.Combine(c, @"resources\sound-library\drums\nuevo (tuyo).wav")).StartsWith("mía"), "el que ocupaba el sitio de uno nuevo queda al lado");
      Dice(f.Contains(@"resources\sound-library\drums\enlace (enlace)") && Tesoro(c), "un enlace de la persona ni se toca"); Dice(SinRestos(c), "sin restos");
      var dos = Actualizar(c); Dice(dos == 0 && Igual(f, Foto(c)), "otra vez encima, ya con lista: igual " + Difiere(f, Foto(c)));

      c = Vieja("los sonidos son un enlace a otro disco", false); var otra = Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(c)), "otra"); Directory.Move(Path.Combine(c, @"resources\sound-library"), otra); Pon(otra, "mia.wav", "mía"); Pruebas.Union(Path.Combine(c, @"resources\sound-library"), otra); var tras = Foto(otra);
      Dice(Actualizar(c) == 0 && Igual(tras, Foto(otra)) && (File.GetAttributes(Path.Combine(c, @"resources\sound-library")) & FileAttributes.ReparsePoint) == 0, "se quita el enlace y lo de detrás sigue entero");

      c = Path.Combine(raiz, "m" + ++cuenta, "Orbit Studio"); Pruebas.caso = "la primera vez: "; Dice(Actualizar(c) == 0 && SinRestos(c) && File.Exists(Path.Combine(c, Ventana.App)), "se instala");
      foreach (var x in new Dictionary<string, Action<string>> { { "falta un archivo", n => File.Delete(Path.Combine(n, Nuevos[1])) }, { "uno cortado", n => File.WriteAllText(Path.Combine(n, @"resources\app.asar"), "x") }, { "sin lista", n => File.Delete(Path.Combine(n, Inventario.Lista)) } }) {
        c = Vieja("la nueva llega mal, " + x.Key, true); var antes = Foto(c); r = Actualizar(c, x.Value); Dice(r == Motor.NoPudo && Igual(antes, Foto(c)) && SinRestos(c), "no se toca la de antes " + Difiere(antes, Foto(c)));
      }
      c = Vieja("un archivo en uso", true); { var antes = Foto(c); using (new FileStream(Path.Combine(c, Viejos[1]), FileMode.Open, FileAccess.Read, FileShare.Read)) r = Actualizar(c); Dice(r == Motor.NoPudo && Igual(antes, Foto(c)) && SinRestos(c), "vuelve todo " + Difiere(antes, Foto(c))); }
      c = Vieja("un sonido de Orbit cambiado por otro", false); { // 106372: lo que mide 808-As-short.wav en todas las publicadas
        const string bombo = @"resources\sound-library\drums\kick.wav", corto = @"resources\sound-library\808s\808-As-short.wav", viejo = @"resources\sound-library\808s\808-C-cuerpo.wav"; Action<string> manifiesto = d => Pon(d, @"resources\sound-library\manifest.json", Manifiesto(Viejos.Concat(new[] { corto, viejo }).ToArray()));
        manifiesto(c); Pon(c, corto, new string('x', 106372)); Pon(c, viejo, "mío"); Dice(Actualizar(c) == 0 && !File.Exists(Path.Combine(c, corto)) && File.ReadAllText(Path.Combine(c, viejo)) == "mío", "sin lista: el de Orbit se va y el de la persona se queda");
        Pon(c, bombo, "mi bombo"); Pon(c, Nuevos[2], new string('y', 9)); r = Actualizar(c); Dice(r == 0 && File.ReadAllText(Path.Combine(c, bombo)).StartsWith("v2") && File.ReadAllText(Path.Combine(c, @"resources\sound-library\drums\kick (tuyo).wav")) == "mi bombo" && File.Exists(Path.Combine(c, @"resources\sound-library\nuevos\uno (tuyo).wav")), "con lista: queda al lado del nuevo");
        var una = Foto(c); Dice(Actualizar(c) == 0 && Igual(una, Foto(c)), "y no se repite en cada actualización"); File.WriteAllText(Path.Combine(c, "resources.pak"), "estropeado"); Dice(Actualizar(c) == 0 && Igual(una, Foto(c)), "un archivo del programa estropeado se repara, sin restos " + Difiere(una, Foto(c)));
        Pon(c, bombo, "otro mío"); Dice(Motor.Quitar(c) == 0 && File.ReadAllText(Path.Combine(c, bombo)) == "otro mío" && !File.Exists(Path.Combine(c, Nuevos[1])), "al quitar también se queda"); }
      c = Vieja("Orbit abierto otra vez", true); { var antes = Foto(c); int n = 0; Motor.Paso = q => n++; Func<FileStream> abrir = () => new FileStream(Path.Combine(c, Ventana.App), FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        using (abrir()) r = Actualizar(c); int q1 = n; int q2; using (abrir()) q2 = Motor.Quitar(c); var nada = Path.Combine(raiz, "m" + ++cuenta, "Orbit Studio"); Directory.CreateDirectory(nada); int q3; using (abrir()) q3 = Motor.QuitarOtra(c, nada); Bien();
        Dice(r == Motor.NoPudo && q1 == 0 && q2 == Motor.NoPudo && q3 == Motor.NoPudo && n == 0 && Igual(antes, Foto(c)), "ni se cambia ni se quita, y no se mueve nada"); Dice(Motor.Vuelve(c) == 0 && SinRestos(c) && Igual(antes, Foto(c)), "y la nueva no se queda al lado"); }
      c = Vieja("mientras se cambia", false); { var hay = ""; Motor.Paso = q => { if (q == "mover") hay += File.Exists(Path.Combine(c, Ventana.App)) ? "1" : "0"; }; r = Actualizar(c); Bien(); Dice(r == 0 && hay.StartsWith("10") && hay.TrimStart('1').TrimEnd('1').All(x => x == '0') && hay.EndsWith("1"), "no hay programa que abrir hasta que está todo: " + hay); }
      c = Vieja("falta el desinstalador nuevo", true); { var antes = Foto(c); Motor.Preparar(c); var n = Path.Combine(c, Motor.Nueva); Archivos(n, "v2-más-larga", Nuevos); Lista(n); r = Motor.Poner(c); int k = Motor.Confirmar(c); Dice(k == Motor.NoPudo && Directory.Exists(Path.Combine(c, Motor.Antes)), "«--confirmar» no deshace: si lo hiciera, NSIS creería que quedó la nueva"); k = Confirma(c); Dice(r == 0 && k == Motor.NoPudo && Igual(antes, Foto(c)) && SinRestos(c), "no se da por buena y vuelve la de antes " + Difiere(antes, Foto(c))); }
      c = Path.Combine(raiz, "m" + ++cuenta, "Orbit Studio"); Pruebas.caso = "carpeta con cosas de otro: "; Pon(c, "cancion.wav", "mía"); { var antes = Foto(c); Dice(Motor.Preparar(c) == Motor.NoVale && Motor.Poner(c) == Motor.NoVale && Motor.Quitar(c) == Motor.NoVale && Igual(antes, Foto(c)), "ni se instala ni se quita"); }
    }

    static void CadaPaso() {
      int fallos = 0, cortes = 0, dobles = 0, malos = 0; var mal = "";
      for (int k = 1; ; k++) { // falla una vez
        var c = Vieja("fallar en cada paso", true); var antes = Foto(c); Falla(k, new IOException("de mentira")); int r = Actualizar(c); Bien(); if (r == 0) break; fallos++;
        // Si lo que falló fue justo la vuelta, la siguiente vez se acaba de volver.
        if (!SinRestos(c)) Motor.Preparar(c); if (!Igual(antes, Foto(c)) || !Tesoro(c)) { malos++; mal += " " + k + ":" + Difiere(antes, Foto(c)); }
      }
      Dice(malos == 0 && fallos > 20, fallos + " sitios donde fallar, y siempre vuelve la de antes" + mal);
      malos = 0; mal = "";
      foreach (int luego in new[] { 0, 1, 2, 5, 9, 14 }) for (int k = 1; ; k++) { // se va la luz, y otra vez al volver
        var c = Vieja("quedarse sin luz", true); var antes = Foto(c); Falla(k, new Motor.Corte()); bool corto = false; try { Actualizar(c); } catch (Motor.Corte) { corto = true; } Bien(); if (!corto) break; cortes++;
        if (luego > 0) { Falla(luego, new Motor.Corte()); try { Motor.Preparar(c); } catch (Motor.Corte) { dobles++; } Bien(); }
        int r = Motor.Preparar(c); if (r != 0 || !Igual(antes, Foto(c)) || !Tesoro(c)) { malos++; mal += " " + k + "/" + luego + ":" + Difiere(antes, Foto(c)); }
      }
      Dice(malos == 0 && cortes > 100 && dobles > 50, cortes + " cortes, " + dobles + " con otro corte al volver, y siempre está la de antes" + mal);
      malos = 0;
      for (int k = 3; k < 26; k += 6) { // todo falla desde un punto: ni siquiera se puede volver
        var c = Vieja("el disco deja de responder", true); var antes = Foto(c); Falla(k, new IOException("de mentira"), true); int r = Actualizar(c); Bien(); Motor.Preparar(c); if (r == 0 || !Igual(antes, Foto(c))) malos++;
      }
      Dice(malos == 0, "nada se pierde: la siguiente vez vuelve la de antes");
    }

    /// El otro proceso: actualiza o quita, y se mata a sí mismo en el paso `k`. Con `k` negativo va despacio, y lo mata el de fuera.
    public static void Morir(string c, string que, int k, string turno) {
      raiz = c; Motor.Turno = turno; Motor.Intentos = 1; int n = 0; Motor.Paso = q => { if (k < 0) Thread.Sleep(4); else if (++n == k) { Process.GetCurrentProcess().Kill(); Thread.Sleep(Timeout.Infinite); } };
      var o = Path.Combine(raiz, que.Substring(1), "Programas ñ", "Orbit Studio"); if (que[0] == 'q') Motor.Quitar(o); else Actualizar(o);
    }
    /// Muere el proceso de verdad, a mitad, y NSIS pide «--devolver»: con 0 está la de antes; si ya se había confirmado, la nueva entera.
    static void Muere() {
      int muertes = 0, vueltas = 0, malos = 0; var mal = ""; var yo = Process.GetCurrentProcess().MainModule.FileName;
      foreach (var que in new[] { "a", "q" }) for (int k = 1; ; k += k < 6 ? 1 : 5) {
        bool fuera = k > 60; if (k > 100) break; // los primeros pasos, uno a uno; los últimos cuatro mueren cuando sea, también a media escritura
        var c = Vieja("muere el proceso a mitad", true); var antes = Foto(c); var suyos = Inventario.Presentes(c, Inventario.Suyos(c));
        using (var p = Process.Start(new ProcessStartInfo(yo, "--morir \"" + raiz + "\" " + que + "m" + cuenta + " " + (fuera ? -1 : k) + " " + Motor.Turno) { UseShellExecute = false, RedirectStandardOutput = true })) {
          if (fuera && !p.WaitForExit(120 + (k - 60) * 9)) try { p.Kill(); } catch (InvalidOperationException) { } catch (System.ComponentModel.Win32Exception) { } // justo se estaba yendo
          if (!p.WaitForExit(30000)) { p.Kill(); p.WaitForExit(); Dice(false, "no acaba"); }
          if (p.ExitCode == 0) { if (!fuera) k = 60; continue; }
        }
        muertes++; bool medias = Directory.Exists(Path.Combine(c, Motor.Antes)); if (medias) vueltas++; int r = Motor.Vuelve(c); var ahora = Foto(c).Where(x => !x.StartsWith(Motor.Basura)).ToList();
        bool nueva = que == "a" ? Inventario.Leer(c) != null && Inventario.PorQueNoEsta(c, Inventario.Leer(c)) == null && File.ReadAllText(Path.Combine(c, Inventario.Quitador)) == "quitador v2" : suyos.Count > 5 && Inventario.Presentes(c, suyos).All(x => x == Inventario.Quitador); // el desinstalador se va el último: puede morir antes o después de eso
        if (r != 0 || !Tesoro(c) || !File.Exists(Path.Combine(c, "cancion.orbit")) || !(Igual(antes, Foto(c)) || (!medias && nueva))) { malos++; mal += " " + que + k + ":" + Difiere(antes, ahora); }
      }
      Dice(malos == 0 && muertes > 20 && vueltas > 12, muertes + " muertes, " + vueltas + " a medias, y «--devolver» deja lo que había" + mal);
      { var c = Vieja("un fallo que nadie esperaba", true); var antes = Foto(c); int no = 0, n = 0; for (int k = 2; k < 60; k += 7) { Falla(k, new InvalidOperationException("de mentira")); int r = Actualizar(c); Bien(); if (r == 0) break; n++; if (Motor.Vuelve(c) != 0 || !Igual(antes, Foto(c))) no++; } Dice(no == 0 && n > 3, n + " veces, también se vuelve"); }
      { var c = Vieja("al volver, el sitio está ocupado", true); var antes = Foto(c); Falla(14, new Motor.Corte()); bool corto = false; try { Actualizar(c); } catch (Motor.Corte) { corto = true; } Bien(); Dice(corto && !File.Exists(Path.Combine(c, @"resources\elevate.exe")) && !File.Exists(Path.Combine(c, Viejos[1])), "cortado con la de antes fuera");
        // Un archivo donde iba otro, una carpeta donde iba un archivo y un archivo donde iba una carpeta.
        Pon(c, "resources.pak", "puesto después"); Pon(c, @"resources\elevate.exe\dentro.txt", "puesto después"); Directory.Delete(Path.Combine(c, @"resources\sound-library\viejos"), false); Pon(c, @"resources\sound-library\viejos", "puesto después");
        int uno = Motor.Vuelve(c); var ahora = Foto(c); Dice(uno == 0 && SinRestos(c) && antes.All(ahora.Contains), "vuelve entera " + Difiere(antes, ahora));
        Dice(File.ReadAllText(Path.Combine(c, "resources (tuyo).pak")) == "puesto después" && File.Exists(Path.Combine(c, @"resources\elevate (tuyo).exe\dentro.txt")) && File.ReadAllText(Path.Combine(c, @"resources\sound-library\viejos (tuyo)")) == "puesto después", "y lo que estorbaba queda al lado"); }
      { var c = Vieja("no se puede volver", true); var antes = Foto(c); Falla(12, new IOException("de mentira"), true); int r = Actualizar(c), v = Motor.Vuelve(c); Bien(); Dice(r != 0 && v == Motor.NoPudo && Motor.Vuelve(c) == 0 && Igual(antes, Foto(c)), "se dice, y no se da por bueno hasta que vuelve"); }
    }

    static void Turnos() {
      var c = Vieja("dos motores a la vez", true); var antes = Foto(c); int n = 0, r, q, d, p; Motor.Espera = 50; Motor.Paso = x => n++;
      using (var listo = new ManualResetEvent(false)) using (var suelta = new ManualResetEvent(false)) {
        var otro = new Thread(delegate() { using (var m = new Mutex(true, Motor.Turno)) { listo.Set(); suelta.WaitOne(); m.ReleaseMutex(); } }); otro.Start(); listo.WaitOne();
        p = Motor.Preparar(c); r = Motor.Poner(c); q = Motor.Quitar(c); d = Motor.Vuelve(c); suelta.Set(); otro.Join();
      }
      Bien(); Dice(p == Motor.NoPudo && r == Motor.NoPudo && q == Motor.NoPudo && d == Motor.NoPudo && n == 0 && Igual(antes, Foto(c)), "el segundo no toca nada");
      var muerto = new Thread(delegate() { new Mutex(true, Motor.Turno).WaitOne(); }); muerto.Start(); muerto.Join(); Motor.Espera = 30000;
      Dice(Actualizar(c) == 0, "si el otro murió con el turno cogido, se sigue");
    }

    static void Quita() {
      var c = Vieja("quitar una sin lista", true); int r = Motor.Quitar(c); var f = Foto(c);
      var queda = new[] { "cancion.orbit", @"drums\mia.wav", @"drums\nuevo.wav", @"mis voces\toma.wav", @"drums\enlace (enlace)" };
      Dice(r == 0 && f.Count(x => !x.EndsWith("\\")) == queda.Length && queda.All(q => f.Any(x => x.Contains(q))) && Tesoro(c), "se va Orbit y queda lo de la persona: " + string.Join(", ", f.Select(x => x.Split('=')[0])));
      c = Vieja("quitar una con lista", false); Dice(Actualizar(c) == 0 && Motor.Quitar(c) == 0 && !Directory.Exists(c), "no queda nada, ni la carpeta");
      c = Vieja("quitar con un enlace a los sonidos", false); { var otra = Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(c)), "otra"); Directory.Move(Path.Combine(c, @"resources\sound-library"), otra); Pruebas.Union(Path.Combine(c, @"resources\sound-library"), otra); var tras = Foto(otra); Dice(Motor.Quitar(c) == 0 && Igual(tras, Foto(otra)) && tras.Count > 3 && !Directory.Exists(c), "lo de detrás sigue entero"); }
      c = Vieja("quitar con un archivo en uso", true); { var antes = Foto(c); using (new FileStream(Path.Combine(c, Viejos[0]), FileMode.Open, FileAccess.Read, FileShare.Read)) r = Motor.Quitar(c); Dice(r == Motor.NoPudo && Igual(antes, Foto(c)), "se queda entero " + Difiere(antes, Foto(c))); }
      int malos = 0, n = 0; for (int k = 1; ; k++) { c = Vieja("quitar, fallando en cada paso", true); var antes = Foto(c); Falla(k, new IOException("de mentira")); r = Motor.Quitar(c); Bien(); if (r == 0) break; n++; if (!Igual(antes, Foto(c))) malos++; if (Motor.Quitar(c) != 0 || !Tesoro(c)) malos++; }
      Dice(malos == 0 && n > 10, n + " sitios donde fallar: se queda entero y a la segunda se quita");
    }

    static void OtraCarpeta() {
      var v = Vieja("cambiar de carpeta", true); var n = Path.Combine(raiz, "m" + ++cuenta, "Orbit Studio"); Actualizar(n); Dice(Motor.QuitarOtra(v, n) == 0 && !File.Exists(Path.Combine(v, Ventana.App)) && File.Exists(Path.Combine(v, "cancion.orbit")) && File.Exists(Path.Combine(n, Ventana.App)), "se quita de la de antes y lo de la persona sigue allí");
      var alias = Path.Combine(raiz, "m" + ++cuenta); Directory.CreateDirectory(alias); alias = Path.Combine(alias, "Orbit Studio"); Pruebas.Union(alias, n); var antes = Foto(n);
      Dice(Motor.QuitarOtra(alias, n) == 0 && Motor.QuitarOtra(n + "\\", n) == 0 && Igual(antes, Foto(n)), "si es la misma escrita de otro modo, no se quita nada");
    }
  }
}
