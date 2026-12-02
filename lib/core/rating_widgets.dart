import 'package:flutter/material.dart';

import '../models/models.dart';
import '../services/api_client.dart';
import 'theme.dart';

class RatingStars extends StatelessWidget {
  const RatingStars({super.key, required this.rating, this.size = 18});

  final double rating;
  final double size;

  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      for (var index = 1; index <= 5; index++)
        Icon(
          rating >= index
              ? Icons.star
              : rating >= index - 0.5
              ? Icons.star_half
              : Icons.star_border,
          size: size,
          color: HColors.orange,
        ),
    ],
  );
}

class RatingSummary extends StatelessWidget {
  const RatingSummary({
    super.key,
    required this.average,
    required this.count,
    this.size = 16,
  });

  final double average;
  final int count;
  final double size;

  @override
  Widget build(BuildContext context) {
    if (count < 1) {
      return Text(
        'No reviews yet',
        style: TextStyle(color: HColors.muted, fontSize: size - 3),
      );
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        RatingStars(rating: average, size: size),
        const SizedBox(width: 6),
        Text(
          '${average.toStringAsFixed(1)} ($count)',
          style: TextStyle(
            color: HColors.muted,
            fontSize: size - 3,
            fontWeight: FontWeight.w700,
          ),
        ),
      ],
    );
  }
}

class FarmerReviews extends StatefulWidget {
  const FarmerReviews({super.key, required this.farmerId});

  final String farmerId;

  @override
  State<FarmerReviews> createState() => _FarmerReviewsState();
}

class _FarmerReviewsState extends State<FarmerReviews> {
  late Future<List<FarmerReview>> _reviews = _load();

  @override
  void didUpdateWidget(covariant FarmerReviews oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.farmerId != widget.farmerId) {
      _reviews = _load();
    }
  }

  Future<List<FarmerReview>> _load() async {
    final response = await ApiClient.instance.getJson(
      '/reviews/farmer/${Uri.encodeComponent(widget.farmerId)}',
    );
    final rows = response['reviews'];
    if (rows is! List) {
      throw const FormatException('The reviews response is invalid.');
    }
    return rows
        .map(
          (row) => FarmerReview.fromMap(Map<String, dynamic>.from(row as Map)),
        )
        .toList();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<List<FarmerReview>>(
    future: _reviews,
    builder: (context, snapshot) {
      if (snapshot.hasError) {
        return Text(
          'Could not load farmer reviews: ${snapshot.error}',
          style: const TextStyle(color: HColors.danger, fontSize: 12),
        );
      }
      if (snapshot.connectionState == ConnectionState.waiting) {
        return const Padding(
          padding: EdgeInsets.symmetric(vertical: 12),
          child: Center(child: CircularProgressIndicator()),
        );
      }
      final reviews = snapshot.data ?? const <FarmerReview>[];
      if (reviews.isEmpty) {
        return const Text(
          'No business reviews yet.',
          style: TextStyle(color: HColors.muted, fontSize: 12),
        );
      }
      return Column(
        children: [
          for (final review in reviews.take(10))
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          review.businessName,
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                      ),
                      RatingStars(rating: review.rating.toDouble(), size: 15),
                    ],
                  ),
                  if (review.comment.isNotEmpty) ...[
                    const SizedBox(height: 3),
                    Text(
                      review.comment,
                      style: const TextStyle(
                        color: HColors.muted,
                        fontSize: 12,
                      ),
                    ),
                  ],
                ],
              ),
            ),
        ],
      );
    },
  );
}
