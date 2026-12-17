using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Razorpay.Api;
using SuperApp.API.Data;
using SuperApp.API.Models;

namespace SuperApp.API.Services;

public class RazorpayPaymentService : IPaymentService
{
    private readonly AppDbContext _db;
    private readonly ILogger<RazorpayPaymentService> _logger;
    private readonly string _key;
    private readonly string _secret;

    public RazorpayPaymentService(
        AppDbContext db,
        IConfiguration configuration,
        ILogger<RazorpayPaymentService> logger)
    {
        _db = db;
        _logger = logger;

        var settings = PaymentSettings.Read(configuration);
        _key = settings.Key;
        _secret = settings.Secret;
    }

    public async Task<PaymentOrderResult> CreatePaymentOrderAsync(
        decimal amount, string currency, string receiptId, string module, long userId)
    {
        if (string.IsNullOrWhiteSpace(_key) || string.IsNullOrWhiteSpace(_secret))
        {
            return new PaymentOrderResult
            {
                Success = false,
                Amount = amount,
                Currency = currency,
                ErrorMessage = "Razorpay key/secret missing. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET."
            };
        }

        // Razorpay expects amount in the smallest currency unit (paise for INR). Minimum 100 paise (₹1.00).
        var amountInPaise = (long)Math.Round(amount * 100m, MidpointRounding.AwayFromZero);
        if (amountInPaise < 100)
        {
            return new PaymentOrderResult
            {
                Success = false,
                Amount = amount,
                Currency = currency,
                ErrorMessage = "Razorpay requires an amount of at least ₹1.00 (100 paise)."
            };
        }

        var normalizedCurrency = string.IsNullOrWhiteSpace(currency) ? "INR" : currency.ToUpperInvariant();
        var normalizedReceipt = string.IsNullOrWhiteSpace(receiptId) ? $"rcpt_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}" : receiptId;
        if (normalizedReceipt.Length > 40)
        {
            normalizedReceipt = normalizedReceipt[..40];
        }

        string razorpayOrderId;
        try
        {
            var client = new RazorpayClient(_key, _secret);
            var options = new Dictionary<string, object>
            {
                { "amount", amountInPaise },
                { "currency", normalizedCurrency },
                { "receipt", normalizedReceipt },
                { "notes", new Dictionary<string, string>
                    {
                        { "module", module },
                        { "userId", userId.ToString(CultureInfo.InvariantCulture) },
                        { "receiptId", receiptId }
                    }
                }
            };

            var order = client.Order.Create(options);
            razorpayOrderId = order["id"]?.ToString() ?? string.Empty;

            if (string.IsNullOrWhiteSpace(razorpayOrderId))
            {
                return new PaymentOrderResult
                {
                    Success = false,
                    Amount = amount,
                    Currency = normalizedCurrency,
                    ErrorMessage = "Razorpay failed to return order id."
                };
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Razorpay CreateOrder failed for userId {UserId}, amount {Amount}", userId, amount);
            return new PaymentOrderResult
            {
                Success = false,
                Amount = amount,
                Currency = normalizedCurrency,
                ErrorMessage = $"Razorpay order creation failed: {ex.Message}"
            };
        }

        var normalizedModule = module.ToUpperInvariant() switch
        {
            "FOOD" => "FOOD",
            "RIDE" => "RIDE",
            _ => module.ToUpperInvariant()
        };

        var payment = new SuperApp.API.Models.Payment
        {
            UserId = userId,
            Module = normalizedModule,
            OrderId = long.TryParse(receiptId, out var id) ? id : 0,
            Amount = amount,
            PaymentMethod = "RAZORPAY",
            TransactionId = razorpayOrderId,
            Status = "PENDING",
            CreatedAt = DateTime.UtcNow
        };
        _db.Payments.Add(payment);
        await _db.SaveChangesAsync();

        return new PaymentOrderResult
        {
            Success = true,
            OrderId = razorpayOrderId,
            TransactionId = razorpayOrderId,
            Amount = amount,
            Currency = normalizedCurrency,
            KeyId = _key,
            AccessKey = razorpayOrderId,
            PayUrl = null,
            Env = _key.StartsWith("rzp_live", StringComparison.OrdinalIgnoreCase) ? "prod" : "test"
        };
    }

    public async Task<PaymentVerificationResult> VerifyPaymentAsync(
        string transactionId, string orderId, string paymentSignature)
    {
        // For Razorpay standard web checkout:
        // transactionId is razorpay_payment_id (e.g. pay_xxxxx) or orderId
        // orderId is razorpay_order_id (e.g. order_xxxxx)
        // paymentSignature is razorpay_signature
        var effectiveOrderId = !string.IsNullOrWhiteSpace(orderId) ? orderId : transactionId;

        var payment = await _db.Payments.FirstOrDefaultAsync(p =>
            p.TransactionId == effectiveOrderId);

        if (payment == null)
        {
            return new PaymentVerificationResult
            {
                IsVerified = false,
                TransactionId = transactionId,
                Status = "FAILED",
                Message = "Payment record not found"
            };
        }

        if (string.IsNullOrWhiteSpace(paymentSignature) || string.IsNullOrWhiteSpace(_secret))
        {
            return new PaymentVerificationResult
            {
                IsVerified = false,
                TransactionId = transactionId,
                Status = "FAILED",
                Message = "Missing signature or secret for verification"
            };
        }

        // Algorithm: HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
        var paymentId = transactionId;
        var rzpOrderId = !string.IsNullOrWhiteSpace(orderId) ? orderId : payment.TransactionId;

        var payload = $"{rzpOrderId}|{paymentId}";
        var isSignatureValid = VerifyHmacSha256(payload, paymentSignature, _secret);

        if (!isSignatureValid)
        {
            _logger.LogWarning("Razorpay signature verification failed for OrderId {OrderId}, PaymentId {PaymentId}", rzpOrderId, paymentId);
            // A bad client response cannot change a previously confirmed order.

            return new PaymentVerificationResult
            {
                IsVerified = false,
                TransactionId = paymentId,
                Status = "FAILED",
                Message = "Signature verification failed"
            };
        }

        // A valid checkout signature is not proof of capture. Verify the exact
        // payment against the gateway before settling the local order.
        try
        {
            if (payment.Status == "REFUNDED" || !paymentId.StartsWith("pay_", StringComparison.Ordinal))
                throw new InvalidOperationException("Payment is not payable.");
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
            client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue(
                "Basic", Convert.ToBase64String(Encoding.ASCII.GetBytes($"{_key}:{_secret}")));
            using var response = await client.GetAsync($"https://api.razorpay.com/v1/payments/{Uri.EscapeDataString(paymentId)}");
            response.EnsureSuccessStatusCode();
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var entity = doc.RootElement;
            if (entity.GetProperty("id").GetString() != paymentId ||
                entity.GetProperty("order_id").GetString() != rzpOrderId ||
                entity.GetProperty("status").GetString() != "captured" ||
                entity.GetProperty("currency").GetString() != "INR" ||
                entity.GetProperty("amount").GetInt64() != decimal.Round(payment.Amount * 100m))
                throw new InvalidOperationException("Capture does not match the payment order.");

            var now = DateTime.UtcNow;
            if (_db.Database.IsRelational())
            {
                var changed = await _db.Payments.Where(p => p.Id == payment.Id && p.Status != "REFUNDED")
                    .ExecuteUpdateAsync(set => set.SetProperty(p => p.Status, "PAID").SetProperty(p => p.UpdatedAt, now));
                if (changed == 0) throw new InvalidOperationException("Payment already refunded.");
                await _db.Entry(payment).ReloadAsync();
            }
            else
            {
                payment.Status = "PAID";
                payment.UpdatedAt = now;
                await _db.SaveChangesAsync();
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Payment capture verification failed for order {OrderId}", rzpOrderId);
            return new PaymentVerificationResult { IsVerified = false, TransactionId = paymentId,
                Status = "PENDING", Message = "Payment capture not confirmed yet. Check payment status before retrying." };
        }

        return new PaymentVerificationResult
        {
            IsVerified = true,
            TransactionId = paymentId,
            Status = "PAID",
            Message = "Payment verified successfully"
        };
    }

    public async Task<PaymentRefundResult> RefundPaymentAsync(string transactionId, decimal amount, string reason)
    {
        try
        {
            var targetPaymentId = transactionId;
            var amountInPaise = (long)Math.Round(amount * 100m, MidpointRounding.AwayFromZero);

            using var httpClient = new HttpClient();
            var authBytes = Encoding.ASCII.GetBytes($"{_key}:{_secret}");
            httpClient.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Basic", Convert.ToBase64String(authBytes));

            // If transactionId is an order ID (order_xxx), fetch the actual payment ID (pay_xxx) from Razorpay
            if (targetPaymentId.StartsWith("order_", StringComparison.OrdinalIgnoreCase))
            {
                var orderPaymentsRes = await httpClient.GetAsync($"https://api.razorpay.com/v1/orders/{targetPaymentId}/payments");
                if (orderPaymentsRes.IsSuccessStatusCode)
                {
                    var orderPaymentsJson = await orderPaymentsRes.Content.ReadAsStringAsync();
                    using var orderDoc = JsonDocument.Parse(orderPaymentsJson);
                    if (orderDoc.RootElement.TryGetProperty("items", out var items) && items.GetArrayLength() > 0)
                    {
                        var matches = items.EnumerateArray().Where(item =>
                            item.TryGetProperty("status", out var status) && status.GetString() == "captured" &&
                            item.TryGetProperty("amount", out var paid) && paid.TryGetInt64(out var paise) && paise == amountInPaise &&
                            item.TryGetProperty("currency", out var currency) && currency.GetString() == "INR").ToList();
                        if (matches.Count == 1 && matches[0].TryGetProperty("id", out var idProp))
                            targetPaymentId = idProp.GetString() ?? targetPaymentId;
                    }
                }
            }

            if (!targetPaymentId.StartsWith("pay_", StringComparison.Ordinal) || amountInPaise <= 0)
                return new PaymentRefundResult { Success = false, Amount = amount, ErrorMessage = "Captured payment requires reconciliation." };

            var payload = new
            {
                amount = amountInPaise,
                notes = new Dictionary<string, string> { { "reason", reason } }
            };

            var jsonContent = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json");
            var response = await httpClient.PostAsync($"https://api.razorpay.com/v1/payments/{targetPaymentId}/refund", jsonContent);
            var responseBody = await response.Content.ReadAsStringAsync();

            if (!response.IsSuccessStatusCode)
            {
                _logger.LogError("Razorpay refund HTTP {Code}", response.StatusCode);
                return new PaymentRefundResult
                {
                    Success = false,
                    Amount = amount,
                    ErrorMessage = responseBody
                };
            }

            using var refundDoc = JsonDocument.Parse(responseBody);
            var refundId = refundDoc.RootElement.TryGetProperty("id", out var rId) ? rId.GetString() ?? "" : "";

            return new PaymentRefundResult
            {
                Success = !string.IsNullOrWhiteSpace(refundId) &&
                    refundDoc.RootElement.TryGetProperty("status", out var refundStatus) && refundStatus.GetString() == "processed",
                RefundId = refundId,
                Amount = amount
            };
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Razorpay refund failed for transaction {TransactionId}", transactionId);
            return new PaymentRefundResult
            {
                Success = false,
                Amount = amount,
                ErrorMessage = ex.Message
            };
        }
    }

    public bool VerifyWebhookSignature(string payload, string signature, string secret)
    {
        if (string.IsNullOrWhiteSpace(payload) || string.IsNullOrWhiteSpace(signature) || string.IsNullOrWhiteSpace(secret))
            return false;

        return VerifyHmacSha256(payload, signature, secret);
    }

    public static bool VerifyHmacSha256(string data, string expectedSignature, string secret)
    {
        try
        {
            var keyBytes = Encoding.UTF8.GetBytes(secret);
            var dataBytes = Encoding.UTF8.GetBytes(data);

            using var hmac = new HMACSHA256(keyBytes);
            var hashBytes = hmac.ComputeHash(dataBytes);
            var actualHex = Convert.ToHexString(hashBytes).ToLowerInvariant();

            return CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(actualHex),
                Encoding.UTF8.GetBytes(expectedSignature.ToLowerInvariant()));
        }
        catch
        {
            return false;
        }
    }
}
