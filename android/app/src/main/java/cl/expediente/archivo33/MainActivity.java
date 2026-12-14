package cl.expediente.archivo33;

import android.app.Activity;
import android.os.Bundle;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import androidx.webkit.WebViewAssetLoader;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.view.WindowManager;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Locale;
import java.util.Set;

public class MainActivity extends Activity {
    private static final String APP_HOST = "appassets.androidplatform.net";
    private WebView webView;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private String pendingText;
    private String pendingLanguage = "es-CL";
    private String pendingVoice = "";
    private float pendingRate = 0.98f;
    private float pendingPitch = 0.94f;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF030A12);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) settings.setSafeBrowsingEnabled(true);

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                android.net.Uri uri = request.getUrl();
                return !("https".equals(uri.getScheme())
                    && APP_HOST.equals(uri.getHost())
                    && uri.getPath() != null
                    && uri.getPath().startsWith("/assets/"));
            }
        });

        webView.addJavascriptInterface(new NativeBridge(), "Archivo33Native");
        setContentView(webView);

        tts = new TextToSpeech(this, status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) {
                int languageStatus = tts.setLanguage(new Locale("es", "CL"));
                if (languageStatus == TextToSpeech.LANG_MISSING_DATA || languageStatus == TextToSpeech.LANG_NOT_SUPPORTED) {
                    tts.setLanguage(new Locale("es"));
                }
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) { }
                    @Override public void onDone(String id) { runOnUiThread(() -> notifyAudioEnd()); }
                    @Override public void onError(String id) { runOnUiThread(() -> notifyAudioEnd()); }
                    @Override public void onError(String id, int errorCode) { runOnUiThread(() -> notifyAudioEnd()); }
                });
                runOnUiThread(() -> {
                    notifyVoicesChanged();
                    playPendingSpeech();
                });
            } else {
                runOnUiThread(() -> notifyAudioEnd());
            }
        });

        webView.loadUrl("https://" + APP_HOST + "/assets/index.html");
    }

    private class NativeBridge {
        @JavascriptInterface public String getVoices() {
            JSONArray result = new JSONArray();
            if (!ttsReady || tts == null) return result.toString();
            try {
                Set<Voice> available = tts.getVoices();
                if (available != null) {
                    for (Voice voice : available) {
                        String language = voice.getLocale().toLanguageTag();
                        if (language != null && language.toLowerCase(Locale.ROOT).startsWith("es")) {
                            JSONObject item = new JSONObject();
                            item.put("name", voice.getName());
                            item.put("lang", language);
                            result.put(item);
                        }
                    }
                }
            } catch (Exception ignored) { }
            return result.toString();
        }

        @JavascriptInterface public void speak(String text, String language, String voiceName, float rate, float pitch) {
            runOnUiThread(() -> {
                pendingText = text == null ? "" : text;
                pendingLanguage = language == null || language.isEmpty() ? "es-CL" : language;
                pendingVoice = voiceName == null ? "" : voiceName;
                pendingRate = Math.max(0.75f, Math.min(rate, 1.25f));
                pendingPitch = Math.max(0.75f, Math.min(pitch, 1.25f));
                playPendingSpeech();
            });
        }
    }

    private void playPendingSpeech() {
        if (!ttsReady || tts == null || pendingText == null) return;
        String text = pendingText;
        String selectedVoice = pendingVoice;
        pendingText = null;
        pendingVoice = "";
        if (text.trim().isEmpty()) { notifyAudioEnd(); return; }

        Locale locale = Locale.forLanguageTag(pendingLanguage);
        int languageStatus = tts.setLanguage(locale);
        if (languageStatus == TextToSpeech.LANG_MISSING_DATA || languageStatus == TextToSpeech.LANG_NOT_SUPPORTED) {
            tts.setLanguage(new Locale("es"));
        }

        if (!selectedVoice.isEmpty()) {
            try {
                for (Voice voice : tts.getVoices()) {
                    if (selectedVoice.equals(voice.getName())) {
                        tts.setVoice(voice);
                        break;
                    }
                }
            } catch (Exception ignored) { }
        }

        tts.setSpeechRate(pendingRate);
        tts.setPitch(pendingPitch);
        int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "archivo33-" + System.currentTimeMillis());
        if (result == TextToSpeech.ERROR) notifyAudioEnd();
    }

    private void notifyVoicesChanged() {
        if (webView != null) webView.evaluateJavascript(
            "window.Archivo33NativeVoicesChanged && window.Archivo33NativeVoicesChanged()", null);
    }

    private void notifyAudioEnd() {
        if (webView != null) webView.evaluateJavascript(
            "window.Archivo33NativeAudioEnd && window.Archivo33NativeAudioEnd()", null);
    }

    @Override public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        if (tts != null) { tts.stop(); tts.shutdown(); }
        if (webView != null) { webView.removeJavascriptInterface("Archivo33Native"); webView.destroy(); }
        super.onDestroy();
    }
}
