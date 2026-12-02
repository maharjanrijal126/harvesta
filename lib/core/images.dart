import 'package:flutter/material.dart';

import 'theme.dart';

class _ProduceStyle {
  const _ProduceStyle(this.emoji, this.bg, [this.url]);
  final String emoji;
  final Color bg;
  final String? url;
}

const _produceStyles = <String, _ProduceStyle>{
  'tomato': _ProduceStyle(
    '🍅',
    Color(0xFFFDE4E0),
    'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcREKpQh01in6y6kmF2nENiXq-_39roJJeF3JoyjLP4Qrdd9tFsbQfYeDg8&s=10',
  ),
  'potato': _ProduceStyle(
    '🥔',
    Color(0xFFF1E7D6),
    'https://static.vecteezy.com/system/resources/previews/052/300/313/non_2x/potatoes-in-a-bag-at-a-market-photo.jpg',
  ),
  'cauliflower': _ProduceStyle(
    '🥦',
    Color(0xFFE7F1DE),
    'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTvSrjVng8AJoWzhCyL_GKQ9E64rCgigeLLodQobNbdW0I2wfNLsQ-e4m0&s=10',
  ),
  'carrot': _ProduceStyle(
    '🥕',
    Color(0xFFFCE7D2),
    'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSmlbBbI-tmDaRuW0RPC990aIIDfuQ54zIdy-XUtFrVjkEwdFJbJgKgC9-f&s=10',
  ),
  'spinach': _ProduceStyle(
    '🥬',
    Color(0xFFE3F2E6),
    'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSRdl87gRGBdroC1oaSB-0v0U00IYE5PKOgciPkoMb2y8NgupPYhgEIXaBQ&s=10',
  ),
  'broccoli': _ProduceStyle('🥦', Color(0xFFE7F1DE)),
  'cabbage': _ProduceStyle('🥬', Color(0xFFEAF3E4)),
  'onion': _ProduceStyle('🧅', Color(0xFFF3E9F0)),
  'garlic': _ProduceStyle('🧄', Color(0xFFF2EFE6)),
  'chilli': _ProduceStyle('🌶️', Color(0xFFFBE0E0)),
  'pepper': _ProduceStyle('🫑', Color(0xFFE6F2E0)),
  'cucumber': _ProduceStyle('🥒', Color(0xFFE5F2E2)),
  'eggplant': _ProduceStyle('🍆', Color(0xFFEDE3F2)),
  'pumpkin': _ProduceStyle('🎃', Color(0xFFFCE7D2)),
  'corn': _ProduceStyle('🌽', Color(0xFFFBF3D6)),
  'apple': _ProduceStyle('🍎', Color(0xFFFDE4E0)),
  'banana': _ProduceStyle('🍌', Color(0xFFFBF3D6)),
  'mango': _ProduceStyle('🥭', Color(0xFFFCE9D2)),
  'lemon': _ProduceStyle('🍋', Color(0xFFFBF6D6)),
  'orange': _ProduceStyle('🍊', Color(0xFFFCE7D2)),
  'grapes': _ProduceStyle('🍇', Color(0xFFEDE3F2)),
  'rice': _ProduceStyle('🌾', Color(0xFFF3EFE0)),
  'wheat': _ProduceStyle('🌾', Color(0xFFF3EFE0)),
};

_ProduceStyle _styleFor(String name) {
  final key = name.toLowerCase().trim();
  for (final entry in _produceStyles.entries) {
    if (key.contains(entry.key)) return entry.value;
  }
  return const _ProduceStyle('🌿', HColors.lime);
}

class ProduceImage extends StatelessWidget {
  const ProduceImage({
    super.key,
    required this.name,
    this.width = 56,
    this.height = 56,
    this.radius = 12,
  });

  final String name;
  final double width;
  final double height;
  final double radius;

  @override
  Widget build(BuildContext context) {
    final style = _styleFor(name);
    final fallback = Container(
      width: width,
      height: height,
      alignment: Alignment.center,
      color: style.bg,
      child: FittedBox(
        fit: BoxFit.scaleDown,
        child: Padding(
          padding: EdgeInsets.all((width < height ? width : height) * 0.18),
          child: Text(style.emoji),
        ),
      ),
    );
    return Container(
      width: width,
      height: height,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: style.bg,
        borderRadius: BorderRadius.circular(radius),
      ),
      clipBehavior: Clip.antiAlias,
      child: style.url == null
          ? fallback
          : Image.network(
              style.url!,
              width: width,
              height: height,
              fit: BoxFit.cover,
              errorBuilder: (context, error, stackTrace) => fallback,
            ),
    );
  }
}
