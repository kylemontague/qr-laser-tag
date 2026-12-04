import React, { useState } from "react";
import { Image, type ImageSourcePropType, View } from "react-native";

/** Measured sizing avoids Android using the setup asset's intrinsic dimensions. */
export function SetupBarcode({ source, label }: { source: ImageSourcePropType; label: string }) {
  const [width, setWidth] = useState(0);
  const image = Image.resolveAssetSource?.(source);
  const ratio = image?.width && image?.height ? image.height / image.width : 250 / 715;
  return <View onLayout={({ nativeEvent }) => setWidth(Math.max(0, nativeEvent.layout.width - 32))} style={{ backgroundColor: "#fff", padding: 16, borderRadius: 12 }}>
    <Image source={source} style={{ width, height: width * ratio }} resizeMode="contain" accessibilityLabel={label} />
  </View>;
}
