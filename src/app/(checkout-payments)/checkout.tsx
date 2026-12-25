import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, ScrollView, StyleSheet, Text, View } from "react-native";
import GeneralTopBar from "@/src/components/general/GeneralTopBar";
import PrimaryButton from "@/src/components/general/PrimaryButton";
import ScreenFooter from "@/src/components/general/ScreenFooter";
import { theme } from "@/src/constants/theme";
import ExpectedDeliveryTimeSection from "@/src/components/checkout-payment/checkout/ExpectedDeliveryTimeSection";
import BillingDetailsSection from "@/src/components/checkout-payment/checkout/BillingDetailsSection";
import CouponSection from "@/src/components/checkout-payment/checkout/CouponSection";
import { getCouponMinimumError } from "@/src/utils/couponPricing";
import type { ResolvedCoupon } from "@/src/services/couponRedemption";
import { router, useLocalSearchParams } from "expo-router";
import AddressInfoSection from "@/src/components/checkout-payment/checkout/AddressInfoSection";
import DeliveryAreaPicker, {
  DeliveryAreaError,
  DeliveryAreaLoading,
} from "@/src/components/checkout-payment/checkout/DeliveryAreaPicker";
import TopToast, { type TopToastMessage } from "@/src/components/common/TopToast";
import { useDeliveryAreas } from "@/src/hooks/useDeliveryAreas";
import type { OrderDeliveryArea } from "@/src/types/delivery_area.types";
import ErrorBanner from "@/src/components/common/ErrorBanner";
import ConfirmationModal from "@/src/components/common/ConfirmationModal";
import PlacingOrderModal from "@/src/components/checkout-payment/checkout/PlacingOrderModal";
import OrderSuccessModal from "@/src/components/checkout-payment/payments/OrderSuccessModal";
import { CONSTANTS } from "@/src/constants/constants";
import { useGetAllPaymentMethods } from "@/src/hooks/usePaymentMethods";
import { useCart, useClearCart } from "@/src/hooks/useCart";
import { usePlaceOrder, useUpdateOrderDetails } from "@/src/hooks/useOrders";
import { useAuth } from "@/src/contexts/AuthContext";
import { useModal } from "@/src/contexts/ModalContext";
import { PaymentMethod, PaymentMethodType, isPayAtDoor } from "@/src/types/payment_method.types";
import Loading from "@/src/components/common/Loading";
import { queryClient, queryKeys } from "@/src/lib/react-query";
import OrderItemsList, { DisplayItem } from "@/src/components/common/OrderItemsList";
import { SlotUnavailableModal, SlotInfo } from "@/src/components/checkout-payment/checkout/SlotUnavailableModal";
import { deliverySlotService } from "@/src/services";
import { OrderSettings } from "@/src/types";
import { AnimatedPromoBanner } from "@/src/components/checkout-payment/checkout/AnimatedPromoBanner";
import PaymentMethodOptions, {
  PaymentOption,
} from "@/src/components/checkout-payment/checkout/PaymentMethodOptions";

// All payment types the app knows. Which ones show is decided by the active methods in Firestore.
const PAYMENT_METHOD_TYPES: { type: PaymentMethodType; label: string }[] = [
  { type: "cash_on_delivery", label: "Cash on Delivery" },
  { type: "jazzcash", label: "JazzCash" },
  { type: "easypaisa", label: "Easypaisa" },
  { type: "bank_transfer", label: "Bank Transfer" },
  { type: "pos", label: "Pay by Card on Delivery (POS)" },
];

export default function CheckoutScreen() {
  const {
    existingOrderId: existingOrderIdParam,
    deliveryAddress: deliveryAddressParam,
    deliveryAreaId: deliveryAreaIdParam,
    deliveryAreaName: deliveryAreaNameParam,
    paymentMethodType: paymentMethodTypeParam,
    paymentMethodId: paymentMethodIdParam,
    deliverySlotDate,
    deliverySlotId,
    deliverySlotName,
    deliverySlotStartTime,
    deliverySlotEndTime,
    deliverySlotStartTimestamp,
    deliverySlotExpressDurationMinutes,
  } = useLocalSearchParams<{
    existingOrderId?: string;
    deliveryAddress?: string;
    deliveryAreaId?: string;
    deliveryAreaName?: string;
    paymentMethodType?: string;
    paymentMethodId?: string;
    deliverySlotDate?: string;
    deliverySlotId?: string;
    deliverySlotName?: string;
    deliverySlotStartTime?: string;
    deliverySlotEndTime?: string;
    deliverySlotStartTimestamp?: string;
    deliverySlotExpressDurationMinutes?: string;
  }>();

  const { user } = useAuth();
  const [address, setAddress] = useState(deliveryAddressParam || user?.address || "");
  const [showAddressError, setShowAddressError] = useState(false);

  // Delivery area (B-072): picked from the city's list; the check is off when the city has no active area
  const [area, setArea] = useState<OrderDeliveryArea | null>(
    deliveryAreaIdParam && deliveryAreaNameParam
      ? { id: deliveryAreaIdParam, name: deliveryAreaNameParam }
      : user?.addressArea ?? null
  );
  const [areaNotListed, setAreaNotListed] = useState(false);
  // Set when the customer pressed the button without choosing an area (red outline + message)
  const [showAreaRequired, setShowAreaRequired] = useState(false);
  const [toast, setToast] = useState<TopToastMessage | null>(null);
  const hideToast = useCallback(() => setToast(null), []);
  const scrollRef = useRef<ScrollView>(null);
  const {
    data: areaCheck,
    isLoading: loadingAreas,
    isError: areasFailed,
    refetch: refetchAreas,
  } = useDeliveryAreas();
  // Off when a super-admin switched the check off, or when no area is active (the list is then empty)
  const deliveryAreas = areaCheck?.enabled ? areaCheck.areas : undefined;
  const areaCheckOn = (deliveryAreas?.length ?? 0) > 0;
  // A failed or unfinished list read blocks the order: the check is never skipped by accident
  const isAreaValid = !loadingAreas && !areasFailed && (!areaCheckOn || (!!area && !areaNotListed));
  // The order carries the area only when the check is on
  const orderArea = areaCheckOn && area && !areaNotListed ? area : undefined;

  // Coupon the customer applied on this screen (B-063)
  const [coupon, setCoupon] = useState<ResolvedCoupon | null>(null);

  // Two-tier selection: type first, then specific account for bank_transfer
  const [selectedMethodType, setSelectedMethodType] = useState<PaymentMethodType | "">(
    (paymentMethodTypeParam as PaymentMethodType) || ""
  );
  const [selectedBankMethodId, setSelectedBankMethodId] = useState<string>(
    paymentMethodIdParam || ""
  );

  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showLeaveWarning, setShowLeaveWarning] = useState(false);
  const [error, setError] = useState("");
  const [cartCleared, setCartCleared] = useState(false);
  const [existingOrderId, setExistingOrderId] = useState<string | null>(
    existingOrderIdParam || null
  );

  // Delivery slot state & conflict modal
  const [currentSlot, setCurrentSlot] = useState<SlotInfo | null>(() => {
    if (deliverySlotDate) {
      return {
        date: deliverySlotDate,
        id: deliverySlotId as string,
        name: deliverySlotName as string,
        startTime: deliverySlotStartTime as string,
        endTime: deliverySlotEndTime as string,
        slotStartTimestamp: deliverySlotStartTimestamp ? parseInt(deliverySlotStartTimestamp as string) : undefined,
        expressDurationMinutes: deliverySlotExpressDurationMinutes ? parseInt(deliverySlotExpressDurationMinutes as string) : undefined,
      };
    }
    return null;
  });
  const [slotModalVisible, setSlotModalVisible] = useState(false);
  const [slotConflictReason, setSlotConflictReason] = useState("");
  const [proposedSlot, setProposedSlot] = useState<SlotInfo | null>(null);

  // Hooks
  const { data: paymentMethods, isLoading: loadingPaymentMethods } = useGetAllPaymentMethods();
  const { cart, loading: loadingCart } = useCart();
  const { showModal } = useModal();
  const placeOrderMutation = usePlaceOrder();
  const updateOrderMutation = useUpdateOrderDetails();
  const clearCartMutation = useClearCart();

  const orderSettings = queryClient.getQueryData<OrderSettings>(
    queryKeys.settings.byDomain("order")
  );
  const onlineDiscountPercentage = orderSettings?.onlinePaymentDiscountPercentage || 0;

  // Address validation
  const MIN_ADDRESS_LENGTH = CONSTANTS.checkout.addressMinLength;
  const isAddressValid = address.trim().length >= MIN_ADDRESS_LENGTH;
  const remainingChars = MIN_ADDRESS_LENGTH - address.trim().length;

  // Dynamically compute active payment method types from Firestore paymentMethods
  const availablePaymentMethodTypes = useMemo(() => {
    if (!paymentMethods || paymentMethods.length === 0) return [];

    const activeTypes = new Set(
      paymentMethods
        .filter((m: PaymentMethod) => m.isActive)
        .map((m: PaymentMethod) => m.type)
    );

    return PAYMENT_METHOD_TYPES.filter((item) => activeTypes.has(item.type));
  }, [paymentMethods]);

  // What the customer sees, in this order: Cash on Delivery, JazzCash (Easypaisa is chosen inside it),
  // Bank Transfer, POS last. With only one wallet active, it shows as a normal button.
  const paymentOptions = useMemo<PaymentOption[]>(() => {
    const find = (type: PaymentMethodType) =>
      availablePaymentMethodTypes.find((item) => item.type === type);
    const cod = find("cash_on_delivery");
    const jazzcash = find("jazzcash");
    const easypaisa = find("easypaisa");
    const bank = find("bank_transfer");
    const pos = find("pos");

    const options: PaymentOption[] = [];
    if (cod) options.push(cod);
    if (jazzcash && easypaisa) {
      options.push({ type: "jazzcash", label: "JazzCash", children: [jazzcash, easypaisa] });
    } else if (jazzcash || easypaisa) {
      options.push((jazzcash || easypaisa) as PaymentOption);
    }
    if (bank) options.push(bank);
    if (pos) options.push(pos);
    return options;
  }, [availablePaymentMethodTypes]);


  // A remembered area that is no longer on the active list (switched off or deleted) must be picked again
  useEffect(() => {
    if (deliveryAreas && area && !deliveryAreas.some((a) => a.id === area.id)) {
      setArea(null);
    }
  }, [deliveryAreas, area]);

  // Clean up selectedMethodType if it is no longer available/active
  useEffect(() => {
    if (paymentMethods && availablePaymentMethodTypes.length > 0) {
      if (
        selectedMethodType &&
        !availablePaymentMethodTypes.some((t) => t.type === selectedMethodType)
      ) {
        setSelectedMethodType("");
        setSelectedBankMethodId("");
      }
    }
  }, [paymentMethods, availablePaymentMethodTypes, selectedMethodType]);

  // Bank transfer accounts (sorted by displayOrder ascending)
  const bankAccounts = useMemo(() => {
    if (!paymentMethods) return [];
    return paymentMethods
      .filter((m: PaymentMethod) => m.type === "bank_transfer" && m.isActive)
      .sort((a: PaymentMethod, b: PaymentMethod) => a.displayOrder - b.displayOrder);
  }, [paymentMethods]);

  // Resolve the final PaymentMethod object from the two-tier selection
  const selectedPaymentMethod = useMemo<PaymentMethod | null>(() => {
    if (!paymentMethods || !selectedMethodType) return null;

    if (selectedMethodType === "bank_transfer") {
      // Must have a specific bank account selected
      if (!selectedBankMethodId) return null;
      return paymentMethods.find((m: PaymentMethod) => m.id === selectedBankMethodId) || null;
    }

    // jazzcash, easypaisa or pos: auto-pick first active by displayOrder
    return (
      paymentMethods
        .filter((m: PaymentMethod) => m.type === selectedMethodType && m.isActive)
        .sort((a: PaymentMethod, b: PaymentMethod) => a.displayOrder - b.displayOrder)[0] || null
    );
  }, [paymentMethods, selectedMethodType, selectedBankMethodId]);

  // Cash on Delivery and POS are both paid at the door: no payment proof screen
  const isPayAtDoorSelected = isPayAtDoor(selectedMethodType);
  const isBankTransfer = selectedMethodType === "bank_transfer";

  // Is the overall selection complete?
  const isPaymentSelected = useMemo(() => {
    if (!selectedMethodType) return false;
    if (isBankTransfer) return !!selectedBankMethodId;
    return true;
  }, [selectedMethodType, isBankTransfer, selectedBankMethodId]);

  // Button text
  const buttonText = useMemo(() => {
    if (placeOrderMutation.isPending || updateOrderMutation.isPending) return "Processing...";
    if (existingOrderId && isPayAtDoorSelected) return "Place Order";
    if (existingOrderId) return "Update & Continue";
    return isPayAtDoorSelected ? "Place Order" : "Finalize Order";
  }, [isPayAtDoorSelected, placeOrderMutation.isPending, updateOrderMutation.isPending, existingOrderId]);

  // The coupon is measured on the items after product and order discounts (same figure as the online discount)
  const couponMinimumError = useMemo(() => {
    if (!coupon || !cart) return null;
    const orderSubTotal = (cart.itemsSubtotal || 0) - (cart.appliedOrderDiscount?.amount || 0);
    return getCouponMinimumError(orderSubTotal, coupon.coupon);
  }, [coupon, cart]);

  // Is proceed disabled? Missing fields do NOT disable it: the button stays green and pressing it shows
  // what is missing (the area, the address or the payment method), so the customer is never left
  // guessing why nothing happens.
  const isProceedDisabled = useMemo(() => {
    return (
      !cart ||
      cart.items.length === 0 ||
      !!couponMinimumError ||
      placeOrderMutation.isPending ||
      updateOrderMutation.isPending
    );
  }, [cart, couponMinimumError, placeOrderMutation.isPending, updateOrderMutation.isPending]);

  const displayItems = useMemo<DisplayItem[]>(() => {
    if (!cart?.items) return [];
    return cart.items.map(item => {
      const isDiscounted = item.discountPercentage > 0;
      const finalPrice = isDiscounted ? item.discountedUnitPrice : item.unitPrice;
      return {
        id: item.productId,
        name: item.productName,
        quantity: item.quantity,
        unitPrice: finalPrice,
        totalPrice: finalPrice * item.quantity,
        imageUrl: item.imageUrl,
        originalPrice: isDiscounted ? item.unitPrice : undefined,
        discountPercentage: isDiscounted ? item.discountPercentage : undefined,
      };
    });
  }, [cart?.items]);

  // Handle successful COD order placement (new order)
  useEffect(() => {
    if (placeOrderMutation.isSuccess && !cartCleared && isPayAtDoorSelected) {
      clearCartMutation.mutate();
      setCartCleared(true);
      showModal("order-success", <OrderSuccessModal />);
    }
  }, [placeOrderMutation.isSuccess, cartCleared, isPayAtDoorSelected, clearCartMutation, showModal]);

  // Handle successful new online order — navigate to payments screen
  useEffect(() => {
    if (placeOrderMutation.isSuccess && !isPayAtDoorSelected && placeOrderMutation.data) {
      const orderId = placeOrderMutation.data;
      setExistingOrderId(orderId);
      router.replace({
        pathname: "/payments",
        params: {
          orderId,
          paymentMethodId: selectedPaymentMethod?.id || "",
          deliveryAddress: address,
          deliveryAreaId: orderArea?.id || "",
          deliveryAreaName: orderArea?.name || "",
          deliverySlotId: currentSlot?.id || "",
        },
      });
    }
  }, [placeOrderMutation.isSuccess, isPayAtDoorSelected, placeOrderMutation.data, currentSlot, selectedPaymentMethod?.id, address, orderArea]);

  // Handle successful order update
  useEffect(() => {
    if (!updateOrderMutation.isSuccess || !existingOrderId) return;

    if (isPayAtDoorSelected) {
      // COD update: clear cart and show success (order already in DB, no proof needed)
      if (!cartCleared) {
        clearCartMutation.mutate();
        setCartCleared(true);
        showModal("order-success", <OrderSuccessModal />);
      }
    } else {
      // Online update: navigate to payments screen for proof upload
      router.replace({
        pathname: "/payments",
        params: {
          orderId: existingOrderId,
          paymentMethodId: selectedPaymentMethod?.id || "",
          deliveryAddress: address,
          deliveryAreaId: orderArea?.id || "",
          deliveryAreaName: orderArea?.name || "",
          deliverySlotId: currentSlot?.id || "",
        },
      });
    }
  }, [updateOrderMutation.isSuccess, currentSlot, existingOrderId, isPayAtDoorSelected, cartCleared, clearCartMutation, showModal, selectedPaymentMethod?.id, address, orderArea]);

  // Intercept hardware back button when an order has been created
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (existingOrderId) {
        setShowLeaveWarning(true);
        return true; // prevent default back behavior
      }
      return false; // allow default back behavior
    });
    return () => subscription.remove();
  }, [existingOrderId]);

  // Handle errors & slot conflicts
  useEffect(() => {
    if (placeOrderMutation.isError) {
      const msg = placeOrderMutation.error?.message || "Failed to place order.";
      const isSlotError =
        msg.includes("slot") ||
        msg.includes("cutoff") ||
        msg.includes("fully booked") ||
        msg.includes("no longer available");

      if (isSlotError) {
        setSlotConflictReason(msg);
        deliverySlotService
          .getNextDays(5)
          .then((days) => {
            for (const day of days) {
              for (const slot of day.slots) {
                if (slot.currentOrders < slot.limit) {
                  setProposedSlot({
                    date: day.date,
                    id: slot.id,
                    name: slot.name,
                    startTime: slot.startTime,
                    endTime: slot.endTime,
                  });
                  setSlotModalVisible(true);
                  return;
                }
              }
            }
            setProposedSlot({
              date: "fast",
              id: "fast-delivery",
              name: "Express Delivery",
              startTime: "Now",
              endTime: "+60m",
            });
            setSlotModalVisible(true);
          })
          .catch(() => {
            setError(msg);
          });
      } else {
        setError(msg);
      }
    }
  }, [placeOrderMutation.isError, placeOrderMutation.error?.message]);

  useEffect(() => {
    if (updateOrderMutation.isError) {
      setError(updateOrderMutation.error?.message || "Failed to update order.");
    }
  }, [updateOrderMutation.isError, updateOrderMutation.error?.message]);

  const handleAcceptProposedSlot = useCallback(
    (newSlot: SlotInfo) => {
      setCurrentSlot(newSlot);
      setSlotModalVisible(false);

      if (!selectedPaymentMethod || !cart || !user) return;
      placeOrderMutation.mutate({
        customerId: user.uid,
        customerName: user.displayName || "",
        customerPhone: user.phoneNumber || "",
        source: "mobile",
        items: cart.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
        })),
        paymentMethod: selectedPaymentMethod,
        deliveryAddress: address,
        deliveryArea: orderArea,
        deliverySlot: newSlot,
        couponCode: coupon?.coupon.code,
      });
    },
    [selectedPaymentMethod, cart, user, address, orderArea, placeOrderMutation, coupon]
  );

  // When user changes type, clear the bank sub-selection
  const handleSelectType = useCallback((type: PaymentMethodType) => {
    setSelectedMethodType(type);
    if (type !== "bank_transfer") {
      setSelectedBankMethodId("");
    }
  }, []);

  // Create or update order
  const executeOrder = useCallback(() => {
    if (!selectedPaymentMethod || !cart || !user) return;

    if (existingOrderId) {
      // Remove any undefined values from paymentMethod since Firestore throws errors for undefined
      const cleanPaymentMethod = JSON.parse(JSON.stringify(selectedPaymentMethod));

      updateOrderMutation.mutate({
        orderId: existingOrderId,
        updates: {
          deliveryAddress: address,
          deliveryArea: orderArea,
          paymentMethod: cleanPaymentMethod,
        },
      });
    } else {
      placeOrderMutation.mutate({
        customerId: user.uid,
        customerName: user.displayName || "",
        customerPhone: user.phoneNumber || "",
        source: "mobile",
        items: cart.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
        })),
        paymentMethod: selectedPaymentMethod,
        deliveryAddress: address,
        deliveryArea: orderArea,
        deliverySlot: currentSlot ? {
          date: currentSlot.date,
          id: currentSlot.id,
          name: currentSlot.name,
          startTime: currentSlot.startTime,
          endTime: currentSlot.endTime,
          slotStartTimestamp: currentSlot.slotStartTimestamp,
          expressDurationMinutes: currentSlot.expressDurationMinutes,
        } : undefined,
        couponCode: coupon?.coupon.code,
      });
    }
  }, [selectedPaymentMethod, cart, user, address, orderArea, existingOrderId, currentSlot, placeOrderMutation, updateOrderMutation, coupon]);

  const handleProceed = useCallback(() => {
    if (!isAreaValid) {
      // The area field is the first one on the screen: bring it into view, outline it and say why
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      if (!areasFailed && !areaNotListed && !loadingAreas) setShowAreaRequired(true);
      setToast({
        id: Date.now(),
        message: loadingAreas
          ? "Loading the delivery areas, please wait a moment."
          : areasFailed
            ? "We could not load the delivery areas. Please check your internet connection and tap Retry."
            : areaNotListed
              ? "Sorry, we are not available in your area yet. You can only order from the areas in our list."
              : "Please select your delivery area to place your order.",
      });
      return;
    }
    if (!isAddressValid) {
      setShowAddressError(true);
      return;
    }
    if (!isPaymentSelected) {
      setError("Please select a payment method.");
      return;
    }
    if (isPayAtDoorSelected) {
      // Cash on Delivery and POS always show the confirmation modal (both new and existing order)
      setShowConfirmModal(true);
    } else {
      // Online payment: create or update order directly
      executeOrder();
    }
  }, [isAreaValid, areasFailed, areaNotListed, loadingAreas, isAddressValid, isPaymentSelected, isPayAtDoorSelected, executeOrder]);

  if (loadingPaymentMethods || loadingCart) {
    return (
      <View style={styles.mainContainer}>
        <GeneralTopBar text="Checkout" />
        <View style={styles.centeringContainer}>
          <Loading text="Loading..." />
        </View>
      </View>
    );
  }

  return (
    <>
      <View style={styles.mainContainer}>
        <GeneralTopBar
          text="Checkout"
          onBackPress={existingOrderId ? () => setShowLeaveWarning(true) : undefined}
        />
        <TopToast toast={toast} onHide={hideToast} />
        <ScrollView
          ref={scrollRef}
          style={styles.container}
          contentContainerStyle={styles.contentContainer}>
          <Text style={styles.infoText}>
            Add your delivery address and select a payment method to proceed
          </Text>

          {/* Delivery area (B-072): nothing is shown when the city has no active area */}
          {loadingAreas ? (
            <DeliveryAreaLoading />
          ) : areasFailed ? (
            <DeliveryAreaError onRetry={() => refetchAreas()} />
          ) : areaCheckOn ? (
            <DeliveryAreaPicker
              areas={deliveryAreas ?? []}
              selected={area}
              notListed={areaNotListed}
              onSelect={(a) => {
                setArea(a);
                setAreaNotListed(false);
                setShowAreaRequired(false);
              }}
              onNotListed={() => {
                setAreaNotListed(true);
                setShowAreaRequired(false);
              }}
              showRequiredError={showAreaRequired}
            />
          ) : null}

          <AddressInfoSection
            address={address}
            onAddressChange={setAddress}
            isValid={isAddressValid}
            remainingChars={remainingChars}
          />

          {/* Payment Method Type Dropdown */}
          <View style={styles.paymentSection}>
            <AnimatedPromoBanner
              onlineDiscountPercentage={onlineDiscountPercentage}
              isSelectedOnline={!!selectedMethodType && !isPayAtDoorSelected}
            />
            <Text style={styles.inputLabel}>Payment Method</Text>
            <PaymentMethodOptions
              options={paymentOptions}
              selectedType={selectedMethodType}
              onSelectType={handleSelectType}
              bankAccounts={bankAccounts}
              selectedBankId={selectedBankMethodId}
              onSelectBank={setSelectedBankMethodId}
            />
          </View>

          {/* Expected Delivery Time Summary */}
          <ExpectedDeliveryTimeSection slot={currentSlot} />
          <OrderItemsList items={displayItems} />
          {/* A coupon is applied when the order is placed; an order that already exists keeps what it was placed with */}
          {!existingOrderId && (
            <CouponSection coupon={coupon} onChange={setCoupon} minimumError={couponMinimumError} />
          )}
          <BillingDetailsSection
            isOnlinePayment={!!selectedMethodType && !isPayAtDoorSelected}
            isExpress={currentSlot?.id === "fast-delivery"}
            coupon={existingOrderId ? null : coupon}
          />
        </ScrollView>

        <ScreenFooter>
          <PrimaryButton
            label={buttonText}
            onPress={handleProceed}
            disabled={isProceedDisabled}
          />
        </ScreenFooter>
      </View>

      {/* COD Confirmation Modal */}
      <ConfirmationModal
        visible={showConfirmModal}
        title="Confirm Order"
        message={`Are you sure you want to place this order with ${
          selectedMethodType === "pos" ? "Pay by Card on Delivery (POS)" : "Cash on Delivery"
        }?`}
        confirmText="Place Order"
        cancelText="Cancel"
        onConfirm={() => {
          setShowConfirmModal(false);
          executeOrder();
        }}
        onCancel={() => setShowConfirmModal(false)}
      />

      {/* Loading modal while the order is being sent */}
      <PlacingOrderModal
        visible={placeOrderMutation.isPending || updateOrderMutation.isPending}
        title={existingOrderId ? "Updating your order..." : "Placing your order..."}
      />

      {/* Leave Warning Modal (checkout → cart when order exists) */}
      <ConfirmationModal
        visible={showLeaveWarning}
        title="Leave Checkout?"
        message="Your order has been placed but payment proof has not been uploaded yet. The order will stay pending. Are you sure you want to leave?"
        confirmText="Leave"
        cancelText="Stay"
        variant="warning"
        onConfirm={() => {
          setShowLeaveWarning(false);
          clearCartMutation.mutate();
          setExistingOrderId(null);
          setAddress("");
          setArea(null);
          setAreaNotListed(false);
          setSelectedMethodType("");
          setSelectedBankMethodId("");
          setError("");
          // Clear the navigation stack so user cannot back-navigate into the abandoned checkout
          router.dismissAll();
          router.replace("/");
        }}
        onCancel={() => setShowLeaveWarning(false)}
      />

      {/* Address Error Banner */}
      {showAddressError && (
        <ErrorBanner
          title="Address Required"
          message={`Please enter a valid delivery address(minimum ${MIN_ADDRESS_LENGTH} characters).You need ${remainingChars} more character${remainingChars !== 1 ? 's' : ''}.`}
          onDismiss={() => setShowAddressError(false)}
        />
      )}

      {/* General Error Banner */}
      {error && (
        <ErrorBanner
          title="Error"
          message={error}
          onDismiss={() => setError("")}
        />
      )}

      {/* Slot Unavailable Warning Modal */}
      <SlotUnavailableModal
        visible={slotModalVisible}
        reason={slotConflictReason}
        proposedSlot={proposedSlot}
        onAcceptProposed={handleAcceptProposedSlot}
        onCancel={() => setSlotModalVisible(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  mainContainer: {
    flex: 1,
    backgroundColor: "#fff",
  },
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingHorizontal: 20,
    paddingVertical: 20,
  },
  centeringContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  infoText: {
    fontFamily: theme.fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    color: "#fff",
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  paymentSection: {
    marginTop: 12,
    gap: 8,
  },
  inputLabel: {
    fontSize: 12,
    fontFamily: theme.fonts.medium,
    color: theme.colors.text,
  },
});
