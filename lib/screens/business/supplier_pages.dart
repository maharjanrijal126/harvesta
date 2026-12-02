import 'package:flutter/material.dart';

import '../../core/theme.dart';
import '../../core/utils.dart';
import '../../core/widgets.dart';
import '../../core/rating_widgets.dart';
import '../../models/models.dart';
import '../../models/sample_data.dart';
import '../../services/db.dart';
import '../../state/cart_state.dart';

import 'package:provider/provider.dart';

import 'catalogue_pages.dart';
import 'order_pages.dart';

class SupplierTile extends StatelessWidget {
  const SupplierTile(this.s, {super.key});
  final SupplierInfo s;
  @override
  Widget build(BuildContext context) => HCard(
    onTap: () => Navigator.of(
      context,
    ).push(MaterialPageRoute(builder: (_) => SupplierProfilePage(supplier: s))),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                s.name,
                style: const TextStyle(fontWeight: FontWeight.w800),
              ),
            ),
            const StatusChip('Verified'),
          ],
        ),
        const SizedBox(height: 2),
        Text(
          '${s.location} • Registered farmer',
          style: const TextStyle(color: HColors.muted, fontSize: 11.5),
        ),
        const SizedBox(height: 4),
        RatingSummary(average: s.ratingAverage, count: s.ratingCount),
        const SizedBox(height: 8),
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final n in [...s.produce.take(2), s.location])
              StatusChip.grey(n),
          ],
        ),
      ],
    ),
  );
}

class SuppliersTab extends StatefulWidget {
  const SuppliersTab({super.key});
  @override
  State<SuppliersTab> createState() => _SuppliersTabState();
}

class _SuppliersTabState extends State<SuppliersTab> {
  final _q = TextEditingController();

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListView(
    padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
    children: [
      const ScreenTitle(
        'Suppliers',
        'Discover reliable, verified local suppliers.',
      ),
      TextField(
        controller: _q,
        onChanged: (_) => setState(() {}),
        decoration: const InputDecoration(
          hintText: 'Search name or district',
          prefixIcon: Icon(Icons.search, size: 20),
        ),
      ),
      const SizedBox(height: 12),
      Live<List<AppUser>>(
        create: Db.watchUsers,
        builder: (context, users) => Live<List<Product>>(
          create: Db.watchProducts,
          builder: (context, products) {
            final q = _q.text.trim().toLowerCase();
            final list = suppliersFrom(users, products)
                .where(
                  (s) =>
                      q.isEmpty ||
                      s.name.toLowerCase().contains(q) ||
                      s.location.toLowerCase().contains(q),
                )
                .toList();
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Expanded(
                      child: Text(
                        'Verified supplier directory',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 12,
                        ),
                      ),
                    ),
                    Text(
                      '${list.length} suppliers',
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 12,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                if (list.isEmpty)
                  const EmptyState('No verified farmers found.'),
                for (final s in list) SupplierTile(s),
              ],
            );
          },
        ),
      ),
    ],
  );
}

class SupplierProfilePage extends StatelessWidget {
  const SupplierProfilePage({super.key, required this.supplier});
  final SupplierInfo supplier;
  @override
  Widget build(BuildContext context) => SubPage(
    title: 'Supplier Profile',
    subtitle: 'Your local partner for dependable supply.',
    bottom: PrimaryButton(
      'View products → Catalogue',
      () => Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => CataloguePage(initialQuery: supplier.name),
        ),
      ),
    ),
    children: [
      HCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    supplier.name,
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 15,
                    ),
                  ),
                ),
                const StatusChip('Verified'),
              ],
            ),
            const SizedBox(height: 2),
            Text(
              '${supplier.location} • Verified supplier',
              style: const TextStyle(color: HColors.muted, fontSize: 12),
            ),
            const SizedBox(height: 8),
            Live<AppUser?>(
              create: () => Db.watchUser(supplier.id),
              builder: (context, farmer) => RatingSummary(
                average: farmer?.ratingAverage ?? supplier.ratingAverage,
                count: farmer?.ratingCount ?? supplier.ratingCount,
              ),
            ),
          ],
        ),
      ),
      HCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Farmer profile',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 8),
            KV('Available produce', '${supplier.produce.length}'),
            const Text(
              'Ratings are submitted by businesses after their orders are delivered.',
              style: TextStyle(color: HColors.muted, fontSize: 11.5),
            ),
          ],
        ),
      ),
      const SectionHeader('Business reviews'),
      FarmerReviews(farmerId: supplier.id),
      const SectionHeader('Available produce'),
      Live<List<Product>>(
        create: Db.watchProducts,
        builder: (c, all) => Column(
          children: [
            for (final p in all.where((p) => p.supplierId == supplier.id))
              ProductTile(p),
          ],
        ),
      ),
    ],
  );
}

class SupplierComparisonPage extends StatefulWidget {
  const SupplierComparisonPage({
    super.key,
    required this.produce,
    required this.qty,
  });
  final String produce;
  final double qty;
  @override
  State<SupplierComparisonPage> createState() => _SupplierComparisonPageState();
}

class _SupplierComparisonPageState extends State<SupplierComparisonPage> {
  late double _qty = widget.qty;
  bool _qtyValid = true;

  Future<void> _choose(Product p) async {
    if (!_qtyValid || _qty < p.minOrderKg || _qty > p.qtyKg) {
      snack(
        context,
        'Enter a quantity within this farmer’s minimum and available stock.',
      );
      return;
    }
    final ok = await addToCart(context, p, _qty);
    if (ok && mounted) {
      Navigator.of(
        context,
      ).push(MaterialPageRoute(builder: (_) => const CartPage()));
    }
  }

  @override
  Widget build(BuildContext context) {
    final cart = context.watch<CartState>();
    return Live<List<Product>>(
      create: Db.watchProducts,
      builder: (context, all) {
        final list = all.where((p) => p.name == widget.produce).toList()
          ..sort((a, b) => a.price.compareTo(b.price));
        final minQty = list.isEmpty
            ? 1.0
            : list.map((p) => p.minOrderKg).reduce((a, b) => a < b ? a : b);
        final maxQty = list.isEmpty
            ? null
            : list.map((p) => p.qtyKg).reduce((a, b) => a > b ? a : b);
        Product? best;
        for (final p in list) {
          if (p.minOrderKg <= _qty && p.qtyKg >= _qty) {
            best = p;
            break;
          }
        }
        return SubPage(
          title: 'Supplier Comparison',
          subtitle:
              'Compare current farmer prices, available stock, minimum orders and delivery details.',
          bottom: best == null || !_qtyValid
              ? null
              : PrimaryButton(
                  'Choose ${best.supplierName.split(' ').first}',
                  () => _choose(best!),
                ),
          children: [
            HCard(
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Selected quantity',
                          style: TextStyle(color: HColors.muted, fontSize: 11),
                        ),
                        const SizedBox(height: 6),
                        QtyStepper(
                          value: _qty,
                          min: minQty,
                          max: maxQty,
                          onChanged: (v) => setState(() => _qty = v),
                          onValidityChanged: (valid) =>
                              setState(() => _qtyValid = valid),
                        ),
                      ],
                    ),
                  ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      const Text(
                        'Line price',
                        style: TextStyle(color: HColors.muted, fontSize: 11),
                      ),
                      Text(
                        best == null ? '—' : npr(best.price * _qty),
                        style: const TextStyle(
                          fontWeight: FontWeight.w800,
                          color: HColors.forest,
                          fontSize: 16,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            if (list.isEmpty)
              const EmptyState('No suppliers currently offer this produce.'),
            for (final p in list)
              HCard(
                selected: p.id == best?.id,
                onTap: () => _choose(p),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                p.supplierName,
                                style: const TextStyle(
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              Text(
                                p.location,
                                style: const TextStyle(
                                  color: HColors.muted,
                                  fontSize: 11.5,
                                ),
                              ),
                            ],
                          ),
                        ),
                        if (p.verified) const StatusChip('Verified'),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(child: _cell('Price', '${npr(p.price)} / kg')),
                        Expanded(child: _cell('Available', kgText(p.qtyKg))),
                        Expanded(
                          child: _cell('Minimum order', kgText(p.minOrderKg)),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: _cell(
                            'Delivery',
                            '${dShort(cart.deliveryDate)} • ${cart.window}',
                          ),
                        ),
                        Expanded(child: _cell('Quality', 'Grade ${p.grade}')),
                      ],
                    ),
                    if (p.id == best?.id)
                      Padding(
                        padding: const EdgeInsets.only(top: 8),
                        child: Row(
                          children: [
                            Text(
                              'Recommended for ${kgText(_qty)}',
                              style: const TextStyle(
                                color: HColors.forest,
                                fontWeight: FontWeight.w700,
                                fontSize: 11.5,
                              ),
                            ),
                            const Spacer(),
                            Text(
                              npr(p.price * _qty),
                              style: const TextStyle(
                                color: HColors.forest,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                    if (p.qtyKg < _qty)
                      const Padding(
                        padding: EdgeInsets.only(top: 8),
                        child: Text(
                          'Not enough stock for this quantity.',
                          style: TextStyle(
                            color: HColors.orange,
                            fontSize: 11.5,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
          ],
        );
      },
    );
  }

  Widget _cell(String k, String v) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(k, style: const TextStyle(color: HColors.muted, fontSize: 10.5)),
      Text(
        v,
        style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 11.5),
      ),
    ],
  );
}
