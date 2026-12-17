namespace SuperApp.API.Services;

internal static class PaymentSettings
{
    // Resolve a complete pair from one source. Never combine live and test credentials.
    internal static (string Provider, string Key, string Secret) Read(IConfiguration config)
    {
        var provider = config["PAYMENT_PROVIDER"] ?? config["Payment:Provider"] ?? config["Providers:Payment"] ?? "Razorpay";
        var mode = (config["PAYMENT_MODE"] ?? config["Payment:Mode"] ?? config["Payment:Env"] ?? "test")
            .Trim().ToUpperInvariant();
        if (mode is not ("LIVE" or "TEST"))
            throw new InvalidOperationException("Set PAYMENT_MODE to live or test.");

        foreach (var (id, secret) in new[]
        {
            ($"RAZORPAY_{mode}_KEY_ID", $"RAZORPAY_{mode}_KEY_SECRET"),
            ($"Payment:{mode}:Key", $"Payment:{mode}:Secret"),
            ("RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"),
            ("PAYMENT_KEY", "PAYMENT_SECRET"),
            ("Razorpay:KeyId", "Razorpay:KeySecret"),
            ("Payment:Key", "Payment:Secret")
        })
        {
            var key = config[id]?.Trim();
            var value = config[secret]?.Trim();
            if (string.IsNullOrEmpty(key) && string.IsNullOrEmpty(value)) continue;
            if (string.IsNullOrEmpty(key) || string.IsNullOrEmpty(value))
                throw new InvalidOperationException($"Incomplete Razorpay credentials for {id}.");
            if (key.StartsWith("rzp_", StringComparison.Ordinal) &&
                !key.StartsWith($"rzp_{mode.ToLowerInvariant()}_", StringComparison.Ordinal))
                throw new InvalidOperationException("Razorpay key and payment mode disagree.");
            return (provider, key, value);
        }
        return (provider, "", "");
    }
}
