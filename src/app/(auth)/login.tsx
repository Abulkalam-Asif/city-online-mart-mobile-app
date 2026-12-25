import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import React, { useState } from "react";
import { theme } from "@/src/constants/theme";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import LoginContentBg from "@/src/components/auth/login/LoginContentBg";
import { useSendOTP, useSignInWithoutOTP } from "@/src/hooks/useAuthUser";
import { useAuthSettings } from "@/src/hooks/useSettings";
import { FontAwesome6 } from "@expo/vector-icons";
import ErrorBanner from "@/src/components/common/ErrorBanner";
import { getFriendlyErrorMessage } from "@/src/utils/errorUtils";
import { referralService } from "@/src/services";
import { isValidReferralCode, normalizeReferralCode } from "@/src/services/ReferralService";

const LoginScreen = () => {
  const router = useRouter();
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const [phoneNumber, setPhoneNumber] = useState("");
  const [referralCode, setReferralCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorTitle, setErrorTitle] = useState<string>("Login Failed");

  const { data: authSettings, isLoading: settingsLoading, refetch: refetchAuthSettings } = useAuthSettings();

  // Default to secure state (OTP required) if settings are missing/loading
  const requireOTP = authSettings?.requireOTP ?? true;

  const sendOTPMutation = useSendOTP();
  const signInWithoutOTPMutation = useSignInWithoutOTP();

  const handleSendOTP = async () => {
    if (loading || settingsLoading) return;

    if (!/^03\d{9}$/.test(phoneNumber)) {
      setErrorTitle("Invalid Number");
      setErrorMessage(
        "Please enter your 11-digit mobile number, starting with 03 (for example 03001234567)."
      );
      return;
    }

    const code = normalizeReferralCode(referralCode);
    if (code && !isValidReferralCode(code)) {
      setErrorTitle("Invalid Referral Code");
      setErrorMessage("The referral code should be letters and numbers only (for example K7M2QX). Clear the box if you do not have one.");
      return;
    }

    setLoading(true);
    try {
      // Kept on the phone until the account exists; it is linked right after the first sign-in
      if (code) await referralService.setPendingCode(code);
      else await referralService.clearPendingCode();

      if (requireOTP) {
        await sendOTPMutation.mutateAsync(phoneNumber);

        // Navigate to OTP screen with verification ID and phone
        router.push({
          pathname: "/verify-otp",
          params: { phoneNumber, ...(redirect ? { redirect } : {}) },
        });
      } else {
        await signInWithoutOTPMutation.mutateAsync(phoneNumber);
        // Go back to where the customer came from (e.g. the cart), otherwise home
        router.replace((redirect ?? "/home") as any);
      }
    } catch (error: any) {
      // The OTP switch was turned on after the app read it: read it again, so the button becomes "Send OTP"
      if (error?.code === "failed-precondition") refetchAuthSettings();
      setErrorTitle("Login Failed");
      setErrorMessage(
        getFriendlyErrorMessage(error, "Unable to sign in. Please try again.")
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.containerContent}
      keyboardShouldPersistTaps="handled">

      <View style={styles.header}>
        <Pressable
          style={({ pressed }) => [styles.icon, pressed && styles.iconPressed]}
          onPress={() => router.back()}>
          <FontAwesome6 name="chevron-left" size={24} color={"white"} />
        </Pressable>
      </View>

      <View style={styles.headerContainer}>
        <Image
          source={require("@/src/assets/logo.png")}
          style={styles.logoImage}
        />
      </View>

      <View style={styles.mainContent}>
        <LoginContentBg />
        <View style={styles.welcomeContainer}>
          <Text style={styles.welcomeTitleText}>
            Welcome to City Online Mart
          </Text>
          <Text style={styles.welcomeSubtitle}>Login or Create Account</Text>
        </View>

        {/* Form Section */}
        <View style={styles.formContainer}>
          {/* Phone Number Input */}
          <View style={styles.inputContainer}>
            <Text style={styles.inputLabel}>Enter your Mobile Number</Text>
            <TextInput
              style={styles.textInput}
              placeholder="03000000000"
              value={phoneNumber}
              onChangeText={(text) => setPhoneNumber(text.replace(/[^0-9]/g, ""))}
              keyboardType="number-pad"
              maxLength={11}
              returnKeyType="done"
              onSubmitEditing={handleSendOTP}
              autoComplete="tel"
              textContentType="telephoneNumber"
              placeholderTextColor={theme.colors.placeholder}
              editable={!loading}
            />
          </View>

          {/* Referral code (optional) */}
          <View style={styles.inputContainer}>
            <Text style={styles.inputLabel}>Referral code (optional)</Text>
            <TextInput
              style={styles.textInput}
              placeholder="Got a code from a friend?"
              value={referralCode}
              onChangeText={(text) => setReferralCode(text.replace(/[^A-Za-z0-9]/g, "").toUpperCase())}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={12}
              returnKeyType="done"
              placeholderTextColor={theme.colors.placeholder}
              editable={!loading}
            />
          </View>

          {/* Send Button */}
          <Pressable
            style={({ pressed }) => [
              styles.sendOTPButton,
              (pressed || loading) && styles.sendOTPButtonPressed,
              loading && { backgroundColor: theme.colors.text_secondary },
            ]}
            onPress={handleSendOTP}
            disabled={loading || settingsLoading}>
            {loading || settingsLoading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.sendOTPButtonText}>
                {requireOTP ? "Send OTP" : "Login"}
              </Text>
            )}
          </Pressable>
        </View>
      </View>

      {errorMessage && (
        <ErrorBanner
          title={errorTitle}
          message={errorMessage}
          buttonText="OK"
          onDismiss={() => setErrorMessage(null)}
        />
      )}
    </ScrollView>
  );
};

export default LoginScreen;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.primary,
  },
  containerContent: {
    flexGrow: 1,
  },
  header: {
    paddingTop: 50,
    paddingHorizontal: 16,
  },
  icon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: "center",
    alignItems: "center",
  },
  iconPressed: {
    backgroundColor: "rgba(255, 255, 255, 0.1)",
  },
  headerContainer: {
    alignItems: "center",
    paddingVertical: 40,
  },
  logoImage: {
    width: 200,
    height: 75,
    borderRadius: 16,
  },

  mainContent: {
    flex: 1,
    position: "relative",
  },
  welcomeContainer: {
    paddingTop: 40,
    paddingBottom: 30,
    paddingHorizontal: 20,
  },
  welcomeTitleText: {
    fontSize: 18,
    fontFamily: theme.fonts.semibold,
    color: theme.colors.primary,
    textAlign: "center",
    marginBottom: 8,
  },
  welcomeSubtitle: {
    fontSize: 12,
    fontFamily: theme.fonts.medium,
    color: theme.colors.text,
    textAlign: "center",
  },
  formContainer: {
    paddingHorizontal: 20,
    gap: 24,
  },
  inputContainer: {
    gap: 8,
  },
  inputLabel: {
    fontSize: 12,
    fontFamily: theme.fonts.medium,
    color: theme.colors.text_secondary,
  },
  textInput: {
    borderWidth: 1,
    borderColor: theme.colors.background,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: theme.fonts.regular,
    color: theme.colors.text,
  },
  sendOTPButton: {
    backgroundColor: theme.colors.primary,
    paddingVertical: 10,
    minHeight: 48, // keeps the height the same while the spinner shows
    borderRadius: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  sendOTPButtonPressed: {
    opacity: 0.8,
  },
  sendOTPButtonText: {
    fontSize: 16,
    fontFamily: theme.fonts.semibold,
    color: "#fff",
  },
});
