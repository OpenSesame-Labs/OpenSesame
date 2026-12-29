package dev.opensesame.authenticator

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.PlainTooltip
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TooltipAnchorPosition
import androidx.compose.material3.TooltipBox
import androidx.compose.material3.TooltipDefaults
import androidx.compose.material3.rememberTooltipState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import org.multipaz.compose.prompt.PromptDialogs
import org.multipaz.provisioning.AuthorizationChallenge
import org.multipaz.provisioning.AuthorizationResponse
import org.multipaz.provisioning.ProvisioningModel
import org.multipaz.util.Platform
import uniffi.opensesame_authenticator_core.InvocationKind
import uniffi.opensesame_authenticator_core.validateCredentialOfferSchemeHandoff
import uniffi.opensesame_authenticator_core.validatePlatformInvocation

class MainActivity : FragmentActivity() {
    private var browserChallenge: AuthorizationChallenge.OAuth? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lifecycleScope.launch {
            WalletRuntime.initialize()
            handleIntent(intent)
            setContent {
                MaterialTheme {
                    Surface(Modifier.fillMaxSize()) {
                        PromptDialogs(Platform.promptModel)
                        val state by WalletRuntime.provisioningModel.state.collectAsState()
                        ProvisioningState(state)
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        lifecycleScope.launch { handleIntent(intent) }
    }

    private suspend fun handleIntent(intent: Intent) {
        val uri = intent.data ?: return
        val waiting = browserChallenge
        if (waiting != null && uri.getQueryParameter("state") == waiting.state) {
            browserChallenge = null
            WalletRuntime.provisioningModel.provideAuthorizationResponse(
                AuthorizationResponse.OAuth(waiting.id, uri.toString()),
            )
            return
        }
        if (uri.scheme == "https") {
            val invocation = runCatching {
                validatePlatformInvocation(
                    "https://${BuildConfig.INVOCATION_HOST}",
                    uri.toString(),
                )
            }.getOrNull() ?: return
            if (invocation.kind == InvocationKind.OID4VP) {
                startActivity(
                    Intent(this, OpenId4VpActivity::class.java)
                        .setAction(Intent.ACTION_VIEW)
                        .setData(Uri.parse(invocation.protocolUri)),
                )
                return
            }
            if (invocation.kind != InvocationKind.OID4VCI) return
            WalletRuntime.provisioningModel.launchOpenID4VCIProvisioning(
                invocation.protocolUri,
                WalletRuntime.clientPreferences,
                WalletRuntime.backend,
            )
            return
        }
        val origin = "https://${BuildConfig.INVOCATION_HOST}"
        val offer = when (uri.scheme) {
            "openid-credential-offer", "haip-vci" -> runCatching {
                validateCredentialOfferSchemeHandoff(origin, uri.toString())
            }.getOrNull() ?: return
            else -> return
        }
        WalletRuntime.provisioningModel.launchOpenID4VCIProvisioning(
            offer,
            WalletRuntime.clientPreferences,
            WalletRuntime.backend,
        )
    }

    @Composable
    private fun ProvisioningState(state: ProvisioningModel.State) {
        Column(Modifier.padding(24.dp)) {
            Text("OpenSesame wallet", style = MaterialTheme.typography.headlineSmall)
            when (state) {
                ProvisioningModel.Idle -> Text("Open the link from your issuer to add a document.")
                ProvisioningModel.Initial,
                ProvisioningModel.Connected,
                ProvisioningModel.ProcessingAuthorization,
                ProvisioningModel.Authorized,
                ProvisioningModel.RequestingCredentials -> Text("Adding to your wallet…")
                is ProvisioningModel.CredentialsIssued ->
                    Text("Verified and saved to your wallet.")
                is ProvisioningModel.Error -> Text("Couldn’t add this document. Try the link again or contact the issuer.")
                is ProvisioningModel.Authorizing -> Authorization(state.authorizationChallenges)
            }
        }
    }

    @Composable
    private fun Authorization(challenges: List<AuthorizationChallenge>) {
        val oauth = challenges.filterIsInstance<AuthorizationChallenge.OAuth>().firstOrNull()
        val secret = challenges.filterIsInstance<AuthorizationChallenge.SecretText>().firstOrNull()
        if (oauth != null) {
            AuthorizationAction("Continue with issuer", R.drawable.open_external) {
                browserChallenge = oauth
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(oauth.url)))
            }
        }
        if (secret != null) {
            var value by remember(secret.id) { mutableStateOf("") }
            OutlinedTextField(value, { value = it }, label = { Text("Code from the issuer") })
            AuthorizationAction(
                label = "Confirm code",
                icon = R.drawable.check,
                enabled = value.isNotEmpty(),
                onClick = {
                    val response = AuthorizationResponse.SecretText(secret.id, value)
                    value = ""
                    lifecycleScope.launch {
                        WalletRuntime.provisioningModel.provideAuthorizationResponse(response)
                    }
                },
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AuthorizationAction(
    label: String,
    icon: Int,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f).clearAndSetSemantics {})
        TooltipBox(
            positionProvider = TooltipDefaults.rememberTooltipPositionProvider(TooltipAnchorPosition.Above),
            tooltip = { PlainTooltip { Text(label) } },
            state = rememberTooltipState(),
        ) {
            FilledIconButton(
                onClick = onClick,
                enabled = enabled,
                shape = RoundedCornerShape(4.dp),
            ) {
                Icon(painterResource(icon), contentDescription = label)
            }
        }
    }
}
