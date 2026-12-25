import 'package:just_audio/just_audio.dart';
import 'package:material_ui/material_ui.dart';

import '../brand/brand_config.dart';
import '../data/api_client.dart';
import '../models/call_record.dart';
import 'shared.dart';

class CallDetailScreen extends StatefulWidget {
  const CallDetailScreen({required this.call, this.apiClient, super.key});
  final CallRecord call;
  final ApiClient? apiClient;

  @override
  State<CallDetailScreen> createState() => _CallDetailScreenState();
}

class _CallDetailScreenState extends State<CallDetailScreen> {
  bool playing = false;
  double progress = .0;
  Duration _totalDuration = Duration.zero;
  Duration _currentPosition = Duration.zero;
  String disposition = 'Select outcome';
  final note = TextEditingController();
  DateTime? followUpDate;
  bool saving = false;
  AudioPlayer? _player;
  bool _loadingRecording = false;
  String? _serverCallId;
  bool _recordingAvailable = false;

  static const _outcomes = <String, String>{
    'Interested': 'interested',
    'Not interested': 'not_interested',
    'Callback': 'callback',
    'No answer': 'no_answer',
    'Wrong number': 'wrong_number',
    'Do not call': 'do_not_call',
    'Sale closed': 'sale_closed',
    'Follow-up required': 'follow_up',
  };

  @override
  void initState() {
    super.initState();
    if (widget.apiClient != null && widget.call.clientEventId != null) _resolveCall();
  }

  Future<void> _resolveCall() async {
    try {
      final api = widget.apiClient!;
      final resolved = await api.resolveCall(widget.call.clientEventId!);
      final data = await api.getCallDetail(resolved['id'] as String);
      if (!mounted) return;
      setState(() {
        _serverCallId = data['id'] as String?;
        _recordingAvailable = data['recordingId'] is String;
      });
      if (_recordingAvailable && _serverCallId != null) await _initPlayer(data['recordingId'] as String);
    } catch (_) {
      // An unsynchronized call can be resolved again when saving.
    }
  }

  Future<void> _initPlayer(String recordingId) async {
    if (!mounted) return;
    setState(() => _loadingRecording = true);
    try {
      final api = widget.apiClient!;
      if (api.authStore.accessToken != null) {
        _player = AudioPlayer(useProxyForRequestHeaders: false);
        final duration = await _player!.setUrl(api.getRecordingStreamUrl(recordingId), headers: api.recordingHeaders);
        if (duration != null) _totalDuration = duration;

        _player!.positionStream.listen((pos) {
          if (mounted && _totalDuration.inMilliseconds > 0) {
            setState(() {
              _currentPosition = pos;
              progress = pos.inMilliseconds / _totalDuration.inMilliseconds;
            });
          }
        });

        _player!.playerStateStream.listen((state) {
          if (mounted) {
            setState(() => playing = state.playing);
            if (state.processingState == ProcessingState.completed) {
              _player!.seek(Duration.zero);
              _player!.pause();
            }
          }
        });
      }
    } catch (_) {
      await _player?.dispose();
      _player = null;
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Recording playback could not be loaded.')));
    }
    if (mounted) setState(() => _loadingRecording = false);
  }

  void _togglePlayback() {
    if (_player == null) return;
    if (playing) {
      _player!.pause();
    } else {
      _player!.play();
    }
  }

  void _seekTo(double value) {
    if (_player == null) return;
    final position = Duration(milliseconds: (_totalDuration.inMilliseconds * value).round());
    _player!.seek(position);
  }

  @override
  void dispose() {
    _player?.dispose();
    note.dispose();
    super.dispose();
  }

  Future<void> _pickFollowUp() async {
    final date = await showDatePicker(
      context: context,
      initialDate: DateTime.now().add(const Duration(days: 1)),
      firstDate: DateTime.now(),
      lastDate: DateTime.now().add(const Duration(days: 90)),
    );
    if (date != null && mounted) {
      final time = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 10, minute: 0));
      if (mounted) setState(() => followUpDate = time != null ? DateTime(date.year, date.month, date.day, time.hour, time.minute) : date);
    }
  }

  Future<void> _save() async {
    setState(() => saving = true);
    try {
      final api = widget.apiClient;
      final eventId = widget.call.clientEventId;
      if (api == null || eventId == null) throw StateError('Call is unavailable.');
      final id = _serverCallId ?? (await api.resolveCall(eventId))['id'] as String;
      await api.setDisposition(id, disposition: _outcomes[disposition]!,
        note: note.text.trim().isEmpty ? null : note.text.trim(),
        followUpAt: followUpDate?.toUtc().toIso8601String());
      if (mounted) {
        _serverCallId = id;
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Outcome saved.')));
      }
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not save. Check sync and connection, then retry.')));
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final call = widget.call;
    final rec = recordingAppearance(_recordingAvailable ? RecordingState.available : call.recordingState);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Call details'),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 110),
        children: [
          // ── Contact hero ──
          GlassCard(
            padding: const EdgeInsets.all(20),
            child: Column(children: [
              Container(
                width: 64, height: 64,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(20),
                  gradient: AureumBrand.primaryGradient,
                  boxShadow: [BoxShadow(color: AureumBrand.primaryBright.withValues(alpha: .3), blurRadius: 20)],
                ),
                child: Center(child: Text(
                  call.customerName == 'Unmatched contact' ? '?' : call.customerName[0].toUpperCase(),
                  style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900, color: Colors.white),
                )),
              ),
              const SizedBox(height: 14),
              Text(call.customerName, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
              const SizedBox(height: 4),
              Text(call.phoneNumber, style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 14)),
              const SizedBox(height: 14),
              Wrap(alignment: WrapAlignment.center, spacing: 7, runSpacing: 7, children: [
                StatusPill(label: call.direction.name, color: directionColor(call.direction), icon: directionIcon(call.direction)),
                StatusPill(label: call.simLabel, color: AureumBrand.info, icon: Icons.sim_card_outlined),
                StatusPill(
                  label: call.syncState == SyncState.synced ? 'Synced' : 'Pending',
                  color: call.syncState == SyncState.synced ? AureumBrand.success : AureumBrand.info,
                  icon: call.syncState == SyncState.synced ? Icons.cloud_done_outlined : Icons.sync_rounded,
                ),
              ]),
            ]),
          ),
          const SizedBox(height: 12),

          // ── Call facts ──
          GlassCard(
            padding: const EdgeInsets.all(16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('Call facts', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
              const SizedBox(height: 14),
              _Fact(label: 'Call ID', value: call.id),
              _Fact(label: 'Started', value: formatClock(call.startedAt)),
              _Fact(label: 'Duration', value: call.durationLabel),
              _Fact(label: 'Device contact', value: call.customerName),
            ]),
          ),
          const SizedBox(height: 12),

          // ── Recording ──
          GlassCard(
            padding: const EdgeInsets.all(16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                const Expanded(child: Text('Secure recording', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800))),
                StatusPill(label: rec.label, color: rec.color, icon: rec.icon),
              ]),
              const SizedBox(height: 14),
              if (_recordingAvailable) ...[
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(14),
                    color: AureumBrand.surfaceRaised,
                    border: Border.all(color: AureumBrand.border.withValues(alpha: .3)),
                  ),
                  child: Row(children: [
                    GestureDetector(
                      onTap: _loadingRecording || _player == null ? null : _togglePlayback,
                      child: Container(
                        width: 40, height: 40,
                        decoration: const BoxDecoration(shape: BoxShape.circle, gradient: AureumBrand.primaryGradient),
                        child: _loadingRecording
                            ? const Center(child: SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)))
                            : Icon(playing ? Icons.pause_rounded : Icons.play_arrow_rounded, color: Colors.white, size: 20),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      SliderTheme(
                          data: const SliderThemeData(
                          trackHeight: 3,
                            thumbShape: RoundSliderThumbShape(enabledThumbRadius: 6),
                            overlayShape: RoundSliderOverlayShape(overlayRadius: 14),
                          activeTrackColor: AureumBrand.primaryBright,
                          inactiveTrackColor: AureumBrand.border,
                          thumbColor: AureumBrand.primaryBright,
                        ),
                          child: Slider(value: progress.clamp(0.0, 1.0), onChanged: _loadingRecording || _player == null ? null : _seekTo),
                      ),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 12),
                        child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                          Text(_formatDuration(_currentPosition), style: const TextStyle(color: AureumBrand.textMuted, fontSize: 11)),
                          Text(_totalDuration.inSeconds > 0 ? _formatDuration(_totalDuration) : call.durationLabel, style: const TextStyle(color: AureumBrand.textMuted, fontSize: 11)),
                        ]),
                      ),
                    ])),
                  ]),
                ),
                const SizedBox(height: 8),
                const Text('Playback access is temporary and audited.', style: TextStyle(color: AureumBrand.textMuted, fontSize: 12)),
              ] else
                Text(
                  call.recordingState == RecordingState.reviewRequired
                      ? 'This audio requires supervisor review before association.'
                      : 'No playable recording is available.',
                  style: const TextStyle(color: AureumBrand.textSecondary, height: 1.4),
                ),
            ]),
          ),
          const SizedBox(height: 12),

          // ── After-call outcome ──
          GlassCard(
            padding: const EdgeInsets.all(16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('After-call outcome', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
              const SizedBox(height: 14),
              DropdownButtonFormField<String>(
                initialValue: disposition,
                decoration: const InputDecoration(labelText: 'Disposition'),
                items: const [
                  'Select outcome', 'Interested', 'Not interested', 'Callback',
                  'No answer', 'Wrong number', 'Do not call', 'Sale closed', 'Follow-up required',
                ].map((v) => DropdownMenuItem(value: v, child: Text(v))).toList(),
                onChanged: (v) => setState(() => disposition = v ?? disposition),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: note,
                maxLength: 1000,
                minLines: 3,
                maxLines: 5,
                decoration: const InputDecoration(
                  labelText: 'Call note',
                  alignLabelWithHint: true,
                  hintText: 'Customer requirements and next action',
                ),
              ),
              const SizedBox(height: 12),
              Row(children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _pickFollowUp,
                    icon: const Icon(Icons.event_outlined, size: 18),
                    label: Text(followUpDate != null
                        ? '${followUpDate!.day}/${followUpDate!.month} at ${followUpDate!.hour}:${followUpDate!.minute.toString().padLeft(2, '0')}'
                        : 'Schedule follow-up'),
                  ),
                ),
                if (followUpDate != null) ...[
                  const SizedBox(width: 8),
                  IconButton(onPressed: () => setState(() => followUpDate = null), icon: const Icon(Icons.clear_rounded, size: 18), tooltip: 'Clear'),
                ],
              ]),
            ]),
          ),
        ],
      ),
      bottomSheet: SafeArea(
        top: false,
        child: Container(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
          decoration: BoxDecoration(
            color: AureumBrand.surface,
            border: Border(top: BorderSide(color: AureumBrand.border.withValues(alpha: .4))),
          ),
          child: FilledButton(
            onPressed: disposition == 'Select outcome' || saving ? null : _save,
            child: saving
                ? const SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                : const Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    Icon(Icons.save_rounded, size: 18),
                    SizedBox(width: 8),
                    Text('Save outcome'),
                  ]),
          ),
        ),
      ),
    );
  }

  String _formatDuration(Duration d) {
    final m = d.inMinutes;
    final s = d.inSeconds % 60;
    return '$m:${s.toString().padLeft(2, '0')}';
  }
}

class _Fact extends StatelessWidget {
  const _Fact({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Row(children: [
      Expanded(child: Text(label, style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 13))),
      Flexible(child: Text(value, textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13))),
    ]),
  );
}
