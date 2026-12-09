"use client";

import { useEffect } from "react";

/**
 * Close an overlay (modal, menu) when Escape is pressed while it is open.
 * @param {boolean} active — whether the overlay is open
 * @param {() => void} onClose
 */
export function useEscapeKey(active, onClose) {
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, onClose]);
}
