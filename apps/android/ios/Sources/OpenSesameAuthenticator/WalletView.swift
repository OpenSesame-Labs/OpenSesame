import Multipaz
import OpenSesameAuthenticatorCore
import SwiftUI

public struct WalletView: View {
    @State private var model = WalletModel()
    private let appGroup: String
    private let backendURL: URL
    private let invocationOrigin: String

    public init(
        appGroup: String,
        backendURL: URL,
        invocationOrigin: String = "https://auth.opensesame.dev"
    ) {
        self.appGroup = appGroup
        self.backendURL = backendURL
        self.invocationOrigin = invocationOrigin
    }

    public var body: some View {
        Group {
            if model.error != nil {
                ContentUnavailableView("Wallet unavailable", systemImage: "exclamationmark.shield", description: Text("Reopen the app to try again. If the problem continues, contact support."))
            } else if model.ready {
                ProvisioningView(
                    provisioningModel: model.provisioningModel,
                    waitForRedirectLinkInvocation: { state in
                        await model.waitForRedirect(state: state)
                    }
                )
            } else {
                ProgressView("Opening wallet…")
            }
        }
        .task { await model.initialize(appGroup: appGroup, backendURL: backendURL) }
        .onOpenURL { url in
            if url.scheme == "openid-credential-offer" || url.scheme == "haip-vci" {
                guard let offer = try? validateCredentialOfferSchemeHandoff(
                    authenticatorOrigin: invocationOrigin,
                    raw: url.absoluteString
                ) else { return }
                model.launch(offerURI: offer)
            } else if url.scheme == "https",
                      let invocation = try? validatePlatformInvocation(
                          authenticatorOrigin: invocationOrigin,
                          raw: url.absoluteString
                      ),
                      invocation.kind == .oid4vci {
                model.launch(offerURI: invocation.protocolUri)
            } else if url.path.hasSuffix("/callback") {
                model.receiveRedirect(url)
            }
        }
    }
}
