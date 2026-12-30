/** Le contour de 3 px de ce qui a le focus, au clavier ou avec un accès par contacteur. */
import { useState } from "react";

import { useUi } from "../context.ts";

export function useFocusRing() {
  const { colors } = useUi();
  const [isFocused, setFocused] = useState(false);
  return {
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    ring: isFocused ? { outlineWidth: 3, outlineColor: colors.focus, outlineOffset: 2 } : null,
  };
}
