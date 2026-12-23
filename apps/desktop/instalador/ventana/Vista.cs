// Cómo se ve: el emblema, que es la barra de progreso, y una pantalla con las mismas zonas siempre.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Shapes;
using Path = System.Windows.Shapes.Path;

namespace OrbitSetup {
  static class Recursos {
    static string carpeta;
    public static bool Contraste = SystemParameters.HighContrast, Quieto = !SystemParameters.ClientAreaAnimation;
    static string Leer(string n) { using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(n)) using (var r = new StreamReader(s)) return r.ReadToEnd(); }
    /// Inter, recortada. WPF solo la sabe leer de un archivo; NSIS limpia esa carpeta al salir.
    public static void SacarLetra(string en) {
      carpeta = System.IO.Path.Combine(en, "fuente"); Directory.CreateDirectory(carpeta);
      foreach (var n in new[] { "Texto.ttf", "Fuerte.ttf", "Titulo.ttf" })
        using (var o = Assembly.GetExecutingAssembly().GetManifestResourceStream(n)) using (var d = File.Create(System.IO.Path.Combine(carpeta, n))) o.CopyTo(d);
    }
    public static FontFamily Letra(string n) { return new FontFamily(new Uri(carpeta + "\\"), "./#" + n + ", Segoe UI Variable Text, Segoe UI"); }
    /// Los estilos usan los colores de la marca: van en un solo diccionario.
    public static ResourceDictionary Estilos() {
      const string cierre = "</ResourceDictionary>"; var marca = Leer("Marca.xaml"); var estilos = Leer("Estilos.xaml");
      var dentro = estilos.Substring(estilos.IndexOf('>', estilos.IndexOf("<ResourceDictionary", StringComparison.Ordinal)) + 1);
      if (Quieto) dentro = Regex.Replace(dentro, "Duration=\"[^\"]+\"", "Duration=\"0:0:0\"");
      if (Contraste) marca = AltoContraste(marca);
      return (ResourceDictionary)XamlReader.Parse(marca.Substring(0, marca.LastIndexOf(cierre, StringComparison.Ordinal)) + dentro);
    }
    // Con el contraste alto de Windows mandan sus colores, no los nuestros.
    static string AltoContraste(string x) {
      var c = new Dictionary<string, Color> { { "Fondo", SystemColors.WindowColor }, { "Superficie", SystemColors.WindowColor }, { "Texto", SystemColors.WindowTextColor }, { "Tenue", SystemColors.WindowTextColor },
        { "Linea", SystemColors.WindowTextColor }, { "Accion", SystemColors.HighlightColor }, { "Tinta", SystemColors.HotTrackColor }, { "Encendido", SystemColors.HighlightColor }, { "Apagado", SystemColors.GrayTextColor },
        { "PeligroFondo", SystemColors.HighlightColor }, { "PeligroTinta", SystemColors.HighlightTextColor }, { "MarcaTinta", SystemColors.WindowTextColor } };
      foreach (var k in c) x = Regex.Replace(x, "(x:Key=\"" + k.Key + "\" Color=\")[^\"]+", "${1}" + k.Value.ToString(CultureInfo.InvariantCulture));
      return x;
    }
  }

  // ── El anillo ES el progreso: el satélite va en la cabeza y tira de él ──────
  sealed class Emblema : Canvas {
    readonly Path pista = new Path(), arco = new Path(); readonly Ellipse sat; readonly List<Line> ondas = new List<Line>(); readonly List<double> altos = new List<double>();
    readonly double r, hueco, rSat; const double Cabeza = -45;
    public double Progreso = 1, Pista, Pulso;
    public Emblema(ResourceDictionary e) {
      Width = 64; Height = 64;
      var ini = PathGeometry.CreateFromGeometry((Geometry)e["AroTrazo"]).Figures[0].StartPoint; r = Math.Round((ini - new Point(32, 32)).Length, 2);
      hueco = Math.Atan2(ini.Y - 32, ini.X - 32) * 180 / Math.PI - Cabeza; rSat = ((EllipseGeometry)e["SateliteTrazo"]).RadiusX;
      pista.Stroke = (Brush)e["Pista"]; pista.StrokeThickness = 4; pista.Data = new EllipseGeometry(new Point(32, 32), r, r);
      arco.Stroke = Recursos.Contraste ? (Brush)e["Accion"] : (Brush)e["Aro"]; arco.StrokeThickness = 4; arco.StrokeStartLineCap = arco.StrokeEndLineCap = PenLineCap.Round;
      sat = new Ellipse { Width = rSat * 2, Height = rSat * 2, Fill = (Brush)e["MarcaTinta"] };
      Children.Add(pista); Children.Add(arco); Children.Add(sat);
      foreach (var f in PathGeometry.CreateFromGeometry((Geometry)e["OndasTrazo"]).Figures) {
        var fin = f.Segments[0] is LineSegment ? ((LineSegment)f.Segments[0]).Point : ((PolyLineSegment)f.Segments[0]).Points[0];
        var l = new Line { X1 = f.StartPoint.X, X2 = f.StartPoint.X, Stroke = (Brush)e["MarcaTinta"], StrokeThickness = 4, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round };
        ondas.Add(l); altos.Add(Math.Abs(fin.Y - f.StartPoint.Y)); Children.Add(l);
      }
      AutomationProperties.SetName(this, "Orbit Studio"); Pintar(0);
    }
    Point P(double g) { double a = g * Math.PI / 180; return new Point(32 + r * Math.Cos(a), 32 + r * Math.Sin(a)); }
    public void Pintar(double t) {
      pista.Opacity = Pista;
      double cabeza = Cabeza + 360 * Progreso, ini = Cabeza + hueco, fin = cabeza - hueco;
      if (fin - ini < 0.5) arco.Data = null;
      else { var f = new PathFigure { StartPoint = P(ini) }; f.Segments.Add(new ArcSegment(P(fin), new Size(r, r), 0, fin - ini > 180, SweepDirection.Clockwise, true)); arco.Data = new PathGeometry(new[] { f }); }
      var s = P(cabeza); SetLeft(sat, s.X - rSat); SetTop(sat, s.Y - rSat);
      for (int i = 0; i < ondas.Count; i++) { double h = altos[i] * (1 + Pulso * 0.42 * Math.Sin(t * (3.1 + i * 0.83) + i * 1.7)) / 2; ondas[i].Y1 = 32 - h; ondas[i].Y2 = 32 + h; }
    }
  }

  sealed class Vista : Grid {
    public const double Ancho = 440, Alto = 560, AltoPrincipal = 44;
    readonly ResourceDictionary est = Recursos.Estilos(); public readonly Emblema Emb; readonly Viewbox caja = new Viewbox();
    public readonly TextBlock Pct = new TextBlock(), Fase = new TextBlock(); public readonly Button Cerrar, Idioma;
    public Button Principal, Secundario; public Pantalla Actual; readonly Grid pila = new Grid(); int anunciado = -1;
    Brush B(string k) { return (Brush)est[k]; }
    static FontFamily Titulos { get { return Recursos.Letra("Orbit Titulo"); } } static FontFamily Texto { get { return Recursos.Letra("Orbit Texto"); } }
    public Vista() {
      Width = Ancho; Height = Alto; Background = B("Fondo"); UseLayoutRounding = true; TextOptions.SetTextFormattingMode(this, TextFormattingMode.Ideal);
      TextElement.SetFontFamily(this, Texto); TextElement.SetForeground(this, B("Texto"));
      Emb = new Emblema(est); caja.Child = Emb; caja.HorizontalAlignment = HorizontalAlignment.Center; caja.VerticalAlignment = VerticalAlignment.Top; Children.Add(caja);
      pila.Margin = new Thickness(28, 0, 28, 22); Children.Add(pila);
      var barra = new Grid { Height = 44, VerticalAlignment = VerticalAlignment.Top, Background = Brushes.Transparent };
      barra.MouseLeftButtonDown += delegate { var w = Window.GetWindow(this); if (w != null) w.DragMove(); };
      Idioma = new Button { Style = (Style)est["Secundario"], FontSize = 12, Height = 28, Foreground = B("Tenue"), HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(8, 0, 0, 0), TabIndex = 90 };
      Cerrar = new Button { Style = (Style)est["Secundario"], Width = 44, Height = 32, Padding = new Thickness(0), HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 0, 6, 0), TabIndex = 91,
        Content = new Path { Data = Geometry.Parse("M0,0 L10,10 M10,0 L0,10"), Stroke = B("Tenue"), StrokeThickness = 1.4, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round } };
      barra.Children.Add(Idioma); barra.Children.Add(Cerrar); Children.Add(barra);
      AutomationProperties.SetLiveSetting(Fase, AutomationLiveSetting.Polite);
    }
    TextBlock Txt(string s, double tam, Brush b, double alto) { return new TextBlock { Text = s, FontFamily = Texto, FontSize = tam, Foreground = b, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center, LineHeight = alto }; }
    // Como text-wrap: balance: el ancho más estrecho que no añade una línea.
    static void Equilibrar(TextBlock t, double max) {
      t.MaxWidth = max; t.Measure(new Size(max, 9999)); double alto = t.DesiredSize.Height, lo = max / 2, hi = max;
      for (int i = 0; i < 8; i++) { double m = (lo + hi) / 2; t.MaxWidth = m; t.Measure(new Size(m, 9999)); if (t.DesiredSize.Height > alto + 0.5) lo = m; else hi = m; }
      t.MaxWidth = Math.Ceiling(hi);
    }
    public void Poner(Pantalla p) {
      Actual = p; anunciado = -1;
      Emb.Progreso = p.Progreso; Emb.Pista = p.Pista; Emb.Pulso = Recursos.Quieto ? 0 : p.Pulso; Emb.Pintar(1.3);
      double lado = p.Compacta ? 72 : 168, arriba = p.Compacta ? 56 : 68;
      caja.Width = caja.Height = lado; caja.Margin = new Thickness(0, arriba, 0, 0);
      pila.Children.Clear(); pila.RowDefinitions.Clear();
      pila.RowDefinitions.Add(new RowDefinition { Height = new GridLength(arriba + lado + (p.Compacta ? 16 : 26)) });
      // Título, texto, hueco, pie, principal y secundario. Los dos botones siempre tienen su sitio: no saltan de una pantalla a otra.
      foreach (var alto in new[] { GridLength.Auto, GridLength.Auto, new GridLength(1, GridUnitType.Star), GridLength.Auto, new GridLength(AltoPrincipal), new GridLength(38) }) pila.RowDefinitions.Add(new RowDefinition { Height = alto });
      Action<UIElement, int> en = (e, f) => { Grid.SetRow(e, f); pila.Children.Add(e); };
      if (p.Porcentaje) {
        Pct.FontFamily = Titulos; Pct.FontSize = 40; Pct.HorizontalAlignment = HorizontalAlignment.Center; Typography.SetNumeralAlignment(Pct, FontNumeralAlignment.Tabular);
        Fase.FontFamily = Texto; Fase.FontSize = 15; Fase.Foreground = B("Tenue"); Fase.TextAlignment = TextAlignment.Center; Fase.TextWrapping = TextWrapping.Wrap; Fase.HorizontalAlignment = HorizontalAlignment.Center; Fase.Margin = new Thickness(0, 6, 0, 0);
        foreach (var x in new[] { Pct, Fase }) { var padre = x.Parent as Panel; if (padre != null) padre.Children.Remove(x); }
        var s = new StackPanel(); s.Children.Add(Pct); s.Children.Add(Fase); en(s, 1);
      } else {
        if (p.Marca) {
          var nombre = new Path { Data = (Geometry)est["NombreTrazo"], Fill = B("MarcaTinta"), Stretch = Stretch.Uniform, Width = 212, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 4, 0, 4) };
          AutomationProperties.SetName(nombre, p.Titulo); en(nombre, 1);
        } else { var t = Txt(p.Titulo, p.Compacta ? 22 : 28, B("Texto"), p.Compacta ? 28 : 34); t.FontFamily = Titulos; Equilibrar(t, 384); AutomationProperties.SetHeadingLevel(t, AutomationHeadingLevel.Level1); en(t, 1); }
        if (p.Cuerpo != null) { var c = Txt(p.Cuerpo, p.Compacta ? 13 : 15, B("Tenue"), p.Compacta ? 18 : 22); Equilibrar(c, 344); c.Margin = new Thickness(0, 8, 0, 0); en(c, 2); }
      }
      if (p.Filas.Count > 0) {
        var zona = new Border { Margin = new Thickness(0, 18, 0, 0), VerticalAlignment = VerticalAlignment.Top, CornerRadius = new CornerRadius(12), Background = B("Superficie"), BorderBrush = B("Linea"), BorderThickness = new Thickness(1), Child = Lista(p.Filas) };
        en(zona, 3);
      }
      if (p.Pie != null) { var pie = Txt(p.Pie, 12, B("Tenue"), 16); Equilibrar(pie, 384); pie.Margin = new Thickness(0, 0, 0, 12); en(pie, 4); }
      Principal = null; Secundario = null;
      if (p.Principal != null) { Principal = new Button { Style = (Style)est["Principal"], Content = p.Principal, IsDefault = !p.Peligro, TabIndex = 20 }; if (p.Peligro) { Principal.Background = B("PeligroFondo"); Principal.Foreground = B("PeligroTinta"); } en(Principal, 5); }
      if (p.Secundario != null) { Secundario = new Button { Style = (Style)est["Secundario"], Content = p.Secundario, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 6, 0, 0), TabIndex = 21 }; en(Secundario, 6); }
      Cerrar.Visibility = p.Cerrable ? Visibility.Visible : Visibility.Collapsed; AutomationProperties.SetName(Cerrar, T.R("Cerrar", "Close"));
      Idioma.Visibility = p.Id == "bienvenida" ? Visibility.Visible : Visibility.Collapsed; Idioma.Content = T.En ? "Español" : "English";
    }
    StackPanel Lista(List<Fila> filas) {
      var lista = new StackPanel();
      for (int i = 0; i < filas.Count; i++) {
        var f = filas[i]; var g = new Grid { MinHeight = f.Detalle != null ? 48 : 44, Margin = new Thickness(16, 0, 14, 0) }; g.ColumnDefinitions.Add(new ColumnDefinition()); g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var izq = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 6, 10, 6) }; izq.Children.Add(new TextBlock { Text = f.Titulo, FontSize = 13, Foreground = B("Texto"), TextTrimming = TextTrimming.CharacterEllipsis });
        if (f.Detalle != null) { f.Letra = new TextBlock { Text = f.Detalle, FontSize = 12, Foreground = B("Tenue"), TextTrimming = TextTrimming.CharacterEllipsis, Margin = new Thickness(0, 1, 0, 0) }; if (f.Accion != null) f.Letra.ToolTip = f.Detalle; izq.Children.Add(f.Letra); }
        g.Children.Add(izq); FrameworkElement der;
        if (f.Llave != null) { f.Llave.Style = (Style)est["Interruptor"]; AutomationProperties.SetName(f.Llave, f.Titulo); der = f.Llave; } else { f.Accion.Style = (Style)est["Secundario"]; f.Accion.Margin = new Thickness(0, 0, -14, 0); AutomationProperties.SetName(f.Accion, f.Accion.Content + ": " + f.Titulo); der = f.Accion; }
        ((Control)der).TabIndex = i; der.VerticalAlignment = VerticalAlignment.Center; Grid.SetColumn(der, 1); g.Children.Add(der);
        lista.Children.Add(g); if (i < filas.Count - 1) lista.Children.Add(new Border { Height = 1, Background = B("Linea"), Margin = new Thickness(16, 0, 0, 0) });
      }
      return lista;
    }
    /// El porcentaje y una frase. Nada de MB: contarían dos veces, al descomprimir y al copiar.
    public void Avance(double p, string fase) {
      int n = (int)Math.Floor(p * 100 + 1e-6); Pct.Text = n.ToString(CultureInfo.InvariantCulture) + (T.En ? "%" : "\u00a0%"); Fase.Text = fase;
      if (n / 10 == anunciado) return; anunciado = n / 10; // al lector de pantalla, cada diez
      AutomationProperties.SetName(Fase, Pct.Text + ", " + fase); var peer = UIElementAutomationPeer.FromElement(Fase); if (peer != null) peer.RaiseAutomationEvent(AutomationEvents.LiveRegionChanged);
    }
  }
}
