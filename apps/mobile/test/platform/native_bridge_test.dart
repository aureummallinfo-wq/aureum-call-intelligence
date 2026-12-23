import 'package:aureum_call_intelligence/platform/native_bridge.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('release-safe unavailable snapshot fails closed', () {
    final snapshot = DeviceSnapshot.unavailable();

    expect(snapshot.callLogPermission, isFalse);
    expect(snapshot.recorderInstalled, isFalse);
    expect(snapshot.recorderHealthy, isFalse);
    expect(snapshot.pendingEvents, 0);
  });
}
