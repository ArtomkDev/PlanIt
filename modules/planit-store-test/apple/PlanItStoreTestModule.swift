import ExpoModulesCore
import StoreKit
import UIKit

public final class PlanItStoreTestModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PlanItStoreTest")

    Constant("enabled") { Self.productID != nil }

    AsyncFunction("monthlyPrice") { () async throws -> String? in
      guard let product = try await Self.monthlyProduct() else { return nil }
      return product.displayPrice
    }

    AsyncFunction("testPurchase") { (price: String) async throws -> String in
      try await Self.purchase(price: price)
    }
  }

  private static var productID: String? {
    Bundle.main.object(forInfoDictionaryKey: "PlanItTestFlightProduct") as? String
  }

  private static func monthlyProduct() async throws -> Product? {
    guard let id = productID,
          let product = try await Product.products(for: [id]).first,
          product.id == id, product.type == .autoRenewable,
          let period = product.subscription?.subscriptionPeriod,
          period.unit == .month, period.value == 1 else { return nil }
    return product
  }

  @MainActor
  private static func purchase(price: String) async throws -> String {
    // A build flag alone cannot prove this binary was installed through TestFlight.
    guard productID != nil, case .verified(let app) = try await AppTransaction.shared,
          app.environment == StoreKit.AppStore.Environment.sandbox, app.bundleID == Bundle.main.bundleIdentifier,
          let product = try await monthlyProduct(), product.displayPrice == price,
          UIApplication.shared.applicationState == .active else { return "unavailable" }

    if let existing = await StoreKit.Transaction.currentEntitlement(for: product.id) {
      return await check(existing, for: product.id)
    }
    switch try await product.purchase() {
    case .success(let result): return await check(result, for: product.id)
    case .userCancelled: return "cancelled"
    case .pending: return "pending"
    @unknown default: return "failed"
    }
  }

  private static func check(_ result: StoreKit.VerificationResult<StoreKit.Transaction>, for id: String) async -> String {
    guard case .verified(let purchase) = result else { return "failed" }
    guard purchase.environment == StoreKit.AppStore.Environment.sandbox,
          purchase.productID == id, purchase.revocationDate == nil,
          !purchase.isUpgraded, let expires = purchase.expirationDate, expires > Date() else {
      return "failed"
    }
    await purchase.finish()
    return "verified"
  }
}
