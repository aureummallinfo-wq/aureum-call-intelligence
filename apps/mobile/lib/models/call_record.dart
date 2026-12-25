enum CallDirection { incoming, outgoing, missed, rejected }

enum RecordingState {
  available,
  processing,
  pendingUpload,
  reviewRequired,
  unsupported,
  failed,
  none,
}

enum SyncState { queued, sending, synced, retryScheduled, deadLetter }

class CallRecord {
  const CallRecord({
    required this.id,
    required this.customerName,
    required this.phoneNumber,
    required this.startedAt,
    required this.durationSeconds,
    required this.direction,
    required this.simLabel,
    required this.recordingState,
    required this.syncState,
    this.clientEventId,
    this.disposition,
    this.note,
  });

  final String id;
  final String? clientEventId;
  final String customerName;
  final String phoneNumber;
  final DateTime startedAt;
  final int durationSeconds;
  final CallDirection direction;
  final String simLabel;
  final RecordingState recordingState;
  final SyncState syncState;
  final String? disposition;
  final String? note;

  String get durationLabel {
    final minutes = durationSeconds ~/ 60;
    final seconds = durationSeconds % 60;
    return '$minutes:${seconds.toString().padLeft(2, '0')}';
  }

  factory CallRecord.fromMap(Map<Object?, Object?> map) {
    final type = (map['type'] as num?)?.toInt() ?? 2;
    final direction = switch (type) {
      1 => CallDirection.incoming,
      3 => CallDirection.missed,
      5 => CallDirection.rejected,
      _ => CallDirection.outgoing,
    };
    final number = map['number']?.toString() ?? 'Unknown';
    return CallRecord(
      id: map['id']?.toString() ?? '${map['date']}-$number',
      clientEventId: map['clientEventId']?.toString(),
      customerName: map['name']?.toString().trim().isNotEmpty == true
          ? map['name'].toString()
          : 'Unmatched contact',
      phoneNumber: number,
      startedAt: DateTime.fromMillisecondsSinceEpoch(
        (map['date'] as num?)?.toInt() ?? DateTime.now().millisecondsSinceEpoch,
      ),
      durationSeconds: (map['duration'] as num?)?.toInt() ?? 0,
      direction: direction,
      simLabel: map['sim']?.toString() ?? 'SIM unknown',
      recordingState: RecordingState.none,
      syncState: SyncState.queued,
    );
  }
}

List<CallRecord> demoCalls() => [
  CallRecord(
    id: 'CALL-000421',
    customerName: 'Muhammad Idrees',
    phoneNumber: '+92 300 555 0184',
    startedAt: DateTime.now().subtract(const Duration(minutes: 18)),
    durationSeconds: 272,
    direction: CallDirection.outgoing,
    simLabel: 'SIM 1 • Business',
    recordingState: RecordingState.available,
    syncState: SyncState.synced,
    disposition: 'Interested • Follow-up required',
  ),
  CallRecord(
    id: 'CALL-000420',
    customerName: 'Ayesha Khan',
    phoneNumber: '+92 321 555 0912',
    startedAt: DateTime.now().subtract(const Duration(hours: 1, minutes: 7)),
    durationSeconds: 183,
    direction: CallDirection.incoming,
    simLabel: 'SIM 1 • Business',
    recordingState: RecordingState.pendingUpload,
    syncState: SyncState.sending,
  ),
  CallRecord(
    id: 'CALL-000419',
    customerName: 'Unmatched contact',
    phoneNumber: '+92 333 555 7742',
    startedAt: DateTime.now().subtract(const Duration(hours: 2, minutes: 32)),
    durationSeconds: 0,
    direction: CallDirection.missed,
    simLabel: 'SIM 2',
    recordingState: RecordingState.none,
    syncState: SyncState.synced,
  ),
  CallRecord(
    id: 'CALL-000418',
    customerName: 'Usman Ali',
    phoneNumber: '+92 302 555 4106',
    startedAt: DateTime.now().subtract(const Duration(hours: 4, minutes: 5)),
    durationSeconds: 536,
    direction: CallDirection.outgoing,
    simLabel: 'SIM 1 • Business',
    recordingState: RecordingState.reviewRequired,
    syncState: SyncState.synced,
  ),
];
