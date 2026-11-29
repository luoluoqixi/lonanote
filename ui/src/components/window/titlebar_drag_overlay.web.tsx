import { type CSSProperties, useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { isDesktop, os } from "@/api/common";
import { TITLE_HEIGHT } from "@/config";

const TITLEBAR_DRAG_OVERLAY_Z_INDEX = 2147483647;
const WINDOWS_CONTROL_AREA_WIDTH = 46 * 3;

type DragOverlayStyle = CSSProperties & {
  WebkitAppRegion?: "drag" | "no-drag";
  appRegion?: "drag" | "no-drag";
};

const appRegionStyle: DragOverlayStyle = {
  WebkitAppRegion: "drag",
  appRegion: "drag",
  pointerEvents: "none",
};

function TitleBarDragOverlay({
  reservedLeft = 0,
  reservedRight,
}: {
  reservedLeft?: number;
  reservedRight?: number;
}) {
  const [mounted, setMounted] = useState(false);
  const desktop = isDesktop();
  const platform = os();
  const mac = platform === "macos";
  const rightInset =
    reservedRight ??
    (platform === "windows" || platform === "linux" ? WINDOWS_CONTROL_AREA_WIDTH : 0);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!desktop || !mounted) {
    return null;
  }

  return createPortal(
    <div
      aria-hidden="true"
      className={mac ? "macos-dialog-titlebar-drag-region" : undefined}
      data-react-aria-top-layer={mac ? "" : undefined}
      data-tauri-drag-region=""
      style={{
        ...(mac ? {} : appRegionStyle),
        backgroundColor: "transparent",
        height: TITLE_HEIGHT,
        left: reservedLeft,
        position: "fixed",
        right: rightInset,
        top: 0,
        userSelect: "none",
        zIndex: TITLEBAR_DRAG_OVERLAY_Z_INDEX,
      }}
    />,
    document.body,
  );
}

export { TitleBarDragOverlay };
