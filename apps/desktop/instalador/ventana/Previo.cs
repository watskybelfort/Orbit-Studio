// Lo que se mira ANTES de tocar nada: si el paquete llegó entero, si cabe y si Orbit está abierto.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace OrbitSetup {
  /// El paquete de la app va dentro del instalador sin comprimir: un .7z entero, tal cual.
  static class Paquete {
    static readonly byte[] Firma = { 0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C };
    /// Dónde empieza y cuánto mide cada .7z que haya dentro; el de la app es el grande.
    public static bool Buscar(Stream s, out long inicio, out long largo) {
      inicio = -1; largo = 0; var b = new byte[1 << 20]; long base_ = 0; int guardado = 0;
      while (true) {
        s.Position = base_ + guardado; int n = s.Read(b, guardado, b.Length - guardado); if (n <= 0) break;
        int hay = guardado + n; int i = 0; bool salto = false;
        while (i + 32 <= hay) {
          i = Array.IndexOf(b, Firma[0], i, hay - i); if (i < 0 || i + 32 > hay) break;
          bool es = true; for (int k = 1; k < 6 && es; k++) es = b[i + k] == Firma[k];
          if (es && b[i + 6] == 0) {
            long cola = BitConverter.ToInt64(b, i + 12), mide = BitConverter.ToInt64(b, i + 20), total = 32 + cola + mide, aqui = base_ + i;
            // La cabecera lleva su propia suma: así no se confunde con seis bytes que coincidan.
            if (cola >= 0 && mide >= 0 && total > 32 && Crc(b, i + 12, 20) == BitConverter.ToUInt32(b, i + 8)) {
              if (total > largo) { inicio = aqui; largo = total; }
              base_ = aqui + total; guardado = 0; salto = true; break;
            }
          }
          i++;
        }
        if (salto) { if (base_ >= s.Length) break; continue; }
        guardado = Math.Min(31, hay); Buffer.BlockCopy(b, hay - guardado, b, 0, guardado); base_ += hay - guardado;
      }
      return inicio >= 0;
    }
    static uint Crc(byte[] b, int de, int n) { uint c = 0xFFFFFFFF; for (int i = 0; i < n; i++) { c ^= b[de + i]; for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? (c >> 1) ^ 0xEDB88320 : c >> 1; } return ~c; }

    /// null si está entero; si no, por qué. `mide` queda con lo que ocupa el paquete.
    public static string PorQueNo(string exe, string sha512, out long mide) {
      mide = 0;
      try {
        using (var s = new FileStream(exe, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16)) {
          long inicio; if (!Buscar(s, out inicio, out mide)) return "no está el paquete";
          if (inicio + mide > s.Length) return "el paquete está cortado";
          using (var h = SHA512.Create()) {
            s.Position = inicio; var b = new byte[1 << 20]; long falta = mide;
            while (falta > 0) { int n = s.Read(b, 0, (int)Math.Min(b.Length, falta)); if (n <= 0) return "el paquete está cortado"; h.TransformBlock(b, 0, n, b, 0); falta -= n; }
            h.TransformFinalBlock(b, 0, 0);
            return string.Equals(BitConverter.ToString(h.Hash).Replace("-", ""), sha512, StringComparison.OrdinalIgnoreCase) ? null : "el SHA-512 no es el suyo";
          }
        }
      } catch (IOException e) { return "no se puede leer: " + e.GetType().Name; } catch (UnauthorizedAccessException) { return "no se puede leer"; }
    }
  }

  static class Disco {
    [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool GetDiskFreeSpaceExW(string d, out ulong mio, out ulong total, out ulong libre);
    public static Func<string, double> Libre = delegate(string ruta) {
      var d = ruta; while (d != null && !Directory.Exists(d)) d = Path.GetDirectoryName(d);
      ulong mio, t, l; return d != null && GetDiskFreeSpaceExW(d, out mio, out t, out l) ? mio : double.MaxValue; // sin dato no se frena a nadie
    };
    /// Cuánto pide cada disco: en el temporal, el paquete y lo descomprimido; en el destino, la app;
    /// en el de la persona, la copia del instalador que sirve para actualizar bajando solo lo que cambia.
    public static Dictionary<string, double> Hace(string temporal, string destino, string local, double paquete, double app, double instalador) {
      var d = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
      Action<string, double> suma = delegate(string r, double b) { var raiz = Path.GetPathRoot(r); double x; d.TryGetValue(raiz, out x); d[raiz] = x + b; };
      suma(temporal, paquete + app); suma(destino, app); suma(local, instalador); return d;
    }
    /// ¿Falta sitio en algún disco? Devuelve lo que hace falta y lo que queda en el peor.
    public static bool Falta(Dictionary<string, double> hace, out double pide, out double queda) {
      pide = queda = 0; bool falta = false;
      foreach (var x in hace) { double l = Libre(x.Key); if (l < x.Value && (!falta || x.Value - l > pide - queda)) { falta = true; pide = x.Value; queda = l; } }
      return falta;
    }
  }

  /// Orbit abierto: se le pide que se cierre como lo haría la «×», y pregunta «¿Guardar?». Nunca se le mata.
  static class Abierto {
    delegate bool Cada(IntPtr h, IntPtr l);
    [DllImport("user32")] static extern bool EnumWindows(Cada c, IntPtr l);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32")] static extern IntPtr GetWindow(IntPtr h, int c);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32")] static extern bool PostMessageW(IntPtr h, int m, IntPtr w, IntPtr l);
    [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("kernel32")] static extern IntPtr OpenProcess(uint a, bool i, uint pid);
    [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr h, int f, StringBuilder s, ref int n);
    [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);

    /// ¿Tiene alguien cogido el programa? Lo mismo que mira NSIS: si se puede abrir para escribir, no.
    public static bool Esta(string exe) {
      if (!File.Exists(exe)) return false;
      try { using (new FileStream(exe, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite | FileShare.Delete)) return false; }
      catch (IOException) { return true; } catch (UnauthorizedAccessException) { return true; }
    }
    static string De(uint pid) {
      var h = OpenProcess(0x1000, false, pid); if (h == IntPtr.Zero) return null;
      try { var s = new StringBuilder(1024); int n = s.Capacity; return QueryFullProcessImageNameW(h, 0, s, ref n) ? s.ToString() : null; } finally { CloseHandle(h); }
    }
    /// Pide el cierre a la ventana principal. Las sueltas («Mixer — Orbit Studio») se van con ella.
    public static int PedirCierre(string exe) {
      int pedidos = 0;
      EnumWindows(delegate(IntPtr h, IntPtr l) {
        if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
        var t = new StringBuilder(256); GetWindowTextW(h, t, 256); if (t.ToString() != "Orbit Studio") return true;
        uint pid; GetWindowThreadProcessId(h, out pid); if (!string.Equals(De(pid), exe, StringComparison.OrdinalIgnoreCase)) return true;
        SetForegroundWindow(h); PostMessageW(h, 0x10, IntPtr.Zero, IntPtr.Zero); pedidos++; return true;
      }, IntPtr.Zero);
      return pedidos;
    }
    public static Process ProcesoDe(string hwnd) {
      long n; if (!long.TryParse(hwnd, out n) || n == 0) return null; uint pid; GetWindowThreadProcessId(new IntPtr(n), out pid); if (pid == 0) return null;
      try { return Process.GetProcessById((int)pid); } catch (ArgumentException) { return null; }
    }
  }

  static class Version_ {
    /// Menor que cero si `a` es más vieja que `b`. «4.1.0-beta.1» va antes que «4.1.0».
    public static int Comparar(string a, string b) {
      Func<string, int[]> n = delegate(string v) { var p = v.Split('-')[0].Split('.'); var r = new int[4]; for (int i = 0; i < 4 && i < p.Length; i++) int.TryParse(p[i], out r[i]); return r; };
      var x = n(a); var y = n(b); for (int i = 0; i < 4; i++) if (x[i] != y[i]) return x[i].CompareTo(y[i]);
      return (a.Contains("-") ? 0 : 1).CompareTo(b.Contains("-") ? 0 : 1);
    }
  }
}
