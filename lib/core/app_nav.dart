import 'package:flutter/widgets.dart';

/// Global navigator key used for deep-linking from FCM taps and the
/// connectivity banner. Kept in its own file so services can navigate without
/// importing `main.dart`.
final navigatorKey = GlobalKey<NavigatorState>();