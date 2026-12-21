import { Platform } from 'react-native';
import { PaymentOrderResult } from '../models/payment';

export interface RazorpayCheckoutSuccessResult {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

function loadRazorpayScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay Web Checkout is only supported in web runtime'));
  }
  if ((window as any).Razorpay) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const existing = document.querySelector(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () =>
        reject(new Error('Could not load Razorpay checkout script')),
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Razorpay checkout.js'));
    document.body.appendChild(script);
  });
}

export async function openRazorpayCheckout(
  order: PaymentOrderResult,
  userDetails?: { name?: string; email?: string; contact?: string },
): Promise<RazorpayCheckoutSuccessResult> {
  const key = order.keyId || process.env.EXPO_PUBLIC_RAZORPAY_KEY_ID;
  if (!key) {
    throw new Error('Razorpay Key ID is missing.');
  }

  if (!order.orderId) {
    throw new Error('Razorpay Order ID is missing.');
  }

  const amount = Math.round(order.amount * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Invalid payment amount.');
  const options = {
    key,
    amount,
    currency: order.currency || 'INR',
    name: 'RJ09 Sewa',
    description: 'Order payment',
    order_id: order.orderId,
    prefill: userDetails || {},
    theme: { color: '#FF6B35' },
  };
  const validate = (response: RazorpayCheckoutSuccessResult) => {
    if (
      !response?.razorpay_payment_id ||
      !response.razorpay_signature ||
      response.razorpay_order_id !== order.orderId
    ) {
      throw new Error('Payment could not be confirmed. Check order status before retrying.');
    }
    return response;
  };

  if (Platform.OS !== 'web') {
    const native = require('react-native-razorpay').default;
    try {
      return validate(await native.open(options));
    } catch (error: any) {
      if (error instanceof Error) throw error;
      throw new Error(error?.description || 'Checkout closed. Check order status before retrying.');
    }
  }

  await loadRazorpayScript();
  const Razorpay = (window as any).Razorpay;
  if (!Razorpay) {
    throw new Error('Razorpay SDK failed to initialize');
  }

  return new Promise((resolve, reject) => {
    const webOptions = {
      ...options,
      handler: (response: RazorpayCheckoutSuccessResult) => {
        try {
          resolve(validate(response));
        } catch (error) {
          reject(error);
        }
      },
      modal: { ondismiss: () => reject(new Error('Payment modal closed by user')) },
    };

    const rzp = new Razorpay(webOptions);

    rzp.on('payment.failed', function (response: any) {
      const desc = response?.error?.description || response?.error?.reason || 'Payment failed';
      reject(new Error(`Razorpay payment failed: ${desc}`));
    });

    rzp.open();
  });
}
