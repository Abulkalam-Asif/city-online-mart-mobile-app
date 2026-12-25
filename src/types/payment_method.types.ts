export type PaymentMethodType =
  | "easypaisa"
  | "jazzcash"
  | "bank_transfer"
  | "cash_on_delivery"
  | "pos";

/**
 * True when the customer pays at the door: Cash on Delivery or POS (card machine).
 * Use this instead of checking for "cash_on_delivery" alone.
 * Not for the online discount or the COD cash total: those stay COD only.
 */
export const isPayAtDoor = (type: PaymentMethodType | string | undefined): boolean =>
  type === "cash_on_delivery" || type === "pos";

export interface PaymentMethod {
  id: string;
  type: PaymentMethodType;
  isActive: boolean;
  displayOrder: number;
  createdAt: Date;
  accountDetails?: {
    accountNumber: string;
    accountTitle: string;
    bankName?: string;
  };
}
