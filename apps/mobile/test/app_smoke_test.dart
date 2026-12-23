import 'package:aureum_call_intelligence/app.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('shows the white-labelled employee login', (tester) async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    await tester.pumpWidget(const AureumCallApp());
    await tester.pumpAndSettle();

    expect(find.text('Aureum Call\nIntelligence'), findsOneWidget);
    expect(find.text('Sign in securely'), findsOneWidget);
    expect(find.byIcon(Icons.shield_outlined), findsOneWidget);
    expect(find.text('Enterprise call tracking for teams'), findsOneWidget);
  });
}
