import 'package:flutter_test/flutter_test.dart';
import 'package:harvesta/core/api_config.dart';
import 'package:harvesta/core/utils.dart';
import 'package:harvesta/models/models.dart';
import 'package:harvesta/state/cart_state.dart';

void main() {
  test('default API base URL points to hosted Render service', () {
    expect(ApiConfig.baseUrl, 'https://harvesta-vkol.onrender.com');
  });

  test('NPR formatting', () => expect(npr(4750), 'NPR 4,750'));
  test('validators', () {
    expect(emailV('a@b.com'), isNull);
    expect(emailV('nope'), isNotNull);
    expect(passV('12345'), isNotNull);
  });

  test('farmer review parses the backend response', () {
    final review = FarmerReview.fromMap({
      'id': 'order-1',
      'businessName': 'Green Market',
      'rating': 4,
      'comment': 'Fresh produce',
      'createdAt': '2026-11-30T12:00:00.000Z',
    });

    expect(review.businessName, 'Green Market');
    expect(review.rating, 4);
    expect(review.comment, 'Fresh produce');
    expect(review.createdAt, DateTime.utc(2026, 11, 30, 12));
  });

  test('farmer product minimum is fixed at 20 kg', () {
    final product = Product.fromMap('tomato-1', {
      'name': 'Tomato',
      'qtyKg': 100,
      'minOrderKg': 2,
      'price': 90,
      'supplierId': 'farmer-1',
      'supplierName': 'Farmer',
    });

    expect(product.minOrderKg, 20);
  });

  test('cart only accepts quantities of at least 20 kg', () {
    final product = Product(
      id: 'tomato-1',
      name: 'Tomato',
      grade: 'A',
      category: 'Fresh',
      price: 90,
      qtyKg: 100,
      supplierId: 'farmer-1',
      supplierName: 'Farmer',
      location: 'Kavre',
      harvestDate: DateTime(2026, 1, 1),
    );
    final cart = CartState();

    cart.add(product, 19);
    expect(cart.lines, isEmpty);

    cart.add(product, 20);
    cart.setQty(0, 19);
    expect(cart.lines.single.qty, 20);

    final secondProduct = Product(
      id: 'potato-1',
      name: 'Potato',
      grade: 'A',
      category: 'Root',
      price: 70,
      qtyKg: 80,
      supplierId: 'farmer-1',
      supplierName: 'Farmer',
      location: 'Kavre',
      harvestDate: DateTime(2026, 1, 1),
    );
    expect(cart.canAdd(secondProduct), isTrue);
    cart.add(secondProduct, 20);
    expect(cart.lines, hasLength(2));
  });

  test('farmer payout summary parses available balance and history', () {
    final summary = FarmerPayoutSummary.fromMap({
      'gross': 10000,
      'fee': 300,
      'earned': 9700,
      'reserved': 4000,
      'available': 5700,
      'payouts': [
        {
          'id': 'payout-1',
          'farmerId': 'farmer-1',
          'amount': 4000,
          'status': 'paid',
          'createdAt': '2026-12-01T10:00:00.000Z',
        },
      ],
    });

    expect(summary.available, 5700);
    expect(summary.reserved, 4000);
    expect(summary.payouts, hasLength(1));
    expect(summary.payouts.single.status, 'paid');
  });
}
