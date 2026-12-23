import 'package:material_ui/material_ui.dart';

abstract final class AureumBrand {
  static const appName = 'Aureum Call Intelligence';
  static const shortName = 'Aureum Calls';
  static const supportUrl = 'https://crm.aureummall.info/';
  static const enterpriseRecorderEnabled = bool.fromEnvironment(
    'ENTERPRISE_RECORDER',
    defaultValue: false,
  );

  // ── Core palette ──
  static const background = Color(0xFF050E1A);
  static const surface = Color(0xFF0C1929);
  static const surfaceRaised = Color(0xFF132237);
  static const surfaceGlass = Color(0x180D1B2E);
  static const primary = Color(0xFF155EEF);
  static const primaryBright = Color(0xFF2F74FF);
  static const primarySoft = Color(0xFF152D57);
  static const gold = Color(0xFFD4AF5A);
  static const goldLight = Color(0xFFE8D19A);

  // ── Text ──
  static const textPrimary = Color(0xFFF7FAFF);
  static const textSecondary = Color(0xFFA3B3C9);
  static const textMuted = Color(0xFF607590);

  // ── Chrome ──
  static const border = Color(0xFF1E3250);
  static const borderLight = Color(0xFF2A4060);
  static const shimmerBase = Color(0xFF132237);
  static const shimmerHighlight = Color(0xFF1E3250);

  // ── Semantic ──
  static const success = Color(0xFF34D399);
  static const successSoft = Color(0xFF0D3328);
  static const warning = Color(0xFFFBBF24);
  static const warningSoft = Color(0xFF332B0D);
  static const danger = Color(0xFFF87171);
  static const dangerSoft = Color(0xFF331515);
  static const info = Color(0xFF38BDF8);
  static const infoSoft = Color(0xFF0D2533);

  // ── Gradients ──
  static const heroGradient = LinearGradient(
    colors: [Color(0xFF0A1628), Color(0xFF0F2040), Color(0xFF0A1628)],
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
  );
  static const goldGradient = LinearGradient(
    colors: [Color(0xFFD4AF5A), Color(0xFFE8D19A), Color(0xFFD4AF5A)],
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
  );
  static const primaryGradient = LinearGradient(
    colors: [Color(0xFF155EEF), Color(0xFF2F74FF), Color(0xFF5B9AFF)],
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
  );
  static const cardGradient = LinearGradient(
    colors: [Color(0xFF0E1D33), Color(0xFF0A1628)],
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
  );

  static ThemeData theme() {
    final scheme = ColorScheme.fromSeed(
      seedColor: primary,
      brightness: Brightness.dark,
      primary: primaryBright,
      secondary: gold,
      surface: surface,
      error: danger,
    );
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      colorScheme: scheme,
      scaffoldBackgroundColor: background,
      dividerColor: border,
      fontFamily: 'Inter',
      textTheme: const TextTheme(
        displayLarge: TextStyle(fontSize: 34, fontWeight: FontWeight.w900, letterSpacing: -.8, height: 1.1),
        headlineMedium: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, letterSpacing: -.5),
        titleLarge: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, letterSpacing: -.2),
        titleMedium: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
        bodyLarge: TextStyle(fontSize: 15, height: 1.5),
        bodyMedium: TextStyle(fontSize: 13, height: 1.45, color: textSecondary),
        labelSmall: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, letterSpacing: .3),
      ),
      appBarTheme: const AppBarTheme(
        backgroundColor: Colors.transparent,
        foregroundColor: textPrimary,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        titleTextStyle: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, letterSpacing: -.2, color: textPrimary),
      ),
      cardTheme: CardThemeData(
        color: surface,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: const BorderRadius.all(Radius.circular(18)),
          side: BorderSide(color: border.withValues(alpha: .6)),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: surfaceRaised,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
        border: OutlineInputBorder(
          borderRadius: const BorderRadius.all(Radius.circular(14)),
          borderSide: BorderSide(color: border.withValues(alpha: .5)),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: const BorderRadius.all(Radius.circular(14)),
          borderSide: BorderSide(color: border.withValues(alpha: .5)),
        ),
        focusedBorder: const OutlineInputBorder(
          borderRadius: BorderRadius.all(Radius.circular(14)),
          borderSide: BorderSide(color: primaryBright, width: 1.5),
        ),
        labelStyle: const TextStyle(color: textSecondary, fontSize: 14),
        hintStyle: const TextStyle(color: textMuted, fontSize: 14),
      ),
      navigationBarTheme: const NavigationBarThemeData(
        backgroundColor: surface,
        surfaceTintColor: Colors.transparent,
        indicatorColor: primarySoft,
        elevation: 0,
        height: 68,
        labelTextStyle: WidgetStatePropertyAll(
          TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: textSecondary),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size.fromHeight(54),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700, letterSpacing: .2),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size.fromHeight(54),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          side: const BorderSide(color: border),
          textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: surfaceRaised,
        side: BorderSide(color: border.withValues(alpha: .4)),
        shape: const StadiumBorder(),
        labelStyle: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
      ),
      dividerTheme: DividerThemeData(color: border.withValues(alpha: .4)),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: surfaceRaised,
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        contentTextStyle: const TextStyle(color: textPrimary, fontSize: 13),
      ),
    );
  }
}
