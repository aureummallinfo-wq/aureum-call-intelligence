class AppStrings {
  final String locale;
  AppStrings(this.locale);

  static final Map<String, Map<String, String>> _translations = {
    'en': _en,
    'ur': _ur,
  };

  static const _en = {
    'app_name': 'Aureum Call Intelligence',
    'dashboard': 'Dashboard',
    'calls': 'Calls',
    'contacts': 'Contacts',
    'settings': 'Settings',
    'analytics': 'Analytics',
    'login': 'Sign In',
    'logout': 'Logout',
    'email': 'Email',
    'password': 'Password',
    'total_calls': 'Total Calls',
    'answered': 'Answered',
    'missed': 'Missed',
    'rejected': 'Rejected',
    'avg_duration': 'Avg Duration',
    'recordings': 'Recordings',
    'incoming': 'Incoming',
    'outgoing': 'Outgoing',
    'search': 'Search',
    'no_calls': 'No calls found',
    'no_contacts': 'No contacts found',
    'export': 'Export',
    'sync': 'Sync',
    'sync_now': 'Sync Now',
    'last_synced': 'Last Synced',
    'devices_online': 'Devices Online',
    'employees': 'Employees',
    'webhooks_sent': 'Webhooks Sent',
    'call_detail': 'Call Detail',
    'direction': 'Direction',
    'result': 'Result',
    'duration': 'Duration',
    'date': 'Date',
    'recording': 'Recording',
    'play': 'Play',
    'pause': 'Pause',
    'language': 'Language',
    'dark_mode': 'Dark Mode',
    'notifications': 'Notifications',
    'about': 'About',
    'version': 'Version',
    'contact_name': 'Name',
    'contact_phone': 'Phone',
    'contact_company': 'Company',
    'add_contact': 'Add Contact',
    'cancel': 'Cancel',
    'save': 'Save',
    'delete': 'Delete',
    'confirm_delete': 'Are you sure you want to delete?',
    'loading': 'Loading...',
    'error': 'Error',
    'retry': 'Retry',
    'connected': 'Connected',
    'disconnected': 'Disconnected',
    'today': 'Today',
    'this_week': 'This Week',
    'this_month': 'This Month',
  };

  static const _ur = {
    'app_name': 'اوریم کال انٹیلیجنس',
    'dashboard': 'ڈیش بورڈ',
    'calls': 'کالز',
    'contacts': 'رابطے',
    'settings': 'ترتیبات',
    'analytics': 'تجزیات',
    'login': 'سائن ان',
    'logout': 'لاگ آؤٹ',
    'email': 'ای میل',
    'password': 'پاس ورڈ',
    'total_calls': 'کل کالز',
    'answered': 'جواب دی گئی',
    'missed': 'چھوٹی ہوئی',
    'rejected': 'مسترد',
    'avg_duration': 'اوسط مدت',
    'recordings': 'ریکارڈنگز',
    'incoming': 'آنے والی',
    'outgoing': 'جانے والی',
    'search': 'تلاش',
    'no_calls': 'کوئی کال نہیں ملی',
    'no_contacts': 'کوئی رابطہ نہیں ملا',
    'export': 'ایکسپورٹ',
    'sync': 'ہم آہنگی',
    'sync_now': 'ابھی ہم آہنگ کریں',
    'last_synced': 'آخری ہم آہنگی',
    'devices_online': 'آن لائن آلات',
    'employees': 'ملازمین',
    'webhooks_sent': 'ویب ہکس بھیجے گئے',
    'call_detail': 'کال کی تفصیل',
    'direction': 'سمت',
    'result': 'نتیجہ',
    'duration': 'مدت',
    'date': 'تاریخ',
    'recording': 'ریکارڈنگ',
    'play': 'چلائیں',
    'pause': 'روکیں',
    'language': 'زبان',
    'dark_mode': 'ڈارک موڈ',
    'notifications': 'اطلاعات',
    'about': 'متعلق',
    'version': 'ورژن',
    'contact_name': 'نام',
    'contact_phone': 'فون',
    'contact_company': 'کمپنی',
    'add_contact': 'رابطہ شامل کریں',
    'cancel': 'منسوخ',
    'save': 'محفوظ',
    'delete': 'حذف',
    'confirm_delete': 'کیا آپ واقعی حذف کرنا چاہتے ہیں؟',
    'loading': 'لوڈ ہو رہا ہے...',
    'error': 'خرابی',
    'retry': 'دوبارہ کوشش',
    'connected': 'منسلک',
    'disconnected': 'منقطع',
    'today': 'آج',
    'this_week': 'اس ہفتے',
    'this_month': 'اس مہینے',
  };

  String tr(String key) {
    final map = _translations[locale] ?? _en;
    return map[key] ?? _en[key] ?? key;
  }

  static List<String> get supportedLocales => ['en', 'ur'];

  static String localeName(String code) {
    switch (code) {
      case 'en': return 'English';
      case 'ur': return 'اردو (Urdu)';
      default: return code;
    }
  }
}
