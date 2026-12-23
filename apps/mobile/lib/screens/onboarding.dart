import 'package:material_ui/material_ui.dart';

import '../brand/brand_config.dart';
import '../platform/native_bridge.dart';
import 'shared.dart';

// ── Premium login screen ──

class LoginScreen extends StatefulWidget {
  const LoginScreen({required this.onSignedIn, this.onSignUp, this.loading = false, this.errorMessage, super.key});
  final Future<bool> Function(String email, String password) onSignedIn;
  final VoidCallback? onSignUp;
  final bool loading;
  final String? errorMessage;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> with SingleTickerProviderStateMixin {
  final email = TextEditingController();
  final password = TextEditingController();
  final formKey = GlobalKey<FormState>();
  bool obscure = true;
  late final AnimationController _fadeCtrl;
  late final Animation<double> _fadeIn;

  @override
  void initState() {
    super.initState();
    _fadeCtrl = AnimationController(vsync: this, duration: const Duration(milliseconds: 800));
    _fadeIn = CurvedAnimation(parent: _fadeCtrl, curve: Curves.easeOutCubic);
    _fadeCtrl.forward();
  }

  @override
  void dispose() {
    email.dispose();
    password.dispose();
    _fadeCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(gradient: AureumBrand.heroGradient),
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(28),
              child: FadeTransition(
                opacity: _fadeIn,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 420),
                  child: Form(
                    key: formKey,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      const Align(child: AureumMark(size: 80)),
                      const SizedBox(height: 28),
                      const Text(
                        'Aureum Call\nIntelligence',
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 34, height: 1.05, fontWeight: FontWeight.w900, letterSpacing: -1),
                      ),
                      const SizedBox(height: 10),
                      ShaderMask(
                        shaderCallback: (bounds) => AureumBrand.goldGradient.createShader(bounds),
                        child: const Text(
                          'Enterprise call tracking for teams',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w600, letterSpacing: .2),
                        ),
                      ),
                      if (widget.errorMessage != null) ...[
                        const SizedBox(height: 20),
                        Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: AureumBrand.dangerSoft,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: AureumBrand.danger.withValues(alpha: .25)),
                          ),
                          child: Row(children: [
                            const Icon(Icons.error_outline_rounded, color: AureumBrand.danger, size: 20),
                            const SizedBox(width: 10),
                            Expanded(child: Text(widget.errorMessage!, style: const TextStyle(color: AureumBrand.danger, fontSize: 13))),
                          ]),
                        ),
                      ],
                      const SizedBox(height: 36),
                      GlassCard(
                        padding: const EdgeInsets.all(20),
                        borderRadius: 20,
                        child: Column(children: [
                          TextFormField(
                            controller: email,
                            keyboardType: TextInputType.emailAddress,
                            autofillHints: const [AutofillHints.email],
                            decoration: const InputDecoration(labelText: 'Work email', prefixIcon: Icon(Icons.alternate_email_rounded, size: 20)),
                            validator: (v) => v != null && v.contains('@') ? null : 'Enter your work email',
                          ),
                          const SizedBox(height: 14),
                          TextFormField(
                            controller: password,
                            obscureText: obscure,
                            autofillHints: const [AutofillHints.password],
                            decoration: InputDecoration(
                              labelText: 'Password',
                              prefixIcon: const Icon(Icons.lock_outline_rounded, size: 20),
                              suffixIcon: IconButton(
                                tooltip: obscure ? 'Show' : 'Hide',
                                onPressed: () => setState(() => obscure = !obscure),
                                icon: Icon(obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined, size: 20),
                              ),
                            ),
                            validator: (v) => v == null || v.length < 4 ? 'Enter your password' : null,
                          ),
                          const SizedBox(height: 20),
                          FilledButton(
                            onPressed: widget.loading ? null : () {
                              if (formKey.currentState!.validate()) {
                                widget.onSignedIn(email.text.trim(), password.text);
                              }
                            },
                            child: widget.loading
                                ? const SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                                : const Wrap(alignment: WrapAlignment.center, crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
                                    Text('Sign in securely', textAlign: TextAlign.center),
                                    Icon(Icons.arrow_forward_rounded, size: 18),
                                  ]),
                          ),
                        ]),
                      ),
                      const SizedBox(height: 28),
                      Center(
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(99),
                            color: AureumBrand.surfaceRaised.withValues(alpha: .5),
                            border: Border.all(color: AureumBrand.border.withValues(alpha: .3)),
                          ),
                          child: const Wrap(alignment: WrapAlignment.center, crossAxisAlignment: WrapCrossAlignment.center, spacing: 6, children: [
                            Icon(Icons.shield_outlined, size: 14, color: AureumBrand.gold),
                            Text('End-to-end encrypted', textAlign: TextAlign.center, style: TextStyle(color: AureumBrand.textMuted, fontSize: 11, fontWeight: FontWeight.w600)),
                          ]),
                        ),
                      ),
                      if (widget.onSignUp != null) ...[
                        const SizedBox(height: 20),
                        Wrap(alignment: WrapAlignment.center, crossAxisAlignment: WrapCrossAlignment.center, spacing: 4, runSpacing: 4, children: [
                          const Text("Don't have an account?", textAlign: TextAlign.center, style: TextStyle(color: AureumBrand.textMuted, fontSize: 13)),
                          GestureDetector(
                            onTap: widget.onSignUp,
                            child: const Text('Create one', style: TextStyle(color: AureumBrand.gold, fontSize: 13, fontWeight: FontWeight.w700)),
                          ),
                        ]),
                      ],
                    ]),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ── Signup screen ──

class SignupScreen extends StatefulWidget {
  const SignupScreen({required this.onSignUp, required this.onBack, this.loading = false, this.errorMessage, super.key});
  final Future<bool> Function(String email, String password, String displayName, String companyName, String slug) onSignUp;
  final VoidCallback onBack;
  final bool loading;
  final String? errorMessage;

  @override
  State<SignupScreen> createState() => _SignupScreenState();
}

class _SignupScreenState extends State<SignupScreen> with SingleTickerProviderStateMixin {
  final email = TextEditingController();
  final password = TextEditingController();
  final displayName = TextEditingController();
  final companyName = TextEditingController();
  final formKey = GlobalKey<FormState>();
  bool obscure = true;
  late final AnimationController _fadeCtrl;
  late final Animation<double> _fadeIn;

  @override
  void initState() {
    super.initState();
    _fadeCtrl = AnimationController(vsync: this, duration: const Duration(milliseconds: 800));
    _fadeIn = CurvedAnimation(parent: _fadeCtrl, curve: Curves.easeOutCubic);
    _fadeCtrl.forward();
  }

  @override
  void dispose() {
    email.dispose();
    password.dispose();
    displayName.dispose();
    companyName.dispose();
    _fadeCtrl.dispose();
    super.dispose();
  }

  String _slugify(String name) => name.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]+'), '-').replaceAll(RegExp(r'^-|-$'), '');

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(gradient: AureumBrand.heroGradient),
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(28),
              child: FadeTransition(
                opacity: _fadeIn,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 420),
                  child: Form(
                    key: formKey,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      const Align(child: AureumMark(size: 60)),
                      const SizedBox(height: 20),
                      const Text('Create your workspace', textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 26, fontWeight: FontWeight.w900, letterSpacing: -.4)),
                      const SizedBox(height: 6),
                      const Text('Start tracking calls in minutes', textAlign: TextAlign.center,
                        style: TextStyle(color: AureumBrand.textMuted, fontSize: 14)),
                      if (widget.errorMessage != null) ...[
                        const SizedBox(height: 16),
                        Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: AureumBrand.dangerSoft,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: AureumBrand.danger.withValues(alpha: .25)),
                          ),
                          child: Text(widget.errorMessage!, style: const TextStyle(color: AureumBrand.danger, fontSize: 13)),
                        ),
                      ],
                      const SizedBox(height: 28),
                      GlassCard(
                        padding: const EdgeInsets.all(20),
                        borderRadius: 20,
                        child: Column(children: [
                          TextFormField(
                            controller: displayName,
                            textCapitalization: TextCapitalization.words,
                            decoration: const InputDecoration(labelText: 'Your name', prefixIcon: Icon(Icons.person_outline_rounded, size: 20)),
                            validator: (v) => v == null || v.trim().isEmpty ? 'Enter your name' : null,
                          ),
                          const SizedBox(height: 12),
                          TextFormField(
                            controller: companyName,
                            textCapitalization: TextCapitalization.words,
                            decoration: const InputDecoration(labelText: 'Company name', prefixIcon: Icon(Icons.business_rounded, size: 20)),
                            validator: (v) => v == null || v.trim().isEmpty ? 'Enter company name' : null,
                          ),
                          const SizedBox(height: 12),
                          TextFormField(
                            controller: email,
                            keyboardType: TextInputType.emailAddress,
                            autofillHints: const [AutofillHints.email],
                            decoration: const InputDecoration(labelText: 'Work email', prefixIcon: Icon(Icons.alternate_email_rounded, size: 20)),
                            validator: (v) => v != null && v.contains('@') ? null : 'Enter a valid email',
                          ),
                          const SizedBox(height: 12),
                          TextFormField(
                            controller: password,
                            obscureText: obscure,
                            decoration: InputDecoration(
                              labelText: 'Password (min 8 chars)',
                              prefixIcon: const Icon(Icons.lock_outline_rounded, size: 20),
                              suffixIcon: IconButton(
                                onPressed: () => setState(() => obscure = !obscure),
                                icon: Icon(obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined, size: 20),
                              ),
                            ),
                            validator: (v) => v == null || v.length < 8 ? 'Min 8 characters' : null,
                          ),
                          const SizedBox(height: 20),
                          FilledButton(
                            onPressed: widget.loading ? null : () {
                              if (formKey.currentState!.validate()) {
                                widget.onSignUp(
                                  email.text.trim(),
                                  password.text,
                                  displayName.text.trim(),
                                  companyName.text.trim(),
                                  _slugify(companyName.text.trim()),
                                );
                              }
                            },
                            child: widget.loading
                                ? const SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                                : const Wrap(alignment: WrapAlignment.center, crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
                                    Text('Create workspace', textAlign: TextAlign.center),
                                    Icon(Icons.rocket_launch_rounded, size: 18),
                                  ]),
                          ),
                        ]),
                      ),
                      const SizedBox(height: 20),
                      Wrap(alignment: WrapAlignment.center, crossAxisAlignment: WrapCrossAlignment.center, spacing: 4, runSpacing: 4, children: [
                        const Text('Already have an account?', textAlign: TextAlign.center, style: TextStyle(color: AureumBrand.textMuted, fontSize: 13)),
                        GestureDetector(
                          onTap: widget.onBack,
                          child: const Text('Sign in', style: TextStyle(color: AureumBrand.gold, fontSize: 13, fontWeight: FontWeight.w700)),
                        ),
                      ]),
                    ]),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ── Disclosure screen ──

class DisclosureScreen extends StatefulWidget {
  const DisclosureScreen({required this.onAccepted, required this.onBack, super.key});
  final VoidCallback onAccepted;
  final VoidCallback onBack;

  @override
  State<DisclosureScreen> createState() => _DisclosureScreenState();
}

class _ConsentWording {
  const _ConsentWording({
    required this.code,
    required this.region,
    required this.recordingRule,
    required this.consentNote,
    required this.law,
  });
  final String code;
  final String region;
  final String recordingRule;
  final String consentNote;
  final String law;
}

const _consentByJurisdiction = <_ConsentWording>[
  _ConsentWording(
    code: 'PK', region: 'Pakistan',
    recordingRule: 'One-party consent: recording your own business calls is lawful.',
    consentNote: 'Inform the other party before recording where company policy requires it.',
    law: 'PECA 2016 and PTA call-recording guidance.',
  ),
  _ConsentWording(
    code: 'IN', region: 'India',
    recordingRule: 'One-party consent at federal level; some states require two-party consent.',
    consentNote: 'Confirm with your employer which states require you to inform the other party.',
    law: 'Indian Telegraph Act and IT Act, 2000.',
  ),
  _ConsentWording(
    code: 'UK', region: 'United Kingdom',
    recordingRule: 'Recording business calls needs a lawful basis and notice.',
    consentNote: 'Your employer must inform both parties; a short recorded notice at call start is standard.',
    law: 'UK GDPR and Telecommunications (Lawful Business Practice) Regulations 2000.',
  ),
  _ConsentWording(
    code: 'EU', region: 'European Union',
    recordingRule: 'Two-party consent generally required under GDPR.',
    consentNote: 'The other party must be clearly informed and may object; recording stops if they refuse.',
    law: 'GDPR Art. 6 and ePrivacy Directive.',
  ),
  _ConsentWording(
    code: 'US', region: 'United States',
    recordingRule: 'Varies by state: 38 one-party and 12 two-party (incl. CA, FL, IL, PA).',
    consentNote: 'Set your jurisdiction to match the state where you are calling from.',
    law: 'Federal Wiretap Act plus state laws.',
  ),
  _ConsentWording(
    code: 'OTHER', region: 'Other jurisdiction',
    recordingRule: 'Consult your employer or local counsel before enabling recording.',
    consentNote: 'When in doubt, inform the other party at the start of the call.',
    law: 'Jurisdiction-specific — rules vary widely.',
  ),
];

class _DisclosureScreenState extends State<DisclosureScreen> {
  bool understood = false;
  bool businessOnly = false;
  bool willInform = false;
  _ConsentWording selected = _consentByJurisdiction[0];

  bool get _canContinue => understood && businessOnly && willInform;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(leading: IconButton(onPressed: widget.onBack, icon: const Icon(Icons.arrow_back_rounded)), title: const Text('Call recording consent')),
    body: SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const AureumMark(),
          const SizedBox(height: 22),
          const Text('Call recording consent', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w900, letterSpacing: -.4)),
          const SizedBox(height: 8),
          const Text(
            'Select your jurisdiction. Recording rules differ by country and state.',
            style: TextStyle(color: AureumBrand.textSecondary, height: 1.5),
          ),
          const SizedBox(height: 16),
          GlassCard(
            padding: const EdgeInsets.all(14),
            child: DropdownButtonFormField<String>(
              initialValue: selected.code,
              decoration: const InputDecoration(
                labelText: 'Jurisdiction',
                border: OutlineInputBorder(),
                isDense: true,
              ),
              items: _consentByJurisdiction.map((j) => DropdownMenuItem(
                value: j.code,
                child: Text(j.region),
              )).toList(),
              onChanged: (code) => setState(() {
                selected = _consentByJurisdiction.firstWhere((j) => j.code == code);
              }),
            ),
          ),
          const SizedBox(height: 16),
          _DisclosureItem(icon: Icons.gavel_rounded, title: 'Legal rule', text: selected.recordingRule),
          _DisclosureItem(icon: Icons.record_voice_over_rounded, title: 'Your obligation', text: selected.consentNote),
          _DisclosureItem(icon: Icons.menu_book_rounded, title: 'Applicable law', text: selected.law),
          const _DisclosureItem(icon: Icons.phone_in_talk_outlined, title: 'What we collect', text: 'Number, direction, time, duration, selected SIM and CRM outcome.'),
          if (AureumBrand.enterpriseRecorderEnabled)
            const _DisclosureItem(icon: Icons.graphic_eq_rounded, title: 'Audio recording', text: 'Audio captured on certified company devices under company policy.'),
          const _DisclosureItem(icon: Icons.admin_panel_settings_outlined, title: 'Access control', text: 'Playback, export, and deletion are permissioned and audited.'),
          const SizedBox(height: 12),
          CheckboxListTile(value: understood, onChanged: (v) => setState(() => understood = v ?? false), contentPadding: EdgeInsets.zero, controlAffinity: ListTileControlAffinity.leading, title: const Text('I understand the rules for my jurisdiction.')),
          CheckboxListTile(value: businessOnly, onChanged: (v) => setState(() => businessOnly = v ?? false), contentPadding: EdgeInsets.zero, controlAffinity: ListTileControlAffinity.leading, title: const Text('I will use the selected SIM only for approved business calls.')),
          CheckboxListTile(value: willInform, onChanged: (v) => setState(() => willInform = v ?? false), contentPadding: EdgeInsets.zero, controlAffinity: ListTileControlAffinity.leading, title: const Text('I will inform the other party where my jurisdiction requires it.')),
          const SizedBox(height: 12),
          FilledButton(onPressed: _canContinue ? widget.onAccepted : null, child: const Text('Accept and continue')),
        ]),
      ),
    ),
  );
}

class _DisclosureItem extends StatelessWidget {
  const _DisclosureItem({required this.icon, required this.title, required this.text});
  final IconData icon;
  final String title;
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: GlassCard(
      padding: const EdgeInsets.all(16),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
          width: 36, height: 36,
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), color: AureumBrand.primarySoft),
          child: Icon(icon, color: AureumBrand.primaryBright, size: 18),
        ),
        const SizedBox(width: 13),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
          const SizedBox(height: 4),
          Text(text, style: const TextStyle(color: AureumBrand.textSecondary, height: 1.4, fontSize: 13)),
        ])),
      ]),
    ),
  );
}

// ── Enrollment screen ──

class EnrollmentScreen extends StatefulWidget {
  const EnrollmentScreen({required this.bridge, required this.onFinished, super.key});
  final NativeBridge bridge;
  final VoidCallback onFinished;

  @override
  State<EnrollmentScreen> createState() => _EnrollmentScreenState();
}

class _EnrollmentScreenState extends State<EnrollmentScreen> {
  int step = 0;
  bool busy = false;

  Future<void> next() async {
    if (step == 1) {
      setState(() => busy = true);
      final granted = await widget.bridge.requestCallPermissions();
      if (!mounted) return;
      setState(() => busy = false);
      if (!granted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Call-log permission is required.')));
        return;
      }
    }
    if (step < _steps.length - 1) {
      setState(() => step++);
    } else {
      widget.onFinished();
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = _steps[step];
    return Scaffold(
      appBar: AppBar(title: const Text('Secure device enrolment')),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            // Progress bar
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(
                value: (step + 1) / _steps.length,
                minHeight: 4,
                backgroundColor: AureumBrand.surfaceRaised,
                valueColor: const AlwaysStoppedAnimation(AureumBrand.primaryBright),
              ),
            ),
            const SizedBox(height: 36),
            Container(
              width: 76, height: 76, alignment: Alignment.center,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(22),
                gradient: AureumBrand.primaryGradient,
                boxShadow: [BoxShadow(color: AureumBrand.primaryBright.withValues(alpha: .3), blurRadius: 24)],
              ),
              child: Icon(data.icon, color: Colors.white, size: 36),
            ),
            const SizedBox(height: 28),
            Text(data.title, style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w900, letterSpacing: -.5)),
            const SizedBox(height: 10),
            Text(data.body, style: const TextStyle(color: AureumBrand.textSecondary, height: 1.5)),
            const SizedBox(height: 24),
            ...data.checks.map((check) => Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Row(children: [
                Container(
                  width: 24, height: 24,
                  decoration: const BoxDecoration(shape: BoxShape.circle, color: AureumBrand.successSoft),
                  child: const Icon(Icons.check_rounded, color: AureumBrand.success, size: 14),
                ),
                const SizedBox(width: 10),
                Expanded(child: Text(check, style: const TextStyle(fontSize: 13))),
              ]),
            )),
            const Spacer(),
            FilledButton(
              onPressed: busy ? null : next,
              child: busy
                  ? const SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                  : Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Text(step == _steps.length - 1 ? 'Finish enrolment' : data.action),
                      const SizedBox(width: 8),
                      Icon(step == _steps.length - 1 ? Icons.verified_rounded : Icons.arrow_forward_rounded, size: 18),
                    ]),
            ),
            if (data.title == 'Connect the enterprise recorder') ...[
              const SizedBox(height: 8),
              TextButton(onPressed: next, child: const Text('Continue with metadata only')),
            ],
          ]),
        ),
      ),
    );
  }
}

typedef _Step = ({IconData icon, String title, String body, String action, List<String> checks});

const List<_Step> _steps = [
  (
    icon: Icons.badge_outlined,
    title: 'Register this device',
    body: 'This phone will be linked to your employee account. A hardware-backed credential protects every upload.',
    action: 'Register device',
    checks: ['Company workspace identified', 'Hardware-backed credential requested'],
  ),
  (
    icon: Icons.phone_callback_outlined,
    title: 'Allow call tracking',
    body: 'Call-log access lets the app read completed business calls. Phone-state signals only trigger a reconciliation.',
    action: 'Allow permissions',
    checks: ['Completed calls only', 'Encrypted offline queue', 'No Accessibility permission'],
  ),
  if (AureumBrand.enterpriseRecorderEnabled)
    (
      icon: Icons.graphic_eq_rounded,
      title: 'Connect the enterprise recorder',
      body: 'Recording is optional. Install the companion and complete its Wireless Debugging test on a certified phone.',
      action: 'Check companion',
      checks: ['Android 12 or newer', 'Private distribution', 'Metadata continues if recording fails'],
    ),
  (
    icon: Icons.sim_card_outlined,
    title: 'Confirm business SIM',
    body: 'The system preserves phone-account evidence and marks uncertain SIM info as unknown instead of guessing.',
    action: 'Complete setup',
    checks: ['SIM 1 • Business selected', 'Device health checks enabled'],
  ),
];
