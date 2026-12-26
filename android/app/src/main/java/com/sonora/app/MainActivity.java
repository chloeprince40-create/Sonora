package com.sonora.app;

import android.app.Activity;
import java.io.File;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.OutputStream;
import java.util.Base64;

public class MainActivity extends Activity {

    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = new WebView(this);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                view.evaluateJavascript(
                    "(function(){if(window.__sonoraDl) return; window.__sonoraDl=true;" +
                    "document.addEventListener('click', function(e){" +
                    "  var a=e.target && e.target.closest ? e.target.closest('a[download]') : null;" +
                    "  if(!a) return;" +
                    "  var href=a.getAttribute('href')||'';" +
                    "  if(href.indexOf('blob:')!==0) return;" +
                    "  e.preventDefault(); e.stopPropagation();" +
                    "  fetch(href).then(function(r){return r.blob();}).then(function(b){" +
                    "    var r=new FileReader();" +
                    "    r.onloadend=function(){var b64=r.result.split(',')[1]||''; window.AndroidDownload.download(b64, a.getAttribute('download')||'sonora-song.mp3');};" +
                    "    r.readAsDataURL(b);" +
                    "  }).catch(function(err){console.warn('dl',err);});" +
                    "}, true);" +
                    "})()", null);
            }
        });

        webView.addJavascriptInterface(new DownloadBridge(this), "AndroidDownload");

        webView.setOnKeyListener((v, keyCode, event) -> {
            if (event.getAction() == android.view.KeyEvent.ACTION_DOWN
                    && keyCode == android.view.KeyEvent.KEYCODE_BACK
                    && webView.canGoBack()) {
                webView.goBack();
                return true;
            }
            return false;
        });

        webView.loadUrl("https://sonora-fvbdom.freebuff.site");
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    public static class DownloadBridge {
        private final Context ctx;
        DownloadBridge(Context ctx) { this.ctx = ctx; }

        @JavascriptInterface
        public void download(String base64, String filename) {
            try {
                byte[] data = Base64.getDecoder().decode(base64);
                save(ctx, data, filename == null || filename.isEmpty() ? "sonora-song.mp3" : filename);
                runOnUiThreadToast(ctx, "Saved to Downloads: " + filename);
            } catch (Exception e) {
                runOnUiThreadToast(ctx, "Download failed");
            }
        }

        private static void runOnUiThreadToast(final Context c, final String m) {
            if (c instanceof Activity) {
                ((Activity) c).runOnUiThread(() -> Toast.makeText(c, m, Toast.LENGTH_SHORT).show());
            }
        }

        private static void save(Context ctx, byte[] data, String filename) throws Exception {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                values.put(MediaStore.Downloads.MIME_TYPE, "audio/mpeg");
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri uri = ctx.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new Exception("insert failed");
                try (OutputStream os = ctx.getContentResolver().openOutputStream(uri)) {
                    if (os == null) throw new Exception("stream null");
                    os.write(data);
                }
            } else {
                java.io.File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) throw new Exception("no dir");
                if (!dir.exists()) dir.mkdirs();
                java.io.File out = new File(dir, filename);
                try (java.io.FileOutputStream fos = new java.io.FileOutputStream(out)) {
                    fos.write(data);
                }
                android.media.MediaScannerConnection.scanFile(ctx, new String[]{out.getAbsolutePath()}, null, null);
            }
        }
    }
}
