package cl.expediente.archivo33;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import androidx.webkit.WebViewAssetLoader;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.WindowManager;
import java.util.Locale;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    private WebView webView;
    private TextToSpeech tts;
    private boolean ttsReady = false;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        webView = new WebView(this);
        webView.setBackgroundColor(0xFF030A12);
        webView.getSettings().setJavaScriptEnabled(true);
        webView.getSettings().setDomStorageEnabled(true);
        webView.getSettings().setMediaPlaybackRequiresUserGesture(true);
        webView.getSettings().setAllowFileAccess(false);
        webView.getSettings().setAllowContentAccess(false);
        webView.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        webView.setWebChromeClient(new WebChromeClient());
        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();
        webView.setWebViewClient(new WebViewClient() {
            @Override public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !"appassets.androidplatform.net".equals(request.getUrl().getHost());
            }
        });
        webView.addJavascriptInterface(new NativeBridge(), "Archivo33Native");
        setContentView(webView);
        tts = new TextToSpeech(this, status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) tts.setLanguage(new Locale("es", "CL"));
        });
        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html");
    }

    private class NativeBridge {
        @JavascriptInterface public void speak(String text, String language, float rate, float pitch) {
            runOnUiThread(() -> {
                if (!ttsReady || tts == null) { notifyAudioEnd(); return; }
                Locale locale = Locale.forLanguageTag(language == null || language.isEmpty() ? "es-CL" : language);
                int result = tts.setLanguage(locale);
                if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) tts.setLanguage(new Locale("es"));
                tts.setSpeechRate(Math.max(0.75f, Math.min(rate, 1.25f)));
                tts.setPitch(Math.max(0.75f, Math.min(pitch, 1.25f)));
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) { }
                    @Override public void onDone(String id) { runOnUiThread(() -> notifyAudioEnd()); }
                    @Override public void onError(String id) { runOnUiThread(() -> notifyAudioEnd()); }
                });
                Map<String, String> params = new HashMap<>();
                int speakResult = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "archivo33-" + System.currentTimeMillis());
                if (speakResult == TextToSpeech.ERROR) notifyAudioEnd();
            });
        }
        @JavascriptInterface public void onAudioEnd() { }
    }

    private void notifyAudioEnd() {
        if (webView != null) webView.evaluateJavascript("window.Archivo33NativeAudioEnd && window.Archivo33NativeAudioEnd()", null);
    }

    @Override public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack(); else super.onBackPressed();
    }
    @Override protected void onDestroy() {
        if (tts != null) { tts.stop(); tts.shutdown(); }
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
