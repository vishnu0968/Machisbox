package com.matchboxdeck.game;

import android.accounts.AccountManager;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Message;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.webkit.UserAgentMetadata;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final String WEB_OAUTH_CLIENT_ID =
        "1026282546149-a00sua2605v9hdhdsq45abpntp7u9sg9.apps.googleusercontent.com";

    private Dialog authPopupDialog;
    private WebView authPopupWebView;

    private final ActivityResultLauncher<Intent> accountPickerLauncher =
        registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                    String email = result.getData().getStringExtra(AccountManager.KEY_ACCOUNT_NAME);
                    if (email != null && !email.trim().isEmpty()) {
                        deliverNativeAuthResult(null, "FALLBACK", email.trim());
                        return;
                    }
                }
                if (result.getResultCode() == Activity.RESULT_CANCELED) {
                    deliverNativeAuthResult(null, "CANCELLED", null);
                    return;
                }
                deliverNativeAuthResult(null, "FALLBACK", null);
            }
        );

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge == null || this.bridge.getWebView() == null) {
            return;
        }

        WebView mainWebView = this.bridge.getWebView();
        configureAuthWebView(mainWebView);
        mainWebView.addJavascriptInterface(new NativeAuthBridge(), "MatchboxNativeAuth");

        mainWebView.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
            @Override
            public boolean onCreateWindow(
                WebView view,
                boolean isDialog,
                boolean isUserGesture,
                Message resultMsg
            ) {
                if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) {
                    return false;
                }
                openPopupDialog((WebView.WebViewTransport) resultMsg.obj, resultMsg);
                return true;
            }

            @Override
            public void onCloseWindow(WebView window) {
                closePopupDialog();
            }
        });
    }

    private class NativeAuthBridge {
        @JavascriptInterface
        public void requestGoogleIdToken() {
            runOnUiThread(() -> launchPhoneAccountPicker());
        }
    }

    private void launchCredentialManagerSignIn() {
        try {
            CredentialManager credentialManager = CredentialManager.create(this);
            GetSignInWithGoogleOption googleSignInOption = new GetSignInWithGoogleOption.Builder(
                WEB_OAUTH_CLIENT_ID
            ).build();

            GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(googleSignInOption)
                .build();

            credentialManager.getCredentialAsync(
                this,
                request,
                null,
                Executors.newSingleThreadExecutor(),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse result) {
                        Credential cred = result.getCredential();
                        if (
                            cred instanceof CustomCredential &&
                            GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(cred.getType())
                        ) {
                            try {
                                GoogleIdTokenCredential googleCred =
                                    GoogleIdTokenCredential.createFrom(cred.getData());
                                deliverNativeAuthResult(googleCred.getIdToken(), null, null);
                                return;
                            } catch (Exception ignored) {
                                // fall through to fallback
                            }
                        }
                        runOnUiThread(() -> launchPhoneAccountPicker());
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException e) {
                        if (e instanceof GetCredentialCancellationException) {
                            deliverNativeAuthResult(null, "CANCELLED", null);
                        } else {
                            runOnUiThread(() -> launchPhoneAccountPicker());
                        }
                    }
                }
            );
        } catch (Exception e) {
            runOnUiThread(() -> launchPhoneAccountPicker());
        }
    }

    private void launchPhoneAccountPicker() {
        try {
            Intent pickIntent = AccountManager.newChooseAccountIntent(
                null,
                null,
                new String[] { "com.google" },
                null,
                null,
                null,
                null
            );
            accountPickerLauncher.launch(pickIntent);
        } catch (Exception e) {
            deliverNativeAuthResult(null, "FALLBACK", null);
        }
    }

    private void deliverNativeAuthResult(String idToken, String status, String loginHint) {
        runOnUiThread(() -> {
            if (this.bridge == null || this.bridge.getWebView() == null) {
                return;
            }
            String tokenArg = idToken != null ? JSONObject.quote(idToken) : "null";
            String statusArg = status != null ? JSONObject.quote(status) : "null";
            String hintArg = loginHint != null ? JSONObject.quote(loginHint) : "null";
            String js = "window.__onNativeGoogleAuthResult && window.__onNativeGoogleAuthResult("
                + tokenArg + ", " + statusArg + ", " + hintArg + ");";
            this.bridge.getWebView().evaluateJavascript(js, null);
        });
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureAuthWebView(WebView webView) {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);

        String ua = settings.getUserAgentString();
        if (ua != null) {
            ua = ua.replace("; wv)", ")")
                   .replace("; wv", "")
                   .replaceAll("Version/\\d+\\.\\d+\\s*", "");
            settings.setUserAgentString(ua);
        }

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) {
            WebSettingsCompat.setRequestedWithHeaderOriginAllowList(settings, Collections.emptySet());
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.USER_AGENT_METADATA)) {
            try {
                UserAgentMetadata existing = WebSettingsCompat.getUserAgentMetadata(settings);
                List<UserAgentMetadata.BrandVersion> brands = new ArrayList<>();
                for (UserAgentMetadata.BrandVersion bv : existing.getBrandVersionList()) {
                    String brand = bv.getBrand();
                    if ("Android WebView".equalsIgnoreCase(brand)) {
                        brand = "Google Chrome";
                    }
                    brands.add(
                        new UserAgentMetadata.BrandVersion.Builder(bv)
                            .setBrand(brand)
                            .build()
                    );
                }
                UserAgentMetadata updated = new UserAgentMetadata.Builder(existing)
                    .setBrandVersionList(brands)
                    .build();
                WebSettingsCompat.setUserAgentMetadata(settings, updated);
            } catch (Exception ignored) {
                // Keep default metadata if unsupported by device WebView
            }
        }
    }

    private void openPopupDialog(WebView.WebViewTransport transport, Message resultMsg) {
        closePopupDialog();

        Dialog dialog = new Dialog(this, android.R.style.Theme_DeviceDefault_Light_NoActionBar);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);

        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setBackgroundColor(Color.parseColor("#F6F4EE"));
        int pad = Math.round(12 * getResources().getDisplayMetrics().density);
        header.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Google Sign-In");
        title.setTextColor(Color.parseColor("#14181F"));
        title.setTextSize(15);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1f
        );
        header.addView(title, titleParams);

        Button closeBtn = new Button(this);
        closeBtn.setText("Close");
        closeBtn.setOnClickListener(v -> closePopupDialog());
        header.addView(closeBtn);

        WebView child = new WebView(this);
        configureAuthWebView(child);
        child.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String scheme = request.getUrl().getScheme();
                if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                    return false;
                }
                return true;
            }
        });
        child.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onCloseWindow(WebView window) {
                closePopupDialog();
            }
        });

        root.addView(
            header,
            new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        );
        root.addView(
            child,
            new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        );

        dialog.setContentView(root);
        dialog.setOnCancelListener(d -> closePopupDialog());
        dialog.setOnDismissListener(d -> destroyPopupWebView());

        authPopupDialog = dialog;
        authPopupWebView = child;

        dialog.show();
        transport.setWebView(child);
        resultMsg.sendToTarget();
    }

    private void closePopupDialog() {
        CookieManager.getInstance().flush();
        if (authPopupDialog != null) {
            Dialog d = authPopupDialog;
            authPopupDialog = null;
            if (d.isShowing()) {
                d.dismiss();
            }
        }
        destroyPopupWebView();
    }

    private void destroyPopupWebView() {
        if (authPopupWebView != null) {
            WebView w = authPopupWebView;
            authPopupWebView = null;
            try {
                w.stopLoading();
                w.evaluateJavascript("try{window.close()}catch(e){}", null);
            } catch (Exception ignored) {
                // ignore
            }
            w.postDelayed(() -> {
                try {
                    w.destroy();
                } catch (Exception ignored) {
                    // ignore
                }
            }, 150);
        }
    }

    @Override
    public void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    public void onDestroy() {
        closePopupDialog();
        super.onDestroy();
    }
}
