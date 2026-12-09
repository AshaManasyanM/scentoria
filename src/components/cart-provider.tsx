"use client";

import { giftBoxSizeGroups } from "@/lib/gift-box";
import type { Cart, CartLine } from "@/lib/types";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type CartContextValue = {
  cart: Cart;
  count: number;
  refresh: () => Promise<void>;
  addItem: (merchandiseId: string, quantity?: number, bottleColor?: string) => Promise<Cart | null>;
  displayLines: CartLine[];
  updateQty: (lineId: string, change: -1 | 1 | "remove") => Promise<void>;
  applyPromo: (code: string) => Promise<{ ok: boolean; message?: string }>;
};

const CartContext = createContext<CartContextValue | null>(null);

const empty: Cart = { id: null, checkoutUrl: null, lines: [] };

function quantityKey(line: CartLine) {
  return JSON.stringify([line.merchandiseId, line.bottleColor]);
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<Cart>(empty);
  const currentCart = useRef(cart);
  const pending = useRef<Promise<unknown>>(Promise.resolve());
  const quantityEdits = useRef(new Map<string, { quantity: number; queued: boolean }>());
  const [pendingQuantities, setPendingQuantities] = useState<Record<string, number>>({});

  const enqueue = useCallback(<T,>(request: () => Promise<T>) => {
    const next = pending.current.then(request, request);
    pending.current = next;
    return next;
  }, []);

  const receiveCart = useCallback((next: Cart) => {
    // Keep existing rows in place when Shopify returns its lines in a different order.
    const positions = new Map(currentCart.current.lines.map((line, index) => [quantityKey(line), index]));
    const position = (line: CartLine) => positions.get(quantityKey(line)) ?? positions.size;
    const updated = { ...next, lines: [...next.lines].sort((a, b) => position(a) - position(b)) };
    currentCart.current = updated;
    setCart(updated);
  }, []);

  const refresh = useCallback(() => enqueue(async () => {
    const res = await fetch("/api/cart");
    if (res.ok) receiveCart(await res.json());
  }), [enqueue, receiveCart]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const addItem = useCallback(
    (merchandiseId: string, quantity = 1, bottleColor?: string) => enqueue(async () => {
      const res = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merchandiseId, quantity, bottleColor }),
      });
      const next = (await res.json().catch(() => null)) as Cart | null;
      if (!res.ok || !next) return null;
      const added = next.lines.some((line) => line.merchandiseId === merchandiseId && line.quantity > 0);
      if (!added) return null;
      receiveCart(next);
      return next;
    }),
    [enqueue, receiveCart],
  );

  const updateQty = useCallback((lineId: string, change: -1 | 1 | "remove") => {
    const selected = currentCart.current.lines.find((line) => line.id === lineId);
    if (!selected || selected.isGiftBox) return Promise.resolve();

    const key = quantityKey(selected);
    const existing = quantityEdits.current.get(key);
    const previous = existing?.quantity ?? selected.quantity;
    if (previous === 0) return Promise.resolve();

    const quantity = change === "remove" ? 0 : previous + change;
    const edit = { quantity, queued: true };
    quantityEdits.current.set(key, edit);
    setPendingQuantities((current) => ({ ...current, [key]: quantity }));
    if (existing?.queued) return Promise.resolve();

    return enqueue(async () => {
      // Taps received while waiting for the queue share one Shopify update.
      const next = quantityEdits.current.get(key);
      if (!next) return;
      next.queued = false;
      try {
        const line = currentCart.current.lines.find((item) => quantityKey(item) === key);
        if (!line || line.quantity === next.quantity) return;

        const res = await fetch("/api/cart", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "update", lineId: line.id, quantity: next.quantity }),
        });
        if (res.ok) receiveCart(await res.json());
      } catch {
        // Restore the confirmed quantity if the update could not be saved.
      } finally {
        if (quantityEdits.current.get(key) === next) {
          quantityEdits.current.delete(key);
          setPendingQuantities((current) => {
            const updated = { ...current };
            delete updated[key];
            return updated;
          });
        }
      }
    });
  }, [enqueue, receiveCart]);

  const applyPromo = useCallback((code: string) => enqueue(async () => {
    const res = await fetch("/api/cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "discount", code }),
    });
    const next = (await res.json().catch(() => null)) as Cart | null;
    if (next && Array.isArray(next.lines)) receiveCart(next);
    return {
      ok: res.ok,
      message: res.headers.get("x-promo-message") || undefined,
    };
  }), [enqueue, receiveCart]);

  const displayLines = useMemo(() => {
    if (Object.keys(pendingQuantities).length === 0) return cart.lines;

    const products = cart.lines.flatMap((line) => {
      const quantity = pendingQuantities[quantityKey(line)] ?? line.quantity;
      return line.isGiftBox || quantity === 0 ? [] : [{ ...line, quantity }];
    });
    const gift = cart.lines.find((line) => line.isGiftBox) ?? cart.giftBoxPreview;
    if (!gift || Number(gift.price.amount) !== 0) {
      return gift ? [...products, gift] : products;
    }

    const groups = giftBoxSizeGroups(products.map((line) => ({
      size: line.sizeOption ?? "",
      variantTitle: line.variantTitle,
      quantity: line.quantity,
    })));
    const quantity = groups.reduce((total, group) => total + group.boxes, 0);
    if (quantity === 0) return products;

    // Preserve the existing gift row position while Shopify saves the change.
    const giftIndex = cart.lines.findIndex((line) => line.isGiftBox);
    products.splice(giftIndex === -1 ? products.length : giftIndex, 0, { ...gift, quantity });
    return products;
  }, [cart, pendingQuantities]);
  const count = displayLines.reduce((sum, line) => sum + line.quantity, 0);

  const value = useMemo(
    () => ({ cart, count, refresh, addItem, displayLines, updateQty, applyPromo }),
    [cart, count, refresh, addItem, displayLines, updateQty, applyPromo],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
