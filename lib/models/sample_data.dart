import '../core/utils.dart';
import 'models.dart';

/// Build the supplier directory only from registered, verified farmer accounts.
List<SupplierInfo> suppliersFrom(List<AppUser> users, List<Product> products) {
  final farmers = users.where(
    (user) => user.role == 'farmer' && user.isVerified,
  );
  return farmers.map((farmer) {
    final names = <String>{};
    for (final product in products.where(
      (product) =>
          product.supplierId == farmer.uid && product.qtyKg >= minimumOrderKg,
    )) {
      names.add(product.name);
    }
    return SupplierInfo(
      id: farmer.uid,
      name: farmer.farmName.isNotEmpty ? farmer.farmName : farmer.name,
      location: farmer.location,
      produce: names.toList()..sort(),
      ratingAverage: farmer.ratingAverage,
      ratingCount: farmer.ratingCount,
    );
  }).toList()..sort((a, b) => a.name.compareTo(b.name));
}

/// Market price guidance (NPR per kg) - admins can override in Firestore.
final Map<String, List<double>> defaultPrices = {
  'Tomato': [90, 105],
  'Potato': [65, 78],
  'Cauliflower': [100, 120],
  'Cucumber': [75, 90],
  'Carrot': [60, 75],
  'Spinach': [50, 70],
  'Mixed': [85, 110],
};
