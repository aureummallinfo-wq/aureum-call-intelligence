import 'package:aureum_call_intelligence/models/call_record.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('CallRecord.fromMap', () {
    test('maps an Android incoming call without inventing CRM data', () {
      final record = CallRecord.fromMap({
        'id': '42',
        'clientEventId': 'f3a5a60c-8a78-42a9-a49c-b14555df39f8',
        'name': '',
        'number': '+92 300 1234567',
        'date': 1732968000000,
        'duration': 65,
        'type': 1,
        'sim': 'SIM 1',
      });

      expect(record.id, '42');
      expect(record.clientEventId, 'f3a5a60c-8a78-42a9-a49c-b14555df39f8');
      expect(record.customerName, 'Unmatched contact');
      expect(record.direction, CallDirection.incoming);
      expect(record.durationLabel, '1:05');
      expect(record.recordingState, RecordingState.none);
      expect(record.syncState, SyncState.queued);
    });

    test('maps Android missed and rejected call types', () {
      expect(CallRecord.fromMap({'type': 3}).direction, CallDirection.missed);
      expect(CallRecord.fromMap({'type': 5}).direction, CallDirection.rejected);
    });
  });
}
