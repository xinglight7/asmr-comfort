package com.dsh.asmr;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {

    private WebView web;
    private static final String HOST = "asmr.local";
    private static final String URL_INDEX = "https://" + HOST + "/index.html";
    private static final int BG_DARK = 0xFF0B1014;
    private static final int BG_LIGHT = 0xFFF2F6F6;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window w = getWindow();
        w.setStatusBarColor(BG_DARK);
        w.setNavigationBarColor(BG_DARK);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BG_DARK);
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        web = new WebView(this);
        web.setBackgroundColor(BG_DARK);
        web.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        if (Build.VERSION.SDK_INT >= 19) WebView.setWebContentsDebuggingEnabled(false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return serve(req.getUrl().toString());
            }
            @Override
            @SuppressWarnings("deprecation")
            public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
                return serve(url);
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return handleNav(req.getUrl().toString());
            }
            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleNav(url);
            }
        });

        web.addJavascriptInterface(new Bridge(), "Native");
        web.addJavascriptInterface(new ThemeBridge(), "AndroidBridge");
        root.addView(web);
        setContentView(root);
        web.loadUrl(URL_INDEX);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // 回到前台：让页面刷新一次设备/音量/勿扰状态（可能在系统设置里改过）
        evalJs("window.__onResume && window.__onResume()");
    }

    private void evalJs(final String js) {
        runOnUiThread(new Runnable() {
            public void run() {
                if (web != null) web.evaluateJavascript(js, null);
            }
        });
    }

    /* ---------------- JS ↔ 原生 ---------------- */

    private class Bridge {

        @JavascriptInterface
        public String state() {
            return AudioCore.get(MainActivity.this).stateJson();
        }

        @JavascriptInterface
        public String apply(final String gainsJson, final double balance, final boolean limiter, final boolean on, final String spatialJson) {
            float[] g = parseGains(gainsJson);
            AudioCore core = AudioCore.get(MainActivity.this);
            core.apply(g, (float) balance, limiter, on, spatialJson);
            if (on) startComfort();
            else stopComfort();
            return core.stateJson();
        }

        @JavascriptInterface
        public String setActive(final boolean on) {
            AudioCore core = AudioCore.get(MainActivity.this);
            core.setActive(on);
            if (on) startComfort();
            else stopComfort();
            return core.stateJson();
        }

        @JavascriptInterface
        public String setVolume(final double percent) {
            boolean ok = AudioCore.get(MainActivity.this).setVolumePercent((float) percent);
            String st = AudioCore.get(MainActivity.this).stateJson();
            try {
                org.json.JSONObject o = new org.json.JSONObject(st);
                o.put("ok", ok);
                return o.toString();
            } catch (Exception e) { return st; }
        }

        @JavascriptInterface
        public String setDnd(final boolean on) {
            boolean ok = AudioCore.get(MainActivity.this).setDnd(on);
            String st = AudioCore.get(MainActivity.this).stateJson();
            try {
                org.json.JSONObject o = new org.json.JSONObject(st);
                o.put("ok", ok);
                return o.toString();
            } catch (Exception e) { return st; }
        }

        /** 打开系统设置页：sound / dnd / app */
        @JavascriptInterface
        public void openSettings(final String page) {
            runOnUiThread(new Runnable() {
                public void run() {
                    String action;
                    if ("dnd".equals(page)) action = Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS;
                    else if ("app".equals(page)) action = Settings.ACTION_APPLICATION_DETAILS_SETTINGS;
                    else action = Settings.ACTION_SOUND_SETTINGS;
                    Intent i = new Intent(action);
                    if ("app".equals(page)) {
                        i.setData(Uri.parse("package:" + getPackageName()));
                    }
                    try { startActivity(i); } catch (Exception ignored) { }
                }
            });
        }

        @JavascriptInterface
        public boolean hasNotificationPermission() {
            if (Build.VERSION.SDK_INT < 33) return true;
            return checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(new Runnable() {
                public void run() {
                    if (Build.VERSION.SDK_INT >= 33
                            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                            != PackageManager.PERMISSION_GRANTED) {
                        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 42);
                    }
                }
            });
        }

        @JavascriptInterface
        public void toast(final String msg) {
            runOnUiThread(new Runnable() {
                public void run() {
                    android.widget.Toast.makeText(MainActivity.this, msg, android.widget.Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    private float[] parseGains(String json) {
        try {
            org.json.JSONArray a = new org.json.JSONArray(json);
            float[] g = new float[AudioCore.BANDS];
            for (int i = 0; i < AudioCore.BANDS && i < a.length(); i++) {
                g[i] = (float) a.optDouble(i, 0);
            }
            return g;
        } catch (Exception e) {
            return null;
        }
    }

    private void startComfort() {
        // 每次都发一次 START：通知栏「停止」会结束服务，之后再开启时不能被旧标记挡住
        Intent i = new Intent(this, ComfortService.class).setAction(ComfortService.ACTION_START);
        try {
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(i);
            else startService(i);
        } catch (Throwable ignored) { }
    }

    private void stopComfort() {
        try { stopService(new Intent(this, ComfortService.class)); } catch (Throwable ignored) { }
    }

    /* ---------------- 状态栏跟随深浅主题 ---------------- */

    private void applyBars(String theme) {
        boolean light = "light".equals(theme);
        int bg = light ? BG_LIGHT : BG_DARK;
        Window w = getWindow();
        w.setStatusBarColor(bg);
        w.setNavigationBarColor(bg);
        if (Build.VERSION.SDK_INT >= 23) {
            int flags = w.getDecorView().getSystemUiVisibility();
            if (light) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            w.getDecorView().setSystemUiVisibility(flags);
        }
        FrameLayout root = (FrameLayout) findViewById(android.R.id.content);
        View child = root != null && root.getChildCount() > 0 ? root.getChildAt(0) : null;
        if (child != null) child.setBackgroundColor(bg);
        if (web != null) web.setBackgroundColor(bg);
    }

    class ThemeBridge {
        @JavascriptInterface
        public void setTheme(final String theme) {
            runOnUiThread(new Runnable() {
                public void run() { applyBars(theme); }
            });
        }
    }

    /* ---------------- 资源与导航 ---------------- */

    private boolean handleNav(String url) {
        if (url != null && url.startsWith("https://" + HOST)) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception ignored) { }
        return true;
    }

    private WebResourceResponse serve(String url) {
        if (url == null || !url.startsWith("https://" + HOST + "/")) return null;
        String path = url.substring(("https://" + HOST + "/").length());
        int q = path.indexOf('?');
        if (q >= 0) path = path.substring(0, q);
        if (path.isEmpty()) path = "index.html";
        if (path.contains("..") || path.startsWith("/")) return notFound();
        try {
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            InputStream in = getAssets().open(path);
            return new WebResourceResponse(mimeOf(path), "utf-8", 200, "OK", headers, in);
        } catch (Exception e) {
            return notFound();
        }
    }

    private WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                new HashMap<String, String>(), new ByteArrayInputStream("404".getBytes()));
    }

    private String mimeOf(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    @Override
    public void onBackPressed() {
        if (web != null) {
            web.evaluateJavascript(
                    "(function(){try{return window.__goBack&&window.__goBack()?'1':'0'}catch(e){return '0'}})()",
                    new ValueCallback<String>() {
                        @Override
                        public void onReceiveValue(String value) {
                            if (!"\"1\"".equals(value) && !"1".equals(value)) {
                                MainActivity.super.onBackPressed();
                            }
                        }
                    });
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        // 注意：按返回键退出不清调音，切到别的 App 听 ASMR 时调音要继续生效；
        // 停止靠通知栏「停止」、页面主开关，或从最近任务里划掉本 App。
        if (web != null) {
            web.removeJavascriptInterface("Native");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
