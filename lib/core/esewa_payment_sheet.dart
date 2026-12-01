import 'dart:io';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/theme.dart';
import '../core/utils.dart';
import '../core/widgets.dart';
import '../services/api_client.dart';

/// Pops out an eSewa Intent payment sheet over the current screen.
///
/// Shows order details, launches the eSewa app via deeplink (with app-store
/// fallback), and lets the merchant check the payment status until the order
/// is marked paid by the server callback.
Future<EsewaPaymentResult?> showEsewaPaymentSheet({
  required BuildContext context,
  required String orderId,
  required String bookingId,
  required String deeplink,
  required double amount,
}) async {
  return showModalBottomSheet<EsewaPaymentResult>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (c) => _EsewaPaymentSheet(
      orderId: orderId,
      bookingId: bookingId,
      deeplink: deeplink,
      amount: amount,
    ),
  );
}

class EsewaPaymentResult {
  const EsewaPaymentResult._(this.status);
  final String status; // 'paid' | 'cancelled' | 'failed'
  const EsewaPaymentResult.paid() : this._('paid');
  const EsewaPaymentResult.cancelled() : this._('cancelled');
  const EsewaPaymentResult.failed() : this._('failed');
}

class _EsewaPaymentSheet extends StatefulWidget {
  final String orderId, bookingId, deeplink;
  final double amount;
  const _EsewaPaymentSheet({
    required this.orderId,
    required this.bookingId,
    required this.deeplink,
    required this.amount,
  });

  @override
  State<_EsewaPaymentSheet> createState() => _EsewaPaymentSheetState();
}

class _EsewaPaymentSheetState extends State<_EsewaPaymentSheet> {
  bool _checking = false;
  bool _launching = false;
  String? _status;
  String? _error;

  Future<void> _openEsewaApp() async {
    setState(() {
      _launching = true;
      _error = null;
    });
    try {
      // eSewa Intent returns an HTTPS Smart App Link (rc-links.esewa.com.np).
      // Launch that exact URL directly so Android/iOS can resolve it to eSewa.
      final opened = await launchUrl(
        Uri.parse(widget.deeplink),
        mode: LaunchMode.externalApplication,
      );
      if (!opened) {
        final storeUrl = Platform.isAndroid
            ? Uri.parse('https://play.google.com/store/apps/details?id=com.f1soft.esewa')
            : Uri.parse('https://apps.apple.com/app/esewa/id1518350078');
        final storeOpened = await launchUrl(
          storeUrl,
          mode: LaunchMode.externalApplication,
        );
        if (!storeOpened) throw StateError('Could not open the eSewa link or app store.');
      }
    } catch (e) {
      if (mounted) setState(() => _error = 'Could not open eSewa: $e');
    } finally {
      if (mounted) setState(() => _launching = false);
    }
  }

  Future<void> _checkStatus() async {
    setState(() {
      _checking = true;
      _error = null;
    });
    try {
      final result = await ApiClient.instance.postJson(
        '/payments/status',
        body: {'orderId': widget.orderId},
      );
      final status = result['status'] as String? ?? '';
      setState(() => _status = status);
      if (status == 'SUCCESS') {
        if (mounted) Navigator.pop(context, const EsewaPaymentResult.paid());
      } else if (status == 'FAILED' || status == 'CANCELED' || status == 'REVERTED') {
        if (mounted) Navigator.pop(context, const EsewaPaymentResult.failed());
      }
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.55,
      maxChildSize: 0.85,
      minChildSize: 0.4,
      builder: (_, controller) => Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.only(
            topLeft: Radius.circular(20),
            topRight: Radius.circular(20),
          ),
        ),
        child: Column(
          children: [
            const SizedBox(height: 12),
            Container(
              width: 36,
              height: 4,
              decoration: BoxDecoration(
                color: HColors.muted.withValues(alpha: 0.3),
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            const SizedBox(height: 16),
            const HLogo(size: 40),
            const SizedBox(height: 12),
            const Text(
              'Pay with eSewa',
              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 18),
            ),
            const SizedBox(height: 8),
            Text(
              'Complete your payment in the eSewa app',
              style: TextStyle(color: HColors.muted, fontSize: 13),
            ),
            const SizedBox(height: 18),
            Expanded(
              child: ListView(
                controller: controller,
                children: [
                  HCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Order',
                          style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                        ),
                        const SizedBox(height: 6),
                        KV('Order ID', widget.orderId),
                        KV('Booking ID', widget.bookingId),
                        KV('Amount', npr(widget.amount), bold: true),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  PrimaryButton(
                    'Open eSewa App',
                    _openEsewaApp,
                    loading: _launching,
                  ),
                  const SizedBox(height: 12),
                  if (_error != null)
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: Text(
                        _error!,
                        style: const TextStyle(color: Colors.red, fontSize: 12),
                      ),
                    ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      const Expanded(child: SizedBox()),
                      TextButton(
                        onPressed: _checking ? null : _checkStatus,
                        child: _checking
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              )
                            : const Text('Check payment status'),
                      ),
                      const SizedBox(width: 16),
                    ],
                  ),
                  const SizedBox(height: 12),
                  if (_status != null)
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                        child: StatusChip(
                          _status == 'SUCCESS'
                              ? 'Paid'
                              : (_status == 'FAILED' || _status == 'CANCELED' || _status == 'REVERTED'
                                  ? 'Not paid'
                                  : _status ?? ''),
                        color: _status == 'SUCCESS' ? Colors.green : HColors.muted,
                        bg: _status == 'SUCCESS' ? HColors.mint : const Color(0xFFEFEBDA),
                      ),
                    ),
                  const SizedBox(height: 24),
                  Row(
                    children: [
                      Expanded(
                        child: TextButton(
                          onPressed: _checking ? null : () => Navigator.pop(context, const EsewaPaymentResult.cancelled()),
                          child: const Text('Close'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 24),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
