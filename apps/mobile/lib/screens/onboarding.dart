import 'package:material_ui/material_ui.dart';

import '../brand/brand_config.dart';
import 'shared.dart';

// ── Premium login screen ──

class LoginScreen extends StatefulWidget {
  const LoginScreen({
    required this.onSignedIn,
    this.onSignUp,
    this.loading = false,
    this.errorMessage,
    super.key,
  });
  final Future<bool> Function(String email, String password) onSignedIn;
  final VoidCallback? onSignUp;
  final bool loading;
  final String? errorMessage;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen>
    with SingleTickerProviderStateMixin {
  final email = TextEditingController();
  final password = TextEditingController();
  final formKey = GlobalKey<FormState>();
  bool obscure = true;
  late final AnimationController _fadeCtrl;
  late final Animation<double> _fadeIn;

  @override
  void initState() {
    super.initState();
    _fadeCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 800),
    );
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
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const Align(child: AureumMark(size: 80)),
                        const SizedBox(height: 28),
                        const Text(
                          'Aureum Call\nIntelligence',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 34,
                            height: 1.05,
                            fontWeight: FontWeight.w900,
                            letterSpacing: -1,
                          ),
                        ),
                        const SizedBox(height: 10),
                        ShaderMask(
                          shaderCallback: (bounds) =>
                              AureumBrand.goldGradient.createShader(bounds),
                          child: const Text(
                            'Enterprise call tracking for teams',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                              letterSpacing: .2,
                            ),
                          ),
                        ),
                        if (widget.errorMessage != null) ...[
                          const SizedBox(height: 20),
                          Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: AureumBrand.dangerSoft,
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(
                                color: AureumBrand.danger.withValues(
                                  alpha: .25,
                                ),
                              ),
                            ),
                            child: Row(
                              children: [
                                const Icon(
                                  Icons.error_outline_rounded,
                                  color: AureumBrand.danger,
                                  size: 20,
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    widget.errorMessage!,
                                    style: const TextStyle(
                                      color: AureumBrand.danger,
                                      fontSize: 13,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                        const SizedBox(height: 36),
                        GlassCard(
                          padding: const EdgeInsets.all(20),
                          borderRadius: 20,
                          child: Column(
                            children: [
                              TextFormField(
                                controller: email,
                                keyboardType: TextInputType.emailAddress,
                                autofillHints: const [AutofillHints.email],
                                decoration: const InputDecoration(
                                  labelText: 'Work email',
                                  prefixIcon: Icon(
                                    Icons.alternate_email_rounded,
                                    size: 20,
                                  ),
                                ),
                                validator: (v) => v != null && v.contains('@')
                                    ? null
                                    : 'Enter your work email',
                              ),
                              const SizedBox(height: 14),
                              TextFormField(
                                controller: password,
                                obscureText: obscure,
                                autofillHints: const [AutofillHints.password],
                                decoration: InputDecoration(
                                  labelText: 'Password',
                                  prefixIcon: const Icon(
                                    Icons.lock_outline_rounded,
                                    size: 20,
                                  ),
                                  suffixIcon: IconButton(
                                    tooltip: obscure ? 'Show' : 'Hide',
                                    onPressed: () =>
                                        setState(() => obscure = !obscure),
                                    icon: Icon(
                                      obscure
                                          ? Icons.visibility_outlined
                                          : Icons.visibility_off_outlined,
                                      size: 20,
                                    ),
                                  ),
                                ),
                                validator: (v) => v == null || v.length < 4
                                    ? 'Enter your password'
                                    : null,
                              ),
                              const SizedBox(height: 20),
                              FilledButton(
                                onPressed: widget.loading
                                    ? null
                                    : () {
                                        if (formKey.currentState!.validate()) {
                                          widget.onSignedIn(
                                            email.text.trim(),
                                            password.text,
                                          );
                                        }
                                      },
                                child: widget.loading
                                    ? const SizedBox.square(
                                        dimension: 20,
                                        child: CircularProgressIndicator(
                                          strokeWidth: 2,
                                          color: Colors.white,
                                        ),
                                      )
                                    : const Wrap(
                                        alignment: WrapAlignment.center,
                                        crossAxisAlignment:
                                            WrapCrossAlignment.center,
                                        spacing: 8,
                                        children: [
                                          Text(
                                            'Sign in securely',
                                            textAlign: TextAlign.center,
                                          ),
                                          Icon(
                                            Icons.arrow_forward_rounded,
                                            size: 18,
                                          ),
                                        ],
                                      ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 28),
                        Center(
                          child: Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 14,
                              vertical: 7,
                            ),
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(99),
                              color: AureumBrand.surfaceRaised.withValues(
                                alpha: .5,
                              ),
                              border: Border.all(
                                color: AureumBrand.border.withValues(alpha: .3),
                              ),
                            ),
                            child: const Wrap(
                              alignment: WrapAlignment.center,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              spacing: 6,
                              children: [
                                Icon(
                                  Icons.shield_outlined,
                                  size: 14,
                                  color: AureumBrand.gold,
                                ),
                                Text(
                                  'End-to-end encrypted',
                                  textAlign: TextAlign.center,
                                  style: TextStyle(
                                    color: AureumBrand.textMuted,
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                        if (widget.onSignUp != null) ...[
                          const SizedBox(height: 20),
                          Wrap(
                            alignment: WrapAlignment.center,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            spacing: 4,
                            runSpacing: 4,
                            children: [
                              const Text(
                                "Don't have an account?",
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  color: AureumBrand.textMuted,
                                  fontSize: 13,
                                ),
                              ),
                              GestureDetector(
                                onTap: widget.onSignUp,
                                child: const Text(
                                  'Create one',
                                  style: TextStyle(
                                    color: AureumBrand.gold,
                                    fontSize: 13,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ],
                    ),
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
  const SignupScreen({
    required this.onSignUp,
    required this.onBack,
    this.loading = false,
    this.errorMessage,
    super.key,
  });
  final Future<bool> Function(
    String email,
    String password,
    String displayName,
    String companyName,
    String slug,
  )
  onSignUp;
  final VoidCallback onBack;
  final bool loading;
  final String? errorMessage;

  @override
  State<SignupScreen> createState() => _SignupScreenState();
}

class _SignupScreenState extends State<SignupScreen>
    with SingleTickerProviderStateMixin {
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
    _fadeCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 800),
    );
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

  String _slugify(String name) => name
      .toLowerCase()
      .replaceAll(RegExp(r'[^a-z0-9]+'), '-')
      .replaceAll(RegExp(r'^-|-$'), '');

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
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const Align(child: AureumMark(size: 60)),
                        const SizedBox(height: 20),
                        const Text(
                          'Create your workspace',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 26,
                            fontWeight: FontWeight.w900,
                            letterSpacing: -.4,
                          ),
                        ),
                        const SizedBox(height: 6),
                        const Text(
                          'Start tracking calls in minutes',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            color: AureumBrand.textMuted,
                            fontSize: 14,
                          ),
                        ),
                        if (widget.errorMessage != null) ...[
                          const SizedBox(height: 16),
                          Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: AureumBrand.dangerSoft,
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(
                                color: AureumBrand.danger.withValues(
                                  alpha: .25,
                                ),
                              ),
                            ),
                            child: Text(
                              widget.errorMessage!,
                              style: const TextStyle(
                                color: AureumBrand.danger,
                                fontSize: 13,
                              ),
                            ),
                          ),
                        ],
                        const SizedBox(height: 28),
                        GlassCard(
                          padding: const EdgeInsets.all(20),
                          borderRadius: 20,
                          child: Column(
                            children: [
                              TextFormField(
                                controller: displayName,
                                textCapitalization: TextCapitalization.words,
                                decoration: const InputDecoration(
                                  labelText: 'Your name',
                                  prefixIcon: Icon(
                                    Icons.person_outline_rounded,
                                    size: 20,
                                  ),
                                ),
                                validator: (v) => v == null || v.trim().isEmpty
                                    ? 'Enter your name'
                                    : null,
                              ),
                              const SizedBox(height: 12),
                              TextFormField(
                                controller: companyName,
                                textCapitalization: TextCapitalization.words,
                                decoration: const InputDecoration(
                                  labelText: 'Company name',
                                  prefixIcon: Icon(
                                    Icons.business_rounded,
                                    size: 20,
                                  ),
                                ),
                                validator: (v) => v == null || v.trim().isEmpty
                                    ? 'Enter company name'
                                    : null,
                              ),
                              const SizedBox(height: 12),
                              TextFormField(
                                controller: email,
                                keyboardType: TextInputType.emailAddress,
                                autofillHints: const [AutofillHints.email],
                                decoration: const InputDecoration(
                                  labelText: 'Work email',
                                  prefixIcon: Icon(
                                    Icons.alternate_email_rounded,
                                    size: 20,
                                  ),
                                ),
                                validator: (v) => v != null && v.contains('@')
                                    ? null
                                    : 'Enter a valid email',
                              ),
                              const SizedBox(height: 12),
                              TextFormField(
                                controller: password,
                                obscureText: obscure,
                                decoration: InputDecoration(
                                  labelText: 'Password (min 8 chars)',
                                  prefixIcon: const Icon(
                                    Icons.lock_outline_rounded,
                                    size: 20,
                                  ),
                                  suffixIcon: IconButton(
                                    onPressed: () =>
                                        setState(() => obscure = !obscure),
                                    icon: Icon(
                                      obscure
                                          ? Icons.visibility_outlined
                                          : Icons.visibility_off_outlined,
                                      size: 20,
                                    ),
                                  ),
                                ),
                                validator: (v) => v == null || v.length < 8
                                    ? 'Min 8 characters'
                                    : null,
                              ),
                              const SizedBox(height: 20),
                              FilledButton(
                                onPressed: widget.loading
                                    ? null
                                    : () {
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
                                    ? const SizedBox.square(
                                        dimension: 20,
                                        child: CircularProgressIndicator(
                                          strokeWidth: 2,
                                          color: Colors.white,
                                        ),
                                      )
                                    : const Wrap(
                                        alignment: WrapAlignment.center,
                                        crossAxisAlignment:
                                            WrapCrossAlignment.center,
                                        spacing: 8,
                                        children: [
                                          Text(
                                            'Create workspace',
                                            textAlign: TextAlign.center,
                                          ),
                                          Icon(
                                            Icons.rocket_launch_rounded,
                                            size: 18,
                                          ),
                                        ],
                                      ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 20),
                        Wrap(
                          alignment: WrapAlignment.center,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: 4,
                          runSpacing: 4,
                          children: [
                            const Text(
                              'Already have an account?',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                color: AureumBrand.textMuted,
                                fontSize: 13,
                              ),
                            ),
                            GestureDetector(
                              onTap: widget.onBack,
                              child: const Text(
                                'Sign in',
                                style: TextStyle(
                                  color: AureumBrand.gold,
                                  fontSize: 13,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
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
  const DisclosureScreen({
    required this.workspace,
    required this.onAccepted,
    required this.onBack,
    this.loading = false,
    this.errorMessage,
    super.key,
  });
  final String workspace;
  final ValueChanged<bool> onAccepted;
  final VoidCallback onBack;
  final bool loading;
  final String? errorMessage;

  @override
  State<DisclosureScreen> createState() => _DisclosureScreenState();
}

class _DisclosureScreenState extends State<DisclosureScreen> {
  bool _businessDevice = false;
  bool _metadataConsent = false;
  bool _allowRecording = false;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Call tracking disclosure')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            const Align(child: AureumMark(size: 56)),
            const SizedBox(height: 16),
            Text(
              'Pair with ${widget.workspace}',
              style: Theme.of(context).textTheme.headlineSmall,
            ),
            const SizedBox(height: 8),
            const Text(
              'Aureum captures call metadata only after this device is successfully paired. '
              'Use a dedicated, administrator-approved business-only Android phone; the app does not isolate personal calls or individual SIMs.',
              style: TextStyle(color: AureumBrand.textSecondary, height: 1.5),
            ),
            const SizedBox(height: 16),
            GlassCard(
              padding: EdgeInsets.zero,
              child: Column(
                children: [
                  CheckboxListTile(
                    value: _businessDevice,
                    onChanged: widget.loading
                        ? null
                        : (value) =>
                              setState(() => _businessDevice = value == true),
                    title: const Text(
                      'This is an approved business-only phone',
                    ),
                    subtitle: const Text(
                      'Do not pair a personal or shared personal/business phone.',
                    ),
                  ),
                  const Divider(height: 1),
                  CheckboxListTile(
                    value: _metadataConsent,
                    onChanged: widget.loading
                        ? null
                        : (value) =>
                              setState(() => _metadataConsent = value == true),
                    title: const Text('I agree to call metadata collection'),
                    subtitle: Text(
                      'New call numbers, direction, time and duration may be uploaded to ${widget.workspace}. Existing call history will not be imported.',
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),
            if (AureumBrand.enterpriseRecorderEnabled)
              GlassCard(
                padding: EdgeInsets.zero,
                child: CheckboxListTile(
                  value: _allowRecording,
                  onChanged: widget.loading
                      ? null
                      : (value) =>
                            setState(() => _allowRecording = value == true),
                  title: const Text('Optional: enable business call recording'),
                  subtitle: const Text(
                    'I will give all required call participant notices and obtain consent before recording. '
                    'Recording works only on supported company-managed Android firmware with the required system permission. '
                    'Captured audio may be uploaded and sent to the workspace’s configured transcription provider. '
                    'Leave this off for metadata only.',
                  ),
                ),
              )
            else
              const Text(
                'This build supports call metadata only. Audio recording is not enabled.',
                style: TextStyle(color: AureumBrand.textSecondary),
              ),
            const SizedBox(height: 12),
            const Text(
              'You can stop collection on this phone by signing out, or ask your administrator to revoke the device. Previously uploaded data is managed by your workspace.',
              style: TextStyle(color: AureumBrand.textSecondary, height: 1.4),
            ),
            if (widget.errorMessage != null) ...[
              const SizedBox(height: 12),
              Text(
                widget.errorMessage!,
                style: const TextStyle(color: AureumBrand.danger),
              ),
            ],
            const SizedBox(height: 24),
            FilledButton(
              onPressed: widget.loading || !_businessDevice || !_metadataConsent
                  ? null
                  : () => widget.onAccepted(_allowRecording),
              child: const Text('Agree and continue'),
            ),
            TextButton(
              onPressed: widget.loading ? null : widget.onBack,
              child: const Text('Decline and sign out'),
            ),
          ],
        ),
      ),
    );
  }
}

class EnrollmentScreen extends StatefulWidget {
  const EnrollmentScreen({
    required this.workspace,
    required this.onEnroll,
    required this.onBack,
    this.loading = false,
    this.errorMessage,
    super.key,
  });
  final String workspace;
  final Future<bool> Function(String) onEnroll;
  final VoidCallback onBack;
  final bool loading;
  final String? errorMessage;

  @override
  State<EnrollmentScreen> createState() => _EnrollmentScreenState();
}

class _EnrollmentScreenState extends State<EnrollmentScreen> {
  final _code = TextEditingController();
  final _form = GlobalKey<FormState>();
  bool _obscure = true;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (widget.loading || !(_form.currentState?.validate() ?? false)) return;
    final code = _code.text.trim().toUpperCase();
    _code.clear();
    await widget.onEnroll(code);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Device enrollment'),
        automaticallyImplyLeading: false,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back),
          onPressed: widget.loading ? null : widget.onBack,
        ),
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            const Align(child: AureumMark(size: 64)),
            const SizedBox(height: 18),
            Text(
              'Pair this business phone',
              style: Theme.of(context).textTheme.headlineSmall,
            ),
            const SizedBox(height: 8),
            Text(
              'Workspace: ${widget.workspace}. Ask your administrator for a one-time code issued for your assigned employee and phone. Codes expire and cannot be reused.',
              style: const TextStyle(
                color: AureumBrand.textSecondary,
                height: 1.5,
              ),
            ),
            const SizedBox(height: 24),
            GlassCard(
              child: Form(
                key: _form,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    TextFormField(
                      controller: _code,
                      obscureText: _obscure,
                      enabled: !widget.loading,
                      autocorrect: false,
                      enableSuggestions: false,
                      textCapitalization: TextCapitalization.characters,
                      textInputAction: TextInputAction.done,
                      decoration: InputDecoration(
                        labelText: 'Enrollment code',
                        hintText: 'XXX-XXX-XXX-XXX',
                        suffixIcon: IconButton(
                          onPressed: widget.loading
                              ? null
                              : () => setState(() => _obscure = !_obscure),
                          icon: Icon(
                            _obscure
                                ? Icons.visibility_outlined
                                : Icons.visibility_off_outlined,
                          ),
                          tooltip: _obscure ? 'Show code' : 'Hide code',
                        ),
                      ),
                      validator: (value) =>
                          RegExp(r'^[A-F0-9]{3}(?:-[A-F0-9]{3}){3}$')
                              .hasMatch(value?.trim().toUpperCase() ?? '')
                          ? null
                          : 'Enter a valid administrator-issued code.',
                      onFieldSubmitted: (_) => _submit(),
                    ),
                    if (widget.errorMessage != null) ...[
                      const SizedBox(height: 12),
                      Text(
                        widget.errorMessage!,
                        style: const TextStyle(color: AureumBrand.danger),
                      ),
                    ],
                    const SizedBox(height: 18),
                    FilledButton(
                      onPressed: widget.loading ? null : _submit,
                      child: widget.loading
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Text('Pair device'),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 16),
            const Text(
              'Android will request call permissions. Tracking does not start until the server accepts the code and confirms this phone’s pairing. Audio recording is optional and requires supported firmware.',
              style: TextStyle(color: AureumBrand.textSecondary, height: 1.5),
            ),
            TextButton(
              onPressed: widget.loading ? null : widget.onBack,
              child: const Text('Review disclosure'),
            ),
          ],
        ),
      ),
    );
  }
}
