using System.ComponentModel.DataAnnotations;

namespace SuperApp.API.Models;

public class Role
{
    [Key]
    public int Id { get; set; }
    
    [Required, MaxLength(50)]
    public string Name { get; set; } = string.Empty;
    
    [MaxLength(255)]
    public string? Description { get; set; }
    
    public bool IsActive { get; set; } = true;
    
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    
    public DateTime? UpdatedAt { get; set; }
    
    // Navigation
    public ICollection<UserRole> UserRoles { get; set; } = new List<UserRole>();
}

public static class RoleNames
{
    /// <summary>Default citizen role assigned to every new account (UI label: Citizen).</summary>
    public const string Customer = "CUSTOMER";
    public const string Citizen = Customer;
    public const string Admin = "ADMIN";
    public const string HotelOwner = "HOTEL_OWNER";
    public const string RestaurantOwner = "RESTAURANT_OWNER";
    public const string Driver = "DRIVER";
    public const string MarketplaceSeller = "MARKETPLACE_SELLER";
    public const string WaterSupplier = "WATER_SUPPLIER";
    public const string MasterAdmin = "MASTER_ADMIN";
}
